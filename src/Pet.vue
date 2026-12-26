<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {BellRing,MessageCircleMore,ScanLine,Shirt,Sparkles} from '@lucide/vue'
import ModelStage from './ModelStage.vue'
import type {Stage} from './stage'
import {activeModel,equipped,line,listen,performMotion,reaction,ready,role,signal,state,t,type Cursor,type Reply,type Reaction,type Speech} from './store'
import copy from '../resources/float.json'
import web from '../resources/reader.json'

const cfg=computed(()=>state.value.desktop)
const shown=computed(()=>{
  if(!cfg.value.portrait)return equipped.value
  const rig=activeModel.value
  const zoom=rig?.version===2?1.2:rig?.performance?1.3:1.98
  const look=equipped.value.look
  return {...equipped.value,look:{...look,zoom:Math.min(3,zoom*look.zoom),y:Math.min(1,look.y+(zoom-1)*.47)}}
})
const model=ref<InstanceType<typeof ModelStage>>()
const fallback=ref<HTMLButtonElement>()
const broken=ref('')
const text=computed(()=>!!broken.value || !ready(activeModel.value))
const message=ref<Speech>()
const replyOpen=ref(false)
const sleeping=ref(false)
const inset=ref(state.value.toolbarInset)
watch(()=>state.value.toolbarInset,next=>{inset.value=next})
const japanese=computed(()=>cfg.value.bilingual && message.value?.ja?.trim() && message.value.ja!==message.value.text?message.value.ja:'')
const tools=[
  {key:'share',title:copy.share,icon:ScanLine},
  {key:'play',title:copy.interaction,icon:Sparkles},
  {key:'open',title:copy.panel,icon:MessageCircleMore},
  {key:'wardrobe',title:copy.wardrobe,icon:Shirt}
] as const
let stage:Stage|undefined
let tipTimer:number,restTimer:number,clickTimer:number,delayed:number
let lastTouch=performance.now(),nextSpeak=lastTouch+120000
let lastPat=0,passes=0,repeated=0,lastTap=0
let position:Cursor|undefined
let drag:{x:number;y:number;moved:boolean;pointer:number;part:string}|undefined
let lastHit=false,previousKey='',lastAction=''
function speak(value:Speech,ms=4900,reply=false) {
  if(!value.text || (!cfg.value.bubble && !text.value))return
  message.value=value
  replyOpen.value=reply
  clearTimeout(tipTimer)
  tipTimer=window.setTimeout(()=>message.value=undefined,ms)
}
function act(event:string,silent=false,voice?:Speech){
  if(event==='play') {
    if(stage)performMotion(stage)
    return
  }
  if(event==='sleep')sleeping.value=true
  else if(!['idle','late'].includes(event))sleeping.value=false
  lastTouch=performance.now()
  if(!stage)previousKey=event
  stage?.react(...reaction(event))
  if(!silent)speak(voice||line(event==='wave'?'hello':event),event==='drag'?1800:event==='greeting'?8600:4700)
}
function invoke(key:string){
  if(cfg.value.pass)return
  if(key!=='play'){signal(key);return}
  const options=activeModel.value?.performance?['play','play','wave','pat']:['wave','pat','tap','idle']
  const pool=options.filter(v=>v!==lastAction)
  lastAction=pool[Math.floor(Math.random()*pool.length)]
  signal('play',lastAction)
}
function readReply(){
  if(replyOpen.value)signal('open')
  message.value=undefined
}
function detect(x:number,y:number){
  if(text.value && fallback.value){
    const b=fallback.value.getBoundingClientRect()
    if(x>=b.left && x<=b.right && y>=b.top && y<=b.bottom)return 'body'
  }
  if(!stage || !model.value?.element)return null
  const b=model.value.element.getBoundingClientRect()
  if(x<b.left||x>=b.right||y<b.top||y>=b.bottom)return null
  return stage.hit(x-b.left,y-b.top)
}
function point(next:Cursor){
  const prior=position
  position=next
  inset.value=next.inset
  const {x,y}=next
  const control=x>=0 && x<innerWidth && y>=0 && y<innerHeight && !!document.elementFromPoint(x,y)?.closest('[data-interactive]')
  const hit=control || cfg.value.pass?null:detect(x,y)
  const active=!cfg.value.pass && (!!hit || !!drag || control)
  if(active!==lastHit){signal('hit',active);lastHit=active}
  if(drag && next.drag && !drag.moved){
    drag.moved=true
    act('drag')
  }
  if(state.value.paused)return
  if(cfg.value.follow && !sleeping.value && !drag) {
    const b=model.value?.element?.getBoundingClientRect()
    if(b){
      const {x:dx,y:dy,zoom}=shown.value.look
      const face=activeModel.value?.version===2?0.2:activeModel.value?.performance ? .18 : .132
      const eyes=stage?.face?.() || {x:b.width*(.5+dx),y:b.height*(.5+dy+(face-.5)*zoom)}
      stage?.gaze(Math.tanh((x-b.left-eyes.x)/260),Math.tanh((y-b.top-eyes.y)/220))
    }
  }else stage?.gaze(0,0)
  if(hit==='head' && !drag && prior && !sleeping.value && performance.now()-lastPat>2300) {
    const speed=Math.hypot(next.sx-prior.sx,next.sy-prior.sy)
    if(speed>1 && speed<55)passes+=speed
    else if(speed<=1)passes*=0.63
    if(passes>106){act('pat');passes=0;lastPat=performance.now()}
  }else if(hit!=='head')passes=0
}
function down(e:PointerEvent) {
  if(e.button!==0 || cfg.value.pass || drag)return
  const part=detect(e.clientX,e.clientY)
  if(!part)return
  drag={x:e.screenX,y:e.screenY,moved:false,pointer:e.pointerId,part}
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  signal('begin')
}
function finish(e:PointerEvent){
  const was=drag
  if(!was || e.pointerId!==was.pointer)return
  drag=undefined
  signal('end')
  if(e.type==='pointercancel')return
  if(was.moved || Math.hypot(was.x-e.screenX,was.y-e.screenY)>5) {
    act('drop')
    return
  }
  if(sleeping.value){act('wake');return}
  const now=performance.now()
  repeated=now-lastTap<580?repeated+1:1
  lastTap=now
  clearTimeout(clickTimer)
  if(repeated===2){signal('open');return}
  if(repeated>=3){act('repeat');return}
  clickTimer=window.setTimeout(()=>act(was.part==='head'?'pat':'tap'),260)
}
function escapeDrag(){
  if(drag){drag=undefined;signal('end')}
}
let lastWheel=0
function wheel(e:WheelEvent){
  if(cfg.value.locked || cfg.value.pass || performance.now()-lastWheel<70 || !e.deltaY)return
  lastWheel=performance.now()
  signal('size',e.deltaY<0?16:-16)
}
function onReady(instance:Stage){
  stage=instance
  if(position)point(position)
  if(previousKey){stage.react(...reaction(previousKey));previousKey=''}
}
function onFailure(value:string){
  broken.value=value
  speak({text:t.common.failed})
}
function popup(e:MouseEvent){
  if(cfg.value.pass)return
  e.preventDefault()
  signal('menu')
}
const unsubscribe=listen((kind,payload)=>{
  if(kind==='cursor')point(payload as Cursor)
  if(kind==='react'){
    const voice=payload as Reaction
    clearTimeout(delayed)
    act(voice.key,false,voice)
  }
  if(kind==='readerError' && !document.hidden && !state.value.paused)speak({text:String(payload)},6000)
  if(kind==='browserWaiting' && !document.hidden && !state.value.paused)speak({text:web.draftQueued},12000,true)
  if(kind==='browserDone' && message.value?.text===web.draftQueued)message.value=undefined
  if(kind==='reply' || kind==='companion'){
    const reply=payload as Reply
    if(reply.owner!==role.value.id)return
    clearTimeout(delayed)
    sleeping.value=false
    lastTouch=performance.now()
    const duration=Math.min(6500,Math.max(2000,reply.text.length*135))
    stage?.react(reply.emotion,reply.gesture,duration)
    speak(reply,Math.min(17000,Math.max(5500,reply.text.length*260+2200)),kind==='reply')
  }
})
watch([()=>activeModel.value?.id,()=>role.value.id,()=>state.value.cores[activeModel.value?.version||3]],([id,,core],[old,,prevCore])=>{
  broken.value=''
  message.value=undefined
  sleeping.value=false
  lastTouch=performance.now()
  if(id!==old||core!==prevCore)stage=undefined
  lastHit=false
  clearTimeout(clickTimer)
  signal('hit',false)
})
watch([()=>cfg.value.size,()=>cfg.value.pass,()=>role.value.active,()=>cfg.value.portrait],()=>{
  lastHit=false;signal('hit',false)
  if(cfg.value.pass)escapeDrag()
})
watch(()=>cfg.value.bubble,enabled=>{if(!enabled)message.value=undefined})
onMounted(()=>{
  document.documentElement.classList.add('transparent')
  delayed=window.setTimeout(()=>{if(!message.value)act('greeting')},480)
  restTimer=window.setInterval(()=>{
    if(document.hidden || !state.value.visible || state.value.paused || drag)return
    const now=performance.now()
    if(sleeping.value){
      if(now-lastTouch>=3500000)act('sleep',true)
      return
    }
    if(cfg.value.sleep && now-lastTouch>cfg.value.sleep*60000)act('sleep',cfg.value.quiet)
    else if(!cfg.value.quiet && now>=nextSpeak && now-lastTouch>90000){
      const hour=new Date().getHours()
      act(hour<5 || hour>=23?'late':'idle')
      nextSpeak=now+(150+Math.random()*210)*1000
    }
  },3000)
})
onBeforeUnmount(()=>{
  unsubscribe()
  clearInterval(restTimer)
  for(const timeout of [tipTimer,clickTimer,delayed])clearTimeout(timeout)
})
</script>
<template>
  <main class="pet" @contextmenu="popup" @pointerdown="down" @pointerup="finish" @pointercancel="finish"
    @lostpointercapture="escapeDrag" @wheel.prevent="wheel">
    <Transition name="bubble">
      <button class="pet-line" data-interactive v-if="message && !text" :key="message.text"
        :class="{pair:japanese}" :aria-label="replyOpen?copy.panel:copy.dismiss" @pointerdown.stop @click="readReply">
        <span v-if="japanese" class="jp" lang="ja">{{japanese}}</span>
        <span class="cn">{{message.text}}</span>
      </button>
    </Transition>
    <button ref="fallback" v-if="text" class="mini" :title="broken || t.extra.doubles">
      <BellRing :size="19"/><span><b>{{role.name}}</b><small>{{broken||message?.text||t.extra.doubles}}</small></span>
    </button>
    <ModelStage v-else ref="model" class="live-pet" :model="activeModel" :item="shown" :paused="state.paused || !state.visible" quiet
      @ready="onReady" @remove="stage=undefined" @fatal="onFailure" />
    <aside v-if="!text && !cfg.pass && cfg.toolbar" class="pet-tools" :style="{'--inset':inset+'px'}" @pointerdown.stop @wheel.stop>
      <button type="button" v-for="tool in tools" :key="tool.key" :data-tool="tool.key" data-interactive :aria-label="tool.title"
        @click="invoke(tool.key)"><component :is="tool.icon"/><span>{{tool.title}}</span>
      </button>
    </aside>
  </main>
</template>
<style scoped>
.pet{--gap:min(196px,calc(100vh - 145px));position:relative;display:flex;flex-direction:column;height:100%;align-items:center;justify-content:flex-end;overflow:hidden;cursor:grab;touch-action:none}
.pet:active{cursor:grabbing}
.live-pet{width:100%;height:calc(100% - var(--gap));flex:none;filter:drop-shadow(0 2px 3px #1b243720)}
.pet-line,.mini{background:linear-gradient(155deg,#e4f2fffa,#cde4fbf2);border:1px solid #f4faffbb;border-radius:18px;box-shadow:0 3px 12px #162c5324,0 1px 3px #19335713;overflow-wrap:anywhere}
.pet-line{position:absolute;bottom:calc(100% - var(--gap) + 12px);max-width:min(324px,92%);min-width:min(115px,85%);width:fit-content;padding:12px 17px;
  color:#263953;font-weight:510;z-index:2;white-space:pre-wrap;line-break:strict;text-align:start;cursor:pointer}
.pet-line::after{content:"";position:absolute;width:14px;height:12px;background:#cfe5fa;bottom:-11px;left:calc(50% - 7px);clip-path:polygon(0 0,100% 0,50% 100%)}
.pet-line span{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:3;font-size:clamp(15px,5.45vw,19px);line-height:1.48;text-wrap:pretty}
.pet-line .jp{font-family:"Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif;font-weight:500;letter-spacing:.01em}
.pet-line.pair .cn{font-size:clamp(14px,4.5vw,16px);color:#455973;margin-top:5px;font-weight:450;-webkit-line-clamp:2;line-height:1.5}
.pet-line:not(.pair) .cn{-webkit-line-clamp:5}
.pet-line:hover{box-shadow:0 4px 13px #162c5333}
.pet-tools{position:absolute;display:flex;flex-direction:column;gap:6px;bottom:max(var(--inset,0px),clamp(13px,6.1vh,52px));right:10px;pointer-events:none}
.pet-tools button{position:relative;pointer-events:auto;width:33px;height:33px;display:grid;place-items:center;border-radius:11px;border:1px solid #ffffffc9;background:linear-gradient(152deg,#f0f8fffa,#d6eafeef);box-shadow:0 2px 6px #12274e25,0 1px 1px #27436b2b;color:#314b6a;cursor:pointer}
.pet-tools button svg{width:17px;height:17px;stroke-width:1.9}
.pet-tools [data-tool="open"]{color:#fff;background:linear-gradient(140deg,#587eb5,#315795);border-color:#c9e4ffc4}
.pet-tools [data-tool="play"] svg{fill:#6d96c238}
.pet-tools button:hover{transform:scale(1.08);background:#365c91;color:white;box-shadow:0 4px 8px #17315f35}
.pet-tools button:active{transform:scale(.95)}
.pet-tools span{position:absolute;right:calc(100% + 7px);max-width:min(204px,65vw);width:max-content;white-space:normal;padding:6px 10px;font-size:11px;line-height:1.5;border-radius:9px;background:#263b59ef;color:white;opacity:0;transition:opacity .12s;pointer-events:none}
.pet-tools button:hover span{opacity:1;transition-delay:.4s}
.mini{margin-bottom:18px;display:flex;gap:12px;color:#2e4b75;text-align:left;padding:12px 16px;align-items:center;max-width:92%;cursor:inherit}
.mini svg{flex:none}.mini b,.mini small{display:block}.mini small{font-size:12px;color:#3e536f;margin-top:3px;max-height:54px;overflow:hidden;white-space:normal}
.bubble-enter-active,.bubble-leave-active{transition:.2s ease}
.bubble-enter-from,.bubble-leave-to{opacity:0;transform:translateY(5px) scale(.96)}
@media(max-height:410px){.pet-tools{right:7px;gap:4px;bottom:max(var(--inset,0px),12px)}.pet-tools button{width:29px;height:29px}}
</style>
