import type { AddBoardKind, Cabinet, Panel, Vec3 } from '../types'
import { clamp } from './geometry'
import { getRule } from './calc'
import { cabinetBlocks } from './components'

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

/**
 * 正视图「画线分柜」：在柜子内部沿一条横线/竖线生成层板或竖隔板，把经过的每个分块真正上下/左右分开。
 * dir='h'：在 y=coord 处加水平层板（贯穿与划线 x 区间 [span] 重叠的分块）；dir='v'：在 x=coord 处加竖隔板（贯穿与划线 y 区间重叠的分块）。
 * 只支持普通规则柜体（自由拼装区 / 画柜 / 手绘结构不在此处理）；每次生成的板件尺寸自动匹配所在分块的净空。
 */
export function createCompartmentBoards(
  cabinet: Cabinet,
  dir: 'h' | 'v',
  coord: number,
  idGen: () => string,
  options: { snap?: number; span?: [number, number] } = {},
): Panel[] {
  if (cabinet.freeform || cabinet.sketch || cabinet.drawn) return []
  const blocks = cabinetBlocks(cabinet)
  if (!blocks.length) return []
  const T = cabinet.boardThickness || 18
  const BT = cabinet.backThickness || 9
  const D = cabinet.depth
  const depth = Math.max(20, D - BT)
  const c = snapValue(coord, options.snap ?? 0)
  const span = options.span ? [Math.min(options.span[0], options.span[1]), Math.max(options.span[0], options.span[1])] as [number, number] : undefined
  const MIN_GAP = 40
  const out: Panel[] = []
  const panelBase = (name: string, kind: Panel['kind'], size: Vec3, position: Vec3): Panel => ({
    id: idGen(), kind, name, size, position, rotation: [0, 0, 0], thickness: T,
    materialId: cabinet.materialId, visible: true, locked: false, customized: true,
  })
  if (dir === 'h') {
    let n = cabinet.panels.filter((p) => p.name.startsWith('画线层板')).length + 1
    for (const b of blocks) {
      if (c - b.y0 < MIN_GAP || b.y1 - c < MIN_GAP) continue
      if (span && Math.min(b.x1, span[1]) - Math.max(b.x0, span[0]) <= 1) continue
      out.push(panelBase(`画线层板 ${n++}`, 'fixedShelf', [Math.max(T, b.w), T, depth], [(b.x0 + b.x1) / 2, c, (BT + D) / 2]))
    }
    return out
  }
  let n = cabinet.panels.filter((p) => p.name.startsWith('画线隔板')).length + 1
  for (const b of blocks) {
    if (c - b.x0 < MIN_GAP || b.x1 - c < MIN_GAP) continue
    if (span && Math.min(b.y1, span[1]) - Math.max(b.y0, span[0]) <= 1) continue
    out.push(panelBase(`画线隔板 ${n++}`, 'divider', [T, Math.max(T, b.h), depth], [c, (b.y0 + b.y1) / 2, (BT + D) / 2]))
  }
  return out
}

export interface FreeBoardOptions {
  /** 板厚 mm */
  thickness: number
  materialId: string
  /** 位置吸附步长 mm */
  snap?: number
  /** 已存在的板件名称，用于自动编号 */
  existingNames?: string[]
  /** 不自动编号时直接指定名称 */
  name?: string
}

const FREE_BOARD_DEFAULTS: Record<AddBoardKind, { label: string; kind: Panel['kind'] }> = {
  shelf: { label: '自由层板', kind: 'fixedShelf' },
  divider: { label: '自由竖板', kind: 'divider' },
  board: { label: '背景板', kind: 'back' },
  wall: { label: '模拟墙', kind: 'back' },
}

/**
 * 创建一块自由板件（不依赖任何柜体，可放在场景任意位置）：
 * - shelf：水平木板，默认 600×T×400，放在落点表面之上（落点为板件上表面中心）
 * - divider：立起来的竖板，默认 T×800×400，落点为底边中点
 * - board：大立板 / 背景板，默认 1200×1500×T（板面朝向 z），落点为底边中点
 * point 为世界坐标（mm）：x 向右、y 向上（地面为 0）、z 向前。x/z 吸附到网格，y 保持贴合落点表面。
 */
export function createFreeBoard(kind: AddBoardKind, point: Vec3, id: string, options: FreeBoardOptions): Panel {
  const T = Math.max(3, options.thickness)
  const snap = options.snap ?? 0
  const sx = snapValue(point[0], snap)
  const sz = snapValue(point[2], snap)
  const surfaceY = Math.max(0, point[1])
  const def = FREE_BOARD_DEFAULTS[kind] ?? FREE_BOARD_DEFAULTS.shelf
  let size: Vec3
  let position: Vec3
  if (kind === 'divider') {
    size = [T, 800, 400]
    position = [sx, surfaceY + 400, sz]
  } else if (kind === 'board') {
    size = [1200, 1500, T]
    position = [sx, surfaceY + 750, sz]
  } else {
    size = [600, T, 400]
    position = [sx, surfaceY + T / 2, sz]
  }
  if (kind === 'wall') {
    // 模拟墙：2400 宽 × 2200 高 × 40 厚的竖直墙板（面朝 z，可贴墙放置卫浴置物篮 / 毛巾杆等）
    size = [2400, 2200, 40]
    position = [sx, surfaceY + 1100, sz + 20]
  }
  const names = options.existingNames ?? []
  const count = options.name ? 0 : names.filter((n) => n.startsWith(def.label)).length + 1
  return {
    id,
    kind: def.kind,
    name: options.name ?? `${def.label} ${count}`,
    size,
    position,
    rotation: [0, 0, 0],
    thickness: T,
    materialId: options.materialId,
    visible: true,
    locked: false,
    customized: true,
  }
}

/**
 * 自由移动：沿某个轴移动 delta（mm），结果按 snapStep 吸附到网格。
 * axis: 0=X 宽度方向，1=Y 高度方向，2=Z 深度方向。
 */
export function moveBox(position: Vec3, axis: 0 | 1 | 2, delta: number, snapStep = 0): Vec3 {
  const next = [...position] as Vec3
  let v = position[axis] + delta
  if (snapStep > 0) v = Math.round(v / snapStep) * snapStep
  next[axis] = v
  return next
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
