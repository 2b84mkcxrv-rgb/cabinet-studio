import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import { Edges, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { AddBoardKind, Annotation, Cabinet, Door, Drawer, Hardware, Material, Panel, Vec3 } from '../types'
import { mmToM } from '../engine/geometry'
import { resolveAnnotation } from '../engine/annotations'
import { resizeBox, resizeCabinetBox } from '../engine/edit'
import { findMaterial } from '../data/materials'
import { makeExtrudeGeometry, materialProps } from '../utils/threeMaterials'
import type { ThreeMaterialProps } from '../utils/threeMaterials'
import { createLabelTexture } from '../utils/labelTexture'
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
    const onMove = (e: PointerEvent) => {
      const d = drag.current
      if (!d || (tool !== 'move' && tool !== 'rotate')) return
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (!d.moved) {
        if (Math.abs(dx) + Math.abs(dy) < 2) return
        d.moved = true
        beginDrag()
      }
      const scale = camera.position.length() * 0.0012
      if (tool === 'move') {
        const next: [number, number, number] = [d.original[0] + dx * scale, d.original[1], d.original[2] - dy * scale]
        if (d.target === 'cabinet') liveUpdateCabinet(d.cabinetId, { position: next })
        else if (d.target === 'panel') liveUpdatePart(d.cabinetId, 'panel', d.partId, { position: next })
        else if (d.target === 'hardware') liveUpdatePart(d.cabinetId, 'hardware', d.partId, { position: next })
        else liveUpdateAnnotation(d.cabinetId, d.partId, next)
      } else if (tool === 'rotate') {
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

function PanelMesh({ panel, materials, wireframe, selected, onSelect, startDrag, cabinet }: PartProps & { panel: Panel; materials: Material[] }) {
  const geometry = useMemo(() => {
    if (!panel.shapePoints?.length) return null
    return makeExtrudeGeometry(panel.shapePoints, panel.thickness, panel.extrudeAxis ?? 'z')
  }, [panel.shapePoints, panel.thickness, panel.extrudeAxis])
  useEffect(() => () => geometry?.dispose(), [geometry])
  const mat = materialProps(findMaterial(materials, panel.materialId), wireframe)
  return (
    <mesh
      position={v3(panel.position)}
      rotation={panel.rotation}
      visible={panel.visible}
      onClick={(e) => { e.stopPropagation(); if (clickDelta(e) > 6) return; onSelect(e) }}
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
          onDoubleClick={(e) => { e.stopPropagation(); useStore.getState().toggleDoor(cabinet.id, door.id) }}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[w, h, t]} />
          <meshStandardMaterial {...mat} />
          {selected && <Edges color="#4da3ff" threshold={15} />}
        </mesh>
      </group>
    </group>
  )
}

function DrawerMesh({ drawer, panels, materials, wireframe, selected, onSelect, cabinet }: PartProps & { drawer: Drawer; panels: Panel[]; materials: Material[] }) {
  const group = useRef<THREE.Group>(null)
  const current = useRef(0)
  useFrame((_, delta) => {
    if (!group.current) return
    current.current = THREE.MathUtils.damp(current.current, mmToM(drawer.extension), 6, delta)
    group.current.position.z = current.current
  })
  if (!drawer.visible) return null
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
              onDoubleClick={(e) => { e.stopPropagation(); useStore.getState().toggleDrawer(cabinet.id, drawer.id) }}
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
          onDoubleClick={(e) => { e.stopPropagation(); useStore.getState().toggleDrawer(cabinet.id, drawer.id) }}>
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
  const isRotating = ['carousel', 'flyfish', 'rotatingShoe', 'rotatingHanger'].includes(hardware.type)
  const isRod = ['hangerRod', 'faucet'].includes(hardware.type)
  const rodAlongX = hardware.type === 'hangerRod' && hardware.size[0] > hardware.size[2]
  useFrame((_, delta) => {
    if (!ref.current) return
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
      onPointerDown={(e) => {
        const tool = useStore.getState().tool
        if (tool !== 'move' && tool !== 'rotate') return
        e.stopPropagation()
        startDrag({ target: 'hardware', cabinetId: cabinet.id, partId: hardware.id, original: hardware.position, originalRotation: hardware.rotation[1] }, e as unknown as { clientX: number; clientY: number })
      }}
    >
      {SPECIAL_HARDWARE.has(hardware.type) ? (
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
  partKind?: 'panel' | 'door' | 'drawer'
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
    const localHandle = new THREE.Vector3(
      mmToM(target.center[0] + (axis === 0 ? (target.size[0] / 2) * sign : 0)),
      mmToM(target.center[1] + (axis === 1 ? (target.size[1] / 2) * sign : 0)),
      mmToM(target.center[2] + (axis === 2 ? (target.size[2] / 2) * sign : 0)),
    )
    const world = localHandle.applyAxisAngle(Y_AXIS, cabinet.rotationY).add(new THREE.Vector3(
      mmToM(cabinet.position[0]), mmToM(cabinet.position[1]), mmToM(cabinet.position[2]),
    ))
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
  if (selectScope === 'whole' && selectedCabinetId === cabinet.id && !cabinet.locked) {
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
    }
  }
  if (!target) return null

  const handles: Array<{ key: string; pos: Vec3; axis: 0 | 1 | 2; sign: 1 | -1 }> = []
  for (const axis of [0, 1, 2] as const) {
    for (const sign of [-1, 1] as const) {
      const pos: Vec3 = [
        target.center[0] + (axis === 0 ? (target.size[0] / 2) * sign : 0),
        target.center[1] + (axis === 1 ? (target.size[1] / 2) * sign : 0),
        target.center[2] + (axis === 2 ? (target.size[2] / 2) * sign : 0),
      ]
      handles.push({ key: `${axis}${sign > 0 ? '+' : '-'}`, pos, axis, sign })
    }
  }
  return (
    <group>
      {handles.map((h) => (
        <mesh key={h.key} position={v3(h.pos)} renderOrder={30} frustumCulled={false}
          onPointerDown={(e) => onStart(e, target!, h.axis, h.sign)}>
          <sphereGeometry args={[target.type === 'cabinet' ? 0.075 : 0.055, 14, 10]} />
          <meshBasicMaterial color={AXIS_COLORS[h.axis]} depthTest={false} transparent opacity={0.95} toneMapped={false} />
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
  const onSelectPart = (kind: string, id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (clickDelta(e) > 6) return
    const s = useStore.getState()
    if (s.tool === 'add') {
      // 点柜体内部任意位置：按落点加层板或竖隔板
      const local = worldToCabinetLocal(cabinet, e.point)
      s.addBoardAt(cabinet.id, s.addKind, { x: local[0], y: local[1] })
      return
    }
    if (s.tool === 'openclose') {
      if (kind === 'door') s.toggleDoor(cabinet.id, id)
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
      }}>
      {cabinet.panels.filter((p) => !drawerPanelIds.has(p.id)).map((p) => (
        <PanelMesh key={p.id} cabinet={cabinet} panel={p} materials={materials} wireframe={wireframe}
          selected={selection?.id === p.id} onSelect={onSelectPart('panel', p.id)} startDrag={startDrag} />
      ))}
      {cabinet.drawers.map((d) => (
        <DrawerMesh key={d.id} cabinet={cabinet} drawer={d}
          panels={cabinet.panels.filter((p) => p.groupId === d.id)} materials={materials} wireframe={wireframe}
          selected={selection?.id === d.id} onSelect={onSelectPart('drawer', d.id)} startDrag={startDrag} />
      ))}
      {showDoors && cabinet.doors.map((d) => (
        <DoorMesh key={d.id} cabinet={cabinet} door={d} materials={materials} wireframe={wireframe}
          selected={selection?.id === d.id} onSelect={onSelectPart('door', d.id)} startDrag={startDrag} />
      ))}
      {cabinet.hardware.map((h) => (
        <HardwareMesh key={h.id} cabinet={cabinet} hardware={h} materials={materials} wireframe={wireframe}
          selected={selection?.id === h.id} onSelect={onSelectPart('hardware', h.id)} startDrag={startDrag} />
      ))}
      {(cabinet.annotations ?? []).map((a) => (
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
      {wholeSelected && tool !== 'cut' && (
        <mesh position={[mmToM(cabinet.width / 2), mmToM(cabinet.height / 2), mmToM(cabinet.depth / 2)]} raycast={() => null}>
          <boxGeometry args={[mmToM(cabinet.width + 24), mmToM(cabinet.height + 24), mmToM(cabinet.depth + 24)]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          <Edges color="#4da3ff" threshold={1} />
        </mesh>
      )}
      <ResizeGizmo cabinet={cabinet} />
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

function Scene({ cameraRef }: { cameraRef: CameraRef }) {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const showDoors = useStore((s) => s.showDoors)
  const wireframe = useStore((s) => s.wireframe)
  const startDrag = useDragHandlers()
  if (!project) return null
  return (
    <>
      <CameraBridge cameraRef={cameraRef} />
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
        <CabinetMesh key={c.id} cabinet={c} materials={project.materials} showDoors={showDoors}
          wireframe={wireframe} selection={selection} startDrag={startDrag} />
      ))}
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2 - 0.02} minDistance={0.6} maxDistance={25} />
    </>
  )
}

interface CutPreview3D { x1: number; y1: number; x2: number; y2: number; orientation: 'horizontal' | 'vertical' }
interface CutDrag3D {
  cabinetId: string
  startLocal: [number, number]
  startClientX: number
  startClientY: number
  moved: boolean
}

function snapVal(value: number, step: number): number {
  if (!step || step <= 0) return value
  return Math.round(value / step) * step
}

export function View3D() {
  const tool = useStore((s) => s.tool)
  const selectScope = useStore((s) => s.selectScope)
  const addKind = useStore((s) => s.addKind)
  const selectedCabinetId = useStore((s) => s.selectedCabinetId)
  const wrapRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<THREE.Camera | null>(null)
  const cutDragRef = useRef<CutDrag3D | null>(null)
  const [cutPreview, setCutPreview] = useState<CutPreview3D | null>(null)

  const getCanvas = () => wrapRef.current?.querySelector('canvas') ?? null

  const pointerToLocal = (clientX: number, clientY: number, cab: Cabinet): [number, number] | null => {
    const camera = cameraRef.current
    const canvas = getCanvas()
    if (!camera || !canvas) return null
    const rect = canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, camera)
    const rot = new THREE.Matrix4().makeRotationY(cab.rotationY)
    const normal = new THREE.Vector3(0, 0, 1).applyMatrix4(rot)
    const posM = new THREE.Vector3(mmToM(cab.position[0]), mmToM(cab.position[1]), mmToM(cab.position[2]))
    const center = posM.clone().add(new THREE.Vector3(mmToM(cab.width / 2), mmToM(cab.height / 2), mmToM(cab.depth / 2)).applyMatrix4(rot))
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center)
    const hit = new THREE.Vector3()
    if (!ray.ray.intersectPlane(plane, hit)) return null
    const local = hit.sub(posM).applyAxisAngle(Y_AXIS, -cab.rotationY)
    return [local.x * 1000, local.y * 1000]
  }

  const localToOverlay = (xMm: number, yMm: number, cab: Cabinet): [number, number] | null => {
    const camera = cameraRef.current
    const canvas = getCanvas()
    const wrap = wrapRef.current
    if (!camera || !canvas || !wrap) return null
    const rot = new THREE.Matrix4().makeRotationY(cab.rotationY)
    const posM = new THREE.Vector3(mmToM(cab.position[0]), mmToM(cab.position[1]), mmToM(cab.position[2]))
    const world = new THREE.Vector3(mmToM(xMm), mmToM(yMm), mmToM(cab.depth)).applyMatrix4(rot).add(posM)
    world.project(camera)
    const canvasRect = canvas.getBoundingClientRect()
    const wrapRect = wrap.getBoundingClientRect()
    return [
      (world.x * 0.5 + 0.5) * canvasRect.width + (canvasRect.left - wrapRect.left),
      (-world.y * 0.5 + 0.5) * canvasRect.height + (canvasRect.top - wrapRect.top),
    ]
  }

  const buildSnappedCut = (cab: Cabinet, startLocal: [number, number], curLocal: [number, number], step: number) => {
    const [sx, sy] = startLocal
    const [ex, ey] = curLocal
    const dx = ex - sx
    const dy = ey - sy
    if (Math.abs(dx) >= Math.abs(dy)) {
      const y = snapVal((sy + ey) / 2, step)
      return {
        orientation: 'horizontal' as const,
        coord: y,
        span: [Math.min(sx, ex), Math.max(sx, ex)] as [number, number],
        endpoints: [[sx, y], [ex, y]] as [[number, number], [number, number]],
      }
    }
    const x = snapVal((sx + ex) / 2, step)
    return {
      orientation: 'vertical' as const,
      coord: x,
      span: [Math.min(sy, ey), Math.max(sy, ey)] as [number, number],
      endpoints: [[x, sy], [x, ey]] as [[number, number], [number, number]],
    }
  }

  const onCutDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = useStore.getState()
    const cab = s.project?.cabinets.find((c) => c.id === selectedCabinetId) ?? s.project?.cabinets[0]
    if (!cab) return
    const local = pointerToLocal(e.clientX, e.clientY, cab)
    if (!local) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    cutDragRef.current = { cabinetId: cab.id, startLocal: local, startClientX: e.clientX, startClientY: e.clientY, moved: false }
    const p = localToOverlay(local[0], local[1], cab)
    if (p) setCutPreview({ x1: p[0], y1: p[1], x2: p[0], y2: p[1], orientation: 'horizontal' })
  }

  const onCutMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = cutDragRef.current
    if (!d) return
    const s = useStore.getState()
    const cab = s.project?.cabinets.find((c) => c.id === d.cabinetId)
    if (!cab) return
    if (Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY) > 3) d.moved = true
    const cur = pointerToLocal(e.clientX, e.clientY, cab)
    if (!cur) return
    const step = s.project?.settings.snap ?? 0
    const snapped = buildSnappedCut(cab, d.startLocal, cur, step)
    const a = localToOverlay(snapped.endpoints[0][0], snapped.endpoints[0][1], cab)
    const b = localToOverlay(snapped.endpoints[1][0], snapped.endpoints[1][1], cab)
    if (a && b) setCutPreview({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], orientation: snapped.orientation })
  }

  const finishCut = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = cutDragRef.current
    cutDragRef.current = null
    setCutPreview(null)
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    if (!d || !d.moved) return
    const s = useStore.getState()
    const cab = s.project?.cabinets.find((c) => c.id === d.cabinetId)
    if (!cab) return
    const cur = pointerToLocal(e.clientX, e.clientY, cab)
    if (!cur) return
    const step = s.project?.settings.snap ?? 0
    const snapped = buildSnappedCut(cab, d.startLocal, cur, step)
    if (Math.abs(snapped.span[1] - snapped.span[0]) < 10) return
    const onlyPanelId = s.selectScope === 'part' && s.selection?.kind === 'panel' ? s.selection.id : undefined
    s.cutAt(cab.id, {
      plane: 'front', orientation: snapped.orientation, coord: snapped.coord, span: snapped.span, snap: step,
    }, onlyPanelId)
  }

  const helpText = tool === 'cut'
    ? '切割：按住划直线（自动吸附水平 / 竖直），松开把板件一分为二'
    : tool === 'add'
      ? `加板：点柜体内部加${addKind === 'shelf' ? '层板' : '竖隔板'}（顶部可切换）`
      : tool === 'openclose'
        ? '开合：点门板 / 抽屉切换打开与关闭（双击也可切换）'
        : tool === 'move' || tool === 'rotate'
          ? `左键旋转 · 滚轮缩放 · 右键平移 · 当前：${tool === 'move' ? '拖动移动部件/柜体' : '拖动旋转'}`
          : selectScope === 'whole'
            ? '选择整体：点柜体选中整柜，拖蓝色手柄调尺寸；在空白 / 边缘滑动旋转视角'
            : '选择组件：点板件选中，拖蓝色手柄调尺寸；在空白 / 边缘滑动旋转视角'

  return (
    <div className="viewport-inner" ref={wrapRef}>
      <Canvas shadows dpr={[1, 2]} camera={{ position: [4.4, 3.1, 5.8], fov: 45, near: 0.01, far: 200 }}
        gl={{ antialias: true, preserveDrawingBuffer: true }}>
        <Scene cameraRef={cameraRef} />
      </Canvas>
      <div className="viewport-badge">3D 实时视图</div>
      <div className="viewport-help">{helpText}</div>
      {tool === 'cut' && (
        <div className="cut-overlay"
          onPointerDown={onCutDown} onPointerMove={onCutMove} onPointerUp={finishCut} onPointerCancel={finishCut}>
          {cutPreview && (
            <svg className="cut-overlay-svg">
              <line x1={cutPreview.x1} y1={cutPreview.y1} x2={cutPreview.x2} y2={cutPreview.y2} />
              <circle cx={cutPreview.x1} cy={cutPreview.y1} r={6} />
              <circle cx={cutPreview.x2} cy={cutPreview.y2} r={6} />
              <text x={(cutPreview.x1 + cutPreview.x2) / 2 + 10} y={(cutPreview.y1 + cutPreview.y2) / 2 - 10}>
                {cutPreview.orientation === 'horizontal' ? '自动水平直线切割' : '自动竖直直线切割'}
              </text>
            </svg>
          )}
          {!cutPreview && <div className="cut-overlay-hint">在柜体上按住划一条直线：自动吸附水平 / 竖直，松开即切割板件</div>}
        </div>
      )}
    </div>
  )
}
