;(()=>{
  const fields=['title','part','up','playback','introField','subtitle','comments','body']
  const restricted='script,style,template,noscript,svg,canvas,object,embed,iframe,form,input,select,textarea,button,option,[role="textbox"],[role="searchbox"],[contenteditable]:not([contenteditable="false"]),[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],.bpx-player-row-dm-wrap,.bili-danmaku-x-dm,.bili-danmaku-x-wrap,.bilibili-player-video-danmaku'
  const skip=restricted+',video,audio'
  const ignore=skip+',nav,footer,aside,[role="navigation"],[role="banner"],[role="dialog"],[role="menu"],[aria-modal="true"],.bili-header,.avatar-panel-popover,.user-info,.login-panel-popover'
  const clean=(s,max=6000)=>(s||'').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/[ \t\u00a0]+/g,' ').replace(/\n[ \n]+/g,'\n').trim().slice(0,max)
  const overlaps=b=>b.width>0 && b.height>0 && b.left<innerWidth && b.top<innerHeight && b.right>0 && b.bottom>0
  function privateNode(el,exclude=skip){
    for(let e=el;e;e=e.getRootNode().host)if(e.closest(exclude))return true
    return false
  }
  function shown(el,inView=true,exclude=skip){
    if(!el || privateNode(el,exclude) || !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,opacityProperty:true,visibilityProperty:true}))return false
    return !inView || overlaps(el.getBoundingClientRect())
  }
  function plain(node,max){
    if(!node)return ''
    if(!node.querySelector(skip) && node instanceof HTMLElement)return clean(node.innerText,max)
    // A metadata node can mix text, hidden layout variants and form controls.
    // Check the live ancestors before flattening each nested text node.
    const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT)
    let leaf,value='',nodes=0
    while((leaf=walk.nextNode()) && ++nodes<750 && value.length<max){
      if(leaf.data.trim() && shown(leaf.parentElement,false))value+=leaf.data.slice(0,max)+' '
    }
    return clean(value,max)
  }
  function first(selectors,max=300,view=false){
    for(const sel of selectors){
      for(const node of document.querySelectorAll(sel))if(shown(node,view)){
        const value=plain(node,max)
        if(value)return value
      }
    }
    return ''
  }
  function selection(){
    const sel=getSelection()
    if(!sel?.rangeCount||sel.isCollapsed)return ''
    const range=sel.getRangeAt(0)
    const el=node=>node.nodeType===1?node:node.parentElement
    const start=el(range.startContainer),end=el(range.endContainer)
    if(!start||!end||privateNode(start)||privateNode(end))return null
    const fragment=range.cloneContents()
    if(fragment.querySelector('form,input,textarea,select,[contenteditable],[role="textbox"],[data-private],[data-sensitive]'))return null
    // Selection.toString() follows the rendered line breaks, excluding CSS-hidden text.
    return clean(sel.toString(),18001)
  }
  // Sample only rendered text intersecting the viewport. Split long paragraphs
  // into smaller ranges, so scrolling to a later section changes the excerpt.
  function viewport(cap){
    const lines=[],seen=new Set()
    let visited=0,size=0
    const range=document.createRange()
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
      acceptNode(node){
        if(node.nodeType===Node.ELEMENT_NODE){
          if(node.matches(ignore))return NodeFilter.FILTER_REJECT
          return NodeFilter.FILTER_SKIP
        }
        return node.nodeValue?.trim()?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP
      }
    })
    let node
    while((node=walker.nextNode()) && ++visited<15000 && size<cap){
      const el=node.parentElement
      if(!el || !shown(el))continue
      const str=node.data
      for(let i=0;i<str.length && size<cap && i<120000;i+=92){
        range.setStart(node,i)
        range.setEnd(node,Math.min(i+92,str.length))
        const rect=range.getBoundingClientRect()
        if(rect.top>=innerHeight)break
        if(!overlaps(rect))continue
        const hit=document.elementFromPoint((Math.max(0,rect.left)+Math.min(innerWidth,rect.right))/2,
          (Math.max(0,rect.top)+Math.min(innerHeight,rect.bottom))/2)
        if(hit && !el.contains(hit) && !hit.contains(el))continue
        const text=clean(str.slice(i,i+92))
        if(!text||seen.has(text))continue
        seen.add(text)
        if(i>0 && lines.length)lines[lines.length-1]+=text
        else lines.push(text)
        size+=text.length
      }
    }
    return lines.join('\n')
  }
  function article(){
    if(!globalThis.Defuddle || document.getElementsByTagName('*').length>45000)return ''
    try{
      // Keep the extractor on a detached document, without active content,
      // account forms or embedded JSON application state.
      const copy=document.cloneNode(true)
      const original=document.body.querySelectorAll('*')
      const shadow=copy.body.querySelectorAll('*')
      for(let i=0;i<original.length;i++){
        if(!shadow[i]?.isConnected || !original[i].matches('[class],[style],[id]'))continue
        const style=getComputedStyle(original[i])
        if(style.display==='none'||style.visibility==='hidden'||style.contentVisibility==='hidden'||style.opacity==='0')
          shadow[i].remove()
      }
      for(const el of copy.querySelectorAll(ignore+',img,source,link,meta,base,picture'))el.remove()
      const result=new Defuddle(copy,{url:location.origin+location.pathname,removeImages:true,useAsync:false}).parse()
      if(!result.content)return ''
      const holder=document.createElement('template')
      holder.innerHTML=result.content
      for(const node of holder.content.querySelectorAll(skip))node.remove()
      for(const el of holder.content.querySelectorAll('p,li,h1,h2,h3,h4,br,blockquote,pre,tr'))el.after('\n')
      return clean(holder.content.textContent,18001)
    }catch{return ''}
  }
  function time(seconds){
    if(!Number.isFinite(seconds) || seconds<0)return ''
    const n=Math.floor(seconds)
    return [...(n>=3600?[Math.floor(n/3600)]:[]),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':')
  }
  function playback(video){
    if(video && Number.isFinite(video.duration) && video.duration>0)
      return time(video.currentTime)+' / '+time(video.duration)
    const tokens=['current','duration'].map(k=>first(['.bpx-player-ctrl-time-'+k,'.bilibili-player-video-time-'+k],14))
    return tokens.filter(s=>/^\d{1,3}:\d\d(?::\d\d)?$/.test(s)).join(' / ')
  }
  function captions(video){
    const parts=new Set()
    for(const el of document.querySelectorAll('.bili-subtitle-x-subtitle-panel-major-group,.bili-subtitle-x-subtitle-panel-minor-group,.bili-subtitle-x-subtitle-panel-text,.bpx-player-subtitle-wrap .subtitle-item,.bpx-player-subtitle-item,.bilibili-player-video-subtitle .subtitle-item')){
      if(shown(el))parts.add(plain(el,230))
    }
    // TextTrack belongs to the video element itself. Keep general text readers
    // away from media, but allow active cues of a visible, non-private player.
    if(shown(video,true,restricted))for(const track of video.textTracks){
      if(track.mode!=='showing'||!['captions','subtitles'].includes(track.kind))continue
      for(const cue of track.activeCues||[])if(cue.text)parts.add(clean(cue.text,200))
    }
    return [...parts].filter(Boolean).join('\n').slice(0,440)
  }
  function comments(cap){
    // The new player nests comment text in several open shadow roots.
    // Read only the rich-text body, not handles, input boxes or reply tools.
    const list=new Set()
    let count=0
    function add(el){
      if(list.size>=cap || !shown(el))return
      const s=plain(el,170)
      if(s)list.add(s)
    }
    function visit(root){
      if(!root || list.size>=cap || ++count>600)return
      for(const el of root.querySelectorAll('bili-comment-thread-renderer,bili-comment-renderer,bili-comment-replies-renderer,bili-comment-reply-renderer,bili-rich-text')){
        if(list.size>=cap)break
        if(el.localName==='bili-rich-text'){
          add(el.shadowRoot?.querySelector('#contents')||el)
        }else visit(el.shadowRoot||el)
      }
    }
    for(const el of document.querySelectorAll('bili-comments'))visit(el.shadowRoot||el)
    for(const el of document.querySelectorAll('.reply-item .reply-content,.sub-reply-item .reply-content,.comment-list .con > .text'))add(el)
    return [...list].join('\n')
  }
  function bilibili(auto,withComments){
    const video=document.querySelector('#bilibili-player video, .bpx-player-container video,video')
    const info={
      kind:'bili',
      title:first(['h1.video-title','.video-info-title h1','.media-wrapper h1','h1'])||clean(document.title.replace(/[_-]哔哩哔哩.*$/,''),200),
      part:first(['.video-pod__item.active .title-txt','.video-pod__item.active .title','.multi-page .cur-list li.on .part','#multi_page li.on .part','.episode-item.active .title','.ep-item.cursor .ep-title'],140),
      up:first(['.up-info-container .up-name','.up-info .up-name','.up-detail-top .up-name','.up-name','.staff-name'],80),
      playback:playback(video),
      introField:first(['#v_desc .desc-info-text','.basic-desc-info .desc-info-text','#v_desc .info','#v_desc','.media-desc'],auto?280:1550),
      subtitle:captions(video),
      comments:!auto||withComments?comments(auto?3:8):''
    }
    return info
  }
  function sensitive(){
    if(document.designMode==='on')return true
    const active=document.activeElement
    if(active?.matches('input,select,textarea,[contenteditable],[role="textbox"]') || active?.isContentEditable)return true
    for(const el of document.querySelectorAll('input[type="password"],[autocomplete*="cc-"],[autocomplete*="password"],[autocomplete="one-time-code"]')){
      if(el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return true
    }
    return false
  }
  function read(mode,withComments=false){
    const auto=mode==='ambient'
    const code=SuzuPolicy.check(location.href,auto)
    if(code)return {code}
    if(!document.body || (auto && (document.hidden || !document.hasFocus())))return {code:'unavailable'}
    if(sensitive())return {code:'sensitive'}
    const selected=mode==='smart'||mode==='selection'?selection():''
    if(selected===null)return {code:'sensitive'}
    if(mode==='selection'&&!selected)return {code:'reselect'}
    const video=/(^|\.)bilibili\.com$/i.test(location.hostname) && /^\/(?:video|bangumi\/play|medialist\/play|list|festival|cheese\/play)\//.test(location.pathname)
    let result
    if(selected)result={kind:'selection',body:selected}
    else if(video && mode!=='viewport')result=bilibili(auto,withComments===true)
    else{
      const body=mode==='article'?article():''
      result={kind:body?'article':'viewport',title:clean(document.title,200),body:body||viewport(auto?1000:5400)}
      if(!result.body)return {code:'empty'}
    }
    const clip={kind:result.kind,site:location.hostname,partial:false}
    let budget=auto?1650:18000
    for(const key of fields){
      const text=result[key]
      if(!text)continue
      // A contact address in a creator's description should not leak, and
      // should not make unrelated video metadata unusable.
      if(['introField','comments','subtitle'].includes(key) && SuzuPolicy.secret(text)){clip.partial=true;continue}
      if(text.length>budget)clip.partial=true
      if(budget>0)clip[key]=text.slice(0,budget)
      budget-=text.length
    }
    if(!clip.body&&!clip.title)return {code:'empty'}
    if(SuzuPolicy.secret(fields.map(k=>clip[k]).join('\n')))return {code:'sensitive'}
    return clip
  }
  globalThis.SuzuRead=read
})()
