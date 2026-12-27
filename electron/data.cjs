'use strict'

const { DatabaseSync } = require('node:sqlite')
const { randomUUID,createHash } = require('node:crypto')
const catalog = require('./catalog.cjs')
const {cleanLines} = require('./lines.cjs')
const themes = require('./themes.cjs')
const dyeRegions = Object.keys(require('../resources/dye.json').regions)
const {personas,validatePreset,registerPreset,exportPreset}=require('./personas.cjs')
const {collectionOf,collectionHint,upgradeProfile,isCollection}=require('./collections.cjs')
const retiredPrompts=new Set([
  'eae3976e2639b42db03e4bf28a67bee043bf3ea0e2a0c4ff86afaaab8c043770',
  'a5664226a8801660f72b764e92b1cee16331844dd8a914e3abff3773d4d1a476',
  '584804e02d7c9f29e71ac66ed188b4abc2565d874e85fe65c2d287f42d27a400',
  '247d1ae8880cc683f3df6442f64f9b932f40cf3139cde62da77cbad0bcd1bf90'
])

const cap = (n, lo, hi, base) => Number.isFinite(n) ? Math.min(hi,Math.max(lo,n)) : base
const cut = (v,n=90) => typeof v === 'string' ? v.trim().slice(0,n) : ''
const assert = (ok, reason='INVALID') => { if (!ok) throw Error(reason) }
const flags = (keys,source) => Object.fromEntries(keys.map(key=>[key,source[key] === true]))
const limit = (s,n) => { const v = cut(s,n); assert(v,'EMPTY'); return v }

function appearance(input = {}) {
  function overrides(obj,valid) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
    return Object.fromEntries(Object.entries(obj).filter(([k,v]) => k.length && k.length <= 256 &&
      !['__proto__','constructor','prototype'].includes(k) && valid(v)).slice(0,2048))
  }
  const axes = obj => overrides(obj, Number.isFinite)
  const hex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
  const partDyes = overrides(input.partDyes, hex)
  for (const key of Object.keys(partDyes)) partDyes[key] = partDyes[key].toUpperCase()
  const partNames = overrides(input.partNames, value => !!cut(value, 40))
  for (const key of Object.keys(partNames)) partNames[key] = cut(partNames[key], 40)
  const mapping = dict => Object.fromEntries(Object.entries(dict||{}).filter(([k,v])=>/^[a-z]{1,20}$/.test(k) && typeof v==="string" && v && v.length<=512).slice(0,32))
  const dyes = {}
  for (const key of dyeRegions) {
    const color = input.dyes?.[key]
    if (hex(color)) dyes[key] = color.toUpperCase()
  }
  return {dyes,partDyes,partNames,motionMap:mapping(input.motionMap),expressionMap:mapping(input.expressionMap),outfit:cut(input.outfit,64),params:axes(input.params),
    parts:axes(input.parts),expression:cut(input.expression,256),zoom:cap(input.zoom,0.5,3,1),x:cap(input.x,-1,1,0),y:cap(input.y,-1,1,0)}
}

function starter(id, labels) {
  const persona = personas[id] || {}
  const looks = [{id:'text',name:labels.text,modelId:'text',look:appearance()}]
  const {name='', roman='',tagline='',prompt=''} = persona
  return { id,name,roman,tagline,prompt,active:looks[0].id,looks,notes:[] }
}

function initial(labels) {
  const id=personas.rana?'rana':'welcome'
  const first=starter(id,labels)
  if(id==='welcome')Object.assign(first,{welcome:true,name:'铃音',tagline:'你的桌面伙伴',prompt:'你是铃音，陪用户聊天的桌面伙伴。'})
  return {current:id,characters:[first],
    desktop:{size:466,portrait:true,toolbar:true,bilingual:true,japaneseOnly:false,eco:false,background:"auto",follow:true,pass:false,front:true,locked:false,bubble:true,quiet:true,sleep:10,panel:false,auto:false},
    ai:{preset:'offline',model:'',base:'',vision:true,output:'auto',temperature:.75,history:12},
    themes:themes.defaults(),position:null,version:2}
}

function update(state,action,body,models,ui) {
  const role = state.characters.find(c=>c.id===state.current)
  const replaceLook = (outfit) => {role.active = outfit.id; return outfit}
  if(typeof action==='string' && action.startsWith('theme.'))return themes.apply(state,role,action,body)
  if(typeof action==='string' && action.startsWith('library.'))return catalog.change(state,action,body,models)
  switch(action) {
    case 'role.select':
      assert(state.characters.some(c=>c.id===body.id))
      state.current=body.id
      break
    case 'role.add': {
      assert(state.characters.length<64,'ROLE_LIMIT')
      const added = starter(randomUUID(),ui.wardrobe)
      added.name=limit(body.name,32)
      assert(!state.characters.some(c=>c.name===added.name),'已经有同名角色，请直接选择该角色或换个名字。')
      if(body.collection){
        assert(isCollection(body.collection))
        const {roman,tagline,prompt}=personas[body.collection]
        Object.assign(added,{collection:body.collection,roman,tagline,prompt})
      }else{
        added.roman=cut(body.roman,48)
        added.tagline=cut(body.tagline,80)
        added.prompt=cut(body.prompt,16000) || ui.persona.base.replaceAll('{NAME}',()=>added.name)
        if(body.lines)added.lines=cleanLines(body.lines)
      }
      state.characters.push(added)
      state.current=added.id
      break
    }
    case 'role.update':
      assert(role.id===body.id)
      delete role.welcome
      if(role.name!==limit(body.name,32))assert(!state.characters.some(c=>c.name===body.name.trim().slice(0,32)),'已有角色使用这个名字。')
      role.name=limit(body.name,32)
      role.roman=cut(body.roman,48)
      role.tagline=cut(body.tagline,80)
      role.prompt=limit(body.prompt,16000)
      if(body.lines)role.lines=cleanLines(body.lines)
      break
    case 'role.restore': {
      assert(collectionOf(role))
      const {name,roman,tagline,prompt}=personas[collectionOf(role)]
      if(!state.characters.some(c=>c.id!==role.id && c.name===name))role.name=name
      Object.assign(role,{roman,tagline,prompt})
      delete role.lines
      break
    }
    case 'role.remove':
      assert(role.id===body.id && state.characters.length>1)
      state.characters=state.characters.filter(c=>c.id!==role.id)
      state.current=state.characters[0].id
      break
    case 'note.add': {
      assert(body.role===role.id)
      assert(role.notes.length<48,'NOTE_LIMIT')
      assert(cut(body.text,601).length<=600,'MEMORY_FULL')
      role.notes.unshift({id:randomUUID(),text:limit(body.text,600),time:Date.now()})
      break
    }
    case 'note.remove':
      role.notes=role.notes.filter(n=>n.id!==body.id)
      break
    case 'look.select':
      assert(role.looks.some(o=>o.id===body.id))
      role.active=body.id
      break
    case 'look.save': {
      assert(role.id===body.role)
      const modelId=body.modelId
      assert(modelId!=='text' && models.some(m=>m.id===modelId))
      const item={name:limit(body.name,64),modelId,look:appearance(body.look)}
      if (body.id) {
        const target=role.looks.find(o=>o.id===body.id)
        assert(target && target.modelId===modelId)
        replaceLook(Object.assign(target,item))
      } else {
        assert(role.looks.length<256,'LOOK_LIMIT')
        role.looks.push(replaceLook({id:randomUUID(),...item}))
      }
      break
    }
    case 'look.favorite': {
      const target=role.looks.find(o=>o.id===body.id)
      assert(target)
      target.favorite=!target.favorite
      break
    }
    case 'look.bind': {
      const model=models.find(item=>item.id===body.id)
      assert(model,'NO_MODEL')
      let found=role.looks.find(item=>item.modelId===model.id)
      if(!found) {
        assert(role.looks.length<256,'LOOK_LIMIT')
        found={id:'outfit-'+randomUUID(),...catalog.preset(model,state)}
        role.looks.push(found)
      }
      role.active=found.id
      break
    }
    case 'look.remove': {
      assert(body.id!=='text' && role.looks.length>1 && role.looks.some(o=>o.id===body.id))
      const removed=role.looks.find(o=>o.id===body.id).modelId
      role.looks=role.looks.filter(o=>o.id!==body.id)
      if(role.modelThemes && !role.looks.some(o=>o.modelId===removed))delete role.modelThemes[removed]
      if (role.active===body.id) role.active=role.looks[0].id
      break
    }
    case 'desktop': {
      const src={...state.desktop,...body}
      if(body.bilingual===true)src.japaneseOnly=false
      if(src.japaneseOnly)src.bilingual=false
      state.desktop={...flags(['follow','pass','front','locked','bubble','quiet','panel','auto','portrait','eco','toolbar','bilingual','japaneseOnly'],src),
        background:["daylight","evening","auto"].includes(src.background)?src.background:"auto",size:Math.round(cap(src.size,145,650,466)),sleep:[0,1,3,5,10,15,30,60].includes(src.sleep)?src.sleep:10}
      break
    }
    default: throw Error('INVALID')
  }
}

function openStore(filename,ui) {
  const db=new DatabaseSync(filename)
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials(endpoint TEXT PRIMARY KEY, cipher BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, time INTEGER NOT NULL,
      mode TEXT NOT NULL, emotion TEXT, image INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS messages_owner ON messages(owner,id);
  `)
  const existing=db.prepare('SELECT data FROM config WHERE id=1').get()
  let state=existing?JSON.parse(existing.data):initial(ui.wardrobe)
  for(const [key,preset] of Object.entries(state.templates||{}))registerPreset(preset,key)
  const ai=state.ai
  state.desktop.japaneseOnly??=false
  if(ai.preset==='openai' && ai.model==='deepseek-flash' && /^https:\/\/api\.deepseek\.com(?:\/v1)?$/.test(ai.base) && ai.thinking==null)
    ai.preset='deepseek'
  if(ai.preset==='custom')ai.protocol??='openai'
  ai.thinking??=ai.preset==='deepseek'?'low':['doubao','dashscope'].includes(ai.preset)?'off':'auto'
  const profiles=Object.values(state.connections?.roles || {}).flatMap(role=>Object.values(role.presets))
  for(const entry of [ai,...Object.values(state.connections?.defaults || {}),...profiles]){
    entry.output??=entry.json===false?'prompt':'auto'
    delete entry.json
    if(entry.preset==='offline')entry.base=entry.model=''
  }
  state.characters.forEach(role=>upgradeProfile(role))
  const builtinRana=state.characters?.find(c=>c.id==='rana')
  if(personas.rana && builtinRana?.prompt && retiredPrompts.has(createHash('sha256').update(builtinRana.prompt).digest('hex')))builtinRana.prompt=personas.rana.prompt
  themes.repair(state)
  const write=db.prepare('INSERT OR REPLACE INTO config(id,data) VALUES(1,?)')
  // Older local previews stored only the Chinese text and a single layout.
  if(!db.prepare("PRAGMA table_info(messages)").all().some(c=>c.name==='ja'))db.exec("ALTER TABLE messages ADD COLUMN ja TEXT NOT NULL DEFAULT ''")
  if(!db.prepare("PRAGMA table_info(messages)").all().some(c=>c.name==='excerpt'))db.exec("ALTER TABLE messages ADD COLUMN excerpt INTEGER NOT NULL DEFAULT 0")
  if(state.version===1){
    state.desktop={...initial(ui.wardrobe).desktop,...state.desktop}
    state.version=2
  }
  if (!existing || existing.data!==JSON.stringify(state))write.run(JSON.stringify(state))
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {const value=fn(); db.exec('COMMIT');return value}
    catch(err){db.exec('ROLLBACK');throw err}
  }
  function remember(next,preset,key){
    const data=validatePreset(preset,key)
    const templates=next.templates??={}
    if(!Object.hasOwn(templates,key)){
      assert(Object.keys(templates).length<128,'ROLE_LIMIT')
      templates[key]=exportPreset(key)||data
    }
  }
  function commitTemplates(next){
    save(next)
    for(const [key,value] of Object.entries(next.templates||{}))if(!isCollection(key))registerPreset(value,key)
  }
  const clear=db.prepare('DELETE FROM messages WHERE owner=?')
  const insert=db.prepare('INSERT INTO messages(owner,author,text,time,mode,emotion,image,ja,excerpt) VALUES(?,?,?,?,?,?,?,?,?)')
  const recent=db.prepare('SELECT * FROM messages WHERE owner=? AND id<? ORDER BY id DESC LIMIT ?')
  const secret=db.prepare('SELECT cipher FROM credentials WHERE endpoint=?')
  function untouched(){
    const role=state.characters[0]
    return state.characters.length===1 && role.welcome===true && role.looks.length===1 &&
      !role.voice && !role.notes.length && !role.theme && !state.connections && state.ai.preset==='offline' &&
      !recent.get(role.id,Number.MAX_SAFE_INTEGER,1)
  }
  function save(next) {write.run(JSON.stringify(next));state=next}
  // Keep the original, shared connection and its credential bindings intact.
  // Independent profiles live outside the character cards and are never exported.
  const privateAi=()=>state.connections?.roles?.[state.current]
  const effectiveAi=()=>{
    const profile=privateAi()
    return profile?.active && profile.presets[profile.selected]
  }
  function credential(id,value){
    if(value===null)db.prepare('DELETE FROM credentials WHERE endpoint=?').run(id)
    else if(value)db.prepare('INSERT OR REPLACE INTO credentials(endpoint,cipher) VALUES(?,?)').run(id,value)
  }
  return {
    get state() {
      const selected=effectiveAi()
      return selected?{...state,ai:selected}:state
    },
    get aiScope() {return effectiveAi()?'role':'default'},
    aiSettings(){
      const profile=privateAi()
      return {
        scope:this.aiScope,default:state.ai,role:profile?.presets[profile.selected],
        shared:state.characters.filter(c=>!state.connections?.roles?.[c.id]?.active).length,
        presets:{default:{...state.connections?.defaults,[state.ai.preset]:state.ai},role:profile?.presets || {}}
      }
    },
    aiBindings(base,scope=this.aiScope,owner=state.current){
      assert(owner===state.current && ['role','default'].includes(scope))
      const prefix=scope==='role'?'ai:'+owner+':':''
      return {key:prefix+base,headers:prefix+'headers:'+base}
    },
    get voicePresets(){return state.voicePresets?.[state.current] || {}},
    get role() {return state.characters.find(c=>c.id===state.current)},
    get firstRun(){return !existing},
    seed(models,cores,options){
      const next=structuredClone(state)
      const welcome=untouched()
      const warnings=catalog.organize(next,models,cores,options)
      if(welcome && next.characters.length>1 && next.characters[0].looks.length===1){
        next.characters.shift()
        next.current=next.characters[0].id
      }
      if(JSON.stringify(next)!==JSON.stringify(state))save(next)
      return warnings
    },
    get freeRoles(){return untouched()?64:64-state.characters.length},
    appendRoles(roles,modelNames,activeId){
      // Only the verified package reader calls this method. Never merge by
      // name and never replace a local account, role or provider binding.
      assert(roles.length<=this.freeRoles,'ROLE_LIMIT')
      const next=structuredClone(state)
      const seen=new Set(next.catalogued||[])
      const fresh=untouched()
      for(const id of Object.keys(modelNames))seen.add(id)
      for(const role of roles){
        assert(!next.characters.some(c=>c.id===role.id))
        if(role.preset){
          remember(next,role.preset,role.collection)
          delete role.preset
        }
        upgradeProfile(role,next.templates?.[role.collection]?.persona)
        next.characters.push(role)
        for(const o of role.looks)if(o.modelId!=='text')seen.add(o.modelId)
      }
      if(fresh && roles.some(c=>c.id===activeId)){
        next.characters.shift()
        next.current=activeId
      }
      next.catalogued=[...seen]
      next.modelNames={...modelNames,...next.modelNames}
      themes.repair(next)
      commitTemplates(next)
    },
    bindPack(owner,info,{create=false,target=owner}={}){
      assert(owner===state.current)
      const next=structuredClone(state)
      let role=next.characters.find(c=>c.id===target)
      assert(role && (target===owner || (info?.preset && !create)),'CANCEL')
      next.current=target
      if(info){
        assert(/^[a-f0-9]{64}$/.test(info.id))
        if(info.preset){
          const key=info.character
          remember(next,info.preset,key)
          if(create){
            const id=randomUUID()
            role=starter(id,ui.wardrobe)
            const {name,roman,tagline,prompt}=next.templates[key].persona
            assert(next.characters.length<64,'ROLE_LIMIT')
            assert(!next.characters.some(c=>c.name===name),'已有同名角色，请先切换到对应角色。')
            Object.assign(role,{name,roman,tagline,prompt,collection:key})
            next.characters.push(role)
            next.current=id
          }
          const original=collectionHint(role)
          assert(!original || original===key,'请选择与当前角色相符的语音包。')
          if(!original){
            const {name,roman,tagline,prompt}=next.templates[key].persona
            role.collection=key
            const stock=role.name===name && role.prompt===ui.persona.base.replaceAll('{NAME}',()=>role.name)
            if(role.welcome || stock){
              delete role.welcome
              Object.assign(role,{name,roman,tagline,prompt})
            }
          }
          upgradeProfile(role,next.templates[key].persona)
        }
        delete role.welcome
        role.pack=info.id
        if(role.voice && !(role.voice.enabled && role.voice.language==='ja' && role.voice.mode!=='live')){
          // Preserve provider presets and credentials. Make the newly chosen
          // pack audible locally even if a different language was in use.
          delete role.voice
        }
      }else{
        delete role.pack
        if(role.voice?.mode==='pack')role.voice={...role.voice,mode:'live',enabled:false}
      }
      commitTemplates(next)
    },
    position(pos){save({...state,position:pos})},
    update(action,body,models=[]) {
      const next=structuredClone(state)
      const first=untouched() && (action==='role.add' || (action==='library.assign' && body.groups?.some(g=>g.target==='new')))
      if(first && action==='role.add')next.characters.shift()
      update(next,action,body,models,ui)
      if(first && action==='library.assign' && next.characters.length>1 && next.characters[0].looks.length===1){
        next.characters.shift()
        if(next.current===state.current)next.current=next.characters[0].id
      }
      tx(()=>{
        if(action==='role.remove'){
          clear.run(body.id)
          db.prepare('DELETE FROM credentials WHERE endpoint GLOB ?').run('speech:'+body.id+':*')
          db.prepare('DELETE FROM credentials WHERE endpoint GLOB ?').run('ai:'+body.id+':*')
          delete next.connections?.roles?.[body.id]
          delete next.voicePresets?.[body.id]
        }
        write.run(JSON.stringify(next))
      })
      state=next
    },
    history(owner,before,limit=40) {
      return recent.all(owner,Number.isSafeInteger(before)?before:Number.MAX_SAFE_INTEGER,cap(limit,0,80,40)).reverse()
    },
    clear(owner){clear.run(owner)},
    append(owner,{text,image=false,excerpt=false,mode,answer,emotion=null,ja}) {
      tx(()=>{
        insert.run(owner,'user',text,Date.now(),mode,null,Number(image),'',Number(excerpt))
        insert.run(owner,'assistant',answer,Date.now(),mode,emotion,0,ja||'',0)
      })
    },
    hasKey(endpoint) {return !!secret.get(endpoint)},
    key(endpoint){ const enc=secret.get(endpoint); return enc?Buffer.from(enc.cipher):null },
    replaceCipher(endpoint,prior,encrypted){
      return db.prepare('UPDATE credentials SET cipher=? WHERE endpoint=? AND cipher=?').run(encrypted,endpoint,prior).changes===1
    },
    configureVoice(voice,id,secret,owner=state.current){
      assert(owner===state.current)
      const next=structuredClone(state)
      const role=next.characters.find(c=>c.id===owner)
      // Keep the last working setup for each service, never the credentials.
      next.voicePresets??={}
      const presets=next.voicePresets[owner]??={}
      if(role.voice && role.voice.mode!=='pack')presets[role.voice.provider]=role.voice
      if(voice.mode!=='pack')presets[voice.provider]=voice
      role.voice=voice
      tx(()=>{
        credential(id,secret)
        write.run(JSON.stringify(next))
      })
      state=next
    },
    useDefaultAi(owner){
      assert(owner===state.current)
      if(!privateAi()?.active)return
      const next=structuredClone(state)
      next.connections.roles[owner].active=false
      save(next)
    },
    configure(ai,encrypted,headers,scope=this.aiScope,owner=state.current) {
      const ids=this.aiBindings(ai.base,scope,owner)
      const next=structuredClone(state)
      const connections=next.connections??={defaults:{},roles:{}}
      if(scope==='role'){
        const profile=connections.roles[owner]??={presets:{}}
        profile.presets[ai.preset]=ai
        profile.selected=ai.preset
        profile.active=true
      }else{
        connections.defaults[state.ai.preset]=state.ai
        next.ai=ai
        if(connections.roles[owner])connections.roles[owner].active=false
      }
      tx(()=>{
        credential(ids.key,encrypted)
        credential(ids.headers,headers)
        write.run(JSON.stringify(next))
      })
      state=next
    },
    close(){db.close()}
  }
}
module.exports={openStore,starter,personas,cap,cut,assert,limit,appearance}
