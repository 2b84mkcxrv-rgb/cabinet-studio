import type { Material } from '../types'

export const DEFAULT_MATERIALS: Material[] = [
  { id: 'white', name: '暖白', type: 'solid', color: '#f2f0ea', roughness: 0.55, metalness: 0, opacity: 1 },
  { id: 'gray', name: '哑光灰', type: 'solid', color: '#a8a9a7', roughness: 0.8, metalness: 0, opacity: 1 },
  { id: 'black', name: '雅黑', type: 'solid', color: '#26282b', roughness: 0.45, metalness: 0.05, opacity: 1 },
  { id: 'oak', name: '橡木', type: 'wood', color: '#c9a276', color2: '#a97f52', roughness: 0.68, metalness: 0, opacity: 1 },
  { id: 'walnut', name: '胡桃木', type: 'wood', color: '#6b4a32', color2: '#4a3020', roughness: 0.62, metalness: 0, opacity: 1 },
  { id: 'lightWood', name: '浅木色', type: 'wood', color: '#dcc19a', color2: '#c7a778', roughness: 0.7, metalness: 0, opacity: 1 },
  { id: 'darkWood', name: '深木色', type: 'wood', color: '#5a3d2b', color2: '#3d281c', roughness: 0.65, metalness: 0, opacity: 1 },
  { id: 'matte', name: '哑光白', type: 'solid', color: '#e8e8e6', roughness: 0.95, metalness: 0, opacity: 1 },
  { id: 'gloss', name: '亮光白', type: 'solid', color: '#ffffff', roughness: 0.08, metalness: 0.05, opacity: 1 },
  { id: 'glass', name: '长虹玻璃', type: 'glass', color: '#cfe4e8', roughness: 0.05, metalness: 0.1, opacity: 0.42 },
  { id: 'champagne', name: '香槟金', type: 'solid', color: '#c6b08c', roughness: 0.3, metalness: 0.7, opacity: 1 },
  { id: 'green', name: '墨绿', type: 'solid', color: '#3d5a4c', roughness: 0.6, metalness: 0, opacity: 1 },
]

export function findMaterial(materials: Material[], id: string): Material {
  return materials.find((m) => m.id === id) ?? DEFAULT_MATERIALS[0]
}
