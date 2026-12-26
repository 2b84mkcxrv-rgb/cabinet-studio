import { describe, expect, it } from 'vitest'
import type { Cabinet, Panel, Vec2 } from '../types'
import { applyBoardCut, planBoardCut, polygonAreaUV } from './boardcut'
import { circleContour, circlePolygon, recognizeStroke } from './strokeRec'

const mkPanel = (size: [number, number, number], position: [number, number, number] = [0, 0, 0], rotation: [number, number, number] = [0, 0, 0]): Panel => ({
  id: 'p1', kind: 'adjustableShelf', name: '层板', size, position, rotation, thickness: Math.min(...size),
  materialId: 'm1', visible: true, locked: false,
})
const mkCabinet = (panel: Panel): Cabinet => ({
  id: 'cab1', name: '测试柜', width: 800, height: 2000, depth: 600, shape: 'rect', position: [0, 0, 0], rotationY: 0,
  materialId: 'm1', panels: [panel], doors: [], drawers: [], hardware: [], annotations: [], visible: true,
} as unknown as Cabinet)

const sampleCircle = (cx: number, cy: number, r: number, fromDeg: number, toDeg: number, n = 40): Vec2[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = ((fromDeg + ((toDeg - fromDeg) * i) / n) * Math.PI) / 180
    return [cx + Math.cos(t) * r, cy + Math.sin(t) * r] as Vec2
  })

describe('笔触识别：直线 / 圆弧 / 整圆（不拆小直线）', () => {
  it('直线笔触识别为标准直线（带手抖噪声也可）', () => {
    const pts: Vec2[] = Array.from({ length: 20 }, (_, i) => [i * 20, (i % 2 ? 1.5 : -1.5)] as Vec2)
    expect(recognizeStroke(pts)).toEqual({ kind: 'line' })
  })

  it('斜直线识别为直线', () => {
    const pts: Vec2[] = Array.from({ length: 20 }, (_, i) => [i * 15, i * 15 + (i % 3) - 1] as Vec2)
    expect(recognizeStroke(pts)?.kind).toBe('line')
  })

  it('圆弧识别为带真实 bulge 的圆弧（不是折线）', () => {
    const pts = sampleCircle(0, -300, 300, 60, 120, 38)
    const rec = recognizeStroke(pts)
    expect(rec?.kind).toBe('arc')
    if (rec?.kind === 'arc') expect(rec.bulge).toBeCloseTo(Math.tan(Math.PI / 12), 2)
  })

  it('整圆识别为圆（圆心 / 半径准确）', () => {
    const pts = sampleCircle(20, -10, 65, 0, 360, 40)
    const rec = recognizeStroke(pts)
    expect(rec?.kind).toBe('circle')
    if (rec?.kind === 'circle') {
      expect(rec.r).toBeCloseTo(65, 0)
      expect(rec.cx).toBeCloseTo(20, 0)
      expect(rec.cz).toBeCloseTo(-10, 0)
    }
  })

  it('乱画 / 过短笔触返回 null，不静默生成假形状', () => {
    const zig: Vec2[] = Array.from({ length: 14 }, (_, i) => [(i % 2 ? 0 : 40) + i * 5, i * 9] as Vec2)
    expect(recognizeStroke(zig)).toBeNull()
    expect(recognizeStroke([[0, 0], [10, 0]])).toBeNull()
    expect(recognizeStroke([[0, 0], [5, 0], [10, 0], [15, 0]])).toBeNull()
  })

  it('circleContour / circlePolygon 生成真实圆几何', () => {
    const c = circleContour(0, 0, 100)
    expect(c.points).toHaveLength(4)
    expect(c.segs.filter((s) => s.type === 'arc')).toHaveLength(4)
    const poly = circlePolygon(0, 0, 100, 36)
    expect(poly).toHaveLength(36)
    const area = Math.abs(polygonAreaUV(poly)); expect(area).toBeGreaterThan(31000); expect(area).toBeLessThanOrEqual(Math.PI * 100 * 100)
  })
})

describe('板件笔触分块（画圆开孔 / 画线切分 / 保留丢弃）', () => {
  it('板内整圆：主板带圆孔 + 圆片，默认保留主板丢弃圆片', () => {
    const p = mkPanel([600, 400, 18])
    const plan = planBoardCut(p, sampleCircle(0, 0, 60, 0, 360, 40))
    expect(plan.ok).toBe(true)
    expect(plan.recKind).toBe('circle')
    expect(plan.pieces).toHaveLength(2)
    expect(plan.pieces[0].defaultKeep).toBe(true)
    expect(plan.pieces[1].defaultKeep).toBe(false)
    expect(plan.pieces[0].holeUV).toHaveLength(36)
    const res = applyBoardCut(mkCabinet(p), 'p1', plan, [true, false], (() => { let n = 0; return () => `new-${++n}` })())!
    expect(res.cabinet.panels).toHaveLength(1)
    expect(res.created).toHaveLength(1)
    expect(res.removedCount).toBe(1)
    const np = res.cabinet.panels[0]
    expect(np.id).toBe('p1') // 手动板件原位保留
    expect(np.holes?.[0]).toHaveLength(36)
    expect(np.shapePoints).toHaveLength(4)
    expect(np.extrudeAxis).toBe('z')
    expect(np.manualNote).toContain('圆形通透孔')
    expect(np.name).toContain('开孔')
  })

  it('圆片也可勾选保留：两块都成为真实板件，圆片位置在圆心', () => {
    const p = mkPanel([600, 400, 18], [100, 200, 50])
    const plan = planBoardCut(p, sampleCircle(80, -40, 50, 0, 360, 40))
    expect(plan.ok).toBe(true)
    const res = applyBoardCut(mkCabinet(p), 'p1', plan, [true, true], (() => { let n = 0; return () => `new-${++n}` })())!
    expect(res.cabinet.panels).toHaveLength(2)
    const disk = res.cabinet.panels.find((x) => x.id !== 'p1')!
    expect(disk.position[0]).toBeCloseTo(180, 0)
    expect(disk.position[1]).toBeCloseTo(160, 0)
    expect(disk.name).toContain('圆片')
  })

  it('圆超出板件边界 / 圆太小 / 乱画：明确拒绝并给出原因', () => {
    const p = mkPanel([600, 400, 18])
    const out = planBoardCut(p, sampleCircle(280, 0, 60, 0, 360, 40))
    expect(out.ok).toBe(false)
    expect(out.message).toContain('超出')
    const tiny = planBoardCut(p, sampleCircle(0, 0, 8, 0, 360, 40))
    expect(tiny.ok).toBe(false)
    const zig: Vec2[] = Array.from({ length: 14 }, (_, i) => [(i % 2 ? 0 : 40) + i * 5, i * 9] as Vec2)
    expect(planBoardCut(p, zig).ok).toBe(false)
  })

  it('贯穿直线：切成两块，面积之和等于整板，两块均可保留', () => {
    const p = mkPanel([600, 400, 18], [0, 0, 100])
    const plan = planBoardCut(p, [[-280, -30], [-100, -12], [0, 0], [120, 15], [280, 33]])
    expect(plan.ok).toBe(true)
    expect(plan.recKind).toBe('line')
    expect(plan.pieces).toHaveLength(2)
    const total = plan.pieces.reduce((s, x) => s + x.area, 0)
    expect(total).toBeCloseTo(600 * 400, -2)
    const res = applyBoardCut(mkCabinet(p), 'p1', plan, [true, true], (() => { let n = 0; return () => `new-${++n}` })())!
    expect(res.cabinet.panels).toHaveLength(2)
    const a = res.cabinet.panels[0], b = res.cabinet.panels[1]
    expect(a.id).toBe('p1')
    expect(b.id).not.toBe('p1')
    // 斜切块为真实多边形，不是矩形替代
    expect(a.shapePoints!.length).toBeGreaterThanOrEqual(3)
    expect(a.extrudeAxis).toBe('z')
    expect(a.extrudeLength).toBe(18)
    expect(a.position[2]).toBe(100)
    expect(a.size[0]).toBeCloseTo(600, 0)
  })

  it('直线太靠边切出过小块时拒绝', () => {
    const p = mkPanel([600, 400, 18])
    const plan = planBoardCut(p, [[-280, 188], [-100, 191], [0, 192], [100, 193], [280, 196]])
    expect(plan.ok).toBe(false)
  })

  it('圆弧贯穿板件左右两边：按真实圆弧切成两块，弧边多边形块保留', () => {
    const p = mkPanel([600, 400, 18])
    // 圆心 (0,-640) 半径 660，从 (-300, ~ -64?) 取端点落在左右边界的圆弧
    // 直接构造：a=(-300,0) b=(300,0) 向上拱的圆弧（bulge 正值向弦右侧：a→b 的右侧为下方，故取负 bulge 使弧向上）
    // 用采样点生成真实笔迹，经识别后分块
    const a: Vec2 = [-300, 40], b: Vec2 = [300, 40]
    const bulge = -0.35
    // 由 chord + bulge 反推圆弧采样
    const L = 600
    const sag = (bulge * L) / 2
    const pts: Vec2[] = Array.from({ length: 33 }, (_, i) => {
      const t = i / 32
      // 圆拱近似：用抛物线仅用于模拟手绘轨迹，识别时按真实圆拟合
      return [a[0] + L * t, a[1] + 4 * sag * t * (1 - t)] as Vec2
    })
    const plan = planBoardCut(p, pts)
    expect(plan.ok).toBe(true)
    expect(plan.recKind).toBe('arc')
    expect(plan.pieces).toHaveLength(2)
    const total = plan.pieces.reduce((s, x) => s + x.area, 0)
    expect(total).toBeCloseTo(600 * 400, -1)
    expect(plan.pieces[0].shapeUV.length).toBeGreaterThan(12)
    const res = applyBoardCut(mkCabinet(p), 'p1', plan, [true, true], (() => { let n = 0; return () => `new-${++n}` })())!
    expect(res.cabinet.panels).toHaveLength(2)
    expect(res.cabinet.panels[1].shapePoints!.length).toBeGreaterThan(12)
    expect(res.cabinet.panels[1].manualNote).toContain('圆弧切割')
  })

  it('圆弧未贯穿板件时明确提示无法分块', () => {
    const p = mkPanel([600, 400, 18])
    const pts = sampleCircle(0, 0, 120, 10, 80, 24)
    const plan = planBoardCut(p, pts)
    expect(plan.ok).toBe(false)
    expect(plan.message).toContain('贯穿')
  })

  it('不旋转的侧板 / 顶板按各自正面坐标系分块（薄轴 X / Y 正确映射）', () => {
    const side = mkPanel([18, 800, 560], [9, 400, 280])
    const planSide = planBoardCut(side, sampleCircle(0, 0, 40, 0, 360, 40))
    expect(planSide.ok).toBe(true)
    expect(planSide.face?.thin).toBe(0)
    expect(planSide.face?.axis).toBe('x')
    const resSide = applyBoardCut(mkCabinet(side), 'p1', planSide, [true, false], () => 'new-x')!
    const ns = resSide.cabinet.panels[0]
    expect(ns.extrudeAxis).toBe('x')
    expect(ns.extrudeLength).toBe(18)
    const h0 = ns.holes?.[0]?.[0] as Vec2
    expect(Math.hypot(h0[0], h0[1])).toBeCloseTo(40, 0)

    const top = mkPanel([600, 18, 400], [300, 800, 200])
    const planTop = planBoardCut(top, sampleCircle(60, 20, 45, 0, 360, 40))
    expect(planTop.ok).toBe(true)
    expect(planTop.face?.thin).toBe(1)
    expect(planTop.face?.axis).toBe('y')
    const resTop = applyBoardCut(mkCabinet(top), 'p1', planTop, [true, true], (() => { let n = 0; return () => `t-${++n}` })())!
    const disk = resTop.cabinet.panels.find((x) => x.id !== 'p1')!
    expect(disk.position[0]).toBeCloseTo(360, 0)
    expect(disk.position[2]).toBeCloseTo(220, 0)
    expect(disk.extrudeAxis).toBe('y')
  })

  it('旋转板件 / 锁定板件拒绝编辑；参数化板件切分后记入 removedIds 不复活', () => {
    const rot = mkPanel([600, 400, 18], [0, 0, 0], [0, 0.3, 0])
    expect(planBoardCut(rot, sampleCircle(0, 0, 50, 0, 360, 40)).ok).toBe(false)
    const locked = { ...mkPanel([600, 400, 18]), locked: true }
    expect(planBoardCut(locked, sampleCircle(0, 0, 50, 0, 360, 40)).message).toContain('锁定')

    const gen = mkPanel([600, 400, 18])
    gen.id = 'cab1-panel-shelf-1'
    const cab = mkCabinet(gen)
    const plan = planBoardCut(gen, sampleCircle(0, 0, 50, 0, 360, 40))
    const res = applyBoardCut(cab, gen.id, plan, [true, false], () => 'manual-1')!
    expect(res.removedId).toBe('cab1-panel-shelf-1')
    expect(res.cabinet.removedIds).toContain('cab1-panel-shelf-1')
    expect(res.cabinet.panels[0].id).toBe('manual-1')
    expect(res.cabinet.panels[0].customized).toBe(true)
  })

  it('全部丢弃时板件被移除', () => {
    const p = mkPanel([600, 400, 18])
    const plan = planBoardCut(p, sampleCircle(0, 0, 50, 0, 360, 40))
    const res = applyBoardCut(mkCabinet(p), 'p1', plan, [false, false], () => 'x')!
    expect(res.cabinet.panels).toHaveLength(0)
    expect(res.created).toHaveLength(0)
  })
})
