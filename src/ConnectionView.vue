<script setup lang="ts">
import {ref,computed,watch,onBeforeUnmount} from 'vue'
import {Cable,Check,CheckCircle2,Cloud,CloudOff,Cpu,Eye,EyeOff,LockKeyhole,Plug,Radio,Save,Settings2,ShieldCheck,Trash2} from '@lucide/vue'
import {state,role,t,call,perform,guard,clone,pendingKey,type State,type AI,type AIScope} from './store'
import Toggle from './Toggle.vue'
import copy from '../resources/extra.json'
import formats from '../resources/formats.json'
import ark from '../resources/doubao.json'
const c=t.connect
const defaults={
  offline:{label:copy.offlineMode,icon:CloudOff,base:''},
  deepseek:{label:'DeepSeek',icon:Cloud,base:'https://api.deepseek.com'},
  doubao:{label:'豆包',icon:Cloud,base:ark.base},
  openai:{label:'OpenAI',icon:Cloud,base:'https://api.openai.com/v1'},
  dashscope:{label:'Qwen',icon:Cloud,base:'https://dashscope.aliyuncs.com/compatible-mode/v1'},
  ollama:{label:c.local,icon:Cpu,base:'http://127.0.0.1:11434/v1'},
  custom:{label:c.custom,icon:Plug,base:'https://'}
}
const owner=state.value.current
const settings=computed(()=>state.value.aiSettings)
const scope=ref<AIScope>(settings.value.scope)
const individual=computed(()=>scope.value==='role')
const affected=computed(()=>settings.value.shared+Number(settings.value.scope==='role'))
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
    (scope.value!==settings.value.scope || draft.value.preset!==ai.preset || draft.value.base!==ai.base || draft.value.model!==ai.model)
})
const hasAuth=computed(()=>secret.value.trim() || stored.value || (headerChange.value??savedHeaders.value))
const changed=computed(()=>headerChange.value!==undefined||!!secret.value||JSON.stringify(draft.value)!==JSON.stringify(settings.value[scope.value]))
const dirty=computed(()=>changed.value || scope.value!==settings.value.scope)
const inherit=computed(()=>!individual.value && !changed.value && settings.value.scope==='role')
const ready=computed(()=>!!(draft.value.model.trim()&&draft.value.base.trim()))
const canSave=computed(()=>!pendingKey.value && dirty.value && (offline.value||ready.value))
const output=computed(()=>draft.value.output==='auto'?
  formats[draft.value.preset][draft.value.thinking==='off'?'normal':'thinking']:draft.value.output)

const cache=new Map<string,AI>()
const selected=new Map<AIScope,AI>()
const stop=guard(()=>!dirty.value||confirm(copy.leave))
onBeforeUnmount(()=>{headers.value=secret.value='';stop()})
function chooseScope(target:AIScope){
  if(target===scope.value)return
  selected.set(scope.value,clone(draft.value))
  scope.value=target
  draft.value=clone(selected.get(target) || settings.value[target] || {...settings.value.default,model:''})
}
function choose(preset:AI['preset']){
  if(preset===draft.value.preset)return
  const group=scope.value
  cache.set(group+draft.value.preset,clone(draft.value))
  const def=defaults[preset]
  const thinking=preset==='deepseek'?'low':['dashscope','doubao'].includes(preset)?'off':'auto'
  const next:AI={preset,thinking,base:def.base,model:'',output:'auto',vision:true,
    temperature:preset==='doubao'?ark.temperature:.75,history:12}
  if(preset==='custom')next.protocol='openai'
  else delete next.protocol
  draft.value=clone(cache.get(group+preset) || settings.value.presets[group][preset] || next)
  secret.value='';visible.value=false
}
let keyTurn=0
watch(()=>[draft.value.base,draft.value.preset,scope.value] as const,async([base,preset,group],old)=>{
  if(base===old[0] && preset===old[1] && group===old[2])return
  const turn=++keyTurn
  secret.value=''
  headers.value=''
  visible.value=removeHeaders.value=savedHeaders.value=stored.value=false
  const query={base,owner,scope:group}
  const [exists,hasHeaders]=await Promise.all([call<boolean>('ai.hasKey',query),preset==='custom'?call<boolean>('ai.hasHeaders',query):false])
  if(turn===keyTurn){stored.value=exists;savedHeaders.value=hasHeaders}
})
watch([scope,draft,secret,headers,removeHeaders],()=>passed.value=false,{deep:true})
function test(){
  perform('test',async()=>{
    const before=JSON.stringify(draft.value),beforeKey=secret.value,beforeHeaders=headerChange.value,group=scope.value
    const ok=await call<boolean>('ai.test',{ai:draft.value,key:secret.value,headers:beforeHeaders,owner,scope:group})
    if(group!==scope.value || before!==JSON.stringify(draft.value) || beforeKey!==secret.value || beforeHeaders!==headerChange.value)return false
    passed.value=ok
    return ok
  },c.passed)
}
async function apply(forget=false) {
  if(forget&&!confirm(copy.forgetHint))return
  await perform('save',async()=>{
    if(!inherit.value && !forget && !offline.value && !hasAuth.value && !removeHeaders.value && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(draft.value.base)){
      throw Error(copy.badKey)
    }
    const result=await call<State>('ai.configure',{ai:draft.value,key:secret.value.trim(),headers:headerChange.value,forget,owner,scope:scope.value,inherit:inherit.value})
    if(state.value.current!==owner)return false
    cache.clear()
    selected.clear()
    state.value=result
    scope.value=result.aiSettings.scope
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
    <div class="grow"><h1>{{c.title}}</h1><p class="ellipsis">{{role.name}} · 正在使用{{settings.scope==='role'?'独立配置':'共用默认'}} · {{state.ai.preset==='offline'?copy.offlineMode:state.ai.model}}</p></div>
    <button class="btn primary" :disabled="!canSave" @click="apply()"><Save/>{{inherit?'恢复共用默认':individual?'仅保存到该角色':'保存共用默认'}}</button>
  </header>
  <div class="scroller content config-column">
    <div class="scope row wrap">
      <div class="segment">
        <button v-for="group in (['default','role'] as const)" :key="group" :data-ai-scope="group" :class="{active:scope===group}"
          :aria-pressed="scope===group" :disabled="!!pendingKey" @click="chooseScope(group)">{{group==='role'?'仅当前角色':'共用默认'}}</button>
      </div>
      <p class="field-note grow" v-if="individual">模型、密钥和请求头只供 {{role.name}} 使用。首次连接需单独填写密钥。</p>
      <p class="field-note grow" v-else-if="inherit">保存后跟随共用默认。该角色的独立配置会保留，可随时切回。</p>
      <p class="field-note grow" v-else>此处的修改会用于 {{affected}} 个角色和新建角色。想单独设置，请选「仅当前角色」。</p>
    </div>
    <div class="providers">
      <button v-for="(item,key) in defaults" :key="key" class="provider" :disabled="!!pendingKey" :data-provider="key" :aria-pressed="draft.preset===key" :class="{chosen:draft.preset===key}" @click="choose(key)">
        <component :is="item.icon"/><span>{{item.label}}</span><CheckCircle2 v-if="draft.preset===key" class="tick"/>
      </button>
    </div>
    <div v-if="changesSharing" class="hint warn"><ShieldCheck/>保存后会暂停向原模型分享网页和屏幕。要继续陪看，请到「自主陪伴」确认新模型的权限。</div>
    <div v-if="offline" class="offline-settings">
      <div class="box stack">
        <h2 class="section-title"><CloudOff/>{{c.offline}}</h2>
        <p class="muted">{{copy.modeNote}} {{t.looks.general.noHistory}}</p>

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
          <h2 class="section-title"><Cable/>{{doubao?'豆包 · 火山方舟':draft.preset==='dashscope'?'Qwen · DashScope':defaults[draft.preset].label}}</h2>
          <label class="field">{{c.base}}<input class="control" type="url" v-model="draft.base" :readonly="doubao" autocomplete="off" autocapitalize="off" maxlength="1024"></label>
          <label class="field">{{c.model}}<input class="control" data-ai="model" v-model="draft.model" :placeholder="doubao?'输入模型 ID 或接入点 ID':'输入服务商提供的模型名'" autocomplete="off" maxlength="160"></label>
          <div class="field">
            <div class="row spread"><label for="key">{{c.key}}</label><span v-if="stored" class="pill good"><Check/>{{c.stored}}</span></div>
            <div class="key-control">
              <input id="key" class="control" :type="visible?'text':'password'" v-model="secret" maxlength="4096" autocomplete="new-password"
                :placeholder="stored?c.keyPlaceholder:doubao?'粘贴火山方舟北京地域的 API Key':draft.preset==='ollama'?t.common.optional:'sk-…'">
              <button class="icon" :title="visible?copy.hideKey:copy.showKey" @click="visible=!visible"><EyeOff v-if="visible"/><Eye v-else/></button>
            </div>
            <p class="field-note">{{doubao?'请确认密钥可以访问填入的模型或推理接入点。密钥仅在本机加密保存。':c.keyHint}}</p>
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
            <button class="btn" :class="{soft:passed}" :disabled="!!pendingKey||!ready" @click="test">
              <i v-if="pendingKey==='test'" class="spinner"></i><Check v-else-if="passed"/><Radio v-else/>{{passed?c.passed:c.test}}
            </button>
            <button class="btn plain sm" v-if="stored" :disabled="dirty" @click="apply(true)"><Trash2/>{{c.forget}}</button>
          </div>
          <p class="field-note">{{t.extra.testHint}} {{c.testHint}}</p>
        </div>
        <div class="config-column">
          <div class="box stack guide">
            <h2 class="section-title"><CheckCircle2/>连接步骤</h2>
            <p v-if="custom">填写服务商提供的兼容地址和模型名。使用 API 密钥或自定义请求头认证。</p>
            <p v-else-if="draft.preset==='ollama'">启动本机 Ollama，填入已安装的模型名。本机服务通常无需密钥。</p>
            <p v-else>填写账户已开通的模型名，粘贴服务商的 API 密钥。</p>
            <p>点击「测试连接」，成功后保存。可随时切回离线短句。</p>
            <p class="field-note">每个服务商保留上次保存的设置。切换范围、服务商或地址会清空未保存的密钥与请求头。</p>
          </div>
          <details class="box" :open="custom||style==='deepseek'">
          <summary><span class="section-title"><Settings2/>高级设置</span></summary>
          <div class="stack controls">
          <div class="switch-row">
            <div><h4>{{c.vision}}</h4><p class="field-note">{{c.modelTip}}</p></div>
            <Toggle :label="c.vision" :checked="draft.vision" @change="draft.vision=$event"/>
          </div>
          <label class="field">{{c.json}}
            <select class="control" v-model="draft.output" data-ai="output">
              <option value="auto">自动适配</option>
              <option value="json_object">JSON 对象</option>
              <option value="json_schema" :disabled="!formats[draft.preset].schema">严格字段 · JSON Schema</option>
              <option value="prompt">仅提示词</option>
            </select>
            <span class="field-note">{{output==='prompt'?'仅用提示词要求 JSON，不发送格式参数。':'测试、聊天和陪看均发送 '+output+'。模型不支持时可选「仅提示词」。'}}</span>
            <span class="field-note" v-if="style==='dashscope'&&draft.thinking!=='off'">部分千问模型仅在关闭思考后支持格式参数。</span>
            <span class="field-note" v-else-if="draft.preset==='deepseek'">DeepSeek 官方聊天接口支持 JSON 对象。</span>
          </label>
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
            <span class="field-note">{{doubao?'默认关闭深度思考，方便角色及时接话。开启后可能增加等待时间和费用。':style==='deepseek'?'默认开启低强度思考。强度越高，回复可能越慢、费用越高。':'可用档位取决于模型。选择跟随模型默认时不发送思考参数。'}}</span>
          </label>
          <label v-if="style==='deepseek'?draft.thinking==='off':draft.preset!=='openai' || !/^(gpt-[56]|o[1-9])/i.test(draft.model)"  class="field">
            <div class="row spread">{{c.temperature}}<span class="num">{{draft.temperature.toFixed(2)}}</span></div>
            <input type="range" v-model.number="draft.temperature" min="0" max="1.5" step=".05">
          </label>
          <label class="field"><div class="row spread">手动聊天{{c.history}}<span class="num">{{draft.history}}</span></div>
            <input type="range" v-model.number="draft.history" min="0" max="40" step="2"></label>
          <p class="field-note">{{t.looks.general.noHistory}}</p>
          </div>
          </details>
        </div>
      </div>
      <div class="hint"><LockKeyhole/>{{c.privacy}}</div>
    </template>
  </div>
</section>
</template>
<style scoped>
.scope{gap:14px}.scope .grow{min-width:245px;overflow-wrap:anywhere}
.guide p{font-size:13px;line-height:1.7}.guide .field-note{font-size:12px}
summary{cursor:pointer;color:var(--accent)}summary .section-title{display:inline-flex;vertical-align:middle}
.controls{margin-top:12px}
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
