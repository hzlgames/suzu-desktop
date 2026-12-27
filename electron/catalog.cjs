'use strict'
const {randomUUID}=require('node:crypto')
const {recognize,profile,isCollection}=require('./collections.cjs')
const ui=require('../resources/ui.json')
function check(ok,message='INVALID'){if(!ok)throw Error(message)}
function text(value,n=64){return typeof value==='string'?value.trim().slice(0,n):''}
function label(model,state){
  return state?.modelNames?.[model.id] || recognize(model)?.title || text(model.name) || 'Live2D'
}
// Match the names from the local manifest. Never assume the order of the motion arrays.
const sceneMoves={idle:'idle01',tap:'question01',pat:'smile01',drag:'surprised01',drop:'nod02',wave:'bye01',
  nod:'nod01',wake:'look01',change:'kime01'}
const sceneFaces={happy:'smile01',curious:'idle02',sleepy:'idle03',surprised:'surprised01',
  annoyed:'angry01',shy:'smile03',concerned:'sad01'}
const classicMoves={idle:'idle01',tap:'thinking01',pat:'smile01',drag:'surprised01',drop:'nnf02',wave:'bye01',
  nod:'nf01',wake:'nnf01',change:'kime01'}
const classicFaces={happy:'smile01',curious:'thinking01',surprised:'surprised01',annoyed:'angry01',shy:'shame01',concerned:'sad01'}
function preset(model,state) {
  const adapter=recognize(model)
  const isModern=model.version===3
  const isPlay=adapter?.performance
  const look=require('./data.cjs').appearance()
  if(adapter) {
    const moves=isPlay?{tap:'mtn_action_01',pat:'mtn_play01_01',wave:'mtn_finish_01'}:isModern?sceneMoves:classicMoves
    for(const [event,value] of Object.entries(moves)){
      const item=model.motions.find(m=>m.name===(isModern&&!isPlay?'mtn_'+value+'_C':value))
      if (item)look.motionMap[event]=item.group && item.group!==item.name?item.group+' · '+item.name:item.name
    }
    for(const [mood,value] of Object.entries(isModern?sceneFaces:classicFaces)){
      if(model.expressions.includes(value))look.expressionMap[mood]=value
    }
  }
  return {modelId:model.id,look,name:label(model,state)}
}

// One model can be shared by several roles. The actual wardrobe bindings, not
// a parallel category field, define membership. Never count saved variants twice.
function groups(state,models){
  const all=new Map(models.map(m=>[m.id,{id:m.id,name:label(m,state)}]))
  const free=new Map(all)
  const result=state.characters.map(role=>{
    const ids=new Set(role.looks.map(o=>o.modelId).filter(id=>all.has(id)))
    for(const id of ids)free.delete(id)
    return {id:role.id,name:role.name,models:[...ids].map(id=>all.get(id))}
  })
  if(free.size)result.push({id:'unassigned',name:'未分配',models:[...free.values()]})
  return result
}
function newRole(state,name,member){
  check(state.characters.length<64,'ROLE_LIMIT')
  name=text(name,32)
  check(name,'EMPTY')
  check(!state.characters.some(c=>c.name===name),'已经有同名角色，请直接选择该角色或换个名字。')
  const base=require('./data.cjs').starter(randomUUID(),ui.wardrobe)
  const role={...base,name,prompt:ui.persona.base.replaceAll('{NAME}',()=>name)}
  if(member && name===member.name && isCollection(member.key))Object.assign(role,profile(member),{collection:member.key})
  state.characters.push(role)
  return role
}
function existingRole(state,member,group){
  if(group){
    const found=state.characters.find(c=>c.name===group)
    if(found)return found
  }
  if(!member)return
  return state.characters.find(c=>c.id===member.key||c.collection===member.key)||
    state.characters.find(c=>c.name===member.name || member.aliases.split(' ').includes(c.name))
}
function bind(state,role,models,wear=false){
  let first
  const empty=role.looks.length===1
  for(const m of models){
    let target=role.looks.find(o=>o.modelId===m.id)
    if(!target){
      check(role.looks.length<256,'LOOK_LIMIT')
      target={id:'outfit-'+randomUUID(),...preset(m,state)}
      role.looks.push(target)
    }
    first??=target
  }
  if(first && (empty||wear))role.active=first.id
  return first
}
const priority=m=>recognize(m)?.primary?0:m.version===3?1:2
const byWear=(a,b)=>priority(a)-priority(b)||a.name.localeCompare(b.name,'en',{numeric:true})
// Write the migration decision once, including an intentional "unassigned".
// Later rescans can repair missing files but must not undo edits or deletions.
function organize(state,models,cores,{fresh=false,hints=new Map(),manual=new Set()}={}){
  const seen=new Set(state.catalogued||[])
  for(const c of state.characters){
    for(const id of c.seeded||[])seen.add(id)
    for(const o of c.looks)if(o.modelId!=='text')seen.add(o.modelId)
  }
  const warnings=[]
  const initial=state.characters[0]
  if(fresh && state.characters.length===1 && (initial.welcome || (initial.id==='rana' && !models.some(m=>recognize(m)?.member.key==='rana')))){
    state.characters=[]
  }
  for(const m of [...models].sort(byWear)){
    if(seen.has(m.id))continue
    const member=recognize(m)?.member
    const hint=hints.get(m.id)
    const group=text(hint?.group,32)
    if(!member && text(hint?.name) && !state.modelNames?.[m.id]){
      ;(state.modelNames??={})[m.id]=text(hint.name)
    }
    seen.add(m.id)
    if(manual.has(m.id) || hint?.groupId==='unassigned' || (!hint?.groupId && group==='未分配'))continue
    const named=state.characters.find(c=>c.id===hint?.groupId) || (group && state.characters.find(c=>c.name===group))
    // A user's explicit folder assignment takes precedence over the optional adapter.
    let role=named||(group?undefined:existingRole(state,member))
    const proposed=group||member?.name
    if(!role && !proposed)continue
    if(!role && state.characters.length>=64){warnings.push('角色已满，新模型可在「未分配」中查看。');continue}
    role??=newRole(state,proposed,member)
    if(role.looks.length>=256){warnings.push(role.name+' 的造型已满，新模型可在「未分配」中查看。');continue}
    bind(state,role,[m])
  }
  if(!state.characters.length){
    const guest=newRole(state,'铃音')
    guest.tagline='你的桌面伙伴'
    guest.welcome=true
  }
  if(!state.characters.some(c=>c.id===state.current))state.current=state.characters[0].id
  state.catalogued=[...seen]
  return warnings
}
function suggestions(state,models,hints){
  const grouped=new Map()
  for(const model of models){
    const hint=hints.get(model.id)
    const member=recognize(model)?.member
    const role=existingRole(state,member,hint?.group)
    const name=member?.name||text(hint?.group,32)
    const key=role?.id||name||hint?.source||''
    if(!grouped.has(key))grouped.set(key,{name:name||text(label(model,state),32),target:role?.id||(name?'new':''),ids:[]})
    grouped.get(key).ids.push(model.id)
  }
  return [...grouped.values()]
}
function change(state,action,body,models){
  const index=new Map(models.map(m=>[m.id,m]))
  if(action==='library.rename'){
    const model=index.get(body.id)
    const name=text(body.name)
    check(model && name)
    const old=label(model,state)
    state.modelNames??={}
    state.modelNames[model.id]=name
    for(const c of state.characters)for(const o of c.looks){
      if(o.modelId===model.id && o.name===old)o.name=name
    }
    return
  }
  check(action==='library.assign' && Array.isArray(body.groups) && body.groups.length && body.groups.length<=512)
  const touched=new Set(),created=new Map()
  for(const item of body.groups){
    check(Array.isArray(item?.ids) && item.ids.length && item.ids.length<=4096)
    const selected=item.ids.map(id=>{
      check(index.has(id) && !touched.has(id),'NO_MODEL')
      touched.add(id)
      return index.get(id)
    })
    const source=item.from && state.characters.find(c=>c.id===item.from)
    check(!item.from || (source && source.id!==item.target))
    const member=recognize(selected[0])?.member
    const name=text(item.name,32)
    const target=item.target==='new'?(created.get(name)||newRole(state,name,member)):state.characters.find(c=>c.id===item.target)
    if(item.target==='new')created.set(name,target)
    check(target || (source && item.target==='unassigned'))
    if(source){
      const moving=new Set(item.ids)
      for(const id of moving)check(source.looks.some(o=>o.modelId===id))
      if(target){
        // Move all variants and preserve edits, favourites and per-model themes.
        const variants=source.looks.filter(o=>moving.has(o.modelId))
        check(variants.length+target.looks.length<=256,'LOOK_LIMIT')
        const empty=target.looks.length===1
        for(const outfit of variants){
          check(!target.looks.some(o=>o.modelId===outfit.modelId && !variants.includes(o)),'目标角色已有这个模型。请先取消重复的选择。')
          target.looks.push(outfit)
          if(source.modelThemes?.[outfit.modelId]){
            target.modelThemes??={}
            target.modelThemes[outfit.modelId]=source.modelThemes[outfit.modelId]
          }
        }
        if(empty || body.wear)target.active=variants[0].id
      }
      source.looks=source.looks.filter(o=>!moving.has(o.modelId))
      for(const id of moving)delete source.modelThemes?.[id]
      if(!source.looks.some(o=>o.id===source.active))source.active=source.looks.find(o=>o.modelId!=='text')?.id||'text'
    }else bind(state,target,selected.sort(byWear),body.wear===true)
    if(target && body.wear===true && body.groups.length===1)state.current=target.id
  }
  state.catalogued=[...new Set([...(state.catalogued||[]),...touched])]
}
module.exports={organize,groups,label,recognize,preset,suggestions,change}
