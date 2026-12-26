import type { ContourSeg, Vec2 } from '../types'
import { ensureContourCCW, type EditableContour } from './contour'

/**
 * 笔触识别（异形轮廓编辑器 / 板件笔触编辑共用）：
 * 统一为 2D 点位（单位 mm），自动识别为 标准直线 / 标准圆弧 / 整圆。
 * 识别不出来返回 null，由界面提示重画或手动指定，绝不静默生成近似假形状。
 */
export type StrokeRec =
  | { kind: 'line' }
  | { kind: 'arc'; bulge: number }
  | { kind: 'circle'; cx: number; cz: number; r: number; sweep: number }

/** Kasa 最小二乘圆拟合：返回圆心、半径与径向均方根残差 */
export function fitCircle(pts: Vec2[]): { cx: number; cz: number; r: number; rms: number } | null {
  const n = pts.length
  if (n < 4) return null
  let mx = 0, mz = 0
  for (const p of pts) { mx += p[0]; mz += p[1] }
  mx /= n; mz /= n
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0
  for (const p of pts) {
    const u = p[0] - mx, v = p[1] - mz
    suu += u * u; suv += u * v; svv += v * v
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u
  }
  const det = suu * svv - suv * suv
  if (Math.abs(det) < 1e-6) return null
  const uc = (0.5 * (suuu + suvv) * svv - 0.5 * (svvv + svuu) * suv) / det
  const vc = (0.5 * (svvv + svuu) * suu - 0.5 * (suuu + suvv) * suv) / det
  const cx = mx + uc, cz = mz + vc
  let r = 0, rms = 0
  for (const p of pts) r += Math.hypot(p[0] - cx, p[1] - cz)
  r /= n
  for (const p of pts) { const d = Math.hypot(p[0] - cx, p[1] - cz) - r; rms += d * d }
  rms = Math.sqrt(rms / n)
  return Number.isFinite(r) && r > 1 ? { cx, cz, r, rms } : null
}

/** 笔触识别：标准直线 / 标准圆弧 / 整圆；不是就返回 null，不静默生成假形状 */
export function recognizeStroke(ptsInput: Vec2[]): StrokeRec | null {
  const pts: Vec2[] = []
  for (const p of ptsInput) {
    const last = pts[pts.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 2) pts.push(p)
  }
  if (pts.length < 2) return null
  const a = pts[0], b = pts[pts.length - 1]
  let pathLen = 0
  for (let i = 1; i < pts.length; i++) pathLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  if (pathLen < 40) return null
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  const circle = fitCircle(pts)
  // 圆心角扫掠（带方向：逆时针为正）
  let sweep = 0
  if (circle) {
    for (let i = 1; i < pts.length; i++) {
      const a0 = Math.atan2(pts[i - 1][1] - circle.cz, pts[i - 1][0] - circle.cx)
      const a1 = Math.atan2(pts[i][1] - circle.cz, pts[i][0] - circle.cx)
      let d = a1 - a0
      while (d > Math.PI) d -= Math.PI * 2
      while (d < -Math.PI) d += Math.PI * 2
      sweep += d
    }
  }
  const closed = L <= Math.max(30, pathLen * 0.16)
  // 整圆：笔触首尾相接、绕行接近一周、圆拟合残差小
  if (circle && closed && Math.abs(sweep) > Math.PI * 1.45 && circle.rms <= Math.max(10, circle.r * 0.16)) {
    return { kind: 'circle', cx: circle.cx, cz: circle.cz, r: circle.r, sweep }
  }
  // 直线：所有点到弦的最大偏离足够小
  if (L > 1) {
    const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L
    let maxDev = 0
    for (const p of pts) maxDev = Math.max(maxDev, Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx))
    if (maxDev <= Math.max(9, L * 0.045)) return { kind: 'line' }
  }
  // 圆弧：拟合圆残差小、扫掠角在 12°~150° 之间（小弯弧按直线、太大接近整圆提示重画）
  if (circle && L > 1) {
    const absS = Math.abs(sweep)
    const rmsLimit = Math.max(9, circle.r * 0.13)
    if (circle.rms <= rmsLimit && absS >= 0.18 && absS <= Math.PI * 0.95) {
      const bulge = Math.tan(sweep / 4)
      if (Number.isFinite(bulge) && Math.abs(bulge) >= 0.02) return { kind: 'arc', bulge }
    }
  }
  return null
}

/** 把圆转成 4 段标准圆弧边（每段 90°，bulge=tan(22.5°)，保留圆心/半径/弧长信息） */
export function circleContour(cx: number, cz: number, r: number): EditableContour {
  const q = Math.round(r * 10) / 10
  // 轮廓边 bulge 约定为弧高（mm）：90° 圆弧弧高 = r·(1-cos45°)
  const b = Math.round(q * (1 - Math.SQRT1_2) * 10) / 10
  const pts: Vec2[] = [[cx + q, cz], [cx, cz + q], [cx - q, cz], [cx, cz - q]]
  const segs: ContourSeg[] = [{ type: 'arc', bulge: b }, { type: 'arc', bulge: b }, { type: 'arc', bulge: b }, { type: 'arc', bulge: b }]
  return ensureContourCCW(pts, segs)
}

/** 圆的多边形点集（n 边形，逆时针，起点在 +X 方向）；用于圆孔 / 圆片的实体轮廓 */
export function circlePolygon(cx: number, cz: number, r: number, n = 36): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2
    out.push([cx + Math.cos(t) * r, cz + Math.sin(t) * r])
  }
  return out
}

/** 笔触路径长度（mm） */
export function strokePathLength(pts: Vec2[]): number {
  let len = 0
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return len
}
