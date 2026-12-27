import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, CornerDownRight, Pentagon, Plus, RotateCcw, Spline, Trash2, X } from 'lucide-react'
import type { Cabinet, CabinetShape, ContourSeg, Vec2 } from '../types'
import { rectOutline, shapeContour } from '../engine/geometry'
import {
  arcGeom, contourMetrics, ensureContourCCW, flattenContour, insertNode, makeEdgeHorizontal, makeEdgePerpendicular,
  makeEdgeVertical, moveNode, normalizeSegs, removeNodeAt, setEdgeAngle, setEdgeArc, setEdgeCurve, setEdgeLength,
  setEdgeLine, setInteriorAngle, snapDragPoint, type EditableContour,
} from '../engine/contour'
import { circleContour, recognizeStroke } from '../engine/strokeRec'
import { useStore } from '../store/useStore'

interface Preset {
  id: string
  name: string
  group: string
  build: (w: number, d: number) => EditableContour
}

const noSegs = (n: number): ContourSeg[] => Array.from({ length: n }, () => ({}))

const PRESETS: Preset[] = [
  { id: 'rect', name: '矩形', group: '基础', build: (w, d) => ({ points: rectOutline(w, d), segs: noSegs(4) }) },
  { id: 'concave-front', name: '凹形·前缺口', group: '凹形', build: (w, d) => shapeContour('concave', w, d, { notchSide: 'front' }) },
  { id: 'concave-back', name: '凹形·后缺口', group: '凹形', build: (w, d) => shapeContour('concave', w, d, { notchSide: 'back' }) },
  { id: 'concave-left', name: '凹形·左缺口', group: '凹形', build: (w, d) => shapeContour('concave', w, d, { notchSide: 'left' }) },
  { id: 'concave-right', name: '凹形·右缺口', group: '凹形', build: (w, d) => shapeContour('concave', w, d, { notchSide: 'right' }) },
  { id: 'irregular-concave', name: '不规则凹形', group: '凹形', build: (w, d) => shapeContour('irregular', w, d, { variant: 'concave' }) },
  { id: 'bevel-left', name: '斜角·单侧左', group: '斜角', build: (w, d) => shapeContour('bevel', w, d, { bevelSide: 'left' }) },
  { id: 'bevel-right', name: '斜角·单侧右', group: '斜角', build: (w, d) => shapeContour('bevel', w, d, { bevelSide: 'right' }) },
  { id: 'bevel-both', name: '斜角·双侧', group: '斜角', build: (w, d) => shapeContour('bevel', w, d, { bevelSide: 'both' }) },
  { id: 'bevel-multi', name: '斜角·多段斜边', group: '斜角', build: (w, d) => shapeContour('bevel', w, d, { bevelSide: 'multi' }) },
  { id: 'trap-narrow', name: '梯形·前窄后宽', group: '梯形', build: (w, d) => shapeContour('trapezoid', w, d, {}) },
  { id: 'trap-wide', name: '梯形·前宽后窄', group: '梯形', build: (w, d) => shapeContour('trapezoid', w, d, { inset: -Math.min(w, d) * 0.18 }) },
  { id: 'trap-asym', name: '梯形·左右不对称', group: '梯形', build: (w, d) => shapeContour('trapezoid', w, d, { insetLeft: Math.min(w, d) * 0.08, insetRight: Math.min(w, d) * 0.36 }) },
  { id: 'arc-convex', name: '弧形·外凸', group: '弧形', build: (w, d) => shapeContour('arc', w, d, { arcMode: 'convex' }) },
  { id: 'arc-concave', name: '弧形·内凹', group: '弧形', build: (w, d) => shapeContour('arc', w, d, { arcMode: 'concave', bulge: Math.min(w, d) * 0.22 }) },
  { id: 'arc-semi', name: '弧形·半圆', group: '弧形', build: (w, d) => shapeContour('arc', w, d, { arcMode: 'semi' }) },
  { id: 'arc-quarter', name: '弧形·1/4 圆', group: '弧形', build: (w, d) => shapeContour('arc', w, d, { arcMode: 'quarter' }) },
  { id: 'arc-multi', name: '弧形·多段弧', group: '弧形', build: (w, d) => shapeContour('arc', w, d, { arcMode: 'multi' }) },
  { id: 'arc-line', name: '弧形·弧直组合', group: '弧形', build: (w, d) => shapeContour('arc', w, d, { arcMode: 'lineArc' }) },
  { id: 'poly-5', name: '五边形', group: '多边形', build: (w, d) => shapeContour('polygon', w, d, { sides: 5 }) },
  { id: 'poly-6', name: '六边形', group: '多边形', build: (w, d) => shapeContour('polygon', w, d, { sides: 6 }) },
  { id: 'poly-8', name: '八边形', group: '多边形', build: (w, d) => shapeContour('polygon', w, d, { sides: 8 }) },
  { id: 'poly-irregular', name: '不规则多边形', group: '多边形', build: (w, d) => shapeContour('polygon', w, d, { sides: 7, irregular: 1 }) },
  { id: 'irregular', name: '不规则异形', group: '不规则', build: (w, d) => shapeContour('irregular', w, d, {}) },
]

type Tool = 'select' | 'add' | 'draw' | 'stroke'
type OutlineDir = 'front' | 'top' | 'side'

const DIR_META: Record<OutlineDir, { name: string; desc: string; axes: string; use: string[] }> = {
  front: {
    name: '柜体正面轮廓',
    desc: '绘制柜子从正面看过去的整体外形',
    axes: '左右 = 宽（X） · 上下 = 高（Y）',
    use: ['矩形柜', '梯形柜', '斜边柜', '斜顶柜', '拱形柜', '弧形柜', '多边形柜', '不规则柜', '异形门板', '异形外观结构'],
  },
  top: {
    name: '柜体俯视轮廓',
    desc: '绘制柜子从上往下看过去的整体占地形状',
    axes: '左右 = 宽（X） · 前后 = 深（Z）',
    use: ['L 型柜', 'U 型柜', '转角柜', '斜角柜', '不规则厨房柜', '异形地柜', '异形台面'],
  },
  side: {
    name: '柜体侧面轮廓',
    desc: '绘制柜子从侧面看过去的整体外形',
    axes: '前后 = 深（Z） · 上下 = 高（Y）',
    use: ['斜顶柜', '楼梯底柜', '侧面倾斜柜', '深度不规则柜体', '侧面异形结构'],
  },
}

const EDGE_TYPE_LABELS: Record<string, string> = { line: '直线', arc: '圆弧', curve: '曲线' }

function distPointSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  if (l2 < 1e-9) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2))
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
}

function projectOnSeg(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  if (l2 < 1e-9) return [a[0], a[1]]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2))
  return [a[0] + dx * t, a[1] + dz * t]
}

function contourOfCabinet(c: Cabinet): EditableContour {
  const src = c.shape === 'custom' && c.outline.length >= 3
    ? { points: c.outline, segs: c.contour?.segs ?? [] }
    : shapeContour(c.shape, c.width, c.depth, c.shapeParams)
  const ccw = ensureContourCCW(src.points, src.segs)
  return { points: ccw.points, segs: ccw.segs }
}

export function OutlineEditor({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const showToast = useStore((s) => s.showToast)
  const cabinets = useMemo(() => (project?.cabinets ?? []).filter((c) => !c.freeform), [project])

  const [cabinetId, setCabinetId] = useState<string>(() => {
    const sel = cabinets.find((c) => c.id === selectedCabinetId)
    return sel?.id ?? cabinets[0]?.id ?? ''
  })
  const cabinet = cabinets.find((c) => c.id === cabinetId) ?? null
  const baseW = cabinet?.width ?? 1000
  const baseD = cabinet?.depth ?? 600
  const baseH = cabinet?.height ?? 2000

  const [points, setPoints] = useState<Vec2[]>([])
  const [segs, setSegs] = useState<ContourSeg[]>([])
  const [drawing, setDrawing] = useState(false)
  const [selVertex, setSelVertex] = useState<number | null>(null)
  const [selEdge, setSelEdge] = useState<number | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [drawDir, setDrawDir] = useState<OutlineDir>(() => cabinet?.outlineDir ?? 'front')
  const [chooser, setChooser] = useState(true)
  // 正面/侧面轮廓的第二坐标是高度 H，俯视轮廓的第二坐标是深度 D
  const baseV = drawDir === 'top' ? baseD : baseH
  const [strokePts, setStrokePts] = useState<Vec2[]>([])
  const strokeRef = useRef<Vec2[] | null>(null)
  const [gridOn, setGridOn] = useState(true)
  const [snapGrid, setSnapGrid] = useState(10)
  const [angleOn, setAngleOn] = useState(true)
  const [angleStep, setAngleStep] = useState(15)
  const [presetId, setPresetId] = useState('')
  const [polySides, setPolySides] = useState(6)
  const [message, setMessage] = useState('')
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<number | null>(null)

  const loadCabinet = (c: Cabinet | null, note = '') => {
    if (!c) { setPoints([]); setSegs([]); return }
    const ccw = contourOfCabinet(c)
    setPoints(ccw.points)
    setSegs(ccw.segs)
    setDrawing(false)
    setSelVertex(0)
    setSelEdge(0)
    setPresetId('')
    setTool('select')
    if (c.outlineDir) setDrawDir(c.outlineDir)
    setMessage(note || `已载入「${c.name}」当前轮廓：${ccw.points.length} 个节点`)
  }

  // 首次打开 & 切换柜体时载入轮廓
  const loadedFor = useRef<string>('')
  useEffect(() => {
    if (!cabinet || loadedFor.current === cabinet.id) return
    loadedFor.current = cabinet.id
    loadCabinet(cabinet)
  }, [cabinet])

  const closed = !drawing && points.length >= 3
  const metrics = useMemo(() => (points.length >= 3 ? contourMetrics(points, segs) : null), [points, segs])
  const issues = useMemo(() => {
    if (drawing) return []
    if (!metrics) return [{ code: 'tooFew' as const, message: '轮廓至少需要 3 个节点' }]
    return metrics.issues
  }, [metrics, drawing])
  const edgeCount = drawing ? Math.max(0, points.length - 1) : points.length

  const report = useMemo(() => {
    if (!points.length) return null
    const bounds = points.reduce((b, p) => ({ minX: Math.min(b.minX, p[0]), maxX: Math.max(b.maxX, p[0]), minZ: Math.min(b.minZ, p[1]), maxZ: Math.max(b.maxZ, p[1]) }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity })
    const types = metrics?.edges.map((e) => e.type) ?? []
    const hasArc = types.includes('arc')
    const hasCurve = types.includes('curve')
    let shape = '自定义不规则轮廓'
    if (closed && !issues.length && metrics) {
      const n = points.length
      const lines = metrics.edges.map((e) => e.angle)
      const nearly = (a: number, b: number, tol = 4) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return 180 - d <= tol }
      if (hasCurve) shape = '自定义不规则轮廓（含曲线边）'
      else if (hasArc) shape = metrics.reflexCount > 0 ? '凹形弧形组合轮廓' : '弧形 / 圆弧组合轮廓'
      else if (metrics.reflexCount > 0) shape = n === 4 ? '凹四边形 / 凹形轮廓' : '凹形多边形轮廓'
      else if (n === 3) shape = '三角形'
      else if (n === 4) {
        const [a0, a1, a2, a3] = lines
        const p01 = nearly(a0, a2), p12 = nearly(a1, a3)
        const right = nearly(a1 - a0, 90) && nearly(a2 - a1, 90) && nearly(a3 - a2, 90)
        shape = right ? '矩形' : (p01 || p12) ? '梯形 / 平行四边形' : '不规则四边形'
      } else shape = '凸多边形'
    }
    // 最小宽度：轮廓在不同方向上的最小投影宽度（近似）
    let minWidth = Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ)
    if (closed && points.length >= 3) {
      minWidth = Infinity
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length]
        const dx = b[0] - a[0], dz = b[1] - a[1]
        const len = Math.hypot(dx, dz)
        if (len < 1) continue
        const nx = -dz / len, nz = dx / len
        let lo = Infinity, hi = -Infinity
        for (const p of points) { const d = p[0] * nx + p[1] * nz; lo = Math.min(lo, d); hi = Math.max(hi, d) }
        minWidth = Math.min(minWidth, hi - lo)
      }
      if (!Number.isFinite(minWidth)) minWidth = 0
    }
    return {
      shape,
      maxW: bounds.maxX - bounds.minX,
      minW: minWidth,
      height: bounds.maxZ - bounds.minZ,
      status: drawing ? '未闭合（绘制中）' : issues.length ? `存在 ${issues.length} 个问题` : '已闭合 · 校验通过',
      closed: closed && !issues.length,
    }
  }, [points, metrics, closed, issues, drawing])
  const selectedDirMeta = DIR_META[drawDir]

  // 画布视图范围（mm）
  const view = useMemo(() => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
    const src = points.length ? points : [[0, 0] as Vec2, [baseW, baseV] as Vec2]
    for (const [x, z] of src) { minX = Math.min(minX, x); minZ = Math.min(minZ, z); maxX = Math.max(maxX, x); maxZ = Math.max(maxZ, z) }
    if (!Number.isFinite(minX)) { minX = 0; minZ = 0; maxX = baseW; maxZ = baseV }
    const span = Math.max(maxX - minX, maxZ - minZ, 200)
    const pad = Math.max(110, span * 0.16)
    const vx0 = minX - pad, vz1 = maxZ + pad
    const vw = maxX - minX + pad * 2, vh = maxZ - minZ + pad * 2
    const unit = Math.max(vw, vh) / 100
    return { vx0, vz1, vw, vh, unit, sx: (x: number) => x - vx0, sy: (z: number) => vz1 - z }
  }, [points, baseW, baseV])

  const toMm = (clientX: number, clientY: number): Vec2 => {
    const svg = svgRef.current
    if (!svg) return [0, 0]
    const ctm = svg.getScreenCTM()
    if (ctm) {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
      return [pt.x + view.vx0, view.vz1 - pt.y]
    }
    return [0, 0]
  }

  // 拖动节点（全局监听）
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const idx = dragRef.current
      if (idx === null) return
      const raw = toMm(e.clientX, e.clientY)
      const n = points.length
      const origin = n > 1 ? points[(idx - 1 + n) % n] : null
      const snapped = snapDragPoint(origin, raw, gridOn ? snapGrid : 0, angleOn ? angleStep : 0)
      const next = moveNode(points, segs, idx, [Math.max(-5000, snapped[0]), Math.max(-5000, snapped[1])])
      setPoints(next.points)
      setSegs(next.segs)
    }
    const onUp = () => { dragRef.current = null }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [points, segs, gridOn, snapGrid, angleOn, angleStep, view])

  const applyPreset = (p: Preset) => {
    setChooser(false)
    // 内置模板（凹形 / 弧形 / 多边形等）是俯视平面轮廓模板
    setDrawDir('top')
    const built = ensureContourCCW(p.build(baseW, baseV).points, p.build(baseW, baseV).segs)
    setPoints(built.points)
    setSegs(built.segs)
    setDrawing(false)
    setSelVertex(0)
    setSelEdge(0)
    setPresetId(p.id)
    setTool('select')
    setMessage(`已载入模板「${p.name}」：${built.points.length} 个节点，${built.segs.filter((s) => s.type).length} 条曲线边（可继续编辑后应用）`)
  }

  const applyCustomPolygon = () => {
    setChooser(false)
    setDrawDir('top')
    const n = Math.max(3, Math.min(24, Math.round(polySides)))
    const built = ensureContourCCW(shapeContour('polygon', baseW, baseV, { sides: n }).points, shapeContour('polygon', baseW, baseV, { sides: n }).segs)
    setPoints(built.points)
    setSegs(built.segs)
    setDrawing(false)
    setSelVertex(0)
    setSelEdge(0)
    setPresetId('poly-custom')
    setTool('select')
    setMessage(`已生成 ${n} 边形：${built.points.length} 个节点`)
  }

  const startDraw = () => {
    setChooser(false)
    setPoints([])
    setSegs([])
    setDrawing(true)
    setTool('draw')
    setSelVertex(null)
    setSelEdge(null)
    setPresetId('')
    setMessage('从零绘制：在画布上依次点击添加节点；至少 3 个点后点击「闭合轮廓」完成')
  }

  const closeOutline = () => {
    if (!drawing) { setMessage('轮廓已闭合'); return }
    if (points.length < 3) { setMessage('至少需要 3 个节点才能闭合轮廓'); return }
    setSegs(normalizeSegs(points, segs))
    setDrawing(false)
    setTool('select')
    setSelEdge(null)
    setMessage(`轮廓已闭合：共 ${points.length} 个节点`)
  }

  const insertAtMid = () => {
    if (points.length < 2) return
    const i = selEdge ?? 0
    const next = insertNode(points, segs, i)
    setPoints(next.points)
    setSegs(next.segs)
    setSelVertex(Math.min(i + 1, next.points.length - 1))
    setSelEdge(i)
    setMessage(`已在边 ${i + 1} 中点插入节点 P${i + 2}`)
  }

  const deleteVertex = () => {
    if (selVertex === null) { setMessage('请先选择要删除的节点'); return }
    if (points.length <= 3) { setMessage('至少保留 3 个节点'); return }
    const next = removeNodeAt(points, segs, selVertex)
    setPoints(next.points)
    setSegs(next.segs)
    setSelVertex(Math.min(selVertex, next.points.length - 1))
    setSelEdge(null)
    setMessage(`已删除节点 P${selVertex + 1}`)
  }

  const pickDir = (d: OutlineDir) => {
    setDrawDir(d)
    setChooser(false)
    // 选择方向 = 准备画新的该方向轮廓：清空旧轮廓，从第一笔开始（模板/逐点绘制仍可随时载入）
    setPoints([])
    setSegs([])
    setDrawing(false)
    setSelVertex(null)
    setSelEdge(null)
    setPresetId('')
    setTool('stroke')
    setMessage(`已选择「${DIR_META[d].name}」并清空旧轮廓：在画布上按住拖动一笔画线，松手自动识别为直线或圆弧；可连续画下一笔`)
  }

  const strokeStart = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool !== 'stroke') return
    if (chooser) setChooser(false)
    const p = toMm(e.clientX, e.clientY)
    strokeRef.current = [p]
    setStrokePts([p])
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const strokeMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const cur = strokeRef.current
    if (!cur) return
    const p = toMm(e.clientX, e.clientY)
    const last = cur[cur.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) {
      cur.push(p)
      setStrokePts([...cur])
    }
  }

  const strokeEnd = () => {
    const raw = strokeRef.current
    strokeRef.current = null
    setStrokePts([])
    if (!raw || raw.length < 2) return
    const rec = recognizeStroke(raw)
    if (!rec) {
      setMessage('笔迹无法准确识别：请画得更直一些（直线），或画成明显弯曲的圆弧 / 完整圆圈再试一次')
      return
    }
    if (rec.kind === 'circle') {
      const built = circleContour(rec.cx, rec.cz, rec.r)
      setPoints(built.points); setSegs(built.segs); setDrawing(false); setTool('select'); setSelVertex(null); setSelEdge(0); setPresetId('')
      setMessage(`已识别为圆：圆心 (${Math.round(rec.cx)}, ${Math.round(rec.cz)}) · 半径 ${Math.round(rec.r)} mm · 自动拆为 4 段标准圆弧边`)
      return
    }
    const start = raw[0], end = raw[raw.length - 1]
    // 笔触识别给出的是弧高比例（tan(θ/4)），轮廓边 bulge 约定为弧高 mm = 比例 × 弦长 / 2
    const bulgeRatio = rec.kind === 'arc' ? rec.bulge : 0
    const arcSeg = (chord: number): ContourSeg => (bulgeRatio && chord > 1 ? { type: 'arc', bulge: Math.round((bulgeRatio * chord / 2) * 10) / 10 } : {})
    if (points.length === 0) {
      const np: Vec2[] = [[Math.round(start[0] * 10) / 10, Math.round(start[1] * 10) / 10], [Math.round(end[0] * 10) / 10, Math.round(end[1] * 10) / 10]]
      const ns = normalizeSegs(np, [arcSeg(Math.hypot(end[0] - start[0], end[1] - start[1]))])
      setPoints(np); setSegs(ns); setDrawing(true); setSelVertex(1); setSelEdge(0); setPresetId('')
      setMessage(`第 1 条边：${rec.kind === 'arc' ? '圆弧' : '直线'} 已生成（角 ${Math.round((Math.atan2(np[1][1] - np[0][1], np[1][0] - np[0][0]) * 180 / Math.PI + 360) % 360)}°）；继续在画布上画下一笔`)
      return
    }
    const last = points[points.length - 1]
    const first = points[0]
    const closeTol = Math.max(30, gridOn ? snapGrid * 3 : 30)
    const nearClose = points.length >= 2 && Math.hypot(end[0] - first[0], end[1] - first[1]) <= closeTol
    if (nearClose) {
      const ns = normalizeSegs(points, [...segs, arcSeg(Math.hypot(first[0] - last[0], first[1] - last[1]))])
      // 若笔触从 last 直接画回起点，最后一条边即为闭合边
      setSegs(ns)
      setDrawing(false); setTool('select'); setSelEdge(points.length - 1); setSelVertex(null)
      const auto = contourMetrics(points, ns)
      setMessage(`轮廓已闭合（最后一条边：${rec.kind === 'arc' ? '圆弧' : '直线'}）：${auto.issues.length ? '仍有 ' + auto.issues.length + ' 个校验问题，请查看左侧提示' : '校验通过'}`)
      return
    }
    const pEnd: Vec2 = [Math.round(end[0] * 10) / 10, Math.round(end[1] * 10) / 10]
    const strokeDir = Math.atan2(end[1] - last[1], end[0] - last[0])
    // 若第一笔起点接近当前末端也没关系：直接用当前末端作为新边起点
    void strokeDir
    const np = [...points, pEnd]
    // 新边的圆弧弧高按原笔触的转向/弯曲方向保持，长度按实际新端点
    const ns = normalizeSegs(np, [...segs, arcSeg(Math.hypot(pEnd[0] - last[0], pEnd[1] - last[1]))])
    setPoints(np); setSegs(ns); setDrawing(true); setSelVertex(np.length - 1); setSelEdge(np.length - 2)
    setMessage(`第 ${np.length - 1} 条边：${rec.kind === 'arc' ? '圆弧' : '直线'} 已生成（自动接到上一笔末端）；继续画下一笔或靠近起点自动闭合`)
  }

  const onCanvasClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool !== 'add' && tool !== 'draw') return
    const raw = toMm(e.clientX, e.clientY)
    const ref = points.length ? points[Math.max(0, points.length - 1)] : null
    const p = snapDragPoint(ref, raw, gridOn ? snapGrid : 0, angleOn ? angleStep : 0)
    if (tool === 'draw') {
      const nextPts: Vec2[] = [...points, [p[0], p[1]]]
      setPoints(nextPts)
      setSegs(normalizeSegs(nextPts, [...segs, {}]))
      setSelVertex(nextPts.length - 1)
      setMessage(`已添加节点 P${nextPts.length}（${Math.round(p[0])}, ${Math.round(p[1])}）`)
      return
    }
    if (points.length < 2) return
    const count = drawing ? points.length - 1 : points.length
    let best = -1, bestD = Infinity
    for (let i = 0; i < count; i++) {
      const d = distPointSeg([p[0], p[1]], points[i], points[(i + 1) % points.length])
      if (d < bestD) { bestD = d; best = i }
    }
    if (best < 0 || bestD > 160) { setMessage('请在轮廓边附近点击以插入节点'); return }
    const proj = projectOnSeg([p[0], p[1]], points[best], points[(best + 1) % points.length])
    const next = insertNode(points, segs, best, proj)
    setPoints(next.points)
    setSegs(next.segs)
    setSelVertex(best + 1)
    setSelEdge(best)
    setMessage(`已在边 ${best + 1} 上插入节点 P${best + 2}`)
  }

  const apply = () => {
    if (!cabinet) return
    if (drawing) { setMessage('轮廓尚未闭合：请先点击「闭合轮廓」'); return }
    if (issues.length) { setMessage(`轮廓存在错误，无法应用：${issues[0].message}`); return }
    const ccw = ensureContourCCW(points, segs)
    const hasCurve = ccw.segs.some((s) => s.type === 'arc' || s.type === 'curve')
    updateCabinet(cabinet.id, {
      shape: 'custom',
      outline: ccw.points,
      contour: hasCurve ? { segs: ccw.segs, closed: true } : undefined,
      outlineDir: drawDir,
    })
    showToast(`异形轮廓已应用到「${cabinet.name}」，已重新生成板件与门板`)
    setTimeout(() => showToast(null), 2600)
    onClose()
  }

  const selectedMetric = selVertex !== null && metrics ? metrics.vertices[selVertex] : null
  const edgeMetric = selEdge !== null && selEdge < edgeCount && points.length >= 2
    ? (() => {
        const i = selEdge
        const a = points[i], b = points[(i + 1) % points.length]
        const seg = segs[i] ?? {}
        const s = metrics?.edges?.[i]
        const len = s && selEdge < points.length ? s.length : Math.hypot(b[0] - a[0], b[1] - a[1])
        const angle = s ? s.angle : ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) % 360 + 360) % 360
        return { i, a, b, seg, type: (seg.type ?? 'line') as 'line' | 'arc' | 'curve', len, angle, bulge: seg.bulge, ctrl: seg.ctrl }
      })()
    : null

  const flatPts = useMemo(() => {
    if (!points.length) return []
    return drawing ? points : flattenContour(points, segs, 16)
  }, [points, segs, drawing])
  const polyPoints = flatPts.map(([x, z]) => `${view.sx(x)},${view.sy(z)}`).join(' ')
  const r = Math.max(6.5, view.unit * 0.85)
  const stroke = Math.max(1.4, view.unit * 0.18)
  const fontSize = Math.max(9, view.unit * 1.15)

  if (!project) return null

  return (
    <div className="ol-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ol-modal" data-outline-editor onClick={(e) => e.stopPropagation()}>
        <div className="ol-head">
          <div className="prod-title">
            <span className="prod-title-icon"><Pentagon size={17} /></span>
            <div>
              <strong>异形轮廓编辑器</strong>
              <small>参数化轮廓：节点 · 边 · 角度 · 长度 · 圆弧 · 曲线 · 结构约束</small>
            </div>
          </div>
          <div className="ol-head-right">
            <label className="ol-cab-select">
              <span>目标柜体</span>
              <select aria-label="目标柜体" data-outline-cabinet value={cabinetId} onChange={(e) => { loadedFor.current = ''; setCabinetId(e.target.value) }}>
                {cabinets.length === 0 && <option value="">（当前工程没有可编辑柜体）</option>}
                {cabinets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <button className="btn primary" data-apply-outline disabled={!cabinet} onClick={apply}><Check size={15} /> 应用到柜体</button>
            <button className="icon-btn" data-close-outline-editor onClick={onClose} title="关闭"><X size={16} /></button>
          </div>
        </div>

        <div className="ol-body">
          {/* 左侧：模板 + 编辑工具 + 吸附 */}
          <aside className="ol-side">
            <div className="ol-section">
              <h4>形状模板</h4>
              <div className="ol-presets">
                {PRESETS.map((p) => (
                  <button key={p.id} data-preset={p.id} className={`ol-preset${presetId === p.id ? ' active' : ''}`} onClick={() => applyPreset(p)} title={`${p.group} · ${p.name}`}>
                    {p.name}
                  </button>
                ))}
              </div>
              <div className="ol-row">
                <label>自定义多边形边数</label>
                <input data-poly-sides type="number" min={3} max={24} value={polySides} onChange={(e) => setPolySides(Number(e.target.value))} />
                <button className="btn ghost small" data-preset-polygon onClick={applyCustomPolygon}>生成</button>
              </div>
            </div>
            <div className="ol-section">
              <h4>绘制 / 编辑</h4>
              <div className="ol-tool-row">
                <button data-ol-tool="select" className={`ol-tool${tool === 'select' ? ' active' : ''}`} onClick={() => setTool('select')}>选择/拖动</button>
                <button data-ol-tool="add" className={`ol-tool${tool === 'add' ? ' active' : ''}`} onClick={() => { setTool('add'); setMessage('加点：在轮廓边上点击即可插入节点') }}><Plus size={12} /> 加点</button>
                <button data-ol-tool="stroke" className={`ol-tool${tool === 'stroke' ? ' active' : ''}`} onClick={() => { setChooser(false); setTool('stroke'); setMessage('笔触模式：按住拖一笔画线，松手自动识别为直线 / 圆弧 / 圆；可直接连续画') }}><Spline size={12} /> 笔触画线</button>
                <button data-ol-tool="draw" className={`ol-tool${tool === 'draw' ? ' active' : ''}`} onClick={startDraw}><Spline size={12} /> 逐点绘制</button>
              </div>
              <div className="ol-tool-row">
                <button className="ol-tool" data-insert-mid onClick={insertAtMid}><CornerDownRight size={12} /> 边中点插点</button>
                <button className="ol-tool" data-del-vertex onClick={deleteVertex}><Trash2 size={12} /> 删除节点</button>
              </div>
              <div className="ol-tool-row">
                <button className={`ol-tool${drawing ? ' active' : ''}`} data-close-outline onClick={closeOutline}>闭合轮廓</button>
                <button className="ol-tool" data-reset-outline onClick={() => { loadedFor.current = cabinet?.id ?? ''; loadCabinet(cabinet, '已重置为柜体当前轮廓') }}><RotateCcw size={12} /> 重置</button>
              </div>
              <div className="ol-check-row">
                <label className="pf-check"><input type="checkbox" data-snap-grid checked={gridOn} onChange={(e) => setGridOn(e.target.checked)} /> 网格吸附</label>
                <label className="ol-num"><input data-snap-grid-step type="number" min={1} max={200} value={snapGrid} onChange={(e) => setSnapGrid(Number(e.target.value) || 0)} /> mm</label>
              </div>
              <div className="ol-check-row">
                <label className="pf-check"><input type="checkbox" data-snap-angle checked={angleOn} onChange={(e) => setAngleOn(e.target.checked)} /> 角度吸附</label>
                <label className="ol-num"><input data-snap-angle-step type="number" min={1} max={90} value={angleStep} onChange={(e) => setAngleStep(Number(e.target.value) || 0)} /> °</label>
              </div>
              <div className="ol-hint">{gridOn ? '拖动/绘制按网格步长吸附' : angleOn ? '拖动/绘制按角度步长吸附（保持长度）' : '完全自由绘制（不吸附）'}</div>
            </div>
            <div className="ol-section">
              <h4>轮廓校验</h4>
              {issues.length === 0 ? (
                <div className="ol-ok" data-issue-count="0"><Check size={13} /> 轮廓合法：无自相交、无重复节点、无零边</div>
              ) : (
                <div className="ol-issues" data-issue-count={issues.length}>
                  {issues.map((is, k) => (
                    <div key={k} className="ol-issue" data-issue={is.code}><AlertTriangle size={12} /> {is.message}</div>
                  ))}
                </div>
              )}
              {metrics && (
                <div className="ol-metrics">
                  <div><span>面积</span><strong>{(metrics.area / 1e6).toFixed(3)} ㎡</strong></div>
                  <div><span>周长</span><strong>{Math.round(metrics.perimeter)} mm</strong></div>
                  <div><span>节点 / 边</span><strong>{points.length} / {points.length}</strong></div>
                  <div><span>曲线边</span><strong>{metrics.edges.filter((e) => e.type !== 'line').length}</strong></div>
                  <div><span>凹角</span><strong>{metrics.reflexCount}</strong></div>
                  <div><span>包围盒</span><strong>{Math.round(metrics.bounds.width)} × {Math.round(metrics.bounds.depth)}</strong></div>
                </div>
              )}
            </div>
          </aside>

          {/* 中间：画布 */}
          <div className="ol-canvas-wrap">
            <svg ref={svgRef} className="ol-svg" data-outline-svg data-outline-dir={drawDir} data-outline-tool={tool} viewBox={`0 0 ${view.vw} ${view.vh}`} preserveAspectRatio="xMidYMid meet"
              onClick={onCanvasClick}
              onPointerDown={strokeStart} onPointerMove={strokeMove} onPointerUp={strokeEnd} onPointerCancel={strokeEnd}
              style={{ cursor: tool === 'draw' || tool === 'add' || tool === 'stroke' ? 'crosshair' : 'default', touchAction: tool === 'stroke' ? 'none' : 'auto' }}>
              <defs>
                <pattern id="ol-grid" width={50} height={50} patternUnits="userSpaceOnUse">
                  <path d="M 50 0 L 0 0 0 50" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={Math.max(0.8, view.unit * 0.08)} />
                </pattern>
              </defs>
              <rect x={0} y={0} width={view.vw} height={view.vh} fill="#1b2029" />
              <rect x={0} y={0} width={view.vw} height={view.vh} fill="url(#ol-grid)" />
              {/* 参考原柜体宽×深范围 */}
              <rect x={view.sx(0)} y={view.sy(baseV)} width={baseW} height={baseV} fill="none" stroke="rgba(127,179,242,0.22)" strokeDasharray={`${view.unit * 1.2} ${view.unit}`} strokeWidth={stroke * 0.8} />
              {flatPts.length >= 3 && (
                <polygon points={polyPoints} fill="rgba(47,125,225,0.16)" stroke="#5aa2f0" strokeWidth={stroke} strokeLinejoin="round" />
              )}
              {drawing && flatPts.length >= 2 && (
                <polyline points={polyPoints} fill="none" stroke="#e8c777" strokeWidth={stroke} strokeLinejoin="round" />
              )}
              {/* 每条边的命中区域 + 选中高亮 */}
              {Array.from({ length: edgeCount }).map((_, i) => {
                const a = points[i], b = points[(i + 1) % points.length]
                if (!a || !b) return null
                const active = selEdge === i
                return (
                  <g key={`e${i}`}>
                    {active && <line x1={view.sx(a[0])} y1={view.sy(a[1])} x2={view.sx(b[0])} y2={view.sy(b[1])} stroke="#f59e0b" strokeWidth={stroke * 2.2} strokeLinecap="round" opacity={0.85} />}
                    <line data-edge-hit={i} x1={view.sx(a[0])} y1={view.sy(a[1])} x2={view.sx(b[0])} y2={view.sy(b[1])} stroke="transparent" strokeWidth={Math.max(14, view.unit * 2)} pointerEvents={tool === 'draw' ? 'none' : 'auto'} style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                      e.stopPropagation()
                      if (tool === 'add') {
                        const raw = toMm(e.clientX, e.clientY)
                        const seg = segs[i] ?? {}
                        const at = seg.type === 'arc' || seg.type === 'curve' ? undefined : projectOnSeg(raw, a, b)
                        const next = insertNode(points, segs, i, at)
                        setPoints(next.points); setSegs(next.segs); setSelVertex(i + 1); setSelEdge(i)
                        setMessage(`已在边 ${i + 1} 上插入节点 P${i + 2}`)
                        return
                      }
                      setSelEdge(i); setSelVertex(null)
                    }} />
                    {/* 边中点插入手柄 */}
                    <circle data-insert-edge={i} className="ol-mid" pointerEvents={tool === 'draw' ? 'none' : 'auto'} cx={view.sx((a[0] + b[0]) / 2)} cy={view.sy((a[1] + b[1]) / 2)} r={r * 0.62}
                      fill="#1b2029" stroke="#8fbcf5" strokeWidth={stroke * 0.7} style={{ cursor: 'pointer' }}
                      onClick={(e) => {
                        e.stopPropagation()
                        const next = insertNode(points, segs, i)
                        setPoints(next.points); setSegs(next.segs); setSelVertex(i + 1); setSelEdge(i)
                        setMessage(`已插入节点 P${i + 2}`)
                      }} />
                    <text x={view.sx((a[0] + b[0]) / 2)} y={view.sy((a[1] + b[1]) / 2) + fontSize * 0.36} textAnchor="middle" fontSize={fontSize * 0.72} fill="#b9d4f5" pointerEvents="none">+</text>
                  </g>
                )
              })}
              {/* 节点 */}
              {points.map(([x, z], i) => {
                const active = selVertex === i
                return (
                  <g key={`v${i}`}>
                    <circle data-vertex-index={i} className={`ol-vertex${active ? ' active' : ''}`} pointerEvents={tool === 'draw' ? 'none' : 'auto'} cx={view.sx(x)} cy={view.sy(z)} r={active ? r * 1.25 : r}
                      fill={active ? '#f59e0b' : '#2f7de1'} stroke="#fff" strokeWidth={stroke * 0.9} style={{ cursor: 'grab' }}
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        if (tool === 'draw') return
                        setSelVertex(i); setSelEdge(null); dragRef.current = i
                      }}
                      onClick={(e) => { e.stopPropagation(); setSelVertex(i); setSelEdge(null) }} />
                    <text x={view.sx(x)} y={view.sy(z) - r * 1.5} textAnchor="middle" fontSize={fontSize} fontWeight={700} fill={active ? '#fbbf24' : '#cbd5e1'} pointerEvents="none">P{i + 1}</text>
                  </g>
                )
              })}
              {/* 笔触实时轨迹 */}
              {strokePts.length >= 2 && (() => {
                const sp0 = strokePts[0], sp1 = strokePts[strokePts.length - 1]
                const lenMm = Math.hypot(sp1[0] - sp0[0], sp1[1] - sp0[1])
                const ys = strokePts.map((p) => p[1])
                const top = Math.max(0, baseV - Math.max(...ys))
                const bottom = Math.max(0, Math.min(...ys))
                const txt = `长 ${Math.round(lenMm)} mm · 上 ${Math.round(top)} · 下 ${Math.round(bottom)}`
                const cw = Array.from(txt).reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? fontSize * 0.98 : fontSize * 0.56), 0) + fontSize * 1.2
                const chh = fontSize * 1.9
                const midX = (view.sx(sp0[0]) + view.sx(sp1[0])) / 2
                const midY = (view.sy(sp0[1]) + view.sy(sp1[1])) / 2 - chh * 1.35
                const cx = Math.max(4, Math.min(view.vw - cw - 4, midX - cw / 2))
                const cy = Math.max(4, Math.min(view.vh - chh - 4, midY))
                return (
                  <g data-stroke-live pointerEvents="none">
                    <polyline points={strokePts.map(([x, z]) => `${view.sx(x)},${view.sy(z)}`).join(' ')} fill="none" stroke="#f59e0b" strokeWidth={stroke * 2.2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${view.unit * 0.8} ${view.unit * 0.5}`} opacity={0.95} />
                    <circle cx={view.sx(strokePts[0][0])} cy={view.sy(strokePts[0][1])} r={r * 0.6} fill="#f59e0b" />
                    <circle cx={view.sx(strokePts[strokePts.length - 1][0])} cy={view.sy(strokePts[strokePts.length - 1][1])} r={r * 0.6} fill="#fbbf24" />
                    <g data-outline-live-len>
                      <rect x={cx} y={cy} width={cw} height={chh} rx={chh * 0.24} fill="#1b1611" opacity={0.92} />
                      <text x={cx + cw / 2} y={cy + chh * 0.69} textAnchor="middle" fontSize={fontSize * 0.95} fill="#ffd791" fontWeight={600} style={{ fontFamily: 'inherit' }}>{txt}</text>
                    </g>
                  </g>
                )
              })()}
              {/* 尺寸标注 */}
              {metrics && closed && (
                <g pointerEvents="none">
                  <text x={view.vw / 2} y={view.vh - fontSize * 0.9} textAnchor="middle" fontSize={fontSize * 1.05} fill="#93a4b8">
                    包围盒 {Math.round(metrics.bounds.width)} × {Math.round(metrics.bounds.depth)} mm · 面积 {(metrics.area / 1e6).toFixed(3)} ㎡ · {metrics.reflexCount} 个凹角
                  </text>
                </g>
              )}
              {points.length === 0 && (
                <text x={view.vw / 2} y={view.vh / 2} textAnchor="middle" fontSize={fontSize * 1.4} fill="#8b98a8">点击左侧「从零绘制」并在画布上依次点击添加节点</text>
              )}
            </svg>
            <div className="ol-dir-badge" data-outline-dir-badge>
              <strong>当前绘制：{selectedDirMeta.name}</strong>
              <span>{selectedDirMeta.axes}</span>
            </div>
            {chooser && (
              <div className="ol-start" data-outline-start>
                <div className="ol-start-head">
                  <strong>先选择要绘制的轮廓方向</strong>
                  <span>选好后在画布上按住拖一笔即可画线，松手自动识别成标准直线 / 圆弧 / 圆；不需要逐个点节点</span>
                </div>
                <div className="ol-dir-cards">
                  {(['front', 'top', 'side'] as OutlineDir[]).map((d) => {
                    const m = DIR_META[d]
                    return (
                      <button key={d} type="button" className="ol-dir-card" data-outline-mode={d} onClick={() => pickDir(d)}>
                        <div className="ol-dir-thumb" aria-hidden>
                          {d === 'front' && (
                            <svg viewBox="0 0 120 84">
                              <rect x="22" y="12" width="76" height="60" rx="3" fill="rgba(127,179,242,.14)" stroke="#7fb3f2" strokeWidth="2" />
                              <path d="M16 78 H104 M16 72 V80 M104 72 V80" stroke="#93a4b8" strokeWidth="1.4" fill="none" />
                              <path d="M10 12 V72 M6 12 H14 M6 72 H14" stroke="#93a4b8" strokeWidth="1.4" fill="none" />
                              <text x="60" y="82" textAnchor="middle" fontSize="9" fill="#9fb3c8">宽 X（左右）</text>
                              <text x="9" y="45" textAnchor="middle" fontSize="9" fill="#9fb3c8" transform="rotate(-90 9 45)">高 Y</text>
                              <path d="M60 4 V10 M56 7 L60 11 L64 7" stroke="#f59e0b" strokeWidth="1.6" fill="none" />
                              <text x="100" y="22" fontSize="9" fill="#f59e0b">正面</text>
                            </svg>
                          )}
                          {d === 'top' && (
                            <svg viewBox="0 0 120 84">
                              <path d="M24 18 H92 V44 H60 V68 H24 Z" fill="rgba(127,179,242,.14)" stroke="#7fb3f2" strokeWidth="2" strokeLinejoin="round" />
                              <circle cx="24" cy="18" r="3" fill="#f59e0b" />
                              <text x="60" y="82" textAnchor="middle" fontSize="9" fill="#9fb3c8">宽 X（左右）</text>
                              <text x="108" y="46" textAnchor="middle" fontSize="9" fill="#9fb3c8" transform="rotate(90 108 46)">深 Z</text>
                              <path d="M60 4 V11 M56 7 L60 12 L64 7" stroke="#f59e0b" strokeWidth="1.6" fill="none" />
                              <text x="96" y="15" fontSize="9" fill="#f59e0b">俯视</text>
                            </svg>
                          )}
                          {d === 'side' && (
                            <svg viewBox="0 0 120 84">
                              <path d="M26 70 V30 L74 14 V70 Z" fill="rgba(127,179,242,.14)" stroke="#7fb3f2" strokeWidth="2" strokeLinejoin="round" />
                              <path d="M20 74 H96 M20 70 V78 M96 70 V78" stroke="#93a4b8" strokeWidth="1.4" fill="none" />
                              <text x="58" y="82" textAnchor="middle" fontSize="9" fill="#9fb3c8">深 Z（前后）</text>
                              <text x="12" y="44" textAnchor="middle" fontSize="9" fill="#9fb3c8" transform="rotate(-90 12 44)">高 Y</text>
                              <path d="M90 8 V15 M86 11 L90 16 L94 11" stroke="#f59e0b" strokeWidth="1.6" fill="none" />
                              <text x="86" y="26" fontSize="9" fill="#f59e0b">侧面</text>
                            </svg>
                          )}
                        </div>
                        <strong>{m.name}</strong>
                        <p>{m.desc}</p>
                        <em>{m.axes}</em>
                        <small>适用：{m.use.join('、')}</small>
                        <span className="ol-dir-go">开始绘制 →</span>
                      </button>
                    )
                  })}
                </div>
                <div className="ol-start-foot">想直接用模板或精确改数值也可以：选任意方向后使用左侧「形状模板 / 加点 / 从零绘制」，原有节点微调、边参数、圆弧/曲线、校验全部保留。</div>
              </div>
            )}
            <div className="ol-status" data-outline-status>{message || `在画布上拖动蓝色节点；点击边可选中并设置长度/角度/圆弧/曲线`}</div>
          </div>

          {/* 右侧：识别结果 + 节点/边属性 */}
          <aside className="ol-props">
            <div className="ol-section" data-outline-report>
              <h4>轮廓识别结果</h4>
              {report ? (
                <div className="ol-report">
                  <div><span>绘制对象</span><strong>{selectedDirMeta.name}</strong></div>
                  <div><span>识别形状</span><strong data-report-shape>{report.shape}</strong></div>
                  <div><span>最大宽度</span><strong>{Math.round(report.maxW)} mm</strong></div>
                  <div><span>最小宽度</span><strong>{Math.round(report.minW)} mm</strong></div>
                  <div><span>{drawDir === 'top' ? '轮廓高度 / 深度' : drawDir === 'front' ? '轮廓高度（正面高）' : '轮廓高度（侧面高）'}</span><strong>{Math.round(report.height)} mm</strong></div>
                  <div><span>轮廓状态</span><strong data-report-status>{report.status}</strong></div>
                </div>
              ) : (
                <div className="ol-empty">还没有轮廓：在画布上按住拖一笔画线（直线 / 圆弧 / 圆），或选左侧模板开始</div>
              )}
            </div>
            <div className="ol-section">
              <h4>节点（{points.length}）</h4>
              <div className="ol-node-list">
                {points.map(([x, z], i) => {
                  const v = metrics?.vertices?.[i]
                  return (
                    <button key={i} data-node-index={i} className={`ol-node-btn${selVertex === i ? ' active' : ''}`}
                      onClick={() => { setSelVertex(i); setSelEdge(null) }}>
                      <span>P{i + 1}</span>
                      <em>({Math.round(x)}, {Math.round(z)})</em>
                      {v && !v.convex && <i className="ol-reflex" title="凹角">凹</i>}
                    </button>
                  )
                })}
              </div>
              {selVertex !== null && points[selVertex] && (
                <div className="ol-edit-box" data-node-editor={selVertex}>
                  <div className="ol-edit-title">节点 P{selVertex + 1}{selectedMetric ? ` · 内角 ${Math.round(selectedMetric.interior)}°（${selectedMetric.convex ? '凸角' : '凹角'}）` : ''}</div>
                  <div className="ol-fields">
                    <label className="pf-field"><span>X 坐标</span>
                      <span className="pf-input"><input data-node-x type="number" value={Math.round(points[selVertex][0] * 10) / 10}
                        onChange={(e) => { const n = moveNode(points, segs, selVertex, [Number(e.target.value) || 0, points[selVertex][1]]); setPoints(n.points); setSegs(n.segs) }} /><em>mm</em></span>
                    </label>
                    <label className="pf-field"><span>Z 坐标</span>
                      <span className="pf-input"><input data-node-z type="number" value={Math.round(points[selVertex][1] * 10) / 10}
                        onChange={(e) => { const n = moveNode(points, segs, selVertex, [points[selVertex][0], Number(e.target.value) || 0]); setPoints(n.points); setSegs(n.segs) }} /><em>mm</em></span>
                    </label>
                    <label className="pf-field"><span>内角（度）</span>
                      <span className="pf-input"><input data-node-angle type="number" value={Math.round(selectedMetric?.interior ?? 90)}
                        onChange={(e) => { const n = setInteriorAngle(points, segs, selVertex, Number(e.target.value) || 90); setPoints(n.points); setSegs(n.segs) }} /><em>°</em></span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="ol-section">
              <h4>边（{edgeCount}）</h4>
              {edgeMetric ? (
                <div className="ol-edit-box" data-edge-editor={edgeMetric.i}>
                  <div className="ol-edit-title">边 {edgeMetric.i + 1}：P{edgeMetric.i + 1} → P{((edgeMetric.i + 1) % points.length) + 1}</div>
                  <div className="ol-fields">
                    <label className="pf-field"><span>边类型</span>
                      <select data-edge-type value={edgeMetric.type}
                        onChange={(e) => {
                          const v = e.target.value
                          let n: EditableContour
                          if (v === 'arc') n = setEdgeArc(points, segs, edgeMetric.i, Math.max(10, edgeMetric.len * 0.2))
                          else if (v === 'curve') n = setEdgeCurve(points, segs, edgeMetric.i, [0, Math.max(10, edgeMetric.len * 0.2)])
                          else n = setEdgeLine(points, segs, edgeMetric.i)
                          setPoints(n.points); setSegs(n.segs)
                        }}>
                        <option value="line">直线</option>
                        <option value="arc">圆弧</option>
                        <option value="curve">曲线</option>
                      </select>
                    </label>
                    <label className="pf-field"><span>边长（真实长度）</span>
                      <span className="pf-input"><input data-edge-length type="number" value={Math.round(edgeMetric.len * 10) / 10}
                        onChange={(e) => { const n = setEdgeLength(points, segs, edgeMetric.i, Number(e.target.value) || 1); setPoints(n.points); setSegs(n.segs) }} /><em>mm</em></span>
                    </label>
                    <label className="pf-field"><span>方向角</span>
                      <span className="pf-input"><input data-edge-angle type="number" value={Math.round(edgeMetric.angle * 10) / 10}
                        onChange={(e) => { const n = setEdgeAngle(points, segs, edgeMetric.i, Number(e.target.value) || 0); setPoints(n.points); setSegs(n.segs) }} /><em>°</em></span>
                    </label>
                    {edgeMetric.type === 'arc' && (
                      <label className="pf-field"><span>弧高（正外凸 / 负内凹）</span>
                        <span className="pf-input"><input data-edge-bulge type="number" value={Math.round((edgeMetric.bulge ?? 0) * 10) / 10}
                          onChange={(e) => { const n = setEdgeArc(points, segs, edgeMetric.i, Number(e.target.value) || 0); setPoints(n.points); setSegs(n.segs) }} /><em>mm</em></span>
                      </label>
                    )}
                    {edgeMetric.type === 'arc' && edgeMetric.bulge !== undefined && (
                      <div className="ol-curve-info" data-edge-radius>
                        半径 {Math.round(arcGeom(edgeMetric.a, edgeMetric.b, edgeMetric.bulge).radius)} mm · 圆心角 {Math.round(arcGeom(edgeMetric.a, edgeMetric.b, edgeMetric.bulge).theta * 180 / Math.PI)}° · 弧长 {Math.round(arcGeom(edgeMetric.a, edgeMetric.b, edgeMetric.bulge).length)} mm
                      </div>
                    )}
                    {edgeMetric.type === 'curve' && (
                      <>
                        <label className="pf-field"><span>控制点偏移 X</span>
                          <span className="pf-input"><input data-edge-ctrl-x type="number" value={Math.round((edgeMetric.ctrl?.[0] ?? 0) * 10) / 10}
                            onChange={(e) => { const n = setEdgeCurve(points, segs, edgeMetric.i, [Number(e.target.value) || 0, edgeMetric.ctrl?.[1] ?? 0]); setPoints(n.points); setSegs(n.segs) }} /><em>mm</em></span>
                        </label>
                        <label className="pf-field"><span>控制点偏移 Z</span>
                          <span className="pf-input"><input data-edge-ctrl-z type="number" value={Math.round((edgeMetric.ctrl?.[1] ?? 0) * 10) / 10}
                            onChange={(e) => { const n = setEdgeCurve(points, segs, edgeMetric.i, [edgeMetric.ctrl?.[0] ?? 0, Number(e.target.value) || 0]); setPoints(n.points); setSegs(n.segs) }} /><em>mm</em></span>
                        </label>
                      </>
                    )}
                  </div>
                  <div className="ol-edge-actions">
                    <button className="ol-tool" data-edge-horizontal onClick={() => { const n = makeEdgeHorizontal(points, segs, edgeMetric.i); setPoints(n.points); setSegs(n.segs) }}>设为水平</button>
                    <button className="ol-tool" data-edge-vertical onClick={() => { const n = makeEdgeVertical(points, segs, edgeMetric.i); setPoints(n.points); setSegs(n.segs) }}>设为垂直</button>
                    <button className="ol-tool" data-edge-perp onClick={() => { const n = makeEdgePerpendicular(points, segs, edgeMetric.i); setPoints(n.points); setSegs(n.segs) }}>垂直上一边</button>
                    <button className="ol-tool" data-edge-line onClick={() => { const n = setEdgeLine(points, segs, edgeMetric.i); setPoints(n.points); setSegs(n.segs); setMessage('已设为直线（斜边）') }}>斜边 / 直线</button>
                    <button className="ol-tool" data-edge-arc onClick={() => { const n = setEdgeArc(points, segs, edgeMetric.i, Math.max(10, edgeMetric.len * 0.25)); setPoints(n.points); setSegs(n.segs); setMessage('已设为圆弧，可调整弧高') }}>设为圆弧</button>
                    <button className="ol-tool" data-edge-curve onClick={() => { const n = setEdgeCurve(points, segs, edgeMetric.i, [0, Math.max(10, edgeMetric.len * 0.25)]); setPoints(n.points); setSegs(n.segs); setMessage('已设为曲线，可调整控制点') }}>设为曲线</button>
                  </div>
                </div>
              ) : (
                <div className="ol-empty">点击画布上的边或工具栏「边」选中一条边，可修改边长、角度、圆弧/曲线参数</div>
              )}
            </div>

            <div className="ol-section">
              <h4>边列表（{edgeCount}）</h4>
              <div className="ol-edge-list">
                {Array.from({ length: edgeCount }).map((_, i) => {
                  const m = metrics?.edges?.[i]
                  const a = points[i], b = points[(i + 1) % points.length]
                  if (!a || !b) return null
                  const type = (segs[i]?.type ?? 'line') as 'line' | 'arc' | 'curve'
                  const len = m && i < points.length ? m.length : Math.hypot(b[0] - a[0], b[1] - a[1])
                  const ang = m && i < points.length ? m.angle : ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) % 360 + 360) % 360
                  return (
                    <button key={i} data-edge-row={i} className={`ol-edge-btn${selEdge === i ? ' active' : ''}`} onClick={() => { setSelEdge(i); setSelVertex(null) }}>
                      <span>边 {i + 1}</span>
                      <em>L {Math.round(len)} · {Math.round(ang)}°</em>
                      <i className={type === 'line' ? '' : 'curved'}>{EDGE_TYPE_LABELS[type]}</i>
                    </button>
                  )
                })}
              </div>
            </div>
          </aside>
        </div>

        <div className="ol-foot">
          <span><CornerDownRight size={12} /> 应用后将作为自定义轮廓（shape=custom）重新计算全部板件、门板、孔位与生产清单；异形板件在「生产中心 → 加工图纸」输出完整轮廓坐标与边长/角度/曲线参数</span>
          <button className="btn primary" data-apply-outline-foot disabled={!cabinet} onClick={apply}><Check size={14} /> 应用到柜体</button>
        </div>
      </div>
    </div>
  )
}
