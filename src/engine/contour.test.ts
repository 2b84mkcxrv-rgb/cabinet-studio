import { describe, expect, it } from 'vitest'
import type { Vec2 } from '../types'
import {
  arcBand, arcGeom, arcPoints, contourMetrics, curvePoints, earClip, ensureContourCCW, flattenContour, flattenWithSegs,
  insertNode, makeEdgeHorizontal, makeEdgePerpendicular, makeEdgeVertical, moveNode, offsetContour, offsetPolygon,
  pointInPolygon, polygonArea, polygonBoolean, polygonsIntersect, removeNodeAt, reverseContour, setEdgeAngle, setEdgeArc, setEdgeCurve,
  setEdgeLength, setEdgeLine, setInteriorAngle, snapAnglePoint, snapPoint, triangulateContour, triangulatedArea, validateContour,
} from './contour'

const rect = (w: number, d: number): Vec2[] => [[0, 0], [w, 0], [w, d], [0, d]]
const Lshape = (): Vec2[] => [[0, 0], [1000, 0], [1000, 400], [400, 400], [400, 1000], [0, 1000]]
const bulgeOf = (a: Vec2, b: Vec2, sagitta: number) => {
  // 参考圆弧中点（向弦右法线方向偏移）用于验证采样
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const len = Math.hypot(dx, dz)
  return [((a[0] + b[0]) / 2) + (dz / len) * sagitta, ((a[1] + b[1]) / 2) - (dx / len) * sagitta] as Vec2
}

describe('参数化轮廓：圆弧与曲线展平', () => {
  it('圆弧几何：半圆弦长/弧长/半径/圆心角', () => {
    const g = arcGeom([0, 0], [100, 0], 50)
    expect(g.radius).toBeCloseTo(50, 5)
    expect(g.length).toBeCloseTo(Math.PI * 50, 4)
    expect(g.theta).toBeCloseTo(Math.PI, 6)
    expect(g.sign).toBe(1)
    // 半圆最高点（弦右法线方向：(dz,-dx) = (0,-1)）
    expect(g.center[0]).toBeCloseTo(50, 5)
    expect(g.center[1]).toBeCloseTo(0, 5)
    const mids = arcPoints([0, 0], [100, 0], 50, 2)
    expect(mids).toHaveLength(1)
    expect(mids[0][0]).toBeCloseTo(50, 3)
    expect(mids[0][1]).toBeCloseTo(-50, 3)
  })

  it('内凹圆弧（负弧高）向反方向凸出，弧长一致', () => {
    const g = arcGeom([0, 0], [100, 0], -50)
    expect(g.sign).toBe(-1)
    expect(g.length).toBeCloseTo(Math.PI * 50, 4)
    const g0 = arcGeom([0, 0], [100, 0], 50)
    expect(g.center[1]).toBeCloseTo(-g0.center[1], 5)
    const mids = arcPoints([0, 0], [100, 0], -50, 2)
    expect(mids[0][1]).toBeCloseTo(50, 3)
  })

  it('圆弧弧高与弧长关系：小弧高接近弦长，弧高越大弧长越长', () => {
    const l1 = arcGeom([0, 0], [600, 0], 10).length
    const l2 = arcGeom([0, 0], [600, 0], 120).length
    expect(l1).toBeGreaterThan(600)
    expect(l1).toBeLessThan(600.5)
    expect(l2).toBeGreaterThan(l1 + 10)
  })

  it('二次曲线采样经过控制点方向，曲线长度大于弦长', () => {
    const pts = curvePoints([0, 0], [100, 0], [0, -60], 10)
    expect(pts).toHaveLength(9)
    expect(pts[4][0]).toBeCloseTo(50, 5)
    expect(pts[4][1]).toBeCloseTo(-30, 5)
    const m = contourMetrics([[0, 0], [100, 0], [100, 100], [0, 100]], [{}, { type: 'curve', ctrl: [0, 60] }, {}, {}])
    expect(m.edges[1].type).toBe('curve')
    expect(m.edges[1].length).toBeGreaterThan(100)
    expect(m.edges[1].ctrl).toEqual([0, 60])
  })

  it('展平保留圆弧参数：平面弧形轮廓的边数与弧长', () => {
    // 600×400 矩形，前边为外凸圆弧（圆弧段）
    const { points, segs } = flattenWithSegs(rect(600, 400), [{}, {}, { type: 'arc', bulge: 80 }, {}], 8)
    expect(points.length).toBe(4 + 7)
    expect(segs.length).toBe(points.length)
    expect(segs.filter((s) => s.type === 'arc').length).toBe(8)
    const m = contourMetrics(rect(600, 400), [{}, {}, { type: 'arc', bulge: 80 }, {}])
    expect(m.hasCurve).toBe(true)
    expect(m.edges).toHaveLength(4)
    expect(m.edges[2].type).toBe('arc')
    expect(m.edges[2].radius).toBeGreaterThan(0)
    // 周长 = 3 条直边 + 1 条弧长
    const arcLen = arcGeom([600, 400], [0, 400], 80).length
    expect(m.perimeter).toBeCloseTo(600 + 400 + 400 + arcLen, 2)
    expect(m.area).toBeGreaterThan(600 * 400)
    expect(m.bounds.depth).toBeCloseTo(400 + 80, 3)
  })
})

describe('轮廓指标：边长、角度、面积、凹角', () => {
  it('矩形：4 条边、90° 内角、面积正确', () => {
    const m = contourMetrics(rect(1000, 600))
    expect(m.edges.map((e) => Math.round(e.length))).toEqual([1000, 600, 1000, 600])
    expect(m.vertices.every((v) => Math.abs(v.interior - 90) < 1e-6)).toBe(true)
    expect(m.area).toBeCloseTo(600000, 3)
    expect(m.perimeter).toBe(3200)
    expect(m.winding).toBe(1)
    expect(m.reflexCount).toBe(0)
    expect(m.issues).toEqual([])
  })

  it('凹形 L 轮廓：1 个凹角（270°）、其余 90°、面积 = 大矩形和小矩形之和', () => {
    const m = contourMetrics(Lshape())
    expect(m.reflexCount).toBe(1)
    const reflex = m.vertices.find((v) => !v.convex)!
    expect(reflex.index).toBe(3)
    expect(reflex.interior).toBeCloseTo(270, 6)
    expect(m.area).toBeCloseTo(1000 * 400 + 400 * 600, 3)
    expect(m.bounds.width).toBe(1000)
    expect(m.bounds.depth).toBe(1000)
  })

  it('边的方向角：0°/90°/180°/270° 映射正确', () => {
    const m = contourMetrics(rect(1000, 600))
    expect(m.edges.map((e) => Math.round(e.angle))).toEqual([0, 90, 180, 270])
  })

  it('顺时针轮廓：绕向为 -1，内角仍按内角输出', () => {
    const cw: Vec2[] = [[0, 0], [0, 600], [1000, 600], [1000, 0]]
    const m = contourMetrics(cw)
    expect(m.winding).toBe(-1)
    expect(m.area).toBeCloseTo(600000, 3)
    expect(m.vertices.every((v) => Math.abs(v.interior - 90) < 1e-6)).toBe(true)
  })

  it('内角可直接设置：凸角改钝/锐后随之变化', () => {
    let c = contourMetrics(rect(1000, 600))
    // 把节点 1（(1000,0)）内角改为 135°
    const next = setInteriorAngle(rect(1000, 600), undefined, 1, 135)
    c = contourMetrics(next.points, next.segs)
    expect(c.vertices[1].interior).toBeCloseTo(135, 4)
    // 相邻边长保持不变，非相邻边不变
    expect(c.edges[1].length).toBeCloseTo(600, 4)
  })
})

describe('轮廓校验：自相交 / 重复节点 / 零边 / 面积', () => {
  it('合法矩形无问题', () => {
    expect(validateContour(rect(1000, 600))).toEqual([])
  })

  it('少于 3 个节点', () => {
    expect(validateContour([[0, 0], [100, 0]])[0].code).toBe('tooFew')
  })

  it('相邻节点重合判定为零边', () => {
    const issues = validateContour([[0, 0], [0, 0], [500, 500], [0, 500]])
    expect(issues.some((i) => i.code === 'zeroEdge' && i.index === 0)).toBe(true)
  })

  it('非相邻节点重合判定为重复节点', () => {
    const issues = validateContour([[0, 0], [500, 0], [800, 200], [600, 500], [500, 0], [0, 500]])
    expect(issues.some((i) => i.code === 'duplicate')).toBe(true)
    // 首尾重合按零边提示
    expect(validateContour([[0, 0], [500, 0], [500, 500], [0, 500], [0, 0]]).some((i) => i.code === 'zeroEdge')).toBe(true)
  })

  it('蝴蝶结（8 字形）轮廓判定自相交并返回相交的两条边', () => {
    const bowtie: Vec2[] = [[0, 0], [600, 0], [0, 400], [600, 400]]
    const issues = validateContour(bowtie)
    const hit = issues.find((i) => i.code === 'selfIntersect')
    expect(hit).toBeTruthy()
    expect(hit!.message).toContain('自相交')
  })

  it('三点共线（退化）轮廓：面积过小/过小面积提示', () => {
    const issues = validateContour([[0, 0], [500, 0], [1000, 0]])
    expect(issues.some((i) => i.code === 'smallArea')).toBe(true)
  })

  it('圆弧内凹过深导致自相交时给出提示', () => {
    // 前边内缩弧过大：节点端点顺序正常但采样段与另一条边相交
    const pts: Vec2[] = [[0, 0], [500, 0], [500, 400], [0, 400]]
    const issues = validateContour(pts, [{}, {}, { type: 'arc', bulge: -380 }, {}])
    expect(issues.some((i) => i.code === 'selfIntersect' || i.code === 'smallArea')).toBe(true)
  })
})

describe('凹多边形三角剖分（耳切法）', () => {
  it('矩形剖分为 2 个三角形，面积之和等于矩形面积', () => {
    const pts = rect(1000, 600)
    const tris = earClip(pts)
    expect(tris).toHaveLength(6)
    expect(triangulatedArea(pts, tris)).toBeCloseTo(600000, 3)
  })

  it('凹形 L 轮廓剖分面积等于轮廓面积，且每个三角形有效', () => {
    const pts = Lshape()
    const tris = earClip(pts)
    expect(tris.length).toBe((pts.length - 2) * 3)
    expect(triangulatedArea(pts, tris)).toBeCloseTo(640000, 3)
    for (let i = 0; i < tris.length; i += 3) {
      const a = pts[tris[i]], b = pts[tris[i + 1]], c = pts[tris[i + 2]]
      expect(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))).toBeGreaterThan(1)
    }
  })

  it('凹形 U 轮廓（两个凹角）与带圆弧轮廓三角剖分正确', () => {
    const u: Vec2[] = [[0, 0], [1000, 0], [1000, 600], [700, 600], [700, 300], [300, 300], [300, 600], [0, 600]]
    const tris = earClip(u)
    expect(tris.length).toBe((8 - 2) * 3)
    expect(triangulatedArea(u, tris)).toBeCloseTo(1000 * 600 - 400 * 300, 3)

    const tri = triangulateContour(rect(600, 400), [{}, {}, { type: 'arc', bulge: 80 }, {}], 8)
    expect(tri.indices.length).toBeGreaterThan(0)
    expect(triangulatedArea(tri.flat, tri.indices)).toBeCloseTo(polygonArea(tri.flat), 1)
  })

  it('顺时针轮廓同样可以剖分', () => {
    const cw: Vec2[] = [[0, 0], [0, 600], [1000, 600], [1000, 0]]
    const tris = earClip(cw)
    expect(triangulatedArea(cw, tris)).toBeCloseTo(600000, 3)
  })
})

describe('多边形偏移', () => {
  it('矩形外扩/内缩尺寸正确、面积正确', () => {
    const outer = offsetPolygon(rect(1000, 600), 20)
    expect(polygonArea(outer)).toBeCloseTo(1040 * 640, 1)
    const bb = contourMetrics(outer).bounds
    expect(bb.minX).toBeCloseTo(-20, 4)
    expect(bb.maxX).toBeCloseTo(1020, 4)
    expect(bb.maxZ).toBeCloseTo(620, 4)
    const inner = offsetPolygon(rect(1000, 600), -20)
    expect(polygonArea(inner)).toBeCloseTo(960 * 560, 1)
  })

  it('凹形 L 轮廓外扩/内缩保持凹角且面积符合手算', () => {
    const outer = offsetPolygon(Lshape(), 10)
    // 外扩后凹角成为小方角：面积 = 原面积 + 周长*10 + (拐角修正)
    expect(outer.length).toBeGreaterThanOrEqual(6)
    expect(contourMetrics(outer).area).toBeGreaterThan(640000)
    expect(contourMetrics(outer).reflexCount).toBe(1)
    const inner = offsetPolygon(Lshape(), -10)
    // 内缩：凹角处产生斜接，面积减少约为周长*10
    expect(contourMetrics(inner).area).toBeLessThan(640000)
    expect(contourMetrics(inner).area).toBeGreaterThan(640000 - 4000 * 10 - 500)
  })

  it('内缩超过半宽时塌陷返回空数组（不产生翻转多边形）', () => {
    expect(offsetPolygon(rect(100, 60), -40)).toEqual([])
  })

  it('带圆弧轮廓偏移：先展平，外扩后包围盒增大', () => {
    const arc = offsetContour(rect(600, 400), [{}, {}, { type: 'arc', bulge: 80 }, {}], 15)
    expect(arc.length).toBeGreaterThan(10)
    expect(contourMetrics(arc).bounds.maxZ).toBeGreaterThan(400 + 80)
  })
})

describe('多边形布尔运算', () => {
  const A: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]]
  const B: Vec2[] = [[50, 50], [150, 50], [150, 150], [50, 150]]

  it('相交矩形：并集面积 = A + B − 交集', () => {
    const u = polygonBoolean(A, B, 'union')
    const i = polygonBoolean(A, B, 'intersection')
    const d = polygonBoolean(A, B, 'difference')
    expect(polygonArea(u)).toBeCloseTo(17500, 1)
    expect(polygonArea(i)).toBeCloseTo(2500, 1)
    expect(polygonArea(d)).toBeCloseTo(7500, 1)
    expect(polygonArea(u)).toBeCloseTo(polygonArea(A) + polygonArea(B) - polygonArea(i), 1)
    expect(pointInPolygon([25, 25], u)).toBe(true)
    expect(pointInPolygon([125, 125], u)).toBe(true)
    expect(pointInPolygon([75, 75], d)).toBe(false)
    expect(pointInPolygon([25, 25], d)).toBe(true)
  })

  it('差集：从矩形左下角挖去与凹形件重叠的缺口', () => {
    const notch: Vec2[] = [[-10, 40], [50, 40], [50, 160], [-10, 160]]
    const d = polygonBoolean(A, notch, 'difference')
    // 结果面积 = 10000 − 50×60 = 7000
    expect(polygonArea(d)).toBeCloseTo(7000, 1)
    expect(polygonArea(d)).toBeLessThan(10000)
  })

  it('完全包含：A 在 B 内时并集取 B、交集取 A、差集为空', () => {
    const small: Vec2[] = [[20, 20], [60, 20], [60, 60], [20, 60]]
    expect(polygonArea(polygonBoolean(small, A, 'union'))).toBeCloseTo(10000, 1)
    expect(polygonArea(polygonBoolean(small, A, 'intersection'))).toBeCloseTo(1600, 1)
    expect(polygonBoolean(small, A, 'difference')).toEqual([])
  })

  it('不相交：交集为空、差集为 A、并集无单块结果返回空', () => {
    const far: Vec2[] = [[500, 500], [600, 500], [600, 600], [500, 600]]
    expect(polygonBoolean(A, far, 'intersection')).toEqual([])
    expect(polygonArea(polygonBoolean(A, far, 'difference'))).toBeCloseTo(10000, 1)
  })

  it('凹多边形与矩形布尔运算结果面积正确', () => {
    const L = Lshape()
    const block: Vec2[] = [[600, 50], [1400, 50], [1400, 1200], [600, 1200]]
    const inter = polygonBoolean(L, block, 'intersection')
    // L 形在 x>600、y>50 区域是 400×350 的方块
    expect(polygonArea(inter)).toBeCloseTo(140000, 1)
    const diff = polygonBoolean(L, block, 'difference')
    expect(polygonArea(diff)).toBeCloseTo(640000 - 140000, 1)
    const uni = polygonBoolean(L, block, 'union')
    expect(polygonArea(uni)).toBeCloseTo(640000 + 800 * 1150 - 140000, 1)
  })
})

describe('多板件相交检测', () => {
  it('重叠、包含、接触判定为相交；分离/仅包围盒重叠不误判', () => {
    expect(polygonsIntersect(rect(100, 100), [[50, 50], [150, 50], [150, 150], [50, 150]])).toBe(true)
    expect(polygonsIntersect(rect(100, 100), [[200, 0], [300, 0], [300, 100], [200, 100]])).toBe(false)
    expect(polygonsIntersect(rect(200, 200), [[50, 50], [80, 50], [80, 80], [50, 80]])).toBe(true)
    // L 形缺口里的矩形：包围盒重叠但实际不相交
    expect(polygonsIntersect(Lshape(), [[600, 600], [900, 600], [900, 900], [600, 900]])).toBe(false)
    expect(polygonsIntersect(Lshape(), [[600, 100], [900, 100], [900, 300], [600, 300]])).toBe(true)
  })
})

describe('轮廓参数化编辑', () => {
  it('拖动节点修改坐标', () => {
    const c = moveNode(rect(1000, 600), undefined, 2, [1200, 700])
    expect(c.points[2]).toEqual([1200, 700])
    expect(c.points[0]).toEqual([0, 0])
  })

  it('在边上插入节点（直线 / 圆弧中点 / 曲线中点）并保持形状', () => {
    const s = insertNode(rect(1000, 600), undefined, 0)
    expect(s.points.length).toBe(5)
    expect(s.points[1]).toEqual([500, 0])
    const arc: Vec2[] = rect(600, 400)
    const segs = [{}, {}, { type: 'arc' as const, bulge: 80 }, {}]
    const a = insertNode(arc, segs, 2)
    expect(a.points.length).toBe(5)
    expect(a.segs[2].type).toBe('arc')
    expect(a.segs[3].type).toBe('arc')
    const before = contourMetrics(arc, segs).area
    const after = contourMetrics(a.points, a.segs).area
    expect(Math.abs(after - before)).toBeLessThan(before * 0.02)
    const cu = insertNode(rect(600, 400), [{}, { type: 'curve', ctrl: [0, 60] }, {}, {}], 1)
    expect(cu.segs[1].type).toBe('curve')
    expect(cu.segs[2].type).toBe('curve')
    expect(cu.points.length).toBe(5)
  })

  it('删除节点：节点数减少，边合并', () => {
    const c = removeNodeAt(rect(1000, 600), undefined, 1)
    expect(c.points.length).toBe(3)
    expect(c.points.some((p) => p[0] === 1000 && p[1] === 0)).toBe(false)
    expect(removeNodeAt(rect(1000, 600), undefined, 0).points.length).toBe(3)
    expect(removeNodeAt([[0, 0], [300, 0], [0, 300]], undefined, 0).points.length).toBe(3) // 三角形不再删除
  })

  it('修改边长：沿当前方向延伸/缩短，端点随动', () => {
    const c = setEdgeLength(rect(1000, 600), undefined, 0, 1500)
    expect(c.points[1][0]).toBeCloseTo(1500, 6)
    expect(c.points[1][1]).toBe(0)
    const m = contourMetrics(c.points)
    expect(m.edges[0].length).toBeCloseTo(1500, 6)
  })

  it('修改角度：保持边长，方向角改变', () => {
    const c = setEdgeAngle(rect(1000, 600), undefined, 1, 60)
    const m = contourMetrics(c.points)
    expect(m.edges[1].length).toBeCloseTo(600, 6)
    expect(m.edges[1].angle).toBeCloseTo(60, 5)
  })

  it('水平 / 垂直 / 与上一边垂直约束', () => {
    const c = moveNode(rect(1000, 600), undefined, 1, [1005, 40])
    const h = makeEdgeHorizontal(c.points, undefined, 0)
    expect(h.points[1][1]).toBeCloseTo(h.points[0][1], 6)
    const v = makeEdgeVertical(moveNode(rect(1000, 600), undefined, 1, [1005, 40]).points, undefined, 1)
    expect(v.points[2][0]).toBeCloseTo(v.points[1][0], 6)
    // 先让边 1 斜一点，再约束与边 0 垂直 → 角度回到 90°
    const skew = setEdgeAngle(rect(1000, 600), undefined, 1, 70)
    const p = makeEdgePerpendicular(skew.points, undefined, 1)
    expect(contourMetrics(p.points).edges[1].angle).toBeCloseTo(90, 4)
  })

  it('圆弧 / 曲线 / 直线切换', () => {
    const arc = setEdgeArc(rect(600, 400), undefined, 2, 80)
    expect(contourMetrics(arc.points, arc.segs).edges[2].type).toBe('arc')
    const cu = setEdgeCurve(rect(600, 400), undefined, 2, [30, 40])
    expect(contourMetrics(cu.points, cu.segs).edges[2].type).toBe('curve')
    const li = setEdgeLine(cu.points, cu.segs, 2)
    expect(contourMetrics(li.points, li.segs).edges[2].type).toBe('line')
    // 弧高被限制在弦长范围内，避免退化自交弧
    const clamped = setEdgeArc(rect(600, 400), undefined, 2, 99999)
    expect(Math.abs(contourMetrics(clamped.points, clamped.segs).edges[2].bulge!)).toBeLessThan(600)
  })

  it('顺时针轮廓自动纠正为逆时针（反转并同步弧高方向）', () => {
    const cw: Vec2[] = [[0, 0], [0, 400], [600, 400], [600, 0]]
    const segs = [{}, { type: 'arc' as const, bulge: 60 }, {}, {}]
    const ccw = ensureContourCCW(cw, segs)
    const m = contourMetrics(ccw.points, ccw.segs)
    expect(m.winding).toBe(1)
    expect(m.hasCurve).toBe(true)
    expect(m.edges.some((e) => e.type === 'arc')).toBe(true)
    // 面积应与原轮廓展平面积一致
    expect(m.area).toBeCloseTo(contourMetrics(cw, segs).area, 1)
  })

  it('反转轮廓保持几何不变（面积、弧长）', () => {
    const segs = [{}, {}, { type: 'arc' as const, bulge: 80 }, {}]
    const r = reverseContour(rect(600, 400), segs)
    expect(contourMetrics(r.points, r.segs).area).toBeCloseTo(contourMetrics(rect(600, 400), segs).area, 2)
    expect(contourMetrics(r.points, r.segs).winding).toBe(-1)
  })
})

describe('吸附与圆弧条带', () => {
  it('网格吸附到步长整数倍', () => {
    expect(snapPoint([103, 297], 10)).toEqual([100, 300])
    expect(snapPoint([103, 297], 0)).toEqual([103, 297])
  })

  it('角度吸附保持长度并吸附到指定角度步长', () => {
    const p = snapAnglePoint([0, 0], [100, 24], 15)
    expect(Math.hypot(p[0], p[1])).toBeCloseTo(Math.hypot(100, 24), 5)
    const ang = Math.atan2(p[1], p[0]) / (Math.PI / 180)
    expect(Math.abs(ang - Math.round(ang / 15) * 15)).toBeLessThan(1e-6)
  })

  it('圆弧条带：外凸弧门板/弧形立板的平面轮廓、面积与弧长', () => {
    const band = arcBand([600, 400], [0, 400], 80, 20, 18, 16)
    expect(band.length).toBe(34)
    const m = contourMetrics(band)
    expect(m.area).toBeGreaterThan(0)
    // 面积约等于 弧长 × 18（外弧略长）
    const g = arcGeom([600, 400], [0, 400], 80)
    expect(m.area).toBeGreaterThan(g.length * 18 * 0.95)
    expect(m.area).toBeLessThan(g.length * 18 * 1.35)
    // 最大深度接近 400 + 80 + 20
    expect(m.bounds.maxZ).toBeGreaterThan(400 + 80 + 15)
  })

  it('内凹弧条带位于弦的后方（不越过弦）', () => {
    const band = arcBand([600, 400], [0, 400], -80, 0, 18, 16)
    const m = contourMetrics(band)
    expect(m.bounds.maxZ).toBeLessThanOrEqual(400.01)
    expect(m.bounds.minZ).toBeLessThan(400 - 80 + 1)
  })
})

describe('展平与旧版图形一致', () => {
  it('直线轮廓展平后与原节点完全一致', () => {
    const pts = Lshape()
    expect(flattenContour(pts)).toEqual(pts)
  })
})
