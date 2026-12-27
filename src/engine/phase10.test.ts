import { describe, expect, it } from 'vitest'
import type { Cabinet, SketchLayout, SketchLine } from '../types'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { applyCutJobs, countCutPieces } from './cut'
import { createCompartmentBoards } from './edit'
import { blockAtPoint, cabinetBlocks, makeAddedDrawer, pickTargetBlock, syncDrawerPanels } from './components'
import { mergeLineInto, sketchCellLabel, sketchView, tryContinueLine } from './sketch'

const wardrobe = (): Cabinet => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)
function idGen() {
  let n = 0
  return () => `p10-${++n}`
}

describe('正视图画线分柜（createCompartmentBoards）', () => {
  it('横向画线：在包含划线的分块里生成贯穿该块的层板，尺寸匹配分块与柜深', () => {
    const c = wardrobe()
    const blocks = cabinetBlocks(c)
    const b = blocks[0]
    const coord = (b.y0 + b.y1) / 2
    const boards = createCompartmentBoards(c, 'h', coord, idGen())
    expect(boards.length).toBeGreaterThanOrEqual(1)
    const forB = boards.find((p) => Math.abs(p.position[0] - (b.x0 + b.x1) / 2) < 0.5)
    expect(forB).toBeTruthy()
    expect(forB!.kind).toBe('fixedShelf')
    expect(forB!.name).toMatch(/^画线层板 \d+$/)
    expect(forB!.size[0]).toBeCloseTo(Math.max(c.boardThickness || 18, b.w), 5)
    expect(forB!.size[1]).toBeCloseTo(c.boardThickness || 18, 5)
    expect(forB!.position[1]).toBeCloseTo(coord, 5)
    expect(forB!.customized).toBe(true)
    for (const p of boards) {
      expect(p.position[1]).toBeCloseTo(coord, 5)
      expect(p.size[2]).toBeCloseTo(c.depth - (c.backThickness || 9), 5)
    }
  })

  it('竖向画线：在分块里生成竖隔板，并可按 span 只分到划过的分块', () => {
    const c = wardrobe()
    const blocks = cabinetBlocks(c)
    const b = blocks[0]
    const coord = (b.x0 + b.x1) / 2
    const boards = createCompartmentBoards(c, 'v', coord, idGen())
    expect(boards.length).toBeGreaterThanOrEqual(1)
    const forB = boards.find((p) => Math.abs(p.position[1] - (b.y0 + b.y1) / 2) < 0.5)
    expect(forB).toBeTruthy()
    expect(forB!.kind).toBe('divider')
    expect(forB!.name).toMatch(/^画线隔板 \d+$/)
    expect(forB!.size[1]).toBeCloseTo(Math.max(c.boardThickness || 18, b.h), 5)
    expect(forB!.position[0]).toBeCloseTo(coord, 5)
    // 划线 span 只落在 b 的竖直范围内：只分列 b 所在的那一列分块
    const narrow = createCompartmentBoards(c, 'v', coord, idGen(), { span: [b.y0 + 5, b.y1 - 5] })
    expect(narrow.length).toBeGreaterThanOrEqual(1)
    expect(narrow.every((p) => Math.abs(p.position[1] - (b.y0 + b.y1) / 2) < b.h)).toBe(true)
  })

  it('靠边太近（<40mm）或自由拼装区不生成板件', () => {
    const c = wardrobe()
    const b = cabinetBlocks(c)[0]
    expect(createCompartmentBoards(c, 'h', b.y0 + 20, idGen()).some((p) => Math.abs(p.position[0] - (b.x0 + b.x1) / 2) < 0.5)).toBe(false)
    expect(createCompartmentBoards({ ...c, freeform: true }, 'h', (b.y0 + b.y1) / 2, idGen())).toEqual([])
    expect(createCompartmentBoards({ ...c, sketch: { width: 100, height: 100, depth: 100, lines: [] } as unknown as SketchLayout }, 'h', (b.y0 + b.y1) / 2, idGen())).toEqual([])
  })
})

describe('笔触落点分块（blockAtPoint）', () => {
  it('点在分块内取包含该点的最小分块，点在附近取最近分块，太远返回 null', () => {
    const blocks = cabinetBlocks(wardrobe())
    const target = blocks[0]
    const inside = blockAtPoint(blocks, (target.x0 + target.x1) / 2, (target.y0 + target.y1) / 2)
    expect(inside?.x0).toBe(target.x0)
    expect(inside?.y0).toBe(target.y0)
    const near = blockAtPoint(blocks, target.x0 - 40, (target.y0 + target.y1) / 2, 80)
    expect(near).toBeTruthy()
    const far = blockAtPoint(blocks, -5000, -5000, 100)
    expect(far).toBeNull()
  })
})

describe('抽屉改位置/大小后板件同步（syncDrawerPanels）', () => {
  it('抽屉尺寸 / 位置变化时，抽面、侧板、底板同步跟随', () => {
    const c0 = wardrobe()
    const block = pickTargetBlock(cabinetBlocks(c0), 'drawer')!
    const res = makeAddedDrawer(c0, block, 'dr-p10', 1)
    const c1: Cabinet = { ...c0, drawers: [...c0.drawers, res.drawer], panels: [...c0.panels, ...res.panels] }
    const moved = { ...res.drawer, size: [res.drawer.size[0] + 100, res.drawer.size[1] + 50, res.drawer.size[2]] as [number, number, number], position: [res.drawer.position[0] + 40, res.drawer.position[1] + 30, res.drawer.position[2]] as [number, number, number] }
    const panels = syncDrawerPanels(c1, moved)
    const front = panels.find((p) => p.id === 'dr-p10-front')!
    expect(front.size[0]).toBeCloseTo(moved.size[0], 5)
    expect(front.size[1]).toBeCloseTo(moved.size[1], 5)
    expect(front.position[0]).toBeCloseTo(moved.position[0], 5)
    expect(front.position[1]).toBeCloseTo(moved.position[1], 5)
    const sides = panels.filter((p) => p.groupId === 'dr-p10' && p.kind === 'drawerSide')
    expect(sides).toHaveLength(2)
    expect(sides[0].size[2]).toBeCloseTo(moved.size[2], 5)
    expect(sides[0].size[1]).toBeCloseTo(Math.max(40, moved.size[1] - (c1.doorGap ?? 3)), 5)
    expect(Math.abs(sides[1].position[0] - sides[0].position[0])).toBeGreaterThan(moved.size[0] * 0.5)
    const bottom = panels.find((p) => p.id === 'dr-p10-bottom')!
    expect(bottom.size[0]).toBeCloseTo(Math.max(40, moved.size[0] - (c1.boardThickness || 18) * 2), 5)
    expect(bottom.position[2]).toBeCloseTo(moved.position[2], 5)
  })
})

describe('侧视图只切左侧板 / 右侧板（onlyKind / kindFilter）', () => {
  it('onlyKind=leftSide 只把左侧板一分为二，右侧板保持整体；数量统计一致', () => {
    const c = wardrobe()
    const rightBefore = c.panels.find((p) => p.kind === 'rightSide')!
    const job = { cabinetId: c.id, onlyKind: 'leftSide' as const, spec: { plane: 'side' as const, orientation: 'vertical' as const, coord: c.depth / 2, span: [0, c.height] as [number, number], snap: 0 } }
    const count = countCutPieces([c], [job])
    const res = applyCutJobs([c], [job])
    expect(count).toBe(1)
    expect(res.pieces).toBe(1)
    const after = res.cabinets[0]
    const leftPieces = after.panels.filter((p) => p.name.startsWith('左侧板·切'))
    expect(leftPieces).toHaveLength(2)
    expect(after.panels.find((p) => p.id === rightBefore.id)).toBeTruthy()
    expect(after.panels.some((p) => p.name.startsWith('右侧板·切'))).toBe(false)
  })

  it('kindFilter=rightSide 只切右侧板，左侧板保持整体', () => {
    const c = wardrobe()
    const res = applyCutJobs([c], [{ cabinetId: c.id, spec: { plane: 'side', orientation: 'vertical', coord: c.depth / 2, span: [0, c.height], snap: 0 } }], { kindFilter: ['rightSide'] })
    const after = res.cabinets[0]
    expect(after.panels.filter((p) => p.name.startsWith('右侧板·切'))).toHaveLength(2)
    expect(after.panels.some((p) => p.name.startsWith('左侧板·切'))).toBe(false)
  })
})

describe('自由画柜：续画合并与自定义标识', () => {
  it('mergeLineInto：同方向、位置相近且相邻的线段并成一条；间隔过大不合并', () => {
    const lines: SketchLine[] = [{ id: 'l1', dir: 'v', pos: 600, a: 0, b: 1000 }]
    const merged = mergeLineInto(lines, { id: 'l2', dir: 'v', pos: 606, a: 980, b: 1400 }, 1800, 2400)
    expect(merged.merged).toBe(true)
    expect(merged.lines).toHaveLength(1)
    expect(merged.line.id).toBe('l1')
    expect(merged.line.pos).toBe(600)
    expect(merged.line.a).toBe(0)
    expect(merged.line.b).toBe(1400)
    const far = mergeLineInto(lines, { id: 'l3', dir: 'v', pos: 606, a: 1400, b: 2000 }, 1800, 2400)
    expect(far.merged).toBe(false)
    expect(far.lines).toHaveLength(1)
  })

  it('tryContinueLine：按着已有线末端续画自动延长（整格贯穿到相邻格边界 / 按笔触长度到吸附终点）', () => {
    const lines: SketchLine[] = [{ id: 'l1', dir: 'v', pos: 600, a: 0, b: 1000 }]
    const full = tryContinueLine(1800, 2400, lines, { x0: 606, y0: 980, x1: 604, y1: 1600 }, { step: 10 })
    expect(full?.ok).toBe(true)
    expect(full!.line!.id).toBe('l1')
    expect(full!.line!.a).toBe(0)
    expect(full!.line!.b).toBe(2400)
    const stroke = tryContinueLine(1800, 2400, lines, { x0: 606, y0: 980, x1: 604, y1: 1600 }, { step: 10, freeLength: true })
    expect(stroke?.ok).toBe(true)
    expect(stroke!.line!.b).toBeGreaterThanOrEqual(1590)
    expect(stroke!.line!.b).toBeLessThanOrEqual(1610)
    // 横向线尾端续画
    const hLines: SketchLine[] = [{ id: 'h1', dir: 'h', pos: 1200, a: 0, b: 900 }]
    const hExt = tryContinueLine(1800, 2400, hLines, { x0: 880, y0: 1206, x1: 1500, y1: 1204 }, { step: 10 })
    expect(hExt?.ok).toBe(true)
    expect(hExt!.line!.a).toBe(0)
    expect(hExt!.line!.b).toBe(1800)
    // 不在已有线末端附近 → 不当作续画
    expect(tryContinueLine(1800, 2400, lines, { x0: 900, y0: 300, x1: 900, y1: 800 }, { step: 10 })).toBeNull()
  })

  it('sketchView 支持自定义标识文字，sketchCellLabel 优先显示自定义；内置功能仍正常', () => {
    const base: SketchLayout = { width: 1800, height: 2400, depth: 600, lines: [] }
    const cellKey = sketchView(base)[0].key
    const custom = sketchView({ ...base, overrides: { [cellKey]: '酒格' } })[0]
    expect(custom.custom).toBe('酒格')
    expect(custom.manual).toBe(true)
    expect(custom.module).toBe(custom.auto)
    expect(sketchCellLabel(custom)).toBe('酒格')
    expect(sketchCellLabel(sketchView(base)[0])).toBe('挂衣区')
    const builtin = sketchView({ ...base, overrides: { [cellKey]: 'open' } })[0]
    expect(builtin.custom).toBeUndefined()
    expect(builtin.module).toBe('open')
    expect(sketchCellLabel(builtin)).toBe('开放格')
  })
})
