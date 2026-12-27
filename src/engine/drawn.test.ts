import { describe, expect, it } from 'vitest'
import { CATALOG } from '../data/catalog'
import { createCabinet } from '../data/factory'
import { calculateCabinet } from './calc'
import { buildDrawnHardware, classifyDrawnStroke, scaleDrawn, type DrawnMode } from './drawn'
import type { Cabinet, DrawnStructure, DrawnUnit, Vec2 } from '../types'

function baseCab(mode: DrawnMode, drawn: Partial<DrawnStructure>): Cabinet {
  const cat = CATALOG.find((c) => c.category === (mode === 'metal' ? 'metalWardrobe' : 'catTree'))!
  const base = createCabinet(cat)
  return {
    ...base,
    width: 1800, height: 2400, depth: 600,
    panels: [], doors: [], drawers: [], hardware: [], annotations: [], removedIds: [],
    drawn: { mode, width: 1800, height: 2400, depth: 600, units: [], ...drawn },
  }
}

const U = (id: string, kind: DrawnUnit['kind'], x1: number, y1: number, x2: number, y2: number): DrawnUnit => ({ id, kind, x1, y1, x2, y2 })

function circlePts(cx: number, cy: number, r: number, n = 36): Vec2[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * Math.PI * 2
    return [cx + Math.cos(t) * r, cy + Math.sin(t) * r] as Vec2
  })
}

function arcPts(cx: number, cy: number, r: number, a0: number, a1: number, n = 24): Vec2[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + ((a1 - a0) * i) / n
    return [cx + Math.cos(t) * r, cy + Math.sin(t) * r] as Vec2
  })
}

describe('手绘笔触识别（金属置衣区 / 猫爬架）', () => {
  it('金属架：竖线→立柱、横线→网格层板、挂衣杆画笔→挂衣杆', () => {
    const v = classifyDrawnStroke('metal', 'auto', [[400, 100], [402, 800], [398, 1500], [401, 2300]], 1800, 2400)
    expect(v.ok).toBe(true)
    expect(v.unit?.kind).toBe('upright')
    expect(v.unit?.y1).toBe(100)
    expect(v.unit?.y2).toBe(2300)
    const h = classifyDrawnStroke('metal', 'auto', [[200, 1200], [700, 1204], [1400, 1198], [1600, 1202]], 1800, 2400)
    expect(h.ok).toBe(true)
    expect(h.unit).toMatchObject({ kind: 'shelf', x1: 200, x2: 1600 })
    const rod = classifyDrawnStroke('metal', 'rod', [[250, 1900], [700, 1905], [1500, 1898]], 1800, 2400)
    expect(rod.ok).toBe(true)
    expect(rod.unit).toMatchObject({ kind: 'rod', x1: 250, x2: 1500 })
    expect(rod.unit?.y1).toBe(rod.unit?.y2)
  })

  it('金属架：斜线 / 圆 / 过短笔触不静默生成，给出明确提示', () => {
    const diag = classifyDrawnStroke('metal', 'auto', [[100, 100], [500, 500], [900, 900]], 1800, 2400)
    expect(diag.ok).toBe(false)
    expect(diag.unit).toBeUndefined()
    expect(diag.message).toContain('竖直')
    const circ = classifyDrawnStroke('metal', 'auto', circlePts(900, 1200, 200), 1800, 2400)
    expect(circ.ok).toBe(false)
    expect(circ.recKind).toBe('circle')
    expect(circ.message).toContain('竖线')
    const short = classifyDrawnStroke('metal', 'upright', [[300, 100], [300, 160]], 1800, 2400)
    expect(short.ok).toBe(false)
    expect(short.message).toContain('太短')
    const noise = classifyDrawnStroke('metal', 'auto', [[900, 900], [950, 860], [980, 930], [1010, 900], [1040, 870]], 1800, 2400)
    expect(noise.ok).toBe(false)
  })

  it('猫爬架：竖线→剑麻柱、横线→跳台、整圆→猫窝、斜线→爬梯、圆弧→吊床', () => {
    const post = classifyDrawnStroke('cat', 'auto', [[300, 20], [303, 900], [298, 1900]], 1200, 2200)
    expect(post.ok).toBe(true)
    expect(post.unit?.kind).toBe('post')
    const plat = classifyDrawnStroke('cat', 'auto', [[200, 800], [500, 804], [800, 798]], 1200, 2200)
    expect(plat.unit).toMatchObject({ kind: 'platform', x1: 200, x2: 800 })
    const house = classifyDrawnStroke('cat', 'auto', circlePts(600, 1000, 160), 1200, 2200)
    expect(house.ok).toBe(true)
    expect(house.recKind).toBe('circle')
    expect(house.unit?.kind).toBe('house')
    expect(house.unit!.x2 - house.unit!.x1).toBeGreaterThan(280)
    const ladder = classifyDrawnStroke('cat', 'auto', [[400, 100], [490, 280], [580, 460], [700, 700]], 1200, 2200)
    expect(ladder.ok).toBe(true)
    expect(ladder.unit?.kind).toBe('ladder')
    const hammock = classifyDrawnStroke('cat', 'auto', arcPts(600, 1400, 380, Math.PI * 1.1, Math.PI * 1.6), 1200, 2200)
    expect(hammock.recKind).toBe('arc')
    expect(hammock.ok).toBe(true)
    expect(hammock.unit?.kind).toBe('hammock')
  })

  it('指定画笔：猫窝按框、跳桥/吊床按横线、爬梯按斜率', () => {
    const box = classifyDrawnStroke('cat', 'house', [[400, 900], [500, 1000], [650, 1180]], 1200, 2200)
    expect(box.ok).toBe(true)
    expect(box.unit).toMatchObject({ kind: 'house', x1: 400, y1: 900, x2: 650, y2: 1180 })
    const bridge = classifyDrawnStroke('cat', 'bridge', [[100, 1500], [700, 1502]], 1200, 2200)
    expect(bridge.unit).toMatchObject({ kind: 'bridge', x1: 100, x2: 700 })
    const small = classifyDrawnStroke('cat', 'house', [[100, 100], [160, 160]], 1200, 2200)
    expect(small.ok).toBe(false)
    expect(small.message).toContain('太小')
  })
})

describe('手绘结构生成真实五金', () => {
  it('金属置衣区：立柱 / 层板 / 挂衣杆 + 自动托臂与两端支架', () => {
    const drawn: Partial<DrawnStructure> = {
      postSize: 35, shelfDepth: 450,
      units: [
        U('u1', 'upright', 300, 0, 300, 2400),
        U('u2', 'upright', 1500, 0, 1500, 2400),
        U('s1', 'shelf', 200, 1200, 1600, 1200),
        U('r1', 'rod', 250, 1900, 1550, 1900),
      ],
    }
    const cab = baseCab('metal', drawn)
    const hw = buildDrawnHardware(cab)
    const byType = (t: string) => hw.filter((h) => h.type === t)
    expect(byType('floorUpright')).toHaveLength(2)
    expect(byType('wireShelf')).toHaveLength(1)
    expect(byType('shelfBracket')).toHaveLength(2)
    expect(byType('wallBracket')).toHaveLength(2)
    expect(byType('hangerRod')).toHaveLength(1)
    expect(byType('railBracket')).toHaveLength(2)

    const up = byType('floorUpright')[0]
    expect(up.size[0]).toBe(35)
    expect(up.size[1]).toBe(2400)
    expect(up.position[1]).toBe(1200)
    expect(up.position[0]).toBe(300)
    const shelf = byType('wireShelf')[0]
    expect(shelf.size[0]).toBe(1400)
    expect(shelf.size[2]).toBe(450)
    expect(shelf.position[1]).toBe(1200)
    expect(shelf.position[2]).toBe(375)
    // 托臂自动匹配到两根立柱
    expect(byType('shelfBracket').map((h) => h.position[0]).sort((a, b) => a - b)).toEqual([300, 1500])
    const rod = byType('hangerRod')[0]
    expect(rod.size[0]).toBe(1300)
    expect(rod.position[1]).toBe(1900)
    expect(byType('railBracket')).toHaveLength(2)
  })

  it('金属架：层板不在立柱范围内时托臂自动配在层板两端；悬空竖线为壁挂槽轨', () => {
    const cab = baseCab('metal', {
      units: [
        U('u1', 'upright', 200, 1200, 200, 2300),
        U('s1', 'shelf', 500, 1400, 1100, 1400),
      ],
    })
    const hw = buildDrawnHardware(cab)
    expect(hw.find((h) => h.type === 'slottedUpright')?.name).toContain('壁挂槽轨')
    const bs = hw.filter((h) => h.type === 'shelfBracket').map((h) => h.position[0])
    expect(bs).toEqual([550, 1050])
  })

  it('猫爬架：剑麻柱落地自动配底座 + 跳台 / 猫窝 / 爬梯 / 吊床', () => {
    const cab = baseCab('cat', {
      postSize: 80, platformSize: 420,
      units: [
        U('p1', 'post', 300, 0, 300, 2000),
        U('p2', 'post', 900, 0, 900, 1600),
        U('pl1', 'platform', 250, 800, 950, 800),
        U('h1', 'house', 500, 1700, 740, 1940),
        U('l1', 'ladder', 1000, 100, 1150, 900),
        U('hm1', 'hammock', 200, 1400, 800, 1400),
        U('b1', 'bridge', 400, 1100, 900, 1100),
      ],
    })
    const hw = buildDrawnHardware(cab)
    const byType = (t: string) => hw.filter((h) => h.type === t)
    expect(byType('catPost')).toHaveLength(2)
    expect(byType('catPlatform')).toHaveLength(3) // 1 个手绘跳台 + 2 个落地底座
    expect(byType('catPlatform').filter((h) => h.name.includes('底座'))).toHaveLength(2)
    expect(byType('catHouse')).toHaveLength(1)
    expect(byType('catLadder')).toHaveLength(1)
    expect(byType('catHammock')).toHaveLength(1)
    expect(byType('catBridge')).toHaveLength(1)
    const post = byType('catPost')[0]
    expect(post.size).toEqual([80, 2000, 80])
    expect(post.position[1]).toBe(1000)
    const plat = byType('catPlatform').find((h) => h.name === '跳台 1')!
    expect(plat.size[0]).toBe(700)
    expect(plat.size[2]).toBe(420)
    expect(plat.position[1]).toBe(800)
    const ladder = byType('catLadder')[0]
    expect(ladder.size[1]).toBe(800)
    expect(ladder.rotation[2]).toBeLessThan(0) // 向右上倾斜
    const house = byType('catHouse')[0]
    expect(house.size[0]).toBe(240)
    expect(house.size[1]).toBe(240)
  })

  it('calculateCabinet：手绘结构重算保留手动拖动/改尺寸、遵守删除记录并保留手动五金', () => {
    const drawn: Partial<DrawnStructure> = {
      postSize: 35, shelfDepth: 450,
      units: [
        U('u1', 'upright', 300, 0, 300, 2400),
        U('s1', 'shelf', 200, 1200, 1600, 1200),
        U('r1', 'rod', 250, 1900, 1550, 1900),
      ],
    }
    const c0 = calculateCabinet(baseCab('metal', drawn))
    const shelf = c0.hardware.find((h) => h.type === 'wireShelf')!
    const bracket = c0.hardware.find((h) => h.type === 'shelfBracket')!
    const movedShelf = { ...shelf, position: [900, 1350, 400] as [number, number, number], size: [500, 22, 300] as [number, number, number], customized: true }
    const manual = { ...bracket, id: 'manual-hw-1', type: 'wallBasket' as const, name: '墙上置物篮' }
    const c1 = calculateCabinet({
      ...c0,
      hardware: [...c0.hardware.map((h) => (h.id === shelf.id ? movedShelf : h)), manual],
      removedIds: [bracket.id],
    })
    const s1 = c1.hardware.find((h) => h.id === shelf.id)!
    expect(s1.position).toEqual([900, 1350, 400])
    expect(s1.size).toEqual([500, 22, 300])
    expect(s1.customized).toBe(true)
    expect(c1.hardware.some((h) => h.id === bracket.id)).toBe(false)
    expect(c1.hardware.some((h) => h.id === 'manual-hw-1')).toBe(true)

    // 重新编辑笔触：删掉挂衣杆、加一块层板 → 挂衣杆及其支架消失，新层板生成
    const c2 = calculateCabinet({
      ...c1,
      drawn: {
        ...c1.drawn!,
        units: [
          U('u1', 'upright', 300, 0, 300, 2400),
          U('s1', 'shelf', 200, 1200, 1600, 1200),
          U('s2', 'shelf', 200, 800, 1600, 800),
        ],
      },
      removedIds: [],
    })
    expect(c2.hardware.some((h) => h.type === 'hangerRod')).toBe(false)
    expect(c2.hardware.filter((h) => h.type === 'wireShelf')).toHaveLength(2)
    // 原层板仍是用户改过的尺寸
    expect(c2.hardware.find((h) => h.id === shelf.id)?.size).toEqual([500, 22, 300])
    // 被删除的托臂在重新保存后恢复
    expect(c2.hardware.some((h) => h.id === bracket.id)).toBe(true)
  })

  it('手绘结构柜体没有规则板件 / 门板，只由笔触部件组成', () => {
    const cab = calculateCabinet(baseCab('cat', {
      units: [U('p1', 'post', 300, 0, 300, 1800), U('pl1', 'platform', 200, 900, 800, 900)],
    }))
    expect(cab.panels).toHaveLength(0)
    expect(cab.doors).toHaveLength(0)
    expect(cab.hardware.every((h) => h.id.startsWith(`${cab.id}-drawn-`))).toBe(true)
  })

describe('手绘结构 · 整柜缩放 scaleDrawn', () => {
  it('按比例缩放全部笔触部件坐标并保持截面参数', () => {
    const d: DrawnStructure = {
      mode: 'metal', width: 1800, height: 2400, depth: 600, postSize: 35, shelfDepth: 450,
      units: [U('u1', 'upright', 300, 0, 300, 2200), U('s1', 'shelf', 200, 1000, 1500, 1000)],
    }
    const s = scaleDrawn(d, 900, 1200, 400)
    expect(s.width).toBe(900)
    expect(s.height).toBe(1200)
    expect(s.depth).toBe(400)
    expect(s.postSize).toBe(35)
    expect(s.shelfDepth).toBe(450)
    expect(s.units[0]).toMatchObject({ x1: 150, x2: 150, y1: 0, y2: 1100 })
    expect(s.units[1]).toMatchObject({ x1: 100, x2: 750, y1: 500, y2: 500 })
  })

  it('缩放后的手绘柜体重算生成匹配新尺寸的真实五金', () => {
    const cab = baseCab('metal', { units: [U('u1', 'upright', 300, 0, 300, 2200), U('s1', 'shelf', 200, 1000, 1500, 1000)] })
    const scaled = { ...cab, width: 900, height: 1200, depth: 400, drawn: scaleDrawn(cab.drawn!, 900, 1200, 400) }
    const out = calculateCabinet(scaled)
    expect(out.hardware.some((h) => h.type === 'floorUpright')).toBe(true)
    const post = out.hardware.find((h) => h.type === 'floorUpright')!
    expect(post.size[1]).toBeCloseTo(1100, 0)
    expect(post.position[1]).toBeCloseTo(550, 0)
    const shelf = out.hardware.find((h) => h.type === 'wireShelf')!
    expect(shelf.position[1]).toBeCloseTo(500, 1)
    expect(shelf.size[0]).toBeLessThan(900)
  })
})
})
