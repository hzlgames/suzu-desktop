'use strict'

// The visible folder is a mix of user originals and portable copies of the
// verified library. Ownership is recorded privately, never inferred from a
// filename, the contents of a dropped package or a marker supplied by a user.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')

const ID = /^[a-f0-9]{64}$/
const modelFile = /(?:^|\.)model3?\.json$|\.moc3?$/i
const supported = /\.(?:json|moc3?|png|mtn|zip)$/i
const hidden = name => name.startsWith('.') || /^(?:node_modules|__MACOSX)$/i.test(name)
const shellMetadata = name => /^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(name)
const validPart = name => typeof name === 'string' && !!name && !hidden(name) &&
  !/[\\/:\x00-\x1f]/.test(name) && !/[. ]$/.test(name)
const validFolder = (value, depth) => typeof value === 'string' &&
  value.split('/').length === depth && value.split('/').every(validPart)
const fold = name => name.normalize('NFC').toLowerCase()
const identity = stat => [stat.dev, stat.ino, stat.birthtimeMs].join(':')
const fingerprint = stat => [identity(stat), stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
const sort = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const label = (name, fallback) => {
  let value = String(name || '').normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, '_')
    .replace(/^[.\s]+/, '').slice(0, 44).replace(/[\ud800-\udbff]$/, '').replace(/[.\s]+$/, '')
  if (hidden(value) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(value)) {
    value = '_' + value
  }
  return value || fallback
}
const descendants = (base, child) => {
  const rel = path.relative(base, child)
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

async function statOf(file) {
  try { return await fsp.lstat(file) } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  }
}

async function directory(root, relative, depth) {
  if (!validFolder(relative, depth)) return null
  let dir = root, stat
  for (const part of relative.split('/')) {
    dir = path.join(dir, part)
    stat = await statOf(dir)
    if (!stat?.isDirectory()) return null
  }
  return {dir, token: identity(stat), stat}
}

// Check just the directory, manifest and assets directory on routine scans.
// Before retiring an old copy, check every file and reject any unexpected
// entry, link or changed file. Never recursively delete a visible directory.
async function inspect(root, item, {strict = false, refresh = false, written} = {}) {
  const folder = await directory(root, item.dir, 2)
  if (!folder || (item.token && folder.token !== item.token)) return null
  if (item.original) return folder
  const manifest = path.basename(folder.dir) + (item.version === 3 ? '.model3.json' : '.model.json')
  const config = path.join(folder.dir, manifest)
  const assets = path.join(folder.dir, 'assets')
  const [entry, dir] = await Promise.all([statOf(config), statOf(assets)])
  if (!entry?.isFile() || !dir?.isDirectory()) return null
  const mark = digest([folder.stat, entry, dir].map(fingerprint))
  if (!strict && !refresh && item.mark === mark) return folder
  // Finder and Explorer may add metadata just by opening a directory.
  // Ignore that for discovery, but never remove it when retiring a copy.
  const keep = name => strict || !shellMetadata(name)
  const top = (await fsp.readdir(folder.dir)).filter(keep)
  if (top.length !== 2 || !top.includes('assets') || !top.some(n => fold(n) === fold(manifest))) return null
  const names = (await fsp.readdir(assets)).filter(keep).sort()
  if (names.length < 2 || names.length > 2048 || !names.every(name => /^\d{4}\.(?:moc3?|png|mtn|[a-z0-9]+\.json)$/.test(name))) return null
  const files = [config, ...names.map(name => path.join(assets, name))]
  const stats = []
  for (let i = 0; i < files.length; i += 64) {
    stats.push(...await Promise.all(files.slice(i, i + 64).map(statOf)))
  }
  if (stats.some(s => !s?.isFile())) return null
  if (written && stats.some((s, i) => written.get(files[i]) !== fingerprint(s))) return null
  const stamp = digest([folder.token, identity(dir), names, stats.map(fingerprint)])
  if (strict) return {...folder, mark, files, assets, stamp}
  if (stamp !== item.stamp) return null
  item.mark = mark
  return folder
}

async function retire(root, item) {
  if (item.original || !item.stamp) return
  const old = await inspect(root, item, {strict: true})
  if (!old || old.stamp !== item.stamp) return
  for (const file of old.files) await fsp.unlink(file)
  await fsp.rmdir(old.assets)
  await fsp.rmdir(old.dir)
}

async function makeDirectory(parent, base, reserved) {
  for (let i = 1; i <= 10000; i++) {
    const name = i === 1 ? base : base + ' (' + i + ')'
    if (reserved.has(fold(name))) continue
    reserved.add(fold(name))
    try {
      const dir = path.join(parent, name)
      await fsp.mkdir(dir, {mode: 0o700})
      return {name, dir, token: identity(await fsp.lstat(dir))}
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw Error('同名文件夹过多，请换一个名称')
}

async function publish(root, group, model, data, reserved) {
  const parent = await directory(root, group.dir, 1)
  if (!parent || parent.token !== group.token) throw Error('角色文件夹发生变化')
  const folder = await makeDirectory(parent.dir, model.name, reserved)
  const item = {group: group.id, id: model.id, name: model.name, dir: group.dir + '/' + folder.name,
    token: folder.token, version: data.model.version, entry: data.model.entry}
  const assets = path.join(folder.dir, 'assets')
  const written = new Map()
  let assetsToken
  try {
    await fsp.mkdir(assets, {mode: 0o700})
    assetsToken = identity(await fsp.lstat(assets))
    // Copy-on-write on supported volumes. Hard links would allow an editor
    // in the visible directory to corrupt the active private cache.
    for (const file of data.files) {
      const target = file === data.files.at(-1) ? path.join(folder.dir, folder.name + '.' + file.suffix)
        : path.join(assets, file.name)
      await fsp.copyFile(file.path, target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      const stat = await fsp.lstat(target)
      if (!stat.isFile() || stat.size !== file.bytes) throw Error('写入时模型文件发生变化')
      written.set(target, fingerprint(stat))
    }
    const saved = await inspect(root, item, {strict: true, written})
    if (!saved || saved.files.length !== data.files.length) throw Error('写入时模型文件夹发生变化')
    return {...item, mark: saved.mark, stamp: saved.stamp}
  } catch (error) {
    // A failed copy must not leave a bare MOC for the next auto-scan to
    // interpret as another outfit. Leave unrelated files in place.
    if ((await directory(root, item.dir, 2))?.token === folder.token) {
      const dir = await statOf(assets)
      if (dir?.isDirectory() && identity(dir) === assetsToken) {
        for (const [file, stamp] of written) {
          const stat = await statOf(file)
          if (stat?.isFile() && fingerprint(stat) === stamp) await fsp.unlink(file).catch(() => {})
        }
        await fsp.rmdir(assets).catch(() => {})
      }
      await fsp.rmdir(folder.dir).catch(() => {})
    }
    throw error
  }
}

// Scan user inputs by top-level folder. A change in one character's folder
// need not decode textures, parse JSON or open ZIPs for any other character.
async function inventory(root, skip) {
  const surface = (await fsp.readdir(root, {withFileTypes: true})).sort(sort)
  const loose = surface.some(d => d.isFile() && !hidden(d.name) && modelFile.test(d.name))
  const buckets = [], warnings = []
  let count = 0
  function rolePackage(item) {
    if (!item.isFile() || !/\.suzu\.zip$/i.test(item.name)) return false
    if (!warnings.length) warnings.push('角色包请通过「切换角色」中的「导入角色包」打开。')
    return true
  }
  async function collect(base, name, entries, exclude) {
    const files = []
    let candidate = false
    async function walk(dir, prefix, entries, depth) {
      if (depth > 24) throw Error('模型包的目录层级过深')
      for (const item of entries) {
        if (++count > 120000) throw Error('模型文件过多，请分批整理')
        if (hidden(item.name) || item.isSymbolicLink()) continue
        const relative = prefix + item.name.normalize('NFC')
        if (exclude.has(relative)) continue
        if (rolePackage(item)) { exclude.add(relative); continue }
        const file = path.join(dir, item.name)
        if (item.isDirectory()) {
          await walk(file, relative + '/', (await fsp.readdir(file, {withFileTypes: true})).sort(sort), depth + 1)
        } else if (item.isFile() && supported.test(item.name)) {
          if (modelFile.test(item.name) || (depth <= 1 && /\.zip$/i.test(item.name))) candidate = true
          const stat = await statOf(file)
          if (stat?.isFile()) files.push([relative, fingerprint(stat)])
        }
      }
    }
    await walk(base, '', entries, 0)
    if (candidate) buckets.push({name, base, exclude, stamp: digest(files)})
  }
  if (loose) {
    await collect(root, '', surface, new Set(skip))
  } else {
    for (const entry of surface) {
      if (hidden(entry.name) || entry.isSymbolicLink() || rolePackage(entry)) continue
      const name = entry.name.normalize('NFC')
      const base = path.join(root, entry.name)
      if (entry.isDirectory()) {
        const exclude = new Set(skip.filter(p => p.startsWith(name + '/')).map(p => p.slice(name.length + 1)))
        await collect(base, name, (await fsp.readdir(base, {withFileTypes: true})).sort(sort), exclude)
      } else if (entry.isFile() && /\.zip$/i.test(name)) {
        const stat = await statOf(base)
        if (stat?.isFile()) buckets.push({name, base, zip: true, stamp: digest(fingerprint(stat))})
      }
    }
  }
  return {buckets, warnings}
}

function sourceInfo(state) {
  const hints = new Map(), originals = new Map()
  const counts = new Map()
  const groups = new Map(state.groups.map(g => [fold(g.dir), g]))
  for (const {rows} of state.sources) for (const row of rows) {
    counts.set(row.dir, (counts.get(row.dir) || 0) + 1)
  }
  for (const {rows} of state.sources) for (const row of rows) {
    let parts = row.dir.split('/').filter(Boolean)
    const single = counts.get(row.dir) === 1
    if (!single && row.zip && row.inside?.length) {
      const nested = row.inside.split('/')
      parts = parts.length > 1 ? [parts[0], ...nested] : nested.length > 1 ? nested : [...parts, ...nested]
    }
    if (parts.length > 1 && /^(?:model3?|runtime|live2d|assets?)$/i.test(parts.at(-1))) parts.pop()
    const role = parts.length && groups.get(fold(parts[0]))
    const group = role ? role.title || role.name : parts.length > 1 || !single ? parts[0] || '' : ''
    const name = (single || row.inside) && (parts.length > 1 || !group) ? parts.at(-1) : ''
    if (!hints.has(row.id)) hints.set(row.id, {group, name: name || row.title, ...(role && {groupId: role.id})})
    if (single && parts.length === 2 && !row.zip && row.standalone) originals.set(parts.join('/'), row.id)
  }
  return {hints, originals}
}

function validIndex(data, scope) {
  return data?.version === 1 && data.scope === scope &&
    Array.isArray(data.groups) && data.groups.every(g => validPart(g?.dir) && typeof g.token === 'string') &&
    Array.isArray(data.models) && data.models.every(m => ID.test(m?.id) && validFolder(m.dir, 2) &&
      typeof m.token === 'string' && (m.original === true || (ID.test(m.mark) && ID.test(m.stamp)))) &&
    Array.isArray(data.sources) && data.sources.every(s => Array.isArray(s?.warnings) && Array.isArray(s.rows) &&
      s.rows.every(row => ID.test(row?.id) && typeof row.dir === 'string' && typeof row.entry === 'string' &&
        typeof row.title === 'string' && typeof row.inside === 'string'))
}

function createFolders({root, library}) {
  root = path.resolve(root)
  const index = path.join(library.root, '.folders.json')
  let state, saved
  let queue = Promise.resolve()

  async function prepare() {
    for (const dir of [root, library.root]) {
      await fsp.mkdir(dir, {recursive: true, mode: 0o700})
      if (!(await fsp.lstat(dir)).isDirectory()) throw Error('模型文件夹不能使用链接或特殊文件')
    }
    const [visible, cache] = await Promise.all([root, library.root].map(p => fsp.realpath(p)))
    if (descendants(visible, cache) || descendants(cache, visible)) throw Error('模型文件夹和内部缓存不能互相嵌套')
    const scope = identity(await fsp.lstat(root))
    if (state?.scope === scope) return
    let restored
    const stat = await statOf(index)
    if (stat) {
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw Error('模型目录索引异常')
      const json = await fsp.readFile(index, 'utf8')
      try {
        const data = JSON.parse(json)
        if (validIndex(data, scope)) restored = data
      } catch { /* Lost ownership is safer than treating user folders as copies. */ }
    }
    state = restored || {version: 1, scope, groups: [], models: [], sources: []}
    saved = JSON.stringify(state)
  }

  async function save() {
    const json = JSON.stringify(state)
    if (saved === json) return
    if (Buffer.byteLength(json) > 16 * 1024 * 1024) throw Error('模型目录索引过大')
    const temp = index + '.' + randomUUID()
    try {
      await fsp.writeFile(temp, json, {flag: 'wx', mode: 0o600})
      await fsp.rename(temp, index)
      saved = json
    } finally { await fsp.rm(temp, {force: true}) }
  }

  function schedule(task) {
    const run = queue.then(prepare).then(task)
    queue = run.catch(() => {})
    return run
  }

  async function cached(item) {
    return !!library.resolve(item.id, item.entry) || !!await library.exportFiles(item.id)
  }

  function scan({touched = []} = {}) {
    // In-place writes to an atlas don't necessarily change its directory
    // timestamp. Check the affected outfits on watch events, all on demand.
    const names = typeof touched === 'string' ? [touched] : touched
    const affected = names === null ? null : new Set(Array.from(names, name =>
      fold(String(name).split(/[\\/]/).filter(s => s && s !== '.').slice(0, 2).join('/'))))
    return schedule(() => discover(affected))
  }

  async function discover(affected) {
    const skip = []
    let changed = false
    for (const item of state.models) {
      const key = fold(item.dir)
      const refresh = affected === null || affected.has(key) || affected.has(key.split('/')[0])
      if (!await inspect(root, item, {refresh})) {
        // From now on treat this path as a user input even if its old
        // manifest and directory timestamps still match the generated copy.
        item.original = true
        changed = true
      } else if (!item.original && await cached(item)) skip.push(item.dir.normalize('NFC'))
    }
    const {buckets, warnings} = await inventory(root, skip)
    const models = new Map(), sources = []
    const previous = new Map(state.sources.map(s => [s.name, s]))
    for (const bucket of buckets) {
      const {name, base, exclude, stamp} = bucket
      const old = previous.get(name)
      if (old?.stamp === stamp && (await Promise.all(old.rows.map(cached))).every(Boolean)) {
        sources.push(old)
        warnings.push(...old.warnings)
        continue
      }
      changed = true
      const rows = []
      try {
        const result = await library.importPath(base, {exclude, onModel(model, {entry, archive, standalone}) {
          const prefix = bucket.zip ? '' : name
          const dir = archive ? path.posix.join(prefix, archive.replace(/\.zip$/i, ''))
            : path.posix.dirname(path.posix.join(prefix, entry))
          const title = path.posix.basename(entry).replace(/\.model3?\.json$/i, '')
          const inside = archive && path.posix.dirname(entry)
          rows.push({id: model.id, entry: model.entry, dir: dir === '.' ? '' : dir, inside: inside === '.' ? '' : inside,
            title: /^model3?\.json$/i.test(title) ? model.name : title, zip: !!archive, standalone})
        }})
        for (const model of result.models) models.set(model.id, model)
        warnings.push(...result.warnings)
        sources.push({name, stamp, rows, warnings: result.warnings})
      } catch (error) { warnings.push(name + ' · ' + error.message) }
    }
    if (state.sources.length !== sources.length) changed = true
    state.sources = sources
    await save()
    return {models: [...models.values()], warnings: warnings.slice(0, 32), hints: sourceInfo(state).hints, changed}
  }

  async function sync(groups) {
    const paths = new Map(), warnings = [], next = [], roles = []
    const {originals} = sourceInfo(state)
    const oldGroups = new Map(state.groups.map(g => [g.id, g]))
    const oldModels = new Map(state.models.map(m => [m.group + '/' + m.id, m]))
    const reserved = new Set((await fsp.readdir(root)).map(fold))
    const claimed = new Set()
    const desired = new Map(groups.map(({id, name, models}) => [id, {id, name: label(name, '角色'), title: name, models}]))
    // Reserve retained directories before resolving duplicate display names.
    for (const group of desired.values()) {
      const old = oldGroups.get(group.id)
      if (old?.name === group.name && (await directory(root, old.dir, 1))?.token === old.token) {
        group.folder = old
        claimed.add(fold(old.dir))
      }
    }
    for (const group of desired.values()) {
      try {
        let role = group.folder
        if (!role) {
          const existing = !claimed.has(fold(group.name)) && await directory(root, group.name, 1)
          // A single model dropped at the root is never a destination for copies.
          if (existing && !(await fsp.readdir(existing.dir)).some(n => modelFile.test(n))) {
            role = {id: group.id, name: group.name, dir: group.name, token: existing.token, owned: false}
          } else {
            const made = await makeDirectory(root, group.name, reserved)
            role = {id: group.id, name: group.name, dir: made.name, token: made.token, owned: true}
          }
          claimed.add(fold(role.dir))
        }
        role.title = group.title
        roles.push(role)
        const used = new Set((await fsp.readdir(path.join(root, role.dir))).map(fold))
        const seen = new Set()
        for (const model of group.models) {
          if (!ID.test(model.id) || seen.has(model.id)) continue
          seen.add(model.id)
          const name = label(model.name, '模型')
          const old = oldModels.get(group.id + '/' + model.id)
          const exact = role.dir + '/' + name
          let item
          try {
            if (old?.name === name && old.dir.split('/')[0] === role.dir &&
                (!old.original || originals.get(old.dir) === model.id) && await inspect(root, old)) {
              item = old
            } else if (originals.get(exact) === model.id) {
              const original = await directory(root, exact, 2)
              if (original) item = {group: group.id, id: model.id, name, dir: exact, token: original.token, original: true}
            }
            if (!item) {
              const data = await library.exportFiles(model.id)
              if (!data) throw Error('未找到完整的模型缓存')
              item = await publish(root, role, {id: model.id, name}, data, used)
            }
          } catch (error) {
            warnings.push(name + ' · ' + error.message)
            if (old && await inspect(root, old)) item = old
          }
          if (item) {
            next.push(item)
            if (!paths.has(item.id)) paths.set(item.id, path.join(root, item.dir))
          }
        }
      } catch (error) { warnings.push(group.name + ' · ' + error.message) }
    }
    const kept = new Set(next.map(m => m.dir))
    for (const old of state.models) {
      if (kept.has(old.dir)) continue
      // Never remove the only remaining copy if a role is missing, an
      // export failed, or a cache is temporarily unavailable.
      if (!paths.has(old.id)) {
        if (!old.original && await inspect(root, old)) next.push(old)
        continue
      }
      try { await retire(root, old) } catch (error) { warnings.push(old.name + ' · ' + error.message) }
    }
    for (const old of state.groups) {
      if (!old.owned || roles.some(g => g.token === old.token)) continue
      const folder = await directory(root, old.dir, 1)
      if (folder && folder.token === old.token) {
        await fsp.rmdir(folder.dir).catch(error => {
          if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(error.code)) warnings.push(old.name + ' · ' + error.message)
        })
      }
    }
    state.groups = roles
    state.models = next
    await save()
    return {paths, warnings: warnings.slice(0, 32)}
  }

  async function locate(id, groupId) {
    for (const item of state.models) {
      if (item.id !== id || (groupId && item.group !== groupId)) continue
      const folder = await inspect(root, item)
      if (folder) return folder.dir
    }
    return null
  }

  return {scan, sync: groups => schedule(() => sync(groups)),
    locate: (id, groupId) => schedule(() => locate(id, groupId))}
}

module.exports = {createFolders}
