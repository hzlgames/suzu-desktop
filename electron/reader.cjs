'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {createBridge,write}=require('./bridge.cjs')
const {topics}=require('../resources/personas/browse.json')
const ui=require('../resources/reader.json')
const intervals=[1,3,5,10,20]
const defaults={enabled:false,ambient:true,minutes:3,grant:'',provider:''}
const digest=s=>createHash('sha256').update(s).digest('hex')
const ok=(code='')=>({ok:true,code})
const fail=(code='failed')=>({ok:false,code})
const matchTopic=text=>{
  const value=text.toLowerCase()
  return topics.find(t=>t.keys.some(key=>value.includes(key.toLowerCase())))
}
function fingerprint(excerpt){
  // Moving playback clocks and changing counters are not new topics.
  return digest(excerpt.replace(/\d+(?::\d+){1,2}/g,'').replace(/\d+|\s/g,'').toLowerCase())
}
function readSettings(file){
  try{
    const value=JSON.parse(fs.readFileSync(file,'utf8'))
    if(value.enabled!==true)return {...defaults}
    return {enabled:true,ambient:value.ambient===true,
      minutes:intervals.includes(value.minutes)?value.minutes:3,
      grant:typeof value.grant==='string'?value.grant:'',provider:value.provider}
  }catch{return {...defaults}}
}
function createReader({store,chat,data,root,home,testRoot,notify,available,attach,popupColors,now=Date.now,bridgeFactory=createBridge}){
  const file=path.join(data,'browser-preferences.json')
  let state=readSettings(file)
  let revision=randomUUID(),seen=false,auto,questionInFlight,changing=false,failed=false,lastAuto=0,lastUser=0,lastLine
  const recent=new Map(),cancelled=new Map()
  const sessionKey=()=>digest(JSON.stringify([store.state.ai.preset,store.state.ai.base,store.state.ai.model]))
  const characterKey=()=>digest(JSON.stringify([store.role.id,store.role.prompt,sessionKey()]))
  let context=characterKey()
  const bridge=bridgeFactory({data,root,home,testRoot,handle})
  function commit(next){
    write(file,JSON.stringify(next))
    state=next
  }
  function aiReady(){
    const ai=store.state.ai
    return ai.preset!=='offline' && !!ai.model && (chat.hasKey(ai.base) ||
      ['localhost','127.0.0.1','[::1]'].includes(new URL(ai.base).hostname))
  }
  function snapshot(){
    return {enabled:state.enabled,ambient:state.ambient,minutes:state.minutes,cloud:!!state.grant,
      live:bridge.live(),seen,failed}
  }
  const update=()=>notify('reader',snapshot())
  function stop(){
    auto?.controller.abort()
    auto=undefined
  }
  function userAction(){
    stop()
    lastUser=now()
  }
  function reason(){
    if(!state.enabled || !bridge.live())return 'unlinked'
    if(!state.ambient)return 'paused'
    if(store.state.desktop.quiet)return 'quietState'
    if(!available() || !store.state.desktop.bubble)return 'blocked'
    if(chat.busy() || auto)return 'busy'
    if(now()<until())return 'cooling'
    return ''
  }
  function until(){
    return Math.max(lastAuto?lastAuto+state.minutes*60000:0,lastUser?lastUser+35000:0)
  }
  function status(){
    const ai=aiReady(),why=reason()
    return {...ok(),ai,model:ai?store.state.ai.model:'',revision,rana:store.role.id==='rana',
      grant:ai && state.provider===sessionKey()?state.grant:'',reason:why,
      retry:why==='cooling'?until()-now()+500:0}
  }
  function sync(){
    if(characterKey()!==context){
      context=characterKey()
      revision=randomUUID()
      stop()
      recent.clear()
    }
    if(state.grant && (state.provider!==sessionKey() || !aiReady())){
      stop()
      commit({...state,grant:'',provider:''})
      update()
    }
    if(!available() || !store.state.desktop.bubble || store.state.desktop.quiet)stop()
  }
  async function start(){
    if(!state.enabled)return
    try{sync();await bridge.start()}catch{failed=true}
  }
  async function configure({key,value}={}){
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
        recent.clear()
        commit({...state,enabled:false,grant:'',provider:''})
        bridge.unregister()
        failed=false
      }else if(key==='ambient' && typeof value==='boolean'){
        if(!value)stop()
        commit({...state,ambient:value})
      }else if(key==='cloud' && typeof value==='boolean'){
        if(value && (!aiReady() || !bridge.live()))throw Error('OFFLINE')
        stop()
        commit({...state,grant:value?randomUUID():'',provider:value?sessionKey():''})
      }else if(key==='minutes' && intervals.includes(value)){
        commit({...state,minutes:value})
      }else throw Error('INVALID')
    }catch(e){
      if(['OFFLINE','INVALID'].includes(e.message))throw e
      failed=true
      if(!state.enabled)bridge.close()
      throw Error('BRIDGE')
    }finally{changing=false;update()}
    return snapshot()
  }
  function speak(value){
    if(value && available() && store.state.desktop.bubble){
      notify('companion',{owner:store.role.id,...value})
      return true
    }
    return false
  }
  function local(text){
    if(store.role.id!=='rana')return fail('roleHint')
    const topic=matchTopic(text)
    if(!topic)return ok('silent')
    const options=topic.lines.filter(v=>v!==lastLine)
    lastLine=options[Math.floor(Math.random()*options.length)]
    return speak({...lastLine,emotion:topic.emotion,gesture:topic.gesture})?ok('reacted'):fail('blocked')
  }
  function ambient(message){
    const {id,excerpt,grant,revision:expected}=message
    const current=status()
    if(current.reason)return fail(current.reason)
    if(typeof id!=='string'||!/^[a-f\d-]{36}$/i.test(id)||excerpt.length>2400)return fail()
    if(cancelled.has(id))return ok('silent')
    if(expected!==revision || (grant && grant!==current.grant))return fail('soon')
    const signature=fingerprint(excerpt)
    const time=now()
    for(const [key,stamp] of recent)if(time-stamp>=1200000)recent.delete(key)
    if(recent.has(signature))return ok('silent')
    recent.set(signature,time)
    if(recent.size>100)recent.delete(recent.keys().next().value)
    if(!grant){
      const topic=matchTopic(excerpt)
      const tag=topic && 'topic:'+topic.id
      if(tag && time-(recent.get(tag)??-Infinity)<480000)return ok('silent')
      const answer=local(excerpt)
      if(answer.code==='reacted'){lastAuto=time;recent.set(tag,time)}
      return answer
    }
    // Apply the same budget to expensive calls even when the model stays silent.
    lastAuto=time
    const controller=new AbortController()
    const job=auto={id,controller}
    chat.ambient(excerpt,controller.signal).then(value=>{
      if(auto!==job || controller.signal.aborted || current.revision!==revision ||
        !value || grant!==state.grant || !state.ambient || store.state.desktop.quiet || chat.busy())return
      speak(value)
    }).catch(()=>{
      if(auto===job && !controller.signal.aborted)notify('readerWarning',ui.checkAi)
    }).finally(()=>{if(auto===job)auto=undefined})
    return ok()
  }
  function manual(message){
    const {question,excerpt}=message
    if(typeof question!=='string'||question.length>2000)return fail()
    if(!available() || !store.state.desktop.bubble)return fail('blocked')
    userAction()
    const owner=store.role.id
    const text=question.trim()||ui.defaultQuestion
    const job=chat.send({owner,excerpt,text})
    const current=questionInFlight={owner,text}
    notify('browserQuestion',current)
    const waiting=setTimeout(()=>{if(store.role.id===owner && available())notify('browserWaiting',ui.draftQueued)},1000)
    job.then(entries=>{
      if(store.role.id===owner)notify('browserAnswer',{owner,entries})
    }).catch(err=>{
      if(err.message!=='CANCEL' && store.role.id===owner)notify('readerError',ui.failedChat)
    }).finally(()=>{
      clearTimeout(waiting)
      if(questionInFlight===current)questionInFlight=undefined
      if(store.role.id===owner){lastUser=now();notify('browserDone',{owner})}
    })
    return ok('sent')
  }
  async function handle(m){
    if(!state.enabled || !bridge.live())return fail('unlinked')
    if(!m || typeof m!=='object')return fail()
    if(!seen){seen=true;update()}
    if(m.type==='status')return m.popup===true && popupColors?{...status(),colors:popupColors()}:status()
    if(m.type==='cancel'){
      // An independent Native Messaging process can deliver cancellation
      // before its older ambient request reaches the socket.
      if(typeof m.id!=='string'||!/^[a-f\d-]{36}$/i.test(m.id))return fail()
      for(const [id,stamp] of cancelled)if(now()-stamp>30000)cancelled.delete(id)
      cancelled.set(m.id,now())
      if(cancelled.size>100)cancelled.delete(cancelled.keys().next().value)
      if(auto && m.id===auto.id)stop()
      return ok()
    }
    if(typeof m.excerpt!=='string'||!m.excerpt.trim()||m.excerpt.length>20000)return fail('empty')
    if(m.type==='ambient')return ambient(m)
    if(!['ask','react','draft'].includes(m.type))return fail()
    if(m.revision!==revision && !(m.type==='draft' && m.revision===undefined))return fail('soon')
    if(chat.busy())return fail('busy')
    if(m.type==='react'){
      if(!available() || !store.state.desktop.bubble)return fail('blocked')
      userAction()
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
  function close(){stop();bridge.close()}
  return {start,configure,snapshot,handle,close,sync,stop,userAction,folder:bridge.extension,pending:()=>questionInFlight}
}
module.exports={createReader,matchTopic,fingerprint}
