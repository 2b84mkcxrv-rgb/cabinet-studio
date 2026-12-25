import * as THREE from 'three'
import type { Material } from '../types'

const textureCache = new Map<string, THREE.CanvasTexture>()
const customTextures = new Map<string, THREE.Texture>()

function customTexture(material: Material): THREE.Texture | undefined {
  if (!material.textureData) return undefined
  const key = `${material.id}|${material.textureData.length}|${material.textureData.slice(0, 48)}`
  const cached = customTextures.get(key)
  if (cached) return cached
  const tex = new THREE.TextureLoader().load(material.textureData)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  customTextures.set(key, tex)
  return tex
}

/** 可复现的伪随机数（纹理细节每次生成一致，避免重绘闪烁） */
function seeded(seedText: string): () => number {
  let h = 2166136261
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function rgba(hex: string, alpha: number): string {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return `rgba(128,128,128,${alpha})`
  const n = parseInt(h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

function woodTexture(ctx: CanvasRenderingContext2D, color: string, color2: string) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 70; i++) {
    const y = (i / 70) * 256 + Math.sin(i * 1.7) * 3
    ctx.strokeStyle = i % 3 === 0 ? color2 : color
    ctx.globalAlpha = 0.1 + (i % 4) * 0.04
    ctx.lineWidth = 0.6 + (i % 5) * 0.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    for (let x = 0; x <= 256; x += 12) ctx.lineTo(x, y + Math.sin(x * 0.035 + i * 0.9) * 2.5)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

function fabricTexture(ctx: CanvasRenderingContext2D, color: string, color2: string, rand: () => number) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 256)
  // 经纬交织：横竖细线 + 随机纱线粗细
  for (let y = 0; y < 256; y += 4) {
    ctx.strokeStyle = rgba(color2, 0.42)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, y + 1)
    ctx.lineTo(256, y + 1)
    ctx.stroke()
    ctx.strokeStyle = rgba('#ffffff', 0.1)
    ctx.beginPath()
    ctx.moveTo(0, y + 2.5)
    ctx.lineTo(256, y + 2.5)
    ctx.stroke()
  }
  for (let x = 0; x < 256; x += 4) {
    ctx.strokeStyle = rgba(color2, 0.35)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x + 1, 0)
    ctx.lineTo(x + 1, 256)
    ctx.stroke()
    ctx.strokeStyle = rgba('#ffffff', 0.08)
    ctx.beginPath()
    ctx.moveTo(x + 2.5, 0)
    ctx.lineTo(x + 2.5, 256)
    ctx.stroke()
  }
  for (let i = 0; i < 900; i++) {
    const x = rand() * 256
    const y = rand() * 256
    ctx.fillStyle = rand() > 0.5 ? rgba(color2, 0.3) : rgba('#ffffff', 0.12)
    ctx.fillRect(x, y, 1.4, 1.4)
  }
}

function leatherTexture(ctx: CanvasRenderingContext2D, color: string, color2: string, rand: () => number) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 256)
  // 荔枝纹颗粒
  for (let i = 0; i < 1400; i++) {
    const x = rand() * 256
    const y = rand() * 256
    const r = 0.8 + rand() * 1.8
    ctx.fillStyle = rgba(color2, 0.2 + rand() * 0.28)
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    if (i % 5 === 0) {
      ctx.fillStyle = rgba('#ffffff', 0.08)
      ctx.beginPath()
      ctx.arc(x - 0.8, y - 0.8, r * 0.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  // 自然折痕
  for (let i = 0; i < 9; i++) {
    ctx.strokeStyle = rgba(color2, 0.3)
    ctx.lineWidth = 0.8 + rand()
    ctx.beginPath()
    const x = rand() * 256, y = rand() * 256
    ctx.moveTo(x, y)
    ctx.bezierCurveTo(x + rand() * 60 - 30, y + rand() * 60 - 30, x + rand() * 80 - 40, y + rand() * 80 - 40, x + rand() * 90 - 45, y + rand() * 90 - 45)
    ctx.stroke()
  }
}

function marbleTexture(ctx: CanvasRenderingContext2D, color: string, color2: string, rand: () => number) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 256)
  // 柔和云雾
  for (let i = 0; i < 14; i++) {
    const x = rand() * 256, y = rand() * 256, r = 30 + rand() * 70
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, rgba(color2, 0.12))
    g.addColorStop(1, rgba(color2, 0))
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // 大理石脉络
  for (let i = 0; i < 12; i++) {
    let x = rand() * 256 - 40
    let y = rand() * 256
    ctx.strokeStyle = rgba(i % 3 === 0 ? '#ffffff' : color2, i % 3 === 0 ? 0.4 : 0.50)
    ctx.lineWidth = i % 4 === 0 ? 2 : 0.8 + rand()
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let s = 0; s < 10; s++) {
      const nx = x + 26 + rand() * 22
      const ny = y + (rand() - 0.5) * 52
      ctx.quadraticCurveTo(x + 18, y + (rand() - 0.5) * 30, nx, ny)
      x = nx
      y = ny
    }
    ctx.stroke()
  }
}

function metalTexture(ctx: CanvasRenderingContext2D, color: string, color2: string, rand: () => number) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 256)
  // 横向拉丝
  for (let y = 0; y < 256; y++) {
    const light = rand()
    ctx.fillStyle = light > 0.55 ? rgba('#ffffff', (light - 0.55) * 0.42) : rgba(color2, (0.55 - light) * 0.75)
    ctx.fillRect(0, y, 256, 1)
  }
  for (let i = 0; i < 26; i++) {
    const y = rand() * 256
    ctx.strokeStyle = rgba(i % 3 === 0 ? '#ffffff' : color2, 0.28)
    ctx.lineWidth = 0.6 + rand()
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(256, y + (rand() - 0.5) * 2)
    ctx.stroke()
  }
  // 金属拉丝高光
  const g = ctx.createLinearGradient(0, 0, 256, 256)
  g.addColorStop(0, rgba('#ffffff', 0.28))
  g.addColorStop(0.45, rgba('#ffffff', 0.02))
  g.addColorStop(0.7, rgba('#ffffff', 0.18))
  g.addColorStop(1, rgba('#000000', 0.08))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 256, 256)
}

function rattanTexture(ctx: CanvasRenderingContext2D, color: string, color2: string) {
  ctx.fillStyle = color2
  ctx.fillRect(0, 0, 256, 256)
  const cell = 32
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const horizontal = (gx + gy) % 2 === 0
      const x = gx * cell + 2
      const y = gy * cell + 2
      const w = cell - 4
      const h = cell - 4
      const g = horizontal
        ? ctx.createLinearGradient(0, y, 0, y + h)
        : ctx.createLinearGradient(x, 0, x + w, 0)
      g.addColorStop(0, color2)
      g.addColorStop(0.5, color)
      g.addColorStop(1, color2)
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.roundRect ? ctx.roundRect(x, y, w, h, 7) : ctx.rect(x, y, w, h)
      ctx.fill()
      ctx.strokeStyle = rgba('#000000', 0.28)
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.strokeStyle = rgba('#ffffff', 0.22)
      ctx.lineWidth = 0.8
      if (horizontal) {
        ctx.beginPath(); ctx.moveTo(x + 4, y + h * 0.35); ctx.lineTo(x + w - 4, y + h * 0.35); ctx.stroke()
      } else {
        ctx.beginPath(); ctx.moveTo(x + w * 0.35, y + 4); ctx.lineTo(x + w * 0.35, y + h - 4); ctx.stroke()
      }
    }
  }
}

function patternTexture(material: Material): THREE.CanvasTexture | undefined {
  if (material.type === 'solid' || material.type === 'glass' || material.type === 'texture') return undefined
  const color2 = material.color2 ?? material.color
  const key = `${material.type}|${material.id}|${material.color}|${color2}`
  const cached = textureCache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  const rand = seeded(key)
  switch (material.type) {
    case 'wood': woodTexture(ctx, material.color, color2); break
    case 'fabric': fabricTexture(ctx, material.color, color2, rand); break
    case 'leather': leatherTexture(ctx, material.color, color2, rand); break
    case 'marble': marbleTexture(ctx, material.color, color2, rand); break
    case 'metal': metalTexture(ctx, material.color, color2, rand); break
    case 'rattan': rattanTexture(ctx, material.color, color2); break
    default: ctx.fillStyle = material.color; ctx.fillRect(0, 0, 256, 256)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  textureCache.set(key, tex)
  return tex
}

/**
 * 纯色 / 玻璃的贴图：始终让材质带一张贴图，这样在「纯色 ↔ 木纹 ↔ 布艺 ↔ 图片纹理」间切换时
 * 着色器程序（是否采样贴图）保持不变，不会出现切到木纹/布艺后 3D 仍显示白色或旧纯色的问题。
 */
function solidTexture(color: string): THREE.CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined
  const key = `solid|${color}`
  const cached = textureCache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 4, 4)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  textureCache.set(key, tex)
  return tex
}

/** 每种材质对应的贴图：图片纹理 → 程序化纹理 → 纯色贴图 */
export function surfaceTexture(material: Material): THREE.Texture | undefined {
  if (material.type === 'texture') {
    const custom = customTexture(material)
    if (custom) return custom
  } else if (material.type !== 'solid' && material.type !== 'glass') {
    const pattern = patternTexture(material)
    if (pattern) return pattern
  }
  return solidTexture(material.color)
}

export interface ThreeMaterialProps {
  color: string
  roughness: number
  metalness: number
  transparent: boolean
  opacity: number
  map?: THREE.Texture
  side?: THREE.Side
  wireframe?: boolean
}

/**
 * 材质在 3D 中的基色：
 * 程序化纹理 / 图片纹理里已经画好了材质颜色，Three.js 会把「贴图颜色 × 基色」相乘，
 * 若基色仍用材质颜色会让 3D 成品比色卡和 2D 图纸暗一大截（颜色会被平方），
 * 所以有贴图时基色必须用白色，贴图颜色才能原样显示。
 */
export function baseColorFor(material: Pick<Material, 'color'>, hasMap: boolean): string {
  return hasMap ? '#ffffff' : material.color
}

export function materialProps(material: Material | undefined, wireframe = false): ThreeMaterialProps {
  const m: Material = material ?? { id: 'fallback', name: '默认', color: '#cccccc', roughness: 0.6, metalness: 0, opacity: 1, type: 'solid' }
  const map = surfaceTexture(m)
  return {
    color: baseColorFor(m, !!map),
    roughness: m.roughness,
    metalness: m.metalness,
    transparent: m.opacity < 1,
    opacity: m.opacity,
    map,
    side: THREE.DoubleSide,
    wireframe,
  }
}

/**
 * 由二维轮廓生成真实挤出几何（米制）。
 * axis='z'：轮廓在 (x, y) 平面，沿 Z 挤出（门板/立板正面轮廓）；
 * axis='y'：轮廓在 (x, z) 平面，沿 Y 挤出（异形顶底板/弧形立板平面轮廓）；
 * axis='x'：轮廓在 (-z, y) 平面，沿 X 挤出（斜顶板侧剖面/沿宽度挤出的异形板）。
 */
export function makeExtrudeGeometry(
  points: Array<[number, number]>,
  thickness: number,
  axis: 'x' | 'y' | 'z' = 'z',
  holes?: Array<Array<[number, number]>>,
): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  if (points.length > 0) {
    shape.moveTo(points[0][0] / 1000, points[0][1] / 1000)
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0] / 1000, points[i][1] / 1000)
    shape.closePath()
  }
  // 开口 / 镂空孔洞：与外形同坐标系（mm），Three.Shape 挤出时自动挖空
  for (const hole of holes ?? []) {
    if (hole.length < 3) continue
    const path = new THREE.Path()
    path.moveTo(hole[0][0] / 1000, hole[0][1] / 1000)
    for (let i = 1; i < hole.length; i++) path.lineTo(hole[i][0] / 1000, hole[i][1] / 1000)
    path.closePath()
    shape.holes.push(path)
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness / 1000, bevelEnabled: false })
  if (axis === 'y') geo.rotateX(-Math.PI / 2)
  else if (axis === 'x') geo.rotateY(Math.PI / 2)
  geo.center()
  geo.computeVertexNormals()
  return geo
}
