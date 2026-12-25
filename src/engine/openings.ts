import type { Door, DoorOpening, Vec2 } from '../types'
import { offsetPolygon, pointInPolygon, polygonArea, polygonsIntersect } from './contour'

/**
 * 门板开口 / 镂空几何（第四阶段）
 * 坐标约定：开口中心 (cx, cy) 相对门板中心（mm），X 向右、Y 向上（正面视图）；门板 shapePoints 同样以门板包围盒中心为原点。
 */
export type OpeningIssueCode = 'unsupported' | 'tooSmall' | 'outside' | 'overlap'

export interface OpeningIssue {
  code: OpeningIssueCode
  message: string
  openingId?: string
  openingName?: string
}

export const OPENING_KIND_LABELS: Record<DoorOpening['kind'], string> = {
  circle: '圆形开孔',
  rect: '矩形开孔',
  contour: '随轮廓镂空',
}

export const OPENING_FILL_LABELS: Record<NonNullable<DoorOpening['fill']>, string> = {
  hole: '通透镂空',
  glass: '镶嵌玻璃',
  same: '同色衬板',
}

/** 弧形 / 曲面门板不支持平面开口（按弧形工艺加工） */
export function isOpeningUnsupported(door: Door): boolean {
  return !!door.curved || door.extrudeAxis === 'y'
}

export function circlePolygon(cx: number, cy: number, r: number, steps = 40): Vec2[] {
  const out: Vec2[] = []
  const rr = Math.max(1, r)
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
  }
  return out
}

export function roundedRectPolygon(cx: number, cy: number, w: number, h: number, corner = 0, seg = 6): Vec2[] {
  const hw = Math.max(0.5, w) / 2
  const hh = Math.max(0.5, h) / 2
  const cr = Math.max(0, Math.min(corner, hw, hh))
  if (cr < 0.5) return [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]]
  const pts: Vec2[] = []
  const corners: Array<[number, number, number]> = [
    [cx + hw - cr, cy - hh + cr, -Math.PI / 2],
    [cx + hw - cr, cy + hh - cr, 0],
    [cx - hw + cr, cy + hh - cr, Math.PI / 2],
    [cx - hw + cr, cy - hh + cr, Math.PI],
  ]
  for (const [ox, oy, start] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = start + (i / seg) * (Math.PI / 2)
      pts.push([ox + Math.cos(a) * cr, oy + Math.sin(a) * cr])
    }
  }
  return pts
}

export function polygonPerimeter(poly: Vec2[]): number {
  if (poly.length < 2) return 0
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    s += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return s
}

/** 门板外轮廓（相对门板中心 / 包围盒中心的 2D 坐标；shapePoints 优先） */
export function doorFaceShape(door: Door): Vec2[] {
  if (door.shapePoints && door.shapePoints.length >= 3) return door.shapePoints
  const hw = Math.max(1, door.size[0]) / 2
  const hh = Math.max(1, door.size[1]) / 2
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]
}

/** 开口多边形（相对门板中心，mm） */
export function openingPolygonLocal(opening: DoorOpening, door: Door): Vec2[] | null {
  const { cx, cy } = opening
  if (opening.kind === 'circle') {
    return circlePolygon(cx, cy, Math.max(1, opening.r ?? 100))
  }
  if (opening.kind === 'rect') {
    const w = Math.max(1, opening.w ?? Math.min(400, door.size[0] * 0.6))
    const h = Math.max(1, opening.h ?? Math.min(500, door.size[1] * 0.5))
    return roundedRectPolygon(cx, cy, w, h, Math.max(0, opening.corner ?? 0))
  }
  // contour：随门板轮廓内缩镂空
  const inset = Math.max(1, opening.r ?? 60)
  if (door.shapePoints && door.shapePoints.length >= 3) {
    const inner = offsetPolygon(door.shapePoints, -inset)
    if (inner.length < 3) return null
    return inner.map(([x, y]) => [x + opening.cx, y + opening.cy] as Vec2)
  }
  const w = door.size[0] - 2 * inset
  const h = door.size[1] - 2 * inset
  if (w < 8 || h < 8) return null
  return roundedRectPolygon(cx, cy, w, h, Math.max(0, opening.corner ?? 0))
}

export interface OpeningSummary {
  /** 相对门板中心的多边形 */
  polygon: Vec2[] | null
  /** 相对门板正面左下角的多边形（生产 / 图纸坐标） */
  facePolygon: Vec2[] | null
  area: number
  perimeter: number
  valid: boolean
}

const MIN_OPENING_AREA = 400

export function openingSummary(opening: DoorOpening, door: Door): OpeningSummary {
  const polygon = openingPolygonLocal(opening, door)
  if (!polygon || polygon.length < 3) return { polygon: null, facePolygon: null, area: 0, perimeter: 0, valid: false }
  const outer = doorFaceShape(door)
  let minX = Infinity
  let minY = Infinity
  for (const [x, y] of outer) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
  }
  const area = polygonArea(polygon)
  const perimeter = polygonPerimeter(polygon)
  const facePolygon: Vec2[] = polygon.map(([x, y]) => [x - minX, y - minY] as Vec2)
  return { polygon, facePolygon, area, perimeter, valid: area >= MIN_OPENING_AREA }
}

/** 校验门板开口：弧形门板不支持、过小/内缩塌陷、超出范围、相互重叠 */
export function validateDoorOpenings(door: Door): OpeningIssue[] {
  const issues: OpeningIssue[] = []
  const ops = door.openings ?? []
  if (!ops.length) return issues
  if (isOpeningUnsupported(door)) {
    issues.push({ code: 'unsupported', message: '门板开口：弧形 / 曲面门板不支持平面开口，请按弧形门板工艺加工或删除开口' })
    return issues
  }
  const outer = doorFaceShape(door)
  const polys: Array<{ o: DoorOpening; label: string; poly: Vec2[] | null }> = []
  for (const o of ops) {
    const label = o.name || OPENING_KIND_LABELS[o.kind]
    const s = openingSummary(o, door)
    if (!s.polygon || !s.valid) {
      issues.push({ code: 'tooSmall', openingId: o.id, openingName: label, message: `门板开口「${label}」尺寸过小或内缩后塌陷，无法加工` })
      polys.push({ o, label, poly: null })
      continue
    }
    if (s.polygon.some((pt) => !pointInPolygon(pt, outer))) {
      issues.push({ code: 'outside', openingId: o.id, openingName: label, message: `门板开口「${label}」超出范围` })
    }
    polys.push({ o, label, poly: s.polygon })
  }
  for (let i = 0; i < polys.length; i++) {
    for (let j = i + 1; j < polys.length; j++) {
      const a = polys[i]
      const b = polys[j]
      if (!a.poly || !b.poly) continue
      if (polygonsIntersect(a.poly, b.poly)) {
        issues.push({
          code: 'overlap',
          openingId: b.o.id,
          openingName: b.label,
          message: `门板开口「${a.label}」与「${b.label}」相互重叠，请调整位置或尺寸`,
        })
      }
    }
  }
  return issues
}

/** 生成 3D 挤出用的孔洞多边形（无效 / 不支持的开口自动忽略） */
export function holePolygonsOf(door: Door): Vec2[][] {
  if (door.openings?.length && isOpeningUnsupported(door)) return []
  const out: Vec2[][] = []
  for (const o of door.openings ?? []) {
    const s = openingSummary(o, door)
    if (s.polygon && s.valid) out.push(s.polygon)
  }
  return out
}

/** 3D 几何用：带孔洞的门板外轮廓与孔洞 */
export function doorGeometryShape(door: Door): { outer: Vec2[]; holes: Vec2[][] } | null {
  const holes = holePolygonsOf(door)
  if (!holes.length) return null
  return { outer: doorFaceShape(door), holes }
}
