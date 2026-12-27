<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue'
import {Archive,Info,Plus,X} from '@lucide/vue'
import {call,pendingKey,perform,state,toast} from './store'
import {fileSize,transferPreview as preview} from './Transfer'
import Toggle from './Toggle.vue'

const selected=ref<number[]>([])
const notes=ref(false)
const voices=ref(false)
const unassigned=ref(false)
const dialog=ref<HTMLElement>()
const busy=computed(()=>pendingKey.value==='transfer.import')
const all=computed(()=>preview.value?.roles.map((_,i)=>i)??[])
const roles=computed(()=>preview.value?.roles.filter((_,i)=>selected.value.includes(i))??[])
const count=computed(()=>roles.value.reduce((n,c)=>n+c.notes,0))
const packs=computed(()=>new Set(roles.value.map(c=>c.pack).filter(Boolean)))
const free=computed(()=>preview.value?.modelInfo.filter(m=>m.unassigned).length??0)
const labels=computed(()=>new Map(preview.value?.modelInfo.map(m=>[m.id,m.name])))
const models=computed(()=>{
  const ids=new Set(roles.value.flatMap(c=>c.modelIds))
  return preview.value?.modelInfo.filter(m=>ids.has(m.id)||(unassigned.value&&m.unassigned))??[]
})
const missing=computed(()=>[...new Set(models.value.map(m=>m.version))].filter(v=>!state.value.cores[v]))
const tooMany=computed(()=>!!preview.value&&roles.value.length>preview.value.freeRoles)
const empty=computed(()=>!roles.value.length&&!models.value.length)
let previous:HTMLElement|null=null
watch(preview,async value=>{
  if(!value){previous?.focus();return}
  previous=document.activeElement as HTMLElement|null
  selected.value=all.value.slice(0,value.freeRoles)
  notes.value=voices.value=unassigned.value=false
  await nextTick()
  dialog.value?.focus()
})
watch(selected,()=>{notes.value=voices.value=false})
function close(){
  if(!busy.value)preview.value=null
}
function keepFocus(event:KeyboardEvent){
  const items=dialog.value?.querySelectorAll<HTMLElement>('button:enabled,input:enabled,summary')
  if(!items?.length){event.preventDefault();return}
  const first=items[0],last=items[items.length-1]
  if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialog.value)){
    event.preventDefault()
    last.focus()
  }else if(!event.shiftKey&&document.activeElement===last){
    event.preventDefault()
    first.focus()
  }
}
async function confirmImport(){
  if(!preview.value||empty.value||tooMany.value||pendingKey.value)return
  const options={token:preview.value.token,roles:selected.value,notes:notes.value&&!!count.value,
    unassigned:unassigned.value,voices:voices.value&&!!packs.value.size}
  const result=await perform('transfer.import',()=>call<{roles:number;added:number;reused:number}>('transfer.import',options))
  close()
  if(!result)return
  const summary='新增 '+result.added+' 个模型'+(result.reused?'，复用 '+result.reused+' 个':'')
  toast(result.roles?'已添加 '+result.roles+' 个角色。'+summary+'。可在「切换角色」中查看。':summary+'。可在「模型库」中查看。')
}
</script>

<template>
  <Transition name="fade">
    <div v-if="preview" class="shade" @pointerdown.self="close" @keydown.esc.stop="close" @keydown.tab="keepFocus">
      <section ref="dialog" class="dialog package-dialog" role="dialog" aria-modal="true" aria-labelledby="package-title" tabindex="-1">
        <header class="dialog-head">
          <h2 id="package-title" class="section-title"><Archive/>导入角色包<small>{{fileSize(preview.bytes)}}</small></h2>
          <button class="icon" aria-label="关闭" :disabled="busy" @click="close"><X/></button>
        </header>
        <p class="muted">角色会作为新副本添加。同名自动改名，相同模型只存一份。</p>
        <div v-if="all.length>1" class="row spread">
          <b>已选 {{roles.length}} / {{all.length}} 个角色</b>
          <button class="btn plain sm" :disabled="busy" @click="selected=roles.length===all.length?[]:all">
            {{roles.length===all.length?'取消全选':'全选'}}
          </button>
        </div>
        <div class="scroller options" :key="preview.token">
          <article v-for="(item,i) in preview.roles" :key="i" class="candidate" :class="{selected:selected.includes(i)}">
            <div class="row">
              <label class="row grow">
                <input type="checkbox" v-model="selected" :value="i" :disabled="busy">
                <span class="grow">
                  <strong>{{item.as}} <span v-if="item.as!==item.name" class="pill">同名已改名</span></strong>
                  <small>{{item.looks}} 套造型 · {{item.modelIds.length}} 个模型{{item.pack?' · 附语音包':''}} · 当前 {{item.active}}</small>
                </span>
              </label>
              <button v-if="all.length>1" class="btn plain sm" :disabled="busy" @click="selected=[i]">只选这位</button>
            </div>
            <details>
              <summary>查看提示词{{item.modelIds.length?'、模型':''}}{{item.notes?'及 '+item.notes+' 条记忆':''}}</summary>
              <p>{{item.prompt}}</p>
              <p v-if="item.modelIds.length"><b>模型</b>　{{item.modelIds.map(id=>labels.get(id)).join('、')}}</p>
              <p v-for="(memo,n) in item.memories" :key="n"><b>记忆 {{n+1}}</b>　{{memo}}</p>
            </details>
          </article>
        </div>
        <div v-if="free||count||packs.size" class="row wrap spread extras">
          <div v-if="free" class="row">
            <Toggle label="导入未分配的模型" :disabled="busy" :checked="unassigned" @change="unassigned=$event"/>
            <span>导入 {{free}} 个未分配模型</span>
          </div>
          <div v-if="count" class="row">
            <Toggle label="导入手动记忆" :disabled="busy" :checked="notes" @change="notes=$event"/>
            <span>导入 {{count}} 条手动记忆</span>
          </div>
          <div v-if="packs.size" class="row">
            <Toggle label="导入语音包" :disabled="busy" :checked="voices" @change="voices=$event"/>
            <span>导入语音包（{{packs.size}} 个）</span>
          </div>
        </div>
        <p v-if="packs.size" class="field-note">语音包用于离线播放固定台词。不含密钥、服务配置和语音模型权重。</p>
        <p v-if="tooMany" class="hint warn"><Info/>本机还可添加 {{preview.freeRoles}} 个角色，请减少选择。</p>
        <p v-else-if="missing.length" class="hint warn"><Info/>可先导入。要显示桌宠，请到「模型库」安装 {{missing.map(v=>v===2?'Cubism 2.1':'Cubism 3 / 4 / 5').join(' 和 ')}} 运行库。</p>
        <p v-if="roles.length" class="field-note">请核对提示词和记忆。使用 AI 时，这些文字可能随请求发给所选服务。</p>
        <footer class="dialog-foot">
          <span class="grow field-note">{{roles.length}} 个角色 · {{models.length}} 个模型</span>
          <button class="btn" :disabled="busy" @click="close">取消</button>
          <button class="btn primary" :disabled="empty||tooMany||!!pendingKey" @click="confirmImport">
            <span v-if="busy" class="spinner"/><Plus v-else/>{{busy?'正在导入…':'确认导入'}}
          </button>
        </footer>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.package-dialog{width:min(510px,91vw);gap:10px;padding:20px 24px;font-size:13px;outline:none}
.package-dialog h2{font-size:18px}
.options{flex:0 1 auto;min-height:72px;padding-right:3px}
.candidate{border:1px solid var(--line);border-radius:14px;padding:12px 14px;overflow-wrap:anywhere}
.candidate+.candidate{margin-top:8px}
.candidate.selected{background:var(--light);border-color:var(--focus)}
label{cursor:pointer;align-items:baseline}
input{margin:0;width:15px;height:15px;accent-color:var(--accent);cursor:pointer;flex:none}
strong,small{display:block;line-height:1.65}
strong{font-size:14px;font-weight:660}
small,details{font-size:12px;color:var(--muted)}
details{padding:6px 0 0 25px}
summary{cursor:pointer;color:var(--deep)}
details p{line-height:1.75;white-space:pre-wrap;user-select:text;margin-top:8px;color:var(--ink-soft)}
.dialog-foot{flex-wrap:wrap}
.hint{padding:9px 12px}
@media(max-height:620px){.package-dialog{gap:8px;padding-block:15px;max-height:90vh}.candidate{padding-block:9px}}
</style>
