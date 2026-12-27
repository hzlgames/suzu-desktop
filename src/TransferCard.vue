<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {Archive,Download,Upload} from '@lucide/vue'
import {call,canChange,pendingKey,perform,role,scanBusy,state,toast} from './store'
import {fileSize,openImport} from './Transfer'
import Toggle from './Toggle.vue'

const props=defineProps<{changed:boolean}>()
const all=ref(false)
const notes=ref(false)
const voices=ref(false)
const unassigned=ref(false)
const exporting=computed(()=>pendingKey.value==='transfer.export')
const selected=computed(()=>all.value?state.value.characters:[role.value])
const looks=computed(()=>selected.value.flatMap(c=>c.looks).filter(o=>o.modelId!=='text'))
const bound=computed(()=>new Set(looks.value.map(o=>o.modelId)))
const free=computed(()=>all.value?state.value.models.filter(m=>!bound.value.has(m.id)).length:0)
const noteCount=computed(()=>selected.value.reduce((n,c)=>n+c.notes.length,0))
const packs=computed(()=>new Set(selected.value.map(c=>c.pack).filter(Boolean)))
const disabled=computed(()=>!!pendingKey.value||scanBusy.value)
watch([all,()=>role.value.id],()=>{notes.value=voices.value=unassigned.value=false})
watch(()=>[...packs.value].join(','),()=>{voices.value=false})

async function write(){
  if(props.changed){toast('请先保存角色资料，再导出角色包。');return}
  const options={owner:role.value.id,all:all.value,notes:notes.value&&!!noteCount.value,
    unassigned:unassigned.value&&!!free.value,voices:voices.value&&!!packs.value.size}
  const result=await perform('transfer.export',()=>call<{roles:number;models:number;bytes:number}|null>('transfer.export',options))
  notes.value=voices.value=false
  if(result)toast('已导出 '+result.roles+' 个角色、'+result.models+' 个模型 · '+fileSize(result.bytes))
}
</script>

<template>
  <section class="box stack package-card">
    <h2 class="section-title"><Archive/>角色包<small>ZIP</small></h2>
    <p class="field-note">把 ZIP 复制到另一台电脑，用 Suzu 导入，无需解压。包内含人格提示词、互动台词、造型、收藏、主题和绑定的模型文件。</p>
    <div class="segment" role="group" aria-label="导出范围">
      <button :class="{active:!all}" :aria-pressed="!all" :disabled="disabled" @click="all=false">当前角色</button>
      <button :class="{active:all}" :aria-pressed="all" :disabled="disabled" @click="all=true">全部角色</button>
    </div>
    <div class="num field-note">{{selected.length}} 个角色 · {{looks.length}} 套造型 · {{bound.size+(unassigned?free:0)}} 个模型</div>
    <div v-if="free" class="row spread option">
      <span>包含未分配的模型（{{free}} 个）</span>
      <Toggle label="包含未分配的模型" :disabled="disabled" :checked="unassigned" @change="unassigned=$event"/>
    </div>
    <div v-if="noteCount" class="row spread option">
      <span>包含手动记忆（{{noteCount}} 条）</span>
      <Toggle label="包含手动记忆" :disabled="disabled" :checked="notes" @change="notes=$event"/>
    </div>
    <div v-if="packs.size" class="row spread option">
      <span>包含语音包（{{packs.size}} 个）</span>
      <Toggle label="包含语音包" :disabled="disabled" :checked="voices" @change="voices=$event"/>
    </div>
    <p class="field-note">不含聊天记录、密钥、服务配置、语音模型权重和 Live2D Core。分享前请检查{{notes?'提示词和记忆':'提示词'}}中的个人信息，并确认模型{{voices?'和录音':''}}允许转发。</p>
    <div class="row wrap actions">
      <button class="btn primary" :disabled="disabled" @click="write">
        <span v-if="exporting" class="spinner"/><Download v-else/>{{exporting?'导出中…':'导出 ZIP'}}
      </button>
      <button class="btn" :disabled="disabled" @click="canChange()&&openImport()"><Upload/>导入 ZIP</button>
    </div>

  </section>
</template>

<style scoped>
.package-card{gap:10px}
.segment button,.actions .btn{flex:1;padding-inline:8px}
.option{font-size:13px}
.num{color:var(--deep)}
</style>
