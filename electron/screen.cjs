'use strict'
const path=require('node:path')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const {setTimeout:delay}=require('node:timers/promises')
const {digest}=require('./attention.cjs')
const execute=promisify(execFile)
const hostOf=app=>String(app?.id||'').toLowerCase()
// The generic Electron bundle ID is shared by unrelated development apps.
// Native macOS snapshots identify our process even in a development build.
const isOwn=app=>app.own===true || /^(local\.suzu\.desktop|suzu\.exe|electron\.exe)$/i.test(hostOf(app))
const browsers=/^(com\.google\.chrome(?:\..+)?|com\.microsoft\.edgemac(?:\..+)?|org\.chromium\.chromium|chrome\.exe|msedge\.exe)$/i
const secrets=/(?:^|\.)(?:keychainaccess|securityagent|loginwindow|passwords|1password\w*|bitwarden|keepass\w*|dashlane|truekey|credentialuibroker|logonui|consent|lastpass|wallet|secrets)(?:\.|$)|agilebits|onepassword/i
const sensitiveTitle=/(?:无痕|隐身模式|隐私浏览|无痕浏览|密码管理|钥匙串|验证码|付款码|收款码|银行卡|登录验证|收件箱|私信|API 密钥|登录密码|InPrivate|Incognito|Private Browsing|Password Manager|\b(?:api keys?|authentication code|passwords?|banking|checkout|sign in|log in|inbox)\b|(?:^|[\s/])\.env(?:$|[.\s])|\.(?:p12|pfx|pem|key|kdbx)\b)/i
// A user may be reading documentation about sign-in or payment code. Match
// those words as a screen name in relaxed mode, not anywhere in an article.
const protectedTitle=/(?:无痕|隐身模式|隐私浏览|密码管理|钥匙串|付款码|收款码|InPrivate|Incognito|Private Browsing|Password Manager|(?:^|[\s/])\.env(?:$|[.\s])|\.(?:p12|pfx|pem|kdbx)\b|(?:^|\s[-–—|·]\s)(?:密码|登录验证|验证码|银行卡|API ?密钥|API keys?|authentication code|passwords?|banking|checkout|sign in|log in|inbox|收件箱|私信)(?:$|\s[-–—|·]\s))/i
const protectedApp=(id,excluded)=>secrets.test(id)||excluded.has(id)
const intersect=(a,b)=>{
  const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y)
  return {x,y,width:Math.min(a.x+a.width,b.x+b.width)-x,height:Math.min(a.y+a.height,b.y+b.height)-y}
}
function subtract(a,b){
  const i=intersect(a,b)
  if(i.width<=0||i.height<=0)return [a]
  return [
    {x:a.x,y:a.y,width:a.width,height:i.y-a.y},
    {x:a.x,y:i.y+i.height,width:a.width,height:a.y+a.height-i.y-i.height},
    {x:a.x,y:i.y,width:i.x-a.x,height:i.height},
    {x:i.x+i.width,y:i.y,width:a.x+a.width-i.x-i.width,height:i.height}
  ].filter(r=>r.width>0&&r.height>0)
}
// Only the visible portions of excluded windows need covering. Never uncover a
// window hidden underneath them. All coordinates are display-independent.
function protectedRects(scene,excluded,ownOmitted=false){
  const cover=[],rects=[]
  for(const w of scene.windows){
    const id=hostOf(w)
    if(ownOmitted && isOwn(w))continue
    const clip=intersect(w,scene.display.bounds)
    if(!(clip.width>0 && clip.height>0))continue
    if(protectedApp(id,excluded) || isOwn(w) || browsers.test(id) && w.window!==scene.window){
      let parts=[clip]
      for(const area of cover){
        parts=parts.flatMap(rect=>subtract(rect,area))
        if(parts.length>120){parts=[clip];break}
        if(!parts.length)break
      }
      rects.push(...parts)
    }
    if(w.front && w.layer===0 && !protectedApp(id,excluded) && !isOwn(w))cover.push(clip)
  }
  return rects
}
function bitmapMask(bytes,size,bounds,rects){
  const sx=size.width/bounds.width,sy=size.height/bounds.height
  for(const r of rects){
    const l=Math.max(0,Math.floor((r.x-bounds.x)*sx)-3),t=Math.max(0,Math.floor((r.y-bounds.y)*sy)-3)
    const right=Math.min(size.width,Math.ceil((r.x+r.width-bounds.x)*sx)+3)
    const bottom=Math.min(size.height,Math.ceil((r.y+r.height-bounds.y)*sy)+3)
    if(right<=l || bottom<=t)continue
    const ink=Buffer.from([52,52,52,255])
    for(let y=t;y<bottom;y++)bytes.fill(ink,(y*size.width+l)*4,(y*size.width+right)*4)
  }
}
function different(a,b){
  if(!a || !b || a.length!==b.length)return true
  let changed=0,total=0
  for(let i=0;i<a.length;i+=4){
    const delta=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3
    if(delta>13)changed++
    total+=delta
  }
  return changed*4/a.length>.075 || total*4/a.length>5
}
function fingerprint(image){
  // Ignore menubar time, the Dock, and a few changed pixels from a caret.
  const small=image.resize({width:76,height:50,quality:'good'}).toBitmap()
  const pixels=small.subarray(76*4*2,-76*4*2)
  let hi=0,lo=255,masked=0
  for(let i=0;i<pixels.length;i+=4){
    const b=pixels[i],g=pixels[i+1],r=pixels[i+2]
    if(r===52 && g===52 && b===52)masked++
    const light=(r+2*g+b)/4
    hi=Math.max(hi,light);lo=Math.min(lo,light)
  }
  if(hi-lo<9 || masked*4>pixels.length*.8)return null
  return Buffer.from(pixels)
}
// A full-screen macOS browser can place several untitled toolbar surfaces
// above the actual page window. Their order changes on hover.
function mainWindow(front){
  const candidates=front.windows.filter(w=>w.front && w.layer===0 && w.width>=80 && w.height>=60)
  if(!browsers.test(hostOf(front)))return candidates[0]
  return candidates.find(w=>w.width>=220 && w.height>=170)
}
function decision(front,excluded,relaxed=false){
  const id=hostOf(front)
  if(!id)return 'noFocus'
  if(isOwn(front))return 'self'
  if(excluded.has(id))return 'excludedApp'
  const current=mainWindow(front) || front.windows.find(w=>w.front && w.layer===0)
  if(front.secure || secrets.test(id) || (relaxed?protectedTitle:sensitiveTitle).test(current?.title||''))return 'protected'
  if(front.keyIdle<(relaxed ? 0.65 : 1.8))return 'typing'
  return ''
}
function visibleFocus(active,excluded,relaxed=false){
  // Keep both sets of exclusions. Never search behind a protected window,
  // and never turn a browser surface into an unrestricted desktop capture.
  if(!active.visible || decision(active,excluded,relaxed) || mainWindow(active))return active
  return visibleTarget(active)
}
function visibleTarget(active){
  const target=active.windows.find(w=>w.window===active.visible.window && w.layer===0 && w.width>=220 && w.height>=170)
  if(!target || !target.id || target.front)return active
  const windows=active.windows.map(w=>w===target?{...w,front:true,title:active.visible.title||''}:{...w,front:false})
  return {...active,id:target.id,name:target.name,own:target.own,windows}
}
// A minimized Mac app can still own the menu bar. Resolve this only on
// a click: the browser needs real document focus, not a synthetic front flag.
async function focusForInvite(active,excluded,relaxed,returnFocus,front){
  if(!active.own || mainWindow(active))return active
  if(!active.visible?.pid)return {reason:'noFocus'}
  const target=visibleTarget(active)
  if(target===active || isOwn(target))return {reason:'noFocus'}
  const reason=decision(target,excluded,relaxed)
  if(reason)return {reason}
  if(!returnFocus(active.visible.pid))return {reason:'changed'}
  for(let i=0;i<6;i++){
    await delay(50)
    const current=await front()
    if(current.own && !mainWindow(current))continue
    if(hostOf(current)!==hostOf(target) || mainWindow(current)?.window!==active.visible.window)return {reason:'changed'}
    return current
  }
  return {reason:'noFocus'}
}
function createVision({root,screen,desktopCapturer,nativeImage,powerMonitor,systemPreferences,now=Date.now}){
  let module,asleep=false,lastFront='',interaction=-Infinity,pending
  function interact(){interaction=now()}
  const mac=process.platform==='darwin'
  const available=()=>mac?systemPreferences.getMediaAccessStatus('screen')==='granted':process.platform==='win32'
  const file=path.join(root,'integrations',mac?'suzu-focus.node':'suzu-focus.exe')
  async function front(list=false){
    if(mac){
      module??=require(file)
      return JSON.parse(module.current(list))
    }
    const raw=await execute(file,[],{windowsHide:true,timeout:2300,maxBuffer:160000})
    const state=JSON.parse(raw.stdout)
    for(const w of state.windows){
      const bounds=screen.screenToDipRect(null,{x:w.x,y:w.y,width:w.width,height:w.height})
      Object.assign(w,bounds)
    }
    return state
  }
  async function context(excluded,playing=false,relaxed=false,invited=false){
    if(asleep || powerMonitor.getSystemIdleState(240)==='locked')return {reason:'asleep'}
    if(!available())return {reason:'permission'}
    let active
    try{
      active=await front()
      if(mac && invited && (active.own || !hostOf(active))){
        // Let a menu dismissal or a transient empty frontmostApplication settle.
        await delay(80)
        if(asleep || powerMonitor.getSystemIdleState(240)==='locked')return {reason:'asleep'}
        active=await front()
        if(active.own){
          active=await focusForInvite(active,excluded,relaxed,module.returnFocus,front)
          if(active.reason)return active
          if(asleep || powerMonitor.getSystemIdleState(240)==='locked')return {reason:'asleep'}
        }
      }
      active=visibleFocus(active,excluded,relaxed)
    }catch{return {reason:'unavailable'}}
    // Switching applications and explicitly turning on accompaniment also
    // count as activity (including keyboard-free and accessibility workflows).
    const frontApp=hostOf(active)
    if(lastFront && frontApp && frontApp!==lastFront)interact()
    lastFront=frontApp
    if(!playing && now()-interaction>90000 && powerMonitor.getSystemIdleTime()>240)return {reason:'away'}
    const reason=decision(active,excluded,relaxed)
    if(reason)return {reason}
    const w=mainWindow(active)
    if(!w && browsers.test(frontApp))return {reason:'unavailable'}
    const display=w?screen.getDisplayMatching({x:Math.round(w.x),y:Math.round(w.y),width:Math.round(w.width),height:Math.round(w.height)}):
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const id=hostOf(active),name=(active.name||id).slice(0,64)
    const title=(w?.title||'').replace(/\d+:\d+(?::\d+)?|^\(\d+\)\s*/g,'')
    const key=digest(JSON.stringify([id,w?.window,display.id,title]))
    return {id,name,key,display,window:w?.window,windows:active.windows,browser:browsers.test(id),reason:'',playing,relaxed}
  }
  async function applications(){
    if(!available())return []
    const active=await front(true)
    const choices=[...(active.applications||[]),...active.windows.filter(w=>w.layer===0 && w.width>=64 && w.height>=64)]
    return [...new Set(choices.filter(w=>!isOwn(w)).map(hostOf))]
      .filter(key=>key && !secrets.test(key) && key.length<=180)
      .map(id=>({id,name:choices.find(w=>hostOf(w)===id)?.name || id.replace(/\.exe$/i,'').split('.').at(-1)}))
      .sort((a,b)=>a.name.localeCompare(b.name))
  }
  async function readDisplay(display,size){
    if(mac && module?.capture){
      const bytes=await module.capture(display.id,size.width,size.height).catch(()=>null)
      if(bytes?.length===size.width*size.height*4){
        return {image:nativeImage.createFromBitmap(bytes,size),ownOmitted:true}
      }
    }
    const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:size,fetchWindowIcons:false})
    const source=sources.find(s=>String(s.display_id)===String(display.id))||
      (sources.length===1 && screen.getAllDisplays().length===1?sources[0]:null)
    if(!source || source.thumbnail.isEmpty())return
    const actual=source.thumbnail.getSize()
    if(actual.width<80 || actual.height<60)return
    return {image:source.thumbnail.resize(size),ownOmitted:false}
  }
  async function capture(scene,excluded){
    const {bounds}=scene.display
    const scale=Math.min(1,1536/Math.max(bounds.width,bounds.height))
    const size={width:Math.round(bounds.width*scale),height:Math.round(bounds.height*scale)}
    if(pending)return {reason:'unavailable'}
    let limit,frame
    try{
      pending=readDisplay(scene.display,size).finally(()=>{pending=undefined})
      frame=await Promise.race([pending,new Promise(resolve=>{limit=setTimeout(()=>resolve(null),5000)})])
    }finally{clearTimeout(limit)}
    if(!frame)return {reason:'unavailable'}
    const current=await context(excluded,scene.playing===true,scene.relaxed)
    if(current.reason || current.key!==scene.key)return {reason:current.reason||'changed'}
    let {image,ownOmitted}=frame
    const masks=[...protectedRects(scene,excluded,ownOmitted),...protectedRects(current,excluded,ownOmitted)]
    if(masks.length){
      const bytes=image.toBitmap()
      const dims=image.getSize()
      if(bytes.length!==dims.width*dims.height*4)return {reason:'unavailable'}
      bitmapMask(bytes,dims,bounds,masks)
      image=nativeImage.createFromBitmap(bytes,dims)
    }
    const pixels=fingerprint(image)
    if(!pixels)return {reason:'blank'}
    const jpeg=image.toJPEG(78)
    if(!jpeg.length||jpeg.length>4*1024*1024)return {reason:'unavailable'}
    return {key:scene.key,app:scene.id,name:scene.name,jpeg,pixels,ownOmitted,playing:scene.playing===true,captured:now()}
  }
  return {available,context,capture,applications,interact,sleep:state=>{asleep=state;lastFront='';interaction=-Infinity}}
}
module.exports={createVision,visibleFocus,focusForInvite,decision,different,protectedRects,bitmapMask,fingerprint,mainWindow,hostOf,browsers}
