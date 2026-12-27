'use strict'
const {execFile}=require('node:child_process')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {format}=require('./speech-api.cjs')

const maxBytes=6*1024*1024
const error='无法使用系统音色，请检查本机语音设置或改选其他服务。'
const missing='本机没有可用的对应音色，请安装该语言的系统语音，或改选其他服务。'

// Scripts, executable names and arguments are fixed. The transcript and the
// Windows voice name go through stdin and are never parsed as shell commands.
const winSetup=`
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$engine = [System.Speech.Synthesis.SpeechSynthesizer]::new()
`
const winList=winSetup+`
try {
  foreach ($v in $engine.GetInstalledVoices()) {
    if ($v.Enabled) {
      $info = $v.VoiceInfo
      [Console]::WriteLine($info.Name + [char]9 + $info.Culture.Name)
    }
  }
} finally { $engine.Dispose() }
`
const winSpeak=winSetup+`
$data = [Console]::In.ReadToEnd() | ConvertFrom-Json
$audio = [IO.MemoryStream]::new()
try {
  $engine.SelectVoice($data.name)
  $engine.SetOutputToWaveStream($audio)
  $engine.Speak($data.text)
  $engine.SetOutputToNull()
  $audio.WriteTo([Console]::OpenStandardOutput())
} finally { $audio.Dispose(); $engine.Dispose() }
`
function run(file,args,input='',signal){
  return new Promise((resolve,reject)=>{
    const child=execFile(file,args,{encoding:'buffer',windowsHide:true,maxBuffer:maxBytes,timeout:15000,signal},
      (err,result)=>err?reject(Error(error)):resolve(result))
    child.stdin.on('error',()=>{})
    child.stdin.end(input,'utf8')
  })
}
function windows(script,input,signal){
  const executable=path.win32.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  return run(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],input,signal)
}
async function macAudio(name,text,signal){
  // say requires seekable output for WAV. Use a private temporary directory,
  // remove it even on cancellation and never put the text in an argument.
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'suzu-voice-'))
  const out=path.join(dir,'line.wav')
  try{
    await run('/usr/bin/say',['-v',name,'--data-format=LEI16@22050','-o',out,'-f','-'],
      text.replaceAll('[[','［［').replace(/[\u0000-\u001f]/g,' '),signal)
    if((await fs.stat(out)).size>maxBytes)throw Error(error)
    return await fs.readFile(out)
  }finally{await fs.rm(dir,{recursive:true,force:true})}
}
function parseVoices(list){
  const voices=new Map()
  for(const line of list.split(/\r?\n/)){
    const match=/^(.+?)\s+(zh|ja)[_-]([A-Z]{2})\s*(?:#.*)?$/i.exec(line.trim())
    if(!match)continue
    const name=match[1].trim(),language=match[2].toLowerCase()
    if(!name || name.length>160 || /[\x00-\x1f]/.test(name))continue
    const locale=language+'-'+match[3].toUpperCase()
    voices.set(language+':'+name,{name,language,locale})
  }
  const preference=v=>(['zh-CN','ja-JP'].includes(v.locale)?0:2)+Number(!/^(Tingting|Kyoko)\b/i.test(v.name))
  return [...voices.values()].sort((a,b)=>preference(a)-preference(b))
}
async function installed(){
  if(process.platform==='darwin')return parseVoices((await run('/usr/bin/say',['-v','?'])).toString())
  if(process.platform==='win32')return parseVoices((await windows(winList)).toString())
  return []
}
function createSystemSpeech({enumerate=installed,speak}={}){
  let catalog
  function list(refresh=false){
    if(!catalog || refresh)catalog=enumerate().catch(()=>{catalog=undefined;throw Error(error)})
    return catalog
  }
  async function select(cfg){
    const voices=await list()
    const voice=voices.find(v=>v.language===cfg.language && (!cfg.voice || v.name===cfg.voice))
    if(!voice)throw Error(missing)
    return voice.name
  }
  async function audio(cfg,text,signal){
    const name=await select(cfg)
    signal.throwIfAborted()
    try{
      const bytes=speak?await speak(name,text,signal):process.platform==='darwin'?await macAudio(name,text,signal):
        await windows(winSpeak,JSON.stringify({name,text}),signal)
      if(bytes.length>maxBytes || format(bytes)!=='audio/wav')throw Error(error)
      return {bytes,type:'audio/wav',source:'live',rate:cfg.speed}
    }catch{throw Error(error)}
  }
  return {list,select,audio}
}
module.exports={createSystemSpeech,parseVoices}
