import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronLeft, Copy, Download, Info, Pencil, Plus, RotateCcw, Search, Trash2, Upload, Wrench } from 'lucide-react'
import { useStore } from '../store/useStore'
import { uid } from '../data/factory'
import {
  CABINET_CATEGORY_LABELS, FINISH_OPTIONS, HARDWARE_CATEGORY_LABELS, HARDWARE_CATEGORY_ORDER,
  MODEL3D_LABELS, SPEC_CONFIDENCE_LABELS, SPEC_SOURCE_LABELS,
} from '../data/hardwareProducts'
import { PRODUCT_PARAM_LABELS } from '../engine/hardware'
import type {
  CabinetCategory, HardwareCategory, HardwareModelKey, HardwareMotion, HardwareProduct, SpecConfidence, SpecSource,
} from '../types'

const MOTION_LABELS: Record<HardwareMotion['type'], string> = {
  pullOut: '直线拉出', slide: '滑轨滑动', linkedPull: '联动拉出（主篮 + 内篮）', rotate: '旋转',
  lift: '升降', swing: '开门摆动', fixed: '固定件',
}

const PARAM_OPTIONS: Record<string, Record<string, string>> = {
  finish: Object.fromEntries(FINISH_OPTIONS.map((f) => [f.id, f.name])),
  style: {
    wire: '网篮', bottle: '调味瓶架', dish: '碗碟架', pot: '锅具架', tall: '高柜拉篮', flat: '浅拉篮', U: 'U 型槽',
    pants: '裤架', tie: '领带架', shoe: '鞋架', basket: '网篮', box: '首饰盒', clothes: '衣物架', shelf: '层板架',
  },
  shape: { quarter: '1/4 圆', kidney: '腰形', semicircle: '半圆', round: '圆形', oval: '椭圆形', rect: '矩形' },
  install: { top: '台上安装', undermount: '台下安装', countertop: '台面平嵌', integrated: '一体台面', wall: '挂墙' },
  mount: { deck: '坐放式', wall: '壁挂式' },
  trackType: { top: '吊轨', bottom: '地轨' },
  overlay: { full: '全盖', half: '半盖' },
  order: { left: '左开', right: '右开' },
  material: { aluminum: '铝合金', steel: '不锈钢', brass: '黄铜' },
}

const OPEN_DIRECTIONS: Array<{ value: HardwareProduct['openDirection']; label: string }> = [
  { value: 'front', label: '向前拉出' }, { value: 'left', label: '向左开' }, { value: 'right', label: '向右开' },
  { value: 'up', label: '向上翻 / 升' }, { value: 'down', label: '向下翻 / 降' }, { value: 'both', label: '双向 / 左右可换' },
  { value: 'none', label: '固定不动' },
]

const CABINET_CATS = Object.keys(CABINET_CATEGORY_LABELS) as CabinetCategory[]

function blankProduct(): HardwareProduct {
  return {
    id: `hw-user-${uid().slice(0, 8)}`,
    name: '自定义五金',
    category: 'kitchenBasket',
    subCategory: '自定义',
    brand: '自定义',
    model: '',
    model3d: 'basket',
    length: 600, width: 440, height: 480,
    installWidth: 564, installDepth: 420, installHeight: 460,
    minCabinetWidth: 600, minCabinetDepth: 450, minCabinetHeight: 500,
    clearance: { side: 5, top: 10, bottom: 10, back: 0, front: 0 },
    fixedPoints: [[-260, -420, 0], [260, -420, 0]],
    motion: { type: 'pullOut', axis: 'z', range: 420, direction: 1 },
    openDirection: 'front',
    cabinetTypes: 'any',
    conditions: ['用户录入型号：安装前请核对厂商说明书'],
    params: { finish: 'brushed' },
    source: 'user',
    confidence: 'reference',
    builtin: false,
  }
}

function motionText(product: HardwareProduct): string {
  const m = product.motion
  if (m.type === 'rotate') return `旋转 ${m.range}°`
  if (m.type === 'fixed') return '固定件'
  return `${MOTION_LABELS[m.type]} ${m.range}mm`
}

export function HardwareLibrary() {
  const project = useStore((s) => s.project)
  const fitResult = useStore((s) => s.fitResult)
  const {
    addHardwareProduct, addHardwareProductDef, updateHardwareProductDef, removeHardwareProductDef,
    duplicateHardwareProductDef, importHardwareProducts, exportHardwareProducts, resetHardwareProducts,
    clearFitResult, showToast,
  } = useStore()

  const [cat, setCat] = useState<'all' | HardwareCategory>('all')
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<HardwareProduct | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [lastAttempt, setLastAttempt] = useState<{ cabinetId: string; productId: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const products = project?.hardwareProducts ?? []
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const order = new Map(HARDWARE_CATEGORY_ORDER.map((c, i) => [c, i]))
    return products
      .filter((p) => cat === 'all' || p.category === cat)
      .filter((p) => !q || [p.name, p.brand, p.model, p.subCategory, p.id, HARDWARE_CATEGORY_LABELS[p.category]].join(' ').toLowerCase().includes(q))
      .slice()
      .sort((a, b) => (order.get(a.category) ?? 99) - (order.get(b.category) ?? 99))
  }, [products, cat, query])

  const resolveCabinetId = (): string | null => {
    const s = useStore.getState()
    if (!s.project) return null
    return s.selectedCabinetId ?? s.project.cabinets[0]?.id ?? s.ensureFreeform()
  }

  const install = (product: HardwareProduct) => {
    const id = resolveCabinetId()
    if (!id) return
    setLastAttempt({ cabinetId: id, productId: product.id })
    const s = useStore.getState()
    const cab = s.project?.cabinets.find((c) => c.id === id)
    // 抽屉类产品：普通柜安装后先进入「待放置」，点柜内空格/格子才按格子大小创建（不自动出现在柜底）
    if (cab && !cab.freeform && product.category === 'drawer') {
      s.beginPlacePending(id, { kind: 'drawer', productId: product.id })
      return
    }
    addHardwareProduct(id, product.id)
  }

  const forceInstall = () => {
    if (!fitResult || !lastAttempt) return
    addHardwareProduct(lastAttempt.cabinetId, lastAttempt.productId, { force: true })
  }

  const beginNew = () => {
    setDraft(blankProduct())
    setIsNew(true)
    setFormErrors([])
  }
  const beginEdit = (p: HardwareProduct) => {
    setDraft(structuredClone(p))
    setIsNew(false)
    setFormErrors([])
  }
  const saveDraft = () => {
    if (!draft) return
    const res = isNew ? addHardwareProductDef(draft) : updateHardwareProductDef(draft.id, draft)
    if (res.ok) {
      setDraft(null)
      setFormErrors([])
      showToast(isNew ? `已新增产品「${draft.name}」` : `已保存产品「${draft.name}」并同步已安装实例`)
      setTimeout(() => useStore.getState().showToast(null), 3000)
    } else {
      setFormErrors(res.errors ?? ['保存失败，请检查参数'])
    }
  }

  const doExport = () => {
    const json = exportHardwareProducts()
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'hardware-products.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    showToast(`已导出 ${products.length} 个五金型号（JSON）`)
    setTimeout(() => useStore.getState().showToast(null), 2600)
  }

  const doImport = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      importHardwareProducts(String(reader.result ?? ''))
    }
    reader.readAsText(file)
  }

  // ───────────────────────── 编辑器 ─────────────────────────
  if (draft) {
    const p = draft
    const patch = (part: Partial<HardwareProduct>) => setDraft({ ...p, ...part })
    const patchMotion = (part: Partial<HardwareMotion>) => setDraft({ ...p, motion: { ...p.motion, ...part } })
    const patchClr = (k: keyof HardwareProduct['clearance'], v: number) => setDraft({ ...p, clearance: { ...p.clearance, [k]: v } })
    const patchParam = (k: string, v: number | string) => setDraft({ ...p, params: { ...p.params, [k]: v } })
    const removeParam = (k: string) => {
      const next = { ...p.params }
      delete next[k]
      setDraft({ ...p, params: next })
    }
    const num = (label: string, key: keyof HardwareProduct, min = 0) => (
      <label className="field"><span>{label}</span>
        <div className="field-input">
          <input type="number" value={Number(p[key])} min={min} step={1}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch({ [key]: v } as Partial<HardwareProduct>) }} />
          <em>mm</em>
        </div>
      </label>
    )
    const paramKeys = Array.from(new Set([...Object.keys(PRODUCT_PARAM_LABELS), ...Object.keys(p.params)]))
    return (
      <div className="hwlib hw-editor">
        <div className="hw-editor-head">
            <button className="btn ghost small" onClick={() => { setDraft(null); setFormErrors([]) }}><ChevronLeft size={13} /> 返回列表</button>
            <strong>{isNew ? '新增五金产品' : `编辑：${p.name}`}</strong>
          </div>
          {formErrors.length > 0 && (
            <div className="fit-errors" role="alert">
              <div className="fit-title"><AlertTriangle size={13} /> 参数校验未通过</div>
              <ul>{formErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}

          <div className="lib-group-title">基本信息</div>
          <label className="field"><span>产品名称</span><input value={p.name} onChange={(e) => patch({ name: e.target.value })} /></label>
          <div className="field-grid">
            <label className="field"><span>分类</span>
              <select value={p.category} onChange={(e) => patch({ category: e.target.value as HardwareCategory })}>
                {HARDWARE_CATEGORY_ORDER.map((c) => <option key={c} value={c}>{HARDWARE_CATEGORY_LABELS[c]}</option>)}
              </select>
            </label>
            <label className="field"><span>分类细分</span><input value={p.subCategory} onChange={(e) => patch({ subCategory: e.target.value })} /></label>
            <label className="field"><span>品牌</span><input value={p.brand} onChange={(e) => patch({ brand: e.target.value })} /></label>
            <label className="field"><span>型号</span><input value={p.model} onChange={(e) => patch({ model: e.target.value })} /></label>
          </div>
          <label className="field"><span>3D 模型</span>
            <select value={p.model3d} onChange={(e) => patch({ model3d: e.target.value as HardwareModelKey })}>
              {Object.entries(MODEL3D_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>

          <div className="lib-group-title">外形尺寸（宽 × 高 × 深）</div>
          <div className="field-grid">{num('宽', 'length', 1)}{num('深', 'width', 1)}{num('高', 'height', 1)}</div>
          <div className="lib-group-title">实际安装尺寸（占用空间）</div>
          <div className="field-grid">{num('安装宽', 'installWidth')}{num('安装深', 'installDepth')}{num('安装高', 'installHeight')}</div>
          <div className="lib-group-title">最小适配柜体（宽 × 高 × 深）</div>
          <div className="field-grid">{num('最小柜宽', 'minCabinetWidth')}{num('最小柜深', 'minCabinetDepth')}{num('最小柜高', 'minCabinetHeight')}</div>

          <div className="lib-group-title">安装间隙</div>
          <div className="field-grid">
            {(['side', 'top', 'bottom', 'back', 'front'] as const).map((k) => (
              <label key={k} className="field"><span>{({ side: '左右', top: '上方', bottom: '下方', back: '背后', front: '前方' })[k]} mm</span>
                <div className="field-input">
                  <input type="number" min={0} step={1} value={p.clearance[k]} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patchClr(k, Math.max(0, v)) }} />
                  <em>mm</em>
                </div>
              </label>
            ))}
          </div>
          <div className="field-note">固定安装点（相对安装原点 [X, Y, Z] mm）：{p.fixedPoints.map((f) => `(${f.map((v) => Math.round(v)).join(', ')})`).join(' / ') || '未设置'}</div>

          <div className="lib-group-title">活动部件与运动</div>
          <div className="field-grid">
            <label className="field"><span>运动方式</span>
              <select value={p.motion.type} onChange={(e) => patchMotion({ type: e.target.value as HardwareMotion['type'] })}>
                {Object.entries(MOTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field"><span>运动轴</span>
              <select value={p.motion.axis} onChange={(e) => patchMotion({ axis: e.target.value as 'x' | 'y' | 'z' })}>
                <option value="z">Z（前后）</option><option value="x">X（左右）</option><option value="y">Y（上下）</option>
              </select>
            </label>
            <label className="field"><span>{p.motion.type === 'rotate' ? '旋转角度 °' : '活动行程 mm'}</span>
              <div className="field-input">
                <input type="number" min={0} step={5} value={p.motion.range} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patchMotion({ range: Math.max(0, v) }) }} />
                <em>{p.motion.type === 'rotate' ? '°' : 'mm'}</em>
              </div>
            </label>
            <label className="field"><span>活动方向</span>
              <select value={p.motion.direction} onChange={(e) => patchMotion({ direction: Number(e.target.value) < 0 ? -1 : 1 })}>
                <option value={1}>正向（朝前 / 顺时针）</option><option value={-1}>反向（朝后 / 逆时针）</option>
              </select>
            </label>
          </div>
          <div className="toggle-row">
            <label><input type="checkbox" checked={!!p.motion.linkage} onChange={(e) => patchMotion({ linkage: e.target.checked ? { lag: 0.4, swing: 260 } : undefined })} /> 联动件（如魔术转角内篮）</label>
          </div>
          {p.motion.linkage && (
            <div className="field-grid">
              <label className="field"><span>联动滞后系数（0–0.9）</span>
                <input type="number" min={0} max={0.9} step={0.05} value={p.motion.linkage.lag}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patchMotion({ linkage: { lag: Math.max(0, Math.min(0.9, v)), swing: p.motion.linkage?.swing ?? 0 } }) }} />
              </label>
              <label className="field"><span>侧摆行程 mm</span>
                <input type="number" min={0} step={10} value={p.motion.linkage.swing}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patchMotion({ linkage: { lag: p.motion.linkage?.lag ?? 0.4, swing: Math.max(0, v) } }) }} />
              </label>
            </div>
          )}
          <label className="field"><span>开启方向</span>
            <select value={p.openDirection} onChange={(e) => patch({ openDirection: e.target.value as HardwareProduct['openDirection'] })}>
              {OPEN_DIRECTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>

          <div className="lib-group-title">适用柜体</div>
          <div className="toggle-row">
            <label><input type="checkbox" checked={p.cabinetTypes === 'any'} onChange={(e) => patch({ cabinetTypes: e.target.checked ? 'any' : ['kitchenBase'] })} /> 适用任意柜体类型</label>
          </div>
          {p.cabinetTypes !== 'any' && (
            <div className="hw-checks">
              {CABINET_CATS.map((c) => {
                const list = p.cabinetTypes === 'any' ? [] : p.cabinetTypes
                const on = list.includes(c)
                return (
                  <label key={c}><input type="checkbox" checked={on} onChange={(e) => {
                    const next = e.target.checked ? [...list, c] : list.filter((x) => x !== c)
                    patch({ cabinetTypes: next.length ? next : ['kitchenBase'] })
                  }} /> {CABINET_CATEGORY_LABELS[c]}</label>
                )
              })}
            </div>
          )}
          <label className="field"><span>安装条件 / 限制说明（每行一条）</span>
            <textarea rows={2} value={p.conditions.join('\n')} onChange={(e) => patch({ conditions: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} />
          </label>

          <div className="lib-group-title">参数来源与可信度</div>
          <div className="field-grid">
            <label className="field"><span>参数来源</span>
              <select value={p.source} onChange={(e) => patch({ source: e.target.value as SpecSource })}>
                {(Object.entries(SPEC_SOURCE_LABELS) as Array<[SpecSource, string]>).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field"><span>数据可信度</span>
              <select value={p.confidence} onChange={(e) => patch({ confidence: e.target.value as SpecConfidence })}>
                {(Object.entries(SPEC_CONFIDENCE_LABELS) as Array<[SpecConfidence, string]>).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          </div>
          <label className="field"><span>备注</span><input value={p.note ?? ''} onChange={(e) => patch({ note: e.target.value })} placeholder="例如：依据 XX 品牌 2025 样本录入" /></label>

          <div className="lib-group-title">结构与饰面参数</div>
          <div className="field-grid">
            {paramKeys.map((k) => {
              const v = p.params[k]
              const meta = PRODUCT_PARAM_LABELS[k]
              if (k === 'color') {
                return (
                  <label key={k} className="field"><span>自定义颜色</span>
                    <div className="field-input">
                      <input type="color" value={typeof v === 'string' && v.startsWith('#') ? v : '#b8bcc0'} onChange={(e) => patchParam('color', e.target.value)} />
                      <em>
                        {v ? <button type="button" className="link-btn" onClick={() => removeParam('color')}>清除</button> : '默认'}
                      </em>
                    </div>
                  </label>
                )
              }
              if (PARAM_OPTIONS[k]) {
                return (
                  <label key={k} className="field"><span>{meta ? meta.label : k}</span>
                    <select value={String(v ?? Object.keys(PARAM_OPTIONS[k])[0])} onChange={(e) => patchParam(k, e.target.value)}>
                      {Object.entries(PARAM_OPTIONS[k]).map(([ov, ol]) => <option key={ov} value={ov}>{ol}</option>)}
                    </select>
                  </label>
                )
              }
              if (meta || typeof v === 'number') {
                const n = Number(v)
                return (
                  <label key={k} className="field"><span>{meta ? `${meta.label}${meta.unit ? ` (${meta.unit})` : ''}` : k}</span>
                    <input type="number" step={meta?.step ?? 1} min={meta?.min} max={meta?.max} value={Number.isFinite(n) ? n : 0}
                      onChange={(e) => { const nv = Number(e.target.value); if (Number.isFinite(nv)) patchParam(k, nv) }} />
                  </label>
                )
              }
              return (
                <label key={k} className="field"><span>{k}</span>
                  <input value={String(v ?? '')} onChange={(e) => patchParam(k, e.target.value)} />
                </label>
              )
            })}
          </div>
          <div className="field-note">下拉中未列出的参数可在下方新增。所有数值单位：mm（角度 °，数量为个/根/层）。</div>
          <ParamAdder onAdd={(k, v) => patchParam(k, v)} />

          <div className="button-row">
            <button className="btn primary small" onClick={saveDraft}>{isNew ? '保存新产品' : '保存修改'}</button>
            <button className="btn ghost small" onClick={() => { setDraft(null); setFormErrors([]) }}>取消</button>
          </div>
      </div>
    )
  }

  // ───────────────────────── 列表 ─────────────────────────
  return (
    <div className="hwlib">
        <div className="hw-toolbar">
          <button className="btn primary small" onClick={beginNew}><Plus size={13} /> 新增产品</button>
          <button className="btn outline small" onClick={doExport} title="导出全部产品为 JSON"><Download size={13} /> 导出</button>
          <button className="btn outline small" onClick={() => fileRef.current?.click()} title="从 JSON 导入产品"><Upload size={13} /> 导入</button>
          <button className="btn ghost small" onClick={() => resetHardwareProducts()} title="恢复默认内置产品库（已安装实例保留）"><RotateCcw size={13} /> 重置</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) doImport(f); e.target.value = '' }} />
        </div>
        <div className="hw-search">
          <Search size={13} />
          <input placeholder="搜索名称 / 品牌 / 型号 / 分类" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜索五金产品" />
        </div>
        <div className="hw-cats" role="tablist" aria-label="五金分类">
          <button className={cat === 'all' ? 'active' : ''} onClick={() => setCat('all')}>全部 {products.length}</button>
          {HARDWARE_CATEGORY_ORDER.map((c) => (
            <button key={c} className={cat === c ? 'active' : ''} onClick={() => setCat(c)}>{HARDWARE_CATEGORY_LABELS[c]}</button>
          ))}
        </div>

        {fitResult && (
          <div className={`fit-errors ${fitResult.ok ? 'warn-only' : ''}`} role="alert">
            <div className="fit-title">
              <AlertTriangle size={13} />
              {fitResult.ok ? `「${fitResult.product.name}」安装提示` : `「${fitResult.product.name}」无法安装`}
            </div>
            {fitResult.errors.length > 0 && <ul>{fitResult.errors.map((err, i) => <li key={i}>{err.message}</li>)}</ul>}
            {fitResult.warnings.length > 0 && <ul className="fit-warns">{fitResult.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>}
            <div className="button-row">
              {!fitResult.ok && lastAttempt && (
                <button className="btn danger small" onClick={forceInstall}>强制安装（保留碰撞提示）</button>
              )}
              <button className="btn ghost small" onClick={clearFitResult}>关闭</button>
            </div>
          </div>
        )}

        <div className="lib-hint">
          共 {filtered.length} 个型号。点击「安装」自动适配当前柜体（尺寸、隔板、门板、抽屉、拉出/旋转碰撞）并生成对应 3D 模型；不满足时会明确提示原因并拒绝安装。
        </div>
        <div className="hw-list">
          {filtered.map((p) => (
            <div key={p.id} className="hw-card" data-hw-id={p.id}>
              <div className="hw-card-head">
                <strong>{p.name}</strong>
                <span className={`hw-badge src-${p.source}`} title={`${SPEC_SOURCE_LABELS[p.source]} · ${SPEC_CONFIDENCE_LABELS[p.confidence]}`}>
                  {SPEC_SOURCE_LABELS[p.source]} · {SPEC_CONFIDENCE_LABELS[p.confidence]}
                </span>
              </div>
              <div className="hw-card-meta">
                {HARDWARE_CATEGORY_LABELS[p.category]}{p.subCategory ? ` · ${p.subCategory}` : ''}
                {p.brand ? ` · ${p.brand}` : ''}{p.model ? ` ${p.model}` : ''}
              </div>
              <div className="hw-card-meta">
                外形 {p.length}×{p.height}×{p.width} · 最小柜体 {p.minCabinetWidth}×{p.minCabinetDepth}×{p.minCabinetHeight} · {motionText(p)}
              </div>
              <div className="hw-card-actions">
                <button className="btn primary small" data-install={p.id} onClick={() => install(p)}><Wrench size={12} /> 安装</button>
                <button className="btn ghost small" onClick={() => beginEdit(p)}><Pencil size={12} /> 编辑</button>
                <button className="btn ghost small" onClick={() => { const id = duplicateHardwareProductDef(p.id); if (id) showToast(`已复制为「${p.name} 副本」，可在编辑中修改参数`) ; setTimeout(() => useStore.getState().showToast(null), 2600) }}><Copy size={12} /> 复制</button>
                <button className="btn ghost small danger-text" onClick={() => { removeHardwareProductDef(p.id) }}><Trash2 size={12} /> 删除</button>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="lib-hint"><Info size={12} /> 没有匹配的五金型号。可以更换分类/搜索词，或点击「新增产品」录入厂商型号。</div>
          )}
        </div>
    </div>
  )
}

function ParamAdder({ onAdd }: { onAdd: (k: string, v: number | string) => void }) {
  const [key, setKey] = useState('')
  const [val, setVal] = useState('')
  return (
    <div className="hw-param-add">
      <input placeholder="新参数名（如 bowlGap）" value={key} onChange={(e) => setKey(e.target.value)} aria-label="新参数名" />
      <input placeholder="参数值" value={val} onChange={(e) => setVal(e.target.value)} aria-label="新参数值" />
      <button className="btn outline small" disabled={!key.trim()} onClick={() => {
        const k = key.trim()
        const n = Number(val)
        onAdd(k, val.trim() !== '' && Number.isFinite(n) ? n : val.trim())
        setKey('')
        setVal('')
      }}>添加</button>
    </div>
  )
}
