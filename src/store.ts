import { computed, reactive, ref, shallowRef } from 'vue'
import type { Appearance,Emotion,Gesture } from './stage'
import type { ThemeState, ThemeValue } from './theme'
import copy from '../resources/ui.json'
import errors from '../resources/system.json'
export const t=copy
export const help=errors.help
export type Outfit={id:string;name:string;modelId:string;look:Appearance;favorite?:boolean}
export type Profile={pack?:string;collection?:string;welcome?:boolean;lines?:Record<string,Speech>;id:string;name:string;roman:string;tagline:string;prompt:string;active:string;looks:Outfit[];notes:{id:string;text:string;time:number}[];theme?:ThemeValue;modelThemes?:Record<string,ThemeValue>}
export type Model={aliases?:string;id:string;name:string;version:2|3;entry:string;label:string;warnings:string[];generated:boolean;motions:number;expressions:number;textures:number;performance:boolean}
export type Desktop={toolbar:boolean;bilingual:boolean;japaneseOnly:boolean;portrait:boolean;eco:boolean;background:"daylight"|"evening"|"auto";size:number;sleep:number;follow:boolean;front:boolean;pass:boolean;panel:boolean;locked:boolean;auto:boolean;bubble:boolean;quiet:boolean}
export type AI={preset:'offline'|'doubao'|'deepseek'|'dashscope'|'openai'|'ollama'|'custom';thinking:'auto'|'off'|'on'|'low'|'medium'|'high'|'xhigh'|'max';protocol?:'deepseek'|'openai'|'dashscope';base:string;model:string;temperature:number;output:'auto'|'json_object'|'json_schema'|'prompt';vision:boolean;history:number}
export type AIScope='default'|'role'
export type AISettings={scope:AIScope;default:AI;role?:AI;shared:number;presets:Record<AIScope,Partial<Record<AI['preset'],AI>>>}
export type Message={id:number;time:number;owner:string;author:'assistant'|'user';text:string;ja?:string;excerpt:0|1;image:0|1;mode:'ai'|'offline';emotion?:Emotion}
export type Shot={id:string;name:string;image:string;cropped?:boolean}
export type Crop={x:number;y:number;right:number;bottom:number}
export type Speech={text:string;ja?:string}
export type Reaction=Speech&{key:string}
export type Reply=Speech&{owner:string;emotion:Emotion;gesture:Gesture}
export type Cursor={x:number;y:number;sx:number;sy:number;inset:number;drag:boolean}
export type Page='home'|'wardrobe'|'library'|'persona'|'connect'|'voice'|'settings'|'reader'|'theme'
export type ReaderPulse={
  step:''|'credentials'|'connecting'|'generating'|'checking'
  phase:'waiting'|'notYet'|'thinking'|'cancelled'|'unchanged'|'spoken'|'silent'|'local'|'aside'|'fallback'|'noTopic'|'error'
  eventAt:number;detail:'subtitle'|'video'|'article'|'comments'|'screen'|'visual'|'';failure:string;lastSeen:number
  lastRead:number;lastReply:string;hasImage:boolean
  lastWeb:null|{at:number;trigger:'auto'|'eye'|'ask';image:boolean;visualOnly?:boolean;why:''|'form'|'private'|'comments'|'off'|'extension'|'unavailable'|'manual'}
  started:number;latency:number;until:number;inspectUntil:number
  stats:{read:number;calls:number;spoken:number;errors:number;stale:number}
}
export type ScreenApp={id:string;name:string}
export type Reader={interest:{value:number;chance:number;running:boolean;source:string;previousChance:number|null;seconds:number};invited:boolean;enabled:boolean;ambient:boolean;minutes:number;spread:number;cloud:boolean;publicWeb:boolean;relaxed:boolean;locked:boolean;live:boolean;seen:boolean;failed:boolean;pulse:ReaderPulse
  screen:{enabled:boolean;available:boolean;phase:string;app:string;images:number;excluded:ScreenApp[]}}
export type State={templates:{key:string;name:string;tagline:string}[];suggestions:string[];lines:Record<string,Speech[]>;voice:import('./voice').Voice;interest?:number;current:string;greeting:Speech;characters:Profile[];desktop:Desktop;ai:AI;aiSettings:AISettings;platform:string;version:string;visible:boolean;paused:boolean;packaged:boolean;toolbarInset:number;
  theme:ThemeState;reader:Reader;hasKey:boolean;hasHeaders:boolean;models:Model[];cores:Record<2|3,string>;scanning:boolean;issues:string[];modelFolder:string;page?:Page;examples:{user:string;assistant:string}[]}
export type Scan={voice?:string;groups?:import('./catalog').Assignment[];preview?:import('./Transfer').TransferPreview;scan?:boolean;added:number;count:number;warnings:string[]}
type Packet<T>={ok:boolean;data:T;error?:string;code?:string}
declare global {
  interface Window {
    suzu:{
      call:<T=unknown>(action:string,body?:unknown)=>Promise<Packet<T>>
      signal:(action:string,body?:unknown)=>void
      subscribe:(listener:(kind:string,data:unknown)=>void)=>()=>void
      drop:(files:File[])=>Promise<Packet<Scan>>
    }
  }
}
export function clone<T>(thing:T):T{return JSON.parse(JSON.stringify(thing))}
export async function call<T=unknown>(name:string,body?:unknown):Promise<T>{
  const packet=await window.suzu.call<T>(name,body===undefined?undefined:clone(body))
  if(!packet.ok)throw Object.assign(Error(packet.error || help.RETRY),{code:packet.code})
  return packet.data
}
export const signal=window.suzu.signal
export const listen=window.suzu.subscribe
export const petMode=new URLSearchParams(location.search).get('view')==='pet'
export const state=shallowRef<State>(await call<State>('state'))
export const role=computed(()=>state.value.characters.find(r=>r.id===state.value.current)!)
export const equipped=computed(()=>role.value.looks.find(o=>o.id===role.value.active)!)
export const page=ref<Page>(state.value.page||'home')
export const modelOf=(look:Outfit)=>state.value.models.find(m=>m.id===look.modelId)
export const ready=(model?:Model)=>!!(model && state.value.cores[model.version])
export const activeModel=computed(()=>modelOf(equipped.value))
export const notice=ref('')
export const isError=ref(false)
export const scanBusy=ref(state.value.scanning)
const beforeChange=new Set<()=>boolean>()
export function guard(handler:()=>boolean){beforeChange.add(handler);return ()=>beforeChange.delete(handler)}
export function canChange(){return [...beforeChange].every(fn=>fn())}
let toastTimer:number
export const pendingKey=ref('')
export async function perform<T>(key:string,fn:()=>Promise<T>,ok?:string):Promise<T|undefined>{
  if(pendingKey.value)return
  pendingKey.value=key
  try{
    const value=await fn()
    if(ok && value!==false && value!==null)toast(ok)
    return value
  }catch(e){fail(e)}
  finally{pendingKey.value=''}
}
export function toast(message:string,error=false){
  clearTimeout(toastTimer)
  isError.value=error
  notice.value=message
  toastTimer=window.setTimeout(()=>notice.value='',error?6200:3000)
}
export function fail(e:unknown){toast(e instanceof Error?e.message:help.RETRY,true)}
export function navigate(target:Page){
  if(page.value===target)return
  if(!canChange())return
  page.value=target
  signal('page',target)
}
export async function mutate(action:string,body:object={}){
  state.value=await call<State>('save',{action,body:{...body,owner:role.value.id}})
}
export async function save(action:string,body:object={},msg=''){
  return perform(action,async()=>{await mutate(action,body);return true},msg)
}
export function modelUrl(model:Model){
  return new URL('/models/'+model.id+'/'+model.entry.split('/').map(encodeURIComponent).join('/'),location.href).href
}
export const showPicker=ref(false)
export const showNew=ref(false)
export const draft=shallowRef<Outfit|null>(null)
export const stageItem=computed(()=>draft.value || equipped.value)
export const inView=computed(()=>modelOf(stageItem.value))
export const pictures=reactive<Record<string,string>>({})
export const swap=(to:Outfit)=>{
  if(!canChange())return
  draft.value=null
  return save('look.select',{id:to.id})
}
export function cycle(offset:number){
  const options=role.value.looks.filter(o=>ready(modelOf(o)))
  if(!options.length)return
  const current=options.findIndex(o=>o.id===equipped.value.id)
  return swap(options[(Math.max(0,current)+offset+options.length)%options.length])
}
let previous=''
export function line(key:string):Speech{
  if(key==='greeting')return state.value.greeting
  const items=state.value.lines[key]
  if(!items?.length)return {text:''}
  const pool=items.length>1?items.filter(v=>v.text!==previous):items
  const picked=pool[Math.floor(Math.random()*pool.length)]||items[0]
  previous=picked.text
  return picked
}
export function performMotion(stage:{inspect:()=>{motions:string[]}; play:(name:string)=>void}){
  const moves=stage.inspect().motions.filter(s=>s.startsWith('Play · '))
  if(moves.length)stage.play(moves[Math.floor(Math.random()*moves.length)])
}
export const reaction=(key:string):[Emotion,Gesture,number]=>{
  const map:Record<string,[Emotion,Gesture,number]>={
    greeting:['curious','nod',1500],wake:['curious','wake',1700],drag:['surprised','drag',2400],drop:['neutral','drop',1300],
    pat:['happy','pat',1900],tap:['curious','tap',1900],change:['happy','change',1800],repeat:['annoyed','tap',1700],
    wave:['happy','wave',2200],sleep:['sleepy','sleep',3599000],idle:['neutral','idle',1300],late:['concerned','nod',1700]
  }
  return map[key]||['neutral','idle',1600]
}
listen((kind,value)=>{
  if(kind==='state'){
    const next=value as State
    if(next.current!==state.value.current)draft.value=null
    state.value=next
    scanBusy.value=next.scanning
  }
  if(kind==='scan')scanBusy.value=!!value
  if(kind==='theme')state.value={...state.value,theme:value as ThemeState}
  if(kind==='reader')state.value={...state.value,reader:value as Reader}
  if((kind==='readerError'||kind==='readerWarning')&&!petMode)toast(String(value),true)
  if(kind==='page' && value && typeof value==='string')navigate(value as Page)
})
