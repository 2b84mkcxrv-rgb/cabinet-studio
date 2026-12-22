import { jsPDF } from 'jspdf'
import type { Project, ViewMode } from '../types'
import { hardwareList, panelCutList } from '../engine/calc'
import { describeAnnotationTarget } from '../engine/annotations'

export function downloadBlob(data: Blob | string, filename: string, type = 'application/json') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportJSON(project: Project) {
  downloadBlob(JSON.stringify(project, null, 2), `${project.name}.json`)
}

function csvCell(value: unknown) {
  const s = String(value ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function exportPanelCSV(project: Project) {
  const rows = panelCutList(project.cabinets)
  const lines = [['柜体', '板件名称', '类型', '宽(mm)', '高(mm)', '深(mm)', '厚度(mm)', '材质', '数量'].join(',')]
  for (const r of rows) lines.push([r.cabinet, r.name, r.kind, r.width, r.height, r.depth, r.thickness, r.material, r.quantity].map(csvCell).join(','))
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-板件清单.csv`, 'text/csv;charset=utf-8')
}

export function exportHardwareCSV(project: Project) {
  const rows = hardwareList(project.cabinets)
  const lines = [['柜体', '名称', '类型', '规格', '数量'].join(',')]
  for (const r of rows) lines.push([r.cabinet, r.name, r.type, r.size, r.quantity].map(csvCell).join(','))
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-五金清单.csv`, 'text/csv;charset=utf-8')
}

/** 汇总全部文字说明（用于 CSV / PDF 清单） */
export function annotationList(project: Project) {
  const rows: Array<{ cabinet: string; text: string; target: string }> = []
  for (const c of project.cabinets) {
    for (const a of c.annotations ?? []) {
      rows.push({
        cabinet: c.name,
        text: a.text.trim() ? a.text.trim() : '（未填写）',
        target: describeAnnotationTarget(c, a.target),
      })
    }
  }
  return rows
}

export function exportAnnotationCSV(project: Project) {
  const rows = annotationList(project)
  const lines = [['柜体', '文字说明', '关联对象'].join(',')]
  for (const r of rows) lines.push([r.cabinet, r.text, r.target].map(csvCell).join(','))
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-文字说明.csv`, 'text/csv;charset=utf-8')
}

export function capture3D(): string | null {
  const canvas = document.querySelector('canvas') as HTMLCanvasElement | null
  if (!canvas) return null
  try { return canvas.toDataURL('image/png') } catch { return null }
}

export async function capture2D(view: Exclude<ViewMode, '3d'>): Promise<string | null> {
  const svg = document.getElementById('view2d-svg') as SVGSVGElement | null
  if (!svg) return null
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  const source = new XMLSerializer().serializeToString(clone)
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }))
  const img = new Image()
  img.crossOrigin = 'anonymous'
  return new Promise((resolve) => {
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 1800
      canvas.height = Math.round((1800 * (svg.viewBox.baseVal.height || 1000)) / (svg.viewBox.baseVal.width || 1800))
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#f7f8fa'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null) }
    img.src = url
  })
}

async function compressForPDF(dataUrl: string, maxWidth = 1400, quality = 0.82): Promise<string> {
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('图片压缩失败'))
    img.src = dataUrl
  })
  const scale = Math.min(1, maxWidth / img.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', quality)
}

async function dataUrlToDoc(doc: jsPDF, dataUrl: string, x: number, y: number, w: number, h: number) {
  doc.addImage(await compressForPDF(dataUrl), 'JPEG', x, y, w, h)
}

function drawTextCanvas(lines: string[], width = 1400, lineHeight = 34): string {
  const height = Math.max(200, lines.length * lineHeight + 80)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#1f2937'
  ctx.font = '600 26px "Microsoft YaHei", "PingFang SC", sans-serif'
  ctx.fillText('Cabinet Studio 工程报告', 40, 48)
  ctx.font = '20px "Microsoft YaHei", "PingFang SC", sans-serif'
  lines.forEach((line, i) => {
    ctx.fillStyle = line.startsWith('##') ? '#2f7de1' : '#374151'
    ctx.fillText(line.replace(/^##\s*/, ''), 40, 100 + i * lineHeight)
  })
  return canvas.toDataURL('image/png')
}

export async function exportPDF(project: Project) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()

  const info = [
    `工程名称：${project.name}`,
    `创建时间：${new Date(project.createdAt).toLocaleString('zh-CN')}`,
    `更新时间：${new Date(project.updatedAt).toLocaleString('zh-CN')}`,
    `柜体数量：${project.cabinets.length}`,
    ...project.cabinets.map((c) => `## ${c.name}：宽 ${c.width} × 高 ${c.height} × 深 ${c.depth} mm，板厚 ${c.boardThickness} mm，${c.panels.length} 块板件，${c.doors.length} 扇门，${c.drawers.length} 个抽屉，${(c.annotations ?? []).length} 条文字说明`),
    '说明：本报告全部尺寸与图形均由本地工程数据实时计算生成。',
  ]
  await dataUrlToDoc(doc, drawTextCanvas(info), 10, 10, pageW - 20, Math.min(pageH - 20, ((info.length * 34 + 80) / 1400) * (pageW - 20)))

  const front = await capture2D('front')
  if (front) {
    doc.addPage()
    doc.setFontSize(14)
    doc.text('正视图 FRONT VIEW', 12, 12)
    await dataUrlToDoc(doc, front, 10, 18, pageW - 20, pageH - 26)
  }
  const top = await capture2D('top')
  if (top) {
    doc.addPage()
    doc.setFontSize(14)
    doc.text('俯视图 TOP VIEW', 12, 12)
    await dataUrlToDoc(doc, top, 10, 18, pageW - 20, pageH - 26)
  }
  const structure = await capture2D('structure')
  if (structure) {
    doc.addPage()
    doc.setFontSize(14)
    doc.text('内部结构图 STRUCTURE', 12, 12)
    await dataUrlToDoc(doc, structure, 10, 18, pageW - 20, pageH - 26)
  }

  const panels = panelCutList(project.cabinets)
  const hardware = hardwareList(project.cabinets)
  const panelLines = [
    '## 板件尺寸清单（mm）',
    '柜体 | 板件 | 类型 | 宽 | 高 | 深 | 厚 | 数量',
    ...panels.map((r) => `${r.cabinet} | ${r.name} | ${r.kind} | ${r.width} | ${r.height} | ${r.depth} | ${r.thickness} | ${r.quantity}`),
  ]
  await dataUrlToDoc(doc, drawTextCanvas(panelLines, 1600, 30), 10, 10, pageW - 20, Math.min(pageH - 20, ((panelLines.length * 30 + 80) / 1600) * (pageW - 20)))
  if (hardware.length) {
    doc.addPage()
    const hwLines = [
      '## 五金清单',
      '柜体 | 名称 | 类型 | 规格 | 数量',
      ...hardware.map((r) => `${r.cabinet} | ${r.name} | ${r.type} | ${r.size} | ${r.quantity}`),
    ]
    await dataUrlToDoc(doc, drawTextCanvas(hwLines, 1600, 30), 10, 10, pageW - 20, Math.min(pageH - 20, ((hwLines.length * 30 + 80) / 1600) * (pageW - 20)))
  }
  const notes = annotationList(project)
  if (notes.length) {
    doc.addPage()
    const noteLines = [
      '## 文字说明清单',
      '柜体 | 说明内容 | 关联对象',
      ...notes.map((r) => `${r.cabinet} | ${r.text.replace(/\s*\n\s*/g, ' / ')} | ${r.target}`),
    ]
    await dataUrlToDoc(doc, drawTextCanvas(noteLines, 1600, 30), 10, 10, pageW - 20, Math.min(pageH - 20, ((noteLines.length * 30 + 80) / 1600) * (pageW - 20)))
  }
  doc.save(`${project.name}-工程图纸.pdf`)
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  if (!dataUrl) return
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}
