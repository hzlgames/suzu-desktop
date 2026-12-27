'use strict'

// A voice pack is a data-only ZIP. File names identify the exact Japanese
// string, while a second digest checks the bytes of each PCM clip.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')
const {crc32, inflateRawSync} = require('node:zlib')
const yauzl = require('yauzl')
const {zipWriter} = require('./zip-writer.cjs')
const {validatePreset} = require('./personas.cjs')

const INDEX = 'SuzuVoice.json'
const FORMAT = 'suzu.voice/1'
const ARCHIVE = 'voice.suzu-voice.zip'
const MiB = 1024 * 1024
const MAX_BYTES = 96 * MiB
const MAX_CLIPS = 1024
const MAX_CLIP = 3 * MiB
const MAX_JSON = 2 * MiB
const BROKEN = '语音包损坏或格式不支持，请选择完整的 Suzu 语音包。'
const LIMIT = '语音包过大。每包最多 96 MiB、1024 条语音。'
const CHANGED = '语音包已更改，请重新选择。'
const MISSING = '本地语音包缺失或损坏，请重新导入。'
const READ = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const isId = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const isClip = s => typeof s === 'string' && /^[a-f0-9]{64}\.wav$/.test(s)
// A new profile may have no installed characters until this very import.
const isKey = s => typeof s === 'string' && /^[a-z][a-z0-9_-]{0,47}$/i.test(s) && !Object.hasOwn(Object.prototype, s)
const stamp = st => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':')
const decode = data => JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(data))
const encode = obj => Buffer.from(JSON.stringify(obj))
const plain = obj => obj && typeof obj === 'object' && !Array.isArray(obj)
class PackError extends Error {}
function check(ok, message = BROKEN) { if (!ok) throw new PackError(message) }
async function run(task) {
  try { return await task() } catch (e) {
    if (e instanceof PackError) throw e
    if (e.code === 'ENOSPC') throw Error('磁盘剩余空间不足，无法保存语音包。')
    if (['EPERM','EACCES','EROFS'].includes(e.code)) throw Error('无法读写语音包，请检查文件权限。')
    if (e.code === 'ENOENT') throw Error('找不到语音包或所需的文件。')
    throw Error(BROKEN)
  }
}

// Read only the bounded range we inspected. A racing replacement or a link
// must never let an index point at an arbitrary file on the user's machine.
async function readFile(file, limit, slice, expected) {
  const st = await fsp.lstat(file)
  check(st.isFile() && st.size > 0)
  check(st.size <= limit, LIMIT)
  if (expected) check(stamp(st) === expected, CHANGED)
  const handle = await fsp.open(file, READ)
  try {
    check(stamp(await handle.stat()) === stamp(st), CHANGED)
    const {offset, length} = slice || {offset: 0, length: st.size}
    check(offset >= 0 && length > 0 && offset + length <= st.size)
    const buf = Buffer.allocUnsafe(length)
    let pos = 0
    while (pos < length) {
      const {bytesRead} = await handle.read(buf, pos, length - pos, offset + pos)
      check(bytesRead, CHANGED)
      pos += bytesRead
    }
    check(stamp(await handle.stat()) === stamp(st), CHANGED)
    return buf
  } finally { await handle.close() }
}
function validWave(data) {
  // pack.py emits RIFF with a canonical 16-byte PCM fmt chunk and one data
  // chunk. Reject trailing payloads, other codecs and oversized clips.
  const bad = '语音必须是 30 秒以内的单声道 16 位 PCM WAV 文件。'
  check(data.length >= 46 && data.length <= MAX_CLIP && !(data.length % 2), bad)
  const rate = data.readUInt32LE(24)
  check(data.toString('latin1', 0, 4) === 'RIFF' && data.readUInt32LE(4) === data.length - 8 &&
    data.toString('latin1', 8, 16) === 'WAVEfmt ' && data.readUInt32LE(16) === 16 &&
    data.readUInt16LE(20) === 1 && data.readUInt16LE(22) === 1 &&
    [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000].includes(rate) &&
    data.readUInt32LE(28) === rate * 2 && data.readUInt16LE(32) === 2 && data.readUInt16LE(34) === 16 &&
    data.toString('latin1', 36, 40) === 'data' && data.readUInt32LE(40) === data.length - 44 &&
    data.length - 44 <= rate * 2 * 30, bad)
}
function metadata({id, name, character, count, bytes}) {
  check(isId(id) && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_BYTES)
  check(Number.isSafeInteger(count) && count > 0 && count <= MAX_CLIPS)
  check(character === '' || isKey(character))
  check(typeof name === 'string' && name.trim() && name.trim() === name && name.length <= 80 &&
    name.isWellFormed() && !/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name))
  return {id, name, character, count, bytes}
}
function manifest(raw, id, bytes) {
  const keys = ['format', 'name', 'character', 'language', 'clips', 'preset']
  check(plain(raw) && Object.keys(raw).every(k => keys.includes(k)) &&
    raw.format === FORMAT && raw.language === 'ja')
  const {name, character, clips} = raw
  check(Array.isArray(clips))
  const result = metadata({id, name, character, count: clips.length, bytes})
  const seen = new Set()
  for (const item of clips) {
    check(plain(item) && Object.keys(item).length === 2 && isClip(item.file) && isId(item.hash) && !seen.has(item.file))
    seen.add(item.file)
  }
  if (Object.hasOwn(raw, 'preset')) {
    check(plain(raw.preset) && encode(raw.preset).length <= MiB)
    const preset = validatePreset(raw.preset, character)
    check(plain(preset))
    result.preset = preset
  }
  return result
}
function unpack(data, entry) {
  if (entry.method === 8) {
    const result = inflateRawSync(data, {maxOutputLength: entry.size, info: true})
    check(result.engine.bytesWritten === data.length)
    data = result.buffer
  }
  check(data.length === entry.size && crc32(data) === entry.crc)
  return data
}

// Only ZIP32 records, with no links, executable files, extra fields, comments
// or data descriptors. Check local headers too, since they drive random access.
async function verify(bytes, expectedId) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 22)
  check(bytes.length <= MAX_BYTES, LIMIT)
  const id = hash(bytes)
  if (expectedId !== undefined) check(id === expectedId, CHANGED)
  const zip = await yauzl.fromBufferPromise(bytes, {strictFileNames: true, autoClose: false})
  try {
    const end = bytes.length - 22
    check(zip.entryCount >= 2)
    check(zip.entryCount <= MAX_CLIPS + 1, LIMIT)
    check(!zip.comment && bytes.readUInt32LE(end) === 0x06054b50 &&
      bytes.readUInt32LE(end + 4) === 0 && bytes.readUInt16LE(end + 8) === zip.entryCount &&
      bytes.readUInt16LE(end + 10) === zip.entryCount && bytes.readUInt16LE(end + 20) === 0)
    const entries = new Map()
    let total = 0, cursor = 0, directory = 0
    for await (const item of zip.eachEntry()) {
      const {fileName: name, compressedSize: length, uncompressedSize: size, compressionMethod: method} = item
      const mode = item.externalFileAttributes >>> 16
      check((name === INDEX || isClip(name)) && !entries.has(name) &&
        !(item.generalPurposeBitFlag & ~0x800) && [0, 8].includes(method) &&
        (!(mode & 0xf000) || (mode & 0xf000) === 0x8000) && !(mode & 0o111) &&
        !(item.externalFileAttributes & 0x410) && !item.extraFieldLength && !item.fileCommentLength)
      const max = name === INDEX ? MAX_JSON : MAX_CLIP
      check(size > 0 && size <= max && length > 0 && length <= max && (total += size) <= MAX_BYTES, LIMIT)
      check(item.relativeOffsetOfLocalHeader === cursor)
      const local = await zip.readLocalFileHeaderPromise(item)
      check(local.fileName.equals(Buffer.from(name)) && !local.extraFieldLength &&
        local.generalPurposeBitFlag === item.generalPurposeBitFlag && local.compressionMethod === method &&
        local.crc32 === item.crc32 && local.compressedSize === length && local.uncompressedSize === size)
      const offset = local.fileDataStart
      cursor = offset + length
      directory += 46 + item.fileNameLength
      entries.set(name, {offset, length, method, size, crc: item.crc32})
    }
    check(cursor === bytes.readUInt32LE(end + 16) && directory === bytes.readUInt32LE(end + 12) &&
      cursor + directory === end && entries.has(INDEX))
    const get = entry => unpack(bytes.subarray(entry.offset, entry.offset + entry.length), entry)
    const raw = decode(get(entries.get(INDEX)))
    const details = manifest(raw, id, bytes.length)
    entries.delete(INDEX)
    check(entries.size === details.count)
    const ordered = new Map()
    for (const clip of raw.clips) {
      const entry = entries.get(clip.file)
      check(entry)
      const data = get(entry)
      validWave(data)
      check(hash(data) === clip.hash, '语音文件校验失败，请重新复制或导出语音包。')
      ordered.set(clip.file, {...entry, hash: clip.hash})
    }
    return {details, entries: ordered}
  } finally { zip.close() }
}

async function build(directory, dest, options) {
  check(path.isAbsolute(directory) && path.isAbsolute(dest) && /\.zip$/i.test(dest))
  check((await fsp.lstat(directory)).isDirectory())
  const output = await fsp.lstat(dest).catch(e => { if (e.code !== 'ENOENT') throw e })
  check(!output || output.isFile())
  const source = decode(await readFile(path.join(directory, 'index.json'), MAX_JSON))
  check(plain(source) && source.language === 'ja' && Array.isArray(source.clips) && source.clips.length &&
    source.clips.length <= MAX_CLIPS)
  const raw = {format: FORMAT, name: options.name ?? path.basename(directory), character: source.character ?? '',
    language: 'ja', clips: []}
  if (options.preset !== undefined) raw.preset = options.preset
  const temp = path.join(path.dirname(dest), '.suzu-voice-' + randomUUID() + '.tmp')
  const handle = await fsp.open(temp, 'wx', 0o600)
  try {
    const zip = zipWriter(handle)
    let total = 0
    const seen = new Set()
    for (const clip of source.clips) {
      check(typeof clip?.ja === 'string' && clip.ja.trim() && clip.ja.length <= 1024 &&
        clip.ja.isWellFormed() && clip.file === hash(clip.ja) + '.wav' && !seen.has(clip.file))
      seen.add(clip.file)
      const data = await readFile(path.join(directory, clip.file), MAX_CLIP)
      validWave(data)
      check((total += data.length) <= MAX_BYTES, LIMIT)
      raw.clips.push({file: clip.file, hash: hash(data)})
      await zip.add(clip.file, data)
    }
    const index = encode(raw)
    check(index.length <= MAX_JSON && total + index.length <= MAX_BYTES, LIMIT)
    await zip.add(INDEX, index)
    check(await zip.finish() <= MAX_BYTES, LIMIT)
    await handle.sync()
    await handle.close()
    const {details} = await verify(await readFile(temp, MAX_BYTES))
    await fsp.rename(temp, dest)
    return details
  } finally {
    await handle.close().catch(() => {})
    await fsp.rm(temp, {force: true}).catch(() => {})
  }
}

function createPacks(root) {
  check(typeof root === 'string' && path.isAbsolute(root))
  const cache = new Map()
  const location = id => path.join(root, id, ARCHIVE)
  // A tiny sidecar makes info() synchronous without reading tens of MiB in
  // the main process. Only a fully verified ZIP supplies playback offsets.
  function current(id) {
    if (!isId(id)) return null
    try {
      check(fs.lstatSync(root).isDirectory() && fs.lstatSync(path.join(root, id)).isDirectory())
      const st = fs.lstatSync(location(id))
      const file = path.join(root, id, INDEX)
      const meta = fs.lstatSync(file)
      check(st.isFile() && st.size > 0 && st.size <= MAX_BYTES && meta.isFile() && meta.size <= 1024)
      const tag = stamp(st), metaTag = stamp(meta)
      const cached = cache.get(id)
      if (cached?.tag === tag && cached.metaTag === metaTag) return cached
      const fd = fs.openSync(file, READ)
      try {
        check(stamp(fs.fstatSync(fd)) === metaTag)
        const buf = Buffer.alloc(meta.size)
        check(fs.readSync(fd, buf) === buf.length)
        const snapshot = decode(buf)
        check(snapshot.id === id && snapshot.bytes === st.size && snapshot.mtime === st.mtimeMs)
        const entry = {tag, metaTag, summary: metadata(snapshot)}
        cache.set(id, entry)
        return entry
      } finally { fs.closeSync(fd) }
    } catch {
      cache.delete(id)
      return null
    }
  }
  async function verified(id) {
    const entry = current(id)
    check(entry, MISSING)
    if (!entry.entries) {
      // Overlapping requests on cold start share the bounded archive read.
      entry.loading ??= readFile(location(id), MAX_BYTES, null, entry.tag)
        .then(bytes => verify(bytes, id))
        .then(result => {
          check(current(id) === entry && JSON.stringify(entry.summary) === JSON.stringify(metadata(result.details)), MISSING)
          Object.assign(entry, result)
        })
        .finally(() => { delete entry.loading })
      await entry.loading
    }
    return entry
  }
  async function audio(id, ja) {
    try {
      check(ja === undefined || (typeof ja === 'string' && ja.length && ja.length <= 1024))
      const pack = await verified(id)
      const entry = ja === undefined ? pack.entries.values().next().value : pack.entries.get(hash(ja) + '.wav')
      if (!entry) return null
      const data = unpack(await readFile(location(id), MAX_BYTES, entry, pack.tag), entry)
      check(hash(data) === entry.hash)
      return data
    } catch { return null }
  }
  async function installBytes(bytes, expectedId) {
    const {details, entries} = await verify(bytes, expectedId)
    const {id} = details
    await fsp.mkdir(root, {recursive: true, mode: 0o700})
    check((await fsp.lstat(root)).isDirectory())
    const dest = path.join(root, id)
    const existing = await fsp.lstat(dest).catch(e => { if (e.code !== 'ENOENT') throw e })
    if (existing) return structuredClone((await verified(id)).details)
    const temp = await fsp.mkdtemp(path.join(root, '.import-'))
    try {
      const file = path.join(temp, ARCHIVE)
      await fsp.writeFile(file, bytes, {flag: 'wx', mode: 0o400, flush: true})
      const st = await fsp.lstat(file)
      const summary = {...metadata(details), mtime: st.mtimeMs}
      await fsp.writeFile(path.join(temp, INDEX), encode(summary), {flag: 'wx', mode: 0o400, flush: true})
      try { await fsp.rename(temp, dest) }
      catch (e) {
        // Concurrent imports of identical content converge on one directory.
        if (!['EEXIST','ENOTEMPTY','EPERM','EACCES'].includes(e.code)) throw e
        return structuredClone((await verified(id)).details)
      }
      const saved = current(id)
      check(saved?.tag === stamp(st), MISSING)
      Object.assign(saved, {entries, details})
      return structuredClone(details)
    } finally { await fsp.rm(temp, {recursive: true, force: true}).catch(() => {}) }
  }
  function input(file) {
    check(typeof file === 'string' && path.isAbsolute(file) && /\.zip$/i.test(file))
    return readFile(file, MAX_BYTES)
  }
  return {
    inspect: file => run(async () => (await verify(await input(file))).details),
    install: (file, expectedId) => run(async () => installBytes(await input(file), expectedId)),
    installBytes: (buffer, expectedId) => run(() => {
      check(Buffer.isBuffer(buffer) && buffer.length <= MAX_BYTES, LIMIT)
      // Never yield while relying on bytes owned by an outer bundle reader.
      return installBytes(Buffer.from(buffer), expectedId)
    }),
    info(id) {
      const found = current(id)
      if (!found) return null
      return {...found.summary}
    },
    audio,
    archive: id => run(async () => { await verified(id); return location(id) }),
    build: (directory, dest, options = {}) => run(() => build(directory, dest, options))
  }
}

module.exports = {createPacks}
