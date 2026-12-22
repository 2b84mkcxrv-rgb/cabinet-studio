import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { calculateCabinet } from './calc'
import {
  annotationText, charWidthEm, defaultAnnotationPlacement, describeAnnotationTarget,
  findAnnotationTarget, normalizeAnnotations, resolveAnnotation, wrapAnnotationText,
} from './annotations'
import type { Annotation } from '../types'

const wardrobe = () => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)
const ann = (text: string, position: [number, number, number], extra: Partial<Annotation> = {}): Annotation => ({
  id: 'a1', text, position, visible: true, ...extra,
})

describe('文字说明 / 标注引擎', () => {
  it('独立标注直接返回柜体局部坐标', () => {
    const c = wardrobe()
    const r = resolveAnnotation(c, ann('挂衣区', [300, 1500, 900]))
    expect(r.position).toEqual([300, 1500, 900])
    expect(r.anchor).toBeNull()
  })

  it('关联板件的标注按「部件中心 + 偏移」解析，并随板件位置变化', () => {
    const c = wardrobe()
    const panel = c.panels.find((p) => p.kind === 'leftSide')!
    const a = ann('左侧板：承重', [0, 200, 0], { target: { kind: 'panel', id: panel.id } })
    const r1 = resolveAnnotation(c, a)
    expect(r1.anchor).toEqual(panel.position)
    expect(r1.position).toEqual([panel.position[0], panel.position[1] + 200, panel.position[2]])

    // 锁定位置的板件在重算后会保留用户拖动过的坐标，标注随之移动
    const moved = calculateCabinet({
      ...c,
      panels: c.panels.map((p) => (p.id === panel.id ? { ...p, locked: true, position: [p.position[0] + 50, p.position[1], p.position[2]] } : p)),
    })
    const r2 = resolveAnnotation(moved, a)
    expect(r2.anchor).toEqual(moved.panels.find((p) => p.id === panel.id)!.position)
    expect(r2.position[0]).toBe(r1.position[0] + 50)
  })

  it('关联门板 / 抽屉 / 五金 / 整个柜体都能找到锚点', () => {
    const c = wardrobe()
    const door = c.doors[0]
    const drawer = c.drawers[0]
    const hardware = c.hardware[0]
    expect(resolveAnnotation(c, ann('门', [0, 0, 0], { target: { kind: 'door', id: door.id } })).anchor).toEqual(door.position)
    expect(resolveAnnotation(c, ann('抽屉', [0, 0, 0], { target: { kind: 'drawer', id: drawer.id } })).anchor).toEqual(drawer.position)
    expect(resolveAnnotation(c, ann('五金', [0, 0, 0], { target: { kind: 'hardware', id: hardware.id } })).anchor).toEqual(hardware.position)
    const cab = resolveAnnotation(c, ann('整体', [0, 100, 0], { target: { kind: 'cabinet' } }))
    expect(cab.anchor).toEqual([c.width / 2, c.height / 2, c.depth / 2])
    expect(cab.position[1]).toBe(c.height / 2 + 100)
  })

  it('关联部件被删除后退化为「柜体中心 + 偏移」，不丢标注', () => {
    const c = wardrobe()
    const r = resolveAnnotation(c, ann('已删除板件', [10, 20, 30], { target: { kind: 'panel', id: 'missing' } }))
    expect(r.anchor).toBeNull()
    expect(r.position).toEqual([c.width / 2 + 10, c.height / 2 + 20, c.depth / 2 + 30])
    expect(describeAnnotationTarget(c, { kind: 'panel', id: 'missing' })).toContain('原部件已不存在')
  })

  it('默认位置：关联部件时放在部件上方，同一部件多条自动错开', () => {
    const c = wardrobe()
    const panel = c.panels.find((p) => p.kind === 'adjustableShelf')!
    const target = { kind: 'panel' as const, id: panel.id }
    const p0 = defaultAnnotationPlacement(c, [], target)
    expect(p0[1]).toBeGreaterThan(panel.size[1] / 2)
    const p1 = defaultAnnotationPlacement(c, [ann('一', p0, { target })], target)
    expect(p1[1]).toBeGreaterThan(p0[1])
    const cabTarget = { kind: 'cabinet' as const }
    const pc = defaultAnnotationPlacement(c, [], cabTarget)
    expect(pc[1]).toBeGreaterThan(c.height / 2) // 在柜体中心之上（最终显示在柜顶上方）
  })

  it('独立标注默认位置不重叠且落在柜体前方', () => {
    const c = wardrobe()
    const first = defaultAnnotationPlacement(c, [])
    const second = defaultAnnotationPlacement(c, [ann('一', first)])
    expect(first).not.toEqual(second)
    expect(first[2]).toBeGreaterThan(c.depth)
    expect(first[0]).toBeGreaterThan(0)
    expect(first[0]).toBeLessThan(c.width)
  })

  it('describeAnnotationTarget 输出中文关联描述', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    expect(describeAnnotationTarget(c, undefined)).toContain('独立标注')
    expect(describeAnnotationTarget(c, { kind: 'cabinet' })).toBe('整个柜体')
    expect(describeAnnotationTarget(c, { kind: 'panel', id: left.id })).toBe(`板件 · ${left.name}`)
    expect(describeAnnotationTarget(c, { kind: 'door', id: c.doors[0].id })).toContain('门板 ·')
    expect(describeAnnotationTarget(c, { kind: 'drawer', id: c.drawers[0].id })).toContain('抽屉 ·')
    expect(describeAnnotationTarget(c, { kind: 'hardware', id: c.hardware[0].id })).toContain('五金 ·')
  })

  it('文字换行：按全角宽度折行、保留手动换行、超长截断、空文本占位', () => {
    expect(charWidthEm('柜')).toBe(1)
    expect(charWidthEm('A')).toBeLessThan(1)
    const long = wrapAnnotationText('一二三四五六七八九十十一十二十三', 6)
    expect(long).toEqual(['一二三四五六', '七八九十十一', '十二十三'])
    expect(wrapAnnotationText('第一行\n第二行', 12)).toEqual(['第一行', '第二行'])
    const many = wrapAnnotationText(Array.from({ length: 8 }, (_, i) => `第${i}行`).join('\n'), 12, 6)
    expect(many.length).toBe(6)
    expect(many[5].endsWith('…')).toBe(true)
    expect(wrapAnnotationText('', 12)).toEqual([''])
    expect(annotationText(ann('  ', [0, 0, 0]))).toBe('（未填写说明）')
    expect(annotationText(ann(' 挂衣区 ', [0, 0, 0]))).toBe('挂衣区')
  })

  it('normalizeAnnotations 兼容旧工程与脏数据', () => {
    const old = { ...wardrobe() } as Partial<ReturnType<typeof wardrobe>>
    delete old.annotations
    expect(normalizeAnnotations(old as ReturnType<typeof wardrobe>)).toEqual([])

    const raw: unknown[] = [
      { id: 'ok', text: '挂衣区', position: [1, 2, 3], visible: false, target: { kind: 'cabinet' } },
      { id: 'bad' },
      null,
      { id: 'num', text: 123, position: ['5', null, 7] },
    ]
    const dirty = { ...wardrobe(), annotations: raw } as unknown as ReturnType<typeof wardrobe>
    const list = normalizeAnnotations(dirty)
    expect(list.length).toBe(2)
    expect(list[0]).toEqual({ id: 'ok', text: '挂衣区', position: [1, 2, 3], visible: false, target: { kind: 'cabinet' } })
    expect(list[1]).toMatchObject({ id: 'num', text: '', position: [5, 0, 7], visible: true })
  })

  it('新建柜体自带空标注，重算尺寸不会丢失已有标注', () => {
    const c = wardrobe()
    expect(Array.isArray(c.annotations)).toBe(true)
    expect(c.annotations.length).toBe(0)
    const withNote: typeof c = { ...c, annotations: [ann('整体说明', [100, 200, 300])] }
    const resized = calculateCabinet({ ...withNote, width: 2000, height: 2200 })
    expect(resized.annotations).toEqual(withNote.annotations)
    expect(resized.annotations[0].text).toBe('整体说明')
  })

  it('findAnnotationTarget 返回名称、中心与尺寸', () => {
    const c = wardrobe()
    const left = c.panels.find((p) => p.kind === 'leftSide')!
    const info = findAnnotationTarget(c, { kind: 'panel', id: left.id })!
    expect(info.name).toBe(left.name)
    expect(info.center).toEqual(left.position)
    expect(info.size).toEqual(left.size)
    expect(findAnnotationTarget(c, undefined)).toBeNull()
  })
})
