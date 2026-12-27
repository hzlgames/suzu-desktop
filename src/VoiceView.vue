<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {AudioLines,CheckCircle2,Disc3,Download,Headphones,LoaderCircle,LockKeyhole,Pause,Play,Plug,Radio,Save,ShieldCheck,SlidersHorizontal,Trash2,Unlink,Upload} from '@lucide/vue'
import {call,clone,guard,listen,pendingKey,perform,role,signal,state,toast,type State} from './store'
import {createPlayer,type Clip,type Voice,type SystemVoice} from './voice'
import defaults from '../resources/voice.json'
import Toggle from './Toggle.vue'
import SubtitleSelect from './SubtitleSelect.vue'

const owner=state.value.current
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
const system=computed(()=>draft.value.provider==='system')
const custom=computed(()=>draft.value.provider==='gpt'||draft.value.provider==='custom')
const voices=ref<SystemVoice[]>([])
const loading=ref(false),loadError=ref('')
const available=computed(()=>voices.value.filter(v=>v.language===draft.value.language))
const knownVoice=computed(()=>available.value.some(v=>!draft.value.voice||draft.value.voice===v.name))
async function refresh(){
  if(loading.value)return
  loading.value=true
  loadError.value=''
  try{voices.value=await call<SystemVoice[]>('voice.system')}
  catch(e){loadError.value=(e as Error).message;voices.value=[]}
  finally{loading.value=false}
}
watch(system,enabled=>{if(enabled && !voices.value.length)void refresh()},{immediate:true})
const local=computed(()=>{
  if(system.value)return true
  try{return ['127.0.0.1','localhost','[::1]'].includes(new URL(draft.value.endpoint).hostname)}
  catch{return false}
})
const pack=computed(()=>draft.value.language==='ja' && draft.value.count>0)
const bound=computed(()=>!!role.value.pack || !!draft.value.packName || draft.value.count>0)
const packBusy=computed(()=>pendingKey.value.startsWith('voice.pack'))
const locked=computed(()=>busy.value==='save' || packBusy.value)
const unavailable=computed(()=>!!busy.value || !!pendingKey.value)
const stored=ref(draft.value.hasKey)
const dirty=computed(()=>forget.value || !!key.value || !!headers.value || JSON.stringify(draft.value)!==JSON.stringify(state.value.voice))
const ready=computed(()=>{
  if(draft.value.mode==='pack')return pack.value
  if(system.value)return !loading.value && knownVoice.value
  try{
    const url=new URL(draft.value.endpoint)
    return (local.value || draft.value.remote) && (url.protocol==='https:' || (url.protocol==='http:' && local.value))
  }catch{return false}
})
const stopGuard=guard(()=>!locked.value && (!dirty.value || confirm('离开后会丢弃未保存的语音设置，仍要离开吗？')))
const templates={
  system:{...defaults,endpoint:'',body:''},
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
  const prior=drafts.get(provider) || v.presets[provider]
  const {endpoint,body,method,response,model,voice,character,language,style,timeout}=prior||{
    ...templates[provider],method:'POST' as const,voice:'',model:'',character:provider==='suzu'?v.bank:'',
    language:provider==='suzu'||provider==='gpt'?'ja':v.language,style:provider==='suzu'?v.bankStyle:'neutral'
  }
  const mode=prior?.mode==='hybrid' || (!prior && provider==='suzu' && v.count)?'hybrid':'live'
  Object.assign(v,{provider,endpoint,body,method,response,model,voice,character,language,style,timeout,mode,remote:false})
}
function changeLanguage(){
  if(system.value)draft.value.voice=''
  if(draft.value.language==='zh')draft.value.mode='live'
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
let keyTurn=0,replacing=false
watch(()=>stamp(draft.value),async id=>{
  const turn=++keyTurn
  if(replacing)return
  key.value=headers.value=''
  forget.value=draft.value.remote=stored.value=false
  if(system.value)return
  const {provider,endpoint}=draft.value
  const known=await call<boolean>('voice.hasKey',{provider,endpoint,owner})
  if(turn===keyTurn && stamp(draft.value)===id)stored.value=known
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
    const prior=state.value.voice
    return {owner,config:{...prior,enabled,volume,speed,interaction,reply,companion,lips,mode:'pack',language:'ja',
      voice:prior.provider==='system' && prior.language!=='ja'?'':prior.voice}}
  }
  if(system.value)return {owner,config:draft.value}
  const credentials=key.value.trim() || headers.value.trim()?{key:key.value.trim(),headers:headers.value.trim()}:{}
  return {owner,config:draft.value,...credentials,forget:forget.value}
}
function readVoice(voice:Voice){
  keyTurn++
  drafts.clear()
  replacing=true
  draft.value=clone(voice)
  replacing=false
  stored.value=voice.hasKey
  key.value=headers.value=''
  forget.value=false
}
function revert(){
  if(unavailable.value || !dirty.value || !confirm('放弃本页未保存的修改，恢复已保存的语音设置？'))return
  readVoice(state.value.voice)
}
async function managePack(action:'voice.packImport'|'voice.packExport'|'voice.packDetach'){
  if(unavailable.value || state.value.current!==owner)return
  if(action!=='voice.packExport' && dirty.value)return
  if(action==='voice.packDetach' && !confirm('解除「'+role.value.name+'」与语音包的绑定？仅解除当前角色的绑定，本机文件会保留。'))return
  await perform(action,async()=>{
    if(action==='voice.packExport'){
      if(await call<boolean>('voice.packExport',{owner}))toast('已导出语音包')
      return
    }
    const result=action==='voice.packImport'
      ?await call<State|null>('voice.packImport',{owner})
      :await call<State>('voice.packDetach',{owner})
    if(!result || state.value.current!==owner || result.current!==owner)return
    state.value=result
    readVoice(result.voice)
    toast(action==='voice.packImport'?'已为「'+role.value.name+'」绑定语音包':'已解除绑定，本机文件已保留')
  })
}
async function apply(){
  if(unavailable.value)return
  busy.value='save'
  error.value=''
  try{
    const result=await call<State>('voice.configure',payload())
    if(state.value.current!==owner)return
    state.value=result
    readVoice(result.voice)
    toast('已保存 '+role.value.name+' 的语音设置')
  }catch(e){error.value=(e as Error).message}
  finally{busy.value=''}
}
async function preview(kind:'pack'|'sample'|'test'){
  if(locked.value)return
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
    <div class="grow"><h1>角色语音</h1><p class="ellipsis">{{role.name}} · 音色与服务只保存到该角色</p></div>
    <button class="btn primary" data-save-voice :disabled="unavailable || !dirty || (!ready && draft.enabled)" @click="apply"><Save/>保存设置</button>
  </header>
  <div v-if="error" role="alert" class="problem">{{error}}</div>
  <div class="scroller content">
    <div class="settings-grid" :class="{offline:draft.mode==='pack'}" :inert="locked" :aria-busy="locked">
      <div class="config-column">
        <section class="box stack intro">
          <div class="row spread">
            <div class="row grow"><span class="wave"><AudioLines :size="25"/></span>
              <div class="grow"><h2 class="section-title ellipsis">启用语音</h2>
                <p class="field-note">{{draft.enabled?'按下方设置播放角色台词':'可先试听，开启并保存后生效'}}</p>
              </div>
            </div>
            <Toggle label="启用语音" :checked="draft.enabled" @change="draft.enabled=$event"/>
          </div>
          <div v-if="draft.count" class="segment">
            <button v-for="m in modes" :key="m.id" :data-mode="m.id" :class="{active:draft.mode===m.id}" :aria-pressed="draft.mode===m.id"
              :disabled="m.id!=='live' && !pack" @click="draft.mode=m.id">{{m.name}}</button>
          </div>
          <div v-if="draft.count" class="field-note">{{!pack?'中文使用实时合成。将配音语言切换为日语，即可使用语音包。':modes.find(m=>m.id===draft.mode)?.description}}</div>
          <p v-else class="field-note">可用系统音色朗读，或自行导入语音包。两种方式都无需配置聊天 AI。</p>
        </section>
        <section class="box stack pack-card">
          <div class="row spread">
            <h2 class="section-title"><Disc3/>语音包</h2>
            <span class="pill num" :class="{good:draft.count>0}">{{draft.count?draft.count+' 句日语':bound?'音频不可用':'未绑定'}}</span>
          </div>
          <p v-if="draft.packName" class="pack-name">{{draft.packName}}</p>
          <p class="field-note">选择 <b>.suzu-voice.zip</b> 文件，无需解压。核对要绑定的角色，确认后立即生效。</p>
          <div v-if="dirty" class="row spread draft-hint">
            <span class="field-note">更改绑定前，请先保存或还原语音设置。</span>
            <button class="btn sm" :disabled="unavailable" @click="revert">还原设置</button>
          </div>
          <div class="row wrap pack-actions">
            <button data-pack-import class="btn soft" :disabled="unavailable || dirty" @click="managePack('voice.packImport')">
              <span v-if="pendingKey==='voice.packImport'" class="spinner"/><Upload v-else/>{{pendingKey==='voice.packImport'?'正在导入…':'导入语音包'}}
            </button>
            <button v-if="draft.count" data-audition="pack" class="btn" :disabled="locked || !!busy && busy!=='pack'" @click="preview('pack')">
              <Pause v-if="busy==='pack'"/><Play v-else/>{{busy==='pack'?'停止试听':'试听语音包'}}
            </button>
          </div>
          <div v-if="bound" class="row wrap pack-actions">
            <button class="btn sm" data-pack-export :disabled="unavailable" @click="managePack('voice.packExport')">
              <span v-if="pendingKey==='voice.packExport'" class="spinner"/><Download v-else/>{{pendingKey==='voice.packExport'?'正在导出…':'导出语音包'}}
            </button>
            <button class="btn plain sm" data-pack-detach :disabled="unavailable || dirty" @click="managePack('voice.packDetach')"><Unlink/>解除绑定</button>
          </div>
        </section>
        <section class="box playback">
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
          <p v-if="pack" class="muted">已录制的日语台词可以直接播放。要朗读包里没有的台词，可接入实时语音。</p>
          <p v-else class="muted">当前设备未检测到语音包，暂时只显示文字。可切换至系统音色。</p>
          <button class="btn" @click="draft.mode=pack?'hybrid':'live'"><Radio/>接入实时语音</button>
        </section>
        <section v-else class="box stack service">
          <div class="row spread">
            <h2 class="section-title"><Radio/>选择声音</h2>
            <span class="pill" :class="{good:local}">{{local?'本机':'远程'}}</span>
          </div>
          <label class="field">服务类型
            <select class="control" aria-label="服务类型" :value="draft.provider" @change="choose">
              <option value="system">系统音色 · 无需密钥</option>
              <option v-if="draft.bank" value="suzu">Suzu 语音服务 · {{draft.bankName}}</option>
              <option value="gpt">GPT-SoVITS 原生 API v2</option><option value="custom">自定义 HTTP 服务</option>
            </select>
          </label>
          <div :class="{two:!system}">
            <label class="field">配音语言
              <select class="control" aria-label="配音语言" v-model="draft.language" @change="changeLanguage">
                <option value="ja">日语</option><option value="zh" :disabled="draft.provider==='suzu'">中文</option>
              </select>
            </label>
            <label v-if="!system" class="field">语气
              <select class="control" aria-label="语气" v-model="draft.style">
                <option value="deadpan">淡然</option><option value="neutral">自然</option><option value="soft">轻柔</option>
              </select>
            </label>
          </div>
          <p v-if="draft.mode==='hybrid' && pack" class="field-note">固定台词会用语音包的音色。要统一使用所选音色，请切换到「全部实时」。</p>
          <template v-if="system">
            <div class="field">
              <div class="row spread">
                <label for="system-voice">系统音色</label>
                <button class="btn plain sm" :disabled="loading || !!busy" @click="refresh">{{loading?'正在查找…':'刷新音色'}}</button>
              </div>
              <select id="system-voice" class="control" data-system-voice v-model="draft.voice" :disabled="loading || !available.length">
                <option value="">{{loading?'正在查找本机音色…':available.length?'自动选择 · '+available[0].name:'未发现对应语言的音色'}}</option>
                <option v-if="draft.voice && !knownVoice" :value="draft.voice" disabled>{{draft.voice}} · 不可用</option>
                <option v-for="v in available" :key="v.name" :value="v.name">{{v.name}} · {{v.locale}}</option>
              </select>
            </div>
            <p v-if="!loading && !knownVoice" class="consent">{{loadError || (available.length?'之前的音色已不可用，请重新选择。':'请在系统设置中安装中文或日语语音后刷新，也可改选其他服务。')}}</p>
            <p v-else class="field-note">使用本机已安装的声音，无需密钥或语音服务器。语言与字幕可以分别设置。</p>
          </template>
          <template v-else>
          <p v-if="custom" class="field-note">{{draft.provider==='gpt'?'请在下方请求模板填写服务端的参考音频路径与对应台词。':'预填了兼容 OpenAI 语音接口的模板。按服务商说明填写完整地址、模型名和音色 ID。'}}</p>
          <div class="two" v-if="draft.provider==='custom'">
            <label class="field">模型<input class="control" data-voice-model maxlength="160" v-model.trim="draft.model"></label>
            <label class="field">音色 ID<input class="control" data-voice-id maxlength="160" v-model.trim="draft.voice"></label>
          </div>
          <label class="field">接口地址
            <input class="control" aria-label="语音接口地址" type="url" v-model.trim="draft.endpoint" placeholder="https://" maxlength="1024" spellcheck="false">
          </label>
          <label v-if="!local" class="consent"><input type="checkbox" v-model="draft.remote">允许将待朗读的角色台词发往此服务，可能涉及私人对话和费用。仅支持 HTTPS。</label>
          <label class="field"><span class="row"><LockKeyhole :size="14"/>API Key <span v-if="stored" class="pill good">已保存凭据</span></span>
            <input class="control" aria-label="语音密钥" type="password" autocomplete="off" v-model="key" :disabled="forget" :placeholder="stored?'留空沿用已保存的凭据':'本机默认留空'" maxlength="4096">
          </label>
          <label v-if="stored" class="row field-note"><input type="checkbox" v-model="forget"><Trash2 :size="13"/>保存时清除此地址的密钥和请求头</label>
          <details :open="custom">
            <summary>高级接口参数</summary>
            <div class="stack params">
              <div class="two">
                <label class="field">角色 ID<input class="control" maxlength="96" v-model.trim="draft.character"></label>
                <label class="field">超时（秒）<input class="control" type="number" min="3" max="60" v-model.number="draft.timeout"></label>
              </div>
              <template v-if="custom">
                <div class="two" v-if="draft.provider==='gpt'">
                  <label class="field">模型变量<input class="control" maxlength="160" v-model.trim="draft.model"></label>
                  <label class="field">音色变量<input class="control" maxlength="160" v-model.trim="draft.voice"></label>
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
          </template>
          <div class="row wrap">
            <button data-test-voice class="btn grow" :disabled="!ready || !!busy && busy!=='test'" @click="preview('test')">
              <LoaderCircle v-if="busy==='test'"/><Plug v-else/>{{busy==='test'?'取消测试':system?'检查音色':'测试连接'}}
            </button>
            <button data-audition="live" class="btn soft grow" :disabled="!ready || !!busy && busy!=='sample'" @click="preview('sample')">
              <Pause v-if="playing"/><Play v-else/>{{busy==='sample'?'停止':'实时试听'}}
            </button>
          </div>
          <div class="row field-note result" v-if="test" role="status"><CheckCircle2 :size="15"/>{{test}}</div>
          <p class="field-note">{{system?'试听只朗读一句示例台词。':'测试和试听会实际合成一句示例台词，可能产生费用。'}}</p>
        </section>
        <div class="faint-box row field-note"><ShieldCheck :size="18"/>语音失败时保留字幕，不会转发给其他服务。</div>
      </div>
    </div>
  </div>
</section>
</template>
<style scoped>
.voice-view .settings-grid{grid-template-columns:minmax(292px,1fr) minmax(328px,1.18fr)}
.offline .config-column:first-child{display:contents}
.offline .playback{grid-column:2;grid-row:1 / span 3}
.offline .config-column:last-child{grid-column:1}
.intro{background:linear-gradient(130deg,var(--card) 35%,color-mix(in srgb,var(--mint) 52%,var(--card)))}
.wave{display:grid;place-items:center;background:var(--mint);color:var(--accent);border-radius:13px;width:45px;height:45px;flex:none}
.intro .segment{display:grid;grid-template-columns:repeat(3,1fr)}
.intro .segment button{padding:9px 1px;font-size:12px;white-space:nowrap}
.intro h2{margin-bottom:4px}
.pack-card{gap:10px}
.pack-name{font-size:14px;font-weight:600;line-height:1.5;overflow-wrap:anywhere}
.pack-actions .btn{flex:1 1 110px;padding-inline:8px}
.draft-hint{padding:8px 10px;border-radius:10px;background:var(--light)}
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
