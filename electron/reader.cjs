'use strict'
const {collectionOf}=require('./collections.cjs')
const fs=require('node:fs')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {createBridge,write}=require('./bridge.cjs')
const {topics}=require('../resources/personas/browse.json')
const ui=require('../resources/reader.json')
const {createObserver}=require('./observe.cjs')
const {different}=require('./screen.cjs')
const {createInterest}=require('./interest.cjs')
const {banks}=require('./personas.cjs')
const {createSmallTalk}=require('./smalltalk.cjs')
const localComments={
  mygo:['乐队里每个人喜欢的段落，会不会都不一样？','バンドの中でも、好きなところはみんな違うのかな？'],
  matcha:['你喜欢抹茶偏苦一点，还是偏甜一点？','抹茶は苦めが好き？ それとも甘め？'],
  guitar:['如果会弹吉他，你最想先学哪一首？','ギターが弾けたら、最初に何を弾きたい？'],
  practice:['练习的时候，最难的好像总是开头那几分钟。','練習って、最初の何分かが一番大変かも。'],
  live:['现场的话，你喜欢站前排吗？','ライブなら、前の方が好き？'],
  cat:['你会给路上遇到的猫起名字吗？','道で会った猫に、名前をつけたりする？'],
  art:['如果只能留一种颜色，你会挑哪一种？','一色だけ残すなら、何色にする？'],
  rain:['说到下雨，我喜欢雨点敲在窗子上的声音。','雨といえば、窓に当たる音が好き。'],
  night:['夜里好像更容易专心。','夜の方が集中できる気がする。']
}
const intervals=[1,3,5,10,20]
const spreads=[0,10,25,40]
const defaults={enabled:false,ambient:true,minutes:3,spread:25,grant:'',provider:'',publicWeb:false,relaxed:false,locked:false,screenProvider:'',excluded:[]}
const {analyze,similar,changedReading,fingerprint,digest,defaultTimeout}=require('./attention.cjs')
const ok=(code='')=>({ok:true,code})
const fail=(code='failed')=>({ok:false,code})
function decodePhoto(base64){
  // Only a single, bounded JPEG from the trusted extension popup.
  if(typeof base64!=='string' || base64.length>700000 || !base64.startsWith('/9j/'))return
  const bytes=Buffer.from(base64,'base64')
  if(bytes.length<32 || bytes.toString('base64')!==base64 || bytes.readUInt16BE(bytes.length-2)!==0xffd9)return
  return bytes
}
const matchTopic=text=>{
  const value=text.toLowerCase()
  return topics.find(t=>t.keys.some(key=>value.includes(key.toLowerCase())))
}
function readSettings(file){
  try{
    const value=JSON.parse(fs.readFileSync(file,'utf8'))
    return {enabled:value.enabled===true,ambient:value.ambient!==false,relaxed:value.relaxed===true,
      screenProvider:typeof value.screenProvider==='string'?value.screenProvider:'',
      excluded:Array.isArray(value.excluded)?value.excluded.filter(v=>typeof v?.id==='string' && typeof v?.name==='string').slice(0,300):[],
      minutes:intervals.includes(value.minutes)?value.minutes:3,
      spread:spreads.includes(value.spread)?value.spread:defaults.spread,
      locked:value.locked===true,publicWeb:value.publicWeb===true,grant:value.enabled===true && typeof value.grant==='string'?value.grant:'',provider:value.provider}
  }catch{return {...defaults}}
}
function createReader({store,chat,data,root,home,testRoot,notify,available,attach,popupColors,vision,now=Date.now,rhythmRandom=Math.random,chanceRandom=Math.random,smallTalkRandom=Math.random,bridgeFactory=createBridge}){
  const file=path.join(data,'browser-preferences.json')
  let state=readSettings(file)
  let revision=randomUUID(),seen=false,auto,questionInFlight,changing=false,failed=false,lastAuto=0,lastUser=0,lastLine
  const recent=new Map(),cancelled=new Map(),lines=new Map()
  const stats={read:0,calls:0,spoken:0,errors:0,stale:0}
  let previous,phase='waiting',eventAt=0,detail='',failure='',lastSeen=0,backoff=0,failures=0
  let inspectText='',inspectUntil=0,forgetTimer,started=0,latency=0,reconsider=0
  let invitation,candidate,clock,lastPoint=-1
  const interest=createInterest({now,tempo:rhythmRandom,draw:chanceRandom})
  const pools=new Map()
  function smallTalk(recent){
    const key=collectionOf(store.role)
    if(!pools.has(key))pools.set(key,createSmallTalk(smallTalkRandom,key))
    return pools.get(key)(recent)
  }
  const attempts=[]
  let inspectImage,lastPicture,lastReply='',lastRead=0,suspended=false,lastWeb=null
  function remember(excerpt,picture){
    inspectImage=picture?.jpeg
    lastRead=now()
    clearTimeout(forgetTimer)
    inspectText=excerpt.slice(0,2400)
    inspectUntil=now()+120000
    forgetTimer=setTimeout(clearPreview,120000)
    forgetTimer.unref?.()
  }
  function forget(){
    clearTimeout(forgetTimer)
    inspectText='';inspectImage=undefined;lastReply=''
    inspectUntil=0
  }
  function clearPreview(){forget();update()}
  function inspect(){
    return (state.enabled||state.screenProvider) && state.ambient && !store.state.desktop.quiet && now()<inspectUntil ? inspectText : ''
  }
  function previewImage(){
    return state.screenProvider && inspect() && inspectImage?'data:image/jpeg;base64,'+inspectImage.toString('base64'):''
  }
  function report(next,why=''){
    // A bubble and the cooldown it starts share one timestamp, even when
    // notifying the renderer or settling interest crosses a clock tick.
    eventAt=['spoken','local','aside','fallback'].includes(next)?lastAuto:now()
    phase=next;failure=why;update()
  }
  function reset(){
    stop()
    forget()
    recent.clear();lines.clear()
    previous=lastLine=lastPicture=undefined;lastReply='';lastRead=0
    lastAuto=lastUser=backoff=failures=reconsider=started=latency=eventAt=0
    candidate=undefined;lastWeb=null;interest.reset()
    attempts.length=0
    phase='waiting';detail=failure=''
  }
  const sessionKey=()=>digest(JSON.stringify([store.state.ai.preset,store.state.ai.base,store.state.ai.model,...(store.aiScope==='role'?[store.role.id]:[])]))
  const characterKey=()=>digest(JSON.stringify([store.role.id,store.role.prompt,store.role.notes,sessionKey(),
    store.state.ai.thinking,store.state.ai.output,store.state.desktop.bilingual,store.state.desktop.japaneseOnly,
    store.role.voice?.enabled,store.role.voice?.companion,store.role.voice?.language,store.role.voice?.mode]))
  let context=characterKey()
  const bridge=bridgeFactory({data,root,home,testRoot,handle})
  const enabledScreen=()=>!!(vision && state.screenProvider && state.screenProvider===sessionKey() && store.state.ai.vision)
  const webPhotos=()=>!!(state.grant && state.ambient && !suspended && !state.locked && enabledScreen() && vision.available())
  const observer=createObserver({vision,now,changed:()=>update(),seen:()=>observeActivity(),
    cancel:(id,why)=>{if(auto?.id===id)stop(true,why)},
    permission:()=>{void chat.requestScreen().catch(()=>{})},
    get:token=>({enabled:enabledScreen()&&!suspended,excluded:new Set(state.excluded.map(v=>v.id)),locked:state.locked,relaxed:state.relaxed,
      job:auto?.id,pending:auto?.picture?.key,playing:auto?.picture?.playing,reason:token && !matches(token)?'cancelled':commonReason(!!token)}),
    receive:picture=>ambient({id:randomUUID(),revision,excerpt:ui.screenSource+'  '+picture.name,kind:'screen'},picture,true)
  })
  function observeActivity(){
    lastSeen=now()
    if(['','cooling','busy'].includes(commonReason()))notify('observing',{owner:store.role.id})
    update()
  }
  function commit(next){
    write(file,JSON.stringify(next))
    state=next
  }
  function aiReady(){
    const ai=store.state.ai
    return ai.preset!=='offline' && !!ai.model && (chat.hasKey(ai.base) || (ai.preset==='custom' && chat.hasHeaders?.(ai.base)) ||
      ['localhost','127.0.0.1','[::1]'].includes(new URL(ai.base).hostname))
  }
  function track(){
    const paused=enabledScreen() && ['away','asleep','protected','excludedApp','permission'].includes(observer.status().phase)
    interest.sync(!!(state.ambient && !suspended && !paused && !state.locked && !store.state.desktop.quiet &&
      store.state.desktop.bubble && available()),state.minutes,state.spread)
    return interest.snapshot()
  }
  function snapshot(){
    const meter=track()
    return {interest:meter,invited:!!(invitation || auto?.invited),enabled:state.enabled,ambient:state.ambient,minutes:state.minutes,spread:state.spread,cloud:!!state.grant,
      locked:state.locked,publicWeb:!!state.grant && state.publicWeb,relaxed:state.relaxed,live:bridge.live(),seen,failed,
      screen:{enabled:enabledScreen(),available:!!vision,excluded:state.excluded,...observer.status()},
      pulse:{phase,step:auto?.step||'',eventAt,detail,failure,lastSeen,started,latency,until:until(),inspectUntil,lastRead,hasImage:!!inspectImage,
        lastReply,lastWeb,stats:{...stats}}}
  }
  function update(){
    const current=snapshot()
    lastPoint=current.interest.value
    notify('reader',current)
  }
  function keyAccess(base,error){
    if(base!==store.state.ai.base || (!enabledScreen() && (!state.grant || state.provider!==sessionKey())))return
    const locked=['KEY_RECOVER','LOCKED','KEY_WAIT'].includes(error)
    if(state.locked===locked)return
    // Never re-prompt on a background timer, including after a restart.
    // A user-initiated unlock or successful manual chat clears the latch.
    if(!locked){
      backoff=failures=reconsider=0
      if(phase==='error' || phase==='cancelled'){phase='waiting';failure='';eventAt=0}
      if(enabledScreen())vision.interact?.()
    }
    const next={...state,locked}
    try{commit(next)}catch{state=next;failed=true}
    update()
  }
  function finish(job){
    if(job!==auto)return
    clearTimeout(job.timer)
    auto=undefined
    if(job.invited)notify('lookingNow',false)
    started=0
    job.wake?.()
  }
  function stop(explain=false,why=''){
    if(invitation)endInvite(explain?ui.lookChanged:'')
    if(!auto)return
    const job=auto
    finish(job)
    recent.delete(job.signature);previous=lastPicture=undefined
    job.controller.abort()
    if(explain && job.invited){
      const access=job.step==='credentials' && (!why || why==='protected')
      notify('readerError',why==='timeout'?ui.lookExpired:access?ui.lookUnlock:ui.lookChanged)
    }
    stats.stale++
    reconsider=0
    forget()
    report('cancelled')
  }
  function userAction(kind=''){
    stop()
    lastUser=now()
    track()
    interest.interact(kind)
    if(kind)vision?.interact?.()
    update()
  }
  function reason(requested=false){
    return !state.enabled || !bridge.live()?'unlinked':commonReason(requested)
  }
  function commonReason(requested=false){
    if(!state.ambient || suspended)return 'paused'
    if(store.state.desktop.quiet && !requested)return 'quietState'
    if(!available() || !store.state.desktop.bubble)return 'blocked'
    if(chat.busy() || auto || (invitation && !requested))return 'busy'
    if(!requested && now()<until())return 'cooling'
    return ''
  }
  // Only short courtesy gaps and a rolling background request budget.
  // The chosen pace controls how fast interest builds, never a speech timer.
  function recordAttempt(time){
    attempts.push(time)
    if(attempts.length>3)attempts.shift()
  }
  function until(){
    const retry=attempts.length?attempts.at(-1)+18000:0
    const budget=attempts.length===3?attempts[0]+90000:0
    return Math.max(lastAuto?lastAuto+34000:0,lastUser?lastUser+8500:0,reconsider,backoff,retry,budget)
  }
  function status(token,browser){
    const requested=matches(token,browser)
    const ai=aiReady(),why=token && !requested?'cancelled':reason(requested)
    return {...ok(),ai,model:ai?store.state.ai.model:'',revision,localTopics:true,rana:collectionOf(store.role)==='rana',
      grant:ai && state.provider===sessionKey()?state.grant:'',publicWeb:!!state.grant && state.publicWeb,reason:why,
      locked:state.locked,screen:enabledScreen()&&!state.locked,relaxed:state.relaxed,webPhotos:webPhotos(),lastWeb,phase,detail,eventAt,minutes:state.minutes,
      interest:track(),invited:!!(invitation || auto?.invited),latency,stats:{...stats},retry:why==='cooling'?until()-now()+500:0}
  }
  function idle(){
    if(commonReason() || (lastSeen && now()-lastSeen<80000) || enabledScreen() || state.locked)return false
    track()
    if(!interest.consider()){reconsider=now()+18000;update();return false}
    interest.settle(true)
    lastAuto=now()
    update()
    return true
  }
  // A click creates a short-lived, single-use ticket. A page-provided flag
  // alone can never bypass probability, waiting time or foreground checks.
  function matches(token,browser){
    return !!(invitation && token && token===invitation.id && invitation.revision===revision &&
      (!browser || !invitation.browser || invitation.browser===browser))
  }
  function endInvite(text=''){
    if(!invitation)return
    clearTimeout(invitation.timer)
    clearTimeout(invitation.retry)
    invitation=undefined
    notify('lookingNow',false)
    if(text)notify('readerError',text)
    update()
  }
  async function invite(){
    if(invitation || auto?.invited)return
    if(auto)stop()
    const why=commonReason(true)
    if(why || state.locked){
      notify('readerError',state.locked?ui.keyPaused:ui[why]||ui.lookBusy)
      return
    }
    if(!enabledScreen() && (!state.enabled || !bridge.live())){
      notify('readerError',ui.lookOff)
      return
    }
    const id=randomUUID()
    const request=invitation={id,revision}
    request.timer=setTimeout(()=>{if(invitation===request)endInvite(ui.lookTimeout)},6500)
    request.timer.unref?.()
    vision?.interact?.()
    notify('lookingNow',true)
    update()
    try{
      if(enabledScreen()){
        const scene=await vision.context(new Set(state.excluded.map(v=>v.id)),false,state.relaxed,true)
        if(!matches(id))return
        if(scene.reason){
          if(scene.reason==='permission')void chat.requestScreen().catch(()=>{})
          return endInvite(ui.screenState[scene.reason]||ui.lookUnavailable)
        }
        if(!scene.browser){
          const picture=await observer.forDesktop(scene,id)
          if(!matches(id))return
          if(!picture)return endInvite(ui.lookUnavailable)
          if(picture.reason)return endInvite(picture.reason==='self'?ui.lookChanged:ui.screenState[picture.reason]||ui.lookUnavailable)
          const answer=ambient({id,revision,invited:true,excerpt:ui.screenSource+'  '+picture.name,kind:'screen'},picture,true)
          if(!answer.ok && matches(id))endInvite(ui.lookUnavailable)
          return
        }
        request.browser=/^(com\.microsoft\.edgemac|msedge\.exe)/.test(scene.id)?'edge':'chrome'
      }
      // Give an extension reconnecting after a desktop restart one brief
      // chance to collect this click. Never retry a delivered ticket.
      const dispatch=()=>state.enabled && bridge.live() && bridge.invite?.(request.browser,id)
      if(!dispatch()){
        request.retry=setTimeout(()=>{
          if(matches(id) && !dispatch())endInvite(ui.lookExtension)
        },1800)
        request.retry.unref?.()
      }
    }catch{if(matches(id))endInvite(ui.lookUnavailable)}
  }
  function sync(){
    if(characterKey()!==context){
      context=characterKey()
      revision=randomUUID()
      reset()
    }
    if(state.screenProvider && (!enabledScreen() || !aiReady())){
      reset()
      commit({...state,screenProvider:'',locked:state.locked && !!state.grant})
    }
    if(state.grant && (state.provider!==sessionKey() || !aiReady())){
      stop()
      commit({...state,grant:'',provider:'',publicWeb:false,locked:false})
      update()
    }
    if(!available() || !store.state.desktop.bubble || (store.state.desktop.quiet && !invitation && !auto?.invited)){stop();forget();lastPicture=undefined}
    observer.sync()
    track()
  }
  async function start(){
    try{sync();if(state.enabled)await bridge.start()}catch{failed=true}
    clearInterval(clock)
    clock=setInterval(()=>{if(track().value!==lastPoint)update()},2500)
    clock.unref?.()
    update()
  }
  function suspend(value){
    suspended=value
    vision?.sleep(value)
    if(value){stop();forget();lastPicture=undefined}
    observer.sync(true);update()
  }
  async function configure({key,value,publicWeb=false}={}){
    if(changing)throw Error('BUSY')
    changing=true
    try{
      if(key==='register'){
        await bridge.start(true)
        commit({...state,enabled:true})
        failed=false
      }else if(key==='disconnect'){
        stop()
        seen=false
        revision=randomUUID()
        reset()
        commit({...state,enabled:false,grant:'',provider:'',publicWeb:false,locked:state.locked && enabledScreen()})
        bridge.unregister()
        failed=false
      }else if(key==='ambient' && typeof value==='boolean'){
        if(!value){stop();forget();lastPicture=undefined}
        commit({...state,ambient:value})
      }else if(key==='relaxed' && typeof value==='boolean'){
        // Revoke outstanding page tickets and re-check the new rules. Site
        // overrides, model grants, existing pauses and user pacing survive.
        stop();forget()
        previous=lastPicture=candidate=undefined
        recent.clear()
        revision=randomUUID()
        commit({...state,relaxed:value})
        if(value)vision?.interact?.()
      }else if(key==='screen' && typeof value==='boolean'){
        if(value){
          if(!aiReady())throw Error('OFFLINE')
          if(!store.state.ai.vision || !vision)throw Error('VISION')
          if(!vision.available())await chat.requestScreen()
          if(!vision.available())throw Error('PERMISSION')
          vision.interact?.()
        }
        stop();forget();lastPicture=undefined
        revision=randomUUID()
        commit({...state,screenProvider:value?sessionKey():'',locked:state.locked && (value || !!state.grant)})
      }else if(key==='excludeApp' && typeof value?.id==='string' && value.id.trim() && value.id.length<=180 && typeof value.exclude==='boolean'){
        const id=value.id.toLowerCase()
        const excluded=state.excluded.filter(v=>v.id!==id)
        if(value.exclude){
          if(excluded.length>=300)throw Error('INVALID')
          excluded.push({id,name:typeof value.name==='string'?value.name.slice(0,80):id})
        }
        stop();forget();lastPicture=undefined
        revision=randomUUID()
        commit({...state,excluded})
      }else if(key==='cloud' && typeof value==='boolean'){
        if(value && (!aiReady() || !bridge.live()))throw Error('OFFLINE')
        reset()
        revision=randomUUID()
        commit({...state,grant:value?(state.grant||randomUUID()):'',provider:value?sessionKey():'',
          locked:(value||enabledScreen()) && state.locked,publicWeb:value && publicWeb===true})
      }else if(key==='minutes' && intervals.includes(value)){
        commit({...state,minutes:value})
      }else if(key==='spread' && spreads.includes(value)){
        commit({...state,spread:value})
      }else throw Error('INVALID')
    }catch(e){
      if(['OFFLINE','INVALID','VISION','PERMISSION'].includes(e.message))throw e
      failed=true
      if(!state.enabled)bridge.close()
      throw Error('BRIDGE')
    }finally{changing=false;observer.sync(true);update()}
    return snapshot()
  }
  function speak(value){
    if(value && available() && store.state.desktop.bubble){
      lastReply=value.text.slice(0,96)
      notify('companion',{owner:store.role.id,...value})
      return true
    }
    return false
  }
  function respond(value,automatic=true){
    if(!speak(value))return fail('blocked')
    if(automatic){
      lastAuto=now()
      lines.set(fingerprint(value.text),lastAuto)
      stats.spoken++
      interest.settle(true)
      reconsider=0
    }
    return ok('reacted')
  }
  const repeated=text=>lines.has(fingerprint(text))
  function local(text,automatic=false,invited=false){
    const topic=matchTopic(text)
    if(!topic)return ok('silent')
    const tag='topic:'+topic.id
    if(automatic && !invited && now()-(recent.get(tag)??-Infinity)<480000)return ok('silent')
    const pair=localComments[topic.id]
    const key=collectionOf(store.role), bank=banks[key]
    const local=bank?.stock[bank.persona.topics?.[topic.id]]
    const choices=bank?.observations[topic.id]||local|| (pair?[{text:pair[0],ja:pair[1]}]:[])
    const options=choices.filter(v=>v!==lastLine && (!automatic || invited || !repeated(v.text)))
    if(!options.length)return ok('silent')
    lastLine=options[Math.floor(Math.random()*options.length)]
    const result=respond({...lastLine,emotion:topic.emotion,gesture:topic.gesture},automatic)
    if(automatic && result.ok)recent.set(tag,lastAuto)
    return result
  }
  function valid(job){
    const allowed=job.desktop?enabledScreen():state.enabled && job.grant===state.grant
    return allowed && !suspended && auto===job && !job.controller.signal.aborted && job.revision===revision &&
      (!job.picture || enabledScreen()) && state.ambient && available() && store.state.desktop.bubble && (job.invited || !store.state.desktop.quiet) &&
      !chat.busy() && now()-job.time<defaultTimeout+10000
  }
  // A cloud answer is only a proposal. New extensions confirm the visible
  // document again before this can ever turn into a gesture or speech.
  function deliver(job){
    if(!valid(job)){if(auto===job)stop();return ok('cancelled')}
    finish(job)
    const {value,error,signature}=job
    if(error){
      stats.errors++
      failures++
      backoff=now()+Math.min(900000,30000*2**Math.min(5,failures-1))
      if(['AUTH','ARK_ACCESS','NO_KEY'].includes(error))backoff=now()+900000
      // Offline lines are only for an unavailable provider. They must never
      // be substituted for the model's own small talk on a quiet scene.
      const unavailable=['AUTH','ARK_ACCESS','RATE','HTTP','NO_KEY','KEY_RECOVER','KEY_WAIT','LOCKED','TIMEOUT','NET'].includes(error)
      const fallback=unavailable && collectionOf(store.role)?respond(smallTalk(repeated)):ok('silent')
      if(fallback.code!=='reacted'){recent.delete(signature);previous=lastPicture=undefined;reconsider=0}
      if(job.invited && fallback.code!=='reacted')notify('readerError',state.locked?ui.keyPaused:ui.lookFailed)
      report(fallback.code==='reacted'?'fallback':'error',error)
      return fallback
    }
    failures=backoff=0
    if(!value?.text?.trim() || (!collectionOf(store.role) && !job.invited && repeated(value.text))){
      interest.settle(false)
      if(job.invited)notify('readerError',ui.lookQuiet)
      report('silent');return ok('silent')
    }
    const result=respond(value)
    if(result.ok)report(value.kind==='aside'?'aside':'spoken')
    return result
  }
  function verify(m){
    const job=auto
    if(!job || !job.confirm || job.id!==m.id || m.revision!==revision || m.grant!==job.grant)return fail('soon')
    if(!valid(job)){stop();return ok('cancelled')}
    if(!job.ready){
      if(m.type!=='poll' || !m.wait || job.wake)return ok('pending')
      // Wake immediately when the model finishes. A bounded wait fits inside
      // both the local socket and the native messaging helper's deadlines.
      return new Promise(resolve=>{
        const timer=setTimeout(()=>job.wake?.(),3600)
        job.wake=()=>{
          clearTimeout(timer);job.wake=undefined
          resolve(auto!==job?ok('cancelled'):verify({...m,wait:false}))
        }
      })
    }
    if(m.type==='poll')return ok('ready')
    return deliver(job)
  }
  function ambient(message,picture,desktop=false){
    const {id,excerpt,grant,revision:expected}=message
    const invited=message.invited===true && matches(id,message.browser)
    if(message.invited && !invited)return fail('cancelled')
    const current=desktop?{reason:commonReason(invited)}:status(invited?id:undefined,message.browser)
    if(desktop && (!enabledScreen() || !picture))return fail('soon')
    if(current.reason)return {...fail(current.reason),retry:current.retry}
    if(typeof id!=='string'||!/^[a-f\d-]{36}$/i.test(id)||excerpt.length>2400)return fail()
    if(cancelled.has(id))return ok('silent')
    if(expected!==revision || (grant && grant!==current.grant))return fail('soon')
    const cloud=desktop||!!grant
    if(cloud && state.locked)return fail('keyPaused')
    const time=now()
    for(const [key,stamp] of recent)if(time-stamp>=1200000)recent.delete(key)
    for(const [key,stamp] of lines)if(time-stamp>=1800000)lines.delete(key)
    const frame=analyze(excerpt,message.kind)
    if(desktop){frame.page=picture.key;frame.detail='screen'}
    const signature=(picture?'picture:'+picture.key+':'+digest(picture.pixels):cloud?'ai:':'local:')+frame.signature
    stats.read++
    detail=frame.detail
    remember(excerpt,picture)
    const sameText=previous && previous.ai===cloud && similar(frame,previous)
    const samePicture=picture && lastPicture?.key===picture.key && !different(lastPicture.pixels,picture.pixels)
    if(!invited && (recent.has(signature) || (picture ? samePicture && (desktop || sameText) : sameText))){
      report('unchanged')
      return ok('silent')
    }
    const change=changedReading(frame,previous)
    const prior=candidate
    const novel=!prior || prior.page!==frame.page || !similar(frame,prior) ||
      (picture && (!prior.pixels || different(prior.pixels,picture.pixels)))
    if(novel)candidate={page:frame.page,signature:frame.signature,words:frame.words,pixels:picture?.pixels}
    track()
    interest.notice(novel,!!prior && prior.page===frame.page)
    notify('reading',{owner:store.role.id,kind:frame.detail,continuing:!!change})
    if(!invited && !interest.consider()){
      // A missed roll doesn't spend a request or mark the content as read.
      reconsider=time+18000
      report('notYet')
      return {...ok('waiting'),retry:18000}
    }
    if(invited){
      clearTimeout(invitation.timer)
      clearTimeout(invitation.retry)
      invitation=undefined
    }
    previous={page:frame.page,signature:frame.signature,words:frame.words,ai:cloud}
    lastPicture=picture?{key:picture.key,pixels:picture.pixels}:undefined
    recent.set(signature,time)
    if(recent.size>100)recent.delete(recent.keys().next().value)
    if(!cloud){
      const answer=local(excerpt,true,invited)
      if(invited){
        notify('lookingNow',false)
        if(answer.code!=='reacted')notify('readerError',ui.lookLocal)
      }
      report(answer.code==='reacted'?'local':'noTopic')
      return answer
    }
    started=time
    if(!invited)recordAttempt(time)
    latency=0
    const controller=new AbortController()
    const job=auto={id,invited,controller,signature,time,grant,revision,excerpt,desktop,step:'credentials',confirm:message.confirm===true,
      picture:picture && {key:picture.key,pixels:picture.pixels,captured:picture.captured,playing:picture.playing}}
    // If the service worker stops, no late answer may be displayed.
    job.timer=setTimeout(()=>{if(auto===job)stop(true,'timeout')},job.confirm || desktop?defaultTimeout+10000:25000)
    job.timer.unref?.()
    report('thinking')
    async function ready(value,error=''){
      if(auto!==job)return
      latency=job.requestAt!=null?now()-job.requestAt:0
      job.step='checking'
      update()
      if(job.picture){
        const relevant=await observer.relevant(job.picture,true).catch(()=>false)
        if(auto!==job)return
        if(!relevant){stop(true);return}
      }
      job.value=value;job.error=error;job.ready=true
      job.wake?.()
      if(!job.confirm)deliver(job)
    }
    const scene=message.confirm||desktop?{invited,web:!desktop,focus:desktop?'screen':change||frame.detail,continuing:!!change,
      jpeg:picture?.jpeg,app:picture?.name}:undefined
    function progress(step){
      if(auto!==job || controller.signal.aborted)return
      job.step=step
      if(step==='connecting'){
        stats.calls++
        if(job.requestAt==null)job.requestAt=now()
        else{
          job.retrying=true
          if(!invited)recordAttempt(now())
        }
      }
      // Record the request after the server accepts it, not just because a
      // frame is available locally. A missed interest roll never changes it.
      if(!desktop && !job.retrying && step==='generating'){
        const why=['form','comments','private'].includes(message.visualBlock)?message.visualBlock:
          !enabledScreen()?'off':message.visual?'unavailable':'extension'
        lastWeb={at:now(),trigger:invited?'eye':'auto',image:!!picture,visualOnly:message.kind==='visual',why:picture?'':why}
      }
      update()
    }
    chat.ambient(excerpt,controller.signal,scene,progress,repeated).then(value=>ready(value)).catch(err=>{
      const code=String(err?.message||'').split(' ')[0]
      if(code==='CANCEL' || code==='BUSY'){
        if(auto===job)stop(true)
        return
      }
      ready(null,['AUTH','ARK_ACCESS','RATE','HTTP','NO_KEY','KEY_RECOVER','KEY_WAIT','LOCKED','TIMEOUT','NET','BAD_REPLY','REPLY_EMPTY','REPLY_TRUNCATED','REPLY_FILTERED'].includes(code)?code:'NET')
    })
    return ok(job.confirm?'pending':'')
  }
  function manual(message){
    const {question,excerpt}=message
    if(typeof question!=='string'||question.length>2000)return fail()
    if(!available() || !store.state.desktop.bubble)return fail('blocked')
    let jpeg
    if(message.webImage!==undefined){
      if(!webPhotos() || message.grant!==state.grant || !['chrome','edge'].includes(message.browser))return fail('soon')
      jpeg=decodePhoto(message.webImage)
      if(!jpeg)return fail('pictureUnavailable')
    }
    userAction()
    const owner=store.role.id
    const text=question.trim()||ui.defaultQuestion
    const job=chat.send({owner,excerpt,text},{jpeg,accepted(){
      if(message.revision!==revision)return
      lastWeb={at:now(),trigger:'ask',image:!!jpeg,why:jpeg?'':'manual'}
      update()
    }})
    const current=questionInFlight={owner,text,image:!!jpeg}
    notify('browserQuestion',current)
    const waiting=setTimeout(()=>{if(store.role.id===owner && available())notify('browserWaiting',ui.draftQueued)},1000)
    job.then(entries=>{
      if(store.role.id===owner)notify('browserAnswer',{owner,entries})
    }).catch(err=>{
      if(err.message!=='CANCEL' && store.role.id===owner)notify('readerError',ui.failedChat)
    }).finally(()=>{
      clearTimeout(waiting)
      if(questionInFlight===current)questionInFlight=undefined
      if(store.role.id===owner){userAction('chat');notify('browserDone',{owner})}
    })
    return ok(jpeg?'sentPhoto':'sent')
  }
  async function handle(m){
    if(!state.enabled || !bridge.live())return fail('unlinked')
    if(!m || typeof m!=='object')return fail()
    if(!seen){seen=true;update()}
    if(m.type==='inviteSkipped'){
      if(matches(m.id,m.browser))endInvite(ui.lookProtected)
      return ok()
    }
    if(m.type==='ambient' || m.type==='status' || m.webImage!==undefined){
      const excluded=state.excluded.some(({id})=>m.browser==='edge'?
        /^(com\.microsoft\.edgemac|msedge\.exe)/.test(id):
        m.browser==='chrome' && /^(com\.google\.chrome|org\.chromium\.chromium|chrome\.exe)/.test(id))
      if(excluded){
        if(m.type!=='status')return fail('excludedApp')
        return {...status(),reason:'excludedApp',screen:false,webPhotos:false,grant:'',publicWeb:false,
          ...(m.popup && popupColors?{colors:popupColors()}:{})}
      }
    }
    if(m.type==='status' && m.watch===true){
      observeActivity()
    }
    if(m.type==='poll' || m.type==='deliver')return verify(m)
    if(m.type==='status')return m.popup===true && popupColors?{...status(),colors:popupColors()}:status(m.invite,m.browser)
    if(m.type==='cancel'){
      // An independent Native Messaging process can deliver cancellation
      // before its older ambient request reaches the socket.
      if(typeof m.id!=='string'||!/^[a-f\d-]{36}$/i.test(m.id))return fail()
      for(const [id,stamp] of cancelled)if(now()-stamp>30000)cancelled.delete(id)
      cancelled.set(m.id,now())
      if(cancelled.size>100)cancelled.delete(cancelled.keys().next().value)
      if(auto && m.id===auto.id)stop(true)
      if(matches(m.id,m.browser))endInvite(ui.lookChanged)
      return ok()
    }
    if(typeof m.excerpt!=='string'||!m.excerpt.trim()||m.excerpt.length>20000)return fail('empty')
    if(m.type==='ambient'){
      const token=m.invited===true && matches(m.id,m.browser)?m.id:undefined
      if(m.invited && (!token || m.confirm!==true))return fail('cancelled')
      let picture
      if(m.visual===true && m.confirm===true && m.grant && m.grant===state.grant && m.revision===revision &&
          enabledScreen() && !reason(!!token) && !cancelled.has(m.id)){
        picture=await observer.forBrowser(m.playing===true,m.browser,token).catch(()=>undefined)
      }
      if(m.kind==='visual' && !picture)return token?fail('unavailable'):ok('silent')
      return ambient(m,picture)
    }
    if(!['ask','react','draft'].includes(m.type))return fail()
    if(m.revision!==revision && !(m.type==='draft' && m.revision===undefined))return fail('soon')
    if(chat.busy())return fail('busy')
    if(m.type==='react'){
      if(!available() || !store.state.desktop.bubble)return fail('blocked')
      userAction('react')
      return local(m.excerpt)
    }
    if(!aiReady())return fail('offline')
    if(m.type==='draft'){
      userAction()
      const added=await attach({excerpt:m.excerpt,owner:store.role.id})
      return added?ok('attached'):fail('draftBusy')
    }
    return manual(m)
  }
  function close(){clearInterval(clock);observer.close();stop();forget();bridge.close()}
  return {start,invite,idle,configure,snapshot,inspect,previewImage,clearPreview,keyAccess,suspend,applications:()=>vision?.applications()||[],handle,close,sync,stop,userAction,folder:bridge.extension,pending:()=>questionInFlight}
}
module.exports={createReader,matchTopic,fingerprint}
