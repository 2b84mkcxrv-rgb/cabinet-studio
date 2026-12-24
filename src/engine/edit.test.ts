import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { calculateCabinet } from './calc'
import { cutCabinetPanels } from './cut'
import { createManualBoard, resizeBox, resizeCabinetBox } from './edit'

const wardrobe = () => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)
function idGen() {
  let n = 0
  return () => `test-cut-${++n}`
}

describe('切割板件', () => {
  it('水平切割线把左右侧板 / 背板等竖向板件一分为二，并记录原自动板件不再复活', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const coord = Math.round(c.height / 2)
    const res = cutCabinetPanels(c, { plane: 'front', orientation: 'horizontal', coord, span: [0, c.width] }, { makeId: idGen() })
    expect(res.pieces).toBeGreaterThanOrEqual(3)
    expect(res.cabinet.panels.some((p) => p.id === left.id)).toBe(false)
    expect(res.cabinet.removedIds).toContain(left.id)
    const pieces = res.cabinet.panels.filter((p) => p.name.startsWith('左侧板·切'))
    expect(pieces.length).toBe(2)
    expect(pieces[0].size[1] + pieces[1].size[1]).toBeCloseTo(left.size[1], 5)
    expect(Math.min(pieces[0].position[1], pieces[1].position[1])).toBeGreaterThanOrEqual(left.position[1] - left.size[1] / 2)
    expect(Math.max(pieces[0].position[1], pieces[1].position[1])).toBeLessThanOrEqual(left.position[1] + left.size[1] / 2)
    expect(pieces.every((p) => p.customized && p.materialId === left.materialId)).toBe(true)

    // 重算后切割出来的手动板件保留，原板件因 removedIds 不再重新生成
    const recalculated = calculateCabinet({ ...res.cabinet, width: res.cabinet.width + 80 })
    expect(recalculated.panels.some((p) => p.id === left.id)).toBe(false)
    expect(recalculated.panels.filter((p) => p.name.startsWith('左侧板·切')).length).toBe(2)
    // 手动切出来的板件尺寸不随柜体宽度重算改变
    const recalculatedPieces = recalculated.panels.filter((p) => p.name.startsWith('左侧板·切'))
    expect(recalculatedPieces.map((p) => p.size.join('x')).sort()).toEqual(pieces.map((p) => p.size.join('x')).sort())
  })

  it('只切割选中板件：竖直切割层板得到左右两块，数量只增加 1 块', () => {
    const c = wardrobe()
    const shelf = c.panels.find((p) => p.kind === 'adjustableShelf')!
    const before = c.panels.length
    const res = cutCabinetPanels(
      c,
      { plane: 'front', orientation: 'vertical', coord: shelf.position[0], span: [0, c.height] },
      { onlyPanelId: shelf.id, makeId: idGen() },
    )
    expect(res.pieces).toBe(1)
    expect(res.cabinet.panels.length).toBe(before + 1)
    const pieces = res.cabinet.panels.filter((p) => p.name.startsWith(`${shelf.name}·切`))
    expect(pieces.length).toBe(2)
    expect(pieces[0].size[0] + pieces[1].size[0]).toBeCloseTo(shelf.size[0], 5)
    expect(pieces.every((p) => p.size[1] === shelf.size[1] && p.size[2] === shelf.size[2])).toBe(true)
    expect(res.cabinet.removedIds).toContain(shelf.id)
  })

  it('靠近边缘或未穿过的切割线不会产生碎小废料；锁定板件不参与切割', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const tooClose = cutCabinetPanels(c, { plane: 'front', orientation: 'horizontal', coord: 10, span: [0, c.width] }, { onlyPanelId: left.id, makeId: idGen() })
    expect(tooClose.pieces).toBe(0)
    expect(tooClose.cabinet.panels.length).toBe(c.panels.length)

    const locked = { ...c, panels: c.panels.map((p) => (p.id === left.id ? { ...p, locked: true } : p)) }
    const res = cutCabinetPanels(locked, { plane: 'front', orientation: 'horizontal', coord: c.height / 2, span: [0, c.width] }, { onlyPanelId: left.id, makeId: idGen() })
    expect(res.pieces).toBe(0)
  })
})

describe('手写笔加板（层板 / 竖隔板）', () => {
  it('按点按位置吸附并添加层板，重算柜体后手动板件仍保留', () => {
    const c = wardrobe()
    const panel = createManualBoard(c, 'shelf', { x: 300, y: 1234 }, 'manual-shelf-1', 5)
    expect(panel).not.toBeNull()
    expect(panel!.kind).toBe('fixedShelf')
    expect(panel!.name).toBe('手加层板 1')
    expect(panel!.position[1]).toBe(1235)
    expect(panel!.position[0]).toBe(c.width / 2)
    expect(panel!.size[0]).toBe(c.width - 2 * c.boardThickness)
    expect(panel!.size[1]).toBe(c.boardThickness)
    expect(panel!.size[2]).toBe(c.depth - c.backThickness)

    const withBoard = { ...c, panels: [...c.panels, panel!] }
    const recalculated = calculateCabinet({ ...withBoard, width: withBoard.width + 120 })
    const kept = recalculated.panels.find((p) => p.id === 'manual-shelf-1')
    expect(kept).toBeDefined()
    expect(kept!.position[1]).toBe(1235)
    expect(kept!.size[0]).toBe(c.width - 2 * c.boardThickness)
  })

  it('按点按位置添加竖隔板，并对柜体外点击与边缘做保护', () => {
    const c = wardrobe()
    const div = createManualBoard(c, 'divider', { x: 400, y: 900 }, 'manual-div-1', 5)
    expect(div!.kind).toBe('divider')
    expect(div!.name).toBe('手加隔板 1')
    expect(div!.position[0]).toBeGreaterThanOrEqual(c.boardThickness + 40)
    expect(div!.size[0]).toBe(c.boardThickness)
    expect(div!.size[2]).toBe(c.depth - c.backThickness)
    expect(createManualBoard(c, 'divider', { x: -200, y: 900 }, 'x', 5)).toBeNull()
    expect(createManualBoard(c, 'shelf', { x: 200, y: c.height + 100 }, 'y', 5)).toBeNull()
  })
})

describe('手写笔拖动调整大小', () => {
  it('拖正方向面：尺寸增加、另一面固定（位置移动半个增量）', () => {
    const res = resizeBox([100, 200, 300], [50, 100, 150], 0, 1, 40, 10, 5)
    expect(res.size[0]).toBe(140)
    expect(res.position[0]).toBe(70)
    expect(res.size[1]).toBe(200)
    expect(res.position[1]).toBe(100)
  })

  it('拖负方向面：沿正方向拖动为缩小，沿负方向拖动为放大', () => {
    const shrink = resizeBox([100, 200, 300], [50, 100, 150], 0, -1, 30, 10, 5)
    expect(shrink.size[0]).toBe(70)
    // 右面固定在 100，左面移动到 30，中心 = 30 + 35 = 65
    expect(shrink.position[0]).toBe(65)
    const grow = resizeBox([100, 200, 300], [50, 100, 150], 2, -1, -45, 10, 5)
    expect(grow.size[2]).toBe(345)
    expect(grow.position[2]).toBe(127.5)
  })

  it('尺寸夹紧到最小值并按捕捉步长吸附', () => {
    const clamped = resizeBox([30, 200, 300], [15, 100, 150], 0, 1, -100, 20, 5)
    expect(clamped.size[0]).toBe(20)
    const snapped = resizeBox([98, 200, 300], [49, 100, 150], 0, 1, 5, 10, 5)
    expect(snapped.size[0]).toBe(105)
  })

  it('整柜缩放：正方向扩展原点不动，负方向扩展原点前移保持另一面固定', () => {
    const base = { width: 1000, height: 2000, depth: 600, position: [0, 0, 0] as [number, number, number] }
    const grow = resizeCabinetBox(base, 0, 1, 120, 100, 5)
    expect(grow.width).toBe(1120)
    expect(grow.position[0]).toBe(0)
    const fromLeft = resizeCabinetBox(base, 0, -1, -80, 100, 5)
    expect(fromLeft.width).toBe(1080)
    expect(fromLeft.position[0]).toBe(-80)
    const shrinkLeft = resizeCabinetBox(base, 2, -1, 100, 100, 5)
    expect(shrinkLeft.depth).toBe(500)
    expect(shrinkLeft.position[2]).toBe(100)
    const minClamp = resizeCabinetBox(base, 1, 1, -5000, 100, 5)
    expect(minClamp.height).toBe(100)
  })
})

describe('手动修改后的板件在重算时保持', () => {
  it('标记 customized 的自动板件重算后保持手动尺寸与位置，其余板件随柜体更新', () => {
    const c = wardrobe()
    const shelf = c.panels.find((p) => p.kind === 'adjustableShelf')!
    const right = c.panels.find((p) => p.kind === 'rightSide')!
    const edited = {
      ...c,
      panels: c.panels.map((p) => (p.id === shelf.id ? { ...p, size: [300, p.size[1], 250] as [number, number, number], position: [123, 456, 150] as [number, number, number], customized: true } : p)),
    }
    const recalculated = calculateCabinet({ ...edited, width: edited.width + 200 })
    const keptShelf = recalculated.panels.find((p) => p.id === shelf.id)!
    expect(keptShelf.size).toEqual([300, 18, 250])
    expect(keptShelf.position).toEqual([123, 456, 150])
    expect(recalculated.panels.find((p) => p.id === right.id)!.position[0]).toBe(c.width + 200 - c.boardThickness / 2)
  })
})
