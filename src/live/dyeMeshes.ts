import type { Cubism4InternalModel } from '@jannchie/pixi-live2d-display'
import type { Loaded } from './assets'

// Generic body and limb parts may contain both clothes and bare skin.
type Material = 'cloth' | 'trim' | 'head' | 'socks' | 'shoes' | 'leg' | 'foot' | 'lower' | 'other'
export type DyeMesh = {
  index: number
  material: Material
  // Direct owner first, followed by ancestors. Display names need not be unique.
  partIds: string[]
  texture: number
  uv: Float32Array
  indices: ArrayLike<number>
}
type Box = { top: number; height: number }

// A drawable at the root of a modern model has no Part opacity channel.
export const meshPartId = (id: string) => '@mesh/' + id

function material(labels: string[], box: () => Box): Material | undefined {
  // A hat can be nested under hair, and its decorations may just be called "bow".
  const path = labels.filter(s => s && !/\.psd$/i.test(s)).join(' ').toLowerCase().replace(/[_*-]/g, '')
  if (/shadow|落影|落ち影|肌影|投影|阴影|陰影/.test(path)) return
  if (/hood|フード/.test(path) && /頭部|head/.test(path)) return 'head'
  // Some legacy exports spell the hair accessory part "PARTS_HEAR_ACC".
  if (/hearacc/.test(path)) return 'head'
  if (/hair(?:acc|pin|clip|band|bow|ornament)|head(?:wear|dress|band|acc|piece|gear|phone)|hat|bonnet|beret|crown|tiara|earring|髪飾|髪留|ヘアアクセ|ヘアピン|カチューシャ|ヘッドホン|帽子|猫耳|ピアス|イヤリング|つの|头饰|頭飾|发饰|髮飾|发夹|髮夾|发带|髮帶|发箍|耳环|耳飾|王冠/.test(path)) return 'head'
  if (/acce|ribbon|リボン|りぼん|蝴蝶结/.test(path) && box().top < .16) return 'head'
  if (/hair|face|eye|brow|mouth|cheek|(?<!w)ear|nose|head|hand|finger|skin|guitar|instrument|mic(?:rophone)?\b|sketch|髪|顔|顏|輪郭|表情|頭部|眉|目|瞳|鼻|頬|耳|素体|肌|楽器|ギター|マイク|スティック|頭髮|头发|脸|眼|皮肤|手指/.test(path)) return
  if (/手首袖|袖口|袖裏/.test(path)) return 'trim'
  if (/指|手|握り|開き|自然内|デコルテ/.test(path)) return
  if (/shoe|boot|heel|sneaker|loafer|sandal|靴(?!下)|ブーツ|ヒール|かかと|踵|鞋/.test(path)) return 'shoes'
  if (/sock|stocking|tights|靴下|ソックス|ストッキング|袜|襪/.test(path)) return 'socks'
  if (/leg|foot|feet|calf|thigh|タイツ|ルーソ|脚|足|モモ|ヒザ|腿/.test(path)) {
    const { top, height } = box()
    if (top + height > .57) return 'leg'
    return 'cloth'
  }
  if (/lowerbody|lower$|skirt/.test(path)) {
    const { top, height } = box()
    if (top > .63 && top + height > .98 && height > .18) return 'lower'
  }
  if (/arm|sleeve|cuff|ribbon|tie|belt|bow|collar|袖|领|襟|衿|蝴蝶结|饰边|花边|リボン|りぼん|ネクタイ|ベルト|腕|カフス|レース|フリル/.test(path)) return 'trim'
  if (/cloth|outfit|costume|dress|skirt|shirt|blouse|coat|jacket|scarf|hood|pant|shorts|uniform|accessory|衣|裙|裤|褲|トップス|ボトムス|インナー|アウター|シャツ|ジャケット|スカート|フード|スヌード|マント|ニット|ズボン|パーカー|ワンピ|デニム|ファー|チョーカー|ブレスレット|ネックレス|チェーン|チャック|ボタン|回り込み/.test(path)) return 'cloth'
  if (/body|torso|chest|lower|身|体|肩|胴|胸|肘|脇|腰/.test(path)) return 'cloth'
}

export function dyeMeshes(loaded: Loaded, bounds: Box): DyeMesh[] {
  const { model, names, legacyGL } = loaded
  const result: DyeMesh[] = []
  const legs: { mesh: DyeMesh; top: number; bottom: number }[] = []
  function add(i: number, labels: string[], partIds: string[], texture: number, uv?: Float32Array, indices?: ArrayLike<number>) {
    if (i < 0 || !uv || !indices?.length) return
    let extent: Box | undefined
    const box = () => {
      if (extent) return extent
      const b = model.getDrawableBounds(i)
      return extent = { top: (b.y - bounds.top) / bounds.height, height: b.height / bounds.height }
    }
    const kind = material(labels, box) || 'other'
    if (kind === 'other' && !partIds.length) return
    // A subsequent model load can grow the shared Cubism Core WASM heap.
    const mesh = { index: i, material: kind, partIds, texture, uv: uv.slice(), indices: Uint16Array.from(indices) }
    result.push(mesh)
    if (kind === 'leg') {
      const { top, height } = box()
      legs.push({ mesh, top, bottom: top + height })
    }
  }
  if (legacyGL) {
    const core = model.coreModel as { getModelContext(): object }
    for (const collection of Object.values(core.getModelContext())) {
      if (!Array.isArray(collection)) continue
      for (const part of collection) {
        const id = part?.getPartsID?.()
        if (!id) continue
        const meshes = part.getDrawData?.() || []
        const bangs = /hair_front/i.test(id.id || id) && meshes.some((m: { getTextureNo?(): number }) => m.getTextureNo?.() === 0)
        for (const mesh of meshes) {
          const name = mesh.getDrawDataID?.()?.id
          if (!name || !mesh.getNumPoints || !mesh.getIndexArray || !mesh.getTextureNo) continue
          // The legacy SDK exposes point count and indices but no stable UV field name.
          // Ignore incompatible runtimes rather than editing a guessed atlas rectangle.
          const size = mesh.getNumPoints() * 2
          const uv = Object.values(mesh).find((v): v is Float32Array =>
            v instanceof Float32Array && v.length === size && v.every(n => n >= 0 && n <= 1))
          const i = model.getDrawableIndex(name), texture = mesh.getTextureNo()
          // In some 2.1 rigs tiny hairpins sit under the bangs on the outfit atlas.
          const pin = bangs && texture > 0 && i >= 0 && model.getDrawableBounds(i).height < bounds.height * .09
          add(i, [name, pin ? 'hairpin' : id.id || id], [id.id || id], texture, uv, mesh.getIndexArray())
        }
      }
    }
  } else {
    const { parts, drawables } = (model as Cubism4InternalModel).coreModel.getModel()
    for (let i = 0; i < drawables.count; i++) {
      const labels = [drawables.ids[i]]
      const partIds: string[] = []
      let p = drawables.parentPartIndices?.[i]
      while (p >= 0 && p < parts.count && labels.length < 32) {
        const id = parts.ids[p]
        if (partIds.includes(id)) break
        partIds.push(id)
        labels.push(names.get(id) || id)
        p = parts.parentIndices?.[p]
      }
      if (!partIds.length) partIds.push(meshPartId(drawables.ids[i]))
      add(i, labels, partIds, drawables.textureIndices[i], drawables.vertexUvs[i], drawables.indices[i])
    }
  }
  // When all lower-body meshes share the same name, find the upper edge of
  // the boot or shoe that reaches the sole. This preserves short ankle socks.
  let shoeTop = 1
  for (const { top, bottom } of legs) {
    if (top > .70 && bottom > .98 && bottom - top > .04) shoeTop = Math.min(shoeTop, top)
  }
  for (const { mesh, top, bottom } of legs) {
    if (top > (shoeTop < 1 ? shoeTop - .009 : .83) || (top > .70 && bottom > .985)) mesh.material = 'foot'
  }
  return result
}

// Inverse-map a click through the current pose to the source texture. Several
// meshes can overlap, so keep the other candidates for selecting a lower layer.
export function pickParts(loaded: Loaded, meshes: DyeMesh[], x: number, y: number,
  alpha: (texture: number, u: number, v: number) => number) {
  const { model, legacyGL } = loaded
  const modern = !legacyGL && (model as Cubism4InternalModel).coreModel
  const orders = modern && modern.getDrawableRenderOrders()
  const legacy = model.coreModel as { getPartsOpacity(id: string): number }
  const scores = new Map<string, number>()
  for (const { index, partIds, uv, indices, texture } of meshes) {
    const id = partIds[0]
    if (!id) continue
    if (modern && !modern.getDrawableDynamicFlagIsVisible(index)) continue
    const opacity = modern ? modern.getDrawableOpacity(index) : legacy.getPartsOpacity(id)
    if (opacity < .02) continue
    const points = model.getDrawableVertices(index)
    for (let j = 0; j + 2 < indices.length; j += 3) {
      const a = 2 * indices[j], b = 2 * indices[j+1], c = 2 * indices[j+2]
      const dx = x - points[a], dy = y - points[a+1]
      const bx = points[b] - points[a], by = points[b+1] - points[a+1]
      const cx = points[c] - points[a], cy = points[c+1] - points[a+1]
      const det = bx * cy - by * cx
      if (Math.abs(det) < 1e-8) continue
      const q = (dx * cy - dy * cx) / det, r = (dy * bx - dx * by) / det
      if (q < 0 || r < 0 || q+r > 1) continue
      const at = (n: number) => uv[a+n]*(1-q-r) + uv[b+n]*q + uv[c+n]*r
      const coverage = alpha(texture, at(0), at(1)) * opacity
      if (coverage > 12) {
        const order = orders ? orders[index] : index
        const score = order + (coverage > 120 ? 1e6 : 0)
        scores.set(id, Math.max(scores.get(id) ?? -Infinity, score))
      }
      break
    }
  }
  return [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!)
}
