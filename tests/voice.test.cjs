'use strict'
require('./fixtures.cjs')
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {once}=require('node:events')
const {createServer}=require('node:http')
const {openStore}=require('../electron/data.cjs')
const {config,request,normalizeAuth}=require('../electron/speech-api.cjs')
const lines=require('../electron/personas.cjs').banks.rana.pairs
const {createVoice,filename,chunks}=require('../electron/voice.cjs')
const ui=require('../resources/ui.json')
const jp=require('../resources/personas/rana.ja.json').lines
const wav=Buffer.alloc(600)
wav.write('RIFF')
wav.write('WAVE',8)
const auth=normalizeAuth()
const clip={bytes:wav,type:'audio/wav',source:'live',rate:1}
const fixed=jp.tap[0]
const line={ja:fixed,text:lines.get(fixed),channel:'interaction',owner:'rana'}
const reply={ja:'猫が来た。',text:'来了只猫。',owner:'rana',channel:'reply',emotion:'happy'}

async function server(t){
  const calls=[]
  const http=createServer(async(req,res)=>{
    const buf=[]
    for await(const b of req)buf.push(b)
    calls.push({url:req.url,method:req.method,headers:req.headers,body:buf.length?JSON.parse(Buffer.concat(buf)):null})
    if(req.url==='/redirect')res.writeHead(302,{location:'/other'}).end()
    else if(req.url==='/huge')res.end(Buffer.alloc(6*1024*1024+5))
    else if(req.url==='/error')res.writeHead(403).end('do not leak this')
    else if(req.url==='/json')res.end(JSON.stringify({audio:[{data:'data:audio/wav;base64,'+wav.toString('base64')}]}))
    else if(req.url==='/bad')res.end('not audio')
    else res.end(wav)
  })
  http.listen(0,'127.0.0.1')
  await once(http,'listening')
  t.after(()=>{http.closeAllConnections();http.close()})
  return {base:'http://127.0.0.1:'+http.address().port,calls}
}
function context(t,send,installed=true){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-play-'))
  fs.mkdirSync(path.join(dir,'rana'))
  if(installed)for(const ja of [fixed,jp.idle[0]])fs.writeFileSync(path.join(dir,'rana',filename(ja)),wav)
  const store=openStore(path.join(dir,'test.sqlite'),ui)
  const safeStorage={isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async(s,id)=>Buffer.from(JSON.stringify([s,id])).reverse(),
    decryptStringAsync:async(b,id)=>{
      const [result,actual]=JSON.parse(Buffer.from(b).reverse())
      assert.equal(id,actual)
      return {result}
    }}
  const packs=require('./local-packs.cjs')(dir)
  if(installed)packs.attach(store)
  const voice=createVoice({store,safeStorage,send,packs})
  const configure=(cfg,more)=>voice.configure({owner:store.role.id,config:{...voice.view(false),...cfg},...more})
  const play=(v,part=0)=>voice.audio({...v,revision:voice.view(true).revision,part})
  t.after(()=>{voice.clear();store.close();fs.rmSync(dir,{recursive:true,force:true})})
  return {voice,play,store,configure,dir}
}
test('voice pack has an unambiguous text identity and covers reserve lines',()=>{
  assert.equal(lines.size,167)
  assert.equal(new Set([...lines.keys()].map(filename)).size,167)
  assert([...lines].every(([ja,zh])=>ja.trim()&&zh.trim()))
})
test('pack precedes network, idle counts as companion, live mode skips pack and caches',async t=>{
  const calls=[]
  const {voice,configure,play}=context(t,async(...args)=>{calls.push(args);return clip})
  assert.equal(voice.view(false).count,2)
  assert.equal(voice.view(false).style,'deadpan')
  assert.equal((await play(line)).source,'pack')
  assert.equal((await play({...line,ja:jp.idle[0],text:lines.get(jp.idle[0]),channel:'companion'})).source,'pack')
  await configure({speed:1.1,mode:'pack'})
  assert.equal((await play(line)).rate,1.1)
  voice.announce('reply',reply)
  assert.equal(await play(reply),null)
  assert.equal(calls.length,0)
  await configure({mode:'live'})
  assert.equal((await play(line)).source,'live')
  await play(line)
  assert.equal(calls.length,1)
  await configure({style:'soft'})
  await play(line)
  assert.equal(calls.length,2)
  assert.equal(calls[1][0].style,'soft')
})
test('missing line and missing service fall back without submitting arbitrary renderer text',async t=>{
  let count=0
  const {voice,configure,play,dir}=context(t,async()=>{count++;throw Error('offline')})
  fs.unlinkSync(path.join(dir,'rana',filename(fixed)))
  await assert.rejects(play({...line,ja:'未授权文字'}),/CANCEL/)
  await assert.rejects(play(reply),/CANCEL/)
  assert.equal(count,0)
  await assert.rejects(play(line),/offline/)
  await configure({mode:'pack'})
  assert.equal(await play(line),null)
  assert.equal(count,1)
  await configure({interaction:false})
  await assert.rejects(play(line),/CANCEL/)
  voice.announce('reply',{...reply,ja:''})
  assert.equal(await play({...reply,ja:''}),null)
})
test('voice permissions and credentials bound to owner, provider and endpoint; hidden from state and exports',async t=>{
  const keys=[]
  const {voice,configure,play,store}=context(t,async(_cfg,_text,_emotion,auth)=>{keys.push(auth);return clip})
  const endpoint='https://voice.invalid/v1'
  await assert.rejects(configure({endpoint}),/确认/)
  await configure({endpoint,remote:true,mode:'live',provider:'custom'},{key:'qa-test-token',headers:'X-Test: hidden'})
  assert.equal(voice.view(false).hasKey,true)
  assert(!JSON.stringify([voice.view(false),store.state,voice.view(true)]).includes('qa-test-token'))
  assert(!JSON.stringify(voice.view(true)).includes(endpoint))
  await play(line)
  assert.equal(keys[0].key,'qa-test-token')
  await configure({endpoint:endpoint+'-other'})
  await play(line)
  assert.deepEqual(keys[1],auth)
  await configure({endpoint,provider:'suzu'})
  await play(line)
  assert.deepEqual(keys[2],auth)
  assert(voice.hasKey({endpoint,provider:'custom'}))
  store.update('role.add',{name:'other'})
  assert(!voice.view(true).enabled)
  assert(!voice.hasKey({endpoint,provider:'custom'}))
  await assert.rejects(play(line),/CANCEL/)
  store.update('role.select',{id:'rana'})
  await configure({endpoint,provider:'custom'},{forget:true})
  assert(!voice.hasKey({endpoint,provider:'custom'}))
})
test('voice language remains independent of caption mode and realtime costs are gated',async t=>{
  const sent=[]
  const {voice,store,configure,play}=context(t,async(_cfg,text)=>{sent.push(text);return clip})
  store.update('desktop',{bilingual:false})
  assert(voice.wantsJa('reply'))
  await configure({reply:false})
  assert(!voice.wantsJa('reply'))
  assert(voice.wantsJa('companion'))
  await configure({reply:true,mode:'pack'})
  assert(!voice.wantsJa('reply'))
  store.update('desktop',{japaneseOnly:true})
  assert(voice.wantsJa('reply'))
  assert(!store.state.desktop.bilingual)
  await configure({language:'zh',mode:'live',provider:'custom'})
  voice.announce('reply',reply)
  await play(reply)
  assert.deepEqual(sent,[reply.text])
})
test('cancel pending synthesis, discard stale revision and avoid caching a late response',async t=>{
  let resolve,started
  const ready=new Promise(r=>{started=r})
  let calls=0
  const {voice,configure,play}=context(t,async()=>{
    if(++calls>1)return clip
    started()
    return new Promise(r=>{resolve=r})
  })
  const stamp=voice.view(true).revision
  voice.announce('reply',reply)
  const prior=assert.rejects(play(reply),/CANCEL/)
  await ready
  await play(line)
  await prior
  resolve(clip)
  await play(reply)
  assert.equal(calls,2)
  await configure({speed:1.25})
  await assert.rejects(voice.audio({...line,revision:stamp}),/CANCEL/)
})
test('long replies are requested one segment at a time without dropping emoji or words',async t=>{
  const text='猫がゆっくり歩いてる。'.repeat(5)+'もう一度見てみたい。'
  const parts=chunks(text,'ja')
  assert(parts.length>1 && parts.every(s=>s.length<=36))
  assert.equal(parts.join(''),text)
  const sent=[]
  const {voice,play}=context(t,async(_cfg,text)=>{sent.push(text);return clip})
  const v={...reply,ja:text}
  voice.announce('reply',v)
  for(const [i] of parts.entries())assert.equal((await play(v,i)).more,i<parts.length-1)
  assert.deepEqual(sent,parts)
})
test('fresh installations without a pack do not send requests until configured',async t=>{
  const {voice,play}=context(t,async()=>{throw Error('sent')},false)
  assert.equal(voice.view(true).enabled,false)
  await assert.rejects(play(line),/CANCEL/)
})
test('Suzu, native v2, custom JSON, Base64 and GET against local HTTP fixtures',async t=>{
  const {base,calls}=await server(t)
  const text='{"声":"{{model}}"}\n猫。'
  const run=(opts,auth)=>request(config({endpoint:base,...opts}),text,'happy',auth||normalizeAuth())
  const first=await run({},normalizeAuth('token'))
  assert.deepEqual(first.bytes,wav)
  assert.deepEqual(calls[0].body,{character:'rana',language:'ja',style:'deadpan',speed:1,text})
  assert.equal(calls[0].headers.authorization,'Bearer token')
  const body=JSON.stringify({text:'{{text}}',text_lang:'{{language}}',speed_factor:'{{speed}}',ref_audio_path:'example.wav'})
  await run({provider:'gpt',endpoint:base+'/tts',speed:1.1,body})
  assert.deepEqual(calls[1].body,{text,text_lang:'ja',speed_factor:1.1,ref_audio_path:'example.wav'})
  const custom={provider:'custom',model:'model',voice:'sample',endpoint:base+'/json',response:'audio.0.data',
    body:JSON.stringify({messages:[{text:'{{text}}'}],voice:'{{voice}}-{{emotion}}',model:'{{model}}'})}
  const result=await run(custom,normalizeAuth('abc','X-Token: {{key}}\nApp-Id: user'))
  assert.equal(calls[2].headers['x-token'],'abc')
  assert(!calls[2].headers.authorization)
  assert.deepEqual(calls[2].body,{messages:[{text}],voice:'sample-happy',model:'model'})
  assert.deepEqual(result.bytes,wav)
  await run({provider:'custom',method:'GET',body:'{"q":"{{text}}"}'})
  assert.equal(new URL(calls[3].url,base).searchParams.get('q'),text)
})
test('block insecure destinations, invalid templates, protected headers, redirects, large or invalid data',async t=>{
  const {base,calls}=await server(t)
  for(const endpoint of ['http://192.168.1.8/tts','https://user:password@example.com','file:///tmp/x','https://example.com/?key=1']){
    assert.throws(()=>config({endpoint,enabled:true,remote:true}))
  }
  for(const body of ['[1]','{}','{"a":"{{text}} {{key}}"}','{"a":"{{text}} {{unknown}}"}']){
    assert.throws(()=>config({provider:'custom',body}))
  }
  assert.throws(()=>normalizeAuth('token','Host: test.invalid'))
  assert.throws(()=>normalizeAuth('token','Content-Length: 0'))
  for(const name of ['bad','huge','error','redirect']){
    await assert.rejects(request(config({endpoint:base+'/'+name}),'猫','happy',auth),e=>!e.message.includes('do not leak'))
  }
  assert.equal(calls.length,4)
})
