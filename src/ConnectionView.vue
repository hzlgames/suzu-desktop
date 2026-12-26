<script setup lang="ts">
import {ref,computed,watch,onBeforeUnmount} from 'vue'
import {ArrowRight,Cable,Check,CheckCircle2,Cloud,CloudOff,Cpu,Eye,EyeOff,LockKeyhole,Plug,Radio,Save,Settings2,ShieldCheck,Trash2} from '@lucide/vue'
import {state,t,call,perform,guard,clone,pendingKey,type State,type AI} from './store'
import Toggle from './Toggle.vue'
import copy from '../resources/extra.json'
const c=t.connect
const defaults={
  offline:{label:copy.offlineMode,icon:CloudOff,base:'',model:''},
  dashscope:{label:'Qwen · DashScope',icon:Cloud,base:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen3.7-plus'},
  openai:{label:'OpenAI',icon:Cloud,base:'https://api.openai.com/v1',model:'gpt-5.4-mini'},
  ollama:{label:c.local,icon:Cpu,base:'http://127.0.0.1:11434/v1',model:'qwen3.5:4b'},
  custom:{label:c.custom,icon:Plug,base:'https://',model:''}
}
const draft=ref<AI>(clone(state.value.ai))
const secret=ref('')
const stored=ref(state.value.hasKey)
const visible=ref(false)
const passed=ref(false)
const offline=computed(()=>draft.value.preset==='offline')
const dirty=computed(()=>!!secret.value||JSON.stringify(draft.value)!==JSON.stringify(state.value.ai))
const canSave=computed(()=>!pendingKey.value && dirty.value && (offline.value||!!(draft.value.model.trim()&&draft.value.base.trim())))
const cache=new Map<AI['preset'],AI>()
const stop=guard(()=>!dirty.value||confirm(copy.leave))
onBeforeUnmount(()=>{secret.value='';stop()})
function choose(preset:AI['preset']){
  if(preset===draft.value.preset)return
  cache.set(draft.value.preset,clone(draft.value))
  const def=defaults[preset]
  draft.value=clone(cache.get(preset) || (preset==='offline'?{...state.value.ai,preset}:{...state.value.ai,preset,base:def.base,model:def.model,json:true,vision:true}))
  secret.value='';visible.value=false
}
let keyTurn=0
watch(()=>draft.value.base,async(base,old)=>{
  if(base===old)return
  const turn=++keyTurn
  secret.value=''
  stored.value=false
  const exists=await call<boolean>('ai.hasKey',base)
  if(turn===keyTurn)stored.value=exists
})
watch([draft,secret],()=>passed.value=false,{deep:true})
function test(){
  perform('test',async()=>{
    const before=JSON.stringify(draft.value),beforeKey=secret.value
    const ok=await call<boolean>('ai.test',{ai:draft.value,key:secret.value})
    if(before===JSON.stringify(draft.value) && beforeKey===secret.value)passed.value=ok
  },c.passed)
}
async function apply(forget=false) {
  if(forget&&!confirm(copy.forgetHint))return
  await perform('save',async()=>{
    if(!forget && !offline.value && !secret.value.trim() && !stored.value && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(draft.value.base)){
      throw Error(copy.badKey)
    }
    const result=await call<State>('ai.configure',{ai:draft.value,key:secret.value.trim(),forget})
    state.value=result
    draft.value=clone(result.ai)
    stored.value=result.hasKey
    secret.value=''
    visible.value=false
  },forget?t.common.cleared:t.common.saved)
}
</script>
<template>
<section class="view settings-content" data-view="connect">
  <header class="view-header">
    <div><h1>{{c.title}}</h1><p>{{c.desc}}</p></div>
    <button class="btn primary" :disabled="!canSave" @click="apply()"><Save/>{{t.common.save}}</button>
  </header>
  <div class="scroller content config-column">
    <div class="providers">
      <button v-for="(item,key) in defaults" :key="key" class="provider" :data-provider="key" :class="{chosen:draft.preset===key}" @click="choose(key)">
        <component :is="item.icon"/><span>{{item.label}}</span><CheckCircle2 v-if="draft.preset===key" class="tick"/>
      </button>
    </div>
    <div v-if="offline" class="offline-settings">
      <div class="box stack">
        <h2 class="section-title"><CloudOff/>{{c.offline}}</h2>
        <p class="muted">{{copy.modeNote}} {{t.looks.general.noHistory}}</p>
        <button class="btn soft" @click="choose('dashscope')">Qwen · DashScope <ArrowRight/></button>
      </div>
      <div class="box stack">
        <h2 class="section-title"><ShieldCheck/>{{t.extra.state}}</h2>
        <p class="muted">{{c.privacy}}</p>
        <p class="field-note">{{c.keyHint}}</p>
      </div>
    </div>
    <template v-else>
      <div class="settings-grid">
        <div class="box config-column">
          <h2 class="section-title"><Cable/>{{c.provider}}</h2>
          <label class="field">{{c.base}}<input class="control" type="url" v-model="draft.base" autocomplete="off" autocapitalize="off" maxlength="1024"></label>
          <label class="field">{{c.model}}<input class="control" data-ai="model" v-model="draft.model" autocomplete="off" maxlength="160"></label>
          <div class="field">
            <div class="row spread"><label for="key">{{c.key}}</label><span v-if="stored" class="pill good"><Check/>{{c.stored}}</span></div>
            <div class="key-control">
              <input id="key" class="control" :type="visible?'text':'password'" v-model="secret" maxlength="4096" autocomplete="new-password"
                :placeholder="stored?c.keyPlaceholder:draft.preset==='ollama'?t.common.optional:'sk-…'">
              <button class="icon" :title="visible?copy.hideKey:copy.showKey" @click="visible=!visible"><EyeOff v-if="visible"/><Eye v-else/></button>
            </div>
            <p class="field-note">{{c.keyHint}}</p>
          </div>
          <div class="row spread wrap">
            <button class="btn" :class="{soft:passed}" :disabled="!!pendingKey" @click="test">
              <i v-if="pendingKey==='test'" class="spinner"></i><Check v-else-if="passed"/><Radio v-else/>{{passed?c.passed:c.test}}
            </button>
            <button class="btn plain sm" v-if="stored" :disabled="dirty" @click="apply(true)"><Trash2/>{{c.forget}}</button>
          </div>
          <p class="field-note">{{t.extra.testHint}} {{c.testHint}}</p>
        </div>
        <div class="box stack">
          <h2 class="section-title"><Settings2/>{{t.extra.options}}</h2>
          <div class="switch-row">
            <div><h4>{{c.vision}}</h4><p class="field-note">{{c.modelTip}}</p></div>
            <Toggle :label="c.vision" :checked="draft.vision" @change="draft.vision=$event"/>
          </div>
          <div class="switch-row"><h4>{{c.json}}</h4><Toggle :label="c.json" :checked="draft.json" @change="draft.json=$event"/></div>
          <label v-if="draft.preset!=='openai' || !/^(gpt-[56]|o[1-9])/i.test(draft.model)" class="field">
            <div class="row spread">{{c.temperature}}<span class="num">{{draft.temperature.toFixed(2)}}</span></div>
            <input type="range" v-model.number="draft.temperature" min="0" max="1.5" step=".05">
          </label>
          <label class="field"><div class="row spread">{{c.history}}<span class="num">{{draft.history}}</span></div>
            <input type="range" v-model.number="draft.history" min="0" max="40" step="2"></label>
          <p class="field-note">{{t.looks.general.noHistory}}</p>
        </div>
      </div>
      <div class="hint"><LockKeyhole/>{{c.privacy}}</div>
    </template>
  </div>
</section>
</template>
<style scoped>
.providers{display:grid;grid-template-columns:repeat(5,1fr);gap:11px}
.provider{border:1px solid var(--line);border-radius:15px;display:flex;flex-direction:column;gap:12px;align-items:flex-start;padding:15px;position:relative;font-size:13px;font-weight:610;color:var(--ink-soft)}
.provider:hover{background:var(--light)}.provider.chosen{border-color:var(--focus);background:var(--mint);color:var(--deep)}.provider>svg{width:21px;height:21px}
.provider .tick{width:16px;height:16px;position:absolute;right:11px;top:12px;color:var(--accent)}
.key-control{position:relative}.key-control input{padding-right:45px}.key-control .icon{position:absolute;right:5px;top:50%;margin-top:-17px}
.offline-settings{display:grid;grid-template-columns:1fr 1fr;gap:17px}.offline-settings .btn{align-self:flex-start;margin-top:6px}
.stack .field{padding:6px 0;gap:14px}
.switch-row{padding:10px 0}
@media(max-width:990px){.provider{font-size:12px;padding:12px}.providers{gap:7px}}
</style>
