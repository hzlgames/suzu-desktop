'use strict'
const {collectionOf}=require('./collections.cjs')

const { cap,cut,assert,limit,personas } = require('./data.cjs')
const {defaultTimeout}=require('./attention.cjs')
const {banks}=require('./personas.cjs')
const {interactionLines}=require('./lines.cjs')
const floating = require('../resources/float.json')
const rules = require('../resources/system.json')
const browse = require('../resources/personas/browse.json')
const ui = require('../resources/ui.json')
const doubao = require('../resources/doubao.json')
const formats=require('../resources/formats.json')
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
  [/抹茶|芭菲|巴菲|茶そば|荞麦面|圣代|冰淇淋|冰激凌|matcha/i,'matcha','happy'],
  [/猫|喵|ねこ|にゃん|三花/,'cat','curious'],
  [/吉他|架子鼓|鼓棒|贝斯|编曲|和弦|练琴|弹琴|弹一|弹两|琴弦|节拍|效果器|拨片|guitar/i,'guitar','curious'],
  [/乐队|排练|演出|乐团|乐奈|楽奈|爱音|立希|爽世|素世|高松灯|灯酱|mygo|りんぐ|ring\b/i,'band','happy'],
  [/饿了|好饿|吃饭|吃啥|吃点|想吃|吃什么/,'food','happy'],
  [/下雨|雨天|雨伞/,'rain','neutral'],
  [/开心|太好了|成功|好耶|高兴|完成了|做完了|过了|赢了/,'happy','happy','nod'],
  [/无聊|没事干|干嘛|做什么|干什么/,'bored','curious'],
  [/你好|哈喽|嗨|在吗|在嘛|hello|^hi/i,'hello','happy','wave']
]
const interests={
  tomori:[[/石头|石子|石ころ/,'stones'],[/企鹅|收藏|收集/,'collection'],[/星空|星星|天文/,'stars'],[/笔记本|写字|写词/,'words']],
  anon:[[/发型|化妆|口红|美妆/,'beauty'],[/自拍|相机|合照/,'photo'],[/穿搭|搭配|衣服/,'outfit'],[/午饭|午餐/,'lunch']],
  soyo:[[/红茶|茶杯|泡茶/,'tea'],[/香薰|香气|香氛/,'aroma'],[/贝斯|低音/,'bass'],[/做饭|厨房|料理/,'kitchen']],
  taki:[[/熊猫|パンダ/,'pandas'],[/鼓棒|架子鼓|打鼓/,'drums'],[/编曲|作曲|音轨/,'arranging'],[/打工|咖啡/,'ring']]
}
const lastLine = new Map()
function say(role,key,options=interactionLines(role)[key]) {
  if(!options?.length) return {text:key==='greeting'?ui.persona.generic:'',ja:''}
  const channel=role.id+'-'+key
  const previous=lastLine.get(channel)
  let index=Math.floor(Math.random()*options.length)
  if(index===previous)index=(index+1)%options.length
  lastLine.set(channel,index)
  return options[index]
}
function localReply(role,text) {
  const name=text.trim().replace(/[！!?？。.～~]+$/u,'').toLowerCase()
  const collection=collectionOf(role)
  const aliases={rana:['乐奈','楽奈','らーな'],tomori:['灯','燈','灯酱','ともり'],anon:['爱音','愛音','あのん'],soyo:['爽世','素世','そよ'],taki:['立希','たき']}
  if(name && (name===role.name?.toLowerCase() || name===collection || aliases[collection]?.includes(name))){
    return {...say(role,'hello'),emotion:'happy',gesture:'wave'}
  }
  const topic=interests[collection]?.find(([pattern])=>pattern.test(text))?.[1]
  if(topic && banks[collection]?.smalltalk[topic] && !/没劲|难过|好累|害怕|伤心|心烦/.test(text)){
    return say(role,topic,banks[collection].smalltalk[topic])
  }
  const [,key,emotion,gesture='talk'] = matching.find(([regex])=>regex.test(text)) || [null,'fallback','neutral']
  let line=say(role,key)
  if(!line.text)line=say(role,'fallback')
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
function endpointFor(ai) {
  const base=normalizeEndpoint(ai.base)
  if(ai.preset==='doubao')assert(base===doubao.base,'BAD_URL')
  return base
}
function defaultThinking(style) {
  return style==='deepseek'?'low':['dashscope','doubao'].includes(style)?'off':'auto'
}
// Use the same Chat Completions wire format for every role and request type.
function outputMode(ai) {
  const preset=formats[ai.preset]
  const output=ai.output??'auto'
  assert(preset && ['auto','prompt','json_object','json_schema'].includes(output),'INVALID')
  assert(output!=='json_schema'||preset.schema,'FORMAT')
  if(output!=='auto')return output
  const level=ai.thinking??defaultThinking(ai.preset)
  return preset[level==='off'?'normal':'thinking']
}
function normalizeAi(input) {
  const preset=['offline','doubao','dashscope','deepseek','openai','ollama','custom'].includes(input.preset)?input.preset:'offline'
  const protocol=preset==='custom' && ['deepseek','dashscope'].includes(input.protocol)?input.protocol:'openai'
  const style=preset==='custom'?protocol:preset
  const levels=style==='deepseek'?['low','high','max']:style==='dashscope'?['on']:style==='doubao'?['low','medium','high']:['low','medium','high','xhigh']
  const thinking=input.thinking??defaultThinking(style)
  assert(['auto','off',...levels].includes(thinking),'INVALID')
  const output=input.output??'auto'
  outputMode({preset,thinking,output})
  const offline=preset==='offline'
  return {preset,thinking,...(preset==='custom'?{protocol}:{}),model:offline?'':limit(input.model,160),base:offline?'':endpointFor(input),vision:input.vision===true,
    output,temperature:cap(input.temperature,0,1.5,preset==='doubao'?doubao.temperature:0.75),history:Math.floor(cap(input.history,0,40,12))}
}
function personaContext(role,ambient=false) {
  const sys=[role.prompt,rules.policy]
  const examples=personas[collectionOf(role)]?.examples
  if(examples?.length)sys.push((ambient?browse.ambientExamples:rules.examples)+'\n'+JSON.stringify(examples))
  if(role.notes?.length){
    if(ambient)sys.push(browse.memoryRule)
    sys.push(rules.memory+'\n'+JSON.stringify(role.notes.map(item=>item.text)))
  }
  return sys
}
function messagesFor(role,history,text,jpeg,excerpt='',bilingual=true,ai={}) {
  // Keep examples and assistant history consistent with the requested shape.
  const sys=personaContext(role)
  sys.push(rules.now+' '+new Date().toLocaleString('zh-CN',{hour12:false}))
  const active=role.looks.find(item=>item.id===role.active)
  if (active?.modelId!=='text') sys.push(rules.look+' '+JSON.stringify(active?.name))
  if(excerpt)sys.push(floating.excerptRule)
  if(excerpt && jpeg)sys.push(browse.webVision)
  sys.push(rules.schema)
  if(bilingual)sys.push(floating.translateSchema)
  sys.push(bilingual?rules.replyPair:rules.replySingle)
  const conversation=[{role:'system',content:sys.join('\n\n')}]
  let remaining=20000
  const recent=[]
  for(const entry of [...history].reverse()){
    // Don't inject disconnected, scripted replies as actual model context.
    if(entry.mode==='offline')continue
    if(entry.owner!==role.id)continue
    let content=entry.text
    if(entry.author==='assistant'){
      const reply={text:entry.text}
      if(bilingual && entry.ja)reply.ja=entry.ja
      if(allowedEmotions.has(entry.emotion))reply.emotion=entry.emotion
      content=JSON.stringify(reply)
    }
    remaining-=content.length
    if(remaining<0)break
    recent.unshift({role:entry.author,content})
  }
  if (recent[0]?.role==='assistant')recent.shift()
  conversation.push(...recent)
  const input=excerpt?JSON.stringify({question:text,excerpt}):text
  const content=jpeg?[{type:'text',text:input},{type:'image_url',image_url:{url:'data:image/jpeg;base64,'+jpeg.toString('base64')}}]:input
  conversation.push({role:'user',content})
  return conversation
}
// Keep concrete examples even when the user turns off API-level JSON mode.
function addCompanionFormat(sys,bilingual,asideOnly=false){
  const examples=[
    {speak:true,kind:'scene',anchor:'雨滴落在窗沿',text:'这几下，刚好四拍。',ja:'今の、ちょうど四拍。',emotion:'curious',gesture:'nod'},
    {speak:true,kind:'aside',anchor:'',text:'橡皮又跑到口袋底下了。',ja:'消しゴム、またポケットの底にあった。',emotion:'neutral',gesture:'idle'}
  ]
  sys.push('只参考下面的 JSON 格式，不沿用例子里的内容或表情。只返回一个对象，填齐所有字段。')
  for(const example of examples){
    if(asideOnly && example.kind!=='aside')continue
    if(!bilingual)delete example.ja
    sys.push(JSON.stringify(example))
  }
}
function strictFormat({test,ambient,allowAside,bilingual,asideOnly}){
  const properties=test?{text:{type:'string'}}:{
    ...(ambient?{speak:allowAside?{type:'boolean',enum:[true]}:{type:'boolean'}}:{}),
    ...(ambient && allowAside?{kind:{type:'string',enum:asideOnly?['aside']:['scene','aside']}}:{}),
    ...(ambient?{anchor:asideOnly?{type:'string',enum:['']}:{type:'string'}}:{}),
    text:{type:'string'},
    ...(bilingual?{ja:{type:'string'}}:{}),
    emotion:{type:'string',enum:[...allowedEmotions]},
    gesture:{type:'string',enum:[...allowedGestures]}
  }
  const schema={type:'object',properties,required:Object.keys(properties),additionalProperties:false}
  const name=test?'suzu_test':ambient?'suzu_companion':'suzu_chat'
  return {type:'json_schema',json_schema:{name,strict:true,schema}}
}
// Role context and one approved observation. Never load chat or prior frames.
function ambientMessages(role,excerpt,bilingual,scene,idea=''){
  const sys=personaContext(role,true)
  const key=collectionOf(role),bank=banks[key]
  if(key)sys.push(bank.ambient||browse.ambientMember,scene?.jpeg?browse.ranaVision:browse.ranaWeb)
  else sys.push(scene?.jpeg?browse.visionRule:browse.ambientRule)
  if(!scene?.jpeg && excerpt.includes('bilibili.com'))sys.push(browse.windowSafe)
  if(scene?.web && scene.jpeg)sys.push(browse.webVision)
  else if(scene && Object.hasOwn(browse.focusRules,scene.focus))sys.push(browse.focusRules[scene.focus])
  if(scene?.continuing && scene.jpeg)sys.push(key?browse.ranaContinuing:browse.continuing)
  if(key){
    sys.push(scene?.invited?browse.ranaInvite:browse.quietRana)
    sys.push(browse.emotionGuide,browse.ranaSchema)
  }else if(scene?.invited)sys.push(browse.inviteRule)
  if(bilingual)sys.push(bank?.bilingual||browse.bilingualRule)
  if(key && idea)sys.push(browse.asideHint+idea)
  if(key)addCompanionFormat(sys,bilingual)
  const text=JSON.stringify({excerpt,...(scene?.jpeg?{application:scene.app}:{})})
  const content=scene?.jpeg?[{type:'text',text},{type:'image_url',image_url:{url:'data:image/jpeg;base64,'+scene.jpeg.toString('base64')}}]:text
  return [{role:'system',content:sys.join('\n\n')},{role:'user',content}]
}
// A compatibility retry for models that return the old silence flag or a
// duplicate. Never include an observation, personal notes or chat in this turn.
function asideMessages(role,bilingual,idea){
  const sys=personaContext({...role,notes:[]},true)
  sys.push(browse.asideOnly,browse.emotionGuide,browse.ranaSchema)
  if(bilingual)sys.push(banks[collectionOf(role)]?.bilingual||browse.bilingualRule)
  addCompanionFormat(sys,bilingual,true)
  return [{role:'system',content:sys.join('\n\n')},{role:'user',content:JSON.stringify({idea})}]
}
function unpack(content,ambient=false,source,image=false,allowAside=false) {
  const str=cut(content,50000).replace(/^<think>[\s\S]*?<\/think>\s*/,'').replace(/^```(?:json)?\s*|\s*```$/gi,'').trim()
  assert(str,'BAD_REPLY')
  let data
  try{data=JSON.parse(str)}catch{
    if(ambient){if(source!==undefined)throw Error('BAD_REPLY');return null}
    if(str.startsWith('{') || str.startsWith('['))throw Error('BAD_REPLY')
    data={text:str}
  }
  const aside=ambient && data?.kind==='aside'
  if(aside && (!allowAside || data.anchor!==''))return null
  if(ambient && source!==undefined){
    if(data?.speak===false)return null
    assert(data?.speak===true && typeof data.text==='string' && data.text.trim(),'BAD_REPLY')
    if(!aside && (image || data.kind==='scene') && !cut(data.anchor,120))return null
    if(!aside && !image && data.anchor!=null){
      const anchor=cut(data.anchor,120)
      if(!anchor || !source.includes(anchor))return null
    }
    if(data.ja!=null && typeof data.ja!=='string')return null
    // A self-contained thought cannot claim to see an interface. An aside
    // must not become a way around the screenshot's evidence requirement.
    if(aside && /屏幕|画面|截图|光标|文件夹|浏览器|网页|加载|按钮|菜单|パソコンの画面|スクショ|カーソル|ボタン|読み込み|フォルダ|メニュー/.test(data.text+(data.ja||'')))return null
    if(/(?:\bBearer\s+|[\w.+-]+@[\w.-]+\.\w+|(?:密码|验证码|密钥|api.key)\s*[:：]|\d{11,})/i.test(data.text+' '+(data.ja||'')))return null
  }
  if(ambient && (data?.speak!==true || typeof data.text!=='string' || !data.text.trim() || data.text.length>96 ||
    data.ja?.length>130 || /(?:https?:\/\/|[\r\n]|<\w+>|\bsk-[\w-]{8,})/i.test(data.text+' '+(data.ja||''))))return null
  const text=cut(typeof data==='string'?data:data?.text,12000)
  assert(text,'BAD_REPLY')
  return {text,ja:cut(data?.ja,2400),emotion:allowedEmotions.has(data.emotion)?data.emotion:'neutral',gesture:allowedGestures.has(data.gesture)?data.gesture:'talk',...(aside?{kind:'aside'}:{})}
}
function preview(text) {
  const input=text.trimStart()
  if (!input || '<think>'.startsWith(input) || input.startsWith('<think>'))return ''
  if (!/^[{`\[]/.test(input))return cut(input,12000)
  const match=/"text"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(input)
  if (!match)return ''
  try{return JSON.parse('"'+match[1]+'"').slice(0,12000)}catch{return ''}
}
async function decodeResponse(response,onPreview) {
  const isSSE=response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')
  const decoder=new TextDecoder()
  let raw='',size=0,result='',last=0,done=false
  function checkFinish(choice) {
    if(choice?.finish_reason==='length')throw Error('REPLY_TRUNCATED')
    if(choice?.finish_reason==='content_filter')throw Error('REPLY_FILTERED')
    if(choice?.finish_reason==='insufficient_system_resource')throw Error('HTTP')
  }
  function processLine(s) {
    if(done || !s.startsWith('data:'))return
    const value=s.slice(5).trim()
    if(!value)return
    if(value==='[DONE]'){done=true;return}
    let parsed
    try{parsed=JSON.parse(value)}catch{throw Error('BAD_REPLY')}
    assert(parsed && typeof parsed==='object','BAD_REPLY')
    if(parsed.error)throw Error('HTTP')
    const choice=parsed.choices?.[0]
    checkFinish(choice)
    const chunk=choice?.delta?.content??choice?.message?.content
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
      if(done)break
    }
  }
  raw+=decoder.decode()
  if (isSSE) {
    processLine(raw)
    assert(result.trim(),'REPLY_EMPTY')
    return result
  }
  let packet
  try{packet=JSON.parse(raw)}catch{throw Error('BAD_REPLY')}
  if(packet?.error)throw Error('HTTP')
  const choice=packet?.choices?.[0]
  checkFinish(choice)
  const content=choice?.message?.content
  assert(typeof content==='string' || content===null,'BAD_REPLY')
  assert(content?.trim(),'REPLY_EMPTY')
  return content
}

function parseHeaders(raw) {
  assert(typeof raw==='string' && raw.length<=16384,'HEADERS')
  const fields=Object.create(null)
  for(const line of raw.split(/\r?\n/)){
    if(!line.trim())continue
    const i=line.indexOf(':')
    const name=line.slice(0,i).trim().toLowerCase(),value=line.slice(i+1).trim()
    assert(i>0 && /^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(name) && /^[\x20-\x7e]+$/.test(value) &&
      !/^(host|connection|content-length|transfer-encoding|upgrade|expect|trailer|keep-alive|proxy-.*|__proto__)$/.test(name) &&
      !Object.hasOwn(fields,name),'HEADERS')
    fields[name]=value
  }
  return fields
}
async function ask({ai,key,headerText='',messages,signal,onPreview,onProgress,test=false,ambient=false,allowAside=false,bilingual=true,asideOnly=false}) {
  assert(ai.preset!=='offline','OFFLINE')
  const url=new URL(endpointFor(ai)+'/chat/completions')
  const extra=ai.preset==='custom'?parseHeaders(headerText):{}
  assert(key || Object.keys(extra).length || ['localhost','127.0.0.1','[::1]'].includes(url.hostname),'NO_KEY')
  const headers={'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{}),...extra}
  const format=outputMode(ai)
  const payload={model:limit(ai.model,160),messages,stream:!test}
  if(test)payload.messages=[{role:'user',content:format==='prompt'?ui.connect.testMsg:ui.connect.testJSON}]
  if(format==='json_schema')payload.response_format=strictFormat({test,ambient,allowAside,bilingual,asideOnly})
  if(format==='json_object')payload.response_format={type:'json_object'}
  const style=ai.preset==='custom'?ai.protocol:ai.preset
  const level=ai.thinking??defaultThinking(style)
  if(style==='doubao')payload.top_p=doubao.topP
  const enabled=level!=='off' && level!=='auto'
  if(level!=='auto'){
    if(style==='dashscope')payload.enable_thinking=enabled
    else if(style==='deepseek' || style==='doubao'){
      payload.thinking={type:enabled?'enabled':'disabled'}
      if(enabled)payload.reasoning_effort=level
    }else payload.reasoning_effort=enabled?level:'none'
  }
  if (ai.preset!=='openai' || !/^(gpt-[56]|o[1-9])/i.test(ai.model)) {
    payload.temperature=ai.temperature
    payload.max_tokens=test?64:ambient?360:1600
  } else {
    payload.max_completion_tokens=test?192:ambient?800:2000
  }
  const input=messages.at(-1)?.content
  const image=Array.isArray(input) && input.some(part=>part.type==='image_url')
  const budget=payload.max_completion_tokens?'max_completion_tokens':'max_tokens'
  if(enabled || (style==='deepseek' || style==='doubao') && level==='auto'){
    const intensive=['high','max','xhigh'].includes(level)
    payload[budget]=(test || ambient)?2048:intensive?8192:4096
    if(style==='deepseek')delete payload.temperature
  }else if(image && style==='deepseek')payload[budget]=4096
  const timeout=AbortSignal.timeout(test?60000:ambient?defaultTimeout:120000)
  const abort=signal?AbortSignal.any([signal,timeout]):timeout
  try {
    onProgress?.('connecting')
    const response=await fetch(url,{method:'POST',body:JSON.stringify(payload),headers,redirect:'error',signal:abort})
    if (!response.ok) {
      await response.body?.cancel()
      if(style==='doubao' && [403,404].includes(response.status))throw Error('ARK_ACCESS')
      throw Error([401,403].includes(response.status)?'AUTH':response.status===429?'RATE':'HTTP '+response.status)
    }
    onProgress?.('generating')
    const content=await decodeResponse(response,onPreview)
    if(test){
      assert(content?.trim(),'BAD_REPLY')
      if(format!=='prompt'){
        let result
        try{result=JSON.parse(content)}catch{throw Error('FORMAT')}
        assert(typeof result?.text==='string' && result.text.trim(),'FORMAT')
        if(format==='json_schema')assert(Object.keys(result).length===1,'FORMAT')
      }
      return true
    }
    const source=ambient?(JSON.parse(image?input.find(p=>p.type==='text')?.text:input).excerpt??''):undefined
    return unpack(content,ambient,source,image,allowAside)
  } catch(error) {
    if (signal?.aborted)throw Error('CANCEL')
    if (timeout.aborted)throw Error('TIMEOUT')
    if (/^(AUTH|ARK_ACCESS|FORMAT|RATE|BAD_REPLY|REPLY_EMPTY|REPLY_TRUNCATED|REPLY_FILTERED|HTTP(?: \d+)?|LIMIT)$/.test(error.message))throw error
    throw Error('NET')
  }
}
module.exports={outputMode,parseHeaders,normalizeEndpoint,normalizeAi,messagesFor,ambientMessages,asideMessages,unpack,preview,ask,decodeResponse,localReply,say}
