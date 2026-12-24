import { create } from 'zustand'
import type {
  AddBoardKind, Annotation, AnnotationTarget, Cabinet, Door, Drawer, Hardware, Material, Panel, Project, ProjectMeta, SelectScope, ToolMode, Vec3, ViewMode,
} from '../types'
import { DEFAULT_MATERIALS } from '../data/materials'
import { calculateCabinet } from '../engine/calc'
import { applyCutJobs, buildWorldCutJobs } from '../engine/cut'
import type { CutJob, CutSpec } from '../engine/cut'
import { createFreeBoard, createManualBoard } from '../engine/edit'
import { defaultAnnotationPlacement, findTargetCenter, normalizeAnnotations } from '../engine/annotations'
import { createCabinet, createFreeform, createHardware, createProject, uid } from '../data/factory'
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
  /** 删除弹窗是否打开：可选择删除部分结构或整个柜体 */
  deleteOpen: boolean
  /** 选择目标：part=点击选部件，whole=点击选整个柜体（改色/删除/切割等作用于整柜） */
  selectScope: SelectScope
  /** 加板工具添加的板件类型 */
  addKind: AddBoardKind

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
  openDeleteDialog: () => void
  closeDeleteDialog: () => void
  /** 批量删除所选部件（板件/门板/抽屉/五金/文字说明），一次操作一条历史 */
  removeItems: (cabinetId: string, items: Array<{ kind: PartKind; id: string }>) => void
  /** 直接删除当前选中的部件（板件/门板/抽屉/五金/文字说明），返回是否删除成功 */
  removeSelectedPart: () => boolean
  setSelectScope: (scope: SelectScope) => void
  setAddKind: (kind: AddBoardKind) => void
  /** 确保工程里有自由拼装区并返回其柜体 id（不写历史；空自由区可直接开始拼装） */
  ensureFreeform: () => string
  /** 在自由拼装区放置一块自由板件（无自由区时自动创建），返回新板件 id */
  addFreeBoard: (kind: AddBoardKind, point?: Vec3, options?: { keepTool?: boolean }) => string
  /** 在柜体内部点按位置加一块层板或竖隔板 */
  addBoardAt: (cabinetId: string, kind: AddBoardKind, point: { x?: number; y?: number }) => Panel | null
  /** 复制一块板件（放到旁边并选中） */
  duplicatePanel: (cabinetId: string, id: string) => void
  /** 一次操作里按柜体局部坐标切割多个柜体（2D 各视图用），返回被切开的板件数量 */
  cutMany: (jobs: CutJob[], onlyPanelId?: string) => number
  /** 沿世界坐标直线切割全部柜体/自由区（3D 用），返回被切开的板件数量 */
  cutAtWorld: (spec: CutSpec, onlyPanelId?: string) => number
  /** 沿自动水平/垂直的直线切割单个柜体的板件，返回被切开的板件数量 */
  cutAt: (cabinetId: string, spec: CutSpec, onlyPanelId?: string) => number
  /** 拖动缩放手柄时实时更新部件尺寸/位置（不写历史，配合 beginDrag/commitDrag） */
  liveUpdatePartSize: (cabinetId: string, kind: 'panel' | 'door' | 'drawer' | 'hardware', id: string, patch: { size?: Vec3; position?: Vec3 }) => void
  /** 拖动整柜缩放手柄时实时更新柜体尺寸并重算结构 */
  liveResizeCabinet: (id: string, patch: Partial<Pick<Cabinet, 'width' | 'height' | 'depth' | 'position'>>) => void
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
  updateMaterial: (id: string, patch: Partial<Project['materials'][number]>) => void
  /**
   * 修改材质并按目标范围隔离：
   * - 选中部件时只作用于该部件；未选中时作用于整个柜体的板件/门板/抽屉（五金保持自身材质）
   * - 若材质是预设、或还被其他部件/柜体/五金共用，会自动复制出一份专属材质再改，避免误改其他结构
   * - 返回是否新建了材质
   */
  editMaterial: (cabinetId: string, materialId: string, patch: Partial<Material>) => boolean
  /** 把材质应用到选中部件；未选中部件时应用到整个柜体（全部板件、门板、抽屉） */
  applyMaterial: (cabinetId: string, materialId: string) => void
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
  return {
    ...p,
    cabinets: p.cabinets.map((c) => ({ ...c, annotations: normalizeAnnotations(c), removedIds: c.removedIds ?? [] })),
  }
}

/** 自动生成的部件 id 以柜体 id 开头；用户手动添加的部件是随机 id */
function isGeneratedPartId(cabinetId: string, id: string): boolean {
  return id.startsWith(`${cabinetId}-`)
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
  deleteOpen: false,
  selectScope: 'part',
  addKind: 'shelf',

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
    if (source.freeform) {
      const sel = get().selection
      if (sel?.kind === 'panel') { get().duplicatePanel(source.id, sel.id); return }
      get().showToast('先点选一块板件，再点「复制」即可复制这块板')
      setTimeout(() => get().showToast(null), 2400)
      return
    }
    const copy: Cabinet = structuredClone(source)
    copy.id = uid()
    copy.name = `${source.name} 副本`
    copy.position = [source.position[0] + source.width + 100, source.position[1], source.position[2]]
    copy.panels = copy.panels.map((p) => ({ ...p, id: p.id.replace(source.id, copy.id), groupId: p.groupId?.replace(source.id, copy.id) }))
    copy.doors = copy.doors.map((p) => ({ ...p, id: p.id.replace(source.id, copy.id) }))
    copy.drawers = copy.drawers.map((p) => ({ ...p, id: p.id.replace(source.id, copy.id) }))
    const hwMap = new Map<string, string>()
    copy.hardware = copy.hardware.map((p) => { const nid = uid(); hwMap.set(p.id, nid); return { ...p, id: nid } })
    copy.removedIds = (source.removedIds ?? []).map((id) => id.replace(source.id, copy.id))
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
      cabinets: p.cabinets.map((c) => {
        if (c.id !== id) return c
        const next = { ...c, ...patch }
        // 切换结构类型时清空已删除记录，重新生成完整结构
        if (patch.structure && patch.structure.type !== c.structure?.type) next.removedIds = []
        return recalc ? calculateCabinet(next) : next
      }),
    }), { recalc: false })
  },
  selectCabinet: (id) => set({ selectedCabinetId: id, selection: null }),
  selectPart: (selection) => set({ selection }),
  openDeleteDialog: () => {
    if (!get().project?.cabinets.length) {
      get().showToast('当前工程还没有柜体')
      setTimeout(() => get().showToast(null), 2000)
      return
    }
    set({ deleteOpen: true })
  },
  closeDeleteDialog: () => set({ deleteOpen: false }),
  removeItems: (cabinetId, items) => {
    if (!items.length) return
    const parts = new Set(items.filter((i) => i.kind === 'panel').map((i) => i.id))
    const doorIds = new Set(items.filter((i) => i.kind === 'door').map((i) => i.id))
    const drawerIds = new Set(items.filter((i) => i.kind === 'drawer').map((i) => i.id))
    const hardwareIds = new Set(items.filter((i) => i.kind === 'hardware').map((i) => i.id))
    const annotationIds = new Set(items.filter((i) => i.kind === 'annotation').map((i) => i.id))
    const removedGen = items.filter((i) => i.kind !== 'annotation' && isGeneratedPartId(cabinetId, i.id)).map((i) => i.id)
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => {
        if (c.id !== cabinetId) return c
        return {
          ...c,
          panels: c.panels.filter((x) => !parts.has(x.id)),
          doors: c.doors.filter((x) => !doorIds.has(x.id)),
          drawers: c.drawers.filter((x) => !drawerIds.has(x.id)),
          hardware: c.hardware.filter((x) => !hardwareIds.has(x.id)),
          annotations: (c.annotations ?? []).filter((a) => !annotationIds.has(a.id)),
          // 记录被删除的自动生成部件，后续改尺寸重算时不会“复活”
          removedIds: Array.from(new Set([...(c.removedIds ?? []), ...removedGen])),
        }
      }),
    }), { recalc: false })
    const sel = get().selection
    if (sel && (parts.has(sel.id) || doorIds.has(sel.id) || drawerIds.has(sel.id) || hardwareIds.has(sel.id) || annotationIds.has(sel.id))) {
      set({ selection: null })
    }
  },
  removeSelectedPart: () => {
    const s = get()
    const sel = s.selection
    if (!s.project || !sel) return false
    // 优先用当前选中的柜体；若选中的柜体为空（例如撤销整柜删除后），按部件所属柜体自动定位
    const owner = (c: Cabinet) =>
      c.panels.some((p) => p.id === sel.id) || c.doors.some((d) => d.id === sel.id) || c.drawers.some((d) => d.id === sel.id)
      || c.hardware.some((h) => h.id === sel.id) || (c.annotations ?? []).some((a) => a.id === sel.id)
    const cabId = s.selectedCabinetId && s.project.cabinets.some((c) => c.id === s.selectedCabinetId) ? s.selectedCabinetId : s.project.cabinets.find(owner)?.id
    if (!cabId) return false
    const cab = s.project.cabinets.find((c) => c.id === cabId)
    if (!cab) return false
    const label = sel.kind === 'panel' ? cab.panels.find((p) => p.id === sel.id)?.name
      : sel.kind === 'door' ? cab.doors.find((d) => d.id === sel.id)?.name
        : sel.kind === 'drawer' ? cab.drawers.find((d) => d.id === sel.id)?.name
          : sel.kind === 'hardware' ? cab.hardware.find((h) => h.id === sel.id)?.name
            : cab.annotations?.find((a) => a.id === sel.id)?.text.trim() || '文字说明'
    s.removeItems(cab.id, [{ kind: sel.kind, id: sel.id }])
    const toast = label ? `已删除「${label}」，按 Ctrl+Z 可撤销` : '已删除所选部件，按 Ctrl+Z 可撤销'
    get().showToast(toast)
    setTimeout(() => get().showToast(null), 2400)
    return true
  },
  setSelectScope: (scope) => set(scope === 'whole' ? { selectScope: scope, selection: null } : { selectScope: scope }),
  setAddKind: (kind) => set({ addKind: kind }),
  ensureFreeform: () => {
    const state = get()
    const project = state.project
    if (!project) return ''
    const existing = project.cabinets.find((c) => c.freeform)
    if (existing) {
      if (state.selectedCabinetId !== existing.id) set({ selectedCabinetId: existing.id, selection: null })
      return existing.id
    }
    const matId = project.materials.find((m) => m.id === 'oak')?.id ?? project.materials[0]?.id ?? 'oak'
    const ff = createFreeform(matId)
    set({
      project: { ...project, cabinets: [...project.cabinets, ff], updatedAt: Date.now() },
      selectedCabinetId: ff.id,
      selection: null,
    })
    scheduleAutosave(get, set)
    return ff.id
  },
  addFreeBoard: (kind, point = [0, 0, 0], options = {}) => {
    const state = get()
    if (!state.project) return ''
    const id = uid()
    const p0 = point
    let freeId = ''
    mutate(get, set, (p) => {
      let cabinets = p.cabinets
      let ff = cabinets.find((c) => c.freeform)
      if (!ff) {
        const matId = p.materials.find((m) => m.id === 'oak')?.id ?? p.materials[0]?.id ?? 'oak'
        ff = createFreeform(matId)
        cabinets = [...cabinets, ff]
      }
      freeId = ff.id
      const board = createFreeBoard(kind, [p0[0], Math.max(0, p0[1]), p0[2]], id, {
        thickness: ff.boardThickness,
        materialId: ff.materialId,
        snap: p.settings.snap,
        existingNames: ff.panels.map((x) => x.name),
      })
      return { ...p, cabinets: cabinets.map((c) => (c.id === ff!.id ? { ...c, panels: [...c.panels, board] } : c)) }
    }, { recalc: false })
    const patch: Partial<StudioState> = { selectedCabinetId: freeId }
    patch.selection = state.selectScope === 'part' ? { kind: 'panel', id } : null
    if (!options.keepTool) patch.tool = 'select'
    set(patch)
    const label = kind === 'board' ? '背景板' : kind === 'divider' ? '自由竖板' : '自由层板'
    get().showToast(kind === 'board'
      ? `已添加「${label}」，拖手柄调大小，用「移动」摆到任意位置`
      : `已添加「${label}」，拖手柄调大小，用「移动」摆到任意位置`)
    setTimeout(() => get().showToast(null), 2600)
    return id
  },
  addBoardAt: (cabinetId, kind, point) => {
    const state = get()
    const project = state.project
    const cab = project?.cabinets.find((c) => c.id === cabinetId)
    if (!project || !cab) return null
    if (cab.freeform) return null
    const id = uid()
    const boardKind = kind === 'board' ? 'shelf' : kind
    const panel = createManualBoard(cab, boardKind, point, id, project.settings.snap)
    if (!panel) return null
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId ? { ...c, panels: [...c.panels, panel] } : c)),
    }), { recalc: false })
    if (state.selectScope === 'part') {
      set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id } })
    } else {
      set({ selectedCabinetId: cabinetId, selection: null })
    }
    get().showToast(`已添加${panel.name}，可直接拖动手柄调尺寸`)
    setTimeout(() => get().showToast(null), 2400)
    return panel
  },
  duplicatePanel: (cabinetId, id) => {
    const s = get()
    const cab = s.project?.cabinets.find((c) => c.id === cabinetId)
    const src = cab?.panels.find((p) => p.id === id)
    if (!s.project || !cab || !src) return
    const nid = uid()
    const copy: Panel = {
      ...structuredClone(src),
      id: nid,
      name: `${src.name} 副本`,
      position: [src.position[0] + 80, src.position[1], src.position[2]],
      customized: true,
    }
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId ? { ...c, panels: [...c.panels, copy] } : c)),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id: nid } })
    get().showToast(`已复制「${src.name}」，按 Ctrl+Z 可撤销`)
    setTimeout(() => get().showToast(null), 2200)
  },
  cutMany: (jobs, onlyPanelId) => {
    const state = get()
    const project = state.project
    if (!project || !jobs.length) return 0
    const dry = applyCutJobs(project.cabinets, jobs, { onlyPanelId, makeId: () => 'dry' })
    if (dry.pieces === 0) {
      get().showToast(onlyPanelId
        ? '选中的板件没有被切割线完整穿过（切开后每段需 ≥ 30mm，且板件不能旋转或锁定）；轻点空白取消选中可切穿过的全部板件'
        : '切割线没有完整穿过可切割的板件（每段需 ≥ 30mm；旋转或锁定的板件不能切）')
      setTimeout(() => get().showToast(null), 3000)
      return 0
    }
    mutate(get, set, (p) => {
      const res = applyCutJobs(p.cabinets, jobs, { onlyPanelId, makeId: uid })
      return res.pieces > 0 ? { ...p, cabinets: res.cabinets } : p
    }, { recalc: false })
    const sel = state.selection
    if (sel?.kind === 'panel' && onlyPanelId) {
      const still = get().project?.cabinets.some((c) => c.panels.some((p) => p.id === sel.id))
      if (!still) set({ selection: null })
    }
    get().showToast(onlyPanelId
      ? `已切割选中的板件，一分为二 ${dry.pieces} 块；按 Ctrl+Z 可撤销`
      : `已切割 ${dry.pieces} 块板件，全部一分为二；按 Ctrl+Z 可撤销`)
    setTimeout(() => get().showToast(null), 2800)
    return dry.pieces
  },
  cutAtWorld: (spec, onlyPanelId) => {
    const project = get().project
    if (!project) return 0
    const snap = spec.snap ?? project.settings.snap
    const jobs = buildWorldCutJobs(project.cabinets, { ...spec, snap })
    return get().cutMany(jobs, onlyPanelId)
  },
  cutAt: (cabinetId, spec, onlyPanelId) => {
    const project = get().project
    if (!project?.cabinets.some((c) => c.id === cabinetId)) return 0
    return get().cutMany([{ cabinetId, spec: { ...spec, snap: spec.snap ?? project.settings.snap } }], onlyPanelId)
  },
  liveUpdatePartSize: (cabinetId, kind, id, patch) => set((s) => {
    if (!s.project) return {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          if (kind === 'panel') return { ...c, panels: c.panels.map((p) => (p.id === id ? { ...p, ...patch, customized: true } : p)) }
          if (kind === 'door') return { ...c, doors: c.doors.map((p) => (p.id === id ? { ...p, ...patch, customized: true } : p)) }
          if (kind === 'drawer') return { ...c, drawers: c.drawers.map((p) => (p.id === id ? { ...p, ...patch, customized: true } : p)) }
          return { ...c, hardware: c.hardware.map((p) => (p.id === id ? { ...p, ...patch } : p)) }
        }),
      },
    }
  }),
  liveResizeCabinet: (id, patch) => set((s) => {
    if (!s.project) return {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => (c.id === id ? calculateCabinet({ ...c, ...patch }) : c)),
      },
    }
  }),
  setView: (view) => set({ view }),
  setTool: (tool) => set({ tool }),
  toggleDoors: () => set({ showDoors: !get().showDoors }),
  toggleWireframe: () => set({ wireframe: !get().wireframe }),
  toggleMeasuring: () => set({ measuring: !get().measuring }),

  updatePanel: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
      ...c,
      panels: c.panels.map((x) => x.id === id ? { ...x, ...patch, ...(patch.size || patch.position || patch.rotation ? { customized: true } : {}) } : x),
    } : c),
  }), { recalc: false }),
  addPanel: (cabinetId) => {
    const cab = get().project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    if (cab.freeform) { get().addFreeBoard('shelf'); return }
    const id = uid()
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
        ...c,
        panels: [...c.panels, {
          id, kind: 'fixedShelf', name: '自定义板件', size: [300, 18, 300] as [number, number, number],
          position: [c.width / 2, c.height / 2, c.depth / 2] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number], thickness: c.boardThickness,
          materialId: c.materialId, visible: true, locked: false, customized: true,
        }],
      } : c),
    }), { recalc: false })
    set({ selection: { kind: 'panel', id } })
  },
  removePanel: (cabinetId, id) => {
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
        ...c,
        panels: c.panels.filter((x) => x.id !== id),
        removedIds: isGeneratedPartId(cabinetId, id) ? Array.from(new Set([...(c.removedIds ?? []), id])) : c.removedIds,
      } : c),
    }), { recalc: false })
    if (get().selection?.id === id) set({ selection: null })
  },
  updateDoor: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
      ...c,
      doors: c.doors.map((x) => x.id === id ? { ...x, ...patch, ...(patch.size || patch.position || patch.rotation ? { customized: true } : {}) } : x),
    } : c),
  }), { recalc: false }),
  toggleDoor: (cabinetId, id) => {
    const c = get().project?.cabinets.find((x) => x.id === cabinetId)
    const d = c?.doors.find((x) => x.id === id)
    if (d) get().updateDoor(cabinetId, id, { isOpen: !d.isOpen })
  },
  updateDrawer: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
      ...c,
      drawers: c.drawers.map((x) => x.id === id ? { ...x, ...patch, ...(patch.size || patch.position ? { customized: true } : {}) } : x),
    } : c),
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
      cabinets: p.cabinets.map((c) => c.id === cabinetId ? {
        ...c,
        hardware: c.hardware.filter((x) => x.id !== id),
        removedIds: isGeneratedPartId(cabinetId, id) ? Array.from(new Set([...(c.removedIds ?? []), id])) : c.removedIds,
      } : c),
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
  updateMaterial: (id, patch) => mutate(get, set, (p) => ({
    ...p,
    materials: p.materials.map((m) => (m.id === id ? { ...m, ...patch } : m)),
  }), { recalc: false }),
  editMaterial: (cabinetId, materialId, patch) => {
    const state = get()
    const project = state.project
    const cab = project?.cabinets.find((c) => c.id === cabinetId)
    const base = project?.materials.find((m) => m.id === materialId)
    if (!project || !cab || !base) return false
    const sel = state.selection
    const partSel = sel && sel.kind !== 'annotation' ? sel : null
    const targetPart: { name: string } | undefined = partSel
      ? (partSel.kind === 'panel' ? cab.panels.find((x) => x.id === partSel.id)
        : partSel.kind === 'door' ? cab.doors.find((x) => x.id === partSel.id)
          : partSel.kind === 'drawer' ? cab.drawers.find((x) => x.id === partSel.id)
            : cab.hardware.find((x) => x.id === partSel.id))
      : undefined
    // 选中的部件已不存在（例如刚被删除）时不做任何修改，避免误判为整柜
    if (partSel && !targetPart) return false

    type Ref = { cabinetId: string; kind: 'cabinet' | 'panel' | 'door' | 'drawer' | 'hardware'; id: string; groupId?: string }
    const refs: Ref[] = []
    for (const c of project.cabinets) {
      if (c.materialId === materialId) refs.push({ cabinetId: c.id, kind: 'cabinet', id: c.id })
      for (const p of c.panels) if (p.materialId === materialId) refs.push({ cabinetId: c.id, kind: 'panel', id: p.id, groupId: p.groupId })
      for (const d of c.doors) if (d.materialId === materialId) refs.push({ cabinetId: c.id, kind: 'door', id: d.id })
      for (const d of c.drawers) if (d.materialId === materialId) refs.push({ cabinetId: c.id, kind: 'drawer', id: d.id })
      for (const h of c.hardware) if (h.materialId === materialId) refs.push({ cabinetId: c.id, kind: 'hardware', id: h.id })
    }
    const inPartScope = (r: Ref) => {
      if (!partSel || r.cabinetId !== cabinetId) return false
      if (r.kind === partSel.kind && r.id === partSel.id) return true
      return partSel.kind === 'drawer' && r.kind === 'panel' && r.id !== partSel.id && r.groupId === partSel.id
    }
    const inCabinetScope = (r: Ref) =>
      r.cabinetId === cabinetId && (r.kind === 'cabinet' || r.kind === 'panel' || r.kind === 'door' || r.kind === 'drawer')
    const isPreset = DEFAULT_MATERIALS.some((m) => m.id === base.id)
    const owned = !isPreset && (partSel ? refs.length > 0 && refs.every(inPartScope) : refs.every(inCabinetScope))

    if (owned) {
      mutate(get, set, (p) => ({
        ...p,
        materials: p.materials.map((m) => (m.id === materialId ? { ...m, ...patch } : m)),
        // 整柜模式下若有部件用了别的材质（如玻璃门），也统一改用当前材质，保证「整柜换色」改到全部结构
        cabinets: partSel ? p.cabinets : p.cabinets.map((c) => (c.id === cabinetId ? {
          ...c,
          panels: c.panels.map((x) => (x.materialId === materialId ? x : { ...x, materialId })),
          doors: c.doors.map((x) => (x.materialId === materialId ? x : { ...x, materialId })),
          drawers: c.drawers.map((x) => (x.materialId === materialId ? x : { ...x, materialId })),
        } : c)),
      }), { recalc: false })
      return false
    }

    // 复制出只属于当前目标的材质，不改动原材质（预设 / 其他部件 / 其他柜体保持原样）
    const id = uid()
    const scopeName = partSel ? targetPart!.name : cab.name
    const name = patch.name?.trim() ? patch.name : `${base.name.split('·')[0]}·${scopeName}`
    mutate(get, set, (p) => ({
      ...p,
      materials: [...p.materials, { ...base, ...patch, id, name }],
      cabinets: p.cabinets.map((c) => {
        if (c.id !== cabinetId) return c
        if (partSel) {
          if (partSel.kind === 'panel') return { ...c, panels: c.panels.map((x) => (x.id === partSel.id ? { ...x, materialId: id } : x)) }
          if (partSel.kind === 'door') return { ...c, doors: c.doors.map((x) => (x.id === partSel.id ? { ...x, materialId: id } : x)) }
          if (partSel.kind === 'drawer') return {
            ...c,
            drawers: c.drawers.map((x) => (x.id === partSel.id ? { ...x, materialId: id } : x)),
            panels: c.panels.map((x) => (x.groupId === partSel.id ? { ...x, materialId: id } : x)),
          }
          return { ...c, hardware: c.hardware.map((x) => (x.id === partSel.id ? { ...x, materialId: id } : x)) }
        }
        // 整柜：全部板件、门板、抽屉统一换成新材质；五金与其他柜体不动
        return {
          ...c,
          materialId: id,
          panels: c.panels.map((x) => ({ ...x, materialId: id })),
          doors: c.doors.map((x) => ({ ...x, materialId: id })),
          drawers: c.drawers.map((x) => ({ ...x, materialId: id })),
        }
      }),
    }), { recalc: false })
    return true
  },
  applyMaterial: (cabinetId, materialId) => {
    const sel = get().selection
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => {
        if (c.id !== cabinetId) return c
        if (sel?.kind === 'panel') {
          return { ...c, panels: c.panels.map((x) => (x.id === sel.id ? { ...x, materialId } : x)) }
        }
        if (sel?.kind === 'door') {
          return { ...c, doors: c.doors.map((x) => (x.id === sel.id ? { ...x, materialId } : x)) }
        }
        if (sel?.kind === 'drawer') {
          return {
            ...c,
            drawers: c.drawers.map((x) => (x.id === sel.id ? { ...x, materialId } : x)),
            panels: c.panels.map((x) => (x.groupId === sel.id ? { ...x, materialId } : x)),
          }
        }
        if (sel?.kind === 'hardware') {
          return { ...c, hardware: c.hardware.map((x) => (x.id === sel.id ? { ...x, materialId } : x)) }
        }
        // 未选中部件（或选中了文字说明）→ 应用到整个柜体：板件、门板、抽屉一起换
        return {
          ...c,
          materialId,
          panels: c.panels.map((x) => ({ ...x, materialId })),
          doors: c.doors.map((x) => ({ ...x, materialId })),
          drawers: c.drawers.map((x) => ({ ...x, materialId })),
        }
      }),
    }), { recalc: false })
  },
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
    const p = patch as Record<string, unknown>
    const mark = kind === 'panel' && ('position' in p || 'rotation' in p || 'size' in p) ? { customized: true } : {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          if (kind === 'panel') return { ...c, panels: c.panels.map((x) => x.id === id ? { ...x, ...patch, ...mark } as Panel : x) }
          return { ...c, hardware: c.hardware.map((x) => x.id === id ? { ...x, ...patch } as Hardware : x) }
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

/**
 * 按当前「选择目标」与选中项执行删除：
 * - 已选中部件（组件模式）：直接删除该部件（可 Ctrl+Z 撤销）
 * - 选择整体且已选柜体：确认后删除整个柜体
 * - 其余情况：打开删除弹窗，精细勾选要删除的结构或整柜
 */
export function deleteCurrentTarget(): void {
  const s = useStore.getState()
  if (!s.project) return
  if (s.selectScope === 'whole' && s.selectedCabinetId) {
    const c = s.project.cabinets.find((x) => x.id === s.selectedCabinetId)
    if (!c) return
    if (c.freeform) {
      if (!window.confirm('确定删除自由拼装区里的全部板件和组件？此操作可撤销。')) return
      s.removeCabinet(c.id)
      s.showToast('已清空自由拼装区，按 Ctrl+Z 可撤销')
    } else {
      if (!window.confirm(`确定删除整个柜体「${c.name}」？此操作可撤销。`)) return
      s.removeCabinet(c.id)
      s.showToast('已删除整个柜体，按 Ctrl+Z 可撤销')
    }
    setTimeout(() => s.showToast(null), 2400)
    return
  }
  if (s.selection) {
    s.removeSelectedPart()
    return
  }
  s.openDeleteDialog()
}
