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
  | 'concave'
  | 'trapezoid'
  | 'bevel'
  | 'arc'
  | 'polygon'
  | 'slopedTop'
  | 'irregular'
  | 'custom'

/** 轮廓边类型：直线 / 圆弧 / 二次曲线 */
export type ContourEdgeKind = 'line' | 'arc' | 'curve'

/** 轮廓边参数：描述从节点 i 到节点 i+1（闭合回到 0）的边；缺省为直线 */
export interface ContourSeg {
  type?: ContourEdgeKind
  /** 圆弧弧高（mm）：正值向边前进方向的右侧（逆时针轮廓的外侧）凸出，负值内凹 */
  bulge?: number
  /** 二次贝塞尔曲线的控制点偏移（mm，相对弦中点） */
  ctrl?: Vec2
}

/** 参数化轮廓数据：outline 存节点，contour.segs 存每条边的曲线参数（与节点等长） */
export interface ContourData {
  segs: ContourSeg[]
  /** 轮廓是否闭合（柜体轮廓始终按闭合处理；仅记录编辑状态） */
  closed?: boolean
}

/** 需要人工确认/调整的零件说明（无法完全自动生成的特殊结构） */
export interface ManualNote {
  id: string
  name: string
  reason: string
}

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
  | 'arcPanel'
  | 'cornerBrace'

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
  | 'wallBasket'
  | 'towelBar'
  | 'hookRail'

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
  /** 异形轮廓每条边的曲线参数（与 shapePoints 等长；缺省直线），用于输出真实弧长/曲线参数 */
  shapeSegs?: ContourSeg[]
  /** 板件上的通透开孔（与 shapePoints 同坐标系，相对板件中心 mm）；用于笔触圆孔/异形镂空分块 */
  holes?: Vec2[][]
  extrudeAxis?: 'x' | 'y' | 'z'
  /** 挤出长度（mm）；缺省用板件厚度。弧形立板/斜顶板用方向轴与长度表达 */
  extrudeLength?: number
  /** 用户通过手写笔/鼠标拖动等方式手动改过尺寸/位置/旋转：重算柜体时保持该修改 */
  customized?: boolean
  /** 生产计算：指定板材规格（BoardSpec.id）；为空时按厚度/材质自动匹配 */
  boardId?: string
  /** 生产计算：四边封边覆盖（值为 EdgeBandSpec.id；null 表示不封边；未设置的边按板件类型默认规则） */
  edges?: Partial<Record<EdgeName, string | null>>
  /** 弧形板参数：弦长 / 弧高 / 半径 / 弧长 / 是否内凹 */
  arcInfo?: { chord: number; bulge: number; radius: number; arcLength: number; concave?: boolean }
  /** 需要人工调整的说明（异形特殊结构） */
  manualNote?: string
  trace?: Trace
}

/** 门板开口 / 镂空：坐标相对门板中心（mm），X 向右、Y 向上（正面视图）；弧形门板暂不支持平面开口 */
export interface DoorOpening {
  id: string
  /** circle=圆形开孔；rect=矩形开孔（可圆角）；contour=随门板轮廓内缩镂空（异形/斜边门板玻璃窗） */
  kind: 'circle' | 'rect' | 'contour'
  /** 用途名称：玻璃窗 / 通风口 / 造型镂空等 */
  name?: string
  cx: number
  cy: number
  /** 圆形半径 / 轮廓镂空四周内缩量（mm） */
  r?: number
  /** 矩形开口宽/高（mm） */
  w?: number
  h?: number
  /** 圆角半径（mm） */
  corner?: number
  /** 开口处理：hole=通透镂空；glass=镶嵌玻璃；same=同色衬板/造型 */
  fill?: 'hole' | 'glass' | 'same'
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
  /** 门板覆盖方式（全盖/半盖/内嵌/平齐）：由门板计算写入 */
  cover?: DoorCover
  /** 铰链数量参考（按门高/门重计算） */
  hingeCount?: number
  /** 异形门板轮廓（相对门板中心，mm），配合 extrudeAxis/extrudeLength 生成真实异形门板 */
  shapePoints?: Vec2[]
  shapeSegs?: ContourSeg[]
  extrudeAxis?: 'x' | 'y' | 'z'
  extrudeLength?: number
  /** 门板轮廓是否为弧形（用于异形推拉/弧形门说明） */
  curved?: boolean
  /** 门板开口 / 镂空（玻璃窗、通风口、造型镂空） */
  openings?: DoorOpening[]
  /** 手动改过尺寸/位置：重算时保持 */
  customized?: boolean
  /** 开启方式：left/right=左右平开；up=上翻；down=下翻；slide=推拉 */
  openDir?: 'left' | 'right' | 'up' | 'down' | 'slide'
  /** 玻璃门（透明玻璃门板，不是不透明门板） */
  glass?: boolean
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
  /** 手动改过位置/尺寸/旋转：重算柜体（含参数化结构）时保持 */
  customized?: boolean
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

/* ===================== 自由画柜（画线成柜） ===================== */

/** 分区功能：auto=自动识别；door=平开门；doubleDoor=对开门；drawer=抽屉；hanging=挂衣区；shelf=层板格；niche=展示格（灯带）；shoe=鞋架；open=开放格 */
export type SketchModule = 'auto' | 'door' | 'doubleDoor' | 'drawer' | 'pullOut' | 'hanging' | 'shelf' | 'niche' | 'shoe' | 'open'

/**
 * 一笔分区线（世界坐标 mm，X 向右、Y 向上，原点在柜体左下角）：
 * dir='h' 表示水平线 y=pos，贯穿 x∈[a,b]；dir='v' 表示竖直线 x=pos，贯穿 y∈[a,b]。
 * 每条线在绘制时自动撑满所在分区；后续在区间内继续细分时，同一条线可同时切分多个子格。
 */
export interface SketchLine {
  id: string
  dir: 'h' | 'v'
  pos: number
  a: number
  b: number
  /** 按笔触长度绘制的局部线（不贯穿整格，不切分格子，但会生成对应长度的隔板/层板） */
  free?: boolean
}

/** 分区附加选项：柜门开启方式与是否玻璃门 */
export interface SketchCellOpts {
  openDir?: 'left' | 'right' | 'up' | 'down' | 'slide'
  glass?: boolean
}

/** 自由画柜草图：外框尺寸 + 分区线 + 用户手动指定的分区功能 + 材质与板厚 */
export interface SketchLayout {
  width: number
  height: number
  depth: number
  lines: SketchLine[]
  /** 按分区几何 key 记录用户手动指定的功能（覆盖自动识别）；除内置 SketchModule 外也允许自定义标识文字 */
  overrides?: Record<string, string>
  /** 按分区几何 key 记录柜门开启方式 / 玻璃门 */
  cellOpts?: Record<string, SketchCellOpts>
  boardThickness?: number
  doorThickness?: number
  doorGap?: number
  /** 柜体（板材）材质 */
  materialId?: string
  /** 门板 / 抽屉面板材质 */
  doorMaterialId?: string
}

/** 手绘结构部件（笔触画金属置衣架 / 猫爬架）：坐标为画布立面 mm（X 向右，Y 向上，原点左下角） */
export interface DrawnUnit {
  id: string
  /** upright=立柱 shelf=网格层板 rod=挂衣杆 post=剑麻柱 platform=跳台 house=猫窝 ladder=爬梯 hammock=吊床 bridge=跳桥 */
  kind: 'upright' | 'shelf' | 'rod' | 'post' | 'platform' | 'house' | 'ladder' | 'hammock' | 'bridge'
  x1: number
  y1: number
  x2: number
  y2: number
  /** 可选手动覆盖尺寸（mm）：w=宽 / h=高 / d=深 */
  w?: number
  h?: number
  d?: number
}

/** 手绘结构草图：笔触识别出的部件 + 画布尺寸与自动匹配参数；重算时由引擎生成真实可编辑五金 */
export interface DrawnStructure {
  mode: 'metal' | 'cat'
  width: number
  height: number
  depth: number
  units: DrawnUnit[]
  /** 金属=立柱截面；猫爬架=剑麻柱直径 */
  postSize?: number
  /** 金属=层板/挂衣杆默认深度（mm） */
  shelfDepth?: number
  /** 猫爬架=跳台/平台默认深度（mm） */
  platformSize?: number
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
  /** 参数化轮廓（节点在 outline，每条边的圆弧/曲线参数在 contour.segs；缺省全部为直线） */
  contour?: ContourData
  /** 异形轮廓的绘制方向：front=柜体正面、top=俯视占地、side=柜体侧面（缺省 front） */
  outlineDir?: 'front' | 'top' | 'side'
  /** 重算输出的待人工调整零件提示（只读，由计算引擎生成） */
  manualNotes?: ManualNote[]
  /** 异形参数：arm=臂厚, bevel=切角, bulge=弧度, slope=斜顶落差 等 */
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
  /** 自由画柜草图：存在时柜体的板件/门板/抽屉完全由草图生成，重算时原样保留，可在「自由画柜」里重新编辑 */
  sketch?: SketchLayout
  /** 手绘结构：笔触画金属置换区 / 猫爬架，生成真实五金并可持续编辑 */
  drawn?: DrawnStructure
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
  /** 专业板件生产计算配置（板材/封边/孔位/连接/余量/排版）；旧工程缺省时自动补全 */
  production?: ProductionSettings
  settings: ProjectSettings
  ai: AISettings
}

export interface ProjectMeta {
  id: string
  name: string
  updatedAt: number
  cabinetCount: number
}

/* ===================== 专业板件生产计算（第二阶段） ===================== */

/** 板件四条边：front=前边（面向观察者一侧的下边? 统一按板件正面坐标：front=下边/近端，back=上边/远端，left=左边，right=右边） */
export type EdgeName = 'front' | 'back' | 'left' | 'right'

/** 门板覆盖方式：全盖 / 半盖 / 内嵌 / 平齐安装 */
export type DoorCover = 'full' | 'half' | 'inset' | 'flush'

/** 板件连接方式：三合一 / 木榫 / 螺丝 / 角码 */
export type ConnectionType = 'cam' | 'dowel' | 'screw' | 'bracket'

/** 封边带规格 */
export interface EdgeBandSpec {
  id: string
  name: string
  /** 材质：ABS / PVC / 三聚氰胺 / 实木 / 铝合金 */
  material: string
  /** 封边厚度 mm（如 0.8 / 1.0 / 2.0） */
  thickness: number
  /** 封边宽度 mm（如 22） */
  width: number
  color?: string
}

/** 板材规格（大板规格 + 材质颜色纹理 + 默认封边 + 单价） */
export interface BoardSpec {
  id: string
  name: string
  /** 基材：颗粒板 / 多层板 / 密度板 / 生态板 / 实木 / 欧松板 等 */
  material: string
  color: string
  thickness: number
  /** 大板长度 mm（默认 2440） */
  length: number
  /** 大板宽度 mm（默认 1220） */
  width: number
  /** 纹理方向：length=纹理沿长度 / width=纹理沿宽度 / none=无纹理方向 */
  grainDir: 'length' | 'width' | 'none'
  /** 该板材默认封边带 id */
  edgeBandId?: string
  /** 每张大板参考单价（元） */
  pricePerSheet?: number
}

/** 加工余量规则（mm） */
export interface AllowanceRules {
  /** 开料余量：每边额外留量（后续修边/铣型去除） */
  cut: number
  /** 封边补偿系数（封边厚度 × 系数；0=不补偿，1=按封边厚补偿开料尺寸） */
  edge: number
  /** 开槽余量：槽宽/槽深补偿 */
  groove: number
  /** 铣型余量：每边铣型留量 */
  milling: number
  /** 安装间隙：板件之间默认安装留缝 */
  install: number
}

/** 铰链孔位/数量规则（mm） */
export interface HingeRules {
  /** 铰链杯孔径（标准 35） */
  cupDiameter: number
  /** 铰链杯孔深（标准 13） */
  cupDepth: number
  /** 杯孔中心距门板侧边距离（标准 22.5，范围 3~8 由底座决定） */
  edgeDistance: number
  /** 底座固定孔中心距侧板前沿距离（标准 37） */
  plateOffset: number
  /** 底座两孔间距（标准 32 系统） */
  holeSpacing: number
  /** 适用门板最小/最大厚度 */
  minThickness: number
  maxThickness: number
}

export interface SlideRules {
  /** 滑轨固定孔直径（标准 5） */
  holeDiameter: number
  /** 最前孔距侧板前沿距离 */
  frontOffset: number
  /** 每侧固定孔数量 */
  holesPerSide: number
  /** 孔间距 */
  spacing: number
  /** 最后孔距侧板后沿最小距离（不足时减少孔数） */
  rearOffset: number
}

export interface BackGrooveRules {
  enabled: boolean
  /** 槽宽（背板厚 + 余量） */
  width: number
  /** 槽深 */
  depth: number
  /** 槽中心距板件后沿距离 */
  fromBack: number
}

export interface ShelfPinRules {
  diameter: number
  depth: number
  /** 32mm 系统孔间距 */
  pitch: number
  /** 距前后沿距离 */
  fromFront: number
  fromBack: number
}

export interface NestingRules {
  sheetLength: number
  sheetWidth: number
  /** 锯缝宽度 */
  kerf: number
  /** 板件间距（除锯缝外额外留缝） */
  spacing: number
  /** 大板四边修边量 */
  trim: number
  allowRotate: boolean
  /** 是否按纹理方向限制旋转 */
  respectGrain: boolean
}

/** 加工特征类型 */
export type MachiningType =
  | 'hingeCup' | 'hingePlate' | 'slideHole' | 'hardwareHole' | 'handleHole'
  | 'backGroove' | 'groove' | 'roundHole' | 'slot' | 'notch' | 'chamfer'
  | 'shelfPin' | 'cam' | 'dowel' | 'screw' | 'bracket' | 'cutout'

/**
 * 加工特征（孔位/槽/缺口等）。坐标以板件「成品正面」左下角为原点：
 * x 沿板件正面宽度方向（0..成品长），y 沿高度方向（0..成品宽），单位 mm。
 */
export interface MachiningFeature {
  id: string
  panelId: string
  type: MachiningType
  name: string
  x: number
  y: number
  /** 圆孔径 / 槽宽 / 缺口宽 */
  diameter?: number
  depth?: number
  /** 槽/长孔/缺口长度 */
  length?: number
  /** 槽/缺口 宽（未给时用 diameter） */
  width?: number
  /** 方向角度（度，0=沿 x 轴） */
  angle?: number
  /** 关联对象 id（门板 / 抽屉 / 五金实例 / 相邻板件） */
  refId?: string
  note?: string
  /** 用户自定义添加 */
  custom?: boolean
}

/** 项目级专业生产配置 */
export interface ProductionSettings {
  /** 基础模式 / 高级模式 */
  mode: 'basic' | 'advanced'
  boards: BoardSpec[]
  defaultBoardId: string
  edgeBands: EdgeBandSpec[]
  defaultEdgeBandId: string
  allowances: AllowanceRules
  doorCover: DoorCover
  connection: ConnectionType
  hinge: HingeRules
  slide: SlideRules
  backGroove: BackGrooveRules
  shelfPin: ShelfPinRules
  sheet: NestingRules
  /** 用户自定义加工特征（按板件 id 分组，叠加在规则生成特征之上） */
  customFeatures?: Record<string, MachiningFeature[]>
  /** 被用户删除（停用）的规则生成特征 id */
  disabledFeatures?: string[]
  /** 用户对规则生成特征的修改（如移动位置/改孔径） */
  featureEdits?: Record<string, Partial<MachiningFeature>>
  /** 工艺数据可信度：reference=参考规则（默认）；production=用户已按实际设备工艺标定 */
  ruleConfidence?: 'reference' | 'production'
}

export type ViewMode = '3d' | 'front' | 'side' | 'side-right' | 'top' | 'structure' | 'outline'
/** select=点选/拖动手柄缩放，move=移动，rotate=旋转，openclose=点门板/抽屉开关，add=点内部加层板/隔板，cut=划直线切割板件 */
export type ToolMode = 'select' | 'move' | 'rotate' | 'openclose' | 'add' | 'cut'
/** 点击选择目标：part=选中单个板件/门板/抽屉/五金，whole=选中整个柜体 */
export type SelectScope = 'part' | 'whole'
/** 加板工具添加的板件类型：shelf=层板/水平木板，divider=竖板/竖隔板，board=背景板/大立板 */
export type AddBoardKind = 'shelf' | 'divider' | 'board' | 'wall'
