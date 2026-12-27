'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {crc32} = require('node:zlib')
const {createLibrary} = require('../electron/library.cjs')
const {createFolders} = require('../electron/folders.cjs')

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
function files(key, version = 3) {
  return version === 3 ? {
    'demo.model3.json': JSON.stringify({Version: 3, FileReferences: {Moc: 'demo.moc3', Textures: ['tex.png'],
      Motions: {Idle: [{File: 'idle .motion3.json'}]},
      Expressions: [{Name: '笑', File: 'smile.exp3.json'}]}}),
    'demo.moc3': 'MOC3-' + key, 'tex.png': png, 'smile.exp3.json': '{"Parameters":[]}', 'idle .motion3.json': '{"Curves":[]}'
  } : {
    'demo.model.json': JSON.stringify({model: 'demo.moc', textures: ['tex.png'], motions: {idle: [{file: 'idle.mtn'}]}}),
    'demo.moc': 'moc-' + key, 'tex.png': png, 'idle.mtn': '$fps=30\n'
  }
}
async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'suzu-folders-'))
  t.after(() => fs.rm(temp, {recursive: true, force: true}))
  const root = path.join(temp, 'models')
  const cache = path.join(temp, 'library')
  await fs.mkdir(root)
  const library = createLibrary(cache)
  const folders = createFolders({root, library})
  async function add(dir, key, version) {
    await fs.mkdir(dir, {recursive: true})
    for (const [name, bytes] of Object.entries(files(key, version))) await fs.writeFile(path.join(dir, name), bytes)
    return dir
  }
  async function imported(key = 'abc', version = 3) {
    const source = await add(path.join(temp, 'source', key), key, version)
    const {models, warnings} = await library.importPath(source)
    assert.deepEqual(warnings, [])
    return models[0]
  }
  return {temp, root, cache, library, folders, add, imported}
}
function group(name, ...looks) {
  return {id: name, name, models: looks.map(([m, title]) => ({id: m.id, name: title}))}
}
const missing = file => assert.rejects(fs.lstat(file), {code: 'ENOENT'})
const read = file => fs.readFile(file, 'utf8')
const stamp = async file => {
  const stat = await fs.stat(file, {bigint: true})
  return [stat.ino, stat.mtimeNs, stat.ctimeNs]
}

// A stored ZIP for single-model drops and independent archive limit checks.
function zip(input) {
  const local = [], entries = []
  let offset = 0
  for (const [name, value] of Object.entries(input)) {
    const file = Buffer.from(name), data = Buffer.from(value), header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x800, 6)
    header.writeUInt32LE(crc32(data), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(file.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50)
    header.copy(entry, 6, 4)
    entry.writeUInt32LE(offset, 42)
    entries.push(entry, file)
    local.push(header, file, data)
    offset += header.length + file.length + data.length
  }
  const end = Buffer.alloc(22), table = Buffer.concat(entries)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length / 2, 8)
  end.writeUInt16LE(entries.length / 2, 10)
  end.writeUInt32LE(table.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, table, end])
}

test('old and new cached models become portable folders without exposing the cache', async t => {
  const {temp, root, cache, folders, library, imported} = await fixture(t)
  const modern = await imported('three'), classic = await imported('two', 2)
  assert.equal(modern.motions[0].name, 'idle ')
  const groups = [group('空角色'), group('共享', [modern, '夏日'], [classic, '冬日']), group('未分配', [modern, '日常'])]
  const {paths, warnings} = await folders.sync(groups)
  assert.deepEqual(warnings, [])
  assert.deepEqual(await fs.readdir(path.join(root, '空角色')), [])
  assert.equal(paths.get(modern.id), path.join(root, '共享/夏日'))
  assert.equal(await folders.locate(modern.id, '未分配'), path.join(root, '未分配/日常'))
  assert.equal(await folders.locate(modern.id, '空角色'), null)
  const moved = createLibrary(path.join(temp, 'new-cache'))
  for (const [model, name] of [[modern, '夏日'], [classic, '冬日']]) {
    const dir = paths.get(model.id)
    const manifest = name + (model.version === 3 ? '.model3.json' : '.model.json')
    assert.deepEqual((await fs.readdir(dir)).sort(), ['assets', manifest].sort())
    const doc = JSON.parse(await read(path.join(dir, manifest)))
    assert.match(doc.FileReferences?.Moc || doc.model, /^assets\/0000\.moc3?$/)
    const copy = await moved.importPath(dir)
    assert.deepEqual(copy.warnings, [])
    assert.deepEqual(copy.models.map(m => m.id), [model.id])
    const bundle = await library.exportFiles(model.id)
    assert.equal(bundle.files.at(-1).suffix, model.version === 3 ? 'model3.json' : 'model.json')
    const transfer = createLibrary(path.join(temp, 'transfer'))
    const files = bundle.files.map(file => ({bytes: file.bytes, read: () => fs.readFile(file.path),
      name: file === bundle.files.at(-1) ? file.suffix : 'assets/' + file.name}))
    const imported = await transfer.importPortable({name: '原名', version: model.version, files})
    assert.equal(imported.id, model.id)
    assert.equal(imported.name, '原名')
    await assert.rejects(transfer.importPortable({name, version: model.version,
      files: [{...files[0], name: '../bad.moc'}, ...files.slice(1)]}))
  }
  const index = path.join(cache, '.folders.json')
  const tracked = [root, paths.get(modern.id), path.join(paths.get(modern.id), 'assets/0000.moc3'), index]
  const original = await Promise.all(tracked.map(stamp))
  const restarted = createFolders({root, library: createLibrary(cache)})
  const [again, scan] = await Promise.all([restarted.sync(groups), restarted.scan()])
  assert.deepEqual(again.paths, paths)
  assert.deepEqual(scan, {models: [], hints: new Map(), warnings: [], changed: false})
  assert.deepEqual(await Promise.all(tracked.map(stamp)), original)
  assert.equal((await library.list()).length, 2)
})

test('drop hints survive deduplication and unchanged folders require no further import or writes', async t => {
  const {root, cache, library, folders, add, imported} = await fixture(t)
  const already = await imported('known')
  const original = await add(path.join(root, '小雨/蓝色裙子'), 'known')
  const single = await add(path.join(root, '新造型'), 'single')
  const archive = path.join(root, '北风.zip')
  await fs.writeFile(archive, zip(files('zip')))
  const inputs = []
  const load = library.importPath
  library.importPath = async (file, options) => { inputs.push(file); return load(file, options) }
  const result = await folders.scan()
  assert.equal(result.models.length, 3)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.hints.get(already.id), {group: '小雨', name: '蓝色裙子'})
  const hints = [...result.hints.values()]
  assert.ok(hints.some(h => !h.group && h.name === '新造型'))
  assert.ok(hints.some(h => !h.group && h.name === '北风'))
  const free = result.models.filter(m => m.id !== already.id).map(m => [m, result.hints.get(m.id).name])
  const groups = [group('小雨', [already, '蓝色裙子']), group('未分配', ...free)]
  const first = await folders.sync(groups)
  assert.deepEqual(first.warnings, [])
  assert.equal(first.paths.get(already.id), original)
  assert.equal(await read(path.join(original, 'demo.moc3')), 'MOC3-known')
  const index = path.join(cache, '.folders.json')
  const before = await stamp(index)
  inputs.length = 0
  const stable = await folders.scan()
  assert.deepEqual(stable.models, [])
  assert.equal(stable.changed, false)
  assert.deepEqual(stable.hints.get(already.id), {group: '小雨', groupId: '小雨', name: '蓝色裙子'})
  await folders.sync(groups)
  assert.deepEqual(inputs, [])
  assert.deepEqual(await stamp(index), before)
  await add(path.join(root, '小雨/白色裙子'), 'new')
  const additional = await folders.scan()
  assert.equal(additional.hints.size, 4)
  assert.deepEqual(inputs, [path.join(root, '小雨')])
  assert.equal((await library.list()).length, 4)
  const renamed = await folders.sync([group('小晴', [already, '另一套']), groups[1]])
  assert.equal(renamed.paths.get(already.id), path.join(root, '小晴/另一套'))
  assert.equal(await read(path.join(original, 'demo.moc3')), 'MOC3-known')
  assert.equal(await read(path.join(single, 'demo.moc3')), 'MOC3-single')
  assert.deepEqual(await fs.readFile(archive), zip(files('zip')))
})

test('reassignment only retires unchanged application copies and never deletes user edits', async t => {
  const {root, library, folders, imported} = await fixture(t)
  const one = await imported('first'), two = await imported('second'), three = await imported('third')
  const old = await folders.sync([group('原角色', [one, '甲'], [two, '乙'], [three, '丙'])])
  const altered = path.join(old.paths.get(two.id), 'assets/0000.moc3')
  const extra = path.join(old.paths.get(three.id), '原画.txt')
  await fs.writeFile(altered, 'MOC3-edited')
  await fs.writeFile(extra, '用户原件')
  const fresh = await folders.sync([group('新角色', [one, 'A'], [two, 'B'], [three, 'C'])])
  assert.deepEqual(fresh.warnings, [])
  await missing(old.paths.get(one.id))
  assert.equal(await read(altered), 'MOC3-edited')
  assert.equal(await read(extra), '用户原件')
  assert.equal(await read(path.join(fresh.paths.get(two.id), 'assets/0000.moc3')), 'MOC3-second')
  assert.equal((await library.list()).length, 3)
  const changed = await folders.sync([group('新角色', [one, '新名字'], [two, 'B'], [three, 'C'])])
  assert.equal(changed.paths.get(one.id), path.join(root, '新角色/新名字'))
  await missing(fresh.paths.get(one.id))
  assert.equal(await folders.locate(one.id), changed.paths.get(one.id))
})

test('Windows device names, Unicode normalization, case collisions and unrelated folders stay safe', async t => {
  const {root, folders, imported} = await fixture(t)
  const a = await imported('alpha'), b = await imported('beta'), c = await imported('gamma')
  await fs.mkdir(path.join(root, '_CON/É'), {recursive: true})
  const personal = path.join(root, '_CON/É/note.txt')
  await fs.writeFile(personal, 'preserve')
  const groups = [group('CON', [a, 'E\u0301'], [b, 'é'], [c, 'NUL.json']), group('con', [a, ' ../a?*:<>|"\\ ']),
    group('..', [b, '⭐️'.repeat(160)])]
  const result = await folders.sync(groups)
  assert.deepEqual(result.warnings, [])
  const all = []
  for (const role of groups) for (const look of role.models) {
    const dir = await folders.locate(look.id, role.id)
    const parts = path.relative(root, dir).split(path.sep)
    assert.equal(parts.length, 2)
    for (const part of parts) {
      assert.doesNotMatch(part, /[<>:"/\\|?*]|[. ]$|^\.|^(con|nul)(\.|$)/i)
      assert.ok(Buffer.byteLength(part) < 180)
    }
    all.push(dir.toLowerCase().normalize('NFC'))
  }
  assert.equal(new Set(all).size, 5)
  assert.equal(await read(personal), 'preserve')
  const reversed = await folders.sync([...groups].reverse())
  assert.deepEqual(reversed.warnings, [])
  assert.equal(await folders.locate(a.id, 'CON'), result.paths.get(a.id))
})

test('source links, replaced model paths and symlinks to sibling directories are never followed', async t => {
  const {root, temp, library, folders, add, imported} = await fixture(t)
  const outside = await add(path.join(temp, 'not-models'), 'outside')
  // Directory junctions exercise the same link checks without elevated Windows privileges.
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  await fs.symlink(outside, path.join(root, '角色'), linkType)
  const model = await imported('inside')
  assert.equal((await folders.scan()).models.length, 0)
  const role = group('角色', [model, '春'])
  const first = await folders.sync([role])
  assert.deepEqual(first.warnings, [])
  assert.notEqual(first.paths.get(model.id), path.join(root, '角色/春'))
  const target = first.paths.get(model.id)
  await fs.rename(target, path.join(temp, 'previous'))
  await fs.symlink(outside, target, linkType)
  assert.equal(await folders.locate(model.id), null)
  const again = await folders.sync([role])
  assert.notEqual(again.paths.get(model.id), target)
  assert.equal(await read(path.join(outside, 'demo.moc3')), 'MOC3-outside')
  assert.deepEqual((await fs.readdir(outside)).sort(), Object.keys(files('outside')).sort())
  await assert.rejects(createFolders({root: path.join(root, '角色'), library}).scan(), /链接/)
  await assert.rejects(createFolders({root: library.root, library}).scan(), /嵌套/)
  await fs.writeFile(path.join(library.root, model.id, '0000.moc3'), 'MOC3-broken')
  assert.equal(await library.exportFiles(model.id), null)
  const failed = await folders.sync([group('别的角色', [model, '春'])])
  assert.equal(failed.warnings.length, 1)
  assert.ok((await fs.stat(again.paths.get(model.id))).isDirectory())
  assert.deepEqual((await folders.scan()).models.map(m => m.id), [model.id])
})

test('loose model files in the root retain relative assets, shared models avoid recursive copies', async t => {
  const {root, folders, add} = await fixture(t)
  await add(root, 'bare')
  const scan = await folders.scan()
  assert.equal(scan.models.length, 1)
  const [model] = scan.models
  assert.deepEqual(scan.hints.get(model.id), {group: '', name: 'demo'})
  const groups = [group('角色一', [model, '名字']), group('角色二', [model, '名字'])]
  await folders.sync(groups)
  for (let i = 0; i < 3; i++) {
    assert.deepEqual((await folders.scan()).models, [])
    await folders.sync(groups)
  }
  for (const g of groups) assert.deepEqual(await fs.readdir(path.join(root, g.name)), ['名字'])
})

test('a 132-model local collection imports in one pass while ZIPs keep the 128-model cap', async t => {
  const {root, temp, folders, library, add} = await fixture(t)
  const archive = {}
  for (let i = 0; i < 132; i++) {
    const key = String(i)
    await add(path.join(root, '合集', key), key)
    for (const [file, data] of Object.entries(files(key))) archive[key + '/' + file] = data
  }
  const result = await folders.scan()
  assert.equal(result.models.length, 132)
  assert.deepEqual(result.warnings, [])
  assert.equal(result.hints.size, 132)
  const file = path.join(temp, 'archive.zip')
  await fs.writeFile(file, zip(archive))
  const limited = await library.importPath(file)
  assert.equal(limited.models.length, 128)
  assert.match(limited.warnings[0], /128/)
})

test('existing role IDs disambiguate Windows-equivalent names, and role packages require preview', async t => {
  const {root, folders, add} = await fixture(t)
  const groups = [group('A?'), group('A*')]
  await folders.sync(groups)
  await add(path.join(root, 'A_ (2)/蓝色裙子/model'), 'nested')
  await fs.writeFile(path.join(root, '不自动读取.suzu.zip'), zip(files('bundle')))
  const contents = {}
  for (const [role, look] of [['风', '春'], ['雨', '夏']]) {
    for (const [name, bytes] of Object.entries(files(look))) contents[role + '/' + look + '/' + name] = bytes
  }
  await fs.writeFile(path.join(root, '衣橱.zip'), zip(contents))
  const scan = await folders.scan()
  assert.equal(scan.models.length, 3)
  assert.equal(scan.warnings.length, 1)
  assert.match(scan.warnings[0], /角色包/)
  const hints = [...scan.hints.values()]
  assert.deepEqual(hints.find(h => h.groupId), {group: 'A*', groupId: 'A*', name: '蓝色裙子'})
  assert.ok(hints.some(h => h.group === '风' && h.name === '春'))
  assert.ok(hints.some(h => h.group === '雨' && h.name === '夏'))
})

test('file-manager metadata does not cause recursive imports, missing folders can be regenerated', async t => {
  const {root, folders, imported} = await fixture(t)
  const model = await imported('metadata')
  const groups = [group('晴', [model, '晴天'])]
  const {paths} = await folders.sync(groups)
  const dir = paths.get(model.id)
  await fs.writeFile(path.join(dir, '.DS_Store'), 'finder')
  await fs.writeFile(path.join(dir, 'assets/desktop.ini'), 'explorer')
  assert.equal(await folders.locate(model.id), dir)
  assert.equal((await folders.scan()).changed, false)
  assert.deepEqual((await folders.scan()).models, [])
  await fs.rename(dir, path.join(root, '.outside'))
  assert.equal((await folders.scan()).changed, true)
  await folders.sync(groups)
  assert.equal(await folders.locate(model.id), dir)
  assert.equal(await read(path.join(root, '.outside/.DS_Store')), 'finder')
  assert.equal((await folders.scan()).changed, false)
})

test('an interrupted copy does not leave a second bare model to import', async t => {
  const {root, library, folders, imported} = await fixture(t)
  const model = await imported('interrupt')
  const exportFiles = library.exportFiles
  library.exportFiles = async id => {
    const data = await exportFiles(id)
    data.files[1].path += '.missing'
    return data
  }
  const groups = [group('夏日', [model, '备用'])]
  const failed = await folders.sync(groups)
  assert.equal(failed.warnings.length, 1)
  assert.deepEqual(await fs.readdir(path.join(root, '夏日')), [])
  assert.deepEqual((await folders.scan()).models, [])
  library.exportFiles = exportFiles
  assert.deepEqual((await folders.sync(groups)).warnings, [])
  assert.equal(await folders.locate(model.id), path.join(root, '夏日/备用'))
})

test('shared textures and bare MOCs get independent copies while the original layout stays intact', async t => {
  const {root, temp, folders, add} = await fixture(t)
  const first = await add(path.join(root, '自制/白昼'), 'day')
  const second = await add(path.join(root, '自制/黑夜'), 'night')
  const config = JSON.parse(await read(path.join(first, 'demo.model3.json')))
  config.FileReferences.Textures[0] = '../共享.png'
  await fs.rename(path.join(first, 'tex.png'), path.join(root, '自制/共享.png'))
  await fs.writeFile(path.join(first, 'demo.model3.json'), JSON.stringify(config))
  await fs.unlink(path.join(second, 'demo.model3.json'))
  const {models, hints, warnings} = await folders.scan()
  assert.deepEqual(warnings, [])
  assert.equal(models.length, 2)
  const groups = [group('自制', ...models.map(m => [m, hints.get(m.id).name]))]
  const output = await folders.sync(groups)
  assert.deepEqual(output.warnings, [])
  const restored = createLibrary(path.join(temp, 'recovered'))
  for (const model of models) {
    const target = output.paths.get(model.id)
    assert.ok(target !== first && target !== second)
    const imported = await restored.importPath(target)
    assert.deepEqual(imported.models.map(m => m.id), [model.id])
  }
  assert.deepEqual(JSON.parse(await read(path.join(first, 'demo.model3.json'))), config)
  await missing(path.join(second, 'demo.model3.json'))
  assert.deepEqual(await fs.readFile(path.join(root, '自制/共享.png')), png)
  assert.deepEqual((await folders.scan()).models, [])
})

for (const mode of ['watch', 'manual']) {
  test(mode + ' detects in-place edits, ignores its own writes and preserves both versions', async t => {
    const {root, cache, folders, imported} = await fixture(t)
    const old = await imported('before')
    const groups = [group('角色', [old, 'É'])]
    const {paths} = await folders.sync(groups)
    const original = paths.get(old.id)
    const asset = path.join(original, 'assets/0000.moc3')
    const index = path.join(cache, '.folders.json')
    const snapshot = await stamp(index)
    const touched = mode === 'watch' ? new Set(['角色\\E\u0301\\assets\\0000.moc3']) : null
    const own = await folders.scan({touched})
    assert.equal(own.changed, false)
    assert.deepEqual(own.models, [])
    assert.deepEqual(await stamp(index), snapshot)
    await fs.writeFile(asset, 'MOC3-edited')
    await fs.utimes(asset, 1700000000, 1700000000)
    const scan = await folders.scan({touched})
    assert.equal(scan.changed, true)
    assert.equal(scan.models.length, 1)
    const edited = scan.models[0]
    assert.notEqual(edited.id, old.id)
    assert.deepEqual(scan.hints.get(edited.id), {group: '角色', groupId: '角色', name: 'É'})
    const both = [group('角色', [old, 'É'], [edited, 'É'])]
    const result = await folders.sync(both)
    assert.deepEqual(result.warnings, [])
    assert.equal(result.paths.get(edited.id), original)
    const copy = result.paths.get(old.id)
    assert.notEqual(copy, original)
    assert.equal(await read(path.join(copy, 'assets/0000.moc3')), 'MOC3-before')
    assert.equal(await read(asset), 'MOC3-edited')
    const settled = await stamp(index)
    const restarted = createFolders({root, library: createLibrary(cache)})
    const echo = await restarted.scan({touched: [path.relative(root, copy) + '/assets/0000.moc3']})
    assert.equal(echo.changed, false)
    assert.deepEqual(echo.models, [])
    await restarted.sync(both)
    assert.deepEqual(await stamp(index), settled)
  })
}
