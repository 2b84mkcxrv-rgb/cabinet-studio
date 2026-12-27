import { useMemo, useRef, useState } from 'react'
import { Check, CircleDot, PencilLine, RotateCcw, Scissors, X } from 'lucide-react'
import type { Vec2, Vec3 } from '../types'
import { applyBoardCut, planBoardCut, type BoardCutPlan } from '../engine/boardcut'
import { recognizeStroke } from '../engine/strokeRec'
import { uid } from '../data/factory'
import { useStore } from '../store/useStore'

const VW = 600
const VH = 420
const CX = VW / 2
const CY = VH / 2

/**
 * 板件笔触编辑：双击板件（或属性面板按钮）进入。
 * 在板件正面上直接用鼠标/手写笔/触屏画一笔：
 * - 画首尾相接的一圈 → 自动识别为整圆 → 主板开圆孔 + 切下圆片；
 * - 画贯穿板件一边到另一边的直线或圆弧 → 自动识别并切分为两块；
 * 自动列出分块，勾选保留 / 取消丢弃，应用后写入真实可继续编辑的板件。
 */
export function BoardCutEditor() {
  const target = useStore((s) => s.boardCut)
  const project = useStore((s) => s.project)
  const closeBoardCut = useStore((s) => s.closeBoardCut)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const updatePanel = useStore((s) => s.updatePanel)
  const showToast = useStore((s) => s.showToast)
  const cabinet = project?.cabinets.find((c) => c.id === target?.cabinetId) ?? null
  const panel = cabinet?.panels.find((p) => p.id === target?.panelId) ?? null

  const [raw, setRaw] = useState<Vec2[]>([])
  const [live, setLive] = useState<Vec2[]>([])
  const [plan, setPlan] = useState<BoardCutPlan | null>(null)
  const [keep, setKeep] = useState<boolean[]>([])
  const [tool, setTool] = useState<'stroke' | 'select'>('stroke')
  const drawing = useRef(false)
  const svgRef = useRef<SVGSVGElement | null>(null)

  const dims = useMemo(() => {
    if (!panel) return null
    const s = panel.size
    const thin = s[2] <= s[0] && s[2] <= s[1] ? 2 : s[0] <= s[1] ? 0 : 1
    const w = thin === 2 ? s[0] : thin === 0 ? s[1] : s[0]
    const h = thin === 2 ? s[1] : thin === 0 ? s[2] : s[2]
    // UV 平面尺寸与 boardcut.boardFaceOf 保持一致
    const uvW = thin === 2 ? s[0] : thin === 0 ? s[2] : s[0]
    const uvH = thin === 2 ? s[1] : thin === 0 ? s[1] : s[2]
    void w; void h
    const pad = 26
    const scale = Math.min((VW - pad * 2) / Math.max(1, uvW), (VH - pad * 2) / Math.max(1, uvH))
    return { uvW, uvH, scale }
  }, [panel])

  if (!target || !cabinet || !panel || !dims) return null
  const toScreen = (u: number, v: number): Vec2 => [CX + u * dims.scale, CY - v * dims.scale]
  const toUV = (clientX: number, clientY: number): Vec2 => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return [0, 0]
    const sx = ((clientX - rect.left) / rect.width) * VW
    const sy = ((clientY - rect.top) / rect.height) * VH
    return [Math.round(((sx - CX) / dims.scale) * 10) / 10, Math.round(((CY - sy) / dims.scale) * 10) / 10]
  }

  const resetPlan = () => { setPlan(null); setKeep([]); setRaw([]); setLive([]) }

  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool !== 'stroke') return
    e.preventDefault()
    svgRef.current?.setPointerCapture(e.pointerId)
    const p = toUV(e.clientX, e.clientY)
    drawing.current = true
    setRaw([p]); setLive([p]); setPlan(null); setKeep([])
  }
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return
    const p = toUV(e.clientX, e.clientY)
    setLive((prev) => {
      const last = prev[prev.length - 1]
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 6) return prev
      return [...prev, p]
    })
  }
  const up = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing.current) return
    drawing.current = false
    try { svgRef.current?.releasePointerCapture(e.pointerId) } catch { /* 忽略 */ }
    const pts = live.length >= 2 ? live : raw
    setRaw(pts); setLive([])
    if (pts.length < 2) { setPlan({ ok: false, message: '笔迹太短，请重新画一笔（至少画 4cm）', pieces: [] }); return }
    const p = planBoardCut(panel, pts)
    setPlan(p)
    setKeep(p.pieces.map((x) => x.defaultKeep))
    if (p.ok) setTool('select')
  }

  const apply = () => {
    if (!plan?.ok) return
    const res = applyBoardCut(cabinet, panel.id, plan, keep, uid)
    if (!res) { showToast('分块应用失败，请重试'); return }
    updateCabinet(cabinet.id, { panels: res.cabinet.panels, removedIds: res.cabinet.removedIds })
    const keptCount = res.created.length
    useStore.getState().selectPart(keptCount ? { kind: 'panel', id: res.created[0].id } : null)
    const totalPieces = plan.pieces.length
    showToast(keptCount
      ? `已按笔触分块：保留 ${keptCount}/${totalPieces} 块${res.removedCount === 0 ? '（全部保留：整体已变为多块独立板件）' : ` · 丢弃 ${res.removedCount} 块`}（原 ${panel.name} 已${res.removedId ? '替换为手动板件' : '更新'}）`
      : `已丢弃整块 ${panel.name}`)
    closeBoardCut()
  }

  const recKindLabel = plan?.recKind === 'line' ? '标准直线' : plan?.recKind === 'arc' ? '标准圆弧' : plan?.recKind === 'circle' ? '整圆' : '未识别'
  const liveRec = live.length > 6 ? recognizeStroke(live) : null
  // 实时笔迹长度与上下距离（板件真实 mm，相对板件外形尺寸）
  const liveInfo = live.length > 1 ? (() => {
    const a = live[0], b = live[live.length - 1]
    const ys = live.map((p) => p[1])
    return {
      len: Math.hypot(b[0] - a[0], b[1] - a[1]),
      top: Math.max(0, dims.uvH / 2 - Math.max(...ys)),
      bottom: Math.max(0, Math.min(...ys) + dims.uvH / 2),
    }
  })() : null

  return (
    <div className="bc-overlay" data-board-cut-editor>
      <div className="bc-card">
        <div className="bc-head">
          <strong><PencilLine size={16} /> 板件笔触编辑 · {panel.name}</strong>
          <span className="bc-dim">板件正面 {Math.round(dims.uvW)} × {Math.round(dims.uvH)} mm · 厚 {panel.size[Math.min(2, panel.size.findIndex((v) => v === Math.min(...panel.size)))] ?? panel.thickness} mm</span>
          <button className="icon-btn" data-bc-close onClick={closeBoardCut} title="关闭"><X size={16} /></button>
        </div>
        <div className="bc-body">
          <div className="bc-left">
            <div className="bc-tools">
              <button className={`btn small ${tool === 'stroke' ? 'primary' : 'outline'}`} data-bc-tool="stroke" onClick={() => { setTool('stroke'); resetPlan() }}><PencilLine size={13} /> 笔触画线</button>
              <button className={`btn small ${tool === 'select' ? 'primary' : 'outline'}`} data-bc-tool="select" onClick={() => setTool('select')}><Check size={13} /> 查看分块</button>
              <button className="btn small outline" data-bc-reset onClick={resetPlan}><RotateCcw size={13} /> 重画</button>
              <span className="bc-tip">画整圆 = 圆孔+圆片；画贯穿直线/圆弧 = 切成两块（不要求点节点）</span>
            </div>
            <svg
              ref={svgRef}
              className="bc-svg"
              viewBox={`0 0 ${VW} ${VH}`}
              data-bc-canvas
              data-bc-tool={tool}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              <rect x="0" y="0" width={VW} height={VH} className="bc-bg" />
              {/* 板件外形 */}
              <rect
                x={CX - (dims.uvW * dims.scale) / 2}
                y={CY - (dims.uvH * dims.scale) / 2}
                width={dims.uvW * dims.scale}
                height={dims.uvH * dims.scale}
                className="bc-board"
              />
              <line x1={CX} y1={12} x2={CX} y2={VH - 12} className="bc-axis" />
              <line x1={12} y1={CY} x2={VW - 12} y2={CY} className="bc-axis" />
              {/* 已识别分块 */}
              {plan?.ok && plan.pieces.map((pc, i) => (
                <g key={pc.key} data-bc-piece={i} data-bc-kept={keep[i] ? 1 : 0}>
                  <polygon
                    points={pc.shapeUV.map((q) => toScreen(q[0] + pc.offsetUV[0], q[1] + pc.offsetUV[1]).join(',')).join(' ')}
                    className={keep[i] ? 'bc-kept' : 'bc-discard'}
                  />
                  {pc.holeUV?.length && (
                    <polygon
                      points={pc.holeUV.map((q) => toScreen(q[0], q[1]).join(',')).join(' ')}
                      className="bc-hole"
                    />
                  )}
                </g>
              ))}
              {/* 实时笔迹 */}
              {live.length > 1 && (
                <polyline points={live.map((p) => toScreen(p[0], p[1]).join(',')).join(' ')} className="bc-live" data-bc-live />
              )}
              {!live.length && raw.length > 1 && (
                <polyline points={raw.map((p) => toScreen(p[0], p[1]).join(',')).join(' ')} className="bc-raw" />
              )}
              {liveRec && liveInfo && (
                <text x={16} y={24} className="bc-live-label" data-bc-live-label>
                  实时识别：{liveRec.kind === 'line' ? '标准直线' : liveRec.kind === 'arc' ? '标准圆弧' : `整圆（半径 ${Math.round(liveRec.r)}）`} · 长 {Math.round(liveInfo.len)} mm · 上 {Math.round(liveInfo.top)} · 下 {Math.round(liveInfo.bottom)}
                </text>
              )}
            </svg>
          </div>
          <div className="bc-right">
            <div className="bc-section-title">板件尺寸（mm）</div>
            <div className="bc-sizes">
              {([0, 1, 2] as const).map((axis) => (
                <label key={axis} className="bc-field">
                  <span>{['宽 X', '高 Y', '深 Z'][axis]}</span>
                  <input
                    type="number"
                    data-bc-size={axis}
                    min={3}
                    step={1}
                    disabled={panel.locked}
                    value={Math.round(panel.size[axis] * 10) / 10}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isFinite(v) || v < 3) return
                      const size = panel.size.map((v0, i) => (i === axis ? Math.max(3, Math.round(v)) : v0)) as Vec3
                      const thinAxis = panel.size.indexOf(Math.min(...panel.size))
                      updatePanel(cabinet.id, panel.id, axis === thinAxis ? { size, thickness: size[axis] } : { size })
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="bc-tip" style={{ marginBottom: 8 }}>宽 X / 高 Y / 深 Z 为板件局部尺寸；也可关闭后在 3D 拖 6 向圆点或在 2D 拖蓝色手柄改大小。</div>
            <div className="bc-section-title">识别结果</div>
            <div className={`bc-result ${plan ? (plan.ok ? 'ok' : 'bad') : ''}`} data-bc-result data-bc-rec={plan?.recKind ?? ''}>
              {plan ? (
                <>
                  <div className="bc-rec-kind">{recKindLabel}</div>
                  <div className="bc-rec-msg">{plan.message}</div>
                </>
              ) : <span className="muted">在左侧板件上按住拖动，画一笔直线 / 圆弧 / 整圆</span>}
            </div>
            {plan?.ok && (
              <>
                <div className="bc-section-title"><Scissors size={13} /> 自动分块（勾选保留部分；也可全部保留，只是把整体变成多块独立板件）</div>
                <div className="button-row compact bc-keep-actions">
                  <button type="button" className="btn outline small" data-bc-keep-all onClick={() => setKeep(plan.pieces.map(() => true))}>全部保留（整体变分块）</button>
                  <button type="button" className="btn ghost small" data-bc-keep-default onClick={() => setKeep(plan.pieces.map((x) => x.defaultKeep))}>恢复默认勾选</button>
                </div>
                <div className="bc-pieces">
                  {plan.pieces.map((pc, i) => (
                    <label key={pc.key} className={`bc-piece ${keep[i] ? 'on' : 'off'}`} data-bc-piece-row={i}>
                      <input
                        type="checkbox"
                        data-bc-keep={i}
                        checked={!!keep[i]}
                        onChange={(e) => setKeep((prev) => prev.map((v, j) => (j === i ? e.target.checked : v)))}
                      />
                      <span className="bc-piece-name">{pc.label}</span>
                      <span className="bc-piece-meta">{pc.area.toLocaleString()} mm²</span>
                      <span className={`bc-piece-tag ${keep[i] ? 'keep' : 'drop'}`}>{keep[i] ? '保留' : '丢弃'}</span>
                    </label>
                  ))}
                </div>
                <ul className="bc-notes">
                  <li>{plan.recKind === 'circle' ? '保留主板 = 带圆孔的真实板件；圆片默认丢弃，也可勾选或点「全部保留」把圆片也留作独立圆板。' : '只勾选一块 = 按笔触裁成新形状；两块都勾选（默认 / 全部保留）= 整体变成两块独立板件，可各自拖动 / 改尺寸 / 下料。'}</li>
                  <li>圆弧边会按真实圆弧生成精确多边形轮廓（48 段以内），不是视觉贴图。</li>
                </ul>
              </>
            )}
          </div>
        </div>
        <div className="bc-foot">
          <span className="bc-foot-tip">{panel.locked ? '板件已锁定，请先在属性面板解锁' : (panel.shapePoints?.length ? '该板件已有异形轮廓，笔触分块将保留并重新生成轮廓' : '双击三维视图中的任意板件也可进入本界面')}</span>
          <button className="btn outline" data-bc-cancel onClick={closeBoardCut}>取消</button>
          <button className="btn primary" data-bc-apply disabled={!plan?.ok || panel.locked} onClick={apply}>
            <CircleDot size={14} /> {keep.length && keep.every((k) => !k) ? '丢弃整块板件' : `应用分块（保留 ${keep.filter(Boolean).length} 块）`}
          </button>
        </div>
      </div>
    </div>
  )
}
