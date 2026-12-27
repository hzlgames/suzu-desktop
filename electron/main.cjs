'use strict'
const {collectionOf}=require('./collections.cjs')
const {app,BrowserWindow,ipcMain,Menu,Tray,screen,protocol,dialog,shell,nativeImage,desktopCapturer,
  safeStorage,systemPreferences,session,clipboard,powerMonitor,net} = require('electron')
const fs=require('node:fs')
const path=require('node:path')
const {openStore,assert,cut,personas,cap}=require('./data.cjs')
const {createFolders}=require('./folders.cjs')
const {createTransfer,isRolePackage}=require('./transfer.cjs')
const catalog=require('./catalog.cjs')
const {createLibrary}=require('./library.cjs')
const {coreStore,readCore,downloadCore,protocolHandler}=require('./assets.cjs')
const {createChat}=require('./chat.cjs')
const {banks}=require('./personas.cjs')
const {createPacks}=require('./packs.cjs')
const {packDialog}=require('./pack-dialog.cjs')
const {createVoice}=require('./voice.cjs')
const {macCredentials}=require('./credentials.cjs')
const {createReader}=require('./reader.cjs')
const {createVision}=require('./screen.cjs')
const browse=require('../resources/reader.json')
const themes=require('./themes.cjs')
const themeCopy=require('../resources/theme.json')
const {randomUUID}=require('node:crypto')
const {interactionLines}=require('./lines.cjs')
const {say}=require('./dialogue.cjs')
const {place,anchor,dimensions,atRest,petArea,controlInset}=require('./layout.cjs')
const ui=require('../resources/ui.json')
const {help}=require('../resources/system.json')
const mac=process.platform==='darwin'
const dev=!app.isPackaged
const test=dev && process.env.SUZU_TEST_ROOT && path.isAbsolute(process.env.SUZU_TEST_ROOT)
const project=app.getAppPath()
const root=dev?project:process.resourcesPath
const fixtures=test && !process.env.SUZU_TEST_BLANK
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
const libraryDir=path.join(data,'library')
const modelFolder=path.join(data,'models')
let folders,transfer,packs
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
  const adapter=catalog.recognize(model)
  return {id,name,version,entry,warnings,generated,expressions:expressions.length,textures,motions:motions.length,
    label:catalog.label(model,store.state),aliases:adapter?[adapter.member.aliases,adapter.member.key,adapter.member.name].join(' '):'',performance:!!adapter?.performance}
}
function snapshot(isPet=false){
  const {desktop,ai,characters,current}=store.state
  const role=store.role
  const shown=activeLook()
  const list=isPet?[{...role,voice:undefined,prompt:'',notes:[],looks:[shown],modelThemes:undefined,theme:undefined}]:characters.map(({voice,...profile})=>profile)
  const entries=isPet?models.filter(m=>m.id===shown?.modelId):models
  return {
    current,greeting,lines:isPet?interactionLines(role):{},characters:list,desktop,voice:voiceService.view(isPet),ai:isPet?null:ai,platform:process.platform,version:app.getVersion(),visible,paused,
    // The first paint can precede the first cursor event, especially on a cold start.
    interest:isPet?reader?.snapshot().interest.value:undefined,toolbarInset:isPet?inset:0,theme:visualState(isPet),
    aiSettings:isPet?undefined:store.aiSettings(),
    hasHeaders:!isPet && ai.preset==='custom' && chat.hasHeaders(ai.base),hasKey:!isPet && chat.hasKey(ai.base),models:entries.map(asInfo),cores:cores.info(),
    templates:isPet?[]:Object.entries(personas).map(([key,{name,tagline}])=>({key,name,tagline})),
    scanning,issues:isPet?[]:issues,suggestions:isPet?[]:(banks[collectionOf(role)]?.suggestions || []),examples:isPet?[]:(personas[collectionOf(role)]?.examples || []),
    modelFolder:isPet?'':modelFolder,packaged:app.isPackaged,reader:isPet?null:reader?.snapshot()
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
  if(action==='role.update'||action==='role.restore')greeting=say(store.role,'greeting')
  if(['theme.apply','theme.inherit','theme.follow'].includes(action))themePreview=null
  afterMutation(old,appearance)
  if(['role.add','role.remove','role.update','role.restore','look.bind','look.save','look.remove','library.assign','library.rename'].includes(action))void updateFolders()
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
function libraryTask(run){
  const current=queue.then(run)
  queue=current.catch(()=>{})
  return current
}
async function syncFolders(){
  try{
    const result=await folders.sync(catalog.groups(store.state,models))
    return result.warnings
  }catch(err){return ['模型已保存，整理文件夹时遇到问题。'+errorText(err)]}
}
function updateFolders(){
  return libraryTask(async()=>{
    const errors=await syncFolders()
    if(errors.length && !quitting){issues=errors.slice(0,30);publish()}
  })
}
function orderModels(list){
  return list.sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
}
async function collectSource(source,hints){
  const entries=[]
  const report=await library.importPath(source,{onModel:(m,info)=>entries.push([m,info])})
  const single=report.models.length===1
  const folder=(await fs.promises.lstat(source)).isDirectory()
  const name=path.basename(source,folder?'':path.extname(source))
  for(const [m,{entry,archive}] of entries){
    const dirs=entry.split('/').slice(0,-1)
    const outer=dirs[0]
    const group=!single && dirs.length>=2?outer:''
    const effective=dirs.at(-1)
    const isGeneric=/^(model3?|default|index|live2d|assets?|runtime)$/i.test(m.name)
    const suggested=effective && (isGeneric||dirs.length>=2) ? effective :
      single && (folder||/\.zip$/i.test(source)) ? name : m.name
    hints.set(m.id,{name:suggested,source,group:group||(!single && folder && !archive && !/^(models?|live2d|模型|我的模型)$/i.test(name)?name:'')})
  }
  return report
}
function managePack(action,owner,file){
  return libraryTask(async()=>{
    const before=store.state.current,appearance=activeLook()?.id
    const changed=await packDialog({dialog,panel,packs,store,owner,action,file})
    if(action==='voice.packExport')return changed
    if(!changed)return null
    if(before===store.state.current){
      voiceService.clear()
      greeting=say(store.role,'greeting')
    }
    afterMutation(before,appearance)
    return snapshot()
  })
}
async function importFiles(paths,{startup=false,scan=false,touched}={}){
  assert(paths.length<=512,'一次最多选 512 项。也可以直接选包含它们的文件夹。')
  if(!startup)for(const file of paths){
    if(/\.suzu-voice\.zip$/i.test(file)){
      assert(paths.length===1,'请一次导入一个语音包。')
      const result=await managePack('voice.packImport',store.state.current,file)
      return result?{voice:result.voice.packName}:null
    }
    if(!await isRolePackage(file))continue
    assert(paths.length===1,'请一次导入一个角色包。')
    return {preview:await transfer.preview(file)}
  }
  return libraryTask(async()=>{
    scanning=true
    notify('scan',true)
    const previous=new Set(models.map(item=>item.id))
    const picked=new Map(),hints=new Map(),warnings=[]
    let folderChanged=false
    const before=activeLook()?.id
    const old=store.state.current
    try{
      for(const source of paths){
        try{
          const report=startup?await library.importPath(source):await collectSource(source,hints)
          for(const m of report.models)picked.set(m.id,m)
          warnings.push(...report.warnings)
        }catch(err){warnings.push(path.basename(source)+' · '+errorText(err))}
      }
      if(scan || startup){
        try{
          const report=await folders.scan({touched})
          folderChanged=report.changed
          for(const m of report.models)picked.set(m.id,m)
          for(const [id,hint] of report.hints)hints.set(id,hint)
          warnings.push(...report.warnings)
        }catch(err){warnings.push('模型文件夹 · '+errorText(err))}
      }
      if(quitting)return
      if(!startup && !folderChanged && !warnings.length && !picked.size && scan){
        issues=[]
        return {count:0,added:0,warnings:[],scan:true}
      }
      models=orderModels(await library.list())
      const added=models.filter(m=>!previous.has(m.id))
      const manual=!startup && !scan
      warnings.push(...store.seed(models,cores.info(),{hints,manual:manual?new Set(picked.keys()):undefined,fresh:startup && store.firstRun}))
      issues=[...warnings,...await syncFolders()].slice(0,30)
      if(startup || old!==store.state.current)greeting=say(store.role,'greeting')
      if(!startup && (old!==store.state.current||before!==activeLook()?.id))afterMutation(old,before)
      // Explicit imports get an editable destination. Reimporting a familiar model
      // is useful when the same files should be attached to a second character.
      const selection=[...picked.values()]
      return {count:picked.size,added:added.length,warnings:issues,scan,
        groups:manual?catalog.suggestions(store.state,selection,hints):[]}
    } finally{
      scanning=false
      if(!quitting){publish();notify('scan',false)}
    }
  })
}
async function packageDialog(out,options){
  const raw=options?.all?'我的角色':store.role.name
  const name=raw.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
  const filters=[{name:'Suzu 角色包',extensions:['zip']}]
  const choice=out?await dialog.showSaveDialog(panel,{title:'导出角色包',defaultPath:'Suzu - '+name+'.suzu.zip',filters}):
    await dialog.showOpenDialog(panel,{title:'导入角色包',filters,properties:['openFile']})
  if(choice.canceled)return null
  if(!out)return transfer.preview(choice.filePaths[0])
  return libraryTask(()=>transfer.exportZip(choice.filePath,options))
}
function importPackage(value){
  return libraryTask(async()=>{
    const before=activeLook()?.id,old=store.state.current
    const {models:list,...summary}=await transfer.importZip(value.token,{notes:value.notes===true,roles:value.roles,unassigned:value.unassigned===true,voices:value.voices===true})
    models=orderModels(list)
    issues=(await syncFolders()).slice(0,30)
    afterMutation(old,before)
    return summary
  })
}
async function importModels(which) {
  const folder=which==='folder'
  const answer=await dialog.showOpenDialog(panel,{title:folder?ui.library.folder:ui.library.file,
    properties:[folder?'openDirectory':'openFile','multiSelections'],
    ...(folder?{}:{filters:[{name:'Live2D',extensions:['zip','json','moc','moc3']}]})})
  if(answer.canceled)return null
  return importFiles(answer.filePaths)
}
async function chooseCore(){
  const selection=await dialog.showOpenDialog(panel,{title:ui.library.engine,properties:['openFile'],filters:[
    {name:'Cubism SDK for Web',extensions:['js','zip']}]})
  if(selection.canceled)return null
  let candidate
  try{candidate=await readCore(selection.filePaths[0])}catch{throw Error('CORE_FILE')}
  const ask=await dialog.showMessageBox(panel,{type:'question',message:help.CORE_ASK,detail:help.CORE_HINT+'\n\n'+candidate.name+
    '\nSHA-256  '+candidate.hash,buttons:[ui.common.cancel,ui.common.confirm],defaultId:0,cancelId:0})
  if(ask.response!==1)return null
  return candidate
}
let installingCore=false
async function installCore(online){
  if(installingCore || (online && cores.info()[3]))return null
  installingCore=true
  try{
    const candidate=online?await downloadCore((url,options)=>net.fetch(url,options)):await chooseCore()
    if(!candidate)return null
    try{await cores.install(candidate)}catch{throw Error('CORE_WRITE')}
  }finally{installingCore=false}
  layout()
  publish()
  // A loaded SDK owns process-global state. A hot swap would mix incompatible API objects.
  setTimeout(()=>{for(const win of [pet,panel])if(alive(win))win.reload()},350)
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
    case 'voice.packImport':
    case 'voice.packExport':
    case 'voice.packDetach':return managePack(kind,value.owner)
    case 'voice.configure':await voiceService.configure(value);publish();return snapshot()
    case 'voice.hasKey':return voiceService.hasKey(value)
    case 'voice.system':return voiceService.systemVoices()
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
    case 'library.drop':assert(Array.isArray(value) && value.length>0 && value.every(s=>typeof s==='string' && path.isAbsolute(s)));return importFiles(value)
    case 'library.scan':return importFiles([],{scan:true,touched:null})
    case 'data.open':assert(!(await shell.openPath(data)));return true
    case 'library.open':{
      await queue
      const dir=value?.id?await folders.locate(value.id,value.groupId):modelFolder
      assert(dir && (await fs.promises.lstat(dir)).isDirectory(),'没有找到模型目录。请在模型库里刷新后重试。')
      assert(!(await shell.openPath(dir)),'无法打开模型文件夹。请检查本机访问权限。')
      return true
    }
    case 'transfer.preview':return packageDialog(false)
    case 'transfer.export':return packageDialog(true,value)
    case 'transfer.import':return importPackage(value)
    case 'library.core':return installCore(false)
    case 'library.download':return installCore(true)
    case 'library.sdk':await shell.openExternal('https://www.live2d.com/zh-CHS/sdk/download/web/');return true
    case 'library.proprietary':await shell.openExternal('https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_cn.html');return true
    case 'library.openLicense':await shell.openExternal('https://www.live2d.com/eula/live2d-open-software-license-agreement_cn.html');return true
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
async function start(){
  fs.mkdirSync(modelFolder,{recursive:true,mode:0o700})
  configureWindows()
  cores=coreStore(path.join(data,'runtime'),fixtures?path.join(project,'runtime'):null)
  library=createLibrary(libraryDir)
  if(fixtures)require(path.join(project,'tests/fixtures.cjs'))
  store=openStore(path.join(data,'suzu.sqlite'),ui)
  folders=createFolders({root:modelFolder,library})
  packs=createPacks(path.join(data,'voices'))
  transfer=createTransfer({library,store,packs})
  greeting=say(store.role,'greeting')
  const credentials=mac && app.isPackaged?macCredentials({root,store,safeStorage}):safeStorage
  voiceService=createVoice({store,safeStorage:credentials,packs})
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
  const source=(test && process.env.SUZU_TEST_MODELS) || (fixtures && path.join(project,'models'))
  await importFiles(source && fs.existsSync(source) && source!==modelFolder?[source]:[],{startup:true})
  if(!test)makeTray()
  makePet()
  await reader.start()
  for(const [pause,resume] of [['suspend','resume'],['lock-screen','unlock-screen'],['user-did-resign-active','user-did-become-active']]){
    powerMonitor.on(pause,()=>{suspended.add(pause);reader.suspend(true);notify('voice.stop')})
    powerMonitor.on(resume,()=>{suspended.delete(pause);if(!suspended.size)reader.suspend(false)})
  }
  const background=process.argv.includes('--start-hidden') || (mac && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin)
  if(process.argv.includes('--library'))open('library')
  else if(process.argv.includes('--theme'))open('theme')
  else if(process.argv.includes('--reader'))open('reader')
  else if(store.firstRun && !test && !models.length && !background && !process.argv.includes('--panel'))open('library')
  else if(process.argv.includes('--panel') || (!background && (store.state.desktop.panel || (store.firstRun && isText()) || test)))open()
  else if(mac) app.dock?.hide()
  cursorTimer=setInterval(cursor,1000/40)
  for(const type of ['display-removed','display-metrics-changed','display-added'])screen.on(type,()=>{layout();settleAfterShow()})
  try {
    let changes=new Set()
    observer=fs.watch(modelFolder,{recursive:true,persistent:false},(_event,file)=>{
      if(file && /(?:^|[\\/])\./.test(file))return
      if(!file || changes?.size>=10000)changes=null
      else changes?.add(file)
      clearTimeout(refreshWatcher)
      refreshWatcher=setTimeout(()=>{
        const touched=changes && [...changes]
        changes=new Set()
        void importFiles([],{scan:true,touched}).catch(()=>{})
      },2000)
    })
    observer.on('error',()=>observer?.close())
  }catch{}
  app.on('activate',()=>{if(!quitting)open(lastPage)})
  app.on('second-instance',(_event,args)=>{if(!quitting)open(args.includes('--library')?'library':args.includes('--theme')?'theme':args.includes('--reader')?'reader':lastPage)})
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
