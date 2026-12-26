'use strict'
// Record only the transparent Electron window. No OS screen capture, external pages or audio.
const { _electron }=require('playwright')
const assert=require('node:assert/strict')
const os=require('node:os')
const fs=require('node:fs')
const path=require('node:path')
const {setTimeout:delay}=require('node:timers/promises')
const sharp=require('sharp')
const folder=path.resolve('docs/previews')
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-preview-'))
const frames=[]
const times=[]
const output=path.join(folder,'桌面互动.webp')
async function record(app){
  await app.firstWindow()
  for(let n=0;n<100 && app.windows().length<2;n++)await delay(80)
  const p=app.windows().find(w=>w.url().endsWith('view=panel'))
  const pet=app.windows().find(w=>w.url().endsWith('view=pet'))
  assert.ok(p && pet)
  await p.waitForSelector('.rail')
  await pet.waitForSelector('.live-pet canvas')
  const {models,characters}=await p.evaluate(async()=>(await window.suzu.call('state')).data)
  assert.ok(models.length)
  await app.evaluate(({BrowserWindow,screen})=>{
    const pet=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('view=pet'))
    global.petOffset=pet.getBounds()
    global.petCursor={x:global.petOffset.x+182,y:global.petOffset.y+291}
    screen.getCursorScreenPoint=()=>global.petCursor
  })
  await pet.waitForSelector('.pet-line .jp')
  await delay(400)
  const select=async name=>{
    const id=models.find(m=>m.name===name)?.id
    const outfit=characters[0].looks.find(o=>o.modelId===id)
    assert.ok(outfit,name)
    const ok=await p.evaluate(async id=>(await window.suzu.call('save',{action:'look.select',body:{id}})).ok,outfit.id)
    assert.equal(ok,true)
  }
  const gesture=key=>p.evaluate(key=>window.suzu.signal('react',key),key)
  const move=async(x,y)=>app.evaluate((_e,[x,y])=>{
    global.petCursor={x:Math.round(global.petOffset.x+x),y:Math.round(global.petOffset.y+y)}
  },[x,y])
  const shot=async w=>w.screenshot({scale:'css',omitBackground:true,type:'png',timeout:4000})
  const start=performance.now()
  let step=0
  while(performance.now()-start<12600){
    const ms=performance.now()-start
    if(ms<2510){
      const v=ms/2500*Math.PI*2
      await move(185+475*Math.sin(v),285-95*Math.sin(v*2))
    }else if(step===0){
      await move(184,286)
      await pet.mouse.click(184,286)
      step++
    }else if(ms>4550&&step===1){
      await select('038_birthday_2024_ssr')
      step++
    }else if(ms>6150&&step===2){
      await gesture('wave')
      step++
    }else if(ms>8050&&step===3){
      await select('adv_live2d_rana_003_halloween_01')
      step++
    }else if(ms>10000&&step===4){
      await select('live2d_rana_003_live_01')
      step++
    }else if(ms>10650&&step===5){
      await gesture('play')
      step++
    }
    const frame=await shot(pet)
    frames.push(frame)
    times.push(Math.round(performance.now()-start))
    const wait=ms+56-(performance.now()-start)
    if(wait>0)await delay(wait)
  }
  assert.equal(step,6)
  console.log('Captured',frames.length,'frames in',times.at(-1),'ms')
  const samples=path.resolve('.work/record')
  fs.mkdirSync(samples,{recursive:true})
  for(const n of [500,1500,3250,5300,6860,8920,11500]){
    const index=times.findIndex(v=>v>=n)
    fs.writeFileSync(path.join(samples,n+'.png'),frames[index])
  }
  await select('adv_live2d_rana_003_live_01')
  await delay(950)
  await p.click('[data-page="wardrobe"]')
  await p.waitForFunction(()=>document.querySelectorAll('.wear img').length>=23,null,{timeout:24000})
  await p.mouse.move(20,26)
  await delay(300)
  await p.screenshot({path:path.join(folder,'穿搭.png'),scale:'css'})
  await p.click('[data-page="settings"]')
  await p.click('[data-sky="evening"]')
  await p.click('[data-page="home"]')
  await p.waitForSelector('.model-stage canvas')
  await p.mouse.move(306,246)
  await delay(1250)
  await p.screenshot({path:path.join(folder,'夜间排练室.png'),scale:'css'})
}
async function encode(){
  const {width,height}=await sharp(frames[0]).metadata()
  const page=width*height*4
  const bytes=Buffer.alloc(page*frames.length)
  for(const [i,data] of frames.entries()){
    const raw=await sharp(data).ensureAlpha().raw().toBuffer()
    assert.equal(raw.length,page)
    raw.copy(bytes,i*page)
  }
  const speed=times.map((t,i)=>Math.max(30,(times[i+1]??t+300)-t))
  await sharp(bytes,{raw:{width,height:height*frames.length,pageHeight:height,channels:4}})
    .webp({quality:88,alphaQuality:97,effort:3,loop:0,delay:speed,mixed:true}).toFile(output)
  const result=await sharp(output,{animated:true}).metadata()
  assert.ok(result.hasAlpha && result.pages>40 && result.pageHeight===height)
  console.log('Encoded',result.pages,'frames,',fs.statSync(output).size,'bytes')
}
async function main(){
  fs.mkdirSync(folder,{recursive:true})
  const app=await _electron.launch({args:[path.resolve('.')],env:{...process.env,SUZU_TEST_ROOT:profile},timeout:30000})
  try{await record(app)}finally{await app.close()}
  await encode()
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}))
