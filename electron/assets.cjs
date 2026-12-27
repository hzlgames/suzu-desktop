'use strict'
const path=require('node:path')
const fs=require('node:fs')
const fsp=fs.promises
const {createHash,randomUUID}=require('node:crypto')
const yauzl=require('yauzl')
const {assert}=require('./data.cjs')
const files={2:'live2d.min.js',3:'live2dcubismcore.min.js'}
const known={
  'live2dcubismcore.min.js':'425e88dbf502ae3a91c00ea8543c953effe82549490cee34af769bb0389f7d6b',
  'live2d.min.js':'e4ea1f18bdd44b65394ffd5a1bab16982e88757d45134d1bd0737c8a6b3ddd08'
}
const digest = bytes=>createHash('sha256').update(bytes).digest('hex')
const maxCore=5*1024*1024
// Live2D's versioned Cubism 5.3 endpoint. Never execute an unreviewed update.
const coreUrl='https://cubism.live2d.com/sdk-web/core/06/live2dcubismcore.min.js'
async function downloadCore(fetcher) {
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),30000)
  const chunks=[]
  let size=0
  try {
    const response=await fetcher(coreUrl,{signal:controller.signal,redirect:'error',credentials:'omit'})
    assert(response.status===200 && response.body && !response.redirected,'CORE_NETWORK')
    assert(Number(response.headers.get('content-length'))<=maxCore,'CORE_VERIFY')
    for await(const chunk of response.body){
      size+=chunk.length
      assert(size<=maxCore,'CORE_VERIFY')
      chunks.push(chunk)
    }
  }catch(err){
    if(controller.signal.aborted)throw Error('CORE_TIMEOUT')
    controller.abort()
    throw Error(err.message==='CORE_VERIFY'?'CORE_VERIFY':'CORE_NETWORK')
  }finally{clearTimeout(timeout)}
  const data=Buffer.concat(chunks)
  assert(digest(data)===known[files[3]],'CORE_VERIFY')
  return checkCore(files[3],data)
}
function checkCore(name,data) {
  assert(data.length>=16384 && data.length<=maxCore,'CORE_FILE')
  const text=data.toString('utf8')
  const tokens=name===files[2]?['Live2DModelWebGL','MotionQueueManager','Live2DMotion']:['Live2DCubismCore','csmGetVersion','csmGetMocVersion']
  assert(tokens.every(id=>text.includes(id)),'CORE_FILE')
  return {name,data,hash:digest(data)}
}
async function readCore(source) {
  const stat=await fsp.stat(source)
  assert(stat.isFile(),'CORE_FILE')
  const base=path.basename(source)
  if (Object.values(files).includes(base)) {
    assert(stat.size<=maxCore,'CORE_FILE')
    return checkCore(base,await fsp.readFile(source))
  }
  assert(/\.zip$/i.test(base) && stat.size<1024*1024*1024,'CORE_FILE')
  return new Promise((resolve,reject)=>{
    yauzl.open(source,{lazyEntries:true},(err,zip)=>{
      if(err)return reject(Error('CORE_FILE'))
      const fail=()=>{zip.close();reject(Error('CORE_FILE'))}
      if(zip.entryCount>32000)return fail()
      zip.on('error',fail)
      zip.on('end',fail)
      zip.on('entry',entry=>{
        if(!/(?:^|\/)Core\/live2dcubismcore.min.js$/.test(entry.fileName))return zip.readEntry()
        if(entry.uncompressedSize>maxCore)return fail()
        zip.openReadStream(entry,(e,stream)=>{
          if(e)return fail()
          const chunks=[]
          let size=0
          stream.on('error',fail)
          stream.on('data',chunk=>{
            size+=chunk.length
            if(size>maxCore){stream.destroy();return fail()}
            chunks.push(chunk)
          })
          stream.on('end',()=>{
            zip.close()
            try{resolve(checkCore(files[3],Buffer.concat(chunks)))}catch{fail()}
          })
        })
      })
      zip.readEntry()
    })
  })
}
function coreStore(folder,defaultPath) {
  const map=new Map()
  fs.mkdirSync(folder,{recursive:true})
  for(const name of Object.values(files)) {
    // Development SDKs must match the pin. Installed files must match their saved digest.
    for (const source of [folder,defaultPath].filter(Boolean)) {
      try {
        const filename=path.join(source,name)
        if(fs.statSync(filename).size>maxCore)continue
        const data=fs.readFileSync(filename)
        const expected=source===folder?fs.readFileSync(filename+'.sha256','utf8').trim():known[name]
        if(digest(data)===expected){map.set(name,data);break}
      }catch{}
    }
  }
  return {
    get(name){return map.get(name)},
    info(){return Object.fromEntries(Object.entries(files).map(([key,name])=>[key,map.has(name)?digest(map.get(name)).slice(0,12):'']))},
    async install({name,data,hash}) {
      assert(known[name] && digest(data)===hash,'CORE_FILE')
      const to=path.join(folder,name)
      const temporary=to+'.'+randomUUID()
      await fsp.writeFile(temporary,data,{mode:0o600,flag:'wx'})
      await fsp.rename(temporary,to)
      await fsp.writeFile(to+'.sha256',hash,{mode:0o600})
      map.set(name,data)
    }
  }
}
const mime={'.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.png':'image/png','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2','.wasm':'application/wasm'}
const policy=[
 "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
 "font-src 'self' data:", "img-src 'self' data: blob:", "media-src blob:", "connect-src 'self' blob:", "worker-src 'self' blob:",
 "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'", "object-src 'none'"
].join('; ')
function protocolHandler(dist,library,cores) {
  return async request=>{
    try {
      const url=new URL(request.url)
      if(request.method!=='GET' || url.host!=='app')throw Error()
      const parts=url.pathname.slice(1).split('/').map(decodeURIComponent)
      if(parts.some(p=>!p || p==='.' || p==='..' || /[\/\\:\x00]/.test(p)))throw Error()
      const ext=path.extname(parts.at(-1)).toLowerCase()
      let data
      if(parts[0]==='models' && parts.length>2) {
        if(!['.moc','.moc3','.json','.mtn','.png'].includes(ext))throw Error()
        const target=library.resolve(parts[1],parts.slice(2).join('/'))
        if(!target)throw Error()
        data=await fsp.readFile(target)
      } else if(parts[0]==='runtime' && parts.length===2) {
        data=cores.get(parts[1])
      } else if((parts.length===1 && parts[0]==='index.html') || (parts[0]==='assets' && mime[ext])) {
        data=await fsp.readFile(path.join(dist,...parts))
      }
      if(!data)throw Error()
      return new Response(data,{headers:{'content-type':mime[ext] || 'application/octet-stream','content-security-policy':policy,
        'x-content-type-options':'nosniff','cache-control':'no-store','referrer-policy':'no-referrer'}})
    }catch{return new Response('Not found',{status:404})}
  }
}
module.exports={coreStore,protocolHandler,readCore,downloadCore,known}
