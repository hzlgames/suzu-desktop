import type { Cubism4InternalModel } from '@jannchie/pixi-live2d-display'
import type { Appearance, Stage } from '../stage'
import { resource, type Loaded } from './assets'
import { clamp } from './driver'
import { dyeMeshes, pickParts } from './dyeMeshes'
import { prepareDyes, type Atlas } from './dye'

type Bounds = { left: number; top: number; width: number; height: number }
type Camera = { x: number; y: number; scale: number }

const alphaCutoff = 18
const legacyContexts = new Set<number>()

// Many models omit HitAreas, including full-body rigs holding instruments next to
// their heads. Find the face mesh once, then track its animated bounds on each hit.
// The SDK supplies vertices in the same model-local coordinates for both generations.
function landmark(raw?: string) {
  if (!raw) return
  const name = raw.toLowerCase().replace(/[\s_-]/g, '').replace(/^parts?\d*/, '').replace(/\d+$/, '')
  if (/^(?:face(?:base|skin|outline)?|輪郭|顔|脸|臉|面部)$/.test(name)) return 'face'
  if (/^(?:eyel|leye|lefteye|eyeleft|左目|左眼|左白目|左瞳)$/.test(name)) return 'left'
  if (/^(?:eyer|reye|righteye|eyeright|右目|右眼|右白目|右瞳)$/.test(name)) return 'right'
}

function findHead(loaded: Loaded) {
  const { model, legacyGL, names } = loaded
  const chosen = { face: -1, left: -1, right: -1 }
  const area = { face: 0, left: 0, right: 0 }
  function consider(index: number, region: keyof typeof chosen) {
    if (index < 0) return
    const box = model.getDrawableBounds(index)
    const size = box.width * box.height
    if (size > area[region] && box.width > box.height * 0.38 && box.width < box.height * (region === 'face' ? 1.9 : 3)) {
      chosen[region] = index
      area[region] = size
    }
  }
  if (legacyGL) {
    // Cubism 2 exposes drawables on each part instead of a parent index per mesh.
    const core = model.coreModel as { getModelContext(): object }
    for (const collection of Object.values(core.getModelContext())) {
      if (!Array.isArray(collection)) continue
      for (const part of collection) {
        const id = part?.getPartsID?.()
        const region = landmark(typeof id === 'string' ? id : id?.id)
        if (!region) continue
        const drawables = part.getDrawData?.()
        if (!Array.isArray(drawables)) continue
        for (const mesh of drawables) {
          const item = mesh?.getDrawDataID?.()
          if (item?.id) consider(model.getDrawableIndex(item.id), region)
        }
      }
    }
  } else {
    const { parts, drawables } = (model as Cubism4InternalModel).coreModel.getModel()
    for (let i = 0; i < drawables.count; i++) {
      const id = parts.ids[drawables.parentPartIndices?.[i]]
      const region = landmark(id) ?? landmark(names.get(id)) ?? landmark(drawables.ids[i])
      if (region) consider(i, region)
    }
  }
  return chosen
}

/** Measure actual ink, ignoring transparent atlas margins and invisible hit-area polygons. */
export function inkBounds(rgba: Uint8Array, width: number, height: number): Bounds | undefined {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    let i = ((height - y - 1) * width) * 4 + 3
    for (let x = 0; x < width; x++, i += 4) {
      if (rgba[i] < alphaCutoff) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = y
    }
  }
  if (bottom < 0) return
  return { left, top, width: right - left + 1, height: bottom - top + 1 }
}

export function fit(bounds: Bounds, width: number, height: number, zoom: number, dx: number, dy: number): Camera {
  const scale = 0.94 * Math.min(width / bounds.width, height / bounds.height) * clamp(zoom, 0.5, 3, 1)
  return {
    x: width * (0.5 + clamp(dx, -1, 1)) - (bounds.left + bounds.width / 2) * scale,
    y: height * (0.5 + clamp(dy, -1, 1)) - (bounds.top + bounds.height / 2) * scale,
    scale,
  }
}

async function texture(gl: WebGLRenderingContext, url: string, flip: boolean) {
  const blob = await (await resource(url)).blob()
  const image = await createImageBitmap(blob, {
    imageOrientation: flip ? 'flipY' : 'from-image',
    premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none',
  }).catch(cause => { throw new Error('PNG 贴图无法解码，请检查模型文件。', { cause }) })
  try {
    if (Math.max(image.width, image.height) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) {
      throw new Error('贴图超过此设备支持的最大尺寸。')
    }
    const tex = gl.createTexture()
    if (!tex) throw new Error('显存不足，无法载入模型贴图。')
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    const powerOfTwo = (n: number) => (n & (n - 1)) === 0
    const mipmap = powerOfTwo(image.width) && powerOfTwo(image.height)
    if (mipmap) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(tex)
      throw new Error('WebGL 上传贴图失败，请检查显存和模型尺寸。')
    }
    return { tex, width: image.width, height: image.height, mipmap }
  } finally {
    image.close()
  }
}

/**
 * Draw with the framework's native WebGL backend. This avoids shared Pixi texture eviction when
 * a preview and the desktop pet use the same pack, and preserves alpha for pointer hit tests.
 */
export function createSurface(host: HTMLElement, loaded: Loaded) {
  const { model, shader, legacyGL } = loaded
  const canvas = document.createElement('canvas')
  canvas.className = 'live2d-surface'
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block', pointerEvents: 'none' })
  const options: WebGLContextAttributes = {
    alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true,
    depth: false, stencil: false, antialias: false, powerPreference: 'low-power',
  }
  const context = (!legacyGL && canvas.getContext('webgl2', options)) || canvas.getContext('webgl', options)
  if (!context) throw new Error('此窗口无法使用 WebGL，请检查硬件加速或显卡驱动。')
  const gl: WebGLRenderingContext = context
  if (shader) {
    // The 1.4 adapter clears packed clipping masks with RGB=1, A=0. All four
    // channels store *inverted* coverage, so masks assigned to A otherwise
    // cover an entire mesh (notably the white highlights over both pupils).
    // Adjust only the SDK's mask clear on this dedicated context. A normal
    // transparent canvas clear (0,0,0,0) remains unchanged.
    const clear = gl.clearColor.bind(gl)
    gl.clearColor = (r, g, b, a) => clear(r, g, b, r === 1 && g === 1 && b === 1 ? 1 : a)
  }
  let slot = 0
  if (legacyGL) {
    while (legacyContexts.has(slot)) slot++
    legacyContexts.add(slot)
  }
  // Each window can contain multiple surfaces. This SDK keeps a single shader cache for the
  // whole JS realm. Retain the program handles per WebGL context and swap them before each draw.
  let programs: unknown[] = []
  function activate() {
    if (shader && shader._shaderSets !== programs) {
      shader.setGl(gl)
      shader._shaderSets = programs
    }
  }
  const textures: Atlas[] = []
  let meshes: ReturnType<typeof dyeMeshes> = []
  let dyes: ReturnType<typeof prepareDyes> | null | undefined
  let current: Appearance | undefined
  // Undyed thumbnails and normal playback do not need atlas readback.
  function dyeLayer(detailed = false) {
    if (dyes === null || (dyes && (!detailed || dyes.detailed))) return dyes
    // Upgrade from the compact quick mask using the original pixels.
    const previous = dyes
    try {
      previous?.apply({})
      dyes = prepareDyes(gl, textures, meshes, model.textureFlipY, detailed)
    } catch {
      // An unsupported mask must not prevent the unmodified model from drawing.
      dyes = previous || null
    }
    if (previous) dyes?.apply(current?.dyes || {}, current?.partDyes)
    return dyes
  }
  const projection = model.localTransform.clone()
  const pixel = new Uint8Array(4)
  let camera: Camera, bounds: Bounds, head: ReturnType<typeof findHead>
  let eyeCenter: { x: number; y: number } | null | undefined
  let width = 0, height = 0, ratio = 0, zoom = 1, dx = 0, dy = 0
  let lastHit: ReturnType<Stage['hit']> = null, hitX = -1, hitY = -1, hitAt = -Infinity

  function draw(view: Camera, w: number, h: number) {
    eyeCenter = undefined
    activate()
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    model.viewport[2] = canvas.width
    model.viewport[3] = canvas.height
    model.boundFramebuffer = null
    const { x, y, scale } = view
    model.updateTransform(projection.set(2 * scale / w, 0, 0, -2 * scale / h, 2 * x / w - 1, 1 - 2 * y / h))
    model.draw(gl)
  }

  function measure() {
    const w = model.originalWidth, h = model.originalHeight
    if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw new Error('模型画布尺寸无效。')
    const size = 384
    canvas.width = canvas.height = size
    const rgba = new Uint8Array(size * size * 4)
    // A second pass covers models authored partly outside the canvas.
    for (const fraction of [0.85, 0.36]) {
      const scale = fraction * size / Math.max(w, h)
      const x = (size - w * scale) / 2, y = (size - h * scale) / 2
      draw({ x, y, scale }, size, size)
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      const ink = inkBounds(rgba, size, size)
      if (!ink) continue
      if (fraction > 0.5 && (ink.left < 1 || ink.top < 1 ||
          ink.left + ink.width >= size || ink.top + ink.height >= size)) continue
      return { left: (ink.left - x) / scale, top: (ink.top - y) / scale, width: ink.width / scale, height: ink.height / scale }
    }
    throw new Error('模型首帧没有可见像素，请检查贴图、初始部件与 SDK 版本。')
  }

  function resize() {
    width = Math.max(1, host.clientWidth)
    height = Math.max(1, host.clientHeight)
    ratio = window.devicePixelRatio || 1
    const factor = Math.min(ratio, 2.5, 3072 / Math.max(width, height))
    const w = Math.max(1, Math.round(width * factor)), h = Math.max(1, Math.round(height * factor))
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    camera = fit(bounds, width, height, zoom, dx, dy)
    hitAt = -Infinity
  }

  return {
    canvas,
    async init(firstFrame: () => void) {
      // The desktop uses actual visible bounds, with original aspect and no viewer-specific layout offsets.
      model.localTransform.identity()
      legacyGL?.setGL(gl, slot)
      model.updateWebGLContext(gl, slot)
      if (shader) programs = shader._shaderSets
      // Decode sequentially to bound peak memory for packs with several large atlases.
      for (const file of model.settings.textures) {
        const atlas = await texture(gl, model.settings.resolveURL(file), model.textureFlipY)
        model.bindTexture(textures.length, atlas.tex)
        textures.push(atlas)
      }
      // Cubism 2.1 initializes its shader programs during the first model update.
      firstFrame()
      bounds = measure()
      head = findHead(loaded)
      // Classify in the same pose on desktop, in the editor and in thumbnails.
      try { meshes = dyeMeshes(loaded, bounds) } catch { dyes = null }
      resize()
      draw(camera, width, height)
    },
    dyePalette() {
      return { ...dyeLayer()?.palette }
    },
    partPalette() {
      return { ...dyeLayer(true)?.partPalette }
    },
    pickParts(x: number, y: number) {
      const layer = dyeLayer(true)
      if (!layer || !this.hit(x,y)) return []
      return pickParts(loaded, meshes, (x-camera.x)/camera.scale, (y-camera.y)/camera.scale, layer.alpha)
    },
    apply(look: Appearance) {
      const detailed = !!look.partDyes && !!Object.keys(look.partDyes).length
      if (dyes || detailed || (look.dyes && Object.keys(look.dyes).length)) dyeLayer(detailed)?.apply(look.dyes || {}, look.partDyes)
      current = look
      zoom = look.zoom
      dx = look.x
      dy = look.y
      resize()
    },
    resize,
    draw() {
      if (ratio !== window.devicePixelRatio) resize()
      draw(camera, width, height)
    },
    face() {
      if (eyeCenter !== undefined) return eyeCenter
      let x: number, y: number
      if (head.left >= 0 && head.right >= 0) {
        const l = model.getDrawableBounds(head.left), r = model.getDrawableBounds(head.right)
        x = (l.x + r.x) / 2 + (l.width + r.width) / 4
        y = (l.y + r.y) / 2 + (l.height + r.height) / 4
      } else if (head.face >= 0) {
        const box = model.getDrawableBounds(head.face)
        x = box.x + box.width / 2
        y = box.y + box.height * 0.62
      } else return eyeCenter = null
      if (!Number.isFinite(x + y)) return eyeCenter = null
      return eyeCenter = { x: camera.x + camera.scale * x, y: camera.y + camera.scale * y }
    },
    hit(x: number, y: number): ReturnType<Stage['hit']> {
      if (!Number.isFinite(x + y) || x < 0 || y < 0 || x >= width || y >= height || gl.isContextLost()) return null
      const px = Math.floor(x * canvas.width / width), py = canvas.height - 1 - Math.floor(y * canvas.height / height)
      const now = performance.now()
      if (px === hitX && py === hitY && now - hitAt < 60) return lastHit
      hitX = px
      hitY = py
      hitAt = now
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      if (pixel[3] < alphaCutoff) return lastHit = null
      const localX = (x - camera.x) / camera.scale, localY = (y - camera.y) / camera.scale
      const areas = model.hitTest(localX, localY)
      if (areas.some(a => /head|face|hair|耳|头|頭|顔|臉|脸|髪/i.test(a + ' ' + model.hitAreas[a]?.id))) return lastHit = 'head'
      if (areas.some(a => /body|torso|胸|体|腰|手|脚|足/i.test(a))) return lastHit = 'body'
      if (head.face >= 0) {
        const box = model.getDrawableBounds(head.face)
        // Extend over the hair and ears, but stop at the moving jaw. Transparent
        // pixels have already been excluded by the framebuffer alpha test above.
        const inWidth = Math.abs(localX - box.x - box.width * 0.5) < box.width * 0.97
        const inHeight = localY > box.y - box.height && localY <= box.y + box.height * 1.015
        return lastHit = inWidth && inHeight ? 'head' : 'body'
      }
      const headFraction = clamp(0.36 * bounds.width / bounds.height + 0.10, 0.225, 0.51)
      return lastHit = localY < bounds.top + bounds.height * headFraction ? 'head' : 'body'
    },
    destroy() {
      canvas.remove()
      if (shader && shader._shaderSets === programs) shader._shaderSets = []
      dyes = null
      meshes = []
      for (const { tex } of textures) gl.deleteTexture(tex)
      textures.length = 0
      if (legacyGL) {
        legacyContexts.delete(slot)
        legacyGL.setGL(null, slot)
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
