'use strict'
const {different}=require('./screen.cjs')

// The foreground check is inexpensive and never takes a screenshot. Only one
// observation runs at a time. Cooldown, focus and idle checks precede capture.
function createObserver({vision,get,changed,seen,cancel,receive,permission,now=Date.now,random=Math.random}){
  let enabled=false,epoch=0,timer,active=false,lastKey='',after=0,lastActivity=0
  let phase='off',app='',images=0,taking,focus
  let permissionNotified=false
  const jitter=(ms,extra)=>ms+Math.floor(random()*extra)
  const status=()=>({phase,app,images})
  function report(next,name=app){
    if(next===phase && name===app)return
    phase=next;app=name;changed()
  }
  function reset(){
    epoch++
    lastKey='';focus=undefined;after=0;lastActivity=0
    clearTimeout(timer)
  }
  function schedule(ms){
    clearTimeout(timer)
    if(enabled){timer=setTimeout(run,ms);timer.unref?.()}
  }
  function sync(restart=false){
    const next=!!(get().enabled && vision)
    if(!restart && enabled===next)return
    enabled=next
    reset()
    report(enabled?'looking':'off','')
    schedule(900)
  }
  function close(){enabled=false;reset()}
  function canStart(stamp,token){const mode=get(token);return enabled && stamp===epoch && !mode.reason && !mode.locked}
  async function take(scene,stamp,token){
    // A click arriving during an automatic capture supersedes that frame.
    // Wait for the camera to be free, then take a fresh, revalidated shot.
    if(taking && token)await taking
    if(taking || !canStart(stamp,token))return
    let release
    taking=new Promise(resolve=>{release=resolve})
    try{
      report('capturing',scene.name)
      const shot=await vision.capture(scene,get().excluded)
      if(!canStart(stamp,token))return
      if(shot.reason){
        report(shot.reason)
        // Return this capture's failure to the click that requested it.
        // The periodic observer can change its phase before the caller resumes.
        if(token && !scene.browser)return {reason:shot.reason}
        return
      }
      images++
      report('watching',scene.name)
      return shot
    }finally{taking=undefined;release()}
  }
  // Chrome/Edge supply a foreground permit through their isolated extension.
  // A blocked site, private window or per-site local setting must never fall
  // through to the general desktop observer and be shared as a screenshot.
  async function forBrowser(playing=false,browser,token){
    const stamp=epoch
    if(!canStart(stamp,token))return
    const mode=get(token)
    const scene=await vision.context(mode.excluded,playing,mode.relaxed)
    if(scene.reason || !scene.browser || !canStart(stamp,token))return
    if(browser && (browser==='edge')!==/^(com\.microsoft\.edgemac|msedge\.exe)/.test(scene.id))return
    return take(scene,stamp,token)
  }
  async function relevant(shot,checkPixels=false){
    if(!shot || !enabled)return false
    const stamp=epoch,mode=get()
    const scene=await vision.context(mode.excluded,shot.playing,mode.relaxed)
    if(!enabled || epoch!==stamp || scene.reason || shot.key!==scene.key)return false
    if(checkPixels && !scene.browser && now()-shot.captured>10000){
      const fresh=await vision.capture(scene,mode.excluded)
      if(!enabled || epoch!==stamp || fresh.reason || different(shot.pixels,fresh.pixels))return false
    }
    return true
  }
  async function tick(){
    if(!enabled || active)return
    const stamp=epoch
    const mode=get()
    if(mode.locked || !['','cooling','busy'].includes(mode.reason)){
      lastKey=''
      report(mode.locked?'keyPaused':'paused','')
      return
    }
    active=true
    try{
      const scene=await vision.context(mode.excluded,mode.playing,mode.relaxed)
      if(epoch!==stamp || !enabled)return
      if(scene.reason==='permission' && !permissionNotified){
        permissionNotified=true
        permission?.()
      }else if(!scene.reason)permissionNotified=false
      if(mode.pending && scene.key!==mode.pending)cancel(mode.job,scene.reason)
      if(scene.reason){
        if(scene.reason!=='typing')lastKey=''
        report(scene.reason,scene.reason==='typing'?app:'')
        return
      }
      const time=now()
      if(scene.browser){
        lastKey=''
        report('browser',scene.name)
        return
      }
      if(!lastActivity || time-lastActivity>35000){lastActivity=time;seen()}
      if(scene.key!==lastKey){
        lastKey=scene.key
        after=time+jitter(9200,5400)
        focus={app:scene.id,name:scene.name,key:scene.key}
      }
      if(mode.reason){
        report(mode.pending?'watching':mode.reason,scene.name)
        return
      }
      if(time<after){report('looking',scene.name);return}
      after=time+jitter(27000,16000)
      const shot=await take(scene,stamp)
      if(!shot || !canStart(stamp) || shot.key!==focus?.key)return
      receive(shot)
    }finally{active=false}
  }
  async function run(){
    try{await tick()}catch{if(enabled)report('unavailable','')}
    finally{schedule(jitter(2350,900))}
  }
  return {sync,status,close,tick,forBrowser,relevant,forDesktop:(scene,token)=>take(scene,epoch,token)}
}
module.exports={createObserver}
