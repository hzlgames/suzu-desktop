<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {ClipboardList,ArrowDown,ArrowUp,BookmarkPlus,Copy,Hand,HandHeart,Monitor,Plug,
 RefreshCw,ScanLine,Smile,Square,Trash2,UserRound,X,Moon,Guitar} from '@lucide/vue'
import {t,state,role,save,toast,call,signal,listen,fail,page,activeModel,ready,pictures,equipped,navigate,type Shot,type Message} from './store'
import {picId,faceClass} from './preview'
import floating from '../resources/float.json'
import controls from '../resources/controls.json'
import WindowPreview from './WindowPreview.vue'
import copy from '../resources/extra.json'
import web from '../resources/reader.json'
const h=t.home
const online=computed(()=>state.value.ai.preset!=='offline')
const messages=ref<Message[]>([])
const greeting=computed(()=>state.value.greeting)
const excerpt=ref('')
const excerptDraft=ref('')
const editOpen=ref(false)
const noteOpen=ref(false)
const excerptBox=ref<HTMLTextAreaElement>()
const draft=ref('')
const list=ref<HTMLDivElement>()
const input=ref<HTMLTextAreaElement>()
const sending=ref(false)
let browserSending=false
const prompt=ref('')
const writing=ref('')
const waited=ref(0)
const progress=ref('')
const phases={
  credentials:'正在读取系统凭据',
  connecting:'等待接口响应',
  generating:'模型正在生成回复',
  recovering:'上次返回了空内容，正在重试'
}
const waitText=computed(()=>{
  if(waited.value===0)return h.thinking
  const phase=progress.value as keyof typeof phases
  const note=phase==='credentials' && waited.value>=3?'，请留意钥匙串授权窗口':''
  return (phases[phase]||'等待模型回复')+note+' · '+waited.value+' 秒'
})
const sendError=ref('')
watch(sending,(active,_,cleanup)=>{
  if(!active)return
  waited.value=0
  progress.value=''
  sendError.value=''
  const start=Date.now()
  const timer=window.setInterval(()=>{waited.value=Math.floor((Date.now()-start)/1000)},1000)
  cleanup(()=>window.clearInterval(timer))
},{flush:'sync'})
const keepBottom=ref(true)
const earlier=ref(false)
const shot=ref<Shot|null>(null)
const options=ref<Shot[]>([])
const loading=ref(false)
const picking=ref(false)
const pendingNote=ref('')
const hasExcerpt=ref(false)
const clearOpen=ref(false)
const ghost=ref(false)
const preview=ref(false)
const sleeping=ref(false)
let expireTimer:number,selection=0
const portrait=computed(()=>pictures[picId(equipped.value)])
const shortcutTopics=computed(()=>role.value.id==='rana' && !messages.value.length?copy.topics.slice(0,3):[])
const day=(date:number)=>new Date(date).toLocaleDateString('zh-CN',{year:'numeric',month:'numeric',day:'numeric'})
const stamp=(date:number)=>new Date(date).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
const time=(date:number)=>day(date)===day(Date.now())?stamp(date):day(date)+'  '+stamp(date)
function stick(force=false){
  if(force)keepBottom.value=true
  if(keepBottom.value)void nextTick(()=>{if(list.value)list.value.scrollTop=list.value.scrollHeight})
}
function resize(){
  if(!input.value)return
  input.value.style.height='auto'
  input.value.style.height=Math.min(135,input.value.scrollHeight)+'px'
}
watch(draft,()=>nextTick(resize))
async function history(before?:number){
  const owner=role.value.id
  const height=list.value?.scrollHeight||0
  const entries=await call<Message[]>('chat.history',{owner,before})
  if(role.value.id!==owner)return
  earlier.value=entries.length===40
  if(before) {
    messages.value=[...entries,...messages.value]
    await nextTick()
    if(list.value)list.value.scrollTop+=list.value.scrollHeight-height
  }else {
    messages.value=entries
    stick(true)
  }
}
function release(){
  selection++
  clearTimeout(expireTimer)
  shot.value=null;options.value=[];picking.value=false;preview.value=false;loading.value=false
  signal('clearShot')
}
function clearDialog(){
  pendingNote.value=''
  noteOpen.value=false
  clearOpen.value=false
  editOpen.value=false
  excerptDraft.value=''
}
function clearPrivate(){clearDialog();release();excerpt.value=''}
function editExcerpt(){
  if(!online.value){toast(copy.linkTip);navigate('connect');return}
  excerptDraft.value=excerpt.value
  editOpen.value=true
  nextTick(()=>excerptBox.value?.focus())
}
function attachText(){
  if(!excerptDraft.value.trim())return toast(floating.readEmpty,true)
  excerpt.value=excerptDraft.value.trim()
  clearDialog()
  input.value?.focus()
}
watch(()=>role.value.id,()=>{
  messages.value=[]
  sendError.value=''
  clearPrivate()
  draft.value=prompt.value=writing.value=''
  sending.value=false
  browserSending=false
  sleeping.value=false
  history().catch(fail)
},{immediate:true})
watch(()=>[state.value.ai.base,state.value.ai.preset,state.value.ai.vision,state.value.ai.model].join('|'),clearPrivate)
watch(page,newPage=>{if(newPage==='home'){stick(true);nextTick(resize)}else clearPrivate()})
function onScroll(){
  const elem=list.value!
  keepBottom.value=elem.scrollHeight-elem.scrollTop-elem.clientHeight<85
}
const stop=listen((event,value)=>{
  if(event==='browserDraft'){
    const packet=value as {excerpt:string;owner:string;id:string}
    const accepted=page.value==='home' && online.value && packet.owner===role.value.id && !sending.value &&
      !excerpt.value && !shot.value && !document.querySelector('.shade') && !picking.value && !editOpen.value
    if(accepted){
      excerpt.value=packet.excerpt
      toast(web.draftOnly)
      nextTick(()=>input.value?.focus())
    }
    signal('browserAttached',{id:packet.id,accepted})
  }
  if(event==='browserQuestion' && (value as {owner:string}).owner===role.value.id){
    browserSending=true
    sending.value=true
    hasExcerpt.value=true
    ghost.value=(value as {image?:boolean}).image===true
    prompt.value=(value as {text:string}).text
    writing.value=''
    stick(true)
  }
  if(event==='browserAnswer'){
    const {owner,entries}=value as {owner:string;entries:Message[]}
    if(owner===role.value.id){
      messages.value.push(...entries.filter(entry=>!messages.value.some(row=>row.id===entry.id)))
      stick()
    }
  }
  if(event==='browserDone' && browserSending && (value as {owner:string}).owner===role.value.id){
    sending.value=browserSending=false
    writing.value=prompt.value=''
    stick()
  }
  if(event==='hidden'){clearPrivate()}
  if(event==='react')sleeping.value=(value as {key:string}).key==='sleep'
  if(event==='reply')sleeping.value=false
  if(event==='chatProgress'){
    const {phase,owner}=value as {phase:string;owner:string}
    if(owner===role.value.id && sending.value)progress.value=phase
  }
  if(event==='writing'){
    const {text,owner}=value as {text:string;owner:string}
    if(owner===role.value.id && sending.value){writing.value=text;stick()}
  }
})
async function send(topic?:string){
  if(sending.value)return
  const text=(topic??draft.value).trim()
  const attached=shot.value
  const owner=role.value.id
  if(!text&&!attached&&!excerpt.value)return
  hasExcerpt.value=!!excerpt.value
  ghost.value=!!attached
  prompt.value=text||(hasExcerpt.value?floating.askPage:h.askImage)
  draft.value=writing.value=''
  sending.value=true
  stick(true)
  try{
    const response=await call<Message[]>('chat.send',{text:prompt.value,attachment:attached?.id,owner,excerpt:excerpt.value})
    if(owner!==role.value.id)return
    messages.value.push(...response)
    clearPrivate()
  }catch(err){
    if(owner===role.value.id){
      if(err instanceof Error && (err as Error & {code?:string}).code!=='CANCEL')sendError.value=err.message
      else fail(err)
      if(!draft.value)draft.value=text
    }
  }finally{
    if(owner===role.value.id){
      sending.value=false
      writing.value=prompt.value=''
      stick()
      if(page.value==='home')input.value?.focus()
    }
  }
}
function key(e:KeyboardEvent){
  if(e.key==='Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229){
    e.preventDefault()
    send()
  }
}
async function clearChat(){
  if(sending.value)return
  try {
    await call('chat.clear',{owner:role.value.id})
    messages.value=[];earlier.value=false
    clearOpen.value=false;toast(t.common.cleared)
  }catch(e){fail(e)}
}
async function remember(){
  if(!pendingNote.value.trim())return
  if(await save('note.add',{text:pendingNote.value,role:role.value.id},h.recorded))clearDialog()
}
async function capture(){
  if(!online.value||!state.value.ai.vision){toast(h.shareOff);navigate('connect');return}
  release()
  const turn=selection
  picking.value=loading.value=true
  try{
    const list=await call<Shot[]>('chat.windows')
    if(turn===selection){
      options.value=list
      expireTimer=window.setTimeout(()=>{release();toast(copy.shareExpired)},179000)
    }
  }catch(e){if(turn===selection){fail(e);release()}}
  finally{if(turn===selection)loading.value=false}
}
async function choose(item:Shot){
  const turn=selection
  clearTimeout(expireTimer)
  loading.value=true
  try{
    const value=await call<Shot>('chat.capture',item.id)
    if(turn!==selection)return
    shot.value=value
    options.value=[]
    picking.value=false
    preview.value=true
    expireTimer=window.setTimeout(()=>{release();toast(copy.shareExpired)},299000)
  }catch(e){if(turn===selection){fail(e);release()}}
  finally{if(turn===selection)loading.value=false}
}
async function copyText(text:string){
  try{await call('copy',text);toast(t.common.copied)}catch(e){fail(e)}
}
function escape(e:KeyboardEvent){
  if(e.key!=='Escape')return
  if(picking.value||preview.value)release()
  else clearDialog()
}
// Maintain the bottom anchor when the composer or viewport changes height.
const resizeChat=new ResizeObserver(()=>{if(page.value==='home' && list.value?.offsetHeight)stick()})
onMounted(()=>{if(list.value)resizeChat.observe(list.value)})
window.addEventListener('keydown',escape)
onBeforeUnmount(()=>{stop();resizeChat.disconnect();window.removeEventListener('keydown',escape);clearTimeout(expireTimer)})
</script>

<template>
<section v-show="page==='home'" class="view chat" data-view="chat">
  <header class="view-header">
    <div class="row chat-title"><h1>{{h.chat}}</h1>
      <button class="status" :class="{online}" @click="navigate('connect')" :title="online?state.ai.base:copy.modeNote">
        <span class="status-dot"></span><span class="ellipsis">{{online?state.ai.model:copy.offlineMode}}</span>
      </button>
    </div>
    <div class="row">
      <button class="icon" :aria-label="t.persona.memories" :title="t.persona.memories" @click="navigate('persona')"><BookmarkPlus/></button>
      <button class="icon" :aria-label="h.clear" :title="h.clear" :disabled="!messages.length||sending" @click="clearOpen=true"><Trash2/></button>
    </div>
  </header>
  <div class="conversation">
    <div ref="list" class="scroller talk-list" @scroll="onScroll">
      <button v-if="earlier" class="btn plain sm earlier" @click="history(messages[0]?.id)"><ArrowUp/>{{h.history}}</button>
      <div v-if="!messages.length&&!sending" class="intro">
        <div class="portrait" :class="faceClass"><img v-if="portrait" :src="portrait"><UserRound v-else/></div>
        <strong>{{role.name}}</strong>
        <p>{{role.tagline||role.roman}}</p>
      </div>
      <template v-if="!earlier">
        <div class="timeline"><span>{{!messages.length?copy.start:day(messages[0].time)===day(Date.now())?h.today:day(messages[0].time)}}</span></div>
        <div class="turn" v-if="!messages.length">
          <div class="portrait" :class="faceClass"><img v-if="portrait" :src="portrait"><UserRound v-else/></div>
          <div class="bubble"><span lang="ja" class="ja" v-if="state.desktop.bilingual && greeting.ja">{{greeting.ja}}</span>{{state.desktop.japaneseOnly && greeting.ja?greeting.ja:greeting.text}}</div>
        </div>
      </template>
      <div v-for="item in messages" :key="item.id" class="turn" :class="{me:item.author==='user'}">
        <div class="portrait" v-if="item.author==='assistant'" :class="faceClass"><img v-if="portrait" :src="portrait"><UserRound v-else/></div>
        <div class="message">
          <div class="bubble" :data-id="item.id"><span lang="ja" class="ja" v-if="state.desktop.bilingual && item.ja && item.ja!==item.text">{{item.ja}}</span><span v-if="item.excerpt" class="attach-tag"><ClipboardList :size="13"/>{{controls.excerpt}}</span><span v-if="item.image" class="attach-tag" :title="h.noSave"><ScanLine :size="13"/>{{h.shareCurrent}}</span>{{item.author==='assistant' && state.desktop.japaneseOnly && item.ja?item.ja:item.text}}</div>
          <div class="metadata"><time>{{time(item.time)}}</time><span class="actions">
            <button class="icon sm" :title="copy.copyNote" :aria-label="copy.copyNote" @click="copyText(item.text)"><Copy/></button>
            <button class="icon sm" :title="h.memorize" :aria-label="h.memorize" @click="pendingNote=item.text.slice(0,600);noteOpen=true"><BookmarkPlus/></button>
          </span></div>
        </div>
      </div>
      <template v-if="sending">
        <div class="turn me"><div class="bubble"><span v-if="hasExcerpt" class="attach-tag"><ClipboardList :size="13"/>{{controls.excerpt}}</span><span v-if="ghost" class="attach-tag"><ScanLine :size="13"/>{{h.shareCurrent}}</span>{{prompt}}</div></div>
        <div class="turn">
          <div class="portrait" :class="faceClass"><img v-if="portrait" :src="portrait"><UserRound v-else/></div>
          <div class="bubble partial" :data-stage="progress">{{writing || waitText}}<i></i></div>
        </div>
      </template>
    </div>
    <button v-if="!keepBottom" class="btn sm latest" @click="stick(true)"><ArrowDown/>{{t.extra.latest}}</button>
  </div>
  <div class="composer">
    <div class="quick row" v-if="shortcutTopics.length&&!shot&&!excerpt">
      <button v-for="topic in shortcutTopics" :key="topic" @click="send(topic)">{{topic}}</button>
    </div>
    <div v-if="sendError" role="alert" class="row spread send-error">
      <span>{{sendError}}</span><button class="icon sm" aria-label="关闭提示" @click="sendError=''"><X/></button>
    </div>
    <div class="input-frame">
      <div class="row shot-card" v-if="shot">
        <button @click="preview=true"><img :src="shot.image"></button><span class="ellipsis grow">{{shot.name}}</span><button class="icon sm" @click="release"><X/></button>
      </div>
      <div class="row shot-card excerpt-tag" v-if="excerpt">
        <ClipboardList :size="17"/><button class="ellipsis grow" :title="floating.edit" @click="editExcerpt" :disabled="sending">{{controls.excerpt}} · {{excerpt.length}}　{{excerpt.slice(0,60)}}</button>
        <button class="icon sm" :aria-label="floating.remove" @click="excerpt=''" :disabled="sending"><X/></button>
      </div>
      <textarea ref="input" maxlength="12000" rows="1" :placeholder="h.empty+'…'" v-model="draft" @keydown="key" :aria-label="h.talk"></textarea>
      <div class="row spread tools">
        <div class="row quick-actions">
          <button class="icon" :title="online?h.share:h.shareOff" :aria-label="h.share" @click="capture" :disabled="sending"><ScanLine/></button>
          <button class="icon" :title="controls.read" :aria-label="controls.read" @click="editExcerpt" :disabled="sending"><ClipboardList/></button>
          <span></span>
          <template v-if="ready(activeModel)">
            <button class="icon" :title="h.pat" :aria-label="h.pat" @click="signal('react','pat')"><HandHeart/></button>
            <button class="icon" :title="h.wave" :aria-label="h.wave" @click="signal('react','wave')"><Hand/></button>
            <button class="icon" :title="sleeping?h.awaken:h.nap" :aria-label="sleeping?h.awaken:h.nap" @click="signal('react',sleeping?'wake':'sleep')"><Smile v-if="sleeping"/><Moon v-else/></button>
            <button v-if="activeModel?.performance" class="icon" :title="t.looks.general.play" :aria-label="t.looks.general.play" @click="signal('react','play')"><Guitar/></button>
          </template>
        </div>
        <button v-if="!sending" class="send" :disabled="!draft.trim()&&!shot&&!excerpt" :title="t.looks.general.keyboard" :aria-label="h.send" @click="send()"><ArrowUp :size="20"/></button>
        <button v-else class="send" @click="signal('stop')" :aria-label="h.stop" :title="h.stop"><Square :size="15" fill="currentColor"/></button>
      </div>
    </div>
    <button class="footnote" v-if="!online" @click="navigate('connect')" :title="copy.modeNote"><Plug :size="13"/>{{copy.linkTip}}</button>
    <p class="footnote" v-else>{{t.looks.general.keyboard}}</p>
  </div>
</section>
<Teleport to="body">
  <div v-if="picking || preview" class="shade" @pointerdown.self="release">
    <section class="dialog windows" role="dialog">
      <div class="dialog-head">{{h.shareTitle}}<button class="icon" @click="release"><X/></button></div>
      <p class="hint"><Monitor/>{{h.shareTip}} {{copy.pickOnce}}</p>
      <div v-if="loading" class="empty"><i class="spinner"></i></div>
      <div v-else-if="picking" class="scroller sources">
        <div v-if="!options.length" class="empty">{{h.noWindows}}</div>
        <button v-for="item in options" :key="item.id" @click="choose(item)"><img :src="item.image"><span class="ellipsis">{{item.name}}</span></button>
      </div>
      <WindowPreview v-else-if="shot" :shot="shot" @replace="shot=$event" @accept="preview=false;input?.focus()" @refresh="capture"/>
      <footer v-if="picking" class="dialog-foot">
        <button class="btn" @click="capture"><RefreshCw/>{{h.refreshShot}}</button>
      </footer>
    </section>
  </div>
  <div v-if="editOpen" class="shade" @pointerdown.self="clearDialog">
    <section class="dialog" role="dialog">
      <header class="dialog-head">{{controls.read}}<button class="icon" @click="clearDialog"><X/></button></header>
      <p class="muted">{{controls.readNote}}</p>
      <textarea ref="excerptBox" class="control" :placeholder="floating.excerptPlaceholder" maxlength="20000" rows="8" v-model="excerptDraft"></textarea>
      <footer class="dialog-foot">
        <span class="grow field-note">{{excerptDraft.length}} / 20000</span>
        <button class="btn" @click="clearDialog">{{t.common.cancel}}</button>
        <button class="btn primary" :disabled="!excerptDraft.trim()" @click="attachText">{{floating.add}}</button>
      </footer>
    </section>
  </div>
  <div v-if="noteOpen||clearOpen" class="shade" @pointerdown.self="clearDialog">
    <section class="dialog" role="dialog">
      <header class="dialog-head">{{noteOpen?copy.noteTitle:t.extra.flush}}<button class="icon" @click="clearDialog"><X/></button></header>
      <p class="muted">{{noteOpen?t.persona.memoryTip:h.clearTip}}</p>
      <textarea v-if="noteOpen" class="control" v-model="pendingNote" rows="4" maxlength="600"></textarea>
      <footer class="dialog-foot">
        <button class="btn" @click="clearDialog">{{t.common.cancel}}</button>
        <button v-if="noteOpen" :disabled="!pendingNote.trim()" class="btn primary" @click="remember">{{t.common.save}}</button>
        <button v-else class="btn danger" @click="clearChat">{{h.clear}}</button>
      </footer>
    </section>
  </div>
</Teleport>
</template>
<style scoped>
.chat{--bubble:var(--chat-bg)}.chat .view-header{padding-bottom:19px;border-bottom:1px solid var(--line)}.chat-title{gap:13px}
.chat .view-header .row:last-child{gap:3px}
.status{display:flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:18px;background:var(--light);color:var(--muted);font-size:12px;font-weight:550;max-width:200px}
.status:hover{background:var(--mint)}.status.online{background:var(--mint);color:var(--accent)}
.conversation{flex:1;min-height:0;position:relative}.talk-list{height:100%;padding:18px calc(var(--pad) - 6px) 16px var(--pad)}
.intro{display:flex;flex-direction:column;align-items:center;padding:clamp(18px,5.2vh,68px) 0 12px;text-align:center}
.intro strong{font-size:20px;font-weight:680;letter-spacing:.7px;line-height:1.4;margin:13px 0 4px}
.intro p{font-size:13px;color:var(--muted);font-weight:600;letter-spacing:.4px;max-width:95%;overflow-wrap:anywhere}
.intro .portrait{height:88px;width:88px;background:linear-gradient(155deg,var(--avatar),var(--card));box-shadow:0 3px 17px #24463612,0 0 0 4px var(--card),0 0 0 5px var(--line)}
.timeline{display:flex;align-items:center;justify-content:center;gap:14px;font-weight:510;font-size:11px;color:var(--faint);margin:17px 0 24px;letter-spacing:.5px}
.timeline:before,.timeline:after{content:"";width:35px;height:1px;background:var(--line)}
.turn{display:flex;gap:11px;align-items:flex-start;margin:9px 0;max-width:100%}
.turn.me{justify-content:flex-end}
.turn .portrait{width:36px;height:36px;background:var(--chat-bg)}
.message{flex:none;max-width:81%;min-width:0}
.bubble{color:var(--chat-ink);font-weight:460;font-size:15px;background:var(--bubble);padding:11px 15px;border-radius:3px 15px 15px 15px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;width:fit-content;max-width:100%;text-wrap:pretty}
.turn>.bubble{max-width:81%}
.me .bubble{color:var(--on-button);background:var(--button);border-radius:15px 3px 15px 15px;margin-left:auto}
.ja{display:block;font-family:"Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif;color:var(--ink-soft);font-size:14px;margin-bottom:5px;border-bottom:1px solid var(--line);padding-bottom:5px}
.excerpt-tag button.ellipsis{min-width:0;text-align:left;max-width:calc(100% - 55px)}
.attach-tag{opacity:.8;font-size:11px;display:flex;gap:5px;align-items:center;margin-bottom:4px}
.metadata{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--faint);min-height:27px}
.me .metadata{flex-direction:row-reverse}
.metadata time{margin-inline:2px}
.actions{display:flex;opacity:0;transition:opacity .15s}
.turn:hover .actions,.actions:focus-within{opacity:1}
.partial i{display:inline-block;height:13px;width:2px;margin-left:5px;background:var(--accent);animation:blink 1.2s infinite}
@keyframes blink{50%{opacity:.1}}
.earlier{display:flex;margin:auto}
.latest{border-radius:22px;position:absolute;bottom:8px;left:50%;margin-left:-44px;box-shadow:var(--shadow)}
.send-error{font-size:13px;color:var(--ink);background:var(--light);padding:7px 12px;border-radius:12px;margin-bottom:8px}
.composer{padding:8px var(--pad) 17px}
.quick{gap:7px;margin:0 0 14px;flex-wrap:wrap}
.quick button{font-size:12px;height:30px;background:var(--card);border:1px solid var(--border);border-radius:20px;color:var(--ink-soft);font-weight:520;padding:0 13px}
.quick button:hover{border-color:var(--focus);background:var(--light)}
.input-frame{padding:13px 13px 11px 15px;border-radius:19px;border:1px solid var(--border);background:var(--input);box-shadow:0 4px 12px #344d3c06}
.input-frame:focus-within{border-color:var(--focus);box-shadow:var(--ring)}
.input-frame textarea{display:block;resize:none;outline:none;border:0;font-size:15px;width:100%;min-height:46px;max-height:135px;padding:1px 3px;background:none;line-height:22px}
textarea::placeholder{color:var(--faint)}
.tools{margin-top:4px}.quick-actions{gap:1px;margin-left:-4px}
.quick-actions span{width:1px;height:16px;background:var(--line);margin:0 5px}
.quick-actions .icon{color:var(--muted)}.quick-actions .icon:hover{color:var(--accent);background:var(--mint)}
.send{background:var(--button);border-radius:12px;display:grid;place-items:center;width:36px;height:36px;color:var(--on-button)}
.send svg{stroke-width:2.2}.send:disabled{opacity:1;background:var(--disabled)}.send:not(:disabled):hover{background:var(--button-hover)}
.footnote{margin:11px auto 0;display:flex;align-items:center;justify-content:center;gap:6px;color:var(--muted);font-size:11px}
button.footnote:hover{color:var(--deep)}
.windows{width:min(760px,90vw);gap:14px;overflow-y:auto}
.sources{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.sources button{border:1px solid var(--line);border-radius:12px;padding:9px;display:flex;flex-direction:column;gap:8px;align-items:center;font-size:12px}
.sources button:hover{border-color:var(--accent);background:var(--light)}
.sources img{height:110px;width:100%;object-fit:contain}.sources .ellipsis{max-width:100%}
.shot-card{font-size:12px;color:var(--muted);padding-bottom:12px}
.shot-card img{object-fit:cover;border-radius:5px;width:68px;height:40px}
@media(max-height:680px){.intro{padding-top:8px}.intro .portrait{height:63px;width:63px}.timeline{margin:11px 0 19px}.chat .view-header{padding-bottom:13px}.quick{margin-bottom:9px}.composer{padding-bottom:11px}.footnote{margin-top:7px}}
</style>
