import type { CabinetCategory, CabinetShape, HardwareType, StructureSpec } from '../types'

export interface CatalogItem {
  category: CabinetCategory
  name: string
  subtitle: string
  icon: string
  width: number
  height: number
  depth: number
  shape: CabinetShape
  ruleId: string
  shelfCount: number
  dividerCount: number
  drawerCount: number
  hardware: HardwareType[]
  materialId: string
  structure?: StructureSpec
}

export const CATALOG: CatalogItem[] = [
  { category: 'wardrobe', name: '衣柜', subtitle: '平开门 / 挂衣区', icon: 'Shirt', width: 1800, height: 2400, depth: 600, shape: 'oneLine', ruleId: 'wardrobe', shelfCount: 3, dividerCount: 1, drawerCount: 2, hardware: ['hangerRod', 'ledStrip'], materialId: 'white' },
  { category: 'cloakroom', name: '衣帽间', subtitle: 'L 型 / U 型布局', icon: 'Sparkles', width: 2400, height: 2400, depth: 600, shape: 'L', ruleId: 'wardrobe', shelfCount: 4, dividerCount: 2, drawerCount: 2, hardware: ['hangerRod', 'ledStrip', 'rotatingHanger'], materialId: 'lightWood' },
  { category: 'kitchenBase', name: '厨房地柜', subtitle: '含踢脚 / 缓冲抽屉', icon: 'CookingPot', width: 1200, height: 800, depth: 600, shape: 'oneLine', ruleId: 'kitchen', shelfCount: 0, dividerCount: 0, drawerCount: 2, hardware: ['bowlBasket', 'toeKickLine'], materialId: 'gray' },
  { category: 'kitchenWall', name: '厨房吊柜', subtitle: '上翻门 / 灯带', icon: 'Kitchen', width: 1200, height: 700, depth: 350, shape: 'oneLine', ruleId: 'standard', shelfCount: 2, dividerCount: 1, drawerCount: 0, hardware: ['ledStrip'], materialId: 'white' },
  { category: 'tallCabinet', name: '高柜', subtitle: '高柜拉篮 / 通顶', icon: 'Refrigerator', width: 600, height: 2400, depth: 600, shape: 'oneLine', ruleId: 'standard', shelfCount: 4, dividerCount: 0, drawerCount: 1, hardware: ['tallBasket'], materialId: 'gray' },
  { category: 'sinkCabinet', name: '洗手池柜', subtitle: '预留水槽 / 龙头', icon: 'Droplets', width: 900, height: 800, depth: 600, shape: 'oneLine', ruleId: 'kitchen', shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: ['sink', 'faucet', 'toeKickLine'], materialId: 'white' },
  { category: 'bathroomCabinet', name: '浴室柜', subtitle: '台盆 / 镜柜', icon: 'Bath', width: 1000, height: 850, depth: 520, shape: 'oneLine', ruleId: 'kitchen', shelfCount: 1, dividerCount: 1, drawerCount: 1, hardware: ['washbasin', 'faucet'], materialId: 'lightWood' },
  { category: 'sideboard', name: '餐边柜', subtitle: '开放格 / 酒格', icon: 'Wine', width: 1800, height: 900, depth: 420, shape: 'oneLine', ruleId: 'standard', shelfCount: 2, dividerCount: 2, drawerCount: 2, hardware: ['ledStrip'], materialId: 'oak' },
  { category: 'shoeCabinet', name: '鞋柜', subtitle: '旋转鞋架 / 抽屉', icon: 'Footprints', width: 1200, height: 1200, depth: 400, shape: 'oneLine', ruleId: 'standard', shelfCount: 4, dividerCount: 0, drawerCount: 1, hardware: ['rotatingShoe'], materialId: 'white' },
  { category: 'tvCabinet', name: '电视柜', subtitle: '矮柜 / 插座预留', icon: 'Tv', width: 2400, height: 450, depth: 400, shape: 'oneLine', ruleId: 'standard', shelfCount: 1, dividerCount: 2, drawerCount: 2, hardware: ['socket', 'ledStrip'], materialId: 'walnut' },
  { category: 'balconyCabinet', name: '阳台柜', subtitle: '洗衣机伴侣', icon: 'Sun', width: 1500, height: 2400, depth: 600, shape: 'oneLine', ruleId: 'standard', shelfCount: 4, dividerCount: 1, drawerCount: 1, hardware: ['washbasin', 'hangerRod'], materialId: 'white' },
  { category: 'storage', name: '储物柜', subtitle: '大容量 / 多层板', icon: 'Boxes', width: 1200, height: 2000, depth: 500, shape: 'oneLine', ruleId: 'standard', shelfCount: 5, dividerCount: 0, drawerCount: 0, hardware: ['ledStrip'], materialId: 'lightWood' },
  { category: 'wineCabinet', name: '酒柜', subtitle: '玻璃门 / 灯带', icon: 'Wine', width: 900, height: 2000, depth: 400, shape: 'oneLine', ruleId: 'standard', shelfCount: 5, dividerCount: 1, drawerCount: 1, hardware: ['ledStrip'], materialId: 'darkWood' },
  { category: 'bookshelf', name: '书柜', subtitle: '开放格 / 梯步', icon: 'BookOpen', width: 1200, height: 2400, depth: 350, shape: 'oneLine', ruleId: 'standard', shelfCount: 6, dividerCount: 1, drawerCount: 0, hardware: ['ledStrip'], materialId: 'oak' },
  { category: 'displayCabinet', name: '展示柜', subtitle: '玻璃门 / 灯光', icon: 'Gem', width: 900, height: 1800, depth: 400, shape: 'oneLine', ruleId: 'standard', shelfCount: 4, dividerCount: 0, drawerCount: 0, hardware: ['ledStrip'], materialId: 'glass' },
  { category: 'tatami', name: '榻榻米柜', subtitle: '地台 / 上翻门', icon: 'LayoutPanelTop', width: 2000, height: 400, depth: 1800, shape: 'oneLine', ruleId: 'standard', shelfCount: 1, dividerCount: 3, drawerCount: 0, hardware: [], materialId: 'lightWood' },
  { category: 'stairCabinet', name: '楼梯柜', subtitle: '斜顶 / 异形', icon: 'TrendingUp', width: 900, height: 2200, depth: 500, shape: 'slopedTop', ruleId: 'standard', shelfCount: 3, dividerCount: 0, drawerCount: 1, hardware: [], materialId: 'oak' },
  { category: 'irregular', name: '异形柜', subtitle: '多边形 / 自定义轮廓', icon: 'Pentagon', width: 1400, height: 2200, depth: 550, shape: 'irregular', ruleId: 'standard', shelfCount: 3, dividerCount: 0, drawerCount: 0, hardware: [], materialId: 'gray' },
  { category: 'custom', name: '自定义柜体', subtitle: '从零开始设计', icon: 'PenTool', width: 1000, height: 2000, depth: 500, shape: 'oneLine', ruleId: 'custom', shelfCount: 3, dividerCount: 0, drawerCount: 1, hardware: [], materialId: 'white' },
  {
    category: 'catTree', name: '猫爬架', subtitle: '剑麻柱 / 跳台 / 猫窝 / 逗猫球', icon: 'Cat',
    width: 900, height: 2200, depth: 700, shape: 'oneLine', ruleId: 'catTree',
    shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: [], materialId: 'lightWood',
    structure: { type: 'catTree', params: { levels: 3, postSize: 90, platformSize: 420, house: 1, toys: 2, hammock: 0 } },
  },
  {
    category: 'catCastle', name: '猫城堡', subtitle: '多塔 / 跳桥 / 爬梯 / 吊床', icon: 'Castle',
    width: 1800, height: 2400, depth: 800, shape: 'oneLine', ruleId: 'catCastle',
    shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: [], materialId: 'oak',
    structure: { type: 'catCastle', params: { towers: 3, levels: 3, house: 2, postSize: 80, platformSize: 380, bridges: 1, hammock: 1 } },
  },
  {
    category: 'metalWardrobe', name: '金属支架衣柜', subtitle: '通天立柱 / 壁挂托臂 / 网格层板', icon: 'Grip',
    width: 1800, height: 2600, depth: 600, shape: 'oneLine', ruleId: 'metalFrame',
    shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: [], materialId: 'gray',
    structure: { type: 'metalFrame', params: { mount: 'both', uprights: 4, levels: 4, postSize: 35, shelfDepth: 450, hanger: 1 } },
  },
]

export const SHAPES: Array<{ id: CabinetShape; name: string; desc: string }> = [
  { id: 'oneLine', name: '一字型', desc: '标准矩形柜体' },
  { id: 'L', name: 'L 型柜体', desc: '双面转角布局' },
  { id: 'U', name: 'U 型柜体', desc: '三面围合布局' },
  { id: 'corner', name: '转角柜', desc: '转角连接专用' },
  { id: 'concave', name: '凹形柜', desc: '内凹多边形 · 凹角/多转折' },
  { id: 'trapezoid', name: '梯形柜', desc: '前窄/前宽 · 左右不对称' },
  { id: 'bevel', name: '斜角柜', desc: '单侧/双侧/多段斜角' },
  { id: 'arc', name: '弧形柜', desc: '外凸/内凹/半圆/1/4 圆/多段弧' },
  { id: 'polygon', name: '多边形柜', desc: '五/六/八边形 · 自定义边数' },
  { id: 'slopedTop', name: '斜顶柜', desc: '单侧/双侧/多段 · 按屋顶轮廓' },
  { id: 'irregular', name: '不规则异形', desc: '自由多边形（含不规则凹形）' },
  { id: 'custom', name: '自定义轮廓', desc: '异形轮廓编辑器 · 参数化节点/圆弧' },
]

export const HARDWARE_CATALOG: Array<{ type: HardwareType; name: string; group: string }> = [
  { type: 'basket', name: '普通拉篮', group: '抽拉组件' },
  { type: 'seasoningBasket', name: '调味拉篮', group: '抽拉组件' },
  { type: 'bowlBasket', name: '碗篮', group: '抽拉组件' },
  { type: 'clothBasket', name: '衣物拉篮', group: '抽拉组件' },
  { type: 'pantsRack', name: '裤架', group: '抽拉组件' },
  { type: 'pullOutShelf', name: '拉出式储物架', group: '抽拉组件' },
  { type: 'tallBasket', name: '高柜拉篮', group: '抽拉组件' },
  { type: 'carousel', name: '旋转转盘', group: '旋转五金' },
  { type: 'flyfish', name: '转角飞碟', group: '旋转五金' },
  { type: 'rotatingShoe', name: '旋转鞋架', group: '旋转五金' },
  { type: 'rotatingHanger', name: '旋转衣架', group: '旋转五金' },
  { type: 'hangerRod', name: '衣通', group: '其他' },
  { type: 'ledStrip', name: '灯带', group: '其他' },
  { type: 'hinge', name: '铰链', group: '其他' },
  { type: 'handle', name: '拉手', group: '其他' },
  { type: 'toeKickLine', name: '踢脚线', group: '其他' },
  { type: 'sink', name: '水槽', group: '其他' },
  { type: 'washbasin', name: '洗手盆', group: '其他' },
  { type: 'faucet', name: '龙头', group: '其他' },
  { type: 'socket', name: '插座预留位', group: '其他' },
  { type: 'wallBracket', name: '墙上固定托臂', group: '金属支架' },
  { type: 'floorUpright', name: '通天钢立柱', group: '金属支架' },
  { type: 'slottedUpright', name: '壁挂槽轨立柱', group: '金属支架' },
  { type: 'shelfBracket', name: '层板托架', group: '金属支架' },
  { type: 'railBracket', name: '挂衣杆支架', group: '金属支架' },
  { type: 'wireShelf', name: '网格层板', group: '金属支架' },
  { type: 'wallBasket', name: '墙上置物篮（洗漱用品）', group: '墙面收纳' },
  { type: 'towelBar', name: '毛巾杆', group: '墙面收纳' },
  { type: 'hookRail', name: '墙面挂钩排', group: '墙面收纳' },
  { type: 'catPost', name: '剑麻爬柱', group: '猫具组件' },
  { type: 'catPlatform', name: '猫跳台', group: '猫具组件' },
  { type: 'catHouse', name: '猫窝 / 城堡屋', group: '猫具组件' },
  { type: 'catHammock', name: '猫吊床', group: '猫具组件' },
  { type: 'catBridge', name: '猫跳桥', group: '猫具组件' },
  { type: 'catScratcher', name: '猫抓板', group: '猫具组件' },
  { type: 'catToy', name: '逗猫球', group: '猫具组件' },
  { type: 'catLadder', name: '猫爬梯', group: '猫具组件' },
]

export const CAT_HARDWARE = HARDWARE_CATALOG.filter((h) => h.group === '猫具组件')
export const METAL_HARDWARE = HARDWARE_CATALOG.filter((h) => h.group === '金属支架')
export const WALL_HARDWARE = HARDWARE_CATALOG.filter((h) => h.group === '墙面收纳')

export const DOOR_TYPES = [
  { id: 'leftHinge', name: '左开平开门' },
  { id: 'rightHinge', name: '右开平开门' },
  { id: 'double', name: '双开门' },
  { id: 'sliding', name: '推拉门' },
  { id: 'folding', name: '折叠门' },
  { id: 'liftUp', name: '上翻门' },
  { id: 'flipDown', name: '下翻门' },
  { id: 'glass', name: '玻璃门' },
  { id: 'open', name: '无门开放格' },
] as const

export const DRAWER_TYPES = [
  { id: 'standard', name: '普通抽屉' },
  { id: 'hidden', name: '隐藏抽屉' },
  { id: 'multi', name: '多层抽屉' },
  { id: 'tall', name: '高抽屉' },
] as const
