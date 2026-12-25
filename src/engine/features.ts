import type {
  Cabinet, Door, DoorCover, Hardware, MachiningFeature, MachiningType, Panel, ProductionSettings, Vec3,
} from '../types'
import { cabinetPointToFace, doorFaceDims, panelFaceDims, type FaceDims } from './parts'

export const HINGE_END_OFFSET = 80
export const HINGE_PLATE_HOLE_DIA = 5
export const HINGE_PLATE_HOLE_DEPTH = 10

/** 铰链数量参考：按门板高度（mm）计算，2 个起步，每 450~500mm 增加 1 个 */
export function hingeCountFor(doorHeight: number, cover: DoorCover = 'full', doorType?: Door['type']): number {
  if (doorType === 'sliding') return 0
  if (doorType === 'folding') return Math.max(2, Math.ceil(doorHeight / 600))
  const h = Math.max(0, doorHeight)
  let n = 2
  if (h > 900) n = 3
  if (h > 1400) n = 4
  if (h > 1900) n = 5
  if (h > 2300) n = 6
  if (h > 2700) n = 7
  // 内嵌/平齐门板承重略差时也保持同样参考值；全盖门板更高时可适当增加
  if (cover === 'full' && h > 2100) n = Math.max(n, 6)
  return n
}

/** 铰链在门板高度方向的位置（距门板底边，mm），首尾距边 80mm，其余均分 */
export function hingePositions(doorHeight: number, count: number, endOffset = HINGE_END_OFFSET): number[] {
  if (count <= 0) return []
  const h = Math.max(0, doorHeight)
  const end = Math.min(endOffset, h * 0.25)
  if (count === 1) return [h / 2]
  const span = h - 2 * end
  return Array.from({ length: count }, (_, i) => end + (span * i) / (count - 1))
}

const r2 = (v: number) => Math.round(v * 100) / 100

/**
 * 生成某个柜体全部板件/门板的规则加工特征（孔位/槽/缺口）。
 * 返回 Map: 部件 id（板件 id 或门板 id）→ 特征数组。坐标为板件正面左下角原点（mm）。
 */
export function generateCabinetFeatures(cabinet: Cabinet, production: ProductionSettings): Map<string, MachiningFeature[]> {
  const out = new Map<string, MachiningFeature[]>()
  const seq = new Map<string, number>()
  const push = (partId: string, f: Omit<MachiningFeature, 'id' | 'panelId'>) => {
    const key = `${partId}|${f.type}`
    const n = seq.get(key) ?? 0
    seq.set(key, n + 1)
    const list = out.get(partId) ?? []
    list.push({ ...f, id: `${partId}:${f.type}:${n}`, panelId: partId, x: r2(f.x), y: r2(f.y) })
    out.set(partId, list)
  }
  const visiblePanels = cabinet.panels.filter((p) => p.visible)
  const sidePanels = visiblePanels.filter((p) => p.kind === 'leftSide' || p.kind === 'rightSide')
  const leftSide = sidePanels.find((p) => p.kind === 'leftSide')
  const rightSide = sidePanels.find((p) => p.kind === 'rightSide')
  const horizPanels = visiblePanels.filter((p) => ['top', 'bottom', 'fixedShelf', 'adjustableShelf'].includes(p.kind))
  const allPanels = visiblePanels

  /** 在侧板（axis x）上按柜体局部 Y/Z 坐标加孔 */
  const addOnSide = (side: Panel | undefined, type: MachiningType, name: string, yCab: number, zCab: number, extra: Partial<MachiningFeature>) => {
    if (!side) return
    const dims = panelFaceDims(side)
    const p = cabinetPointToFace(side, dims, [0, yCab, zCab])
    if (!p) return
    if (p.u < 4 || p.u > dims.length - 4 || p.v < 4 || p.v > dims.width - 4) return
    push(side.id, { type, name, x: p.u, y: p.v, refId: extra.refId, diameter: extra.diameter, depth: extra.depth, length: extra.length, width: extra.width, angle: extra.angle, note: extra.note })
  }
  /** 在任意轴对齐板件上按柜体局部坐标加孔 */
  const addOnPanel = (panel: Panel | undefined, type: MachiningType, name: string, cabPoint: Vec3, extra: Partial<MachiningFeature>) => {
    if (!panel) return
    const dims = panelFaceDims(panel)
    const p = cabinetPointToFace(panel, dims, cabPoint)
    if (!p) return
    if (p.u < 3 || p.u > dims.length - 3 || p.v < 3 || p.v > dims.width - 3) return
    push(panel.id, { type, name, x: p.u, y: p.v, refId: extra.refId, diameter: extra.diameter, depth: extra.depth, length: extra.length, width: extra.width, angle: extra.angle, note: extra.note })
  }

  // ───────────── 1. 门板：铰链杯孔 + 侧板/顶底板底座孔 ─────────────
  for (const door of cabinet.doors) {
    if (!door.visible || door.type === 'open') continue
    const dd = doorFaceDims(door)
    const cover = door.cover ?? 'full'
    const sideHinge = door.type === 'leftHinge' || door.type === 'rightHinge' || door.type === 'double' || door.type === 'glass'
    const verticalHinge = door.type === 'liftUp' || door.type === 'flipDown'
    const count = door.hingeCount ?? hingeCountFor(door.size[1], cover, door.type)
    const hingeX = production.hinge.edgeDistance
    if (sideHinge) {
      const atLeft = door.hingeSide === 'left'
      const ys = hingePositions(door.size[1], count)
      const cupX = atLeft ? hingeX : dd.length - hingeX
      ys.forEach((y, i) => {
        push(door.id, {
          type: 'hingeCup', name: `铰链杯孔 ${i + 1}`, x: cupX, y,
          diameter: production.hinge.cupDiameter, depth: production.hinge.cupDepth, refId: door.id,
          note: `${atLeft ? '左' : '右'}侧铰链 · 距边 ${hingeX}mm`,
        })
        const side = atLeft ? leftSide : rightSide
        if (side) {
          const sd = panelFaceDims(side)
          const zFrontHole = side.position[2] + sd.length / 2 - production.hinge.plateOffset
          addOnSide(side, 'hingePlate', `铰链底座孔 ${i + 1}`, y, zFrontHole, { diameter: HINGE_PLATE_HOLE_DIA, depth: HINGE_PLATE_HOLE_DEPTH, refId: door.id })
          const dy = production.hinge.holeSpacing / 2
          addOnSide(side, 'hingePlate', `铰链底座孔 ${i + 1}`, y - dy, zFrontHole, { diameter: HINGE_PLATE_HOLE_DIA, depth: HINGE_PLATE_HOLE_DEPTH, refId: door.id })
          addOnSide(side, 'hingePlate', `铰链底座孔 ${i + 1}`, y + dy, zFrontHole, { diameter: HINGE_PLATE_HOLE_DIA, depth: HINGE_PLATE_HOLE_DEPTH, refId: door.id })
        }
      })
    } else if (verticalHinge) {
      const n = Math.max(2, Math.min(3, count))
      const xs = Array.from({ length: n }, (_, i) => (dd.length * (i + 1)) / (n + 1))
      const cupY = door.type === 'liftUp' ? dd.width - hingeX : hingeX
      xs.forEach((x, i) => {
        push(door.id, {
          type: 'hingeCup', name: `${door.type === 'liftUp' ? '上翻' : '下翻'}支撑杯孔 ${i + 1}`, x, y: cupY,
          diameter: production.hinge.cupDiameter, depth: production.hinge.cupDepth, refId: door.id,
        })
        const cabX = door.position[0] - dd.length / 2 + x
        const board = door.type === 'liftUp' ? allPanels.find((p) => p.kind === 'top') : allPanels.find((p) => p.kind === 'bottom')
        if (board) {
          const bd = panelFaceDims(board)
          // 支撑底座孔：位于顶/底板前部，距前沿 45mm
          const zCab = board.position[2] + bd.width / 2 - 45
          addOnPanel(board, 'hingePlate', `${door.type === 'liftUp' ? '上翻' : '下翻'}支撑底座孔 ${i + 1}`, [cabX, board.position[1], zCab], {
            diameter: HINGE_PLATE_HOLE_DIA, depth: HINGE_PLATE_HOLE_DEPTH, refId: door.id,
          })
        }
      })
    }
    void sidePanels
  }

  // ───────────── 2. 抽屉滑轨孔位（柜体侧板 + 抽盒侧板） ─────────────
  const slide = production.slide
  for (const drawer of cabinet.drawers) {
    if (!drawer.visible) continue
    const slideLen = drawer.slideLength ?? Math.max(200, Math.min(550, drawer.size[2] + 25))
    for (const side of [leftSide, rightSide]) {
      if (!side) continue
      const sd = panelFaceDims(side)
      const maxLen = Math.max(0, sd.length - slide.frontOffset - slide.rearOffset)
      const n = Math.max(1, Math.min(slide.holesPerSide, Math.floor(maxLen / Math.max(1, slide.spacing)) + 1))
      for (let i = 0; i < n; i++) {
        const u = sd.length - slide.frontOffset - i * slide.spacing
        const z = side.position[2] + u - sd.length / 2
        addOnSide(side, 'slideHole', `${drawer.name} 滑轨孔 ${i + 1}`, drawer.position[1], z, {
          diameter: slide.holeDiameter, depth: 12, refId: drawer.id, note: `滑轨长度 ${Math.round(slideLen)}mm`,
        })
      }
    }
    // 抽盒侧板：前后各一个固定孔（沿深度方向）
    for (const p of visiblePanels.filter((x) => x.groupId === drawer.id && x.kind === 'drawerSide')) {
      const pd = panelFaceDims(p)
      const vMid = pd.width / 2
      const u1 = Math.max(10, pd.length - slide.frontOffset)
      const u2 = Math.min(pd.length - 10, pd.length - slide.frontOffset - slide.spacing)
      push(p.id, { type: 'slideHole', name: '抽盒滑轨固定孔 1', x: u1, y: vMid, diameter: slide.holeDiameter, depth: 10, refId: drawer.id })
      if (u2 > 8 && Math.abs(u2 - u1) > 20) {
        push(p.id, { type: 'slideHole', name: '抽盒滑轨固定孔 2', x: u2, y: vMid, diameter: slide.holeDiameter, depth: 10, refId: drawer.id })
      }
    }
  }

  // ───────────── 3. 背板开槽（内嵌背板：侧板立槽 + 顶底板横槽） ─────────────
  const backPanel = allPanels.find((p) => p.kind === 'back')
  const insetBack = !!backPanel && backPanel.size[0] < cabinet.width - 1 && production.backGroove.enabled
  if (insetBack) {
    const bg = production.backGroove
    for (const side of [leftSide, rightSide]) {
      if (!side) continue
      const sd = panelFaceDims(side)
      push(side.id, {
        type: 'backGroove', name: '背板开槽（竖槽）', x: bg.fromBack, y: 0,
        length: sd.width, width: bg.width, depth: bg.depth, angle: 90, refId: backPanel!.id,
        note: `槽宽 ${bg.width} · 槽深 ${bg.depth}`,
      })
    }
    for (const p of visiblePanels.filter((x) => x.kind === 'top' || x.kind === 'bottom')) {
      const pd = panelFaceDims(p)
      push(p.id, {
        type: 'backGroove', name: '背板开槽（横槽）', x: 0, y: bg.fromBack,
        length: pd.length, width: bg.width, depth: bg.depth, angle: 0, refId: backPanel!.id,
        note: `槽宽 ${bg.width} · 槽深 ${bg.depth}`,
      })
    }
  }

  // ───────────── 4. 层板销孔（活动层板） ─────────────
  for (const shelf of visiblePanels.filter((p) => p.kind === 'adjustableShelf')) {
    const yCab = shelf.position[1] - shelf.thickness / 2
    for (const side of [leftSide, rightSide]) {
      if (!side) continue
      const sd = panelFaceDims(side)
      for (const [label, fromBack] of [['前', production.shelfPin.fromFront], ['后', production.shelfPin.fromBack]] as const) {
        const u = label === '前' ? sd.length - fromBack : fromBack
        const z = side.position[2] + u - sd.length / 2
        addOnSide(side, 'shelfPin', `${shelf.name} ${label}侧层板销孔`, yCab, z, {
          diameter: production.shelfPin.diameter, depth: production.shelfPin.depth, refId: shelf.id,
        })
      }
    }
  }

  // ───────────── 5. 板件连接件孔位（侧板 ↔ 顶/底/固定层板） ─────────────
  const conn = production.connection
  const connLabel: Record<typeof conn, string> = {
    cam: '三合一连接件', dowel: '木榫连接', screw: '螺丝连接', bracket: '角码连接',
  }
  const joints = visiblePanels.filter((p) => p.kind === 'top' || p.kind === 'bottom' || p.kind === 'fixedShelf')
  for (const board of joints) {
    const yC = board.position[1]
    for (const side of [leftSide, rightSide]) {
      if (!side) continue
      const sd = panelFaceDims(side)
      if (sd.length < 80) continue
      const uFront = sd.length - 37
      const uBack = 37
      const addHole = (u: number, extra: Partial<MachiningFeature>, type: MachiningType, name: string) => {
        const z = side.position[2] + (u - sd.length / 2)
        addOnSide(side, type, name, yC, z, { refId: board.id, ...extra })
      }
      if (conn === 'cam') {
        addHole(uFront, { diameter: 15, depth: 13.5 }, 'cam', `${board.name} 三合一偏心件孔（前）`)
        addHole(uBack, { diameter: 15, depth: 13.5 }, 'cam', `${board.name} 三合一偏心件孔（后）`)
        addHole(uFront - 24, { diameter: 8, depth: 30 }, 'dowel', `${board.name} 三合一木榫孔（前）`)
        addHole(uBack + 24, { diameter: 8, depth: 30 }, 'dowel', `${board.name} 三合一木榫孔（后）`)
      } else if (conn === 'dowel') {
        for (const u of [uFront, uBack, uFront - 24, uBack + 24]) addHole(u, { diameter: 8, depth: 30 }, 'dowel', `${board.name} 木榫孔`)
      } else if (conn === 'screw') {
        for (const u of [uFront, uBack, uFront - 24, uBack + 24]) addHole(u, { diameter: 5, depth: 12 }, 'screw', `${board.name} 连接螺丝孔`)
      } else {
        for (const u of [uFront, uBack]) {
          addHole(u, { diameter: 5, depth: 10 }, 'bracket', `${board.name} 角码孔（上）`)
          addHole(u, { diameter: 5, depth: 10 }, 'bracket', `${board.name} 角码孔（下）`)
        }
      }
    }
    void connLabel
  }

  // ───────────── 6. 五金安装孔 ─────────────
  for (const h of cabinet.hardware) {
    if (!h.visible) continue
    if (h.type === 'hangerRod' || h.type === 'ledStrip') {
      if (h.type === 'hangerRod') {
        for (const side of [leftSide, rightSide]) {
          if (!side) continue
          const sd = panelFaceDims(side)
          const z = Math.min(side.position[2] + sd.length / 2 - 30, Math.max(side.position[2] - sd.length / 2 + 30, h.position[2]))
          addOnSide(side, 'hardwareHole', `${h.name} 安装孔`, h.position[1], z, { diameter: 5, depth: 12, refId: h.id })
        }
      }
      continue
    }
    if (h.type === 'sink' || h.type === 'washbasin' || h.type === 'faucet') {
      // 水槽/台盆/龙头安装在台面或柜体板上，这里只做「柜体板件」上的安装示意孔：找五金正下方最近的水平板
    }
    const baseY = h.position[1] - h.size[1] / 2
    const support = allPanels
      .filter((p) => panelFaceDims(p).axis === 'y' && p.kind !== 'drawerBottom' && p.groupId === undefined)
      .filter((p) => p.position[1] <= baseY + 2)
      .sort((a, b) => b.position[1] - a.position[1])[0]
    if (!support) continue
    const sd = panelFaceDims(support)
    const insetX = Math.min(25, h.size[0] * 0.22)
    const insetZ = Math.min(25, h.size[2] * 0.22)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addOnPanel(support, 'hardwareHole', `${h.name} 固定孔`, [
          h.position[0] + sx * (h.size[0] / 2 - insetX),
          support.position[1],
          h.position[2] + sz * (h.size[2] / 2 - insetZ),
        ], { diameter: 5, depth: 10, refId: h.id, note: '按五金外框四角参考固定点' })
      }
    }
    void sd
  }

  // ───────────── 7. 拉手孔（抽屉面板 / 门板） ─────────────
  for (const p of visiblePanels.filter((x) => x.kind === 'drawerFront')) {
    const pd = panelFaceDims(p)
    if (pd.length < 120 || pd.width < 80) continue
    const spacing = Math.min(96, pd.length * 0.4)
    const y = pd.width - 45
    for (const dx of [-spacing / 2, spacing / 2]) {
      push(p.id, { type: 'handleHole', name: '拉手孔', x: pd.length / 2 + dx, y, diameter: 5, depth: 12, refId: p.id, note: '按 96mm 孔距参考' })
    }
  }
  for (const door of cabinet.doors) {
    if (!door.visible || door.type === 'open' || door.type === 'sliding' || door.type === 'folding') continue
    const dd = doorFaceDims(door)
    if (dd.length < 150) continue
    let x: number
    let y: number
    if (door.type === 'liftUp') { x = dd.length / 2; y = 45 }
    else if (door.type === 'flipDown') { x = dd.length / 2; y = dd.width - 45 }
    else { x = door.hingeSide === 'left' ? dd.length - 45 : 45; y = dd.width / 2 }
    const vertical = door.type !== 'liftUp' && door.type !== 'flipDown'
    const spacing = Math.min(96, (vertical ? dd.width : dd.length) * 0.35)
    if (spacing < 24) continue
    for (const d of [-spacing / 2, spacing / 2]) {
      if (vertical) push(door.id, { type: 'handleHole', name: '拉手孔', x, y: y + d, diameter: 5, depth: 12, refId: door.id, note: '按 96mm 孔距参考' })
      else push(door.id, { type: 'handleHole', name: '拉手孔', x: x + d, y, diameter: 5, depth: 12, refId: door.id, note: '按 96mm 孔距参考' })
    }
  }

  void horizPanels
  return out
}

/** 合并用户自定义特征、编辑与停用：返回最终生效的加工特征列表 */
export function applyFeatureOverrides(partId: string, ruleFeatures: MachiningFeature[], production: ProductionSettings): MachiningFeature[] {
  const disabled = new Set(production.disabledFeatures ?? [])
  const edits = production.featureEdits ?? {}
  const merged: MachiningFeature[] = []
  for (const f of ruleFeatures) {
    if (disabled.has(f.id)) continue
    const e = edits[f.id]
    merged.push(e ? { ...f, ...e, id: f.id, panelId: partId, type: f.type, name: e.name ?? f.name } : f)
  }
  const custom = production.customFeatures?.[partId] ?? []
  for (const c of custom) merged.push({ ...c, panelId: partId, custom: true })
  return merged
}

/** 特征统计（按类型） */
export function featureTypeCounts(features: MachiningFeature[]): Array<{ type: MachiningType; count: number }> {
  const map = new Map<MachiningType, number>()
  for (const f of features) map.set(f.type, (map.get(f.type) ?? 0) + 1)
  return [...map.entries()].map(([type, count]) => ({ type, count }))
}
