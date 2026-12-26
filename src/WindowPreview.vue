<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {Check,Crop as CropIcon,RefreshCw,RotateCcw,ScanLine} from '@lucide/vue'
import {t,call,toast,fail,type Crop,type Shot} from './store'
import c from '../resources/window.json'

const props=defineProps<{shot:Shot}>()
const emit=defineEmits<{replace:[shot:Shot];accept:[];refresh:[]}>()
const frame=ref<HTMLElement>()
const rect=ref<Crop>()
const busy=ref(false)
const dragId=ref<number>()
let x=0,y=0
const size=computed(()=>rect.value?{
  left:rect.value.x*100+'%',top:rect.value.y*100+'%',
  width:(rect.value.right-rect.value.x)*100+'%',height:(rect.value.bottom-rect.value.y)*100+'%'
}:{})
function reset(){rect.value=undefined;dragId.value=undefined}
watch(()=>props.shot.id,reset)
function pos(e:PointerEvent){
  const b=frame.value!.getBoundingClientRect()
  const clamp=(n:number)=>Math.max(0,Math.min(1,n))
  return {x:clamp((e.clientX-b.left)/b.width),y:clamp((e.clientY-b.top)/b.height)}
}
function begin(e:PointerEvent){
  if(dragId.value!==undefined || props.shot.cropped || busy.value || e.button!==0)return
  frame.value?.setPointerCapture(e.pointerId)
  const start=pos(e)
  x=start.x;y=start.y
  dragId.value=e.pointerId
  move(e)
}
function move(e:PointerEvent){
  if(e.pointerId!==dragId.value)return
  const point=pos(e)
  rect.value={x:Math.min(x,point.x),y:Math.min(y,point.y),right:Math.max(x,point.x),bottom:Math.max(y,point.y)}
}
function finish(e:PointerEvent){
  if(e.pointerId!==dragId.value)return
  move(e)
  dragId.value=undefined
  const box=frame.value!.getBoundingClientRect()
  if(!rect.value || (rect.value.right-rect.value.x)*box.width<8 || (rect.value.bottom-rect.value.y)*box.height<8){
    reset()
    toast(c.size,true)
  }
}
async function crop(value:Crop|null){
  if(busy.value || dragId.value!==undefined)return
  busy.value=true
  try{
    const next=await call<Shot>('chat.crop',{id:props.shot.id,rect:value})
    emit('replace',next)
    reset()
  }catch(e){fail(e)}finally{busy.value=false}
}
</script>
<template>
  <div class="preview-box">
    <div class="preview-head row spread">
      <span class="ellipsis">{{shot.name}}</span>
      <span class="pill" :class="{good:shot.cropped||rect}">{{shot.cropped||rect?c.area:c.full}}</span>
    </div>
    <div class="screen" ref="frame" :class="{original:!shot.cropped}" @pointerdown.prevent="begin" @pointermove="move"
      @pointerup="finish" @pointercancel="reset" @lostpointercapture="dragId!==undefined && reset()">
      <img :src="shot.image" :alt="shot.name" draggable="false">
      <div v-if="rect" class="selection" :style="size"></div>
    </div>
    <p class="field-note">{{shot.cropped?c.tip:c.hint}}</p>
    <footer class="dialog-foot">
      <button class="btn" @click="emit('refresh')" :disabled="busy"><RefreshCw/>{{t.home.refreshShot}}</button>
      <span class="grow"></span>
      <button v-if="shot.cropped || rect" class="btn" @click="rect?reset():crop(null)" :disabled="busy"><RotateCcw/>{{c.restore}}</button>
      <button v-if="rect" class="btn primary" @click="crop(rect)" :disabled="busy||dragId!==undefined"><CropIcon/>{{c.crop}}</button>
      <button v-else class="btn primary" @click="emit('accept')" :disabled="busy"><Check v-if="shot.cropped"/><ScanLine v-else/>{{c.confirm}}</button>
    </footer>
  </div>
</template>
<style scoped>
.preview-box{display:flex;gap:13px;flex-direction:column;min-height:0}
.preview-head{font-size:13px;font-weight:600}
.screen{position:relative;overflow:hidden;align-self:center;touch-action:none;outline:1px solid #1c432d20;border-radius:6px;flex:none}
.original{cursor:crosshair}
.screen img{display:block;width:auto;height:auto;max-height:min(50vh,calc(86vh - 288px));max-width:min(704px,calc(90vw - 55px));object-fit:contain}
.selection{position:absolute;pointer-events:none;box-shadow:0 0 0 999px rgba(19,36,41,.52),inset 0 0 0 2px var(--mint);outline:1px solid var(--focus)}
.selection::after{content:"";position:absolute;inset:1px;border:1px dashed var(--focus)}
.preview-box .pill{flex:none}
</style>
