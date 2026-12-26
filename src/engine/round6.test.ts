import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { calculateCabinet } from './calc'
import { buildSketchCabinet, createSketchLayout, sketchCells } from './sketch'
import type { SketchLayout, SketchLine } from '../types'

const lines: SketchLine[] = [{ id: 'h1', dir: 'h', pos: 1200, a: 0, b: 1000 }]

describe('第六轮功能：柜门开向 / 玻璃门 / 抽拉置物架 / 金属结构 / 笔触拖动持久化', () => {
  it('画柜：柜门可选上翻/下翻/左右翻/推拉、玻璃门；格子可选抽拉置物架并生成多层网篮五金', () => {
    const cells = sketchCells(1000, 2000, lines)
    const lower = cells.find((c) => c.y1 <= 1200)!
    const upper = cells.find((c) => c.y0 >= 1200)!
    const layout: SketchLayout = {
      ...createSketchLayout({ width: 1000, height: 2000, depth: 600 }),
      lines,
      overrides: {
        [upper.key]: 'door',
        [lower.key]: 'pullOut',
      },
      cellOpts: { [upper.key]: { openDir: 'up', glass: true } },
    }
    const cab = buildSketchCabinet(layout, { id: 'sk1', name: '画柜测试' })
    const door = cab.doors.find((d) => d.type === 'liftUp')
    expect(door).toBeTruthy()
    expect(door!.glass).toBe(true)
    expect(door!.openDir).toBe('up')
    expect(door!.openAngle).toBe(85)
    const racks = cab.hardware.filter((h) => h.type === 'pullOutShelf')
    expect(racks.length).toBeGreaterThanOrEqual(1)
  })

  it('画柜：下翻 / 右翻 / 推拉 与不透明门切换', () => {
    const cells = sketchCells(1000, 2000, [
      { id: 'h1', dir: 'h', pos: 1400, a: 0, b: 1000 },
      { id: 'h2', dir: 'h', pos: 700, a: 0, b: 1000 },
    ])
    expect(cells).toHaveLength(3)
    const sorted = [...cells].sort((a, b) => a.y0 - b.y0)
    const layout: SketchLayout = {
      ...createSketchLayout({ width: 1000, height: 2000, depth: 600 }),
      lines: [{ id: 'h1', dir: 'h', pos: 1400, a: 0, b: 1000 }, { id: 'h2', dir: 'h', pos: 700, a: 0, b: 1000 }],
      overrides: {
        [sorted[0].key]: 'door',
        [sorted[1].key]: 'door',
        [sorted[2].key]: 'doubleDoor',
      },
      cellOpts: {
        [sorted[0].key]: { openDir: 'down' },
        [sorted[1].key]: { openDir: 'slide' },
        [sorted[2].key]: { openDir: 'right' },
      },
    }
    const cab = buildSketchCabinet(layout, { id: 'sk2' })
    expect(cab.doors.find((d) => d.openDir === 'down')?.type).toBe('flipDown')
    expect(cab.doors.find((d) => d.openDir === 'slide')?.type).toBe('sliding')
    expect(cab.doors.filter((d) => d.openDir === 'right').every((d) => d.type === 'double')).toBe(true)
    // 未勾选玻璃门：不是玻璃门
    expect(cab.doors.every((d) => !d.glass)).toBe(true)
  })

  it('金属结构五金可拖动持久化：重新计算仍保留手动位置/尺寸/旋转', () => {
    const cab = createCabinet(CATALOG.find((c) => c.category === 'metalWardrobe')!)
    expect(cab.structure?.type).toBe('metalFrame')
    const first = calculateCabinet(cab)
    const main = first.hardware.find((h) => h.id.includes('-gen-'))!
    expect(main).toBeTruthy()
    const moved = {
      ...first,
      hardware: first.hardware.map((h) => h.id === main.id
        ? { ...h, position: [h.position[0] + 123, h.position[1] + 45, h.position[2] - 30] as typeof h.position, size: [h.size[0] * 0.8, h.size[1], h.size[2]] as typeof h.size, customized: true }
        : h),
    }
    const again = calculateCabinet(moved)
    const kept = again.hardware.find((h) => h.id === main.id)!
    expect(kept.position[0]).toBeCloseTo(main.position[0] + 123, 0)
    expect(kept.position[1]).toBeCloseTo(main.position[1] + 45, 0)
    expect(kept.size[0]).toBeCloseTo(main.size[0] * 0.8, 0)
    expect(kept.customized).toBe(true)
  })

  it('画柜柜体可叠加金属结构：保留画柜板件与五金，并追加真实金属支架五金', () => {
    const cab0 = buildSketchCabinet({ ...createSketchLayout({ width: 900, height: 1900, depth: 500 }), lines: [] }, { id: 'sk3' })
    const withFrame = calculateCabinet({
      ...cab0,
      structure: { type: 'metalFrame', params: { mount: 'both', uprights: 4, levels: 3, postSize: 35, shelfDepth: 300, hanger: 1 } },
    })
    const gen = withFrame.hardware.filter((h) => h.id.includes('-gen-'))
    expect(gen.length).toBeGreaterThan(0)
    expect(withFrame.panels.length).toBe(cab0.panels.length)
  })

  it('参数化板件被手写笔改过（customized）后重算保持自定义尺寸与位置', () => {
    const cab = calculateCabinet(createCabinet(CATALOG.find((c) => c.category === 'bookshelf')!))
    const shelf = cab.panels.find((p) => p.kind === 'fixedShelf' || p.kind === 'adjustableShelf')!
    const edited = {
      ...cab,
      panels: cab.panels.map((p) => p.id === shelf.id ? { ...p, size: [p.size[0] - 60, p.size[1], p.size[2] - 40] as typeof p.size, position: [p.position[0] + 10, p.position[1], p.position[2]] as typeof p.position, customized: true } : p),
    }
    const again = calculateCabinet(edited)
    const kept = again.panels.find((p) => p.id === shelf.id)!
    expect(kept.size[0]).toBe(shelf.size[0] - 60)
    expect(kept.size[2]).toBe(shelf.size[2] - 40)
    expect(kept.position[0]).toBeCloseTo(shelf.position[0] + 10, 0)
  })
})
