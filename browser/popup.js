'use strict'
const $=id=>document.getElementById(id)
const ui=SuzuCopy
const request=message=>chrome.runtime.sendMessage(message).catch(()=>({ok:false,code:'failed'}))
let tab,site='',desktop={},sites={},mode='smart',pending=false,reading=0,serial=0,sequence=0,confirmGrant='',video
let documentId,photo,expiry,hint=''
const keyFor=origin=>origin?'https://'+new URL(origin).hostname:''
const pref=()=>sites[keyFor(site)]||{}
const allowed=()=>!!site && !pref().blocked
const autoAI=()=>allowed() && !!desktop.grant && !pref().local && (desktop.publicWeb || pref().grant===desktop.grant)
const canAttach=()=>!!documentId && desktop.webPhotos && autoAI()
const pictureTarget=()=>({tabId:tab.id,windowId:tab.windowId,url:tab.url,documentId,revision:desktop.revision})
const fields=Array.from(document.querySelectorAll('[data-field]'))
document.title=ui.name
for(const el of document.querySelectorAll('[data-i]'))el.textContent=ui[el.dataset.i]
for(const el of document.querySelectorAll('[data-label]')){
  el.title=ui[el.dataset.label]
  el.setAttribute('aria-label',el.title)
}
$('question').placeholder=ui.question
$('text').placeholder=ui.empty
function notice(key,warn=false){
  $('notice').textContent=key?ui[key]||ui.failed:''
  $('notice').dataset.warn=String(warn)
}
function buttons(){
  const enabled=desktop.ok && !pending && !reading && !!$('text').value.trim()
  $('draft').disabled=!enabled||!desktop.ai||!!photo
  $('draft').title=desktop.ai?ui.draftHint:ui.offline
  $('draft').setAttribute('aria-label',ui.draft)
  $('ask').disabled=!enabled||!desktop.ai
  $('ask').textContent=photo?ui.photoSentButton:ui.send
  $('photo').hidden=!canAttach()
  $('photo').disabled=!enabled
  $('photo').setAttribute('aria-pressed',String(!!photo))
  $('photo').querySelector('span').textContent=photo?ui.removePhoto:ui.attachPhoto
  $('react').disabled=!enabled||!(desktop.localTopics||desktop.rana)
  $('react').hidden=!!desktop.ai
  $('ask').hidden=$('question').hidden=!desktop.ai
  $('question').disabled=pending
  $('text').readOnly=!!reading||pending
  $('reread').disabled=$('clear').disabled=pending
  $('permission').disabled=!site || pending
  $('cloud').disabled=pending||!desktop.grant
  $('autoComments').disabled=pending
  for(const el of document.querySelectorAll('[data-mode],[data-field]'))el.disabled=pending
}
function updateCount(){
  const n=$('text').value.length
  $('count').textContent=(n?ui.count.replace('{N}',n):'')+($('text').dataset.partial==='true'?' · '+ui.partial:'')
  buttons()
}
function display(){
  const enabled=allowed(),online=!!desktop.ok
  // Read only committed, typed color tokens, never a user profile or CSS.
  for(const name of ['paper','card','ink','muted','line','mint','light','accent','red','input','border','button','button-hover','on-button','focus','switch','switch-dot','faint']){
    const color=desktop.colors?.[name]
    if(typeof color==='string' && /^#[\da-f]{6}$/i.test(color))document.documentElement.style.setProperty('--'+name,color)
    else document.documentElement.style.removeProperty('--'+name)
  }
  $('status').dataset.on=String(online)
  $('status').querySelector('span').textContent=online?(desktop.ai?desktop.model:ui.localOnly):ui.waiting
  $('status').title=online && desktop.ai?desktop.model:ui.check
  $('permission').textContent=enabled?ui.removeSite:ui.enableSite
  $('permission').classList.toggle('danger',enabled)
  const wait=desktop.retry?Math.ceil(desktop.retry/1000):0
  const reason=desktop.reason==='cooling'?ui.resting.replace('{N}',wait):ui[desktop.reason]
  $('reason').textContent=!site?ui[SuzuPolicy.check(tab?.url,true,desktop.relaxed)]||ui.unavailable:!enabled?ui.siteHint:!online?ui.unlinked:
    autoAI() && desktop.locked?ui.keyPaused:reason || (!(desktop.localTopics||desktop.rana)&&!autoAI()?ui.roleHint:autoAI()?ui.activeCloud:ui.activeLocal)
  $('mode').textContent=!enabled?ui.excluded:autoAI()&&!desktop.locked?ui.aiMode:ui.localOnly
  $('cloudBlock').hidden=!enabled
  $('commentBlock').hidden=!site.endsWith('.bilibili.com')
  $('autoComments').checked=pref().comments===undefined?desktop.relaxed===true:!!pref().comments
  $('cloud').checked=!!autoAI()
  $('cloudTip').textContent=autoAI() && desktop.screen?(desktop.relaxed?ui.relaxedSite:ui.webAndScreen):desktop.grant?ui.siteAiHint:ui.aiDisabled
  $('total').textContent=String(Object.keys(sites).length)
  $('list').replaceChildren()
  for(const id of Object.keys(sites)){
    const row=document.createElement('div'),name=document.createElement('span'),button=document.createElement('button')
    row.className='line'
    name.textContent=new URL(id).hostname+' · '+(sites[id].blocked?ui.excluded:sites[id].local?ui.localOnly:ui.customSite)
    name.className='site'
    name.title=name.textContent
    button.className='compact danger'
    button.textContent=ui.revoke
    button.onclick=()=>change({type:'reset',site:id})
    row.append(name,button)
    $('list').append(row)
  }
  if(!Object.keys(sites).length)$('list').textContent=ui.noSites
  buttons()
}
async function state(){
  const ticket=++sequence
  const packet=await request({type:'state'})
  if(ticket!==sequence)return
  const revision=desktop.revision
  sites=packet.sites||{}
  desktop=packet.desktop||{}
  site=SuzuPolicy.site(tab?.url,desktop.relaxed)
  $('domain').textContent=tab?.url && !SuzuPolicy.check(tab.url,false,desktop.relaxed)?new URL(tab.url).hostname:''
  if(photo && (!canAttach() || revision!==desktop.revision))clearPhoto()
  display()
}
function clearPhoto(){
  clearTimeout(expiry)
  photo=undefined
  $('picture').hidden=true
  $('picture').width=$('picture').height=0
  $('tip').textContent=hint
}
async function attachPhoto(){
  if(pending || reading || !canAttach())return
  notice()
  if(photo){clearPhoto();buttons();return}
  pending=true
  buttons()
  const target=pictureTarget()
  try{
    const result=await request({type:'picture',...target})
    if(!result.ok)return notice(result.code,true)
    const source=await createImageBitmap(new Blob([Uint8Array.from(atob(result.image.split(',')[1]),v=>v.charCodeAt(0))],{type:'image/jpeg'}))
    try{
      if(target.revision!==desktop.revision || !canAttach())return notice('soon',true)
      const canvas=$('picture'),max=Math.max(source.width,source.height)
      // Bound both the number of pixels and the native message size.
      for(const edge of [1536,1280,1024,768]){
        const scale=Math.min(1,edge/max)
        canvas.width=Math.max(1,Math.round(source.width*scale))
        canvas.height=Math.max(1,Math.round(source.height*scale))
        canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height)
        const jpeg=canvas.toDataURL('image/jpeg',.81).split(',')[1]
        if(!jpeg || jpeg.length>700000)continue
        photo=jpeg
        canvas.hidden=false
        $('tip').textContent=ui.photoNote
        expiry=setTimeout(()=>{clearPhoto();buttons();notice('pictureExpired',true)},120000)
        return
      }
      notice('pictureUnavailable',true)
    }finally{source.close()}
  }catch{notice('pictureUnavailable',true)}
  finally{pending=false;buttons()}
}
async function read(choice){
  clearPhoto()
  documentId=undefined
  const token=reading=++serial
  mode=choice
  video=undefined
  $('filters').hidden=true
  for(const button of document.querySelectorAll('[data-mode]'))button.setAttribute('aria-pressed',String(button.dataset.mode===mode))
  $('text').value=''
  $('text').dataset.partial='false'
  $('kind').textContent=ui.processing
  $('tip').textContent=''
  notice()
  updateCount()
  const current=await chrome.tabs.get(tab.id).catch(()=>null)
  if(token!==reading)return
  if(current && current.windowId===tab.windowId && SuzuPolicy.site(current.url,desktop.relaxed)===site)tab=current
  const clip=await request({type:'read',mode,...pictureTarget(),allowPicture:desktop.webPhotos && autoAI()})
  if(token!==reading)return
  reading=0
  documentId=clip.documentId
  $('kind').textContent=clip.ok?ui[clip.kind]:ui.preview
  $('text').value=clip.excerpt||''
  if(clip.video){
    video=clip.video
    for(const b of fields){
      b.hidden=!video[b.dataset.field]
      b.setAttribute('aria-pressed',String(!b.hidden))
    }
    $('filters').hidden=fields.every(b=>b.hidden)
  }
  $('text').dataset.partial=String(!!clip.partial)
  hint=clip.kind==='bili'?ui.webNote:mode==='article'&&clip.kind==='viewport'?ui.articleFallback:ui.editHint
  $('tip').textContent=hint
  $('tip').title=ui.editHint
  if(!clip.ok)notice(clip.code,true)
  updateCount()
}
async function act(type){
  if(pending || reading || !desktop.ok || !$('text').value.trim() || $(type).disabled)return
  pending=true
  notice('processing')
  buttons()
  const picture=type==='ask' && photo?{...pictureTarget(),webImage:photo}:{}
  const result=await request({type,revision:desktop.revision,excerpt:$('text').value,question:type==='ask'?$('question').value:'',...picture})
  pending=false
  notice(result.code || (result.ok?'updated':'failed'),!result.ok)
  if(result.ok && type==='ask'){$('question').value='';clearPhoto()}
  if(!result.ok)await state()
  buttons()
}
async function change(m){
  if(pending)return
  clearPhoto()
  pending=true
  buttons()
  const result=await request(m)
  await state()
  if(result.ok && m.type==='remove'){
    reading=0;serial++;$('text').value='';edited()
    $('question').value=''
  }
  if(result.ok && m.type==='allow')await read(mode)
  notice(result.ok?m.type==='remove'?'revoked':'updated':result.code,!result.ok)
  pending=false
  buttons()
}
$('permission').onclick=()=>{
  if(site)change({type:allowed()?'remove':'allow',site})
}
$('cloud').onchange=()=>{
  if(!$('cloud').checked)return change({type:'cloud',site,grant:''})
  $('cloud').checked=false
  if(!desktop.grant)return
  confirmGrant=desktop.grant
  $('confirmText').textContent=ui.aiAsk.replace('{SITE}',site).replace('{MODEL}',desktop.model)
  $('confirm').showModal()
}
$('cancel').onclick=()=>$('confirm').close()
$('agree').onclick=()=>{$('confirm').close();change({type:'cloud',site,grant:confirmGrant})}
$('autoComments').onchange=()=>change({type:'comments',site,grant:$('autoComments').checked})
for(const button of fields){
  button.onclick=()=>{
    if(!video)return
    clearPhoto()
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'))
    const active=fields.filter(b=>!b.hidden && b.getAttribute('aria-pressed')==='true')
    $('text').value=[video.base,...active.map(b=>ui[b.dataset.field]+'  '+video[b.dataset.field])].join('\n')
    updateCount()
  }
}
function edited(){
  clearPhoto()
  video=undefined
  $('filters').hidden=true
  $('text').dataset.partial='false'
  notice()
  updateCount()
}
$('text').oninput=edited
$('photo').onclick=attachPhoto
$('clear').onclick=()=>{$('text').value='';edited()}
$('reread').onclick=()=>read(mode)
$('form').onsubmit=e=>{e.preventDefault();act('ask')}
$('draft').onclick=()=>act('draft')
$('react').onclick=()=>act('react')
$('status').onclick=()=>state()
for(const el of document.querySelectorAll('[data-mode]'))el.onclick=()=>read(el.dataset.mode)
async function start(){
  $('permission').textContent=ui.enableSite
  $('status').querySelector('span').textContent=ui.processing
  $('reason').textContent=ui.siteHint
  buttons()
  ;[tab]=await chrome.tabs.query({active:true,currentWindow:true})
  await state()
  if(tab && !pref().blocked)await read(mode)
  else { $('kind').textContent=ui.preview;notice(tab?'revoked':'unavailable',true) }
}
start().catch(()=>notice('failed',true))
