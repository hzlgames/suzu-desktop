'use strict'

const { cap,cut,assert,limit,personas } = require('./data.cjs')
const jp = require('../resources/personas/rana.ja.json').lines
const floating = require('../resources/float.json')
const rules = require('../resources/system.json')
const browse = require('../resources/personas/browse.json')
const ui = require('../resources/ui.json')
const allowedEmotions = new Set(['neutral','happy','curious','sleepy','surprised','annoyed','shy','concerned'])
const allowedGestures = new Set(['talk','nod','wave','idle'])
const matching = [
  [/(?:窗口|屏幕|这页|页面|这张图|看得到|看得见|看我的|看看我|截图|画面)/,'cantSee','curious'],
  [/你(?:是谁|叫什么|叫啥|的名字)|自我介绍/,'who','neutral'],
  [/(?:晚安|先睡|睡觉|再见|拜拜|回见|bye)/i,'bye','sleepy','wave'],
  [/早上好|早安|早呀|^早$|おはよう/,'morning','happy','wave'],
  [/我喜欢你|好喜欢你|爱你|好可爱|真可爱|かわいい/,'like','shy'],
  [/别生气|对不起|抱歉/,'apology','neutral','nod'],
  [/谢谢|多谢|辛苦你|thank/i,'thanks','happy','nod'],
  [/好累|累了|很累|太累|困了|好困|疲倦|疲惫|没劲|熬夜|好忙/,'tired','concerned'],
  [/害怕|心烦|不开心|难过|烦死|伤心|焦虑|很烦|心情不好|想哭|好烦|糟糕|失败|孤单/,'upset','concerned'],
  [/摸摸|摸头|摸你|揉揉/,'pat','happy','nod'],
  [/抹茶|芭菲|巴菲|圣代|冰淇淋|冰激凌|matcha/i,'matcha','happy'],
  [/猫|喵|ねこ|にゃん|三花/,'cat','curious'],
  [/吉他|和弦|练琴|弹琴|弹一|琴弦|节拍|guitar/i,'guitar','curious'],
  [/乐队|排练|演出|乐团|爱音|立希|素世|高松灯|灯酱|mygo|りんぐ|ring\b/i,'band','happy'],
  [/饿了|好饿|吃饭|吃啥|吃点|想吃|吃什么/,'food','happy'],
  [/下雨|雨天|雨伞/,'rain','neutral'],
  [/开心|太好了|成功|好耶|高兴|完成了|做完了|过了|赢了/,'happy','happy','nod'],
  [/无聊|没事干|干嘛|做什么|干什么/,'bored','curious'],
  [/你好|哈喽|嗨|在吗|在嘛|hello|^hi|^乐奈|^楽奈|^らーな|^rana/i,'hello','happy','wave']
]
const lastLine = new Map()
function say(role,key) {
  const options=personas[role.id]?.lines[key]
  if(!options?.length) return {text:key==='greeting'?ui.persona.generic:'',ja:''}
  const channel=role.id+'-'+key
  const previous=lastLine.get(channel)
  let index=Math.floor(Math.random()*options.length)
  if(index===previous)index=(index+1)%options.length
  lastLine.set(channel,index)
  return {text:options[index],ja:jp[key]?.[index]||''}
}
function localReply(role,text) {
  const [,key,emotion,gesture='talk'] = matching.find(([regex])=>regex.test(text)) || [null,'fallback','neutral']
  const line=say(role,key)
  return {...line,text:line.text||ui.persona.fallback,emotion,gesture}
}
function normalizeEndpoint(raw) {
  let url
  try{url=new URL(limit(raw,1024))}catch{throw Error('BAD_URL')}
  const loopback=['127.0.0.1','[::1]','localhost'].includes(url.hostname)
  assert(url.protocol==='https:' || (loopback && url.protocol==='http:'),'BAD_URL')
  assert(!(url.username || url.password || url.search || url.hash),'BAD_URL')
  url.pathname=url.pathname.replace(/\/chat\/completions\/?$/i,'').replace(/\/+$/,'')
  return url.href.replace(/\/+$/,'')
}
function normalizeAi(input) {
  const preset=['offline','dashscope','openai','ollama','custom'].includes(input.preset)?input.preset:'offline'
  return {preset,model:limit(input.model,160),base:normalizeEndpoint(input.base),vision:input.vision===true,
    json:input.json===true,temperature:cap(input.temperature,0,1.5,0.75),history:Math.floor(cap(input.history,0,40,12))}
}
function messagesFor(role,history,text,jpeg,excerpt='',bilingual=true) {
  const exampleSource=personas[role.id]?.examples
  const sys=[role.prompt,rules.policy]
  if (exampleSource?.length)sys.push(rules.examples+'\n'+JSON.stringify(exampleSource))
  sys.push(rules.now+' '+new Date().toLocaleString('zh-CN',{hour12:false}))
  const active=role.looks.find(item=>item.id===role.active)
  if (active?.modelId!=='text') sys.push(rules.look+' '+JSON.stringify(active?.name))
  if(role.notes.length) sys.push(rules.memory+'\n'+JSON.stringify(role.notes.map(item=>item.text)))
  if(excerpt)sys.push(floating.excerptRule)
  sys.push(rules.schema)
  if(bilingual)sys.push(floating.translateSchema)
  const conversation=[{role:'system',content:sys.join('\n\n')}]
  let remaining=20000
  const recent=[]
  for(const entry of [...history].reverse()){
    // Don't inject disconnected, scripted replies as actual model context.
    if(entry.mode==='offline')continue
    if(entry.owner!==role.id)continue
    remaining-=entry.text.length
    if(remaining<0)break
    recent.unshift({role:entry.author,content:entry.text})
  }
  if (recent[0]?.role==='assistant')recent.shift()
  conversation.push(...recent)
  const input=excerpt?JSON.stringify({question:text,excerpt}):text
  const content=jpeg?[{type:'text',text:input},{type:'image_url',image_url:{url:'data:image/jpeg;base64,'+jpeg.toString('base64')}}]:input
  conversation.push({role:'user',content})
  return conversation
}
// Automatic requests never bring back private notes, chat history or screenshots.
function ambientMessages(role,excerpt,bilingual){
  const sys=[role.prompt,rules.policy,browse.ambientRule]
  if(excerpt.includes('bilibili.com'))sys.push(browse.windowSafe)
  if(role.id==='rana')sys.push(browse.ambientRana)
  if(bilingual)sys.push(browse.bilingualRule)
  return [{role:'system',content:sys.join('\n\n')},{role:'user',content:JSON.stringify({excerpt})}]
}
function unpack(content,ambient=false) {
  const str=cut(content,50000).replace(/^<think>[\s\S]*?<\/think>\s*/,'').replace(/^```(?:json)?\s*|\s*```$/gi,'').trim()
  assert(str,'BAD_REPLY')
  let data
  try{data=JSON.parse(str)}catch{
    if(ambient)return null
    if(str.startsWith('{') || str.startsWith('['))throw Error('BAD_REPLY')
    data={text:str}
  }
  if(ambient && (data?.speak!==true || typeof data.text!=='string' || !data.text.trim() || data.text.length>96 ||
    data.ja?.length>130 || /(?:https?:\/\/|[\r\n]|<\w+>|\bsk-[\w-]{8,})/i.test(data.text+' '+(data.ja||''))))return null
  const text=cut(typeof data==='string'?data:data?.text,12000)
  assert(text,'BAD_REPLY')
  return {text,ja:cut(data?.ja,2400),emotion:allowedEmotions.has(data.emotion)?data.emotion:'neutral',gesture:allowedGestures.has(data.gesture)?data.gesture:'talk'}
}
function preview(text) {
  const input=text.trimStart()
  if (!input || input.startsWith('<think>'))return ''
  if (!/^[{`\[]/.test(input))return cut(input,12000)
  const match=/"text"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(input)
  if (!match)return ''
  try{return JSON.parse('"'+match[1]+'"').slice(0,12000)}catch{return ''}
}
async function decodeResponse(response,onPreview) {
  const isSSE=response.headers.get('content-type')?.includes('text/event-stream')
  const decoder=new TextDecoder()
  let raw='',size=0,result='',last=0
  function processLine(s) {
    if(!s.startsWith('data:'))return
    const value=s.slice(5).trim()
    if(!value || value==='[DONE]')return
    let parsed
    try{parsed=JSON.parse(value)}catch{throw Error('BAD_REPLY')}
    if(parsed.error)throw Error('HTTP')
    const chunk=parsed.choices?.[0]?.delta?.content
    if(typeof chunk!=='string')return
    result+=chunk
    assert(result.length<=50000,'LIMIT')
    if(onPreview && Date.now()-last>55) {
      const text=preview(result)
      if(text)onPreview(text)
      last=Date.now()
    }
  }
  assert(response.body,'BAD_REPLY')
  for await (const bytes of response.body) {
    size+=bytes.length
    assert(size<4*1024*1024,'LIMIT')
    raw+=decoder.decode(bytes,{stream:true})
    if (isSSE) {
      const lines=raw.split('\n')
      raw=lines.pop()
      lines.forEach(processLine)
    }
  }
  raw+=decoder.decode()
  if (isSSE) {processLine(raw);return result}
  let packet
  try{packet=JSON.parse(raw)}catch{throw Error('BAD_REPLY')}
  const content=packet?.choices?.[0]?.message?.content
  assert(typeof content==='string' && content.trim(),'BAD_REPLY')
  return content
}

async function ask({ai,key,messages,signal,onPreview,test=false,ambient=false}) {
  assert(ai.preset!=='offline','OFFLINE')
  const url=new URL(normalizeEndpoint(ai.base)+'/chat/completions')
  assert(key || ['localhost','127.0.0.1','[::1]'].includes(url.hostname),'NO_KEY')
  const headers={'Content-Type':'application/json'}
  if (key) headers.Authorization='Bearer '+key
  const payload={model:ai.model,messages,stream:!test}
  if (ai.json && !test) payload.response_format={type:'json_object'}
  if (ai.preset==='dashscope' && /^qwen/i.test(ai.model)) payload.enable_thinking=false
  if (ai.preset!=='openai' || !/^(gpt-[56]|o[1-9])/i.test(ai.model)) {
    payload.temperature=ai.temperature
    payload.max_tokens=test?64:ambient?360:1600
  } else {
    payload.max_completion_tokens=test?192:ambient?800:2000
  }
  const timeout=AbortSignal.timeout(test?35000:ambient?22000:120000)
  const abort=signal?AbortSignal.any([signal,timeout]):timeout
  try {
    const response=await fetch(url,{method:'POST',body:JSON.stringify(payload),headers,redirect:'error',signal:abort})
    if (!response.ok) {
      await response.body?.cancel()
      throw Error([401,403].includes(response.status)?'AUTH':response.status===429?'RATE':'HTTP '+response.status)
    }
    const content=await decodeResponse(response,onPreview)
    if(test){assert(content?.trim(),'BAD_REPLY');return true}
    return unpack(content,ambient)
  } catch(error) {
    if (signal?.aborted)throw Error('CANCEL')
    if (timeout.aborted)throw Error('TIMEOUT')
    if (/^(AUTH|RATE|BAD_REPLY|HTTP(?: \d+)?|LIMIT)$/.test(error.message))throw error
    throw Error('NET')
  }
}
module.exports={normalizeEndpoint,normalizeAi,messagesFor,ambientMessages,unpack,preview,ask,decodeResponse,localReply,say}
