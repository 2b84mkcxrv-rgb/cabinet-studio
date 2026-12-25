import type {
  CabinetCategory, HardwareCategory, HardwareModelKey, HardwareProduct, HardwareType, SpecConfidence, SpecSource,
} from '../types'

/**
 * 五金参数库（默认产品）。
 * 尺寸单位均为 mm；`length`=宽(X)、`width`=深(Z)、`height`=高(Y)。
 * 数据来源严格区分：厂商公布(manufacturer/verified)、参考规格(estimated/reference)、估算(estimated/estimated)。
 * 默认库中的数值按行业常见规格整理，标记为“参考规格”；正式生产前请在「五金库 → 编辑」中改为厂家实测尺寸。
 */

export const HARDWARE_CATEGORY_LABELS: Record<HardwareCategory, string> = {
  drawer: '抽屉系统',
  kitchenBasket: '厨房拉篮',
  corner: '转角 / 旋转五金',
  wardrobe: '衣柜五金',
  door: '门板 / 开门五金',
  sink: '厨房水槽',
  basin: '卫生间台盆',
  faucet: '龙头',
}

export const SPEC_SOURCE_LABELS: Record<SpecSource, string> = {
  manufacturer: '厂商公布',
  user: '用户录入',
  estimated: '系统估算',
}

export const SPEC_CONFIDENCE_LABELS: Record<SpecConfidence, string> = {
  verified: '厂商实测',
  reference: '参考规格',
  estimated: '估算值',
}

/** 常用饰面（水槽 / 台盆 / 龙头 / 拉篮喷漆可共用） */
export const FINISH_OPTIONS: Array<{ id: string; name: string; color: string; metalness: number; roughness: number }> = [
  { id: 'brushed', name: '拉丝不锈钢', color: '#b8bcc0', metalness: 0.85, roughness: 0.28 },
  { id: 'chrome', name: '镜面镀铬', color: '#d9dcdf', metalness: 0.95, roughness: 0.08 },
  { id: 'nano', name: '纳米哑黑', color: '#2e3134', metalness: 0.45, roughness: 0.62 },
  { id: 'gunmetal', name: '枪灰', color: '#585d63', metalness: 0.7, roughness: 0.38 },
  { id: 'gold', name: '拉丝香槟金', color: '#c8ac76', metalness: 0.8, roughness: 0.3 },
  { id: 'roseGold', name: '玫瑰金', color: '#c79a86', metalness: 0.8, roughness: 0.3 },
  { id: 'ceramicWhite', name: '陶瓷亮白', color: '#f4f2ee', metalness: 0.02, roughness: 0.12 },
  { id: 'ceramicCream', name: '陶瓷奶白', color: '#ece3d2', metalness: 0.02, roughness: 0.16 },
  { id: 'matteGray', name: '岩石哑灰', color: '#8e8f90', metalness: 0.05, roughness: 0.72 },
  { id: 'quartzBlack', name: '石英黑', color: '#34363a', metalness: 0.08, roughness: 0.35 },
  { id: 'quartzWhite', name: '石英白', color: '#e8e6e0', metalness: 0.08, roughness: 0.3 },
  { id: 'green', name: '复古绿', color: '#4d6b5c', metalness: 0.05, roughness: 0.45 },
]

const CLR = (side = 5, top = 10, bottom = 10, back = 0, front = 0) => ({ side, top, bottom, back, front })

type Draft = Partial<HardwareProduct> & Pick<HardwareProduct, 'id' | 'name' | 'category' | 'subCategory' | 'model3d' | 'length' | 'height' | 'width'>

function P(d: Draft): HardwareProduct {
  const clr = d.clearance ?? CLR()
  const motion = d.motion ?? { type: 'fixed', axis: 'z', range: 0, direction: 1 }
  const installWidth = d.installWidth ?? d.length
  const installDepth = d.installDepth ?? d.width
  const installHeight = d.installHeight ?? d.height
  // 未显式给出“最小适配柜体”时，按安装尺寸 + 板厚(18/9) + 安装间隙推算（标注为参考规格）
  const base: HardwareProduct = {
    id: d.id,
    name: d.name,
    category: d.category,
    subCategory: d.subCategory,
    brand: d.brand ?? '通用',
    model: d.model ?? d.id.toUpperCase(),
    model3d: d.model3d,
    length: d.length,
    width: d.width,
    height: d.height,
    installWidth,
    installDepth,
    installHeight,
    minCabinetWidth: d.minCabinetWidth ?? Math.round(installWidth + 36 + clr.side * 2),
    minCabinetDepth: d.minCabinetDepth ?? Math.round(installDepth + 9 + clr.front + clr.back),
    minCabinetHeight: d.minCabinetHeight ?? Math.round(installHeight + 36 + clr.top + clr.bottom),
    clearance: clr,
    fixedPoints: d.fixedPoints ?? [[0, 0, 0]],
    motion,
    openDirection: d.openDirection ?? 'front',
    cabinetTypes: d.cabinetTypes ?? 'any',
    conditions: d.conditions ?? [],
    params: d.params ?? {},
    source: d.source ?? 'estimated',
    confidence: d.confidence ?? 'reference',
    note: d.note,
    builtin: true,
  }
  return { ...base, ...d, motion: d.motion ?? base.motion, clearance: clr, params: d.params ?? base.params }
}

function drawer(
  id: string, name: string, subCategory: string, size: [number, number, number],
  o: Partial<HardwareProduct> & { sideT?: number; bottomT?: number; slide?: number; soft?: boolean; ratio?: number; frontT?: number },
): HardwareProduct {
  const [L, H, D] = size
  return P({
    id, name, category: 'drawer', subCategory, model3d: 'drawer',
    length: L, height: H, width: D,
    installWidth: L + 26, installDepth: D + 20, installHeight: H + 10,
    minCabinetWidth: L + 90, minCabinetDepth: D + 50, minCabinetHeight: H + 70,
    clearance: CLR(13, 6, 6, 0, 0),
    motion: { type: 'slide', axis: 'z', range: Math.round(D * (o.ratio ?? 0.9)), direction: 1 },
    params: {
      frontThickness: o.frontT ?? 18, sideThickness: o.sideT ?? 12, bottomThickness: o.bottomT ?? 9,
      backThickness: 9, slideLength: o.slide ?? 450, softClose: o.soft ? 1 : 0, gap: 3,
      extensionRatio: o.ratio ?? 0.9, handle: 'bar',
    },
    conditions: ['需安装在无层板遮挡的抽屉位', '两侧需预留滑轨安装间隙'],
    ...o,
  })
}

export function createDefaultHardwareProducts(): HardwareProduct[] {
  const list: HardwareProduct[] = [
    // ───────── 抽屉系统 ─────────
    drawer('hw-drawer-wood', '普通木抽屉', '基础木抽', [420, 160, 450], { sideT: 15, bottomT: 9, slide: 400, ratio: 0.8 }),
    drawer('hw-drawer-hidden', '隐藏抽屉', '隐藏式内抽', [460, 140, 450], { slide: 400, ratio: 0.8, frontT: 16 }),
    drawer('hw-drawer-full', '全拉出抽屉', '全展滑轨', [580, 200, 500], { sideT: 12, bottomT: 9, slide: 500, ratio: 1 }),
    drawer('hw-drawer-half', '半拉出抽屉', '半展滑轨', [480, 180, 450], { slide: 400, ratio: 0.65 }),
    drawer('hw-drawer-softclose', '缓冲抽屉', '阻尼回弹', [520, 200, 500], { slide: 450, ratio: 0.95, soft: true }),
    drawer('hw-drawer-tall', '高抽屉', '深收纳', [520, 300, 500], { slide: 450, ratio: 0.95 }),
    drawer('hw-drawer-narrow', '窄抽屉', '窄柜适配', [260, 180, 450], { slide: 400, ratio: 0.9 }),
    drawer('hw-drawer-multi', '多层抽屉', '三层组合', [520, 120, 450], { slide: 400, ratio: 0.9 }),
    drawer('hw-drawer-inner', '内抽', '柜内抽屉', [460, 120, 420], { slide: 400, ratio: 0.85, frontT: 16 }),
    drawer('hw-drawer-corner', '转角抽屉', 'L 型转角', [800, 200, 500], { slide: 500, ratio: 0.9 }),
    // ───────── 厨房拉篮 ─────────
    P({
      id: 'hw-basket-base', name: '普通拉篮', category: 'kitchenBasket', subCategory: '地柜拉篮', model3d: 'basket',
      length: 500, height: 150, width: 450,
      installWidth: 500, installDepth: 450,
      minCabinetWidth: 560, minCabinetDepth: 500, minCabinetHeight: 300,
      motion: { type: 'pullOut', axis: 'z', range: 420, direction: 1 },
      params: { style: 'wire', barSpacing: 38, basketCount: 1, slideLength: 450, color: '#b8bcc0' },
      clearance: CLR(10, 20, 20, 0, 0),
    }),
    P({
      id: 'hw-basket-seasoning', name: '调味拉篮', category: 'kitchenBasket', subCategory: '窄柜拉篮', model3d: 'basket',
      length: 150, height: 580, width: 420,
      installWidth: 160, minCabinetWidth: 180, minCabinetDepth: 480, minCabinetHeight: 680,
      motion: { type: 'pullOut', axis: 'z', range: 380, direction: 1 },
      params: { style: 'bottle', barSpacing: 0, basketCount: 2, trayHeights: '170,240', slideLength: 400, color: '#b8bcc0' },
      clearance: CLR(8, 15, 15, 0, 0),
    }),
    P({
      id: 'hw-basket-narrow', name: '窄柜拉篮', category: 'kitchenBasket', subCategory: '窄柜拉篮', model3d: 'basket',
      length: 200, height: 150, width: 420,
      minCabinetWidth: 250, minCabinetDepth: 480, minCabinetHeight: 300,
      motion: { type: 'pullOut', axis: 'z', range: 380, direction: 1 },
      params: { style: 'wire', barSpacing: 35, basketCount: 1, slideLength: 400, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-basket-bowl', name: '碗碟拉篮', category: 'kitchenBasket', subCategory: '碗碟拉篮', model3d: 'basket',
      length: 700, height: 260, width: 450,
      minCabinetWidth: 800, minCabinetDepth: 500, minCabinetHeight: 420,
      motion: { type: 'pullOut', axis: 'z', range: 440, direction: 1 },
      params: { style: 'dish', barSpacing: 45, basketCount: 2, trayHeights: '110,150', railSpacing: 260, slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-basket-pot', name: '锅具拉篮', category: 'kitchenBasket', subCategory: '大容量拉篮', model3d: 'basket',
      length: 700, height: 220, width: 470,
      minCabinetWidth: 800, minCabinetDepth: 520, minCabinetHeight: 380,
      motion: { type: 'pullOut', axis: 'z', range: 440, direction: 1 },
      params: { style: 'pot', barSpacing: 70, basketCount: 1, slideLength: 450, color: '#b8bcc0' },
      clearance: CLR(10, 20, 30, 0, 0),
    }),
    P({
      id: 'hw-basket-multi', name: '多层拉篮', category: 'kitchenBasket', subCategory: '多层分储', model3d: 'basket',
      length: 650, height: 520, width: 450,
      minCabinetWidth: 760, minCabinetDepth: 500, minCabinetHeight: 650,
      motion: { type: 'pullOut', axis: 'z', range: 440, direction: 1 },
      params: { style: 'wire', barSpacing: 40, basketCount: 3, trayHeights: '150,150,150', slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-basket-tall', name: '高柜拉篮', category: 'kitchenBasket', subCategory: '高柜拉篮', model3d: 'basket',
      length: 260, height: 1600, width: 470,
      minCabinetWidth: 320, minCabinetDepth: 520, minCabinetHeight: 1750,
      motion: { type: 'pullOut', axis: 'z', range: 470, direction: 1 },
      params: { style: 'tall', barSpacing: 38, basketCount: 6, trayHeights: '220,220,220,220,220,220', slideLength: 500, color: '#b8bcc0' },
      clearance: CLR(12, 30, 40, 0, 0),
    }),
    P({
      id: 'hw-basket-side', name: '侧拉篮', category: 'kitchenBasket', subCategory: '侧边拉篮', model3d: 'basket',
      length: 150, height: 700, width: 430,
      minCabinetWidth: 200, minCabinetDepth: 480, minCabinetHeight: 800,
      motion: { type: 'pullOut', axis: 'z', range: 380, direction: 1 },
      params: { style: 'wire', barSpacing: 36, basketCount: 3, trayHeights: '200,200,200', slideLength: 400, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-basket-flat', name: '地柜拉篮', category: 'kitchenBasket', subCategory: '地柜拉篮', model3d: 'basket',
      length: 600, height: 160, width: 450,
      minCabinetWidth: 680, minCabinetDepth: 500, minCabinetHeight: 320,
      motion: { type: 'pullOut', axis: 'z', range: 430, direction: 1 },
      params: { style: 'flat', barSpacing: 60, basketCount: 1, slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-basket-sink', name: '水槽柜拉篮', category: 'kitchenBasket', subCategory: '水槽下方', model3d: 'basket',
      length: 560, height: 300, width: 420,
      minCabinetWidth: 650, minCabinetDepth: 500, minCabinetHeight: 500,
      motion: { type: 'pullOut', axis: 'z', range: 400, direction: 1 },
      params: { style: 'U', barSpacing: 45, basketCount: 2, trayHeights: '130,130', notchWidth: 200, slideLength: 450, color: '#b8bcc0' },
      conditions: ['避让下水管与净水器，需现场确认'],
    }),
    P({
      id: 'hw-basket-corner', name: '转角拉篮', category: 'kitchenBasket', subCategory: '转角拉篮', model3d: 'carousel',
      length: 760, height: 150, width: 480,
      minCabinetWidth: 860, minCabinetDepth: 520, minCabinetHeight: 320,
      motion: { type: 'rotate', axis: 'y', range: 90, direction: 1 },
      openDirection: 'both', cabinetTypes: ['kitchenBase', 'tallCabinet', 'sinkCabinet', 'custom', 'storage'],
      params: { trays: 2, angle: 90, shape: 'quarter', color: '#b8bcc0' },
      clearance: CLR(12, 20, 20, 0, 0),
    }),
    // ───────── 转角 / 旋转五金 ─────────
    P({
      id: 'hw-magic-corner', name: 'Magic Corner 魔术转角拉篮', category: 'corner', subCategory: '联动转角', model3d: 'magicCorner',
      length: 820, height: 600, width: 500,
      installWidth: 820, installDepth: 500, installHeight: 560,
      minCabinetWidth: 900, minCabinetDepth: 520, minCabinetHeight: 680,
      motion: { type: 'linkedPull', axis: 'z', range: 480, direction: 1, linkage: { lag: 0.45, swing: 320 } },
      openDirection: 'front', cabinetTypes: ['kitchenBase', 'sinkCabinet', 'tallCabinet', 'storage', 'custom'],
      fixedPoints: [[-430, 0, -240], [430, 0, -240], [0, 0, 240]],
      params: { mainWidth: 360, innerWidth: 360, trayCount: 2, trayHeight: 170, slideLength: 500, swing: 320, railGap: 90, color: '#b8bcc0' },
      conditions: ['需 900mm 以上转角柜 / 盲转角空间', '门板开启角度建议 ≥ 100°', '内篮与主篮为联动结构，请勿单独拆除连杆'],
      clearance: CLR(10, 20, 20, 0, 0),
    }),
    P({
      id: 'hw-carousel-270', name: '270° 旋转转盘', category: 'corner', subCategory: '转角转盘', model3d: 'carousel',
      length: 760, height: 180, width: 760,
      installWidth: 760, installDepth: 760,
      minCabinetWidth: 860, minCabinetDepth: 860, minCabinetHeight: 300,
      motion: { type: 'rotate', axis: 'y', range: 270, direction: 1 },
      openDirection: 'both', cabinetTypes: ['kitchenBase', 'sinkCabinet', 'storage', 'custom'],
      params: { trays: 2, angle: 270, shape: 'kidney', trayHeight: 160, shaftDiameter: 40, color: '#b8bcc0' },
      conditions: ['转角柜内净宽需 ≥ 860mm', '旋转半径 400mm，门板开口需避让'],
    }),
    P({
      id: 'hw-carousel-180', name: '180° 旋转架', category: 'corner', subCategory: '旋转层架', model3d: 'carousel',
      length: 560, height: 180, width: 500,
      minCabinetWidth: 640, minCabinetDepth: 560, minCabinetHeight: 300,
      motion: { type: 'rotate', axis: 'y', range: 180, direction: 1 },
      openDirection: 'both', cabinetTypes: ['kitchenBase', 'sinkCabinet', 'wardrobe', 'storage', 'custom'],
      params: { trays: 2, angle: 180, shape: 'semicircle', trayHeight: 170, shaftDiameter: 36, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-carousel-360', name: '360° 旋转转盘', category: 'corner', subCategory: '圆形转盘', model3d: 'carousel',
      length: 740, height: 150, width: 740,
      installWidth: 740, installDepth: 740,
      minCabinetWidth: 820, minCabinetDepth: 820, minCabinetHeight: 280,
      motion: { type: 'rotate', axis: 'y', range: 360, direction: 1 },
      openDirection: 'both', cabinetTypes: ['kitchenBase', 'sinkCabinet', 'storage', 'custom'],
      params: { trays: 2, angle: 360, shape: 'round', trayHeight: 150, shaftDiameter: 40, color: '#b8bcc0' },
      conditions: ['柜内净宽 / 净深需 ≥ 800mm'],
    }),
    P({
      id: 'hw-flyfish', name: '转角飞碟架', category: 'corner', subCategory: '飞碟转角', model3d: 'flyfish',
      length: 840, height: 380, width: 500,
      installWidth: 840, installDepth: 500,
      minCabinetWidth: 900, minCabinetDepth: 550, minCabinetHeight: 650,
      motion: { type: 'rotate', axis: 'y', range: 90, direction: -1 },
      openDirection: 'front', cabinetTypes: ['kitchenBase', 'sinkCabinet', 'storage', 'custom'],
      params: { trays: 2, trayHeight: 30, angle: 90, swingOut: 120, color: '#b8bcc0' },
      conditions: ['转角处净宽 ≥ 900mm；门板开启角度建议 ≥ 100°'],
    }),
    P({
      id: 'hw-corner-linked', name: '转角联动拉篮', category: 'corner', subCategory: '联动转角', model3d: 'magicCorner',
      length: 800, height: 560, width: 500,
      minCabinetWidth: 850, minCabinetDepth: 500, minCabinetHeight: 660,
      motion: { type: 'linkedPull', axis: 'z', range: 440, direction: 1, linkage: { lag: 0.5, swing: 280 } },
      openDirection: 'front', cabinetTypes: ['kitchenBase', 'sinkCabinet', 'storage', 'custom'],
      params: { mainWidth: 330, innerWidth: 330, trayCount: 2, trayHeight: 160, slideLength: 450, swing: 280, railGap: 80, color: '#b8bcc0' },
      conditions: ['需要转角空间≥850mm；内篮联动摆出时会占用相邻柜门前方空间'],
    }),
    P({
      id: 'hw-rotating-shoe', name: '旋转鞋架', category: 'corner', subCategory: '鞋柜旋转架', model3d: 'rotatingShoe',
      length: 430, height: 1040, width: 320,
      installWidth: 430, installDepth: 320, installHeight: 1040,
      minCabinetWidth: 520, minCabinetDepth: 400, minCabinetHeight: 1200,
      motion: { type: 'rotate', axis: 'y', range: 180, direction: 1 },
      openDirection: 'both', cabinetTypes: ['shoeCabinet', 'wardrobe', 'storage', 'custom', 'balconyCabinet'],
      params: { shelves: 6, shelfTilt: 12, shaftDiameter: 45, color: '#b8bcc0' },
      conditions: ['净高需 ≥ 1200mm；两侧需各留旋转间隙'],
    }),
    P({
      id: 'hw-rotating-hanger', name: '旋转衣架', category: 'corner', subCategory: '转角衣柜', model3d: 'rotatingHanger',
      length: 560, height: 1000, width: 540,
      installWidth: 560, installDepth: 520,
      minCabinetWidth: 760, minCabinetDepth: 560, minCabinetHeight: 1750,
      motion: { type: 'rotate', axis: 'y', range: 180, direction: 1 },
      openDirection: 'both', cabinetTypes: ['wardrobe', 'cloakroom', 'storage', 'custom'],
      params: { arms: 4, armLength: 250, hangerLevels: 2, shaftDiameter: 40, color: '#b8bcc0' },
      conditions: ['柜内净宽 ≥ 760mm、净深 ≥ 540mm；旋转直径 700mm'],
    }),
    // ───────── 衣柜五金 ─────────
    P({
      id: 'hw-hanger-rod', name: '衣通', category: 'wardrobe', subCategory: '挂衣杆', model3d: 'hangerRod',
      length: 900, height: 25, width: 25, installWidth: 0, installDepth: 40,
      minCabinetWidth: 350, minCabinetDepth: 300, minCabinetHeight: 100,
      openDirection: 'none', cabinetTypes: ['wardrobe', 'cloakroom', 'storage', 'balconyCabinet', 'custom'],
      params: { diameter: 25, material: 'aluminum', wallThickness: 1.2 },
      fixedPoints: [[-440, 0, 0], [440, 0, 0]],
      conditions: ['安装高度建议距柜顶 40~80mm；跨度超过 900mm 需中间加托'],
    }),
    P({
      id: 'hw-lift-hanger', name: '升降衣架', category: 'wardrobe', subCategory: '下拉挂衣', model3d: 'liftHanger',
      length: 860, height: 520, width: 460,
      minCabinetWidth: 900, minCabinetDepth: 500, minCabinetHeight: 1600,
      motion: { type: 'lift', axis: 'y', range: 320, direction: -1 },
      openDirection: 'down', cabinetTypes: ['wardrobe', 'cloakroom', 'storage', 'custom'],
      params: { armDrop: 320, hangerBars: 2, rodDiameter: 22, color: '#b8bcc0' },
      conditions: ['顶部需预留 520mm 安装高度；下拉行程 320mm，下方净空需 ≥ 1200mm'],
    }),
    P({
      id: 'hw-pants-pullout', name: '抽拉裤架', category: 'wardrobe', subCategory: '裤架', model3d: 'pulloutRack',
      length: 700, height: 70, width: 460,
      minCabinetWidth: 740, minCabinetDepth: 500, minCabinetHeight: 200,
      motion: { type: 'pullOut', axis: 'z', range: 420, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'storage', 'custom'],
      params: { rods: 8, rodSpacing: 75, style: 'pants', slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-pants-rotating', name: '旋转裤架', category: 'wardrobe', subCategory: '旋转裤架', model3d: 'rotatingHanger',
      length: 560, height: 900, width: 480,
      installWidth: 560, installDepth: 480,
      minCabinetWidth: 660, minCabinetDepth: 560, minCabinetHeight: 1100,
      motion: { type: 'rotate', axis: 'y', range: 360, direction: 1 },
      openDirection: 'both', cabinetTypes: ['wardrobe', 'cloakroom', 'custom'],
      params: { arms: 3, armLength: 300, hangerLevels: 2, style: 'pants', rodDiameter: 22, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-tie-rack', name: '领带架', category: 'wardrobe', subCategory: '配饰架', model3d: 'pulloutRack',
      length: 400, height: 60, width: 450,
      minCabinetWidth: 460, minCabinetDepth: 480, minCabinetHeight: 180,
      motion: { type: 'pullOut', axis: 'z', range: 360, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'custom'],
      params: { rods: 6, rodSpacing: 60, style: 'tie', slideLength: 400, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-shoe-pullout', name: '抽拉鞋架', category: 'wardrobe', subCategory: '鞋架', model3d: 'pulloutRack',
      length: 650, height: 320, width: 450,
      minCabinetWidth: 700, minCabinetDepth: 480, minCabinetHeight: 380,
      motion: { type: 'pullOut', axis: 'z', range: 430, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'shoeCabinet', 'storage', 'custom'],
      params: { shelves: 3, shelfSpacing: 110, style: 'shoe', slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-pullout-basket', name: '抽拉收纳篮', category: 'wardrobe', subCategory: '网篮', model3d: 'pulloutRack',
      length: 600, height: 180, width: 450,
      minCabinetWidth: 660, minCabinetDepth: 480, minCabinetHeight: 280,
      motion: { type: 'pullOut', axis: 'z', range: 430, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'storage', 'custom'],
      params: { shelves: 1, style: 'basket', slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-jewelry-box', name: '首饰收纳盒', category: 'wardrobe', subCategory: '抽屉内盒', model3d: 'pulloutRack',
      length: 400, height: 90, width: 350,
      minCabinetWidth: 460, minCabinetDepth: 420, minCabinetHeight: 180,
      motion: { type: 'pullOut', axis: 'z', range: 300, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'custom'],
      params: { shelves: 1, style: 'box', dividers: 6, slideLength: 350, color: '#7c5a3a' },
    }),
    P({
      id: 'hw-clothes-rack', name: '衣物拉出架', category: 'wardrobe', subCategory: '拉衣架', model3d: 'pulloutRack',
      length: 800, height: 150, width: 460,
      minCabinetWidth: 850, minCabinetDepth: 500, minCabinetHeight: 250,
      motion: { type: 'pullOut', axis: 'z', range: 450, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'custom'],
      params: { shelves: 1, style: 'clothes', rodDiameter: 20, slideLength: 450, color: '#b8bcc0' },
    }),
    P({
      id: 'hw-wardrobe-multishelf', name: '多层储物架', category: 'wardrobe', subCategory: '多层拉出架', model3d: 'pulloutRack',
      length: 640, height: 480, width: 450,
      minCabinetWidth: 700, minCabinetDepth: 480, minCabinetHeight: 560,
      motion: { type: 'pullOut', axis: 'z', range: 430, direction: 1 },
      openDirection: 'front', cabinetTypes: ['wardrobe', 'cloakroom', 'storage', 'custom'],
      params: { shelves: 4, shelfSpacing: 110, style: 'shelf', slideLength: 450, color: '#b8bcc0' },
    }),
    // ───────── 门板 / 开门五金 ─────────
    P({
      id: 'hw-hinge-standard', name: '普通铰链', category: 'door', subCategory: '直臂铰链', model3d: 'hinge',
      length: 70, height: 35, width: 16, installWidth: 35, installDepth: 52, installHeight: 70,
      minCabinetWidth: 200, minCabinetDepth: 80, minCabinetHeight: 200,
      motion: { type: 'swing', axis: 'y', range: 100, direction: 1 },
      openDirection: 'left', cabinetTypes: 'any',
      params: { cupDiameter: 35, cupDepth: 12, doorThicknessMin: 15, doorThicknessMax: 22, angle: 100, overlay: 'full', color: '#b8bcc0' },
      conditions: ['门板厚度 15~22mm', '每个门板建议 2 个（高度 > 1500mm 用 3 个）'],
    }),
    P({
      id: 'hw-hinge-softclose', name: '阻尼铰链', category: 'door', subCategory: '直臂阻尼', model3d: 'hinge',
      length: 72, height: 35, width: 16, installWidth: 35, installDepth: 55, installHeight: 72,
      minCabinetWidth: 200, minCabinetDepth: 80, minCabinetHeight: 200,
      motion: { type: 'swing', axis: 'y', range: 110, direction: 1 },
      openDirection: 'left', cabinetTypes: 'any',
      params: { cupDiameter: 35, cupDepth: 13, doorThicknessMin: 16, doorThicknessMax: 22, angle: 110, overlay: 'full', damping: 1, color: '#b8bcc0' },
      conditions: ['门板厚度 16~22mm', '带液压缓冲，需预留阻尼器位置'],
    }),
    P({
      id: 'hw-hinge-wide', name: '大角度铰链', category: 'door', subCategory: '170° 铰链', model3d: 'hinge',
      length: 76, height: 35, width: 18, installWidth: 35, installDepth: 60, installHeight: 76,
      minCabinetWidth: 250, minCabinetDepth: 80, minCabinetHeight: 200,
      motion: { type: 'swing', axis: 'y', range: 165, direction: 1 },
      openDirection: 'both', cabinetTypes: 'any',
      params: { cupDiameter: 35, cupDepth: 13, doorThicknessMin: 16, doorThicknessMax: 22, angle: 165, overlay: 'full', color: '#b8bcc0' },
      conditions: ['需转角 / 开放柜等可大角度开启的空间'],
    }),
    P({
      id: 'hw-lift-support', name: '上翻支撑', category: 'door', subCategory: '上翻门气撑', model3d: 'liftSupport',
      length: 250, height: 60, width: 45, installWidth: 250, installDepth: 70, installHeight: 60,
      minCabinetWidth: 300, minCabinetDepth: 150, minCabinetHeight: 250,
      motion: { type: 'swing', axis: 'x', range: 90, direction: 1 },
      openDirection: 'up', cabinetTypes: 'any',
      params: { liftAngle: 90, doorWidthMax: 1200, doorHeightMax: 800, color: '#b8bcc0' },
      conditions: ['适用上翻门：门宽 ≤ 1200mm、门高 ≤ 800mm', '需左右成对安装'],
    }),
    P({
      id: 'hw-flip-support', name: '下翻支撑', category: 'door', subCategory: '下翻门支撑', model3d: 'flipSupport',
      length: 220, height: 55, width: 40, installWidth: 220, installDepth: 65, installHeight: 55,
      minCabinetWidth: 300, minCabinetDepth: 150, minCabinetHeight: 250,
      motion: { type: 'swing', axis: 'x', range: 90, direction: -1 },
      openDirection: 'down', cabinetTypes: 'any',
      params: { flipAngle: 90, doorWidthMax: 1000, doorHeightMax: 600, color: '#b8bcc0' },
      conditions: ['适用下翻门（如榻榻米、台面翻板）'],
    }),
    P({
      id: 'hw-folding-hinge', name: '折叠门连接件', category: 'door', subCategory: '折叠门铰链', model3d: 'foldingHinge',
      length: 110, height: 40, width: 30, installWidth: 110, installDepth: 50, installHeight: 40,
      minCabinetWidth: 400, minCabinetDepth: 120, minCabinetHeight: 300,
      motion: { type: 'swing', axis: 'y', range: 90, direction: 1 },
      openDirection: 'both', cabinetTypes: 'any',
      params: { foldAngle: 90, doorThicknessMin: 16, doorThicknessMax: 20, color: '#b8bcc0' },
      conditions: ['折叠门需配合上下轨道与中间铰链使用'],
    }),
    P({
      id: 'hw-sliding-track', name: '推拉门滑轨', category: 'door', subCategory: '吊轨 / 地轨', model3d: 'slidingTrack',
      length: 1800, height: 35, width: 60, installWidth: 0, installDepth: 80, installHeight: 60,
      minCabinetWidth: 900, minCabinetDepth: 120, minCabinetHeight: 300,
      motion: { type: 'slide', axis: 'x', range: 800, direction: 1 },
      openDirection: 'both', cabinetTypes: 'any',
      params: { trackType: 'top', trackLength: 1800, doorThicknessMax: 40, loadedWeightMax: 80, color: '#b8bcc0' },
      conditions: ['需按柜宽配置滑轨长度；建议每扇门 2 组滑轮'],
    }),
    P({
      id: 'hw-linked-door', name: '联动门五金', category: 'door', subCategory: '联动拉门', model3d: 'linkedDoor',
      length: 160, height: 50, width: 35, installWidth: 160, installDepth: 60, installHeight: 50,
      minCabinetWidth: 600, minCabinetDepth: 120, minCabinetHeight: 300,
      motion: { type: 'slide', axis: 'x', range: 500, direction: 1, linkage: { lag: 0.5, swing: 0 } },
      openDirection: 'both', cabinetTypes: 'any',
      params: { doors: 2, syncTravel: 0.5, color: '#b8bcc0' },
      conditions: ['两扇联动门需成对调节；门缝建议 3mm'],
    }),
    // ───────── 厨房水槽（含材质 / 颜色 / 内胆尺寸） ─────────
    P({
      id: 'hw-sink-single', name: '厨房单槽 · 304 不锈钢', category: 'sink', subCategory: '台上 / 台下通用', model3d: 'sink',
      length: 580, height: 210, width: 460, installWidth: 540, installDepth: 420, installHeight: 210,
      minCabinetWidth: 650, minCabinetDepth: 500, minCabinetHeight: 500,
      openDirection: 'none', cabinetTypes: ['sinkCabinet', 'kitchenBase', 'custom', 'storage'],
      params: {
        bowls: 1, bowlWidth: 500, bowlDepth: 400, bowlHeight: 200, rimWidth: 40, cornerRadius: 28,
        drainDiameter: 114, faucetHoles: 1, install: 'top', finish: 'brushed', color: '#b8bcc0',
      },
      fixedPoints: [[-240, 0, 0], [240, 0, 0]],
      conditions: ['柜体净宽需 ≥ 650mm，台下盆需台面开孔 540×420mm', '下方需避让下水与净水设备'],
      note: '内胆尺寸可在参数编辑器中调整；饰面颜色在属性面板切换',
    }),
    P({
      id: 'hw-sink-double', name: '厨房双槽 · 304 不锈钢', category: 'sink', subCategory: '双槽', model3d: 'sink',
      length: 820, height: 220, width: 460, installWidth: 780, installDepth: 420, installHeight: 220,
      minCabinetWidth: 900, minCabinetDepth: 500, minCabinetHeight: 500,
      openDirection: 'none', cabinetTypes: ['sinkCabinet', 'kitchenBase', 'custom'],
      params: {
        bowls: 2, bowlWidth: 360, bowlDepth: 400, bowlHeight: 210, rimWidth: 40, cornerRadius: 28,
        drainDiameter: 114, faucetHoles: 1, install: 'top', finish: 'brushed', color: '#b8bcc0',
      },
      fixedPoints: [[-340, 0, 0], [340, 0, 0]],
      conditions: ['柜体净宽需 ≥ 900mm'],
    }),
    P({
      id: 'hw-sink-undermount', name: '厨房台下盆 · 纳米涂层', category: 'sink', subCategory: '台下安装', model3d: 'sink',
      length: 620, height: 200, width: 450, installWidth: 580, installDepth: 410, installHeight: 200,
      minCabinetWidth: 680, minCabinetDepth: 500, minCabinetHeight: 500,
      openDirection: 'none', cabinetTypes: ['sinkCabinet', 'kitchenBase', 'custom'],
      params: {
        bowls: 1, bowlWidth: 540, bowlDepth: 390, bowlHeight: 190, rimWidth: 20, cornerRadius: 24,
        drainDiameter: 114, faucetHoles: 1, install: 'undermount', finish: 'nano', color: '#2e3134',
      },
      conditions: ['台下盆需配合台面加工；台面开孔 580×410mm'],
    }),
    P({
      id: 'hw-sink-apron', name: '陶瓷农舍水槽', category: 'sink', subCategory: '前裙式陶瓷', model3d: 'sink',
      length: 760, height: 230, width: 560, installWidth: 720, installDepth: 520, installHeight: 230,
      minCabinetWidth: 820, minCabinetDepth: 600, minCabinetHeight: 520,
      openDirection: 'none', cabinetTypes: ['sinkCabinet', 'kitchenBase', 'custom'],
      params: {
        bowls: 1, bowlWidth: 620, bowlDepth: 440, bowlHeight: 220, rimWidth: 55, cornerRadius: 40,
        drainDiameter: 114, faucetHoles: 1, install: 'top', finish: 'ceramicWhite', color: '#f4f2ee',
      },
      conditions: ['需 560mm 以上台面深度，前方为外露裙边'],
    }),
    P({
      id: 'hw-sink-quartz', name: '花岗岩复合水槽', category: 'sink', subCategory: '石英石色', model3d: 'sink',
      length: 560, height: 220, width: 460, installWidth: 520, installDepth: 420, installHeight: 220,
      minCabinetWidth: 640, minCabinetDepth: 500, minCabinetHeight: 520,
      openDirection: 'none', cabinetTypes: ['sinkCabinet', 'kitchenBase', 'custom'],
      params: {
        bowls: 1, bowlWidth: 480, bowlDepth: 400, bowlHeight: 210, rimWidth: 40, cornerRadius: 18,
        drainDiameter: 114, faucetHoles: 1, install: 'top', finish: 'quartzBlack', color: '#34363a',
      },
      fixedPoints: [[-220, 0, 0], [220, 0, 0]],
    }),
    // ───────── 卫生间台盆（含形状 / 安装 / 饰面颜色） ─────────
    P({
      id: 'hw-basin-counter', name: '台上陶瓷盆', category: 'basin', subCategory: '台上盆', model3d: 'basin',
      length: 520, height: 150, width: 420, installWidth: 480, installDepth: 380, installHeight: 150,
      minCabinetWidth: 560, minCabinetDepth: 480, minCabinetHeight: 600,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'balconyCabinet', 'custom', 'sinkCabinet'],
      params: {
        shape: 'oval', bowlWidth: 430, bowlDepth: 340, bowlHeight: 120, rimWidth: 25, overflow: 1,
        faucetHoles: 1, install: 'countertop', finish: 'ceramicWhite', color: '#f4f2ee',
      },
      conditions: ['台面需预留开孔 480×380mm（台上盆）', '建议龙头孔距 200mm 以上'],
    }),
    P({
      id: 'hw-basin-undermount', name: '台下陶瓷盆', category: 'basin', subCategory: '台下盆', model3d: 'basin',
      length: 560, height: 190, width: 410, installWidth: 520, installDepth: 370, installHeight: 190,
      minCabinetWidth: 600, minCabinetDepth: 460, minCabinetHeight: 600,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'balconyCabinet', 'custom'],
      params: {
        shape: 'rect', bowlWidth: 500, bowlDepth: 340, bowlHeight: 180, rimWidth: 20, overflow: 1,
        faucetHoles: 1, install: 'undermount', finish: 'ceramicWhite', color: '#f4f2ee',
      },
      conditions: ['台面开孔 520×370mm，孔边需打磨封边'],
    }),
    P({
      id: 'hw-basin-integrated', name: '一体式台盆', category: 'basin', subCategory: '台面一体', model3d: 'basin',
      length: 800, height: 160, width: 480, installWidth: 760, installDepth: 440, installHeight: 160,
      minCabinetWidth: 840, minCabinetDepth: 520, minCabinetHeight: 600,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'custom'],
      params: {
        shape: 'rect', bowlWidth: 560, bowlDepth: 360, bowlHeight: 130, rimWidth: 35, overflow: 1,
        faucetHoles: 1, install: 'integrated', finish: 'ceramicCream', color: '#ece3d2',
      },
      conditions: ['整块台面与盆一体，需按柜宽定制'],
    }),
    P({
      id: 'hw-basin-wall', name: '挂墙式薄边台盆', category: 'basin', subCategory: '挂墙 / 半嵌', model3d: 'basin',
      length: 460, height: 130, width: 360, installWidth: 420, installDepth: 320, installHeight: 130,
      minCabinetWidth: 500, minCabinetDepth: 420, minCabinetHeight: 500,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'custom'],
      params: {
        shape: 'round', bowlWidth: 380, bowlDepth: 290, bowlHeight: 110, rimWidth: 22, overflow: 1,
        faucetHoles: 1, install: 'wall', finish: 'ceramicWhite', color: '#f4f2ee',
      },
      conditions: ['需墙体承重或加装支架；冷热水管暗埋'],
    }),
    P({
      id: 'hw-basin-vessel', name: '方形台上艺术盆', category: 'basin', subCategory: '台上盆', model3d: 'basin',
      length: 480, height: 140, width: 380, installWidth: 440, installDepth: 340, installHeight: 140,
      minCabinetWidth: 520, minCabinetDepth: 440, minCabinetHeight: 600,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'custom'],
      params: {
        shape: 'rect', bowlWidth: 390, bowlDepth: 290, bowlHeight: 110, rimWidth: 24, overflow: 0,
        faucetHoles: 0, install: 'countertop', finish: 'matteGray', color: '#8e8f90',
      },
      conditions: ['台上艺术盆可选台面龙头或墙出水龙头'],
    }),
    // ───────── 龙头 ─────────
    P({
      id: 'hw-faucet-kitchen', name: '厨房抽拉龙头', category: 'faucet', subCategory: '厨房龙头', model3d: 'faucet',
      length: 60, height: 420, width: 230, installWidth: 60, installDepth: 230, installHeight: 420,
      minCabinetWidth: 300, minCabinetDepth: 260, minCabinetHeight: 300,
      openDirection: 'none', cabinetTypes: ['sinkCabinet', 'kitchenBase', 'custom'],
      params: { spoutReach: 210, spoutHeight: 200, baseDiameter: 54, holeDiameter: 35, mount: 'deck', spray: 1, finish: 'brushed', color: '#b8bcc0' },
      fixedPoints: [[0, 0, 0]],
      conditions: ['台面开孔 Ø35mm；冷热水预留距台面 450~550mm'],
    }),
    P({
      id: 'hw-faucet-basin', name: '面盆单孔龙头', category: 'faucet', subCategory: '面盆龙头', model3d: 'faucet',
      length: 50, height: 180, width: 160, installWidth: 50, installDepth: 160, installHeight: 180,
      minCabinetWidth: 250, minCabinetDepth: 200, minCabinetHeight: 250,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'balconyCabinet', 'custom'],
      params: { spoutReach: 120, spoutHeight: 90, baseDiameter: 46, holeDiameter: 35, mount: 'deck', spray: 0, finish: 'chrome', color: '#d9dcdf' },
      fixedPoints: [[0, 0, 0]],
      conditions: ['台面开孔 Ø35mm；建议龙头中心距台盆后沿 50~80mm'],
    }),
    P({
      id: 'hw-faucet-wall', name: '入墙式面盆龙头', category: 'faucet', subCategory: '墙出水', model3d: 'faucet',
      length: 40, height: 150, width: 210, installWidth: 40, installDepth: 210, installHeight: 150,
      minCabinetWidth: 300, minCabinetDepth: 240, minCabinetHeight: 300,
      openDirection: 'none', cabinetTypes: ['bathroomCabinet', 'custom'],
      params: { spoutReach: 190, spoutHeight: 80, baseDiameter: 52, holeDiameter: 0, mount: 'wall', spray: 0, finish: 'gold', color: '#c8ac76' },
      conditions: ['需墙体预埋阀芯，出墙距离 190mm'],
    }),
  ]
  return list.map((item) => ({ ...item, clearance: { ...item.clearance }, motion: { ...item.motion, linkage: item.motion.linkage ? { ...item.motion.linkage } : undefined }, params: { ...item.params }, fixedPoints: item.fixedPoints.map((p) => [...p] as [number, number, number]) }))
}

/** 旧版基础五金按钮 → 默认参数化产品（无对应产品时继续用传统基础五金） */
export const LEGACY_HARDWARE_PRODUCT: Partial<Record<HardwareType, string>> = {
  basket: 'hw-basket-base',
  seasoningBasket: 'hw-basket-seasoning',
  bowlBasket: 'hw-basket-bowl',
  clothBasket: 'hw-pullout-basket',
  pantsRack: 'hw-pants-pullout',
  pullOutShelf: 'hw-wardrobe-multishelf',
  tallBasket: 'hw-basket-tall',
  carousel: 'hw-carousel-360',
  flyfish: 'hw-flyfish',
  rotatingShoe: 'hw-rotating-shoe',
  rotatingHanger: 'hw-rotating-hanger',
  hangerRod: 'hw-hanger-rod',
  hinge: 'hw-hinge-softclose',
  sink: 'hw-sink-single',
  washbasin: 'hw-basin-undermount',
  faucet: 'hw-faucet-kitchen',
}

/** 产品类别排序（用于五金库分组展示） */
export const HARDWARE_CATEGORY_ORDER: HardwareCategory[] = ['drawer', 'kitchenBasket', 'corner', 'wardrobe', 'door', 'sink', 'basin', 'faucet']

/** 产品适用的柜体类别 → 中文说明 */
export const CABINET_CATEGORY_LABELS: Partial<Record<CabinetCategory, string>> = {
  kitchenBase: '厨房地柜', kitchenWall: '厨房吊柜', tallCabinet: '高柜', sinkCabinet: '水槽柜',
  bathroomCabinet: '浴室柜', wardrobe: '衣柜', cloakroom: '衣帽间', shoeCabinet: '鞋柜', storage: '储物柜',
  sideboard: '餐边柜', tvCabinet: '电视柜', balconyCabinet: '阳台柜', custom: '自定义柜',
}

export function findHardwareProduct(products: HardwareProduct[] | undefined, id: string | undefined): HardwareProduct | undefined {
  if (!id) return undefined
  return products?.find((p) => p.id === id)
}

/** 按产品参数解析饰面（颜色 / 金属度 / 粗糙度），实例覆盖优先 */
export function resolveFinish(product: HardwareProduct | undefined, override?: { color?: string; metalness?: number; roughness?: number }) {
  const finishId = String(product?.params?.finish ?? 'brushed')
  const preset = FINISH_OPTIONS.find((f) => f.id === finishId)
  const paramColor = typeof product?.params?.color === 'string' ? product.params.color : undefined
  return {
    color: override?.color ?? paramColor ?? preset?.color ?? '#b8bcc0',
    metalness: override?.metalness ?? (preset ? (finishId.startsWith('ceramic') || finishId.startsWith('quartz') || finishId === 'matteGray' || finishId === 'green' ? preset.metalness : preset.metalness) : 0.7),
    roughness: override?.roughness ?? preset?.roughness ?? 0.35,
    finishId,
  }
}

export const MODEL3D_LABELS: Record<HardwareModelKey, string> = {
  drawer: '抽屉（侧板/底板/背板/抽面/滑轨）',
  basket: '网篮 / 拉篮（框架 + 网格 + 导轨）',
  magicCorner: '魔术转角联动拉篮',
  carousel: '旋转转盘（轴 + 底座 + 托盘）',
  flyfish: '转角飞碟架',
  rotatingShoe: '旋转鞋架',
  rotatingHanger: '旋转衣架 / 裤架',
  pulloutRack: '抽拉架（裤架/鞋架/网篮）',
  liftHanger: '升降衣架（连杆 + 横杆）',
  hangerRod: '衣通',
  sink: '厨房水槽',
  basin: '卫生间台盆',
  faucet: '龙头',
  hinge: '铰链',
  slide: '滑轨',
  liftSupport: '上翻支撑',
  flipSupport: '下翻支撑',
  foldingHinge: '折叠门连接件',
  slidingTrack: '推拉门滑轨',
  linkedDoor: '联动门五金',
}
