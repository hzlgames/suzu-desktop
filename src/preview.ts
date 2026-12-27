import { computed,ref,shallowRef,watch } from 'vue'
import {activeModel,clone,equipped,inView,modelOf,modelUrl,pictures,ready,stageItem,role,state,page,toast,type Outfit,type Model} from './store'
import type {Rig,Stage,Appearance} from './stage'

export const panelStage=shallowRef<Stage>()
export const rig=shallowRef<Rig>()
export const modelWarning=ref('')
export const closer=ref(true)
export const pausedPreview=ref(false)
export const inspecting=ref(false)
export const partPicker=shallowRef<(ids:string[])=>void>()
export function focusLook(look:Appearance,model?:Model){
  const zoom=model?.version===2?1.14:model?.performance?1.28:1.78
  return {...look,zoom:Math.min(3,zoom*look.zoom),y:Math.min(1,look.y+(zoom-1)*0.47)}
}
export const shownItem=computed(()=>{
  const o=stageItem.value
  if(!closer.value || inspecting.value)return o
  return {...o,look:focusLook(o.look,inView.value)}
})
export function avatarClass(m?:Model){return m?.version===2?'v2':m?.performance?'guitar':'v3'}
export const faceClass=computed(()=>avatarClass(activeModel.value))
export function assignStage(stage:Stage){
  panelStage.value=stage
  rig.value=stage.inspect()
  modelWarning.value=''
}
export function detachStage(){panelStage.value=undefined;rig.value=undefined}
export function warn(stage:string){
  if(!modelWarning.value && panelStage.value)toast(stage,true)
  modelWarning.value=stage
}
export const blank:Appearance={outfit:'',params:{},parts:{},expression:'',zoom:1,x:0,y:0}
export function emptyOutfit(model:Model):Outfit{
  return {id:'preview-'+model.id,modelId:model.id,name:model.label,look:clone(blank)}
}
export function picId(o:Outfit){
  if(o.id.startsWith('preview-'))return o.modelId
  if(o.id.startsWith('outfit-')){
    // Only an unmodified base image can be shared between different wardrobes.
    const a=o.look
    if(!a.outfit && !a.expression && !Object.keys(a.dyes||{}).length && !Object.keys(a.partDyes||{}).length &&
        !Object.keys(a.parts).length && !Object.keys(a.params).length &&
        a.zoom===1 && !a.x && !a.y)return o.modelId
  }
  return o.id
}
// Render thumbnails sequentially. Two WebGL surfaces are enough even with a large wardrobe.
const queue=new Map<string,Outfit>()
const failed=new Set<string>()
let running=false
let temp:HTMLDivElement|undefined
export function enqueue(items:Outfit[]){
  const ordered=items.filter(item=>ready(modelOf(item)))
  for (const item of ordered){
    const id=picId(item)
    if (pictures[id] || failed.has(id))continue
    queue.set(id,item)
  }
  void processQueue()
}
async function processQueue(){
  if(running||document.hidden||!queue.size)return
  running=true
  try{
    const {createLive}=await import('./live')
    if(!temp){
      temp=document.createElement('div')
      temp.setAttribute('aria-hidden','true')
      Object.assign(temp.style,{position:'fixed',left:'-600px',top:'0',width:'206px',height:'280px',pointerEvents:'none',visibility:'hidden'})
      document.body.append(temp)
    }
    while(queue.size&&!document.hidden){
      const [id,item]=queue.entries().next().value!
      queue.delete(id)
      const model=modelOf(item)
      if(pictures[id] || !model || !ready(model))continue
      let stage:Stage|undefined
      try {
        stage=await createLive(temp,modelUrl(model),model.version)
        stage.apply(focusLook(clone(item.look),model))
        await new Promise(r=>setTimeout(r,80))
        const image=stage.snapshot?.()
        const queued=queue.get(id)
        if(queued && JSON.stringify(queued.look)!==JSON.stringify(item.look))continue
        if(image && image.length>300)pictures[id]=image
        else failed.add(id)
      }catch{failed.add(id)}
      finally{stage?.destroy();temp.replaceChildren()}
      await new Promise(r=>setTimeout(r,28))
    }
  }finally{running=false}
}
let visibleModels:Model[]=[]
export function previewModels(models:Model[]){
  visibleModels=models
  updatePics()
}
export function updatePics(){
  queue.clear()
  const items=[equipped.value]
  if(page.value==='wardrobe')items.push(...role.value.looks)
  if(page.value==='library')items.push(...state.value.characters.map(c=>c.looks.find(o=>o.id===c.active)!),...visibleModels.map(emptyOutfit))
  enqueue(items)
}
export function initPictures(){
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)updatePics()})
  watch(()=>[page.value,role.value.id,equipped.value.id,state.value.models.length],()=>updatePics(),{immediate:true})
  watch(()=>role.value.looks,(looks,old)=>{
    for(const item of looks){
      const before=old.find(o=>o.id===item.id)
      if(before && JSON.stringify(before.look)!==JSON.stringify(item.look))delete pictures[picId(item)]
    }
    updatePics()
  })
}
