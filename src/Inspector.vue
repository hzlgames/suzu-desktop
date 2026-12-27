<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount} from 'vue'
import {ArrowLeft,Check,ChevronRight,Copy,Filter,Play,RotateCcw,Save,Search,SlidersHorizontal,Trash2,X} from '@lucide/vue'
import {draft,clone,equipped,t,save,role,guard,toast} from './store'
import {panelStage,rig,inspecting,modelWarning,partPicker} from './preview'
import {emotions,gestures,type Control,type Emotion,type Gesture} from './stage'
import tip from '../resources/controls.json'
import DyeView from './DyeView.vue'
import PartView from './PartView.vue'
const props=defineProps<{startTab:'fit'|'dye'|'parts'}>()
const w=t.wardrobe,g=t.looks.general
const item=ref(clone(equipped.value))
const editor=computed(()=>item.value.look)
if(!editor.value.motionMap)editor.value.motionMap={}
if(!editor.value.expressionMap)editor.value.expressionMap={}
editor.value.dyes??={}
editor.value.partNames??={}
editor.value.partDyes??={}
const comparing=ref(false)
const baseline=JSON.stringify(item.value)
const modified=computed(()=>JSON.stringify(item.value)!==baseline)
const tab=ref<keyof typeof tabs>(props.startTab)
const selectedPart=ref('')
const overlaps=ref<string[]>([])
const quick= computed(()=> tab.value==='dye' ? panelStage.value?.dyePalette?.() || {} : {})
const filter=ref(''),onlyPinned=ref(false),add=ref(false),name=ref('')
const section=ref<'motion'|'expression'>('motion')
const current=computed(()=>editor.value.params)
const search=(s:string)=>s.toLowerCase().includes(filter.value.trim().toLowerCase())
const fields=computed(()=>rig.value?.params.filter(c=>(!onlyPinned.value || Object.hasOwn(current.value,c.id)) && search(c.id+' '+(c.name||''))) || [])
const ids=computed(()=>['motions','expressions'].includes(tab.value)?rig.value?.[tab.value==='motions'?'motions':'expressions'].filter(search)||[]:[])
const layout=[{key:'zoom',label:w.zoom,min:0.5,max:3},{key:'x',label:w.horizontal,min:-1,max:1},{key:'y',label:w.vertical,min:-1,max:1}] as const
const tabs={fit:'构图',dye:'染色',controls:w.controls,parts:'部件',motions:w.motions,expressions:w.expressions,map:'互动'}
function setAxis(control:Control,node:EventTarget|null){
  current.value[control.id]=Number((node as HTMLInputElement).value)
}
function format(n:number){return Number(n.toFixed(3)).toString()}
function changeSelection(label:string){
  if(tab.value==='motions')panelStage.value?.play(label)
  else if(tab.value==='expressions')editor.value.expression=editor.value.expression===label?'':label
}
function resetLayout(){
  Object.assign(editor.value,{zoom:1,x:0,y:0})
}
function preview(e:Emotion,gesture:Gesture){panelStage.value?.react(e,gesture,1800)}
const discard=()=>!modified.value || confirm(g.unsaved)
const stop=guard(discard)
function leave(force=false){
  if(!force&&!discard())return
  inspecting.value=false
  draft.value=null
}
watch([item,comparing],()=>{
  const next=clone(item.value)
  if(comparing.value){next.look.dyes={};next.look.partDyes={}}
  draft.value=next
},{deep:true,immediate:true})
function pick(ids:string[]){
  const hits=ids.filter(id=>rig.value?.parts.some(p=>p.id===id))
  if(!hits.length){toast('这里没有可选的部件，可以在「部件」列表里查找。');return}
  tab.value='parts'
  selectedPart.value=hits[0]
  overlaps.value=hits
}
watch(tab,()=>{
  filter.value='';onlyPinned.value=false;comparing.value=false
  if(tab.value!=='parts'){selectedPart.value='';overlaps.value=[]}
  partPicker.value=['parts','dye'].includes(tab.value)?pick:undefined
},{immediate:true})
watch(selectedPart,id=>{if(!id)overlaps.value=[]})
watch(()=>role.value.id,()=>leave(true))
onBeforeUnmount(()=>{stop();partPicker.value=undefined;inspecting.value=false;draft.value=null})
async function commit(asNew=false){
  const update=clone(item.value)
  if(asNew){update.id='';update.name=name.value.trim()}
  if(!update.name.trim())return
  if(await save('look.save',{...update,role:role.value.id},t.extra.success))leave(true)
}
async function remove(){
  if(confirm(w.deleteTip) && await save('look.remove',{id:item.value.id}))leave(true)
}
</script>
<template>
<section class="view" data-view="inspector">
  <header class="view-header">
    <div class="row"><button class="icon" @click="leave()" :title="tip.return"><ArrowLeft/></button><h1>{{tab==='dye'?'造型染色':tab==='parts'?'造型部件':w.rig}}</h1><span class="pill warm" v-if="modified">{{tip.modified}}</span></div>
    <button class="icon" @click="remove" :title="t.common.delete"><Trash2/></button>
  </header>
  <div class="config stack">
    <input v-model="item.name" class="control" :aria-label="w.name" maxlength="64">
    <div class="segment">
      <button v-for="(label,key) in tabs" :key="key" :data-tab="key" :class="{active:tab===key}" @click="tab=key;selectedPart=''">{{label}}</button>
    </div>
    <div v-if="!['fit','map','dye','parts'].includes(tab)" class="row">
      <label class="search-field grow"><Search/><input :placeholder="w.filter" v-model="filter"></label>
      <button v-if="tab==='controls'" class="btn sm" :class="{soft:onlyPinned}" @click="onlyPinned=!onlyPinned"><Filter/>{{tip.onlyPinned}} ({{Object.keys(current).length}})</button>
    </div>
    <p class="hint warn" v-if="modelWarning">{{modelWarning}}</p>
  </div>
  <div class="scroller content" :key="tab">
    <DyeView v-if="tab==='dye' && Object.keys(quick).length" v-model="editor.dyes" v-model:comparing="comparing"
      :source="quick" :custom="!!Object.keys(editor.partDyes||{}).length" :aliases="editor.partNames!" @parts="tab='parts'" @open="id=>pick([id])" />
    <PartView v-else-if="tab==='parts'||tab==='dye'" v-model="item.look" v-model:selected="selectedPart" :overlaps="overlaps" :fallback="tab==='dye'"/>
    <div class="stack" v-else-if="tab==='fit'">
      <p class="hint"><SlidersHorizontal/>{{tip.inspectTip}}</p>
      <div class="box stack">
        <div v-for="spec in layout" :key="spec.key" class="param">
          <div class="row spread"><label :for="'fit-'+spec.key">{{spec.label}}</label><span class="num">{{ Math.round(editor[spec.key]*100) }}%</span></div>
          <input :id="'fit-'+spec.key" type="range" :min="spec.min" :max="spec.max" step="0.01" v-model.number="editor[spec.key]">
        </div>
        <button class="btn plain sm" @click="resetLayout"><RotateCcw/>{{t.common.reset}}</button>
      </div>
      <button class="btn" @click="tab='controls'">{{w.controls}} · {{rig?.params.length||0}} <ChevronRight/></button>
      <button class="btn" @click="tab='parts'">{{w.parts}} · {{rig?.parts.length||0}} <ChevronRight/></button>
    </div>
    <template v-else-if="tab==='controls'">
      <div class="row spread"><p class="field-note">{{w.lock}}</p><button class="btn plain sm" @click="editor.params={}"><RotateCcw/>{{t.common.reset}}</button></div>
      <div v-for="c in fields" :key="c.id" class="param" :class="{pinned:Object.hasOwn(current,c.id)}">
        <div class="row"><label class="grow ellipsis" :title="c.id" :for="'axis-'+c.id">{{c.name||c.id}} <small v-if="c.name && c.name!==c.id">{{c.id}}</small></label>
          <span class="num">{{format(current[c.id]??c.value)}}</span>
          <button class="icon sm" :disabled="!Object.hasOwn(current,c.id)" @click="delete current[c.id]" :title="w.resetParam"><RotateCcw/></button>
        </div>
        <div class="row"><span class="field-note num">{{format(c.min)}}</span>
          <input :id="'axis-'+c.id" class="grow" type="range" :min="c.min" :max="c.max" :step="(c.max-c.min)/400||0.01" :value="current[c.id]??c.value" @input="setAxis(c,$event.target)">
          <span class="field-note num">{{format(c.max)}}</span></div>
      </div>
      <p class="empty" v-if="!fields.length">{{w.empty}}</p>
    </template>
    <template v-else-if="tab==='map'">
      <div class="row"><button v-for="key in (['motion','expression'] as const)" class="btn sm" :class="{soft:section===key}" @click="section=key" :key="key">{{t.extra[key]}}</button></div>
      <p class="field-note" style="padding:13px 0">{{t.extra.mappingHint}}</p>
      <template v-if="section==='motion'">
        <div v-for="key in gestures" class="row mapping" :key="key">
          <span>{{t.looks.gestures[key]}}</span>
          <select class="control grow" :aria-label="t.looks.gestures[key]" :value="editor.motionMap?.[key]||''" @change="editor.motionMap![key]=($event.target as HTMLSelectElement).value">
            <option value="">{{t.extra.auto}}</option>
            <option v-for="motion in rig?.motions" :key="motion">{{motion}}</option>
          </select>
          <button class="icon" @click="preview('neutral',key)" :title="w.action"><Play/></button>
        </div>
      </template>
      <template v-else>
        <div v-for="key in emotions" class="row mapping" :key="key">
          <span>{{t.looks.emotions[key]}}</span>
          <select class="control grow" :aria-label="t.looks.emotions[key]" :value="editor.expressionMap?.[key]||''" @change="editor.expressionMap![key]=($event.target as HTMLSelectElement).value">
            <option value="">{{t.extra.auto}}</option>
            <option v-for="label in rig?.expressions" :key="label">{{label}}</option>
          </select>
          <button class="icon" @click="preview(key,'idle')" :title="w.action"><Play/></button>
        </div>
      </template>
    </template>
    <template v-else>
      <div class="row spread" v-if="tab==='expressions'">
        <p class="field-note">{{tip.expressionTip}}</p>
        <button class="btn sm" @click="editor.expression=''" :disabled="!editor.expression">{{w.none}}</button>
      </div>
      <p class="empty" v-if="!ids.length">{{w.empty}}</p>
      <button class="row catalog" :class="{selected:tab==='expressions'&&editor.expression===label}" v-for="label in ids" :key="label" @click="changeSelection(label)">
        <span class="ellipsis grow">{{label}}</span><Play v-if="tab==='motions'" :size="15"/><Check v-else-if="editor.expression===label" :size="15"/>
      </button>
    </template>
  </div>
  <footer class="bar">
    <button class="btn plain" @click="leave()">{{t.common.cancel}}</button>
    <button class="btn" @click="add=true;name=item.name"><Copy/>{{w.new}}</button>
    <button class="btn primary" :disabled="!modified||!item.name.trim()" @click="commit()"><Save/>{{t.common.save}}</button>
  </footer>
  <div class="shade" v-if="add" @pointerdown.self="add=false">
    <form class="dialog" @submit.prevent="commit(true)" @keydown.esc="add=false">
      <header class="dialog-head">{{g.newLook}}<button class="icon" type="button" @click="add=false"><X/></button></header>
      <input v-model="name" class="control" :placeholder="w.nameHint" maxlength="64" autofocus>
      <footer class="dialog-foot"><button type="button" class="btn" @click="add=false">{{t.common.cancel}}</button><button class="btn primary" :disabled="!name.trim()">{{t.common.save}}</button></footer>
    </form>
  </div>
</section>
</template>
<style scoped>
.config{padding:0 var(--pad) 16px}.config .segment{justify-content:space-between}.segment button{flex:1;font-size:12px;padding:7px}
.param{padding:10px 0 14px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:9px}
.param label{font-size:13px;font-weight:570}
.param small{margin-left:5px;color:var(--muted);font-family:ui-monospace,monospace;font-size:11px}
.param.pinned label,.param.pinned .num{color:var(--accent);font-weight:690}
.param input{margin-inline:2px}
.param .num{font-size:12px}
.catalog{padding:13px 10px;border-bottom:1px solid var(--line);width:100%;text-align:left}
.catalog:hover,.catalog.selected{background:var(--light);color:var(--accent)}
.mapping{margin-bottom:10px}
.mapping>span{width:50px;font-size:13px;font-weight:570}
</style>
