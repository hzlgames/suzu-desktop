'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const ui=require('../resources/ui.json')
const {openStore}=require('../electron/data.cjs')
const {packDialog}=require('../electron/pack-dialog.cjs')
const {createVoice}=require('../electron/voice.cjs')
const {interactionLines}=require('../electron/lines.cjs')
const source=require('../scripts/persona-source.cjs')
function setup(t){
  const store=openStore(':memory:',ui)
  t.after(()=>store.close())
  let installed=0
  const choose=async(key,choice=0,hook=()=>{})=>{
    const preset=source[key]
    const info={name:preset.persona.name,character:key,preset,count:167,bytes:1200000,id:(key==='anon'?'a':'b').repeat(64)}
    const dialog={async showMessageBox(panel,opts){
      hook(opts)
      return {response:choice==='cancel'?opts.cancelId:choice}
    }}
    const packs={async inspect(){return info},async install(file,id){assert.equal(id,info.id);installed++}}
    return packDialog({dialog,store,packs,owner:store.role.id,action:'voice.packImport',file:key+'.suzu-voice.zip'})
  }
  return {store,choose,count:()=>installed}
}
test('an empty profile can cancel, import different speakers, and rebind an existing speaker without creating duplicates',async t=>{
  const {store,choose,count}=setup(t)
  assert.equal(store.role.welcome,true)
  assert.equal(await choose('anon','cancel'),false)
  assert.equal(count(),0)
  assert.equal(store.state.templates,undefined)
  await choose('anon')
  const first=store.role.id
  assert.equal(store.role.name,source.anon.persona.name)
  const voice=createVoice({store,packs:{info(){return {count:167}}}})
  assert.equal(voice.view(false).mode,'pack')
  assert.equal(voice.view(false).bank,'anon')
  await choose('tomori')
  assert.equal(store.state.characters.length,2)
  assert.equal(store.role.collection,'tomori')
  await choose('anon',0,opts=>assert.match(opts.buttons[0],/切换并绑定到「千早爱音」/))
  assert.equal(store.role.id,first)
  assert.equal(store.state.characters.length,2)
  assert.equal(store.state.characters[1].pack,'b'.repeat(64))
  assert.equal(count(),3)
})
test('a matching model imported first gets its profile, but custom text and model bindings survive',async t=>{
  const {store,choose}=setup(t)
  store.update('role.add',{name:source.tomori.persona.name})
  const target=store.role.id
  store.update('role.add',{name:'另一个角色'})
  await choose('tomori')
  assert.equal(store.role.id,target)
  assert.equal(store.role.prompt,source.tomori.persona.prompt)
  const looks=structuredClone(store.role.looks)
  store.update('role.update',{...store.role,name:'自定义',prompt:'我的提示词',lines:{pat:{text:'我的台词'}}})
  await choose('tomori')
  assert.equal(store.role.name,'自定义')
  assert.equal(store.role.prompt,'我的提示词')
  assert.equal(interactionLines(store.role).pat[0].text,'我的台词')
  assert.deepEqual(store.role.looks,looks)
})
test('custom role owners may choose a separate role, or keep their own identity for an imported speaker',async t=>{
  const {store,choose}=setup(t)
  store.update('role.add',{name:'我的角色',prompt:'我的提示词'})
  const owner=store.role.id
  await choose('tomori',1,opts=>assert.match(opts.buttons[1],/新建/))
  assert.notEqual(store.role.id,owner)
  store.update('role.select',{id:owner})
  await choose('anon')
  assert.equal(store.role.name,'我的角色')
  assert.equal(store.role.prompt,'我的提示词')
  assert.equal(store.role.collection,'anon')
  assert.equal(store.role.pack,'a'.repeat(64))
})
