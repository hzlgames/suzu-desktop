'use strict'
// Private pack + running local service. This test has its own profile and local
// chat fixture. Mute only the test renderer, preserving its Web Audio graph.
const {_electron}=require('playwright')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {fixture}=require('../tests/http-fixture.cjs')
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-voice-')))
const profile=path.join(root,'profile')
const output=path.resolve('.work/voice-ui')
const binary=process.env.SUZU_BINARY
const signal=(win,name,body)=>win.evaluate(([k,v])=>window.suzu.signal(k,v),[name,body])
const call=(win,name,body)=>win.evaluate(async([k,v])=>{
  const r=await window.suzu.call(k,v)
  if(!r.ok)throw Error(r.error)
  return r.data
},[name,body])
async function until(fn,label,max=15000){
  const end=Date.now()+max
  while(Date.now()<end){
    const r=await fn()
    if(r)return r
    await delay(45)
  }
  throw Error('Timeout: '+label)
}
async function main(){
  fs.mkdirSync(output,{recursive:true})
  let app,p,pet
  const errors=[]
  const api=await fixture()
  try{
    app=await _electron.launch({
      args:[...(binary?['--user-data-dir='+profile]:[path.resolve('.')]),'--panel','--mute-audio'],
      timeout:35000,env:{...process.env,SUZU_TEST_ROOT:root},...(binary?{executablePath:path.resolve(binary)}:{})})
    app.on('window',w=>{
      w.on('pageerror',e=>errors.push(e.message))
      w.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,250))})
      w.setDefaultTimeout(12000)
    })
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
    const get=k=>until(()=>app.windows().find(w=>w.url().endsWith('view='+k)),k,30000)
    p=await get('panel')
    pet=await get('pet')
    await pet.evaluate(()=>{
      window.audit=[]
      window.suzu.subscribe((k,v)=>{if(['voice.stop','reply','companion','react','state'].includes(k))window.audit.push([k,k==='state'?v.voice:v])})
    })
    const state=()=>call(p,'state')
    const configure=async changes=>call(p,'voice.configure',{owner:'rana',config:{...(await state()).voice,...changes}})
    const play=src=>pet.waitForSelector('.pet[data-voice='+src+']',{timeout:18000})
    const silent=()=>pet.waitForSelector('.pet:not([data-voice])')
    const resize=(w,h)=>app.evaluate(({BrowserWindow},size)=>{
      BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=panel')).setSize(...size,false)
    },[w,h])
    await p.waitForSelector('[data-page=voice]')
    await pet.waitForSelector('.live-pet canvas,.mini')
    const initial=await state()
    assert.equal(initial.voice.count,167)
    assert.equal(initial.voice.style,'deadpan')
    assert(initial.voice.enabled && initial.voice.mode==='hybrid')
    assert.equal((await call(pet,'state')).voice.endpoint,undefined)
    await p.evaluate(()=>{
      window.levels=[]
      window.suzu.subscribe((k,v)=>{if(k==='voice.mouth')window.levels.push(v)})
    })
    await signal(p,'react','pat')
    await play('pack')
    await until(()=>p.evaluate(()=>window.levels.some(x=>x>.1)),'audio amplitude')
    await silent()
    const levels=await p.evaluate(()=>window.levels)
    assert(levels.length>3 && levels.at(-1)===null)
    console.log('✓ 167 pack lines, deadpan, real decoded audio, mouth range 0–'+Math.max(...levels).toFixed(2))
    await p.click('[data-page=voice]')
    await p.click('[data-test-voice]')
    await p.waitForSelector('.voice-view .result',{timeout:24000})
    console.log('✓ '+await p.locator('.voice-view .result').innerText())
    for(const [w,h] of [[1150,780],[866,576]]){
      await resize(w,h)
      await delay(330)
      await p.screenshot({path:path.join(output,'voice-'+w+'.png'),scale:'css'})
      const clip=await p.evaluate(()=>[...document.querySelectorAll('.rail,.voice-view,.voice-view .content,.voice-view .box,.voice-view .row')].filter(x=>x.clientWidth && (x.scrollWidth>x.clientWidth+2 || x.matches('.rail') && x.scrollHeight>x.clientHeight+2)).map(x=>x.className))
      assert.deepEqual(clip,[])
    }
    await p.click('[data-audition=pack]')
    await p.getByText('停止试听',{exact:true}).waitFor()
    await p.click('[data-audition=pack]')
    await p.click('[data-audition=live]')
    await p.locator('[data-audition=live] .lucide-pause').waitFor()
    await p.click('[data-audition=live]')
    await p.locator('select[aria-label="字幕语言"]').selectOption('zh')
    await until(async()=>!(await state()).desktop.bilingual,'Chinese caption')
    await p.locator('select[aria-label="语气"]').selectOption('soft')
    await p.click('[data-save-voice]')
    await until(async()=>(await state()).voice.style==='soft','save style')
    await p.locator('select[aria-label="语气"]').selectOption('deadpan')
    await p.click('[data-save-voice]')
    await until(async()=>(await state()).voice.style==='deadpan','save deadpan')
    await p.locator('select[aria-label="服务类型"]').selectOption('custom')
    assert(await p.locator('textarea[aria-label="请求模板"]').isVisible())
    await p.locator('textarea[aria-label="请求模板"]').scrollIntoViewIfNeeded()
    await p.screenshot({path:path.join(output,'template.png'),scale:'css'})
    await p.click('[data-mode=pack]')
    await p.click('[data-save-voice]')
    await until(async()=>(await state()).voice.mode==='pack','switch to pack from an unfinished template')
    await p.click('[data-mode=hybrid]')
    await p.click('[data-save-voice]')
    await until(async()=>(await state()).voice.mode==='hybrid','restore local service')
    console.log('✓ UI controls, test, preview, stop, custom template and layouts')
    const ai={...initial.ai,preset:'openai',base:api.base,model:'qa',json:true,vision:false}
    await call(p,'ai.configure',{ai})
    const send=()=>call(p,'chat.send',{text:'猫',owner:'rana'})
    Object.assign(api.response,{text:'窗台的猫在看谁呀。',ja:'窓の猫、誰を見てるのかな。'})
    await send()
    assert(api.requests.at(-1).text.includes('ja字段'))
    await play('live')
    assert.equal(await pet.locator('.pet-line .jp').count(),0)
    assert.equal(await pet.locator('.pet-line .cn').last().innerText(),api.response.text)
    await signal(p,'react','pat')
    await play('pack')
    await signal(p,'pause',true)
    await silent()
    await signal(p,'pause',false)
    console.log('✓ local AI fixture → real TTS, Chinese caption, interruption, pause')
    await configure({mode:'pack'})
    await send()
    await delay(350)
    await silent()
    await signal(p,'react','pat')
    await play('pack')
    await configure({mode:'hybrid',endpoint:'http://127.0.0.1:1/unavailable'})
    await send()
    await delay(400)
    await silent()
    assert.equal(await pet.locator('.pet-line .cn').last().innerText(),api.response.text)
    await signal(p,'react','pat')
    await play('pack')
    await call(p,'save',{action:'role.add',body:{owner:'rana',name:'Other'}})
    await silent()
    assert.equal((await state()).voice.enabled,false)
    console.log('✓ pack only, missing service, text fallback, role switch cancels voice')
    assert.deepEqual(errors,[])
  }catch(e){
    for(const [w,name] of [[p,'panel'],[pet,'pet']])if(w)await w.screenshot({path:path.join(output,'failed-'+name+'.png'),scale:'css',timeout:2500}).catch(()=>{})
    console.error(errors.slice(0,6))
    if(pet)console.error(await pet.evaluate(()=>window.audit?.slice(-7)))
    throw e
  }finally{
    if(app)await app.close().catch(()=>{})
    api.close()
    fs.rmSync(root,{force:true,recursive:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
