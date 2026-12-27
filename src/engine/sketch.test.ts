import { describe, expect, it } from 'vitest'
import {
  SKETCH_MIN_CELL, autoModuleOf, buildSketchCabinet, cellKeyOf, createSketchLayout, exampleSketchLayout, findCellAt, lineAt,
  pruneLines, pruneOverrides, removeLine, scaleSketchLayout, sketchCells, sketchStats, sketchView, snapCoord, sortCells, tryStroke,
} from './sketch'
import { calculateCabinet } from './calc'
import type { SketchLine } from '../types'

const W = 1800
const H = 2400
const line = (id: string, dir: 'h' | 'v', pos: number, a: number, b: number): SketchLine => ({ id, dir, pos, a, b })
const stroke = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 })

describe('自由画柜 · 分区几何', () => {
  it('无分区线时只有一个整格外框', () => {
    const cells = sketchCells(W, H, [])
    expect(cells).toHaveLength(1)
    expect(cells[0]).toMatchObject({ x0: 0, y0: 0, x1: W, y1: H, w: W, h: H })
  })

  it('横线/竖线把所在分区一分为二', () => {
    const h = sketchCells(W, H, [line('l1', 'h', 1750, 0, W)])
    expect(h).toHaveLength(2)
    expect(h.map((c) => [c.y0, c.y1]).sort((a, b) => a[0] - b[0])).toEqual([[0, 1750], [1750, 2400]])
    const v = sketchCells(W, H, [line('l1', 'v', 900, 0, H)])
    expect(v).toHaveLength(2)
    expect(v.map((c) => [c.x0, c.x1]).sort((a, b) => a[0] - b[0])).toEqual([[0, 900], [900, 1800]])
  })

  it('线只贯穿区间覆盖的格子，未覆盖的格子不受影响', () => {
    const lines = [line('v', 'v', 900, 0, H), line('h', 'h', 1200, 0, 900)]
    const cells = sketchCells(W, H, lines)
    expect(cells).toHaveLength(3)
    expect(cells.some((c) => c.x0 === 900 && c.y0 === 0 && c.y1 === H)).toBe(true)
  })

  it('一条线可同时切分区间内的多个子格（先分横再分竖后仍有效）', () => {
    const lines = [
      line('h1', 'h', 495, 0, 980),
      line('v1', 'v', 490, 0, 1200),
    ]
    // 先切出横线格子（需先有 0..980 x 0..1200 这格）：直接构造整格更直观
    const cells = sketchCells(980, 1200, [line('h1', 'h', 495, 0, 980), line('v1', 'v', 490, 0, 1200)])
    // 第一条线切成上下两格（0..495 / 495..1200）；第二条 v 线贯穿 0..1200，同时切开两格 → 4 格
    expect(cells).toHaveLength(4)
    expect(cells.every((c) => ['0-0-490-495', '490-0-980-495', '0-495-490-1200', '490-495-980-1200'].includes(c.key))).toBe(true)
    expect(lines).toHaveLength(2)
  })

  it('不匹配任何格子的线不会产生分区', () => {
    const cells = sketchCells(W, H, [line('x', 'v', 500, 1200, 1300)])
    expect(cells).toHaveLength(1)
  })

  it('分区 key 由几何坐标构成，排序从上到下、从左到右', () => {
    const lines = [line('h1', 'h', 1750, 0, W), line('v1', 'v', 900, 1750, 2400), line('v2', 'v', 980, 0, 1750)]
    const sorted = sortCells(sketchCells(W, H, lines))
    expect(sorted[0].key).toBe(cellKeyOf({ x0: 0, y0: 1750, x1: 900, y1: 2400 }))
    expect(sorted[1].key).toBe(cellKeyOf({ x0: 900, y0: 1750, x1: 1800, y1: 2400 }))
    expect(sorted[2].key).toBe(cellKeyOf({ x0: 0, y0: 0, x1: 980, y1: 1750 }))
    expect(sorted[3].key).toBe(cellKeyOf({ x0: 980, y0: 0, x1: 1800, y1: 1750 }))
  })

  it('findCellAt 命中内部格子，边界/外部取最近格子', () => {
    const cells = sketchCells(W, H, [line('v', 'v', 900, 0, H)])
    expect(findCellAt(cells, 450, 1000)!.x1).toBe(900)
    expect(findCellAt(cells, 1200, 1000)!.x0).toBe(900)
    expect(findCellAt(cells, 900, 1000)).not.toBeNull()
    expect(findCellAt(cells, 9000, 9000)).toBeNull()
  })
})

describe('自由画柜 · 划一笔自动贯穿与吸附', () => {
  it('横向笔画在格子内 → 生成贯穿整格宽度的横线并吸附步长', () => {
    const res = tryStroke(W, H, [], stroke(300, 1720, 480, 1744), { step: 10 })
    expect(res.ok).toBe(true)
    expect(res.line).toMatchObject({ dir: 'h', pos: 1730, a: 0, b: W })
    expect(res.parts).toEqual([H - 1730, 1730])
  })

  it('竖向笔画 → 生成贯穿整格高度的竖线', () => {
    const res = tryStroke(W, H, [], stroke(880, 400, 902, 900), { step: 10 })
    expect(res.ok).toBe(true)
    expect(res.line).toMatchObject({ dir: 'v', pos: 890, a: 0, b: H })
  })

  it('斜笔画按主导轴判定方向并自动撑满', () => {
    const res = tryStroke(W, H, [], stroke(300, 600, 700, 640), { step: 10 })
    expect(res.ok).toBe(true)
    expect(res.line!.dir).toBe('h')
    const res2 = tryStroke(W, H, [], stroke(300, 600, 340, 1000), { step: 10 })
    expect(res2.ok).toBe(true)
    expect(res2.line!.dir).toBe('v')
  })

  it('只切分笔画所在的分区，区间等于该格范围', () => {
    const lines = [line('h1', 'h', 1750, 0, W)]
    const res = tryStroke(W, H, lines, stroke(420, 900, 470, 1200), { step: 10 })
    expect(res.ok).toBe(true)
    expect(res.line).toMatchObject({ dir: 'v', pos: 450, a: 0, b: 1750 })
    expect(sketchCells(W, H, [...lines, res.line!])).toHaveLength(3)
  })

  it('吸到相邻分区的已有边界，保持上下对齐', () => {
    // 左侧列 1300 处已有横线；在右侧列画一条接近 1300 的线（步长 10，原值为 1314）→ 吸到 1300
    const lines = [line('v1', 'v', 900, 0, H), line('h1', 'h', 1300, 0, 900)]
    const res = tryStroke(W, H, lines, stroke(1100, 1314, 1400, 1314), { step: 10 })
    expect(res.ok).toBe(true)
    expect(res.line).toMatchObject({ dir: 'h', pos: 1300, a: 900, b: 1800 })
  })

  it('snapCoord：候选范围内吸候选，否则按步长取整', () => {
    expect(snapCoord(1312, [1300], 10)).toBe(1300)
    expect(snapCoord(1234, [], 10)).toBe(1230)
    expect(snapCoord(1236, [1000], 10, 20)).toBe(1240)
  })

  it('太短的笔画给出提示', () => {
    const res = tryStroke(W, H, [], stroke(500, 500, 505, 505))
    expect(res.ok).toBe(false)
    expect(res.reason).toContain('太短')
  })

  it('格子太小不能再分隔时拒绝并说明原因', () => {
    const small = sketchCells(400, 400, [line('h', 'h', 200, 0, 400), line('h2', 'h', 180, 0, 400)])
    // 直接构造 0..180 高的格子太小（< 2*120）
    const res = tryStroke(400, 400, [line('h', 'h', 200, 0, 400), line('h2', 'h', 180, 0, 400)], stroke(100, 60, 300, 90), { minCell: SKETCH_MIN_CELL })
    expect(small).toHaveLength(3)
    expect(res.ok).toBe(false)
    expect(res.reason).toContain('太小')
  })

  it('靠边过近的笔画会被夹到最小分格宽度', () => {
    const res = tryStroke(W, H, [], stroke(200, 50, 600, 50), { step: 10, minCell: 120 })
    expect(res.ok).toBe(true)
    expect(res.line!.pos).toBe(120)
  })

  it('在格子外画线给出提示', () => {
    const res = tryStroke(400, 400, [], stroke(-500, -500, -420, -420))
    expect(res.ok).toBe(false)
  })
})

describe('自由画柜 · 擦除与尺寸变化后的线清理', () => {
  it('擦除命中最近的线并清理因此失效的后续线', () => {
    const lines = [line('h1', 'h', 1750, 0, W), line('v1', 'v', 900, 1750, 2400), line('v2', 'v', 980, 0, 1750)]
    expect(lineAt(W, H, lines, 1500, 1740)?.id).toBe('h1')
    const { lines: next, removed } = removeLine(W, H, lines, 'h1')
    expect(removed?.id).toBe('h1')
    // 删掉 h1 后，v1/v2 的贯穿区间都不再覆盖整格 → 一并清理（可撤销恢复）
    expect(next).toEqual([])
  })

  it('擦除未命中任何线时原样返回', () => {
    const lines = [line('h1', 'h', 1750, 0, W)]
    const res = removeLine(W, H, lines, 'none')
    expect(res.removed).toBeNull()
    expect(res.lines).toBe(lines)
  })

  it('外框变小时越界/失效的线被 pruneLines 丢弃', () => {
    const lines = [line('h1', 'h', 1750, 0, W), line('h2', 'h', 2100, 0, W)]
    const kept = pruneLines(1800, 1800, lines)
    expect(kept.map((l) => l.id)).toEqual(['h1'])
  })

  it('清理已消失分区的用户功能指定', () => {
    const lines = [line('v', 'v', 900, 0, H)]
    const cells = sketchCells(W, H, lines)
    const overrides = { [cells[0].key]: 'drawer' as const, '1-1-2-2': 'door' as const }
    const cleaned = pruneOverrides(overrides, W, H, lines)
    expect(Object.keys(cleaned)).toEqual([cells[0].key])
  })
})

describe('自由画柜 · 自动功能识别', () => {
  it('纵向高格：宽做挂衣区，窄做层板格', () => {
    const outer = { width: W, height: H }
    expect(autoModuleOf({ x0: 0, y0: 0, x1: 800, y1: 1500, w: 800, h: 1500 }, outer, [])).toBe('hanging')
    expect(autoModuleOf({ x0: 0, y0: 0, x1: 300, y1: 1500, w: 300, h: 1500 }, outer, [])).toBe('shelf')
  })

  it('顶部格子：窄平开门、宽对开门、超高非顶格按中间规则', () => {
    const outer = { width: W, height: H }
    expect(autoModuleOf({ x0: 0, y0: 1700, x1: 600, y1: 2400, w: 600, h: 700 }, outer, [])).toBe('door')
    expect(autoModuleOf({ x0: 0, y0: 1700, x1: 900, y1: 2400, w: 900, h: 700 }, outer, [])).toBe('doubleDoor')
  })

  it('小格归类为抽屉，底部窄条归类为鞋架/抽屉', () => {
    const outer = { width: W, height: H }
    expect(autoModuleOf({ x0: 0, y0: 500, x1: 500, y1: 760, w: 500, h: 260 }, outer, [])).toBe('drawer')
    expect(autoModuleOf({ x0: 0, y0: 0, x1: 1800, y1: 230, w: 1800, h: 230 }, outer, [])).toBe('shoe')
    expect(autoModuleOf({ x0: 0, y0: 0, x1: 420, y1: 210, w: 420, h: 210 }, outer, [])).toBe('drawer')
    expect(autoModuleOf({ x0: 0, y0: 0, x1: 1200, y1: 220, w: 1200, h: 220 }, outer, [])).toBe('shoe')
  })

  it('下方紧邻抽屉的中格识别为展示格', () => {
    const outer = { width: W, height: H }
    const below = { x0: 0, y0: 495, x1: 980, y1: 760, w: 980, h: 265 }
    const cell = { x0: 0, y0: 760, x1: 980, y1: 1500, w: 980, h: 740 }
    expect(autoModuleOf(cell, outer, [cell, below])).toBe('niche')
    expect(autoModuleOf(cell, outer, [cell])).toBe('shelf')
  })

  it('经典示例布局自动识别出 2 对开门 + 4 抽屉 + 挂衣区 + 展示格 + 鞋架', () => {
    const cells = sketchView(exampleSketchLayout())
    expect(cells).toHaveLength(9)
    const count = (m: string) => cells.filter((c) => c.module === m).length
    expect(count('doubleDoor')).toBe(2)
    expect(count('drawer')).toBe(4)
    expect(count('hanging')).toBe(1)
    expect(count('niche')).toBe(1)
    expect(count('shoe')).toBe(1)
    expect(cells.every((c) => c.manual === false && c.module === c.auto)).toBe(true)
  })

  it('用户手动指定的功能覆盖自动识别，auto 等同自动', () => {
    const layout = exampleSketchLayout()
    const hangingCell = sketchView(layout).find((c) => c.auto === 'hanging')!
    const layout2 = { ...layout, overrides: { [hangingCell.key]: 'shelf' as const } }
    const cells2 = sketchView(layout2)
    const changed = cells2.find((c) => c.key === hangingCell.key)!
    expect(changed.module).toBe('shelf')
    expect(changed.auto).toBe('hanging')
    expect(changed.manual).toBe(true)
    const layout3 = { ...layout, overrides: { [hangingCell.key]: 'auto' as const } }
    expect(sketchView(layout3).find((c) => c.key === hangingCell.key)!.module).toBe('hanging')
  })
})

describe('自由画柜 · 生成真实柜体', () => {
  const built = () => buildSketchCabinet(exampleSketchLayout(), { id: 'sk-1', name: '测试画柜', position: [0, 0, 0] })

  it('外框尺寸、材质与草图完整写入柜体', () => {
    const cab = built()
    expect(cab).toMatchObject({ id: 'sk-1', name: '测试画柜', width: 1800, height: 2400, depth: 600, ruleId: 'custom', materialId: 'walnut' })
    expect(cab.sketch?.lines).toHaveLength(7)
    expect(cab.sketch?.doorMaterialId).toBe('white')
  })

  it('生成外框板 + 每条分区线一块隔板 + 抽屉组件板件', () => {
    const cab = built()
    const kinds = (k: string) => cab.panels.filter((p) => p.kind === k).length
    expect(kinds('leftSide')).toBe(1)
    expect(kinds('rightSide')).toBe(1)
    expect(kinds('top')).toBe(1)
    expect(kinds('bottom')).toBe(1)
    expect(kinds('back')).toBe(1)
    expect(kinds('divider') + kinds('fixedShelf')).toBeGreaterThanOrEqual(7)
    expect(kinds('drawerFront')).toBe(4)
    expect(cab.panels.every((p) => p.position.every((n) => Number.isFinite(n)) && p.size.every((n) => n > 0))).toBe(true)
    // 所有板件位于柜体范围内（门板/抽屉面板允许凸出到 D 前方一点）
    expect(cab.panels.every((p) => p.position[0] >= 0 && p.position[0] <= 1800 && p.position[1] >= 0 && p.position[1] <= 2400)).toBe(true)
  })

  it('门板数量、位置与材质：4 扇对开门覆盖顶部两格', () => {
    const cab = built()
    expect(cab.doors).toHaveLength(4)
    expect(cab.doors.every((d) => d.materialId === 'white' && d.type === 'double')).toBe(true)
    expect(cab.doors.every((d) => d.position[1] > 1750 && d.size[1] < 650)).toBe(true)
    // 左右两扇成对，左边铰链左、右边铰链右
    expect(cab.doors.filter((d) => d.hingeSide === 'left')).toHaveLength(2)
    expect(cab.doors.filter((d) => d.hingeSide === 'right')).toHaveLength(2)
    // 门板宽 + 门缝 = 格子净宽
    const leafW = cab.doors[0].size[0]
    expect(Math.abs((leafW * 2 + 9) - (900 - 18))).toBeLessThan(1)
  })

  it('4 个抽屉各自带抽屉侧板/底板/面板分组', () => {
    const cab = built()
    expect(cab.drawers).toHaveLength(4)
    for (const d of cab.drawers) {
      const group = cab.panels.filter((p) => p.groupId === d.id)
      expect(group.map((p) => p.kind).sort()).toEqual(['drawerBottom', 'drawerFront', 'drawerSide', 'drawerSide'])
    }
    // 抽屉格子区域在 230..760 之间
    expect(cab.drawers.every((d) => d.position[1] > 230 && d.position[1] < 760)).toBe(true)
  })

  it('挂衣区生成挂衣杆+灯带，展示格/鞋架带灯带，层板格生成活动层板', () => {
    const cab = built()
    const rods = cab.hardware.filter((h) => h.type === 'hangerRod')
    expect(rods).toHaveLength(1)
    // 挂衣区在右侧 980..1800 × 230..1750，挂衣杆在其上部
    expect(rods[0].position[0]).toBeGreaterThan(980)
    expect(rods[0].position[1]).toBeGreaterThan(1500)
    const leds = cab.hardware.filter((h) => h.type === 'ledStrip')
    expect(leds.length).toBeGreaterThanOrEqual(3)
    expect(cab.hardware.every((h) => h.position.every((n) => Number.isFinite(n)))).toBe(true)
    const stats = sketchStats(cab)!
    expect(stats).toMatchObject({ cells: 9, drawers: 4, hanging: 1, niche: 1, shoe: 1 })
  })

  it('用户指定功能后生成结果同步变化：抽屉格改为对开门 → 门板增加、抽屉减少', () => {
    const layout = exampleSketchLayout()
    const drawerCell = sketchView(layout).find((c) => c.auto === 'drawer')!
    const cab = buildSketchCabinet({ ...layout, overrides: { [drawerCell.key]: 'doubleDoor' } }, { id: 'sk-2' })
    expect(cab.doors).toHaveLength(6)
    expect(cab.drawers).toHaveLength(3)
    // 挂衣区改为层板格 → 挂衣杆消失、活动层板出现
    const hangCell = sketchView(layout).find((c) => c.auto === 'hanging')!
    const cab2 = buildSketchCabinet({ ...layout, overrides: { [hangCell.key]: 'shelf' } }, { id: 'sk-3' })
    expect(cab2.hardware.filter((h) => h.type === 'hangerRod')).toHaveLength(0)
    expect(cab2.panels.filter((p) => p.kind === 'adjustableShelf').length).toBeGreaterThanOrEqual(3)
  })

  it('单格 600 宽顶柜生成单开门；窄高格生成层板格', () => {
    const lines = [
      line('h1', 'h', 1700, 0, 1800),
      line('v1', 'v', 600, 1700, 2400),
      line('v2', 'v', 280, 0, 1700),
    ]
    const cab = buildSketchCabinet(createSketchLayout({ width: 1800, height: 2400, lines }), { id: 'sk-4' })
    const cells = sketchView({ width: 1800, height: 2400, lines })
    expect(cells.filter((c) => c.auto === 'door')).toHaveLength(1)
    expect(cells.filter((c) => c.auto === 'shelf')).toHaveLength(1)
    const topDoor = cab.doors.find((d) => d.position[1] > 1700)!
    expect(topDoor.type).toBe('leftHinge')
    expect(cab.panels.some((p) => p.kind === 'adjustableShelf')).toBe(true)
  })

  it('calculateCabinet 对画柜生成的柜体原样保留，不被规则重建', () => {
    const cab = built()
    const before = cab.panels.length
    const doorBefore = cab.doors.length
    const after = calculateCabinet(structuredClone(cab))
    expect(after.panels).toHaveLength(before)
    expect(after.doors).toHaveLength(doorBefore)
    expect(after.panels.map((p) => p.id)).toEqual(cab.panels.map((p) => p.id))
    // 没有额外生成规则层板/柜体结构五金
    expect(after.hardware.filter((h) => h.type === 'hangerRod')).toHaveLength(1)
  })

  it('空草图（只有外框）生成一台挂衣区柜体，不报错', () => {
    const cab = buildSketchCabinet(createSketchLayout(), { id: 'sk-5' })
    expect(cab.panels.length).toBeGreaterThanOrEqual(5)
    expect(cab.hardware.filter((h) => h.type === 'hangerRod')).toHaveLength(1)
    expect(cab.doors).toHaveLength(0)
    expect(cab.drawers).toHaveLength(0)
  })

describe('自由画柜 · 整柜缩放 scaleSketchLayout', () => {
  it('按比例缩放分区线并映射手动功能与柜门选项到新格子', () => {
    const layout = exampleSketchLayout()
    const before = sketchView(layout)
    const first = before[0]
    layout.overrides = { [first.key]: 'drawer' }
    layout.cellOpts = { [first.key]: { openDir: 'up', glass: true } }
    const scaled = scaleSketchLayout(layout, 2400, 2800, 700)
    expect(scaled.width).toBe(2400)
    expect(scaled.height).toBe(2800)
    expect(scaled.depth).toBe(700)
    expect(scaled.lines).toHaveLength(layout.lines.length)
    // 横线位置按高度比例、竖线位置按宽度比例缩放
    expect(scaled.lines.find((l) => l.id === 'ex-1')!.pos).toBe(Math.round(1750 * 2800 / 2400))
    expect(scaled.lines.find((l) => l.id === 'ex-3')!.pos).toBe(Math.round(900 * 2400 / 1800))
    const after = sketchView(scaled)
    expect(after.length).toBe(before.length)
    const nx = ((first.x0 + first.x1) / 2) / 1800 * 2400
    const ny = ((first.y0 + first.y1) / 2) / 2400 * 2800
    const target = after.find((c) => nx >= c.x0 && nx <= c.x1 && ny >= c.y0 && ny <= c.y1)!
    expect(target).toBeTruthy()
    expect(scaled.overrides?.[target.key]).toBe('drawer')
    expect(scaled.cellOpts?.[target.key]).toEqual({ openDir: 'up', glass: true })
  })

  it('局部线按比例缩放，缩得过小的局部线自动清理', () => {
    const base = createSketchLayout({
      width: 1800, height: 2400, depth: 600,
      lines: [{ id: 'f1', dir: 'h', pos: 1200, a: 300, b: 900, free: true }, { id: 't1', dir: 'v', pos: 700, a: 0, b: 900, free: true }],
    })
    const grown = scaleSketchLayout(base, 3600, 2400, 600)
    const f = grown.lines.find((l) => l.id === 'f1')!
    expect(f.a).toBe(600)
    expect(f.b).toBe(1800)
    expect(f.free).toBe(true)
    const shrunk = scaleSketchLayout(base, 600, 2400, 600)
    // f1 缩成 200mm 保留；另一条局部线宽 600→200 仍 ≥40mm
    const narrow = createSketchLayout({
      width: 1800, height: 2400, depth: 600,
      lines: [{ id: 'tiny', dir: 'h', pos: 1200, a: 0, b: 200, free: true }],
    })
    const sh2 = scaleSketchLayout(narrow, 300, 2400, 600)
    expect(sh2.lines.some((l) => l.id === 'tiny')).toBe(false)
    void shrunk
  })

  it('缩放后的布局可生成真实板件，宽高深与草图同步', () => {
    const scaled = scaleSketchLayout(exampleSketchLayout(), 2400, 2700, 650)
    const cab = buildSketchCabinet(scaled, { id: 'sk-scale' })
    expect(cab.width).toBe(2400)
    expect(cab.height).toBe(2700)
    expect(cab.depth).toBe(650)
    expect(cab.panels.find((p) => p.kind === 'rightSide')!.position[0]).toBe(2400 - 9)
    expect(cab.sketch!.width).toBe(2400)
    expect(cab.panels.length).toBeGreaterThan(10)
  })
})
})
