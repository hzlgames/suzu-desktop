'use strict'
const {parseHeaders}=require('./dialogue.cjs')
const {assert,cap,cut}=require('./data.cjs')
const {banks}=require('./personas.cjs')
const defaults=require('../resources/voice.json')

const fields=new Set(['text','character','voice','language','style','speed','emotion','model'])
const object=v=>!!v && typeof v==='object' && !Array.isArray(v)
const maxAudio=6*1024*1024
const flag=(value,base)=>typeof value==='boolean'?value:base
const bound=(v,length)=>{assert(typeof v==='string' && v.length<=length,'语音配置太长或不完整。');return v.trim()}
function address(value){
  let url
  try{url=new URL(bound(value,1024))}catch{throw Error('请填写完整的语音接口地址。')}
  const local=['127.0.0.1','localhost','[::1]'].includes(url.hostname)
  assert((url.protocol==='https:' || (local && url.protocol==='http:')) && !url.username && !url.password && !url.search && !url.hash,
    '远程语音须使用 HTTPS。请将参数放进请求模板，密钥单独填写。')
  return {url,local}
}
function template(raw,values,method){
  let data
  try{data=JSON.parse(raw)}catch{throw Error('请求模板需要是有效的 JSON。')}
  assert(object(data) && raw.includes('{{text}}'),'模板必须是包含 {{text}} 的 JSON 对象。')
  function replace(value,depth){
    assert(depth<12,'模板嵌套层数太多。')
    if(Array.isArray(value))return value.map(v=>replace(v,depth+1))
    if(object(value))return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replace(v,depth+1)]))
    if(typeof value!=='string')return value
    if(value==='{{speed}}')return values.speed
    return value.replace(/\{\{(\w+)\}\}/g,(_,key)=>{
      assert(fields.has(key),'模板里有未知变量。')
      return values[key]??''
    })
  }
  const result=replace(data,0)
  if(method==='GET')assert(Object.values(result).every(v=>typeof v!=='object'),'GET 参数仅支持单层键值。')
  return result
}
function config(input,role='rana',installed=false){
  const known=Object.hasOwn(banks,role)
  const localDefault=!known && !input?.provider?{provider:'system',mode:'live',language:'zh',style:'neutral'}:{}
  const src={...defaults,style:banks[role]?.style||'neutral',...localDefault,...input}
  const style=['neutral','soft','deadpan'].includes(src.style)?src.style:'deadpan'
  const provider=['custom','gpt','system','suzu'].includes(src.provider)?src.provider:'system'
  assert(provider!=='suzu' || known,'此语音服务需要当前角色已导入对应的语音模板。请为当前角色选择系统音色或其他服务。')
  const system=provider==='system'
  const {url,local}=system?{url:{href:''},local:true}:address(src.endpoint)
  const method=provider!=='suzu' && src.method==='GET'?'GET':'POST'
  const body=system?'':bound(src.body,12000),response=system?'':bound(src.response,160)
  const language=src.language==='zh'?'zh':'ja'
  const mode=src.mode==='pack'?'pack':src.mode==='live'||!known||language!=='ja'?'live':'hybrid'
  if(!system && provider!=='suzu'){
    template(body,{},method)
    assert(!response || /^[\w-]+(?:\.[\w-]+)*$/.test(response),'请填写音频的 JSON 字段路径。')
  }
  const enabled=flag(input?.enabled,installed && known)
  const remote=src.remote===true && !local
  assert(local || remote || mode==='pack' || !enabled,'请先确认允许将角色台词发送至该语音服务。')
  const character=provider==='suzu'||system?role:cut(src.character,96)
  const voice=provider==='suzu'?character:cut(src.voice,160)
  return {enabled,mode,language,style,provider,endpoint:url.href,remote,character,voice,model:system?'':cut(src.model,160),
    method,body,response,volume:Math.round(cap(src.volume,0,100,80)),speed:Math.round(cap(src.speed,.75,1.35,1)*100)/100,
    timeout:Math.round(cap(src.timeout,3,60,18)),lips:flag(src.lips,true),
    interaction:flag(src.interaction,true),reply:flag(src.reply,true),companion:flag(src.companion,true)}
}
async function bytes(response,limit){
  const result=[]
  let total=0
  assert(response.body,'语音服务没有返回音频。')
  for await(const part of response.body){
    total+=part.length
    assert(total<=limit,'语音文件太大。')
    result.push(part)
  }
  return Buffer.concat(result)
}
function format(b){
  const header=b.toString('latin1',0,12)
  if(header.startsWith('RIFF') && header.endsWith('WAVE') && b.length>44)return 'audio/wav'
  if(header.startsWith('OggS'))return 'audio/ogg'
  if(header.startsWith('fLaC'))return 'audio/flac'
  if(header.startsWith('ID3') || (b[0]===255 && (b[1]&224)===224))return 'audio/mpeg'
  if(header.slice(4,8)==='ftyp')return 'audio/mp4'
  if(b[0]===26 && b[1]===69 && b[2]===223 && b[3]===163)return 'audio/webm'
  throw Error('无法识别音频。请检查响应格式或 Base64 字段路径。')
}
function normalizeAuth(key='',headers=''){
  key=bound(key,4096)
  assert(/^[\x20-\x7e]*$/.test(key),'密钥格式不正确。')
  headers=bound(headers,16000)
  const extra=parseHeaders(headers)
  assert(!Object.keys(extra).some(k=>['origin','cookie','referer','content-type','accept-encoding'].includes(k)),'HEADERS')
  return {key,headers}
}
async function request(cfg,text,emotion,auth,signal){
  assert(cfg.provider!=='system','INVALID')
  const {url,local}=address(cfg.endpoint)
  assert(local || cfg.remote,'请先允许将台词发送到此地址。')
  const custom=cfg.provider!=='suzu'
  const params={text,character:cfg.character,language:cfg.language,style:cfg.style,speed:cfg.speed}
  const data=custom?template(cfg.body,{...params,voice:cfg.voice,model:cfg.model,emotion},cfg.method):params
  const headers=custom?parseHeaders(auth.headers):{}
  if(custom)for(const key of Object.keys(headers))headers[key]=headers[key].replaceAll('{{key}}',()=>auth.key)
  if(auth.key && !auth.headers.includes('{{key}}') && !headers.authorization)headers.authorization='Bearer '+auth.key
  const init={method:cfg.method,headers,signal,redirect:'error',credentials:'omit'}
  if(cfg.method==='GET'){
    for(const [k,v] of Object.entries(data))url.searchParams.set(k,String(v))
  }else{
    init.body=JSON.stringify(data)
    headers['content-type']='application/json'
  }
  let response
  try{response=await fetch(url,init)}catch{throw Error('连接语音服务失败，请检查服务是否已启动和接口地址。')}
  if(!response.ok){
    await response.body?.cancel().catch(()=>{})
    if(response.status===429)throw Error('语音请求太频繁，请稍后再试。')
    if([401,403].includes(response.status))throw Error('语音服务拒绝访问，请检查密钥。')
    throw Error('语音服务返回 HTTP '+response.status+'，请检查语言、角色及请求模板。')
  }
  let audio
  if(custom && cfg.response){
    try{
      const raw=await bytes(response,maxAudio*1.5)
      let v=JSON.parse(raw.toString())
      for(const k of cfg.response.split('.'))v=Object.hasOwn(v,k)?v[k]:null
      audio=Buffer.from(v.replace(/^data:audio\/[^,]+;base64,/,''),'base64')
    }catch{throw Error('没有找到指定的 Base64 音频字段。')}
  }else audio=await bytes(response,maxAudio)
  assert(audio.length<=maxAudio,'语音文件太大。')
  return {bytes:audio,type:format(audio),source:'live',rate:1}
}
module.exports={config,request,format,normalizeAuth,address}
