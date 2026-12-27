import {shallowRef} from 'vue'
import {call,perform} from './store'

export type TransferPreview={
  token:string
  current:number
  bytes:number
  models:number
  freeRoles:number
  modelInfo:{id:string;name:string;version:2|3;unassigned:boolean}[]
  roles:{name:string;as:string;looks:number;active:string;notes:number;memories:string[];prompt:string;modelIds:string[];pack:string}[]
}
export const transferPreview=shallowRef<TransferPreview|null>(null)

export async function openImport(preview?:TransferPreview){
  const result=preview??await perform('transfer.preview',()=>call<TransferPreview|null>('transfer.preview'))
  if(!result)return false
  transferPreview.value=result
  return true
}
export function fileSize(bytes:number){
  return bytes<1048576?Math.ceil(bytes/1024)+' KB':(bytes/1048576).toFixed(1)+' MB'
}
