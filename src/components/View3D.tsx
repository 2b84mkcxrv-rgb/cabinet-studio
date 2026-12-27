import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import { Edges, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { AddBoardKind, Annotation, Cabinet, Door, Drawer, Hardware, Material, Panel, Vec3 } from '../types'
import { mmToM } from '../engine/geometry'
import { resolveAnnotation } from '../engine/annotations'
import { resizeBox, resizeCabinetBox } from '../engine/edit'
import { buildWorldCutJobs, countCutPieces } from '../engine/cut'
import type { CutSpec } from '../engine/cut'
import { findMaterial } from '../data/materials'
import { FREEFORM_SIZE } from '../data/factory'
import { makeExtrudeGeometry, materialProps } from '../utils/threeMaterials'
import { doorGeometryShape } from '../engine/openings'
import type { ThreeMaterialProps } from '../utils/threeMaterials'
import { createLabelTexture } from '../utils/labelTexture'
import { DrawerProduct3D, HardwareProduct3D } from './HardwareProductModel'
import { findHardwareProduct } from '../data/hardwareProducts'
import { useStore } from '../store/useStore'

const v3 = (p: [number, number, number]): [number, number, number] => [mmToM(p[0]), mmToM(p[1]), mmToM(p[2])]
const Y_AXIS = new THREE.Vector3(0, 1, 0)
const AXIS_COLORS = ['#e05252', '#45b06a', '#3f8fe0'] as const

/** 世界坐标（米）转柜体局部毫米坐标 */
function worldToCabinetLocal(cabinet: Cabinet, point: THREE.Vector3): [number, number, number] {
  const rel = new THREE.Vector3(
    point.x - mmToM(cabinet.position[0]),
    point.y - mmToM(cabinet.position[1]),
    point.z - mmToM(cabinet.position[2]),
  )
  rel.applyAxisAngle(Y_AXIS, -cabinet.rotationY)
  return [rel.x * 1000, rel.y * 1000, rel.z * 1000]
}

function clickDelta(e: { delta?: number }): number {
  return typeof e.delta === 'number' ? e.delta : 0
}

const SNAP = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v)

/** 由屏幕坐标构造世界射线（米） */
function rayFromClient(clientX: number, clientY: number, camera: THREE.Camera, canvas: HTMLCanvasElement): THREE.Ray | null {
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(ndc, camera)
  return raycaster.ray.clone()
}

function rayGround(ray: THREE.Ray): THREE.Vector3 | null {
  if (Math.abs(ray.direction.y) < 1e-5) return null
  const t = -ray.origin.y / ray.direction.y
  if (t <= 0) return null
  return ray.origin.clone().addScaledVector(ray.direction, t)
}

interface PanelHit {
  point: THREE.Vector3
  cabinet: Cabinet
  panel: Panel
}

/** 用数据（板件 OBB）做射线拾取，不依赖渲染细节；返回最近命中的板件表面点（世界坐标，米） */
function pickPanelAlongRay(cabinets: Cabinet[], ray: THREE.Ray): PanelHit | null {
  let best: PanelHit | null = null
  let bestDist = Infinity
  const unit = new THREE.Vector3(1, 1, 1)
  const euler = new THREE.Euler()
  const worldPos = new THREE.Vector3()
  const worldQuat = new THREE.Quaternion()
  const mat = new THREE.Matrix4()
  const inv = new THREE.Matrix4()
  const rayLocal = new THREE.Ray()
  const box = new THREE.Box3()
  const localHit = new THREE.Vector3()
  const worldHit = new THREE.Vector3()
  const qCab = new THREE.Quaternion()
  for (const cab of cabinets) {
    if (!cab.visible) continue
    qCab.setFromAxisAngle(Y_AXIS, cab.rotationY)
    for (const p of cab.panels) {
      if (!p.visible) continue
      worldPos.set(mmToM(p.position[0]), mmToM(p.position[1]), mmToM(p.position[2]))
      euler.set(p.rotation[0], p.rotation[1], p.rotation[2])
      const qPart = new THREE.Quaternion().setFromEuler(euler)
      worldQuat.copy(qCab).multiply(qPart)
      worldPos.applyAxisAngle(Y_AXIS, cab.rotationY).add(new THREE.Vector3(mmToM(cab.position[0]), mmToM(cab.position[1]), mmToM(cab.position[2])))
      mat.compose(worldPos, worldQuat, unit)
      inv.copy(mat).invert()
      rayLocal.origin.copy(ray.origin).applyMatrix4(inv)
      rayLocal.direction.copy(ray.direction).transformDirection(inv)
      box.set(
        new THREE.Vector3(-mmToM(p.size[0]) / 2, -mmToM(p.size[1]) / 2, -mmToM(p.size[2]) / 2),
        new THREE.Vector3(mmToM(p.size[0]) / 2, mmToM(p.size[1]) / 2, mmToM(p.size[2]) / 2),
      )
      if (rayLocal.intersectBox(box, localHit)) {
        const dist = rayLocal.origin.distanceTo(localHit)
        if (dist < bestDist) {
          bestDist = dist
          worldHit.copy(localHit).applyMatrix4(mat)
          best = { point: worldHit.clone(), cabinet: cab, panel: p }
        }
      }
    }
  }
  return best
}

/** 世界坐标点是否落在某个普通柜体（非自由区）的包围盒内 */
function cabinetAtWorld(cabinets: Cabinet[], point: THREE.Vector3): Cabinet | null {
  for (const c of cabinets) {
    if (!c.visible || c.freeform || Math.abs(c.rotationY) > 1e-3) continue
    const local = worldToCabinetLocal(c, point)
    if (local[0] >= -1 && local[0] <= c.width + 1 && local[1] >= -1 && local[1] <= c.height + 1 && local[2] >= -1 && local[2] <= c.depth + 1) return c
  }
  return null
}

type CutPlane3D = 'front' | 'side' | 'top'

/** 根据当前镜头朝向选择切割平面：正面看→front(x/y)，侧面看→side(z/y)，俯视看→top(x/z) */
function chooseCutPlane(camera: THREE.Camera): CutPlane3D {
  const dir = new THREE.Vector3()
  camera.getWorldDirection(dir)
  if (Math.abs(dir.y) > 0.72) return 'top'
  if (Math.abs(dir.x) > Math.abs(dir.z)) return 'side'
  return 'front'
}

interface CutBuild3D {
  spec: CutSpec
  orientation: 'horizontal' | 'vertical'
  p1: THREE.Vector3
  p2: THREE.Vector3
}

/** 把一次世界坐标拖动换算为自动吸附水平/竖直的切割线（世界坐标 mm） */
function buildCut3D(start: THREE.Vector3, cur: THREE.Vector3, plane: CutPlane3D, step: number): CutBuild3D {
  const sm: [number, number, number] = [start.x * 1000, start.y * 1000, start.z * 1000]
  const cm: [number, number, number] = [cur.x * 1000, cur.y * 1000, cur.z * 1000]
  const uAxis = plane === 'side' ? 2 : 0
  const vAxis = plane === 'top' ? 2 : 1
  const su = sm[uAxis], sv = sm[vAxis], cu = cm[uAxis], cv = cm[vAxis]
  if (Math.abs(cu - su) >= Math.abs(cv - sv)) {
    const coord = SNAP((sv + cv) / 2, step)
    const span: [number, number] = [Math.min(su, cu), Math.max(su, cu)]
    const a = [...sm] as Vec3, b = [...sm] as Vec3
    a[uAxis] = span[0]; b[uAxis] = span[1]
    a[vAxis] = coord; b[vAxis] = coord
    return {
      spec: { plane, orientation: 'horizontal', coord, span, snap: step },
      orientation: 'horizontal',
      p1: new THREE.Vector3(mmToM(a[0]), mmToM(a[1]), mmToM(a[2])),
      p2: new THREE.Vector3(mmToM(b[0]), mmToM(b[1]), mmToM(b[2])),
    }
  }
  const coord = SNAP((su + cu) / 2, step)
  const span: [number, number] = [Math.min(sv, cv), Math.max(sv, cv)]
  const a = [...sm] as Vec3, b = [...sm] as Vec3
  a[uAxis] = coord; b[uAxis] = coord
  a[vAxis] = span[0]; b[vAxis] = span[1]
  return {
    spec: { plane, orientation: 'vertical', coord, span, snap: step },
    orientation: 'vertical',
    p1: new THREE.Vector3(mmToM(a[0]), mmToM(a[1]), mmToM(a[2])),
    p2: new THREE.Vector3(mmToM(b[0]), mmToM(b[1]), mmToM(b[2])),
  }
}

interface DragState {
  target: 'cabinet' | 'panel' | 'hardware' | 'annotation'
  cabinetId: string
  partId: string
  startX: number
  startY: number
  original: [number, number, number]
  originalRotation: number
  /** 是否真的移动过：没有移动的点击不进入历史、不触发保存 */
  moved: boolean
  /** 屏幕平面拖拽：拖拽平面 + 按下时的射线交点（让部件跟着笔在上下/左右/前后三轴自由移动） */
  plane?: THREE.Plane
  rayStart?: THREE.Vector3 | null
}

function useDragHandlers() {
  const { gl, camera } = useThree()
  const drag = useRef<DragState | null>(null)
  const controls = useThree((s) => s.controls) as { enabled: boolean } | null
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  const tool = useStore((s) => s.tool)
  const beginDrag = useStore((s) => s.beginDrag)
  const liveUpdateCabinet = useStore((s) => s.liveUpdateCabinet)
  const liveUpdatePart = useStore((s) => s.liveUpdatePart)
  const liveUpdateAnnotation = useStore((s) => s.liveUpdateAnnotation)
  const commitDrag = useStore((s) => s.commitDrag)

  useEffect(() => {
    const el = gl.domElement
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const worldOnPlane = (cx: number, cy: number, plane: THREE.Plane): THREE.Vector3 | null => {
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height) return null
      ndc.set(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const out = new THREE.Vector3()
      return raycaster.ray.intersectPlane(plane, out) ? out : null
    }
    const onMove = (e: PointerEvent) => {
      const d = drag.current
      if (!d || (tool !== 'move' && tool !== 'rotate')) return
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      const s = useStore.getState()
      if (tool === 'move') {
        // 笔触跟随：在过部件中心、朝向镜头的平面上求射线交点，部件在 X/Y/Z 三轴同时跟着笔移动
        if (!d.plane) {
          const cab = s.project?.cabinets.find((c) => c.id === d.cabinetId)
          const base = new THREE.Vector3(d.original[0] / 1000, d.original[1] / 1000, d.original[2] / 1000)
          if (cab && d.target !== 'cabinet') {
            // 自由拼装区柜体在世界原点；普通柜体把局部坐标转回世界坐标
            if (!cab.freeform) base.applyAxisAngle(Y_AXIS, cab.rotationY).add(new THREE.Vector3(cab.position[0] / 1000, cab.position[1] / 1000, cab.position[2] / 1000))
          }
          const n = camera.getWorldDirection(new THREE.Vector3())
          d.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, base)
          d.rayStart = worldOnPlane(d.startX, d.startY, d.plane)
        }
        if (!d.moved) {
          if (Math.abs(dx) + Math.abs(dy) < 2) return
          d.moved = true
          beginDrag()
        }
        const cur = worldOnPlane(e.clientX, e.clientY, d.plane)
        if (!cur || !d.rayStart) return
        let ddx = (cur.x - d.rayStart.x) * 1000
        let ddy = (cur.y - d.rayStart.y) * 1000
        let ddz = (cur.z - d.rayStart.z) * 1000
        // 按住 Shift：只上下移动（锁定高度）；按住 Alt：只前后左右移动（锁定高度）
        if (e.altKey) ddy = 0
        if (e.shiftKey) { ddx = 0; ddz = 0 }
        const step = s.project?.settings.snap ?? 1
        const cab = s.project?.cabinets.find((c) => c.id === d.cabinetId)
        // 部件坐标是柜体局部坐标：把世界位移反旋到柜体坐标系
        if (cab && d.target !== 'cabinet' && !cab.freeform) {
          const v = new THREE.Vector3(ddx, 0, ddz).applyAxisAngle(Y_AXIS, -cab.rotationY)
          ddx = v.x; ddz = v.z
        }
        const snapV = (v: number) => Math.round(v / step) * step
        if (d.target === 'cabinet') {
          const next: [number, number, number] = [snapV(d.original[0] + ddx), d.original[1] + ddy, snapV(d.original[2] + ddz)]
          liveUpdateCabinet(d.cabinetId, { position: next })
        } else if (d.target === 'panel') {
          const next: [number, number, number] = [snapV(d.original[0] + ddx), snapV(d.original[1] + ddy), snapV(d.original[2] + ddz)]
          liveUpdatePart(d.cabinetId, 'panel', d.partId, { position: next })
        } else if (d.target === 'hardware') {
          const next: [number, number, number] = [snapV(d.original[0] + ddx), snapV(d.original[1] + ddy), snapV(d.original[2] + ddz)]
          liveUpdatePart(d.cabinetId, 'hardware', d.partId, { position: next })
        } else {
          // 文字说明自由摆放，不吸附网格
          liveUpdateAnnotation(d.cabinetId, d.partId, [d.original[0] + ddx, d.original[1] + ddy, d.original[2] + ddz])
        }
        return
      }
      if (!d.moved) {
        if (Math.abs(dx) + Math.abs(dy) < 2) return
        d.moved = true
        beginDrag()
      }
      if (tool === 'rotate') {
        const next = d.originalRotation + dx * 0.008
        if (d.target === 'cabinet') liveUpdateCabinet(d.cabinetId, { rotationY: next })
        else if (d.target === 'panel') liveUpdatePart(d.cabinetId, 'panel', d.partId, { rotation: [0, next, 0] as [number, number, number] })
      }
    }
    const onUp = () => {
      const d = drag.current
      drag.current = null
      if (controlsRef.current) controlsRef.current.enabled = true
      if (d?.moved) commitDrag()
    }
    el.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      el.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [gl, camera, tool, beginDrag, liveUpdateCabinet, liveUpdatePart, liveUpdateAnnotation, commitDrag])

  return (state: Omit<DragState, 'startX' | 'startY' | 'moved'>, e: { clientX: number; clientY: number }) => {
    if (tool !== 'move' && tool !== 'rotate') return
    // 拖部件时暂停轨道相机，避免“一边移动部件一边转视角”
    if (controlsRef.current) controlsRef.current.enabled = false
    drag.current = { ...state, startX: e.clientX, startY: e.clientY, moved: false }
  }
}

interface PartProps {
  cabinet: Cabinet
  wireframe: boolean
  selected: boolean
  onSelect: (e: ThreeEvent<MouseEvent>) => void
  startDrag: (state: Omit<DragState, 'startX' | 'startY' | 'moved'>, e: { clientX: number; clientY: number }) => void
}

/**
 * 双击部件：
 * - 开合工具：双击门板 / 抽屉切换打开 / 关闭（单击已按 detail 判断切换一次，这里不重复切换）
 * - 选择 / 移动 / 旋转：板件 → 板件笔触编辑；门板 / 抽屉 / 五金 → 选中并进入编辑界面（不再切换开合）
 */
function handlePartDoubleClick(cabinetId: string, part: { kind: 'panel' | 'door' | 'drawer' | 'hardware'; id?: string }) {
  const s = useStore.getState()
  if (s.tool === 'add' || s.tool === 'cut') return
  if (!part.id) return
  if (s.tool === 'openclose') return
  if (part.kind === 'panel') { s.openBoardCut(cabinetId, part.id); return }
  const cab = s.project?.cabinets.find((c) => c.id === cabinetId)
  const selectAndEdit = (kind: 'door' | 'drawer' | 'hardware') => {
    s.selectCabinet(cabinetId)
    if (s.selectScope === 'part') s.selectPart({ kind, id: part.id! })
    if (!cab || cab.sketch || cab.drawn || cab.freeform) {
      const st = useStore.getState()
      st.showToast(cab?.freeform ? '自由拼装区：已在右侧属性面板选中该部件，可直接编辑' : '已选中该部件，可在右侧属性面板编辑；重新进入画柜 / 手绘编辑请双击柜体名称')
      setTimeout(() => useStore.getState().showToast(null), 2600)
      return
    }
    s.openCabinetEditor(cabinetId)
  }
  if (part.kind === 'door' || part.kind === 'drawer') { selectAndEdit(part.kind); return }
  selectAndEdit('hardware')
}

function penKindLabel(kind: 'door' | 'drawer' | 'pegboard' | 'hardware' | 'board'): string {
  return kind === 'door' ? '门板' : kind === 'drawer' ? '抽屉' : kind === 'pegboard' ? '洞洞板' : kind === 'hardware' ? '五金' : '板件'
}

/** 3D 笔触加板：按世界起止点计算自由板件尺寸与中心（笔触画多长板件就多长） */
function strokeBoard3D(kind: AddBoardKind, a: THREE.Vector3, b: THREE.Vector3, step: number, thickness: number): { size: Vec3; center: Vec3 } {
  const T = Math.max(6, thickness)
  const S = (v: number) => (step > 0 ? Math.round(v / step) * step : Math.round(v))
  const ax = a.x * 1000, ay = a.y * 1000, az = a.z * 1000
  const bx = b.x * 1000, by = b.y * 1000, bz = b.z * 1000
  const dx = Math.abs(bx - ax), dy = Math.abs(by - ay), dz = Math.abs(bz - az)
  const cx = (ax + bx) / 2, cy = (ay + by) / 2, cz = (az + bz) / 2
  const clampY = (h: number, y: number) => Math.max(h / 2, Math.min(FREEFORM_SIZE - h / 2, y))
  const round = (v: number, min = 60) => Math.max(min, S(v))
  if (kind === 'shelf') {
    if (dx >= dz && dx >= 60) return { size: [round(dx), T, 400], center: [S(cx), clampY(T, ay + T / 2), S(az)] }
    if (dz >= 60) return { size: [600, T, round(dz)], center: [S(ax), clampY(T, ay + T / 2), S(cz)] }
    return { size: [600, T, 400], center: [S(ax), clampY(T, ay + T / 2), S(az)] }
  }
  if (kind === 'divider') {
    const h = dy >= 80 ? round(dy, 120) : 800
    const d = dz >= 80 ? round(dz, 100) : 400
    return { size: [T, h, d], center: [S(ax), dy >= 80 ? clampY(h, S(cy)) : clampY(h, 400), dz >= 80 ? S(cz) : S(az + 200)] }
  }
  const isWall = kind === 'wall'
  const w = dx >= 80 ? round(dx, isWall ? 160 : 80) : (isWall ? 2400 : 1200)
  const h = dy >= 80 ? round(dy, isWall ? 160 : 80) : (isWall ? 2200 : 1500)
  return { size: [w, h, isWall ? Math.max(20, T + 22) : T], center: [dx >= 80 ? S(cx) : S(ax), dy >= 80 ? clampY(h, S(cy)) : clampY(h, h / 2), S(az)] }
}

function PanelMesh({ panel, materials, wireframe, selected, onSelect, startDrag, cabinet }: PartProps & { panel: Panel; materials: Material[] }) {
  const geometry = useMemo(() => {
    if (!panel.shapePoints?.length) return null
    return makeExtrudeGeometry(panel.shapePoints, panel.extrudeLength ?? panel.thickness, panel.extrudeAxis ?? 'z', panel.holes)
  }, [panel.shapePoints, panel.holes, panel.thickness, panel.extrudeAxis, panel.extrudeLength])
  useEffect(() => () => geometry?.dispose(), [geometry])
  const mat = materialProps(findMaterial(materials, panel.materialId), wireframe)
  return (
    <mesh
      position={v3(panel.position)}
      rotation={panel.rotation}
      visible={panel.visible}
      onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
      onDoubleClick={(e) => { e.stopPropagation(); handlePartDoubleClick(cabinet.id, { kind: 'panel', id: panel.id }) }}
      onPointerDown={(e) => {
        const tool = useStore.getState().tool
        if (tool !== 'move' && tool !== 'rotate') return
        if (panel.locked) return
        e.stopPropagation()
        startDrag({ target: 'panel', cabinetId: cabinet.id, partId: panel.id, original: panel.position, originalRotation: panel.rotation[1] }, e as unknown as { clientX: number; clientY: number })
      }}
      castShadow
      receiveShadow
    >
      {geometry ? <primitive object={geometry} attach="geometry" /> : <boxGeometry args={v3(panel.size)} />}
      <meshStandardMaterial {...mat} />
      {selected && <Edges color="#4da3ff" threshold={15} />}
    </mesh>
  )
}

function DoorMesh({ door, materials, wireframe, selected, onSelect, cabinet }: PartProps & { door: Door; materials: Material[] }) {
  const pivot = useRef<THREE.Group>(null)
  const current = useRef(0)
  const w = mmToM(door.size[0])
  const h = mmToM(door.size[1])
  const t = mmToM(door.thickness)
  const isVertical = door.type === 'liftUp' || door.type === 'flipDown'
  const hingeSign = door.hingeSide === 'left' ? 1 : -1
  // 异形/弧形门板：真实轮廓挤出几何；带开口/镂空时在挤出形状中挖孔（玻璃窗 / 通风口 / 随轮廓镂空）
  const geometry = useMemo(() => {
    const withHoles = doorGeometryShape(door)
    if (withHoles) return makeExtrudeGeometry(withHoles.outer, door.extrudeLength ?? door.thickness, door.extrudeAxis ?? 'z', withHoles.holes)
    if (!door.shapePoints?.length) return null
    return makeExtrudeGeometry(door.shapePoints, door.extrudeLength ?? door.thickness, door.extrudeAxis ?? 'z')
  }, [door.shapePoints, door.openings, door.thickness, door.extrudeAxis, door.extrudeLength, door.size[0], door.size[1]])
  useEffect(() => () => geometry?.dispose(), [geometry])

  useFrame((_, delta) => {
    if (!pivot.current) return
    const target = door.isOpen ? THREE.MathUtils.degToRad(door.openAngle) * (door.hingeSide === 'left' ? 1 : -1) : 0
    current.current = THREE.MathUtils.damp(current.current, target, 5, delta)
    if (door.type === 'sliding') {
      pivot.current.position.x = door.isOpen ? (door.hingeSide === 'left' ? w / 2 : -w / 2) : 0
    } else if (isVertical) {
      pivot.current.rotation.x = current.current
    } else {
      pivot.current.rotation.y = current.current
    }
  })

  if (!door.visible) return null
  const mat = materialProps(findMaterial(materials, door.materialId), wireframe)
  return (
    <group position={v3(door.position)} rotation={door.rotation}>
      <group ref={pivot} position={isVertical ? [0, -h / 2, 0] : [hingeSign * -w / 2, 0, 0]}>
        <mesh
          position={isVertical ? [0, h / 2, 0] : [hingeSign * w / 2, 0, 0]}
          onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
          onDoubleClick={(e) => { e.stopPropagation(); handlePartDoubleClick(cabinet.id, { kind: 'door', id: door.id }) }}
          castShadow
          receiveShadow
        >
          {geometry ? <primitive object={geometry} attach="geometry" /> : <boxGeometry args={[w, h, t]} />}
          {door.glass ? (
            <meshPhysicalMaterial color="#cfe6ef" transparent opacity={0.42} roughness={0.06} metalness={0.15} clearcoat={1} depthWrite={false} />
          ) : (
            <meshStandardMaterial {...mat} />
          )}
          {door.glass && (
            <>
              <mesh position={[0, 0, t / 2 + 0.002]}>
                <planeGeometry args={[w, h]} />
                <meshBasicMaterial color="#eaf6fb" transparent opacity={0.12} side={THREE.DoubleSide} />
              </mesh>
              <Edges color="#9bb9c4" threshold={15} />
            </>
          )}
          {selected && <Edges color="#4da3ff" threshold={15} />}
        </mesh>
        {door.glass && (() => {
          // 玻璃门可见框格：与 2D 一致的木色边框 + 十字中梃（高门再加两道横档），装在可开合的门轴上跟随旋转
          const fw = Math.max(0.024, Math.min(0.065, Math.min(w, h) * 0.075))
          const cross = Math.max(0.016, fw * 0.5)
          const ft = Math.max(t * 1.04, 0.026)
          const fm = { color: '#8a6f4d', roughness: 0.5, metalness: 0.05 }
          const innerW = Math.max(0.01, w - fw * 2)
          const innerH = Math.max(0.01, h - fw * 2)
          const bars: Array<[number, number, number, number]> = [
            [0, h / 2 - fw / 2, w, fw],
            [0, -h / 2 + fw / 2, w, fw],
            [-w / 2 + fw / 2, 0, fw, innerH],
            [w / 2 - fw / 2, 0, fw, innerH],
            [0, 0, cross, innerH],
            [0, 0, innerW, cross],
          ]
          if (h > 1.15) {
            bars.push([0, h / 4, innerW, cross * 0.8], [0, -h / 4, innerW, cross * 0.8])
          }
          return (
            <group position={isVertical ? [0, h / 2, 0] : [hingeSign * w / 2, 0, 0]}>
              {bars.map(([x, y, bw, bh], bi) => (
                <mesh key={bi} position={[x, y, 0]} castShadow>
                  <boxGeometry args={[Math.max(0.008, bw), Math.max(0.008, bh), ft]} />
                  <meshStandardMaterial {...fm} wireframe={wireframe} />
                </mesh>
              ))}
            </group>
          )
        })()}
      </group>
    </group>
  )
}

function DrawerMesh({ drawer, panels, materials, wireframe, selected, onSelect, cabinet }: PartProps & { drawer: Drawer; panels: Panel[]; materials: Material[] }) {
  const group = useRef<THREE.Group>(null)
  const current = useRef(0)
  const products = useStore((s) => s.project?.hardwareProducts)
  const product = drawer.productId ? findHardwareProduct(products, drawer.productId) : undefined
  useFrame((_, delta) => {
    if (!group.current) return
    current.current = THREE.MathUtils.damp(current.current, mmToM(drawer.extension), 6, delta)
    group.current.position.z = current.current
  })
  if (!drawer.visible) return null
  // 参数化产品抽屉：抽盒结构（侧板/底板/背板/抽面/拉手/滑轨）全部由产品 3D 模型按真实尺寸生成
  if (product) {
    const materialColor = drawer.color ?? findMaterial(materials, drawer.materialId).color
    return (
      <group
        position={v3(drawer.position)}
        onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
        onDoubleClick={(e) => { e.stopPropagation(); handlePartDoubleClick(cabinet.id, { kind: 'drawer', id: drawer.id }) }}
      >
        <DrawerProduct3D drawer={drawer} product={product} materialColor={materialColor} wireframe={wireframe} selected={selected} />
      </group>
    )
  }
  return (
    <group position={v3(drawer.position)}>
      <group ref={group}>
        {panels.map((p) => {
          const mat = materialProps(findMaterial(materials, p.materialId), wireframe)
          return (
            <mesh
              key={p.id}
              position={[mmToM(p.position[0] - drawer.position[0]), mmToM(p.position[1] - drawer.position[1]), mmToM(p.position[2] - drawer.position[2])]}
              rotation={p.rotation}
              visible={p.visible}
              onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
              onDoubleClick={(e) => { e.stopPropagation(); handlePartDoubleClick(cabinet.id, { kind: 'drawer', id: drawer.id }) }}
              castShadow
            >
              <boxGeometry args={v3(p.size)} />
              <meshStandardMaterial {...mat} />
              {selected && <Edges color="#4da3ff" threshold={15} />}
            </mesh>
          )
        })}
        <mesh position={[0, 0, mmToM(drawer.size[2] / 2 + 60)]}
          onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
          onDoubleClick={(e) => { e.stopPropagation(); handlePartDoubleClick(cabinet.id, { kind: 'drawer', id: drawer.id }) }}>
          <boxGeometry args={[mmToM(drawer.size[0] * 0.35), mmToM(18), mmToM(24)]} />
          <meshStandardMaterial color="#b9a077" metalness={0.8} roughness={0.3} />
        </mesh>
      </group>
    </group>
  )
}

const SPECIAL_HARDWARE = new Set<Hardware['type']>([
  'wallBracket', 'floorUpright', 'slottedUpright', 'shelfBracket', 'railBracket', 'wireShelf',
  'catPost', 'catPlatform', 'catHouse', 'catHammock', 'catBridge', 'catScratcher', 'catToy', 'catLadder',
])

/** 猫具与金属支架的专用几何：不是用长方体假装，而是按组件类型生成真实结构 */
function SpecialHardwareShape({ hardware, mat, selected }: { hardware: Hardware; mat: ThreeMaterialProps; selected: boolean }) {
  const [w, h, d] = hardware.size
  const sel = () => selected ? <Edges color="#4da3ff" threshold={15} /> : null
  const m = (color: string, roughness = 0.8, metalness = 0.1) => ({ color, roughness, metalness, side: THREE.DoubleSide })

  switch (hardware.type) {
    case 'catPost':
      return (
        <group>
          <mesh castShadow receiveShadow>
            <cylinderGeometry args={[mmToM(w / 2), mmToM(w / 2), mmToM(h), 14]} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          {Array.from({ length: 5 }, (_, i) => (
            <mesh key={i} position={[0, mmToM(h * (i / 6 - 0.4)), 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[mmToM(w / 2 + 1), mmToM(2), 4, 18]} />
              <meshStandardMaterial color="#b19361" roughness={1} />
            </mesh>
          ))}
          <mesh position={[0, -mmToM(h / 2) + mmToM(6), 0]} castShadow>
            <cylinderGeometry args={[mmToM(w / 2 + 18), mmToM(w / 2 + 18), mmToM(12), 16]} />
            <meshStandardMaterial color="#8a7a5e" roughness={0.9} />
          </mesh>
        </group>
      )
    case 'catPlatform':
      return (
        <group>
          <mesh castShadow receiveShadow>
            <boxGeometry args={v3([w, h, d])} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          <mesh position={[0, mmToM(h / 2 + 5), 0]} castShadow>
            <boxGeometry args={v3([Math.max(20, w - 16), 10, Math.max(20, d - 16)])} />
            <meshStandardMaterial {...m('#9b9080', 1)} />
          </mesh>
        </group>
      )
    case 'catHouse':
      return (
        <group>
          <mesh castShadow receiveShadow>
            <boxGeometry args={v3([w, h, d])} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          <mesh position={[0, -mmToM(h * 0.1), mmToM(d / 2 + 2)]}>
            <circleGeometry args={[mmToM(Math.min(w, d) * 0.3), 24]} />
            <meshStandardMaterial color="#2b2723" side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, mmToM(h / 2 + 10), 0]} castShadow>
            <boxGeometry args={v3([w + 24, 20, d + 24])} />
            <meshStandardMaterial {...mat} />
          </mesh>
        </group>
      )
    case 'catHammock':
      return (
        <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[mmToM(d / 2), mmToM(d / 2), mmToM(w), 18, 1, true, 0, Math.PI]} />
          <meshStandardMaterial {...mat} />
          {sel()}
        </mesh>
      )
    case 'catBridge':
      return (
        <group>
          <mesh castShadow receiveShadow>
            <boxGeometry args={v3([w, h, d])} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[0, mmToM(h / 2 + 55), s * mmToM(d / 2)]}>
              <boxGeometry args={v3([w, 8, 8])} />
              <meshStandardMaterial color="#bd9f6c" roughness={0.9} />
            </mesh>
          ))}
          {Array.from({ length: 5 }, (_, i) => (
            <mesh key={`r${i}`} position={[mmToM(-w / 2 + (w * (i + 1)) / 6), mmToM(h / 2 + 28), 0]}>
              <boxGeometry args={v3([7, 56, d])} />
              <meshStandardMaterial color="#cbb08a" roughness={1} />
            </mesh>
          ))}
        </group>
      )
    case 'catScratcher':
      return (
        <group rotation={[-0.32, 0, 0]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={v3([w, h, d])} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          {Array.from({ length: 6 }, (_, i) => (
            <mesh key={i} position={[0, mmToM(-h / 2 + (h * (i + 1)) / 7), mmToM(d / 2 + 1)]}>
              <boxGeometry args={v3([w - 12, 5, 3])} />
              <meshStandardMaterial {...mat} />
            </mesh>
          ))}
        </group>
      )
    case 'catToy':
      return (
        <group>
          <mesh position={[0, -mmToM(h / 2), 0]}>
            <cylinderGeometry args={[mmToM(2), mmToM(2), mmToM(h), 6]} />
            <meshStandardMaterial color="#e8e5dd" />
            {sel()}
          </mesh>
          <mesh position={[0, -mmToM(h), 0]} castShadow>
            <sphereGeometry args={[mmToM(Math.min(w, d) / 2), 14, 12]} />
            <meshStandardMaterial {...mat} />
          </mesh>
        </group>
      )
    case 'catLadder': {
      const rungCount = Math.max(2, Math.round(h / 180))
      return (
        <group>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * mmToM(w / 2), 0, 0]} castShadow>
              <boxGeometry args={v3([22, h, 24])} />
              <meshStandardMaterial {...mat} />
              {s === -1 ? sel() : null}
            </mesh>
          ))}
          {Array.from({ length: rungCount }, (_, i) => (
            <mesh key={i} position={[0, mmToM(-h / 2 + (h * (i + 1)) / (rungCount + 1)), 0]}>
              <boxGeometry args={v3([w, 20, 28])} />
              <meshStandardMaterial {...mat} />
            </mesh>
          ))}
        </group>
      )
    }
    case 'wallBracket':
    case 'shelfBracket':
      return (
        <group>
          <mesh position={[0, mmToM(-h / 2), mmToM(-d / 2)]} castShadow>
            <boxGeometry args={v3([w, h, 12])} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          <mesh position={[0, mmToM(-h / 2 + 6), 0]} castShadow>
            <boxGeometry args={v3([w, 12, d])} />
            <meshStandardMaterial {...mat} />
          </mesh>
          <mesh position={[0, mmToM(-h / 2 + h * 0.3), mmToM(-d * 0.28)]} rotation={[-Math.PI / 4, 0, 0]}>
            <boxGeometry args={v3([Math.max(12, w * 0.5), 10, Math.min(h, d) * 0.75])} />
            <meshStandardMaterial {...mat} />
          </mesh>
        </group>
      )
    case 'floorUpright':
    case 'slottedUpright': {
      const slots = Math.min(24, Math.max(2, Math.round(h / 110)))
      return (
        <group>
          <mesh castShadow receiveShadow>
            <boxGeometry args={v3([w, h, d])} />
            <meshStandardMaterial {...mat} metalness={Math.max(0.5, mat.metalness)} />
            {sel()}
          </mesh>
          {Array.from({ length: slots }, (_, i) => (
            <mesh key={i} position={[0, mmToM(-h / 2 + (h * (i + 1)) / (slots + 1)), mmToM(d / 2 + 0.6)]}>
              <boxGeometry args={v3([Math.max(4, w * 0.5), 9, 2])} />
              <meshStandardMaterial color="#3a4046" roughness={0.9} />
            </mesh>
          ))}
        </group>
      )
    }
    case 'railBracket':
      return (
        <group>
          <mesh position={[0, -mmToM(h / 2), 0]} castShadow>
            <boxGeometry args={v3([w, 12, d])} />
            <meshStandardMaterial {...mat} />
            {sel()}
          </mesh>
          <mesh position={[0, 0, mmToM(-d / 2 + 8)]} castShadow>
            <boxGeometry args={v3([w, h, 14])} />
            <meshStandardMaterial {...mat} />
          </mesh>
          <mesh position={[0, mmToM(h / 2 - 8), mmToM(d / 2 - 22)]}>
            <boxGeometry args={v3([w, 16, 34])} />
            <meshStandardMaterial {...m('#c6b08c', 0.35, 0.7)} />
          </mesh>
        </group>
      )
    case 'wireShelf': {
      const across = Math.max(2, Math.round(d / 110))
      const along = Math.max(2, Math.round(w / 110))
      return (
        <group>
          {Array.from({ length: across + 1 }, (_, i) => (
            <mesh key={`a${i}`} position={[0, 0, mmToM(-d / 2 + (d * i) / across)]}>
              <boxGeometry args={v3([w, 8, 6])} />
              <meshStandardMaterial {...mat} metalness={Math.max(0.5, mat.metalness)} />
            </mesh>
          ))}
          {Array.from({ length: along + 1 }, (_, i) => (
            <mesh key={`b${i}`} position={[mmToM(-w / 2 + (w * i) / along), mmToM(2), 0]}>
              <boxGeometry args={v3([6, 8, d])} />
              <meshStandardMaterial {...mat} metalness={Math.max(0.5, mat.metalness)} />
            </mesh>
          ))}
          {[-1, 1].map((s) => (
            <mesh key={`f${s}`} position={[0, mmToM(-h / 2), s * mmToM(d / 2)]}>
              <boxGeometry args={v3([w, h, 8])} />
              <meshStandardMaterial {...mat} />
            </mesh>
          ))}
          <mesh>
            <boxGeometry args={v3([w, h, d])} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            {sel()}
          </mesh>
        </group>
      )
    }
    default:
      return null
  }
}

function HardwareMesh({ hardware, materials, wireframe, selected, onSelect, startDrag, cabinet }: PartProps & { hardware: Hardware; materials: Material[] }) {
  const ref = useRef<THREE.Group>(null)
  const spin = useRef(0)
  const products = useStore((s) => s.project?.hardwareProducts)
  const product = hardware.productId ? findHardwareProduct(products, hardware.productId) : undefined
  const isRotating = ['carousel', 'flyfish', 'rotatingShoe', 'rotatingHanger'].includes(hardware.type)
  const isRod = ['hangerRod', 'faucet'].includes(hardware.type)
  const rodAlongX = hardware.type === 'hangerRod' && hardware.size[0] > hardware.size[2]
  useFrame((_, delta) => {
    if (!ref.current || product) return
    spin.current = THREE.MathUtils.damp(spin.current, THREE.MathUtils.degToRad(hardware.spin), 4, delta)
    if (isRotating) ref.current.rotation.y = spin.current
    if (['basket', 'seasoningBasket', 'bowlBasket', 'clothBasket', 'pantsRack', 'pullOutShelf', 'tallBasket'].includes(hardware.type)) {
      ref.current.position.z = THREE.MathUtils.damp(ref.current.position.z, mmToM(hardware.extended), 5, delta)
    }
  })
  if (!hardware.visible) return null
  const mat = materialProps(findMaterial(materials, hardware.materialId), wireframe)
  const emissive = hardware.type === 'ledStrip'
  return (
    <group
      ref={ref}
      position={v3(hardware.position)}
      rotation={hardware.rotation}
      onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
      onDoubleClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; handlePartDoubleClick(cabinet.id, { kind: 'hardware', id: hardware.id }) }}
      onPointerDown={(e) => {
        const tool = useStore.getState().tool
        if (tool !== 'move' && tool !== 'rotate') return
        e.stopPropagation()
        startDrag({ target: 'hardware', cabinetId: cabinet.id, partId: hardware.id, original: hardware.position, originalRotation: hardware.rotation[1] }, e as unknown as { clientX: number; clientY: number })
      }}
    >
      {product ? (
        <HardwareProduct3D product={product} hardware={hardware} wireframe={wireframe} selected={selected} />
      ) : SPECIAL_HARDWARE.has(hardware.type) ? (
        <SpecialHardwareShape hardware={hardware} mat={mat} selected={selected} />
      ) : (
        <mesh castShadow rotation={rodAlongX ? [0, 0, Math.PI / 2] : [0, 0, 0]}>
          {isRod ? (
            <cylinderGeometry args={[
              mmToM(Math.min(...hardware.size) / 2),
              mmToM(Math.min(...hardware.size) / 2),
              mmToM(rodAlongX ? hardware.size[0] : hardware.size[1]),
              12,
            ]} />
          ) : <boxGeometry args={v3(hardware.size)} />}
          <meshStandardMaterial {...mat} emissive={emissive ? '#fff4cf' : '#000000'} emissiveIntensity={emissive ? 1.6 : 0} />
          {selected && <Edges color="#4da3ff" threshold={15} />}
        </mesh>
      )}
    </group>
  )
}

/** 3D 中的文字说明：Canvas 纹理精灵（始终面向镜头，可被 3D 截图导出）+ 关联引线 */
function AnnotationLabel({ cabinet, annotation, selected, onSelect, startDrag }: {
  cabinet: Cabinet
  annotation: Annotation
  selected: boolean
  onSelect: (e: ThreeEvent<MouseEvent>) => void
  startDrag: (state: Omit<DragState, 'startX' | 'startY' | 'moved'>, e: { clientX: number; clientY: number }) => void
}) {
  const resolved = useMemo(() => resolveAnnotation(cabinet, annotation), [cabinet, annotation])
  const label = useMemo(() => createLabelTexture(annotation.text, selected), [annotation.text, selected])
  useEffect(() => () => label.texture.dispose(), [label])

  const dx = resolved.anchor ? resolved.anchor[0] - resolved.position[0] : 0
  const dy = resolved.anchor ? resolved.anchor[1] - resolved.position[1] : 0
  const dz = resolved.anchor ? resolved.anchor[2] - resolved.position[2] : 0
  const hasLeader = !!resolved.anchor && Math.hypot(dx, dy, dz) > 40
  const leader = useMemo(() => {
    if (!hasLeader) return null
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(mmToM(dx), mmToM(dy), mmToM(dz)),
    ])
    const material = new THREE.LineBasicMaterial({ color: '#d98a1f', transparent: true, opacity: 0.95, depthTest: false, toneMapped: false })
    const line = new THREE.Line(geometry, material)
    line.renderOrder = 8
    return { line, geometry, material }
  }, [hasLeader, dx, dy, dz])
  useEffect(() => () => {
    if (!leader) return
    leader.geometry.dispose()
    leader.material.dispose()
  }, [leader])

  if (!annotation.visible) return null
  return (
    <group position={v3(resolved.position)}>
      <sprite
        scale={[label.width, label.height, 1]}
        renderOrder={10}
        onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
        onPointerDown={(e) => {
          const tool = useStore.getState().tool
          if (tool !== 'move' && tool !== 'rotate') return
          e.stopPropagation()
          startDrag({ target: 'annotation', cabinetId: cabinet.id, partId: annotation.id, original: resolved.position, originalRotation: 0 }, e as unknown as { clientX: number; clientY: number })
        }}
      >
        <spriteMaterial map={label.texture} transparent depthTest={false} depthWrite={false} toneMapped={false} fog={false} />
      </sprite>
      {leader && (
        <>
          <primitive object={leader.line} />
          <mesh position={[mmToM(dx), mmToM(dy), mmToM(dz)]} raycast={() => null}>
            <sphereGeometry args={[0.018, 8, 8]} />
            <meshBasicMaterial color="#d98a1f" depthTest={false} toneMapped={false} />
          </mesh>
        </>
      )}
    </group>
  )
}

interface ResizeTarget {
  type: 'cabinet' | 'part'
  partKind?: 'panel' | 'door' | 'drawer' | 'hardware'
  id: string
  center: Vec3
  size: Vec3
}

interface ResizeDragState extends ResizeTarget {
  cabinetId: string
  axis: 0 | 1 | 2
  sign: 1 | -1
  startClientX: number
  startClientY: number
  ux: number
  uy: number
  pixPerM: number
  width: number
  height: number
  depth: number
  cabPosition: Vec3
  moved: boolean
}

/** 部件自身旋转（弧度）：缩放手柄与拖动方向都要跟随部件旋转，旋转过的自由板 / 五金也能沿本地轴拖大小 */
function resizePartQuat(cabinet: Cabinet, target: ResizeTarget): THREE.Quaternion {
  let rot: Vec3 = [0, 0, 0]
  if (target.type === 'part') {
    if (target.partKind === 'panel') { const p = cabinet.panels.find((x) => x.id === target.id); if (p) rot = p.rotation }
    else if (target.partKind === 'door') { const d = cabinet.doors.find((x) => x.id === target.id); if (d) rot = d.rotation }
    // Drawer 没有独立 rotation 字段（滑轨始终按柜体坐标轴拉出）
    else if (target.partKind === 'hardware') { const h = cabinet.hardware.find((x) => x.id === target.id); if (h) rot = h.rotation }
  }
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'))
}

/** 选中板件/门板/抽屉（组件模式）或整个柜体（整体模式）后显示的 6 向缩放手柄，可用手写笔直接拖动调尺寸 */
function ResizeGizmo({ cabinet }: { cabinet: Cabinet }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const selection = useStore((s) => s.selection)
  const selectScope = useStore((s) => s.selectScope)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const tool = useStore((s) => s.tool)
  const dragRef = useRef<ResizeDragState | null>(null)
  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const controls = useThree((s) => s.controls) as { enabled: boolean } | null
  const controlsRef = useRef(controls)
  controlsRef.current = controls

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const movedPx = Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY)
      if (!d.moved) {
        if (movedPx < 3) return
        d.moved = true
        useStore.getState().beginDrag()
      }
      const dx = e.clientX - d.startClientX
      const dy = e.clientY - d.startClientY
      const alongPx = dx * d.ux + dy * d.uy
      const deltaMm = (alongPx / Math.max(0.0001, d.pixPerM)) * 1000
      const step = useStore.getState().project?.settings.snap ?? 1
      if (d.type === 'cabinet') {
        const res = resizeCabinetBox(
          { width: d.width, height: d.height, depth: d.depth, position: d.cabPosition },
          d.axis, d.sign, deltaMm, 100, step,
        )
        useStore.getState().liveResizeCabinet(d.cabinetId, res)
      } else if (d.partKind) {
        const res = resizeBox(d.size, d.center, d.axis, d.sign, deltaMm, 10, step)
        useStore.getState().liveUpdatePartSize(d.cabinetId, d.partKind, d.id, { size: res.size, position: res.position })
      }
    }
    const onUp = () => {
      const d = dragRef.current
      dragRef.current = null
      if (controlsRef.current) controlsRef.current.enabled = true
      if (d?.moved) useStore.getState().commitDrag()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const onStart = (e: ThreeEvent<PointerEvent>, target: ResizeTarget, axis: 0 | 1 | 2, sign: 1 | -1) => {
    e.stopPropagation()
    // 拖缩放手柄时暂停轨道旋转，松手后恢复
    if (controlsRef.current) controlsRef.current.enabled = false
    const cam = cameraRef.current
    const rect = gl.domElement.getBoundingClientRect()
    const partQuat = resizePartQuat(cabinet, target)
    const cabQuat = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, cabinet.rotationY)
    const fullQuat = cabQuat.clone().multiply(partQuat)
    const offMm = new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0)
      .multiplyScalar(target.size[axis] / 2 * sign).applyQuaternion(partQuat)
    const localHandle = new THREE.Vector3(
      mmToM(target.center[0] + offMm.x), mmToM(target.center[1] + offMm.y), mmToM(target.center[2] + offMm.z),
    )
    const world = localHandle.applyQuaternion(cabQuat).add(new THREE.Vector3(
      mmToM(cabinet.position[0]), mmToM(cabinet.position[1]), mmToM(cabinet.position[2]),
    ))
    const axisWorld = new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0).applyQuaternion(fullQuat)
    const p0 = world.clone().project(cam)
    const p1 = world.clone().add(axisWorld.clone().multiplyScalar(0.25)).project(cam)
    const sdx = ((p1.x - p0.x) * rect.width) / 2
    const sdy = (-(p1.y - p0.y) * rect.height) / 2
    const norm = Math.hypot(sdx, sdy)
    let ux = 0, uy = -1, pixPerM: number
    if (norm > 1.5) {
      ux = sdx / norm
      uy = sdy / norm
      pixPerM = norm / 0.25
    } else {
      // 该轴几乎正对镜头（屏幕投影很短）时退化为竖直拖动
      const dist = cam.position.distanceTo(world)
      const fov = (cam as THREE.PerspectiveCamera).fov ?? 45
      pixPerM = rect.height / (2 * Math.max(0.2, dist) * Math.tan((fov * Math.PI) / 360))
    }
    dragRef.current = {
      ...target,
      cabinetId: cabinet.id,
      axis,
      sign,
      startClientX: e.clientX,
      startClientY: e.clientY,
      ux,
      uy,
      pixPerM,
      width: cabinet.width,
      height: cabinet.height,
      depth: cabinet.depth,
      cabPosition: [...cabinet.position] as Vec3,
      moved: false,
    }
  }

  if (!cabinet.visible || tool !== 'select') return null
  let target: ResizeTarget | null = null
  // 整柜选中的来源：整体作用域选中，或刚生成/刚点选柜体且未选具体部件（组件作用域下也能直接拖 6 向手柄改宽/高/深）
  if (selectedCabinetId === cabinet.id && !cabinet.locked && !cabinet.freeform && (selectScope === 'whole' || !selection)) {
    target = {
      type: 'cabinet', id: cabinet.id,
      center: [cabinet.width / 2, cabinet.height / 2, cabinet.depth / 2],
      size: [cabinet.width, cabinet.height, cabinet.depth],
    }
  } else if (selectScope === 'part' && selection && selection.kind !== 'annotation') {
    if (selection.kind === 'panel') {
      const p = cabinet.panels.find((x) => x.id === selection.id)
      if (p && !p.locked && p.visible) target = { type: 'part', partKind: 'panel', id: p.id, center: p.position, size: p.size }
    } else if (selection.kind === 'door') {
      const d = cabinet.doors.find((x) => x.id === selection.id)
      if (d && d.visible) target = { type: 'part', partKind: 'door', id: d.id, center: d.position, size: d.size }
    } else if (selection.kind === 'drawer') {
      const d = cabinet.drawers.find((x) => x.id === selection.id)
      if (d && d.visible) target = { type: 'part', partKind: 'drawer', id: d.id, center: d.position, size: d.size }
    } else if (selection.kind === 'hardware') {
      const h = cabinet.hardware.find((x) => x.id === selection.id)
      if (h && h.visible) target = { type: 'part', partKind: 'hardware', id: h.id, center: h.position, size: h.size }
    }
  }
  if (!target) return null

  const handles: Array<{ key: string; pos: Vec3; axis: 0 | 1 | 2; sign: 1 | -1 }> = []
  const partQuat = resizePartQuat(cabinet, target)
  for (const axis of [0, 1, 2] as const) {
    for (const sign of [-1, 1] as const) {
      // 手柄位置按部件自身旋转偏移，旋转过的板件/五金手柄仍贴在对应表面外侧
      const off = new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0)
        .multiplyScalar(target.size[axis] / 2 * sign).applyQuaternion(partQuat)
      const pos: Vec3 = [target.center[0] + off.x, target.center[1] + off.y, target.center[2] + off.z]
      handles.push({ key: `${axis}${sign > 0 ? '+' : '-'}`, pos, axis, sign })
    }
  }
  return (
    <group>
      {handles.map((h) => (
        <mesh key={h.key} position={v3(h.pos)} renderOrder={30} frustumCulled={false}
          onPointerDown={(e) => onStart(e, target!, h.axis, h.sign)}>
          <sphereGeometry args={[target.type === 'cabinet' ? 0.12 : 0.095, 16, 12]} />
          <meshBasicMaterial color={AXIS_COLORS[h.axis]} depthTest={false} transparent opacity={0.95} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}

type MoveKind = 'panel' | 'door' | 'drawer' | 'hardware' | 'cabinet'

interface MoveTarget {
  kind: MoveKind
  id: string
  center: Vec3
  size: Vec3
}

interface MoveDragState extends MoveTarget {
  cabinetId: string
  axis: 0 | 1 | 2
  sign: 1 | -1
  startClientX: number
  startClientY: number
  ux: number
  uy: number
  pixPerM: number
  original: Vec3
  moved: boolean
}

/** 移动工具下的 6 向移动手柄：红=X、绿=Y（上下）、蓝=Z，用笔拖圆点沿轴移动选中部件 */
function MoveGizmo({ cabinet }: { cabinet: Cabinet }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const selection = useStore((s) => s.selection)
  const selectScope = useStore((s) => s.selectScope)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const tool = useStore((s) => s.tool)
  const controls = useThree((s) => s.controls) as { enabled: boolean } | null
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const dragRef = useRef<MoveDragState | null>(null)

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const movedPx = Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY)
      if (!d.moved) {
        if (movedPx < 3) return
        d.moved = true
        useStore.getState().beginDrag()
      }
      const dx = e.clientX - d.startClientX
      const dy = e.clientY - d.startClientY
      const alongPx = dx * d.ux + dy * d.uy
      const deltaMm = (alongPx / Math.max(0.0001, d.pixPerM)) * 1000 * d.sign
      const s = useStore.getState()
      const step = s.project?.settings.snap ?? 1
      const next = [...d.original] as Vec3
      next[d.axis] = SNAP(d.original[d.axis] + deltaMm, step)
      if (d.kind === 'cabinet') s.liveUpdateCabinet(d.cabinetId, { position: next })
      else s.liveUpdatePartSize(d.cabinetId, d.kind, d.id, { position: next })
    }
    const onUp = () => {
      const d = dragRef.current
      dragRef.current = null
      if (controlsRef.current) controlsRef.current.enabled = true
      if (d?.moved) useStore.getState().commitDrag()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const onStart = (e: ThreeEvent<PointerEvent>, target: MoveTarget, axis: 0 | 1 | 2, sign: 1 | -1) => {
    e.stopPropagation()
    if (controlsRef.current) controlsRef.current.enabled = false
    const cam = cameraRef.current
    const rect = gl.domElement.getBoundingClientRect()
    const localCenter = new THREE.Vector3(mmToM(target.center[0]), mmToM(target.center[1]), mmToM(target.center[2]))
    if (target.kind !== 'cabinet') localCenter.applyAxisAngle(Y_AXIS, cabinet.rotationY)
    const world = localCenter.add(new THREE.Vector3(mmToM(cabinet.position[0]), mmToM(cabinet.position[1]), mmToM(cabinet.position[2])))
    const axisWorld = new THREE.Vector3(axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0).applyAxisAngle(Y_AXIS, cabinet.rotationY)
    const p0 = world.clone().project(cam)
    const p1 = world.clone().add(axisWorld.clone().multiplyScalar(0.25)).project(cam)
    const sdx = ((p1.x - p0.x) * rect.width) / 2
    const sdy = (-(p1.y - p0.y) * rect.height) / 2
    const norm = Math.hypot(sdx, sdy)
    let ux = 0, uy = -1, pixPerM: number
    if (norm > 1.5) {
      ux = sdx / norm
      uy = sdy / norm
      pixPerM = norm / 0.25
    } else {
      const dist = cam.position.distanceTo(world)
      const fov = (cam as THREE.PerspectiveCamera).fov ?? 45
      pixPerM = rect.height / (2 * Math.max(0.2, dist) * Math.tan((fov * Math.PI) / 360))
    }
    dragRef.current = {
      ...target,
      cabinetId: cabinet.id,
      axis,
      sign,
      startClientX: e.clientX,
      startClientY: e.clientY,
      ux,
      uy,
      pixPerM,
      original: [...target.center] as Vec3,
      moved: false,
    }
  }

  if (!cabinet.visible || tool !== 'move') return null
  let target: MoveTarget | null = null
  if (selectScope === 'whole') {
    if (selectedCabinetId === cabinet.id && !cabinet.freeform && !cabinet.locked) {
      target = {
        kind: 'cabinet', id: cabinet.id,
        center: [cabinet.width / 2, cabinet.height / 2, cabinet.depth / 2],
        size: [cabinet.width, cabinet.height, cabinet.depth],
      }
    }
  } else if (selection && selection.kind !== 'annotation') {
    if (selection.kind === 'panel') {
      const p = cabinet.panels.find((x) => x.id === selection.id)
      if (p && !p.locked && p.visible) target = { kind: 'panel', id: p.id, center: p.position, size: p.size }
    } else if (selection.kind === 'door') {
      const d = cabinet.doors.find((x) => x.id === selection.id)
      if (d && d.visible) target = { kind: 'door', id: d.id, center: d.position, size: d.size }
    } else if (selection.kind === 'drawer') {
      const d = cabinet.drawers.find((x) => x.id === selection.id)
      if (d && d.visible) target = { kind: 'drawer', id: d.id, center: d.position, size: d.size }
    } else if (selection.kind === 'hardware') {
      const h = cabinet.hardware.find((x) => x.id === selection.id)
      if (h && h.visible) target = { kind: 'hardware', id: h.id, center: h.position, size: h.size }
    }
  }
  if (!target) return null
  const offset = Math.max(target.size[0], target.size[1], target.size[2]) / 2 + 150
  const radius = target.kind === 'cabinet' ? 0.085 : 0.07
  const handles: Array<{ key: string; pos: Vec3; axis: 0 | 1 | 2; sign: 1 | -1 }> = []
  for (const axis of [0, 1, 2] as const) {
    for (const sign of [-1, 1] as const) {
      const pos = [...target.center] as Vec3
      pos[axis] += sign * offset
      handles.push({ key: `${axis}${sign > 0 ? '+' : '-'}`, pos, axis, sign })
    }
  }
  return (
    <group>
      {handles.map((h) => (
        <mesh key={h.key} position={v3(h.pos)} renderOrder={31} frustumCulled={false}
          onPointerDown={(e) => onStart(e, target!, h.axis, h.sign)}>
          <sphereGeometry args={[radius, 14, 10]} />
          <meshBasicMaterial color={AXIS_COLORS[h.axis]} depthTest={false} transparent opacity={0.92} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}

function CabinetMesh({ cabinet, materials, showDoors, wireframe, selection, startDrag }: {
  cabinet: Cabinet
  materials: Material[]
  showDoors: boolean
  wireframe: boolean
  selection: { kind: string; id: string } | null
  startDrag: ReturnType<typeof useDragHandlers>
}) {
  const selectScope = useStore((s) => s.selectScope)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const tool = useStore((s) => s.tool)
  const annotationsHidden = useStore((s) => s.annotationsHidden)
  const onSelectPart = (kind: string, id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (clickDelta(e) > 6) return
    const s = useStore.getState()
    if (s.tool === 'add') {
      // 点板件表面：正常柜体内加柜内层板/隔板；自由板件或「背景板」则按落点加自由板
      const local = worldToCabinetLocal(cabinet, e.point)
      if (cabinet.freeform) {
        s.addFreeBoard(s.addKind, local, { keepTool: true })
        return
      }
      if (s.addKind === 'board' || s.addKind === 'wall') {
        s.addFreeBoard('board', [e.point.x * 1000, e.point.y * 1000, e.point.z * 1000], { keepTool: true })
        return
      }
      s.addBoardAt(cabinet.id, s.addKind, { x: local[0], y: local[1] })
      return
    }
    if (s.tool === 'openclose') {
      const detail = ((e.nativeEvent as MouseEvent | undefined)?.detail) ?? 1
      if (detail >= 2) return
      if (kind === 'door') {
        // 关门状态下点在门板表面时，若点击位置背后有抽屉（门板盖在抽屉外面），优先开合该抽屉（与 2D 一致：抽屉总能在开合工具下打开）
        const door = cabinet.doors.find((d) => d.id === id)
        if (door && !door.isOpen) {
          const lp = worldToCabinetLocal(cabinet, e.point)
          const under = [...cabinet.drawers].reverse().find((dr) => dr.visible && Math.abs(lp[0] - dr.position[0]) <= dr.size[0] / 2 + 4 && Math.abs(lp[1] - dr.position[1]) <= dr.size[1] / 2 + 4)
          if (under) { s.toggleDrawer(cabinet.id, under.id); return }
        }
        s.toggleDoor(cabinet.id, id)
      }
      else if (kind === 'drawer') s.toggleDrawer(cabinet.id, id)
      return
    }
    s.selectCabinet(cabinet.id)
    if (s.selectScope === 'whole') {
      s.selectPart(null)
      return
    }
    s.selectPart({ kind: kind as 'panel', id })
  }
  const drawerPanelIds = new Set(cabinet.drawers.flatMap((d) => cabinet.panels.filter((p) => p.groupId === d.id).map((p) => p.id)))
  if (!cabinet.visible) return null
  const wholeSelected = selectScope === 'whole' && selectedCabinetId === cabinet.id
  return (
    <group position={v3(cabinet.position)} rotation={[0, cabinet.rotationY, 0]}
      onClick={(e) => {
        if (clickDelta(e) > 6) return
        e.stopPropagation()
        const s = useStore.getState()
        if (s.tool === 'add' || s.tool === 'cut') return
        s.selectCabinet(cabinet.id)
        s.selectPart(null)
      }}
      onDoubleClick={(e) => {
        if (clickDelta(e) > 6) return
        e.stopPropagation()
        const s = useStore.getState()
        if (s.tool === 'select') s.openCabinetEditor(cabinet.id)
      }}>
      {cabinet.panels.filter((p) => !drawerPanelIds.has(p.id)).map((p) => (
        <PanelMesh key={p.id} cabinet={cabinet} panel={p} materials={materials} wireframe={wireframe}
          selected={selection?.id === p.id} onSelect={onSelectPart('panel', p.id)} startDrag={startDrag} />
      ))}
      {tool !== 'cut' && cabinet.drawers.map((d) => (
        <DrawerMesh key={d.id} cabinet={cabinet} drawer={d}
          panels={cabinet.panels.filter((p) => p.groupId === d.id)} materials={materials} wireframe={wireframe}
          selected={selection?.id === d.id} onSelect={onSelectPart('drawer', d.id)} startDrag={startDrag} />
      ))}
      {showDoors && cabinet.doors.map((d) => (
        <DoorMesh key={d.id} cabinet={cabinet} door={d} materials={materials} wireframe={wireframe}
          selected={selection?.id === d.id} onSelect={onSelectPart('door', d.id)} startDrag={startDrag} />
      ))}
      {tool !== 'cut' && cabinet.hardware.map((h) => (
        <HardwareMesh key={h.id} cabinet={cabinet} hardware={h} materials={materials} wireframe={wireframe}
          selected={selection?.id === h.id} onSelect={onSelectPart('hardware', h.id)} startDrag={startDrag} />
      ))}
      {!annotationsHidden && (cabinet.annotations ?? []).map((a) => (
        <AnnotationLabel key={a.id} cabinet={cabinet} annotation={a}
          selected={selection?.kind === 'annotation' && selection.id === a.id}
          onSelect={(e) => {
            e.stopPropagation()
            if (clickDelta(e) > 6) return
            const s = useStore.getState()
            if (s.tool === 'openclose') return
            s.selectCabinet(cabinet.id)
            if (s.selectScope === 'whole') { s.selectPart(null); return }
            s.selectPart({ kind: 'annotation', id: a.id })
          }}
          startDrag={startDrag} />
      ))}
      {wholeSelected && !cabinet.freeform && tool !== 'cut' && (
        <mesh position={[mmToM(cabinet.width / 2), mmToM(cabinet.height / 2), mmToM(cabinet.depth / 2)]} raycast={() => null}>
          <boxGeometry args={[mmToM(cabinet.width + 24), mmToM(cabinet.height + 24), mmToM(cabinet.depth + 24)]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          <Edges color="#4da3ff" threshold={1} />
        </mesh>
      )}
      <ResizeGizmo cabinet={cabinet} />
      <MoveGizmo cabinet={cabinet} />
    </group>
  )
}

type CameraRef = { current: THREE.Camera | null }

function CameraBridge({ cameraRef }: { cameraRef: CameraRef }) {
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    cameraRef.current = camera
    return () => { if (cameraRef.current === camera) cameraRef.current = null }
  }, [camera, cameraRef])
  return null
}

/** 生成手绘结构 / 重新保存后把三维相机对准成品柜体，避免新柜在画面外看不到 */
function CameraFocus() {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null
  const focus = useStore((s) => s.cameraFocus)
  useEffect(() => {
    if (!focus || !controls) return
    const cab = useStore.getState().project?.cabinets.find((c) => c.id === focus.id)
    if (!cab) return
    const target = new THREE.Vector3(
      (cab.position[0] + cab.width / 2) / 1000,
      Math.min(1.7, Math.max(0.6, cab.height / 2000)),
      (cab.position[2] + cab.depth / 2) / 1000,
    )
    const span = Math.max(cab.width, cab.height, cab.depth) / 1000
    const dist = Math.max(2.6, span * 1.75 + 0.9)
    const dir = new THREE.Vector3(0.55, 0.36, 0.75).normalize()
    camera.position.copy(target).addScaledVector(dir, dist)
    controls.target.copy(target)
    controls.update()
  }, [focus, camera, controls])
  return null
}

function Scene({ cameraRef }: { cameraRef: CameraRef }) {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const showDoors = useStore((s) => s.showDoors)
  const tool = useStore((s) => s.tool)
  const wireframe = useStore((s) => s.wireframe)
  const startDrag = useDragHandlers()
  if (!project) return null
  return (
    <>
      <CameraBridge cameraRef={cameraRef} />
      <CameraFocus />
      <color attach="background" args={['#1b1f26']} />
      <fog attach="fog" args={['#1b1f26', 12, 32]} />
      <ambientLight intensity={0.85} />
      <hemisphereLight args={['#ffffff', '#445060', 0.6]} />
      <directionalLight position={[4, 8, 6]} intensity={1.6} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-8} shadow-camera-right={8} shadow-camera-top={8} shadow-camera-bottom={-8} />
      <directionalLight position={[-5, 3, -4]} intensity={0.5} />
      <gridHelper args={[24, 48, '#46505f', '#2a303a']} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
        <planeGeometry args={[24, 24]} />
        <meshStandardMaterial color="#20252d" roughness={1} />
      </mesh>
      {project.cabinets.map((c) => (
        <CabinetMesh key={c.id} cabinet={c} materials={project.materials} showDoors={showDoors && tool !== 'cut'}
          wireframe={wireframe} selection={selection} startDrag={startDrag} />
      ))}
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2 - 0.02} minDistance={0.6} maxDistance={25} />
    </>
  )
}

interface CutPreview3D {
  x1: number
  y1: number
  x2: number
  y2: number
  orientation: 'horizontal' | 'vertical'
  count: number
}

interface CutDrag3D {
  start: THREE.Vector3
  plane: THREE.Plane
  planeKind: CutPlane3D
  startClientX: number
  startClientY: number
  moved: boolean
}

export function View3D() {
  const tool = useStore((s) => s.tool)
  const selectScope = useStore((s) => s.selectScope)
  const addKind = useStore((s) => s.addKind)
  const selection = useStore((s) => s.selection)
  const penPlace = useStore((s) => s.penPlace)
  const wrapRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<THREE.Camera | null>(null)
  const cutDragRef = useRef<CutDrag3D | null>(null)
  const [cutPreview, setCutPreview] = useState<CutPreview3D | null>(null)
  /** 3D 加板按笔触拖动：起点、拖动平面与预览 */
  const addDragRef = useRef<{ start: THREE.Vector3; plane: THREE.Plane; sx: number; sy: number; moved: boolean } | null>(null)
  const [addPreview, setAddPreview] = useState<{ x1: number; y1: number; x2: number; y2: number; label: string } | null>(null)

  const getCanvas = () => wrapRef.current?.querySelector('canvas') ?? null
  const rayFromEvent = (clientX: number, clientY: number): THREE.Ray | null => {
    const camera = cameraRef.current
    const canvas = getCanvas()
    return camera && canvas ? rayFromClient(clientX, clientY, camera, canvas) : null
  }

  const worldToOverlay = (p: THREE.Vector3): [number, number] | null => {
    const camera = cameraRef.current
    const canvas = getCanvas()
    const wrap = wrapRef.current
    if (!camera || !canvas || !wrap) return null
    const world = p.clone().project(camera)
    const canvasRect = canvas.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    return [
      (world.x * 0.5 + 0.5) * canvasRect.width + (canvasRect.left - wrapRect.left),
      (-world.y * 0.5 + 0.5) * canvasRect.height + (canvasRect.top - wrapRect.top),
    ]
  }

  // ---- 3D 划线切割（世界坐标：线穿过的板件全部切开，切后各自独立可分别选中） ----
  const onCutDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = useStore.getState()
    const project = s.project
    if (!project || !cameraRef.current) return
    const ray = rayFromEvent(e.clientX, e.clientY)
    if (!ray) return
    e.preventDefault()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    const cam = cameraRef.current
    const planeKind = chooseCutPlane(cam)
    // 拖动平面：始终取与镜头正对的平面（经过起点），屏幕移动 → 平面内移动最自然；
    // 没有点中板件时把平面放在场景焦点深度（柜体包围盒中心），这样从空白处起笔横划也能划过柜体
    const viewDir = new THREE.Vector3()
    cam.getWorldDirection(viewDir)
    const hit = pickPanelAlongRay(project.cabinets, ray)
    let start: THREE.Vector3 | null = hit ? hit.point.clone() : null
    if (!start) {
      const box = new THREE.Box3()
      const tmp = new THREE.Box3()
      for (const c of project.cabinets) {
        if (!c.visible) continue
        const ox = mmToM(c.position[0]), oy = mmToM(c.position[1]), oz = mmToM(c.position[2])
        if (c.freeform) {
          tmp.set(new THREE.Vector3(ox, oy, oz), new THREE.Vector3(ox + mmToM(FREEFORM_SIZE), oy + mmToM(FREEFORM_SIZE), oz + mmToM(FREEFORM_SIZE)))
        } else {
          tmp.set(new THREE.Vector3(ox, oy, oz), new THREE.Vector3(ox + mmToM(c.width), oy + mmToM(c.height), oz + mmToM(c.depth)))
        }
        box.union(tmp)
      }
      const focus = box.isEmpty() ? new THREE.Vector3(0, 1.2, 0) : box.getCenter(new THREE.Vector3())
      const fallback = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, focus)
      const pt = new THREE.Vector3()
      if (ray.intersectPlane(fallback, pt)) start = pt
    }
    if (!start) return
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, start)
    cutDragRef.current = { start, plane, planeKind, startClientX: e.clientX, startClientY: e.clientY, moved: false }
    const p = worldToOverlay(start)
    if (p) setCutPreview({ x1: p[0], y1: p[1], x2: p[0], y2: p[1], orientation: 'horizontal', count: 0 })
  }

  const cutPointFromEvent = (d: CutDrag3D, clientX: number, clientY: number): THREE.Vector3 | null => {
    const ray = rayFromEvent(clientX, clientY)
    if (!ray) return null
    const pt = new THREE.Vector3()
    return ray.intersectPlane(d.plane, pt) ? pt : null
  }

  const onCutMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = cutDragRef.current
    if (!d) return
    if (Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY) > 3) d.moved = true
    const cur = cutPointFromEvent(d, e.clientX, e.clientY)
    if (!cur) return
    const project = useStore.getState().project
    if (!project) return
    const step = project.settings.snap ?? 0
    const cut = buildCut3D(d.start, cur, d.planeKind, step)
    const jobs = buildWorldCutJobs(project.cabinets, cut.spec)
    const count = countCutPieces(project.cabinets, jobs)
    const a = worldToOverlay(cut.p1)
    const b = worldToOverlay(cut.p2)
    if (a && b) setCutPreview({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], orientation: cut.orientation, count })
  }

  const finishCut = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = cutDragRef.current
    cutDragRef.current = null
    setCutPreview(null)
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    if (!d) return
    const s = useStore.getState()
    if (!d.moved) {
      // 轻点：取消选中板件，避免误以为只切选中（划线切割始终作用于线穿过的全部板件）
      if (s.selection) {
        s.selectPart(null)
        s.showToast('划线切割会把线穿过的板件全部切开，切后两块可分别选中')
        setTimeout(() => s.showToast(null), 2400)
      }
      return
    }
    const project = s.project
    const cur = cutPointFromEvent(d, e.clientX, e.clientY)
    if (!project || !cur) return
    const step = project.settings.snap ?? 0
    const cut = buildCut3D(d.start, cur, d.planeKind, step)
    if (cut.spec.span && cut.spec.span[1] - cut.spec.span[0] < 10) return
    s.cutAtWorld(cut.spec)
  }

  // ---- 3D 笔触放置：选中刚添加的门板 / 抽屉 / 洞洞板 / 五金 / 板件后，点柜体表面按落点分块（位置）适配放置 ----
  const onPenDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = useStore.getState()
    const project = s.project
    if (!project || !s.penPlace || !cameraRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const ray = rayFromEvent(e.clientX, e.clientY)
    if (!ray) return
    const pp = s.penPlace
    const hit = pickPanelAlongRay(project.cabinets, ray)
    // 笔触放置：点哪里就按那个格子放哪里（点组件本身也按点击处重新适配，不再取消笔触；Esc / 切工具结束）
    let cab = hit?.cabinet
    let point: THREE.Vector3 | undefined = hit?.point
    const freeKind = pp.kind === 'board' || pp.kind === 'hardware'
    const ppCab = freeKind ? project.cabinets.find((c) => c.id === pp.cabinetId) : undefined
    if (ppCab) {
      // 板件 / 五金笔触属于添加时所在柜体（自由拼装区或普通柜），按该柜体局部坐标放置，避免重叠时判错
      const pt = point ?? rayGround(ray) ?? undefined
      if (!pt) {
        s.showToast('笔触放置：请点击柜体表面上的位置')
        setTimeout(() => s.showToast(null), 2000)
        return
      }
      const loc = worldToCabinetLocal(ppCab, pt)
      s.placePenAt(ppCab.id, loc[0], loc[1])
      return
    }
    if (!cab) {
      const ground = rayGround(ray)
      const c2 = ground ? cabinetAtWorld(project.cabinets, ground) : null
      if (c2 && ground) { cab = c2; point = ground }
    }
    if (!cab || !point) {
      s.showToast('笔触放置：请点击柜体内部的格子（Esc 结束）')
      setTimeout(() => s.showToast(null), 2200)
      return
    }
    if (pp.kind === 'door' || pp.kind === 'drawer' || pp.kind === 'pegboard') {
      const lc = worldToCabinetLocal(cab, point)
      if (lc[0] < 0 || lc[0] > cab.width || lc[1] < 0 || lc[1] > cab.height) {
        s.showToast('笔触放置：请点击柜体内部的格子（Esc 结束）')
        setTimeout(() => s.showToast(null), 2200)
        return
      }
    }
    const local = worldToCabinetLocal(cab, point)
    s.placePenAt(cab.id, local[0], local[1])
  }

  // ---- 3D 加板：单点任意位置放置（板件表面 / 地面；点普通柜体内部自动加到柜内）；按住拖动按笔触长度生成自由板件 ----
  const addPlaceAt = (clientX: number, clientY: number) => {
    const s = useStore.getState()
    const project = s.project
    if (!project) return
    const ray = rayFromEvent(clientX, clientY)
    if (!ray) return
    const hit = pickPanelAlongRay(project.cabinets, ray)
    const world = hit ? hit.point.clone() : rayGround(ray)
    if (!world) {
      s.showToast('请点在板件或地面上放置板件')
      setTimeout(() => s.showToast(null), 2000)
      return
    }
    if (s.addKind !== 'board' && s.addKind !== 'wall' && hit && !hit.cabinet.freeform) {
      const local = worldToCabinetLocal(hit.cabinet, world)
      if (s.addBoardAt(hit.cabinet.id, s.addKind, { x: local[0], y: local[1] })) return
    }
    if (s.addKind !== 'board' && s.addKind !== 'wall' && !hit) {
      const targetCab = cabinetAtWorld(project.cabinets, world)
      if (targetCab) {
        const local = worldToCabinetLocal(targetCab, world)
        if (s.addBoardAt(targetCab.id, s.addKind, { x: local[0], y: local[1] })) return
      }
    }
    s.addFreeBoard(s.addKind, [world.x * 1000, world.y * 1000, world.z * 1000], { keepTool: true })
  }

  const onAddDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = useStore.getState()
    const project = s.project
    if (!project || s.tool !== 'add' || !cameraRef.current) return
    e.preventDefault()
    e.stopPropagation()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    const ray = rayFromEvent(e.clientX, e.clientY)
    if (!ray) return
    const hit = pickPanelAlongRay(project.cabinets, ray)
    const start = hit ? hit.point.clone() : rayGround(ray)
    if (!start) return
    const kind = s.addKind
    const viewDir = new THREE.Vector3()
    cameraRef.current.getWorldDirection(viewDir)
    // 拖动平面与要生成的板件同面：层板用水平面（经过起点的 y），竖板 / 背景板 / 模拟墙用竖直面（经过起点的 z），
    // 这样鼠标拖动笔触的起止屏幕上和生成的板件边缘重合，画多长就显示多长；视角太贴近该平面时回退为朝向相机的平面
    let plane: THREE.Plane
    if (kind === 'shelf' && Math.abs(ray.direction.y) > 0.06) {
      plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -start.y)
    } else if ((kind === 'divider' || kind === 'board' || kind === 'wall') && Math.abs(ray.direction.z) > 0.1) {
      plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -start.z)
    } else {
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, start)
    }
    addDragRef.current = { start, plane, sx: e.clientX, sy: e.clientY, moved: false }
  }

  const onAddMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = addDragRef.current
    if (!d) return
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true
    if (!d.moved) return
    const ray = rayFromEvent(e.clientX, e.clientY)
    if (!ray) return
    const pt = new THREE.Vector3()
    if (!ray.intersectPlane(d.plane, pt)) return
    const project = useStore.getState().project
    if (!project) return
    const step = project.settings.snap ?? 0
    const res = strokeBoard3D(useStore.getState().addKind, d.start, pt, step, project.cabinets.find((c) => c.freeform)?.boardThickness ?? 18)
    const p1 = worldToOverlay(d.start)
    const p2 = worldToOverlay(pt)
    if (!p1 || !p2) return
    setAddPreview({ x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], label: `${Math.round(res.size[0])}×${Math.round(res.size[1])}×${Math.round(res.size[2])} mm` })
  }

  const onAddUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = addDragRef.current
    addDragRef.current = null
    setAddPreview(null)
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    if (!d) return
    const s = useStore.getState()
    const project = s.project
    if (!project) return
    if (!d.moved) { addPlaceAt(e.clientX, e.clientY); return }
    const ray = rayFromEvent(e.clientX, e.clientY)
    if (!ray) return
    const pt = new THREE.Vector3()
    if (!ray.intersectPlane(d.plane, pt)) return
    const step = project.settings.snap ?? 0
    const res = strokeBoard3D(s.addKind, d.start, pt, step, project.cabinets.find((c) => c.freeform)?.boardThickness ?? 18)
    s.addFreeBoard(s.addKind, res.center, { size: res.size, center: res.center, keepTool: true })
  }

  const kindLabel = addKind === 'board' ? '背景板（大立板）' : addKind === 'wall' ? '模拟墙（大墙面）' : addKind === 'divider' ? '自由竖板' : '自由层板'
  const selPanel = selectScope === 'part' && selection?.kind === 'panel'
    ? useStore.getState().project?.cabinets.flatMap((c) => c.panels).find((p) => p.id === selection.id)?.name
    : undefined

  const helpText = penPlace
    ? (penPlace.pending
      ? `待放置：${penKindLabel(penPlace.kind)}（尚未加入柜体）——点击柜内的空格/格子才按格子大小自动适配放置；Esc 取消`
      : `笔触放置：点哪个格子就按那个格子放置（${penKindLabel(penPlace.kind)}${penPlace.kind === 'board' || penPlace.kind === 'hardware' ? '按格子适配大小与位置' : '按落点格子自动适配'}）；可连续点按换格子，Esc 结束`)
    : tool === 'cut'
    ? '切割：按住划直线（自动吸附水平 / 竖直，按当前视角选择切面），松开把该位置的板件整块一分为二、切后两块可分别选中（门板/抽屉临时隐藏，方便切内部板件）'
    : tool === 'add'
      ? `加板：点任意位置放${kindLabel}；点柜体内部自动加到柜内；按住拖动按笔触长度生成，画多长就多长`
      : tool === 'openclose'
        ? '开合：点门板 / 抽屉切换打开与关闭（双击也只切换一次）'
        : tool === 'move'
          ? '移动：拖板件本体水平移动；拖红(X)/绿(Y 上下)/蓝(Z)圆点沿轴移动（5mm 吸附）'
          : tool === 'rotate'
            ? '旋转：按住板件 / 柜体左右拖动绕竖轴旋转；空白处滑动转视角'
            : selectScope === 'whole'
              ? '选择整体：点柜体选中整柜，拖蓝色手柄调尺寸；在空白 / 边缘滑动旋转视角'
              : '选择组件：点板件选中，拖蓝色手柄调尺寸；在空白 / 边缘滑动旋转视角'

  return (
    <div className="viewport-inner" ref={wrapRef}>
      <Canvas shadows dpr={[1, 2]} camera={{ position: [4.4, 3.1, 5.8], fov: 45, near: 0.01, far: 200 }}
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onPointerMissed={() => { const s = useStore.getState(); if (s.tool === 'select') s.selectPart(null) }}>
        <Scene cameraRef={cameraRef} />
      </Canvas>
      <div className="viewport-badge">3D 实时视图</div>
      <div className="viewport-help">{helpText}</div>
      {tool === 'cut' && (
        <div className="cut-overlay" data-cut-overlay
          onPointerDown={onCutDown} onPointerMove={onCutMove} onPointerUp={finishCut}
          onPointerCancel={() => { cutDragRef.current = null; setCutPreview(null) }}>
          {cutPreview && (
            <svg className="cut-overlay-svg">
              <line x1={cutPreview.x1} y1={cutPreview.y1} x2={cutPreview.x2} y2={cutPreview.y2} />
              <circle cx={cutPreview.x1} cy={cutPreview.y1} r={6} />
              <circle cx={cutPreview.x2} cy={cutPreview.y2} r={6} />
              <text x={(cutPreview.x1 + cutPreview.x2) / 2 + 10} y={(cutPreview.y1 + cutPreview.y2) / 2 - 10}>
                {cutPreview.orientation === 'horizontal' ? '自动水平直线切割' : '自动竖直直线切割'}
                {cutPreview.count > 0 ? ` · 将切 ${cutPreview.count} 块` : ' · 未穿过可切板件'}
              </text>
            </svg>
          )}
          {!cutPreview && (
            <div className="cut-overlay-hint">
              {selPanel
                ? `划线切割会把线穿过的板件全部切开（包括「${selPanel}」），切后两块各自独立可分别选中`
                : '在柜体或板件上按住划一条直线：自动吸附水平 / 竖直，松开即一分为二'}
            </div>
          )}
        </div>
      )}
      {tool === 'add' && (
        <div className="add-overlay" data-add-overlay onPointerDown={onAddDown} onPointerMove={onAddMove} onPointerUp={onAddUp}
          onPointerCancel={() => { addDragRef.current = null; setAddPreview(null) }} role="presentation">
          <div className="add-overlay-hint">
            点任意位置放置{kindLabel} · 点柜体内部自动嵌入柜内{addKind === 'board' || addKind === 'wall' ? '' : '（层板 / 竖隔板）'} · 按住拖动按笔触长度生成，画多长就显示多长
          </div>
          {addPreview && (
            <svg className="cut-overlay-svg">
              <line x1={addPreview.x1} y1={addPreview.y1} x2={addPreview.x2} y2={addPreview.y2} />
              <circle cx={addPreview.x1} cy={addPreview.y1} r={6} />
              <circle cx={addPreview.x2} cy={addPreview.y2} r={6} />
              <text x={(addPreview.x1 + addPreview.x2) / 2 + 10} y={(addPreview.y1 + addPreview.y2) / 2 - 10}>{addPreview.label ? `按笔触生成 ${addPreview.label}` : ''}</text>
            </svg>
          )}
        </div>
      )}
      {penPlace && tool !== 'cut' && (
        <div className="pen-overlay" data-pen-overlay onPointerDown={onPenDown} role="presentation">
          <div className="pen-overlay-hint">
            {penPlace.pending
              ? `待放置：${penKindLabel(penPlace.kind)}（尚未加入柜体）——点击柜内的空格/格子才按格子大小自动适配放置 · Esc 取消`
              : `笔触放置：点哪个格子就按那个格子放置（${penKindLabel(penPlace.kind)}${penPlace.kind === 'board' || penPlace.kind === 'hardware' ? '按格子适配大小与位置' : '按落点格子自动适配'}）· 可连续点按换格子 · Esc 结束`}
          </div>
        </div>
      )}
    </div>
  )
}
