// On a granted top-level origin this observer measures time and navigation.
// The worker requests the actual excerpt only after checking foreground,
// per-site consent and desktop status. No DOM polling or keyboard listeners.
;(()=>{
  if(window!==top || globalThis.__suzuWatch || !chrome.runtime?.id)return
  const life=new AbortController()
  const on=(obj,name,fn)=>obj?.addEventListener(name,fn,{signal:life.signal,passive:true,capture:true})
  const ticket=()=>crypto.randomUUID()
  let timer=0,token='',lastAttempt=0,lastScroll=scrollY,part=-1,oldRoute=location.href,retry=0
  function eligible(){
    return !document.hidden && document.hasFocus() && !!chrome.runtime?.id && !life.signal.aborted
  }
  function cancel(){
    clearTimeout(timer)
    if(token && chrome.runtime?.id)chrome.runtime.sendMessage({type:'cancel',id:token}).catch(()=>{})
    token=''
  }
  function stop(){
    cancel()
    life.abort()
    try{chrome.runtime.onMessage.removeListener(message)}catch{}
    delete globalThis.__suzuWatch
  }
  function schedule(wait=12000){
    clearTimeout(timer)
    if(!eligible())return
    const route=location.href
    const remaining=Math.max(wait,lastAttempt+10000-Date.now())
    timer=setTimeout(async()=>{
      if(!eligible() || location.href!==route)return
      const id=token=ticket()
      lastAttempt=Date.now()
      try{
        const response=await chrome.runtime.sendMessage({type:'tick',id})
        if(response?.stop)return stop()
        if(id!==token || !eligible())return
        if(response?.retry && retry<3){
          retry++
          schedule(Math.min(600000,Math.max(15000,response.retry)))
        }else retry=0
      }catch{stop()}
    },remaining)
  }
  function focus(){
    if(!eligible()){cancel();return}
    retry=0
    schedule()
  }
  function navigate(){
    if(oldRoute===location.href)return
    oldRoute=location.href
    cancel()
    part=-1
    retry=0
    lastScroll=scrollY
    schedule()
  }
  function message(m){
    if(m.type==='detach')stop()
    if(m.type==='restart'){cancel();focus()}
  }
  globalThis.__suzuWatch=true
  chrome.runtime.onMessage.addListener(message)
  on(window,'focus',focus)
  on(window,'blur',()=>{if(!document.hasFocus())cancel()})
  on(document,'visibilitychange',focus)
  on(window,'pagehide',cancel)
  on(window,'pageshow',focus)
  on(window.navigation,'navigatesuccess',navigate)
  on(window,'hashchange',navigate)
  on(window,'popstate',navigate)
  on(window,'scroll',()=>{
    if(!eligible())return
    if(Math.abs(scrollY-lastScroll)>Math.max(innerHeight*.55,320)){
      lastScroll=scrollY
      schedule(8500)
    }
  })
  on(document,'loadedmetadata',e=>{
    if(e.target?.localName==='video' && eligible()){cancel();part=-1;schedule()}
  })
  on(document,'timeupdate',e=>{
    if(e.target?.localName!=='video' || !eligible() || e.target.paused)return
    const at=Math.floor(e.target.currentTime/150)
    if(at===part)return
    const changed=part!==-1
    part=at
    if(changed)schedule(8500)
  })
  focus()
})()
