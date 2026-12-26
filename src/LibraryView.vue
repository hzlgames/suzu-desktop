<script setup lang="ts">
import {computed,ref} from 'vue'
import {Archive,Boxes,Check,ChevronRight,CircleAlert,Download,FileArchive,FolderOpen,FolderPlus,HardDrive,Info,PackageOpen,RefreshCw,Search,Shirt,X} from '@lucide/vue'
import {t,state,role,call,save,perform,scanBusy,pictures,importFeedback,equipped,navigate,ready,showPicker,type Model,type Scan} from './store'
import copy from '../resources/extra.json'
const c=t.library,g=t.looks.general
const term=ref('')
const details=ref<Model>()
const picked=computed(()=>state.value.models.filter(m=>(m.name+' '+m.label+' '+(m.version===2?'gbp '+g.old:'our notes '+g.new)).toLowerCase().includes(term.value.trim().toLowerCase())))
async function importAction(mode:'file'|'folder'|'scan'){
  await perform('library.'+mode,async()=>importFeedback(await call<Scan|null>('library.'+mode)))
}
function action(mode:'core'|'sdk'|'open'){
  return perform('library.'+mode,()=>call('library.'+mode))
}
async function activate(m:Model){
  if(!ready(m))return action('core')
  if(await save('look.bind',{id:m.id},t.extra.success)){
    details.value=undefined
    navigate('wardrobe')
  }
}
const coreTypes=[3,2] as const
</script>
<template>
<section class="view settings-content" data-view="library">
  <header class="view-header">
    <div><h1>{{c.title}}<span class="meta num">{{state.models.length}}</span></h1><p>{{c.desc}}</p></div>
    <div class="row">
      <button class="btn" @click="importAction('file')" :disabled="scanBusy"><FileArchive/>{{c.file}}</button>
      <button class="btn primary" @click="importAction('folder')" :disabled="scanBusy"><FolderPlus/>{{c.folder}}</button>
    </div>
  </header>
  <section class="scroller content">
    <div class="library-grid">
      <div class="stack">
        <div class="box import">
          <div class="row">
            <div class="disc"><PackageOpen :size="23"/></div>
            <div class="grow">
              <h3>{{scanBusy?t.extra.preparing:c.drop}}</h3>
              <p class="field-note">{{c.types}}</p>
            </div>
          </div>
          <div class="row btns">
            <button class="btn sm" @click="action('open')" :title="state.inbox"><FolderOpen/>{{c.open}}</button>
            <button class="btn sm plain" @click="importAction('scan')" :disabled="scanBusy"><RefreshCw :class="{spin:scanBusy}"/>{{c.scan}}</button>
          </div>
        </div>
        <div class="box stack">
          <h2 class="section-title"><HardDrive/>Live2D Core</h2>
          <div v-for="v in coreTypes" :key="v" class="row spread">
            <span class="engine">Cubism {{v===2?'2.1':'3 / 4 / 5'}}</span>
            <span class="pill" :class="state.cores[v]?'good':'warm'" :title="state.cores[v]"><span class="status-dot"></span>{{state.cores[v]?c.ready:c.missing}}</span>
          </div>
          <p class="field-note">{{c.engineHint}}</p>
          <div class="row wrap">
            <button class="btn sm" @click="action('core')"><Download/>{{c.engine}}</button>
            <button class="btn plain sm" @click="action('sdk')">{{c.sdk}}</button>
          </div>
          <p class="field-note">{{copy.legacy}}</p>
        </div>
        <div v-if="state.issues.length" class="hint warn"><CircleAlert/><div><p v-for="issue in state.issues" :key="issue">{{issue}}</p></div></div>
        <div class="hint"><Info/><div>{{copy.autoAdd}} {{c.auto}}</div></div>
      </div>
      <div class="stack catalog">
        <div class="row"><label class="search-field grow"><Search/><input v-model="term" :placeholder="g.search"><button v-if="term" @click="term=''"><X/></button></label>
          <button class="btn" @click="showPicker=true" :title="t.nav.switcher">{{role.name.slice(0,9)}} <ChevronRight/></button>
        </div>
        <div v-if="picked.length" class="list">
          <div v-for="m in picked" :key="m.id" class="entry row">
            <button class="row info grow" @click="details=m" :title="copy.openDetail">
              <div class="sample"><img v-if="pictures[m.id]" :src="pictures[m.id]"><Boxes v-else :size="19"/></div>
              <div class="grow">
                <b class="ellipsis">{{m.label}}</b>
                <span class="field-note">{{m.version===2?'MOC':'MOC3'}}　{{m.motions}} {{c.actions}} · {{m.expressions}} {{c.expression}}</span>
              </div>
              <CircleAlert v-if="m.warnings.length" :size="15" color="#ce8631"/>
              <ChevronRight :size="15"/>
            </button>
            <button class="btn sm" :class="{soft:m.id===equipped.modelId}" @click="activate(m)"><Check v-if="m.id===equipped.modelId"/><Shirt v-else/>
              {{!ready(m)?c.engine:m.id===equipped.modelId?c.used:role.looks.some(o=>o.modelId===m.id)?t.wardrobe.wear:c.bind}}
            </button>
          </div>
        </div>
        <div class="empty" v-else><Archive/>{{state.models.length?t.extra.noMatch:c.empty}}</div>
      </div>
    </div>
  </section>
  <div v-if="details" class="shade" @pointerdown.self="details=undefined" @keydown.esc="details=undefined">
    <section class="dialog" role="dialog">
      <header class="dialog-head"><span class="ellipsis">{{details.label}}</span><button class="icon" @click="details=undefined"><X/></button></header>
      <div class="row">
        <div class="sample large"><img v-if="pictures[details.id]" :src="pictures[details.id]"><Boxes v-else/></div>
        <div class="grow stack"><b>Cubism {{details.version===2?'2.1':'3+'}}</b>
          <div class="row wrap"><span class="pill">{{details.textures}} {{c.texture}}</span><span class="pill">{{details.motions}} {{c.actions}}</span><span class="pill">{{details.expressions}} {{c.expression}}</span></div>
          <p class="muted" style="overflow-wrap:anywhere">{{details.entry}}</p>
        </div>
      </div>
      <div class="hint" v-if="details.generated">{{c.repair}}</div>
      <div v-if="details.warnings.length" class="scroller hint warn"><div><p v-for="issue in details.warnings" :key="issue">{{issue}}</p></div></div>
      <div v-if="!ready(details)" class="hint warn">{{g.modelOff}}</div>
      <footer class="dialog-foot"><button class="btn" @click="details=undefined">{{t.common.back}}</button>
        <button class="btn primary" @click="activate(details)">{{ready(details)?t.wardrobe.wear:c.engine}}</button></footer>
    </section>
  </div>
</section>
</template>
<style scoped>
.library-grid{display:grid;grid-template-columns:minmax(282px,.79fr) minmax(338px,1.21fr);gap:24px;align-items:start}
.library-grid>.stack:first-child{position:sticky;top:0}
.import{background:linear-gradient(130deg,var(--light),var(--paper));border:1.5px dashed var(--focus)}
.import h3{font-size:14px;font-weight:600;line-height:1.6;margin-bottom:4px}
.disc{height:43px;width:43px;background:var(--card);color:var(--accent);border-radius:14px;display:grid;place-items:center;flex:none;align-self:flex-start}
.btns{margin-top:14px}
.spin{animation:spin 1s linear infinite}
.engine{font-size:13px;font-weight:650}
.entry{padding:12px 1px;gap:16px;border-bottom:1px solid var(--line)}
.info{min-width:0;text-align:left;gap:12px}
.info b{display:block;font-weight:580;font-size:14px;margin-bottom:3px}
.info>svg{color:var(--faint)}.info:hover{color:var(--accent)}
.sample{display:grid;place-items:center;flex:none;background:linear-gradient(135deg,var(--avatar),var(--card));width:52px;height:59px;border-radius:11px;color:var(--muted);overflow:hidden}
.sample img{width:100%;height:100%;object-fit:cover;object-position:center top}
.sample.large{width:118px;height:151px}
.entry>.btn{min-width:87px}.catalog>.row{position:sticky;top:0;background:var(--paper);padding-bottom:5px;z-index:1}
@media(max-height:670px){.library-grid>.stack:first-child{position:static}}
</style>
