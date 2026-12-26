'use strict'
// Each authenticated native host forwards one request. A listener can only
// receive a wake-up ID, never page data or a desktop command to execute.
const net=require('node:net')
const path=require('node:path')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const {randomBytes}=require('node:crypto')
const spec=require('../resources/bridge.json')
const win=process.platform==='win32'
const hostFile=spec.host+'.json'
const runner='suzu-reader'+(win?'.exe':'')
const okOrigin='chrome-extension://'+spec.id+'/'
const limit=1024*1024
const textLimit=192*1024
function write(file,data,mode=0o600){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
  const tmp=file+'.'+randomBytes(6).toString('hex')
  try{fs.writeFileSync(tmp,data,{flag:'wx',mode});fs.renameSync(tmp,file)}
  finally{fs.rmSync(tmp,{force:true})}
}
function update(file,bytes,mode){
  try{if(fs.readFileSync(file).equals(bytes) && !fs.lstatSync(file).isSymbolicLink())return}catch{}
  write(file,bytes,mode)
}
function register({directory,home,testRoot},enable){
  const record=JSON.stringify({name:spec.host,description:'Suzu',type:'stdio',path:path.join(directory,runner),
    allowed_origins:[okOrigin]},null,2)+'\n'
  if(win && !testRoot){
    const reg=(...args)=>execFileSync(path.join(process.env.SystemRoot,'System32','reg.exe'),args,
      {windowsHide:true,timeout:5000,stdio:'pipe'}).toString()
    const manifest=path.join(directory,hostFile)
    if(enable)write(manifest,record)
    for(const brand of ['Google\\Chrome','Microsoft\\Edge']){
      const key='HKCU\\Software\\'+brand+'\\NativeMessagingHosts\\'+spec.host
      if(enable)reg('ADD',key,'/ve','/t','REG_SZ','/d',manifest,'/f')
      else {
        // Remove only our own default value, never unrelated registry data.
        let value
        try{value=reg('QUERY',key,'/ve')}catch{continue}
        if(value.trim().endsWith(manifest))reg('DELETE',key,'/ve','/f')
      }
    }
    if(!enable)fs.rmSync(manifest,{force:true})
    return
  }
  const roots=testRoot?[path.join(testRoot,'browser'),path.join(testRoot,'edge')]:
    ['Google/Chrome','Microsoft Edge'].map(brand=>path.join(home,'Library','Application Support',brand))
  for(const dir of roots){
    const file=path.join(dir,'NativeMessagingHosts',hostFile)
    if(enable)write(file,record)
    else if(fs.existsSync(file) && JSON.parse(fs.readFileSync(file,'utf8')).path===path.join(directory,runner))
      fs.unlinkSync(file)
  }
}
function packet(socket,key,handle,listen){
  let header=Buffer.alloc(4),pending,received=0,done=false
  socket.on('error',()=>socket.destroy())
  socket.setTimeout(10000,()=>socket.destroy())
  const reply=(data,stream=false)=>{
    if(socket.destroyed)return
    const bytes=Buffer.from(JSON.stringify(data))
    const header=Buffer.alloc(4)
    header.writeUInt32LE(bytes.length,0)
    if(stream)socket.write(Buffer.concat([header,bytes]))
    else socket.end(Buffer.concat([header,bytes]))
  }
  socket.on('data',bytes=>{
    if(done)return socket.destroy()
    if(!pending){
      const count=Math.min(4-received,bytes.length)
      bytes.copy(header,received,0,count)
      received+=count
      if(received<4)return
      const size=header.readUInt32LE(0)
      if(size>limit+32 || size<34)return socket.destroy()
      pending=Buffer.allocUnsafe(size)
      received=0
      bytes=bytes.subarray(count)
    }
    if(received+bytes.length>pending.length)return socket.destroy()
    received+=bytes.copy(pending,received)
    if(received!==pending.length)return
    done=true
    if(!pending.subarray(0,32).equals(key))return socket.destroy()
    let command
    try{command=JSON.parse(pending.toString('utf8',32))}catch{return socket.destroy()}
    if(received>textLimit+32 && (command?.type!=='ask' || typeof command.webImage!=='string'))return socket.destroy()
    pending=null
    if(command?.type==='listen' && ['chrome','edge'].includes(command.browser)){
      socket.setTimeout(0)
      listen(command.browser,data=>reply(data,true))
      return
    }
    Promise.resolve().then(()=>handle(command)).then(reply).catch(()=>reply({ok:false,code:'failed'}))
  })
}
function createBridge({data,home,root,testRoot,handle}){
  const directory=path.join(data,'Browser')
  const source=path.join(root,'integrations')
  const extension=path.join(directory,'Suzu-Browser')
  const session=path.join(directory,'session')
  const locations={directory,home,testRoot}
  let server,tmpdir
  const sockets=new Set()
  const listeners=new Map()
  function invite(browser,id){
    let sent=0
    for(const [socket,listener] of listeners){
      if(!socket.writable || (browser && browser!==listener.browser))continue
      listener.send({type:'look',id})
      sent++
    }
    return sent>0
  }
  function provision(){
    for(const file of spec.files){
      update(path.join(extension,file),fs.readFileSync(path.join(source,'Suzu-Browser',file)))
    }
    update(path.join(directory,runner),fs.readFileSync(path.join(source,runner)),0o700)
    if(!win)fs.chmodSync(path.join(directory,runner),0o700)
    update(path.join(directory,'Go-LICENSE.txt'),fs.readFileSync(path.join(source,'Go-LICENSE.txt')))
  }
  function close(){
    if(!server)return
    for(const socket of sockets)socket.destroy()
    listeners.clear()
    server.close()
    server=undefined
    try{fs.rmSync(session,{force:true})}catch{}
    if(tmpdir){
      try{fs.rmSync(path.join(tmpdir,'reader'),{force:true});fs.rmdirSync(tmpdir)}catch{}
      tmpdir=undefined
    }
  }
  async function start(registerHost=false){
    if(server && !registerHost)return
    if(!win && process.platform!=='darwin' && !testRoot)throw Error('UNSUPPORTED')
    provision()
    if(registerHost)register(locations,true)
    if(server)return
    const id=randomBytes(16).toString('hex'),key=randomBytes(16).toString('hex')
    let address
    if(win)address='\\\\.\\pipe\\suzu-'+id
    else{
      tmpdir='/tmp/suzu-'+id
      fs.mkdirSync(tmpdir,{mode:0o700})
      address=path.join(tmpdir,'reader')
    }
    server=net.createServer(socket=>{
      sockets.add(socket)
      socket.on('close',()=>{sockets.delete(socket);listeners.delete(socket)})
      packet(socket,Buffer.from(key),handle,(browser,send)=>{
        if(listeners.size>=6)return socket.destroy()
        listeners.set(socket,{browser,send})
        send({type:'listening'})
      })
    })
    server.maxConnections=16
    try{
      await new Promise((resolve,reject)=>{
        server.once('error',reject)
        server.listen(address,resolve)
      })
      server.on('error',close)
      write(session,id+key)
    }catch(err){close();throw err}
  }
  function unregister(){
    close()
    register(locations,false)
    fs.rmSync(session,{force:true})
  }
  return {extension,start,close,unregister,invite,live:()=>!!server?.listening}
}
module.exports={createBridge,register,write}
