'use strict'
const {app,BrowserWindow,ipcMain,Menu,Tray,screen,protocol,dialog,shell,nativeImage,desktopCapturer,
  safeStorage,systemPreferences,session,clipboard,powerMonitor} = require('electron')
const fs=require('node:fs')
const path=require('node:path')
const {openStore,assert,cut,personas,cap}=require('./data.cjs')
const {createLibrary}=require('./library.cjs')
const {coreStore,readCore,protocolHandler}=require('./assets.cjs')
const {createChat}=require('./chat.cjs')
const {createVoice}=require('./voice.cjs')
const {macCredentials}=require('./credentials.cjs')
const {createReader}=require('./reader.cjs')
const {createVision}=require('./screen.cjs')
const browse=require('../resources/reader.json')
const themes=require('./themes.cjs')
const themeCopy=require('../resources/theme.json')
const {randomUUID}=require('node:crypto')
const {say}=require('./dialogue.cjs')
const {place,anchor,dimensions,atRest,petArea,controlInset}=require('./layout.cjs')
const ui=require('../resources/ui.json')
const {help}=require('../resources/system.json')
const mac=process.platform==='darwin'
const dev=!app.isPackaged
const test=dev && process.env.SUZU_TEST_ROOT && path.isAbsolute(process.env.SUZU_TEST_ROOT)
const project=app.getAppPath()
const root=dev?project:process.resourcesPath
const side=dev?project:path.dirname(process.execPath)
const builtins=mac && !dev?path.join(root,'models'):null
const assets=path.join(project,'resources')
const panelUrl='suzu://app/index.html?view=panel'
const petUrl='suzu://app/index.html?view=pet'
if(test) {
  const dir=path.join(process.env.SUZU_TEST_ROOT,'profile')
  fs.mkdirSync(dir,{recursive:true})
  app.setPath('userData',dir)
}
app.setName('Suzu')
app.setAppUserModelId('local.suzu.desktop')
const data=app.getPath('userData')
let inbox
const appIcon=path.join(assets,'icon.png')
protocol.registerSchemesAsPrivileged([{scheme:'suzu',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}])
let store,cores,library,models=[],chat,tray,pet,panel,observer,quitting=false,visible=true,paused=false
let issues=[],scanning=false,queue=Promise.resolve(),cursorTimer,refreshWatcher,prevPoint
let inset=0,greeting,panelReady=false,settleTimer
let reader,pendingDraft,voiceService
const suspended=new Set()
const modelColors=new Map()
let themePreview=null
let drag=null,ignored=false,hover=false,wantPanel=false,lastPage='home'
const alive=w=>w && !w.isDestroyed()
const send=(w,name,value)=>{if(alive(w) && !w.webContents.isDestroyed()) w.webContents.send('suzu:event',name,value)}
function notify(name,value){
  voiceService?.announce(name,value)
  send(panel,name,value)
  if(!['writing','chatProgress','reader','browserQuestion','browserAnswer','readerWarning'].includes(name))send(pet,name,value)
}
function activeLook(){return store.role.looks.find(o=>o.id===store.role.active)}
function visualState(isPet=false,committed=false){
  const id=activeLook()?.modelId
  const matches=themePreview && themePreview.owner===store.role.id && themePreview.modelId===id
  return themes.display(store.state,modelColors.get(id),matches && !committed?themePreview.value:null,isPet)
}
function repaint(){
  const theme=visualState()
  send(panel,'theme',theme)
  send(pet,'theme',{vars:theme.vars})
}
function clearPreview(){
  if(themePreview){
    themePreview=null
    repaint()
  }
  send(pet,'themeTry',false)
}
function popupColors(){
  const {vars}=visualState(true,true)
  const keys=['paper','card','ink','muted','line','mint','light','accent','red','input','border','button','button-hover','on-button','focus','switch','switch-dot','faint']
  return Object.fromEntries(keys.map(key=>[key,vars['--'+key]]))
}
function asInfo(model) {
  const {id,name,version,entry,warnings,generated,expressions,textures,motions}=model
  return {id,name,version,entry,warnings,generated,expressions:expressions.length,textures,motions:motions.length,
    label:Object.hasOwn(ui.looks.names,name)?ui.looks.names[name]:name,performance:name==='live2d_rana_003_live_01'}
}
function snapshot(isPet=false){
  const {desktop,ai,characters,current}=store.state
  const role=store.role
  const shown=activeLook()
  const list=isPet?[{...role,voice:undefined,prompt:'',notes:[],looks:[shown],modelThemes:undefined,theme:undefined}]:characters.map(({voice,...profile})=>profile)
  const entries=isPet?models.filter(m=>m.id===shown?.modelId):models
  return {
    current,greeting,characters:list,desktop,voice:voiceService.view(isPet),ai:isPet?null:ai,platform:process.platform,version:app.getVersion(),visible,paused,
    // The first paint can precede the first cursor event, especially on a cold start.
    interest:isPet?reader?.snapshot().interest.value:undefined,toolbarInset:isPet?inset:0,theme:visualState(isPet),
    hasHeaders:!isPet && ai.preset==='custom' && chat.hasHeaders(ai.base),hasKey:isPet?false:store.hasKey(ai.base),models:entries.map(asInfo),cores:cores.info(),
    scanning,issues:isPet?[]:issues,examples:isPet?[]:(personas[role.id]?.examples || []),
    inbox:isPet?'':inbox,packaged:app.isPackaged,reader:isPet?null:reader?.snapshot()
  }
}
function publish(){
  if(!visible || paused)voiceService?.cancel('pet')
  reader?.sync()
  if(alive(panel))send(panel,'state',snapshot())
  if(alive(pet))send(pet,'state',snapshot(true))
  refreshMenu()
}
function atLocation(foot) {
  return foot?screen.getDisplayNearestPoint({x:Math.round(foot.x),y:Math.round(foot.y-1)}):screen.getPrimaryDisplay()
}
function isText(){
  const model=models.find(m=>m.id===activeLook()?.modelId)
  return !model || !cores.info()[model.version]
}
function desiredBox(reset=false){
  const cfg=store.state.desktop
  const previous=reset?undefined:store.state.position
  const display=atLocation(previous)
  const area=petArea(display,mac && cfg.portrait && !isText())
  const box=atRest(area,dimensions(cfg.size,isText(),cfg.portrait),previous)
  inset=controlInset(box,display.workArea)
  return box
}
function settleAfterShow(){
  if(!mac)return
  // When ordering a borderless NSPanel for the first time, AppKit can fit it back
  // into the work area. Restore its saved anchor after the Dock transition ends.
  clearTimeout(settleTimer)
  const check=()=>{
    if(quitting||drag||!alive(pet)||!pet.isVisible())return
    const next=desiredBox(),current=pet.getBounds()
    if(current.x!==next.x||current.y!==next.y||current.width!==next.width||current.height!==next.height){
      pet.setBounds(next,false)
      prevPoint=null
    }
  }
  // A slow Dock transition (notably while relaunching a build) can apply
  // another work-area fit after the first AppKit correction.
  const delays=[170,480,820,1200]
  function settle(){
    if(quitting)return
    check()
    if(delays.length)settleTimer=setTimeout(settle,delays.shift())
  }
  settle()
}
function layout(reset=false){
  if(!alive(pet))return
  const cfg=store.state.desktop
  pet.setBounds(desiredBox(reset),false)
  pet.setAlwaysOnTop(cfg.front,'floating')
  if(mac)pet.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true})
  else pet.setSkipTaskbar(true)
  prevPoint=null
  // Preserve the last valid hit until the renderer samples the resized surface.
  // A forced miss may leave the native window transparent while the cursor rests.
  updateHit(hover)
}
function applyDesktop(input){
  const auto=store.state.desktop.auto
  store.update('desktop',input)
  if(auto!==store.state.desktop.auto && !test) {
    try{app.setLoginItemSettings({openAtLogin:store.state.desktop.auto,...(mac?{}:{args:['--start-hidden']})})}
    catch{store.update('desktop',{auto});throw Error('UNSUPPORTED')}
  }
  if(store.state.desktop.pass||store.state.desktop.locked)endDrag()
  layout()
  publish()
}
function recover(){
  if(!alive(pet))makePet()
  endDrag()
  store.position(null)
  store.update('desktop',{pass:false,locked:false})
  visible=true
  paused=false
  layout(true)
  pet.showInactive()
  settleAfterShow()
  publish()
}
function showPet(next){
  visible=next
  if(next) {
    if (!alive(pet))makePet()
    pet.showInactive()
    settleAfterShow()
    prevPoint=null
  } else if(alive(pet)) {endDrag();pet.hide()}
  publish()
}
function mutation(action,body) {
  const old=store.state.current
  const appearance=activeLook()?.id
  if(action==='desktop')return applyDesktop(body)
  if(action==='theme.follow' && body?.follow===false){
    const {auto}=visualState()
    body={...body,frozen:auto}
  }
  store.update(action,body,models)
  if(['theme.apply','theme.inherit','theme.follow'].includes(action))themePreview=null
  afterMutation(old,appearance)
}
function afterMutation(old,appearance){
  const changed=store.state.current!==old
  if(changed) {voiceService.clear();endDraft(false);chat.stop();greeting=say(store.role,'greeting')}
  if(alive(pet) && pet.getTitle()!=='Suzu · '+store.role.name)pet.setTitle('Suzu · '+store.role.name)
  if(changed || appearance!==activeLook()?.id){
    themePreview=null
    send(pet,'themeTry',false)
    endDrag()
    paused=false
    layout()
  }
  publish()
  if(changed || appearance!==activeLook()?.id)react(changed?'greeting':'change')
}
function react(key) {
  if(!['greeting','change','play','pat','tap','wave','sleep','wake','repeat','idle'].includes(key))return
  reader?.userAction(key==='idle'?'play':key)
  const voice=key==='greeting'?greeting:say(store.role,key==='wave'?'hello':key)
  notify('react',{key,...voice})
}
function menuItems(){
  const n=ui.nav
  const cfg=store.state.desktop
  const looks=store.role.looks.filter(o=>o.id!=='text')
  return [
    {label:browse.invite,enabled:visible && !paused && cfg.bubble,click:()=>reader?.invite()},
    {label:n.openPanel,click:()=>open('home')},
    {label:visible?n.hidePet:n.showPet,click:()=>showPet(!visible)},
    {label:ui.extra.resetWindow,click:recover},
    {type:'separator'},
    {label:n.switcher,submenu:store.state.characters.map(c=>({label:c.name.replaceAll('&','&&'),type:'radio',
      checked:store.state.current===c.id,click:()=>mutation('role.select',{id:c.id})}))},
    {label:n.wardrobe,submenu:[{label:ui.extra.jump,click:()=>open('wardrobe')},...looks.slice(0,45).map(o=>({
      label:o.name.replaceAll('&','&&'),type:'radio',checked:store.role.active===o.id,click:()=>mutation('look.select',{id:o.id})
    }))]},
    {label:n.library,click:()=>open('library')},
    {label:themeCopy.nav,click:()=>open('theme')},
    {label:browse.nav,click:()=>open('reader')},
    ...(reader?.snapshot().enabled||reader?.snapshot().screen.enabled?[{label:reader.snapshot().ambient?browse.pause:browse.resume,
      click:()=>reader.configure({key:'ambient',value:!reader.snapshot().ambient}).catch(()=>open('reader'))}]:[]),
    {type:'separator'},
    ...['front','locked','pass','quiet'].map(k=>({label:ui.settings[k==='locked'?'lock':k],type:'checkbox',checked:cfg[k],click:()=>applyDesktop({[k]:!cfg[k]})})),
    {label:paused?ui.looks.general.resume:ui.looks.general.pause,click:()=>{paused=!paused;publish()}},
    {label:n.settings,click:()=>open('settings')},
    {type:'separator'},
    {label:n.quit,click:()=>app.quit()}
  ]
}
function refreshMenu() {
  if(!tray || tray.isDestroyed())return
  tray.setContextMenu(Menu.buildFromTemplate(menuItems()))
}
function makeTray() {
  const icon=nativeImage.createFromPath(path.join(assets,mac?'trayTemplate.png':'icon.png'))
  if(mac) icon.setTemplateImage(true)
  tray=new Tray(mac?icon:icon.resize({width:32,height:32}))
  tray.setToolTip(ui.extra.title)
  if (!mac)tray.on('click',()=>open('home'))
  refreshMenu()
}
function configureWindows(){
  const template=[
    ...(mac?[{label:'Suzu',submenu:[{role:'about'},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},
      {type:'separator'},{role:'quit'}]}]:[]),
    {role:'editMenu'}, {role:'windowMenu'}
  ]
  Menu.setApplicationMenu(mac?Menu.buildFromTemplate(template):null)
  app.on('web-contents-created',(_e,wc)=>{
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    wc.on('will-navigate',ev=>ev.preventDefault())
    wc.on('will-attach-webview',ev=>ev.preventDefault())
    wc.on('render-process-gone',(_ev,details)=>{
      if(!quitting && details.reason!=='clean-exit' && !wc.isDestroyed())setTimeout(()=>{if(!wc.isDestroyed())wc.reload()},600)
    })
  })
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
}
function prefs(){
  return {preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
    webSecurity:true,webviewTag:false,spellcheck:false,navigateOnDragDrop:false,backgroundThrottling:true}
}
function endDraft(accepted){
  if(!pendingDraft)return
  clearTimeout(pendingDraft.timer)
  pendingDraft.resolve(accepted)
  pendingDraft=undefined
}
function dispatchDraft(){
  if(!pendingDraft || pendingDraft.sent || !panelReady || !wantPanel)return
  pendingDraft.sent=true
  send(panel,'browserDraft',pendingDraft.packet)
}
function attach(packet){
  if(pendingDraft || quitting)return false
  return new Promise(resolve=>{
    pendingDraft={packet:{...packet,id:randomUUID()},resolve,timer:setTimeout(()=>endDraft(false),6500)}
    open('home')
    dispatchDraft()
  })
}
function open(page='home') {
  lastPage=page
  wantPanel=true
  if (mac && !test)app.dock?.show()?.then(settleAfterShow).catch(()=>{})
  if(alive(panel)) {
    if(panel.isMinimized())panel.restore()
    panel.show()
    panel.focus()
    send(panel,'page',page)
    return
  }
  const {width,height}=screen.getPrimaryDisplay().workArea
  panelReady=false
  panel=new BrowserWindow({
    title:'Suzu · '+ui.nav.openPanel,icon:appIcon,width:Math.min(1150,width-40),height:Math.min(780,height-40),
    minWidth:866,minHeight:576,show:false,backgroundColor:visualState(true,true).vars['--paper'],frame:mac,
    ...(mac?{titleBarStyle:'hidden',trafficLightPosition:{x:21,y:22}}:{roundedCorners:true}),
    autoHideMenuBar:true,webPreferences:prefs()
  })
  panel.setMenuBarVisibility(false)
  panel.once('ready-to-show',()=>{
    if(wantPanel && alive(panel)){panel.show();panel.focus()}
  })
  panel.on('close',event=>{
    if(!quitting) {
      event.preventDefault()
      wantPanel=false
      clearPreview()
      endDraft(false)
      panel.hide()
      chat.clearShot()
      send(panel,'hidden')
      if(mac && !test){app.dock?.hide();settleAfterShow()}
      // Keep form drafts while hidden, stop rendering via Page Visibility.
    }
  })
  panel.on('closed',()=>{panel=null;panelReady=false;endDraft(false);if(!quitting)clearPreview()})
  panel.webContents.on('did-start-loading',()=>{panelReady=false;clearPreview()})
  panel.webContents.on('render-process-gone',()=>{if(!quitting)clearPreview()})
  panel.loadURL(panelUrl)
}
function makePet(){
  const win=pet=new BrowserWindow({
    title:'Suzu · '+store.role.name,icon:appIcon,width:300,height:420,show:false,frame:false,transparent:true,
    backgroundColor:'#00000000',resizable:false,hasShadow:false,skipTaskbar:true,fullscreenable:false,
    maximizable:false,minimizable:false,focusable:false,acceptFirstMouse:true,autoHideMenuBar:true,
    ...(mac?{type:'panel'}:{}),webPreferences:prefs()
  })
  win.on('closed',()=>{if(pet===win)pet=null})
  win.on('show',settleAfterShow)
  win.webContents.on('page-title-updated',ev=>ev.preventDefault())
  win.on('close',ev=>{if(!quitting){ev.preventDefault();showPet(false)}})
  ignored=false
  layout()
  win.once('ready-to-show',()=>{
    if(!visible || !alive(win))return
    win.showInactive()
    // AppKit may order a nonactivating panel without an Electron 'show' event.
    settleAfterShow()
  })
  win.loadURL(petUrl)
}
function updateHit(next){
  hover=!!next
  const value=store.state.desktop.pass || (!drag && !hover)
  if(alive(pet) && ignored!==value) {
    ignored=value
    if (value)pet.setIgnoreMouseEvents(true,{forward:true})
    else pet.setIgnoreMouseEvents(false)
  }
}
function endDrag(){
  if(!drag)return
  if(alive(pet) && drag.moved)store.position(anchor(pet.getBounds()))
  drag=null
  prevPoint=null
  updateHit(hover)
}
function cursor(){
  if(!alive(pet) || !visible || !pet.isVisible())return
  const point=screen.getCursorScreenPoint()
  const moved=!prevPoint || prevPoint.x!==point.x || prevPoint.y!==point.y
  if(!moved && Date.now()-prevPoint.time<130)return
  let bounds=pet.getBounds()
  if(drag) {
    if(Date.now()-drag.start>45000)endDrag()
    else if(moved && (drag.moved || Math.hypot(point.x-drag.px,point.y-drag.py)>4)){
      drag.moved=true
      const display=screen.getDisplayNearestPoint(point)
      const area=petArea(display,mac && store.state.desktop.portrait && !isText())
      const next=place({...bounds,x:point.x-drag.dx,y:point.y-drag.dy},area)
      inset=controlInset(next,display.workArea)
      if(next.x!==bounds.x || next.y!==bounds.y)pet.setPosition(next.x,next.y,false)
      bounds=next
    }
  }
  prevPoint={...point,time:Date.now()}
  send(pet,'cursor',{x:point.x-bounds.x,y:point.y-bounds.y,sx:point.x,sy:point.y,inset,drag:!!drag?.moved})
}
function petSignal(kind,payload){
  switch(kind) {
    case 'voice.cancel':voiceService.cancel('pet');break
    case 'voice.mouth':
      if((payload===null || (Number.isFinite(payload) && payload>=0 && payload<=1)) && alive(panel) && panel.isVisible())
        send(panel,'voice.mouth',payload)
      break
    case 'themeSample':{
      const id=activeLook()?.modelId
      if(!id || id==='text' || payload?.modelId!==id || modelColors.has(id))break
      const sample=themes.validateSample(payload.sample)
      if(!sample)break
      if(modelColors.size>=256)modelColors.delete(modelColors.keys().next().value)
      modelColors.set(id,sample)
      repaint()
      break
    }
    case 'hit': updateHit(payload===true);break
    case 'look':void reader?.invite();break
    case 'idle':{
      const key=payload===true?'late':'idle'
      if(reader?.idle())notify('react',{key,...say(store.role,key)})
      break
    }
    case 'pat':reader?.userAction('pat');break
    case 'begin': {
      reader?.userAction(payload==='head'?'pat':'tap')
      if(store.state.desktop.locked || store.state.desktop.pass || !visible)return
      const {x,y}=screen.getCursorScreenPoint()
      const box=pet.getBounds()
      drag={dx:x-box.x,dy:y-box.y,px:x,py:y,moved:false,start:Date.now()}
      updateHit(true)
      break
    }
    case 'end':endDrag();break
    case 'size':
      if(!store.state.desktop.locked){
        if(!store.state.position)store.position(anchor(pet.getBounds()))
        applyDesktop({size:store.state.desktop.size+cap(payload,-45,45,0)})
      }
      break
    case 'open':open('home');break
    case 'wardrobe':open('wardrobe');break
    case 'portrait':applyDesktop({portrait:!store.state.desktop.portrait});break
    case 'play':react(payload);break
    case 'menu':
      endDrag()
      Menu.buildFromTemplate(menuItems()).popup({window:pet})
      break
  }
}
function importFiles(paths,quiet=false){
  const run=async()=>{
    scanning=true
    notify('scan',true)
    let count=0
    const previous=new Set(models.map(item=>item.id))
    const warnings=[]
    try {
      for (const source of paths) {
        try{
          const result=await library.importPath(source)
          count+=result.models.length
          warnings.push(...result.warnings)
        }catch(err){warnings.push(path.basename(source)+' · '+errorText(err))}
      }
      const before=activeLook()?.id
      models=await library.list()
      models.sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
      store.seed(models,cores.info())
      issues=warnings.slice(0,30)
      if(before!==activeLook()?.id)layout()
      return {count,added:models.filter(m=>!previous.has(m.id)).length,warnings:issues,quiet}
    } finally{
      scanning=false
      if(!quitting){publish();notify('scan',false)}
    }
  }
  const current=queue.then(run)
  queue=current.catch(()=>{})
  return current
}
async function importModels(which) {
  const folder=which==='folder'
  const answer=await dialog.showOpenDialog(panel,{title:folder?ui.library.folder:ui.library.file,
    properties:[folder?'openDirectory':'openFile','multiSelections'],
    ...(folder?{}:{filters:[{name:'Live2D',extensions:['zip','json','moc','moc3']}]})})
  if(answer.canceled)return null
  return importFiles(answer.filePaths)
}
async function installCore(){
  const selection=await dialog.showOpenDialog(panel,{title:ui.library.engine,properties:['openFile'],filters:[
    {name:'Cubism SDK for Web',extensions:['js','zip']}]})
  if(selection.canceled)return null
  let candidate
  try{candidate=await readCore(selection.filePaths[0])}catch{throw Error('CORE_FILE')}
  const ask=await dialog.showMessageBox(panel,{type:'question',message:help.CORE_ASK,detail:help.CORE_HINT+'\n\n'+candidate.name+
    '\nSHA-256  '+candidate.hash,buttons:[ui.common.cancel,ui.common.confirm],defaultId:0,cancelId:0})
  if(ask.response!==1)return null
  await cores.install(candidate)
  layout()
  publish()
  // A loaded SDK owns process-global state. A hot swap would mix incompatible API objects.
  setTimeout(()=>{for(const win of [pet,panel])if(alive(win))win.reload()},350)
  return true
}
async function transferRole(out){
  if(out){
    const name=store.role.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
    const data=store.exportRole()
    const selection=await dialog.showSaveDialog(panel,{title:ui.extra.backup,defaultPath:name+'.suzu.json',filters:[{name:'Suzu',extensions:['json']}]})
    if(selection.canceled)return false
    await fs.promises.writeFile(selection.filePath,data,{mode:0o600})
  }else{
    const selection=await dialog.showOpenDialog(panel,{title:ui.extra.restore,properties:['openFile'],filters:[{name:'Suzu',extensions:['json']}]})
    if(selection.canceled)return false
    const file=selection.filePaths[0]
    assert((await fs.promises.stat(file)).size<2000000,'LIMIT')
    const old=store.state.current
    store.importRole(await fs.promises.readFile(file,'utf8'))
    afterMutation(old)
  }
  return true
}
function who(event){
  const sender=event.sender
  if(sender.isDestroyed() || event.senderFrame!==sender.mainFrame)return ''
  if(alive(pet) && sender===pet.webContents && sender.getURL()===petUrl)return 'pet'
  if(alive(panel) && sender===panel.webContents && sender.getURL()===panelUrl)return 'panel'
  return ''
}
function errorText(err) {
  const message=String(err?.message||'')
  const [name,number]=message.split(' ')
  if(name==='BRIDGE')return browse.bridgeFail
  if(name==='THEME_HEX')return themeCopy.hex
  if(name==='THEME_LIMIT')return themeCopy.limit
  if(name==='THEME_DUPLICATE')return themeCopy.duplicate
  if(name==='THEME_STALE')return themeCopy.stale
  if(Object.hasOwn(help,name)) return help[name]+(name==='HTTP' && /^\d+$/.test(number)?' ('+number+')':'')
  if(!err?.code && /[\u4e00-\u9fff]/.test(message))return message.slice(0,350)
  if(dev)console.error('Suzu',err?.code || err?.name)
  return help.RETRY
}
async function handle(event,kind,value) {
  const source=who(event)
  assert(source,'UNSUPPORTED')
  if(kind==='state')return {...snapshot(source==='pet'),page:lastPage}
  if(kind==='voice.audio' && source==='pet'){
    assert(visible && !paused && !quitting && !suspended.size,'CANCEL')
    if(!value.part)send(panel,'voice.stop')
    return voiceService.audio(value)
  }
  assert(source==='panel','UNSUPPORTED')
  switch(kind) {
    case 'voice.configure':await voiceService.configure(value);publish();return snapshot()
    case 'voice.hasKey':return voiceService.hasKey(value)
    case 'voice.preview':
      if(!value.test)send(pet,'voice.stop')
      return voiceService.preview(value)
    case 'save': {
      const {action,body}=value
      if(body?.owner)assert(body.owner===store.role.id)
      mutation(action,body)
      return snapshot()
    }
    case 'chat.history':
      assert(value.owner===store.role.id)
      return store.history(value.owner,value.before)
    case 'chat.clear':
      assert(value.owner===store.role.id && !chat.busy())
      store.clear(value.owner);return true
    case 'chat.send':
      reader.userAction()
      try{return await chat.send(value)}finally{if(!quitting)reader.userAction('chat')}
    case 'chat.windows':return chat.windows()
    case 'chat.capture':return chat.choose(value)
    case 'chat.crop':return chat.crop(value)
    case 'ai.hasHeaders':return chat.hasHeaders(value)
    case 'ai.hasKey':return chat.hasKey(value)
    case 'ai.test':return chat.test(value)
    case 'ai.configure':endDraft(false);reader.stop();await chat.configure(value);publish();return snapshot()
    case 'reader.configure': {
      const result=await reader.configure(value)
      if(value.key==='disconnect')endDraft(false)
      return result
    }
    case 'reader.inspect':return reader.inspect()
    case 'reader.image':return reader.previewImage()
    case 'reader.apps':return reader.applications()
    case 'reader.permission':return chat.requestScreen()
    case 'reader.unlock':return chat.unlock()
    case 'reader.forget':reader.clearPreview();return true
    case 'reader.open':
      assert(reader.snapshot().live,'BRIDGE')
      if(!test)assert(!(await shell.openPath(reader.folder)),'BRIDGE')
      return true
    case 'library.folder':return importModels('folder')
    case 'library.file':return importModels('file')
    case 'library.drop':assert(Array.isArray(value) && value.length>0 && value.length<=12 && value.every(s=>path.isAbsolute(s)));return importFiles(value)
    case 'library.scan':return importFiles([inbox])
    case 'data.open':assert(!(await shell.openPath(data)));return true
    case 'library.open':assert(!(await shell.openPath(inbox)));return true
    case 'library.core':return installCore()
    case 'library.sdk':await shell.openExternal('https://www.live2d.com/en/sdk/download/web/');return true
    case 'role.export':return transferRole(true)
    case 'role.import':return transferRole(false)
    case 'copy':clipboard.writeText(cut(value,15000));return true
    default:throw Error('UNSUPPORTED')
  }
}
function ipc(){
  ipcMain.handle('suzu:call',async(event,kind,value)=>{
    try{return {ok:true,data:await handle(event,kind,value)}}
    catch(err){return {ok:false,error:errorText(err),code:err.message==='CANCEL'?'CANCEL':''}}
  })
  ipcMain.on('suzu:signal',(event,kind,payload)=>{
    const source=who(event)
    if(source==='pet')return petSignal(kind,payload)
    if(source!=='panel')return
    switch(kind) {
      case 'voice.cancel':voiceService.cancel('panel');break
      case 'themePreview':
        if(!payload){clearPreview();break}
        if(!wantPanel || !panel.isVisible())break
        try{
          themes.target(store.role,payload)
          themePreview={owner:store.role.id,modelId:payload.modelId,value:themes.choice(payload.value)}
          repaint()
        }catch{/* Ignore incomplete color input and stale preview frames. */}
        break
      case 'themeTry':
        if(wantPanel && visible && !paused && store.state.desktop.bubble)send(pet,'themeTry',true)
        break
      case 'ready':
        panelReady=true;dispatchDraft()
        if(reader.pending())send(panel,'browserQuestion',reader.pending())
        break
      case 'browserAttached':
        if(pendingDraft && payload?.id===pendingDraft.packet.id)endDraft(payload.accepted===true)
        break
      case 'close':panel.close();break
      case 'min':panel.minimize();break
      case 'max':panel.isMaximized()?panel.unmaximize():panel.maximize();break
      case 'quit':app.quit();break
      case 'page':
        if(Object.hasOwn(ui.nav,payload)){
          if(payload!=='theme')clearPreview()
          lastPage=payload
        }
        break
      case 'show':showPet(!!payload);break
      case 'recover':recover();break
      case 'pause':paused=!!payload;publish();break
      case 'stop':chat.stop();break
      case 'clearShot':chat.clearShot();break
      case 'react':if(typeof payload==='string' && /^[a-zA-Z]{2,20}$/.test(payload))react(payload);break
    }
  })
}
function inboxFolder(){
  // The app can be run from Desktop or Downloads without access to siblings.
  const folder=test&&process.env.SUZU_TEST_MODELS?process.env.SUZU_TEST_MODELS:path.join(builtins?data:side,'models')
  try {
    if(dev || fs.existsSync(folder)) {
      fs.mkdirSync(folder,{recursive:true})
      return folder
    }
  } catch {}
  const fallback=path.join(data,'models')
  fs.mkdirSync(fallback,{recursive:true})
  return fallback
}
async function start(){
  inbox=inboxFolder()
  configureWindows()
  cores=coreStore(path.join(data,'runtime'),path.join(root,'runtime'))
  library=createLibrary(path.join(data,'library'))
  store=openStore(path.join(data,'suzu.sqlite'),ui)
  greeting=say(store.role,'greeting')
  const credentials=mac && app.isPackaged?macCredentials({root,store,safeStorage}):safeStorage
  voiceService=createVoice({store,safeStorage:credentials,packDir:path.join(dev?path.join(assets,'private'):root,'voices/rana')})
  chat=createChat({store,safeStorage:credentials,desktopCapturer,systemPreferences,shell,notify,wantsJa:voiceService.wantsJa,
    onKeyAccess:(base,issue)=>{if(!quitting)reader?.keyAccess(base,issue)},
    ownSources:()=>[panel,pet].filter(alive).map(w=>w.getMediaSourceId())})
  let menuReader=''
  const vision=createVision({root,screen,desktopCapturer,nativeImage,powerMonitor,systemPreferences})
  reader=createReader({store,chat,data,root,vision,home:app.getPath('home'),testRoot:test?process.env.SUZU_TEST_ROOT:null,popupColors,
    available:()=>visible && !paused && !quitting && alive(pet) && pet.isVisible(),attach,
    notify:(name,value)=>{
      if(name==='reader')send(pet,'interest',value.interest.value)
      if(name==='observing')return send(pet,name,value)
      if(name==='reading' && alive(pet)){
        const b=pet.getBounds(),area=screen.getDisplayMatching(b).workArea
        const toward=(area.x+area.width/2-b.x-b.width/2)/area.width
        return send(pet,name,{...value,toward:Math.max(-.84,Math.min(.84,toward*2.3))})
      }
      notify(name,value)
      if(name==='reader' && menuReader!==value.enabled+':'+value.ambient+':'+value.screen.enabled){
        menuReader=value.enabled+':'+value.ambient+':'+value.screen.enabled
        refreshMenu()
      }
    }})
  protocol.handle('suzu',protocolHandler(path.join(project,'dist'),library,cores))
  ipc()
  models=await library.list()
  await importFiles(builtins && fs.existsSync(builtins)?[builtins,inbox]:[inbox],true)
  if(!test)makeTray()
  makePet()
  await reader.start()
  for(const [pause,resume] of [['suspend','resume'],['lock-screen','unlock-screen'],['user-did-resign-active','user-did-become-active']]){
    powerMonitor.on(pause,()=>{suspended.add(pause);reader.suspend(true);notify('voice.stop')})
    powerMonitor.on(resume,()=>{suspended.delete(pause);if(!suspended.size)reader.suspend(false)})
  }
  const background=process.argv.includes('--start-hidden') || (mac && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin)
  if(process.argv.includes('--theme'))open('theme')
  else if(process.argv.includes('--reader'))open('reader')
  else if(process.argv.includes('--panel') || (!background && (store.state.desktop.panel || (store.firstRun && isText()) || test)))open()
  else if(mac) app.dock?.hide()
  cursorTimer=setInterval(cursor,1000/40)
  for(const type of ['display-removed','display-metrics-changed','display-added'])screen.on(type,()=>{layout();settleAfterShow()})
  try {
    observer=fs.watch(inbox,{recursive:true,persistent:false},(_event,file)=>{
      if(file && /(?:^|[\\/])\./.test(file))return
      clearTimeout(refreshWatcher)
      refreshWatcher=setTimeout(()=>importFiles([inbox],true).catch(()=>{}),2000)
    })
    observer.on('error',()=>observer?.close())
  }catch{}
  app.on('activate',()=>{if(!quitting)open(lastPage)})
  app.on('second-instance',(_event,args)=>{if(!quitting)open(args.includes('--theme')?'theme':args.includes('--reader')?'reader':lastPage)})
}
app.on('window-all-closed',()=>{})
app.on('before-quit',()=>{
  quitting=true
  endDraft(false)
  reader?.close()
  voiceService?.clear()
  chat?.stop()
  clearInterval(cursorTimer)
  clearTimeout(settleTimer)
  clearTimeout(refreshWatcher)
  observer?.close()
})
app.on('will-quit',()=>{tray?.destroy();store?.close()})
if(!test && !app.requestSingleInstanceLock())app.quit()
else app.whenReady().then(start).catch(err=>{
  console.error('Suzu startup error',err)
  if(!test)dialog.showErrorBox('Suzu',errorText(err))
  app.quit()
})
