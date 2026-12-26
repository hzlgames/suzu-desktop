// A small downsample of the transparent model canvas is enough. The renderer
// keeps the pixels local and sends the main process up to three sRGB colors.
export function extractColor(data:Uint8ClampedArray,width:number,height:number):string|null{
  const bins=Array.from({length:24},()=>({weight:0,r:0,g:0,b:0}))
  let neutral=0,neutralWeight=0
  for(let i=0;i<width*height;i++){
    const offset=i*4
    if(data[offset+3]<164)continue
    const r=data[offset],g=data[offset+1],b=data[offset+2]
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b)
    const chroma=hi-lo
    // Favor clothes over the head. Reject mostly transparent edges and skin
    // tones without losing saturated reds, pinks, or golden accessories.
    const y=(i/width)/height
    const weight=y<.21 ? .08 : y<.35 ? .44 : y>.91 ? .62 : 1
    if(chroma<19 || hi<40){
      const lum=.2126*r+.7152*g+.0722*b
      const w=weight*(lum<25 || lum>233 ? .2 : 1)
      neutral+=lum*w
      neutralWeight+=w
      continue
    }
    let h=hi===r?(g-b)/chroma:hi===g?2+(b-r)/chroma:4+(r-g)/chroma
    if(h<0)h+=6
    const skin=r>174 && g>98 && b>70 && r>g && g>=b && h<.79 && chroma<109
    const strength=weight*(skin ? .035 : 1)*Math.min(1,hi/100)*Math.pow(chroma/100,1.35)
    // Distribute neighboring hues continuously across the bucket boundary.
    const n=h*4
    for(const slot of [Math.floor(n),Math.floor(n)+1]){
      const bin=bins[slot%bins.length]
      const w=strength*(1-Math.abs(slot-n))
      bin.weight+=w
      bin.r+=r*w;bin.g+=g*w;bin.b+=b*w
    }
  }
  const best=bins.reduce((a,b)=>a.weight>=b.weight?a:b)
  const color=(values:number[])=>'#'+values.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('').toUpperCase()
  if(best.weight>Math.max(.5,neutralWeight*.002))return color([best.r,best.g,best.b].map(c=>c/best.weight))
  if(!neutralWeight)return null
  const gray=neutral/neutralWeight
  return color([gray,gray,gray])
}

type EyeCenter={x:number;y:number}
export function extractSample(data:Uint8ClampedArray,width:number,height:number,center?:EyeCenter){
  const primary=extractColor(data,width,height)
  if(!primary)return null
  const eyes=new Uint8ClampedArray(data.length)
  const shadow=new Uint8ClampedArray(data.length)
  // The renderer provides an eye midpoint if the rig exposes named meshes.
  // Restrict this second pass to the eye band and darker costume areas.
  const w=Math.min(width*.24,height*.13)
  const h=Math.max(2,w*.27)
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]<164)continue
    const x=i/4%width,y=Math.floor(i/4/width)
    const r=data[i],g=data[i+1],b=data[i+2]
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b)
    if(center && Math.abs(center.y-y)<h && Math.abs(center.x-x)<w && Math.abs(center.x-x)>w*.105 &&
      hi-lo>=23 && hi<233 && !(r>g && g>b && r>172 && g>105 && b>75)){
      // Treat both eyes equally, regardless of the model's vertical position.
      eyes.set(data.subarray(i,i+4),i)
    }
    if(y/height>.27 && hi<123 && hi>14)shadow.set(data.subarray(i,i+4),i)
  }
  return {primary,eyes:extractColor(eyes,width,height),shadow:extractColor(shadow,width,height)}
}

export function sampleModel(source?:HTMLCanvasElement|null,face?:EyeCenter|null){
  if(!source?.width || !source.height)return null
  const canvas=document.createElement('canvas')
  canvas.width=128
  canvas.height=160
  try{
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    if(!ctx)return null
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(source,0,0,canvas.width,canvas.height)
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
    const center=face && source.clientWidth && source.clientHeight?
      {x:face.x*canvas.width/source.clientWidth,y:face.y*canvas.height/source.clientHeight}:undefined
    return extractSample(pixels.data,pixels.width,pixels.height,center)
  }catch{return null}
}
