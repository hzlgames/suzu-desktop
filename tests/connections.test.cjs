'use strict'
require('./fixtures.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {openStore}=require('../electron/data.cjs')
const {createChat}=require('../electron/chat.cjs')
const lines=require('../electron/personas.cjs').banks.rana.pairs
const {createVoice,filename}=require('../electron/voice.cjs')
const {parseVoices,createSystemSpeech}=require('../electron/system-speech.cjs')
const {interactionLines}=require('../electron/lines.cjs')
const {fixture}=require('./http-fixture.cjs')
const ui=require('../resources/ui.json')
const wav=Buffer.alloc(128)
wav.write('RIFF')
wav.write('WAVE',8)
const memoryVault=()=>({
  isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async(s,id)=>Buffer.from(JSON.stringify([s,id])).reverse(),
  decryptStringAsync:async(bytes,id)=>{
    const [result,actual]=JSON.parse(Buffer.from(bytes).reverse())
    assert.equal(actual,id)
    return {result}
  }
})
function context(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-profiles-'))
  const file=path.join(dir,'test.db')
  const safeStorage=memoryVault()
  const ctx={file,dir,safeStorage}
  function reopen(edit){
    if(ctx.store){
      ctx.store.close()
      if(edit){
        const db=new DatabaseSync(file)
        const data=JSON.parse(db.prepare('SELECT data FROM config WHERE id=1').get().data)
        edit(data)
        db.prepare('UPDATE config SET data=? WHERE id=1').run(JSON.stringify(data))
        db.close()
      }
    }
    ctx.store=openStore(file,ui)
    ctx.chat=createChat({store:ctx.store,safeStorage,notify:()=>{}})
  }
  ctx.reopen=reopen
  reopen()
  t.after(()=>{ctx.store.close();fs.rmSync(dir,{force:true,recursive:true})})
  return ctx
}
test('shared AI survives upgrade; independent AI at the identical endpoint has distinct key, headers and restore behavior',async t=>{
  const api=await fixture()
  t.after(()=>api.close())
  const ctx=context(t)
  const ai={...ctx.store.state.ai,preset:'custom',base:api.base,model:'shared'}
  await ctx.chat.configure({ai,key:'shared-value',headers:'X-Scope: shared-tag'})
  ctx.reopen(data=>{delete data.connections})
  const old={owner:'rana',scope:'default'}
  const one={owner:'rana',scope:'role'}
  assert.equal(ctx.store.aiScope,'default')
  await ctx.chat.test({...old,ai})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer shared-value')
  assert.equal(api.requests.at(-1).headers['x-scope'],'shared-tag')
  assert(!ctx.chat.hasKey({...one,base:ai.base}))
  assert(!ctx.chat.hasHeaders({...one,base:ai.base}))
  await ctx.chat.test({...one,ai})
  assert.equal(api.requests.at(-1).headers.authorization,undefined)
  assert.equal(api.requests.at(-1).headers['x-scope'],undefined)
  await ctx.chat.configure({...one,ai:{...ai,model:'private'},key:'first-value',headers:'X-Scope: first-tag'})
  assert(!JSON.stringify([ctx.store.aiSettings(),ctx.store.state]).includes('first-value'))
  ctx.reopen()
  const {store,chat}=ctx
  assert.equal(store.aiSettings().scope,'role')
  assert.equal(store.state.ai.model,'private')
  await chat.send({owner:'rana',text:'for the first role'})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer first-value')
  assert.equal(api.requests.at(-1).headers['x-scope'],'first-tag')
  assert.equal(api.requests.at(-1).body.model,'private')
  store.update('role.add',{name:'Second'})
  const two={owner:store.role.id,scope:'role'}
  assert.equal(store.aiScope,'default')
  assert.equal(store.state.ai.model,'shared')
  assert(!JSON.stringify(store.aiSettings()).includes('private'))
  await chat.send({owner:two.owner,text:'for the second role'})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer shared-value')
  assert(!api.requests.at(-1).text.includes('for the first role'))
  assert(!chat.hasKey({...two,base:ai.base}))
  await chat.configure({...two,ai,key:'second-value',headers:'X-Scope: second-tag'})
  assert.equal(store.aiSettings().shared,0)
  await chat.test({ai})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer second-value')
  assert.equal(api.requests.at(-1).headers['x-scope'],'second-tag')
  await chat.configure({...two,ai:{...ai,preset:'offline'}})
  assert.equal(store.aiSettings().presets.role.custom.model,'shared')
  assert.equal(store.state.ai.preset,'offline')
  await chat.configure({...two,ai:store.aiSettings().presets.role.custom})
  await chat.configure({...two,scope:'default',inherit:true})
  assert.equal(store.aiScope,'default')
  assert.equal(store.aiSettings().role.model,'shared')
  assert.equal(store.aiSettings().shared,1)
  await chat.test({ai})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer shared-value')
  await chat.configure({...two,scope:'default',ai:{...ai,model:'new default'}})
  store.update('role.select',{id:'rana'})
  assert.equal(store.state.ai.model,'private')
  assert.equal(store.aiSettings().default.model,'new default')
  await chat.configure({...old,inherit:true})
  assert.equal(store.state.ai.model,'new default')
  assert.equal(store.aiSettings().shared,2)
  await chat.configure({...one,ai:store.aiSettings().role})
  assert.equal(store.state.ai.model,'private')
  await chat.test({...one,ai})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer first-value')
  await chat.configure({...one,ai,forget:true,headers:''})
  assert(!chat.hasKey(ai.base) && !chat.hasHeaders(ai.base))
  assert(chat.hasKey({...old,base:ai.base}) && chat.hasHeaders({...old,base:ai.base}))
  store.update('role.select',{id:two.owner})
  const ids=store.aiBindings(ai.base,'role')
  assert(store.hasKey(ids.key) && store.hasKey(ids.headers))
  store.update('role.remove',{id:two.owner})
  assert(!store.hasKey(ids.key) && !store.hasKey(ids.headers))
  assert(!store.state.connections.roles[two.owner])
  assert(store.hasKey(ai.base))
})
test('stale role requests cannot probe, test or change another role while system credentials are pending',async t=>{
  const {store,chat,safeStorage}=context(t)
  const ai={...store.state.ai,preset:'custom',base:'http://127.0.0.1:1',model:'sample'}
  const prior={owner:'rana',scope:'role',ai,key:'stale-value'}
  const pending=Promise.withResolvers()
  const started=Promise.withResolvers()
  safeStorage.encryptStringAsync=async()=>{started.resolve();return pending.promise}
  const task=chat.configure(prior)
  await started.promise
  store.update('role.add',{name:'Another'})
  pending.resolve(Buffer.from('stale'))
  await assert.rejects(task,/CANCEL/)
  await assert.rejects(chat.configure(prior),/CANCEL/)
  await assert.rejects(chat.test(prior),/CANCEL/)
  await assert.rejects(chat.configure({...prior,scope:'default',inherit:true}),/CANCEL/)
  await assert.rejects(chat.configure({ai,scope:'role'}),/CANCEL/)
  assert(!chat.hasKey({...prior,base:ai.base}))
  assert.equal(store.state.ai.preset,'offline')
  assert.equal(store.aiSettings().role,undefined)
  store.update('role.select',{id:'rana'})
  assert.equal(store.aiSettings().role,undefined)
})
test('local speech lists Chinese and Japanese voices only, deduplicates, honors explicit choice and never substitutes a missing voice',async()=>{
  const catalog=parseVoices([
    'Kyoko               ja_JP    # test','Eddy (日语（日本）)       ja_JP   # test',
    'Tingting (中文（中国大陆）) zh_CN    # test','Tingting (中文（中国大陆）) zh_CN    # test',
    'Microsoft Huihui Desktop\tzh-CN','Annabelle en_US # test','bad','unknown'
  ].join('\r\n'))
  assert.equal(catalog.length,4)
  const calls=[]
  const native=createSystemSpeech({enumerate:async()=>catalog,speak:async(...args)=>{calls.push(args);return wav}})
  assert.equal(await native.select({language:'zh'}),'Tingting (中文（中国大陆）)')
  assert.equal(await native.select({language:'ja'}),'Kyoko')
  await assert.rejects(native.select({language:'zh',voice:'Kyoko'}),/安装/)
  await assert.rejects(native.select({language:'ja',voice:'missing'}),/安装/)
  const clip=await native.audio({language:'zh',voice:'Microsoft Huihui Desktop',speed:1.2},'你好。',new AbortController().signal)
  assert.equal(clip.type,'audio/wav')
  assert.equal(clip.rate,1.2)
  assert.deepEqual(calls[0].slice(0,2),['Microsoft Huihui Desktop','你好。'])
})
test('name alone cannot grant a private voice or play another role’s clips',async t=>{
  const ctx=context(t)
  const {store,safeStorage,dir}=ctx
  const ja=interactionLines(store.role).pat[0].ja
  const text=lines.get(ja)
  fs.mkdirSync(path.join(dir,'rana'))
  fs.writeFileSync(path.join(dir,'rana',filename(ja)),wav)
  const calls=[]
  const system=createSystemSpeech({
    enumerate:async()=>[{name:'local',language:'zh',locale:'zh-CN'}],
    speak:async(name,text)=>{calls.push({name,text});return wav}
  })
  const packs=require('./local-packs.cjs')(dir)
  packs.attach(store)
  const voice=createVoice({store,safeStorage,packs,system,send:async()=>{throw Error('unexpected network synthesis')}})
  assert.equal(voice.view(false).count,1)
  assert.equal(voice.view(false).provider,'suzu')
  const saved=voice.view(false)
  store.update('role.add',{name:'同名副本',voice:saved,ai:{preset:'suzu'},voicePresets:{suzu:saved}})
  voice.clear()
  const owner=store.role.id
  assert.notEqual(owner,'rana')
  assert.equal(voice.view(false).count,0)
  assert.equal(voice.view(false).provider,'system')
  assert.equal(voice.view(false).enabled,false)
  assert.deepEqual(voice.view(false).presets,{})
  assert.equal(voice.view(true).endpoint,undefined)
  await assert.rejects(voice.configure({owner,config:saved}),/语音模板/)
  await assert.rejects(voice.preview({owner,config:saved}),/语音模板/)
  await assert.rejects(voice.preview({owner,config:voice.view(false),pack:true}),/没有固定/)
  const config={...voice.view(false),voice:'local',enabled:true}
  await voice.configure({owner,config})
  const play=(channel,value)=>voice.audio({owner,channel,revision:voice.view(true).revision,...value})
  await assert.rejects(play('interaction',{text,ja}),/CANCEL/)
  const personal={text:'喂，今天想听点什么？',ja:''}
  store.update('role.update',{...store.role,lines:{pat:personal}})
  assert.equal((await play('interaction',personal)).type,'audio/wav')
  assert.deepEqual(calls[0],{name:'local',text:personal.text})
  await assert.rejects(play('interaction',{text:personal.text,ja}),/CANCEL/)
  await assert.rejects(play('companion',personal),/CANCEL/)
  await assert.rejects(play('reply',personal),/CANCEL/)
  await play('companion',interactionLines(store.role).idle[0])
  assert.equal(calls.length,2)
  const endpoint='https://voice.invalid/v1'
  await voice.configure({owner,config:{...config,provider:'custom',voice:'personal',model:'custom-model',remote:true,
    endpoint,body:'{"text":"{{text}}","voice":"{{voice}}"}'},key:'voice-value'})
  await voice.configure({owner,config})
  assert.equal(voice.view(false).presets.custom.voice,'personal')
  assert.equal(voice.view(true).presets,undefined)
  assert(!JSON.stringify([store.state,voice.view(false)]).includes('voice-value'))
  const id='speech:'+owner+':custom:'+endpoint
  assert(store.hasKey(id))
  store.update('role.select',{id:'rana'})
  voice.clear()
  assert.equal(voice.view(false).provider,'suzu')
  assert.equal(voice.view(false).presets.custom,undefined)
  assert(!voice.hasKey({provider:'custom',endpoint,owner}))
  await assert.rejects(play('interaction',personal),/CANCEL/)
  store.update('role.select',{id:owner})
  assert.equal(voice.view(false).voice,'local')
  store.update('role.remove',{id:owner})
  assert(!store.hasKey(id))
  assert.equal(store.state.voicePresets[owner],undefined)
})
test('legacy private service on a different role remains silent until explicitly reconfigured',async t=>{
  const ctx=context(t)
  ctx.store.update('role.add',{name:'Legacy'})
  ctx.reopen(data=>{
    data.characters.at(-1).voice={provider:'suzu',enabled:true,mode:'hybrid',language:'ja',volume:39,character:'rana',voice:'rana'}
  })
  const {store,safeStorage,dir}=ctx
  const voice=createVoice({store,safeStorage,send:async()=>{throw Error('unexpected network synthesis')}})
  const view=voice.view(false)
  assert.equal(view.enabled,false)
  assert.equal(view.provider,'system')
  assert.equal(view.language,'zh')
  assert.equal(view.volume,39)
  assert(!JSON.stringify(view).includes('rana'))
  await assert.rejects(voice.audio({owner:store.role.id,channel:'interaction',revision:view.revision,...interactionLines(store.role).pat[0]}),/CANCEL/)
})
test('switching the account scope revokes automatic web and screen consent even for the exact same endpoint and model',async t=>{
  const {store,chat,dir}=context(t)
  const {createReader}=require('../electron/reader.cjs')
  const ai={...store.state.ai,preset:'custom',base:'http://localhost:9090/v1',model:'same',vision:true}
  await chat.configure({ai})
  const reader=createReader({data:dir,store,chat,notify(){},available:()=>true,
    vision:{available:()=>true,sleep(){}},bridgeFactory:()=>({live:()=>true,start(){},close(){}})})
  t.after(()=>reader.close())
  await reader.configure({key:'register'})
  const grant=async()=>{
    await reader.configure({key:'cloud',value:true,publicWeb:true})
    await reader.configure({key:'screen',value:true})
    assert(reader.snapshot().cloud && reader.snapshot().screen.enabled)
  }
  const revoked=()=>{
    reader.sync()
    assert(!reader.snapshot().cloud && !reader.snapshot().publicWeb && !reader.snapshot().screen.enabled)
  }
  await grant()
  await chat.configure({ai,owner:'rana',scope:'role'})
  revoked()
  await grant()
  await chat.configure({owner:'rana',scope:'default',inherit:true})
  revoked()
  await chat.configure({ai,owner:'rana',scope:'role'})
  reader.sync()
  await grant()
  store.update('role.add',{name:'Another'})
  await chat.configure({ai,owner:store.role.id,scope:'role'})
  revoked()
})
test('switching roles twice during credential saves invalidates both stale operations; remote voice preview needs permission even when disabled',async t=>{
  const {store,chat,dir,safeStorage}=context(t)
  const tasks=Promise.withResolvers(),both=Promise.withResolvers()
  let total=0
  safeStorage.encryptStringAsync=async()=>{
    if(++total===2)both.resolve()
    return tasks.promise
  }
  const voice=createVoice({store,safeStorage,send:async()=>assert.fail('unexpected request')})
  const config={...voice.view(false),provider:'custom',body:'{"text":"{{text}}"}',endpoint:'https://test.invalid/v1'}
  await assert.rejects(voice.preview({owner:store.role.id,config}),/确认/)
  const save=voice.configure({owner:store.role.id,config:{...config,remote:true,enabled:true},key:'private-voice'})
  const ai={...store.state.ai,preset:'custom',base:'https://test.invalid',model:'stale'}
  const connection=chat.configure({ai,owner:store.role.id,scope:'role',key:'private-ai'})
  await both.promise
  store.update('role.add',{name:'Another'})
  chat.stop();voice.clear()
  store.update('role.select',{id:'rana'})
  chat.stop();voice.clear()
  tasks.resolve(Buffer.from('stale'))
  await Promise.all([assert.rejects(save,/CANCEL/),assert.rejects(connection,/CANCEL/)])
  assert(!voice.hasKey(config))
  assert(!chat.hasKey({base:ai.base,owner:'rana',scope:'role'}))
  assert.equal(voice.view(false).provider,'system')
  assert.equal(store.aiScope,'default')
})
