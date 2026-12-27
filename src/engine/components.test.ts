import { describe, expect, it } from 'vitest'
import type { Cabinet, SketchLayout } from '../types'
import { CATALOG } from '../data/catalog'
import { createCabinet, DEFAULT_SETTINGS } from '../data/factory'
import { calculateCabinet } from './calc'
import { buildSketchCabinet, sketchView } from './sketch'
import {
  cabinetBlocks, coveringParts, makeAddedDoor, makeAddedDrawer, makePegboard, pegboardHoleInfo, pickTargetBlock,
} from './components'

function catalogCabinet(category: string, patch: Partial<Cabinet> = {}): Cabinet {
  const item = CATALOG.find((c) => c.category === category)
  if (!item) throw new Error('missing catalog ' + category)
  const base = createCabinet(item, DEFAULT_SETTINGS)
  return Object.keys(patch).length ? calculateCabinet({ ...base, ...patch }) : base
}

function noDoorBookcase(patch: Partial<Cabinet> = {}): Cabinet {
  const c = catalogCabinet('bookshelf', patch)
  return calculateCabinet({ ...c, shapeParams: { ...c.shapeParams, doorType: 'open' }, doors: [] })
}

describe('柜体分块：按板件净空推导可添加组件的分块', () => {
  it('自由拼装区没有柜体分块', () => {
    const c = catalogCabinet('bookshelf')
    expect(cabinetBlocks({ ...c, freeform: true })).toEqual([])
  })

  it('无门书柜按层板 / 竖隔板划出多块净空（扣除板厚）', () => {
    const cab = noDoorBookcase()
    const blocks = cabinetBlocks(cab)
    expect(blocks.length).toBe((cab.dividerCount + 1) * (cab.shelfCount + 1))
    for (const b of blocks) {
      expect(b.w).toBeGreaterThan(200)
      expect(b.h).toBeGreaterThan(80)
      expect(b.occupied).toBe(false)
      expect(b.x0).toBeGreaterThanOrEqual(cab.boardThickness)
      expect(b.x1).toBeLessThanOrEqual(cab.width - cab.boardThickness + 0.01)
    }
    // 同一列的块在竖直方向不重叠（层板厚度已扣掉）
    const col = blocks.filter((b) => Math.abs(b.x0 - blocks[0].x0) < 0.5).sort((a, b) => a.y0 - b.y0)
    for (let i = 1; i < col.length; i++) expect(col[i].y0).toBeGreaterThanOrEqual(col[i - 1].y1 - 0.01)
  })

  it('默认整柜大门覆盖分块但不匹配单块尺寸：不视为占用，添加时会被替换', () => {
    const cab = catalogCabinet('bookshelf')
    expect(cab.doors.length).toBeGreaterThan(0)
    const blocks = cabinetBlocks(cab)
    const target = pickTargetBlock(blocks, 'door')
    expect(target).toBeTruthy()
    const cover = coveringParts(cab, target!)
    expect(cover.doorIds).toContain(cab.doors[0].id)
  })

  it('画柜成品：指定门的分区视为已有门，空余分区可加门并按分区大小适配', () => {
    const raw: SketchLayout = {
      width: 1200, height: 1200, depth: 600,
      lines: [{ id: 'l1', dir: 'h', pos: 600, a: 0, b: 1200 }],
    }
    const cells = sketchView(raw)
    const top = cells.find((c) => c.y0 >= 599)!
    const bottom = cells.find((c) => c.y1 <= 601)!
    const layout: SketchLayout = { ...raw, overrides: { [top.key]: 'door', [bottom.key]: 'open' } }
    const cab = buildSketchCabinet(layout, { id: 'sk1', name: '画柜', position: [0, 0, 0] })
    const blocks = cabinetBlocks(cab)
    expect(blocks.length).toBe(2)
    const topBlock = blocks.find((b) => b.y0 >= 599)!
    const bottomBlock = blocks.find((b) => b.y1 <= 601)!
    expect(topBlock.occupied).toBe(true)
    expect(topBlock.occupiedBy).toBe('door')
    expect(bottomBlock.occupied).toBe(false)
    const pick = pickTargetBlock(blocks, 'door')
    expect(pick).toBe(bottomBlock)
    const door = makeAddedDoor(cab, pick!, { openDir: 'up' }, 'd-up', 2)
    expect(door.type).toBe('liftUp')
    expect(door.openDir).toBe('up')
    expect(door.size[0]).toBeCloseTo(bottomBlock.w - cab.doorGap * 2, 0)
    expect(door.size[1]).toBeCloseTo(bottomBlock.h - cab.doorGap * 2, 0)
    expect(door.position[0]).toBeCloseTo((bottomBlock.x0 + bottomBlock.x1) / 2, 1)
    expect(door.position[2]).toBeCloseTo(cab.depth + door.thickness / 2 + cab.doorGap, 1)
    // 指定已占用的分块：返回该块（将替换原有门）
    expect(pickTargetBlock(blocks, 'door', blocks.indexOf(topBlock))).toBe(topBlock)
  })
})

describe('组件库添加门 / 抽屉 / 洞洞板：按分块大小自适应', () => {
  it('左开 / 右开 / 上翻 / 下翻 / 玻璃门 生成的类型与开向正确', () => {
    const cab = noDoorBookcase()
    const block = pickTargetBlock(cabinetBlocks(cab), 'door')!
    const cases: Array<[Parameters<typeof makeAddedDoor>[2], string, string | undefined]> = [
      [{ openDir: 'left' }, 'leftHinge', undefined],
      [{ openDir: 'right' }, 'rightHinge', undefined],
      [{ openDir: 'up' }, 'liftUp', undefined],
      [{ openDir: 'down' }, 'flipDown', undefined],
      [{ openDir: 'left', glass: true }, 'leftHinge', 'glass'],
    ]
    for (const [opts, type, mat] of cases) {
      const d = makeAddedDoor(cab, block, opts, 'd-' + type, 1)
      expect(d.type).toBe(type)
      expect(d.openDir).toBe(opts.openDir)
      expect(d.customized).toBe(true)
      expect(d.size[0]).toBeCloseTo(block.w - cab.doorGap * 2, 1)
      expect(d.size[1]).toBeCloseTo(block.h - cab.doorGap * 2, 1)
      expect(d.size[0]).toBeLessThanOrEqual(block.w)
      expect(d.size[1]).toBeLessThanOrEqual(block.h)
      if (mat) expect(d.materialId).toBe(mat)
    }
  })

  it('抽屉：矮分块整格适配面板，高分块取 260mm 靠底部；生成面板 / 侧板 / 底板', () => {
    const cab = noDoorBookcase()
    const blocks = cabinetBlocks(cab)
    const low = [...blocks].sort((a, b) => a.h - b.h)[0]
    const { drawer, panels } = makeAddedDrawer(cab, low, 'dr1', 1)
    expect(drawer.customized).toBe(true)
    expect(drawer.size[0]).toBeCloseTo(Math.min(low.w, 3000) - cab.doorGap * 2, 0)
    if (low.h <= 620) expect(drawer.size[1]).toBeCloseTo(low.h - cab.doorGap * 2, 0)
    expect(drawer.position[0]).toBeCloseTo((low.x0 + low.x1) / 2, 1)
    expect(panels.length).toBe(4)
    expect(panels.every((p) => p.groupId === 'dr1' && p.customized)).toBe(true)
    const front = panels.find((p) => p.kind === 'drawerFront')!
    expect(front.size[0]).toBeCloseTo(drawer.size[0], 1)
    expect(front.size[1]).toBeCloseTo(drawer.size[1], 1)
    // 高分块：面板高度封顶 260，靠分块底部
    const tall = { x0: 0, y0: 100, x1: 500, y1: 1100, w: 500, h: 1000, occupied: false }
    const res = makeAddedDrawer(cab, tall, 'dr2', 2)
    expect(res.drawer.size[1]).toBe(260)
    expect(res.drawer.position[1]).toBeCloseTo(100 + cab.doorGap + 130, 1)
  })

  it('洞洞板：按分块尺寸适配、阵列圆孔落在板内且不超过 300 孔', () => {
    const cab = noDoorBookcase()
    const block = pickTargetBlock(cabinetBlocks(cab), 'pegboard')!
    const panel = makePegboard(cab, block, 'pg1')
    expect(panel.name).toBe('洞洞板')
    expect(panel.size[0]).toBeLessThanOrEqual(block.w)
    expect(panel.size[1]).toBeLessThanOrEqual(block.h)
    expect(panel.size[0]).toBeCloseTo(Math.round(block.w - 24), 0)
    expect(panel.holes?.length).toBeGreaterThan(10)
    expect(panel.holes!.length).toBeLessThanOrEqual(300)
    expect(panel.shapePoints?.length).toBe(4)
    expect(panel.extrudeAxis).toBe('z')
    expect(panel.position[2]).toBeGreaterThan(9)
    const halfW = panel.size[0] / 2, halfH = panel.size[1] / 2
    for (const hole of panel.holes!) {
      for (const [x, y] of hole) {
        expect(Math.abs(x)).toBeLessThan(halfW)
        expect(Math.abs(y)).toBeLessThan(halfH)
      }
    }
    const info = pegboardHoleInfo(panel.size[0], panel.size[1])
    expect(info.holeCount).toBe(panel.holes!.length)
    expect(info.step).toBeGreaterThanOrEqual(45)
  })

  it('规则重算保留手动添加的门 / 抽屉 / 洞洞板（及抽屉箱体），不会被清理', () => {
    const cab = noDoorBookcase()
    const block = pickTargetBlock(cabinetBlocks(cab), 'door')!
    const door = makeAddedDoor(cab, block, { openDir: 'down' }, 'manual-door-1', 1)
    const { drawer, panels } = makeAddedDrawer(cab, block, 'manual-drawer-1', 1)
    const peg = makePegboard(cab, block, 'manual-peg-1')
    const next = calculateCabinet({ ...cab, width: cab.width + 100, doors: [door], drawers: [drawer], panels: [...cab.panels, ...panels, peg] })
    expect(next.doors.some((d) => d.id === 'manual-door-1' && d.type === 'flipDown')).toBe(true)
    expect(next.drawers.some((d) => d.id === 'manual-drawer-1')).toBe(true)
    expect(next.panels.some((p) => p.id === 'manual-peg-1' && (p.holes?.length ?? 0) > 0)).toBe(true)
    expect(next.panels.filter((p) => p.groupId === 'manual-drawer-1').length).toBe(4)
  })
})
