'use strict'
const {randomUUID}=require('node:crypto')
const presets=require('../resources/palettes.json')
const {paint,fromSample}=require('./paint.cjs')
const fields=['primary','secondary','highlight','surface','bubble']
const validHex=value=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value)
function validateSample(value){
  if(!validHex(value?.primary))return null
  const sample={primary:value.primary.toUpperCase()}
  for(const k of ['eyes','shadow'])if(validHex(value[k]))sample[k]=value[k].toUpperCase()
  return sample
}
const check=(ok,code='INVALID')=>{if(!ok)throw Error(code)}
const defaults=()=>({follow:true,fixed:'suzu',saved:[]})
const fallback=role=>role.id==='rana'?'rana':'suzu'
const currentModel=role=>role.looks.find(o=>o.id===role.active)?.modelId || 'text'

// Colors are data, never user-defined CSS. Bindings hold values, not references
// to editable swatches. Deleting a swatch cannot change another character.
function palette(value){
  check(value && typeof value==='object' && !Array.isArray(value))
  const out={}
  for(const key of fields){
    check(validHex(value[key]),'THEME_HEX')
    out[key]=value[key].toUpperCase()
  }
  check(Number.isInteger(value.opacity) && value.opacity>=80 && value.opacity<=100)
  return {...out,opacity:value.opacity}
}
function choice(value){
  if(typeof value!=='string')return palette(value)
  check(value==='auto' || Object.hasOwn(presets,value))
  return value
}
function same(a,b){
  return fields.every(key=>a[key]===b[key]) && a.opacity===b.opacity
}
function repair(state){
  const clean=defaults()
  const old=state.themes
  if(old?.follow===false)clean.follow=false
  function recover(value,otherwise){
    try{return choice(value)}catch{return otherwise}
  }
  if(old?.fixed!=='auto')clean.fixed=recover(old?.fixed,'suzu')
  if(Array.isArray(old?.saved))for(const entry of old.saved.slice(0,24)){
    if(typeof entry?.id!=='string' || !/^[a-f\d-]{36}$/.test(entry.id) || typeof entry.name!=='string' ||
      !entry.name.trim() || clean.saved.some(v=>v.id===entry.id))continue
    try{clean.saved.push({id:entry.id,name:entry.name.trim().slice(0,28),colors:palette(entry.colors)})}catch{}
  }
  state.themes=clean
  for(const role of state.characters){
    if(role.theme!==undefined)role.theme=recover(role.theme,fallback(role))
    if(role.modelThemes){
      const valid=new Set(role.looks.map(o=>o.modelId))
      const kept={}
      for(const [id,value] of Object.entries(role.modelThemes)){
        if(!valid.has(id) || !/^[a-f\d]{64}$/.test(id))continue
        const restored=recover(value,null)
        if(restored)kept[id]=restored
      }
      role.modelThemes=kept
    }
  }
}
function target(role,body){
  check(body && role.id===body.owner && body.modelId===currentModel(role),'THEME_STALE')
}
function resolve(state){
  const role=state.characters.find(r=>r.id===state.current)
  const id=currentModel(role)
  const base=role.theme??fallback(role)
  const override=id==='text'?null:role.modelThemes?.[id]??null
  const {follow,fixed}=state.themes
  const source=!follow?'fixed':override?'model':'role'
  return {role,id,base,override,source,value:follow?override??base:fixed}
}
function colors(value,role,sample){
  if(value==='auto')return sample?fromSample(sample):palette(presets[fallback(role)])
  return palette(typeof value==='string'?presets[value]:value)
}
function display(state,sample,preview=null,pet=false){
  const {role,id,base,override,source,value}=resolve(state)
  const current=colors(preview??value,role,sample)
  const vars=paint(current,presets)
  if(pet)return {vars}
  return {vars,owner:role.id,modelId:id,source,value,base,override,follow:state.themes.follow,
    saved:state.themes.saved,auto:colors('auto',role,sample),sampled:!!sample}
}
function apply(state,role,action,body){
  target(role,body)
  const id=currentModel(role)
  const cfg=state.themes
  switch(action){
    case 'theme.apply':{
      const value=choice(body.value)
      const {scope}=body
      check(cfg.follow?['role','model'].includes(scope):scope==='fixed','THEME_STALE')
      if(scope==='fixed'){
        check(value!=='auto')
        cfg.fixed=value
      }else if(scope==='role'){
        role.theme=value
        // A role-wide edit takes effect on the current model immediately.
        // Explicit assignments on all other models are left alone.
        if(role.modelThemes)delete role.modelThemes[id]
      }else{
        check(/^[a-f\d]{64}$/.test(id))
        role.modelThemes??={}
        role.modelThemes[id]=value
      }
      break
    }
    case 'theme.follow':{
      check(typeof body.follow==='boolean')
      if(cfg.follow && !body.follow){
        const {value}=resolve(state)
        cfg.fixed=value==='auto'?palette(body.frozen):value
      }
      cfg.follow=body.follow
      break
    }
    case 'theme.inherit':
      check(cfg.follow && id!=='text' && role.modelThemes?.[id])
      delete role.modelThemes[id]
      break
    case 'theme.save':{
      const name=typeof body.name==='string'?body.name.trim():''
      check(name && name.length<=28 && !/[\x00-\x1f\x7f]/.test(name),'EMPTY')
      check(cfg.saved.length<24,'THEME_LIMIT')
      check(!cfg.saved.some(p=>p.name.toLowerCase()===name.toLowerCase()),'THEME_DUPLICATE')
      cfg.saved.unshift({id:randomUUID(),name,colors:palette(body.colors)})
      break
    }
    case 'theme.forget':
      check(cfg.saved.some(item=>item.id===body.id))
      cfg.saved=cfg.saved.filter(item=>item.id!==body.id)
      break
    default:throw Error('INVALID')
  }
}
module.exports={defaults,repair,choice,apply,display,target,validateSample,colors,currentModel,palette,resolve,same}
