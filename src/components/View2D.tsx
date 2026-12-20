import { useMemo, useRef } from 'react'
import type { Cabinet, Panel, ViewMode } from '../types'
import { outlineBounds } from '../engine/geometry'
import { findMaterial } from '../data/materials'
import { useStore } from '../store/useStore'

interface Props { view: Exclude<ViewMode, '3d'> }

const KIND_COLOR: Record<string, string> = {
  leftSide: '#d9b98c', rightSide: '#d9b98c', top: '#c9a878', bottom: '#c9a878',
  back: '#b8a68c', fixedShelf: '#e0c9a4', adjustableShelf: '#e8d6b4', divider: '#d0b38b',
  door: '#9fb6c9', drawerFront: '#a8bccb', drawerSide: '#d9c4a4', drawerBottom: '#e3d1b2',
  toeKick: '#8a8f96', filler: '#cfcfcf', edgePanel: '#d9b98c',
}

function Dim({ x1, y1, x2, y2, label, vertical = false }: { x1: number; y1: number; x2: number; y2: number; label: string; vertical?: boolean }) {
  const midX = (x1 + x2) / 2
  const midY = (y1 + y2) / 2
  return (
    <g className="dim">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      <line x1={x1 - 4} y1={y1 - 4} x2={x1 + 4} y2={y1 + 4} />
      <line x1={x2 - 4} y1={y2 - 4} x2={x2 + 4} y2={y2 + 4} />
      <rect x={midX - 25} y={midY - 9} width={50} height={18} rx={3} className="dim-label-bg" />
      <text x={midX} y={midY + 4} textAnchor="middle" className="dim-label">{label}</text>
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
    }
    return { minX, minY, maxX, maxY }
  }, [project, view])

  const W = Math.max(400, bounds.maxX - bounds.minX)
  const H = Math.max(400, bounds.maxY - bounds.minY)
  const pad = 40
  const toSvg = (x: number, y: number) => [x - bounds.minX + pad, y - bounds.minY + pad] as const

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
                {view === 'structure' && r.w > 55 && r.h > 16 && <text x={rx + r.w / 2} y={ry + r.h / 2 + 4} textAnchor="middle" fontSize="11" fill="#3a3a3a">{p.name}</text>}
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
            return <g key={d.id} onClick={(e) => { e.stopPropagation(); selectCabinet(c.id); selectPart({ kind: 'door', id: d.id }) }}>
              <rect x={rx} y={ry} width={w} height={d.size[1]} fill={findMaterial(project.materials, d.materialId).color} stroke="#2f7de1" strokeWidth={1} opacity={0.82} />
              <line x1={rx} y1={ry + d.size[1] / 2} x2={rx + w} y2={ry + d.size[1] / 2} stroke="#7c8794" strokeWidth="0.6" />
              <text x={rx + w / 2} y={ry + 14} textAnchor="middle" fontSize="10" fill="#33506e">门{i + 1}</text>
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
                {view === 'structure' && rw > 70 && <text x={rx + 4} y={ry + 13} fontSize="10" fill="#3f5b74">{h.name}</text>}
              </g>
            )
          })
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
                  <Dim x1={ox} y1={oy + c.height + 22} x2={ox + c.width} y2={oy + c.height + 22} label={`${c.width} mm`} />
                  <Dim x1={ox - 22} y1={oy} x2={ox - 22} y2={oy + c.height} label={`${c.height} mm`} vertical />
                </g>
              )}
              {isSelected && view === 'top' && (
                <g>
                  <Dim x1={ox} y1={toSvg(c.position[0], c.position[2] + c.depth)[1] + 26} x2={ox + c.width} y2={toSvg(c.position[0], c.position[2] + c.depth)[1] + 26} label={`${c.width} mm`} />
                </g>
              )}
              <text x={ox + 4} y={oy - 10} fontSize="13" fontWeight="600" fill="#2c3e50">{c.name}</text>
            </g>
          )
        })}
      </svg>
      <div className="viewport-badge light">2D {view === 'front' ? '正视图' : view === 'side' ? '侧视图' : view === 'top' ? '俯视图' : view === 'structure' ? '内部结构图' : '柜体轮廓图'}</div>
      <div className="viewport-help light">点击选择零件{view === 'outline' ? ' · 拖动蓝色节点修改轮廓' : ''}</div>
    </div>
  )
}
