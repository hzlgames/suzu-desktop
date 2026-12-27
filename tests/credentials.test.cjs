'use strict'
require('./fixtures.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {macCredentials,modern}=require('../electron/credentials.cjs')
const {openStore}=require('../electron/data.cjs')
const ui=require('../resources/ui.json')

function fixture(t){
  const store=openStore(':memory:',ui)
  t.after(()=>store.close())
  const ai={...store.state.ai,base:'https://qa.invalid',model:'image'}
  const api=Buffer.from('legacy-A'),headers=Buffer.from('legacy-B')
  store.configure(ai,api,headers)
  const state={reads:0,bound:[]}
  const safeStorage={async decryptStringAsync(bytes){state.reads++;return {result:bytes.equals(api)?'test-value':'X-Client: test'}}}
  const values=[]
  async function run(_root,action,binding,bytes){
    if(action==='seal'){
      state.bound.push(binding)
      values.push({binding,value:Buffer.from(bytes)})
      return Buffer.from([values.length])
    }
    const found=values[bytes[0]-1]
    assert.equal(found.binding,binding)
    return Buffer.from(found.value)
  }
  return {store,ai,api,headers,state,safeStorage,run}
}
test('macOS migration upgrades just a verified credential and keeps headers separate',async t=>{
  const data=fixture(t)
  const {store,ai,api,headers,state}=data
  const vault=macCredentials(data)
  const header='headers:'+ai.base
  assert(!modern(api))
  assert.equal((await vault.decryptStringAsync(api,ai.base)).result,'test-value')
  const upgraded=store.key(ai.base)
  assert(modern(upgraded))
  assert(!upgraded.includes('test-value'))
  assert.deepEqual(store.key(header),headers)
  assert.equal((await vault.decryptStringAsync(upgraded,ai.base)).result,'test-value')
  assert.equal((await vault.decryptStringAsync(headers,header)).result,'X-Client: test')
  assert.deepEqual(state.bound,[ai.base,header])
  assert.equal(state.reads,2)
  assert.equal(store.state.ai.model,ai.model)
  await assert.rejects(vault.decryptStringAsync(upgraded,header))
})
test('failed macOS migration leaves the old item readable and never overwrites a newer credential',async t=>{
  const data=fixture(t)
  const {store,ai,api}=data
  const vault=macCredentials({...data,run:async()=>Buffer.from('bad check')})
  await assert.rejects(vault.decryptStringAsync(api,ai.base),/KEY_RECOVER/)
  assert.deepEqual(store.key(ai.base),api)
  const replacement=Buffer.from('new-cipher')
  store.configure(ai,replacement)
  await assert.rejects(macCredentials(data).decryptStringAsync(api,ai.base),/KEY_RECOVER/)
  assert.deepEqual(store.key(ai.base),replacement)
  store.configure(ai,null)
  await assert.rejects(macCredentials(data).decryptStringAsync(api,ai.base),/KEY_RECOVER/)
  assert.equal(store.key(ai.base),null)
})
