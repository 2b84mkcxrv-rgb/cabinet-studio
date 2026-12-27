import { useState } from 'react'
import { X, Image, FileText, FileJson, Table2, Download, Loader2 } from 'lucide-react'
import type { ViewMode } from '../types'
import {
  capture2D, capture3D, downloadDataUrl, exportAnnotationCSV, exportHardwareCSV, exportJSON, exportPDF, exportPanelCSV,
} from '../utils/exporters'
import { useStore } from '../store/useStore'

const VIEW_NAMES: Array<{ id: Exclude<ViewMode, '3d'>; name: string }> = [
  { id: 'front', name: '正视图' },
  { id: 'side', name: '左侧视图' },
  { id: 'side-right', name: '右侧视图' },
  { id: 'top', name: '俯视图' },
  { id: 'structure', name: '结构图' },
  { id: 'outline', name: '轮廓图' },
]

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  if (!project) return null

  const safeName = (suffix: string) => `${project.name}-${suffix}`

  const do3D = () => {
    const data = capture3D()
    if (data) downloadDataUrl(data, safeName('3D效果图.png'))
    else setError('3D 画布尚未就绪，请切换到 3D 视图后重试')
  }

  const do2D = async (view: Exclude<ViewMode, '3d'>) => {
    setBusy(view)
    setError('')
    try {
      useStore.getState().setView(view)
      await new Promise((r) => setTimeout(r, 250))
      const data = await capture2D(view)
      if (data) downloadDataUrl(data, safeName(`${VIEW_NAMES.find((v) => v.id === view)?.name}.png`))
      else setError('2D 图纸生成失败')
    } finally {
      setBusy(null)
    }
  }

  const doPDF = async () => {
    setBusy('pdf')
    setError('')
    try {
      useStore.getState().setView('front')
      await new Promise((r) => setTimeout(r, 250))
      await exportPDF(project)
    } catch (e) {
      setError(`PDF 生成失败：${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h2>导出工程与图纸</h2><button onClick={onClose}><X size={20} /></button></div>
        <div className="modal-body">
          {error && <div className="error-banner">{error}</div>}
          <div className="export-group">
            <div className="export-group-title"><Image size={16} /> 效果图</div>
            <div className="export-grid">
              <button className="export-card" onClick={do3D}><strong>3D 效果图</strong><span>PNG · 当前 3D 视角</span><Download size={16} /></button>
              {VIEW_NAMES.map((v) => (
                <button key={v.id} className="export-card" disabled={busy === v.id} onClick={() => do2D(v.id)}>
                  {busy === v.id ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
                  <strong>{v.name} PNG</strong><span>矢量图纸栅格化导出</span>
                </button>
              ))}
            </div>
          </div>
          <div className="export-group">
            <div className="export-group-title"><Table2 size={16} /> 清单</div>
            <div className="export-grid">
              <button className="export-card" onClick={() => exportPanelCSV(project)}><Download size={16} /><strong>板件尺寸清单</strong><span>CSV · 含宽高深厚数量</span></button>
              <button className="export-card" onClick={() => exportHardwareCSV(project)}><Download size={16} /><strong>五金清单</strong><span>CSV · 含规格与数量</span></button>
              <button className="export-card" onClick={() => exportAnnotationCSV(project)}><Download size={16} /><strong>文字说明清单</strong><span>CSV · 说明内容与关联部件</span></button>
            </div>
          </div>
          <div className="export-group">
            <div className="export-group-title"><FileText size={16} /> 工程文档</div>
            <div className="export-grid">
              <button className="export-card" disabled={busy === 'pdf'} onClick={doPDF}>
                {busy === 'pdf' ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
                <strong>工程 PDF</strong><span>真实数据图纸 + 清单</span>
              </button>
              <button className="export-card" onClick={() => exportJSON(project)}><FileJson size={16} /><strong>工程 JSON</strong><span>可完整重新导入</span></button>
            </div>
          </div>
          <p className="export-note">所有导出均在本地完成，不会上传任何数据。清除浏览器数据前请务必导出 JSON 备份。</p>
        </div>
      </div>
    </div>
  )
}
