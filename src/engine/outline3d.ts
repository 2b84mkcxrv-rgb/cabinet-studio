import type { Cabinet, Door, ManualNote, Panel, PanelKind, Vec2, Vec3 } from '../types'

/**
 * 异形轮廓「正面 / 侧面」方向的真实三维生成：
 * 轮廓不再只当俯视占地平面——正面轮廓按宽度×高度挤出深度，侧面轮廓按深度×高度挤出宽度，
 * 输出真实板件（异形背板 / 顶板 / 底板 / 侧板 / 层板 / 异形门板），全部带真实 shapePoints 与挤出方向，可继续编辑。
 *
 * 平面坐标：flat 为展开后的闭合多边形（mm）。
 * - front: 点 (x, y)  x∈[0,宽度]  y∈[0,高度]
 * - side : 点 (z, y)  z∈[0,深度]  y∈[0,高度]
 */

export interface DirBuildResult {
  panels: Panel[]
  doors: Door[]
  notes: ManualNote[]
}

/** 用水平线 y 切多边形，返回最左 / 最右 x（无交返回 null） */
export function spanAtY(flat: Vec2[], y: number): [number, number] | null {
  const xs: number[] = []
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i], b = flat[(i + 1) % flat.length]
    const ay = a[1] - y, by = b[1] - y
    if (ay * by > 1e-9) continue
    const dy = b[1] - a[1]
    if (Math.abs(dy) < 1e-9) {
      if (Math.abs(ay) < 1e-6) xs.push(a[0], b[0])
      continue
    }
    const t = (y - a[1]) / dy
    if (t >= -1e-9 && t <= 1 + 1e-9) xs.push(a[0] + (b[0] - a[0]) * t)
  }
  if (xs.length < 2) return null
  let mn = Infinity, mx = -Infinity
  for (const x of xs) { mn = Math.min(mn, x); mx = Math.max(mx, x) }
  return mx - mn > 0.5 ? [mn, mx] : null
}

/** 用竖直线 x 切多边形，返回最低 / 最高 y */
export function spanAtX(flat: Vec2[], x: number): [number, number] | null {
  const ys: number[] = []
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i], b = flat[(i + 1) % flat.length]
    const ax = a[0] - x, bx = b[0] - x
    if (ax * bx > 1e-9) continue
    const dx = b[0] - a[0]
    if (Math.abs(dx) < 1e-9) {
      if (Math.abs(ax) < 1e-6) ys.push(a[1], b[1])
      continue
    }
    const t = (x - a[0]) / dx
    if (t >= -1e-9 && t <= 1 + 1e-9) ys.push(a[1] + (b[1] - a[1]) * t)
  }
  if (ys.length < 2) return null
  let mn = Infinity, mx = -Infinity
  for (const y of ys) { mn = Math.min(mn, y); mx = Math.max(mx, y) }
  return mx - mn > 0.5 ? [mn, mx] : null
}

export function bboxOf(pts: Vec2[]): { minU: number; maxU: number; minV: number; maxV: number; cu: number; cv: number; w: number; h: number } {
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
  for (const p of pts) {
    minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0])
    minV = Math.min(minV, p[1]); maxV = Math.max(maxV, p[1])
  }
  return { minU, maxU, minV, maxV, cu: (minU + maxU) / 2, cv: (minV + maxV) / 2, w: maxU - minU, h: maxV - minV }
}

/** 沿水平方向采样：返回每个 x 处的上下包络（用于生成随轮廓起伏的顶板 / 底板） */
export function verticalEnvelope(flat: Vec2[], x0: number, x1: number, n = 24): Array<{ x: number; lo: number; hi: number }> {
  const out: Array<{ x: number; lo: number; hi: number }> = []
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    const sp = spanAtX(flat, x)
    if (sp) out.push({ x, lo: sp[0], hi: sp[1] })
  }
  return out
}

/** 沿竖直方向采样：返回每个 y 处的前后包络（侧视轮廓用） */
export function horizontalEnvelope(flat: Vec2[], y0: number, y1: number, n = 24): Array<{ y: number; lo: number; hi: number }> {
  const out: Array<{ y: number; lo: number; hi: number }> = []
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n
    const sp = spanAtY(flat, y)
    if (sp) out.push({ y, lo: sp[0], hi: sp[1] })
  }
  return out
}

function axisRect(pts: Vec2[]): { minU: number; maxU: number; minV: number; maxV: number } | null {
  const bb = bboxOf(pts)
  for (const p of pts) {
    const onU = Math.abs(p[0] - bb.minU) < 0.8 || Math.abs(p[0] - bb.maxU) < 0.8
    const onV = Math.abs(p[1] - bb.minV) < 0.8 || Math.abs(p[1] - bb.maxV) < 0.8
    if (!onU || !onV) return null
  }
  return { minU: bb.minU, maxU: bb.maxU, minV: bb.minV, maxV: bb.maxV }
}

interface Ctx {
  cabinet: Cabinet
  prefix: string
  W: number
  H: number
  D: number
  T: number
  BT: number
  DT: number
  GAP: number
}

function mkPanel(ctx: Ctx, id: string, kind: PanelKind, name: string, size: Vec3, position: Vec3, thickness: number, extra: Partial<Panel> = {}): Panel {
  return {
    id: `${ctx.prefix}-${id}`,
    kind,
    name,
    size,
    position,
    rotation: [0, 0, 0],
    thickness,
    materialId: ctx.cabinet.materialId,
    visible: true,
    locked: false,
    ...extra,
  }
}

function shelfYs(count: number, bottom: number, top: number): number[] {
  if (count <= 0) return []
  return Array.from({ length: count }, (_, i) => bottom + ((top - bottom) * (i + 1)) / (count + 1))
}

/** 前面板方向的异形：正视轮廓 (x, y) 沿深度挤出 */
export function buildFrontProfile(cabinet: Cabinet, flatIn: Vec2[], W: number, H: number, D: number, T: number, BT: number, DT: number, GAP: number): DirBuildResult {
  const ctx: Ctx = { cabinet, prefix: cabinet.id, W, H, D, T, BT, DT, GAP }
  const panels: Panel[] = []
  const doors: Door[] = []
  const notes: ManualNote[] = []
  const flat = flatIn.filter((p, i) => {
    const q = flatIn[(i + flatIn.length - 1) % flatIn.length]
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.2
  })
  if (flat.length < 3) return { panels, doors, notes }
  const bb = bboxOf(flat)
  const cx = bb.cu, cy = bb.cv
  const rect = axisRect(flat)

  // ① 异形背板：整个正面轮廓挤出背板厚
  panels.push(mkPanel(ctx, 'panel-back', 'back', '异形背板', [bb.w, bb.h, BT], [cx, cy, BT / 2], BT,
    { shapePoints: flat.map(([x, y]) => [x - cx, y - cy] as Vec2), extrudeAxis: 'z', extrudeLength: BT }))

  // ② 左右侧板：取轮廓在 x∈[0,T] / [W-T,W] 区间的最高与最低点确定高度
  const sideOf = (x0: number, x1: number): { lo: number; hi: number; vary: number } | null => {
    let lo = Infinity, hi = -Infinity, minHi = Infinity, maxLo = -Infinity
    for (let i = 0; i <= 6; i++) {
      const x = x0 + ((x1 - x0) * i) / 6
      const sp = spanAtX(flat, x)
      if (!sp) continue
      lo = Math.min(lo, sp[0]); hi = Math.max(hi, sp[1])
      minHi = Math.min(minHi, sp[1]); maxLo = Math.max(maxLo, sp[0])
    }
    if (!Number.isFinite(lo)) return null
    return { lo, hi, vary: Math.max(hi - minHi, maxLo - lo) }
  }
  const ls = sideOf(0, T)
  if (ls) {
    const h = Math.max(30, ls.hi - ls.lo)
    const slope = ls.vary > 2
    panels.push(mkPanel(ctx, 'panel-left', 'leftSide', slope ? '左侧板（按轮廓裁切）' : '左侧板', [T, h, D], [T / 2, ls.lo + h / 2, D / 2], T,
      slope ? { manualNote: `左侧板顶部/底部随正面轮廓变化（约 ${Math.round(ls.vary)}mm），需按轮廓实裁` } : {}))
    if (slope) notes.push({ id: `${ctx.prefix}-panel-left`, name: '左侧板', reason: '左侧板高度按正面轮廓最高/最低点取值，边缘需按实际轮廓修切配装' })
  }
  const rs = sideOf(W - T, W)
  if (rs) {
    const h = Math.max(30, rs.hi - rs.lo)
    const slope = rs.vary > 2
    panels.push(mkPanel(ctx, 'panel-right', 'rightSide', slope ? '右侧板（按轮廓裁切）' : '右侧板', [T, h, D], [W - T / 2, rs.lo + h / 2, D / 2], T,
      slope ? { manualNote: `右侧板顶部/底部随正面轮廓变化（约 ${Math.round(rs.vary)}mm），需按轮廓实裁` } : {}))
    if (slope) notes.push({ id: `${ctx.prefix}-panel-right`, name: '右侧板', reason: '右侧板高度按正面轮廓最高/最低点取值，边缘需按实际轮廓修切配装' })
  }

  // ③ 顶板 / 底板：随轮廓上/下包络生成真实多边形板（轮廓顶部水平则退化为矩形板）
  const env = verticalEnvelope(flat, T, W - T, 24)
  if (env.length >= 2) {
    const topFlat = env.every((s) => Math.abs(s.hi - env[0].hi) < 1.2)
    const topPoly: Vec2[] = topFlat
      ? [[T, env[0].hi - T], [W - T, env[0].hi - T], [W - T, env[0].hi], [T, env[0].hi]]
      : [...env.map((s) => [s.x, s.hi] as Vec2), ...env.slice().reverse().map((s) => [s.x, Math.max(s.lo, s.hi - T)] as Vec2)]
    if (topFlat) {
      panels.push(mkPanel(ctx, 'panel-top', 'top', '顶板', [W - 2 * T, T, D], [W / 2, env[0].hi - T / 2, D / 2], T))
    } else {
      const tb = bboxOf(topPoly)
      panels.push(mkPanel(ctx, 'panel-top', 'top', '异形顶板（随正面轮廓）', [tb.w, Math.max(T, tb.h), D], [tb.cu, tb.cv, D / 2], T,
        { shapePoints: topPoly.map(([x, y]) => [x - tb.cu, y - tb.cv] as Vec2), extrudeAxis: 'z', extrudeLength: D,
          manualNote: '异形顶板：顶面随正面轮廓斜顶，按真实多边形轮廓加工' }))
      notes.push({ id: `${ctx.prefix}-panel-top`, name: '异形顶板', reason: '顶板为随正面轮廓的多边形板件，需按轮廓加工并校对与侧板接缝' })
    }
    const botFlat = env.every((s) => Math.abs(s.lo - env[0].lo) < 1.2)
    const botPoly: Vec2[] = botFlat
      ? [[T, env[0].lo], [W - T, env[0].lo], [W - T, env[0].lo + T], [T, env[0].lo + T]]
      : [...env.map((s) => [s.x, s.lo] as Vec2), ...env.slice().reverse().map((s) => [s.x, Math.min(s.hi, s.lo + T)] as Vec2)]
    if (botFlat) {
      panels.push(mkPanel(ctx, 'panel-bottom', 'bottom', '底板', [W - 2 * T, T, D], [W / 2, env[0].lo + T / 2, D / 2], T))
    } else {
      const bbb = bboxOf(botPoly)
      panels.push(mkPanel(ctx, 'panel-bottom', 'bottom', '异形底板（随正面轮廓）', [bbb.w, Math.max(T, bbb.h), D], [bbb.cu, bbb.cv, D / 2], T,
        { shapePoints: botPoly.map(([x, y]) => [x - bbb.cu, y - bbb.cv] as Vec2), extrudeAxis: 'z', extrudeLength: D,
          manualNote: '异形底板：底面随正面轮廓，按真实多边形轮廓加工' }))
    }
  }

  // ④ 层板：按该高度处轮廓的真实宽度生成（切到轮廓外放不下就提示）
  const loY = env.length ? Math.min(...env.map((s) => s.lo)) : bb.minV
  const hiY = env.length ? Math.max(...env.map((s) => s.hi)) : bb.maxV
  shelfYs(cabinet.shelfCount, loY + T, hiY - T).forEach((y, i) => {
    const sp = spanAtY(flat, y)
    if (!sp) return
    const innerW = (sp[1] - sp[0]) - T * 2
    if (innerW < 80) {
      notes.push({ id: `${ctx.prefix}-panel-shelf-${i}`, name: `层板 ${i + 1}`, reason: `该高度（${Math.round(y)}mm）轮廓宽度仅 ${Math.round(sp[1] - sp[0])}mm，无法放层板，请调整层板数或手动添加` })
      return
    }
    panels.push(mkPanel(ctx, `panel-shelf-${i}`, 'fixedShelf', `层板 ${i + 1}`, [innerW, T, Math.max(60, D - 4)], [(sp[0] + sp[1]) / 2, y, D / 2], T))
  })

  // ⑤ 异形门板：随正面轮廓的真实形状门板（矩形轮廓则生成标准平开门）
  const doorType = String(cabinet.shapeParams.doorType ?? 'leftHinge')
  if (cabinet.shelfCount > 0 && doorType !== 'open') {
    const isLift = doorType === 'liftUp'
    const isFlip = doorType === 'flipDown'
    const openAngle = isLift ? -75 : isFlip ? 75 : -95
    const zDoor = D + GAP + DT / 2
    if (rect) {
      const innerW = Math.max(60, rect.maxU - rect.minU)
      const innerH = Math.max(60, rect.maxV - rect.minV - GAP * 2)
      const isDouble = doorType === 'double' || (doorType === 'leftHinge' && innerW > 760) || doorType === 'rightHinge' && innerW > 760
      if (isDouble) {
        const lw = (innerW - GAP) / 2
        const cyD = (rect.minV + rect.maxV) / 2
        for (let k = 0; k < 2; k++) {
          const dx = rect.minU + lw / 2 + k * (lw + GAP)
          doors.push({
            id: `${ctx.prefix}-door-${k}`, type: doorType === 'double' ? 'double' : 'leftHinge', name: `异形门板 ${k + 1}`,
            size: [lw, innerH, DT], position: [dx, cyD, zDoor], rotation: [0, 0, 0], thickness: DT, gap: GAP,
            materialId: cabinet.materialId, visible: true, isOpen: false, openAngle,
            hingeSide: k === 0 ? 'left' : 'right', cover: 'full', hingeCount: 3,
          })
        }
      } else {
        doors.push({
          id: `${ctx.prefix}-door-0`, type: doorType as Door['type'], name: '门板 1',
          size: [innerW, innerH, DT], position: [(rect.minU + rect.maxU) / 2, (rect.minV + rect.maxV) / 2, zDoor], rotation: [0, 0, 0],
          thickness: DT, gap: GAP, materialId: cabinet.materialId, visible: true, isOpen: false, openAngle,
          hingeSide: doorType === 'rightHinge' ? 'right' : 'left', cover: 'full', hingeCount: 3,
        })
      }
    } else {
      doors.push({
        id: `${ctx.prefix}-door-0`, type: (isLift || isFlip ? doorType : 'leftHinge') as Door['type'], name: '异形门板 1（随正面轮廓）',
        size: [bb.w, bb.h, DT], position: [cx, cy, zDoor], rotation: [0, 0, 0], thickness: DT, gap: GAP,
        materialId: cabinet.materialId, visible: true, isOpen: false, openAngle,
        hingeSide: doorType === 'rightHinge' ? 'right' : 'left', cover: 'full', hingeCount: 3,
        shapePoints: flat.map(([x, y]) => [x - cx, y - cy] as Vec2), extrudeAxis: 'z', extrudeLength: DT,
      })
      notes.push({ id: `${ctx.prefix}-door-0`, name: '异形门板 1', reason: '异形门板为随正面轮廓的真实多边形门板：按实际轮廓加工，核对铰链杯孔位置与开启避让' })
    }
  }
  return { panels, doors, notes }
}

/** 侧面轮廓方向的异形：侧视轮廓 (z, y) 沿宽度挤出 */
export function buildSideProfile(cabinet: Cabinet, flatIn: Vec2[], W: number, H: number, D: number, T: number, BT: number, DT: number, GAP: number): DirBuildResult {
  const ctx: Ctx = { cabinet, prefix: cabinet.id, W, H, D, T, BT, DT, GAP }
  const panels: Panel[] = []
  const doors: Door[] = []
  const notes: ManualNote[] = []
  const flat = flatIn.filter((p, i) => {
    const q = flatIn[(i + flatIn.length - 1) % flatIn.length]
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.2
  })
  if (flat.length < 3) return { panels, doors, notes }
  const bb = bboxOf(flat)
  const cz = bb.cu, cy = bb.cv
  const toShape = (p: Vec2): Vec2 => [-(p[0] - cz), p[1] - cy]
  const sideShape = flat.map(toShape)

  // ① 左右侧板：就是用户画的侧面轮廓本身，挤出板厚（真实异形侧板）
  panels.push(mkPanel(ctx, 'panel-left', 'leftSide', '左侧板（侧面轮廓）', [T, bb.h, bb.w], [T / 2, cy, cz], T,
    { shapePoints: sideShape, extrudeAxis: 'x', extrudeLength: T, manualNote: '左侧板为侧面异形轮廓板件：按实际轮廓加工，斜边/弧边需放样核对' }))
  panels.push(mkPanel(ctx, 'panel-right', 'rightSide', '右侧板（侧面轮廓）', [T, bb.h, bb.w], [W - T / 2, cy, cz], T,
    { shapePoints: sideShape, extrudeAxis: 'x', extrudeLength: T, manualNote: '右侧板为侧面异形轮廓板件：按实际轮廓加工，斜边/弧边需放样核对' }))

  // ② 顶板 / 底板：沿深度方向的上下包络（随侧面轮廓斜顶），挤出内宽
  const innerW = Math.max(80, W - 2 * T)
  const env = verticalEnvelope(flat, 0, D, 24)
  if (env.length >= 2) {
    const topFlat = env.every((s) => Math.abs(s.hi - env[0].hi) < 1.2)
    if (topFlat) {
      panels.push(mkPanel(ctx, 'panel-top', 'top', '顶板', [innerW, T, D], [W / 2, env[0].hi - T / 2, D / 2], T))
    } else {
      const topPoly: Vec2[] = [...env.map((s) => [s.x, s.hi] as Vec2), ...env.slice().reverse().map((s) => [s.x, Math.max(s.lo, s.hi - T)] as Vec2)]
      const tb = bboxOf(topPoly)
      panels.push(mkPanel(ctx, 'panel-top', 'top', '异形顶板（斜顶）', [innerW, Math.max(T, tb.h), tb.w], [W / 2, tb.cv, tb.cu], T,
        { shapePoints: topPoly.map(([z, y]) => [-(z - tb.cu), y - tb.cv] as Vec2), extrudeAxis: 'x', extrudeLength: innerW,
          manualNote: '斜顶板：顶面随侧面轮廓，按真实轮廓加工' }))
      notes.push({ id: `${ctx.prefix}-panel-top`, name: '异形顶板（斜顶）', reason: '斜顶板为侧面轮廓顶面包络的真实多边形板件，需按轮廓加工并试装' })
    }
    const botFlat = env.every((s) => Math.abs(s.lo - env[0].lo) < 1.2)
    if (!botFlat) {
      const botPoly: Vec2[] = [...env.map((s) => [s.x, s.lo] as Vec2), ...env.slice().reverse().map((s) => [s.x, Math.min(s.hi, s.lo + T)] as Vec2)]
      const bbb = bboxOf(botPoly)
      panels.push(mkPanel(ctx, 'panel-bottom', 'bottom', '异形底板', [innerW, Math.max(T, bbb.h), bbb.w], [W / 2, bbb.cv, bbb.cu], T,
        { shapePoints: botPoly.map(([z, y]) => [-(z - bbb.cu), y - bbb.cv] as Vec2), extrudeAxis: 'x', extrudeLength: innerW,
          manualNote: '异形底板：底面随侧面轮廓，按真实轮廓加工' }))
    } else {
      panels.push(mkPanel(ctx, 'panel-bottom', 'bottom', '底板', [innerW, T, D], [W / 2, env[0].lo + T / 2, D / 2], T))
    }
  }

  // ③ 前/后封板（随侧面轮廓在 z 端部的高度）
  const spanZ = (z0: number, z1: number): { lo: number; hi: number; vary: number } | null => {
    let lo = Infinity, hi = -Infinity, minHi = Infinity, maxLo = -Infinity
    for (let i = 0; i <= 6; i++) {
      const z = z0 + ((z1 - z0) * i) / 6
      const sp = spanAtX(flat, z)
      if (!sp) continue
      lo = Math.min(lo, sp[0]); hi = Math.max(hi, sp[1])
      minHi = Math.min(minHi, sp[1]); maxLo = Math.max(maxLo, sp[0])
    }
    if (!Number.isFinite(lo)) return null
    return { lo, hi, vary: Math.max(hi - minHi, maxLo - lo) }
  }
  const front = spanZ(D - T, D)
  if (front) {
    const h = Math.max(30, front.hi - front.lo)
    panels.push(mkPanel(ctx, 'panel-front', 'filler', '前封板', [innerW, h, T], [W / 2, front.lo + h / 2, D - T / 2], T,
      front.vary > 2 ? { manualNote: `前封板高度随侧面轮廓变化约 ${Math.round(front.vary)}mm，需按轮廓实裁` } : {}))
  }
  const back = spanZ(0, T)
  if (back) {
    const h = Math.max(30, back.hi - back.lo)
    panels.push(mkPanel(ctx, 'panel-back', 'back', '背板', [innerW, h, Math.max(BT, T)], [W / 2, back.lo + h / 2, BT / 2], Math.max(BT, T),
      { manualNote: '背板高度按侧面轮廓后端高度生成，顶部非矩形时按轮廓实裁' }))
  }

  // ④ 层板：按该高度处侧面轮廓的真实可用深度生成
  const loY = env.length ? Math.min(...env.map((s) => s.lo)) : bb.minV
  const hiY = env.length ? Math.max(...env.map((s) => s.hi)) : bb.maxV
  shelfYs(cabinet.shelfCount, loY + T, hiY - T).forEach((y, i) => {
    const sp = spanAtY(flat, y)
    if (!sp) return
    const innerD = (sp[1] - sp[0]) - T
    if (innerD < 80) {
      notes.push({ id: `${ctx.prefix}-panel-shelf-${i}`, name: `层板 ${i + 1}`, reason: `该高度（${Math.round(y)}mm）侧面轮廓可用深度仅 ${Math.round(sp[1] - sp[0])}mm，无法放层板` })
      return
    }
    panels.push(mkPanel(ctx, `panel-shelf-${i}`, 'fixedShelf', `层板 ${i + 1}`, [innerW, T, innerD], [W / 2, y, (sp[0] + sp[1]) / 2], T))
  })

  // ⑤ 门板（正面标准平开门，高度按侧面轮廓前缘高度）
  const doorType = String(cabinet.shapeParams.doorType ?? 'leftHinge')
  if (cabinet.shelfCount > 0 && doorType !== 'open') {
    const hDoor = front ? Math.max(60, front.hi - front.lo - GAP * 2) : Math.max(60, hiY - loY - GAP * 2)
    const yDoor = front ? (front.lo + front.hi) / 2 : (loY + hiY) / 2
    const zDoor = D + GAP + DT / 2
    const openAng = doorType === 'liftUp' ? -75 : doorType === 'flipDown' ? 75 : -95
    const isDouble = doorType === 'double' || ((doorType === 'leftHinge' || doorType === 'rightHinge') && innerW > 760)
    if (isDouble) {
      const lw = (innerW - GAP) / 2
      for (let k = 0; k < 2; k++) {
        doors.push({
          id: `${ctx.prefix}-door-${k}`, type: doorType === 'double' ? 'double' : 'leftHinge', name: `门板 ${k + 1}`,
          size: [lw, hDoor, DT], position: [T + lw / 2 + k * (lw + GAP), yDoor, zDoor], rotation: [0, 0, 0], thickness: DT, gap: GAP,
          materialId: cabinet.materialId, visible: true, isOpen: false, openAngle: openAng,
          hingeSide: k === 0 ? 'left' : 'right', cover: 'full', hingeCount: 3,
        })
      }
    } else {
      doors.push({
        id: `${ctx.prefix}-door-0`, type: doorType as Door['type'], name: '门板 1',
        size: [innerW, hDoor, DT], position: [W / 2, yDoor, zDoor], rotation: [0, 0, 0], thickness: DT, gap: GAP,
        materialId: cabinet.materialId, visible: true, isOpen: false, openAngle: openAng,
        hingeSide: doorType === 'rightHinge' ? 'right' : 'left', cover: 'full', hingeCount: 3,
      })
    }
  }
  return { panels, doors, notes }
}
