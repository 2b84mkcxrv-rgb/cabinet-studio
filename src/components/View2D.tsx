import { useMemo, useRef } from 'react'
import type { Annotation, Cabinet, Panel, Vec3, ViewMode } from '../types'
import { outlineBounds } from '../engine/geometry'
import { annotationText, charWidthEm, resolveAnnotation, wrapAnnotationText } from '../engine/annotations'
import { findMaterial } from '../data/materials'
import { useStore } from '../store/useStore'

interface Props { view: Exclude<ViewMode, '3d'> }

const KIND_COLOR: Record<string, string> = {
  leftSide: '#d9b98c', rightSide: '#d9b98c', top: '#c9a878', bottom: '#c9a878',
  back: '#b8a68c', fixedShelf: '#e0c9a4', adjustableShelf: '#e8d6b4', divider: '#d0b38b',
  door: '#9fb6c9', drawerFront: '#a8bccb', drawerSide: '#d9c4a4', drawerBottom: '#e3d1b2',
  toeKick: '#8a8f96', filler: '#cfcfcf', edgePanel: '#d9b98c',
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

export function View2D({ view }: Props) {
  const project = useStore((s) => s.project)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const selectCabinet = useStore((s) => s.selectCabinet)
  const selectPart = useStore((s) => s.selectPart)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const settings = project?.settings
  const svgRef = useRef<SVGSVGElement>(null)
  const dragVertex = useRef<number | null>(null)

  const bounds = useMemo(() => {
    if (!project || project.cabinets.length === 0) return { minX: -200, minY: -200, maxX: 2000, maxY: 2600 }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const c of project.cabinets) {
      const ox = view === 'side' ? c.position[2] : c.position[0]
      const ow = view === 'front' ? c.width : view === 'side' ? c.depth : c.width
      const oh = view === 'top' ? c.depth : c.height
      minX = Math.min(minX, ox - 100)
      maxX = Math.max(maxX, ox + ow + 100)
      minY = Math.min(minY, c.position[1] - 100)
      maxY = Math.max(maxY, c.position[1] + oh + 100)
      // 文字说明可能放在柜体外部，纳入图幅范围避免被裁掉
      for (const a of c.annotations ?? []) {
        if (!a.visible) continue
        const p = resolveAnnotation(c, a).position
        const ax = view === 'side' ? c.position[2] + p[2] : c.position[0] + p[0]
        const ay = view === 'top' || view === 'outline' ? c.position[2] + p[2] : c.position[1] + (c.height - p[1])
        minX = Math.min(minX, ax - 420)
        maxX = Math.max(maxX, ax + 420)
        minY = Math.min(minY, ay - 170)
        maxY = Math.max(maxY, ay + 170)
      }
    }
    return { minX, minY, maxX, maxY }
  }, [project, view])

  const W = Math.max(400, bounds.maxX - bounds.minX)
  const H = Math.max(400, bounds.maxY - bounds.minY)
  const pad = 40
  const toSvg = (x: number, y: number) => [x - bounds.minX + pad, y - bounds.minY + pad] as const
  // 图纸内文字 / 标注统一按图幅缩放，避免在毫米坐标系里过小看不清
  const fs = Math.min(64, Math.max(26, Math.max(W, H) / 55))

  const onVertexMove = (c: Cabinet, index: number, e: React.PointerEvent<SVGCircleElement>) => {
    if (!svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const scale = Math.max(W + pad * 2, H + pad * 2) / Math.max(rect.width, rect.height)
    const sx = (e.clientX - rect.left) * scale
    const sy = (e.clientY - rect.top) * scale
    const x = sx + bounds.minX - pad
    const z = sy + bounds.minY - pad
    const next = c.outline.map((p, i) => (i === index ? ([Math.max(0, x), Math.max(0, z)] as [number, number]) : p))
    updateCabinet(c.id, { outline: next, shape: 'custom' })
    dragVertex.current = index
  }

  if (!project) return null
  const grid = settings?.gridVisible !== false ? 50 : 0

  return (
    <div className="viewport-inner">
      <svg id="view2d-svg" ref={svgRef} className="view2d-svg" viewBox={`0 0 ${W + pad * 2} ${H + pad * 2}`} preserveAspectRatio="xMidYMid meet"
        onPointerUp={() => { dragVertex.current = null }}>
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
          const [ox, oy] = toSvg(view === 'side' ? c.position[2] : c.position[0], view === 'top' ? c.position[2] : c.position[1])
          const isSelected = selectedCabinetId === c.id
          const drawPart = (p: Panel, key: string) => {
            const r = panelRect(p, view as 'front' | 'side' | 'top', c)
            const [x, y] = toSvg(ox + r.x - (view === 'side' ? c.position[2] : c.position[0]) + (view === 'side' ? c.position[2] : c.position[0]) - (view === 'side' ? c.position[2] : c.position[0]), oy + r.y - (view === 'top' ? c.position[2] : c.position[1]))
            const sxp = (view === 'front' ? c.position[0] : view === 'side' ? c.position[2] : c.position[0])
            const syp = (view === 'top' ? c.position[2] : c.position[1])
            const [rx, ry] = toSvg(sxp + r.x, syp + r.y)
            const color = view === 'structure' ? (KIND_COLOR[p.kind] ?? '#ddd') : findMaterial(project.materials, p.materialId).color
            const isSel = selection?.id === p.id
            return (
              <g key={key} onClick={(e) => { e.stopPropagation(); selectCabinet(c.id); selectPart({ kind: 'panel', id: p.id }) }} className="svg-part">
                <rect x={rx} y={ry} width={r.w} height={r.h} fill={color} stroke={isSel ? '#2f7de1' : '#8b939d'} strokeWidth={isSel ? 2 : 0.7} opacity={p.visible ? 1 : 0.25} />
                {view === 'structure' && r.w > fs * 7 && r.h > fs * 1.7 && <text x={rx + r.w / 2} y={ry + r.h / 2 + fs * 0.26} textAnchor="middle" fontSize={fs * 0.72} fill="#3a3a3a">{p.name}</text>}
              </g>
            )
          }
          const doorRects = c.doors.map((d, i) => {
            const sxp = (view === 'front' ? c.position[0] : view === 'side' ? c.position[2] : c.position[0])
            const syp = (view === 'top' ? c.position[2] : c.position[1])
            const w = view === 'side' ? d.size[2] : d.size[0]
            const x = view === 'side' ? d.position[2] - w / 2 : d.position[0] - w / 2
            const y = c.height - (d.position[1] + d.size[1] / 2)
            const [rx, ry] = toSvg(sxp + x, syp + y)
            const dm = findMaterial(project.materials, d.materialId)
            // 实心门板不透明显示，保证 2D 颜色与所选颜色一致；玻璃门按材质透明度透出内部结构
            const doorOpacity = dm.opacity < 1 ? Math.max(0.35, dm.opacity + 0.25) : 1
            const isSel = selection?.kind === 'door' && selection.id === d.id
            return <g key={d.id} onClick={(e) => { e.stopPropagation(); selectCabinet(c.id); selectPart({ kind: 'door', id: d.id }) }}>
              <rect x={rx} y={ry} width={w} height={d.size[1]} fill={dm.color} stroke={isSel ? '#2f7de1' : (dm.opacity < 1 ? '#2f7de1' : '#6f7b88')} strokeWidth={isSel ? 2 : 1} opacity={doorOpacity} />
              <line x1={rx} y1={ry + d.size[1] / 2} x2={rx + w} y2={ry + d.size[1] / 2} stroke="#7c8794" strokeWidth="0.6" />
              <text x={rx + w / 2} y={ry + fs * 1.05} textAnchor="middle" fontSize={fs * 0.78} fill="#33506e">门{i + 1}</text>
            </g>
          })
          const hwRects = c.hardware.map((h) => {
            const sxp = view === 'side' ? c.position[2] : c.position[0]
            const syp = view === 'top' ? c.position[2] : c.position[1]
            const rw = view === 'side' ? h.size[2] : h.size[0]
            const rh = view === 'top' ? h.size[2] : h.size[1]
            const x = view === 'side' ? h.position[2] - rw / 2 : h.position[0] - rw / 2
            const y = view === 'top' ? h.position[2] - rh / 2 : c.height - (h.position[1] + h.size[1] / 2)
            const [rx, ry] = toSvg(sxp + x, syp + y)
            const isSel = selection?.id === h.id
            return (
              <g key={h.id} onClick={(e) => { e.stopPropagation(); selectCabinet(c.id); selectPart({ kind: 'hardware', id: h.id }) }} className="svg-part">
                <rect x={rx} y={ry} width={Math.max(6, rw)} height={Math.max(6, rh)} fill="none"
                  stroke={isSel ? '#d9534f' : '#5b6b7b'} strokeWidth={isSel ? 2.2 : 1} strokeDasharray="5 3" opacity={h.visible ? 0.9 : 0.3} />
                {view === 'structure' && rw > fs * 7 && <text x={rx + fs * 0.28} y={ry + fs * 0.9} fontSize={fs * 0.66} fill="#3f5b74">{h.name}</text>}
              </g>
            )
          })
          // 文字说明：按当前视图投影到图纸坐标，显示标签、关联引线与锚点
          const projectAnnotation = (p: Vec3): readonly [number, number] => {
            if (view === 'front' || view === 'structure') return toSvg(c.position[0] + p[0], c.position[1] + (c.height - p[1]))
            if (view === 'side') return toSvg(c.position[2] + p[2], c.position[1] + (c.height - p[1]))
            return toSvg(c.position[0] + p[0], c.position[2] + p[2])
          }
          const drawAnnotation = (a: Annotation) => {
            if (!a.visible) return null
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
              <g key={a.id} className="annotation" data-annotation-id={a.id} style={{ cursor: 'pointer' }}
                onClick={(e) => { e.stopPropagation(); selectCabinet(c.id); selectPart({ kind: 'annotation', id: a.id }) }}>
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
          return (
            <g key={c.id} onClick={() => selectCabinet(c.id)}>
              {c.panels.filter((p) => view !== 'top' || p.extrudeAxis === 'y' || p.kind === 'bottom' || p.kind === 'top').map((p, i) => drawPart(p, p.id + i))}
              {view === 'outline' && (
                <g>
                  <polygon points={c.outline.map(([x, z]) => toSvg(c.position[0] + x, c.position[2] + z).join(',')).join(' ')}
                    fill="#dce9f7" fillOpacity="0.5" stroke="#2f7de1" strokeWidth="1.5" />
                  {c.outline.map(([x, z], i) => {
                    const [vx, vy] = toSvg(c.position[0] + x, c.position[2] + z)
                    return <circle key={i} cx={vx} cy={vy} r={6} fill="#2f7de1" stroke="#fff" strokeWidth="2" className="outline-vertex"
                      onPointerDown={(e) => { e.stopPropagation(); onVertexMove(c, i, e) }}
                      onPointerMove={(e) => { if (dragVertex.current === i) onVertexMove(c, i, e) }} />
                  })}
                </g>
              )}
              {view !== 'top' && view !== 'outline' && doorRects}
              {view !== 'outline' && hwRects}
              {isSelected && settings?.dimensionsVisible !== false && view === 'front' && (
                <g>
                  <Dim fs={fs} x1={ox} y1={oy + c.height + fs * 0.6} x2={ox + c.width} y2={oy + c.height + fs * 0.6} label={`${c.width} mm`} />
                  <Dim fs={fs} x1={ox - fs * 0.6} y1={oy} x2={ox - fs * 0.6} y2={oy + c.height} label={`${c.height} mm`} vertical />
                </g>
              )}
              {isSelected && view === 'top' && (
                <g>
                  <Dim fs={fs} x1={ox} y1={toSvg(c.position[0], c.position[2] + c.depth)[1] + fs * 0.7} x2={ox + c.width} y2={toSvg(c.position[0], c.position[2] + c.depth)[1] + fs * 0.7} label={`${c.width} mm`} />
                </g>
              )}
              {(c.annotations ?? []).map(drawAnnotation)}
              <text x={ox + fs * 0.1} y={oy - fs * 0.4} fontSize={fs * 1.05} fontWeight={600} fill="#2c3e50">{c.name}</text>
            </g>
          )
        })}
      </svg>
      <div className="viewport-badge light">2D {view === 'front' ? '正视图' : view === 'side' ? '侧视图' : view === 'top' ? '俯视图' : view === 'structure' ? '内部结构图' : '柜体轮廓图'}</div>
      <div className="viewport-help light">点击选择零件或文字说明{view === 'outline' ? ' · 拖动蓝色节点修改轮廓' : ''}</div>
    </div>
  )
}
