import type { ContourSeg, Vec2 } from '../types'

/**
 * 参数化轮廓几何引擎（第三阶段）
 * - 轮廓由节点（outline）与每条边的曲线参数（ContourSeg：直线 / 圆弧 / 二次曲线）组成
 * - 提供：展平、边长/内角/面积/曲线参数计算、合法性校验（自相交/重复节点/零边/面积）、
 *   凹多边形三角剖分（耳切法）、多边形偏移（斜接 + 自交环清理）、多边形布尔运算（交/并/差）、
 *   相交检测，以及节点/边/角度/圆弧/曲线等参数化编辑函数
 * 坐标约定：x 向右，z 向前（俯视平面内与 x 轴成右手系时 z 轴向上）；逆时针轮廓为正面积
 */

export interface ContourIssue {
  code: 'tooFew' | 'duplicate' | 'zeroEdge' | 'selfIntersect' | 'smallArea' | 'open'
  message: string
  index?: number
  index2?: number
}

export interface ContourEdgeMetric {
  index: number
  from: Vec2
  to: Vec2
  type: 'line' | 'arc' | 'curve'
  /** 真实长度（圆弧弧长 / 曲线长 / 直线长，mm） */
  length: number
  /** 弦长（两端节点直线距离，mm） */
  chord: number
  /** 弦方向角（度，x 正向为 0，z 正向为 90） */
  angle: number
  /** 圆弧弧高（mm，正=向外凸，负=向内凹） */
  bulge?: number
  /** 圆弧半径（mm） */
  radius?: number
  /** 圆弧圆心角（度） */
  sweep?: number
  /** 曲线控制点偏移（mm，相对弦中点） */
  ctrl?: Vec2
}

export interface ContourVertexMetric {
  index: number
  point: Vec2
  /** 内角（度，0~360）；> 180 为凹角 */
  interior: number
  convex: boolean
}

export interface ContourMetrics {
  points: Vec2[]
  segs: ContourSeg[]
  /** 展平后的多边形（含圆弧/曲线采样点，仍保留圆弧参数 segs） */
  flat: Vec2[]
  flatSegs: ContourSeg[]
  edges: ContourEdgeMetric[]
  vertices: ContourVertexMetric[]
  area: number
  perimeter: number
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number; width: number; depth: number }
  /** 1 = 逆时针（正面积），-1 = 顺时针 */
  winding: 1 | -1
  issues: ContourIssue[]
  hasCurve: boolean
  /** 凹角数量 */
  reflexCount: number
}

export interface EditableContour {
  points: Vec2[]
  segs: ContourSeg[]
}

export interface ArcGeom {
  center: Vec2
  radius: number
  /** 圆心角（弧度，正值） */
  theta: number
  /** 弧长 */
  length: number
  /** 弧高（有符号） */
  sagitta: number
  /** 弦长 */
  chord: number
  /** 弦中点 */
  mid: Vec2
  /** 1=向外凸（逆时针轮廓外侧），-1=向内凹 */
  sign: 1 | -1
}

export type PolygonOp = 'union' | 'intersection' | 'difference'

const DEG = Math.PI / 180
const mod = (v: number, n: number) => ((v % n) + n) % n

// ---------- 基础几何 ----------

export function signedArea(poly: Vec2[]): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

export function polygonArea(poly: Vec2[]): number {
  return Math.abs(signedArea(poly))
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

export function polyBounds(poly: Vec2[]) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (const [x, z] of poly) {
    minX = Math.min(minX, x); minZ = Math.min(minZ, z)
    maxX = Math.max(maxX, x); maxZ = Math.max(maxZ, z)
  }
  if (!Number.isFinite(minX)) return { minX: 0, minZ: 0, maxX: 0, maxZ: 0, width: 0, depth: 0 }
  return { minX, minZ, maxX, maxZ, width: maxX - minX, depth: maxZ - minZ }
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1])

// ---------- 边参数 / 曲线 ----------

export function normalizeSegs(points: Vec2[], segs?: ContourSeg[]): ContourSeg[] {
  const n = points.length
  const out: ContourSeg[] = []
  for (let i = 0; i < n; i++) {
    const s = segs?.[i]
    if (s?.type === 'arc' && typeof s.bulge === 'number' && Number.isFinite(s.bulge) && Math.abs(s.bulge) >= 0.05) {
      out.push({ type: 'arc', bulge: s.bulge })
    } else if (s?.type === 'curve' && Array.isArray(s.ctrl) && Number.isFinite(s.ctrl[0]) && Number.isFinite(s.ctrl[1]) && Math.hypot(s.ctrl[0], s.ctrl[1]) >= 0.05) {
      out.push({ type: 'curve', ctrl: [s.ctrl[0], s.ctrl[1]] })
    } else {
      out.push({})
    }
  }
  return out
}

export function segType(seg?: ContourSeg): 'line' | 'arc' | 'curve' {
  if (seg?.type === 'arc' && typeof seg.bulge === 'number' && Math.abs(seg.bulge) >= 0.05) return 'arc'
  if (seg?.type === 'curve' && seg.ctrl) return 'curve'
  return 'line'
}

/** 圆弧几何参数：过 a、b 两点、弧高为 bulge 的圆弧（bulge>0 向弦右侧＝逆时针轮廓外侧凸出） */
export function arcGeom(a: Vec2, b: Vec2, bulge: number): ArcGeom {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const chord = Math.hypot(dx, dz)
  const h = Math.abs(bulge)
  const sign: 1 | -1 = bulge >= 0 ? 1 : -1
  if (chord < 1e-6 || h < 1e-6) {
    return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], radius: 0, theta: 0, length: chord, sagitta: 0, chord, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], sign }
  }
  const radius = (chord * chord / 4 + h * h) / (2 * h)
  const theta = 4 * Math.atan2(2 * h, chord)
  const nx = dz / chord, nz = -dx / chord
  const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const center: Vec2 = [mid[0] - nx * sign * (radius - h), mid[1] - nz * sign * (radius - h)]
  return { center, radius, theta, length: radius * theta, sagitta: bulge, chord, mid, sign }
}

/** 圆弧中间采样点（不含首尾 a、b），共 steps-1 个 */
export function arcPoints(a: Vec2, b: Vec2, bulge: number, steps = 16): Vec2[] {
  const g = arcGeom(a, b, bulge)
  if (g.length === 0 || steps < 2) return []
  const out: Vec2[] = []
  const vax = a[0] - g.center[0], vaz = a[1] - g.center[1]
  const sweep = g.sign * g.theta
  for (let i = 1; i < steps; i++) {
    const phi = sweep * (i / steps)
    const cs = Math.cos(phi), sn = Math.sin(phi)
    out.push([g.center[0] + vax * cs - vaz * sn, g.center[1] + vax * sn + vaz * cs])
  }
  return out
}

/** 二次贝塞尔曲线绝对控制点 */
export function curveControl(a: Vec2, b: Vec2, ctrl: Vec2): Vec2 {
  return [(a[0] + b[0]) / 2 + ctrl[0], (a[1] + b[1]) / 2 + ctrl[1]]
}

/** 曲线中间采样点（不含首尾），共 steps-1 个 */
export function curvePoints(a: Vec2, b: Vec2, ctrl: Vec2, steps = 12): Vec2[] {
  const p = curveControl(a, b, ctrl)
  const out: Vec2[] = []
  for (let i = 1; i < steps; i++) {
    const t = i / steps
    const u = 1 - t
    out.push([u * u * a[0] + 2 * u * t * p[0] + t * t * b[0], u * u * a[1] + 2 * u * t * p[1] + t * t * b[1]])
  }
  return out
}

/** 单条边的真实长度（圆弧弧长 / 曲线折线长 / 直线弦长） */
export function segLength(a: Vec2, b: Vec2, seg?: ContourSeg): number {
  if (seg?.type === 'arc' && typeof seg.bulge === 'number') return arcGeom(a, b, seg.bulge).length || dist(a, b)
  if (seg?.type === 'curve' && seg.ctrl) {
    const pts = [a, ...curvePoints(a, b, seg.ctrl, 24), b]
    let s = 0
    for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i])
    return s
  }
  return dist(a, b)
}

/** 展平轮廓，同时输出展平后每条边对应的 segs（圆弧分段后仍保留圆弧参数，便于继续计算弧长/曲线信息） */
export function flattenWithSegs(points: Vec2[], segs?: ContourSeg[], steps = 16): EditableContour {
  const n = points.length
  if (n === 0) return { points: [], segs: [] }
  const ss = normalizeSegs(points, segs)
  const outP: Vec2[] = [[points[0][0], points[0][1]]]
  const outS: ContourSeg[] = []
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    const seg = ss[i]
    const type = segType(seg)
    let mids: Vec2[] = []
    let subSeg: ContourSeg = {}
    if (type === 'arc') {
      const bulge = seg.bulge as number
      mids = arcPoints(a, b, bulge, steps)
      const g = arcGeom(a, b, bulge)
      const sub = g.radius * (1 - Math.cos(g.theta / (2 * steps))) * g.sign
      subSeg = sub >= 0.05 || sub <= -0.05 ? { type: 'arc', bulge: sub } : {}
    } else if (type === 'curve') {
      mids = curvePoints(a, b, seg.ctrl as Vec2, Math.max(6, Math.round(steps * 0.75)))
      subSeg = {}
    }
    const chain = [a, ...mids, b]
    for (let k = 0; k < chain.length - 1; k++) {
      outS.push(type === 'arc' ? subSeg : {})
      if (k + 1 < chain.length - 1) outP.push([chain[k + 1][0], chain[k + 1][1]])
    }
    if (i < n - 1) outP.push([b[0], b[1]])
  }
  return { points: outP, segs: normalizeSegs(outP, outS) }
}

/** 展平轮廓为多边形点列 */
export function flattenContour(points: Vec2[], segs?: ContourSeg[], steps = 16): Vec2[] {
  return flattenWithSegs(points, segs, steps).points
}

/** 去重合点与共线冗余点（用于三角剖分、布尔运算等） */
export function cleanPolygon(poly: Vec2[], eps = 0.02): Vec2[] {
  let pts: Vec2[] = []
  for (const p of poly) {
    const last = pts[pts.length - 1]
    if (!last || dist(last, p) > eps) pts.push([p[0], p[1]])
  }
  while (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) <= eps) pts.pop()
  let changed = true
  while (changed && pts.length > 3) {
    changed = false
    const m = pts.length
    const next: Vec2[] = []
    for (let i = 0; i < m; i++) {
      const a = next.length ? next[next.length - 1] : pts[m - 1]
      const b = pts[i]
      const c = pts[(i + 1) % m]
      const crossV = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
      const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])
      const la = Math.hypot(b[0] - a[0], b[1] - a[1])
      const lb = Math.hypot(c[0] - b[0], c[1] - b[1])
      if (la < 1e-9 || lb < 1e-9 || (Math.abs(crossV) / (la * lb) < 1e-6 && dot > 0)) { changed = true; continue }
      next.push(b)
    }
    if (next.length >= 3) pts = next
    else break
  }
  return pts
}

// ---------- 指标 / 校验 ----------

function turnDeg(points: Vec2[], i: number): number {
  const n = points.length
  const prev = points[mod(i - 1, n)]
  const cur = points[i]
  const next = points[(i + 1) % n]
  const a1 = Math.atan2(cur[1] - prev[1], cur[0] - prev[0])
  const a2 = Math.atan2(next[1] - cur[1], next[0] - cur[0])
  return Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)) / DEG
}

export function validateContour(pointsInput: Vec2[], segsInput?: ContourSeg[]): ContourIssue[] {
  const n = pointsInput.length
  if (n < 3) return [{ code: 'tooFew', message: `轮廓至少需要 3 个节点（当前 ${n} 个）` }]
  const ss = normalizeSegs(pointsInput, segsInput)
  const issues: ContourIssue[] = []
  for (let i = 0; i < n; i++) {
    if (dist(pointsInput[i], pointsInput[(i + 1) % n]) < 0.5) {
      issues.push({ code: 'zeroEdge', message: `第 ${i + 1} 条边长度为 0（节点 ${i + 1} 与节点 ${((i + 1) % n) + 1} 重合）`, index: i })
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (dist(pointsInput[i], pointsInput[j]) < 0.5) {
        issues.push({ code: 'duplicate', message: `节点 ${i + 1} 与节点 ${j + 1} 位置重复（间距小于 0.5mm）`, index: i, index2: j })
      }
    }
  }
  const flat = flattenContour(pointsInput, ss, 10)
  const area = polygonArea(flat)
  if (area < 100) {
    issues.push({ code: 'smallArea', message: `轮廓面积过小（${Math.round(area)} mm²），无法生成柜体` })
  }
  // 自相交：展平后按原始边归属两两求交（同一条边的细分段之间不相交；排除首尾边相邻部分）
  const sampled: { pts: Vec2[]; owner: number[] } = { pts: [], owner: [] }
  for (let e = 0; e < n; e++) {
    const a = pointsInput[e], b = pointsInput[(e + 1) % n]
    sampled.pts.push([a[0], a[1]]); sampled.owner.push(e)
    const seg = ss[e]
    if (seg.type === 'arc') for (const p of arcPoints(a, b, seg.bulge as number, 10)) { sampled.pts.push(p); sampled.owner.push(e) }
    else if (seg.type === 'curve') for (const p of curvePoints(a, b, seg.ctrl as Vec2, 8)) { sampled.pts.push(p); sampled.owner.push(e) }
  }
  const m = sampled.pts.length
  const ownerOf = (k: number) => sampled.owner[k % m]
  const hits: Array<{ i: number; j: number }> = []
  for (let i = 0; i < m; i++) {
    const a1 = sampled.pts[i], a2 = sampled.pts[(i + 1) % m]
    const oi = ownerOf(i)
    for (let j = i + 1; j < m; j++) {
      const oj = ownerOf(j)
      if (oi === oj) continue
      if (j === i + 1 || (i === 0 && j === m - 1)) continue
      if (j === ((i + 1) % m) || (j + 1) % m === i) continue
      const hit = segmentIntersection(a1, a2, sampled.pts[j], sampled.pts[(j + 1) % m])
      if (hit && !hits.some((h) => (h.i === oi && h.j === oj) || (h.i === oj && h.j === oi))) hits.push({ i: oi, j: oj })
    }
  }
  for (const h of hits.slice(0, 3)) {
    issues.push({ code: 'selfIntersect', message: `轮廓自相交：第 ${h.i + 1} 条边与第 ${h.j + 1} 条边相交`, index: h.i, index2: h.j })
  }
  return issues
}

export function contourMetrics(pointsInput: Vec2[], segsInput?: ContourSeg[]): ContourMetrics {
  const points: Vec2[] = pointsInput.map((p) => [p[0], p[1]] as Vec2)
  const segs = normalizeSegs(points, segsInput)
  const n = points.length
  const { points: flat, segs: flatSegs } = flattenWithSegs(points, segs, 16)
  const sign = signedArea(flat)
  const winding: 1 | -1 = sign >= 0 ? 1 : -1
  const area = Math.abs(sign)
  const edges: ContourEdgeMetric[] = []
  let perimeter = 0
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n]
    const seg = segs[i]
    const type = segType(seg)
    const chord = dist(a, b)
    const len = segLength(a, b, seg)
    perimeter += len
    const angle = mod(Math.atan2(b[1] - a[1], b[0] - a[0]) / DEG, 360)
    const e: ContourEdgeMetric = { index: i, from: a, to: b, type, length: len, chord, angle }
    if (type === 'arc') {
      const g = arcGeom(a, b, seg.bulge as number)
      e.bulge = seg.bulge as number
      e.radius = g.radius
      e.sweep = g.theta / DEG
    } else if (type === 'curve') {
      e.ctrl = seg.ctrl as Vec2
    }
    edges.push(e)
  }
  const vertices: ContourVertexMetric[] = []
  let reflexCount = 0
  for (let i = 0; i < n; i++) {
    const t = turnDeg(points, i)
    let interior = 180 - winding * t
    if (interior <= 0) interior += 360
    if (interior > 360) interior -= 360
    const convex = interior <= 180.01
    if (!convex) reflexCount += 1
    vertices.push({ index: i, point: points[i], interior, convex })
  }
  const bounds = polyBounds(flat)
  return {
    points, segs, flat, flatSegs, edges, vertices, area, perimeter, bounds, winding,
    issues: n >= 3 ? validateContour(points, segs) : [{ code: 'tooFew', message: '轮廓至少需要 3 个节点' }],
    hasCurve: segs.some((s) => segType(s) !== 'line'),
    reflexCount,
  }
}

// ---------- 相交 / 布尔 ----------

export function segmentIntersection(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2, inclusive = false): { t: number; u: number; point: Vec2 } | null {
  const rx = p2[0] - p1[0], ry = p2[1] - p1[1]
  const sx = p4[0] - p3[0], sy = p4[1] - p3[1]
  const den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-9) return null
  const qx = p3[0] - p1[0], qy = p3[1] - p1[1]
  const t = (qx * sy - qy * sx) / den
  const u = (qx * ry - qy * rx) / den
  const eps = 1e-9
  if (inclusive) {
    if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null
  } else if (t <= 1e-6 || t >= 1 - 1e-6 || u <= 1e-6 || u >= 1 - 1e-6) {
    return null
  }
  return { t, u, point: [p1[0] + rx * t, p1[1] + ry * t] }
}

export function polygonsIntersect(aInput: Vec2[], bInput: Vec2[]): boolean {
  const a = aInput, b = bInput
  if (a.length < 3 || b.length < 3) return false
  const ba = polyBounds(a), bb = polyBounds(b)
  if (ba.maxX < bb.minX || bb.maxX < ba.minX || ba.maxZ < bb.minZ || bb.maxZ < ba.minZ) return false
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i], a2 = a[(i + 1) % a.length]
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j], b2 = b[(j + 1) % b.length]
      if (segmentIntersection(a1, a2, b1, b2, true)) return true
    }
  }
  return pointInPolygon(a[0], b) || pointInPolygon(b[0], a)
}

function collectSplits(polyA: Vec2[], polyB: Vec2[]) {
  const aTs = polyA.map(() => [] as number[])
  const bTs = polyB.map(() => [] as number[])
  const na = polyA.length, nb = polyB.length
  for (let i = 0; i < na; i++) {
    const a1 = polyA[i], a2 = polyA[(i + 1) % na]
    for (let j = 0; j < nb; j++) {
      const b1 = polyB[j], b2 = polyB[(j + 1) % nb]
      const hit = segmentIntersection(a1, a2, b1, b2, true)
      if (!hit) continue
      if (hit.t > 1e-6 && hit.t < 1 - 1e-6) aTs[i].push(hit.t)
      if (hit.u > 1e-6 && hit.u < 1 - 1e-6) bTs[j].push(hit.u)
    }
  }
  return { aTs, bTs }
}

function subSegments(poly: Vec2[], ts: number[][]): Array<[Vec2, Vec2]> {
  const out: Array<[Vec2, Vec2]> = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n]
    const cuts = [0, ...ts[i].slice().sort((x, y) => x - y), 1]
    for (let k = 0; k < cuts.length - 1; k++) {
      const t0 = cuts[k], t1 = cuts[k + 1]
      if (t1 - t0 < 1e-6) continue
      out.push([
        [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
        [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
      ])
    }
  }
  return out
}

const samePoint = (a: Vec2, b: Vec2, eps = 0.06) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps

function stitch(segments: Array<[Vec2, Vec2]>): Vec2[][] {
  const loops: Vec2[][] = []
  const used = new Array(segments.length).fill(false)
  for (let start = 0; start < segments.length; start++) {
    if (used[start]) continue
    const loop: Vec2[] = []
    let cur = start
    let guard = 0
    const first = segments[start][0]
    while (guard++ < segments.length + 4) {
      used[cur] = true
      const [a, b] = segments[cur]
      loop.push(a)
      if (samePoint(b, first, 0.08)) break
      let best = -1
      let bestScore = Infinity
      const inX = b[0] - a[0], inZ = b[1] - a[1]
      const inLen = Math.hypot(inX, inZ) || 1
      for (let k = 0; k < segments.length; k++) {
        if (used[k]) continue
        if (!samePoint(segments[k][0], b, 0.1)) continue
        const dx = segments[k][1][0] - segments[k][0][0]
        const dz = segments[k][1][1] - segments[k][0][1]
        const l = Math.hypot(dx, dz) || 1
        const score = -((inX * dx + inZ * dz) / (inLen * l))
        if (score < bestScore) { bestScore = score; best = k }
      }
      if (best < 0) break
      cur = best
    }
    if (loop.length >= 3) loops.push(loop)
  }
  return loops
}

/**
 * 多边形布尔运算（单个主轮廓结果；若结果分离为多块，只返回面积最大的一块；内孔忽略）。
 * 适用于凹多边形；边界重合的退化情况按包含关系处理。
 */
export function polygonBoolean(aInput: Vec2[], bInput: Vec2[], op: PolygonOp): Vec2[] {
  const a = cleanPolygon(signedArea(aInput) < 0 ? [...aInput].reverse() : aInput, 0.01)
  const b = cleanPolygon(signedArea(bInput) < 0 ? [...bInput].reverse() : bInput, 0.01)
  if (a.length < 3 || b.length < 3) {
    if (op === 'difference') return a.length >= 3 ? a : []
    if (op === 'intersection') return []
    return a.length >= 3 ? a : b.length >= 3 ? b : []
  }
  const { aTs, bTs } = collectSplits(a, b)
  const hasCross = aTs.some((t) => t.length > 0) || bTs.some((t) => t.length > 0)
  const containment = (): Vec2[] => {
    const aInB = pointInPolygon(a[0], b)
    if (aInB) return op === 'union' ? b : op === 'intersection' ? a : []
    if (pointInPolygon(b[0], a)) return op === 'union' ? a : op === 'intersection' ? b : a
    return op === 'difference' ? a : []
  }
  if (!hasCross) return containment()
  const aSegs = subSegments(a, aTs)
  const bSegs = subSegments(b, bTs)
  const kept: Array<[Vec2, Vec2]> = []
  for (const s of aSegs) {
    const mid: Vec2 = [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2]
    const inside = pointInPolygon(mid, b)
    if (op === 'union' ? !inside : op === 'intersection' ? inside : !inside) kept.push(s)
  }
  for (const s of bSegs) {
    const mid: Vec2 = [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2]
    const inside = pointInPolygon(mid, a)
    if (op === 'difference') {
      if (inside) kept.push([s[1], s[0]])
    } else if (op === 'union' ? !inside : inside) {
      kept.push(s)
    }
  }
  const loops = stitch(kept).filter((l) => l.length >= 3 && polygonArea(l) > 1)
  if (!loops.length) return containment()
  loops.sort((x, y) => polygonArea(y) - polygonArea(x))
  return loops[0]
}

// ---------- 多边形偏移 ----------

function removeLoops(poly: Vec2[], maxIter = 60): Vec2[] {
  let pts = poly.slice()
  for (let iter = 0; iter < maxIter; iter++) {
    const n = pts.length
    if (n < 3) return []
    let found = false
    outer: for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue
        const hit = segmentIntersection(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])
        if (!hit) continue
        const loopA: Vec2[] = [hit.point, ...pts.slice(i + 1, j + 1)]
        const loopB: Vec2[] = [hit.point, ...pts.slice(j + 1), ...pts.slice(0, i + 1)]
        pts = polygonArea(loopA) >= polygonArea(loopB) ? loopA : loopB
        found = true
        break outer
      }
    }
    if (!found) break
  }
  return pts
}

/**
 * 多边形等距偏移（斜接 + 自交环清理）。
 * delta > 0 向外偏移，delta < 0 向内偏移；内缩至塌陷或翻转时返回 []。
 */
export function offsetPolygon(pointsInput: Vec2[], delta: number): Vec2[] {
  const base = cleanPolygon(pointsInput, 0.01)
  const n = base.length
  if (n < 3) return []
  if (Math.abs(delta) < 1e-6) return base
  const poly = signedArea(base) < 0 ? [...base].reverse() : base
  const edges = poly.map((a, i) => {
    const b = poly[(i + 1) % n]
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const len = Math.hypot(dx, dy) || 1
    return { a, b, nx: dy / len, ny: -dx / len, dx, dy }
  })
  const out: Vec2[] = []
  const maxMiter = Math.abs(delta) * 8
  for (let i = 0; i < n; i++) {
    const ePrev = edges[mod(i - 1, n)], eCur = edges[i]
    const p1: Vec2 = [ePrev.a[0] + ePrev.nx * delta, ePrev.a[1] + ePrev.ny * delta]
    const p2: Vec2 = [eCur.a[0] + eCur.nx * delta, eCur.a[1] + eCur.ny * delta]
    const den = ePrev.dx * eCur.dy - ePrev.dy * eCur.dx
    let vertex: Vec2
    if (Math.abs(den) < 1e-9) {
      vertex = p2
    } else {
      const t = ((p2[0] - p1[0]) * eCur.dy - (p2[1] - p1[1]) * eCur.dx) / den
      vertex = [p1[0] + ePrev.dx * t, p1[1] + ePrev.dy * t]
    }
    const vx = vertex[0] - poly[i][0], vy = vertex[1] - poly[i][1]
    const vl = Math.hypot(vx, vy)
    if (vl > maxMiter) vertex = [poly[i][0] + (vx / vl) * maxMiter, poly[i][1] + (vy / vl) * maxMiter]
    out.push(vertex)
  }
  let cleaned = removeLoops(out)
  cleaned = cleanPolygon(cleaned, 0.01)
  if (cleaned.length < 3) return []
  if (signedArea(cleaned) <= 0) return []
  return cleaned
}

/** 带圆弧/曲线边的轮廓偏移：先展平后做多边形偏移，返回偏移后的多边形顶点 */
export function offsetContour(points: Vec2[], segs: ContourSeg[] | undefined, delta: number): Vec2[] {
  return offsetPolygon(flattenContour(points, segs, 12), delta)
}

/**
 * 圆弧条带（弧形板/弧形门板平面轮廓）：沿弦 a→b 的圆弧，向外偏移 outwardOffset 起、
 * 宽度 width（mm）的弧形条带多边形（逆时针）。outwardOffset 可为负（内嵌）。
 */
export function arcBand(a: Vec2, b: Vec2, bulge: number, outwardOffset: number, width: number, steps = 16): Vec2[] {
  const g = arcGeom(a, b, bulge)
  if (g.radius <= 0) {
    // 退化：按直线条带处理
    const dx = b[0] - a[0], dz = b[1] - a[1]
    const len = Math.hypot(dx, dz) || 1
    const nx = dz / len, nz = -dx / len
    return [
      [a[0] + nx * outwardOffset, a[1] + nz * outwardOffset],
      [b[0] + nx * outwardOffset, b[1] + nz * outwardOffset],
      [b[0] + nx * (outwardOffset - width), b[1] + nz * (outwardOffset - width)],
      [a[0] + nx * (outwardOffset - width), a[1] + nz * (outwardOffset - width)],
    ]
  }
  const k = g.sign
  const rOut = Math.max(1, g.radius + k * outwardOffset)
  const rIn = Math.max(1, g.radius + k * (outwardOffset - width))
  const vax = a[0] - g.center[0], vaz = a[1] - g.center[1]
  const sweep = k * g.theta
  const outer: Vec2[] = []
  const inner: Vec2[] = []
  for (let i = 0; i <= steps; i++) {
    const phi = sweep * (i / steps)
    const cs = Math.cos(phi), sn = Math.sin(phi)
    const rx = vax * cs - vaz * sn
    const rz = vax * sn + vaz * cs
    const l = Math.hypot(rx, rz) || 1
    outer.push([g.center[0] + (rx / l) * rOut, g.center[1] + (rz / l) * rOut])
    inner.push([g.center[0] + (rx / l) * rIn, g.center[1] + (rz / l) * rIn])
  }
  const band = [...outer, ...inner.reverse()]
  return signedArea(band) < 0 ? band.reverse() : band
}

// ---------- 三角剖分（耳切法，支持凹多边形） ----------

function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1])
  const d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1])
  const d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1])
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0
  return !(hasNeg && hasPos)
}

/** 耳切法三角剖分：返回顶点索引三元组（对 cleanPolygon 后的多边形） */
export function earClip(points: Vec2[]): number[] {
  const n = points.length
  if (n < 3) return []
  let idx = Array.from({ length: n }, (_, i) => i)
  if (signedArea(points) < 0) idx.reverse()
  const tris: number[] = []
  let guard = 0
  const maxGuard = n * n * 2 + 16
  while (idx.length > 3 && guard++ < maxGuard) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[mod(i - 1, idx.length)], ib = idx[i], ic = idx[(i + 1) % idx.length]
      const a = points[ia], b = points[ib], c = points[ic]
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      if (cross <= 1e-7) continue
      let ear = true
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue
        if (pointInTriangle(points[j], a, b, c)) { ear = false; break }
      }
      if (!ear) continue
      tris.push(ia, ib, ic)
      idx.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) break
  }
  if (idx.length === 3) tris.push(idx[0], idx[1], idx[2])
  return tris
}

/** 轮廓三角剖分（展平 → 去冗余 → 耳切），返回展平多边形上的顶点索引三元组 */
export function triangulateContour(points: Vec2[], segs?: ContourSeg[], steps = 12): { flat: Vec2[]; indices: number[] } {
  const flat = cleanPolygon(flattenContour(points, segs, steps), 0.05)
  return { flat, indices: earClip(flat) }
}

/** 三角剖分面积（校验用：应等于多边形面积） */
export function triangulatedArea(flat: Vec2[], indices: number[]): number {
  let s = 0
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = flat[indices[i]], b = flat[indices[i + 1]], c = flat[indices[i + 2]]
    s += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
  }
  return s
}

// ---------- 参数化编辑 ----------

export function toEditable(points: Vec2[], segs?: ContourSeg[]): EditableContour {
  return { points: points.map((p) => [p[0], p[1]] as Vec2), segs: normalizeSegs(points, segs) }
}

export function moveNode(points: Vec2[], segs: ContourSeg[] | undefined, index: number, point: Vec2): EditableContour {
  const c = toEditable(points, segs)
  if (index < 0 || index >= c.points.length) return c
  c.points[index] = [point[0], point[1]]
  return c
}

export function insertNode(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number, at?: Vec2): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  if (n < 2) return c
  const i = mod(Math.round(edgeIndex), n)
  const a = c.points[i], b = c.points[(i + 1) % n]
  const seg = c.segs[i]
  if (seg.type === 'arc' && !at) {
    const bulge = seg.bulge as number
    const g = arcGeom(a, b, bulge)
    const mid = arcPoints(a, b, bulge, 2)[0] ?? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const half = g.radius * (1 - Math.cos(g.theta / 4)) * g.sign
    c.points.splice(i + 1, 0, mid)
    c.segs.splice(i, 1, { type: 'arc', bulge: half }, { type: 'arc', bulge: half })
    return c
  }
  if (seg.type === 'curve' && !at) {
    const ctrl = seg.ctrl as Vec2
    const p = curveControl(a, b, ctrl)
    const mid: Vec2 = [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]
    const pL: Vec2 = [(a[0] + p[0]) / 2, (a[1] + p[1]) / 2]
    const pR: Vec2 = [(p[0] + b[0]) / 2, (p[1] + b[1]) / 2]
    const ctrlL: Vec2 = [pL[0] - (a[0] + mid[0]) / 2, pL[1] - (a[1] + mid[1]) / 2]
    const ctrlR: Vec2 = [pR[0] - (mid[0] + b[0]) / 2, pR[1] - (mid[1] + b[1]) / 2]
    c.points.splice(i + 1, 0, mid)
    c.segs.splice(i, 1, { type: 'curve', ctrl: ctrlL }, { type: 'curve', ctrl: ctrlR })
    return c
  }
  const p: Vec2 = at ? [at[0], at[1]] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  c.points.splice(i + 1, 0, p)
  c.segs.splice(i, 1, {}, {})
  return c
}

export function removeNodeAt(points: Vec2[], segs: ContourSeg[] | undefined, index: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  if (n <= 3 || index < 0 || index >= n) return c
  const prevEdge = mod(index - 1, n)
  const before = c.segs[prevEdge], after = c.segs[index]
  c.points.splice(index, 1)
  c.segs.splice(index, 1)
  c.segs[prevEdge] = before.type === 'arc' && after.type === 'arc'
    ? { type: 'arc', bulge: (before.bulge as number) + (after.bulge as number) }
    : {}
  return c
}

/** 修改第 edgeIndex 条边的起点节点位置（用于整体移动边）——等价于移动节点 i */
export function setEdgeLength(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number, length: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  if (n < 2) return c
  const i = mod(Math.round(edgeIndex), n)
  const a = c.points[i], b = c.points[(i + 1) % n]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  const L = Math.max(1, length)
  const dx = len > 1e-6 ? (b[0] - a[0]) / len : 1
  const dz = len > 1e-6 ? (b[1] - a[1]) / len : 0
  c.points[(i + 1) % n] = [a[0] + dx * L, a[1] + dz * L]
  return c
}

/** 修改第 edgeIndex 条边的方向角（度，绝对角度：x 正向 0°，z 正向 90°），保持边长不变 */
export function setEdgeAngle(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number, angleDeg: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  if (n < 2) return c
  const i = mod(Math.round(edgeIndex), n)
  const a = c.points[i], b = c.points[(i + 1) % n]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const rad = angleDeg * DEG
  c.points[(i + 1) % n] = [a[0] + Math.cos(rad) * len, a[1] + Math.sin(rad) * len]
  return c
}

/** 设置内角（度）：调整该节点出发的下一条边方向，保持该边长不变 */
export function setInteriorAngle(points: Vec2[], segs: ContourSeg[] | undefined, vertexIndex: number, interiorDeg: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  if (n < 3) return c
  const i = mod(Math.round(vertexIndex), n)
  const flat = flattenContour(c.points, c.segs, 8)
  const winding = signedArea(flat) >= 0 ? 1 : -1
  const prev = c.points[mod(i - 1, n)]
  const cur = c.points[i]
  const next = c.points[(i + 1) % n]
  const prevAngle = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]) / DEG
  const len = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1
  const interior = Math.min(359, Math.max(1, interiorDeg))
  const turn = winding * (180 - interior)
  const rad = (prevAngle + turn) * DEG
  c.points[(i + 1) % n] = [cur[0] + Math.cos(rad) * len, cur[1] + Math.sin(rad) * len]
  return c
}

export function makeEdgeHorizontal(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  const i = mod(Math.round(edgeIndex), n)
  const a = c.points[i], b = c.points[(i + 1) % n]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const dir = b[0] >= a[0] ? 1 : -1
  c.points[(i + 1) % n] = [a[0] + dir * len, a[1]]
  return c
}

export function makeEdgeVertical(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  const i = mod(Math.round(edgeIndex), n)
  const a = c.points[i], b = c.points[(i + 1) % n]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const dir = b[1] >= a[1] ? 1 : -1
  c.points[(i + 1) % n] = [a[0], a[1] + dir * len]
  return c
}

/** 令第 edgeIndex 条边与上一条边垂直（取与当前方向更接近的一侧），保持边长 */
export function makeEdgePerpendicular(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number): EditableContour {
  const c = toEditable(points, segs)
  const n = c.points.length
  if (n < 3) return c
  const i = mod(Math.round(edgeIndex), n)
  const prev = c.points[mod(i - 1, n)], cur = c.points[i], next = c.points[(i + 1) % n]
  const prevAngle = Math.atan2(cur[1] - prev[1], cur[0] - prev[0])
  const curAngle = Math.atan2(next[1] - cur[1], next[0] - cur[0])
  const len = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1
  const c1 = prevAngle + Math.PI / 2, c2 = prevAngle - Math.PI / 2
  const diff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
  const target = diff(c1, curAngle) <= diff(c2, curAngle) ? c1 : c2
  c.points[(i + 1) % n] = [cur[0] + Math.cos(target) * len, cur[1] + Math.sin(target) * len]
  return c
}

export function setEdgeLine(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number): EditableContour {
  const c = toEditable(points, segs)
  const i = mod(Math.round(edgeIndex), c.points.length)
  c.segs[i] = {}
  return c
}

export function setEdgeArc(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number, bulge: number): EditableContour {
  const c = toEditable(points, segs)
  const i = mod(Math.round(edgeIndex), c.points.length)
  const a = c.points[i], b = c.points[(i + 1) % c.points.length]
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1])
  const h = Math.max(-chord * 0.95, Math.min(chord * 0.95, bulge))
  c.segs[i] = Math.abs(h) >= 0.05 ? { type: 'arc', bulge: h } : {}
  return c
}

export function setEdgeCurve(points: Vec2[], segs: ContourSeg[] | undefined, edgeIndex: number, ctrl: Vec2): EditableContour {
  const c = toEditable(points, segs)
  const i = mod(Math.round(edgeIndex), c.points.length)
  c.segs[i] = Math.hypot(ctrl[0], ctrl[1]) >= 0.05 ? { type: 'curve', ctrl: [ctrl[0], ctrl[1]] } : {}
  return c
}

export function translateContour(points: Vec2[], dx: number, dz: number): Vec2[] {
  return points.map(([x, z]) => [x + dx, z + dz] as Vec2)
}

/** 反转轮廓方向（同时翻转弧高与控制点偏移，保持几何形状不变） */
export function reverseContour(points: Vec2[], segs?: ContourSeg[]): EditableContour {
  const n = points.length
  const ss = normalizeSegs(points, segs)
  if (n === 0) return { points: [], segs: [] }
  const pts: Vec2[] = points.map((p) => [p[0], p[1]] as Vec2).reverse()
  const out: ContourSeg[] = []
  for (let j = 0; j < n; j++) {
    const old = ss[mod(n - 2 - j, n)]
    if (old.type === 'arc') out.push({ type: 'arc', bulge: -(old.bulge as number) })
    else if (old.type === 'curve') out.push({ type: 'curve', ctrl: [-(old.ctrl![0]), -(old.ctrl![1])] })
    else out.push({})
  }
  return { points: pts, segs: out }
}

/** 保证轮廓为逆时针（正面积）；若原本顺时针则反转并同步曲线参数 */
export function ensureContourCCW(points: Vec2[], segs?: ContourSeg[]): EditableContour {
  const flat = flattenContour(points, normalizeSegs(points, segs), 8)
  if (signedArea(flat) < 0) return reverseContour(points, segs)
  return toEditable(points, segs)
}

/** 网格吸附点 */
export function snapPoint(p: Vec2, gridStep: number): Vec2 {
  if (!gridStep || gridStep <= 0) return [p[0], p[1]]
  return [Math.round(p[0] / gridStep) * gridStep, Math.round(p[1] / gridStep) * gridStep]
}

/** 角度吸附：保持与 origin 的距离，把方向吸附到 stepDeg 的整数倍 */
export function snapAnglePoint(origin: Vec2, p: Vec2, stepDeg: number): Vec2 {
  if (!stepDeg || stepDeg <= 0) return [p[0], p[1]]
  const dx = p[0] - origin[0], dz = p[1] - origin[1]
  const len = Math.hypot(dx, dz)
  if (len < 1e-6) return [p[0], p[1]]
  const step = stepDeg * DEG
  const ang = Math.round(Math.atan2(dz, dx) / step) * step
  return [origin[0] + Math.cos(ang) * len, origin[1] + Math.sin(ang) * len]
}

/** 拖动节点时的吸附：优先网格吸附；未开网格时按相对参考节点的角度吸附；都关闭则完全自由 */
export function snapDragPoint(origin: Vec2 | null, p: Vec2, gridStep: number, angleStepDeg: number): Vec2 {
  if (gridStep > 0) return snapPoint(p, gridStep)
  if (origin && angleStepDeg > 0) return snapAnglePoint(origin, p, angleStepDeg)
  return [p[0], p[1]]
}
