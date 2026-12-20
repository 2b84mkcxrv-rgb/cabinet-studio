import type { Cabinet, Hardware, HardwareType, Trace, Vec3 } from '../types'
import { clamp } from './geometry'

/** 参数化结构生成：猫爬架、猫城堡、金属支架系统。所有长度单位为 mm，结果可直接进入清单与 2D/3D。 */

function num(params: Record<string, number | string> | undefined, key: string, fallback: number): number {
  const v = params?.[key]
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function tr(expression: string, inputs: Record<string, number>, result: number, ruleId: string): Trace {
  return { expression, inputs, result, ruleId }
}

function item(
  cabinet: Cabinet,
  index: number,
  type: HardwareType,
  name: string,
  size: Vec3,
  position: Vec3,
  rotation: Vec3,
  materialId: string,
  expression: string,
  inputs: Record<string, number>,
  result: number,
): Hardware {
  // 语义化 ID：改变层数等参数后，相同角色的组件仍保留用户设置的材质与可见性
  void index
  const key = `${type}-${name}`.replace(/[^\w\u4e00-\u9fa5]/g, '')
  return {
    id: `${cabinet.id}-gen-${key}`,
    type,
    name,
    size: size.map((v) => Math.max(1, Math.round(v * 10) / 10)) as Vec3,
    position: position.map((v) => Math.round(v * 10) / 10) as Vec3,
    rotation,
    materialId,
    visible: true,
    spin: 0,
    extended: 0,
    trace: tr(expression, inputs, result, cabinet.structure?.type ?? 'structure'),
  }
}

function catTree(cabinet: Cabinet): Hardware[] {
  const { width: W, height: H, depth: D } = cabinet
  const params = cabinet.structure?.params
  const levels = Math.round(clamp(num(params, 'levels', 3), 1, 8))
  const postSize = clamp(num(params, 'postSize', 90), 40, 200)
  const platformSize = clamp(num(params, 'platformSize', 420), 200, Math.max(220, Math.min(W, D) * 0.95))
  const houses = Math.round(clamp(num(params, 'house', 1), 0, 3))
  const toys = Math.round(clamp(num(params, 'toys', 2), 0, 6))
  const hammock = num(params, 'hammock', 0) > 0
  const out: Hardware[] = []
  const baseH = 30
  const baseX = W / 2
  const baseZ = D / 2
  const usableH = Math.max(200, H - baseH - 40)
  const segH = usableH / levels

  out.push(item(cabinet, out.length, 'catPlatform', '底座跳台',
    [platformSize, baseH, platformSize], [baseX, baseH / 2, baseZ], [0, 0, 0], 'lightWood',
    'base = [platformSize, 30, platformSize]', { platformSize }, platformSize))

  let lastX = baseX
  let lastZ = baseZ
  for (let i = 0; i < levels; i++) {
    const offset = i % 2 === 0 ? platformSize * 0.2 : -platformSize * 0.2
    const x = clamp(baseX + offset, postSize / 2 + 10, W - postSize / 2 - 10)
    const z = clamp(baseZ + (i % 2 === 0 ? -1 : 1) * platformSize * 0.12, postSize / 2 + 10, D - postSize / 2 - 10)
    const yCenter = baseH + i * segH + segH / 2
    out.push(item(cabinet, out.length, 'catPost', `剑麻柱 ${i + 1}`,
      [postSize, segH, postSize], [x, yCenter, z], [0, 0, 0], 'oak',
      'post.height = (H - base - topGap) / levels', { H, baseH, levels }, segH))
    const size = platformSize * (1 - (i / levels) * 0.12)
    const platformY = baseH + (i + 1) * segH
    out.push(item(cabinet, out.length, 'catPlatform', `跳台 ${i + 1}`,
      [size, 26, size], [x, platformY, z], [0, 0, 0], 'lightWood',
      'platform.y = base + (i+1) * segH', { baseH, segH, i }, platformY))
    if (toys > 0 && i < toys && segH > 180) {
      out.push(item(cabinet, out.length, 'catToy', `逗猫球 ${i + 1}`,
        [46, Math.min(220, segH * 0.45), 46], [x + size / 2 - 30, platformY - Math.min(220, segH * 0.45) / 2 - 13, z], [0, 0, 0], 'green',
        'toy.drop = min(220, segH * 0.45)', { segH }, Math.min(220, segH * 0.45)))
    }
    lastX = x
    lastZ = z
  }

  if (houses > 0) {
    const houseH = Math.min(platformSize * 0.85, segH * 0.9)
    for (let i = 0; i < houses; i++) {
      const x = clamp(lastX + (i - (houses - 1) / 2) * platformSize * 0.55, platformSize / 2, W - platformSize / 2)
      out.push(item(cabinet, out.length, 'catHouse', `猫窝 ${i + 1}`,
        [platformSize * 0.8, houseH, platformSize * 0.8], [x, H - houseH / 2 - 10, lastZ], [0, 0, 0], 'lightWood',
        'house.height = min(platformSize*0.85, segH*0.9)', { platformSize, segH }, houseH))
    }
  }
  if (hammock) {
    out.push(item(cabinet, out.length, 'catHammock', '猫吊床',
      [platformSize * 1.15, Math.min(160, segH * 0.5), platformSize * 0.75], [W / 2, baseH + segH * 1.4, D / 2], [0, 0, 0], 'gray',
      'hammock.width = platformSize * 1.15', { platformSize }, platformSize * 1.15))
  }
  out.push(item(cabinet, out.length, 'catScratcher', '猫抓板',
    [Math.min(240, W * 0.5), Math.min(420, H * 0.3), 28], [W / 2, Math.min(420, H * 0.3) / 2 + 10, D - 24], [0, 0, 0], 'oak',
    'scratcher.height = min(420, H*0.3)', { H }, Math.min(420, H * 0.3)))
  return out
}

function catCastle(cabinet: Cabinet): Hardware[] {
  const { width: W, height: H, depth: D } = cabinet
  const params = cabinet.structure?.params
  const towers = Math.round(clamp(num(params, 'towers', 3), 2, 6))
  const levels = Math.round(clamp(num(params, 'levels', 3), 1, 8))
  const postSize = clamp(num(params, 'postSize', 80), 40, 180)
  const platformSize = clamp(num(params, 'platformSize', 380), 200, Math.max(220, W / towers * 0.95))
  const houses = Math.round(clamp(num(params, 'house', 2), 0, towers))
  const bridges = Math.round(clamp(num(params, 'bridges', 1), 0, towers - 1))
  const hammock = num(params, 'hammock', 1) > 0
  const out: Hardware[] = []
  const dx = W / (towers + 1)
  const usableH = Math.max(200, H - 90)
  const segH = usableH / levels
  const towerXs = Array.from({ length: towers }, (_, i) => dx * (i + 1))

  for (let t = 0; t < towers; t++) {
    const x = towerXs[t]
    out.push(item(cabinet, out.length, 'catPlatform', `塔 ${t + 1} 底座`,
      [platformSize, 30, platformSize], [x, 15, D / 2], [0, 0, 0], 'lightWood',
      'tower.base = [platformSize, 30, platformSize]', { platformSize, x }, platformSize))
    for (let i = 0; i < levels; i++) {
      const y = 30 + i * segH + segH / 2
      out.push(item(cabinet, out.length, 'catPost', `塔 ${t + 1} 剑麻柱 ${i + 1}`,
        [postSize, segH, postSize], [x, y, D / 2], [0, 0, 0], 'oak',
        'post.height = (H - 90) / levels', { H, levels }, segH))
      const size = platformSize * (1 - (i / levels) * 0.1)
      out.push(item(cabinet, out.length, 'catPlatform', `塔 ${t + 1} 平台 ${i + 1}`,
        [size, 26, size], [x, 30 + (i + 1) * segH, D / 2], [0, 0, 0], 'lightWood',
        'platform.y = 30 + (i+1) * segH', { segH, i }, 30 + (i + 1) * segH))
    }
    if (t < houses) {
      const houseH = Math.min(platformSize * 0.9, segH * 0.95)
      out.push(item(cabinet, out.length, 'catHouse', `城堡屋 ${t + 1}`,
        [platformSize * 0.85, houseH, platformSize * 0.85], [x, H - houseH / 2 - 10, D / 2], [0, 0, 0], 'lightWood',
        'house.y = H - houseH/2 - 10', { H, houseH }, H - houseH / 2 - 10))
    }
  }

  for (let i = 0; i < bridges; i++) {
    const x1 = towerXs[i]
    const x2 = towerXs[i + 1]
    const gap = Math.max(60, x2 - x1 - platformSize)
    const y = 30 + segH * Math.max(1, Math.round(levels / 2))
    out.push(item(cabinet, out.length, 'catBridge', `跳桥 ${i + 1}`,
      [gap, 24, platformSize * 0.45], [(x1 + x2) / 2, y, D / 2], [0, 0, 0], 'oak',
      'bridge.length = towerGap - platformSize', { x1, x2, platformSize }, gap))
  }
  if (hammock) {
    out.push(item(cabinet, out.length, 'catHammock', '城堡吊床',
      [dx * 0.9, Math.min(180, segH * 0.55), platformSize * 0.7], [dx / 2, 30 + segH * 0.8, D / 2], [0, 0, 0], 'gray',
      'hammock.width = towerGap * 0.9', { dx }, dx * 0.9))
  }
  out.push(item(cabinet, out.length, 'catLadder', '爬梯',
    [Math.min(220, dx * 0.8), Math.min(H * 0.6, segH * levels), 60], [towerXs[0] - platformSize / 2 - 30, H * 0.32, D - 40], [0, 0, 0], 'oak',
    'ladder.height = min(H*0.6, segH*levels)', { H, segH, levels }, Math.min(H * 0.6, segH * levels)))
  out.push(item(cabinet, out.length, 'catScratcher', '转角猫抓板',
    [Math.min(260, W * 0.3), Math.min(500, H * 0.35), 28], [W - 60, Math.min(500, H * 0.35) / 2 + 10, D - 24], [0, 0, 0], 'oak',
    'scratcher.height = min(500, H*0.35)', { H }, Math.min(500, H * 0.35)))
  return out
}

function metalFrame(cabinet: Cabinet): Hardware[] {
  const { width: W, height: H, depth: D } = cabinet
  const params = cabinet.structure?.params
  const uprights = Math.round(clamp(num(params, 'uprights', 4), 2, 10))
  const levels = Math.round(clamp(num(params, 'levels', 4), 1, 10))
  const postSize = clamp(num(params, 'postSize', 35), 20, 80)
  const shelfDepth = clamp(num(params, 'shelfDepth', 450), 200, Math.max(220, D - 20))
  const mount = String(params?.mount ?? 'both')
  const hanger = num(params, 'hanger', 1) > 0
  const out: Hardware[] = []
  const xs = Array.from({ length: uprights }, (_, i) => (W * (i + 1)) / (uprights + 1))
  const zPost = D - postSize / 2 - 8
  const levelY = (i: number) => 120 + ((H - 220) * (i + 1)) / (levels + 1)

  xs.forEach((x, i) => {
    const type: HardwareType = mount === 'wall' ? 'slottedUpright' : mount === 'ceiling' ? 'floorUpright' : i % 2 === 0 ? 'floorUpright' : 'slottedUpright'
    out.push(item(cabinet, out.length, type, `${type === 'floorUpright' ? '通天立柱' : '壁挂槽轨'} ${i + 1}`,
      [postSize, H - 20, postSize], [x, H / 2, zPost], [0, 0, 0], 'gray',
      'upright.height = H - 20', { H }, H - 20))
  })

  for (let i = 0; i < levels; i++) {
    const y = levelY(i)
    for (let u = 0; u < uprights; u++) {
      out.push(item(cabinet, out.length, 'wallBracket', `固定托臂 ${i + 1}-${u + 1}`,
        [60, 70, shelfDepth * 0.8], [xs[u], y - 20, D - shelfDepth * 0.4 - 10], [0, 0, 0], 'gray',
        'bracket.y = 120 + (H-220)*(i+1)/(levels+1)', { H, levels, i }, y))
      out.push(item(cabinet, out.length, 'shelfBracket', `层板托 ${i + 1}-${u + 1}`,
        [50, 45, 90], [xs[u], y - 12, D - shelfDepth + 50], [0, 0, 0], 'gray',
        'shelfBracket.z = D - shelfDepth + 50', { D, shelfDepth }, D - shelfDepth + 50))
    }
    out.push(item(cabinet, out.length, 'wireShelf', `网格层板 ${i + 1}`,
      [W - postSize * 1.6, 20, shelfDepth], [W / 2, y, D - shelfDepth / 2], [0, 0, 0], 'gray',
      'shelf.width = W - 1.6*postSize', { W, postSize }, W - postSize * 1.6))
  }

  if (hanger && levels > 0) {
    const rodY = levelY(levels - 1) + 260
    const rodLen = Math.max(200, W - postSize * 2 - 40)
    out.push(item(cabinet, out.length, 'hangerRod', '挂衣杆',
      [rodLen, 25, 25], [W / 2, Math.min(H - 60, rodY), D - shelfDepth / 2], [0, 0, 0], 'champagne',
      'rod.length = W - 2*postSize - 40', { W, postSize }, rodLen))
    for (const [i, x] of [postSize + 20, W - postSize - 20].entries()) {
      out.push(item(cabinet, out.length, 'railBracket', `挂衣杆支架 ${i === 0 ? '左' : '右'}`,
        [55, 90, 80], [x, Math.min(H - 60, rodY) - 45, D - shelfDepth / 2], [0, 0, 0], 'gray',
        'railBracket.y = rodY - 45', { rodY }, rodY - 45))
    }
  }
  return out
}

/** 根据结构类型与参数生成五金列表 */
export function generateStructure(cabinet: Cabinet): Hardware[] {
  if (!cabinet.structure || cabinet.structure.type === 'none') return []
  switch (cabinet.structure.type) {
    case 'catTree': return catTree(cabinet)
    case 'catCastle': return catCastle(cabinet)
    case 'metalFrame': return metalFrame(cabinet)
    default: return []
  }
}
