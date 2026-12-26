<script setup lang="ts">
import {ref,watch,nextTick} from 'vue'
import {Plus,X,Check,Upload,UserRound,Users} from '@lucide/vue'
import {t,state,role,save,call,showNew,showPicker,perform,canChange,page,navigate,modelOf,pictures} from './store'
import {avatarClass,enqueue,picId} from './preview'
const name=ref('')
const nameInput=ref<HTMLInputElement>()
const importing=ref(false)
watch(showPicker,visible=>{
  if(visible)enqueue(state.value.characters.map(c=>c.looks.find(o=>o.id===c.active)!))
})
watch(showNew,visible=>{
  if(visible){
    name.value=''
    showPicker.value=false
    nextTick(()=>nameInput.value?.focus())
  }
})
function close(){
  showNew.value=false
  showPicker.value=false
}
async function choose(id:string){
  if(id!==role.value.id && !canChange())return
  if(await save('role.select',{id}))close()
}
async function add(){
  if(!name.value.trim() || !canChange())return
  if(await save('role.add',{name:name.value})){close();navigate('persona')}
}
async function restore(){
  if(importing.value || !canChange())return
  importing.value=true
  const ok=await perform('import',()=>call<boolean>('role.import'))
  importing.value=false
  if(ok){close();if(page.value!=='persona')navigate('persona')}
}
</script>
<template>
 <Transition name="fade">
  <div v-if="showPicker||showNew" class="shade" @pointerdown.self="close" @keydown.esc="close">
    <section class="dialog" role="dialog" aria-modal="true">
      <header class="dialog-head"><div class="row"><Users :size="21"/>{{showNew?t.nav.newRole:t.nav.switcher}}</div><button class="icon" @click="close" :aria-label="t.nav.close"><X/></button></header>
      <template v-if="showNew">
        <form class="stack" @submit.prevent="add">
          <label class="field">{{t.persona.name}}<input ref="nameInput" class="control" :placeholder="t.persona.name" maxlength="32" v-model="name"></label>
          <p class="field-note">{{t.persona.roleTip}}</p>
          <footer class="dialog-foot"><button type="button" class="btn" @click="close">{{t.common.cancel}}</button><button class="btn primary" :disabled="!name.trim()">{{t.persona.create}}</button></footer>
        </form>
      </template>
      <template v-else>
        <p class="muted">{{t.persona.roleTip}}</p>
        <div class="scroller stack">
         <button class="profile-choice row" v-for="user in state.characters" :key="user.id" :class="{picked:role.id===user.id}" @click="choose(user.id)">
          <template v-for="o in user.looks.filter(o=>o.id===user.active)" :key="o.id">
            <div class="portrait" :class="avatarClass(modelOf(o))"><img v-if="pictures[picId(o)]" :src="pictures[picId(o)]"><UserRound v-else/></div>
          </template>
          <div class="grow"><strong class="ellipsis">{{user.name}}</strong><small class="ellipsis">{{user.roman||user.tagline||t.persona.custom}}</small></div>
          <Check v-if="user.id===role.id" :size="17"/>
         </button>
        </div>
        <footer class="dialog-foot"><button class="btn plain" @click="restore"><Upload/>{{t.extra.restore}}</button><button class="btn primary" @click="showNew=true"><Plus/>{{t.nav.newRole}}</button></footer>
      </template>
    </section>
  </div>
 </Transition>
</template>
<style>
.profile-choice{border-radius:15px;text-align:left;transition:background .15s;border:1px solid var(--line);padding:11px 14px;gap:14px}
.profile-choice.picked{background:var(--light);border-color:var(--focus);color:var(--deep)}
.profile-choice:hover{background:var(--light)}
.profile-choice strong,.profile-choice small{display:block}.profile-choice small{font-size:12px;color:var(--muted)}
.portrait{width:44px;height:44px;flex:none;border-radius:50%;background:var(--avatar);overflow:hidden;position:relative;display:grid;place-items:center;color:var(--accent)}
.portrait img{width:155%;max-width:none;position:absolute;top:0;left:50%;transform:translateX(-50%);height:auto}
.portrait.v2 img{width:125%}
.portrait.guitar img{width:188%;left:78%;top:-3%}
</style>
