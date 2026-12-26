import type { Cabinet, Panel, Vec2, Vec3 } from '../types'
import { circlePolygon, recognizeStroke } from './strokeRec'

/**
 * 板件笔触编辑（双击板件进入）：
 * 1. 笔触自动识别为标准直线 / 标准圆弧 / 整圆；
 * 2. 按识别结果把板件拆分为真实分块（主板带圆孔 + 圆片 / 被直线或圆弧切开的两个多边形块）；
 * 3. 由用户勾选保留哪些块、丢弃哪些块，再把保留块写回为可继续编辑的真实板件。
 *
 * 坐标约定：板件正面平面坐标 (u, v)，原点在板件中心，单位 mm：
 * - 薄轴为 Z（层板/立板/背板）：u = X（左右），v = Y（上下）
 * - 薄轴为 X（侧板）：u = Z（前后），v = Y（上下）
 * - 薄轴为 Y（顶/底板）：u = X（左右），v = Z（前后）
 * 仅支持未旋转的轴对齐板件（旋转板件直接给出明确提示，不生成错误几何）。
 */

export interface BoardFace {
  thin: 0 | 1 | 2
  u: 0 | 1 | 2
  v: 0 | 1 | 2
  hu: number
  hv: number
  axis: 'x' | 'y' | 'z'
  sx: 1 | -1
  sy: 1 | -1
}

export interface BoardPiece {
  key: string
  label: string
  kind: 'main' | 'disk' | 'piece'
  area: number
  defaultKeep: boolean
  /** 分块外轮廓（相对分块中心，单位 mm，面内 u/v 坐标系） */
  shapeUV: Vec2[]
  /** 主板上的开孔（相对主板中心） */
  holeUV?: Vec2[]
  /** 分块中心相对原板中心的偏移（面内 u/v） */
  offsetUV: [number, number]
  note?: string
}

export interface BoardCutPlan {
  ok: boolean
  message: string
  recKind?: 'line' | 'arc' | 'circle'
  pieces: BoardPiece[]
  face?: BoardFace
}

export function boardFaceOf(panel: Panel): BoardFace | null {
  const [rx, ry, rz] = panel.rotation
  if (Math.abs(rx) > 1e-3 || Math.abs(ry) > 1e-3 || Math.abs(rz) > 1e-3) return null
  const s = panel.size
  const thin = (s[2] <= s[0] && s[2] <= s[1] ? 2 : s[0] <= s[1] ? 0 : 1) as 0 | 1 | 2
  if (thin === 2) return { thin, u: 0, v: 1, hu: s[0] / 2, hv: s[1] / 2, axis: 'z', sx: 1, sy: 1 }
  if (thin === 0) return { thin, u: 2, v: 1, hu: s[2] / 2, hv: s[1] / 2, axis: 'x', sx: -1, sy: 1 }
  return { thin, u: 0, v: 2, hu: s[0] / 2, hv: s[2] / 2, axis: 'y', sx: 1, sy: -1 }
}

export function polygonAreaUV(pts: Vec2[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

function ensureCCW(pts: Vec2[]): Vec2[] {
  return polygonAreaUV(pts) < 0 ? [...pts].reverse() : pts
}

function dedupePoly(pts: Vec2[], eps = 0.05): Vec2[] {
  const out: Vec2[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > eps) out.push(p)
  }
  if (out.length > 2) {
    const f = out[0], l = out[out.length - 1]
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= eps) out.pop()
  }
  return out
}

function bboxUV(pts: Vec2[]): { minU: number; maxU: number; minV: number; maxV: number; cu: number; cv: number; w: number; h: number } {
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
  for (const p of pts) {
    minU = Math.min(minU, p[0]); maxU = Math.max(maxU, p[0])
    minV = Math.min(minV, p[1]); maxV = Math.max(maxV, p[1])
  }
  return { minU, maxU, minV, maxV, cu: (minU + maxU) / 2, cv: (minV + maxV) / 2, w: maxU - minU, h: maxV - minV }
}

/** 用直线（无限延长线）切矩形，返回两侧多边形（UV 坐标，原点为板中心） */
function splitRectByLine(hu: number, hv: number, a: Vec2, b: Vec2): [Vec2[], Vec2[]] | null {
  const dx = b[0] - a[0], dv = b[1] - a[1]
  const L = Math.hypot(dx, dv)
  if (L < 1) return null
  // 法向指向左侧（(u,v) 平面逆时针 90°）
  const nx = -dv / L, ny = dx / L
  const side = (p: Vec2) => (p[0] - a[0]) * nx + (p[1] - a[1]) * ny
  const rect: Vec2[] = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]]
  const clip = (sign: 1 | -1): Vec2[] => {
    const out: Vec2[] = []
    for (let i = 0; i < rect.length; i++) {
      const cur = rect[i], prev = rect[(i + rect.length - 1) % rect.length]
      const dc = side(cur) * sign, dp = side(prev) * sign
      const inC = dc >= 0, inP = dp >= 0
      if (inC !== inP) {
        const t = dp / (dp - dc)
        out.push([prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t])
      }
      if (inC) out.push(cur)
    }
    return dedupePoly(out)
  }
  const p1 = clip(1), p2 = clip(-1)
  if (p1.length < 3 || p2.length < 3) return null
  return [ensureCCW(p1), ensureCCW(p2)]
}

/** 圆弧笔触的离心角采样（真实圆弧，不使用折线近似假弧作为识别结果） */
function arcPolyline(a: Vec2, b: Vec2, bulge: number, sweepHint?: number): Vec2[] | null {
  const dx = b[0] - a[0], dv = b[1] - a[1]
  const L = Math.hypot(dx, dv)
  if (L < 1 || Math.abs(bulge) < 1e-4) return null
  const sweep = typeof sweepHint === 'number' && Number.isFinite(sweepHint) && Math.abs(sweepHint) > 0.05 ? sweepHint : 4 * Math.atan(bulge)
  const mx = (a[0] + b[0]) / 2, mv = (a[1] + b[1]) / 2
  const rx = dv / L, ry = -dx / L
  const dc = (L / 2) * (1 - bulge * bulge) / (2 * bulge)
  const cx = mx - rx * dc, cv = mv - ry * dc
  const r = Math.hypot(a[0] - cx, a[1] - cv)
  if (!Number.isFinite(r) || r < 1) return null
  const th0 = Math.atan2(a[1] - cv, a[0] - cx)
  const n = Math.max(8, Math.min(72, Math.ceil(Math.abs(sweep) / 0.09)))
  const pts: Vec2[] = []
  for (let i = 0; i <= n; i++) {
    const t = th0 + sweep * (i / n)
    pts.push([cx + Math.cos(t) * r, cv + Math.sin(t) * r])
  }
  return pts
}

/** 把落在矩形边界上的点插入逆时针矩形边界折线，返回闭合边界顶点序列（不重复首点） */
function boundaryLoop(hu: number, hv: number, marks: Vec2[]): { loop: Vec2[]; idx: number[] } | null {
  const corners: Vec2[] = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]]
  // 每条边：corners[i] → corners[(i+1)%4]
  const edgeMarks: Array<Array<{ t: number; p: Vec2 }>> = [[], [], [], []]
  const eps = 0.8
  for (const m of marks) {
    let found = false
    for (let e = 0; e < 4 && !found; e++) {
      const c0 = corners[e], c1 = corners[(e + 1) % 4]
      const ex = c1[0] - c0[0], ey = c1[1] - c0[1]
      const el = Math.hypot(ex, ey)
      const t = ((m[0] - c0[0]) * ex + (m[1] - c0[1]) * ey) / (el * el)
      if (t < -0.001 || t > 1.001) continue
      const px = c0[0] + ex * t, py = c0[1] + ey * t
      if (Math.hypot(px - m[0], py - m[1]) > eps) continue
      edgeMarks[e].push({ t: Math.max(0, Math.min(1, t)), p: [px, py] })
      found = true
    }
    if (!found) return null
  }
  const loop: Vec2[] = []
  for (let e = 0; e < 4; e++) {
    loop.push(corners[e])
    edgeMarks[e].sort((x, y) => x.t - y.t)
    for (const mk of edgeMarks[e]) {
      if (mk.t > 0.0005 && mk.t < 0.9995) loop.push(mk.p)
    }
  }
  const dedup = dedupePoly(loop)
  // 找 marks 在 loop 中的索引（距离最近）
  const idx = marks.map((m) => {
    let best = -1, bd = Infinity
    for (let i = 0; i < dedup.length; i++) {
      const d = Math.hypot(dedup[i][0] - m[0], dedup[i][1] - m[1])
      if (d < bd) { bd = d; best = i }
    }
    return bd <= eps + 0.5 ? best : -1
  })
  if (idx.some((i) => i < 0)) return null
  return { loop: dedup, idx }
}

function minAreaOk(pts: Vec2[]): boolean {
  const bb = bboxUV(pts)
  return Math.abs(polygonAreaUV(pts)) >= 500 && bb.w >= 16 && bb.h >= 16
}

function makePiece(key: string, label: string, kind: BoardPiece['kind'], poly: Vec2[], defaultKeep: boolean, note?: string, hole?: Vec2[]): BoardPiece {
  const bb = bboxUV(poly)
  const shape = poly.map((p) => [p[0] - bb.cu, p[1] - bb.cv] as Vec2)
  return {
    key,
    label,
    kind,
    area: Math.round(Math.abs(polygonAreaUV(poly))),
    defaultKeep,
    shapeUV: ensureCCW(shape),
    holeUV: hole,
    offsetUV: [bb.cu, bb.cv],
    note,
  }
}

/**
 * 根据一条笔触（UV 坐标，相对板件中心 mm）规划分块方案。
 * 无法识别或几何不成立时返回 ok=false + 明确原因，不生成错误板件。
 */
export function planBoardCut(panel: Panel, strokeUV: Vec2[]): BoardCutPlan {
  const face = boardFaceOf(panel)
  if (!face) return { ok: false, message: '该板件被旋转过，暂不支持笔触分块（可先复位旋转或改用直线切割工具）', pieces: [] }
  if (panel.locked) return { ok: false, message: '板件已锁定，请先解锁再编辑', pieces: [] }
  if (panel.shapePoints?.length && panel.extrudeAxis && panel.extrudeAxis !== 'z' && panel.extrudeAxis !== face.axis) {
    return { ok: false, message: '该板件为异形弧板，暂不支持笔触再编辑', pieces: [] }
  }
  const rec = recognizeStroke(strokeUV)
  if (!rec) return { ok: false, message: '笔迹不像标准直线 / 圆弧 / 圆，请重画（圆要首尾相接画满一圈）', pieces: [] }
  const { hu, hv } = face
  const a = strokeUV[0], b = strokeUV[strokeUV.length - 1]
  const minSide = 20
  if (hu * 2 < 40 || hv * 2 < 40) return { ok: false, message: '板件太小，无法分块', pieces: [] }

  if (rec.kind === 'circle') {
    const r = Math.round(rec.r * 10) / 10
    const cx = Math.round(rec.cx * 10) / 10
    const cv = Math.round(rec.cz * 10) / 10
    if (r < minSide / 2) return { ok: false, message: `圆太小（半径 ${r}mm），请画大一些`, pieces: [] }
    if (Math.abs(cx) + r > hu - 4 || Math.abs(cv) + r > hv - 4) {
      return { ok: false, message: '圆超出了板件边界，请把整圆画在板件内部', pieces: [] }
    }
    const rect: Vec2[] = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]]
    const hole = circlePolygon(cx, cv, r, 36)
    const disk = circlePolygon(cx, cv, r, 36)
    const main = makePiece('main', `主板（带圆孔 Ø${Math.round(r * 2)}）`, 'main', rect, true, `笔触开孔：圆形通透孔 Ø${Math.round(r * 2)}mm（圆心 u=${cx}, v=${cv}）`, hole)
    const pieceDisk = makePiece('disk', `切下的圆片 Ø${Math.round(r * 2)}`, 'disk', disk, false, '笔触分块：圆形切块')
    return { ok: true, message: `识别为整圆：圆心偏移 (${cx}, ${cv})mm，半径 ${r}mm`, recKind: 'circle', pieces: [main, pieceDisk], face }
  }

  if (rec.kind === 'line') {
    const split = splitRectByLine(hu, hv, a, b)
    if (!split) return { ok: false, message: '直线未穿过板件，无法切分', pieces: [] }
    const [p1, p2] = split
    if (!minAreaOk(p1) || !minAreaOk(p2)) return { ok: false, message: '切割线太靠边，其中一块过小（<16mm），请从板件中间区域划线', pieces: [] }
    const widthAlong = Math.hypot(b[0] - a[0], b[1] - a[1])
    const pieces = [
      makePiece('a', '切分块 A', 'piece', p1, true, '笔触分块：直线切割'),
      makePiece('b', '切分块 B', 'piece', p2, true, '笔触分块：直线切割'),
    ]
    const angle = Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI * 10) / 10
    return { ok: true, message: `识别为直线：笔迹长 ${Math.round(widthAlong)}mm，角度 ${angle}°，切分为 2 块`, recKind: 'line', pieces, face }
  }

  // 圆弧：必须从板件一边贯穿到另一边
  const arcPts = arcPolyline(a, b, rec.bulge, 4 * Math.atan(rec.bulge))
  if (!arcPts || arcPts.length < 5) return { ok: false, message: '圆弧无法构建，请重画', pieces: [] }
  const border = boundaryLoop(hu, hv, [arcPts[0], arcPts[arcPts.length - 1]])
  if (!border) {
    return { ok: false, message: '圆弧需从板件一边画到另一边（贯穿整块板）才能分成两块；想开圆孔请画首尾相接的整圆', pieces: [] }
  }
  const { loop, idx } = border
  const ia = idx[0], ib = idx[1]
  if (ia === ib) return { ok: false, message: '圆弧起点和终点重合在边界同一点，无法分块', pieces: [] }
  // 沿边界逆时针从 ib 走到 ia；以及从 ia 走到 ib
  const chain = (from: number, to: number): Vec2[] => {
    const out: Vec2[] = []
    let i = from
    const n = loop.length
    for (let guard = 0; guard <= n; guard++) {
      out.push(loop[i])
      if (i === to) break
      i = (i + 1) % n
    }
    return out
  }
  const chainBA = chain(ib, ia) // b → a
  const chainAB = chain(ia, ib) // a → b
  const poly1 = dedupePoly([...arcPts, ...chainBA.slice(1)])
  const poly2 = dedupePoly([...[...arcPts].reverse(), ...chainAB.slice(1)])
  if (poly1.length < 3 || poly2.length < 3) return { ok: false, message: '圆弧分块失败，请重画', pieces: [] }
  if (!minAreaOk(poly1) || !minAreaOk(poly2)) return { ok: false, message: '圆弧太靠边或弧度过大，切出的块过小，请重画', pieces: [] }
  const sag = Math.round(Math.abs(rec.bulge) * Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)
  const pieces = [
    makePiece('a', '切分块 A', 'piece', ensureCCW(poly1), true, '笔触分块：圆弧切割'),
    makePiece('b', '切分块 B', 'piece', ensureCCW(poly2), true, '笔触分块：圆弧切割'),
  ]
  return { ok: true, message: `识别为圆弧：弧高约 ${sag}mm，沿弧线切分为 2 块（弧边按真实圆弧离散为 36+ 段精确加工轮廓）`, recKind: 'arc', pieces, face }
}

function toShape(p: Vec2, face: BoardFace): Vec2 {
  return [p[0] * face.sx, p[1] * face.sy]
}

/**
 * 按保留勾选把分块写回柜体：
 * - 保留的分块成为独立真实板件（带 shapePoints / holes，可继续拖动、改尺寸、生产下料）；
 * - 丢弃的分块不再存在；
 * - 原参数化板件被切分时记入 removedIds，防止重算时复活。
 */
export function applyBoardCut(
  cabinet: Cabinet,
  panelId: string,
  plan: BoardCutPlan,
  keep: boolean[],
  makeId: () => string,
): { cabinet: Cabinet; created: Panel[]; removedId: string | null; removedCount: number } | null {
  if (!plan.ok || !plan.face) return null
  const panel = cabinet.panels.find((p) => p.id === panelId)
  if (!panel) return null
  const face = plan.face
  const generated = panel.id.startsWith(`${cabinet.id}-`)
  const nextPanels: Panel[] = cabinet.panels.filter((p) => p.id !== panelId)
  const created: Panel[] = []
  let removedCount = 0
  plan.pieces.forEach((piece, i) => {
    if (!keep[i]) { removedCount += 1; return }
    const firstKept = keep.findIndex((k) => k)
    const reuseId = !generated && i === firstKept && piece.kind !== 'disk'
    const id = reuseId ? panel.id : makeId()
    const pos = [...panel.position] as Vec3
    pos[face.u] += piece.offsetUV[0]
    pos[face.v] += piece.offsetUV[1]
    const size = [...panel.size] as Vec3
    const bb = bboxUV(piece.shapeUV)
    size[face.u] = bb.w
    size[face.v] = bb.h
    const shapePoints = piece.shapeUV.map((p) => toShape(p, face))
    const holes = piece.holeUV?.length
      ? [piece.holeUV.map((h) => toShape([h[0] - piece.offsetUV[0], h[1] - piece.offsetUV[1]], face))]
      : undefined
    const np: Panel = {
      ...panel,
      id,
      name: reuseId ? (piece.kind === 'main' ? `${panel.name}·开孔` : panel.name) : `${panel.name}·${piece.label}`,
      size,
      position: pos,
      rotation: [0, 0, 0],
      shapePoints,
      shapeSegs: undefined,
      extrudeAxis: face.axis,
      extrudeLength: panel.size[face.thin],
      holes: holes && holes.length ? holes : undefined,
      customized: true,
      trace: undefined,
      manualNote: piece.note ?? panel.manualNote,
    }
    nextPanels.push(np)
    created.push(np)
  })
  const removedId = generated ? panel.id : null
  const removedIds = removedId ? Array.from(new Set([...(cabinet.removedIds ?? []), removedId])) : cabinet.removedIds
  return {
    cabinet: { ...cabinet, panels: nextPanels, removedIds },
    created,
    removedId,
    removedCount,
  }
}

/** 板件正面尺寸（UV 平面宽高，用于编辑界面绘制） */
export function panelFaceDimsUV(panel: Panel): { width: number; height: number; face: BoardFace } | null {
  const face = boardFaceOf(panel)
  if (!face) return null
  return { width: face.hu * 2, height: face.hv * 2, face }
}
