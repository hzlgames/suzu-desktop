<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {BellRing,Eye,LoaderCircle} from '@lucide/vue'
import {petTools} from './petTools'
import ModelStage from './ModelStage.vue'
import {createPlayer,type Channel,type Clip} from './voice'
import type {Stage} from './stage'
import {activeModel,call,equipped,line,listen,performMotion,reaction,ready,role,signal,state,t,type Cursor,type Reply,type Reaction,type Speech} from './store'
import {sampleLine} from './theme'
import {sampleModel} from './sample'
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
const trying=ref(false)
let tryTimer:number
const speech=computed(()=>trying.value?sampleLine(state.value.greeting):message.value)
function tryTheme(show:boolean){
  clearTimeout(tryTimer)
  trying.value=show
  if(show)tryTimer=window.setTimeout(()=>trying.value=false,5000)
}
const replyOpen=ref(false)
const sleeping=ref(false)
const inset=ref(state.value.toolbarInset)
watch(()=>state.value.toolbarInset,next=>{inset.value=next})
const japanese=computed(()=>cfg.value.bilingual && speech.value?.ja?.trim() && speech.value.ja!==speech.value.text?speech.value.ja:'')
const caption=computed(()=>cfg.value.japaneseOnly && speech.value?.ja?.trim()||speech.value?.text)
const invited=ref(false)
const points=ref(state.value.interest??0)
watch(()=>state.value.interest,v=>{if(v!=null)points.value=v})
const lookHint=computed(()=>invited.value?web.lookingNow:web.invite+' · '+web.lookNow+' · '+web.interest+' '+points.value)
const collapsed=ref(false)
const tools=computed(()=>petTools(cfg.value.portrait,collapsed.value))
let stage:Stage|undefined
let tipTimer:number,restTimer:number,clickTimer:number,delayed:number
let lastTouch=performance.now(),nextSpeak=lastTouch+120000
let watchingUntil=0,glanceUntil=0,toward=0
let expiresAt=0,remaining=0
const player=createPlayer()
const playing=ref<Clip['source']|''>('')
let speechTurn=0,voicing=false
function stopVoice(){
  speechTurn++
  if(voicing)signal('voice.cancel')
  voicing=false
  playing.value=''
  player.stop()
  if(message.value && expiresAt<=performance.now())message.value=undefined
}
function mouth(value:number|null){
  stage?.mouth?.(value)
  signal('voice.mouth',value)
}
async function readLine(value:Speech,channel:Channel){
  const {voice,current:owner,paused,visible}=state.value
  if(!visible || paused || !voice.enabled || !voice.volume || !voice[channel] || (voice.language==='ja' && !value.ja))return
  const turn=speechTurn
  voicing=true
  try{
    await player.play(part=>call<Clip|null>('voice.audio',{owner,channel,part,text:value.text,ja:value.ja,revision:voice.revision}),
      voice.volume,voice.lips?mouth:undefined,source=>{playing.value=source})
  }catch{
    // Failed or cancelled audio never replaces the character's text with an error.
  }finally{
    if(turn===speechTurn){
      voicing=false
      playing.value=''
      if(message.value && expiresAt<performance.now()+450)dismissAfter(450)
    }
  }
}
function dismissAfter(ms:number){
  clearTimeout(tipTimer)
  expiresAt=performance.now()+ms
  tipTimer=window.setTimeout(()=>{if(!voicing)message.value=undefined},ms)
}
function hold(){
  if(trying.value || !message.value)return
  remaining=Math.max(2300,expiresAt-performance.now())
  dismissAfter(60000)
}
function release(){
  if(message.value && remaining)dismissAfter(remaining)
  remaining=0
}
let lastPat=0,passes=0,repeated=0,lastTap=0
let position:Cursor|undefined
let drag:{x:number;y:number;moved:boolean;pointer:number;part:string}|undefined
let lastHit=false,previousKey='',lastAction=''
function speak(value:Speech,ms=4900,reply=false,channel?:Channel) {
  if(!value.text)return
  stopVoice()
  if(channel)void readLine(value,channel)
  if(!cfg.value.bubble && !text.value)return
  tryTheme(false)
  message.value=value
  replyOpen.value=reply
  remaining=0
  dismissAfter(ms)
}
function act(event:string,silent=false,voice?:Speech){
  glanceUntil=0
  if(event==='play') {
    if(stage)performMotion(stage)
    return
  }
  if(event==='sleep')sleeping.value=true
  else if(!['idle','late'].includes(event))sleeping.value=false
  lastTouch=performance.now()
  if(!stage)previousKey=event
  stage?.react(...reaction(event))
  if(!silent)speak(voice||line(event==='wave'?'hello':event),event==='drag'?1800:event==='greeting'?8600:4700,false,
    ['idle','late'].includes(event)?'companion':'interaction')
}
function invoke(key:string){
  if(cfg.value.pass || (key==='look' && invited.value))return
  if(key==='toggle'){collapsed.value=!collapsed.value;return}
  if(key!=='play'){signal(key);return}
  const options=activeModel.value?.performance?['play','play','wave','pat']:['wave','pat','tap','idle']
  const pool=options.filter(v=>v!==lastAction)
  lastAction=pool[Math.floor(Math.random()*pool.length)]
  signal('play',lastAction)
}
function readReply(){
  if(trying.value){tryTheme(false);return}
  stopVoice()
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
  if(performance.now()<glanceUntil && !hit && !drag && !control && cfg.value.follow){
    const scan=Math.sin((glanceUntil-performance.now())/380)
    stage?.gaze(toward+scan*.1,-.28+scan*.05)
  }else if(cfg.value.follow && !sleeping.value && !drag) {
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
    if(passes>106){signal('pat');act('pat');passes=0;lastPat=performance.now()}
  }else if(hit!=='head')passes=0
}
function down(e:PointerEvent) {
  if(e.button!==0 || cfg.value.pass || drag)return
  const part=detect(e.clientX,e.clientY)
  if(!part)return
  drag={x:e.screenX,y:e.screenY,moved:false,pointer:e.pointerId,part}
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  signal('begin',part)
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
  const modelId=activeModel.value?.id
  const sample=sampleModel(model.value?.element?.querySelector('canvas'),instance.face?.())
  if(modelId && sample)signal('themeSample',{modelId,sample})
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
  if(kind==='voice.stop')stopVoice()
  if(kind==='interest')points.value=Number(payload)
  if(kind==='lookingNow'){
    invited.value=payload===true
    if(invited.value){
      stopVoice()
      clearTimeout(delayed)
      sleeping.value=false
      remaining=0
      message.value=undefined
      lastTouch=performance.now()
      stage?.react('curious','nod',1700)
    }
  }
  if(kind==='themeTry')tryTheme(payload===true)
  if(kind==='cursor')point(payload as Cursor)
  if(kind==='observing'||kind==='reading'){
    const scene=payload as {owner:string;kind:string;toward:number;continuing:boolean}
    if(scene.owner!==role.value.id || state.value.paused || !state.value.visible || cfg.value.quiet)return
    const now=performance.now()
    watchingUntil=now+76000
    if(kind==='reading' && !drag && !speech.value && now-lastTouch>7500){
      const wake=sleeping.value
      sleeping.value=false
      lastTouch=now
      toward=scene.toward
      glanceUntil=now+2100+Math.random()*1100
      stage?.react('curious',wake?'wake':scene.continuing?'nod':'idle',2600)
    }
  }
  if(kind==='react'){
    const voice=payload as Reaction
    clearTimeout(delayed)
    act(voice.key,false,voice)
  }
  if(kind==='readerError' && !document.hidden && !state.value.paused)speak({text:String(payload)},7800)
  if(kind==='browserWaiting' && !document.hidden && !state.value.paused)speak({text:web.draftQueued},12000,true)
  if(kind==='browserDone' && message.value?.text===web.draftQueued)message.value=undefined
  if(kind==='reply' || kind==='companion'){
    const reply=payload as Reply
    if(reply.owner!==role.value.id)return
    clearTimeout(delayed)
    glanceUntil=0
    sleeping.value=false
    lastTouch=performance.now()
    const duration=Math.min(6500,Math.max(2000,reply.text.length*135))
    stage?.react(reply.emotion,reply.gesture,duration)
    const extra=cfg.value.bilingual && reply.ja ? Math.min(5200,reply.ja.length*130) : 0
    speak(reply,Math.min(22000,Math.max(6500,reply.text.length*245+2400+extra)),kind==='reply',kind)
  }
})
watch([()=>activeModel.value?.id,()=>role.value.id,()=>state.value.cores[activeModel.value?.version||3]],([id,,core],[old,,prevCore])=>{
  stopVoice()
  tryTheme(false)
  broken.value=''
  message.value=undefined
  sleeping.value=false
  watchingUntil=glanceUntil=0
  lastTouch=performance.now()
  if(id!==old||core!==prevCore)stage=undefined
  lastHit=false
  clearTimeout(clickTimer)
  clearTimeout(delayed)
  signal('hit',false)
})
watch([()=>cfg.value.size,()=>cfg.value.pass,()=>role.value.active,()=>cfg.value.portrait],()=>{
  lastHit=false;signal('hit',false)
  if(cfg.value.pass)escapeDrag()
})
watch(()=>cfg.value.bubble,enabled=>{if(!enabled)message.value=undefined})
watch([()=>state.value.visible,()=>state.value.paused,()=>state.value.voice.revision],()=>{
  stopVoice()
},{flush:'sync'})
watch(()=>state.value.visible && !state.value.paused && cfg.value.bubble,ok=>{if(!ok){tryTheme(false);message.value=undefined;watchingUntil=glanceUntil=0}})
onMounted(()=>{
  document.documentElement.classList.add('transparent')
  delayed=window.setTimeout(()=>{if(!message.value)act('greeting')},480)
  restTimer=window.setInterval(()=>{
    if(document.hidden || !state.value.visible || state.value.paused || drag)return
    const now=performance.now()
    if(speech.value || voicing || invited.value || now<watchingUntil)return
    if(sleeping.value){
      if(now-lastTouch>=3500000)act('sleep',true)
      return
    }
    if(cfg.value.sleep && now-lastTouch>cfg.value.sleep*60000)act('sleep',cfg.value.quiet)
    else if(!cfg.value.quiet && now>=nextSpeak && now-lastTouch>90000){
      const hour=new Date().getHours()
      signal('idle',hour<5 || hour>=23)
      nextSpeak=now+(26+Math.random()*20)*1000
    }
  },3000)
})
onBeforeUnmount(()=>{
  stopVoice()
  player.dispose()
  unsubscribe()
  clearInterval(restTimer)
  for(const timeout of [tipTimer,clickTimer,delayed,tryTimer])clearTimeout(timeout)
})
</script>
<template>
  <main class="pet" :data-voice="playing||undefined" @contextmenu="popup" @pointerdown="down" @pointerup="finish" @pointercancel="finish"
    @lostpointercapture="escapeDrag" @wheel.prevent="wheel">
    <Transition name="bubble">
      <button class="pet-line themed-speech tail" data-interactive v-if="speech && !text" :key="speech.text" :data-trying="trying"
        @pointerenter="hold" @pointerleave="release"
        :class="{pair:japanese}" :aria-label="!trying && replyOpen?copy.panel:copy.dismiss" @pointerdown.stop @click="readReply">
        <span v-if="japanese" class="jp" lang="ja">{{japanese}}</span>
        <span class="cn" :lang="cfg.japaneseOnly && speech.ja?'ja':'zh'">{{caption}}</span>
      </button>
    </Transition>
    <button ref="fallback" v-if="text" class="mini themed-speech" :title="broken || t.extra.doubles">
      <BellRing :size="19"/><span><b>{{role.name}}</b><small>{{broken||caption||t.extra.doubles}}</small></span>
    </button>
    <ModelStage v-else ref="model" class="live-pet" :model="activeModel" :item="shown" :paused="state.paused || !state.visible" quiet
      @ready="onReady" @remove="stage=undefined" @fatal="onFailure" />
    <button v-if="text && !cfg.pass && cfg.toolbar" class="mini-look" data-tool="look" data-interactive
      :aria-label="web.invite" :title="lookHint" @pointerdown.stop @click="invoke('look')">
      <LoaderCircle v-if="invited" class="spin" :size="17"/><Eye v-else :size="17"/>{{web.invite}}
    </button>
    <aside v-if="!text && !cfg.pass && cfg.toolbar" class="pet-tools themed-tools" :style="{'--inset':inset+'px'}" @pointerdown.stop @wheel.stop>
      <button type="button" v-for="tool in tools" :key="tool.key" :data-tool="tool.key" data-interactive :aria-label="tool.title"
        :aria-expanded="tool.key==='toggle'?!collapsed:undefined"
        :aria-busy="tool.key==='look' && invited" :style="tool.key==='look'?{'--points':points+'%'}:undefined"
        @click="invoke(tool.key)">
        <LoaderCircle class="spin" v-if="tool.key==='look' && invited"/><component v-else :is="tool.icon"/>
        <span>{{tool.key==='look'?lookHint:tool.title}}</span>
      </button>
    </aside>
  </main>
</template>
<style scoped>
.pet{--gap:min(196px,calc(100vh - 145px));position:relative;display:flex;flex-direction:column;height:100%;align-items:center;justify-content:flex-end;overflow:hidden;cursor:grab;touch-action:none}
.pet:active{cursor:grabbing}
.live-pet{width:100%;height:calc(100% - var(--gap));flex:none;filter:drop-shadow(0 2px 3px #1b243720)}
.pet-line{position:absolute;bottom:calc(100% - var(--gap) + 12px);max-width:min(324px,92%);min-width:min(115px,85%);width:fit-content;padding:12px 17px;
  font-weight:510;z-index:2;white-space:pre-wrap;line-break:strict;text-align:start;cursor:pointer}
.pet-line span{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:3;font-size:clamp(15px,5.45vw,19px);line-height:1.48;text-wrap:pretty}
.pet-line.pair .cn{font-size:clamp(14px,4.5vw,16px);margin-top:5px;font-weight:450;-webkit-line-clamp:2;line-height:1.5}
.pet-line[data-trying=true] span{text-wrap:balance}
.pet-line:not(.pair) .cn{-webkit-line-clamp:5}
.pet-line:hover{box-shadow:0 4px 13px #162c5333}
.pet-tools{position:absolute;z-index:3;bottom:max(var(--inset,0px),clamp(13px,6.1vh,52px));right:10px;pointer-events:none}
.pet-tools button{position:relative;pointer-events:auto;cursor:pointer}
.pet-tools button[data-tool=look]::after{content:"";position:absolute;inset:-4px;border-radius:14px;
  padding:2px;background:conic-gradient(var(--pet-accent) var(--points),color-mix(in srgb,var(--pet-paper) 58%,transparent) 0);
  mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude;pointer-events:none}
.spin{animation:turn 1.1s linear infinite}
@keyframes turn{to{transform:rotate(360deg)}}
.mini-look{display:flex;align-items:center;gap:5px;font-size:12px;border-radius:18px;padding:7px 11px;margin-bottom:12px;
  background:var(--pet-accent);color:var(--pet-on);cursor:pointer}
.pet-tools button:hover{transform:scale(1.08);box-shadow:0 4px 8px #17315f35}
.pet-tools button:active{transform:scale(.95)}
.pet-tools span{position:absolute;right:calc(100% + 7px);max-width:min(204px,65vw);width:max-content;white-space:normal;padding:6px 10px;font-size:11px;line-height:1.5;border-radius:9px;background:var(--toast-bg);color:var(--toast-ink);opacity:0;transition:opacity .12s;pointer-events:none}
.pet-tools button:hover span{opacity:1;transition-delay:.4s}
.mini{margin-bottom:18px;display:flex;gap:12px;text-align:left;padding:12px 16px;align-items:center;max-width:92%;cursor:inherit}
.mini svg{flex:none}.mini b,.mini small{display:block}.mini small{font-size:12px;margin-top:3px;max-height:54px;overflow:hidden;white-space:normal}
.bubble-enter-active,.bubble-leave-active{transition:.2s ease}
.bubble-enter-from,.bubble-leave-to{opacity:0;transform:translateY(5px) scale(.96)}
@media(max-height:490px){.pet-tools{right:7px;gap:3px;bottom:max(var(--inset,0px),8px)}.pet-tools button{width:25px;height:25px}}
</style>
