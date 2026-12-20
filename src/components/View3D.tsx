import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Edges, OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import type { Cabinet, Door, Drawer, Hardware, Material, Panel } from '../types'
import { mmToM } from '../engine/geometry'
import { findMaterial } from '../data/materials'
import { makeExtrudeGeometry, materialProps } from '../utils/threeMaterials'
import { useStore } from '../store/useStore'

const v3 = (p: [number, number, number]): [number, number, number] => [mmToM(p[0]), mmToM(p[1]), mmToM(p[2])]

interface DragState {
  target: 'cabinet' | 'panel' | 'hardware'
  cabinetId: string
  partId: string
  startX: number
  startY: number
  original: [number, number, number]
  originalRotation: number
}

function useDragHandlers() {
  const { gl, camera } = useThree()
  const drag = useRef<DragState | null>(null)
  const project = useStore((s) => s.project)
  const tool = useStore((s) => s.tool)
  const updateCabinet = useStore((s) => s.updateCabinet)
  const updatePanel = useStore((s) => s.updatePanel)
  const updateHardware = useStore((s) => s.updateHardware)

  useEffect(() => {
    const el = gl.domElement
    const onMove = (e: PointerEvent) => {
      const d = drag.current
      if (!d || tool === 'select') return
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      const scale = camera.position.length() * 0.0012
      if (tool === 'move') {
        const next: [number, number, number] = [d.original[0] + dx * scale, d.original[1], d.original[2] - dy * scale]
        if (d.target === 'cabinet') updateCabinet(d.cabinetId, { position: next }, false)
        else if (d.target === 'panel') updatePanel(d.cabinetId, d.partId, { position: next })
        else updateHardware(d.cabinetId, d.partId, { position: next })
      } else if (tool === 'rotate') {
        const next = d.originalRotation + dx * 0.008
        if (d.target === 'cabinet') updateCabinet(d.cabinetId, { rotationY: next }, false)
        else if (d.target === 'panel') updatePanel(d.cabinetId, d.partId, { rotation: [0, next, 0] })
      }
    }
    const onUp = () => { drag.current = null }
    el.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      el.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [gl, camera, tool, updateCabinet, updatePanel, updateHardware])

  return (state: Omit<DragState, 'startX' | 'startY'>, e: { clientX: number; clientY: number }) => {
    if (tool === 'select') return
    drag.current = { ...state, startX: e.clientX, startY: e.clientY }
  }
}

interface PartProps {
  cabinet: Cabinet
  wireframe: boolean
  selected: boolean
  onSelect: (e: { stopPropagation: () => void }) => void
  startDrag: (state: Omit<DragState, 'startX' | 'startY'>, e: { clientX: number; clientY: number }) => void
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

function HardwareMesh({ hardware, materials, wireframe, selected, onSelect, startDrag, cabinet }: PartProps & { hardware: Hardware; materials: Material[] }) {
  const ref = useRef<THREE.Group>(null)
  const spin = useRef(0)
  const isRotating = ['carousel', 'flyfish', 'rotatingShoe', 'rotatingHanger'].includes(hardware.type)
  const isRod = ['hangerRod', 'faucet'].includes(hardware.type)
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
      <mesh castShadow>
        {isRod ? <cylinderGeometry args={[mmToM(Math.min(hardware.size[0], hardware.size[2]) / 2), mmToM(Math.min(hardware.size[0], hardware.size[2]) / 2), mmToM(hardware.size[1]), 12]} /> : <boxGeometry args={v3(hardware.size)} />}
        <meshStandardMaterial {...mat} emissive={emissive ? '#fff4cf' : '#000000'} emissiveIntensity={emissive ? 1.6 : 0} />
        {selected && <Edges color="#4da3ff" threshold={15} />}
      </mesh>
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
      <div className="viewport-help">左键旋转 · 滚轮缩放 · 右键平移 · 点击选择零件</div>
    </div>
  )
}
