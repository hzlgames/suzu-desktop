import type { DyeRegion, Dyes } from '../stage'
import type { DyeMesh } from './dyeMeshes'

export type Atlas = { tex: WebGLTexture; width: number; height: number; mipmap: boolean }

// Cloth uses a circular hue histogram. Near-neutral fabric is grouped by lightness
// instead, so a black jacket and a white blouse remain independently dyeable.
const hues = 24, dark = hues, grey = dark + 1, light = grey + 1
const head = light + 1, socks = head + 1, shoes = socks + 1
const trimOffset = shoes + 1, untouched = 255
const regions: DyeRegion[] = ['main', 'secondary', 'accent', 'head', 'socks', 'shoes']
const luma = (r: number, g: number, b: number) => (r * 54 + g * 183 + b * 19) / 256
function bin(r: number, g: number, b: number, a: number) {
  const hi = Math.max(r, g, b), delta = hi - Math.min(r, g, b)
  if (delta < Math.max(a * .03, hi * .12)) {
    const y = luma(r, g, b) / a
    return y < .34 ? dark : y < .85 ? grey : light
  }
  const hue = hi === r ? (g - b) / delta : hi === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
  return Math.round((hue + 6) * hues / 6) % hues
}
function distance(a: number, b: number) {
  if (a === b) return 0
  const d = Math.abs(a - b)
  if (a < hues && b < hues) return Math.min(d, hues - d)
  if (a >= hues && b >= hues) return 3 * d
  return 8
}

function clothGroups(hist: Float64Array, trim: Float64Array) {
  const centers: number[] = []
  const total = hist.reduce((a, b) => a + b, 0)
  for (let n = 0; n < 3; n++) {
    let best = -1, max = total * .0005
    for (let i = 0; i < hist.length; i++) {
      if (!hist[i] || centers.includes(i)) continue
      let weight = hist[i]
      if (i < hues) {
        weight += .7 * (hist[(i + 1) % hues] + hist[(i + hues - 1) % hues])
        weight *= 1.6
      } else if (i === grey) weight *= .45
      if (centers.some(c => distance(i, c) <= 2)) weight = hist[i] * .03
      if (weight > max) { best = i; max = weight }
    }
    if (best < 0) break
    centers.push(best)
  }
  const groups = new Uint8Array(trimOffset + head)
  for (let i = 0; i < hist.length; i++) {
    for (let j = 1; j < centers.length; j++) {
      if (distance(i, centers[j]) < distance(i, centers[groups[i]])) groups[i] = j
    }
  }
  groups.set([3, 4, 5], head)
  groups.set(groups.subarray(0, head), trimOffset)
  // If there are only two fabric colors, allow matching sleeves or edging
  // to be dyed separately without inventing a color region on a blank mesh.
  let next = centers.length
  for (let c = 0; c < centers.length && next < 3; c++) {
    let body = 0, trimArea = 0
    for (let i = 0; i < head; i++) if (groups[i] === c) {
      body += hist[i] - trim[i]
      trimArea += trim[i]
    }
    if (Math.min(body, trimArea) < 255 * 8) continue
    for (let i = 0; i < head; i++) if (groups[i] === c) groups[trimOffset + i] = next
    next++
  }
  return groups
}

// Scan the actual UV triangles, not their bounding boxes. Separate sprites are
// packed very closely on the same texture. WebGL storage is flipped for Cubism 2.
function spans(mesh: DyeMesh, width: number, height: number, flip: boolean) {
  const { indices, uv } = mesh
  const rows: number[] = []
  const x = (i: number) => uv[2 * i] * width
  const y = (i: number) => (flip ? uv[2 * i + 1] : 1 - uv[2 * i + 1]) * height
  for (let i = 0; i + 2 < indices.length; i += 3) {
    let a = indices[i], b = indices[i + 1], c = indices[i + 2]
    if (y(a) > y(b)) [a, b] = [b, a]
    if (y(b) > y(c)) [b, c] = [c, b]
    if (y(a) > y(b)) [a, b] = [b, a]
    const left = x(a), top = y(a), end = Math.min(height, Math.ceil(y(c) - .5))
    const slope = (x(c) - left) / (y(c) - top)
    for (let row = Math.max(0, Math.ceil(top - .5)); row < end; row++) {
      const middle = row + .5, u = middle < y(b) ? a : c
      const p = left + (middle - top) * slope
      const q = x(u) + (middle - y(u)) * (x(b) - x(u)) / (y(b) - y(u))
      const start = Math.max(0, Math.ceil(Math.min(p, q) - .5))
      const stop = Math.min(width, Math.ceil(Math.max(p, q) - .5))
      if (stop > start) rows.push(row * width + start, row * width + stop)
    }
  }
  return rows
}

function skin(r: number, g: number, b: number, a: number) {
  return r > .78 * a && r - g >= (r > .96 * a ? .024 : .08) * a && r - b >= .045 * a &&
    g > r * .60 && g - b < .065 * a && b - g < .07 * a
}

function mark(mesh: DyeMesh, atlas: Atlas, flip: boolean, rgba: Uint8Array, mask: Uint8Array,
  owners: Uint16Array | undefined, owner: number) {
  const rows = spans(mesh, atlas.width, atlas.height, flip)
  const kind = mesh.material
  // A new model can expose completely unfamiliar IDs. Leave their quick
  // colors alone, but let the user explicitly select the original part.
  if (kind === 'other') {
    if (owners && owner) for (let i = 0; i < rows.length; i += 2) {
      for (let p = rows[i]; p < rows[i + 1]; p++) {
        if (rgba[p * 4 + 3] && !owners[p]) owners[p] = owner
      }
    }
    return
  }
  const histogram = new Uint32Array(light + 1)
  let count = 0, body = 0, white = 0, dominant = 0
  for (let i = 0; i < rows.length; i += 2) {
    for (let p = rows[i]; p < rows[i + 1]; p += 3) {
      const j = p * 4, r = rgba[j], g = rgba[j + 1], b = rgba[j + 2], a = rgba[j + 3]
      if (a < 90) continue
      count++
      if (skin(r, g, b, a) || (kind === 'head' && r > .73*a && r-g > .03*a && Math.abs(b-g) < .04*a)) body++
      if (Math.min(r,g,b) > .88 * a && Math.max(r,g,b) - Math.min(r,g,b) < .035 * a) white++
      const key = bin(r, g, b, a)
      if (++histogram[key] > histogram[dominant]) dominant = key
    }
  }
  if (!count) return
  // Some rigs even file bare legs under "skirt" and the chest under "top".
  const mixed = kind !== 'shoes' && kind !== 'socks'
  const shortSock = kind === 'leg' && body > count * .65 && white > count * .04
  const croppedSock = (kind === 'lower' || kind === 'leg') && body > count * .2 && histogram[dark] > count * .12
  if (mixed && body > count * .65 && !shortSock && !croppedSock) return
  const fixed = kind === 'head' ? head : kind === 'leg' || kind === 'socks' || croppedSock ? socks :
    kind === 'foot' || kind === 'shoes' ? shoes : -1
  // Keep fine shading, antialiasing and outlines with their fabric. Split a
  // multicolored mesh only where it carries a substantial second color.
  for (let i = 0; i < rows.length; i += 2) {
    for (let p = rows[i]; p < rows[i + 1]; p++) {
      const j = p * 4, r = rgba[j], g = rgba[j + 1], b = rgba[j + 2], a = rgba[j + 3]
      if (!a || (mixed && body > count * .12 && skin(r, g, b, a))) continue
      if (shortSock && (Math.min(r,g,b) < .48 * a || r - b > .02 * a)) continue
      // An accessory can reuse the same UVs in another part (e.g. a held hat).
      if (mask[p] === head || (fixed < 0 && mask[p] >= head && mask[p] <= shoes)) continue
      if (owners) owners[p] = owner
      if (fixed >= 0) mask[p] = fixed
      else {
        const key = bin(r, g, b, a)
        const fabric = histogram[key] < count * .08 || distance(key, dominant) <= 2 ||
          (dominant >= hues && key >= hues && Math.abs(key - dominant) === 1) ||
          (dominant < hues && key >= hues && histogram[key] < count * .28) ? dominant : key
        mask[p] = kind === 'trim' ? trimOffset + fabric : fabric
      }
    }
  }
}

type Tile = {
  x: number; y: number; w: number; h: number; mask: Uint8Array; source: Uint8Array; bits: number
  owners?: Uint16Array; parts: number[]
}
function tiles(gl: WebGLRenderingContext, atlas: Atlas, meshes: DyeMesh[], flip: boolean,
  hist: Float64Array, trim: Float64Array, ids?: Map<string, number>) {
  const { width, height, tex } = atlas
  const pixels = new Uint8Array(width * height * 4)
  const frame = gl.createFramebuffer()
  if (!frame) throw Error('无法读取模型颜色')
  const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING)
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('贴图无法读取')
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous)
    gl.deleteFramebuffer(frame)
  }
  const mask = new Uint8Array(width * height).fill(untouched)
  const owners = ids && new Uint16Array(width * height)
  for (const m of meshes) mark(m, atlas, flip, pixels, mask, owners, ids?.get(m.partIds[0]) || 0)
  // Only retain and re-upload tiles containing dyeable pixels.
  const result: Tile[] = []
  for (let y = 0; y < height; y += size) for (let x = 0; x < width; x += size) {
    const w = Math.min(size, width - x), h = Math.min(size, height - y)
    let used = false
    const parts = new Set<number>()
    for (let row = y; row < y + h; row++) {
      const end = row * width + x + w
      for (let p = end - w; p < end; p++) {
        if (owners?.[p]) parts.add(owners[p])
        if (mask[p] === untouched) continue
        used = true
        const key = mask[p], alpha = pixels[p * 4 + 3]
        if (key < head) hist[key] += alpha
        else if (key >= trimOffset) {
          hist[key - trimOffset] += alpha
          trim[key - trimOffset] += alpha
        }
      }
    }
    if (!used && !parts.size) continue
    const source = new Uint8Array(w * h * 4), local = new Uint8Array(w * h)
    const localOwners = parts.size ? new Uint16Array(w * h) : undefined
    for (let row = 0; row < h; row++) {
      const p = (row + y) * width + x
      source.set(pixels.subarray(p * 4, (p + w) * 4), row * w * 4)
      local.set(mask.subarray(p, p + w), row * w)
      localOwners?.set(owners!.subarray(p, p + w), row * w)
    }
    result.push({ x, y, w, h, mask: local, source, bits: 0, owners: localOwners, parts: [...parts] })
  }
  return result
}

const size = 256
const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0').toUpperCase()
function shades(color: string, mid: number) {
  const ramp = new Uint8ClampedArray(256 * 3)
  for (let c = 0; c < 3; c++) {
    const value = parseInt(color.slice(1 + 2 * c, 3 + 2 * c), 16)
    for (let y = 0; y < 256; y++) {
      ramp[y * 3 + c] = y < mid ? value * y / mid :
        value + (255 - value) * (y - mid) / Math.max(55, 255 - mid)
    }
  }
  return ramp
}

function sum() { return { r: 0, g: 0, b: 0, a: 0 } }
function sample(s: ReturnType<typeof sum>, source: Uint8Array, j: number) {
  s.r += source[j]; s.g += source[j + 1]; s.b += source[j + 2]; s.a += source[j + 3]
}
function swatch({ r, g, b, a }: ReturnType<typeof sum>) {
  const scale = 255 / a
  return { color: '#' + hex(r * scale) + hex(g * scale) + hex(b * scale), mid: luma(r, g, b) * scale }
}

export function prepareDyes(gl: WebGLRenderingContext, atlases: Atlas[], meshes: DyeMesh[], flip: boolean, detailed = false) {
  const hist = new Float64Array(head), trim = new Float64Array(head)
  // Index zero means no owner. Keep this table independent of the six quick slots.
  const paths: string[][] = [[]]
  const ids = detailed ? new Map<string, number>() : undefined
  if (ids) for (const { partIds } of meshes) {
    if (!partIds.length || ids.has(partIds[0]) || paths.length > 65535) continue
    ids.set(partIds[0], paths.length)
    paths.push(partIds)
  }
  const sources = atlases.map((atlas, i) => {
    const parts = meshes.filter(m => m.texture === i && (detailed || m.material !== 'other'))
    return { atlas, tiles: parts.length ? tiles(gl, atlas, parts, flip, hist, trim, ids) : [] }
  })
  const groups = clothGroups(hist, trim)
  const sums = regions.map(sum), direct = paths.map(sum)
  for (const layer of sources) for (const tile of layer.tiles) {
    const { source, mask, owners } = tile
    for (let p = 0; p < mask.length; p++) {
      if (owners?.[p]) sample(direct[owners[p]], source, p * 4)
      if (mask[p] === untouched) continue
      const index = mask[p] = groups[mask[p]]
      tile.bits |= 1 << index
      sample(sums[index], source, p * 4)
    }
  }
  const palette: Dyes = {}
  const mids = sums.map((s, i) => {
    if (s.a < 255 * 8) return 0
    const { color, mid } = swatch(s)
    palette[regions[i]] = color
    return mid
  })
  // Parent controls also tint their descendants. Accumulate each direct part once.
  const totals = new Map<string, ReturnType<typeof sum>>()
  paths.forEach((path, i) => {
    const s = direct[i]
    if (!s.a) return
    for (const id of path) {
      const t = totals.get(id) || sum()
      t.r += s.r; t.g += s.g; t.b += s.b; t.a += s.a
      totals.set(id, t)
    }
  })
  const partPalette = Object.fromEntries(Array.from(totals, ([id, s]) => [id, swatch(s).color]))
  const buffer = new Uint8ClampedArray(size * size * 4)
  const bytes = new Uint8Array(buffer.buffer)
  let last: Dyes = {}, lastParts: Record<string,string> = {}
  let overrides: (Uint8ClampedArray | undefined)[] = []
  function apply(colors: Dyes, partColors: Record<string, string> = {}) {
    let changed = 0
    regions.forEach((k, i) => { if (palette[k] && colors[k] !== last[k]) changed |= 1 << i })
    const edited = new Set<number>()
    const partChanged = (id: string) => partColors[id] !== lastParts[id]
    if (detailed && (Object.keys(partColors).some(partChanged) || Object.keys(lastParts).some(partChanged))) {
      const ramps = new Map<string, Uint8ClampedArray>()
      overrides = paths.map((path, i) => {
        if (path.some(partChanged)) edited.add(i)
        const id = path.find(k => Object.hasOwn(partColors,k) && totals.has(k))
        if (!id) return
        if (!ramps.has(id)) ramps.set(id, shades(partColors[id], swatch(totals.get(id)!).mid))
        return ramps.get(id)
      })
    }
    if (!changed && !edited.size) return
    const ramps = regions.map((k, i) => colors[k] && shades(colors[k]!, mids[i]))
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D)
    try {
      for (const { atlas, tiles } of sources) {
        let dirty = false
        for (const { x, y, w, h, bits, source, mask, parts, owners } of tiles) {
          if (!(bits & changed) && !parts.some(i => edited.has(i))) continue
          if (!dirty) gl.bindTexture(gl.TEXTURE_2D, atlas.tex)
          dirty = true
          buffer.set(source)
          for (let p = 0; p < mask.length; p++) {
            const ramp = (owners && overrides[owners[p]]) || ramps[mask[p]]
            if (!ramp) continue
            const j = p * 4, alpha = source[j + 3] / 255
            const tone = Math.round(luma(source[j], source[j + 1], source[j + 2]) / alpha) * 3
            buffer[j] = ramp[tone] * alpha
            buffer[j + 1] = ramp[tone + 1] * alpha
            buffer[j + 2] = ramp[tone + 2] * alpha
          }
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        }
        if (dirty && atlas.mipmap) gl.generateMipmap(gl.TEXTURE_2D)
      }
      last = { ...colors }
      lastParts = { ...partColors }
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, bound)
    }
  }
  function alpha(texture: number, u: number, v: number) {
    const layer = sources[texture]
    if (!layer) return 0
    const col = Math.floor(u * layer.atlas.width), row = Math.floor((flip ? v : 1 - v) * layer.atlas.height)
    const tile = layer.tiles.find(t => col >= t.x && col < t.x+t.w && row >= t.y && row < t.y+t.h)
    return tile ? tile.source[((row - tile.y) * tile.w + col - tile.x) * 4 + 3] : 0
  }
  return { palette, partPalette, detailed, apply, alpha }
}
