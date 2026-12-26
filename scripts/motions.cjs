'use strict'
const {spawnSync}=require('node:child_process')
const result=spawnSync(process.execPath,['--test','tests/live.local.cjs'],{stdio:'inherit',env:{...process.env,SUZU_LIVE_ALL:'1'}})
process.exitCode=result.status??1
