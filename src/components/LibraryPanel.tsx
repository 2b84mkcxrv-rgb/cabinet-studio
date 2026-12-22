import { useRef, useState } from 'react'
import { Box, Layers, DoorOpen, PanelTop, Wrench, Palette, Plus, Upload, Cat, Castle, Grip, Minus, MessageSquarePlus, Type } from 'lucide-react'
import { uid } from '../data/factory'
import { describeAnnotationTarget } from '../engine/annotations'
import { CATALOG, CAT_HARDWARE, DOOR_TYPES, DRAWER_TYPES, HARDWARE_CATALOG, METAL_HARDWARE, SHAPES } from '../data/catalog'
import { useStore } from '../store/useStore'

type Tab = 'cab' | 'shape' | 'panel' | 'door' | 'drawer' | 'hardware' | 'metal' | 'cat' | 'note' | 'material'

const TABS: Array<{ id: Tab; name: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'cab', name: '柜体', icon: Box },
  { id: 'shape', name: '形状', icon: Layers },
  { id: 'panel', name: '板件', icon: PanelTop },
  { id: 'door', name: '门板', icon: DoorOpen },
  { id: 'drawer', name: '抽屉', icon: PanelTop },
  { id: 'hardware', name: '五金', icon: Wrench },
  { id: 'metal', name: '金属架', icon: Grip },
  { id: 'cat', name: '猫具', icon: Cat },
  { id: 'note', name: '标注', icon: MessageSquarePlus },
  { id: 'material', name: '材质', icon: Palette },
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
  const textureRef = useRef<HTMLInputElement>(null)
  const project = useStore((s) => s.project)
  const cabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const { addCabinet, updateCabinet, addPanel, addHardware, updateDoor, updateDrawer, updatePanel, updateHardware, addMaterial, addAnnotation } = useStore()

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
  const structureType = cabinet?.structure?.type ?? 'none'
  const structParams = cabinet?.structure?.params ?? {}

  const setStructParam = (key: string, value: number | string) => {
    if (!cabinet) return
    updateCabinet(cabinet.id, { structure: { type: structureType, params: { ...structParams, [key]: value } } })
  }
  const applyStructure = (type: 'catTree' | 'catCastle' | 'metalFrame') => {
    if (!cabinet) return
    const source = CATALOG.find((c) => c.structure?.type === type)
    updateCabinet(cabinet.id, { structure: { type, params: { ...(source?.structure?.params ?? {}) } } })
    useStore.getState().showToast('结构已生成，尺寸随参数自动重算')
    setTimeout(() => useStore.getState().showToast(null), 2000)
  }
  const addPreset = (category: 'catTree' | 'catCastle' | 'metalWardrobe') => {
    const item = CATALOG.find((c) => c.category === category)
    if (item) addCabinet(item)
  }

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
            {['抽拉组件', '旋转五金', '金属支架', '猫具组件', '其他'].map((group) => (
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
        {tab === 'cat' && (
          <div className="lib-list">
            <div className="lib-hint">一键生成参数化猫爬架 / 猫城堡，也可单独添加组件</div>
            <button className="lib-item" onClick={() => addPreset('catTree')}>
              <span className="lib-item-icon"><Cat size={17} /></span>
              <span className="lib-item-main"><strong>新建猫爬架</strong><small>剑麻柱 + 跳台 + 猫窝 + 逗猫球</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            <button className="lib-item" onClick={() => addPreset('catCastle')}>
              <span className="lib-item-icon"><Castle size={17} /></span>
              <span className="lib-item-main"><strong>新建猫城堡</strong><small>多塔 + 跳桥 + 吊床 + 爬梯</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {!cabinet && <div className="lib-hint">选中柜体后可修改结构参数</div>}
            {cabinet && (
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
                <button key={h.type} className="lib-item" disabled={!cabinet} onClick={() => cabinet && addHardware(cabinet.id, h.type)}>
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
            <div className="lib-hint">参考通天立柱与壁挂支架衣柜：在任意柜体中生成金属结构</div>
            <button className="lib-item" onClick={() => addPreset('metalWardrobe')}>
              <span className="lib-item-icon"><Grip size={17} /></span>
              <span className="lib-item-main"><strong>新建金属支架衣柜</strong><small>通天立柱 + 壁挂托臂 + 网格层板</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {!cabinet && <div className="lib-hint">选中柜体后可生成或调整金属框架</div>}
            {cabinet && (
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
                <button key={h.type} className="lib-item" disabled={!cabinet} onClick={() => cabinet && addHardware(cabinet.id, h.type)}>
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
            <div className="lib-hint">{cabinet ? '点击模板即可添加文字说明；在右侧修改文字，3D 中用「移动」工具可拖动位置' : '请先选择或添加一个柜体'}</div>
            <button className="lib-item" disabled={!cabinet} onClick={() => cabinet && addAnnotation(cabinet.id)}>
              <span className="lib-item-icon"><MessageSquarePlus size={16} /></span>
              <span className="lib-item-main"><strong>空白文字说明</strong><small>独立放置，自由拖动</small></span>
              <Plus size={14} className="lib-add" />
            </button>
            {(cabinet?.annotations ?? []).length > 0 && (
              <div className="lib-group">
                <div className="lib-group-title">当前柜体的文字说明（点选编辑）</div>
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
                  <button key={text} className="lib-item" disabled={!cabinet} onClick={() => cabinet && addAnnotation(cabinet.id, { text })}>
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
