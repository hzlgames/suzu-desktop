<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { ArrowLeft, Check, ChevronRight, Eye, EyeOff, Pencil, RotateCcw, Search, X } from '@lucide/vue'
import { panelStage, rig } from './preview'
import type { Appearance, ModelPart } from './stage'
import { ancestors, describePart, opacity, togglePart } from './parts'
import DyePicker from './DyePicker.vue'

const look = defineModel<Appearance>({required:true})
const selected = defineModel<string>('selected',{required:true})
const props = defineProps<{overlaps:string[];fallback:boolean}>()
const source = computed(() => panelStage.value?.partPalette?.() || {})
const parts = computed(() => (rig.value?.parts || []).map(describePart).sort((a,b) => {
  const named = (id:string) => typeof look.value.partNames![id]==='string' ? 1 : 0
  return named(b.id)-named(a.id) || a.priority-b.priority
}))
const byId = computed(() => new Map(parts.value.map(p => [p.id,p])))
const active = computed(() => byId.value.get(selected.value))
const hits = computed(() => props.overlaps.filter(id=>byId.value.has(id)))
const query = ref(''), naming = ref(false), alias = ref('')
const filters = computed(() => ({ all:'全部', outfit:parts.value.some(p=>p.priority<2)?'服饰':'', hidden:'已隐藏', edited:'已调整' }))
const filter = ref<keyof typeof filters.value>('all')
const remembered = new Map<string, number | undefined>()
const container = ref<HTMLElement>()
const color = (id:string) => typeof look.value.partDyes![id] === 'string' ? look.value.partDyes![id] : undefined
const label = (id:string) => typeof look.value.partNames![id] === 'string' ? look.value.partNames![id] : byId.value.get(id)?.title || id
const parents = (p:ModelPart) => ancestors(p,byId.value)
const level = (p:ModelPart) => opacity(p,look.value.parts)
const blocked = (p:ModelPart) => parents(p).find(a => level(a)<=0)
const hidden = (p:ModelPart) => level(p)<=0 || !!blocked(p)
const edited = (p:ModelPart) => !!color(p.id) || typeof look.value.parts[p.id]==='number' || typeof look.value.partNames![p.id]==='string'
const raw = (p:ModelPart) => [p.name && p.name!==label(p.id) ? p.name : '',p.id].filter(Boolean).join(' · ')
const changed = computed(()=>[look.value.parts,look.value.partDyes!,look.value.partNames!].some(a=>Object.keys(a).length))
const filtered = computed(()=>{
  const q=query.value.toLowerCase().trim()
  return parts.value.filter(p=>{
    if(filter.value==='hidden' && !hidden(p))return false
    if(filter.value==='outfit' && p.priority>=2)return false
    if(filter.value==='edited' && !edited(p))return false
    return !q || [label(p.id),p.title,p.name,p.id].join(' ').toLowerCase().includes(q)
  })
})
let scroll=0
watch(selected, async (id,old)=>{
  naming.value=false
  const scroller=container.value?.parentElement
  if(!scroller)return
  if(!old)scroll=scroller.scrollTop
  await nextTick()
  scroller.scrollTop=id?0:scroll
})
function toggle(p:ModelPart){
  look.value.parts=togglePart(p,byId.value,look.value.parts,remembered)
}
function reset(id:string){
  delete look.value.parts[id]
  delete look.value.partDyes![id]
  delete look.value.partNames![id]
  remembered.delete(id)
}
function resetAll(){
  look.value.parts={}
  look.value.partDyes={}
  look.value.partNames={}
  remembered.clear()
}
function rename(){
  const name=alias.value.trim()
  if(name && name!==active.value?.title)look.value.partNames![selected.value]=name
  else delete look.value.partNames![selected.value]
  naming.value=false
}
function adjust(event:Event){
  remembered.delete(selected.value)
  look.value.parts[selected.value]=Number((event.target as HTMLInputElement).value)
}
</script>
<template>
  <section ref="container" class="part-view" data-view="parts">
    <template v-if="!active">
      <div class="part-head">
        <div class="row">
          <label class="search-field grow"><Search/><input v-model="query" placeholder="搜索部件、别名或 ID" aria-label="搜索部件">
            <button v-if="query" @click="query=''"><X/></button>
          </label>
          <button class="btn plain sm" :disabled="!changed" data-action="reset-parts" title="还原所有部件的显隐、颜色和别名" @click="resetAll"><RotateCcw/>还原部件</button>
        </div>
        <div class="row spread">
          <div class="segment">
            <button v-for="(name,id) in filters" v-show="name" :key="id" :data-part-filter="id" :class="{active:filter===id}" @click="filter=id">{{name}}</button>
          </div>
          <span class="field-note num">{{filtered.length}} / {{parts.length}}</span>
        </div>
      </div>
      <p class="field-note help" v-if="fallback">这套造型按模型图层调色。直接点左侧角色，给选中的图层起名后，它会排在列表前面。</p>
      <p class="field-note help" v-else>点眼睛切换显隐。点部件名或直接点左侧角色，可调色、改名和设置不透明度。</p>
      <article v-for="p in filtered" :key="p.id" class="param part-row row" :class="{off:hidden(p)}" :data-part="p.id">
        <button class="eye icon" :aria-label="(hidden(p)?'显示':'隐藏')+label(p.id)" :aria-pressed="!hidden(p)" data-action="toggle-part"
          :title="blocked(p)?'同时显示上级部件':hidden(p)?'显示':'隐藏'" @click="toggle(p)">
          <EyeOff v-if="hidden(p)"/><Eye v-else/>
        </button>
        <button class="row grow entry" @click="selected=p.id" data-action="edit-part">
          <i class="swatch" :class="{tinted:color(p.id)}" :style="{background:color(p.id)||source[p.id]}"></i>
          <span class="grow">
            <span class="row">
              <b class="ellipsis">{{label(p.id)}}</b>
              <small v-if="p.parentId" class="parent ellipsis">{{label(p.parentId)}}</small>
            </span>
            <small class="ellipsis original" :title="raw(p)">{{raw(p)}}</small>
          </span>
          <small class="status">{{blocked(p)?'上级隐藏':hidden(p)?'已隐藏':level(p)<1?Math.round(level(p)*100)+'%':edited(p)?'已调整':''}}</small>
          <ChevronRight :size="15"/>
        </button>
        <button v-if="edited(p)" class="icon sm" @click="reset(p.id)" title="还原此部件" data-action="reset-part"><RotateCcw/></button>
      </article>
      <div v-if="!filtered.length" class="empty">{{parts.length?'没有符合条件的部件':'模型没有可独立控制的部件。'}}
        <button v-if="parts.length" class="btn sm" @click="filter='all';query=''">查看全部</button>
      </div>
    </template>
    <div v-else class="stack detail" :key="selected" :data-current-part="selected">
      <div class="row spread">
        <button class="btn sm" data-action="back-parts" @click="selected=''"><ArrowLeft/>全部部件</button>
        <button class="btn sm plain" data-action="reset-part" :disabled="!edited(active)" @click="reset(selected)"><RotateCcw/>还原此部件</button>
      </div>
      <div class="row choices" v-if="hits.length>1">
        <span class="field-note">重叠部件</span>
        <button class="btn sm ellipsis" v-for="id in hits" :key="id" :class="{soft:selected===id}" @click="selected=id" :title="label(id)">{{label(id)}}</button>
      </div>
      <div class="box settings stack">
        <div class="row">
          <form v-if="naming" class="row grow" @submit.prevent="rename">
            <input class="control grow" v-model="alias" :placeholder="active.title" aria-label="部件别名" maxlength="40" @keydown.esc="naming=false">
            <button class="icon" title="确认别名"><Check/></button>
            <button class="icon" type="button" title="取消" @click="naming=false"><X/></button>
          </form>
          <div v-else class="grow">
            <div class="row">
              <h2 class="ellipsis">{{label(selected)}}</h2>
              <button class="icon sm" data-action="rename-part" title="设置造型内别名" @click="alias=look.partNames![selected]||'';naming=true"><Pencil/></button>
            </div>
            <small class="original ellipsis" :title="raw(active)">{{raw(active)}}</small>
          </div>
          <button class="btn sm" :class="{soft:!hidden(active)}" data-action="toggle-part" :aria-pressed="!hidden(active)" @click="toggle(active)">
            <template v-if="hidden(active)"><EyeOff/>已隐藏</template><template v-else><Eye/>已显示</template>
          </button>
        </div>
        <div class="row parent-row" v-if="active.parentId">
          <span class="field-note">{{blocked(active)?'随上级隐藏':'上级部件'}}</span>
          <button class="link ellipsis" @click="selected=active.parentId">{{label(active.parentId)}}</button>
        </div>
        <div class="row opacity">
          <label for="part-opacity">不透明度</label>
          <input class="grow" id="part-opacity" type="range" min="0" max="1" step=".01" :value="level(active)" @input="adjust">
          <span class="num">{{Math.round(level(active)*100)}}%</span>
          <button class="icon sm" title="恢复模型默认显隐" :disabled="!Object.hasOwn(look.parts,selected)" @click="delete look.parts[selected];remembered.delete(selected)"><RotateCcw/></button>
        </div>
      </div>
      <DyePicker v-if="source[selected]" :source="source[selected]" :color="color(selected)"
        @change="look.partDyes![selected]=$event" @reset="delete look.partDyes![selected]"/>
      <p class="field-note">{{source[selected]?'单独染色优先于快捷色区。共用贴图的细节可能一起变色。':'这个部件没有可单独染色的贴图。'}}隐藏图层可能露出空白。</p>
    </div>
  </section>
</template>

<style scoped>
.part-head{display:grid;gap:12px;background:var(--paper);position:sticky;top:0;z-index:1;padding:0 0 8px}
.segment button{font-size:12px;padding:6px 11px}
.help{padding:2px 0 10px}
.part-row{border-top:1px solid var(--line);gap:6px;min-height:60px}
.eye{color:var(--deep)}
.off .eye,.off .entry{color:var(--muted)}
.entry{text-align:left;min-height:59px;padding:7px;border-radius:10px}
.entry:hover{background:var(--light)}
.entry b{font-weight:590;font-size:14px}
.entry small,.original{font-size:11px;color:var(--muted);display:block}
.original{font-family:ui-monospace,monospace;margin-top:2px}
.parent{max-width:38%;background:var(--light);border-radius:5px;padding:2px 5px}
.status{white-space:nowrap}
.swatch{width:20px;height:20px;flex:none;border-radius:50%;background:var(--light);border:1px solid #35454b22}
.swatch.tinted{outline:2px solid var(--focus);outline-offset:2px}
.settings{padding:14px 18px;gap:10px}
.detail{gap:11px}
.detail h2{font-size:16px}
.choices{overflow-x:auto;gap:6px;padding-bottom:3px;white-space:nowrap}
.choices .btn{max-width:135px;display:block}
.opacity{font-size:12px}
.opacity input{min-width:50px}
.opacity span{width:39px;text-align:right}
.parent-row .link{color:var(--deep);font-size:12px;text-decoration:underline}
@media(max-width:990px){.segment button{padding-inline:7px}.part-row{gap:2px}.entry{gap:7px}}
</style>
