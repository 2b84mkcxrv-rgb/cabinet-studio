import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  PenLine, Eraser, Hand, MousePointer2, Undo2, Redo2, Sparkles, Trash2, Maximize, Tags, Check, X, Plus, Minus, PenTool, Ruler,
} from 'lucide-react'
import type { SketchCellOpts, SketchLayout, SketchLine, SketchModule, Vec3 } from '../types'
import {
  SKETCH_MODULE_LABELS, SKETCH_MODULE_OPTIONS, buildSketchCabinet, cloneSketchLayout, createSketchLayout, exampleSketchLayout,
  findCellAt, lineAt, mergeLineInto, pruneCellOpts, pruneLines, pruneOverrides, removeLine, sketchCellLabel, sketchView, tryContinueLine, tryStroke,
  SKETCH_MIN_CELL,
} from '../engine/sketch'
import type { StrokeResult } from '../engine/sketch'
import { uid } from '../data/factory'
import { useStore } from '../store/useStore'
import {
  SKETCH_MARGIN, RenderDefs, RenderLayer, SketchDefs, SketchLayer, boxOf, sx, sy,
} from './SketchViews'

type Stage = 'sketch' | 'render'
type Tool = 'pen' | 'select' | 'erase' | 'pan'
interface View { x: number; y: number; w: number; h: number }

interface DrawDrag { mode: 'draw'; id: number; sx: number; sy: number; x0: number; y0: number; x1: number; y1: number; moved: boolean }
interface PanDrag { mode: 'pan'; id: number; sx: number; sy: number; startUser: [number, number]; startView: View; moved: boolean }
interface LineDrag { mode: 'line'; id: number; sx: number; sy: number; lineId: string; startUser: [number, number]; startDoc: SketchLayout; moved: boolean }
type Drag = DrawDrag | PanDrag | LineDrag

const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const fitViewOf = (w: number, h: number): View => ({ x: 0, y: 0, w: w + SKETCH_MARGIN * 2, h: h + SKETCH_MARGIN * 2 })

const SIZE_PRESETS: Array<{ w: number; h: number; d: number; label: string }> = [
  { w: 1800, h: 2400, d: 600, label: '1800×2400' },
  { w: 2400, h: 2400, d: 600, label: '2400×2400' },
  { w: 1200, h: 2400, d: 600, label: '1200×2400' },
  { w: 2700, h: 2400, d: 600, label: '2700×2400' },
]

export function SketchStudio({ onClose }: { onClose: () => void }) {
  const closeSketch = useStore((s) => s.closeSketch)
  const commitSketch = useStore((s) => s.commitSketch)

  const [initial] = useState<SketchLayout>(() => {
    const s = useStore.getState()
    const ex = s.project?.cabinets.find((c) => c.id === s.sketchCabinetId && c.sketch)
    return ex?.sketch ? cloneSketchLayout(ex.sketch) : createSketchLayout()
  })
  const editingExisting = useMemo(() => {
    const s = useStore.getState()
    return !!s.project?.cabinets.some((c) => c.id === s.sketchCabinetId && c.sketch)
  }, [])

  const [doc, setDoc] = useState<SketchLayout>(() => ({ ...initial, overrides: { ...(initial.overrides ?? {}) }, cellOpts: { ...(initial.cellOpts ?? {}) } }))
  const [past, setPast] = useState<SketchLayout[]>([])
  const [future, setFuture] = useState<SketchLayout[]>([])
  const [stage, setStage] = useState<Stage>('sketch')
  const [tool, setTool] = useState<Tool>('pen')
  const [snapStep, setSnapStep] = useState(10)
  const [spanMode, setSpanMode] = useState<'full' | 'stroke'>('full')
  const [showHints, setShowHints] = useState(true)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [preview, setPreview] = useState<StrokeResult | null>(null)
  const [msg, setMsg] = useState('')
  const [sizeOpen, setSizeOpen] = useState(false)
  const [sizeDraft, setSizeDraft] = useState({ w: initial.width, h: initial.height, d: initial.depth })

  const W = doc.width
  const H = doc.height
  const D = doc.depth
  const [view, setView] = useState<View>(() => fitViewOf(W, H))

  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const msgTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const cells = useMemo(() => sketchView(doc), [doc])
  const selectedCell = selectedKey ? cells.find((c) => c.key === selectedKey) ?? null : null
  const [customText, setCustomText] = useState('')
  useEffect(() => {
    const ov = selectedKey ? doc.overrides?.[selectedKey] : undefined
    const builtin = !!ov && Object.prototype.hasOwnProperty.call(SKETCH_MODULE_LABELS, ov)
    setCustomText(ov && ov !== 'auto' && !builtin ? ov : '')
  }, [selectedKey, doc.overrides])

  const flash = useCallback((text: string) => {
    setMsg(text)
    clearTimeout(msgTimer.current)
    msgTimer.current = setTimeout(() => setMsg(''), 3400)
  }, [])
  useEffect(() => () => clearTimeout(msgTimer.current), [])

  const push = useCallback((next: SketchLayout) => {
    setPast((p) => [...p.slice(-39), cloneSketchLayout(doc)])
    setFuture([])
    setDoc({ ...next, overrides: { ...(next.overrides ?? {}) }, cellOpts: { ...(next.cellOpts ?? {}) } })
    setPreview(null)
  }, [doc])

  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p
      const prev = p[p.length - 1]
      setFuture((f) => [cloneSketchLayout(doc), ...f].slice(0, 40))
      setDoc({ ...prev, overrides: { ...(prev.overrides ?? {}) } })
      setSelectedKey(null)
      setPreview(null)
      return p.slice(0, -1)
    })
  }, [doc])

  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f
      const next = f[0]
      setPast((p) => [...p.slice(-39), cloneSketchLayout(doc)])
      setDoc({ ...next, overrides: { ...(next.overrides ?? {}) } })
      setSelectedKey(null)
      setPreview(null)
      return f.slice(1)
    })
  }, [doc])

  const resetFit = useCallback((w: number, h: number) => setView(fitViewOf(w, h)), [])

  /* ----------------------- 坐标换算 ----------------------- */

  const userPoint = useCallback((clientX: number, clientY: number): [number, number] => {
    const svg = svgRef.current
    if (!svg) return [0, 0]
    const ctm = svg.getScreenCTM()
    if (!ctm) return [0, 0]
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const p = pt.matrixTransform(ctm.inverse())
    return [p.x, p.y]
  }, [])

  const worldPoint = useCallback((clientX: number, clientY: number): [number, number] => {
    const [ux, uy] = userPoint(clientX, clientY)
    return [ux - SKETCH_MARGIN, SKETCH_MARGIN + H - uy]
  }, [H, userPoint])

  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    setView((v) => {
      const [ux, uy] = userPoint(clientX, clientY)
      const nw = clampN(v.w * factor, W * 0.3, W * 2.8)
      const k = nw / v.w
      return { x: ux - (ux - v.x) * k, y: uy - (uy - v.y) * k, w: nw, h: v.h * k }
    })
  }, [W, userPoint])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 1.12 : 1 / 1.12)
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  /* ----------------------- 绘制交互 ----------------------- */

  /** 划线判定：优先尝试「接着已有线末端续画」自动并成一条，否则走普通划线 */
  const strokeResult = (stroke: { x0: number; y0: number; x1: number; y1: number }) => {
    const opts = { step: snapStep, freeLength: spanMode === 'stroke' }
    const cont = tryContinueLine(W, H, doc.lines, stroke, opts)
    if (cont?.ok && cont.line) return cont
    return tryStroke(W, H, doc.lines, stroke, opts)
  }

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return
    const svg = svgRef.current
    if (!svg) return
    const [wx, wy] = worldPoint(e.clientX, e.clientY)
    const startPan = () => {
      const u = userPoint(e.clientX, e.clientY)
      dragRef.current = { mode: 'pan', id: e.pointerId, sx: e.clientX, sy: e.clientY, startUser: u, startView: view, moved: false }
      svg.setPointerCapture?.(e.pointerId)
    }
    if (stage === 'render') {
      // 效果图舞台：单击选格换功能；按住拖动则平移画布
      startPan()
      return
    }
    if (tool === 'pan' || e.button === 1) { startPan(); return }
    if (tool === 'erase') {
      const hit = lineAt(W, H, doc.lines, wx, wy)
      if (!hit) { flash('点一下想擦掉的白色墙线（分隔线）即可删除'); return }
      const res = removeLine(W, H, doc.lines, hit.id)
      const nextOverrides = pruneOverrides(doc.overrides, W, H, res.lines)
      const nextOpts = pruneCellOpts(doc.cellOpts, W, H, res.lines)
      push({ ...doc, lines: res.lines, overrides: nextOverrides, cellOpts: nextOpts })
      setSelectedKey(null)
      flash('已擦除这条分隔线，相邻分区自动合并（可撤销）')
      return
    }
    if (tool === 'select') {
      // 选择工具：按住已有白色分隔线拖动可调节相邻分区大小；点空白选格；空白处拖动平移画布
      const hit = lineAt(W, H, doc.lines, wx, wy, 30)
      if (hit) {
        dragRef.current = { mode: 'line', id: e.pointerId, sx: e.clientX, sy: e.clientY, lineId: hit.id, startUser: userPoint(e.clientX, e.clientY), startDoc: cloneSketchLayout(doc), moved: false }
        setPreview(null)
        svg.setPointerCapture?.(e.pointerId)
        return
      }
      startPan()
      return
    }
    // 画线工具只管画线：不再误选 / 误拖已有线；想拖动分隔线请切到「选择」工具
    dragRef.current = { mode: 'draw', id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: wx, y0: wy, x1: wx, y1: wy, moved: false }
    setPreview(null)
    svg.setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    if (d.mode === 'pan') {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true
      if (!d.moved) return
      const [ux, uy] = userPoint(e.clientX, e.clientY)
      setView({ ...d.startView, x: d.startView.x - (ux - d.startUser[0]), y: d.startView.y - (uy - d.startUser[1]) })
      return
    }
    if (d.mode === 'line') {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true
      if (!d.moved) return
      const [ux, uy] = userPoint(e.clientX, e.clientY)
      const line = d.startDoc.lines.find((l) => l.id === d.lineId)
      if (!line) return
      const delta = line.dir === 'h' ? -(uy - d.startUser[1]) : (ux - d.startUser[0])
      let lo = line.dir === 'h' ? SKETCH_MIN_CELL : SKETCH_MIN_CELL
      let hi = (line.dir === 'h' ? H : W) - SKETCH_MIN_CELL
      for (const other of d.startDoc.lines) {
        if (other.id === line.id || other.dir !== line.dir) continue
        const overlap = line.dir === 'h' ? (Math.min(other.a, other.b) < line.b && Math.max(other.a, other.b) > line.a) : (Math.min(other.a, other.b) < line.b && Math.max(other.a, other.b) > line.a)
        if (!overlap) continue
        if (other.pos < line.pos) lo = Math.max(lo, other.pos + SKETCH_MIN_CELL)
        else hi = Math.min(hi, other.pos - SKETCH_MIN_CELL)
      }
      const raw = Math.min(hi, Math.max(lo, line.pos + delta))
      const pos = Math.round(raw / snapStep) * snapStep
      const nextLines = d.startDoc.lines.map((l) => (l.id === line.id ? { ...l, pos: Math.min(hi, Math.max(lo, pos)) } : l))
      setDoc({ ...d.startDoc, lines: nextLines, overrides: pruneOverrides(d.startDoc.overrides, W, H, nextLines), cellOpts: pruneCellOpts(d.startDoc.cellOpts, W, H, nextLines) })
      return
    }
    const [wx, wy] = worldPoint(e.clientX, e.clientY)
    d.x1 = wx
    d.y1 = wy
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true
    if (!d.moved) return
    const res = strokeResult({ x0: d.x0, y0: d.y0, x1: wx, y1: wy })
    setPreview(res)
  }

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current
    dragRef.current = null
    if (!d || d.id !== e.pointerId) return
    if (d.mode === 'line') {
      if (d.moved) {
        setPast((p) => [...p.slice(-39), cloneSketchLayout(d.startDoc)])
        setFuture([])
        const movedLine = doc.lines.find((l) => l.id === d.lineId)
        flash(movedLine
          ? `已拖动分隔线调节分区大小：长 ${Math.round(movedLine.b - movedLine.a)} mm（可撤销；再次点击分隔线附近可直接拖动）`
          : '已拖动分隔线调节分区大小（可撤销；再次点击分隔线附近可直接拖动）')
      }
      return
    }
    if (d.mode === 'pan') {
      // 效果图舞台 / 选择工具里没有拖动 → 当作点击选格
      if (!d.moved && (stage === 'render' || tool === 'select')) {
        const [wx, wy] = worldPoint(e.clientX, e.clientY)
        const cell = findCellAt(cells, wx, wy)
        setSelectedKey(cell ? cell.key : null)
      }
      return
    }
    if (!d.moved) {
      // 单击（没拖动）→ 选格
      const [wx, wy] = worldPoint(e.clientX, e.clientY)
      const cell = findCellAt(cells, wx, wy)
      setSelectedKey(cell ? cell.key : null)
      setPreview(null)
      return
    }
    const res = strokeResult({ x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1 })
    setPreview(null)
    if (res.ok && res.line) {
      // 同方向、同位置的线自动并成一条（按着已有线末端续画 / 跨格对齐自动延长）
      const merged = mergeLineInto(doc.lines, res.line, W, H)
      const nextLines = merged.merged ? merged.lines : [...doc.lines, res.line]
      const nextOverrides = pruneOverrides(doc.overrides, W, H, nextLines)
      const nextOpts = pruneCellOpts(doc.cellOpts, W, H, nextLines)
      const beforeCount = doc.lines.length
      push({ ...doc, lines: nextLines, overrides: nextOverrides, cellOpts: nextOpts })
      setSelectedKey(null)
      if (merged.merged) {
        flash(merged.line.b - merged.line.a > 0 && beforeCount >= 0
          ? `已接在原有分隔线上自动合并成一条（长 ${Math.round(merged.line.b - merged.line.a)} mm，可撤销）`
          : '已接在原有分隔线上（可撤销）')
      }
      return
    }
    flash(res.reason ?? '这一笔没能切开格子，换个位置再试试')
  }

  /* ----------------------- 功能 / 工具栏动作 ----------------------- */

  const setModule = (m: SketchModule) => {
    if (!selectedCell) return
    const nextOverrides = { ...(doc.overrides ?? {}) }
    if (m === 'auto') delete nextOverrides[selectedCell.key]
    else nextOverrides[selectedCell.key] = m
    push({ ...doc, overrides: nextOverrides })
  }

  /** 自定义分区标识：内置没有的功能可写成任意文字（如「酒格」「洗衣篮」）；留空恢复自动识别 */
  const setCustomModule = (raw: string) => {
    if (!selectedCell) return
    const text = raw.trim().slice(0, 12)
    const nextOverrides = { ...(doc.overrides ?? {}) }
    if (!text || text === 'auto') delete nextOverrides[selectedCell.key]
    else nextOverrides[selectedCell.key] = text
    push({ ...doc, overrides: nextOverrides })
    flash(text ? `已把该分区标识改为「${text}」` : '已恢复自动识别')
  }

  const setCellOpt = (patch: Partial<SketchCellOpts>) => {
    if (!selectedCell) return
    const next = { ...(doc.cellOpts ?? {}) }
    const merged: SketchCellOpts = { ...(next[selectedCell.key] ?? {}), ...patch }
    if (!merged.openDir) delete merged.openDir
    if (!merged.glass) delete merged.glass
    if (merged.openDir || merged.glass) next[selectedCell.key] = merged
    else delete next[selectedCell.key]
    push({ ...doc, cellOpts: next })
  }

  const switchStage = (s: Stage) => {
    setStage(s)
    setPreview(null)
    if (s === 'sketch') setTool((t) => (t === 'pan' ? 'pen' : t))
  }

  const pickTool = (t: Tool) => {
    setTool(t)
    if (t !== 'pan' && stage === 'render') setStage('sketch')
  }

  const loadExample = () => {
    push(exampleSketchLayout())
    setSelectedKey(null)
    resetFit(1800, 2400)
    flash('已载入经典衣柜示例：切到「效果图」看成品，或继续在格子里划线 / 点格子改功能')
  }

  const clearLines = () => {
    if (!doc.lines.length) { flash('当前还没有分隔线'); return }
    push({ ...doc, lines: [], overrides: {} })
    setSelectedKey(null)
    flash('已清空全部分隔线（可撤销）')
  }

  const openSize = () => {
    setSizeDraft({ w: doc.width, h: doc.height, d: doc.depth })
    setSizeOpen(true)
  }

  const applySize = (preset?: { w: number; h: number; d: number }) => {
    const src = preset ?? { w: Number(sizeDraft.w), h: Number(sizeDraft.h), d: Number(sizeDraft.d) }
    const w = clampN(Math.round(Number.isFinite(src.w) && src.w > 0 ? src.w : doc.width), 300, 6000)
    const h = clampN(Math.round(Number.isFinite(src.h) && src.h > 0 ? src.h : doc.height), 300, 6000)
    const d = clampN(Math.round(Number.isFinite(src.d) && src.d > 0 ? src.d : doc.depth), 200, 1000)
    const lines = pruneLines(w, h, doc.lines)
    const overrides = pruneOverrides(doc.overrides, w, h, lines)
    const cellOpts = pruneCellOpts(doc.cellOpts, w, h, lines)
    const dropped = doc.lines.length - lines.length
    push({ ...doc, width: w, height: h, depth: d, lines, overrides, cellOpts })
    resetFit(w, h)
    setSelectedKey(null)
    setSizeOpen(false)
    flash(`整柜尺寸：${w} × ${h} × ${d} mm${dropped > 0 ? `（有 ${dropped} 条线超出新尺寸被清理，可撤销）` : ''}`)
  }

  const commit = () => {
    const s = useStore.getState()
    const ex = s.project?.cabinets.find((c) => c.id === s.sketchCabinetId && c.sketch)
    const id = ex?.id ?? uid()
    const others = (s.project?.cabinets ?? []).filter((c) => c.id !== ex?.id && !c.freeform)
    const maxRight = others.reduce((m, c) => Math.max(m, c.position[0] + c.width), -Infinity)
    const position: Vec3 = ex ? ex.position : (others.length ? [maxRight + 100, 0, 0] : [0, 0, 0])
    const cab = buildSketchCabinet({ ...doc, overrides: { ...(doc.overrides ?? {}) } }, {
      id,
      name: ex?.name ?? (doc.lines.length ? '自由画柜衣柜' : '自由画柜'),
      position,
    })
    commitSketch(cab)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return
      if (e.key === 'Escape') {
        if (sizeOpen) { setSizeOpen(false); return }
        if (selectedKey) { setSelectedKey(null); return }
        closeSketch()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo(); else undo()
      }
      if (!e.ctrlKey && !e.metaKey) {
        if (e.key === 'b' || e.key === 'p') pickTool('pen')
        if (e.key === 'v') pickTool('select')
        if (e.key === 'e') pickTool('erase')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /* ----------------------- 提示文案 ----------------------- */

  const hintText = stage === 'render'
    ? '效果图预览：点击任意分区可更换功能（门板 / 抽屉 / 挂衣区 / 展示格…）；切回「线稿」继续画线'
    : tool === 'select'
      ? '选择：点格子选中后改功能或写自定义标识；按住白色分隔线拖动可调节分区大小；空白处拖动平移画布'
      : tool === 'erase'
        ? '擦除：点一下白色分隔线即可删除，相邻分区自动合并'
        : tool === 'pan'
          ? '平移：按住画布拖动；滚轮可缩放；点「适应画布」回到全景'
          : spanMode === 'stroke'
            ? '画线（按笔触长度）：按住拖多长生成多长，自动吸附网格；画线不会误选已有线，想拖动分隔线请切到「选择」；按着已有线末端继续画会自动接成一条线'
            : '画线：在格子里按住拖一小段（横或竖），松手自动撑满格子；画线不会误选已有线，想拖动分隔线请切到「选择」；按着已有线末端继续画会自动接成一条线'

  const stageName = editingExisting ? `正在编辑草图 · ${W}×${H}×${D}` : `新画柜 · ${W}×${H}×${D}`

  return (
    <div className="sk-backdrop" data-sketch-studio>
      <div className="sk-modal" role="dialog" aria-label="自由画柜">
        <div className="sk-top">
          <div className="sk-brand">
            <span className="sk-brand-icon"><PenLine size={18} /></span>
            <div className="sk-brand-text"><strong>自由画柜</strong><em>{stageName}</em></div>
          </div>
          <div className="sk-tools">
            <button type="button" className={`sk-tool ${tool === 'select' && stage === 'sketch' ? 'active' : ''}`} data-sketch-tool="select" onClick={() => pickTool('select')} title="选择：点格子改功能 / 自定义标识；按住白色分隔线拖动调节分区大小">
              <MousePointer2 size={16} /><span>选择</span>
            </button>
            <button type="button" className={`sk-tool ${tool === 'pen' && stage === 'sketch' ? 'active' : ''}`} data-sketch-tool="pen" onClick={() => pickTool('pen')} title="画笔：在格子里划横线/竖线自动贯穿分区；按着已有线末端续画自动接成一条线">
              <PenLine size={16} /><span>画线</span>
            </button>
            <button type="button" className={`sk-tool ${tool === 'erase' && stage === 'sketch' ? 'active' : ''}`} data-sketch-tool="erase" onClick={() => pickTool('erase')} title="擦除：点分隔线删除">
              <Eraser size={16} /><span>擦除</span>
            </button>
            <button type="button" className={`sk-tool ${tool === 'pan' ? 'active' : ''}`} data-sketch-tool="pan" onClick={() => pickTool('pan')} title="平移画布（也可按住鼠标中键）">
              <Hand size={16} /><span>平移</span>
            </button>
            <div className="sk-sep" />
            <button type="button" className="sk-tool" data-sketch-undo onClick={undo} disabled={!past.length} title="撤销 (Ctrl+Z)">
              <Undo2 size={16} /><span>撤销</span>
            </button>
            <button type="button" className="sk-tool" data-sketch-redo onClick={redo} disabled={!future.length} title="恢复 (Ctrl+Shift+Z)">
              <Redo2 size={16} /><span>恢复</span>
            </button>
            <div className="sk-sep" />
            <button type="button" className="sk-tool" data-load-example onClick={loadExample} title="载入一套画好的经典衣柜示例">
              <Sparkles size={16} /><span>示例</span>
            </button>
            <button type="button" className="sk-tool" data-clear-sketch onClick={clearLines} title="清空全部分隔线">
              <Trash2 size={16} /><span>清空</span>
            </button>
            <div className="sk-sep" />
            <button type="button" className="sk-tool" data-open-size onClick={openSize} title="设置整柜宽 / 高 / 深">
              <Ruler size={16} /><span>整柜尺寸</span>
            </button>
            <label className="sk-select" title="板件厚度（白色分隔线的厚度）">
              <span>板厚</span>
              <select data-sketch-thickness value={doc.boardThickness ?? 18} onChange={(e) => push({ ...doc, boardThickness: Number(e.target.value) })}>
                {[18, 25, 30].map((t) => <option key={t} value={t}>{t}mm</option>)}
              </select>
            </label>
            <label className="sk-select" title="网格吸附步长">
              <span>吸附</span>
              <select data-sketch-snap value={snapStep} onChange={(e) => setSnapStep(Number(e.target.value))}>
                {[10, 20, 50].map((t) => <option key={t} value={t}>{t}mm</option>)}
              </select>
            </label>
            <label className="sk-select" title="划线方式：整格贯穿=一笔自动撑满整个格子；按笔触长度=想画多长生成多长（局部线也能生成对应长度的隔板）">
              <span>划线</span>
              <select data-sketch-span value={spanMode} onChange={(e) => setSpanMode(e.target.value as 'full' | 'stroke')}>
                <option value="full">整格贯穿</option>
                <option value="stroke">按笔触长度</option>
              </select>
            </label>
            <button type="button" className={`sk-tool ${showHints ? 'active' : ''}`} data-toggle-hints onClick={() => setShowHints((v) => !v)} title="显示/隐藏分区功能标注">
              <Tags size={16} /><span>标注</span>
            </button>
          </div>
          <div className="sk-top-right">
            <div className="sk-stage-switch" role="group" aria-label="线稿 / 效果图">
              <button type="button" data-stage="sketch" className={stage === 'sketch' ? 'active' : ''} onClick={() => switchStage('sketch')}>线稿</button>
              <button type="button" data-stage="render" className={stage === 'render' ? 'active' : ''} onClick={() => switchStage('render')}>效果图</button>
            </div>
            <button type="button" className="sk-commit" data-sketch-commit onClick={commit} title="把画好的分区生成真实柜体（板件/门板/抽屉/五金），进入 3D 与生产中心">
              <Check size={16} />{editingExisting ? '更新柜体' : '生成柜体'}
            </button>
            <button type="button" className="sk-close" data-close-sketch-editor onClick={onClose} aria-label="关闭自由画柜" title="关闭（不保存本次草图修改）">
              <X size={18} />
            </button>
          </div>
        </div>

        {sizeOpen && (
          <div className="sk-size-pop" data-size-pop>
            <div className="sk-size-title"><Ruler size={14} /> 整柜外框尺寸（mm）</div>
            <div className="sk-size-grid">
              <label><span>宽 W</span><input type="number" data-size-w value={sizeDraft.w} min={300} max={6000} step={10} onChange={(e) => setSizeDraft((s) => ({ ...s, w: Number(e.target.value) }))} /></label>
              <label><span>高 H</span><input type="number" data-size-h value={sizeDraft.h} min={300} max={6000} step={10} onChange={(e) => setSizeDraft((s) => ({ ...s, h: Number(e.target.value) }))} /></label>
              <label><span>深 D</span><input type="number" data-size-d value={sizeDraft.d} min={200} max={1000} step={10} onChange={(e) => setSizeDraft((s) => ({ ...s, d: Number(e.target.value) }))} /></label>
            </div>
            <div className="sk-size-presets">
              {SIZE_PRESETS.map((p) => (
                <button key={p.label} type="button" data-size-preset={p.label} onClick={() => applySize(p)}>{p.label}</button>
              ))}
            </div>
            <div className="sk-size-actions">
              <button type="button" className="btn ghost small" onClick={() => setSizeOpen(false)}>取消</button>
              <button type="button" className="btn primary small" data-apply-size onClick={() => applySize()}>应用尺寸</button>
            </div>
            <div className="sk-size-tip">改尺寸后，超出范围或失效的分隔线会自动清理，可撤销恢复。</div>
          </div>
        )}

        <div className="sk-body">
          <div className={`sk-stage ${stage}`} data-sketch-canvas>
            <svg
              ref={svgRef}
              className="sk-svg"
              data-sketch-svg
              data-sketch-stage={stage}
              data-tool={tool}
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              preserveAspectRatio="xMidYMid meet"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onContextMenu={(e) => e.preventDefault()}
            >
              {stage === 'sketch' ? <SketchDefs H={H} /> : <RenderDefs />}
              {stage === 'sketch'
                ? <SketchLayer doc={doc} cells={cells} selectedKey={selectedKey} showHints={showHints} />
                : <RenderLayer doc={doc} cells={cells} selectedKey={selectedKey} />}
              {stage === 'sketch' && preview?.ok && preview.line && preview.parts && (() => {
                const l = preview.line
                const wall = Math.max(30, doc.boardThickness ?? 18)
                const b = l.dir === 'h'
                  ? { x: sx(l.a), y: sy(l.pos, H) - wall / 2, w: l.b - l.a, h: wall }
                  : { x: sx(l.pos) - wall / 2, y: sy(l.b, H), w: wall, h: l.b - l.a }
                // 线长按柜体实际毫米坐标显示（来自吸附后的生成线，不是屏幕笔迹像素长度）
                const spanLen = Math.max(0, Math.round(l.b - l.a))
                const label = l.dir === 'h'
                  ? `长 ${spanLen} · 上 ${Math.round(preview.parts[0])} · 下 ${Math.round(preview.parts[1])}`
                  : `长 ${spanLen} · 左 ${Math.round(preview.parts[0])} · 右 ${Math.round(preview.parts[1])}`
                const chipW = Array.from(label).reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 32 : 17), 0) + 44
                const ccx = l.dir === 'h' ? sx((l.a + l.b) / 2) : sx(l.pos) + 34
                const ccy = l.dir === 'h' ? sy(l.pos, H) - 34 : sy((l.a + l.b) / 2, H)
                const maxX = sx(W) - chipW, minX = sx(0)
                const chipX = clampN(ccx - chipW / 2, minX, Math.max(minX, maxX))
                return (
                  <g data-sketch-preview data-preview-len={spanLen} pointerEvents="none">
                    <rect x={b.x} y={b.y} width={Math.max(2, b.w)} height={Math.max(2, b.h)} fill="#ffffff" opacity={0.85} />
                    <rect x={b.x} y={b.y} width={Math.max(2, b.w)} height={Math.max(2, b.h)} fill="none" stroke="#ff9a1f" strokeWidth={4.5} strokeDasharray="16 10" />
                    <g transform={`translate(${chipX} ${ccy - 62})`}>
                      <rect width={chipW} height={50} rx={12} fill="#1b1611" opacity={0.93} />
                      <text x={chipW / 2} y={34} textAnchor="middle" fontSize={31} fill="#ffd791" fontWeight={600} style={{ fontFamily: 'inherit' }}>{label}</text>
                    </g>
                  </g>
                )
              })()}
              {stage === 'sketch' && dragRef.current?.mode === 'line' && dragRef.current.moved && (() => {
                const line = doc.lines.find((l) => l.id === (dragRef.current as LineDrag).lineId)
                if (!line) return null
                const spanLen = Math.max(0, Math.round(line.b - line.a))
                const label = line.dir === 'h'
                  ? `长 ${spanLen} · 上 ${Math.round(H - line.pos)} · 下 ${Math.round(line.pos)}`
                  : `长 ${spanLen} · 左 ${Math.round(line.pos)} · 右 ${Math.round(W - line.pos)}`
                const chipW = Array.from(label).reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 32 : 17), 0) + 44
                const ccx = line.dir === 'h' ? sx((line.a + line.b) / 2) : sx(line.pos) + 34
                const ccy = line.dir === 'h' ? sy(line.pos, H) - 34 : sy((line.a + line.b) / 2, H)
                const chipX = clampN(ccx - chipW / 2, sx(0), Math.max(sx(0), sx(W) - chipW))
                return (
                  <g data-sketch-line-live data-line-live-len={spanLen} data-line-live-pos={Math.round(line.pos)} pointerEvents="none">
                    <g transform={`translate(${chipX} ${ccy - 62})`}>
                      <rect width={chipW} height={50} rx={12} fill="#1b1611" opacity={0.93} />
                      <text x={chipW / 2} y={34} textAnchor="middle" fontSize={31} fill="#ffd791" fontWeight={600} style={{ fontFamily: 'inherit' }}>{label}</text>
                    </g>
                  </g>
                )
              })()}
              {stage === 'sketch' && selectedCell && (() => {
                const r = boxOf(selectedCell, H)
                return <circle cx={r.x + r.w - 26} cy={r.y + r.h - 26} r={9} fill="#ffb43c" pointerEvents="none" />
              })()}
            </svg>

            <div className="sk-hint" data-sketch-hint>{hintText}</div>
            {msg && <div className="sk-msg" data-sketch-message role="status">{msg}</div>}

            {selectedCell && (
              <div className="sk-palette" data-cell-palette>
                <div className="sk-palette-head">
                  <div>
                    <strong>{Math.round(selectedCell.w)} × {Math.round(selectedCell.h)} mm</strong>
                    <span>自动识别：{SKETCH_MODULE_LABELS[selectedCell.auto]}{selectedCell.manual ? ` · 手动指定：${sketchCellLabel(selectedCell)}` : ''}</span>
                  </div>
                  <button type="button" className="sk-x" data-palette-close onClick={() => setSelectedKey(null)} aria-label="收起功能面板"><X size={15} /></button>
                </div>
                <div className="sk-palette-opts">
                  {SKETCH_MODULE_OPTIONS.map((m) => {
                    const activeKey = selectedCell.manual ? (selectedCell.custom ? '__custom__' : selectedCell.module) : 'auto'
                    const active = activeKey === m
                    return (
                      <button key={m} type="button" data-set-module={m} className={active ? 'active' : ''} onClick={() => setModule(m)} title={m === 'auto' ? `恢复自动识别（当前识别为：${SKETCH_MODULE_LABELS[selectedCell.auto]}）` : `把该分区改为：${SKETCH_MODULE_LABELS[m]}`}>
                        {SKETCH_MODULE_LABELS[m]}{m === 'auto' ? `（${SKETCH_MODULE_LABELS[selectedCell.auto]}）` : ''}
                      </button>
                    )
                  })}
                </div>
                <div className="sk-palette-sub">自定义标识（内置没有的功能可以自己写，如「酒格」「洗衣篮」）</div>
                <div className="sk-custom-label" data-custom-label>
                  <input data-set-module-custom value={customText} maxLength={12} placeholder={selectedCell.custom ? selectedCell.custom : '输入自定义标识'} onChange={(e) => setCustomText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setCustomModule(customText) } }} />
                  <button type="button" data-apply-custom-label onClick={() => setCustomModule(customText)}>设为标识</button>
                  {selectedCell.manual && (
                    <button type="button" data-clear-custom-label onClick={() => setModule('auto')}>恢复自动</button>
                  )}
                </div>
                {!selectedCell.custom && (selectedCell.module === 'door' || selectedCell.module === 'doubleDoor') && (() => {
                  const opt = doc.cellOpts?.[selectedCell.key] ?? {}
                  const dirs: Array<{ v: NonNullable<SketchCellOpts['openDir']> | 'auto'; label: string }> = [
                    { v: 'auto', label: '默认开向' }, { v: 'left', label: '左翻' }, { v: 'right', label: '右翻' },
                    { v: 'up', label: '上翻' }, { v: 'down', label: '下翻' }, { v: 'slide', label: '推拉' },
                  ]
                  return (
                    <>
                      <div className="sk-palette-sub">柜门开启方式</div>
                      <div className="sk-palette-opts sk-palette-door">
                        {dirs.map((d) => (
                          <button key={d.v} type="button" data-set-open-dir={d.v} className={(opt.openDir ?? 'auto') === d.v ? 'active' : ''}
                            onClick={() => setCellOpt({ openDir: d.v === 'auto' ? undefined : d.v })}>{d.label}</button>
                        ))}
                      </div>
                      <div className="sk-palette-sub">柜门材质</div>
                      <div className="sk-palette-opts sk-palette-door">
                        <button type="button" data-set-glass="0" className={!opt.glass ? 'active' : ''} onClick={() => setCellOpt({ glass: false })}>不透明门板</button>
                        <button type="button" data-set-glass="1" className={opt.glass ? 'active' : ''} onClick={() => setCellOpt({ glass: true })}>透明玻璃门</button>
                      </div>
                    </>
                  )
                })()}
                <div className="sk-palette-tip">点格子即可选择；换功能 / 开启方式 / 玻璃门后线稿、效果图与生成的柜体同步更新</div>
              </div>
            )}

            <div className="sk-zoom">
              <button type="button" data-sketch-zoom-in onClick={() => { const svg = svgRef.current; if (!svg) return; const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.18) }} title="放大"><Plus size={15} /></button>
              <button type="button" data-sketch-zoom-out onClick={() => { const svg = svgRef.current; if (!svg) return; const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.18) }} title="缩小"><Minus size={15} /></button>
              <button type="button" data-sketch-zoom-fit onClick={() => resetFit(W, H)} title="适应画布"><Maximize size={15} /></button>
            </div>

            {stage === 'sketch' && doc.lines.length === 0 && (
              <div className="sk-empty-tip" data-sketch-empty-tip>
                <PenTool size={15} /> 在棕色柜体里划一笔试试：横线分上下、竖线分左右；不会画可以先点顶部「示例」
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
