'use strict'
const {cap}=require('./data.cjs')
function place(bounds,work) {
  const width=Math.min(Math.round(bounds.width),work.width), height=Math.min(Math.round(bounds.height),work.height)
  const x=cap(Math.round(bounds.x),work.x,work.x+work.width-width,work.x+work.width-width)
  const y=cap(Math.round(bounds.y),work.y,work.y+work.height-height,work.y+work.height-height)
  return {x,y,width,height}
}
function dimensions(size,text,portrait=true) {
  return text?{width:Math.round(Math.max(215,size*0.88)),height:148}:{width:Math.round(Math.max(252,size*(portrait?0.79:0.88))),height:size+196}
}
function atRest(work,dims,foot) {
  const {x,y,width,height}=work
  return place({...dims,x:(foot?.x??(x+width-8-dims.width/2))-dims.width/2,y:(foot?.y??(y+height))-dims.height},work)
}
function anchor(bounds) {return {x:Math.floor(bounds.x+bounds.width/2),y:Math.floor(bounds.y+bounds.height)}}
function petArea(display,edge) {
  const {workArea,bounds}=display
  // Cropped portraits need to meet the physical bottom edge beside the macOS Dock.
  return edge?{...workArea,height:bounds.y+bounds.height-workArea.y}:workArea
}
function controlInset(box,work) {
  const covered=box.y+box.height-work.y-work.height
  return covered>0?Math.min(covered+8,Math.max(0,box.height-173)):0
}
module.exports={place,atRest,anchor,dimensions,petArea,controlInset}
