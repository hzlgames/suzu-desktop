'use strict'

// Digests are per process. Never persist browsing text or send a previous page
// back to a model. Word shingles distinguish an actual scroll from UI churn.
const {createHash}=require('node:crypto')
const ui=require('../resources/reader.json')
const digest=s=>createHash('sha256').update(s).digest('hex')
const clean=s=>s.normalize('NFKC').toLowerCase()
  .replace(/\d+(?::\d+){1,2}/g,'').replace(/[\p{P}\p{Z}\p{S}\s\d]/gu,'')
const fingerprint=s=>digest(clean(s))
function shingles(text){
  const value=clean(text),out=new Set()
  if(value.length<6){if(value)out.add(digest(value));return out}
  for(let i=0;i<=value.length-6;i++)out.add(digest(value.slice(i,i+6)).slice(0,16))
  return out
}
function overlap(current,previous){
  if(!current.size || !previous.size)return 0
  let count=0
  for(const part of current)if(previous.has(part))count++
  return count/Math.max(current.size,previous.size)
}
function analyze(excerpt,kind){
  const lines=excerpt.split('\n').map(s=>s.trim()).filter(Boolean)
  const field=name=>lines.find(l=>l.startsWith(ui[name]+'  '))?.slice(ui[name].length).trim()||''
  const video=kind==='bili'
  const title=field('title'),part=field('part'),site=field('site')
  const body=lines.filter(line=>!['site','title','part','playback','up','introField'].some(key=>line.startsWith(ui[key]+'  ')))
  const focus=body.join('\n')||field('introField')||title
  const page=digest(JSON.stringify([site,title,part]))
  const signature=fingerprint(excerpt)
  const detail=video?(field('subtitle')?'subtitle':field('comments')?'comments':'video'):kind==='visual'?'visual':'article'
  return {signature,page,focus,detail,title,words:shingles(focus),video,chars:excerpt.length}
}
function similar(a,b){
  return a.signature===b.signature || (a.page===b.page && overlap(a.words,b.words)>=0.77)
}
function changedReading(current,previous){
  if(!previous || current.page!==previous.page)return ''
  if(current.detail==='visual')return 'visual'
  if(current.video) return current.detail==='subtitle'?'subtitle':current.detail==='comments'?'comments':'video'
  return 'scroll'
}
const defaultTimeout=75000
module.exports={analyze,similar,changedReading,digest,fingerprint,overlap,shingles,defaultTimeout}
