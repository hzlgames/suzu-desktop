'use strict'
// Playwright drives this project's Electron process only. All data and LLM requests are disposable.
const {_electron}=require('playwright')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {fixture}=require('../tests/http-fixture.cjs')
const t=require('../resources/ui.json')
const ark=require('../resources/doubao.json')
const labels=require('../resources/float.json')
const controls=require('../resources/controls.json')
const persona=require('../resources/personas/rana.json')
const jp=require('../resources/personas/rana.ja.json')
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-test-')))
const evidence=path.resolve('.work/smoke')
const packaged=process.env.SUZU_BINARY
const problems=[]
const check=name=>console.log('  ✓',name)
const byPage=name=>'[data-page="'+name+'"]'
const getState=p=>p.evaluate(async()=>(await window.suzu.call('state')).data)
const sendSignal=(p,key,payload)=>p.evaluate(([key,payload])=>window.suzu.signal(key,payload),[key,payload])
const save=(p,action,body)=>p.evaluate(async request=>{
  const packet=await window.suzu.call('save',request)
  if(!packet.ok)throw Error(packet.error)
  return packet.data
},{action,body})
const readWindow=async (app,kind)=>app.evaluate(({BrowserWindow},kind)=>{
  const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view='+kind))
  return win && {bounds:win.getBounds(),visible:win.isVisible(),front:win.isAlwaysOnTop(),ignore:win.__ignore,focusable:win.isFocusable()}
},kind)
async function eventually(task,label,timeout=8000){
  const deadline=Date.now()+timeout
  while(Date.now()<deadline){
    const value=await task()
    if(value)return value
    await delay(60)
  }
  throw Error('Timed out: '+label)
}
async function launch(){
  const settings={timeout:30000,args:packaged?['--user-data-dir='+path.join(root,'profile')]:[path.resolve('.')],
    env:{...process.env,SUZU_TEST_ROOT:root}}
  if(packaged)settings.executablePath=path.resolve(packaged)
  const app=await _electron.launch(settings)
  app.on('window',w=>{
    w.setDefaultTimeout(8000)
    w.on('pageerror',e=>problems.push(e.message))
    w.on('response',r=>{if(r.status()>=400)problems.push(r.status()+' '+r.url().slice(-120))})
    w.on('console',m=>{if(m.type()==='error')problems.push(m.text().slice(0,250))})
    w.on('dialog',d=>d.accept())
  })
  try{
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),path.join(root,'profile'))
    await app.firstWindow({timeout:18000})
    const waitFor=which=>eventually(()=>app.windows().find(p=>p.url().endsWith('view='+which)),'window '+which)
    const pet=await waitFor('pet')
    await pet.waitForSelector('.live-pet canvas,.mini')
    if(packaged){
      assert.equal(await app.evaluate(({app})=>app.isPackaged),true)
      const state=await getState(pet)
      if(state.characters[0].active!=='text')assert.equal(app.windows().length,1)
      if(state.desktop.portrait && state.characters[0].active!=='text')await verifyEdge(app,pet)
      if(state.characters[0].active!=='text')await sendSignal(pet,'open')
    }
    const panel=await waitFor('panel')
    await panel.waitForSelector('.rail')
    return {app,pet,panel}
  }catch(err){await app.close();throw err}
}
async function setupPointer(app){
  await app.evaluate(({screen,BrowserWindow})=>{
    const pet=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=pet'))
    const set=pet.setIgnoreMouseEvents.bind(pet)
    pet.setIgnoreMouseEvents=(value,...args)=>{pet.__ignore=value;return set(value,...args)}
    global.suzuCursor={x:pet.getBounds().x-1,y:pet.getBounds().y-1}
    screen.getCursorScreenPoint=()=>global.suzuCursor
  })
}
async function moveTo(app,x,y,ignore){
  await app.evaluate(({BrowserWindow},p)=>{
    const b=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=pet')).getBounds()
    global.suzuCursor={x:b.x+p.x,y:b.y+p.y}
  },{x:Math.round(x),y:Math.round(y)})
  if(ignore!==undefined)await eventually(async()=>(await readWindow(app,'pet')).ignore===ignore,'setIgnoreMouseEvents('+ignore+')')
  else await delay(120)
}
async function verifyEdge(app,pet){
  let observed
  await eventually(async()=>{
    const {bounds:b}=await readWindow(app,'pet')
    const border=await app.evaluate(({screen})=>{
      const {workArea,bounds}=screen.getPrimaryDisplay()
      const box=process.platform==='darwin'?bounds:workArea
      return box.y+box.height
    })
    observed={bounds:b,border}
    return b.y+b.height===border
  },'portrait anchored at the display edge').catch(err=>{
    throw Error(err.message+' '+JSON.stringify(observed))
  })
  const {bounds:b}=await readWindow(app,'pet')
  const display=await app.evaluate(({screen})=>{const {workArea,bounds}=screen.getPrimaryDisplay();return {workArea,bounds}})
  const bottom=process.platform==='darwin'?display.bounds:display.workArea
  assert.equal(b.y+b.height,bottom.y+bottom.height)
  const buttons=await pet.locator('.pet-tools').boundingBox()
  const {toolbarInset}=await getState(pet)
  const workEnd=display.workArea.y+display.workArea.height
  const details=JSON.stringify({b,buttons,toolbarInset,display})
  assert.ok(b.y+b.height-toolbarInset<=workEnd,'initial toolbar clearance '+details)
  assert.ok(b.y+buttons.y+buttons.height<=workEnd,'rendered toolbar clearance '+details)
}
async function hitTests({app,pet,panel}){
  await setupPointer(app)
  await pet.waitForSelector('.pet-line .jp')
  await verifyEdge(app,pet)
  const {bounds:b,front,focusable}=await readWindow(app,'pet')
  check('screen edge alignment and unobstructed shortcut buttons')
  assert.equal(front,true)
  assert.equal(focusable,false)
  assert.deepEqual(await pet.locator('.pet-tools button').evaluateAll(nodes=>nodes.map(n=>n.dataset.tool)),
    ['look','portrait','play','open','wardrobe','toggle'])
  assert.equal(await pet.locator('.pet-tools button').first().getAttribute('data-tool'),'look')
  assert.equal(await pet.locator('.pet-line .cn').textContent(),(await getState(panel)).greeting.text)
  await pet.screenshot({path:path.join(evidence,'desktop.png'),omitBackground:true,scale:'css'})
  const surface=await pet.locator('.live-pet canvas').boundingBox()
  const xc=Math.round(surface.width/2),yc=Math.round(surface.y+surface.height*.23)
  await moveTo(app,xc,yc,false)
  await moveTo(app,3,b.height-17,true)
  const eye=await pet.locator('[data-tool=look]').boundingBox()
  await moveTo(app,eye.x+eye.width/2,eye.y+eye.height/2,false)
  await pet.click('[data-tool=look]')
  await pet.waitForFunction(text=>document.querySelector('.pet-line .cn')?.textContent===text,require('../resources/reader.json').lookOff)
  const initial=await getState(panel)
  assert.equal(initial.reader.pulse.stats.calls,0)
  await save(panel,'desktop',{quiet:false})
  const before=(await getState(panel)).reader.interest.value
  const btn=await pet.locator('[data-tool=play]').boundingBox()
  await moveTo(app,btn.x+8,btn.y+7,false)
  await pet.click('[data-tool=play]')
  await eventually(async()=>(await getState(panel)).reader.interest.value>=before+8,'visible interaction increased interest')
  await save(panel,'desktop',{quiet:initial.desktop.quiet})
  check('eye provides feedback without a source, normal interaction raises interest')
  await pet.waitForFunction(lines=>!lines.includes(document.querySelector('.pet-line .cn')?.textContent),persona.lines.greeting)
  check('transparent areas forward clicks, model and toolbar accept events')
  await moveTo(app,xc,yc,false)
  await pet.mouse.click(xc,yc)
  await pet.waitForFunction(lines=>lines.includes(document.querySelector('.pet-line .cn')?.textContent),persona.lines.pat)
  const zh=await pet.locator('.pet-line .cn').last().textContent()
  const ja=await pet.locator('.pet-line .jp').last().textContent()
  assert.equal(jp.lines.pat[persona.lines.pat.indexOf(zh)],ja)
  await pet.mouse.move(xc,yc)
  await pet.mouse.down()
  await delay(100)
  await moveTo(app,xc-95,yc-47)
  await pet.mouse.up()
  await eventually(async()=>(await readWindow(app,'pet')).bounds.x===b.x-95,'drag')
  const moved=(await readWindow(app,'pet')).bounds
  await pet.mouse.wheel(0,-50)
  await eventually(async()=>(await getState(panel)).desktop.size>466,'wheel')
  const scaled=(await readWindow(app,'pet')).bounds
  assert.equal(scaled.y+scaled.height,moved.y+moved.height)
  assert.ok(Math.abs(scaled.x+scaled.width/2-moved.x-moved.width/2)<=1)
  await save(panel,'desktop',{locked:true})
  await pet.mouse.wheel(0,54)
  await delay(200)
  assert.deepEqual((await readWindow(app,'pet')).bounds,scaled)
  await save(panel,'desktop',{pass:true})
  await moveTo(app,xc,yc,true)
  await pet.waitForSelector('.pet-tools',{state:'hidden'})
  await sendSignal(panel,'recover')
  await pet.waitForSelector('.pet-tools')
  await save(panel,'desktop',{size:466})
  check('bilingual head pat, anchored drag/zoom, lock, full click-through and recovery')
  await sendSignal(panel,'close')
  await eventually(async()=>!(await readWindow(app,'panel')).visible,'panel closed')
  await moveTo(app,xc,yc,false)
  await pet.mouse.dblclick(xc,yc)
  await eventually(async()=>(await readWindow(app,'panel')).visible,'double click')
  const toggle=pet.locator('[data-tool=toggle]')
  await toggle.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))))
  const original=await toggle.boundingBox()
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'),'false')
  assert.equal(await pet.locator('.pet-tools button').count(),1)
  await eventually(async()=>Math.abs((await toggle.boundingBox()).y-original.y)<0.5,'toolbar stays within half a logical pixel')
  await toggle.click()
  for(const portrait of [false,true]){
    await pet.getByRole('button',{name:portrait?labels.halfBody:labels.fullBody}).click()
    await eventually(async()=>(await getState(panel)).desktop.portrait===portrait,'desktop framing')
    await pet.getByRole('button',{name:portrait?labels.fullBody:labels.halfBody}).waitFor()
    await pet.screenshot({path:path.join(evidence,portrait?'half.png':'full.png'),omitBackground:true,scale:'css'})
  }
  check('toolbar collapses in place and framing switches both ways')
  await panel.getByRole('button',{name:t.home.share,exact:true}).click()
  await panel.waitForSelector('[data-view=connect]')
  await pet.click('[data-tool=open]')
  await panel.waitForSelector('[data-view=chat]')
  check('hide panel, double-click, offline share routes to connection')
}
async function wardrobeTests({panel:p,pet}){
  await pet.click('[data-tool=wardrobe]')
  await p.waitForSelector('[data-view=wardrobe]')
  const s=await getState(p)
  const newLooks=s.models.filter(m=>m.version===3),oldLooks=s.models.filter(m=>m.version===2)
  const active=s.characters[0].active
  if(s.models.length>=23){
    await p.waitForFunction(n=>document.querySelectorAll('.wear img').length>=n,23,{timeout:32000})
    check('23 thumbnails from rendered rigs')
  }
  for(const [tab,looks] of [['old',oldLooks],['new',newLooks]]){
    await p.click('[data-tab='+tab+']')
    if(!looks.length)continue
    const count=await p.locator('.wear').count()
    assert.equal(count,s.characters[0].looks.filter(o=>looks.find(m=>m.id===o.modelId)).length)
    const first=p.locator('.wear').first()
    if(!count)continue
    if(await first.getAttribute('aria-pressed')==='false')await first.click()
    await p.waitForSelector('.look.current')
    await p.waitForSelector('.stage-spin',{state:'hidden'})
    await pet.waitForSelector('.live-pet canvas')
    await p.waitForTimeout(220)
    assert.equal(await pet.locator('.mini').count(),0)
  }
  await p.click('[data-tab=all]')
  await p.locator('.current .star').click()
  await p.waitForSelector('.current .star.liked')
  await p.click('[data-action=inspect]')
  await p.waitForSelector('#fit-x')
  await p.fill('#fit-x','0.02')
  await p.click('[data-tab=controls]')
  assert.ok(await p.locator('.param').count()>1)
  await p.click('[data-tab=parts]')
  const part=p.locator('[data-part]').first()
  const partId=await part.getAttribute('data-part')
  const eye=part.locator('[data-action=toggle-part]')
  const initial=await eye.getAttribute('aria-pressed')
  await eye.click()
  assert.notEqual(await eye.getAttribute('aria-pressed'),initial)
  await p.click('[data-action=reset-parts]')
  await part.locator('[data-action=edit-part]').click()
  await p.fill('#part-opacity','0.65')
  await p.click('[data-action=rename-part]')
  await p.fill('[aria-label="部件别名"]','QA layer')
  await p.press('[aria-label="部件别名"]','Enter')
  await p.click('[data-action=back-parts]')
  await p.fill('[aria-label="搜索部件"]','QA layer')
  assert.equal(await p.locator('[data-part]').count(),1)
  await p.click('[data-tab=motions]')
  await p.locator('button.catalog').first().click()
  await p.click('[data-tab=expressions]')
  await p.locator('button.catalog').first().click()
  await p.click('[data-tab=map]')
  await p.locator('.mapping select').first().selectOption({index:1})
  await p.locator('.mapping .icon').first().click()
  await p.click('[data-tab=dye]')
  await p.click('[data-region=main]')
  await p.click('[data-dye="#79B59E"]')
  await p.click('[data-action=compare]')
  assert.equal(await p.getAttribute('[data-action=compare]','aria-pressed'),'true')
  await p.click('[data-action=reset-region]')
  assert.ok(await p.isDisabled('[data-action=compare]'))
  await p.click('[data-dye="#79B59E"]')
  await p.locator('[data-view=inspector] .bar .btn').nth(1).click()
  await p.fill('.dialog input','Suzu QA')
  await p.click('.dialog .primary')
  await p.waitForSelector('.look.current')
  const role=(await getState(p)).characters[0]
  const added=role.looks.find(o=>o.id===role.active)
  assert.ok(added.look.expression && added.look.motionMap.idle)
  assert.equal(added.name,'Suzu QA')
  assert.equal(added.look.x,0.02)
  assert.equal(added.look.parts[partId],0.65)
  assert.equal(added.look.partNames[partId],'QA layer')
  assert.deepEqual(added.look.dyes,{main:'#79B59E'})
  await save(p,'look.select',{id:active})
  await p.waitForSelector('.stage-spin',{state:'hidden'})
  check('wardrobe generation filters, favorite, wear, parameter editor, dye preview and custom mapped outfit')
  await p.click('.brand')
  await p.click('.dialog-foot .primary')
  await p.fill('.dialog input','QA')
  await p.click('.dialog-foot .primary')
  await p.waitForSelector('#prompt')
  await pet.waitForSelector('.mini')
  await p.fill('#prompt','QA prompt')
  await p.click('[data-view=persona] .box .btn.primary')
  await eventually(async()=>(await getState(p)).characters.at(-1).prompt==='QA prompt','persona save')
  await p.click(byPage('library'))
  await p.fill('.catalog input','adv_live2d_rana_003_live_01')
  await p.locator('.entry .info').first().click()
  await p.locator('.dialog').getByRole('button',{name:'添加到角色',exact:true}).click()
  await p.locator('.assignment select').selectOption((await getState(p)).current)
  await p.locator('.dialog-foot .primary').click()
  await p.waitForSelector('[data-view=wardrobe]')
  await pet.waitForSelector('.live-pet canvas')
  await p.click('.brand')
  await p.locator('.profile-choice').first().click()
  await eventually(async()=>(await getState(p)).current==='rana','role switch')
  await p.click(byPage('home'))
  await p.waitForSelector('[data-view=chat]')
  check('create profile, edit prompt, bind its model and restore the original on the same rig')
}
async function libraryFolders({app,panel,pet}){
  await panel.click(byPage('library'))
  const {modelFolder,models,characters}=await getState(panel)
  assert.equal(modelFolder,path.join(root,'profile','models'))
  assert.equal((await getState(pet)).modelFolder,'')
  assert.equal(await pet.evaluate(async()=>(await window.suzu.call('library.open')).ok),false)
  await app.evaluate(({shell})=>{
    global.savedOpenPath=shell.openPath
    global.openedFolders=[]
    shell.openPath=async folder=>{global.openedFolders.push(folder);return ''}
  })
  try{
    const button=panel.getByRole('button',{name:t.library.open,exact:true})
    assert.equal(await button.getAttribute('title'),modelFolder)
    await button.click()
    await eventually(()=>app.evaluate((_,dir)=>global.openedFolders.at(-1)===dir,modelFolder),'model folder')
    assert.deepEqual(await app.evaluate(()=>global.openedFolders),[modelFolder])
    if(models.length && characters[0].looks.length>1){
      await panel.locator('.entry .info').first().click()
      await panel.getByRole('button',{name:'打开这个模型的文件夹',exact:true}).click()
      const dir=await eventually(()=>app.evaluate(()=>global.openedFolders[1]),'friendly model path')
      assert.equal(path.dirname(dir),path.join(modelFolder,characters[0].name))
      assert(!/^[a-f0-9]{64}$/.test(path.basename(dir)))
      await panel.locator('.dialog-head .icon').click()
    }
  }finally{
    await app.evaluate(({shell})=>{shell.openPath=global.savedOpenPath;delete global.savedOpenPath;delete global.openedFolders})
    await panel.click(byPage('home'))
  }
  check('one model folder, per-character names and per-model reveal')
}
async function chatTests({panel:p,pet},api,live){
  const compose=p.locator('.input-frame textarea')
  const owner=(await getState(p)).current
  await compose.fill(owner==='rana'?'吉他':'你好')
  await compose.press('Enter')
  await p.waitForSelector('.turn:not(.me) [data-id]')
  const answer=await p.locator('.turn:not(.me) [data-id]').last().textContent()
  if(owner==='rana')assert.ok(persona.lines.guitar.some(s=>answer.includes(s)))
  else assert.ok(answer.includes('我在听'))
  await p.locator('.turn:not(.me)').last().hover()
  await p.locator('.turn:not(.me) .actions button').last().click()
  await p.fill('.dialog textarea','QA note')
  await p.click('.dialog .primary')
  await eventually(async()=>(await getState(p)).characters[0].notes[0]?.text==='QA note','save memory')
  await p.click(byPage('connect'))
  assert.equal(await p.locator('[data-provider=offline]').getAttribute('aria-pressed'),'true')
  assert.equal(await p.locator('.offline-settings button').count(),0)
  for(const id of ['openai','dashscope','ollama','custom','deepseek','doubao']){
    await p.click('[data-provider='+id+']')
    assert.equal(await p.inputValue('[data-ai=model]'),'')
    assert(await p.getByRole('button',{name:t.connect.test,exact:true}).isDisabled())
    assert.equal(await p.inputValue('[data-ai=output]'),'auto')
  }
  assert.equal(await p.locator('[data-provider=doubao]').getAttribute('aria-pressed'),'true')
  assert.equal(await p.inputValue('input[type=url]'),ark.base)
  assert.equal(await p.isEditable('input[type=url]'),false)
  assert.equal(await p.inputValue('[data-ai=model]'),'')
  assert.equal(await p.inputValue('[data-ai=thinking]'),'off')
  assert.deepEqual(await p.locator('[data-ai=thinking] option').evaluateAll(options=>options.map(o=>o.value)),['auto','off','low','medium','high'])
  assert.equal(await p.locator('#key').getAttribute('type'),'password')
  await p.fill('#key','disposable-test')
  await p.click('[data-provider=deepseek]')
  assert.equal(await p.inputValue('#key'),'')
  assert.equal(await p.isEditable('input[type=url]'),true)
  assert.equal(api.requests.length,0)
  check('Neutral provider selection, empty model IDs, locked Ark URL, no credential carry-over')
  assert.equal(await p.inputValue('[data-ai=thinking]'),'low')
  assert.equal(await p.inputValue('[data-ai=model]'),'')
  await p.selectOption('[data-ai=thinking]','off')
  await p.click('[data-provider=custom]')
  await p.fill('input[type=url]',api.base)
  await p.selectOption('[data-ai=protocol]','deepseek')
  assert.equal(await p.inputValue('[data-ai=thinking]'),'low')
  await p.fill('#headers','X-Client: test')
  await p.click('[data-provider=deepseek]')
  assert.equal(await p.inputValue('[data-ai=thinking]'),'off')
  await p.click('[data-provider=custom]')
  assert.equal(await p.inputValue('#headers'),'')
  await p.fill('#headers','X-Client: test')
  await p.selectOption('[data-ai=thinking]','high')
  await p.fill('input[type=url]',api.base)
  await p.fill('[data-ai=model]','fixture')
  await p.getByRole('button',{name:t.connect.test,exact:true}).click()
  await p.getByRole('button',{name:t.connect.passed,exact:true}).waitFor()
  assert.equal(api.requests[0].body.messages.length,1)
  assert.equal(api.requests[0].headers['x-client'],'test')
  assert.equal(api.requests[0].body.reasoning_effort,'high')
  await p.click('[data-view=connect] .view-header .primary',{timeout:45000})
  await eventually(async()=>(await getState(p)).ai.base===api.base,'connection save')
  await p.click(byPage('home'))
  await p.getByRole('button',{name:controls.read,exact:true}).click()
  await p.fill('.dialog textarea','private excerpt for QA')
  await p.getByRole('button',{name:labels.add,exact:true}).click()
  await compose.fill('QA question')
  await compose.press('Enter')
  await p.waitForFunction(q=>[...document.querySelectorAll('.turn:not(.me) [data-id]')].length===2 &&
     document.querySelector('.turn:last-child .ja')?.textContent===q,api.response.ja)
  assert.equal(api.requests.at(-1).headers['x-client'],'test')
  assert.equal(api.requests.at(-1).body.reasoning_effort,'high')
  check('DeepSeek low default, switching protocols, saved custom headers and effort')
  assert.ok(api.requests.at(-1).text.includes('private excerpt for QA'))
  assert.ok(api.requests.at(-1).body.messages[0].content.includes('QA note'))
  assert.equal(api.requests.at(-1).body.messages.length,2)
  if(live)await pet.waitForFunction(q=>document.querySelector('.pet-line:last-of-type .jp')?.textContent===q || [...document.querySelectorAll('.pet-line .jp')].some(x=>x.textContent===q),api.response.ja)
  await compose.fill('QA next')
  await compose.press('Enter')
  await p.waitForFunction(()=>document.querySelectorAll('.turn:not(.me) [data-id]').length===3)
  assert.equal(api.requests.at(-1).text.includes('private excerpt for QA'),false)
  assert.equal(api.requests.at(-1).body.messages.length,4)
  const history=await p.evaluate(async owner=>(await window.suzu.call('chat.history',{owner})).data,owner)
  assert.equal(JSON.stringify(history).includes('private excerpt for QA'),false)
  check('offline language pair, manual memory, loopback connection test, SSE, one-turn excerpt and next-turn privacy')
}
async function cropTest({panel:p,app},api) {
  if(process.platform==='darwin' && process.env.SUZU_TEST_SCREEN_SETTINGS==='1'){
    await app.evaluate(({systemPreferences})=>{systemPreferences.getMediaAccessStatus=()=> 'denied'})
    const denied=await p.evaluate(()=>window.suzu.call('chat.windows'))
    assert.equal(denied.ok,false)
    assert.equal(denied.error,require('../resources/system.json').help.PERMISSION)
    check('denied screen capture triggers macOS Settings route and manual instructions')
  }
  // Inject an image of the isolated QA panel instead of requesting system screen access.
  const mocked=await app.evaluate(async({BrowserWindow,desktopCapturer,systemPreferences})=>{
    const panel=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=panel'))
    const sample=await panel.webContents.capturePage()
    const provide=async()=>[{id:'suzu-qa-fixture',name:'QA fixture',thumbnail:sample.resize({width:640})}]
    desktopCapturer.getSources=provide
    if(desktopCapturer.getSources!==provide)return false
    systemPreferences.getMediaAccessStatus=()=> 'granted'
    return true
  })
  assert.equal(mocked,true)
  const count=api.requests.length
  await p.getByRole('button',{name:t.home.share,exact:true}).click()
  await p.click('.sources button')
  const image=p.locator('.screen img')
  await image.waitFor()
  await image.evaluate(img=>img.decode())
  const select=async()=>{
    // Wait for the new image and dialog to finish layout before the drag.
    await p.locator('.preview-box .screen').hover()
    const bounds=await image.boundingBox()
    await p.mouse.move(bounds.x+bounds.width*.65,bounds.y+bounds.height*.82)
    await p.mouse.down()
    await p.mouse.move(bounds.x+bounds.width*.24,bounds.y+bounds.height*.31,{steps:6})
    await p.mouse.up()
    await p.waitForSelector('.selection')
    await p.click('.preview-box .primary')
    await p.waitForSelector('.preview-box .screen:not(.original)')
  }
  const width=await image.evaluate(img=>img.naturalWidth)
  await select()
  await image.evaluate(img=>img.decode())
  const cropped=await image.evaluate(img=>img.naturalWidth)
  assert.ok(cropped<width*.44 && cropped>width*.38)
  await p.click('.preview-box .dialog-foot button:nth-of-type(2)')
  await p.waitForSelector('.preview-box .original')
  await image.evaluate(img=>img.decode())
  assert.equal(await image.evaluate(img=>img.naturalWidth),width)
  await select()
  await p.click('.preview-box .primary')
  const attached=await p.locator('.shot-card img').getAttribute('src')
  assert.equal(api.requests.length,count)
  await p.click('.input-frame .send')
  await p.waitForSelector('.turn.me .attach-tag svg.lucide-scan-line')
  await eventually(()=>api.requests.length>count,'manual image send')
  assert.equal(api.requests.at(-1).body.messages.at(-1).content[1].image_url.url,attached)
  await p.waitForSelector('.shot-card',{state:'hidden'})
  check('window picker on injected QA panel, crop/restore/attach and byte-exact submission to mock')
}
async function uiTests({app,pet,panel:p},live){
  await p.click(byPage('settings'))
  await p.click('[data-sky=evening]')
  if(live){
    await p.getByRole('switch',{name:labels.toolbar,exact:true}).click()
    await pet.waitForSelector('.pet-tools',{state:'hidden'})
    await p.getByRole('switch',{name:labels.toolbar,exact:true}).click()
    await pet.waitForSelector('.pet-tools')
  }
  await p.click('.rail-toggle')
  await eventually(async()=>!(await readWindow(app,'pet')).visible,'hide')
  await p.click('.rail-toggle')
  await eventually(async()=>(await readWindow(app,'pet')).visible,'restore')
  await p.click(byPage('home'))
  await p.waitForSelector('.night')
  await p.waitForTimeout(500)
  await p.screenshot({path:path.join(evidence,'evening.png'),scale:'css'})
  await app.evaluate(({BrowserWindow})=>{
    BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=panel')).setSize(866,576)
  })
  for(const id of ['home','settings','library','wardrobe','persona','reader','theme','voice','connect']){
    await p.click(byPage(id))
    if(id==='connect')await p.click('[data-provider=doubao]')
    await p.waitForTimeout(180)
    const clipped=await p.evaluate(()=>[...document.querySelectorAll('.view-header,.content,.segment,.composer,.input-frame')].filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+3).map(el=>[el.className,el.clientWidth,el.scrollWidth]))
    if(clipped.length)console.warn('  layout',id,clipped)
    if(process.env.SUZU_SHOTS)await p.screenshot({path:path.join(evidence,'small-'+id+'.png'),scale:'css'})
    if(id==='connect')await p.click('[data-provider=custom]')
  }
  check('toggle tray companion, night scene, all nine views at minimum size')
}
async function main(){
  fs.mkdirSync(evidence,{recursive:true})
  const api=await fixture()
  let instance
  try {
    instance=await launch()
    const {panel,pet}=instance
    const initial=await getState(panel)
    const live=initial.characters[0].active!=='text'
    check('isolated profile, '+initial.models.length+' models'+(packaged?', packaged binary':''))
    assert.equal((await getState(pet)).ai,null)
    assert.ok(!(await getState(pet)).characters[0].prompt)
    assert.equal(await pet.evaluate(async()=>(await window.suzu.call('chat.windows')).ok),false)
    assert.equal(await panel.evaluate(()=>typeof window.require),'undefined')
    if(live)await hitTests(instance)
    if(live && initial.models.length>=23)await wardrobeTests(instance)
    await libraryFolders(instance)
    await chatTests(instance,api,live)
    if(live)await cropTest(instance,api)
    await uiTests(instance,live)
    assert.deepEqual(problems,[])
    console.log('  ✓ no uncaught exceptions or failed resources')
  } catch(err){
    for(const w of instance?.app.windows()||[])await w.screenshot({path:path.join(evidence,'failed-'+w.url().split('view=')[1]+'.png'),scale:'css',omitBackground:true,timeout:2500}).catch(()=>{})
    if(problems.length)console.error(problems.slice(0,6))
    throw err
  } finally{
    if(instance)await instance.app.close().catch(()=>{})
    api.close()
    fs.rmSync(root,{force:true,recursive:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
