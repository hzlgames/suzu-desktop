<script setup lang="ts">
import {ref,computed,watch,onBeforeUnmount} from 'vue'
import {ArrowRight,Cable,Check,CheckCircle2,Cloud,CloudOff,Cpu,Eye,EyeOff,LockKeyhole,Plug,Radio,Save,Settings2,ShieldCheck,Trash2} from '@lucide/vue'
import {state,t,call,perform,guard,clone,pendingKey,type State,type AI} from './store'
import Toggle from './Toggle.vue'
import copy from '../resources/extra.json'
import ark from '../resources/doubao.json'
const c=t.connect
const defaults={
  doubao:{label:'豆包 · 首选',icon:Cloud,base:ark.base,model:ark.model},
  dashscope:{label:'Qwen',icon:Cloud,base:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen3.7-plus'},
  deepseek:{label:'DeepSeek',icon:Cloud,base:'https://api.deepseek.com',model:'deepseek-flash'},
  openai:{label:'OpenAI',icon:Cloud,base:'https://api.openai.com/v1',model:'gpt-5.4-mini'},
  ollama:{label:c.local,icon:Cpu,base:'http://127.0.0.1:11434/v1',model:'qwen3.5:4b'},
  custom:{label:c.custom,icon:Plug,base:'https://',model:''},
  offline:{label:copy.offlineMode,icon:CloudOff,base:'',model:''}
}
const draft=ref<AI>(clone(state.value.ai))
const secret=ref('')
const headers=ref('')
const removeHeaders=ref(false)
const savedHeaders=ref(state.value.hasHeaders)
const custom=computed(()=>draft.value.preset==='custom')
const doubao=computed(()=>draft.value.preset==='doubao')
const headerChange=computed(()=>custom.value?(headers.value.trim() || (removeHeaders.value?'':undefined)):undefined)
const style=computed(()=>custom.value?draft.value.protocol:draft.value.preset)
const levels=computed(()=>style.value==='deepseek'?{low:'低',high:'高',max:'最高'}:
  style.value==='dashscope'?{on:'开启'}:doubao.value?{low:'低',medium:'中',high:'高'}:{low:'低',medium:'中',high:'高',xhigh:'极高'})
const stored=ref(state.value.hasKey)
const visible=ref(false)
const passed=ref(false)
const offline=computed(()=>draft.value.preset==='offline')
const changesSharing=computed(()=>{
  const {ai,reader}=state.value
  return (reader.cloud || reader.screen.enabled) &&
    (draft.value.preset!==ai.preset || draft.value.base!==ai.base || draft.value.model!==ai.model)
})
const hasAuth=computed(()=>secret.value.trim() || stored.value || (headerChange.value??savedHeaders.value))
const dirty=computed(()=>headerChange.value!==undefined||!!secret.value||JSON.stringify(draft.value)!==JSON.stringify(state.value.ai))
const canSave=computed(()=>!pendingKey.value && dirty.value && (offline.value||!!(draft.value.model.trim()&&draft.value.base.trim())))
const cache=new Map<AI['preset'],AI>()
const stop=guard(()=>!dirty.value||confirm(copy.leave))
onBeforeUnmount(()=>{headers.value=secret.value='';stop()})
function choose(preset:AI['preset']){
  if(preset===draft.value.preset)return
  cache.set(draft.value.preset,clone(draft.value))
  const def=defaults[preset]
  const thinking=preset==='deepseek'?'low':['dashscope','doubao'].includes(preset)?'off':'auto'
  const next:AI={...state.value.ai,preset,thinking}
  if(preset!=='offline')Object.assign(next,{base:def.base,model:def.model,json:true,vision:true})
  if(preset==='doubao')next.temperature=ark.temperature
  if(preset==='custom')next.protocol='openai'
  else delete next.protocol
  draft.value=clone(cache.get(preset) || next)
  secret.value='';visible.value=false
}
let keyTurn=0
watch(()=>[draft.value.base,draft.value.preset] as const,async([base,preset],old)=>{
  if(base===old[0] && preset===old[1])return
  const turn=++keyTurn
  secret.value=''
  headers.value=''
  removeHeaders.value=savedHeaders.value=stored.value=false
  const [exists,hasHeaders]=await Promise.all([call<boolean>('ai.hasKey',base),preset==='custom'?call<boolean>('ai.hasHeaders',base):false])
  if(turn===keyTurn){stored.value=exists;savedHeaders.value=hasHeaders}
},{flush:'sync'})
watch([draft,secret,headers,removeHeaders],()=>passed.value=false,{deep:true})
function test(){
  perform('test',async()=>{
    const before=JSON.stringify(draft.value),beforeKey=secret.value,beforeHeaders=headerChange.value
    const ok=await call<boolean>('ai.test',{ai:draft.value,key:secret.value,headers:beforeHeaders})
    if(before===JSON.stringify(draft.value) && beforeKey===secret.value && beforeHeaders===headerChange.value)passed.value=ok
  },c.passed)
}
async function apply(forget=false) {
  if(forget&&!confirm(copy.forgetHint))return
  await perform('save',async()=>{
    if(!forget && !offline.value && !hasAuth.value && !removeHeaders.value && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(draft.value.base)){
      throw Error(copy.badKey)
    }
    const result=await call<State>('ai.configure',{ai:draft.value,key:secret.value.trim(),headers:headerChange.value,forget})
    state.value=result
    draft.value=clone(result.ai)
    stored.value=result.hasKey
    headers.value=''
    removeHeaders.value=false
    savedHeaders.value=result.hasHeaders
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
      <button v-for="(item,key) in defaults" :key="key" class="provider" :data-provider="key" :aria-pressed="draft.preset===key" :class="{chosen:draft.preset===key}" @click="choose(key)">
        <component :is="item.icon"/><span>{{item.label}}</span><CheckCircle2 v-if="draft.preset===key" class="tick"/>
      </button>
    </div>
    <div v-if="changesSharing" class="hint warn"><ShieldCheck/>保存后会暂停向原模型分享网页和屏幕。要继续陪看，请到「自主陪伴」确认新模型的权限。</div>
    <div v-if="offline" class="offline-settings">
      <div class="box stack">
        <h2 class="section-title"><CloudOff/>{{c.offline}}</h2>
        <p class="muted">{{copy.modeNote}} {{t.looks.general.noHistory}}</p>
        <button class="btn soft" @click="choose('doubao')">接入豆包 Character <ArrowRight/></button>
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
          <h2 class="section-title"><Cable/>{{doubao?'豆包 Character · 火山方舟':draft.preset==='dashscope'?'Qwen · DashScope':c.provider}}</h2>
          <label class="field">{{c.base}}<input class="control" type="url" v-model="draft.base" :readonly="doubao" autocomplete="off" autocapitalize="off" maxlength="1024"></label>
          <label class="field">{{c.model}}<input class="control" data-ai="model" v-model="draft.model" autocomplete="off" maxlength="160"></label>
          <div class="field">
            <div class="row spread"><label for="key">{{c.key}}</label><span v-if="stored" class="pill good"><Check/>{{c.stored}}</span></div>
            <div class="key-control">
              <input id="key" class="control" :type="visible?'text':'password'" v-model="secret" maxlength="4096" autocomplete="new-password"
                :placeholder="stored?c.keyPlaceholder:doubao?'粘贴火山方舟北京地域的 API Key':draft.preset==='ollama'?t.common.optional:'sk-…'">
              <button class="icon" :title="visible?copy.hideKey:copy.showKey" @click="visible=!visible"><EyeOff v-if="visible"/><Eye v-else/></button>
            </div>
            <p class="field-note">{{doubao?'在方舟开通 Doubao-Seed-Character，授权密钥访问该模型。密钥仅在本机加密保存。':c.keyHint}}</p>
          </div>
          <div v-if="custom" class="field">
            <div class="row spread"><label for="headers">自定义请求头</label>
              <button v-if="savedHeaders" class="btn plain sm" @click="headers='';removeHeaders=!removeHeaders">{{removeHeaders?'撤销删除':'删除已存请求头'}}</button>
            </div>
            <textarea id="headers" class="control" v-model="headers" maxlength="16384" autocomplete="off" spellcheck="false"
              :placeholder="removeHeaders?'保存后删除':savedHeaders?'已加密保存，留空沿用，填写后整体替换':'X-API-Key: …\nX-Client: Suzu'" @input="removeHeaders=false"></textarea>
            <p class="field-note">每行一个名称和值，用英文冒号分隔。按地址加密保存，切换地址会清空未保存的内容。Authorization 会覆盖默认认证。使用请求头认证时可留空密钥。</p>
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
          <label v-if="custom" class="field">思考参数格式
            <select class="control" v-model="draft.protocol" data-ai="protocol" @change="draft.thinking=draft.protocol==='deepseek'?'low':'auto'">
              <option value="openai">OpenAI / reasoning_effort</option><option value="deepseek">DeepSeek / thinking</option><option value="dashscope">Qwen / enable_thinking</option>
            </select>
          </label>
          <label class="field">思考模式与强度
            <select class="control" v-model="draft.thinking" data-ai="thinking">
              <option value="auto">跟随模型默认</option><option value="off">关闭</option>
              <option v-for="(label,key) in levels" :key="key" :value="key">{{label}}</option>
            </select>
            <span class="field-note">{{doubao?'默认关闭深度思考，方便乐奈随口接话。开启后可能增加等待时间和费用。':style==='deepseek'?'默认开启低强度思考。强度越高，回复可能越慢、费用越高。':'可用档位取决于模型。选择跟随模型默认时不发送思考参数。'}}</span>
          </label>
          <label v-if="style==='deepseek'?draft.thinking==='off':draft.preset!=='openai' || !/^(gpt-[56]|o[1-9])/i.test(draft.model)"  class="field">
            <div class="row spread">{{c.temperature}}<span class="num">{{draft.temperature.toFixed(2)}}</span></div>
            <input type="range" v-model.number="draft.temperature" min="0" max="1.5" step=".05">
          </label>
          <label class="field"><div class="row spread">手动聊天{{c.history}}<span class="num">{{draft.history}}</span></div>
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
.providers{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:9px}
.provider{border:1px solid var(--line);border-radius:15px;display:flex;flex-direction:column;gap:12px;align-items:flex-start;padding:15px;position:relative;font-size:13px;font-weight:610;color:var(--ink-soft)}
.provider span{overflow-wrap:anywhere;text-align:left}.provider:hover{background:var(--light)}.provider.chosen{border-color:var(--focus);background:var(--mint);color:var(--deep)}.provider>svg{width:21px;height:21px}
.provider .tick{width:16px;height:16px;position:absolute;right:11px;top:12px;color:var(--accent)}
.key-control{position:relative}.key-control input{padding-right:45px}.key-control .icon{position:absolute;right:5px;top:50%;margin-top:-17px}
.offline-settings{display:grid;grid-template-columns:1fr 1fr;gap:17px}.offline-settings .btn{align-self:flex-start;margin-top:6px}
.stack .field{padding:6px 0;gap:14px}
.switch-row{padding:10px 0}
@media(max-width:1060px){.provider{font-size:12px;padding:12px 9px;gap:9px}.providers{gap:7px}}
</style>
