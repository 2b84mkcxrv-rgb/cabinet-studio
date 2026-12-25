import type { BoardSpec, ProductionSettings } from '../types'
import type { ProductionReport } from './production'

export interface NestItem {
  id: string
  label?: string
  /** 板件矩形尺寸（下料尺寸）：width 沿大板长度方向，height 沿大板宽度方向 */
  width: number
  height: number
  /** 是否允许旋转 90°（false 表示纹理/封边方向锁定） */
  canRotate?: boolean
  grain?: 'length' | 'width' | 'none'
  ref?: string
}

export interface NestOptions {
  sheetLength: number
  sheetWidth: number
  /** 锯缝宽度 */
  kerf: number
  /** 板件间距 */
  spacing: number
  /** 大板四边修边量 */
  trim: number
  allowRotate: boolean
  respectGrain: boolean
  /** 最多使用大板张数，默认 200 */
  maxSheets?: number
}

export interface NestPlacement {
  itemId: string
  label?: string
  ref?: string
  /** 板件左下角在大板坐标系中的位置（mm，原点为大板左下角） */
  x: number
  y: number
  width: number
  height: number
  rotated: boolean
  sheetIndex: number
  grainAxis: 'length' | 'width' | 'none'
}

export interface NestSheet {
  index: number
  sheetLength: number
  sheetWidth: number
  placements: NestPlacement[]
  usedArea: number
  wasteArea: number
  /** 该张利用率（板件面积 / 整张大板面积） */
  utilization: number
  /** 剩余可再利用料块（大于 120×120 的空闲矩形，仅取前 6 块最大的） */
  offcuts: Array<{ x: number; y: number; width: number; height: number }>
}

export interface NestResult {
  sheets: NestSheet[]
  unplaced: NestItem[]
  sheetCount: number
  utilization: number
  itemArea: number
  sheetArea: number
  kerf: number
  spacing: number
  trim: number
}

interface Rect { x: number; y: number; w: number; h: number }

const EPS = 1e-6

/** 去重：被其他空闲矩形完全包含的空闲矩形移除 */
function pruneFree(free: Rect[]): Rect[] {
  const out: Rect[] = []
  for (let i = 0; i < free.length; i++) {
    const a = free[i]
    let contained = false
    for (let j = 0; j < free.length; j++) {
      if (i === j) continue
      const b = free[j]
      if (a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.w <= b.x + b.w + EPS && a.y + a.h <= b.y + b.h + EPS) {
        const same = Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS && Math.abs(a.w - b.w) < EPS && Math.abs(a.h - b.h) < EPS
        if (!same || j < i) { contained = true; break }
      }
    }
    if (!contained) out.push(a)
  }
  return out
}

/** MaxRects：把放置矩形从空闲矩形集合中切分 */
function splitFree(free: Rect[], placed: Rect): Rect[] {
  const next: Rect[] = []
  for (const f of free) {
    if (placed.x >= f.x + f.w - EPS || placed.x + placed.w <= f.x + EPS || placed.y >= f.y + f.h - EPS || placed.y + placed.h <= f.y + EPS) {
      next.push(f)
      continue
    }
    // 上（y 方向）剩余
    if (placed.y > f.y + EPS) next.push({ x: f.x, y: f.y, w: f.w, h: placed.y - f.y })
    if (placed.y + placed.h < f.y + f.h - EPS) next.push({ x: f.x, y: placed.y + placed.h, w: f.w, h: f.y + f.h - (placed.y + placed.h) })
    if (placed.x > f.x + EPS) next.push({ x: f.x, y: f.y, w: placed.x - f.x, h: f.h })
    if (placed.x + placed.w < f.x + f.w - EPS) next.push({ x: placed.x + placed.w, y: f.y, w: f.x + f.w - (placed.x + placed.w), h: f.h })
  }
  return pruneFree(next)
}

interface SheetState {
  free: Rect[]
  placements: NestPlacement[]
}

/**
 * 真实二维矩形排版：MaxRects（Best Short Side Fit）+ 多张大板顺序装填。
 * - 锯缝与板件间距合并为板件间的净间隔 gap = kerf + spacing（每块板件右侧/上侧留 gap）；
 * - 允许旋转时尝试 90°；纹理方向锁定时禁止旋转；
 * - 多张大板自动开新板；放不下的进入 unplaced。
 */
export function nestParts(items: NestItem[], options: NestOptions): NestResult {
  const { sheetLength, sheetWidth, kerf, spacing, trim } = options
  const gap = Math.max(0, kerf + spacing)
  const usableW = Math.max(0, sheetLength - 2 * trim)
  const usableH = Math.max(0, sheetWidth - 2 * trim)
  const maxSheets = options.maxSheets ?? 200
  const sheets: SheetState[] = []
  const unplaced: NestItem[] = []

  const newSheet = (): SheetState => {
    const s: SheetState = { free: [{ x: trim, y: trim, w: usableW, h: usableH }], placements: [] }
    sheets.push(s)
    return s
  }

  const sorted = [...items].sort((a, b) => {
    const areaDiff = b.width * b.height - a.width * a.height
    if (Math.abs(areaDiff) > 1) return areaDiff
    return Math.max(b.width, b.height) - Math.max(a.width, a.height)
  })

  for (const item of sorted) {
    if (item.width <= 0 || item.height <= 0) { unplaced.push(item); continue }
    const grainLocked = options.respectGrain && item.grain !== undefined && item.grain !== 'none'
    const canRotate = options.allowRotate && item.canRotate !== false && !grainLocked
    const orientations: Array<{ w: number; h: number; rotated: boolean }> = [{ w: item.width, h: item.height, rotated: false }]
    if (canRotate && Math.abs(item.width - item.height) > EPS) orientations.push({ w: item.height, h: item.width, rotated: true })

    // 允许旋转时先尝试较长边沿大板长度方向，通常利用率更好
    if (canRotate) orientations.sort((a, b) => (Math.max(b.w, b.h) - Math.min(b.w, b.h)) - (Math.max(a.w, a.h) - Math.min(a.w, a.h)))

    interface Choice { sheet: SheetState; sheetIdx: number; rect: Rect; orient: { w: number; h: number; rotated: boolean }; score: [number, number] }
    const state: { best: Choice | null } = { best: null }

    const consider = (choice: Choice) => {
      const b = state.best
      if (!b) { state.best = choice; return }
      const s = choice.score
      const t = b.score
      const better = s[0] < t[0] - EPS ||
        (Math.abs(s[0] - t[0]) <= EPS && s[1] < t[1] - EPS) ||
        (Math.abs(s[0] - t[0]) <= EPS && Math.abs(s[1] - t[1]) <= EPS && (choice.rect.x < b.rect.x - EPS ||
          (Math.abs(choice.rect.x - b.rect.x) <= EPS && choice.rect.y < b.rect.y - EPS))) ||
        (Math.abs(s[0] - t[0]) <= EPS && Math.abs(s[1] - t[1]) <= EPS && Math.abs(choice.rect.x - b.rect.x) <= EPS && Math.abs(choice.rect.y - b.rect.y) <= EPS && choice.sheetIdx < b.sheetIdx)
      if (better) state.best = choice
    }

    const trySheets = () => {
      for (let si = 0; si < sheets.length; si++) {
        const s = sheets[si]
        for (const orient of orientations) {
          const needW = orient.w + gap
          const needH = orient.h + gap
          for (const f of s.free) {
            if (needW > f.w + EPS || needH > f.h + EPS) continue
            const shortSide = Math.min(f.w - needW, f.h - needH)
            const longSide = Math.max(f.w - needW, f.h - needH)
            consider({ sheet: s, sheetIdx: si, rect: f, orient, score: [shortSide, longSide] })
          }
        }
      }
    }

    trySheets()
    if (!state.best && sheets.length < maxSheets) {
      newSheet()
      trySheets()
    }
    const chosen = state.best
    if (!chosen) { unplaced.push(item); continue }
    const placedRect: Rect = { x: chosen.rect.x, y: chosen.rect.y, w: chosen.orient.w + gap, h: chosen.orient.h + gap }
    chosen.sheet.free = splitFree(chosen.sheet.free, placedRect)
    chosen.sheet.placements.push({
      itemId: item.id,
      label: item.label,
      ref: item.ref,
      x: round(chosen.rect.x),
      y: round(chosen.rect.y),
      width: round(chosen.orient.w),
      height: round(chosen.orient.h),
      rotated: chosen.orient.rotated,
      sheetIndex: chosen.sheetIdx,
      grainAxis: item.grain ?? 'none',
    })
  }

  const fullArea = sheetLength * sheetWidth
  const resultSheets: NestSheet[] = sheets.map((s, index) => {
    const usedArea = s.placements.reduce((sum, p) => sum + p.width * p.height, 0)
    const offcuts = s.free
      .filter((r) => r.w >= 120 && r.h >= 120)
      .sort((a, b) => b.w * b.h - a.w * a.h)
      .slice(0, 6)
      .map((r) => ({ x: round(r.x), y: round(r.y), width: round(r.w), height: round(r.h) }))
    return {
      index,
      sheetLength,
      sheetWidth,
      placements: s.placements,
      usedArea: round(usedArea),
      wasteArea: round(fullArea - usedArea),
      utilization: fullArea > 0 ? usedArea / fullArea : 0,
      offcuts,
    }
  })
  const itemArea = items.reduce((s, it) => s + (it.width > 0 && it.height > 0 ? it.width * it.height : 0), 0)
  const sheetArea = resultSheets.length * fullArea
  return {
    sheets: resultSheets,
    unplaced,
    sheetCount: resultSheets.length,
    utilization: sheetArea > 0 ? itemArea / sheetArea : 0,
    itemArea: round(itemArea),
    sheetArea: round(sheetArea),
    kerf,
    spacing,
    trim,
  }
}

function round(v: number): number {
  return Math.round(v * 100) / 100
}

export interface NestGroupResult {
  boardId: string
  boardName: string
  boardMaterial: string
  boardColor: string
  thickness: number
  pricePerSheet: number
  result: NestResult
  sheetCount: number
  cost: number
}

export interface NestProjectResult {
  groups: NestGroupResult[]
  totals: {
    sheetCount: number
    sheetArea: number
    itemArea: number
    utilization: number
    cost: number
    unplaced: number
  }
}

/** 单块板件排版方案：放得下就直接排；超出大板可用范围时按等分拆成拼接板 */
function planPieces(w: number, h: number, usableL: number, usableW: number, allowRotate: boolean): Array<{ w: number; h: number; rotated: boolean }> {
  if (w <= usableL + EPS && h <= usableW + EPS) return [{ w, h, rotated: false }]
  const plan = (a: number, b: number): Array<{ w: number; h: number }> => {
    const nx = Math.max(1, Math.ceil(a / usableL - 1e-9))
    const ny = Math.max(1, Math.ceil(b / usableW - 1e-9))
    const pw = a / nx
    const ph = b / ny
    const out: Array<{ w: number; h: number }> = []
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) out.push({ w: pw, h: ph })
    return out
  }
  const a = plan(w, h)
  const options: Array<{ pieces: Array<{ w: number; h: number }>; rotated: boolean }> = [{ pieces: a, rotated: false }]
  if (allowRotate && Math.abs(w - h) > EPS) options.push({ pieces: plan(h, w), rotated: true })
  options.sort((x, y) => x.pieces.length - y.pieces.length || Math.max(...x.pieces.map((p) => p.w * p.h)) - Math.max(...y.pieces.map((p) => p.w * p.h)))
  return options[0].pieces.map((p) => ({ ...p, rotated: options[0].rotated }))
}

export interface NestProjectOptions {
  /** 限定板材规格（只排该板材的板件）；不传则按板材分组全部排 */
  boardId?: string
  /** 覆盖大板尺寸/锯缝等（默认取生产配置） */
  sheet?: Partial<ProductionSettings['sheet']>
}

/**
 * 按板材规格分组排版：输入生产清单（成品/开料尺寸），用板件的「开料尺寸」下料，
 * 纹理方向锁定由板材 grainDir 与排版配置共同决定。
 * 超出大板可用范围的超大板件（如整张背板）会自动拆分为等分拼接板，并在标签中注明「拼接 i/n」。
 */
export function nestProduction(report: ProductionReport, production: ProductionSettings, options: NestProjectOptions = {}): NestProjectResult {
  const sheetCfg = { ...production.sheet, ...(options.sheet ?? {}) }
  const trim = sheetCfg.trim
  const byBoard = new Map<string, { board: BoardSpec; parts: ProductionReport['parts'] }>()
  for (const p of report.parts) {
    if (options.boardId && p.boardId !== options.boardId) continue
    const board = production.boards.find((b) => b.id === p.boardId) ?? production.boards[0]
    if (!board) continue
    const g = byBoard.get(board.id) ?? { board, parts: [] }
    g.parts.push(p)
    byBoard.set(board.id, g)
  }
  const groups: NestGroupResult[] = []
  for (const { board, parts } of byBoard.values()) {
    const grainLocked = sheetCfg.respectGrain && board.grainDir !== 'none'
    const usableL = Math.max(1, board.length - 2 * trim)
    const usableW = Math.max(1, board.width - 2 * trim)
    const items: NestItem[] = []
    for (const p of parts) {
      const pieces = planPieces(p.cut.length, p.cut.width, usableL, usableW, !grainLocked && sheetCfg.allowRotate)
      if (pieces.length === 1) {
        const p0 = pieces[0]
        items.push({
          id: p.id, label: `${p.cabinetName} · ${p.name}`, ref: p.id,
          width: p0.w, height: p0.h, grain: board.grainDir, canRotate: !grainLocked,
        })
      } else {
        pieces.forEach((pc, i) => {
          items.push({
            id: `${p.id}#${i + 1}`, label: `${p.cabinetName} · ${p.name}（拼接 ${i + 1}/${pieces.length}）`, ref: p.id,
            width: pc.w, height: pc.h, grain: board.grainDir, canRotate: !grainLocked,
          })
        })
      }
    }
    const sheetLength = board.length
    const sheetWidth = board.width
    const result = nestParts(items, {
      sheetLength,
      sheetWidth,
      kerf: sheetCfg.kerf,
      spacing: sheetCfg.spacing,
      trim: sheetCfg.trim,
      allowRotate: sheetCfg.allowRotate,
      respectGrain: sheetCfg.respectGrain,
    })
    const price = board.pricePerSheet ?? 0
    groups.push({
      boardId: board.id,
      boardName: board.name,
      boardMaterial: board.material,
      boardColor: board.color,
      thickness: board.thickness,
      pricePerSheet: price,
      result,
      sheetCount: result.sheetCount,
      cost: round(result.sheetCount * price),
    })
  }
  const sheetCount = groups.reduce((s, g) => s + g.result.sheetCount, 0)
  const sheetArea = groups.reduce((s, g) => s + g.result.sheetArea, 0)
  const itemArea = groups.reduce((s, g) => s + g.result.itemArea, 0)
  return {
    groups,
    totals: {
      sheetCount,
      sheetArea,
      itemArea,
      utilization: sheetArea > 0 ? itemArea / sheetArea : 0,
      cost: round(groups.reduce((s, g) => s + g.cost, 0)),
      unplaced: groups.reduce((s, g) => s + g.result.unplaced.length, 0),
    },
  }
}
