'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {createPacks} = require('../electron/packs.cjs')
const {zipWriter} = require('../electron/zip-writer.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const ja = '少し休もうか。'
const clip = hash(ja) + '.wav'
const name = 'テスト · 休息'
const json = obj => Buffer.from(JSON.stringify(obj))
const preset = {
  key: 'soyo', style: 'soft', suggestions: ['你好'], ideas: ['休息'], observations: {},
  persona: {name: '示例', roman: 'Test', tagline: 'Voice', prompt: '简短地回答。', topics: {},
    examples: [{user: '嗨', assistant: '你好', emotion: 'happy', gesture: 'wave'}],
    lines: {greeting: ['休息一下吧。'], fallback: ['嗯。']}},
  japanese: {greeting: [ja], fallback: ['うん。']},
  smalltalk: {tea: [{text: '绿茶。', ja: '緑茶。', emotion: 'neutral', gesture: 'talk'},
    {text: '红茶。', ja: '紅茶。', emotion: 'happy', gesture: 'nod'}]}
}

// A few milliseconds of valid mono PCM. No prerecorded voice or service.
function wave(sample = 1000) {
  const buf = Buffer.alloc(44 + 640)
  buf.write('RIFF')
  buf.writeUInt32LE(buf.length - 8, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(32000, 24)
  buf.writeUInt32LE(64000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(buf.length - 44, 40)
  buf.writeInt16LE(sample, 50)
  return buf
}
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'suzu-pack-'))
  t.after(() => fs.rm(dir, {recursive: true, force: true}))
  const root = path.join(dir, 'voices'), source = path.join(dir, 'soyo')
  const dest = path.join(dir, '测试.suzu-voice.zip')
  await fs.mkdir(source)
  const index = {character: 'soyo', language: 'ja', style: 'soft', clips: [{id: 'demo', ja, file: clip, rms: 0.1}]}
  await fs.writeFile(path.join(source, 'index.json'), json(index))
  await fs.writeFile(path.join(source, clip), wave())
  return {dir, root, source, dest, index, packs: createPacks(root)}
}
async function zip(files) {
  const parts = []
  const output = zipWriter({async writeFile(b) { parts.push(b) }})
  for (const [name, data] of files) await output.add(name, data)
  await output.finish()
  return Buffer.concat(parts)
}
function custom(data = wave(), changes = {}, other = []) {
  const raw = {format: 'suzu.voice/1', language: 'ja', character: '', name,
    clips: [{file: clip, hash: hash(data)}], ...changes}
  return zip([['SuzuVoice.json', json(raw)], [clip, data], ...other])
}

test('standalone voice ZIP is opt-in, deterministic and survives deleting the original and reopening', async t => {
  const {packs, root, source, dest} = await fixture(t)
  const info = await packs.build(source, dest, {name})
  const bytes = await fs.readFile(dest)
  assert.deepEqual(info, {id: hash(bytes), bytes: bytes.length, character: 'soyo', name, count: 1})
  assert.deepEqual(await packs.build(source, dest, {name}), info)
  assert.deepEqual(await packs.inspect(dest), info)
  assert.equal(packs.info(info.id), null)
  assert.equal(await packs.audio(info.id, ja), null)
  await assert.rejects(fs.stat(root), {code: 'ENOENT'})
  assert.deepEqual(await packs.install(dest, info.id), info)
  assert.deepEqual(await packs.installBytes(bytes, info.id), info)
  assert.deepEqual(await fs.readdir(root), [info.id])
  await fs.rm(source, {recursive: true})
  await fs.unlink(dest)
  const reopened = createPacks(root)
  assert.deepEqual(reopened.info(info.id), info)
  assert.deepEqual(await reopened.audio(info.id, ja), wave())
  assert.equal(await reopened.audio(info.id, ja + '！'), null)
  assert.deepEqual(await fs.readFile(await reopened.archive(info.id)), bytes)
  assert.equal(reopened.info('../outside'), null)
  assert.equal(await reopened.audio({}, ja), null)
  await assert.rejects(reopened.archive('missing'))
})

test('self-contained pack preserves a validated optional template without registering it or exposing mutable state', async t => {
  const {packs, root, source, dest} = await fixture(t)
  const info = await packs.build(source, dest, {name, preset})
  assert.deepEqual(info.preset, preset)
  assert.deepEqual(await packs.inspect(dest), info)
  assert.deepEqual(await packs.install(dest), info)
  const {preset: value, ...summary} = info
  assert.deepEqual(value, preset)
  packs.info(info.id).name = 'changed'
  assert.deepEqual(packs.info(info.id), summary)
  assert.deepEqual(createPacks(root).info(info.id), summary)
  assert.deepEqual(await packs.audio(info.id), wave())
  assert.deepEqual(await createPacks(root).install(dest), info)
  await assert.rejects(packs.build(source, dest, {name, preset: {...preset, key: 'another'}}))
  await assert.rejects(packs.build(source, dest, {name, preset: {...preset, prompt: 'X'.repeat(1024 * 1024)}}))
  assert.deepEqual(await packs.inspect(dest), info)
  assert.deepEqual(await fs.readdir(path.dirname(dest)).then(a => a.filter(s => s.endsWith('.tmp'))), [])
})

test('cold playback follows manifest order and exact text, even when ZIP order differs and the character is new', async t => {
  const {packs, root} = await fixture(t)
  const first = 'お茶にしよう。', file = hash(first) + '.wav'
  const data = await custom(wave(), {
    character: 'fresh_voice', preset: {...preset, key: 'fresh_voice', endpoint: 'ignored'},
    clips: [{file, hash: hash(wave(333))}, {file: clip, hash: hash(wave())}]
  }, [[file, wave(333)]])
  const info = await packs.installBytes(data)
  assert.equal(info.count, 2)
  assert.equal(info.preset.key, 'fresh_voice')
  assert(!Object.hasOwn(info.preset, 'endpoint'))
  const restart = createPacks(root)
  const calls = [undefined, first, ja, '', null, first + ' '].map(s => restart.audio(info.id, s))
  assert.deepEqual(await Promise.all(calls), [wave(333), wave(333), wave(), null, null, null])
  const audio = await restart.audio(info.id)
  audio.fill(0)
  assert.deepEqual(await restart.audio(info.id, first), wave(333))
  const meta = await fs.readFile(path.join(root, info.id, 'SuzuVoice.json'))
  assert(meta.length < 1024)
  assert(!meta.toString().includes('preset'))
})

test('same display name can coexist, concurrent duplicates converge, changed previews fail before any write', async t => {
  const {packs, root, source, dest} = await fixture(t)
  const original = await packs.build(source, dest, {name})
  const bytes = await fs.readFile(dest)
  await fs.writeFile(path.join(source, clip), wave(501))
  const changed = await packs.build(source, dest, {name})
  assert.notEqual(original.id, changed.id)
  await assert.rejects(packs.install(dest, original.id), /更改/)
  await assert.rejects(packs.installBytes(bytes, changed.id), /更改/)
  await assert.rejects(fs.stat(root), {code: 'ENOENT'})
  const a = Buffer.from(bytes)
  const first = packs.installBytes(a, original.id)
  a.fill(0)
  assert.deepEqual(await Promise.all([first, packs.installBytes(bytes), packs.install(dest)]), [original, original, changed])
  assert.deepEqual((await fs.readdir(root)).sort(), [original.id, changed.id].sort())
  assert.deepEqual(await packs.audio(changed.id, ja), wave(501))
  assert.deepEqual(await packs.audio(original.id, ja), wave())
})

test('rejects unlisted payloads, duplicate or unsafe names, mismatched checksums and invalid templates', async t => {
  const {packs, root} = await fixture(t)
  const item = {file: clip, hash: hash(wave())}
  for (const change of [
    {format: 'other'}, {language: 'zh'}, {character: '../other'}, {name: 'bad\nname'},
    {endpoint: 'local'}, {script: 'unexpected'}, {weights: 'model.bin'}, {preset: {}},
    {clips: []}, {clips: [item, item]}, {clips: [{...item, file: '../a.wav'}]},
    {clips: [{...item, hash: '0'.repeat(64)}]}, {clips: [{...item, config: {}}]}
  ]) await assert.rejects(packs.installBytes(await custom(wave(), change)))
  for (const extra of ['weights.bin', '../escape', 'script.js', 'other.json', clip, 'SuzuVoice.json', hash('unknown') + '.wav']) {
    await assert.rejects(packs.installBytes(await custom(wave(), {}, [[extra, wave()]])))
  }
  const correct = await custom()
  for (const bad of [Buffer.alloc(0), correct.subarray(0, -8), Buffer.concat([correct, Buffer.from('extra')])]) {
    await assert.rejects(packs.installBytes(bad))
  }
  await assert.rejects(fs.stat(root), {code: 'ENOENT'})
  const info = await packs.installBytes(correct)
  assert.equal(info.character, '')
  assert.deepEqual(await packs.audio(info.id, ja), wave())
})

test('valid ZIP checksums cannot make truncated, padded, non-PCM or malformed WAV clips acceptable', async t => {
  const {packs} = await fixture(t)
  for (const offset of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const invalid = wave()
    invalid[offset] ^= 1
    await assert.rejects(packs.installBytes(await custom(invalid)), /PCM WAV/)
  }
  for (const invalid of [wave().subarray(0, 44), Buffer.concat([wave(), Buffer.from('trailing')])]) {
    await assert.rejects(packs.installBytes(await custom(invalid)))
  }
})

test('rejects oversize archives and forged local headers, external file modes and compressed payloads', async t => {
  const {packs, dest} = await fixture(t)
  await fs.writeFile(dest, 'PK')
  await fs.truncate(dest, 96 * 1024 * 1024 + 1)
  await assert.rejects(packs.inspect(dest), /96 MiB/)
  const data = await custom()
  const central = data.readUInt32LE(data.length - 6)
  for (const mode of [0o120600, 0o100700, 0o040600, 0o020600]) {
    const invalid = Buffer.from(data)
    invalid.writeUInt32LE(mode * 65536, central + 38)
    await assert.rejects(packs.installBytes(invalid))
  }
  for (const offset of [6, 8, 14, 18, 22, 30, 48, central - 1, central + 8, central + 16]) {
    const invalid = Buffer.from(data)
    invalid[offset] ^= 1
    await assert.rejects(packs.installBytes(invalid))
  }
  const tooMany = Buffer.from(data)
  tooMany.writeUInt16LE(1026, tooMany.length - 12)
  await assert.rejects(packs.installBytes(tooMany), /1024/)
})

test('cache cannot follow substituted files or links, and a failed build preserves the selected output', async t => {
  const {packs, root, source, dest, index, dir} = await fixture(t)
  const good = await packs.build(source, dest, {name})
  const data = await fs.readFile(dest)
  const {id} = await packs.install(dest)
  const archive = await packs.archive(id)
  if (process.platform === 'win32') await fs.chmod(archive, 0o600)
  await fs.unlink(archive)
  await fs.writeFile(archive, Buffer.alloc(data.length))
  assert.equal(packs.info(id), null)
  assert.equal(await packs.audio(id, ja), null)
  await assert.rejects(packs.archive(id))
  await assert.rejects(packs.installBytes(data))
  const wrong = {...index, clips: [{file: '../outside', ja}]}
  await fs.writeFile(path.join(source, 'index.json'), json(wrong))
  await assert.rejects(packs.build(source, dest, {name}))
  assert.deepEqual(await packs.inspect(dest), good)
  if (process.platform === 'win32') return
  await fs.unlink(archive)
  await fs.symlink(dest, archive)
  assert.equal(packs.info(id), null)
  assert.equal(await packs.audio(id, ja), null)
  await assert.rejects(packs.inspect(archive))
  await assert.rejects(packs.install(archive))
  await assert.rejects(packs.build(source, archive))
  await fs.writeFile(path.join(source, 'index.json'), json(index))
  await fs.unlink(path.join(source, clip))
  const outside = path.join(dir, 'external.wav')
  await fs.writeFile(outside, wave())
  await fs.symlink(outside, path.join(source, clip))
  await assert.rejects(packs.build(source, dest, {name}))
  const linkedRoot = path.join(dir, 'linked-root')
  await fs.symlink(root, linkedRoot)
  await assert.rejects(createPacks(linkedRoot).install(dest))
  assert.deepEqual(await fs.readFile(dest), data)
})
