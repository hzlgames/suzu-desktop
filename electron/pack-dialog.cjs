'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {collectionHint}=require('./collections.cjs')
const {assert}=require('./data.cjs')
const filters=[{name:'Suzu 语音包',extensions:['zip']}]

// The renderer never receives a path and cannot select an arbitrary local file.
async function packDialog({dialog,panel,packs,store,owner,action,file}){
  const role=store.role
  assert(owner===role.id,'CANCEL')
  if(action==='voice.packDetach'){
    store.bindPack(owner,null)
    return true
  }
  if(action==='voice.packExport'){
    assert(role.pack,'当前角色尚未绑定语音包。')
    const from=await packs.archive(role.pack)
    const name=role.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
    const choice=await dialog.showSaveDialog(panel,{title:'导出语音包',defaultPath:'Suzu - '+name+'.suzu-voice.zip',filters})
    if(choice.canceled)return false
    assert(store.role.id===owner && store.role.pack===role.pack,'CANCEL')
    const temp=path.join(path.dirname(choice.filePath),'.suzu-'+randomUUID()+'.tmp')
    try{
      await fs.copyFile(from,temp,fs.constants.COPYFILE_EXCL)
      await fs.chmod(temp,0o600)
      await fs.rename(temp,choice.filePath)
    }finally{await fs.rm(temp,{force:true})}
    return true
  }
  if(!file){
    const picker=await dialog.showOpenDialog(panel,{title:'导入语音包',filters,properties:['openFile']})
    if(picker.canceled)return false
    file=picker.filePaths[0]
  }
  const info=await packs.inspect(file)
  assert(store.role.id===owner,'CANCEL')
  const key=info.character, name=info.preset?.persona.name
  const matches=c=>collectionHint(c)===key || (!collectionHint(c) && c.name===name)
  const known=collectionHint(role)
  const candidate=name && !matches(role) && store.state.characters.find(matches)
  const destination=candidate || role
  const create=!!name && !candidate && !!known && known!==key
  assert(!known || !key || known===key || candidate || create,'请切换到语音包对应的角色再导入。')
  const options=[]
  if(create)options.push({label:'新建「'+name+'」并绑定',create:true})
  else{
    const label=destination.welcome && name?'使用「'+name+'」和配套台词':
      (candidate?'切换并绑定到':'绑定到')+'「'+destination.name+'」'
    options.push({label,target:destination.id})
    if(name && !candidate && !known && !role.welcome && role.name!==name)
      options.push({label:'新建「'+name+'」并绑定',create:true})
  }
  const detail=[info.count+' 句日语 · '+(info.bytes/1048576).toFixed(1)+' MB']
  if(name)detail.push('包含「'+name+'」的角色模板和互动台词。使用聊天 AI 时，角色设定会发给所选模型。')
  if(!create && !destination.welcome)detail.push('保留自定义的名字、提示词和台词。')
  if(!create && destination.pack)detail.push('新绑定会替换「'+destination.name+'」当前使用的语音包，原文件保留在本机。')
  detail.push('固定语音可离线播放。此文件不包含实时合成服务。')
  const choice=await dialog.showMessageBox(panel,{type:'question',message:'导入「'+info.name+'」？',
    detail:detail.join('\n\n'),buttons:[...options.map(o=>o.label),'取消'],cancelId:options.length,defaultId:0})
  const selected=options[choice.response]
  if(!selected)return false
  await packs.install(file,info.id)
  assert(store.role.id===owner && store.state.characters.find(c=>c.id===destination.id)?.pack===destination.pack,'CANCEL')
  store.bindPack(owner,info,selected)
  return true
}
module.exports={packDialog}
