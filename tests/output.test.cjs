'use strict'
require('./fixtures.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {openStore}=require('../electron/data.cjs')
const {createChat}=require('../electron/chat.cjs')
const {normalizeAi,outputMode}=require('../electron/dialogue.cjs')
const ui=require('../resources/ui.json')
const ark=require('../resources/doubao.json')

// Exercise the actual HTTP body builder. No provider credentials or external calls.
function client(t){
  const store=openStore(':memory:',ui)
  const chat=createChat({store,notify:()=>{},safeStorage:{
    isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async()=>Buffer.from('sealed'),
    decryptStringAsync:async()=>({result:'local-fixture'})
  }})
  const requests=[]
  let invalid=false
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert(url.href.endsWith('/chat/completions'))
    const body=JSON.parse(options.body)
    requests.push(body)
    const response=body.stream?{text:'好呀。',ja:'いいよ。',emotion:'happy',gesture:'nod',
      ...(body.messages.length===2 && body.messages[0].content.includes('"kind"')?{speak:true,kind:'aside',anchor:''}:{})}:{text:'OK'}
    const content=invalid?'OK':JSON.stringify(response)
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]})
  })
  t.after(()=>{chat.stop();store.close()})
  return {store,chat,requests,breakJSON(){invalid=true}}
}
const providers=['doubao','deepseek','dashscope','openai','ollama','custom']
function setup(store,preset){
  return {...store.state.ai,preset,thinking:'off',model:'user-chosen',base:preset==='doubao'?ark.base:'https://mock.invalid/v1'}
}
for(const preset of providers)test(preset+' sends the configured output format for tests, manual chat, vision, and asides',async t=>{
  const {store,chat,requests}=client(t)
  const ai=setup(store,preset)
  const modes=['auto','json_object','prompt',...(preset==='deepseek'?[]:['json_schema'])]
  for(const output of modes){
    ai.output=output
    const type=output==='auto'?(preset==='custom'?'prompt':'json_object'):output
    await chat.configure({ai,key:'local-fixture'})
    const start=requests.length
    await chat.test({ai})
    await chat.send({owner:'rana',text:'你好'})
    await chat.ambient('测试画面',undefined,{app:'test',jpeg:Buffer.from('test')},undefined,()=>true)
    const group=requests.slice(start)
    assert.equal(group.length,4)
    for(const body of group){
      assert.equal(body.model,ai.model)
      assert.match(body.messages[0].content,/JSON|仅回复 OK/)
      assert.equal(body.response_format?.type,type==='prompt'?undefined:type)
      if(type==='json_schema'){
        const {strict,schema}=body.response_format.json_schema
        assert(strict)
        assert.equal(schema.additionalProperties,false)
        assert.deepEqual(schema.required,Object.keys(schema.properties))
      }
    }
    const [probe,chatBody,scene,aside]=group
    assert.equal(probe.messages.length,1)
    assert.equal(probe.stream,false)
    assert.equal(aside.messages[1].content.includes('测试画面'),false)
    if(type==='json_schema'){
      const fields=body=>body.response_format.json_schema.schema
      assert.deepEqual(fields(probe).required,['text'])
      assert.deepEqual(fields(chatBody).required,['text','ja','emotion','gesture'])
      assert.deepEqual(fields(scene).properties.kind.enum,['scene','aside'])
      assert.deepEqual(fields(aside).properties.kind.enum,['aside'])
    }
  }
})
test('empty models, incompatible modes and ignored JSON probes cannot appear to succeed',async t=>{
  const {store,chat,requests,breakJSON}=client(t)
  assert.equal(store.state.ai.model,'')
  for(const provider of providers){
    const ai={...setup(store,provider),model:' '}
    await assert.rejects(chat.configure({ai}),/EMPTY/)
    await assert.rejects(chat.test({ai}),/EMPTY/)
  }
  assert.throws(()=>normalizeAi({...setup(store,'deepseek'),output:'json_schema'}),/FORMAT/)
  assert.throws(()=>normalizeAi({...setup(store,'custom'),output:'typo'}),/INVALID/)
  assert.equal(requests.length,0)
  const ai=setup(store,'dashscope')
  assert.equal(outputMode({...ai,thinking:'on'}),'prompt')
  assert.equal(outputMode({...ai,thinking:'auto'}),'prompt')
  assert.equal(outputMode({...ai,thinking:'off'}),'json_object')
  breakJSON()
  await assert.rejects(chat.test({ai,key:'local-fixture'}),/FORMAT/)
  assert.equal(requests.length,1)
  assert(await chat.test({ai:{...ai,output:'prompt'},key:'local-fixture'}))
})
