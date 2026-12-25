import type { CabinetShape, ContourSeg, Vec2 } from '../types'
import { flattenContour } from './contour'

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function rectOutline(w: number, d: number): Vec2[] {
  return [
    [0, 0],
    [w, 0],
    [w, d],
    [0, d],
  ]
}

function num(value: number | string | undefined, fallback: number): number {
  const v = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(v) ? v : fallback
}

export interface ShapeContour {
  /** 参数化节点（角点/转折点） */
  points: Vec2[]
  /** 每条边的曲线参数（与 points 等长；缺省边为直线） */
  segs: ContourSeg[]
}

const NO_SEGS = (n: number): ContourSeg[] => Array.from({ length: n }, () => ({}))

/**
 * 生成形状的参数化轮廓：节点 + 边曲线参数（圆弧/曲线）。
 * 坐标：x 左→右 0..w，z 后→前 0..d，逆时针（正面积）。
 * 支持：
 * - 凹形 concave：notchSide=front/back/left/right，notch 深度，notchWidth 宽度（内凹多边形/凹角/多转折）
 * - 斜角 bevel：bevelSide=left/right/both/multi，bevel 尺寸，bevel2 第二段尺寸（多段斜边）
 * - 梯形 trapezoid：inset / insetLeft / insetRight（前窄/前宽/不对称；负值为前端加宽）
 * - 弧形 arc：arcMode=convex/concave/semi/quarter/multi/lineArc，bulge 弧高，bulge2 第二段弧高
 * - 多边形 polygon：sides 边数（3~24 任意边数，缺省六边形切角）、rotation 旋转角、irregular 不规则
 * - 不规则 irregular：variant=concave 为不规则凹形
 * - L / U / corner / oneLine / slopedTop / custom(矩形)
 */
export function shapeContour(shape: CabinetShape, w: number, d: number, params: Record<string, number | string> = {}): ShapeContour {
  const arm = clamp(num(params.arm, Math.min(w, d) * 0.42), 80, Math.min(w, d) * 0.6)
  const bevelRaw = clamp(num(params.bevel, Math.min(w, d) * 0.35), 40, Math.min(w, d) * 0.6)
  const bulgeRaw = num(params.bulge, Math.min(w, d) * 0.22)
  const bulge = clamp(Math.abs(bulgeRaw) || Math.min(w, d) * 0.22, 0, Math.min(w, d) * 0.8)

  switch (shape) {
    case 'L':
    case 'corner': {
      const points: Vec2[] = [
        [0, 0], [w, 0], [w, arm], [arm, arm], [arm, d], [0, d],
      ]
      return { points, segs: NO_SEGS(points.length) }
    }
    case 'U': {
      const points: Vec2[] = [
        [0, 0], [w, 0], [w, d], [w - arm, d], [w - arm, arm], [arm, arm], [arm, d], [0, d],
      ]
      return { points, segs: NO_SEGS(points.length) }
    }
    case 'concave': {
      const side = String(params.notchSide ?? 'front')
      const nw = clamp(num(params.notchWidth, w * 0.45), Math.min(40, w * 0.1), Math.max(40, w * 0.85))
      const nd = clamp(num(params.notch, Math.min(w, d) * 0.45), Math.min(40, d * 0.1), Math.max(40, d * 0.85))
      let points: Vec2[]
      if (side === 'back') {
        points = [
          [0, 0], [(w - nw) / 2, 0], [(w - nw) / 2, nd], [(w + nw) / 2, nd], [(w + nw) / 2, 0],
          [w, 0], [w, d], [0, d],
        ]
      } else if (side === 'left') {
        points = [
          [0, 0], [w, 0], [w, d], [0, d], [0, (d + nd) / 2], [nw, (d + nd) / 2], [nw, (d - nd) / 2], [0, (d - nd) / 2],
        ]
      } else if (side === 'right') {
        points = [
          [0, 0], [w, 0], [w, (d - nd) / 2], [w - nw, (d - nd) / 2], [w - nw, (d + nd) / 2], [w, (d + nd) / 2], [w, d], [0, d],
        ]
      } else {
        points = [
          [0, 0], [w, 0], [w, d], [(w + nw) / 2, d], [(w + nw) / 2, d - nd], [(w - nw) / 2, d - nd], [(w - nw) / 2, d], [0, d],
        ]
      }
      return { points, segs: NO_SEGS(points.length) }
    }
    case 'trapezoid': {
      const baseInset = clamp(num(params.inset, Math.min(w, d) * 0.25), -w * 0.35, w * 0.45)
      let iL = clamp(num(params.insetLeft, baseInset), -w * 0.38, w * 0.46)
      let iR = clamp(num(params.insetRight, baseInset), -w * 0.38, w * 0.46)
      // 保证前端宽度仍然有效
      const frontW = w - iL - iR
      if (frontW < 40) {
        const k = 40 / Math.max(1, frontW)
        iL *= k
        iR *= k
      }
      const points: Vec2[] = [[0, 0], [w, 0], [w - iR, d], [iL, d]]
      return { points, segs: NO_SEGS(4) }
    }
    case 'bevel': {
      const side = String(params.bevelSide ?? 'left')
      const b = bevelRaw
      if (side === 'right') {
        return { points: [[0, 0], [w, 0], [w, d - b], [w - b, d], [0, d]], segs: NO_SEGS(5) }
      }
      if (side === 'both') {
        return { points: [[0, 0], [w, 0], [w, d - b], [w - b, d], [b, d], [0, d - b]], segs: NO_SEGS(6) }
      }
      if (side === 'multi') {
        const bm = clamp(num(params.bevel2, b), 40, Math.min(w, d) * 0.5)
        const x1 = Math.min(w - 10, bm * 1.7)
        return {
          points: [[0, 0], [w, 0], [w, d], [x1, d], [bm * 0.6, d - bm * 0.9], [0, d - bm * 1.7]],
          segs: NO_SEGS(6),
        }
      }
      return { points: [[0, 0], [w, 0], [w, d], [b, d], [0, d - b]], segs: NO_SEGS(5) }
    }
    case 'arc': {
      const mode = String(params.arcMode ?? (bulgeRaw < 0 ? 'concave' : 'convex'))
      const b = bulge
      if (mode === 'concave') {
        return { points: rectOutline(w, d), segs: [{}, {}, { type: 'arc', bulge: -b }, {}] }
      }
      if (mode === 'semi') {
        // 半圆：前边为直径 w 的半圆弧外凸
        return { points: rectOutline(w, d), segs: [{}, {}, { type: 'arc', bulge: w / 2 }, {}] }
      }
      if (mode === 'quarter') {
        // 四分之一圆：半径 R=min(w,d)，圆心在 (0,0)，两条直边 + 一条 90° 圆弧
        const R = Math.min(w, d)
        return {
          points: [[0, 0], [R, 0], [0, R]],
          segs: [{}, { type: 'arc', bulge: R * (1 - Math.SQRT1_2) }, {}],
        }
      }
      if (mode === 'multi') {
        const b2 = clamp(num(params.bulge2, b * 0.6), 1, Math.min(w, d) * 0.8)
        return {
          points: [[0, 0], [w, 0], [w, d], [w / 2, d], [0, d]],
          segs: [{}, {}, { type: 'arc', bulge: b }, { type: 'arc', bulge: b2 }, {}],
        }
      }
      if (mode === 'lineArc') {
        const split = clamp(num(params.arcSplit, w * 0.45), w * 0.15, w * 0.85)
        return {
          points: [[0, 0], [w, 0], [w, d], [split, d], [0, d]],
          segs: [{}, {}, {}, { type: 'arc', bulge: b }, {}],
        }
      }
      return { points: rectOutline(w, d), segs: [{}, {}, { type: 'arc', bulge: b }, {}] }
    }
    case 'polygon': {
      const sidesRaw = num(params.sides, 0)
      if (sidesRaw >= 3) {
        const n = clamp(Math.round(sidesRaw), 3, 24)
        const rot = (num(params.rotation, 0) * Math.PI) / 180
        const start = -Math.PI / 2 + rot
        const irregular = num(params.irregular, 0) !== 0
        const ks = [1, 0.82, 1.06, 0.9, 1.04, 0.86, 0.96, 0.8, 1.05, 0.88, 1.02, 0.92]
        const points: Vec2[] = Array.from({ length: n }, (_, i) => {
          const ang = start + (i * 2 * Math.PI) / n
          const k = irregular ? ks[i % ks.length] : 1
          return [w / 2 + (w / 2) * k * Math.cos(ang), d / 2 + (d / 2) * k * Math.sin(ang)] as Vec2
        })
        return { points, segs: NO_SEGS(n) }
      }
      const points: Vec2[] = [
        [0, 0], [w * 0.72, 0], [w, d * 0.28], [w, d], [w * 0.28, d], [0, d * 0.72],
      ]
      return { points, segs: NO_SEGS(6) }
    }
    case 'irregular': {
      if (String(params.variant ?? '') === 'concave') {
        const points: Vec2[] = [
          [0, 0], [w * 0.62, 0], [w, d * 0.2], [w * 0.88, d * 0.78], [w * 0.6, d * 0.62], [w * 0.42, d], [0, d * 0.85],
        ]
        return { points, segs: NO_SEGS(points.length) }
      }
      const points: Vec2[] = [
        [0, 0], [w * 0.62, 0], [w, d * 0.2], [w * 0.88, d * 0.78], [w * 0.45, d], [0, d * 0.85],
      ]
      return { points, segs: NO_SEGS(6) }
    }
    case 'slopedTop':
    case 'custom':
    case 'oneLine':
    default:
      return { points: rectOutline(w, d), segs: NO_SEGS(4) }
  }
}

/** 根据形状类型与柜体尺寸生成真实轮廓多边形（展平圆弧/曲线后的坐标；x: 左→右, z: 后→前，单位 mm） */
export function shapeOutline(shape: CabinetShape, w: number, d: number, params: Record<string, number | string> = {}): Vec2[] {
  const c = shapeContour(shape, w, d, params)
  return flattenContour(c.points, c.segs, 16)
}

/** 判断轮廓是否为轴对齐矩形（用于区分矩形柜体与异形柜体） */
export function isAxisAlignedRect(poly: Vec2[]): boolean {
  if (poly.length !== 4) return false
  const xs = new Set(poly.map((p) => Math.round(p[0])))
  const zs = new Set(poly.map((p) => Math.round(p[1])))
  return xs.size === 2 && zs.size === 2
}

export function edgeLength(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1])
}

/** 多边形有向面积，用于判定绕向 */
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

/** 边的外法线（假设多边形为逆时针绕向；若为顺时针则取反） */
export function outwardNormal(a: Vec2, b: Vec2, cw: boolean): Vec2 {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz) || 1
  const n: Vec2 = [dz / len, -dx / len]
  return cw ? [-n[0], -n[1]] : n
}

export function ensureCCW(poly: Vec2[]): Vec2[] {
  return signedArea(poly) < 0 ? [...poly].reverse() : [...poly]
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0]
    const zi = poly[i][1]
    const xj = poly[j][0]
    const zj = poly[j][1]
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

export function outlineBounds(poly: Vec2[]) {
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (const [x, z] of poly) {
    minX = Math.min(minX, x)
    minZ = Math.min(minZ, z)
    maxX = Math.max(maxX, x)
    maxZ = Math.max(maxZ, z)
  }
  return { minX, minZ, maxX, maxZ, width: maxX - minX, depth: maxZ - minZ }
}

export function moveVertex(poly: Vec2[], index: number, point: Vec2, minX = 0, minZ = 0): Vec2[] {
  const next = poly.map((p) => [...p] as Vec2)
  next[index] = [clamp(point[0], minX, 100000), clamp(point[1], minZ, 100000)]
  return next
}

export function addVertex(poly: Vec2[], index: number): Vec2[] {
  const next = poly.map((p) => [...p] as Vec2)
  const a = next[index]
  const b = next[(index + 1) % next.length]
  next.splice(index + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
  return next
}

export function removeVertex(poly: Vec2[], index: number): Vec2[] {
  if (poly.length <= 3) return poly
  return poly.filter((_, i) => i !== index)
}

export function snap(value: number, step: number): number {
  if (!step || step <= 0) return value
  return Math.round(value / step) * step
}

export function mmToM(v: number): number {
  return v / 1000
}
