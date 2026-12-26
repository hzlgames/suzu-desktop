'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {fixture}=require('./http-fixture.cjs')
const {ask,messagesFor,preview,unpack,normalizeEndpoint,normalizeAi,localReply}=require('../electron/dialogue.cjs')
const {createChat}=require('../electron/chat.cjs')
const {openStore,personas}=require('../electron/data.cjs')
const ui=require('../resources/ui.json')
const jp=require('../resources/personas/rana.ja.json')
const float=require('../resources/float.json')
const demo=async t=>{
  const api=await fixture()
  const db=openStore(':memory:',ui)
  const events=[],captures=[]
  const image=Buffer.from('one-time in-memory photo')
  const thumb={isEmpty:()=>false,toDataURL:()=>'data:image/png;base64,AAAA',toJPEG:()=>image}
  const sources=[{name:'Suzu 铃音',id:'own',thumbnail:thumb},{name:'QA Test',id:'one',thumbnail:thumb}]
  const safeStorage={
    isEncryptionAvailable:()=>true,encryptString:()=>Buffer.from('test-cipher'),
    decryptString:bytes=>{assert.equal(bytes.toString(),'test-cipher');return 'test-token'}
  }
  const desktopCapturer={async getSources(req){captures.push(req);return sources}}
  const chat=createChat({
    store:db,notify:(name,data)=>events.push({name,data}),safeStorage,
    systemPreferences:{getMediaAccessStatus:()=> 'granted'},desktopCapturer
  })
  t.after(()=>{chat.stop();db.close();api.close()})
  const ai={...db.state.ai,preset:'custom',base:api.base,model:'fixture'}
  return {api,db,chat,ai,safeStorage,desktopCapturer,events,captures,image,sources}
}
test('only explicit endpoints, HTTP limited to loopback, endpoint credentials remain separate', async t=>{
  assert.equal(normalizeEndpoint('https://example.test/v1/chat/completions/'),'https://example.test/v1')
  assert.equal(normalizeEndpoint('http://[::1]:11434/v1/'),'http://[::1]:11434/v1')
  for(const base of ['bad','file:///home/test','http://example.test/','https://user:password@example.test/','https://example.test/?key=foo','http://localhost.example.test','https://example.test#x']){
    assert.throws(()=>normalizeEndpoint(base),/BAD_URL/)
  }
  const {ai,chat,safeStorage,db,api}=await demo(t)
  safeStorage.isEncryptionAvailable=()=>false
  assert.throws(()=>chat.configure({ai,key:'private'}),/LOCKED/)
  safeStorage.isEncryptionAvailable=()=>true
  chat.configure({ai,key:'test-token'})
  assert.equal(chat.hasKey(ai.base+'/chat/completions'),true)
  assert.equal(chat.hasKey(ai.base+'/unrelated'),false)
  assert.equal(JSON.stringify(db.state).includes('test-token'),false)
  assert.equal(await chat.test({ai}),true)
  assert.equal(api.requests[0].headers.authorization,'Bearer test-token')
  assert.deepEqual(api.requests[0].body.messages,[{role:'user',content:ui.connect.testMsg}])
  await chat.test({ai:{...ai,base:ai.base+'/other'}})
  assert.equal(api.requests[1].headers.authorization,undefined)
  chat.configure({ai,forget:true})
  assert.equal(chat.hasKey(ai.base),false)
  await assert.rejects(ask({ai:{...ai,base:'https://example.test'},messages:[]}),/NO_KEY/)
})
test('untrusted excerpt, vision attachment and context separation; never replay raw attachments',async t=>{
  const {ai,db,chat,captures,api,image,events}=await demo(t)
  await assert.rejects(chat.windows(),/OFFLINE/)
  await assert.rejects(chat.send({owner:'rana',text:'QA',excerpt:'sample'}),/OFFLINE/)
  chat.configure({ai:{...ai,vision:false}})
  await assert.rejects(chat.windows(),/VISION/)
  assert.equal(captures.length,0)
  chat.configure({ai})
  const candidates=await chat.windows()
  assert.equal(candidates.length,1)
  assert.equal(candidates[0].name,'QA Test')
  assert.equal(captures.length,1)
  const preview=await chat.choose(candidates[0].id)
  assert.equal(api.requests.length,0)
  assert.equal(captures.length,2)
  assert.ok(!preview.image.includes('QA Test'))
  assert.equal(preview.image,'data:image/jpeg;base64,'+image.toString('base64'))
  await assert.rejects(chat.send({owner:'rana',text:'QA',attachment:'stale'}),/IMAGE/)
  await chat.send({owner:'rana',text:'QA',attachment:preview.id,excerpt:'local excerpt'})
  const request=api.requests[0]
  assert.equal(request.url,'/v1/chat/completions')
  assert.equal(request.body.response_format.type,'json_object')
  assert.equal(request.body.messages[0].content.includes(float.excerptRule),true)
  const content=request.body.messages.at(-1).content
  assert.deepEqual(JSON.parse(content[0].text),{question:'QA',excerpt:'local excerpt'})
  assert.equal(content[1].image_url.url,preview.image)
  const history=db.history('rana')
  assert.equal(history.length,2)
  assert.equal(history[0].excerpt,1)
  assert.equal(history[0].image,1)
  assert.equal(history[1].text,api.response.text)
  assert.equal(history[1].ja,api.response.ja)
  assert.equal(JSON.stringify(history).includes('local excerpt'),false)
  assert.equal(JSON.stringify(history).includes('base64'),false)
  assert.ok(events.some(e=>e.name==='writing' && !e.data.text.includes('{')))
  assert.ok(events.at(-1).name==='reply')
  await assert.rejects(chat.send({owner:'rana',text:'QA',attachment:preview.id}),/IMAGE/)
  await chat.send({owner:'rana',text:'next'})
  assert.equal(api.requests[1].text.includes('local excerpt'),false)
  assert.equal(api.requests[1].text.includes('base64'),false)
})
test('discard, stale source and model changes invalidate window selections',async t=>{
  const {chat,ai,sources}=await demo(t)
  chat.configure({ai})
  let [item]=await chat.windows()
  chat.clearShot()
  await assert.rejects(chat.choose(item.id),/IMAGE/)
  ;[item]=await chat.windows()
  const shot=await chat.choose(item.id)
  chat.configure({ai:{...ai,model:'json'}})
  await assert.rejects(chat.send({owner:'rana',text:'x',attachment:shot.id}),/IMAGE/)
  ;[item]=await chat.windows()
  sources.pop()
  await assert.rejects(chat.choose(item.id),/IMAGE/)
})
test('cancel, concurrent sends, provider failures and invalid output cannot persist partial messages',async t=>{
  const {chat,ai,db,api}=await demo(t)
  chat.configure({ai:{...ai,model:'pending'}})
  const pending=chat.send({owner:'rana',text:'partial'})
  for(let i=0;i<50&&!api.requests.length;i++)await delay(10)
  assert.equal(chat.busy(),true)
  await assert.rejects(chat.send({owner:'rana',text:'duplicate'}),/BUSY/)
  assert.throws(()=>chat.configure({ai}),/BUSY/)
  chat.stop()
  await assert.rejects(pending,/CANCEL/)
  assert.equal(chat.busy(),false)
  for(const [model,err] of [['http-401',/AUTH/],['http-429',/RATE/],['http-502',/HTTP 502/],['redirect',/NET/],['bad',/BAD_REPLY/],['empty',/BAD_REPLY/]]){
    chat.configure({ai:{...ai,model}})
    await assert.rejects(chat.send({owner:'rana',text:'no save'}),err)
  }
  assert.equal(db.history('rana').length,0)
  assert.ok(!api.requests.some(r=>r.url==='/v1/other'))
  chat.configure({ai:{...ai,model:'json',json:false}})
  await chat.send({owner:'rana',text:'ok'})
  assert.equal(api.requests.at(-1).body.response_format,undefined)
  assert.equal(db.history('rana').length,2)
})
test('personality, local dialogue and context boundaries',async t=>{
  const {db,api,chat,ai}=await demo(t)
  const first=localReply(db.role,'吉他')
  assert.ok(personas.rana.lines.guitar.includes(first.text))
  assert.ok(jp.lines.guitar.includes(first.ja))
  assert.notEqual(localReply(db.role,'吉他').text,first.text)
  assert.equal(localReply(db.role,'这个页面讲什么').emotion,'curious')
  const log=[{mode:'ai',owner:'other',author:'user',text:'other user'},
    {mode:'offline',owner:'rana',author:'user',text:'offline line'},
    {mode:'ai',owner:'rana',author:'assistant',text:'orphan'}]
  const msgs=messagesFor(db.role,log,'new',null,'',false)
  assert.equal(msgs.length,2)
  assert.equal(msgs[0].content.includes(float.translateSchema),false)
  assert.ok(msgs[0].content.includes(db.role.prompt))
  assert.equal(msgs[1].content,'new')
  chat.configure({ai:{...ai,history:0,model:'qwen3.7-plus',preset:'dashscope'}})
  await chat.send({owner:'rana',text:'one'})
  await chat.send({owner:'rana',text:'two'})
  assert.equal(api.requests.at(-1).body.enable_thinking,false)
  assert.equal(api.requests.at(-1).body.messages.length,2)
  assert.ok(api.requests.at(-1).body.messages[0].content.includes(float.translateSchema))
  chat.configure({ai:{...ai,preset:'openai',model:'gpt-5.4-mini'}})
  await chat.send({owner:'rana',text:'three'})
  assert.ok(api.requests.at(-1).body.max_completion_tokens)
  assert.equal(api.requests.at(-1).body.temperature,undefined)
  assert.equal(normalizeAi({...ai,temperature:9,history:200}).history,40)
  assert.equal(normalizeAi({...ai,temperature:9,history:200}).temperature,1.5)
})
test('stream previews never display raw JSON, model actions are allowlisted',()=>{
  assert.equal(preview('{"text":"hello'), 'hello')
  assert.equal(preview('<think>private'), '')
  assert.equal(preview('{"emotion":"happy",'), '')
  assert.deepEqual(unpack('{"text":"ok","emotion":"invalid","gesture":"invalid"}'),{text:'ok',ja:'',emotion:'neutral',gesture:'talk'})
  assert.equal(unpack('plain answer').text,'plain answer')
  assert.equal(unpack('<think>internal</think>\n```json\n{"text":"ok"}\n```').text,'ok')
  assert.throws(()=>unpack('{"text":"cut'),/BAD_REPLY/)
  assert.throws(()=>unpack('{"text":""}'),/BAD_REPLY/)
})
test('a delayed window listing cannot revive a dismissed preview',async t=>{
  const {chat,desktopCapturer,ai,sources}=await demo(t)
  let finish
  desktopCapturer.getSources=()=>new Promise(resolve=>{finish=resolve})
  chat.configure({ai})
  const pending=chat.windows()
  chat.clearShot()
  finish(sources)
  await assert.rejects(pending,/IMAGE/)
})
test('local crop only submits the bounded selection, not the original, and invalidates old handles',async t=>{
  const {chat,api,ai,sources,image}=await demo(t)
  chat.configure({ai})
  const cropped=Buffer.from('bounded selection')
  let rect
  sources[1].thumbnail.getSize=()=>({width:100,height:60})
  sources[1].thumbnail.crop=value=>{
    rect=value
    return {toJPEG:()=>cropped}
  }
  const [item]=await chat.windows()
  const original=await chat.choose(item.id)
  assert.throws(()=>chat.crop({id:original.id,rect:{x:0,y:-1,right:1,bottom:1}}),/IMAGE/)
  assert.throws(()=>chat.crop({id:original.id,rect:{x:0,y:0,right:.01,bottom:.01}}),/IMAGE/)
  const bounds={x:.121,y:.025,right:.946,bottom:.987}
  const selection=chat.crop({id:original.id,rect:bounds})
  assert.deepEqual(rect,{x:13,y:2,width:81,height:57})
  assert.equal(selection.cropped,true)
  assert.notEqual(selection.image,original.image)
  assert.throws(()=>chat.crop({id:original.id,rect:null}),/IMAGE/)
  const full=chat.crop({id:selection.id,rect:null})
  assert.equal(full.image,original.image)
  const next=chat.crop({id:full.id,rect:bounds})
  assert.equal(api.requests.length,0)
  await chat.send({owner:'rana',text:'',attachment:next.id})
  assert.ok(api.requests[0].text.includes(cropped.toString('base64')))
  assert.equal(api.requests[0].text.includes(image.toString('base64')),false)
})
