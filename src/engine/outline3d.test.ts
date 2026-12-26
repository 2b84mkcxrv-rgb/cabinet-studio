import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { calculateCabinet } from './calc'
import type { Cabinet, Vec2 } from '../types'

const base = (): Cabinet => {
  const c = createCabinet(CATALOG.find((x) => x.category === 'bookshelf')!)
  return { ...c, shape: 'custom', shelfCount: 2, drawerCount: 0 }
}

describe('异形轮廓三方向真实三维生成（正面 / 俯视 / 侧面）', () => {
  it('俯视方向（缺省）：轮廓仍作为平面占地，底板/顶板沿 Y 挤出', () => {
    const W = 1000, D = 600
    const outline: Vec2[] = [[0, 0], [W, 0], [W, D], [W - 180, D - 160], [W - 180, D], [0, D]]
    const cab = calculateCabinet({ ...base(), outline, outlineDir: 'top' })
    const bottom = cab.panels.find((p) => p.name.includes('异形底板'))
    expect(bottom?.extrudeAxis).toBe('y')
    expect(cab.panels.some((p) => p.name.includes('异形背板'))).toBe(false)
  })

  it('正面轮廓：梯形正面（左上斜切）生成异形背板 / 斜顶板 / 随轮廓宽度的层板 / 异形门板', () => {
    const W = 1200, H = 2200
    const outline: Vec2[] = [[0, 0], [W, 0], [W, H], [0, H - 260]]
    const cab = calculateCabinet({ ...base(), width: W, height: H, outline, outlineDir: 'front' })
    const back = cab.panels.find((p) => p.name === '异形背板')
    expect(back).toBeTruthy()
    expect(back!.shapePoints!.length).toBe(4)
    // 背板是真实正面轮廓形状（高度覆盖 2200 且含斜边）
    const ys = back!.shapePoints!.map((p) => p[1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(H - 5)
    // 顶板随轮廓起伏为多边形斜顶板
    const top = cab.panels.find((p) => p.name.includes('异形顶板'))
    expect(top?.extrudeAxis).toBe('z')
    expect(top!.shapePoints!.length).toBeGreaterThanOrEqual(4)
    expect(cab.panels.some((p) => p.name === 'leftSide')).toBe(false)
    // 侧板按轮廓高度范围生成并按实际裁切说明
    const left = cab.panels.find((p) => p.id.endsWith('-panel-left'))
    expect(left).toBeTruthy()
    expect(left!.manualNote).toContain('轮廓')
    // 层板真实存在且宽度不超过该高度处轮廓宽度
    const shelves = cab.panels.filter((p) => p.kind === 'fixedShelf')
    expect(shelves.length).toBe(2)
    for (const s of shelves) expect(s.size[0]).toBeLessThanOrEqual(W)
    // 深度方向不因轮廓而改变：板件挤出深度等于柜深
    expect(back!.extrudeAxis).toBe('z')
    // 正面异形门板：按轮廓形状的真实门板
    expect(cab.doors.length).toBeGreaterThanOrEqual(1)
    const door = cab.doors[0]
    expect(door.shapePoints?.length).toBe(4)
    expect(door.extrudeAxis).toBe('z')
    expect(cab.manualNotes?.some((n) => n.reason.includes('异形门板'))).toBe(true)
    // 不再是纯长方体：背板/顶板/门板都带真实轮廓
    expect(cab.panels.some((p) => p.kind === 'top' && p.shapePoints?.length)).toBe(true)
  })

  it('正面矩形轮廓：生成标准顶底板 + 标准平开门，不产生多余异形板', () => {
    const W = 900, H = 2000
    const outline: Vec2[] = [[0, 0], [W, 0], [W, H], [0, H]]
    const cab = calculateCabinet({ ...base(), width: W, height: H, shelfCount: 2, outline, outlineDir: 'front', shapeParams: { doorType: 'double' } })
    expect(cab.panels.some((p) => p.name === '顶板')).toBe(true)
    expect(cab.panels.some((p) => p.name === '底板')).toBe(true)
    expect(cab.panels.some((p) => p.name.includes('异形顶板'))).toBe(false)
    expect(cab.doors).toHaveLength(2)
    expect(cab.doors[0].shapePoints).toBeUndefined()
    expect(cab.panels.filter((p) => p.kind.includes('Shelf')).length).toBeGreaterThanOrEqual(2)
  })

  it('侧面轮廓：侧视斜顶轮廓生成真实异形侧板（沿 X 挤出板厚）+ 斜顶板 + 层板 + 门板', () => {
    const W = 900, H = 2200, D = 620
    const outline: Vec2[] = [[0, 0], [D, 0], [D, H - 420], [0, H]]
    const cab = calculateCabinet({ ...base(), width: W, height: H, depth: D, outline, outlineDir: 'side' })
    const left = cab.panels.find((p) => p.id.endsWith('-panel-left'))!
    const right = cab.panels.find((p) => p.id.endsWith('-panel-right'))!
    expect(left.extrudeAxis).toBe('x')
    expect(left.extrudeLength).toBe(left.thickness)
    expect(left.shapePoints!.length).toBe(4)
    expect(right.shapePoints!.length).toBe(4)
    // 沿 X 挤出后侧板正面尺寸：Z 方向跨度约等于柜深
    const zs = left.shapePoints!.map((p) => -p[0])
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(D, 0)
    // 斜顶板：沿宽度挤出，轮廓为侧面顶面包络
    const top = cab.panels.find((p) => p.name.includes('异形顶板'))!
    expect(top.extrudeAxis).toBe('x')
    expect(top.shapePoints!.length).toBeGreaterThanOrEqual(4)
    expect(top.extrudeLength).toBeCloseTo(W - 2 * left.thickness, 0)
    // 前封板 / 背板随轮廓端部高度
    expect(cab.panels.some((p) => p.name === '前封板')).toBe(true)
    expect(cab.panels.some((p) => p.name === '背板')).toBe(true)
    // 层板深度随侧面轮廓
    const shelves = cab.panels.filter((p) => p.kind === 'fixedShelf')
    expect(shelves.length).toBe(2)
    for (const s of shelves) expect(s.size[2]).toBeLessThanOrEqual(D)
    // 门板高度按侧面轮廓前缘高度（小于柜高）
    expect(cab.doors.length).toBeGreaterThanOrEqual(1)
    expect(cab.doors[0].size[1]).toBeLessThan(H)
  })

  it('正面轮廓带内凹弧线（弧形缺口）也能生成真实多边形板件', () => {
    const W = 1000, H = 2000
    const outline: Vec2[] = [[0, 0], [W, 0], [W, H], [0, H]]
    const cab = calculateCabinet({
      ...base(), width: W, height: H, outline, outlineDir: 'front',
      contour: { segs: [{}, {}, { type: 'arc', bulge: -180 }, {}], closed: true },
    })
    const back = cab.panels.find((p) => p.name === '异形背板')!
    expect(back.shapePoints!.length).toBeGreaterThan(10) // 弧边已离散为真实加工轮廓
    const top = cab.panels.find((p) => p.id.endsWith('-panel-top'))!
    expect(top.shapePoints!.length).toBeGreaterThanOrEqual(4)
  })
})
