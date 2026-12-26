import { useRef, useState } from 'react'
import {
  Bath, BookOpen, Boxes, CookingPot, Droplets, Footprints, Gem, LayoutPanelTop,
  Pentagon, PenTool, Refrigerator, Shirt, Sparkles, Sun, Tv, TrendingUp, Wine, Box,
  FolderOpen, FilePlus2, Upload, Trash2, Copy, Pencil, ShieldCheck, HardDrive, Languages,
  Cat, Castle, Grip, Layers, PenLine,
} from 'lucide-react'
import { CATALOG } from '../data/catalog'
import { useStore } from '../store/useStore'

const ICONS: Record<string, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  Shirt, Sparkles, CookingPot, Refrigerator, Droplets, Bath, Wine, Footprints,
  Tv, Sun, Boxes, BookOpen, Gem, LayoutPanelTop, TrendingUp, Pentagon, PenTool,
  Cat, Castle, Grip,
}

export function Home() {
  const meta = useStore((s) => s.meta)
  const newProject = useStore((s) => s.newProject)
  const openProject = useStore((s) => s.openProject)
  const importProject = useStore((s) => s.importProject)
  const removeProject = useStore((s) => s.removeProject)
  const copyProject = useStore((s) => s.copyProject)
  const renameProjectById = useStore((s) => s.renameProjectById)
  const fileRef = useRef<HTMLInputElement>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')

  const handleImport = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => importProject(String(reader.result))
    reader.readAsText(file)
  }

  const startSketch = () => {
    newProject('自由画柜衣柜')
    setTimeout(() => useStore.getState().openSketch(), 0)
  }

  const startWith = (name: string, category: string) => {
    newProject(name)
    setTimeout(() => useStore.getState().addCabinet(CATALOG.find((c) => c.category === category) ?? CATALOG[0]), 0)
  }

  return (
    <div className="home">
      <header className="home-header">
        <div className="brand">
          <div className="brand-mark"><Box size={22} strokeWidth={2.2} /></div>
          <div><strong>Cabinet Studio</strong><span>全屋定制智能设计器</span></div>
        </div>
        <nav className="home-nav">
          <span><ShieldCheck size={15} /> 本地运行</span>
          <span><Languages size={15} /> 中文</span>
          <button className="btn ghost" onClick={() => fileRef.current?.click()}><Upload size={15} /> 导入工程</button>
          <button className="btn primary" onClick={() => newProject()}><FilePlus2 size={16} /> 新建工程</button>
        </nav>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImport(f); e.target.value = '' }} />
      </header>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">本地运行 · 无需注册 · 免费使用</div>
          <h1>把脑海中的柜子<br /><em>变成可以施工的图纸</em></h1>
          <p>衣柜、L 型厨房、异形柜，以及猫爬架、猫城堡和通天立柱金属衣柜。真实板件与五金结构、2D/3D 实时同步、尺寸自动计算；也可以「自由画柜」——像画画一样在格子里划线分区，自动变出带门板、抽屉、挂衣区和灯带的衣柜效果图与可生产柜体。</p>
          <div className="hero-actions">
            <button className="btn primary large" onClick={() => newProject()}><FilePlus2 size={18} /> 开始设计</button>
            <button className="btn outline large sketch-cta" data-home-sketch onClick={startSketch}><PenLine size={18} /> 自由画柜</button>
            <button className="btn outline large" onClick={() => fileRef.current?.click()}><FolderOpen size={18} /> 打开工程</button>
          </div>
          <div className="hero-stats">
            <div><strong>{CATALOG.length}</strong><span>柜体类型</span></div>
            <div><strong>11</strong><span>轮廓形状</span></div>
            <div><strong>35+</strong><span>五金组件</span></div>
            <div><strong>100%</strong><span>本地计算</span></div>
          </div>
        </div>
        <div className="hero-visual">
          <div className="hero-canvas">
            <div className="hero-cabinet">
              <div className="hc-door"><span /></div>
              <div className="hc-door"><span /></div>
              <div className="hc-drawer"><span /></div>
              <div className="hc-drawer"><span /></div>
            </div>
            <div className="hero-dim hero-dim-w">1800 mm</div>
            <div className="hero-dim hero-dim-h">2400 mm</div>
            <div className="hero-tag">实时 3D 预览</div>
          </div>
        </div>
      </section>

      <section className="catalog-section">
        <div className="section-head">
          <div><h2>选择柜体类型</h2><p>点击直接创建一个带完整板件结构的工程</p></div>
        </div>
        <div className="catalog-grid">
          {CATALOG.map((item) => {
            const Icon = ICONS[item.icon] ?? Box
            return (
              <button key={item.category} className="catalog-card" onClick={() => startWith(item.name, item.category)}>
                <div className="catalog-icon"><Icon size={24} strokeWidth={1.7} /></div>
                <div className="catalog-text"><strong>{item.name}</strong><span>{item.subtitle}</span></div>
                <div className="catalog-size">{item.width}×{item.height}×{item.depth}</div>
              </button>
            )
          })}
        </div>
      </section>

      <section className="recent-section">
        <div className="section-head">
          <div><h2>最近设计</h2><p>工程保存在本机浏览器，刷新后依然可以打开</p></div>
          <div className="recent-actions">
            <button className="btn ghost" onClick={() => fileRef.current?.click()}><Upload size={15} /> 导入 JSON</button>
            <button className="btn ghost" onClick={() => { newProject('自由拼装'); setTimeout(() => useStore.getState().ensureFreeform(), 0) }} title="空白自由拼装区：随意添加板件自己拼柜子、猫爬架"><Layers size={15} /> 自由拼装</button>
            <button className="btn ghost" onClick={() => newProject()}><FolderOpen size={15} /> 新建空白工程</button>
          </div>
        </div>
        {meta.length === 0 ? (
          <div className="empty-recent"><HardDrive size={30} /><strong>还没有本地工程</strong><span>从上方选择一个柜体类型，或点击「新建工程」开始</span></div>
        ) : (
          <div className="recent-grid">
            {meta.map((p) => (
              <div key={p.id} className="recent-card">
                <button className="recent-open" onClick={() => openProject(p.id)}>
                  <div className="recent-icon"><Box size={20} /></div>
                  <div className="recent-info"><strong>{renaming === p.id ? '' : p.name}</strong><span>{new Date(p.updatedAt).toLocaleString('zh-CN')} · {p.cabinetCount} 个柜体</span></div>
                </button>
                <div className="recent-tools">
                  <button title="重命名" onClick={() => { setRenaming(p.id); setName(p.name) }}><Pencil size={14} /></button>
                  <button title="复制" onClick={() => copyProject(p.id)}><Copy size={14} /></button>
                  <button title="删除" onClick={() => { if (window.confirm(`确定删除工程「${p.name}」？此操作不可恢复，建议先导出 JSON 备份。`)) removeProject(p.id) }}><Trash2 size={14} /></button>
                </div>
                {renaming === p.id && (
                  <div className="rename-row">
                    <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
                    <button className="btn primary small" onClick={() => { renameProjectById(p.id, name); setRenaming(null) }}>保存</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <footer className="home-footer">
        <span>⚠️ 清除浏览器数据可能导致本地工程丢失，重要项目请定期导出 JSON 备份。</span>
        <span>Cabinet Studio · 所有计算在你的浏览器中完成，不上传任何工程数据</span>
      </footer>
    </div>
  )
}
