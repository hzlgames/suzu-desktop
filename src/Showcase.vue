<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {ArrowLeftRight,ChevronDown,ChevronLeft,ChevronRight,Heart,Maximize2,Minimize2,Pause,Play,Shirt,FolderOpen,Type} from '@lucide/vue'
import {draft,t,showPicker,stageItem,inView,state,role,ready,page,navigate,cycle,signal,listen,reaction,
 save,modelOf,performMotion,type Reply,type Reaction} from './store'
import {assignStage,detachStage,warn,pausedPreview,inspecting,panelStage,shownItem,closer,partPicker} from './preview'
import ModelStage from './ModelStage.vue'
const hour=ref(new Date().getHours())
const clock=window.setInterval(()=>hour.value=new Date().getHours(),60000)
const night=computed(()=>state.value.desktop.background==='evening'||(state.value.desktop.background==='auto'&&(hour.value>=18||hour.value<7)))
const hero=ref<InstanceType<typeof ModelStage>>()
const count=computed(()=>role.value.looks.filter(o=>ready(modelOf(o))).length)
const disabled=computed(()=>!!draft.value || inspecting.value)
const paused=computed(()=>state.value.paused || pausedPreview.value || !['home','wardrobe'].includes(page.value))
const text=ref('')
const hover=ref(false)
const g=t.looks.general
let timer:number,patTimer=0,travel=0
let fired='',last=0
function speak(value:string){
  clearTimeout(timer)
  text.value=value
  timer=window.setTimeout(()=>text.value='',2800)
}
function pointer(e:PointerEvent){
  if(!panelStage.value || !hero.value?.element || paused.value)return
  const b=hero.value.element.getBoundingClientRect()
  const x=e.clientX-b.left,y=e.clientY-b.top
  const face=inView.value?.version===2?0.18:0.14
  const dy=shownItem.value.look.y,zoom=shownItem.value.look.zoom
  const eyes=panelStage.value.face?.() || {x:b.width*(.5+shownItem.value.look.x),y:b.height*(0.5+dy+(face-0.5)*zoom)}
  if(state.value.desktop.follow)panelStage.value.gaze(Math.tanh((x-eyes.x)/205),Math.tanh((y-eyes.y)/260))
  else panelStage.value.gaze(0,0)
  const part=panelStage.value.hit(x,y)
  hover.value=!!part
  if(part==='head' && !inspecting.value && performance.now()-patTimer>2500) {
    const dist=Math.hypot(e.movementX,e.movementY)
    if(dist<50)travel+=dist
    if(travel>100){
      signal('react','pat')
      travel=0
      patTimer=performance.now()
    }
  }else travel=0
}
function interact(e:MouseEvent){
  if(!hero.value?.element || !panelStage.value)return
  const b=hero.value.element.getBoundingClientRect()
  if(inspecting.value){
    if(partPicker.value)partPicker.value(panelStage.value.pickParts?.(e.clientX-b.left,e.clientY-b.top)||[])
    return
  }
  if(paused.value)return
  const hit=panelStage.value.hit(e.clientX-b.left,e.clientY-b.top)
  if(!hit)return
  const now=performance.now()
  const key=now-last<650?'repeat':hit==='head'?'pat':'tap'
  last=now
  signal('react',key)
}
function onLeave(){panelStage.value?.gaze(0,0)}
onMounted(()=>{window.addEventListener('pointermove',pointer);document.addEventListener('mouseleave',onLeave)})
const stop=listen((kind,v)=>{
  if(kind==='voice.mouth' && (v===null || !disabled.value))panelStage.value?.mouth?.(v as number|null)
  if((kind==='reply'||kind==='companion') && !disabled.value){
    const reply=v as Reply
    if(reply.owner!==role.value.id)return
    panelStage.value?.react(reply.emotion,reply.gesture,Math.min(5300,Math.max(1900,reply.text.length*125)))
  }
  if(kind==='react'&&!disabled.value){
    const {key,text:phrase,ja}=v as Reaction
    if(key==='play'){
      if(panelStage.value)performMotion(panelStage.value)
      return
    }
    if(key==='change'||key==='greeting')fired=key
    panelStage.value?.react(...reaction(key))
    if(!['change','greeting'].includes(key) && state.value.desktop.bubble)speak(state.value.desktop.japaneseOnly && ja?ja:phrase)
  }
})
watch(panelStage,stage=>{if(stage && fired){stage.react(...reaction(fired));fired=''}})
// A previous rig may still be visible while the next model is loading.
watch(()=>inView.value?.id,detachStage)
watch(()=>role.value.id,()=>text.value='')
watch(paused,v=>{if(v)panelStage.value?.mouth?.(null)})
document.addEventListener('visibilitychange',clearMouth)
function clearMouth(){panelStage.value?.mouth?.(null)}
onBeforeUnmount(()=>document.removeEventListener('visibilitychange',clearMouth))
onBeforeUnmount(()=>{clearInterval(clock);stop();clearTimeout(timer);window.removeEventListener('pointermove',pointer);document.removeEventListener('mouseleave',onLeave)})
</script>
<template>
  <section class="showcase" :class="{night}" v-show="page==='home'||page==='wardrobe'">
    <div class="studio"></div>
    <div class="haze"></div>
    <div class="identity row spread">
      <button class="switcher" :title="t.nav.switcher" @click="showPicker=true">
        <span class="role-name"><span class="ellipsis">{{role.name}}</span><ChevronDown :size="17"/></span>
        <small class="ellipsis">{{role.roman || role.tagline || t.persona.custom}}</small>
      </button>
      <div class="row" v-if="ready(inView)">
        <button class="icon glass" v-if="!inspecting" :title="closer?g.full:g.closeUp" @click="closer=!closer"><Maximize2 v-if="closer"/><Minimize2 v-else/></button>
        <button class="icon glass" :title="state.paused?g.resume:g.pause" @click="signal('pause',!state.paused)"><Play v-if="state.paused"/><Pause v-else/></button>
      </div>
    </div>
    <div class="model-zone" :class="{full:!closer || inspecting}">
      <ModelStage v-if="ready(inView)" ref="hero" :model="inView" :item="shownItem" :paused="paused"
        :style="{cursor:partPicker?'crosshair':hover&&!inspecting?'pointer':'auto'}" @ready="assignStage" @remove="detachStage" @error="warn" @click="interact" />
      <div class="empty-stage" v-else>
        <Type :size="26"/>
        <b>{{inView?t.library.needCore:t.extra.welcome}}</b>
        <p>{{inView?g.modelOff:stageItem.modelId==='text'?t.extra.noRig:g.missing}}</p>
        <button class="btn primary" @click="navigate('library')"><FolderOpen/>{{inView?t.library.engine:t.extra.install}}</button>
      </div>
    </div>
    <Transition name="fade"><button class="talkback" v-if="text" @click="text=''">{{text}}</button></Transition>
    <div class="stage-footer">
      <div class="look-bar" v-if="ready(inView) && !disabled">
        <button class="icon" :title="g.previous" @click="cycle(-1)" :disabled="count<2"><ChevronLeft/></button>
        <button class="current-look row" :title="g.dress" @click="navigate('wardrobe')"><Shirt :size="16"/><span class="ellipsis">{{stageItem.name}}</span></button>
        <button class="icon" :title="g.next" @click="cycle(1)" :disabled="count<2"><ChevronRight/></button>
        <span class="line"></span>
        <button class="icon star-button" :class="{picked:stageItem.favorite}" :title="stageItem.favorite?g.unstar:g.favorite"
          @click="save('look.favorite',{id:stageItem.id})"><Heart :fill="stageItem.favorite?'currentColor':'none'"/></button>
      </div>
      <div class="look-bar preview-label" v-else-if="partPicker">点选角色上的部件</div>
      <div class="look-bar preview-label" v-else-if="disabled"><ArrowLeftRight :size="16"/>{{t.common.preview}} · <span class="ellipsis">{{stageItem.name}}</span></div>
    </div>
  </section>
</template>
<style scoped>
.showcase{width:41%;min-width:310px;max-width:47vw;overflow:hidden;position:relative;flex-shrink:0;background:var(--avatar);isolation:isolate;box-shadow:inset -1px 0 0 #203c3110}
.studio,.haze{position:absolute;inset:0;pointer-events:none;z-index:-2}
.studio{background:linear-gradient(165deg,#fcfbeb80,transparent 25%),url('./art/studio.svg') center/cover no-repeat}
.night .studio{background:url('./art/evening.svg') center / cover no-repeat}
.night .haze{background:linear-gradient(to bottom,#182133aa,transparent 27%,transparent 82%,#130e1c44)}
.night .switcher,.night .switcher small{color:#fffef4;text-shadow:0 1px 6px #151d39ae}
.night .glass{background:#20324780;color:white;border-color:#ffffff38}
.haze{z-index:-1;background:linear-gradient(to bottom,#fffcf0cd 0%,#fffbee78 11%,transparent 24%,transparent 88%,#36371f13)}
.identity{position:absolute;top:clamp(32px,5vh,50px);left:7.6%;right:6.6%;z-index:1;align-items:flex-start}
.switcher{text-align:left;display:block;min-width:0;max-width:72%;color:#233d38;text-shadow:0 1px 4px #fffff9b8}
.role-name{display:flex;font-weight:740;font-size:clamp(22px,2.36vw,33px);line-height:1.18;align-items:center;gap:9px;letter-spacing:1px}
.switcher svg{stroke-width:2.5}
.switcher:hover{color:var(--ink);background:var(--card);text-shadow:none;border-radius:9px}.switcher:hover small{color:var(--muted);text-shadow:none}
.switcher small{font-weight:690;display:block;letter-spacing:1.3px;text-transform:uppercase;font-size:12px;color:#496a5f;margin-top:6px}
.glass,.look-bar,.talkback,.empty-stage{background:color-mix(in srgb,var(--card) 89%,transparent);border:1px solid #ffffff94;box-shadow:0 6px 23px #233f2c0f,0 1px 4px #233f2c09;backdrop-filter:blur(18px)}
.glass{color:var(--ink-soft);border-radius:50%;width:33px;height:33px}
.glass svg{width:15px;height:15px}
.model-zone{position:absolute;inset:clamp(100px,14.8vh,148px) 0 0}
.model-zone.full{bottom:72px;top:84px}
.empty-stage{width:77%;padding:24px;position:absolute;top:35%;left:50%;transform:translate(-50%,-35%);border-radius:22px;text-align:center}
.empty-stage>svg{color:var(--accent);margin:0 auto 11px}.empty-stage p{line-height:1.7;font-size:13px;color:var(--muted);margin:8px 0 18px}
.stage-footer{position:absolute;bottom:clamp(15px,3.5vh,39px);left:5%;right:5%;display:flex;justify-content:center;pointer-events:none}
.look-bar{pointer-events:auto;margin-inline:auto;display:flex;align-items:center;padding:6px 8px;border-radius:28px;color:var(--ink);max-width:100%;box-shadow:0 4px 18px #1e271821;gap:3px;background:color-mix(in srgb,var(--card) 92%,transparent)}
.look-bar .icon{color:inherit;border-radius:50%;width:33px;height:33px}.look-bar .icon:hover{background:var(--mint)}
.look-bar .icon svg{stroke-width:2}
.current-look{min-width:124px;min-height:32px;justify-content:center;gap:7px;max-width:calc(100% - 105px);font-size:13px;font-weight:620}
.current-look:hover{color:var(--accent)}.line{height:17px;width:1px;background:var(--line);margin:0 2px}
.look-bar .star-button.picked{color:var(--favorite)}.look-bar.preview-label{padding:10px 18px;gap:8px;font-size:13px}
.talkback{position:absolute;bottom:16%;left:50%;transform:translateX(-50%);width:max-content;max-width:80%;white-space:normal;line-height:1.6;padding:10px 16px;border-radius:17px;background:var(--pet-paper);color:var(--pet-ink)}
.talkback:active:not(:disabled){transform:translateX(-50%)}
</style>
