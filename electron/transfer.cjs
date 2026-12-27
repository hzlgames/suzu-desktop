'use strict'

// A role package is a data-only archive. It never contains the SQLite file,
// original import directories, user account settings, Core or speech services.
const fs = require('node:fs/promises')
const {constants} = require('node:fs')
const path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')
const {zipWriter} = require('./zip-writer.cjs')
const {crc32} = require('node:zlib')
const yauzl = require('yauzl')
const {appearance} = require('./data.cjs')
const {label} = require('./catalog.cjs')
const {isCollection, collectionOf} = require('./collections.cjs')
const {exportPreset, validatePreset} = require('./personas.cjs')
const {cleanLines} = require('./lines.cjs')
const {choice} = require('./themes.cjs')
const {createLibrary} = require('./library.cjs')

const MiB = 1024 * 1024
const MAX_BYTES = 2048 * MiB
const MAX_FILE = 96 * MiB
const MAX_JSON = 8 * MiB
const MAX_PROFILES = 24 * MiB
const MAX_ENTRIES = 48000
const MAX_MODELS = 512
const INDEX = 'Suzu.json'
const FORMAT = 'suzu.bundle/1'
const HELP = '使用说明.txt'
const INSTRUCTIONS = `Suzu 角色包

在另一台电脑上打开 Suzu，在「切换角色」中导入原始 ZIP，预览后选择想添加的角色。
已有角色会保留。同一个模型可以有多套造型，也能由不同角色共用。

「角色」中是角色资料、人设、提示词、台词、造型和绑定。手动记忆只有在导出时勾选才会包含。
「模型」中每个文件夹都有独立的 Live2D 清单和它需要的资源。单独复制模型时请复制整个文件夹。
「语音」仅在导出时勾选且角色已绑定本地语音包时包含。导入时勾选语音包，才能为选中的角色添加声音。
Suzu.json 用来核对模型和角色的对应关系。请保留原始 ZIP，以便完整导入。

不含聊天记录、密钥、服务配置和 Live2D Core。请只分享有权转交的模型和语音，并先检查提示词和记忆中的个人信息。
`
const ID = /^[a-f0-9]{64}$/
const ASSET = /^assets\/\d{4}\.(?:moc3?|mtn|png|(?:physics3?|pose3?|cdi3|userdata3|motion3|exp3?)\.json)$/
const LIMIT = '角色包过大，请分角色导出。每个包最多 2 GiB、512 个模型、48,000 个文件。'
const BROKEN = '角色包损坏或格式不支持。请选用 Suzu 导出的原始 ZIP。'
const CHANGED = '角色包或本机角色已更改，请重新预览后导入。'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const isId = value => typeof value === 'string' && ID.test(value)
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const validIndex = (index, list) => Number.isInteger(index) && index >= 0 && index < list.length
const modelIds = roles => new Set(roles.flatMap(role => role.looks.map(o => o.modelId)).filter(id => id !== 'text'))
const packIds = roles => new Set(roles.map(role => role.pack).filter(Boolean))
const modelEntry = version => version === 3 ? 'model3.json' : 'model.json'
const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
class TransferError extends Error {}
function check(ok, message = BROKEN) { if (!ok) throw new TransferError(message) }
function text(value, limit, required = true) {
  check(typeof value === 'string' && value.length <= limit && (!required || value.trim()))
  return value.trim()
}
// Every folder has a numeric prefix, including names like CON or NUL. Keep
// each component portable even on case-insensitive filesystems and Windows.
function folder(index, name) {
  const safe = name.toWellFormed().normalize('NFC').replace(/[\\/:*?"<>|#%\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ufffd]/g, '_')
  return String(index + 1).padStart(3, '0') + ' ' + (Array.from(safe).slice(0, 38).join('').replace(/[. ]+$/, '') || 'Suzu')
}
const rolePath = (i, name) => '角色/' + folder(i, name) + '/角色.json'
const modelPath = (i, name) => '模型/' + folder(i, name) + '/'
const packPath = id => '语音/' + id + '.suzu-voice.zip'

// Share a strict allowlist between export and import. In particular, a future
// property added to a role cannot accidentally opt itself into the package.
function profile(input) {
  check(record(input) && Array.isArray(input.looks) && input.looks.length <= 256 &&
    validIndex(input.active, input.looks) && Array.isArray(input.notes) && input.notes.length <= 48)
  const looks = input.looks.map((item, index) => {
    check(record(item) && record(item.look) && (index ? isId(item.modelId) : item.modelId === 'text'))
    check(['motionMap', 'expressionMap', 'params', 'parts', 'dyes', 'partDyes', 'partNames'].every(key => item.look[key] === undefined || record(item.look[key])))
    return {name: text(item.name, 64), modelId: item.modelId, standard: item.standard === true, look: appearance(item.look), favorite: item.favorite === true}
  })
  const modelThemes = {}
  const bound = modelIds([{looks}])
  for (const id of bound) {
    if (Object.hasOwn(input.modelThemes || {}, id)) modelThemes[id] = choice(input.modelThemes[id])
  }
  const notes = input.notes.map(note => {
    check(Number.isSafeInteger(note?.time) && note.time >= 0 && note.time <= 8640000000000000)
    return {text: text(note.text, 600), time: note.time}
  })
  check(input.pack === undefined || isId(input.pack), '角色包中的语音包标识无效。')
  // A clean installation may not know this collection until it has imported
  // the attached template. Legacy references still require a known collection.
  const preset = input.preset === undefined ? undefined : validatePreset(input.preset, input.collection)
  return {
    name: text(input.name, 32), roman: text(input.roman, 48, false), tagline: text(input.tagline, 80, false),
    prompt: text(input.prompt, 16000), lines: cleanLines(input.lines), theme: choice(input.theme),
    ...(preset || isCollection(input.collection) ? {collection: input.collection} : {}),
    ...(preset ? {preset} : {}),
    ...(input.pack ? {pack: input.pack} : {}),
    modelThemes, active: input.active, looks, notes
  }
}
function portable(role, options) {
  const collection = collectionOf(role)
  return profile({
    ...role, collection, preset: collection ? exportPreset(collection) : undefined,
    pack: options.voices === true ? role.pack : undefined,
    looks: role.looks.map(o => ({...o, standard: o.id.startsWith('outfit-')})),
    theme: role.theme ?? (role.id === 'rana' ? 'rana' : 'suzu'),
    active: role.looks.findIndex(o => o.id === role.active), notes: options.notes === true ? role.notes : []
  })
}
function copyNames(roles, store) {
  const key = name => name.normalize('NFC').toLowerCase()
  const taken = new Set(store.freeRoles === 64 ? [] : store.state.characters.map(c => key(c.name)))
  return roles.map(({name}) => {
    let fresh = name, n = 1
    while (taken.has(key(fresh))) {
      const suffix = n === 1 ? '（副本）' : '（副本 ' + n + '）'
      fresh = name.slice(0, 32 - suffix.length).replace(/[\ud800-\udbff]$/, '').trimEnd() + suffix
      n++
    }
    taken.add(key(fresh))
    return fresh
  })
}
function duplicate({pack, ...profile}, name, options) {
  const looks = profile.looks.map(({standard, ...o}) => ({
    ...o, id: o.modelId === 'text' ? 'text' : (standard ? 'outfit-' : '') + randomUUID()
  }))
  return {
    ...profile, name, id: randomUUID(), looks, active: looks[profile.active].id,
    ...(options.voices === true && pack ? {pack} : {}),
    notes: options.notes === true ? profile.notes.map(note => ({...note, id: randomUUID()})) : []
  }
}

async function cachedBytes(file, changed = CHANGED) {
  const handle = await fs.open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const info = await handle.stat()
    check(info.isFile() && info.size === file.bytes && info.size <= MAX_FILE, changed)
    const data = Buffer.allocUnsafe(info.size)
    let offset = 0
    while (offset < data.length) {
      const {bytesRead} = await handle.read(data, offset, data.length - offset, offset)
      check(bytesRead, changed)
      offset += bytesRead
    }
    check(stamp(await handle.stat()) === stamp(info) && digest(data) === file.hash, changed)
    return data
  } finally { await handle.close() }
}
async function writeBundle(library, state, packs, filename, options) {
  check(typeof filename === 'string' && path.isAbsolute(filename) && /\.zip$/i.test(filename), '请将角色包保存为 ZIP 文件。')
  check(options.owner === undefined || options.owner === state.current, CHANGED)
  const selected = state.characters.filter(c => options.all === true || c.id === state.current)
  const roles = selected.map(c => portable(c, options))
  const voices = packIds(roles)
  const bound = modelIds(roles)
  const ids = new Set(bound)
  if (options.all === true && options.unassigned === true) {
    for (const model of await library.list()) ids.add(model.id)
  }
  check(roles.length && roles.length <= 64 && ids.size <= MAX_MODELS, LIMIT)
  const index = {format: FORMAT, current: selected.findIndex(c => c.id === state.current), roles: [], models: []}
  const temporary = path.join(path.dirname(filename), '.suzu-' + randomUUID() + '.tmp')
  const handle = await fs.open(temporary, 'wx', 0o600)
  try {
    const zip = zipWriter(handle)
    let size = 0
    await zip.add(HELP, Buffer.from(INSTRUCTIONS))
    for (const [i, role] of roles.entries()) {
      const bytes = Buffer.from(JSON.stringify(role, null, 2))
      check(bytes.length <= MAX_JSON && (size += bytes.length) <= MAX_PROFILES, LIMIT)
      const file = rolePath(i, role.name)
      index.roles.push({file, hash: digest(bytes)})
      await zip.add(file, bytes)
    }
    for (const id of voices) {
      check(typeof packs?.archive === 'function', '本机无法导出语音包，请取消勾选语音后重试。')
      const source = await packs.archive(id)
      check(typeof source === 'string' && path.isAbsolute(source), '找不到绑定的语音包，请重新导入后再导出。')
      const info = await fs.lstat(source)
      check(info.isFile() && info.size > 0 && info.size <= MAX_FILE, '语音包必须是大小不超过 96 MiB 的普通文件。')
      const data = await cachedBytes({path: source, hash: id, bytes: info.size}, '本地语音包已更改，请重新导入后再导出。')
      await zip.add(packPath(id), data)
    }
    for (const id of ids) {
      const entry = await library.exportFiles(id)
      if (!entry) {
        const look = roles.flatMap(c => c.looks).find(o => o.modelId === id)
        throw new TransferError('「' + look.name + '」缺少模型文件。请先在模型库补回原模型，或移除这套造型后再导出。')
      }
      const {model, files} = entry
      const name = text(label(model, state), 64)
      const dir = modelPath(index.models.length, name)
      index.models.push({id, name, original: text(model.name, 160), version: model.version, dir, unassigned: !bound.has(id)})
      for (const file of files) {
        const relative = file === files.at(-1) ? modelEntry(model.version) : 'assets/' + file.name
        check(file === files.at(-1) ? file.suffix === relative : ASSET.test(relative))
        await zip.add(dir + relative, await cachedBytes(file))
      }
    }
    await zip.add(INDEX, Buffer.from(JSON.stringify(index, null, 2)))
    const bytes = await zip.finish()
    await handle.sync()
    await handle.close()
    // The user chose the destination in the native Save dialog. An old ZIP
    // remains untouched until we have a complete, closed replacement.
    await fs.rename(temporary, filename)
    return {roles: roles.length, models: ids.size, voices: voices.size, notes: roles.reduce((n, c) => n + c.notes.length, 0), bytes}
  } finally {
    await handle.close().catch(() => {})
    await fs.rm(temporary, {force: true}).catch(() => {})
  }
}

const decode = bytes => JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
async function readEntry(zip, entry) {
  const data = Buffer.allocUnsafe(entry.uncompressedSize)
  let offset = 0
  for await (const chunk of await zip.openReadStreamPromise(entry)) {
    check(offset + chunk.length <= data.length)
    chunk.copy(data, offset)
    offset += chunk.length
  }
  check(offset === data.length && crc32(data) === entry.crc32, '角色包文件校验失败，请重新复制或导出 ZIP。')
  return data
}
async function readBundle(zip) {
  check(zip.entryCount > 0 && zip.entryCount <= MAX_ENTRIES, LIMIT)
  const entries = new Map(), seen = new Set()
  let total = 0, compressed = 0, directory = 0
  for await (const entry of zip.eachEntry()) {
    const {fileName: name, uncompressedSize: size, compressedSize: packed} = entry
    const key = name.normalize('NFC').toLowerCase()
    const mode = entry.externalFileAttributes >>> 16
    check(!entry.isEncrypted() && [0, 8].includes(entry.compressionMethod) &&
      (!(mode & 0xf000) || (mode & 0xf000) === 0x8000) && !(mode & 0o111) &&
      !(entry.externalFileAttributes & 0x410), '角色包不能包含加密文件、可执行文件、链接或特殊文件。')
    check(entry.fileNameLength <= 512 && !/[\\:*?"<>|\x00-\x1f\uFFFD]/.test(name) &&
      name.split('/').every(part => part && !part.startsWith('.') && !/[. ]$/.test(part)) && !seen.has(key),
      '角色包中包含不安全或重复的文件名。')
    directory += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength
    check(Number.isSafeInteger(packed) && packed > 0 && packed <= MAX_FILE && (compressed += packed) <= MAX_BYTES &&
      Number.isSafeInteger(size) && size > 0 && size <= (name.endsWith('.json') ? MAX_JSON : MAX_FILE) &&
      (total += size) <= MAX_BYTES && directory <= 16 * MiB, LIMIT)
    seen.add(key)
    entries.set(name, entry)
  }
  const header = entries.get(INDEX)
  check(header, '没有找到 Suzu 角色清单。如果这是普通 Live2D 模型，请在「模型库」导入。')
  const bytes = await readEntry(zip, header)
  const index = decode(bytes)
  check(index?.format === FORMAT && Array.isArray(index.roles) && index.roles.length <= 64 &&
    validIndex(index.current, index.roles) && Array.isArray(index.models) && index.models.length <= MAX_MODELS)
  entries.delete(INDEX)
  if (entries.has(HELP)) {
    check(entries.get(HELP).uncompressedSize <= 16384)
    await readEntry(zip, entries.get(HELP))
    entries.delete(HELP)
  }
  let roleBytes = 0
  const roles = []
  for (const [i, ref] of index.roles.entries()) {
    const entry = entries.get(ref?.file)
    check(entry && isId(ref.hash) && (roleBytes += entry.uncompressedSize) <= MAX_PROFILES)
    const data = await readEntry(zip, entry)
    check(digest(data) === ref.hash, '角色设置的校验值不符，请重新导出。')
    const role = profile(decode(data))
    check(ref.file === rolePath(i, role.name))
    roles.push(role)
    entries.delete(ref.file)
  }
  // Only accept the canonical path derived from the checked role reference.
  // Leave unselected audio unopened, just like unselected model assets.
  const voices = new Map()
  for (const id of packIds(roles)) {
    const file = packPath(id), entry = entries.get(file)
    check(entry, '角色包缺少绑定的语音包，或语音包文件名有误。')
    const local = await zip.readLocalFileHeaderPromise(entry)
    check(entry.fileNameRaw.equals(Buffer.from(file)) && local.fileName.equals(entry.fileNameRaw) &&
      local.generalPurposeBitFlag === entry.generalPurposeBitFlag && local.compressionMethod === entry.compressionMethod,
      '语音包的文件名或压缩信息不一致。')
    voices.set(id, () => readEntry(zip, entry))
    entries.delete(file)
  }
  const required = modelIds(roles), models = new Map(), ids = new Set()
  for (const [i, item] of index.models.entries()) {
    check(isId(item?.id) && !ids.has(item.id) && [2, 3].includes(item.version))
    ids.add(item.id)
    const unassigned = !required.delete(item.id)
    check(unassigned === item.unassigned)
    const dir = modelPath(i, text(item.name, 64))
    check(item.dir === dir && entries.has(dir + modelEntry(item.version)), '角色包缺少模型清单。')
    models.set(dir, {id: item.id, name: item.name, original: text(item.original, 160), version: item.version, unassigned, files: []})
  }
  check(!required.size, '角色包里缺少已绑定的模型，请重新导出。')
  for (const [file, entry] of entries) {
    const dir = file.split('/', 2).join('/') + '/'
    const model = models.get(dir)
    const name = file.slice(dir.length)
    check(model && (name === modelEntry(model.version) || ASSET.test(name)), '角色包里混入了无关文件，请使用原始 ZIP。')
    model.files.push({name, bytes: entry.uncompressedSize, read: () => readEntry(zip, entry)})
  }
  for (const model of models.values()) {
    check(model.files.length >= 3 && model.files.length <= 2049, '角色包里的模型文件数量异常。')
  }
  return {roles, current: index.current, models: [...models.values()], voices, hash: digest(bytes)}
}
async function withBundle(filename, visit, expected) {
  check(typeof filename === 'string' && path.isAbsolute(filename) && /\.zip$/i.test(filename))
  const info = await fs.lstat(filename)
  check(info.isFile() && info.size <= MAX_BYTES, '请选择不超过 2 GiB 的本地 ZIP 文件。')
  if (expected) check(expected.stamp === stamp(info), CHANGED)
  const zip = await yauzl.openPromise(filename, {autoClose: false, strictFileNames: true})
  try {
    const bundle = await readBundle(zip)
    if (expected) check(expected.hash === bundle.hash, CHANGED)
    return await visit(bundle, info)
  } finally { zip.close() }
}

function selection(roles, selected) {
  if (selected === undefined) return roles.map((_, i) => i)
  check(Array.isArray(selected) && selected.length <= roles.length &&
    new Set(selected).size === selected.length && selected.every(i => validIndex(i, roles)), '请至少选择一个角色。')
  return [...selected].sort((a, b) => a - b)
}
const freeRoles = store => store.freeRoles ?? 64 - store.state.characters.length
function canAppend(store, count) {
  check(count <= freeRoles(store), '角色总数不能超过 64 个。请减少本次导入数量。')
}

// The ZIP never dictates an on-disk destination. Feed the exact model files
// through the ordinary library validator in an isolated cache on this volume.
// A failed final write removes only newly installed model directories.
async function install(library, store, packs, bundle, options, ticket) {
  const selected = selection(bundle.roles, options.roles)
  canAppend(store, selected.length)
  const roles = selected.map(i => duplicate(bundle.roles[i], ticket.names[i], options))
  const voices = packIds(roles)
  check(!voices.size || typeof packs?.installBytes === 'function', '本机无法安装语音包，请取消勾选语音后重试。')
  const activeId = roles[selected.indexOf(bundle.current)]?.id || roles[0]?.id
  const ids = modelIds(roles)
  const needed = bundle.models.filter(m => ids.has(m.id) || (m.unassigned && options.unassigned === true))
  check(roles.length || needed.length, '请选择要导入的角色或未分配的模型。')
  const local = new Set((await library.list()).map(m => m.id))
  const folder = await fs.mkdtemp(path.join(library.root, '.transfer-'))
  const stage = createLibrary(folder)
  const added = []
  try {
    for (const item of needed) {
      const read = new Set()
      const files = item.files.map(file => ({...file, read: async () => {
        const data = await file.read()
        read.add(file.name)
        return data
      }}))
      const model = await stage.importPortable({name: item.original, version: item.version, files})
      check(!model.warnings.length && model.id === item.id && read.size === files.length,
        '「' + item.name + '」缺少资源或文件有改动，已取消整次导入。')
    }
    for (const id of voices) {
      const data = await bundle.voices.get(id)()
      check(digest(data) === id, '语音包校验失败，请重新复制或导出 ZIP。')
      const result = await packs.installBytes(data, id)
      check(result?.id === id, '语音包安装后未通过校验，已取消本次导入。')
    }
    const names = {}
    for (const item of needed) {
      if (local.has(item.id)) continue
      const src = path.join(folder, item.id), dest = path.join(library.root, item.id)
      const previous = await fs.lstat(dest).catch(e => { if (e.code !== 'ENOENT') throw e })
      check(!previous, '本机同一模型的缓存不完整，已保留现有文件。请先在模型库重新导入原模型。')
      const {ino, dev} = await fs.lstat(src)
      await fs.rename(src, dest)
      added.push({dest, ino, dev})
      names[item.id] = item.name
    }
    const models = await library.list()
    const installed = new Set(models.map(m => m.id))
    check(needed.every(m => installed.has(m.id)), '模型写入后未通过校验，已取消本次导入。')
    const namesNow = copyNames(bundle.roles, store)
    check(selected.every(i => namesNow[i] === ticket.names[i]), CHANGED)
    canAppend(store, roles.length)
    if (roles.length || added.length) {
      try { store.appendRoles(roles, names, activeId) }
      catch { throw new TransferError('未能保存角色资料，已取消本次导入。请检查磁盘空间后重试。') }
    }
    return {roles: roles.length, added: added.length, reused: needed.length - added.length, voices: voices.size, models}
  } catch (err) {
    for (const {dest, ino, dev} of added) {
      const stat = await fs.lstat(dest).catch(() => null)
      if (stat?.ino === ino && stat.dev === dev) await fs.rm(dest, {recursive: true, force: true})
    }
    if (added.length) await library.list()
    throw err
  } finally {
    await fs.rm(folder, {recursive: true, force: true}).catch(() => {})
  }
}

async function run(task, writing = false) {
  try { return await task() } catch (err) {
    if (err instanceof TransferError) throw err
    if (err.code === 'ENOSPC') throw Error('磁盘剩余空间不足，请清理后重试。')
    if (['EPERM', 'EACCES', 'EROFS'].includes(err.code)) throw Error('无法读写所选文件，请检查文件权限或换一个位置。')
    if (err.code === 'ENOENT') throw Error('找不到文件或文件夹，请重新选择。')
    throw Error(writing ? '角色包未能完整写入，请检查模型和保存位置后重试。' : BROKEN)
  }
}
function createTransfer({library, store, packs}) {
  // Only a native file chooser or a verified drop supplies paths in main.
  // A renderer can redeem a preview once, never hand us arbitrary filenames.
  let pending
  async function preview(filename) {
    pending = undefined
    return withBundle(filename, (bundle, info) => {
      const {roles, models, current, hash} = bundle
      const names = copyNames(roles, store)
      const token = randomUUID()
      pending = {filename, token, hash, names, stamp: stamp(info)}
      return {
        token, current, bytes: info.size, models: models.length, freeRoles: freeRoles(store),
        modelInfo: models.map(({id, name, version, unassigned}) => ({id, name, version, unassigned})),
        roles: roles.map((role, i) => ({
          name: role.name, as: names[i], pack: role.pack || '', looks: role.looks.length - 1, active: role.looks[role.active].name,
          notes: role.notes.length, memories: role.notes.map(n => n.text), prompt: role.prompt, modelIds: [...modelIds([role])]
        }))
      }
    })
  }
  async function importZip(token, options) {
    check(pending && pending.token === token, '预览已失效，请重新选择角色包。')
    const ticket = pending
    pending = undefined
    return withBundle(ticket.filename, bundle => install(library, store, packs, bundle, options, ticket), ticket)
  }
  return {
    exportZip: (filename, options = {}) => run(() => writeBundle(library, store.state, packs, filename, options), true),
    preview: filename => run(() => preview(filename)),
    importZip: (token, options = {}) => run(() => importZip(token, options))
  }
}

// Renaming a role package must not turn it into an ordinary ZIP import.
// Inspect only the directory. The full preview validates the package separately.
async function isRolePackage(filename) {
  if (!/\.zip$/i.test(filename)) return false
  if (/\.suzu\.zip$/i.test(filename)) return true
  let zip
  try {
    const info = await fs.lstat(filename)
    if (!info.isFile() || info.size > MAX_BYTES) return false
    zip = await yauzl.openPromise(filename, {autoClose: false, strictFileNames: true})
    if (zip.entryCount > MAX_ENTRIES) return false
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName === INDEX) return true
    }
  } catch { /* Let the normal model importer report invalid ZIPs. */ }
  finally { zip?.close() }
  return false
}

module.exports = {createTransfer, isRolePackage}
