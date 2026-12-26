'use strict'

const { DatabaseSync } = require('node:sqlite')
const { randomUUID } = require('node:crypto')
const themes = require('./themes.cjs')
const personas = {
  rana:require('../resources/personas/rana.json')
}

const cap = (n, lo, hi, base) => Number.isFinite(n) ? Math.min(hi,Math.max(lo,n)) : base
const cut = (v,n=90) => typeof v === 'string' ? v.trim().slice(0,n) : ''
const assert = (ok, reason='INVALID') => { if (!ok) throw Error(reason) }
const flags = (keys,source) => Object.fromEntries(keys.map(key=>[key,source[key] === true]))
const limit = (s,n) => { const v = cut(s,n); assert(v,'EMPTY'); return v }

function appearance(input = {}) {
  function axes(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
    return Object.fromEntries(Object.entries(obj).filter(([k,v]) => k.length && k.length <= 256 &&
      !['__proto__','constructor','prototype'].includes(k) && Number.isFinite(v)).slice(0,2048))
  }
  const mapping = dict => Object.fromEntries(Object.entries(dict||{}).filter(([k,v])=>/^[a-z]{1,20}$/.test(k) && typeof v==="string" && v && v.length<=512).slice(0,32))
  return {motionMap:mapping(input.motionMap),expressionMap:mapping(input.expressionMap),outfit:cut(input.outfit,64),params:axes(input.params),
    parts:axes(input.parts),expression:cut(input.expression,256),zoom:cap(input.zoom,0.5,3,1),x:cap(input.x,-1,1,0),y:cap(input.y,-1,1,0)}
}

function starter(id, labels) {
  const persona = personas[id] || {}
  const looks = [{id:'text',name:labels.text,modelId:'text',look:appearance()}]
  const {name='', roman='',tagline='',prompt=''} = persona
  return { id,name,roman,tagline,prompt,active:looks[0].id,looks,notes:[] }
}

function initial(labels) {
  return {current:'rana', characters:['rana'].map(id=>starter(id,labels)),
    desktop:{size:466,portrait:true,toolbar:true,bilingual:true,eco:false,background:"auto",follow:true,pass:false,front:true,locked:false,bubble:true,quiet:true,sleep:10,panel:false,auto:false},
    ai:{preset:'offline',model:'qwen3.7-plus',base:'https://dashscope.aliyuncs.com/compatible-mode/v1',vision:true,json:true,temperature:0.75,history:12},
    themes:themes.defaults(),position:null,version:2}
}

function update(state,action,body,models,ui) {
  const role = state.characters.find(c=>c.id===state.current)
  const replaceLook = (outfit) => {role.active = outfit.id; return outfit}
  if(typeof action==='string' && action.startsWith('theme.'))return themes.apply(state,role,action,body)
  switch(action) {
    case 'role.select':
      assert(state.characters.some(c=>c.id===body.id))
      state.current=body.id
      break
    case 'role.add': {
      assert(state.characters.length<64,'ROLE_LIMIT')
      const added = starter(randomUUID(),ui.wardrobe)
      added.name=limit(body.name,32)
      added.roman=cut(body.roman,48)
      added.tagline=cut(body.tagline,80)
      added.prompt=cut(body.prompt,16000) || ui.persona.base.replaceAll('{NAME}',added.name)
      state.characters.push(added)
      state.current=added.id
      break
    }
    case 'role.update':
      assert(role.id===body.id)
      role.name=limit(body.name,32)
      role.roman=cut(body.roman,48)
      role.tagline=cut(body.tagline,80)
      role.prompt=limit(body.prompt,16000)
      break
    case 'role.restore': {
      assert(Object.hasOwn(personas,role.id))
      const {name,roman,tagline,prompt}=personas[role.id]
      Object.assign(role,{name,roman,tagline,prompt})
      break
    }
    case 'role.remove':
      assert(role.id===body.id && !Object.hasOwn(personas,role.id))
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
        found={id:randomUUID(),...require('./rana.cjs').preset(model)}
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
      state.desktop={...flags(['follow','pass','front','locked','bubble','quiet','panel','auto','portrait','eco','toolbar','bilingual'],src),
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
  const clear=db.prepare('DELETE FROM messages WHERE owner=?')
  const insert=db.prepare('INSERT INTO messages(owner,author,text,time,mode,emotion,image,ja,excerpt) VALUES(?,?,?,?,?,?,?,?,?)')
  const recent=db.prepare('SELECT * FROM messages WHERE owner=? AND id<? ORDER BY id DESC LIMIT ?')
  const secret=db.prepare('SELECT cipher FROM credentials WHERE endpoint=?')
  function save(next) {write.run(JSON.stringify(next));state=next}
  return {
    get state() {return state},
    get role() {return state.characters.find(c=>c.id===state.current)},
    get firstRun(){return !existing},
    seed(models,cores){
      const next=structuredClone(state)
      const role=next.characters.find(c=>c.id==='rana')
      if(require('./rana.cjs').seed(role,models,cores))save(next)
    },
    exportRole(){
      const {name,roman,tagline,prompt,active,looks}=this.role
      return JSON.stringify({format:'suzu.character/1',name,roman,tagline,prompt,active,looks:looks.filter(o=>o.id!=='text')},null,2)
    },
    importRole(text) {
      assert(text.length<=2000000,'LIMIT')
      let profile
      try{profile=JSON.parse(text)}catch{throw Error('INVALID')}
      assert(profile?.format==='suzu.character/1' && Array.isArray(profile.looks))
      const next=structuredClone(state)
      update(next,'role.add',profile,[],ui)
      const role=next.characters.at(-1)
      for(const item of profile.looks.slice(0,255)) {
        assert(item && /^[a-f0-9]{64}$/.test(item.modelId))
        const id=randomUUID()
        role.looks.push({id,name:limit(item.name,64),modelId:item.modelId,look:appearance(item.look||{}),favorite:!!item.favorite})
        if(item.id===profile.active)role.active=id
      }
      save(next)
    },
    position(pos){save({...state,position:pos})},
    update(action,body,models=[]) {
      const next=structuredClone(state)
      update(next,action,body,models,ui)
      tx(()=>{ if(action==='role.remove')clear.run(body.id);write.run(JSON.stringify(next)) })
      state=next
    },
    history(owner,before,limit=40) {
      return recent.all(owner,Number.isSafeInteger(before)?before:Number.MAX_SAFE_INTEGER,cap(limit,0,80,40)).reverse()
    },
    clear(owner){clear.run(owner)},
    append(owner,{text,image=false,excerpt=false,mode,answer,emotion,ja}) {
      tx(()=>{
        insert.run(owner,'user',text,Date.now(),mode,null,Number(image),'',Number(excerpt))
        insert.run(owner,'assistant',answer,Date.now(),mode,emotion,0,ja||'',0)
      })
    },
    hasKey(endpoint) {return !!secret.get(endpoint)},
    key(endpoint){ const enc=secret.get(endpoint); return enc?Buffer.from(enc.cipher):null },
    configure(ai,encrypted) {
      const next={...state,ai}
      tx(()=>{
        if (encrypted===null) db.prepare('DELETE FROM credentials WHERE endpoint=?').run(ai.base)
        else if (encrypted) db.prepare('INSERT OR REPLACE INTO credentials(endpoint,cipher) VALUES(?,?)').run(ai.base,encrypted)
        write.run(JSON.stringify(next))
      })
      state=next
    },
    close(){db.close()}
  }
}
module.exports={openStore,personas,cap,cut,assert,limit,appearance}
