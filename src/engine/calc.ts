import type {
  Cabinet, DoorType, DoorCover,
  CabinetRule,
  Door,
  Drawer,
  Hardware,
  Panel,
  PanelKind,
  Trace,
  Vec2,
  Vec3,
} from '../types'
import { edgeLength, ensureCCW, outwardNormal, outlineBounds, shapeOutline, clamp } from './geometry'
import { generateStructure } from './structures'
import { hingeCountFor } from './features'

export const RULES: CabinetRule[] = [
  {
    id: 'standard',
    name: '标准柜体',
    description: '左右侧板 + 顶底板 + 背板 + 均分层板，适用于大多数柜体',
    shelfLayout: 'even',
    doorLayout: 'full',
    backInset: 'inside',
    toeKick: true,
  },
  {
    id: 'wardrobe',
    name: '衣柜分区',
    description: '上方通仓 + 下方分层，双门布局，无踢脚',
    shelfLayout: 'topHeavy',
    doorLayout: 'double',
    backInset: 'inside',
    toeKick: false,
  },
  {
    id: 'kitchen',
    name: '厨房地柜',
    description: '无层板，背板齐平，带踢脚板，门板按宽度分扇',
    shelfLayout: 'none',
    doorLayout: 'split',
    backInset: 'flush',
    toeKick: true,
  },
  {
    id: 'open',
    name: '开放格',
    description: '均分层板，无门板，背板内嵌',
    shelfLayout: 'even',
    doorLayout: 'none',
    backInset: 'inside',
    toeKick: false,
  },
  {
    id: 'catTree',
    name: '猫爬架结构',
    description: '无木质柜体板件，由剑麻柱、跳台、猫窝、逗猫球组成，层数与尺寸由结构参数决定',
    shelfLayout: 'none',
    doorLayout: 'none',
    backInset: 'none',
    toeKick: false,
  },
  {
    id: 'catCastle',
    name: '猫城堡结构',
    description: '多塔结构：立柱与平台按塔数生成，跳桥、吊床、爬梯按参数连接各塔',
    shelfLayout: 'none',
    doorLayout: 'none',
    backInset: 'none',
    toeKick: false,
  },
  {
    id: 'metalFrame',
    name: '金属支架系统',
    description: '无木质柜体板件，由通天立柱/壁挂槽轨、托臂、网格层板与挂衣杆组成',
    shelfLayout: 'none',
    doorLayout: 'none',
    backInset: 'none',
    toeKick: false,
  },
  {
    id: 'custom',
    name: '自定义规则',
    description: '使用柜体参数中的层板/门板数量，完全由用户控制',
    shelfLayout: 'even',
    doorLayout: 'full',
    backInset: 'inside',
    toeKick: true,
  },
]

export function getRule(id: string): CabinetRule {
  return RULES.find((r) => r.id === id) ?? RULES[0]
}

function isAxisAlignedRect(poly: Vec2[]): boolean {
  if (poly.length !== 4) return false
  const xs = new Set(poly.map((p) => Math.round(p[0])))
  const zs = new Set(poly.map((p) => Math.round(p[1])))
  return xs.size === 2 && zs.size === 2
}

function numParam(params: Record<string, number | string>, key: string, fallback: number): number {
  const v = params[key]
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function trace(expression: string, inputs: Record<string, number>, result: number, ruleId: string): Trace {
  return { expression, inputs, result, ruleId }
}

function panel(
  id: string,
  kind: PanelKind,
  name: string,
  size: Vec3,
  position: Vec3,
  thickness: number,
  materialId: string,
  tr?: Trace,
  extra: Partial<Panel> = {},
): Panel {
  return {
    id,
    kind,
    name,
    size,
    position,
    rotation: [0, 0, 0],
    thickness,
    materialId,
    visible: true,
    locked: false,
    trace: tr,
    ...extra,
  }
}

function shelfYPositions(count: number, bottom: number, top: number, layout: CabinetRule['shelfLayout']): number[] {
  if (count <= 0 || top <= bottom) return []
  const span = top - bottom
  let ratios: number[]
  if (layout === 'topHeavy') {
    ratios = Array.from({ length: count }, (_, i) => 0.2 + (0.75 * (i + 1)) / (count + 1))
  } else if (layout === 'bottomHeavy') {
    ratios = Array.from({ length: count }, (_, i) => 0.05 + (0.7 * i) / Math.max(1, count - 1))
  } else {
    ratios = Array.from({ length: count }, (_, i) => (i + 1) / (count + 1))
  }
  return ratios.map((r) => bottom + span * r)
}

/** 根据柜体参数与规则，重新计算全部板件、门板、抽屉。保留用户的材质/开合/可见性设置。 */
export function calculateCabinet(cabinet: Cabinet): Cabinet {
  // 自由拼装区：不按任何规则重建，所有板件/五金/标注都是用户自由添加的，始终原样保留
  if (cabinet.freeform) {
    return {
      ...cabinet,
      outline: cabinet.outline?.length ? cabinet.outline : shapeOutline('oneLine', cabinet.width, cabinet.depth),
      panels: cabinet.panels,
      doors: cabinet.doors,
      drawers: cabinet.drawers,
      hardware: cabinet.hardware,
      annotations: cabinet.annotations ?? [],
      removedIds: cabinet.removedIds ?? [],
    }
  }
  const rule = getRule(cabinet.ruleId)
  const W = cabinet.width
  const H = cabinet.height
  const D = cabinet.depth
  const T = cabinet.boardThickness
  const BT = cabinet.backThickness
  const DT = cabinet.doorThickness
  const GAP = cabinet.doorGap
  const TOE = cabinet.toeKickHeight
  const rid = cabinet.ruleId
  const prefix = cabinet.id

  const oldPanels = new Map(cabinet.panels.map((p) => [p.id, p]))
  const oldDoors = new Map(cabinet.doors.map((p) => [p.id, p]))
  const oldDrawers = new Map(cabinet.drawers.map((p) => [p.id, p]))
  const oldHardware = new Map(cabinet.hardware.map((p) => [p.id, p]))

  const keepPanel = (p: Panel): Panel => {
    const old = oldPanels.get(p.id)
    if (!old) return p
    const keep = old.locked || old.customized
    return {
      ...p,
      materialId: old.materialId ?? p.materialId,
      visible: old.visible,
      locked: old.locked,
      customized: old.customized,
      rotation: keep ? old.rotation : p.rotation,
      size: keep ? old.size : p.size,
      position: keep ? old.position : p.position,
    }
  }
  const keepDoor = (d: Door): Door => {
    const old = oldDoors.get(d.id)
    if (!old) return d
    return {
      ...d,
      materialId: old.materialId ?? d.materialId,
      visible: old.visible,
      isOpen: old.isOpen,
      openAngle: old.openAngle,
      customized: old.customized,
      size: old.customized ? old.size : d.size,
      position: old.customized ? old.position : d.position,
      rotation: old.customized ? old.rotation : d.rotation,
    }
  }
  const keepDrawer = (d: Drawer): Drawer => {
    const old = oldDrawers.get(d.id)
    if (!old) return d
    return {
      ...d,
      materialId: old.materialId ?? d.materialId,
      visible: old.visible,
      extension: old.extension,
      customized: old.customized,
      size: old.customized ? old.size : d.size,
      position: old.customized ? old.position : d.position,
    }
  }
  const keepHardware = (h: Hardware): Hardware => {
    const old = oldHardware.get(h.id)
    if (!old) return h
    // 参数化结构生成的五金随柜体尺寸重算；用户手动添加的五金保留自由拖动的位置
    const generated = h.id.includes('-gen-')
    return {
      ...h,
      materialId: old.materialId ?? h.materialId,
      visible: old.visible,
      spin: old.spin,
      extended: old.extended,
      position: generated ? h.position : old.position,
      size: generated ? h.size : old.size,
      rotation: generated ? h.rotation : old.rotation,
    }
  }

  const panels: Panel[] = []
  const doors: Door[] = []
  const drawers: Drawer[] = []
  const structural = !!cabinet.structure && cabinet.structure.type !== 'none'
  const isRect = cabinet.shape === 'oneLine' || cabinet.shape === 'slopedTop' ||
    (cabinet.shape === 'custom' && isAxisAlignedRect(cabinet.outline))

  const outline: Vec2[] = ensureCCW(
    cabinet.shape === 'custom' && cabinet.outline.length >= 3
      ? cabinet.outline
      : shapeOutline(cabinet.shape, W, D, cabinet.shapeParams),
  )

  if (isRect) {
    const slope = cabinet.shape === 'slopedTop' ? numParam(cabinet.shapeParams, 'slope', Math.min(H * 0.25, 400)) : 0
    const sideProfile: Vec2[] | undefined =
      slope > 0
        ? [
            [-D / 2, -H / 2],
            [D / 2, -H / 2],
            [D / 2, H / 2 - slope],
            [-D / 2, H / 2],
          ]
        : undefined

    panels.push(
      panel(`${prefix}-panel-left`, 'leftSide', '左侧板', [T, H, D], [T / 2, H / 2, D / 2], T, cabinet.materialId,
        trace('leftSide.size = [T, H, D]', { T, H, D }, T, rid),
        sideProfile ? { shapePoints: sideProfile, rotation: [0, -Math.PI / 2, 0] } : {}),
    )
    panels.push(
      panel(`${prefix}-panel-right`, 'rightSide', '右侧板', [T, H, D], [W - T / 2, H / 2, D / 2], T, cabinet.materialId,
        trace('rightSide.x = W - T/2', { W, T }, W - T / 2, rid),
        sideProfile ? { shapePoints: sideProfile, rotation: [0, -Math.PI / 2, 0] } : {}),
    )

    if (slope <= 0) {
      panels.push(
        panel(`${prefix}-panel-top`, 'top', '顶板', [W - 2 * T, T, D], [W / 2, H - T / 2, D / 2], T, cabinet.materialId,
          trace('top.size[0] = W - 2T', { W, T }, W - 2 * T, rid)),
      )
    } else {
      panels.push(
        panel(`${prefix}-panel-top`, 'top', '顶封板', [W - 2 * T, T, D], [W / 2, H - slope - T / 2, D / 2], T, cabinet.materialId,
          trace('top.y = H - slope - T/2', { H, slope, T }, H - slope - T / 2, rid)),
      )
    }
    panels.push(
      panel(`${prefix}-panel-bottom`, 'bottom', '底板', [W - 2 * T, T, D], [W / 2, T / 2, D / 2], T, cabinet.materialId,
        trace('bottom.size[0] = W - 2T', { W, T }, W - 2 * T, rid)),
    )

    if (rule.backInset !== 'none') {
      const backW = rule.backInset === 'flush' ? W : W - 2 * T
      panels.push(
        panel(`${prefix}-panel-back`, 'back', '背板', [backW, H - 2 * T, BT], [W / 2, H / 2, BT / 2], BT, cabinet.materialId,
          trace(`back.size[0] = ${rule.backInset === 'flush' ? 'W' : 'W - 2T'}`, { W, T }, backW, rid)),
      )
    }

    if (rule.toeKick && TOE > 0) {
      panels.push(
        panel(`${prefix}-panel-toe`, 'toeKick', '踢脚板', [W - 2 * T, TOE, BT], [W / 2, TOE / 2, D - BT / 2 - 15], T, cabinet.materialId,
          trace('toeKick.size[1] = TOE', { TOE }, TOE, rid)),
      )
    }

    const interiorBottom = T + (rule.toeKick && TOE > 0 ? TOE : 0)
    const interiorTop = H - T - (slope > 0 ? slope : 0)
    if (rule.shelfLayout !== 'none') {
      shelfYPositions(cabinet.shelfCount, interiorBottom, interiorTop, rule.shelfLayout).forEach((y, i) => {
        panels.push(
          panel(`${prefix}-panel-shelf-${i}`, 'adjustableShelf', `活动层板 ${i + 1}`,
            [W - 2 * T, T, D - BT], [W / 2, y, (BT + D) / 2], T, cabinet.materialId,
            trace('shelf.y = bottom + ratio * (top - bottom)', { bottom: interiorBottom, top: interiorTop, ratio: y }, y, rid)),
        )
      })
    }

    for (let i = 0; i < cabinet.dividerCount; i++) {
      const x = ((i + 1) * W) / (cabinet.dividerCount + 1)
      panels.push(
        panel(`${prefix}-panel-divider-${i}`, 'divider', `竖隔板 ${i + 1}`,
          [T, interiorTop - interiorBottom, D - BT], [x, (interiorBottom + interiorTop) / 2, (BT + D) / 2], T, cabinet.materialId,
          trace('divider.x = W * (i+1)/(n+1)', { W, i, n: cabinet.dividerCount }, x, rid)),
      )
    }

    // 门板：按覆盖方式（全盖/半盖/内嵌/平齐）计算宽度、高度、厚度、门缝与铰链数量
    const doorType = String(cabinet.shapeParams.doorType ?? 'leftHinge') as DoorType
    const cover = String(cabinet.shapeParams.doorCover ?? 'full') as DoorCover
    if (rule.doorLayout !== 'none' && doorType !== 'open') {
      let count = 1
      if (rule.doorLayout === 'double') count = 2
      if (rule.doorLayout === 'split') count = Math.max(1, Math.round(W / 500))
      if (doorType === 'sliding') count = 2
      if (doorType === 'folding') count = 2
      const zoneH = H - TOE
      // 覆盖量：全盖=盖住侧板/顶底板全部厚度；半盖=各盖一半；内嵌/平齐=门板位于柜体内部
      const sideInset = cover === 'full' ? 0 : cover === 'half' ? T / 2 : T
      const vertInset = cover === 'full' ? 0 : cover === 'half' ? T / 2 : T
      const usableW = W - 2 * sideInset
      const eachW = (usableW - GAP * (count + 1)) / count
      const doorH = zoneH - 2 * vertInset - GAP * 2
      const z0 = cover === 'inset' || cover === 'flush' ? D - DT / 2 : D + DT / 2 + GAP
      for (let i = 0; i < count; i++) {
        const x = sideInset + GAP + eachW / 2 + i * (eachW + GAP)
        const isGlass = doorType === 'glass'
        const isDouble = doorType === 'double' || doorType === 'sliding'
        const hingeSide: 'left' | 'right' = isDouble ? (i === 0 ? 'left' : 'right') : doorType === 'rightHinge' ? 'right' : 'left'
        doors.push({
          id: `${prefix}-door-${i}`,
          type: doorType as Door['type'],
          name: `门板 ${i + 1}`,
          size: [Math.max(20, eachW), Math.max(20, doorH), DT],
          position: [x, TOE + vertInset + GAP + Math.max(20, doorH) / 2, z0],
          rotation: [0, 0, 0],
          thickness: DT,
          gap: GAP,
          materialId: isGlass ? 'glass' : cabinet.materialId,
          visible: true,
          isOpen: false,
          openAngle: doorType === 'liftUp' ? -75 : doorType === 'flipDown' ? 75 : -95,
          hingeSide,
          cover,
          hingeCount: hingeCountFor(Math.max(20, doorH), cover, doorType),
          trace: trace('door.width = (W - 2*coverInset - gap*(n+1))/n', { W, GAP, n: count, T, inset: sideInset }, eachW, rid),
        })
      }
    }
  } else {
    // 异形轮廓：沿每条边生成真实立板，顶底板使用多边形挤出
    const cw = false
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]
      const b = outline[(i + 1) % outline.length]
      const L = edgeLength(a, b)
      if (L < 1) continue
      const n = outwardNormal(a, b, cw)
      const angle = Math.atan2(-(b[1] - a[1]), b[0] - a[0])
      const midX = (a[0] + b[0]) / 2 - n[0] * (T / 2)
      const midZ = (a[1] + b[1]) / 2 - n[1] * (T / 2)
      const facingFront = n[1] > 0.35
      const facingBack = n[1] < -0.35
      const kind: PanelKind = facingFront ? 'edgePanel' : facingBack ? 'back' : Math.abs(n[0]) > 0.5 ? 'leftSide' : 'edgePanel'
      panels.push(
        panel(`${prefix}-edge-${i}`, kind, facingFront ? `前立板 ${i + 1}` : facingBack ? `背立板 ${i + 1}` : `侧立板 ${i + 1}`,
          [L, H, T], [midX, H / 2, midZ], T, cabinet.materialId,
          trace('edge.length = |B - A|', { ax: a[0], az: a[1], bx: b[0], bz: b[1] }, L, rid),
          { rotation: [0, angle, 0] }),
      )
      if (facingFront && cabinet.shelfCount > 0) {
        const edgeCover = String(cabinet.shapeParams.doorCover ?? 'full') as DoorCover
        const edgeDoorType = String(cabinet.shapeParams.doorType ?? 'leftHinge') as DoorType
        const edgeShrink = edgeCover === 'full' ? 0 : edgeCover === 'half' ? T / 2 : T
        const edgeH = H - GAP * 2 - edgeShrink * 2
        doors.push({
          id: `${prefix}-door-edge-${i}`,
          type: edgeDoorType as DoorType,
          name: `异形门板 ${i + 1}`,
          size: [L - GAP * 2 - edgeShrink * 2, edgeH, DT],
          position: [midX + n[0] * (DT / 2 + GAP - (edgeCover === 'inset' || edgeCover === 'flush' ? T : 0)), H / 2, midZ + n[1] * (DT / 2 + GAP - (edgeCover === 'inset' || edgeCover === 'flush' ? T : 0))],
          rotation: [0, angle, 0],
          thickness: DT,
          gap: GAP,
          materialId: cabinet.materialId,
          visible: true,
          isOpen: false,
          openAngle: edgeDoorType === 'liftUp' ? -75 : edgeDoorType === 'flipDown' ? 75 : -95,
          hingeSide: edgeDoorType === 'rightHinge' ? 'right' : 'left',
          cover: edgeCover,
          hingeCount: hingeCountFor(edgeH, edgeCover, edgeDoorType),
          trace: trace('edge door.width = L - 2*gap', { L, GAP }, L - GAP * 2, rid),
        })
      }
    }
    const bb = outlineBounds(outline)
    const cx = (bb.minX + bb.maxX) / 2
    const cz = (bb.minZ + bb.maxZ) / 2
    const localOutline: Vec2[] = outline.map(([x, z]) => [x - cx, z - cz])
    panels.push(
      panel(`${prefix}-panel-bottom`, 'bottom', '异形底板', [bb.width, T, bb.depth], [cx, T / 2, cz], T, cabinet.materialId,
        trace('bottom = polygon outline extruded by T', { width: bb.width, depth: bb.depth, T }, bb.width * bb.depth, rid),
        { shapePoints: localOutline, extrudeAxis: 'y' }),
    )
    panels.push(
      panel(`${prefix}-panel-top`, 'top', '异形顶板', [bb.width, T, bb.depth], [cx, H - T / 2, cz], T, cabinet.materialId,
        trace('top = polygon outline extruded by T', { width: bb.width, depth: bb.depth, T }, bb.width * bb.depth, rid),
        { shapePoints: localOutline, extrudeAxis: 'y' }),
    )
    if (rule.shelfLayout !== 'none' && cabinet.shelfCount > 0) {
      shelfYPositions(cabinet.shelfCount, T, H - T, rule.shelfLayout).forEach((y, i) => {
        panels.push(
          panel(`${prefix}-panel-shelf-${i}`, 'fixedShelf', `异形层板 ${i + 1}`,
            [bb.width - 2 * T, T, bb.depth - 2 * T], [cx, y, cz], T, cabinet.materialId,
            trace('shelf = inset polygon extruded by T', { y, T }, y, rid),
            { shapePoints: localOutline.map(([x, z]) => [x * 0.94, z * 0.94]), extrudeAxis: 'y' }),
        )
      })
    }
  }

  // 参数化结构由真实五金组成，不生成木质柜体板件
  if (structural) panels.length = 0

  // 抽屉（矩形柜体）
  if (!structural && isRect && cabinet.drawerCount > 0) {
    const interiorW = Math.max(100, W - 2 * T - GAP * 2)
    const drawerZoneH = clamp(H * 0.42, 120, 720)
    const eachH = drawerZoneH / cabinet.drawerCount
    for (let i = 0; i < cabinet.drawerCount; i++) {
      const y = TOE + i * eachH + eachH / 2
      const dzId = `${prefix}-drawer-${i}`
      drawers.push({
        id: dzId,
        type: 'standard',
        name: `抽屉 ${i + 1}`,
        size: [interiorW, eachH - GAP, D - BT - T],
        position: [W / 2, y, (BT + D) / 2],
        materialId: cabinet.materialId,
        visible: true,
        extension: 0,
        softClose: true,
        frontThickness: DT,
        trace: trace('drawer.height = drawerZoneH / n', { drawerZoneH, n: cabinet.drawerCount }, eachH, rid),
      })
      panels.push(
        panel(`${dzId}-front`, 'drawerFront', `抽屉面板 ${i + 1}`,
          [interiorW + GAP * 2, eachH - GAP, DT], [W / 2, y, D + DT / 2 + GAP], DT, cabinet.materialId,
          trace('drawerFront.y = TOE + i*h + h/2', { TOE, i, h: eachH }, y, rid), { groupId: dzId }),
      )
      panels.push(
        panel(`${dzId}-left`, 'drawerSide', `抽屉侧板 ${i + 1} 左`,
          [T, eachH - GAP, D - BT], [T + GAP + T / 2, y, (BT + D) / 2], T, cabinet.materialId,
          trace('drawerSide.size[1] = h - gap', { eachH, GAP }, eachH - GAP, rid), { groupId: dzId }),
      )
      panels.push(
        panel(`${dzId}-right`, 'drawerSide', `抽屉侧板 ${i + 1} 右`,
          [T, eachH - GAP, D - BT], [W - T - GAP - T / 2, y, (BT + D) / 2], T, cabinet.materialId,
          trace('drawerSide.x = W - T - gap - T/2', { W, T, GAP }, W - T - GAP - T / 2, rid), { groupId: dzId }),
      )
      panels.push(
        panel(`${dzId}-bottom`, 'drawerBottom', `抽屉底板 ${i + 1}`,
          [interiorW, T, D - BT], [W / 2, y - eachH / 2 + T / 2, (BT + D) / 2], T, cabinet.materialId,
          trace('drawerBottom.size[0] = W - 2T - 2gap', { W, T, GAP }, interiorW, rid), { groupId: dzId }),
      )
    }
  }

  const generated = generateStructure(cabinet)
  // 结构参数改变后，旧的结构五金必须整体替换，不能当作手动五金残留
  const manualHardware = cabinet.hardware.filter((h) => !h.id.startsWith(`${prefix}-gen-`)).map(keepHardware)
  const structureHardware = generated.map((h) => {
    const old = oldHardware.get(h.id)
    if (!old) return h
    return {
      ...h,
      materialId: old.materialId ?? h.materialId,
      visible: old.visible,
      spin: old.spin,
      extended: old.extended,
    }
  })

  // 用户手动删除过的自动生成部件不再重新生成（除非重置结构或删除记录被清空）
  const removed = new Set(cabinet.removedIds ?? [])
  // 手动添加/切割产生的板件（id 不以柜体 id 开头）不参与规则重建，始终保留
  const manualPanels = cabinet.panels.filter((p) => !p.id.startsWith(`${prefix}-`))

  return {
    ...cabinet,
    outline,
    panels: [
      ...panels.map(keepPanel).filter((p) => !removed.has(p.id)),
      ...manualPanels.filter((p) => !removed.has(p.id)),
    ],
    doors: doors.map(keepDoor).filter((d) => !removed.has(d.id)),
    drawers: drawers.map(keepDrawer).filter((d) => !removed.has(d.id)),
    hardware: [...manualHardware, ...structureHardware].filter((h) => !removed.has(h.id)),
  }
}

/** 计算工程中全部柜体 */
export function recalculateProject(project: Cabinet[]): Cabinet[] {
  return project.map(calculateCabinet)
}

/** 汇总板件清单（供 CSV / PDF 使用） */
export function panelCutList(cabinets: Cabinet[]) {
  const rows: Array<{
    cabinet: string
    name: string
    kind: string
    width: number
    height: number
    depth: number
    thickness: number
    material: string
    quantity: number
  }> = []
  const groups = new Map<string, (typeof rows)[number]>()
  for (const c of cabinets) {
    for (const p of c.panels) {
      const key = `${c.name}|${p.kind}|${p.size.join('x')}|${p.materialId}`
      const existing = groups.get(key)
      if (existing) {
        existing.quantity += 1
      } else {
        groups.set(key, {
          cabinet: c.name,
          name: p.name,
          kind: p.kind,
          width: Math.round(p.size[0] * 10) / 10,
          height: Math.round(p.size[1] * 10) / 10,
          depth: Math.round(p.size[2] * 10) / 10,
          thickness: p.thickness,
          material: p.materialId,
          quantity: 1,
        })
      }
    }
  }
  rows.push(...groups.values())
  return rows
}

/** 汇总五金清单 */
export function hardwareList(cabinets: Cabinet[]) {
  const rows: Array<{ cabinet: string; name: string; type: string; quantity: number; size: string }> = []
  const groups = new Map<string, (typeof rows)[number]>()
  for (const c of cabinets) {
    const items = [
      ...c.hardware.map((h) => ({ name: h.name, type: h.type, size: h.size.map((v) => Math.round(v)).join('×') })),
      ...c.drawers.map((d) => ({ name: `${d.name} 三节缓冲滑轨`, type: 'drawerSlide', size: `L${Math.round(d.size[2])}` })),
      ...c.doors
        .filter((d) => ['leftHinge', 'rightHinge', 'double', 'glass', 'liftUp', 'flipDown'].includes(d.type))
        .map((d) => ({ name: `${d.name} 铰链`, type: 'hinge', size: '35杯' })),
    ]
    for (const item of items) {
      const key = `${c.name}|${item.type}|${item.size}`
      const existing = groups.get(key)
      if (existing) existing.quantity += 1
      else groups.set(key, { cabinet: c.name, name: item.name, type: item.type, quantity: 1, size: item.size })
    }
  }
  rows.push(...groups.values())
  return rows
}
