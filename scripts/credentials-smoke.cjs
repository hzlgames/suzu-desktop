'use strict'
// Explicit macOS integration test. Only exercises a throwaway test value.
// Provide two signed build directories to verify update compatibility.
const {_electron}=require('playwright')
const {spawnSync}=require('node:child_process')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {verify}=require('./sign-mac.cjs')
function codeHash(file){
  const data=spawnSync('/usr/bin/codesign',['-dvvv',file],{encoding:'utf8'})
  assert.equal(data.status,0)
  const hash=data.stderr.match(/^CDHash=(\w+)/m)?.[1]
  assert(hash)
  return hash
}
async function exercise(dir,profile,previous){
  const bundle=path.resolve(dir,'Suzu-macOS-arm64/Suzu.app')
  verify(bundle)
  const executablePath=path.join(bundle,'Contents/MacOS/Suzu')
  const helper=path.join(bundle,'Contents/Resources/integrations/suzu-credentials')
  assert.equal(spawnSync(helper,[],{input:'{}'}).status,70)
  const hash=codeHash(helper)
  if(previous)assert.equal(hash,previous.hash,'credential helper changed between builds')
  const app=await _electron.launch({executablePath,args:['--user-data-dir='+profile,'--start-hidden'],timeout:30000})
  try{
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
    const result=await app.evaluate(async ({app},cipher)=>{
      const req=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/electron/main.cjs')
      const {macCredentials}=req('./credentials.cjs')
      const api=macCredentials({root:process.resourcesPath})
      const start=Date.now(),name='https://qa.invalid',plain='Suzu 自检 👋'
      const bytes=cipher?Buffer.from(cipher,'base64'):await api.encryptStringAsync(plain,name)
      const success=(await api.decryptStringAsync(bytes,name)).result===plain
      const bound=await api.decryptStringAsync(bytes,'https://other.invalid').then(()=>false,()=>true)
      return {success,bound,elapsed:Date.now()-start,cipher:bytes.toString('base64')}
    },previous?.cipher)
    assert(result.success && result.bound)
    console.log('Suzu',codeHash(bundle),'credential helper',hash,'verified in',result.elapsed,'ms')
    return {cipher:result.cipher,hash}
  }finally{await app.close()}
}
async function main(){
  const profile=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'suzu-roundtrip-')))
  try{
    const dirs=process.argv.slice(2)
    let previous
    for(const dir of dirs.length?dirs:['release'])previous=await exercise(dir,profile,previous)
  }finally{fs.rmSync(profile,{recursive:true,force:true})}
}
if(require.main===module)main().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1})
