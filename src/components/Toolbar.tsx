import {
  ArrowLeft, Save, Undo2, Redo2, Copy, Trash2, Move3d, Rotate3d, Ruler,
  Download, Box, Home, Eye, EyeOff, Grid3x3, MessageSquarePlus,
  MousePointer2, DoorOpen, Scissors, LayoutGrid, Factory, Pentagon, PenLine, Type, PencilRuler,
} from 'lucide-react'
import { deleteCurrentTarget, useStore } from '../store/useStore'

export function Toolbar({ onExport, onHome, onProduction, onOutline, onSketch, onDrawn }: { onExport: () => void; onHome: () => void; onProduction?: () => void; onOutline?: () => void; onSketch?: () => void; onDrawn?: () => void }) {
  const project = useStore((s) => s.project)
  const saving = useStore((s) => s.saving)
  const tool = useStore((s) => s.tool)
  const addKind = useStore((s) => s.addKind)
  const showDoors = useStore((s) => s.showDoors)
  const measuring = useStore((s) => s.measuring)
  const annotationsHidden = useStore((s) => s.annotationsHidden)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const { newProject, saveNow, undo, redo, duplicateCabinet, setTool, setAddKind, toggleDoors, toggleMeasuring, toggleAnnotationsHidden, renameProject, addAnnotation } = useStore()

  const onAddNote = () => {
    const s = useStore.getState()
    const cabinetId = selectedCabinetId ?? project?.cabinets[0]?.id ?? s.ensureFreeform()
    if (!cabinetId) return
    addAnnotation(cabinetId)
  }

  const onDelete = () => {
    deleteCurrentTarget()
  }

  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <button className="icon-btn" title="返回首页" onClick={onHome}><Home size={18} /></button>
        <div className="toolbar-divider" />
        <div className="brand-mark small"><Box size={17} /></div>
        <input className="project-name" value={project?.name ?? ''} onChange={(e) => renameProject(e.target.value)} aria-label="工程名称" />
        <span className="save-state">{saving ? '保存中…' : '已自动保存'}</span>
      </div>
      <div className="toolbar-center">
        <button className="tool-btn" onClick={() => newProject()} title="新建工程"><FilePlusIcon /> <span className="tool-label optional">新建</span></button>
        <button className="tool-btn" onClick={saveNow} title="保存工程"><Save size={16} /> <span className="tool-label optional">保存</span></button>
        <button className="icon-btn" onClick={undo} title="撤销"><Undo2 size={17} /></button>
        <button className="icon-btn" onClick={redo} title="恢复"><Redo2 size={17} /></button>
        <div className="toolbar-divider" />
        <button className="tool-btn" onClick={() => selectedCabinetId && duplicateCabinet(selectedCabinetId)} title="复制柜体"><Copy size={16} /> <span className="tool-label optional">复制</span></button>
        <button className="tool-btn danger" onClick={onDelete} title="删除"><Trash2 size={16} /> 删除</button>
        <div className="toolbar-divider" />
        <button className={`tool-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')} title="点选：点板件/柜体选择，点中板件后可拖手柄调尺寸"><MousePointer2 size={16} /> 选择</button>
        <button className={`tool-btn ${tool === 'move' ? 'active' : ''}`} onClick={() => setTool(tool === 'move' ? 'select' : 'move')} title="移动"><Move3d size={16} /> 移动</button>
        <button className={`tool-btn ${tool === 'rotate' ? 'active' : ''}`} onClick={() => setTool(tool === 'rotate' ? 'select' : 'rotate')} title="旋转"><Rotate3d size={16} /> 旋转</button>
        <button className={`tool-btn ${tool === 'openclose' ? 'active' : ''}`} onClick={() => setTool(tool === 'openclose' ? 'select' : 'openclose')} title="开合：点门板/抽屉切换打开与关闭"><DoorOpen size={16} /> 开合</button>
        <button className={`tool-btn ${tool === 'add' ? 'active' : ''}`} onClick={() => setTool(tool === 'add' ? 'select' : 'add')} title="加板：在柜体内部加层板/竖隔板，或在自由拼装区随意添加板件（如背景板）"><LayoutGrid size={16} /> 加板</button>
        {tool === 'add' && (
          <div className="tool-options" role="group" aria-label="加板类型">
            <button type="button" data-add-kind="shelf" className={addKind === 'shelf' ? 'active' : ''} onClick={() => setAddKind('shelf')}>层板</button>
            <button type="button" data-add-kind="divider" className={addKind === 'divider' ? 'active' : ''} onClick={() => setAddKind('divider')}>隔板</button>
            <button type="button" data-add-kind="board" className={addKind === 'board' ? 'active' : ''} onClick={() => setAddKind('board')}>背景板</button>
            <button type="button" data-add-kind="wall" className={addKind === 'wall' ? 'active' : ''} onClick={() => setAddKind('wall')} title="模拟墙：一块竖直大墙板，可把置物篮 / 毛巾杆 / 挂钩 / 架子贴在墙面上">模拟墙</button>
          </div>
        )}
        <button className={`tool-btn ${tool === 'cut' ? 'active' : ''}`} onClick={() => setTool(tool === 'cut' ? 'select' : 'cut')} title="切割：在柜体上划直线（自动水平/垂直），把板件一分为二"><Scissors size={16} /> 切割</button>
        <button className="tool-btn" onClick={onAddNote} title="添加文字说明"><MessageSquarePlus size={16} /> 标注</button>
        <button className={`tool-btn ${annotationsHidden ? 'active' : ''}`} data-toggle-annotations onClick={toggleAnnotationsHidden} title={annotationsHidden ? '显示全部文字说明' : '一键隐藏全部文字说明'}><Type size={16} /> <span className="tool-label">{annotationsHidden ? '显示文字' : '隐藏文字'}</span></button>
        <button className={`icon-btn ${measuring ? 'active' : ''}`} onClick={toggleMeasuring} title="测量"><Ruler size={17} /></button>
        <button className={`icon-btn ${showDoors ? 'active' : ''}`} onClick={toggleDoors} title={showDoors ? '隐藏门板' : '显示门板'}>{showDoors ? <Eye size={17} /> : <EyeOff size={17} />}</button>
      </div>
      <div className="toolbar-right">
        <span className="desktop-hint"><Grid3x3 size={14} /> 网格捕捉 {project?.settings.snap ?? 5}mm</span>
        {onSketch && <button className="btn primary-outline" data-open-sketch onClick={onSketch} title="自由画柜：像画画一样在格子里划线分区，自动识别门板/抽屉/挂衣区并直接生成柜体与效果图"><PenLine size={16} /> 自由画柜</button>}
        {onDrawn && <button className="btn primary-outline" data-open-drawn onClick={onDrawn} title="手绘架体：用笔触自己画金属置衣区（立柱/层板/挂衣杆）或猫爬架（剑麻柱/跳台/猫窝/爬梯/吊床），自动生成真实成品且可继续编辑"><PencilRuler size={16} /> 手绘架体</button>}
        {onProduction && <button className="btn" data-open-production onClick={onProduction} title="专业生产中心：板件开料 / 封边 / 孔位 / 板材排版 / 加工图"><Factory size={16} /> 生产中心</button>}
        {onOutline && <button className="btn" data-open-outline onClick={onOutline} title="异形轮廓编辑器：凹形 / 斜角 / 梯形 / 弧形 / 斜顶 / 多边形 / 自由绘制"><Pentagon size={16} /> 异形轮廓</button>}
        <button className="btn primary" onClick={onExport}><Download size={16} /> 导出</button>
      </div>
    </header>
  )
}

function FilePlusIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="18" x2="12" y2="12" /><line x1="9" y1="15" x2="15" y2="15" /></svg>
}

export function BackToHomeIcon() { return <ArrowLeft size={18} /> }
