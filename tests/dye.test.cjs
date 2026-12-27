'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {dyeMeshes} = require('../src/live/dyeMeshes.ts')
const {prepareDyes} = require('../src/live/dye.ts')

const quad = new Uint16Array([0,1,2,0,2,3])
function strip(left, right) {
  return new Float32Array([left,0,right,0,right,1,left,1])
}

test('uses the shoe reaching the sole to separate a short sock, and accepts a hood nested under the head', () => {
  const names = new Map([['a','左脚'],['b','フード'],['c','頭部'],['d','前髪']])
  const parts = {count: 4, ids: [...names.keys()], parentIndices: [-1,2,-1,2]}
  const drawables = {count: 5, ids: Array.from({length:5}, (_,i) => 'ArtMesh' + i),
    parentPartIndices: [0,0,0,1,3], textureIndices: Array(5).fill(0),
    vertexUvs: Array(5).fill(strip(0,1)), indices: Array(5).fill(quad)}
  const model = {
    coreModel: {getModel: () => ({parts,drawables})},
    getDrawableBounds(i) {
      const [y,height] = [[861,26],[870,96],[913,87]][i]
      return {y,height}
    },
  }
  assert.deepEqual(dyeMeshes({model,names},{top:0,height:1000}).map(m=>m.material),
    ['leg','leg','foot','head','other'])
})

test('shared hat UVs, matching sleeves and skin stay independent on a two-color outfit', () => {
  // Six adjacent 8x8 sprites in one premultiplied texture. The last sprite is bare skin.
  const colors = [[30,40,160],[30,40,160],[64,64,64],[70,35,160],[95,95,95],[255,235,227]]
  const width = colors.length * 8, height = 8
  const source = new Uint8Array(width * height * 4)
  for (let p = 0; p < width * height; p++) source.set([...colors[Math.floor(p % width / 8)],255],p*4)
  const pixels = source.slice()
  const gl = {
    createFramebuffer: () => ({}), getParameter() {}, bindFramebuffer() {}, deleteFramebuffer() {},
    framebufferTexture2D() {}, checkFramebufferStatus() {return 1}, FRAMEBUFFER_COMPLETE: 1,
    readPixels(...args) {args.at(-1).set(pixels)}, bindTexture() {},
    texSubImage2D(...args) {pixels.set(args.at(-1).subarray(0,pixels.length))},
  }
  const meshes = ['cloth','trim','cloth','head','socks','cloth'].map((material,i) =>
    ({material,texture:0,uv:strip(i/6,(i+1)/6),indices:quad}))
  meshes.push({...meshes[3],material:'trim'})
  const layer = prepareDyes(gl,[{tex:{},width,height}],meshes,false)
  assert.deepEqual(layer.palette,{main:'#1E28A0',secondary:'#404040',accent:'#1E28A0',head:'#4623A0',socks:'#5F5F5F'})
  layer.apply({head:'#EE5555',accent:'#55EE55'})
  const first = pixels.slice()
  const sample = i => [...pixels.subarray(i*32,i*32+3)]
  for (const i of [0,2,4,5]) assert.deepEqual(sample(i),colors[i])
  assert.ok(sample(1)[1] > 225 && sample(3)[0] > 225)
  layer.apply({main:'#FFFFFF',head:'#000000',secondary:'#EE5555',socks:'#EE5555'})
  layer.apply({head:'#EE5555',accent:'#55EE55'})
  assert.deepEqual(pixels,first)
  layer.apply({})
  assert.deepEqual(pixels,source)
})

test('native colors remain independent beyond 32 slots, inherit from parents and override quick colors', () => {
  const width=64,height=16
  const src=new Uint8Array(width*height*4)
  for(let i=0;i<src.length;i+=4)src.set([120,120,120,255],i)
  const pixels=src.slice()
  const gl={
    createFramebuffer:()=>({}),getParameter(){},bindFramebuffer(){},deleteFramebuffer(){},
    framebufferTexture2D(){},checkFramebufferStatus(){return 1},FRAMEBUFFER_COMPLETE:1,
    readPixels(...args){args.at(-1).set(src)},bindTexture(){},
    texSubImage2D(...args){pixels.set(args.at(-1).subarray(0,src.length))},
  }
  const meshes=Array.from({length:width},(_,i)=>({
    material:i===63?'other':'cloth',texture:0,uv:strip(i/width,(i+1)/width),indices:quad,partIds:['p'+i,'group']
  }))
  const layer=prepareDyes(gl,[{tex:{},width,height}],meshes,false,true)
  assert.equal(Object.keys(layer.partPalette).length,65)
  const sample=i=>[...pixels.subarray(i*4,i*4+3)]
  const base={main:'#0066FF'}
  layer.apply(base,{group:'#FF0000',p35:'#00FF00'})
  assert.deepEqual(sample(3),[255,0,0])
  assert.deepEqual(sample(35),[0,255,0])
  assert.deepEqual(sample(63),[255,0,0])
  layer.apply(base,{p35:'#00FF00'})
  assert.deepEqual(sample(3),[0,102,255])
  assert.deepEqual(sample(35),[0,255,0])
  assert.deepEqual(sample(63),[120,120,120])
  layer.apply({})
  assert.deepEqual(pixels,src)
})

test('showing a child releases a hidden parent while keeping unrelated overrides and manual opacity',()=>{
  const {togglePart,describePart,ancestors}=require('../src/parts.ts')
  const parent={id:'p',default:1,max:1}
  const child={id:'a',parentId:'p',default:1,max:1}
  const hidden={id:'b',default:0,max:1}
  const index=new Map([parent,child,hidden].map(p=>[p.id,p]))
  const previous=new Map()
  let state=togglePart(child,index,{p:0,b:0,a:.42},previous)
  assert.deepEqual(state,{a:.42,b:0})
  state=togglePart(child,index,state,previous)
  assert.deepEqual(state,{a:0,b:0})
  state=togglePart(child,index,state,previous)
  assert.deepEqual(state,{a:.42,b:0})
  assert.deepEqual(togglePart(hidden,index,state,previous),{a:.42,b:1})
  parent.parentId='a'
  assert.deepEqual(ancestors(child,index),[parent])
  assert.equal(describePart({id:'PARTS_HEAR_ACC'}).title,'头饰')
  assert.equal(describePart({id:'Part42',name:'羽毛笔'}).title,'羽毛笔')
})
