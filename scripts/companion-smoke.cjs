'use strict'
// Real browser timers and foreground state, real packaged or development pet,
// isolated data, no external network. A second reaction must happen without
// reloading, clicking, changing tabs or artificially resetting any timers.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const {start,createBrowser,desktop,until,dir,profile,output,extension,packaged,problems,readURL}=require('./browser-smoke.cjs')
const {fixture}=require('../tests/http-fixture.cjs')
const {register}=require('../electron/bridge.cjs')
const w=require('../resources/reader.json')
const story=[
  ['山腰的气象站把结冰的风向标刷成了橘红色。每次起雾，站长就摇一摇那串旧铜铃，给来送信的邮差指路。','旧铜铃','雾里那串铜铃，邮差肯定认得。','霧の中のあの鈴、郵便屋さんならわかるね。'],
  ['等雪停了，邮差从包里拿出一把没有齿的钥匙。他跟站长说，山下那个修锁的人已经改行，用废钥匙做风铃。','没有齿的钥匙','这把钥匙，原来是用来听的。','その鍵、聴くためのものだったんだ。'],
  ['第二年春天，有人在山脚发现了一只倒着走的挂钟。把它翻过来，指针每走一格，钟面上的小河就向北流一寸。','向北流','小河再走一格，会流进山里吧。','川、もう一目盛りで山に入るかな。']
]
const html='<!doctype html><html lang="zh"><meta charset="utf-8"><title>山上的来信</title><style>body{margin:0;background:#f7f6f0;color:#302e2a}article{max-width:680px;margin:auto}section{height:115vh;box-sizing:border-box;padding-top:14vh}p{font:24px/2 system-ui}</style><nav>NAV_PRIVATE</nav><article><section><h1>山上的来信</h1><p id="live">'+story[0][0]+'</p><p style="display:none">CSS_PRIVATE</p><form>FORM_PRIVATE<input value="EDIT_PRIVATE"></form></section><section id="next"><h2>又一年</h2><p>'+story[2][0]+'</p></section></article></html>'
async function main(){
  const api=await fixture()
  let browser,instance
  try{
    fs.mkdirSync(output,{recursive:true})
    if(packaged){
      fs.mkdirSync(profile,{recursive:true})
      fs.writeFileSync(path.join(profile,'browser-preferences.json'),JSON.stringify({enabled:true,ambient:true,minutes:1}))
      register({directory:path.join(profile,'Browser'),testRoot:dir,home:dir},true)
    }
    instance=await start()
    const {panel,pet}=instance
    if(!packaged)await panel.click('[data-reader=install]')
    await panel.waitForSelector('[data-reader=install]',{state:'hidden'})
    const state=await desktop(panel,'state')
    await panel.getByRole('button',{name:w.unquiet,exact:true}).click()
    await panel.getByRole('button',{name:w.unquiet,exact:true}).waitFor({state:'hidden'})
    await desktop(panel,'reader.configure',{key:'minutes',value:1})
    const waits=[]
    await desktop(panel,'ai.configure',{ai:{...state.ai,base:api.base,preset:'custom',model:'Suzu QA'}})
    await panel.getByRole('switch',{name:w.autoAi,exact:true}).click()
    await panel.click('[data-reader=confirm]')
    const pulse=async()=>(await desktop(panel,'state')).reader.pulse
    await until(async()=>(await desktop(panel,'state')).reader.publicWeb,'ordinary pages enabled')
    const respond=i=>Object.assign(api.response,{speak:true,anchor:story[i][1],text:story[i][2],ja:story[i][3]})
    const speech=pet.locator('.pet-line .cn,.mini small').first()
    // Recorded output for a synthetic loading page from Doubao Character.
    // This is a replay fixture only. The shipping app doesn't load this file.
    const aside={kind:'aside',speak:true,anchor:'',text:'口袋里有块好看的石头，要留给灯。',ja:'ポケットにいい石がある、燈にあげる。',emotion:'happy',gesture:'idle'}
    const onlyAside=process.argv.includes('--aside-only')
    const loading='加载中…　返回　首页　下一页　帮助'
    const loadingPage='<!doctype html><html lang="zh"><meta charset="utf-8"><title>新建项目</title><article><h1>新建项目</h1><p>'+loading+'</p></article></html>'
    if(onlyAside)Object.assign(api.response,aside)
    else respond(0)
    browser=await createBrowser(extension)
    const {page}=browser
    await page.route(readURL,route=>route.fulfill({body:onlyAside?loadingPage:html,contentType:'text/html; charset=utf-8'}))
    await page.goto(readURL)
    const began=Date.now()
    const log=label=>console.log('  ✓ '+((Date.now()-began)/1000).toFixed(1)+'s  '+label)
    async function verify(i,timeout){
      await until(async()=>(await pulse()).stats.spoken===i+1,'reaction '+(i+1),timeout)
      await until(async()=>await speech.textContent({timeout:200}).catch(()=>'')===story[i][2],'visible bubble '+(i+1))
      const sent=JSON.parse(api.requests[i].body.messages.at(-1).content).excerpt
      assert(sent.includes(story[i][1]))
      assert(!sent.includes('PRIVATE'))
      for(const [n,line] of story.entries())if(n!==i)assert(!sent.includes(line[1]),'stale or offscreen paragraph included')
      assert.equal(await desktop(panel,'reader.inspect'),sent)
      assert.equal(api.requests.length,i+1)
      const {until:due,eventAt}=await pulse()
      const meter=(await desktop(panel,'state')).reader.interest
      assert.equal(due-eventAt,34000)
      assert(meter.value>=10 && meter.value<=12)
      assert(meter.previousChance>0)
      const seconds=meter.seconds
      assert(seconds>=44.9 && seconds<=75.1,'unexpected jitter '+seconds)
      assert.equal((await pulse()).until,due)
      waits.push(seconds)
      await delay(350)
      await pet.screenshot({path:path.join(output,'reading-pet-'+(i+1)+'.png'),omitBackground:true,scale:'css'})
      await page.screenshot({path:path.join(output,'reading-page-'+(i+1)+'.png'),scale:'css'})
      log('read “'+story[i][1]+'” → '+story[i][2])
    }
    if(!onlyAside){
      await verify(0,95000)
      await until(async()=>(await pulse()).phase==='unchanged','dedup on idle page',90000)
      assert.equal(api.requests.length,1)
      log('idle dwell repeated, no duplicate request or bubble')
      respond(1)
      await page.locator('#live').evaluate((el,s)=>el.textContent=s,story[1][0])
      await verify(1,145000)
      respond(2)
      await page.locator('#next').evaluate(el=>el.scrollIntoView())
      await verify(2,155000)
      log('random per-cycle speeds for 60 interest points '+waits.map(n=>n.toFixed(1)+'s').join(', '))
      assert.equal((await desktop(panel,'chat.history',{owner:state.current})).length,0)
      const stats=(await pulse()).stats
      assert.deepEqual([stats.calls,stats.spoken,stats.stale,stats.errors],[3,3,0,0])
      Object.assign(api.response,aside)
      await page.locator('#next p').evaluate((el,body)=>el.textContent=body,'新建项目　'+loading)
      await page.bringToFront()
      await pet.locator('[data-tool=look]').click()
    }
    const expected=onlyAside?1:4
    await until(async()=>(await pulse()).phase==='aside','model-generated aside',onlyAside?105000:10000)
    await until(async()=>await speech.textContent({timeout:200}).catch(()=>'')===aside.text,'visible aside')
    assert.equal(api.requests.length,expected)
    const last=await pulse()
    assert.equal(last.stats.spoken,expected)
    assert.equal(last.stats.calls,expected)
    assert.equal(last.lastWeb.trigger,onlyAside?'auto':'eye')
    assert.equal(last.lastReply,aside.text)
    assert.equal(last.until-last.eventAt,34000)
    assert(api.requests.at(-1).body.messages.at(-1).content.includes('加载中'))
    assert.equal((await desktop(panel,'chat.history',{owner:state.current})).length,0)
    await delay(650)
    if(await pet.locator('.pet-line').count())assert.equal(await pet.locator('.pet-line .jp').textContent(),aside.ja)
    if(process.env.SUZU_VOICE_TEST==='1'){
      await pet.waitForSelector('.pet[data-voice=live]',{timeout:18000})
      log('voice service played the new Japanese aside')
    }
    await pet.screenshot({path:path.join(output,onlyAside?'reading-aside-auto.png':'reading-aside.png'),omitBackground:true,scale:'css'})
    log('a loading page shows exactly one model-written aside, no extra request or history')
    await panel.click('[data-reader=inspect]')
    await panel.waitForSelector('[data-reader=excerpt]')
    await panel.screenshot({path:path.join(output,'reading-session.png'),scale:'css'})
    await desktop(panel,'reader.configure',{key:'ambient',value:false})
    assert.equal(await desktop(panel,'reader.inspect'),'')
    await panel.locator('[data-reader=excerpt]').waitFor({state:'hidden'})
    log('no transcript, pausing cleared the preview')
    assert.deepEqual(problems,[])
  }finally{
    await browser?.ctx.close().catch(()=>{})
    await instance?.app.close().catch(()=>{})
    api.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
