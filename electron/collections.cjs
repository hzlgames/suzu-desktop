'use strict'

// Optional filename adapters. They suggest a destination once. User bindings and
// names are authoritative even if a model still matches an adapter after a move.
const {createHash}=require('node:crypto')
const {personas}=require('./personas.cjs')
const ui=require('../resources/ui.json')
const members=[
  {key:'tomori',code:'036',modern:'tomori_001',name:'高松灯',aliases:'高松燈',roman:'Tomori Takamatsu',part:'主唱'},
  {key:'anon',code:'037',modern:'anon_002',name:'千早爱音',aliases:'千早愛音',roman:'Anon Chihaya',part:'吉他'},
  {key:'rana',code:'038',modern:'rana_003',name:'要乐奈',aliases:'要楽奈',roman:'Rāna Kaname',part:'吉他'},
  {key:'soyo',code:'039',modern:'soyo_004',name:'长崎爽世',aliases:'长崎素世 長崎そよ',roman:'Soyo Nagasaki',part:'贝斯'},
  {key:'taki',code:'040',modern:'taki_005',name:'椎名立希',aliases:'',roman:'Taki Shiina',part:'鼓手'}
]
const names={
  '2024_furisode':'2024 振袖',arbeit:'打工制服',arbeit_ring_01:'RiNG 打工制服',birthday2627_01:'生日特别装扮',
  'casual-2023':'2023 日常私服',casual_spring_01:'春日私服',casual_winter_01:'冬日私服',casual_winter_01_outer:'冬日私服 · 外套',
  halloween_01:'万圣节装扮',halloween_02:'万圣节装扮 02',live_01:'演出服 · 剧情立绘',live_default:'默认演出服',
  live_sr_01:'演出服 01 · SR',roomwear_01:'居家服','school_summer-2023':'2023 夏季校服','school_winter-2023':'2023 冬季校服',
  school_summer_hs:'高中夏季校服',school_summer_hs_1st:'高一夏季校服',school_winter_hs:'高中冬季校服',
  school_winter_hs_1st:'高一冬季校服',school_winter_jhs:'初中冬季校服',school_summer_jhs:'初中夏季校服'
}
function translated(suffix){
  if(suffix.endsWith('_glasses')){
    const base=translated(suffix.slice(0,-8))
    return base && base+' · 眼镜'
  }
  if(Object.hasOwn(names,suffix))return names[suffix]
  const variants=[
    [/^live_event_(\d+)_(r|sr|ssr|ur)$/i,'活动 $1 · $2'],
    [/^event_(\d+)_story_(\d+)$/i,'活动 $1 · 剧情 $2'],
    [/^collabo_([a-z])(?:_(\d+))?_(\w+)$/i,'联动衣装 $1$2 · $3'],
    [/^birthday_(\d+)_(\w+)$/i,'$1 生日 · $2'],
    [/^dream_festival_(\d+)_(\w+)$/i,'梦幻祭 $1 · $2']
  ]
  for(const [regex,template] of variants)if(regex.test(suffix))return suffix.replace(regex,template).toUpperCase()
}
function recognize(model){
  const name=model.name
  for(const member of members){
    const match=model.version===2?member.code+'_':'adv_live2d_'+member.modern+'_'
    const performance=model.version===3 && name==='live2d_'+member.modern+'_live_01'
    const live=model.version===3 && name.startsWith('live2d_'+member.modern+'_')
    if(!name.startsWith(match) && !live)continue
    const suffix=name.slice(live?('live2d_'+member.modern+'_').length:match.length)
    const title=Object.hasOwn(ui.looks.names,name)?ui.looks.names[name]:performance?'演出服 · '+member.part:translated(suffix)
    if(title)return {member,title,performance,primary:!performance && model.version===3 && suffix==='live_01'}
  }
}
function profile(member){
  const {name,roman,tagline,prompt}=personas[member.key]
  return {name,roman,tagline,prompt}
}
// Replace only the stock fields shipped in 0.6.0. A name, prompt or line
// edited by the user stays intact, even when the other fields are upgraded.
const stock={
  "tomori": [
    "c321b77a84d5ef00cbd1596c0e0927db07f8118a9afed6232ebfdbd35a03f03a",
    "357e9e72e299a13a3c63b706db5ab67262c382d8f8feabd292f46644dd7bc9d0"
  ],
  "anon": [
    "c09da79322af5f3d80f1464951cbbc8a2e86882e0e4b3baf64de84c1cefbda1c",
    "6a4a031df9df79d0a969e569f0b165dde6c07a00efb5cf9fba3497b55506e00d"
  ],
  "soyo": [
    "ea9aa9e889df03ae044f640a84bc3e38fb6a5d5c0a0e4e1c59cc357b3a3d0395",
    "05c07c25a105d69f08e88e1560c435e200f50037e01413784acd039e8236da33"
  ],
  "taki": [
    "bc334eca7eb3fee8eb54d46209f72f9934ef4141c5794943eb55208396e857db",
    "28a234e27d13800e7c22a13c1686e6ef413b1f5982848ac9369a4f276171e4c9"
  ]
}
const digest=value=>createHash('sha256').update(value||'').digest('hex')
function upgradeProfile(role,preset=personas[role.collection]){
  const member=members.find(m=>m.key===role.collection)
  if(!member || !stock[member.key] || !preset)return
  const [prompt,greetingHash]=stock[member.key]
  if(digest(role.prompt)===prompt)role.prompt=preset.prompt
  if(role.tagline==='MyGO!!!!! · '+member.part)role.tagline=preset.tagline
  const greeting=role.lines?.greeting
  if(greeting && digest(greeting.text+'\n'+greeting.ja)===greetingHash)delete role.lines.greeting
}
const isCollection=key=>typeof key==='string' && Object.hasOwn(personas,key)
const collectionHint=role=>role.collection || (role.id==='rana'?'rana':'')
const collectionOf=role=>isCollection(collectionHint(role))?collectionHint(role):''
module.exports={collectionHint,recognize,profile,upgradeProfile,isCollection,collectionOf}
