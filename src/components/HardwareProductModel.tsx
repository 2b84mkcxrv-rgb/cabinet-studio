import { useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { Edges } from '@react-three/drei'
import type { Drawer, Hardware, HardwareProduct } from '../types'
import { magicCornerLinkage, resolveFinish } from '../engine/hardware'

/**
 * 参数化五金 3D 模型。
 * 所有几何用 mm 书写、内部换算为 m；每种五金都有真实外形结构、固定件、活动件与运动动画：
 * - 抽屉：侧板 / 底板 / 背板 / 抽面 / 拉手 / 内外滑轨，拉出时抽盒沿滑轨移动、外轨固定；
 * - 拉篮：金属线框篮体（底网 + 侧网 + 边框 + 拉手）+ 固定外轨；
 * - Magic Corner：固定框架 + 主拉出篮 + 内联动篮 + 联动连杆（按联动轨迹运动）；
 * - 转盘 / 飞碟 / 旋转鞋架 / 旋转衣架：固定底座 + 立轴 + 旋转托盘 / 挂臂；
 * - 裤架 / 领带架 / 鞋架 / 收纳篮 / 升降衣架 / 衣通 / 铰链 / 支撑 / 滑轨；
 * - 水槽 / 台盆 / 龙头：真实盆胆、下水口、龙头孔与饰面材质（颜色 / 金属度 / 粗糙度可覆盖）。
 */

const M = (mm: number) => mm / 1000
const D2R = Math.PI / 180
type Mat = { color: string; metalness: number; roughness: number; wireframe?: boolean; side?: THREE.Side }
const paint = (color: string, metalness = 0.75, roughness = 0.32, wireframe = false, side: THREE.Side = THREE.FrontSide): Mat => ({ color, metalness, roughness, wireframe, side })
const STEEL_DARK = '#5a5f66'
const HANDLE_DARK = '#34373b'
const WOOD_LIGHT = '#d9bd92'

function pnum(product: HardwareProduct, key: string, fallback: number): number {
  const v = product.params[key]
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function Box({ x = 0, y = 0, z = 0, w, h, d, rx, ry, rz, mat }: {
  x?: number; y?: number; z?: number; w: number; h: number; d: number; rx?: number; ry?: number; rz?: number; mat: Mat
}) {
  return (
    <mesh position={[M(x), M(y), M(z)]} rotation={[rx ?? 0, ry ?? 0, rz ?? 0]} castShadow receiveShadow>
      <boxGeometry args={[M(w), M(h), M(d)]} />
      <meshStandardMaterial {...mat} />
    </mesh>
  )
}

function Cy({ x = 0, y = 0, z = 0, rt, rb, h, seg = 20, rx, ry, rz, mat, open = false }: {
  x?: number; y?: number; z?: number; rt: number; rb?: number; h: number; seg?: number; rx?: number; ry?: number; rz?: number; mat: Mat; open?: boolean
}) {
  return (
    <mesh position={[M(x), M(y), M(z)]} rotation={[rx ?? 0, ry ?? 0, rz ?? 0]} castShadow receiveShadow>
      <cylinderGeometry args={[M(rt), M(rb ?? rt), M(h), seg, 1, open]} />
      <meshStandardMaterial {...mat} />
    </mesh>
  )
}

function Torus({ x = 0, y = 0, z = 0, r, tube, rx, ry, rz, sx, sz, mat, arc = Math.PI * 2, seg = 24 }: {
  x?: number; y?: number; z?: number; r: number; tube: number; rx?: number; ry?: number; rz?: number; sx?: number; sz?: number; mat: Mat; arc?: number; seg?: number
}) {
  return (
    <mesh position={[M(x), M(y), M(z)]} rotation={[rx ?? 0, ry ?? 0, rz ?? 0]} scale={[sx ?? 1, 1, sz ?? 1]} castShadow>
      <torusGeometry args={[M(r), M(tube), 10, seg, arc]} />
      <meshStandardMaterial {...mat} />
    </mesh>
  )
}

/** 金属线框篮体：底网 + 四周边框 + 侧网格 + 前拉手 */
function WireBasket({ w, h, d, x = 0, y = 0, z = 0, color, wireframe, spacing = 50, style = 'wire', notch = 0 }: {
  w: number; h: number; d: number; x?: number; y?: number; z?: number; color: string; wireframe?: boolean; spacing?: number; style?: string; notch?: number
}) {
  const mat = paint(color, 0.82, 0.28, wireframe)
  const dark = paint(HANDLE_DARK, 0.8, 0.3, wireframe)
  const t = 7
  const nx = Math.max(2, Math.min(11, Math.round(w / spacing)))
  const nz = Math.max(2, Math.min(10, Math.round(d / spacing)))
  const wire = style !== 'flat'
  const segs: Array<[number, number]> = notch > 0 && style === 'U'
    ? [[-w / 2, -notch / 2], [notch / 2, w / 2]]
    : [[-w / 2, w / 2]]
  const rails: ReactNode[] = []
  // 底部网格
  for (let i = 0; i <= nz; i++) {
    const zz = -d / 2 + (d * i) / nz
    rails.push(<Box key={`gx${i}`} x={x} y={y - h / 2 + 5} z={z + zz} w={w} h={t} d={t} mat={mat} />)
  }
  for (let i = 0; i <= nx; i++) {
    const xx = -w / 2 + (w * i) / nx
    rails.push(<Box key={`gz${i}`} x={x + xx} y={y - h / 2 + 5} z={z} w={t} h={t} d={d} mat={mat} />)
  }
  // 上下边框（前 / 后 / 左 / 右）
  for (const yy of [y - h / 2 + 6, y + h / 2]) {
    for (const sz of [-1, 1]) rails.push(<Box key={`rz${yy.toFixed(0)}${sz}`} x={x} y={yy} z={z + sz * d / 2} w={w + t} h={t + 2} d={t + 2} mat={mat} />)
    for (const sx of [-1, 1]) rails.push(<Box key={`rx${yy.toFixed(0)}${sx}`} x={x + sx * w / 2} y={yy} z={z} w={t + 2} h={t + 2} d={d + t} mat={mat} />)
  }
  // 角立柱
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    rails.push(<Box key={`post${sx}${sz}`} x={x + sx * w / 2} y={y} z={z + sz * d / 2} w={t + 2} h={h} d={t + 2} mat={mat} />)
  }
  if (wire) {
    // 左右侧网：竖杆
    for (let i = 1; i < nz; i++) {
      const zz = -d / 2 + (d * i) / nz
      rails.push(<Box key={`sl${i}`} x={x - w / 2} y={y} z={z + zz} w={5} h={h - 12} d={5} mat={mat} />)
      rails.push(<Box key={`sr${i}`} x={x + w / 2} y={y} z={z + zz} w={5} h={h - 12} d={5} mat={mat} />)
    }
    // 前后侧网：竖杆（U 型缺口处跳过中间）
    for (let i = 1; i < nx; i++) {
      const xx = -w / 2 + (w * i) / nx
      if (style === 'U' && notch > 0 && Math.abs(xx) < notch / 2) continue
      rails.push(<Box key={`vf${i}`} x={x + xx} y={y} z={z + d / 2} w={5} h={h - 12} d={5} mat={mat} />)
      rails.push(<Box key={`vb${i}`} x={x + xx} y={y} z={z - d / 2} w={5} h={h - 12} d={5} mat={mat} />)
    }
  }
  // 前边框分段（U 型水槽柜拉篮中间留缺口）
  if (notch > 0) {
    for (let i = 0; i < segs.length; i++) {
      const [a, b] = segs[i]
      for (const yy of [y - h / 2 + 6, y + h / 2]) {
        rails.push(<Box key={`nf${i}${yy.toFixed(0)}`} x={x + (a + b) / 2} y={yy} z={z + d / 2} w={b - a} h={t + 2} d={t + 2} mat={mat} />)
      }
    }
  }
  // 拉手 + 两个支脚
  if (wire) {
    const hw = Math.min(w * 0.52, 300)
    rails.push(<Cy key="handle" x={x} y={y + h / 2 + 20} z={z + d / 2 + 16} rt={9} h={hw} rz={Math.PI / 2} mat={dark} />)
    for (const sx of [-1, 1]) rails.push(<Box key={`hstand${sx}`} x={x + sx * hw * 0.42} y={y + h / 2 + 10} z={z + d / 2 + 8} w={10} h={10} d={20} mat={dark} />)
  }
  return <group>{rails}</group>
}

function usePullGroup(targetMm: number) {
  const ref = useRef<THREE.Group>(null)
  const cur = useRef(0)
  useFrame((_, dt) => {
    if (!ref.current) return
    cur.current = THREE.MathUtils.damp(cur.current, M(targetMm), 6, dt)
    ref.current.position.z = cur.current
  })
  return ref
}

// ───────────────────────── 抽屉 / 拉篮 ─────────────────────────

/** 参数化抽屉：抽盒（侧板、底板、背板、抽面、拉手）沿固定外轨拉出 */
export function DrawerProduct3D({ drawer, product, materialColor, wireframe, selected }: {
  drawer: Drawer; product: HardwareProduct; materialColor: string; wireframe?: boolean; selected?: boolean
}) {
  const moving = useRef<THREE.Group>(null)
  const cur = useRef(0)
  useFrame((_, dt) => {
    if (!moving.current) return
    cur.current = THREE.MathUtils.damp(cur.current, M(drawer.extension), 6, dt)
    moving.current.position.z = cur.current
  })
  const [L, H, D] = drawer.size
  const sideT = drawer.sideThickness ?? pnum(product, 'sideThickness', 12)
  const bottomT = drawer.bottomThickness ?? pnum(product, 'bottomThickness', 9)
  const backT = drawer.backThickness ?? pnum(product, 'backThickness', 9)
  const frontT = drawer.frontThickness ?? 18
  const gap = drawer.gap ?? 3
  const innerW = Math.max(40, L - 2 * sideT)
  const wood = paint(WOOD_LIGHT, 0.02, 0.68, wireframe)
  const woodDark = paint('#b89668', 0.02, 0.72, wireframe)
  const frontMat = paint(materialColor, 0.04, 0.55, wireframe)
  const steel = paint(STEEL_DARK, 0.85, 0.32, wireframe)
  const steelLight = paint('#9aa0a8', 0.88, 0.25, wireframe)
  const handle = paint(HANDLE_DARK, 0.75, 0.3, wireframe)
  const slideL = Math.min(D * 0.92, drawer.slideLength ?? D)
  return (
    <group>
      {/* 固定外轨（安装在柜体侧板上，不随抽屉移动） */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box x={s * (L / 2 + 9)} y={0} z={0} w={10} h={46} d={slideL} mat={steel} />
          <Box x={s * (L / 2 + 15)} y={0} z={-slideL / 2 + 30} w={4} h={70} d={60} mat={steel} />
          <Box x={s * (L / 2 + 15)} y={0} z={slideL / 2 - 30} w={4} h={70} d={60} mat={steel} />
        </group>
      ))}
      {/* 移动抽盒 */}
      <group ref={moving}>
        {/* 底板 */}
        <Box x={0} y={-H / 2 + bottomT / 2 + 12} z={0} w={innerW} h={bottomT} d={D} mat={wood} />
        {/* 左右侧板 */}
        {[-1, 1].map((s) => (
          <Box key={s} x={s * (L / 2 - sideT / 2)} y={0} z={0} w={sideT} h={H} d={D} mat={wood} />
        ))}
        {/* 背板 */}
        <Box x={0} y={0} z={-D / 2 + backT / 2} w={innerW} h={H - 16} d={backT} mat={woodDark} />
        {/* 抽面 */}
        <Box x={0} y={0} z={D / 2 + frontT / 2 + 2} w={L + gap * 2} h={H + 8} d={frontT} mat={frontMat} />
        {/* 拉手（横杆 + 两个支脚） */}
        <Cy x={0} y={H * 0.16} z={D / 2 + frontT + 24} rt={8} h={Math.min(180, L * 0.4)} rz={Math.PI / 2} mat={handle} />
        {[-1, 1].map((s) => (
          <Box key={s} x={s * Math.min(70, L * 0.16)} y={H * 0.16} z={D / 2 + frontT + 12} w={12} h={12} d={22} mat={handle} />
        ))}
        {/* 内滑轨（随抽屉移动） */}
        {[-1, 1].map((s) => (
          <Box key={s} x={s * (L / 2 + 3)} y={0} z={0} w={7} h={30} d={slideL * 0.82} mat={steelLight} />
        ))}
        {/* 抽底扣槽加强条 */}
        <Box x={0} y={-H / 2 + bottomT + 12} z={0} w={innerW - 10} h={6} d={20} mat={woodDark} />
        {selected && (
          <mesh position={[M(L / 2 + 20), 0, M(D / 2 + 20)]}>
            <boxGeometry args={[M(L + 40), M(H + 20), M(D + 40)]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            <Edges color="#4da3ff" threshold={15} />
          </mesh>
        )}
      </group>
    </group>
  )
}

/** 厨房拉篮 / 多层拉篮 / 调味拉篮 / 碗碟拉篮 / 高柜拉篮 / 水槽柜 U 型拉篮 */
function BasketModel({ product, size, openMm, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; openMm: number; color: string; wireframe?: boolean }) {
  const g = usePullGroup(openMm)
  const [L, H, D] = size
  const style = String(product.params.style ?? 'wire')
  const count = Math.max(1, Math.min(8, Math.round(pnum(product, 'basketCount', 1))))
  const spacing = pnum(product, 'barSpacing', 50) || 50
  const notch = style === 'U' ? pnum(product, 'notchWidth', 200) : 0
  let heights: number[] = [H - 16]
  if (count > 1) {
    if (typeof product.params.trayHeights === 'string') {
      const arr = product.params.trayHeights.split(',').map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0)
      heights = arr.length === count ? arr : Array.from({ length: count }, () => H / count - 12)
    } else {
      heights = Array.from({ length: count }, () => H / count - 12)
    }
  }
  const gap = 16
  const sum = heights.reduce((a, b) => a + b, 0)
  const scale = Math.min(1, (H - gap * (count - 1) - 20) / Math.max(1, sum))
  const stacked = heights.map((v) => v * scale)
  const total = stacked.reduce((a, b) => a + b, 0) + gap * (count - 1)
  let cursor = -total / 2
  const trays = stacked.map((th, i) => {
    const cy = cursor + th / 2
    cursor += th + gap
    return { cy, th, i }
  })
  const trayW = Math.max(60, L - 4)
  const trayD = Math.max(60, D - 8)
  const steel = paint(STEEL_DARK, 0.85, 0.3, wireframe)
  const handle = paint(HANDLE_DARK, 0.75, 0.3, wireframe)
  return (
    <group>
      {/* 固定外轨 + 安装座 */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box x={s * (trayW / 2 + 8)} y={0} z={0} w={11} h={40} d={Math.max(60, trayD)} mat={steel} />
          <Box x={s * (trayW / 2 + 12)} y={0} z={-trayD / 2 + 24} w={4} h={64} d={48} mat={steel} />
          <Box x={s * (trayW / 2 + 12)} y={0} z={trayD / 2 - 24} w={4} h={64} d={48} mat={steel} />
        </group>
      ))}
      {/* 移动篮体 */}
      <group ref={g}>
        {trays.map(({ cy, th, i }) => {
          const isDishTop = style === 'dish' && i === trays.length - 1
          return (
            <group key={i}>
              <WireBasket w={trayW} h={Math.max(40, th)} d={trayD} x={0} y={cy} z={0} color={color} wireframe={wireframe} spacing={spacing} style={style} notch={notch} />
              {style === 'bottle' && (
                <>
                  {[-1, 0, 1].map((k) => (
                    <Box key={k} x={k * trayW * 0.3} y={cy - 6} z={0} w={6} h={Math.max(30, th - 30)} d={trayD - 20} mat={paint(color, 0.8, 0.3, wireframe)} />
                  ))}
                </>
              )}
              {isDishTop && (
                <>
                  {Array.from({ length: Math.max(3, Math.floor(trayD / 90)) }, (_, k) => {
                    const zz = -trayD / 2 + 60 + k * ((trayD - 120) / Math.max(1, Math.floor(trayD / 90) - 1 || 1))
                    return <Box key={k} x={0} y={cy + 10} z={zz} w={trayW - 30} h={Math.max(40, th - 30)} d={5} mat={paint(color, 0.85, 0.3, wireframe)} />
                  })}
                </>
              )}
              {style === 'wire' && i === trays.length - 1 && (
                <Cy x={0} y={cy + th / 2 + 22} z={trayD / 2 + 14} rt={9} h={Math.min(trayW * 0.5, 300)} rz={Math.PI / 2} mat={handle} />
              )}
            </group>
          )
        })}
        {/* 内部滑轨 */}
        {[-1, 1].map((s) => (
          <Box key={s} x={s * (trayW / 2 + 2)} y={0} z={0} w={6} h={26} d={Math.max(60, trayD) * 0.8} mat={paint('#9aa0a8', 0.88, 0.25, wireframe)} />
        ))}
      </group>
    </group>
  )
}

// ───────────────────────── Magic Corner / 转角联动 ─────────────────────────

function orientBar(mesh: THREE.Mesh | null, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  if (!mesh) return
  const a = new THREE.Vector3(M(ax), M(ay), M(az))
  const b = new THREE.Vector3(M(bx), M(by), M(bz))
  const dir = b.clone().sub(a)
  const len = dir.length()
  mesh.position.copy(a).add(b).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
  mesh.scale.set(1, Math.max(0.001, len), 1)
}

/** Magic Corner 魔术转角：固定框架 + 主拉出篮 + 内联动篮 + 联动连杆 */
function MagicCornerModel({ product, size, openRatio, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; openRatio: number; color: string; wireframe?: boolean }) {
  const main = useRef<THREE.Group>(null)
  const inner = useRef<THREE.Group>(null)
  const arm1 = useRef<THREE.Mesh>(null)
  const arm2 = useRef<THREE.Mesh>(null)
  const cur = useRef(0)
  const [, H] = size
  const mainW = pnum(product, 'mainWidth', 360)
  const innerW = pnum(product, 'innerWidth', 360)
  const trayCount = Math.max(1, Math.min(4, Math.round(pnum(product, 'trayCount', 2))))
  const trayH = pnum(product, 'trayHeight', 170)
  const D = Math.max(240, Math.min(size[2], pnum(product, 'slideLength', size[2])))
  const baseMainX = mainW / 2 - 10
  const baseInnerX = -(innerW / 2 - 10)
  const baseMainZ = D / 2 - 190
  const baseInnerZ = -D / 2 + 210
  // 内篮侧摆视觉幅度（限制在柜内可见范围，仍按联动滞后运动）
  const swingVis = Math.min(product.motion.linkage?.swing ?? 280, 170)
  useFrame((_, dt) => {
    if (!main.current || !inner.current) return
    cur.current = THREE.MathUtils.damp(cur.current, Math.max(0, Math.min(1, openRatio)), 5, dt)
    const link = magicCornerLinkage(product, cur.current)
    const innerZ = link.innerZ
    const innerX = -Math.min(swingVis, (link.innerX < 0 ? -link.innerX : 0) * swingVis / Math.max(1, product.motion.linkage?.swing ?? 280))
    main.current.position.set(M(baseMainX), 0, M(baseMainZ + link.mainZ))
    inner.current.position.set(M(baseInnerX + innerX), 0, M(baseInnerZ + innerZ))
    // 联动连杆：固定点（背板两侧）→ 内篮侧框
    orientBar(arm1.current, -innerW / 2 - 20, H / 4, -D / 2 + 20, baseInnerX + innerX - innerW / 2 + 20, H / 4 - 30, baseInnerZ + innerZ - 60)
    orientBar(arm2.current, innerW / 2 + 10, -H / 4, -D / 2 + 20, baseInnerX + innerX + innerW / 2 - 20, -H / 4 + 30, baseInnerZ + innerZ - 60)
  })
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const linkMat = paint('#8a6f3f', 0.6, 0.42, wireframe)
  const trayYs: number[] = []
  for (let i = 0; i < trayCount; i++) {
    const th = Math.min(trayH, (H - 30) / trayCount - 14)
    trayYs.push(-H / 2 + 20 + th / 2 + i * ((H - 30) / trayCount))
  }
  const trayHUse = Math.min(trayH, (H - 30) / trayCount - 14)
  const mainD = Math.min(D - 60, 400)
  const innerD = Math.min(D - 60, 400)
  return (
    <group>
      {/* 固定框架（背板横梁 + 两侧立柱 + 安装板 + 固定螺孔） */}
      <Box x={0} y={H / 2 - 14} z={-D / 2 + 14} w={mainW + innerW + 40} h={22} d={24} mat={steel} />
      <Box x={0} y={-H / 2 + 14} z={-D / 2 + 14} w={mainW + innerW + 40} h={22} d={24} mat={steel} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box x={s * (mainW / 2 + 20)} y={0} z={-D / 2 + 14} w={18} h={H} d={20} mat={steel} />
          <Cy x={s * (mainW / 2 + 20)} y={H / 2 - 40} z={-D / 2 + 26} rt={7} h={6} rx={Math.PI / 2} mat={paint('#d9dcdf', 0.9, 0.2, wireframe)} />
          <Cy x={s * (mainW / 2 + 20)} y={-H / 2 + 40} z={-D / 2 + 26} rt={7} h={6} rx={Math.PI / 2} mat={paint('#d9dcdf', 0.9, 0.2, wireframe)} />
        </group>
      ))}
      {/* 固定横向滑轨 */}
      {[-1, 1].map((s) => (
        <Box key={s} x={s * (mainW + innerW) / 4} y={H / 2 - 43} z={-D / 2 + 60} w={(mainW + innerW) / 2} h={26} d={14} mat={steel} />
      ))}
      {/* 主拉出篮 */}
      <group ref={main}>
        {trayYs.map((ty, i) => (
          <WireBasket key={i} w={mainW} h={trayHUse} d={mainD} x={0} y={ty} z={0} color={color} wireframe={wireframe} spacing={48} />
        ))}
        <Cy x={0} y={H / 2 - 12} z={mainD / 2 + 18} rt={10} h={Math.min(280, mainW * 0.7)} rz={Math.PI / 2} mat={paint(HANDLE_DARK, 0.8, 0.3, wireframe)} />
        {[-1, 1].map((s) => (
          <Box key={s} x={s * (mainW / 2 + 6)} y={0} z={0} w={10} h={30} d={mainD} mat={paint('#9aa0a8', 0.88, 0.25, wireframe)} />
        ))}
      </group>
      {/* 内部联动篮 */}
      <group ref={inner}>
        {trayYs.map((ty, i) => (
          <WireBasket key={i} w={innerW} h={trayHUse} d={innerD} x={0} y={ty} z={0} color={color} wireframe={wireframe} spacing={48} />
        ))}
        {[-1, 1].map((s) => (
          <Box key={s} x={s * (innerW / 2 + 6)} y={0} z={0} w={10} h={30} d={innerD} mat={paint('#9aa0a8', 0.88, 0.25, wireframe)} />
        ))}
      </group>
      {/* 联动连杆（每帧朝向内篮） */}
      <mesh ref={arm1} castShadow><cylinderGeometry args={[0.009, 0.009, 1, 8]} /><meshStandardMaterial {...linkMat} /></mesh>
      <mesh ref={arm2} castShadow><cylinderGeometry args={[0.009, 0.009, 1, 8]} /><meshStandardMaterial {...linkMat} /></mesh>
    </group>
  )
}

// ───────────────────────── 转盘 / 飞碟 / 旋转架 ─────────────────────────

function CarouselModel({ product, size, angleDeg, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; angleDeg: number; color: string; wireframe?: boolean }) {
  const g = useRef<THREE.Group>(null)
  const cur = useRef(0)
  useFrame((_, dt) => {
    if (!g.current) return
    cur.current = THREE.MathUtils.damp(cur.current, angleDeg * D2R, 5, dt)
    g.current.rotation.y = cur.current
  })
  const [L, H, D] = size
  const shape = String(product.params.shape ?? 'round')
  const trays = Math.max(1, Math.min(5, Math.round(pnum(product, 'trays', 2))))
  const trayH = Math.min(pnum(product, 'trayHeight', 160), (H - 40) / trays - 12)
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const tray = paint(color, 0.82, 0.28, wireframe)
  const chrome = paint('#d9dcdf', 0.92, 0.18, wireframe)
  const radius = (shape === 'round' ? Math.min(L, D) / 2 : shape === 'quarter' ? Math.min(L, D) / 2 : Math.max(L, D) * 0.46) - 16
  // 扇形托盘：270° 转角盘用两个对置 135° 扇形拼成；180° 用半圆；1/4 用 90°；圆形整圆
  const full = shape === 'round'
  const theta = full ? Math.PI * 2 : shape === 'kidney' ? Math.PI * 0.75 : shape === 'semicircle' ? Math.PI : Math.PI / 2
  const sectorCount = shape === 'kidney' ? 2 : 1
  const trayYs = Array.from({ length: trays }, (_, i) => -H / 2 + 26 + trayH / 2 + i * ((H - 30) / trays))
  return (
    <group>
      {/* 固定底座 + 中心立轴 */}
      <Cy x={0} y={-H / 2 + 10} z={0} rt={Math.min(radius * 0.95, 320)} rb={Math.min(radius * 0.98, 330)} h={20} seg={44} mat={steel} />
      {trayYs.slice(0, 1).map((_, i) => (
        <Cy key={i} x={0} y={-H / 2 + 22} z={0} rt={50} rb={56} h={8} seg={28} mat={chrome} />
      ))}
      <Cy x={0} y={0} z={0} rt={20} rb={20} h={H - 30} seg={20} mat={paint('#8f959d', 0.9, 0.22, wireframe)} />
      <group ref={g}>
        {trayYs.map((ty, i) => (
          <group key={i}>
            {sectorCount === 1 ? (
              <mesh position={[0, M(ty), 0]} castShadow receiveShadow>
                <cylinderGeometry args={[M(radius), M(radius), M(trayH), 44, 1, false, full ? 0 : -theta / 2, theta]} />
                <meshStandardMaterial {...tray} />
              </mesh>
            ) : (
              [0, Math.PI].map((off) => (
                <mesh key={off} position={[0, M(ty), 0]} rotation={[0, off, 0]} castShadow receiveShadow>
                  <cylinderGeometry args={[M(radius), M(radius), M(trayH), 32, 1, false, -theta / 2, theta]} />
                  <meshStandardMaterial {...tray} />
                </mesh>
              ))
            )}
            {/* 托盘围栏：外圈护栏（细圆环 / 扇形边） */}
            <mesh position={[0, M(ty + trayH / 2 + 18), 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
              <torusGeometry args={[M(radius - 4), 0.006, 8, 48, full ? Math.PI * 2 : theta]} />
              <meshStandardMaterial {...steel} />
            </mesh>
            {/* 立柱固定环 */}
            <Cy x={0} y={ty} z={0} rt={34} rb={34} h={trayH + 8} seg={22} mat={steel} />
          </group>
        ))}
      </group>
    </group>
  )
}

function FlyfishModel({ product, size, angleDeg, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; angleDeg: number; color: string; wireframe?: boolean }) {
  const g = useRef<THREE.Group>(null)
  const cur = useRef(0)
  useFrame((_, dt) => {
    if (!g.current) return
    cur.current = THREE.MathUtils.damp(cur.current, angleDeg * D2R, 5, dt)
    g.current.rotation.y = cur.current
  })
  const [L, H, D] = size
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const tray = paint(color, 0.82, 0.28, wireframe)
  const trayH = 30
  const trays = Math.max(1, Math.min(4, Math.round(pnum(product, 'trays', 2))))
  const r = Math.min(L, D) * 0.62
  const pivotX = -L / 2 + 70
  const pivotZ = -D / 2 + 60
  const ys = Array.from({ length: trays }, (_, i) => -H / 2 + 40 + i * ((H - 60) / Math.max(1, trays)))
  return (
    <group>
      {/* 固定角柱 + 底座 + 安装板 */}
      <Cy x={pivotX} y={0} z={pivotZ} rt={24} rb={24} h={H - 16} seg={20} mat={steel} />
      <Cy x={pivotX} y={-H / 2 + 10} z={pivotZ} rt={80} rb={88} h={16} seg={28} mat={steel} />
      {[-1, 1].map((s) => (
        <Cy key={s} x={pivotX + s * 55} y={-H / 2 + 10} z={pivotZ + 55} rt={8} h={8} mat={paint('#d9dcdf', 0.9, 0.2, wireframe)} />
      ))}
      <group ref={g} position={[M(pivotX), 0, M(pivotZ)]}>
        {ys.map((y, i) => (
          <group key={i}>
            {/* 四分之一圆托盘：以角柱为圆心，从 +x 到 +z 展开 */}
            <mesh position={[0, M(y), 0]} rotation={[0, 0, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[M(r), M(r), M(trayH), 30, 1, false, 0, Math.PI / 2]} />
              <meshStandardMaterial {...tray} />
            </mesh>
            {/* 托盘护栏（弧边 + 两条直边） */}
            <mesh position={[0, M(y + trayH / 2 + 20), 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
              <torusGeometry args={[M(r - 4), 0.007, 8, 24, Math.PI / 2]} />
              <meshStandardMaterial {...steel} />
            </mesh>
            <Box x={r / 2} y={y + trayH / 2 + 20} z={0} w={r} h={12} d={10} mat={steel} />
            <Box x={0} y={y + trayH / 2 + 20} z={r / 2} w={10} h={12} d={r} mat={steel} />
            {/* 托盘加强筋 */}
            <Box x={r * 0.32} y={y + trayH / 2 + 4} z={r * 0.02} w={r * 0.6} h={8} d={8} mat={steel} />
          </group>
        ))}
      </group>
    </group>
  )
}

function RotatingShoeModel({ product, size, angleDeg, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; angleDeg: number; color: string; wireframe?: boolean }) {
  const g = useRef<THREE.Group>(null)
  const cur = useRef(0)
  useFrame((_, dt) => {
    if (!g.current) return
    cur.current = THREE.MathUtils.damp(cur.current, angleDeg * D2R, 5, dt)
    g.current.rotation.y = cur.current
  })
  const [L, H, D] = size
  const shelves = Math.max(2, Math.min(12, Math.round(pnum(product, 'shelves', 6))))
  const tilt = pnum(product, 'shelfTilt', 12) * D2R
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const shelf = paint(color, 0.8, 0.3, wireframe)
  const lip = paint('#d9dcdf', 0.88, 0.24, wireframe)
  const rx = L * 0.5 - 8
  const rz = D * 0.5 - 8
  return (
    <group>
      {/* 底座 + 中心轴 + 顶部轴承 */}
      <Cy x={0} y={-H / 2 + 12} z={0} rt={Math.min(rx, rz) * 0.85} rb={Math.min(rx, rz) * 0.9} h={24} seg={30} mat={steel} />
      <Cy x={0} y={-H / 2 + 30} z={0} rt={40} rb={48} h={14} seg={24} mat={lip} />
      <Cy x={0} y={0} z={0} rt={22} rb={22} h={H - 24} seg={18} mat={paint('#9aa0a8', 0.88, 0.25, wireframe)} />
      <Cy x={0} y={H / 2 - 14} z={0} rt={34} rb={28} h={20} seg={22} mat={steel} />
      <group ref={g}>
        {Array.from({ length: shelves }, (_, i) => {
          const y = -H / 2 + 60 + (i * (H - 100)) / (shelves - 1)
          return (
            <group key={i} position={[0, M(y), 0]} rotation={[tilt, 0, 0]}>
              {/* 椭圆形托盘 */}
              <mesh scale={[M(rx), 1, M(rz)]} castShadow receiveShadow>
                <cylinderGeometry args={[1, 1, 0.022, 36]} />
                <meshStandardMaterial {...shelf} />
              </mesh>
              {/* 前挡边（椭圆前半圈） */}
              <mesh position={[0, 0.02, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[M(rx - 6), M(rz - 6), 1]} castShadow>
                <torusGeometry args={[1, 0.007, 8, 28, Math.PI]} />
                <meshStandardMaterial {...lip} />
              </mesh>
              {/* 与中轴的连接座 */}
              <Cy x={0} y={4} z={0} rt={36} rb={36} h={30} seg={18} mat={steel} />
            </group>
          )
        })}
      </group>
    </group>
  )
}

function RotatingHangerModel({ product, size, angleDeg, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; angleDeg: number; color: string; wireframe?: boolean }) {
  const g = useRef<THREE.Group>(null)
  const cur = useRef(0)
  useFrame((_, dt) => {
    if (!g.current) return
    cur.current = THREE.MathUtils.damp(cur.current, angleDeg * D2R, 5, dt)
    g.current.rotation.y = cur.current
  })
  const [L, H, D] = size
  const arms = Math.max(2, Math.min(8, Math.round(pnum(product, 'arms', 4))))
  const levels = Math.max(1, Math.min(4, Math.round(pnum(product, 'hangerLevels', 2))))
  const armLen = Math.min(pnum(product, 'armLength', Math.min(L, D) * 0.42), Math.min(L, D) * 0.46)
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const bar = paint(color, 0.85, 0.25, wireframe)
  const cap = paint('#d9dcdf', 0.9, 0.2, wireframe)
  return (
    <group>
      <Cy x={0} y={-H / 2 + 14} z={0} rt={Math.min(armLen * 0.8, 220)} rb={Math.min(armLen * 0.85, 240)} h={26} seg={32} mat={steel} />
      <Cy x={0} y={-H / 2 + 34} z={0} rt={42} rb={52} h={14} seg={24} mat={cap} />
      <Cy x={0} y={0} z={0} rt={24} rb={24} h={H - 20} seg={20} mat={paint('#9aa0a8', 0.88, 0.25, wireframe)} />
      <Cy x={0} y={H / 2 - 14} z={0} rt={36} rb={30} h={20} seg={22} mat={steel} />
      <group ref={g}>
        {Array.from({ length: levels }, (_, lv) => {
          const y = -H / 2 + 90 + (lv * (H - 170)) / Math.max(1, levels)
          return (
            <group key={lv}>
              <Cy x={0} y={y} z={0} rt={38} rb={38} h={40} seg={20} mat={steel} />
              {Array.from({ length: arms }, (_, a) => {
                const ang = (a * Math.PI * 2) / arms
                const ex = Math.cos(ang) * armLen
                const ez = Math.sin(ang) * armLen
                return (
                  <group key={a}>
                    {/* 挂臂：从中心轴水平伸出（沿 X 轴建圆柱后绕 Y 旋转） */}
                    <mesh position={[M(ex / 2), M(y), M(ez / 2)]} rotation={[0, -ang, Math.PI / 2]} castShadow>
                      <cylinderGeometry args={[0.011, 0.011, M(armLen), 12]} />
                      <meshStandardMaterial {...bar} />
                    </mesh>
                    {/* 端头防滑球 + 上翘挡头 */}
                    <mesh position={[M(ex), M(y), M(ez)]} castShadow>
                      <sphereGeometry args={[0.022, 14, 12]} />
                      <meshStandardMaterial {...cap} />
                    </mesh>
                    <mesh position={[M(ex * 0.9), M(y + 26), M(ez * 0.9)]} castShadow>
                      <cylinderGeometry args={[0.008, 0.008, M(60), 10]} />
                      <meshStandardMaterial {...cap} />
                    </mesh>
                  </group>
                )
              })}
            </group>
          )
        })}
      </group>
    </group>
  )
}

// ───────────────────────── 抽拉架 / 升降衣架 / 衣通 ─────────────────────────

function PulloutRackModel({ product, size, openMm, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; openMm: number; color: string; wireframe?: boolean }) {
  const g = usePullGroup(openMm)
  const [L, H, D] = size
  const style = String(product.params.style ?? 'basket')
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const light = paint('#9aa0a8', 0.88, 0.25, wireframe)
  const body = paint(color, 0.82, 0.28, wireframe)
  const dark = paint(HANDLE_DARK, 0.75, 0.3, wireframe)
  const boxW = Math.max(60, L - 20)
  const boxD = Math.max(60, D - 16)
  const shelves = Math.max(1, Math.min(10, Math.round(pnum(product, 'shelves', 1))))
  const rods = Math.max(2, Math.min(20, Math.round(pnum(product, 'rods', 8))))
  const content: ReactNode[] = []
  if (style === 'pants' || style === 'tie') {
    // 裤架 / 领带架：多根沿进深方向（Z）的横杆，均匀分布在宽度方向
    const n = style === 'pants' ? rods : Math.max(4, rods)
    for (let i = 0; i < n; i++) {
      const xx = -boxW / 2 + 24 + (i * (boxW - 48)) / Math.max(1, n - 1)
      content.push(<Cy key={`rod${i}`} x={xx} y={H / 2 - 16} z={0} rt={style === 'pants' ? 10 : 6} h={boxD - 10} rx={Math.PI / 2} mat={body} />)
    }
    content.push(<Box key="f1" x={0} y={H / 2 - 4} z={boxD / 2 - 6} w={boxW} h={12} d={12} mat={steel} />)
    content.push(<Box key="f2" x={0} y={H / 2 - 4} z={-boxD / 2 + 6} w={boxW} h={12} d={12} mat={steel} />)
  } else if (style === 'shoe') {
    for (let i = 0; i < shelves; i++) {
      const y = -H / 2 + 40 + i * ((H - 70) / Math.max(1, shelves))
      content.push(<Box key={`sh${i}`} x={0} y={y} z={0} w={boxW} h={14} d={boxD} mat={body} />)
      content.push(<Box key={`lip${i}`} x={0} y={y + 26} z={boxD / 2 - 6} w={boxW} h={8} d={8} mat={steel} />)
      for (const s of [-1, 1]) content.push(<Box key={`sup${i}${s}`} x={s * (boxW / 2 - 10)} y={y + 20} z={boxD / 2 - 6} w={8} h={40} d={8} mat={steel} />)
    }
  } else if (style === 'basket') {
    content.push(<WireBasket key="wb" w={boxW} h={H - 20} d={boxD} x={0} y={0} z={0} color={color} wireframe={wireframe} spacing={46} />)
  } else if (style === 'box') {
    // 首饰收纳盒：木色盒体 + 分隔格
    const wood = paint(color === '#b8bcc0' ? '#8a6a48' : color, 0.05, 0.55, wireframe)
    content.push(<Box key="bb" x={0} y={-H / 2 + 12} z={0} w={boxW} h={14} d={boxD} mat={wood} />)
    for (const s of [-1, 1]) content.push(<Box key={`bs${s}`} x={s * (boxW / 2 - 8)} y={0} z={0} w={16} h={H - 10} d={boxD} mat={wood} />)
    for (const s of [-1, 1]) content.push(<Box key={`bf${s}`} x={0} y={0} z={s * (boxD / 2 - 8)} w={boxW} h={H - 10} d={16} mat={wood} />)
    const div = Math.max(2, Math.round(pnum(product, 'dividers', 6)))
    for (let i = 1; i < div; i++) content.push(<Box key={`dv${i}`} x={-boxW / 2 + (i * boxW) / div} y={0} z={0} w={8} h={H - 26} d={boxD - 26} mat={paint('#6f5336', 0.05, 0.6, wireframe)} />)
    content.push(<Box key="dvz" x={0} y={0} z={0} w={boxW - 26} h={H - 26} d={8} mat={paint('#6f5336', 0.05, 0.6, wireframe)} />)
  } else if (style === 'clothes') {
    content.push(<Cy key="hbar" x={0} y={H / 2 - 24} z={0} rt={12} h={boxW - 30} rz={Math.PI / 2} mat={body} />)
    content.push(<Box key="cshelf" x={0} y={-H / 2 + 14} z={0} w={boxW} h={16} d={boxD} mat={paint(WOOD_LIGHT, 0.03, 0.66, wireframe)} />)
    for (const s of [-1, 1]) content.push(<Box key={`ch${s}`} x={s * (boxW / 2 - 10)} y={H / 2 - 46} z={0} w={10} h={92} d={10} mat={steel} />)
  } else if (style === 'shelf') {
    for (let i = 0; i < shelves; i++) {
      const y = -H / 2 + 30 + i * ((H - 60) / Math.max(1, shelves - 1))
      content.push(<Box key={`ms${i}`} x={0} y={y} z={0} w={boxW} h={14} d={boxD} mat={body} />)
      content.push(<Box key={`msp${i}`} x={0} y={y + 34} z={boxD / 2 - 4} w={boxW} h={8} d={8} mat={steel} />)
    }
  } else {
    content.push(<WireBasket key="wb" w={boxW} h={H - 20} d={boxD} x={0} y={0} z={0} color={color} wireframe={wireframe} spacing={46} />)
  }
  return (
    <group>
      {/* 固定导轨 */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box x={s * (L / 2 - 6)} y={0} z={0} w={11} h={38} d={boxD + 20} mat={steel} />
          <Box x={s * (L / 2 - 2)} y={0} z={-boxD / 2 + 20} w={4} h={60} d={44} mat={steel} />
          <Box x={s * (L / 2 - 2)} y={0} z={boxD / 2 - 20} w={4} h={60} d={44} mat={steel} />
        </group>
      ))}
      <group ref={g}>
        {/* 抽拉框：左右侧梁 + 后横梁 + 前拉手 */}
        {[-1, 1].map((s) => (
          <Box key={s} x={s * (boxW / 2 + 4)} y={0} z={0} w={10} h={26} d={boxD + 10} mat={light} />
        ))}
        <Box x={0} y={0} z={-boxD / 2} w={boxW + 16} h={26} d={10} mat={light} />
        {style !== 'basket' && style !== 'box' ? (
          <Cy x={0} y={-H / 2 + 34} z={boxD / 2 + 22} rt={9} h={Math.min(280, boxW * 0.5)} rz={Math.PI / 2} mat={dark} />
        ) : null}
        {content}
      </group>
    </group>
  )
}

function LiftHangerModel({ product, size, openMm, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; openMm: number; color: string; wireframe?: boolean }) {
  const g = useRef<THREE.Group>(null)
  const armL = useRef<THREE.Mesh>(null)
  const armR = useRef<THREE.Mesh>(null)
  const cur = useRef(0)
  const [L, H, D] = size
  useFrame((_, dt) => {
    if (!g.current) return
    cur.current = THREE.MathUtils.damp(cur.current, M(Math.abs(openMm)), 5, dt)
    const drop = cur.current
    g.current.position.y = -drop
    orientBar(armL.current, -L / 2 + 60, H / 2 - 30, 40, -L / 2 + 60, H / 2 - 90 - drop * 1000, 40)
    orientBar(armR.current, L / 2 - 60, H / 2 - 30, 40, L / 2 - 60, H / 2 - 90 - drop * 1000, 40)
  })
  const bars = Math.max(1, Math.min(4, Math.round(pnum(product, 'hangerBars', 2))))
  const steel = paint(STEEL_DARK, 0.86, 0.3, wireframe)
  const bar = paint(color, 0.85, 0.25, wireframe)
  const chrome = paint('#d9dcdf', 0.9, 0.2, wireframe)
  return (
    <group>
      {/* 顶部固定吊架 + 膨胀螺栓 */}
      <Box x={0} y={H / 2 - 14} z={0} w={L - 20} h={20} d={50} mat={steel} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box x={s * (L / 2 - 70)} y={H / 2 - 4} z={0} w={70} h={12} d={40} mat={steel} />
          <Cy x={s * (L / 2 - 70)} y={H / 2 + 10} z={0} rt={8} h={10} mat={chrome} />
          <Box x={s * (L / 2 - 90)} y={H / 2 - 44} z={0} w={14} h={48} d={18} mat={steel} />
        </group>
      ))}
      {/* 固定外套管 */}
      {[-1, 1].map((s) => (
        <Cy key={s} x={s * (L / 2 - 60)} y={H / 2 - 80} z={40} rt={13} rb={13} h={130} seg={14} mat={steel} />
      ))}
      {/* 活动升降框 + 挂衣横杆 */}
      <group ref={g}>
        <Box x={0} y={H / 2 - 120} z={0} w={L - 40} h={16} d={22} mat={steel} />
        {Array.from({ length: bars }, (_, i) => {
          const y = H / 2 - 200 - i * ((H - 240) / Math.max(1, bars))
          return (
            <group key={i}>
              <Cy x={0} y={y} z={0} rt={12} h={L - 60} rz={Math.PI / 2} mat={bar} />
              {[-1, 1].map((s) => (
                <Box key={s} x={s * (L / 2 - 42)} y={(y + H / 2 - 120) / 2} z={0} w={10} h={Math.abs(H / 2 - 120 - y) + 16} d={10} mat={steel} />
              ))}
              {[-1, 1].map((s) => (
                <Cy key={s} x={s * (L / 2 - 60)} y={y} z={0} rt={14} h={16} rz={0} mat={chrome} />
              ))}
            </group>
          )
        })}
        {/* 底部防摆横梁 */}
        <Box x={0} y={-H / 2 + 16} z={0} w={L - 60} h={14} d={20} mat={steel} />
      </group>
      {/* 剪式/连杆（随升降改变角度） */}
      <mesh ref={armL} castShadow><cylinderGeometry args={[0.008, 0.008, 1, 8]} /><meshStandardMaterial {...steel} /></mesh>
      <mesh ref={armR} castShadow><cylinderGeometry args={[0.008, 0.008, 1, 8]} /><meshStandardMaterial {...steel} /></mesh>
      {/* 侧面装饰罩 / 缓冲器 */}
      {[-1, 1].map((s) => (
        <Cy key={s} x={s * (L / 2 - 100)} y={H / 2 - 70} z={-D * 0.1} rt={9} h={90} rx={0.25} mat={paint('#7d838b', 0.8, 0.3, wireframe)} />
      ))}
    </group>
  )
}

function HangerRodModel({ size, color, wireframe }: { size: [number, number, number]; color: string; wireframe?: boolean }) {
  const [L] = size
  const dia = Math.max(18, Math.min(35, size[1]))
  const bar = paint(color, 0.88, 0.24, wireframe)
  const chrome = paint('#d9dcdf', 0.92, 0.16, wireframe)
  return (
    <group>
      <Cy x={0} y={0} z={0} rt={dia / 2} h={L - 30} rz={Math.PI / 2} seg={20} mat={bar} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <Cy x={s * (L / 2 - 22)} y={0} z={0} rt={dia * 0.95} rb={dia * 0.95} h={14} rz={Math.PI / 2} seg={20} mat={chrome} />
          <Box x={s * (L / 2 - 8)} y={dia * 0.3} z={-dia / 2 - 4} w={10} h={dia * 2.6} d={26} mat={chrome} />
          <Cy x={s * (L / 2 - 8)} y={dia * 0.9} z={-dia / 2 - 18} rt={5} h={8} rz={Math.PI / 2} mat={chrome} />
        </group>
      ))}
      {L > 1100 && <Cy x={0} y={dia * 0.4} z={-dia / 2 - 4} rt={dia * 0.6} h={18} mat={chrome} />}
    </group>
  )
}

// ───────────────────────── 水槽 / 台盆 / 龙头 ─────────────────────────

/** 厨房水槽：外沿 + 一个/两个真实盆胆（底 + 四壁）+ 下水口 + 龙头孔 + 饰面材质 */
function SinkModel({ product, size, color, metalness, roughness, wireframe }: { product: HardwareProduct; size: [number, number, number]; color: string; metalness: number; roughness: number; wireframe?: boolean }) {
  const [L, H, D] = size
  const finish = paint(color, metalness, roughness, wireframe, THREE.DoubleSide)
  const inner = paint(color, Math.min(1, metalness + 0.05), Math.max(0.05, roughness - 0.04), wireframe, THREE.DoubleSide)
  const chrome = paint('#d7dadd', 0.92, 0.14, wireframe)
  const dark = paint('#14171a', 0.3, 0.6, wireframe)
  const bowls = Math.max(1, Math.min(3, Math.round(pnum(product, 'bowls', 1))))
  const bW = pnum(product, 'bowlWidth', L - 100)
  const bD = pnum(product, 'bowlDepth', D - 120)
  const bH = Math.min(pnum(product, 'bowlHeight', H - 20), H - 18)
  const rimW = Math.max(12, pnum(product, 'rimWidth', 40))
  const gap = pnum(product, 'bowlGap', 24)
  const install = String(product.params.install ?? 'top')
  const rimT = install === 'undermount' ? 10 : 18
  const wallT = 10
  const topY = H / 2
  const totalBowlW = bowls * bW + (bowls - 1) * gap
  const bowlX = Array.from({ length: bowls }, (_, i) => -totalBowlW / 2 + bW / 2 + i * (bW + gap))
  const bowlBottomY = topY - rimT - bH
  const faucetHoles = Math.max(0, Math.round(pnum(product, 'faucetHoles', 1)))
  const drainD = Math.min(120, pnum(product, 'drainDiameter', 114))
  return (
    <group>
      {/* 外沿台面（含盆胆之间的分隔边） */}
      <Box x={0} y={topY - rimT / 2} z={0} w={L} h={rimT} d={D} mat={finish} />
      {/* 外裙板：让水槽从侧面看是完整盆体（台下盆更矮） */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box x={s * (L / 2 - wallT / 2)} y={topY - rimT - (bH - 20) / 2 + 6} z={0} w={wallT} h={bH - 20} d={D - 6} mat={finish} />
          <Box x={0} y={topY - rimT - (bH - 20) / 2 + 6} z={s * (D / 2 - wallT / 2)} w={L - 6} h={bH - 20} d={wallT} mat={finish} />
        </group>
      ))}
      {/* 各盆胆：底 + 四壁（真实内凹） */}
      {bowlX.map((cx, i) => (
        <group key={i}>
          {/* 盆底 */}
          <Box x={cx} y={bowlBottomY + 5} z={0} w={bW + wallT * 2} h={10} d={bD + wallT * 2} mat={finish} />
          {/* 前后壁 */}
          {[-1, 1].map((s) => (
            <Box key={s} x={cx} y={bowlBottomY + bH / 2} z={s * (bD / 2 + wallT / 2)} w={bW + wallT * 2} h={bH} d={wallT} mat={finish} />
          ))}
          {/* 左右壁 */}
          {[-1, 1].map((s) => (
            <Box key={s} x={cx + s * (bW / 2 + wallT / 2)} y={bowlBottomY + bH / 2} z={0} w={wallT} h={bH} d={bD} mat={finish} />
          ))}
          {/* 盆底内衬（更亮的拉丝质感） */}
          <Box x={cx} y={bowlBottomY + 10.4} z={0} w={bW - 2} h={2} d={bD - 2} mat={inner} />
          {/* 下水口 + 不锈钢滤网 */}
          <Cy x={cx} y={bowlBottomY + 12} z={8} rt={drainD / 2} h={3} mat={dark} />
          <Torus x={cx} y={bowlBottomY + 14} z={8} r={drainD / 2 + 4} tube={4} rx={Math.PI / 2} mat={chrome} />
          <Cy x={cx} y={bowlBottomY + 14} z={8} rt={drainD / 2 - 10} h={3} seg={16} mat={paint('#8d949c', 0.85, 0.3, wireframe)} />
          {/* 内角圆角导流（小斜条） */}
          {[-1, 1].map((s) => (
            <Box key={s} x={cx + s * (bW / 2 - 12)} y={bowlBottomY + 20} z={0} w={12} h={12} d={bD - 20} mat={inner} />
          ))}
        </group>
      ))}
      {/* 龙头孔（背沿上的开孔） */}
      {faucetHoles > 0 && (
        <>
          {Array.from({ length: faucetHoles }, (_, i) => {
            const fx = faucetHoles === 1 ? 0 : (i - (faucetHoles - 1) / 2) * 60
            return (
              <group key={i}>
                <Cy x={fx} y={topY + 0.6} z={-D / 2 + Math.min(rimW, 50) / 2} rt={17.5} h={3} seg={20} mat={dark} />
                <Torus x={fx} y={topY + 1.2} z={-D / 2 + Math.min(rimW, 50) / 2} r={20} tube={2.4} rx={Math.PI / 2} mat={chrome} />
              </group>
            )
          })}
        </>
      )}
      {/* 台下盆安装卡扣 */}
      {install === 'undermount' && [-1, 1].map((s) => (
        <Box key={s} x={s * (L / 2 - 40)} y={topY - rimT - 10} z={0} w={26} h={16} d={D * 0.5} mat={paint('#7e848b', 0.8, 0.35, wireframe)} />
      ))}
    </group>
  )
}

/** 卫生间台盆：圆 / 椭圆 / 矩形 / 一体盆，带盆胆、溢水口、下水与饰面材质 */
function BasinModel({ product, size, color, metalness, roughness, wireframe }: { product: HardwareProduct; size: [number, number, number]; color: string; metalness: number; roughness: number; wireframe?: boolean }) {
  const [L, H, D] = size
  const finish = paint(color, metalness, roughness, wireframe, THREE.DoubleSide)
  const inner = paint(color, Math.max(0.01, metalness), Math.max(0.04, roughness - 0.04), wireframe, THREE.DoubleSide)
  const chrome = paint('#d7dadd', 0.92, 0.14, wireframe)
  const dark = paint('#17191c', 0.3, 0.6, wireframe)
  const shape = String(product.params.shape ?? 'rect')
  const bowlW = Math.min(pnum(product, 'bowlWidth', L - 80), L - 30)
  const bowlD = Math.min(pnum(product, 'bowlDepth', D - 70), D - 24)
  const bowlH = Math.min(pnum(product, 'bowlHeight', H - 20), H - 14)
  const rimW = Math.max(12, pnum(product, 'rimWidth', 24))
  const install = String(product.params.install ?? 'countertop')
  const topY = H / 2
  const round = shape === 'round' || shape === 'oval'
  const rimT = 14
  const bowlBottom = topY - rimT - bowlH + 14
  const faucetHoles = Math.max(0, Math.round(pnum(product, 'faucetHoles', 1)))
  const oval = shape === 'oval' || shape === 'round'
  return (
    <group>
      {/* 一体盆 / 台面：整块宽台面，中间开盆 */}
      {install === 'integrated' ? (
        <Box x={0} y={topY - 9} z={0} w={L} h={18} d={D} mat={finish} />
      ) : null}
      {/* 盆沿 / 碗体 */}
      {round ? (
        <>
          {/* 椭圆 / 圆形碗：下半球 + 顶部圆角沿 */}
          <mesh position={[0, M(topY - rimT + (shape === 'oval' ? 0 : 0)), 0]} scale={[M(bowlW / 2), M(bowlH), M(bowlD / 2)]} castShadow receiveShadow>
            <sphereGeometry args={[1, 40, 22, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2]} />
            <meshStandardMaterial {...inner} />
          </mesh>
          {/* 顶部碗口边（圆管） */}
          <Torus x={0} y={topY - rimT + 4} z={0} r={48} tube={6.5} rx={Math.PI / 2} sx={(bowlW / 2) / 48} sz={(bowlD / 2) / 48} mat={finish} seg={44} />
          {/* 底部支撑圈 */}
          <mesh position={[0, M(topY - rimT - bowlH + 8), 0]} scale={[M(bowlW * 0.3), 1, M(bowlD * 0.3)]}>
            <cylinderGeometry args={[1, 1, 0.026, 28]} />
            <meshStandardMaterial {...finish} />
          </mesh>
        </>
      ) : (
        <>
          {/* 矩形碗：四壁 + 底 */}
          {[-1, 1].map((s) => (
            <group key={s}>
              <Box x={s * (bowlW / 2 + rimW / 2)} y={topY - rimT / 2} z={0} w={rimW} h={rimT} d={bowlD + rimW * 2} mat={finish} />
              <Box x={0} y={topY - rimT / 2} z={s * (bowlD / 2 + rimW / 2)} w={bowlW} h={rimT} d={rimW} mat={finish} />
            </group>
          ))}
          <Box x={0} y={topY - rimT / 2} z={0} w={bowlW} h={rimT} d={bowlD} mat={finish} />
          {/* 内壁（略缩进，形成真实凹陷） */}
          {[-1, 1].map((s) => (
            <group key={`in${s}`}>
              <Box x={s * (bowlW / 2 - 5)} y={topY - rimT - bowlH / 2 + 10} z={0} w={10} h={bowlH - 24} d={bowlD - 12} mat={inner} />
              <Box x={0} y={topY - rimT - bowlH / 2 + 10} z={s * (bowlD / 2 - 5)} w={bowlW - 12} h={bowlH - 24} d={10} mat={inner} />
            </group>
          ))}
          <Box x={0} y={bowlBottom + 8} z={0} w={bowlW - 14} h={12} d={bowlD - 14} mat={finish} />
        </>
      )}
      {/* 下水口 + 滤网 */}
      <Cy x={0} y={bowlBottom + 14} z={round ? 0 : 0} rt={26} h={4} mat={dark} />
      <Torus x={0} y={bowlBottom + 17} z={0} r={31} tube={4.5} rx={Math.PI / 2} mat={chrome} />
      {/* 溢水口（盆内后壁小圆） */}
      {pnum(product, 'overflow', 1) === 1 && (
        <Cy x={0} y={topY - rimT - bowlH * 0.32} z={round ? -bowlD * 0.42 : -bowlD / 2 + 8} rt={12} h={5} rx={Math.PI / 2} mat={chrome} />
      )}
      {/* 龙头孔（有台面的款式画在盆沿后方/台面上） */}
      {faucetHoles > 0 && install !== 'wall' && (
        <Cy x={0} y={topY + 0.6} z={-D / 2 + Math.min(rimW, 45) / 2 + (round ? (D - bowlD) * 0.22 : 0)} rt={17.5} h={3} seg={18} mat={dark} />
      )}
      {/* 挂墙 / 半嵌安装背板 */}
      {install === 'wall' && (
        <Box x={0} y={topY - H * 0.42} z={-D / 2 + 8} w={L * 0.8} h={H * 0.7} d={14} mat={finish} />
      )}
    </group>
  )
}

/** 龙头：底座 + 立管 + 出水嘴 + 起泡器/抽拉头 + 手柄 + 饰面 */
function FaucetModel({ product, size, color, metalness, roughness, wireframe }: { product: HardwareProduct; size: [number, number, number]; color: string; metalness: number; roughness: number; wireframe?: boolean }) {
  const [L, H, D] = size
  const finish = paint(color, metalness, roughness, wireframe)
  const chrome = paint('#e2e4e6', Math.min(1, metalness + 0.1), Math.max(0.05, roughness - 0.08), wireframe)
  const dark = paint('#2f3236', 0.6, 0.4, wireframe)
  const baseD = pnum(product, 'baseDiameter', 48)
  const reach = Math.min(pnum(product, 'spoutReach', D * 0.8), D + 40)
  const mount = String(product.params.mount ?? 'deck')
  const baseY = -H / 2
  const r = baseD * 0.36
  const colTop = baseY + H * 0.72
  const spray = pnum(product, 'spray', 0) === 1
  const bodyH = colTop - baseY - 16
  return (
    <group>
      {/* 底座（台面安装）或入墙法兰（墙出水） */}
      {mount === 'wall' ? (
        <Cy x={0} y={0} z={-D / 2 + 12} rt={baseD * 0.62} h={22} rx={Math.PI / 2} mat={finish} />
      ) : (
        <>
          <Cy x={0} y={baseY + 8} z={0} rt={baseD / 2} rb={baseD / 2 + 3} h={16} seg={26} mat={finish} />
          <Cy x={0} y={baseY + 20} z={0} rt={r + 6} h={10} seg={22} mat={chrome} />
        </>
      )}
      {/* 立管 */}
      <Cy x={0} y={baseY + 16 + bodyH / 2} z={0} rt={r} rb={r + 2} h={bodyH} seg={22} mat={finish} />
      {/* 顶部弯头 + 出水嘴（向前 +z 伸出） */}
      <mesh position={[0, M(colTop), 0]} castShadow>
        <sphereGeometry args={[M(r + 3), 18, 14]} />
        <meshStandardMaterial {...finish} />
      </mesh>
      <Cy x={0} y={colTop} z={reach / 2} rt={r * 0.82} h={reach} rx={Math.PI / 2} seg={20} mat={finish} />
      {/* 出水嘴端头：起泡器 / 抽拉喷头 */}
      {spray ? (
        <>
          <Cy x={0} y={colTop - 18} z={reach} rt={r * 0.95} rb={r * 1.15} h={64} seg={18} mat={finish} />
          <Cy x={0} y={colTop - 52} z={reach} rt={r * 0.7} h={18} seg={16} mat={dark} />
          <Torus x={0} y={colTop + r * 0.6} z={reach - r} r={r * 0.5} tube={2.4} rx={Math.PI / 2} mat={chrome} />
        </>
      ) : (
        <>
          <Cy x={0} y={colTop - 16} z={reach} rt={r * 0.72} rb={r * 0.82} h={40} seg={18} mat={finish} />
          <Cy x={0} y={colTop - 38} z={reach} rt={r * 0.5} h={8} seg={14} mat={chrome} />
        </>
      )}
      {/* 手柄（侧面拨杆 + 底座） */}
      <Cy x={r + 12} y={baseY + 110} z={0} rt={r * 0.78} h={70} seg={16} mat={finish} />
      <Cy x={r + 12} y={baseY + 110} z={-42} rt={7} h={92} rx={Math.PI / 2} seg={12} mat={chrome} />
      <mesh position={[M(r + 12), M(baseY + 110), M(-92)]} castShadow>
        <sphereGeometry args={[0.014, 12, 10]} />
        <meshStandardMaterial {...finish} />
      </mesh>
      {/* 冷热水标识点 */}
      {!spray && mount !== 'wall' && (
        <>
          <Cy x={-6} y={baseY + 17} z={baseD * 0.42} rt={3} h={2} mat={paint('#c94f45', 0.2, 0.5, wireframe)} />
          <Cy x={6} y={baseY + 17} z={baseD * 0.42} rt={3} h={2} mat={paint('#4a7fc1', 0.2, 0.5, wireframe)} />
        </>
      )}
    </group>
  )
}

// ───────────────────────── 门板五金 / 其他 ─────────────────────────

function HingeModel({ product, size, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; color: string; wireframe?: boolean }) {
  const [L, H] = size
  const mat = paint(color, 0.85, 0.28, wireframe)
  const dark = paint('#5c6268', 0.85, 0.3, wireframe)
  const cupD = pnum(product, 'cupDiameter', 35)
  const cupDepth = pnum(product, 'cupDepth', 12)
  const angle = pnum(product, 'angle', 100)
  return (
    <group>
      {/* 铰链杯（嵌入门板） */}
      <Cy x={-L / 2 + cupD / 2 + 6} y={0} z={0} rt={cupD / 2} h={cupDepth} seg={24} rx={Math.PI / 2} mat={mat} />
      <Cy x={-L / 2 + cupD / 2 + 6} y={0} z={cupDepth / 2 + 1} rt={cupD / 2 - 6} h={2} rx={Math.PI / 2} mat={dark} />
      {/* 铰链臂（从杯体伸向固定座，按开启角展开） */}
      <group position={[M(-L / 2 + cupD + 10), 0, 0]} rotation={[0, 0, -(angle - 90) * 0.25 * D2R]}>
        <Box x={(L - cupD - 20) / 4} y={0} z={cupDepth / 2 + 4} w={(L - cupD - 10) / 2} h={H * 0.62} d={7} mat={mat} />
        <Cy x={(L - cupD - 10) / 2 - 4} y={0} z={cupDepth / 2 + 4} rt={9} h={16} seg={14} mat={dark} />
      </group>
      {/* 固定底座 + 两颗调节螺丝 */}
      <Box x={L / 2 - 26} y={0} z={4} w={50} h={H * 0.86} d={6} mat={mat} />
      <Cy x={L / 2 - 36} y={H * 0.22} z={9} rt={5} h={5} rx={Math.PI / 2} mat={dark} />
      <Cy x={L / 2 - 14} y={-H * 0.22} z={9} rt={5} h={5} rx={Math.PI / 2} mat={dark} />
      {/* 快装卡扣 */}
      <Box x={L / 2 - 40} y={-H * 0.34} z={9} w={22} h={8} d={4} mat={dark} />
    </group>
  )
}

function LiftSupportModel({ product, size, color, wireframe, flip = false }: { product: HardwareProduct; size: [number, number, number]; color: string; wireframe?: boolean; flip?: boolean }) {
  const [L, H, D] = size
  const mat = paint(color, 0.86, 0.26, wireframe)
  const dark = paint('#3d4146', 0.7, 0.35, wireframe)
  const chrome = paint('#d9dcdf', 0.92, 0.16, wireframe)
  const dir = flip ? 1 : -1
  return (
    <group rotation={[0, 0, dir * 0.12]}>
      {/* 固定安装座 + 铰接销 */}
      <Box x={-L / 2 + 24} y={-H / 2 + 22} z={0} w={44} h={34} d={D * 0.75} mat={mat} />
      <Cy x={-L / 2 + 24} y={-H / 2 + 24} z={D * 0.42} rt={7} h={D * 0.9} rx={Math.PI / 2} seg={12} mat={chrome} />
      {/* 缸筒 + 活塞杆 + 活动安装座 */}
      <Cy x={-L / 2 + 60} y={-H / 2 + 80} z={0} rt={13} rb={13} h={H * 0.52} rz={-0.95} seg={18} mat={dark} />
      <Cy x={-L / 2 + 120} y={H / 2 - 74} z={0} rt={6} h={H * 0.46} rz={-0.95} seg={12} mat={chrome} />
      <Box x={L / 2 - 30} y={H / 2 - 24} z={0} w={56} h={30} d={D * 0.72} mat={mat} />
      <Cy x={L / 2 - 30} y={H / 2 - 26} z={D * 0.4} rt={7} h={D * 0.86} rx={Math.PI / 2} seg={12} mat={chrome} />
      {/* 联动臂 + 调节螺丝 */}
      <Box x={0} y={-H / 2 + 44} z={0} w={L * 0.55} h={14} d={12} mat={mat} />
      <Cy x={-L / 2 + 24} y={-H / 2 + 42} z={0} rt={6} h={44} seg={12} mat={mat} />
      <Cy x={L / 2 - 30} y={H / 2 - 42} z={0} rt={6} h={30} seg={12} mat={mat} />
      {[0.2, 0.8].map((t) => (
        <Cy key={t} x={-L / 2 + L * t} y={-H / 2 + 26} z={D * 0.4} rt={4.5} h={5} rx={Math.PI / 2} mat={chrome} />
      ))}
    </group>
  )
}

function FoldingHingeModel({ size, color, wireframe }: { size: [number, number, number]; color: string; wireframe?: boolean }) {
  const [L, H, D] = size
  const mat = paint(color, 0.86, 0.26, wireframe)
  const dark = paint('#3d4146', 0.75, 0.32, wireframe)
  const chrome = paint('#d9dcdf', 0.92, 0.16, wireframe)
  return (
    <group>
      {/* 左右两片固定片（分别安装在相邻两扇门板） */}
      <Box x={-L / 4} y={0} z={0} w={L / 2 - 4} h={H} d={8} mat={mat} />
      <Box x={L / 4} y={0} z={0} w={L / 2 - 4} h={H} d={8} mat={mat} />
      {/* 中间铰轴 + 轴套 */}
      <Cy x={0} y={0} z={4} rt={11} h={H + 8} seg={18} mat={dark} />
      {[-1, 1].map((s) => (
        <Cy key={s} x={0} y={s * H * 0.28} z={4} rt={14} h={H * 0.22} seg={18} mat={chrome} />
      ))}
      {/* 调节螺丝 */}
      {[-1, 1].map((s) => (
        <Cy key={`sc${s}`} x={s * (L / 4 + 6)} y={H * 0.18} z={8} rt={5} h={5} rx={Math.PI / 2} mat={chrome} />
      ))}
      {/* 折叠缓冲器 */}
      <Box x={L / 4 + 8} y={-H * 0.1} z={D * 0.2} w={20} h={H * 0.5} d={16} mat={dark} />
    </group>
  )
}

function SlidingTrackModel({ product, size, color, wireframe }: { product: HardwareProduct; size: [number, number, number]; color: string; wireframe?: boolean }) {
  const [L, H, D] = size
  const mat = paint(color, 0.88, 0.24, wireframe)
  const dark = paint('#33373c', 0.7, 0.35, wireframe)
  const chrome = paint('#d9dcdf', 0.92, 0.16, wireframe)
  const trackType = String(product.params.trackType ?? 'top')
  return (
    <group>
      {/* 铝合金轨道（上轨带凹槽 / 地轨扁平） */}
      <Box x={0} y={trackType === 'top' ? H / 2 - H * 0.3 : -H / 2 + 8} z={0} w={L} h={H * 0.36} d={D * 0.5} mat={mat} />
      {trackType === 'top' && (
        <>
          {[-1, 1].map((s) => (
            <Box key={s} x={0} y={H / 2 - 4} z={s * D * 0.16} w={L} h={10} d={10} mat={mat} />
          ))}
          <Box x={0} y={H / 2 - H * 0.5} z={0} w={L} h={6} d={D * 0.2} mat={dark} />
        </>
      )}
      {/* 滑轮组（两组挂轮 + 吊件） */}
      {[-0.28, 0.28].map((t) => (
        <group key={t} position={[M(t * L), 0, 0]}>
          {[-1, 1].map((s) => (
            <Cy key={s} x={0} y={trackType === 'top' ? H / 2 - H * 0.32 : 0} z={s * D * 0.14} rt={H * 0.3} h={12} rx={Math.PI / 2} seg={18} mat={chrome} />
          ))}
          <Box x={0} y={trackType === 'top' ? H / 2 - H * 0.62 : -H * 0.2} z={0} w={46} h={H * 0.5} d={12} mat={dark} />
          <Cy x={0} y={trackType === 'top' ? H / 2 - H * 0.95 : -H / 2 + 4} z={0} rt={6} h={14} mat={chrome} />
        </group>
      ))}
      {/* 端盖 + 限位器 */}
      {[-1, 1].map((s) => (
        <Box key={s} x={s * (L / 2 - 8)} y={trackType === 'top' ? H / 2 - H * 0.3 : -H / 2 + 8} z={0} w={16} h={H * 0.5} d={D * 0.62} mat={dark} />
      ))}
      <Box x={L * 0.12} y={trackType === 'top' ? H / 2 - H * 0.62 : -H * 0.24} z={0} w={22} h={H * 0.44} d={D * 0.3} mat={paint('#c6b08c', 0.6, 0.4, wireframe)} />
    </group>
  )
}

function LinkedDoorModel({ size, color, wireframe }: { size: [number, number, number]; color: string; wireframe?: boolean }) {
  const [L, H, D] = size
  const mat = paint(color, 0.86, 0.26, wireframe)
  const dark = paint('#33373c', 0.7, 0.35, wireframe)
  const chrome = paint('#d9dcdf', 0.92, 0.16, wireframe)
  return (
    <group>
      {/* 固定座 + 联动摆臂 + 同步轮 + 传动带 */}
      <Box x={-L / 2 + 26} y={0} z={0} w={44} h={H * 0.8} d={D * 0.6} mat={mat} />
      <Cy x={-L / 2 + 26} y={0} z={D * 0.3} rt={8} h={D * 0.5} rx={Math.PI / 2} seg={14} mat={chrome} />
      <Box x={-L * 0.1} y={0} z={8} w={L * 0.62} h={H * 0.34} d={8} mat={dark} />
      <Cy x={L / 2 - 36} y={0} z={8} rt={17} h={12} rx={Math.PI / 2} seg={22} mat={chrome} />
      <Cy x={L / 4} y={0} z={8} rt={11} h={12} rx={Math.PI / 2} seg={18} mat={chrome} />
      <Box x={L / 2 - 14} y={0} z={0} w={36} h={H * 0.7} d={D * 0.55} mat={mat} />
      {/* 同步拉索（上下两条） */}
      {[-1, 1].map((s) => (
        <Box key={s} x={L * 0.08} y={s * H * 0.3} z={D * 0.25} w={L * 0.62} h={4} d={4} mat={paint('#55595f', 0.5, 0.5, wireframe)} />
      ))}
      {/* 调节孔 */}
      {[-1, 1].map((s) => (
        <Cy key={`adj${s}`} x={s * (L / 2 - 26)} y={H * 0.22} z={D * 0.32} rt={5} h={5} rx={Math.PI / 2} mat={chrome} />
      ))}
    </group>
  )
}

// ───────────────────────── 统一出口 ─────────────────────────

export function HardwareProduct3D({ product, hardware, wireframe, selected }: {
  product: HardwareProduct; hardware: Hardware; wireframe?: boolean; selected?: boolean
}) {
  const finish = resolveFinish(product, { color: hardware.color, roughness: hardware.roughness, metalness: hardware.metalness })
  const size: [number, number, number] = [hardware.size[0], hardware.size[1], hardware.size[2]]
  const color = finish.color
  const ratio = product.motion.range > 0
    ? Math.max(0, Math.min(1.6, product.motion.type === 'rotate' ? Math.abs(hardware.spin) / product.motion.range : Math.abs(hardware.extended) / product.motion.range))
    : 0
  const openMm = hardware.extended
  const angleDeg = hardware.spin
  let body: ReactNode
  switch (product.model3d) {
    case 'basket': body = <BasketModel product={product} size={size} openMm={openMm} color={color} wireframe={wireframe} />; break
    case 'magicCorner': body = <MagicCornerModel product={product} size={size} openRatio={ratio} color={color} wireframe={wireframe} />; break
    case 'carousel': body = <CarouselModel product={product} size={size} angleDeg={angleDeg} color={color} wireframe={wireframe} />; break
    case 'flyfish': body = <FlyfishModel product={product} size={size} angleDeg={angleDeg} color={color} wireframe={wireframe} />; break
    case 'rotatingShoe': body = <RotatingShoeModel product={product} size={size} angleDeg={angleDeg} color={color} wireframe={wireframe} />; break
    case 'rotatingHanger': body = <RotatingHangerModel product={product} size={size} angleDeg={angleDeg} color={color} wireframe={wireframe} />; break
    case 'pulloutRack': body = <PulloutRackModel product={product} size={size} openMm={openMm} color={color} wireframe={wireframe} />; break
    case 'liftHanger': body = <LiftHangerModel product={product} size={size} openMm={openMm} color={color} wireframe={wireframe} />; break
    case 'hangerRod': body = <HangerRodModel size={size} color={color} wireframe={wireframe} />; break
    case 'sink': body = <SinkModel product={product} size={size} color={color} metalness={finish.metalness} roughness={finish.roughness} wireframe={wireframe} />; break
    case 'basin': body = <BasinModel product={product} size={size} color={color} metalness={finish.metalness} roughness={finish.roughness} wireframe={wireframe} />; break
    case 'faucet': body = <FaucetModel product={product} size={size} color={color} metalness={finish.metalness} roughness={finish.roughness} wireframe={wireframe} />; break
    case 'hinge': body = <HingeModel product={product} size={size} color={color} wireframe={wireframe} />; break
    case 'liftSupport': body = <LiftSupportModel product={product} size={size} color={color} wireframe={wireframe} />; break
    case 'flipSupport': body = <LiftSupportModel product={product} size={size} color={color} wireframe={wireframe} flip />; break
    case 'foldingHinge': body = <FoldingHingeModel size={size} color={color} wireframe={wireframe} />; break
    case 'slidingTrack': body = <SlidingTrackModel product={product} size={size} color={color} wireframe={wireframe} />; break
    case 'linkedDoor': body = <LinkedDoorModel size={size} color={color} wireframe={wireframe} />; break
    case 'slide':
    default:
      body = (
        <group>
          <Box x={0} y={0} z={0} w={size[0]} h={size[1] * 0.5} d={16} mat={paint(color, finish.metalness, finish.roughness, wireframe)} />
          <Box x={0} y={0} z={0} w={size[0] * 0.8} h={size[1] * 0.3} d={24} mat={paint('#9aa0a8', 0.88, 0.25, wireframe)} />
          {[-1, 1].map((s) => (
            <Cy key={s} x={s * size[0] * 0.35} y={-size[1] * 0.2} z={0} rt={10} h={12} rx={Math.PI / 2} seg={14} mat={paint('#d9dcdf', 0.9, 0.2, wireframe)} />
          ))}
        </group>
      )
  }
  return (
    <group>
      {body}
      {selected && (
        <mesh>
          <boxGeometry args={[M(size[0] + 30), M(size[1] + 30), M(size[2] + 30)]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          <Edges color="#4da3ff" threshold={15} />
        </mesh>
      )}
    </group>
  )
}

/** 兼容：导出饰面备用色（供 2D / 列表展示） */
export { resolveFinish }
