import type { ContourSeg, Door, Panel, PanelKind, Vec2, Vec3 } from '../types'

/**
 * 板件「正面（加工面）」坐标系约定：
 * - 原点为成品正面左下角；u(x) 沿成品长度方向 0..length，v(y) 沿成品宽度方向 0..width。
 * - 厚度方向（axis）由板件类型决定：
 *   x：竖向侧板/竖隔板/抽盒侧板（正面为 深度×高度）；
 *   y：水平顶底板/层板/抽盒底板（正面为 宽度×深度）；
 *   z：门板/抽面/背板/踢脚板/封边立板（正面为 宽度×高度）。
 */
export type FaceAxis = 'x' | 'y' | 'z'

export interface FaceDims {
  axis: FaceAxis
  /** 成品长度（正面 u 方向） */
  length: number
  /** 成品宽度（正面 v 方向） */
  width: number
  thickness: number
  /** 异形板件：相对正面左下角的完整轮廓坐标（mm） */
  polygon?: Vec2[]
  /** 异形轮廓每条边的曲线参数（与 polygon 等长；缺省直线） */
  polygonSegs?: ContourSeg[]
  polygonArea?: number
  polygonPerimeter?: number
  /** 异形板件沿厚度方向的总长（如异形立板沿高度挤出时为高度） */
  extrudeLength?: number
}

const SIDE_KINDS: PanelKind[] = ['leftSide', 'rightSide', 'divider']
const HORIZONTAL_KINDS: PanelKind[] = ['top', 'bottom', 'fixedShelf', 'adjustableShelf', 'drawerBottom']

export function faceAxisOf(kind: PanelKind): FaceAxis {
  if (SIDE_KINDS.includes(kind)) return 'x'
  if (HORIZONTAL_KINDS.includes(kind)) return 'y'
  return 'z'
}

export function bbox2(points: Vec2[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of points) {
    minX = Math.min(minX, x); minY = Math.min(minY, y)
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
}

export function polygonArea2(points: Vec2[]): number {
  if (points.length < 3) return 0
  let s = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(s) / 2
}

export function polygonPerimeter2(points: Vec2[]): number {
  if (points.length < 2) return 0
  let s = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    s += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return s
}

/** 计算板件正面尺寸与异形轮廓 */
export function panelFaceDims(panel: Panel): FaceDims {
  const kindAxis = faceAxisOf(panel.kind)
  const t = panel.thickness
  if (panel.kind === 'arcPanel' && panel.shapePoints && panel.shapePoints.length >= 3) {
    // 弧形立板：按「弧长展开 × 高度」输出展开图（真实加工按弧形放样）
    const h = panel.extrudeLength ?? panel.size[1]
    const len = panel.arcInfo ? panel.arcInfo.arcLength : Math.max(panel.size[0], panel.size[2])
    return {
      axis: 'z',
      length: len,
      width: h,
      thickness: t,
      polygon: [[0, 0], [len, 0], [len, h], [0, h]],
      polygonArea: len * h,
      polygonPerimeter: 2 * (len + h),
      extrudeLength: panel.extrudeLength,
    }
  }
  if (panel.shapePoints && panel.shapePoints.length >= 3) {
    const bb = bbox2(panel.shapePoints)
    const axis: FaceAxis = panel.extrudeAxis === 'y' ? 'y' : panel.extrudeAxis === 'x' ? 'x' : kindAxis
    return {
      axis,
      length: Math.max(bb.width, panel.size[0]),
      width: Math.max(bb.height, panel.size[2]),
      thickness: t,
      polygon: panel.shapePoints.map(([x, y]) => [x - bb.minX, y - bb.minY] as Vec2),
      polygonSegs: panel.shapeSegs,
      polygonArea: polygonArea2(panel.shapePoints),
      polygonPerimeter: polygonPerimeter2(panel.shapePoints),
      extrudeLength: panel.extrudeLength,
    }
  }
  if (kindAxis === 'x') return { axis: kindAxis, length: panel.size[2], width: panel.size[1], thickness: t }
  if (kindAxis === 'y') return { axis: kindAxis, length: panel.size[0], width: panel.size[2], thickness: t }
  return { axis: kindAxis, length: panel.size[0], width: panel.size[1], thickness: t }
}

/** 门板正面尺寸（门板正面为 宽度×高度）；异形门板带真实轮廓 */
export function doorFaceDims(door: Door): FaceDims {
  if (door.shapePoints && door.shapePoints.length >= 3) {
    const bb = bbox2(door.shapePoints)
    return {
      axis: 'z',
      length: Math.max(bb.width, door.size[0]),
      width: Math.max(bb.height, door.size[1]),
      thickness: door.thickness,
      polygon: door.shapePoints.map(([x, y]) => [x - bb.minX, y - bb.minY] as Vec2),
      polygonSegs: door.shapeSegs,
      polygonArea: polygonArea2(door.shapePoints),
      polygonPerimeter: polygonPerimeter2(door.shapePoints),
    }
  }
  return { axis: 'z', length: door.size[0], width: door.size[1], thickness: door.thickness }
}

/**
 * 把柜体局部坐标点（mm，X 右 / Y 上 / Z 前）映射到轴对齐板件的正面坐标（u, v）。
 * 仅对未旋转的板件有效；旋转板件返回 null。
 */
export function cabinetPointToFace(panel: Panel, dims: FaceDims, point: Vec3): { u: number; v: number } | null {
  if (Math.abs(panel.rotation[0]) > 1e-4 || Math.abs(panel.rotation[1]) > 1e-4 || Math.abs(panel.rotation[2]) > 1e-4) return null
  const dx = point[0] - panel.position[0]
  const dy = point[1] - panel.position[1]
  const dz = point[2] - panel.position[2]
  if (dims.axis === 'x') return { u: dz + dims.length / 2, v: dy + dims.width / 2 }
  if (dims.axis === 'y') return { u: dx + dims.length / 2, v: dz + dims.width / 2 }
  return { u: dx + dims.length / 2, v: dy + dims.width / 2 }
}

/** 板件正面坐标 → 柜体局部坐标（柜体空间），用于把加工孔位反算到 3D / 其他板件 */
export function faceToCabinetPoint(panel: Panel, dims: FaceDims, u: number, v: number, w = 0): Vec3 {
  const du = u - dims.length / 2
  const dv = v - dims.width / 2
  if (dims.axis === 'x') return [panel.position[0] + w, panel.position[1] + dv, panel.position[2] + du]
  if (dims.axis === 'y') return [panel.position[0] + du, panel.position[1] + w, panel.position[2] + dv]
  return [panel.position[0] + du, panel.position[1] + dv, panel.position[2] + w]
}

export const clampNum = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
