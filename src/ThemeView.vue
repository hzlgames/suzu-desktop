<script setup lang="ts">
import {computed,ref,shallowRef,onBeforeUnmount,watch,nextTick} from 'vue'
import {BookmarkPlus,Check,ChevronDown,ChevronLeft,ChevronRight,Info,Link2Off,LockKeyhole,
  MessageCircleMore,Monitor,Palette as PaletteIcon,Pipette,RotateCcw,ScanLine,Shirt,Sparkles,Trash2,X,BellRing} from '@lucide/vue'
import {activeModel,clone,cycle,equipped,guard,listen,modelOf,navigate,pendingKey,ready,role,save,showPicker,signal,state,t,toast} from './store'
import {shownItem} from './preview'
import {fields,label,presets,resolvePalette,same,sampleLine,type ColorField,type Palette,type ThemeValue,type ThemeScope} from './theme'
import Toggle from './Toggle.vue'
import ModelStage from './ModelStage.vue'
import c from '../resources/theme.json'

const g=t.looks.general
const cfg=computed(()=>state.value.theme)
const scope=ref<ThemeScope>(cfg.value.source)
const choice=shallowRef<ThemeValue>(clone(cfg.value.value))
const current=computed(()=>resolvePalette(choice.value,cfg.value.auto))
const line=computed(()=>sampleLine(role.value.id))
const pair=computed(()=>state.value.desktop.bilingual)
const available=computed(()=>ready(activeModel.value))
const lookCount=computed(()=>role.value.looks.filter(o=>ready(modelOf(o))).length)
const editor=ref<HTMLElement>()
const naming=ref(false)
const name=ref('')
const nameEl=ref<HTMLInputElement>()
const saveBtn=ref<HTMLButtonElement>()
const savedTab=ref(false)
const preview=ref<InstanceType<typeof ModelStage>>()
const bad=ref<Partial<Record<ColorField,string>>>({})
const invalid=computed(()=>Object.keys(bad.value).length>0)
const dirty=computed(()=>invalid.value || !same(choice.value,cfg.value.value) || scope.value!==cfg.value.source)
const bindingKey=computed(()=>JSON.stringify([cfg.value.owner,cfg.value.modelId,role.value.active,cfg.value.source,cfg.value.value]))
const hint=computed(()=>{
  if(scope.value==='fixed')return c.fixedHint
  if(cfg.value.modelId==='text')return c.textMode
  if(scope.value==='model')return c.modelHint
  return cfg.value.override?c.replaceHint:c.roleHint
})
const options=computed(()=>[...presets,'auto' as const].map(id=>({
  id,name:label(id,cfg.value),colors:resolvePalette(id,cfg.value.auto)
})))
const swatches=(colors:Palette)=>[colors.primary,colors.secondary,colors.highlight,colors.bubble,colors.surface]
const tools=[{key:'share',icon:ScanLine},{key:'play',icon:Sparkles},{key:'open',icon:MessageCircleMore},{key:'wardrobe',icon:Shirt}]
const duplicate=computed(()=>cfg.value.saved.some(p=>p.name.toLowerCase()===name.value.trim().toLowerCase()))

let frame=0
function update(value:ThemeValue){
  choice.value=value
  cancelAnimationFrame(frame)
  // Coalesce slider and native color-picker changes without queuing writes.
  frame=requestAnimationFrame(()=>{
    const {owner,modelId}=cfg.value
    signal('themePreview',same(value,cfg.value.value)?null:clone({owner,modelId,value}))
  })
}
function pick(value:ThemeValue){
  bad.value={}
  update(clone(value))
}
function adjust(field:ColorField,event:Event){
  const input=event.target as HTMLInputElement
  const text=input.value.trim().replace(/^#/,'')
  if(!/^[\da-f]{6}$/i.test(text)){
    bad.value[field]=input.value
    return
  }
  delete bad.value[field]
  update({...current.value,[field]:'#'+text.toUpperCase()})
}
function opacity(e:Event){
  update({...current.value,opacity:(e.target as HTMLInputElement).valueAsNumber})
}
function reset(){
  cancelAnimationFrame(frame)
  naming.value=false
  bad.value={}
  scope.value=cfg.value.source
  choice.value=clone(cfg.value.value)
  signal('themePreview',null)
}
function leave(){
  if(!dirty.value)return true
  if(!window.confirm(c.leave))return false
  reset()
  return true
}
const stopGuard=guard(leave)
const stopListen=listen(kind=>{if(kind==='hidden')reset()})
watch(bindingKey,reset,{flush:'sync'})
onBeforeUnmount(()=>{
  stopGuard()
  stopListen()
  cancelAnimationFrame(frame)
  signal('themePreview',null)
})
async function apply(){
  if(!dirty.value || invalid.value || pendingKey.value)return
  cancelAnimationFrame(frame)
  const value=scope.value==='fixed' && choice.value==='auto'?current.value:choice.value
  if(await save('theme.apply',{modelId:cfg.value.modelId,scope:scope.value,value},c.applied))reset()
}
function follow(enabled:boolean){
  if(leave())save('theme.follow',{modelId:cfg.value.modelId,follow:enabled})
}
function inherit(){
  if(leave())save('theme.inherit',{modelId:cfg.value.modelId},c.applied)
}
function saveAs(){
  if(cfg.value.saved.length>=24){toast(c.limit,true);return}
  name.value=''
  naming.value=true
  nextTick(()=>nameEl.value?.focus())
}
function closeName(){
  naming.value=false
  nextTick(()=>saveBtn.value?.focus())
}
async function remember(){
  if(!name.value.trim() || duplicate.value || invalid.value)return
  if(await save('theme.save',{modelId:cfg.value.modelId,name:name.value.trim(),colors:current.value},c.saved)){
    closeName()
    savedTab.value=true
    editor.value?.scrollTo(0,0)
  }
}
function forget(id:string,itemName:string){
  if(window.confirm(c.remove.replace('{NAME}',()=>itemName)))save('theme.forget',{modelId:cfg.value.modelId,id},c.removed)
}
function tryOn(){
  if(!state.value.visible || state.value.paused || !state.value.desktop.bubble){toast(c.tryHint);return}
  signal('themeTry')
}
function gaze(event:PointerEvent){
  const stage=preview.value?.get()
  const box=preview.value?.element?.getBoundingClientRect()
  if(!stage || !box || !state.value.desktop.follow || state.value.paused)return
  const face=stage.face?.() || {x:box.width*.5,y:box.height*.24}
  stage.gaze(Math.tanh((event.clientX-box.left-face.x)/202),Math.tanh((event.clientY-box.top-face.y)/188))
}
</script>
<template>
  <section class="theme-view" data-view="theme" @pointermove="gaze" @pointerleave="preview?.get()?.gaze(0,0)">
    <aside class="scene" :aria-label="c.preview">
      <div class="backdrop" aria-hidden="true">
        <div class="strings"><i v-for="n in 6" :key="n"></i></div>
        <div class="marks"><i v-for="n in 4" :key="n"></i></div>
      </div>
      <div class="stamp" aria-hidden="true" v-if="choice==='rana'">
        <svg width="28" height="21" viewBox="0 0 28 21" fill="none">
          <path d="M2 18.5V3.5L9 9h10l7-5.5v15" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round"/>
          <circle cx="14" cy="16" r="2.4" fill="var(--highlight)"/>
        </svg>
        <span>{{c.tag}}</span>
      </div>
      <header class="scene-head">
        <button class="who" :title="c.previewRole" @click="showPicker=true">
          <strong class="ellipsis">{{role.name}}</strong><ChevronDown :size="17"/>
          <span class="ellipsis">{{role.roman||t.persona.custom}}</span>
        </button>
        <button class="btn sm try" data-theme-try @click="tryOn" :title="c.tryOn"><Monitor/>{{c.tryOn}}</button>
      </header>
      <div v-if="available" class="mock">
        <div class="mock-line themed-speech tail" :class="{pair}">
          <span v-if="pair" class="jp" lang="ja">{{line.ja}}</span><span class="cn">{{line.text}}</span>
        </div>
        <ModelStage ref="preview" :item="shownItem" :model="activeModel" :paused="state.paused" class="model" />
        <div class="themed-tools" aria-hidden="true" v-if="state.desktop.toolbar&&!state.desktop.pass">
          <span v-for="tool in tools" class="tool" :data-tool="tool.key" :key="tool.key"><component :is="tool.icon"/></span>
        </div>
      </div>
      <div v-else class="paper-pet">
        <div class="record" aria-hidden="true"><i></i></div>
        <div class="themed-speech row"><BellRing :size="23"/><div class="grow"><b class="ellipsis">{{role.name}}</b><small>{{line.text}}</small></div></div>
        <p class="ellipsis">{{cfg.modelId==='text'?label(choice,cfg):g.modelOff}}</p>
      </div>
      <div class="outfit row">
        <button class="icon" :title="g.previous" data-theme-prev :disabled="lookCount<2" @click="cycle(-1)"><ChevronLeft/></button>
        <button class="row" :title="g.dress" @click="navigate('wardrobe')"><Shirt :size="16"/><span class="ellipsis">{{equipped.name}}</span></button>
        <button class="icon" :title="g.next" data-theme-next :disabled="lookCount<2" @click="cycle(1)"><ChevronRight/></button>
      </div>
    </aside>
    <article class="view">
      <header class="view-header">
        <div class="grow"><h1>{{c.nav}}</h1><p>{{c.intro}}</p></div>
        <div class="row follow" :title="c.followHint">
          <span>{{c.follow}}</span>
          <Toggle data-theme-follow :checked="cfg.follow" :label="c.follow" :disabled="!!pendingKey" @change="follow"/>
        </div>
      </header>
      <section class="scroller editor" ref="editor">
        <div class="row spread palette-head">
          <div class="tabs row">
            <button :aria-pressed="!savedTab" data-presets @click="savedTab=false">{{c.presets}}</button>
            <button :aria-pressed="savedTab" data-saved @click="savedTab=true">{{c.custom}} <small v-if="cfg.saved.length">{{cfg.saved.length}}</small></button>
          </div>
          <span class="pill good ellipsis" :title="c.current+' · '+label(cfg.value,cfg)">
            <span class="status-dot"></span>{{dirty?c.previewing:c.selected}}
          </span>
        </div>
        <div class="palette-grid" v-if="!savedTab">
          <button v-for="p in options" :key="p.id" :data-preset="p.id" :aria-pressed="choice===p.id"
            class="swatch" @click="pick(p.id)" :title="p.id==='auto'?c.sampleHint:p.id==='rana'?c.direction:p.name">
            <span class="stripes waiting" aria-hidden="true" v-if="p.id==='auto' && !cfg.sampled"><Pipette :size="18"/></span>
            <span v-else class="stripes" aria-hidden="true"><i v-for="(color,i) in swatches(p.colors)" :key="i" :style="{backgroundColor:color}"></i></span>
            <span class="swatch-name"><Pipette v-if="p.id==='auto'&&cfg.sampled" :size="13"/><span class="ellipsis">{{p.name}}</span><Check v-if="choice===p.id" class="tick"/></span>
          </button>
        </div>
        <div v-else-if="cfg.saved.length" class="palette-grid saved">
          <div v-for="p in cfg.saved" :key="p.id" class="saved-entry">
            <button class="swatch" :data-palette="p.name" :aria-pressed="same(p.colors,current)" @click="pick(p.colors)" :title="p.name">
              <span class="stripes" aria-hidden="true"><i v-for="(color,i) in swatches(p.colors)" :key="i" :style="{backgroundColor:color}"></i></span>
              <span class="swatch-name"><span class="ellipsis">{{p.name}}</span><Check v-if="same(p.colors,current)" class="tick"/></span>
            </button>
            <button class="icon sm remove" :aria-label="t.common.delete+' '+p.name" :title="t.common.delete" @click="forget(p.id,p.name)"><Trash2/></button>
          </div>
        </div>
        <div v-else class="empty"><PaletteIcon/>{{c.empty}}</div>
        <div class="part">
          <div class="row spread">
            <h2 class="section-title">{{c.editColors}}</h2>
            <small class="ellipsis value-label" :title="label(choice,cfg)">{{label(choice,cfg)}}</small>
          </div>
          <div class="fields">
            <div v-for="k in fields" :key="k" class="color-field" :class="{invalid:bad[k]!==undefined}">
              <label class="color" :style="{backgroundColor:current[k]}" :title="c[k]">
                <input type="color" :data-color="k" :value="current[k]" :aria-label="c[k]" @input="adjust(k,$event)">
              </label>
              <label class="hex-field"><span>{{c[k]}}</span>
                <input type="text" :data-hex="k" :aria-label="c[k]+' HEX'" :aria-invalid="bad[k]!==undefined"
                  maxlength="7" :value="bad[k]??current[k]" @focus="($event.target as HTMLInputElement).select()" @input="adjust(k,$event)" spellcheck="false">
              </label>
            </div>
            <label class="opacity">
              <span class="row spread">{{c.opacity}} <b class="num">{{current.opacity}}%</b></span>
              <input type="range" min="80" max="100" step="1" :value="current.opacity" :aria-label="c.opacity" @input="opacity">
            </label>
          </div>
          <p class="field-note row" :class="{danger:invalid}" :title="c.contrast" aria-live="polite">
            <Pipette v-if="choice==='auto'&&!invalid" :size="14"/><Info v-else :size="14"/>
            {{invalid?c.hex:choice==='auto'?(cfg.sampled?c.sampleHint:c.sampleMissing):c.contrast}}
          </p>
        </div>
        <div class="part scope">
          <div class="row spread">
            <h2 class="section-title">{{c.scope}}</h2>
            <div class="segment" v-if="cfg.follow" role="group" :aria-label="c.scope">
              <button v-for="type in (['role','model'] as const)" :key="type" :data-scope="type"
                :disabled="type==='model'&&cfg.modelId==='text'" :class="{active:scope===type}" :aria-pressed="scope===type" @click="scope=type">{{c[type]}}</button>
            </div>
            <span class="pill" v-else><LockKeyhole/>{{c.fixed}}</span>
          </div>
          <div class="row spread">
            <p class="field-note">{{hint}}</p>
            <button v-if="cfg.follow && cfg.override" class="inherit row" data-inherit @click="inherit" :disabled="!!pendingKey"><Link2Off :size="14"/>{{c.inherit}}</button>
          </div>
        </div>
      </section>
      <footer class="bar">
        <button class="btn plain" data-theme-save ref="saveBtn" :disabled="invalid || !!pendingKey" @click="saveAs"><BookmarkPlus/>{{c.saveAs}}</button>
        <div class="grow"></div>
        <button class="btn" data-theme-reset :disabled="!dirty || !!pendingKey" @click="reset"><RotateCcw/>{{c.revert}}</button>
        <button class="btn primary" data-theme-apply :disabled="!dirty || invalid || !!pendingKey" @click="apply"><Check/>{{c.apply}}</button>
      </footer>
    </article>
    <div class="shade" v-if="naming" @pointerdown.self="closeName" @keydown.esc.stop="closeName">
      <form class="dialog" role="dialog" aria-modal="true" :aria-label="c.saveAs" @submit.prevent="remember">
        <header class="dialog-head">{{c.saveAs}}<button class="icon" @click="closeName" type="button" :title="t.nav.close"><X/></button></header>
        <span class="stripes" aria-hidden="true"><i v-for="(color,i) in swatches(current)" :key="i" :style="{backgroundColor:color}"></i></span>
        <label class="field">{{c.name}}<input class="control" ref="nameEl" v-model="name" maxlength="28" :placeholder="c.placeholder"></label>
        <p v-if="duplicate" class="danger" role="alert">{{c.duplicate}}</p>
        <footer class="dialog-foot">
          <button type="button" class="btn plain" @click="closeName">{{t.common.cancel}}</button>
          <button class="btn primary" type="submit" :disabled="!name.trim() || duplicate || !!pendingKey">{{t.common.save}}</button>
        </footer>
      </form>
    </div>
  </section>
</template>
<style scoped src="./theme.css"></style>
