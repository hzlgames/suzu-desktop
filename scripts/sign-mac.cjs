'use strict'
const {execFileSync} = require('node:child_process')
const {statSync} = require('node:fs')
const {join} = require('node:path')
const assert = require('node:assert/strict')

// Public certificate fingerprint. The non-exportable key stays in the login keychain.
const fingerprint = 'E55820AB161DD0DD82F06C6D5AA981E723D56A4E'
const requirement = 'identifier "local.suzu.desktop" and certificate root = H"' + fingerprint.toLowerCase() + '"'

function verify(app) {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
  execFileSync('/usr/bin/codesign', ['--verify', '-R=' + requirement, app])
  const credentials=join(app,'Contents/Resources/integrations/suzu-credentials')
  execFileSync('/usr/bin/codesign',['--verify','--strict','-R='+requirement.replace('local.suzu.desktop','local.suzu.credentials'),credentials])
  const designated = execFileSync('/usr/bin/codesign', ['-d', '-r-', app], {encoding:'utf8',stdio:['ignore','pipe','ignore']})
  assert.equal(designated.trim(), 'designated => ' + requirement, 'Suzu signing requirement changed')
}

async function afterPack({electronPlatformName, appOutDir, packager}) {
  if (electronPlatformName !== 'darwin') return
  const app = join(appOutDir, 'Suzu.app')
  const identities = execFileSync('/usr/bin/security', ['find-identity','-p','codesigning'], {encoding:'utf8'})
  assert(identities.includes(fingerprint), 'Missing Suzu Local Code Signing identity in Keychain')
  const {signAsync} = require('@electron/osx-sign')
  const entitlements = require.resolve('app-builder-lib/templates/entitlements.mac.plist')
  const {flipFuses, FuseVersion, FuseV1Options}=require('@electron/fuses')
  await flipFuses(app,{
    version:FuseVersion.V1,
    [FuseV1Options.RunAsNode]:false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]:false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]:true,
    [FuseV1Options.OnlyLoadAppFromAsar]:true
  })
  const credentials=join(app,'Contents/Resources/integrations/suzu-credentials')
  execFileSync('/usr/bin/codesign',['--force','--sign',fingerprint,'--timestamp=none','--options','runtime',
    '--identifier','local.suzu.credentials',credentials])
  await signAsync({
    app, platform:'darwin', version:packager.config.electronVersion,
    identity:fingerprint, identityValidation:false, preAutoEntitlements:false,
    preEmbedProvisioningProfile:false,
    // Resources are sealed by their containing bundle. Only sign executable
    // code individually, avoiding detached signatures on images and .pak files.
    ignore:file=>file===credentials || (!(statSync(file).mode & 0o111) && !/\.(node|dylib)$/.test(file)),
    optionsForFile:()=>({entitlements, hardenedRuntime:false, timestamp:'none'})
  })
  verify(app)
  console.log('Verified Suzu local signature:', requirement)
}
module.exports = {afterPack, verify}
