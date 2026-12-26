'use strict'
// Synthetic pages, isolated browser and Electron profiles, and a loopback LLM.
// The shipped manifest is checked in a real browser before using a test copy
// with permissions for two intercepted fixtures (headless has no approval UI).
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const root=path.resolve(__dirname,'..')
const cached=path.join(root,'.work/reader/browsers')
if(fs.existsSync(cached))process.env.PLAYWRIGHT_BROWSERS_PATH??=cached
const {chromium,_electron}=require('playwright')
const {fixture}=require('../tests/http-fixture.cjs')
const {register}=require('../electron/bridge.cjs')
const spec=require('../resources/bridge.json')
const w=require('../resources/reader.json')
const {topics}=require('../resources/personas/browse.json')
const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-web-test-')))
const output=path.join(root,'.work/reader/evidence')
const profile=path.join(dir,'profile')
const packaged=process.env.SUZU_BINARY
const browserProfile=path.join(dir,'browser')
const extension=path.join(profile,'Browser','Suzu-Browser')
const videoURL='https://www.bilibili.com/video/BVfixture/?p=2&tracking=NOT_SHARED'
const readURL='https://reading.example/article'
const video='<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>MyGO!!!!!</title></head><body>'+
  '<h1 class="video-title">MyGO!!!!! · 吉他练习</h1><div class="up-info-container"><a class="up-name">Studio</a></div>'+
  '<div class="video-pod__item active"><div class="title-txt">P2 · Guitar</div></div>'+
  '<div id="v_desc"><span class="desc-info-text">抹茶 · 练琴 · 拨片</span></div>'+
  '<span class="bpx-player-ctrl-time-current">01:16</span><span class="bpx-player-ctrl-time-duration">03:48</span>'+
  '<div class="bili-subtitle-x-subtitle-panel-major-group">SUBTITLE_SAMPLE</div>'+
  '<div class="bili-danmaku-x-wrap">DANMAKU_PRIVATE</div><bili-comments></bili-comments>'+
  '<form><input value="FORM_PRIVATE"/><textarea>SECRET_DRAFT</textarea></form>'+
  '<div contenteditable>EDITOR_PRIVATE</div><div hidden>HIDDEN_PRIVATE</div>'+
  '<div class="reply-item" style="margin-top:2000px"><span class="reply-content">NOT_VISIBLE</span></div>'+
  '<script>let host=document.querySelector("bili-comments");for(const tag of ["bili-comment-thread-renderer","bili-comment-renderer","bili-rich-text"]){const shadow=host.attachShadow({mode:"open"});shadow.innerHTML="<em>NAME_PRIVATE</em><"+tag+"></"+tag+">";host=shadow.lastElementChild}host.attachShadow({mode:"open"}).innerHTML="<p id=contents>COMMENT_SAMPLE</p>"</script></body></html>'
const pageText='<!doctype html><html><head><meta charset="utf-8"><title>Reading</title></head><body><nav>NAV_PRIVATE</nav>'+
  '<article><h1>Reading</h1><p id="passage">ONLY_SELECTION</p><p>VISIBLE_TEXT</p><div hidden>HIDDEN_PRIVATE</div>'+
  '<form>FORM_PRIVATE<input value="INPUT_PRIVATE"></form><div contenteditable>EDITOR_PRIVATE</div>'+
  '<style>.no-display{display:none}</style><p class="no-display">CSS_PRIVATE</p>'+
  '<div style="height:1200px"></div><p>ARTICLE_TAIL '+('Some text in the body of the article. '.repeat(60))+'</p></article>'+
  '<footer>FOOTER_PRIVATE</footer></body></html>'
const log=s=>console.log('  ✓ '+s)
async function until(fn,label,timeout=9000){
  const end=Date.now()+timeout
  while(Date.now()<end){const result=await fn();if(result)return result;await delay(90)}
  throw new Error('Timed out: '+label)
}
const desktop=(panel,action,body)=>panel.evaluate(async({action,body})=>{
  const packet=await window.suzu.call(action,body)
  if(!packet.ok)throw Error(packet.error)
  return packet.data
},{action,body})
const problems=[]
async function start(){
  const app=await _electron.launch({args:packaged?['--user-data-dir='+profile,'--reader']:[root,'--reader'],
    ...(packaged?{executablePath:path.resolve(packaged)}:{}),env:{...process.env,SUZU_TEST_ROOT:dir},timeout:35000})
  try{
    app.on('window',p=>p.on('pageerror',e=>problems.push(String(e))))
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
    const panel=await until(()=>app.windows().find(p=>p.url().endsWith('view=panel')),'panel',26000)
    const pet=await until(()=>app.windows().find(p=>p.url().endsWith('view=pet')),'pet')
    panel.setDefaultTimeout(8000)
    await panel.waitForSelector('[data-page=reader][aria-current=page]')
    await panel.waitForSelector('[data-view=reader]')
    await pet.waitForSelector('.live-pet canvas,.mini')
    return {app,pet,panel}
  }catch(e){await app.close();throw e}
}
async function createBrowser(ext){
  const ctx=await chromium.launchPersistentContext(browserProfile,{channel:'chromium',headless:true,serviceWorkers:'allow',
    args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--no-first-run']})
  try{
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.protocol==='chrome-extension:')return route.continue()
      if(!['www.bilibili.com','reading.example'].includes(url.hostname))return route.abort()
      return route.fulfill({contentType:'text/html; charset=utf-8',body:url.hostname==='www.bilibili.com'?video:pageText})
    })
    const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:10000})
    assert.equal(worker.url(),'chrome-extension://'+spec.id+'/worker.js')
    const page=ctx.pages()[0]
    await page.goto(videoURL)
    const cdp=await ctx.newCDPSession(page)
    const call=(type,body={})=>worker.evaluate(async({type,body})=>chrome.runtime.sendNativeMessage(SuzuHost,{type,...body}),{type,body})
    return {ctx,worker,page,cdp,call}
  }catch(e){await ctx.close();throw e}
}
async function popup({cdp,worker}){
  await worker.evaluate(()=>chrome.action.openPopup())
  const target=await until(async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.url===`chrome-extension://${spec.id}/popup.html`),'extension popup')
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId:target.targetId,flatten:false})
  let id=0
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const call=++id,timer=setTimeout(()=>{cdp.off('Target.receivedMessageFromTarget',fn);reject(Error('timeout '+method))},10000)
    function fn(e){
      if(e.sessionId!==sessionId)return
      const msg=JSON.parse(e.message)
      if(msg.id===call){cdp.off('Target.receivedMessageFromTarget',fn);clearTimeout(timer);if(msg.error)return reject(Error(msg.error.message));resolve(msg.result)}
    }
    cdp.on('Target.receivedMessageFromTarget',fn)
    cdp.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id:call,method,params})}).catch(reject)
  })
  const run=async expression=>{
    const r=await send('Runtime.evaluate',{expression,userGesture:true,returnByValue:true,awaitPromise:true})
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text)
    return r.result?.value
  }
  const wait=(expression,label)=>until(()=>run(expression),label)
  const click=async selector=>run('document.querySelector('+JSON.stringify(selector)+').click()')
  const shot=async name=>{
    const clip=await run('({x:0,y:0,width:document.body.scrollWidth,height:Math.min(innerHeight,document.body.scrollHeight),scale:1})')
    const data=await send('Page.captureScreenshot',{captureBeyondViewport:false,clip})
    fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(data.data,'base64'))
  }
  await wait('document.getElementById("status")?.dataset.on==="true" && !!document.querySelector("#text").value','read and connect')
  await delay(250)
  return {click,run,wait,shot,close:async()=>{
    await cdp.send('Target.closeTarget',{targetId:target.targetId})
    await delay(230)
  }}
}
async function checkPages({worker,page}){
  const extract=mode=>worker.evaluate(async mode=>extract((await chrome.tabs.query({active:true}))[0].id,mode),mode)
  const result=await extract('smart')
  assert(result.ok,JSON.stringify(result))
  for(const part of ['MyGO','Studio','P2','拨片','01:16 / 03:48','SUBTITLE_SAMPLE','COMMENT_SAMPLE'])assert(result.excerpt.includes(part),part)
  assert(!/PRIVATE|NOT_SHARED|SECRET_DRAFT|NOT_VISIBLE/.test(result.excerpt))
  // Use native WebVTT and a blank local stream. No external media or transcript.
  await page.evaluate(async()=>{
    const video=document.createElement('video')
    video.muted=true
    document.body.prepend(video)
    const canvas=document.createElement('canvas')
    video.srcObject=canvas.captureStream(3)
    canvas.getContext('2d').fillRect(0,0,2,2)
    await video.play()
    const track=video.addTextTrack('subtitles','test','en')
    track.mode='showing'
    track.addCue(new VTTCue(0,60,'TEXTTRACK_CURRENT'))
    track.addCue(new VTTCue(90,99,'TEXTTRACK_FUTURE_PRIVATE'))
    const hidden=video.addTextTrack('captions','hidden','en')
    hidden.mode='hidden'
    hidden.addCue(new VTTCue(0,60,'DISABLED_TRACK_PRIVATE'))
    document.querySelector('h1').insertAdjacentHTML('beforeend','<span style="display:none">HIDDEN_TITLE_PRIVATE</span><button>BUTTON_PRIVATE</button>')
  })
  await page.waitForFunction(()=>document.querySelector('video').textTracks[0].activeCues.length>0)
  const withTrack=await extract('smart')
  assert(withTrack.excerpt.includes('TEXTTRACK_CURRENT') && !withTrack.excerpt.includes('PRIVATE'))
  await page.evaluate(()=>document.querySelector('video').setAttribute('data-private',''))
  assert(!(await extract('smart')).excerpt.includes('TEXTTRACK_CURRENT'))
  await page.evaluate(()=>{
    const video=document.querySelector('video')
    video.srcObject.getTracks().forEach(t=>t.stop())
    video.remove()
  })
  await page.evaluate(()=>document.querySelector('.desc-info-text').textContent='email user@example.com')
  const redacted=await extract('smart')
  assert(redacted.partial && !redacted.excerpt.includes('user@example.com') && redacted.excerpt.includes('MyGO'))
  await page.goto(readURL)
  const viewport=await extract('viewport')
  assert(viewport.excerpt?.includes('VISIBLE_TEXT'),JSON.stringify(viewport))
  assert(!/PRIVATE|ARTICLE_TAIL/.test(viewport.excerpt))
  const article=await extract('article')
  assert(article.kind==='article' && article.excerpt.includes('ARTICLE_TAIL'),JSON.stringify(article).slice(0,300))
  assert(!article.excerpt.includes('PRIVATE'))
  await page.evaluate(()=>window.getSelection().selectAllChildren(document.getElementById('passage')))
  const selection=await extract('smart')
  assert.equal(selection.kind,'selection')
  assert(selection.excerpt.endsWith('ONLY_SELECTION') && !selection.excerpt.includes('VISIBLE_TEXT'))
  await page.evaluate(()=>{
    getSelection().removeAllRanges()
    const el=document.createElement('input');el.type='password';document.body.append(el)
  })
  assert.equal((await extract('smart')).code,'sensitive')
  await page.goto('https://reading.example/checkout')
  assert.equal((await extract('smart')).code,'sensitive')
  await page.goto(videoURL)
  log('Bilibili fields, active WebVTT cues, shadow DOM comments, viewport, Defuddle article, selection, sensitive forms and URL filters')
}
async function main(){
  const api=await fixture()
  let app,browser
  fs.mkdirSync(output,{recursive:true})
  try{
    if(packaged){
      // Do not register anything in the user's Chrome or Edge on packaged runs.
      fs.mkdirSync(profile,{recursive:true})
      fs.writeFileSync(path.join(profile,'browser-preferences.json'),JSON.stringify({enabled:true,ambient:true,minutes:1}))
      register({directory:path.join(profile,'Browser'),testRoot:dir,home:dir},true)
    }
    app=await start()
    let {panel,pet}=app
    await panel.screenshot({path:path.join(output,'setup.png'),scale:'css'})
    if(!packaged)await panel.click('[data-reader=install]')
    await panel.waitForSelector('[data-reader=install]',{state:'hidden'})
    const state=await desktop(panel,'state')
    assert(state.reader.live)
    assert(state.desktop.quiet)
    await panel.getByRole('button',{name:w.unquiet,exact:true}).click()
    await panel.getByRole('button',{name:w.unquiet,exact:true}).waitFor({state:'hidden'})
    browser=await createBrowser(extension)
    assert.deepEqual(await browser.worker.evaluate(async()=>(await chrome.permissions.getAll()).origins),[])
    const ordinaryStatus=await browser.call('status')
    assert.equal(ordinaryStatus.ok,true)
    assert(!Object.hasOwn(ordinaryStatus,'colors'))
    assert.equal((await browser.worker.evaluate(async()=>extract((await chrome.tabs.query({active:true}))[0].id,'smart'))).ok,false)
    await browser.ctx.close()
    log('unmodified shipping extension has zero standing site permissions and Chrome launches the native helper')
    const testExt=path.join(dir,'test-only')
    fs.cpSync(extension,testExt,{recursive:true})
    const file=path.join(testExt,'manifest.json'),doc=JSON.parse(fs.readFileSync(file,'utf8'))
    doc.host_permissions=['https://www.bilibili.com/*','https://reading.example/*']
    fs.writeFileSync(file,JSON.stringify(doc))
    browser=await createBrowser(testExt)
    await checkPages(browser)
    const live=await popup(browser)
    const token=await live.run('document.documentElement.style.getPropertyValue("--button")')
    assert.equal(token,state.theme.vars['--button'])
    assert.equal(await live.run('document.documentElement.style.getPropertyValue("--paper")'),state.theme.vars['--paper'])
    console.log('  ✓ browser popup uses the desktop palette')
    await live.shot('extension-local')
    await live.click('[data-field="comments"]')
    assert(!(await live.run('document.querySelector("#text").value')).includes('COMMENT_SAMPLE'))
    await live.click('[data-field="comments"]')
    assert((await live.run('document.querySelector("#text").value')).includes('COMMENT_SAMPLE'))
    await live.click('#permission')
    await live.wait('document.querySelector("#total").textContent==="1"','local site opt-in')
    assert.equal(await live.run('document.querySelector("#autoComments").checked'),false)
    await live.close()
    await browser.page.bringToFront()
    await until(async()=>{
      const text=await pet.locator('.pet-line .cn,.mini small').first().textContent({timeout:300}).catch(()=>'')
      return topics[0].lines.some(l=>text?.includes(l.text))
    },'automatic local bilingual bubble',21500)
    assert.equal(api.requests.length,0)
    await pet.screenshot({path:path.join(output,'local-pet.png'),omitBackground:true,scale:'css'})
    log('per-site opt-in and real dwell produced an offline bilingual pet reaction with zero model requests')
    const ai={...state.ai,base:api.base,model:'Suzu QA',preset:'custom',vision:false}
    await desktop(panel,'ai.configure',{ai})
    await panel.getByRole('switch',{name:w.autoAi,exact:true}).click()
    await panel.click('[data-reader=confirm]')
    await until(async()=>(await desktop(panel,'state')).reader.cloud,'global consent')
    await panel.screenshot({path:path.join(output,'connected.png'),scale:'css'})
    const target={owner:state.current,modelId:state.theme.modelId}
    await panel.click('[data-page=theme]')
    await panel.click('[data-preset=night]')
    await panel.click('[data-theme-apply]')
    const committed=await until(async()=>{
      const cfg=(await desktop(panel,'state')).theme
      return cfg.value==='night' && cfg.vars
    },'apply night mode')
    await panel.click('[data-preset=sky]')
    await until(async()=>(await desktop(panel,'state')).theme.vars['--paper']!==committed['--paper'],'preview')
    let p=await popup(browser)
    assert.equal(await p.run('document.documentElement.style.getPropertyValue("--paper")'),committed['--paper'])
    assert.equal(await p.run('document.documentElement.style.getPropertyValue("--button")'),committed['--button'])
    log('popup uses committed colors while the panel is previewing another palette')
    await p.shot('extension-ai')
    // Chrome limits action popups to the viewport. Verify that lower controls
    // remain reachable when an extra consent block is expanded.
    assert(await p.run('(()=>{const end=document.querySelector("footer");end.scrollIntoView();return end.getBoundingClientRect().bottom<=innerHeight+2})()'))
    await p.click('#cloud')
    await p.wait('document.querySelector("dialog").open','site-specific AI consent')
    await p.click('#agree')
    await p.wait('document.querySelector("#cloud").checked','site grant')
    await p.close()
    await panel.click('[data-theme-reset]')
    await desktop(panel,'save',{action:'theme.apply',body:{...target,scope:'role',value:'rana'}})
    await app.app.close()
    app=await start()
    ;({panel,pet}=app)
    assert((await desktop(panel,'state')).reader.cloud)
    api.response.speak=true
    await browser.page.goto(videoURL+'&n=2')
    await browser.page.bringToFront()
    await until(()=>api.requests.length,'automatic consented response',24000)
    const auto=api.requests[0].body.messages
    assert.equal(auto.length,2)
    assert.match(auto[1].content,/SUBTITLE_SAMPLE/)
    assert(!/PRIVATE|NOT_SHARED|SECRET_DRAFT|COMMENT_SAMPLE/.test(auto[1].content))
    await until(async()=>await pet.locator('.pet-line .cn,.mini small').first().textContent({timeout:200}).catch(()=>'')===api.response.text,'AI pet bubble')
    assert.equal((await desktop(panel,'chat.history',{owner:'rana'})).length,0)
    log('double opt-in persisted through restart, automatic reply displayed with no automatic chat transcript')
    p=await popup(browser)
    await p.click('#autoComments')
    await p.wait('!document.querySelector("#autoComments").disabled && document.querySelector("#autoComments").checked','comments opt-in')
    const stored=await browser.worker.evaluate(async()=>(await chrome.storage.local.get('sites')).sites)
    assert.equal(stored['https://www.bilibili.com'].comments,true)
    assert(!JSON.stringify(stored).includes('SUBTITLE_SAMPLE'))
    await p.shot('extension-options')
    await p.close()
    // Fresh process to avoid the previous turn's cooldown. Switch away before
    // dwell and again with an outstanding request to exercise its cancellation.
    await app.app.close()
    api.control.hold=true
    app=await start()
    ;({panel,pet}=app)
    await browser.page.goto(videoURL+'&n=3')
    // Playwright keeps every tab synthetically focused by default. Restore
    // Chrome's focus lifecycle before testing the foreground-only observers.
    await browser.cdp.send('Emulation.setFocusEmulationEnabled',{enabled:false})
    const other=await browser.ctx.newPage()
    await (await browser.ctx.newCDPSession(other)).send('Emulation.setFocusEmulationEnabled',{enabled:false})
    await other.goto(readURL)
    await other.bringToFront()
    await until(()=>browser.page.evaluate(()=>!document.hasFocus()),'Chrome blurred background page')
    await delay(13000)
    assert.equal(api.requests.length,1,'no background or ungranted page')
    await browser.page.bringToFront()
    await until(()=>browser.page.evaluate(()=>!document.hidden && document.hasFocus()),'Chrome restored page focus')
    await until(()=>api.requests.length>=2,'resumed foreground on granted site',20500)
    assert.match(api.requests[1].body.messages.at(-1).content,/COMMENT_SAMPLE/)
    await other.bringToFront()
    await until(()=>api.control.aborted===1,'abort late automatic reply',5500)
    api.control.hold=false
    await other.close()
    await browser.page.bringToFront()
    log('background suppression, foreground resume, separate comment consent and in-flight cancellation on tab switch')
    p=await popup(browser)
    await p.click('#draft')
    await panel.waitForSelector('.excerpt-tag')
    assert.equal(api.requests.length,2)
    assert((await panel.locator('.excerpt-tag').innerText()).includes('MyGO'))
    await p.wait('document.querySelector("#notice").textContent===SuzuCopy.attached','draft confirmation')
    await p.click('#draft')
    await p.wait('document.querySelector("#notice").textContent===SuzuCopy.draftBusy','existing attachment retained')
    await panel.click('.excerpt-tag .icon')
    await p.run('document.querySelector("#text").value="EDITED_EXCERPT";document.querySelector("#text").dispatchEvent(new Event("input"));document.querySelector("#question").value="QUESTION"')
    assert.equal(await p.run('document.querySelector("#filters").hidden'),true)
    await p.click('#ask')
    await until(()=>api.requests.length===3,'one-shot browser question')
    await panel.waitForSelector('.turn.me .bubble[data-id]')
    const history=await desktop(panel,'chat.history',{owner:'rana'})
    assert.equal(history[0].text,'QUESTION')
    assert(!JSON.stringify(history).includes('EDITED_EXCERPT'))
    assert.deepEqual(JSON.parse(api.requests[2].body.messages.at(-1).content),{excerpt:'EDITED_EXCERPT',question:'QUESTION'})
    await panel.screenshot({path:path.join(output,'manual.png'),scale:'css'})
    await p.click('#permission')
    await p.wait('document.querySelector("#total").textContent==="0"','remove site')
    assert.deepEqual(await browser.worker.evaluate(()=>chrome.scripting.getRegisteredContentScripts()),[])
    await p.close()
    log('editable preview, draft collision protection, manual send, synchronized history, watcher removal')
    await browser.page.goto(readURL)
    await browser.page.evaluate(()=>getSelection().selectAllChildren(document.querySelector('#passage')))
    const commands=await browser.worker.evaluate(()=>chrome.commands.getAll())
    assert(commands.some(c=>c.name==='draft'))
    await browser.worker.evaluate(async()=>shortcut((await chrome.tabs.query({active:true}))[0],true))
    await panel.waitForSelector('.excerpt-tag')
    const selected=await panel.locator('.excerpt-tag').innerText()
    assert(selected.includes('ONLY_SELECTION') && !selected.includes('VISIBLE_TEXT'))
    assert.equal(api.requests.length,3)
    await panel.evaluate(()=>window.suzu.signal('close'))
    await until(()=>panel.locator('.excerpt-tag').count().then(n=>!n),'clear selection on hide')
    log('context-menu handler sends only selected text to a draft and hides it on panel close')
    if(!packaged){
      await desktop(panel,'reader.configure',{key:'disconnect'})
      const gone=await browser.worker.evaluate(async()=>native({type:'status'}))
      assert.equal(gone.ok,false)
      assert(!fs.existsSync(path.join(profile,'Browser','session')))
      log('disconnect stopped the bridge and removed test-only native registrations')
    }
    assert.deepEqual(problems,[])
    console.log('Evidence',output)
  }finally{
    await browser?.ctx.close().catch(()=>{})
    await app?.app.close().catch(()=>{})
    api.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
