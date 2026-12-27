import type { ModelPart } from './stage'

// Optional display hints only. Editing and persistence always use the original ID.
const labels: Record<string, string> = {
  hearacc:'头饰', hairacc:'头饰', hairacce:'头饰', hairaccessory:'头饰', hat:'帽子', headwear:'头饰',
  glasses:'眼镜', メガネ:'眼镜', 眼鏡:'眼镜', ピアス:'耳饰', イヤリング:'耳饰', 猫耳:'猫耳',
  ribbon:'蝴蝶结', backribbon:'背后蝴蝶结', リボン:'蝴蝶结', ネクタイ:'领带', フード:'兜帽',
  dress:'连衣裙', skirt:'裙子', shirt:'衬衫', jacket:'外套', coat:'外套', clothes:'衣服', uniform:'制服',
  トップス:'上衣', スカート:'裙子', シャツ:'衬衫', 襟:'衣领', シアースカート:'薄纱裙',
  靴:'鞋子', タイツ:'连裤袜', ソックス:'袜子', boots:'靴子', shoes:'鞋子', socks:'袜子',
  arm:'手臂', leg:'腿部', hand:'手', 前腕:'前臂', 上腕:'上臂', 胴:'躯干', 腕:'手臂', 肘:'手肘',
  body:'身体', face:'脸部', head:'头部', hair:'头发', hairfront:'刘海', hairback:'后发', hairside:'侧发',
  前髪:'刘海', 後ろ髪:'后发', 横髪:'侧发', 頭部:'头部', 頭:'头部', 顔:'脸部', 輪郭:'脸部轮廓',
  eye:'眼睛', 目:'眼睛', 鼻:'鼻子', 眉:'眉毛', 口:'嘴巴', brow:'眉毛', ear:'耳朵', cheek:'脸颊',
  nose:'鼻子', mouth:'嘴巴', tear:'眼泪', sketch:'草图', core:'基础部件', コアパーツ:'基础部件',
}
export function describePart(part: ModelPart) {
  const raw = (part.name || part.id).replace(/^\*+/, '').trim()
  const word = raw.toLowerCase().replace(/^parts?_?(?:\d+_)?/, '').replace(/_\d+$/, '')
  const side = word.match(/^(left|right|左|右)|[_ -](r|l|左|右)$/)?.[0].replace(/[_ -]/g, '')
  const key = word.replace(/^(left|right|左|右)|[_ -](r|l|左|右)$/g, '').replace(/[_ -]/g, '')
  const prefix = !side ? '' : /^(left|l|左)$/.test(side) ? '左' : '右'
  const title = /\.psd$/i.test(raw) ? '模型总组' : Object.hasOwn(labels,key) ? prefix + labels[key] : raw
  const equipment = /头饰|眼镜|猫耳|发饰|耳饰|帽|领|结|丝带|饰品|装饰|饰带|发夹|眼鏡|髪飾|アクセ|耳飾|カチューシャ|リボン|ネクタイ|ピアス|glasses|hairacc|headwear|headband|hairpin|ribbon|earring|bow|hat|crown/i
  const clothing = /衣|装|裙|袖|裤|鞋|袜|靴|腰带|スカート|シャツ|襟|タイツ|ソックス|ジャケット|ズボン|トップス|レース|dress|coat|sleeve|skirt|uniform|outfit|cloth|shirt|shoe|sock|boot/i
  const priority = /\.psd$/i.test(raw) ? 3 : equipment.test(title+' '+raw) ? 0 : clothing.test(title+' '+raw) ? 1 : 2
  return { ...part, title, priority }
}

export function ancestors(part: ModelPart, index: Map<string, ModelPart>) {
  const result: ModelPart[] = []
  const seen = new Set([part.id])
  let id = part.parentId
  while (id && !seen.has(id) && result.length < 32) {
    const parent = index.get(id)
    if (!parent) break
    result.push(parent)
    seen.add(id)
    id = parent.parentId
  }
  return result
}
export function opacity(part: ModelPart, parts: Record<string, number>) {
  return typeof parts[part.id] === 'number' ? parts[part.id] : part.baseOpacity ?? part.default
}

// A second click restores the prior slider value, or releases a temporary
// override. A naturally hidden part can also be explicitly shown.
export function togglePart(part: ModelPart, index: Map<string, ModelPart>, parts: Record<string, number>,
  previous: Map<string, number | undefined>) {
  const family = [part,...ancestors(part,index)]
  const hidden = family.filter(p => opacity(p,parts) <= 0)
  const next = { ...parts }
  if (!hidden.length) {
    previous.set(part.id, Object.hasOwn(parts,part.id) ? parts[part.id] : undefined)
    next[part.id] = 0
  } else for (const p of hidden) {
    const original = previous.get(p.id)
    previous.delete(p.id)
    if (original && original > 0) next[p.id] = original
    else if ((p.baseOpacity ?? p.default) > 0) delete next[p.id]
    else next[p.id] = p.max
  }
  return next
}
