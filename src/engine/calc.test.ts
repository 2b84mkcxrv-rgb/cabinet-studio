import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet, createProject } from '../data/factory'
import { calculateCabinet, hardwareList, panelCutList, RULES } from './calc'
import { addVertex, outlineBounds, pointInPolygon, polygonArea, rectOutline, removeVertex, shapeOutline } from './geometry'
import type { Cabinet } from '../types'

const wardrobe = () => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)
const kitchen = () => createCabinet(CATALOG.find((c) => c.category === 'kitchenBase')!)

describe('柜体计算引擎', () => {
  it('标准柜体生成完整板件结构', () => {
    const c = wardrobe()
    const kinds = c.panels.map((p) => p.kind)
    expect(kinds).toContain('leftSide')
    expect(kinds).toContain('rightSide')
    expect(kinds).toContain('top')
    expect(kinds).toContain('bottom')
    expect(kinds).toContain('back')
    expect(kinds.filter((k) => k === 'adjustableShelf').length).toBe(3)
    expect(c.doors.length).toBeGreaterThan(0)
    expect(c.drawers.length).toBe(2)
  })

  it('板件尺寸与柜体参数严格对应', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const top = c.panels.find((p) => p.kind === 'top')!
    expect(left.size[0]).toBe(c.boardThickness)
    expect(left.size[1]).toBe(c.height)
    expect(left.position[0]).toBe(c.boardThickness / 2)
    expect(top.size[0]).toBe(c.width - 2 * c.boardThickness)
    expect(top.position[1]).toBe(c.height - c.boardThickness / 2)
  })

  it('修改宽度后相关板件自动重算', () => {
    const original = wardrobe()
    const changed = calculateCabinet({ ...original, width: 2400 })
    const t = changed.boardThickness
    expect(changed.panels.find((p) => p.kind === 'rightSide')!.position[0]).toBe(2400 - t / 2)
    expect(changed.panels.find((p) => p.kind === 'top')!.size[0]).toBe(2400 - 2 * t)
    expect(changed.doors[0].size[0]).toBeGreaterThan(original.doors[0].size[0])
  })

  it('修改板厚后背板和层板同步更新', () => {
    const c = calculateCabinet({ ...wardrobe(), boardThickness: 25, backThickness: 12 })
    expect(c.panels.find((p) => p.kind === 'leftSide')!.size[0]).toBe(25)
    expect(c.panels.find((p) => p.kind === 'back')!.size[0]).toBe(c.width - 50)
    expect(c.panels.filter((p) => p.kind === 'adjustableShelf')[0].size[2]).toBe(c.depth - 12)
  })

  it('不同计算规则产生不同结构', () => {
    const kitchenC = kitchen()
    const wardrobeC = wardrobe()
    expect(kitchenC.panels.some((p) => p.kind === 'toeKick')).toBe(true)
    expect(kitchenC.panels.some((p) => p.kind === 'adjustableShelf')).toBe(false)
    expect(kitchenC.panels.find((p) => p.kind === 'back')!.size[0]).toBe(kitchenC.width)
    expect(wardrobeC.panels.some((p) => p.kind === 'toeKick')).toBe(false)
    expect(wardrobeC.doors.length).toBe(2)
    expect(RULES.length).toBeGreaterThanOrEqual(4)
  })

  it('抽屉生成面板、侧板、底板并带有可追溯公式', () => {
    const c = wardrobe()
    const drawerPanels = c.panels.filter((p) => p.groupId?.startsWith(`${c.id}-drawer-`))
    expect(drawerPanels.length).toBe(8)
    expect(drawerPanels.filter((p) => p.kind === 'drawerFront').length).toBe(2)
    expect(drawerPanels.filter((p) => p.kind === 'drawerSide').length).toBe(4)
    expect(drawerPanels.filter((p) => p.kind === 'drawerBottom').length).toBe(2)
    expect(drawerPanels[0].trace?.expression).toBeTruthy()
    expect(drawerPanels[0].trace?.inputs).toBeTruthy()
  })

  it('用户设置（材质/开门状态/锁定尺寸）在重算后保留', () => {
    const c = wardrobe()
    const door = c.doors[0]
    door.isOpen = true
    door.materialId = 'glass'
    const panel = c.panels.find((p) => p.kind === 'leftSide')!
    panel.locked = true
    panel.size = [25, 2400, 600]
    const recalculated = calculateCabinet({ ...c, width: 2000 })
    expect(recalculated.doors[0].isOpen).toBe(true)
    expect(recalculated.doors[0].materialId).toBe('glass')
    expect(recalculated.panels.find((p) => p.kind === 'leftSide')!.size[0]).toBe(25)
  })

  it('异形柜沿真实轮廓生成立板', () => {
    const c = createCabinet(CATALOG.find((x) => x.category === 'irregular')!)
    const edges = c.panels.filter((p) => p.kind.startsWith('edge') || p.kind === 'leftSide' || p.kind === 'back')
    expect(edges.length).toBeGreaterThanOrEqual(6)
    expect(edges.some((p) => p.rotation[1] !== 0)).toBe(true)
    expect(c.panels.some((p) => p.extrudeAxis === 'y')).toBe(true)
    expect(c.doors.length).toBeGreaterThan(0)
  })

  it('斜顶柜侧板使用真实多边形轮廓', () => {
    const c = createCabinet(CATALOG.find((x) => x.category === 'stairCabinet')!)
    const side = c.panels.find((p) => p.kind === 'leftSide')!
    expect(side.shapePoints?.length).toBe(4)
    expect(side.rotation[1]).not.toBe(0)
  })

  it('L 型与 U 型柜体按轮廓边数生成立板与门板', () => {
    const l = calculateCabinet({ ...wardrobe(), shape: 'L', outline: [] })
    expect(l.outline.length).toBe(6)
    expect(l.panels.filter((p) => p.kind === 'edgePanel' || p.kind === 'leftSide' || p.kind === 'back').length).toBeGreaterThanOrEqual(6)
    expect(l.doors.length).toBeGreaterThan(0)
    const u = calculateCabinet({ ...wardrobe(), shape: 'U', outline: [] })
    expect(u.outline.length).toBe(8)
    expect(u.panels.length).toBeGreaterThan(l.panels.length)
  })

  it('异形轮廓顶点可在重算与 JSON 往返中保留', () => {
    const custom = calculateCabinet({ ...wardrobe(), shape: 'custom', outline: [[0, 0], [1800, 0], [1800, 500], [1200, 600], [0, 600]] })
    const restored = calculateCabinet(JSON.parse(JSON.stringify(custom)) as Cabinet)
    expect(restored.outline).toEqual(custom.outline)
    expect(restored.panels.some((p) => p.extrudeAxis === 'y')).toBe(true)
  })

  it('门板开合状态、抽屉拉出量与五金旋转角可保存', () => {
    const c = wardrobe()
    c.doors[0].isOpen = true
    c.doors[0].openAngle = -120
    c.drawers[0].extension = 350
    c.hardware[0].spin = 90
    c.hardware[0].extended = 200
    const next = calculateCabinet(c)
    expect(next.doors[0].isOpen).toBe(true)
    expect(next.doors[0].openAngle).toBe(-120)
    expect(next.drawers[0].extension).toBe(350)
    expect(next.hardware[0].spin).toBe(90)
    expect(next.hardware[0].extended).toBe(200)
  })

  it('斜顶落差参数改变侧板轮廓', () => {
    const a = calculateCabinet({ ...wardrobe(), shape: 'slopedTop', shapeParams: { slope: 200 } })
    const b = calculateCabinet({ ...wardrobe(), shape: 'slopedTop', shapeParams: { slope: 600 } })
    const pa = a.panels.find((p) => p.kind === 'leftSide')!.shapePoints!
    const pb = b.panels.find((p) => p.kind === 'leftSide')!.shapePoints!
    expect(pa[2][1]).toBeGreaterThan(pb[2][1])
  })

  it('JSON 序列化后重新计算保持结构一致', () => {
    const c = wardrobe()
    const roundTrip = calculateCabinet(JSON.parse(JSON.stringify(c)) as Cabinet)
    expect(roundTrip.panels.length).toBe(c.panels.length)
    expect(roundTrip.doors.length).toBe(c.doors.length)
    expect(roundTrip.drawers.length).toBe(c.drawers.length)
  })

  it('板件与五金清单按真实数据聚合', () => {
    const project = createProject('测试')
    project.cabinets = [wardrobe(), kitchen()]
    const cut = panelCutList(project.cabinets)
    expect(cut.length).toBeGreaterThan(0)
    expect(cut.every((r) => r.width > 0 && r.height > 0 && r.quantity > 0)).toBe(true)
    const hw = hardwareList(project.cabinets)
    expect(hw.some((r) => r.type === 'drawerSlide')).toBe(true)
    expect(hw.some((r) => r.type === 'hinge')).toBe(true)
  })
})

describe('参数化结构：猫爬架 / 猫城堡 / 金属支架', () => {
  const byCategory = (c: string) => createCabinet(CATALOG.find((x) => x.category === c)!)

  it('猫爬架按层数生成剑麻柱、跳台、猫窝与抓板', () => {
    const c = byCategory('catTree')
    const types = c.hardware.map((h) => h.type)
    expect(types.filter((t) => t === 'catPost').length).toBe(3)
    expect(types.filter((t) => t === 'catPlatform').length).toBe(4)
    expect(types).toContain('catHouse')
    expect(types).toContain('catScratcher')
    expect(types).toContain('catToy')
    expect(c.panels.length).toBe(0)
    expect(c.hardware.every((h) => h.trace?.expression)).toBe(true)
  })

  it('猫爬架层数与平台尺寸改变后五金真实重算', () => {
    const c = byCategory('catTree')
    const changed = calculateCabinet({
      ...c,
      structure: { type: 'catTree', params: { ...c.structure!.params, levels: 5, platformSize: 500 } },
    })
    expect(changed.hardware.filter((h) => h.type === 'catPost').length).toBe(5)
    expect(changed.hardware.find((h) => h.type === 'catPost')!.size[1]).toBeLessThan(c.hardware.find((h) => h.type === 'catPost')!.size[1])
    expect(changed.hardware.find((h) => h.type === 'catPlatform')!.size[0]).toBe(500)
    const changedIds = new Set(changed.hardware.map((h) => h.id))
    expect(c.hardware.every((h) => changedIds.has(h.id))).toBe(true)
  })

  it('猫城堡按塔数生成跳桥、吊床、爬梯与城堡屋', () => {
    const c = byCategory('catCastle')
    const types = c.hardware.map((h) => h.type)
    expect(types.filter((t) => t === 'catPost').length).toBe(9)
    expect(types.filter((t) => t === 'catHouse').length).toBe(2)
    expect(types).toContain('catBridge')
    expect(types).toContain('catHammock')
    expect(types).toContain('catLadder')
    const twoTowers = calculateCabinet({
      ...c, structure: { type: 'catCastle', params: { ...c.structure!.params, towers: 2, bridges: 1 } },
    })
    expect(twoTowers.hardware.filter((h) => h.type === 'catPost').length).toBe(6)
  })

  it('金属支架衣柜生成通天立柱、壁挂托臂、网格层板与挂衣杆', () => {
    const c = byCategory('metalWardrobe')
    const types = c.hardware.map((h) => h.type)
    expect(types.filter((t) => t === 'floorUpright').length).toBe(2)
    expect(types.filter((t) => t === 'slottedUpright').length).toBe(2)
    expect(types.filter((t) => t === 'wallBracket').length).toBe(16)
    expect(types.filter((t) => t === 'wireShelf').length).toBe(4)
    expect(types).toContain('hangerRod')
    expect(types).toContain('railBracket')
    expect(c.panels.length).toBe(0)
    expect(c.hardware.find((h) => h.type === 'wireShelf')!.size[0]).toBe(c.width - 35 * 1.6)
  })

  it('安装方式切换会改变立柱类型', () => {
    const c = byCategory('metalWardrobe')
    const wall = calculateCabinet({ ...c, structure: { type: 'metalFrame', params: { ...c.structure!.params, mount: 'wall' } } })
    const ceiling = calculateCabinet({ ...c, structure: { type: 'metalFrame', params: { ...c.structure!.params, mount: 'ceiling' } } })
    expect(wall.hardware.filter((h) => h.type === 'slottedUpright').length).toBe(4)
    expect(ceiling.hardware.filter((h) => h.type === 'floorUpright').length).toBe(4)
  })

  it('结构五金随柜体尺寸变化同步更新，手动五金位置不被覆盖', () => {
    const c = byCategory('metalWardrobe')
    const manualId = 'manual-bracket'
    c.hardware.push({
      id: manualId, type: 'wallBracket', name: '手动托臂', size: [60, 70, 300],
      position: [123, 456, 789], rotation: [0, 0.4, 0], materialId: 'gray',
      visible: true, spin: 0, extended: 0,
    })
    const wider = calculateCabinet({ ...c, width: 3000 })
    expect(wider.hardware.find((h) => h.type === 'wireShelf')!.size[0]).toBe(3000 - 35 * 1.6)
    const manual = wider.hardware.find((h) => h.id === manualId)!
    expect(manual.position).toEqual([123, 456, 789])
    expect(manual.rotation[1]).toBe(0.4)
  })

  it('手动删除的自动生成部件在改尺寸后保持删除，恢复后可重新生成', () => {
    const c = wardrobe()
    const shelf = c.panels.find((p) => p.kind === 'adjustableShelf')!
    const door = c.doors[0]
    const drawer = c.drawers[0]
    const removed = calculateCabinet({
      ...c,
      panels: c.panels.filter((p) => p.id !== shelf.id),
      doors: c.doors.filter((d) => d.id !== door.id),
      drawers: c.drawers.filter((d) => d.id !== drawer.id),
      removedIds: [shelf.id, door.id, drawer.id],
    })
    expect(removed.panels.some((p) => p.id === shelf.id)).toBe(false)
    expect(removed.doors.some((d) => d.id === door.id)).toBe(false)
    expect(removed.drawers.some((d) => d.id === drawer.id)).toBe(false)

    const resized = calculateCabinet({ ...removed, width: 2400 })
    expect(resized.width).toBe(2400)
    expect(resized.panels.some((p) => p.id === shelf.id)).toBe(false)
    expect(resized.doors.some((d) => d.id === door.id)).toBe(false)
    expect(resized.drawers.some((d) => d.id === drawer.id)).toBe(false)

    const restored = calculateCabinet({ ...resized, removedIds: [] })
    expect(restored.panels.some((p) => p.id === shelf.id)).toBe(true)
    expect(restored.doors.some((d) => d.id === door.id)).toBe(true)
    expect(restored.drawers.some((d) => d.id === drawer.id)).toBe(true)
  })

  it('参数化结构生成的五金也可单独删除且重算不复活', () => {
    const metal = byCategory('metalWardrobe')
    const bracket = metal.hardware.find((h) => h.type === 'wallBracket')!
    const removed = calculateCabinet({ ...metal, hardware: metal.hardware.filter((h) => h.id !== bracket.id), removedIds: [bracket.id] })
    expect(removed.hardware.some((h) => h.id === bracket.id)).toBe(false)
    const changed = calculateCabinet({ ...removed, width: metal.width + 200 })
    expect(changed.hardware.some((h) => h.id === bracket.id)).toBe(false)
    expect(changed.hardware.length).toBe(metal.hardware.length - 1)
  })

  it('结构五金进入五金清单并可 JSON 往返', () => {
    const c = byCategory('catTree')
    const restored = calculateCabinet(JSON.parse(JSON.stringify(c)) as Cabinet)
    expect(restored.hardware.length).toBe(c.hardware.length)
    const project = createProject('猫具测试')
    project.cabinets = [c]
    const list = hardwareList(project.cabinets)
    expect(list.some((r) => String(r.type) === 'catPost')).toBe(true)
    expect(list.some((r) => String(r.type) === 'catHouse')).toBe(true)
    expect(panelCutList(project.cabinets).length).toBe(0)
  })
})

describe('轮廓几何系统', () => {
  it('形状生成正确顶点数', () => {
    expect(rectOutline(1000, 600).length).toBe(4)
    expect(shapeOutline('L', 2000, 600).length).toBe(6)
    expect(shapeOutline('U', 2000, 600).length).toBe(8)
    expect(shapeOutline('trapezoid', 1000, 600).length).toBe(4)
    expect(shapeOutline('arc', 1000, 600).length).toBe(19)
  })

  it('面积与包围盒计算正确', () => {
    expect(polygonArea(rectOutline(1000, 600))).toBe(600000)
    const bb = outlineBounds(shapeOutline('L', 2000, 600))
    expect(bb.width).toBe(2000)
    expect(bb.depth).toBe(600)
  })

  it('点在多边形内判定正确', () => {
    const poly = rectOutline(1000, 600)
    expect(pointInPolygon([500, 300], poly)).toBe(true)
    expect(pointInPolygon([-10, 300], poly)).toBe(false)
  })

  it('节点增删改变轮廓', () => {
    const poly = rectOutline(1000, 600)
    expect(addVertex(poly, 0).length).toBe(5)
    expect(removeVertex(addVertex(poly, 0), 1).length).toBe(4)
    expect(removeVertex(poly, 0).length).toBe(3)
    expect(removeVertex(removeVertex(poly, 0), 0).length).toBe(3)
  })
})
