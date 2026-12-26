'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {openStore}=require('../electron/data.cjs')
const colors=require('../electron/themes.cjs')
const {paint,contrast,fromSample}=require('../electron/paint.cjs')
const {extractColor,extractSample}=require('../src/sample.ts')
const ui=require('../resources/ui.json')
const presets=require('../resources/palettes.json')
const modelA={id:'a'.repeat(64),name:'shirt',version:3,motions:[],expressions:[]}
const modelB={...modelA,id:'b'.repeat(64),name:'coat'}
const models=[modelA,modelB]
const shade={primary:'#DBAE53',secondary:'#2D0956',highlight:'#B0B0B0',surface:'#121212',bubble:'#FEFF00',opacity:87}
function dbFor(t){
  const db=openStore(':memory:',ui)
  t.after(()=>db.close())
  return db
}
function fileFor(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-theme-'))
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  return path.join(tmp,'theme.sqlite')
}
const current=db=>colors.resolve(db.state).value
const select=(db,model)=>db.update('look.bind',{id:model.id},models)
const run=(db,action,body)=>db.update('theme.'+action,{modelId:colors.currentModel(db.role),owner:db.role.id,...body})
const apply=(db,scope,value)=>run(db,'apply',{scope,value})
test('upgrading profiles without theme data keeps settings, notes, AI and history',t=>{
  const name=fileFor(t)
  let db=openStore(name,ui)
  select(db,modelA)
  db.update('desktop',{locked:true,size:301})
  db.update('note.add',{role:'rana',text:'remember'})
  db.append('rana',{text:'earlier',answer:'reply',mode:'offline'})
  const saved=structuredClone(db.state)
  delete saved.themes
  db.close()
  const legacy=new DatabaseSync(name)
  legacy.prepare('UPDATE config SET data=? WHERE id=1').run(JSON.stringify(saved))
  legacy.close()
  db=openStore(name,ui)
  t.after(()=>db.close())
  assert.deepEqual(db.state,{...saved,themes:colors.defaults()})
  assert.equal(current(db),'rana')
  assert.equal(db.history('rana').length,2)
  assert.equal(db.role.active,saved.characters[0].active)
})
test('model wins over role, explicit role editing only removes the current override',t=>{
  const db=dbFor(t)
  select(db,modelA)
  apply(db,'role','sky')
  apply(db,'model',shade)
  assert.deepEqual(current(db),shade)
  select(db,modelB)
  assert.equal(current(db),'sky')
  apply(db,'model','night')
  select(db,modelA)
  assert.deepEqual(current(db),shade)
  apply(db,'role','rose')
  assert.equal(current(db),'rose')
  assert.equal(colors.resolve(db.state).source,'role')
  select(db,modelB)
  assert.equal(current(db),'night')
  run(db,'inherit')
  assert.equal(current(db),'rose')
  db.update('role.add',{name:'Another'})
  select(db,modelB)
  assert.equal(current(db),'suzu')
  apply(db,'model','night')
  db.update('role.select',{id:'rana'})
  assert.equal(current(db),'rose')
})
test('looks sharing the same model use one binding until the last look is removed',t=>{
  const db=dbFor(t)
  select(db,modelA)
  const original=db.role.active
  apply(db,'model','night')
  db.update('look.save',{role:'rana',name:'Alt',modelId:modelA.id},models)
  const extra=db.role.active
  assert.notEqual(original,extra)
  assert.equal(current(db),'night')
  db.update('look.remove',{id:original})
  assert.equal(current(db),'night')
  db.update('look.remove',{id:extra})
  select(db,modelA)
  assert.equal(current(db),'rana')
})
test('fixed mode freezes sampled color, restores per-role and per-model choices after restart',t=>{
  const file=fileFor(t)
  let db=openStore(file,ui)
  select(db,modelA)
  apply(db,'model','auto')
  const sample=colors.display(db.state,{primary:'#1F86CA'})
  assert.equal(sample.sampled,true)
  assert.deepEqual(sample.auto,fromSample({primary:'#1F86CA'}))
  assert.notDeepEqual(sample.auto,fromSample({primary:'#A03E40'}))
  assert.deepEqual(colors.display(db.state).auto,colors.palette(presets.rana))
  run(db,'follow',{follow:false,frozen:sample.auto})
  select(db,modelB)
  assert.deepEqual(current(db),sample.auto)
  db.update('role.add',{name:'Other'})
  assert.deepEqual(current(db),sample.auto)
  apply(db,'fixed','night')
  assert.throws(()=>apply(db,'fixed','auto'))
  assert.throws(()=>apply(db,'role','night'),/THEME_STALE/)
  db.close()
  db=openStore(file,ui)
  t.after(()=>db.close())
  assert.equal(current(db),'night')
  run(db,'follow',{follow:true})
  assert.equal(current(db),'suzu')
  db.update('role.select',{id:'rana'})
  assert.equal(current(db),'rana')
  select(db,modelA)
  assert.equal(current(db),'auto')
})
test('preview and pet state are transient, saved palettes and assignments are independent local copies',t=>{
  const db=dbFor(t)
  const before=structuredClone(db.state)
  const preview=colors.display(db.state,null,shade)
  assert.equal(preview.value,'rana')
  assert.equal(preview.vars['--primary'],shade.primary)
  assert.deepEqual(db.state,before)
  assert.equal(colors.display(db.state).vars['--primary'],presets.rana.primary)
  run(db,'save',{name:' Palette ',colors:shade})
  const saved=db.state.themes.saved[0]
  assert.equal(saved.name,'Palette')
  assert.equal(current(db),'rana')
  assert.throws(()=>run(db,'save',{name:'pALeTTe',colors:shade}),/THEME_DUPLICATE/)
  apply(db,'role',saved.colors)
  const pet=colors.display(db.state,null,null,true)
  assert.deepEqual(Object.keys(pet),['vars'])
  assert.equal(pet.vars['--pet-opacity'],'87%')
  assert(!db.exportRole().includes('theme'))
  assert(!db.exportRole().includes(shade.primary))
  run(db,'forget',{id:saved.id})
  assert.deepEqual(current(db),shade)
  assert.deepEqual(db.state.themes.saved,[])
  for(let i=0;i<24;i++)run(db,'save',{name:String(i),colors:shade})
  assert.throws(()=>run(db,'save',{name:'25',colors:shade}),/THEME_LIMIT/)
})
test('bad scope, stale role/model and unsupported colors do not write data or inject CSS',t=>{
  const db=dbFor(t)
  assert.throws(()=>apply(db,'model','rose'))
  assert.throws(()=>run(db,'apply',{scope:'role',value:'night',owner:'other'}),/THEME_STALE/)
  assert.throws(()=>run(db,'apply',{scope:'role',value:'night',modelId:modelA.id}),/THEME_STALE/)
  for(const value of ['__proto__','constructor','mauve',[],{...shade,opacity:79},{...shade,opacity:101},
    {...shade,opacity:88.5},{...shade,primary:'#12'},{...shade,bubble:'url(x)'},{...shade,surface:'#000000;opacity:0'}]){
    assert.throws(()=>apply(db,'role',value))
    assert.equal(current(db),'rana')
  }
  apply(db,'role',{...shade,primary:shade.primary.toLowerCase(),css:'hidden'})
  assert.deepEqual(current(db),shade)
  assert.throws(()=>run(db,'save',{name:' ',colors:shade}))
})
test('recovery removes stale model ids, malformed palettes, extra keys and invalid fixed choices',t=>{
  const db=dbFor(t)
  select(db,modelA)
  const state=structuredClone(db.state)
  state.themes={saved:[{id:'invalid',name:'x',colors:{}}],fixed:'auto'}
  const role=state.characters[0]
  role.theme='constructor'
  role.modelThemes={[modelB.id]:'rose',[modelA.id]:{...shade,css:'garbage'}}
  colors.repair(state)
  assert.deepEqual(state.themes,colors.defaults())
  assert.deepEqual(role.modelThemes,{[modelA.id]:shade})
  assert.equal(role.theme,'rana')
})
test('model sampling ignores transparent pixels and gives clothing priority over skin and hair',()=>{
  const width=40,height=60
  const data=new Uint8ClampedArray(width*height*4)
  assert.equal(extractColor(data,width,height),null)
  for(let i=0;i<width*height;i++){
    const y=i/width
    data.set(y<10?[248,229,236,255]:y<36?[245,201,183,255]:y<52?[44,118,193,255]:[255,20,2,90],i*4)
  }
  assert.equal(extractColor(data,width,height),'#2C76C1')
  data.fill(255)
  assert.equal(extractColor(data,width,height),'#FFFFFF')
})
test('sampling isolates eyes and shadows and drops unknown renderer data',()=>{
  const width=80,height=100
  const data=new Uint8ClampedArray(width*height*4)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const eyes=Math.abs(x-40)>2 && Math.abs(x-40)<11 && Math.abs(y-21)<3
    data.set(eyes?[100,46,175,255]:y<32?[245,201,183,255]:y<74?[44,118,193,255]:[61,45,35,255],(y*width+x)*4)
  }
  const sample=extractSample(data,width,height,{x:40,y:21})
  assert.deepEqual(sample,{primary:'#2C76C1',eyes:'#642EAF',shadow:'#3D2D23'})
  assert.deepEqual(colors.validateSample({...sample,extra:'image'}),sample)
  assert.deepEqual(colors.validateSample({primary:'#1133cc',eyes:'bad'}),{primary:'#1133CC'})
  assert.equal(colors.validateSample({primary:'invalid'}),null)
  assert.notEqual(fromSample(sample).secondary,fromSample({primary:sample.primary}).secondary)
})
test('built-ins preserve specified colors and all generated text meets minimum contrast',()=>{
  const check=palette=>{
    const vars=paint(palette,presets)
    assert.equal(vars['--primary'],palette.primary)
    assert.equal(vars['--paper'],palette.surface)
    assert.equal(vars['--pet-paper'],palette.bubble)
    for(const [fg,bg] of [['ink','paper'],['ink','card'],['muted','paper'],['faint','paper'],['accent','mint'],
      ['muted','card'],['muted','rail-bg'],['muted','input'],['faint','input'],['faint','card'],
      ['accent','selection'],['accent','card'],['accent','paper'],['red','card'],['warning','warn-bg'],
      ['deep','selection'],['on-button','button'],['on-button','button-hover'],['pet-ink','pet-paper'],
      ['pet-soft','pet-paper'],['pet-icon','pet-tool'],['pet-icon','pet-paper'],['pet-on','pet-accent'],['toast-ink','toast-bg']]){
      const ratio=contrast(vars['--'+fg],vars['--'+bg])
      assert(ratio>=4.5,fg+' vs '+bg+' '+ratio.toFixed(3)+' '+JSON.stringify(palette))
    }
  }
  for(const [id,p] of Object.entries(presets)){
    check(p)
    const vars=paint(p,presets)
    assert.equal(vars['--button'],p.button,id)
    assert.equal(vars['--panel-tone'],id==='night'?'dark':'light')
  }
  for(const primary of ['#000000','#FFFFFF','#777777','#FFFF00','#00FFFF','#FF00FF']){
    check({primary,secondary:primary,surface:primary,bubble:primary,highlight:primary,opacity:80})
    check(fromSample({primary}))
  }
  let seed=12573
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return '#'+(seed>>>8).toString(16).padStart(6,'0').toUpperCase()}
  for(let i=0;i<512;i++)check({primary:rand(),secondary:rand(),surface:rand(),bubble:rand(),highlight:rand(),opacity:80})
})
