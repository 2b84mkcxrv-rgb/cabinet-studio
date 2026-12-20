import type { CabinetShape, Vec2 } from '../types'

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function rectOutline(w: number, d: number): Vec2[] {
  return [
    [0, 0],
    [w, 0],
    [w, d],
    [0, d],
  ]
}

/** 根据形状类型与柜体尺寸生成真实轮廓多边形（x: 左→右, z: 后→前，单位 mm） */
function num(value: number | string | undefined, fallback: number): number {
  const v = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(v) ? v : fallback
}

export function shapeOutline(shape: CabinetShape, w: number, d: number, params: Record<string, number | string> = {}): Vec2[] {
  const arm = clamp(num(params.arm, Math.min(w, d) * 0.42), 80, Math.min(w, d) * 0.6)
  const bevel = clamp(num(params.bevel, Math.min(w, d) * 0.35), 40, Math.min(w, d) * 0.6)
  const bulge = clamp(num(params.bulge, Math.min(w, d) * 0.22), 0, Math.min(w, d) * 0.5)

  switch (shape) {
    case 'L':
      return [
        [0, 0],
        [w, 0],
        [w, arm],
        [arm, arm],
        [arm, d],
        [0, d],
      ]
    case 'U':
      return [
        [0, 0],
        [w, 0],
        [w, d],
        [w - arm, d],
        [w - arm, arm],
        [arm, arm],
        [arm, d],
        [0, d],
      ]
    case 'corner':
      return [
        [0, 0],
        [w, 0],
        [w, arm],
        [arm, arm],
        [arm, d],
        [0, d],
      ]
    case 'trapezoid': {
      const inset = clamp(num(params.inset, Math.min(w, d) * 0.25), 0, w * 0.45)
      return [
        [0, 0],
        [w, 0],
        [w - inset, d],
        [inset, d],
      ]
    }
    case 'bevel':
      return [
        [0, 0],
        [w, 0],
        [w, d],
        [bevel, d],
        [0, d - bevel],
      ]
    case 'arc': {
      const pts: Vec2[] = [
        [0, 0],
        [w, 0],
        [w, d],
      ]
      const steps = 16
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        pts.push([w * (1 - t), d + bulge * Math.sin(Math.PI * t)])
      }
      return pts
    }
    case 'polygon':
      return [
        [0, 0],
        [w * 0.72, 0],
        [w, d * 0.28],
        [w, d],
        [w * 0.28, d],
        [0, d * 0.72],
      ]
    case 'irregular':
      return [
        [0, 0],
        [w * 0.62, 0],
        [w, d * 0.2],
        [w * 0.88, d * 0.78],
        [w * 0.45, d],
        [0, d * 0.85],
      ]
    case 'slopedTop':
    case 'custom':
    case 'oneLine':
    default:
      return rectOutline(w, d)
  }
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
