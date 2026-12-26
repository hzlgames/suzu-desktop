'use strict'
const {randomUUID}=require('node:crypto')
const {assert,cut,limit}=require('./data.cjs')
const {ask,messagesFor,ambientMessages,normalizeAi,normalizeEndpoint,localReply}=require('./dialogue.cjs')
const floating=require('../resources/float.json')
const ui=require('../resources/ui.json')
function createChat({store,safeStorage,desktopCapturer,systemPreferences,notify,ownSources=()=>[]}) {
  let job,shot,expiry,turn=0
  const choices=new Map()
  const clearShot=()=>{turn++;shot=undefined;choices.clear();clearTimeout(expiry)}
  function busy(){return !!job}
  function stop(){job?.abort();clearShot()}
  function checkVision() {
    assert(store.state.ai.preset!=='offline','OFFLINE')
    assert(store.state.ai.vision,'VISION')
    if(process.platform==='darwin'){
      const permission=systemPreferences.getMediaAccessStatus('screen')
      assert(!['denied','restricted'].includes(permission),'PERMISSION')
    }
  }
  async function windowSources(width,height){
    try{return await desktopCapturer.getSources({types:['window'],thumbnailSize:{width,height}})}
    catch(error){checkVision();throw error}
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
    assert(!job,'BUSY')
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
  function keyFor(base) {
    const encrypted=store.key(base)
    if(!encrypted)return ''
    try{return safeStorage.decryptString(encrypted)}catch{throw Error('KEY_RECOVER')}
  }
  function configure(payload) {
    const ai=normalizeAi(payload.ai)
    let secret=undefined
    const raw=cut(payload.key,4096)
    if(payload.forget)secret=null
    else if(raw) {
      assert(safeStorage.isEncryptionAvailable(),'LOCKED')
      secret=safeStorage.encryptString(raw)
    }
    assert(!busy(),'BUSY')
    clearShot()
    store.configure(ai,secret)
  }
  function hasKey(base){try{return store.hasKey(normalizeEndpoint(base))}catch{return false}}
  async function test(payload){
    const ai=normalizeAi(payload.ai)
    const key=cut(payload.key,4096) || keyFor(ai.base)
    return ask({ai,key,test:true,messages:[{role:'user',content:ui.connect.testMsg}]})
  }
  async function send({text,attachment,owner,excerpt=''}) {
    assert(!job,'BUSY')
    const role=store.role
    assert(owner===role.id,'INVALID')
    const ai=store.state.ai
    const mode=ai.preset==='offline'?'offline':'ai'
    let image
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
        const key=keyFor(ai.base)
        const history=store.history(owner,undefined,ai.history)
        value=await ask({ai,key,signal:job.signal,messages:messagesFor(role,history,input,image,excerpt,store.state.desktop.bilingual),
          onPreview:text=>notify('writing',{owner,text})})
      }
      assert(!controller.signal.aborted && store.role.id===owner,'CANCEL')
      store.append(owner,{text:input,image:!!image,answer:value.text,mode,excerpt:!!excerpt,emotion:value.emotion,ja:value.ja})
      if(image)clearShot()
      notify('reply',{owner,...value})
      return store.history(owner,undefined,2)
    } finally {
      if(job===controller)job=undefined
    }
  }
  async function ambient(excerpt,signal){
    assert(!job,'BUSY')
    const ai=store.state.ai
    return ask({ai,key:keyFor(ai.base),signal,ambient:true,
      messages:ambientMessages(store.role,excerpt,store.state.desktop.bilingual)})
  }
  return {busy,send,ambient,windows,choose,crop,stop,clearShot,configure,test,hasKey}
}
module.exports={createChat}
