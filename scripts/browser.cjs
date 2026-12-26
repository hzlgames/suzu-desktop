'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const assert=require('node:assert/strict')
const spec=require('../resources/bridge.json')
const root=path.resolve(__dirname,'..')
const output=path.join(root,'integrations')
const ext=path.join(output,'Suzu-Browser')
const manifest=require('../browser/manifest.json')
const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32)
  .replace(/./g,v=>String.fromCharCode(97+parseInt(v,16)))
assert.equal(id,spec.id)
function buildNative(){
  const local=path.join(root,'.work/reader/go/bin/go')
  const go=process.env.GO_BINARY || (fs.existsSync(local)?local:'go')
  const opts={cwd:path.join(root,'native'),env:{...process.env,CGO_ENABLED:'0',GOTOOLCHAIN:'local',GOPROXY:'off',GOCACHE:path.join(root,'.work/reader/go-cache')}}
  fs.mkdirSync(output,{recursive:true})
  const license=path.join(execFileSync(go,['env','GOROOT'],opts).toString().trim(),'LICENSE')
  fs.copyFileSync(license,path.join(output,'Go-LICENSE.txt'))
  for(const [GOOS,GOARCH,name] of [['darwin','arm64','suzu-reader'],['windows','amd64','suzu-reader.exe']]){
    const file=path.join(output,name)
    execFileSync(go,['build','-trimpath','-buildvcs=false','-ldflags','-s -w -X main.origin=chrome-extension://'+id+'/','-o',file,'.'],
      {...opts,env:{...opts.env,GOOS,GOARCH},stdio:'inherit'})
    console.log('Native Messaging',GOOS,GOARCH,fs.statSync(file).size)
  }
}
async function extension(){
  const ui=require('../resources/reader.json')
  const {version}=require('../package.json')
  const doc=structuredClone(manifest)
  Object.assign(doc,{version,name:ui.name,description:ui.description})
  doc.commands.draft.description=ui.shortcut
  doc.action.default_title=ui.name
  assert(doc.description.length<=132)
  fs.mkdirSync(ext,{recursive:true})
  const sharp=require('sharp')
  const icon=await sharp(path.join(root,'resources/icon.png')).resize(128,128).png().toBuffer()
  const payload={'icon.png':icon,'manifest.json':JSON.stringify(doc,null,2)+'\n',
    'copy.js':'globalThis.SuzuCopy = '+JSON.stringify(ui,null,2)+'\nglobalThis.SuzuHost = '+JSON.stringify(spec.host)+'\n',
    'brand.svg':fs.readFileSync(path.join(root,'resources/brand.svg')),
    'defuddle.js':fs.readFileSync(require.resolve('defuddle')),
    'LICENSE.txt':fs.readFileSync(path.join(root,'node_modules/defuddle/LICENSE'))}
  for(const name of spec.files) {
    const bytes=payload[name]??fs.readFileSync(path.join(root,'browser',name))
    fs.writeFileSync(path.join(ext,name),bytes)
    if(name.endsWith('.js'))execFileSync(process.execPath,['--check',path.join(ext,name)])
  }
  console.log('Suzu-Browser',version,id)
}
if(require.main===module) (async()=>{
 require('./foreground.cjs').buildFocus(process.argv.includes('--all') || process.argv.includes('--native'))
 if(process.argv.includes('--native') || process.argv.includes('--all'))buildNative()
 if(!process.argv.includes('--native'))await extension()
})().catch(e=>{console.error(e);process.exitCode=1})
