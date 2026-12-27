'use strict'
// The regular checkout can also run these checks in text-only mode. Local
// model and SDK installations enable additional rendering and switching tests.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {_electron}=require('playwright')
const presets=require('../resources/palettes.json')
const copy=require('../resources/theme.json')
const {palette}=require('../electron/themes.cjs')
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-theme-test-')))
const profile=path.join(root,'profile')
const out=path.resolve('.work/theme',process.env.SUZU_TEST_MODELS?'text-evidence':'evidence')
const binary=process.env.SUZU_BINARY
const issues=[]
const log=v=>console.log('  ✓',v)
const state=p=>p.evaluate(async()=>(await window.suzu.call('state')).data)
const theme=async p=>(await state(p)).theme
const save=async(p,action,body)=>p.evaluate(async request=>{
  const response=await window.suzu.call('save',request)
  if(!response.ok)throw Error(response.error)
  return response.data
},{action,body})
async function wait(fn,what,timeout=16000){
  const deadline=Date.now()+timeout
  while(Date.now()<deadline){
    const ok=await fn()
    if(ok)return ok
    await delay(65)
  }
  throw Error('Timed out waiting for '+what)
}
const css=(p,k)=>p.evaluate(key=>document.documentElement.style.getPropertyValue(key),'--'+k)
const colorIs=(page,primary)=>wait(async()=>await css(page,'primary')===primary,primary)
const box=(app,w,h)=>app.evaluate(({BrowserWindow},size)=>{
  BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=panel')).setSize(...size,false)
},[w,h])
async function photo(page,name,omitBackground=false){
  await page.waitForTimeout(370)
  await page.screenshot({path:path.join(out,name+'.png'),scale:'css',omitBackground})
}
const savedName='Palette A',otherName='Suzu'
async function launch(){
  const args=[...(binary?['--user-data-dir='+profile]:[path.resolve('.')]),'--theme']
  const app=await _electron.launch({args,timeout:40000,env:{...process.env,SUZU_TEST_ROOT:root},
    ...(binary?{executablePath:path.resolve(binary)}:{})})
  try{
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
    app.on('window',w=>{
      w.setDefaultTimeout(11000)
      w.on('pageerror',e=>issues.push(e.message))
      w.on('response',r=>{if(r.status()>=400)issues.push(r.status()+' '+r.url().slice(-90))})
      w.on('console',m=>{if(m.type()==='error')issues.push(m.text().slice(0,260))})
    })
    const get=what=>wait(()=>app.windows().find(w=>w.url().endsWith('view='+what)),what,35000)
    const p=await get('panel'),pet=await get('pet')
    await p.waitForSelector('[data-view=theme]')
    await pet.waitForSelector('.live-pet canvas,.mini')
    await p.waitForSelector('.theme-view .stage-layer:not(.pending) canvas,.paper-pet')
    return {app,p,pet}
  }catch(e){await app.close();throw e}
}
async function checkLayout(p){
  const clipped=await p.evaluate(()=>[...document.querySelectorAll('.rail,.theme-view,.editor,.scope,.color-field,.hex-field,.palette-grid,.view-header,.bar,.scene-head,.opacity,.swatch,.outfit,.mock-line>span')]
    .filter(el=>el.scrollWidth>el.clientWidth+3 ||
      (!el.classList.contains('saved') && el.scrollHeight>el.clientHeight+3))
    .map(el=>[el.className,el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight]))
  assert.deepEqual(clipped,[])
}
async function main(){
  fs.mkdirSync(out,{recursive:true})
  let instance
  try{
    instance=await launch()
    const {p,app,pet}=instance
    await box(app,1150,780)
    const first=await state(p),model=first.theme.modelId
    const initialTheme=first.current==='rana'?'rana':'suzu'
    const lineZh=first.greeting.text||copy.fallbackZh
    const lineJa=first.greeting.ja||copy.fallbackJa
    assert.equal(first.theme.value,initialTheme)
    assert.equal(first.theme.follow,true)
    assert.equal(first.theme.source,'role')
    assert.equal((await state(pet)).characters[0].prompt,'')
    assert.deepEqual(Object.keys(await theme(pet)),['vars'])
    const live=await pet.locator('.live-pet canvas').count()>0
    const available=first.characters.find(c=>c.id===first.current).looks.filter(look=>
      first.models.some(m=>m.id===look.modelId && first.cores[m.version]))
    if(live)await wait(async()=>(await theme(p)).sampled,'first model sample')
    await colorIs(p,presets[initialTheme].primary)
    await colorIs(pet,presets[initialTheme].primary)
    await photo(p,'rana')
    await checkLayout(p)
    await p.click('[data-theme-try]')
    if(live){
      await pet.waitForSelector('.pet-line[data-trying=true]')
      assert.equal(await pet.locator('.pet-line .cn').last().innerText(),lineZh)
      assert.equal(await pet.locator('.pet-line .jp').last().innerText(),lineJa)
    }else{
      await pet.getByText(lineZh,{exact:true}).waitFor()
      assert(await p.locator('[data-scope=model]').isDisabled())
    }
    await photo(pet,'pet',true)
    assert.deepEqual(await p.evaluate(async owner=>(await window.suzu.call('chat.history',{owner})).data,first.current),[])
    log('default role, private pet payload, bilingual preview without chat history')
    await p.click('[data-preset=night]')
    await colorIs(pet,presets.night.primary)
    assert.equal((await theme(p)).value,initialTheme)
    await photo(p,'night')
    assert.equal(await css(p,'panel-tone'),'dark')
    await p.click('[data-theme-reset]')
    await colorIs(pet,presets[initialTheme].primary)
    const field=k=>p.locator('[data-hex="'+k+'"]')
    await field('surface').fill('#ffff')
    assert.equal(await field('surface').getAttribute('aria-invalid'),'true')
    assert(await p.locator('[data-theme-apply]').isDisabled())
    await p.click('[data-theme-reset]')
    const custom=palette(presets.rose)
    custom.primary='#8B4162'
    custom.highlight='#E1B325'
    custom.opacity=85
    await p.click('[data-preset=rose]')
    await field('primary').fill(custom.primary.slice(1).toLowerCase())
    await p.locator('[data-color=highlight]').evaluate((el,value)=>{
      el.value=value
      el.dispatchEvent(new Event('input',{bubbles:true}))
    },custom.highlight)
    await p.locator('.opacity input').fill(String(custom.opacity))
    await colorIs(pet,custom.primary)
    await wait(async()=>await css(pet,'pet-opacity')==='85%','bubble opacity')
    assert.equal(await css(p,'highlight'),custom.highlight)
    assert.equal((await theme(p)).value,initialTheme)
    await p.click('[data-theme-save]')
    await p.fill('.dialog .control',savedName)
    await p.click('.dialog button[type=submit]')
    await p.waitForSelector('[data-palette]')
    assert.equal((await theme(p)).value,initialTheme)
    await p.click('[data-theme-save]')
    await p.fill('.dialog .control',savedName.toUpperCase())
    assert(await p.locator('.dialog button[type=submit]').isDisabled())
    await p.keyboard.press('Escape')
    await p.click('[data-theme-reset]')
    await p.click('[data-palette]')
    if(live)await p.click('[data-scope=model]')
    await p.click('[data-theme-apply]')
    await wait(async()=> (await theme(p)).value.primary===custom.primary,'custom applied')
    assert.deepEqual((await theme(p)).value,custom)
    p.once('dialog',d=>d.accept())
    await p.click('.saved-entry .remove')
    await p.waitForSelector('[data-palette]',{state:'hidden'})
    assert.deepEqual((await theme(p)).value,custom)
    await p.click('[data-presets]')
    log('preview, reset, HEX and picker edits, bubble alpha, save independently, duplicate and delete')
    if(live){
      assert.equal((await theme(p)).source,'model')
      const next=async(direction,oldId)=>{
        await p.click('[data-theme-'+direction+']')
        const id=await wait(async()=>{
          const cfg=await theme(p)
          return cfg.modelId!==oldId && cfg.sampled && cfg.modelId
        },'next active model and sample')
        await p.waitForSelector('.theme-view .stage-layer.pending',{state:'detached'})
        return id
      }
      if(available.length>1){
        const other=await next('next',model)
        assert.equal((await theme(p)).value,initialTheme)
        await colorIs(pet,presets[initialTheme].primary)
        assert.equal(await next('prev',other),model)
        await colorIs(pet,custom.primary)
      }
      await p.click('[data-inherit]')
      await colorIs(pet,presets[initialTheme].primary)
      assert.equal((await theme(p)).source,'role')
      await p.click('[data-preset=auto]')
      const auto=(await theme(p)).auto
      await colorIs(pet,auto.primary)
      await photo(p,'auto')
      await checkLayout(p)
      await p.click('[data-theme-apply]')
      await wait(async()=> (await theme(p)).value==='auto','automatic role theme')
      if(available.length>1){
        const other=await next('next',model)
        const otherColors=(await theme(p)).auto
        await colorIs(pet,otherColors.primary)
        console.log('  model samples',auto.primary,otherColors.primary)
        assert.equal((await theme(p)).value,'auto')
        assert.equal(await next('prev',other),model)
        await colorIs(pet,auto.primary)
      }
      log('real model samples, model precedence, next, previous, inherit and automatic colors')
    }
    const prior=(await theme(p)).value
    const frozen=prior==='auto'?(await theme(p)).auto:prior
    await p.click('[data-theme-follow]')
    await wait(async()=>!(await theme(p)).follow,'lock')
    assert.deepEqual((await theme(p)).value,frozen)
    const role=await save(p,'role.add',{name:otherName})
    if(live)await save(p,'look.bind',{id:model})
    assert.equal((await theme(p)).source,'fixed')
    assert.deepEqual((await theme(p)).value,frozen)
    await p.click('[data-theme-follow]')
    await colorIs(pet,presets.suzu.primary)
    assert.equal((await state(p)).current,role.current)
    if(!live){
      await p.click('[data-preset=sky]')
      await p.click('[data-theme-apply]')
      await p.waitForSelector('.toast',{state:'hidden'})
      await photo(p,'text-only')
      await checkLayout(p)
    }
    await save(p,'role.select',{id:first.current})
    assert.deepEqual((await theme(p)).value,prior)
    await p.click('[data-preset=rana]')
    await p.click('[data-theme-apply]')
    await colorIs(pet,presets.rana.primary)
    await wait(async()=> (await theme(p)).value==='rana','restored preset')
    log('fixed mode, explicit restore, role switching and text fallback')
    await p.click('[data-preset=sky]')
    await colorIs(pet,presets.sky.primary)
    p.once('dialog',d=>d.dismiss())
    await p.click('[data-page=home]')
    assert(await p.locator('[data-view=theme]').isVisible())
    p.once('dialog',d=>d.accept())
    await p.click('[data-page=settings]')
    await colorIs(pet,presets.rana.primary)
    await p.click('[data-view=settings] [data-theme-open]')
    await p.click('[data-preset=night]')
    await colorIs(pet,presets.night.primary)
    await p.evaluate(()=>window.suzu.signal('close'))
    await colorIs(pet,presets.rana.primary)
    await pet.evaluate(()=>window.suzu.signal('open'))
    await p.waitForSelector('[data-view=chat]')
    await p.keyboard.press(process.platform==='darwin'?'Meta+8':'Control+8')
    await p.waitForSelector('[data-view=theme]')
    await p.click('[data-page=wardrobe]')
    await p.click('[data-view=wardrobe] [data-theme-open]')
    await p.waitForSelector('[data-view=theme]')
    await box(app,866,576)
    await photo(p,'small')
    await checkLayout(p)
    await p.click('[data-preset=night]')
    await p.click('[data-theme-apply]')
    await wait(async()=>(await theme(p)).value==='night','night persisted')
    log('leave confirmation, cancel on hide, settings, wardrobe, shortcut and minimum size')
    await app.close()
    instance=null
    instance=await launch()
    await colorIs(instance.pet,presets.night.primary)
    assert.equal((await theme(instance.p)).value,'night')
    await instance.p.click('[data-page=settings]')
    await photo(instance.p,'settings-night')
    assert.deepEqual(issues,[])
    log('theme restored after restart, no renderer errors')
  }catch(e){
    if(instance?.p && !instance.p.isClosed())await photo(instance.p,'error').catch(()=>{})
    throw e
  }finally{
    if(instance)await instance.app.close()
    fs.rmSync(root,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
