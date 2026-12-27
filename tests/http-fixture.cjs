'use strict'
const http = require('node:http')
const { once } = require('node:events')
const { lines } = require('../resources/personas/rana.json')
const jp = require('../resources/personas/rana.ja.json').lines

async function fixture(){
  const requests=[]
  const control={hold:false,aborted:0}
  const response={text:lines.guitar[1],ja:jp.guitar[1],emotion:'happy',gesture:'nod'}
  const server=http.createServer(async(req,res)=>{
    const raw=[]
    for await(const bytes of req)raw.push(bytes)
    const text=Buffer.concat(raw).toString()
    const body=JSON.parse(text)
    requests.push({url:req.url,headers:req.headers,body,text})
    if(control.hold){
      res.on('close',()=>{if(!res.writableEnded)control.aborted++})
      return
    }
    if(body.model==='pending')return
    if(body.model==='redirect'){res.writeHead(302,{location:'/v1/other'});res.end();return}
    if(body.model?.startsWith('http-')){res.writeHead(Number(body.model.slice(5)));res.end('hidden error payload');return}
    if(body.model==='bad'){res.end('{}');return}
    if(body.model==='empty'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: [DONE]\n');return}
    if(body.stream && body.model!=='json') {
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'})
      const msg=JSON.stringify(response)
      const content=s=>'data: '+JSON.stringify({choices:[{delta:{content:s}}]})+'\r\n\r\n'
      const first=Buffer.from(': keepalive\n\n'+content(msg.slice(0,11)))
      // Split the first multibyte character between HTTP chunks.
      const split=first.indexOf(Buffer.from(response.text[0]))+1
      res.write(first.subarray(0,split))
      setTimeout(()=>{
        if(res.destroyed)return
        res.write(first.subarray(split))
        setTimeout(()=>{if(!res.destroyed)res.end(content(msg.slice(11))+'data: [DONE]')},78)
      },15)
      return
    }
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify({choices:[{message:{content:body.stream?JSON.stringify(response):body.response_format?JSON.stringify({text:'OK'}):'OK'}}]}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return {requests,response,control,base:'http://127.0.0.1:'+server.address().port+'/v1',
    close:()=>{server.closeAllConnections();server.close()}}
}
module.exports={fixture}
