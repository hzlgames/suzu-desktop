'use strict'
// Local authoring only. Never run from the application build.
const fs=require('node:fs/promises'),path=require('node:path')
const {createPacks}=require('../electron/packs.cjs')
const {validatePreset}=require('../electron/personas.cjs')
const source=require('./persona-source.cjs')
async function build(out,keys=Object.keys(source)){
  await fs.mkdir(out,{recursive:true,mode:0o700})
  const files={}
  const writer=createPacks(out)
  for(const key of keys){
    const preset=validatePreset(source[key],key)
    const dir=path.resolve(__dirname,'../resources/private/voices',key)
    const name=preset.persona.name
    const file=path.join(out,name+'.suzu-voice.zip')
    const phrases=new Set([...Object.values(preset.japanese).flat(),...Object.values(preset.smalltalk).flat().map(x=>x.ja)])
    const index=JSON.parse(await fs.readFile(path.join(dir,'index.json'),'utf8'))
    if(index.character!==key || index.clips.length!==phrases.size || index.clips.some(c=>!phrases.has(c.ja)))throw Error('语音索引与台词不符 '+key)
    const info=await writer.build(dir,file,{name,preset})
    console.log(name,info.count,'clips',info.bytes,'bytes')
    files[key]=file
  }
  return files
}
module.exports={build}
if(require.main===module)build(path.resolve(process.argv[2]||'.work/voice-packs')).catch(e=>{console.error(e);process.exitCode=1})
