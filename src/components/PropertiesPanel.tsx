import { useState } from 'react'
import { ChevronDown, Info, Ruler, Sparkles, Plus, Minus, RotateCw, MessageSquarePlus, Type, Unlink } from 'lucide-react'
import { RULES } from '../engine/calc'
import { DOOR_TYPES, SHAPES } from '../data/catalog'
import { addVertex, removeVertex } from '../engine/geometry'
import { describeAnnotationTarget, resolveAnnotation } from '../engine/annotations'
import { useStore } from '../store/useStore'
import type { Annotation, Cabinet, Door, Drawer, Hardware, Panel } from '../types'

const STRUCT_PARAM_LABELS: Record<string, string> = {
  levels: '层数', postSize: '柱径', platformSize: '跳台尺寸', house: '猫窝 / 城堡屋',
  toys: '逗猫球', hammock: '吊床', towers: '塔数量', bridges: '跳桥',
  uprights: '立柱数量', shelfDepth: '层板深度', hanger: '挂衣杆',
}

const PANEL_KIND_LABELS: Record<string, string> = {
  leftSide: '左侧板', rightSide: '右侧板', top: '顶板', bottom: '底板', back: '背板',
  fixedShelf: '固定层板', adjustableShelf: '活动层板', divider: '竖隔板',
  drawerFront: '抽屉面板', drawerSide: '抽屉侧板', drawerBottom: '抽屉底板',
  toeKick: '踢脚板', filler: '收口板', edgePanel: '边立板',
}
const PANEL_KINDS = Object.keys(PANEL_KIND_LABELS)

function NumberField({ label, value, onChange, step = 1, min, max, suffix = 'mm' }: {
  label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="field-input">
        <input type="number" value={Number.isFinite(value) ? Math.round(value * 100) / 100 : 0} step={step} min={min} max={max}
          onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(min !== undefined ? Math.max(min, v) : v) }} />
        <em>{suffix}</em>
      </div>
    </label>
  )
}

function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="prop-section">
      <button className="prop-section-head" onClick={() => setOpen(!open)}>{title}<ChevronDown size={15} className={open ? 'rot' : ''} /></button>
      {open && <div className="prop-section-body">{children}</div>}
    </div>
  )
}

export function PropertiesPanel({ onAISettings }: { onAISettings: () => void }) {
  const project = useStore((s) => s.project)
  const cabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const measuring = useStore((s) => s.measuring)
  const {
    updateCabinet, updatePanel, updateDoor, updateDrawer, updateHardware, removePanel, removeHardware,
    toggleDoor, toggleDrawer, addAnnotation, updateAnnotation, removeAnnotation, selectPart,
  } = useStore()
  const cabinet = project?.cabinets.find((c) => c.id === cabinetId)

  if (!project) return null
  if (!cabinet) return (
    <aside className="properties">
      <div className="panel-title">属性设置</div>
      <div className="prop-empty"><Info size={28} /><strong>未选择柜体</strong><span>从左侧组件库添加柜体，或在 3D 视图中点击柜体</span></div>
    </aside>
  )

  const panel = selection?.kind === 'panel' ? cabinet.panels.find((p) => p.id === selection.id) : undefined
  const door = selection?.kind === 'door' ? cabinet.doors.find((p) => p.id === selection.id) : undefined
  const drawer = selection?.kind === 'drawer' ? cabinet.drawers.find((p) => p.id === selection.id) : undefined
  const hardware = selection?.kind === 'hardware' ? cabinet.hardware.find((p) => p.id === selection.id) : undefined
  const annotations = cabinet.annotations ?? []
  const annotation = selection?.kind === 'annotation' ? annotations.find((a) => a.id === selection.id) : undefined

  const setParam = (key: string, value: number) => updateCabinet(cabinet.id, { shapeParams: { ...cabinet.shapeParams, [key]: value } })
  const setStructParam = (key: string, value: number | string) => {
    if (!cabinet.structure) return
    updateCabinet(cabinet.id, { structure: { type: cabinet.structure.type, params: { ...cabinet.structure.params, [key]: value } } })
  }

  return (
    <aside className="properties">
      <div className="panel-title">属性设置</div>
      <div className="properties-scroll">
        <Section title="柜体基本参数">
          <div className="field name-field"><span>名称</span><input value={cabinet.name} onChange={(e) => updateCabinet(cabinet.id, { name: e.target.value })} /></div>
          <label className="field"><span>柜体类型</span><select value={cabinet.shape} onChange={(e) => updateCabinet(cabinet.id, { shape: e.target.value as Cabinet['shape'], outline: [] })}>
            {SHAPES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
          <div className="field-grid">
            <NumberField label="宽度 W" value={cabinet.width} min={100} onChange={(v) => updateCabinet(cabinet.id, { width: v })} />
            <NumberField label="高度 H" value={cabinet.height} min={100} onChange={(v) => updateCabinet(cabinet.id, { height: v })} />
            <NumberField label="深度 D" value={cabinet.depth} min={100} onChange={(v) => updateCabinet(cabinet.id, { depth: v })} />
          </div>
          <div className="field-grid">
            <NumberField label="层板数量" value={cabinet.shelfCount} step={1} min={0} suffix="块" onChange={(v) => updateCabinet(cabinet.id, { shelfCount: Math.round(v) })} />
            <NumberField label="竖隔板" value={cabinet.dividerCount} step={1} min={0} suffix="块" onChange={(v) => updateCabinet(cabinet.id, { dividerCount: Math.round(v) })} />
            <NumberField label="抽屉数量" value={cabinet.drawerCount} step={1} min={0} suffix="个" onChange={(v) => updateCabinet(cabinet.id, { drawerCount: Math.round(v) })} />
          </div>
        </Section>

        <Section title={`文字说明（${annotations.length}）`}>
          {annotations.length === 0 && (
            <div className="field-note">给柜体或某个部件添加文字说明，例如「长衣区」「叠放区」「调味拉篮」。说明会显示在 3D 视图、各 2D 图纸以及导出的图片 / PDF 中。</div>
          )}
          {annotations.length > 0 && (
            <div className="annotation-list">
              {annotations.map((a) => (
                <button key={a.id} className={`annotation-item ${selection?.kind === 'annotation' && selection.id === a.id ? 'active' : ''}`}
                  onClick={() => selectPart({ kind: 'annotation', id: a.id })}>
                  <Type size={13} />
                  <span className="annotation-item-text">
                    <strong>{a.text.trim() || '（未填写说明）'}</strong>
                    <small>{describeAnnotationTarget(cabinet, a.target)}{a.visible ? '' : ' · 已隐藏'}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="button-row">
            <button className="btn outline small" onClick={() => addAnnotation(cabinet.id)}><MessageSquarePlus size={13} /> 新增文字说明</button>
            <button className="btn ghost small" onClick={() => addAnnotation(cabinet.id, { target: { kind: 'cabinet' } })}>关联整个柜体</button>
          </div>
        </Section>

        <Section title="板材与结构" defaultOpen={false}>
          <div className="field-grid">
            <NumberField label="板厚 T" value={cabinet.boardThickness} min={3} onChange={(v) => updateCabinet(cabinet.id, { boardThickness: v })} />
            <NumberField label="背板厚" value={cabinet.backThickness} min={3} onChange={(v) => updateCabinet(cabinet.id, { backThickness: v })} />
            <NumberField label="门板厚" value={cabinet.doorThickness} min={3} onChange={(v) => updateCabinet(cabinet.id, { doorThickness: v })} />
            <NumberField label="门缝" value={cabinet.doorGap} min={0} onChange={(v) => updateCabinet(cabinet.id, { doorGap: v })} />
            <NumberField label="踢脚高" value={cabinet.toeKickHeight} min={0} onChange={(v) => updateCabinet(cabinet.id, { toeKickHeight: v })} />
          </div>
          <label className="field"><span>计算规则</span><select value={cabinet.ruleId} onChange={(e) => updateCabinet(cabinet.id, { ruleId: e.target.value })}>
            {RULES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
          <p className="field-note">{RULES.find((r) => r.id === cabinet.ruleId)?.description}</p>
          <div className="thickness-presets">
            {[9, 12, 15, 18, 25].map((t) => <button key={t} className={cabinet.boardThickness === t ? 'active' : ''} onClick={() => updateCabinet(cabinet.id, { boardThickness: t })}>{t}mm</button>)}
          </div>
        </Section>

        <Section title="异形参数" defaultOpen={false}>
          {cabinet.shape === 'slopedTop' && <NumberField label="斜顶落差" value={Number(cabinet.shapeParams.slope ?? 300)} onChange={(v) => setParam('slope', v)} />}
          {['L', 'U', 'corner'].includes(cabinet.shape) && <NumberField label="柜体臂厚" value={Number(cabinet.shapeParams.arm ?? Math.min(cabinet.width, cabinet.depth) * 0.42)} onChange={(v) => setParam('arm', v)} />}
          {cabinet.shape === 'bevel' && <NumberField label="切角尺寸" value={Number(cabinet.shapeParams.bevel ?? 200)} onChange={(v) => setParam('bevel', v)} />}
          {cabinet.shape === 'arc' && <NumberField label="弧形凸出" value={Number(cabinet.shapeParams.bulge ?? 120)} onChange={(v) => setParam('bulge', v)} />}
          {cabinet.shape === 'trapezoid' && <NumberField label="收窄量" value={Number(cabinet.shapeParams.inset ?? 120)} onChange={(v) => setParam('inset', v)} />}
          {cabinet.shape === 'custom' && (
            <>
              <div className="field-note">切换到「轮廓图」视图，拖动蓝色节点编辑轮廓。当前 {cabinet.outline.length} 个节点。</div>
              <div className="button-row">
                <button className="btn ghost small" onClick={() => updateCabinet(cabinet.id, { outline: addVertex(cabinet.outline, 0) })}><Plus size={13} /> 增加节点</button>
                <button className="btn ghost small" onClick={() => updateCabinet(cabinet.id, { outline: removeVertex(cabinet.outline, 0) })}><Minus size={13} /> 删除节点</button>
              </div>
            </>
          )}
        </Section>

        {cabinet.structure && cabinet.structure.type !== 'none' && (
          <Section title="结构参数">
            <div className="field-note">修改参数后，全部组件五金自动重新计算尺寸与位置</div>
            {cabinet.structure.type === 'metalFrame' && (
              <label className="field"><span>安装方式</span>
                <select value={String(cabinet.structure.params.mount ?? 'both')} onChange={(e) => setStructParam('mount', e.target.value)}>
                  <option value="wall">壁挂槽轨</option><option value="ceiling">通天钢立柱</option><option value="both">混合安装</option>
                </select>
              </label>
            )}
            <div className="field-grid">
              {Object.entries(cabinet.structure.params).filter(([, v]) => typeof v === 'number').map(([key, value]) => (
                <NumberField key={key} label={STRUCT_PARAM_LABELS[key] ?? key} value={Number(value)} min={0} step={1}
                  onChange={(v) => setStructParam(key, v)} />
              ))}
            </div>
            <div className="field-note">当前结构共生成 {cabinet.hardware.filter((h) => h.id.includes('-gen-')).length} 个组件</div>
            <button className="btn danger small full" onClick={() => updateCabinet(cabinet.id, { structure: { type: 'none', params: {} } })}>移除结构</button>
          </Section>
        )}

        <Section title="位置与旋转" defaultOpen={false}>
          <div className="field-grid">
            <NumberField label="X 位置" value={cabinet.position[0]} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { position: [v, cabinet.position[1], cabinet.position[2]] }, false)} />
            <NumberField label="Y 位置" value={cabinet.position[1]} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { position: [cabinet.position[0], v, cabinet.position[2]] }, false)} />
            <NumberField label="Z 位置" value={cabinet.position[2]} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { position: [cabinet.position[0], cabinet.position[1], v] }, false)} />
          </div>
          <NumberField label="水平旋转" value={(cabinet.rotationY * 180) / Math.PI} suffix="°" step={5} onChange={(v) => updateCabinet(cabinet.id, { rotationY: (v * Math.PI) / 180 }, false)} />
        </Section>

        {panel && <PanelProps cabinet={cabinet} panel={panel} update={updatePanel} remove={removePanel} />}
        {door && <DoorProps cabinet={cabinet} door={door} update={updateDoor} toggle={() => toggleDoor(cabinet.id, door.id)} />}
        {drawer && <DrawerProps cabinet={cabinet} drawer={drawer} update={updateDrawer} toggle={() => toggleDrawer(cabinet.id, drawer.id)} />}
        {hardware && <HardwareProps cabinet={cabinet} hardware={hardware} update={updateHardware} remove={removeHardware} />}
        {annotation && <AnnotationProps cabinet={cabinet} annotation={annotation} update={updateAnnotation} remove={removeAnnotation} />}

        {measuring && (
          <Section title="测量结果">
            <div className="measure-box">
              <div><span>柜体尺寸</span><strong>{cabinet.width} × {cabinet.height} × {cabinet.depth} mm</strong></div>
              <div><span>板材数量</span><strong>{cabinet.panels.length} 块</strong></div>
              {panel && <div><span>选中板件</span><strong>{panel.size.map((v) => Math.round(v)).join(' × ')} mm</strong></div>}
              {door && <div><span>选中门板</span><strong>{door.size.map((v) => Math.round(v)).join(' × ')} mm</strong></div>}
              {drawer && <div><span>选中抽屉</span><strong>{drawer.size.map((v) => Math.round(v)).join(' × ')} mm</strong></div>}
              {hardware && <div><span>选中五金</span><strong>{hardware.size.map((v) => Math.round(v)).join(' × ')} mm</strong></div>}
            </div>
          </Section>
        )}

        <Section title="AI 辅助设计" defaultOpen={false}>
          <div className="field-note">可选功能。不填写 API 也能使用全部设计功能。AI 生成的数据会经过本地规则校验。</div>
          <button className="btn outline small full" onClick={onAISettings}><Sparkles size={14} /> 打开 AI 设置</button>
        </Section>
      </div>
    </aside>
  )
}

function PanelProps({ cabinet, panel, update, remove }: {
  cabinet: Cabinet; panel: Panel
  update: (c: string, id: string, p: Partial<Panel>) => void
  remove: (c: string, id: string) => void
}) {
  return (
    <Section title={`选中板件 · ${panel.name}`}>
      <label className="field"><span>类型</span><select value={panel.kind} onChange={(e) => update(cabinet.id, panel.id, { kind: e.target.value as Panel['kind'] })}>
        {PANEL_KINDS.map((k) => <option key={k} value={k}>{PANEL_KIND_LABELS[k]}</option>)}
      </select></label>
      <div className="field-grid">
        <NumberField label="宽" value={panel.size[0]} min={1} onChange={(v) => update(cabinet.id, panel.id, { size: [v, panel.size[1], panel.size[2]] })} />
        <NumberField label="高" value={panel.size[1]} min={1} onChange={(v) => update(cabinet.id, panel.id, { size: [panel.size[0], v, panel.size[2]] })} />
        <NumberField label="深" value={panel.size[2]} min={1} onChange={(v) => update(cabinet.id, panel.id, { size: [panel.size[0], panel.size[1], v] })} />
        <NumberField label="厚度" value={panel.thickness} min={1} onChange={(v) => update(cabinet.id, panel.id, { thickness: v })} />
      </div>
      <div className="field-grid">
        <NumberField label="X" value={panel.position[0]} onChange={(v) => update(cabinet.id, panel.id, { position: [v, panel.position[1], panel.position[2]] })} />
        <NumberField label="Y" value={panel.position[1]} onChange={(v) => update(cabinet.id, panel.id, { position: [panel.position[0], v, panel.position[2]] })} />
        <NumberField label="Z" value={panel.position[2]} onChange={(v) => update(cabinet.id, panel.id, { position: [panel.position[0], panel.position[1], v] })} />
      </div>
      <div className="toggle-row">
        <label><input type="checkbox" checked={panel.visible} onChange={(e) => update(cabinet.id, panel.id, { visible: e.target.checked })} /> 显示</label>
        <label><input type="checkbox" checked={panel.locked} onChange={(e) => update(cabinet.id, panel.id, { locked: e.target.checked })} /> 锁定尺寸</label>
      </div>
      {panel.trace && <div className="trace-box"><Ruler size={13} /><span>{panel.trace.expression}</span><small>规则：{panel.trace.ruleId}</small></div>}
      <div className="prop-actions">
        <button className="btn outline small full" onClick={() => useStore.getState().addAnnotation(cabinet.id, { target: { kind: 'panel', id: panel.id } })}><MessageSquarePlus size={13} /> 为此板件添加文字说明</button>
        <button className="btn danger small full" onClick={() => remove(cabinet.id, panel.id)}>删除该板件</button>
      </div>
    </Section>
  )
}

function DoorProps({ cabinet, door, update, toggle }: {
  cabinet: Cabinet; door: Door; update: (c: string, id: string, p: Partial<Door>) => void; toggle: () => void
}) {
  return (
    <Section title={`选中门板 · ${door.name}`}>
      <label className="field"><span>开门方式</span><select value={door.type} onChange={(e) => update(cabinet.id, door.id, { type: e.target.value as Door['type'] })}>
        {DOOR_TYPES.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select></label>
      <div className="field-grid">
        <NumberField label="宽" value={door.size[0]} min={1} onChange={(v) => update(cabinet.id, door.id, { size: [v, door.size[1], door.size[2]] })} />
        <NumberField label="高" value={door.size[1]} min={1} onChange={(v) => update(cabinet.id, door.id, { size: [door.size[0], v, door.size[2]] })} />
        <NumberField label="厚度" value={door.thickness} min={1} onChange={(v) => update(cabinet.id, door.id, { thickness: v })} />
        <NumberField label="门缝" value={door.gap} min={0} onChange={(v) => update(cabinet.id, door.id, { gap: v })} />
        <NumberField label="开启角度" value={door.openAngle} suffix="°" onChange={(v) => update(cabinet.id, door.id, { openAngle: v })} />
      </div>
      <label className="field"><span>铰链侧</span><select value={door.hingeSide} onChange={(e) => update(cabinet.id, door.id, { hingeSide: e.target.value as 'left' | 'right' })}>
        <option value="left">左侧</option><option value="right">右侧</option>
      </select></label>
      <div className="button-row">
        <button className="btn primary small" onClick={toggle}><RotateCw size={13} /> {door.isOpen ? '关闭门板' : '打开门板'}</button>
        <label className="checkbox-inline"><input type="checkbox" checked={door.visible} onChange={(e) => update(cabinet.id, door.id, { visible: e.target.checked })} /> 显示</label>
      </div>
      <div className="prop-actions">
        <button className="btn outline small full" onClick={() => useStore.getState().addAnnotation(cabinet.id, { target: { kind: 'door', id: door.id } })}><MessageSquarePlus size={13} /> 为此门板添加文字说明</button>
      </div>
    </Section>
  )
}

function DrawerProps({ cabinet, drawer, update, toggle }: {
  cabinet: Cabinet; drawer: Drawer; update: (c: string, id: string, p: Partial<Drawer>) => void; toggle: () => void
}) {
  return (
    <Section title={`选中抽屉 · ${drawer.name}`}>
      <div className="field-grid">
        <NumberField label="宽" value={drawer.size[0]} min={1} onChange={(v) => update(cabinet.id, drawer.id, { size: [v, drawer.size[1], drawer.size[2]] })} />
        <NumberField label="高" value={drawer.size[1]} min={1} onChange={(v) => update(cabinet.id, drawer.id, { size: [drawer.size[0], v, drawer.size[2]] })} />
        <NumberField label="深" value={drawer.size[2]} min={1} onChange={(v) => update(cabinet.id, drawer.id, { size: [drawer.size[0], drawer.size[1], v] })} />
        <NumberField label="拉出距离" value={drawer.extension} min={0} onChange={(v) => update(cabinet.id, drawer.id, { extension: Math.max(0, v) })} />
      </div>
      <div className="toggle-row">
        <label><input type="checkbox" checked={drawer.softClose} onChange={(e) => update(cabinet.id, drawer.id, { softClose: e.target.checked })} /> 缓冲滑轨</label>
        <label><input type="checkbox" checked={drawer.visible} onChange={(e) => update(cabinet.id, drawer.id, { visible: e.target.checked })} /> 显示</label>
      </div>
      <button className="btn primary small full" onClick={toggle}><RotateCw size={13} /> {drawer.extension > 0 ? '收回抽屉' : '拉出抽屉'}</button>
      <div className="prop-actions">
        <button className="btn outline small full" onClick={() => useStore.getState().addAnnotation(cabinet.id, { target: { kind: 'drawer', id: drawer.id } })}><MessageSquarePlus size={13} /> 为此抽屉添加文字说明</button>
      </div>
    </Section>
  )
}

function HardwareProps({ cabinet, hardware, update, remove }: {
  cabinet: Cabinet; hardware: Hardware
  update: (c: string, id: string, p: Partial<Hardware>) => void
  remove: (c: string, id: string) => void
}) {
  return (
    <Section title={`选中五金 · ${hardware.name}`}>
      <div className="field-grid">
        <NumberField label="宽" value={hardware.size[0]} min={1} onChange={(v) => update(cabinet.id, hardware.id, { size: [v, hardware.size[1], hardware.size[2]] })} />
        <NumberField label="高" value={hardware.size[1]} min={1} onChange={(v) => update(cabinet.id, hardware.id, { size: [hardware.size[0], v, hardware.size[2]] })} />
        <NumberField label="深" value={hardware.size[2]} min={1} onChange={(v) => update(cabinet.id, hardware.id, { size: [hardware.size[0], hardware.size[1], v] })} />
        <NumberField label="旋转角" value={hardware.spin} suffix="°" onChange={(v) => update(cabinet.id, hardware.id, { spin: v })} />
        <NumberField label="拉出" value={hardware.extended} min={0} onChange={(v) => update(cabinet.id, hardware.id, { extended: Math.max(0, v) })} />
      </div>
      <div className="field-grid">
        <NumberField label="X" value={hardware.position[0]} onChange={(v) => update(cabinet.id, hardware.id, { position: [v, hardware.position[1], hardware.position[2]] })} />
        <NumberField label="Y" value={hardware.position[1]} onChange={(v) => update(cabinet.id, hardware.id, { position: [hardware.position[0], v, hardware.position[2]] })} />
        <NumberField label="Z" value={hardware.position[2]} onChange={(v) => update(cabinet.id, hardware.id, { position: [hardware.position[0], hardware.position[1], v] })} />
      </div>
      <div className="prop-actions">
        <button className="btn outline small full" onClick={() => useStore.getState().addAnnotation(cabinet.id, { target: { kind: 'hardware', id: hardware.id } })}><MessageSquarePlus size={13} /> 为此五金添加文字说明</button>
        <button className="btn danger small full" onClick={() => remove(cabinet.id, hardware.id)}>删除该五金</button>
      </div>
    </Section>
  )
}

function AnnotationProps({ cabinet, annotation, update, remove }: {
  cabinet: Cabinet; annotation: Annotation
  update: (c: string, id: string, patch: Partial<Annotation>) => void
  remove: (c: string, id: string) => void
}) {
  const attachedToPart = !!annotation.target && annotation.target.kind !== 'cabinet'
  const detach = () => {
    const { position } = resolveAnnotation(cabinet, annotation)
    update(cabinet.id, annotation.id, { target: undefined, position })
  }
  return (
    <Section title="选中文字说明">
      <label className="field"><span>说明内容（可换行，最多显示 6 行）</span>
        <textarea className="annotation-input" rows={3} autoFocus value={annotation.text}
          placeholder={'例如：长衣区 · 挂大衣、风衣\n高度 1400mm'}
          onChange={(e) => update(cabinet.id, annotation.id, { text: e.target.value })} />
      </label>
      <div className="field-note">显示在 3D 视图、各 2D 图纸以及导出的图片 / PDF 中。关联：{describeAnnotationTarget(cabinet, annotation.target)}</div>
      {attachedToPart && (
        <button className="btn ghost small full" onClick={detach}><Unlink size={13} /> 解除部件关联（改为独立标注）</button>
      )}
      <div className="field-grid">
        <NumberField label={annotation.target ? 'X 偏移' : 'X 坐标'} value={annotation.position[0]} onChange={(v) => update(cabinet.id, annotation.id, { position: [v, annotation.position[1], annotation.position[2]] })} />
        <NumberField label={annotation.target ? 'Y 偏移' : 'Y 坐标'} value={annotation.position[1]} onChange={(v) => update(cabinet.id, annotation.id, { position: [annotation.position[0], v, annotation.position[2]] })} />
        <NumberField label={annotation.target ? 'Z 偏移' : 'Z 坐标'} value={annotation.position[2]} onChange={(v) => update(cabinet.id, annotation.id, { position: [annotation.position[0], annotation.position[1], v] })} />
      </div>
      <div className="toggle-row">
        <label><input type="checkbox" checked={annotation.visible} onChange={(e) => update(cabinet.id, annotation.id, { visible: e.target.checked })} /> 显示说明</label>
      </div>
      <div className="prop-actions">
        <button className="btn danger small full" onClick={() => remove(cabinet.id, annotation.id)}>删除该说明</button>
      </div>
    </Section>
  )
}
