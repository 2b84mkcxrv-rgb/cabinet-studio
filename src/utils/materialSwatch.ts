import type { CSSProperties } from 'react'
import type { Material } from '../types'

export function hexToRgba(hex: string, alpha: number): string {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return hex
  const n = parseInt(h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** 材质色卡 / 预览块的 CSS（用于组件库、属性面板小色块） */
export function materialSwatchStyle(m: Material): CSSProperties {
  const base: CSSProperties = { backgroundColor: m.color }
  if (m.textureData) {
    return { ...base, backgroundImage: `url(${m.textureData})`, backgroundSize: 'cover', backgroundPosition: 'center' }
  }
  const c2 = m.color2 ?? m.color
  switch (m.type) {
    case 'wood':
      return {
        ...base,
        backgroundImage: `repeating-linear-gradient(92deg, ${m.color} 0 4px, ${c2} 4px 5px, ${m.color} 5px 7px, ${c2} 7px 8px)`,
      }
    case 'fabric':
      return {
        ...base,
        backgroundImage: `repeating-linear-gradient(0deg, ${hexToRgba(c2, 0.55)} 0 1px, transparent 1px 4px), repeating-linear-gradient(90deg, ${hexToRgba(c2, 0.5)} 0 1px, transparent 1px 4px)`,
      }
    case 'leather':
      return {
        ...base,
        backgroundImage: `radial-gradient(${hexToRgba(c2, 0.55)} 1px, transparent 1.4px), radial-gradient(${hexToRgba('#ffffff', 0.12)} 1px, transparent 1.5px)`,
        backgroundSize: '6px 6px, 9px 9px',
        backgroundPosition: '0 0, 3px 2px',
      }
    case 'marble':
      return {
        ...base,
        backgroundImage: `linear-gradient(125deg, ${m.color} 0%, ${c2} 34%, ${m.color} 47%, ${c2} 68%, ${m.color} 100%)`,
      }
    case 'metal':
      return {
        ...base,
        backgroundImage: `repeating-linear-gradient(90deg, ${m.color} 0 2px, ${hexToRgba(c2, 0.8)} 2px 3px, ${m.color} 3px 6px)`,
      }
    case 'rattan':
      return {
        ...base,
        backgroundImage: `repeating-conic-gradient(${m.color} 0 25%, ${c2} 0 50%)`,
        backgroundSize: '7px 7px',
      }
    case 'glass':
      return {
        ...base,
        backgroundImage: `linear-gradient(135deg, ${hexToRgba('#ffffff', 0.55)} 0%, ${hexToRgba(m.color, 0.35)} 45%, ${hexToRgba('#ffffff', 0.25)} 100%)`,
      }
    default:
      return base
  }
}

/** 把颜色调亮（ratio>0）或调暗（ratio<0） */
export function shadeColor(hex: string, ratio: number): string {
  const h = toColorInput(hex).replace('#', '')
  const n = parseInt(h, 16)
  const mix = (v: number) => Math.max(0, Math.min(255, Math.round(ratio >= 0 ? v + (255 - v) * ratio : v * (1 + ratio))))
  const toHex = (v: number) => mix(v).toString(16).padStart(2, '0')
  return `#${toHex((n >> 16) & 255)}${toHex((n >> 8) & 255)}${toHex(n & 255)}`
}

/** 把任意颜色字符串规范为 <input type="color"> 可接受的 #rrggbb */
export function toColorInput(value: string | undefined, fallback = '#cccccc'): string {
  const v = (value ?? '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v
  if (/^#[0-9a-fA-F]{3}$/.test(v)) return '#' + v.slice(1).split('').map((c) => c + c).join('')
  return fallback
}
