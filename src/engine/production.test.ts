import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import {
  createDefaultProductionSettings, DOOR_COVER_LABELS, EDGE_NAMES, normalizeProductionSettings, PRESET_BOARD_THICKNESSES,
} from '../data/production'
import { calculateCabinet } from './calc'
import {
  applyFeatureOverrides, generateCabinetFeatures, hingeCountFor, hingePositions,
} from './features'
import { nestParts, nestProduction } from './nesting'
import { panelFaceDims } from './parts'
import { computeProduction, findBoardForPanel, type ProductionPart } from './production'
import type { Cabinet, CabinetCategory, ProductionSettings } from '../types'

const settings = (patch: Partial<ProductionSettings> = {}): ProductionSettings => normalizeProductionSettings({ ...createDefaultProductionSettings(), ...patch })

function makeCab(category: CabinetCategory, patch: Partial<Cabinet> = {}): Cabinet {
  const item = CATALOG.find((c) => c.category === category)
  if (!item) throw new Error(`missing catalog ${category}`)
  return calculateCabinet({ ...createCabinet(item), ...patch })
}

const wardrobe = () => makeCab('wardrobe')
const kitchen = () => makeCab('kitchenBase')

const partOf = (parts: ProductionPart[], cabinet: Cabinet, kind: string, name?: string) =>
  parts.find((p) => p.cabinetId === cabinet.id && p.kind === kind && (!name || p.name.includes(name)))

describe('板材参数与默认配置', () => {
  it('默认板材覆盖 9/12/15/16/18/25 预设厚度，且可独立于柜体结构管理', () => {
    const prod = createDefaultProductionSettings()
    for (const t of PRESET_BOARD_THICKNESSES) {
      expect(prod.boards.some((b) => b.thickness === t)).toBe(true)
    }
    expect(prod.boards.length).toBeGreaterThanOrEqual(9)
    expect(prod.edgeBands.length).toBeGreaterThanOrEqual(5)
    expect(prod.boards[0].length).toBe(2440)
    expect(prod.boards[0].width).toBe(1220)
    expect(prod.ruleConfidence).toBe('reference')
  })

  it('缺省/旧配置自动补全并保留用户字段', () => {
    expect(normalizeProductionSettings(undefined).boards.length).toBeGreaterThan(0)
    const partial = normalizeProductionSettings({ allowances: { cut: 5 } as never, doorCover: 'inset' } as never)
    expect(partial.allowances.cut).toBe(5)
    expect(partial.allowances.milling).toBe(0)
    expect(partial.doorCover).toBe('inset')
    expect(partial.boards.length).toBeGreaterThan(0)
  })

  it('按板厚自动匹配板材规格：同厚度优先默认板，无同厚度取最接近', () => {
    const prod = settings()
    expect(findBoardForPanel(prod, 18).thickness).toBe(18)
    expect(findBoardForPanel(prod, 9).thickness).toBe(9)
    expect(findBoardForPanel(prod, 5).thickness).toBe(5)
    expect(findBoardForPanel(prod, 20).thickness).toBe(18)
    const oak = prod.boards.find((b) => b.id === 'board-18-plywood-oak')!
    expect(findBoardForPanel(prod, 18, oak.id).id).toBe(oak.id)
  })
})

describe('板件正面尺寸映射', () => {
  it('侧板/顶板/背板/门板的正交面与厚度方向正确区分', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const top = c.panels.find((p) => p.kind === 'top')!
    const back = c.panels.find((p) => p.kind === 'back')!
    const ld = panelFaceDims(left)
    expect(ld.axis).toBe('x')
    expect(ld.length).toBe(c.depth)
    expect(ld.width).toBe(c.height)
    const td = panelFaceDims(top)
    expect(td.axis).toBe('y')
    expect(td.length).toBe(c.width - 2 * c.boardThickness)
    expect(td.width).toBe(c.depth)
    const bd = panelFaceDims(back)
    expect(bd.axis).toBe('z')
    expect(bd.length).toBe(c.width - 2 * c.boardThickness)
    expect(bd.width).toBe(c.height - 2 * c.boardThickness)
    expect(bd.thickness).toBe(c.backThickness)
  })
})

describe('门板覆盖方式', () => {
  const covers = ['full', 'half', 'inset', 'flush'] as const
  it('提供全盖/半盖/内嵌/平齐四种覆盖方式标签', () => {
    for (const c of covers) expect(DOOR_COVER_LABELS[c]).toBeTruthy()
  })

  it('全盖：门板盖住侧板与顶底板，尺寸与旧版一致', () => {
    const base = wardrobe()
    const c = calculateCabinet({ ...base, shapeParams: { ...base.shapeParams, doorCover: 'full' } })
    const n = c.doors.length
    const T = c.boardThickness
    const gap = c.doorGap
    const expectW = (c.width - gap * (n + 1)) / n
    expect(c.doors[0].size[0]).toBeCloseTo(expectW, 5)
    expect(c.doors[0].size[1]).toBeCloseTo(c.height - c.toeKickHeight - gap * 2, 5)
    expect(c.doors[0].cover).toBe('full')
    expect(c.doors[0].position[2]).toBeGreaterThan(c.depth)
    expect(T).toBeGreaterThan(0)
  })

  it('半盖：门板各盖住侧板/顶底板一半', () => {
    const base = wardrobe()
    const T = base.boardThickness
    const gap = base.doorGap
    const zoneH = base.height - base.toeKickHeight
    const c = calculateCabinet({ ...base, shapeParams: { ...base.shapeParams, doorCover: 'half' } })
    const n = c.doors.length
    const expectW = (c.width - T - gap * (n + 1)) / n
    expect(c.doors[0].size[0]).toBeCloseTo(expectW, 5)
    expect(c.doors[0].size[1]).toBeCloseTo(zoneH - T - gap * 2, 5)
    expect(c.doors[0].cover).toBe('half')
  })

  it('内嵌与平齐：门板收在柜体内部，宽度/高度各减去两侧板厚', () => {
    const base = wardrobe()
    const T = base.boardThickness
    const gap = base.doorGap
    const zoneH = base.height - base.toeKickHeight
    for (const cover of ['inset', 'flush'] as const) {
      const c = calculateCabinet({ ...base, shapeParams: { ...base.shapeParams, doorCover: cover } })
      const n = c.doors.length
      expect(c.doors[0].size[0]).toBeCloseTo((c.width - 2 * T - gap * (n + 1)) / n, 5)
      expect(c.doors[0].size[1]).toBeCloseTo(zoneH - 2 * T - gap * 2, 5)
      expect(c.doors[0].position[2]).toBeLessThan(c.depth)
      expect(c.doors[0].cover).toBe(cover)
    }
  })

  it('门板数量随布局调整，铰链数量参考随门高增加', () => {
    const c = wardrobe()
    expect(c.doors.length).toBe(2)
    for (const d of c.doors) {
      expect(d.hingeCount).toBe(hingeCountFor(d.size[1], d.cover ?? 'full', d.type))
      expect(d.hingeCount!).toBeGreaterThanOrEqual(2)
    }
    expect(hingeCountFor(800)).toBe(2)
    expect(hingeCountFor(1200)).toBe(3)
    expect(hingeCountFor(1600)).toBe(4)
    expect(hingeCountFor(2000)).toBe(5)
    expect(hingeCountFor(2500)).toBe(6)
    expect(hingeCountFor(3000)).toBe(7)
    expect(hingeCountFor(2000, 'full', 'sliding')).toBe(0)
  })

  it('铰链安装位置：首尾距边 80mm，其余均分', () => {
    expect(hingePositions(1000, 2)).toEqual([80, 920])
    const p3 = hingePositions(2000, 3)
    expect(p3[0]).toBe(80)
    expect(p3[2]).toBe(1920)
    expect(p3[1]).toBeCloseTo(1000, 5)
  })
})

describe('成品尺寸 / 开料尺寸 / 封边后尺寸 / 加工余量', () => {
  it('区分成品尺寸、开料尺寸、封边后尺寸，封边补偿与开料余量分别生效', () => {
    const c = wardrobe()
    const prod = settings({ allowances: { cut: 2, edge: 1, groove: 0, milling: 0, install: 1 } })
    const report = computeProduction([c], prod)
    const shelf = partOf(report.parts, c, 'adjustableShelf')!
    const L = shelf.finished.length
    const W = shelf.finished.width
    // 活动层板默认封前(back)、左、右三边：左右两边封边厚各 0.8 → 长度方向补偿 1.6
    const band = prod.edgeBands.find((b) => b.id === shelf.edges.find((e) => e.edge === 'left')!.bandId)!
    const compX = (shelf.edges.find((e) => e.edge === 'left')!.bandThickness + shelf.edges.find((e) => e.edge === 'right')!.bandThickness) * prod.allowances.edge
    // 层板前边（图面上边 back）封边厚 0.8 → 宽度方向补偿 0.8
    const compY = (shelf.edges.find((e) => e.edge === 'front')!.bandThickness + shelf.edges.find((e) => e.edge === 'back')!.bandThickness) * prod.allowances.edge
    expect(compX).toBeCloseTo(1.6, 5)
    expect(compY).toBeCloseTo(0.8, 5)
    expect(shelf.cut.length).toBeCloseTo(L - compX + 2 * 2, 5)
    expect(shelf.cut.width).toBeCloseTo(W - compY + 2 * 2, 5)
    expect(shelf.afterEdge.length).toBeCloseTo(shelf.cut.length + compX, 5)
    expect(shelf.afterEdge.width).toBeCloseTo(shelf.cut.width + compY, 5)
    expect(shelf.finished.length).not.toBe(shelf.cut.length)
    expect(band.thickness).toBeCloseTo(0.8, 5)
  })

  it('封边补偿系数为 0 时开料尺寸只加开料余量', () => {
    const c = wardrobe()
    const p0 = settings({ allowances: { cut: 3, edge: 0, groove: 0, milling: 0, install: 0 } })
    const report = computeProduction([c], p0)
    const shelf = partOf(report.parts, c, 'adjustableShelf')!
    expect(shelf.cut.length).toBeCloseTo(shelf.finished.length + 6, 5)
    expect(shelf.allowance.edgeX).toBe(0)
  })

  it('单边封边覆盖可逐边设置不同封边材料或不封边', () => {
    const c = wardrobe()
    const prod = settings()
    const shelf = c.panels.find((p) => p.kind === 'adjustableShelf')!
    const nextCab: Cabinet = {
      ...c,
      panels: c.panels.map((p) => (p.id === shelf.id ? {
        ...p,
        edges: { front: 'eb-abs-20-oak', back: null, left: 'eb-abs-08-white', right: null },
      } : p)),
    }
    const report = computeProduction([nextCab], prod)
    const part = report.parts.find((p) => p.id === shelf.id)!
    const e = Object.fromEntries(part.edges.map((x) => [x.edge, x]))
    expect(e.front.banded).toBe(true)
    expect(e.front.bandId).toBe('eb-abs-20-oak')
    expect(e.back.banded).toBe(false)
    expect(e.left.bandId).toBe('eb-abs-08-white')
    expect(e.right.banded).toBe(false)
    expect(part.bandedLength).toBeCloseTo(e.front.length + e.left.length, 5)
    // 封边汇总按封边带聚合长度
    const sum = report.edgeSummary.find((s) => s.bandId === 'eb-abs-20-oak')!
    expect(sum.length).toBeGreaterThanOrEqual(e.front.length)
    expect(EDGE_NAMES.length).toBe(4)
  })
})

describe('门板加工：铰链杯孔与底座孔', () => {
  it('平开门：每扇门按铰链数量生成杯孔（Ø35 深 13），侧板生成对应底座孔', () => {
    const c = wardrobe()
    const prod = settings()
    const feats = generateCabinetFeatures(c, prod)
    const door = c.doors[0]
    const cups = (feats.get(door.id) ?? []).filter((f) => f.type === 'hingeCup')
    expect(cups.length).toBe(door.hingeCount)
    expect(cups[0].diameter).toBe(prod.hinge.cupDiameter)
    expect(cups[0].depth).toBe(prod.hinge.cupDepth)
    const expectedX = door.hingeSide === 'left' ? prod.hinge.edgeDistance : door.size[0] - prod.hinge.edgeDistance
    expect(cups[0].x).toBeCloseTo(expectedX, 3)
    expect(cups[0].y).toBeCloseTo(hingePositions(door.size[1], door.hingeCount!)[0], 2)
    const sideKind = door.hingeSide === 'left' ? 'leftSide' : 'rightSide'
    const side = c.panels.find((p) => p.kind === sideKind)!
    const plates = (feats.get(side.id) ?? []).filter((f) => f.type === 'hingePlate' && f.refId === door.id)
    expect(plates.length).toBe(door.hingeCount! * 3)
    const sd = panelFaceDims(side)
    for (const f of plates) {
      expect(f.x).toBeGreaterThan(sd.length - prod.hinge.plateOffset - 0.5)
      expect(f.diameter).toBe(5)
    }
  })

  it('上翻门：杯孔在门板上沿，底座孔在顶板', () => {
    const base = wardrobe()
    const c = calculateCabinet({ ...base, shapeParams: { ...base.shapeParams, doorType: 'liftUp' } })
    const prod = settings()
    const feats = generateCabinetFeatures(c, prod)
    const door = c.doors[0]
    const cups = (feats.get(door.id) ?? []).filter((f) => f.type === 'hingeCup')
    expect(cups.length).toBeGreaterThanOrEqual(2)
    for (const cup of cups) expect(cup.y).toBeCloseTo(door.size[1] - prod.hinge.edgeDistance, 2)
    const top = c.panels.find((p) => p.kind === 'top')!
    const plates = (feats.get(top.id) ?? []).filter((f) => f.type === 'hingePlate' && f.refId === door.id)
    expect(plates.length).toBe(cups.length)
  })

  it('门板过薄时生产清单给出铰链厚度提示', () => {
    const base = wardrobe()
    const c = calculateCabinet({ ...base, doorThickness: 12 })
    const report = computeProduction([c], settings())
    const doorPart = report.parts.find((p) => p.kind === 'door')!
    expect(doorPart.warnings.some((w) => w.includes('超出铰链适用厚度'))).toBe(true)
    expect(report.warnings.length).toBeGreaterThan(0)
  })
})

describe('抽屉滑轨孔位', () => {
  it('抽屉两侧滑轨孔关联柜体侧板与抽盒侧板，孔距/孔径来自规则', () => {
    const c = wardrobe()
    expect(c.drawers.length).toBeGreaterThan(0)
    const prod = settings()
    const feats = generateCabinetFeatures(c, prod)
    for (const sideKind of ['leftSide', 'rightSide']) {
      const side = c.panels.find((p) => p.kind === sideKind)!
      const holes = (feats.get(side.id) ?? []).filter((f) => f.type === 'slideHole')
      const expectedPerDrawer = Math.min(prod.slide.holesPerSide, Math.floor((c.depth - prod.slide.frontOffset - prod.slide.rearOffset) / prod.slide.spacing) + 1)
      expect(holes.length).toBe(c.drawers.length * expectedPerDrawer)
      expect(holes[0].diameter).toBe(prod.slide.holeDiameter)
      const sd = panelFaceDims(side)
      // 最前孔距前沿 frontOffset
      const firstOfDrawer = holes.filter((f) => f.refId === c.drawers[0].id).sort((a, b) => b.x - a.x)[0]
      expect(firstOfDrawer.x).toBeCloseTo(sd.length - prod.slide.frontOffset, 1)
    }
    // 抽盒侧板也有固定孔
    const drawerSide = c.panels.find((p) => p.kind === 'drawerSide')!
    expect((feats.get(drawerSide.id) ?? []).filter((f) => f.type === 'slideHole').length).toBeGreaterThanOrEqual(1)
  })
})

describe('背板开槽', () => {
  it('内嵌背板柜体：侧板立槽 + 顶底板横槽；可关闭', () => {
    const c = wardrobe()
    const prod = settings()
    const feats = generateCabinetFeatures(c, prod)
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const g = (feats.get(left.id) ?? []).find((f) => f.type === 'backGroove')!
    expect(g).toBeTruthy()
    expect(g.angle).toBe(90)
    expect(g.width).toBe(prod.backGroove.width)
    expect(g.depth).toBe(prod.backGroove.depth)
    expect(g.x).toBeCloseTo(prod.backGroove.fromBack, 3)
    expect(g.length).toBeCloseTo(c.height, 1)
    const top = c.panels.find((p) => p.kind === 'top')!
    const gt = (feats.get(top.id) ?? []).find((f) => f.type === 'backGroove')!
    expect(gt.angle).toBe(0)
    expect(gt.y).toBeCloseTo(prod.backGroove.fromBack, 3)
    // 关闭后不再生成
    const closed = generateCabinetFeatures(c, { ...prod, backGroove: { ...prod.backGroove, enabled: false } })
    expect((closed.get(left.id) ?? []).some((f) => f.type === 'backGroove')).toBe(false)
  })

  it('齐平背板（背板占满全宽）不开槽', () => {
    const k = kitchen()
    const back = k.panels.find((p) => p.kind === 'back')!
    expect(back.size[0]).toBeCloseTo(k.width, 3)
    const feats = generateCabinetFeatures(k, settings())
    const left = k.panels.find((p) => p.kind === 'leftSide')!
    expect((feats.get(left.id) ?? []).some((f) => f.type === 'backGroove')).toBe(false)
  })
})

describe('连接件与层板销孔', () => {
  it('活动层板在两侧板生成层板销孔（前后各一）', () => {
    const c = wardrobe()
    const prod = settings()
    const shelves = c.panels.filter((p) => p.kind === 'adjustableShelf')
    const feats = generateCabinetFeatures(c, prod)
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const pins = (feats.get(left.id) ?? []).filter((f) => f.type === 'shelfPin')
    expect(pins.length).toBe(shelves.length * 2)
    expect(pins[0].diameter).toBe(prod.shelfPin.diameter)
    expect(pins[0].depth).toBe(prod.shelfPin.depth)
    const shelf = shelves[0]
    const onShelf = pins.filter((f) => f.refId === shelf.id)
    expect(onShelf.length).toBe(2)
    // 层板销承托层板底面
    expect(onShelf[0].y).toBeCloseTo(shelf.position[1] - shelf.thickness / 2, 1)
  })

  it('切换连接方式（三合一/木榫/螺丝/角码）会重新计算连接孔类型与数量', () => {
    const c = wardrobe()
    const count = (prod: ProductionSettings, type: string) => {
      const feats = generateCabinetFeatures(c, prod)
      let n = 0
      for (const list of feats.values()) n += list.filter((f) => f.type === type).length
      return n
    }
    const cam = settings({ connection: 'cam' })
    const dowel = settings({ connection: 'dowel' })
    const screw = settings({ connection: 'screw' })
    const bracket = settings({ connection: 'bracket' })
    expect(count(cam, 'cam')).toBeGreaterThan(0)
    expect(count(cam, 'dowel')).toBeGreaterThan(0)
    expect(count(dowel, 'cam')).toBe(0)
    expect(count(dowel, 'dowel')).toBeGreaterThan(count(cam, 'dowel'))
    expect(count(screw, 'screw')).toBeGreaterThan(0)
    expect(count(bracket, 'bracket')).toBeGreaterThan(0)
    const feats = generateCabinetFeatures(c, cam)
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const camHole = (feats.get(left.id) ?? []).find((f) => f.type === 'cam')!
    expect(camHole.diameter).toBe(15)
    expect(camHole.depth).toBe(13.5)
  })
})

describe('五金安装孔与拉手孔', () => {
  it('衣通在两侧板生成安装孔；底部五金的支撑板生成四角固定孔', () => {
    const base = wardrobe()
    const hw = base.hardware[0] ?? {
      id: 'test-rod', type: 'hangerRod' as const, name: '衣通', size: [800, 25, 25] as [number, number, number],
      position: [base.width / 2, base.height * 0.6, base.depth / 2] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number], materialId: 'champagne', visible: true, spin: 0, extended: 0,
    }
    const rod = { ...hw, id: 'test-rod', type: 'hangerRod' as const, name: '衣通', visible: true, position: [base.width / 2, base.height * 0.6, base.depth / 2] as [number, number, number] }
    const basket = { ...hw, id: 'test-basket', type: 'basket' as const, name: '拉篮', visible: true, size: [500, 120, 400] as [number, number, number], position: [base.width / 2, base.boardThickness + 100, base.depth / 2] as [number, number, number] }
    const c: Cabinet = { ...base, hardware: [...base.hardware, rod, basket] }
    const feats = generateCabinetFeatures(c, settings())
    for (const kind of ['leftSide', 'rightSide']) {
      const side = c.panels.find((p) => p.kind === kind)!
      expect((feats.get(side.id) ?? []).some((f) => f.type === 'hardwareHole' && f.refId === 'test-rod')).toBe(true)
    }
    const bottom = c.panels.find((p) => p.kind === 'bottom')!
    const holes = (feats.get(bottom.id) ?? []).filter((f) => f.type === 'hardwareHole' && f.refId === 'test-basket')
    expect(holes.length).toBeGreaterThanOrEqual(2)
    expect(holes.length).toBeLessThanOrEqual(4)
  })

  it('抽屉面板与门板生成拉手孔', () => {
    const c = wardrobe()
    const feats = generateCabinetFeatures(c, settings())
    const front = c.panels.find((p) => p.kind === 'drawerFront')
    if (front) {
      const handles = (feats.get(front.id) ?? []).filter((f) => f.type === 'handleHole')
      expect(handles.length).toBe(2)
      expect(handles[0].diameter).toBe(5)
    }
    const door = c.doors[0]
    const dh = (feats.get(door.id) ?? []).filter((f) => f.type === 'handleHole')
    expect(dh.length).toBe(2)
  })
})

describe('孔位特征覆盖（孔位编辑器数据）', () => {
  it('停用规则特征、修改位置/孔径、追加自定义特征均生效', () => {
    const c = wardrobe()
    const prod = settings()
    const door = c.doors[0]
    const rules = generateCabinetFeatures(c, prod).get(door.id) ?? []
    const cups = rules.filter((f) => f.type === 'hingeCup')
    const target = cups[0]
    const merged = applyFeatureOverrides(door.id, rules, {
      ...prod,
      disabledFeatures: [cups[1].id],
      featureEdits: { [target.id]: { x: 30, diameter: 40 } },
      customFeatures: {
        [door.id]: [{ id: 'custom:1', panelId: door.id, type: 'roundHole', name: '自定义孔', x: 100, y: 100, diameter: 10, depth: 8, custom: true }],
      },
    })
    const cupsAfter = merged.filter((f) => f.type === 'hingeCup')
    expect(cupsAfter.length).toBe(cups.length - 1)
    const edited = merged.find((f) => f.id === target.id)!
    expect(edited.x).toBe(30)
    expect(edited.diameter).toBe(40)
    expect(edited.depth).toBe(target.depth)
    expect(merged.some((f) => f.custom && f.name === '自定义孔')).toBe(true)
  })
})

describe('异形板件生产数据', () => {
  it('非矩形板件输出完整轮廓坐标、面积与人工确认提示', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    // 左上角切 100×100 的 L 形板（逆时针）
    const shaped = c.panels.map((p) => (p.id === left.id ? {
      ...p,
      shapePoints: [[0, 0], [500, 0], [500, 900], [100, 900], [100, 800], [0, 800]] as Array<[number, number]>,
      extrudeAxis: 'z' as const,
    } : p))
    const report = computeProduction([{ ...c, panels: shaped }], settings())
    const part = report.parts.find((p) => p.id === left.id)!
    expect(part.shape).toBe('polygon')
    expect(part.pointCount).toBe(6)
    expect(part.polygon!.length).toBe(6)
    expect(part.polygon![0][0]).toBe(0)
    expect(part.polygon![0][1]).toBe(0)
    // 面积 = 500×900 − 100×100 = 440000 mm² → 4400 cm²
    expect(part.area).toBeCloseTo(4400, 0)
    expect(part.needsManual).toBe(true)
    expect(part.warnings.some((w) => w.includes('轮廓'))).toBe(true)
    expect(part.bandedLength).toBeGreaterThan(0)
  })
})

describe('板材排版（真实二维矩形排版）', () => {
  const baseOpts = { sheetLength: 2440, sheetWidth: 1220, kerf: 3, spacing: 2, trim: 10, allowRotate: true, respectGrain: true }

  it('两块板件放入一张大板：不重叠、不越界、利用率等于面积比', () => {
    const res = nestParts([
      { id: 'a', width: 1000, height: 500, grain: 'none' as const },
      { id: 'b', width: 800, height: 400, grain: 'none' as const },
    ], baseOpts)
    expect(res.sheetCount).toBe(1)
    expect(res.sheets[0].placements.length).toBe(2)
    expect(res.unplaced.length).toBe(0)
    for (const p of res.sheets[0].placements) {
      expect(p.x).toBeGreaterThanOrEqual(baseOpts.trim)
      expect(p.y).toBeGreaterThanOrEqual(baseOpts.trim)
      expect(p.x + p.width).toBeLessThanOrEqual(baseOpts.sheetLength - baseOpts.trim + 1e-6)
      expect(p.y + p.height).toBeLessThanOrEqual(baseOpts.sheetWidth - baseOpts.trim + 1e-6)
    }
    const itemArea = 1000 * 500 + 800 * 400
    expect(res.utilization).toBeCloseTo(itemArea / (2440 * 1220), 6)
    expect(res.sheets[0].usedArea).toBeCloseTo(itemArea, 0)
  })

  it('锯缝与板件间距生效：间距变大后两块板放不进同一张', () => {
    const items = [
      { id: 'a', width: 1200, height: 600, grain: 'none' as const },
      { id: 'b', width: 1200, height: 600, grain: 'none' as const },
    ]
    const tight = nestParts(items, { ...baseOpts, allowRotate: false })
    expect(tight.sheetCount).toBe(1)
    const ps = tight.sheets[0].placements
    // 两块板件之间净距至少 = 锯缝 + 间距
    const dx = Math.abs(ps[0].x - ps[1].x)
    const dy = Math.abs(ps[0].y - ps[1].y)
    expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(1200 + baseOpts.kerf + baseOpts.spacing - 1e-6)
    const loose = nestParts(items, { ...baseOpts, allowRotate: false, spacing: 40 })
    expect(loose.sheetCount).toBeGreaterThanOrEqual(2)
  })

  it('允许旋转时可旋转 90° 放入；禁止旋转时放不下进入 unplaced', () => {
    const item = [{ id: 'x', width: 600, height: 2400, grain: 'none' as const }]
    const rot = nestParts(item, baseOpts)
    expect(rot.sheetCount).toBe(1)
    expect(rot.sheets[0].placements[0].rotated).toBe(true)
    const noRot = nestParts(item, { ...baseOpts, allowRotate: false })
    expect(noRot.unplaced.length).toBe(1)
  })

  it('纹理方向限制：锁定纹理的板件不得旋转', () => {
    const item = [{ id: 'g', width: 600, height: 2400, grain: 'length' as const }]
    const locked = nestParts(item, baseOpts)
    expect(locked.unplaced.length).toBe(1)
    const free = nestParts(item, { ...baseOpts, respectGrain: false })
    expect(free.sheetCount).toBe(1)
    expect(free.sheets[0].placements[0].rotated).toBe(true)
  })

  it('多张大板自动排版：所有板件放置、互不重叠、剩余料块与利用率正确', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, width: 800, height: 500, grain: 'none' as const }))
    const res = nestParts(items, { ...baseOpts, allowRotate: false })
    expect(res.sheetCount).toBeGreaterThan(1)
    expect(res.unplaced.length).toBe(0)
    const all = res.sheets.flatMap((s) => s.placements)
    expect(all.length).toBe(12)
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j]
        if (a.sheetIndex !== b.sheetIndex) continue
        const overlap = a.x < b.x + b.width - 1e-6 && b.x < a.x + a.width - 1e-6 && a.y < b.y + b.height - 1e-6 && b.y < a.y + a.height - 1e-6
        expect(overlap).toBe(false)
      }
    }
    expect(res.utilization).toBeGreaterThan(0.3)
    expect(res.utilization).toBeLessThanOrEqual(1)
    expect(res.sheets.some((s) => s.offcuts.length > 0)).toBe(true)
    expect(res.sheets[0].wasteArea).toBeCloseTo(2440 * 1220 - res.sheets[0].usedArea, 0)
  })

  it('超大板件无法排版时进入 unplaced 而不是丢弃', () => {
    const res = nestParts([{ id: 'big', width: 3000, height: 2000, grain: 'none' as const }, { id: 'ok', width: 500, height: 300, grain: 'none' as const }], baseOpts)
    expect(res.unplaced.map((u) => u.id)).toEqual(['big'])
    expect(res.sheets.flatMap((s) => s.placements).some((p) => p.itemId === 'ok')).toBe(true)
  })

  it('按板材分组排版：衣柜工程输出板材数量、利用率、成本与剩余料', () => {
    const c = wardrobe()
    const prod = settings()
    const report = computeProduction([c], prod)
    const res = nestProduction(report, prod)
    expect(res.groups.length).toBeGreaterThan(0)
    expect(res.totals.sheetCount).toBeGreaterThan(0)
    expect(res.totals.unplaced).toBe(0)
    expect(res.totals.utilization).toBeGreaterThan(0.1)
    expect(res.totals.utilization).toBeLessThanOrEqual(1)
    const g = res.groups[0]
    expect(res.totals.cost).toBeGreaterThanOrEqual(0)
    expect(g.cost).toBeCloseTo(g.sheetCount * g.pricePerSheet, 5)
    // 可按板材规格筛选
    const only18 = nestProduction(report, prod, { boardId: g.boardId })
    expect(only18.groups.length).toBe(1)
    expect(only18.totals.sheetCount).toBe(g.sheetCount)
  })
})

describe('全家桶：生产清单汇总', () => {
  it('生产清单包含全部板件与门板，封边/孔位/面积汇总一致', () => {
    const c = wardrobe()
    const prod = settings()
    const report = computeProduction([c], prod)
    expect(report.totals.panels).toBe(c.panels.length)
    expect(report.totals.doors).toBe(c.doors.length)
    expect(report.totals.parts).toBe(c.panels.length + c.doors.length)
    expect(report.totals.features).toBe(report.parts.reduce((s, p) => s + p.features.length, 0))
    expect(report.totals.features).toBeGreaterThan(10)
    expect(report.totals.areaMm2).toBeCloseTo(report.parts.reduce((s, p) => s + p.area * 100, 0), 0)
    expect(report.edgeSummary.reduce((s, e) => s + e.length, 0)).toBeCloseTo(report.parts.reduce((s, p) => s + p.bandedLength, 0), 0)
    expect(report.featureSummary.some((f) => f.type === 'hingeCup')).toBe(true)
    for (const p of report.parts) {
      expect(p.cut.length).toBeGreaterThan(p.finished.length - 20)
      expect(p.finished.thickness).toBeGreaterThan(0)
      expect(p.boardName).toBeTruthy()
    }
  })
})
