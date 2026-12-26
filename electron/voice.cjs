'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {assert,personas}=require('./data.cjs')
const {config,request,format,normalizeAuth}=require('./speech-api.cjs')
const japanese=require('../resources/personas/rana.ja.json').lines
const asides=require('../resources/personas/rana.smalltalk.json')
const digest=v=>createHash('sha256').update(v).digest('hex')
const binding=(cfg,owner)=>'speech:'+owner+':'+cfg.provider+':'+cfg.endpoint
const lines=new Map()
for(const [key,items] of Object.entries(japanese)){
  items.forEach((ja,i)=>lines.set(ja,personas.rana.lines[key][i]))
}
for(const {ja,text} of Object.values(asides).flat())lines.set(ja,text)
const filename=ja=>digest(ja)+'.wav'

function chunks(text,language){
  const result=[]
  const limit=language==='ja'?36:96
  let chars=Array.from(text.trim())
  while(chars.length>limit){
    let end=limit
    for(let i=Math.min(limit,chars.length-4)-1;i>=limit*.36;i--){
      if(/[。！？!?、，,.\s]/.test(chars[i])){end=i+1;break}
    }
    if(chars.length-end<4)end-=4
    result.push(chars.splice(0,end).join('').trim())
  }
  result.push(chars.join('').trim())
  return result.filter(s=>/[\p{L}\p{N}]/u.test(s))
}

function createVoice({store,safeStorage,packDir,send=request}){
  const clips=new Set([...lines.keys()].filter(ja=>fs.existsSync(path.join(packDir,filename(ja)))))
  const jobs=new Map(),cache=new Map()
  let usage=0,revision=0,last,saving=false
  const current=()=>config(store.role.voice,store.role.id,clips.size>0)
  function wantsJa(channel){
    const v=current()
    return store.state.desktop.bilingual || store.state.desktop.japaneseOnly ||
      (v.enabled && v[channel] && v.language==='ja' && v.mode!=='pack' && v.volume>0)
  }
  function view(pet){
    const cfg=current()
    const {enabled,interaction,reply,companion,volume,lips,language,mode}=cfg
    if(pet)return {enabled,interaction,reply,companion,volume,lips,language,mode,revision}
    return {...cfg,revision,hasKey:store.hasKey(binding(cfg,store.role.id)),count:store.role.id==='rana'?clips.size:0}
  }
  function cancel(name){
    jobs.get(name)?.abort()
    jobs.delete(name)
  }
  function clear(){
    cancel('pet');cancel('panel')
    cache.clear()
    usage=0
    last=undefined
    revision++
  }
  function announce(channel,value){
    if(channel==='reply'||channel==='companion')last={channel,value}
  }
  async function secret(cfg,owner,payload={}){
    const id=binding(cfg,owner)
    const stored=store.key(id)
    let previous={}
    if(!payload.forget && stored && payload.key===undefined && payload.headers===undefined){
      try{previous=JSON.parse((await safeStorage.decryptStringAsync(stored,id)).result)}
      catch{throw Error('KEY_RECOVER')}
    }
    return payload.forget?normalizeAuth():normalizeAuth(payload.key??previous.key,payload.headers??previous.headers)
  }
  async function configure(payload){
    const owner=store.role.id
    assert(payload.owner===owner && !saving,'BUSY')
    const cfg=config(payload.config,owner)
    assert(cfg.language!=='zh'||cfg.provider!=='suzu'||!cfg.enabled,'本机乐奈服务只支持日语，中文请使用自定义服务。')
    assert(cfg.mode!=='pack'||(cfg.language==='ja' && owner==='rana' && clips.size>0)||!cfg.enabled,'当前角色或语言没有固定语音包。')
    const id=binding(cfg,owner)
    saving=true
    try{
      let sealed
      if(payload.forget)sealed=null
      else if(payload.key!==undefined || payload.headers!==undefined){
        const auth=await secret(cfg,owner,payload)
        assert(auth.key || auth.headers,'EMPTY')
        try{
          assert(await safeStorage.isAsyncEncryptionAvailable())
          sealed=await safeStorage.encryptStringAsync(JSON.stringify(auth),id)
        }catch{throw Error('LOCKED')}
      }
      assert(store.role.id===owner)
      store.configureVoice(cfg,id,sealed)
      clear()
    }finally{saving=false}
  }
  async function run(name,cfg,task){
    cancel(name)
    const job=new AbortController()
    jobs.set(name,job)
    const timeout=AbortSignal.timeout(cfg.timeout*1000)
    const signal=AbortSignal.any([job.signal,timeout])
    let abort
    const stopped=new Promise((_,reject)=>{
      abort=()=>reject(Error('CANCEL'))
      signal.addEventListener('abort',abort,{once:true})
    })
    try{
      return await Promise.race([task(signal),stopped])
    }catch(error){
      if(timeout.aborted)throw Error('语音合成超时。')
      if(signal.aborted)throw Error('CANCEL')
      throw error
    }finally{
      signal.removeEventListener('abort',abort)
      if(jobs.get(name)===job)jobs.delete(name)
    }
  }
  async function pack(cfg,ja){
    if(store.role.id!=='rana'||cfg.language!=='ja'||!clips.has(ja))return null
    try{
      const bytes=await fs.promises.readFile(path.join(packDir,filename(ja)))
      return {bytes,type:format(bytes),source:'pack',rate:cfg.speed,more:false}
    }catch{return null}
  }
  async function audio({owner,channel,text,ja,part=0,revision:stamp}){
    const cfg=current()
    assert(stamp===revision && owner===store.role.id && cfg.enabled && cfg.volume &&
      ['interaction','reply','companion'].includes(channel) && cfg[channel],'CANCEL')
    const fixed=owner==='rana' && lines.has(ja) && lines.get(ja)===text
    // Accept only an authored pair or the actual last line emitted by this process.
    // The floating renderer cannot submit arbitrary text to an external reader.
    const announced=last?.channel===channel && last.value.owner===owner && last.value.text===text && last.value.ja===ja
    const ambientLine=fixed && channel==='companion' && (japanese.idle.includes(ja)||japanese.late.includes(ja))
    assert(channel==='interaction'?fixed:announced||ambientLine,'CANCEL')
    const emotion=announced?last.value.emotion:'neutral'
    const spoken=cfg.language==='ja'?ja:text
    if(!spoken?.trim())return null
    return run('pet',cfg,async signal=>{
      if(part===0 && cfg.mode!=='live' && fixed){
        const clip=await pack(cfg,ja)
        if(clip)return clip
      }
      if(cfg.mode==='pack')return null
      const parts=chunks(spoken,cfg.language)
      if(!Number.isInteger(part)||!parts[part])return null
      const key=digest(JSON.stringify([owner,cfg,parts[part],emotion]))
      let data=cache.get(key)
      if(!data){
        const auth=await secret(cfg,owner)
        signal.throwIfAborted()
        data=await send(cfg,parts[part],emotion,auth,signal)
        signal.throwIfAborted()
        usage+=data.bytes.length
        while(usage>16*1024*1024 && cache.size){
          const first=cache.keys().next().value
          usage-=cache.get(first).bytes.length
          cache.delete(first)
        }
      }
      cache.delete(key)
      cache.set(key,data)
      return {...data,more:part+1<parts.length}
    })
  }
  async function preview(payload){
    const owner=store.role.id
    assert(owner===payload.owner)
    const cfg=config(payload.config,owner)
    if(payload.pack){
      const clip=await pack(cfg,japanese.greeting[3])
      assert(clip,'当前角色或语言没有固定语音包。')
      return clip
    }
    return run('panel',cfg,async signal=>{
      const auth=await secret(cfg,owner,payload)
      signal.throwIfAborted()
      const text=cfg.language==='ja'?'この猫、さっきからずっとこっち見てる。':'这只猫一直在看这边。'
      return send(cfg,text,'neutral',auth,signal)
    })
  }
  function hasKey({endpoint,provider}){
    try{return store.hasKey(binding(config({endpoint,provider,enabled:false}),store.role.id))}
    catch{return false}
  }
  return {wantsJa,view,announce,cancel,clear,audio,preview,configure,hasKey}
}
module.exports={createVoice,lines,filename,chunks}
