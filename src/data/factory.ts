import type { Cabinet, Hardware, HardwareType, Project, ProjectSettings, Vec3 } from '../types'
import { DEFAULT_MATERIALS } from './materials'
import { createDefaultHardwareProducts } from './hardwareProducts'
import { createDefaultProductionSettings } from './production'
import type { CatalogItem } from './catalog'
import { calculateCabinet } from '../engine/calc'
import { shapeOutline } from '../engine/geometry'
import { upgradeCabinetHardware } from '../engine/hardware'

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export const DEFAULT_SETTINGS: ProjectSettings = {
  boardThickness: 18,
  backThickness: 9,
  doorThickness: 18,
  doorGap: 3,
  toeKickHeight: 80,
  snap: 5,
  gridVisible: true,
  dimensionsVisible: true,
}

/**
 * 自由拼装工作台的参考尺寸（mm）。自由板件的坐标直接等于世界坐标（x 向右、y 向上、z 向前），
 * 3D 中地面为 y=0；2D 视图用这个高度作为俯视/正视的图纸坐标基准。
 */
export const FREEFORM_SIZE = 3000

/** 创建一个空的自由拼装区（不按规则生成任何板件，仅承载用户自由摆放的部件） */
export function createFreeform(materialId = 'oak', name = '自由拼装区'): Cabinet {
  return {
    id: uid(),
    name,
    category: 'custom',
    shape: 'oneLine',
    width: FREEFORM_SIZE,
    height: FREEFORM_SIZE,
    depth: FREEFORM_SIZE,
    outline: shapeOutline('oneLine', FREEFORM_SIZE, FREEFORM_SIZE),
    shapeParams: {},
    position: [0, 0, 0],
    rotationY: 0,
    boardThickness: DEFAULT_SETTINGS.boardThickness,
    backThickness: DEFAULT_SETTINGS.backThickness,
    doorThickness: DEFAULT_SETTINGS.doorThickness,
    doorGap: DEFAULT_SETTINGS.doorGap,
    toeKickHeight: DEFAULT_SETTINGS.toeKickHeight,
    shelfCount: 0,
    dividerCount: 0,
    drawerCount: 0,
    ruleId: 'custom',
    materialId,
    panels: [],
    doors: [],
    drawers: [],
    hardware: [],
    annotations: [],
    removedIds: [],
    visible: true,
    locked: false,
    freeform: true,
  }
}

const HARDWARE_SPECS: Partial<Record<HardwareType, { size: Vec3; pos: (w: number, h: number, d: number) => Vec3; material: string }>> = {
  basket: { size: [400, 120, 420], pos: (w, h) => [w / 2, h * 0.35, 320], material: 'gray' },
  seasoningBasket: { size: [300, 100, 380], pos: (w, h) => [w / 2, h * 0.35, 320], material: 'gray' },
  bowlBasket: { size: [420, 150, 420], pos: (w, h) => [w / 2, h * 0.35, 320], material: 'gray' },
  clothBasket: { size: [420, 140, 420], pos: (w, h) => [w / 2, h * 0.4, 320], material: 'gray' },
  pantsRack: { size: [450, 60, 400], pos: (w, h) => [w / 2, h * 0.45, 320], material: 'champagne' },
  pullOutShelf: { size: [450, 25, 420], pos: (w, h) => [w / 2, h * 0.5, 320], material: 'gray' },
  tallBasket: { size: [280, 900, 420], pos: (w, h) => [w / 2, h * 0.45, 320], material: 'gray' },
  carousel: { size: [500, 30, 500], pos: (w, h, d) => [w / 2, h * 0.4, d / 2], material: 'champagne' },
  flyfish: { size: [450, 350, 450], pos: (w, h, d) => [w / 2, h * 0.4, d / 2], material: 'gray' },
  rotatingShoe: { size: [420, 700, 420], pos: (w, h, d) => [w / 2, h * 0.45, d / 2], material: 'gray' },
  rotatingHanger: { size: [450, 1200, 450], pos: (w, h, d) => [w / 2, h * 0.5, d / 2], material: 'champagne' },
  hangerRod: { size: [400, 25, 25], pos: (w, h, d) => [w / 2, h * 0.62, d / 2], material: 'champagne' },
  ledStrip: { size: [20, 12, 300], pos: (w, h, d) => [w / 2, h - 40, d - 60], material: 'white' },
  hinge: { size: [35, 12, 12], pos: (w, h, d) => [w / 2, h / 2, d - 10], material: 'gray' },
  handle: { size: [160, 18, 22], pos: (w, h, d) => [w / 2, h / 2, d + 30], material: 'champagne' },
  toeKickLine: { size: [100, 8, 8], pos: (w, h, d) => [w / 2, 40, d - 20], material: 'white' },
  sink: { size: [500, 25, 380], pos: (w, h) => [w / 2, h - 15, 300], material: 'white' },
  washbasin: { size: [450, 160, 340], pos: (w, h) => [w / 2, h - 10, 300], material: 'white' },
  faucet: { size: [40, 280, 40], pos: (w, h) => [w / 2, h - 20, 470], material: 'champagne' },
  socket: { size: [80, 80, 12], pos: (w, h, d) => [w / 2, h * 0.4, d - 8], material: 'white' },
  wallBracket: { size: [60, 70, 360], pos: (w, h, d) => [w / 2, h * 0.5, d - 180], material: 'gray' },
  floorUpright: { size: [35, 2400, 35], pos: (w, h, d) => [w / 2, h / 2, d - 25], material: 'gray' },
  slottedUpright: { size: [35, 2400, 20], pos: (w, h, d) => [w / 2, h / 2, d - 18], material: 'gray' },
  shelfBracket: { size: [50, 45, 90], pos: (w, h, d) => [w / 2, h * 0.5, d - 90], material: 'gray' },
  railBracket: { size: [55, 90, 80], pos: (w, h, d) => [w / 2, h * 0.62, d - 180], material: 'gray' },
  wireShelf: { size: [400, 20, 400], pos: (w, h, d) => [w / 2, h * 0.5, d / 2], material: 'gray' },
  wallBasket: { size: [360, 140, 200], pos: (w, h, d) => [w / 2, h * 0.55, d - 120], material: 'gray' },
  towelBar: { size: [460, 40, 110], pos: (w, h, d) => [w / 2, h * 0.65, d - 70], material: 'gray' },
  hookRail: { size: [420, 70, 60], pos: (w, h, d) => [w / 2, h * 0.7, d - 45], material: 'gray' },
  catPost: { size: [90, 600, 90], pos: (w, h, d) => [w / 2, h * 0.4, d / 2], material: 'oak' },
  catPlatform: { size: [420, 26, 420], pos: (w, h, d) => [w / 2, h * 0.5, d / 2], material: 'lightWood' },
  catHouse: { size: [380, 360, 380], pos: (w, h, d) => [w / 2, h * 0.75, d / 2], material: 'lightWood' },
  catHammock: { size: [420, 140, 320], pos: (w, h, d) => [w / 2, h * 0.45, d / 2], material: 'gray' },
  catBridge: { size: [400, 24, 180], pos: (w, h, d) => [w / 2, h * 0.5, d / 2], material: 'oak' },
  catScratcher: { size: [240, 420, 28], pos: (w, h, d) => [w / 2, 210, d - 24], material: 'oak' },
  catToy: { size: [46, 200, 46], pos: (w, h, d) => [w / 2, h * 0.55, d / 2], material: 'green' },
  catLadder: { size: [220, 800, 60], pos: (w, h, d) => [w / 2, h * 0.35, d - 40], material: 'oak' },
}

export function createHardware(type: HardwareType, cabinet: Cabinet): Hardware {
  const spec = HARDWARE_SPECS[type] ?? { size: [200, 100, 200] as Vec3, pos: (w: number, h: number, d: number): Vec3 => [w / 2, h / 2, d / 2], material: 'gray' }
  const name = {
    basket: '普通拉篮', seasoningBasket: '调味拉篮', bowlBasket: '碗篮', clothBasket: '衣物拉篮',
    pantsRack: '裤架', pullOutShelf: '拉出式储物架', tallBasket: '高柜拉篮', carousel: '旋转转盘',
    flyfish: '转角飞碟', rotatingShoe: '旋转鞋架', rotatingHanger: '旋转衣架', hangerRod: '衣通',
    ledStrip: '灯带', hinge: '铰链', handle: '拉手', toeKickLine: '踢脚线', sink: '水槽',
    washbasin: '洗手盆', faucet: '龙头', socket: '插座预留位',
    wallBracket: '墙上固定托臂', floorUpright: '通天钢立柱', slottedUpright: '壁挂槽轨立柱',
    shelfBracket: '层板托架', railBracket: '挂衣杆支架', wireShelf: '网格层板',
    catPost: '剑麻爬柱', catPlatform: '猫跳台', catHouse: '猫窝 / 城堡屋', catHammock: '猫吊床',
    catBridge: '猫跳桥', catScratcher: '猫抓板', catToy: '逗猫球', catLadder: '猫爬梯',
    wallBasket: '墙上置物篮', towelBar: '毛巾杆', hookRail: '墙面挂钩排',
  }[type]
  // 自由拼装区：把零件放在世界原点附近（约 0.9m 宽 × 1.4m 高的参考范围居中），而不再按 3m 工作台尺寸靠边摆
  const rawPos = cabinet.freeform ? spec.pos(900, 1400, 500) : spec.pos(cabinet.width, cabinet.height, cabinet.depth)
  const position: Vec3 = cabinet.freeform
    ? [rawPos[0] - 450, rawPos[1], rawPos[2] - 250]
    : [...rawPos] as Vec3
  const size: Vec3 = [...spec.size] as Vec3
  if (!cabinet.freeform) {
    // 组件库组件按柜体大小自动适配：超出柜内净空的尺寸缩小到柜内；横向挂件（挂衣杆 / 层板 / 拉篮 / 墙面收纳）按柜内宽度拉伸
    const T = cabinet.boardThickness || 18
    const TOE = cabinet.panels.some((p) => p.kind === 'toeKick') ? Math.max(0, cabinet.toeKickHeight || 0) : 0
    const limitX = Math.max(30, cabinet.width - T * 2)
    const limitY = Math.max(30, cabinet.height - T - TOE)
    const limitZ = Math.max(30, cabinet.depth - T)
    const stretch = ['hangerRod', 'wireShelf', 'towelBar', 'hookRail', 'wallBasket', 'basket', 'seasoningBasket', 'bowlBasket', 'clothBasket', 'pantsRack', 'pullOutShelf', 'tallBasket']
    if (stretch.includes(type) && limitX >= 120) size[0] = Math.max(40, Math.min(limitX, limitX - 20))
    else size[0] = Math.min(size[0], limitX)
    size[1] = Math.min(size[1], Math.max(30, limitY - 10))
    size[2] = Math.min(size[2], limitZ)
    const clampV = (v: number, lo: number, hi: number) => (hi >= lo ? Math.min(hi, Math.max(lo, v)) : (lo + hi) / 2)
    position[0] = clampV(position[0], size[0] / 2 + T, cabinet.width - size[0] / 2 - T)
    position[1] = clampV(position[1], size[1] / 2 + TOE, cabinet.height - size[1] / 2 - T / 2)
    if (position[2] <= cabinet.depth) position[2] = clampV(position[2], size[2] / 2, cabinet.depth - size[2] / 2)
  }
  return {
    id: uid(),
    type,
    name,
    size,
    position,
    rotation: [0, 0, 0],
    materialId: spec.material,
    visible: true,
    spin: 0,
    extended: 0,
  }
}

export function createCabinet(item: CatalogItem, settings: ProjectSettings = DEFAULT_SETTINGS): Cabinet {
  const base: Cabinet = {
    id: uid(),
    name: item.name,
    category: item.category,
    shape: item.shape,
    width: item.width,
    height: item.height,
    depth: item.depth,
    outline: shapeOutline(item.shape, item.width, item.depth),
    shapeParams: {},
    position: [0, 0, 0],
    rotationY: 0,
    boardThickness: settings.boardThickness,
    backThickness: settings.backThickness,
    doorThickness: settings.doorThickness,
    doorGap: settings.doorGap,
    toeKickHeight: settings.toeKickHeight,
    shelfCount: item.shelfCount,
    dividerCount: item.dividerCount,
    drawerCount: item.drawerCount,
    ruleId: item.ruleId,
    materialId: item.materialId,
    structure: item.structure ? { type: item.structure.type, params: { ...item.structure.params } } : undefined,
    panels: [],
    doors: [],
    drawers: [],
    annotations: [],
    hardware: item.hardware.map((type) => createHardware(type, {
      id: 'temp', name: item.name, category: item.category, shape: item.shape,
      width: item.width, height: item.height, depth: item.depth, outline: [], shapeParams: {},
      position: [0, 0, 0], rotationY: 0, boardThickness: settings.boardThickness,
      backThickness: settings.backThickness, doorThickness: settings.doorThickness,
      doorGap: settings.doorGap, toeKickHeight: settings.toeKickHeight,
      shelfCount: item.shelfCount, dividerCount: item.dividerCount, drawerCount: item.drawerCount,
      ruleId: item.ruleId, materialId: item.materialId, panels: [], doors: [], drawers: [], hardware: [], annotations: [],
      visible: true, locked: false,
    })),
    visible: true,
    locked: false,
  }
  const calced = calculateCabinet(base)
  // 目录柜体自带的旧版基础五金（衣通 / 水槽 / 拉篮 / 转盘…）直接升级为参数化五金实例
  return { ...calced, hardware: upgradeCabinetHardware(calced, createDefaultHardwareProducts()) }
}

export function createProject(name = '未命名工程'): Project {
  return {
    id: uid(),
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    cabinets: [],
    materials: DEFAULT_MATERIALS.map((m) => ({ ...m })),
    hardwareProducts: createDefaultHardwareProducts(),
    production: createDefaultProductionSettings(),
    settings: { ...DEFAULT_SETTINGS },
    ai: { endpoint: '', model: '', apiKey: '', enabled: false },
  }
}
