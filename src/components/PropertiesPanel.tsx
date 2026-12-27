import { useRef, useState } from 'react'
import { ChevronDown, Info, Ruler, Sparkles, Plus, Minus, RotateCw, MessageSquarePlus, Type, Unlink, Copy, Upload, AlertTriangle, Wrench, Check, Circle, Square, Trash2, Pentagon, PenLine, Maximize2 } from 'lucide-react'
import { RULES } from '../engine/calc'
import { DOOR_TYPES, SHAPES } from '../data/catalog'
import { COLOR_SWATCHES, MATERIAL_TYPE_LABELS, defaultSurface, needsSecondColor } from '../data/materials'
import { uid } from '../data/factory'
import { addVertex, removeVertex } from '../engine/geometry'
import { describeAnnotationTarget, resolveAnnotation } from '../engine/annotations'
import { checkHardwareFit, hardwareOpenLabel, isFixtureProduct, sinkCutout } from '../engine/hardware'
import { hingeCountFor } from '../engine/features'
import { sketchStats } from '../engine/sketch'
import { DRAWN_MODE_LABEL, drawnStats } from '../engine/drawn'
import { DOOR_COVER_LABELS } from '../data/production'
import { OPENING_FILL_LABELS, OPENING_KIND_LABELS, isOpeningUnsupported, openingSummary, validateDoorOpenings } from '../engine/openings'
import {
  CABINET_CATEGORY_LABELS, FINISH_OPTIONS, HARDWARE_CATEGORY_LABELS, MODEL3D_LABELS,
  SPEC_CONFIDENCE_LABELS, SPEC_SOURCE_LABELS, findHardwareProduct,
} from '../data/hardwareProducts'
import { materialSwatchStyle, shadeColor, toColorInput } from '../utils/materialSwatch'
import { useStore } from '../store/useStore'
import type { Annotation, Cabinet, Door, DoorOpening, Drawer, Hardware, HardwareProduct, Material, MaterialType, Panel } from '../types'

const STRUCT_PARAM_LABELS: Record<string, string> = {
  levels: '层数', postSize: '柱径', platformSize: '跳台尺寸', house: '猫窝 / 城堡屋',
  toys: '逗猫球', hammock: '吊床', towers: '塔数量', bridges: '跳桥',
  uprights: '立柱数量', shelfDepth: '层板深度', hanger: '挂衣杆',
}

const PANEL_KIND_LABELS: Record<string, string> = {
  leftSide: '左侧板', rightSide: '右侧板', top: '顶板', bottom: '底板', back: '背板',
  fixedShelf: '固定层板', adjustableShelf: '活动层板', divider: '竖隔板',
  drawerFront: '抽屉面板', drawerSide: '抽屉侧板', drawerBottom: '抽屉底板',
  toeKick: '踢脚板', filler: '收口板', edgePanel: '边立板', arcPanel: '弧形立板', cornerBrace: '凹角连接板',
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
  const fitResult = useStore((s) => s.fitResult)
  const {
    updateCabinet, updatePanel, updateDoor, updateDrawer, updateHardware, removePanel, removeHardware,
    toggleDoor, toggleDrawer, addAnnotation, updateAnnotation, removeAnnotation, selectPart,
    addHardwareProduct, clearFitResult, setOutlineOpen, openSketch, openDrawn, openCabinetEditor,
  } = useStore()
  const cabinet = project?.cabinets.find((c) => c.id === cabinetId)

  if (!project) return null
  if (!cabinet) return (
    <aside className="properties">
      <div className="panel-title">属性设置</div>
      <div className="prop-empty"><Info size={28} /><strong>未选择柜体</strong><span>从左侧组件库添加柜体或直接添加板件（会自动创建「自由拼装区」），也可以在视图中点选柜体 / 板件 / 自由木板</span></div>
    </aside>
  )
  const isFree = !!cabinet.freeform

  const panel = selection?.kind === 'panel' ? cabinet.panels.find((p) => p.id === selection.id) : undefined
  const door = selection?.kind === 'door' ? cabinet.doors.find((p) => p.id === selection.id) : undefined
  const drawer = selection?.kind === 'drawer' ? cabinet.drawers.find((p) => p.id === selection.id) : undefined
  const hardware = selection?.kind === 'hardware' ? cabinet.hardware.find((p) => p.id === selection.id) : undefined
  const annotations = cabinet.annotations ?? []
  const annotation = selection?.kind === 'annotation' ? annotations.find((a) => a.id === selection.id) : undefined
  const materialPart: { name: string; materialId: string } | undefined =
    selection?.kind === 'panel' ? cabinet.panels.find((p) => p.id === selection.id)
      : selection?.kind === 'door' ? cabinet.doors.find((p) => p.id === selection.id)
        : selection?.kind === 'drawer' ? cabinet.drawers.find((p) => p.id === selection.id)
          : selection?.kind === 'hardware' ? cabinet.hardware.find((p) => p.id === selection.id)
            : undefined
  const targetMaterialId = materialPart?.materialId ?? cabinet.materialId
  const materialPartName = materialPart?.name
  const materialTargetLabel = materialPart
    ? `选中部件 · ${materialPart.name}`
    : isFree ? `整个自由拼装区 · ${cabinet.name}（全部自由板件）` : `整个柜体 · ${cabinet.name}（板件/门板/抽屉）`

  const setParam = (key: string, value: number | string) => updateCabinet(cabinet.id, { shapeParams: { ...cabinet.shapeParams, [key]: value } })
  const setStructParam = (key: string, value: number | string) => {
    if (!cabinet.structure) return
    updateCabinet(cabinet.id, { structure: { type: cabinet.structure.type, params: { ...cabinet.structure.params, [key]: value } } })
  }

  return (
    <aside className="properties">
      <div className="panel-title">属性设置</div>
      <div className="properties-scroll">
        {fitResult && (
          <div className={`fit-errors ${fitResult.ok ? 'warn-only' : ''}`} role="alert">
            <div className="fit-title">
              <AlertTriangle size={13} />
              {fitResult.ok ? `安装提示 · ${fitResult.product.name}` : `无法安装「${fitResult.product.name}」`}
            </div>
            {fitResult.errors.length > 0 && <ul>{fitResult.errors.map((err, i) => <li key={i}>{err.message}</li>)}</ul>}
            {fitResult.warnings.length > 0 && <ul className="fit-warns">{fitResult.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>}
            <div className="button-row">
              {!fitResult.ok && (
                <button className="btn danger small" onClick={() => addHardwareProduct(cabinet.id, fitResult.product.id, { force: true })}>
                  <Wrench size={12} /> 强制安装
                </button>
              )}
              <button className="btn ghost small" onClick={clearFitResult}>关闭提示</button>
            </div>
          </div>
        )}
        {isFree && (
          <Section title="自由拼装区">
            <div className="field name-field"><span>名称</span><input value={cabinet.name} onChange={(e) => updateCabinet(cabinet.id, { name: e.target.value })} /></div>
            <div className="field-note">
              这里没有整柜规则，全部由你自由拼装：用顶部「加板」加层板 / 竖隔板 / 背景板，点中板件后在 3D 拖红(X)/绿(Y)/蓝(Z)圆点、在 2D 用「移动」工具拖动，拖蓝色缩放手柄调大小，用「切割」划线一分为二；也可以在这里直接改选中板件的尺寸与坐标。
            </div>
            <div className="field-note">当前共 <strong>{cabinet.panels.length}</strong> 块板件、<strong>{cabinet.hardware.length}</strong> 个五金 / 猫具组件。（整柜的层板/抽屉等自动参数不适用于自由拼装区）</div>
          </Section>
        )}
        {!isFree && cabinet.sketch && (() => {
          const stats = sketchStats(cabinet)
          return (
            <Section title="自由画柜 · 草图分区">
              <div className="field name-field"><span>名称</span><input value={cabinet.name} onChange={(e) => updateCabinet(cabinet.id, { name: e.target.value })} /></div>
              <div className="field-note" data-sketch-summary>
                由「自由画柜」画线生成：<strong>{stats?.cells ?? 0}</strong> 个分区
                {stats?.hanging ? ` · 挂衣区 ${stats.hanging}` : ''}
                {stats?.niche ? ` · 展示格 ${stats.niche}` : ''}
                {stats?.shelves ? ` · 层板格 ${stats.shelves}` : ''}
                {stats?.shoe ? ` · 鞋架 ${stats.shoe}` : ''}
                ；门板 <strong>{stats?.doors ?? 0}</strong> 扇 · 抽屉 <strong>{stats?.drawers ?? 0}</strong> 个 · 板件 <strong>{stats?.panels ?? 0}</strong> 块 · 五金 <strong>{stats?.hardware ?? 0}</strong> 件。
              </div>
              <div className="field-note">板件 / 门板 / 抽屉 / 挂衣杆 / 灯带全部由草图分区自动生成，尺寸重算时原样保留；想改布局（挪分隔线、换功能）请回到画柜编辑器。</div>
              <div className="button-row">
                <button className="btn outline small full" data-reedit-sketch onClick={() => openSketch(cabinet.id)}><PenLine size={13} /> 重新进入画柜编辑（改线 / 换功能）</button>
              </div>
              <div className="button-row">
                <button className="btn ghost small full" data-add-metal-frame disabled={cabinet.structure?.type === 'metalFrame'}
                  onClick={() => updateCabinet(cabinet.id, { structure: { type: 'metalFrame', params: { mount: 'both', uprights: 4, levels: 4, postSize: 35, shelfDepth: Math.max(200, Math.min(450, cabinet.depth - 60)), hanger: 1 } } })}
                  title="给画柜生成的柜体加一套金属支架框架（立柱 + 层板 + 挂衣杆）；生成后每个部件都可用移动工具拖动/改尺寸，上下左右前后都能调">
                  {cabinet.structure?.type === 'metalFrame' ? '已加金属框架（选中部件后可移动 / 改尺寸）' : '加金属结构（框架立柱 + 层板 + 挂衣杆）'}
                </button>
              </div>
              <div className="button-row">
                <button className="btn ghost small full" data-open-sketch-new onClick={() => openSketch(null)}><PenLine size={13} /> 另画一个新柜子</button>
              </div>
            </Section>
          )
        })()}
        {!isFree && !cabinet.sketch && cabinet.drawn && (() => {
          const ds = drawnStats(cabinet)
          return (
            <Section title={`手绘结构 · ${DRAWN_MODE_LABEL[cabinet.drawn!.mode]}`}>
              <div className="field name-field"><span>名称</span><input data-drawn-cab-name value={cabinet.name} onChange={(e) => updateCabinet(cabinet.id, { name: e.target.value })} /></div>
              <div className="field-grid">
                <NumberField label="整体宽度 W" value={cabinet.width} min={300} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { width: v })} />
                <NumberField label="整体高度 H" value={cabinet.height} min={300} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { height: v })} />
                <NumberField label="深度 D" value={cabinet.depth} min={150} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { depth: v })} />
              </div>
              <div className="field-note" data-drawn-summary>
                由「手绘架体」笔触自动生成：笔触部件 <strong>{ds?.units ?? 0}</strong> 个（{cabinet.drawn!.mode === 'metal' ? '立柱 / 网格层板 / 挂衣杆' : '剑麻柱 / 跳台 / 猫窝 / 爬梯 / 吊床 / 跳桥'}）· 自动匹配零件 <strong>{ds?.autoMatched ?? 0}</strong> 个 · 共 <strong>{ds?.hardware ?? 0}</strong> 个组件。
              </div>
              <div className="field-note">点选任意部件后：用工具栏「移动」拖到任意位置（上下左右前后跟随笔触）、「旋转」转向，或在下方改尺寸 / 材质 / 删除；改笔触布局或重新画请点下面按钮。自动匹配的托臂 / 挂衣杆支架 / 底座被删除后重算不再出现，重新保存手绘结构会恢复。</div>
              <div className="button-row">
                <button className="btn outline small full" data-edit-drawn onClick={() => openDrawn(cabinet.id)}><PenLine size={13} /> 重新编辑手绘结构（改笔触 / 加层板 / 加柱子）</button>
              </div>
              <div className="button-row">
                <button className="btn ghost small full" data-open-drawn-new onClick={() => openDrawn(null)}><PenLine size={13} /> 另画一个新架子（金属置衣区 / 猫爬架）</button>
              </div>
            </Section>
          )
        })()}
        {!isFree && !cabinet.sketch && !cabinet.drawn && (
        <Section title="柜体基本参数">
          <div className="field name-field"><span>名称</span><input value={cabinet.name} onChange={(e) => updateCabinet(cabinet.id, { name: e.target.value })} /></div>
          <label className="field"><span>柜体类型</span><select value={cabinet.shape} onChange={(e) => updateCabinet(cabinet.id, { shape: e.target.value as Cabinet['shape'], outline: [], contour: undefined })}>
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
          <div className="button-row">
            <button className="btn outline small full" data-open-cabinet-quick onClick={() => openCabinetEditor(cabinet.id)} title="弹窗修改宽/高/深、柜体类型与结构参数；也可在 2D/3D 双击柜体，或选中后直接拖 6 向缩放手柄改变宽、高、深">
              <Maximize2 size={13} /> 快速编辑尺寸与形状（宽 / 高 / 深 · 双击柜体也可打开）
            </button>
          </div>
          <p className="field-note">拖动手柄改大小：3D 中选中柜体或部件后拖 6 个圆点（红 X 宽 / 绿 Y 高 / 蓝 Z 深），2D 中拖蓝色方形手柄（正/侧/俯视图分别对应宽 / 高 / 深）；双击板件可进入板件笔触编辑改尺寸与形状。</p>
        </Section>
        )}

        <MaterialSection cabinet={cabinet} materials={project.materials} materialId={targetMaterialId} targetLabel={materialTargetLabel} partName={materialPartName} />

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

        {!isFree && !cabinet.sketch && (<Section title="板材与结构" defaultOpen={false}>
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
          {(cabinet.removedIds?.length ?? 0) > 0 && (
            <div className="button-row">
              <button className="btn outline small full" onClick={() => updateCabinet(cabinet.id, { removedIds: [] })}>
                恢复已删除的自动部件（{cabinet.removedIds!.length}）
              </button>
            </div>
          )}
        </Section>)}

        {!isFree && !cabinet.sketch && (<Section title="异形参数" defaultOpen={false}>
          <div className="button-row">
            <button className="btn outline small full" data-open-outline-from-panel onClick={() => setOutlineOpen(true)}><Plus size={13} /> 打开异形轮廓编辑器（自由绘制 / 拖动节点 / 圆弧曲线 / 网格与角度吸附）</button>
          </div>
          {cabinet.shape === 'slopedTop' && (
            <>
              <label className="field"><span>斜顶方向</span>
                <select data-shape-param="slopeMode" value={String(cabinet.shapeParams.slopeMode ?? 'front')} onChange={(e) => setParam('slopeMode', e.target.value)}>
                  <option value="front">前高后低（进深方向）</option>
                  <option value="back">后高前低（进深方向）</option>
                  <option value="both">前后双斜（进深方向）</option>
                  <option value="left">左高右低（宽度方向）</option>
                  <option value="right">右高左低（宽度方向）</option>
                  <option value="bothSides">左右双斜（宽度方向）</option>
                  <option value="multi">多段折线斜顶</option>
                  <option value="roof">按屋顶轮廓</option>
                </select>
              </label>
              <div className="field-grid">
                <NumberField label="斜顶落差" value={Number(cabinet.shapeParams.slope ?? 300)} onChange={(v) => setParam('slope', v)} />
                {['back', 'both', 'bothSides'].includes(String(cabinet.shapeParams.slopeMode ?? 'front')) && (
                  <NumberField label="另一侧落差" value={Number(cabinet.shapeParams.slopeBack ?? cabinet.shapeParams.slope ?? 300)} onChange={(v) => setParam('slopeBack', v)} />
                )}
              </div>
              {['multi', 'roof'].includes(String(cabinet.shapeParams.slopeMode ?? 'front')) && (
                <label className="field"><span>屋顶轮廓（位置:相对落差，逗号分隔）</span>
                  <input data-shape-param="roofProfile" placeholder="0:0.5, 0.35:0, 0.65:0.35, 1:0.6" value={String(cabinet.shapeParams.roofProfile ?? '')} onChange={(e) => setParam('roofProfile', e.target.value)} />
                </label>
              )}
              <div className="field-note">进深方向斜顶生成斜边侧板 + 斜顶封板；宽度方向 / 多段 / 屋顶轮廓生成前后斜顶封板 + 分段斜顶板。门板按最低点矩形下料需现场裁切，生产中心会给出人工调整提示。</div>
            </>
          )}
          {['L', 'U', 'corner'].includes(cabinet.shape) && <NumberField label="柜体臂厚" value={Number(cabinet.shapeParams.arm ?? Math.min(cabinet.width, cabinet.depth) * 0.42)} onChange={(v) => setParam('arm', v)} />}
          {cabinet.shape === 'concave' && (
            <>
              <label className="field"><span>凹口方向</span>
                <select data-shape-param="notchSide" value={String(cabinet.shapeParams.notchSide ?? 'front')} onChange={(e) => setParam('notchSide', e.target.value)}>
                  <option value="front">前侧凹口</option>
                  <option value="back">后侧凹口</option>
                  <option value="left">左侧凹口</option>
                  <option value="right">右侧凹口</option>
                </select>
              </label>
              <div className="field-grid">
                <NumberField label="凹口深度" value={Number(cabinet.shapeParams.notch ?? Math.min(cabinet.width, cabinet.depth) * 0.45)} onChange={(v) => setParam('notch', v)} />
                <NumberField label="凹口宽度" value={Number(cabinet.shapeParams.notchWidth ?? cabinet.width * 0.45)} onChange={(v) => setParam('notchWidth', v)} />
              </div>
              <div className="field-note">凹角处自动生成上下两块凹角连接板（cornerBrace），并在需人工配钻处给出提示。</div>
            </>
          )}
          {cabinet.shape === 'bevel' && (
            <>
              <label className="field"><span>斜角位置</span>
                <select data-shape-param="bevelSide" value={String(cabinet.shapeParams.bevelSide ?? 'left')} onChange={(e) => setParam('bevelSide', e.target.value)}>
                  <option value="left">左侧单斜</option>
                  <option value="right">右侧单斜</option>
                  <option value="both">双侧斜角</option>
                  <option value="multi">多段斜边</option>
                </select>
              </label>
              <div className="field-grid">
                <NumberField label="切角尺寸" value={Number(cabinet.shapeParams.bevel ?? 200)} onChange={(v) => setParam('bevel', v)} />
                {['both', 'multi'].includes(String(cabinet.shapeParams.bevelSide ?? 'left')) && (
                  <NumberField label="第二切角尺寸" value={Number(cabinet.shapeParams.bevel2 ?? cabinet.shapeParams.bevel ?? 200)} onChange={(v) => setParam('bevel2', v)} />
                )}
              </div>
            </>
          )}
          {cabinet.shape === 'arc' && (() => {
            const mode = String(cabinet.shapeParams.arcMode ?? 'convex')
            return (
              <>
                <label className="field"><span>弧形模式</span>
                  <select data-shape-param="arcMode" value={mode} onChange={(e) => setParam('arcMode', e.target.value)}>
                    <option value="convex">外凸弧形（前边外凸）</option>
                    <option value="concave">内凹弧形（前边内凹）</option>
                    <option value="semi">半圆弧</option>
                    <option value="quarter">1/4 圆</option>
                    <option value="multi">多段弧形</option>
                    <option value="lineArc">弧直组合</option>
                  </select>
                </label>
                <div className="field-grid">
                  {['convex', 'concave', 'multi', 'lineArc'].includes(mode) && (
                    <NumberField label="弧形凸出" value={Number(cabinet.shapeParams.bulge ?? Math.min(cabinet.width, cabinet.depth) * 0.22)} onChange={(v) => setParam('bulge', v)} />
                  )}
                  {mode === 'multi' && <NumberField label="第二段弧形凸出" value={Number(cabinet.shapeParams.bulge2 ?? Math.min(cabinet.width, cabinet.depth) * 0.13)} onChange={(v) => setParam('bulge2', v)} />}
                  {mode === 'lineArc' && <NumberField label="弧直分界位置" value={Number(cabinet.shapeParams.arcSplit ?? cabinet.width * 0.45)} onChange={(v) => setParam('arcSplit', v)} />}
                </div>
                <div className="field-note">弧形边自动生成弧形立板（arcPanel）与弧形门板，附带弧长 / 弦长 / 弧高 / 半径参数；弧形板按展开图放样加工。</div>
              </>
            )
          })()}
          {cabinet.shape === 'trapezoid' && (
            <>
              <div className="field-grid">
                <NumberField label="左侧收窄（负=加宽）" value={Number(cabinet.shapeParams.insetLeft ?? cabinet.shapeParams.inset ?? 120)} onChange={(v) => setParam('insetLeft', v)} />
                <NumberField label="右侧收窄（负=加宽）" value={Number(cabinet.shapeParams.insetRight ?? cabinet.shapeParams.inset ?? 120)} onChange={(v) => setParam('insetRight', v)} />
              </div>
              <div className="button-row">
                <button className="btn ghost small" data-trapezoid-sym onClick={() => { const b = Number(cabinet.shapeParams.inset ?? 120); updateCabinet(cabinet.id, { shapeParams: { ...cabinet.shapeParams, insetLeft: b, insetRight: b } }) }}>恢复左右对称</button>
              </div>
            </>
          )}
          {cabinet.shape === 'polygon' && (
            <>
              <div className="field-grid">
                <NumberField label="边数" value={Number(cabinet.shapeParams.sides ?? 6)} step={1} min={3} max={24} suffix="边" onChange={(v) => setParam('sides', Math.round(v))} />
                <NumberField label="旋转角" value={Number(cabinet.shapeParams.rotation ?? 0)} step={5} suffix="°" onChange={(v) => setParam('rotation', v)} />
              </div>
              <label className="checkbox-inline"><input type="checkbox" data-shape-param="irregular" checked={Number(cabinet.shapeParams.irregular ?? 0) > 0} onChange={(e) => setParam('irregular', e.target.checked ? 1 : 0)} /> 不规则多边形（边长 / 角度不均匀）</label>
              <div className="field-note">默认 6 边为切角六边形；设置边数 3 ~ 24 生成任意正多边形。</div>
            </>
          )}
          {cabinet.shape === 'custom' && (
            <>
              <div className="field-note">当前为自定义轮廓：{cabinet.outline.length} 个节点{cabinet.contour?.segs?.some((s) => s.type) ? '，' + cabinet.contour.segs.filter((s) => s.type).length + ' 条圆弧/曲线边' : ''}。点击上方「打开异形轮廓编辑器」拖动节点、插入/删除节点、设置边长/角度/圆弧/曲线，或到「轮廓图」视图直接拖动蓝色节点。</div>
              <div className="button-row">
                <button className="btn ghost small" onClick={() => updateCabinet(cabinet.id, { outline: addVertex(cabinet.outline, 0) })}><Plus size={13} /> 增加节点</button>
                <button className="btn ghost small" onClick={() => updateCabinet(cabinet.id, { outline: removeVertex(cabinet.outline, 0) })}><Minus size={13} /> 删除节点</button>
              </div>
            </>
          )}
          {!['slopedTop', 'L', 'U', 'corner', 'concave', 'bevel', 'arc', 'trapezoid', 'polygon', 'custom'].includes(cabinet.shape) && (
            <div className="field-note">当前为标准矩形柜体，无额外异形参数；点击上方「打开异形轮廓编辑器」可切换为凹形 / 斜角 / 梯形 / 弧形 / 多边形或自由绘制轮廓。</div>
          )}
          {(cabinet.manualNotes?.length ?? 0) > 0 && (
            <div className="manual-notes" data-manual-notes={cabinet.manualNotes!.length}>
              <strong><AlertTriangle size={13} /> 需人工调整的零件（{cabinet.manualNotes!.length}）</strong>
              <ul>{cabinet.manualNotes!.map((n, i) => <li key={n.id + i}><span>{n.name}</span>{n.reason}</li>)}</ul>
            </div>
          )}
        </Section>)}

        {!isFree && cabinet.structure && cabinet.structure.type !== 'none' && (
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

        {!isFree && (<Section title="位置与旋转" defaultOpen={false}>
          <div className="field-grid">
            <NumberField label="X 位置" value={cabinet.position[0]} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { position: [v, cabinet.position[1], cabinet.position[2]] }, false)} />
            <NumberField label="Y 位置" value={cabinet.position[1]} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { position: [cabinet.position[0], v, cabinet.position[2]] }, false)} />
            <NumberField label="Z 位置" value={cabinet.position[2]} suffix="mm" onChange={(v) => updateCabinet(cabinet.id, { position: [cabinet.position[0], cabinet.position[1], v] }, false)} />
          </div>
          <NumberField label="水平旋转" value={(cabinet.rotationY * 180) / Math.PI} suffix="°" step={5} onChange={(v) => updateCabinet(cabinet.id, { rotationY: (v * Math.PI) / 180 }, false)} />
        </Section>)}

        {panel && <PanelProps cabinet={cabinet} panel={panel} update={updatePanel} remove={removePanel} />}
        {door && <DoorProps cabinet={cabinet} door={door} update={updateDoor} toggle={() => toggleDoor(cabinet.id, door.id)} />}
        {drawer && <DrawerProps cabinet={cabinet} drawer={drawer} update={updateDrawer} toggle={() => toggleDrawer(cabinet.id, drawer.id)} />}
        {hardware && <HardwareProps cabinet={cabinet} hardware={hardware} update={updateHardware} remove={removeHardware} />}
        {annotation && <AnnotationProps cabinet={cabinet} annotation={annotation} update={updateAnnotation} remove={removeAnnotation} />}

        {measuring && (
          <Section title="测量结果">
            <div className="measure-box">
              {!isFree && <div><span>柜体尺寸</span><strong>{cabinet.width} × {cabinet.height} × {cabinet.depth} mm</strong></div>}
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

function MaterialSection({ cabinet, materials, materialId, targetLabel, partName }: {
  cabinet: Cabinet
  materials: Material[]
  materialId: string
  targetLabel: string
  partName?: string
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const editMaterial = useStore((s) => s.editMaterial)
  const applyMaterial = useStore((s) => s.applyMaterial)
  const addMaterial = useStore((s) => s.addMaterial)
  const toast = (msg: string) => {
    useStore.getState().showToast(msg)
    setTimeout(() => useStore.getState().showToast(null), 2600)
  }
  const material = materials.find((m) => m.id === materialId) ?? materials[0]
  if (!material) return null
  const update = (patch: Partial<Material>) => {
    const forked = editMaterial(cabinet.id, material.id, patch)
    if (forked) {
      toast(partName
        ? `已为「${partName}」单独复制材质并修改，其他部件不变`
        : `已为${cabinet.freeform ? '自由拼装区' : '柜体'}「${cabinet.name}」单独复制材质并修改，其他${cabinet.freeform ? '板件与五金' : '柜体与五金'}不变`)
    }
  }

  const saveAsNew = () => {
    const id = uid()
    addMaterial({ ...material, id, name: `${material.name} 副本` })
    applyMaterial(cabinet.id, id)
    toast(partName ? `已另存并应用到「${partName}」` : (cabinet.freeform ? '已另存并应用到整个自由拼装区' : '已另存并应用到整柜'))
  }

  const changeType = (type: MaterialType) => {
    // 切换纹理类型时同步该类型的默认质感，避免玻璃 → 木纹后仍保持半透明、金属却无金属感
    const patch: Partial<Material> = { type, ...defaultSurface(type) }
    if (needsSecondColor(type) && !material.color2) patch.color2 = shadeColor(material.color, -0.28)
    update(patch)
  }

  const uploadTexture = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const id = uid()
      addMaterial({
        id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 16), type: 'texture',
        color: '#ffffff', roughness: 0.7, metalness: 0, opacity: 1, textureData: String(reader.result),
      })
      applyMaterial(cabinet.id, id)
      toast('已上传纹理并应用到当前部件')
    }
    reader.readAsDataURL(file)
  }

  return (
    <Section title="颜色与材质">
      <div className="field-note">当前应用到：<strong className="material-target">{targetLabel}</strong>。点下方色块整体切换材质，或直接改颜色、纹理与质感。</div>
      <div className="material-grid" role="group" aria-label="材质库">
        {materials.map((m) => (
          <button key={m.id} type="button" className={`material-chip ${m.id === materialId ? 'active' : ''}`}
            title={`${m.name}（${MATERIAL_TYPE_LABELS[m.type]}）`} data-material-id={m.id} onClick={() => applyMaterial(cabinet.id, m.id)}>
            <span className="material-chip-swatch" style={materialSwatchStyle(m)} />
            <small>{m.name}</small>
          </button>
        ))}
      </div>

      <div className="material-editor">
        <div className="material-editor-title">编辑材质：{material.name}</div>
        <label className="field"><span>材质名称</span>
          <input value={material.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <label className="field"><span>表面纹理</span>
          <select value={material.type} onChange={(e) => changeType(e.target.value as MaterialType)}>
            {Object.entries(MATERIAL_TYPE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <div className="color-fields">
          <label className="color-field"><span>主色</span>
            <input type="color" value={toColorInput(material.color)} onChange={(e) => update({ color: e.target.value })} />
            <em>{material.color}</em>
          </label>
          {needsSecondColor(material.type) && (
            <label className="color-field"><span>纹理色</span>
              <input type="color" value={toColorInput(material.color2 ?? material.color)} onChange={(e) => update({ color2: e.target.value })} />
              <em>{material.color2 ?? material.color}</em>
            </label>
          )}
        </div>
        <div className="color-palette" aria-label="常用颜色">
          {COLOR_SWATCHES.map((c) => (
            <button key={c.name} type="button" className="palette-dot" title={c.name}
              style={{ background: c.color2 ? `linear-gradient(135deg, ${c.color} 0 50%, ${c.color2} 50% 100%)` : c.color }}
              onClick={() => update(needsSecondColor(material.type) ? { color: c.color, color2: c.color2 ?? shadeColor(c.color, -0.25) } : { color: c.color })} />
          ))}
        </div>
        <label className="range-field"><span>粗糙度 <em>{material.roughness.toFixed(2)}</em></span>
          <input type="range" min={0} max={1} step={0.05} value={material.roughness} onChange={(e) => update({ roughness: Number(e.target.value) })} />
        </label>
        <label className="range-field"><span>金属度 <em>{material.metalness.toFixed(2)}</em></span>
          <input type="range" min={0} max={1} step={0.05} value={material.metalness} onChange={(e) => update({ metalness: Number(e.target.value) })} />
        </label>
        <label className="range-field"><span>不透明度 <em>{material.opacity.toFixed(2)}</em></span>
          <input type="range" min={0.1} max={1} step={0.05} value={material.opacity} onChange={(e) => update({ opacity: Number(e.target.value) })} />
        </label>
      </div>
      <div className="button-row">
        <button type="button" className="btn outline small" onClick={saveAsNew}><Copy size={13} /> 另存为新材质</button>
        <button type="button" className="btn outline small" onClick={() => fileRef.current?.click()}><Upload size={13} /> 上传纹理</button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadTexture(f); e.target.value = '' }} />
      <div className="field-note">
        {partName
          ? `只改当前选中的「${partName}」：若它正与其他部件共用材质，会自动复制出一份专属材质再修改，其他部件、柜体和五金都不受影响。`
          : cabinet.freeform
            ? `改颜色会应用到整个自由拼装区「${cabinet.name}」的所有板件（五金保持自身材质）；若该材质还被其他柜体或部件使用，会自动复制一份，不会误改它们。`
            : `改颜色会应用到整个柜体「${cabinet.name}」的板件、门板与抽屉（五金保持自身材质）；若该材质还被其他柜体或五金使用，会自动复制一份，不会误改它们。`}
      </div>
    </Section>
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
        <button className="btn outline small full" data-open-board-cut onClick={() => useStore.getState().openBoardCut(cabinet.id, panel.id)}><Ruler size={13} /> 笔触编辑板件（画圆开孔 / 画线切分块）</button>
        <button className="btn outline small full" onClick={() => useStore.getState().addAnnotation(cabinet.id, { target: { kind: 'panel', id: panel.id } })}><MessageSquarePlus size={13} /> 为此板件添加文字说明</button>
        <button className="btn danger small full" onClick={() => remove(cabinet.id, panel.id)}>删除该板件</button>
      </div>
    </Section>
  )
}

function DoorProps({ cabinet, door, update, toggle }: {
  cabinet: Cabinet; door: Door; update: (c: string, id: string, p: Partial<Door>) => void; toggle: () => void
}) {
  const production = useStore((s) => s.project?.production)
  const cover: NonNullable<Door['cover']> = (cabinet.shapeParams?.doorCover as NonNullable<Door['cover']> | undefined) ?? production?.doorCover ?? 'full'
  const autoHinges = hingeCountFor(door.size[1], cover, door.type)
  const hingeCount = door.hingeCount ?? autoHinges
  // 门板开口 / 镂空（第四阶段）：坐标相对门板中心（mm），X 向右、Y 向上
  const openings = door.openings ?? []
  const openingIssues = validateDoorOpenings(door)
  const openingUnsupported = isOpeningUnsupported(door)
  const [selOpening, setSelOpening] = useState<string | null>(openings[0]?.id ?? null)
  const setOpenings = (next: DoorOpening[]) => update(cabinet.id, door.id, { openings: next.length ? next : undefined })
  const addOpening = (kind: DoorOpening['kind']) => {
    const id = `op-${uid().slice(0, 8)}`
    let o: DoorOpening
    if (kind === 'circle') {
      o = { id, kind, name: '圆形玻璃窗', cx: 0, cy: 0, r: Math.max(30, Math.round(Math.min(door.size[0], door.size[1]) * 0.16)), fill: 'glass' }
    } else if (kind === 'rect') {
      o = { id, kind, name: '矩形开口', cx: 0, cy: 0, w: Math.max(60, Math.round(door.size[0] * 0.55)), h: Math.max(80, Math.round(door.size[1] * 0.45)), corner: 0, fill: 'hole' }
    } else {
      o = { id, kind, name: '随轮廓玻璃窗', cx: 0, cy: 0, r: 60, corner: 0, fill: 'glass' }
    }
    setOpenings([...openings, o])
    setSelOpening(id)
  }
  const patchOpening = (id: string, patch: Partial<DoorOpening>) => setOpenings(openings.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  const removeOpening = (id: string) => {
    const next = openings.filter((o) => o.id !== id)
    setOpenings(next)
    if (selOpening === id) setSelOpening(next[0]?.id ?? null)
  }
  const curOpening = openings.find((o) => o.id === selOpening) ?? null
  const curSummary = curOpening ? openingSummary(curOpening, door) : null
  return (
    <>
    <Section title={`选中门板 · ${door.name}`}>
      <label className="field"><span>开门方式</span><select value={door.type} onChange={(e) => update(cabinet.id, door.id, { type: e.target.value as Door['type'] })}>
        {DOOR_TYPES.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select></label>
      <div className="field-grid">
        <label className="field"><span>开启方向</span><select data-door-open-dir value={door.openDir ?? 'auto'} onChange={(e) => {
          const v = e.target.value
          const patch: Partial<Door> = v === 'auto' ? { openDir: undefined } : { openDir: v as NonNullable<Door['openDir']> }
          if (v === 'up') { patch.type = 'liftUp'; patch.openAngle = 85; patch.hingeCount = 0 }
          else if (v === 'down') { patch.type = 'flipDown'; patch.openAngle = -85; patch.hingeCount = 0 }
          else if (v === 'slide') { patch.type = 'sliding'; patch.openAngle = 0; patch.hingeCount = 0 }
          else if (v === 'left') { patch.type = door.type === 'double' ? 'double' : 'leftHinge'; patch.hingeSide = 'left' }
          else if (v === 'right') { patch.type = door.type === 'double' ? 'double' : 'rightHinge'; patch.hingeSide = 'right' }
          update(cabinet.id, door.id, patch)
        }}>
          <option value="auto">默认</option>
          <option value="left">左翻（左开）</option>
          <option value="right">右翻（右开）</option>
          <option value="up">上翻</option>
          <option value="down">下翻</option>
          <option value="slide">推拉</option>
        </select></label>
        <label className="checkbox-inline" data-door-glass-toggle><input type="checkbox" checked={!!door.glass} onChange={(e) => update(cabinet.id, door.id, { glass: e.target.checked })} /> 透明玻璃门</label>
      </div>
      <div className="field-grid">
        <NumberField label="宽" value={door.size[0]} min={1} onChange={(v) => update(cabinet.id, door.id, { size: [v, door.size[1], door.size[2]] })} />
        <NumberField label="高" value={door.size[1]} min={1} onChange={(v) => update(cabinet.id, door.id, { size: [door.size[0], v, door.size[2]] })} />
        <NumberField label="厚度" value={door.thickness} min={1} onChange={(v) => update(cabinet.id, door.id, { thickness: v })} />
        <NumberField label="门缝" value={door.gap} min={0} onChange={(v) => update(cabinet.id, door.id, { gap: v })} />
        <NumberField label="开启角度" value={door.openAngle} suffix="°" onChange={(v) => update(cabinet.id, door.id, { openAngle: v })} />
        <NumberField label="铰链数量" value={hingeCount} min={0} suffix="个" onChange={(v) => update(cabinet.id, door.id, { hingeCount: v > 0 ? Math.round(v) : undefined })} />
      </div>
      <div className="field-note">覆盖方式：{DOOR_COVER_LABELS[cover]}（{autoHinges} 个铰链为参考值，数量填 0 恢复自动；在「生产中心 → 孔位与工艺」可整体切换覆盖方式）</div>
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
    <Section title="门板开口 / 镂空" defaultOpen>
      {openingUnsupported && (
        <div className="field-note" data-opening-unsupported>弧形 / 曲面门板按弧形工艺加工，暂不支持平面开口 / 镂空；平面开口仅适用于平开门 / 推拉门 / 异形平板门。</div>
      )}
      {door.shapePoints && door.shapePoints.length >= 3 && !openingUnsupported && (
        <div className="field-note">当前为异形门板：开口坐标以门板轮廓包围盒中心为原点；选「随轮廓镂空」可按四周内缩生成随斜边 / 梯形门板变化的玻璃窗。</div>
      )}
      {!openingUnsupported && (
        <div className="opening-add-row">
          <button className="btn ghost small" data-add-opening="circle" onClick={() => addOpening('circle')}><Circle size={12} /> 圆形开孔</button>
          <button className="btn ghost small" data-add-opening="rect" onClick={() => addOpening('rect')}><Square size={12} /> 矩形开孔</button>
          <button className="btn ghost small" data-add-opening="contour" onClick={() => addOpening('contour')}><Pentagon size={12} /> 随轮廓镂空</button>
        </div>
      )}
      <div className="opening-list" data-door-openings={openings.length}>
        {openings.length === 0 && (
          <div className="field-note">暂无开口：可添加圆形 / 矩形开孔，或异形门板随轮廓镂空（玻璃窗、通风口、造型镂空），3D / 2D / 加工图纸实时挖空。</div>
        )}
        {openings.map((o) => {
          const os = openingSummary(o, door)
          const active = selOpening === o.id
          return (
            <div key={o.id} className={`opening-row${active ? ' active' : ''}`}>
              <button className="opening-row-btn" data-opening-select={o.id} onClick={() => setSelOpening(o.id)}>
                <span>{o.name || OPENING_KIND_LABELS[o.kind]}</span>
                <em>{OPENING_KIND_LABELS[o.kind]} · {OPENING_FILL_LABELS[o.fill ?? 'hole']} · {os.valid ? `${Math.max(1, Math.round(os.area / 100))} cm²` : '无效'}</em>
              </button>
              <button className="icon-btn" data-del-opening={o.id} title="删除开口" onClick={() => removeOpening(o.id)}><Trash2 size={13} /></button>
            </div>
          )
        })}
      </div>
      {openingIssues.length > 0 && (
        <div className="opening-issues" data-opening-issues={openingIssues.length}>
          {openingIssues.map((it, idx) => (
            <div key={`${it.code}-${it.openingId ?? idx}`} className="opening-issue" data-opening-issue={it.code}><AlertTriangle size={12} /> {it.message}</div>
          ))}
        </div>
      )}
      {curOpening && (
        <div className="opening-editor" data-opening-editor={curOpening.id}>
          <div className="field-grid">
            <label className="field"><span>用途名称</span>
              <input data-opening-name value={curOpening.name ?? ''} onChange={(e) => patchOpening(curOpening.id, { name: e.target.value })} />
            </label>
            <label className="field"><span>开口类型</span>
              <select data-opening-kind value={curOpening.kind} onChange={(e) => patchOpening(curOpening.id, { kind: e.target.value as DoorOpening['kind'] })}>
                <option value="circle">圆形开孔</option>
                <option value="rect">矩形开孔</option>
                <option value="contour">随轮廓镂空</option>
              </select>
            </label>
            <label className="field"><span>中心 X（向右 mm）</span>
              <input data-opening-cx type="number" value={curOpening.cx} onChange={(e) => patchOpening(curOpening.id, { cx: Number(e.target.value) || 0 })} />
            </label>
            <label className="field"><span>中心 Y（向上 mm）</span>
              <input data-opening-cy type="number" value={curOpening.cy} onChange={(e) => patchOpening(curOpening.id, { cy: Number(e.target.value) || 0 })} />
            </label>
            {curOpening.kind === 'circle' && (
              <label className="field"><span>半径 (mm)</span>
                <input data-opening-r type="number" min={1} value={curOpening.r ?? 100} onChange={(e) => patchOpening(curOpening.id, { r: Math.max(1, Number(e.target.value) || 0) })} />
              </label>
            )}
            {curOpening.kind === 'rect' && (
              <>
                <label className="field"><span>宽度 (mm)</span>
                  <input data-opening-w type="number" min={1} value={curOpening.w ?? 300} onChange={(e) => patchOpening(curOpening.id, { w: Math.max(1, Number(e.target.value) || 0) })} />
                </label>
                <label className="field"><span>高度 (mm)</span>
                  <input data-opening-h type="number" min={1} value={curOpening.h ?? 400} onChange={(e) => patchOpening(curOpening.id, { h: Math.max(1, Number(e.target.value) || 0) })} />
                </label>
              </>
            )}
            {curOpening.kind === 'contour' && (
              <label className="field"><span>四周内缩 (mm)</span>
                <input data-opening-r type="number" min={1} value={curOpening.r ?? 60} onChange={(e) => patchOpening(curOpening.id, { r: Math.max(1, Number(e.target.value) || 0) })} />
              </label>
            )}
            {curOpening.kind !== 'circle' && (
              <label className="field"><span>圆角 (mm)</span>
                <input data-opening-corner type="number" min={0} value={curOpening.corner ?? 0} onChange={(e) => patchOpening(curOpening.id, { corner: Math.max(0, Number(e.target.value) || 0) })} />
              </label>
            )}
            <label className="field"><span>开口处理</span>
              <select data-opening-fill value={curOpening.fill ?? 'hole'} onChange={(e) => patchOpening(curOpening.id, { fill: e.target.value as DoorOpening['fill'] })}>
                {Object.entries(OPENING_FILL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          </div>
          <div className="field-note" data-opening-metrics>
            开口面积 {curSummary?.valid ? `${Math.round(curSummary.area / 100)} cm²` : '无效'} · 周长 {Math.round(curSummary?.perimeter ?? 0)} mm · 多边形 {curSummary?.polygon?.length ?? 0} 节点{curSummary?.valid ? '' : '（尺寸过小或内缩塌陷）'}
          </div>
        </div>
      )}
    </Section>
    </>
  )
}

function DrawerProps({ cabinet, drawer, update, toggle }: {
  cabinet: Cabinet; drawer: Drawer; update: (c: string, id: string, p: Partial<Drawer>) => void; toggle: () => void
}) {
  const products = useStore((s) => s.project?.hardwareProducts)
  const setHardwareOpen = useStore((s) => s.setHardwareOpen)
  const product = drawer.productId ? findHardwareProduct(products, drawer.productId) : undefined
  const max = product ? Math.max(60, product.motion.range) : 0
  const ratio = max > 0 ? Math.max(0, Math.min(1, drawer.extension / max)) : 0
  return (
    <Section title={`选中抽屉 · ${drawer.name}`}>
      {product && (
        <div className="hw-info">
          <div><Wrench size={12} /> {HARDWARE_CATEGORY_LABELS[product.category]} · {product.brand}{product.model ? ` ${product.model}` : ''}</div>
          <div>型号：{product.name}（{SPEC_SOURCE_LABELS[product.source]} · {SPEC_CONFIDENCE_LABELS[product.confidence]}）· {MODEL3D_LABELS[product.model3d]}</div>
          <div>最小适配柜体：宽 {product.minCabinetWidth} × 深 {product.minCabinetDepth} × 高 {product.minCabinetHeight} mm · 有效行程 {max} mm</div>
        </div>
      )}
      <div className="field-grid">
        <NumberField label="宽" value={drawer.size[0]} min={1} onChange={(v) => update(cabinet.id, drawer.id, { size: [v, drawer.size[1], drawer.size[2]] })} />
        <NumberField label="高" value={drawer.size[1]} min={1} onChange={(v) => update(cabinet.id, drawer.id, { size: [drawer.size[0], v, drawer.size[2]] })} />
        <NumberField label="深" value={drawer.size[2]} min={1} onChange={(v) => update(cabinet.id, drawer.id, { size: [drawer.size[0], drawer.size[1], v] })} />
        {!product && <NumberField label="拉出距离" value={drawer.extension} min={0} onChange={(v) => update(cabinet.id, drawer.id, { extension: Math.max(0, v) })} />}
      </div>
      {product && (
        <>
          <label className="range-field hw-open-range">
            <span>开合程度 <em>{Math.round(ratio * 100)}% · 已拉出 {Math.round(drawer.extension)} / {max} mm</em></span>
            <input type="range" min={0} max={1} step={0.01} value={ratio} aria-label="抽屉开合程度"
              onChange={(e) => setHardwareOpen(cabinet.id, 'drawer', drawer.id, Number(e.target.value))} />
          </label>
          <div className="field-grid">
            <NumberField label="侧板厚" value={drawer.sideThickness ?? Number(product.params.sideThickness ?? 12)} min={5} onChange={(v) => update(cabinet.id, drawer.id, { sideThickness: v })} />
            <NumberField label="底板厚" value={drawer.bottomThickness ?? Number(product.params.bottomThickness ?? 9)} min={3} onChange={(v) => update(cabinet.id, drawer.id, { bottomThickness: v })} />
            <NumberField label="背板厚" value={drawer.backThickness ?? Number(product.params.backThickness ?? 9)} min={3} onChange={(v) => update(cabinet.id, drawer.id, { backThickness: v })} />
            <NumberField label="抽面厚" value={drawer.frontThickness} min={10} onChange={(v) => update(cabinet.id, drawer.id, { frontThickness: v })} />
            <NumberField label="安装间隙" value={drawer.gap ?? Number(product.params.gap ?? 3)} min={0} suffix="mm" onChange={(v) => update(cabinet.id, drawer.id, { gap: v })} />
            <NumberField label="滑轨长度" value={drawer.slideLength ?? Number(product.params.slideLength ?? Math.round(drawer.size[2]))} min={150} onChange={(v) => update(cabinet.id, drawer.id, { slideLength: v })} />
          </div>
          <label className="color-field hw-color-field"><span>抽面板颜色（可自定义）</span>
            <input type="color" value={toColorInput(drawer.color ?? '#d9c7a8')} aria-label="抽面板颜色" onChange={(e) => update(cabinet.id, drawer.id, { color: e.target.value })} />
            <em>{drawer.color ?? '跟随柜体材质'}</em>
          </label>
        </>
      )}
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
  const products = useStore((s) => s.project?.hardwareProducts)
  const toggleHardwareOpen = useStore((s) => s.toggleHardwareOpen)
  const setHardwareOpen = useStore((s) => s.setHardwareOpen)
  const product = hardware.productId ? findHardwareProduct(products, hardware.productId) : undefined
  const motion = product?.motion
  const movable = !!product && !!motion && motion.range > 0 && motion.type !== 'fixed' && motion.type !== 'swing'
  const max = product ? product.motion.range : 0
  const raw = product ? (motion?.type === 'rotate' ? Math.abs(hardware.spin) : Math.abs(hardware.extended)) : 0
  const ratio = max > 0 ? Math.max(0, Math.min(1, raw / max)) : 0
  const fixture = isFixtureProduct(product)
  const cut = product && (product.model3d === 'sink' || product.model3d === 'basin') ? sinkCutout(product) : undefined
  const cutInstall = String(product?.params.install ?? 'top')
  const installLabels: Record<string, string> = { top: '台上安装', undermount: '台下安装', countertop: '台面平嵌', integrated: '一体台面', wall: '挂墙安装' }
  const check = product
    ? checkHardwareFit(product, cabinet, {
      hardware: cabinet.hardware.filter((h) => h.id !== hardware.id), drawers: cabinet.drawers, panels: cabinet.panels, doors: cabinet.doors,
    }, { ignoreHardwareId: hardware.id })
    : undefined
  return (
    <Section title={`选中五金 · ${hardware.name}`}>
      {product && (
        <>
          <div className="hw-info">
            <div><Wrench size={12} /> {HARDWARE_CATEGORY_LABELS[product.category]}{product.subCategory ? ` · ${product.subCategory}` : ''} · {product.brand}{product.model ? ` ${product.model}` : ''}</div>
            <div>型号：{product.name}（{SPEC_SOURCE_LABELS[product.source]} · {SPEC_CONFIDENCE_LABELS[product.confidence]}）· {MODEL3D_LABELS[product.model3d]}</div>
            <div>最小适配柜体：宽 {product.minCabinetWidth} × 深 {product.minCabinetDepth} × 高 {product.minCabinetHeight} mm</div>
            <div>适用柜体：{product.cabinetTypes === 'any' ? '任意柜体类型' : product.cabinetTypes.map((c) => CABINET_CATEGORY_LABELS[c] ?? c).join('、')}</div>
            {product.conditions.length > 0 && <div>安装条件：{product.conditions.join('；')}</div>}
            {product.note && <div>备注：{product.note}</div>}
          </div>
          {movable && (
            <>
              <label className="range-field hw-open-range">
                <span>{hardwareOpenLabel(product, hardware) || '开合程度'} <em>{Math.round(ratio * 100)}%</em></span>
                <input type="range" min={0} max={1} step={0.01} value={ratio} aria-label="五金开合程度"
                  onChange={(e) => setHardwareOpen(cabinet.id, 'hardware', hardware.id, Number(e.target.value))} />
              </label>
              <button className="btn primary small full" onClick={() => toggleHardwareOpen(cabinet.id, 'hardware', hardware.id)}>
                <RotateCw size={13} /> {motion?.type === 'rotate' ? (ratio > 0.02 ? '旋转复位' : '旋转展开') : motion?.type === 'lift' ? (ratio > 0.02 ? '升回' : '下拉降下') : (ratio > 0.02 ? '收回' : '拉出')}
              </button>
            </>
          )}
          {fixture && (
            <>
              <div className="lib-group-title">饰面颜色 / 材质</div>
              <div className="finish-row" role="group" aria-label="饰面颜色">
                {FINISH_OPTIONS.map((f) => (
                  <button key={f.id} type="button" title={`${f.name}（金属度 ${f.metalness} / 粗糙度 ${f.roughness}）`}
                    className={`finish-swatch ${String(product.params.finish ?? '') === f.id && (!hardware.color || hardware.color === f.color) ? 'active' : ''}`}
                    style={{ background: f.color }} aria-label={f.name}
                    onClick={() => update(cabinet.id, hardware.id, { color: f.color, metalness: f.metalness, roughness: f.roughness })} />
                ))}
              </div>
              <label className="color-field hw-color-field"><span>自定义颜色</span>
                <input type="color" value={toColorInput(hardware.color ?? '#b8bcc0')} aria-label="自定义饰面颜色"
                  onChange={(e) => update(cabinet.id, hardware.id, { color: e.target.value })} />
                <em>{hardware.color ?? '默认饰面'}</em>
              </label>
              <div className="field-grid">
                <label className="range-field"><span>金属度 <em>{(hardware.metalness ?? 0.75).toFixed(2)}</em></span>
                  <input type="range" min={0} max={1} step={0.05} value={hardware.metalness ?? 0.75} aria-label="五金金属度" onChange={(e) => update(cabinet.id, hardware.id, { metalness: Number(e.target.value) })} />
                </label>
                <label className="range-field"><span>粗糙度 <em>{(hardware.roughness ?? 0.3).toFixed(2)}</em></span>
                  <input type="range" min={0} max={1} step={0.05} value={hardware.roughness ?? 0.3} aria-label="五金粗糙度" onChange={(e) => update(cabinet.id, hardware.id, { roughness: Number(e.target.value) })} />
                </label>
              </div>
            </>
          )}
          {cut && (
            <>
              <div className="lib-group-title">台面开孔与盆胆参数</div>
              <div className="cut-info">
                <div><span>台面开孔</span><strong>{cut.width} × {cut.depth} mm</strong></div>
                <div><span>开孔圆角</span><strong>R{cut.radius}</strong></div>
                <div><span>盆胆</span><strong>{cut.bowls.length} 个 · {cut.bowlWidth}×{cut.bowlDepth}×{cut.bowlHeight} mm</strong></div>
                <div><span>龙头孔</span><strong>{cut.faucetHoles} 个 · Ø{cut.faucetHoleDiameter} mm</strong></div>
                <div><span>下水口径</span><strong>Ø{cut.drainDiameter} mm</strong></div>
                <div><span>安装方式</span><strong>{installLabels[cutInstall] ?? cutInstall}</strong></div>
              </div>
            </>
          )}
          {check && (check.errors.length > 0 || check.warnings.length > 0) && (
            <div className={`fit-check ${check.errors.length ? 'has-error' : ''}`}>
              <div className="fit-title"><AlertTriangle size={12} /> 按当前柜体尺寸复核</div>
              <ul>
                {check.errors.map((err, i) => <li key={`e${i}`} className="fit-err">{err.message}</li>)}
                {check.warnings.map((w, i) => <li key={`w${i}`} className="fit-warn">{w.message}</li>)}
              </ul>
            </div>
          )}
          {check && check.ok && check.warnings.length === 0 && (
            <div className="fit-ok"><Check size={12} /> 当前安装位置与尺寸适配正常</div>
          )}
        </>
      )}
      <div className="field-grid">
        <NumberField label="宽" value={hardware.size[0]} min={1} onChange={(v) => update(cabinet.id, hardware.id, { size: [v, hardware.size[1], hardware.size[2]] })} />
        <NumberField label="高" value={hardware.size[1]} min={1} onChange={(v) => update(cabinet.id, hardware.id, { size: [hardware.size[0], v, hardware.size[2]] })} />
        <NumberField label="深" value={hardware.size[2]} min={1} onChange={(v) => update(cabinet.id, hardware.id, { size: [hardware.size[0], hardware.size[1], v] })} />
        {!product && <NumberField label="旋转角" value={hardware.spin} suffix="°" onChange={(v) => update(cabinet.id, hardware.id, { spin: v })} />}
        {!product && <NumberField label="拉出" value={hardware.extended} min={0} onChange={(v) => update(cabinet.id, hardware.id, { extended: Math.max(0, v) })} />}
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
