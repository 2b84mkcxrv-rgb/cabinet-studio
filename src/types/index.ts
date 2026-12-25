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

export type HardwareMotionType = 'pullOut' | 'slide' | 'linkedPull' | 'rotate' | 'lift' | 'swing' | 'fixed'

/** 五金运动学：开启方式、行程与联动关系（长度 mm，角度 °） */
export interface HardwareMotion {
  type: HardwareMotionType
  axis: 'x' | 'y' | 'z'
  /** 直线行程(mm) 或 旋转角度(°) */
  range: number
  /** 开启方向：1=正向(拉出向柜前/顺时针)，-1=反向 */
  direction: 1 | -1
  /** 联动件（如魔术转角内篮）：lag=随主件移动的滞后系数，swing=向侧面摆出距离(mm) */
  linkage?: { lag: number; swing: number }
}

/** 五金产品来源：厂商公布 / 用户录入 / 系统估算 */
export type SpecSource = 'manufacturer' | 'user' | 'estimated'
/** 数据可信度：厂商实测 / 参考规格 / 估算 */
export type SpecConfidence = 'verified' | 'reference' | 'estimated'

export type HardwareCategory = 'drawer' | 'kitchenBasket' | 'corner' | 'wardrobe' | 'door' | 'sink' | 'basin' | 'faucet'

/** 3D 参数化模型类型（每种模型都有真实外形结构与活动部件，不是简单长方体） */
export type HardwareModelKey =
  | 'drawer'
  | 'basket'
  | 'magicCorner'
  | 'carousel'
  | 'flyfish'
  | 'rotatingShoe'
  | 'rotatingHanger'
  | 'pulloutRack'
  | 'liftHanger'
  | 'hangerRod'
  | 'sink'
  | 'basin'
  | 'faucet'
  | 'hinge'
  | 'slide'
  | 'liftSupport'
  | 'flipSupport'
  | 'foldingHinge'
  | 'slidingTrack'
  | 'linkedDoor'

/** 参数化五金产品（统一数据结构，可被添加进柜体或自由拼装区） */
export interface HardwareProduct {
  id: string
  name: string
  category: HardwareCategory
  subCategory: string
  brand: string
  model: string
  /** 3D 参数化模型 */
  model3d: HardwareModelKey
  /** 外形尺寸（mm）：length=宽(X)，width=深(Z)，height=高(Y) */
  length: number
  width: number
  height: number
  /** 实际安装尺寸（mm），安装所需占用空间 */
  installWidth: number
  installDepth: number
  installHeight: number
  /** 最小适配柜体尺寸（mm） */
  minCabinetWidth: number
  minCabinetDepth: number
  minCabinetHeight: number
  /** 安装间隙（mm） */
  clearance: { side: number; top: number; bottom: number; back: number; front: number }
  /** 固定安装点（相对安装原点 [左/中/右, 底, 后/中/前] 的局部坐标 mm） */
  fixedPoints: Vec3[]
  motion: HardwareMotion
  openDirection: 'left' | 'right' | 'up' | 'down' | 'front' | 'both' | 'none'
  /** 适用柜体类型（'any' 表示任意） */
  cabinetTypes: CabinetCategory[] | 'any'
  /** 安装条件 / 限制说明 */
  conditions: string[]
  /** 结构参数：抽屉侧板厚/底板厚/滑轨长、水槽盆数/内胆、饰面颜色等 */
  params: Record<string, number | string>
  source: SpecSource
  confidence: SpecConfidence
  note?: string
  /** 是否为默认库内置产品 */
  builtin?: boolean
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
  /** 关联的参数化五金产品 id；为空时按传统基础五金渲染 */
  productId?: string
  /** 饰面覆盖（水槽/台盆/龙头/拉篮等）：颜色、金属度、粗糙度；为空时使用产品/材质默认值 */
  color?: string
  roughness?: number
  metalness?: number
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
  /** 参数化抽屉产品 id（为空时按自动生成板件渲染） */
  productId?: string
  /** 侧板厚 / 底板厚 / 背板厚 / 安装间隙（mm） */
  sideThickness?: number
  bottomThickness?: number
  backThickness?: number
  gap?: number
  /** 滑轨长度（mm） */
  slideLength?: number
  /** 饰面颜色覆盖 */
  color?: string
  /** 手动改过尺寸/位置：重算时保持 */
  customized?: boolean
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
  /** 五金产品库（默认产品 + 用户新增/修改，可导入导出 JSON） */
  hardwareProducts?: HardwareProduct[]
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
