import * as THREE from 'three'
import { annotationText, wrapAnnotationText } from '../engine/annotations'

export interface LabelTexture {
  texture: THREE.CanvasTexture
  /** 精灵在世界坐标中的宽高（米） */
  width: number
  height: number
}

const FONT_PX = 44
const LINE_H = 58
const PAD_X = 28
const PAD_Y = 18
/** 一行标注（含上下内边距）对应的世界高度（米） */
const WORLD_PER_BLOCK = 0.2
const BLOCK_PX = LINE_H + PAD_Y * 2
const FONT_FAMILY = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimHei", sans-serif'

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.arcTo(x + w, y, x + w, y + rr, rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr)
  ctx.lineTo(x + rr, y + h)
  ctx.arcTo(x, y + h, x, y + h - rr, rr)
  ctx.lineTo(x, y + rr)
  ctx.arcTo(x, y, x + rr, y, rr)
  ctx.closePath()
}

/**
 * 把一条文字说明绘制到 Canvas 并转为 Three.js 贴图。
 * 用系统字体绘制，离线可用且完整支持中文；作为 Sprite 显示时始终正对镜头，也能被 3D 效果图导出捕获。
 */
export function createLabelTexture(text: string, selected: boolean): LabelTexture {
  const empty = !text.trim()
  const lines = wrapAnnotationText(annotationText({ id: '', text, position: [0, 0, 0], visible: true }), 12, 6)
  const font = `${empty ? 'italic ' : ''}600 ${FONT_PX}px ${FONT_FAMILY}`

  // 先量出最宽一行，再按内容确定画布尺寸
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  ctx.font = font
  let maxW = 0
  for (const line of lines) maxW = Math.max(maxW, ctx.measureText(line).width)
  const cssW = Math.ceil(maxW + PAD_X * 2)
  const cssH = Math.ceil(PAD_Y * 2 + LINE_H * lines.length)
  const dpr = 2
  canvas.width = cssW * dpr
  canvas.height = cssH * dpr
  ctx.font = font
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, cssW, cssH)

  // 背景与描边
  roundRect(ctx, 3, 3, cssW - 6, cssH - 6, 16)
  ctx.fillStyle = selected ? '#dbeafe' : '#fff4d6'
  ctx.fill()
  ctx.lineWidth = selected ? 7 : 4
  ctx.strokeStyle = selected ? '#2f7de1' : '#d98a1f'
  ctx.stroke()

  // 文字
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.font = font
  ctx.fillStyle = empty ? '#9a8763' : '#2b2413'
  lines.forEach((line, i) => {
    ctx.fillText(line, cssW / 2, PAD_Y + LINE_H * i + LINE_H / 2 + 2)
  })

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true

  const height = WORLD_PER_BLOCK * (cssH / BLOCK_PX)
  return { texture, width: height * (cssW / cssH), height }
}
