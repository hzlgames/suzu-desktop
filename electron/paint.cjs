'use strict'
// All renderer colors are computed from validated sRGB inputs. No arbitrary CSS
// from the theme editor is forwarded to either BrowserWindow or the extension.
const white='#FFFFFF',black='#000000'
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
const hex=channels=>'#'+channels.map(n=>Math.round(Math.max(0,Math.min(255,n))).toString(16).padStart(2,'0')).join('').toUpperCase()
function mix(a,b,f){
  const end=rgb(b)
  return hex(rgb(a).map((n,i)=>n+(end[i]-n)*f))
}
const linear=Array.from({length:256},(_,n)=>{const x=n/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4})
function luminance(color){
  const [r,g,b]=rgb(color)
  return .2126*linear[r]+.7152*linear[g]+.0722*linear[b]
}
function contrast(a,b){
  const x=luminance(a),y=luminance(b)
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
const maxInk=paper=>luminance(paper)>.17912878475?black:white
// Preserve hue wherever possible, including for near-white or near-black
// user swatches. The exact selected color remains available for decoration.
function readable(color,paper,min=4.5){
  if(contrast(color,paper)>=min)return color
  const target=maxInk(paper)
  if(contrast(target,paper)<min)return target
  let lo=0,hi=1,out=target
  for(let i=0;i<9;i++){
    const t=(lo+hi)/2
    const tone=mix(color,target,t)
    if(contrast(tone,paper)>=min){hi=t;out=tone}else lo=t
  }
  return out
}
function paint(colors,presets){
  const {primary:p,secondary:s,highlight:h,surface:bg,bubble:b,opacity}=colors
  const orig=Object.values(presets).find(t=>t.primary===p&&t.surface===bg)
  const originalBubble=Object.values(presets).find(t=>t.bubble===b)
  const dark=maxInk(bg)===white
  const polar=dark?white:black
  const base=dark?black:white
  const safe=(value,min=4.6)=>readable(value,bg,min)
  const ink=safe(orig?.ink || mix(polar,p,dark ? .14 : .21),8)
  // Keep tinted surfaces on the same side of the text-contrast boundary.
  function tint(color,amount){
    let result=mix(bg,color,amount)
    for(let i=0;i<20 && (maxInk(result)!==polar || contrast(result,ink)<Math.min(6,contrast(bg,ink)));i++)
      result=mix(result,base,.045)
    return result
  }
  const card=dark?tint(white,.046):mix(bg,white,.67)
  const light=tint(p,dark ? .081 : .068)
  const mint=tint(p,dark ? .155 : .18)
  const selected=tint(p,dark ? .23 : .26)
  const rail=tint(p,dark ? .054 : .08),input=tint(s,.043)
  const warningBg=tint('#EEAC49',dark ? .115 : .1)
  const chat=tint(p,dark ? .112 : .09)
  // All tints keep the same light/dark polarity. Match the least-contrasting
  // surface a label can sit on, including inactive tabs and form controls.
  const hardest=(...surfaces)=>surfaces.reduce((a,b)=>contrast(a,polar)<contrast(b,polar)?a:b)
  const neutral=hardest(bg,card,light,input,rail)
  const muted=readable(mix(ink,bg,dark ? .32 : .29),neutral,5)
  const faint=readable(mix(ink,bg,.44),hardest(bg,card,input),4.5)
  const button=safe(orig?.button || mix(p,s,.09),3.7)
  const onButton=readable(maxInk(button)===black?mix(black,p,.15):white,button,4.6)
  const over=readable(mix(button,maxInk(onButton),.12),onButton,4.5)
  const accent=readable(safe(button,5.1),hardest(neutral,mint,selected),4.6)
  const deep=readable(mix(accent,ink,.36),hardest(neutral,mint,selected),5)
  const bInk=readable(originalBubble?.bubbleInk || mix(maxInk(b),p,.21),b,8)
  const bubbleBottom=mix(b,maxInk(b)===white?black:white,.09)
  const tools=mix(b,maxInk(b)===white?black:white,.38)
  const petAccent=readable(button,tools,3.7)
  const onPet=maxInk(petAccent)
  const track=readable(p,bg,3.1)
  const knob=contrast(white,track)>=3?white:readable(dark?bg:ink,track,3.1)
  const toast=dark?mix(white,p,.22):mix(black,button,.59)
  const note=readable(mix(ink,s,.28),light,4.6)
  return {
    '--primary':p,'--secondary':s,'--highlight':h,'--paper':bg,'--card':card,
    '--ink':ink,'--muted':muted,'--faint':faint,'--ink-soft':safe(mix(ink,bg,.17),5.9),
    '--accent':accent,'--deep':deep,'--mint':mint,'--light':light,'--selection':selected,
    '--button':button,'--button-hover':over,'--on-button':onButton,
    '--on-accent':maxInk(accent),'--switch':track,'--switch-dot':knob,
    '--rail-bg':rail,'--input':input,'--line':mix(bg,mix(ink,s,.28),dark ? .21 : .14),
    '--border':mix(bg,ink,dark ? .3 : .19),'--focus':safe(mix(p,button,.49),3.2),
    '--hint':note,'--hint-bg':light,'--warning':readable(dark?'#FFCC89':'#915419',hardest(bg,warningBg),5.8),
    '--warn-bg':warningBg,'--red':readable(dark?'#FFADAF':'#AD4D4F',neutral,5),
    '--ring':'0 0 0 3px '+accent+'23','--shadow':'0 5px 24px '+(dark?'#050C1926':ink+'10'),
    '--disabled':mix(bg,accent,.39),'--avatar':tint(s,.24),'--favorite':safe(mix(h,'#D4635B',.67),3.4),
    '--pet-paper':b,'--pet-end':bubbleBottom,'--pet-ink':bInk,'--pet-soft':readable(mix(bInk,b,.155),b,5.9),
    '--pet-edge':mix(b,maxInk(b)===white?white:black,.115),'--pet-tool':tools,
    '--pet-accent':petAccent,'--pet-on':onPet,'--pet-icon':readable(s,b,4.6),
    '--pet-opacity':opacity+'%','--chat-bg':chat,'--chat-ink':readable(ink,chat,6),
    '--swatch-edge':mix(ink,bg,.75),'--title-mark':readable(s,bg,4.6),
    '--toast-bg':toast,'--toast-ink':readable(dark?'#151921':white,toast),'--panel-tone':dark?'dark':'light'
  }
}

// Preserve the dominant hues while keeping saturation and lightness inside a
// usable band. The neutral shadow also tints the paper and speech surfaces.
function hsl(color){
  const [r,g,b]=rgb(color).map(n=>n/255)
  const hi=Math.max(r,g,b),lo=Math.min(r,g,b),range=hi-lo,l=(hi+lo)/2
  if(!range)return {h:0,s:0,l}
  const hue=hi===r?(g-b)/range:hi===g?2+(b-r)/range:4+(r-g)/range
  return {h:(hue+6)%6,s:range/(1-Math.abs(2*l-1)),l}
}
function tone(h,s,l){
  const a=s*Math.min(l,1-l)
  return hex([0,8,4].map(n=>{
    const k=(n+2*h)%12
    return 255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))
  }))
}
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
function fromSample(sample){
  const cloth=hsl(sample.primary)
  const eye=sample.eyes?hsl(sample.eyes):null
  const shade=sample.shadow?hsl(sample.shadow):null
  const main=cloth.s>.06?cloth:shade && shade.s>.09?shade:eye || cloth
  const h=main.s>.03?main.h:3.5
  const primary=tone(h,main.s>.03?clamp(main.s,.31,.64):.1,.39+cloth.l*.15)
  const secondary=eye?tone(eye.h,clamp(eye.s,.32,.63),.45):tone((h+1.1)%6,.34,.45)
  const deep=shade && shade.s>.04?shade.h:(h+5.4)%6
  const highlight=tone(deep,clamp((shade?.s || .2)*1.35,.32,.7),.63)
  const surface=mix(white,mix(primary,highlight,.18),.052)
  const bubble=mix(white,mix(primary,secondary,.24),.139)
  return {primary,secondary,highlight,surface,bubble,opacity:93}
}
module.exports={paint,fromSample,contrast}
