import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cabinet, Project, Vec3 } from '../types'
import { CATALOG } from '../data/catalog'
import { createCabinet, createFreeform, createProject, FREEFORM_SIZE } from '../data/factory'
import { applyCutJobs } from './cut'
import { blockAtPoint, cabinetBlocks } from './components'
import { createFreeBoard } from './edit'

// 单测环境（node）没有 indexedDB：把持久化层替换为空实现，避免模块加载时打开数据库
vi.mock('../db', () => ({
  saveProject: vi.fn(async () => {}),
  loadProject: vi.fn(async () => undefined),
  listProjects: vi.fn(async () => []),
  deleteProject: vi.fn(async () => {}),
  duplicateProject: vi.fn(async () => undefined),
  hasAnyProject: vi.fn(async () => false),
}))

import { useStore } from '../store/useStore'

const wardrobe = (): Cabinet => createCabinet(CATALOG.find((c) => c.category === 'wardrobe')!)

function freshProject(): { project: Project; cab: Cabinet } {
  const project = createProject('phase11')
  const cab = wardrobe()
  project.cabinets = [cab]
  useStore.setState({
    project, selectedCabinetId: cab.id, selection: null, penPlace: null,
    tool: 'select', selectScope: 'part', history: [], future: [],
  })
  return { project, cab }
}

describe('主界面切割：短划线也能把整块板一分为二（不受划线长度限制）', () => {
  it('正视图只划一小段横线，左右侧板 / 背板 / 层板都整块切开成两块独立板件', () => {
    const c = wardrobe()
    const leftBefore = c.panels.find((p) => p.kind === 'leftSide')!
    const rightBefore = c.panels.find((p) => p.kind === 'rightSide')!
    const backBefore = c.panels.find((p) => p.kind === 'back')!
    const y = c.height / 2
    // 只划 20mm 长的一小段（远小于柜宽 / 板宽）
    const job = {
      cabinetId: c.id,
      spec: { plane: 'front' as const, orientation: 'horizontal' as const, coord: y, span: [c.width * 0.45, c.width * 0.45 + 20] as [number, number], snap: 0 },
    }
    const res = applyCutJobs([c], [job])
    expect(res.pieces).toBeGreaterThanOrEqual(3)
    const after = res.cabinets[0]
    for (const [kind, prefix] of [['leftSide', '左侧板·切'], ['rightSide', '右侧板·切'], ['back', '背板·切']] as const) {
      const pieces = after.panels.filter((p) => p.kind === kind && p.name.startsWith(prefix))
      expect(pieces, `${prefix} 应被短划线切成两块`).toHaveLength(2)
      expect(new Set(pieces.map((p) => p.id)).size).toBe(2)
    }
    // 侧板两块上下拼回原高度
    const lp = after.panels.filter((p) => p.name.startsWith('左侧板·切'))
    expect(lp[0].size[1] + lp[1].size[1]).toBeCloseTo(leftBefore.size[1], 3)
    const bp = after.panels.filter((p) => p.name.startsWith('背板·切'))
    expect(bp[0].size[1] + bp[1].size[1]).toBeCloseTo(backBefore.size[1], 3)
    // 右侧板同样切开
    const rp = after.panels.filter((p) => p.name.startsWith('右侧板·切'))
    expect(rp[0].size[1] + rp[1].size[1]).toBeCloseTo(rightBefore.size[1], 3)
    // 切完每块都是独立板件（各自 id 不同、不再属于任何抽屉分组），可分别选中
    expect(after.panels.filter((p) => p.name.startsWith('左侧板·切')).every((p) => p.customized && !p.groupId)).toBe(true)
  })

  it('切割位置离板件边缘不足 minPiece 时该板不切，其余板照常切', () => {
    const c = wardrobe()
    const y = c.height - 10 // 离顶板/侧板顶端仅 10mm
    const res = applyCutJobs([c], [{ cabinetId: c.id, spec: { plane: 'front', orientation: 'horizontal', coord: y, span: [c.width / 2, c.width / 2 + 10], snap: 0 } }])
    expect(res.cabinets[0].panels.filter((p) => p.name.startsWith('左侧板·切'))).toHaveLength(0)
    expect(res.cabinets[0].panels.some((p) => p.kind === 'leftSide' && !p.name.includes('·切'))).toBe(true)
  })

  it('自由拼装区：拖动线段只切穿过的散放板件，不误切旁边不相交的另一块', () => {
    const ff = createFreeform('oak')
    const a = createFreeBoard('board', [500, 0, 0], 'fa', { thickness: 18, materialId: 'oak', snap: 0, name: '下板' })
    const b = createFreeBoard('board', [500, 2000, 0], 'fb', { thickness: 18, materialId: 'oak', snap: 0, name: '上板' })
    a.size = [800, 600, 18]; a.position = [800, 800, 0] // x 400..1200、y 500..1100
    b.size = [800, 600, 18]; b.position = [800, 1700, 0] // x 400..1200、y 1400..2000
    const cabinet = { ...ff, panels: [a, b] }
    // 竖向线段只划在下板高度范围内（y 600..1000）
    const res = applyCutJobs([cabinet], [{ cabinetId: ff.id, spec: { plane: 'front', orientation: 'vertical', coord: 800, span: [600, 1000], snap: 0 } }])
    const after = res.cabinets[0]
    expect(after.panels.filter((p) => p.name.startsWith('下板·切'))).toHaveLength(2)
    expect(after.panels.find((p) => p.id === 'fb')).toBeTruthy()
    expect(after.panels.some((p) => p.name.startsWith('上板·切'))).toBe(false)
    // 线段拉长到同时越过两块板 → 两块都被切开
    const res2 = applyCutJobs([cabinet], [{ cabinetId: ff.id, spec: { plane: 'front', orientation: 'vertical', coord: 800, span: [600, 1900], snap: 0 } }])
    expect(res2.cabinets[0].panels.filter((p) => p.name.startsWith('下板·切'))).toHaveLength(2)
    expect(res2.cabinets[0].panels.filter((p) => p.name.startsWith('上板·切'))).toHaveLength(2)
  })
})

describe('笔触放置：自定义板件 / 基础五金（store）', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    useStore.setState({ project: null, penPlace: null, selection: null })
    vi.useRealTimers()
  })

  it('addPanel（普通柜）→ 进入笔触放置；placePenAt 按点击坐标移动同一块板件并保持笔触，Esc 结束', () => {
    const { cab } = freshProject()
    const s = useStore.getState()
    s.addPanel(cab.id)
    const st1 = useStore.getState()
    const pp = st1.penPlace
    expect(pp?.kind).toBe('board')
    const panel = st1.project!.cabinets[0].panels.find((p) => p.id === pp!.id)!
    expect(panel.name).toBe('自定义板件')
    expect(panel.size).toEqual([300, 18, 300])
    expect(st1.selection).toEqual({ kind: 'panel', id: pp!.id })

    // 点柜内左下：按点击处格子适配（宽度铺满该格、x 居中于该格，y 放在点击高度）
    const blk1 = blockAtPoint(cabinetBlocks(cab), 200, 300)!
    expect(blk1).toBeTruthy()
    expect(st1.placePenAt(cab.id, 200, 300)).toBe(true)
    let p2 = useStore.getState().project!.cabinets[0].panels.find((p) => p.id === pp!.id)!
    expect(p2.position[0]).toBeCloseTo((blk1.x0 + blk1.x1) / 2, 1)
    expect(p2.position[1]).toBe(300)
    expect(p2.size[0]).toBeCloseTo(blk1.w, 1)
    expect(p2.size[1]).toBe(18)
    expect(p2.customized).toBe(true)
    let st2 = useStore.getState()
    expect(st2.penPlace?.id).toBe(pp!.id)
    expect(st2.selection).toEqual({ kind: 'panel', id: pp!.id })
    expect(st2.toast).toContain('笔触放置')
    expect(st2.toast).toContain('按格子')

    // 再点另一个格子：继续移动同一块板件（不新建），宽高按新格子重新适配
    const blk2 = blockAtPoint(cabinetBlocks(cab), 600, 1200)!
    expect(blk2).toBeTruthy()
    const countBefore = st2.project!.cabinets[0].panels.length
    expect(useStore.getState().placePenAt(cab.id, 600, 1200)).toBe(true)
    p2 = useStore.getState().project!.cabinets[0].panels.find((p) => p.id === pp!.id)!
    expect(p2.position[0]).toBeCloseTo((blk2.x0 + blk2.x1) / 2, 1)
    expect(p2.position[1]).toBe(1200)
    expect(p2.size[0]).toBeCloseTo(blk2.w, 1)
    expect(useStore.getState().project!.cabinets[0].panels.length).toBe(countBefore)

    // 点到柜外很远（不在任何格子里）：不移动，提示点柜体内部格子
    const posBefore = [...p2.position]
    expect(useStore.getState().placePenAt(cab.id, -500, 99999)).toBe(false)
    p2 = useStore.getState().project!.cabinets[0].panels.find((p) => p.id === pp!.id)!
    expect(p2.position).toEqual(posBefore)
    expect(useStore.getState().toast ?? '').toContain('格')

    // Esc 结束笔触
    useStore.getState().cancelPenPlace()
    expect(useStore.getState().penPlace).toBeNull()
  })

  it('addFreeBoard 带笔触尺寸：按拖动尺寸 / 中心生成自定义板件，并进入笔触放置', () => {
    const { cab } = freshProject()
    useStore.setState({ tool: 'add' })
    const s = useStore.getState()
    const id = s.addFreeBoard('board', [300, 0, 0], { size: [800, 1200, 18], center: [900, 700, 50], pen: true, keepTool: true })
    const st = useStore.getState()
    const ff = st.project!.cabinets.find((c) => c.freeform)!
    const board = ff.panels.find((p) => p.id === id)!
    expect(board.size).toEqual([800, 1200, 18])
    expect(board.position).toEqual([900, 700, 50])
    expect(board.name.startsWith('背景板')).toBe(true)
    expect(st.tool).toBe('add') // keepTool 保持加板工具
    expect(st.penPlace).toEqual({ kind: 'board', cabinetId: ff.id, id })
    expect(st.selectedCabinetId).toBe(ff.id)
    // 自由拼装区里点按：板件移到点击处并夹在 0..FREEFORM_SIZE 内
    expect(useStore.getState().placePenAt(ff.id, 1500, 800)).toBe(true)
    const moved = useStore.getState().project!.cabinets.find((c) => c.freeform)!.panels.find((p) => p.id === id)!
    expect(moved.position[0]).toBe(1500)
    expect(moved.position[1]).toBe(800)
    expect(useStore.getState().placePenAt(ff.id, 99999, 99999)).toBe(true)
    const clamped = useStore.getState().project!.cabinets.find((c) => c.freeform)!.panels.find((p) => p.id === id)!
    expect(clamped.position[0]).toBe(FREEFORM_SIZE - 400)
    expect(clamped.position[1]).toBe(FREEFORM_SIZE - 600)
    void cab
  })

  it('addPanel（自由拼装区）→ 生成自由层板并进入笔触放置', () => {
    freshProject()
    useStore.getState().addFreeBoard('shelf', [600, 0, 0])
    const ff = useStore.getState().project!.cabinets.find((c) => c.freeform)!
    useStore.getState().addPanel(ff.id)
    const st = useStore.getState()
    const board = st.project!.cabinets.find((c) => c.id === ff.id)!.panels.find((p) => p.id === st.penPlace?.id)!
    expect(st.penPlace?.kind).toBe('board')
    expect(board.name.startsWith('自由层板')).toBe(true)
    expect(st.placePenAt(ff.id, 700, 500)).toBe(true)
    const moved = useStore.getState().project!.cabinets.find((c) => c.id === ff.id)!.panels.find((p) => p.id === board.id)!
    expect(moved.position[0]).toBe(700)
    expect(moved.position[1]).toBe(500)
  })

  it('addHardware（基础五金）→ 进入笔触放置；placePenAt 移动五金位置并保持选中', () => {
    const { cab } = freshProject()
    useStore.getState().addHardware(cab.id, 'ledStrip')
    const st = useStore.getState()
    const hw = st.project!.cabinets[0].hardware[st.project!.cabinets[0].hardware.length - 1]
    expect(st.penPlace).toEqual({ kind: 'hardware', cabinetId: cab.id, id: hw.id })
    expect(st.selection).toEqual({ kind: 'hardware', id: hw.id })
    const oldPos = [...hw.position]
    const blkHw = blockAtPoint(cabinetBlocks(cab), 300, 1500)!
    expect(blkHw).toBeTruthy()
    expect(st.placePenAt(cab.id, 300, 1500)).toBe(true)
    const now = useStore.getState()
    const hw2 = now.project!.cabinets[0].hardware.find((h) => h.id === hw.id)!
    // 灯带属于通长五金：长度铺满点击处格子宽度并居中于该格，高度放在点击处
    expect(hw2.position[0]).toBeCloseTo((blkHw.x0 + blkHw.x1) / 2, 1)
    expect(hw2.position[1]).toBe(1500)
    expect(hw2.size[0]).toBeCloseTo(blkHw.w, 1)
    expect(hw2.position[2]).toBe(oldPos[2])
    expect(now.penPlace?.id).toBe(hw.id)
    expect(now.selection).toEqual({ kind: 'hardware', id: hw.id })
    expect(now.toast).toContain('笔触放置')
  })

  it('参数化抽屉产品安装后进入笔触放置；placePenAt 换分块重算尺寸并保留产品型号与结构参数', () => {
    const { cab } = freshProject()
    const res = useStore.getState().addHardwareProduct(cab.id, 'hw-drawer-wood', { force: true }); if (!res.ok) console.log('FIT', JSON.stringify(res.fit));
    expect(res.ok).toBe(true)
    expect(res.kind).toBe('drawer')
    const id = res.id!
    let st = useStore.getState()
    expect(st.penPlace).toEqual({ kind: 'drawer', cabinetId: cab.id, id })
    expect(st.selection).toEqual({ kind: 'drawer', id })
    let drawer = st.project!.cabinets[0].drawers.find((d) => d.id === id)!
    expect(drawer.productId).toBe('hw-drawer-wood')
    const before = {
      sideThickness: drawer.sideThickness, bottomThickness: drawer.bottomThickness, backThickness: drawer.backThickness,
      gap: drawer.gap, softClose: drawer.softClose, frontThickness: drawer.frontThickness,
      panelCount: st.project!.cabinets[0].panels.length,
    }
    // 换到另一个分块：按落点分块适配尺寸 / 位置，同时保留产品型号与全部结构参数
    const blocks = cabinetBlocks(st.project!.cabinets[0]).slice().sort((a, b) => b.y1 - a.y1)
    const target = blocks.find((b) => b.h >= 120 && Math.abs(b.y0 - drawer.position[1]) > 20) ?? blocks[0]
    const tx = (target.x0 + target.x1) / 2
    const ty = (target.y0 + target.y1) / 2
    expect(useStore.getState().placePenAt(cab.id, tx, ty)).toBe(true)
    st = useStore.getState()
    const cab2 = st.project!.cabinets[0]
    drawer = cab2.drawers.find((d) => d.id === id)!
    expect(cab2.drawers.filter((d) => d.id === id)).toHaveLength(1)
    expect(drawer.productId).toBe('hw-drawer-wood')
    expect(drawer.sideThickness).toBe(before.sideThickness)
    expect(drawer.bottomThickness).toBe(before.bottomThickness)
    expect(drawer.backThickness).toBe(before.backThickness)
    expect(drawer.gap).toBe(before.gap)
    expect(drawer.softClose).toBe(before.softClose)
    expect(drawer.frontThickness).toBe(before.frontThickness)
    expect(drawer.slideLength!).toBeLessThanOrEqual(drawer.size[2])
    // 适配到目标分块：宽度接近分块宽（扣门缝），位置落在该分块内
    expect(Math.abs(drawer.size[0] - (target.w - (drawer.gap ?? 3) * 2))).toBeLessThanOrEqual(2)
    expect(drawer.position[0]).toBeGreaterThanOrEqual(target.x0 - 1)
    expect(drawer.position[0]).toBeLessThanOrEqual(target.x1 + 1)
    expect(drawer.position[1]).toBeGreaterThanOrEqual(target.y0 - 1)
    expect(drawer.position[1]).toBeLessThanOrEqual(target.y1 + 1)
    // 参数化抽屉由产品模型渲染，不额外生成普通抽屉板件
    expect(cab2.panels.filter((p) => p.groupId === id)).toHaveLength(0)
    expect(st.penPlace).toEqual({ kind: 'drawer', cabinetId: cab.id, id })
    expect(st.selection).toEqual({ kind: 'drawer', id })
    expect(st.toast).toContain('保留产品型号')
  })

  it('placePenAt 对已删除的笔触目标自动清除笔触状态', () => {
    const { cab } = freshProject()
    useStore.getState().addPanel(cab.id)
    const id = useStore.getState().penPlace!.id
    useStore.getState().removePanel(cab.id, id)
    expect(useStore.getState().placePenAt(cab.id, 200, 200)).toBe(false)
    expect(useStore.getState().penPlace).toBeNull()
  })
})

describe('格子识别（棋盘式局部切割）与组件按格子适配', () => {
  const asymmetric = (): Cabinet => {
    const c = wardrobe()
    c.panels = c.panels.map((p) => {
      if (p.kind === 'divider') return { ...p, position: [600, p.position[1], p.position[2]] as Vec3 }
      // 层板只留在左列（宽 573、中心 304.5）
      if (p.kind === 'fixedShelf' || p.kind === 'adjustableShelf') return { ...p, size: [573, p.size[1], p.size[2]] as Vec3, position: [304.5, p.position[1], p.position[2]] as Vec3 }
      return p
    })
    return c
  }

  it('非对称柜：竖隔板右侧没有层板 → 右列整列就是一个大柜隔；左列才按层板分成多格', () => {
    const c = asymmetric()
    const blocks = cabinetBlocks(c)
    const right = blocks.filter((b) => b.x0 >= 600)
    expect(right).toHaveLength(1)
    expect(right[0].w).toBeCloseTo(1173, 0)
    expect(right[0].h).toBeGreaterThan(2300) // 右列没有层板：整列一块，不被左列层板切碎
    const left = blocks.filter((b) => b.x1 <= 600)
    expect(left.length).toBeGreaterThanOrEqual(4) // 左列被三层板分成多格
    expect(left.every((b) => Math.abs(b.w - 573) < 1)).toBe(true)
    expect(left.every((b) => b.h < 1000)).toBe(true)
    // 中间没有层板的右列中部，点击命中的是整列大格
    const hit = blockAtPoint(blocks, 1200, 1300)!
    expect(hit.x0).toBeGreaterThanOrEqual(609 - 1)
    expect(hit.h).toBeGreaterThan(2300)
    // 左列同一高度命中的是带层板的小格
    const hitL = blockAtPoint(blocks, 304.5, 1300)!
    expect(hitL.w).toBeCloseTo(573, 0)
    expect(hitL.h).toBeLessThan(600)
  })

  it('笔触放置门板 / 参数化抽屉：点右列大格 → 按整列大格适配；点左列小格 → 按小格适配', () => {
    vi.useFakeTimers()
    const project = createProject('phase12-blocks')
    const cab = asymmetric()
    project.cabinets = [cab]
    useStore.setState({ project, selectedCabinetId: cab.id, selection: null, penPlace: null, tool: 'select', selectScope: 'part', history: [], future: [] })
    const blocks = cabinetBlocks(cab)
    const big = blockAtPoint(blocks, 1200, 1300)!
    const small = blockAtPoint(blocks, 304.5, 1300)!
    // 添加门：默认按最大空余块放好（右列大格）
    useStore.getState().addDoor(cab.id, { openDir: 'left' })
    let st = useStore.getState()
    const doorId = st.penPlace!.id!
    let door = st.project!.cabinets[0].doors.find((d) => d.id === doorId)!
    expect(st.penPlace?.kind).toBe('door')
    // 点左列小格：门按小格适配
    expect(st.placePenAt(cab.id, 304.5, 1300)).toBe(true)
    st = useStore.getState()
    door = st.project!.cabinets[0].doors.find((d) => d.id === doorId)!
    expect(Math.abs(door.size[0] - (small.w - (cab.doorGap ?? 3) * 2))).toBeLessThanOrEqual(2)
    expect(Math.abs(door.size[1] - (small.h - (cab.doorGap ?? 3) * 2))).toBeLessThanOrEqual(2)
    expect(door.position[0]).toBeCloseTo((small.x0 + small.x1) / 2, 0)
    expect(door.position[1]).toBeCloseTo((small.y0 + small.y1) / 2, 0)
    // 再点右列大格：同一扇门按整列大格适配（不新建、不取消笔触）
    expect(st.placePenAt(cab.id, 1200, 1300)).toBe(true)
    st = useStore.getState()
    door = st.project!.cabinets[0].doors.find((d) => d.id === doorId)!
    expect(st.project!.cabinets[0].doors.filter((d) => d.id === doorId)).toHaveLength(1)
    expect(Math.abs(door.size[0] - (big.w - (cab.doorGap ?? 3) * 2))).toBeLessThanOrEqual(2)
    expect(Math.abs(door.size[1] - (big.h - (cab.doorGap ?? 3) * 2))).toBeLessThanOrEqual(2)
    expect(door.position[1]).toBeCloseTo((big.y0 + big.y1) / 2, 0)
    expect(st.penPlace?.id).toBe(doorId)
    useStore.getState().cancelPenPlace()
    vi.useRealTimers()
  })

  it('参数化抽屉自由改尺寸：保留产品型号，滑轨长度不超过新抽盒深度', () => {
    vi.useFakeTimers()
    const { cab } = freshProject()
    const res = useStore.getState().addHardwareProduct(cab.id, 'hw-drawer-wood', { force: true })
    expect(res.ok).toBe(true)
    const id = res.id!
    const d0 = useStore.getState().project!.cabinets[0].drawers.find((d) => d.id === id)!
    expect(d0.slideLength!).toBeGreaterThan(0)
    useStore.getState().liveUpdatePartSize(cab.id, 'drawer', id, { size: [500, 200, 120] as Vec3, position: [300, 300, 100] as Vec3 })
    const d1 = useStore.getState().project!.cabinets[0].drawers.find((d) => d.id === id)!
    expect(d1.productId).toBe('hw-drawer-wood')
    expect(d1.size).toEqual([500, 200, 120])
    expect(d1.slideLength!).toBeLessThanOrEqual(120)
    expect(d1.sideThickness).toBe(d0.sideThickness)
    expect(d1.bottomThickness).toBe(d0.bottomThickness)
    expect(d1.backThickness).toBe(d0.backThickness)
    expect(d1.customized).toBe(true)
    vi.useRealTimers()
  })
})

describe('待放置（延迟创建）：选组件不自动出现，点空格/格子才按格大小创建', () => {
  it('点击添加抽屉：不立即生成；点内部隔板围成的格子才创建并按格大小适配；换格不复制；Esc 取消不留痕', () => {
    vi.useFakeTimers()
    const { cab } = freshProject()
    const blocks = cabinetBlocks(cab)
    // 取一个内部格子（衣柜竖隔板/层板围成的小格）
    const cell = blocks.find((b) => b.w < cab.width * 0.75 && b.h < cab.height)!
    expect(cell).toBeTruthy()
    const cx = (cell.x0 + cell.x1) / 2
    const cy = (cell.y0 + cell.y1) / 2
    const drawersBefore = useStore.getState().project!.cabinets[0].drawers.length
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'drawer' })).toBe(true)
    let st = useStore.getState()
    expect(st.project!.cabinets[0].drawers).toHaveLength(drawersBefore)
    expect(st.penPlace?.kind).toBe('drawer')
    expect(st.penPlace?.pending).toBe(true)
    expect(st.selection).toBeNull()
    expect(st.toast ?? '').toContain('待放置')
    expect(st.toast ?? '').toContain('尚未加入柜体')

    // 未点空格前 Esc 取消：不留下任何抽屉
    st.cancelPenPlace()
    expect(useStore.getState().penPlace).toBeNull()
    expect(useStore.getState().project!.cabinets[0].drawers).toHaveLength(drawersBefore)

    // 再次待放置并点格子：按该格大小自动创建抽屉
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'drawer' })).toBe(true)
    const pid = useStore.getState().penPlace!.id
    expect(useStore.getState().placePenAt(cab.id, cx, cy)).toBe(true)
    st = useStore.getState()
    const created = st.project!.cabinets[0].drawers.find((d) => d.id === pid)!
    expect(created).toBeTruthy()
    const gap = cab.doorGap ?? 3
    expect(created.size[0]).toBeCloseTo(Math.max(80, cell.w - gap * 2), 1)
    expect(created.size[1]).toBeCloseTo(Math.max(60, Math.min(cell.h - gap * 2, cell.h <= 620 ? cell.h - gap * 2 : 260)), 1)
    expect(created.position[0]).toBeCloseTo(cx, 1)
    expect(st.project!.cabinets[0].panels.filter((p) => p.groupId === pid)).toHaveLength(4)
    expect(st.penPlace?.pending).toBeFalsy()
    expect(st.penPlace?.id).toBe(pid)
    expect(st.selection).toEqual({ kind: 'drawer', id: pid })

    // 再点另一个格子：移动同一只抽屉，不复制，尺寸随新格重新适配
    const cell2 = blocks.find((b) => b !== cell && Math.round(b.x0) !== Math.round(cell.x0)) ?? blocks.find((b) => b !== cell)!
    const cx2 = (cell2.x0 + cell2.x1) / 2
    const cy2 = (cell2.y0 + cell2.y1) / 2
    expect(useStore.getState().placePenAt(cab.id, cx2, cy2)).toBe(true)
    st = useStore.getState()
    const moved = st.project!.cabinets[0].drawers.filter((d) => d.id === pid)
    expect(moved).toHaveLength(1)
    expect(moved[0].size[0]).toBeCloseTo(Math.max(80, cell2.w - gap * 2), 1)
    expect(moved[0].position[0]).toBeCloseTo(cx2, 1)
    vi.useRealTimers()
  })

  it('门板 / 洞洞板 / 自定义板件 / 灯带：点击添加均先待放置，点格才创建并按格适配', () => {
    vi.useFakeTimers()
    const { cab } = freshProject()
    const blocks = cabinetBlocks(cab)
    const cell = blocks.find((b) => b.w < cab.width * 0.75 && b.h < cab.height)!
    const cx = (cell.x0 + cell.x1) / 2
    const cy = (cell.y0 + cell.y1) / 2
    const gap = cab.doorGap ?? 3

    // 门板
    const doors0 = useStore.getState().project!.cabinets[0].doors.length
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'door', openDir: 'left' })).toBe(true)
    expect(useStore.getState().project!.cabinets[0].doors.length).toBe(doors0)
    expect(useStore.getState().penPlace?.pending).toBe(true)
    const doorId = useStore.getState().penPlace!.id
    expect(useStore.getState().placePenAt(cab.id, cx, cy)).toBe(true)
    const door = useStore.getState().project!.cabinets[0].doors.find((d) => d.id === doorId)!
    expect(door).toBeTruthy()
    expect(door.size[0]).toBeCloseTo(Math.max(60, cell.w - gap * 2), 1)
    expect(door.position[0]).toBeCloseTo(cx, 1)
    useStore.getState().cancelPenPlace()

    // 洞洞板
    const panels0 = useStore.getState().project!.cabinets[0].panels.length
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'pegboard' })).toBe(true)
    expect(useStore.getState().project!.cabinets[0].panels.length).toBe(panels0)
    const pegId = useStore.getState().penPlace!.id
    expect(useStore.getState().placePenAt(cab.id, cx, cy)).toBe(true)
    const peg = useStore.getState().project!.cabinets[0].panels.find((p) => p.id === pegId)!
    expect(peg && peg.holes && peg.holes.length > 0).toBe(true)
    expect(peg.size[0]).toBeCloseTo(Math.max(100, Math.round(cell.w - 24)), 0)
    useStore.getState().cancelPenPlace()

    // 自定义板件：按格宽铺满并居中
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'board' })).toBe(true)
    expect(useStore.getState().project!.cabinets[0].panels.length).toBe(panels0 + 1)
    const boardId = useStore.getState().penPlace!.id
    expect(useStore.getState().placePenAt(cab.id, cx, cy)).toBe(true)
    const board = useStore.getState().project!.cabinets[0].panels.find((p) => p.id === boardId)!
    expect(board).toBeTruthy()
    expect(board.size[0]).toBeCloseTo(cell.w, 0)
    expect(board.position[0]).toBeCloseTo(cx, 1)
    useStore.getState().cancelPenPlace()

    // 基础五金灯带：通长按格宽铺满、居中
    const hw0 = useStore.getState().project!.cabinets[0].hardware.length
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'hardware', hardwareType: 'ledStrip' })).toBe(true)
    expect(useStore.getState().project!.cabinets[0].hardware.length).toBe(hw0)
    const hwId = useStore.getState().penPlace!.id
    expect(useStore.getState().placePenAt(cab.id, cx, cy)).toBe(true)
    const hw = useStore.getState().project!.cabinets[0].hardware.find((h) => h.id === hwId)!
    expect(hw).toBeTruthy()
    expect(hw.name).toBe('灯带')
    expect(hw.size[0]).toBeCloseTo(cell.w, 0)
    expect(hw.position[0]).toBeCloseTo(cx, 1)
    useStore.getState().cancelPenPlace()

    // 未点格子直接 Esc：以上均不留残留
    const counts = {
      doors: useStore.getState().project!.cabinets[0].doors.length,
      panels: useStore.getState().project!.cabinets[0].panels.length,
      hardware: useStore.getState().project!.cabinets[0].hardware.length,
    }
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'door', openDir: 'right' })).toBe(true)
    useStore.getState().cancelPenPlace()
    expect(useStore.getState().project!.cabinets[0].doors.length).toBe(counts.doors)
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'board' })).toBe(true)
    useStore.getState().cancelPenPlace()
    expect(useStore.getState().project!.cabinets[0].panels.length).toBe(counts.panels)
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'hardware', hardwareType: 'towelBar' })).toBe(true)
    useStore.getState().cancelPenPlace()
    expect(useStore.getState().project!.cabinets[0].hardware.length).toBe(counts.hardware)
    vi.useRealTimers()
  })

  it('参数化抽屉产品待放置：点格创建后保留产品型号、结构参数与滑轨夹紧', () => {
    vi.useFakeTimers()
    const { cab } = freshProject()
    const blocks = cabinetBlocks(cab)
    const cell = blocks.find((b) => b.h <= 620) ?? blocks[0]
    const cx = (cell.x0 + cell.x1) / 2
    const cy = (cell.y0 + cell.y1) / 2
    const drawerCount0 = useStore.getState().project!.cabinets[0].drawers.length
    expect(useStore.getState().beginPlacePending(cab.id, { kind: 'drawer', productId: 'hw-drawer-wood' })).toBe(true)
    let st = useStore.getState()
    expect(st.project!.cabinets[0].drawers).toHaveLength(drawerCount0)
    expect(st.penPlace?.pending).toBe(true)
    expect(st.penPlace?.productId).toBe('hw-drawer-wood')
    const id = st.penPlace!.id
    expect(st.placePenAt(cab.id, cx, cy)).toBe(true)
    st = useStore.getState()
    const d = st.project!.cabinets[0].drawers.find((x) => x.id === id)!
    expect(d.productId).toBe('hw-drawer-wood')
    expect(d.sideThickness).toBe(15)
    expect(d.frontThickness).toBeGreaterThan(0)
    expect(d.slideLength!).toBeLessThanOrEqual(d.size[2])
    expect(d.size[0]).toBeCloseTo(Math.max(80, cell.w - (cab.doorGap ?? 3) * 2), 1)
    expect(st.project!.cabinets[0].panels.filter((p) => p.groupId === id)).toHaveLength(0)
    expect(st.penPlace?.pending).toBeFalsy()
    vi.useRealTimers()
  })
})
