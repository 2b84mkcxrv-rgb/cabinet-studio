import type {
  Cabinet, CabinetCategory, Door, Drawer, Hardware, HardwareCategory, HardwareModelKey, HardwareProduct, HardwareType, Panel, SpecConfidence, SpecSource, Vec3,
} from '../types'
import {
  CABINET_CATEGORY_LABELS, FINISH_OPTIONS, HARDWARE_CATEGORY_LABELS, HARDWARE_CATEGORY_ORDER, LEGACY_HARDWARE_PRODUCT,
  MODEL3D_LABELS, SPEC_CONFIDENCE_LABELS, SPEC_SOURCE_LABELS, createDefaultHardwareProducts, findHardwareProduct,
} from '../data/hardwareProducts'

export type { HardwareCategory, HardwareModelKey, HardwareProduct }

export interface FitIssue {
  code: string
  level: 'error' | 'warn'
  message: string
  actual?: number
  required?: number
}

export interface HardwarePlacement {
  position: Vec3
  rotation: Vec3
  size: Vec3
  /** 抽屉专用：真实抽盒尺寸与位置 */
  drawer?: { size: Vec3; position: Vec3 }
}

export interface FitContext {
  hardware: Hardware[]
  drawers: Drawer[]
  panels: Panel[]
  doors: Door[]
}

export interface FitResult {
  ok: boolean
  errors: FitIssue[]
  warnings: FitIssue[]
  product: HardwareProduct
  placement?: HardwarePlacement
}

export interface FitOptions {
  ignoreHardwareId?: string
  ignoreDrawerId?: string
}

const round = (v: number) => Math.round(v)

/** 柜体内净空（板件之间的可用空间，单位 mm；自由拼装区按 3000×3000×3000 工作台处理） */
export function cabinetInterior(cab: Cabinet) {
  if (cab.freeform) {
    return { minX: 0, maxX: 3000, minY: 0, maxY: 3000, minZ: 0, maxZ: 3000, width: 3000, height: 3000, depth: 3000, T: cab.boardThickness, BT: cab.backThickness, toe: 0 }
  }
  const T = cab.boardThickness
  const BT = cab.backThickness
  const minX = T
  const maxX = cab.width - T
  // 踢脚板会抬高柜内可用底面（与 calc 的 interiorBottom 保持一致）
  const hasToe = cab.toeKickHeight > 0 && cab.panels.some((p) => p.visible && p.kind === 'toeKick')
  const minY = T + (hasToe ? cab.toeKickHeight : 0)
  const maxY = cab.height - T
  const minZ = BT
  const maxZ = cab.depth
  return {
    minX, maxX, minY, maxY, minZ, maxZ,
    width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY), depth: Math.max(0, maxZ - minZ),
    T, BT, toe: cab.toeKickHeight > 0 ? cab.toeKickHeight : 0,
  }
}

interface Box { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; name: string }

function overlaps(a: Box, b: Box, tol = 1): boolean {
  return a.x0 < b.x1 - tol && a.x1 > b.x0 + tol && a.y0 < b.y1 - tol && a.y1 > b.y0 + tol && a.z0 < b.z1 - tol && a.z1 > b.z0 + tol
}

function rectBox(center: Vec3, size: Vec3, name: string): Box {
  return {
    x0: center[0] - size[0] / 2, x1: center[0] + size[0] / 2,
    y0: center[1] - size[1] / 2, y1: center[1] + size[1] / 2,
    z0: center[2] - size[2] / 2, z1: center[2] + size[2] / 2,
    name,
  }
}

/** 收集会占据柜内空间的既有板件 / 抽屉 / 五金包围盒 */
function occupiedBoxes(cab: Cabinet, ctx: FitContext, ignoreHardwareId?: string, ignoreDrawerId?: string) {
  const boxes: Box[] = []
  for (const p of ctx.panels) {
    if (!p.visible) continue
    if (!['adjustableShelf', 'fixedShelf', 'divider', 'drawerFront', 'drawerSide', 'drawerBottom', 'top', 'bottom', 'back'].includes(p.kind)) continue
    if (p.kind === 'top' || p.kind === 'bottom' || p.kind === 'back') continue
    boxes.push(rectBox(p.position, p.size, p.name))
  }
  for (const d of ctx.drawers) {
    if (!d.visible || d.id === ignoreDrawerId) continue
    boxes.push(rectBox(d.position, d.size, d.name))
  }
  for (const h of ctx.hardware) {
    if (!h.visible || h.id === ignoreHardwareId) continue
    boxes.push(rectBox(h.position, h.size, h.name))
  }
  return boxes
}

/** 在柜内寻找能容纳抽屉的连续竖向空档（避开层板、已有抽屉、五金与踢脚） */
export function findDrawerSlot(cab: Cabinet, neededHeight: number, ctx: FitContext, ignoreDrawerId?: string): { bottom: number; top: number } | null {
  const inner = cabinetInterior(cab)
  const blocks: Array<{ a: number; b: number }> = []
  for (const p of ctx.panels) {
    if (!p.visible || !['adjustableShelf', 'fixedShelf'].includes(p.kind)) continue
    const half = p.size[1] / 2 + 15
    blocks.push({ a: p.position[1] - half, b: p.position[1] + half })
  }
  for (const d of ctx.drawers) {
    if (!d.visible || d.id === ignoreDrawerId) continue
    blocks.push({ a: d.position[1] - d.size[1] / 2 - 6, b: d.position[1] + d.size[1] / 2 + 6 })
  }
  for (const h of ctx.hardware) {
    if (!h.visible) continue
    blocks.push({ a: h.position[1] - h.size[1] / 2 - 6, b: h.position[1] + h.size[1] / 2 + 6 })
  }
  blocks.sort((x, y) => x.a - y.a)
  let cursor = inner.minY
  const usableTop = inner.maxY
  for (const b of blocks) {
    const gap = Math.min(b.a, usableTop) - cursor
    if (gap >= neededHeight) return { bottom: cursor, top: cursor + neededHeight }
    cursor = Math.max(cursor, b.b)
    if (cursor >= usableTop) break
  }
  if (usableTop - cursor >= neededHeight) return { bottom: cursor, top: cursor + neededHeight }
  return null
}

/** 读取产品参数中的数值（带默认值） */
function pnum(product: HardwareProduct, key: string, fallback: number): number {
  const v = product.params[key]
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** 可以在柜内上下挪位寻找空档安装的产品（拉篮 / 转角 / 旋转 / 抽拉架 / 升降衣架） */
const SLOT_MODELS = new Set<HardwareModelKey>(['basket', 'pulloutRack', 'magicCorner', 'flyfish', 'carousel', 'rotatingShoe', 'rotatingHanger', 'liftHanger'])

/** 给候选安装位置做静态 + 活动范围碰撞检测（用于自动寻找空档） */
function slotCollides(product: HardwareProduct, base: HardwarePlacement, ctx: FitContext): boolean {
  const pos = base.position
  const size = base.size
  const box = rectBox(pos, size, product.name)
  const panels = ctx.panels.filter((p) => p.visible && ['adjustableShelf', 'fixedShelf', 'divider'].includes(p.kind))
  for (const p of panels) if (overlaps(box, rectBox(p.position, p.size, p.name), 2)) return true
  for (const h of ctx.hardware) if (h.visible && overlaps(box, rectBox(h.position, h.size, h.name), 4)) return true
  for (const d of ctx.drawers) if (d.visible && overlaps(box, rectBox(d.position, d.size, d.name), 4)) return true
  const hits = (sweep: Box) => {
    for (const p of panels) if (overlaps(sweep, rectBox(p.position, p.size, p.name), 4)) return true
    for (const h of ctx.hardware) if (h.visible && overlaps(sweep, rectBox(h.position, h.size, h.name), 4)) return true
    for (const d of ctx.drawers) if (d.visible && overlaps(sweep, rectBox(d.position, d.size, d.name), 4)) return true
    return false
  }
  const m = product.motion
  if (m.type === 'pullOut' && m.range > 0) return hits({ ...box, z0: pos[2], z1: pos[2] + m.range })
  if (m.type === 'linkedPull' && m.range > 0) {
    const mainW = pnum(product, 'mainWidth', 340)
    const swing = pnum(product, 'swing', m.linkage?.swing ?? 280)
    return hits({ x0: pos[0] - mainW / 2 - swing, x1: pos[0] + mainW / 2, y0: box.y0, y1: box.y1, z0: pos[2], z1: pos[2] + m.range, name: product.name })
  }
  if (m.type === 'rotate' && m.range > 0) {
    const r = Math.max(product.installWidth, product.installDepth) / 2
    return hits({ x0: pos[0] - r, x1: pos[0] + r, y0: box.y0, y1: box.y1, z0: pos[2] - r, z1: pos[2] + r, name: product.name })
  }
  if (m.type === 'lift' && m.range > 0) return hits({ x0: box.x0, x1: box.x1, y0: box.y0 - m.range, y1: box.y1, z0: box.z0, z1: box.z1, name: product.name })
  return false
}

/** 在柜内寻找安装空位：优先靠近建议位置，按「竖向高度 × 横向分格」扫描，返回静态与活动范围都不碰撞的位置 */
function findSlotPlacement(product: HardwareProduct, cab: Cabinet, base: HardwarePlacement, ctx: FitContext): HardwarePlacement {
  const inner = cabinetInterior(cab)
  const clr = product.clearance
  const h = base.size[1]
  const w = base.size[0]
  const minBottom = inner.minY + clr.bottom
  const maxBottom = inner.maxY - clr.top - h
  if (maxBottom < minBottom) return base
  const baseBottom = base.position[1] - h / 2
  const lows: number[] = []
  for (let b = minBottom; b <= maxBottom + 0.01; b += 10) lows.push(b)
  if (lows.length === 0) lows.push(minBottom)
  if (maxBottom - lows[lows.length - 1] > 1) lows.push(maxBottom)
  lows.sort((a, b) => Math.abs(a - baseBottom) - Math.abs(b - baseBottom))
  // 横向候选：原位置 + 被竖隔板分出的各格中心
  const divs = ctx.panels.filter((p) => p.visible && p.kind === 'divider').map((p) => p.position[0]).sort((a, b) => a - b)
  const bounds = [inner.minX, ...divs, inner.maxX]
  const xs: number[] = [base.position[0]]
  for (let i = 0; i < bounds.length - 1; i++) xs.push((bounds[i] + bounds[i + 1]) / 2)
  xs.sort((a, b) => Math.abs(a - base.position[0]) - Math.abs(b - base.position[0]))
  for (const x of xs) {
    if (x - w / 2 < inner.minX - 1 || x + w / 2 > inner.maxX + 1) continue
    for (const b of lows) {
      const cand: HardwarePlacement = { ...base, position: [x, b + h / 2, base.position[2]] }
      if (!slotCollides(product, cand, ctx)) return cand
    }
  }
  return base
}

/** 按产品类别 / 模型计算安装位置与外形尺寸（世界坐标或柜体局部坐标，自由拼装区=世界坐标） */
export function computePlacement(product: HardwareProduct, cab: Cabinet, ctx?: FitContext): HardwarePlacement {
  const inner = cabinetInterior(cab)
  const clr = product.clearance
  const size: Vec3 = [product.length, product.height, product.width]
  const rotation: Vec3 = [0, 0, 0]
  const isFree = !!cab.freeform
  const midX = cab.width / 2
  const midZ = cab.depth / 2

  if (isFree) {
    // 自由拼装区：五金摆在原点右侧的「安装台」，按已安装数量错位排布，避免遮挡用户手拼的板件（原点附近）
    const model = product.model3d
    const placed = cab.hardware.filter((h) => h.productId).length + cab.drawers.filter((d) => d.productId).length
    const sx = 1200 + (placed % 2) * 760
    const sz = 280 + Math.floor(placed / 2) * 640
    if (product.category === 'drawer') {
      const dy = 320 + product.height / 2
      return { position: [sx, dy, sz + product.width / 2], rotation, size: [product.length, product.height, product.width], drawer: { size: [product.length, product.height, product.width], position: [sx, dy, sz + product.width / 2] } }
    }
    if (model === 'sink') return { position: [sx, 900 - product.height / 2, sz + 80], rotation, size }
    if (model === 'basin') return { position: [sx, 900 + (String(product.params.install) === 'countertop' ? product.height / 2 : -product.height / 2), sz + 60], rotation, size }
    if (model === 'faucet') return { position: [sx, 900 + product.height / 2, sz - 60], rotation, size }
    if (model === 'hangerRod' || model === 'liftHanger' || model === 'slidingTrack') {
      const y = model === 'hangerRod' ? 1900 : model === 'liftHanger' ? 2000 - product.height / 2 : 2000
      return { position: [sx, y, sz + 20], rotation, size }
    }
    if (product.category === 'door') return { position: [sx, 900, sz], rotation, size }
    // 拉篮 / 转盘 / 转角：落地摆放
    return { position: [sx, 150 + product.height / 2, sz + Math.min(product.width, 460) / 2], rotation, size }
  }

  // ── 抽屉：找到竖向空档后按净宽/产品宽决定抽盒尺寸 ──
  if (product.category === 'drawer') {
    const needH = product.height + clr.top + clr.bottom
    const slot = findDrawerSlot(cab, needH, ctx ?? { hardware: [], drawers: [], panels: [], doors: [] })
    const bottom = slot ? slot.bottom + clr.bottom : inner.minY + clr.bottom
    const depth = Math.min(product.width, inner.depth)
    const width = product.length
    const y = bottom + product.height / 2
    const z = inner.minZ + depth / 2
    return {
      position: [midX, y, z], rotation, size: [width, product.height, depth],
      drawer: { size: [width, product.height, depth], position: [midX, y, z] },
    }
  }

  // ── 衣通 / 推拉门轨道 / 联动门：横向随柜宽自适应 ──
  if (product.model3d === 'hangerRod') {
    return {
      position: [midX, inner.maxY - 70, inner.minZ + Math.min(inner.depth / 2, 180)],
      rotation, size: [Math.max(50, inner.width), product.height, product.width],
    }
  }
  if (product.model3d === 'slidingTrack' || product.model3d === 'linkedDoor') {
    return {
      position: [midX, inner.maxY - product.height / 2 - 20, midZ],
      rotation, size: [Math.min(product.length, inner.width), product.height, product.width],
    }
  }

  // ── 厨房水槽 / 卫生间台盆 / 龙头：台面安装位置 ──
  if (product.model3d === 'sink') {
    return { position: [midX, cab.height + 12 - product.height / 2, midZ + 15], rotation, size }
  }
  if (product.model3d === 'basin') {
    const install = String(product.params.install ?? 'countertop')
    const y = install === 'countertop' ? cab.height + 22 + product.height / 2
      : install === 'wall' ? cab.height + 180 + product.height / 2
        : cab.height + 14 - product.height / 2
    return { position: [midX, y, midZ + 10], rotation, size }
  }
  if (product.model3d === 'faucet') {
    const mount = String(product.params.mount ?? 'deck')
    const y = mount === 'wall' ? cab.height + 220 + product.height / 2 : cab.height + 25 + product.height / 2
    const z = mount === 'wall' ? inner.minZ + 20 : inner.minZ + 110
    return { position: [midX + (mount === 'wall' ? 0 : 0), y, z], rotation, size }
  }

  // ── 门板五金：靠门板位置（或柜体前上部） ──
  if (product.category === 'door') {
    const door = cab.doors.find((d) => d.visible)
    if (door) {
      const x = door.hingeSide === 'right' ? door.position[0] + door.size[0] / 2 - 60 : door.position[0] - door.size[0] / 2 + 60
      return {
        position: [x, String(product.model3d) === 'slidingTrack' ? cab.height - 20 : Math.min(cab.height - 120, door.position[1] + door.size[1] * 0.3), door.position[2] + door.thickness / 2 + 12],
        rotation, size: [Math.min(product.length, cab.width), product.height, product.width],
      }
    }
    return { position: [cab.width * 0.2, cab.height * 0.6, inner.maxZ + 30], rotation, size }
  }

  // ── 升降衣架：顶部吊装 ──
  if (product.model3d === 'liftHanger') {
    const base: HardwarePlacement = { position: [midX, inner.maxY - product.height / 2 - 10, inner.minZ + Math.min(inner.depth / 2, 260)], rotation, size: [Math.min(product.length, inner.width), product.height, Math.min(product.width, inner.depth)] }
    return ctx ? findSlotPlacement(product, cab, base, ctx) : base
  }

  // ── 转角 / 旋转 / 拉篮 / 抽拉架：柜底安装（自动向上寻找不碰撞的空档） ──
  const y = inner.minY + clr.bottom + product.height / 2
  const z = inner.minZ + Math.min(inner.depth, product.width) / 2 + clr.back
  const x = midX
  const base: HardwarePlacement = { position: [x, y, z], rotation, size }
  if (ctx && SLOT_MODELS.has(product.model3d)) return findSlotPlacement(product, cab, base, ctx)
  return base
}

function labelCabinetTypes(types: CabinetCategory[] | 'any'): string {
  if (types === 'any') return '任意柜型'
  return types.map((t) => CABINET_CATEGORY_LABELS[t] ?? t).join(' / ')
}

/** 五金运动轨迹（用于 3D 模型与碰撞检查）：主件行程与联动件偏移 */
export function magicCornerLinkage(product: HardwareProduct, ratio: number) {
  const r = Math.max(0, Math.min(1, ratio))
  const max = product.motion.range
  const lag = product.motion.linkage?.lag ?? 0.4
  const swing = Number(product.params.swing ?? product.motion.linkage?.swing ?? 240)
  const t = Math.max(0, Math.min(1, (r - lag) / Math.max(0.01, 1 - lag)))
  const eased = t * t * (3 - 2 * t)
  return {
    mainZ: r * max,
    innerZ: eased * max * 0.94,
    innerX: -eased * swing,
    ratio: r,
  }
}

/** 五金开启程度 0..1：旋转类读 spin，直线类读 extended */
export function hardwareOpenRatio(product: HardwareProduct | undefined, hw: Pick<Hardware, 'spin' | 'extended'>): number {
  if (!product || product.motion.range <= 0) return 0
  const v = product.motion.type === 'rotate' ? Math.abs(hw.spin) : Math.abs(hw.extended)
  return Math.max(0, Math.min(1, v / product.motion.range))
}

/** 按开启比例换算实例的 extended / spin */
export function hardwareOpenTarget(product: HardwareProduct, ratio: number): { extended: number; spin: number } {
  const r = Math.max(0, Math.min(1, ratio))
  const v = product.motion.range * r
  if (product.motion.type === 'rotate') return { extended: 0, spin: round(v * product.motion.direction) }
  if (product.motion.type === 'pullOut' || product.motion.type === 'linkedPull' || product.motion.type === 'slide') return { extended: round(v * product.motion.direction), spin: 0 }
  if (product.motion.type === 'lift') return { extended: round(v), spin: 0 }
  return { extended: 0, spin: 0 }
}

/** 水槽 / 台盆开孔与内胆参数（供 2D 加工图 / 属性面板使用，第三阶段孔位系统会复用） */
export function sinkCutout(product: HardwareProduct) {
  const bowls = Math.max(1, Math.round(pnum(product, 'bowls', 1)))
  const bowlWidth = pnum(product, 'bowlWidth', product.length - 60)
  const bowlDepth = pnum(product, 'bowlDepth', product.width - 60)
  const bowlHeight = pnum(product, 'bowlHeight', product.height - 10)
  const rimWidth = pnum(product, 'rimWidth', 40)
  const gap = pnum(product, 'bowlGap', 24)
  const install = String(product.params.install ?? 'top')
  const lip = install === 'undermount' ? 10 : 12
  const totalBowlW = bowls * bowlWidth + (bowls - 1) * gap
  const cutW = totalBowlW + lip * 2
  const cutD = bowlDepth + lip * 2
  const bowlList = Array.from({ length: bowls }, (_, i) => ({
    x: -totalBowlW / 2 + bowlWidth / 2 + i * (bowlWidth + gap),
    width: bowlWidth, depth: bowlDepth, height: bowlHeight,
  }))
  return {
    width: round(cutW), depth: round(cutD), radius: round(pnum(product, 'cornerRadius', 24)),
    bowls: bowlList, bowlWidth, bowlDepth, bowlHeight, rimWidth, install,
    faucetHoles: Math.max(0, Math.round(pnum(product, 'faucetHoles', 1))),
    faucetHoleDiameter: 35,
    drainDiameter: round(pnum(product, 'drainDiameter', 114)),
  }
}

/** 把柜体中旧版基础五金（无 productId）升级为参数化产品实例并重新计算安装位置 */
export function upgradeCabinetHardware(cab: Cabinet, products: HardwareProduct[]): Hardware[] {
  let changed = false
  const placed: Hardware[] = []
  const next = cab.hardware.map((h) => {
    if (h.productId || h.id.startsWith(`${cab.id}-gen-`)) { placed.push(h); return h }
    const pid = LEGACY_HARDWARE_PRODUCT[h.type]
    const prod = pid ? findHardwareProduct(products, pid) : undefined
    if (!pid || !prod) { placed.push(h); return h }
    // 已升级的实例按顺序避让（自动向上找空档），避免与自动抽屉 / 层板 / 其他五金重叠
    const ctx = { hardware: placed, drawers: cab.drawers, panels: cab.panels, doors: cab.doors }
    const pl = computePlacement(prod, cab, ctx)
    const finish = resolveFinish(prod)
    changed = true
    const upgraded: Hardware = {
      ...h, productId: pid, name: prod.name, size: pl.size, position: pl.position, rotation: pl.rotation,
      color: h.color ?? finish.color, metalness: h.metalness ?? finish.metalness, roughness: h.roughness ?? finish.roughness,
    }
    placed.push(upgraded)
    return upgraded
  })
  return changed ? next : cab.hardware
}

export type FitProductInput = Partial<HardwareProduct> & { id?: string; name?: string }

export interface FitCheckSummary {
  errors: FitIssue[]
  warnings: FitIssue[]
}

/** 检查一个产品能否安装进指定柜体 */
export function checkHardwareFit(product: HardwareProduct, cab: Cabinet, ctx?: FitContext, options: FitOptions = {}): FitResult {
  const errors: FitIssue[] = []
  const warnings: FitIssue[] = []
  const context: FitContext = ctx ?? { hardware: cab.hardware, drawers: cab.drawers, panels: cab.panels, doors: cab.doors }
  const inner = cabinetInterior(cab)
  const isFree = !!cab.freeform
  const clr = product.clearance
  const clampCtx: FitContext = {
    ...context,
    hardware: context.hardware.filter((h) => h.id !== options.ignoreHardwareId),
    drawers: context.drawers.filter((d) => d.id !== options.ignoreDrawerId),
  }

  // 1) 适用柜型
  if (!isFree && product.cabinetTypes !== 'any' && !product.cabinetTypes.includes(cab.category)) {
    warnings.push({
      code: 'cabinet-type', level: 'warn',
      message: `适用柜型为「${labelCabinetTypes(product.cabinetTypes)}」，当前是${CABINET_CATEGORY_LABELS[cab.category] ?? cab.category}，请确认安装条件`,
    })
  }

  // 2) 最小柜体宽/深/高（外廓尺寸）
  if (!isFree) {
    if (cab.width < product.minCabinetWidth) {
      errors.push({ code: 'width', level: 'error', actual: cab.width, required: product.minCabinetWidth, message: `柜体宽度不足：当前 ${round(cab.width)}mm，需要 ≥ ${product.minCabinetWidth}mm` })
    }
    if (cab.depth < product.minCabinetDepth) {
      errors.push({ code: 'depth', level: 'error', actual: cab.depth, required: product.minCabinetDepth, message: `柜体深度不足：当前 ${round(cab.depth)}mm，需要 ≥ ${product.minCabinetDepth}mm` })
    }
    if (cab.height < product.minCabinetHeight) {
      errors.push({ code: 'height', level: 'error', actual: cab.height, required: product.minCabinetHeight, message: `柜体高度不足：当前 ${round(cab.height)}mm，需要 ≥ ${product.minCabinetHeight}mm` })
    }
  }

  // 3) 安装空间（柜内净空 + 安装间隙）
  const adaptiveWidth = product.model3d === 'hangerRod' || product.model3d === 'slidingTrack' || product.model3d === 'linkedDoor'
  const needW = adaptiveWidth ? 0 : product.installWidth + clr.side * 2
  const needD = product.installDepth + clr.back + clr.front
  const needH = product.installHeight + clr.top + clr.bottom
  if (!isFree) {
    if (needW > 0 && inner.width < needW) {
      errors.push({ code: 'install-width', level: 'error', actual: round(inner.width), required: round(needW), message: `柜内净宽不足：净宽 ${round(inner.width)}mm，安装需要 ${round(needW)}mm（产品安装宽 ${product.installWidth} + 两侧间隙 ${round(clr.side * 2)}）` })
    }
    if (inner.depth < needD) {
      errors.push({ code: 'install-depth', level: 'error', actual: round(inner.depth), required: round(needD), message: `柜内净深不足：净深 ${round(inner.depth)}mm，安装需要 ${round(needD)}mm（含前/后间隙）` })
    }
    if (product.model3d === 'hangerRod') {
      // 衣通按柜内净高安装：需离顶 ≥ 40mm 且下方至少留 400mm 挂衣空间
      if (inner.height < 500) errors.push({ code: 'install-height', level: 'error', actual: round(inner.height), required: 500, message: `柜内净高不足：衣通需要至少 500mm 净高，当前 ${round(inner.height)}mm` })
    } else if (product.category !== 'drawer' && product.model3d !== 'faucet' && inner.height < needH) {
      // 龙头立在台面上方，不受柜内净高限制
      errors.push({ code: 'install-height', level: 'error', actual: round(inner.height), required: round(needH), message: `柜内净高不足：净高 ${round(inner.height)}mm，安装需要 ${round(needH)}mm` })
    }
  }

  const placement = computePlacement(product, cab, clampCtx)
  const size = placement.size
  const pos = placement.position

  if (product.category === 'drawer') {
    // 抽屉：检查连续竖向空档 & 竖隔板
    if (!isFree) {
      const needSlot = product.height + clr.top + clr.bottom
      const slot = findDrawerSlot(cab, needSlot, clampCtx, options.ignoreDrawerId)
      if (!slot) {
        errors.push({ code: 'slot', level: 'error', message: `柜内没有 ${round(needSlot)}mm 高的连续空档可装此抽屉：请减少层板 / 抽屉，或选择更矮的抽屉型号` })
      }
      const drawerBox = rectBox(pos, size, product.name)
      for (const p of clampCtx.panels) {
        if (!p.visible || p.kind !== 'divider') continue
        const pb = rectBox(p.position, p.size, p.name)
        if (overlaps(drawerBox, pb, 2)) {
          errors.push({ code: 'collision-panel', level: 'error', message: `安装位置与竖隔板「${p.name}」冲突：抽屉需要通长空间，请先移除竖隔板或换窄柜` })
          break
        }
      }
    }
  } else {
    // 静态冲突：板件（层板 / 竖隔板）、已有五金、已有抽屉
    const box = rectBox(pos, size, product.name)
    for (const p of clampCtx.panels) {
      if (!p.visible || !['adjustableShelf', 'fixedShelf', 'divider'].includes(p.kind)) continue
      if (overlaps(box, rectBox(p.position, p.size, p.name), 2)) {
        errors.push({ code: 'collision-panel', level: 'error', message: `安装位置与「${p.name}」冲突：请调整层板 / 隔板位置或选择其他安装位置` })
        break
      }
    }
    for (const h of clampCtx.hardware) {
      if (!h.visible) continue
      if (overlaps(box, rectBox(h.position, h.size, h.name), 4)) {
        errors.push({ code: 'collision-hardware', level: 'error', message: `安装位置与已安装的「${h.name}」重叠，请调整位置或先移除` })
        break
      }
    }
    for (const d of clampCtx.drawers) {
      if (!d.visible) continue
      if (overlaps(box, rectBox(d.position, d.size, d.name), 4)) {
        errors.push({ code: 'collision-drawer', level: 'error', message: `安装位置与「${d.name}」冲突` })
        break
      }
    }
  }

  // 4) 活动范围 / 运动碰撞
  const motion = product.motion
  const range = motion.range
  const doorBlocking = cab.doors.filter((d) => d.visible && Math.abs(d.openAngle) < 80)
  if (['pullOut', 'linkedPull', 'slide'].includes(motion.type) && cab.doors.length > 0 && doorBlocking.length > 0) {
    warnings.push({ code: 'door-clearance', level: 'warn', message: `有 ${doorBlocking.length} 扇门开启角度小于 80°，拉出时可能与门板干涉，建议将门板开启角调到 90° 以上` })
  }
  if (!isFree) {
    if (motion.type === 'pullOut' || motion.type === 'linkedPull') {
      const range = motion.range
      if (motion.type === 'linkedPull') {
        const mainW = pnum(product, 'mainWidth', 340)
        const swing = pnum(product, 'swing', motion.linkage?.swing ?? 280)
        const required = mainW + swing + clr.side * 2
        if (inner.width < required) {
          errors.push({ code: 'motion', level: 'error', actual: round(inner.width), required: round(required), message: `联动摆出空间不足：主篮 ${mainW}mm + 侧摆 ${swing}mm + 间隙，需要柜内净宽 ≥ ${round(required)}mm，当前 ${round(inner.width)}mm` })
        }
        // 联动轨迹包络盒：横向为主篮 + 侧摆，纵深为拉出行程
        const sweep: Box = {
          x0: pos[0] - mainW / 2 - swing, x1: pos[0] + mainW / 2,
          y0: pos[1] - product.height / 2, y1: pos[1] + product.height / 2,
          z0: pos[2], z1: pos[2] + range,
          name: product.name,
        }
        for (const h of clampCtx.hardware) {
          if (!h.visible) continue
          if (overlaps(sweep, rectBox(h.position, h.size, h.name), 4)) {
            errors.push({ code: 'motion-collision', level: 'error', message: `联动拉出 ${range}mm 时会撞到「${h.name}」，请调整五金位置或先移除` })
            break
          }
        }
        for (const d of clampCtx.drawers) {
          if (!d.visible) continue
          if (overlaps(sweep, rectBox(d.position, d.size, d.name), 4)) {
            errors.push({ code: 'motion-collision', level: 'error', message: `联动拉出 ${range}mm 时会撞到「${d.name}」` })
            break
          }
        }
      } else if (range > 0) {
        const sweep: Box = {
          x0: pos[0] - size[0] / 2, x1: pos[0] + size[0] / 2,
          y0: pos[1] - size[1] / 2, y1: pos[1] + size[1] / 2,
          z0: pos[2], z1: pos[2] + range,
          name: product.name,
        }
        for (const h of clampCtx.hardware) {
          if (!h.visible) continue
          if (overlaps(sweep, rectBox(h.position, h.size, h.name), 4)) {
            errors.push({ code: 'motion-collision', level: 'error', message: `拉出 ${range}mm 时会撞到「${h.name}」，请调整安装高度 / 位置` })
            break
          }
        }
        for (const d of clampCtx.drawers) {
          if (!d.visible) continue
          if (overlaps(sweep, rectBox(d.position, d.size, d.name), 4)) {
            errors.push({ code: 'motion-collision', level: 'error', message: `拉出 ${range}mm 时会撞到「${d.name}」` })
            break
          }
        }
        for (const p of clampCtx.panels) {
          if (!p.visible || !['adjustableShelf', 'fixedShelf', 'divider'].includes(p.kind)) continue
          if (overlaps(sweep, rectBox(p.position, p.size, p.name), 4)) {
            errors.push({ code: 'motion-collision', level: 'error', message: `拉出 ${range}mm 时会撞到「${p.name}」` })
            break
          }
        }
      }
    }
    if (motion.type === 'rotate' && range > 0) {
      const shape = String(product.params.shape ?? 'round')
      if (product.model3d === 'carousel' && (shape === 'round' || shape === 'kidney')) {
        const diameter = Math.max(product.installWidth, product.installDepth)
        const need = diameter + clr.side * 2
        if (inner.width < need) {
          errors.push({ code: 'motion', level: 'error', actual: round(inner.width), required: round(need), message: `旋转半径 ${round(diameter / 2)}mm 超出柜内净宽：需要净宽 ≥ ${round(need)}mm，当前 ${round(inner.width)}mm` })
        }
        if (inner.depth < diameter + clr.back) {
          errors.push({ code: 'motion', level: 'error', actual: round(inner.depth), required: round(diameter + clr.back), message: `旋转半径 ${round(diameter / 2)}mm 超出柜内净深：需要净深 ≥ ${round(diameter + clr.back)}mm，当前 ${round(inner.depth)}mm` })
        }
      }
      if (product.model3d === 'flyfish') {
        // 飞碟架为 1/4 圆托盘：深度不足时会转出柜前，给出提示而不是直接拒绝
        if (inner.depth < product.length * 0.62) {
          warnings.push({ code: 'motion-clearance', level: 'warn', message: `转角较浅（净深 ${round(inner.depth)}mm），飞碟转出时会伸出柜前，请确认前方净空 ≥ ${round(product.length - inner.depth)}mm` })
        }
      }
      // 旋转扫掠盒：与相邻五金 / 抽屉碰撞
      const r = Math.max(product.installWidth, product.installDepth) / 2
      const sweep: Box = {
        x0: pos[0] - r, x1: pos[0] + r,
        y0: pos[1] - size[1] / 2, y1: pos[1] + size[1] / 2,
        z0: pos[2] - r, z1: pos[2] + r,
        name: product.name,
      }
      for (const h of clampCtx.hardware) {
        if (!h.visible) continue
        if (overlaps(sweep, rectBox(h.position, h.size, h.name), 6)) {
          errors.push({ code: 'motion-collision', level: 'error', message: `旋转时会碰到「${h.name}」，请调整安装高度或位置` })
          break
        }
      }
    }
    if (motion.type === 'lift' && range > 0) {
      const sweep: Box = {
        x0: pos[0] - size[0] / 2, x1: pos[0] + size[0] / 2,
        y0: pos[1] - size[1] / 2 - range, y1: pos[1] + size[1] / 2,
        z0: pos[2] - size[2] / 2, z1: pos[2] + size[2] / 2,
        name: product.name,
      }
      for (const h of clampCtx.hardware) {
        if (!h.visible) continue
        if (overlaps(sweep, rectBox(h.position, h.size, h.name), 4)) {
          errors.push({ code: 'motion-collision', level: 'error', message: `下降 ${range}mm 时会碰到「${h.name}」，请调整安装高度或先移除` })
          break
        }
      }
      for (const d of clampCtx.drawers) {
        if (!d.visible) continue
        if (overlaps(sweep, rectBox(d.position, d.size, d.name), 4)) {
          errors.push({ code: 'motion-collision', level: 'error', message: `下降 ${range}mm 时会碰到「${d.name}」` })
          break
        }
      }
      for (const p of clampCtx.panels) {
        if (!p.visible || !['adjustableShelf', 'fixedShelf', 'divider'].includes(p.kind)) continue
        if (overlaps(sweep, rectBox(p.position, p.size, p.name), 4)) {
          errors.push({ code: 'motion-collision', level: 'error', message: `下降 ${range}mm 时会碰到「${p.name}」` })
          break
        }
      }
      if (pos[1] - size[1] / 2 - range < 600) {
        warnings.push({ code: 'motion-clearance', level: 'warn', message: `下降 ${range}mm 后底部离地仅约 ${round(Math.max(0, pos[1] - size[1] / 2 - range))}mm，请确认下方净空` })
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, product, placement }
}

// ───────────────────────── 产品库校验 / 导入导出 ─────────────────────────

const CATEGORIES: HardwareCategory[] = HARDWARE_CATEGORY_ORDER
const MODEL_KEYS: HardwareModelKey[] = [
  'drawer', 'basket', 'magicCorner', 'carousel', 'flyfish', 'rotatingShoe', 'rotatingHanger', 'pulloutRack', 'liftHanger',
  'hangerRod', 'sink', 'basin', 'faucet', 'hinge', 'slide', 'liftSupport', 'flipSupport', 'foldingHinge', 'slidingTrack', 'linkedDoor',
]
const SOURCES: SpecSource[] = ['manufacturer', 'user', 'estimated']
const CONFIDENCES: SpecConfidence[] = ['verified', 'reference', 'estimated']

export function validateHardwareProduct(input: unknown, fallbackId?: string): { ok: boolean; errors: string[]; product?: HardwareProduct } {
  const errors: string[] = []
  if (!input || typeof input !== 'object') return { ok: false, errors: ['产品数据格式错误：应为对象'] }
  const raw = input as Record<string, unknown>
  const numField = (key: string, required = false): number => {
    const v = Number(raw[key])
    if (!Number.isFinite(v)) {
      if (required) errors.push(`缺少有效数值字段：${key}`)
      return 0
    }
    return v
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!name) errors.push('产品名称不能为空')
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : (fallbackId ?? `hw-user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`)
  const category = String(raw.category ?? '') as HardwareCategory
  if (!CATEGORIES.includes(category)) errors.push(`五金分类无效：${String(raw.category)}`)
  const model3d = String(raw.model3d ?? '') as HardwareModelKey
  if (!MODEL_KEYS.includes(model3d)) errors.push(`3D 模型类型无效：${String(raw.model3d)}`)
  const length = numField('length', true)
  const width = numField('width', true)
  const height = numField('height', true)
  for (const [k, v] of [['length(宽)', length], ['width(深)', width], ['height(高)', height]] as const) {
    if (v <= 0) errors.push(`${k} 必须大于 0`)
  }
  const installWidth = raw.installWidth === undefined ? length : numField('installWidth')
  const installDepth = raw.installDepth === undefined ? width : numField('installDepth')
  const installHeight = raw.installHeight === undefined ? height : numField('installHeight')
  for (const [k, v] of [['installWidth', installWidth], ['installDepth', installDepth], ['installHeight', installHeight]] as const) {
    if (v < 0) errors.push(`${k} 不能为负数`)
  }
  const minCabinetWidth = raw.minCabinetWidth === undefined ? Math.round(installWidth + 36) : numField('minCabinetWidth')
  const minCabinetDepth = raw.minCabinetDepth === undefined ? Math.round(installDepth + 9) : numField('minCabinetDepth')
  const minCabinetHeight = raw.minCabinetHeight === undefined ? Math.round(installHeight + 36) : numField('minCabinetHeight')
  const clrRaw = (raw.clearance && typeof raw.clearance === 'object' ? raw.clearance : {}) as Record<string, unknown>
  const cnum = (k: string, d: number) => { const v = Number(clrRaw[k]); return Number.isFinite(v) && v >= 0 ? v : d }
  const clearance = { side: cnum('side', 5), top: cnum('top', 10), bottom: cnum('bottom', 10), back: cnum('back', 0), front: cnum('front', 0) }
  const motionRaw = (raw.motion && typeof raw.motion === 'object' ? raw.motion : {}) as Record<string, unknown>
  const motionType = String(motionRaw.type ?? 'fixed')
  if (!['pullOut', 'slide', 'linkedPull', 'rotate', 'lift', 'swing', 'fixed'].includes(motionType)) errors.push(`运动方式无效：${motionType}`)
  const mrange = Number(motionRaw.range ?? 0)
  if (!Number.isFinite(mrange) || mrange < 0) errors.push('运动行程需为 ≥ 0 的数值')
  const axis = String(motionRaw.axis ?? 'z')
  if (!['x', 'y', 'z'].includes(axis)) errors.push('运动轴需为 x / y / z')
  const dir = Number(motionRaw.direction ?? 1) < 0 ? -1 : 1
  let linkage: { lag: number; swing: number } | undefined
  if (motionRaw.linkage && typeof motionRaw.linkage === 'object') {
    const lk = motionRaw.linkage as Record<string, unknown>
    const lag = Number(lk.lag ?? 0.4)
    const swing = Number(lk.swing ?? 0)
    linkage = { lag: Math.max(0, Math.min(0.9, Number.isFinite(lag) ? lag : 0.4)), swing: Math.max(0, Number.isFinite(swing) ? swing : 0) }
  }
  const source = SOURCES.includes(String(raw.source) as SpecSource) ? (String(raw.source) as SpecSource) : 'user'
  const confidence = CONFIDENCES.includes(String(raw.confidence) as SpecConfidence) ? (String(raw.confidence) as SpecConfidence) : 'estimated'
  const paramsRaw = raw.params && typeof raw.params === 'object' ? (raw.params as Record<string, unknown>) : {}
  const params: Record<string, number | string> = {}
  for (const [k, v] of Object.entries(paramsRaw)) {
    if (typeof v === 'number' || typeof v === 'string') params[k] = v
  }
  const cabinetTypesRaw = raw.cabinetTypes
  let cabinetTypes: CabinetCategory[] | 'any' = 'any'
  if (Array.isArray(cabinetTypesRaw)) cabinetTypes = cabinetTypesRaw.map(String) as CabinetCategory[]
  else if (typeof cabinetTypesRaw === 'string' && cabinetTypesRaw && cabinetTypesRaw !== 'any') cabinetTypes = cabinetTypesRaw.split(',').map((s) => s.trim()) as CabinetCategory[]
  const fixedPointsRaw = Array.isArray(raw.fixedPoints) ? raw.fixedPoints : []
  const fixedPoints: Vec3[] = fixedPointsRaw
    .filter((p): p is number[] => Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(Number(n))))
    .map((p) => [Number(p[0]), Number(p[1]), Number(p[2])] as Vec3)
  if (!fixedPoints.length) fixedPoints.push([0, 0, 0])
  const od = String(raw.openDirection ?? 'front')
  const openDirection = (['left', 'right', 'up', 'down', 'front', 'both', 'none'].includes(od) ? od : 'front') as HardwareProduct['openDirection']
  const product: HardwareProduct = {
    id, name, category, subCategory: String(raw.subCategory ?? '自定义'),
    brand: String(raw.brand ?? '未填写'), model: String(raw.model ?? ''),
    model3d, length, width, height,
    installWidth, installDepth, installHeight,
    minCabinetWidth, minCabinetDepth, minCabinetHeight,
    clearance,
    fixedPoints,
    motion: { type: motionType as HardwareProduct['motion']['type'], axis: axis as 'x' | 'y' | 'z', range: mrange, direction: dir, linkage },
    openDirection,
    cabinetTypes,
    conditions: Array.isArray(raw.conditions) ? raw.conditions.map(String) : [],
    params,
    source, confidence,
    note: typeof raw.note === 'string' ? raw.note : undefined,
    builtin: !!raw.builtin,
  }
  return { ok: errors.length === 0, errors, product }
}

/** 产品库 JSON 导出（可直接导入回来 / 分享给他人） */
export function serializeHardwareProducts(products: HardwareProduct[]): string {
  return JSON.stringify({
    kind: 'cabinet-studio-hardware-products',
    version: 1,
    exportedAt: new Date().toISOString(),
    products,
  }, null, 2)
}

export interface ImportProductsResult {
  ok: boolean
  error?: string
  added: number
  updated: number
  skipped: number
  messages: string[]
  products: HardwareProduct[]
}

/** 导入产品 JSON：支持单个对象 / 数组 / {products:[...]}；同 id 视为更新（保留用户数据来源标注） */
export function importHardwareProductsJson(json: string, existing: HardwareProduct[]): ImportProductsResult {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return { ok: false, error: 'JSON 解析失败，请检查文件格式', added: 0, updated: 0, skipped: 0, messages: [], products: existing }
  }
  let rawList: unknown[]
  if (Array.isArray(data)) rawList = data
  else if (data && typeof data === 'object' && Array.isArray((data as { products?: unknown }).products)) rawList = (data as { products: unknown[] }).products
  else if (data && typeof data === 'object' && 'name' in data) rawList = [data]
  else return { ok: false, error: '未找到产品数据：需要 { products: [...] }、数组或单个产品对象', added: 0, updated: 0, skipped: 0, messages: [], products: existing }
  if (rawList.length > 500) return { ok: false, error: '一次最多导入 500 个产品', added: 0, updated: 0, skipped: 0, messages: [], products: existing }
  const next = existing.map((p) => ({ ...p, clearance: { ...p.clearance }, motion: { ...p.motion }, params: { ...p.params } }))
  let added = 0, updated = 0, skipped = 0
  const messages: string[] = []
  rawList.forEach((item, i) => {
    if (!item || typeof item !== 'object') { skipped++; messages.push(`第 ${i + 1} 项不是有效对象，已跳过`); return }
    const rawObj = item as Record<string, unknown>
    const res = validateHardwareProduct(rawObj, typeof rawObj.id === 'string' ? rawObj.id : undefined)
    if (!res.ok || !res.product) { skipped++; messages.push(`第 ${i + 1} 项校验失败：${res.errors.join('；')}`); return }
    const prod = res.product
    // 导入的未知来源数据强制标记为“用户录入”，避免误当作厂商实测
    if (!rawObj.source) prod.source = 'user'
    const idx = next.findIndex((p) => p.id === prod.id)
    if (idx >= 0) { next[idx] = prod; updated++ }
    else { next.push(prod); added++ }
  })
  return { ok: true, added, updated, skipped, messages, products: next }
}

/** 兼容旧工程：缺少产品库时补齐默认库；旧版五金按类型关联默认参数化产品 */
export function normalizeHardwareProducts(products: HardwareProduct[] | undefined): HardwareProduct[] {
  if (!products || !Array.isArray(products) || products.length === 0) return createDefaultHardwareProducts()
  const clean: HardwareProduct[] = []
  for (const item of products) {
    const res = validateHardwareProduct(item, typeof item?.id === 'string' ? item.id : undefined)
    if (res.ok && res.product) clean.push({ ...res.product, builtin: !!item.builtin })
  }
  return clean.length ? clean : createDefaultHardwareProducts()
}

/** 旧版五金类型 → 默认参数化产品 id */
export function legacyProductId(type: HardwareType): string | undefined {
  return LEGACY_HARDWARE_PRODUCT[type]
}

/** 由产品生成一个待安装的五金实例（不含抽屉；抽屉由 store 转为 Drawer） */
export function buildHardwareInstance(product: HardwareProduct, placement: HardwarePlacement, id: string): Hardware {
  const mapType: Partial<Record<HardwareModelKey, HardwareType>> = {
    drawer: 'pullOutShelf', basket: 'basket', magicCorner: 'basket', carousel: 'carousel', flyfish: 'flyfish',
    rotatingShoe: 'rotatingShoe', rotatingHanger: 'rotatingHanger', pulloutRack: 'pullOutShelf', liftHanger: 'hangerRod',
    hangerRod: 'hangerRod', sink: 'sink', basin: 'washbasin', faucet: 'faucet', hinge: 'hinge',
    slide: 'pullOutShelf', liftSupport: 'hinge', flipSupport: 'hinge', foldingHinge: 'hinge', slidingTrack: 'hinge', linkedDoor: 'hinge',
  }
  const defaultMaterial: Partial<Record<HardwareModelKey, string>> = {
    sink: 'metalSteel', basin: 'white', faucet: 'metalGold', hangerRod: 'champagne', liftHanger: 'metalSteel',
  }
  const finish = resolveFinish(product)
  return {
    id,
    type: mapType[product.model3d] ?? 'basket',
    name: product.name,
    size: placement.size,
    position: placement.position,
    rotation: placement.rotation,
    materialId: defaultMaterial[product.model3d] ?? 'metalSteel',
    visible: true,
    spin: 0,
    extended: 0,
    productId: product.id,
    color: finish.color,
    roughness: finish.roughness,
    metalness: finish.metalness,
  }
}

/** 解析产品饰面（实例覆盖优先，其次产品参数 finish/color） */
export function resolveFinish(product: HardwareProduct | undefined, override?: { color?: string; roughness?: number; metalness?: number }) {
  const finishId = String(product?.params?.finish ?? 'brushed')
  const preset = FINISH_OPTIONS.find((f) => f.id === finishId)
  const paramColor = typeof product?.params?.color === 'string' && product.params.color ? product.params.color : undefined
  const ceramic = ['ceramicWhite', 'ceramicCream'].includes(finishId)
  return {
    finishId,
    color: override?.color ?? paramColor ?? preset?.color ?? '#b8bcc0',
    metalness: override?.metalness ?? preset?.metalness ?? (ceramic ? 0.02 : 0.75),
    roughness: override?.roughness ?? preset?.roughness ?? (ceramic ? 0.14 : 0.3),
  }
}

/** 产品是否属于“固定饰面类”（水槽/台盆/龙头），可在属性面板切换饰面颜色 */
export function isFixtureProduct(product: HardwareProduct | undefined): boolean {
  return !!product && ['sink', 'basin', 'faucet'].includes(product.model3d)
}

/** 由产品生成一个抽屉实例（尺寸/位置来自 placement.drawer） */
export function buildDrawerFromProduct(product: HardwareProduct, placement: HardwarePlacement, id: string, materialId: string): Drawer {
  const box = placement.drawer ?? { size: placement.size, position: placement.position }
  const sideT = pnum(product, 'sideThickness', 12)
  const bottomT = pnum(product, 'bottomThickness', 9)
  const backT = pnum(product, 'backThickness', 9)
  const slideLength = pnum(product, 'slideLength', Math.round(box.size[2] - 20))
  const drawerType: Drawer['type'] = product.subCategory.includes('隐藏') ? 'hidden' : product.subCategory.includes('多') ? 'multi' : box.size[1] >= 260 ? 'tall' : 'standard'
  return {
    id,
    type: drawerType,
    name: product.name,
    size: box.size,
    position: box.position,
    materialId,
    visible: true,
    extension: 0,
    softClose: pnum(product, 'softClose', 0) === 1,
    frontThickness: pnum(product, 'frontThickness', 18),
    productId: product.id,
    sideThickness: sideT,
    bottomThickness: bottomT,
    backThickness: backT,
    gap: pnum(product, 'gap', 3),
    slideLength,
  }
}

/** 抽屉 / 五金的开合状态文本 */
export function hardwareOpenLabel(product: HardwareProduct | undefined, hw: Pick<Hardware, 'spin' | 'extended'>): string {
  if (!product) return ''
  const m = product.motion
  if (m.type === 'rotate') return `${Math.round(Math.abs(hw.spin))}° / ${m.range}°`
  if (m.type === 'fixed' || m.type === 'swing') return ''
  return `${Math.round(Math.abs(hw.extended))} / ${m.range} mm`
}

/** 供 UI 使用的产品参数键中文标签 */
export const PRODUCT_PARAM_LABELS: Record<string, { label: string; unit: string; step?: number; min?: number; max?: number }> = {
  sideThickness: { label: '侧板厚', unit: 'mm', step: 1, min: 8, max: 25 },
  bottomThickness: { label: '底板厚', unit: 'mm', step: 1, min: 5, max: 25 },
  backThickness: { label: '背板厚', unit: 'mm', step: 1, min: 5, max: 25 },
  frontThickness: { label: '抽面厚', unit: 'mm', step: 1, min: 12, max: 25 },
  slideLength: { label: '滑轨长度', unit: 'mm', step: 25, min: 200, max: 800 },
  gap: { label: '安装间隙', unit: 'mm', step: 1, min: 0, max: 20 },
  extensionRatio: { label: '拉出比例', unit: '', step: 0.05, min: 0.3, max: 1 },
  bars: { label: '横杆数量', unit: '根', step: 1, min: 1, max: 20 },
  basketCount: { label: '篮 / 盘数量', unit: '个', step: 1, min: 1, max: 8 },
  trays: { label: '托盘层数', unit: '层', step: 1, min: 1, max: 5 },
  trayHeight: { label: '托盘高度', unit: 'mm', step: 5, min: 20, max: 400 },
  angle: { label: '旋转角度', unit: '°', step: 5, min: 30, max: 360 },
  bowlWidth: { label: '盆胆宽', unit: 'mm', step: 10, min: 150, max: 1200 },
  bowlDepth: { label: '盆胆深', unit: 'mm', step: 10, min: 150, max: 800 },
  bowlHeight: { label: '盆胆高', unit: 'mm', step: 5, min: 60, max: 400 },
  rimWidth: { label: '盆边宽', unit: 'mm', step: 5, min: 10, max: 120 },
  cornerRadius: { label: '内角 R', unit: 'mm', step: 2, min: 0, max: 100 },
  faucetHoles: { label: '龙头孔数', unit: '个', step: 1, min: 0, max: 3 },
  drainDiameter: { label: '下水口径', unit: 'mm', step: 1, min: 60, max: 160 },
  spoutReach: { label: '出水嘴长', unit: 'mm', step: 10, min: 60, max: 300 },
  spoutHeight: { label: '出水高度', unit: 'mm', step: 10, min: 40, max: 400 },
  mainWidth: { label: '主篮宽', unit: 'mm', step: 10, min: 150, max: 800 },
  innerWidth: { label: '内篮宽', unit: 'mm', step: 10, min: 150, max: 800 },
  swing: { label: '侧摆行程', unit: 'mm', step: 10, min: 0, max: 700 },
  armDrop: { label: '下拉行程', unit: 'mm', step: 10, min: 100, max: 800 },
  rods: { label: '横杆数量', unit: '根', step: 1, min: 2, max: 20 },
  shelves: { label: '层数', unit: '层', step: 1, min: 1, max: 12 },
  softClose: { label: '缓冲', unit: '', step: 1, min: 0, max: 1 },
  bowls: { label: '盆数', unit: '个', step: 1, min: 1, max: 3 },
}
