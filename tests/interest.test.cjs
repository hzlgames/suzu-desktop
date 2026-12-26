'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createInterest,probability}=require('../electron/interest.cjs')

test('displayed chance and actual roll agree at each whole point, 100 is guaranteed',()=>{
  assert.deepEqual([0,10,25,50,80,99,100].map(probability),[0,0,2,13,51,97,100])
  for(let i=1;i<=100;i++)assert(probability(i)>=probability(i-1))
  let time=0,roll=.14
  const meter=createInterest({now:()=>time,tempo:()=>.5,draw:()=>roll})
  meter.sync(true)
  assert.equal(meter.snapshot().chance,14)
  assert.equal(meter.consider(),false)
  assert.equal(meter.snapshot().value,55)
  roll=.16
  assert.equal(meter.consider(),true)
  meter.settle(true)
  time+=270000
  roll=1
  assert.equal(meter.consider(),true)
  assert.equal(meter.snapshot().value,100)
  meter.sync(false)
  assert.equal(meter.consider(),false)
})
test('gain settings are prospective, and polls do not create interactions or sleep catch-up',()=>{
  let time=0
  const meter=createInterest({now:()=>time,tempo:()=>.5})
  meter.sync(true,1,25)
  time+=10000
  meter.sync(true,3,0)
  assert.equal(meter.snapshot().value,62)
  for(let i=0;i<100;i++)meter.snapshot()
  time+=30000
  assert.equal(meter.snapshot().value,72)
  time+=3600000
  assert.equal(meter.snapshot().value,72)
  meter.interact('change')
  assert.equal(meter.snapshot().value,84)
  meter.notice(true,true)
  meter.notice(true,true)
  assert.equal(meter.snapshot().value,92)
  meter.settle(false)
  assert.equal(meter.snapshot().value,78)
})
