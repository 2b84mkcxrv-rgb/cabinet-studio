import type { Cabinet, Panel, Vec3 } from '../types'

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

function isAxisAligned(panel: Panel): boolean {
  const [rx, ry, rz] = panel.rotation
  return Math.abs(rx) < 1e-3 && Math.abs(Math.abs(ry) - Math.round(Math.abs(ry) / (Math.PI / 2)) * (Math.PI / 2)) < 1e-3 && Math.abs(rz) < 1e-3
}

/**
 * 用一条自动水平/垂直的直线切割柜体板件：与直线相交的板件会被一分为二，生成两块手动板件并保留原材质。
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
    if (!isTarget || panel.locked || panel.groupId || panel.shapePoints?.length || !CUTTABLE_KINDS.has(panel.kind) || !isAxisAligned(panel)) {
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
    if (!options.onlyPanelId && span) {
      const aMin = panel.position[alongAxis] - panel.size[alongAxis] / 2
      const aMax = panel.position[alongAxis] + panel.size[alongAxis] / 2
      const overlap = Math.min(aMax, span[1]) - Math.max(aMin, span[0])
      if (overlap <= 1) {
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
