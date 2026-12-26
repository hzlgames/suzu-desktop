const {_electron}=require('playwright')
const fs=require('node:fs')
const path=require('node:path')
const root=path.resolve('.work/inspect-'+Date.now())
const out=path.resolve('.work/ui')
fs.mkdirSync(root,{recursive:true})
fs.mkdirSync(out,{recursive:true})
async function main(){
 const app=await _electron.launch({args:[path.resolve('.')],env:{...process.env,SUZU_TEST_ROOT:root},timeout:30000})
 const log=msg=>{if(!['debug','info'].includes(msg.type()))console.log('log',msg.type(),msg.text().slice(0,450))}
 app.process().stderr.on('data',chunk=>console.log(chunk.toString().slice(0,240)))
 app.on('window',w=>{
   w.on('pageerror',error=>console.log('PAGE',error.stack))
   w.on('console',log)
   w.on('response',res=>{if(res.status()>=400)console.log('HTTP',res.status(),res.url().slice(-85))})
 })
 try{
   await app.firstWindow({timeout:16000})
   await new Promise(r=>setTimeout(r,3200))
   const wins=app.windows()
   console.log('windows',wins.map(w=>w.url()))
   for(const w of wins){
     console.log('window state',await w.evaluate(()=>({title:document.title,html:document.body.innerText.slice(0,400),canvas:document.querySelectorAll('canvas').length})))
     const label=w.url().split('view=')[1]||'other'
     await w.screenshot({path:path.join(out,label+'.png'),scale:'css',omitBackground:true,timeout:4000})
   }
   const panel=wins.find(w=>w.url().includes('view=panel'))
   if(!panel || process.env.SHORT)return
   const tabs=['wardrobe','library','persona','connect','settings','home']
   for(const tab of tabs) {
     await panel.click('[data-page="'+tab+'"]',{timeout:5000})
     await panel.waitForTimeout(tab==='wardrobe'?5000:500)
     await panel.screenshot({path:path.join(out,tab+'.png'),scale:'css'})
     console.log('Page',tab,await panel.evaluate(()=>({text:document.body.innerText.slice(0,95),pictures:document.querySelectorAll('img').length,canvas:document.querySelectorAll('canvas').length})))
   }
 }finally{await app.close();fs.rmSync(root,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1})
