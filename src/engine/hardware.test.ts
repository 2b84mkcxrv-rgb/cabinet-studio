import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet, createFreeform } from '../data/factory'
import { createDefaultHardwareProducts, findHardwareProduct, LEGACY_HARDWARE_PRODUCT } from '../data/hardwareProducts'
import { calculateCabinet } from './calc'
import {
  buildDrawerFromProduct, buildHardwareInstance, cabinetInterior, checkHardwareFit, findDrawerSlot, hardwareOpenRatio,
  hardwareOpenTarget, importHardwareProductsJson, magicCornerLinkage, normalizeHardwareProducts, serializeHardwareProducts,
  sinkCutout, validateHardwareProduct,
} from './hardware'
import type { Cabinet, CabinetCategory, Drawer, Hardware, HardwareProduct, Panel } from '../types'

const products = createDefaultHardwareProducts()
const byId = (id: string): HardwareProduct => {
  const p = products.find((x) => x.id === id)
  if (!p) throw new Error(`missing product ${id}`)
  return p
}

function makeCab(category: CabinetCategory, patch: Partial<Cabinet> = {}): Cabinet {
  const item = CATALOG.find((c) => c.category === category)
  if (!item) throw new Error(`missing catalog ${category}`)
  return calculateCabinet({ ...createCabinet(item), ...patch })
}

const emptyCtx = (cab: Cabinet) => ({ hardware: [], drawers: cab.drawers, panels: cab.panels, doors: cab.doors })

describe('五金产品库（默认）', () => {
  it('覆盖抽屉 / 厨房拉篮 / 转角旋转 / 衣柜 / 门板五金 / 水槽 / 台盆 / 龙头的全部要求型号', () => {
    const names = products.map((p) => p.name).join('|')
    const required = [
      // 抽屉
      '普通木抽屉', '隐藏抽屉', '全拉出抽屉', '半拉出抽屉', '缓冲抽屉', '高抽屉', '窄抽屉', '多层抽屉', '内抽', '转角抽屉',
      // 厨房拉篮
      '调味拉篮', '窄柜拉篮', '碗碟拉篮', '锅具拉篮', '多层拉篮', '高柜拉篮', '侧拉篮', '地柜拉篮', '水槽柜拉篮', '转角拉篮',
      // 转角旋转
      'Magic Corner', '270° 旋转转盘', '180° 旋转架', '360° 旋转转盘', '转角飞碟架', '转角联动拉篮', '旋转鞋架', '旋转衣架',
      // 衣柜
      '衣通', '升降衣架', '抽拉裤架', '旋转裤架', '领带架', '抽拉鞋架', '抽拉收纳篮', '首饰收纳盒', '衣物拉出架', '多层储物架',
      // 门板五金
      '普通铰链', '阻尼铰链', '大角度铰链', '上翻支撑', '下翻支撑', '折叠门连接件', '推拉门滑轨', '联动门五金',
      // 水池
      '厨房单槽', '厨房双槽', '厨房台下盆', '花岗岩复合水槽', '台上陶瓷盆', '台下陶瓷盆', '一体式台盆', '挂墙式薄边台盆', '龙头',
    ]
    for (const r of required) expect(names, `缺少型号：${r}`).toContain(r)
    for (const cat of ['drawer', 'kitchenBasket', 'corner', 'wardrobe', 'door', 'sink', 'basin', 'faucet'] as const) {
      expect(products.filter((p) => p.category === cat).length, `分类 ${cat} 型号不足`).toBeGreaterThanOrEqual(3)
    }
  })

  it('每个产品字段完整、来源/可信度合法、最小柜体尺寸不小于安装尺寸', () => {
    for (const p of products) {
      expect(p.id && p.name && p.brand && p.model, p.id).toBeTruthy()
      expect(['manufacturer', 'user', 'estimated']).toContain(p.source)
      expect(['verified', 'reference', 'estimated']).toContain(p.confidence)
      expect(p.length).toBeGreaterThan(0)
      expect(p.width).toBeGreaterThan(0)
      expect(p.height).toBeGreaterThan(0)
      expect(p.installWidth).toBeGreaterThanOrEqual(0)
      expect(p.installDepth).toBeGreaterThan(0)
      expect(p.installHeight).toBeGreaterThan(0)
      expect(p.minCabinetWidth).toBeGreaterThanOrEqual(p.installWidth)
      expect(p.minCabinetDepth).toBeGreaterThanOrEqual(p.installDepth)
      if (p.category !== 'faucet') expect(p.minCabinetHeight).toBeGreaterThanOrEqual(p.installHeight)
      expect(Array.isArray(p.fixedPoints) && p.fixedPoints.length > 0, `${p.id} fixedPoints`).toBe(true)
      expect(Number.isFinite(p.motion.range) && p.motion.range >= 0, `${p.id} motion.range`).toBe(true)
      expect(Array.isArray(p.conditions), `${p.id} conditions`).toBe(true)
      expect(p.cabinetTypes === 'any' || Array.isArray(p.cabinetTypes)).toBe(true)
      expect(typeof p.params, `${p.id} params`).toBe('object')
      // 尺寸未验证的默认库必须明确标为参考/估算，不能伪装成厂商实测
      if (p.source === 'manufacturer') expect(p.confidence).not.toBe('estimated')
      else expect(['reference', 'estimated']).toContain(p.confidence)
    }
  })

  it('产品存在结构差异（不是所有拉篮 / 转盘共用一套参数）', () => {
    const baskets = products.filter((p) => p.category === 'kitchenBasket')
    const styles = new Set(baskets.map((p) => `${p.model3d}|${p.params.style}|${p.length}x${p.height}`))
    expect(styles.size).toBeGreaterThanOrEqual(8)
    const corners = products.filter((p) => p.category === 'corner')
    expect(new Set(corners.map((p) => p.model3d)).size).toBeGreaterThanOrEqual(3)
    const magic = byId('hw-magic-corner')
    expect(magic.motion.type).toBe('linkedPull')
    expect(magic.motion.linkage?.swing).toBeGreaterThan(100)
  })

  it('旧版基础五金类型都有对应参数化产品', () => {
    for (const [type, pid] of Object.entries(LEGACY_HARDWARE_PRODUCT)) {
      expect(findHardwareProduct(products, pid), `${type} -> ${pid}`).toBeTruthy()
    }
  })
})

describe('五金适配检查', () => {
  it('厨房拉篮：适配 1200 地柜；窄柜报宽度不足并给出数值原因', () => {
    const cab = makeCab('kitchenBase', { drawerCount: 0 })
    const ok = checkHardwareFit(byId('hw-basket-base'), cab, emptyCtx(cab))
    expect(ok.ok).toBe(true)
    expect(ok.placement?.position[0]).toBe(600)

    const narrow = makeCab('kitchenBase', { width: 450, drawerCount: 0 })
    const fail = checkHardwareFit(byId('hw-basket-base'), narrow, emptyCtx(narrow))
    expect(fail.ok).toBe(false)
    const err = fail.errors.find((e) => e.code === 'width')
    expect(err?.message).toContain('450')
    expect(err?.message).toContain('560')
  })

  it('水槽：深度不足报错；水槽柜适配并生成开孔尺寸', () => {
    const shallow = makeCab('kitchenWall') // 1200×700×350
    const fail = checkHardwareFit(byId('hw-sink-single'), shallow, emptyCtx(shallow))
    expect(fail.ok).toBe(false)
    expect(fail.errors.some((e) => e.code === 'depth')).toBe(true)

    const sinkCab = makeCab('sinkCabinet', { hardware: [] })
    const ok = checkHardwareFit(byId('hw-sink-single'), sinkCab, emptyCtx(sinkCab))
    expect(ok.ok).toBe(true)
    const cut = sinkCutout(byId('hw-sink-single'))
    expect(cut.width).toBe(524)
    expect(cut.depth).toBe(424)
    expect(cut.bowls).toHaveLength(1)
    const dbl = sinkCutout(byId('hw-sink-double'))
    expect(dbl.bowls).toHaveLength(2)
    expect(dbl.bowls[0].x).toBeLessThan(0)
    expect(dbl.bowls[1].x).toBeGreaterThan(0)
    expect(dbl.width).toBeGreaterThan(700)
  })

  it('抽屉：自动避开已有抽屉找空档；层板太多无空档时报 slot 错误；竖隔板冲突报错', () => {
    const cab = makeCab('kitchenBase') // 带 2 个自动抽屉
    const fit = checkHardwareFit(byId('hw-drawer-softclose'), cab, emptyCtx(cab))
    expect(fit.ok).toBe(true)
    expect(fit.placement?.drawer).toBeTruthy()
    // 新抽屉应位于已有自动抽屉的上方
    const topAuto = Math.max(...cab.drawers.map((d) => d.position[1] + d.size[1] / 2))
    expect(fit.placement!.position[1] - fit.placement!.size[1] / 2).toBeGreaterThan(topAuto)

    const crowded = makeCab('custom', { width: 900, height: 1200, depth: 500, shelfCount: 10, drawerCount: 0, dividerCount: 0, hardware: [] })
    const blocked = checkHardwareFit(byId('hw-drawer-softclose'), crowded, emptyCtx(crowded))
    expect(blocked.ok).toBe(false)
    expect(blocked.errors.some((e) => e.code === 'slot')).toBe(true)

    const divided = makeCab('custom', { width: 1000, height: 1600, depth: 500, shelfCount: 0, drawerCount: 0, dividerCount: 1, hardware: [] })
    const divFail = checkHardwareFit(byId('hw-drawer-softclose'), divided, emptyCtx(divided))
    expect(divFail.ok).toBe(false)
    expect(divFail.errors.some((e) => e.code === 'collision-panel' && e.message.includes('竖隔板'))).toBe(true)
  })

  it('层板冲突：高柜拉篮遇到多层板时报错，空隙足够时适配', () => {
    const tall = makeCab('tallCabinet', { drawerCount: 0, hardware: [] }) // 600×2400×600, 4 层板
    const fail = checkHardwareFit(byId('hw-basket-tall'), tall, emptyCtx(tall))
    expect(fail.ok).toBe(false)
    expect(fail.errors.some((e) => e.code === 'collision-panel')).toBe(true)
    const noShelf = makeCab('tallCabinet', { shelfCount: 0, drawerCount: 0, hardware: [] })
    const ok = checkHardwareFit(byId('hw-basket-tall'), noShelf, emptyCtx(noShelf))
    expect(ok.ok).toBe(true)
  })

  it('自动避让空档；无处可装时报重叠 / 拉出路径碰撞错误', () => {
    const cab = makeCab('kitchenBase', { drawerCount: 0, hardware: [] })
    const p = byId('hw-basket-base')
    const first = checkHardwareFit(p, cab, emptyCtx(cab))
    expect(first.ok).toBe(true)
    const placed: Hardware = buildHardwareInstance(p, first.placement!, 'h1')
    // 再装一个同型号拉篮：自动上移避让已装拉篮
    const ctx = { hardware: [placed], drawers: [], panels: cab.panels, doors: cab.doors }
    const second = checkHardwareFit(p, cab, ctx)
    expect(second.ok).toBe(true)
    expect(second.placement!.position[1] - second.placement!.size[1] / 2).toBeGreaterThanOrEqual(placed.position[1] + placed.size[1] / 2)
    // 矮柜没有第二层空间：拒绝并说明与已安装拉篮重叠
    const small = makeCab('kitchenBase', { height: 420, drawerCount: 0, hardware: [] })
    const s1 = checkHardwareFit(p, small, emptyCtx(small))
    expect(s1.ok).toBe(true)
    const h1: Hardware = buildHardwareInstance(p, s1.placement!, 'h1')
    const s2 = checkHardwareFit(p, small, { hardware: [h1], drawers: [], panels: small.panels, doors: small.doors })
    expect(s2.ok).toBe(false)
    expect(s2.errors.some((e) => e.code === 'collision-hardware')).toBe(true)
    // 拉出路径前方的障碍：本体不重叠，但拉出 420mm 时会撞上
    const ahead: Hardware = { ...h1, id: 'h2', name: '前方障碍', size: [100, 100, 60], position: [h1.position[0], h1.position[1], 543] }
    const s3 = checkHardwareFit(p, small, { hardware: [ahead], drawers: [], panels: small.panels, doors: small.doors })
    expect(s3.errors.some((e) => e.code === 'collision-hardware')).toBe(false)
    expect(s3.ok).toBe(false)
    expect(s3.errors.some((e) => e.code === 'motion-collision')).toBe(true)
  })

  it('Magic Corner：适配 ≥900 转角柜；宽度不够时报错；联动空间不足报 motion 错误', () => {
    const magic = byId('hw-magic-corner')
    const roomy = makeCab('kitchenBase', { width: 1000, height: 900, drawerCount: 0, hardware: [] })
    const ok = checkHardwareFit(magic, roomy, emptyCtx(roomy))
    expect(ok.ok).toBe(true)

    const narrow = makeCab('kitchenBase', { width: 800, height: 900, drawerCount: 0, hardware: [] })
    const fail = checkHardwareFit(magic, narrow, emptyCtx(narrow))
    expect(fail.ok).toBe(false)
    expect(fail.errors.some((e) => e.code === 'width')).toBe(true)

    // 自定义产品：主篮 340 + 侧摆 500 超过净宽
    const wideSwing: HardwareProduct = { ...magic, id: 'test-magic', params: { ...magic.params, mainWidth: 340, swing: 600 } }
    const fail2 = checkHardwareFit(wideSwing, makeCab('kitchenBase', { width: 900, height: 900, drawerCount: 0, hardware: [] }), emptyCtx(roomy))
    expect(fail2.errors.some((e) => e.code === 'motion')).toBe(true)
  })

  it('旋转转盘：360° 转盘适配大柜，柜内有层板 / 转盘半径超出净宽时报错', () => {
    const big = makeCab('custom', { width: 900, height: 900, depth: 900, shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: [] })
    const ok = checkHardwareFit(byId('hw-carousel-360'), big, emptyCtx(big))
    expect(ok.ok).toBe(true)

    const withShelf = makeCab('custom', { width: 900, height: 900, depth: 900, shelfCount: 9, dividerCount: 0, drawerCount: 0, hardware: [] })
    const fail = checkHardwareFit(byId('hw-carousel-360'), withShelf, emptyCtx(withShelf))
    expect(fail.ok).toBe(false)
    expect(fail.errors.some((e) => e.code === 'collision-panel')).toBe(true)

    const slim = makeCab('custom', { width: 800, height: 900, depth: 900, shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: [] })
    const fail2 = checkHardwareFit(byId('hw-carousel-360'), slim, emptyCtx(slim))
    expect(fail2.ok).toBe(false)
    expect(fail2.errors.some((e) => ['width', 'motion', 'install-width'].includes(e.code))).toBe(true)
  })

  it('升降衣架：无层板 / 隔板的挂衣区适配；下方有层板时下降行程报碰撞', () => {
    const lift = byId('hw-lift-hanger')
    const open = makeCab('wardrobe', { shelfCount: 0, dividerCount: 0, hardware: [] })
    const ok = checkHardwareFit(lift, open, emptyCtx(open))
    expect(ok.ok).toBe(true)
    const shelf = makeCab('wardrobe', { shelfCount: 3, dividerCount: 0, hardware: [] })
    const fail = checkHardwareFit(lift, shelf, emptyCtx(shelf))
    expect(fail.ok).toBe(false)
    expect(fail.errors.some((e) => e.code === 'motion-collision')).toBe(true)
  })

  it('衣通按柜宽自适应；门板开启角度不足给出警告；柜型不符给出警告', () => {
    const ward = makeCab('wardrobe', { shelfCount: 0, dividerCount: 0, hardware: [] })
    const rod = checkHardwareFit(byId('hw-hanger-rod'), ward, emptyCtx(ward))
    expect(rod.ok).toBe(true)
    expect(rod.placement?.size[0]).toBe(cabinetInterior(ward).width)

    const cabinet = makeCab('kitchenBase', { drawerCount: 0, hardware: [], shapeParams: { doorType: 'open' } })
    const rodInKitchen = checkHardwareFit(byId('hw-hanger-rod'), cabinet, emptyCtx(cabinet))
    expect(rodInKitchen.ok).toBe(true)
    expect(rodInKitchen.warnings.some((w) => w.code === 'cabinet-type')).toBe(true)

    // 构造一扇开启角度不足的门
    const withDoor = makeCab('kitchenBase', { drawerCount: 0, hardware: [], shapeParams: { doorType: 'leftHinge' } })
    withDoor.doors = withDoor.doors.map((d) => ({ ...d, openAngle: -45 }))
    const warn = checkHardwareFit(byId('hw-basket-base'), withDoor, { hardware: [], drawers: [], panels: withDoor.panels, doors: withDoor.doors })
    expect(warn.warnings.some((w) => w.code === 'door-clearance')).toBe(true)
  })

  it('自由拼装区：任意产品都能安装并得到世界坐标摆放', () => {
    const ff = createFreeform()
    for (const id of ['hw-magic-corner', 'hw-carousel-360', 'hw-sink-single', 'hw-basin-counter', 'hw-faucet-kitchen', 'hw-lift-hanger', 'hw-drawer-softclose']) {
      const prod = byId(id)
      const fit = checkHardwareFit(prod, ff, emptyCtx(ff))
      expect(fit.ok, `${id}: ${fit.errors.map((e) => e.message).join(';')}`).toBe(true)
      expect(fit.placement?.position[0]).toBeGreaterThanOrEqual(0)
      expect(fit.placement!.position[0]).toBeLessThan(3000)
    }
  })

})

describe('运动学 / 生成实例', () => {
  it('Magic Corner 联动：主篮先出，内篮滞后并侧摆；运动范围随参数变化', () => {
    const magic = byId('hw-magic-corner')
    const z0 = magicCornerLinkage(magic, 0)
    expect(z0.mainZ).toBe(0)
    expect(z0.innerZ).toBe(0)
    expect(z0.innerX).toBeCloseTo(0)
    const early = magicCornerLinkage(magic, 0.25)
    expect(early.mainZ).toBeGreaterThan(0)
    expect(early.innerZ).toBe(0) // 滞后阶段内篮尚未启动
    const late = magicCornerLinkage(magic, 0.8)
    expect(late.innerZ).toBeGreaterThan(0)
    expect(late.innerX).toBeLessThan(0)
    const full = magicCornerLinkage(magic, 1)
    expect(full.mainZ).toBeCloseTo(magic.motion.range)
    expect(full.innerZ).toBeGreaterThan(magic.motion.range * 0.8)
    expect(full.innerX).toBeCloseTo(-(Number(magic.params.swing)))
    expect(magicCornerLinkage(magic, 1.4).mainZ).toBeCloseTo(magic.motion.range) // 超界钳制
  })

  it('开合换算：旋转类换算为角度，拉出类换算为 mm，并可反算比例', () => {
    const carousel = byId('hw-carousel-360')
    const target = hardwareOpenTarget(carousel, 0.5)
    expect(target.spin).toBe(180)
    expect(target.extended).toBe(0)
    expect(hardwareOpenRatio(carousel, target)).toBeCloseTo(0.5)

    const basket = byId('hw-basket-base')
    const open = hardwareOpenTarget(basket, 1)
    expect(open.extended).toBe(basket.motion.range)
    expect(hardwareOpenRatio(basket, open)).toBe(1)
    expect(hardwareOpenRatio(basket, { spin: 0, extended: 0 })).toBe(0)
    // 反向安装（direction=-1）得到负向行程
    const rev: HardwareProduct = { ...basket, motion: { ...basket.motion, direction: -1 } }
    expect(hardwareOpenTarget(rev, 1).extended).toBe(-basket.motion.range)
  })

  it('抽屉实例由产品参数生成（侧板 / 底板 / 滑轨 / 缓冲），尺寸来自安装位置', () => {
    const cab = makeCab('kitchenBase')
    const prod = byId('hw-drawer-softclose')
    const fit = checkHardwareFit(prod, cab, emptyCtx(cab))
    const drawer = buildDrawerFromProduct(prod, fit.placement!, 'd-test', cab.materialId)
    expect(drawer.productId).toBe(prod.id)
    expect(drawer.softClose).toBe(true)
    expect(drawer.sideThickness).toBe(12)
    expect(drawer.bottomThickness).toBe(9)
    expect(drawer.slideLength).toBe(450)
    expect(drawer.size[0]).toBe(prod.length)
    expect(drawer.size[1]).toBe(prod.height)
    expect(drawer.position).toEqual(fit.placement!.position)
    expect(drawer.extension).toBe(0)
  })

  it('五金实例带 productId 与产品饰面；水槽 / 台盆的默认饰面可被实例覆盖', () => {
    const cab = makeCab('sinkCabinet', { hardware: [] })
    const sink = byId('hw-sink-single')
    const fit = checkHardwareFit(sink, cab, emptyCtx(cab))
    const hw = buildHardwareInstance(sink, fit.placement!, 'h-sink')
    expect(hw.productId).toBe(sink.id)
    expect(hw.color).toBe('#b8bcc0')
    expect(hw.metalness).toBeGreaterThan(0.5)
    expect(hw.size).toEqual([sink.length, sink.height, sink.width])

    const basin = byId('hw-basin-counter')
    const ff = createFreeform()
    const ffFit = checkHardwareFit(basin, ff, emptyCtx(ff))
    const hw2 = buildHardwareInstance(basin, ffFit.placement!, 'h-basin')
    expect(hw2.color).toBe('#f4f2ee')
    expect(hw2.metalness).toBeLessThan(0.2)
  })
})

describe('产品校验 / 导入导出 / 归一化', () => {
  it('导出 JSON 可完整导回，新增产品与更新产品分别计数', () => {
    const custom: HardwareProduct = {
      ...byId('hw-basket-base'), id: 'hw-user-test', name: '用户实测拉篮', builtin: false, source: 'user', confidence: 'reference',
      params: { ...byId('hw-basket-base').params, basketCount: 2 }, brand: '测试品牌', model: 'T-600',
    }
    const list = [...products, custom]
    const json = serializeHardwareProducts(list)
    const res = importHardwareProductsJson(json, products)
    expect(res.ok).toBe(true)
    expect(res.added).toBe(1)
    expect(res.updated).toBe(products.length)
    expect(res.skipped).toBe(0)
    const back = res.products.find((p) => p.id === 'hw-user-test')
    expect(back?.name).toBe('用户实测拉篮')
    expect(back?.brand).toBe('测试品牌')
    expect(back?.params.basketCount).toBe(2)
  })

  it('导入支持数组 / 单对象，并拒绝非法数据、跳过坏项', () => {
    const single = { name: '单个产品', category: 'wardrobe', model3d: 'pulloutRack', length: 500, width: 400, height: 100, params: {} }
    const r1 = importHardwareProductsJson(JSON.stringify(single), products)
    expect(r1.ok).toBe(true)
    expect(r1.added).toBe(1)
    expect(r1.products.find((p) => p.name === '单个产品')?.source).toBe('user')

    const bad = [
      { name: '', category: 'wardrobe', model3d: 'pulloutRack', length: 500, width: 400, height: 100 },
      { name: '尺寸非法', category: 'wardrobe', model3d: 'pulloutRack', length: -1, width: 400, height: 100 },
      { name: '分类非法', category: 'unknown', model3d: 'pulloutRack', length: 500, width: 400, height: 100 },
      { name: '合法', category: 'sink', model3d: 'sink', length: 560, width: 450, height: 200 },
    ]
    const r2 = importHardwareProductsJson(JSON.stringify(bad), products)
    expect(r2.ok).toBe(true)
    expect(r2.added).toBe(1)
    expect(r2.skipped).toBe(3)
    expect(r2.messages.length).toBe(3)
    expect(importHardwareProductsJson('not-json', products).ok).toBe(false)
    expect(importHardwareProductsJson('{}', products).ok).toBe(false)
  })

  it('校验会拒绝 0 / 负数尺寸、非法分类 / 模型、空名称；并补齐默认字段', () => {
    const bad = validateHardwareProduct({ name: 'x', category: 'drawer', model3d: 'drawer', length: 0, width: 0, height: 0 })
    expect(bad.ok).toBe(false)
    expect(bad.errors.length).toBeGreaterThanOrEqual(3)
    const ok = validateHardwareProduct({ name: '新抽屉', category: 'drawer', model3d: 'drawer', length: 500, height: 180, width: 450 })
    expect(ok.ok).toBe(true)
    expect(ok.product?.source).toBe('user')
    expect(ok.product?.confidence).toBe('estimated')
    expect(ok.product?.minCabinetWidth).toBeGreaterThan(500)
    expect(ok.product?.clearance.side).toBe(5)
    expect(ok.product?.fixedPoints.length).toBe(1)
  })

  it('旧工程归一化：缺产品库时补齐默认库；已有产品被清洗；非数组数据回退默认库', () => {
    expect(normalizeHardwareProducts(undefined).length).toBe(products.length)
    expect(normalizeHardwareProducts([]).length).toBe(products.length)
    const cleaned = normalizeHardwareProducts([
      { id: 'bad', name: '', category: 'x' } as unknown as HardwareProduct,
      { id: 'ok', name: '有效产品', category: 'sink', model3d: 'sink', length: 500, width: 400, height: 200, params: {} } as unknown as HardwareProduct,
    ])
    expect(cleaned.map((p) => p.id)).toEqual(['ok'])
  })
})

describe('边界情况：净空 / 空档算法', () => {
  it('findDrawerSlot 处理踢脚、层板与已有抽屉占位，且不返回负坐标', () => {
    const cab = makeCab('kitchenBase', { drawerCount: 0, shelfCount: 0 })
    const inner = cabinetInterior(cab)
    const panel: Panel = {
      id: 'p-shelf', kind: 'adjustableShelf', name: '层板', size: [500, 18, 400], position: [600, 500, 300],
      rotation: [0, 0, 0], thickness: 18, materialId: 'oak', visible: true, locked: false,
    }
    const drawer: Drawer = {
      id: 'd1', type: 'standard', name: '旧抽屉', size: [500, 160, 450], position: [600, 250, 300],
      materialId: 'oak', visible: true, extension: 0, softClose: true, frontThickness: 18,
    }
    const ctx = { hardware: [], drawers: [drawer], panels: [panel], doors: [] }
    const slot = findDrawerSlot(cab, 150, ctx)
    expect(slot).toBeTruthy()
    // 空档必须避开踢脚区域（已计入净空底面 minY）与已有抽屉 / 层板（含 15mm 安全间隙）
    expect(slot!.bottom).toBeGreaterThanOrEqual(inner.minY)
    expect(slot!.top - slot!.bottom).toBeGreaterThanOrEqual(150)
    const overlapY = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && a1 > b0
    expect(overlapY(slot!.bottom, slot!.top, inner.minY - inner.toe, inner.minY)).toBe(false)
    expect(overlapY(slot!.bottom, slot!.top, drawer.position[1] - drawer.size[1] / 2, drawer.position[1] + drawer.size[1] / 2)).toBe(false)
    expect(overlapY(slot!.bottom, slot!.top, panel.position[1] - panel.size[1] / 2, panel.position[1] + panel.size[1] / 2)).toBe(false)
    // 空档在净空范围内
    expect(slot!.top).toBeLessThanOrEqual(inner.maxY)
    expect(findDrawerSlot(cab, 9999, ctx)).toBeNull()
    // 矮抽屉优先落到下方空档（踢脚以上、旧抽屉以下）
    const lower = findDrawerSlot(cab, 100, { ...ctx, panels: [], drawers: [{ ...drawer, position: [600, 400, 300], size: [500, 80, 450] }] })
    expect(lower).toBeTruthy()
    expect(lower!.bottom).toBeGreaterThanOrEqual(inner.minY)
    expect(lower!.top).toBeLessThanOrEqual(400 - 40)
  })

  it('净空计算对自由拼装区、普通柜体、极窄柜体都返回非负尺寸', () => {
    expect(cabinetInterior(createFreeform())).toMatchObject({ width: 3000, height: 3000, depth: 3000 })
    const tiny = makeCab('custom', { width: 60, height: 200, depth: 50, shelfCount: 0, dividerCount: 0, drawerCount: 0, hardware: [] })
    const inner = cabinetInterior(tiny)
    expect(inner.width).toBeGreaterThanOrEqual(0)
    expect(inner.depth).toBeGreaterThanOrEqual(0)
    const fit = checkHardwareFit(byId('hw-drawer-wood'), tiny, emptyCtx(tiny))
    expect(fit.ok).toBe(false)
    expect(fit.errors.length).toBeGreaterThan(0)
  })
})

describe('自动适配：空档搜索与踢脚净空', () => {
  it('柜内净空底面计入踢脚板高度', () => {
    const cab = makeCab('kitchenBase', { drawerCount: 0, hardware: [] })
    const inner = cabinetInterior(cab)
    expect(cab.toeKickHeight).toBeGreaterThan(0)
    expect(inner.minY).toBeGreaterThanOrEqual(cab.boardThickness + cab.toeKickHeight)
  })

  it('拉篮自动避开竖隔板装进可用格子；空间不足时报冲突', () => {
    const p = byId('hw-basket-base')
    const divided = makeCab('custom', { width: 1400, height: 900, depth: 500, shelfCount: 0, dividerCount: 1, drawerCount: 0, hardware: [] })
    const fit = checkHardwareFit(p, divided, emptyCtx(divided))
    expect(fit.ok).toBe(true)
    const div = divided.panels.find((x) => x.kind === 'divider')!
    expect(Math.abs(fit.placement!.position[0] - div.position[0])).toBeGreaterThan(p.length / 2)
    const tall = makeCab('tallCabinet', { shelfCount: 4, drawerCount: 0, hardware: [] })
    const fail = checkHardwareFit(byId('hw-basket-tall'), tall, emptyCtx(tall))
    expect(fail.ok).toBe(false)
  })

  it('目录厨房地柜升级后的碗碟拉篮自动搬到自动抽屉上方，不与抽屉重叠', () => {
    const item = CATALOG.find((c) => c.category === 'kitchenBase')!
    const cab = createCabinet(item)
    const bowl = cab.hardware.find((h) => h.productId === 'hw-basket-bowl')
    expect(bowl).toBeTruthy()
    const topAuto = Math.max(...cab.drawers.map((d) => d.position[1] + d.size[1] / 2))
    expect(bowl!.position[1] - bowl!.size[1] / 2).toBeGreaterThanOrEqual(topAuto)
  })
})
