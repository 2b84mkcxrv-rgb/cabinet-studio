import type {
  BoardSpec, Cabinet, Door, DoorCover, EdgeBandSpec, EdgeName, MachiningFeature, Panel, PanelKind, ProductionSettings, Vec2,
} from '../types'
import { EDGE_NAMES, normalizeProductionSettings } from '../data/production'
import { doorFaceDims, panelFaceDims, polygonArea2, polygonPerimeter2, type FaceAxis } from './parts'
import { applyFeatureOverrides, generateCabinetFeatures } from './features'

export interface EdgeProduction {
  edge: EdgeName
  banded: boolean
  bandId: string | null
  bandName: string
  bandThickness: number
  /** 该边长度（成品尺寸，mm） */
  length: number
}

export interface ProductionPart {
  /** 部件 id：板件 id 或门板 id */
  id: string
  origin: 'panel' | 'door'
  cabinetId: string
  cabinetName: string
  name: string
  kind: PanelKind | 'door'
  materialId: string
  boardId: string
  boardName: string
  boardMaterial: string
  boardColor: string
  shape: 'rect' | 'polygon'
  /** 异形板件：正面左下角为原点的完整轮廓坐标（mm） */
  polygon?: Vec2[]
  pointCount?: number
  axis: FaceAxis
  /** 成品尺寸（设计尺寸 / 封边修边后最终尺寸） */
  finished: { length: number; width: number; thickness: number }
  /** 开料尺寸（扣除封边厚度补偿并加开料余量后，下锯尺寸） */
  cut: { length: number; width: number }
  /** 封边后尺寸（开料尺寸 + 四边封边厚度，尚未修边） */
  afterEdge: { length: number; width: number }
  allowance: { cut: number; edgeX: number; edgeY: number }
  edges: EdgeProduction[]
  /** 封边总长（已封边四边长度之和，mm） */
  bandedLength: number
  /** 成品面积 mm² */
  area: number
  grain: BoardSpec['grainDir']
  features: MachiningFeature[]
  warnings: string[]
  /** 异形/特殊结构需人工确认加工（高级编辑提示） */
  needsManual?: boolean
}

export interface ProductionReport {
  parts: ProductionPart[]
  edgeSummary: Array<{ bandId: string; name: string; thickness: number; length: number; count: number }>
  featureSummary: Array<{ type: string; count: number }>
  totals: { parts: number; panels: number; doors: number; areaMm2: number; bandedLength: number; features: number }
  warnings: string[]
  perCabinet: Record<string, { parts: ProductionPart[]; warnings: string[] }>
}

export const DEFAULT_EDGE_RULES: Record<string, EdgeName[]> = {
  leftSide: ['right'],
  rightSide: ['right'],
  divider: ['right'],
  top: ['back'],
  bottom: ['back'],
  fixedShelf: ['back', 'left', 'right'],
  adjustableShelf: ['back', 'left', 'right'],
  back: [],
  door: ['front', 'back', 'left', 'right'],
  drawerFront: ['front', 'back', 'left', 'right'],
  drawerSide: ['right'],
  drawerBottom: [],
  toeKick: ['back'],
  filler: ['front', 'back', 'left', 'right'],
  edgePanel: ['front', 'back', 'left', 'right'],
}

export function effectiveDoorCover(cabinet: Cabinet, production?: ProductionSettings): DoorCover {
  const raw = cabinet.shapeParams?.doorCover
  if (raw === 'full' || raw === 'half' || raw === 'inset' || raw === 'flush') return raw
  return production?.doorCover ?? 'full'
}

/** 按板厚选择板材规格：优先指定 boardId → 同厚度默认板 → 同厚度其它板 → 最接近厚度 → 默认板 */
export function findBoardForPanel(production: ProductionSettings, thickness: number, boardId?: string): BoardSpec {
  const prod = production
  if (boardId) {
    const hit = prod.boards.find((b) => b.id === boardId)
    if (hit) return hit
  }
  const same = prod.boards.filter((b) => Math.abs(b.thickness - thickness) < 0.01)
  if (same.length) return same.find((b) => b.id === prod.defaultBoardId) ?? same[0]
  const nearest = [...prod.boards].sort((a, b) => Math.abs(a.thickness - thickness) - Math.abs(b.thickness - thickness))[0]
  return nearest ?? prod.boards[0]
}

export function findEdgeBand(production: ProductionSettings, id: string | null | undefined): EdgeBandSpec | undefined {
  if (!id) return undefined
  return production.edgeBands.find((b) => b.id === id)
}

/** 解析某块板件某条边的封边带：用户覆盖优先，否则按板件类型默认规则取板材默认封边带 */
export function resolveEdgeBand(
  production: ProductionSettings, panel: Panel, edge: EdgeName, board: BoardSpec, kind: string = panel.kind,
): EdgeBandSpec | null {
  if (panel.edges && edge in panel.edges) {
    const v = panel.edges[edge]
    if (v === null) return null
    return findEdgeBand(production, v) ?? null
  }
  const rule = DEFAULT_EDGE_RULES[kind] ?? []
  if (!rule.includes(edge)) return null
  return findEdgeBand(production, board.edgeBandId) ?? findEdgeBand(production, production.defaultEdgeBandId) ?? null
}

function edgeLengthOf(edge: EdgeName, length: number, width: number): number {
  return edge === 'left' || edge === 'right' ? width : length
}

const round1 = (v: number) => Math.round(v * 10) / 10

export function buildPartDimensions(args: {
  length: number; width: number; thickness: number
  edges: EdgeProduction[]
  allowances: ProductionSettings['allowances']
}) {
  const { length, width, thickness, edges, allowances } = args
  const bandOf = (e: EdgeName) => edges.find((x) => x.edge === e)?.bandThickness ?? 0
  const edgeX = (bandOf('left') + bandOf('right')) * allowances.edge
  const edgeY = (bandOf('front') + bandOf('back')) * allowances.edge
  const cutLength = Math.max(1, length - edgeX + 2 * allowances.cut)
  const cutWidth = Math.max(1, width - edgeY + 2 * allowances.cut)
  return {
    finished: { length: round1(length), width: round1(width), thickness },
    cut: { length: round1(cutLength), width: round1(cutWidth) },
    afterEdge: { length: round1(cutLength + edgeX), width: round1(cutWidth + edgeY) },
    allowance: { cut: allowances.cut, edgeX: round1(edgeX), edgeY: round1(edgeY) },
  }
}

function buildEdges(
  production: ProductionSettings, panel: Panel | null, kind: string, board: BoardSpec, length: number, width: number,
): EdgeProduction[] {
  return EDGE_NAMES.map((edge) => {
    const band = panel ? resolveEdgeBand(production, panel, edge, board, kind) : null
    return {
      edge,
      banded: !!band,
      bandId: band?.id ?? null,
      bandName: band?.name ?? '',
      bandThickness: band?.thickness ?? 0,
      length: round1(edgeLengthOf(edge, length, width)),
    }
  })
}

export function computePartProduction(
  cabinet: Cabinet, panel: Panel, production: ProductionSettings, features: MachiningFeature[],
): ProductionPart {
  const dims = panelFaceDims(panel)
  const board = findBoardForPanel(production, dims.thickness, panel.boardId)
  const edges = buildEdges(production, panel, panel.kind, board, dims.length, dims.width)
  const dimsCalc = buildPartDimensions({
    length: dims.length, width: dims.width, thickness: dims.thickness, edges, allowances: production.allowances,
  })
  const polygon = dims.polygon
  const warnings: string[] = []
  let bandedLength = edges.filter((e) => e.banded).reduce((s, e) => s + e.length, 0)
  let area = dims.length * dims.width
  if (polygon && polygon.length >= 3) {
    area = dims.polygonArea ?? polygonArea2(polygon)
    if (DEFAULT_EDGE_RULES[panel.kind]?.length) bandedLength = dims.polygonPerimeter ?? polygonPerimeter2(polygon)
    warnings.push(`异形板件：共 ${polygon.length} 个轮廓节点，请按完整轮廓坐标加工`)
  }
  if (!panel.visible) warnings.push('板件已隐藏，仍计入生产清单')
  return {
    id: panel.id,
    origin: 'panel',
    cabinetId: cabinet.id,
    cabinetName: cabinet.name,
    name: panel.name,
    kind: panel.kind,
    materialId: panel.materialId,
    boardId: board.id,
    boardName: board.name,
    boardMaterial: board.material,
    boardColor: board.color,
    shape: polygon && polygon.length >= 3 ? 'polygon' : 'rect',
    polygon,
    pointCount: polygon?.length,
    axis: dims.axis,
    ...dimsCalc,
    edges,
    bandedLength: round1(bandedLength),
    area: round1(area / 100),
    grain: board.grainDir,
    features,
    warnings,
    needsManual: polygon && polygon.length >= 3 ? true : undefined,
  }
}

export function computeDoorProduction(
  cabinet: Cabinet, door: Door, production: ProductionSettings, features: MachiningFeature[],
): ProductionPart {
  const dims = doorFaceDims(door)
  const board = findBoardForPanel(production, dims.thickness)
  const edges = buildEdges(production, null, 'door', board, dims.length, dims.width)
  const dimsCalc = buildPartDimensions({
    length: dims.length, width: dims.width, thickness: dims.thickness, edges, allowances: production.allowances,
  })
  const warnings: string[] = []
  if (door.thickness < production.hinge.minThickness || door.thickness > production.hinge.maxThickness) {
    warnings.push(`门板厚 ${door.thickness}mm 超出铰链适用厚度 ${production.hinge.minThickness}~${production.hinge.maxThickness}mm，请核对铰链型号`)
  }
  if (door.type === 'sliding') warnings.push('推拉门：按单扇门板开料，轨道重叠量请在安装时核对')
  return {
    id: door.id,
    origin: 'door',
    cabinetId: cabinet.id,
    cabinetName: cabinet.name,
    name: door.name,
    kind: 'door',
    materialId: door.materialId,
    boardId: board.id,
    boardName: board.name,
    boardMaterial: board.material,
    boardColor: board.color,
    shape: 'rect',
    axis: 'z',
    ...dimsCalc,
    edges,
    bandedLength: round1(edges.filter((e) => e.banded).reduce((s, e) => s + e.length, 0)),
    area: round1((dims.length * dims.width) / 100),
    grain: board.grainDir,
    features,
    warnings,
  }
}

/** 生成整个工程的板件生产数据（板件 + 门板 + 封边 + 孔位） */
export function computeProduction(cabinets: Cabinet[], productionInput?: ProductionSettings): ProductionReport {
  const production = normalizeProductionSettings(productionInput)
  const parts: ProductionPart[] = []
  const perCabinet: ProductionReport['perCabinet'] = {}
  const allWarnings: string[] = []
  for (const cab of cabinets) {
    const ruleFeatures = cab.freeform ? new Map<string, MachiningFeature[]>() : generateCabinetFeatures(cab, production)
    const cabParts: ProductionPart[] = []
    for (const p of cab.panels) {
      const feats = applyFeatureOverrides(p.id, ruleFeatures.get(p.id) ?? [], production)
      const part = computePartProduction(cab, p, production, feats)
      cabParts.push(part)
    }
    for (const d of cab.doors) {
      const feats = applyFeatureOverrides(d.id, ruleFeatures.get(d.id) ?? [], production)
      const part = computeDoorProduction(cab, d, production, feats)
      cabParts.push(part)
    }
    const cabWarnings = cabParts.flatMap((p) => p.warnings.filter((w) => w.startsWith('门板厚')).map((w) => `${cab.name} · ${p.name}：${w}`))
    parts.push(...cabParts)
    perCabinet[cab.id] = { parts: cabParts, warnings: cabWarnings }
    allWarnings.push(...cabWarnings)
  }
  // 封边汇总
  const edgeMap = new Map<string, { bandId: string; name: string; thickness: number; length: number; count: number }>()
  for (const p of parts) {
    for (const e of p.edges) {
      if (!e.banded || !e.bandId) continue
      const cur = edgeMap.get(e.bandId)
      if (cur) { cur.length += e.length; cur.count += 1 }
      else edgeMap.set(e.bandId, { bandId: e.bandId, name: e.bandName, thickness: e.bandThickness, length: e.length, count: 1 })
    }
  }
  const edgeSummary = [...edgeMap.values()].map((e) => ({ ...e, length: round1(e.length) }))
  const features = parts.flatMap((p) => p.features)
  const fMap = new Map<string, number>()
  for (const f of features) fMap.set(f.type, (fMap.get(f.type) ?? 0) + 1)
  return {
    parts,
    edgeSummary,
    featureSummary: [...fMap.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
    totals: {
      parts: parts.length,
      panels: parts.filter((p) => p.origin === 'panel').length,
      doors: parts.filter((p) => p.origin === 'door').length,
      areaMm2: parts.reduce((s, p) => s + p.area * 100, 0),
      bandedLength: round1(parts.reduce((s, p) => s + p.bandedLength, 0)),
      features: features.length,
    },
    warnings: allWarnings,
    perCabinet,
  }
}

export type { EdgeBandSpec }
