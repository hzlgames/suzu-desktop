'use strict'
const $=id=>document.getElementById(id)
const ui=SuzuCopy
const request=message=>chrome.runtime.sendMessage(message).catch(()=>({ok:false,code:'failed'}))
let tab,site='',desktop={},sites={},mode='smart',pending=false,reading=0,serial=0,sequence=0,confirmGrant='',video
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
  $('draft').disabled=!enabled||!desktop.ai
  $('draft').title=desktop.ai?ui.draftHint:ui.offline
  $('draft').setAttribute('aria-label',ui.draft)
  $('ask').disabled=!enabled||!desktop.ai
  $('react').disabled=!enabled||!desktop.rana
  $('react').hidden=!!desktop.ai
  $('ask').hidden=$('question').hidden=!desktop.ai
  $('question').disabled=pending
  $('text').readOnly=!!reading||pending
  $('reread').disabled=$('clear').disabled=pending
  $('permission').disabled=!site || pending || (!sites[site]&&!desktop.ok)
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
  const enabled=!!sites[site],online=!!desktop.ok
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
  $('reason').textContent=!online?ui.unlinked:!site?ui.onlyHttps:!enabled?ui.siteHint:
    ui[desktop.reason] || (!desktop.rana&&!desktop.grant?ui.roleHint:ui.listening)
  $('cloudBlock').hidden=!enabled
  $('commentBlock').hidden=!site.endsWith('.bilibili.com')
  $('autoComments').checked=!!sites[site]?.comments
  $('cloud').checked=!!desktop.grant && sites[site]?.grant===desktop.grant
  $('cloudTip').textContent=desktop.grant?ui.siteAiHint:ui.aiDisabled
  $('total').textContent=String(Object.keys(sites).length)
  $('list').replaceChildren()
  for(const id of Object.keys(sites)){
    const row=document.createElement('div'),name=document.createElement('span'),button=document.createElement('button')
    row.className='line'
    name.textContent=new URL(id).hostname
    name.className='site'
    name.title=name.textContent
    button.className='compact danger'
    button.textContent=ui.revoke
    button.onclick=()=>change({type:'remove',site:id})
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
  sites=packet.sites||{}
  desktop=packet.desktop||{}
  display()
}
async function read(choice){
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
  const clip=await request({type:'read',mode,tabId:tab.id})
  if(token!==reading)return
  reading=0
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
  $('tip').textContent=clip.kind==='bili'?ui.webNote:mode==='article'&&clip.kind==='viewport'?ui.articleFallback:ui.editHint
  $('tip').title=ui.editHint
  if(!clip.ok)notice(clip.code,true)
  updateCount()
}
async function act(type){
  if(pending || reading || !desktop.ok || !$('text').value.trim() || $(type).disabled)return
  pending=true
  notice('processing')
  buttons()
  const result=await request({type,revision:desktop.revision,excerpt:$('text').value,question:type==='ask'?$('question').value:''})
  pending=false
  notice(result.code || (result.ok?'updated':'failed'),!result.ok)
  if(result.ok && type==='ask')$('question').value=''
  if(!result.ok)await state()
  buttons()
}
async function change(m){
  if(pending)return
  pending=true
  buttons()
  const result=await request(m)
  await state()
  notice(result.ok?m.type==='remove'?'revoked':'updated':result.code,!result.ok)
  pending=false
  buttons()
}
$('permission').onclick=async()=>{
  if(!site)return
  if(sites[site])return change({type:'remove',site})
  let allowed=false
  try{allowed=await chrome.permissions.request({origins:[site+'/*']})}catch{}
  if(allowed)await change({type:'allow',site})
  else notice('noPermission',true)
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
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'))
    const active=fields.filter(b=>!b.hidden && b.getAttribute('aria-pressed')==='true')
    $('text').value=[video.base,...active.map(b=>ui[b.dataset.field]+'  '+video[b.dataset.field])].join('\n')
    updateCount()
  }
}
function edited(){
  video=undefined
  $('filters').hidden=true
  $('text').dataset.partial='false'
  notice()
  updateCount()
}
$('text').oninput=edited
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
  site=SuzuPolicy.site(tab?.url)
  $('domain').textContent=tab?.url && !SuzuPolicy.check(tab.url)?new URL(tab.url).hostname:''
  await Promise.all([state(),tab?read(mode):Promise.resolve(notice('unavailable',true))])
}
start().catch(()=>notice('failed',true))
