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
const demo=async (t,options={})=>{
  const api=await fixture()
  const db=openStore(':memory:',ui)
  const events=[],captures=[]
  const image=Buffer.from('one-time in-memory photo')
  const thumb={isEmpty:()=>false,toDataURL:()=>'data:image/png;base64,AAAA',toJPEG:()=>image}
  const sources=[{name:'Suzu 铃音',id:'own',thumbnail:thumb},{name:'QA Test',id:'one',thumbnail:thumb}]
  const safeStorage={
    isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async()=>Buffer.from('test-cipher'),
    decryptStringAsync:async bytes=>{assert.equal(bytes.toString(),'test-cipher');return {result:'test-token'}}
  }
  const desktopCapturer={async getSources(req){captures.push(req);return sources}}
  const settings=[],systemPreferences={getMediaAccessStatus:()=> 'granted'}
  const shell={async openExternal(url){settings.push(url)}}
  const chat=createChat({
    store:db,notify:(name,data)=>events.push({name,data}),safeStorage,
    systemPreferences,shell,desktopCapturer,...options
  })
  t.after(()=>{chat.stop();db.close();api.close()})
  const ai={...db.state.ai,preset:'custom',base:api.base,model:'fixture'}
  return {api,db,chat,ai,settings,shell,systemPreferences,safeStorage,desktopCapturer,events,captures,image,sources}
}
test('only explicit endpoints, HTTP limited to loopback, endpoint credentials remain separate', async t=>{
  assert.equal(normalizeEndpoint('https://example.test/v1/chat/completions/'),'https://example.test/v1')
  assert.equal(normalizeEndpoint('http://[::1]:11434/v1/'),'http://[::1]:11434/v1')
  for(const base of ['bad','file:///home/test','http://example.test/','https://user:password@example.test/','https://example.test/?key=foo','http://localhost.example.test','https://example.test#x']){
    assert.throws(()=>normalizeEndpoint(base),/BAD_URL/)
  }
  const {ai,chat,safeStorage,db,api}=await demo(t)
  safeStorage.isAsyncEncryptionAvailable=async()=>false
  await assert.rejects(chat.configure({ai,key:'private'}),/LOCKED/)
  safeStorage.isAsyncEncryptionAvailable=async()=>true
  await chat.configure({ai,key:'test-token'})
  assert.equal(chat.hasKey(ai.base+'/chat/completions'),true)
  assert.equal(chat.hasKey(ai.base+'/unrelated'),false)
  assert.equal(JSON.stringify(db.state).includes('test-token'),false)
  assert.equal(await chat.test({ai}),true)
  assert.equal(api.requests[0].headers.authorization,'Bearer test-token')
  assert.deepEqual(api.requests[0].body.messages,[{role:'user',content:ui.connect.testMsg}])
  await chat.test({ai:{...ai,base:ai.base+'/other'}})
  assert.equal(api.requests[1].headers.authorization,undefined)
  await chat.configure({ai,forget:true})
  assert.equal(chat.hasKey(ai.base),false)
  await assert.rejects(ask({ai:{...ai,base:'https://example.test'},messages:[]}),/NO_KEY/)
})
test('untrusted excerpt, vision attachment and context separation; never replay raw attachments',async t=>{
  const {ai,db,chat,captures,api,image,events}=await demo(t)
  await assert.rejects(chat.windows(),/OFFLINE/)
  await assert.rejects(chat.send({owner:'rana',text:'QA',excerpt:'sample'}),/OFFLINE/)
  await chat.configure({ai:{...ai,vision:false}})
  await assert.rejects(chat.windows(),/VISION/)
  assert.equal(captures.length,0)
  await chat.configure({ai})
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
  await chat.configure({ai})
  let [item]=await chat.windows()
  chat.clearShot()
  await assert.rejects(chat.choose(item.id),/IMAGE/)
  ;[item]=await chat.windows()
  const shot=await chat.choose(item.id)
  await chat.configure({ai:{...ai,model:'json'}})
  await assert.rejects(chat.send({owner:'rana',text:'x',attachment:shot.id}),/IMAGE/)
  ;[item]=await chat.windows()
  sources.pop()
  await assert.rejects(chat.choose(item.id),/IMAGE/)
})
test('cancel, concurrent sends, provider failures and invalid output cannot persist partial messages',async t=>{
  const {chat,ai,db,api}=await demo(t)
  await chat.configure({ai:{...ai,model:'pending'}})
  const pending=chat.send({owner:'rana',text:'partial'})
  for(let i=0;i<50&&!api.requests.length;i++)await delay(10)
  assert.equal(chat.busy(),true)
  await assert.rejects(chat.send({owner:'rana',text:'duplicate'}),/BUSY/)
  await assert.rejects(chat.configure({ai}),/BUSY/)
  chat.stop()
  await assert.rejects(pending,/CANCEL/)
  assert.equal(chat.busy(),false)
  for(const [model,err] of [['http-401',/AUTH/],['http-429',/RATE/],['http-502',/HTTP 502/],['redirect',/NET/],['bad',/BAD_REPLY/],['empty',/REPLY_EMPTY/]]){
    await chat.configure({ai:{...ai,model}})
    await assert.rejects(chat.send({owner:'rana',text:'no save'}),err)
  }
  assert.equal(db.history('rana').length,0)
  assert.ok(!api.requests.some(r=>r.url==='/v1/other'))
  await chat.configure({ai:{...ai,model:'json',json:false}})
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
  await chat.configure({ai:{...ai,history:0,model:'qwen3.7-plus',preset:'dashscope',thinking:'off'}})
  await chat.send({owner:'rana',text:'one'})
  await chat.send({owner:'rana',text:'two'})
  assert.equal(api.requests.at(-1).body.enable_thinking,false)
  assert.equal(api.requests.at(-1).body.messages.length,2)
  assert.ok(api.requests.at(-1).body.messages[0].content.includes(float.translateSchema))
  await chat.configure({ai:{...ai,preset:'openai',model:'gpt-5.4-mini'}})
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
  await chat.configure({ai})
  const pending=chat.windows()
  chat.clearShot()
  finish(sources)
  await assert.rejects(pending,/IMAGE/)
})
test('local crop only submits the bounded selection, not the original, and invalidates old handles',async t=>{
  const {chat,api,ai,sources,image}=await demo(t)
  await chat.configure({ai})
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

test('DeepSeek screenshots reserve output for the reply and distinguish empty, filtered and truncated responses',async t=>{
  const {db,ai,image}=await demo(t)
  const config={...ai,base:'https://api.deepseek.com',preset:'deepseek',thinking:'low',model:'deepseek-flash',json:true}
  const messages=messagesFor(db.role,[],'看图',image)
  const requests=[]
  let choice,stream=true
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push(JSON.parse(options.body))
    const packet=JSON.stringify({choices:[choice]})
    return stream?new Response('data: '+packet+'\n\ndata: [DONE]',{headers:{'Content-Type':'text/event-stream'}}):new Response(packet)
  })
  const send=(settings=config,conversation=messages)=>ask({ai:settings,key:'fixture',messages:conversation})
  for(stream of [true,false]){
    for(const [finish_reason,content,expected] of [
      ['length','',/REPLY_TRUNCATED/],['length','{"text":"半句',/REPLY_TRUNCATED/],
      ['stop','   ',/REPLY_EMPTY/],['content_filter',null,/REPLY_FILTERED/],
      ['stop','{"text":',/BAD_REPLY/]
    ]){
      choice={finish_reason,[stream?'delta':'message']:{content,reasoning_content:'hidden'}}
      await assert.rejects(send(),expected)
    }
    choice={finish_reason:'stop',[stream?'delta':'message']:{content:'{"text":"看到了","ja":"見えた"}'}}
    assert.equal((await send()).ja,'見えた')
  }
  assert.equal(requests.length,12)
  for(const body of requests){
    assert.deepEqual(body.thinking,{type:'enabled'})
    assert.equal(body.reasoning_effort,'low')
    assert.equal(body.max_tokens,4096)
    assert.equal(body.response_format.type,'json_object')
    assert.equal(body.messages.at(-1).content[1].type,'image_url')
  }
  await send({...config,thinking:'off'})
  assert.deepEqual(requests.at(-1).thinking,{type:'disabled'})
  assert.equal(requests.at(-1).reasoning_effort,undefined)
  await send({...config,preset:'openai',thinking:'auto'},messagesFor(db.role,[],'你好'))
  await send({...config,preset:'custom',thinking:'auto',base:'https://api.deepseek.com.example.org'})
  for(const body of requests.slice(-2)){
    assert.equal(body.thinking,undefined)
    assert.equal(body.max_tokens,1600)
  }
})

test('a failed screenshot stays available for manual retry without duplicating history',async t=>{
  const {db,ai,chat,api,events}=await demo(t)
  await chat.configure({ai:{...ai,vision:true}})
  const [window]=await chat.windows()
  const shot=await chat.choose(window.id)
  const request={owner:'rana',text:'看图',attachment:shot.id}
  const original=api.response.text
  api.response.text='　'
  await assert.rejects(chat.send(request),/BAD_REPLY/)
  assert.equal(db.history('rana').length,0)
  assert.equal(api.requests.length,1)
  assert.equal(chat.busy(),false)
  api.response.text=original
  await chat.send(request)
  assert.equal(api.requests.length,2)
  assert.equal(db.history('rana').length,2)
  assert.equal(events.filter(e=>e.name==='reply').length,1)
  await assert.rejects(chat.send(request),/IMAGE/)
})

test('thinking settings apply to tests, actual chat and ambient calls',async t=>{
  const {api,ai,chat}=await demo(t)
  api.response.speak=true
  const config={...ai,preset:'deepseek',thinking:undefined}
  await chat.test({ai:config})
  assert.equal(api.requests.at(-1).body.reasoning_effort,'low')
  for(const thinking of ['low','high','max','off','auto']){
    await chat.configure({ai:{...config,thinking}})
    await chat.send({owner:'rana',text:'test'})
    await chat.ambient('short excerpt',new AbortController().signal)
    for(const {body} of api.requests.slice(-2)){
      assert.equal(body.thinking?.type,thinking==='auto'?undefined:thinking==='off'?'disabled':'enabled')
      assert.equal(body.reasoning_effort,['off','auto'].includes(thinking)?undefined:thinking)
    }
  }
  for(const [protocol,thinking,field,expected] of [
    ['openai','medium','reasoning_effort','medium'],['openai','off','reasoning_effort','none'],
    ['dashscope','on','enable_thinking',true],['deepseek','max','reasoning_effort','max']
  ]){
    await chat.test({ai:{...ai,protocol,thinking}})
    assert.equal(api.requests.at(-1).body[field],expected)
  }
})
test('custom headers are encrypted, scoped to the exact endpoint and never returned in settings',async t=>{
  const {api,ai,chat,db,safeStorage}=await demo(t)
  api.response.speak=true
  safeStorage.encryptStringAsync=async s=>Buffer.from(s).reverse()
  safeStorage.decryptStringAsync=async b=>({result:Buffer.from(b).reverse().toString()})
  const headers='X-Api-Key: private-token\nAuthorization: Token abc:123'
  await chat.test({ai,headers})
  assert.equal(chat.hasHeaders(ai.base),false)
  await chat.configure({ai,headers,key:'separate'})
  assert.equal(chat.hasHeaders(ai.base),true)
  assert.ok(!db.key('headers:'+ai.base).toString().includes('private-token'))
  assert.ok(!JSON.stringify(db.state).includes('private-token'))
  await chat.send({owner:'rana',text:'test'})
  await chat.ambient('example',new AbortController().signal)
  for(const req of api.requests){
    assert.equal(req.headers.authorization,'Token abc:123')
    assert.equal(req.headers['x-api-key'],'private-token')
    assert.ok(!req.text.includes('private-token'))
  }
  await chat.test({ai:{...ai,base:ai.base+'/other'}})
  assert.equal(api.requests.at(-1).headers.authorization,undefined)
  assert.equal(api.requests.at(-1).headers['x-api-key'],undefined)
  await chat.test({ai:{...ai,preset:'openai'}})
  assert.equal(api.requests.at(-1).headers.authorization,'Bearer separate')
  assert.equal(api.requests.at(-1).headers['x-api-key'],undefined)
  for(const bad of ['Host: x','X: 1\nx: 2','X: a\rb','bad','Content-Length: 0','Transfer-Encoding: chunked']){
    await assert.rejects(chat.configure({ai,headers:bad}),/HEADERS/)
  }
  await chat.configure({ai,headers:''})
  assert.equal(chat.hasHeaders(ai.base),false)
  assert.equal(chat.hasKey(ai.base),true)
})

test('macOS opens screen recording settings only when permission is missing',{skip:process.platform!=='darwin'},async t=>{
  const {chat,ai,settings,systemPreferences,sources,captures}=await demo(t)
  let status='denied'
  systemPreferences.getMediaAccessStatus=()=>status
  await assert.rejects(chat.windows(),/OFFLINE/)
  await chat.configure({ai:{...ai,vision:false}})
  await assert.rejects(chat.windows(),/VISION/)
  assert.equal(settings.length,0)
  await chat.configure({ai})
  sources.length=0
  status='granted'
  assert.deepEqual(await chat.windows(),[])
  assert.equal(settings.length,0)
  status='denied'
  await assert.rejects(chat.windows(),/PERMISSION/)
  await assert.rejects(chat.windows(),/PERMISSION/)
  assert.equal(captures.length,1)
  assert.deepEqual(settings,['x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'])
})
test('first macOS capture rechecks access after the system prompt or a failed capture',{skip:process.platform!=='darwin'},async t=>{
  for(const outcome of ['granted','denied','not-determined','restricted']){
    const {chat,ai,settings,systemPreferences,desktopCapturer}=await demo(t)
    await chat.configure({ai})
    let status='not-determined'
    systemPreferences.getMediaAccessStatus=()=>status
    desktopCapturer.getSources=async()=>{
      assert.equal(settings.length,0)
      status=outcome
      if(status==='denied')throw Error('capture failed')
      return []
    }
    if(outcome==='granted')assert.deepEqual(await chat.windows(),[])
    else await assert.rejects(chat.windows(),/PERMISSION/)
    assert.equal(settings.length,outcome==='granted'?0:1)
  }
})

test('DeepSeek keeps assistant history structured and repeats the reply schema on the current turn',async t=>{
  const {api,db,chat,ai}=await demo(t)
  await chat.configure({ai:{...ai,preset:'deepseek',thinking:'low',vision:true}})
  await chat.send({owner:'rana',text:'first'})
  const [source]=await chat.windows()
  const shot=await chat.choose(source.id)
  await chat.send({owner:'rana',attachment:shot.id,text:'second'})
  const msgs=api.requests.at(-1).body.messages
  assert.equal(msgs[1].content,'first')
  assert.deepEqual(JSON.parse(msgs[2].content),{text:api.response.text,ja:api.response.ja,emotion:'happy'})
  assert.match(msgs[3].content[0].text,/^second\n.*JSON.*text、ja、emotion、gesture/)
  assert.equal(msgs[3].content[1].type,'image_url')
  assert.equal(db.history('rana').at(-2).text,'second')
  const single=messagesFor(db.role,db.history('rana'),'Q',null,'excerpt',false,{preset:'custom',protocol:'deepseek'})
  assert.equal(JSON.parse(single[2].content).ja,undefined)
  const input=JSON.parse(single.at(-1).content)
  assert.equal(input.excerpt,'excerpt')
  assert.match(input.question,/^Q\n.*text、emotion、gesture/)
  assert.ok(!JSON.stringify(single).includes('base64'))
})

test('a pending Keychain prompt is cancellable, bounded, and cannot send a late request',async t=>{
  const {ai,chat,safeStorage,events,api,db}=await demo(t,{keyTimeout:55})
  await chat.configure({ai,key:'test-token'})
  let resolve
  safeStorage.decryptStringAsync=()=>new Promise(r=>resolve=r)
  const input={owner:'rana',text:'hello'}
  const pending=chat.send(input)
  assert(chat.busy())
  assert.deepEqual(events.at(-1),{name:'chatProgress',data:{owner:'rana',phase:'credentials'}})
  await delay(5)
  chat.stop()
  await assert.rejects(pending,/CANCEL/)
  resolve({result:'test-token'})
  await delay(0)
  assert(!chat.busy())
  await assert.rejects(chat.send(input),/KEY_WAIT/)
  resolve({result:'test-token'})
  await delay(10)
  assert.equal(db.history('rana').length,0)
  assert.equal(api.requests.length,0)
  safeStorage.decryptStringAsync=async()=>{throw Object.assign(Error('unavailable'),{isTemporarilyUnavailable:true})}
  await assert.rejects(chat.send(input),/LOCKED/)
  safeStorage.decryptStringAsync=async()=>({result:'test-token'})
  await chat.send(input)
  assert.equal(api.requests.length,1)
  assert.deepEqual(events.filter(e=>e.name==='chatProgress').slice(-3).map(e=>e.data.phase),['credentials','connecting','generating'])
})
test('timed-out credential saves do not overwrite the active configuration afterwards',async t=>{
  const {ai,chat,safeStorage,db}=await demo(t,{keyTimeout:45})
  await chat.configure({ai,key:'test-token'})
  let resolve
  safeStorage.encryptStringAsync=()=>new Promise(r=>resolve=r)
  const pending=chat.configure({ai:{...ai,model:'new'},key:'changed'})
  await assert.rejects(chat.configure({ai,forget:true}),/BUSY/)
  await assert.rejects(chat.send({owner:'rana',text:'wait'}),/BUSY/)
  await assert.rejects(pending,/KEY_WAIT/)
  resolve(Buffer.from('replacement'))
  await delay(10)
  assert.equal(db.key(ai.base).toString(),'test-cipher')
  assert.equal(db.state.ai.model,ai.model)
  assert.equal(chat.busy(),false)
})
test('empty DeepSeek JSON has one bounded recovery only for plain text, no duplicate transcript',async t=>{
  const {ai,chat,events,db}=await demo(t)
  await chat.configure({ai:{...ai,preset:'deepseek',json:true}})
  const requests=[]
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body=JSON.parse(options.body)
    requests.push(body)
    return new Response(JSON.stringify({choices:[{message:{content:body.response_format?'    ':'{"text":"找到了。"}'},finish_reason:'stop'}]}))
  })
  await chat.send({owner:'rana',text:'你好'})
  assert.equal(requests.length,2)
  assert.equal(requests[1].response_format,undefined)
  assert.equal(requests[1].stream,false)
  assert.equal(db.history('rana').length,2)
  assert.equal(events.filter(e=>e.data?.phase==='recovering').length,1)
  await assert.rejects(chat.send({owner:'rana',text:'你好',excerpt:'网页片段'}),/REPLY_EMPTY/)
  await assert.rejects(chat.ambient('可见片段',new AbortController().signal),/REPLY_EMPTY/)
  assert.equal(requests.length,4)
  assert.equal(db.history('rana').length,2)
})
test('stop reading at SSE DONE even when the server keeps the connection open',async t=>{
  const {ai,chat}=await demo(t)
  await chat.configure({ai})
  let cancelled=false
  t.mock.method(globalThis,'fetch',async()=>new Response(new ReadableStream({
    start(controller){
      const json=JSON.stringify({choices:[{delta:{content:'{"text":"收到了"}'}}]})
      controller.enqueue(Buffer.from('data: '+json+'\n\ndata: [DONE]\n\n'))
    },
    cancel(){cancelled=true}
  }),{headers:{'Content-Type':'Text/Event-Stream'}}))
  const result=await chat.send({owner:'rana',text:'test'})
  assert.equal(result.at(-1).text,'收到了')
  assert(cancelled)
})

test('when a system prompt steals focus, a delayed unlock resumes only future activity',async t=>{
  const changes=[]
  const {ai,chat,safeStorage,api}=await demo(t,{keyTimeout:45,onKeyAccess:(_,value)=>changes.push(value)})
  await chat.configure({ai,key:'test-token'})
  changes.length=0
  let resolve,count=0
  safeStorage.decryptStringAsync=()=>{count++;return new Promise(done=>{resolve=done})}
  const signal=new AbortController()
  const pending=chat.ambient('page',signal.signal,{focus:'screen',jpeg:Buffer.from('frame')})
  await delay(1)
  signal.abort()
  await assert.rejects(pending,/CANCEL/)
  await delay(65)
  assert.deepEqual(changes,['KEY_WAIT'])
  assert.equal(count,1)
  resolve({result:'test-token'})
  await delay(1)
  assert.deepEqual(changes,['KEY_WAIT',''])
  assert.equal(api.requests.length,0)
})

test('Rana keeps complete examples and strict decoding on DeepSeek Flash with no extra observation on retry',async t=>{
  const {chat,ai,db,image}=await demo(t)
  const sent=[]
  const config={...ai,preset:'deepseek',base:'https://api.deepseek.com',model:'deepseek-flash',thinking:'off',json:true,vision:true}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.href,config.base+'/chat/completions')
    sent.push(JSON.parse(options.body))
    const value={speak:true,kind:'aside',anchor:'',text:'琴弦有点滑。',emotion:'neutral',gesture:'talk'}
    return Response.json({choices:[{message:{content:JSON.stringify(value)}}]})
  })
  await chat.configure({ai:config,key:'fake'})
  const examples=body=>body.messages[0].content.split('\n').filter(line=>line.startsWith('{"speak":true')).map(line=>JSON.parse(line))
  for(const scene of [{web:true},{jpeg:image,app:'Finder'},{invited:true,web:true,jpeg:image,app:'Chrome'}]){
    const v=await chat.ambient('新建项目',undefined,scene)
    assert.equal(v.text,'琴弦有点滑。')
    const body=sent.at(-1)
    assert.equal(body.messages.length,2)
    assert.equal(body.response_format.type,'json_schema')
    const {strict,schema}=body.response_format.json_schema
    assert.equal(strict,true)
    assert.equal(schema.additionalProperties,false)
    assert.deepEqual(schema.required,['speak','kind','anchor','text','ja','emotion','gesture'])
    assert.deepEqual(schema.properties.speak.enum,[true])
    assert.deepEqual(schema.properties.kind.enum,['scene','aside'])
    assert.deepEqual(examples(body).map(e=>e.kind),['scene','aside'])
    for(const ex of examples(body))assert.deepEqual(Object.keys(ex),schema.required)
  }
  db.update('desktop',{bilingual:false})
  await chat.ambient('单语场景',undefined,{web:true},undefined,()=>true)
  assert.equal(sent.length,5)
  const retry=sent.at(-1)
  assert(!JSON.stringify(retry).includes('单语场景'))
  const schema=retry.response_format.json_schema.schema
  assert.deepEqual(schema.properties.kind.enum,['aside'])
  assert.deepEqual(schema.properties.anchor.enum,[''])
  assert.deepEqual(examples(retry).map(e=>e.kind),['aside'])
  for(const body of sent.slice(-2)){
    assert(!Object.hasOwn(body.response_format.json_schema.schema.properties,'ja'))
    assert(examples(body).every(ex=>!Object.hasOwn(ex,'ja')))
  }
  assert.equal(db.history('rana').length,0)
  await chat.configure({ai:{...config,json:false}})
  await chat.ambient('关闭 JSON 模式')
  assert.equal(sent.at(-1).response_format,undefined)
  assert.equal(examples(sent.at(-1)).length,2)
  await chat.configure({ai:{...config,model:'other'}})
  await chat.ambient('其他模型')
  assert.deepEqual(sent.at(-1).response_format,{type:'json_object'})
})
