'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { crc32, deflateRawSync } = require('node:zlib')
const { createLibrary } = require('../electron/library.cjs')

// Synthetic header fixtures exercise file transport only. No SDK, network,
// downloaded models, game assets or platform-specific archive tool is needed.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const moc = Buffer.from('MOC3\x03\x00example')
const moc2 = Buffer.from('moc\x0b\x00example')
const bytes = data => Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))
const minimal = {
  'demo.model3.json': {Version: 3, FileReferences: {Moc: 'demo.moc3', Textures: ['textures/main.png']}},
  'demo.moc3': moc, 'textures/main.png': png
}
async function tree(root, files) {
  for (const [file, data] of Object.entries(files)) {
    const full = path.join(root, file)
    await fs.mkdir(path.dirname(full), {recursive: true})
    await fs.writeFile(full, bytes(data))
  }
}
async function fixture(t, files = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'suzu-models-'))
  t.after(() => fs.rm(dir, {recursive: true, force: true}))
  const src = path.join(dir, '模型 库')
  const cache = path.join(dir, 'cache')
  await fs.mkdir(src)
  await tree(src, files)
  return {src, cache, dir, library: createLibrary(cache)}
}

// Minimal deflated central-directory ZIP writer so traversal, CRC and
// encoding tests do not depend on the platform's zip utility.
function archive(files, options = {}) {
  const local = [], directory = []
  let offset = 0
  for (const [file, contents] of Object.entries(files)) {
    const name = Buffer.from(file)
    const raw = bytes(contents)
    const data = deflateRawSync(raw)
    const metadata = Buffer.alloc(26)
    metadata.writeUInt16LE(20, 0)
    metadata.writeUInt16LE(options.flags ?? 0x800, 2)
    metadata.writeUInt16LE(8, 4)
    metadata.writeUInt32LE(options.crc ?? crc32(raw), 10)
    metadata.writeUInt32LE(data.length, 14)
    metadata.writeUInt32LE(options.size ?? raw.length, 18)
    metadata.writeUInt16LE(name.length, 22)
    const header = Buffer.concat([Buffer.from('504b0304', 'hex'), metadata, name])
    local.push(header, data)
    const central = Buffer.concat([Buffer.from('504b01021403', 'hex'), metadata, Buffer.alloc(14), name])
    central.writeUInt32LE(options.attr ?? 0, 38)
    central.writeUInt32LE(offset, 42)
    directory.push(central)
    offset += header.length + data.length
  }
  const table = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(directory.length, 8)
  end.writeUInt16LE(directory.length, 10)
  end.writeUInt32LE(table.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, table, end])
}

const manifest = async (library, model) => JSON.parse(await fs.readFile(library.resolve(model.id, model.entry), 'utf8'))
const readAsset = (library, model, ref) => fs.readFile(library.resolve(model.id, path.posix.join(path.posix.dirname(model.entry), ref)))

test('Cubism 3+ follows parent references inside a selected folder, normalizes Unicode and keeps only relevant files', async t => {
  const entry = '小组/子目录/青空.model3.json'
  const config = {
    Version: 3,
    FileReferences: {
      Moc: '..\\资源\\身体.MOC3', Textures: ['../图层/É.png'],
      DisplayInfo: '../资源/info.cdi3.json', Physics: '../资源/风.physics3.json',
      UserData: '../资源/数据.userdata3.json', Pose: '../资源/pose.pose3.json',
      Expressions: [{Name: '眨眼', File: '../资源/脸.exp3.json'}],
      Motions: {Idle: [{Name: '平静', File: '../资源/动.motion3.json', FadeInTime: 0.4, Sound: 'https://evil.invalid/sound'}]},
      Remote: 'file:///other'
    },
    HitAreas: [{Id: 'Head1', Name: '头部'}], Layout: {CenterX: 0},
    Groups: [{Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen']}],
    ExternalScript: 'https://evil.invalid/script'
  }
  const {src, cache, library} = await fixture(t, {
    [entry]: '\ufeff' + JSON.stringify(config),
    '小组/资源/身体.moc3': moc, '小组/图层/e\u0301.png': png,
    '小组/资源/info.cdi3.json': {Parameters: [{Id: 'ParamEyeLOpen', Name: '左眼'}]},
    '小组/资源/风.physics3.json': {PhysicsSettings: []},
    '小组/资源/数据.userdata3.json': {UserData: []},
    '小组/资源/pose.pose3.json': {Groups: []},
    '小组/资源/脸.exp3.json': {Parameters: []},
    '小组/资源/动.motion3.json': {Curves: []},
    '小组/资源/secret.json': {private: true},
    '小组/资源/不要执行.js': 'throw new Error()'
  })
  const narrower = await library.importPath(path.join(src, entry))
  assert.deepEqual(narrower.models, [])
  assert.match(narrower.warnings[0], /上级文件夹/)
  const result = await library.importPath(src)
  assert.deepEqual(result.warnings, [])
  assert.equal(result.models.length, 1)
  const model = result.models[0]
  assert.equal(model.entry, entry)
  assert.equal(model.version, 3)
  assert.equal(model.generated, false)
  assert.equal(model.name, '青空')
  assert.deepEqual(model.motions, [{group: 'Idle', index: 0, name: '平静'}])
  assert.deepEqual(model.expressions, ['眨眼'])
  assert.deepEqual(model.hitAreas, ['头部'])
  const doc = await manifest(library, model)
  assert.deepEqual(doc.Groups, config.Groups)
  assert.deepEqual(doc.Layout, config.Layout)
  assert.doesNotMatch(JSON.stringify(doc), /evil|file:\/\/|\.js"|https:/)
  assert.equal(doc.FileReferences.Motions.Idle[0].FadeInTime, 0.4)
  assert.deepEqual(await readAsset(library, model, doc.FileReferences.Moc), moc)
  assert.deepEqual(await readAsset(library, model, doc.FileReferences.Textures[0]), png)
  const display = JSON.parse(await readAsset(library, model, doc.FileReferences.DisplayInfo))
  assert.equal(display.Parameters[0].Name, '左眼')
  assert.equal(library.resolve(model.id, '小组/资源/secret.json'), null)
  assert.equal(library.resolve(model.id, 'index.json'), null)
  assert.equal(library.resolve(model.id, '../index.json'), null)
  assert.equal(library.resolve(model.id, '/index.json'), null)
  assert.equal(library.resolve('../' + model.id, entry), null)
  await fs.rm(src, {recursive: true})
  const reopened = createLibrary(cache)
  assert.deepEqual(await reopened.list(), [model])
  assert.deepEqual(await manifest(reopened, model), doc)
})

test('Cubism 2 preserves init data, hit areas, fallback motion names and expression references', async t => {
  const v2 = {
    name: '旧装', model: 'old.moc', textures: ['old.png'],
    init_params: [{id: 'PARAM_HAT', val: 1}], init_opacities: [{id: 'PARTS_A', val: 0}],
    hit_areas: [{id: 'D_HEAD', name: 'head'}], layout: {x: 0},
    motions: {idle: [{file: 'loop.mtn', fade_in: 120, fade_out: 100, sound: 'bad.mp3'}]},
    expressions: [{name: 'blink', file: 'blink.exp.json'}],
    pose: 'old.pose.json', physics: 'old.physics.json'
  }
  const {src, library} = await fixture(t, {
    'old.model.json': v2, 'old.moc': moc2, 'old.png': png, 'loop.mtn': '$fps=30\nPARAM_X=0,0\n',
    'blink.exp.json': {params: []}, 'old.pose.json': {parts_visible: []}, 'old.physics.json': {physics_hair: []}
  })
  const {models: [model], warnings} = await library.importPath(path.join(src, 'old.model.json'))
  assert.deepEqual(warnings, [])
  assert.equal(model.version, 2)
  assert.equal(model.name, '旧装')
  assert.deepEqual(model.hitAreas, ['head'])
  const doc = await manifest(library, model)
  assert.equal(doc.motions.idle[0].name, 'loop')
  assert.equal(doc.motions.idle[0].fade_in, 120)
  assert.equal(doc.motions.idle[0].sound, undefined)
  assert.equal(doc.expressions[0].name, 'blink')
  assert.deepEqual(doc.init_params, v2.init_params)
  assert.deepEqual(doc.init_opacities, v2.init_opacities)
  assert.deepEqual(await readAsset(library, model, doc.model), moc2)
})

test('generates manifests for bare MOCs and picks one atlas resolution in natural order', async t => {
  const low = Buffer.concat([png, Buffer.from('low')])
  const high = Buffer.concat([png, Buffer.from('high')])
  const {src, library} = await fixture(t, {
    '茶/茶.moc3': moc, '茶/茶.1024/texture_00.png': low,
    '茶/茶.2048/texture_10.png': high, '茶/茶.2048/texture_2.png': png,
    '茶/preview.png': low, '茶/expressions/happy.exp3.json': {Parameters: []},
    '茶/motions/tap_head_2.motion3.json': {Curves: []},
    '茶/motions/idle_1.motion3.json': {Curves: []},
    '茶/茶.physics3.json': {PhysicsSettings: []}, '茶/茶.cdi3.json': {Parameters: []},
    '旧版/旧版.moc': moc2, '旧版/texture_00.png': png, '旧版/idle.mtn': '$fps=30\n',
    '旧版/sleep.exp.json': {params: []}
  })
  const result = await library.importPath(src)
  assert.deepEqual(result.warnings, [])
  assert.equal(result.models.length, 2)
  const model = result.models.find(m => m.version === 3)
  assert.equal(model.generated, true)
  assert.equal(model.textures, 2)
  assert.equal(model.entry, '茶/茶.model3.json')
  assert.deepEqual(model.expressions, ['happy'])
  assert.deepEqual(model.motions.map(row => row.group), ['Idle', 'TapHead'])
  const refs = (await manifest(library, model)).FileReferences
  assert.ok(refs.Physics && refs.DisplayInfo)
  assert.deepEqual(await readAsset(library, model, refs.Textures[0]), png)
  assert.deepEqual(await readAsset(library, model, refs.Textures[1]), high)
  const old = result.models.find(m => m.version === 2)
  assert.deepEqual(old.expressions, ['sleep'])
  assert.equal(old.motions[0].group, 'idle')
  const direct = await library.importPath(path.join(src, '茶/茶.moc3'))
  assert.equal(direct.models[0].id, model.id)
})

test('same content deduplicates across JSON, directory, ZIP and concurrent scans, changed data creates a new model', async t => {
  const {src, cache, library} = await fixture(t, minimal)
  const zip = path.join(src, '抹茶.zip')
  const packed = Object.fromEntries(Object.entries(minimal).map(([k, v]) => ['子目录/' + k, v]))
  await fs.writeFile(zip, archive({...packed, '__MACOSX/._example': 'ignored'}, {flags: 0}))
  const results = await Promise.all([zip, src, path.join(src, 'demo.model3.json')].map(f => library.importPath(f)))
  for (const result of results) {
    assert.deepEqual(result.warnings, [])
    assert.equal(result.models.length, 1)
    assert.equal(result.models[0].id, results[0].models[0].id)
  }
  const first = results[0].models[0]
  assert.equal(first.entry, '子目录/demo.model3.json')
  assert.deepEqual(await library.list(), [first])
  await fs.appendFile(path.join(src, 'demo.moc3'), 'changed')
  const after = await library.importPath(src)
  assert.equal(after.models.length, 2)
  assert.equal((await fs.readdir(cache)).length, 2)
  assert.equal((await library.list()).length, 2)
})

test('unsafe or malformed required model files are rejected without copying unrelated files', async t => {
  const {src, library} = await fixture(t)
  for (const [bad, reason] of [
    ['https://example.invalid/test.moc3', /相对文件/],
    ['file:///etc/passwd', /相对文件/],
    ['\\\\server\\file.moc3', /绝对路径/],
    ['C:\\test.moc3', /相对文件/],
    ['../test.moc3', /上级文件夹/],
    ['missing.moc3', /找不到/]
  ]) {
    await tree(src, {'demo.model3.json': {FileReferences: {Moc: bad}}})
    const rejected = await library.importPath(src)
    assert.equal(rejected.models.length, 0)
    assert.match(rejected.warnings[0], reason)
  }
  for (const [bad, reason] of [
    [{'demo.moc3': 'bad-data'}, /文件头/],
    [{'textures/main.png': 'not a PNG'}, /PNG/],
    [{'demo.model3.json': '{'}, /JSON/]
  ]) {
    await tree(src, {...minimal, ...bad})
    const result = await library.importPath(src)
    assert.deepEqual(result.models, [])
    assert.match(result.warnings[0], reason)
  }
  const huge = Buffer.from(png)
  huge.writeUInt32BE(0xffffffff, 16)
  await tree(src, {...minimal, 'textures/main.png': huge})
  assert.match((await library.importPath(src)).warnings[0], /像素/)
  assert.deepEqual(await library.list(), [])
})

test('links in sources and replacement links in the cache are denied', {skip: process.platform === 'win32'}, async t => {
  const {src, dir, library} = await fixture(t, minimal)
  const external = path.join(dir, 'external.png')
  const texture = path.join(src, 'textures/main.png')
  await fs.rename(texture, external)
  await fs.symlink(external, texture)
  assert.equal((await library.importPath(src)).models.length, 0)
  await fs.unlink(texture)
  await fs.copyFile(external, texture)
  const model = (await library.importPath(src)).models[0]
  const file = library.resolve(model.id, model.entry)
  await fs.unlink(file)
  await fs.symlink(external, file)
  assert.equal(library.resolve(model.id, model.entry), null)
  assert.deepEqual(await library.list(), [])
  assert.deepEqual((await library.importPath(src)).models, [model])
  assert.deepEqual(await fs.readFile(external), png)
})

test('rejects ZIP path traversal, links, decompression limits, corrupt CRCs and malformed archives', async t => {
  const {src, library} = await fixture(t)
  const zip = path.join(src, 'test.zip')
  for (const payload of [
    archive({'../unsafe.json': '{}'}), archive({'a\\..\\unsafe.json': '{}'}),
    archive({'/tmp/unsafe.json': '{}'}), archive({'C:\\unsafe.json': '{}'}),
    archive(minimal, {attr: 0xa1ff0000}), archive(minimal, {size: 1100000000}),
    archive(minimal, {flags: 1}), Buffer.from('not-a-zip')
  ]) {
    await fs.writeFile(zip, payload)
    await assert.rejects(library.importPath(zip))
  }
  await fs.writeFile(zip, archive(minimal, {crc: 0}))
  const corrupt = await library.importPath(zip)
  assert.deepEqual(corrupt.models, [])
  assert.match(corrupt.warnings[0], /校验/)
  assert.deepEqual(await library.list(), [])
})

test('missing optional files leave working entries, preserve motion indices, and remove remote links', async t => {
  const {src, library} = await fixture(t, {
    ...minimal, 'demo.model3.json': {
      FileReferences: {
        ...minimal['demo.model3.json'].FileReferences,
        Physics: '../outside.physics3.json',
        Motions: {Idle: [{File: 'https://evil.invalid/remote.json'}, {File: 'ok.motion3.json'}]},
        Expressions: [{File: 'missing.exp3.json'}]
      }
    },
    'ok.motion3.json': {Curves: []}
  })
  const {models: [model], warnings} = await library.importPath(src)
  assert.deepEqual(warnings, [])
  assert.equal(model.warnings.length, 3)
  assert.deepEqual(model.expressions, [])
  assert.deepEqual(model.motions, [{group: 'Idle', index: 0, name: 'ok'}])
  const json = await manifest(library, model)
  assert.equal(json.FileReferences.Physics, undefined)
  assert.equal(json.FileReferences.Expressions, undefined)
  assert.doesNotMatch(JSON.stringify(json), /evil|outside|missing/)
})

test('empty library, non-model ZIP, unsupported source and interrupted cache entries', async t => {
  const {src, cache, library} = await fixture(t)
  assert.deepEqual(await library.list(), [])
  assert.deepEqual(await library.importPath(src), {models: [], warnings: []})
  await tree(src, {'empty.zip': archive({'notes.md': 'hello'}), 'notes.txt': 'hello'})
  const empty = await library.importPath(path.join(src, 'empty.zip'))
  assert.match(empty.warnings[0], /没有可识别/)
  await assert.rejects(library.importPath(path.join(src, 'notes.txt')), /支持/)
  await assert.rejects(library.importPath('relative'), /本机/)
  await tree(cache, {'.import-old/index.json': '{}', ['a'.repeat(64) + '/index.json']: '{'})
  assert.deepEqual(await library.list(), [])
})

test('legacy neutral expressions keep their fades and gain an empty parameter list, unrelated JSON stays private', async t => {
  const {src, library} = await fixture(t, {
    'model.json': {
      model: 'test.moc', textures: ['a.png'], version: '1.0',
      init_params: [{id: 'PARAM_TEST', value: 0.8}],
      expressions: [{name: 'default', file: 'neutral.exp.json'}, {name: 'wrong', file: 'config.json'}],
      motions: {idle: ['m.mtn']}, physics: 'config.json'
    },
    'neutral.exp.json': {type: 'Live2D Expression', fade_in: 500, fade_out: 500},
    'a.png': png, 'test.moc': moc2, 'config.json': {secret: 'private'},
    'm.mtn': '$fps=30\nPARAM_X=0,0'
  })
  const {models: [m], warnings} = await library.importPath(src)
  assert.deepEqual(warnings, [])
  assert.deepEqual(m.expressions, ['default'])
  assert.equal(m.warnings.length, 2)
  const doc = await manifest(library, m)
  assert.equal(doc.version, '1.0')
  assert.equal(doc.init_params[0].val, 0.8)
  assert.equal(doc.physics, undefined)
  assert.equal(doc.motions.idle[0].name, 'm')
  assert.deepEqual(JSON.parse(await readAsset(library, m, doc.expressions[0].file)), {
    type: 'Live2D Expression', fade_in: 500, fade_out: 500, params: []
  })
  assert.equal(library.resolve(m.id, 'config.json'), null)
})

test('v1, v2 and v3 subtrees keep separate textures and motion groups across sibling asset paths', async t => {
  const {src, library} = await fixture(t, {
    'v1/旧版/model.json': {version: '1.0', model: 'data/hero.moc', textures: ['atlas/face.png']},
    'v1/旧版/data/hero.moc': moc2, 'v1/旧版/atlas/face.png': png,
    'v1/旧版/motions/idle01.mtn': '$fps=30\n', 'v1/旧版/expressions/old.json': {params: []},
    'v2/春装/hero.model3.json': {Version: 3, FileReferences: {Moc: 'moc/hero.moc3'}},
    'v2/春装/moc/hero.moc3': moc, 'v2/春装/textures/texture_00.png': png,
    'v2/春装/expressions/smile.exp3.json': {Parameters: []},
    'v2/春装/motions/idle01.motion3.json': {Curves: []},
    'v3/冬装/model/hero.moc3': Buffer.concat([moc, Buffer.from('v3')]),
    'v3/冬装/textures/texture_00.png': Buffer.concat([png, Buffer.from('winter')]),
    'v3/冬装/expressions/snow.exp3.json': {Parameters: []},
    'v3/冬装/motions/nod01.motion3.json': {Curves: []},
    'v3/冬装/motions/nod02.motion3.json': {Curves: []}
  })
  const result = await library.importPath(src)
  assert.deepEqual(result.warnings, [])
  assert.equal(result.models.length, 3)
  const [old, spring, winter] = ['v1/', 'v2/', 'v3/'].map(prefix => result.models.find(m => m.entry.startsWith(prefix)))
  assert.equal(old.version, 2)
  assert.deepEqual(old.expressions, ['old'])
  assert.deepEqual(old.motions.map(i => i.group), ['idle'])
  assert.equal(spring.version, 3)
  assert.deepEqual(spring.expressions, ['smile'])
  assert.deepEqual(spring.motions.map(i => i.group), ['Idle'])
  assert.equal(winter.generated, true)
  assert.deepEqual(winter.expressions, ['snow'])
  assert.deepEqual(winter.motions.map(i => [i.group, i.index]), [['nod', 0], ['nod', 1]])
  assert.equal(spring.name, 'hero · 春装')
  assert.equal(winter.name, 'hero · 冬装')
  const file = (await manifest(library, winter)).FileReferences.Textures[0]
  assert.deepEqual(await readAsset(library, winter, file), Buffer.concat([png, Buffer.from('winter')]))
  const subset = await library.importPath(path.join(src, 'v2/春装/hero.model3.json'))
  assert.equal(subset.models[0].id, spring.id)
})

test('a directory with two bare MOCs never borrows an atlas from a similarly named sibling', async t => {
  const {src, library} = await fixture(t, {
    'hero.moc3': moc, 'hero.1024/texture_00.png': png,
    'hero_2.moc3': Buffer.concat([moc, Buffer.from('2')]),
    'hero_2.2048/texture_00.png': Buffer.concat([png, Buffer.from('2')])
  })
  const {models, warnings} = await library.importPath(src)
  assert.deepEqual(warnings, [])
  assert.equal(models.length, 2)
  const first = models.find(m => m.entry === 'hero.model3.json')
  const ref = (await manifest(library, first)).FileReferences.Textures[0]
  assert.deepEqual(await readAsset(library, first, ref), png)
})

test('same-size cache corruption is detected, hidden from the renderer, and repairable from the original', async t => {
  const {src, cache, library} = await fixture(t, minimal)
  const {models: [m]} = await library.importPath(src)
  const full = library.resolve(m.id, m.entry)
  const data = await fs.readFile(full)
  data[0] = 0
  await fs.writeFile(full, data)
  assert.deepEqual(await createLibrary(cache).list(), [])
  const result = await library.importPath(src)
  assert.deepEqual(result.models, [m])
  assert.equal((await manifest(library, m)).Version, 3)
})

test('large assets and later batches are verified before exposing or repairing a model', async t => {
  const textures = Array.from({length: 20}, (_, i) => 'tex/' + i + '.png')
  const {src, cache, library} = await fixture(t, {
    'demo.model3.json': {Version: 3, FileReferences: {Moc: 'demo.moc3', Textures: textures}},
    'demo.moc3': Buffer.concat([moc, Buffer.alloc(600000)]),
    ...Object.fromEntries(textures.map(name => [name, png]))
  })
  const {models: [m]} = await library.importPath(src)
  const reopened = createLibrary(cache)
  assert.deepEqual(await reopened.list(), [m])
  const refs = (await manifest(reopened, m)).FileReferences
  for (const ref of [refs.Moc, refs.Textures.at(-1)]) {
    const filename = reopened.resolve(m.id, ref)
    const data = await fs.readFile(filename)
    data[data.length - 1] ^= 1
    await fs.writeFile(filename, data)
    assert.deepEqual(await createLibrary(cache).list(), [])
    assert.deepEqual((await reopened.importPath(src)).models, [m])
  }
})

test('nested ZIP entry names containing Unicode, spaces and URL punctuation map to renderer-safe paths', async t => {
  const {src, library} = await fixture(t)
  const header = '衣柜 #100%/白色?'
  const files = Object.fromEntries(Object.entries(minimal).map(([k, v]) => [header + '/' + k, v]))
  await tree(src, {'一组/演出.zip': archive(files)})
  const {models: [m], warnings} = await library.importPath(src)
  assert.deepEqual(warnings, [])
  assert.doesNotMatch(m.entry, /[#?%]/)
  const base = new URL('suzu://app/models/' + m.id + '/' + m.entry.split('/').map(encodeURIComponent).join('/'))
  const doc = await manifest(library, m)
  const modelURL = new URL(doc.FileReferences.Moc, base)
  const logical = decodeURIComponent(modelURL.pathname.split('/').slice(3).join('/'))
  assert.deepEqual(await fs.readFile(library.resolve(m.id, logical)), moc)
})

test('selecting a MOC directly finds a differently named sibling manifest and preserves its custom group', async t => {
  const {src, library} = await fixture(t, {
    'blue.model3.json': {Version: 3, FileReferences: {
      Moc: 'body.moc3', Textures: ['私有图层/main.png'],
      Motions: {BlueCustom: [{File: '动作/01.motion3.json', FadeOutTime: 0.5}]}
    }},
    'unrelated.model3.json': '{broken',
    'body.moc3': moc, '私有图层/main.png': png, '动作/01.motion3.json': {Curves: []}
  })
  const direct = await library.importPath(path.join(src, 'body.moc3'))
  assert.deepEqual(direct.warnings, [])
  const [m] = direct.models
  assert.equal(m.generated, false)
  assert.equal(m.name, 'blue')
  assert.equal(m.motions[0].group, 'BlueCustom')
  const config = await library.importPath(path.join(src, 'blue.model3.json'))
  assert.deepEqual(config, direct)
})

test('a damaged cache index cannot pass invalid motion lists to wardrobe initialization', async t => {
  const {src, cache, library} = await fixture(t, minimal)
  const {models: [m]} = await library.importPath(src)
  const index = path.join(cache, m.id, 'index.json')
  const content = JSON.parse(await fs.readFile(index, 'utf8'))
  content.model.motions = {bad: 'data'}
  await fs.writeFile(index, JSON.stringify(content))
  assert.deepEqual(await library.list(), [])
  assert.equal(library.resolve(m.id, m.entry), null)
  assert.deepEqual((await library.importPath(src)).models, [m])
})
