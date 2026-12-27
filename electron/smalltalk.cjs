'use strict'
const {banks}=require('./personas.cjs')

// These lines never take a screenshot, page text or previous messages as input.
// Deal one line per topic per round, using every line before refilling.
function createSmallTalk(random=Math.random,collection='rana'){
  const topics=banks[collection].smalltalk
  const all=Object.entries(topics).flatMap(([topic,lines])=>lines.map(line=>({topic,line})))
  let pool=[],last
  return function pick(recent=()=>false){
    if(!pool.length)pool=all.slice()
    const fresh=pool.filter(item=>item!==last && !recent(item.line.text))
    const choices=fresh.length?fresh:pool.filter(item=>item!==last)
    const counts=new Map()
    for(const {topic} of pool)counts.set(topic,(counts.get(topic)||0)+1)
    const score=({topic,line})=>4*counts.get(topic)+2*(topic!==last?.topic)+(line.emotion!==last?.line.emotion)
    const best=Math.max(...choices.map(score))
    const options=choices.filter(item=>score(item)===best)
    last=options[Math.min(options.length-1,Math.floor(random()*options.length))]
    pool.splice(pool.indexOf(last),1)
    return {...last.line}
  }
}
module.exports={createSmallTalk}
