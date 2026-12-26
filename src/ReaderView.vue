<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue'
import {BookOpenText,Cable,Check,ChevronRight,Copy,Eye,FolderOpen,KeyRound,Link2Off,MessageCircleMore,MonitorPlay,Moon,Plug,RefreshCw,ShieldCheck,SlidersHorizontal,X} from '@lucide/vue'
import {call,help,listen,navigate,perform,pendingKey,save,state,t,toast,type ScreenApp} from './store'
import Toggle from './Toggle.vue'
import w from '../resources/reader.json'
import icon from '../resources/brand.svg'
const web=computed(()=>state.value.reader)
const quiet=computed(()=>state.value.desktop.quiet)
const browserList=[{name:'Chrome',url:'chrome://extensions'},{name:'Edge',url:'edge://extensions'}]
const status=computed(()=>web.value.failed?w.bridgeFail:!web.value.live?w.generalHint:web.value.seen?w.recent:w.wait)
const busy=computed(()=>!!pendingKey.value)
const modal=ref<'disconnect'|'cloud'|'screen'|''>('')
const publicWeb=ref(false)
const meter=computed(()=>web.value.interest)
const pulse=computed(()=>web.value.pulse)
const lastWeb=computed(()=>pulse.value.lastWeb)
const screen=computed(()=>web.value.screen)
const activity=computed(()=>w.screenState[screen.value.phase as keyof typeof w.screenState]||'')
const now=ref(Date.now())
const excerpt=ref('')
const image=ref('')
const apps=ref<ScreenApp[]>([])
const choice=ref('')
const availableApps=computed(()=>apps.value.filter(a=>!screen.value.excluded.some(ex=>ex.id===a.id)))
async function listApps(){
  await perform('apps',async()=>{
    apps.value=await call<ScreenApp[]>('reader.apps')
    choice.value=''
  })
}
function setException(app:ScreenApp|undefined,exclude:boolean){
  if(!app)return
  perform('exclude',async()=>{
    await call('reader.configure',{key:'excludeApp',value:{id:app.id,name:app.name,exclude}})
    choice.value=''
  })
}
const stopped=computed(()=>!web.value.ambient?w.paused:quiet.value?w.quietState:
  !state.value.visible||state.value.paused||!state.value.desktop.bubble?w.blocked:'')
const watching=computed(()=>!stopped.value && now.value-pulse.value.lastSeen<80000)
const waiting=computed(()=>screen.value.enabled?w.screenWait:web.value.live?w.awaitPage:w.standby)
const remaining=computed(()=>Math.ceil((pulse.value.until-Math.max(now.value,pulse.value.eventAt))/1000))
const cadence=computed(()=>{
  const duration=(percent:number)=>{
    const total=Math.round(web.value.minutes*60*percent/100)
    const minutes=Math.floor(total/60),seconds=total%60
    return [minutes?minutes+' '+w.minute:'',seconds?seconds+' '+w.second:''].filter(Boolean).join(' ')
  }
  const spread=web.value.spread
  return (spread?w.cadenceRange:w.cadenceFixed)
    .replace('{FROM}',duration(100-spread)).replace('{TO}',duration(100+spread))
})
const canInspect=computed(()=>!stopped.value && pulse.value.inspectUntil>now.value)
const problem=computed(()=>help[pulse.value.failure as keyof typeof help]||'')
const stamp=(at:number)=>new Date(at).toLocaleTimeString('zh-CN',{hour12:false})
const metrics=computed(()=>[
  [w.statsRead,pulse.value.stats.read],[w.statsCalls,pulse.value.stats.calls],[w.statsSpoken,pulse.value.stats.spoken]
])
let clock:number
function clear(){image.value=excerpt.value=''}
const unsubscribe=listen(kind=>{if(kind==='hidden')clear()})
function tick(){
  now.value=Date.now()
  if(document.hidden)clear()
}
onMounted(()=>{
  clock=window.setInterval(tick,1000)
  document.addEventListener('visibilitychange',tick)
})
onBeforeUnmount(()=>{
  unsubscribe()
  clearInterval(clock)
  document.removeEventListener('visibilitychange',tick)
})
watch([canInspect,()=>pulse.value.inspectUntil],clear)
async function inspectImage(){
  if(image.value){image.value='';return}
  const until=pulse.value.inspectUntil
  await perform('image',async()=>{
    const value=await call<string>('reader.image')
    if(!document.hidden && value && until===pulse.value.inspectUntil && canInspect.value)image.value=value
    else toast(w.expired)
  })
}
async function inspect(){
  if(excerpt.value){excerpt.value='';return}
  const until=pulse.value.inspectUntil
  await perform('inspect',async()=>{
    const value=await call<string>('reader.inspect')
    if(!document.hidden && value && until===pulse.value.inspectUntil && canInspect.value)excerpt.value=value
    else toast(w.expired)
  })
}
function scope(){
  publicWeb.value=!web.value.cloud||web.value.publicWeb
  modal.value='cloud'
}
const ready=computed(()=>{
  const ai=state.value.ai
  return !!ai.model && ai.preset!=='offline' && (state.value.hasKey || state.value.hasHeaders || ['localhost','127.0.0.1','[::1]'].includes(new URL(ai.base).hostname))
})
function change(key:string,value?:boolean|number){
  return perform('reader',async()=>{
    await call('reader.configure',{key,value,publicWeb:key==='cloud' && publicWeb.value})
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
        <div class="link-card stack pulse" data-reader="pulse">
          <div class="row spread">
            <h2 class="section-title"><Eye/>{{w.session}}</h2>
            <span class="pill" :class="watching?'good':'warm'"><i class="status-dot"/>{{watching?w.fresh:stopped?w.standby:waiting}}</span>
          </div>
          <div class="interest" data-reader="interest" :title="w.meterTip">
            <div class="row spread">
              <strong>{{w.interest}} <em>{{meter.value}}</em> / 100</strong>
              <span>{{meter.running?w.chance.replace('{N}',String(meter.chance)):w.meterPaused}}</span>
            </div>
            <div class="track" role="meter" :aria-label="w.interest" :aria-valuenow="meter.value" aria-valuemin="0" aria-valuemax="100">
              <i :style="{width:meter.value+'%'}"/>
            </div>
            <p>{{w.interestHint}}</p>
          </div>
          <div class="metrics">
            <div v-for="[label,count] of metrics" :key="label"><strong>{{count}}</strong>{{label}}</div>
          </div>
          <div class="phase" :data-phase="pulse.phase">
            <b role="status">{{stopped||(web.locked?w.screenState.keyPaused:pulse.step?w.step[pulse.step]:w.phase[pulse.phase])}}</b>
            <p v-if="!stopped && pulse.started">{{w.elapsed.replace('{N}',String(Math.max(0,Math.floor((now-pulse.started)/1000))))}}</p>
            <p v-else-if="!stopped && web.locked">{{w.unlockHint}}</p>
            <p v-else-if="!stopped && !pulse.eventAt">{{screen.enabled?w.observeHint:web.live?w.watchTip:w.noSources}}</p>
            <p v-else-if="!stopped">{{remaining>0?w.resting.replace('{N}',String(remaining)):w.readyNext}}</p>
            <p v-if="problem && !stopped" class="problem">{{problem}}</p>
          </div>
          <div v-if="pulse.eventAt" class="info">
            <span>{{stamp(pulse.lastRead||pulse.eventAt)}} · {{pulse.detail?w[pulse.detail]:w.lastRead}}</span>
            <span v-if="pulse.hasImage && pulse.detail!=='screen'">{{w.sourceImage}}</span>
            <span v-else-if="!pulse.hasImage && canInspect && pulse.detail!=='screen'">{{w.sourceText}}</span>
            <span v-if="pulse.latency">{{w.latency.replace('{N}',(pulse.latency/1000).toFixed(1))}}</span>
            <span v-if="pulse.stats.errors">{{w.statsErrors}} {{pulse.stats.errors}}</span>
            <span v-if="pulse.stats.stale">{{w.statsStale}} {{pulse.stats.stale}}</span>
          </div>
          <div v-if="lastWeb" class="web-receipt" data-reader="web-request">
            <div class="row spread">
              <span>{{w.lastWeb}} · {{stamp(lastWeb.at)}}</span>
              <strong><component :is="lastWeb.image?MonitorPlay:BookOpenText" :size="14"/>{{lastWeb.visualOnly?w.webPicture:lastWeb.image?w.webCombined:w.sourceText}}</strong>
            </div>
            <span>{{w.webTrigger[lastWeb.trigger]}}<template v-if="lastWeb.why"> · {{w.webSkip[lastWeb.why]}}</template></span>
          </div>
          <blockquote v-if="canInspect && pulse.lastReply && ['spoken','local','aside','fallback'].includes(pulse.phase)">{{pulse.lastReply}}</blockquote>
          <div v-if="canInspect" class="row wrap">
            <button v-if="pulse.hasImage" class="btn sm" data-reader="image" :aria-expanded="!!image" :disabled="busy" @click="inspectImage"><Eye/>{{image?w.hideImage:w.showImage}}</button>
            <button class="btn sm" data-reader="inspect" :aria-expanded="!!excerpt" :disabled="busy" @click="inspect"><BookOpenText/>{{excerpt?w.hideLast:w.showLast}}</button>
            <button class="btn sm plain" :disabled="busy" @click="perform('clear',()=>call('reader.forget'))">{{w.clearLast}}</button>
          </div>
          <img v-if="image && canInspect" class="last-screen" :src="image" :alt="w.showImage">
          <pre v-if="canInspect && excerpt" data-reader="excerpt">{{excerpt}}</pre>
        </div>
        <div class="box screen" data-reader="screen">
          <div class="row spread">
            <h2 class="section-title"><MonitorPlay/>{{w.screen}}</h2>
            <Toggle :checked="screen.enabled" :label="w.screen" :disabled="busy||!ready||!state.ai.vision||!screen.available"
              @change="$event ? modal='screen' : change('screen',false)"/>
          </div>
          <p class="field-note">{{!ready||!state.ai.vision?w.screenNeedsVision:screen.enabled?w.screenHint:w.screenOffHint}}</p>
          <div v-if="screen.enabled" class="screen-state">
            <b>{{screen.app?screen.app+' · ':''}}{{activity}}</b>
            <button v-if="screen.phase==='permission'" class="btn sm" @click="perform('permission',()=>call('reader.permission'))">{{w.screenCheck}}</button>
            <span>{{w.screenCalls}} {{screen.images}}</span>
          </div>
          <details v-if="screen.enabled||screen.excluded.length" class="apps" @toggle="($event.target as HTMLDetailsElement).open && listApps()">
            <summary>{{w.appList}} · {{screen.excluded.length}}</summary>
            <p class="field-note">{{w.appHint}}</p>
            <div class="row">
              <select class="control grow" v-model="choice" :aria-label="w.chooseApp">
                <option value="">{{availableApps.length?w.chooseApp:w.noApps}}</option>
                <option v-for="a in availableApps" :key="a.id" :value="a.id">{{a.name}} · {{a.id}}</option>
              </select>
              <button class="icon" :aria-label="w.refresh" @click="listApps"><RefreshCw/></button>
              <button class="btn sm" :disabled="busy||!choice" @click="setException(availableApps.find(a=>a.id===choice),true)">{{w.addApp}}</button>
            </div>
            <div class="row spread" v-for="a in screen.excluded" :key="a.id">
              <span class="ellipsis" :title="a.id">{{a.name}} · {{a.id}}</span>
              <button class="btn sm" :disabled="busy" @click="setException(a,false)">{{w.restoreApp}}</button>
            </div>
          </details>
        </div>
        <div class="link-card stack">
          <div class="row spread">
            <h2 class="section-title"><Cable/>{{w.bridge}}</h2>
            <span class="pill" :class="web.live?'good':'warm'"><i class="status-dot"/>{{web.live?w.connected:w.closed}}</span>
          </div>
          <div v-if="!web.live" class="route" aria-hidden="true">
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
        <details class="box instructions" :open="!web.live">
          <summary><span class="section-title"><BookOpenText/>{{w.launchTitle}}</span></summary>
          <div class="stack">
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
        </details>
      </div>
      <div class="config-column">
        <div class="box">
          <h2 class="section-title"><SlidersHorizontal/>{{w.together}}</h2>
          <div class="switch-row">
            <div><h4>{{w.ambient}}</h4><p class="field-note">{{w.ambientHint}}</p></div>
            <Toggle :checked="web.ambient" :disabled="busy" :label="w.ambient" @change="change('ambient',$event)"/>
          </div>
          <div class="switch-row">
            <div><h4>{{w.relaxed}}</h4><p class="field-note">{{web.relaxed?w.relaxedOn:w.relaxedOff}}</p></div>
            <Toggle :checked="web.relaxed" :disabled="busy" :label="w.relaxed" @change="change('relaxed',$event)"/>
          </div>
          <div v-if="quiet" class="quiet">
            <p class="hint warn"><Moon/>{{w.quietHint}}</p>
            <button class="btn sm" :disabled="busy" @click="save('desktop',{quiet:false})">{{w.unquiet}}</button>
          </div>
          <div v-if="web.locked && (web.cloud||screen.enabled)" class="quiet">
            <p class="hint warn"><KeyRound/>{{w.keyPaused}}</p>
            <button class="btn sm" :disabled="busy" @click="perform('unlock',()=>call('reader.unlock'))">{{pendingKey==='unlock'?w.unlocking:w.unlock}}</button>
          </div>
          <div class="switch-row">
            <div class="grow"><h4>{{w.frequency}}</h4><p class="field-note">{{w.cadenceHint}}</p></div>
            <select class="control" :disabled="busy" :aria-label="w.frequency" :value="web.minutes" @change="change('minutes',Number(($event.target as HTMLSelectElement).value))">
              <option v-for="n in [1,3,5,10,20]" :key="n" :value="n">{{n}} {{w.minute}}</option>
            </select>
          </div>
          <div class="switch-row">
            <div class="grow"><h4>{{w.spread}}</h4><p class="field-note" data-reader="cadence">{{cadence}}</p></div>
            <select class="control" :disabled="busy" :aria-label="w.spread" :value="web.spread" @change="change('spread',Number(($event.target as HTMLSelectElement).value))">
              <option v-for="(label,n) in w.spreads" :key="n" :value="n">{{label}}</option>
            </select>
          </div>
          <div class="switch-row">
            <div><h4>{{w.autoAi}}</h4><p class="field-note">{{w.autoHint}}</p></div>
            <Toggle :checked="web.cloud" :label="w.autoAi" :disabled="busy||!ready||!web.live" @change="$event ? scope() : change('cloud',false)"/>
          </div>
          <p class="hint" v-if="!ready||!web.cloud">{{state.current==='rana'?w.localHint:w.roleHint}}</p>
          <div v-else class="scope">
            <div class="row spread">
              <b data-reader="scope">{{web.publicWeb?w.scopePublic:w.scopeSelected}}</b>
              <button class="btn sm" :disabled="busy" @click="scope">{{w.scopeChange}}</button>
            </div>
            <p class="field-note">{{web.publicWeb?w.withPublic:w.withAI}}</p>
          </div>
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
      <div class="dialog-head" id="confirm-heading">{{modal==='screen'?w.screenConsent:modal==='cloud'?w.consent:w.disconnect}}<button class="icon" @click="modal=''" :aria-label="w.close"><X/></button></div>
      <template v-if="modal==='cloud'">
        <div class="hint warn"><ShieldCheck/><div class="grow"><b>{{state.ai.model}} · {{state.ai.base}}</b><p>{{w.consentText}}</p></div></div>
        <fieldset class="choices">
          <legend>{{w.scope}}</legend>
          <label v-for="option of [true,false]" :key="String(option)"><input type="radio" name="scope" v-model="publicWeb" :value="option">{{option?w.scopePublic:w.scopeSelected}}</label>
        </fieldset>
      </template>
      <div v-else-if="modal==='screen'" class="hint warn"><MonitorPlay/><div class="grow"><b>{{state.ai.model}} · {{state.ai.base}}</b><p>{{w.screenConsentText}}</p><p>{{w.browserHint}}</p></div></div>
      <p v-else class="muted">{{w.disconnectHint}}</p>
      <div class="dialog-foot">
        <button class="btn" @click="modal=''">{{w.cancel}}</button>
        <button class="btn" :class="modal!=='disconnect'?'primary':'danger'" data-reader="confirm" :disabled="busy" @click="confirm">
          {{modal==='screen'?w.screenConfirm:modal==='cloud'?w.allow:w.disconnect}}
        </button>
      </div>
    </div>
  </div>
</section>
</template>
<style scoped>
.link-card{background:linear-gradient(145deg,var(--card),var(--mint));border-radius:var(--radius);border:1px solid var(--line);padding:20px}
.link-card .pill{background:var(--card)}
.screen .section-title{margin:0}
.screen-state{display:flex;flex-wrap:wrap;gap:5px;justify-content:space-between;font-size:12px;color:var(--deep);margin-top:12px;background:var(--mint);border-radius:10px;padding:9px 12px}
.screen>.field-note,.apps .row{margin-top:9px}
.interest{display:grid;gap:8px;font-size:12px;color:var(--muted)}
.interest strong{font-size:13px;color:var(--deep);font-variant-numeric:tabular-nums}
.interest em{font:inherit;font-size:18px;margin-left:4px;color:var(--accent)}
.interest .track{border-radius:20px;height:7px;background:color-mix(in srgb,var(--accent) 12%,transparent);overflow:hidden}
.interest .track i{display:block;height:100%;border-radius:inherit;background:var(--accent);transition:width .45s ease}
.interest p{line-height:1.65}
.pulse blockquote{margin:0;border-left:3px solid var(--accent);font-size:14px;color:var(--deep);padding:2px 10px;line-height:1.6}
.web-receipt{display:grid;gap:4px;font-size:12px;color:var(--muted);padding:10px 12px;background:var(--card);border:1px solid var(--line);border-radius:11px;line-height:1.5;font-variant-numeric:tabular-nums}
.web-receipt .row{flex-wrap:wrap;gap:4px 10px}
.web-receipt strong{display:inline-flex;align-items:center;gap:5px;color:var(--deep)}
.last-screen{display:block;width:100%;height:auto;max-height:42vh;object-fit:contain;border-radius:10px}
.apps{margin-top:12px;font-size:13px}
.apps summary{cursor:pointer;color:var(--deep);font-weight:650}
.apps select{min-width:0}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);text-align:center;font-size:12px;color:var(--muted)}
.metrics div+div{border-left:1px solid var(--border)}
.metrics strong{display:block;font-size:25px;font-variant-numeric:tabular-nums;color:var(--deep)}
.pulse .phase{font-size:14px;line-height:1.6}
.phase p,.info{margin-top:3px;color:var(--muted);font-size:12px}
.phase .problem{color:var(--red)}
.info{display:flex;gap:4px 12px;flex-wrap:wrap;font-variant-numeric:tabular-nums}
.pulse pre{font:inherit;font-size:12px;overflow:auto;max-height:170px;margin:0;padding:12px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;border-radius:10px;background:var(--card)}
.instructions summary{cursor:pointer;font-size:13px;color:var(--deep)}
.instructions summary .section-title{display:inline-flex;vertical-align:middle;margin:0 0 0 4px}
.instructions .stack{margin-top:14px}
.scope{font-size:13px;border-radius:12px;padding:11px;background:var(--mint)}
.scope .btn{flex:none}
.choices{border:0;padding:0;margin:18px 0 0;font-size:13px}
.choices legend{font-weight:650}
.choices label{margin-top:10px;display:flex;align-items:center;gap:8px;cursor:pointer}
.choices input{accent-color:var(--accent);margin:0}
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
select{width:122px;font-size:13px;flex-shrink:0}
.model{display:flex;align-items:center;max-width:100%;font-size:12px;gap:5px;margin-top:13px;color:var(--accent)}
.hint b{display:block;overflow-wrap:anywhere;margin-bottom:6px}
@media(max-width:990px){.link-card{padding:16px}.link-card .btn{padding:7px 9px}}
</style>
