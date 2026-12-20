import { useRef, useState } from 'react'
import { Box, Layers, DoorOpen, PanelTop, Wrench, Palette, Plus, Upload } from 'lucide-react'
import { uid } from '../data/factory'
import { CATALOG, DOOR_TYPES, DRAWER_TYPES, HARDWARE_CATALOG, SHAPES } from '../data/catalog'
import { useStore } from '../store/useStore'

type Tab = 'cab' | 'shape' | 'panel' | 'door' | 'drawer' | 'hardware' | 'material'

const TABS: Array<{ id: Tab; name: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'cab', name: '柜体', icon: Box },
  { id: 'shape', name: '形状', icon: Layers },
  { id: 'panel', name: '板件', icon: PanelTop },
  { id: 'door', name: '门板', icon: DoorOpen },
  { id: 'drawer', name: '抽屉', icon: PanelTop },
  { id: 'hardware', name: '五金', icon: Wrench },
  { id: 'material', name: '材质', icon: Palette },
]

export function LibraryPanel() {
  const [tab, setTab] = useState<Tab>('cab')
  const textureRef = useRef<HTMLInputElement>(null)
  const project = useStore((s) => s.project)
  const cabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const { addCabinet, updateCabinet, addPanel, addHardware, updateDoor, updateDrawer, updatePanel, updateHardware, addMaterial } = useStore()

  const uploadTexture = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      addMaterial({
        id: uid(), name: file.name.replace(/\.[^.]+$/, '').slice(0, 16), type: 'texture',
        color: '#ffffff', roughness: 0.7, metalness: 0, opacity: 1,
        textureData: String(reader.result),
      })
      useStore.getState().showToast('自定义纹理已添加到材料库')
      setTimeout(() => useStore.getState().showToast(null), 2000)
    }
    reader.readAsDataURL(file)
  }
  const cabinet = project?.cabinets.find((c) => c.id === cabinetId)

  const setMaterial = (materialId: string) => {
    if (!cabinet) return
    if (selection?.kind === 'panel') updatePanel(cabinet.id, selection.id, { materialId })
    else if (selection?.kind === 'door') updateDoor(cabinet.id, selection.id, { materialId })
    else if (selection?.kind === 'drawer') updateDrawer(cabinet.id, selection.id, { materialId })
    else if (selection?.kind === 'hardware') updateHardware(cabinet.id, selection.id, { materialId })
    else updateCabinet(cabinet.id, { materialId })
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
            <div className="lib-hint">{cabinet ? '修改当前柜体轮廓' : '请先选择一个柜体'}</div>
            {SHAPES.map((s) => (
              <button key={s.id} disabled={!cabinet} className={`lib-item ${cabinet?.shape === s.id ? 'active' : ''}`}
                onClick={() => cabinet && updateCabinet(cabinet.id, { shape: s.id, outline: [] })}>
                <span className="lib-item-icon"><Layers size={17} /></span>
                <span className="lib-item-main"><strong>{s.name}</strong><small>{s.desc}</small></span>
              </button>
            ))}
          </div>
        )}
        {tab === 'panel' && (
          <div className="lib-list">
            <div className="lib-hint">在 2D 轮廓视图中可拖动节点</div>
            <button className="lib-item" disabled={!cabinet} onClick={() => cabinet && addPanel(cabinet.id)}>
              <span className="lib-item-icon"><PanelTop size={17} /></span>
              <span className="lib-item-main"><strong>自定义板件</strong><small>300×18×300 mm</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {cabinet?.panels.slice(0, 30).map((p) => (
              <div key={p.id} className={`lib-item static ${selection?.id === p.id ? 'active' : ''}`} onClick={() => useStore.getState().selectPart({ kind: 'panel', id: p.id })}>
                <span className="lib-item-icon"><PanelTop size={15} /></span>
                <span className="lib-item-main"><strong>{p.name}</strong><small>{Math.round(p.size[0])}×{Math.round(p.size[1])}×{p.thickness} mm</small></span>
              </div>
            ))}
          </div>
        )}
        {tab === 'door' && (
          <div className="lib-list">
            <div className="lib-hint">门板类型在右侧属性中修改</div>
            {DOOR_TYPES.map((d) => (
              <button key={d.id} className="lib-item" disabled={!cabinet}
                onClick={() => cabinet && updateCabinet(cabinet.id, { shapeParams: { ...cabinet.shapeParams, doorType: d.id } })}>
                <span className="lib-item-icon"><DoorOpen size={17} /></span>
                <span className="lib-item-main"><strong>{d.name}</strong><small>应用到当前柜体</small></span>
              </button>
            ))}
          </div>
        )}
        {tab === 'drawer' && (
          <div className="lib-list">
            <div className="lib-hint">设置抽屉数量并自动生成板件，点击已有抽屉可选中并拉出</div>
            {cabinet?.drawers.map((d) => (
              <div key={d.id} className={`lib-item static ${selection?.id === d.id ? 'active' : ''}`}
                onClick={() => useStore.getState().selectPart({ kind: 'drawer', id: d.id })}>
                <span className="lib-item-icon"><PanelTop size={15} /></span>
                <span className="lib-item-main"><strong>{d.name}</strong><small>{Math.round(d.size[0])}×{Math.round(d.size[1])}×{Math.round(d.size[2])} mm</small></span>
              </div>
            ))}
            {DRAWER_TYPES.map((d) => (
              <button key={d.id} className="lib-item" disabled={!cabinet}
                onClick={() => cabinet && updateCabinet(cabinet.id, { drawerCount: d.id === 'standard' ? Math.max(1, cabinet.drawerCount) : cabinet.drawerCount + 1, shapeParams: { ...cabinet.shapeParams, drawerType: d.id } })}>
                <span className="lib-item-icon"><PanelTop size={17} /></span>
                <span className="lib-item-main"><strong>{d.name}</strong><small>底部区域 · 缓冲滑轨</small></span>
                <Plus size={14} className="lib-add" />
              </button>
            ))}
          </div>
        )}
        {tab === 'hardware' && (
          <div className="lib-list">
            <div className="lib-hint">点击添加五金组件</div>
            {['抽拉组件', '旋转五金', '其他'].map((group) => (
              <div key={group} className="lib-group">
                <div className="lib-group-title">{group}</div>
                {HARDWARE_CATALOG.filter((h) => h.group === group).map((h) => (
                  <button key={h.type} className="lib-item" disabled={!cabinet} onClick={() => cabinet && addHardware(cabinet.id, h.type)}>
                    <span className="lib-item-icon"><Wrench size={16} /></span>
                    <span className="lib-item-main"><strong>{h.name}</strong></span>
                    <Plus size={14} className="lib-add" />
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        {tab === 'material' && (
          <div className="lib-list">
            <div className="lib-hint">{selection ? '应用到选中零件' : '应用到整个柜体'}</div>
            <button className="lib-item" onClick={() => textureRef.current?.click()}>
              <span className="lib-item-icon"><Upload size={16} /></span>
              <span className="lib-item-main"><strong>上传自定义纹理</strong><small>PNG / JPG 图片</small></span>
            </button>
            <input ref={textureRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadTexture(f); e.target.value = '' }} />
            {project?.materials.map((m) => (
              <button key={m.id} className="lib-item" onClick={() => setMaterial(m.id)}>
                <span className="swatch" style={{ background: m.textureData ? `url(${m.textureData}) center/cover` : m.color }} />
                <span className="lib-item-main"><strong>{m.name}</strong><small>{m.type === 'texture' ? '自定义纹理' : m.type === 'wood' ? '木纹' : m.type === 'glass' ? '玻璃' : '纯色'}</small></span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
