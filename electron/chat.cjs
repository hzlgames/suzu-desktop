'use strict'
const {randomUUID}=require('node:crypto')
const {assert,cut,limit}=require('./data.cjs')
const {ask,parseHeaders,messagesFor,ambientMessages,asideMessages,normalizeAi,normalizeEndpoint,localReply}=require('./dialogue.cjs')
const {asideIdeas}=require('../resources/personas/browse.json')
const floating=require('../resources/float.json')
const ui=require('../resources/ui.json')
function createChat({store,safeStorage,desktopCapturer,systemPreferences,shell,notify,ownSources=()=>[],keyTimeout=15000,onKeyAccess=()=>{},wantsJa=()=>store.state.desktop.bilingual||store.state.desktop.japaneseOnly}) {
  let job,shot,expiry,turn=0,saving=false
  const unlocking=new Map()
  let credentialRevision=0
  const choices=new Map()
  // Rotate subjects, never sentences or past conversations. The model chooses
  // whether to use the idea and writes both languages, expression and gesture.
  let ideas=[],lastIdea
  function nextIdea(){
    if(!ideas.length)ideas=asideIdeas.slice()
    let index=Math.floor(Math.random()*ideas.length)
    if(ideas[index]===lastIdea)index=(index+1)%ideas.length
    lastIdea=ideas.splice(index,1)[0]
    return lastIdea
  }
  const clearShot=()=>{turn++;shot=undefined;choices.clear();clearTimeout(expiry)}
  function busy(){return !!job || saving}
  function stop(){job?.abort();clearShot()}
  let lastSettingsOpen=-Infinity
  function checkVision(afterCapture=false) {
    assert(store.state.ai.preset!=='offline','OFFLINE')
    assert(store.state.ai.vision,'VISION')
    if(process.platform!=='darwin')return
    const permission=systemPreferences.getMediaAccessStatus('screen')
    // Let the first capture register Suzu with macOS before opening Settings.
    if(permission!=='denied' && permission!=='restricted' &&
       !(afterCapture && permission==='not-determined'))return
    const now=Date.now()
    if(now-lastSettingsOpen>2000){
      lastSettingsOpen=now
      // Keep the manual instructions available even if macOS rejects the URL.
      void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
        .catch(()=>{lastSettingsOpen=-Infinity})
    }
    throw Error('PERMISSION')
  }
  async function windowSources(width,height){
    try{return await desktopCapturer.getSources({types:['window'],thumbnailSize:{width,height}})}
    finally{checkVision(true)}
  }
  async function requestScreen(){
    checkVision()
    if(process.platform==='darwin' && systemPreferences.getMediaAccessStatus('screen')!=='granted'){
      try{await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1,height:1}})}
      finally{checkVision(true)}
    }
    return true
  }
  async function windows(){
    checkVision()
    clearShot()
    const owner=store.role.id,request=turn
    const sources=await windowSources(330,220)
    assert(request===turn && owner===store.role.id,'IMAGE')
    const ignored=new Set(ownSources())
    const list=[]
    for(const source of sources) {
      if(ignored.has(source.id) || source.thumbnail.isEmpty() || !source.name || source.name.startsWith('Suzu · ') || source.name==='Suzu 铃音')continue
      const id=randomUUID()
      choices.set(id,{id:source.id,owner})
      list.push({id,name:source.name.slice(0,170),image:source.thumbnail.toDataURL()})
      if(list.length===48)break
    }
    expiry=setTimeout(clearShot,180000)
    return list
  }
  async function choose(id) {
    checkVision()
    const target=choices.get(id)
    assert(target && target.owner===store.role.id,'IMAGE')
    const sources=await windowSources(1800,1400)
    const source=sources.find(s=>s.id===target.id)
    assert(source && !source.thumbnail.isEmpty() && choices.has(id) && target.owner===store.role.id && !ownSources().includes(source.id),'IMAGE')
    const bytes=source.thumbnail.toJPEG(87)
    assert(bytes.length && bytes.length<10*1024*1024,'IMAGE')
    clearShot()
    shot={id:randomUUID(),owner:store.role.id,bytes,base:store.state.ai.base,original:source.thumbnail,name:source.name,cropped:false}
    expiry=setTimeout(clearShot,300000)
    return currentShot()
  }
  function currentShot(){
    return {id:shot.id,image:'data:image/jpeg;base64,'+shot.bytes.toString('base64'),name:shot.name,cropped:shot.cropped}
  }
  function crop({id,rect}) {
    checkVision()
    assert(!busy(),'BUSY')
    assert(shot && shot.id===id && shot.owner===store.role.id && shot.base===store.state.ai.base,'IMAGE')
    let frame=shot.original
    if(rect){
      const {x,y,right,bottom}=rect
      assert([x,y,right,bottom].every(v=>Number.isFinite(v) && v>=0 && v<=1),'IMAGE')
      const {width,height}=frame.getSize()
      // Round inward. Anything just outside the selected area should stay local.
      const left=Math.ceil(x*width),top=Math.ceil(y*height)
      const w=Math.floor(right*width)-left,h=Math.floor(bottom*height)-top
      assert(w>=4 && h>=4,'IMAGE')
      frame=frame.crop({x:left,y:top,width:w,height:h})
    }
    const bytes=frame.toJPEG(87)
    assert(bytes.length && bytes.length<10*1024*1024,'IMAGE')
    shot={...shot,id:randomUUID(),bytes,cropped:!!rect}
    return currentShot()
  }
  // System access prompts can remain open indefinitely. Never block the
  // Electron main thread or let an abandoned read start a network request.
  async function vault(operation,signal){
    if(signal?.aborted)throw Error('CANCEL')
    let timer,cancel
    const end=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('KEY_WAIT')),keyTimeout)
      cancel=()=>reject(Error('CANCEL'))
      signal?.addEventListener('abort',cancel,{once:true})
    })
    try{return await Promise.race([operation(),end])}
    finally{
      clearTimeout(timer)
      signal?.removeEventListener('abort',cancel)
    }
  }
  async function keyFor(base){
    const encrypted=store.key(base)
    if(!encrypted)return ''
    // A macOS authorization panel may outlive a cancelled turn. Join the same
    // system operation instead of opening more prompts. No plaintext cache.
    const active=unlocking.get(base)
    if(active && active.encrypted.equals(encrypted))return active.task
    const entry={encrypted}
    entry.task=Promise.resolve().then(()=>safeStorage.decryptStringAsync(encrypted,base)).then(({result})=>{
      assert(typeof result==='string' && result,'KEY_RECOVER')
      return result
    }).catch(e=>{throw Error(e?.isTemporarilyUnavailable?'LOCKED':'KEY_RECOVER')})
      .finally(()=>{if(unlocking.get(base)===entry)unlocking.delete(base)})
    unlocking.set(base,entry)
    return entry.task
  }
  function headerText(ai,payload={}){
    if(ai.preset!=='custom')return ''
    if(payload.headers===undefined)return keyFor('headers:'+ai.base)
    parseHeaders(payload.headers)
    return payload.headers.trim()
  }
  function hasHeaders(base){
    try{return store.hasKey('headers:'+normalizeEndpoint(base))}catch{return false}
  }
  async function credentials(ai,signal,payload={}){
    assert(!signal?.aborted,'CANCEL')
    const raw=cut(payload.key,4096)
    const tracked=!raw && payload.headers===undefined && (store.hasKey(ai.base) || (ai.preset==='custom' && hasHeaders(ai.base)))
    // Track system failures independently of page focus. A Keychain prompt
    // can itself blur the page and cancel the original browser job.
    const revision=tracked?++credentialRevision:0
    const operation=Promise.all([raw || keyFor(ai.base),headerText(ai,payload)])
    const access=vault(()=>operation)
    if(tracked){
      const report=code=>{if(revision===credentialRevision)onKeyAccess(ai.base,code)}
      access.then(()=>report(''),error=>{
        report(error.message)
        // A completed system dialog can arrive after the UI timeout. Resume
        // future observations only. Never replay the timed-out turn or frame.
        if(error.message==='KEY_WAIT')operation.then(()=>report(''),()=>{}).catch(()=>{})
      }).catch(()=>{})
    }
    const [key,headerTextValue]=await (signal?vault(()=>access,signal):access)
    assert(!signal?.aborted,'CANCEL')
    return {key,headerText:headerTextValue}
  }
  async function unlock(){
    assert(!busy(),'BUSY')
    await credentials(store.state.ai)
    return true
  }
  async function configure(payload) {
    assert(!busy(),'BUSY')
    const ai=normalizeAi(payload.ai)
    const raw=payload.forget?'':cut(payload.key,4096)
    const custom=ai.preset==='custom' && payload.headers!==undefined
    const text=custom?headerText(ai,payload):''
    saving=true
    try{
      let secret=payload.forget?null:undefined,headers=custom?null:undefined
      if(raw || text){
        const encrypted=await vault(async()=>{
          try{
            assert(await safeStorage.isAsyncEncryptionAvailable(),'LOCKED')
            return await Promise.all([raw?safeStorage.encryptStringAsync(raw,ai.base):secret,
              text?safeStorage.encryptStringAsync(text,'headers:'+ai.base):headers])
          }catch{throw Error('LOCKED')}
        })
        ;[secret,headers]=encrypted
      }
      clearShot()
      store.configure(ai,secret,headers)
      credentialRevision++
      if(secret || headers)onKeyAccess(ai.base,'')
    }finally{saving=false}
  }
  function hasKey(base){try{return store.hasKey(normalizeEndpoint(base))}catch{return false}}
  async function test(payload){
    const ai=normalizeAi(payload.ai)
    return ask({ai,...await credentials(ai,undefined,payload),test:true,messages:[{role:'user',content:ui.connect.testMsg}]})
  }
  async function send({text,attachment,owner,excerpt=''},webTurn) {
    assert(!busy(),'BUSY')
    const role=store.role
    assert(owner===role.id,'INVALID')
    const ai=store.state.ai
    const mode=ai.preset==='offline'?'offline':'ai'
    // An extension photo belongs only to this turn. Never borrow or replace
    // an unrelated window attachment the user already has in the chat draft.
    let image=webTurn?.jpeg
    if(image)assert(mode==='ai' && ai.vision && !attachment && Buffer.isBuffer(image) && excerpt,'IMAGE')
    if(attachment){
      checkVision()
      assert(shot && shot.id===attachment && shot.owner===owner && shot.base===ai.base,'IMAGE')
      image=shot.bytes
    }
    assert(typeof text==='string' && text.length<=12000,'LIMIT')
    assert(typeof excerpt==='string' && excerpt.length<=20000,'LIMIT')
    excerpt=excerpt.trim()
    if(excerpt)assert(mode==='ai','OFFLINE')
    const input=limit(text.trim() || (excerpt?floating.askPage:image?ui.home.askImage:''),12000)
    const controller=new AbortController()
    job=controller
    try {
      let value
      if(mode==='offline') value=localReply(role,input)
      else {
        const onProgress=phase=>{
          if(job!==controller || controller.signal.aborted)return
          if(phase==='generating')webTurn?.accepted?.()
          notify('chatProgress',{phase,owner})
        }
        onProgress('credentials')
        const auth=await credentials(ai,controller.signal)
        assert(!controller.signal.aborted && store.role.id===owner,'CANCEL')
        const history=store.history(owner,undefined,ai.history)
        value=await ask({ai,...auth,onProgress,signal:controller.signal,recoverEmpty:!image && !excerpt,messages:messagesFor(role,history,input,image,excerpt,wantsJa('reply'),ai),
          onPreview:text=>notify('writing',{owner,text})})
      }
      assert(!controller.signal.aborted && store.role.id===owner,'CANCEL')
      store.append(owner,{text:input,image:!!image,answer:value.text,mode,excerpt:!!excerpt,emotion:value.emotion,ja:value.ja})
      if(attachment)clearShot()
      notify('reply',{owner,...value})
      return store.history(owner,undefined,2)
    } finally {
      if(job===controller)job=undefined
    }
  }
  async function ambient(excerpt,signal,scene,onProgress,repeated){
    assert(!busy(),'BUSY')
    const ai=store.state.ai
    const auth=await credentials(ai,signal)
    assert(!busy() && !signal?.aborted,'CANCEL')
    const role=store.role,bilingual=wantsJa('companion'),rana=role.id==='rana'
    const options={ai,...auth,signal,ambient:true,onProgress,allowAside:rana,bilingual}
    let value
    try{
      value=await ask({...options,messages:ambientMessages(role,excerpt,bilingual,scene,rana?nextIdea():'')})
    }catch(error){
      if(!rana || ai.preset!=='doubao' || !['BAD_REPLY','REPLY_EMPTY','REPLY_TRUNCATED'].includes(error.message))throw error
    }
    if(!rana || (value && !repeated?.(value.text)))return value
    assert(!busy() && !signal?.aborted && store.role.id===role.id,'CANCEL')
    const alternate=await ask({...options,asideOnly:true,messages:asideMessages(role,bilingual,nextIdea())})
    if(alternate?.kind!=='aside')throw Error('BAD_REPLY')
    return alternate
  }
  return {busy,send,ambient,windows,choose,crop,stop,clearShot,configure,test,hasKey,hasHeaders,unlock,requestScreen}
}
module.exports={createChat}
