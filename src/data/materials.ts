import type { Material, MaterialType } from '../types'

/** 材质表面类型（决定 3D 中生成的纹理） */
export const MATERIAL_TYPE_LABELS: Record<MaterialType, string> = {
  solid: '纯色',
  wood: '木纹',
  fabric: '布纹',
  leather: '皮革',
  marble: '大理石',
  metal: '拉丝金属',
  rattan: '藤编',
  glass: '玻璃',
  texture: '图片纹理',
}

/** 需要第二个颜色（纹理色）的材质类型 */
export function needsSecondColor(type: MaterialType): boolean {
  return ['wood', 'fabric', 'leather', 'marble', 'metal', 'rattan'].includes(type)
}

/** 新建材质时的默认物理参数 */
export function defaultSurface(type: MaterialType): Pick<Material, 'roughness' | 'metalness' | 'opacity'> {
  switch (type) {
    case 'glass': return { roughness: 0.05, metalness: 0.1, opacity: 0.42 }
    case 'metal': return { roughness: 0.3, metalness: 0.75, opacity: 1 }
    case 'marble': return { roughness: 0.32, metalness: 0, opacity: 1 }
    case 'fabric': return { roughness: 0.92, metalness: 0, opacity: 1 }
    case 'leather': return { roughness: 0.58, metalness: 0, opacity: 1 }
    case 'rattan': return { roughness: 0.85, metalness: 0, opacity: 1 }
    case 'wood': return { roughness: 0.68, metalness: 0, opacity: 1 }
    case 'texture': return { roughness: 0.7, metalness: 0, opacity: 1 }
    default: return { roughness: 0.55, metalness: 0, opacity: 1 }
  }
}

/** 常用颜色盘：点一下即可把主色（木纹等同时把纹理色）套到当前材质上 */
export const COLOR_SWATCHES: Array<{ name: string; color: string; color2?: string }> = [
  { name: '奶白', color: '#f4f1ea' },
  { name: '象牙白', color: '#ece4d2' },
  { name: '浅灰', color: '#cfd2d5' },
  { name: '暖灰', color: '#a8a9a7' },
  { name: '炭灰', color: '#5a5e63' },
  { name: '雅黑', color: '#26282b' },
  { name: '米灰', color: '#d8cdbb', color2: '#bcae98' },
  { name: '原木', color: '#c9a276', color2: '#a97f52' },
  { name: '浅木', color: '#dcc19a', color2: '#c7a778' },
  { name: '胡桃', color: '#6b4a32', color2: '#4a3020' },
  { name: '可可棕', color: '#8a5c3f', color2: '#66402a' },
  { name: '雾霾蓝', color: '#8aa2b8', color2: '#6d879f' },
  { name: '雾蓝布', color: '#7d93a8', color2: '#5f7489' },
  { name: '鼠尾草绿', color: '#9db69b', color2: '#7f9a7e' },
  { name: '墨绿', color: '#3d5a4c' },
  { name: '豆沙粉', color: '#d7a9a0', color2: '#b98a82' },
  { name: '奶油黄', color: '#ead9b0', color2: '#d3bc83' },
  { name: '香槟金', color: '#c6b08c', color2: '#9c865d' },
  { name: '砖红', color: '#b45a45', color2: '#8f4131' },
  { name: '雾紫', color: '#9a8fae', color2: '#7b6f90' },
  { name: '湖水蓝', color: '#6fa3a8', color2: '#4f8287' },
  { name: '浅粉', color: '#e8c4bd', color2: '#c99f97' },
]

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
  { id: 'fabricLinen', name: '亚麻布纹', type: 'fabric', color: '#d8cdb8', color2: '#b9ab90', roughness: 0.94, metalness: 0, opacity: 1 },
  { id: 'fabricGray', name: '灰色布纹', type: 'fabric', color: '#8f9499', color2: '#6f757b', roughness: 0.94, metalness: 0, opacity: 1 },
  { id: 'fabricBlue', name: '雾蓝布纹', type: 'fabric', color: '#7d93a8', color2: '#5f7489', roughness: 0.94, metalness: 0, opacity: 1 },
  { id: 'fabricGreen', name: '鼠尾草绿布纹', type: 'fabric', color: '#9db69b', color2: '#7f9a7e', roughness: 0.94, metalness: 0, opacity: 1 },
  { id: 'leatherTan', name: '焦糖皮革', type: 'leather', color: '#9a6a45', color2: '#6f4730', roughness: 0.56, metalness: 0, opacity: 1 },
  { id: 'leatherBlack', name: '黑色皮革', type: 'leather', color: '#35322f', color2: '#1d1b19', roughness: 0.5, metalness: 0, opacity: 1 },
  { id: 'marbleWhite', name: '爵士白大理石', type: 'marble', color: '#ecebe7', color2: '#b1aea8', roughness: 0.3, metalness: 0, opacity: 1 },
  { id: 'marbleGray', name: '深灰大理石', type: 'marble', color: '#6f7377', color2: '#3b3f43', roughness: 0.32, metalness: 0, opacity: 1 },
  { id: 'metalSteel', name: '拉丝不锈钢', type: 'metal', color: '#b8bcc0', color2: '#71767c', roughness: 0.28, metalness: 0.8, opacity: 1 },
  { id: 'metalGold', name: '拉丝香槟金', type: 'metal', color: '#c8ac76', color2: '#8a7446', roughness: 0.3, metalness: 0.78, opacity: 1 },
  { id: 'metalBlack', name: '黑色哑光金属', type: 'metal', color: '#3a3d41', color2: '#1f2124', roughness: 0.48, metalness: 0.55, opacity: 1 },
  { id: 'rattan', name: '天然藤编', type: 'rattan', color: '#c9a36c', color2: '#8f6d40', roughness: 0.85, metalness: 0, opacity: 1 },
]

export function findMaterial(materials: Material[], id: string): Material {
  return materials.find((m) => m.id === id) ?? materials[0] ?? DEFAULT_MATERIALS[0]
}
