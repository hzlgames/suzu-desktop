<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount} from 'vue'
import {AudioLines,BookHeart,Bookmark,ChevronDown,Copy,Cable,FolderOpen,ChevronRight,FileText,MessageCircle,Plus,RotateCcw,Save,Trash2,UserRound,Users} from '@lucide/vue'
import TransferCard from './TransferCard.vue'
import {state,t,role,navigate,equipped,guard,showNew,showPicker,save,call,perform,pictures} from './store'
import {faceClass,picId} from './preview'
import copy from '../resources/extra.json'
const p=t.persona
const triggers=[
  ['greeting','见面'],['hello','打招呼'],['pat','摸头'],['tap','轻戳'],['repeat','连续点击'],['change','换装'],['drag','拖动'],['drop','放下'],
  ['idle','闲聊'],['late','深夜'],['sleep','小憩'],['wake','唤醒'],['fallback','离线回复']
]
const lineKey=ref('greeting')
const fields=()=>({lines:Object.fromEntries(triggers.map(([key])=>[key,{text:role.value.lines?.[key]?.text||'',ja:role.value.lines?.[key]?.ja||''}])),id:role.value.id,name:role.value.name,roman:role.value.roman,tagline:role.value.tagline,prompt:role.value.prompt})
const form=ref(fields())
const changed=computed(()=>JSON.stringify(fields())!==JSON.stringify(form.value))
const note=ref('')
const example=ref(false)
const check=()=>!changed.value||confirm(t.looks.general.unsaved)
const stop=guard(check)
onBeforeUnmount(stop)
watch([()=>role.value.id,()=>state.value.voice.bank],()=>{form.value=fields();note.value='';example.value=false})
async function commit(){
  if(await save('role.update',form.value,t.common.saved))form.value=fields()
}
async function addNote(){
  if(!note.value.trim())return
  if(await save('note.add',{text:note.value,role:role.value.id},t.home.recorded))note.value=''
}
async function restore(){
  if(confirm(p.resetTip)&&await save('role.restore',{},t.common.saved))form.value=fields()
}
async function remove(){
  if(confirm(p.deleteTip))await save('role.remove',{id:role.value.id})
}
function confirmNote(id:string){if(confirm(t.common.delete+' · '+p.memories+'？'))save('note.remove',{id})}
function copyPrompt(){perform('copy',()=>call('copy',form.value.prompt),t.common.copied)}
</script>
<template>
<section class="view settings-content" data-view="persona">
  <header class="view-header">
    <div><h1>{{p.title}}</h1><p>{{p.desc}}</p></div>
    <div class="row"><button class="btn" @click="showPicker=true"><Users/>{{t.nav.switcher}}</button>
      <button class="btn primary" @click="showNew=true"><Plus/>{{t.nav.newRole}}</button></div>
  </header>
  <div class="scroller content">
    <div class="settings-grid">
      <div class="config-column">
        <div class="box stack">
          <div class="row spread">
            <div class="row grow">
              <div class="portrait" :class="faceClass"><img v-if="pictures[picId(equipped)]" :src="pictures[picId(equipped)]"><UserRound v-else/></div>
              <div class="grow"><h2 class="section-title ellipsis"><span class="ellipsis">{{role.name}}</span></h2><p class="field-note ellipsis">{{role.tagline||role.roman}}</p></div>
            </div>
            <span class="pill good">{{(state.voice.bank)?t.extra.defaultRole:p.custom}}</span>
          </div>
          <div class="row">
            <label class="field grow">{{p.name}}<input class="control" v-model="form.name" maxlength="32"></label>
            <label class="field grow">{{p.roman}}<input class="control" v-model="form.roman" maxlength="48" :placeholder="t.common.optional"></label>
          </div>
          <label class="field">{{p.tagline}}<input class="control" v-model="form.tagline" maxlength="80" :placeholder="t.common.optional"></label>
          <div class="row spread">
            <label for="prompt" class="section-title"><FileText/>{{p.prompt}}</label>
            <div class="row"><span class="field-note num">{{form.prompt.length}} / 16000</span><button class="icon sm" @click="copyPrompt" :title="copy.copyPrompt"><Copy/></button></div>
          </div>
          <textarea id="prompt" class="control" v-model="form.prompt" :placeholder="p.promptHint" maxlength="16000" rows="9"></textarea>
          <p class="field-note">{{copy.modelMode}}</p>
          <details class="phrases">
            <summary>自定义互动台词 · {{Object.values(form.lines).filter(v=>v.text).length}} 项</summary>
            <div class="stack">
              <p class="field-note">留空沿用默认台词。用 {NAME} 代表角色名，配音会随台词更新。固定语音包只播放已录制的原句。</p>
              <select class="control" aria-label="互动时机" v-model="lineKey">
                <option v-for="[key,name] in triggers" :key="key" :value="key">{{name}}{{form.lines[key].text?' · 已编辑':''}}</option>
              </select>
              <label class="field">中文<input class="control" v-model="form.lines[lineKey].text" maxlength="180" placeholder="写一句这个角色会说的话"></label>
              <label class="field">日文（可选）<input class="control" v-model="form.lines[lineKey].ja" maxlength="240" placeholder="用于双语字幕和日语语音"></label>
            </div>
          </details>
          <div class="row spread">
            <button class="btn plain sm" v-if="state.voice.bank" @click="restore"><RotateCcw/>{{p.restore}}</button>

            <button class="btn primary" :disabled="!changed || !form.name.trim() || !form.prompt.trim()" @click="commit"><Save/>{{t.common.save}}</button>
          </div>
        </div>
      </div>
      <div class="config-column">
        <div class="box shortcuts">
          <button class="row" @click="navigate('library')"><FolderOpen/><span>模型库</span><small class="grow ellipsis">{{role.looks.length-1}} 套造型</small><ChevronRight/></button>
          <button class="row" @click="navigate('connect')"><Cable/><span>AI 配置</span><small class="grow ellipsis">{{state.aiSettings.scope==='role'?'独立':'共用'}} · {{state.ai.preset==='offline'?'离线':state.ai.model}}</small><ChevronRight/></button>
          <button class="row" @click="navigate('voice')"><AudioLines/><span>角色语音</span><small class="grow ellipsis">{{state.voice.enabled?'已开启':'未开启'}}</small><ChevronRight/></button>
        </div>
        <TransferCard :changed="changed"/>
        <div class="box stack">
          <h2 class="section-title"><BookHeart/>{{p.memories}}<small>{{role.notes.length}} / 48</small></h2>
          <p class="field-note">{{p.memoryTip}}</p>
          <form class="stack" @submit.prevent="addNote">
            <textarea class="control" maxlength="600" v-model="note" :placeholder="p.note" rows="3"></textarea>
            <div class="row spread"><span class="field-note">{{note.length}} / 600</span><button class="btn soft sm" :disabled="!note.trim()"><Plus/>{{p.add}}</button></div>
          </form>
          <div class="memo-list">
            <div v-for="memo in role.notes" :key="memo.id" class="memo">
              <p>{{memo.text}}</p>
              <div class="row spread"><time>{{new Date(memo.time).toLocaleString('zh-CN')}}</time>
                <button class="icon sm" :title="t.common.delete" @click="confirmNote(memo.id)"><Trash2/></button></div>
            </div>
            <div v-if="!role.notes.length" class="empty"><Bookmark/>{{p.empty}}</div>
          </div>
        </div>
        <div v-if="state.examples.length" class="box stack">
          <button class="row spread" @click="example=!example" :aria-expanded="example">
            <h2 class="section-title"><MessageCircle/>{{p.examples}}<small>{{state.examples.length}}</small></h2><ChevronDown :size="18" :class="{turn:example}"/>
          </button>
          <template v-if="example">
            <div class="example" v-for="pair in state.examples" :key="pair.user"><p>{{pair.user}}</p><p>{{pair.assistant}}</p></div>
          </template>
        </div>
        <button class="btn sm danger" v-if="state.characters.length>1" @click="remove"><Trash2/>删除「{{role.name}}」</button>
      </div>
    </div>
  </div>
</section>
</template>
<style scoped>
#prompt{min-height:150px;height:clamp(150px,23vh,320px)}
.phrases summary{font-size:13px;font-weight:600;cursor:pointer;margin-bottom:9px}
.shortcuts{padding-block:9px}
.shortcuts button{width:100%;font-size:13px;padding:11px 0;text-align:left}
.shortcuts button+button{border-top:1px solid var(--line)}
.shortcuts button:hover,.shortcuts svg{color:var(--accent)}
.shortcuts svg{width:16px;height:16px}
.shortcuts small{text-align:right;color:var(--muted);font-size:12px}
.memo-list{max-height:300px;overflow:auto}
.memo{font-size:13px;background:var(--light);border-radius:12px;padding:12px 13px 8px;line-height:1.75;margin-top:8px}
.memo p,.example p{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
.memo time{font-size:11px;color:var(--muted)}.memo .row{margin-top:5px}
.empty{padding:19px 4px 7px;max-width:250px;margin:auto}
.turn{transform:rotate(180deg)}
.example{font-size:13px;line-height:1.75}
.example p:first-child{color:var(--muted)}.example p:last-child{padding:8px 12px;background:var(--light);border-radius:10px;margin-top:5px}
</style>
