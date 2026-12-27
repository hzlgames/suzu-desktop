'use strict'

/**
 * Import is a local, one-way conversion. The renderer only sees allow-listed
 * virtual paths and never the original directory or any ZIP entry on disk.
 */
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const posix = path.posix
const { createHash } = require('node:crypto')
const { crc32 } = require('node:zlib')
const yauzl = require('yauzl')

const MiB = 1024 * 1024
const MAX_JSON = 8 * MiB
const MAX_FILE = 96 * MiB
const MAX_BYTES = 1024 * MiB
const MAX_ENTRIES = 12000
// A folder may contain an entire wardrobe. ZIP budgets stay independent
// of these larger local limits, including for archives inside a directory.
const MAX_LOCAL_ENTRIES = 120000
const MAX_LOCAL_MODELS = 2048
const MAX_LOCAL_BYTES = 16 * MAX_BYTES
const MAX_ZIP_MODELS = 128
const MAX_ASSETS = 2048
const MAX_METADATA = 4 * MiB
const MAX_PENDING = 24 * MiB
const MANIFEST = /(?:^|[/.])model3?\.json$/i
const MOC = /\.moc3?$/i
const ID = /^[a-f0-9]{64}$/
const BAD_KEY = key => key === 'prototype' || Object.hasOwn(Object.prototype, key)
const order = new Intl.Collator('en', {numeric: true, sensitivity: 'base'}).compare
const asArray = value => Array.isArray(value) ? value : []
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const label = value => typeof value === 'string' ? value.trim().slice(0, 160) : ''
const prettyName = file => posix.basename(file).replace(/(?:\.(?:exp3?|motion3|model3?))?\.(?:json|mtn|moc3?)$/i, '')
const invalid = message => { throw new Error(message) }

function safePath(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 2048 &&
    !/[\\:\x00-\x1f]/.test(name) && name.split('/').every(s => s && s !== '.' && s !== '..')
}
function ignored(name) {
  return name.split('/').some(s => s.startsWith('.') || s === '__MACOSX' || s === 'node_modules')
}
function asReference(base, value) {
  if (typeof value !== 'string' || value.length > 2048 || !value || /[:\x00-\x1f]/.test(value)) {
    invalid('仅接受包内的相对文件路径')
  }
  const ref = value.replaceAll('\\', '/').normalize('NFC')
  if (ref.startsWith('/')) invalid('模型不能引用绝对路径')
  const full = posix.join(posix.dirname(base), ref)
  if (!safePath(full)) invalid('引用超出所选目录，请改选包含全部资源的上级文件夹')
  return full
}
function readJson(bytes) {
  if (bytes.length > MAX_JSON) invalid('JSON 超过 8 MiB，无法安全解析')
  let encoding = 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be'
  try {
    return JSON.parse(new TextDecoder(encoding, {fatal: true}).decode(bytes),
      (key, value) => BAD_KEY(key) ? undefined : value)
  } catch {
    invalid('JSON 格式或编码有误，请使用 UTF-8')
  }
}

// A manifest can be placed alongside unrelated user JSON files. Never allow
// arbitrary JSON to become a renderer-accessible expression or physics file.
const SIDECAR_FIELDS = {
  'motion3.json': ['Curves'], 'exp3.json': ['Parameters'],
  'cdi3.json': ['Parameters', 'ParameterGroups', 'Parts'], 'physics3.json': ['PhysicsSettings'],
  'pose3.json': ['Groups'], 'userdata3.json': ['UserData'],
  'physics.json': ['physics_hair'], 'pose.json': ['parts_visible'], 'exp.json': ['params']
}
function cleanSidecar(data, suffix) {
  const json = readJson(data)
  // Cubism 2 exports neutral/reset expressions with fades but no parameter
  // list. The Web adapter expects an iterable list even for those poses.
  if (suffix === 'exp.json' && json?.type === 'Live2D Expression' && json.params == null) json.params = []
  if (!record(json) || !SIDECAR_FIELDS[suffix].some(key => Array.isArray(json[key]))) {
    invalid('缺少 ' + SIDECAR_FIELDS[suffix].join(' / ') + ' 数据')
  }
  return Buffer.from(JSON.stringify(json))
}

// The virtual file index folds macOS decomposed Unicode and allows a unique
// case-insensitive match for packages authored on Windows.
function createSource(name, budget = MAX_BYTES) {
  const files = new Map()
  const insensitive = new Map()
  let remaining = budget
  return {
    name, files,
    add(file, size, read) {
      const normalized = file.normalize('NFC')
      if (!safePath(normalized) || files.has(normalized)) invalid('不安全或重复的文件名：' + file)
      const key = normalized.toLowerCase()
      insensitive.set(key, insensitive.has(key) ? null : normalized)
      files.set(normalized, async (limit = MAX_FILE) => {
        if (!Number.isSafeInteger(size) || size <= 0 || size > limit) invalid('文件为空或超过大小限制：' + file)
        remaining -= size
        if (remaining < 0) invalid('本次导入超过 ' + budget / MAX_BYTES + ' GiB，请分批导入')
        const bytes = await read()
        if (bytes.length !== size) invalid('文件损坏或导入过程中被修改：' + file)
        return bytes
      })
    },
    find(base, ref) {
      const full = asReference(base, ref)
      if (files.has(full)) return full
      const name = insensitive.get(full.toLowerCase())
      if (!name) invalid('找不到唯一匹配的包内资源：' + full)
      return name
    }
  }
}

async function readLocal(base, file, size) {
  const actual = await fsp.realpath(file)
  const rel = path.relative(base, actual)
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) invalid('不允许读取目录外的文件')
  const handle = await fsp.open(actual, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size !== size) invalid('导入时源文件已更改')
    const data = Buffer.allocUnsafe(size)
    let offset = 0
    while (offset < size) {
      const {bytesRead} = await handle.read(data, offset, size - offset, offset)
      if (!bytesRead) invalid('源文件读取不完整')
      offset += bytesRead
    }
    return data
  } finally {
    await handle.close()
  }
}

async function directorySource(base, selected, cache, exclude) {
  const source = createSource(path.basename(base), selected ? MAX_BYTES : MAX_LOCAL_BYTES)
  const archives = []
  let count = 0
  // A single JSON selection may be on the Desktop. Restrict recursion to
  // explicitly referenced subdirectories or conventional sidecar directories.
  const include = new Set()
  const matches = []
  let inspected = 0
  async function inspect(manifest) {
    const file = path.join(base, manifest)
    const size = (await fsp.lstat(file)).size
    if (size > MAX_JSON || (inspected += size) > 16 * MiB) invalid('模型清单不能超过 8 MiB')
    const json = readJson(await readLocal(base, file, size))
    if (MOC.test(selected)) {
      const ref = asReference(manifest, json?.FileReferences?.Moc ?? json?.model)
      if (ref.toLowerCase() !== selected.normalize('NFC').toLowerCase()) return
    }
    matches.push(manifest.normalize('NFC'))
    const visit = (node, depth = 0) => {
      if (depth > 12) return
      if (node && typeof node === 'object') {
        for (const value of Object.values(node)) visit(value, depth + 1)
      } else if (typeof node === 'string' && /\.(?:json|moc3?|png|mtn)$/i.test(node)) {
        try {
          include.add(asReference(manifest, node).split('/')[0].toLowerCase())
        } catch { /* Report bad references during manifest normalization. */ }
      }
    }
    visit(json)
  }
  if (selected && /\.json$/i.test(selected)) {
    await inspect(selected)
  } else if (selected && MOC.test(selected)) {
    // The selected MOC and its manifest need not share a basename. Prefer
    // any declaring sibling manifest over inventing groups and losing fades.
    let budget = MAX_ENTRIES
    for await (const item of await fsp.opendir(base)) {
      if (--budget < 0 || inspected >= 16 * MiB) break
      if (!item.isFile() || ignored(item.name) || !MANIFEST.test(item.name)) continue
      try { await inspect(item.name) } catch { /* Unrelated or malformed sibling. */ }
    }
  }
  async function walk(dir, prefix, depth) {
    if (depth > 24) invalid('模型包的目录层级过深')
    for await (const item of await fsp.opendir(dir)) {
      if (++count > (selected ? MAX_ENTRIES : MAX_LOCAL_ENTRIES)) invalid('所选目录过大，请仅选择模型所在文件夹')
      if (ignored(item.name) || item.isSymbolicLink()) continue
      const file = path.join(dir, item.name)
      const relative = prefix + item.name
      if (exclude?.has(relative.normalize('NFC'))) continue
      if (item.isDirectory()) {
        if (path.resolve(file) === cache) continue
        const key = item.name.normalize('NFC').toLowerCase()
        if (selected && depth === 0 && !include.has(key) &&
          !/^(?:motions?|expressions?|exp|textures?|tex|physics|poses?|\d{3,5})$/i.test(key) &&
          !key.startsWith(prettyName(selected).normalize('NFC').toLowerCase() + '.')) continue
        await walk(file, relative + '/', depth + 1)
      } else if (item.isFile()) {
        if (!selected && depth <= 1 && /\.zip$/i.test(item.name)) archives.push(file)
        if (!/\.(?:json|moc3?|png|mtn)$/i.test(item.name) || !safePath(relative)) continue
        const {size} = await fsp.lstat(file)
        source.add(relative, size, () => readLocal(base, file, size))
      }
    }
  }
  await walk(base, '', 0)
  return {source, archives, matches: matches.sort(order)}
}

function zipName(entry) {
  // Respect the Unicode path extra field. Older archives often omit bit 11
  // even for UTF-8 or GBK file names.
  const raw = entry.fileNameRaw
  if (!(entry.generalPurposeBitFlag & 0x800) && !entry.extraFields.some(x => x.id === 0x7075)) {
    for (const enc of ['utf-8', 'gb18030', 'shift_jis']) {
      try { return new TextDecoder(enc, {fatal: true}).decode(raw).replaceAll('\\', '/') } catch {}
    }
  }
  return entry.fileName
}

async function zipSource(file, use) {
  const stat = await fsp.lstat(file)
  if (!stat.isFile() || stat.size > MAX_BYTES) invalid('ZIP 必须是小于 1 GiB 的本地文件')
  const archive = await yauzl.openPromise(file, {autoClose: false}).catch(() => invalid('ZIP 目录损坏或格式不支持'))
  try {
    if (archive.entryCount > MAX_ENTRIES) invalid('ZIP 中的文件数量超出限制')
    const source = createSource(path.basename(file, path.extname(file)))
    let total = 0, directoryBytes = 0
    for await (const entry of archive.eachEntry()) {
      directoryBytes += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength
      if (directoryBytes > 16 * MiB) invalid('ZIP 目录信息过大')
      const name = zipName(entry)
      const kind = (entry.externalFileAttributes >>> 16) & 0xf000
      if (kind && kind !== 0x8000 && kind !== 0x4000) invalid('ZIP 不能包含链接或特殊文件')
      if (!safePath(name.replace(/\/$/, ''))) invalid('ZIP 中包含不安全路径')
      if (entry.isEncrypted()) invalid('请先解压加密的 ZIP')
      if ((total += entry.uncompressedSize) > MAX_BYTES) invalid('ZIP 解压后超过 1 GiB')
      if (name.endsWith('/') || ignored(name) || !/\.(?:json|moc3?|png|mtn)$/i.test(name)) continue
      source.add(name, entry.uncompressedSize, async () => {
        const data = Buffer.allocUnsafe(entry.uncompressedSize)
        let offset = 0
        for await (const chunk of await archive.openReadStreamPromise(entry)) {
          if (offset + chunk.length > data.length) invalid('ZIP 文件实际大小超出声明')
          chunk.copy(data, offset)
          offset += chunk.length
        }
        if (offset !== data.length || crc32(data) !== entry.crc32) invalid('ZIP 文件校验失败：' + name)
        return data
      })
    }
    return await use(source)
  } catch (err) {
    if (err.code || /[\u4e00-\u9fff]/.test(err.message)) throw err
    invalid('ZIP 数据损坏或包含不安全路径，请先在本机核对文件')
  } finally {
    archive.close()
  }
}

const containerName = /^(?:models?3?|moc3?|binary|data|live2d|resources?)$/i
// A single-model folder often keeps model/, motions/ and textures/ as
// siblings. Never climb across a directory containing another model.
function sidecars(names, moc, version, entry) {
  let dir = posix.dirname(moc)
  const manifestDir = posix.dirname(entry)
  const within = (file, parent) => parent === '.' || file.startsWith(parent + '/')
  const others = names.filter(file => MOC.test(file) && file !== moc)
  const unique = parent => !others.some(file => within(file, parent))
  if (manifestDir !== dir && within(moc, manifestDir) && unique(manifestDir)) {
    dir = manifestDir
  } else if (containerName.test(posix.basename(dir)) && unique(posix.dirname(dir))) {
    dir = posix.dirname(dir)
  }
  const prefix = dir === '.' ? '' : dir + '/'
  const stem = prettyName(moc).toLowerCase()
  const nested = others.filter(file => within(file, dir)).map(posix.dirname).filter(d => d !== dir)
  const siblings = others.filter(file => posix.dirname(file) === dir).map(f => prettyName(f).toLowerCase())
  const belongs = file => {
    const relative = file.slice(prefix.length).toLowerCase()
    const match = key => relative.startsWith(key + '.') || relative.startsWith(key + '/') || relative.startsWith(key + '_')
    return match(stem) && !siblings.some(s => s.length > stem.length && match(s))
  }
  const nearby = names.filter(file => file.startsWith(prefix) && file !== moc &&
    !nested.some(d => file.startsWith(d + '/')) && (!siblings.length || belongs(file)))
  const candidates = nearby.filter(file => /\.png$/i.test(file) &&
    !/^(?:preview|icon|thumb(?:nail)?|avatar)(?:\.|_)/i.test(posix.basename(file)))
  const atlases = candidates.filter(file => /^(?:tex(?:ture)?[_-]?)?\d+\.png$/i.test(posix.basename(file)) || belongs(file))
  const textures = atlases.length ? atlases : candidates.length === 1 ? candidates : []
  // When 1K, 2K and 4K atlases coexist, pick one rather than merging them.
  const folders = [...new Set(textures.map(posix.dirname))]
  const score = folder => (belongs(folder + '/') ? 100000 : 0) +
    (Number(folder.match(/(?:^|[./_-])(\d{3,5})$/)?.[1]) || 0)
  const chosen = folders.sort((a, b) => score(b) - score(a))[0]
  const file = suffix => nearby.find(f => belongs(f) && f.toLowerCase().endsWith(suffix)) ||
    nearby.find(f => f.toLowerCase().endsWith(suffix) || posix.basename(f).toLowerCase() === suffix.slice(1))
  const v3 = version === 3
  return {
    dir,
    textures: textures.filter(f => posix.dirname(f) === chosen),
    expressions: nearby.filter(f => (v3 ? /\.exp3\.json$/i : /\.exp\.json$/i).test(f) ||
      /(?:^|\/)(?:expressions?|exp)\/[^/]+\.json$/i.test(f)),
    motions: nearby.filter(f => (v3 ? /\.motion3\.json$/i : /\.mtn$/i).test(f)),
    physics: file(v3 ? '.physics3.json' : '.physics.json'),
    pose: file(v3 ? '.pose3.json' : '.pose.json'),
    displayInfo: file('.cdi3.json'),
    userData: file('.userdata3.json')
  }
}

function motionGroup(file, v3) {
  const stem = prettyName(file)
  if (/idle|待机|待機/i.test(stem)) return v3 ? 'Idle' : 'idle'
  if (/tap[ _-]?body/i.test(stem)) return v3 ? 'TapBody' : 'tap_body'
  if (/tap[ _-]?head/i.test(stem)) return v3 ? 'TapHead' : 'tap_head'
  return stem.replace(/[-_ ]*\d+$/, '') || 'Other'
}

function texturePixels(data) {
  if (data.length < 33 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
      data.toString('ascii', 12, 16) !== 'IHDR') invalid('贴图必须是有效的 PNG 文件')
  const w = data.readUInt32BE(16), h = data.readUInt32BE(20)
  if (!w || !h || w > 16384 || h > 16384 || w * h > 8192 ** 2) invalid('贴图像素尺寸无效或过大')
  return w * h
}

function cleanMetadata(doc, v3) {
  const result = v3 ? {Version: 3, FileReferences: {}} : {}
  const layout = v3 ? 'Layout' : 'layout'
  const areas = v3 ? 'HitAreas' : 'hit_areas'
  const id = v3 ? 'Id' : 'id'
  const name = v3 ? 'Name' : 'name'
  if (record(doc[layout])) {
    result[layout] = Object.fromEntries(Object.entries(doc[layout]).filter(([, n]) => Number.isFinite(n)))
  }
  result[areas] = asArray(doc[areas]).filter(area => label(area?.[id]) && label(area?.[name]))
    .map(area => ({[id]: label(area[id]), [name]: label(area[name])}))
  if (v3) {
    result.Groups = asArray(doc.Groups).filter(g => label(g?.Name) && label(g?.Target))
      .map(g => ({Target: label(g.Target), Name: label(g.Name), Ids: asArray(g.Ids).map(label).filter(Boolean)}))
  } else {
    if (typeof doc.version === 'string' || Number.isFinite(doc.version)) result.version = doc.version
    for (const key of ['init_params', 'init_opacities']) {
      if (doc[key]) result[key] = asArray(doc[key]).filter(p => label(p?.id) && Number.isFinite(p?.val ?? p?.value))
        .map(p => ({id: label(p.id), val: p.val ?? p.value}))
    }
  }
  return result
}

function contentId(files) {
  // Logical paths are excluded: selecting the ZIP, a nested directory or
  // the manifest itself should resolve to the same model.
  const hash = createHash('sha256').update('suzu-library-1\n')
  for (const file of files) hash.update(file.suffix + ' ' + file.hash + '\n')
  return hash.digest('hex')
}
function diskName(index, suffix) {
  return String(index).padStart(4, '0') + '.' + suffix
}

async function normalizeModel(source, names, candidate, stage) {
  const {entry, moc, version, doc, generated} = candidate
  const v3 = version === 3
  const src = v3 ? doc.FileReferences : doc
  const output = cleanMetadata(doc, v3)
  const dest = v3 ? output.FileReferences : output
  const inferred = sidecars(names, moc, version, entry)
  const files = []
  const pending = []
  let pendingBytes = 0
  const reused = new Map()
  const warnings = []
  const expressions = []
  const motions = []
  const alias = entry.replace(/[?#%]/g, '_')
  const dir = posix.dirname(alias)
  const originalDir = posix.dirname(entry)
  let standalone = !generated
  let pixels = 0
  function warn(message) {
    if (warnings.length < 12 && !warnings.includes(message)) warnings.push(message)
  }
  if (generated) warn('已根据 MOC 和贴图生成清单，请在预览中核对贴图顺序与动作。')

  async function write(bytes, suffix, logical) {
    if (!safePath(logical)) invalid('目录名称过长，请缩短模型包的父目录名称')
    const name = diskName(files.length, suffix)
    const flush = () => fsp.writeFile(path.join(stage, name), bytes, {flag: 'wx', mode: 0o600})
    // Ordinary models stay in a small, bounded queue until the content ID
    // is known. A repeated startup scan then writes no duplicate textures.
    if (pendingBytes + bytes.length <= MAX_PENDING) {
      pending.push(flush)
      pendingBytes += bytes.length
    } else {
      await flush()
    }
    files.push({path: logical, suffix, bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex')})
  }
  async function asset(file, suffix) {
    const key = file + ':' + suffix
    if (reused.has(key)) return reused.get(key)
    if (files.length >= MAX_ASSETS) invalid('模型依赖数量过多')
    if (!file.toLowerCase().endsWith('.' + suffix.split('.').at(-1))) invalid('文件格式不符：' + file)
    const isJson = suffix.endsWith('.json')
    let data = await source.files.get(file)(isJson ? MAX_JSON : MAX_FILE)
    if (suffix === 'png') {
      pixels += texturePixels(data)
      if (pixels > 2 * 8192 ** 2) invalid('模型所需的贴图内存过大')
    } else if (suffix === 'moc3' || suffix === 'moc') {
      const magic = v3 ? 'MOC3' : 'moc'
      if (data.length < 4 || data.toString('latin1', 0, magic.length) !== magic) invalid('不是有效的 ' + suffix + ' 文件头')
    } else if (isJson) {
      data = cleanSidecar(data, suffix)
    }
    const ref = 'assets/' + diskName(files.length, suffix)
    await write(data, suffix, posix.join(dir, ref))
    if (originalDir !== '.' && !file.startsWith(originalDir + '/')) standalone = false
    reused.set(key, ref)
    return ref
  }
  dest[v3 ? 'Moc' : 'model'] = await asset(moc, v3 ? 'moc3' : 'moc')
  const textures = v3 ? 'Textures' : 'textures'
  const declaredTextures = asArray(src[textures])
  const textureFiles = declaredTextures.length ? declaredTextures.map(f => source.find(entry, f)) : inferred.textures
  if (!textureFiles.length) invalid('找不到对应的 PNG 贴图，请导入包含模型和贴图的完整文件夹')
  if (textureFiles.length > 64) invalid('单个模型的贴图不能多于 64 张')
  if (!declaredTextures.length && !generated) warn('未声明贴图，已按文件名自动排序。')
  dest[textures] = []
  for (const file of textureFiles) dest[textures].push(await asset(file, 'png'))

  async function optional(file, auto, suffix, kind) {
    if (file == null && !auto) return null
    try {
      const original = file == null ? auto : source.find(entry, file)
      const ref = await asset(original, suffix)
      return {ref, name: prettyName(original)}
    } catch (err) {
      if (err.code) throw err
      warn('已跳过' + kind + '：' + err.message.slice(0, 150))
      return null
    }
  }

  const links = v3 ? [
    ['Physics', inferred.physics, 'physics3.json'], ['Pose', inferred.pose, 'pose3.json'],
    ['DisplayInfo', inferred.displayInfo, 'cdi3.json'], ['UserData', inferred.userData, 'userdata3.json']
  ] : [['physics', inferred.physics, 'physics.json'], ['pose', inferred.pose, 'pose.json']]
  for (const [key, inferredFile, suffix] of links) {
    const info = await optional(src[key], inferredFile, suffix, key)
    if (info) dest[key] = info.ref
  }

  const file = v3 ? 'File' : 'file'
  const name = v3 ? 'Name' : 'name'
  // Older cached models can inherit a trailing space or a long title from
  // a motion filename. Preserve that exact title when reading back our own
  // normalized references, including standalone copies of the model folder.
  const portable = candidate.portable || src[v3 ? 'Moc' : 'model'] === dest[v3 ? 'Moc' : 'model']
  function assetLabel(row, info) {
    const title = row?.[name]
    if (portable && row?.[file] === info.ref && typeof title === 'string' && title.length && title.length <= 2048) {
      return title
    }
    return label(title) || info.name
  }
  const exKey = v3 ? 'Expressions' : 'expressions'
  const moKey = v3 ? 'Motions' : 'motions'
  const ex = asArray(src[exKey])
  const expressionNames = new Set()
  const expressionCounters = new Map()
  const map = record(src[moKey]) ? src[moKey] : {}
  const groups = Object.entries(map)
  if (ex.length + groups.reduce((n, [, rows]) => n + asArray(rows).length, 0) > MAX_ASSETS) {
    invalid('动作和表情索引超出限制')
  }
  dest[exKey] = []
  for (const row of ex.length ? ex : inferred.expressions.map(auto => ({auto}))) {
    const info = await optional(typeof row === 'string' ? row : row?.[file], ex.length ? null : row.auto, v3 ? 'exp3.json' : 'exp.json', '表情')
    if (!info) continue
    const base = assetLabel(row, info)
    let unique = base
    let next = expressionCounters.get(base) || 2
    while (expressionNames.has(unique)) unique = base + ' ' + next++
    expressionCounters.set(base, next)
    expressionNames.add(unique)
    expressions.push(unique)
    dest[exKey].push({[name]: unique, [file]: info.ref})
  }
  dest[moKey] = Object.create(null)
  async function addMotion(group, row, auto) {
    if (BAD_KEY(group)) return
    const info = await optional(typeof row === 'string' ? row : row?.[file], auto, v3 ? 'motion3.json' : 'mtn', '动作')
    if (!info) return
    const rows = dest[moKey][group] ||= []
    const title = assetLabel(row, info)
    const motion = {[file]: info.ref, [name]: title}
    for (const key of v3 ? ['FadeInTime', 'FadeOutTime'] : ['fade_in', 'fade_out']) {
      if (Number.isFinite(row?.[key])) motion[key] = row[key]
    }
    // Never fetch or play an audio URL embedded in a third-party model.
    motions.push({group, index: rows.length, name: title})
    rows.push(motion)
  }
  if (groups.some(([, rows]) => asArray(rows).length)) {
    for (const [group, rows] of groups) {
      for (const row of asArray(rows)) await addMotion(group, row, null)
    }
  } else {
    for (const auto of inferred.motions) await addMotion(motionGroup(auto, v3), null, auto)
  }
  if (!expressions.length) delete dest[exKey]
  if (!motions.length) delete dest[moKey]
  const bytes = Buffer.from(JSON.stringify(output))
  if (bytes.length > MAX_JSON) invalid('生成的清单过大')
  await write(bytes, v3 ? 'model3.json' : 'model.json', alias)

  const stem = prettyName(entry)
  const titleDir = containerName.test(posix.basename(dir)) ? inferred.dir : dir
  const folder = titleDir === '.' ? source.name : posix.basename(titleDir)
  const sameName = names.some(n => n !== entry && n !== moc && (MANIFEST.test(n) || MOC.test(n)) && prettyName(n) === stem)
  const title = /^model3?$/i.test(stem) ? folder : sameName && stem !== folder ? stem + ' · ' + folder : stem
  const model = {
    id: contentId(files), name: label(doc.name) || label(title) || label(prettyName(moc)) || 'Live2D',
    version, entry: alias, generated, warnings,
    textures: textureFiles.length, expressions, motions,
    hitAreas: (output.HitAreas || output.hit_areas).map(area => area[name])
  }
  const metadata = JSON.stringify({model, files})
  if (Buffer.byteLength(metadata) > MAX_METADATA) invalid('模型索引过大')
  return {model, files, standalone, async flush() {
    for (const writeFile of pending) await writeFile()
    await fsp.writeFile(path.join(stage, 'index.json'), metadata, {flag: 'wx', mode: 0o600})
  }}
}

const ALLOWED_SUFFIX = /^(?:moc3?|mtn|png|(?:model3?|physics3?|pose3?|cdi3|userdata3|motion3|exp3?)\.json)$/
const fingerprint = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
function validSummary(model, id) {
  const textList = items => Array.isArray(items) && items.every(item => typeof item === 'string')
  return model?.id === id && safePath(model.entry) && /\.json$/i.test(model.entry) &&
    [2, 3].includes(model.version) && label(model.name) && typeof model.generated === 'boolean' &&
    Number.isInteger(model.textures) && model.textures > 0 && model.textures <= 64 &&
    textList(model.warnings) && textList(model.expressions) && textList(model.hitAreas) &&
    Array.isArray(model.motions) && model.motions.every(m =>
      typeof m?.group === 'string' && typeof m.name === 'string' && Number.isSafeInteger(m.index) && m.index >= 0)
}
async function verifyFile(filename, {hash: expected, bytes: size, stamp}) {
  const hash = createHash('sha256')
  const handle = await fsp.open(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const buffer = Buffer.allocUnsafe(Math.min(size, 256 * 1024))
    let offset = 0
    while (offset < size) {
      const {bytesRead} = await handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset)
      if (!bytesRead) return false
      hash.update(buffer.subarray(0, bytesRead))
      offset += bytesRead
    }
    return hash.digest('hex') === expected && fingerprint(await handle.stat()) === stamp
  } finally {
    await handle.close()
  }
}

function createLibrary(root) {
  const cache = path.resolve(root)
  const available = new Map()
  let queue = Promise.resolve()
  function schedule(task) {
    const next = queue.then(task)
    queue = next.catch(() => {})
    return next
  }

  async function ensureCache() {
    await fsp.mkdir(cache, {recursive: true, mode: 0o700})
    if (!(await fsp.lstat(cache)).isDirectory()) invalid('模型缓存不能使用链接或特殊文件')
  }

  async function readCache(id) {
    if (!ID.test(id)) return null
    const folder = path.join(cache, id)
    const index = path.join(folder, 'index.json')
    try {
      if (!(await fsp.lstat(folder)).isDirectory()) return null
      const stat = await fsp.lstat(index)
      if (!stat.isFile() || stat.size > MAX_METADATA) return null
      const {model, files} = readJson(await fsp.readFile(index))
      if (!validSummary(model, id) || !Array.isArray(files) ||
          files.length < 3 || files.length > MAX_ASSETS + 1) return null
      const dir = posix.dirname(model.entry)
      async function checkFile(i) {
        const file = files[i]
        if (!safePath(file.path) || typeof file.suffix !== 'string' || !ALLOWED_SUFFIX.test(file.suffix) ||
            typeof file.hash !== 'string' || !ID.test(file.hash)) return false
        const name = diskName(i, file.suffix)
        if (i < files.length - 1 && file.path !== posix.join(dir, 'assets', name)) return false
        const filename = path.join(folder, name)
        const stat = await fsp.lstat(filename)
        if (!stat.isFile() || stat.size !== file.bytes || stat.size > MAX_FILE) return false
        const seen = available.get(id)?.get(file.path)
        file.stamp = fingerprint(stat)
        if (seen?.stamp === file.stamp && seen.hash === file.hash) return true
        return verifyFile(filename, file)
      }
      // Overlap small reads, but close every handle before Windows can rename a bad cache.
      const batch = 12
      for (let i = 0; i < files.length; i += batch) {
        const checks = await Promise.allSettled(files.slice(i, i + batch).map((_, j) => checkFile(i + j)))
        if (checks.some(r => r.status !== 'fulfilled' || !r.value)) return null
      }
      if (files.at(-1).path !== model.entry ||
          files.at(-1).suffix !== (model.version === 3 ? 'model3.json' : 'model.json') ||
          contentId(files) !== id) return null
      return {model, files}
    } catch { return null }
  }

  function remember({model, files}) {
    const paths = new Map(files.map((file, i) => [file.path, {
      name: diskName(i, file.suffix), stamp: file.stamp, hash: file.hash
    }]))
    available.set(model.id, paths)
    return model
  }

  async function store(source, names, candidate) {
    const stage = await fsp.mkdtemp(path.join(cache, '.import-'))
    try {
      const data = await normalizeModel(source, names, candidate, stage)
      const id = data.model.id
      const final = path.join(cache, id)
      const previous = await readCache(id)
      if (previous) return {model: remember(previous), standalone: data.standalone}
      await data.flush()
      // Keep incomplete caches for recovery. A failed import never replaces
      // a complete model or changes any source file.
      try {
        const stat = await fsp.lstat(final)
        if (!stat.isDirectory()) invalid('缓存位置已被其他文件占用')
        await fsp.rename(final, final + '.invalid-' + Date.now())
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
      await fsp.rename(stage, final)
      for (const [i, file] of data.files.entries()) {
        file.stamp = fingerprint(await fsp.lstat(path.join(final, diskName(i, file.suffix))))
      }
      return {model: remember(data), standalone: data.standalone}
    } finally {
      await fsp.rm(stage, {recursive: true, force: true})
    }
  }

  async function importPath(absolutePath, {exclude, onModel} = {}) {
    if (typeof absolutePath !== 'string' || !path.isAbsolute(absolutePath)) invalid('请选择本机的模型文件或目录')
    const input = path.resolve(absolutePath)
    const info = await fsp.lstat(input)
    if (!info.isFile() && !info.isDirectory()) invalid('不支持快捷方式、链接或特殊文件')
    await ensureCache()
    const models = new Map()
    const warnings = []
    let localCount = 0, archiveCount = 0
    const warn = (file, err) => {
      if (warnings.length < 32) warnings.push(file + '：' + err.message.slice(0, 240))
    }
    async function consume(source, selected, matches, archive = '') {
      const names = [...source.files.keys()].sort(order)
      const manifests = selected ? matches : names.filter(n => MANIFEST.test(n))
      const used = new Set()
      async function attempt(file, isRaw) {
        const count = archive ? ++archiveCount : ++localCount
        const limit = archive ? MAX_ZIP_MODELS : MAX_LOCAL_MODELS
        if (count > limit) {
          if (count === limit + 1) warnings.push('一次最多处理 ' + limit + ' 个模型，其余请分批导入。')
          return
        }
        try {
          let entry = file, moc, version, doc
          if (isRaw) {
            version = /\.moc3$/i.test(file) ? 3 : 2
            entry = file.replace(MOC, version === 3 ? '.model3.json' : '.model.json')
            doc = version === 3 ? {FileReferences: {}} : {}
            moc = file
          } else {
            const read = source.files.get(file)
            if (!read) invalid('所选文件不可用')
            doc = readJson(await read(MAX_JSON))
            if (!record(doc)) invalid('模型清单必须是 JSON 对象')
            version = record(doc.FileReferences) ? 3 : 2
            const ref = version === 3 ? doc.FileReferences.Moc : doc.model
            if (!ref) invalid('清单中缺少 Moc 或 model 字段')
            moc = source.find(file, ref)
            used.add(moc)
          }
          const {model, standalone} = await store(source, names, {entry, moc, version, doc, generated: isRaw})
          models.set(model.id, model)
          // The cached entry may refer to an earlier import of this model.
          onModel?.(model, {entry, archive, standalone})
        } catch (err) { warn(file, err) }
      }
      for (const file of manifests) await attempt(file, false)
      const raw = selected ? [selected] : names
      for (const file of raw) {
        if (!MOC.test(file) || used.has(file)) continue
        if (!selected && manifests.some(m => posix.dirname(m) === posix.dirname(file) &&
          (/^model3?\.json$/i.test(posix.basename(m)) || prettyName(m) === prettyName(file)))) continue
        await attempt(file, true)
      }
    }
    if (info.isFile() && /\.zip$/i.test(input)) {
      await zipSource(input, source => consume(source, null, null, path.basename(input)))
    } else {
      const selected = info.isDirectory() ? null : path.basename(input)
      if (selected && !/\.(?:json|moc3?)$/i.test(input)) invalid('仅支持文件夹、ZIP、模型清单和 MOC 文件')
      const base = await fsp.realpath(selected ? path.dirname(input) : input)
      const {source, archives, matches} = await directorySource(base, selected, cache, exclude)
      await consume(source, selected?.normalize('NFC'), matches)
      for (const archive of archives.sort(order)) {
        const relative = path.relative(base, archive).split(path.sep).join('/').normalize('NFC')
        try { await zipSource(archive, source => consume(source, null, null, relative)) }
        catch (err) { warn(path.basename(archive), err) }
      }
    }
    if (!models.size && !warnings.length && info.isFile()) warnings.push('文件中没有可识别的 Live2D 模型')
    return {models: [...models.values()], warnings}
  }

  async function list() {
    await ensureCache()
    const found = []
    const seen = new Set()
    for (const id of await fsp.readdir(cache)) {
      const result = await readCache(id)
      if (result) {
        found.push(remember(result))
        seen.add(id)
      }
    }
    for (const id of available.keys()) if (!seen.has(id)) available.delete(id)
    return found.sort((a, b) => order(a.name, b.name))
  }

  function resolve(id, relativePath) {
    if (!safePath(relativePath)) return null
    const file = available.get(id)?.get(relativePath.normalize('NFC'))
    if (!file) return null
    const folder = path.join(cache, id)
    const full = path.join(folder, file.name)
    try {
      if (!fs.lstatSync(cache).isDirectory() || !fs.lstatSync(folder).isDirectory()) return null
      const stat = fs.lstatSync(full)
      if (stat.isFile() && fingerprint(stat) === file.stamp) return full
    } catch {}
    return null
  }

  // Only expose disk paths to trusted main-process code, and only for a
  // verified cache record. Never use logical user-supplied paths on disk.
  async function exportFiles(id) {
    await ensureCache()
    const data = await readCache(id)
    if (!data) {
      available.delete(id)
      return null
    }
    const model = remember(data)
    const files = data.files.map(({suffix, bytes, hash}, i) => {
      const name = diskName(i, suffix)
      return {name, suffix, bytes, hash, path: path.join(cache, id, name)}
    })
    return {model, files}
  }

  // A transfer package contains separate normalized models. Re-validate each
  // model with the ordinary importer without extracting arbitrary ZIP paths.
  async function importPortable({name, version, files}) {
    if (![2, 3].includes(version) || !Array.isArray(files) ||
        files.length < 3 || files.length > MAX_ASSETS + 1) invalid('迁移包的模型信息有误')
    const entry = version === 3 ? 'model3.json' : 'model.json'
    const source = createSource(label(name) || 'Live2D')
    for (const file of files) {
      const asset = /^assets\/[0-9]{4}\.(.+)$/.exec(file.name)
      if (file.name !== entry && (!asset || !ALLOWED_SUFFIX.test(asset[1]) || MANIFEST.test(file.name))) {
        invalid('迁移包的模型路径有误')
      }
      source.add(file.name, file.bytes, file.read)
    }
    const read = source.files.get(entry)
    if (!read) invalid('迁移包缺少模型清单')
    const doc = readJson(await read(MAX_JSON))
    if (!record(doc) || !!record(doc.FileReferences) !== (version === 3)) invalid('迁移包的模型版本有误')
    doc.name = source.name
    const moc = source.find(entry, version === 3 ? doc.FileReferences.Moc : doc.model)
    await ensureCache()
    const {model} = await store(source, [...source.files.keys()].sort(order),
      {entry, moc, version, doc, generated: false, portable: true})
    return model
  }

  return {
    root: cache, importPath: (file, options) => schedule(() => importPath(file, options)),
    list: () => schedule(list), resolve, exportFiles: id => schedule(() => exportFiles(id)),
    importPortable: input => schedule(() => importPortable(input))
  }
}

module.exports = {createLibrary}
