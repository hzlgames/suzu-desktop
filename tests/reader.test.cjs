'use strict'
require('./fixtures.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {spawn}=require('node:child_process')
const {randomUUID,createHash}=require('node:crypto')
const {setTimeout:delay}=require('node:timers/promises')
const {createReader,matchTopic,fingerprint}=require('../electron/reader.cjs')
const {createBridge}=require('../electron/bridge.cjs')
const {openStore}=require('../electron/data.cjs')
const {createChat}=require('../electron/chat.cjs')
const {ambientMessages,unpack}=require('../electron/dialogue.cjs')
const {fixture}=require('./http-fixture.cjs')
const copy=require('../resources/reader.json'),spec=require('../resources/bridge.json')
const {topics,ambientRana}=require('../scripts/sample-browse.cjs')
const ui=require('../resources/ui.json')
const manifest=require('../browser/manifest.json')
require('../browser/policy.js')
const {check,secret,site}=globalThis.SuzuPolicy
const root=path.resolve(__dirname,'..')
const origin='chrome-extension://'+spec.id+'/'
function temp(t){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-bridge-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('MV3: public web origins only, no tab history, cookies, downloads or private windows',()=>{
  assert.equal(manifest.manifest_version,3)
  assert.equal(manifest.incognito,'not_allowed')
  assert.deepEqual(manifest.permissions.slice().sort(),['activeTab','contextMenus','nativeMessaging','scripting','storage'])
  assert(!manifest.content_scripts && !manifest.externally_connectable)
  assert.deepEqual(manifest.host_permissions,['https://*/*','http://*/*'])
  const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).replace(/./g,v=>String.fromCharCode(97+parseInt(v,16)))
  assert.equal(id,spec.id)
  for(const label of ['name','shortcut','context','bili','playback','subtitle','aiAsk','localHint','consent','enableSite','unquiet'])assert(copy[label])
})
test('excludes local, privileged, sensitive and token-bearing URLs, detects private snippets',()=>{
  for(const u of ['file:///a','chrome://extensions','edge://newtab','about:blank','data:,hi','https://user:pass@site.example/path',
    'http://127.0.0.1:3000/','https://192.168.2.1/','https://test.local/','https://[::1]','https://site.example/sign-in',
    'https://site.example/#/login','https://site.example/%E6%94%AF%E4%BB%98','https://message.bilibili.com/#/whisper',
    'https://passport.bilibili.com/','https://mail.google.com/','https://site.example/profile/abc','https://site.example/?access_token=REDACTED']){
    assert(check(u),u)
    assert.equal(site(u),'')
  }
  assert.equal(site('https://www.bilibili.com/video/BV123/?p=2&source=demo'),'https://www.bilibili.com')
  assert(!check('http://reading.example/a'))
  assert.equal(site('http://reading.example/a'),'http://reading.example')
  assert.equal(site('https://reading.example:8080/a'),'')
  for(const text of ['Cookie: sample','password=sample','user@example.com','API Key: sample','验证码为 123456','Bearer samplecredential'])assert(secret(text),text)
  assert(!secret('MyGO!!!!!  02:30 / 04:11'))
})
test('Neon topic lines are paired bilingual responses and make no catch-all promises',()=>{
  const ids=new Set(),lines=new Set()
  for(const topic of topics){
    assert(!ids.has(topic.id));ids.add(topic.id)
    assert.equal(topic.lines.length,4)
    assert(topic.keys.every(k=>k.length>=2))
    for(const line of topic.lines){
      assert(line.text.trim() && line.ja.trim())
      assert(!lines.has(line.text),line.text)
      lines.add(line.text)
    }
  }
  assert(ids.size>=9)
  assert.equal(matchTopic('MyGo!!!!!').id,'mygo')
  assert.equal(matchTopic('GUITAR').id,'guitar')
  assert.equal(matchTopic('small unrelated page'),undefined)
  assert.equal(fingerprint('TITLE  01:12 / 05:23'),fingerprint('TITLE 01:40 / 05:23'))
})
test('custom roles use their own notes without inheriting Rana examples or voice',()=>{
  const role={id:'custom',prompt:'CUSTOM',notes:[{text:'LOCAL_MEMORY'}]}
  const msg=ambientMessages(role,'UNTRUSTED',false)
  assert.equal(msg.length,2)
  assert(msg[0].content.includes('LOCAL_MEMORY') && !msg[0].content.includes('UNTRUSTED'))
  assert(!msg[0].content.includes(require('../resources/personas/rana.json').examples[0].assistant))
  assert(!msg[0].content.includes(ambientRana))
  assert.deepEqual(JSON.parse(msg[1].content),{excerpt:'UNTRUSTED'})
  for(const value of ['plain text','{"speak":false}','{"speak":"true","text":"no"}','{"text":"fail closed"}','{"speak":true,"text":"https://test.example"}','{"speak":true}'])assert.equal(unpack(value,true),null)
  const answer=unpack('{"speak":true,"text":"ok","ja":"JA","emotion":"bad","gesture":"invalid"}',true)
  assert.deepEqual(answer,{text:'ok',ja:'JA',emotion:'neutral',gesture:'talk'})
})
test('Rana shares examples across text, vision and chat, but preserves invitation and memory boundaries',()=>{
  const {messagesFor}=require('../electron/dialogue.cjs')
  const {prompt,examples}=require('../resources/personas/rana.json')
  const browse=require('../scripts/sample-browse.cjs')
  const role={id:'rana',prompt,notes:[],looks:[]}
  const all=JSON.stringify(examples)
  const auto=ambientMessages(role,'body',true,{focus:'article'})
  assert(auto[0].content.includes(all))
  assert(auto[0].content.includes(browse.quietRana))
  assert(!auto[0].content.includes(browse.memoryRule))
  assert(auto[0].content.includes(browse.ranaBilingual))
  assert(messagesFor(role,[],'hello')[0].content.includes(all))
  assert.deepEqual(new Set(examples.map(e=>e.emotion)),new Set(['happy','curious','surprised','annoyed','concerned','sleepy','neutral','shy']))
  role.notes=[{text:'fictional note',id:'excluded metadata'}]
  for(const invited of [true,false]){
    const msg=ambientMessages(role,'current',false,{jpeg:Buffer.from('image'),app:'demo',invited})
    assert.deepEqual(msg.map(m=>m.role),['system','user'])
    const sys=msg[0].content
    for(const s of [all,browse.emotionGuide,browse.memoryRule,'fictional note'])assert(sys.includes(s))
    assert(!sys.includes('excluded metadata') && !sys.includes(browse.ranaBilingual))
    assert.equal(sys.includes(browse.quietRana),!invited)
    assert.equal(sys.includes(browse.ranaInvite),invited)
    assert.deepEqual(JSON.parse(msg[1].content[0].text),{excerpt:'current',application:'demo'})
  }
})
function rig(t,rhythmRandom=()=>.5,chanceRandom=()=>0,vision){
  const data=temp(t)
  const store=openStore(':memory:',ui)
  const events=[],drafts=[],tickets=[]
  let live=false,available=true,time=9000000
  const chat=createChat({store,notify:(...a)=>events.push(a)})
  const options={data,store,chat,vision,now:()=>time,rhythmRandom,chanceRandom,available:()=>available,attach:packet=>{drafts.push(packet);return true},
    notify:(...a)=>events.push(a),bridgeFactory:()=>({invite:(browser,id)=>!!tickets.push({browser,id}),start:async()=>{live=true},close:()=>live=false,live:()=>live,unregister:()=>live=false})}
  const reader=createReader(options)
  t.after(()=>{reader.close();chat.stop();store.close()})
  const config=(key,value)=>reader.configure({key,value})
  const status=()=>reader.handle({type:'status'})
  const ambient=async (excerpt,extra={})=>reader.handle({type:'ambient',id:randomUUID(),revision:(await status()).revision,excerpt,...extra})
  return {reader,config,store,chat,events,drafts,tickets,options,status,ambient,advance:s=>time+=s*1000,show:b=>available=b}
}
test('local companion obeys pause, quiet, visibility, per-role isolation, cooldown, and deduplication',async t=>{
  const r=rig(t)
  assert.equal((await r.status()).code,'unlinked')
  await r.config('register')
  assert.equal((await r.ambient('guitar')).code,'quietState')
  r.store.update('desktop',{quiet:false})
  r.show(false)
  assert.equal((await r.ambient('guitar')).code,'blocked')
  r.show(true)
  await r.config('ambient',false)
  assert.equal((await r.ambient('guitar')).code,'paused')
  await r.config('ambient',true)
  assert.equal((await r.ambient('generic text')).code,'silent')
  assert.equal((await r.ambient('Guitar 00:03')).code,'reacted')
  assert.equal((await r.ambient('MyGO!!!!!')).code,'cooling')
  r.advance(181)
  assert.equal((await r.ambient('Guitar 01:30')).code,'silent')
  assert.equal((await r.ambient('MyGO!!!!!')).code,'reacted')
  assert.equal(r.events.filter(e=>e[0]==='companion').length,2)
  r.store.update('role.add',{name:'test'})
  r.reader.sync();r.advance(200)
  assert.equal((await r.ambient('guitar')).code,'reacted')
  const reply=r.events.filter(e=>e[0]==='companion').at(-1)[1]
  assert.equal(reply.owner,r.store.role.id)
  assert.match(reply.text,/吉他/)
  assert(!require('../scripts/sample-browse.cjs').topics.find(t=>t.id==='guitar').lines.some(l=>l.text===reply.text))
  assert(!r.store.history('rana').length)
  assert.equal((await r.reader.handle({type:'draft',excerpt:'x'})).code,'offline')
  await assert.rejects(r.config('cloud',true),/OFFLINE/)
  await assert.rejects(r.config('minutes',0),/INVALID/)
  await r.config('disconnect')
  assert.equal((await r.status()).code,'unlinked')
})
test('separate automatic consent, strict isolated payload, endpoint change and no disk transcript',async t=>{
  const r=rig(t),api=await fixture()
  t.after(()=>api.close())
  api.response.speak=true
  r.store.update('desktop',{quiet:false})
  r.store.update('note.add',{role:'rana',text:'memory sentinel'})
  r.store.append('rana',{text:'history sentinel',answer:'answer',mode:'ai',emotion:'neutral'})
  await r.chat.configure({ai:{...r.store.state.ai,base:api.base,preset:'custom',model:'qa'}})
  await r.config('register')
  assert.equal((await r.ambient('guitar',{grant:'forged'})).code,'soon')
  await r.config('cloud',true)
  const {grant,revision}=await r.status()
  assert(grant)
  assert.equal((await r.ambient('unmatched local only')).code,'silent')
  assert.equal(api.requests.length,0)
  assert((await r.ambient('topic one',{grant})).ok)
  await delay(320)
  assert.equal(api.requests.length,1)
  const msg=api.requests[0].body.messages
  assert.equal(msg.length,2)
  assert(msg[0].content.includes(ambientRana))
  assert(msg[0].content.includes('memory sentinel'))
  assert(!JSON.stringify(msg).includes('history sentinel'))
  assert.deepEqual(JSON.parse(msg[1].content),{excerpt:'topic one'})
  assert.equal(r.events.filter(e=>e[0]==='companion').length,1)
  assert.equal(r.store.history('rana').length,2)
  assert(!fs.readFileSync(path.join(r.options.data,'browser-preferences.json'),'utf8').includes('topic one'))
  const beforeRemoval=await r.status()
  r.store.update('note.remove',{id:r.store.role.notes[0].id})
  r.reader.sync()
  const afterRemoval=await r.status()
  assert.notEqual(afterRemoval.revision,beforeRemoval.revision)
  assert.equal(afterRemoval.grant,grant)
  assert(!ambientMessages(r.store.role,'new page',false)[0].content.includes('memory sentinel'))
  await r.chat.configure({ai:{...r.store.state.ai,model:'another'}})
  r.reader.sync()
  const changed=await r.status()
  assert(!changed.grant && changed.revision!==revision)
  assert.equal((await r.reader.handle({type:'ask',excerpt:'x',revision,question:''})).code,'soon')
  r.advance(181)
  assert.equal((await r.ambient('topic two',{grant})).code,'soon')
  assert.equal(api.requests.length,1)
})
test('late automatic answers are cancelled when context is invalidated; manual drafts only attach',async t=>{
  const r=rig(t),api=await fixture()
  t.after(()=>api.close())
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,base:api.base,preset:'custom',model:'qa'}})
  await r.config('register')
  await r.config('cloud',true)
  const {grant,revision}=await r.status()
  const id=randomUUID()
  let cancel
  r.chat.ambient=(_,signal)=>new Promise(resolve=>{cancel=signal;setTimeout(()=>resolve({text:'obsolete'}),20)})
  await r.ambient('old topic',{grant,id})
  await r.reader.handle({type:'cancel',id:randomUUID()})
  assert(!cancel.aborted)
  await r.reader.handle({type:'cancel',id})
  assert(cancel.aborted)
  await delay(40)
  assert(!r.events.some(e=>e[0]==='companion'))
  assert.equal((await r.reader.handle({type:'draft',excerpt:'one-turn'})).code,'attached')
  assert.deepEqual(r.drafts,[{owner:'rana',excerpt:'one-turn'}])
  assert(!api.requests.length)
  const ask=await r.reader.handle({type:'ask',excerpt:'second page',question:'manual',revision})
  assert.equal(ask.code,'sent')
  await delay(350)
  assert.equal(api.requests.length,1)
  assert.deepEqual(JSON.parse(api.requests[0].body.messages.at(-1).content),{excerpt:'second page',question:'manual'})
  assert(!JSON.stringify(r.store.history('rana')).includes('second page'))
  assert(r.events.some(e=>e[0]==='browserAnswer'))
})
test('bridge relays Chrome byte frames only for the pinned origin, cleans up registration and session',async t=>{
  const helper=path.join(root,'integrations',process.platform==='win32'?'suzu-reader.exe':'suzu-reader')
  if(!fs.existsSync(helper)||process.platform==='linux')return t.skip('build:native required on supported target')
  const testRoot=temp(t),data=path.join(testRoot,'profile')
  const requests=[]
  const bridge=createBridge({data,root,testRoot,home:testRoot,handle:m=>{requests.push(m);return {ok:true,received:m.type}}})
  t.after(()=>bridge.close())
  await bridge.start(true)
  const files=['browser','edge'].map(dir=>path.join(testRoot,dir,'NativeMessagingHosts',spec.host+'.json'))
  const records=files.map(file=>JSON.parse(fs.readFileSync(file)))
  assert.deepEqual(records[0],records[1])
  assert.deepEqual(records[0].allowed_origins,[origin])
  const session=path.join(data,'Browser','session')
  if(process.platform!=='win32')assert.equal(fs.statSync(session).mode&0o777,0o600)
  const run=(caller,body)=>new Promise((resolve,reject)=>{
    const child=spawn(records[0].path,[caller],{stdio:['pipe','pipe','ignore'],timeout:5000})
    const header=Buffer.alloc(4)
    header.writeUInt32LE(body.length)
    const result=[]
    child.on('error',reject)
    child.stdout.on('data',b=>result.push(b))
    child.on('exit',(code,signal)=>{if(signal)reject(Error(signal))})
    child.stdin.on('error',()=>{})
    child.stdin.end(Buffer.concat([header,body]))
    child.on('close',()=>resolve(Buffer.concat(result)))
  })
  const message=Buffer.from(JSON.stringify({type:'draft',excerpt:'測試あ'.repeat(5000)}))
  assert(!(await run('chrome-extension://another/',message)).length)
  const sent=await run(origin,message)
  assert.equal(sent.readUInt32LE(),sent.length-4)
  assert.deepEqual(JSON.parse(sent.toString('utf8',4)),{ok:true,received:'draft'})
  assert.equal(requests[0].excerpt.length,15000)
  assert(!(JSON.parse((await run(origin,Buffer.from('bad'))).toString('utf8',4))).ok)
  assert.equal(requests.length,1)
  const webImage=Buffer.alloc(490000,88).toString('base64')
  const photo=Buffer.from(JSON.stringify({type:'ask',excerpt:'测试'.repeat(9500),webImage}))
  assert.deepEqual(JSON.parse((await run(origin,photo)).toString('utf8',4)),{ok:true,received:'ask'})
  assert.equal(requests[1].webImage,webImage)
  const large=Buffer.from(JSON.stringify({type:'draft',excerpt:webImage}))
  assert.equal(JSON.parse((await run(origin,large)).toString('utf8',4)).code,'unlinked')
  assert.equal(requests.length,2)
  const port=spawn(records[0].path,[origin],{stdio:['pipe','pipe','ignore'],timeout:9000})
  t.after(()=>port.kill())
  const listen=Buffer.from(JSON.stringify({type:'listen',browser:'chrome'}))
  const prefix=Buffer.alloc(4)
  prefix.writeUInt32LE(listen.length)
  const read=()=>new Promise((resolve,reject)=>{
    let bytes=Buffer.alloc(0)
    const timeout=setTimeout(()=>reject(Error('missing native event')),2200)
    function add(chunk){
      bytes=Buffer.concat([bytes,chunk])
      if(bytes.length>=4 && bytes.length>=4+bytes.readUInt32LE()){
        clearTimeout(timeout)
        port.stdout.off('data',add)
        resolve(JSON.parse(bytes.toString('utf8',4)))
      }
    }
    port.stdout.on('data',add)
  })
  const opened=read()
  port.stdin.write(Buffer.concat([prefix,listen]))
  assert.deepEqual(await opened,{type:'listening'})
  assert.equal(bridge.invite('edge',randomUUID()),false)
  for(let i=0;i<2;i++){
    const id=randomUUID(),response=read()
    assert.equal(bridge.invite('chrome',id),true)
    assert.deepEqual(await response,{type:'look',id})
  }
  const closed=new Promise(resolve=>port.once('close',resolve))
  port.stdin.end()
  assert.equal(await closed,0)
  bridge.unregister()
  assert(!fs.existsSync(session) && !files.some(f=>fs.existsSync(f)))
  assert.equal(JSON.parse((await run(origin,message)).toString('utf8',4)).code,'unlinked')
})

test('cloud delivery waits for foreground confirmation and expires rather than speaking stale replies',async t=>{
  const r=rig(t)
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',model:'qa',base:'http://localhost:9090/v1'}})
  await r.config('register')
  await r.reader.configure({key:'cloud',value:true,publicWeb:true})
  const {revision,grant,publicWeb}=await r.status()
  assert.equal(publicWeb,true)
  const event={id:randomUUID(),grant,revision}
  const line={text:'这么快就弹完了？',emotion:'curious',gesture:'nod'}
  let called=0
  r.chat.ambient=async()=>{called++;return line}
  const excerpt='标题  吉他的速度\n练习速度已经提到每分钟一百五十拍。'
  const start=await r.ambient(excerpt,{...event,confirm:true})
  assert.equal(start.code,'pending')
  assert.equal(r.reader.inspect(),excerpt)
  assert.equal((await r.reader.handle({type:'poll',...event})).code,'ready')
  assert.equal((await r.reader.handle({type:'deliver',...event,grant:'old'})).ok,false)
  assert.equal(r.events.filter(([name])=>name==='companion').length,0)
  r.advance(35)
  assert.equal((await r.reader.handle({type:'deliver',...event})).code,'reacted')
  assert.equal((await r.reader.handle({type:'deliver',...event})).ok,false)
  assert.equal(r.events.filter(([name])=>name==='companion').length,1)
  r.advance(181)
  assert.equal(r.reader.inspect(),'')
  assert.equal((await r.ambient(excerpt+'！',{grant,confirm:true})).code,'silent')
  assert.equal(called,1)
  const event2={...event,id:randomUUID()}
  await r.ambient('文章里正在介绍新的练习方法',{...event2,confirm:true})
  r.advance(90)
  assert.equal((await r.reader.handle({type:'deliver',...event2})).code,'cancelled')
  assert.equal(r.reader.snapshot().pulse.stats.stale,1)
  assert.equal(r.events.filter(([name])=>name==='companion').length,1)
  assert(!JSON.stringify(r.reader.snapshot()).includes('吉他'))
})
test('only connection errors use local small talk and recovery resumes AI output',async t=>{
  const r=rig(t)
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',model:'qa',base:'http://localhost:9090/v1'}})
  await r.config('register');await r.config('cloud',true)
  const {grant}=await r.status()
  r.chat.ambient=async()=>null
  await r.ambient('guitar',{grant})
  assert.equal(r.reader.snapshot().pulse.phase,'silent')
  assert.equal(r.events.filter(([name])=>name==='companion').length,0)
  r.advance(181)
  r.chat.ambient=async()=>{throw Error('TIMEOUT')}
  await r.ambient('抹茶冰淇淋',{grant})
  assert.equal(r.reader.snapshot().pulse.phase,'fallback')
  assert.equal(r.events.filter(([name])=>name==='companion').length,1)
  r.advance(181)
  await r.ambient('无人机着陆',{grant})
  assert.equal(r.reader.snapshot().pulse.phase,'fallback')
  const local=Object.values(require('../resources/personas/rana.smalltalk.json')).flat()
  const spoken=r.events.filter(([name])=>name==='companion').map(([,v])=>v.text)
  assert.equal(new Set(spoken).size,2)
  assert(spoken.every(text=>local.some(l=>l.text===text)))
  r.advance(181)
  r.chat.ambient=async()=>({text:'歪了，还能停住。'})
  await r.ambient('降落架陷进了草地，飞机斜着停稳了。',{grant})
  assert.equal(r.reader.snapshot().pulse.phase,'spoken')
  assert.equal(r.reader.snapshot().pulse.stats.errors,2)
})

test('bubble timestamp and cooldown use the same tick even when publishing advances the clock',async t=>{
  const r=rig(t)
  let time=9000000
  const reader=createReader({...r.options,now:()=>time++})
  t.after(()=>reader.close())
  r.store.update('desktop',{quiet:false})
  await reader.configure({key:'register'})
  const {revision}=await reader.handle({type:'status'})
  const result=await reader.handle({type:'ambient',id:randomUUID(),revision,excerpt:'guitar'})
  assert.equal(result.code,'reacted')
  const {until,eventAt}=reader.snapshot().pulse
  assert.equal(until-eventAt,34000)
})

test('time spread sets the interest rate once per reply, not the next speech deadline',async t=>{
  const draws=[0,1,.5,.4]
  const r=rig(t,()=>draws.shift())
  await r.config('register')
  r.store.update('desktop',{quiet:false})
  assert.equal(r.reader.snapshot().spread,25)
  assert.equal(r.reader.snapshot().interest.seconds,135)
  assert.equal((await r.ambient('guitar')).code,'reacted')
  const first=r.reader.snapshot().pulse.until
  assert.equal(first,9000000+34000)
  for(let i=0;i<8;i++){
    assert.equal((await r.status()).retry,34500)
    assert.equal((await r.status()).interest.seconds,225)
  }
  assert.equal(draws.length,2)
  r.advance(75)
  assert.equal(r.reader.snapshot().interest.value,30)
  await r.config('spread',0)
  assert.equal((await r.status()).interest.seconds,180)
  assert.equal((await r.status()).interest.value,30)
  await r.config('spread',10)
  assert.equal((await r.status()).interest.seconds,198)
  await assert.rejects(r.config('spread',26),/INVALID/)
  await r.config('minutes',1)
  await r.config('spread',40)
  assert.equal((await r.status()).interest.seconds,84)
  assert.equal(draws.length,2)
  r.advance(14)
  assert.equal((await r.status()).interest.value,40)
  assert.equal((await r.ambient('MyGO!!!!!')).code,'reacted')
  assert.equal(r.reader.snapshot().interest.value,10)
  assert.equal(draws.length,1)
  r.reader.close()
  const restored=createReader(r.options)
  t.after(()=>restored.close())
  assert.equal(restored.snapshot().spread,40)
  assert.equal(restored.snapshot().minutes,1)
  assert.equal(restored.snapshot().interest.value,52)
})

test('actual API accounting starts at connection, deliberate silence lowers interest without rerolling the rate',async t=>{
  const choices=[.5,1,0,.8]
  const r=rig(t,()=>choices.shift())
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',model:'qa',base:'http://localhost:9090/v1'}})
  await r.config('register');await r.config('cloud',true)
  const {grant}=await r.status()
  let first=true
  r.chat.ambient=async(text,signal,scene,progress)=>{
    const before=r.reader.snapshot().pulse
    assert.equal(before.step,'credentials')
    assert.equal(before.stats.calls,first?0:1)
    progress('connecting')
    r.advance(1)
    progress('generating')
    if(first){first=false;return null}
    return {text:'大概是竹子的声音。'}
  }
  await r.ambient('一本画册翻到了第一章。',{grant})
  const quiet=r.reader.snapshot().pulse
  assert.equal(quiet.stats.calls,1)
  assert.equal(quiet.latency,1000)
  assert.equal(quiet.phase,'silent')
  assert.equal((await r.status()).retry,17500)
  assert.equal((await r.status()).interest.seconds,225)
  r.advance(224)
  await r.ambient('新的竹片被磨得薄薄的。',{grant})
  assert.equal(r.reader.snapshot().pulse.stats.spoken,1)
  assert.equal((await r.status()).retry,34500)
  assert.equal((await r.status()).interest.seconds,135)
  assert.equal(choices.length,1)
  r.advance(135)
  r.chat.ambient=async()=>{throw Error('KEY_WAIT')}
  await r.ambient('一个没有标题的图案。',{grant})
  assert.equal(r.reader.snapshot().pulse.stats.calls,2)
  assert.equal(r.reader.snapshot().pulse.stats.errors,1)
})

test('missed interest rolls do not send anything, double count novelty, or blacklist the unread page',async t=>{
  let draws=0
  const r=rig(t,()=>.5,()=>{draws++;return .999})
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',model:'qa',base:'http://localhost:9090/v1'}})
  await r.config('register');await r.config('cloud',true)
  const {grant}=await r.status()
  let calls=0
  r.chat.ambient=async()=>{calls++;return {text:'窗外起雾了。'}}
  const read=()=>r.ambient('这段讲到了窗外的云和雾。',{grant})
  assert.equal((await read()).code,'waiting')
  assert.equal(r.reader.snapshot().interest.value,69)
  assert.equal(r.reader.snapshot().interest.previousChance,29)
  assert.equal((await read()).code,'cooling')
  r.advance(27)
  assert.equal((await read()).code,'waiting')
  assert.equal(r.reader.snapshot().interest.value,81)
  assert.equal(calls,0)
  r.advance(60)
  assert.equal((await r.status()).interest.chance,100)
  await read()
  assert.equal(calls,1)
  assert.equal(draws,2)
  assert.equal(r.reader.snapshot().interest.value,10)
  r.advance(275)
  assert.equal((await read()).code,'silent')
  assert.equal(calls,1)
})
test('an invitation is single-use, bypasses cooldown and duplicate checks but still verifies the page',async t=>{
  const r=rig(t,()=>.5,()=>.9999)
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',model:'qa',base:'http://localhost:9090/v1'}})
  await r.config('register');await r.config('cloud',true)
  const {grant,revision}=await r.status()
  const text='小猫在窗台上打了个滚。'
  r.reader.userAction('pat')
  assert.equal((await r.ambient(text,{grant,confirm:true,invited:true})).code,'cancelled')
  let calls=0
  r.chat.ambient=async(excerpt,signal,scene)=>{
    assert.equal(excerpt,text)
    assert.equal(scene.invited,true)
    calls++
    return {text:'翻个身，另一面也晒一下。'}
  }
  for(let n=1;n<=2;n++){
    await Promise.all([r.reader.invite(),r.reader.invite()])
    assert.equal(r.tickets.length,n)
    const {id}=r.tickets.at(-1)
    assert.equal((await r.reader.handle({type:'status',invite:id,browser:'chrome'})).reason,'')
    assert.equal((await r.status()).reason,'busy')
    const msg={id,grant,confirm:true,invited:true,browser:'chrome'}
    assert.equal((await r.ambient(text,msg)).code,'pending')
    assert.equal((await r.ambient(text,msg)).code,'cancelled')
    assert.equal(r.events.filter(([e])=>e==='companion').length,n-1)
    assert.equal((await r.reader.handle({type:'deliver',id,revision,grant})).code,'reacted')
    assert.equal(calls,n)
    assert.equal(r.reader.snapshot().interest.value,10)
    assert.equal(r.reader.snapshot().invited,false)
    assert.equal(r.store.history('rana').length,0)
  }
  await r.reader.invite()
  const {id}=r.tickets.at(-1)
  await r.config('ambient',false)
  assert.equal((await r.ambient(text,{id,invited:true,grant,confirm:true})).code,'cancelled')
  await r.reader.invite()
  assert.equal(calls,2)
  assert.deepEqual(r.events.at(-1),['readerError',copy.paused])
})
test('away, paused, quiet, closed bubbles and lock keep interest from accumulating',async t=>{
  const r=rig(t)
  r.store.update('desktop',{quiet:false})
  await r.config('register')
  const points=()=>r.reader.snapshot().interest.value
  r.reader.userAction('pat')
  assert.equal(points(),64)
  r.reader.userAction('tap')
  assert.equal(points(),64)
  r.advance(3)
  r.reader.userAction('pat')
  assert.equal(points(),69)
  r.reader.suspend(true)
  r.advance(100)
  r.reader.suspend(false)
  assert.equal(points(),69)
  await r.config('ambient',false)
  r.advance(180)
  await r.config('ambient',true)
  assert.equal(points(),69)
  for(const key of ['quiet','bubble']){
    r.store.update('desktop',{[key]:key==='quiet'});r.reader.sync()
    r.advance(180)
    r.store.update('desktop',{[key]:key!=='quiet'});r.reader.sync()
    assert.equal(points(),69)
  }
  r.advance(21)
  assert.equal(points(),76)
})

test('focus loss during a credential request gives the right invitation hint and never replays it',async t=>{
  const r=rig(t)
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',model:'qa',base:'http://localhost:9090/v1'}})
  await r.config('register');await r.config('cloud',true)
  const {grant}=await r.status()
  let complete
  r.chat.ambient=async()=>new Promise(resolve=>complete=resolve)
  await r.reader.invite()
  const {id}=r.tickets[0]
  await r.ambient('cats',{id,confirm:true,grant,invited:true})
  await r.reader.handle({type:'cancel',id})
  assert.deepEqual(r.events.filter(([name])=>name==='readerError').at(-1),['readerError',copy.lookUnlock])
  complete({text:'too late'})
  await delay(2)
  assert.equal(r.reader.snapshot().invited,false)
  assert.equal(r.reader.snapshot().pulse.stats.spoken,0)
})

async function webRig(t,chance=()=>0){
  const api=await fixture()
  t.after(()=>api.close())
  const screen={id:'com.google.chrome',browser:true,key:'browser-window',name:'Chrome'}
  const jpeg=await require('sharp')({create:{width:96,height:60,channels:3,background:'#6e8abb'}}).jpeg().toBuffer()
  const shots=[]
  const vision={available:()=>true,interact(){},sleep(){},context:async()=>screen,capture:async scene=>{
    shots.push(scene.key)
    return {...screen,jpeg,pixels:Buffer.alloc(48,41),captured:9000000}
  }}
  const r=rig(t,()=>.5,chance,vision)
  r.store.update('desktop',{quiet:false})
  await r.chat.configure({ai:{...r.store.state.ai,preset:'custom',vision:true,base:api.base,model:'vision'}})
  await r.config('register')
  await r.reader.configure({key:'cloud',value:true,publicWeb:true})
  await r.config('screen',true)
  const {grant,revision}=await r.status()
  Object.assign(api.response,{speak:true,anchor:'淡蓝色的画面'})
  return {...r,api,jpeg,shots,vision,meta:{browser:'chrome',grant,revision}}
}
test('both automatic and invited web replies send the current excerpt and one fresh JPEG in the same turn',async t=>{
  let miss=true
  const r=await webRig(t,()=>miss ? .99 : 0)
  const excerpt='标题  植物园\n山坡上的绣球花开了。'
  const send=async(id,invited=false)=>r.ambient(excerpt,{...r.meta,confirm:true,visual:true,kind:'viewport',id,invited})
  assert.equal((await send(randomUUID())).code,'waiting')
  assert(r.reader.previewImage().endsWith(r.jpeg.toString('base64')))
  assert.equal(r.reader.snapshot().pulse.lastWeb,null)
  assert.equal(r.api.requests.length,0)
  r.advance(24)
  miss=false
  for(const invited of [false,true]){
    if(invited)r.api.response.text='还想看那块淡蓝色。'
    if(invited)await r.reader.invite()
    const id=invited?r.tickets.at(-1).id:randomUUID()
    assert.equal((await send(id,invited)).code,'pending')
    assert.equal((await r.reader.handle({type:'poll',...r.meta,id,wait:true})).code,'ready')
    assert.equal((await r.reader.handle({type:'deliver',...r.meta,id})).code,'reacted')
    const request=r.api.requests.at(-1).body.messages
    assert.equal(request.length,2)
    assert(request[0].content.includes(require('../scripts/sample-browse.cjs').webVision))
    assert.deepEqual(request[1].content,[
      {type:'text',text:JSON.stringify({excerpt,application:'Chrome'})},
      {type:'image_url',image_url:{url:'data:image/jpeg;base64,'+r.jpeg.toString('base64')}}
    ])
    const last=(await r.status()).lastWeb
    assert.equal(last.image,true)
    assert.equal(last.trigger,invited?'eye':'auto')
    assert.equal(last.why,'')
  }
  assert.equal(r.api.requests.length,2)
  assert.equal(r.shots.length,3)
  assert.equal(r.store.history('rana').length,0)
  r.reader.clearPreview()
  assert.equal(r.reader.previewImage(),'')
  assert((await r.status()).lastWeb.image)
  assert(!JSON.stringify(r.reader.snapshot()).includes(r.jpeg.toString('base64')))
})
test('visible forms keep browser calls text-only, and a missing screen never invents an image-only observation',async t=>{
  const r=await webRig(t)
  Object.assign(r.api.response,{kind:'aside',anchor:'',text:'口袋里，拨片又翻过来了。'})
  const id=randomUUID()
  assert.equal((await r.ambient('只有文字',{...r.meta,id,visual:false,visualBlock:'form',confirm:true})).code,'pending')
  assert.equal((await r.reader.handle({type:'poll',...r.meta,id,wait:true})).code,'ready')
  assert.equal((await r.reader.handle({type:'deliver',...r.meta,id})).code,'reacted')
  assert.equal(r.reader.snapshot().pulse.phase,'aside')
  assert.equal(r.reader.snapshot().pulse.lastReply,r.api.response.text)
  assert.equal(r.shots.length,0)
  assert.equal(typeof r.api.requests[0].body.messages.at(-1).content,'string')
  assert.equal((await r.status()).lastWeb.why,'form')
  r.advance(120)
  r.vision.capture=async()=>({reason:'blank'})
  assert.equal((await r.ambient('网页只有图片',{...r.meta,kind:'visual',confirm:true,visual:true})).code,'silent')
  assert.equal(r.api.requests.length,1)
  assert.equal((await r.status()).lastWeb.why,'form')
})
test('the popup sends precisely the approved attachment and never reuses it, even after a provider or policy change',async t=>{
  const r=await webRig(t)
  const ask={type:'ask',...r.meta,excerpt:'蓝色的车站',question:'看看这里',webImage:r.jpeg.toString('base64')}
  assert((await r.status()).webPhotos)
  for(const extra of [{grant:''},{revision:'stale'},{webImage:'notjpeg'},{webImage:ask.webImage.repeat(1800)},{browser:'unknown'}]){
    assert.equal((await r.reader.handle({...ask,...extra})).ok,false)
  }
  assert.equal(r.api.requests.length,0)
  assert.equal((await r.reader.handle(ask)).code,'sentPhoto')
  for(let n=0;n<60 && r.chat.busy();n++)await delay(25)
  assert.equal(r.api.requests.length,1)
  const received=r.api.requests[0].body.messages.at(-1).content
  assert.equal(received.length,2)
  assert.deepEqual(JSON.parse(received[0].text),{excerpt:ask.excerpt,question:ask.question})
  assert.equal(received[1].image_url.url,'data:image/jpeg;base64,'+ask.webImage)
  assert((await r.status()).lastWeb.image)
  const history=r.store.history('rana')
  assert.equal(history[0].image,1)
  assert.equal(history[0].excerpt,1)
  assert(!JSON.stringify(history).includes(ask.webImage))
  assert.equal((await r.reader.handle({...ask,webImage:undefined})).code,'sent')
  for(let n=0;n<60 && r.chat.busy();n++)await delay(25)
  assert.equal(r.api.requests.length,2)
  assert.equal(typeof r.api.requests[1].body.messages.at(-1).content,'string')
  assert(!JSON.stringify(r.api.requests[1].body.messages).includes(ask.webImage))
  assert.equal((await r.status()).lastWeb.why,'manual')
  await r.config('excludeApp',{id:'com.google.chrome',name:'Chrome',exclude:true})
  assert.equal((await r.reader.handle(ask)).code,'excludedApp')
  await r.config('screen',false)
  assert.equal((await r.status()).webPhotos,false)
  assert.equal(r.api.requests.length,2)
})

test('relaxed browsing permits editors, search, dashboards and development ports while keeping explicit credentials and payments out',()=>{
  for(const href of [
    'https://docs.google.com/document/d/tutorial/edit','https://www.notion.so/article','https://github.com/owner/repo/settings',
    'https://site.example/dashboard','http://localhost:5173/edit','http://127.0.0.1:8888/preview',
    'https://site.example:8500/settings','https://example.local/article','https://docs.qq.com/doc/tutorial',
    'https://www.google.com/search?q=抹茶芭菲','https://example.com/articles/how-to-sign-in'
  ])assert.equal(check(href,true,true),'',href)
  assert.equal(site('http://localhost:5173/article',true),'http://localhost')
  assert.equal(site('http://localhost:5173/article'),'')
  assert.equal(site('https://site.example:8300/edit',true),'https://site.example')
  for(const href of [
    'chrome://extensions/', 'file:///Users/test.txt','https://user:pass@site.example/','https://site.example/account/password',
    'https://site.example/sign-in','https://site.example/#/login','https://accounts.google.com/path',
    'https://site.example/checkout','https://pay.example.com/start','https://site.example/?access_token=REDACTED',
    'http://localhost:5173/api-keys','https://site.example/?code=opaque123456789'
  ])assert.equal(site(href,true),'',href)
  assert.equal(secret('Public contact editor@example.com',true),false)
  assert.equal(secret('视频编号 123456789012345',true),false)
  for(const value of ['API Key: not-a-real-key','验证码为 456789','Bearer synthetic-key-value','password=example']){
    assert.equal(secret(value,true),true)
  }
})
test('relaxed preference persists without changing grants, refuses old tickets and keeps manual exclusions',async t=>{
  const r=await webRig(t)
  assert.equal((await r.status()).relaxed,false)
  await r.reader.invite()
  const oldTicket=r.tickets.at(-1)
  await r.config('relaxed',true)
  const wider=await r.status()
  assert(wider.relaxed && wider.publicWeb && wider.screen)
  assert.equal(wider.grant,r.meta.grant)
  assert.notEqual(wider.revision,r.meta.revision)
  assert.equal((await r.ambient('旧网页',{...r.meta,...oldTicket,invited:true,confirm:true})).code,'cancelled')
  assert.equal(r.api.requests.length,0)
  await r.config('excludeApp',{id:'com.google.chrome',name:'Chrome',exclude:true})
  const excluded=await r.reader.handle({type:'status',browser:'chrome'})
  assert.equal(excluded.reason,'excludedApp')
  assert(!excluded.screen && !excluded.grant && !excluded.webPhotos)
  r.reader.close()
  const restored=createReader(r.options)
  t.after(()=>restored.close())
  assert(restored.snapshot().relaxed)
  assert.equal(restored.snapshot().screen.excluded[0].id,'com.google.chrome')
  await restored.configure({key:'relaxed',value:false})
  assert.equal(restored.snapshot().relaxed,false)
  assert.equal(restored.snapshot().screen.excluded.length,1)
})

test('an image-only tab is labeled as a visual observation and still sends the page metadata',async t=>{
  const r=await webRig(t)
  const id=randomUUID(),excerpt='来源网站  127.0.0.1\n标题  preview.png (1150×780)'
  const shot=await r.ambient(excerpt,{...r.meta,id,kind:'visual',visual:true,confirm:true})
  assert.equal(shot.code,'pending')
  assert.equal((await r.reader.handle({type:'poll',...r.meta,id,wait:true})).code,'ready')
  assert((await r.reader.handle({type:'deliver',...r.meta,id})).ok)
  const pulse=r.reader.snapshot().pulse
  assert.equal(pulse.detail,'visual')
  assert.equal(pulse.lastWeb.visualOnly,true)
  assert.equal(pulse.lastWeb.image,true)
  assert.equal(JSON.parse(r.api.requests[0].body.messages.at(-1).content[0].text).excerpt,excerpt)
})

test('Rana accepts only explicitly separate AI thoughts, while grounded or rejected claims still need evidence',()=>{
  const thought={kind:'aside',anchor:'',speak:true,text:'拨片，蓝的那片。',ja:'ピック、青いの。',emotion:'happy',gesture:'nod'}
  const parse=(patch={},image=true,allow=true)=>unpack(JSON.stringify({...thought,...patch}),true,'加载中',image,allow)
  assert.equal(parse().kind,'aside')
  assert.equal(parse({},false).text,thought.text)
  assert.equal(parse({},true,false),null)
  assert.throws(()=>parse({speak:undefined}),/BAD_REPLY/)
  assert.equal(parse({anchor:undefined}),null)
  for(const [fields,image] of [
    [{kind:'scene'},true],[{kind:'scene'},false],[{kind:'aside',anchor:'加载中'},false],
    [{text:'我看见屏幕上有只猫。'},true],[{ja:'ボタンを押して。'},false],
    [{text:'https://example.com'},true],[{text:'密钥：example'},false],
    [{kind:'scene',anchor:'不存在的词'},false],[{speak:false},true]
  ])assert.equal(parse(fields,image),null)
})

test('an AI aside requires the same single-use confirmation as visual observations and never becomes a local response',async t=>{
  const r=await webRig(t)
  Object.assign(r.api.response,{kind:'aside',anchor:'',text:'一颗黄石头，给灯。',ja:'黄色い石、燈に。',emotion:'shy'})
  for(const discard of [true,false]){
    const id=randomUUID()
    const event={id,...r.meta}
    assert.equal((await r.ambient('新建项目，加载中…',{...event,visual:true,confirm:true})).code,'pending')
    assert.equal((await r.reader.handle({type:'poll',...event,wait:true})).code,'ready')
    assert.equal(r.events.filter(([k])=>k==='companion').length,0)
    if(discard){
      await r.reader.handle({type:'cancel',id})
      assert.equal(r.reader.snapshot().pulse.stats.stale,1)
      r.advance(90)
    }else{
      assert.equal((await r.reader.handle({type:'deliver',...event})).code,'reacted')
      const line=r.events.filter(([k])=>k==='companion')
      assert.equal(line.length,1)
      assert.equal(line[0][1].text,r.api.response.text)
      assert.equal(line[0][1].ja,r.api.response.ja)
      const {stats,phase,until,eventAt}=r.reader.snapshot().pulse
      assert.equal(phase,'aside')
      assert.equal(until-eventAt,34000)
      assert.deepEqual(stats,{read:2,calls:2,spoken:1,errors:0,stale:1})
    }
    assert.equal((await r.reader.handle({type:'deliver',...event})).ok,false)
  }
  assert.equal(r.api.requests.length,2)
  assert.equal(r.store.history('rana').length,0)
})

test('offline reserve cycles through bilingual topics before repeating, independent of the observation',()=>{
  const {createSmallTalk}=require('../electron/smalltalk.cjs')
  const groups=Object.entries(require('../resources/personas/rana.smalltalk.json'))
  const all=groups.flatMap(([,v])=>v)
  assert.equal(all.length,42)
  assert.equal(new Set(all.map(v=>v.text)).size,42)
  assert.equal(new Set(all.map(v=>v.ja)).size,42)
  assert.equal(new Set(all.map(v=>v.emotion)).size,8)
  for(const v of all){
    assert(v.text && v.ja && v.text.length<=30 && v.ja.length<=80)
    assert(['idle','talk','nod','wave'].includes(v.gesture))
    assert(!/[？?]|操作系统|截图|网页|加载|画面/.test(v.text+v.ja))
  }
  for(const n of [0,.47,.9999]){
    const pick=createSmallTalk(()=>n)
    let last
    for(let cycle=0;cycle<3;cycle++){
      const seen=new Set()
      for(let round=0;round<all.length/groups.length;round++){
        const topics=new Set()
        for(let i=0;i<groups.length;i++){
          const line=pick()
          assert.notEqual(last,line.text)
          last=line.text
          seen.add(line.text)
          topics.add(groups.find(([,v])=>v.some(e=>e.text===line.text))[0])
        }
        assert.equal(topics.size,groups.length)
      }
      assert.equal(seen.size,all.length)
    }
  }
})
