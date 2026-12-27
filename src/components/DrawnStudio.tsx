import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Eraser, PencilRuler, Redo2, Undo2, X } from 'lucide-react'
import type { DrawnStructure, DrawnUnit, Vec2 } from '../types'
import {
  CAT_BRUSHES, DRAWN_KIND_LABEL, DRAWN_MODE_LABEL, METAL_BRUSHES, classifyDrawnStroke, cloneDrawn, drawnUnitMeasure,
  type DrawnBrush, type DrawnKind, type DrawnMode,
} from '../engine/drawn'
import { uid } from '../data/factory'
import { useStore } from '../store/useStore'

const VW = 780
const VH = 560
const PAD = 38
const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * 手绘结构工坊：用鼠标 / 手写笔 / 触屏直接画金属置衣架或猫爬架——
 * 金属架：竖线 = 立柱、横线 = 网格层板，选「挂衣杆」画笔横线 = 挂衣杆（自动配托臂 / 两端支架）；
 * 猫爬架：竖线 = 剑麻柱、横线 = 跳台、画圈 = 猫窝、斜线 = 爬梯、圆弧 = 吊床、跳桥画笔横线 = 跳桥（落地柱自动配底座）。
 * 每一笔实时显示笔迹，松手自动识别并落到画布；点「生成成品」后成为真实可继续拖动 / 改尺寸 / 删除的柜体与五金。
 */
export function DrawnStudio() {
  const project = useStore((s) => s.project)
  const editingId = useStore((s) => s.drawnCabinetId)
  const closeDrawn = useStore((s) => s.closeDrawn)
  const commitDrawn = useStore((s) => s.commitDrawn)

  const editing = useMemo(() => {
    if (!editingId) return undefined
    return project?.cabinets.find((c) => c.id === editingId && c.drawn)
  }, [editingId, project])
  const initial: DrawnStructure = useMemo(
    () => (editing?.drawn ? cloneDrawn(editing.drawn) : { mode: 'metal', width: 1800, height: 2400, depth: 600, units: [], postSize: 35, shelfDepth: 450 }),
    [editing],
  )

  const [mode, setMode] = useState<DrawnMode>(initial.mode)
  const [name, setName] = useState(editing?.name ?? '')
  const [W, setW] = useState(initial.width)
  const [H, setH] = useState(initial.height)
  const [D, setD] = useState(initial.depth)
  const [postSize, setPostSize] = useState(initial.postSize ?? (initial.mode === 'metal' ? 35 : 80))
  const [shelfDepth, setShelfDepth] = useState(initial.shelfDepth ?? 450)
  const [platformSize, setPlatformSize] = useState(initial.platformSize ?? 420)
  const [brush, setBrush] = useState<DrawnBrush>('auto')
  const [units, setUnitsState] = useState<DrawnUnit[]>(initial.units)
  const unitsRef = useRef(units)
  const [past, setPast] = useState<DrawnUnit[][]>([])
  const [future, setFuture] = useState<DrawnUnit[][]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [live, setLive] = useState<Vec2[]>([])
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const drawing = useRef(false)
  const rawRef = useRef<Vec2[]>([])
  const svgRef = useRef<SVGSVGElement | null>(null)

  const setUnits = (next: DrawnUnit[]) => {
    unitsRef.current = next
    setUnitsState(next)
  }
  const pushUnits = (next: DrawnUnit[]) => {
    const prev = unitsRef.current
    setPast((p) => [...p.slice(-49), prev])
    setFuture([])
    setUnits(next)
  }
  const undo = () => {
    if (!past.length) return
    const prev = past[past.length - 1]
    setPast(past.slice(0, -1))
    setFuture([units, ...future].slice(0, 50))
    setUnits(prev)
    setSelectedId((id) => (id && prev.some((u) => u.id === id) ? id : null))
  }
  const redo = () => {
    if (!future.length) return
    const next = future[0]
    setFuture(future.slice(1))
    setPast([...past.slice(-49), units])
    setUnits(next)
  }
  const removeUnit = (id: string) => {
    pushUnits(unitsRef.current.filter((u) => u.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  const scale = Math.min((VW - PAD * 2) / Math.max(50, W), (VH - PAD * 2) / Math.max(50, H))
  const ox = (VW - W * scale) / 2
  const oy = (VH - H * scale) / 2
  const SX = (x: number) => ox + x * scale
  const SY = (y: number) => oy + (H - y) * scale
  const toWorld = (clientX: number, clientY: number): Vec2 => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return [0, 0]
    const vx = ((clientX - rect.left) / rect.width) * VW
    const vy = ((clientY - rect.top) / rect.height) * VH
    return [(vx - ox) / scale, H - (vy - oy) / scale]
  }

  const switchMode = (m: DrawnMode) => {
    if (m === mode || editing) return
    setMode(m)
    setBrush('auto')
    setSelectedId(null)
    setLive([])
    setPast([])
    setFuture([])
    setUnits([])
    if (m === 'metal') {
      setW(1800); setH(2400); setD(600); setPostSize(35); setShelfDepth(450)
    } else {
      setW(1200); setH(2200); setD(700); setPostSize(80); setPlatformSize(420)
    }
    setMessage({ ok: true, text: `已切换到「${DRAWN_MODE_LABEL[m]}」：在空白画布上按住拖动开始画` })
  }

  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    svgRef.current?.setPointerCapture(e.pointerId)
    const p = toWorld(e.clientX, e.clientY)
    drawing.current = true
    rawRef.current = [p]
    setLive([p])
    setMessage(null)
  }
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return
    const p = toWorld(e.clientX, e.clientY)
    const raw = rawRef.current
    const last = raw[raw.length - 1]
    const minDist = Math.max(1.2, 2.2 / scale)
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < minDist) return
    raw.push(p)
    setLive(raw.slice())
  }
  const up = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return
    drawing.current = false
    try { svgRef.current?.releasePointerCapture(e.pointerId) } catch { /* 忽略 */ }
    const raw = rawRef.current
    rawRef.current = []
    setLive([])
    if (raw.length < 2) {
      setMessage({ ok: false, text: '笔迹太短：请按住并拖动一段距离（至少几厘米）再松手' })
      return
    }
    const outcome = classifyDrawnStroke(mode, brush, raw, W, H)
    setMessage({ ok: outcome.ok, text: outcome.message })
    if (outcome.unit) {
      const unit: DrawnUnit = { id: uid(), ...outcome.unit }
      pushUnits([...unitsRef.current, unit])
      setSelectedId(unit.id)
    }
  }

  const applySize = (key: 'W' | 'H' | 'D', v: number) => {
    const val = clampN(Math.round(Number.isFinite(v) ? v : 0), key === 'D' ? 150 : 400, key === 'D' ? 1600 : 6000)
    if (key === 'W') setW(val)
    else if (key === 'H') setH(val)
    else setD(val)
  }

  const onCommit = () => {
    if (!units.length) {
      setMessage({ ok: false, text: '画布还是空的：先用笔触画几笔（竖线立柱 / 横线层板，或柱子 / 跳台），再点「生成成品」' })
      return
    }
    const drawn: DrawnStructure = {
      mode, width: W, height: H, depth: D,
      units: units.map((u) => ({ ...u })),
      ...(mode === 'metal' ? { postSize, shelfDepth } : { postSize, platformSize }),
    }
    commitDrawn({ cabinetId: editingId ?? null, drawn, name })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')
      if (e.key === 'Escape') { e.preventDefault(); closeDrawn(); return }
      if (typing) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault()
        removeUnit(selectedId)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo(); else undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const preview = live.length >= 6 ? classifyDrawnStroke(mode, brush, live, W, H) : null
  // 实时笔迹标签：已画多长 + 距画布顶部/底部（全部按画布 mm 比例换算，相对柜体/架子实际尺寸）
  const liveChip = live.length > 1 ? (() => {
    const a = live[0], b = live[live.length - 1]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const ys = live.map((p) => clampN(p[1], 0, H))
    const top = Math.max(0, H - Math.max(...ys))
    const bottom = Math.max(0, Math.min(...ys))
    const text = `长 ${Math.round(len)} · 上 ${Math.round(top)} · 下 ${Math.round(bottom)}`
    const w = Array.from(text).reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 12.4 : 7.2), 0) + 16
    const lx = SX(clampN(b[0], 0, W)), ly = SY(clampN(b[1], 0, H))
    return { text, w, x: clampN(lx - w / 2, 4, VW - w - 4), y: clampN(ly - 34, 4, VH - 26) }
  })() : null
  const brushes = mode === 'metal' ? METAL_BRUSHES : CAT_BRUSHES
  const brushMeta = brushes.find((b) => b.id === brush) ?? brushes[0]
  const ps = postSize

  /* ------------------------------ 2D 结构绘制 ------------------------------ */
  const selBox = (u: DrawnUnit) => {
    const x1 = SX(Math.min(u.x1, u.x2)), x2 = SX(Math.max(u.x1, u.x2))
    const yTop = SY(Math.max(u.y1, u.y2)), yBot = SY(Math.min(u.y1, u.y2))
    const padPx = Math.max(9, (ps * scale) / 2 + 4)
    return { x: x1 - padPx, y: yTop - padPx, w: x2 - x1 + padPx * 2, h: yBot - yTop + padPx * 2 }
  }

  const renderUnit = (u: DrawnUnit, opts: { key?: string; preview?: boolean } = {}) => {
    const selected = !opts.preview && selectedId === u.id
    const x1 = SX(Math.min(u.x1, u.x2)), x2 = SX(Math.max(u.x1, u.x2))
    const yTop = SY(Math.max(u.y1, u.y2)), yBot = SY(Math.min(u.y1, u.y2))
    const midX = (x1 + x2) / 2
    const midY = (yTop + yBot) / 2
    const wPx = Math.max(3, x2 - x1)
    const hPx = Math.max(3, yBot - yTop)
    const kind: DrawnKind = u.kind
    let shape: React.ReactNode = null
    switch (kind) {
      case 'upright': {
        const postW = Math.max(6, ps * scale)
        const ticks = Math.max(3, Math.min(14, Math.round(hPx / 26)))
        shape = (
          <g>
            <rect x={midX - postW / 2} y={yTop} width={postW} height={hPx} rx={2} className="ds-u-metal" />
            {Array.from({ length: ticks }, (_, i) => (
              <line key={i} x1={midX - postW / 2 + 2} x2={midX + postW / 2 - 2} y1={yTop + ((i + 1) * hPx) / (ticks + 1)} y2={yTop + ((i + 1) * hPx) / (ticks + 1)} className="ds-u-slot" />
            ))}
            {Math.min(u.y1, u.y2) <= 80 && <rect x={midX - postW / 2 - 4} y={yBot - 5} width={postW + 8} height={5} rx={1} className="ds-u-metal" />}
          </g>
        )
        break
      }
      case 'shelf': {
        const th = Math.max(6, 22 * scale)
        shape = (
          <g>
            <rect x={x1} y={midY - th / 2} width={wPx} height={th} className="ds-u-shelf" />
            <line x1={x1} x2={x2} y1={midY - th / 2} y2={midY - th / 2} className="ds-u-shelf-top" />
          </g>
        )
        break
      }
      case 'rod': {
        shape = (
          <g>
            <line x1={x1 + 4} x2={x2 - 4} y1={midY} y2={midY} className="ds-u-rod" />
            <circle cx={x1 + 4} cy={midY} r={4} className="ds-u-rod-end" />
            <circle cx={x2 - 4} cy={midY} r={4} className="ds-u-rod-end" />
            <rect x={x1} y={midY + 4} width={8} height={12} rx={1.5} className="ds-u-metal" />
            <rect x={x2 - 8} y={midY + 4} width={8} height={12} rx={1.5} className="ds-u-metal" />
          </g>
        )
        break
      }
      case 'post': {
        const postW = Math.max(8, ps * scale)
        shape = (
          <g>
            <rect x={midX - postW / 2} y={yTop} width={postW} height={hPx} rx={postW * 0.28} className="ds-u-post" />
            <rect x={midX - postW / 2} y={yTop} width={postW} height={hPx} rx={postW * 0.28} fill="url(#ds-sisal)" />
            {Math.min(u.y1, u.y2) <= 80 && (
              <rect x={midX - Math.max(postW * 0.95, 14)} y={yBot - 7} width={Math.max(postW * 1.9, 28)} height={7} rx={2} className="ds-u-wood" />
            )}
          </g>
        )
        break
      }
      case 'platform': {
        const th = Math.max(6, 26 * scale)
        shape = (
          <g>
            <rect x={x1} y={midY - th / 2} width={wPx} height={th} rx={2} className="ds-u-wood" />
            <line x1={x1 + 2} x2={x2 - 2} y1={midY - th / 2 + 2} y2={midY - th / 2 + 2} className="ds-u-wood-hi" />
          </g>
        )
        break
      }
      case 'house': {
        const r = Math.min(14, hPx * 0.2, wPx * 0.2)
        shape = (
          <g>
            <rect x={x1} y={yTop} width={wPx} height={hPx} rx={4} className="ds-u-wood" />
            <rect x={x1 - 3} y={yTop - 3} width={wPx + 6} height={6} rx={2} className="ds-u-wood-hi2" />
            <circle cx={midX} cy={yBot - hPx * 0.32} r={r} className="ds-u-hole" />
          </g>
        )
        break
      }
      case 'ladder': {
        const p1 = { x: SX(u.x1), y: SY(u.y1) }
        const p2 = { x: SX(u.x2), y: SY(u.y2) }
        const dx = p2.x - p1.x, dy = p2.y - p1.y
        const len = Math.max(1, Math.hypot(dx, dy))
        const halfW = Math.max(8, (u.w ?? 180) * scale) / 2
        const nx = -dy / len, ny = dx / len
        const rungs = Math.max(3, Math.round(len / 22))
        shape = (
          <g>
            <line x1={p1.x + nx * halfW} y1={p1.y + ny * halfW} x2={p2.x + nx * halfW} y2={p2.y + ny * halfW} className="ds-u-ladder-rail" />
            <line x1={p1.x - nx * halfW} y1={p1.y - ny * halfW} x2={p2.x - nx * halfW} y2={p2.y - ny * halfW} className="ds-u-ladder-rail" />
            {Array.from({ length: rungs }, (_, i) => {
              const t = (i + 1) / (rungs + 1)
              const cx = p1.x + dx * t, cy = p1.y + dy * t
              return <line key={i} x1={cx + nx * halfW} y1={cy + ny * halfW} x2={cx - nx * halfW} y2={cy - ny * halfW} className="ds-u-ladder-rung" />
            })}
          </g>
        )
        break
      }
      case 'hammock': {
        const sag = Math.max(10, Math.min(26, hPx * 0.5 + 12))
        shape = (
          <g>
            <path d={`M ${x1} ${midY} Q ${midX} ${midY + sag * 2} ${x2} ${midY}`} className="ds-u-hammock" />
            <line x1={x1} x2={x2} y1={midY} y2={midY} className="ds-u-hammock-rope" />
          </g>
        )
        break
      }
      case 'bridge': {
        const th = Math.max(5, 24 * scale)
        shape = (
          <g>
            <rect x={x1} y={midY - th / 2} width={wPx} height={th} rx={2} className="ds-u-wood" />
            <line x1={x1} x2={x2} y1={midY - th / 2 - 4} y2={midY - th / 2 - 4} className="ds-u-ladder-rail" />
          </g>
        )
        break
      }
    }
    return (
      <g
        key={opts.key ?? (opts.preview ? 'preview' : u.id)}
        className={`ds-unit ${selected ? 'selected' : ''} ${opts.preview ? 'preview' : ''}`}
        data-drawn-unit={opts.preview ? undefined : kind}
        data-drawn-unit-id={opts.preview ? undefined : u.id}
        onPointerDown={opts.preview ? undefined : (e) => { e.stopPropagation(); setSelectedId(u.id) }}
      >
        {shape}
        {selected && <rect {...(({ x, y, w, h }) => ({ x, y, width: w, height: h }))(selBox(u))} className="ds-sel-box" />}
      </g>
    )
  }

  const gridStep = W > 2400 ? 200 : 100
  const gridLines: React.ReactNode[] = []
  for (let gx = gridStep; gx < W; gx += gridStep) {
    gridLines.push(<line key={`gx${gx}`} x1={SX(gx)} x2={SX(gx)} y1={SY(0)} y2={SY(H)} className="ds-grid" />)
  }
  for (let gy = gridStep; gy < H; gy += gridStep) {
    gridLines.push(<line key={`gy${gy}`} x1={SX(0)} x2={SX(W)} y1={SY(gy)} y2={SY(gy)} className="ds-grid" />)
  }

  return (
    <div className="ds-overlay" data-drawn-studio>
      <div className="ds-card">
        <div className="ds-head">
          <strong><PencilRuler size={16} /> 手绘结构工坊 · 画一笔自动成架</strong>
          <div className="ds-mode-tabs" role="group" aria-label="结构类型">
            {(['metal', 'cat'] as DrawnMode[]).map((m) => (
              <button
                key={m}
                type="button"
                data-drawn-mode={m}
                className={mode === m ? 'active' : ''}
                disabled={!!editing && mode !== m}
                title={editing && mode !== m ? '当前正在编辑已有手绘结构，不能切换类型（可新建后再画另一种）' : undefined}
                onClick={() => switchMode(m)}
              >
                {m === 'metal' ? '金属架置衣区' : '猫爬架'}
              </button>
            ))}
          </div>
          <span className="ds-head-meta">
            {editing ? `正在编辑：${editing.name}` : `新建 · ${DRAWN_MODE_LABEL[mode]}`}
          </span>
          <button className="icon-btn" data-drawn-close onClick={closeDrawn} title="关闭"><X size={16} /></button>
        </div>
        <div className="ds-body">
          <div className="ds-left">
            <div className="ds-brushes" role="group" aria-label="画笔">
              {brushes.map((b) => (
                <button key={b.id} type="button" data-drawn-brush={b.id} className={brush === b.id ? 'active' : ''} title={b.hint} onClick={() => setBrush(b.id)}>
                  {b.label}
                </button>
              ))}
              <span className="ds-brush-hint">{brushMeta.hint}</span>
            </div>
            <svg
              ref={svgRef}
              className="ds-svg"
              viewBox={`0 0 ${VW} ${VH}`}
              data-drawn-canvas
              data-drawn-brush-active={brush}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              style={{ touchAction: 'none' }}
            >
              <defs>
                <pattern id="ds-mesh" width="8" height="8" patternUnits="userSpaceOnUse">
                  <path d="M0 0H8M0 0V8" stroke="#94a3b8" strokeWidth="0.9" />
                </pattern>
                <pattern id="ds-sisal" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
                  <line x1="0" y1="0" x2="0" y2="7" stroke="#a9855a" strokeWidth="1.1" opacity="0.55" />
                </pattern>
              </defs>
              <rect x="0" y="0" width={VW} height={VH} className="ds-bg" />
              {/* 模拟墙面 + 地面 */}
              <rect x={SX(0)} y={SY(H)} width={W * scale} height={H * scale} className="ds-wall" />
              {gridLines}
              <line x1={SX(0)} x2={SX(W)} y1={SY(0)} y2={SY(0)} className="ds-floor" />
              <text x={SX(0)} y={SY(0) + 24} className="ds-dim">{`宽 ${Math.round(W)} mm →`}</text>
              <text x={SX(0) - 12} y={SY(H) + 4} className="ds-dim" textAnchor="end" transform={`rotate(-90 ${SX(0) - 12} ${SY(H) + 4})`}>{`高 ${Math.round(H)} mm →`}</text>
              {units.map((u) => renderUnit(u))}
              {preview?.ok && preview.unit && renderUnit({ id: 'preview', ...preview.unit }, { preview: true })}
              {live.length > 1 && (
                <polyline
                  points={live.map((p) => `${SX(clampN(p[0], 0, W))},${SY(clampN(p[1], 0, H))}`).join(' ')}
                  className="ds-live"
                  data-drawn-live
                />
              )}
              {liveChip && (
                <g data-drawn-live-len pointerEvents="none">
                  <rect x={liveChip.x} y={liveChip.y} width={liveChip.w} height={22} rx={6} fill="#1b1611" opacity={0.92} />
                  <text x={liveChip.x + liveChip.w / 2} y={liveChip.y + 15} textAnchor="middle" fontSize={12} fill="#ffd791" fontWeight={600} style={{ fontFamily: 'inherit' }}>{liveChip.text}</text>
                </g>
              )}
            </svg>
            <div className={`ds-msg ${message ? (message.ok ? 'ok' : 'bad') : ''}`} data-drawn-message>
              {message ? message.text : (mode === 'metal'
                ? '在画布上按住拖动：竖着画 → 通天立柱 / 壁挂槽轨；横着画 → 网格层板（选「挂衣杆」画笔横画 → 挂衣杆）'
                : '在画布上按住拖动：竖着画 → 剑麻柱；横着画 → 跳台；画一圈 → 猫窝；斜着画 → 爬梯；画弧 → 吊床')}
            </div>
          </div>
          <div className="ds-right">
            <div className="ds-section-title">画布与自动匹配参数</div>
            <div className="ds-grid2">
              <label className="ds-field"><span>画布宽</span><input type="number" data-drawn-w value={W} min={400} max={6000} step={50} onChange={(e) => applySize('W', Number(e.target.value))} /><em>mm</em></label>
              <label className="ds-field"><span>画布高</span><input type="number" data-drawn-h value={H} min={400} max={6000} step={50} onChange={(e) => applySize('H', Number(e.target.value))} /><em>mm</em></label>
              <label className="ds-field"><span>深度</span><input type="number" data-drawn-d value={D} min={150} max={1600} step={10} onChange={(e) => applySize('D', Number(e.target.value))} /><em>mm</em></label>
              <label className="ds-field"><span>{mode === 'metal' ? '立柱截面' : '柱子直径'}</span><input type="number" data-drawn-post value={postSize} min={mode === 'metal' ? 16 : 30} max={mode === 'metal' ? 100 : 200} step={5} onChange={(e) => setPostSize(clampN(Math.round(Number(e.target.value) || 0), mode === 'metal' ? 16 : 30, mode === 'metal' ? 100 : 200))} /><em>mm</em></label>
              {mode === 'metal' ? (
                <label className="ds-field"><span>层板/杆深</span><input type="number" data-drawn-shelf-depth value={shelfDepth} min={100} max={Math.max(120, D - 10)} step={10} onChange={(e) => setShelfDepth(clampN(Math.round(Number(e.target.value) || 0), 100, Math.max(120, D - 10)))} /><em>mm</em></label>
              ) : (
                <label className="ds-field"><span>跳台默认深</span><input type="number" data-drawn-platform-size value={platformSize} min={140} max={Math.max(160, D - 10)} step={10} onChange={(e) => setPlatformSize(clampN(Math.round(Number(e.target.value) || 0), 140, Math.max(160, D - 10)))} /><em>mm</em></label>
              )}
              <label className="ds-field ds-field-wide"><span>名称（可选）</span><input type="text" data-drawn-name value={name} placeholder={mode === 'metal' ? '如：主卧金属置衣架' : '如：客厅猫爬架'} onChange={(e) => setName(e.target.value)} /></label>
            </div>
            <div className="ds-section-title">笔触部件清单（{units.length}）</div>
            {units.length === 0 ? (
              <div className="ds-empty">还没有笔触部件：在左侧画布空白处按住画一笔，松手即自动识别为标准部件。</div>
            ) : (
              <div className="ds-list">
                {units.map((u, i) => (
                  <div
                    key={u.id}
                    className={`ds-row ${selectedId === u.id ? 'on' : ''}`}
                    data-drawn-unit-row={i}
                    data-drawn-unit-kind={u.kind}
                    onClick={() => setSelectedId(u.id)}
                  >
                    <span className="ds-row-idx">{i + 1}</span>
                    <span className="ds-row-name">{DRAWN_KIND_LABEL[u.kind]}</span>
                    <span className="ds-row-meta">{drawnUnitMeasure(u)}</span>
                    <button type="button" className="ds-row-del" data-drawn-unit-del={i} title="删除该部件" onClick={(e) => { e.stopPropagation(); removeUnit(u.id) }}><X size={12} /></button>
                  </div>
                ))}
              </div>
            )}
            <ul className="ds-notes">
              {mode === 'metal' ? (
                <>
                  <li>竖线 = 立柱（落到底面自动用通天立柱，悬空自动用壁挂槽轨）；横线 = 网格层板，自动在立柱处配层板托 + 固定托臂，没有立柱时配在两端。</li>
                  <li>选「挂衣杆」画笔横画 = 挂衣杆，两端自动配挂衣杆支架。</li>
                </>
              ) : (
                <>
                  <li>竖线 = 剑麻柱（落到底面自动配底座）；横线 = 跳台；画一圈 = 猫窝；斜线 = 爬梯（按倾角摆放）；画弧 = 吊床；「跳桥」画笔横画 = 跳桥。</li>
                  <li>柱子直径 / 跳台深度等按上方参数自动匹配，生成后还可在属性面板逐个改尺寸。</li>
                </>
              )}
              <li>生成后在三维视图可点选任意部件：用「移动」拖到任意位置、「旋转」转向、右侧属性面板改尺寸/材质，或删除。</li>
            </ul>
          </div>
        </div>
        <div className="ds-foot">
          <button className="btn outline small" data-drawn-undo disabled={!past.length} onClick={undo}><Undo2 size={13} /> 撤销</button>
          <button className="btn outline small" data-drawn-redo disabled={!future.length} onClick={redo}><Redo2 size={13} /> 重做</button>
          <button className="btn outline small" data-drawn-remove disabled={!selectedId} onClick={() => selectedId && removeUnit(selectedId)}><X size={13} /> 删除选中</button>
          <button className="btn outline small" data-drawn-clear disabled={!units.length} onClick={() => { pushUnits([]); setSelectedId(null); setMessage({ ok: true, text: '已清空画布，可撤销恢复' }) }}><Eraser size={13} /> 清空画布</button>
          <span className="ds-foot-tip">支持鼠标 / 手写笔 / 触屏；Ctrl+Z 撤销，Del 删除选中部件</span>
          <button className="btn outline" data-drawn-cancel onClick={closeDrawn}>取消</button>
          <button className="btn primary" data-drawn-commit disabled={!units.length} onClick={onCommit}>
            <Check size={14} /> {editing ? '保存修改' : '生成成品'}
          </button>
        </div>
      </div>
    </div>
  )
}
