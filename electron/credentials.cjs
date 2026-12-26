'use strict'

const path=require('node:path')
const {execFile}=require('node:child_process')
const prefix=Buffer.from('Suzu.mac.v1\0')
const modern=bytes=>bytes.subarray(0,prefix.length).equals(prefix)

// No shell, service socket, process argument, or temporary file containing
// credentials. The helper checks the live parent, its signature and its bundle.
function callHelper(root,action,binding,data){
  return new Promise((resolve,reject)=>{
    const child=execFile(path.join(root,'integrations/suzu-credentials'),[],{
      encoding:'buffer',timeout:90000,maxBuffer:65536,env:{PATH:'/usr/bin:/bin'}
    },(err,out)=>{
      if(err || !out?.length){
        const locked=err?.code!==73
        return reject(Object.assign(Error(locked?'LOCKED':'KEY_RECOVER'),{isTemporarilyUnavailable:locked}))
      }
      resolve(out)
    })
    child.stdin.on('error',()=>{}) // early exit is reported by the callback
    child.stdin.end(JSON.stringify({action,binding,data:data.toString('base64')}))
  })
}
function macCredentials({root,store,safeStorage,run=callHelper}){
  async function seal(text,binding){
    const bytes=Buffer.from(text,'utf8')
    try{return Buffer.concat([prefix,await run(root,'seal',binding,bytes)])}
    finally{bytes.fill(0)}
  }
  async function open(bytes,binding){
    const value=await run(root,'open',binding,bytes.subarray(prefix.length))
    try{return value.toString('utf8')}
    finally{value.fill(0)}
  }
  return {
    isAsyncEncryptionAvailable:async()=>true,
    encryptStringAsync:seal,
    async decryptStringAsync(bytes,binding){
      if(modern(bytes))return {result:await open(bytes,binding)}
      // Legacy credentials remain under the old OS protection until that read
      // succeeds. Verify the new envelope before replacing that exact old row.
      const {result}=await safeStorage.decryptStringAsync(bytes)
      if(!result)throw Error('KEY_RECOVER')
      const next=await seal(result,binding)
      if(await open(next,binding)!==result)throw Error('KEY_RECOVER')
      if(!store.replaceCipher(binding,bytes,next))throw Error('KEY_RECOVER')
      return {result}
    }
  }
}
module.exports={macCredentials,modern}
