import type {
  BoardSpec, ConnectionType, DoorCover, EdgeBandSpec, EdgeName, MachiningType, ProductionSettings,
} from '../types'

export const PRESET_BOARD_THICKNESSES = [9, 12, 15, 16, 18, 25] as const

export const BOARD_MATERIALS = ['颗粒板', '多层板', '密度板', '生态板', '欧松板', '实木', '禾香板'] as const
export const EDGE_BAND_MATERIALS = ['ABS', 'PVC', '三聚氰胺', '实木', '铝合金'] as const

export const EDGE_NAMES: EdgeName[] = ['front', 'back', 'left', 'right']
export const EDGE_LABELS: Record<EdgeName, string> = {
  front: '前边',
  back: '后边',
  left: '左边',
  right: '右边',
}

export const DOOR_COVER_LABELS: Record<DoorCover, string> = {
  full: '全盖',
  half: '半盖',
  inset: '内嵌',
  flush: '平齐安装',
}

export const CONNECTION_LABELS: Record<ConnectionType, string> = {
  cam: '三合一连接件',
  dowel: '木榫连接',
  screw: '螺丝连接',
  bracket: '角码连接',
}

export const MACHINING_TYPE_LABELS: Record<MachiningType, string> = {
  hingeCup: '铰链杯孔',
  hingePlate: '铰链底座孔',
  slideHole: '滑轨孔',
  hardwareHole: '五金安装孔',
  handleHole: '拉手孔',
  backGroove: '背板开槽',
  groove: '板件开槽',
  roundHole: '圆孔',
  slot: '长孔',
  notch: '缺口',
  chamfer: '倒角',
  shelfPin: '层板销孔',
  cam: '三合一偏心件孔',
  dowel: '木榫孔',
  screw: '螺丝孔',
  bracket: '角码孔',
  cutout: '异形开孔',
}

/** 圆孔类特征（图纸上画圆） */
export const ROUND_FEATURE_TYPES: MachiningType[] = [
  'hingeCup', 'hingePlate', 'slideHole', 'hardwareHole', 'handleHole', 'roundHole', 'shelfPin', 'cam', 'dowel', 'screw', 'bracket',
]

export function createDefaultEdgeBands(): EdgeBandSpec[] {
  return [
    { id: 'eb-abs-08-white', name: 'ABS 封边 · 暖白 0.8', material: 'ABS', thickness: 0.8, width: 22, color: '#ece6da' },
    { id: 'eb-abs-08-oak', name: 'ABS 封边 · 原木橡木 0.8', material: 'ABS', thickness: 0.8, width: 22, color: '#c9a26b' },
    { id: 'eb-abs-08-walnut', name: 'ABS 封边 · 胡桃木 0.8', material: 'ABS', thickness: 0.8, width: 22, color: '#8a5a3b' },
    { id: 'eb-abs-10-white', name: 'ABS 封边 · 暖白 1.0', material: 'ABS', thickness: 1, width: 22, color: '#ece6da' },
    { id: 'eb-pvc-10-dark', name: 'PVC 封边 · 深灰 1.0', material: 'PVC', thickness: 1, width: 22, color: '#4a4f55' },
    { id: 'eb-abs-20-oak', name: 'ABS 封边 · 原木橡木 2.0', material: 'ABS', thickness: 2, width: 22, color: '#c9a26b' },
    { id: 'eb-alum-10', name: '铝合金封边 · 拉丝银 1.0', material: '铝合金', thickness: 1, width: 22, color: '#b8bcc0' },
  ]
}

export function createDefaultBoards(): BoardSpec[] {
  return [
    { id: 'board-18-granite-white', name: '18mm 颗粒板 · 暖白', material: '颗粒板', color: '#ece6da', thickness: 18, length: 2440, width: 1220, grainDir: 'none', edgeBandId: 'eb-abs-08-white', pricePerSheet: 165 },
    { id: 'board-18-plywood-oak', name: '18mm 多层板 · 原木橡木', material: '多层板', color: '#c9a26b', thickness: 18, length: 2440, width: 1220, grainDir: 'length', edgeBandId: 'eb-abs-08-oak', pricePerSheet: 268 },
    { id: 'board-18-plywood-walnut', name: '18mm 多层板 · 胡桃木', material: '多层板', color: '#8a5a3b', thickness: 18, length: 2440, width: 1220, grainDir: 'length', edgeBandId: 'eb-abs-08-walnut', pricePerSheet: 318 },
    { id: 'board-09-mdf-white', name: '9mm 密度板 · 暖白', material: '密度板', color: '#ece6da', thickness: 9, length: 2440, width: 1220, grainDir: 'none', edgeBandId: 'eb-abs-08-white', pricePerSheet: 98 },
    { id: 'board-05-mdf-white', name: '5mm 密度板 · 暖白（背板）', material: '密度板', color: '#e8e2d6', thickness: 5, length: 2440, width: 1220, grainDir: 'none', edgeBandId: 'eb-abs-08-white', pricePerSheet: 58 },
    { id: 'board-12-granite-white', name: '12mm 颗粒板 · 暖白', material: '颗粒板', color: '#ece6da', thickness: 12, length: 2440, width: 1220, grainDir: 'none', edgeBandId: 'eb-abs-08-white', pricePerSheet: 120 },
    { id: 'board-15-granite-white', name: '15mm 颗粒板 · 暖白', material: '颗粒板', color: '#ece6da', thickness: 15, length: 2440, width: 1220, grainDir: 'none', edgeBandId: 'eb-abs-08-white', pricePerSheet: 142 },
    { id: 'board-16-plywood-oak', name: '16mm 多层板 · 原木橡木', material: '多层板', color: '#c9a26b', thickness: 16, length: 2440, width: 1220, grainDir: 'length', edgeBandId: 'eb-abs-08-oak', pricePerSheet: 236 },
    { id: 'board-25-plywood-walnut', name: '25mm 多层板 · 胡桃木（台面）', material: '多层板', color: '#8a5a3b', thickness: 25, length: 2440, width: 1220, grainDir: 'length', edgeBandId: 'eb-abs-08-walnut', pricePerSheet: 420 },
  ]
}

export function createDefaultProductionSettings(): ProductionSettings {
  const boards = createDefaultBoards()
  const edgeBands = createDefaultEdgeBands()
  return {
    mode: 'basic',
    boards,
    defaultBoardId: boards[0].id,
    edgeBands,
    defaultEdgeBandId: edgeBands[0].id,
    allowances: { cut: 2, edge: 1, groove: 0, milling: 0, install: 1 },
    doorCover: 'full',
    connection: 'cam',
    hinge: { cupDiameter: 35, cupDepth: 13, edgeDistance: 22.5, plateOffset: 37, holeSpacing: 32, minThickness: 16, maxThickness: 22 },
    slide: { holeDiameter: 5, frontOffset: 37, holesPerSide: 3, spacing: 64, rearOffset: 50 },
    backGroove: { enabled: true, width: 9.5, depth: 8, fromBack: 4.5 },
    shelfPin: { diameter: 5, depth: 10, pitch: 32, fromFront: 37, fromBack: 37 },
    sheet: { sheetLength: 2440, sheetWidth: 1220, kerf: 3, spacing: 2, trim: 10, allowRotate: true, respectGrain: true },
    customFeatures: {},
    disabledFeatures: [],
    featureEdits: {},
    ruleConfidence: 'reference',
  }
}

/** 兼容旧工程/缺省字段：补全生产配置（保留用户已填内容） */
export function normalizeProductionSettings(input: ProductionSettings | undefined): ProductionSettings {
  const base = createDefaultProductionSettings()
  if (!input || typeof input !== 'object') return base
  const boards = Array.isArray(input.boards) && input.boards.length ? input.boards.map((b, i) => ({
    ...base.boards[0], ...b, id: b.id || `board-custom-${i}`,
  })) : base.boards
  const edgeBands = Array.isArray(input.edgeBands) && input.edgeBands.length ? input.edgeBands : base.edgeBands
  return {
    ...base,
    ...input,
    mode: input.mode === 'advanced' ? 'advanced' : 'basic',
    boards,
    edgeBands,
    defaultBoardId: boards.some((b) => b.id === input.defaultBoardId) ? input.defaultBoardId as string : boards[0].id,
    defaultEdgeBandId: edgeBands.some((b) => b.id === input.defaultEdgeBandId) ? input.defaultEdgeBandId as string : edgeBands[0].id,
    allowances: { ...base.allowances, ...(input.allowances ?? {}) },
    hinge: { ...base.hinge, ...(input.hinge ?? {}) },
    slide: { ...base.slide, ...(input.slide ?? {}) },
    backGroove: { ...base.backGroove, ...(input.backGroove ?? {}) },
    shelfPin: { ...base.shelfPin, ...(input.shelfPin ?? {}) },
    sheet: { ...base.sheet, ...(input.sheet ?? {}) },
    customFeatures: input.customFeatures ?? {},
    disabledFeatures: Array.isArray(input.disabledFeatures) ? input.disabledFeatures : [],
    featureEdits: input.featureEdits ?? {},
    ruleConfidence: input.ruleConfidence === 'production' ? 'production' : 'reference',
  }
}
