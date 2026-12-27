'use strict'
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {openStore}=require('../electron/data.cjs')
const ui=require('../resources/ui.json')

// Windows keeps the database and its WAL locked until the last connection closes.
function storeFile(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'suzu-profile-'))
  const file=path.join(dir,'test.sqlite')
  let store
  t.after(()=>{
    store?.close()
    fs.rmSync(dir,{recursive:true})
  })
  function reopen(edit){
    store?.close()
    store=undefined
    if(edit){
      const db=new DatabaseSync(file)
      try{
        const data=JSON.parse(db.prepare('SELECT data FROM config WHERE id=1').get().data)
        edit(data)
        db.prepare('UPDATE config SET data=? WHERE id=1').run(JSON.stringify(data))
      }finally{db.close()}
    }
    store=openStore(file,ui)
    return store
  }
  return {dir,reopen}
}
module.exports={storeFile}
