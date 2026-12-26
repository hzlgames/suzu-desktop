'use strict'
const {contextBridge,ipcRenderer,webUtils}=require('electron')
const call=(action,body)=>ipcRenderer.invoke('suzu:call',action,body)
contextBridge.exposeInMainWorld('suzu',{
  call:(action,body)=>action==='library.drop'?Promise.resolve({ok:false}):call(action,body),
  signal:(action,data)=>ipcRenderer.send('suzu:signal',action,data),
  drop:files=>call('library.drop',Array.from(files).slice(0,12).map(file=>webUtils.getPathForFile(file))),
  subscribe:listener=>{
    const handler=(_e,kind,data)=>listener(kind,data)
    ipcRenderer.on('suzu:event',handler)
    return ()=>ipcRenderer.off('suzu:event',handler)
  }
})
