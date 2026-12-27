'use strict'
require('./fixtures.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {setTimeout:delay}=require('node:timers/promises')
const {openStore}=require('../electron/data.cjs')
const {createReader}=require('../electron/reader.cjs')
const {createObserver}=require('../electron/observe.cjs')
const {createVision,different,decision,protectedRects,bitmapMask}=require('../electron/screen.cjs')
const {ambientMessages,unpack,ask}=require('../electron/dialogue.cjs')
const {fixture}=require('./http-fixture.cjs')
const ui=require('../resources/ui.json')
const bg={x:-500,y:0,width:500,height:300}
const editor={id:'com.acme.paint',name:'Paint',key:'drawing',window:92,display:{bounds:bg},windows:[],browser:false}
const sample={app:editor.id,key:editor.key,name:editor.name,jpeg:Buffer.from('one-screen-only'),pixels:Buffer.alloc(32,10)}

test('screen observation detects material changes, not a caret or a clock',()=>{
  const a=Buffer.alloc(4000),b=Buffer.from(a)
  b.fill(64,0,60)
  assert.equal(different(a,b),false)
  b.fill(64,0,600)
  assert.equal(different(a,b),true)
  assert.equal(different(undefined,b),true)
  assert.equal(different(a,Buffer.alloc(4000,4)),false)
})
test('privacy and active input gate foreground capture, including manual application exclusions',()=>{
  const denied=new Set([editor.id])
  assert.equal(decision(editor,denied),'excludedApp')
  assert.equal(decision(editor,new Set()),'')
  for(const id of ['com.apple.keychainaccess','com.agilebits.onepassword7','KeePassXC.exe','com.apple.passwords','com.apple.securityagent']){
    assert.equal(decision({...editor,id},denied),'protected')
  }
  assert.equal(decision({...editor,id:'local.suzu.desktop'},denied),'self')
  assert.equal(decision({...editor,id:'Preview',secure:true},denied),'protected')
  assert.equal(decision({...editor,id:'Preview',keyIdle:0.3},denied),'typing')
  assert.equal(decision({...editor,id:'Preview',windows:[{front:true,layer:0,title:'查看 API Keys'}]},denied),'protected')
})
test('mask only visible parts of protected and other browser windows on a scaled left-hand display',()=>{
  const scene={...editor,windows:[
    {id:editor.id,front:true,layer:0,x:-500,y:0,width:300,height:300},
    {id:'com.acme.private',x:-420,y:120,width:420,height:250},
    {id:'com.google.Chrome',x:-180,y:0,width:65,height:80},
    {id:'com.acme.private',x:200,y:0,width:90,height:100}
  ]}
  const mask=protectedRects(scene,new Set(['com.acme.private']))
  assert.deepEqual(mask,[{x:-200,y:120,width:200,height:180},{x:-180,y:0,width:65,height:80}])
  const bytes=Buffer.alloc(1000*600*4,182)
  bitmapMask(bytes,{width:1000,height:600},bg,mask)
  assert.equal(bytes[4*(400*1000+480)],182)
  assert.equal(bytes[4*(400*1000+800)],52)
  assert.equal(bytes[4*(400*1000+800)+3],255)
})
test('locked device always wins over active video and authorization',async()=>{
  const vision=createVision({root:'.',powerMonitor:{getSystemIdleState:()=>'locked'}})
  assert.equal((await vision.context(new Set(),true)).reason,'asleep')
})
test('desktop observer waits for dwell, cooperates with the browser, stops on exclusion and invalidates late captures',async t=>{
  let time=7000000,scene=editor,captures=0,release
  const sent=[],mode={enabled:true,excluded:new Set(),reason:''}
  const vision={
    context:async()=>scene,
    capture:async current=>{captures++;return {...sample,key:current.key,captured:time}}
  }
  const observer=createObserver({vision,get:()=>mode,now:()=>time,random:()=>0,changed(){},seen(){},cancel(){},receive:shot=>sent.push(shot)})
  t.after(()=>observer.close())
  observer.sync()
  const tick=async seconds=>{time+=seconds*1000;await observer.tick()}
  await tick(0);await tick(8)
  assert.equal(captures,0)
  await tick(3)
  assert.equal(sent.length,1)
  await tick(1)
  assert.equal(captures,1)
  mode.reason='cooling';await tick(70)
  assert.equal(captures,1)
  mode.reason=''
  scene={...editor,id:'com.google.chrome',key:'web',browser:true}
  await tick(70);await tick(80)
  assert.equal(captures,1)
  assert.equal((await observer.forBrowser()).key,'web')
  assert.equal(captures,2)
  scene={reason:'excludedApp'}
  await tick(20)
  assert.equal(await observer.forBrowser(),undefined)
  assert.equal(captures,2)
  scene=editor
  await tick(10)
  vision.capture=()=>new Promise(r=>release=r)
  const delayed=tick(16)
  await delay(1)
  mode.enabled=false;observer.sync()
  release(sample)
  await delayed
  assert.equal(sent.length,1)
})
test('screen observations include role notes only in the system message and require a visual anchor',async t=>{
  const api=await fixture()
  t.after(()=>api.close())
  const role={id:'other',prompt:'hello',notes:[{text:'PRIVATE_NOTE'}]}
  const turns=ambientMessages(role,'当前应用  Paint',true,{jpeg:sample.jpeg,app:'Paint',focus:'screen',continuing:true})
  assert.equal(turns.length,2)
  assert(turns[0].content.includes('PRIVATE_NOTE'))
  assert(!JSON.stringify(turns[1]).includes('PRIVATE_NOTE'))
  assert.equal(turns[1].content[1].image_url.url,'data:image/jpeg;base64,'+sample.jpeg.toString('base64'))
  const ai={base:api.base,preset:'custom',model:'fixture',thinking:'off',vision:true}
  Object.assign(api.response,{text:'居然画了两颗月亮。',speak:true,anchor:'画面上两颗月亮'})
  const result=await ask({ai,ambient:true,messages:turns})
  assert.equal(result.text,api.response.text)
  assert.equal(unpack('{"speak":true,"text":"你好"}',true,'画面',true),null)
  assert.equal(unpack('{"speak":true,"anchor":"看错","text":"你好"}',true,'原文'),null)
  assert.equal(unpack('{"speak":false}',true,'画面',true),null)
})
test('screen consent is independent of browser registration, respects exclusions, expires on provider changes',async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-vision-test-'))
  const store=openStore(':memory:',ui)
  store.update('desktop',{quiet:false})
  store.configure({...store.state.ai,preset:'custom',base:'http://localhost:9090',model:'vision',vision:true})
  const options={data,store,chat:{busy:()=>false,hasKey:()=>false},vision:{available:()=>true,sleep(){}},
    available:()=>true,bridgeFactory:()=>({live:()=>false,close(){}}),notify(){}}
  let reader=createReader(options)
  t.after(()=>{reader.close();store.close();fs.rmSync(data,{recursive:true,force:true})})
  await reader.start()
  assert(!reader.snapshot().screen.enabled)
  await reader.configure({key:'screen',value:true})
  assert(reader.snapshot().screen.enabled)
  assert.equal(reader.snapshot().enabled,false)
  await reader.configure({key:'excludeApp',value:{id:editor.id,name:editor.name,exclude:true}})
  reader.keyAccess(store.state.ai.base,'KEY_WAIT')
  assert(reader.snapshot().locked)
  reader.close()
  reader=createReader(options)
  await reader.start()
  assert(reader.snapshot().locked)
  assert.equal(reader.snapshot().screen.excluded[0].id,editor.id)
  assert(reader.snapshot().screen.enabled)
  reader.keyAccess(store.state.ai.base,'')
  assert(!reader.snapshot().locked)
  store.configure({...store.state.ai,model:'new-model'})
  reader.sync()
  assert(!reader.snapshot().screen.enabled)
  assert.equal(reader.snapshot().screen.excluded.length,1)
})

test('full-screen Chrome toolbar surfaces do not replace or cover the page window',()=>{
  const {mainWindow}=require('../electron/screen.cjs')
  const chrome='com.google.Chrome'
  const win=(window,y,height,title='')=>({id:chrome,front:true,layer:0,x:0,width:1920,window,y,height,title})
  const windows=[win(63,0,41),win(62,41,47),win(4911,0,124),win(61,88,992,'MDN'),win(60,0,1080,'Other')]
  const scene={id:chrome,windows,display:{bounds:{x:0,y:0,width:1920,height:1080}}}
  scene.window=mainWindow(scene).window
  assert.equal(scene.window,61)
  assert.equal(decision(scene,new Set()),'')
  assert(protectedRects(scene,new Set()).every(r=>r.y+r.height<=124))
  windows[3].title='Incognito'
  assert.equal(decision(scene,new Set()),'protected')
  assert.equal(mainWindow({...scene,windows:windows.slice(0,3)}),undefined)
})
test('Suzu is hidden even on fallback capture, black or almost entirely masked frames are rejected',()=>{
  const {fingerprint}=require('../electron/screen.cjs')
  const own={...bg,id:'local.suzu.desktop',window:77,layer:3}
  const scene={...editor,windows:[own]}
  assert.deepEqual(protectedRects(scene,new Set(),true),[])
  assert.deepEqual(protectedRects(scene,new Set(),false),[bg])
  const bytes=Buffer.alloc(76*50*4,52)
  const frame={resize:()=>({toBitmap:()=>bytes})}
  assert.equal(fingerprint(frame),null)
  bytes.fill(235,76*4*4,76*4*5)
  assert.equal(fingerprint(frame),null)
  bytes.fill(245,76*4*5,76*4*31)
  assert(fingerprint(frame))
})

test('a lost recording grant opens settings only once and browser captures must match the foreground family',async t=>{
  let scene={reason:'permission'},requests=0,images=0
  const vision={context:async()=>scene,capture:async()=>{images++;return sample}}
  const observer=createObserver({vision,get:()=>({enabled:true,reason:'',excluded:new Set()}),
    permission:()=>requests++,seen(){},changed(){},cancel(){},receive(){}})
  t.after(()=>observer.close())
  observer.sync()
  await observer.tick();await observer.tick()
  observer.sync(true);await observer.tick()
  assert.equal(requests,1)
  scene={...editor,browser:true,id:'com.google.chrome'}
  await observer.tick()
  assert.equal(await observer.forBrowser(false,'edge'),undefined)
  assert(await observer.forBrowser(false,'chrome'))
  scene={...editor,browser:true,id:'msedge.exe'}
  assert.equal(await observer.forBrowser(false,'chrome'),undefined)
  assert(await observer.forBrowser(false,'edge'))
  assert.equal(images,2)
  scene={reason:'permission'}
  await observer.tick()
  assert.equal(requests,2)
})

test('one click takes a fresh non-browser shot, even in quiet mode, joins duplicate clicks and never opens chat',async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-click-test-'))
  const store=openStore(':memory:',ui),events=[]
  store.configure({...store.state.ai,preset:'custom',base:'http://localhost:9090',model:'vision',vision:true})
  let shots=0,phase='',calls=0,finish
  const chat={busy:()=>false,hasKey:()=>false,ambient:async(excerpt,signal,scene,progress)=>{
    assert(scene.invited)
    assert.equal(scene.focus,'screen')
    assert.equal(scene.app,editor.name)
    assert.equal(scene.jpeg.toString(),'shot-'+shots)
    calls++;progress('connecting')
    return new Promise(resolve=>{finish=resolve})
  }}
  const vision={available:()=>true,sleep(){},context:async excluded=>excluded.has(editor.id)?{reason:'excludedApp'}:
    phase?{reason:phase}:editor,capture:async()=>({...sample,captured:Date.now(),jpeg:Buffer.from('shot-'+(++shots))})}
  const reader=createReader({data,store,chat,vision,chanceRandom:()=>1,available:()=>true,
    bridgeFactory:()=>({live:()=>false,close(){}}),notify:(...args)=>events.push(args)})
  t.after(()=>{reader.close();store.close();fs.rmSync(data,{recursive:true,force:true})})
  await reader.start()
  await reader.configure({key:'screen',value:true})
  assert.equal(store.state.desktop.quiet,true)
  for(let i=1;i<=2;i++){
    await Promise.all([reader.invite(),reader.invite()])
    assert(reader.snapshot().invited)
    assert.equal(calls,i)
    finish({text:'这一块画得像片饼干。'})
    await delay(5)
    assert.equal(reader.snapshot().invited,false)
    assert.equal(reader.snapshot().pulse.stats.spoken,i)
    assert.equal(events.filter(([name])=>name==='companion').length,i)
    assert(!events.some(([name])=>['reply','browserQuestion','browserAnswer'].includes(name)))
    assert.equal(store.history('rana').length,0)
    if(i===1){store.update('desktop',{quiet:false});reader.sync()}
  }
  await reader.invite()
  phase='protected'
  finish({text:'gone'})
  await delay(10)
  assert.equal(reader.snapshot().pulse.stats.stale,1)
  assert.equal(events.filter(([name])=>name==='companion').length,2)
  phase=''
  await reader.invite()
  finish({kind:'aside',text:'奶奶的琴，还是它好。',ja:'おばあちゃんのギター、やっぱりこれ。',emotion:'shy',gesture:'idle'})
  await delay(10)
  assert.equal(reader.snapshot().pulse.phase,'aside')
  assert.equal(reader.snapshot().pulse.stats.spoken,3)
  assert.equal(events.filter(([name])=>name==='companion').at(-1)[1].text,'奶奶的琴，还是它好。')
  assert.equal(store.history('rana').length,0)
  for(phase of ['protected','typing','away','asleep','self']){
    await reader.invite()
    assert.equal(reader.snapshot().invited,false)
    assert(events.some(([name,reason])=>name==='readerError' && reason===require('../resources/reader.json').screenState[phase]))
  }
  phase=''
  await reader.configure({key:'excludeApp',value:{id:editor.id,name:editor.name,exclude:true}})
  await reader.invite()
  phase=''
  const copy=require('../resources/reader.json')
  vision.context=async(excluded,playing,relaxed,invited)=>{
    assert.equal(invited,true)
    return {...editor,id:'a.different.app'}
  }
  vision.capture=async()=>({reason:'self'})
  await reader.invite()
  assert.equal(events.filter(([name])=>name==='readerError').at(-1)[1],copy.lookChanged)
  assert.equal(shots,4)
  assert.equal(calls,4)
})

test('an invite during desktop capture waits for a fresh frame and drops the automatic one',async t=>{
  let time=9000000,calls=0,complete,priority=false
  const automatic=[]
  const vision={context:async()=>editor,capture:async()=>{
    calls++
    if(calls===1)await new Promise(resolve=>complete=resolve)
    return {...sample,captured:time,jpeg:Buffer.from('frame'+calls)}
  }}
  const observer=createObserver({vision,now:()=>time,random:()=>0,
    get:token=>({enabled:true,excluded:new Set(),reason:priority && !token?'busy':''}),
    changed(){},seen(){},cancel(){},receive:s=>automatic.push(s)})
  t.after(observer.close)
  observer.sync()
  await observer.tick()
  time+=14000
  const regular=observer.tick()
  await delay(1)
  priority=true
  const manual=observer.forDesktop(editor,'ticket')
  assert.equal(calls,1)
  complete()
  await regular
  assert.equal((await manual).jpeg.toString(),'frame2')
  assert.equal(automatic.length,0)
  assert.equal(calls,2)
})

test('unrelated Electron apps are distinct from Suzu, including masks and app exclusions',()=>{
  const id='com.github.Electron',denied=new Set([id.toLowerCase()])
  const external={...bg,id,front:true,own:false,layer:0,window:54}
  const app={id,own:false,windows:[external],display:{bounds:bg}}
  assert.equal(decision(app,new Set()),'')
  assert.equal(decision(app,denied),'excludedApp')
  assert.equal(decision({...app,own:true},new Set()),'self')
  assert.equal(decision({...app,id:''},new Set()),'noFocus')
  assert.deepEqual(protectedRects(app,new Set()),[])
  assert.deepEqual(protectedRects(app,denied,true),[bg])
  assert.deepEqual(protectedRects({...app,windows:[{...external,own:true}]},new Set()),[bg])
})

test('manual focus recovery requires a windowless Suzu and the same eligible foreground window',async()=>{
  const {focusForInvite,visibleFocus}=require('../electron/screen.cjs')
  const page={...bg,id:'com.google.Chrome',window:12,layer:0,front:false,own:false}
  const pet={...bg,id:'local.suzu.desktop',window:10,layer:3,front:true,own:true}
  const active={id:pet.id,own:true,visible:{window:12,title:'demo',pid:75},windows:[pet,page],keyIdle:5}
  const chrome={id:page.id,own:false,windows:[{...page,front:true}]}
  let calls=0
  const restore=(input,excluded=new Set(),next=chrome)=>focusForInvite(input,excluded,false,pid=>{
    assert.equal(pid,75);calls++;return true
  },async()=>next)
  assert.equal(visibleFocus(active,new Set()),active,'no passive activation')
  const panel={...active,windows:[{...pet,layer:0},page]}
  assert.equal(await restore(panel),panel)
  assert.equal(await restore(chrome),chrome)
  assert.equal((await restore({...active,visible:null})).reason,'noFocus')
  assert.equal((await restore({...active,secure:true})).reason,'protected')
  assert.equal((await restore({...active,keyIdle:0.2})).reason,'typing')
  assert.equal((await restore({...active,visible:{...active.visible,title:'Incognito'}})).reason,'protected')
  assert.equal((await restore(active,new Set(['com.google.chrome']))).reason,'excludedApp')
  assert.equal(calls,0)
  assert.equal(await restore(active),chrome)
  assert.equal((await restore(active,new Set(),{...chrome,windows:[{...page,window:23,front:true}]})).reason,'changed')
  assert.equal(calls,2)
})

test('a windowless macOS browser defers to the visible document with both sets of exclusions intact',()=>{
  const {visibleFocus,mainWindow,browsers,hostOf}=require('../electron/screen.cjs')
  const preview={id:'com.apple.Preview',name:'Preview',front:false,window:130,layer:0,width:750,height:570}
  const chrome={id:'com.google.Chrome',name:'Chrome',visible:{window:130,title:'drawing.png'},windows:[preview],keyIdle:4}
  const app=visibleFocus(chrome,new Set())
  assert.equal(hostOf(app),'com.apple.preview')
  assert.equal(mainWindow(app).title,'drawing.png')
  assert.equal(decision(app,new Set()),'')
  assert.equal(decision(visibleFocus(chrome,new Set(['com.apple.preview'])),new Set(['com.apple.preview'])),'excludedApp')
  assert.equal(visibleFocus(chrome,new Set(['com.google.chrome'])),chrome)
  assert.equal(decision(visibleFocus({...chrome,visible:{window:130,title:'Password Manager'}},new Set()),new Set()),'protected')
  const locked={...chrome,id:'com.apple.SecurityAgent'}
  assert.equal(visibleFocus(locked,new Set()),locked)
  const finder={...chrome,id:'com.apple.finder',windows:[{...preview,id:chrome.id,name:'Chrome'}]}
  assert(browsers.test(hostOf(visibleFocus(finder,new Set()))))
  const valid={...chrome,windows:[{...preview,window:7,id:chrome.id,front:true},preview]}
  assert.equal(visibleFocus(valid,new Set()),valid)
  assert.equal(visibleFocus({...chrome,visible:{window:41}},new Set()).id,chrome.id)
})

test('relaxed desktop capture allows tutorials and short pauses without admitting secure input, keychains or blocked apps',()=>{
  const denied=new Set(['ignored.app'])
  const view=title=>({...editor,windows:[{front:true,layer:0,title}]})
  const page=view('How to sign in with an account · Developer guide')
  assert.equal(decision(page,denied),'protected')
  assert.equal(decision(page,denied,true),'')
  assert.equal(decision({...page,keyIdle:1},denied,true),'')
  assert.equal(decision({...page,keyIdle:.3},denied,true),'typing')
  for(const current of [view('Incognito'),view('API keys - Site'),view('账户 - 登录验证'),view('.env.production'),
      {...page,id:'com.apple.keychainaccess'},{...page,secure:true}]){
    assert.equal(decision(current,denied,true),'protected')
  }
  assert.equal(decision({...page,id:'ignored.app'},denied,true),'excludedApp')
})
