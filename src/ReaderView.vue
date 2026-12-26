<script setup lang="ts">
import {computed,ref} from 'vue'
import {BookOpenText,Cable,Check,ChevronRight,Copy,FolderOpen,KeyRound,Link2Off,MessageCircleMore,MonitorPlay,Moon,Plug,RefreshCw,ShieldCheck,SlidersHorizontal,X} from '@lucide/vue'
import {call,navigate,perform,pendingKey,save,state,t,toast} from './store'
import Toggle from './Toggle.vue'
import w from '../resources/reader.json'
import icon from '../resources/brand.svg'
const web=computed(()=>state.value.reader)
const quiet=computed(()=>state.value.desktop.quiet)
const browserList=[{name:'Chrome',url:'chrome://extensions'},{name:'Edge',url:'edge://extensions'}]
const status=computed(()=>web.value.failed?w.bridgeFail:!web.value.live?w.generalHint:web.value.seen?w.recent:w.wait)
const busy=computed(()=>!!pendingKey.value)
const modal=ref<'disconnect'|'cloud'|''>('')
const ready=computed(()=>{
  const ai=state.value.ai
  return !!ai.model && ai.preset!=='offline' && (state.value.hasKey || ['localhost','127.0.0.1','[::1]'].includes(new URL(ai.base).hostname))
})
function change(key:string,value?:boolean|number){
  return perform('reader',async()=>{
    await call('reader.configure',{key,value})
    if(key==='register')await call('reader.open')
  },w.updated)
}
function confirm(){
  const key=modal.value
  modal.value=''
  change(key,true)
}
function copy(value:string){
  perform('copy',async()=>{await call('copy',value);toast(t.common.copied)})
}
</script>
<template>
<section class="view settings-content" data-view="reader" @keydown.esc="modal=''">
  <header class="view-header">
    <div><h1>{{w.nav}}</h1><p>{{w.intro}}</p></div>
    <button class="btn" @click="navigate('home')"><MessageCircleMore/>{{t.nav.home}}</button>
  </header>
  <div class="scroller content">
    <div class="settings-grid">
      <div class="config-column">
        <div class="link-card stack">
          <div class="row spread">
            <h2 class="section-title"><Cable/>{{w.bridge}}</h2>
            <span class="pill" :class="web.live?'good':'warm'"><i class="status-dot"/>{{web.live?w.connected:w.closed}}</span>
          </div>
          <div class="route" aria-hidden="true">
            <div class="mini-browser"><div class="dots"><i/><i/><i/></div>
              <div class="inner"><MonitorPlay/><div><i/><i/><i/></div></div>
            </div>
            <div class="route-line" :class="{complete:web.seen}"><span><component :is="web.seen?Check:ChevronRight"/></span></div>
            <img :src="icon">
          </div>
          <div class="status" :class="{failed:web.failed}" role="status">{{status}}</div>
          <p class="field-note">{{w.bridgeHint}}</p>
          <div class="row wrap">
            <button class="btn primary" data-reader="install" :disabled="busy" v-if="!web.live" @click="change('register')"><Plug/>{{w.install}}</button>
            <template v-else>
              <button class="btn primary" :disabled="busy" @click="perform('folder',()=>call('reader.open'))"><FolderOpen/>{{w.reveal}}</button>
              <button class="btn" :disabled="busy" @click="change('register')"><RefreshCw/>{{w.repair}}</button>
            </template>
            <button class="btn plain sm" v-if="web.enabled||web.failed" :disabled="busy" @click="modal='disconnect'"><Link2Off/>{{w.disconnect}}</button>
          </div>
        </div>
        <div class="box stack">
          <h2 class="section-title"><BookOpenText/>{{w.launchTitle}}</h2>
          <div class="step" v-for="(label,i) in [w.step1,w.step2,w.step3]" :key="label">
            <span>{{i+1}}</span><div class="grow"><p>{{label}}</p>
              <div class="row wrap" v-if="i===1">
                <button v-for="item in browserList" :key="item.name" class="btn sm soft" :title="item.url" @click="copy(item.url)">
                  <Copy/>{{w.copyAddress.replace('{NAME}',item.name)}}
                </button>
              </div>
            </div>
          </div>
          <p class="hint"><KeyRound/>{{w.shortcutHint}}</p>
        </div>
      </div>
      <div class="config-column">
        <div class="box">
          <h2 class="section-title"><SlidersHorizontal/>{{w.nav}}</h2>
          <div class="switch-row">
            <div><h4>{{w.ambient}}</h4><p class="field-note">{{w.ambientHint}}</p></div>
            <Toggle :checked="web.ambient" :disabled="busy" :label="w.ambient" @change="change('ambient',$event)"/>
          </div>
          <div v-if="quiet" class="quiet">
            <p class="hint warn"><Moon/>{{w.quietHint}}</p>
            <button class="btn sm" :disabled="busy" @click="save('desktop',{quiet:false})">{{w.unquiet}}</button>
          </div>
          <div class="switch-row">
            <div class="grow"><h4>{{w.frequency}}</h4><p class="field-note">{{w.cadenceHint}}</p></div>
            <select class="control" :disabled="busy" :aria-label="w.frequency" :value="web.minutes" @change="change('minutes',Number(($event.target as HTMLSelectElement).value))">
              <option v-for="n in [1,3,5,10,20]" :key="n" :value="n">{{n}} {{w.minute}}</option>
            </select>
          </div>
          <div class="switch-row">
            <div><h4>{{w.autoAi}}</h4><p class="field-note">{{w.autoHint}}</p></div>
            <Toggle :checked="web.cloud" :label="w.autoAi" :disabled="busy||!ready||!web.live" @change="$event ? modal='cloud' : change('cloud',false)"/>
          </div>
          <p class="hint" v-if="!ready||!web.cloud">{{state.current==='rana'?w.localHint:w.roleHint}}</p>
          <p class="hint" v-else>{{w.withAI}}</p>
          <button class="model" @click="navigate('connect')"><span class="ellipsis">{{ready?state.ai.model:w.configure}}</span><ChevronRight :size="15"/></button>
        </div>
        <div class="box stack">
          <h2 class="section-title"><MonitorPlay/>{{w.bili}}</h2>
          <p class="field-note">{{w.biliLong}}</p>
          <h2 class="section-title"><ShieldCheck/>{{w.privacy}}</h2>
          <p class="field-note">{{w.privacyHint}}</p>
        </div>
      </div>
    </div>
  </div>
  <div v-if="modal" class="shade" @click.self="modal=''">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-heading">
      <div class="dialog-head" id="confirm-heading">{{modal==='cloud'?w.consent:w.disconnect}}<button class="icon" @click="modal=''" :aria-label="w.close"><X/></button></div>
      <div v-if="modal==='cloud'" class="hint warn"><ShieldCheck/><div class="grow"><b>{{state.ai.model}} · {{state.ai.base}}</b><p>{{w.consentText}}</p></div></div>
      <p v-else class="muted">{{w.disconnectHint}}</p>
      <div class="dialog-foot">
        <button class="btn" @click="modal=''">{{w.cancel}}</button>
        <button class="btn" :class="modal==='cloud'?'primary':'danger'" data-reader="confirm" :disabled="busy" @click="confirm">
          {{modal==='cloud'?w.allow:w.disconnect}}
        </button>
      </div>
    </div>
  </div>
</section>
</template>
<style scoped>
.link-card{background:linear-gradient(145deg,var(--card),var(--mint));border-radius:var(--radius);border:1px solid var(--line);padding:20px}
.link-card .pill{background:var(--card)}
.route{display:flex;align-items:center;justify-content:center;gap:14px;padding-top:7px}
.mini-browser{width:94px;height:63px;background:var(--card);box-shadow:0 5px 12px #28553b12;border:1px solid var(--border);border-radius:11px}
.dots{display:flex;align-items:center;gap:3px;height:13px;padding-left:7px;border-bottom:1px solid var(--line)}
.dots i{border-radius:10px;width:4px;height:4px;background:var(--focus)}
.dots i:nth-child(2){background:var(--highlight)}
.inner{display:flex;align-items:center;justify-content:center;gap:8px;height:47px}
.inner svg{width:30px;height:30px;color:var(--accent)}
.inner i{display:block;border-radius:3px;width:29px;height:3px;background:var(--border);margin:4px 0}
.inner i:last-child{width:17px}
.route-line{display:grid;place-items:center;width:24%;height:1px;border-top:2px dotted var(--border);position:relative}
.route-line span{display:grid;place-items:center;border:1px solid var(--border);width:24px;height:24px;border-radius:50%;background:var(--card);color:var(--accent);position:absolute;top:-13px}
.route-line svg{width:14px;height:14px}
.route-line.complete span{background:var(--button);color:var(--on-button);border-color:transparent}
.route img{width:58px;filter:drop-shadow(0 5px 8px #20483414)}
.status{text-align:center;font-size:12px;font-weight:600;color:var(--deep)}
.status.failed{color:var(--red)}
.step{display:flex;align-items:flex-start;gap:12px;font-size:13px;line-height:1.8}
.step>span{display:grid;place-items:center;flex:none;background:var(--mint);border-radius:9px;color:var(--deep);font-weight:720;width:24px;height:24px}
.step .row{margin-top:8px}
.quiet{display:flex;align-items:flex-start;flex-direction:column;gap:6px;padding:11px 13px;border-radius:12px;background:var(--warn-bg)}
.quiet .hint{padding:0}
.quiet button{color:var(--warning);border-color:color-mix(in srgb,var(--warning) 30%,var(--paper));margin-left:24px}
select{width:94px;font-size:13px}
.model{display:flex;align-items:center;max-width:100%;font-size:12px;gap:5px;margin-top:13px;color:var(--accent)}
.hint b{display:block;overflow-wrap:anywhere;margin-bottom:6px}
@media(max-width:990px){.link-card{padding:16px}.link-card .btn{padding:7px 9px}}
</style>
