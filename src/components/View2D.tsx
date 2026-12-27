import { useEffect, useMemo, useRef, useState } from 'react'
import type { AddBoardKind, Annotation, Cabinet, Door, Panel, Vec2, Vec3, ViewMode } from '../types'
import { outlineBounds } from '../engine/geometry'
import { flattenContour } from '../engine/contour'
import { openingSummary } from '../engine/openings'
import { annotationText, charWidthEm, resolveAnnotation, wrapAnnotationText } from '../engine/annotations'
import { resizeBox, resizeCabinetBox } from '../engine/edit'
import { countCutPieces } from '../engine/cut'
import type { CutJob } from '../engine/cut'
import { findMaterial } from '../data/materials'
import { FREEFORM_SIZE } from '../data/factory'
import { useStore } from '../store/useStore'

interface Props { view: Exclude<ViewMode, '3d'> }
type View2DId = Exclude<ViewMode, '3d'>

const PAD = 40
const HANDLE = 28

const KIND_COLOR: Record<string, string> = {
  leftSide: '#d9b98c', rightSide: '#d9b98c', top: '#c9a878', bottom: '#c9a878',
  back: '#b8a68c', fixedShelf: '#e0c9a4', adjustableShelf: '#e8d6b4', divider: '#d0b38b',
  door: '#9fb6c9', drawerFront: '#a8bccb', drawerSide: '#d9c4a4', drawerBottom: '#e3d1b2',
  toeKick: '#8a8f96', filler: '#cfcfcf', edgePanel: '#d9b98c',
  arcPanel: '#d9b98c', cornerBrace: '#c2a97f',
}

interface AxisView {
  hAxis: 0 | 2
  vAxis: 1 | 2
  /** 屏幕上方（top）手柄在本地下/上方向的 sign：正视/侧视 top 为 +1，俯视 top 为 -1（z 减小） */
  vTopSign: 1 | -1
}

type Part2DKind = 'panel' | 'door' | 'drawer' | 'hardware'

/** 左侧视图与右侧视图都按侧立面（深度 Z × 高度 Y）投影 */
const isSideView = (v: View2DId): boolean => v === 'side' || v === 'side-right'
/** 侧视图默认作用/显示的侧板：左侧视图=左侧板，右侧视图=右侧板 */
const sideKindOf = (v: View2DId): 'leftSide' | 'rightSide' => (v === 'side-right' ? 'rightSide' : 'leftSide')

function axisView(view: View2DId): AxisView {
  if (isSideView(view)) return { hAxis: 2, vAxis: 1, vTopSign: 1 }
  if (view === 'top') return { hAxis: 0, vAxis: 2, vTopSign: -1 }
  return { hAxis: 0, vAxis: 1, vTopSign: 1 }
}

/** 图纸上的点换算成自由拼装区世界坐标（自由区 position=0、高 FREEFORM_SIZE） */
function freeWorldPoint(view: View2DId, mmX: number, mmY: number): Vec3 {
  const clampFree = (v: number) => Math.max(0, Math.min(FREEFORM_SIZE, v))
  if (isSideView(view)) return [0, clampFree(FREEFORM_SIZE - mmY), clampFree(mmX)]
  if (view === 'top') return [clampFree(mmX), 0, clampFree(mmY)]
  return [clampFree(mmX), clampFree(FREEFORM_SIZE - mmY), 0]
}

function penKindLabel(kind: 'door' | 'drawer' | 'pegboard' | 'hardware' | 'board'): string {
  return kind === 'door' ? '门板' : kind === 'drawer' ? '抽屉' : kind === 'pegboard' ? '洞洞板' : kind === 'hardware' ? '五金' : '板件'
}

/** 笔触加板：按在视图中拖出的笔触长度 / 矩形计算自由板件的尺寸与中心（笔触画多长，板件就多长） */
function strokeBoardSize(kind: AddBoardKind, view: View2DId, a: Vec3, b: Vec3, thickness: number, step: number): { size: Vec3; center: Vec3 } {
  const T = Math.max(6, thickness)
  const snap = (v: number) => (step > 0 ? Math.round(v / step) * step : Math.round(v))
  const dx = Math.abs(b[0] - a[0])
  const dy = Math.abs(b[1] - a[1])
  const dz = Math.abs(b[2] - a[2])
  const cx = (a[0] + b[0]) / 2
  const cy = (a[1] + b[1]) / 2
  const cz = (a[2] + b[2]) / 2
  const clampY = (sizeY: number, y: number) => Math.max(sizeY / 2, Math.min(FREEFORM_SIZE - sizeY / 2, y))
  const round = (v: number, min = 40) => Math.max(min, snap(v))
  if (kind === 'shelf') {
    if (view === 'top') {
      const w = dx >= 40 ? round(dx) : 600
      const d = dz >= 40 ? round(dz) : 400
      return { size: [w, T, d], center: [dx >= 40 ? snap(cx) : a[0], T / 2, dz >= 40 ? snap(cz) : a[2]] }
    }
    if (isSideView(view)) {
      const d = dx >= 40 ? round(dx) : 400
      const y = dy >= 40 ? snap(cy) : snap(a[1]) + T / 2
      return { size: [600, T, d], center: [0, clampY(T, y), dx >= 40 ? snap(cz) : a[2]] }
    }
    const w = dx >= 40 ? round(dx) : 600
    const y = dy >= 40 ? snap(cy) : snap(a[1]) + T / 2
    return { size: [w, T, 400], center: [dx >= 40 ? snap(cx) : a[0], clampY(T, y), a[2]] }
  }
  if (kind === 'divider') {
    if (view === 'top') {
      const d = dz >= 40 ? round(dz) : 400
      return { size: [T, 800, d], center: [snap(a[0]), 400, dz >= 40 ? snap(cz) : a[2]] }
    }
    if (isSideView(view)) {
      const d = dx >= 40 ? round(dx) : 400
      const h = dy >= 60 ? round(dy, 60) : 800
      return { size: [T, h, d], center: [0, dy >= 60 ? clampY(h, snap(cy)) : clampY(h, 400), dx >= 40 ? snap(cz) : a[2]] }
    }
    const h = dy >= 60 ? round(dy, 60) : 800
    return { size: [T, h, 400], center: [snap(a[0]), dy >= 60 ? clampY(h, snap(cy)) : clampY(h, 400), a[2]] }
  }
  // 背景板 / 模拟墙：竖直大板（面朝 z），宽 × 高按笔触矩形；单点 / 短划用默认尺寸
  const isWall = kind === 'wall'
  const T2 = isWall ? Math.max(20, T + 22) : T
  const w = dx >= 60 ? round(dx, 60) : (isWall ? 2400 : 1200)
  const h = dy >= 60 ? round(dy, 60) : (isWall ? 2200 : 1500)
  return {
    size: [w, h, T2],
    center: [dx >= 60 ? snap(cx) : a[0], dy >= 60 ? clampY(h, snap(cy)) : clampY(h, h / 2), a[2]],
  }
}

type DragState =
  | {
      type: 'part'
      cabinetId: string
      kind: Part2DKind
      id: string
      axis: 0 | 1 | 2
      sign: 1 | -1
      view: View2DId
      bounds: { minX: number; minY: number }
      startMm: [number, number]
      startClientX: number
      startClientY: number
      size: Vec3
      position: Vec3
      moved: boolean
    }
  | {
      type: 'cabinet'
      cabinetId: string
      axis: 0 | 1 | 2
      sign: 1 | -1
      view: View2DId
      bounds: { minX: number; minY: number }
      startMm: [number, number]
      startClientX: number
      startClientY: number
      width: number
      height: number
      depth: number
      position: Vec3
      moved: boolean
    }
  | {
      type: 'cut'
      cabinetId: string
      view: View2DId
      bounds: { minX: number; minY: number }
      startMm: [number, number]
      startClientX: number
      startClientY: number
    }
  | {
      type: 'move'
      cabinetId: string
      kind: Part2DKind
      id: string
      view: View2DId
      bounds: { minX: number; minY: number }
      startMm: [number, number]
      startClientX: number
      startClientY: number
      original: Vec3
      moved: boolean
    }

interface PreviewLine { x1: number; y1: number; x2: number; y2: number; count?: number }

interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

function snapMm(value: number, step: number): number {
  if (!step || step <= 0) return value
  return Math.round(value / step) * step
}

/**
 * 把 2D 图纸上的一条自动吸附水平/竖直的划线换算为每个柜体（含自由拼装区）局部坐标的切割任务。
 * 返回预览线（图纸 mm 坐标）与划线主轴长度。
 */
function buildCutJobs2D(
  cabinets: Cabinet[], view: View2DId, start: [number, number], cur: [number, number], step: number,
): { jobs: CutJob[]; preview: { x1: number; y1: number; x2: number; y2: number; orientation: 'horizontal' | 'vertical' } } | null {
  if (view === 'outline') return null
  const [sx, sy] = start
  const [cx, cy] = cur
  const dx = cx - sx
  const dy = cy - sy
  const jobs: CutJob[] = []
  for (const c of cabinets) {
    if (!c.visible || Math.abs(c.rotationY) > 1e-3) continue
    if (view === 'top') {
      if (Math.abs(dx) >= Math.abs(dy)) {
        const z = snapMm((sy + cy) / 2, step)
        jobs.push({ cabinetId: c.id, spec: { plane: 'top', orientation: 'horizontal', coord: z - c.position[2], span: [sx - c.position[0], cx - c.position[0]] } })
      } else {
        const x = snapMm((sx + cx) / 2, step)
        jobs.push({ cabinetId: c.id, spec: { plane: 'top', orientation: 'vertical', coord: x - c.position[0], span: [sy - c.position[2], cy - c.position[2]] } })
      }
      continue
    }
    if (Math.abs(dx) >= Math.abs(dy)) {
      const ySvg = snapMm((sy + cy) / 2, step)
      const coord = c.position[1] + c.height - ySvg
      if (isSideView(view)) {
        jobs.push({ cabinetId: c.id, onlyKind: sideKindOf(view), spec: { plane: 'side', orientation: 'horizontal', coord, span: [sx - c.position[2], cx - c.position[2]] } })
      } else {
        jobs.push({ cabinetId: c.id, spec: { plane: 'front', orientation: 'horizontal', coord, span: [sx - c.position[0], cx - c.position[0]] } })
      }
    } else {
      const xSvg = snapMm((sx + cx) / 2, step)
      const span: [number, number] = [c.position[1] + c.height - sy, c.position[1] + c.height - cy]
      if (isSideView(view)) {
        jobs.push({ cabinetId: c.id, onlyKind: sideKindOf(view), spec: { plane: 'side', orientation: 'vertical', coord: xSvg - c.position[2], span } })
      } else {
        jobs.push({ cabinetId: c.id, spec: { plane: 'front', orientation: 'vertical', coord: xSvg - c.position[0], span } })
      }
    }
  }
  if (!jobs.length) return null
  // 预览线：按第一台参与切割的柜体（自由拼装区通常 position=0）换算回图纸坐标
  const first = jobs[0]
  const fc = cabinets.find((c) => c.id === first.cabinetId)!
  if (view === 'top') {
    if (first.spec.orientation === 'horizontal') {
      const z = first.spec.coord + fc.position[2]
      return { jobs, preview: { x1: sx, y1: z, x2: cx, y2: z, orientation: 'horizontal' } }
    }
    const x = first.spec.coord + fc.position[0]
    return { jobs, preview: { x1: x, y1: sy, x2: x, y2: cy, orientation: 'vertical' } }
  }
  if (first.spec.orientation === 'horizontal') {
    const ySvg = fc.position[1] + fc.height - first.spec.coord
    return { jobs, preview: { x1: sx, y1: ySvg, x2: cx, y2: ySvg, orientation: 'horizontal' } }
  }
  const xSvg = (isSideView(view) ? fc.position[2] : fc.position[0]) + first.spec.coord
  return { jobs, preview: { x1: xSvg, y1: sy, x2: xSvg, y2: cy, orientation: 'vertical' } }
}

function Dim({ x1, y1, x2, y2, label, vertical = false, fs = 36 }: {
  x1: number; y1: number; x2: number; y2: number; label: string; vertical?: boolean; fs?: number
}) {
  const midX = (x1 + x2) / 2
  const midY = (y1 + y2) / 2
  const tick = Math.max(4, fs * 0.3)
  const boxW = Math.max(fs * 2.4, label.length * fs * 0.62 + fs * 0.7)
  const boxH = fs * 1.5
  return (
    <g className="dim">
      <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={Math.max(1.2, fs * 0.05)} />
      <line x1={x1 - tick} y1={y1 - tick} x2={x1 + tick} y2={y1 + tick} strokeWidth={Math.max(1.2, fs * 0.05)} />
      <line x1={x2 - tick} y1={y2 - tick} x2={x2 + tick} y2={y2 + tick} strokeWidth={Math.max(1.2, fs * 0.05)} />
      <rect x={midX - boxW / 2} y={midY - boxH / 2} width={boxW} height={boxH} rx={fs * 0.18} className="dim-label-bg" strokeWidth={Math.max(1, fs * 0.04)} />
      <text x={midX} y={midY} textAnchor="middle" dominantBaseline="central" className="dim-label" style={{ fontSize: fs * 0.82 }}>{label}</text>
      {vertical && <text x={midX} y={midY} textAnchor="middle" className="dim-label-sr">{label}</text>}
    </g>
  )
}

function panelRect(p: Panel, view: 'front' | 'side' | 'top', cabinet: Cabinet) {
  const [px, py, pz] = p.position
  if (view === 'front') return { x: px - p.size[0] / 2, y: cabinet.height - (py + p.size[1] / 2), w: p.size[0], h: p.size[1] }
  if (view === 'side') return { x: pz - p.size[2] / 2, y: cabinet.height - (py + p.size[1] / 2), w: p.size[2], h: p.size[1] }
  return { x: px - p.size[0] / 2, y: pz - p.size[2] / 2, w: p.size[0], h: p.size[2] }
}

function panelRectFor(p: Panel, view: View2DId, cabinet: Cabinet) {
  if (view === 'structure') return panelRect(p, 'front', cabinet)
  if (view === 'outline') return panelRect(p, 'top', cabinet)
  if (isSideView(view)) return panelRect(p, 'side', cabinet)
  return panelRect(p, view === 'side-right' ? 'side' : view, cabinet)
}

function doorRect(d: Door, view: View2DId, cabinet: Cabinet) {
  const v = view === 'structure' ? 'front' : view === 'outline' ? 'top' : isSideView(view) ? 'side' : view
  const w = v === 'side' ? d.size[2] : d.size[0]
  const x = v === 'side' ? d.position[2] - w / 2 : d.position[0] - w / 2
  const y = cabinet.height - (d.position[1] + d.size[1] / 2)
  return { x, y, w, h: d.size[1] }
}

export function View2D({ view }: Props) {
  const project = useStore((s) => s.project)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const selectScope = useStore((s) => s.selectScope)
  const tool = useStore((s) => s.tool)
  const addKind = useStore((s) => s.addKind)
  const showDoors = useStore((s) => s.showDoors)
  const annotationsHidden = useStore((s) => s.annotationsHidden)
  const selectCabinet = useStore((s) => s.selectCabinet)
  const selectPart = useStore((s) => s.selectPart)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const toggleDoor = useStore((s) => s.toggleDoor)
  const toggleDrawer = useStore((s) => s.toggleDrawer)
  const addBoardAt = useStore((s) => s.addBoardAt)
  const addFreeBoard = useStore((s) => s.addFreeBoard)
  const penPlace = useStore((s) => s.penPlace)
  const placePenAt = useStore((s) => s.placePenAt)
  const cancelPenPlace = useStore((s) => s.cancelPenPlace)
  const divideCabinet = useStore((s) => s.divideCabinet)
  const settings = project?.settings
  const svgRef = useRef<SVGSVGElement>(null)
  const dragVertex = useRef<number | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const divideRef = useRef<{ cabinetId: string; bounds: { minX: number; minY: number }; startMm: [number, number]; startClientX: number; startClientY: number; moved: boolean } | null>(null)
  /** 加板按笔触拖动定尺寸：记录起点、边界、厚度（长多少就是多少） */
  const addDragRef = useRef<{ view: View2DId; bounds: { minX: number; minY: number }; startMm: [number, number]; startClientX: number; startClientY: number; moved: boolean; thickness: number } | null>(null)
  const suppressClickRef = useRef(false) // 拖动结束后的合成 click 不应触发笔触放置 / 加板点击
  const [cutPreview, setCutPreview] = useState<PreviewLine | null>(null)
  const [dividePreview, setDividePreview] = useState<{ x1: number; y1: number; x2: number; y2: number; dir: 'h' | 'v' } | null>(null)
  const [addPreview, setAddPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)

  const bounds = useMemo(() => {
    if (!project || project.cabinets.length === 0) return { minX: -200, minY: -200, maxX: 2000, maxY: 2600 }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const c of project.cabinets) {
      if (c.freeform) {
        // 自由拼装区：坐标即世界坐标，按 0..FREEFORM_SIZE 的世界范围纳入图幅（x/z 与高度 y）
        const hx0 = isSideView(view) ? c.position[2] : c.position[0]
        const vy0 = view === 'top' || view === 'outline' ? c.position[2] : c.position[1]
        minX = Math.min(minX, hx0 - 100)
        maxX = Math.max(maxX, hx0 + FREEFORM_SIZE + 100)
        minY = Math.min(minY, vy0 - 100)
        maxY = Math.max(maxY, vy0 + FREEFORM_SIZE + 100)
        // 也纳入超出 0..3000 参考范围摆放的自由板件 / 五金 / 标注，避免被裁掉
        for (const p of c.panels) {
          const r = panelRectFor(p, view, c)
          const [rx, ry] = [hx0 + r.x, vy0 + r.y]
          minX = Math.min(minX, rx - 60); maxX = Math.max(maxX, rx + r.w + 60)
          minY = Math.min(minY, ry - 60); maxY = Math.max(maxY, ry + r.h + 60)
        }
        for (const h of c.hardware) {
          const rw = isSideView(view) ? h.size[2] : h.size[0]
          const rh = view === 'top' ? h.size[2] : h.size[1]
          const hx = isSideView(view) ? h.position[2] - rw / 2 : h.position[0] - rw / 2
          const hy = view === 'top' ? h.position[2] - rh / 2 : c.height - (h.position[1] + h.size[1] / 2)
          minX = Math.min(minX, hx0 + hx - 60); maxX = Math.max(maxX, hx0 + hx + rw + 60)
          minY = Math.min(minY, vy0 + hy - 60); maxY = Math.max(maxY, vy0 + hy + rh + 60)
        }
      } else {
        const ox = isSideView(view) ? c.position[2] : c.position[0]
        const ow = view === 'front' ? c.width : isSideView(view) ? c.depth : c.width
        const oh = view === 'top' ? c.depth : c.height
        minX = Math.min(minX, ox - 100)
        maxX = Math.max(maxX, ox + ow + 100)
        minY = Math.min(minY, c.position[1] - 100)
        maxY = Math.max(maxY, c.position[1] + oh + 100)
      }
      // 文字说明可能放在柜体外部，纳入图幅范围避免被裁掉
      for (const a of c.annotations ?? []) {
        if (!a.visible) continue
        const p = resolveAnnotation(c, a).position
        const ax = isSideView(view) ? c.position[2] + p[2] : c.position[0] + p[0]
        const ay = view === 'top' || view === 'outline' ? c.position[2] + p[2] : c.position[1] + (c.height - p[1])
        minX = Math.min(minX, ax - 420)
        maxX = Math.max(maxX, ax + 420)
        minY = Math.min(minY, ay - 170)
        maxY = Math.max(maxY, ay + 170)
      }
    }
    return { minX, minY, maxX, maxY }
  }, [project, view])
  const boundsRef = useRef(bounds)
  boundsRef.current = bounds
  const viewRef = useRef(view)
  viewRef.current = view

  const W = Math.max(400, bounds.maxX - bounds.minX)
  const H = Math.max(400, bounds.maxY - bounds.minY)
  const toSvg = (x: number, y: number) => [x - bounds.minX + PAD, y - bounds.minY + PAD] as const
  // 图纸内文字 / 标注统一按图幅缩放，避免在毫米坐标系里过小看不清
  const fs = Math.min(64, Math.max(26, Math.max(W, H) / 55))

  /** 把浏览器指针位置换算为图纸毫米坐标 */
  const clientToMm = (clientX: number, clientY: number, b: { minX: number; minY: number }): [number, number] => {
    const svg = svgRef.current
    if (!svg) return [0, 0]
    const ctm = svg.getScreenCTM()
    if (ctm) {
      const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
      return [p.x + b.minX - PAD, p.y + b.minY - PAD]
    }
    const rect = svg.getBoundingClientRect()
    const scale = Math.max(W + PAD * 2, H + PAD * 2) / Math.max(rect.width, rect.height)
    return [(clientX - rect.left) * scale + b.minX - PAD, (clientY - rect.top) * scale + b.minY - PAD]
  }
  const clientToMmRef = useRef(clientToMm)
  clientToMmRef.current = clientToMm

  // 全局拖动监听：缩放手柄拖动 & 切割划直线（使用 Pointer Events，兼容手写笔/手指/鼠标）
  useEffect(() => {
    const localDelta = (d: Extract<DragState, { type: 'part' | 'cabinet' }>, mm: [number, number]) => {
      const dx = mm[0] - d.startMm[0]
      const dy = mm[1] - d.startMm[1]
      let dxL = 0, dyL = 0, dzL = 0
      if (isSideView(d.view)) { dzL = dx; dyL = -dy }
      else if (d.view === 'top') { dxL = dx; dzL = dy }
      else { dxL = dx; dyL = -dy }
      return d.axis === 0 ? dxL : d.axis === 1 ? dyL : dzL
    }

    const onMove = (e: PointerEvent) => {
      const ad = addDragRef.current
      if (ad) {
        const dist = Math.abs(e.clientX - ad.startClientX) + Math.abs(e.clientY - ad.startClientY)
        if (dist < 4) return
        ad.moved = true
        const mm = clientToMmRef.current(e.clientX, e.clientY, ad.bounds)
        const step = useStore.getState().project?.settings.snap ?? 0
        setAddPreview({ x1: snapMm(ad.startMm[0], step), y1: snapMm(ad.startMm[1], step), x2: snapMm(mm[0], step), y2: snapMm(mm[1], step) })
        return
      }
      const dv = divideRef.current
      if (dv) {
        const dist = Math.abs(e.clientX - dv.startClientX) + Math.abs(e.clientY - dv.startClientY)
        if (dist < 4) return
        dv.moved = true
        const mm = clientToMmRef.current(e.clientX, e.clientY, dv.bounds)
        const dxm = mm[0] - dv.startMm[0]
        const dym = mm[1] - dv.startMm[1]
        const step = useStore.getState().project?.settings.snap ?? 0
        if (Math.abs(dxm) >= Math.abs(dym)) {
          const y = snapMm((dv.startMm[1] + mm[1]) / 2, step)
          setDividePreview({ x1: dv.startMm[0], y1: y, x2: mm[0], y2: y, dir: 'h' })
        } else {
          const x = snapMm((dv.startMm[0] + mm[0]) / 2, step)
          setDividePreview({ x1: x, y1: dv.startMm[1], x2: x, y2: mm[1], dir: 'v' })
        }
        return
      }
      const d = dragRef.current
      if (!d) return
      const mm = clientToMmRef.current(e.clientX, e.clientY, d.bounds)
      if (d.type === 'cut') {
        const s = useStore.getState()
        const prj = s.project
        if (!prj) return
        const step = prj.settings.snap ?? 0
        const built = buildCutJobs2D(prj.cabinets, viewRef.current, d.startMm, mm, step)
        if (!built) { setCutPreview(null); return }
        // 划线始终作用于线穿过的全部板件（不再受当前是否选中某块板影响）
        const count = countCutPieces(prj.cabinets, built.jobs)
        setCutPreview({ ...built.preview, count })
        return
      }
      const dist = Math.abs(e.clientX - d.startClientX) + Math.abs(e.clientY - d.startClientY)
      if (!d.moved) {
        if (dist < 3) return
        d.moved = true
        useStore.getState().beginDrag()
      }
      const step = useStore.getState().project?.settings.snap ?? 1
      if (d.type === 'move') {
        const dx = mm[0] - d.startMm[0]
        const dy = mm[1] - d.startMm[1]
        let next: Vec3 = [d.original[0], d.original[1], d.original[2]]
        if (isSideView(d.view)) {
          next = [d.original[0], d.original[1] - dy, d.original[2] + dx]
          next[1] = Math.max(0, snapMm(next[1], step))
          next[2] = snapMm(next[2], step)
        } else if (d.view === 'top' || d.view === 'outline') {
          next = [d.original[0] + dx, d.original[1], d.original[2] + dy]
          next[0] = snapMm(next[0], step)
          next[2] = snapMm(next[2], step)
        } else {
          next = [d.original[0] + dx, d.original[1] - dy, d.original[2]]
          next[0] = snapMm(next[0], step)
          next[1] = Math.max(0, snapMm(next[1], step))
        }
        useStore.getState().liveUpdatePartSize(d.cabinetId, d.kind, d.id, { position: next })
        return
      }
      if (d.type === 'part') {
        const delta = localDelta(d, mm)
        const res = resizeBox(d.size, d.position, d.axis, d.sign, delta, 10, step)
        useStore.getState().liveUpdatePartSize(d.cabinetId, d.kind, d.id, { size: res.size, position: res.position })
      } else {
        const delta = localDelta(d, mm)
        const res = resizeCabinetBox({ width: d.width, height: d.height, depth: d.depth, position: d.position }, d.axis, d.sign, delta, 100, step)
        useStore.getState().liveResizeCabinet(d.cabinetId, { width: res.width, height: res.height, depth: res.depth, position: res.position })
      }
    }

    const onUp = (e: PointerEvent) => {
      const ad = addDragRef.current
      addDragRef.current = null
      if (ad) {
        setAddPreview(null)
        if (!ad.moved) return
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
        const mm = clientToMmRef.current(e.clientX, e.clientY, ad.bounds)
        const st = useStore.getState()
        const step = st.project?.settings.snap ?? 0
        const a = freeWorldPoint(ad.view, snapMm(ad.startMm[0], step), snapMm(ad.startMm[1], step))
        const b = freeWorldPoint(ad.view, snapMm(mm[0], step), snapMm(mm[1], step))
        if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < 20) return
        const res = strokeBoardSize(st.addKind, ad.view, a, b, ad.thickness, step)
        st.addFreeBoard(st.addKind, res.center, { size: res.size, center: res.center, keepTool: true })
        return
      }
      const dv = divideRef.current
      divideRef.current = null
      if (dv) {
        setDividePreview(null)
        if (!dv.moved) return
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
        const mm = clientToMmRef.current(e.clientX, e.clientY, dv.bounds)
        const dxm = mm[0] - dv.startMm[0]
        const dym = mm[1] - dv.startMm[1]
        if (Math.hypot(dxm, dym) < 10) return
        const s = useStore.getState()
        const prj = s.project
        if (!prj) return
        const cab = prj.cabinets.find((c) => c.id === dv.cabinetId)
        if (!cab) return
        const step = prj.settings.snap ?? 0
        if (Math.abs(dxm) >= Math.abs(dym)) {
          const ySvg = snapMm((dv.startMm[1] + mm[1]) / 2, step)
          const coord = cab.position[1] + cab.height - ySvg
          s.divideCabinet(cab.id, 'h', coord, [dv.startMm[0] - cab.position[0], mm[0] - cab.position[0]])
        } else {
          const xSvg = snapMm((dv.startMm[0] + mm[0]) / 2, step)
          const coord = xSvg - cab.position[0]
          s.divideCabinet(cab.id, 'v', coord, [cab.position[1] + cab.height - dv.startMm[1], cab.position[1] + cab.height - mm[1]])
        }
        return
      }
      const d = dragRef.current
      dragRef.current = null
      setCutPreview(null)
      if (!d) return
      if (d.type === 'cut') {
        const mm = clientToMmRef.current(e.clientX, e.clientY, d.bounds)
        if (Math.hypot(mm[0] - d.startMm[0], mm[1] - d.startMm[1]) < 12) return
        const s = useStore.getState()
        const prj = s.project
        if (!prj) return
        const step = prj.settings.snap ?? 0
        const built = buildCutJobs2D(prj.cabinets, viewRef.current, d.startMm, mm, step)
        if (!built) return
        s.cutMany(built.jobs)
        return
      }
      if (d.moved) {
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
        useStore.getState().commitDrag()
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  useEffect(() => {
    if (!penPlace) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cancelPenPlace() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [penPlace, cancelPenPlace])

  if (!project) return null
  const grid = settings?.gridVisible !== false ? 50 : 0
  // 缩放手柄统一放到最上层渲染，避免被后绘制的背板 / 层板 / 门板遮住导致手写笔点不到
  const overlayHandles: React.ReactNode[] = []

  const onVertexMove = (c: Cabinet, index: number, e: React.PointerEvent<SVGCircleElement>) => {
    if (!svgRef.current) return
    const [x, z] = clientToMm(e.clientX, e.clientY, bounds)
    const next = c.outline.map((p, i) => (i === index ? ([Math.max(0, x - c.position[0]), Math.max(0, z - c.position[2])] as [number, number]) : p))
    updateCabinet(c.id, { outline: next, shape: 'custom' })
    dragVertex.current = index
  }

  const dragStartPart = (
    e: React.PointerEvent<SVGElement>, cabinet: Cabinet, kind: Part2DKind, id: string,
    size: Vec3, position: Vec3, axis: 0 | 1 | 2, sign: 1 | -1,
  ) => {
    e.stopPropagation()
    e.preventDefault()
    // 开始拖手柄调大小：先结束笔触放置，避免松手后的点击又把组件按笔触挪走
    if (useStore.getState().penPlace) useStore.getState().cancelPenPlace()
    dragRef.current = {
      type: 'part', cabinetId: cabinet.id, kind, id, axis, sign, view,
      bounds: { minX: bounds.minX, minY: bounds.minY },
      startMm: clientToMm(e.clientX, e.clientY, bounds), startClientX: e.clientX, startClientY: e.clientY,
      size: [...size] as Vec3, position: [...position] as Vec3, moved: false,
    }
  }

  const dragStartCabinet = (e: React.PointerEvent<SVGElement>, cabinet: Cabinet, axis: 0 | 1 | 2, sign: 1 | -1) => {
    e.stopPropagation()
    e.preventDefault()
    dragRef.current = {
      type: 'cabinet', cabinetId: cabinet.id, axis, sign, view,
      bounds: { minX: bounds.minX, minY: bounds.minY },
      startMm: clientToMm(e.clientX, e.clientY, bounds), startClientX: e.clientX, startClientY: e.clientY,
      width: cabinet.width, height: cabinet.height, depth: cabinet.depth, position: [...cabinet.position] as Vec3, moved: false,
    }
  }

  const startCut = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool !== 'cut') return
    if (view === 'outline') {
      e.stopPropagation()
      e.preventDefault()
      const s = useStore.getState()
      s.showToast('轮廓图只编辑平面形状，请切到正视图 / 左侧视图 / 右侧视图 / 俯视图再划线切割')
      setTimeout(() => s.showToast(null), 2600)
      return
    }
    if (!project.cabinets.some((c) => c.visible && Math.abs(c.rotationY) <= 1e-3)) {
      e.stopPropagation()
      e.preventDefault()
      const s = useStore.getState()
      s.showToast('还没有可切割的板件，先用「加板」或左侧组件库放一块板')
      setTimeout(() => s.showToast(null), 2600)
      return
    }
    e.stopPropagation()
    e.preventDefault()
    dragRef.current = {
      type: 'cut', cabinetId: selectedCabinetId ?? project.cabinets[0].id, view,
      bounds: { minX: bounds.minX, minY: bounds.minY },
      startMm: clientToMm(e.clientX, e.clientY, bounds), startClientX: e.clientX, startClientY: e.clientY,
    }
  }

  /**
   * 加板按住拖动：
   * - 正视图 / 结构图 + 普通柜 + 层板 / 隔板：画分隔线生成贯穿分块的层板 / 竖隔板（把柜子分隔成独立分块）
   * - 其它情况（自由拼装区 / 背景板 / 模拟墙 / 侧视图 / 俯视图）：按笔触长度生成自由板件，笔触画多长板件就多长
   */
  const startAddDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool !== 'add') return
    if (view === 'outline') return
    if (e.target instanceof Element && e.target.closest('.annotation')) return
    const [sxMm, syMm] = clientToMm(e.clientX, e.clientY, bounds)
    // 只有从普通柜体正面内部起笔的层板 / 竖隔板才走「画线分柜」；在柜外空白处起笔按笔触实际长度生成自由板件
    const inRegular = [...project.cabinets].reverse().find((c) => {
      if (c.freeform || Math.abs(c.rotationY) > 1e-3) return false
      return sxMm >= c.position[0] && sxMm <= c.position[0] + c.width && syMm >= c.position[1] && syMm <= c.position[1] + c.height
    })
    if ((view === 'front' || view === 'structure') && inRegular && (addKind === 'shelf' || addKind === 'divider')) {
      divideRef.current = {
        cabinetId: inRegular.id, bounds: { minX: bounds.minX, minY: bounds.minY },
        startMm: clientToMm(e.clientX, e.clientY, bounds), startClientX: e.clientX, startClientY: e.clientY, moved: false,
      }
      return
    }
    addDragRef.current = {
      view, bounds: { minX: bounds.minX, minY: bounds.minY },
      startMm: clientToMm(e.clientX, e.clientY, bounds), startClientX: e.clientX, startClientY: e.clientY, moved: false,
      thickness: project.cabinets.find((c) => c.freeform)?.boardThickness ?? 18,
    }
  }

  const drawingToFreeWorld = (mmX: number, mmY: number): Vec3 => freeWorldPoint(view, mmX, mmY)

  const handleAddClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool !== 'add') return
    if (view === 'outline') return
    e.stopPropagation()
    e.preventDefault()
    const [mmX, mmY] = clientToMm(e.clientX, e.clientY, bounds)
    // 点在普通柜体正面范围内：生成柜内层板 / 隔板（嵌入柜内）；其它位置：按笔触落点生成自由板件
    const inside = (view === 'front' || view === 'structure') ? [...project.cabinets].reverse().find((c) => {
      if (c.freeform || Math.abs(c.rotationY) > 1e-3) return false
      return mmX >= c.position[0] && mmX <= c.position[0] + c.width && mmY >= c.position[1] && mmY <= c.position[1] + c.height
    }) : undefined
    if (inside && addKind !== 'board' && addKind !== 'wall') {
      addBoardAt(inside.id, addKind, { x: mmX - inside.position[0], y: inside.position[1] + inside.height - mmY })
      return
    }
    const sel = project.cabinets.find((c) => c.id === selectedCabinetId)
    if (!inside && (isSideView(view) || view === 'top') && sel && !sel.freeform && addKind !== 'board' && addKind !== 'wall' && Math.abs(sel.rotationY) <= 1e-3) {
      if (isSideView(view)) addBoardAt(sel.id, addKind, { y: sel.position[1] + sel.height - mmY })
      else addBoardAt(sel.id, addKind, { x: mmX - sel.position[0] })
      return
    }
    addFreeBoard(addKind, drawingToFreeWorld(mmX, mmY), { keepTool: true })
  }

  /** 移动工具：在 2D 图纸平面内按住拖动板件 / 门板 / 五金（当前视图两个可见轴） */
  const startMove = (
    e: React.PointerEvent<SVGElement>, c: Cabinet, kind: Part2DKind, id: string, position: Vec3,
  ) => {
    // 移动工具直接拖；选择工具（组件作用域、非轮廓图）也可直接按住拖动组件移动，松手不移动时照常点击选中
    const canSelectDrag = tool === 'select' && selectScope === 'part' && view !== 'outline'
    if (tool !== 'move' && !canSelectDrag) return
    // 笔触放置进行中：点击（含点中已放好的组件本身）优先按笔触放到点击格子，不能开始拖动
    if (useStore.getState().penPlace) return
    e.stopPropagation()
    if (canSelectDrag) {
      const st = useStore.getState()
      st.selectCabinet(c.id)
      st.selectPart({ kind, id })
    }
    dragRef.current = {
      type: 'move', cabinetId: c.id, kind, id, view,
      bounds: { minX: bounds.minX, minY: bounds.minY },
      startMm: clientToMm(e.clientX, e.clientY, bounds), startClientX: e.clientX, startClientY: e.clientY,
      original: [position[0], position[1], position[2]], moved: false,
    }
  }

  /** 选择目标统一入口：开合工具切开关，整体模式选柜体，组件模式选部件 */
  const pickPart = (c: Cabinet, e: React.MouseEvent, kind: 'panel' | 'door' | 'hardware' | 'drawer', id: string) => {
    e.stopPropagation()
    if (tool === 'openclose') {
      // 双击时第二次 click 的 detail=2 不再切换：保证双击只切换一次（打开 / 关闭）
      if (e.detail >= 2) return
      if (kind === 'door') toggleDoor(c.id, id)
      else if (kind === 'drawer') toggleDrawer(c.id, id)
      return
    }
    selectCabinet(c.id)
    if (selectScope === 'whole') {
      selectPart(null)
      return
    }
    selectPart({ kind, id })
  }

  /** 选择 / 移动 / 旋转下双击门板 / 抽屉 / 五金：选中该部件并进入编辑界面（普通柜体为快速编辑；画柜 / 手绘 / 自由区不劫持到工坊，仅选中并提示） */
  const openPartEditor = (c: Cabinet, kind: 'door' | 'drawer' | 'hardware', id: string) => {
    selectCabinet(c.id)
    if (selectScope === 'part') selectPart({ kind, id })
    if (c.sketch || c.drawn || c.freeform) {
      const st = useStore.getState()
      st.showToast(c.freeform ? '自由拼装区：已在右侧属性面板选中该部件，可直接编辑' : '已选中该部件，可在右侧属性面板编辑；重新进入画柜 / 手绘编辑请双击柜体名称')
      setTimeout(() => useStore.getState().showToast(null), 2600)
      return
    }
    useStore.getState().openCabinetEditor(c.id)
  }

  /** 渲染缩放手柄（手写笔可拖）：四边中点 */
  // 手柄按图纸字号放大，保证在平板/手机上用手写笔也容易点中
  const handleSize = Math.max(HANDLE, fs * 0.95)
  const partHandles = (c: Cabinet, kind: Part2DKind, id: string, size: Vec3, position: Vec3, rect: { x: number; y: number; w: number; h: number }) => {
    if (tool !== 'select' || selectScope !== 'part' || view === 'outline') return null
    const av = axisView(view)
    const midX = rect.x + rect.w / 2
    const midY = rect.y + rect.h / 2
    // 手柄落在板件/柜体边界外侧，薄板（如 18mm 侧板）的左右手柄也不会互相遮挡
    const off = handleSize * 0.48
    const items = [
      { key: 'left', cx: rect.x - off, cy: midY, axis: av.hAxis, sign: -1 as const },
      { key: 'right', cx: rect.x + rect.w + off, cy: midY, axis: av.hAxis, sign: 1 as const },
      { key: 'top', cx: midX, cy: rect.y - off, axis: av.vAxis, sign: av.vTopSign },
      { key: 'bottom', cx: midX, cy: rect.y + rect.h + off, axis: av.vAxis, sign: (av.vTopSign === 1 ? -1 : 1) as 1 | -1 },
    ]
    return (
      <g className="resize-handles">
        {items.map((h) => (
          <rect key={h.key} className="resize-handle" data-resize-target={kind} data-resize-id={id}
            data-resize-axis={h.axis} data-resize-sign={h.sign}
            x={h.cx - handleSize / 2} y={h.cy - handleSize / 2} width={handleSize} height={handleSize} rx={handleSize * 0.22}
            onPointerDown={(e) => dragStartPart(e, c, kind, id, size, position, h.axis, h.sign)} />
        ))}
      </g>
    )
  }

  const cabinetHandles = (c: Cabinet, rect: { x: number; y: number; w: number; h: number }) => {
    // 整体作用域，或刚生成/选中柜体且没有选中具体部件（组件作用域）时也显示整柜手柄，方便直接拖动改宽/高/深
    if (tool !== 'select' || view === 'outline' || !(selectScope === 'whole' || !selection)) return null
    const av = axisView(view)
    const midX = rect.x + rect.w / 2
    const midY = rect.y + rect.h / 2
    const off = handleSize * 0.48
    const items = [
      { key: 'left', cx: rect.x - off, cy: midY, axis: av.hAxis, sign: -1 as const },
      { key: 'right', cx: rect.x + rect.w + off, cy: midY, axis: av.hAxis, sign: 1 as const },
      { key: 'top', cx: midX, cy: rect.y - off, axis: av.vAxis, sign: av.vTopSign },
      { key: 'bottom', cx: midX, cy: rect.y + rect.h + off, axis: av.vAxis, sign: (av.vTopSign === 1 ? -1 : 1) as 1 | -1 },
    ]
    return (
      <g className="resize-handles">
        <rect className="cabinet-selected-box" x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill="none" rx={6} />
        {items.map((h) => (
          <rect key={h.key} className="resize-handle cabinet" data-resize-target="cabinet" data-resize-id={c.id}
            data-resize-axis={h.axis} data-resize-sign={h.sign}
            x={h.cx - handleSize / 2} y={h.cy - handleSize / 2} width={handleSize} height={handleSize} rx={handleSize * 0.22}
            onPointerDown={(e) => dragStartCabinet(e, c, h.axis, h.sign)} />
        ))}
      </g>
    )
  }

  return (
    <div className="viewport-inner">
      <svg id="view2d-svg" ref={svgRef} className="view2d-svg" viewBox={`0 0 ${W + PAD * 2} ${H + PAD * 2}`} preserveAspectRatio="xMidYMid meet"
        onPointerUp={() => { dragVertex.current = null }}
        onPointerDownCapture={(e) => {
          if (tool === 'cut') startCut(e)
          else if (tool === 'add') startAddDrag(e)
        }}
        onClickCapture={(e) => {
          if (suppressClickRef.current) { suppressClickRef.current = false; return }
          const livePen = useStore.getState().penPlace
          if (livePen) {
            const tEl = e.target instanceof Element ? e.target : null
            // 点在缩放 / 移动手柄上：结束笔触放置，交给手柄调整大小
            if (tEl && tEl.closest('.resize-handles')) { cancelPenPlace(); return }
            if (tEl && tEl.closest('.annotation')) return
            e.stopPropagation(); e.preventDefault()
            if (view !== 'front' && view !== 'structure') {
              useStore.getState().showToast('笔触放置：请切到正视图或 3D 视图，再点击柜体上的格子')
              setTimeout(() => useStore.getState().showToast(null), 2600)
              return
            }
            const [mmX, mmY] = clientToMm(e.clientX, e.clientY, bounds)
            const freePlace = livePen.kind === 'board' || livePen.kind === 'hardware'
            let cab: Cabinet | undefined
            if (freePlace) {
              // 板件 / 五金笔触属于添加时所在柜体（自由拼装区或普通柜）：直接放回该柜体，避免自由区与普通柜坐标重叠时判错
              cab = project.cabinets.find((c) => c.id === livePen.cabinetId)
              if (!cab) {
                cab = [...project.cabinets].reverse().find((c) => {
                  if (Math.abs(c.rotationY) > 1e-3) return false
                  const cw = c.freeform ? FREEFORM_SIZE : c.width
                  const ch = c.freeform ? FREEFORM_SIZE : c.height
                  return mmX >= c.position[0] && mmX <= c.position[0] + cw && mmY >= c.position[1] && mmY <= c.position[1] + ch
                })
              }
            } else {
              // 门 / 抽屉 / 洞洞板：点在哪个柜体的格子上就放到哪个柜体（点已放好的组件本身也按点击处重新适配，不再取消笔触）
              cab = [...project.cabinets].reverse().find((c) => {
                if (Math.abs(c.rotationY) > 1e-3 || c.freeform) return false
                return mmX >= c.position[0] && mmX <= c.position[0] + c.width && mmY >= c.position[1] && mmY <= c.position[1] + c.height
              })
              if (!cab) {
                useStore.getState().showToast('笔触放置：请点击柜体内部的格子（Esc 结束）')
                setTimeout(() => useStore.getState().showToast(null), 2400)
                return
              }
            }
            if (cab) {
              const chh = cab.freeform ? FREEFORM_SIZE : cab.height
              placePenAt(cab.id, mmX - cab.position[0], cab.position[1] + chh - mmY)
            }
            return
          }
          if (tool === 'cut') { e.stopPropagation(); e.preventDefault(); return }
          if (tool === 'add') handleAddClick(e)
        }}>
        <rect width="100%" height="100%" fill="#f7f8fa" />
        {grid > 0 && (
          <defs>
            <pattern id="grid" width={grid} height={grid} patternUnits="userSpaceOnUse">
              <path d={`M ${grid} 0 L 0 0 0 ${grid}`} fill="none" stroke="#e1e5ea" strokeWidth="1" />
            </pattern>
          </defs>
        )}
        {grid > 0 && <rect width="100%" height="100%" fill="url(#grid)" />}

        {project.cabinets.map((c) => {
          const [ox, oy] = toSvg(isSideView(view) ? c.position[2] : c.position[0], view === 'top' ? c.position[2] : c.position[1])
          const isSelected = selectedCabinetId === c.id
          const av = axisView(view)
          const drawPart = (p: Panel, key: string, passive = false) => {
            const r = panelRectFor(p, view, c)
            const sxp = (view === 'front' ? c.position[0] : isSideView(view) ? c.position[2] : c.position[0])
            const syp = (view === 'top' || view === 'outline' ? c.position[2] : c.position[1])
            const [rx, ry] = toSvg(sxp + r.x, syp + r.y)
            const color = view === 'structure' ? (KIND_COLOR[p.kind] ?? '#ddd') : findMaterial(project.materials, p.materialId).color
            const isSel = selection?.id === p.id
            const isPartSel = isSel && selection?.kind === 'panel'
            const drawerId = p.kind === 'drawerFront' ? p.groupId : undefined
            // 异形板件（异形顶底板/层板/连接板/斜顶封板/弧形板）：按真实轮廓多边形绘制，而不是外接矩形
            const poly = (() => {
              if (!p.shapePoints || p.shapePoints.length < 3) return null
              const noRotY = Math.abs(p.rotation[1]) < 1e-4
              if (view === 'top' || view === 'outline') {
                if (!(p.extrudeAxis === 'y' || ['top', 'bottom', 'fixedShelf', 'adjustableShelf', 'cornerBrace'].includes(p.kind))) return null
                if (!noRotY || Math.abs(p.rotation[0]) > 1e-4) return null
                return p.shapePoints.map(([lx, lz]) => toSvg(c.position[0] + p.position[0] + lx, c.position[2] + p.position[2] + lz).join(',')).join(' ')
              }
              if (view === 'front' || view === 'structure') {
                if (p.extrudeAxis !== 'z' || !noRotY || Math.abs(p.rotation[0]) > 1e-4) return null
                return p.shapePoints.map(([lx, ly]) => toSvg(c.position[0] + p.position[0] + lx, c.position[1] + (c.height - (p.position[1] + ly))).join(',')).join(' ')
              }
              return null
            })()
            return (
              <g key={key} data-part-id={p.id} data-part-kind="panel"
                onPointerDown={(e) => startMove(e, c, 'panel', p.id, p.position)}
                onClick={(e) => {
                  e.stopPropagation()
                  if (tool === 'cut' || tool === 'add') return
                  if (tool === 'openclose') {
                    if (drawerId && e.detail < 2) toggleDrawer(c.id, drawerId)
                    return
                  }
                  selectCabinet(c.id)
                  if (selectScope === 'whole') { selectPart(null); return }
                  selectPart({ kind: 'panel', id: p.id })
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  if (tool === 'add' || tool === 'cut' || tool === 'openclose') return
                  // 选择 / 移动 / 旋转下双击：抽屉面板 → 选中抽屉并进入编辑界面；普通板件 → 进入笔触板件编辑
                  if (drawerId) {
                    selectCabinet(c.id)
                    if (selectScope === 'part') selectPart({ kind: 'drawer', id: drawerId })
                    useStore.getState().openCabinetEditor(c.id)
                    return
                  }
                  useStore.getState().openBoardCut(c.id, p.id)
                }}
                className="svg-part" pointerEvents={passive ? 'none' : undefined} data-side-interior={passive ? '1' : undefined}>
                {poly
                  ? <polygon points={poly} fill={color} stroke={isPartSel ? '#2f7de1' : (tool === 'openclose' && drawerId ? '#2f7de1' : '#8b939d')} strokeWidth={isPartSel ? 2 : (tool === 'openclose' && drawerId ? 1.4 : 0.7)} opacity={p.visible ? 1 : 0.25} />
                  : <rect x={rx} y={ry} width={r.w} height={r.h} fill={color} stroke={isPartSel ? '#2f7de1' : (tool === 'openclose' && drawerId ? '#2f7de1' : '#8b939d')} strokeWidth={isPartSel ? 2 : (tool === 'openclose' && drawerId ? 1.4 : 0.7)} opacity={p.visible ? 1 : 0.25} />}
                {/* 板件上的通透开孔（笔触圆孔 / 洞洞板阵列孔）在正视图与结构图按真实位置绘制 */}
                {p.holes?.length && Math.abs(p.rotation[0]) < 1e-4 && Math.abs(p.rotation[1]) < 1e-4 && (view === 'front' || view === 'structure') && (p.extrudeAxis ?? 'z') === 'z'
                  ? p.holes.map((hole, hi) => (
                    <polygon key={`hole-${hi}`} data-part-hole={hi}
                      points={hole.map(([lx, ly]) => toSvg(c.position[0] + p.position[0] + lx, c.position[1] + (c.height - (p.position[1] + ly))).join(',')).join(' ')}
                      fill="#ffffff" fillOpacity="0.86" stroke="#6f7b88" strokeWidth="0.35" pointerEvents="none" />
                  ))
                  : null}
                {view === 'structure' && !poly && r.w > fs * 7 && r.h > fs * 1.7 && <text x={rx + r.w / 2} y={ry + r.h / 2 + fs * 0.26} textAnchor="middle" fontSize={fs * 0.72} fill="#3a3a3a">{p.name}</text>}
                {isPartSel && !poly && kindSelectable(p) && (overlayHandles.push(<g key={`ph-${p.id}`}>{partHandles(c, 'panel', p.id, p.size, p.position, { x: rx, y: ry, w: r.w, h: r.h })}</g>), null)}
              </g>
            )
          }
          const doorRects = c.doors.map((d, i) => {
            const r = doorRect(d, view, c)
            const sxp = (isSideView(view) ? c.position[2] : c.position[0])
            const syp = (view === 'top' ? c.position[2] : c.position[1])
            const [rx, ry] = toSvg(sxp + r.x, syp + r.y)
            const dm = findMaterial(project.materials, d.materialId)
            const isGlassDoor = !!d.glass || dm.opacity < 1
            // 实心门板不透明显示，保证 2D 颜色与所选颜色一致；玻璃门半透明透出内部结构
            const doorOpacity = isGlassDoor ? Math.max(0.28, Math.min(0.55, dm.opacity)) : 1
            const isSel = selection?.kind === 'door' && selection.id === d.id
            // 异形/弧形门板：俯视图/轮廓图按真实门板轮廓绘制
            const doorPoly = d.shapePoints && d.shapePoints.length >= 3 && (view === 'top' || view === 'outline') && d.extrudeAxis === 'y' && Math.abs(d.rotation[1]) < 1e-4
              ? d.shapePoints.map(([lx, lz]) => toSvg(c.position[0] + d.position[0] + lx, c.position[2] + d.position[2] + lz).join(',')).join(' ')
              : null
            // 正视/结构视图：斜顶异形门板（extrudeAxis=z）按真实轮廓绘制
            const faceView = view === 'front' || view === 'structure'
            const facePoly = faceView && d.shapePoints && d.shapePoints.length >= 3 && (d.extrudeAxis ?? 'z') === 'z' && Math.abs(d.rotation[1]) < 1e-4
              ? d.shapePoints.map(([lx, ly]) => toSvg(c.position[0] + d.position[0] + lx, c.position[1] + (c.height - (d.position[1] + ly))).join(',')).join(' ')
              : null
            // 门板开口 / 镂空（正视图与结构图显示孔洞）
            const openingEls = faceView && Math.abs(d.rotation[1]) < 1e-4 && (d.openings?.length ?? 0) > 0
              ? (d.openings ?? []).map((o) => {
                const os = openingSummary(o, d)
                if (!os.polygon) return null
                const pts = os.polygon.map(([lx, ly]) => toSvg(c.position[0] + d.position[0] + lx, c.position[1] + (c.height - (d.position[1] + ly))).join(',')).join(' ')
                const fill = o.fill === 'glass' ? '#a9d6f0' : o.fill === 'same' ? dm.color : '#ffffff'
                return <polygon key={o.id} data-door-opening={o.id} data-opening-kind={o.kind} points={pts} fill={fill} stroke="#b45309" strokeWidth="1.1" strokeDasharray={o.fill === 'hole' || !o.fill ? '4 2' : undefined} opacity={doorOpacity} />
              })
              : null
            const hasPoly = !!(facePoly || doorPoly)
            // 开合工具下双击 / 单击玻璃门：如果点击处后面有抽屉，优先打开 / 关闭该抽屉；点框格或空白处才开关玻璃门
            const glassPassThrough = (e: React.MouseEvent): boolean => {
              if (!(tool === 'openclose' && isGlassDoor && faceView && e.detail < 2)) return false
              const [mx, my] = clientToMm(e.clientX, e.clientY, bounds)
              const lx = mx - c.position[0]
              const ly = c.position[1] + c.height - my
              const under = [...c.drawers].reverse().find((dr) => dr.visible && Math.abs(lx - dr.position[0]) <= dr.size[0] / 2 && Math.abs(ly - dr.position[1]) <= dr.size[1] / 2)
              if (!under) return false
              e.stopPropagation()
              toggleDrawer(c.id, under.id)
              return true
            }
            return <g key={d.id} data-door-id={d.id} data-open={d.isOpen ? '1' : '0'} data-door-shape={hasPoly ? 'polygon' : 'rect'} data-door-openings={d.openings?.length ?? 0} data-glass={isGlassDoor ? '1' : '0'} onPointerDown={(e) => startMove(e, c, 'door', d.id, d.position)} onClick={(e) => { if (glassPassThrough(e)) return; pickPart(c, e, 'door', d.id) }}
              onDoubleClick={(e) => {
                e.stopPropagation()
                if (tool === 'add' || tool === 'cut' || tool === 'openclose') return
                // 选择 / 移动 / 旋转下双击门板 → 进入编辑界面（开合请单击，或切到「开合」工具双击 / 单击）
                openPartEditor(c, 'door', d.id)
              }}>
              {facePoly
                ? <polygon points={facePoly} fill={dm.color} stroke={isSel ? '#2f7de1' : (tool === 'openclose' ? '#2f7de1' : (dm.opacity < 1 ? '#2f7de1' : '#6f7b88'))} strokeWidth={isSel ? 2 : (tool === 'openclose' ? 1.4 : 1)} opacity={doorOpacity} />
                : doorPoly
                  ? <polygon points={doorPoly} fill={dm.color} stroke={isSel ? '#2f7de1' : (tool === 'openclose' ? '#2f7de1' : (dm.opacity < 1 ? '#2f7de1' : '#6f7b88'))} strokeWidth={isSel ? 2 : (tool === 'openclose' ? 1.4 : 1)} opacity={doorOpacity} />
                  : <rect x={rx} y={ry} width={r.w} height={r.h} fill={dm.color} stroke={isSel ? '#2f7de1' : (tool === 'openclose' ? '#2f7de1' : (dm.opacity < 1 ? '#2f7de1' : '#6f7b88'))} strokeWidth={isSel ? 2 : (tool === 'openclose' ? 1.4 : 1)} opacity={doorOpacity} />}
              {openingEls}
              {isGlassDoor && !hasPoly && faceView && (() => {
                // 玻璃门可见框格：外框 + 十字中梃 + 上下横档，透明玻璃也能一眼看出是一扇门
                const fw = Math.max(2.4, Math.min(r.w, r.h) * 0.075)
                const mw = Math.max(1.6, fw * 0.5)
                const fc = '#8a6f4d'
                return (
                  <g className="glass-door-frame" data-glass-frame="1" pointerEvents="none">
                    <rect x={rx} y={ry} width={r.w} height={r.h} fill="none" stroke={fc} strokeWidth={fw} rx={1} />
                    {r.w > fs * 3 && <line x1={rx + r.w / 2} y1={ry + fw / 2} x2={rx + r.w / 2} y2={ry + r.h - fw / 2} stroke={fc} strokeWidth={mw} />}
                    {r.h > fs * 3 && <line x1={rx + fw / 2} y1={ry + r.h / 2} x2={rx + r.w - fw / 2} y2={ry + r.h / 2} stroke={fc} strokeWidth={mw} />}
                    {r.w > fs * 4.5 && r.h > fs * 4.5 && (
                      <>
                        <line x1={rx + fw} y1={ry + r.h / 4} x2={rx + r.w - fw} y2={ry + r.h / 4} stroke={fc} strokeWidth={mw * 0.75} opacity={0.85} />
                        <line x1={rx + fw} y1={ry + (r.h * 3) / 4} x2={rx + r.w - fw} y2={ry + (r.h * 3) / 4} stroke={fc} strokeWidth={mw * 0.75} opacity={0.85} />
                      </>
                    )}
                    <rect x={rx + fw * 0.6} y={ry + fw * 0.6} width={Math.max(1, r.w - fw * 1.2)} height={Math.max(1, r.h - fw * 1.2)} fill="none" stroke="#f2e8d5" strokeWidth={Math.max(0.8, fw * 0.22)} opacity={0.65} />
                  </g>
                )
              })()}
              {!hasPoly && !isGlassDoor && <line x1={rx} y1={ry + r.h / 2} x2={rx + r.w} y2={ry + r.h / 2} stroke="#7c8794" strokeWidth="0.6" />}
              <text x={rx + r.w / 2} y={ry + fs * 1.05} textAnchor="middle" fontSize={fs * 0.78} fill="#33506e">{isGlassDoor ? '玻璃门' : '门'}{i + 1}{d.isOpen ? ' · 已打开' : ''}</text>
              {isSel && (overlayHandles.push(<g key={`dh-${d.id}`}>{partHandles(c, 'door', d.id, d.size, d.position, { x: rx, y: ry, w: r.w, h: r.h })}</g>), null)}
            </g>
          })
          const hwRects = c.hardware.map((h) => {
            const sxp = isSideView(view) ? c.position[2] : c.position[0]
            const syp = view === 'top' ? c.position[2] : c.position[1]
            const rw = isSideView(view) ? h.size[2] : h.size[0]
            const rh = view === 'top' ? h.size[2] : h.size[1]
            const x = isSideView(view) ? h.position[2] - rw / 2 : h.position[0] - rw / 2
            const y = view === 'top' ? h.position[2] - rh / 2 : c.height - (h.position[1] + h.size[1] / 2)
            const [rx, ry] = toSvg(sxp + x, syp + y)
            const isSel = selection?.kind === 'hardware' && selection.id === h.id
            return (
              <g key={h.id} data-part-id={h.id} data-part-kind="hardware" pointerEvents={tool === 'openclose' ? 'none' : undefined} onPointerDown={(e) => startMove(e, c, 'hardware', h.id, h.position)} onClick={(e) => { if (tool === 'openclose') return; pickPart(c, e, 'hardware', h.id) }}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  if (tool === 'add' || tool === 'cut' || tool === 'openclose') return
                  openPartEditor(c, 'hardware', h.id)
                }} className="svg-part">
                <rect x={rx} y={ry} width={Math.max(6, rw)} height={Math.max(6, rh)} fill="none" pointerEvents="all"
                  stroke={isSel ? '#d9534f' : '#5b6b7b'} strokeWidth={isSel ? 2.2 : 1} strokeDasharray="5 3" opacity={h.visible ? 0.9 : 0.3} />
                {view === 'structure' && rw > fs * 7 && <text x={rx + fs * 0.28} y={ry + fs * 0.9} fontSize={fs * 0.66} fill="#3f5b74">{h.name}</text>}
                {isSel && tool === 'select' && selectScope === 'part' && (overlayHandles.push(<g key={`hh-${h.id}`}>{partHandles(c, 'hardware', h.id, h.size, h.position, { x: rx, y: ry, w: Math.max(6, rw), h: Math.max(6, rh) })}</g>), null)}
              </g>
            )
          })
          // 文字说明：按当前视图投影到图纸坐标，显示标签、关联引线与锚点
          const projectAnnotation = (p: Vec3): readonly [number, number] => {
            if (view === 'front' || view === 'structure') return toSvg(c.position[0] + p[0], c.position[1] + (c.height - p[1]))
            if (isSideView(view)) return toSvg(c.position[2] + p[2], c.position[1] + (c.height - p[1]))
            return toSvg(c.position[0] + p[0], c.position[2] + p[2])
          }
          const drawAnnotation = (a: Annotation) => {
            if (!a.visible || annotationsHidden) return null
            const { position, anchor } = resolveAnnotation(c, a)
            const [lx, ly] = projectAnnotation(position)
            const lines = wrapAnnotationText(annotationText(a), 12, 4)
            const f = fs * 1.02
            const lineH = f * 1.25
            const textW = Math.max(...lines.map((l) => Array.from(l).reduce((w, ch) => w + charWidthEm(ch) * f, 0)))
            const boxW = textW + f * 0.9
            const boxH = lines.length * lineH + f * 0.5
            const bx = lx - boxW / 2
            const by = ly - boxH / 2
            const isSel = selection?.kind === 'annotation' && selection.id === a.id
            const anchorPt = anchor ? projectAnnotation(anchor) : null
            const showLeader = anchorPt && Math.hypot(anchorPt[0] - lx, anchorPt[1] - ly) > f * 0.9
            return (
              <g key={a.id} className="annotation" data-annotation-id={a.id} pointerEvents={tool === 'openclose' ? 'none' : undefined} style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation()
                  if (tool === 'cut' || tool === 'add') return
                  if (selectScope === 'whole') { selectCabinet(c.id); selectPart(null); return }
                  selectCabinet(c.id); selectPart({ kind: 'annotation', id: a.id })
                }}>
                {showLeader && anchorPt && (
                  <>
                    <line x1={anchorPt[0]} y1={anchorPt[1]} x2={lx} y2={ly} stroke="#d98a1f" strokeWidth={Math.max(1.5, f * 0.06)} />
                    <circle cx={anchorPt[0]} cy={anchorPt[1]} r={f * 0.16} fill="#d98a1f" />
                  </>
                )}
                <rect x={bx} y={by} width={boxW} height={boxH} rx={f * 0.32} fill="#fff4d6"
                  stroke={isSel ? '#2f7de1' : '#d98a1f'} strokeWidth={isSel ? f * 0.12 : f * 0.07} />
                {lines.map((l, i) => (
                  <text key={i} x={lx} y={ly + (i - (lines.length - 1) / 2) * lineH} textAnchor="middle" dominantBaseline="central"
                    fontSize={f} fontWeight={600} fill="#2b2413"
                    fontFamily={'"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'}>{l}</text>
                ))}
              </g>
            )
          }
          const cabinetRectSvg = () => {
            if (view === 'top') {
              const [rx, ry] = toSvg(c.position[0], c.position[2])
              return { x: rx, y: ry, w: c.width, h: c.depth }
            }
            if (isSideView(view)) {
              const [rx, ry] = toSvg(c.position[2], c.position[1])
              return { x: rx, y: ry, w: c.depth, h: c.height }
            }
            const [rx, ry] = toSvg(c.position[0], c.position[1])
            return { x: rx, y: ry, w: c.width, h: c.height }
          }
          const sideP = sideKindOf(view)
          const hideForCut = tool === 'cut' // 切割时临时隐藏门板 / 抽屉 / 五金，露出柜内板件方便划线
          const basePanels = c.panels.filter((p) => !(p.kind === 'drawerFront' || p.kind === 'drawerSide' || p.kind === 'drawerBottom'))
          // 左侧视图 / 右侧视图：显示目标侧板（左侧板 / 右侧板）+ 柜内所有分割板（层板、竖隔板、背板、顶底板等）的侧面位置；
          // 目标侧板先画作背景（切成多块后每块都可单独点选），内部分割板压在上面便于看清位置和点选；另一侧侧板不画避免重叠
          const sideTarget = basePanels.filter((p) => p.kind === sideP)
          const opposite = sideP === 'leftSide' ? 'rightSide' : 'leftSide'
          const sideInterior = basePanels.filter((p) => p.kind !== sideP && p.kind !== opposite)
          const sideScoped = isSideView(view) && !c.freeform
            ? [...sideTarget, ...sideInterior]
            : basePanels
          const shownPanels = sideScoped.filter((p) => view !== 'top' || p.extrudeAxis === 'y' || p.kind === 'bottom' || p.kind === 'top')
          const drawerEls = !isSideView(view) && !hideForCut ? c.drawers.map((d) => {
            const opened = d.extension > 0
            const shiftOut = view === 'top' && opened ? d.extension : 0
            const r = view === 'top'
              ? { x: d.position[0] - d.size[0] / 2, y: d.position[2] - d.size[2] / 2 + shiftOut, w: d.size[0], h: d.size[2] }
              : { x: d.position[0] - d.size[0] / 2, y: c.height - (d.position[1] + d.size[1] / 2), w: d.size[0], h: d.size[1] }
            const sxpD = c.position[0]
            const sypD = view === 'top' ? c.position[2] : c.position[1]
            const [dRx, dRy] = toSvg(sxpD + r.x, sypD + r.y)
            const frontPanel = c.panels.find((p) => p.groupId === d.id && p.kind === 'drawerFront')
            const dMat = findMaterial(project.materials, frontPanel?.materialId ?? d.materialId)
            const isDrawerSel = selection?.kind === 'drawer' && selection.id === d.id
            return (
              <g key={`drawer-${d.id}`} data-drawer-id={d.id} data-part-id={frontPanel?.id ?? d.id} data-part-kind="drawer" data-open={opened ? '1' : '0'} className="svg-part"
                onPointerDown={(e) => startMove(e, c, 'drawer', d.id, d.position)}
                onClick={(e) => pickPart(c, e, 'drawer', d.id)}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  // 切割工具下抽屉已隐藏，这里只需排除加板 / 开合
                  if (tool === 'add' || tool === 'openclose') return
                  // 选择 / 移动 / 旋转下双击抽屉 → 选中抽屉并进入编辑界面（开合请单击，或切到「开合」工具双击 / 单击）
                  openPartEditor(c, 'drawer', d.id)
                }}>
                <rect x={dRx} y={dRy} width={Math.max(4, r.w)} height={Math.max(4, r.h)} fill={dMat.color}
                  stroke={isDrawerSel || opened || tool === 'openclose' ? '#2f7de1' : '#6f7b88'} strokeDasharray={opened ? '6 4' : undefined}
                  strokeWidth={isDrawerSel ? 2.2 : opened ? 1.8 : (tool === 'openclose' ? 1.4 : 1)} opacity={d.visible ? 1 : 0.25} />
                {opened && <rect x={dRx} y={dRy} width={Math.max(4, r.w)} height={Math.max(4, r.h)} fill="#2f7de1" fillOpacity={0.08} pointerEvents="none" />}
                {view !== 'top' && r.h > fs * 1.2 && !opened && <line x1={dRx + r.w * 0.22} y1={dRy + r.h * 0.5} x2={dRx + r.w * 0.78} y2={dRy + r.h * 0.5} stroke="#5b6b7b" strokeWidth={Math.max(0.8, fs * 0.05)} pointerEvents="none" />}
                {opened && view !== 'top' && r.w > fs * 3.2 && (
                  <text x={dRx + Math.max(4, r.w) - fs * 0.35} y={dRy + fs * 0.95} textAnchor="end" fontSize={fs * 0.62} fontWeight={700} fill="#1d4ed8" pointerEvents="none">已拉出 {Math.round(d.extension)}mm</text>
                )}
                {(view === 'structure' || opened) && r.w > fs * 5 && r.h > fs * 1.6 && (
                  <text x={dRx + r.w / 2} y={view === 'structure' ? dRy + r.h / 2 + fs * 0.26 : dRy + r.h - fs * 0.45} textAnchor="middle" fontSize={fs * 0.66} fill={opened ? '#1d4ed8' : '#3a3a3a'} fontWeight={opened ? 700 : 400} pointerEvents="none">{d.name}{opened ? ' · 已打开' : ''}</text>
                )}
                {isDrawerSel && (overlayHandles.push(<g key={`drh-${d.id}`}>{partHandles(c, 'drawer', d.id, d.size, d.position, { x: dRx, y: dRy, w: r.w, h: r.h })}</g>), null)}
              </g>
            )
          }) : []
          const selectedPanel = undefined
          const selectedDoor = undefined
          void selectedPanel; void selectedDoor; void av
          // 开合工具下把抽屉提到门板之上：双击门板覆盖处的抽屉也能直接拉出 / 收回（抽屉不会被门板挡住点不到）
          const drawersAboveDoors = tool === 'openclose' && (view === 'front' || view === 'structure') && showDoors && !hideForCut
          return (
            <g key={c.id} onClick={() => selectCabinet(c.id)}>
              {shownPanels.map((p, i) => drawPart(p, p.id + i, isSideView(view) && !c.freeform && p.kind !== sideP))}
              {drawersAboveDoors ? null : drawerEls}
              {view === 'outline' && !c.freeform && (
                <g>
                  <polygon points={flattenContour(c.outline, c.contour?.segs, 16).map(([x, z]) => toSvg(c.position[0] + x, c.position[2] + z).join(',')).join(' ')}
                    fill="#dce9f7" fillOpacity="0.5" stroke="#2f7de1" strokeWidth="1.5" />
                  {c.contour?.segs?.some((sg) => sg.type === 'arc' || sg.type === 'curve') && (
                    <text x={ox + c.width / 2} y={oy - fs * 2.6} textAnchor="middle" fontSize={fs * 0.8} fill="#2f7de1">
                      含 {c.contour.segs.filter((sg) => sg.type === 'arc' || sg.type === 'curve').length} 条曲线边（圆弧/曲线按参数展平显示）
                    </text>
                  )}
                  {c.outline.map(([x, z], i) => {
                    const [vx, vy] = toSvg(c.position[0] + x, c.position[2] + z)
                    return <circle key={i} cx={vx} cy={vy} r={6} fill="#2f7de1" stroke="#fff" strokeWidth="2" className="outline-vertex"
                      onPointerDown={(e) => { e.stopPropagation(); onVertexMove(c, i, e) }}
                      onPointerMove={(e) => { if (dragVertex.current === i) onVertexMove(c, i, e) }} />
                  })}
                </g>
              )}
              {!isSideView(view) && view !== 'top' && view !== 'outline' && showDoors && !hideForCut && doorRects}
              {drawersAboveDoors ? drawerEls : null}
              {view !== 'outline' && !isSideView(view) && !hideForCut && hwRects}
              {(selectScope === 'whole' || !selection) && isSelected && view !== 'outline' && !c.freeform && (overlayHandles.push(<g key={`ch-${c.id}`}>{cabinetHandles(c, cabinetRectSvg())}</g>), null)}
              {isSelected && !c.freeform && settings?.dimensionsVisible !== false && view === 'front' && (
                <g>
                  <Dim fs={fs} x1={ox} y1={oy + c.height + fs * 0.6} x2={ox + c.width} y2={oy + c.height + fs * 0.6} label={`${c.width} mm`} />
                  <Dim fs={fs} x1={ox - fs * 0.6} y1={oy} x2={ox - fs * 0.6} y2={oy + c.height} label={`${c.height} mm`} vertical />
                </g>
              )}
              {isSelected && !c.freeform && view === 'top' && (
                <g>
                  <Dim fs={fs} x1={ox} y1={toSvg(c.position[0], c.position[2] + c.depth)[1] + fs * 0.7} x2={ox + c.width} y2={toSvg(c.position[0], c.position[2] + c.depth)[1] + fs * 0.7} label={`${c.width} mm`} />
                </g>
              )}
              {(c.annotations ?? []).map(drawAnnotation)}
              {!c.freeform && (
                <text x={ox + fs * 0.1} y={oy - fs * 0.4} fontSize={fs * 1.05} fontWeight={600} fill="#2c3e50"
                  data-cabinet-label={c.id} style={{ cursor: 'pointer' }}
                  onDoubleClick={(e) => { e.stopPropagation(); useStore.getState().openCabinetEditor(c.id) }}>
                  {c.name}
                  <title>双击打开柜体编辑器（画柜 / 手绘工坊 / 异形轮廓 / 尺寸与形状快速编辑）</title>
                </text>
              )}
            </g>
          )
        })}
        {overlayHandles}
        {dividePreview && (() => {
          const [x1, y1] = toSvg(dividePreview.x1, dividePreview.y1)
          const [x2, y2] = toSvg(dividePreview.x2, dividePreview.y2)
          const mx = (x1 + x2) / 2
          const my = (y1 + y2) / 2
          return (
            <g className="divide-preview" pointerEvents="none">
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#1d4ed8" strokeWidth={4} strokeDasharray="14 8" />
              <circle cx={x1} cy={y1} r={8} fill="#1d4ed8" />
              <circle cx={x2} cy={y2} r={8} fill="#1d4ed8" />
              <text x={mx} y={dividePreview.dir === 'h' ? my - fs * 0.75 : my} textAnchor="middle" fontSize={fs * 0.9} fontWeight={700} fill="#1d4ed8"
                paintOrder="stroke" stroke="#ffffff" strokeWidth={fs * 0.3} strokeLinejoin="round">
                {dividePreview.dir === 'h' ? '松开：画线生成层板，把柜子分成上下分块' : '松开：画线生成竖隔板，把柜子分成左右分块'}
              </text>
            </g>
          )
        })()}
        {addPreview && (() => {
          const [x1, y1] = toSvg(addPreview.x1, addPreview.y1)
          const [x2, y2] = toSvg(addPreview.x2, addPreview.y2)
          const rx = Math.min(x1, x2), ry = Math.min(y1, y2)
          const rw = Math.max(4, Math.abs(x2 - x1)), rh = Math.max(4, Math.abs(y2 - y1))
          const wMm = Math.round(Math.abs(addPreview.x2 - addPreview.x1))
          const hMm = Math.round(Math.abs(addPreview.y2 - addPreview.y1))
          const label = addKind === 'shelf'
            ? `笔触层板：长 ${wMm} mm（深 400 mm）`
            : addKind === 'divider'
              ? `笔触隔板：高 ${hMm} mm（深 400 mm）`
              : `${addKind === 'wall' ? '模拟墙' : '背景板'}：${wMm} × ${hMm} mm`
          return (
            <g className="add-preview" pointerEvents="none">
              <rect x={rx} y={ry} width={rw} height={rh} fill="rgba(29,78,216,.12)" stroke="#1d4ed8" strokeWidth={3} strokeDasharray="12 7" />
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#1d4ed8" strokeWidth={2.5} />
              <text x={(x1 + x2) / 2} y={Math.min(y1, y2) - fs * 0.6} textAnchor="middle" fontSize={fs * 0.85} fontWeight={700} fill="#1d4ed8"
                paintOrder="stroke" stroke="#ffffff" strokeWidth={fs * 0.3} strokeLinejoin="round">{label}</text>
            </g>
          )
        })()}
        {cutPreview && (() => {
          const [x1, y1] = toSvg(cutPreview.x1, cutPreview.y1)
          const [x2, y2] = toSvg(cutPreview.x2, cutPreview.y2)
          // 划线长度按图纸真实 mm（相对柜体实际尺寸），不是屏幕像素长度
          const cutLen = Math.round(Math.hypot(cutPreview.x2 - cutPreview.x1, cutPreview.y2 - cutPreview.y1))
          const mx = (x1 + x2) / 2
          const my = (y1 + y2) / 2
          const py = cutPreview.y1 === cutPreview.y2 ? my - fs * 0.75 : my
          const px = cutPreview.x1 === cutPreview.x2 ? mx + fs * 4.6 : mx
          return (
            <g className="cut-preview" pointerEvents="none">
              <line x1={x1} y1={y1} x2={x2} y2={y2} className="cut-preview-line" />
              <circle cx={x1} cy={y1} r={8} className="cut-preview-dot" />
              <circle cx={x2} cy={y2} r={8} className="cut-preview-dot" />
              {cutPreview.count !== undefined && (
                <text x={px} y={py} textAnchor="middle" fontSize={fs * 0.92} fontWeight={700} data-cut-live-len={cutLen}
                  paintOrder="stroke" stroke="#ffffff" strokeWidth={fs * 0.3} strokeLinejoin="round"
                  fill={cutPreview.count > 0 ? '#1d4ed8' : '#b45309'}>
                  {cutPreview.count > 0 ? `长 ${cutLen} mm · 将一分为二 ${cutPreview.count} 块` : `长 ${cutLen} mm · 未穿过可切板件`}
                </text>
              )}
            </g>
          )
        })()}
      </svg>
      <div className="viewport-badge light">2D {view === 'front' ? '正视图' : view === 'side' ? '左侧视图' : view === 'side-right' ? '右侧视图' : view === 'top' ? '俯视图' : view === 'structure' ? '内部结构图' : '柜体轮廓图'}</div>
      <div className="viewport-help light">
        {tool === 'cut'
          ? (isSideView(view)
            ? `切割：按住划直线（自动吸附水平 / 竖直），松开把${view === 'side-right' ? '右侧板' : '左侧板'}整块一分为二（门板/抽屉已临时隐藏）；切出的两块独立可分别点选`
            : `切割：按住划直线（自动吸附${view === 'top' ? '水平 / 垂直' : '水平 / 竖直'}），松开把该位置上的板件整块一分为二、切后各自独立可分别选中（门板/抽屉已临时隐藏，露出的层板/隔板/侧板/背板都能切）`)
          : tool === 'add'
            ? (view === 'outline'
              ? '加板：请切到正视图 / 左侧视图 / 右侧视图 / 俯视图再点按或拖动放置'
              : (view === 'front' || view === 'structure') && project.cabinets.some((c) => c.id === selectedCabinetId && !c.freeform) && (addKind === 'shelf' || addKind === 'divider')
                ? '加板：在正视图按住划横线生成层板、划竖线生成竖隔板，把柜子分隔成独立分块；按住拖多长就长多少；点按则放一块'
                : addKind === 'board' || addKind === 'wall'
                  ? `加板：按住拖动画出${addKind === 'wall' ? '模拟墙' : '背景板'}——笔触画多长、多高，板件就多大；单点用默认尺寸`
                  : '加板：按住拖动画出自由层板 / 隔板，笔触画多长板件就多长；单点在柜体内部加板，空白处放进「自由拼装区」')
            : tool === 'openclose'
              ? '开合：点门板 / 抽屉切换打开与关闭（双击也只切换一次）；选择工具下双击门板 / 抽屉进入编辑界面'
              : tool === 'move'
                ? '移动：按住板件 / 门板 / 抽屉 / 五金拖动，在图纸平面内自由移动（自动吸附网格；3D 视图可拖彩色圆点沿轴移动）'
                : `点击选择${selectScope === 'whole' ? '整体柜体' : '板件/门板/抽屉/五金'}${selectScope === 'part' ? '，选中板件 / 门板 / 抽屉后可拖动蓝色手柄调尺寸' : '，拖动蓝色手柄可调整整柜尺寸'}${tool === 'select' || tool === 'rotate' ? '；双击板件进入笔触编辑，双击门板 / 抽屉进入编辑界面' : ''}${view === 'outline' ? ' · 拖动节点修改轮廓' : ''}`}
      </div>
      {penPlace && (
        <div className="pen-place-hint" data-pen-place-hint>
          {penPlace.pending
            ? `待放置：${penKindLabel(penPlace.kind)}（尚未加入柜体）——点击柜内的空格/格子才按格子大小自动适配放置；Esc 取消${view === 'front' || view === 'structure' ? '' : '（请切到正视图或 3D 视图点击）'}`
            : `笔触放置：${penKindLabel(penPlace.kind)}——点哪个格子就按那个格子放置${penPlace.kind === 'board' || penPlace.kind === 'hardware' ? '（板件 / 五金按格子适配大小与位置）' : '（按该格大小自动适配）'}；可连续点按换格子，拖蓝色手柄可调整大小，Esc 结束${view === 'front' || view === 'structure' ? '' : '（请切到正视图或 3D 视图点击）'}`}
        </div>
      )}
    </div>
  )
}

function kindSelectable(p: Panel): boolean {
  return !p.locked && !p.kind.startsWith('drawer') && p.kind !== 'door'
}
