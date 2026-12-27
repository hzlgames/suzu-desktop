import {ref} from 'vue'
import {state,role,navigate,toast,help,type Scan} from './store'
import {openImport} from './Transfer'

export type Assignment={ids:string[];target:string;name:string;from?:string}
export const review=ref<Assignment[]>([])
export const sourceGroup=ref('')
export const showAdd=ref(false)
export const importing=ref(false)

export async function reviewImport(result:Scan|null){
  if(!result)return
  if(result.voice){showAdd.value=false;navigate('voice');toast('已导入语音包「'+result.voice+'」');return}
  if(result.preview){showAdd.value=false;await openImport(result.preview);return}
  if(result.scan){
    toast(result.warnings[0]|| (result.added?'已整理 '+result.added+' 个新模型':'模型库已是最新'),!!result.warnings.length)
    return
  }
  if(!result.groups?.length){toast(result.warnings[0]||help.NO_MODEL,true);return}
  showAdd.value=false
  const destination=state.value.characters.find(c=>c.id===sourceGroup.value)
  const first=state.value.characters.length===1 && role.value.welcome && role.value.looks.length===1
  importing.value=true
  review.value=result.groups.map(g=>({...g,target:g.target||(first?'new':destination?.id||role.value.id)}))
}
