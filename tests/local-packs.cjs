'use strict'
// A file-backed stand-in for testing playback without proprietary audio.
const path=require('node:path'),fs=require('node:fs')
const {createHash}=require('node:crypto')
const {collectionOf}=require('../electron/collections.cjs')
const {filename}=require('../electron/voice.cjs')
const {config}=require('../electron/speech-api.cjs')
module.exports=function localPacks(dir){
  const sets=new Map()
  return {
    attach(store){
      const key=collectionOf(store.role),folder=path.join(dir,key)
      const id=createHash('sha256').update(key).digest('hex')
      sets.set(id,{folder,name:key,count:fs.readdirSync(folder).length})
      store.bindPack(store.role.id,{id,character:key})
      store.configureVoice(config(undefined,key,true),'fixture')
    },
    info(id){return sets.get(id)},
    audio(id,ja){return fs.promises.readFile(path.join(sets.get(id).folder,filename(ja))).catch(()=>null)}
  }
}
