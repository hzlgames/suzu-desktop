export type Channel='interaction'|'reply'|'companion'
export type VoiceConfig={
  enabled:boolean;mode:'hybrid'|'live'|'pack';language:'ja'|'zh';style:'deadpan'|'soft'|'neutral'
  provider:'system'|'suzu'|'gpt'|'custom';endpoint:string;remote:boolean;character:string;voice:string;model:string
  volume:number;speed:number;timeout:number;lips:boolean;interaction:boolean;reply:boolean;companion:boolean
  method:'POST'|'GET';body:string;response:string
}
export type Voice=VoiceConfig&{bank:string;bankName:string;bankStyle:VoiceConfig['style'];hasKey:boolean;packName:string;count:number;revision:number;presets:Partial<Record<VoiceConfig['provider'],VoiceConfig>>}
export type SystemVoice={name:string;language:VoiceConfig['language'];locale:string}
export type Clip={bytes:Uint8Array;type:string;rate:number;more:boolean;source:'pack'|'live'}
type Load=(part:number)=>Promise<Clip|null>

// A single owner per window. Decode only audio bytes obtained from the main
// process. Never give a model or a provider an audio URL to load in Chromium.
export function createPlayer(){
  let context:AudioContext|undefined,analyser:AnalyserNode|undefined,gain:GainNode|undefined
  let epoch=0,interrupt:(()=>void)|undefined
  function stop(){
    epoch++
    interrupt?.()
  }
  async function play(load:Load,volume:number,level?:(value:number|null)=>void,started?:(source:Clip['source'])=>void){
    stop()
    const id=epoch
    const get=(part:number)=>load(part).then(clip=>({clip,error:null})).catch((error:unknown)=>({clip:null,error}))
    let pending=get(0)
    try{
      for(let part=0;id===epoch;part++){
        const {clip,error}=await pending
        if(id!==epoch)return
        if(error)throw error
        if(!clip)return
        if(!context){
          context=new AudioContext()
          analyser=context.createAnalyser()
          analyser.fftSize=1024
          gain=context.createGain()
          analyser.connect(gain).connect(context.destination)
        }
        await context.resume()
        if(id!==epoch)return
        gain!.gain.value=volume/100
        const audio=new Audio()
        const src=URL.createObjectURL(new Blob([new Uint8Array(clip.bytes)],{type:clip.type}))
        const node=context.createMediaElementSource(audio)
        node.connect(analyser!)
        const samples=new Float32Array(analyser!.fftSize)
        let frame=0,mouth=0,last=0
        function track(now:number){
          if(id!==epoch || !level)return
          if(now-last>=30){
            analyser!.getFloatTimeDomainData(samples)
            let energy=0
            for(const sample of samples)energy+=sample*sample
            const raw=Math.min(1,Math.max(0,(Math.sqrt(energy/samples.length)-.006)*7))
            mouth+=(raw-mouth)*(raw>mouth?.8:.52)
            level(mouth)
            last=now
          }
          frame=requestAnimationFrame(track)
        }
        try{
          await new Promise<void>((resolve,reject)=>{
            interrupt=resolve
            const failed=()=>reject(Error('音频无法播放，请检查编码和输出设备。'))
            audio.onerror=failed
            audio.onended=()=>resolve()
            audio.onplaying=()=>{
              if(id!==epoch)return
              started?.(clip.source)
              if(level && !frame)frame=requestAnimationFrame(track)
            }
            audio.src=src
            audio.preservesPitch=true
            audio.playbackRate=clip.rate
            audio.play().catch(failed)
            if(clip.more)pending=get(part+1)
          })
        }finally{
          interrupt=undefined
          cancelAnimationFrame(frame)
          audio.onended=audio.onerror=audio.onplaying=null
          audio.pause()
          node.disconnect()
          audio.removeAttribute('src')
          audio.load()
          URL.revokeObjectURL(src)
          level?.(null)
        }
        if(!clip.more)return
      }
    }finally{
      if(epoch===id && context?.state==='running')void context.suspend()
    }
  }
  return {
    play,
    stop(){
      stop()
      if(context?.state==='running')void context.suspend()
    },
    dispose(){
      stop()
      if(context)void context.close()
      context=undefined
    }
  }
}
