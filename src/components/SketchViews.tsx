import type { SketchLayout, SketchLine } from '../types'
import type { SketchCell } from '../engine/sketch'
import { sketchCellLabel } from '../engine/sketch'

/* ============================================================
 * 自由画柜 · 舞台绘制（线稿舞台 + 效果图舞台）
 * 所有图形都画在「世界 mm → SVG 用户坐标」的同一坐标系里：
 *   ux = x + SKETCH_MARGIN；uy = SKETCH_MARGIN + H - y
 * 线稿：浅灰网格 + 棕色木纹分区 + 白色板件线（画一笔自动贯穿的视觉反馈）。
 * 效果图：暖白奶油门板 + 胡桃木柜体 + 暖光灯带 + 挂衣区衣物 + 展示格花艺 + 鞋架 + 层板格收纳。
 * ============================================================ */

export const SKETCH_MARGIN = 160
export const SKETCH_FRAME = 18
export const RENDER_FRAME = 26
export const RENDER_BOARD = 22

export const sx = (x: number): number => x + SKETCH_MARGIN
export const sy = (y: number, H: number): number => SKETCH_MARGIN + H - y

export interface Box { x: number; y: number; w: number; h: number }

const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function boxOf(c: { x0: number; y0: number; x1: number; y1: number }, H: number, inset = 0): Box {
  return { x: sx(c.x0) + inset, y: sy(c.y1, H) + inset, w: Math.max(1, c.x1 - c.x0 - inset * 2), h: Math.max(1, c.y1 - c.y0 - inset * 2) }
}

export function roundRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h / 2)
  return `M ${x + rr} ${y} H ${x + w - rr} Q ${x + w} ${y} ${x + w} ${y + rr} V ${y + h - rr} Q ${x + w} ${y + h} ${x + w - rr} ${y + h} H ${x + rr} Q ${x} ${y + h} ${x} ${y + h - rr} V ${y + rr} Q ${x} ${y} ${x + rr} ${y} Z`
}

export function ringPath(x: number, y: number, w: number, h: number, inset: number, r: number): string {
  return `${roundRectPath(x, y, w, h, r)} ${roundRectPath(x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(0, r - inset * 0.5))}`
}

/* ============================ 线稿舞台 ============================ */

export function SketchDefs({ H }: { H: number }) {
  return (
    <defs>
      <pattern id="sk-grid-minor" x={SKETCH_MARGIN} y={SKETCH_MARGIN + H} width={100} height={100} patternUnits="userSpaceOnUse">
        <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#c5ced8" strokeWidth={1} />
      </pattern>
      <pattern id="sk-grid-major" x={SKETCH_MARGIN} y={SKETCH_MARGIN + H} width={500} height={500} patternUnits="userSpaceOnUse">
        <path d="M 500 0 L 0 0 0 500" fill="none" stroke="#aeb9c6" strokeWidth={1.8} />
      </pattern>
      <linearGradient id="sk-wood" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#6d4431" />
        <stop offset="0.55" stopColor="#573524" />
        <stop offset="1" stopColor="#44271b" />
      </linearGradient>
      <linearGradient id="sk-wood-hi" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.16" />
        <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.02" />
        <stop offset="1" stopColor="#000000" stopOpacity="0.2" />
      </linearGradient>
      <pattern id="sk-grain" width="96" height="240" patternUnits="userSpaceOnUse">
        <path d="M 14 0 C 22 60 6 160 16 240 M 50 0 C 42 80 56 150 48 240 M 80 0 C 86 70 72 160 82 240" fill="none" stroke="#2a140c" strokeOpacity="0.18" strokeWidth="3" />
      </pattern>
      <linearGradient id="sk-wall" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="1" stopColor="#e2e8ee" />
      </linearGradient>
      <linearGradient id="sk-frame" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="1" stopColor="#e6eaf0" />
      </linearGradient>
      <filter id="sk-soft" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="18" />
      </filter>
    </defs>
  )
}

export function SketchLayer({ doc, cells, selectedKey, showHints }: {
  doc: SketchLayout; cells: SketchCell[]; selectedKey: string | null; showHints: boolean
}) {
  const W = doc.width
  const H = doc.height
  const wall = Math.max(24, doc.boardThickness ?? 18)
  const frame = SKETCH_FRAME
  const clipId = 'sk-inner-clip'
  const selected = cells.find((c) => c.key === selectedKey) ?? null
  return (
    <g data-sketch-layer="sketch">
      <defs>
        <clipPath id={clipId}>
          <rect x={sx(frame)} y={sy(H - frame, H)} width={Math.max(1, W - frame * 2)} height={Math.max(1, H - frame * 2)} />
        </clipPath>
      </defs>
      {/* 网格背景 */}
      <rect x={-8000} y={-8000} width={16000} height={16000} fill="#dde2e8" />
      <rect x={-8000} y={-8000} width={16000} height={16000} fill="url(#sk-grid-minor)" />
      <rect x={-8000} y={-8000} width={16000} height={16000} fill="url(#sk-grid-major)" />
      {/* 柜体投影 */}
      <rect x={sx(0) + 12} y={sy(H, H) + 16} width={W} height={H} rx={14} fill="#22303f" opacity={0.22} filter="url(#sk-soft)" />
      {/* 内部分区 */}
      <g clipPath={`url(#${clipId})`}>
        {cells.map((c, i) => {
          const r = boxOf(c, H)
          return (
            <g key={c.key} className="sk-cell" data-sketch-cell={c.key} data-cell-module={c.module} data-cell-auto={c.auto}
              style={{ animationDelay: `${Math.min(i, 14) * 45}ms` }}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#sk-wood)" />
              <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#sk-grain)" />
              <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#sk-wood-hi)" />
            </g>
          )
        })}
        {/* 白色板件线（分区墙） */}
        {doc.lines.map((l) => {
          const r = lineBox(l, H, wall)
          return (
            <g key={l.id} data-sketch-line={l.id} data-line-dir={l.dir} data-line-pos={Math.round(l.pos)} data-line-len={Math.round(l.b - l.a)} data-line-free={l.free ? 1 : 0}>
              <rect x={r.x + 3} y={r.y + 4} width={r.w} height={r.h} rx={3} fill="#0d141c" opacity={0.28} />
              <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={3} fill="url(#sk-wall)" stroke="#c4cdd7" strokeWidth={1.5} />
              <rect x={r.x + (l.dir === 'v' ? 2 : 2)} y={r.y + 2} width={l.dir === 'v' ? Math.max(1, r.w - 4) : r.w - 4} height={l.dir === 'v' ? r.h - 4 : Math.max(1, r.h - 4)} rx={2} fill="#ffffff" opacity={l.dir === 'v' ? 0.55 : 0.7} />
            </g>
          )
        })}
      </g>
      {/* 外框 */}
      <path d={ringPath(sx(0), sy(H, H), W, H, frame, 12)} fillRule="evenodd" fill="url(#sk-frame)" stroke="#c2ccd7" strokeWidth={2} />
      {/* 功能标注（自动识别 / 手动指定） */}
      {showHints && cells.map((c) => {
        if (c.w < 120 || c.h < 84) return null
        const r = boxOf(c, H)
        const label = sketchCellLabel(c)
        const chipW = Array.from(label).length * 31 + 30
        return (
          <g key={`h-${c.key}`} data-cell-hint={label} data-cell-module-key={c.module} data-cell-custom={c.custom ? 1 : 0} transform={`translate(${r.x + 26} ${r.y + 24})`} pointerEvents="none">
            <rect width={chipW} height={46} rx={12} fill="#140f0b" opacity={0.58} />
            <text x={15} y={33} fontSize={31} fontWeight={600} fill="#ffe6bd" style={{ fontFamily: 'inherit' }}>{label}</text>
          </g>
        )
      })}
      {/* 选中高亮 */}
      {selected && (() => {
        const r = boxOf(selected, H)
        return <rect x={r.x + 4} y={r.y + 4} width={Math.max(1, r.w - 8)} height={Math.max(1, r.h - 8)} rx={10} fill="rgba(255,186,73,0.10)" stroke="#ffb43c" strokeWidth={5} vectorEffect="non-scaling-stroke" pointerEvents="none" data-cell-selected={selected.key} />
      })()}
    </g>
  )
}

function lineBox(l: SketchLine, H: number, thick: number): Box {
  if (l.dir === 'h') return { x: sx(l.a), y: sy(l.pos, H) - thick / 2, w: Math.max(1, l.b - l.a), h: thick }
  return { x: sx(l.pos) - thick / 2, y: sy(l.b, H), w: thick, h: Math.max(1, l.b - l.a) }
}

/* ============================ 效果图舞台 ============================ */

export function RenderDefs() {
  return (
    <defs>
      <linearGradient id="rk-wall" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f3f0eb" />
        <stop offset="0.62" stopColor="#e4dfd7" />
        <stop offset="1" stopColor="#cfc8bd" />
      </linearGradient>
      <linearGradient id="rk-wall-light" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
        <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.05" />
        <stop offset="1" stopColor="#000000" stopOpacity="0.08" />
      </linearGradient>
      <linearGradient id="rk-floor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#cfc6b9" />
        <stop offset="1" stopColor="#a99c8a" />
      </linearGradient>
      <linearGradient id="rk-frame" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7d5439" />
        <stop offset="0.5" stopColor="#5d3b25" />
        <stop offset="1" stopColor="#432816" />
      </linearGradient>
      <linearGradient id="rk-cavity" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#2c1a0f" />
        <stop offset="1" stopColor="#150c07" />
      </linearGradient>
      <linearGradient id="rk-board-h" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#8d6042" />
        <stop offset="0.45" stopColor="#5f3d27" />
        <stop offset="1" stopColor="#38210f" />
      </linearGradient>
      <linearGradient id="rk-board-v" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#8d6042" />
        <stop offset="0.45" stopColor="#5f3d27" />
        <stop offset="1" stopColor="#38210f" />
      </linearGradient>
      <linearGradient id="rk-door" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f8f3ec" />
        <stop offset="0.55" stopColor="#efe7db" />
        <stop offset="1" stopColor="#e2d7c7" />
      </linearGradient>
      <linearGradient id="rk-sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.5" />
        <stop offset="0.38" stopColor="#ffffff" stopOpacity="0.06" />
        <stop offset="0.62" stopColor="#ffffff" stopOpacity="0" />
        <stop offset="1" stopColor="#b49f86" stopOpacity="0.12" />
      </linearGradient>
      <linearGradient id="rk-drawer" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f9f4ed" />
        <stop offset="0.5" stopColor="#f0e8dc" />
        <stop offset="1" stopColor="#e3d8c8" />
      </linearGradient>
      <linearGradient id="rk-drawer-sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.45" />
        <stop offset="0.4" stopColor="#ffffff" stopOpacity="0.04" />
        <stop offset="1" stopColor="#a8927a" stopOpacity="0.14" />
      </linearGradient>
      <linearGradient id="rk-foot-shadow" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#5b452f" stopOpacity="0" />
        <stop offset="1" stopColor="#5b452f" stopOpacity="0.22" />
      </linearGradient>
      <radialGradient id="rk-knob" cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#a98a70" />
        <stop offset="0.55" stopColor="#6b4d39" />
        <stop offset="1" stopColor="#2e1f15" />
      </radialGradient>
      <linearGradient id="rk-back-dark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#70492f" />
        <stop offset="0.5" stopColor="#573622" />
        <stop offset="1" stopColor="#3a2314" />
      </linearGradient>
      <linearGradient id="rk-back-mid" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7d5237" />
        <stop offset="0.55" stopColor="#684229" />
        <stop offset="1" stopColor="#4b2d1a" />
      </linearGradient>
      <radialGradient id="rk-glow-strong" cx="0.5" cy="0" r="0.9">
        <stop offset="0" stopColor="#ffe1ae" stopOpacity="0.85" />
        <stop offset="0.4" stopColor="#ffcf8c" stopOpacity="0.32" />
        <stop offset="1" stopColor="#ffcf8c" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="rk-glow-top" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffd79f" stopOpacity="0.4" />
        <stop offset="1" stopColor="#ffd79f" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="rk-rod" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f4f6f8" />
        <stop offset="0.45" stopColor="#9aa1a8" />
        <stop offset="0.75" stopColor="#d8dde1" />
        <stop offset="1" stopColor="#7c838a" />
      </linearGradient>
      <linearGradient id="rk-shelf-h" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#966848" />
        <stop offset="0.5" stopColor="#6b452c" />
        <stop offset="1" stopColor="#442818" />
      </linearGradient>
      <linearGradient id="rk-vase" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="0.55" stopColor="#f0e9dd" />
        <stop offset="1" stopColor="#cdc0ae" />
      </linearGradient>
      <linearGradient id="rk-basket" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#c9a77a" />
        <stop offset="1" stopColor="#96754e" />
      </linearGradient>
      <linearGradient id="rk-g-camel" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#cc9a67" />
        <stop offset="0.6" stopColor="#b17e4d" />
        <stop offset="1" stopColor="#8a5c34" />
      </linearGradient>
      <linearGradient id="rk-g-beige" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#e2cfb1" />
        <stop offset="0.6" stopColor="#cdb592" />
        <stop offset="1" stopColor="#a98d69" />
      </linearGradient>
      <linearGradient id="rk-g-ivory" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fbf8f2" />
        <stop offset="0.6" stopColor="#ece5d9" />
        <stop offset="1" stopColor="#c9c0b1" />
      </linearGradient>
      <linearGradient id="rk-g-brown" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#93643f" />
        <stop offset="0.6" stopColor="#734a2d" />
        <stop offset="1" stopColor="#4f3019" />
      </linearGradient>
      <linearGradient id="rk-g-olive" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#8d8a68" />
        <stop offset="0.6" stopColor="#6f6d4f" />
        <stop offset="1" stopColor="#4c4b35" />
      </linearGradient>
      <linearGradient id="rk-g-gray" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#b9b8b2" />
        <stop offset="0.6" stopColor="#93928c" />
        <stop offset="1" stopColor="#6a6964" />
      </linearGradient>
      <linearGradient id="rk-g-shade" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#1e1109" stopOpacity="0.34" />
        <stop offset="0.22" stopColor="#1e1109" stopOpacity="0.02" />
        <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.08" />
        <stop offset="0.78" stopColor="#1e1109" stopOpacity="0.03" />
        <stop offset="1" stopColor="#1e1109" stopOpacity="0.3" />
      </linearGradient>
      <linearGradient id="rk-g-lapel" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffffff" stopOpacity="0.42" />
        <stop offset="1" stopColor="#ffffff" stopOpacity="0.06" />
      </linearGradient>
      <linearGradient id="rk-shade-left" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#0f0804" stopOpacity="0.48" />
        <stop offset="1" stopColor="#0f0804" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="rk-shade-right" x1="1" y1="0" x2="0" y2="0">
        <stop offset="0" stopColor="#0f0804" stopOpacity="0.42" />
        <stop offset="1" stopColor="#0f0804" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="rk-shade-top" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#0f0804" stopOpacity="0.5" />
        <stop offset="1" stopColor="#0f0804" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="rk-shade-bottom" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stopColor="#0f0804" stopOpacity="0.42" />
        <stop offset="1" stopColor="#0f0804" stopOpacity="0" />
      </linearGradient>
      <filter id="rk-blur4" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="4" /></filter>
      <filter id="rk-blur6" x="-40%" y="-80%" width="180%" height="260%"><feGaussianBlur stdDeviation="6" /></filter>
      <filter id="rk-blur10" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="10" /></filter>
      <filter id="rk-blur14" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="14" /></filter>
    </defs>
  )
}

function renderInner(c: SketchCell, H: number): Box {
  return boxOf(c, H, RENDER_BOARD / 2)
}

export function RenderLayer({ doc, cells, selectedKey }: {
  doc: SketchLayout; cells: SketchCell[]; selectedKey: string | null
}) {
  const W = doc.width
  const H = doc.height
  const selected = cells.find((c) => c.key === selectedKey) ?? null
  const frame = RENDER_FRAME
  return (
    <g data-sketch-layer="render" data-render-scene>
      <defs>
        <clipPath id="rk-clip-inner">
          <rect x={sx(frame)} y={sy(H - frame, H)} width={Math.max(1, W - frame * 2)} height={Math.max(1, H - frame * 2)} />
        </clipPath>
        {cells.map((c, i) => {
          const r = renderInner(c, H)
          return <clipPath key={c.key} id={`rk-clip-${i}`}><rect x={r.x} y={r.y} width={r.w} height={r.h} rx={3} /></clipPath>
        })}
      </defs>
      {/* 墙面 / 地面 */}
      <rect x={-8000} y={-8000} width={16000} height={16000} fill="url(#rk-wall)" />
      <rect x={-8000} y={-8000} width={16000} height={16000} fill="url(#rk-wall-light)" />
      <rect x={-8000} y={sy(0, H)} width={16000} height={8000} fill="url(#rk-floor)" />
      <rect x={-8000} y={sy(0, H) - 2} width={16000} height={3.5} fill="#8b7f71" opacity={0.5} />
      {/* 地面投影 */}
      <ellipse cx={sx(W / 2)} cy={sy(0, H) + 12} rx={W * 0.57} ry={36} fill="#23160d" opacity={0.4} filter="url(#rk-blur14)" />
      {/* 柜体投影 */}
      <rect x={sx(0) - 8} y={sy(H, H) + 14} width={W + 16} height={H} rx={14} fill="#1c120a" opacity={0.34} filter="url(#rk-blur10)" />
      {/* 外框（胡桃木柜体） */}
      <path d={ringPath(sx(0), sy(H, H), W, H, frame, 10)} fillRule="evenodd" fill="url(#rk-frame)" stroke="#31200f" strokeWidth={3} />
      {/* 内腔背景 */}
      <g clipPath="url(#rk-clip-inner)">
        <rect x={sx(0)} y={sy(H, H)} width={W} height={H} fill="url(#rk-cavity)" />
        {/* 分区内容 */}
        {cells.map((c, i) => {
          const r = renderInner(c, H)
          return (
            <g key={c.key} className="rk-cell" data-render-cell={c.key} data-cell-module={c.module} data-render-module={c.module}
              style={{ animationDelay: `${Math.min(i, 16) * 55}ms` }}>
              <g clipPath={`url(#rk-clip-${i})`}>
                <ModuleScene cell={c} r={r} H={H} opt={doc.cellOpts?.[c.key]} />
              </g>
            </g>
          )
        })}
        {/* 隔板（胡桃木） */}
        {doc.lines.map((l) => {
          const b = lineBox(l, H, RENDER_BOARD)
          return (
            <g key={l.id} data-render-board={l.id}>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={2} fill={l.dir === 'h' ? 'url(#rk-board-h)' : 'url(#rk-board-v)'} stroke="#2b1a0d" strokeWidth={1.5} />
              {l.dir === 'v'
                ? <rect x={b.x + 2} y={b.y} width={Math.max(1, b.w * 0.18)} height={b.h} fill="#ffffff" opacity={0.1} />
                : <rect x={b.x} y={b.y + 2} width={b.w} height={Math.max(1, b.h * 0.2)} fill="#ffffff" opacity={0.12} />}
            </g>
          )
        })}
        {/* 内部整体阴影（柜体深度感） */}
        <rect x={sx(0) + frame} y={sy(H - frame, H)} width={W - frame * 2} height={54} fill="url(#rk-shade-top)" opacity={0.85} />
        <rect x={sx(0) + frame} y={sy(H - frame, H)} width={Math.min(40, W * 0.05)} height={H - frame * 2} fill="url(#rk-shade-left)" opacity={0.8} />
        <rect x={sx(W - frame) - Math.min(40, W * 0.05)} y={sy(H - frame, H)} width={Math.min(40, W * 0.05)} height={H - frame * 2} fill="url(#rk-shade-right)" opacity={0.8} />
      </g>
      {/* 选中高亮 */}
      {selected && (() => {
        const r = boxOf(selected, H)
        return <rect x={r.x + 4} y={r.y + 4} width={Math.max(1, r.w - 8)} height={Math.max(1, r.h - 8)} rx={10} fill="rgba(255,196,90,0.06)" stroke="#ffc24b" strokeWidth={5} vectorEffect="non-scaling-stroke" pointerEvents="none" data-cell-selected={selected.key} />
      })()}
    </g>
  )
}

function ModuleScene({ cell, r, H, opt }: { cell: SketchCell; r: Box; H: number; opt?: { openDir?: string; glass?: boolean } }) {
  void H
  switch (cell.module) {
    case 'door':
    case 'doubleDoor':
      return <DoorsScene cell={cell} r={r} glass={!!opt?.glass} />
    case 'drawer':
      return <DrawerScene r={r} />
    case 'hanging':
      return <HangingScene r={r} />
    case 'niche':
      return <NicheScene r={r} />
    case 'shoe':
      return <ShoeScene r={r} />
    case 'shelf':
    case 'open':
      return <ShelfScene cell={cell} r={r} openGlow={cell.module === 'open'} />
    case 'pullOut':
      return <PullOutScene r={r} />
    default:
      return <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#rk-back-mid)" />
  }
}

/* ---------------------------- 门板 / 抽屉 ---------------------------- */

function Knob({ cx, cy, r = 11 }: { cx: number; cy: number; r?: number }) {
  return (
    <g data-knob>
      <circle cx={cx + r * 0.2} cy={cy + r * 0.28} r={r} fill="#160d07" opacity={0.4} />
      <circle cx={cx} cy={cy} r={r} fill="url(#rk-knob)" stroke="#2c1d12" strokeWidth={1.2} />
      <circle cx={cx - r * 0.3} cy={cy - r * 0.34} r={r * 0.3} fill="#ffffff" opacity={0.5} />
    </g>
  )
}

function DoorsScene({ cell, r, glass }: { cell: SketchCell; r: Box; glass?: boolean }) {
  const leaves = cell.module === 'doubleDoor' ? 2 : 1
  const gap = Math.max(2.5, r.w * 0.0045)
  const lw = (r.w - gap * (leaves + 1)) / leaves
  const lh = r.h - gap * 2
  return (
    <>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="#24160d" />
      {Array.from({ length: leaves }, (_, k) => {
        const x = r.x + gap + k * (lw + gap)
        const y = r.y + gap
        const knobX = leaves === 2 ? (k === 0 ? x + lw - 46 : x + 46) : x + lw - 46
        const knobY = y + lh - 46
        return (
          <g key={k} data-door-leaf={k} data-door-glass={glass ? '1' : '0'}>
            <rect x={x + 5} y={y + 7} width={lw} height={lh} rx={6} fill="#120b06" opacity={0.35} />
            <rect x={x} y={y} width={lw} height={lh} rx={6} fill={glass ? '#b9d6e0' : 'url(#rk-door)'} stroke={glass ? '#5d6f76' : '#c3b096'} strokeWidth={1.8} />
            <rect x={x + 2.5} y={y + 2.5} width={lw - 5} height={lh - 5} rx={4} fill={glass ? '#dff0f6' : 'url(#rk-sheen)'} opacity={glass ? 0.45 : 1} />
            {glass && <rect x={x + lw * 0.14} y={y + lh * 0.1} width={lw * 0.2} height={lh * 0.8} fill="#ffffff" opacity={0.28} transform={`skewX(-10)`} />}
            <rect x={x + 2.5} y={y + 2.5} width={lw - 5} height={lh - 5} rx={4} fill="none" stroke="#ffffff" strokeOpacity={0.6} strokeWidth={1.3} />
            <rect x={x + 4} y={y + lh - 18} width={lw - 8} height={14} fill="url(#rk-foot-shadow)" />
            <Knob cx={knobX} cy={knobY} />
          </g>
        )
      })}
    </>
  )
}

function DrawerScene({ r }: { r: Box }) {
  const pad = 3
  const x = r.x + pad
  const y = r.y + pad
  const w = r.w - pad * 2
  const h = r.h - pad * 2
  return (
    <>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="#24160d" />
      <rect x={x + 4} y={y + 5} width={w} height={h} rx={5} fill="#0f0804" opacity={0.4} />
      <rect x={x} y={y} width={w} height={h} rx={5} fill="url(#rk-drawer)" stroke="#c2ae94" strokeWidth={1.8} />
      <rect x={x + 2.5} y={y + 2.5} width={w - 5} height={h - 5} rx={4} fill="url(#rk-drawer-sheen)" />
      <rect x={x + 2.5} y={y + 2.5} width={w - 5} height={h - 5} rx={4} fill="none" stroke="#ffffff" strokeOpacity={0.55} strokeWidth={1.2} />
      <rect x={x + 4} y={y + h - 14} width={w - 8} height={11} fill="url(#rk-foot-shadow)" />
      <Knob cx={x + w / 2} cy={y + h / 2} r={Math.min(12, Math.max(8, h * 0.055))} />
    </>
  )
}

/* ---------------------------- 挂衣区 ---------------------------- */

function PlankLines({ r }: { r: Box }) {
  const step = 118
  const n = Math.floor(r.w / step)
  const lines = []
  for (let i = 1; i <= n; i++) {
    const x = r.x + (r.w * i) / (n + 1)
    lines.push(<line key={i} x1={x} y1={r.y} x2={x} y2={r.y + r.h} stroke="#0d0704" strokeOpacity={0.22} strokeWidth={2.2} />)
    lines.push(<line key={`l${i}`} x1={x + 2.4} y1={r.y} x2={x + 2.4} y2={r.y + r.h} stroke="#ffddb0" strokeOpacity={0.05} strokeWidth={1.6} />)
  }
  return <g data-planks>{lines}</g>
}

function Vignette({ r }: { r: Box }) {
  const sw = Math.min(46, r.w * 0.14)
  return (
    <>
      <rect x={r.x} y={r.y} width={sw} height={r.h} fill="url(#rk-shade-left)" />
      <rect x={r.x + r.w - sw} y={r.y} width={sw} height={r.h} fill="url(#rk-shade-right)" />
      <rect x={r.x} y={r.y} width={r.w} height={Math.min(34, r.h * 0.2)} fill="url(#rk-shade-top)" />
      <rect x={r.x} y={r.y + r.h - Math.min(34, r.h * 0.2)} width={r.w} height={Math.min(34, r.h * 0.2)} fill="url(#rk-shade-bottom)" />
    </>
  )
}

function garmentPath(cx: number, top: number, sw: number, gl: number): string {
  const t = top + 30
  const b = top + gl
  const hw = sw * 0.34
  const bw = sw * 0.44
  const waist = Math.min(t + 215, b - 90)
  return [
    `M ${cx - sw * 0.13} ${t}`,
    `L ${cx - hw} ${t + 20}`,
    `C ${cx - hw - 12} ${t + 78} ${cx - hw - 14} ${t + 130} ${cx - bw} ${waist}`,
    `L ${cx - bw - 4} ${b - 18}`,
    `Q ${cx - bw} ${b} ${cx - bw + 24} ${b}`,
    `L ${cx + bw - 24} ${b}`,
    `Q ${cx + bw} ${b} ${cx + bw + 4} ${b - 18}`,
    `L ${cx + bw} ${waist}`,
    `C ${cx + hw + 14} ${t + 130} ${cx + hw + 12} ${t + 78} ${cx + hw} ${t + 20}`,
    `L ${cx + sw * 0.13} ${t}`,
    `Q ${cx} ${t + 12} ${cx - sw * 0.13} ${t}`,
    'Z',
  ].join(' ')
}

function Garment({ cx, top, sw, gl, tone, trench }: { cx: number; top: number; sw: number; gl: number; tone: string; trench?: boolean }) {
  const t = top + 30
  const b = top + gl
  const hw = sw * 0.34
  const bw = sw * 0.44
  const waist = Math.min(t + 215, b - 90)
  const body = garmentPath(cx, top, sw, gl)
  const btnR = Math.max(4.2, sw * 0.024)
  return (
    <g data-garment={tone}>
      {/* 衣架 */}
      <path d={`M ${cx} ${top + 24} L ${cx} ${top + 11} Q ${cx - 1} ${top + 2} ${cx + 9} ${top + 3} Q ${cx + 16} ${top + 6} ${cx + 10} ${top + 15}`} fill="none" stroke="#ccd1d6" strokeWidth={4} strokeLinecap="round" />
      <path d={`M ${cx - sw * 0.25} ${top + 30} L ${cx} ${top + 17} L ${cx + sw * 0.25} ${top + 30}`} fill="none" stroke="#b28a62" strokeWidth={6.5} strokeLinecap="round" strokeLinejoin="round" />
      {/* 投影 */}
      <path d={body} transform="translate(9 8)" fill="#0c0603" opacity={0.36} />
      {/* 衣身 */}
      <path d={body} fill={`url(#rk-g-${tone})`} stroke="rgba(35,20,10,0.42)" strokeWidth={1.6} />
      <path d={body} fill="url(#rk-g-shade)" />
      {/* 袖缝与褶皱 */}
      <path d={`M ${cx - hw - 1} ${t + 44} C ${cx - hw - 6} ${t + 120} ${cx - bw * 0.74} ${waist - 20} ${cx - bw * 0.68} ${b - 22}`} fill="none" stroke="rgba(28,16,8,0.32)" strokeWidth={3.4} strokeLinecap="round" />
      <path d={`M ${cx + hw + 1} ${t + 44} C ${cx + hw + 6} ${t + 120} ${cx + bw * 0.74} ${waist - 20} ${cx + bw * 0.68} ${b - 22}`} fill="none" stroke="rgba(28,16,8,0.32)" strokeWidth={3.4} strokeLinecap="round" />
      {/* 门襟与纽扣 */}
      <path d={`M ${cx} ${t + 26} L ${cx} ${b - 6}`} stroke="rgba(28,16,8,0.24)" strokeWidth={2.6} />
      {[0.32, 0.48, 0.64].map((f) => (
        <circle key={f} cx={cx} cy={t + (b - t) * f} r={btnR} fill="#2c211a" opacity={0.8} />
      ))}
      {/* 翻领 */}
      <path d={`M ${cx - sw * 0.13} ${t + 1} L ${cx - 2} ${t + 62} L ${cx} ${t + 92} L ${cx + 2} ${t + 62} L ${cx + sw * 0.13} ${t + 1} Q ${cx} ${t + 14} ${cx - sw * 0.13} ${t + 1} Z`} fill="url(#rk-g-lapel)" stroke="rgba(35,20,10,0.18)" strokeWidth={1.2} />
      {/* 风衣腰带 */}
      {trench && (
        <>
          <rect x={cx - bw + 3} y={waist - 12} width={bw * 2 - 6} height={24} rx={4} fill="rgba(30,18,8,0.32)" />
          <rect x={cx - 15} y={waist - 16} width={30} height={32} rx={3} fill="none" stroke="rgba(255,238,212,0.6)" strokeWidth={3} />
          <rect x={cx - bw + 3} y={waist - 12} width={bw * 2 - 6} height={5} fill="rgba(255,240,215,0.14)" />
        </>
      )}
    </g>
  )
}

function HangingScene({ r }: { r: Box }) {
  const rodY = r.y + Math.min(70, r.h * 0.08)
  const sw = clampN(r.w * 0.34, 150, 285)
  const top = rodY + 20
  const gl = Math.max(300, Math.min(r.h - 130, r.h * 0.68))
  const xs = [0.25, 0.5, 0.75]
  return (
    <>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#rk-back-dark)" />
      <PlankLines r={r} />
      <rect x={r.x} y={r.y} width={r.w} height={Math.min(360, r.h * 0.42)} fill="url(#rk-glow-top)" />
      {/* 衣通 */}
      <g data-rod>
        <rect x={r.x + 8} y={rodY - 10} width={20} height={34} rx={4} fill="#4c2f1c" />
        <rect x={r.x + r.w - 28} y={rodY - 10} width={20} height={34} rx={4} fill="#4c2f1c" />
        <rect x={r.x + 24} y={rodY} width={Math.max(10, r.w - 48)} height={16} rx={8} fill="url(#rk-rod)" />
        <rect x={r.x + 28} y={rodY + 1.6} width={Math.max(4, r.w - 56)} height={3.2} rx={1.6} fill="#ffffff" opacity={0.55} />
      </g>
      {/* 挂着的衣物 */}
      <g data-garments={3}>
        <Garment cx={r.x + r.w * xs[0]} top={top} sw={sw} gl={gl * 0.98} tone="camel" trench />
        <Garment cx={r.x + r.w * xs[1]} top={top} sw={sw * 0.92} gl={gl * 0.86} tone="ivory" />
        <Garment cx={r.x + r.w * xs[2]} top={top} sw={sw} gl={gl * 0.94} tone="beige" trench />
      </g>
      <Vignette r={r} />
    </>
  )
}

/* ---------------------------- 展示格（花艺 / 书 / 灯带） ---------------------------- */

const BLOSSOMS: Array<{ x: number; y: number; r: number; tone: 'ivory' | 'blush' | 'cream' }> = [
  { x: -72, y: -186, r: 30, tone: 'blush' },
  { x: -26, y: -232, r: 34, tone: 'ivory' },
  { x: 28, y: -214, r: 32, tone: 'cream' },
  { x: 72, y: -170, r: 28, tone: 'blush' },
  { x: -4, y: -162, r: 25, tone: 'ivory' },
  { x: -48, y: -140, r: 20, tone: 'cream' },
]

function Blossom({ x, y, r, tone }: { x: number; y: number; r: number; tone: 'ivory' | 'blush' | 'cream' }) {
  const fill = tone === 'ivory' ? '#f8f3e9' : tone === 'blush' ? '#efd5c8' : '#f1e2c6'
  const shade = tone === 'ivory' ? '#d9d0c0' : tone === 'blush' ? '#d6b3a3' : '#d3bb95'
  const petals = [0, 60, 120, 180, 240, 300]
  return (
    <g>
      {petals.map((deg) => {
        const a = (deg * Math.PI) / 180
        return <circle key={deg} cx={x + Math.cos(a) * r * 0.52} cy={y + Math.sin(a) * r * 0.52} r={r * 0.44} fill={fill} stroke={shade} strokeWidth={1.2} />
      })}
      <circle cx={x} cy={y} r={r * 0.42} fill={fill} />
      <circle cx={x} cy={y} r={r * 0.19} fill="#e2b25f" />
      <circle cx={x - r * 0.12} cy={y - r * 0.14} r={r * 0.28} fill="#ffffff" opacity={0.4} />
    </g>
  )
}

function VaseAndFlowers() {
  // 原点在搁板上表面中心，向上为负
  return (
    <g data-vase>
      <ellipse cx={4} cy={2} rx={54} ry={9} fill="#120a05" opacity={0.45} />
      {/* 枝叶 / 花茎 */}
      {BLOSSOMS.map((b, i) => (
        <path key={i} d={`M ${b.x * 0.08} -112 Q ${b.x * 0.5} ${-112 + (b.y + 112) * 0.55} ${b.x} ${b.y}`} fill="none" stroke="#77835b" strokeWidth={4.2} strokeLinecap="round" />
      ))}
      {[[-48, -150, -28], [54, -150, 24], [-8, -196, 8], [20, -180, 46], [-78, -152, -64]].map(([lx, ly, rot], i) => (
        <ellipse key={i} cx={lx} cy={ly} rx={22} ry={9} fill={i % 2 ? '#7d8b60' : '#66744d'} transform={`rotate(${rot} ${lx} ${ly})`} />
      ))}
      {BLOSSOMS.map((b, i) => <Blossom key={i} x={b.x} y={b.y} r={b.r} tone={b.tone} />)}
      {/* 小花瓶 */}
      <path d="M -37 0 L -28 -80 Q -32 -98 -15 -104 L -17 -116 L 17 -116 L 15 -104 Q 32 -98 28 -80 L 37 0 Z" fill="url(#rk-vase)" stroke="#c9bca9" strokeWidth={1.6} />
      <path d="M -30 -6 Q -24 -60 -14 -96" fill="none" stroke="#ffffff" strokeWidth={5} strokeLinecap="round" opacity={0.65} />
      <path d="M 32 -8 Q 26 -62 16 -96" fill="none" stroke="#000000" strokeWidth={6} strokeLinecap="round" opacity={0.12} />
      <rect x={-18} y={-120} width={36} height={7} rx={3.5} fill="#f4eee4" stroke="#c9bca9" strokeWidth={1.2} />
    </g>
  )
}

function Books() {
  return (
    <g data-books>
      <ellipse cx={52} cy={3} rx={76} ry={8} fill="#120a05" opacity={0.4} />
      <g transform="rotate(-2 50 -14)">
        <rect x={-18} y={-28} width={140} height={28} rx={3} fill="#c9b296" stroke="#a78d6f" strokeWidth={1.4} />
        <rect x={-18} y={-28} width={18} height={28} rx={3} fill="#b39a7c" />
        <rect x={104} y={-24} width={16} height={20} fill="#efe6d7" />
      </g>
      <g transform="rotate(1.5 50 -44)">
        <rect x={-2} y={-52} width={112} height={23} rx={3} fill="#8f6b4e" stroke="#6f4f36" strokeWidth={1.4} />
        <rect x={-2} y={-52} width={16} height={23} rx={3} fill="#7c5a3f" />
        <rect x={4} y={-44} width={5} height={7} fill="#e8d9bd" opacity={0.7} />
        <rect x={92} y={-49} width={14} height={17} fill="#e9dfcf" />
      </g>
    </g>
  )
}

function RoundVase() {
  return (
    <g data-round-vase>
      <ellipse cx={0} cy={2} rx={40} ry={7} fill="#120a05" opacity={0.4} />
      <path d="M -36 0 Q -44 -34 -22 -50 L 22 -50 Q 44 -34 36 0 Z" fill="url(#rk-vase)" stroke="#c6b9a6" strokeWidth={1.5} />
      <path d="M -26 -6 Q -30 -28 -16 -44" fill="none" stroke="#ffffff" strokeWidth={4} strokeLinecap="round" opacity={0.6} />
      <rect x={-22} y={-56} width={44} height={8} rx={4} fill="#f2ece1" stroke="#c6b9a6" strokeWidth={1.2} />
      <path d="M 0 -56 Q -4 -84 -18 -100 M 4 -56 Q 8 -82 24 -92" fill="none" stroke="#75825a" strokeWidth={3.4} strokeLinecap="round" />
      <ellipse cx={-20} cy={-102} rx={14} ry={6} fill="#7c8a5f" transform="rotate(-28 -20 -102)" />
      <ellipse cx={26} cy={-94} rx={13} ry={6} fill="#67754d" transform="rotate(24 26 -94)" />
    </g>
  )
}

function NicheScene({ r }: { r: Box }) {
  const s = clampN(Math.min(r.w / 640, r.h / 560), 0.5, 1.45)
  const shelfTop = r.y + r.h - 22
  const ax = r.x + r.w * 0.47
  const ledX = r.x + Math.max(20, r.w * 0.07)
  const ledW = r.w - Math.max(40, r.w * 0.14)
  return (
    <>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#rk-back-mid)" />
      <PlankLines r={r} />
      <rect x={r.x} y={r.y} width={r.w} height={Math.min(r.h, 640)} fill="url(#rk-glow-strong)" />
      {/* 灯带 */}
      <rect x={ledX} y={r.y + 16} width={ledW} height={26} rx={13} fill="#ffd18a" opacity={0.65} filter="url(#rk-blur6)" />
      <rect x={ledX} y={r.y + 20} width={ledW} height={8} rx={4} fill="#fff4d6" data-led />
      {/* 台面 */}
      <rect x={r.x} y={shelfTop} width={r.w} height={22} fill="url(#rk-shelf-h)" />
      <rect x={r.x} y={shelfTop - 2} width={r.w} height={3} fill="#f0c896" opacity={0.55} />
      <rect x={r.x} y={shelfTop + 22} width={r.w} height={18} fill="url(#rk-shade-top)" />
      <ellipse cx={ax} cy={shelfTop - 3} rx={Math.min(230, r.w * 0.36)} ry={9} fill="#ffcf8a" opacity={0.4} filter="url(#rk-blur6)" />
      {/* 花艺主景 */}
      <g data-decor transform={`translate(${ax} ${shelfTop}) scale(${s})`}>
        <VaseAndFlowers />
      </g>
      {r.w > 430 && (
        <g transform={`translate(${r.x + r.w * 0.83} ${shelfTop}) scale(${clampN(s * 0.82, 0.5, 1.15)})`}>
          <Books />
        </g>
      )}
      {r.w > 390 && (
        <g transform={`translate(${r.x + r.w * 0.17} ${shelfTop}) scale(${clampN(s * 0.8, 0.5, 1.05)})`}>
          <RoundVase />
        </g>
      )}
      <Vignette r={r} />
    </>
  )
}

/* ---------------------------- 鞋架 ---------------------------- */

function ShoeShape({ fill }: { fill: string }) {
  return (
    <g>
      <path d="M 0 0 L 0 -20 Q 0 -46 20 -50 L 44 -56 Q 64 -62 84 -46 Q 120 -40 148 -26 Q 172 -16 170 -4 L 170 0 Z" fill={fill} stroke="rgba(28,18,10,0.45)" strokeWidth={2.2} />
      <path d="M 0 0 L 170 0 L 170 -6 L 0 -6 Z" fill="rgba(20,12,8,0.55)" />
      <path d="M 12 -46 Q 46 -58 82 -44" fill="none" stroke="rgba(255,255,255,0.38)" strokeWidth={4.5} strokeLinecap="round" />
      <path d="M 96 -20 Q 126 -12 152 -8" fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth={3} />
      <path d="M 40 -54 Q 60 -42 78 -46" fill="none" stroke="rgba(0,0,0,0.25)" strokeWidth={2.5} />
    </g>
  )
}

function ShoeScene({ r }: { r: Box }) {
  const floorY = r.y + r.h - 12
  const s = clampN(r.h / 260, 0.55, 1.1)
  const n = clampN(Math.floor(r.w / 430), 1, 5)
  const colors = ['#c8b59b', '#8b674d', '#403a35', '#ece5d9', '#7c6b5b']
  return (
    <>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#rk-back-dark)" />
      <PlankLines r={r} />
      <rect x={r.x} y={r.y} width={r.w} height={Math.min(r.h, 300)} fill="url(#rk-glow-top)" />
      <rect x={r.x + r.w * 0.08} y={r.y + 18} width={r.w * 0.84} height={20} rx={10} fill="#ffd18a" opacity={0.5} filter="url(#rk-blur6)" />
      <rect x={r.x + r.w * 0.08} y={r.y + 22} width={r.w * 0.84} height={7} rx={3.5} fill="#fff1cf" opacity={0.9} data-led />
      {/* 底板上表面 */}
      <rect x={r.x} y={floorY} width={r.w} height={12} fill="url(#rk-shelf-h)" />
      {Array.from({ length: n }, (_, i) => {
        const pairW = 230 * s
        const cx0 = r.x + (r.w * (i + 0.5)) / n - pairW / 2
        const c = colors[i % colors.length]
        return (
          <g key={i} data-shoes={i} transform={`translate(${cx0} ${floorY}) scale(${s})`}>
            <ellipse cx={120} cy={3} rx={140} ry={10} fill="#0c0603" opacity={0.5} filter="url(#rk-blur4)" />
            <ShoeShape fill={c} />
            <g transform="translate(72 -4)">
              <ShoeShape fill={c} />
            </g>
          </g>
        )
      })}
      <Vignette r={r} />
    </>
  )
}

/* ---------------------------- 层板格 / 开放格 ---------------------------- */

function FoldedStack({ cx, baseY, scale, seed }: { cx: number; baseY: number; scale: number; seed: number }) {
  const colors = ['#d9ccb8', '#b3a28b', '#8f9aa5', '#c5ad92', '#a89683', '#7f8e94']
  const layers = 3 + (seed % 2)
  const w = 250
  const lh = 30
  return (
    <g data-prop="folded" transform={`translate(${cx} ${baseY}) scale(${scale})`}>
      <ellipse cx={0} cy={2} rx={w * 0.55} ry={8} fill="#0c0603" opacity={0.45} />
      {Array.from({ length: layers }, (_, i) => {
        const off = (i % 2 === 0 ? -1 : 1) * 6
        const ww = w - i * 8
        const y = -lh * (i + 1)
        return (
          <g key={i}>
            <rect x={-ww / 2 + off + 3} y={y + 4} width={ww} height={lh - 2} rx={9} fill="#0c0603" opacity={0.25} />
            <rect x={-ww / 2 + off} y={y} width={ww} height={lh - 2} rx={9} fill={colors[(seed + i) % colors.length]} stroke="rgba(40,25,12,0.28)" strokeWidth={1.4} />
            <path d={`M ${-ww / 2 + off + 14} ${y + lh * 0.5} Q ${off} ${y + lh * 0.62} ${ww / 2 + off - 14} ${y + lh * 0.5}`} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth={2.5} />
            <path d={`M ${-ww / 2 + off + 10} ${y + 2} H ${ww / 2 + off - 10}`} stroke="rgba(0,0,0,0.22)" strokeWidth={2} />
          </g>
        )
      })}
    </g>
  )
}

function Basket({ cx, baseY, scale }: { cx: number; baseY: number; scale: number }) {
  const w = 236
  const h = 150
  return (
    <g data-prop="basket" transform={`translate(${cx} ${baseY}) scale(${scale})`}>
      <ellipse cx={0} cy={2} rx={w * 0.52} ry={8} fill="#0c0603" opacity={0.45} />
      <rect x={-w / 2} y={-h + 10} width={w} height={h - 10} rx={16} fill="url(#rk-basket)" stroke="#7c5d3b" strokeWidth={1.6} />
      {Array.from({ length: 5 }, (_, i) => (
        <line key={i} x1={-w / 2 + 8} y1={-h + 32 + i * 24} x2={w / 2 - 8} y2={-h + 32 + i * 24} stroke="rgba(64,42,20,0.28)" strokeWidth={3} />
      ))}
      <rect x={-w / 2 - 6} y={-h - 4} width={w + 12} height={20} rx={10} fill="#b79369" stroke="#7c5d3b" strokeWidth={1.6} />
      <path d={`M ${-w * 0.2} ${-h} Q ${-w * 0.16} ${-h - 26} 0 ${-h - 26} Q ${w * 0.16} ${-h - 26} ${w * 0.2} ${-h}`} fill="none" stroke="#8a6a45" strokeWidth={5} strokeLinecap="round" />
      <rect x={-w / 2 + 14} y={-h + 28} width={w - 28} height={6} rx={3} fill="#ffffff" opacity={0.18} />
    </g>
  )
}

function BookRow({ cx, baseY, scale }: { cx: number; baseY: number; scale: number }) {
  const books = [
    { w: 24, h: 128, c: '#7e5c43' },
    { w: 20, h: 112, c: '#d8cdbb' },
    { w: 28, h: 140, c: '#43586a' },
    { w: 22, h: 120, c: '#a58465' },
    { w: 26, h: 132, c: '#746a5c' },
  ]
  let x = -96
  return (
    <g data-prop="books" transform={`translate(${cx} ${baseY}) scale(${scale})`}>
      <ellipse cx={0} cy={2} rx={110} ry={8} fill="#0c0603" opacity={0.45} />
      {books.map((b, i) => {
        const bx = x
        x += b.w + 3
        const lean = i === books.length - 1 ? 8 : 0
        return (
          <g key={i} transform={`rotate(${lean} ${bx + b.w} 0)`}>
            <rect x={bx + 2} y={-b.h + 3} width={b.w} height={b.h} rx={3} fill="#0c0603" opacity={0.3} />
            <rect x={bx} y={-b.h} width={b.w} height={b.h} rx={3} fill={b.c} stroke="rgba(30,18,10,0.35)" strokeWidth={1.4} />
            <rect x={bx + 4} y={-b.h + 16} width={b.w - 8} height={4} fill="#f0e4cd" opacity={0.55} />
            <rect x={bx + 4} y={-b.h * 0.34} width={b.w - 8} height={3} fill="#f0e4cd" opacity={0.45} />
          </g>
        )
      })}
    </g>
  )
}

function GiftBox({ cx, baseY, scale, tone }: { cx: number; baseY: number; scale: number; tone: number }) {
  const w = 210
  const h = 118
  const fills = ['#d9cdb9', '#bfa98d', '#cab8a4']
  return (
    <g data-prop="box" transform={`translate(${cx} ${baseY}) scale(${scale})`}>
      <ellipse cx={0} cy={2} rx={w * 0.52} ry={8} fill="#0c0603" opacity={0.45} />
      <rect x={-w / 2 + 4} y={-h + 8} width={w} height={h} rx={8} fill="#0c0603" opacity={0.28} />
      <rect x={-w / 2} y={-h + 18} width={w} height={h - 18} rx={6} fill={fills[tone % fills.length]} stroke="rgba(50,32,18,0.35)" strokeWidth={1.6} />
      <rect x={-w / 2 - 6} y={-h} width={w + 12} height={24} rx={6} fill={fills[(tone + 1) % fills.length]} stroke="rgba(50,32,18,0.35)" strokeWidth={1.6} />
      <rect x={-18} y={-h + 34} width={36} height={24} rx={4} fill="#f1eadf" opacity={0.75} />
      <rect x={-w / 2 + 16} y={-h + 40} width={6} height={h - 46} fill="rgba(0,0,0,0.12)" />
    </g>
  )
}

/* ---------------------------- 抽拉置物架（金属网篮） ---------------------------- */
function PullOutScene({ r }: { r: Box }) {
  const pad = Math.max(4, r.w * 0.025)
  const x = r.x + pad
  const w = Math.max(8, r.w - pad * 2)
  const h = Math.max(8, r.h - pad * 2)
  const tiers = 3
  const gap = h / tiers
  const frameStroke = '#3b3f45'
  return (
    <g data-pullout-rack>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="#24160d" />
      {/* 两侧导轨 */}
      <rect x={x - 2} y={r.y + 4} width={4} height={r.h - 8} fill="#8b9199" />
      <rect x={x + w - 2} y={r.y + 4} width={4} height={r.h - 8} fill="#8b9199" />
      <rect x={x - 2} y={r.y + 4} width={1.5} height={r.h - 8} fill="#ffffff" opacity={0.5} />
      {Array.from({ length: tiers }, (_, i) => {
        const ty = r.y + pad + gap * i
        const bh = Math.max(10, gap * 0.52)
        const by = ty + gap - bh - 6
        const bx = x + 3
        const bw = w - 6
        return (
          <g key={i} data-pullout-tier={i}>
            {/* 篮体阴影 */}
            <rect x={bx + 4} y={by + 5} width={bw} height={bh} rx={4} fill="#0d0805" opacity={0.4} />
            {/* 金属篮框 */}
            <rect x={bx} y={by} width={bw} height={bh} rx={4} fill="#2b2f34" fillOpacity={0.28} stroke={frameStroke} strokeWidth={2.4} />
            <rect x={bx + 3} y={by + 3} width={bw - 6} height={bh - 6} rx={3} fill="none" stroke="#9aa1a9" strokeWidth={1.1} opacity={0.85} />
            {/* 横向金属丝 */}
            {Array.from({ length: 4 }, (_, k) => {
              const ly = by + ((k + 1) * bh) / 5
              return <line key={k} x1={bx + 3} y1={ly} x2={bx + bw - 3} y2={ly} stroke="#aab1b9" strokeWidth={1.1} opacity={0.75} />
            })}
            {/* 竖向金属丝 */}
            {Array.from({ length: Math.max(3, Math.round(bw / 34)) }, (_, k) => {
              const lx = bx + ((k + 1) * bw) / (Math.max(3, Math.round(bw / 34)) + 1)
              return <line key={k} x1={lx} y1={by + 3} x2={lx} y2={by + bh - 3} stroke="#8f969e" strokeWidth={0.9} opacity={0.7} />
            })}
            {/* 高光 */}
            <rect x={bx + 2} y={by + 2} width={bw - 4} height={2} rx={1} fill="#ffffff" opacity={0.32} />
            {/* 篮内物品 */}
            {i === 0 && <FoldedStack cx={bx + bw * 0.28} baseY={by + 4} scale={Math.min(1, bh / 110)} seed={3} />}
            {i === 1 && <BookRow cx={bx + bw * 0.22} baseY={by + 4} scale={Math.min(1, bh / 115)} />}
            {i === 2 && <Basket cx={bx + bw * 0.5} baseY={by + 4} scale={Math.min(1, bh / 120)} />}
          </g>
        )
      })}
      {/* 前拉手 */}
      <rect x={x + w / 2 - 26} y={r.y + r.h - 8} width={52} height={5} rx={2.5} fill="#b9c0c7" stroke={frameStroke} strokeWidth={0.8} />
    </g>
  )
}

function ShelfScene({ cell, r, openGlow }: { cell: SketchCell; r: Box; openGlow?: boolean }) {
  const n = clampN(Math.round(r.h / 330) - 1, 0, 5)
  const ys: number[] = []
  for (let i = 1; i <= n; i++) ys.push(r.y + (r.h * i) / (n + 1))
  const edges = [r.y, ...ys, r.y + r.h]
  const bays = n + 1
  return (
    <>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="url(#rk-back-mid)" />
      <PlankLines r={r} />
      {openGlow && <rect x={r.x} y={r.y} width={r.w} height={Math.min(360, r.h * 0.5)} fill="url(#rk-glow-strong)" opacity={0.8} />}
      {openGlow && <rect x={r.x + Math.max(18, r.w * 0.06)} y={r.y + 20} width={r.w - Math.max(36, r.w * 0.12)} height={8} rx={4} fill="#fff3d4" data-led />}
      {Array.from({ length: bays }, (_, b) => {
        const top = edges[b] + (b === 0 ? 0 : 14)
        const bottom = edges[b + 1] - (b === bays - 1 ? 0 : 0)
        const bayH = bottom - top
        if (bayH < 80) return null
        const scale = clampN(Math.min(r.w / 520, bayH / 260), 0.48, 1.15)
        const baseY = bottom - 16
        const cx = r.x + r.w * (0.5 + (((cell.index + b) % 3) - 1) * 0.04)
        const kind = (cell.index + b) % 5
        return (
          <g key={b}>
            {kind === 0 && <FoldedStack cx={cx} baseY={baseY} scale={scale} seed={cell.index + b} />}
            {kind === 1 && <Basket cx={cx} baseY={baseY} scale={scale} />}
            {kind === 2 && <BookRow cx={cx} baseY={baseY} scale={scale} />}
            {kind === 3 && <GiftBox cx={cx} baseY={baseY} scale={scale} tone={cell.index + b} />}
            {kind === 4 && <FoldedStack cx={cx + r.w * 0.09} baseY={baseY} scale={scale * 0.92} seed={cell.index + b + 2} />}
            {kind === 4 && <GiftBox cx={cx - r.w * 0.2} baseY={baseY} scale={scale * 0.8} tone={cell.index + b + 1} />}
          </g>
        )
      })}
      {ys.map((y, i) => (
        <g key={`s${i}`}>
          <rect x={r.x} y={y + 6} width={r.w} height={16} fill="#0c0603" opacity={0.4} />
          <rect x={r.x} y={y - 6} width={r.w} height={15} rx={2} fill="url(#rk-shelf-h)" />
          <rect x={r.x} y={y - 6} width={r.w} height={2.5} fill="#e7bb8a" opacity={0.55} />
        </g>
      ))}
      <Vignette r={r} />
    </>
  )
}
