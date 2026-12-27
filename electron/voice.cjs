'use strict'
const {createHash}=require('node:crypto')
const {assert}=require('./data.cjs')
const {config,request,format,normalizeAuth}=require('./speech-api.cjs')
const {createSystemSpeech}=require('./system-speech.cjs')
const {interactionLines}=require('./lines.cjs')
const {banks}=require('./personas.cjs')
const {collectionOf}=require('./collections.cjs')
const digest=v=>createHash('sha256').update(v).digest('hex')
const binding=(cfg,owner)=>'speech:'+owner+':'+cfg.provider+':'+cfg.endpoint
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

function createVoice({store,safeStorage,packs,send=request,system=createSystemSpeech()}){
  const bound=()=>store.role.pack && packs?.info(store.role.pack)
  const bankKey=()=>collectionOf(store.role)
  const jobs=new Map(),cache=new Map()
  let usage=0,revision=0,last,saving=false
  function current(){
    const {voice}=store.role,key=bankKey()
    const installed=!!bound()
    // A voice belongs to an explicit collection, never to a display name.
    // A stale service selection from another collection must stay silent.
    // Importing an archive is never consent to contact a speech server.
    if(!voice && installed)return config({enabled:true,mode:'pack',provider:key?'suzu':'system',language:'ja'},key)
    if(!voice || (!installed && voice.mode==='pack') || (!key && voice.provider==='suzu') ||
       (voice?.provider==='suzu' && voice.character && voice.character!==key)){
      return config({provider:'system',enabled:false,language:'zh',mode:'live',style:'neutral',
        volume:voice?.volume,speed:voice?.speed,lips:voice?.lips},key)
    }
    return config(voice,key,installed)
  }
  function wantsJa(channel){
    const v=current()
    return store.state.desktop.bilingual || store.state.desktop.japaneseOnly ||
      (v.enabled && v[channel] && v.language==='ja' && v.mode!=='pack' && v.volume>0)
  }
  function view(pet){
    const cfg=current()
    const {enabled,interaction,reply,companion,volume,lips,language,mode}=cfg
    if(pet)return {enabled,interaction,reply,companion,volume,lips,language,mode,revision}
    const owner=store.role.id
    const presets={...store.voicePresets}
    const key=bankKey(),bank=banks[key],info=bound()
    if(!key || (presets.suzu?.character && presets.suzu.character!==key))delete presets.suzu
    return {...cfg,revision,presets,hasKey:cfg.provider!=='system' && store.hasKey(binding(cfg,owner)),
      bank:key,bankName:bank?.persona.name||'',bankStyle:bank?.style||'neutral',count:info?.count||0,packName:info?.name||''}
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
    const owner=store.role.id,stamp=revision
    assert(payload.owner===owner && !saving,'BUSY')
    const cfg=config(payload.config,bankKey())
    assert(cfg.language!=='zh'||cfg.provider!=='suzu'||!cfg.enabled,'Suzu 语音服务只支持日语，中文请使用系统音色或自定义服务。')
    assert(cfg.mode!=='pack'||(cfg.language==='ja' && bound()?.count)||!cfg.enabled,'当前角色或语言没有固定语音包。')
    const id=binding(cfg,owner)
    saving=true
    try{
      let sealed
      if(cfg.provider==='system'){
        assert(!payload.key && !payload.headers,'系统音色无需填写凭据。')
        if(cfg.mode!=='pack' && cfg.enabled)await system.select(cfg)
      }else if(payload.forget)sealed=null
      else if(payload.key!==undefined || payload.headers!==undefined){
        const auth=await secret(cfg,owner,payload)
        assert(auth.key || auth.headers,'EMPTY')
        try{
          assert(await safeStorage.isAsyncEncryptionAvailable())
          sealed=await safeStorage.encryptStringAsync(JSON.stringify(auth),id)
        }catch{throw Error('LOCKED')}
      }
      assert(store.role.id===owner && revision===stamp,'CANCEL')
      store.configureVoice(cfg,id,sealed,owner)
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
    const id=store.role.pack
    if(!id || cfg.language!=='ja')return null
    try{
      const bytes=await packs.audio(id,ja)
      if(!bytes || store.role.pack!==id)return null
      return {bytes,type:format(bytes),source:'pack',rate:cfg.speed,more:false}
    }catch{return null}
  }
  async function synthesize(cfg,owner,text,emotion,signal,payload){
    signal.throwIfAborted()
    assert(store.role.id===owner,'CANCEL')
    if(cfg.provider==='system')return system.audio(cfg,text,signal)
    const auth=await secret(cfg,owner,payload)
    signal.throwIfAborted()
    assert(store.role.id===owner,'CANCEL')
    return send(cfg,text,emotion,auth,signal)
  }
  async function audio({owner,channel,text,ja,part=0,revision:stamp}){
    const cfg=current()
    assert(stamp===revision && owner===store.role.id && cfg.enabled && cfg.volume &&
      ['interaction','reply','companion'].includes(channel) && cfg[channel],'CANCEL')
    const fixed=!!ja && !!store.role.pack && (!banks[bankKey()]?.pairs.has(ja) || banks[bankKey()].pairs.get(ja)===text)
    // Accept only an authored pair or the actual last line emitted by this process.
    // The floating renderer cannot submit arbitrary text to an external reader.
    const announced=last?.channel===channel && last.value.owner===owner && last.value.text===text && last.value.ja===ja
    const authored=channel!=='reply' && Object.entries(interactionLines(store.role)).some(([event,pairs])=>
      (channel==='companion')===(event==='idle'||event==='late') && pairs.some(item=>item.text===text && item.ja===(ja??'')))
    assert(announced || authored,'CANCEL')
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
        data=await synthesize(cfg,owner,parts[part],emotion,signal)
        signal.throwIfAborted()
        assert(store.role.id===owner && stamp===revision,'CANCEL')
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
    const cfg=config({...payload.config,enabled:!payload.pack},bankKey())
    return run('panel',cfg,async signal=>{
      if(payload.pack){
        const clip=await pack(cfg)
        assert(clip && store.role.id===owner,'当前角色或语言没有固定语音包。')
        return clip
      }
      assert(cfg.mode!=='pack','请先切换到实时模式。')
      assert(cfg.provider!=='suzu' || cfg.language==='ja','Suzu 语音服务只支持日语。')
      const sample=banks[bankKey()]?.stock.greeting.find(line=>line.ja.length>=10)
      const text=cfg.language==='ja'?sample?.ja||'こんにちは。今日は何をしようか？':sample?.text||'你好，今天想一起做点什么？'
      return synthesize(cfg,owner,text,'neutral',signal,payload)
    })
  }
  function hasKey({endpoint,provider,owner=store.role.id}){
    if(owner!==store.role.id || provider==='system')return false
    try{return store.hasKey(binding(config({endpoint,provider,enabled:false},bankKey()),owner))}
    catch{return false}
  }
  return {wantsJa,view,announce,cancel,clear,audio,preview,configure,hasKey,systemVoices:()=>system.list(true)}
}
module.exports={createVoice,filename,chunks}
