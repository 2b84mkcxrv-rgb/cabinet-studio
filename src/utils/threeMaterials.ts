import * as THREE from 'three'
import type { Material } from '../types'

const textureCache = new Map<string, THREE.CanvasTexture>()

const customTextures = new Map<string, THREE.Texture>()

function customTexture(material: Material): THREE.Texture | undefined {
  if (!material.textureData) return undefined
  const cached = customTextures.get(material.id)
  if (cached) return cached
  const tex = new THREE.TextureLoader().load(material.textureData)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  customTextures.set(material.id, tex)
  return tex
}

function woodTexture(material: Material): THREE.CanvasTexture {
  const key = `${material.id}-${material.color}-${material.color2}`
  const cached = textureCache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = material.color
  ctx.fillRect(0, 0, 256, 256)
  const grain = material.color2 ?? material.color
  for (let i = 0; i < 70; i++) {
    const y = (i / 70) * 256 + Math.sin(i * 1.7) * 3
    ctx.strokeStyle = i % 3 === 0 ? grain : material.color
    ctx.globalAlpha = 0.08 + (i % 4) * 0.035
    ctx.lineWidth = 0.6 + (i % 5) * 0.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    for (let x = 0; x <= 256; x += 12) {
      ctx.lineTo(x, y + Math.sin(x * 0.035 + i * 0.9) * 2.5)
    }
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  textureCache.set(key, tex)
  return tex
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

export function materialProps(material: Material | undefined, wireframe = false): ThreeMaterialProps {
  const m = material ?? { color: '#cccccc', roughness: 0.6, metalness: 0, opacity: 1, type: 'solid' as const }
  return {
    color: m.color,
    roughness: m.roughness,
    metalness: m.metalness,
    transparent: m.opacity < 1,
    opacity: m.opacity,
    map: m.type === 'texture' ? customTexture(m) : m.type === 'wood' ? woodTexture(m) : undefined,
    side: THREE.DoubleSide,
    wireframe,
  }
}

export function makeExtrudeGeometry(points: Array<[number, number]>, thickness: number, axis: 'z' | 'y'): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  if (points.length > 0) {
    shape.moveTo(points[0][0] / 1000, points[0][1] / 1000)
    for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0] / 1000, points[i][1] / 1000)
    shape.closePath()
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness / 1000, bevelEnabled: false })
  if (axis === 'y') geo.rotateX(-Math.PI / 2)
  geo.center()
  geo.computeVertexNormals()
  return geo
}
