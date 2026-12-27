import type {
  Cabinet, DoorType, DoorCover, ContourSeg, ManualNote,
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
import { edgeLength, isAxisAlignedRect, outlineBounds, polygonArea, shapeContour, shapeOutline, clamp } from './geometry'
import {
  arcBand, arcGeom, contourMetrics, ensureContourCCW, flattenContour, flattenWithSegs, offsetPolygon,
} from './contour'
import { generateStructure } from './structures'
import { buildDrawnHardware } from './drawn'
import { buildFrontProfile, buildSideProfile } from './outline3d'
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
  // 自由画柜生成的柜体：板件/门板/抽屉/五金全部由草图引擎产出，重算时原样保留（布局改动请回到「自由画柜」编辑）
  if (cabinet.sketch) {
    // 草图柜体也可以再叠加参数化结构（金属框架 / 猫爬架等）：只把结构五金追加进来，不动草图画出的板件与门板
    const structHw = cabinet.structure && cabinet.structure.type !== 'none' ? generateStructure(cabinet) : []
    const existingHw = new Set(cabinet.hardware.map((h) => h.id))
    const removedSet = new Set(cabinet.removedIds ?? [])
    const extra = structHw.filter((h) => !existingHw.has(h.id) && !removedSet.has(h.id))
    return {
      ...cabinet,
      outline: cabinet.outline?.length ? cabinet.outline : shapeOutline('oneLine', cabinet.width, cabinet.depth),
      panels: cabinet.panels,
      doors: cabinet.doors,
      drawers: cabinet.drawers,
      hardware: [...cabinet.hardware, ...extra],
      annotations: cabinet.annotations ?? [],
      removedIds: cabinet.removedIds ?? [],
    }
  }
  // 手绘结构（笔触画金属置衣区 / 猫爬架）：五金全部由笔触草稿生成；保留用户手动增删/拖动/改尺寸的结果
  if (cabinet.drawn) {
    const drawn = buildDrawnHardware(cabinet)
    const drawnPrefix = `${cabinet.id}-drawn-`
    const oldMap = new Map(cabinet.hardware.map((h) => [h.id, h]))
    const removed = new Set(cabinet.removedIds ?? [])
    const merged = drawn.map((h) => {
      const old = oldMap.get(h.id)
      if (!old) return h
      return {
        ...h,
        materialId: old.materialId ?? h.materialId,
        visible: old.visible,
        spin: old.spin,
        extended: old.extended,
        ...(old.customized ? { position: old.position, size: old.size, rotation: old.rotation, customized: true } : {}),
      }
    })
    const manual = cabinet.hardware.filter((h) => !h.id.startsWith(drawnPrefix))
    return {
      ...cabinet,
      outline: cabinet.outline?.length ? cabinet.outline : shapeOutline('oneLine', cabinet.width, cabinet.depth),
      contour: undefined,
      panels: cabinet.panels,
      doors: cabinet.doors,
      drawers: cabinet.drawers,
      hardware: [...merged, ...manual].filter((h) => !removed.has(h.id)),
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
      openings: old.openings ?? d.openings,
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
    // 用户手写笔拖动过（customized）的部件：即使属于参数化结构，也保留手动位置/尺寸/旋转
    const keepManual = !!old.customized
    return {
      ...h,
      materialId: old.materialId ?? h.materialId,
      visible: old.visible,
      spin: old.spin,
      extended: old.extended,
      position: generated && !keepManual ? h.position : old.position,
      size: generated && !keepManual ? h.size : old.size,
      rotation: generated && !keepManual ? h.rotation : old.rotation,
      customized: old.customized,
    }
  }

  const panels: Panel[] = []
  const doors: Door[] = []
  const drawers: Drawer[] = []
  const manualNotes: ManualNote[] = []
  const addNote = (id: string, name: string, reason: string) => {
    if (!manualNotes.some((n) => n.id === id)) manualNotes.push({ id, name, reason })
  }
  const structural = !!cabinet.structure && cabinet.structure.type !== 'none'
  // 参数化轮廓：节点（outline） + 每条边的曲线参数（圆弧/曲线）；缺省形状由 shapeContour 生成
  const rawContour = cabinet.shape === 'custom' && cabinet.outline.length >= 3
    ? { points: cabinet.outline, segs: cabinet.contour?.segs ?? [] }
    : shapeContour(cabinet.shape, W, D, cabinet.shapeParams)
  const ccwContour = ensureContourCCW(rawContour.points, rawContour.segs)
  const outline: Vec2[] = ccwContour.points
  const outlineSegs: ContourSeg[] = ccwContour.segs
  const hasCurve = outlineSegs.some((s) => s.type === 'arc' || s.type === 'curve')
  const outlineFlat = flattenContour(outline, outlineSegs, 16)
  const dirProfile = cabinet.shape === 'custom' && (cabinet.outlineDir === 'front' || cabinet.outlineDir === 'side')
  const isRect = !dirProfile && (cabinet.shape === 'oneLine' || cabinet.shape === 'slopedTop' ||
    (!hasCurve && outline.length === 4 && isAxisAlignedRect(outlineFlat)))

  if (isRect) {
    const slope = numParam(cabinet.shapeParams, 'slope', Math.min(H * 0.25, 400))
    // 斜顶方向：front/back/both（进深方向，侧板为斜顶多边形）；left/right/bothSides/multi/roof（宽度方向，前后封板为斜顶轮廓 + 分段斜顶板）
    const slopeMode = String(cabinet.shapeParams.slopeMode ?? 'front')
    const slopeBack = numParam(cabinet.shapeParams, 'slopeBack', slope)
    let topProfile: Array<[number, number]> | null = null
    if (cabinet.shape === 'slopedTop') {
      const drop = (ratio: number) => clamp(ratio, 0, H * 0.8)
      if (slopeMode === 'left') topProfile = [[0, drop(slope)], [1, 0]]
      else if (slopeMode === 'right') topProfile = [[0, 0], [1, drop(slope)]]
      else if (slopeMode === 'bothSides') topProfile = [[0, drop(slope)], [0.5, 0], [1, drop(slopeBack)]]
      else if (slopeMode === 'multi' || slopeMode === 'roof') {
        const knots: Array<[number, number]> = []
        for (const part of String(cabinet.shapeParams.roofProfile ?? '').split(/[,;]/)) {
          if (!part.trim()) continue
          const [a, b] = part.split(':')
          const x = Number(a), y = Number(b)
          if (Number.isFinite(x) && Number.isFinite(y)) knots.push([clamp(x, 0, 1), drop(y * H)])
        }
        topProfile = knots.length >= 2
          ? knots.sort((p, q) => p[0] - q[0])
          : [[0, drop(slope * 0.8)], [0.4, 0], [0.65, drop(slope * 0.45)], [1, drop(slope * 0.9)]]
      }
    }
    const topAt = (x: number) => {
      if (!topProfile) return H
      const prof = topProfile
      const r = clamp(x / Math.max(1, W), 0, 1)
      if (r <= prof[0][0]) return H - prof[0][1]
      if (r >= prof[prof.length - 1][0]) return H - prof[prof.length - 1][1]
      for (let i = 0; i < prof.length - 1; i++) {
        const [r0, d0] = prof[i], [r1, d1] = prof[i + 1]
        if (r >= r0 && r <= r1) {
          const t = r1 - r0 < 1e-9 ? 0 : (r - r0) / (r1 - r0)
          return H - (d0 + (d1 - d0) * t)
        }
      }
      return H - prof[prof.length - 1][1]
    }
    const frontSlope = cabinet.shape === 'slopedTop' && !topProfile && (slopeMode === 'front' || slopeMode === 'both') ? slope : 0
    const backSlope = cabinet.shape === 'slopedTop' && !topProfile && (slopeMode === 'back' || slopeMode === 'both') ? slopeBack : 0
    const depthSlope = Math.max(frontSlope, backSlope)
    const minTop = topProfile ? Math.min(...topProfile.map(([, dp]) => H - dp), H) : Math.max(50, H - depthSlope)

    // 左右侧板
    if (topProfile) {
      const hL = Math.max(50, topAt(T / 2))
      const hR = Math.max(50, topAt(W - T / 2))
      panels.push(
        panel(`${prefix}-panel-left`, 'leftSide', '左侧板', [T, hL, D], [T / 2, hL / 2, D / 2], T, cabinet.materialId,
          trace('leftSide.height = topAt(T/2)', { hL }, hL, rid)),
      )
      panels.push(
        panel(`${prefix}-panel-right`, 'rightSide', '右侧板', [T, hR, D], [W - T / 2, hR / 2, D / 2], T, cabinet.materialId,
          trace('rightSide.height = topAt(W - T/2)', { hR }, hR, rid)),
      )
    } else {
      const sideProfile: Vec2[] | undefined = depthSlope > 0
        ? [[-D / 2, -H / 2], [D / 2, -H / 2], [D / 2, H / 2 - frontSlope], [-D / 2, H / 2 - backSlope]]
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
    }

    // 顶板 / 顶封板 / 分段斜顶板
    if (topProfile) {
      const prof = topProfile
      const xs = new Set<number>([T, W - T])
      for (const [r] of prof) xs.add(clamp(r * W, T, W - T))
      const sortedX = [...xs].sort((a, b) => a - b)
      const gable: Vec2[] = [[T, 0], [W - T, 0]]
      for (let i = sortedX.length - 1; i >= 0; i--) gable.push([sortedX[i], topAt(sortedX[i])])
      const gbb = outlineBounds(gable)
      const gcx = (gbb.minX + gbb.maxX) / 2
      const gcy = (gbb.minZ + gbb.maxZ) / 2
      const gLocal: Vec2[] = gable.map(([x, y]) => [x - gcx, y - gcy] as Vec2)
      panels.push(
        panel(`${prefix}-panel-top-front`, 'filler', '前斜顶封板', [W - 2 * T, gbb.depth, T], [gcx, gcy, D - T / 2], T, cabinet.materialId,
          trace('front gable = top profile extruded by T', { height: gbb.depth }, gbb.depth, rid), { shapePoints: gLocal, extrudeAxis: 'z' }),
      )
      panels.push(
        panel(`${prefix}-panel-top-back`, 'filler', '后斜顶封板', [W - 2 * T, gbb.depth, T], [gcx, gcy, T / 2], T, cabinet.materialId,
          trace('back gable = top profile extruded by T', { height: gbb.depth }, gbb.depth, rid), { shapePoints: gLocal, extrudeAxis: 'z' }),
      )
      for (let i = 0; i < prof.length - 1; i++) {
        const x0 = clamp(prof[i][0] * W, T, W - T)
        const x1 = clamp(prof[i + 1][0] * W, T, W - T)
        if (x1 - x0 < 5) continue
        const h0 = topAt(x0), h1 = topAt(x1)
        const quad: Vec2[] = [[x0, h0], [x1, h1], [x1, h1 - T], [x0, h0 - T]]
        const qb = outlineBounds(quad)
        const qx = (qb.minX + qb.maxX) / 2
        const qy = (qb.minZ + qb.maxZ) / 2
        panels.push(
          panel(`${prefix}-panel-top-${i}`, 'top', `斜顶板 ${i + 1}`, [qb.width, qb.depth, D], [qx, qy, D / 2], T, cabinet.materialId,
            trace('top segment = slope profile extruded by D', { x0, x1, h0, h1 }, qb.width, rid),
            { shapePoints: quad.map(([x, y]) => [x - qx, y - qy] as Vec2), extrudeAxis: 'z', extrudeLength: D }),
        )
      }
      if (prof.length > 2) {
        addNote(`${prefix}-panel-top-0`, '多段斜顶板', '多段斜顶：斜顶板与封板按屋顶轮廓分段试装，内部层板高度需现场按净空调整')
      }
    } else if (depthSlope <= 0) {
      panels.push(
        panel(`${prefix}-panel-top`, 'top', '顶板', [W - 2 * T, T, D], [W / 2, H - T / 2, D / 2], T, cabinet.materialId,
          trace('top.size[0] = W - 2T', { W, T }, W - 2 * T, rid)),
      )
    } else {
      panels.push(
        panel(`${prefix}-panel-top`, 'top', '顶封板', [W - 2 * T, T, D], [W / 2, H - depthSlope - T / 2, D / 2], T, cabinet.materialId,
          trace('top.y = H - slope - T/2', { H, slope: depthSlope, T }, H - depthSlope - T / 2, rid)),
      )
      addNote(`${prefix}-panel-top`, '斜顶封板', '斜顶柜：前后封板/门板顶部随斜顶收口，门板高度按最低点计算')
    }
    panels.push(
      panel(`${prefix}-panel-bottom`, 'bottom', '底板', [W - 2 * T, T, D], [W / 2, T / 2, D / 2], T, cabinet.materialId,
        trace('bottom.size[0] = W - 2T', { W, T }, W - 2 * T, rid)),
    )

    if (rule.backInset !== 'none') {
      const backW = rule.backInset === 'flush' ? W : W - 2 * T
      const backH = Math.max(40, minTop - 2 * T)
      panels.push(
        panel(`${prefix}-panel-back`, 'back', '背板', [backW, backH, BT], [W / 2, minTop / 2, BT / 2], BT, cabinet.materialId,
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
    const interiorTop = Math.max(interiorBottom + 10, minTop - T)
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

    // 门板：按覆盖方式（全盖/半盖/内嵌/平齐）计算宽度、高度、厚度、门缝与铰链数量；斜顶时门高随最低点降低
    const doorType = String(cabinet.shapeParams.doorType ?? 'leftHinge') as DoorType
    const cover = String(cabinet.shapeParams.doorCover ?? 'full') as DoorCover
    if (rule.doorLayout !== 'none' && doorType !== 'open') {
      let count = 1
      if (rule.doorLayout === 'double') count = 2
      if (rule.doorLayout === 'split') count = Math.max(1, Math.round(W / 500))
      if (doorType === 'sliding') count = 2
      if (doorType === 'folding') count = 2
      const zoneH = Math.max(50, Math.min(H, minTop) - TOE)
      const sideInset = cover === 'full' ? 0 : cover === 'half' ? T / 2 : T
      const vertInset = cover === 'full' ? 0 : cover === 'half' ? T / 2 : T
      const usableW = W - 2 * sideInset
      const eachW = (usableW - GAP * (count + 1)) / count
      const doorH = Math.max(20, zoneH - 2 * vertInset - GAP * 2)
      const z0 = cover === 'inset' || cover === 'flush' ? D - DT / 2 : D + DT / 2 + GAP
      for (let i = 0; i < count; i++) {
        const x = sideInset + GAP + eachW / 2 + i * (eachW + GAP)
        const isGlass = doorType === 'glass'
        const isDouble = doorType === 'double' || doorType === 'sliding'
        const hingeSide: 'left' | 'right' = isDouble ? (i === 0 ? 'left' : 'right') : doorType === 'rightHinge' ? 'right' : 'left'
        // 斜顶真实异形门板：门板顶部随屋顶轮廓折线变化，按轮廓节点输出（不再用最低点矩形近似）
        let slopedDoor: { points: Vec2[]; maxH: number; minH: number; cy: number } | null = null
        if (topProfile) {
          const x0 = x - eachW / 2
          const x1 = x + eachW / 2
          const bottom = TOE + vertInset + GAP
          const topInset = vertInset + GAP
          const xsSet = new Set<number>([x0, x1])
          for (const [r] of topProfile) xsSet.add(clamp(r * W, x0, x1))
          const xs = [...xsSet].sort((a, b) => a - b)
          const tops = xs.map((xx) => [xx, Math.max(bottom + 20, topAt(xx) - topInset)] as [number, number])
          const maxTop = Math.max(...tops.map((t) => t[1]))
          const minTopDoor = Math.min(...tops.map((t) => t[1]))
          const maxH = Math.max(20, maxTop - bottom)
          const cy = bottom + maxH / 2
          const pts: Vec2[] = [
            [x0 - x, bottom - cy],
            [x1 - x, bottom - cy],
            ...[...tops].reverse().map(([xx, yy]) => [xx - x, yy - cy] as Vec2),
          ]
          slopedDoor = { points: pts, maxH, minH: Math.max(20, minTopDoor - bottom), cy }
        }
        const doorHUse = slopedDoor ? slopedDoor.maxH : doorH
        const doorCy = slopedDoor ? slopedDoor.cy : TOE + vertInset + GAP + doorH / 2
        const doorId = `${prefix}-door-${i}`
        doors.push({
          id: doorId,
          type: doorType as Door['type'],
          name: `门板 ${i + 1}`,
          size: [Math.max(20, eachW), doorHUse, DT],
          position: [x, doorCy, z0],
          rotation: [0, 0, 0],
          thickness: DT,
          gap: GAP,
          materialId: isGlass ? 'glass' : cabinet.materialId,
          visible: true,
          isOpen: false,
          openAngle: doorType === 'liftUp' ? -75 : doorType === 'flipDown' ? 75 : -95,
          hingeSide,
          cover,
          hingeCount: hingeCountFor(slopedDoor ? slopedDoor.minH : doorH, cover, doorType),
          ...(slopedDoor ? { shapePoints: slopedDoor.points, extrudeAxis: 'z' as const, extrudeLength: DT } : {}),
          trace: trace('door.width = (W - 2*coverInset - gap*(n+1))/n', { W, GAP, n: count, T, inset: sideInset }, eachW, rid),
        })
        if (slopedDoor) {
          addNote(doorId, `斜顶门板 ${i + 1}`, `斜顶异形门板：按 ${slopedDoor.points.length} 节点真实轮廓（顶部随屋顶轮廓）加工，铰链按最低点高 ${Math.round(slopedDoor.minH)}mm 布置，核对斜顶处开启避让与门缝`)
        }
      }
    }
  } else if (cabinet.shape === 'custom' && (cabinet.outlineDir === 'front' || cabinet.outlineDir === 'side')) {
    // 正面 / 侧面轮廓方向：轮廓是立面外形而不是俯视占地，按真实方向挤出生成三维板件
    const dirRes = cabinet.outlineDir === 'front'
      ? buildFrontProfile(cabinet, outlineFlat, W, H, D, T, BT, DT, GAP)
      : buildSideProfile(cabinet, outlineFlat, W, H, D, T, BT, DT, GAP)
    panels.push(...dirRes.panels)
    doors.push(...dirRes.doors)
    dirRes.notes.forEach((n) => addNote(n.id, n.name, n.reason))
  } else {
    // 异形轮廓（俯视 / 转角 L U 型平面）：沿参数化轮廓边生成真实立板（直线边=斜立板，弧形边=弧形立板）；顶底板/层板使用多边形挤出
    const paramPts = outline
    const paramSegs = outlineSegs
    const flatData = flattenWithSegs(paramPts, paramSegs, 16)
    const flat = flatData.points
    const flatSegs = flatData.segs
    const edgeCover = String(cabinet.shapeParams.doorCover ?? 'full') as DoorCover
    const edgeDoorType = String(cabinet.shapeParams.doorType ?? 'leftHinge') as DoorType
    const edgeShrink = edgeCover === 'full' ? 0 : edgeCover === 'half' ? T / 2 : T

    for (let i = 0; i < paramPts.length; i++) {
      const a = paramPts[i]
      const b = paramPts[(i + 1) % paramPts.length]
      const seg = paramSegs[i]
      const chord = edgeLength(a, b)
      const isArc = seg?.type === 'arc' && typeof seg.bulge === 'number' && Math.abs(seg.bulge) > 0.5
      if (chord < 1 && !isArc) continue
      const nx = (b[1] - a[1]) / (chord || 1)
      const nz = -(b[0] - a[0]) / (chord || 1)
      const facingFront = nz > 0.35
      const facingBack = nz < -0.35

      if (isArc) {
        // 弧形边：生成真实的弧形条带板（平面弧形轮廓挤出高度），并输出弧形参数
        const bulge = seg!.bulge as number
        const g = arcGeom(a, b, bulge)
        const band = arcBand(a, b, bulge, 0, T)
        const bb = outlineBounds(band)
        const cx = (bb.minX + bb.maxX) / 2
        const cz = (bb.minZ + bb.maxZ) / 2
        const local: Vec2[] = band.map(([x, z]) => [x - cx, z - cz] as Vec2)
        panels.push(
          panel(`${prefix}-edge-${i}`, 'arcPanel', `弧形立板 ${i + 1}`, [bb.width, H, bb.depth], [cx, H / 2, cz], T, cabinet.materialId,
            trace('arc panel = arc band extruded by H', { chord, bulge }, g.length, rid),
            {
              shapePoints: local, extrudeAxis: 'y', extrudeLength: H,
              arcInfo: { chord, bulge, radius: g.radius, arcLength: g.length, concave: bulge < 0 },
              manualNote: '弧形立板：按弧长展开下料，需弧形放样/弯曲加工',
            }),
        )
        addNote(`${prefix}-edge-${i}`, `弧形立板 ${i + 1}`,
          `弧形板：弦长 ${Math.round(chord)}mm、弧高 ${Math.round(bulge)}mm、半径 ${Math.round(g.radius)}mm、弧长 ${Math.round(g.length)}mm，需弧形放样加工`)
        if (facingFront && cabinet.shelfCount > 0 && edgeDoorType !== 'open') {
          const shift = edgeCover === 'inset' || edgeCover === 'flush' ? -T : 0
          const dband = arcBand(a, b, bulge, shift + GAP + DT, DT)
          const dbb = outlineBounds(dband)
          const dcx = (dbb.minX + dbb.maxX) / 2
          const dcz = (dbb.minZ + dbb.maxZ) / 2
          const doorH = Math.max(20, H - TOE - GAP * 2 - edgeShrink * 2)
          const dLocal: Vec2[] = dband.map(([x, z]) => [x - dcx, z - dcz] as Vec2)
          doors.push({
            id: `${prefix}-door-edge-${i}`,
            type: edgeDoorType as DoorType,
            name: `异形弧形门板 ${i + 1}`,
            size: [dbb.width, doorH, DT],
            position: [dcx, TOE + (H - TOE) / 2, dcz],
            rotation: [0, 0, 0],
            thickness: DT,
            gap: GAP,
            materialId: cabinet.materialId,
            visible: true,
            isOpen: false,
            openAngle: edgeDoorType === 'liftUp' ? -75 : edgeDoorType === 'flipDown' ? 75 : -95,
            hingeSide: edgeDoorType === 'rightHinge' ? 'right' : 'left',
            cover: edgeCover,
            hingeCount: hingeCountFor(doorH, edgeCover, edgeDoorType),
            shapePoints: dLocal,
            extrudeAxis: 'y',
            extrudeLength: DT,
            curved: true,
            trace: trace('arc door = arc band extruded by DT', { chord, bulge, DT }, g.length, rid),
          })
          addNote(`${prefix}-door-edge-${i}`, `异形弧形门板 ${i + 1}`, `弧形门板：弧长 ${Math.round(g.length)}mm，按弧形门板工艺加工并核对铰链/拉直器位置`)
        }
        continue
      }

      // 直线边立板：按边方向旋转放置
      const L = chord
      const angle = Math.atan2(-(b[1] - a[1]), b[0] - a[0])
      const midX = (a[0] + b[0]) / 2 - nx * (T / 2)
      const midZ = (a[1] + b[1]) / 2 - nz * (T / 2)
      const kind: PanelKind = facingFront ? 'edgePanel' : facingBack ? 'back' : Math.abs(nx) > 0.5 ? 'leftSide' : 'edgePanel'
      panels.push(
        panel(`${prefix}-edge-${i}`, kind, facingFront ? `前立板 ${i + 1}` : facingBack ? `背立板 ${i + 1}` : `侧立板 ${i + 1}`,
          [L, H, T], [midX, H / 2, midZ], T, cabinet.materialId,
          trace('edge.length = |B - A|', { ax: a[0], az: a[1], bx: b[0], bz: b[1] }, L, rid),
          { rotation: [0, angle, 0] }),
      )
      if (facingFront && cabinet.shelfCount > 0 && edgeDoorType !== 'open') {
        const edgeH = Math.max(20, H - GAP * 2 - edgeShrink * 2)
        const dz = DT / 2 + GAP - (edgeCover === 'inset' || edgeCover === 'flush' ? T : 0)
        doors.push({
          id: `${prefix}-door-edge-${i}`,
          type: edgeDoorType as DoorType,
          name: `异形门板 ${i + 1}`,
          size: [Math.max(20, L - GAP * 2 - edgeShrink * 2), edgeH, DT],
          position: [midX + nx * dz, H / 2, midZ + nz * dz],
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
        const dirDeg = Math.abs((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI) % 90
        if (dirDeg > 3 && dirDeg < 87) {
          addNote(`${prefix}-door-edge-${i}`, `异形门板 ${i + 1}`, '斜边门板：轮廓随柜体斜边，需按实际角度加工并核对铰链杯孔位置与开启避让')
        }
      }
    }

    const bb = outlineBounds(flat)
    const cx = (bb.minX + bb.maxX) / 2
    const cz = (bb.minZ + bb.maxZ) / 2
    const localOutline: Vec2[] = flat.map(([x, z]) => [x - cx, z - cz] as Vec2)
    const polyArea = polygonArea(flat)
    panels.push(
      panel(`${prefix}-panel-bottom`, 'bottom', '异形底板', [bb.width, T, bb.depth], [cx, T / 2, cz], T, cabinet.materialId,
        trace('bottom = polygon outline extruded by T', { width: bb.width, depth: bb.depth, T }, polyArea, rid),
        { shapePoints: localOutline, shapeSegs: flatSegs, extrudeAxis: 'y' }),
    )
    panels.push(
      panel(`${prefix}-panel-top`, 'top', '异形顶板', [bb.width, T, bb.depth], [cx, H - T / 2, cz], T, cabinet.materialId,
        trace('top = polygon outline extruded by T', { width: bb.width, depth: bb.depth, T }, polyArea, rid),
        { shapePoints: localOutline, shapeSegs: flatSegs, extrudeAxis: 'y' }),
    )

    // 异形层板：把轮廓向内偏移（侧板厚 + 安装间隙）得到真实层板多边形；空间过小时提示人工处理
    if (rule.shelfLayout !== 'none' && cabinet.shelfCount > 0) {
      const inner = offsetPolygon(flat, -(T + 2))
      const innerData = inner.length >= 3 ? flattenWithSegs(inner, undefined, 8) : null
      shelfYPositions(cabinet.shelfCount, T, H - T, rule.shelfLayout).forEach((y, i) => {
        if (innerData) {
          const sbb = outlineBounds(innerData.points)
          const scx = (sbb.minX + sbb.maxX) / 2
          const scz = (sbb.minZ + sbb.maxZ) / 2
          panels.push(
            panel(`${prefix}-panel-shelf-${i}`, 'fixedShelf', `异形层板 ${i + 1}`,
              [sbb.width, T, sbb.depth], [scx, y, scz], T, cabinet.materialId,
              trace('shelf = outline offset -(T+2) extruded by T', { inset: T + 2, y }, sbb.width, rid),
              {
                shapePoints: innerData.points.map(([x, z]) => [x - scx, z - scz] as Vec2),
                shapeSegs: innerData.segs,
                extrudeAxis: 'y',
              }),
          )
        } else {
          addNote(`${prefix}-panel-shelf-${i}`, `异形层板 ${i + 1}`, '轮廓内缩后空间过小，无法自动生成异形层板，请进入高级编辑模式手动调整')
        }
      })
    }

    // 凹角连接板：每个凹角处上下各一块异形连接板（方形连接块），并提示人工配钻
    const metrics = contourMetrics(paramPts, paramSegs)
    let braceIndex = 0
    for (const v of metrics.vertices) {
      if (v.convex) continue
      const i = v.index
      const prev = paramPts[(i - 1 + paramPts.length) % paramPts.length]
      const cur = paramPts[i]
      const next = paramPts[(i + 1) % paramPts.length]
      const l1 = Math.hypot(prev[0] - cur[0], prev[1] - cur[1])
      const l2 = Math.hypot(next[0] - cur[0], next[1] - cur[1])
      if (l1 < 1 || l2 < 1) continue
      const leg = clamp(Math.min(l1, l2) * 0.4, 50, 200)
      const dPrev: Vec2 = [(prev[0] - cur[0]) / l1, (prev[1] - cur[1]) / l1]
      const dNext: Vec2 = [(next[0] - cur[0]) / l2, (next[1] - cur[1]) / l2]
      const quad: Vec2[] = [
        [cur[0], cur[1]],
        [cur[0] + dNext[0] * leg, cur[1] + dNext[1] * leg],
        [cur[0] + dNext[0] * leg - dPrev[0] * leg, cur[1] + dNext[1] * leg - dPrev[1] * leg],
        [cur[0] - dPrev[0] * leg, cur[1] - dPrev[1] * leg],
      ]
      const qb = outlineBounds(quad)
      const qx = (qb.minX + qb.maxX) / 2
      const qz = (qb.minZ + qb.maxZ) / 2
      const qLocal: Vec2[] = quad.map(([x, z]) => [x - qx, z - qz] as Vec2)
      for (const [yy, tag] of [[T * 1.5, '下'], [H - T * 1.5, '上']] as Array<[number, string]>) {
        if (yy < T || yy > H - T) continue
        panels.push(
          panel(`${prefix}-brace-${braceIndex}`, 'cornerBrace', `凹角连接板 ${braceIndex + 1}（${tag}）`,
            [qb.width, T, qb.depth], [qx, yy, qz], T, cabinet.materialId,
            trace('corner brace = square at reflex vertex', { leg, angle: Math.round(v.interior) }, leg, rid),
            { shapePoints: qLocal, extrudeAxis: 'y', manualNote: '凹角连接板：按实际凹角角度配钻连接件孔并试装' }),
        )
        braceIndex += 1
      }
      addNote(`${prefix}-brace-${Math.max(0, braceIndex - 1)}`, `凹角连接板（凹角 ${Math.round(v.interior)}°）`,
        '异形连接板：内部凹角处需人工确认连接方式（三合一/角码）并按角度配钻孔位')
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
      ...(old.customized ? { position: old.position, size: old.size, rotation: old.rotation, customized: true } : {}),
    }
  })

  // 用户手动删除过的自动生成部件不再重新生成（除非重置结构或删除记录被清空）
  const removed = new Set(cabinet.removedIds ?? [])
  // 手动添加/切割产生的板件、组件库适配添加的门与抽屉（id 不以柜体规则前缀开头）不参与规则重建，始终保留
  const manualPanels = cabinet.panels.filter((p) => !p.id.startsWith(`${prefix}-`))
  const manualDoors = cabinet.doors.filter((d) => !d.id.startsWith(`${prefix}-door`))
  const manualDrawers = cabinet.drawers.filter((d) => !d.id.startsWith(`${prefix}-drawer`))

  return {
    ...cabinet,
    outline,
    contour: hasCurve ? { segs: outlineSegs } : undefined,
    manualNotes: manualNotes.length ? manualNotes : undefined,
    panels: [
      ...panels.map(keepPanel).filter((p) => !removed.has(p.id)),
      ...manualPanels.filter((p) => !removed.has(p.id)),
    ],
    doors: [...doors.map(keepDoor).filter((d) => !removed.has(d.id)), ...manualDoors.filter((d) => !removed.has(d.id))],
    drawers: [...drawers.map(keepDrawer).filter((d) => !removed.has(d.id)), ...manualDrawers.filter((d) => !removed.has(d.id))],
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
