'use strict'
require('./fixtures.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {banks}=require('../electron/personas.cjs')
const {openStore}=require('../electron/data.cjs')
const {collectionOf}=require('../electron/collections.cjs')
const {interactionLines}=require('../electron/lines.cjs')
const {createSmallTalk}=require('../electron/smalltalk.cjs')
const {createVoice,filename}=require('../electron/voice.cjs')
const {localReply,ambientMessages,asideMessages}=require('../electron/dialogue.cjs')
const ui=require('../resources/ui.json')
const browse=require('../scripts/sample-browse.cjs')
function temporary(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-presets-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}
test('importable templates have complete bilingual interactions, their own asides, topics and prompts',t=>{
  const store=openStore(':memory:',ui)
  t.after(()=>store.close())
  const lengths=stock=>Object.fromEntries(Object.entries(stock).map(([k,rows])=>[k,rows.length]))
  assert.equal(Object.keys(banks).length,5)
  assert.throws(()=>store.update('role.add',{name:'test',collection:'../rana'}))
  for(const [key,b] of Object.entries(banks)){
    store.update('role.add',{collection:key,name:'QA '+b.persona.name})
    const {role}=store
    assert.equal(collectionOf(role),key)
    assert.equal(role.prompt,b.persona.prompt)
    assert.equal(b.persona.examples.length,15)
    assert.equal(Object.keys(b.stock).length,30)
    assert.deepEqual(lengths(interactionLines(role)),lengths(banks.rana.stock))
    assert.equal(b.pairs.size,167)
    assert([...b.pairs].every(([ja,text])=>ja?.trim() && text?.trim()))
    const pick=createSmallTalk(Math.random,key)
    const spare=Array.from({length:42},()=>pick())
    assert.equal(new Set(spare.map(line=>line.ja)).size,42)
    for(const {text,ja} of [...spare,...b.suggestions.map(s=>localReply(role,s))])assert.equal(b.pairs.get(ja),text)
    const prompts=[ambientMessages(role,'excerpt',true,{web:true}),asideMessages(role,true,'idea')]
    for(const [system] of prompts){
      assert(system.content.includes(role.prompt))
      assert(system.content.includes(JSON.stringify(b.persona.examples)))
      if(key!=='rana'){
        assert(!system.content.includes(browse.ranaBilingual))
        assert(!system.content.includes(banks.rana.persona.prompt))
        for(const topic of browse.topics)assert(b.stock[b.persona.topics[topic.id]])
      }
    }
    store.update('role.update',{...role,prompt:'changed',lines:{pat:{text:'patched'}}})
    store.update('role.restore',{})
    assert.equal(store.role.prompt,b.persona.prompt)
    assert.deepEqual(interactionLines(store.role),b.stock)
    assert.equal(new Set(store.state.characters.map(c=>c.name)).size,store.state.characters.length)
  }
})
test('startup upgrades only stock fields, leaves edits and explicit connections alone',t=>{
  const root=temporary(t),file=path.join(root,'db')
  let store=openStore(file,ui)
  store.update('role.add',{name:'灯',collection:'tomori'})
  store.update('role.add',{name:'custom',collection:'anon'})
  store.close()
  const db=new DatabaseSync(file)
  const data=JSON.parse(db.prepare('select data from config').get().data)
  const [,tomori,anon]=data.characters
  Object.assign(tomori,{prompt:'你是高松灯，MyGO!!!!! 的主唱。习惯仔细听，斟酌后才开口。喜欢用小石头和笔记本里的小事表达自己的心情。用自然的口吻陪对方闲聊和一起看东西。没看到的事就直说，别替他人编造经历。',
    lines:{greeting:{text:'啊，你来了。今天，也想和你说说话。',ja:'あ、来てくれた。今日も、お話ししたいな。'},tap:{text:'edited'}}})
  Object.assign(anon,{prompt:'my prompt',lines:{greeting:{text:'my greeting'}}})
  data.ai={...data.ai,preset:'custom',base:'https://local.invalid',model:'my-model',json:false}
  delete data.ai.output
  db.prepare('update config set data=?').run(JSON.stringify(data))
  db.close()
  store=openStore(file,ui)
  t.after(()=>store.close())
  assert.equal(store.state.ai.output,'prompt')
  assert.equal(store.state.ai.model,'my-model')
  assert.equal(store.state.characters[1].prompt,banks.tomori.persona.prompt)
  assert.deepEqual(store.state.characters[1].lines,{tap:{text:'edited'}})
  assert.deepEqual(store.role,anon)
})
test('a UUID selects its own pack and real-time speaker, including after renaming and attempted overrides',async t=>{
  const packDir=temporary(t),store=openStore(':memory:',ui)
  t.after(()=>store.close())
  for(const [id,bank] of Object.entries(banks)){
    fs.mkdirSync(path.join(packDir,id))
    const wav=Buffer.alloc(100)
    wav.write('RIFF');wav.write('WAVE',8);wav.write(id,44)
    fs.writeFileSync(path.join(packDir,id,filename(bank.stock.pat[0].ja)),wav)
  }
  const calls=[]
  const packs=require('./local-packs.cjs')(packDir)
  const voice=createVoice({packs,store,send:async(cfg,text)=>{
    calls.push([cfg.character,cfg.voice,text])
    return {source:'live',bytes:Buffer.alloc(100)}
  }})
  for(const [key,bank] of Object.entries(banks)){
    store.update('role.add',{name:'renamed '+key,collection:key})
    packs.attach(store)
    voice.clear()
    const owner=store.role.id
    const view=voice.view(false)
    assert.equal(view.count,1)
    assert.equal(view.bank,key)
    assert.equal(view.style,bank.style)
    assert.equal(view.mode,'hybrid')
    assert.equal(view.character,key)
    const frame={channel:'interaction',owner,revision:view.revision}
    const audio=await voice.audio({...frame,...bank.stock.pat[0]})
    assert.equal(audio.source,'pack')
    assert.equal(audio.bytes.toString('utf8',44,44+key.length),key)
    if(key!=='rana')await assert.rejects(voice.audio({...frame,...banks.rana.stock.pat[0]}),/CANCEL/)
    await voice.configure({owner,config:{...view,voice:'rana',character:'rana'}})
    voice.announce('reply',{owner,ja:'今から帰ろう。',text:'走吧。'})
    await voice.audio({channel:'reply',owner,revision:voice.view(true).revision,ja:'今から帰ろう。',text:'走吧。'})
    assert.deepEqual(calls.at(-1),[key,key,'今から帰ろう。'])
  }
  assert.equal(calls.length,5)
})
