import type { Cabinet, Door, Drawer, Hardware, Panel, SketchLayout, SketchLine, SketchModule, Vec3 } from '../types'
import { clamp, shapeOutline } from './geometry'

/* ============================================================
 * 自由画柜（画线成柜）布局引擎
 * 坐标：世界 mm，X 向右、Y 向上，原点在柜体左下角；外框宽 W、高 H。
 * 用户在格子内划一笔横线/竖线 → 自动贯穿所在分区、吸附对齐 → 分区一分为二。
 * 分区按几何比例自动识别功能（门板 / 抽屉 / 挂衣区 / 展示格 / 鞋架 / 层板格），
 * 也可由用户逐个手动指定；最终由 buildSketchCabinet 生成真实柜体（板件 / 门板 / 抽屉 / 五金）。
 * ============================================================ */

export const SKETCH_MIN_CELL = 120
export const SKETCH_MIN_STROKE = 36
export const SKETCH_SNAP_TOL = 26
export const SKETCH_DEFAULT = { width: 1800, height: 2400, depth: 600 } as const

export const SKETCH_MODULE_LABELS: Record<SketchModule, string> = {
  auto: '自动识别',
  door: '平开门',
  doubleDoor: '对开门',
  drawer: '抽屉',
  pullOut: '抽拉置物架',
  hanging: '挂衣区',
  shelf: '层板格',
  niche: '展示格',
  shoe: '鞋架',
  open: '开放格',
}

export const SKETCH_MODULE_OPTIONS: SketchModule[] = ['auto', 'door', 'doubleDoor', 'drawer', 'pullOut', 'hanging', 'niche', 'shelf', 'open', 'shoe']

export interface SketchRect { x0: number; y0: number; x1: number; y1: number; w: number; h: number }
export interface SketchCellRect extends SketchRect { key: string }
export interface SketchCell extends SketchCellRect {
  /** 稳定几何 key（用于记录用户功能指定 & DOM 测试） */
  index: number
  /** 当前生效功能（用户指定优先，否则自动识别结果；自定义标识时回退自动识别） */
  module: SketchModule
  /** 自动识别结果 */
  auto: SketchModule
  /** 是否为用户手动指定 */
  manual: boolean
  /** 用户自定义的分区标识文字（没有内置功能对应时；显示用，生成柜体行为回退自动识别） */
  custom?: string
}

/** 分区的显示名称：自定义标识优先，其次内置功能名称 */
export function sketchCellLabel(cell: Pick<SketchCell, 'module' | 'custom'>): string {
  return cell.custom ?? SKETCH_MODULE_LABELS[cell.module]
}

export interface StrokePoint { x0: number; y0: number; x1: number; y1: number }
export interface StrokeResult {
  ok: boolean
  /** 不满足条件时的原因（可直接展示给用户） */
  reason?: string
  /** 吸附后的分区线（预览/提交共用） */
  line?: SketchLine
  /** 命中分区（被切开的格子）尺寸信息，用于预览标注 */
  target?: SketchRect
  /** 切开后的两块尺寸：h 线为 [上, 下]，v 线为 [左, 右] */
  parts?: [number, number]
}

const EPS = 0.01

export function sketchRect(x0: number, y0: number, x1: number, y1: number): SketchCellRect {
  const r = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) }
  return { ...r, w: r.x1 - r.x0, h: r.y1 - r.y0, key: cellKeyOf(r) }
}

export function cellKeyOf(r: { x0: number; y0: number; x1: number; y1: number }): string {
  return `${Math.round(r.x0)}-${Math.round(r.y0)}-${Math.round(r.x1)}-${Math.round(r.y1)}`
}

/** 把一条分区线作用到一组格子：凡是被该线完整贯穿（另一方向区间完全覆盖）且线在格子内部的，都会被一分为二 */
function applyLine(cells: SketchCellRect[], l: SketchLine): { cells: SketchCellRect[]; split: number } {
  const next: SketchCellRect[] = []
  let split = 0
  for (const c of cells) {
    if (l.dir === 'h') {
      const covers = l.a <= c.x0 + EPS && l.b >= c.x1 - EPS
      if (covers && l.pos > c.y0 + EPS && l.pos < c.y1 - EPS) {
        next.push(sketchRect(c.x0, c.y0, c.x1, l.pos), sketchRect(c.x0, l.pos, c.x1, c.y1))
        split += 1
      } else next.push(c)
    } else {
      const covers = l.a <= c.y0 + EPS && l.b >= c.y1 - EPS
      if (covers && l.pos > c.x0 + EPS && l.pos < c.x1 - EPS) {
        next.push(sketchRect(c.x0, c.y0, l.pos, c.y1), sketchRect(l.pos, c.y0, c.x1, c.y1))
        split += 1
      } else next.push(c)
    }
  }
  return { cells: next, split }
}

/** 按绘制顺序依次切开外框，得到全部矩形分区 */
export function sketchCells(width: number, height: number, lines: SketchLine[]): SketchCellRect[] {
  let cells: SketchCellRect[] = [sketchRect(0, 0, width, height)]
  for (const l of lines) cells = applyLine(cells, l).cells
  return cells
}

/** 展示顺序：从上到下（按顶边降序）、同一高度再从左到右，保证分区编号稳定 */
export function sortCells<T extends SketchCellRect>(cells: T[]): T[] {
  return [...cells].sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0 || b.y0 - a.y0 || a.x1 - b.x1)
}

/** 吸附工具：优先吸到已有分区边界（对齐），否则按步长取整 */
export function snapCoord(v: number, candidates: number[], step: number, tol = SKETCH_SNAP_TOL): number {
  let best = Infinity
  let out = v
  for (const cnd of candidates) {
    if (!Number.isFinite(cnd)) continue
    const d = Math.abs(cnd - v)
    if (d <= tol && d < best) { best = d; out = cnd }
  }
  if (best <= tol) return out
  const s = Math.max(1, step)
  return Math.round(v / s) * s
}

/** 找出落点所在（或最近）的格子 */
export function findCellAt(cells: SketchCellRect[], x: number, y: number): SketchCellRect | null {
  let inside: SketchCellRect | null = null
  for (const c of cells) {
    if (x > c.x0 - EPS && x < c.x1 + EPS && y > c.y0 - EPS && y < c.y1 + EPS) {
      // 严格在内部优先
      if (x > c.x0 + EPS && x < c.x1 - EPS && y > c.y0 + EPS && y < c.y1 - EPS) return c
      inside ??= c
    }
  }
  if (inside) return inside
  let best: SketchCellRect | null = null
  let bestD = Infinity
  for (const c of cells) {
    const dx = Math.max(c.x0 - x, 0, x - c.x1)
    const dy = Math.max(c.y0 - y, 0, y - c.y1)
    const d = Math.hypot(dx, dy)
    if (d < bestD) { bestD = d; best = c }
  }
  return bestD <= 60 ? best : null
}

let lineSeq = 0
export function newSketchLineId(): string {
  lineSeq += 1
  return `sl-${Date.now().toString(36)}-${lineSeq.toString(36)}`
}

/**
 * 划一笔：判定方向（取主导轴）、目标格子、吸附位置与最小分格限制。
 * 只做计算不修改数据；预览与提交用同一函数，保证所见即所得。
 */
export function tryStroke(
  width: number,
  height: number,
  lines: SketchLine[],
  stroke: StrokePoint,
  opts: { step?: number; minCell?: number; id?: string; freeLength?: boolean } = {},
): StrokeResult {
  const dx = stroke.x1 - stroke.x0
  const dy = stroke.y1 - stroke.y0
  if (Math.hypot(dx, dy) < SKETCH_MIN_STROKE) {
    return { ok: false, reason: '笔画太短：在格子里按住拖一小段（横线或竖线），会自动撑满整个格子' }
  }
  const minCell = opts.minCell ?? SKETCH_MIN_CELL
  const step = opts.step ?? 10
  const dir: 'h' | 'v' = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v'
  const cells = sketchCells(width, height, lines)
  // 落笔中点对应的格子（优先笔画起点所在格，其次中点）
  const cell = findCellAt(cells, stroke.x0, stroke.y0) ?? findCellAt(cells, (stroke.x0 + stroke.x1) / 2, (stroke.y0 + stroke.y1) / 2)
  if (!cell) return { ok: false, reason: '请在柜体范围内画线' }

  if (dir === 'h') {
    if (cell.h < minCell * 2) return { ok: false, reason: `这个格子只有 ${Math.round(cell.h)}mm 高，太小了，不能再横向分隔（每格至少 ${minCell}mm）` }
    const raw = (stroke.y0 + stroke.y1) / 2
    const cands: number[] = []
    for (const c of cells) { cands.push(c.y0, c.y1) }
    for (const l of lines) if (l.dir === 'h') cands.push(l.pos)
    let pos = snapCoord(raw, cands, step)
    pos = clamp(pos, cell.y0 + minCell, cell.y1 - minCell)
    if (Math.abs(pos - cell.y0) < EPS || Math.abs(pos - cell.y1) < EPS) return { ok: false, reason: '这条线和格子边缘重合了，换个位置画' }
    if (opts.freeLength) {
      const free = freeSpanH(cell, stroke, step, lines)
      if (free) {
        const line: SketchLine = { id: opts.id ?? newSketchLineId(), dir: 'h', pos, a: free[0], b: free[1], free: true }
        return { ok: true, line, target: cell, parts: [cell.y1 - pos, pos - cell.y0] }
      }
    }
    const line: SketchLine = { id: opts.id ?? newSketchLineId(), dir: 'h', pos, a: cell.x0, b: cell.x1 }
    return { ok: true, line, target: cell, parts: [cell.y1 - pos, pos - cell.y0] }
  }
  if (cell.w < minCell * 2) return { ok: false, reason: `这个格子只有 ${Math.round(cell.w)}mm 宽，太小了，不能再竖向分隔（每格至少 ${minCell}mm）` }
  const raw = (stroke.x0 + stroke.x1) / 2
  const cands: number[] = []
  for (const c of cells) { cands.push(c.x0, c.x1) }
  for (const l of lines) if (l.dir === 'v') cands.push(l.pos)
  let pos = snapCoord(raw, cands, step)
  pos = clamp(pos, cell.x0 + minCell, cell.x1 - minCell)
  if (Math.abs(pos - cell.x0) < EPS || Math.abs(pos - cell.x1) < EPS) return { ok: false, reason: '这条线和格子边缘重合了，换个位置画' }
  if (opts.freeLength) {
    const free = freeSpanV(cell, stroke, step, lines)
    if (free) {
      const line: SketchLine = { id: opts.id ?? newSketchLineId(), dir: 'v', pos, a: free[0], b: free[1], free: true }
      return { ok: true, line, target: cell, parts: [pos - cell.x0, cell.x1 - pos] }
    }
  }
  const line: SketchLine = { id: opts.id ?? newSketchLineId(), dir: 'v', pos, a: cell.y0, b: cell.y1 }
  return { ok: true, line, target: cell, parts: [pos - cell.x0, cell.x1 - pos] }
}

/** 笔触长度模式：横线 x 区间按笔触起止点吸附，返回 [a,b]；几乎贯穿整格时返回 null 交给整格线处理 */
function freeSpanH(cell: SketchCellRect, stroke: StrokePoint, step: number, lines: SketchLine[]): [number, number] | null {
  let a = Math.min(stroke.x0, stroke.x1)
  let b = Math.max(stroke.x0, stroke.x1)
  if (b - a < 60) return null
  const cands = [cell.x0, cell.x1]
  for (const l of lines) if (l.dir === 'v') cands.push(l.pos)
  a = clamp(snapCoord(a, cands, step), cell.x0, cell.x1)
  b = clamp(snapCoord(b, cands, step), cell.x0, cell.x1)
  if (b - a < 60) return null
  if (a - cell.x0 <= Math.min(step, 20)) a = cell.x0
  if (cell.x1 - b <= Math.min(step, 20)) b = cell.x1
  if (a <= cell.x0 + 1 && b >= cell.x1 - 1) return null
  return [a, b]
}

function freeSpanV(cell: SketchCellRect, stroke: StrokePoint, step: number, lines: SketchLine[]): [number, number] | null {
  let a = Math.min(stroke.y0, stroke.y1)
  let b = Math.max(stroke.y0, stroke.y1)
  if (b - a < 60) return null
  const cands = [cell.y0, cell.y1]
  for (const l of lines) if (l.dir === 'h') cands.push(l.pos)
  a = clamp(snapCoord(a, cands, step), cell.y0, cell.y1)
  b = clamp(snapCoord(b, cands, step), cell.y0, cell.y1)
  if (b - a < 60) return null
  if (a - cell.y0 <= Math.min(step, 20)) a = cell.y0
  if (cell.y1 - b <= Math.min(step, 20)) b = cell.y1
  if (a <= cell.y0 + 1 && b >= cell.y1 - 1) return null
  return [a, b]
}

/** 去掉不再有效的线（例如删线/改外框尺寸后，后面的线已无法完整贯穿任何格子） */
export function pruneLines(width: number, height: number, lines: SketchLine[]): SketchLine[] {
  let cells: SketchCellRect[] = [sketchRect(0, 0, width, height)]
  const kept: SketchLine[] = []
  for (const l of lines) {
    if (l.pos <= 0 || l.pos >= (l.dir === 'h' ? height : width)) continue
    if (l.free) {
      const lim = l.dir === 'h' ? width : height
      const a = clamp(l.a, 0, lim)
      const b = clamp(l.b, 0, lim)
      if (b - a >= 40) kept.push({ ...l, a, b })
      continue
    }
    const res = applyLine(cells, l)
    if (res.split > 0) { kept.push(l); cells = res.cells }
  }
  return kept
}

/** 点到线段的距离 */
function distToLine(l: SketchLine, x: number, y: number): number {
  if (l.dir === 'h') {
    const cx = clamp(x, l.a, l.b)
    return Math.hypot(x - cx, y - l.pos)
  }
  const cy = clamp(y, l.a, l.b)
  return Math.hypot(x - l.pos, y - cy)
}

/** 命中一条分区线（擦除用） */
export function lineAt(width: number, height: number, lines: SketchLine[], x: number, y: number, tol = 42): SketchLine | null {
  void width
  void height
  let best: SketchLine | null = null
  let bestD = Infinity
  for (const l of lines) {
    const d = distToLine(l, x, y)
    if (d <= tol && d < bestD) { bestD = d; best = l }
  }
  return best
}

/** 删除一条分区线，并自动清理因合并而失效的后续线 */
export function removeLine(width: number, height: number, lines: SketchLine[], id: string): { lines: SketchLine[]; removed: SketchLine | null } {
  const removed = lines.find((l) => l.id === id) ?? null
  if (!removed) return { lines, removed: null }
  return { lines: pruneLines(width, height, lines.filter((l) => l.id !== id)), removed }
}

/* ---------------------------- 自动功能识别 ---------------------------- */

/** 单格自动功能判定（结合整柜尺寸与邻居关系） */
export function autoModuleOf(cell: SketchRect, outer: { width: number; height: number }, all: SketchRect[]): SketchModule {
  const atTop = cell.y1 >= outer.height - 1
  const atBottom = cell.y0 <= 1
  const w = cell.w
  const h = cell.h
  // 1) 底部窄条 → 鞋架（较宽）/ 抽屉（较窄）
  if (atBottom && h <= 280) return w >= 520 ? 'shoe' : 'drawer'
  // 2) 小格 → 抽屉
  if (h <= 300 && w >= 180) return 'drawer'
  // 3) 顶部吊柜 → 平开门 / 对开门
  if (atTop && h <= 760) return w >= 820 ? 'doubleDoor' : 'door'
  // 4) 高格：宽的挂衣，窄的做层板格
  if (h >= 1000) return w >= 380 ? 'hanging' : 'shelf'
  // 5) 中格且下方紧邻抽屉/鞋架 → 展示格（带灯带）
  const hasSmallBelow = all.some((c) => c !== cell
    && Math.abs(c.y1 - cell.y0) < 1
    && c.x0 >= cell.x0 - 1 && c.x1 <= cell.x1 + 1
    && (c.h <= 300 || c.y0 <= 1))
  if (hasSmallBelow && w >= 420 && h <= 1100) return 'niche'
  // 6) 其余顶部格做门板，其余做层板格
  if (atTop) return w >= 820 ? 'doubleDoor' : 'door'
  return 'shelf'
}

/** 计算分区功能（自动识别 + 用户指定覆盖），按展示顺序返回 */
export function sketchView(layout: Pick<SketchLayout, 'width' | 'height' | 'lines' | 'overrides'>): SketchCell[] {
  const rects = sketchCells(layout.width, layout.height, layout.lines)
  const outer = { width: layout.width, height: layout.height }
  const sorted = sortCells(rects)
  return sorted.map((c, index) => {
    const auto = autoModuleOf(c, outer, rects)
    const ov = layout.overrides?.[c.key]
    const manual = !!ov && ov !== 'auto'
    const builtin = manual && Object.prototype.hasOwnProperty.call(SKETCH_MODULE_LABELS, ov as string)
    const custom = manual && !builtin ? (ov as string) : undefined
    return { ...c, index, auto, module: builtin ? (ov as SketchModule) : auto, manual, ...(custom ? { custom } : {}) }
  })
}

/** 清理已经不存在的分区附加选项（开启方式 / 玻璃门） */
export function pruneCellOpts(opts: SketchLayout['cellOpts'], width: number, height: number, lines: SketchLine[]): NonNullable<SketchLayout['cellOpts']> {
  if (!opts) return {}
  const keys = new Set(sketchCells(width, height, lines).map((c) => c.key))
  const out: NonNullable<SketchLayout['cellOpts']> = {}
  for (const [k, v] of Object.entries(opts)) if (keys.has(k)) out[k] = { ...v }
  return out
}

export function pruneOverrides(overrides: Record<string, string> | undefined, width: number, height: number, lines: SketchLine[]): Record<string, string> {
  if (!overrides) return {}
  const keys = new Set(sketchCells(width, height, lines).map((c) => c.key))
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(overrides)) if (keys.has(k) && v && v !== 'auto') out[k] = v
  return out
}

/**
 * 续画合并：新画的线与已有同向同位置（误差 ≤24mm）且端点相接/重叠（间隙 ≤touchGap）的线自动合并成一条线，
 * 沿用已有线的 id 并延长 a/b。这样在已有白线末端接着画，会自动识别成同一条线。
 */
export function mergeLineInto(lines: SketchLine[], line: SketchLine, width: number, height: number, touchGap = 150): { lines: SketchLine[]; merged: boolean; line: SketchLine } {
  const limit = line.dir === 'h' ? width : height
  const hits = lines.filter((l) => l.dir === line.dir
    && Math.abs(l.pos - line.pos) <= 24
    && Math.max(line.a, l.a) - Math.min(line.b, l.b) <= touchGap)
  if (!hits.length) return { lines, merged: false, line }
  const a = Math.max(0, Math.min(line.a, ...hits.map((l) => l.a)))
  const b = Math.min(limit, Math.max(line.b, ...hits.map((l) => l.b)))
  const free = !!line.free || hits.some((l) => l.free)
  const cur: SketchLine = { id: hits[0].id, dir: line.dir, pos: hits[0].pos, a, b, ...(free ? { free: true } : {}) }
  const hitIds = new Set(hits.map((l) => l.id))
  return { lines: [...lines.filter((l) => !hitIds.has(l.id)), cur], merged: true, line: cur }
}

/**
 * 续画：落笔点在已有分隔线末端附近并朝外侧继续拖出时，沿原线延长（自动并成一条线）。
 * 整格贯穿模式延长到相邻格子的边界；按笔触长度模式延长到笔触终点（网格吸附，夹在相邻格内）。
 * 返回 null 表示不属于续画，交给 tryStroke 走普通划线。
 */
export function tryContinueLine(
  width: number,
  height: number,
  lines: SketchLine[],
  stroke: StrokePoint,
  opts: { step?: number; freeLength?: boolean } = {},
): StrokeResult | null {
  const dx = stroke.x1 - stroke.x0
  const dy = stroke.y1 - stroke.y0
  if (Math.hypot(dx, dy) < SKETCH_MIN_STROKE) return null
  const dir: 'h' | 'v' = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v'
  const step = opts.step ?? 10
  const pos0 = dir === 'h' ? stroke.y0 : stroke.x0
  const s0 = dir === 'h' ? stroke.x0 : stroke.y0
  const s1 = dir === 'h' ? stroke.x1 : stroke.y1
  const limit = dir === 'h' ? width : height
  const reach = Math.max(160, Math.abs(s1 - s0))
  let best: { line: SketchLine; end: 'a' | 'b' } | null = null
  let bestD = Infinity
  for (const l of lines) {
    if (l.dir !== dir || Math.abs(l.pos - pos0) > 70) continue
    const nearA = Math.abs(s0 - l.a) <= reach && s1 < l.a - 20
    const nearB = Math.abs(s0 - l.b) <= reach && s1 > l.b + 20
    if (!nearA && !nearB) continue
    const d = nearA ? Math.abs(s0 - l.a) : Math.abs(s0 - l.b)
    if (d < bestD) { bestD = d; best = { line: l, end: nearA ? 'a' : 'b' } }
  }
  if (!best) return null
  const line = best.line
  const cells = sketchCells(width, height, lines)
  const probe = best.end === 'b' ? line.b + 30 : line.a - 30
  const cell = cells.find((c) => {
    if (dir === 'h') return line.pos > c.y0 - 1 && line.pos < c.y1 + 1 && probe > c.x0 - 1 && probe < c.x1 + 1
    return line.pos > c.x0 - 1 && line.pos < c.x1 + 1 && probe > c.y0 - 1 && probe < c.y1 + 1
  })
  if (!cell) return null
  const c0 = dir === 'h' ? cell.x0 : cell.y0
  const c1 = dir === 'h' ? cell.x1 : cell.y1
  let reachEnd: number
  if (opts.freeLength) {
    reachEnd = clamp(snapCoord(s1, [c0, c1], step), c0, Math.min(c1, limit))
  } else {
    reachEnd = best.end === 'b' ? Math.min(c1, limit) : Math.max(c0, 0)
  }
  const a = best.end === 'a' ? Math.min(line.a, reachEnd) : line.a
  const b = best.end === 'b' ? Math.max(line.b, reachEnd) : line.b
  const extLen = best.end === 'a' ? line.a - a : b - line.b
  if (extLen < 30 || b - a < 60) return null
  const next: SketchLine = { ...line, a, b, ...(line.free || opts.freeLength ? { free: true } : {}) }
  const parts: [number, number] = dir === 'h'
    ? [height - line.pos, line.pos]
    : [line.pos, width - line.pos]
  return { ok: true, line: next, target: cell, parts }
}

/* ---------------------------- 布局工厂 ---------------------------- */

export function createSketchLayout(partial: Partial<SketchLayout> = {}): SketchLayout {
  return {
    width: partial.width ?? SKETCH_DEFAULT.width,
    height: partial.height ?? SKETCH_DEFAULT.height,
    depth: partial.depth ?? SKETCH_DEFAULT.depth,
    lines: partial.lines ? partial.lines.map((l) => ({ ...l })) : [],
    overrides: partial.overrides ? { ...partial.overrides } : {},
    cellOpts: partial.cellOpts ? { ...partial.cellOpts } : {},
    boardThickness: partial.boardThickness ?? 18,
    doorThickness: partial.doorThickness ?? 18,
    doorGap: partial.doorGap ?? 3,
    materialId: partial.materialId ?? 'walnut',
    doorMaterialId: partial.doorMaterialId ?? 'white',
  }
}

export function cloneSketchLayout(layout: SketchLayout): SketchLayout {
  return {
    ...createSketchLayout(layout),
    lines: layout.lines.map((l) => ({ ...l })),
    overrides: { ...(layout.overrides ?? {}) },
    cellOpts: { ...(layout.cellOpts ?? {}) },
  }
}

/**
 * 整柜拖动缩放（3D/2D 缩放手柄 / 改宽高深）：按比例缩放分区线与尺寸，
 * 并把用户手动指定的分区功能、柜门开启方式 / 玻璃门设置按归一化位置映射到新格子，尽量保留。
 */
export function scaleSketchLayout(layout: SketchLayout, width: number, height: number, depth: number): SketchLayout {
  const W = Math.max(300, Math.round(width))
  const H = Math.max(300, Math.round(height))
  const D = Math.max(150, Math.round(depth))
  const ow = Math.max(1, layout.width), oh = Math.max(1, layout.height), od = Math.max(1, layout.depth)
  const rx = W / ow, ry = H / oh
  const oldCells = sketchView(layout)
  const lines: SketchLine[] = layout.lines.map((l) => l.dir === 'h'
    ? { ...l, pos: Math.round(l.pos * ry), a: Math.round(l.a * rx), b: Math.round(l.b * rx) }
    : { ...l, pos: Math.round(l.pos * rx), a: Math.round(l.a * ry), b: Math.round(l.b * ry) })
  const base: SketchLayout = { ...cloneSketchLayout(layout), width: W, height: H, depth: D, lines, overrides: {}, cellOpts: {} }
  const keptLines = pruneLines(W, H, lines)
  const out: SketchLayout = { ...base, lines: keptLines }
  const newCells = sketchView(out)
  const findNew = (c: SketchCellRect): SketchCellRect | undefined => {
    const nx = ((c.x0 + c.x1) / 2) / ow * W
    const ny = ((c.y0 + c.y1) / 2) / oh * H
    return newCells.find((n) => nx >= n.x0 - 0.5 && nx <= n.x1 + 0.5 && ny >= n.y0 - 0.5 && ny <= n.y1 + 0.5)
  }
  const overrides: Record<string, string> = {}
  for (const oc of oldCells) {
    const ov = layout.overrides?.[oc.key]
    if (!ov || ov === 'auto') continue
    const nc = findNew(oc)
    if (nc) overrides[nc.key] = ov
  }
  const cellOpts: NonNullable<SketchLayout['cellOpts']> = {}
  for (const oc of oldCells) {
    const opt = layout.cellOpts?.[oc.key]
    if (!opt) continue
    const nc = findNew(oc)
    if (nc) cellOpts[nc.key] = { ...opt }
  }
  out.overrides = overrides
  out.cellOpts = cellOpts
  void od
  return out
}

export function exampleSketchLines(): SketchLine[] {
  return [
    { id: 'ex-1', dir: 'h', pos: 1750, a: 0, b: 1800 },
    { id: 'ex-2', dir: 'h', pos: 230, a: 0, b: 1800 },
    { id: 'ex-3', dir: 'v', pos: 900, a: 1750, b: 2400 },
    { id: 'ex-4', dir: 'v', pos: 980, a: 230, b: 1750 },
    { id: 'ex-5', dir: 'h', pos: 760, a: 0, b: 980 },
    { id: 'ex-6', dir: 'h', pos: 495, a: 0, b: 980 },
    { id: 'ex-7', dir: 'v', pos: 490, a: 230, b: 760 },
  ]
}

/** 经典衣柜示例（对应效果图里的：顶部吊柜 4 门 + 展示格 + 4 个抽屉 + 挂衣区 + 底部鞋架） */
export function exampleSketchLayout(): SketchLayout {
  return createSketchLayout({ ...SKETCH_DEFAULT, lines: exampleSketchLines(), overrides: {} })
}

/* ---------------------------- 生成真实柜体 ---------------------------- */

export interface SketchBuildStats {
  cells: number; doors: number; drawers: number; hanging: number; shelves: number; niche: number; shoe: number; panels: number; hardware: number
}

export function sketchStats(cabinet: Cabinet): SketchBuildStats | null {
  if (!cabinet.sketch) return null
  const cells = sketchView(cabinet.sketch)
  return {
    cells: cells.length,
    doors: cabinet.doors.length,
    drawers: cabinet.drawers.length,
    hanging: cells.filter((c) => c.module === 'hanging').length,
    shelves: cells.filter((c) => c.module === 'shelf' || c.module === 'open').length,
    niche: cells.filter((c) => c.module === 'niche').length,
    shoe: cells.filter((c) => c.module === 'shoe').length,
    panels: cabinet.panels.length,
    hardware: cabinet.hardware.length,
  }
}

export interface SketchBuildOptions {
  id: string
  name?: string
  position?: Vec3
}

/**
 * 把草图分区变成一台真实柜体：外框板 + 每条分区线一块隔板 +
 * 按分区功能生成门板 / 抽屉（含抽屉面板、侧板、底板分组）/ 挂衣杆+灯带 / 灯带 / 活动层板。
 * 生成结果带 cabinet.sketch，重算时由 calculateCabinet 原样保留。
 */
export function buildSketchCabinet(layout: SketchLayout, opts: SketchBuildOptions): Cabinet {
  const W = Math.max(200, Math.round(layout.width))
  const H = Math.max(200, Math.round(layout.height))
  const D = Math.max(150, Math.round(layout.depth))
  const T = layout.boardThickness ?? 18
  const DT = layout.doorThickness ?? 18
  const BT = 9
  const GAP = layout.doorGap ?? 3
  const carcass = layout.materialId ?? 'walnut'
  const doorMat = layout.doorMaterialId ?? 'white'
  const prefix = opts.id
  const cells = sketchView(layout)

  const panels: Panel[] = []
  const doors: Door[] = []
  const drawers: Drawer[] = []
  const hardware: Hardware[] = []

  const mkPanel = (id: string, kind: Panel['kind'], name: string, size: Vec3, position: Vec3, thickness: number, materialId: string, extra: Partial<Panel> = {}): Panel => ({
    id, kind, name, size, position, rotation: [0, 0, 0], thickness, materialId, visible: true, locked: false, ...extra,
  })
  const addHw = (type: Hardware['type'], name: string, size: Vec3, position: Vec3, materialId = 'champagne') => {
    hardware.push({
      id: `${prefix}-hw-${hardware.length}`, type, name, size, position, rotation: [0, 0, 0],
      materialId, visible: true, spin: 0, extended: 0,
    })
  }

  // 外框：左右侧板、顶底板、背板
  panels.push(mkPanel(`${prefix}-panel-left`, 'leftSide', '左侧板', [T, H, D], [T / 2, H / 2, D / 2], T, carcass))
  panels.push(mkPanel(`${prefix}-panel-right`, 'rightSide', '右侧板', [T, H, D], [W - T / 2, H / 2, D / 2], T, carcass))
  panels.push(mkPanel(`${prefix}-panel-top`, 'top', '顶板', [Math.max(T, W - 2 * T), T, D], [W / 2, H - T / 2, D / 2], T, carcass))
  panels.push(mkPanel(`${prefix}-panel-bottom`, 'bottom', '底板', [Math.max(T, W - 2 * T), T, D], [W / 2, T / 2, D / 2], T, carcass))
  panels.push(mkPanel(`${prefix}-panel-back`, 'back', '背板', [Math.max(T, W - 2 * T), Math.max(T, H - 2 * T), BT], [W / 2, H / 2, BT / 2], BT, carcass))

  // 每条分区线 → 一块隔板（居中于线）
  layout.lines.forEach((l, i) => {
    if (l.dir === 'v') {
      const h = Math.max(T, l.b - l.a)
      panels.push(mkPanel(`${prefix}-panel-divider-${i}`, 'divider', `竖隔板 ${i + 1}`, [T, h, Math.max(T, D - BT)],
        [clamp(l.pos, T / 2, W - T / 2), (l.a + l.b) / 2, (BT + D) / 2], T, carcass))
    } else {
      const w = Math.max(T, l.b - l.a)
      panels.push(mkPanel(`${prefix}-panel-shelf-part-${i}`, 'fixedShelf', `横隔板 ${i + 1}`, [w, T, Math.max(T, D - BT)],
        [(l.a + l.b) / 2, clamp(l.pos, T / 2, H - T / 2), (BT + D) / 2], T, carcass))
    }
  })

  let doorIdx = 0
  let drawerIdx = 0

  for (const c of cells) {
    // 内净空：从格子边界各缩进半块隔板（T/2），位于隔板之间
    const ix0 = c.x0 + T / 2
    const ix1 = c.x1 - T / 2
    const iy0 = c.y0 + T / 2
    const iy1 = c.y1 - T / 2
    const innerW = Math.max(40, ix1 - ix0)
    const innerH = Math.max(40, iy1 - iy0)
    const cx = (ix0 + ix1) / 2
    const cy = (iy0 + iy1) / 2
    const faceZ = D + DT / 2 + GAP

    if (c.module === 'door' || c.module === 'doubleDoor') {
      const opt = layout.cellOpts?.[c.key]
      const dir = opt?.openDir
      // 上翻 / 下翻 / 推拉统一按单扇整门生成
      const flip = dir === 'up' || dir === 'down' || dir === 'slide'
      const leaves = c.module === 'doubleDoor' && !flip ? 2 : 1
      const eachW = Math.max(40, (innerW - GAP * (leaves + 1)) / leaves)
      const doorH = Math.max(40, innerH - GAP * 2)
      for (let i = 0; i < leaves; i++) {
        const x = ix0 + GAP + eachW / 2 + i * (eachW + GAP)
        let type: Door['type'] = leaves === 2 ? 'double' : 'leftHinge'
        if (dir === 'up') type = 'liftUp'
        else if (dir === 'down') type = 'flipDown'
        else if (dir === 'slide') type = 'sliding'
        else if (dir === 'left') type = leaves === 2 ? 'double' : 'leftHinge'
        else if (dir === 'right') type = leaves === 2 ? 'double' : 'rightHinge'
        const openAngle = dir === 'up' ? 85 : dir === 'down' ? -85 : dir === 'slide' ? 0 : (type === 'rightHinge' ? 95 : -95)
        doors.push({
          id: `${prefix}-door-${doorIdx}`,
          type,
          name: `门板 ${doorIdx + 1}`,
          size: [eachW, doorH, DT],
          position: [x, cy, faceZ],
          rotation: [0, 0, 0],
          thickness: DT,
          gap: GAP,
          materialId: doorMat,
          visible: true,
          isOpen: false,
          openAngle,
          hingeSide: leaves === 2 ? (i === 0 ? 'left' : 'right') : (dir === 'right' || type === 'rightHinge' ? 'right' : 'left'),
          cover: 'full',
          hingeCount: dir === 'slide' ? 0 : Math.max(2, Math.ceil(doorH / 700)),
          ...(dir ? { openDir: dir } : {}),
          ...(opt?.glass ? { glass: true } : {}),
        })
        doorIdx += 1
      }
      continue
    }

    if (c.module === 'drawer') {
      const frontW = Math.max(40, innerW - GAP * 2)
      const frontH = Math.max(40, innerH - GAP * 2)
      const depth = Math.max(120, D - BT - T - 10)
      const dId = `${prefix}-drawer-${drawerIdx}`
      const nameIdx = drawerIdx + 1
      drawers.push({
        id: dId,
        type: 'standard',
        name: `抽屉 ${nameIdx}`,
        size: [frontW, frontH, depth],
        position: [cx, cy, (BT + D) / 2],
        materialId: doorMat,
        visible: true,
        extension: 0,
        softClose: true,
        frontThickness: DT,
      })
      panels.push(mkPanel(`${dId}-front`, 'drawerFront', `抽屉面板 ${nameIdx}`, [frontW, frontH, DT], [cx, cy, faceZ], DT, doorMat, { groupId: dId }))
      panels.push(mkPanel(`${dId}-left`, 'drawerSide', `抽屉侧板 ${nameIdx} 左`, [T, frontH, depth], [ix0 + GAP + T / 2, cy, (BT + D) / 2], T, carcass, { groupId: dId }))
      panels.push(mkPanel(`${dId}-right`, 'drawerSide', `抽屉侧板 ${nameIdx} 右`, [T, frontH, depth], [ix1 - GAP - T / 2, cy, (BT + D) / 2], T, carcass, { groupId: dId }))
      panels.push(mkPanel(`${dId}-bottom`, 'drawerBottom', `抽屉底板 ${nameIdx}`, [Math.max(20, frontW - 2 * T), T, depth], [cx, iy0 + GAP + T / 2, (BT + D) / 2], T, carcass, { groupId: dId }))
      drawerIdx += 1
      continue
    }

    if (c.module === 'pullOut') {
      // 抽拉置物架：多层网篮结构（滑轨拉出）
      const layers = Math.max(1, Math.min(4, Math.floor(innerH / 260)))
      const shelfH = Math.min(80, Math.max(24, (innerH - 40) / layers - 30))
      for (let i = 0; i < layers; i++) {
        const y = iy0 + 30 + shelfH / 2 + (i * (innerH - 40 - shelfH)) / Math.max(1, layers - 1 || 1)
        addHw('pullOutShelf', `抽拉置物架 ${i + 1}`, [Math.max(80, innerW - 40), shelfH, Math.max(100, D - BT - 30)], [cx, Number.isFinite(y) ? y : cy, (BT + D) / 2])
      }
      continue
    }

    if (c.module === 'hanging') {
      addHw('hangerRod', '挂衣杆', [Math.max(80, innerW - 80), 25, 25], [cx, iy1 - 80, D * 0.55])
      addHw('ledStrip', '灯带', [Math.max(60, innerW - 140), 16, 22], [cx, iy1 - 28, D - BT - 60])
      continue
    }

    if (c.module === 'niche') {
      addHw('ledStrip', '灯带', [Math.max(60, innerW - 120), 16, 22], [cx, iy1 - 28, D - BT - 60])
      // 展示格：底部加一块薄搁板放物品（比底面略高，保证有台面）
      continue
    }

    if (c.module === 'shelf' || c.module === 'open') {
      const n = clamp(Math.round(innerH / 330) - 1, 0, 5)
      for (let i = 0; i < n; i++) {
        const y = iy0 + (innerH * (i + 1)) / (n + 1)
        panels.push(mkPanel(`${prefix}-panel-shelf-${c.index}-${i}`, 'adjustableShelf', `活动层板 ${c.index + 1}-${i + 1}`,
          [Math.max(40, innerW), T, Math.max(40, D - BT - 20)], [cx, y, (BT + D) / 2], T, carcass))
      }
      if (c.module === 'open') addHw('ledStrip', '灯带', [Math.max(60, innerW - 140), 16, 22], [cx, iy1 - 28, D - BT - 60])
      continue
    }

    if (c.module === 'shoe') {
      if (innerH >= 380) {
        panels.push(mkPanel(`${prefix}-panel-shelf-${c.index}-0`, 'adjustableShelf', `鞋架层板 ${c.index + 1}`,
          [Math.max(40, innerW), T, Math.max(40, D - BT - 20)], [cx, iy0 + innerH / 2, (BT + D) / 2], T, carcass))
      }
      addHw('ledStrip', '灯带', [Math.max(60, innerW - 140), 16, 22], [cx, iy1 - 24, D - BT - 60])
      continue
    }
  }

  const cabinet: Cabinet = {
    id: opts.id,
    name: opts.name ?? `自由画柜 ${W}×${H}`,
    category: 'wardrobe',
    shape: 'oneLine',
    width: W,
    height: H,
    depth: D,
    outline: shapeOutline('oneLine', W, D),
    shapeParams: {},
    position: opts.position ?? [0, 0, 0],
    rotationY: 0,
    boardThickness: T,
    backThickness: BT,
    doorThickness: DT,
    doorGap: GAP,
    toeKickHeight: 0,
    shelfCount: 0,
    dividerCount: 0,
    drawerCount: 0,
    ruleId: 'custom',
    materialId: carcass,
    panels,
    doors,
    drawers,
    hardware,
    annotations: [],
    removedIds: [],
    visible: true,
    locked: false,
    sketch: cloneSketchLayout(layout),
  }
  return cabinet
}
