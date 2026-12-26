const fs=require('node:fs')
const sharp=require('sharp')
const {execFileSync}=require('node:child_process')
async function main(){
 const svg=fs.readFileSync('resources/brand.svg','utf8')
 const tray=fs.readFileSync('node_modules/lucide-static/icons/bell-ring.svg','utf8').replace('currentColor','#000000')
 for(const size of [18,36]) await sharp(Buffer.from(tray),{density:280}).resize(size,size).png().toFile('resources/trayTemplate'+(size===18?'':'@2x')+'.png')
 const png=async size=>sharp(Buffer.from(svg),{density:1200}).resize(size,size).png().toBuffer()
 fs.writeFileSync('resources/icon.png',await png(512))
 const sizes=[16,24,32,48,64,128,256],header=Buffer.alloc(6+16*sizes.length)
 header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4)
 const buffers=[header]
 let offset=header.length
 for(const [i,size] of sizes.entries()){
   const image=await png(size)
   const p=6+16*i
   header[p]=header[p+1]=size%256
   header.writeUInt16LE(1,p+4)
   header.writeUInt16LE(32,p+6)
   header.writeUInt32LE(image.length,p+8)
   header.writeUInt32LE(offset,p+12)
   offset+=image.length;buffers.push(image)
 }
 fs.writeFileSync('resources/icon.ico',Buffer.concat(buffers))
 if(process.platform==='darwin'){
   const dir='.work/Suzu.iconset'
   fs.mkdirSync(dir,{recursive:true})
   for(const s of [16,32,128,256,512])for(const d of [1,2]){
     const size=s*d,sub=Math.round(size*0.82)
     const art=await png(sub)
     await sharp({create:{width:size,height:size,channels:4,background:'#00000000'}})
       .composite([{input:art}]).png().toFile(dir+'/icon_'+s+'x'+s+(d===2?'@2x':'')+'.png')
   }
   execFileSync('/usr/bin/iconutil',['-c','icns',dir,'-o','resources/icon.icns'])
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})
