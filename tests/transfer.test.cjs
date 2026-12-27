'use strict'

require('./fixtures.cjs')
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {crc32} = require('node:zlib')
const yauzl = require('yauzl')
const {createTransfer} = require('../electron/transfer.cjs')
const {createLibrary} = require('../electron/library.cjs')
const {openStore} = require('../electron/data.cjs')
const {zipWriter} = require('../electron/zip-writer.cjs')
const {exportPreset, validatePreset} = require('../electron/personas.cjs')
const ui = require('../resources/ui.json')

// Synthetic transport fixtures. No real user data, Core, external service or
// platform-specific ZIP binary is needed.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const assets = {
  '春/春.model3.json': {FileReferences: {
    Moc: '春.moc3', Textures: ['春.png'], Physics: 'spring.physics3.json',
    Motions: {Idle: [{File: '风 .motion3.json'}]}, Expressions: [{Name: '笑', File: '笑.exp3.json'}]
  }},
  '春/春.moc3': 'MOC3\x03\x00demo',
  '春/春.png': png,
  '春/春.physics3.json': {PhysicsSettings: []},
  '春/风 .motion3.json': {Curves: []},
  '春/笑.exp3.json': {Parameters: []},
  '春/live2dcubismcore.min.js': 'private core',
  '春/private.json': {text: 'private folder file'},
  '冬/冬.model.json': {model: '冬.moc', textures: ['冬.png'], motions: {idle: [{file: '雪.mtn'}]}},
  '冬/冬.moc': 'moc\x0b\x00old',
  '冬/冬.png': png,
  '冬/雪.mtn': '$fps=30\nPARAM_X=0,0\n',
  '秋/秋.model3.json': {FileReferences: {Moc: '秋.moc3', Textures: ['秋.png']}},
  '秋/秋.moc3': 'MOC3\x03\x00third',
  '秋/秋.png': png
}
const shade = {primary:'#DBAE53',secondary:'#2D0956',highlight:'#B0B0B0',surface:'#121212',bubble:'#FEFF00',opacity:87}
const localName = '小雨 / 01:01'
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suzu-transfer-'))
  t.after(() => fs.rm(root, {recursive: true, force: true}))
  function setup(name) {
    const library = createLibrary(path.join(root, name))
    const store = openStore(':memory:', ui)
    t.after(() => store.close())
    return {library, store, transfer: createTransfer({store, library})}
  }
  const src = path.join(root, '原始目录')
  for (const [name, data] of Object.entries(assets)) {
    const file = path.join(src, name)
    await fs.mkdir(path.dirname(file), {recursive: true})
    await fs.writeFile(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
  }
  const from = setup('源库'), to = setup('新库')
  const {models, warnings} = await from.library.importPath(src)
  assert.deepEqual(warnings, [])
  assert.equal(models.length, 3)
  const spring = models.find(m => m.name === '春'), winter = models.find(m => m.name === '冬'), free = models.find(m => m.name === '秋')
  const {store} = from
  store.update('look.bind', {id: winter.id}, models)
  store.update('look.bind', {id: spring.id}, models)
  store.update('role.add', {name: localName, roman: 'Ame', tagline: '晴间多云', prompt: '聊聊天气。',
    lines: {greeting: {text: '下雨啦。', ja: '雨だ。'}, pat: {text: '嗯？', ja: ''}}})
  const owner = store.role.id
  store.update('look.bind', {id: spring.id}, models)
  store.update('look.save', {role: owner, name: '戴上帽子', modelId: spring.id, look: {
    params: {ParamHat: 1}, parts: {PartHat: 0.7}, expression: '笑', zoom: 1.25, x: 0.4, y: -0.2,
    motionMap: {idle: 'Idle · 风 '}, expressionMap: {happy: '笑'}, dyes: {head: '#8855AA', main: '#FFEEDD'},
    partDyes:{PartHat:'#ABCDEF'},partNames:{PartHat:'小礼帽'}
  }}, models)
  store.update('look.favorite', {id: store.role.active})
  store.update('theme.apply', {owner, modelId: spring.id, scope: 'role', value: 'sky'})
  store.update('theme.apply', {owner, modelId: spring.id, scope: 'model', value: shade})
  store.update('note.add', {role: owner, text: 'private note'})
  store.append(owner, {mode: 'offline', text: 'private chat', answer: 'private reply'})
  store.state.modelNames = {[spring.id]: '春日 / 新装', [free.id]: '未归类'}
  store.state.ai.base = 'https://private.invalid/model'
  store.role.voice = {endpoint: 'https://private.invalid/voice', key: 'private key'}
  store.role.unknown = 'private extension'
  await fs.rm(src, {recursive: true})
  const file = path.join(root, '转移.suzu.zip')
  return {from, to, file, spring, winter, free, root, setup}
}
async function unzip(file) {
  const zip = await yauzl.openPromise(file, {autoClose: false, strictFileNames: true})
  const entries = new Map()
  try {
    for await (const entry of zip.eachEntry()) {
      const parts = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) parts.push(chunk)
      const data = Buffer.concat(parts)
      assert.equal(crc32(data), entry.crc32)
      entries.set(entry.fileName, data)
    }
    return entries
  } finally { zip.close() }
}

const digest = data => createHash('sha256').update(data).digest('hex')
async function writeEntries(file, entries) {
  const handle = await fs.open(file, 'w')
  try {
    const zip = zipWriter(handle)
    for (const [name, body] of entries) await zip.add(name, body)
    await zip.finish()
  } finally { await handle.close() }
}
async function rewriteRole(file, source, edit) {
  const entries = new Map(source)
  const index = JSON.parse(entries.get('Suzu.json')), ref = index.roles[0]
  const role = JSON.parse(entries.get(ref.file))
  edit(role)
  const data = Buffer.from(JSON.stringify(role))
  ref.hash = digest(data)
  entries.set(ref.file, data)
  entries.set('Suzu.json', Buffer.from(JSON.stringify(index)))
  await writeEntries(file, entries)
}
async function withPacks(t) {
  const ctx = await fixture(t)
  const {from, to, root} = ctx
  // The pack manager controls the local cache filename. The outer ZIP only
  // needs the digest, never this path or any speech provider configuration.
  const fixtures = new Map(), read = [], installed = []
  for (const name of ['甲', '乙']) {
    const file = path.join(root, 'cache-' + name)
    await writeEntries(file, [['clip.txt', Buffer.from(name)]])
    const data = await fs.readFile(file)
    fixtures.set(digest(data), {name, file, data})
  }
  const [first, second] = fixtures.keys()
  const packs = {
    async archive(id) {
      read.push(id)
      return fixtures.get(id).file
    },
    async installBytes(data, id) {
      assert.deepEqual(data, fixtures.get(id).data)
      installed.push(id)
      return {id, name: fixtures.get(id).name, character: '', count: 1, bytes: data.length}
    }
  }
  from.store.role.pack = first
  return {...ctx, fixtures, first, second, read, installed, packs,
    writer: createTransfer({...from, packs}), reader: createTransfer({...to, packs})}
}

test('single-role ZIP is portable, contains only verified dependencies and keeps multiple looks on one model', async t => {
  const {from, to, file, spring, root} = await fixture(t)
  const result = await from.transfer.exportZip(file, {owner: from.store.role.id})
  assert.equal(result.roles, 1)
  assert.equal(result.models, 1)
  assert.equal(result.notes, 0)
  const entries = await unzip(file)
  const index = JSON.parse(entries.get('Suzu.json'))
  assert.match(index.roles[0].file, /^角色\/001 小雨 _ 01_01\/角色\.json$/)
  assert.equal(index.models[0].dir, '模型/001 春日 _ 新装/')
  const manifest = index.models[0].dir + 'model3.json'
  assert.ok(entries.has(manifest))
  assert.doesNotMatch([...entries.keys()].join(' '), /\.js\b|private|index\.json|\.sqlite|原始目录|冬|秋/)
  const bytes = Buffer.concat([...entries.values()]).toString()
  assert.doesNotMatch(bytes, /private|credentials|endpoint/)
  assert.equal(bytes.includes(from.store.role.id), false)
  assert.equal(bytes.includes(root), false)

  // A copied model folder works on its own with the standard model importer.
  const extracted = path.join(root, '单独复制')
  for (const [name, body] of entries) {
    if (!name.startsWith(index.models[0].dir)) continue
    const dest = path.join(extracted, name.slice(index.models[0].dir.length))
    await fs.mkdir(path.dirname(dest), {recursive: true})
    await fs.writeFile(dest, body)
  }
  const separate = await createLibrary(path.join(root, '独立库')).importPath(extracted)
  assert.deepEqual(separate.warnings, [])
  assert.deepEqual(separate.models.map(m => m.id), [spring.id])
  const old = structuredClone(to.store.state)
  const preview = await to.transfer.preview(file)
  assert.deepEqual(to.store.state, old)
  assert.equal(preview.roles[0].looks, 2)
  assert.equal(preview.roles[0].active, '戴上帽子')
  assert.equal(preview.roles[0].notes, 0)
  assert.deepEqual(preview.roles[0].modelIds, [spring.id])
  assert.equal(JSON.stringify(preview).includes(root), false)
  await assert.rejects(to.transfer.importZip('invalid'), /预览/)
  const imported = await to.transfer.importZip(preview.token)
  assert.equal(imported.added, 1)
  assert.equal(imported.roles, 1)
  assert.equal(to.store.state.current, old.current)
  assert.equal(to.store.state.modelNames[spring.id], '春日 / 新装')
  assert.deepEqual(imported.models[0].motions, spring.motions)
  assert.ok(to.library.resolve(spring.id, imported.models[0].entry))
  const role = to.store.state.characters.at(-1)
  assert.notEqual(role.id, from.store.role.id)
  assert.equal(role.name, localName)
  assert.equal(role.active, role.looks[2].id)
  assert.ok(role.looks[1].id.startsWith('outfit-'))
  assert.ok(!role.looks[2].id.startsWith('outfit-'))
  assert.notEqual(role.active, from.store.role.active)
  assert.equal(role.looks[2].favorite, true)
  assert.equal(role.looks[2].modelId, role.looks[1].modelId)
  assert.deepEqual(role.looks[2].look, from.store.role.looks[2].look)
  assert.deepEqual(role.looks[2].look.dyes, {head: '#8855AA', main: '#FFEEDD'})
  assert.deepEqual(role.looks[2].look.partDyes, {PartHat:'#ABCDEF'})
  assert.deepEqual(role.looks[2].look.parts, {PartHat:0.7})
  assert.deepEqual(role.looks[2].look.partNames, {PartHat:'小礼帽'})
  assert.deepEqual(role.looks[1].look.dyes, {})
  assert.deepEqual(role.lines, from.store.role.lines)
  assert.equal(role.theme, 'sky')
  assert.deepEqual(role.modelThemes[spring.id], shade)
  assert.equal(role.voice, undefined)
  assert.deepEqual(role.notes, [])
  assert.deepEqual(to.store.history(role.id), [])
  assert.deepEqual(to.store.state.ai, old.ai)
  await assert.rejects(to.transfer.importZip(preview.token), /预览/)
})

test('all-role ZIP deduplicates shared models, supports one-role selection, opt-in notes and repeated copies', async t => {
  const {from, to, file, spring, winter, free} = await fixture(t)
  const result = await from.transfer.exportZip(file, {all: true, notes: true})
  assert.equal(result.models, 2)
  assert.equal(result.roles, 2)
  const preview = await to.transfer.preview(file)
  assert.equal(preview.current, 1)
  assert.equal(preview.roles[1].notes, 1)
  assert.equal(preview.modelInfo.some(m => m.id === free.id), false)
  const selected = await to.transfer.importZip(preview.token, {roles: [1]})
  assert.deepEqual(selected.models.map(m => m.id), [spring.id])
  assert.deepEqual(to.store.state.characters.at(-1).notes, [])
  to.store.state.modelNames[spring.id] = '保留本机名称'
  const next = await to.transfer.preview(file)
  assert.equal(next.roles[1].as, localName + '（副本）')
  const all = await to.transfer.importZip(next.token, {notes: true})
  assert.equal(all.roles, 2)
  assert.equal(all.added, 1)
  assert.equal(all.reused, 1)
  assert.equal(to.store.state.modelNames[spring.id], '保留本机名称')
  assert.deepEqual(all.models.map(m => m.id).sort(), [spring.id, winter.id].sort())
  const saved = to.store.state.characters
  assert.equal(saved.length, 4)
  assert.equal(saved[2].theme, 'rana')
  assert.equal(saved[2].collection, 'rana')
  assert.notEqual(saved[2].id, 'rana')
  assert.ok(saved[2].name.endsWith('（副本）'))
  assert.equal(saved[2].looks[1].modelId, winter.id)
  assert.equal(saved[2].looks[2].modelId, saved[3].looks[1].modelId)
  assert.notEqual(saved[2].looks[2].id, saved[3].looks[1].id)
  assert.equal(saved[3].name, next.roles[1].as)
  assert.equal(saved[3].notes[0].text, 'private note')
  assert.notEqual(saved[3].notes[0].id, from.store.role.notes[0].id)
  assert.equal(saved[3].notes[0].time, from.store.role.notes[0].time)
  assert.equal((await to.transfer.preview(file)).roles[1].as, localName + '（副本 2）')
})

test('only recognized collection tags travel with renamed characters and keep custom lines', async t => {
  const {from, to, file} = await fixture(t)
  from.store.role.collection = 'soyo'
  from.store.role.preset = {key: 'private extension'}
  await from.transfer.exportZip(file)
  const entries = await unzip(file)
  const ref = JSON.parse(entries.get('Suzu.json')).roles[0]
  const profile = JSON.parse(entries.get(ref.file))
  assert.equal(profile.collection, 'soyo')
  assert.deepEqual(profile.preset, validatePreset(exportPreset('soyo'), 'soyo'))
  assert.doesNotMatch(JSON.stringify(profile), /private|credentials|endpoint/)
  const append = to.store.appendRoles.bind(to.store)
  let staged
  to.store.appendRoles = (roles, ...rest) => {
    staged = structuredClone(roles)
    append(roles, ...rest)
  }
  await to.transfer.importZip((await to.transfer.preview(file)).token)
  assert.deepEqual(staged[0].preset, profile.preset)
  const first = to.store.state.characters.at(-1)
  assert.equal(first.collection, 'soyo')
  assert.equal(first.lines.greeting.text, '下雨啦。')
  assert.equal(first.name, localName)
  from.store.role.collection = 'private-extension'
  await from.transfer.exportZip(file)
  await to.transfer.importZip((await to.transfer.preview(file)).token)
  assert.equal(to.store.state.characters.at(-1).collection, undefined)
  assert.equal(staged[0].preset, undefined)
})

test('a validated template can introduce a collection, but corrupted templates and unsafe IDs are rejected', async t => {
  const {from, to, file} = await fixture(t)
  from.store.role.collection = 'soyo'
  await from.transfer.exportZip(file)
  const entries = await unzip(file)
  const before = structuredClone(to.store.state)
  for (const edit of [
    role => { role.collection = 'other' },
    role => { role.preset.japanese.greeting = [] },
    role => { role.preset.key = role.collection = '../other' },
    role => { role.pack = '../outside.zip' }
  ]) {
    await rewriteRole(file, entries, edit)
    await assert.rejects(to.transfer.preview(file))
    assert.deepEqual(to.store.state, before)
  }
  const key = 'qa-new-collection'
  assert.equal(exportPreset(key), undefined)
  await rewriteRole(file, entries, role => {
    role.collection = role.preset.key = key
    role.preset.voice = {endpoint: 'private voice service'}
    role.preset.persona.secret = 'private credentials'
  })
  const preview = await to.transfer.preview(file)
  assert.equal(exportPreset(key), undefined)
  await to.transfer.importZip(preview.token)
  const added = to.store.state.characters.at(-1)
  assert.equal(added.collection, key)
  assert.equal(added.preset, undefined)
  const preset = to.store.state.templates[key]
  assert.equal(preset.key, key)
  assert.equal(preset.voice, undefined)
  assert.equal(preset.persona.secret, undefined)
  assert.deepEqual(exportPreset(key), preset)
})

test('voice files and IDs are omitted by default, and only explicit opt-in on both sides installs a pack', async t => {
  const {from, to, writer, reader, file, first, read, installed} = await withPacks(t)
  for (const options of [{}, {voices: 'true'}]) {
    assert.equal((await writer.exportZip(file, options)).voices, 0)
    const entries = await unzip(file)
    assert.ok(![...entries.keys()].some(name => name.endsWith('.zip')))
    assert.equal(Buffer.concat([...entries.values()]).includes(first), false)
    const preview = await reader.preview(file)
    assert.equal(preview.roles[0].pack, '')
    assert.equal((await reader.importZip(preview.token, {voices: true})).voices, 0)
    assert.equal(to.store.state.characters.at(-1).pack, undefined)
  }
  assert.deepEqual(read, [])
  assert.equal((await writer.exportZip(file, {voices: true})).voices, 1)
  assert.deepEqual(read, [first])
  const entries = await unzip(file)
  assert.doesNotMatch(Buffer.concat([...entries.values()]).toString(), /private|credentials|endpoint|cache-甲/)
  const preview = await reader.preview(file)
  assert.equal(preview.roles[0].pack, first)
  assert.equal((await reader.importZip(preview.token)).voices, 0)
  assert.equal(to.store.state.characters.at(-1).pack, undefined)
  assert.equal(from.store.role.pack, first)
  assert.deepEqual(installed, [])
  // A reader without a pack manager can still add the character by itself.
  await to.transfer.importZip((await to.transfer.preview(file)).token)
  assert.equal(to.store.state.characters.at(-1).pack, undefined)
  await assert.rejects(to.transfer.importZip((await to.transfer.preview(file)).token, {voices: true}), /语音包/)
})

test('each selected voice archive is copied and installed once even if multiple characters use it', async t => {
  const {from, to, writer, reader, file, first, second, read, installed, fixtures} = await withPacks(t)
  from.store.state.characters[0].pack = first
  from.store.update('role.add', {name: '另一位'})
  from.store.role.pack = second
  const result = await writer.exportZip(file, {all: true, voices: true})
  assert.equal(result.voices, 2)
  assert.deepEqual(read, [first, second])
  const entries = await unzip(file)
  for (const [id, {data}] of fixtures) assert.deepEqual(entries.get('语音/' + id + '.suzu-voice.zip'), data)
  const before = structuredClone(to.store.state)
  const preview = await reader.preview(file)
  assert.deepEqual(preview.roles.map(role => role.pack), [first, first, second])
  assert.deepEqual(installed, [])
  assert.deepEqual(to.store.state, before)
  const selected = await reader.importZip(preview.token, {roles: [0, 1], voices: true})
  assert.equal(selected.voices, 1)
  assert.deepEqual(installed, [first])
  assert.deepEqual(to.store.state.characters.slice(-2).map(c => c.pack), [first, first])
  assert.equal(to.store.state.characters.at(-1).voice, undefined)
  assert.deepEqual(to.store.state.ai, before.ai)
  const next = await reader.preview(file)
  await reader.importZip(next.token, {roles: [2], voices: true})
  assert.deepEqual(installed, [first, second])
  assert.equal(to.store.state.characters.at(-1).pack, second)
})

test('unassigned models require explicit selection on both sides and can be imported without any role', async t => {
  const {from, to, file, free} = await fixture(t)
  const result = await from.transfer.exportZip(file, {all: true, unassigned: true})
  assert.equal(result.models, 3)
  const preview = await to.transfer.preview(file)
  assert.deepEqual(preview.modelInfo.filter(m => m.unassigned).map(m => m.id), [free.id])
  const before = structuredClone(to.store.state.characters)
  const imported = await to.transfer.importZip(preview.token, {roles: [], unassigned: true})
  assert.deepEqual(imported.models.map(m => m.id), [free.id])
  assert.deepEqual(to.store.state.characters, before)
  assert.ok(to.store.state.catalogued.includes(free.id))
  assert.equal(to.store.state.modelNames[free.id], '未归类')
})

test('a new offline computer takes the selected role, while an existing profile stays active', async t => {
  const {from, to, file} = await fixture(t)
  to.store.seed([], {}, {fresh: true})
  assert.equal(to.store.freeRoles, 64)
  await from.transfer.exportZip(file, {all: true})
  const preview = await to.transfer.preview(file)
  await to.transfer.importZip(preview.token)
  assert.equal(to.store.state.characters.length, 2)
  assert.equal(to.store.role.name, localName)
  assert.equal(to.store.state.ai.preset, 'offline')
  const again = await to.transfer.preview(file)
  const active = to.store.role.id
  await to.transfer.importZip(again.token)
  assert.equal(to.store.role.id, active)
})

// Change one central record in a copy of our own ZIP. No shell unzip command
// sees these intentionally damaged entries.
function tamper(original, match, change) {
  const data = Buffer.from(original)
  let offset = data.readUInt32LE(data.length - 6)
  while (data.readUInt32LE(offset) === 0x02014b50) {
    const n = data.readUInt16LE(offset + 28)
    const name = data.toString('utf8', offset + 46, offset + 46 + n)
    if (match.test(name)) {
      const local = data.readUInt32LE(offset + 42)
      change(data, offset, local, name)
      return data
    }
    offset += 46 + n + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32)
  }
  assert.fail('test entry missing')
}
test('only the exact voice path derived from a role is allowed, including on preview', async t => {
  const {to, file, writer, reader, first, second, fixtures, installed} = await withPacks(t)
  await writer.exportZip(file, {voices: true})
  const original = await fs.readFile(file)
  const before = structuredClone(to.store.state)
  for (const change of [
    (buf, i) => buf.write('../', i + 46),
    (buf, i, local) => buf.write('../', local + 30),
    (buf, i, _, name) => buf.write(name.replace(first, second), i + 46),
    (buf, i, _, name) => buf.write(name.replace('.zip', '.exe'), i + 46),
    (buf, i) => buf.writeUInt32LE(0o120600 * 65536, i + 38),
    (buf, i) => buf.writeUInt32LE(96 * 1024 * 1024 + 1, i + 24)
  ]) {
    await fs.writeFile(file, tamper(original, /\.suzu-voice\.zip$/, change))
    await assert.rejects(reader.preview(file))
  }
  await fs.writeFile(file, original)
  const entries = await unzip(file)
  entries.set('语音/' + second + '.suzu-voice.zip', fixtures.get(second).data)
  await writeEntries(file, entries)
  await assert.rejects(reader.preview(file), /无关文件/)
  assert.deepEqual(installed, [])
  assert.deepEqual(to.store.state, before)
})

test('a corrupt voice payload cannot bind a role even with a repaired CRC or a mismatched installer response', async t => {
  const {to, file, writer, reader, first, second, installed, packs} = await withPacks(t)
  await writer.exportZip(file, {voices: true})
  const before = structuredClone(to.store.state)
  const original = await fs.readFile(file)
  for (const repaired of [false, true]) {
    const changed = tamper(original, /\.suzu-voice\.zip$/, (buf, i, local) => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
      const body = buf.subarray(start, start + buf.readUInt32LE(i + 20))
      body[0] ^= 1
      if (repaired) {
        buf.writeUInt32LE(crc32(body), i + 16)
        buf.writeUInt32LE(crc32(body), local + 14)
      }
    })
    await fs.writeFile(file, changed)
    const preview = await reader.preview(file)
    assert.equal(preview.roles[0].pack, first)
    await assert.rejects(reader.importZip(preview.token, {voices: true}), /校验/)
    assert.deepEqual(installed, [])
    assert.deepEqual(to.store.state, before)
  }
  await fs.writeFile(file, original)
  packs.installBytes = async () => ({id: second})
  await assert.rejects(reader.importZip((await reader.preview(file)).token, {voices: true}), /语音包/)
  assert.deepEqual(to.store.state, before)
  assert.deepEqual(await fs.readdir(to.library.root), [])
})

test('export rejects a missing, invalid, oversized or changed cached voice file without losing an older backup', async t => {
  const {from, file, writer, root, first, fixtures, packs} = await withPacks(t)
  await writer.exportZip(file, {voices: true})
  const original = await fs.readFile(file)
  await assert.rejects(from.transfer.exportZip(file, {voices: true}), /语音包/)
  const cached = fixtures.get(first).file
  await fs.writeFile(cached, 'modified')
  await assert.rejects(writer.exportZip(file, {voices: true}))
  await fs.truncate(cached, 96 * 1024 * 1024 + 1)
  await assert.rejects(writer.exportZip(file, {voices: true}), /96 MiB/)
  await fs.rm(cached)
  await assert.rejects(writer.exportZip(file, {voices: true}))
  for (const invalid of [root, 'relative', undefined]) {
    packs.archive = async () => invalid
    await assert.rejects(writer.exportZip(file, {voices: true}))
  }
  assert.deepEqual(await fs.readFile(file), original)
  assert.ok((await fs.readdir(root)).every(name => !name.startsWith('.suzu-')))
})
test('rejects traversal, unsafe ZIP attributes, unrelated payloads and oversized declarations before writing', async t => {
  const {from, to, file} = await fixture(t)
  await from.transfer.exportZip(file)
  const original = await fs.readFile(file)
  const old = structuredClone(to.store.state)
  for (const mutate of [
    (buf, i) => buf.write('../x.json', i + 46),
    (buf, i) => buf.write('sub\\x.exe', i + 46),
    (buf, i) => buf.writeUInt32LE(0o120600 * 65536, i + 38),
    (buf, i) => buf.writeUInt32LE(0o100755 * 65536, i + 38),
    (buf, i) => buf.writeUInt16LE(0x801, i + 8),
    (buf, i) => buf.writeUInt32LE(99 * 1024 * 1024, i + 24),
    (buf, i) => buf.writeUInt16LE(99, i + 10)
  ]) {
    await fs.writeFile(file, tamper(original, /^Suzu\.json$/, mutate))
    await assert.rejects(to.transfer.preview(file))
  }
  await fs.writeFile(file, tamper(original, /\.png$/, (buf, i, _, name) => {
    buf.write(name.replace(/\.png$/, '.exe'), i + 46)
  }))
  await assert.rejects(to.transfer.preview(file), /无关文件/)
  assert.deepEqual(to.store.state, old)
  await assert.rejects(fs.stat(to.library.root), {code: 'ENOENT'})
})

test('CRC, model fingerprints, stale preview tickets and selection checks prevent partial installation', async t => {
  const {from, to, file} = await fixture(t)
  await from.transfer.exportZip(file, {all: true})
  const original = await fs.readFile(file)
  const before = structuredClone(to.store.state)
  for (const roles of [[], [-1], [0, 0], [0, 2], ['0']]) {
    const {token} = await to.transfer.preview(file)
    await assert.rejects(to.transfer.importZip(token, {roles}))
  }
  const old = await to.transfer.preview(file)
  await fs.appendFile(file, 'changed')
  await assert.rejects(to.transfer.importZip(old.token), /重新预览/)
  for (const correctCrc of [false, true]) {
    const damaged = tamper(original, /002 [^/]+\/assets\/\d+\.png$/, (buf, i, local) => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
      const body = buf.subarray(start, start + buf.readUInt32LE(i + 20))
      body[body.length - 1] ^= 1
      if (correctCrc) {
        buf.writeUInt32LE(crc32(body), i + 16)
        buf.writeUInt32LE(crc32(body), local + 14)
      }
    })
    await fs.writeFile(file, damaged)
    const preview = await to.transfer.preview(file)
    await assert.rejects(to.transfer.importZip(preview.token), correctCrc ? /改动/ : /校验/)
    assert.deepEqual(await fs.readdir(to.library.root), [])
    assert.deepEqual(to.store.state, before)
  }
})

test('rollback preserves existing cache, local role data and files at conflicting destinations', async t => {
  const {from, to, file, spring, winter} = await fixture(t)
  await from.transfer.exportZip(file, {all: true})
  const blocked = path.join(to.library.root, spring.id)
  await fs.mkdir(blocked, {recursive:true})
  await fs.writeFile(path.join(blocked, 'keep'), 'present')
  const before = structuredClone(to.store.state)
  await assert.rejects(to.transfer.importZip((await to.transfer.preview(file)).token), /保留现有文件/)
  assert.equal(await fs.readFile(path.join(blocked, 'keep'), 'utf8'), 'present')
  assert.deepEqual(await fs.readdir(to.library.root), [spring.id])
  assert.deepEqual(to.store.state, before)
  await fs.rm(blocked, {recursive: true})

  // Import one existing model, then fail the database write for a new one.
  await to.transfer.importZip((await to.transfer.preview(file)).token, {roles:[1]})
  const saved = structuredClone(to.store.state)
  to.store.appendRoles = () => { throw Error('sqlite write failed') }
  await assert.rejects(to.transfer.importZip((await to.transfer.preview(file)).token), /未能保存/)
  assert.deepEqual(to.store.state, saved)
  assert.deepEqual(await fs.readdir(to.library.root), [spring.id])
  assert.deepEqual((await to.library.list()).map(m => m.id), [spring.id])
  assert.equal(to.library.resolve(winter.id, 'model.json'), null)
  assert.ok(to.library.resolve(spring.id, 'model3.json'))
})

test('missing local assets do not replace the previous backup or leave partial archives', async t => {
  const {from, file, spring, root} = await fixture(t)
  await from.transfer.exportZip(file)
  const old = await fs.readFile(file)
  const {files} = await from.library.exportFiles(spring.id)
  await fs.rm(files[0].path)
  await assert.rejects(from.transfer.exportZip(file), /缺少模型文件/)
  assert.deepEqual(await fs.readFile(file), old)
  assert.ok((await fs.readdir(root)).every(f => !f.startsWith('.suzu-')))
})

test('text-only characters need no model or Core and preview is invalidated by a new name collision', async t => {
  const {from, to, file} = await fixture(t)
  from.store.update('role.add', {name:'铃音'})
  await from.transfer.exportZip(file)
  const preview = await to.transfer.preview(file)
  assert.equal(preview.models, 0)
  to.store.update('role.add', {name:'铃音'})
  await assert.rejects(to.transfer.importZip(preview.token), /重新预览/)
  const next = await to.transfer.preview(file)
  assert.equal(next.roles[0].as, '铃音（副本）')
  await to.transfer.importZip(next.token)
  assert.equal(to.store.state.characters.at(-1).active, 'text')
})
test('a renamed role archive is still detected before attempting a loose model import', async t => {
  const {from, root} = await fixture(t)
  const {isRolePackage} = require('../electron/transfer.cjs')
  const file = path.join(root,'朋友给的.zip')
  await from.transfer.exportZip(file)
  assert.equal(await isRolePackage(file),true)
  const other = path.join(root,'损坏.zip')
  await fs.writeFile(other,'oops')
  assert.equal(await isRolePackage(other),false)
  assert.equal(await isRolePackage(root),false)
})
