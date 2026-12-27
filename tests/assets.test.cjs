'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs')
const {crc32}=require('node:zlib')
const {coreStore,protocolHandler,readCore,downloadCore,known}=require('../electron/assets.cjs')
const temporary=t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-runtime-'))
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}))
  return folder
}
function pack(name,bytes) {
  const fileName=Buffer.from(name)
  const header=Buffer.alloc(30)
  header.writeUInt32LE(0x04034b50)
  header.writeUInt16LE(20,4)
  header.writeUInt32LE(crc32(bytes),14)
  header.writeUInt32LE(bytes.length,18)
  header.writeUInt32LE(bytes.length,22)
  header.writeUInt16LE(fileName.length,26)
  const entry=Buffer.alloc(46)
  entry.writeUInt32LE(0x02014b50)
  entry.writeUInt16LE(20,4)
  header.copy(entry,6,4,30)
  const end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8)
  end.writeUInt16LE(1,10)
  end.writeUInt32LE(entry.length+fileName.length,12)
  end.writeUInt32LE(header.length+fileName.length+bytes.length,16)
  return Buffer.concat([header,fileName,bytes,entry,fileName,end])
}
test('SDK ZIP only accepts the Core member, user-confirmed runtime persists and tampering fails closed',async t=>{
  const tmp=temporary(t)
  const dir=path.join(tmp,'runtime')
  const name='live2dcubismcore.min.js'
  const stub=Buffer.from('Live2DCubismCore csmGetVersion csmGetMocVersion'.padEnd(16500))
  const zip=path.join(tmp,'sdk.zip')
  fs.writeFileSync(zip,pack('other/'+name,stub))
  await assert.rejects(readCore(zip),/CORE_FILE/)
  fs.writeFileSync(zip,pack('SDK/Core/'+name,stub))
  const core=await readCore(zip)
  const map=coreStore(dir,tmp)
  assert.equal(map.get(name),undefined)
  await assert.rejects(map.install({...core,hash:'0'.repeat(64)}),/CORE_FILE/)
  await map.install(core)
  assert.deepEqual(coreStore(dir,tmp).get(name),stub)
  fs.appendFileSync(path.join(dir,name),'modified')
  assert.equal(coreStore(dir,tmp).info()[3],'')
  fs.writeFileSync(path.join(tmp,name),stub)
  assert.equal(coreStore(dir,tmp).info()[3],'')
  const legacy=path.join(tmp,'live2d.min.js')
  fs.writeFileSync(legacy,stub)
  await assert.rejects(readCore(legacy),/CORE_FILE/)
})
test('one-click Core download uses a fixed official URL and rejects unpinned scripts',async()=>{
  const script='Live2DCubismCore csmGetVersion csmGetMocVersion'.padEnd(16500)
  let request
  await assert.rejects(downloadCore(async(url,options)=>{
    request={url,options}
    return new Response(script)
  }),/CORE_VERIFY/)
  assert.equal(request.url,'https://cubism.live2d.com/sdk-web/core/06/live2dcubismcore.min.js')
  assert.equal(request.options.redirect,'error')
  assert.equal(request.options.credentials,'omit')
})
test('Core download aborts a stalled request after 30 seconds',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const pending=downloadCore((url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
  }))
  t.mock.timers.tick(30000)
  await assert.rejects(pending,/CORE_TIMEOUT/)
})
test('Core download rejects network failures, redirects and excessive sizes before installation',async()=>{
  await assert.rejects(downloadCore(async()=>{throw Error('offline')}),/CORE_NETWORK/)
  await assert.rejects(downloadCore(async()=>new Response(null,{status:302})),/CORE_NETWORK/)
  await assert.rejects(downloadCore(async()=>new Response('',{status:503})),/CORE_NETWORK/)
  await assert.rejects(downloadCore(async()=>new Response('x',{headers:{'content-length':'9000000'}})),/CORE_VERIFY/)
  const chunks=new ReadableStream({start(controller){
    controller.enqueue(Buffer.alloc(5*1024*1024))
    controller.enqueue(Buffer.from('x'))
    controller.close()
  }})
  await assert.rejects(downloadCore(async()=>new Response(chunks)),/CORE_VERIFY/)
})
test('renderer protocol serves only approved resources, applies CSP and disallows model scripts',async t=>{
  const tmp=temporary(t)
  fs.writeFileSync(path.join(tmp,'index.html'),'app')
  fs.writeFileSync(path.join(tmp,'example.moc3'),'MOC3')
  fs.writeFileSync(path.join(tmp,'secrets.json'),'private')
  const api=protocolHandler(tmp,{resolve:(id,file)=>id==='id'&&file==='demo.moc3'?path.join(tmp,'example.moc3'):undefined},
    {get:key=>key==='live2d.min.js'?'stub':undefined})
  const get=(part,method='GET')=>api({url:'suzu://app/'+part,method})
  const home=await get('index.html?view=pet')
  assert.equal(await home.text(),'app')
  assert.match(home.headers.get('content-security-policy'),/default-src 'none'/)
  assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.equal(await (await get('models/id/demo.moc3')).text(),'MOC3')
  assert.equal(await (await get('runtime/live2d.min.js')).text(),'stub')
  for(const part of ['runtime/other.js','models/id/demo.js','models/id/a.svg','models/unknown/demo.moc3',
    'assets/..%2Fsecrets.json','assets/..%5Csecrets.json','assets/%00.json','secrets.json','assets/a%zz.js','electron/main.cjs']){
    assert.equal((await get(part)).status,404)
  }
  assert.equal((await api({url:'suzu://wrong/index.html',method:'GET'})).status,404)
  assert.equal((await get('index.html','POST')).status,404)
})
test('verified personal runtime files match both pinned digests',async t=>{
  const base=path.resolve('runtime')
  if(!Object.keys(known).every(name=>fs.existsSync(path.join(base,name))))return t.skip('No local SDK pair')
  const map=coreStore(temporary(t),base)
  for(const [name,digest] of Object.entries(known)){
    const library=await readCore(path.join(base,name))
    assert.equal(library.hash,digest)
    assert.deepEqual(library.data,map.get(name))
  }
})
