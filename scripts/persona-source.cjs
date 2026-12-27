'use strict'
// Optional sample data for local authoring and tests. This module and the
// five speakers' files are outside the packaged application dependency graph.
const extra=require('../resources/personas/companion.json')
function bundle(persona,japanese,smalltalk,style,suggestions){
  return {persona,japanese:japanese.lines,smalltalk,style,suggestions}
}
const source={
  rana:bundle(require('../resources/personas/rana.json'),require('../resources/personas/rana.ja.json'),
    require('../resources/personas/rana.smalltalk.json'),'deadpan',["这儿有抹茶芭菲，吃吗", "手痒了？弹两段听听", "街角那只三花猫又来了"]),
  tomori:bundle(require('../resources/personas/tomori.json'),require('../resources/personas/tomori.ja.json'),
    require('../resources/personas/tomori.smalltalk.json'),'soft',['你捡到了什么石头？','星星看得清吗？','今天排练得怎么样？']),
  anon:bundle(require('../resources/personas/anon.json'),require('../resources/personas/anon.ja.json'),
    require('../resources/personas/anon.smalltalk.json'),'neutral',['今天吉他练得怎么样？','乐队要拍合照吗？','你喜欢什么穿搭？']),
  soyo:bundle(require('../resources/personas/soyo.json'),require('../resources/personas/soyo.ja.json'),
    require('../resources/personas/soyo.smalltalk.json'),'neutral',['一起泡茶吧','贝斯练得怎么样？','喜欢什么香薰？']),
  taki:bundle(require('../resources/personas/taki.json'),require('../resources/personas/taki.ja.json'),
    require('../resources/personas/taki.smalltalk.json'),'deadpan',['又在看熊猫吗？','编曲顺利吗？','要去排练了吗？'])
}

for(const [key,entry] of Object.entries(source)){
  entry.key=key
  entry.ideas=key==='rana'?extra.asideIdeas:extra.memberIdeas[key]
}
Object.assign(source.rana,{ambient:extra.ambientRana,bilingual:extra.ranaBilingual,observations:extra.observations})
source.soyo.observations={art:[source.soyo.smalltalk.tea[2],source.soyo.smalltalk.little[1]]}
module.exports=source
