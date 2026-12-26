<script setup lang="ts">
import { onBeforeUnmount,onMounted,ref,watch,nextTick } from 'vue'
import { modelUrl,ready,state,t,type Model,type Outfit } from './store'
import type {Stage} from './stage'
const props=defineProps<{model?:Model;item:Outfit;paused?:boolean;quiet?:boolean}>()
const emit=defineEmits<{ready:[stage:Stage];error:[text:string];fatal:[text:string];remove:[]}>()
const host=ref<HTMLElement>()
const busy=ref(false)
const error=ref('')
let serial=0
let actual:Stage|undefined
let current:HTMLDivElement|undefined
function clean(){
  emit('remove')
  actual?.destroy()
  actual=undefined
  current?.remove()
  current=undefined
}
async function load(){
  const number=++serial
  const model=props.model
  error.value=''
  if(!model || !ready(model) || !host.value){
    clean()
    busy.value=false
    if(model && !ready(model))error.value=t.library.needCore
    return
  }
  const container=document.createElement('div')
  container.className='stage-layer pending'
  host.value.appendChild(container)
  busy.value=true
  try {
    const {createLive}=await import('./live')
    if(number!==serial){container.remove();return}
    const next=await createLive(container,modelUrl(model),model.version,text=>{if(number===serial)emit('error',text)})
    if(number!==serial){next.destroy();container.remove();return}
    next.setEco?.(state.value.desktop.eco)
    next.apply(props.item.look)
    next.pause(!!props.paused)
    clean()
    current=container
    actual=next
    current.classList.remove('pending')
    await nextTick()
    emit('ready',next)
  }catch(e){
    container.remove()
    if(number!==serial)return
    clean()
    error.value=(e as Error).message
    emit('error',error.value)
    emit('fatal',error.value)
  } finally{
    if(number===serial)busy.value=false
  }
}
onMounted(load)
watch(()=>[props.model?.id,props.model && state.value.cores[props.model.version]] as const,([a,b],[c,d])=>{if(a!==c||b!==d)load()})
watch(()=>props.item.look,look=>{if(!busy.value)actual?.apply(look)},{deep:true})
watch(()=>state.value.desktop.eco,v=>actual?.setEco?.(v))
watch(()=>props.paused,value=>actual?.pause(!!value))
onBeforeUnmount(()=>{serial++;clean()})
defineExpose({reload:load,element:host,get:()=>actual})
</script>

<template>
  <div class="model-stage" ref="host">
    <div v-if="busy && !quiet" class="stage-spin"><i class="spinner"></i></div>
    <div v-if="error && !quiet" class="stage-warning">{{ error }}<button @click="load">{{t.common.retry}}</button></div>
  </div>
</template>
