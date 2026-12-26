'use strict'
// Explicit, local-only real display check. Runs the signed build in an empty
// profile and reports dimensions and timings, never screenshots or page text.
const { _electron }=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
async function main(){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-screen-check-')))
  const executablePath=path.resolve(process.env.SUZU_BINARY||'release/Suzu-macOS-arm64/Suzu.app/Contents/MacOS/Suzu')
  let app
  try{
    app=await _electron.launch({executablePath,args:['--user-data-dir='+dir,'--start-hidden'],timeout:30000})
    const pet=await app.firstWindow()
    await pet.waitForSelector('.live-pet canvas,.mini')
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),dir)
    const outcome=await app.evaluate(async electron=>{
      const {app,nativeImage,screen,desktopCapturer,systemPreferences,powerMonitor}=electron
      const req=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/electron/main.cjs')
      const {createVision,different}=req('./screen.cjs')
      const vision=createVision({screen,desktopCapturer,systemPreferences,powerMonitor,nativeImage,root:process.resourcesPath})
      const permission=vision.available()
      if(!permission)return {permission}
      const apps=await vision.applications()
      vision.interact()
      const excluded=new Set()
      const result={permission,appCount:apps.length,idle:powerMonitor.getSystemIdleTime(),attempts:[],shots:[]}
      let pixels
      for(let n=0;n<14 && result.shots.length<2;n++){
        const start=Date.now()
        const context=await vision.context(excluded)
        const reason=context.reason
        if(!reason){
          const shot=await vision.capture(context,excluded)
          if(!shot.reason){
            const size=nativeImage.createFromBuffer(shot.jpeg).getSize()
            result.shots.push({app:context.name,time:Date.now()-start,bytes:shot.jpeg.length,...size,browser:context.browser,
              ownOmitted:shot.ownOmitted,masked:Math.round(shot.pixels.filter((v,i)=>i%4===0 && v===52 && shot.pixels[i+1]===52 && shot.pixels[i+2]===52).length*400/shot.pixels.length)+'%',
              changed:pixels?different(pixels,shot.pixels):null})
            pixels=shot.pixels
          }else result.attempts.push(shot.reason)
        }else result.attempts.push(reason)
        if(result.shots.length<2)await new Promise(r=>setTimeout(r,1000))
      }
      return result
    })
    console.log(outcome)
    assert(outcome.permission && outcome.shots?.length>0,'No active, eligible screen captured')
  }finally{
    await app?.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
if(require.main===module)main().catch(e=>{console.error(e.message.slice(0,750));process.exitCode=1})
