<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {AudioLines,CheckCircle2,Disc3,Headphones,LoaderCircle,LockKeyhole,Pause,Play,Plug,Radio,Save,ShieldCheck,SlidersHorizontal,Trash2} from '@lucide/vue'
import {call,clone,guard,listen,role,signal,state,toast,type State} from './store'
import {createPlayer,type Clip,type Voice} from './voice'
import defaults from '../resources/voice.json'
import Toggle from './Toggle.vue'
import SubtitleSelect from './SubtitleSelect.vue'

const draft=ref<Voice>(clone(state.value.voice))
const key=ref(''),headers=ref(''),forget=ref(false)
const test=ref(''),error=ref(''),busy=ref(''),playing=ref(false)
const player=createPlayer()
const modes=[
  {id:'hybrid',name:'优先语音包',description:'固定台词直接播放，其他台词实时合成。'},
  {id:'pack',name:'仅语音包',description:'完全离线。没有对应音频时只显示文字。'},
  {id:'live',name:'全部实时',description:'每句都使用所选服务，适合更换音色后使用。'}
] as const
const channels=[
  {id:'interaction',label:'日常互动',note:'问候、摸头、点击和换装'},
  {id:'reply',label:'聊天回复',note:'离线对话和 AI 回复'},
  {id:'companion',label:'自主陪伴',note:'闲聊、陪看和主动搭话'},
  {id:'lips',label:'口型同步',note:'根据音量驱动支持口型的模型'}
] as const
const custom=computed(()=>draft.value.provider!=='suzu')
const local=computed(()=>{
  try{return ['127.0.0.1','localhost','[::1]'].includes(new URL(draft.value.endpoint).hostname)}
  catch{return false}
})
const pack=computed(()=>draft.value.language==='ja' && draft.value.count>0)
const stored=ref(draft.value.hasKey)
const dirty=computed(()=>forget.value || !!key.value || !!headers.value || JSON.stringify(draft.value)!==JSON.stringify(state.value.voice))
const ready=computed(()=>draft.value.mode==='pack' || !!draft.value.endpoint.trim() && (local.value || draft.value.remote))
const stopGuard=guard(()=>!dirty.value || confirm('离开后会丢弃未保存的语音设置，仍要离开吗？'))
const templates={
  suzu:defaults,
  gpt:{...defaults,endpoint:'http://127.0.0.1:9880/tts',body:JSON.stringify({
    text:'{{text}}',text_lang:'{{language}}',ref_audio_path:'',prompt_text:'',prompt_lang:'ja',media_type:'wav',speed_factor:'{{speed}}',streaming_mode:false
  },null,2)},
  custom:{...defaults,endpoint:'https://'}
}
const drafts=new Map<string,Voice>()
const stamp=(v:Voice)=>[v.provider,v.endpoint].join('|')
function choose(ev:Event){
  const provider=(ev.target as HTMLSelectElement).value as Voice['provider']
  const v=draft.value
  drafts.set(v.provider,clone(v))
  const {endpoint,body,method,response,model,voice,character}=drafts.get(provider)||{...v,...templates[provider],method:'POST' as const}
  Object.assign(v,{provider,endpoint,body,method,response,model,voice,character})
  if(provider==='suzu')v.language='ja'
}
let epoch=0
function stop(){
  if(busy.value==='save')return
  epoch++
  if(busy.value)signal('voice.cancel')
  busy.value=''
  player.stop()
  playing.value=false
}
watch(()=>stamp(draft.value),async id=>{
  if(busy.value==='save')return
  key.value=headers.value=''
  forget.value=draft.value.remote=stored.value=false
  const {provider,endpoint}=draft.value
  const known=await call<boolean>('voice.hasKey',{provider,endpoint})
  if(stamp(draft.value)===id)stored.value=known
},{flush:'sync'})
watch([draft,key,headers,forget],()=>{
  if(busy.value!=='save')stop()
  error.value=test.value=''
},{deep:true})
function payload(packOnly=false){
  // An unfinished custom endpoint must not prevent local audition or saving
  // offline playback. Leave its previously saved credentials untouched.
  if(packOnly || draft.value.mode==='pack'){
    const {enabled,volume,speed,interaction,reply,companion,lips}=draft.value
    return {owner:role.value.id,config:{...state.value.voice,enabled,volume,speed,interaction,reply,companion,lips,mode:'pack',language:'ja'}}
  }
  const credentials=key.value.trim() || headers.value.trim()?{key:key.value.trim(),headers:headers.value.trim()}:{}
  return {owner:role.value.id,config:draft.value,...credentials,forget:forget.value}
}
async function apply(){
  if(busy.value)return
  busy.value='save'
  error.value=''
  try{
    const result=await call<State>('voice.configure',payload())
    state.value=result
    draft.value=clone(result.voice)
    stored.value=result.voice.hasKey
    key.value=headers.value=''
    forget.value=false
    toast('已保存 '+role.value.name+' 的语音设置')
  }catch(e){error.value=(e as Error).message}
  finally{busy.value=''}
}
async function preview(kind:'pack'|'sample'|'test'){
  if(busy.value){stop();return}
  const turn=++epoch
  const start=performance.now()
  busy.value=kind
  error.value=test.value=''
  try{
    const clip=await call<Clip>('voice.preview',{...payload(kind==='pack'),pack:kind==='pack',test:kind==='test'})
    if(turn!==epoch)return
    const elapsed=Math.round(performance.now()-start)
    if(kind==='test'){
      const context=new AudioContext()
      try{
        const audio=await context.decodeAudioData(new Uint8Array(clip.bytes).buffer)
        if(turn===epoch)test.value='合成成功 · '+elapsed+' ms · '+audio.duration.toFixed(1)+' 秒'
      }catch{throw Error('合成结果无法解码，请检查返回格式。')}
      finally{void context.close()}
    }else{
      playing.value=true
      await player.play(async()=>clip,draft.value.volume)
    }
  }catch(e){if(turn===epoch)error.value=(e as Error).message}
  finally{if(turn===epoch){busy.value='';playing.value=false}}
}
const remove=listen(kind=>{if(kind==='hidden'||(kind==='voice.stop' && busy.value!=='test'))stop()})
onBeforeUnmount(()=>{stop();remove();player.dispose();stopGuard();key.value=headers.value=''})
</script>
<template>
<section class="view settings-content voice-view" data-view="voice">
  <header class="view-header">
    <div><h1>角色语音</h1><p>{{role.name}} · 语音服务与聊天模型独立配置</p></div>
    <button class="btn primary" data-save-voice :disabled="!!busy || !dirty || (!ready && draft.enabled)" @click="apply"><Save/>保存设置</button>
  </header>
  <div v-if="error" role="alert" class="problem">{{error}}</div>
  <div class="scroller content">
    <div class="settings-grid">
      <div class="config-column">
        <section class="box stack intro">
          <div class="row spread">
            <div class="row grow"><span class="wave"><AudioLines :size="25"/></span>
              <div class="grow"><h2 class="section-title ellipsis">启用语音</h2>
                <p class="field-note">{{draft.count?'乐奈 · 淡然 · '+draft.count+' 句日语':'当前角色未安装语音包'}}</p>
              </div>
            </div>
            <Toggle label="启用语音" :checked="draft.enabled" @change="draft.enabled=$event"/>
          </div>
          <div class="segment">
            <button v-for="m in modes" :key="m.id" :data-mode="m.id" :class="{active:draft.mode===m.id}" :aria-pressed="draft.mode===m.id"
              :disabled="m.id==='pack' && !pack" @click="draft.mode=m.id">{{m.name}}</button>
          </div>
          <div class="field-note">{{!pack && draft.mode==='hybrid'?'没有可用语音包，使用实时合成。':modes.find(m=>m.id===draft.mode)?.description}}</div>
          <button v-if="pack && draft.mode!=='live'" data-audition="pack" class="btn soft" :disabled="!!busy && busy!=='pack'" @click="preview('pack')">
            <Pause v-if="busy==='pack'"/><Disc3 v-else/>{{busy==='pack'?'停止试听':'试听语音包'}}
          </button>
        </section>
        <section class="box">
          <h2 class="section-title"><SlidersHorizontal/>播放</h2>
          <label class="range-field" v-for="k in (['volume','speed'] as const)" :key="k">
            <div class="row spread"><h4>{{k==='volume'?'音量':'语速'}}</h4>
              <span class="pill num">{{k==='volume'?draft.volume+'%':draft.speed.toFixed(2)+'×'}}</span></div>
            <input type="range" :aria-label="k==='volume'?'音量':'语速'" :min="k==='volume'?0:0.75" :max="k==='volume'?100:1.35" :step="k==='volume'?1:0.05" v-model.number="draft[k]">
          </label>
          <SubtitleSelect/>
          <div class="switch-row" v-for="item in channels" :key="item.id">
            <div><h4>{{item.label}}</h4><p class="field-note">{{item.note}}</p></div>
            <Toggle :label="item.label" :checked="draft[item.id]" @change="draft[item.id]=$event"/>
          </div>
        </section>
      </div>
      <div class="config-column">
        <section v-if="draft.mode==='pack'" class="box stack">
          <h2 class="section-title"><Headphones/>离线播放</h2>
          <p class="muted">固定语音保存在这台设备上。即使语音服务没有启动，也可以听到预先合成的日语台词。</p>
          <button class="btn" @click="draft.mode='hybrid'"><Radio/>接入实时语音</button>
        </section>
        <section v-else class="box stack service">
          <div class="row spread">
            <h2 class="section-title"><Radio/>实时合成</h2>
            <span class="pill" :class="{good:local}">{{local?'本机':'远程'}}</span>
          </div>
          <label class="field">服务类型
            <select class="control" aria-label="服务类型" :value="draft.provider" @change="choose">
              <option value="suzu">Suzu 语音服务</option><option value="gpt">GPT-SoVITS 原生 API v2</option><option value="custom">自定义 HTTP 服务</option>
            </select>
          </label>
          <div class="two">
            <label class="field">配音语言
              <select class="control" aria-label="配音语言" v-model="draft.language">
                <option value="ja">日语</option><option value="zh" :disabled="!custom">中文</option>
              </select>
            </label>
            <label class="field">语气
              <select class="control" aria-label="语气" v-model="draft.style">
                <option value="deadpan">淡然</option><option value="neutral">自然</option><option value="soft">轻柔</option>
              </select>
            </label>
          </div>
          <p v-if="draft.mode==='hybrid' && pack" class="field-note">语气只影响实时合成，语音包保持淡然。</p>
          <label class="field">接口地址
            <input class="control" aria-label="语音接口地址" type="url" v-model.trim="draft.endpoint" placeholder="https://" maxlength="1024" spellcheck="false">
          </label>
          <label v-if="!local" class="consent"><input type="checkbox" v-model="draft.remote">允许将待朗读的角色台词发往此服务，可能涉及私人对话和费用。仅支持 HTTPS。</label>
          <label class="field"><span class="row"><LockKeyhole :size="14"/>API Key <span v-if="stored" class="pill good">已保存凭据</span></span>
            <input class="control" aria-label="语音密钥" type="password" autocomplete="off" v-model="key" :disabled="forget" :placeholder="stored?'留空沿用已保存的凭据':'本机默认留空'" maxlength="4096">
          </label>
          <label v-if="stored" class="row field-note"><input type="checkbox" v-model="forget"><Trash2 :size="13"/>保存时清除此地址的密钥和请求头</label>
          <details :open="custom">
            <summary>接口参数</summary>
            <div class="stack params">
              <div class="two">
                <label class="field">角色 ID<input class="control" maxlength="96" v-model.trim="draft.character"></label>
                <label class="field">超时（秒）<input class="control" type="number" min="3" max="60" v-model.number="draft.timeout"></label>
              </div>
              <template v-if="custom">
                <div class="two">
                  <label class="field">模型<input class="control" maxlength="160" v-model.trim="draft.model"></label>
                  <label class="field">音色 ID<input class="control" maxlength="160" v-model.trim="draft.voice"></label>
                </div>
                <label class="field">请求方式<select class="control" v-model="draft.method">
                  <option value="POST">POST · JSON</option><option value="GET">GET · 查询参数</option>
                </select></label>
                <p v-if="draft.method==='GET'" class="field-note">GET 会将台词写入 URL，可能出现在代理和服务日志里。</p>
                <label class="field">自定义请求头
                  <textarea v-model="headers" class="control code" :disabled="forget" maxlength="16000" spellcheck="false" :placeholder="'每行一个，例如 X-API-Key: '+ '{{' + 'key' + '}}'"></textarea>
                </label>
                <p class="field-note">密钥默认按 Bearer 发送。用 <code v-pre>{{key}}</code> 改放到其他请求头。重新填写任一凭据会整体替换旧密钥和请求头。</p>
                <label class="field">请求模板
                  <textarea v-model="draft.body" class="control code" aria-label="请求模板" rows="9" maxlength="12000" spellcheck="false"></textarea>
                </label>
                <p class="field-note" v-if="draft.provider==='gpt'">填入语音服务所在机器上的参考音频路径和对应文字。模型与语气由该服务及参考音频决定。</p>
                <p class="field-note" v-pre>变量可用 {{text}}、{{language}}、{{style}}、{{speed}}、{{voice}}、{{model}}、{{character}}、{{emotion}}。变量要用双引号包裹。模板以明文保存，请勿填入密钥。</p>
                <label class="field">Base64 响应字段
                  <input v-model.trim="draft.response" class="control" placeholder="音频直返留空，例如 data.audio">
                </label>
              </template>
            </div>
          </details>
          <div class="row wrap">
            <button data-test-voice class="btn grow" :disabled="!ready || !!busy && busy!=='test'" @click="preview('test')">
              <LoaderCircle v-if="busy==='test'"/><Plug v-else/>{{busy==='test'?'取消测试':'测试连接'}}
            </button>
            <button data-audition="live" class="btn soft grow" :disabled="!ready || !!busy && busy!=='sample'" @click="preview('sample')">
              <Pause v-if="playing"/><Play v-else/>{{busy==='sample'?'停止':'实时试听'}}
            </button>
          </div>
          <div class="row field-note result" v-if="test" role="status"><CheckCircle2 :size="15"/>{{test}}</div>
          <p class="field-note">测试会用一句示例台词实际合成，可能产生费用。</p>
        </section>
        <div class="faint-box row field-note"><ShieldCheck :size="18"/>语音失败时保留字幕，不会转发给其他服务。</div>
      </div>
    </div>
  </div>
</section>
</template>
<style scoped>
.voice-view .settings-grid{grid-template-columns:minmax(292px,1fr) minmax(328px,1.18fr)}
.intro{background:linear-gradient(130deg,var(--card) 35%,color-mix(in srgb,var(--mint) 52%,var(--card)))}
.wave{display:grid;place-items:center;background:var(--mint);color:var(--accent);border-radius:13px;width:45px;height:45px;flex:none}
.intro .segment{display:grid;grid-template-columns:repeat(3,1fr)}
.intro .segment button{padding:9px 1px;font-size:12px;white-space:nowrap}
.intro h2{margin-bottom:4px}
.service .field{gap:5px}
.service .control{font-size:13px}
.range-field{display:block;margin-block:13px}
.range-field h4{font-size:14px;font-weight:560}
.range-field input{display:block;margin-top:7px;width:100%;accent-color:var(--accent)}
.service .btn.grow{flex:1 1 auto}
.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
summary{color:var(--accent);font-weight:600;font-size:13px;cursor:pointer}
.params{margin-top:14px}
.consent,.problem{font-size:13px;line-height:1.7;background:var(--warn-bg);color:var(--warning);border-radius:12px;padding:10px 13px}
.problem{color:var(--red);margin:0 var(--pad) 12px}
.field-note{overflow-wrap:anywhere}
.field-note svg{flex-shrink:0}
.control.code{font:12px/1.6 ui-monospace,monospace}
.result{color:var(--accent)}
input[type=checkbox]{accent-color:var(--accent);vertical-align:middle}
</style>
