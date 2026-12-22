import {
  ArrowLeft, Save, Undo2, Redo2, Copy, Trash2, Move3d, Rotate3d, Ruler,
  Download, Box, Home, Eye, EyeOff, Grid3x3, MessageSquarePlus,
} from 'lucide-react'
import { useStore } from '../store/useStore'

export function Toolbar({ onExport, onHome }: { onExport: () => void; onHome: () => void }) {
  const project = useStore((s) => s.project)
  const saving = useStore((s) => s.saving)
  const tool = useStore((s) => s.tool)
  const showDoors = useStore((s) => s.showDoors)
  const measuring = useStore((s) => s.measuring)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const selection = useStore((s) => s.selection)
  const { newProject, saveNow, undo, redo, duplicateCabinet, removeCabinet, setTool, toggleDoors, toggleMeasuring, renameProject, addAnnotation } = useStore()

  const onAddNote = () => {
    const cabinetId = selectedCabinetId ?? project?.cabinets[0]?.id
    if (!cabinetId) {
      useStore.getState().showToast('请先从首页或左侧组件库添加一个柜体')
      setTimeout(() => useStore.getState().showToast(null), 2500)
      return
    }
    addAnnotation(cabinetId)
  }

  const onDelete = () => {
    if (selection) {
      const c = project?.cabinets.find((x) => x.id === selectedCabinetId)
      if (!c) return
      if (selection.kind === 'panel') c.panels.filter((p) => p.id === selection.id).forEach((p) => useStore.getState().removePanel(c.id, p.id))
      if (selection.kind === 'hardware') useStore.getState().removeHardware(c.id, selection.id)
      if (selection.kind === 'door') useStore.getState().updateDoor(c.id, selection.id, { visible: false })
      if (selection.kind === 'drawer') useStore.getState().updateDrawer(c.id, selection.id, { visible: false })
      if (selection.kind === 'annotation') useStore.getState().removeAnnotation(c.id, selection.id)
    } else if (selectedCabinetId) {
      const c = project?.cabinets.find((x) => x.id === selectedCabinetId)
      if (c && window.confirm(`确定删除柜体「${c.name}」？此操作可撤销。`)) removeCabinet(selectedCabinetId)
    }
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
        <button className="tool-btn" onClick={() => newProject()} title="新建工程"><FilePlusIcon /> 新建</button>
        <button className="tool-btn" onClick={saveNow} title="保存工程"><Save size={16} /> 保存</button>
        <button className="icon-btn" onClick={undo} title="撤销"><Undo2 size={17} /></button>
        <button className="icon-btn" onClick={redo} title="恢复"><Redo2 size={17} /></button>
        <div className="toolbar-divider" />
        <button className="tool-btn" onClick={() => selectedCabinetId && duplicateCabinet(selectedCabinetId)} title="复制柜体"><Copy size={16} /> 复制</button>
        <button className="tool-btn danger" onClick={onDelete} title="删除"><Trash2 size={16} /> 删除</button>
        <div className="toolbar-divider" />
        <button className={`tool-btn ${tool === 'move' ? 'active' : ''}`} onClick={() => setTool(tool === 'move' ? 'select' : 'move')}><Move3d size={16} /> 移动</button>
        <button className={`tool-btn ${tool === 'rotate' ? 'active' : ''}`} onClick={() => setTool(tool === 'rotate' ? 'select' : 'rotate')}><Rotate3d size={16} /> 旋转</button>
        <button className="tool-btn" onClick={onAddNote} title="添加文字说明"><MessageSquarePlus size={16} /> 标注</button>
        <button className={`icon-btn ${measuring ? 'active' : ''}`} onClick={toggleMeasuring} title="测量"><Ruler size={17} /></button>
        <button className={`icon-btn ${showDoors ? 'active' : ''}`} onClick={toggleDoors} title={showDoors ? '隐藏门板' : '显示门板'}>{showDoors ? <Eye size={17} /> : <EyeOff size={17} />}</button>
      </div>
      <div className="toolbar-right">
        <span className="desktop-hint"><Grid3x3 size={14} /> 网格捕捉 {project?.settings.snap ?? 5}mm</span>
        <button className="btn primary" onClick={onExport}><Download size={16} /> 导出</button>
      </div>
    </header>
  )
}

function FilePlusIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="18" x2="12" y2="12" /><line x1="9" y1="15" x2="15" y2="15" /></svg>
}

export function BackToHomeIcon() { return <ArrowLeft size={18} /> }
