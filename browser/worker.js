'use strict'
importScripts('copy.js','policy.js')
const ui=SuzuCopy
const watchId='suzu-watch'
const uuid=/^[a-f0-9-]{36}$/i
const popup=chrome.runtime.getURL('popup.html')
const failure=(code='failed')=>({ok:false,code})
const native=async message=>{
  try{return await chrome.runtime.sendNativeMessage(SuzuHost,message)}
  catch{return failure('unlinked')}
}
const status=()=>native({type:'status'})
const grantPattern=site=>site+'/*'
const granted=async site=>!!site && (await chrome.permissions.getAll()).origins.includes(grantPattern(site))
const active=new Map()
// Listen to tab lifecycle only while a foreground request can be cancelled.
const stops=[
  [chrome.tabs.onRemoved,id=>{cancelIf(job=>job.tabId===id)}],
  [chrome.tabs.onActivated,({tabId,windowId})=>{cancelIf(job=>job.windowId===windowId && job.tabId!==tabId)}],
  [chrome.windows.onFocusChanged,windowId=>{cancelIf(job=>job.windowId!==windowId)}],
  [chrome.tabs.onUpdated,(tabId,change)=>{
    if(change.status==='loading'||change.url)cancelIf(job=>job.tabId===tabId)
  }]
]
function release(id){
  active.delete(id)
  if(!active.size)for(const [event,fn] of stops)event.removeListener(fn)
}
async function cancelJob(id,job){
  release(id)
  if(job.sent)await native({type:'cancel',id})
}
async function cancelIf(matches){
  await Promise.all([...active].filter(([,job])=>matches(job)).map(([id,job])=>cancelJob(id,job)))
}
const readSites=async()=>(await chrome.storage.local.get('sites')).sites||{}
const configureAccess=()=>chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
let operations=Promise.resolve()
function serial(fn){
  const task=operations.then(fn,fn)
  operations=task.catch(()=>{})
  return task
}
async function sync(wakeAll=false){
  const sites=await readSites()
  const {origins}=await chrome.permissions.getAll()
  let dirty=false
  for(const site of Object.keys(sites)){
    if(SuzuPolicy.site(site)!==site || !origins.includes(grantPattern(site))){delete sites[site];dirty=true}
  }
  if(dirty)await chrome.storage.local.set({sites})
  const matches=Object.keys(sites).map(grantPattern)
  const [existing]=await chrome.scripting.getRegisteredContentScripts({ids:[watchId]})
  if(!matches.length){
    if(existing)await chrome.scripting.unregisterContentScripts({ids:[watchId]})
    return
  }
  const config={id:watchId,js:['watch.js'],matches,allFrames:false,runAt:'document_idle',persistAcrossSessions:true}
  if(existing)await chrome.scripting.updateContentScripts([config])
  else await chrome.scripting.registerContentScripts([config])
  if(wakeAll)for(const site of Object.keys(sites))await wake(site)
}
async function wake(site,detach=false){
  const tabs=await chrome.tabs.query({url:grantPattern(site)})
  for(const tab of tabs){
    if(tab.incognito || tab.discarded || !tab.id)continue
    try{
      await chrome.tabs.sendMessage(tab.id,{type:detach?'detach':'restart'},{frameId:0})
    }catch{
      if(!detach && SuzuPolicy.site(tab.url)===site){
        await chrome.scripting.executeScript({target:{tabId:tab.id},files:['watch.js']}).catch(()=>{})
      }
    }
  }
}
function initialize(){
  serial(async()=>{
    await configureAccess()
    await chrome.contextMenus.removeAll()
    chrome.contextMenus.create({id:'draft',title:ui.context,contexts:['selection'],documentUrlPatterns:['https://*/*','http://*/*']})
    await sync(true)
  }).catch(()=>{})
}
chrome.runtime.onInstalled.addListener(initialize)
chrome.runtime.onStartup.addListener(initialize)
chrome.permissions.onRemoved.addListener(({origins=[]})=>{
  cancelIf(job=>origins.includes(grantPattern(job.site)))
  serial(()=>sync()).catch(()=>{})
})
async function modify({site,type,grant}){
  if(!site || SuzuPolicy.site(site)!==site)return failure('noPermission')
  const sites=await readSites()
  await cancelIf(job=>job.site===site)
  if(type==='remove'){
    delete sites[site]
    await chrome.storage.local.set({sites})
    await wake(site,true).catch(()=>{})
    // Even if browser settings prevent revocation, stop all collection first.
    try{await chrome.permissions.remove({origins:[grantPattern(site)]})}
    finally{await sync()}
    return {ok:true}
  }
  if(!await granted(site))return failure('noPermission')
  if(type==='allow'){
    if(!sites[site] && Object.keys(sites).length>=64){
      await chrome.permissions.remove({origins:[grantPattern(site)]})
      return failure('tooMany')
    }
    sites[site]={grant:'',comments:false}
  }else if(type==='comments'){
    if(!sites[site]|| !site.endsWith('.bilibili.com'))return failure('noPermission')
    sites[site]={...sites[site],comments:grant===true}
  }else if(type==='cloud'){
    if(!sites[site])return failure('noPermission')
    if(grant && grant!==(await status()).grant)return failure('soon')
    sites[site]={...sites[site],grant:grant||''}
  }else return failure()
  await configureAccess()
  await chrome.storage.local.set({sites})
  await sync()
  await wake(site)
  return {ok:true}
}
async function foreground(tabId,site){
  const tab=await chrome.tabs.get(tabId)
  if(!tab.active || tab.incognito || tab.discarded || SuzuPolicy.site(tab.url)!==site)return false
  return (await chrome.windows.get(tab.windowId)).focused
}
function format(clip){
  const fields=['site','title','part','up','playback','introField','subtitle','comments','body']
  return fields.filter(k=>clip[k]).map(k=>k==='body'?clip[k]:ui[k]+'  '+clip[k]).join('\n').slice(0,20000)
}
async function extract(tabId,mode,documentId,comments=false){
  const tab=await chrome.tabs.get(tabId)
  if(!tab?.active || tab.incognito)return failure('unavailable')
  const code=SuzuPolicy.check(tab.url,mode==='ambient')
  if(code)return failure(code)
  const files=['policy.js','extract.js']
  if(mode==='article')files.unshift('defuddle.js')
  const target=documentId?{tabId,documentIds:[documentId]}:{tabId,frameIds:[0]}
  let result
  try{
    const [injected]=await chrome.scripting.executeScript({target,files})
    const [answer]=await chrome.scripting.executeScript({target:{tabId,documentIds:[injected.documentId]},
      func:(choice,include)=>globalThis.SuzuRead(choice,include),args:[mode,comments]})
    result=answer.result
  }catch{return failure('unavailable')}
  if(!result || result.code)return failure(result?.code||'empty')
  if(result.site!==new URL(tab.url).hostname)return failure('unavailable')
  const clip={ok:true,excerpt:format(result),kind:result.kind,partial:result.partial,site:result.site}
  if(mode!=='ambient' && result.kind==='bili'){
    const {introField,subtitle,comments,...base}=result
    clip.video={base:format(base),introField,subtitle,comments}
  }
  return clip
}
// Requests from a content script are limited to undirected activity signals.
// They cannot supply text, pick a different tab, change settings, or ask the LLM.
async function activity(m,sender){
  if(sender.frameId!==0 || !sender.documentId || !uuid.test(m.id) || sender.tab.incognito)return {stop:true}
  const tabId=sender.tab.id
  if(m.type==='cancel'){
    const job=active.get(m.id)
    if(job?.document===sender.documentId){
      await cancelJob(m.id,job)
    }
    return {ok:true}
  }
  if(m.type!=='tick')return failure()
  const site=SuzuPolicy.site(sender.url)
  if(!site)return {stop:true}
  const job={document:sender.documentId,tabId,windowId:sender.tab.windowId,site,sent:false}
  if(!active.size)for(const [event,fn] of stops)event.addListener(fn)
  active.set(m.id,job)
  const expiry=setTimeout(()=>release(m.id),29000)
  try{
    if(!await granted(site) || !(await readSites())[site])return {stop:true}
    if(!await foreground(tabId,site))return failure('unavailable')
    const state=await status()
    if(!state.ok || state.reason)return {retry:state.retry||45000}
    const consent=(await readSites())[site]
    if(!consent || !active.has(m.id))return failure()
    const grant=state.grant && consent.grant===state.grant?state.grant:''
    if(!grant && !state.rana)return failure('roleHint')
    const clip=await extract(tabId,'ambient',sender.documentId,consent.comments)
    if(!clip.ok || !active.has(m.id) || !await foreground(tabId,site) || !await granted(site))return failure()
    const now=(await readSites())[site]
    if(!now || (grant && grant!==now.grant) || now.comments!==consent.comments || !active.has(m.id))return failure()
    job.sent=!!grant
    return await native({type:'ambient',id:m.id,excerpt:clip.excerpt,kind:clip.kind,grant,revision:state.revision})
  }finally{
    if(!job.sent){clearTimeout(expiry);release(m.id)}
  }
}
async function fromPopup(m){
  switch(m.type){
    case 'state':{
      await serial(()=>sync())
      return {ok:true,desktop:await native({type:'status',popup:true}),sites:await readSites()}
    }
    case 'read':
      return ['smart','viewport','article'].includes(m.mode)?extract(m.tabId,m.mode):failure('unavailable')
    case 'allow':case 'remove':case 'cloud':case 'comments':return serial(()=>modify(m))
    case 'draft':case 'ask':case 'react':
      return native({type:m.type,excerpt:m.excerpt,question:m.question,revision:m.revision})
    default:return failure()
  }
}
chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || !m || typeof m!=='object')return
  const action=sender.url===popup?fromPopup(m):sender.tab?activity(m,sender):Promise.resolve(failure())
  action.then(respond,()=>respond(failure()))
  return true
})
async function shortcut(tab,selected=false){
  if(!tab?.id||tab.incognito)return
  let result
  try{
    const clip=await extract(tab.id,selected?'selection':'smart')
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
