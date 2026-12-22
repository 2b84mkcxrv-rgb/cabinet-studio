import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Edges, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { Annotation, Cabinet, Door, Drawer, Hardware, Material, Panel } from '../types'
import { mmToM } from '../engine/geometry'
import { resolveAnnotation } from '../engine/annotations'
import { findMaterial } from '../data/materials'
import { makeExtrudeGeometry, materialProps } from '../utils/threeMaterials'
import type { ThreeMaterialProps } from '../utils/threeMaterials'
import { createLabelTexture } from '../utils/labelTexture'
import { useStore } from '../store/useStore'

const v3 = (p: [number, number, number]): [number, number, number] => [mmToM(p[0]), mmToM(p[1]), mmToM(p[2])]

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
      if (!d || tool === 'select') return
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
    if (tool === 'select') return
    drag.current = { ...state, startX: e.clientX, startY: e.clientY, moved: false }
  }
}

interface PartProps {
  cabinet: Cabinet
  wireframe: boolean
  selected: boolean
  onSelect: (e: { stopPropagation: () => void }) => void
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
      onClick={(e) => { e.stopPropagation(); onSelect(e) }}
      onPointerDown={(e) => {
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
          onClick={(e) => { e.stopPropagation(); onSelect(e) }}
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
              onClick={(e) => { e.stopPropagation(); onSelect(e) }}
              castShadow
            >
              <boxGeometry args={v3(p.size)} />
              <meshStandardMaterial {...mat} />
              {selected && <Edges color="#4da3ff" threshold={15} />}
            </mesh>
          )
        })}
        <mesh position={[0, 0, mmToM(drawer.size[2] / 2 + 60)]} onClick={(e) => { e.stopPropagation(); onSelect(e) }}>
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
            <meshStandardMaterial color="#d9c08a" roughness={1} />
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
          <meshStandardMaterial color="#8c8375" roughness={1} side={THREE.DoubleSide} />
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
            <meshStandardMaterial color="#d9c08a" roughness={1} />
            {sel()}
          </mesh>
          {Array.from({ length: 6 }, (_, i) => (
            <mesh key={i} position={[0, mmToM(-h / 2 + (h * (i + 1)) / 7), mmToM(d / 2 + 1)]}>
              <boxGeometry args={v3([w - 12, 5, 3])} />
              <meshStandardMaterial color="#ad8d5e" roughness={1} />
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
            <meshStandardMaterial color="#d9684f" roughness={0.7} />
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
              <meshStandardMaterial color="#c9a878" roughness={0.85} />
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
      onClick={(e) => { e.stopPropagation(); onSelect(e) }}
      onPointerDown={(e) => {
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
  onSelect: (e: { stopPropagation: () => void }) => void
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
        onClick={(e) => { e.stopPropagation(); onSelect(e) }}
        onPointerDown={(e) => {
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

function CabinetMesh({ cabinet, materials, showDoors, wireframe, selection, startDrag }: {
  cabinet: Cabinet
  materials: Material[]
  showDoors: boolean
  wireframe: boolean
  selection: { kind: string; id: string } | null
  startDrag: ReturnType<typeof useDragHandlers>
}) {
  const selectCabinet = useStore((s) => s.selectCabinet)
  const selectPart = useStore((s) => s.selectPart)
  const onSelectPart = (kind: string, id: string) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation()
    selectCabinet(cabinet.id)
    selectPart({ kind: kind as 'panel', id })
  }
  const drawerPanelIds = new Set(cabinet.drawers.flatMap((d) => cabinet.panels.filter((p) => p.groupId === d.id).map((p) => p.id)))
  if (!cabinet.visible) return null
  return (
    <group position={v3(cabinet.position)} rotation={[0, cabinet.rotationY, 0]} onClick={(e) => { e.stopPropagation(); selectCabinet(cabinet.id); selectPart(null) }}>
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
          onSelect={(e) => { e.stopPropagation(); selectCabinet(cabinet.id); selectPart({ kind: 'annotation', id: a.id }) }}
          startDrag={startDrag} />
      ))}
    </group>
  )
}

function Scene() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const showDoors = useStore((s) => s.showDoors)
  const wireframe = useStore((s) => s.wireframe)
  const startDrag = useDragHandlers()
  if (!project) return null
  return (
    <>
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

export function View3D() {
  return (
    <div className="viewport-inner">
      <Canvas shadows dpr={[1, 2]} camera={{ position: [4.4, 3.1, 5.8], fov: 45, near: 0.01, far: 200 }}
        gl={{ antialias: true, preserveDrawingBuffer: true }}>
        <Scene />
      </Canvas>
      <div className="viewport-badge">3D 实时视图</div>
      <div className="viewport-help">左键旋转 · 滚轮缩放 · 右键平移 · 点击选择零件 / 文字说明</div>
    </div>
  )
}
