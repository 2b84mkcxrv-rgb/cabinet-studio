import { describe, expect, it } from 'vitest'
import { COLOR_SWATCHES, DEFAULT_MATERIALS, MATERIAL_TYPE_LABELS, defaultSurface, needsSecondColor } from '../data/materials'
import { hexToRgba, materialSwatchStyle, shadeColor, toColorInput } from './materialSwatch'
import { baseColorFor } from './threeMaterials'
import type { MaterialType } from '../types'

describe('材质库与自定义颜色纹理工具', () => {
  it('默认材质数量充足、id 唯一且字段完整', () => {
    expect(DEFAULT_MATERIALS.length).toBeGreaterThanOrEqual(20)
    const ids = new Set(DEFAULT_MATERIALS.map((m) => m.id))
    expect(ids.size).toBe(DEFAULT_MATERIALS.length)
    for (const m of DEFAULT_MATERIALS) {
      expect(m.name.length).toBeGreaterThan(0)
      expect(m.color).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(m.roughness).toBeGreaterThanOrEqual(0)
      expect(m.roughness).toBeLessThanOrEqual(1)
      expect(m.opacity).toBeGreaterThan(0)
      expect(m.opacity).toBeLessThanOrEqual(1)
      if (needsSecondColor(m.type)) expect(m.color2).toMatch(/^#[0-9a-fA-F]{6}$/)
    }
  })

  it('涵盖所有表面类型并有中文标签与默认质感', () => {
    const types = new Set(DEFAULT_MATERIALS.map((m) => m.type))
    for (const t of ['solid', 'wood', 'fabric', 'leather', 'marble', 'metal', 'rattan', 'glass'] as MaterialType[]) {
      expect(types.has(t)).toBe(true)
      expect(MATERIAL_TYPE_LABELS[t].length).toBeGreaterThan(0)
      const surface = defaultSurface(t)
      expect(surface.roughness).toBeGreaterThanOrEqual(0)
      expect(surface.roughness).toBeLessThanOrEqual(1)
      expect(surface.opacity).toBeGreaterThan(0)
    }
    expect(MATERIAL_TYPE_LABELS.texture).toBe('图片纹理')
  })

  it('颜色盘提供多种配色且色值合法', () => {
    expect(COLOR_SWATCHES.length).toBeGreaterThanOrEqual(18)
    for (const c of COLOR_SWATCHES) {
      expect(c.name.length).toBeGreaterThan(0)
      expect(c.color).toMatch(/^#[0-9a-fA-F]{6}$/)
      if (c.color2) expect(c.color2).toMatch(/^#[0-9a-fA-F]{6}$/)
    }
    expect(COLOR_SWATCHES.some((c) => c.name === '雾霾蓝')).toBe(true)
  })

  it('色块样式按纹理类型生成不同背景', () => {
    const wood = materialSwatchStyle(DEFAULT_MATERIALS.find((m) => m.id === 'oak')!)
    const marble = materialSwatchStyle(DEFAULT_MATERIALS.find((m) => m.id === 'marbleWhite')!)
    const solid = materialSwatchStyle(DEFAULT_MATERIALS.find((m) => m.id === 'white')!)
    expect(String(wood.backgroundImage)).toContain('linear-gradient')
    expect(String(marble.backgroundImage)).toContain('linear-gradient')
    expect(solid.backgroundImage).toBeUndefined()
    expect(solid.backgroundColor).toBe('#f2f0ea')
    const customTexture = materialSwatchStyle({ ...DEFAULT_MATERIALS[0], id: 't', type: 'texture', textureData: 'data:image/png;base64,xx' })
    expect(String(customTexture.backgroundImage)).toContain('data:image/png')
  })

  it('3D 材质带纹理贴图时基色为白色，避免颜色被重复相乘', () => {
    expect(baseColorFor({ color: '#6b4a32' }, true)).toBe('#ffffff')
    expect(baseColorFor({ color: '#6b4a32' }, false)).toBe('#6b4a32')
  })

  it('颜色工具能规范输入并调亮调暗', () => {
    expect(toColorInput('#abc')).toBe('#aabbcc')
    expect(toColorInput('not-a-color', '#123456')).toBe('#123456')
    expect(shadeColor('#808080', -0.5)).toBe('#404040')
    expect(shadeColor('#000000', 1)).toBe('#ffffff')
    expect(hexToRgba('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)')
  })
})
