import { create } from 'zustand'
import type {
  Annotation, AnnotationTarget, Cabinet, Door, Drawer, Hardware, Panel, Project, ProjectMeta, ToolMode, Vec3, ViewMode,
} from '../types'
import { calculateCabinet } from '../engine/calc'
import { defaultAnnotationPlacement, findTargetCenter, normalizeAnnotations } from '../engine/annotations'
import { createCabinet, createHardware, createProject, uid } from '../data/factory'
import type { CatalogItem } from '../data/catalog'
import { deleteProject, duplicateProject, listProjects, loadProject, saveProject } from '../db'

type PartKind = 'panel' | 'door' | 'drawer' | 'hardware' | 'annotation'
interface Selection { kind: PartKind; id: string }

interface StudioState {
  project: Project | null
  meta: ProjectMeta[]
  selectedCabinetId: string | null
  selection: Selection | null
  view: ViewMode
  tool: ToolMode
  showDoors: boolean
  wireframe: boolean
  measuring: boolean
  history: Project[]
  future: Project[]
  saving: boolean
  toast: string | null

  init: () => Promise<void>
  newProject: (name?: string) => void
  closeProject: () => void
  openProject: (id: string) => Promise<void>
  refreshMeta: () => Promise<void>
  saveNow: () => Promise<void>
  removeProject: (id: string) => Promise<void>
  copyProject: (id: string) => Promise<void>
  importProject: (json: string) => boolean
  renameProject: (name: string) => void
  renameProjectById: (id: string, name: string) => Promise<void>

  addCabinet: (item: CatalogItem) => void
  removeCabinet: (id: string) => void
  duplicateCabinet: (id: string) => void
  updateCabinet: (id: string, patch: Partial<Cabinet>, recalc?: boolean) => void
  selectCabinet: (id: string | null) => void
  selectPart: (sel: Selection | null) => void
  setView: (view: ViewMode) => void
  setTool: (tool: ToolMode) => void
  toggleDoors: () => void
  toggleWireframe: () => void
  toggleMeasuring: () => void

  updatePanel: (cabinetId: string, id: string, patch: Partial<Panel>) => void
  addPanel: (cabinetId: string) => void
  removePanel: (cabinetId: string, id: string) => void
  updateDoor: (cabinetId: string, id: string, patch: Partial<Door>) => void
  toggleDoor: (cabinetId: string, id: string) => void
  updateDrawer: (cabinetId: string, id: string, patch: Partial<Drawer>) => void
  toggleDrawer: (cabinetId: string, id: string) => void
  addHardware: (cabinetId: string, type: Hardware['type']) => void
  updateHardware: (cabinetId: string, id: string, patch: Partial<Hardware>) => void
  removeHardware: (cabinetId: string, id: string) => void

  /** 添加文字说明；不传 target 时为独立标注，传 target 时关联柜体或指定部件 */
  addAnnotation: (cabinetId: string, options?: { text?: string; target?: AnnotationTarget }) => void
  updateAnnotation: (cabinetId: string, id: string, patch: Partial<Annotation>) => void
  removeAnnotation: (cabinetId: string, id: string) => void

  setSettings: (patch: Partial<Project['settings']>) => void
  addMaterial: (material: Project['materials'][number]) => void
  setAISettings: (patch: Partial<Project['ai']>) => void
  /** 拖动开始：存一份历史快照，拖动期间不再每帧入历史 */
  beginDrag: () => void
  /** 拖动中：直接替换字段，不深拷贝、不入历史、不自动保存 */
  liveUpdateCabinet: (id: string, patch: Partial<Cabinet>) => void
  liveUpdatePart: (cabinetId: string, kind: 'panel' | 'hardware', id: string, patch: Partial<Panel> | Partial<Hardware>) => void
  /** 拖动标注：传入柜体局部坐标的绝对位置，内部换算为「相对关联部件的偏移」或独立坐标 */
  liveUpdateAnnotation: (cabinetId: string, id: string, absolute: Vec3) => void
  /** 拖动结束：触发自动保存 */
  commitDrag: () => void
  undo: () => void
  redo: () => void
  showToast: (message: string | null) => void
}

let autosaveTimer: ReturnType<typeof setTimeout> | undefined

function scheduleAutosave(get: () => StudioState, set: (partial: Partial<StudioState>) => void) {
  clearTimeout(autosaveTimer)
  autosaveTimer = setTimeout(async () => {
    const p = get().project
    if (!p) return
    set({ saving: true })
    try {
      await saveProject(p)
      set({ meta: await listProjects() })
    } catch (e) {
      get().showToast(`自动保存失败：${(e as Error).message}。建议导出 JSON 备份。`)
      setTimeout(() => get().showToast(null), 5000)
    } finally {
      set({ saving: false })
    }
  }, 600)
}

function mutate(
  get: () => StudioState,
  set: (partial: Partial<StudioState>) => void,
  updater: (p: Project) => Project,
  options: { history?: boolean; recalc?: boolean } = {},
) {
  const current = get().project
  if (!current) return
  const next = updater(structuredClone(current))
  const project = options.recalc === false ? next : { ...next, cabinets: next.cabinets.map(calculateCabinet) }
  set({
    project: { ...project, updatedAt: Date.now() },
    history: options.history === false ? get().history : [...get().history.slice(-49), structuredClone(current)],
    future: [],
  })
  scheduleAutosave(get, set)
}

/** 兼容旧版本工程（无 annotations 字段） */
function normalizeProject(p: Project): Project {
  return { ...p, cabinets: p.cabinets.map((c) => ({ ...c, annotations: normalizeAnnotations(c) })) }
}

export const useStore = create<StudioState>((set, get) => ({
  project: null,
  meta: [],
  selectedCabinetId: null,
  selection: null,
  view: '3d',
  tool: 'select',
  showDoors: true,
  wireframe: false,
  measuring: false,
  history: [],
  future: [],
  saving: false,
  toast: null,

  init: async () => {
    const meta = await listProjects()
    set({ meta })
    const lastId = localStorage.getItem('cabinet-studio-last')
    if (lastId && meta.some((m) => m.id === lastId)) {
      const p = await loadProject(lastId)
      if (p) {
        const project = normalizeProject(p)
        set({ project, selectedCabinetId: project.cabinets[0]?.id ?? null })
      }
    }
  },
  newProject: (name = '未命名工程') => {
    // 切换前先把当前工程落盘，避免 600ms 防抖窗口内的修改丢失
    if (get().project) void get().saveNow()
    const p = createProject(name)
    localStorage.setItem('cabinet-studio-last', p.id)
    set({ project: p, selectedCabinetId: null, selection: null, history: [], future: [], view: '3d' })
    scheduleAutosave(get, set)
  },
  closeProject: () => {
    if (get().project) void get().saveNow()
    localStorage.removeItem('cabinet-studio-last')
    set({ project: null, selectedCabinetId: null, selection: null, history: [], future: [] })
  },
  openProject: async (id) => {
    const loaded = await loadProject(id)
    if (loaded) {
      const p = normalizeProject(loaded)
      localStorage.setItem('cabinet-studio-last', id)
      set({ project: p, selectedCabinetId: p.cabinets[0]?.id ?? null, selection: null, history: [], future: [], view: '3d' })
    }
  },
  refreshMeta: async () => set({ meta: await listProjects() }),
  saveNow: async () => {
    const p = get().project
    if (!p) return
    clearTimeout(autosaveTimer)
    set({ saving: true })
    try {
      await saveProject(p)
      set({ meta: await listProjects(), saving: false, toast: '工程已保存到本地' })
      setTimeout(() => get().showToast(null), 2200)
    } catch (e) {
      set({ saving: false })
      get().showToast(`保存失败：${(e as Error).message}`)
      setTimeout(() => get().showToast(null), 5000)
    }
  },
  removeProject: async (id) => {
    await deleteProject(id)
    set({ meta: await listProjects() })
    if (get().project?.id === id) set({ project: null })
  },
  copyProject: async (id) => {
    const copy = await duplicateProject(id)
    if (copy) {
      set({ meta: await listProjects() })
      await get().openProject(copy.id)
    }
  },
  importProject: (json) => {
    try {
      const data = JSON.parse(json) as Project
      if (!data || typeof data !== 'object' || !Array.isArray(data.cabinets)) throw new Error('格式错误')
      const project: Project = {
        ...createProject(data.name || '导入的工程'),
        ...data,
        settings: { ...createProject().settings, ...data.settings },
        ai: data.ai ?? { endpoint: '', model: '', apiKey: '', enabled: false },
      }
      project.cabinets = project.cabinets.map(calculateCabinet)
      const normalized = normalizeProject(project)
      project.cabinets = normalized.cabinets
      localStorage.setItem('cabinet-studio-last', project.id)
      set({ project, selectedCabinetId: project.cabinets[0]?.id ?? null, selection: null, history: [], future: [] })
      scheduleAutosave(get, set)
      get().showToast('工程导入成功')
      setTimeout(() => get().showToast(null), 2200)
      return true
    } catch (e) {
      get().showToast(`导入失败：${(e as Error).message}`)
      setTimeout(() => get().showToast(null), 3000)
      return false
    }
  },
  renameProject: (name) => mutate(get, set, (p) => ({ ...p, name }), { history: false }),
  renameProjectById: async (id, name) => {
    const p = await loadProject(id)
    if (p) await saveProject({ ...p, name, updatedAt: Date.now() })
    set({ meta: await listProjects() })
    if (get().project?.id === id) set({ project: { ...get().project!, name } })
  },

  addCabinet: (item) => {
    const cabinet = createCabinet(item, get().project?.settings)
    mutate(get, set, (p) => ({ ...p, cabinets: [...p.cabinets, cabinet] }), { recalc: false })
    set({ selectedCabinetId: cabinet.id, selection: null })
  },
  removeCabinet: (id) => {
    mutate(get, set, (p) => ({ ...p, cabinets: p.cabinets.filter((c) => c.id !== id) }), { recalc: false })
    if (get().selectedCabinetId === id) set({ selectedCabinetId: null, selection: null })
  },
  duplicateCabinet: (id) => {
    const source = get().project?.cabinets.find((c) => c.id === id)
    if (!source) return
    const copy: Cabinet = structuredClone(source)
    copy.id = uid()
    copy.name = `${source.name} 副本`
    copy.position = [source.position[0] + source.width + 100, source.position[1], source.position[2]]
    copy.panels = copy.panels.map((p) => ({ ...p, id: p.id.replace(source.id, copy.id), groupId: p.groupId?.replace(source.id, copy.id) }))
    copy.doors = copy.doors.map((p) => ({ ...p, id: p.id.replace(source.id, copy.id) }))
    copy.drawers = copy.drawers.map((p) => ({ ...p, id: p.id.replace(source.id, copy.id) }))
    const hwMap = new Map<string, string>()
    copy.hardware = copy.hardware.map((p) => { const nid = uid(); hwMap.set(p.id, nid); return { ...p, id: nid } })
    // 文字说明随柜体复制，关联的部件 id 同步重映射
    copy.annotations = (source.annotations ?? []).map((a) => {
      let target = a.target
      if (target && target.kind !== 'cabinet' && target.id) {
        if (target.kind === 'hardware') {
          const mapped = hwMap.get(target.id)
          target = mapped ? { kind: 'hardware', id: mapped } : { kind: 'cabinet' }
        } else {
          target = { ...target, id: target.id.replace(source.id, copy.id) }
        }
      }
      return { ...a, id: uid(), target, position: [...a.position] as Vec3 }
    })
    mutate(get, set, (p) => ({ ...p, cabinets: [...p.cabinets, copy] }), { recalc: false })
    set({ selectedCabinetId: copy.id })
  },
  updateCabinet: (id, patch, recalc = true) => {
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === id ? (recalc ? calculateCabinet({ ...c, ...patch }) : { ...c, ...patch }) : c)),
    }), { recalc: false })
  },
  selectCabinet: (id) => set({ selectedCabinetId: id, selection: null }),
  selectPart: (selection) => set({ selection }),
  setView: (view) => set({ view }),
  setTool: (tool) => set({ tool }),
  toggleDoors: () => set({ showDoors: !get().showDoors }),
  toggleWireframe: () => set({ wireframe: !get().wireframe }),
  toggleMeasuring: () => set({ measuring: !get().measuring }),

  updatePanel: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, panels: c.panels.map((x) => x.id === id ? { ...x, ...patch } : x) } : c),
  }), { recalc: false }),
  addPanel: (cabinetId) => {
    const id = uid()
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
        ...c,
        panels: [...c.panels, {
          id, kind: 'fixedShelf', name: '自定义板件', size: [300, 18, 300] as [number, number, number],
          position: [c.width / 2, c.height / 2, c.depth / 2] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number], thickness: c.boardThickness,
          materialId: c.materialId, visible: true, locked: false,
        }],
      } : c),
    }), { recalc: false })
    set({ selection: { kind: 'panel', id } })
  },
  removePanel: (cabinetId, id) => {
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, panels: c.panels.filter((x) => x.id !== id) } : c),
    }), { recalc: false })
    if (get().selection?.id === id) set({ selection: null })
  },
  updateDoor: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, doors: c.doors.map((x) => x.id === id ? { ...x, ...patch } : x) } : c),
  }), { recalc: false }),
  toggleDoor: (cabinetId, id) => {
    const c = get().project?.cabinets.find((x) => x.id === cabinetId)
    const d = c?.doors.find((x) => x.id === id)
    if (d) get().updateDoor(cabinetId, id, { isOpen: !d.isOpen })
  },
  updateDrawer: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, drawers: c.drawers.map((x) => x.id === id ? { ...x, ...patch } : x) } : c),
  }), { recalc: false }),
  toggleDrawer: (cabinetId, id) => {
    const c = get().project?.cabinets.find((x) => x.id === cabinetId)
    const d = c?.drawers.find((x) => x.id === id)
    if (d) get().updateDrawer(cabinetId, id, { extension: d.extension > 0 ? 0 : Math.max(150, d.size[2] * 0.8) })
  },
  addHardware: (cabinetId, type) => {
    const c = get().project?.cabinets.find((x) => x.id === cabinetId)
    if (!c) return
    const h = createHardware(type, c)
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((x) => x.id === cabinetId ? { ...x, hardware: [...x.hardware, h] } : x),
    }), { recalc: false })
    set({ selection: { kind: 'hardware', id: h.id } })
  },
  updateHardware: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, hardware: c.hardware.map((x) => x.id === id ? { ...x, ...patch } : x) } : c),
  }), { recalc: false }),
  removeHardware: (cabinetId, id) => {
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, hardware: c.hardware.filter((x) => x.id !== id) } : c),
    }), { recalc: false })
    if (get().selection?.id === id) set({ selection: null })
  },

  addAnnotation: (cabinetId, options = {}) => {
    const cabinet = get().project?.cabinets.find((c) => c.id === cabinetId)
    if (!cabinet) return
    const id = uid()
    const annotation: Annotation = {
      id,
      text: options.text ?? '',
      target: options.target,
      position: defaultAnnotationPlacement(cabinet, cabinet.annotations ?? [], options.target),
      visible: true,
    }
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, annotations: [...(c.annotations ?? []), annotation] } : c),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'annotation', id } })
  },
  updateAnnotation: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId
      ? { ...c, annotations: (c.annotations ?? []).map((a) => a.id === id ? { ...a, ...patch } : a) }
      : c),
  }), { recalc: false }),
  removeAnnotation: (cabinetId, id) => {
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId
        ? { ...c, annotations: (c.annotations ?? []).filter((a) => a.id !== id) }
        : c),
    }), { recalc: false })
    if (get().selection?.id === id) set({ selection: null })
  },

  setSettings: (patch) => mutate(get, set, (p) => ({ ...p, settings: { ...p.settings, ...patch } })),
  addMaterial: (material) => mutate(get, set, (p) => ({ ...p, materials: [...p.materials, material] }), { recalc: false }),
  setAISettings: (patch) => mutate(get, set, (p) => ({ ...p, ai: { ...p.ai, ...patch } }), { recalc: false }),

  beginDrag: () => {
    const s = get()
    if (!s.project) return
    set({ history: [...s.history.slice(-49), structuredClone(s.project)], future: [] })
  },
  liveUpdateCabinet: (id, patch) => set((s) => s.project ? {
    project: { ...s.project, cabinets: s.project.cabinets.map((c) => c.id === id ? { ...c, ...patch } : c) },
  } : {}),
  liveUpdatePart: (cabinetId, kind, id, patch) => set((s) => {
    if (!s.project) return {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          if (kind === 'panel') return { ...c, panels: c.panels.map((p) => p.id === id ? { ...p, ...patch } as Panel : p) }
          return { ...c, hardware: c.hardware.map((p) => p.id === id ? { ...p, ...patch } as Hardware : p) }
        }),
      },
    }
  }),
  liveUpdateAnnotation: (cabinetId, id, absolute) => set((s) => {
    if (!s.project) return {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          const annotations = (c.annotations ?? []).map((a) => {
            if (a.id !== id) return a
            const anchor = findTargetCenter(c, a.target)
            const position: Vec3 = anchor
              ? [absolute[0] - anchor[0], absolute[1] - anchor[1], absolute[2] - anchor[2]]
              : [absolute[0], absolute[1], absolute[2]]
            return { ...a, position }
          })
          return { ...c, annotations }
        }),
      },
    }
  }),
  commitDrag: () => scheduleAutosave(get, set),

  undo: () => {
    const { history, project, future } = get()
    if (!project || history.length === 0) return
    const previous = history[history.length - 1]
    set({ project: previous, history: history.slice(0, -1), future: [structuredClone(project), ...future].slice(0, 50) })
    scheduleAutosave(get, set)
  },
  redo: () => {
    const { history, project, future } = get()
    if (!project || future.length === 0) return
    const next = future[0]
    set({ project: next, history: [...history, structuredClone(project)].slice(-50), future: future.slice(1) })
    scheduleAutosave(get, set)
  },
  showToast: (message) => set({ toast: message }),
}))
