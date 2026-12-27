import type { Cabinet, Panel, Project, Vec3 } from '../types'

export type CutPlane = 'front' | 'top' | 'side'

/**
 * 切割线（全部使用柜体局部毫米坐标）：
 * - plane='front'：正视平面 x-y；horizontal 表示水平线（y=coord，沿 x 跨越 span），vertical 表示竖直线（x=coord，沿 y 跨越 span）
 * - plane='side'：侧视平面 z-y；horizontal 表示水平线（y=coord，沿 z），vertical 表示竖直线（z=coord，沿 y）
 * - plane='top'：俯视平面 x-z；horizontal 表示 z=coord（沿 x），vertical 表示 x=coord（沿 z）
 */
export interface CutSpec {
  plane: CutPlane
  orientation: 'horizontal' | 'vertical'
  coord: number
  span?: [number, number]
  /** 自动吸附步长（mm），0/未传表示不吸附 */
  snap?: number
}

export interface CutOptions {
  /** 只切割指定板件（选中部件时）；不传则切割与切割线相交的全部板件 */
  onlyPanelId?: string
  /** 只切割指定种类的板件（例如左侧视图只切左侧板 leftSide、右侧视图只切 rightSide） */
  kindFilter?: Panel['kind'][]
  /** 切割后每一块的最小尺寸（mm） */
  minPiece?: number
  /** 新板件 id 生成器 */
  makeId?: () => string
}

export interface CutResult {
  cabinet: Cabinet
  /** 被一分为二的板件数量 */
  pieces: number
  /** 新生成的板件 */
  created: Panel[]
}

/** 可被切割的板件种类：抽屉内部板件、门板不参与（避免破坏抽屉/门板结构） */
const CUTTABLE_KINDS = new Set<Panel['kind']>([
  'leftSide', 'rightSide', 'top', 'bottom', 'back', 'fixedShelf', 'adjustableShelf', 'divider', 'toeKick', 'filler', 'edgePanel',
  'arcPanel', 'cornerBrace',
])

const AXIS: Record<CutPlane, { u: 0 | 2; v: 1 | 2 }> = {
  front: { u: 0, v: 1 },
  top: { u: 0, v: 2 },
  side: { u: 2, v: 1 },
}

let fallbackSeq = 0
function defaultId(): string {
  fallbackSeq += 1
  return `cut-${Date.now().toString(36)}-${fallbackSeq}`
}

function snapValue(value: number, step?: number): number {
  if (!step || step <= 0) return value
  return Math.round(value / step) * step
}

/** 只支持未旋转的板件（旋转过的板件其局部轴与切割线方向不一致，直线无法直接表达） */
function isAxisAligned(panel: Panel): boolean {
  const [rx, ry, rz] = panel.rotation
  return Math.abs(rx) < 1e-3 && Math.abs(ry) < 1e-3 && Math.abs(rz) < 1e-3
}

/**
 * 用一条自动水平/垂直的直线切割柜体板件：切割坐标落在范围内的板件会被一分为二（贯穿整块板，不受拖动长度限制），生成两块手动板件并保留原材质。
 * 自由拼装区的散放板件例外：只切拖动线段穿过的板件（沿切割方向与线段重叠），避免误切旁边不相交的板件。
 * 自动生成的板件原 id 会记入 removedIds，后续改柜体尺寸重算不会复活。
 */
export function cutCabinetPanels(cabinet: Cabinet, spec: CutSpec, options: CutOptions = {}): CutResult {
  const makeId = options.makeId ?? defaultId
  const minPiece = Math.max(4, options.minPiece ?? 30)
  const coord = snapValue(spec.coord, spec.snap)
  const { u: uAxis, v: vAxis } = AXIS[spec.plane]
  // horizontal：沿 u 方向划线，切割位置在 v 轴上；vertical：沿 v 方向划线，切割位置在 u 轴上
  const cutAxis = spec.orientation === 'horizontal' ? vAxis : uAxis
  const alongAxis = spec.orientation === 'horizontal' ? uAxis : vAxis
  const span = spec.span ? [Math.min(spec.span[0], spec.span[1]), Math.max(spec.span[0], spec.span[1])] as [number, number] : undefined

  const nextPanels: Panel[] = []
  const created: Panel[] = []
  const removedGenerated: string[] = []
  let pieces = 0

  for (const panel of cabinet.panels) {
    const isTarget = options.onlyPanelId ? panel.id === options.onlyPanelId : true
    const kindOk = !options.kindFilter || options.kindFilter.includes(panel.kind)
    if (!isTarget || !kindOk || panel.locked || panel.groupId || panel.shapePoints?.length || !CUTTABLE_KINDS.has(panel.kind) || !isAxisAligned(panel)) {
      nextPanels.push(panel)
      continue
    }
    const min = panel.position[cutAxis] - panel.size[cutAxis] / 2
    const max = panel.position[cutAxis] + panel.size[cutAxis] / 2
    // 切割线必须从板件内部穿过，且切完两块都不能小于最小尺寸
    if (coord - min < minPiece || max - coord < minPiece) {
      nextPanels.push(panel)
      continue
    }
    // 划线切割：
    // - 普通柜体 / 画柜 / 手绘成品：按柜体整切，只要切割坐标落在板件范围内、且切开后每段 ≥ minPiece，就一分为二
    //   （不受拖动线段长度限制，避免用户只划一小段时侧板 / 背板 / 层板切不开）
    // - 自由拼装区：散放的板件只切拖动线段真正穿过的那些板件（线段沿切割方向需与板件范围重叠），
    //   画在一块板上不会误切旁边不相交的另一块
    if (cabinet.freeform && span) {
      const alongMin = panel.position[alongAxis] - panel.size[alongAxis] / 2
      const alongMax = panel.position[alongAxis] + panel.size[alongAxis] / 2
      if (Math.min(alongMax, span[1]) - Math.max(alongMin, span[0]) <= 1) {
        nextPanels.push(panel)
        continue
      }
    }

    const lowerLen = coord - min
    const upperLen = max - coord
    const lowerSize = [...panel.size] as Vec3
    const upperSize = [...panel.size] as Vec3
    lowerSize[cutAxis] = lowerLen
    upperSize[cutAxis] = upperLen
    const lowerPos = [...panel.position] as Vec3
    const upperPos = [...panel.position] as Vec3
    lowerPos[cutAxis] = min + lowerLen / 2
    upperPos[cutAxis] = coord + upperLen / 2

    const base = { ...panel, customized: true, trace: undefined }
    const first: Panel = { ...base, id: makeId(), name: `${panel.name}·切1`, size: lowerSize, position: lowerPos }
    const second: Panel = { ...base, id: makeId(), name: `${panel.name}·切2`, size: upperSize, position: upperPos }
    nextPanels.push(first, second)
    created.push(first, second)
    pieces += 1
    if (panel.id.startsWith(`${cabinet.id}-`)) removedGenerated.push(panel.id)
  }

  if (pieces === 0) return { cabinet, pieces: 0, created: [] }

  return {
    cabinet: {
      ...cabinet,
      panels: nextPanels,
      removedIds: Array.from(new Set([...(cabinet.removedIds ?? []), ...removedGenerated])),
    },
    pieces,
    created,
  }
}

export interface CutJob {
  cabinetId: string
  /** 该柜体局部坐标下的切割线 */
  spec: CutSpec
  /** 仅切该种类的板件（左侧视图切左侧板 / 右侧视图切右侧板） */
  onlyKind?: Panel['kind']
}

export interface ApplyCutResult {
  cabinets: Cabinet[]
  /** 被一分为二的原板件数量 */
  pieces: number
  /** 发生变化的柜体 id */
  changed: string[]
}

/**
 * 一次操作里对多个柜体（含自由拼装区）分别执行切割。返回新的 cabinets 数组与总切割数量。
 * 没有任何板件被切中时原样返回原数组。
 */
export function applyCutJobs(cabinets: Cabinet[], jobs: CutJob[], options: CutOptions = {}): ApplyCutResult {
  if (!jobs.length) return { cabinets, pieces: 0, changed: [] }
  const byId = new Map(jobs.map((j) => [j.cabinetId, j]))
  const changed: string[] = []
  let pieces = 0
  const next = cabinets.map((cab) => {
    const job = byId.get(cab.id)
    if (!job) return cab
    const opts: CutOptions = job.onlyKind ? { ...options, kindFilter: [...(options.kindFilter ?? []), job.onlyKind] } : options
    const res = cutCabinetPanels(cab, job.spec, opts)
    if (res.pieces === 0) return cab
    pieces += res.pieces
    changed.push(cab.id)
    return res.cabinet
  })
  return pieces > 0 ? { cabinets: next, pieces, changed } : { cabinets, pieces: 0, changed: [] }
}

/** 只统计会切中多少块板件（用于拖动时的切割预览，不实际修改数据） */
export function countCutPieces(cabinets: Cabinet[], jobs: CutJob[], onlyPanelId?: string): number {
  if (!jobs.length) return 0
  const byId = new Map(jobs.map((j) => [j.cabinetId, j]))
  let pieces = 0
  for (const cab of cabinets) {
    const job = byId.get(cab.id)
    if (!job) continue
    const opts: CutOptions = { onlyPanelId, makeId: () => '', ...(job.onlyKind ? { kindFilter: [job.onlyKind] } : {}) }
    pieces += cutCabinetPanels(cab, job.spec, opts).pieces
  }
  return pieces
}

/**
 * 把「世界坐标」的切割线换算为每个柜体局部坐标的切割任务（3D 视图用）。
 * 世界坐标系：x 向右、y 向上（地面为 0）、z 向前，单位 mm。自由拼装区 position=0，局部坐标即世界坐标。
 * 水平旋转过的柜体暂不参与（其局部轴与切割方向不一致）。
 */
export function buildWorldCutJobs(cabinets: Cabinet[], spec: CutSpec): CutJob[] {
  const step = spec.snap ?? 0
  const coord = step > 0 ? Math.round(spec.coord / step) * step : spec.coord
  const { u, v } = AXIS[spec.plane]
  const cutAxis = spec.orientation === 'horizontal' ? v : u
  const alongAxis = spec.orientation === 'horizontal' ? u : v
  const jobs: CutJob[] = []
  for (const cab of cabinets) {
    if (!cab.visible || Math.abs(cab.rotationY) > 1e-3) continue
    jobs.push({
      cabinetId: cab.id,
      spec: {
        plane: spec.plane,
        orientation: spec.orientation,
        coord: coord - cab.position[cutAxis],
        span: spec.span
          ? [spec.span[0] - cab.position[alongAxis], spec.span[1] - cab.position[alongAxis]]
          : undefined,
      },
    })
  }
  return jobs
}

/**
 * 沿一条世界坐标直线一次切割工程里所有柜体与自由拼装区（正视图 / 3D 用）。
 * 未选板件时切线穿过的板件全部一分为二；onlyPanelId 存在时只切该板件。
 */
export function cutProjectAtWorld(project: Project, spec: CutSpec, options: CutOptions = {}): ApplyCutResult {
  return applyCutJobs(project.cabinets, buildWorldCutJobs(project.cabinets, spec), options)
}
