import type { Cubism2InternalModel, Cubism4InternalModel } from '@jannchie/pixi-live2d-display'
import type { Control, Emotion, Gesture, Appearance, Rig } from '../stage'
import { list, record, resource, type Format, type Loaded, type Warning } from './assets'
import { meshPartId } from './dyeMeshes'

export const clamp = (v: number, lo: number, hi: number, fallback = 0) =>
  Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback
type Link = Omit<Control, 'value'> & { parentId?: string; rendered?: number; read(): number; write(value: number): void }
type Links = { params: Map<string, Link>; parts: Map<string, Link> }
const keyOf = (s: string) => s.toLowerCase().replace(/[\s_-]/g, '').replace(/^param/, '')
const set = (link: Link, value: number) => link.write(clamp(value, link.min, link.max, link.default))

function modernLinks(loaded: Loaded): Links {
  const model = (loaded.model as Cubism4InternalModel).coreModel
  const params = new Map<string, Link>(), parts = new Map<string, Link>()
  const ids: string[] = model.getModel().parameters.ids
  for (let i = 0; i < model.getParameterCount(); i++) {
    const id = ids[i]
    params.set(id, {
      id, name: loaded.names.get(id), min: model.getParameterMinimumValue(i), max: model.getParameterMaximumValue(i),
      default: model.getParameterDefaultValue(i), read: () => model.getParameterValueByIndex(i),
      write: v => model.setParameterValueByIndex(i, v),
    })
  }
  const tree = model.getModel().parts
  for (let i = 0; i < model.getPartCount(); i++) {
    const id = model.getPartId(i)
    parts.set(id, {
      parentId: tree.ids[tree.parentIndices?.[i]],
      id, name: loaded.names.get(id), min: 0, max: 1, default: model.getPartOpacityByIndex(i),
      read: () => model.getPartOpacityByIndex(i), write: v => model.setPartOpacityByIndex(i, v),
    })
  }
  // Models exported without part groups can still expose independent drawables.
  // Scale their rendered opacity without changing the Core's animation buffers.
  const drawables = model.getModel().drawables
  const factors = new Map<number, number>()
  for (let i = 0; i < drawables.count; i++) {
    const parent = drawables.parentPartIndices?.[i]
    if (parent >= 0 && parent < tree.count) continue
    const name = drawables.ids[i], id = meshPartId(name)
    factors.set(i, 1)
    parts.set(id, { id, name, min: 0, max: 1, default: 1,
      read: () => factors.get(i)!, write: v => { factors.set(i,v) } })
  }
  if (factors.size) {
    const authoredOpacity = model.getDrawableOpacity.bind(model)
    model.getDrawableOpacity = i => authoredOpacity(i) * (factors.get(i) ?? 1)
  }
  return { params, parts }
}

// The 2.1 Web SDK lacks a stable ID-list property. Use the exposed ID collections and
// part accessors, falling back to manifest declarations when an SDK omits the collections.
type LegacyModel = {
  getModelContext(): {
    getParamMin?(index: number): number
    getParamMax?(index: number): number
  }
  getParamIndex(id: string): number
  getParamFloat(id: string): number
  setParamFloat(id: string, value: number): void
  getPartsOpacity(id: string): number
  setPartsOpacity(id: string, value: number): void
}
function legacyLinks(loaded: Loaded): Links {
  const model = loaded.model.coreModel as LegacyModel
  const manifest = record(loaded.model.settings.json)
  const paramIds = new Set<string>(), partIds = new Set<string>()
  const context = model.getModelContext()
  for (const value of Object.values(context)) {
    if (!Array.isArray(value)) continue
    // The same parameter table may include user-defined names without PARAM_.
    const parameterTable = value.some(item => /^PARAM_/i.test(typeof item === 'string' ? item : item?.id))
    for (const item of value) {
      const part = item?.getPartsID?.()
      const partId = typeof part === 'string' ? part : part?.id
      if (typeof partId === 'string') partIds.add(partId)
      const id = typeof item === 'string' ? item : record(item).id
      if (typeof id !== 'string') continue
      if (parameterTable && id) paramIds.add(id)
      else if (/^PARTS?_/i.test(id)) partIds.add(id)
    }
  }
  for (const { id } of list(manifest.init_params)) if (typeof id === 'string') paramIds.add(id)
  for (const { id } of list(manifest.init_opacities)) if (typeof id === 'string') partIds.add(id)
  if (!paramIds.size) {
    for (const key of ['ANGLE_X', 'ANGLE_Y', 'ANGLE_Z', 'BODY_ANGLE_X', 'EYE_BALL_X', 'EYE_BALL_Y',
      'EYE_L_OPEN', 'EYE_R_OPEN', 'EYE_L_SMILE', 'EYE_R_SMILE', 'MOUTH_OPEN_Y', 'MOUTH_FORM', 'CHEEK']) {
      paramIds.add('PARAM_' + key)
    }
  }
  const params = new Map<string, Link>(), parts = new Map<string, Link>()
  for (const id of paramIds) {
    const read = () => model.getParamFloat(id), rest = read()
    if (!Number.isFinite(rest)) continue
    const high = /^PARAM_ANGLE_/i.test(id) ? 30 : /^PARAM_BODY_ANGLE_/i.test(id) ? 10 : 1
    const low = /_OPEN|_SMILE|_CHEEK|_BREATH/i.test(id) ? 0 : -high
    const index = model.getParamIndex(id)
    const min = context.getParamMin?.(index), max = context.getParamMax?.(index)
    params.set(id, { id, min: Number.isFinite(min) ? min! : Math.min(low, rest),
      max: Number.isFinite(max) ? max! : Math.max(high, rest), default: rest, read,
      write: v => model.setParamFloat(id, v) })
  }
  for (const id of partIds) {
    const read = () => model.getPartsOpacity(id), rest = read()
    if (!Number.isFinite(rest)) continue
    parts.set(id, { id, min: 0, max: 1, default: rest, read, write: v => model.setPartsOpacity(id, v) })
  }
  return { params, parts }
}

type Blend = (weight: number) => void
type Expression = { inTime: number; outTime: number; changes: Blend[] }
function readExpression(data: unknown, params: Map<string, Link>): Expression {
  const json = record(data)
  const changes: Blend[] = []
  const modern = Array.isArray(json.Parameters)
  if (!modern && !Array.isArray(json.params)) throw new Error('表情格式无效。')
  for (const p of list(modern ? json.Parameters : json.params)) {
    const id = p.Id ?? p.id
    const link = typeof id === 'string' && params.get(id)
    const value = Number(p.Value ?? p.val)
    if (!link || !Number.isFinite(value)) continue
    const mode = String(p.Blend ?? p.calc ?? 'add').toLowerCase()
    const base = modern ? 0 : Number(p.def) || 0
    if (mode === 'overwrite' || mode === 'set') {
      changes.push(w => set(link, link.read() * (1 - w) + value * w))
    } else if (mode === 'multiply' || mode === 'mult') {
      changes.push(w => set(link, link.read() * (1 + (value / (base || 1) - 1) * w)))
    } else {
      changes.push(w => set(link, link.read() + (value - base) * w))
    }
  }
  const fade = (name: string, oldName: string) => clamp(modern ? Number(json[name]) * 1000 : Number(json[oldName]), 1, 4000, 210)
  return { changes, inTime: fade('FadeInTime', 'fade_in'), outTime: fade('FadeOutTime', 'fade_out') }
}

/** Expressions fade independently of the motion queue, so a clothing expression survives gestures. */
function expressionTrack(loaded: Loaded, params: Map<string, Link>, warn: Warning, immediate?: () => void) {
  const files = new Map<string, Promise<Expression>>()
  const active = new Map<Expression, number>()
  let desired = '', selected: Expression | undefined
  function select(file = '') {
    if (desired === file) return
    desired = file
    if (!file) {
      selected = undefined
      if (immediate) active.clear()
      return
    }
    let task = files.get(file)
    if (!task) {
      task = (async () => {
        const url = loaded.model.settings.resolveURL(file)
        return readExpression(await (await resource(url)).json(), params)
      })()
      files.set(file, task)
    }
    void task.then(exp => {
      if (desired !== file || loaded.model.destroyed) return
      selected = exp
      if (immediate) {
        active.clear()
        active.set(exp, 1)
        immediate()
      } else if (!active.has(exp)) active.set(exp, 0)
    }, () => {
      files.delete(file)
      if (desired !== file || loaded.model.destroyed) return
      selected = undefined
      if (immediate) { active.clear(); immediate() }
      warn('表情文件加载失败，请检查模型包。')
    })
  }
  function update(dt: number) {
    for (const [exp, progress] of active) {
      const p = clamp(progress + (exp === selected ? dt / exp.inTime : -dt / exp.outTime), 0, 1)
      if (!p) { active.delete(exp); continue }
      active.set(exp, p)
      const weight = 0.5 - Math.cos(Math.PI * p) / 2
      for (const change of exp.changes) change(weight)
    }
  }
  return { select, update }
}

function overrides(links: Map<string, Link>, values: Record<string, number>) {
  const map = new Map<Link, number>()
  for (const [id, value] of Object.entries(values)) {
    const link = links.get(id)
    if (link && Number.isFinite(value)) map.set(link, clamp(value, link.min, link.max))
  }
  return map
}
const controls = (links: Map<string, Link>, values: Map<Link, number>): Control[] =>
  [...links.values()].map(link => ({
    id: link.id, name: link.name, min: link.min, max: link.max, default: link.default,
    value: values.get(link) ?? link.rendered ?? link.read(),
  }))

export function createDriver(loaded: Loaded, version: Format, warn: Warning) {
  const { model, entries } = loaded
  const links = version === 3 ? modernLinks(loaded) : legacyLinks(loaded)
  // A wardrobe selection is persistent. Apply its complete pose even on
  // paused previews, including when the expression finished loading later.
  let invalidate: (() => void) | undefined
  const outfit = expressionTrack(loaded, links.params, warn, () => invalidate?.())
  const expression = expressionTrack(loaded, links.params, warn)
  let motionMap: Appearance['motionMap'], expressionMap: Appearance['expressionMap']
  let forcedParams = new Map<Link, number>(), forcedParts = new Map<Link, number>()
  const previousParts = new Map<Link, number>()
  const byName = new Map([...links.params.values()].map(link => [keyOf(link.id), link]))
  const groupLinks = (name: string, ...defaults: string[]) => {
    const authored = list(record(model.settings.json).Groups).find(group => group.Name === name)
    const ids = Array.isArray(authored?.Ids) && authored.Ids.length ? authored.Ids : defaults
    const valid = ids.map(id => byName.get(keyOf(String(id)))).filter((link): link is Link => !!link)
    return [...new Set(valid)]
  }
  const eyes = groupLinks('EyeBlink', 'eyelopen', 'eyeropen')
  const lips = groupLinks('LipSync', 'mouthopeny')
  let audioLevel:number|null=null, driven=false

  let delta = 16, time = 0, blinkAt = 1800 + Math.random() * 3500
  let start = -5000, length = 0, gesture: Gesture = 'idle', emotion: Emotion = 'neutral'
  let x = 0, y = 0, eyeX = 0, eyeY = 0, headX = 0, headY = 0, bodyX = 0
  let outfitExpression = '', reactiveExpression = ''
  const smooth = (from: number, to: number, ms: number) => from + (to - from) * (1 - Math.exp(-delta / ms))
  function shift(name: string, value: number) {
    const link = byName.get(name)
    if (link) set(link, link.read() + value * (link.max - link.min) * 0.5)
  }

  // This hook runs after the authored animation and before the framework applies hair and cloth physics.
  const internal = model as Cubism4InternalModel | Cubism2InternalModel
  internal.updateFocus = () => {
    eyeX = smooth(eyeX, x, 58)
    eyeY = smooth(eyeY, y, 68)
    headX = smooth(headX, x, 180)
    headY = smooth(headY, y, 215)
    bodyX = smooth(bodyX, x, 440)
    shift('eyeballx', eyeX * 0.80)
    shift('eyebally', eyeY * 0.72)
    shift('anglex', headX * 0.62)
    shift('angley', headY * 0.50)
    shift('anglez', headX * headY * -0.22)
    shift('bodyanglex', bodyX * 0.43)
  }
  model.setBreathIntensity(0.42)
  model.setEyeBlinkEnabled(false)
  model.on('beforeMotionUpdate', () => {
    // Core restores parameters automatically, but part opacity persists across frames.
    for (const [part, value] of previousParts) part.write(value)
    previousParts.clear()
  })
  model.on('beforeModelUpdate', () => {
    const age = time - start
    const active = length > 0 && age < length
    if (!active && reactiveExpression) {
      reactiveExpression = ''
      expression.select()
    }
    outfit.update(delta)
    expression.update(delta)
    const blink = time - blinkAt
    let close = blink < 0 ? 0 : clamp(Math.min(blink / 68, (220 - blink) / 124), 0, 1)
    // At 10 fps the peak can fall between two frames. Keep one closed frame.
    if (blink >= 68 && blink - delta < 68) close = 1
    if (blink >= 220) blinkAt = time + 2600 + Math.random() * 4500
    if (active) {
      const t = age / length
      const w = Math.sin(Math.min(1, age / 135, (length - age) / 310) * Math.PI * 0.5)
      if (gesture === 'talk' && !driven) {
        const open = w * (0.22 + 0.14 * Math.sin(age / 42) + 0.07 * Math.sin(age / 27))
        for (const lip of lips) set(lip, lip.read() + open * (lip.max - lip.read()))
      }
      if (gesture === 'nod' || gesture === 'pat') shift('angley', -0.22 * w * Math.sin(Math.min(1, age / 540) * Math.PI))
      if (gesture === 'pat') close = Math.max(close, 0.78 * w)
      if (gesture === 'wave' || gesture === 'change') shift('anglez', 0.18 * w * Math.sin(4 * t * Math.PI))
      if (gesture === 'drag') shift('anglez', 0.23 * w)
      if (gesture === 'drop') shift('bodyangley', -0.24 * w * Math.sin(age / 90) * Math.exp(-age / 420))
      if (emotion === 'sleepy' || gesture === 'sleep') {
        close = Math.max(close, w)
        shift('angley', -0.30 * w)
      } else if (reactiveExpression) {
        // Preserve the authored facial pose. Procedural emotions are a fallback.
      } else if (emotion === 'happy') {
        shift('mouthform', w * 0.72)
        shift('eyelsmile', w * 1.45)
        shift('eyersmile', w * 1.45)
      } else if (emotion === 'curious') {
        shift('anglez', w * 0.30)
        shift('browly', w * 0.42)
      } else if (emotion === 'surprised') {
        shift('mouthopeny', w * 0.62)
        shift('browly', w * 0.6)
        shift('browry', w * 0.6)
      } else if (emotion === 'annoyed' || emotion === 'concerned') {
        const sign = emotion === 'annoyed' ? -1 : 1
        shift('browlangle', w * sign * 0.45)
        shift('browrangle', w * sign * 0.45)
        shift('mouthform', w * -0.5)
      } else if (emotion === 'shy') {
        shift('cheek', w * 1.4)
        shift('eyeballx', w * -0.38)
        shift('angley', w * -0.15)
      }
    }
    if (close > 0) for (const eye of eyes) set(eye, eye.read() * (1 - close))
    if (audioLevel!==null) for (const lip of lips) set(lip, Math.max(0,lip.min) + audioLevel * lip.max * .92)
    for (const [link, value] of forcedParams) link.write(value)
    for (const [link, value] of forcedParts) {
      previousParts.set(link, link.read())
      link.write(value)
    }
    // The framework restores its motion baseline immediately after model.update().
    // Preserve the actual rendered values for inspect(), including gaze and lips.
    for (const link of links.params.values()) link.rendered = link.read()
  })
  return {
    onInvalidate(callback: () => void) { invalidate = callback },
    update(dt: number) {
      delta = dt
      time += dt
      model.update(dt, time)
    },
    inspect(): Rig {
      return {
        params: controls(links.params, forcedParams),
        parts: controls(links.parts, forcedParts).map(part => {
          const link = links.parts.get(part.id)!
          return { ...part, parentId: link.parentId, baseOpacity: previousParts.get(link) ?? link.read() }
        }),
        expressions: [...entries.expressions.keys()], motions: [...entries.motions.keys()],
      }
    },
    apply(look: Appearance) {
      forcedParams = overrides(links.params, look.params)
      forcedParts = overrides(links.parts, look.parts)
      motionMap = look.motionMap
      expressionMap = look.expressionMap
      loaded.setIdle(motionMap)
      outfitExpression = entries.expressions.get(look.expression)?.file ?? ''
      outfit.select(outfitExpression)
      if (length > 0 && time - start < length) {
        reactiveExpression = entries.expressionFor(emotion, expressionMap)?.file ?? ''
      }
      expression.select(reactiveExpression === outfitExpression ? '' : reactiveExpression)
    },
    gaze(h: number, v: number) {
      x = clamp(h, -1, 1)
      y = -clamp(v, -1, 1)
    },
    mouth(level:number|null) {
      audioLevel = level
      if (level!==null) driven=true
    },
    react(mood: Emotion, action: Gesture, duration = 1800) {
      driven=audioLevel!==null
      start = time
      length = clamp(duration, 0, 3600000, 1800)
      gesture = action
      emotion = mood
      reactiveExpression = entries.expressionFor(mood, expressionMap)?.file ?? ''
      expression.select(reactiveExpression === outfitExpression ? '' : reactiveExpression)
      if (action !== 'idle' || motionMap?.idle) loaded.play(entries.motionFor(action, motionMap))
    },
  }
}
