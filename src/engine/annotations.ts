import type { Annotation, AnnotationTarget, Cabinet, Vec3 } from '../types'

/** 查找标注关联部件（柜体 / 板件 / 门板 / 抽屉 / 五金）的名称、中心位置和外形尺寸(mm) */
export function findAnnotationTarget(cabinet: Cabinet, target?: AnnotationTarget): { name: string; center: Vec3; size: Vec3 } | null {
  if (!target) return null
  if (target.kind === 'cabinet') {
    return { name: cabinet.name, center: [cabinet.width / 2, cabinet.height / 2, cabinet.depth / 2], size: [cabinet.width, cabinet.height, cabinet.depth] }
  }
  const id = target.id
  if (!id) return null
  if (target.kind === 'panel') {
    const p = cabinet.panels.find((x) => x.id === id)
    return p ? { name: p.name, center: [...p.position], size: [...p.size] } : null
  }
  if (target.kind === 'door') {
    const d = cabinet.doors.find((x) => x.id === id)
    return d ? { name: d.name, center: [...d.position], size: [...d.size] } : null
  }
  if (target.kind === 'drawer') {
    const d = cabinet.drawers.find((x) => x.id === id)
    return d ? { name: d.name, center: [...d.position], size: [...d.size] } : null
  }
  const h = cabinet.hardware.find((x) => x.id === id)
  return h ? { name: h.name, center: [...h.position], size: [...h.size] } : null
}

/** 关联部件中心的柜体局部坐标（mm）；无关联或部件已不存在时返回 null */
export function findTargetCenter(cabinet: Cabinet, target?: AnnotationTarget): Vec3 | null {
  return findAnnotationTarget(cabinet, target)?.center ?? null
}

/**
 * 把标注解析为柜体局部坐标(mm)：
 * - 有关联部件：部件中心 + 偏移；部件被删除时退化为「柜体中心 + 偏移」；
 * - 无关联：position 本身就是局部坐标。
 */
export function resolveAnnotation(cabinet: Cabinet, annotation: Annotation): { position: Vec3; anchor: Vec3 | null } {
  const anchor = findTargetCenter(cabinet, annotation.target)
  const [ox, oy, oz] = annotation.position
  if (anchor) return { position: [anchor[0] + ox, anchor[1] + oy, anchor[2] + oz], anchor }
  if (annotation.target) {
    const c: Vec3 = [cabinet.width / 2, cabinet.height / 2, cabinet.depth / 2]
    return { position: [c[0] + ox, c[1] + oy, c[2] + oz], anchor: null }
  }
  return { position: [ox, oy, oz], anchor: null }
}

/** 新建标注时的默认位置：关联部件时放在部件上方（多个说明自动错开），独立标注放在柜体正面上方 */
export function defaultAnnotationPlacement(cabinet: Cabinet, existing: Annotation[], target?: AnnotationTarget): Vec3 {
  if (target) {
    const info = findAnnotationTarget(cabinet, target)
    const same = existing.filter((a) => a.target?.kind === target.kind && (a.target?.id ?? '') === (target.id ?? '')).length
    const baseHalf = target.kind === 'cabinet'
      ? cabinet.height / 2
      : Math.min(600, Math.max(40, (info?.size[1] ?? 200) / 2))
    const step = Math.max(150, 130 * Math.pow(0.92, same))
    return [0, baseHalf + 230 + same * step, (info?.size[2] ?? cabinet.depth) * 0.1]
  }
  const n = existing.filter((a) => !a.target).length
  const col = n % 4
  const row = Math.floor(n / 4)
  return [
    cabinet.width / 2 + (col - 1.5) * Math.min(240, cabinet.width * 0.28),
    Math.max(160, cabinet.height - 200 - row * 170),
    cabinet.depth + 90,
  ]
}

/** 说明关联对象的中文描述，如「板件 · 左侧板」 */
export function describeAnnotationTarget(cabinet: Cabinet, target?: AnnotationTarget): string {
  if (!target) return '独立标注（未关联部件）'
  if (target.kind === 'cabinet') return '整个柜体'
  const info = findAnnotationTarget(cabinet, target)
  const kindName = target.kind === 'panel' ? '板件' : target.kind === 'door' ? '门板' : target.kind === 'drawer' ? '抽屉' : '五金'
  return info ? `${kindName} · ${info.name}` : `${kindName}（原部件已不存在）`
}

/** 兼容旧工程：补齐 annotations 字段并清掉非法数据 */
export function normalizeAnnotations(cabinet: Cabinet): Annotation[] {
  const raw = (cabinet as Cabinet & { annotations?: unknown }).annotations
  if (!Array.isArray(raw)) return []
  return raw
    .filter((a): a is Annotation => !!a && typeof a === 'object' && typeof (a as Annotation).id === 'string' && Array.isArray((a as Annotation).position))
    .map((a) => ({
      id: a.id,
      text: typeof a.text === 'string' ? a.text : '',
      target: a.target && typeof a.target === 'object' ? a.target : undefined,
      position: [Number(a.position[0]) || 0, Number(a.position[1]) || 0, Number(a.position[2]) || 0] as Vec3,
      visible: a.visible !== false,
    }))
}

export function annotationText(annotation: Annotation): string {
  return annotation.text.trim() ? annotation.text.trim() : '（未填写说明）'
}

/** 估算单个字符占用的全角宽度：中日韩字符按 1，其余按 0.56 */
export function charWidthEm(ch: string): number {
  return /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 1 : 0.56
}

/** 标注文字自动换行（按全角字数，最多 maxLines 行，超出以 … 截断） */
export function wrapAnnotationText(text: string, maxEm = 12, maxLines = 6): string[] {
  const lines: string[] = []
  const paragraphs = (text || '').replace(/\r\n?/g, '\n').split('\n')
  for (const para of paragraphs) {
    let line = ''
    let width = 0
    for (const ch of Array.from(para)) {
      const w = charWidthEm(ch)
      if (width + w > maxEm && line) {
        lines.push(line)
        line = ''
        width = 0
      }
      line += ch
      width += w
    }
    lines.push(line)
  }
  if (lines.length <= maxLines) return lines
  const cut = lines.slice(0, maxLines)
  cut[maxLines - 1] = cut[maxLines - 1].replace(/.$/, '…')
  return cut
}
