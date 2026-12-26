'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {openStore}=require('../electron/data.cjs')
const {createChat}=require('../electron/chat.cjs')
const {normalizeAi,ask}=require('../electron/dialogue.cjs')
const ui=require('../resources/ui.json')
const ark=require('../resources/doubao.json')
const rana=require('../resources/personas/rana.json')
const {ambientExamples}=require('../resources/personas/browse.json')

function setup(t){
  const db=openStore(':memory:',ui),sent=[]
  const ai={...db.state.ai,preset:'doubao',thinking:undefined}
  const events=[]
  const chat=createChat({store:db,notify:(name,data)=>events.push({name,data}),safeStorage:{
    isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:async(value,base)=>{assert.equal(base,ark.base);return Buffer.from('test-sealed')},
    decryptStringAsync:async(_,base)=>{assert.equal(base,ark.base);return {result:'ark-test'}}
  }})
  t.after(()=>{chat.stop();db.close()})
  let reply={speak:true,anchor:'一颗石头',text:'想给灯看。',ja:'燈に見せたい。',emotion:'happy',gesture:'nod'}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const body=JSON.parse(options.body)
    sent.push({url:url.href,headers:options.headers,redirect:options.redirect,body})
    if(Number.isInteger(reply))return new Response('private upstream detail',{status:reply})
    if(!body.stream)return new Response(JSON.stringify({choices:[{message:{content:'OK'},finish_reason:'stop'}]}))
    const event=o=>'data: '+JSON.stringify(o)+'\n\n'
    return new Response(event({choices:[{delta:{reasoning_content:'hidden'}}]})+
      event({choices:[{delta:{content:JSON.stringify(Array.isArray(reply)?reply.shift():reply)},finish_reason:'stop'}]})+
      event({choices:[],usage:{total_tokens:53}})+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
  })
  return {db,chat,ai,events,sent,respond:value=>{reply=value}}
}

test('Doubao is the first online preset, with a pinned Ark endpoint and no implicit network on first run',async t=>{
  const {db,ai,chat,sent}=setup(t)
  assert.equal(db.state.ai.preset,'offline')
  assert.equal(ai.base,'https://ark.cn-beijing.volces.com/api/v3')
  assert.equal(ai.model,'doubao-seed-character-260628')
  assert.equal(ai.temperature,.7)
  assert.equal(normalizeAi(ai).thinking,'off')
  assert.equal(normalizeAi({...ai,base:ai.base+'/chat/completions/'}).base,ark.base)
  assert.throws(()=>normalizeAi({...ai,thinking:'xhigh'}),/INVALID/)
  await assert.rejects(chat.test({ai}),/NO_KEY/)
  for(const base of [ark.base+'/alt','https://ark.cn-beijing.volces.com.test/api/v3','http://localhost:1234/v1']){
    await assert.rejects(chat.configure({ai:{...ai,base},key:'ark-test'}),/BAD_URL/)
    await assert.rejects(ask({ai:{...ai,base},key:'ark-test',messages:[]}),/BAD_URL/)
  }
  assert.equal(sent.length,0)
  await chat.configure({ai,key:'ark-test'})
  assert.ok(!JSON.stringify(db.state).includes('ark-test'))
  assert.equal(chat.hasKey(ark.base),true)
  assert.equal(chat.hasKey('https://api.deepseek.com'),false)
  await chat.test({ai})
  const r=sent[0]
  assert.equal(r.url,ark.base+'/chat/completions')
  assert.equal(r.redirect,'error')
  assert.equal(r.headers.authorization,'Bearer ark-test')
  assert.deepEqual(r.body.messages,[{role:'user',content:ui.connect.testMsg}])
  assert.equal(r.body.stream,false)
  assert.deepEqual(r.body.thinking,{type:'disabled'})
  assert.equal(r.body.reasoning_effort,undefined)
  assert.equal(r.body.top_p,ark.topP)
  assert.equal(r.body.temperature,ark.temperature)
})

test('Doubao uses actual bilingual, single-frame ambient context and no previous chat, attachment or private data by default',async t=>{
  const {chat,db,ai,sent,respond}=setup(t)
  await chat.configure({ai,key:'ark-test'})
  db.append('rana',{text:'UNRELATED_USER',answer:'UNRELATED_REPLY',mode:'ai',emotion:'neutral'})
  const excerpt='河边捡到一颗石头。'
  const jpeg=Buffer.from('MOCK_IMAGE')
  const reaction=await chat.ambient(excerpt,undefined,{jpeg,app:'Chrome',web:true})
  assert.equal(reaction.emotion,'happy')
  assert.equal(reaction.ja,'燈に見せたい。')
  const first=sent[0].body
  assert.equal(first.model,ark.model)
  assert.equal(first.response_format.type,'json_schema')
  const {strict,schema}=first.response_format.json_schema
  assert.equal(strict,true)
  assert.equal(schema.additionalProperties,false)
  assert.deepEqual(schema.required,['speak','kind','anchor','text','ja','emotion','gesture'])
  assert.deepEqual(schema.properties.speak.enum,[true])
  assert.deepEqual(schema.properties.kind.enum,['scene','aside'])
  assert.deepEqual(schema.properties.gesture.enum,['talk','nod','wave','idle'])
  assert.equal(schema.properties.emotion.enum.length,8)
  assert.equal(first.max_tokens,360)
  assert.equal(first.stream,true)
  assert.equal(first.messages.length,2)
  const sys=first.messages[0].content
  assert.ok(sys.includes(rana.prompt) && sys.includes(ambientExamples) && sys.includes(JSON.stringify(rana.examples)))
  assert.ok(!JSON.stringify(first).includes('UNRELATED'))
  assert.deepEqual(first.messages[1].content,[
    {type:'text',text:JSON.stringify({excerpt,application:'Chrome'})},
    {type:'image_url',image_url:{url:'data:image/jpeg;base64,'+jpeg.toString('base64')}}
  ])
  db.update('note.add',{role:'rana',text:'NOTE_AFTER_FIRST'})
  respond({speak:true,kind:'aside',anchor:'',text:'合奏完，想再弹一次。',ja:'もう一回合わせたい。',emotion:'happy',gesture:'nod'})
  const aside=await chat.ambient('菜单',undefined,{web:true})
  assert.equal(aside.text,'合奏完，想再弹一次。')
  assert.equal(aside.kind,'aside')
  const second=sent[1].body
  assert.equal(second.messages.length,2)
  assert.ok(second.messages[0].content.includes('NOTE_AFTER_FIRST'))
  assert.ok(!JSON.stringify(second).includes('UNRELATED'))
  assert.deepEqual(JSON.parse(second.messages[1].content),{excerpt:'菜单'})
  assert.equal(db.history('rana').length,2)
  assert.equal(sent.length,2)
})

test('Rana writes her own aside on an empty screen in one request, without borrowing an offline line',async t=>{
  const {chat,db,ai,sent,respond}=setup(t)
  const hints=require('../resources/personas/browse.json').asideIdeas
  const reserve=Object.values(require('../resources/personas/rana.smalltalk.json')).flat()
  await chat.configure({ai,key:'ark-test'})
  const topics=new Set()
  for(let i=0;i<hints.length;i++){
    const text='乐奈即兴短句 '+i
    respond({speak:true,kind:'aside',anchor:'',text,ja:'また一緒に弾きたい。',emotion:'shy',gesture:'idle'})
    const value=await chat.ambient('当前应用  TextEdit',undefined,{jpeg:Buffer.from('empty'),invited:i%2===0,continuing:true})
    assert.deepEqual(value,{text,ja:'また一緒に弾きたい。',kind:'aside',emotion:'shy',gesture:'idle'})
    const sys=sent.at(-1).body.messages[0].content
    assert(!/speak[" ]*[:=] *false/.test(sys))
    assert(sys.includes('scene') && sys.includes('aside'))
    const idea=hints.find(v=>sys.includes(v))
    assert(idea && !topics.has(idea))
    topics.add(idea)
    assert(!reserve.some(v=>sys.includes(v.text)))
  }
  assert.equal(sent.length,hints.length)
  assert.equal(db.history('rana').length,0)
})

test('an obsolete silence flag, rejected anchor or duplicate gets one AI-only retry with no observation or memory',async t=>{
  const {chat,db,ai,sent,respond}=setup(t)
  await chat.configure({ai,key:'ark-test'})
  db.update('note.add',{role:'rana',text:'PRIVATE_NOTE'})
  db.append('rana',{text:'PRIVATE_CHAT',answer:'PRIVATE_ANSWER',mode:'ai',emotion:'neutral'})
  const alternate={speak:true,kind:'aside',anchor:'',text:'排练完，再弹一遍。',ja:'練習が終わっても、もう一回。',emotion:'happy',gesture:'nod'}
  const scene={jpeg:Buffer.from('synthetic scene'),app:'PRIVATE_APP'}
  const original={speak:true,kind:'scene',anchor:'blue',text:'重复的句子'}
  for(const first of [{speak:false},{...original,anchor:''},original]){
    respond([first,alternate])
    const n=sent.length
    const value=await chat.ambient('PRIVATE_EXCERPT',undefined,scene,undefined,text=>text===original.text)
    assert.equal(value.text,alternate.text)
    assert.equal(value.kind,'aside')
    assert.equal(sent.length,n+2)
    assert(JSON.stringify(sent[n].body).includes('PRIVATE_NOTE'))
    const messages=sent[n+1].body.messages
    assert.equal(messages.length,2)
    assert.equal(typeof messages[1].content,'string')
    assert(!/PRIVATE_|image_url|重复的句子/.test(JSON.stringify(messages)))
  }
  respond([{speak:false},{speak:false}])
  await assert.rejects(chat.ambient('empty',undefined,scene),/BAD_REPLY/)
  assert.equal(sent.length,8)
  assert.equal(db.history('rana').length,2)
})

test('Doubao keeps structured manual history, supports Ark effort controls and sanitizes provider errors',async t=>{
  const {chat,db,ai,sent,respond}=setup(t)
  await chat.configure({ai,key:'ark-test'})
  await chat.send({owner:'rana',text:'看这颗石头。'})
  await chat.send({owner:'rana',text:'为什么？'})
  const history=sent[1].body.messages
  assert.equal(history.length,4)
  assert.equal(JSON.parse(history[2].content).emotion,'happy')
  assert.equal(history[3].content.includes('JSON'),true)
  for(const thinking of ['low','medium','high','auto']){
    await chat.test({ai:{...ai,thinking}})
    const body=sent.at(-1).body
    assert.equal(body.reasoning_effort,thinking==='auto'?undefined:thinking)
    assert.equal(body.thinking?.type,thinking==='auto'?undefined:'enabled')
    assert.ok(body.max_tokens>=2048)
  }
  for(const [status,message] of [[401,'AUTH'],[403,'ARK_ACCESS'],[404,'ARK_ACCESS'],[429,'RATE'],[500,'HTTP 500']]){
    respond(status)
    const n=sent.length
    await assert.rejects(chat.ambient('web',undefined,{web:true}),{message})
    assert.equal(sent.length,n+1)
  }
  assert.equal(db.history('rana').length,4)
})
