// Event-only observer in the isolated top frame. It never reads page text.
// The worker checks foreground, policy, overrides and desktop before extraction.
;(()=>{
  if(window!==top || globalThis.__suzuWatch || !chrome.runtime?.id)return
  const life=new AbortController()
  const on=(obj,name,fn)=>obj?.addEventListener(name,fn,{signal:life.signal,passive:true,capture:true})
  const jitter=(min,range)=>min+Math.floor(Math.random()*range)
  const requestId=()=>crypto.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,key=>{
    const b=crypto.getRandomValues(new Uint8Array(1))[0]
    return ((key==='x'?b&15:(b&3)|8)).toString(16)
  })
  let timer=0,token='',lastAttempt=0,part=-1,route=location.href
  let scrollX0=scrollX,scrollY0=scrollY,innerTravel=0,unlinked=0
  const editable=el=>el?.isContentEditable || el?.matches?.('textarea,input,select,[role="textbox"],[contenteditable]')
  const eligible=()=>!life.signal.aborted && chrome.runtime?.id && !document.hidden &&
    document.hasFocus() && !!(SuzuPolicy.site(location.href,true)||SuzuPolicy.site(location.href))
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
  function schedule(wait){
    clearTimeout(timer)
    if(!eligible() || token)return
    timer=setTimeout(sample,Math.max(wait,lastAttempt+8500-Date.now()))
  }
  async function sample(){
    if(!eligible())return
    if(route!==location.href)return navigate()
    const id=token=requestId()
    lastAttempt=Date.now()
    let response
    try{response=await chrome.runtime.sendMessage({type:'tick',id})}
    catch{if(!chrome.runtime?.id)return stop()}
    if(token!==id)return
    token=''
    if(response?.stop)return stop()
    if(!eligible())return
    // No finite retry counter: an idle article, late captions, an unavailable
    // desktop and a resumed session all get another chance while in focus.
    if(!response || response.code==='unlinked'){
      unlinked=Math.min(4,unlinked+1)
      return schedule(Math.min(120000,10000*2**unlinked))
    }
    unlinked=0
    const wait=response.retry ? Math.max(9500,Math.min(response.retry,60000))+jitter(200,2800)
      :response.code==='silent'?jitter(32000,18000):jitter(21000,12000)
    schedule(wait)
  }
  function focus(){
    if(!eligible())return cancel()
    chrome.runtime.sendMessage({type:'hello'}).catch(()=>{})
    if(route!==location.href)return navigate()
    schedule(jitter(9300,4400))
  }
  function navigate(){
    if(route===location.href)return
    route=location.href
    cancel()
    part=-1;scrollY0=scrollY;scrollX0=scrollX;innerTravel=0
    schedule(jitter(8500,4200))
  }
  function message(m){
    if(m.type==='detach')stop()
    if(m.type==='restart'){cancel();focus()}
  }
  globalThis.__suzuWatch=true
  chrome.runtime.onMessage.addListener(message)
  on(window,'focus',focus)
  on(window,'blur',()=>{if(!document.hasFocus())cancel()})
  function editing(event){
    if(!editable(event.composedPath()[0]))return
    cancel()
    // Wait for a pause in editing, including in rich text editors that keep
    // focus permanently. The worker checks the desktop's current setting.
    schedule(jitter(8500,3200))
  }
  on(document,'focusin',editing)
  on(document,'input',editing)
  on(document,'focusout',event=>{if(editable(event.composedPath()[0]))queueMicrotask(focus)})
  on(document,'visibilitychange',focus)
  on(window,'pagehide',cancel)
  on(window,'pageshow',focus)
  on(window.navigation,'navigatesuccess',navigate)
  on(window,'hashchange',navigate)
  on(window,'popstate',navigate)
  const positions=new WeakMap()
  on(window,'scroll',event=>{
    if(document.hidden || !document.hasFocus())return
    if(event.target!==document && event.target instanceof Element){
      const el=event.target
      if(el.clientHeight<innerHeight*.32)return
      innerTravel+=Math.abs(el.scrollTop-(positions.get(el)??0))
      positions.set(el,el.scrollTop)
    }
    if(innerTravel+Math.abs(scrollY-scrollY0)+Math.abs(scrollX-scrollX0)>Math.max(innerHeight*.60,280)){
      scrollY0=scrollY;scrollX0=scrollX;innerTravel=0
      cancel()
      schedule(jitter(6000,4000))
    }
  })
  on(document,'loadedmetadata',event=>{
    if(event.target?.localName==='video' && eligible()){cancel();part=-1;schedule(jitter(9000,4000))}
  })
  on(document,'seeking',event=>{
    if(event.target?.localName==='video' && eligible()){cancel();schedule(jitter(6100,3500))}
  })
  on(document,'timeupdate',event=>{
    const video=event.target
    if(video?.localName!=='video' || document.hidden || video.paused)return
    const at=Math.floor(video.currentTime/60)
    if(at===part)return
    if(part!==-1 && !token)schedule(jitter(4800,3600))
    part=at
  })
  focus()
})()
