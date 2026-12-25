import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { normalizeProductionSettings } from '../data/production'
import { calculateCabinet } from './calc'
import {
  circlePolygon, roundedRectPolygon, openingSummary, validateDoorOpenings, holePolygonsOf, doorGeometryShape, isOpeningUnsupported,
} from './openings'
import { computeDoorProduction, computePartProduction, computeProduction } from './production'
import type { Door, DoorOpening, Panel, Vec2 } from '../types'

const wardrobe = () => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)
const circle = (id: string, over: Partial<DoorOpening> = {}): DoorOpening => ({ id, kind: 'circle', name: '圆窗', cx: 0, cy: 0, r: 100, fill: 'glass', ...over })
const rect = (id: string, over: Partial<DoorOpening> = {}): DoorOpening => ({ id, kind: 'rect', name: '矩形口', cx: 0, cy: 0, w: 300, h: 400, corner: 0, fill: 'hole', ...over })
const polyArea = (poly: Vec2[]) => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0)) / 2

describe('第四阶段 · 门板开口 / 镂空几何', () => {
  it('圆形开孔多边形面积接近理论值', () => {
    const c = circlePolygon(0, 0, 100, 64)
    expect(c.length).toBe(64)
    const area = polyArea(c)
    expect(area).toBeGreaterThan(Math.PI * 100 * 100 * 0.99)
    expect(area).toBeLessThan(Math.PI * 100 * 100 * 1.01)
  })

  it('矩形开口：无圆角 4 点，圆角后面积按圆角扣减', () => {
    expect(roundedRectPolygon(0, 0, 300, 400, 0).length).toBe(4)
    const round = roundedRectPolygon(0, 0, 300, 400, 40, 8)
    expect(round.length).toBeGreaterThan(20)
    const expectArea = 300 * 400 - (4 - Math.PI) * 40 * 40
    expect(Math.abs(polyArea(round) - expectArea)).toBeLessThan(expectArea * 0.01)
  })

  it('门板开口相对正面左下角坐标换算', () => {
    const door = wardrobe().doors[0]
    const s = openingSummary(circle('o1'), door)
    expect(s.valid).toBe(true)
    expect(s.facePolygon!.length).toBe(s.polygon!.length)
    const cx = s.facePolygon!.reduce((m, p) => m + p[0], 0) / s.facePolygon!.length
    const cy = s.facePolygon!.reduce((m, p) => m + p[1], 0) / s.facePolygon!.length
    expect(Math.abs(cx - door.size[0] / 2)).toBeLessThan(1)
    expect(Math.abs(cy - door.size[1] / 2)).toBeLessThan(1)
  })

  it('随轮廓镂空：异形门板内缩生成多边形且面积小于外轮廓', () => {
    const cab = wardrobe()
    const sloped = calculateCabinet({ ...cab, shape: 'slopedTop', shapeParams: { ...cab.shapeParams, slopeMode: 'left', slope: 240 } })
    const door = sloped.doors.find((d) => d.shapePoints && d.shapePoints.length >= 3) as Door
    const op: DoorOpening = { id: 'c1', kind: 'contour', name: '随轮廓玻璃窗', cx: 0, cy: 0, r: 60, corner: 0, fill: 'glass' }
    const s = openingSummary(op, door)
    expect(s.valid).toBe(true)
    expect(s.area).toBeLessThan(polyArea(door.shapePoints!))
    expect(s.area).toBeGreaterThan(0)
    expect(validateDoorOpenings({ ...door, openings: [op] })).toEqual([])
  })

  it('随轮廓镂空：矩形门板按四周内缩生成内嵌圆角矩形', () => {
    const door = wardrobe().doors[0]
    const op: DoorOpening = { id: 'c2', kind: 'contour', cx: 0, cy: 0, r: 60, corner: 20, fill: 'glass' }
    const s = openingSummary(op, door)
    expect(s.valid).toBe(true)
    const expectArea = (door.size[0] - 120) * (door.size[1] - 120) - (4 - Math.PI) * 20 * 20
    expect(Math.abs(s.area - expectArea)).toBeLessThan(expectArea * 0.02)
  })

  it('校验：超出范围 / 过小 / 相互重叠 / 正常开口', () => {
    const door = wardrobe().doors[0]
    const outside = validateDoorOpenings({ ...door, openings: [circle('big', { cx: door.size[0] * 2, cy: 0, r: 150 })] })
    expect(outside.some((i) => i.code === 'outside')).toBe(true)
    const small = validateDoorOpenings({ ...door, openings: [circle('tiny', { r: 8 })] })
    expect(small.some((i) => i.code === 'tooSmall')).toBe(true)
    const overlap = validateDoorOpenings({ ...door, openings: [circle('a', { cx: 0, cy: 0, r: 120 }), circle('b', { cx: 80, cy: 0, r: 120 })] })
    expect(overlap.some((i) => i.code === 'overlap')).toBe(true)
    const apart = validateDoorOpenings({ ...door, openings: [circle('a', { cx: -100, cy: 0, r: 80 }), circle('b', { cx: 100, cy: 0, r: 80 })] })
    expect(apart).toEqual([])
    const ok = validateDoorOpenings({ ...door, openings: [circle('glass', { r: 100 }), rect('vent', { cx: 0, cy: 320, w: 260, h: 160 })] })
    expect(ok).toEqual([])
  })

  it('弧形门板带开口提示不支持且不生成挖孔多边形', () => {
    const base = wardrobe().doors[0]
    const door: Door = { ...base, curved: true, openings: [circle('g1')] }
    expect(isOpeningUnsupported(door)).toBe(true)
    const issues = validateDoorOpenings(door)
    expect(issues.some((i) => i.code === 'unsupported')).toBe(true)
    expect(holePolygonsOf(door)).toEqual([])
    expect(doorGeometryShape(door)).toBeNull()
  })
})

describe('第四阶段 · 斜顶真实异形门板与开口保留', () => {
  it('宽度方向斜顶门板生成真实轮廓（非矩形）', () => {
    const base = wardrobe()
    const sloped = calculateCabinet({ ...base, shape: 'slopedTop', shapeParams: { ...base.shapeParams, slopeMode: 'left', slope: 260 } })
    const door = sloped.doors[0]
    expect(door.shapePoints).toBeDefined()
    expect(door.shapePoints!.length).toBeGreaterThanOrEqual(4)
    const ys = door.shapePoints!.map((p) => p[1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(door.size[1] * 0.5)
    const topYs = door.shapePoints!.slice(2).map((p) => p[1])
    expect(new Set(topYs.map((v) => Math.round(v))).size).toBeGreaterThanOrEqual(2)
    expect(door.extrudeAxis).toBe('z')
    expect((sloped.manualNotes ?? []).some((n) => n.name.includes('斜顶门板') && n.reason.includes('真实轮廓'))).toBe(true)
    expect((sloped.manualNotes ?? []).some((n) => n.reason.includes('按最低点矩形下料'))).toBe(false)
    // 2D 生产轮廓：异形门板点位多边形
    expect(sloped.doors.every((d) => d.shapePoints && d.shapePoints.length >= 4)).toBe(true)
  })

  it('多段折线斜顶门板按节点采样', () => {
    const base = wardrobe()
    const sloped = calculateCabinet({
      ...base, shape: 'slopedTop',
      shapeParams: { ...base.shapeParams, slopeMode: 'multi', slope: 300, roofProfile: '0:0.6, 0.35:0.1, 0.65:0.45, 1:0.7' },
    })
    const d = sloped.doors[0]
    expect(d.shapePoints?.length ?? 0).toBeGreaterThanOrEqual(4)
    expect(typeof d.hingeCount).toBe('number')
    expect(d.hingeCount!).toBeGreaterThan(0)
  })

  it('进深方向斜顶（front）门板保持矩形不变', () => {
    const base = wardrobe()
    const sloped = calculateCabinet({ ...base, shape: 'slopedTop', shapeParams: { ...base.shapeParams, slopeMode: 'front', slope: 260 } })
    expect(sloped.doors[0].shapePoints).toBeUndefined()
  })

  it('重算柜体保留门板开口', () => {
    const cab = wardrobe()
    const withOpen = {
      ...cab,
      doors: cab.doors.map((d, i) => (i === 0 ? { ...d, openings: [circle('keep1'), rect('keep2')] } : d)),
    }
    const recalculated = calculateCabinet({ ...withOpen, width: cab.width + 180 })
    expect(recalculated.doors[0].openings?.length).toBe(2)
    expect(recalculated.doors[0].openings?.map((o) => o.id)).toEqual(['keep1', 'keep2'])
    expect(recalculated.doors[1].openings).toBeUndefined()
  })
})

describe('第四阶段 · 开口与弧形弯曲生产输出', () => {
  it('门板生产输出开口多边形、面积、周长与提示', () => {
    const cab = wardrobe()
    const door: Door = { ...cab.doors[0], openings: [circle('g1'), rect('v1', { cx: 0, cy: 200 })] }
    const part = computeDoorProduction(cab, door, normalizeProductionSettings(undefined), [])
    expect(part.openingCount).toBe(2)
    expect(part.openings?.length).toBe(2)
    expect(part.openingArea).toBeGreaterThan(0)
    expect(part.openings![0].polygon?.length).toBeGreaterThan(10)
    expect(part.openings![0].perimeter).toBeGreaterThan(500)
    expect(part.openings![1].kind).toBe('rect')
    expect(part.warnings.some((w) => w.startsWith('门板开口'))).toBe(true)
  })

  it('门板开口问题写入生产提示并汇总到总警告', () => {
    const cab = wardrobe()
    const bad: Door = { ...cab.doors[0], openings: [circle('tiny', { r: 8 })] }
    const part = computeDoorProduction(cab, bad, normalizeProductionSettings(undefined), [])
    expect(part.warnings.some((w) => w.includes('尺寸过小'))).toBe(true)
    const report = computeProduction([{ ...cab, doors: [bad, ...cab.doors.slice(1)] }], normalizeProductionSettings(undefined))
    expect(report.warnings.some((w) => w.includes('门板开口'))).toBe(true)
  })

  it('弧形立板输出弯曲展开参数（分段、每段弧长与折弯角）', () => {
    const cab = wardrobe()
    const arcInfo = { chord: 1000, bulge: 150, radius: 908.3, arcLength: 1085, concave: false }
    const poly: Vec2[] = [[-60, -520], [60, -520], [60, 520], [-60, 520]]
    const panel: Panel = {
      id: 'arc-p1', kind: 'arcPanel', name: '弧形立板 1', size: [120, 2000, 1040], position: [0, 1000, 0], rotation: [0, 0, 0],
      thickness: 18, materialId: 'white-oak', visible: true, locked: false,
      shapePoints: poly, extrudeAxis: 'y', extrudeLength: 2000, arcInfo,
    }
    const part = computePartProduction(cab, panel, normalizeProductionSettings(undefined), [])
    expect(part.bend).toBeDefined()
    expect(part.bend!.segments).toBe(6)
    expect(part.bend!.height).toBe(2000)
    expect(Math.abs(part.bend!.step - 1085 / 6)).toBeLessThan(1)
    expect(part.bend!.bendAngleDeg).toBeGreaterThan(5)
    expect(part.bend!.direction).toBe('out')
    expect(part.bend!.radius).toBeCloseTo(908.3, 1)
  })
})
