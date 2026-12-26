'use strict'
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const SUZU_BINARY=path.resolve('release/Suzu-macOS-arm64/Suzu.app/Contents/MacOS/Suzu')
const result=spawnSync(process.execPath,['scripts/smoke.cjs'],{stdio:'inherit',env:{...process.env,SUZU_BINARY}})
process.exitCode=result.status??1
