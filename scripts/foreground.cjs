'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const root=path.resolve(__dirname,'..')
const output=path.join(root,'integrations')
function goBinary(){
  const local=path.join(root,'.work/reader/go/bin',process.platform==='win32'?'go.exe':'go')
  return process.env.GO_BINARY || (fs.existsSync(local)?local:'go')
}
function buildFocus(all=false){
  fs.mkdirSync(output,{recursive:true})
  if(process.platform==='darwin'){
    const credentials=path.join(output,'suzu-credentials')
    const swift=path.join(root,'native/macos/credentials.swift')
    if(all || !fs.existsSync(credentials) || fs.statSync(swift).mtimeMs>fs.statSync(credentials).mtimeMs){
      // Keep path, module name, and deployment target independent of the app
      // version. The signed helper owns a single per-user Keychain item.
      execFileSync('/usr/bin/swiftc',['-O','-target','arm64-apple-macosx12.0','-module-name','SuzuCredentials',
        'native/macos/credentials.swift','-o','integrations/suzu-credentials'],{cwd:root,stdio:'inherit'})
    }
    const include=process.env.NODE_INCLUDE_DIR || path.resolve(path.dirname(fs.realpathSync(process.execPath)),'../include/node')
    const file=path.join(output,'suzu-focus.node'),source=path.join(root,'native/macos/focus.mm')
    if(all || !fs.existsSync(file) || fs.statSync(source).mtimeMs>fs.statSync(file).mtimeMs){
      execFileSync('/usr/bin/clang++',['-std=c++17','-arch','arm64','-mmacosx-version-min=12.0','-O2','-fobjc-arc','-bundle',
        '-undefined','dynamic_lookup','-I'+include,'-framework','AppKit','-framework','ApplicationServices','-framework','Carbon','-weak_framework','ScreenCaptureKit',source,'-o',file],{stdio:'inherit'})
      fs.chmodSync(file,0o755)
    }
  }
  if(process.platform==='win32' || all){
    execFileSync(goBinary(),['build','-trimpath','-buildvcs=false','-ldflags','-s -w -H windowsgui','-o',path.join(output,'suzu-focus.exe'),'./focus'],
      {cwd:path.join(root,'native'),stdio:'inherit',env:{...process.env,CGO_ENABLED:'0',GOOS:'windows',GOARCH:'amd64',GOTOOLCHAIN:'local',GOPROXY:'off',GOCACHE:path.join(root,'.work/reader/go-cache')}})
  }
}
module.exports={buildFocus,goBinary}
if(require.main===module)buildFocus(process.argv.includes('--all'))
