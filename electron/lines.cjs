'use strict'
const {collectionOf}=require('./collections.cjs')
// A line is always a pair. Replacing its Chinese half never leaves an old voice line attached.
const {banks}=require('./personas.cjs')
const base={
  greeting:['你好，我是{NAME}。今天一起做点什么？','こんにちは、{NAME}だよ。今日は何しようか？'],
  who:['我是{NAME}，在这里陪你。','{NAME}だよ。ここにいるよ。'],
  hello:['嗯，我在听。','うん、聞いてるよ。'],tap:['怎么啦？','どうしたの？'],pat:['轻一点呀。','やさしくね。'],
  drag:['要去哪里？','どこに行くの？'],drop:['这里就好。','ここでいいよ。'],repeat:['听见啦，听见啦。','聞こえてるって。'],
  change:['换好了，怎么样？','着替えたよ。どうかな？'],idle:['伸个懒腰，歇一会儿吧。','伸びをして、ちょっと休もうよ。'],
  late:['已经这么晚了呀。','もうこんな時間だね。'],wake:['嗯？我醒了。','ん？ 起きたよ。'],sleep:['我眯一会儿。','少しだけ眠るね。'],
  thanks:['不客气。','どういたしまして。'],bye:['那，回头见。','じゃあ、またね。'],morning:['早呀，睡得好吗？','おはよう、よく眠れた？'],
  tired:['先歇一下吧，我还在。','少し休もうよ。そばにいるから。'],upset:['想说的话，我听着呢。','話したくなったら、聞くよ。'],
  happy:['太好了！','やったね！'],cantSee:['我现在看不到画面。','今は画面が見えないよ。'],
  fallback:['离线时我只会说几句。想多聊聊，可以去「AI 配置」选个模型。','今はオフラインだよ。もっと話すにはAIを設定してね。']
}
const editable=['greeting','hello','pat','tap','change','idle','drag','drop','sleep','wake','late','repeat','fallback']
function cleanLines(value){
  const lines={}
  for(const key of editable){
    const item=value?.[key]
    if(typeof item?.text!=='string'||!item.text.trim())continue
    lines[key]={text:item.text.trim().slice(0,180),ja:typeof item.ja==='string'?item.ja.trim().slice(0,240):''}
  }
  return lines
}
function interactionLines(role){
  const prefs=cleanLines(role.lines)
  const stock=banks[collectionOf(role)]?.stock
  const entries=stock?{...stock}:Object.fromEntries(Object.entries(base).map(([key,[text,ja]])=>[key,[{text,ja}]]))
  for(const [key,v] of Object.entries(prefs))entries[key]=[v]
  for(const [key,items] of Object.entries(entries)){
    if(items.length===1)entries[key]=items.map(({text,ja})=>({
      text:text.replaceAll('{NAME}',()=>role.name||''),ja:ja.replaceAll('{NAME}',()=>role.name||'')
    }))
  }
  return entries
}
module.exports={cleanLines,interactionLines}
