/** 全屋定制设计器核心数据模型。所有长度单位统一为毫米(mm)，3D 渲染时转换为米。 */

export type Vec2 = [number, number]
export type Vec3 = [number, number, number]

export type CabinetCategory =
  | 'wardrobe'
  | 'cloakroom'
  | 'kitchenBase'
  | 'kitchenWall'
  | 'tallCabinet'
  | 'sinkCabinet'
  | 'bathroomCabinet'
  | 'sideboard'
  | 'shoeCabinet'
  | 'tvCabinet'
  | 'balconyCabinet'
  | 'storage'
  | 'wineCabinet'
  | 'bookshelf'
  | 'displayCabinet'
  | 'tatami'
  | 'stairCabinet'
  | 'irregular'
  | 'custom'
  | 'catTree'
  | 'catCastle'
  | 'metalWardrobe'

export type CabinetShape =
  | 'oneLine'
  | 'L'
  | 'U'
  | 'corner'
  | 'trapezoid'
  | 'bevel'
  | 'arc'
  | 'polygon'
  | 'slopedTop'
  | 'irregular'
  | 'custom'

export type PanelKind =
  | 'leftSide'
  | 'rightSide'
  | 'top'
  | 'bottom'
  | 'back'
  | 'fixedShelf'
  | 'adjustableShelf'
  | 'divider'
  | 'door'
  | 'drawerFront'
  | 'drawerSide'
  | 'drawerBottom'
  | 'toeKick'
  | 'filler'
  | 'edgePanel'

export type DoorType =
  | 'leftHinge'
  | 'rightHinge'
  | 'double'
  | 'sliding'
  | 'folding'
  | 'liftUp'
  | 'flipDown'
  | 'glass'
  | 'open'

export type DrawerType = 'standard' | 'hidden' | 'multi' | 'tall'

export type HardwareType =
  | 'basket'
  | 'seasoningBasket'
  | 'bowlBasket'
  | 'clothBasket'
  | 'pantsRack'
  | 'pullOutShelf'
  | 'tallBasket'
  | 'carousel'
  | 'flyfish'
  | 'rotatingShoe'
  | 'rotatingHanger'
  | 'hangerRod'
  | 'ledStrip'
  | 'hinge'
  | 'handle'
  | 'toeKickLine'
  | 'sink'
  | 'washbasin'
  | 'faucet'
  | 'socket'
  | 'wallBracket'
  | 'floorUpright'
  | 'slottedUpright'
  | 'shelfBracket'
  | 'railBracket'
  | 'wireShelf'
  | 'catPost'
  | 'catPlatform'
  | 'catHouse'
  | 'catHammock'
  | 'catBridge'
  | 'catScratcher'
  | 'catToy'
  | 'catLadder'

/** solid=纯色, wood=木纹, glass=玻璃, texture=上传图片纹理, fabric=布纹, leather=皮革, marble=大理石, metal=拉丝金属, rattan=藤编 */
export type MaterialType =
  | 'solid' | 'wood' | 'glass' | 'texture' | 'fabric' | 'leather' | 'marble' | 'metal' | 'rattan'

export interface Material {
  id: string
  name: string
  type: MaterialType
  color: string
  color2?: string
  roughness: number
  metalness: number
  opacity: number
  textureData?: string
}

/** 可追溯的计算公式描述 */
export interface Trace {
  expression: string
  inputs: Record<string, number>
  result: number
  ruleId: string
}

export interface Panel {
  id: string
  kind: PanelKind
  name: string
  size: Vec3
  position: Vec3
  rotation: Vec3
  thickness: number
  materialId: string
  visible: boolean
  locked: boolean
  /** 抽屉等组件的分组，用于整体拉出动画 */
  groupId?: string
  /** 自定义二维轮廓（相对板件中心，单位 mm），配合 extrudeAxis 生成真实异形几何 */
  shapePoints?: Vec2[]
  extrudeAxis?: 'z' | 'y'
  /** 用户通过手写笔/鼠标拖动等方式手动改过尺寸/位置/旋转：重算柜体时保持该修改 */
  customized?: boolean
  trace?: Trace
}

export interface Door {
  id: string
  type: DoorType
  name: string
  size: Vec3
  position: Vec3
  rotation: Vec3
  thickness: number
  gap: number
  materialId: string
  visible: boolean
  isOpen: boolean
  openAngle: number
  hingeSide: 'left' | 'right'
  /** 手动改过尺寸/位置：重算时保持 */
  customized?: boolean
  trace?: Trace
}

export interface Drawer {
  id: string
  type: DrawerType
  name: string
  size: Vec3
  position: Vec3
  materialId: string
  visible: boolean
  extension: number
  softClose: boolean
  frontThickness: number
  /** 手动改过尺寸/位置：重算时保持 */
  customized?: boolean
  trace?: Trace
}

export interface Hardware {
  id: string
  type: HardwareType
  name: string
  size: Vec3
  position: Vec3
  rotation: Vec3
  materialId: string
  visible: boolean
  spin: number
  extended: number
  trace?: Trace
}

/** 参数化结构（猫爬架 / 猫城堡 / 金属支架系统），由本地引擎生成真实五金 */
export interface StructureSpec {
  type: 'none' | 'catTree' | 'catCastle' | 'metalFrame'
  params: Record<string, number | string>
}

export type AnnotationTargetKind = 'cabinet' | 'panel' | 'door' | 'drawer' | 'hardware'

/** 文字说明关联的部件。kind='cabinet' 表示整个柜体 */
export interface AnnotationTarget {
  kind: AnnotationTargetKind
  /** 部件 id；kind='cabinet' 时为空 */
  id?: string
}

/**
 * 柜体上的文字说明 / 标注。
 * - 关联了部件时：position 是相对该部件中心的偏移(mm)，部件移动或改尺寸时标注会跟随；
 * - 未关联部件时：position 是柜体局部坐标(mm)。
 */
export interface Annotation {
  id: string
  text: string
  target?: AnnotationTarget
  position: Vec3
  visible: boolean
}

export interface CabinetRule {
  id: string
  name: string
  description: string
  shelfLayout: 'even' | 'topHeavy' | 'bottomHeavy' | 'none'
  doorLayout: 'full' | 'double' | 'split' | 'none'
  backInset: 'inside' | 'flush' | 'none'
  toeKick: boolean
}

export interface Cabinet {
  id: string
  name: string
  category: CabinetCategory
  shape: CabinetShape
  width: number
  height: number
  depth: number
  outline: Vec2[]
  /** 异形参数：arm=臂厚, bevel=切角, bulge=弧度, slope=斜顶落差 */
  shapeParams: Record<string, number | string>
  position: Vec3
  rotationY: number
  boardThickness: number
  backThickness: number
  doorThickness: number
  doorGap: number
  toeKickHeight: number
  shelfCount: number
  dividerCount: number
  drawerCount: number
  ruleId: string
  materialId: string
  /** 可选的参数化结构；重算时由引擎重新生成对应五金 */
  structure?: StructureSpec
  panels: Panel[]
  doors: Door[]
  drawers: Drawer[]
  hardware: Hardware[]
  /** 文字说明 / 标注，用于说明各部分名称或用途 */
  annotations: Annotation[]
  /** 用户手动删除的自动生成部件 id；重算尺寸/参数时不会重新出现 */
  removedIds?: string[]
  visible: boolean
  locked: boolean
  /**
   * 自由拼装区（工作台）：不按规则生成任何板件，只承载用户自由添加/摆放的板件、五金、标注等；
   * 全局只创建一个，作为「像画画一样用板件自己拼」的容器。
   */
  freeform?: boolean
}

export interface ProjectSettings {
  boardThickness: number
  backThickness: number
  doorThickness: number
  doorGap: number
  toeKickHeight: number
  snap: number
  gridVisible: boolean
  dimensionsVisible: boolean
}

export interface AISettings {
  endpoint: string
  model: string
  apiKey: string
  enabled: boolean
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  cabinets: Cabinet[]
  materials: Material[]
  settings: ProjectSettings
  ai: AISettings
}

export interface ProjectMeta {
  id: string
  name: string
  updatedAt: number
  cabinetCount: number
}

export type ViewMode = '3d' | 'front' | 'side' | 'top' | 'structure' | 'outline'
/** select=点选/拖动手柄缩放，move=移动，rotate=旋转，openclose=点门板/抽屉开关，add=点内部加层板/隔板，cut=划直线切割板件 */
export type ToolMode = 'select' | 'move' | 'rotate' | 'openclose' | 'add' | 'cut'
/** 点击选择目标：part=选中单个板件/门板/抽屉/五金，whole=选中整个柜体 */
export type SelectScope = 'part' | 'whole'
/** 加板工具添加的板件类型：shelf=层板/水平木板，divider=竖板/竖隔板，board=背景板/大立板 */
export type AddBoardKind = 'shelf' | 'divider' | 'board'
