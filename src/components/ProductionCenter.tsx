import { useMemo, useRef, useState } from 'react'
import { X, Factory, FileSpreadsheet, Layers, Ruler, CircleDot, LayoutGrid, Settings2, Download, RotateCcw, Plus, Trash2, AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react'
import type { MachiningFeature, MachiningType, ProductionSettings } from '../types'
import {
  BOARD_MATERIALS, CONNECTION_LABELS, DOOR_COVER_LABELS, EDGE_BAND_MATERIALS, EDGE_LABELS, EDGE_NAMES,
  MACHINING_TYPE_LABELS, PRESET_BOARD_THICKNESSES, ROUND_FEATURE_TYPES, normalizeProductionSettings,
} from '../data/production'
import { computeProduction, type ProductionPart, type ProductionReport } from '../engine/production'
import { nestProduction, type NestProjectResult } from '../engine/nesting'
import { exportEdgeBandCSV, exportFeaturesCSV, exportNestingCSV, exportProductionCSV, exportSvgFile } from '../utils/exporters'
import { uid } from '../data/factory'
import { useStore } from '../store/useStore'

type ProdTab = 'overview' | 'boards' | 'edges' | 'nesting' | 'features' | 'drawing' | 'craft'

const TABS: Array<{ id: ProdTab; name: string; icon: React.ComponentType<{ size?: number }>; advanced?: boolean }> = [
  { id: 'overview', name: '板件清单', icon: Layers },
  { id: 'boards', name: '板材规格', icon: Ruler },
  { id: 'edges', name: '封边设置', icon: CircleDot, advanced: true },
  { id: 'craft', name: '孔位与工艺', icon: Settings2, advanced: true },
  { id: 'features', name: '孔位编辑器', icon: CircleDot, advanced: true },
  { id: 'nesting', name: '排版工作台', icon: LayoutGrid },
  { id: 'drawing', name: '加工图纸', icon: FileSpreadsheet, advanced: true },
]

const n1 = (v: number) => Math.round(v * 10) / 10
const fmt = (v: number) => (Math.round(v * 10) / 10).toString()

/** 小数字输入（带标签与单位） */
function Num({ label, value, onChange, step = 1, min = 0, suffix, ariaLabel }: {
  label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; suffix?: string; ariaLabel?: string
}) {
  return (
    <label className="pf-field">
      <span>{label}</span>
      <span className="pf-input">
        <input type="number" value={Number.isFinite(value) ? Math.round(value * 100) / 100 : 0} step={step} min={min}
          aria-label={ariaLabel ?? label}
          onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.max(min, v)) }} />
        {suffix && <em>{suffix}</em>}
      </span>
    </label>
  )
}

function Text({ label, value, onChange, placeholder, ariaLabel }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; ariaLabel?: string
}) {
  return (
    <label className="pf-field">
      <span>{label}</span>
      <span className="pf-input"><input value={value} placeholder={placeholder} aria-label={ariaLabel ?? label} onChange={(e) => onChange(e.target.value)} /></span>
    </label>
  )
}

function SelectField({ label, value, onChange, options, ariaLabel }: {
  label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }>; ariaLabel?: string
}) {
  return (
    <label className="pf-field">
      <span>{label}</span>
      <span className="pf-input">
        <select value={value} aria-label={ariaLabel ?? label} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </span>
    </label>
  )
}

const FEATURE_COLORS: Record<string, string> = {
  hingeCup: '#2563eb', hingePlate: '#2563eb', slideHole: '#16a34a', hardwareHole: '#7c3aed', handleHole: '#db2777',
  shelfPin: '#0891b2', cam: '#d97706', dowel: '#b45309', screw: '#64748b', bracket: '#475569',
  backGroove: '#dc2626', groove: '#dc2626', roundHole: '#111827', slot: '#111827', notch: '#111827', chamfer: '#111827', cutout: '#111827',
}

/** 判断特征是否按圆孔绘制 */
function isRound(f: MachiningFeature): boolean {
  return ROUND_FEATURE_TYPES.includes(f.type) || (!f.length && !f.width && !!f.diameter)
}

/** 加工图形：把板件正面轮廓、封边、孔位/槽/缺口与尺寸画成 SVG（坐标系 u 向右、v 向上，SVG 中 y 向下翻转） */
/** 弧形板弯曲展开图：展开矩形 + 分段弯曲定位线 + 每段弧长 / 折弯角标注 */
function BendDiagram({ bend }: { bend: NonNullable<ProductionPart['bend']> }) {
  const W = 520
  const H = 78
  const padX = 26
  const padY = 16
  const bw = W - padX * 2
  const bh = H - padY * 2
  const segs = Math.max(1, bend.segments)
  return (
    <svg className="bend-svg" data-bend-diagram={bend.segments} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="弧形板弯曲展开图">
      <rect x={padX} y={padY} width={bw} height={bh} fill="#fff7e6" stroke="#b45309" strokeWidth={1.4} />
      {Array.from({ length: segs + 1 }, (_, i) => {
        const x = padX + (bw * i) / segs
        return (
          <g key={i}>
            <line x1={x} y1={padY - 5} x2={x} y2={padY + bh + 5} stroke="#b45309" strokeWidth={i === 0 || i === segs ? 1.5 : 1} strokeDasharray={i === 0 || i === segs ? undefined : '4 3'} />
            <text x={x} y={padY - 8} textAnchor="middle" fontSize={9} fill="#92400e">{i === 0 ? 'A' : i === segs ? 'B' : i}</text>
          </g>
        )
      })}
      <text x={padX + bw / 2} y={padY + bh / 2 + 3} textAnchor="middle" fontSize={10.5} fill="#78350f">
        展开 {fmt(bend.arcLength)} × {fmt(bend.height)} mm · 分 {segs} 段（每段 {fmt(bend.step)} mm / 折弯 {fmt(bend.bendAngleDeg)}°）· R{fmt(bend.radius)} · {bend.direction === 'in' ? '内凹' : '外凸'}
      </text>
    </svg>
  )
}

export function PanelDrawing({ part, mode, width, height, selectedId, onSelectFeature }: {
  part: ProductionPart
  mode: 'drawing' | 'editor' | 'mini'
  width?: number
  height?: number
  selectedId?: string | null
  onSelectFeature?: (id: string) => void
}) {
  const L = part.finished.length
  const Wd = part.finished.width
  const full = mode === 'drawing'
  const padL = full ? 82 : 34
  const padR = full ? 110 : 44
  const padT = full ? 132 : 30
  const padB = full ? 96 : 40
  const vbW = L + padL + padR
  const vbH = Wd + padT + padB
  const y = (v: number) => Wd - v
  const showBand = mode !== 'mini'
  return (
    <svg className={`panel-drawing ${full ? 'full' : ''}`} viewBox={`0 0 ${vbW} ${vbH}`}
      style={width || height ? { width, height } : undefined} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${part.name} 加工图`}>
      <rect x={0} y={0} width={vbW} height={vbH} fill="#ffffff" />
      <g transform={`translate(${padL}, ${padT})`}>
        {/* 板件轮廓 */}
        {part.polygon && part.polygon.length >= 3 ? (
          <polygon points={part.polygon.map(([u, v]) => `${u},${y(v)}`).join(' ')} fill="#f4f1ea" stroke="#1f2937" strokeWidth={2} />
        ) : (
          <rect x={0} y={0} width={L} height={Wd} fill="#f4f1ea" stroke="#1f2937" strokeWidth={2} />
        )}
        {/* 门板开口 / 镂空（孔洞） */}
        {part.openings?.map((o) => o.polygon && o.polygon.length >= 3 && (
          <polygon key={o.id} data-drawing-opening={o.id} points={o.polygon.map(([u, v]) => `${u},${y(v)}`).join(' ')} fill="#ffffff" stroke="#b45309" strokeWidth={full ? 1.8 : 1.2} strokeDasharray={o.fill === 'hole' ? '6 3' : undefined} />
        ))}
        {/* 封边标记（琥珀色粗线） */}
        {showBand && part.edges.filter((e) => e.banded).map((e) => {
          const st = { stroke: '#d97706', strokeWidth: full ? 7 : 5, strokeLinecap: 'round' as const }
          if (e.edge === 'left') return <line key={e.edge} x1={0} y1={0} x2={0} y2={Wd} {...st} />
          if (e.edge === 'right') return <line key={e.edge} x1={L} y1={0} x2={L} y2={Wd} {...st} />
          if (e.edge === 'front') return <line key={e.edge} x1={0} y1={Wd} x2={L} y2={Wd} {...st} />
          return <line key={e.edge} x1={0} y1={0} x2={L} y2={0} {...st} />
        })}
        {/* 孔位与加工特征 */}
        {part.features.map((f) => {
          const color = FEATURE_COLORS[f.type] ?? '#111827'
          const active = selectedId === f.id
          const sw = active ? 3 : 1.6
          if (isRound(f)) {
            const r = Math.max(2.5, (f.diameter ?? 5) / 2)
            return (
              <g key={f.id} data-feature={f.id} data-type={f.type} onClick={() => onSelectFeature?.(f.id)} style={{ cursor: onSelectFeature ? 'pointer' : undefined }}>
                <circle cx={f.x} cy={y(f.y)} r={r} fill={f.type === 'shelfPin' ? '#e0f2fe' : 'none'} stroke={active ? '#e11d48' : color} strokeWidth={sw} />
                <line x1={f.x - r - 4} y1={y(f.y)} x2={f.x + r + 4} y2={y(f.y)} stroke={color} strokeWidth={0.8} opacity={0.6} />
                <line x1={f.x} y1={y(f.y) - r - 4} x2={f.x} y2={y(f.y) + r + 4} stroke={color} strokeWidth={0.8} opacity={0.6} />
                {full && <text x={f.x + r + 5} y={y(f.y) - r - 4} fontSize={12} fill={color}>{f.diameter ? `Ø${fmt(f.diameter)}` : ''}</text>}
              </g>
            )
          }
          if (f.type === 'backGroove' || f.type === 'groove' || f.type === 'slot') {
            const ang = ((f.angle ?? 0) * Math.PI) / 180
            const len = f.length ?? 0
            const x2 = f.x + Math.cos(ang) * len
            const y2 = f.y + Math.sin(ang) * len
            const sw2 = Math.max(2, f.width ?? 6)
            return (
              <g key={f.id} data-feature={f.id} data-type={f.type} onClick={() => onSelectFeature?.(f.id)} style={{ cursor: onSelectFeature ? 'pointer' : undefined }}>
                <line x1={f.x} y1={y(f.y)} x2={x2} y2={y(y2)} stroke={active ? '#e11d48' : (f.type === 'backGroove' ? '#fca5a5' : color)} strokeWidth={sw2} />
                <line x1={f.x} y1={y(f.y)} x2={x2} y2={y(y2)} stroke={color} strokeWidth={1} strokeDasharray="6 4" />
              </g>
            )
          }
          // 缺口 / 倒角 / 异形开孔：矩形或线
          const len = f.length ?? f.diameter ?? 20
          const wid = f.width ?? f.diameter ?? 20
          return (
            <g key={f.id} data-feature={f.id} data-type={f.type} onClick={() => onSelectFeature?.(f.id)} style={{ cursor: onSelectFeature ? 'pointer' : undefined }}>
              <rect x={f.x - len / 2} y={y(f.y + wid / 2)} width={len} height={wid} fill="none" stroke={active ? '#e11d48' : color} strokeWidth={sw} strokeDasharray={f.type === 'cutout' ? '5 3' : undefined} />
            </g>
          )
        })}

        {/* 尺寸标注 */}
        {(full || mode === 'editor') && (
          <>
            <line x1={0} y1={Wd + 26} x2={L} y2={Wd + 26} stroke="#374151" strokeWidth={1.2} />
            <line x1={0} y1={Wd + 18} x2={0} y2={Wd + 34} stroke="#374151" strokeWidth={1.2} />
            <line x1={L} y1={Wd + 18} x2={L} y2={Wd + 34} stroke="#374151" strokeWidth={1.2} />
            <text x={L / 2} y={Wd + 20} textAnchor="middle" fontSize={14} fill="#111827" fontWeight={600}>成品长 {fmt(L)}</text>
            <line x1={L + 26} y1={0} x2={L + 26} y2={Wd} stroke="#374151" strokeWidth={1.2} />
            <line x1={L + 18} y1={0} x2={L + 34} y2={0} stroke="#374151" strokeWidth={1.2} />
            <line x1={L + 18} y1={Wd} x2={L + 34} y2={Wd} stroke="#374151" strokeWidth={1.2} />
            <text x={L + 34} y={Wd / 2} fontSize={14} fill="#111827" fontWeight={600} transform={`rotate(90 ${L + 34} ${Wd / 2})`} textAnchor="middle">成品宽 {fmt(Wd)}</text>
          </>
        )}
      </g>
      {full && (
        <g fontSize={13} fill="#111827">
          <text x={18} y={26} fontSize={22} fontWeight={700}>{part.name} · 加工图</text>
          <text x={18} y={50} fill="#4b5563">柜体：{part.cabinetName}　板材：{part.boardName}　厚度：{part.finished.thickness}mm</text>
          <text x={18} y={72} fill="#4b5563">成品：{fmt(part.finished.length)} × {fmt(part.finished.width)}　开料：{fmt(part.cut.length)} × {fmt(part.cut.width)}　封边后：{fmt(part.afterEdge.length)} × {fmt(part.afterEdge.width)}</text>
          <text x={18} y={94} fill="#4b5563">封边：{part.edges.filter((e) => e.banded).map((e) => `${EDGE_LABELS[e.edge]} ${e.bandName}`).join('，') || '无'}　封边总长：{fmt(part.bandedLength)}mm</text>
          <text x={18} y={116} fill="#4b5563">加工特征：{part.features.length} 项　面积：{(part.area / 10000).toFixed(3)}㎡{part.shape === 'polygon' ? `　异形轮廓 ${part.pointCount} 节点（见坐标表）` : ''}</text>
          <text x={vbW - 18} y={vbH - 14} textAnchor="end" fontSize={11} fill="#9ca3af">Cabinet Studio · 参考工艺规则（{fmt(part.allowance.cut)}mm 开料余量）</text>
        </g>
      )}
    </svg>
  )
}

/** 特征类型下拉选项 */
const FEATURE_TYPE_OPTIONS = (Object.keys(MACHINING_TYPE_LABELS) as MachiningType[]).map((t) => ({ value: t, label: MACHINING_TYPE_LABELS[t] }))

export function ProductionCenter({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const updateProduction = useStore((s) => s.updateProduction)
  const setDoorCover = useStore((s) => s.setDoorCover)
  const addBoard = useStore((s) => s.addBoard)
  const updateBoard = useStore((s) => s.updateBoard)
  const removeBoard = useStore((s) => s.removeBoard)
  const addEdgeBand = useStore((s) => s.addEdgeBand)
  const updateEdgeBand = useStore((s) => s.updateEdgeBand)
  const removeEdgeBand = useStore((s) => s.removeEdgeBand)
  const addFeature = useStore((s) => s.addFeature)
  const updateFeature = useStore((s) => s.updateFeature)
  const removeFeature = useStore((s) => s.removeFeature)
  const resetFeatures = useStore((s) => s.resetFeatures)
  const updatePanel = useStore((s) => s.updatePanel)
  const showToast = useStore((s) => s.showToast)

  const [tab, setTab] = useState<ProdTab>('overview')
  const [cabFilter, setCabFilter] = useState<string>('all')
  const [panelId, setPanelId] = useState<string>('')
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null)
  const [nestBoardId, setNestBoardId] = useState<string>('all')
  const [nestResult, setNestResult] = useState<NestProjectResult | null>(null)
  const [nestBusy, setNestBusy] = useState(false)
  const [nestedAt, setNestedAt] = useState<number | null>(null)
  const [newFeature, setNewFeature] = useState<{ type: MachiningType; name: string; x: number; y: number; diameter: number; depth: number; length: number; width: number }>({
    type: 'roundHole', name: '自定义孔', x: 100, y: 100, diameter: 8, depth: 12, length: 60, width: 10,
  })
  const drawingRef = useRef<HTMLDivElement>(null)
  const nestRef = useRef<HTMLDivElement>(null)

  const production: ProductionSettings = useMemo(() => normalizeProductionSettings(project?.production), [project?.production])
  const EMPTY_REPORT: ProductionReport = {
    parts: [], edgeSummary: [], featureSummary: [],
    totals: { parts: 0, panels: 0, doors: 0, areaMm2: 0, bandedLength: 0, features: 0 }, warnings: [], perCabinet: {},
  }
  const report: ProductionReport = useMemo(() => (project ? computeProduction(project.cabinets, production) : EMPTY_REPORT), [project, production])
  if (!project) return null
  const advanced = production.mode === 'advanced'
  const visibleTabs = TABS.filter((t) => !t.advanced || advanced)
  const activeTab: ProdTab = visibleTabs.some((t) => t.id === tab) ? tab : 'overview'
  const cabinets = project.cabinets
  const filteredParts = report.parts.filter((p) => cabFilter === 'all' || p.cabinetId === cabFilter)
  const allParts = report.parts
  const currentPart: ProductionPart | undefined = allParts.find((p) => p.id === panelId)
    ?? (selection?.kind === 'panel' || selection?.kind === 'door' ? allParts.find((p) => p.id === selection.id) : undefined)
    ?? allParts.find((p) => p.features.length > 0)
    ?? allParts[0]

  const switchMode = (mode: 'basic' | 'advanced') => {
    updateProduction({ mode })
    if (mode === 'basic' && TABS.find((t) => t.id === tab)?.advanced) setTab('overview')
  }

  /** 各表切换时，若未指定部件，自动选中当前列表里第一个部件 */
  const ensurePart = (preferId?: string) => {
    const target = (preferId && allParts.find((p) => p.id === preferId)) ||
      allParts.find((p) => p.features.length > 0) || allParts[0]
    if (target && target.id !== panelId) setPanelId(target.id)
    setSelectedFeatureId(null)
    return target
  }

  const runNesting = () => {
    setNestBusy(true)
    try {
      const res = nestProduction(report, production, nestBoardId === 'all' ? {} : { boardId: nestBoardId })
      setNestResult(res)
      setNestedAt(Date.now())
      showToast(`排版完成：${res.totals.sheetCount} 张大板，利用率 ${(res.totals.utilization * 100).toFixed(1)}%`)
      setTimeout(() => useStore.getState().showToast(null), 2600)
    } finally {
      setNestBusy(false)
    }
  }

  const exportDrawingSvg = () => {
    if (!currentPart || !drawingRef.current) return
    const svg = drawingRef.current.querySelector('svg')
    if (!svg) return
    const clone = svg.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', '1200')
    exportSvgFile(new XMLSerializer().serializeToString(clone), `${project.name}-${currentPart.name}-加工图.svg`)
  }

  const addPresetBoard = (thickness: number) => {
    if (production.boards.some((b) => b.thickness === thickness && b.material === '颗粒板')) {
      showToast(`已有 ${thickness}mm 颗粒板规格`)
      setTimeout(() => useStore.getState().showToast(null), 1800)
      return
    }
    addBoard({
      id: `board-${thickness}-granite-${uid().slice(0, 6)}`, name: `${thickness}mm 颗粒板 · 暖白`, material: '颗粒板', color: '#ece6da',
      thickness, length: 2440, width: 1220, grainDir: 'none', edgeBandId: production.defaultEdgeBandId, pricePerSheet: Math.round(60 + thickness * 6),
    })
  }

  const addNewBoard = () => {
    const last = production.boards[production.boards.length - 1]
    addBoard({
      id: `board-custom-${uid().slice(0, 8)}`, name: `${last ? last.thickness : 18}mm 自定义板材`, material: '颗粒板', color: '#e5decf',
      thickness: last?.thickness ?? 18, length: 2440, width: 1220, grainDir: 'none', edgeBandId: production.defaultEdgeBandId, pricePerSheet: 180,
    })
  }

  const addNewEdgeBand = () => {
    const i = production.edgeBands.length + 1
    addEdgeBand({ id: `eb-custom-${uid().slice(0, 8)}`, name: `自定义封边 ${i}`, material: 'ABS', thickness: 1, width: 22, color: '#ece6da' })
  }

  const featurePatch = (f: MachiningFeature, patch: Partial<MachiningFeature>) => updateFeature(f.panelId, f.id, patch)

  const submitFeature = () => {
    if (!currentPart) return
    const part = currentPart
    const isRoundF = ROUND_FEATURE_TYPES.includes(newFeature.type)
    const feature: Omit<MachiningFeature, 'id' | 'panelId' | 'custom'> = {
      type: newFeature.type,
      name: newFeature.name.trim() || MACHINING_TYPE_LABELS[newFeature.type],
      x: newFeature.x, y: newFeature.y,
      ...(isRoundF ? { diameter: newFeature.diameter, depth: newFeature.depth } : {}),
      ...(!isRoundF && ['slot', 'notch', 'cutout'].includes(newFeature.type) ? { length: newFeature.length, width: newFeature.width, depth: newFeature.depth, angle: 0 } : {}),
      ...(newFeature.type === 'groove' ? { length: newFeature.length, width: newFeature.width, depth: newFeature.depth, angle: 0 } : {}),
    }
    const id = addFeature(part.id, feature)
    setSelectedFeatureId(id)
    showToast(`已为「${part.name}」添加${MACHINING_TYPE_LABELS[newFeature.type]}`)
    setTimeout(() => useStore.getState().showToast(null), 2000)
  }

  return (
    <div className="modal-backdrop prod-backdrop" onClick={onClose}>
      <div className="modal prod-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="专业生产中心">
        <div className="prod-head">
          <div className="prod-title">
            <span className="prod-title-icon"><Factory size={18} /></span>
            <div>
              <strong>专业生产中心</strong>
              <small>板件生产计算 · 封边 · 孔位 · 板材排版{advanced ? '（高级参数模式）' : '（基础模式）'}</small>
            </div>
          </div>
          <div className="prod-head-right">
            <div className="pf-mode" role="group" aria-label="专业模式切换">
              <button type="button" data-mode="basic" className={!advanced ? 'active' : ''} onClick={() => switchMode('basic')}>基础模式</button>
              <button type="button" data-mode="advanced" className={advanced ? 'active' : ''} onClick={() => switchMode('advanced')}><Sparkles size={12} /> 高级模式</button>
            </div>
            <button className="icon-btn" onClick={onClose} title="关闭"><X size={18} /></button>
          </div>
        </div>

        <div className="prod-tabs" role="tablist">
          {visibleTabs.map((t) => {
            const Icon = t.icon
            return (
              <button key={t.id} role="tab" data-prod-tab={t.id} className={activeTab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                <Icon size={14} /> {t.name}
              </button>
            )
          })}
          <span className="prod-tabs-spacer" />
          <span className={`prod-confidence ${production.ruleConfidence === 'production' ? 'ok' : ''}`} title="工艺参数是否按实际设备标定">
            {production.ruleConfidence === 'production' ? '生产级工艺' : '参考工艺规则'}
          </span>
        </div>

        <div className="prod-body">
          {/* ───────────── 板件清单 ───────────── */}
          {activeTab === 'overview' && (
            <div className="prod-pane" data-pane="overview">
              <div className="prod-stats">
                <div className="stat-card"><span>板件</span><strong>{report.totals.panels}</strong><em>块</em></div>
                <div className="stat-card"><span>门板</span><strong>{report.totals.doors}</strong><em>扇</em></div>
                <div className="stat-card"><span>板材面积</span><strong>{(report.totals.areaMm2 / 1000000).toFixed(2)}</strong><em>㎡</em></div>
                <div className="stat-card"><span>封边总长</span><strong>{(report.totals.bandedLength / 1000).toFixed(2)}</strong><em>m</em></div>
                <div className="stat-card"><span>孔位/加工特征</span><strong>{report.totals.features}</strong><em>项</em></div>
                <div className="stat-card"><span>封边带种类</span><strong>{report.edgeSummary.length}</strong><em>种</em></div>
              </div>
              {report.warnings.length > 0 && (
                <div className="fit-errors warn-only prod-warn">
                  <div className="fit-title"><AlertTriangle size={14} /> 生产提示（{report.warnings.length}）</div>
                  <ul>{report.warnings.slice(0, 6).map((w, i) => <li key={i}>{w}</li>)}</ul>
                </div>
              )}
              <div className="prod-toolbar">
                <select value={cabFilter} onChange={(e) => setCabFilter(e.target.value)} aria-label="筛选柜体">
                  <option value="all">全部柜体（{cabinets.length}）</option>
                  {cabinets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <span className="prod-toolbar-spacer" />
                <button className="btn ghost small" onClick={() => exportProductionCSV(project, report)}><Download size={13} /> 开料清单 CSV</button>
                <button className="btn ghost small" onClick={() => exportEdgeBandCSV(project, report)}><Download size={13} /> 封边清单 CSV</button>
                <button className="btn ghost small" onClick={() => exportFeaturesCSV(project, report)}><Download size={13} /> 孔位清单 CSV</button>
              </div>
              <div className="prod-scroll">
                <table className="prod-table">
                  <thead>
                    <tr>
                      <th>柜体 / 部件</th><th>来源</th><th>板材规格</th><th>成品尺寸 (长×宽×厚)</th><th>开料尺寸</th><th>封边后尺寸</th><th>封边</th><th>面积㎡</th><th>孔位</th><th>备注</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredParts.map((p) => {
                      const banded = p.edges.filter((e) => e.banded)
                      return (
                        <tr key={`${p.cabinetId}:${p.id}`} className={currentPart?.id === p.id ? 'active' : ''} data-part-id={p.id}
                          onClick={() => { setPanelId(p.id); setSelectedFeatureId(null) }}>
                          <td><strong>{p.cabinetName}</strong><br /><small>{p.name}</small></td>
                          <td>{p.origin === 'door' ? '门板' : '板件'}{p.shape === 'polygon' && <span className="prod-tag">异形 · {p.pointCount}节点</span>}</td>
                          <td>{p.boardName}<br /><small>基材 {p.boardMaterial} · {p.finished.thickness}mm</small></td>
                          <td className="mono">{fmt(p.finished.length)} × {fmt(p.finished.width)} × {p.finished.thickness}</td>
                          <td className="mono">{fmt(p.cut.length)} × {fmt(p.cut.width)}</td>
                          <td className="mono">{fmt(p.afterEdge.length)} × {fmt(p.afterEdge.width)}</td>
                          <td>
                            <span className="edge-pills">
                              {EDGE_NAMES.filter((e) => banded.some((b) => b.edge === e)).map((e) => (
                                <i key={e} className="edge-pill" title={banded.find((b) => b.edge === e)?.bandName}>{EDGE_LABELS[e].slice(0, 1)}</i>
                              ))}
                              {!banded.length && <small>不封边</small>}
                            </span>
                          </td>
                          <td className="mono">{(p.area / 10000).toFixed(3)}</td>
                          <td>{p.features.length}</td>
                          <td>{p.warnings.length ? <span className="prod-warn-text">{p.warnings[0]}</span> : <span className="prod-ok-text">正常</span>}</td>
                        </tr>
                      )
                    })}
                    {!filteredParts.length && <tr><td colSpan={10} className="prod-empty">还没有板件：先在左侧添加柜体</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ───────────── 板材规格 ───────────── */}
          {activeTab === 'boards' && (
            <div className="prod-pane" data-pane="boards">
              <div className="prod-toolbar">
                <span className="prod-hint">板材规格与柜体结构参数独立管理；柜体板件按厚度自动匹配对应板材，也可在板件属性中指定。</span>
                <span className="prod-toolbar-spacer" />
                <button className="btn ghost small" onClick={addNewBoard}><Plus size={13} /> 添加自定义板材</button>
              </div>
              <div className="prod-toolbar">
                <span className="prod-hint">预设厚度：</span>
                {PRESET_BOARD_THICKNESSES.map((t) => (
                  <button key={t} className="btn ghost small" data-add-thickness={t} onClick={() => addPresetBoard(t)}><Plus size={11} /> {t}mm</button>
                ))}
              </div>
              <div className="prod-scroll">
                <div className="board-list">
                  {production.boards.map((b) => (
                    <div key={b.id} className={`board-card ${production.defaultBoardId === b.id ? 'default' : ''}`} data-board-id={b.id}>
                      <div className="board-card-head">
                        <label className="board-default" title="设为默认板材">
                          <input type="radio" name="default-board" checked={production.defaultBoardId === b.id} onChange={() => updateProduction({ defaultBoardId: b.id })} /> 默认
                        </label>
                        <input className="board-name" value={b.name} aria-label="板材名称" onChange={(e) => updateBoard(b.id, { name: e.target.value })} />
                        <span className="board-color" style={{ background: b.color }} />
                        <button className="icon-btn" title="删除板材" onClick={() => removeBoard(b.id)} disabled={production.boards.length <= 1}><Trash2 size={14} /></button>
                      </div>
                      <div className="board-fields">
                        <select value={b.material} aria-label="基材" onChange={(e) => updateBoard(b.id, { material: e.target.value })}>
                          {BOARD_MATERIALS.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <span className="pf-input"><input type="color" value={b.color} aria-label="板材颜色" onChange={(e) => updateBoard(b.id, { color: e.target.value })} /></span>
                        <Num label="厚度" value={b.thickness} suffix="mm" onChange={(v) => updateBoard(b.id, { thickness: v })} ariaLabel="板材厚度" />
                        <Num label="大板长" value={b.length} suffix="mm" onChange={(v) => updateBoard(b.id, { length: v })} ariaLabel="大板长度" />
                        <Num label="大板宽" value={b.width} suffix="mm" onChange={(v) => updateBoard(b.id, { width: v })} ariaLabel="大板宽度" />
                        <SelectField label="纹理方向" value={b.grainDir} ariaLabel="纹理方向" onChange={(v) => updateBoard(b.id, { grainDir: v as typeof b.grainDir })}
                          options={[{ value: 'none', label: '无方向' }, { value: 'length', label: '沿长度' }, { value: 'width', label: '沿宽度' }]} />
                        <SelectField label="默认封边" value={b.edgeBandId ?? ''} ariaLabel="默认封边" onChange={(v) => updateBoard(b.id, { edgeBandId: v || undefined })}
                          options={[{ value: '', label: '（不封边）' }, ...production.edgeBands.map((e) => ({ value: e.id, label: e.name }))]} />
                        <Num label="参考单价" value={b.pricePerSheet ?? 0} suffix="元/张" step={5} onChange={(v) => updateBoard(b.id, { pricePerSheet: v })} ariaLabel="板材参考单价" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ───────────── 封边设置（高级） ───────────── */}
          {activeTab === 'edges' && (
            <div className="prod-pane" data-pane="edges">
              <div className="prod-toolbar">
                <span className="prod-hint">封边材料库：不同边可选用不同封边带；下方可逐块板件设置四边封边（门板默认四边封边）。</span>
                <span className="prod-toolbar-spacer" />
                <button className="btn ghost small" onClick={addNewEdgeBand}><Plus size={13} /> 新增封边带</button>
                <button className="btn ghost small" onClick={() => exportEdgeBandCSV(project, report)}><Download size={13} /> 封边清单 CSV</button>
              </div>
              <div className="edgeband-list">
                {production.edgeBands.map((e) => (
                  <div key={e.id} className="edgeband-card" data-band-id={e.id}>
                    <input value={e.name} aria-label="封边带名称" onChange={(ev) => updateEdgeBand(e.id, { name: ev.target.value })} />
                    <select value={e.material} aria-label="封边材质" onChange={(ev) => updateEdgeBand(e.id, { material: ev.target.value })}>
                      {EDGE_BAND_MATERIALS.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <span className="pf-input"><input type="color" value={e.color ?? '#ece6da'} aria-label="封边颜色" onChange={(ev) => updateEdgeBand(e.id, { color: ev.target.value })} /></span>
                    <Num label="厚" value={e.thickness} step={0.1} suffix="mm" onChange={(v) => updateEdgeBand(e.id, { thickness: v })} ariaLabel="封边厚度" />
                    <Num label="宽" value={e.width} suffix="mm" onChange={(v) => updateEdgeBand(e.id, { width: v })} ariaLabel="封边宽度" />
                    <button className="icon-btn" title="删除封边带" onClick={() => removeEdgeBand(e.id)} disabled={production.edgeBands.length <= 1}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
              <div className="prod-scroll">
                <table className="prod-table edge-table">
                  <thead>
                    <tr><th>柜体 / 板件</th><th>{EDGE_LABELS.left}</th><th>{EDGE_LABELS.right}</th><th>{EDGE_LABELS.front}</th><th>{EDGE_LABELS.back}</th><th>封边总长</th></tr>
                  </thead>
                  <tbody>
                    {filteredParts.filter((p) => p.origin === 'panel').map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.cabinetName}</strong><br /><small>{p.name}</small></td>
                        {EDGE_NAMES.map((edge) => {
                          const cur = p.edges.find((e) => e.edge === edge)!
                          return (
                            <td key={edge}>
                              <select value={cur.banded ? cur.bandId ?? '' : ''} data-edge={`${p.id}:${edge}`} aria-label={`${p.name} ${EDGE_LABELS[edge]}封边`}
                                onChange={(e) => {
                                  const v = e.target.value
                                  const panel = cabinets.find((c) => c.id === p.cabinetId)?.panels.find((x) => x.id === p.id)
                                  if (!panel) return
                                  updatePanel(p.cabinetId, p.id, { edges: { ...(panel.edges ?? {}), [edge]: v === '' ? null : v } })
                                }}>
                                <option value="">不封边</option>
                                {production.edgeBands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                              </select>
                            </td>
                          )
                        })}
                        <td className="mono">{fmt(p.bandedLength)} mm</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="prod-edge-summary">
                <strong>封边汇总：</strong>
                {report.edgeSummary.map((s) => <span key={s.bandId} className="edge-sum-item">{s.name} · {(s.length / 1000).toFixed(2)}m（{s.count} 边）</span>)}
              </div>
            </div>
          )}

          {/* ───────────── 孔位与工艺（高级） ───────────── */}
          {activeTab === 'craft' && (
            <div className="prod-pane" data-pane="craft">
              <div className="prod-scroll craft-scroll">
                <section className="craft-section">
                  <h4>门板覆盖方式</h4>
                  <div className="cover-row">
                    {(Object.keys(DOOR_COVER_LABELS) as Array<keyof typeof DOOR_COVER_LABELS>).map((cover) => (
                      <button key={cover} type="button" data-cover={cover} className={production.doorCover === cover ? 'active' : ''} onClick={() => setDoorCover(cover)}>
                        {DOOR_COVER_LABELS[cover]}
                      </button>
                    ))}
                  </div>
                  <p className="prod-note">切换后自动重算全部柜体门板的宽度、高度、门缝位置与铰链数量参考（全盖盖住侧板/顶底板，半盖各盖一半，内嵌/平齐收在柜体内部）。</p>
                </section>
                <section className="craft-section">
                  <h4>板件连接方式</h4>
                  <div className="cover-row">
                    {(Object.keys(CONNECTION_LABELS) as Array<keyof typeof CONNECTION_LABELS>).map((c) => (
                      <button key={c} type="button" data-connection={c} className={production.connection === c ? 'active' : ''} onClick={() => updateProduction({ connection: c })}>
                        {CONNECTION_LABELS[c]}
                      </button>
                    ))}
                  </div>
                  <p className="prod-note">换连接方式后，侧板与顶底板/固定层板之间的连接孔（偏心件孔 / 木榫孔 / 螺丝孔 / 角码孔）会按新工艺重新计算。</p>
                </section>
                <section className="craft-section">
                  <h4>加工余量（mm）</h4>
                  <div className="pf-grid">
                    <Num label="开料余量（每边）" value={production.allowances.cut} step={0.5} onChange={(v) => updateProduction({ allowances: { ...production.allowances, cut: v } })} ariaLabel="开料余量" />
                    <Num label="封边补偿系数" value={production.allowances.edge} step={0.1} onChange={(v) => updateProduction({ allowances: { ...production.allowances, edge: v } })} ariaLabel="封边补偿系数" />
                    <Num label="开槽余量" value={production.allowances.groove} step={0.5} onChange={(v) => updateProduction({ allowances: { ...production.allowances, groove: v } })} ariaLabel="开槽余量" />
                    <Num label="铣型余量" value={production.allowances.milling} step={0.5} onChange={(v) => updateProduction({ allowances: { ...production.allowances, milling: v } })} ariaLabel="铣型余量" />
                    <Num label="安装间隙" value={production.allowances.install} step={0.5} onChange={(v) => updateProduction({ allowances: { ...production.allowances, install: v } })} ariaLabel="安装间隙" />
                  </div>
                  <p className="prod-note">成品尺寸 = 设计尺寸；开料尺寸 = 成品尺寸 − 封边厚补偿 + 2×开料余量；封边后尺寸 = 开料尺寸 + 封边厚。不同工艺应分别设置，不得全部套用同一余量。</p>
                </section>
                <section className="craft-section">
                  <h4>铰链规则</h4>
                  <div className="pf-grid">
                    <Num label="杯孔径" value={production.hinge.cupDiameter} step={0.5} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, cupDiameter: v } })} />
                    <Num label="杯孔深" value={production.hinge.cupDepth} step={0.5} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, cupDepth: v } })} />
                    <Num label="杯孔距边" value={production.hinge.edgeDistance} step={0.5} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, edgeDistance: v } })} />
                    <Num label="底座距前沿" value={production.hinge.plateOffset} step={1} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, plateOffset: v } })} />
                    <Num label="底座孔间距" value={production.hinge.holeSpacing} step={1} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, holeSpacing: v } })} />
                    <Num label="门板最小厚" value={production.hinge.minThickness} step={1} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, minThickness: v } })} />
                    <Num label="门板最大厚" value={production.hinge.maxThickness} step={1} suffix="mm" onChange={(v) => updateProduction({ hinge: { ...production.hinge, maxThickness: v } })} />
                  </div>
                </section>
                <section className="craft-section">
                  <h4>抽屉滑轨规则</h4>
                  <div className="pf-grid">
                    <Num label="孔径" value={production.slide.holeDiameter} step={0.5} suffix="mm" onChange={(v) => updateProduction({ slide: { ...production.slide, holeDiameter: v } })} />
                    <Num label="最前孔距前沿" value={production.slide.frontOffset} step={1} suffix="mm" onChange={(v) => updateProduction({ slide: { ...production.slide, frontOffset: v } })} />
                    <Num label="每侧孔数" value={production.slide.holesPerSide} step={1} onChange={(v) => updateProduction({ slide: { ...production.slide, holesPerSide: v } })} />
                    <Num label="孔间距" value={production.slide.spacing} step={1} suffix="mm" onChange={(v) => updateProduction({ slide: { ...production.slide, spacing: v } })} />
                    <Num label="最后孔距后沿" value={production.slide.rearOffset} step={1} suffix="mm" onChange={(v) => updateProduction({ slide: { ...production.slide, rearOffset: v } })} />
                  </div>
                </section>
                <section className="craft-section">
                  <h4>背板开槽</h4>
                  <label className="pf-check"><input type="checkbox" checked={production.backGroove.enabled} onChange={(e) => updateProduction({ backGroove: { ...production.backGroove, enabled: e.target.checked } })} /> 启用内嵌背板开槽</label>
                  <div className="pf-grid">
                    <Num label="槽宽" value={production.backGroove.width} step={0.5} suffix="mm" onChange={(v) => updateProduction({ backGroove: { ...production.backGroove, width: v } })} />
                    <Num label="槽深" value={production.backGroove.depth} step={0.5} suffix="mm" onChange={(v) => updateProduction({ backGroove: { ...production.backGroove, depth: v } })} />
                    <Num label="槽距后沿" value={production.backGroove.fromBack} step={0.5} suffix="mm" onChange={(v) => updateProduction({ backGroove: { ...production.backGroove, fromBack: v } })} />
                  </div>
                </section>
                <section className="craft-section">
                  <h4>层板销（32mm 系统）</h4>
                  <div className="pf-grid">
                    <Num label="孔径" value={production.shelfPin.diameter} step={0.5} suffix="mm" onChange={(v) => updateProduction({ shelfPin: { ...production.shelfPin, diameter: v } })} />
                    <Num label="孔深" value={production.shelfPin.depth} step={0.5} suffix="mm" onChange={(v) => updateProduction({ shelfPin: { ...production.shelfPin, depth: v } })} />
                    <Num label="系统孔距" value={production.shelfPin.pitch} step={1} suffix="mm" onChange={(v) => updateProduction({ shelfPin: { ...production.shelfPin, pitch: v } })} />
                    <Num label="距前沿" value={production.shelfPin.fromFront} step={1} suffix="mm" onChange={(v) => updateProduction({ shelfPin: { ...production.shelfPin, fromFront: v } })} />
                    <Num label="距后沿" value={production.shelfPin.fromBack} step={1} suffix="mm" onChange={(v) => updateProduction({ shelfPin: { ...production.shelfPin, fromBack: v } })} />
                  </div>
                </section>
                <section className="craft-section">
                  <h4>工艺数据可信度</h4>
                  <div className="confidence-row">
                    <span className={`prod-confidence ${production.ruleConfidence === 'production' ? 'ok' : ''}`}>
                      {production.ruleConfidence === 'production' ? <><CheckCircle2 size={13} /> 生产级（已按实际设备标定）</> : <><AlertTriangle size={13} /> 参考规则（未标定，不标记为生产级）</>}
                    </span>
                    {production.ruleConfidence === 'production'
                      ? <button className="btn ghost small" onClick={() => updateProduction({ ruleConfidence: 'reference' })}>改回参考规则</button>
                      : <button className="btn primary small" data-mark-production onClick={() => updateProduction({ ruleConfidence: 'production' })}>已按实际设备/工艺标定，标记为生产级</button>}
                  </div>
                  <p className="prod-note">没有明确工艺依据的参数不得标记为生产级；请先按实际板材、设备与封边工艺核对上方各项参数后再标记。</p>
                </section>
              </div>
            </div>
          )}

          {/* ───────────── 孔位编辑器（高级） ───────────── */}
          {activeTab === 'features' && (
            <div className="prod-pane" data-pane="features">
              <div className="prod-toolbar">
                <select value={currentPart?.id ?? ''} aria-label="选择板件" onChange={(e) => { setPanelId(e.target.value); setSelectedFeatureId(null) }}>
                  {allParts.map((p) => <option key={`${p.cabinetId}:${p.id}`} value={p.id}>{p.cabinetName} · {p.name}（{p.features.length}）</option>)}
                </select>
                <span className="prod-toolbar-spacer" />
                {currentPart && (
                  <>
                    <button className="btn ghost small" onClick={() => { resetFeatures(currentPart.id); setSelectedFeatureId(null) }}><RotateCcw size={13} /> 恢复规则特征</button>
                    <button className="btn ghost small" onClick={() => setTab('drawing')}><FileSpreadsheet size={13} /> 查看加工图纸</button>
                  </>
                )}
              </div>
              {currentPart ? (
                <div className="feature-layout">
                  <div className="feature-canvas" ref={drawingRef}>
                    {currentPart.features.length === 0 && <div className="prod-empty small">该板件暂无规则孔位，可在右侧添加自定义孔位</div>}
                    <PanelDrawing part={currentPart} mode="editor" selectedId={selectedFeatureId} onSelectFeature={setSelectedFeatureId} />
                  </div>
                  <div className="feature-side">
                    <div className="feature-side-head">
                      <strong>{currentPart.name}</strong>
                      <small>{fmt(currentPart.finished.length)} × {fmt(currentPart.finished.width)} × {currentPart.finished.thickness}mm · 特征 {currentPart.features.length} 项</small>
                    </div>
                    <div className="feature-list">
                      {currentPart.features.map((f) => {
                        const active = selectedFeatureId === f.id
                        const round = isRound(f)
                        return (
                          <div key={f.id} className={`feat-row ${active ? 'active' : ''}`} data-feature-id={f.id} onClick={() => setSelectedFeatureId(f.id)}>
                            <div className="feat-head">
                              <span className="feat-dot" style={{ background: FEATURE_COLORS[f.type] ?? '#111827' }} />
                              <strong>{MACHINING_TYPE_LABELS[f.type] ?? f.type}</strong>
                              <span className="feat-name">{f.name}</span>
                              {f.custom && <i className="prod-tag">自定义</i>}
                              <button className="icon-btn" title="删除该特征" data-remove-feature={f.id} onClick={(e) => { e.stopPropagation(); removeFeature(currentPart.id, f.id); showToast('已删除特征'); setTimeout(() => useStore.getState().showToast(null), 1500) }}><Trash2 size={13} /></button>
                            </div>
                            <div className="feat-fields">
                              <label>X<input type="number" value={n1(f.x)} step={1} onChange={(e) => featurePatch(f, { x: Number(e.target.value) })} /></label>
                              <label>Y<input type="number" value={n1(f.y)} step={1} onChange={(e) => featurePatch(f, { y: Number(e.target.value) })} /></label>
                              {round && (
                                <>
                                  <label>Ø<input type="number" value={f.diameter ?? 0} step={0.5} onChange={(e) => featurePatch(f, { diameter: Number(e.target.value) })} /></label>
                                  <label>深<input type="number" value={f.depth ?? 0} step={0.5} onChange={(e) => featurePatch(f, { depth: Number(e.target.value) })} /></label>
                                </>
                              )}
                              {!round && (
                                <>
                                  <label>长<input type="number" value={f.length ?? 0} step={1} onChange={(e) => featurePatch(f, { length: Number(e.target.value) })} /></label>
                                  <label>宽<input type="number" value={f.width ?? 0} step={0.5} onChange={(e) => featurePatch(f, { width: Number(e.target.value) })} /></label>
                                  <label>角<input type="number" value={f.angle ?? 0} step={1} onChange={(e) => featurePatch(f, { angle: Number(e.target.value) })} /></label>
                                  <label>深<input type="number" value={f.depth ?? 0} step={0.5} onChange={(e) => featurePatch(f, { depth: Number(e.target.value) })} /></label>
                                </>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    <div className="feat-add">
                      <div className="feat-add-title"><Plus size={13} /> 添加自定义孔位 / 特征</div>
                      <div className="feat-fields">
                        <label>类型
                          <select value={newFeature.type} aria-label="新特征类型" onChange={(e) => setNewFeature({ ...newFeature, type: e.target.value as MachiningType })}>
                            {FEATURE_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                        </label>
                        <label>名称<input value={newFeature.name} aria-label="新特征名称" onChange={(e) => setNewFeature({ ...newFeature, name: e.target.value })} /></label>
                        <label>X<input type="number" value={newFeature.x} aria-label="新特征X" onChange={(e) => setNewFeature({ ...newFeature, x: Number(e.target.value) })} /></label>
                        <label>Y<input type="number" value={newFeature.y} aria-label="新特征Y" onChange={(e) => setNewFeature({ ...newFeature, y: Number(e.target.value) })} /></label>
                        {ROUND_FEATURE_TYPES.includes(newFeature.type) ? (
                          <>
                            <label>Ø<input type="number" value={newFeature.diameter} step={0.5} aria-label="新特征直径" onChange={(e) => setNewFeature({ ...newFeature, diameter: Number(e.target.value) })} /></label>
                            <label>深<input type="number" value={newFeature.depth} step={0.5} aria-label="新特征深度" onChange={(e) => setNewFeature({ ...newFeature, depth: Number(e.target.value) })} /></label>
                          </>
                        ) : (
                          <>
                            <label>长<input type="number" value={newFeature.length} aria-label="新特征长度" onChange={(e) => setNewFeature({ ...newFeature, length: Number(e.target.value) })} /></label>
                            <label>宽<input type="number" value={newFeature.width} aria-label="新特征宽度" onChange={(e) => setNewFeature({ ...newFeature, width: Number(e.target.value) })} /></label>
                            <label>深<input type="number" value={newFeature.depth} aria-label="新特征深度" onChange={(e) => setNewFeature({ ...newFeature, depth: Number(e.target.value) })} /></label>
                          </>
                        )}
                      </div>
                      <button className="btn primary small" data-add-feature onClick={submitFeature}><Plus size={13} /> 添加特征</button>
                    </div>
                  </div>
                </div>
              ) : <div className="prod-empty">请先添加柜体</div>}
            </div>
          )}

          {/* ───────────── 排版工作台 ───────────── */}
          {activeTab === 'nesting' && (
            <div className="prod-pane" data-pane="nesting">
              <div className="nest-controls">
                <div className="pf-grid">
                  <SelectField label="排版板材" value={nestBoardId} ariaLabel="排版板材" onChange={setNestBoardId}
                    options={[{ value: 'all', label: '全部板材（按规格分组）' }, ...production.boards.map((b) => ({ value: b.id, label: `${b.name}（${b.length}×${b.width}）` }))]} />
                  <Num label="锯缝宽度" value={production.sheet.kerf} step={0.5} suffix="mm" ariaLabel="锯缝宽度" onChange={(v) => updateProduction({ sheet: { ...production.sheet, kerf: v } })} />
                  <Num label="板件间距" value={production.sheet.spacing} step={0.5} suffix="mm" ariaLabel="板件间距" onChange={(v) => updateProduction({ sheet: { ...production.sheet, spacing: v } })} />
                  <Num label="四边修边" value={production.sheet.trim} step={1} suffix="mm" ariaLabel="修边量" onChange={(v) => updateProduction({ sheet: { ...production.sheet, trim: v } })} />
                  <label className="pf-check"><input type="checkbox" checked={production.sheet.allowRotate} onChange={(e) => updateProduction({ sheet: { ...production.sheet, allowRotate: e.target.checked } })} /> 允许板件旋转 90°</label>
                  <label className="pf-check"><input type="checkbox" checked={production.sheet.respectGrain} onChange={(e) => updateProduction({ sheet: { ...production.sheet, respectGrain: e.target.checked } })} /> 纹理方向限制</label>
                </div>
                <div className="nest-actions">
                  <button className="btn primary" data-run-nesting onClick={runNesting} disabled={nestBusy}><LayoutGrid size={15} /> {nestBusy ? '排版中…' : '开始排版'}</button>
                  {nestResult && <button className="btn ghost small" onClick={() => exportNestingCSV(project, nestResult)}><Download size={13} /> 排版清单 CSV</button>}
                  <span className="prod-hint">使用开料尺寸下料；超出大板的板件自动拆分为拼接板并标注。板件按真实二维矩形（MaxRects）排布，非随机排列。</span>
                </div>
              </div>
              {nestResult && (
                <div className="nest-result" ref={nestRef}>
                  <div className="prod-stats">
                    <div className="stat-card"><span>大板数量</span><strong>{nestResult.totals.sheetCount}</strong><em>张</em></div>
                    <div className="stat-card"><span>综合利用率</span><strong>{(nestResult.totals.utilization * 100).toFixed(1)}</strong><em>%</em></div>
                    <div className="stat-card"><span>板件净面积</span><strong>{(nestResult.totals.itemArea / 1000000).toFixed(2)}</strong><em>㎡</em></div>
                    <div className="stat-card"><span>大板总面积</span><strong>{(nestResult.totals.sheetArea / 1000000).toFixed(2)}</strong><em>㎡</em></div>
                    <div className="stat-card"><span>材料成本估算</span><strong>{nestResult.totals.cost.toFixed(0)}</strong><em>元</em></div>
                    <div className="stat-card"><span>未排版</span><strong>{nestResult.totals.unplaced}</strong><em>件</em></div>
                  </div>
                  {nestedAt && <div className="prod-note">排版时间：{new Date(nestedAt).toLocaleTimeString()}（修改参数或板件后请重新排版）</div>}
                  <div className="nest-groups">
                    {nestResult.groups.map((g) => (
                      <div key={g.boardId} className="nest-group" data-nest-board={g.boardId}>
                        <div className="nest-group-head">
                          <strong>{g.boardName}</strong>
                          <span>{g.result.sheetCount} 张 · 利用率 {(g.result.utilization * 100).toFixed(1)}% · 成本 {g.cost.toFixed(0)} 元{g.pricePerSheet ? `（${g.pricePerSheet} 元/张）` : ''}</span>
                        </div>
                        <div className="nest-sheets">
                          {g.result.sheets.map((s) => (
                            <div key={s.index} className="nest-sheet-card">
                              <div className="nest-sheet-head">第 {s.index + 1} 张 · {s.sheetLength}×{s.sheetWidth} · 利用率 {(s.utilization * 100).toFixed(1)}%</div>
                              <svg className="nest-sheet-svg" viewBox={`0 0 ${s.sheetLength} ${s.sheetWidth}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`第 ${s.index + 1} 张排版图`}>
                                <rect x={0} y={0} width={s.sheetLength} height={s.sheetWidth} fill="#faf7f2" stroke="#9ca3af" strokeWidth={6} />
                                {s.placements.map((p, i) => (
                                  <g key={p.itemId} data-placement={p.itemId}>
                                    <rect x={p.x} y={p.y} width={p.width} height={p.height} fill={p.rotated ? '#bfdbfe' : '#c7e3c1'} stroke="#374151" strokeWidth={3} />
                                    {p.width > 220 && p.height > 70 && (
                                      <>
                                        <text x={p.x + p.width / 2} y={p.y + p.height / 2 - (p.height > 120 ? 12 : 0)} textAnchor="middle" fontSize={Math.min(52, Math.max(26, p.width / 14))} fill="#1f2937">{p.label ?? p.itemId}</text>
                                        {p.height > 120 && <text x={p.x + p.width / 2} y={p.y + p.height / 2 + 40} textAnchor="middle" fontSize={30} fill="#4b5563">{fmt(p.width)}×{fmt(p.height)}</text>}
                                      </>
                                    )}
                                    <text x={p.x + 10} y={p.y + p.height - 10} fontSize={26} fill="#6b7280">#{i + 1}</text>
                                  </g>
                                ))}
                                {s.offcuts.slice(0, 3).map((o, i) => (
                                  <rect key={i} x={o.x} y={o.y} width={o.width} height={o.height} fill="none" stroke="#f59e0b" strokeWidth={4} strokeDasharray="24 14" />
                                ))}
                              </svg>
                              {s.offcuts.length > 0 && (
                                <div className="nest-offcuts">剩余料：{s.offcuts.slice(0, 3).map((o) => `${Math.round(o.width)}×${Math.round(o.height)}`).join('、')}</div>
                              )}
                            </div>
                          ))}
                          {g.result.unplaced.length > 0 && (
                            <div className="fit-errors warn-only nest-unplaced">
                              <div className="fit-title"><AlertTriangle size={14} /> 未排版板件（{g.result.unplaced.length}）</div>
                              <ul>{g.result.unplaced.map((u) => <li key={u.id}>{u.label ?? u.id}（{fmt(u.width)}×{fmt(u.height)}）</li>)}</ul>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ───────────── 加工图纸（高级） ───────────── */}
          {activeTab === 'drawing' && (
            <div className="prod-pane" data-pane="drawing">
              <div className="prod-toolbar">
                <select value={currentPart?.id ?? ''} aria-label="图纸板件" onChange={(e) => { setPanelId(e.target.value); setSelectedFeatureId(null) }}>
                  {allParts.map((p) => <option key={`${p.cabinetId}:${p.id}`} value={p.id}>{p.cabinetName} · {p.name}</option>)}
                </select>
                <span className="prod-toolbar-spacer" />
                {currentPart && <button className="btn ghost small" onClick={exportDrawingSvg}><Download size={13} /> 导出加工图 SVG</button>}
              </div>
              {currentPart ? (
                <div className="drawing-wrap">
                  <div className="drawing-canvas" ref={drawingRef}>
                    <PanelDrawing part={currentPart} mode="drawing" />
                  </div>
                  <div className="drawing-info">
                    <div className="drawing-info-grid">
                      <div><span>成品尺寸</span><strong>{fmt(currentPart.finished.length)} × {fmt(currentPart.finished.width)} × {currentPart.finished.thickness} mm</strong></div>
                      <div><span>开料尺寸</span><strong>{fmt(currentPart.cut.length)} × {fmt(currentPart.cut.width)} mm</strong></div>
                      <div><span>封边后尺寸</span><strong>{fmt(currentPart.afterEdge.length)} × {fmt(currentPart.afterEdge.width)} mm</strong></div>
                      <div><span>板材</span><strong>{currentPart.boardName}</strong></div>
                      <div><span>封边</span><strong>{currentPart.edges.filter((e) => e.banded).map((e) => `${EDGE_LABELS[e.edge]}·${e.bandName}`).join('；') || '无'}</strong></div>
                      <div><span>封边总长</span><strong>{fmt(currentPart.bandedLength)} mm</strong></div>
                      <div><span>面积</span><strong>{(currentPart.area / 10000).toFixed(3)} ㎡</strong></div>
                      <div><span>轮廓</span><strong>{currentPart.shape === 'polygon' ? `异形 · ${currentPart.pointCount} 节点` : '矩形'}</strong></div>
                    </div>
                    {currentPart.polygon && currentPart.polygon.length >= 3 && (
                      <div className="polygon-coords">
                        <strong>异形轮廓坐标（相对正面左下角，mm）：</strong>
                        <div>{currentPart.polygon.map(([u, v], i) => `P${i + 1}(${fmt(u)}, ${fmt(v)})`).join('  ')}</div>
                      </div>
                    )}
                    {currentPart.arc && (
                      <div className="polygon-coords" data-part-arc>
                        <strong>弧形参数：</strong>
                        <div>弦长 {fmt(currentPart.arc.chord)} mm · 弧高 {fmt(currentPart.arc.bulge)} mm · 半径 {fmt(currentPart.arc.radius)} mm · 弧长 {fmt(currentPart.arc.arcLength)} mm{currentPart.arc.concave ? ' · 内凹' : ' · 外凸'}</div>
                      </div>
                    )}
                    {currentPart.bend && (
                      <div className="polygon-coords" data-part-bend>
                        <strong>弯曲展开参数：</strong>
                        <div>展开尺寸 {fmt(currentPart.bend.arcLength)} × {fmt(currentPart.bend.height)} mm · 分 {currentPart.bend.segments} 段弯曲 · 每段弧长 {fmt(currentPart.bend.step)} mm · 每段折弯角 {fmt(currentPart.bend.bendAngleDeg)}° · 半径 {fmt(currentPart.bend.radius)} mm · 弧高 {fmt(currentPart.bend.bulge)} mm · 弦长 {fmt(currentPart.bend.chord)} mm · {currentPart.bend.direction === 'in' ? '内凹' : '外凸'}</div>
                        <BendDiagram bend={currentPart.bend} />
                      </div>
                    )}
                    {currentPart.openings && currentPart.openings.length > 0 && (
                      <div className="polygon-coords" data-part-openings={currentPart.openings.length}>
                        <strong>门板开口 / 镂空（{currentPart.openings.length} 处 · 总面积 {fmt(currentPart.openingArea ?? 0)} mm²）：</strong>
                        {currentPart.openings.map((o) => (
                          <div key={o.id} data-part-opening={o.id}>
                            {o.name}（{o.kind === 'circle' ? '圆形开孔' : o.kind === 'rect' ? '矩形开孔' : '随轮廓镂空'} · {o.fill === 'glass' ? '镶嵌玻璃' : o.fill === 'same' ? '同色衬板' : '通透镂空'}）：中心({fmt(o.cx)}, {fmt(o.cy)}){o.kind === 'circle' ? ` · 半径 ${fmt(o.r ?? 0)} mm` : o.kind === 'rect' ? ` · 宽 ${fmt(o.w ?? 0)} × 高 ${fmt(o.h ?? 0)} mm${o.corner ? ` · 圆角 ${fmt(o.corner)} mm` : ''}` : ` · 四周内缩 ${fmt(o.r ?? 0)} mm${o.corner ? ` · 圆角 ${fmt(o.corner)} mm` : ''}`} · 面积 {fmt(o.area)} mm² · 周长 {fmt(o.perimeter)} mm · 轮廓 {o.polygon?.length ?? 0} 节点
                          </div>
                        ))}
                        {currentPart.openings.some((o) => o.polygon?.length) && (
                          <div>开口坐标（正面左下角）：{currentPart.openings.map((o) => o.polygon?.length ? `${o.name}=[${o.polygon.map(([u, v]) => `(${fmt(u)},${fmt(v)})`).join(' ')}]` : '').filter(Boolean).join('；')}</div>
                        )}
                      </div>
                    )}
                    {currentPart.contour && (
                      <div className="polygon-coords" data-part-contour-edges>
                        <strong>轮廓几何（{currentPart.contour.vertices.length} 节点 · {currentPart.contour.edges.length} 边 · 曲线边 {currentPart.contour.curveCount} 条 · 周长 {fmt(currentPart.contour.perimeter)} mm）：</strong>
                        {currentPart.contour.edges.map((e) => (
                          <div key={e.index}>
                            边{e.index + 1}（{fmt(e.from[0])},{fmt(e.from[1])} → {fmt(e.to[0])},{fmt(e.to[1])}）：{e.type === 'line' ? '直线' : e.type === 'arc' ? '圆弧' : '曲线'} 长={fmt(e.length)} 方向角={fmt(e.angle)}°{e.type === 'arc' ? ` 弧高=${fmt(e.bulge ?? 0)} 半径=${fmt(e.radius ?? 0)} 圆心角=${fmt((e.sweep ?? 0) * 180 / Math.PI)}°` : ''}{e.type === 'curve' ? ` 控制点偏移=(${fmt(e.ctrl?.[0] ?? 0)}, ${fmt(e.ctrl?.[1] ?? 0)})` : ''}
                          </div>
                        ))}
                        <div>节点内角：{currentPart.contour.vertices.map((v) => `P${v.index + 1}(${fmt(v.x)},${fmt(v.y)}) ${fmt(v.interior)}°${v.convex ? '' : '凹'}`).join('  ')}</div>
                        {currentPart.contour.hasSelfIntersection && <div style={{ color: '#ff8080' }}>警告：轮廓存在自相交，请回到异形轮廓编辑器修正</div>}
                      </div>
                    )}
                    {currentPart.manualReason && <div className="prod-note warn" data-part-manual-reason><AlertTriangle size={13} /> 需人工调整：{currentPart.manualReason}</div>}
                    {currentPart.needsManual && <div className="prod-note warn"><AlertTriangle size={13} /> 该板件为异形/特殊结构，请按完整轮廓加工；非常规连接请进入高级编辑模式人工确认。</div>}
                    <div className="prod-scroll feature-schedule">
                      <table className="prod-table">
                        <thead><tr><th>#</th><th>类型</th><th>名称</th><th>X</th><th>Y</th><th>尺寸 / 深度</th><th>来源</th></tr></thead>
                        <tbody>
                          {currentPart.features.map((f, i) => (
                            <tr key={f.id} data-schedule-feature={f.id}>
                              <td>{i + 1}</td>
                              <td>{MACHINING_TYPE_LABELS[f.type] ?? f.type}</td>
                              <td>{f.name}</td>
                              <td className="mono">{fmt(f.x)}</td>
                              <td className="mono">{fmt(f.y)}</td>
                              <td className="mono">
                                {isRound(f) ? `Ø${fmt(f.diameter ?? 0)} 深${fmt(f.depth ?? 0)}` : `长${fmt(f.length ?? 0)} 宽${fmt(f.width ?? 0)} 角${fmt(f.angle ?? 0)}° 深${fmt(f.depth ?? 0)}`}
                              </td>
                              <td>{f.custom ? '自定义' : '规则生成'}</td>
                            </tr>
                          ))}
                          {!currentPart.features.length && <tr><td colSpan={7} className="prod-empty">暂无加工特征</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : <div className="prod-empty">请先添加柜体</div>}
            </div>
          )}
        </div>
        <div className="prod-foot">
          <span><CheckCircle2 size={13} /> 所有计算均在本地完成 · 当前共 {report.parts.length} 个生产部件、{report.totals.features} 项加工特征</span>
          <span className="prod-tabs-spacer" />
          <span className="prod-hint">参考工艺规则，实际生产前请按设备/板材复核（高级模式可标定为生产级）</span>
        </div>
      </div>
    </div>
  )
}
