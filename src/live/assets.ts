import type { InternalModel, Live2DRuntime, MotionPriority } from '@jannchie/pixi-live2d-display'
import type { Appearance, Gesture, Emotion } from '../stage'

export type Format = 2 | 3
export type Warning = (message: string) => void
type JSONMap = Record<string, unknown>
export const record = (x: unknown): JSONMap =>
  x && typeof x === 'object' && !Array.isArray(x) ? x as JSONMap : {}
export const list = (x: unknown): JSONMap[] => Array.isArray(x) ? x.map(record) : []
const label = (x: unknown) => typeof x === 'string' ? x.trim() : ''
const normalize = (s: string) => s.toLowerCase().replace(/[\s._-]/g, '')
const idleRE = /^(?:idle|wait|standby|normalidle|待机|待機|通常)\d*$/
const gestureNames: Partial<Record<Gesture, RegExp>> = {
  tap: /^(?:tap|tapbody|touchbody|bodytap|touch|点击|点按|タッチ)\d*$/,
  pat: /^(?:taphead|touchhead|headpat|headtap|pat|摸头|なでる)\d*$/,
  nod: /^(?:nod|agree|点头|頷く)\d*$/,
  sleep: /^(?:sleep|drowsy|nap|睡觉|眠る)\d*$/,
  wake: /^(?:wake|wakeup|起床|目覚め)\d*$/,
  wave: /^(?:wave|hello|greet|greeting|招手|挥手|挨拶)\d*$/,
  talk: /^(?:talk|speak|说话|話す)\d*$/,
  drag: /^(?:drag|pickup|grab|拖动|拖拽)\d*$/,
  drop: /^(?:drop|land|release|放下)\d*$/,
  change: /^(?:change|changeoutfit|dressup|换装|着替え)\d*$/,
}
const emotionNames: Partial<Record<Emotion, RegExp>> = {
  happy: /^(?:happy|smile|joy|grin|开心|微笑|笑顔|笑)\d*$/,
  shy: /^(?:shy|blush|脸红|害羞|照れ|赤面)\d*$/,
  concerned: /^(?:worried|concerned|worry|困惑|担心|困り)\d*$/,
  surprised: /^(?:surprise|surprised|shock|惊讶|びっくり|驚き)\d*$/,
  annoyed: /^(?:angry|annoyed|生气|怒り|ぷんぷん)\d*$/,
  curious: /^(?:curious|question|好奇|疑問)\d*$/,
  sleepy: /^(?:sleep|sleepy|困倦|眠い|眠り)\d*$/,
}

type Entry = { name: string; file: string; index: number }
type Motion = Entry & { group: string }

function uniqueLabel<T>(items: Map<string, T>, base: string) {
  let id = base
  for (let i = 2; items.has(id); i++) id = base + ' (' + i + ')'
  return id
}

/** Keep user-facing names separate from runtime group and index. No guesses about numeric IDs. */
export function catalog(manifest: JSONMap, version: Format) {
  const modern = version === 3
  const refs = modern ? record(manifest.FileReferences) : manifest
  const groups = record(modern ? refs.Motions : refs.motions)
  const motions = new Map<string, Motion>()
  const expressions = new Map<string, Entry>()
  const entry = (raw: JSONMap, index: number) => {
    const file = label(raw.File ?? raw.file)
    const base = file.split('/').pop()?.replace(/\.(motion3\.json|exp3\.json|exp\.json|mtn|json)$/i, '')
    const name = label(raw.Name ?? raw.name) || base || String(index + 1)
    return { name, file, index }
  }
  for (const [group, defs] of Object.entries(groups)) {
    if (group in Object.prototype || !Array.isArray(defs)) throw new Error('模型动作分组格式无效。')
    list(defs).forEach((item, i) => {
      const e = entry(item, i)
      const text = group && group !== e.name ? group + ' · ' + e.name : e.name
      motions.set(uniqueLabel(motions, text), { ...e, group })
    })
  }
  list(modern ? refs.Expressions : refs.expressions).forEach((item, i) => {
    const e = entry(item, i)
    expressions.set(uniqueLabel(expressions, e.name), e)
  })
  const idle = Object.keys(groups).find(group => idleRE.test(normalize(group)))
  const centered = (entry: Motion) => /(?:^|[_ .-])(?:C|center|front|正面)$/i.test(entry.name)
  const centerIdle = [...motions.values()].find(m => m.group === idle && centered(m))
  return {
    motions, expressions, idle, centerIdle,
    display: label(refs.DisplayInfo),
    motionFor(action: Gesture, map?: Appearance['motionMap']) {
      const chosen = motions.get(map?.[action] ?? '')
      if (chosen) return chosen
      if (action === 'idle') return centerIdle
      const matches = gestureNames[action]
      if (!matches) return
      const choices = [...motions.values()].filter(m =>
        matches.test(normalize(m.group)) || matches.test(normalize(m.name)))
      const front = choices.filter(centered)
      const pool = front.length ? front : choices
      if (pool.length) return pool[Math.floor(Math.random() * pool.length)]
    },
    expressionFor(emotion: Emotion, map?: Appearance['expressionMap']) {
      const chosen = expressions.get(map?.[emotion] ?? '')
      if (chosen) return chosen
      const matches = emotionNames[emotion]
      return matches && [...expressions.values()]
        .filter(e => matches.test(normalize(e.name))).sort((a, b) => a.name.localeCompare(b.name))[0]
    },
  }
}

/** Independent defence for lazy motion loads. Only allow files inside this imported pack. */
export function localAsset(base: string, path: string) {
  const folder = new URL('.', base).href
  const url = new URL(path, base)
  if (!path || /[\\\u0000-\u001f]|%(?:2f|5c|00)/i.test(path) || url.hash || url.search ||
      !url.href.startsWith(folder) || url.href === folder) {
    throw new Error('模型资源路径超出了导入目录。')
  }
  return url.href
}

export async function resource(url: string) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error('模型文件读取失败（' + response.status + '）' + new URL(url).pathname.split('/').pop())
  return response
}

// Core is proprietary. Only a separately installed trusted SDK can supply these two scripts.
// In particular, no script path is ever derived from the model or a downloaded manifest.
type Globals = {
  Live2DCubismCore?: {
    Version?: { csmGetVersion(): number; csmGetLatestMocVersion(): number }
    Moc?: { prototype?: { hasMocConsistency?: unknown } }
    Model?: unknown
  }
  Live2D?: { setGL(gl: WebGLRenderingContext | null, id: number): void }
  Live2DModelWebGL?: unknown
  Live2DMotion?: unknown
  MotionQueueManager?: unknown
  PhysicsHair?: unknown
}
const scope = globalThis as typeof globalThis & Globals
const pending = new Map<Format, Promise<void>>()

function ensureCore(version: Format) {
  const inFlight = pending.get(version)
  if (inFlight) return inFlight
  const modern = version === 3
  const file = modern ? 'live2dcubismcore.min.js' : 'live2d.min.js'
  const title = modern ? 'Cubism SDK for Web 5' : 'Cubism 2.1 Web SDK'
  const request = (async () => {
    if (!(modern ? scope.Live2DCubismCore : scope.Live2D)) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script')
        const timeout = window.setTimeout(() => done(false), 12000)
        const done = (ok: boolean) => {
          clearTimeout(timeout)
          script.remove()
          if (ok) resolve()
          else reject(new Error('无法载入 ' + title + '。请安装可信来源的 ' + file + ' 后重试。'))
        }
        script.src = new URL('/runtime/' + file, location.href).href
        script.onload = () => done(true)
        script.onerror = () => done(false)
        document.head.append(script)
      })
    }
    if (modern) {
      const core = scope.Live2DCubismCore
      if (core?.Model && typeof core.Version?.csmGetVersion === 'function' &&
          typeof core.Version.csmGetLatestMocVersion === 'function' &&
          typeof core.Moc?.prototype?.hasMocConsistency === 'function') {
        // The WebAssembly module can finish booting after the script's load event.
        for (let n = 0; n < 120; n++) {
          try { if (core.Version.csmGetVersion() > 0) return } catch { /* still initializing */ }
          await new Promise(resolve => setTimeout(resolve, 25))
        }
      }
    } else if (scope.Live2D && scope.Live2DModelWebGL && scope.Live2DMotion && scope.MotionQueueManager && scope.PhysicsHair) return
    throw new Error(title + ' 版本过旧、文件不完整或初始化失败。请检查 ' + file + ' 并重启应用。')
  })()
  pending.set(version, request)
  void request.catch(() => pending.delete(version))
  return request
}

export type SharedShader = { setGl(gl: WebGLRenderingContext): void; _shaderSets: unknown[] }

async function framework(version: Format) {
  await ensureCore(version)
  try {
    if (version === 2) {
      const lib = await import('@jannchie/pixi-live2d-display/cubism2')
      return { lib, shader: undefined }
    }
    const lib = await import('@jannchie/pixi-live2d-display/cubism4')
    // v1.4 exposes its shared shader in the JS build but omits it from the declaration bundle.
    const factory = lib as unknown as { CubismShader_WebGL: { getInstance(): SharedShader } }
    return { lib, shader: factory.CubismShader_WebGL.getInstance() }
  } catch (cause) {
    throw new Error('Live2D 渲染模块初始化失败，请检查运行库版本与安装文件。', { cause })
  }
}

// The framework preallocates from the declared counts and advances time/segments
// in loops. Check the untrusted metadata before it reaches those operations.
function validateMotion(value: unknown) {
  const { Meta, Curves, UserData } = record(value)
  const meta = record(Meta)
  const invalid = () => new Error('动作文件的时长、曲线或片段数无效。')
  if (typeof meta.Duration !== 'number' || !Number.isFinite(meta.Duration) || meta.Duration < 0.001 ||
      !Array.isArray(Curves) || Curves.length > 8192 || meta.CurveCount !== Curves.length ||
      (meta.UserDataCount ?? 0) !== (Array.isArray(UserData) ? UserData.length : 0)) throw invalid()
  let segments = 0
  for (const curve of Curves) {
    const data = curve?.Segments
    if (!Array.isArray(data) || data.length < 5 || !data.every(Number.isFinite) ||
        typeof curve.Id !== 'string') throw invalid()
    for (let i = 2; i < data.length;) {
      const kind = data[i]
      if (kind !== 0 && kind !== 1 && kind !== 2 && kind !== 3) throw invalid()
      i += kind === 1 ? 7 : 3
      if (i > data.length || ++segments > 250000) throw invalid()
    }
  }
  if (segments !== meta.TotalSegmentCount) throw invalid()
}

function validatePhysics(data: JSONMap) {
  const meta = record(data.Meta)
  const fps = meta.Fps ?? 0
  const settings = data.PhysicsSettings
  const invalid = () => new Error('物理配置的帧率、输入或输出无效。')
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps < 0 || fps > 240 ||
      !Array.isArray(settings) || settings.length > 2048 || settings.length !== meta.PhysicsSettingCount) throw invalid()
  for (const item of settings) {
    if (!Array.isArray(item?.Vertices) || !item.Vertices.length ||
        !Array.isArray(item.Input) || !Array.isArray(item.Output)) throw invalid()
    for (const port of [...item.Input, ...item.Output]) {
      if (!['X', 'Y', 'Angle'].includes(port?.Type) || !Number.isFinite(port.Weight)) throw invalid()
    }
    for (const port of item.Output) {
      if (!Number.isInteger(port.VertexIndex) || port.VertexIndex < 1 || port.VertexIndex >= item.Vertices.length) throw invalid()
    }
  }
}

async function extras(model: InternalModel, runtime: Live2DRuntime, version: Format, display: string, warn: Warning) {
  const optional = async (file: string | undefined, what: string, apply: (data: JSONMap) => void) => {
    if (!file) return
    try {
      const value = await (await resource(model.settings.resolveURL(file))).json()
      apply(record(value))
    } catch {
      warn(what + '读取失败，已忽略该项。')
    }
  }
  const names = new Map<string, string>()
  await Promise.all([
    optional(model.settings.pose, '姿势', data => { model.pose = runtime.createPose(model.coreModel, data) }),
    optional(model.settings.physics, '物理配置', data => {
      if (version === 3) validatePhysics(data)
      model.physics = runtime.createPhysics(model.coreModel, data)
    }),
    optional(display, '参数名称', data => {
      for (const item of [...list(data.Parameters), ...list(data.Parts)]) {
        if (label(item.Id) && label(item.Name)) names.set(label(item.Id), label(item.Name))
      }
    }),
  ])
  return names
}

class UnsupportedFeature extends Error {}

export async function loadRig(url: string, version: Format, warn: Warning) {
  const source = new URL(url, location.href)
  if (source.protocol !== location.protocol || source.host !== location.host || source.username ||
      source.password || !source.pathname.startsWith('/models/')) throw new Error('仅支持已导入的本地模型。')
  const [{ lib, shader }, data] = await Promise.all([
    framework(version), resource(source.href).then(res => res.json()),
  ])
  lib.config.sound = false
  const manifest: JSONMap = { ...record(data), url: source.href }
  // The legacy file format calls this field "val"; the Web adapter expects "value".
  if (version === 2) for (const field of ['init_params', 'init_opacities']) {
    manifest[field] = list(manifest[field]).map(item => ({ id: item.id, value: item.val ?? item.value }))
  }
  const runtime = lib.Live2DFactory.findRuntime(manifest)
  if (!runtime) throw new Error('缺少模型或贴图引用，请确认所选文件是完整的 Live2D 模型。')
  const entries = catalog(manifest, version)
  const settings = runtime.createModelSettings(manifest)
  settings.resolveURL = path => localAsset(source.href, path)
  const [bytes] = await Promise.all([
    resource(settings.resolveURL(settings.moc)).then(res => res.arrayBuffer()), runtime.ready(),
  ])
  if (!runtime.isValidMoc(bytes)) throw new Error('模型文件头无效，请检查模型版本和文件完整性。')
  if (version === 3 && new Uint8Array(bytes)[4] > (scope.Live2DCubismCore?.Version?.csmGetLatestMocVersion() ?? 255)) {
    throw new Error('该模型需要更高版本的 Live2D Core，请更新 Cubism SDK for Web。')
  }
  let model: InternalModel
  try {
    const core = runtime.createCoreModel(bytes, { checkMocConsistency: version === 3 })
    try {
      if (version === 3) {
        const data = core.getModel()
        // Core 6 moved render order off drawables when adding offscreen passes.
        // Use the live accessor because Core can reattach its arrays on heap growth.
        if (data.offscreens?.count) throw new UnsupportedFeature('该模型含有暂未支持的离屏混合图层。')
        if (!data.drawables.renderOrders && data.getRenderOrders) {
          core.getDrawableRenderOrders = () => data.getRenderOrders()
        }
      }
      model = runtime.createInternalModel(core, settings, {
        idleMotionGroup: entries.idle, motionPreload: lib.MotionPreloadStrategy.NONE,
      })
    } catch (err) {
      core.release?.()
      core.__moc?.release?.()
      throw err
    }
  } catch (cause) {
    if (cause instanceof UnsupportedFeature) throw cause
    throw new Error('模型未通过 Core 校验或使用了不兼容的特性，请核对模型文件及运行库版本。', { cause })
  }
  const names = await extras(model, runtime, version, entries.display, warn)
  const manager = model.motionManager
  if (version === 3) {
    const makeMotion = manager.createMotion.bind(manager)
    manager.createMotion = (data, group, definition) => {
      validateMotion(data)
      return makeMotion(data, group, definition)
    }
  }
  let idle = entries.centerIdle
  const randomMotion = manager.startRandomMotion.bind(manager)
  // L/C/R alternates expect actors standing at either edge of a scene.
  // The center take leaves the cursor free to steer yaw.
  manager.startRandomMotion = (group, priority) => {
    if (idle && group === manager.groups.idle && priority === lib.MotionPriority.IDLE) {
      if (manager.motionGroups[idle.group]?.[idle.index] === null) return Promise.resolve(false)
      return manager.startMotion(idle.group, idle.index, priority)
    }
    return randomMotion(group, priority)
  }
  function setIdle(map: Appearance['motionMap']) {
    const next = entries.motionFor('idle', map)
    if (next === idle) return
    idle = next
    if (manager.state.currentPriority <= lib.MotionPriority.IDLE) manager.stopAllMotions()
  }
  manager.on('motionLoadError', (group: string, index: number) => {
    if (!model.destroyed) warn('动作加载失败 ' + group + ' #' + (index + 1))
  })
  function play(entry?: Motion) {
    if (!entry || model.destroyed) return
    const priority: MotionPriority = lib.MotionPriority.FORCE
    void manager.startMotion(entry.group, entry.index, priority).catch(() => {
      if (!model.destroyed) warn('播放动作失败 ' + entry.name)
    })
  }
  return { model, names, entries, play, setIdle, shader, legacyGL: version === 2 ? scope.Live2D : undefined }
}

export type Loaded = Awaited<ReturnType<typeof loadRig>>
