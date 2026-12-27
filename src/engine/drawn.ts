import type { Cabinet, DrawnStructure, DrawnUnit, Hardware, HardwareType, Vec2, Vec3 } from '../types'
import { clamp } from './geometry'
import { recognizeStroke } from './strokeRec'

/**
 * 手绘结构引擎（笔触画金属置衣区 / 猫爬架）：
 * - classifyDrawnStroke：把手写笔 / 触屏画出的一笔（或指定画笔）自动识别为结构部件（立柱 / 层板 / 挂衣杆 / 剑麻柱 / 跳台 / 猫窝 / 爬梯…）；
 * - buildDrawnHardware：把识别结果变成真实五金（含按尺寸自动匹配的托臂 / 挂衣杆支架 / 底座），可选中拖动 / 改尺寸 / 换材质 / 删除。
 * 坐标：画布立面毫米，X 向右，Y 向上，原点在左下角。
 */

export type DrawnMode = DrawnStructure['mode']
export type DrawnKind = DrawnUnit['kind']
export type DrawnBrush = 'auto' | DrawnKind

export const DRAWN_KIND_LABEL: Record<DrawnKind, string> = {
  upright: '立柱',
  shelf: '网格层板',
  rod: '挂衣杆',
  post: '剑麻柱',
  platform: '跳台',
  house: '猫窝',
  ladder: '爬梯',
  hammock: '吊床',
  bridge: '跳桥',
}

export const DRAWN_MODE_LABEL: Record<DrawnMode, string> = {
  metal: '金属架置衣区',
  cat: '猫爬架',
}

export const METAL_BRUSHES: Array<{ id: DrawnBrush; label: string; hint: string }> = [
  { id: 'auto', label: '自动识别', hint: '竖线 = 通天立柱，横线 = 网格层板' },
  { id: 'upright', label: '立柱', hint: '竖向画一笔：高度即立柱高度，落到底部自动用通天立柱' },
  { id: 'shelf', label: '网格层板', hint: '横向画一笔：长度即层板宽度，自动配托臂' },
  { id: 'rod', label: '挂衣杆', hint: '横向画一笔：长度即挂衣杆长度，自动配两端支架' },
]

export const CAT_BRUSHES: Array<{ id: DrawnBrush; label: string; hint: string }> = [
  { id: 'auto', label: '自动识别', hint: '竖线 = 剑麻柱，横线 = 跳台，画圈 = 猫窝，斜线 = 爬梯，圆弧 = 吊床' },
  { id: 'post', label: '剑麻柱', hint: '竖向画一笔：从柱底画到柱顶，落地自动加底座' },
  { id: 'platform', label: '跳台', hint: '横向画一笔：长度即跳台宽度，位置即高度' },
  { id: 'house', label: '猫窝', hint: '按住拖出一个方框 / 圈：大小即猫窝尺寸' },
  { id: 'ladder', label: '爬梯', hint: '斜向画一笔：两端即爬梯起点与终点' },
  { id: 'hammock', label: '吊床', hint: '横向画一笔：长度即吊床宽度' },
  { id: 'bridge', label: '跳桥', hint: '横向画一笔：长度即跳桥长度' },
]

export interface DrawnStrokeOutcome {
  unit?: Omit<DrawnUnit, 'id'>
  recKind: 'line' | 'arc' | 'circle' | null
  message: string
  ok: boolean
}

const R = (v: number) => Math.round(v)

function vlineUnit(kind: DrawnKind, raw: Vec2[], W: number, H: number, minH: number): DrawnStrokeOutcome {
  const xs = raw.map((p) => p[0])
  const ys = raw.map((p) => p[1])
  const x = clamp(R((Math.min(...xs) + Math.max(...xs)) / 2), 0, W)
  const y1 = clamp(R(Math.min(...ys)), 0, H)
  const y2 = clamp(R(Math.max(...ys)), 0, H)
  if (y2 - y1 < minH) return { recKind: 'line', ok: false, message: `笔触太短（${y2 - y1}mm）：请竖着画长一点，至少 ${minH}mm` }
  return {
    recKind: 'line', ok: true,
    unit: { kind, x1: x, y1, x2: x, y2 },
    message: `识别为：竖向直线 → ${DRAWN_KIND_LABEL[kind]}（高 ${y2 - y1}mm）`,
  }
}

function hlineUnit(kind: DrawnKind, raw: Vec2[], W: number, H: number, minW: number): DrawnStrokeOutcome {
  const xs = raw.map((p) => p[0])
  const ys = raw.map((p) => p[1])
  const x1 = clamp(R(Math.min(...xs)), 0, W)
  const x2 = clamp(R(Math.max(...xs)), 0, W)
  const y = clamp(R((Math.min(...ys) + Math.max(...ys)) / 2), 0, H)
  if (x2 - x1 < minW) return { recKind: 'line', ok: false, message: `笔触太短（${x2 - x1}mm）：请横着画长一点，至少 ${minW}mm` }
  return {
    recKind: 'line', ok: true,
    unit: { kind, x1, y1: y, x2, y2: y },
    message: `识别为：横向直线 → ${DRAWN_KIND_LABEL[kind]}（宽 ${x2 - x1}mm）`,
  }
}

function boxUnit(kind: DrawnKind, raw: Vec2[], W: number, H: number, minSize: number): DrawnStrokeOutcome {
  const xs = raw.map((p) => p[0])
  const ys = raw.map((p) => p[1])
  const x1 = clamp(R(Math.min(...xs)), 0, W)
  const x2 = clamp(R(Math.max(...xs)), 0, W)
  const y1 = clamp(R(Math.min(...ys)), 0, H)
  const y2 = clamp(R(Math.max(...ys)), 0, H)
  if (x2 - x1 < minSize || y2 - y1 < minSize) {
    return { recKind: 'line', ok: false, message: `${DRAWN_KIND_LABEL[kind]}太小（${x2 - x1}×${y2 - y1}mm）：请画大一点，至少 ${minSize}×${minSize}mm` }
  }
  return {
    recKind: 'line', ok: true,
    unit: { kind, x1, y1, x2, y2 },
    message: `识别为：${DRAWN_KIND_LABEL[kind]}（${x2 - x1} × ${y2 - y1}mm）`,
  }
}

/**
 * 把一笔原始轨迹（mm，画布坐标 X 向右 / Y 向上）识别为结构部件。
 * brush='auto' 时用笔触识别（直线 / 圆弧 / 整圆）再按方向/形状分类；
 * brush 指定具体部件时按对应规则取笔触范围，识别不出 / 过短会明确提示重画，不静默生成错部件。
 */
export function classifyDrawnStroke(mode: DrawnMode, brush: DrawnBrush, rawInput: Vec2[], W: number, H: number): DrawnStrokeOutcome {
  const raw = rawInput.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
  if (raw.length < 2) return { recKind: null, ok: false, message: '笔触太短，请按住拖动重新画一笔' }
  let bs = raw
  if (bs.length > 160) {
    const step = Math.ceil(bs.length / 160)
    bs = bs.filter((_, i) => i % step === 0 || i === raw.length - 1)
  }
  const validBrush: DrawnBrush = mode === 'metal'
    ? (['auto', 'upright', 'shelf', 'rod'].includes(brush) ? brush : 'auto')
    : (['auto', 'post', 'platform', 'house', 'ladder', 'hammock', 'bridge'].includes(brush) ? brush : 'auto')

  // 指定画笔：直接按该部件的取点规则生成
  if (validBrush === 'upright') return vlineUnit('upright', bs, W, H, 100)
  if (validBrush === 'post') return vlineUnit('post', bs, W, H, 120)
  if (validBrush === 'shelf') return hlineUnit('shelf', bs, W, H, 100)
  if (validBrush === 'rod') return hlineUnit('rod', bs, W, H, 120)
  if (validBrush === 'platform') return hlineUnit('platform', bs, W, H, 140)
  if (validBrush === 'hammock') return hlineUnit('hammock', bs, W, H, 140)
  if (validBrush === 'bridge') return hlineUnit('bridge', bs, W, H, 120)
  if (validBrush === 'house') return boxUnit('house', bs, W, H, 120)
  if (validBrush === 'ladder') {
    const a = bs[0], b = bs[bs.length - 1]
    const dy = Math.abs(b[1] - a[1])
    if (dy < 160) return { recKind: 'line', ok: false, message: `爬梯高度太短（${R(dy)}mm）：请从下往上斜着画长一些，至少 160mm` }
    const unit: Omit<DrawnUnit, 'id'> = {
      kind: 'ladder',
      x1: clamp(R(a[0]), 0, W), y1: clamp(R(a[1]), 0, H),
      x2: clamp(R(b[0]), 0, W), y2: clamp(R(b[1]), 0, H),
    }
    return { recKind: 'line', ok: true, unit, message: `识别为：斜向直线 → 爬梯（高 ${R(dy)}mm）` }
  }

  // 自动识别：先识别笔触形状
  const rec = recognizeStroke(bs)
  if (!rec) {
    return {
      recKind: null, ok: false,
      message: '没识别出清晰笔触：请画直一些（直线 / 圆弧 / 画一圈整圆），或先点上方具体画笔指定部件后重画',
    }
  }
  if (rec.kind === 'circle') {
    if (mode === 'metal') {
      return { recKind: 'circle', ok: false, message: '金属架不识别圆形笔触：竖线画立柱、横线画层板；想画挂衣杆请先点「挂衣杆」画笔' }
    }
    const cx = clamp(rec.cx, 0, W), cy = clamp(rec.cz, 0, H)
    const r = Math.round(rec.r)
    const x1 = clamp(R(cx - rec.r), 0, W), x2 = clamp(R(cx + rec.r), 0, W)
    const y1 = clamp(R(cy - rec.r), 0, H), y2 = clamp(R(cy + rec.r), 0, H)
    if (x2 - x1 < 120 || y2 - y1 < 120) {
      return { recKind: 'circle', ok: false, message: `猫窝太小（直径 ${2 * r}mm）：请画大一点，至少 120mm` }
    }
    return {
      recKind: 'circle', ok: true,
      unit: { kind: 'house', x1, y1, x2, y2 },
      message: `识别为：整圆 → 猫窝（直径 ${2 * r}mm）`,
    }
  }
  if (rec.kind === 'arc') {
    if (mode === 'metal') {
      return { recKind: 'arc', ok: false, message: '金属架只支持直线笔触：竖线画立柱、横线画层板 / 挂衣杆' }
    }
    const xs = bs.map((p) => p[0]), ys = bs.map((p) => p[1])
    const x1 = clamp(R(Math.min(...xs)), 0, W), x2 = clamp(R(Math.max(...xs)), 0, W)
    if (x2 - x1 < 140) return { recKind: 'arc', ok: false, message: '圆弧太短：吊床宽度至少 140mm，请画宽一点' }
    const y = clamp(R((Math.min(...ys) + Math.max(...ys)) / 2), 0, H)
    return {
      recKind: 'arc', ok: true,
      unit: { kind: 'hammock', x1, y1: y, x2, y2: y },
      message: `识别为：圆弧 → 吊床（宽 ${x2 - x1}mm）`,
    }
  }

  // 直线：按方向分类
  const a = bs[0], b = bs[bs.length - 1]
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const adx = Math.abs(dx), ady = Math.abs(dy)
  // 接近竖直（±19°内）= 立柱 / 剑麻柱；接近水平（±19°内）= 层板 / 跳台；其余斜线猫爬架按爬梯，金属架提示重画
  if (ady >= adx / 0.35) return vlineUnit(mode === 'metal' ? 'upright' : 'post', bs, W, H, mode === 'metal' ? 100 : 120)
  if (adx >= ady / 0.35) return hlineUnit(mode === 'metal' ? 'shelf' : 'platform', bs, W, H, mode === 'metal' ? 100 : 140)
  if (mode === 'metal') {
    return { recKind: 'line', ok: false, message: '金属架笔触需要竖直（立柱）或水平（层板 / 挂衣杆）；斜线无法识别，请重画' }
  }
  const unit: Omit<DrawnUnit, 'id'> = {
    kind: 'ladder',
    x1: clamp(R(a[0]), 0, W), y1: clamp(R(a[1]), 0, H),
    x2: clamp(R(b[0]), 0, W), y2: clamp(R(b[1]), 0, H),
  }
  return { recKind: 'line', ok: true, unit, message: `识别为：斜向直线 → 爬梯（高 ${R(ady)}mm）` }
}

/** 部件的大小描述（用于列表与提示） */
export function drawnUnitMeasure(u: DrawnUnit): string {
  const w = Math.abs(u.x2 - u.x1)
  const h = Math.abs(u.y2 - u.y1)
  switch (u.kind) {
    case 'upright':
    case 'post': return `高 ${Math.round(h)}mm`
    case 'ladder': return `高 ${Math.round(h)}mm · 倾斜 ${Math.round(Math.atan2(u.x2 - u.x1, u.y2 - u.y1) * 180 / Math.PI)}°`
    default: return `长 ${Math.round(w)}mm`
  }
}

function hw(
  cabinet: Cabinet,
  idSuffix: string,
  type: HardwareType,
  name: string,
  size: Vec3,
  position: Vec3,
  rotation: Vec3,
  materialId: string,
  ruleId: string,
  expression: string,
  inputs: Record<string, number>,
  result: number,
): Hardware {
  return {
    id: `${cabinet.id}-drawn-${idSuffix}`,
    type,
    name,
    size: size.map((v) => Math.round(Math.max(1, v) * 10) / 10) as Vec3,
    position: position.map((v) => Math.round(v * 10) / 10) as Vec3,
    rotation,
    materialId,
    visible: true,
    spin: 0,
    extended: 0,
    trace: { expression, inputs, result, ruleId },
  }
}

function buildMetal(cabinet: Cabinet, drawn: DrawnStructure, out: Hardware[], next: (k: string) => number) {
  const W = cabinet.width, H = cabinet.height, D = cabinet.depth
  const ruleId = 'drawn-metal'
  const ps = clamp(drawn.postSize ?? 35, 16, 100)
  const shelfDepth = clamp(drawn.shelfDepth ?? Math.min(450, D - 40), 100, Math.max(120, D - 10))
  const zUpright = Math.max(ps / 2, D - ps / 2 - 8)
  const zShelf = clamp(D - shelfDepth / 2, shelfDepth / 2, D - 10)
  const uprightXs = drawn.units
    .filter((u) => u.kind === 'upright')
    .map((u) => clamp((u.x1 + u.x2) / 2, ps / 2, W - ps / 2))

  for (const u of drawn.units) {
    if (u.kind === 'upright') {
      const n = next('upright')
      const x = clamp((u.x1 + u.x2) / 2, ps / 2, W - ps / 2)
      const rawYb = clamp(Math.min(u.y1, u.y2), 0, Math.max(0, H - 40))
      // 接近底面（≤80mm）自动落地：立柱延伸到地面并改用通天立柱，避免手画偏差变成壁挂槽轨
      const floor = rawYb <= 80
      const yb = floor ? 0 : rawYb
      const yt = clamp(Math.max(u.y1, u.y2), yb + 40, H)
      const h = yt - yb
      out.push(hw(cabinet, u.id, floor ? 'floorUpright' : 'slottedUpright', `${floor ? '通天立柱' : '壁挂槽轨'} ${n}`,
        [ps, h, ps], [x, yb + h / 2, zUpright], [0, 0, 0], 'gray', ruleId,
        floor ? 'upright.height = |y2 - y1|（落地立柱）' : 'upright.height = |y2 - y1|（壁挂槽轨）',
        { yb, yt, ps }, h))
    } else if (u.kind === 'shelf') {
      const n = next('shelf')
      const x1 = clamp(Math.min(u.x1, u.x2), 0, W - 40)
      const x2 = clamp(Math.max(u.x1, u.x2), x1 + 40, W)
      const w = x2 - x1
      const y = clamp((u.y1 + u.y2) / 2, 12, Math.max(12, H - 10))
      out.push(hw(cabinet, u.id, 'wireShelf', `网格层板 ${n}`,
        [w, 22, shelfDepth], [(x1 + x2) / 2, y, zShelf], [0, 0, 0], 'gray', ruleId,
        'shelf.width = |x2 - x1| · depth = 层板深度', { w, shelfDepth, y }, w))
      // 自动匹配托臂：落在层板范围内的立柱处各配一组；没有立柱时配在层板两端
      const supports = uprightXs.filter((px) => px >= x1 - 2 && px <= x2 + 2)
      const xs = supports.length ? supports : [x1 + 50, x2 - 50]
      xs.forEach((sx, i) => {
        const tag = `${n}-${i + 1}`
        out.push(hw(cabinet, `${u.id}-sb${i}`, 'shelfBracket', `层板托 ${tag}`,
          [50, 45, 90], [sx, y - 24, clamp(D - shelfDepth + 50, 20, D)], [0, 0, 0], 'gray', ruleId,
          '层板托：自动匹配在立柱 / 层板端部', { sx, y }, y - 24))
        out.push(hw(cabinet, `${u.id}-wb${i}`, 'wallBracket', `固定托臂 ${tag}`,
          [56, 60, Math.max(60, shelfDepth * 0.72)], [sx, y - 30, clamp(D - shelfDepth * 0.42, 10, D)], [0, 0, 0], 'gray', ruleId,
          '固定托臂：深度随层板深度自动匹配', { shelfDepth }, shelfDepth * 0.72))
      })
    } else if (u.kind === 'rod') {
      const n = next('rod')
      const x1 = clamp(Math.min(u.x1, u.x2), 0, W - 60)
      const x2 = clamp(Math.max(u.x1, u.x2), x1 + 60, W)
      const w = x2 - x1
      const y = clamp((u.y1 + u.y2) / 2, 20, Math.max(20, H - 10))
      out.push(hw(cabinet, u.id, 'hangerRod', `挂衣杆 ${n}`,
        [w, 26, 26], [(x1 + x2) / 2, y, zShelf], [0, 0, 0], 'champagne', ruleId,
        'rod.length = |x2 - x1|', { w, y }, w))
      for (const [i, bx] of [x1 + 14, x2 - 14].entries()) {
        out.push(hw(cabinet, `${u.id}-rb${i}`, 'railBracket', `挂衣杆支架 ${n}-${i === 0 ? '左' : '右'}`,
          [52, 82, Math.min(90, Math.max(50, shelfDepth * 0.4))], [bx, y - 42, zShelf], [0, 0, 0], 'gray', ruleId,
          '挂衣杆支架：自动配在杆两端', { bx, y }, y - 42))
      }
    }
  }
}

function buildCat(cabinet: Cabinet, drawn: DrawnStructure, out: Hardware[], next: (k: string) => number) {
  const W = cabinet.width, H = cabinet.height, D = cabinet.depth
  const ruleId = 'drawn-cat'
  const ps = clamp(drawn.postSize ?? 80, 30, 200)
  const defaultDepth = clamp(drawn.platformSize ?? 420, 140, Math.max(160, D - 10))
  const baseCenters: number[] = []

  for (const u of drawn.units) {
    if (u.kind === 'post') {
      const n = next('post')
      const x = clamp((u.x1 + u.x2) / 2, ps / 2, W - ps / 2)
      const rawYb = clamp(Math.min(u.y1, u.y2), 0, Math.max(0, H - 60))
      // 接近底面（≤80mm）自动落地到地面并配底座
      const atFloor = rawYb <= 80
      const yb = atFloor ? 0 : rawYb
      const yt = clamp(Math.max(u.y1, u.y2), yb + 60, H)
      const h = yt - yb
      out.push(hw(cabinet, u.id, 'catPost', `剑麻柱 ${n}`,
        [ps, h, ps], [x, yb + h / 2, D / 2], [0, 0, 0], 'oak', ruleId,
        'post.height = |y2 - y1|', { yb, yt, ps }, h))
      // 落到底面的柱子自动配底座（同一位置不重复配）
      if (atFloor) {
        const baseSize = clamp(Math.max(ps * 2.8, 220), 180, Math.max(180, Math.min(W, D) - 6))
        if (!baseCenters.some((bx) => Math.abs(bx - x) < baseSize * 0.45)) {
          const bn = next('base')
          baseCenters.push(x)
          out.push(hw(cabinet, `${u.id}-base`, 'catPlatform', `底座 ${bn}`,
            [baseSize, 30, Math.min(baseSize, Math.max(140, D - 10))], [x, 15, D / 2], [0, 0, 0], 'lightWood', ruleId,
            '底座：落地剑麻柱自动匹配', { ps }, baseSize))
        }
      }
    } else if (u.kind === 'platform') {
      const n = next('platform')
      const x1 = clamp(Math.min(u.x1, u.x2), 0, W - 60)
      const x2 = clamp(Math.max(u.x1, u.x2), x1 + 60, W)
      const w = x2 - x1
      const y = clamp((u.y1 + u.y2) / 2, 15, Math.max(15, H - 8))
      const depth = clamp(u.d ?? defaultDepth, 140, Math.max(140, D - 10))
      out.push(hw(cabinet, u.id, 'catPlatform', `跳台 ${n}`,
        [w, 26, depth], [(x1 + x2) / 2, y, D / 2], [0, 0, 0], 'lightWood', ruleId,
        'platform.width = |x2 - x1| · depth 自动匹配柜深', { w, depth, y }, w))
    } else if (u.kind === 'house') {
      const n = next('house')
      const w = clamp(u.w ?? Math.abs(u.x2 - u.x1), 140, W)
      const h = clamp(u.h ?? Math.abs(u.y2 - u.y1), 140, H)
      const depth = clamp(u.d ?? Math.min(w, Math.max(160, D - 10)), 140, Math.max(140, D - 10))
      const cx = clamp((u.x1 + u.x2) / 2, w / 2, W - w / 2)
      const cy = clamp((u.y1 + u.y2) / 2, h / 2, Math.max(h / 2, H - h / 2))
      out.push(hw(cabinet, u.id, 'catHouse', `猫窝 ${n}`,
        [w, h, depth], [cx, cy, D / 2], [0, 0, 0], 'lightWood', ruleId,
        'house.size = 笔触外框（可改）', { w, h, depth }, w))
    } else if (u.kind === 'ladder') {
      const n = next('ladder')
      const topFirst = u.y2 >= u.y1
      const xt = topFirst ? u.x2 : u.x1
      const yt = Math.max(u.y1, u.y2)
      const xb = topFirst ? u.x1 : u.x2
      const yb = Math.min(u.y1, u.y2)
      const w = clamp(u.w ?? 180, 100, 400)
      const h = clamp(yt - yb, 140, H)
      const cx = clamp((u.x1 + u.x2) / 2, w / 2, Math.max(w / 2, W - w / 2))
      const cy = clamp((yb + yt) / 2, h / 2 * 0.4, Math.max(h / 2, H - h / 2))
      const tilt = -Math.atan2(xt - xb, Math.max(1, yt - yb))
      out.push(hw(cabinet, u.id, 'catLadder', `爬梯 ${n}`,
        [w, h, 56], [cx, cy, D / 2], [0, 0, Math.round(tilt * 1000) / 1000], 'oak', ruleId,
        'ladder.height = |y2 - y1| · tilt = 笔触倾角', { w, h, tilt }, h))
    } else if (u.kind === 'hammock') {
      const n = next('hammock')
      const x1 = clamp(Math.min(u.x1, u.x2), 0, W - 60)
      const x2 = clamp(Math.max(u.x1, u.x2), x1 + 60, W)
      const w = x2 - x1
      const y = clamp((u.y1 + u.y2) / 2, 60, Math.max(60, H - 10))
      const depth = clamp(u.d ?? Math.min(360, Math.max(160, D - 10)), 140, Math.max(140, D - 10))
      out.push(hw(cabinet, u.id, 'catHammock', `吊床 ${n}`,
        [w, 120, depth], [(x1 + x2) / 2, y, D / 2], [0, 0, 0], 'gray', ruleId,
        'hammock.width = |x2 - x1|', { w, y }, w))
    } else if (u.kind === 'bridge') {
      const n = next('bridge')
      const x1 = clamp(Math.min(u.x1, u.x2), 0, W - 40)
      const x2 = clamp(Math.max(u.x1, u.x2), x1 + 40, W)
      const w = x2 - x1
      const y = clamp((u.y1 + u.y2) / 2, 20, Math.max(20, H - 10))
      const depth = clamp(u.d ?? Math.min(240, Math.max(120, D - 10)), 100, Math.max(100, D - 10))
      out.push(hw(cabinet, u.id, 'catBridge', `跳桥 ${n}`,
        [w, 24, depth], [(x1 + x2) / 2, y, D / 2], [0, 0, 0], 'oak', ruleId,
        'bridge.width = |x2 - x1|', { w, y }, w))
    }
  }
}

/** 把柜体的手绘结构草稿生成真实五金列表（含自动匹配的托臂 / 挂衣杆支架 / 底座） */
export function buildDrawnHardware(cabinet: Cabinet): Hardware[] {
  const drawn = cabinet.drawn
  if (!drawn) return []
  const out: Hardware[] = []
  const counters: Record<string, number> = {}
  const next = (k: string) => (counters[k] = (counters[k] ?? 0) + 1)
  if (drawn.mode === 'metal') buildMetal(cabinet, drawn, out, next)
  else buildCat(cabinet, drawn, out, next)
  return out
}

/** 汇总手绘结构（用于属性面板 / 提示） */
export function drawnStats(cabinet: Cabinet): { mode: DrawnMode; units: number; hardware: number; autoMatched: number } | null {
  if (!cabinet.drawn) return null
  const prefix = `${cabinet.id}-drawn-`
  const hwList = cabinet.hardware.filter((h) => h.id.startsWith(prefix))
  return {
    mode: cabinet.drawn.mode,
    units: cabinet.drawn.units.length,
    hardware: hwList.length,
    autoMatched: Math.max(0, hwList.length - cabinet.drawn.units.length),
  }
}

export function emptyDrawn(mode: DrawnMode): DrawnStructure {
  return mode === 'metal'
    ? { mode: 'metal', width: 1800, height: 2400, depth: 600, units: [], postSize: 35, shelfDepth: 450 }
    : { mode: 'cat', width: 1200, height: 2200, depth: 700, units: [], postSize: 80, platformSize: 420 }
}

/** 整柜拖动缩放：按比例缩放全部笔触部件坐标（保持柱子直径 / 板深等截面参数不变） */
export function scaleDrawn(d: DrawnStructure, width: number, height: number, depth: number): DrawnStructure {
  const W = Math.max(300, Math.round(width))
  const H = Math.max(300, Math.round(height))
  const D = Math.max(150, Math.round(depth))
  const rx = W / Math.max(1, d.width)
  const ry = H / Math.max(1, d.height)
  return {
    ...d,
    width: W,
    height: H,
    depth: D,
    units: d.units.map((u) => ({
      ...u,
      x1: Math.round(u.x1 * rx), x2: Math.round(u.x2 * rx),
      y1: Math.round(u.y1 * ry), y2: Math.round(u.y2 * ry),
    })),
  }
}

export function cloneDrawn(d: DrawnStructure): DrawnStructure {
  return { ...d, units: d.units.map((u) => ({ ...u })) }
}

export type { Vec2 }
