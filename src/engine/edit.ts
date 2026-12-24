import type { Cabinet, Panel, Vec3 } from '../types'
import { clamp } from './geometry'
import { getRule } from './calc'

function snapValue(value: number, step?: number): number {
  if (!step || step <= 0) return value
  return Math.round(value / step) * step
}

/**
 * 在柜体内部点按位置创建一块手动层板或竖隔板。
 * point 使用柜体局部毫米坐标（x 从左到右、y 从地面向上）；缺失的坐标取内部中点。
 * 点按位置明显在柜体外时返回 null。
 */
export function createManualBoard(
  cabinet: Cabinet,
  kind: 'shelf' | 'divider',
  point: { x?: number; y?: number },
  id: string,
  snapStep = 0,
): Panel | null {
  const T = cabinet.boardThickness
  const BT = cabinet.backThickness
  const H = cabinet.height
  const W = cabinet.width
  const D = cabinet.depth
  const rule = getRule(cabinet.ruleId)
  const interiorBottom = T + (rule.toeKick && cabinet.toeKickHeight > 0 ? cabinet.toeKickHeight : 0)
  const interiorTop = H - T
  const interiorW = W - 2 * T
  const interiorD = D - BT
  if (interiorW < 20 || interiorD < 20 || interiorTop - interiorBottom < 20) return null

  if (kind === 'shelf') {
    if (point.y !== undefined && (point.y < 0 || point.y > H)) return null
    const margin = Math.min(40, (interiorTop - interiorBottom) / 3)
    const rawY = point.y ?? (interiorBottom + interiorTop) / 2
    const y = clamp(snapValue(rawY, snapStep), interiorBottom + margin, interiorTop - margin)
    const count = cabinet.panels.filter((p) => p.name.startsWith('手加层板')).length + 1
    return {
      id,
      kind: 'fixedShelf',
      name: `手加层板 ${count}`,
      size: [interiorW, T, interiorD],
      position: [W / 2, y, (BT + D) / 2],
      rotation: [0, 0, 0],
      thickness: T,
      materialId: cabinet.materialId,
      visible: true,
      locked: false,
      customized: true,
    }
  }

  if (point.x !== undefined && (point.x < 0 || point.x > W)) return null
  const margin = Math.min(40, interiorW / 3)
  const rawX = point.x ?? W / 2
  const x = clamp(snapValue(rawX, snapStep), T + margin, W - T - margin)
  const count = cabinet.panels.filter((p) => p.name.startsWith('手加隔板')).length + 1
  return {
    id,
    kind: 'divider',
    name: `手加隔板 ${count}`,
    size: [T, interiorTop - interiorBottom, interiorD],
    position: [x, (interiorBottom + interiorTop) / 2, (BT + D) / 2],
    rotation: [0, 0, 0],
    thickness: T,
    materialId: cabinet.materialId,
    visible: true,
    locked: false,
    customized: true,
  }
}

export interface BoxResizeResult {
  size: Vec3
  position: Vec3
}

/**
 * 拖动部件某个面（axis: 0/1/2，sign: +1 为正方向面 / -1 为负方向面）调整尺寸：
 * 另一面保持不动，位置随尺寸变化移动半个增量。
 * delta > 0 表示沿 +axis 方向拖动（负方向面拖动时表现为缩小）。
 */
export function resizeBox(size: Vec3, position: Vec3, axis: 0 | 1 | 2, sign: 1 | -1, delta: number, minSize = 10, snapStep = 0): BoxResizeResult {
  const original = size[axis]
  let next = Math.max(minSize, original + sign * delta)
  if (snapStep > 0) next = Math.max(minSize, Math.round(next / snapStep) * snapStep)
  const change = next - original
  const nextSize = [...size] as Vec3
  const nextPos = [...position] as Vec3
  nextSize[axis] = next
  nextPos[axis] = position[axis] + (sign * change) / 2
  return { size: nextSize, position: nextPos }
}

export interface CabinetResizeResult {
  width: number
  height: number
  depth: number
  position: Vec3
}

/**
 * 拖动整个柜体的某个面调整柜体宽/高/深，另一面保持不动。
 * 柜体 position 是原点（左/下/后角），负方向面拖动时需要同步移动原点。
 */
export function resizeCabinetBox(
  dims: { width: number; height: number; depth: number; position: Vec3 },
  axis: 0 | 1 | 2,
  sign: 1 | -1,
  delta: number,
  minSize = 100,
  snapStep = 0,
): CabinetResizeResult {
  const original = axis === 0 ? dims.width : axis === 1 ? dims.height : dims.depth
  let next = Math.max(minSize, original + sign * delta)
  if (snapStep > 0) next = Math.max(minSize, Math.round(next / snapStep) * snapStep)
  const change = next - original
  const position = [...dims.position] as Vec3
  if (sign < 0) position[axis] = dims.position[axis] - change
  return {
    width: axis === 0 ? next : dims.width,
    height: axis === 1 ? next : dims.height,
    depth: axis === 2 ? next : dims.depth,
    position,
  }
}
