'use strict'
const {appearance}=require('./data.cjs')
const ui=require('../resources/ui.json')

// Match the names from the local manifest. Never assume the order of the motion arrays.
const sceneMoves={idle:'idle01',tap:'question01',pat:'smile01',drag:'surprised01',drop:'nod02',wave:'bye01',
  nod:'nod01',wake:'look01',change:'kime01'}
const sceneFaces={happy:'smile01',curious:'idle02',sleepy:'idle03',surprised:'surprised01',
  annoyed:'angry01',shy:'smile03',concerned:'sad01'}
const classicMoves={idle:'idle01',tap:'thinking01',pat:'smile01',drag:'surprised01',drop:'nnf02',wave:'bye01',
  nod:'nf01',wake:'nnf01',change:'kime01'}
const classicFaces={happy:'smile01',curious:'thinking01',surprised:'surprised01',annoyed:'angry01',shy:'shame01',concerned:'sad01'}
function preset(model) {
  const isRana=Object.hasOwn(ui.looks.names,model.name)
  const isModern=model.version===3
  const isPlay=model.name==='live2d_rana_003_live_01'
  const look=appearance()
  if(isRana) {
    const moves=isPlay?{tap:'mtn_action_01',pat:'mtn_play01_01',wave:'mtn_finish_01'}:isModern?sceneMoves:classicMoves
    for(const [event,value] of Object.entries(moves)){
      const item=model.motions.find(m=>m.name===(isModern&&!isPlay?'mtn_'+value+'_C':value))
      if (item)look.motionMap[event]=item.group && item.group!==item.name?item.group+' · '+item.name:item.name
    }
    for(const [mood,value] of Object.entries(isModern?sceneFaces:classicFaces)){
      if(model.expressions.includes(value))look.expressionMap[mood]=value
    }
  }
  return {modelId:model.id,look,name:isRana?ui.looks.names[model.name]:model.name.slice(0,64)}
}
function seed(role,models,cores) {
  if(role.id!=='rana')return false
  const known=new Set(role.seeded || [])
  const keys=Object.keys(ui.looks.names)
  const sorted=models.filter(model=>Object.hasOwn(ui.looks.names,model.name))
    .sort((a,b)=>keys.indexOf(a.name)-keys.indexOf(b.name))
  let added=false
  const first=known.size===0
  for(const model of sorted) {
    if(known.has(model.id) || role.looks.length>=256)continue
    const id='outfit-'+model.id
    if(!role.looks.some(item=>item.modelId===model.id)) role.looks.push({id,...preset(model)})
    known.add(model.id)
    added=true
  }
  if(added){
    role.seeded=[...known]
    if(first && role.active==='text') {
      const preferred=sorted.find(m=>cores[m.version] && m.name==='adv_live2d_rana_003_live_01') || sorted.find(m=>cores[m.version])
      const next=role.looks.find(item=>item.modelId===preferred?.id)
      if(next)role.active=next.id
    }
  }
  return added
}
module.exports={preset,seed}
