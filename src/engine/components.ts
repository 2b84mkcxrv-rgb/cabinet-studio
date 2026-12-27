import type { Cabinet, Door, Drawer, Panel, Vec2, Vec3 } from '../types'
import { sketchView } from './sketch'
import { circlePolygon } from './strokeRec'

/* ============================================================
 * 组件库「添加组件」引擎：
 * 1. 把任意柜体（普通规则柜体 / 自由画柜 / 手绘结构 / 异形）拆成内部可分块（按真实净空扣掉板厚）；
 * 2. 添加门、抽屉、洞洞板时，自动挑选空余分块并按分块大小调整尺寸（不溢出；分块已有尺寸匹配的门/抽屉视为占用）；
 * 3. 若目标分块已有不匹配的旧门/抽屉覆盖（如整柜默认大门覆盖了多个分块），添加时替换掉覆盖该分块的旧件。
 * 坐标约定与柜体板件/门板一致：柜体局部坐标 mm，x 向右 0..W，y 向上 0..H，z 从背到前 0..D。
 * ============================================================ */

export interface CabinetBlock {
  x0: number
  y0: number
  x1: number
  y1: number
  w: number
  h: number
  /** 是否已有尺寸匹配的门 / 抽屉占用该分块（占用时仍可手动指定该块添加，会替换原门/抽屉） */
  occupied: boolean
  occupiedBy?: 'door' | 'drawer'
}

export interface AddDoorOptions {
  openDir: 'left' | 'right' | 'up' | 'down' | 'slide'
  glass?: boolean
}

export interface CoveringParts {
  doorIds: string[]
  drawerIds: string[]
}

const MIN_BLOCK = 70

function overlapArea(ax0: number, ay0: number, ax1: number, ay1: number, bx0: number, by0: number, bx1: number, by1: number): number {
  const w = Math.min(ax1, bx1) - Math.max(ax0, bx0)
  const h = Math.min(ay1, by1) - Math.max(ay0, by0)
  return w > 0 && h > 0 ? w * h : 0
}

/** 部件（门/抽屉）与分块重叠的面积（xy 投影） */
export function partOverlapWithBlock(block: CabinetBlock, part: { position: Vec3; size: Vec3 }): number {
  return overlapArea(
    block.x0, block.y0, block.x1, block.y1,
    part.position[0] - part.size[0] / 2, part.position[1] - part.size[1] / 2,
    part.position[0] + part.size[0] / 2, part.position[1] + part.size[1] / 2,
  )
}

/** 找出覆盖目标分块的现有门 / 抽屉（添加新门或抽屉时替换它们，避免重叠） */
export function coveringParts(cabinet: Cabinet, block: CabinetBlock): CoveringParts {
  const lim = Math.max(1, block.w * block.h) * 0.4
  const gap = cabinet.doorGap ?? 3
  const doorIds: string[] = []
  const drawerIds: string[] = []
  for (const d of cabinet.doors) {
    if (partOverlapWithBlock(block, d) <= lim) continue
    // 与分块尺寸匹配、位置居中的门视为该分块自身门，同样替换；整柜默认大门也会被替换成按块适配的新门
    void gap
    doorIds.push(d.id)
  }
  for (const d of cabinet.drawers) {
    if (partOverlapWithBlock(block, d) > lim) drawerIds.push(d.id)
  }
  return { doorIds, drawerIds }
}

function makeBlock(x0: number, y0: number, x1: number, y1: number, cabinet: Cabinet): CabinetBlock {
  const b: CabinetBlock = { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, occupied: false }
  const gap = cabinet.doorGap ?? 3
  const match = (part: { position: Vec3; size: Vec3 }, tol: number) => {
    const bw = part.size[0], bh = part.size[1]
    const fitsW = bw >= b.w - gap * 2 - tol && bw <= b.w + 4
    const fitsH = bh >= b.h - gap * 2 - tol && bh <= b.h + 4
    const cxOk = Math.abs(part.position[0] - (x0 + x1) / 2) <= 18
    const cyOk = Math.abs(part.position[1] - (y0 + y1) / 2) <= 18
    return fitsW && fitsH && cxOk && cyOk
  }
  const door = cabinet.doors.find((d) => d.visible && match(d, 18))
  if (door) { b.occupied = true; b.occupiedBy = 'door'; return b }
  const drawer = cabinet.drawers.find((d) => d.visible && match(d, 24))
  if (drawer) { b.occupied = true; b.occupiedBy = 'drawer' }
  return b
}

function sortBlocks(blocks: CabinetBlock[]): CabinetBlock[] {
  // 从上到下、同一高度从左到右，保证块编号稳定（与画柜分区展示一致）
  return [...blocks].sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0 || a.y0 - b.y0 || a.x1 - b.x1)
}

/**
 * 从普通规则柜体的板件位置推导内部分块（棋盘式局部切割）：
 * - 竖隔板只在它自己的高度范围内切分左右；
 * - 层板只在它自己横跨的宽度范围内切分上下——**中间没有层板的地方就是一个完整柜隔**，不会被其它列的层板误切开；
 * - 切割均扣除板厚取净空，切出的碎条（< MIN_BLOCK）忽略不参与切分。
 */
function regularBlocks(cabinet: Cabinet): CabinetBlock[] {
  const W = cabinet.width
  const H = cabinet.height
  const T = cabinet.boardThickness || 18
  const TOE = cabinet.toeKickHeight || 0
  const rot0 = (r: Vec3) => Math.abs(r[0]) < 1e-4 && Math.abs(r[1]) < 1e-4 && Math.abs(r[2]) < 1e-4
  const sideLeft = cabinet.panels.find((p) => p.kind === 'leftSide' && rot0(p.rotation))
  const sideRight = cabinet.panels.find((p) => p.kind === 'rightSide' && rot0(p.rotation))
  const bottom = cabinet.panels.find((p) => p.kind === 'bottom' && rot0(p.rotation))
  const top = cabinet.panels.find((p) => p.kind === 'top' && rot0(p.rotation) && p.size[0] > 100 && !p.shapePoints?.length)
  const hasToe = cabinet.panels.some((p) => p.kind === 'toeKick') && TOE > 0
  const left = sideLeft ? sideLeft.position[0] + sideLeft.size[0] / 2 : T
  const right = sideRight ? sideRight.position[0] - sideRight.size[0] / 2 : W - T
  const bottomY = bottom ? bottom.position[1] + bottom.size[1] / 2 : T
  const topY = top ? top.position[1] - top.size[1] / 2 : H - T
  const y0 = bottomY + (hasToe ? TOE : 0)
  const y1 = Math.max(y0 + MIN_BLOCK, topY)
  if (right - left < MIN_BLOCK || y1 - y0 < MIN_BLOCK) return [makeBlock(0, 0, Math.max(40, W), Math.max(40, H), cabinet)]

  // 竖隔板：pos=中心 x，half=半厚，[lo,hi]=该隔板的实际高度范围
  const vCuts: Array<{ pos: number; half: number; lo: number; hi: number }> = []
  for (const p of cabinet.panels) {
    if (p.kind !== 'divider' || !rot0(p.rotation)) continue
    if (p.size[1] < 100 || p.size[0] > 80) continue
    const x = p.position[0]
    if (x <= left + 20 || x >= right - 20) continue
    vCuts.push({ pos: x, half: Math.max(0, p.size[0] / 2), lo: p.position[1] - p.size[1] / 2, hi: p.position[1] + p.size[1] / 2 })
  }
  // 层板：pos=中心 y，half=半厚，[lo,hi]=该层板的实际横向范围
  const hCuts: Array<{ pos: number; half: number; lo: number; hi: number }> = []
  for (const p of cabinet.panels) {
    if (!['fixedShelf', 'adjustableShelf'].includes(p.kind) || !rot0(p.rotation)) continue
    if (p.size[0] < p.size[1] * 2 || p.size[2] < p.size[1] * 2) continue
    const y = p.position[1]
    if (y <= y0 + 20 || y >= y1 - 20) continue
    hCuts.push({ pos: y, half: Math.max(0, p.size[1] / 2), lo: p.position[0] - p.size[0] / 2, hi: p.position[0] + p.size[0] / 2 })
  }

  const overlapLen = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))
  const rects: Array<[number, number, number, number]> = []
  const split = (x0: number, ry0: number, x1: number, ry1: number, depth: number) => {
    if (depth > 16) { rects.push([x0, ry0, x1, ry1]); return }
    // 先看竖隔板：隔板在本区域高度方向覆盖 ≥60% 才把本区域切分成左右两列
    const v = vCuts.find((c) => {
      if (c.pos <= x0 + 10 || c.pos >= x1 - 10) return false
      if (c.pos - c.half - x0 < MIN_BLOCK || x1 - (c.pos + c.half) < MIN_BLOCK) return false
      return overlapLen(c.lo, c.hi, ry0, ry1) >= (ry1 - ry0) * 0.6
    })
    if (v) {
      split(x0, ry0, v.pos - v.half, ry1, depth + 1)
      split(v.pos + v.half, ry0, x1, ry1, depth + 1)
      return
    }
    // 再看层板：层板在本区域横向覆盖 ≥60% 才把本区域切分成上下两格（没层板就是一整格）
    const h = hCuts.find((c) => {
      if (c.pos <= ry0 + 10 || c.pos >= ry1 - 10) return false
      if (c.pos - c.half - ry0 < MIN_BLOCK || ry1 - (c.pos + c.half) < MIN_BLOCK) return false
      return overlapLen(c.lo, c.hi, x0, x1) >= (x1 - x0) * 0.6
    })
    if (h) {
      split(x0, ry0, x1, h.pos - h.half, depth + 1)
      split(x0, h.pos + h.half, x1, ry1, depth + 1)
      return
    }
    rects.push([x0, ry0, x1, ry1])
  }
  split(left, y0, right, y1, 0)
  const out = rects
    .filter(([a, b, c, d]) => c - a >= MIN_BLOCK && d - b >= MIN_BLOCK)
    .map(([a, b, c, d]) => makeBlock(a, b, c, d, cabinet))
  if (!out.length) return [makeBlock(left, y0, right, y1, cabinet)]
  return out
}

/** 柜体内部全部分块（含占用标记）；自由拼装区没有柜体分块，返回空数组 */
export function cabinetBlocks(cabinet: Cabinet): CabinetBlock[] {
  if (cabinet.freeform) return []
  if (cabinet.drawn) {
    // 手绘结构（金属置衣区 / 猫爬架）：整柜作为一块，门 / 洞洞板按整柜大小适配
    return [makeBlock(0, 0, Math.max(60, cabinet.width), Math.max(60, cabinet.height), cabinet)]
  }
  if (cabinet.sketch) {
    const layout = cabinet.sketch
    const sx = layout.width > 0 ? cabinet.width / layout.width : 1
    const sy = layout.height > 0 ? cabinet.height / layout.height : 1
    const out: CabinetBlock[] = []
    for (const c of sketchView(layout)) {
      const x0 = c.x0 * sx, x1 = c.x1 * sx, y0 = c.y0 * sy, y1 = c.y1 * sy
      if (x1 - x0 < MIN_BLOCK || y1 - y0 < MIN_BLOCK) continue
      out.push(makeBlock(x0, y0, x1, y1, cabinet))
    }
    return sortBlocks(out.length ? out : regularBlocks(cabinet))
  }
  return sortBlocks(regularBlocks(cabinet))
}

export type BlockPurpose = 'door' | 'drawer' | 'pegboard'

/**
 * 选择目标分块：
 * - 指定了 preferIndex 且在范围内，则用用户指定的块；
 * - 没有空余分块时退回全部分块（添加门/抽屉会替换覆盖该块的旧门/抽屉）；
 * - 门 / 洞洞板：优先面积最大的空余分块；
 * - 抽屉：优先高度合适（120~620mm）且靠下的空余分块，其次面积大的；
 * - 自由拼装区（无分块）返回 null。
 */
export function pickTargetBlock(blocks: CabinetBlock[], purpose: BlockPurpose, preferIndex?: number): CabinetBlock | null {
  if (!blocks.length) return null
  if (typeof preferIndex === 'number' && preferIndex >= 0 && preferIndex < blocks.length) return blocks[preferIndex]
  const empty = blocks.filter((b) => !b.occupied)
  const pool = empty.length ? empty : blocks
  const area = (b: CabinetBlock) => b.w * b.h
  if (purpose === 'drawer') {
    const score = (b: CabinetBlock) => {
      const goodH = b.h >= 120 && b.h <= 620 ? 0 : 1
      return [goodH, Math.round(b.y0), -area(b)]
    }
    return [...pool].sort((a, b) => {
      const sa = score(a), sb = score(b)
      return sa[0] - sb[0] || sa[1] - sb[1] || sa[2] - sb[2]
    })[0]
  }
  return [...pool].sort((a, b) => area(b) - area(a) || a.y0 - b.y0 || a.x0 - b.x0)[0]
}

/** 找出点 (x,y) 所在的分块；没有落在任何分块内时取最近的分块（用于「笔触放置」按点击位置适配组件） */
export function blockAtPoint(blocks: CabinetBlock[], x: number, y: number, maxDist = 260): CabinetBlock | null {
  if (!blocks.length) return null
  let inside: CabinetBlock | null = null
  for (const b of blocks) {
    if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) {
      if (inside === null || b.w * b.h < inside.w * inside.h) inside = b
    }
  }
  if (inside) return inside
  let best: CabinetBlock | null = null
  let bestD = Infinity
  for (const b of blocks) {
    const dx = Math.max(b.x0 - x, 0, x - b.x1)
    const dy = Math.max(b.y0 - y, 0, y - b.y1)
    const d = Math.hypot(dx, dy)
    if (d < bestD) { bestD = d; best = b }
  }
  return bestD <= maxDist ? best : null
}

const DOOR_LABELS: Record<string, string> = {
  left: '左开平开门',
  right: '右开平开门',
  up: '上翻门',
  down: '下翻门',
  slide: '推拉门',
}

/** 按分块大小生成一扇真实门板（外挂于柜前，宽高 = 分块宽高 - 2×门缝） */
export function makeAddedDoor(cabinet: Cabinet, block: CabinetBlock, opts: AddDoorOptions, id: string, nameIndex = 1): Door {
  const gap = cabinet.doorGap ?? 3
  const DT = cabinet.doorThickness || 18
  const w = Math.max(60, Math.round((block.w - gap * 2) * 10) / 10)
  const h = Math.max(60, Math.round((block.h - gap * 2) * 10) / 10)
  const type: Door['type'] = opts.openDir === 'up' ? 'liftUp' : opts.openDir === 'down' ? 'flipDown' : opts.openDir === 'slide' ? 'sliding' : opts.openDir === 'right' ? 'rightHinge' : 'leftHinge'
  const openAngle = type === 'liftUp' ? -75 : type === 'flipDown' ? 75 : type === 'sliding' ? 0 : -95
  const label = DOOR_LABELS[opts.openDir] ?? '平开门'
  return {
    id,
    type,
    name: `${opts.glass ? '玻璃' : ''}${label} ${nameIndex}`,
    size: [w, h, DT],
    position: [(block.x0 + block.x1) / 2, (block.y0 + block.y1) / 2, cabinet.depth + DT / 2 + gap],
    rotation: [0, 0, 0],
    thickness: DT,
    gap,
    materialId: opts.glass ? 'glass' : cabinet.materialId,
    visible: true,
    isOpen: false,
    openAngle,
    hingeSide: opts.openDir === 'right' ? 'right' : 'left',
    cover: 'full',
    hingeCount: type === 'sliding' ? 0 : Math.max(2, Math.ceil(h / 700)),
    openDir: opts.openDir,
    ...(opts.glass ? { glass: true } : {}),
    customized: true,
  }
}

/** 按分块大小生成一个抽屉（抽屉本体 + 面板 / 侧板 / 底板，面板随分块宽高适配） */
export function makeAddedDrawer(cabinet: Cabinet, block: CabinetBlock, id: string, nameIndex = 1): { drawer: Drawer; panels: Panel[] } {
  const gap = cabinet.doorGap ?? 3
  const DT = cabinet.doorThickness || 18
  const T = cabinet.boardThickness || 18
  const BT = cabinet.backThickness || 9
  const D = cabinet.depth
  const cx = (block.x0 + block.x1) / 2
  const frontW = Math.max(80, Math.round((block.w - gap * 2) * 10) / 10)
  const maxFrontH = Math.max(60, block.h - gap * 2)
  // 分块高度 ≤ 620mm 时整格适配为抽屉面板；更高的分块取 260mm 标准抽屉面板靠分块底部放置
  const frontH = Math.max(60, Math.round(Math.min(maxFrontH, block.h <= 620 ? maxFrontH : 260) * 10) / 10)
  const y = block.y0 + gap + frontH / 2
  const depth = Math.max(120, Math.min(D - BT - T - 10, D))
  const faceZ = D + DT / 2 + gap
  const sideH = Math.max(40, frontH - gap)
  const innerW = Math.max(40, frontW - T * 2)
  const sideX0 = cx - frontW / 2 + T / 2
  const sideX1 = cx + frontW / 2 - T / 2
  const drawer: Drawer = {
    id,
    type: 'standard',
    name: `抽屉 ${nameIndex}`,
    size: [frontW, frontH, depth],
    position: [cx, y, (BT + D) / 2],
    materialId: cabinet.materialId,
    visible: true,
    extension: 0,
    softClose: true,
    frontThickness: DT,
    customized: true,
  }
  const panels: Panel[] = [
    {
      id: `${id}-front`, kind: 'drawerFront', name: `抽屉面板 ${nameIndex}`,
      size: [frontW, frontH, DT], position: [cx, y, faceZ], rotation: [0, 0, 0],
      thickness: DT, materialId: cabinet.materialId, visible: true, locked: false, groupId: id, customized: true,
    },
    {
      id: `${id}-left`, kind: 'drawerSide', name: `抽屉侧板 ${nameIndex} 左`,
      size: [T, sideH, depth], position: [sideX0, y, (BT + D) / 2], rotation: [0, 0, 0],
      thickness: T, materialId: cabinet.materialId, visible: true, locked: false, groupId: id, customized: true,
    },
    {
      id: `${id}-right`, kind: 'drawerSide', name: `抽屉侧板 ${nameIndex} 右`,
      size: [T, sideH, depth], position: [sideX1, y, (BT + D) / 2], rotation: [0, 0, 0],
      thickness: T, materialId: cabinet.materialId, visible: true, locked: false, groupId: id, customized: true,
    },
    {
      id: `${id}-bottom`, kind: 'drawerBottom', name: `抽屉底板 ${nameIndex}`,
      size: [innerW, T, depth], position: [cx, y - frontH / 2 + gap + T / 2, (BT + D) / 2], rotation: [0, 0, 0],
      thickness: T, materialId: cabinet.materialId, visible: true, locked: false, groupId: id, customized: true,
    },
  ]
  return { drawer, panels }
}

/** 按抽屉自身尺寸 / 位置同步抽盒四块板（2D 拖动或改抽屉大小后，3D 抽盒保持同步） */
export function syncDrawerPanels(cabinet: Cabinet, drawer: Drawer): Panel[] {
  const T = cabinet.boardThickness || 18
  const gap = cabinet.doorGap ?? 3
  const [frontW, frontH, depth] = drawer.size
  const [cx, y, z] = drawer.position
  const sideH = Math.max(40, frontH - gap)
  const innerW = Math.max(40, frontW - T * 2)
  return cabinet.panels.map((p) => {
    if (p.groupId !== drawer.id) return p
    if (p.kind === 'drawerFront') {
      return { ...p, size: [frontW, frontH, p.size[2]] as Vec3, position: [cx, y, p.position[2]] as Vec3 }
    }
    if (p.kind === 'drawerSide') {
      const isLeft = p.name.includes('左') || p.position[0] <= cx
      return {
        ...p,
        size: [T, sideH, depth] as Vec3,
        position: [isLeft ? cx - frontW / 2 + T / 2 : cx + frontW / 2 - T / 2, y, z] as Vec3,
      }
    }
    if (p.kind === 'drawerBottom') {
      return { ...p, size: [innerW, T, depth] as Vec3, position: [cx, y - frontH / 2 + gap + T / 2, z] as Vec3 }
    }
    return p
  })
}

export interface PegboardInfo {
  cols: number
  rows: number
  step: number
  holeRadius: number
  holeCount: number
}

/** 洞洞板参数（阵列圆孔）：按板宽高自动决定孔数 / 孔距，控制在 300 孔以内保证 3D 流畅 */
export function pegboardHoleInfo(w: number, h: number): PegboardInfo {
  const margin = Math.min(30, Math.min(w, h) * 0.12)
  const holeRadius = 4.5
  let step = 45
  let cols = 1
  let rows = 1
  for (; step <= 120; step += 15) {
    cols = Math.max(1, Math.floor((w - margin * 2) / step) + 1)
    rows = Math.max(1, Math.floor((h - margin * 2) / step) + 1)
    if (cols * rows <= 300) break
  }
  return { cols, rows, step, holeRadius, holeCount: cols * rows }
}

/** 按分块大小生成一块真实可穿孔的洞洞板（竖直挂在分块背面，带阵列通透圆孔） */
export function makePegboard(cabinet: Cabinet, block: CabinetBlock, id: string, name = '洞洞板'): Panel {
  const th = Math.min(12, cabinet.boardThickness || 12)
  const w = Math.max(100, Math.round(block.w - 24))
  const h = Math.max(100, Math.round(block.h - 24))
  const info = pegboardHoleInfo(w, h)
  const gw = (info.cols - 1) * info.step
  const gh = (info.rows - 1) * info.step
  const holes: Vec2[][] = []
  for (let i = 0; i < info.cols; i++) {
    for (let j = 0; j < info.rows; j++) {
      const cx = -gw / 2 + i * info.step
      const cy = -gh / 2 + j * info.step
      holes.push(circlePolygon(cx, cy, info.holeRadius, 10))
    }
  }
  const BT = cabinet.backThickness || 9
  return {
    id,
    kind: 'fixedShelf',
    name,
    size: [w, h, th],
    position: [(block.x0 + block.x1) / 2, (block.y0 + block.y1) / 2, BT + th / 2 + 2],
    rotation: [0, 0, 0],
    thickness: th,
    materialId: cabinet.materialId,
    visible: true,
    locked: false,
    shapePoints: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]],
    extrudeAxis: 'z',
    extrudeLength: th,
    holes,
    customized: true,
    manualNote: `洞洞板：${w}×${h}mm，阵列圆孔 Ø${info.holeRadius * 2}mm × ${info.holeCount} 孔（孔距 ${info.step}mm），背板前挂装`,
  }
}
