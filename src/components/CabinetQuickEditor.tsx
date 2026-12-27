import { useEffect, useRef } from 'react'
import { Check, Maximize2, Pentagon, Ruler, X } from 'lucide-react'
import type { Cabinet } from '../types'
import { SHAPES } from '../data/catalog'
import { useStore } from '../store/useStore'

/**
 * 普通柜体快速编辑：在 2D / 3D 中双击柜体（整体作用域）或从属性面板打开。
 * 直接修改宽 / 高 / 深、柜体类型与常见结构参数；关闭后仍可用 6 向缩放手柄拖动改大小。
 */
export function CabinetQuickEditor() {
  const quickId = useStore((s) => s.cabinetQuick)
  const project = useStore((s) => s.project)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const close = useStore((s) => s.closeCabinetQuick)
  const setOutlineOpen = useStore((s) => s.setOutlineOpen)
  const cabinet = project?.cabinets.find((c) => c.id === quickId) ?? null
  const firstRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!quickId) return
    const t = setTimeout(() => { firstRef.current?.focus(); firstRef.current?.select() }, 30)
    return () => clearTimeout(t)
  }, [quickId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useStore.getState().cabinetQuick) {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  if (!quickId || !cabinet) return null

  const setDim = (key: 'width' | 'height' | 'depth', raw: string, min: number) => {
    const v = Number(raw)
    if (!Number.isFinite(v) || v < min) return
    updateCabinet(cabinet.id, { [key]: Math.round(v) } as Partial<Cabinet>)
  }
  const setNum = (key: 'shelfCount' | 'dividerCount' | 'drawerCount' | 'boardThickness' | 'doorThickness', raw: string, min: number) => {
    const v = Number(raw)
    if (!Number.isFinite(v) || v < min) return
    updateCabinet(cabinet.id, { [key]: Math.round(v) } as Partial<Cabinet>)
  }

  const dims: Array<{ key: 'width' | 'height' | 'depth'; label: string; hint: string; min: number }> = [
    { key: 'width', label: '宽 W（横向）', hint: '左右方向', min: 100 },
    { key: 'height', label: '高 H（纵向）', hint: '上下方向', min: 100 },
    { key: 'depth', label: '深 D', hint: '前后进深', min: 100 },
  ]

  return (
    <div className="cq-overlay" data-cabinet-quick onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="cq-card" role="dialog" aria-label="快速编辑柜体尺寸与形状">
        <div className="cq-head">
          <strong><Maximize2 size={16} /> 快速编辑 · {cabinet.name}</strong>
          <span className="cq-dim">{cabinet.width} × {cabinet.height} × {cabinet.depth} mm · 改尺寸立即重算板件</span>
          <button type="button" className="icon-btn" data-quick-close onClick={close} title="关闭"><X size={16} /></button>
        </div>
        <div className="cq-body">
          <div className="cq-section-title">柜体名称</div>
          <label className="cq-field">
            <span>名称</span>
            <input data-quick-name value={cabinet.name} onChange={(e) => updateCabinet(cabinet.id, { name: e.target.value })} />
          </label>

          <div className="cq-section-title"><Ruler size={13} /> 尺寸（宽 / 高 / 深）</div>
          <div className="cq-grid3">
            {dims.map((d) => (
              <label className="cq-field" key={d.key}>
                <span>{d.label}</span>
                <input
                  ref={d.key === 'width' ? firstRef : undefined}
                  type="number"
                  data-quick-dim={d.key}
                  min={d.min}
                  step={10}
                  value={Math.round(cabinet[d.key])}
                  onChange={(e) => setDim(d.key, e.target.value, d.min)}
                />
                <em>mm · {d.hint}</em>
              </label>
            ))}
          </div>

          <div className="cq-section-title"><Pentagon size={13} /> 形状与结构</div>
          <label className="cq-field">
            <span>柜体类型</span>
            <select
              data-quick-shape
              value={cabinet.shape}
              onChange={(e) => updateCabinet(cabinet.id, { shape: e.target.value as Cabinet['shape'], outline: [], contour: undefined })}
            >
              {SHAPES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <div className="cq-grid3">
            <label className="cq-field">
              <span>层板数量</span>
              <input type="number" data-quick-count="shelfCount" min={0} step={1} value={cabinet.shelfCount} onChange={(e) => setNum('shelfCount', e.target.value, 0)} />
              <em>块</em>
            </label>
            <label className="cq-field">
              <span>竖隔板</span>
              <input type="number" data-quick-count="dividerCount" min={0} step={1} value={cabinet.dividerCount} onChange={(e) => setNum('dividerCount', e.target.value, 0)} />
              <em>块</em>
            </label>
            <label className="cq-field">
              <span>抽屉数量</span>
              <input type="number" data-quick-count="drawerCount" min={0} step={1} value={cabinet.drawerCount} onChange={(e) => setNum('drawerCount', e.target.value, 0)} />
              <em>个</em>
            </label>
          </div>
          <div className="cq-grid2">
            <label className="cq-field">
              <span>板厚 T</span>
              <input type="number" data-quick-count="boardThickness" min={3} step={1} value={cabinet.boardThickness} onChange={(e) => setNum('boardThickness', e.target.value, 3)} />
              <em>mm</em>
            </label>
            <label className="cq-field">
              <span>门板厚</span>
              <input type="number" data-quick-count="doorThickness" min={3} step={1} value={cabinet.doorThickness} onChange={(e) => setNum('doorThickness', e.target.value, 3)} />
              <em>mm</em>
            </label>
          </div>
          <div className="cq-note">
            改宽 / 高 / 深后松手即重算板件；关闭本窗口后，在 3D 里选中柜体拖 6 个圆点（红=X 宽、绿=Y 高、蓝=Z 深）或在 2D 里拖蓝色方形手柄也能直接拖动改大小。双击板件可进入形状编辑（挖孔 / 分块 / 改尺寸）。
          </div>
        </div>
        <div className="cq-foot">
          <button
            type="button"
            className="btn outline small"
            data-quick-outline
            onClick={() => { close(); setOutlineOpen(true) }}
          >
            <Pentagon size={13} /> 打开异形轮廓编辑器（画斜顶 / 弧形 / L 型等形状）
          </button>
          <span className="cq-foot-tip" />
          <button type="button" className="btn primary small" data-quick-done onClick={close}><Check size={13} /> 完成</button>
        </div>
      </div>
    </div>
  )
}
