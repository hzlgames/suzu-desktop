'use strict'

// Every distribution is framework-only. Roles and voice archives are imported locally.
const fs = require('node:fs')
const path = require('node:path')
const {parseArgs} = require('node:util')
const {isBuiltin} = require('node:module')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {crc32} = require('node:zlib')
const assert = require('node:assert/strict')
const asar = require('@electron/asar')
const ResEdit = require('resedit')
const yauzl = require('yauzl')
const notices = require('./notices.cjs')
const pkg = require('../package.json')
const signing = require('./sign-mac.cjs')
const browser = require('../resources/bridge.json')
const root = path.resolve(__dirname, '..')
const work = path.join(root, '.work')
const prefix='Suzu-v'+pkg.version
const mac = prefix+'-macOS-arm64'
const win = prefix+'-Windows-x64'
const targets = [mac, win]
const hash = data => createHash('sha256').update(data).digest('hex')
const line = (sum, file) => sum + '  ' + file + '\n'
const guideFiles = {
  '操作指南.md': '操作指南.md',
  '陪伴浏览指南.md': '陪伴浏览指南.md',
  '语音指南.md': '语音指南.md',
  'models/README.md': 'models/README.md',
  'runtime/README.md': '运行库.md',
}

function run(exe, args, cwd, capture = false) {
  const options = {cwd, env: {...process.env, COPYFILE_DISABLE: '1'}, stdio: capture ? 'pipe' : 'inherit'}
  return execFileSync(exe, args, options)?.toString().trim()
}
function read(base, rel) {
  const parts = rel.split('/')
  let loc = base
  for (const [i, part] of parts.entries()) {
    assert(part && part !== '..' && part !== '.' && !/[\\:\0]/.test(part), rel)
    loc = path.join(loc, part)
    const stat = fs.lstatSync(loc)
    assert(i === parts.length - 1 ? stat.isFile() : stat.isDirectory(), 'Unexpected link or file type: ' + rel)
  }
  return fs.readFileSync(loc, {flag: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)})
}
function write(base, rel, bytes) {
  const file = path.join(base, rel)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, bytes, {flag: 'wx'})
}

const assetRef = /["'\x60(\s](?:(?:\.\/)?assets\/|\.\/)?([\w.-]+-[\w-]{8}\.(?:js|css|svg|png|webp|woff2|wasm))(?=["'\x60)])/g
const commonJS = /(?:^|[^.\w])require\(\s*['"]([^'"]+)['"]\s*\)/gm
const nodeFiles = {
  yauzl: ['index.js', 'fd-slicer.js', 'crc32.js', 'package.json', 'LICENSE'],
  pend: ['index.js', 'package.json', 'LICENSE'],
}
const fixedResources = [
  'icon.png', 'icon.icns', 'icon.ico', 'brand.svg', 'trayTemplate.png', 'trayTemplate@2x.png',
  'controls.json', 'extra.json', 'ui.json', 'system.json',
]
function traverseVite(get) {
  const pending = new Set(['dist/index.html'])
  for (const file of pending) {
    const data = get(file)
    assert(data?.length, 'Missing bundled module: ' + file)
    if (!/\.(?:html|js|css)$/.test(file)) continue
    for (const [, target] of data.toString().matchAll(assetRef)) pending.add('dist/assets/' + target)
  }
  assert(pending.size > 4, 'No renderer chunks found')
  return pending
}
function projectSnapshot(stage, bundle) {
  // Build both platforms from the same snapshot even if the editor or Vite
  // updates a source file while the first package is being signed.
  const config = structuredClone(pkg)
  assert.equal(config.private, true)
  assert.equal(config.productName, 'Suzu')
  config.build.electronVersion = pkg.devDependencies.electron
  config.build.mac.notarize = false
  for(const file of ['Go-LICENSE.txt','suzu-reader','suzu-reader.exe','suzu-focus.node','suzu-focus.exe','suzu-credentials',...browser.files.map(f=>'Suzu-Browser/'+f)]){
    const rel='integrations/'+file
    write(stage,rel,read(root,rel))
    if(file.startsWith('suzu-'))fs.chmodSync(path.join(stage,rel),0o755)
  }
  assert.equal(config.build.mac.identity, null)
  assert.equal(config.build.afterPack, './scripts/sign-mac.cjs')
  write(stage, 'scripts/sign-mac.cjs', read(root, 'scripts/sign-mac.cjs'))
  assert.equal(config.build.win.signAndEditExecutable, false)
  delete config.scripts
  delete config.devDependencies
  write(stage, 'package.json', JSON.stringify(config, null, 2))
  const sources = new Set([pkg.main, 'electron/preload.cjs', ...fixedResources.map(name => 'resources/' + name)])
  for (const file of sources) {
    assert(/^(?:electron\/[\w.-]+\.cjs|resources\/(?:personas\/)?[\w@.-]+\.(?:json|png|ico|icns|svg))$/.test(file), file)
    const bytes = read(root, file)
    write(stage, file, bytes)
    if (file.endsWith('.cjs')) {
      for (const [, dep] of bytes.toString().matchAll(commonJS)) {
        if (dep.startsWith('.')) sources.add(path.posix.join(path.posix.dirname(file), dep))
      }
    }
  }
  for (const [name, data] of Object.entries(bundle)) write(stage, 'resources/licenses/' + name, data)
  for (const [module, files] of Object.entries(nodeFiles)) {
    for (const file of files) {
      const rel = 'node_modules/' + module + '/' + file
      write(stage, rel, read(root, rel))
    }
  }
  traverseVite(file => {
    const bytes = read(root, file)
    write(stage, file, bytes)
    return bytes
  })
}

function build(stage, out) {
  const builder = require.resolve('electron-builder/cli.js')
  for (const [platform, arch, source, target] of [
    ['--mac', '--arm64', 'mac-arm64/Suzu.app', mac + '/Suzu.app'],
    ['--win', '--x64', 'win-unpacked', win],
  ]) {
    const args=[builder, platform, 'dir', arch, '--publish', 'never']
    if(process.env.SUZU_ELECTRON_DIST){
      const folder=path.resolve(process.env.SUZU_ELECTRON_DIST)
      const name='electron-v'+pkg.devDependencies.electron+'-'+(target===mac?'darwin-arm64':'win32-x64')+'.zip'
      const checksums=JSON.parse(read(root,'node_modules/electron/checksums.json'))
      assert.equal(hash(read(folder,name)),checksums[name],name)
      args.push('--config.electronDist='+folder)
    }
    run(process.execPath,args,stage)
    fs.mkdirSync(path.dirname(path.join(out, target)), {recursive: true})
    fs.renameSync(path.join(stage, 'build', source), path.join(out, target))
  }
  patchWindows(path.join(out, win, 'Suzu.exe'), read(stage, 'resources/icon.ico'))
}

function versionStrings(meta) {
  const name = meta.productName
  return {
    CompanyName: meta.author, FileDescription: meta.description,
    InternalName: name + '.exe', OriginalFilename: name + '.exe',
    ProductName: name, FileVersion: meta.version, ProductVersion: meta.version,
  }
}

function patchWindows(filename, ico) {
  // electron-builder embeds ASAR integrity first. Replace only the icon and
  // version resources, retaining the application manifest and integrity data.
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(filename))
  const resources = ResEdit.NtExecutableResource.from(exe)
  const {IconGroupEntry, VersionInfo} = ResEdit.Resource
  const icons = ResEdit.Data.IconFile.from(ico).icons.map(i => i.data)
  const original = exe.getAllSections().filter(s => s.info.name !== '.rsrc')
    .map(s => [s.info.name, s.info.virtualAddress, hash(Buffer.from(s.data))])
  for (const g of IconGroupEntry.fromEntries(resources.entries)) {
    IconGroupEntry.replaceIconsForResource(resources.entries, g.id, g.lang, icons)
  }
  for (const v of VersionInfo.fromEntries(resources.entries)) {
    for (const lang of v.getAllLanguagesForStringValues()) {
      v.setFileVersion(pkg.version + '.0', lang.lang)
      v.setProductVersion(pkg.version + '.0', lang.lang)
      v.setStringValues(lang, versionStrings(pkg))
    }
    v.outputToResourceEntries(resources.entries)
  }
  resources.outputResource(exe)
  const edited = Buffer.from(exe.generate())
  const updated = ResEdit.NtExecutable.from(edited).getAllSections().filter(s => s.info.name !== '.rsrc')
    .map(s => [s.info.name, s.info.virtualAddress, hash(Buffer.from(s.data))])
  assert.deepEqual(updated, original, 'Non-resource PE sections changed')
  const temporary = filename + '.tmp'
  fs.writeFileSync(temporary, edited, {mode: 0o755, flag: 'wx'})
  fs.renameSync(temporary, filename)
}

function inspectWindows(folder, archive) {
  const exe = ResEdit.NtExecutable.from(read(folder, 'Suzu.exe'))
  assert(exe.newHeader.isValid() && !exe.is32bit())
  assert.equal(exe.newHeader.fileHeader.machine, 0x8664)
  const entries = ResEdit.NtExecutableResource.from(exe).entries
  const versions = ResEdit.Resource.VersionInfo.fromEntries(entries)
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(entries)
  assert(versions.length && groups.length && entries.some(e => e.type === 24))
  const expected = versionStrings(archive.meta)
  for (const vi of versions) {
    const language = vi.getAllLanguagesForStringValues()[0]
    const actual = vi.getStringValues(language)
    for (const [key, value] of Object.entries(expected)) assert.equal(actual[key], value, key)
  }
  const ico = ResEdit.Data.IconFile.from(archive.icon).icons
  assert(ico.length >= 4)
  for (const g of groups) {
    const items = g.getIconItemsFromEntries(entries)
    assert.equal(items.length, ico.length)
    for (const [i, item] of items.entries()) {
      assert(Buffer.from(item.bin).equals(Buffer.from(ico[i].data.bin)), 'Wrong PE icon: ' + i)
    }
  }
  const integrity = entries.find(e => e.type === 'INTEGRITY' && e.id === 'ELECTRONASAR')
  const asars = JSON.parse(Buffer.from(integrity.bin).toString())
  assert(asars.some(e => e.file === 'resources\\app.asar' && e.alg === 'SHA256' && e.value === archive.header))
  for (const file of ['icudtl.dat', 'ffmpeg.dll', 'd3dcompiler_47.dll', 'resources.pak',
    'locales/zh-CN.pak', 'locales/en-US.pak', 'v8_context_snapshot.bin', 'LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    assert(fs.statSync(path.join(folder, file)).size > 0, file)
  }
  console.log('Windows PE verified: x64, version ' + archive.meta.version + ', ' + ico.length + ' icon sizes, ASAR integrity')
}

function inspectMac(folder, archive) {
  signing.verify(path.join(folder, 'Suzu.app'))
  const exe = 'Suzu.app/Contents/MacOS/Suzu'
  assert.equal(run('/usr/bin/lipo', ['-archs', exe], folder, true), 'arm64')
  const plist = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', 'Suzu.app/Contents/Info.plist'], folder, true))
  assert.equal(plist.CFBundleIdentifier, pkg.build.appId)
  assert.equal(plist.CFBundleShortVersionString, archive.meta.version)
  assert.equal(plist.CFBundleExecutable, 'Suzu')
  assert.equal(plist.CFBundleIconFile, 'icon.icns')
  assert.equal(hash(read(folder, 'Suzu.app/Contents/Resources/icon.icns')), archive.macIcon)
  assert.equal(plist.ElectronAsarIntegrity['Resources/app.asar'].hash, archive.header)
  console.log('macOS bundle verified: arm64, codesign --deep --strict, ASAR integrity')
}

function checkClosure(files) {
  const vite = traverseVite(file => files.get(file))
  const seen = new Set(['electron/main.cjs', 'electron/preload.cjs'])
  for (const file of seen) {
    const bytes = files.get(file)
    assert(bytes?.length, 'Missing main process module: ' + file)
    if (file.endsWith('.json')) continue
    for (const [, dep] of bytes.toString().matchAll(commonJS)) {
      if (isBuiltin(dep) || dep === 'electron') continue
      let target
      if (dep.startsWith('.')) {
        const relative = path.posix.join(path.posix.dirname(file), dep)
        target = ['', '.js', '.json', '/index.js'].map(s => relative + s).find(f => files.has(f))
      } else {
        assert(Object.hasOwn(nodeFiles, dep), 'Unreviewed dependency: ' + dep)
        const folder = 'node_modules/' + dep + '/'
        target = folder + JSON.parse(files.get(folder + 'package.json')).main
      }
      assert(target && files.has(target), 'Missing dependency: ' + file + ' -> ' + dep)
      seen.add(target)
    }
  }
  const allowed = new Set(['package.json', ...seen, ...vite,
    ...fixedResources.map(f => 'resources/' + f),
    'resources/licenses/index.json', 'resources/licenses/' + notices.file,
  ])
  for (const [module, list] of Object.entries(nodeFiles)) {
    for (const name of list) allowed.add('node_modules/' + module + '/' + name)
  }
  assert.deepEqual(new Set(files.keys()), allowed, 'Unexpected or missing ASAR content')
  for(const name of files.keys()){
    assert(!/\.(?:wav|moc3?|safetensors|ckpt|pth|suzu-voice\.zip)$/i.test(name),name)
    if(name.startsWith('resources/personas/'))assert.equal(name,'resources/personas/browse.json')
  }
}

function inspectArchive(folder, target) {
  const res = path.join(folder, target === mac ? 'Suzu.app/Contents/Resources' : 'resources')
  const file = path.join(res, 'app.asar')
  const files = new Map()
  for (const name of asar.listPackage(file)) {
    const rel = name.replace(/^\//, '')
    const stat = asar.statFile(file, rel, false)
    assert(!stat.link && !stat.unpacked, rel)
    if (stat.files) continue
    const bytes = asar.extractFile(file, rel)
    assert.equal(stat.size, bytes.length, rel)
    assert.equal(stat.integrity?.hash, hash(bytes), rel)
    files.set(rel, bytes)
  }
  checkClosure(files)
  const meta = JSON.parse(files.get('package.json'))
  assert(meta.private && meta.main === pkg.main && meta.productName === pkg.productName)
  const license = JSON.parse(files.get('resources/licenses/index.json'))
  const integration=path.join(res,'integrations')
  const extension=path.join(integration,'Suzu-Browser')
  const helper=target===mac?'suzu-reader':'suzu-reader.exe'
  const focus=target===mac?'suzu-focus.node':'suzu-focus.exe'
  const credentials=target===mac?['suzu-credentials']:[]
  assert.deepEqual(new Set(fs.readdirSync(integration)),new Set([helper,focus,...credentials,'Go-LICENSE.txt','Suzu-Browser']))
  assert.deepEqual(new Set(fs.readdirSync(extension)),new Set(browser.files))
  for(const name of browser.files)assert.equal(hash(read(extension,name)),hash(read(root,'integrations/Suzu-Browser/'+name)),name)
  const manifest=JSON.parse(read(extension,'manifest.json'))
  assert.equal(manifest.version,meta.version)
  assert.equal(manifest.manifest_version,3)
  assert.deepEqual(manifest.host_permissions,['https://*/*','http://*/*'])
  assert(!manifest.content_scripts && !manifest.externally_connectable && manifest.incognito==='not_allowed')
  const native=read(integration,helper)
  assert(native.includes(Buffer.from('chrome-extension://'+browser.id+'/')))
  if(target===mac){
    assert.equal(run('/usr/bin/lipo',['-archs',helper],integration,true),'arm64')
    run('/usr/bin/codesign',['--verify','--strict',helper],integration)
    assert.equal(run('/usr/bin/lipo',['-archs',focus],integration,true),'arm64')
    run('/usr/bin/codesign',['--verify','--strict',focus],integration)
    assert.equal(run('/usr/bin/lipo',['-archs',credentials[0]],integration,true),'arm64')
    run('/usr/bin/codesign',['--verify','--strict',credentials[0]],integration)
  }else{
    assert.equal(native.readUInt16LE(native.readUInt32LE(60)+4),0x8664)
    assert.equal(hash(native),hash(read(root,'integrations/'+helper)))
    assert.equal(hash(read(integration,focus)),hash(read(root,'integrations/'+focus)))
  }
  assert.equal(license.sha256, hash(files.get('resources/licenses/' + notices.file)))
  assert.equal(license.sha256, hash(read(folder, notices.file)))
  for(const name of ['runtime','models','voices','private'])assert(!fs.existsSync(path.join(res,name)),name)
  assert.equal(meta.version,pkg.version)
  const header = hash(asar.getRawHeader(file).headerString)
  const fingerprint = hash(JSON.stringify([...files.keys()].sort().map(rel => [rel, hash(files.get(rel))])))
  const icon = files.get('resources/icon.ico')
  const macIcon = hash(files.get('resources/icon.icns'))
  asar.uncache(file)
  console.log(target + ' ASAR: ' + files.size + ' files, ' + license.entries.length + ' notices, no templates, models, Core or voice packs')
  return {meta, header, fingerprint, icon, macIcon}
}

function zipFolder(out, target) {
  run('/usr/bin/bsdtar', [
    '--format', 'zip', '--no-mac-metadata', '--no-xattrs', '--uid', '0', '--gid', '0',
    '--options', 'zip:hdrcharset=UTF-8,zip:compression=deflate,zip:compression-level=6',
    '-cf', target + '.zip', target,
  ], out)
}
async function digestStream(stream, expectedCRC) {
  const sha = createHash('sha256')
  let crc = 0
  for await (const chunk of stream) {
    sha.update(chunk)
    if (expectedCRC !== undefined) crc = crc32(chunk, crc)
  }
  if (expectedCRC !== undefined) assert.equal(crc, expectedCRC, 'ZIP CRC mismatch')
  return sha.digest('hex')
}

function inventory(folder, target) {
  const files = new Map()
  function scan(prefix) {
    for (const item of fs.readdirSync(path.join(folder, prefix), {withFileTypes: true})) {
      // Finder may add these *after* packaging. They are never accepted in a ZIP.
      if (item.name === '.DS_Store' && item.isFile()) continue
      const rel = prefix + item.name
      assert(!['models','voices','private','runtime'].includes(item.name.toLowerCase()),rel)
      assert(!/^(live2d\.min|live2dcubismcore.*)\.js$|\.(?:wav|mp3|flac|ogg|m4a|moc3?|mtn|model3?\.json|exp3?\.json|motion3\.json|sqlite3?|db|pem|key|p12|safetensors|ckpt|pth)$/i.test(item.name),rel)
      if (item.isDirectory()) {scan(rel + '/');continue}
      assert(!item.name.startsWith('.'), 'Unexpected hidden file: ' + rel)
      if (item.isSymbolicLink()) {
        assert(target === mac && rel.startsWith('Suzu.app/Contents/Frameworks/'), 'Unexpected symlink: ' + rel)
        const link = fs.readlinkSync(path.join(folder, rel))
        const dest = path.posix.normalize(path.posix.join(path.posix.dirname(rel), link))
        assert(!path.isAbsolute(link) && dest.startsWith('Suzu.app/Contents/Frameworks/'), rel)
      } else assert(item.isFile(), 'Unexpected file type: ' + rel)
      files.set(target + '/' + rel, path.join(folder, rel))
    }
  }
  scan('')
  return files
}

async function inspectZip(out, target, scratch) {
  const files = inventory(path.join(out, target), target)
  const count = files.size
  const archive = path.join(out, target + '.zip')
  const input = await yauzl.openPromise(archive)
  try {
    for await (const item of input.eachEntry()) {
      const name = item.fileName
      assert(name.startsWith(target + '/') && !item.isEncrypted(), name)
      if (name.endsWith('/')) continue
      assert(files.has(name), 'Unexpected ZIP member: ' + name)
      const file = files.get(name)
      files.delete(name)
      const stat = fs.lstatSync(file)
      const mode = item.externalFileAttributes >>> 16
      assert.equal(mode & 0o170000, stat.mode & 0o170000, name)
      if (target === mac) assert.equal(mode & 0o111, stat.mode & 0o111, name)
      const source = stat.isSymbolicLink() ? hash(fs.readlinkSync(file)) : digestStream(fs.createReadStream(file))
      const packed = digestStream(await input.openReadStreamPromise(item), item.crc32)
      const [expected, actual] = await Promise.all([source, packed])
      assert.equal(actual, expected, name)
    }
  } finally {
    input.close()
  }
  assert.equal(files.size, 0, 'Missing ZIP members')
  if (target === mac) {
    const extracted = path.join(scratch, 'restored')
    run('/usr/bin/ditto', ['-x', '-k', archive, extracted], scratch)
    signing.verify(path.join(extracted, mac, 'Suzu.app'))
  }
  const sum = await digestStream(fs.createReadStream(archive))
  console.log(target + '.zip: ' + count + ' files verified, SHA-256 ' + sum)
  return line(sum, target + '.zip')
}

async function inspect(out, scratch, create) {
  let baseline
  let checksums = ''
  for (const target of targets) {
    const folder = path.join(out, target)
    const archive = inspectArchive(folder, target)
    if (target === mac) {
      inspectMac(folder, archive)
      baseline = archive.fingerprint
    } else {
      inspectWindows(folder, archive)
      assert.equal(archive.fingerprint, baseline, 'Platform packages disagree on application content')
    }
    if (create) zipFolder(out, target)
    const sum = await inspectZip(out, target, scratch)
    const sidecar = target + '.zip.sha256'
    if (create) write(out, sidecar, sum)
    else assert.equal(read(out, sidecar).toString(), sum, sidecar)
    checksums += sum
  }
  if (create) write(out, 'SHA256SUMS.txt', checksums)
  else assert.equal(read(out, 'SHA256SUMS.txt').toString(), checksums)
}

function install(out, dest) {
  // Swap only the seven generated items. Preserve older private builds,
  // including anything the user has since added next to the executables.
  const previous = [], installed = []
  let backup
  fs.mkdirSync(dest, {recursive: true})
  assert(fs.lstatSync(dest).isDirectory(), dest)
  try {
    for (const name of fs.readdirSync(out)) {
      const destination = path.join(dest, name)
      if (fs.lstatSync(destination, {throwIfNoEntry: false})) {
        backup ||= fs.mkdtempSync(path.join(work, 'previous-release-'))
        fs.renameSync(destination, path.join(backup, name))
        previous.push(name)
      }
      fs.renameSync(path.join(out, name), destination)
      installed.push(name)
    }
  } catch (err) {
    for (const name of installed.reverse()) fs.renameSync(path.join(dest, name), path.join(out, name))
    for (const name of previous.reverse()) fs.renameSync(path.join(backup, name), path.join(dest, name))
    throw err
  }
  if (backup) console.log('Previous artifacts kept at', backup)
}

async function main() {
  const {values: flags} = parseArgs({options: {
    'skip-build': {type: 'boolean'}, 'verify-only': {type: 'boolean'}, clean:{type:'boolean'},
    output: {type: 'string', default: 'release'}, help: {type: 'boolean'},
  }})
  if (flags.help) {
    console.log('npm run dist -- [--skip-build | --verify-only] [--clean] [--output .work/<name>]')
    return
  }
  assert.equal(process.platform, 'darwin', 'Build and verify these two local bundles on macOS')
  assert(!(flags['verify-only'] && flags['skip-build']), 'Pass only one mode')
  const destination = path.resolve(root, flags.output)
  assert(destination === path.join(root, 'release') || path.dirname(destination) === work,
    'Output must be release or .work/<name>')
  fs.mkdirSync(work, {recursive: true})
  assert(fs.lstatSync(work).isDirectory())
  const scratch = fs.mkdtempSync(path.join(work, 'package-'))
  try {
    if (flags['verify-only']) {
      await inspect(destination, scratch, false)
    } else {
      if (!flags['skip-build']) {
        run('npm', ['run', 'build:native'], root)
        run('npm', ['run', 'build'], root)
      }
      const source = path.join(scratch, 'app')
      const out = path.join(scratch, 'deliverables')
      const licenses = notices.collect()
      projectSnapshot(source, licenses)
      build(source, out)
      const folders = targets.map(target => path.join(out, target))
      for (const [from, to] of Object.entries(guideFiles)) {
        if (!fs.existsSync(path.join(root, from))) continue
        const doc = read(root, from)
        for (const dest of folders) {
          const document = from === 'models/README.md' ? '模型说明.md' : to
          const linked=doc.toString().replaceAll('](models/README.md)','](模型说明.md)').replaceAll('](runtime/README.md)','](运行库.md)')
          write(dest, document, linked)
        }
      }
      for (const dest of folders) write(dest, notices.file, licenses[notices.file])
      await inspect(out, scratch, true)
      install(out, destination)
    }
    console.log('Verified local bundles:', destination)
  } finally {
    fs.rmSync(scratch, {recursive: true, force: true})
  }
}

// Local pack:win uses the same icon, version and ASAR checks as the release build.
module.exports = async function afterPack({electronPlatformName, appOutDir}) {
  assert.equal(electronPlatformName, 'win32')
  const file = path.join(appOutDir, 'resources', 'app.asar')
  const icon = asar.extractFile(file, path.join('resources', 'icon.ico'))
  const meta = JSON.parse(asar.extractFile(file, 'package.json'))
  assert.equal(meta.version, pkg.version)
  const header = hash(asar.getRawHeader(file).headerString)
  asar.uncache(file)
  patchWindows(path.join(appOutDir, 'Suzu.exe'), icon)
  inspectWindows(appOutDir, {meta, header, icon})
}

if (require.main === module) {
  main().catch(err => { console.error(err); process.exitCode = 1 })
}
