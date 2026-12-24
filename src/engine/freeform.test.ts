import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet, createFreeform, FREEFORM_SIZE } from '../data/factory'
import { calculateCabinet } from './calc'
import { applyCutJobs, buildWorldCutJobs, countCutPieces, cutProjectAtWorld } from './cut'
import type { CutSpec } from './cut'
import { createFreeBoard, moveBox } from './edit'
import type { Cabinet, Project } from '../types'

const wardrobe = () => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)

function makeProject(cabinets: Cabinet[]): Project {
  return {
    id: 'p1', name: '测试工程', createdAt: 0, updatedAt: 0,
    cabinets, materials: [{ id: 'oak', name: '橡木', type: 'solid', color: '#c9a276', roughness: 0.7, metalness: 0, opacity: 1 }],
    settings: { gridVisible: true, snap: 5, dimensionsVisible: true } as Project['settings'],
    ai: { endpoint: '', model: '', apiKey: '', enabled: false },
  }
}

function withFreeBoard(kind: Parameters<typeof createFreeBoard>[0], point: [number, number, number], id: string) {
  const ff = createFreeform('oak')
  const board = createFreeBoard(kind, point, id, { thickness: 18, materialId: 'oak', snap: 5 })
  return { ...ff, panels: [board] }
}

describe('自由拼装区（不依赖柜体随意添加板件）', () => {
  it('createFreeform 带自由拼装标记与参考尺寸，calculateCabinet 原样保留板件/五金/标注', () => {
    const ff = createFreeform('oak')
    expect(ff.freeform).toBe(true)
    expect(ff.width).toBe(FREEFORM_SIZE)
    expect(ff.height).toBe(FREEFORM_SIZE)
    expect(ff.depth).toBe(FREEFORM_SIZE)
    expect(ff.panels).toEqual([])
    const board = createFreeBoard('board', [100, 0, 0], 'b1', { thickness: 18, materialId: 'oak' })
    const shelf = createFreeBoard('shelf', [100, 400, 0], 's1', { thickness: 18, materialId: 'oak' })
    const withBoards: Cabinet = {
      ...ff, panels: [board, shelf], width: 100, shelfCount: 5, drawerCount: 3,
      annotations: [{ id: 'a1', text: '背景墙', position: [0, 1000, 0], visible: true }],
    }
    const recalculated = calculateCabinet(withBoards)
    expect(recalculated.panels.map((p) => p.id)).toEqual(['b1', 's1'])
    expect(recalculated.panels[1].position).toEqual(shelf.position)
    expect(recalculated.annotations).toHaveLength(1)
    // 修改无关参数后仍保留自由板件，不会按规则重建
    expect(calculateCabinet({ ...withBoards, height: 1800 }).panels).toHaveLength(2)
  })

  it('createFreeBoard 三种默认板件：尺寸、落点、名称编号与吸附', () => {
    const shelf = createFreeBoard('shelf', [103, 500, 97], 's1', { thickness: 18, materialId: 'oak', snap: 5 })
    expect(shelf.size).toEqual([600, 18, 400])
    expect(shelf.position).toEqual([105, 500 + 9, 95])
    expect(shelf.name).toBe('自由层板 1')
    expect(shelf.kind).toBe('fixedShelf')
    expect(shelf.customized).toBe(true)
    expect(shelf.materialId).toBe('oak')

    const divider = createFreeBoard('divider', [200, 0, 300], 'd1', { thickness: 18, materialId: 'oak', snap: 5, existingNames: [shelf.name] })
    expect(divider.size).toEqual([18, 800, 400])
    expect(divider.position).toEqual([200, 400, 300])
    expect(divider.kind).toBe('divider')
    expect(divider.name).toBe('自由竖板 1')

    const board = createFreeBoard('board', [-20, 100, 50], 'b1', { thickness: 18, materialId: 'oak', snap: 5, existingNames: ['背景板 1'] })
    expect(board.size).toEqual([1200, 1500, 18])
    expect(board.position).toEqual([-20, 850, 50])
    expect(board.kind).toBe('back')
    expect(board.name).toBe('背景板 2')
    expect(createFreeBoard('board', [0, 0, 0], 'b2', { thickness: 18, materialId: 'oak', snap: 5, existingNames: ['背景板 1'] }).name).toBe('背景板 2')
  })

  it('moveBox 可沿任意轴移动并按网格吸附', () => {
    expect(moveBox([100, 200, 300], 0, 47, 5)).toEqual([145, 200, 300])
    expect(moveBox([100, 200, 300], 1, -63, 5)).toEqual([100, 135, 300])
    expect(moveBox([100, 200, 300], 2, 88, 10)).toEqual([100, 200, 390])
    expect(moveBox([100, 200, 300], 1, 50, 0)).toEqual([100, 250, 300])
  })
})

describe('自由板件与成品柜一起划线切割（世界坐标）', () => {
  it('buildWorldCutJobs 把世界切割线换算为每台可见且未旋转柜体的局部切割任务', () => {
    const cab = wardrobe()
    const shifted: Cabinet = { ...cab, position: [1000, 200, 500] }
    const ff = withFreeBoard('board', [0, 0, 0], 'bg')
    const rotated: Cabinet = { ...createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!), id: 'rot', rotationY: Math.PI / 2 }
    const hidden: Cabinet = { ...createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!), id: 'hid', visible: false }
    const jobs = buildWorldCutJobs([ff, shifted, rotated, hidden], { plane: 'front', orientation: 'horizontal', coord: 1000, span: [-500, 2500], snap: 5 })
    expect(jobs.map((j) => j.cabinetId)).toEqual([ff.id, shifted.id])
    expect(jobs[0].spec).toMatchObject({ plane: 'front', orientation: 'horizontal', coord: 1000 })
    expect(jobs[1].spec).toMatchObject({ plane: 'front', orientation: 'horizontal', coord: 800 })
    expect(jobs[1].spec.span).toEqual([-1500, 1500])
  })

  it('一条世界水平线同时切开自由区背景板与成品柜板件，并可预览计数', () => {
    const ff = withFreeBoard('board', [0, 0, 0], 'bg')
    const cab = wardrobe()
    const project = makeProject([cab, ff])
    const spec: CutSpec = { plane: 'front', orientation: 'horizontal', coord: Math.round(cab.height / 2), span: [-1000, 1500], snap: 5 }
    const jobs = buildWorldCutJobs(project.cabinets, spec)
    const preview = countCutPieces(project.cabinets, jobs)
    expect(preview).toBeGreaterThanOrEqual(4)

    const res = cutProjectAtWorld(project, spec, { makeId: (() => { let n = 0; return () => `cut-${++n}` })() })
    expect(res.pieces).toBe(preview)
    const ffAfter = res.cabinets.find((c) => c.freeform)!
    const pieces = ffAfter.panels.filter((p) => p.name.startsWith('背景板 1·切'))
    expect(pieces).toHaveLength(2)
    expect(pieces.every((p) => p.customized)).toBe(true)
    expect(pieces[0].size[1] + pieces[1].size[1]).toBeCloseTo(1500, 5)
    // 原自由板件被替换为两块切割件，未受影响的板件保持不动
    expect(ffAfter.panels.some((p) => p.id === 'bg')).toBe(false)
    expect(ffAfter.freeform).toBe(true)
  })

  it('选中单块自由板件时只切它，不影响其他板件；不完整穿过的线不切', () => {
    const ff = createFreeform('oak')
    const s1 = createFreeBoard('shelf', [0, 500, 0], 's1', { thickness: 18, materialId: 'oak' })
    const s2 = createFreeBoard('shelf', [0, 800, 0], 's2', { thickness: 18, materialId: 'oak' })
    const cabs = [{ ...ff, panels: [s1, s2] }]
    const project = makeProject(cabs)
    const spec: CutSpec = { plane: 'front', orientation: 'vertical', coord: 100, span: [0, 1200], snap: 5 }
    const jobs = buildWorldCutJobs(cabs, spec)
    expect(countCutPieces(cabs, jobs, 's1')).toBe(1)
    expect(countCutPieces(cabs, jobs, 's2')).toBe(1)
    expect(countCutPieces(cabs, jobs)).toBe(2)

    const res = cutProjectAtWorld(project, spec, { onlyPanelId: 's1', makeId: (() => { let n = 0; return () => `c-${++n}` })() })
    expect(res.pieces).toBe(1)
    const after = res.cabinets[0].panels
    expect(after.some((p) => p.id === 's1')).toBe(false)
    expect(after.find((p) => p.id === 's2')).toBeDefined()
    expect(after.filter((p) => p.name.startsWith('自由层板 1·切'))).toHaveLength(2)

    // 切线没有穿过板件（coord 在板件 600 宽之外）→ 不切
    const missSpec: CutSpec = { plane: 'front', orientation: 'vertical', coord: 500, span: [0, 1200], snap: 5 }
    const miss = buildWorldCutJobs(cabs, missSpec)
    expect(countCutPieces(cabs, miss)).toBe(0)
  })

  it('applyCutJobs 一次操作同时切多个柜体，pieces 与 changed 正确', () => {
    const ff = withFreeBoard('board', [0, 0, 0], 'bg')
    const cab = wardrobe()
    const cabs = [cab, ff]
    const jobs = buildWorldCutJobs(cabs, { plane: 'front', orientation: 'horizontal', coord: Math.round(cab.height / 2), span: [-1000, 1500], snap: 5 })
    const res = applyCutJobs(cabs, jobs, { makeId: (() => { let n = 0; return () => `j-${++n}` })() })
    expect(res.changed).toEqual([cab.id, ff.id])
    expect(res.cabinets.find((c) => c.id === ff.id)!.panels.every((p) => p.name.includes('·切'))).toBe(true)
  })
})
