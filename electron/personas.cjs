'use strict'

// An installation starts empty. Templates arrive with files explicitly
// imported into this profile, and never point at a script or remote service.
const banks=Object.create(null),personas=Object.create(null)
const emotions=['neutral','happy','curious','sleepy','surprised','annoyed','shy','concerned']
const gestures=['talk','nod','wave','idle']
const validKey=key=>typeof key==='string' && /^[a-z][a-z0-9_-]{0,47}$/i.test(key) && !Object.hasOwn(Object.prototype,key)
function check(ok){if(!ok)throw Error('角色模板格式不正确，请重新导出文件。')}
function text(v,max=240){
  check(typeof v==='string' && v.trim() && v.length<=max && !v.includes('\0'))
  return v.trim()
}
function list(values,max,parse){
  check(Array.isArray(values) && values.length && values.length<=max)
  return values.map(parse)
}
function fields(obj,max,parse){
  check(obj && typeof obj==='object' && !Array.isArray(obj))
  const keys=Object.keys(obj)
  check(keys.length<=max && keys.every(validKey))
  return Object.fromEntries(keys.map(key=>[key,parse(obj[key],key)]))
}
const pair=v=>({text:text(v?.text),ja:text(v.ja)})
function expressive(v){
  check(emotions.includes(v?.emotion)&&gestures.includes(v.gesture))
  return {emotion:v.emotion,gesture:v.gesture}
}
// An explicit allowlist on BOTH paths keeps local settings, endpoint URLs
// and credentials out of files. Never execute code, expressions or regexes
// supplied by an archive.
function validatePreset(input,key){
  check(validKey(key) && input?.key===key && ['neutral','soft','deadpan'].includes(input.style))
  const p=input.persona
  const lines=fields(p?.lines,64,values=>list(values,64,v=>text(v)))
  const japanese=fields(input.japanese,64,(values,k)=>{
    check(lines[k] && values?.length===lines[k].length)
    return list(values,64,v=>text(v))
  })
  check(lines.greeting && lines.fallback && Object.keys(japanese).length===Object.keys(lines).length)
  const persona={name:text(p.name,32),roman:text(p.roman,48),tagline:text(p.tagline,80),prompt:text(p.prompt,16000),
    examples:list(p.examples,64,e=>({user:text(e?.user,800),assistant:text(e.assistant,800),...expressive(e)})),lines,
    topics:fields(p.topics||{},64,v=>{check(validKey(v)&&Object.hasOwn(lines,v));return v})}
  const smalltalk=fields(input.smalltalk,48,rows=>list(rows,48,v=>({...pair(v),...expressive(v)})))
  check(Object.values(smalltalk).flat().length>=2)
  const value={key,persona,japanese,smalltalk,style:input.style,
    suggestions:list(input.suggestions,6,v=>text(v,100)),ideas:list(input.ideas,128,v=>text(v,240)),
    observations:fields(input.observations||{},64,rows=>list(rows,48,pair))}
  if(input.ambient)value.ambient=text(input.ambient,2000)
  if(input.bilingual)value.bilingual=text(input.bilingual,1000)
  check(Buffer.byteLength(JSON.stringify(value))<=512*1024)
  return value
}
function registerPreset(raw,key=raw?.key){
  const preset=validatePreset(raw,key)
  // Do not allow an imported copy to replace any local character's lines.
  if(banks[key])return
  const {persona,japanese,smalltalk}=preset
  const stock={},pairs=new Map()
  for(const [k,lines] of Object.entries(persona.lines)){
    stock[k]=lines.map((text,i)=>{
      const ja=japanese[k][i]
      pairs.set(ja,text)
      return {text,ja}
    })
  }
  for(const {ja,text} of Object.values(smalltalk).flat())pairs.set(ja,text)
  banks[key]={...preset,stock,pairs}
  personas[key]=persona
}
function exportPreset(key){
  return banks[key]?validatePreset(banks[key],key):undefined
}
module.exports={banks,personas,registerPreset,validatePreset,exportPreset}
