import { useRef, useState } from 'react'
import { Box, Layers, DoorOpen, PanelTop, Wrench, Palette, Plus, Upload, Cat, Castle, Grip, Minus, MessageSquarePlus, Type, Package, Grid3X3 } from 'lucide-react'
import { HardwareLibrary } from './HardwareLibrary'
import { uid } from '../data/factory'
import { describeAnnotationTarget } from '../engine/annotations'
import { CATALOG, CAT_HARDWARE, DOOR_TYPES, DRAWER_TYPES, HARDWARE_CATALOG, METAL_HARDWARE, SHAPES } from '../data/catalog'
import { cabinetBlocks } from '../engine/components'
import { COLOR_SWATCHES, MATERIAL_TYPE_LABELS, defaultSurface, needsSecondColor } from '../data/materials'
import { materialSwatchStyle, shadeColor } from '../utils/materialSwatch'
import { useStore, type PendingPlaceSpec } from '../store/useStore'
import type { MaterialType } from '../types'

type Tab = 'cab' | 'shape' | 'panel' | 'door' | 'drawer' | 'hardware' | 'hwlib' | 'metal' | 'cat' | 'note' | 'material'

const TABS: Array<{ id: Tab; name: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'cab', name: '柜体', icon: Box },
  { id: 'shape', name: '形状', icon: Layers },
  { id: 'panel', name: '板件', icon: PanelTop },
  { id: 'door', name: '门板', icon: DoorOpen },
  { id: 'drawer', name: '抽屉', icon: PanelTop },
  { id: 'hardware', name: '五金', icon: Wrench },
  { id: 'hwlib', name: '五金库', icon: Package },
  { id: 'metal', name: '金属架', icon: Grip },
  { id: 'cat', name: '猫具', icon: Cat },
  { id: 'note', name: '标注', icon: MessageSquarePlus },
  { id: 'material', name: '材质', icon: Palette },
]

/** 组件库可添加的单扇门类型（左开 / 右开 / 上翻 / 下翻 / 玻璃门 / 推拉）；添加时按柜体分块大小自动适配 */
const DOOR_ADD_TYPES: Array<{ id: string; name: string; subtitle: string; openDir: 'left' | 'right' | 'up' | 'down' | 'slide'; glass?: boolean }> = [
  { id: 'left', name: '左开门（左翻门）', subtitle: '左侧铰链平开 · 自动适配分块大小', openDir: 'left' },
  { id: 'right', name: '右开门（右翻门）', subtitle: '右侧铰链平开 · 自动适配分块大小', openDir: 'right' },
  { id: 'up', name: '上翻门', subtitle: '向上翻起 · 适合吊柜 / 上格', openDir: 'up' },
  { id: 'down', name: '下翻门', subtitle: '向下翻落 · 适合台面上方 / 下格', openDir: 'down' },
  { id: 'glass-left', name: '玻璃左开门', subtitle: '透明玻璃门板 · 左开', openDir: 'left', glass: true },
  { id: 'glass-right', name: '玻璃右开门', subtitle: '透明玻璃门板 · 右开', openDir: 'right', glass: true },
  { id: 'slide', name: '推拉门', subtitle: '左右滑动 · 自动适配分块大小', openDir: 'slide' },
]

const NOTE_TEMPLATES: Array<{ title: string; items: string[] }> = [
  { title: '衣柜 / 收纳', items: ['长衣区 · 挂大衣、风衣', '短衣区 · 挂衬衫、外套', '叠放区 · 毛衣、T 恤', '被褥区 · 换季被褥', '抽屉收纳 · 内衣袜子', '包包 / 配饰', '换季收纳'] },
  { title: '厨房 / 卫浴', items: ['调味拉篮', '碗碟收纳', '水槽柜 · 净水器', '小家电区 · 预留插座', '清洁用品'] },
  { title: '书柜 / 展示', items: ['书籍区', '展示品 · 摆件', '文件收纳', '杂物收纳'] },
  { title: '猫具', items: ['猫窝 / 休息区', '攀爬区 · 剑麻柱', '磨爪区', '喂食 / 饮水区'] },
  { title: '通用说明', items: ['常用物品', '重物放底层', '开门方向 · 朝左', '预留插座', '顶部留空 200mm'] },
]

function Stepper({ label, value, min, max, step = 1, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void
}) {
  const dec = () => onChange(Math.max(min, Math.round((value - step) * 100) / 100))
  const inc = () => onChange(Math.min(max, Math.round((value + step) * 100) / 100))
  return (
    <div className="stepper">
      <span>{label}</span>
      <button onClick={dec} disabled={value <= min} title="减少"><Minus size={13} /></button>
      <strong>{value}</strong>
      <button onClick={inc} disabled={value >= max} title="增加"><Plus size={13} /></button>
    </div>
  )
}

export function LibraryPanel() {
  const [tab, setTab] = useState<Tab>('cab')
  /** 组件库添加门 / 抽屉 / 洞洞板时手动指定的目标分块（索引对应 cabinetBlocks 全量列表；-1=自动选择空余分块） */
  const [blockSel, setBlockSel] = useState(-1)
  const textureRef = useRef<HTMLInputElement>(null)
  const [draftColor, setDraftColor] = useState('#c9a276')
  const [draftColor2, setDraftColor2] = useState('#a97f52')
  const [draftType, setDraftType] = useState<MaterialType>('solid')
  const [draftName, setDraftName] = useState('')
  const project = useStore((s) => s.project)
  const cabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const { addCabinet, updateCabinet, addMaterial, addAnnotation, applyMaterial } = useStore()
  const toastMsg = (msg: string) => {
    useStore.getState().showToast(msg)
    setTimeout(() => useStore.getState().showToast(null), 2000)
  }

  /** 当前操作目标柜体：优先选中的柜体 → 工程里第一台 → 自动创建「自由拼装区」，保证没有柜体时也能直接添加 */
  const resolveCabinetId = (): string | null => {
    const s = useStore.getState()
    if (!s.project) return null
    return s.selectedCabinetId ?? s.project.cabinets[0]?.id ?? s.ensureFreeform()
  }
  const withTarget = (fn: (id: string) => void) => {
    const id = resolveCabinetId()
    if (id) fn(id)
  }

  const uploadTexture = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const id = uid()
      addMaterial({
        id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 16), type: 'texture',
        color: '#ffffff', roughness: 0.7, metalness: 0, opacity: 1,
        textureData: String(reader.result),
      })
      const target = resolveCabinetId()
      if (target) applyMaterial(target, id)
      toastMsg(target ? '自定义纹理已应用' : '自定义纹理已添加到材质库')
    }
    reader.readAsDataURL(file)
  }

  const createCustomMaterial = () => {
    if (!useStore.getState().project) return
    const id = uid()
    const type = draftType
    addMaterial({
      id,
      name: draftName.trim() || `自定义${MATERIAL_TYPE_LABELS[type]} ${((project?.materials.length ?? 0) + 1)}`,
      type,
      color: draftColor,
      color2: needsSecondColor(type) ? draftColor2 : undefined,
      ...defaultSurface(type),
    })
    const target = resolveCabinetId()
    if (target) applyMaterial(target, id)
    setDraftName('')
    toastMsg('已新建自定义材质并应用')
  }
  const cabinet = project?.cabinets.find((c) => c.id === cabinetId)
  // 普通柜体（用于形状 / 门板 / 抽屉 / 整柜结构参数）；自由拼装区不参与这些整柜参数
  const realCabinet = cabinet && !cabinet.freeform ? cabinet : undefined
  // 组件库添加门 / 抽屉 / 洞洞板的目标柜体：优先当前选中的非自由拼装柜体，未选中时用工程里第一台成品柜
  const solidCabinet = realCabinet ?? (cabinet ? undefined : project?.cabinets.find((c) => !c.freeform))
  const solidId = solidCabinet?.id ?? null
  const allBlocks = solidCabinet ? cabinetBlocks(solidCabinet) : []
  const emptyBlocks = allBlocks.map((b, i) => ({ b, i })).filter((x) => !x.b.occupied)
  const targetBlockIdx = blockSel >= 0 && blockSel < allBlocks.length ? blockSel : -1
  // 普通柜：选中组件后进入「待放置」（不自动放进柜体），再点柜体里的空格/格子才创建并按格适配
  const beginSolidPlace = (spec: PendingPlaceSpec, emptyMsg: string) => {
    if (!solidId) { toastMsg(emptyMsg); return }
    if (useStore.getState().beginPlacePending(solidId, spec)) setBlockSel(-1)
  }
  // 自定义板件 / 基础五金：普通柜走待放置；自由拼装区没有格子，沿用直接添加后笔触移动
  const beginPanelPlace = () => {
    const id = resolveCabinetId()
    if (!id) return
    const s = useStore.getState()
    const cab = s.project?.cabinets.find((c) => c.id === id)
    if (cab && !cab.freeform) { s.beginPlacePending(id, { kind: 'board' }); return }
    s.addPanel(id)
  }
  const beginHardwarePlace = (type: NonNullable<PendingPlaceSpec['hardwareType']>) => {
    const id = resolveCabinetId()
    if (!id) return
    const s = useStore.getState()
    const cab = s.project?.cabinets.find((c) => c.id === id)
    if (cab && !cab.freeform) { s.beginPlacePending(id, { kind: 'hardware', hardwareType: type }); return }
    s.addHardware(id, type)
  }
  const blockPicker = solidCabinet ? (
    <label className="comp-block-pick">
      <span>目标分块参考（空余 {emptyBlocks.length} 块，已占用 {allBlocks.length - emptyBlocks.length} 块；点添加后再点柜内格子放置，以点中的格子为准）</span>
      <select data-comp-block value={targetBlockIdx} onChange={(e) => setBlockSel(Number(e.target.value))}>
        <option value={-1}>自动选择空余分块（推荐）</option>
        {allBlocks.map((b, i) => (
          <option key={i} value={i}>分块 #{i + 1} · {Math.round(b.w)}×{Math.round(b.h)} mm{b.occupied ? ' · 已有门/抽屉（添加将替换）' : ' · 空余'}</option>
        ))}
      </select>
    </label>
  ) : <div className="lib-hint">还没有可添加的柜体：先选择柜体，或从「柜体」页添加一个。</div>
  const structureType = realCabinet?.structure?.type ?? 'none'
  const structParams = realCabinet?.structure?.params ?? {}

  const setStructParam = (key: string, value: number | string) => {
    if (!realCabinet) return
    updateCabinet(realCabinet.id, { structure: { type: structureType, params: { ...structParams, [key]: value } } })
  }
  const applyStructure = (type: 'catTree' | 'catCastle' | 'metalFrame') => {
    if (!realCabinet) return
    const source = CATALOG.find((c) => c.structure?.type === type)
    updateCabinet(realCabinet.id, { structure: { type, params: { ...(source?.structure?.params ?? {}) } } })
    useStore.getState().showToast('结构已生成，尺寸随参数自动重算')
    setTimeout(() => useStore.getState().showToast(null), 2000)
  }
  const addPreset = (category: 'catTree' | 'catCastle' | 'metalWardrobe') => {
    const item = CATALOG.find((c) => c.category === category)
    if (item) addCabinet(item)
  }

  const partSelected = selection && ['panel', 'door', 'drawer', 'hardware'].includes(selection.kind)
  const targetMaterialId = cabinet
    ? (selection?.kind === 'panel' ? cabinet.panels.find((p) => p.id === selection.id)?.materialId
      : selection?.kind === 'door' ? cabinet.doors.find((d) => d.id === selection.id)?.materialId
        : selection?.kind === 'drawer' ? cabinet.drawers.find((d) => d.id === selection.id)?.materialId
          : selection?.kind === 'hardware' ? cabinet.hardware.find((h) => h.id === selection.id)?.materialId
            : undefined) ?? cabinet.materialId
    : undefined
  const applyMaterialToTarget = (materialId: string) => {
    const id = resolveCabinetId()
    if (!id) return
    applyMaterial(id, materialId)
  }

  return (
    <aside className="library">
      <div className="panel-title">组件库</div>
      <div className="library-tabs">
        {TABS.map((t) => {
          const Icon = t.icon
          return <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} title={t.name}><Icon size={16} /><span>{t.name}</span></button>
        })}
      </div>
      <div className="library-content">
        {tab === 'cab' && (
          <div className="lib-list">
            <div className="lib-hint">点击添加到当前工程</div>
            {CATALOG.map((item) => (
              <button key={item.category} className="lib-item" onClick={() => addCabinet(item)}>
                <span className="lib-item-icon"><Box size={17} /></span>
                <span className="lib-item-main"><strong>{item.name}</strong><small>{item.subtitle}</small></span>
                <Plus size={14} className="lib-add" />
              </button>
            ))}
          </div>
        )}
        {tab === 'shape' && (
          <div className="lib-list">
            <div className="lib-hint">{realCabinet ? '修改当前柜体轮廓' : cabinet?.freeform ? '自由拼装区没有整柜轮廓，请选择普通柜体' : '请先选择一个柜体'}</div>
            {SHAPES.map((s) => (
              <button key={s.id} disabled={!realCabinet} className={`lib-item ${realCabinet?.shape === s.id ? 'active' : ''}`}
                onClick={() => realCabinet && updateCabinet(realCabinet.id, { shape: s.id, outline: [], contour: undefined })}>
                <span className="lib-item-icon"><Layers size={17} /></span>
                <span className="lib-item-main"><strong>{s.name}</strong><small>{s.desc}</small></span>
              </button>
            ))}
          </div>
        )}
        {tab === 'panel' && (
          <div className="lib-list">
            <div className="lib-hint">{cabinet?.freeform ? '自由拼装区：点「自定义板件」加板，放好后用「移动」摆位置、拖手柄调大小；没有柜体也能直接加' : '点击「自定义板件 / 洞洞板」后进入待放置（不会自动出现），再点柜体里的空格/格子才按格子大小放置；没有柜体时会自动放进「自由拼装区」'}</div>
            <button className="lib-item" disabled={!project} onClick={beginPanelPlace}>
              <span className="lib-item-icon"><PanelTop size={17} /></span>
              <span className="lib-item-main"><strong>自定义板件</strong><small>{cabinet?.freeform ? '自由层板 600×T×400 mm' : '300×18×300 mm'}</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {!cabinet?.freeform && solidCabinet && blockPicker}
            <button className="lib-item" data-add-pegboard disabled={!project || !solidCabinet}
              onClick={() => beginSolidPlace({ kind: 'pegboard' }, '请先选择普通柜体 / 画柜成品后再添加洞洞板')}>
              <span className="lib-item-icon"><Grid3X3 size={17} /></span>
              <span className="lib-item-main"><strong>洞洞板（阵列圆孔）</strong><small>{solidCabinet ? '带真实通透圆孔 · 按分块大小自动适配挂在背板前' : '需要先选择普通柜体 / 画柜成品'}</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {cabinet?.panels.slice(0, 30).map((p) => (
              <div key={p.id} className={`lib-item static ${selection?.id === p.id ? 'active' : ''}`} onClick={() => useStore.getState().selectPart({ kind: 'panel', id: p.id })}>
                <span className="lib-item-icon"><PanelTop size={15} /></span>
                <span className="lib-item-main"><strong>{p.name}</strong><small>{Math.round(p.size[0])}×{Math.round(p.size[1])}×{Math.round(p.size[2])} mm</small></span>
              </div>
            ))}
          </div>
        )}
        {tab === 'door' && (
          <div className="lib-list">
            <div className="lib-hint">
              {cabinet?.freeform
                ? '自由拼装区没有柜体分块：请先选中普通柜体或画柜 / 手绘 / 异形成品，再添加门（可用「板件」自由拼装）'
                : '点击门型后进入「待放置」：不会自动放进门里；再点柜体内部的空格/格子才按那个格子宽高自动适配门板（内部隔板围成的格子也能识别）；支持左开 / 右开 / 上翻 / 下翻 / 玻璃门 / 推拉门'}
            </div>
            {!cabinet?.freeform && solidCabinet && (
              <div className="lib-group">
                <div className="lib-group-title">添加门板 · 自动适配分块大小</div>
                {blockPicker}
                {DOOR_ADD_TYPES.map((d) => (
                  <button key={d.id} className="lib-item" data-add-door={d.id} disabled={!solidId}
                    onClick={() => beginSolidPlace({ kind: 'door', openDir: d.openDir, glass: d.glass }, '请先选择普通柜体 / 画柜成品后再添加门')}>
                    <span className="lib-item-icon"><DoorOpen size={17} /></span>
                    <span className="lib-item-main"><strong>{d.name}</strong><small>{d.subtitle}</small></span>
                    <Plus size={14} className="lib-add" />
                  </button>
                ))}
              </div>
            )}
            <div className="lib-group">
              <div className="lib-group-title">整柜门型（应用到当前柜体并重新生成门板）</div>
              {DOOR_TYPES.map((d) => (
                <button key={d.id} className="lib-item" disabled={!realCabinet}
                  onClick={() => realCabinet && updateCabinet(realCabinet.id, { shapeParams: { ...realCabinet.shapeParams, doorType: d.id } })}>
                  <span className="lib-item-icon"><DoorOpen size={17} /></span>
                  <span className="lib-item-main"><strong>{d.name}</strong><small>应用到当前柜体</small></span>
                </button>
              ))}
            </div>
          </div>
        )}
        {tab === 'drawer' && (
          <div className="lib-list">
            <div className="lib-hint">{cabinet?.freeform ? '自由拼装区不自动生成抽屉：可用「板件」拼抽屉，或用「五金」添加抽拉组件；也可新建成品柜再修改' : '点击「添加抽屉」后进入「待放置」，不会自动出现抽屉；再点柜体里预留的空格/格子才按该格大小自动添加（内部隔板围成的格子也能识别）。放好后可拖蓝色手柄改大小、按住拖动挪位置；Esc 取消不留下抽屉'}</div>
            {!cabinet?.freeform && solidCabinet && (
              <div className="lib-group">
                <div className="lib-group-title">添加抽屉 · 自动适配分块大小</div>
                {blockPicker}
                <button className="lib-item" data-add-drawer disabled={!solidId}
                  onClick={() => beginSolidPlace({ kind: 'drawer' }, '请先选择普通柜体 / 画柜成品后再添加抽屉')}>
                  <span className="lib-item-icon"><PanelTop size={17} /></span>
                  <span className="lib-item-main"><strong>添加抽屉</strong><small>按分块宽高适配抽屉面板 + 自动生成抽屉侧板 / 底板</small></span>
                  <Plus size={14} className="lib-add" />
                </button>
              </div>
            )}
            {realCabinet?.drawers.map((d) => (
              <div key={d.id} className={`lib-item static ${selection?.id === d.id ? 'active' : ''}`}
                onClick={() => useStore.getState().selectPart({ kind: 'drawer', id: d.id })}>
                <span className="lib-item-icon"><PanelTop size={15} /></span>
                <span className="lib-item-main"><strong>{d.name}</strong><small>{Math.round(d.size[0])}×{Math.round(d.size[1])}×{Math.round(d.size[2])} mm</small></span>
              </div>
            ))}
            {DRAWER_TYPES.map((d) => (
              <button key={d.id} className="lib-item" disabled={!realCabinet}
                onClick={() => realCabinet && updateCabinet(realCabinet.id, { drawerCount: d.id === 'standard' ? Math.max(1, realCabinet.drawerCount) : realCabinet.drawerCount + 1, shapeParams: { ...realCabinet.shapeParams, drawerType: d.id } })}>
                <span className="lib-item-icon"><PanelTop size={17} /></span>
                <span className="lib-item-main"><strong>{d.name}</strong><small>底部区域 · 缓冲滑轨</small></span>
                <Plus size={14} className="lib-add" />
              </button>
            ))}
          </div>
        )}
        {tab === 'hardware' && (
          <div className="lib-list">
            <div className="lib-hint">点击五金后进入「待放置」（普通柜不会自动出现），再点柜体里的空格/格子才按格子位置与大小放置；自由拼装区直接添加。没有柜体时自动放进「自由拼装区」。「墙面收纳」含墙上置物篮 / 毛巾杆 / 挂钩排，可贴在工具栏「加板 → 模拟墙」或柜体背板上。带尺寸/型号的完整参数化型号请到「五金库」选择。</div>
            {['抽拉组件', '旋转五金', '金属支架', '墙面收纳', '猫具组件', '其他'].map((group) => (
              <div key={group} className="lib-group">
                <div className="lib-group-title">{group}</div>
                {HARDWARE_CATALOG.filter((h) => h.group === group).map((h) => (
                  <button key={h.type} className="lib-item" disabled={!project} onClick={() => beginHardwarePlace(h.type)}>
                    <span className="lib-item-icon"><Wrench size={16} /></span>
                    <span className="lib-item-main"><strong>{h.name}</strong></span>
                    <Plus size={14} className="lib-add" />
                  </button>
                ))}
              </div>
            ))}
            <button className="lib-item" disabled={!project} onClick={() => setTab('hwlib')}>
              <span className="lib-item-icon"><Package size={16} /></span>
              <span className="lib-item-main"><strong>打开五金产品库</strong><small>抽屉 / 拉篮 / 转角 / 衣柜 / 门板 / 水槽台盆龙头 · 自动适配校验</small></span>
            </button>
          </div>
        )}
        {tab === 'hwlib' && <HardwareLibrary />}
        {tab === 'cat' && (
          <div className="lib-list">
            <div className="lib-hint">一键生成参数化猫爬架 / 猫城堡，也可单独添加组件自由拼装</div>
            <button className="lib-item" disabled={!project} onClick={() => addPreset('catTree')}>
              <span className="lib-item-icon"><Cat size={17} /></span>
              <span className="lib-item-main"><strong>新建猫爬架</strong><small>剑麻柱 + 跳台 + 猫窝 + 逗猫球</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            <button className="lib-item" disabled={!project} onClick={() => addPreset('catCastle')}>
              <span className="lib-item-icon"><Castle size={17} /></span>
              <span className="lib-item-main"><strong>新建猫城堡</strong><small>多塔 + 跳桥 + 吊床 + 爬梯</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {!realCabinet && <div className="lib-hint">{cabinet?.freeform ? '自由拼装区：用下方「单独添加猫具组件」自由拼成猫爬架，或新建上面的成品猫爬架再修改' : '选中柜体后可修改结构参数'}</div>}
            {realCabinet && (
              <div className="lib-group">
                <div className="lib-group-title">结构参数 · {structureType === 'catTree' ? '猫爬架' : structureType === 'catCastle' ? '猫城堡' : '当前柜体'}</div>
                <div className="button-row compact">
                  <button className="btn ghost small" onClick={() => applyStructure('catTree')}>生成猫爬架</button>
                  <button className="btn ghost small" onClick={() => applyStructure('catCastle')}>生成猫城堡</button>
                </div>
                {structureType === 'catTree' && (
                  <>
                    <Stepper label="跳台层数" value={Number(structParams.levels ?? 3)} min={1} max={8} onChange={(v) => setStructParam('levels', v)} />
                    <Stepper label="柱径 mm" value={Number(structParams.postSize ?? 90)} min={40} max={200} step={10} onChange={(v) => setStructParam('postSize', v)} />
                    <Stepper label="跳台 mm" value={Number(structParams.platformSize ?? 420)} min={200} max={900} step={20} onChange={(v) => setStructParam('platformSize', v)} />
                    <Stepper label="猫窝数量" value={Number(structParams.house ?? 1)} min={0} max={3} onChange={(v) => setStructParam('house', v)} />
                    <Stepper label="逗猫球" value={Number(structParams.toys ?? 2)} min={0} max={6} onChange={(v) => setStructParam('toys', v)} />
                    <Stepper label="吊床" value={Number(structParams.hammock ?? 0)} min={0} max={1} onChange={(v) => setStructParam('hammock', v)} />
                  </>
                )}
                {structureType === 'catCastle' && (
                  <>
                    <Stepper label="塔数量" value={Number(structParams.towers ?? 3)} min={2} max={6} onChange={(v) => setStructParam('towers', v)} />
                    <Stepper label="每塔层数" value={Number(structParams.levels ?? 3)} min={1} max={8} onChange={(v) => setStructParam('levels', v)} />
                    <Stepper label="城堡屋" value={Number(structParams.house ?? 2)} min={0} max={6} onChange={(v) => setStructParam('house', v)} />
                    <Stepper label="跳桥" value={Number(structParams.bridges ?? 1)} min={0} max={5} onChange={(v) => setStructParam('bridges', v)} />
                    <Stepper label="吊床" value={Number(structParams.hammock ?? 1)} min={0} max={1} onChange={(v) => setStructParam('hammock', v)} />
                    <Stepper label="平台 mm" value={Number(structParams.platformSize ?? 380)} min={200} max={800} step={20} onChange={(v) => setStructParam('platformSize', v)} />
                  </>
                )}
              </div>
            )}
            <div className="lib-group">
              <div className="lib-group-title">单独添加猫具组件</div>
              {CAT_HARDWARE.map((h) => (
                <button key={h.type} className="lib-item" disabled={!project} onClick={() => beginHardwarePlace(h.type)}>
                  <span className="lib-item-icon"><Cat size={15} /></span>
                  <span className="lib-item-main"><strong>{h.name}</strong><small>可拖动 / 调整尺寸</small></span>
                  <Plus size={14} className="lib-add" />
                </button>
              ))}
            </div>
          </div>
        )}
        {tab === 'metal' && (
          <div className="lib-list">
            <div className="lib-hint">参考通天立柱与壁挂支架衣柜：在任意柜体中生成金属结构，也可单独添加支架自由拼装</div>
            <button className="lib-item" disabled={!project} onClick={() => addPreset('metalWardrobe')}>
              <span className="lib-item-icon"><Grip size={17} /></span>
              <span className="lib-item-main"><strong>新建金属支架衣柜</strong><small>通天立柱 + 壁挂托臂 + 网格层板</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {!realCabinet && <div className="lib-hint">{cabinet?.freeform ? '自由拼装区：可用下方「单独添加金属支架」自由搭建，或新建上面的金属支架衣柜再修改' : '选中柜体后可生成或调整金属框架'}</div>}
            {realCabinet && (
              <div className="lib-group">
                <div className="lib-group-title">金属框架 · {structureType === 'metalFrame' ? '已启用' : '未启用'}</div>
                <button className="btn outline small full" onClick={() => applyStructure('metalFrame')}>在当前柜体生成框架</button>
                {structureType === 'metalFrame' && (
                  <>
                    <div className="lib-hint">安装方式</div>
                    <div className="mount-row">
                      {[['wall', '壁挂'], ['ceiling', '通天'], ['both', '混合']].map(([v, label]) => (
                        <button key={v} className={String(structParams.mount ?? 'both') === v ? 'active' : ''}
                          onClick={() => setStructParam('mount', v)}>{label}</button>
                      ))}
                    </div>
                    <Stepper label="立柱数量" value={Number(structParams.uprights ?? 4)} min={2} max={10} onChange={(v) => setStructParam('uprights', v)} />
                    <Stepper label="层板层数" value={Number(structParams.levels ?? 4)} min={1} max={10} onChange={(v) => setStructParam('levels', v)} />
                    <Stepper label="立柱 mm" value={Number(structParams.postSize ?? 35)} min={20} max={80} step={5} onChange={(v) => setStructParam('postSize', v)} />
                    <Stepper label="层板深 mm" value={Number(structParams.shelfDepth ?? 450)} min={200} max={900} step={10} onChange={(v) => setStructParam('shelfDepth', v)} />
                    <Stepper label="挂衣杆" value={Number(structParams.hanger ?? 1)} min={0} max={1} onChange={(v) => setStructParam('hanger', v)} />
                  </>
                )}
              </div>
            )}
            <div className="lib-group">
              <div className="lib-group-title">单独添加金属支架</div>
              {METAL_HARDWARE.map((h) => (
                <button key={h.type} className="lib-item" disabled={!project} onClick={() => beginHardwarePlace(h.type)}>
                  <span className="lib-item-icon"><Grip size={15} /></span>
                  <span className="lib-item-main"><strong>{h.name}</strong><small>可拖动 / 调整尺寸</small></span>
                  <Plus size={14} className="lib-add" />
                </button>
              ))}
            </div>
          </div>
        )}
        {tab === 'note' && (
          <div className="lib-list">
            <div className="lib-hint">{cabinet ? '点击模板即可添加文字说明；在右侧修改文字，3D 中用「移动」工具可拖动位置' : '点击模板即可添加文字说明（没有柜体时自动放进「自由拼装区」）'}</div>
            <button className="lib-item" disabled={!project} onClick={() => withTarget((id) => addAnnotation(id))}>
              <span className="lib-item-icon"><MessageSquarePlus size={16} /></span>
              <span className="lib-item-main"><strong>空白文字说明</strong><small>独立放置，自由拖动</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {(cabinet?.annotations ?? []).length > 0 && (
              <div className="lib-group">
                <div className="lib-group-title">{cabinet?.freeform ? '自由拼装区的文字说明（点选编辑）' : '当前柜体的文字说明（点选编辑）'}</div>
                {cabinet!.annotations.map((a) => (
                  <button key={a.id} className={`lib-item ${selection?.kind === 'annotation' && selection.id === a.id ? 'active' : ''}`}
                    onClick={() => useStore.getState().selectPart({ kind: 'annotation', id: a.id })}>
                    <span className="lib-item-icon"><Type size={14} /></span>
                    <span className="lib-item-main"><strong>{a.text.trim() || '（未填写说明）'}</strong><small>{describeAnnotationTarget(cabinet!, a.target)}</small></span>
                  </button>
                ))}
              </div>
            )}
            {NOTE_TEMPLATES.map((group) => (
              <div key={group.title} className="lib-group">
                <div className="lib-group-title">{group.title}</div>
                {group.items.map((text) => (
                  <button key={text} className="lib-item" disabled={!project} onClick={() => withTarget((id) => addAnnotation(id, { text }))}>
                    <span className="lib-item-icon"><Type size={15} /></span>
                    <span className="lib-item-main"><strong>{text}</strong><small>常用说明模板</small></span>
                    <Plus size={14} className="lib-add" />
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        {tab === 'material' && (
          <div className="lib-list">
            <div className="lib-hint">{!cabinet
              ? '未选中柜体：点击色块会自动选中 / 创建「自由拼装区」再应用；也可以先上传纹理或新建自定义材质'
              : partSelected ? '点击色块应用到选中部件（不影响其他部件/柜体）；整柜换色请先取消选中部件' : '未选中部件：点击色块应用到整个柜体（板件、门板、抽屉，五金保持自身材质）；在右侧可继续调颜色与纹理，只影响当前目标'}</div>
            <button className="lib-item" disabled={!project} onClick={() => textureRef.current?.click()}>
              <span className="lib-item-icon"><Upload size={16} /></span>
              <span className="lib-item-main"><strong>上传自定义纹理</strong><small>PNG / JPG 图片，上传后自动应用</small></span>
            </button>
            <input ref={textureRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadTexture(f); e.target.value = '' }} />

            <div className="lib-group">
              <div className="lib-group-title">新建自定义材质</div>
              <div className="custom-material">
                <div className="color-fields">
                  <label className="color-field"><span>主色</span>
                    <input type="color" value={draftColor} onChange={(e) => setDraftColor(e.target.value)} aria-label="自定义材质主色" />
                  </label>
                  {needsSecondColor(draftType) && (
                    <label className="color-field"><span>纹理色</span>
                      <input type="color" value={draftColor2} onChange={(e) => setDraftColor2(e.target.value)} aria-label="自定义材质纹理色" />
                    </label>
                  )}
                </div>
                <div className="color-palette compact" aria-label="快速配色">
                  {COLOR_SWATCHES.map((c) => (
                    <button key={c.name} type="button" className="palette-dot" title={c.name}
                      style={{ background: c.color2 ? `linear-gradient(135deg, ${c.color} 0 50%, ${c.color2} 50% 100%)` : c.color }}
                      onClick={() => { setDraftColor(c.color); setDraftColor2(c.color2 ?? shadeColor(c.color, -0.25)) }} />
                  ))}
                </div>
                <select value={draftType} onChange={(e) => setDraftType(e.target.value as MaterialType)} aria-label="自定义材质纹理">
                  {Object.entries(MATERIAL_TYPE_LABELS).filter(([k]) => k !== 'texture').map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <input placeholder="材质名称（可选）" value={draftName} onChange={(e) => setDraftName(e.target.value)} aria-label="自定义材质名称" />
                <button type="button" className="btn primary small full" onClick={createCustomMaterial}><Plus size={13} /> 新建并应用</button>
              </div>
            </div>

            <div className="lib-group-title">材质库（{project?.materials.length ?? 0}）</div>
            {project?.materials.map((m) => (
              <button key={m.id} className={`lib-item material-lib-item ${targetMaterialId === m.id ? 'active' : ''}`}
                data-material-id={m.id} onClick={() => applyMaterialToTarget(m.id)}>
                <span className="swatch" style={materialSwatchStyle(m)} />
                <span className="lib-item-main"><strong>{m.name}</strong><small>{MATERIAL_TYPE_LABELS[m.type] ?? m.type}{m.type === 'texture' ? ' · 自定义图片' : ''}</small></span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
