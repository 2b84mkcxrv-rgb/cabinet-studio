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

/* ===================== 第二阶段：专业板件生产导出 ===================== */

import { computeProduction } from '../engine/production'
import type { ProductionPart, ProductionReport } from '../engine/production'
import type { NestProjectResult } from '../engine/nesting'
import { EDGE_LABELS, MACHINING_TYPE_LABELS, normalizeProductionSettings } from '../data/production'
import type { ProductionSettings } from '../types'

function reportOf(project: Project, report?: ProductionReport): { report: ProductionReport; production: ProductionSettings } {
  const production = normalizeProductionSettings(project.production)
  return { report: report ?? computeProduction(project.cabinets, production), production }
}

const mm = (v: number) => Math.round(v * 10) / 10

function edgesText(p: ProductionPart): string {
  return p.edges.map((e) => `${EDGE_LABELS[e.edge]}:${e.banded ? e.bandName : '不封'}`).join(' / ')
}

function contourTextOf(p: ProductionPart): string {
  if (!p.contour) return ''
  const edges = p.contour.edges.map((e) => `边${e.index + 1}:${e.type === 'line' ? '直线' : e.type === 'arc' ? '圆弧' : '曲线'} L${mm(e.length)} 角${mm(e.angle)}°${e.type === 'arc' ? ` 弧高${mm(e.bulge ?? 0)} 半径${mm(e.radius ?? 0)} 圆心角${mm(((e.sweep ?? 0) * 180) / Math.PI)}°` : ''}${e.type === 'curve' ? ` 控制点(${mm(e.ctrl?.[0] ?? 0)},${mm(e.ctrl?.[1] ?? 0)})` : ''}`).join(' | ')
  const arc = p.arc ? `；弧形：弦长${mm(p.arc.chord)} 弧高${mm(p.arc.bulge)} 半径${mm(p.arc.radius)} 弧长${mm(p.arc.arcLength)}${p.arc.concave ? ' 内凹' : ' 外凸'}` : ''
  return edges + arc
}

function openingsTextOf(p: ProductionPart): string {
  if (!p.openings?.length) return ''
  return p.openings.map((o) => `${o.name}(${o.kind === 'circle' ? `圆 R${mm(o.r ?? 0)}` : o.kind === 'rect' ? `矩形 ${mm(o.w ?? 0)}×${mm(o.h ?? 0)}` : `轮廓内缩${mm(o.r ?? 0)}`} @(${mm(o.cx)},${mm(o.cy)}) ${o.fill === 'glass' ? '镶嵌玻璃' : o.fill === 'same' ? '同色衬板' : '通透镂空'} 面积${mm(o.area)} 周长${mm(o.perimeter)})`).join(' | ')
}

function bendTextOf(p: ProductionPart): string {
  if (!p.bend) return ''
  const b = p.bend
  return `展开${mm(b.arcLength)}×${mm(b.height)} 分${b.segments}段 每段${mm(b.step)} 折弯${mm(b.bendAngleDeg)}° R${mm(b.radius)} 弧高${mm(b.bulge)} 弦长${mm(b.chord)} ${b.direction === 'in' ? '内凹' : '外凸'}`
}

/** 开料清单 CSV */
export function exportProductionCSV(project: Project, reportInput?: ProductionReport) {
  const { report } = reportOf(project, reportInput)
  const header = ['柜体', '部件', '类型', '板件类别', '板材规格', '基材', '颜色', '形状', '成品长(mm)', '成品宽(mm)', '厚度(mm)', '开料长(mm)', '开料宽(mm)', '封边后长(mm)', '封边后宽(mm)', '开料余量(mm)', '封边补偿(mm)', '四边封边', '封边总长(mm)', '面积(m²)', '纹理方向', '孔位/加工数', '备注', '轮廓节点数', '曲线边数', '异形轮廓参数', '需人工调整', '开口数量', '开口总面积(mm²)', '开口参数', '弯曲展开参数']
  const lines = [header.join(',')]
  for (const p of report.parts) {
    lines.push([
      p.cabinetName, p.name, p.origin === 'door' ? '门板' : '板件', p.kind, p.boardName, p.boardMaterial, p.boardColor,
      p.shape === 'polygon' ? `异形(${p.pointCount}节点)` : '矩形',
      mm(p.finished.length), mm(p.finished.width), p.finished.thickness,
      mm(p.cut.length), mm(p.cut.width), mm(p.afterEdge.length), mm(p.afterEdge.width),
      p.allowance.cut, mm(p.allowance.edgeX), edgesText(p), mm(p.bandedLength), mm(p.area / 10000), p.grain,
      p.features.length, p.warnings.join('；'),
      p.contour ? p.contour.vertices.length : '', p.contour ? p.contour.curveCount : '', contourTextOf(p), p.manualReason ?? '',
      p.openings?.length ?? '', p.openingArea ?? '', openingsTextOf(p), bendTextOf(p),
    ].map(csvCell).join(','))
  }
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-开料清单.csv`, 'text/csv;charset=utf-8')
}

/** 封边清单 CSV */
export function exportEdgeBandCSV(project: Project, reportInput?: ProductionReport) {
  const { report } = reportOf(project, reportInput)
  const lines = [['封边带', '厚度(mm)', '总长度(mm)', '总长度(m)', '封边边数'].join(',')]
  for (const e of report.edgeSummary) {
    lines.push([e.name, e.thickness, mm(e.length), mm(e.length / 1000), e.count].map(csvCell).join(','))
  }
  lines.push('')
  lines.push(['柜体', '部件', '边', '封边带', '长度(mm)'].join(','))
  for (const p of report.parts) {
    for (const e of p.edges) {
      if (!e.banded) continue
      lines.push([p.cabinetName, p.name, EDGE_LABELS[e.edge], e.bandName, mm(e.length)].map(csvCell).join(','))
    }
  }
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-封边清单.csv`, 'text/csv;charset=utf-8')
}

/** 孔位与加工特征清单 CSV */
export function exportFeaturesCSV(project: Project, reportInput?: ProductionReport) {
  const { report } = reportOf(project, reportInput)
  const lines = [['柜体', '板件', '孔位类型', '名称', 'X(mm)', 'Y(mm)', '孔径(mm)', '深度(mm)', '长度(mm)', '宽度(mm)', '角度(°)', '关联对象', '来源', '备注'].join(',')]
  for (const p of report.parts) {
    for (const f of p.features) {
      lines.push([
        p.cabinetName, p.name, MACHINING_TYPE_LABELS[f.type] ?? f.type, f.name, mm(f.x), mm(f.y),
        f.diameter ?? '', f.depth ?? '', f.length ?? '', f.width ?? '', f.angle ?? '', f.refId ?? '',
        f.custom ? '自定义' : '规则生成', f.note ?? '',
      ].map(csvCell).join(','))
    }
  }
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-孔位加工清单.csv`, 'text/csv;charset=utf-8')
}

/** 排版结果 CSV */
export function exportNestingCSV(project: Project, nest: NestProjectResult) {
  const lines = [['板材规格', '大板张数', '单张(长×宽 mm)', '板件位置序号', '板件', 'X(mm)', 'Y(mm)', '宽(mm)', '高(mm)', '旋转90°', '本张利用率(%)', '成本(元)'].join(',')]
  for (const g of nest.groups) {
    if (!g.result.sheets.length) {
      lines.push([g.boardName, 0, `${g.result.sheets[0]?.sheetLength ?? ''}×${g.result.sheets[0]?.sheetWidth ?? ''}`, '', '', '', '', '', '', '', '', 0].map(csvCell).join(','))
      continue
    }
    for (const s of g.result.sheets) {
      for (const p of s.placements) {
        lines.push([
          g.boardName, g.result.sheetCount, `${s.sheetLength}×${s.sheetWidth}`, `第 ${s.index + 1} 张`, p.label ?? p.itemId,
          mm(p.x), mm(p.y), mm(p.width), mm(p.height), p.rotated ? '是' : '否', mm(s.utilization * 100), g.cost,
        ].map(csvCell).join(','))
      }
    }
    for (const u of g.result.unplaced) {
      lines.push([g.boardName, g.result.sheetCount, '', '未排版', u.label ?? u.id, '', '', mm(u.width), mm(u.height), '', '', g.cost].map(csvCell).join(','))
    }
  }
  lines.push('')
  lines.push(['合计', '大板张数', '利用率(%)', '材料成本(元)', '未排版件数'].join(','))
  lines.push([project.name, nest.totals.sheetCount, mm(nest.totals.utilization * 100), nest.totals.cost, nest.totals.unplaced].map(csvCell).join(','))
  downloadBlob('\ufeff' + lines.join('\n'), `${project.name}-板材排版.csv`, 'text/csv;charset=utf-8')
}

/** 下载 SVG 字符串（加工图纸 / 排版预览） */
export function exportSvgFile(svg: string, filename: string) {
  downloadBlob(svg, filename, 'image/svg+xml;charset=utf-8')
}
