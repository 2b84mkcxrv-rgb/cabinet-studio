import { useEffect, useState } from 'react'
import { Box, Layers, Eye, Grid2X2, Ruler, Settings2, PanelLeft, PanelRight, Layers3 } from 'lucide-react'
import type { ViewMode } from '../types'
import { deleteCurrentTarget, useStore } from '../store/useStore'
import { Toolbar } from './Toolbar'
import { LibraryPanel } from './LibraryPanel'
import { PropertiesPanel } from './PropertiesPanel'
import { View3D } from './View3D'
import { View2D } from './View2D'
import { ExportDialog } from './ExportDialog'
import { AISettings } from './AISettings'
import { DeleteDialog } from './DeleteDialog'
import { ProductionCenter } from './ProductionCenter'
import { OutlineEditor } from './OutlineEditor'
import { SketchStudio } from './SketchStudio'
import { BoardCutEditor } from './BoardCutEditor'
import { DrawnStudio } from './DrawnStudio'
import { CabinetQuickEditor } from './CabinetQuickEditor'

const VIEWS: Array<{ id: ViewMode; name: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: '3d', name: '3D 视图', icon: Box },
  { id: 'front', name: '正视图', icon: Eye },
  { id: 'side', name: '左侧视图', icon: Eye },
  { id: 'side-right', name: '右侧视图', icon: Eye },
  { id: 'top', name: '俯视图', icon: Grid2X2 },
  { id: 'structure', name: '结构图', icon: Layers },
  { id: 'outline', name: '轮廓图', icon: Ruler },
]

export function Editor({ onHome }: { onHome: () => void }) {
  const project = useStore((s) => s.project)
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  const toast = useStore((s) => s.toast)
  const deleteOpen = useStore((s) => s.deleteOpen)
  const closeDeleteDialog = useStore((s) => s.closeDeleteDialog)
  const selectScope = useStore((s) => s.selectScope)
  const setSelectScope = useStore((s) => s.setSelectScope)
  const [exportOpen, setExportOpen] = useState(false)
  const [aiOpen, setAIOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [prodOpen, setProdOpen] = useState(false)
  const boardCut = useStore((s) => s.boardCut)
  const drawnOpen = useStore((s) => s.drawnOpen)
  const cabinetQuick = useStore((s) => s.cabinetQuick)
  const outlineOpen = useStore((s) => s.outlineOpen)
  const setOutlineOpen = useStore((s) => s.setOutlineOpen)
  const sketchOpen = useStore((s) => s.sketchOpen)
  const [mobileLibrary, setMobileLibrary] = useState(false)
  const [mobileProperties, setMobileProperties] = useState(false)

  if (!project) return null
  const cabinetCount = project.cabinets.filter((c) => !c.freeform).length
  const freeCount = project.cabinets.filter((c) => c.freeform).length
  const panelCount = project.cabinets.reduce((n, c) => n + c.panels.length, 0)
  const annotationCount = project.cabinets.reduce((n, c) => n + (c.annotations?.length ?? 0), 0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      const mod = e.ctrlKey || e.metaKey
      const s = useStore.getState()
      if (s.deleteOpen) return
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); s.saveNow(); return }
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); s.undo(); return }
      if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); s.redo(); return }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); if (s.selectedCabinetId) s.duplicateCabinet(s.selectedCabinetId); return }
      if (typing) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteCurrentTarget()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="editor">
      <Toolbar onExport={() => setExportOpen(true)} onHome={onHome} onProduction={() => setProdOpen(true)} onOutline={() => setOutlineOpen(true)} onSketch={() => useStore.getState().openSketch()} onDrawn={() => useStore.getState().openDrawn()} />
      <div className={`editor-body ${mobileLibrary ? 'show-library' : ''} ${mobileProperties ? 'show-properties' : ''}`}>
        <div
          className={`mobile-scrim ${mobileLibrary || mobileProperties ? 'visible' : ''}`}
          onClick={() => { setMobileLibrary(false); setMobileProperties(false) }}
          aria-hidden="true"
        />
        <LibraryPanel />
        <main className="workspace">
          <div className="view-tabs">
            {VIEWS.map((v) => {
              const Icon = v.icon
              return <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}><Icon size={14} /> {v.name}</button>
            })}
            <div className="view-tabs-spacer" />
            <div className="scope-switch" role="group" aria-label="选择目标">
              <span className="scope-label"><Layers3 size={13} /> 选择</span>
              <button type="button" data-scope="part" className={selectScope === 'part' ? 'active' : ''} aria-pressed={selectScope === 'part'} onClick={() => setSelectScope('part')}>组件</button>
              <button type="button" data-scope="whole" className={selectScope === 'whole' ? 'active' : ''} aria-pressed={selectScope === 'whole'} onClick={() => setSelectScope('whole')}>整体</button>
            </div>
            <div className="mobile-panel-btns">
              <button className="view-tab-action" onClick={() => { setMobileLibrary(!mobileLibrary); setMobileProperties(false) }}><PanelLeft size={15} /></button>
              <button className="view-tab-action" onClick={() => { setMobileProperties(!mobileProperties); setMobileLibrary(false) }}><PanelRight size={15} /></button>
            </div>
            <button className="view-tab-action" onClick={() => setSettingsOpen(!settingsOpen)} title="工程设置"><Settings2 size={15} /> 设置</button>
          </div>
          {settingsOpen && (
            <div className="settings-strip">
              <label><input type="checkbox" checked={project.settings.gridVisible} onChange={(e) => useStore.getState().setSettings({ gridVisible: e.target.checked })} /> 显示网格</label>
              <label><input type="checkbox" checked={project.settings.dimensionsVisible} onChange={(e) => useStore.getState().setSettings({ dimensionsVisible: e.target.checked })} /> 显示尺寸</label>
              <label>捕捉步长 <input type="number" min={1} step={1} value={project.settings.snap} onChange={(e) => useStore.getState().setSettings({ snap: Number(e.target.value) })} /> mm</label>
              <button className="btn ghost small" onClick={() => setAIOpen(true)}>AI 设置</button>
            </div>
          )}
          <div className="viewport">
            {view === '3d' ? <View3D /> : <View2D view={view} />}
          </div>
          <div className="status-bar">
            <span>柜体 <strong>{cabinetCount}</strong></span>
            {freeCount > 0 && <span>自由拼装区 <strong>{freeCount}</strong></span>}
            <span>板件 <strong>{panelCount}</strong></span>
            <span>说明 <strong>{annotationCount}</strong></span>
            <span>单位 <strong>mm</strong></span>
            <span className="status-spacer" />
            <span className="kbd-hint">快捷键：<kbd>Ctrl+S</kbd> 保存 <kbd>Ctrl+Z</kbd> 撤销 <kbd>Ctrl+D</kbd> 复制 <kbd>Del</kbd> 删除</span>
            <span>本地工程 · 自动保存</span>
          </div>
        </main>
        <PropertiesPanel onAISettings={() => setAIOpen(true)} />
      </div>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
      {deleteOpen && <DeleteDialog onClose={closeDeleteDialog} />}
      {aiOpen && <AISettings onClose={() => setAIOpen(false)} />}
      {prodOpen && <ProductionCenter onClose={() => setProdOpen(false)} />}
      {outlineOpen && <OutlineEditor onClose={() => setOutlineOpen(false)} />}
      {sketchOpen && <SketchStudio onClose={() => useStore.getState().closeSketch()} />}
      {boardCut && <BoardCutEditor />}
      {drawnOpen && <DrawnStudio />}
      {cabinetQuick && <CabinetQuickEditor />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
