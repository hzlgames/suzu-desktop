<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {ChevronsUpDown,MessageCircle,Shirt,Boxes,Settings2,BookHeart,Cable,Eye,EyeOff,Minus,Square,X,CheckCircle2,AlertCircle,FolderInput,BookOpenText,Palette} from '@lucide/vue'
import {t,navigate,showNew,showPicker,page,role,state,notice,isError,signal,perform,canChange,type Page} from './store'
import {reviewImport,review} from './catalog'
import TransferDialog from './TransferDialog.vue'
import {initPictures} from './preview'
import Showcase from './Showcase.vue'
import RolePicker from './RolePicker.vue'
import ChatView from './ChatView.vue'
import Wardrobe from './Wardrobe.vue'
import LibraryView from './LibraryView.vue'
import ProfileView from './ProfileView.vue'
import ConnectionView from './ConnectionView.vue'
import ReaderView from './ReaderView.vue'
import ThemeView from './ThemeView.vue'
import SettingsView from './SettingsView.vue'
import VoiceView from './VoiceView.vue'
import {AudioLines} from '@lucide/vue'
import brand from '../resources/brand.svg'
import './panel.css'

const items=[
  {id:'home',icon:MessageCircle},{id:'wardrobe',icon:Shirt},{id:'library',icon:Boxes},
  {id:'persona',icon:BookHeart},{id:'connect',icon:Cable},{id:'voice',icon:AudioLines},{id:'reader',icon:BookOpenText},{id:'theme',icon:Palette},{id:'settings',icon:Settings2}
] as const
const keys=[1,2,3,4,5,9,7,8,6]
const isMac=computed(()=>state.value.platform==='darwin')
const dragging=ref(false)
let depth=0
function allow(e:DragEvent){
  if(e.dataTransfer?.types.includes('Files')){
    e.preventDefault()
    e.dataTransfer.dropEffect='copy'
    return true
  }
}
async function drop(e:DragEvent){
  e.preventDefault()
  dragging.value=false;depth=0
  if(!e.dataTransfer?.files.length || !canChange())return
  const files=Array.from(e.dataTransfer.files)
  if(review.value.length)return
  navigate('library')
  const scan=await perform('drop',async()=>{
    const result=await window.suzu.drop(files)
    if(!result.ok)throw Error(result.error)
    return result.data
  })
  if(scan)await reviewImport(scan)
}
function shortcut(e:KeyboardEvent){
  if(e.key==='Escape'){
    if(showPicker.value||showNew.value){showPicker.value=showNew.value=false}
    else if(notice.value)notice.value=''
  }
  if(!e.metaKey && !e.ctrlKey)return
  if(document.querySelector('.shade'))return
  const key=Number(e.key)
  if(keys.includes(key)){e.preventDefault();navigate(items[keys.indexOf(key)].id as Page)}
  if(e.key===','){e.preventDefault();navigate('settings')}
}
onMounted(()=>{
  signal('ready')
  initPictures()
  window.addEventListener('keydown',shortcut)
  window.addEventListener('dragenter',e=>{if(allow(e)){depth++;dragging.value=true}})
  window.addEventListener('dragover',allow)
  window.addEventListener('dragleave',()=>{if(--depth<=0){depth=0;dragging.value=false}})
  window.addEventListener('drop',drop)
})
</script>
<template>
 <main class="panel" :class="{mac:isMac}">
  <div class="drag-bar"></div>
  <div class="win-controls" v-if="!isMac">
    <button :title="t.nav.minimize" @click="signal('min')"><Minus :size="14"/></button>
    <button :title="t.nav.restore" @click="signal('max')"><Square :size="11"/></button>
    <button :title="t.nav.close" @click="signal('close')"><X :size="15"/></button>
  </div>
  <nav class="rail">
    <button class="brand" @click="showPicker=true" :title="t.nav.switcher+' · '+role.name" :aria-label="t.nav.switcher+' · '+role.name"><img :src="brand"><span>切换角色<ChevronsUpDown :size="12"/></span></button>
    <template v-for="(tab,index) in items" :key="tab.id">
      <div class="rail-cut" v-if="index===3"></div>
      <div class="fill" v-if="tab.id==='settings'"></div>
      <button class="rail-link" :data-page="tab.id" :aria-current="tab.id===page?'page':undefined"
        :class="{chosen:tab.id===page}" @click="navigate(tab.id)" :title="t.nav[tab.id]+'  '+(isMac?'⌘':'Ctrl+')+keys[index]">
        <component :is="tab.icon" :size="21"/><span>{{t.nav[tab.id]}}</span>
      </button>
    </template>
    <div class="rail-cut"></div>
    <button class="rail-toggle" :class="{active:state.visible}" :title="state.visible?t.nav.hidePet:t.nav.showPet"
      :aria-label="state.visible?t.nav.hidePet:t.nav.showPet" @click="signal('show',!state.visible)">
      <Eye v-if="state.visible" :size="19"/><EyeOff v-else :size="19"/>
    </button>
  </nav>
  <div class="workspace">
    <Showcase v-if="page==='home'||page==='wardrobe'"/>
    <ChatView/>
    <Wardrobe v-if="page==='wardrobe'"/>
    <LibraryView v-if="page==='library'"/>
    <ProfileView v-if="page==='persona'"/>
    <ConnectionView v-if="page==='connect'" :key="state.current"/>
    <VoiceView v-if="page==='voice'" :key="state.current"/>
    <ReaderView v-if="page==='reader'"/>
    <ThemeView v-if="page==='theme'"/>
    <SettingsView v-if="page==='settings'"/>
  </div>
  <RolePicker/>
  <TransferDialog/>
  <div class="shade" v-if="dragging" style="pointer-events:none"><div class="dialog" style="align-items:center"><FolderInput :size="28"/>{{t.extra.drop}}</div></div>
  <Transition name="fade"><button v-if="notice" class="toast" :class="{error:isError}" role="status" @click="notice=''"><AlertCircle v-if="isError"/><CheckCircle2 v-else/>{{notice}}</button></Transition>
 </main>
</template>
