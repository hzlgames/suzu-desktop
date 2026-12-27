'use strict'
importScripts('copy.js','policy.js')
const ui=SuzuCopy
const watchId='suzu-watch'
const uuid=/^[a-f0-9-]{36}$/i
const popup=chrome.runtime.getURL('popup.html')
const failure=(code='failed')=>({ok:false,code})
const browser=/Edg\//.test(navigator.userAgent)?'edge':'chrome'
// Discovery never reads a document. The current desktop policy is checked
// again at extraction, before any pixels or excerpts can leave the page.
const candidateSite=url=>SuzuPolicy.site(url,true)||SuzuPolicy.site(url)
const commentsFor=(pref,state)=>pref.comments===undefined?state.relaxed===true:pref.comments===true
const native=async message=>{
  try{
    const result=await chrome.runtime.sendNativeMessage(SuzuHost,{...message,browser})
    if(result?.ok){retryAfter=0;listen()}
    return result
  }
  catch{return failure('unlinked')}
}
// The desktop can request one fresh read. Only a random ID crosses this
// channel. The focused document still passes the complete ambient policy.
let port,retryAfter=0,restarts=0,reconnect
function listen(){
  if(port || Date.now()<retryAfter)return
  try{
    const live=port=chrome.runtime.connectNative(SuzuHost)
    live.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError
      if(port!==live)return
      port=null
      // Reattach on a desktop update even if the active tab did not change.
      // Stop retrying after a short grace period when Suzu has really quit.
      if(restarts>0){
        const ms=[9000,4000,1000][--restarts]
        retryAfter=Date.now()+ms
        clearTimeout(reconnect)
        reconnect=setTimeout(listen,ms+50)
      }else retryAfter=Date.now()+2000
    })
    live.onMessage.addListener(message=>{
      if(message?.type==='listening'){restarts=3;clearTimeout(reconnect)}
      if(message?.type==='look' && uuid.test(message.id))void look(message.id)
    })
    live.postMessage({type:'listen',browser})
  }catch{port=null;retryAfter=Date.now()+2000}
}
async function look(id){
  let focused=false
  try{
    const win=await chrome.windows.getLastFocused()
    if(!win?.focused || win.incognito)return
    focused=true
    const [tab]=await chrome.tabs.query({active:true,windowId:win.id})
    const site=candidateSite(tab?.url)
    if(!tab?.id || !site || tab.incognito || tab.pendingUrl || tab.discarded ||
      preference(await readSites(),site).blocked || !await granted(site))throw Error()
    const [frame]=await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},
      func:()=>!document.hidden && document.hasFocus()})
    if(!frame?.result || !frame.documentId)throw Error()
    const response=await activity({type:'tick',id,invited:true},{frameId:0,tab,documentId:frame.documentId,url:tab.url})
    if(!response?.ok)throw Error()
  }catch{
    if(focused)await native({type:'inviteSkipped',id})
  }
}
const status=()=>native({type:'status'})
const grantPattern=site=>site+'/*'
const granted=async site=>!!site && chrome.permissions.contains({origins:[grantPattern(site)]})
const active=new Map()
const readSites=async()=>(await chrome.storage.local.get('sites')).sites||{}
const configureAccess=()=>chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
const scopes=['https://*/*','http://*/*']
const siteKey=site=>'https://'+new URL(site).hostname
const preference=(sites,site)=>sites[siteKey(site)]||{}
function modeFor(pref,state){
  if(pref.blocked)return 'blocked'
  if(!state.grant || state.locked || pref.local)return 'local'
  return state.publicWeb || pref.grant===state.grant?'cloud':'local'
}
let operations=Promise.resolve()
function serial(fn){
  const task=operations.then(fn,fn)
  operations=task.catch(()=>{})
  return task
}
async function cancelJob(id,job){
  if(active.get(id)!==job)return
  active.delete(id)
  if(job.sent)await native({type:'cancel',id})
}
async function cancelIf(matches){
  await Promise.all([...active].filter(([,job])=>matches(job)).map(([id,job])=>cancelJob(id,job)))
}
// Only in-flight proposals use tab state. URLs never cross the native bridge.
chrome.tabs.onRemoved.addListener(id=>{cancelIf(job=>job.tabId===id)})
chrome.tabs.onActivated.addListener(({tabId,windowId})=>{
  listen()
  cancelIf(job=>job.windowId===windowId && job.tabId!==tabId)
  // Tabs left open during installation do not have dynamic scripts yet.
  ensureWatch(tabId).catch(()=>{})
})
chrome.windows.onFocusChanged.addListener(windowId=>{
  if(windowId!==chrome.windows.WINDOW_ID_NONE)listen()
  cancelIf(job=>job.windowId!==windowId)
})
chrome.tabs.onUpdated.addListener((tabId,change)=>{
  if(change.status==='loading'||change.url)cancelIf(job=>job.tabId===tabId)
})
chrome.permissions.onRemoved.addListener(()=>{cancelIf(()=>true)})
async function sync(wakeAll=false){
  const sites=await readSites()
  const blocked=Object.keys(sites).filter(key=>sites[key].blocked && candidateSite(key)===key)
  const config={id:watchId,js:['policy.js','watch.js'],matches:scopes,
    excludeMatches:blocked.map(key=>'*://'+new URL(key).hostname+'/*'),
    allFrames:false,runAt:'document_idle',persistAcrossSessions:true}
  const [existing]=await chrome.scripting.getRegisteredContentScripts({ids:[watchId]})
  if(existing)await chrome.scripting.updateContentScripts([config])
  else await chrome.scripting.registerContentScripts([config])
  if(wakeAll)await wake()
}
async function ensureWatch(tabId){
  const tab=await chrome.tabs.get(tabId)
  const site=candidateSite(tab.url)
  if(!site || tab.incognito || tab.discarded || !tab.active || tab.status!=='complete' ||
     preference(await readSites(),site).blocked || !await granted(site))return
  await chrome.scripting.executeScript({target:{tabId},files:['policy.js','watch.js']})
}
async function wake(site,detach=false){
  const tabs=await chrome.tabs.query(site?{url:'*://'+new URL(site).hostname+'/*'}:{active:true,lastFocusedWindow:true})
  for(const tab of tabs){
    if(tab.incognito || tab.discarded || !tab.id)continue
    try{
      await chrome.tabs.sendMessage(tab.id,{type:detach?'detach':'restart'},{frameId:0})
    }catch{
      if(!detach && candidateSite(tab.url)){
        await chrome.scripting.executeScript({target:{tabId:tab.id},files:['policy.js','watch.js']}).catch(()=>{})
      }
    }
  }
}
function initialize(){
  listen()
  serial(async()=>{
    await configureAccess()
    await chrome.contextMenus.removeAll()
    chrome.contextMenus.create({id:'draft',title:ui.context,contexts:['selection'],documentUrlPatterns:scopes})
    await sync(true)
  }).catch(()=>{})
}
chrome.runtime.onInstalled.addListener(initialize)
chrome.runtime.onStartup.addListener(initialize)
async function modify({site,type,grant}){
  if(!site || candidateSite(site)!==site)return failure('noPermission')
  const sites=await readSites(),key=siteKey(site),pref={...preference(sites,site)}
  await cancelIf(job=>siteKey(job.site)===key)
  if(type==='remove'){
    sites[key]={blocked:true}
  }else if(type==='allow' || type==='reset'){
    delete sites[key]
  }else if(type==='comments'){
    if(pref.blocked || !key.endsWith('.bilibili.com'))return failure('noPermission')
    sites[key]={...pref,comments:grant===true}
  }else if(type==='cloud'){
    if(pref.blocked)return failure('noPermission')
    const state=await status()
    if(grant && grant!==state.grant)return failure('soon')
    sites[key]={...pref,local:!grant,grant:grant || ''}
  }else return failure()
  await configureAccess()
  await chrome.storage.local.set({sites})
  await sync()
  await wake(site,type==='remove')
  return {ok:true}
}
async function foreground(tabId,site,url){
  const tab=await chrome.tabs.get(tabId)
  if(!tab.active || tab.incognito || tab.discarded || tab.pendingUrl || candidateSite(tab.url)!==site || (url && tab.url!==url))return false
  return (await chrome.windows.get(tab.windowId)).focused
}
// The toolbar popup itself can have window focus on macOS. For an explicit
// attachment pin the tab to the popup's original window and live document.
// Ambient reads still require the foreground window and document.hasFocus().
async function popupTab(m){
  const tab=await chrome.tabs.get(m.tabId)
  return tab.windowId===m.windowId && tab.active && !tab.incognito && !tab.discarded && !tab.pendingUrl &&
    tab.url===m.url && !!candidateSite(tab.url)
}
function format(clip){
  const fields=['site','title','part','up','playback','introField','subtitle','comments','body']
  return fields.filter(k=>clip[k]).map(k=>k==='body'?clip[k]:ui[k]+'  '+clip[k]).join('\n').slice(0,20000)
}
async function extract(tabId,mode,documentId,comments=false,visual=false,relaxed=false){
  const tab=await chrome.tabs.get(tabId)
  if(!tab?.active || tab.incognito)return failure('unavailable')
  const code=SuzuPolicy.check(tab.url,mode==='ambient'||mode==='picture',relaxed)
  if(code)return failure(code)
  const files=['policy.js','extract.js']
  if(mode==='article')files.unshift('defuddle.js')
  const target=documentId?{tabId,documentIds:[documentId]}:{tabId,frameIds:[0]}
  let result,document
  try{
    const [injected]=await chrome.scripting.executeScript({target,files})
    document=injected.documentId
    const [answer]=await chrome.scripting.executeScript({target:{tabId,documentIds:[injected.documentId]},
      func:(choice,include,see,wide)=>globalThis.SuzuRead(choice,include,see,wide),args:[mode,comments,visual,relaxed===true]})
    result=answer.result
  }catch{return failure('unavailable')}
  if(!result || result.code)return failure(result?.code||'empty')
  if(result.site!==new URL(tab.url).hostname)return failure('unavailable')
  const clip={ok:true,excerpt:format(result),kind:result.kind,partial:result.partial,site:result.site,documentId:document}
  if(mode==='ambient'||mode==='picture'){
    clip.visual=result.visual===true
    clip.visualBlock=result.visualBlock
    clip.playing=result.playing===true
    for(const field of ['title','part','subtitle','comments','playback'])clip[field]=result[field]||''
  }
  if(mode!=='ambient' && mode!=='picture' && result.kind==='bili'){
    const {introField,subtitle,comments,...base}=result
    clip.video={base:format(base),introField,subtitle,comments}
  }
  return clip
}
// A delayed answer is never shown on a different article, part, or text block.
function stillRelevant(before,after,elapsed=0){
  if(before.kind!==after.kind || before.title!==after.title || before.part!==after.part)return false
  if(before.kind==='bili'){
    const seconds=s=>s?.split(' / ')[0].split(':').reduce((n,s)=>n*60+Number(s),0)
    const advance=seconds(after.playback)-seconds(before.playback)
    if(advance< -1 || advance>elapsed/1000*3+2)return false
    if(before.subtitle && before.subtitle!==after.subtitle && !after.subtitle?.includes(before.subtitle) &&
       !(advance>0 && elapsed<14000))return false
    if(before.comments && before.comments!==after.comments)return false
    return true
  }
  const plain=value=>value.toLowerCase().replace(/[\s\p{P}\d]/gu,'')
  const body=value=>plain(value.split('\n').filter(line=>!line.startsWith(ui.site+'  ')&&!line.startsWith(ui.title+'  ')).join(' '))
  const a=body(before.excerpt),b=body(after.excerpt)
  if(a===b)return true
  let shared=0,total=0
  for(let i=0;i+8<=a.length;i+=8){total++;if(b.includes(a.slice(i,i+8)))shared++}
  return total>=4 && shared/total>=0.6
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function activity(m,sender){
  if(sender.frameId!==0 || !sender.documentId || !uuid.test(m.id) || sender.tab.incognito)return {stop:true}
  const tabId=sender.tab.id
  if(m.type==='cancel'){
    const job=active.get(m.id)
    if(job?.document===sender.documentId)await cancelJob(m.id,job)
    return {ok:true}
  }
  if(m.type!=='tick' || active.has(m.id))return failure()
  const site=candidateSite(sender.url)
  if(!site)return failure('sensitive')
  const job={document:sender.documentId,tabId,windowId:sender.tab.windowId,site,sent:false}
  active.set(m.id,job)
  try{
    if(!await granted(site))return failure('noPermission')
    const pref=preference(await readSites(),site)
    if(pref.blocked)return {stop:true}
    const url=(await chrome.tabs.get(tabId)).url
    if(!await foreground(tabId,site,url))return failure('unavailable')
    const state=await native({type:'status',watch:true,invite:m.invited?m.id:undefined})
    if(!state.ok)return state
    if(SuzuPolicy.site(url,state.relaxed)!==site)return failure('sensitive')
    if(state.reason)return {retry:state.retry||24000}
    const mode=modeFor(pref,state)
    const grant=mode==='cloud'?state.grant:''
    if(!grant && !(state.localTopics||state.rana))return failure('roleHint')
    const comments=commentsFor(pref,state)
    async function allowed(){
      if(!active.has(m.id) || !await foreground(tabId,site,url) || !await granted(site))return false
      const now=preference(await readSites(),site)
      return active.has(m.id) && modeFor(now,state)===mode && commentsFor(now,state)===comments
    }
    if(!await allowed())return failure()
    const visual=!!grant && state.screen===true
    const clip=await extract(tabId,'ambient',sender.documentId,comments,visual,state.relaxed)
    if(!clip.ok || !await allowed())return failure(clip.code)
    const meta={id:m.id,grant,revision:state.revision}
    job.sent=!!grant
    const result=await native({...meta,type:'ambient',excerpt:clip.excerpt,kind:clip.kind,confirm:true,invited:m.invited===true,
      visual:clip.visual,visualBlock:clip.visualBlock,playing:clip.playing})
    if(result.code!=='pending'){
      job.sent=false
      return result
    }
    // Short polls keep MV3 alive while the model works. Only the first
    // message contains page text; all later checks are local to the browser.
    const start=Date.now()
    while(active.has(m.id) && Date.now()-start<82000){
      const at=Date.now()
      if(!await allowed())return failure('unavailable')
      const packet=await native({...meta,type:'poll',wait:true})
      if(packet.code==='ready'){
        const fresh=await extract(tabId,'ambient',sender.documentId,comments,visual,state.relaxed)
        if(!fresh.ok || clip.visual && !fresh.visual || !stillRelevant(clip,fresh,Date.now()-start) || !await allowed())return failure('unavailable')
        const done=await native({...meta,type:'deliver'})
        job.sent=false
        return done
      }
      if(packet.code!=='pending')return packet
      if(Date.now()-at<750)await pause(900)
      const [check]=await chrome.scripting.executeScript({target:{tabId,documentIds:[sender.documentId]},func:wide=>globalThis.SuzuSafe?.(wide)===true,args:[state.relaxed===true]})
      if(!check?.result)return failure('sensitive')
    }
    return failure('unavailable')
  }finally{
    await cancelJob(m.id,job)
  }
}
// An explicit attachment in the extension uses the current tab's pixels.
// Keep the browser popup, desktop and unrelated windows out of this preview.
// The automatic path above uses the desktop's already authorized display.
async function checkPicture(m){
  const site=candidateSite(m.url)
  if(!site || !m.documentId || !await popupTab(m) || !await granted(site))return failure('pictureChanged')
  const state=await status()
  const pref=preference(await readSites(),site)
  if(!state.webPhotos || state.revision!==m.revision || modeFor(pref,state)!=='cloud')return failure('soon')
  const clip=await extract(m.tabId,'picture',m.documentId,commentsFor(pref,state),true,state.relaxed)
  if(!clip.ok)return clip
  if(!clip.visual)return failure(clip.visualBlock==='comments'?'pictureComments':'picturePrivate')
  if(!await popupTab(m))return failure('pictureChanged')
  return {ok:true,grant:state.grant}
}
async function fromPopup(m){
  switch(m.type){
    case 'state':{
      await configureAccess()
      return {ok:true,desktop:await native({type:'status',popup:true}),sites:await readSites()}
    }
    case 'read':{
      if(!['smart','viewport','article'].includes(m.mode))return failure('unavailable')
      const desktop=await status()
      const clip=await extract(m.tabId,m.mode,undefined,false,false,desktop.relaxed)
      if(clip.code==='empty' && m.allowPicture && desktop.webPhotos && await popupTab(m)){
        const pref=preference(await readSites(),candidateSite(m.url))
        if(modeFor(pref,desktop)!=='cloud')return clip
        const photo=await extract(m.tabId,'picture',undefined,commentsFor(pref,desktop),true,desktop.relaxed)
        if(photo.visual)return photo
      }
      return clip
    }
    case 'picture':{
      const check=await checkPicture(m)
      if(!check.ok)return check
      let image
      try{image=await chrome.tabs.captureVisibleTab(m.windowId,{format:'jpeg',quality:90})}
      catch{return failure('pictureUnavailable')}
      const after=await checkPicture(m)
      return after.ok && after.grant===check.grant?{ok:true,image}:failure('unavailable')
    }
    case 'allow':case 'remove':case 'reset':case 'cloud':case 'comments':return serial(()=>modify(m))
    case 'ask':{
      if(m.webImage!==undefined){
        if(typeof m.webImage!=='string' || !m.webImage || m.webImage.length>700000)return failure('pictureUnavailable')
        const check=await checkPicture(m)
        if(!check.ok)return check
        return native({type:'ask',excerpt:m.excerpt,question:m.question,revision:m.revision,grant:check.grant,webImage:m.webImage})
      }
      return native({type:'ask',excerpt:m.excerpt,question:m.question,revision:m.revision})
    }
    case 'draft':case 'react':
      return native({type:m.type,excerpt:m.excerpt,question:m.question,revision:m.revision})
    default:return failure()
  }
}
chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || !m || typeof m!=='object')return
  if(m.type==='hello' && sender.frameId===0 && sender.tab){listen();respond({ok:true});return}
  const action=sender.url===popup?fromPopup(m):sender.tab?activity(m,sender):Promise.resolve(failure())
  action.then(respond,()=>respond(failure()))
  return true
})
async function shortcut(tab,selected=false){
  if(!tab?.id||tab.incognito)return
  let result
  try{
    const state=await status()
    const clip=await extract(tab.id,selected?'selection':'smart',undefined,false,false,state.relaxed)
    result=clip.ok?await native({type:'draft',excerpt:clip.excerpt}):clip
  }catch{result=failure()}
  const tabId=tab.id
  const title=result.ok?ui.attached:ui[result.code]||ui.shortcutFail
  await chrome.action.setTitle({tabId,title})
  await chrome.action.setBadgeBackgroundColor({tabId,color:result.ok?'#327762':'#ad5b48'})
  await chrome.action.setBadgeText({tabId,text:result.ok?'✓':'!'})
  setTimeout(()=>{
    chrome.action.setBadgeText({tabId,text:''}).catch(()=>{})
    chrome.action.setTitle({tabId,title:ui.name}).catch(()=>{})
  },4500)
}
chrome.commands.onCommand.addListener((command,tab)=>{if(command==='draft')shortcut(tab).catch(()=>{})})
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(info.menuItemId==='draft' && !info.editable && !info.frameId)shortcut(tab,true).catch(()=>{})
})
