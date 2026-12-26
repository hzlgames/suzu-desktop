'use strict'

// One shared, in-memory appetite for desktop, browser and idle comments.
// The clock is integrated before a setting changes. Reading a meter never
// draws a probability or rerolls the speed for the current cycle.
const gains={pat:12,tap:8,play:10,drag:6,change:12,wave:9,wake:8,chat:10,react:8}
const clamp=n=>Math.min(100,Math.max(0,n))
const probability=value=>Math.min(value<100?99:100,Math.round(100*(value/100)**3))

function createInterest({now=Date.now,tempo=Math.random,draw=Math.random}={}){
  let points,roll,at,running=false,minutes=3,spread=25,source,lastTouch,lastNovel,previousChance
  function reset(){
    points=52;roll=tempo()*2-1;at=now()
    lastTouch=lastNovel=-Infinity
    source='start';previousChance=null
  }
  reset()
  const duration=()=>Math.round(minutes*60000*(1+spread*roll/100))
  function advance(){
    const time=now(),elapsed=time-at
    at=time
    if(!running || elapsed<=0 || points>=100)return
    // Power events stop the clock explicitly. Also discard long gaps in
    // the event loop (e.g. hibernation with no suspend notification).
    if(elapsed>300000)return
    points=clamp(points+60*elapsed/duration())
  }
  function sync(active,pace=minutes,variance=spread){
    advance()
    running=active
    minutes=pace;spread=variance
  }
  function interact(kind){
    advance()
    const gain=gains[kind]
    if(!running || !gain || now()-lastTouch<1300)return
    // Keep stroking fun, without letting a burst of clicks fill the meter.
    points=clamp(points+(now()-lastTouch<6000?Math.ceil(gain/3):gain))
    lastTouch=now();source='touch'
  }
  function notice(changed,continuing){
    advance()
    if(!running || !changed || now()-lastNovel<25000)return
    lastNovel=now()
    points=clamp(points+(continuing?8:14))
    source='content'
  }
  const value=()=>Math.floor(points+1e-7)
  function consider(){
    advance()
    if(!running)return false
    previousChance=probability(value())
    if(previousChance===100 || draw()*100<previousChance)return true
    points=clamp(points+3)
    source='waiting'
    return false
  }
  function settle(spoken){
    advance()
    if(spoken){
      points=10;roll=tempo()*2-1;source='spoken'
    }else{
      points=clamp(points-14);source='silent'
    }
  }
  function snapshot(){
    advance()
    return {value:value(),chance:probability(value()),running,source,previousChance,seconds:Math.round(duration()/1000)}
  }
  return {reset,sync,interact,notice,consider,settle,snapshot}
}
module.exports={createInterest,probability}
