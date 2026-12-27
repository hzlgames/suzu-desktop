'use strict'
const base=require('../resources/personas/browse.json')
const extra=require('../resources/personas/companion.json')
module.exports={...base,...extra,topics:base.topics.map(topic=>({...topic,lines:extra.observations[topic.id]}))}
