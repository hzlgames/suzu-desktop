<script setup lang="ts">
import {ref,computed,watch} from 'vue'
import {AppWindow,Check,FolderOpen,Hand,Keyboard,Monitor,Palette,RotateCcw,ShieldCheck} from '@lucide/vue'
import {state,t,navigate,save,perform,call,signal,type Desktop} from './store'
import themeCopy from '../resources/theme.json'
import Toggle from './Toggle.vue'
import SubtitleSelect from './SubtitleSelect.vue'
import floating from '../resources/float.json'
import c from '../resources/controls.json'
import extra from '../resources/extra.json'
import studio from './art/studio.svg'
import evening from './art/evening.svg'
const settings=computed(()=>state.value.desktop)
const size=ref(settings.value.size)
const s=t.settings
const dayParts=['daylight','evening','auto'] as const
const minutes=[0,1,3,5,10,15,30,60]
const items=[
  {key:'front',label:s.front,hint:s.frontHint},
  {key:'pass',label:s.pass,hint:s.passHint},
  {key:'locked',label:s.lock,hint:c.lockTip},
  {key:'portrait',label:floating.mode,hint:floating.compact},
  {key:'toolbar',label:floating.toolbar,hint:floating.toolbarHint},
  {key:'eco',label:c.perf,hint:c.perfTip}
] as const
const actions=[
  {key:'follow',label:s.follow,hint:s.followHint},
  {key:'bubble',label:s.bubble,hint:s.bubbleHint},
  {key:'quiet',label:s.quiet,hint:s.quietHint}
] as const
function apply(key:keyof Desktop,val:number|string|boolean){save('desktop',{[key]:val})}
watch(()=>settings.value.size,v=>size.value=v)
</script>
<template>
<section class="view settings-content" data-view="settings">
  <header class="view-header">
    <div><h1>{{s.title}}</h1><p>{{s.desc}}</p></div>
    <div class="row">
      <button class="btn" data-theme-open :title="themeCopy.toTheme" @click="navigate('theme')"><Palette/>{{t.nav.theme}}</button>
      <button class="btn" :title="t.looks.general.resetHint" @click="signal('recover')"><RotateCcw/>{{t.extra.resetWindow}}</button>
    </div>
  </header>
  <div class="scroller content">
    <div class="settings-grid">
      <div class="config-column">
        <div class="box">
          <h2 class="section-title"><Monitor/>{{c.visual}}</h2>
          <div class="backgrounds">
            <button :class="{active:settings.background===mode}" v-for="mode in dayParts" :key="mode" :data-sky="mode" @click="apply('background',mode)">
              <div class="sky"><img :src="mode==='evening'?evening:studio">
                <img v-if="mode==='auto'" :src="evening"><Check v-if="settings.background===mode"/></div>
              {{c[mode]}}
            </button>
          </div>
          <p class="field-note">{{c.backgroundHint}}</p>
          <div class="switch-row">
            <div><h4>{{t.extra.visibility}}</h4><p class="field-note">{{c.visibleTip}}</p></div>
            <Toggle :checked="state.visible" :label="t.extra.visibility" @change="signal('show',$event)"/>
          </div>
          <label class="range-field">
            <div class="row spread"><h4>{{s.scale}}</h4><span class="pill num">{{size}} px</span></div>
            <input type="range" :aria-label="s.scale" min="145" max="650" step="1" v-model.number="size" @change="apply('size',size)">
          </label>
          <div class="switch-row" v-for="item in items" :key="item.key">
            <div><h4>{{item.label}}</h4><p class="field-note">{{item.hint}}</p></div>
            <Toggle :checked="settings[item.key]" :label="item.label" @change="apply(item.key,$event)"/>
          </div>
        </div>
        <div class="box stack">
          <h2 class="section-title"><ShieldCheck/>{{c.privacy}}</h2>
          <p class="muted">{{c.privacyNote}}</p>
          <button class="btn" @click="perform('data',()=>call('data.open'))"><FolderOpen/>{{c.data}}</button>
          <p class="field-note">{{t.extra.title}} · {{state.version}} · {{extra.personal}}<br>{{t.looks.general.dev}}</p>
        </div>
      </div>
      <div class="config-column">
        <div class="box">
          <h2 class="section-title"><Hand/>{{c.actions}}</h2>
          <SubtitleSelect/>
          <div class="switch-row" v-for="item in actions" :key="item.key">
            <div><h4>{{item.label}}</h4><p class="field-note">{{item.hint}}</p></div>
            <Toggle :checked="settings[item.key]" :label="item.label" @change="apply(item.key,$event)"/>
          </div>
          <div class="switch-row">
            <div><h4>{{s.sleep}}</h4><p class="field-note">{{s.sleepHint}}</p></div>
            <select class="control" style="width:104px;flex:none" :aria-label="s.sleep" :value="settings.sleep" @change="apply('sleep',Number(($event.target as HTMLSelectElement).value))">
              <option v-for="num in minutes" :key="num" :value="num">{{num?num+' '+s.minute:s.off}}</option>
            </select>
          </div>
        </div>
        <div class="box">
          <h2 class="section-title"><AppWindow/>{{c.system}}</h2>
          <div class="switch-row">
            <div><h4>{{s.panel}}</h4><p class="field-note">{{c.autoHint}}</p></div>
            <Toggle :checked="settings.panel" :label="s.panel" @change="apply('panel',$event)"/>
          </div>
          <div class="switch-row" v-if="state.packaged">
            <div><h4>{{s.auto}}</h4><p class="field-note">{{s.autoHint}}</p></div>
            <Toggle :checked="settings.auto" :label="s.auto" @change="apply('auto',$event)"/>
          </div>
        </div>
        <div class="box stack">
          <h2 class="section-title"><Keyboard/>{{s.help}}</h2>
          <p class="muted">{{floating.start}}</p>
          <p class="field-note">{{extra.hotkeys.replace('{KEY}',state.platform==='darwin'?'⌘':'Ctrl')}}</p>
          <p class="field-note">{{s.tray}} {{floating.help}}</p>
          <button class="btn plain" @click="signal('quit')">{{t.nav.quit}} Suzu</button>
        </div>
      </div>
    </div>
  </div>
</section>
</template>
<style scoped>
.backgrounds{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:17px 0 9px}
.backgrounds button{font-size:12px;color:var(--muted);font-weight:540}
.backgrounds button.active{color:var(--accent);font-weight:640}
.sky{height:77px;position:relative;border-radius:12px;overflow:hidden;margin-bottom:7px}
.active .sky{box-shadow:0 0 0 2px var(--accent)}
.sky img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 46%}
.sky img+img{clip-path:polygon(62% 0,100% 0,100% 100%,38% 100%)}
.sky svg{position:absolute;bottom:6px;right:6px;background:var(--accent);color:var(--on-accent);border-radius:50%;padding:3px;height:20px;width:20px}
.range-field{display:flex;flex-direction:column;gap:12px;border-block:1px solid var(--line);padding:16px 0 19px}
.range-field h4{font-weight:560}
</style>
