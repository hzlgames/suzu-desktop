<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {Check,Heart,FolderOpen,Layers,Search,Shirt,Shuffle,Palette,Paintbrush,SlidersHorizontal,Type,X} from '@lucide/vue'
import {role,draft,equipped,t,pictures,modelOf,ready,navigate,save,swap,clone,type Outfit} from './store'
import {picId,inspecting,panelStage,rig,enqueue} from './preview'
import copy from '../resources/extra.json'
import themeCopy from '../resources/theme.json'
import Inspector from './Inspector.vue'
const g=t.looks.general
const items=computed(()=>role.value.looks.filter(o=>o.modelId!=='text'))
const search=ref('')
const selected=ref('all')
const starred=ref(false)
const found=computed(()=>items.value.filter(o=>{
  const m=modelOf(o)
  if(starred.value&&!o.favorite)return false
  if(selected.value==='saved' && o.id.startsWith('outfit-'))return false
  if(selected.value==='old' && m?.version!==2)return false
  if(selected.value==='new' && m?.version!==3)return false
  return [o.name,m?.name,m?.label].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
}))
watch(()=>role.value.id,()=>{selected.value='all';starred.value=false;search.value=''})
watch(found,looks=>enqueue(looks),{immediate:true})
const startTab=ref<'fit'|'dye'|'parts'>('fit')
function edit(tab:typeof startTab.value='fit'){
  if(!panelStage.value || !rig.value)return
  startTab.value=tab
  draft.value=clone(equipped.value)
  inspecting.value=true
}
function wear(item:Outfit){
  if(!ready(modelOf(item))){navigate('library');return}
  if(equipped.value.id===item.id)edit()
  else swap(item)
}
function shuffle(){
  const all=found.value.filter(o=>o.id!==equipped.value.id && ready(modelOf(o)))
  if(all.length)swap(all[Math.floor(Math.random()*all.length)])
}
function star(o:Outfit){save('look.favorite',{id:o.id})}
function colors(o:Outfit){return [...new Set([...Object.values(o.look.partDyes||{}),...Object.values(o.look.dyes||{})])].slice(0,6)}
</script>
<template>
  <Inspector v-if="inspecting && draft" :start-tab="startTab" />
  <section v-else class="view" data-view="wardrobe">
    <header class="view-header">
      <h1>{{t.wardrobe.title}}<span class="meta">{{items.length}} {{g.wardrobeLabel}}</span></h1>
      <div class="row">
        <button class="icon" data-theme-open :title="themeCopy.toTheme" :aria-label="t.nav.theme" @click="navigate('theme')"><Palette/></button>
        <button class="icon" :title="g.random" :aria-label="g.random" @click="shuffle" :disabled="found.length<2"><Shuffle/></button>
        <button class="btn" @click="navigate('library')" :title="t.library.title"><FolderOpen/>{{t.nav.library}}</button>
      </div>
    </header>
    <div class="filters stack">
      <div class="row">
        <label class="search-field grow"><Search/><input v-model="search" :placeholder="g.search"><button v-if="search" @click="search=''"><X/></button></label>
        <button class="btn sm dotted" :class="{soft:starred}" :aria-pressed="starred" @click="starred=!starred"><Heart :fill="starred?'currentColor':'none'"/>{{g.favorites}}</button>
      </div>
      <div class="row spread">
        <div class="segment">
          <button v-for="key in (['all','new','old','saved'] as const)" :key="key" :class="{active:selected===key}" :data-tab="key" @click="selected=key">{{g[key]}}</button>
        </div>
        <span class="field-note num">{{found.length}} / {{items.length}}</span>
      </div>
    </div>
    <div class="scroller content looks" :key="role.id+selected+starred">
      <div v-if="!found.length" class="empty">
        <Shirt/><p>{{items.length?t.extra.noMatch:copy.emptylooks}}</p>
        <button class="btn" @click="navigate('library')" v-if="!items.length">{{t.extra.install}}</button>
      </div>
      <div class="wardrobe-grid" v-else>
        <article class="look" v-for="outfit in found" :key="outfit.id" :class="{current:equipped.id===outfit.id}">
          <button class="wear" @click="wear(outfit)" :data-look="outfit.modelId" :aria-pressed="equipped.id===outfit.id"
            :title="outfit.name+' · '+(equipped.id===outfit.id?t.wardrobe.edit:t.wardrobe.wear)">
            <div class="mannequin" :class="{legacy:modelOf(outfit)?.version===2}">
              <img v-if="pictures[picId(outfit)]" :src="pictures[picId(outfit)]">
              <i class="spinner" v-else-if="ready(modelOf(outfit))"></i>
              <div class="pill warm" v-else>{{t.library.missing}}</div>
              <div class="color-link" v-if="role.modelThemes?.[outfit.modelId]" :title="themeCopy.overridden"><Palette :size="14"/></div>
              <div class="equipped" v-if="equipped.id===outfit.id"><Check :size="13"/></div>
              <div v-if="colors(outfit).length" class="dyed" title="已染色">
                <i v-for="color in colors(outfit)" :key="color" :style="{backgroundColor:color}"></i>
              </div>
            </div>
            <div class="caption"><span class="ellipsis">{{outfit.name}}</span>
              <small class="ellipsis">{{!outfit.id.startsWith('outfit-')?g.saved:modelOf(outfit)?.version===3?'Cubism 3+':'Cubism 2'}}</small>
            </div>
          </button>
          <button class="star icon sm" :class="{liked:outfit.favorite}" :title="outfit.favorite?g.unstar:g.favorite" @click="star(outfit)"><Heart :fill="outfit.favorite?'currentColor':'none'"/></button>
        </article>
      </div>
    </div>
    <footer class="bar spread">
      <button class="btn plain sm" @click="save('look.select',{id:'text'})" v-if="equipped.id!=='text'"><Type/>{{t.extra.clearStage}}</button>
      <button class="btn plain sm" @click="navigate('library')" v-else><FolderOpen/>{{t.extra.install}}</button>
      <div class="row">
        <button class="btn" @click="edit()" :disabled="!panelStage||!rig" data-action="inspect"><SlidersHorizontal/>{{t.wardrobe.edit}}</button>
        <button class="btn" @click="edit('parts')" :disabled="!panelStage||!rig" data-action="parts"><Layers/>部件</button>
        <button class="btn primary" @click="edit('dye')" :disabled="!panelStage||!rig" data-action="dye"><Paintbrush/>染色</button>
      </div>
    </footer>
  </section>
</template>
<style scoped>
@media(max-width:990px){.bar .row{gap:5px}.bar .btn{padding-inline:8px}}
.color-link{position:absolute;bottom:8px;right:8px;border-radius:50%;padding:5px;color:var(--accent);background:var(--card);box-shadow:var(--shadow)}
.dyed{position:absolute;left:8px;top:9px;display:flex;padding:3px 4px;border-radius:14px;background:var(--card);box-shadow:var(--shadow)}
.dyed i{width:11px;height:11px;border:1px solid var(--card);border-radius:50%}.dyed i+i{margin-left:-2px}
.filters{padding:0 var(--pad) 17px}
.dotted{height:38px;border-radius:11px}
.segment button{padding:6px 13px}
.wardrobe-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(137px,1fr));gap:14px 13px;padding-bottom:4px}
.look{position:relative;min-width:0;border:1px solid var(--line);overflow:hidden;border-radius:16px;transition:.2s border-color,.2s box-shadow}
.look:hover{box-shadow:0 3px 14px #3649300e;border-color:var(--focus)}
.look.current{border-color:var(--focus);box-shadow:0 0 0 1px var(--focus)}
.wear{display:block;min-width:0;width:100%;text-align:left}
.look .mannequin{height:clamp(122px,19.5vh,210px);background:linear-gradient(145deg,var(--mint),color-mix(in srgb,var(--highlight) 11%,var(--card)));position:relative;overflow:hidden;display:grid;place-items:center}
.mannequin.legacy{background:linear-gradient(145deg,var(--avatar),var(--light))}
.look:nth-child(3n+2) .mannequin{background:linear-gradient(160deg,color-mix(in srgb,var(--secondary) 18%,var(--paper)),var(--input))}
.look:nth-child(3n+3) .mannequin{background:linear-gradient(160deg,color-mix(in srgb,var(--highlight) 19%,var(--paper)),var(--card))}
.mannequin img{height:113%;position:absolute;top:1px;left:50%;transform:translateX(-50%);transition:height .32s cubic-bezier(.19,.88,.46,1)}
.look:hover .mannequin img{height:120%}
.caption{padding:9px 11px 10px;font-weight:570;font-size:13px;color:var(--ink)}
.caption span,.caption small{display:block}.caption small{margin-top:3px;font-size:10.5px;font-weight:730;color:var(--muted);letter-spacing:.45px}
.look.current .caption{background:var(--light);color:var(--deep)}
.equipped{position:absolute;bottom:8px;left:9px;background:var(--button);color:var(--on-button);width:20px;height:20px;border-radius:50%;display:grid;place-items:center;box-shadow:0 1px 3px #21382320}
.equipped svg{stroke-width:2.5}
.star{position:absolute;right:8px;top:8px;background:var(--card);border-radius:50%;color:var(--muted);box-shadow:0 1px 5px #30403612}
.star.liked,.star:hover{color:var(--favorite);background:var(--card)}
@media(max-width:1050px){.wardrobe-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.caption{font-size:12px}.segment button{padding:6px 10px}}
</style>
