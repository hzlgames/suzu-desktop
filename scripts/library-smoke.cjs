'use strict'
// A first-time user's whole round trip. Dialogs point only at a temporary
// folder. A local Cubism 3 model can be supplied to also exercise rendering.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {_electron}=require('playwright')
const ui=require('../resources/ui.json')
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-library-')))
const blank=path.join(root,'empty')
const outfit=path.join(root,'春日散步')
const bundle=path.join(root,'晴天.suzu.zip')
const binary=process.env.SUZU_BINARY
const report=path.resolve('.work/library-test',binary?'binary':'source')
const state=p=>p.evaluate(async()=>(await window.suzu.call('state')).data)
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const errors=[]
let app,p
async function until(fn,why){
  const start=Date.now()
  while(Date.now()-start<40000){
    const result=await fn()
    if(result)return result
    await delay(100)
  }
  throw Error('timeout: '+why)
}
async function fixture(){
  fs.mkdirSync(blank)
  fs.mkdirSync(report,{recursive:true})
  if(process.env.SUZU_TEST_IMPORT){
    // Node 22 on Windows can corrupt non-ASCII paths in recursive cpSync.
    await fs.promises.cp(process.env.SUZU_TEST_IMPORT,outfit,{recursive:true})
    const original=fs.readdirSync(outfit).find(f=>/^(?:.+\.)?model3\.json$/i.test(f))
    assert(original,'SUZU_TEST_IMPORT 应指向包含 .model3.json 的模型目录')
    const source=path.join(outfit,original)
    const manifest=JSON.parse(fs.readFileSync(source,'utf8'))
    delete manifest.name
    fs.unlinkSync(source)
    fs.writeFileSync(path.join(outfit,'model3.json'),JSON.stringify(manifest))
  }else{
    fs.mkdirSync(outfit)
    fs.writeFileSync(path.join(outfit,'model3.json'),JSON.stringify({Version:3,FileReferences:{Moc:'demo.moc3',Textures:['demo.png']}}))
    fs.writeFileSync(path.join(outfit,'demo.moc3'),Buffer.from('MOC3\x03\x00example'))
    fs.writeFileSync(path.join(outfit,'demo.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'))
  }
}
async function start(session,restart=false){
  const base=path.join(root,session)
  fs.mkdirSync(base,{recursive:true})
  const profile=path.join(base,'profile')
  const args=binary?['--user-data-dir='+profile]:[path.resolve('.')]
  if(!binary||restart)args.push('--library')
  // The synthetic MOC is only a format fixture. Don't feed it to an installed SDK.
  const env={...process.env,SUZU_TEST_ROOT:base,SUZU_TEST_MODELS:blank,SUZU_TEST_BLANK:process.env.SUZU_TEST_IMPORT?'':'1'}
  app=await _electron.launch({args:[...args,'--mute-audio'],env,
    ...(binary?{executablePath:path.resolve(binary)}:{})})
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
  app.on('window',w=>w.on('pageerror',e=>errors.push(e.message)))
  p=await until(()=>app.windows().find(w=>w.url().endsWith('view=panel')),'panel')
  p.setDefaultTimeout(12000)
  await p.waitForSelector('.library')
  const s=await state(p)
  if(!restart){
    assert.equal(s.models.length,0)
    assert.equal(s.characters.length,1)
    assert.equal(s.characters[0].name,'铃音')
    if(!process.env.SUZU_TEST_IMPORT)assert(!s.cores[3])
  }
  await app.evaluate(({dialog},[outfit,bundle])=>{
    dialog.showOpenDialog=async(_win,options)=>({canceled:false,filePaths:[options.properties.includes('openDirectory')?outfit:bundle]})
    dialog.showSaveDialog=async()=>({canceled:false,filePath:bundle})
  },[outfit,bundle])
  return s
}
const shot=async name=>{await delay(340);await p.screenshot({path:path.join(report,name+'.png'),scale:'css'})}
const close=async()=>{if(app)await app.close();app=p=null}
async function main(){
  await fixture()
  const s=await start('first')
  await shot('welcome')
  await button(p,ui.library.folder).click()
  await p.waitForSelector('.assignment')
  assert.equal(await p.locator('.assignment select').inputValue(),'new')
  assert.equal(await p.locator('.assignment input').inputValue(),'春日散步')
  await p.fill('.assignment input','晴天')
  await shot('assign')
  await p.click('.dialog-foot .primary')
  if(s.cores[3]){
    await p.waitForSelector('[data-view=wardrobe]')
    await p.click('[data-page=library]')
    await p.waitForSelector('.entry .sample img')
  }else{
    await p.waitForSelector('.dialog .pill')
    await shot('engine')
    await p.click('.dialog-head button')
  }
  const first=await state(p)
  assert.equal(first.characters.length,1)
  assert.equal(first.characters[0].name,'晴天')
  assert.equal(first.characters[0].looks.length,2)
  assert.equal(first.models.length,1)
  assert.equal(first.models[0].label,'春日散步')
  assert.ok(fs.existsSync(path.join(outfit,'model3.json')))
  await p.click('.entry .info')
  await p.fill('.dialog input','初春')
  await button(p,'保存名称').click()
  await until(async()=>(await state(p)).models[0].label==='初春','rename')
  await p.click('.dialog-head button')
  await until(()=>fs.existsSync(path.join(first.modelFolder,'晴天','初春')),'named directory')
  await button(p,'批量整理').click()
  await button(p,'全选').click()
  await button(p,'添加到角色').click()
  await p.fill('.assignment input','雨天')
  await p.uncheck('.dialog input[type=checkbox]')
  await p.click('.dialog-foot .primary')
  await until(async()=>(await state(p)).characters.length===2,'share')
  const after=await state(p)
  assert.equal(after.current,first.current)
  assert.equal(after.characters[1].looks[1].modelId,first.models[0].id)
  await p.click('[data-page=persona]')
  await button(p,'全部角色').click()
  await button(p,'导出 ZIP').click()
  await until(()=>fs.existsSync(bundle),'export')
  await close()
  console.log('✓ first launch, user directory, role, runtime prompt or rendering, rename, shared outfit, ZIP export')
  await start('second')
  await button(p,'导入角色包').click()
  await p.waitForSelector('.package-dialog')
  await shot('import')
  await button(p,'确认导入').click()
  await p.waitForSelector('.package-dialog',{state:'hidden'})
  await until(async()=>(await state(p)).characters.length===2,'restore')
  await close()
  const fresh=await start('second',true)
  assert.deepEqual(fresh.characters.map(c=>c.name),['晴天','雨天'])
  assert.equal(fresh.current,fresh.characters[0].id)
  assert.equal(fresh.models.length,1)
  assert.equal(fresh.models[0].label,'初春')
  for(const c of fresh.characters){
    assert.equal(c.looks.length,2)
    assert.equal(c.looks.find(o=>o.id===c.active).modelId,fresh.models[0].id)
    assert.ok(fs.existsSync(path.join(fresh.modelFolder,c.name,'初春')))
  }
  assert.deepEqual(fresh.issues,[])
  await p.click('.brand')
  await p.locator('.profile-choice').last().click()
  await until(async()=>(await state(p)).current===fresh.characters[1].id,'switch')
  await shot('shared')
  assert.deepEqual(errors,[])
  console.log('✓ new installation, ZIP preview and import, restart, one asset for two characters and distinct named folders')
}
main().catch(async e=>{
  console.error(e)
  if(p)await shot('failed').catch(()=>{})
  process.exitCode=1
}).finally(async()=>{await close();fs.rmSync(root,{recursive:true,force:true})})
