import { create } from 'zustand'
import type {
  AddBoardKind, Annotation, AnnotationTarget, BoardSpec, Cabinet, Door, DoorCover, DrawnStructure, Drawer, EdgeBandSpec, Hardware, HardwareProduct, MachiningFeature, Material, Panel, ProductionSettings, Project, ProjectMeta, SelectScope, ToolMode, Vec3, ViewMode,
} from '../types'
import { DEFAULT_MATERIALS } from '../data/materials'
import { createDefaultProductionSettings, normalizeProductionSettings } from '../data/production'
import { calculateCabinet } from '../engine/calc'
import { buildSketchCabinet, scaleSketchLayout, sketchView } from '../engine/sketch'
import { scaleDrawn } from '../engine/drawn'
import { blockAtPoint, cabinetBlocks, coveringParts, makeAddedDoor, makeAddedDrawer, makePegboard, pickTargetBlock, syncDrawerPanels } from '../engine/components'
import type { AddDoorOptions } from '../engine/components'
import { applyCutJobs, buildWorldCutJobs } from '../engine/cut'
import type { CutJob, CutSpec } from '../engine/cut'
import { createCompartmentBoards, createFreeBoard, createManualBoard } from '../engine/edit'
import { defaultAnnotationPlacement, findTargetCenter, normalizeAnnotations } from '../engine/annotations'
import { FREEFORM_SIZE, createCabinet, createFreeform, createHardware, createProject, uid } from '../data/factory'
import { CATALOG, type CatalogItem } from '../data/catalog'
import { createDefaultHardwareProducts, findHardwareProduct, LEGACY_HARDWARE_PRODUCT } from '../data/hardwareProducts'
import {
  buildDrawerFromProduct, buildHardwareInstance, checkHardwareFit, hardwareOpenTarget, importHardwareProductsJson,
  legacyProductId, normalizeHardwareProducts, resolveFinish, serializeHardwareProducts, upgradeCabinetHardware, validateHardwareProduct,
} from '../engine/hardware'
import type { FitResult } from '../engine/hardware'
import { deleteProject, duplicateProject, listProjects, loadProject, saveProject } from '../db'

const LEGACY_TYPES_FOR_PRODUCT: Record<string, Hardware['type'][]> = {}
for (const [type, pid] of Object.entries(LEGACY_HARDWARE_PRODUCT)) {
  if (!pid) continue
  ;(LEGACY_TYPES_FOR_PRODUCT[pid] ??= []).push(type as Hardware['type'])
}

function productMotionMax(prod: HardwareProduct, d: Drawer): number {
  if (prod.motion.range > 0) return prod.motion.range
  return Math.max(60, d.size[2] * 0.9)
}

type PartKind = 'panel' | 'door' | 'drawer' | 'hardware' | 'annotation'
interface Selection { kind: PartKind; id: string }
/** 笔触放置模式：组件库添加（或选中）的门 / 抽屉 / 洞洞板 / 五金 / 板件跟随笔尖，点哪里就按该处分块大小（或位置）自动适配放到那里 */
interface PenPlaceState {
  kind: 'door' | 'drawer' | 'pegboard' | 'hardware' | 'board'
  cabinetId: string
  id: string
  openDir?: AddDoorOptions['openDir']
  glass?: boolean
  nameIndex?: number
  /** 待放置（延迟创建）：还未加入 project；点击柜内格子时才真正创建并按格子适配，Esc 取消不留下部件 */
  pending?: boolean
  /** 待放置参数化抽屉 / 五金的型号 */
  productId?: string
  /** 待放置基础五金的类型 */
  hardwareType?: Hardware['type']
  /** 强制安装（忽略适配提示） */
  force?: boolean
}

/** 进入「待放置」的组件规格：选组件后不立即放入柜体，点柜内空格/格子时才创建并按格适配 */
export interface PendingPlaceSpec {
  kind: 'door' | 'drawer' | 'pegboard' | 'hardware' | 'board'
  openDir?: AddDoorOptions['openDir']
  glass?: boolean
  productId?: string
  hardwareType?: Hardware['type']
  force?: boolean
}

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
  /** 是否一键隐藏全部文字说明 / 标注 */
  annotationsHidden: boolean
  history: Project[]
  future: Project[]
  saving: boolean
  toast: string | null
  /** 删除弹窗是否打开：可选择删除部分结构或整个柜体 */
  deleteOpen: boolean
  /** 异形轮廓编辑器是否打开 */
  outlineOpen: boolean
  setOutlineOpen: (open: boolean) => void
  /** 板件笔触编辑：当前打开的柜体与板件 */
  boardCut: { cabinetId: string; panelId: string } | null
  openBoardCut: (cabinetId: string, panelId: string) => void
  closeBoardCut: () => void
  /** 自由画柜（画线成柜）工作台是否打开 */
  sketchOpen: boolean
  /** 正在重新编辑的画柜柜体 id；为空表示新建画柜 */
  sketchCabinetId: string | null
  openSketch: (cabinetId?: string | null) => void
  closeSketch: () => void
  /** 提交画柜结果：同 id 替换旧柜体，否则追加；选中新柜体并回到 3D 视图 */
  commitSketch: (cabinet: Cabinet) => void
  /** 手绘结构工坊（笔触画金属置衣区 / 猫爬架）是否打开 */
  drawnOpen: boolean
  /** 正在重新编辑的手绘结构柜体 id；为空表示新建 */
  drawnCabinetId: string | null
  /** 请求三维相机聚焦到指定柜体（生成手绘结构后自动对准成品） */
  cameraFocus: { id: string; nonce: number } | null
  openDrawn: (cabinetId?: string | null) => void
  closeDrawn: () => void
  /** 快速编辑弹窗：普通柜体（非自由画柜/手绘结构/异形）的 id */
  cabinetQuick: string | null
  /** 双击柜体打开对应的编辑器：画柜→画柜工坊；手绘→手绘工坊；异形→轮廓编辑器；普通柜→尺寸形状快速编辑 */
  openCabinetEditor: (cabinetId: string) => void
  closeCabinetQuick: () => void
  /** 提交手绘结构：同 id 更新手绘柜体，否则新建并自动匹配五金；选中并回到 3D */
  commitDrawn: (input: { cabinetId?: string | null; drawn: DrawnStructure; name?: string }) => string | null
  /** 选择目标：part=点击选部件，whole=点击选整个柜体（改色/删除/切割等作用于整柜） */
  selectScope: SelectScope
  /** 加板工具添加的板件类型 */
  addKind: AddBoardKind
  /** 最近一次五金适配检查结果（不满足条件时用于弹窗说明原因） */
  fitResult: FitResult | null
  /** 笔触放置中的组件（为空表示未开启）；点视图位置即按该处分块适配放置，Esc / 切工具 / 切视图结束 */
  penPlace: PenPlaceState | null
  /** 按笔触点放置组件：传入柜体局部坐标，自动找落点分块并适配尺寸 */
  placePenAt: (cabinetId: string, x: number, y: number) => boolean
  /** 进入待放置（延迟创建）：选组件后先不放入柜体，点柜内空格/格子时才真正创建并按格子大小适配；Esc 取消不留下部件 */
  beginPlacePending: (cabinetId: string, spec: PendingPlaceSpec) => boolean
  /** 结束笔触放置模式 */
  cancelPenPlace: () => void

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
  addFreeBoard: (kind: AddBoardKind, point?: Vec3, options?: { keepTool?: boolean; size?: Vec3; center?: Vec3; pen?: boolean }) => string
  /** 在柜体内部点按位置加一块层板或竖隔板 */
  addBoardAt: (cabinetId: string, kind: AddBoardKind, point: { x?: number; y?: number }) => Panel | null
  /** 正视图画线分柜：在 y / x 处生成整段层板或竖隔板，把经过的分块分开；返回生成块数 */
  divideCabinet: (cabinetId: string, dir: 'h' | 'v', coord: number, span?: [number, number]) => number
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
  toggleAnnotationsHidden: () => void

  updatePanel: (cabinetId: string, id: string, patch: Partial<Panel>) => void
  addPanel: (cabinetId: string) => void
  removePanel: (cabinetId: string, id: string) => void
  updateDoor: (cabinetId: string, id: string, patch: Partial<Door>) => void
  toggleDoor: (cabinetId: string, id: string) => void
  updateDrawer: (cabinetId: string, id: string, patch: Partial<Drawer>) => void
  toggleDrawer: (cabinetId: string, id: string) => void
  /** 组件库：按柜体空余分块自动适配添加一扇门（左开/右开/上翻/下翻/推拉，可玻璃） */
  addDoor: (cabinetId: string, opts: AddDoorOptions, blockIndex?: number) => void
  /** 组件库：按柜体空余分块自动适配添加一个抽屉（面板 + 箱体板件） */
  addDrawer: (cabinetId: string, blockIndex?: number) => void
  /** 组件库：按柜体空余分块自动适配添加一块带阵列圆孔的洞洞板 */
  addPegboard: (cabinetId: string, blockIndex?: number) => void
  addHardware: (cabinetId: string, type: Hardware['type']) => void
  updateHardware: (cabinetId: string, id: string, patch: Partial<Hardware>) => void
  removeHardware: (cabinetId: string, id: string) => void
  /**
   * 安装参数化五金产品：先做适配检查（柜宽/深/高、安装净空、隔板/门板/抽屉冲突、活动范围碰撞）。
   * 有错误时默认拒绝安装并把原因写入 fitResult / toast；force=true 时强制安装并保留提示。
   * 抽屉类产品会生成真实 Drawer；水槽/拉篮等生成带 productId 的 Hardware 实例。
   */
  addHardwareProduct: (cabinetId: string, productId: string, options?: { force?: boolean }) => { ok: boolean; id?: string; kind?: 'hardware' | 'drawer'; fit?: FitResult }
  /** 新增 / 复制 / 修改 / 删除五金产品定义（修改后自动同步已安装实例的尺寸与饰面） */
  addHardwareProductDef: (product: HardwareProduct) => { ok: boolean; errors?: string[] }
  updateHardwareProductDef: (id: string, patch: Partial<HardwareProduct>) => { ok: boolean; errors?: string[] }
  removeHardwareProductDef: (id: string) => void
  duplicateHardwareProductDef: (id: string) => string | null
  importHardwareProducts: (json: string) => boolean
  exportHardwareProducts: () => string
  resetHardwareProducts: () => void
  /** 拉出 / 收回（旋转类为旋转 / 复位）；抽屉与五金通用 */
  toggleHardwareOpen: (cabinetId: string, kind: 'hardware' | 'drawer', id: string) => void
  /** 按开启比例 0..1 设置开合（滑块用） */
  setHardwareOpen: (cabinetId: string, kind: 'hardware' | 'drawer', id: string, ratio: number) => void
  clearFitResult: () => void

  /** 添加文字说明；不传 target 时为独立标注，传 target 时关联柜体或指定部件 */
  addAnnotation: (cabinetId: string, options?: { text?: string; target?: AnnotationTarget }) => void
  updateAnnotation: (cabinetId: string, id: string, patch: Partial<Annotation>) => void
  removeAnnotation: (cabinetId: string, id: string) => void

  setSettings: (patch: Partial<Project['settings']>) => void
  /** 更新专业生产配置（板材/封边/孔位/连接/余量/排版）；不重算柜体几何 */
  updateProduction: (patch: Partial<ProductionSettings>) => void
  /** 门板覆盖方式：设置到整工程（或指定柜体），并重算受影响门板尺寸与铰链数量 */
  setDoorCover: (cover: DoorCover, cabinetId?: string) => void
  addBoard: (board: BoardSpec) => void
  updateBoard: (id: string, patch: Partial<BoardSpec>) => void
  removeBoard: (id: string) => void
  addEdgeBand: (band: EdgeBandSpec) => void
  updateEdgeBand: (id: string, patch: Partial<EdgeBandSpec>) => void
  removeEdgeBand: (id: string) => void
  /** 孔位编辑器：新增自定义加工特征 */
  addFeature: (panelId: string, feature: Omit<MachiningFeature, 'id' | 'panelId' | 'custom'>) => string
  /** 孔位编辑器：修改特征（规则生成的特征写入覆盖，自定义特征直接修改） */
  updateFeature: (panelId: string, featureId: string, patch: Partial<MachiningFeature>) => void
  /** 孔位编辑器：删除特征（规则生成的特征停用，自定义特征移除） */
  removeFeature: (panelId: string, featureId: string) => void
  /** 恢复某板件被停用/修改的规则特征并清空自定义特征 */
  resetFeatures: (panelId: string) => void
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
let toastShownAt = 0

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

/** 兼容旧版本工程（无 annotations / 五金产品库字段） */
function normalizeProject(p: Project): Project {
  const hardwareProducts = normalizeHardwareProducts(p.hardwareProducts)
  return {
    ...p,
    hardwareProducts,
    production: normalizeProductionSettings(p.production),
    cabinets: p.cabinets.map((c) => {
      const base = { ...c, hardware: c.hardware ?? [] }
      return {
        ...base,
        annotations: normalizeAnnotations(c),
        removedIds: c.removedIds ?? [],
        // 旧版手动添加的基础五金：自动升级为参数化产品模型（结构生成的五金保持不变）
        hardware: upgradeCabinetHardware(base, hardwareProducts),
      }
    }),
  }
}

/** 自动生成的部件 id 以柜体 id 开头；用户手动添加的部件是随机 id */
function isGeneratedPartId(cabinetId: string, id: string): boolean {
  return id.startsWith(`${cabinetId}-`)
}

/** 自由画柜 / 手绘结构柜体：尺寸变化时按比例缩放草图/笔触布局并重建真实板件与五金（保留手动五金与备注） */
function resizeSpecialCabinet(c: Cabinet, dims: { width?: number; height?: number; depth?: number; position?: Vec3 }): Cabinet {
  const w = Math.max(300, Math.round(dims.width ?? c.width))
  const h = Math.max(300, Math.round(dims.height ?? c.height))
  const d = Math.max(150, Math.round(dims.depth ?? c.depth))
  const position = [...(dims.position ?? c.position)] as Vec3
  if (c.sketch) {
    const scaled = scaleSketchLayout(c.sketch, w, h, d)
    const nb = buildSketchCabinet(scaled, { id: c.id, name: c.name, position })
    const manualHw = c.hardware.filter((hw) => !hw.id.startsWith(`${c.id}-hw-`) && !hw.id.startsWith(`${c.id}-gen-`))
    // 组件库添加 / 板件切割产生的手动门、抽屉、板件（id 不以柜体 id 开头）：随整柜缩放按比例换算位置尺寸并保留
    const rx = c.width > 0 ? w / c.width : 1
    const ry = c.height > 0 ? h / c.height : 1
    const rz = c.depth > 0 ? d / c.depth : 1
    const sc = (v: number, k: number) => Math.max(1, Math.round(v * k * 10) / 10)
    const manualPanels = c.panels.filter((x) => !x.id.startsWith(`${c.id}-`)).map((x) => ({
      ...x,
      size: [sc(x.size[0], rx), sc(x.size[1], ry), sc(x.size[2], rz)] as Vec3,
      position: [sc(x.position[0], rx), sc(x.position[1], ry), sc(x.position[2], rz)] as Vec3,
    }))
    const manualDoors = c.doors.filter((x) => !x.id.startsWith(`${c.id}-door`)).map((x) => ({
      ...x,
      size: [sc(x.size[0], rx), sc(x.size[1], ry), x.size[2]] as Vec3,
      position: [sc(x.position[0], rx), sc(x.position[1], ry), sc(x.position[2], rz)] as Vec3,
    }))
    const manualDrawers = c.drawers.filter((x) => !x.id.startsWith(`${c.id}-drawer`)).map((x) => ({
      ...x,
      size: [sc(x.size[0], rx), sc(x.size[1], ry), sc(x.size[2], rz)] as Vec3,
      position: [sc(x.position[0], rx), sc(x.position[1], ry), sc(x.position[2], rz)] as Vec3,
    }))
    const next: Cabinet = {
      ...c,
      ...nb,
      position,
      panels: [...nb.panels, ...manualPanels],
      doors: [...nb.doors, ...manualDoors],
      drawers: [...nb.drawers, ...manualDrawers],
      hardware: [...nb.hardware, ...manualHw.filter((hw) => !nb.hardware.some((x) => x.id === hw.id))],
      structure: c.structure,
      annotations: c.annotations,
      removedIds: [],
    }
    return calculateCabinet(next)
  }
  if (c.drawn) {
    const drawn = scaleDrawn(c.drawn, w, h, d)
    const next: Cabinet = {
      ...c,
      width: w,
      height: h,
      depth: d,
      position,
      drawn,
      outline: [[0, 0], [w, 0], [w, d], [0, d]],
    }
    return calculateCabinet(next)
  }
  return calculateCabinet({ ...c, width: w, height: h, depth: d, position })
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
  annotationsHidden: false,
  history: [],
  future: [],
  saving: false,
  toast: null,
  deleteOpen: false,
  outlineOpen: false,
  boardCut: null,
  sketchOpen: false,
  sketchCabinetId: null,
  drawnOpen: false,
  drawnCabinetId: null,
  cabinetQuick: null,
  cameraFocus: null,
  selectScope: 'part',
  addKind: 'shelf',
  fitResult: null,
  penPlace: null,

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
      project.production = normalized.production
      project.hardwareProducts = normalized.hardwareProducts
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
    if (copy.drawn) copy.hardware = calculateCabinet(copy).hardware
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
        // 自由画柜 / 手绘结构柜体：改宽高深时按比例缩放草图/笔触并重建真实板件与五金
        if (recalc && (c.sketch || c.drawn) && ('width' in patch || 'height' in patch || 'depth' in patch)) {
          const resized = resizeSpecialCabinet(c, { width: next.width, height: next.height, depth: next.depth, position: next.position })
          return {
            ...next,
            ...resized,
            name: next.name,
            materialId: next.materialId,
            structure: next.structure,
            annotations: next.annotations,
            rotationY: next.rotationY,
            visible: next.visible,
            locked: next.locked,
            removedIds: next.removedIds === c.removedIds ? resized.removedIds : next.removedIds,
          }
        }
        return recalc ? calculateCabinet(next) : next
      }),
    }), { recalc: false })
  },
  selectCabinet: (id) => set({ selectedCabinetId: id, selection: null, penPlace: null }),
  selectPart: (selection) => set((s) => {
    const pk = s.penPlace ? (s.penPlace.kind === 'pegboard' || s.penPlace.kind === 'board' ? 'panel' : s.penPlace.kind) : null
    // 选中别的部件时结束笔触放置；仍选中同一个被放置组件时保留（便于连续点按换位置）
    return { selection, penPlace: selection && s.penPlace && selection.id === s.penPlace.id && selection.kind === pk ? s.penPlace : null }
  }),
  openDeleteDialog: () => {
    if (!get().project?.cabinets.length) {
      get().showToast('当前工程还没有柜体')
      setTimeout(() => get().showToast(null), 2000)
      return
    }
    set({ deleteOpen: true })
  },
  closeDeleteDialog: () => set({ deleteOpen: false }),
  setOutlineOpen: (open) => set({ outlineOpen: open }),
  openBoardCut: (cabinetId, panelId) => set({ boardCut: { cabinetId, panelId } }),
  closeBoardCut: () => set({ boardCut: null }),
  openSketch: (cabinetId = null) => {
    if (!get().project) get().newProject('自由画柜')
    set({ sketchOpen: true, sketchCabinetId: cabinetId ?? null })
  },
  openDrawn: (cabinetId = null) => {
    if (!get().project) get().newProject('手绘结构')
    set({ drawnOpen: true, drawnCabinetId: cabinetId ?? null })
  },
  closeDrawn: () => set({ drawnOpen: false, drawnCabinetId: null }),
  closeCabinetQuick: () => set({ cabinetQuick: null }),
  openCabinetEditor: (cabinetId) => {
    const s = get()
    const cab = s.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    set({ selectedCabinetId: cabinetId })
    if (cab.freeform) {
      set({ selection: null, selectScope: 'part' })
      s.showToast('自由拼装区：双击单块板件可编辑形状 / 改尺寸；点选板件后拖蓝色圆点可改宽 / 高 / 厚')
      setTimeout(() => get().showToast(null), 2800)
      return
    }
    if (cab.sketch) { set({ sketchOpen: true, sketchCabinetId: cabinetId, selection: null }); return }
    if (cab.drawn) { set({ drawnOpen: true, drawnCabinetId: cabinetId, selection: null }); return }
    if (cab.shape === 'custom' || cab.outlineDir || (cab.outline?.length ?? 0) > 4 || cab.contour) {
      set({ outlineOpen: true, selection: null })
      return
    }
    set({ cabinetQuick: cabinetId, selection: null, selectScope: 'whole' })
  },
  commitDrawn: ({ cabinetId, drawn, name }) => {
    const state = get()
    const project = state.project
    if (!project) return null
    const existing = cabinetId ? project.cabinets.find((c) => c.id === cabinetId && c.drawn) : undefined
    const label = drawn.mode === 'metal' ? '金属置衣架' : '猫爬架'
    if (existing) {
      mutate(get, set, (p) => ({
        ...p,
        cabinets: p.cabinets.map((c) => {
          if (c.id !== existing.id) return c
          const next: Cabinet = {
            ...c,
            ...(name?.trim() ? { name: name.trim() } : {}),
            width: drawn.width,
            height: drawn.height,
            depth: drawn.depth,
            outline: [[0, 0], [drawn.width, 0], [drawn.width, drawn.depth], [0, drawn.depth]],
            contour: undefined,
            drawn,
            // 重新提交手绘结构时恢复被删除的自动件，但保留手动拖动/改尺寸的结果（customized）
            removedIds: (c.removedIds ?? []).filter((id) => !id.startsWith(`${c.id}-drawn-`)),
          }
          return calculateCabinet(next)
        }),
      }), { recalc: false })
      const cab = get().project?.cabinets.find((c) => c.id === existing.id)
      const gen = cab ? cab.hardware.filter((h) => h.id.startsWith(`${cab.id}-drawn-`)).length : 0
      set({ drawnOpen: false, drawnCabinetId: null, selectedCabinetId: existing.id, selection: null, view: '3d', cameraFocus: { id: existing.id, nonce: Date.now() } })
      get().showToast(`已更新手绘${label}「${cab?.name ?? ''}」：${drawn.units.length} 个笔触部件 · 自动匹配共 ${gen} 个组件`)
      setTimeout(() => get().showToast(null), 3000)
      return existing.id
    }
    const cat = CATALOG.find((c) => c.category === (drawn.mode === 'metal' ? 'metalWardrobe' : 'catTree'))
    if (!cat) return null
    const base = createCabinet(cat, project.settings)
    const prefix = drawn.mode === 'metal' ? '手绘金属置衣架' : '手绘猫爬架'
    const same = project.cabinets.filter((c) => c.name.startsWith(prefix)).length
    const nextX = project.cabinets.reduce((m, c) => Math.max(m, c.position[0] + c.width), 0)
    let cab: Cabinet = {
      ...base,
      name: name?.trim() || `${prefix} ${same + 1}`,
      width: drawn.width,
      height: drawn.height,
      depth: drawn.depth,
      position: [nextX > 0 ? nextX + 500 : 0, 0, 0],
      outline: [[0, 0], [drawn.width, 0], [drawn.width, drawn.depth], [0, drawn.depth]],
      contour: undefined,
      panels: [],
      doors: [],
      drawers: [],
      hardware: [],
      annotations: [],
      removedIds: [],
      materialId: drawn.mode === 'metal' ? 'gray' : 'lightWood',
      drawn,
    }
    cab = calculateCabinet(cab)
    mutate(get, set, (p) => ({ ...p, cabinets: [...p.cabinets, cab] }), { recalc: false })
    const gen = cab.hardware.filter((h) => h.id.startsWith(`${cab.id}-drawn-`)).length
    set({ drawnOpen: false, drawnCabinetId: null, selectedCabinetId: cab.id, selection: null, view: '3d', cameraFocus: { id: cab.id, nonce: Date.now() } })
    get().showToast(`已生成「${cab.name}」：${drawn.units.length} 个笔触部件 · 自动匹配共 ${gen} 个组件，可点选拖动/改尺寸继续编辑`)
    setTimeout(() => get().showToast(null), 3600)
    return cab.id
  },
  closeSketch: () => set({ sketchOpen: false, sketchCabinetId: null }),
  commitSketch: (cabinet) => {
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.some((c) => c.id === cabinet.id)
        ? p.cabinets.map((c) => (c.id === cabinet.id ? cabinet : c))
        : [...p.cabinets, cabinet],
    }), { recalc: false })
    const count = cabinet.sketch ? sketchView(cabinet.sketch).length : 0
    set({ sketchOpen: false, sketchCabinetId: null, selectedCabinetId: cabinet.id, selection: null, view: '3d' })
    get().showToast(`已生成「${cabinet.name}」：${count} 个分区 · ${cabinet.doors.length} 扇门板 · ${cabinet.drawers.length} 个抽屉 · ${cabinet.panels.length} 块板件`)
    setTimeout(() => get().showToast(null), 3600)
  },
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
      // 笔触尺寸加板：按拖动笔触长度 / 矩形自定义板件尺寸与中心（长多少就是多少）
      if (options.size) board.size = [...options.size] as Vec3
      if (options.center) board.position = [...options.center] as Vec3
      if (options.size || options.center) board.customized = true
      return { ...p, cabinets: cabinets.map((c) => (c.id === ff!.id ? { ...c, panels: [...c.panels, board] } : c)) }
    }, { recalc: false })
    const patch: Partial<StudioState> = { selectedCabinetId: freeId }
    patch.selection = state.selectScope === 'part' ? { kind: 'panel', id } : null
    if (!options.keepTool) patch.tool = 'select'
    if (options.pen) patch.penPlace = { kind: 'board', cabinetId: freeId, id }
    set(patch)
    const label = kind === 'board' ? '背景板' : kind === 'wall' ? '模拟墙' : kind === 'divider' ? '自由竖板' : '自由层板'
    get().showToast(options.size
      ? `已按笔触生成「${label}」${Math.round(options.size[0])}×${Math.round(options.size[1])}×${Math.round(options.size[2])}mm（继续点可按笔触换位置，拖手柄调大小）`
      : options.pen
        ? `已添加「${label}」：点击画布上的位置按笔触放置（Esc 结束）`
        : `已添加「${label}」，拖手柄调大小，用「移动」摆到任意位置`)
    setTimeout(() => get().showToast(null), 2800)
    return id
  },
  addBoardAt: (cabinetId, kind, point) => {
    const state = get()
    const project = state.project
    const cab = project?.cabinets.find((c) => c.id === cabinetId)
    if (!project || !cab) return null
    if (cab.freeform) return null
    const id = uid()
    const boardKind = kind === 'board' || kind === 'wall' ? 'shelf' : kind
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
  divideCabinet: (cabinetId, dir, coord, span) => {
    const st = get()
    const project = st.project
    const cab = project?.cabinets.find((c) => c.id === cabinetId)
    if (!project || !cab) return 0
    if (cab.freeform) {
      st.showToast('自由拼装区没有整柜分隔：请用「加板」自由放层板 / 隔板')
      setTimeout(() => get().showToast(null), 2600)
      return 0
    }
    if (cab.sketch) {
      st.showToast('画柜成品请在「自由画柜」里继续划线分隔')
      setTimeout(() => get().showToast(null), 2600)
      return 0
    }
    if (cab.drawn) {
      st.showToast('手绘结构请回到手绘工坊修改')
      setTimeout(() => get().showToast(null), 2600)
      return 0
    }
    const boards = createCompartmentBoards(cab, dir, coord, uid, { snap: project.settings.snap, span })
    if (!boards.length) {
      st.showToast('这条线没有穿过可分块的格子（离柜边 / 已有板件太近），换个位置画')
      setTimeout(() => get().showToast(null), 3000)
      return 0
    }
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId ? { ...c, panels: [...c.panels, ...boards] } : c)),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id: boards[0].id }, penPlace: null })
    get().showToast(`已画线分隔：生成 ${boards.length} 块${dir === 'h' ? '层板' : '竖隔板'}，柜子已分为独立分块；按 Ctrl+Z 可撤销`)
    setTimeout(() => get().showToast(null), 3000)
    return boards.length
  },
  beginPlacePending: (cabinetId, spec) => {
    const st = get()
    const cab = st.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return false
    if (cab.freeform) {
      st.showToast('自由拼装区没有柜体格子：直接添加后可拖动摆放')
      setTimeout(() => get().showToast(null), 2400)
      return false
    }
    let productName = ''
    if (spec.productId) {
      const product = findHardwareProduct(st.project?.hardwareProducts, spec.productId)
      if (!product) {
        st.showToast('未找到该产品型号，请到「五金库」检查')
        setTimeout(() => get().showToast(null), 2800)
        return false
      }
      productName = product.name
    }
    const id = uid()
    const pp: PenPlaceState = {
      kind: spec.kind,
      cabinetId,
      id,
      pending: true,
      ...(spec.openDir ? { openDir: spec.openDir } : {}),
      ...(spec.glass !== undefined ? { glass: spec.glass } : {}),
      ...(spec.productId ? { productId: spec.productId } : {}),
      ...(spec.hardwareType ? { hardwareType: spec.hardwareType } : {}),
      ...(spec.force ? { force: true } : {}),
      ...(spec.kind === 'door' ? { nameIndex: cab.doors.length + 1 } : {}),
      ...(spec.kind === 'drawer' ? { nameIndex: cab.drawers.length + 1 } : {}),
    }
    const label = productName || (spec.kind === 'door' ? '门板' : spec.kind === 'drawer' ? '抽屉' : spec.kind === 'pegboard' ? '洞洞板' : spec.kind === 'board' ? '自定义板件' : '五金')
    set({ selectedCabinetId: cabinetId, selection: null, penPlace: pp, fitResult: null })
    const hint = spec.kind === 'door'
      ? '点柜内的空格/格子就按格子大小自动适配放置'
      : spec.kind === 'drawer'
        ? '点柜内的空格/格子就按格子大小自动适配放置（内部隔板围成的格子也能识别）'
        : spec.kind === 'pegboard'
          ? '点柜内的空格/格子就按格子大小自动适配放置'
          : spec.kind === 'board'
            ? '点柜内的空格/格子就按格子宽度自动适配放置'
            : '点柜内的空格/格子就按格子位置与大小自动适配放置'
    st.showToast(`待放置「${label}」尚未加入柜体：${hint}；放好后可拖手柄改大小、拖动挪位置，Esc 取消`)
    setTimeout(() => get().showToast(null), 3600)
    return true
  },
  placePenAt: (cabinetId, x, y) => {
    const st = get()
    const pp = st.penPlace
    const project = st.project
    if (!pp || !project) return false
    const cab = project.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return false
    // 放置成功后清除「待放置」标记（之后可继续点按换格子，部件已存在）
    const placedPen = (): PenPlaceState => {
      const n: PenPlaceState = { ...pp, cabinetId }
      delete n.pending
      delete n.productId
      delete n.hardwareType
      delete n.force
      return n
    }
    if (pp.kind === 'board' || pp.kind === 'hardware') {
      const clampC = (v: number, half: number, max: number) => Math.round(Math.min(Math.max(v, half), Math.max(half, max - half)))
      if (cab.freeform) {
        // 自由拼装区没有柜格：按点击位置居中并夹在自由区范围内
        if (pp.kind === 'board') {
          const p = cab.panels.find((q) => q.id === pp.id)
          if (!p) { set({ penPlace: null }); return false }
          const px = clampC(x, p.size[0] / 2, FREEFORM_SIZE)
          const py = clampC(y, p.size[1] / 2, FREEFORM_SIZE)
          mutate(get, set, (pj) => ({
            ...pj,
            cabinets: pj.cabinets.map((c) => (c.id === cabinetId
              ? { ...c, panels: c.panels.map((q) => (q.id === pp.id ? { ...q, position: [px, py, q.position[2]] as Vec3, customized: true } : q)) }
              : c)),
          }), { recalc: false })
          set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id: pp.id }, penPlace: placedPen() })
          st.showToast(`笔触放置：${p.name} 已移到点击位置（${px}，${py}）；继续点可换位置，Esc 结束`)
          setTimeout(() => get().showToast(null), 2800)
          return true
        }
        const hw = cab.hardware.find((q) => q.id === pp.id)
        if (!hw) { set({ penPlace: null }); return false }
        const px = clampC(x, hw.size[0] / 2, FREEFORM_SIZE)
        const py = clampC(y, hw.size[1] / 2, FREEFORM_SIZE)
        mutate(get, set, (pj) => ({
          ...pj,
          cabinets: pj.cabinets.map((c) => (c.id === cabinetId
            ? { ...c, hardware: c.hardware.map((q) => (q.id === pp.id ? { ...q, position: [px, py, q.position[2]] as Vec3, customized: true } : q)) }
            : c)),
        }), { recalc: false })
        set({ selectedCabinetId: cabinetId, selection: { kind: 'hardware', id: pp.id }, penPlace: placedPen() })
        st.showToast(`笔触放置：${hw.name} 已移到点击位置（${px}，${py}）；继续点可换位置，Esc 结束`)
        setTimeout(() => get().showToast(null), 2800)
        return true
      }
      const block = blockAtPoint(cabinetBlocks(cab), x, y)
      if (!block) {
        st.showToast('点击位置不在柜体格子上，请点在柜体内部的格子里')
        setTimeout(() => get().showToast(null), 2600)
        return false
      }
      const bcx = (block.x0 + block.x1) / 2
      if (pp.kind === 'board') {
        const p = cab.panels.find((q) => q.id === pp.id)
        const pendingBoard = !p && !!pp.pending
        if (!p && !pendingBoard) { set({ penPlace: null }); return false }
        // 自定义板件按点击处格子适配：宽度铺满该格（可再拖手柄调宽），放在点击高度（夹在格子内），厚度 / 深度尽量保留
        const T = Math.max(6, p ? p.size[1] : (cab.boardThickness || 18))
        const w = Math.max(60, Math.round(block.w * 10) / 10)
        const maxDepth = Math.max(60, cab.depth - 2 * (cab.boardThickness || 18) - (cab.backThickness ?? 9))
        const depth = Math.max(60, Math.min(p ? p.size[2] : maxDepth, maxDepth))
        const py = Math.round(Math.max(block.y0 + T / 2, Math.min(block.y1 - T / 2, y)))
        const px = Math.round(bcx * 10) / 10
        const pname = p?.name ?? '自定义板件'
        mutate(get, set, (pj) => ({
          ...pj,
          cabinets: pj.cabinets.map((c) => {
            if (c.id !== cabinetId) return c
            if (pendingBoard) {
              const np: Panel = {
                id: pp.id, kind: 'fixedShelf', name: pname, size: [w, T, depth] as Vec3,
                position: [px, py, c.depth / 2] as Vec3, rotation: [0, 0, 0] as Vec3,
                thickness: T, materialId: c.materialId, visible: true, locked: false, customized: true,
              }
              return { ...c, panels: [...c.panels, np] }
            }
            return { ...c, panels: c.panels.map((q) => (q.id === pp.id ? { ...q, size: [w, T, depth] as Vec3, position: [px, py, q.position[2]] as Vec3, customized: true } : q)) }
          }),
        }), { recalc: false })
        set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id: pp.id }, penPlace: placedPen() })
        st.showToast(`${pendingBoard ? '已放置' : '笔触放置'}：${pname} 已按格子 ${Math.round(block.w)}×${Math.round(block.h)}mm 适配为 ${w}×${T}×${depth}mm（放在点击高度；继续点可换格子，拖蓝色手柄可改大小，Esc 结束）`)
        setTimeout(() => get().showToast(null), 3200)
        return true
      }
      let hw = cab.hardware.find((q) => q.id === pp.id)
      let pendingHw: Hardware | undefined
      let legacyRemove: Set<string> | undefined
      if (!hw && pp.pending) {
        // 待放置：首次点击才真正创建五金（参数化产品按型号构建、基础五金按类型创建），随后按点击处格子适配
        const pid = pp.hardwareType ? legacyProductId(pp.hardwareType) : pp.productId
        const product = pid ? findHardwareProduct(project.hardwareProducts, pid) : undefined
        // 与 addHardwareProduct 一致：同型号旧版基础五金待升级，不参与碰撞校验
        const compatLegacy = product && pp.hardwareType ? (LEGACY_TYPES_FOR_PRODUCT[product.id] ?? []) : []
        const legacyIds = compatLegacy.length ? cab.hardware.filter((h) => !h.productId && compatLegacy.includes(h.type)).map((h) => h.id) : []
        const fitCtx = { hardware: legacyIds.length ? cab.hardware.filter((h) => !legacyIds.includes(h.id)) : cab.hardware, drawers: cab.drawers, panels: cab.panels, doors: cab.doors }
        if (product) {
          const fit = checkHardwareFit(product, cab, fitCtx)
          if (!fit.placement || (!fit.ok && !pp.force)) {
            const msg = `无法放置「${product.name}」：${fit.errors.map((e) => e.message).join('；')}`
            set({ fitResult: fit, penPlace: null })
            st.showToast(msg)
            setTimeout(() => get().showToast(null), 6000)
            return false
          }
          pendingHw = buildHardwareInstance(product, fit.placement, pp.id)
          if (pp.hardwareType && legacyIds.length) legacyRemove = new Set(legacyIds)
        } else if (pp.hardwareType) {
          pendingHw = createHardware(pp.hardwareType, cab)
          pendingHw.id = pp.id
        }
        hw = pendingHw
      }
      if (!hw) { set({ penPlace: null }); return false }
      // 五金按点击处格子适配：衣通 / 灯带 / 踢脚线 / 毛巾杆 / 挂钩条 这类通长件长度铺满该格宽度；其余件按点击位置夹在格子内
      const stretchable = ['hangerRod', 'ledStrip', 'toeKickLine', 'towelBar', 'hookRail'].includes(hw.type)
      const size = [...hw.size] as Vec3
      if (stretchable) size[0] = Math.max(60, Math.round(block.w * 10) / 10)
      const px = stretchable
        ? Math.round(bcx * 10) / 10
        : Math.round(Math.min(Math.max(x, block.x0 + size[0] / 2), Math.max(block.x0 + size[0] / 2, block.x1 - size[0] / 2)) * 10) / 10
      const py = Math.round(Math.min(Math.max(y, block.y0 + size[1] / 2), Math.max(block.y0 + size[1] / 2, block.y1 - size[1] / 2)) * 10) / 10
      const pz = hw.position[2]
      mutate(get, set, (pj) => ({
        ...pj,
        cabinets: pj.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          if (pendingHw) {
            const kept = legacyRemove ? c.hardware.filter((q) => !legacyRemove!.has(q.id)) : c.hardware
            return { ...c, hardware: [...kept, { ...pendingHw!, size, position: [px, py, pz] as Vec3, customized: true }] }
          }
          return { ...c, hardware: c.hardware.map((q) => (q.id === pp.id ? { ...q, size, position: [px, py, q.position[2]] as Vec3, customized: true } : q)) }
        }),
      }), { recalc: false })
      set({ selectedCabinetId: cabinetId, selection: { kind: 'hardware', id: pp.id }, penPlace: placedPen() })
      st.showToast(`${pendingHw ? '已放置' : '笔触放置'}：${hw.name} 已按格子 ${Math.round(block.w)}×${Math.round(block.h)}mm 适配放在（${px}，${py}）${stretchable ? `，长度 ${Math.round(size[0])}mm` : ''}（继续点可换格子，Esc 结束）`)
      setTimeout(() => get().showToast(null), 3000)
      return true
    }
    if (cab.freeform) {
      st.showToast('请点击普通柜体 / 画柜成品内部的位置（自由拼装区没有分块，可先用「加板」拼装）')
      setTimeout(() => get().showToast(null), 2800)
      return false
    }
    const block = blockAtPoint(cabinetBlocks(cab), x, y)
    if (!block) {
      st.showToast('点击位置离柜体太远，请点在柜体内要放置的分块上')
      setTimeout(() => get().showToast(null), 2600)
      return false
    }
    const cover = coveringParts(cab, block)
    const isGen = (id: string) => id.startsWith(`${cabinetId}-`)
    if (pp.kind === 'door') {
      const old = cab.doors.find((d) => d.id === pp.id)
      const opts: AddDoorOptions = { openDir: pp.openDir ?? old?.openDir ?? 'left', glass: pp.glass ?? old?.glass }
      const nextDoor = makeAddedDoor(cab, block, opts, pp.id, pp.nameIndex ?? cab.doors.length + 1)
      if (old) { nextDoor.name = old.name; nextDoor.isOpen = old.isOpen }
      const rmDoors = new Set(cover.doorIds.filter((id) => id !== pp.id))
      const rmDrawers = new Set(cover.drawerIds.filter((id) => id !== pp.id))
      const rmPanels = new Set(cab.panels.filter((p) => p.groupId && rmDrawers.has(p.groupId)).map((p) => p.id))
      mutate(get, set, (p) => ({
        ...p,
        cabinets: p.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          return {
            ...c,
            doors: [...c.doors.filter((d) => d.id !== pp.id && !rmDoors.has(d.id)), nextDoor],
            drawers: c.drawers.filter((d) => !rmDrawers.has(d.id)),
            panels: c.panels.filter((p2) => !rmPanels.has(p2.id)),
            removedIds: Array.from(new Set([...(c.removedIds ?? []), ...[...rmDoors, ...rmDrawers].filter(isGen)])),
          }
        }),
      }), { recalc: false })
      set({ selectedCabinetId: cabinetId, selection: { kind: 'door', id: pp.id }, penPlace: placedPen() })
      st.showToast(`笔触放置：${nextDoor.name} 已按分块 ${Math.round(block.w)}×${Math.round(block.h)}mm 适配为 ${Math.round(nextDoor.size[0])}×${Math.round(nextDoor.size[1])}mm（继续点可换格子/位置，Esc 结束）`)
      setTimeout(() => get().showToast(null), 3000)
      return true
    }
    if (pp.kind === 'drawer') {
      const old = cab.drawers.find((d) => d.id === pp.id)
      const gen = makeAddedDrawer(cab, block, pp.id, pp.nameIndex ?? cab.drawers.length + 1)
      const pendingProduct = !old && pp.productId ? findHardwareProduct(project.hardwareProducts, pp.productId) : undefined
      const isProduct = !!old?.productId || !!pendingProduct
      if (old) {
        gen.drawer.name = old.name
        gen.drawer.extension = old.extension
        if (isProduct) {
          // 参数化抽屉产品：按落点分块重算尺寸与位置，但完整保留产品型号与结构参数（侧板/底板/背板厚、间隙、滑轨、软关、饰面）
          gen.drawer.productId = old.productId
          gen.drawer.type = old.type
          gen.drawer.softClose = old.softClose
          gen.drawer.frontThickness = old.frontThickness
          if (old.sideThickness !== undefined) gen.drawer.sideThickness = old.sideThickness
          if (old.bottomThickness !== undefined) gen.drawer.bottomThickness = old.bottomThickness
          if (old.backThickness !== undefined) gen.drawer.backThickness = old.backThickness
          if (old.gap !== undefined) gen.drawer.gap = old.gap
          if (old.slideLength !== undefined) gen.drawer.slideLength = Math.min(old.slideLength, gen.drawer.size[2])
          if (old.color) gen.drawer.color = old.color
        }
      } else if (pendingProduct) {
        // 待放置参数化抽屉产品首次放置：按格子尺寸/位置生成抽盒，同时套用产品型号与结构参数
        const proto = buildDrawerFromProduct(pendingProduct, {
          position: gen.drawer.position, rotation: [0, 0, 0], size: gen.drawer.size,
          drawer: { size: gen.drawer.size, position: gen.drawer.position },
        }, pp.id, cab.materialId)
        gen.drawer.name = pendingProduct.name
        gen.drawer.productId = pendingProduct.id
        gen.drawer.type = proto.type
        gen.drawer.softClose = proto.softClose
        gen.drawer.frontThickness = proto.frontThickness
        if (proto.sideThickness !== undefined) gen.drawer.sideThickness = proto.sideThickness
        if (proto.bottomThickness !== undefined) gen.drawer.bottomThickness = proto.bottomThickness
        if (proto.backThickness !== undefined) gen.drawer.backThickness = proto.backThickness
        if (proto.gap !== undefined) gen.drawer.gap = proto.gap
        if (proto.slideLength !== undefined) gen.drawer.slideLength = Math.min(proto.slideLength, gen.drawer.size[2])
        if (proto.color) gen.drawer.color = proto.color
      }
      const addedPanels = isProduct ? [] : gen.panels
      const rmDoors = new Set(cover.doorIds)
      const rmDrawers = new Set(cover.drawerIds.filter((id) => id !== pp.id))
      const rmPanels = new Set(cab.panels.filter((p) => p.groupId === pp.id || (p.groupId && rmDrawers.has(p.groupId))).map((p) => p.id))
      mutate(get, set, (p) => ({
        ...p,
        cabinets: p.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          return {
            ...c,
            doors: c.doors.filter((d) => !rmDoors.has(d.id)),
            drawers: [...c.drawers.filter((d) => d.id !== pp.id && !rmDrawers.has(d.id)), gen.drawer],
            panels: [...c.panels.filter((p2) => !rmPanels.has(p2.id)), ...addedPanels],
            removedIds: Array.from(new Set([...(c.removedIds ?? []), ...[...rmDoors, ...rmDrawers].filter(isGen)])),
          }
        }),
      }), { recalc: false })
      set({ selectedCabinetId: cabinetId, selection: { kind: 'drawer', id: pp.id }, penPlace: placedPen() })
      const modelNote = isProduct ? '（保留产品型号与结构参数）' : ''
      st.showToast(`笔触放置：${gen.drawer.name} 已按分块 ${Math.round(block.w)}×${Math.round(block.h)}mm 适配为 ${Math.round(gen.drawer.size[0])}×${Math.round(gen.drawer.size[1])}mm${modelNote}（继续点可换格子/位置，Esc 结束）`)
      setTimeout(() => get().showToast(null), 3000)
      return true
    }
    const oldPanel = cab.panels.find((p) => p.id === pp.id)
    const pegName = oldPanel?.name ?? (() => {
      const n = cab.panels.filter((p) => p.name.startsWith('洞洞板')).length + 1
      return n === 1 ? '洞洞板' : `洞洞板 ${n}`
    })()
    const panel = makePegboard(cab, block, pp.id, pegName)
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId
        ? { ...c, panels: [...c.panels.filter((p2) => p2.id !== pp.id), panel] }
        : c)),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id: pp.id }, penPlace: placedPen() })
    st.showToast(`笔触放置：${panel.name} 已按分块 ${Math.round(block.w)}×${Math.round(block.h)}mm 适配为 ${Math.round(panel.size[0])}×${Math.round(panel.size[1])}mm（继续点可换格子/位置，Esc 结束）`)
    setTimeout(() => get().showToast(null), 3000)
    return true
  },
  cancelPenPlace: () => set({ penPlace: null }),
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
        : '切割位置没有落在可切割的板件内部（离板件边缘需 ≥ 30mm；旋转或锁定的板件不能切；门板 / 抽屉箱体不参与切割）')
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
      : `已切割 ${dry.pieces} 块板件，每块一分为二成为独立板件，可分别点选；按 Ctrl+Z 可撤销`)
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
          if (kind === 'drawer') {
            const oldD = c.drawers.find((p) => p.id === id)
            if (!oldD) return c
            const nextD = { ...oldD, ...patch, customized: true }
            // 参数化抽屉自由改尺寸：保留产品型号与结构参数，滑轨长度不超过新抽盒深度
            if (nextD.productId && nextD.slideLength !== undefined) nextD.slideLength = Math.min(nextD.slideLength, nextD.size[2])
            return { ...c, drawers: c.drawers.map((p) => (p.id === id ? nextD : p)), panels: syncDrawerPanels(c, nextD) }
          }
          return { ...c, hardware: c.hardware.map((p) => (p.id === id ? { ...p, ...patch, customized: true } : p)) }
        }),
      },
    }
  }),
  liveResizeCabinet: (id, patch) => set((s) => {
    if (!s.project) return {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => (c.id === id
          ? (c.sketch || c.drawn ? resizeSpecialCabinet(c, patch) : calculateCabinet({ ...c, ...patch }))
          : c)),
      },
    }
  }),
  setView: (view) => set((s) => ({ view, penPlace: s.view === view ? s.penPlace : null })),
  setTool: (tool) => set((s) => ({ tool, penPlace: s.tool === tool ? s.penPlace : null })),
  toggleDoors: () => set({ showDoors: !get().showDoors }),
  toggleWireframe: () => set({ wireframe: !get().wireframe }),
  toggleMeasuring: () => set({ measuring: !get().measuring }),
  toggleAnnotationsHidden: () => set({ annotationsHidden: !get().annotationsHidden }),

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
    if (cab.freeform) { get().addFreeBoard('shelf', [1200, 0, 600], { pen: true }); return }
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
    set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id }, penPlace: { kind: 'board', cabinetId, id } })
    get().showToast('已添加「自定义板件」：点击柜体内的位置按笔触放置（Esc 结束）')
    setTimeout(() => get().showToast(null), 2600)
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
    const st = get()
    const c = st.project?.cabinets.find((x) => x.id === cabinetId)
    const d = c?.drawers.find((x) => x.id === id)
    if (!d) return
    const prod = findHardwareProduct(st.project?.hardwareProducts, d.productId)
    const max = prod ? Math.max(60, prod.motion.range) : Math.max(150, d.size[2] * 0.8)
    st.updateDrawer(cabinetId, id, { extension: d.extension > 0 ? 0 : max })
  },
  addDoor: (cabinetId, opts, blockIndex) => {
    const st = get()
    const cab = st.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    if (cab.freeform) {
      st.showToast('自由拼装区没有柜体分块：请先选中普通柜体 / 画柜成品，再添加门或抽屉')
      setTimeout(() => get().showToast(null), 3000)
      return
    }
    const blocks = cabinetBlocks(cab)
    const target = pickTargetBlock(blocks, 'door', blockIndex)
    if (!target) {
      st.showToast('该柜体没有空余分块可加门：可先删除已有门 / 抽屉，或在画柜里划出新的分区')
      setTimeout(() => get().showToast(null), 3400)
      return
    }
    const door = makeAddedDoor(cab, target, opts, uid(), cab.doors.length + 1)
    // 替换覆盖目标块的旧门（如整柜默认大门），避免两扇门重叠
    const cover = coveringParts(cab, target)
    const coverDoor = new Set(cover.doorIds)
    // 被替换的规则自动门记入 removedIds：之后改尺寸重算也不会再生成整扇默认门与新门重叠
    const addedRemoved = cover.doorIds.filter((x) => x.startsWith(`${cabinetId}-`))
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId ? {
        ...c,
        doors: [...c.doors.filter((d) => !coverDoor.has(d.id)), door],
        removedIds: Array.from(new Set([...(c.removedIds ?? []), ...addedRemoved])),
      } : c)),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'door', id: door.id }, penPlace: { kind: 'door', cabinetId, id: door.id, openDir: opts.openDir, glass: opts.glass, nameIndex: cab.doors.length + 1 } })
    st.showToast(`已添加「${door.name}」：按分块 ${Math.round(target.w)}×${Math.round(target.h)}mm 自动适配为 ${Math.round(door.size[0])}×${Math.round(door.size[1])}mm`)
    setTimeout(() => get().showToast(null), 3400)
  },
  addDrawer: (cabinetId, blockIndex) => {
    const st = get()
    const cab = st.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    if (cab.freeform) {
      st.showToast('自由拼装区没有柜体分块：请先选中普通柜体 / 画柜成品，再添加抽屉')
      setTimeout(() => get().showToast(null), 3000)
      return
    }
    const blocks = cabinetBlocks(cab)
    const target = pickTargetBlock(blocks, 'drawer', blockIndex)
    if (!target) {
      st.showToast('该柜体没有空余分块可加抽屉：可先删除已有门 / 抽屉，或在画柜里划出新的分区')
      setTimeout(() => get().showToast(null), 3400)
      return
    }
    const { drawer, panels } = makeAddedDrawer(cab, target, uid(), cab.drawers.length + 1)
    // 替换覆盖目标块的旧门 / 旧抽屉（含抽屉箱体板件），避免重叠
    const cover = coveringParts(cab, target)
    const coverDoor = new Set(cover.doorIds)
    const coverDrawer = new Set(cover.drawerIds)
    // 被替换的规则自动门 / 抽屉（含抽屉箱体板件）记入 removedIds，重算时不再重复生成
    const addedRemoved = [
      ...cover.doorIds.filter((x) => x.startsWith(`${cabinetId}-`)),
      ...cover.drawerIds.filter((x) => x.startsWith(`${cabinetId}-`)),
      ...cab.panels.filter((x) => x.groupId && coverDrawer.has(x.groupId) && x.id.startsWith(`${cabinetId}-`)).map((x) => x.id),
    ]
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId ? {
        ...c,
        doors: c.doors.filter((d) => !coverDoor.has(d.id)),
        drawers: [...c.drawers.filter((d) => !coverDrawer.has(d.id)), drawer],
        panels: [...c.panels.filter((x) => !(x.groupId && coverDrawer.has(x.groupId))), ...panels],
        removedIds: Array.from(new Set([...(c.removedIds ?? []), ...addedRemoved])),
      } : c)),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'drawer', id: drawer.id }, penPlace: { kind: 'drawer', cabinetId, id: drawer.id, nameIndex: cab.drawers.length + 1 } })
    st.showToast(`已添加「${drawer.name}」：按分块 ${Math.round(target.w)}×${Math.round(target.h)}mm 自动适配为 ${Math.round(drawer.size[0])}×${Math.round(drawer.size[1])}mm（含抽屉面板 / 侧板 / 底板）`)
    setTimeout(() => get().showToast(null), 3400)
  },
  addPegboard: (cabinetId, blockIndex) => {
    const st = get()
    const cab = st.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    if (cab.freeform) {
      st.showToast('洞洞板需要柜体分块：请先选中普通柜体 / 画柜成品；自由拼装区可用「自定义板件」拼装')
      setTimeout(() => get().showToast(null), 3400)
      return
    }
    const blocks = cabinetBlocks(cab)
    const target = pickTargetBlock(blocks, 'pegboard', blockIndex)
    if (!target) {
      st.showToast('该柜体没有空余分块可挂洞洞板：可先删除已有门 / 抽屉，或选中已有柜体分块')
      setTimeout(() => get().showToast(null), 3400)
      return
    }
    const n = cab.panels.filter((p) => p.name.startsWith('洞洞板')).length + 1
    const panel = makePegboard(cab, target, uid(), n === 1 ? '洞洞板' : `洞洞板 ${n}`)
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => (c.id === cabinetId ? { ...c, panels: [...c.panels, panel] } : c)),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'panel', id: panel.id }, penPlace: { kind: 'pegboard', cabinetId, id: panel.id } })
    st.showToast(`已添加「${panel.name}」：按分块 ${Math.round(target.w)}×${Math.round(target.h)}mm 自动适配为 ${Math.round(panel.size[0])}×${Math.round(panel.size[1])}mm（${panel.holes?.length ?? 0} 个阵列圆孔）`)
    setTimeout(() => get().showToast(null), 3400)
  },
  addHardware: (cabinetId, type) => {
    const st = get()
    const c = st.project?.cabinets.find((x) => x.id === cabinetId)
    if (!c) return
    // 有对应参数化产品的基础五金按钮 → 走参数化安装（带适配检查）；没有对应产品的仍按基础五金添加
    const pid = legacyProductId(type)
    if (pid && findHardwareProduct(st.project?.hardwareProducts, pid)) {
      st.addHardwareProduct(cabinetId, pid)
      return
    }
    const h = createHardware(type, c)
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((x) => x.id === cabinetId ? { ...x, hardware: [...x.hardware, h] } : x),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'hardware', id: h.id }, penPlace: { kind: 'hardware', cabinetId, id: h.id } })
    get().showToast(`已添加「${h.name}」：点击柜体任意位置按笔触放置（Esc 结束）`)
    setTimeout(() => get().showToast(null), 2600)
  },
  updateHardware: (cabinetId, id, patch) => mutate(get, set, (p) => ({
    ...p,
    cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, hardware: c.hardware.map((x) => x.id === id ? {
      ...x, ...patch,
      // 手动改尺寸/位置/旋转后标记 customized：重算结构（含手绘结构）时保留用户调整
      ...(('position' in patch || 'size' in patch || 'rotation' in patch) ? { customized: true } : {}),
    } : x) } : c),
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

  addHardwareProduct: (cabinetId, productId, options = {}) => {
    const st = get()
    const project = st.project
    const cab = project?.cabinets.find((c) => c.id === cabinetId)
    if (!project || !cab) return { ok: false }
    const products = project.hardwareProducts ?? []
    const product = findHardwareProduct(products, productId)
    if (!product) {
      st.showToast('未找到该五金产品型号，请到「五金库」检查')
      setTimeout(() => get().showToast(null), 3000)
      return { ok: false }
    }
    // 同型号旧版基础五金（无 productId）：安装时原地升级为参数化实例，避免重复占位与冲突误判
    const compat = LEGACY_TYPES_FOR_PRODUCT[product.id] ?? []
    const legacyIdx = product.category === 'drawer' ? -1 : cab.hardware.findIndex((h) => !h.productId && compat.includes(h.type))
    const legacyItem = legacyIdx >= 0 ? cab.hardware[legacyIdx] : undefined
    const ctx = {
      hardware: legacyItem ? cab.hardware.filter((h) => h.id !== legacyItem.id) : cab.hardware,
      drawers: cab.drawers, panels: cab.panels, doors: cab.doors,
    }
    const fit = checkHardwareFit(product, cab, ctx)
    if (!fit.ok && !options.force) {
      set({ selectedCabinetId: cabinetId, fitResult: fit })
      const msg = `无法安装「${product.name}」：${fit.errors.map((e) => e.message).join('；')}`
      st.showToast(msg)
      setTimeout(() => get().showToast(null), 8000)
      return { ok: false, fit }
    }
    const placement = fit.placement
    if (!placement) return { ok: false, fit }

    if (product.category === 'drawer') {
      const id = uid()
      const drawer = buildDrawerFromProduct(product, placement, id, cab.materialId)
      mutate(get, set, (p) => ({
        ...p,
        cabinets: p.cabinets.map((c) => c.id === cabinetId ? { ...c, drawers: [...c.drawers, drawer] } : c),
      }), { recalc: false })
      set({ selectedCabinetId: cabinetId, selection: { kind: 'drawer', id }, penPlace: { kind: 'drawer', cabinetId, id }, fitResult: !fit.ok || fit.warnings.length ? fit : null })
      set({ toast: `已安装抽屉「${product.name}」（拉出 ${product.motion.range}mm）${!fit.ok ? '（已强制安装，保留适配提示）' : ''}：点柜体任意分块可移到该处（按分块适配，Esc 结束）；双击或点右侧「拉出抽屉」测试` })
      setTimeout(() => get().showToast(null), 3200)
      return { ok: true, id, kind: 'drawer', fit }
    }

    const id = uid()
    const hw = buildHardwareInstance(product, placement, id)
    if (legacyItem) hw.id = legacyItem.id
    mutate(get, set, (p) => ({
      ...p,
      cabinets: p.cabinets.map((c) => {
        if (c.id !== cabinetId) return c
        const hardware = legacyItem ? c.hardware.map((h) => (h.id === legacyItem.id ? hw : h)) : [...c.hardware, hw]
        return { ...c, hardware }
      }),
    }), { recalc: false })
    set({ selectedCabinetId: cabinetId, selection: { kind: 'hardware', id: hw.id }, penPlace: { kind: 'hardware', cabinetId, id: hw.id }, fitResult: !fit.ok || fit.warnings.length ? fit : null })
    const warn = fit.warnings.length ? `（提示：${fit.warnings[0].message}）` : (!fit.ok ? '（已强制安装，保留适配提示）' : '')
    set({ toast: `已安装「${product.name}」${legacyItem ? '（已升级为参数化模型）' : ''}${warn}；右侧可开合、调参数与饰面；点柜体任意位置可移动（Esc 结束）` })
    setTimeout(() => get().showToast(null), 3200)
    return { ok: true, id: hw.id, kind: 'hardware', fit }
  },
  addHardwareProductDef: (product) => {
    const res = validateHardwareProduct({ ...product, builtin: false, source: product.source ?? 'user' })
    if (!res.ok || !res.product) {
      get().showToast(`产品参数有误：${res.errors.join('；')}`)
      setTimeout(() => get().showToast(null), 5000)
      return { ok: false, errors: res.errors }
    }
    if (findHardwareProduct(get().project?.hardwareProducts, res.product.id)) {
      return { ok: false, errors: ['已存在相同 ID 的产品，请修改 ID 或使用「编辑」'] }
    }
    mutate(get, set, (p) => ({ ...p, hardwareProducts: [...(p.hardwareProducts ?? []), res.product!] }), { recalc: false })
    return { ok: true }
  },
  updateHardwareProductDef: (id, patch) => {
    const st = get()
    const project = st.project
    const products = project?.hardwareProducts ?? []
    const old = findHardwareProduct(products, id)
    if (!old) return { ok: false, errors: ['未找到该产品型号'] }
    const merged: HardwareProduct = {
      ...old, ...patch,
      params: patch.params ? { ...old.params, ...patch.params } : old.params,
      clearance: patch.clearance ? { ...old.clearance, ...patch.clearance } : old.clearance,
      motion: patch.motion ? { ...old.motion, ...patch.motion, linkage: patch.motion.linkage ?? old.motion.linkage } : old.motion,
      fixedPoints: patch.fixedPoints ?? old.fixedPoints,
    }
    const res = validateHardwareProduct(merged, id)
    if (!res.ok || !res.product) {
      get().showToast(`产品参数有误：${res.errors.join('；')}`)
      setTimeout(() => get().showToast(null), 5000)
      return { ok: false, errors: res.errors }
    }
    const nextProduct: HardwareProduct = {
      ...res.product, id, builtin: old.builtin,
      source: patch.source ?? (old.builtin ? 'estimated' : 'user'),
      confidence: patch.confidence ?? old.confidence,
      note: patch.note ?? old.note,
    }
    const oldFinish = resolveFinish(old)
    const newFinish = resolveFinish(nextProduct)
    mutate(get, set, (p) => ({
      ...p,
      hardwareProducts: products.map((x) => (x.id === id ? nextProduct : x)),
      cabinets: p.cabinets.map((c) => ({
        ...c,
        hardware: c.hardware.map((h) => {
          if (h.productId !== id) return h
          const colorCustom = !!h.color && h.color !== oldFinish.color
          const metalCustom = h.metalness !== undefined && Math.abs(h.metalness - oldFinish.metalness) > 0.01
          const roughCustom = h.roughness !== undefined && Math.abs(h.roughness - oldFinish.roughness) > 0.01
          return {
            ...h, name: nextProduct.name,
            size: [nextProduct.length, nextProduct.height, nextProduct.width] as Vec3,
            ...(colorCustom ? {} : { color: newFinish.color }),
            ...(metalCustom ? {} : { metalness: newFinish.metalness }),
            ...(roughCustom ? {} : { roughness: newFinish.roughness }),
          }
        }),
        drawers: c.drawers.map((d) => {
          if (d.productId !== id) return d
          const numParam = (k: string, fb: number) => { const v = Number(nextProduct.params[k]); return Number.isFinite(v) ? v : fb }
          return {
            ...d, name: nextProduct.name,
            softClose: numParam('softClose', 0) === 1,
            sideThickness: numParam('sideThickness', d.sideThickness ?? 12),
            bottomThickness: numParam('bottomThickness', d.bottomThickness ?? 9),
            backThickness: numParam('backThickness', d.backThickness ?? 9),
            frontThickness: numParam('frontThickness', d.frontThickness ?? 18),
            gap: numParam('gap', d.gap ?? 3),
            slideLength: numParam('slideLength', d.slideLength ?? 400),
            extension: Math.min(d.extension, Math.max(0, nextProduct.motion.range)),
          }
        }),
      })),
    }), { recalc: false })
    return { ok: true }
  },
  removeHardwareProductDef: (id) => {
    const st = get()
    const products = st.project?.hardwareProducts ?? []
    if (!findHardwareProduct(products, id)) return
    let used = 0
    for (const c of st.project?.cabinets ?? []) {
      used += c.hardware.filter((h) => h.productId === id).length + c.drawers.filter((d) => d.productId === id).length
    }
    mutate(get, set, (p) => ({ ...p, hardwareProducts: (p.hardwareProducts ?? []).filter((x) => x.id !== id) }), { recalc: false })
    if (st.selection) {
      const cab = st.project?.cabinets.find((c) => c.id === st.selectedCabinetId)
      const selHw = cab?.hardware.find((h) => h.id === st.selection?.id)
      const selDr = cab?.drawers.find((d) => d.id === st.selection?.id)
      if (selHw?.productId === id || selDr?.productId === id) set({ fitResult: null })
    }
    set({ toast: used ? `已删除产品型号；${used} 个已安装实例保留为普通五金（可继续移动/删除）` : '已删除产品型号' })
    setTimeout(() => get().showToast(null), 3200)
  },
  duplicateHardwareProductDef: (id) => {
    const st = get()
    const old = findHardwareProduct(st.project?.hardwareProducts, id)
    if (!old) return null
    const newId = `hw-user-${uid().slice(0, 8)}`
    const copy: HardwareProduct = {
      ...structuredClone(old), id: newId, name: `${old.name} 副本`, builtin: false,
      source: 'user', confidence: 'reference',
    }
    mutate(get, set, (p) => ({ ...p, hardwareProducts: [...(p.hardwareProducts ?? []), copy] }), { recalc: false })
    return newId
  },
  importHardwareProducts: (json) => {
    const st = get()
    const project = st.project
    if (!project) return false
    const res = importHardwareProductsJson(json, project.hardwareProducts ?? createDefaultHardwareProducts())
    if (!res.ok) {
      st.showToast(res.error ?? '导入失败')
      setTimeout(() => get().showToast(null), 5000)
      return false
    }
    mutate(get, set, (p) => ({ ...p, hardwareProducts: res.products }), { recalc: false })
    const extra = res.messages.length ? `，${res.skipped} 个跳过（${res.messages[0]}）` : ''
    set({ toast: `五金产品导入完成：新增 ${res.added} 个，更新 ${res.updated} 个${extra}` })
    setTimeout(() => get().showToast(null), 5000)
    return true
  },
  exportHardwareProducts: () => {
    const products = get().project?.hardwareProducts ?? createDefaultHardwareProducts()
    return serializeHardwareProducts(products)
  },
  resetHardwareProducts: () => {
    mutate(get, set, (p) => ({ ...p, hardwareProducts: createDefaultHardwareProducts() }), { recalc: false })
    set({ toast: '已恢复默认五金产品库（已安装实例保留）' })
    setTimeout(() => get().showToast(null), 2800)
  },
  toggleHardwareOpen: (cabinetId, kind, id) => {
    const st = get()
    const cab = st.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    if (kind === 'drawer') {
      const d = cab.drawers.find((x) => x.id === id)
      if (!d) return
      const prod = findHardwareProduct(st.project?.hardwareProducts, d.productId)
      const max = prod ? Math.max(60, prod.motion.range) : Math.max(150, d.size[2] * 0.8)
      st.updateDrawer(cabinetId, id, { extension: d.extension > 0 ? 0 : max })
      return
    }
    const hw = cab.hardware.find((x) => x.id === id)
    if (!hw) return
    const prod = findHardwareProduct(st.project?.hardwareProducts, hw.productId)
    if (!prod || prod.motion.range <= 0 || prod.motion.type === 'fixed' || prod.motion.type === 'swing') return
    const isOpen = prod.motion.type === 'rotate' ? Math.abs(hw.spin) > prod.motion.range * 0.05 : Math.abs(hw.extended) > prod.motion.range * 0.05
    const target = hardwareOpenTarget(prod, isOpen ? 0 : 1)
    st.updateHardware(cabinetId, id, target)
  },
  setHardwareOpen: (cabinetId, kind, id, ratio) => {
    const st = get()
    const cab = st.project?.cabinets.find((c) => c.id === cabinetId)
    if (!cab) return
    const r = Math.max(0, Math.min(1, ratio))
    if (kind === 'drawer') {
      const d = cab.drawers.find((x) => x.id === id)
      if (!d) return
      const prod = findHardwareProduct(st.project?.hardwareProducts, d.productId)
      const max = prod ? Math.max(60, productMotionMax(prod, d)) : Math.max(150, d.size[2] * 0.8)
      st.updateDrawer(cabinetId, id, { extension: Math.round(max * r) })
      return
    }
    const hw = cab.hardware.find((x) => x.id === id)
    if (!hw) return
    const prod = findHardwareProduct(st.project?.hardwareProducts, hw.productId)
    if (!prod) return
    st.updateHardware(cabinetId, id, hardwareOpenTarget(prod, r))
  },
  clearFitResult: () => set({ fitResult: null }),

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
  updateProduction: (patch) => mutate(get, set, (p) => ({
    ...p,
    production: normalizeProductionSettings({ ...(p.production ?? createDefaultProductionSettings()), ...patch }),
  }), { recalc: false }),
  setDoorCover: (cover, cabinetId) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings({ ...(p.production ?? createDefaultProductionSettings()), doorCover: cover })
    return {
      ...p,
      production,
      cabinets: p.cabinets.map((c) => {
        if (c.freeform) return c
        if (cabinetId && c.id !== cabinetId) return c
        return { ...c, shapeParams: { ...c.shapeParams, doorCover: cover } }
      }),
    }
  }),
  addBoard: (board) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    const boards = [...production.boards, board]
    return { ...p, production: { ...production, boards, defaultBoardId: production.defaultBoardId || board.id } }
  }, { recalc: false }),
  updateBoard: (id, patch) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    return { ...p, production: { ...production, boards: production.boards.map((b) => (b.id === id ? { ...b, ...patch } : b)) } }
  }, { recalc: false }),
  removeBoard: (id) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    if (production.boards.length <= 1) return p
    const boards = production.boards.filter((b) => b.id !== id)
    return {
      ...p,
      production: {
        ...production,
        boards,
        defaultBoardId: production.defaultBoardId === id ? boards[0].id : production.defaultBoardId,
      },
    }
  }, { recalc: false }),
  addEdgeBand: (band) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    return { ...p, production: { ...production, edgeBands: [...production.edgeBands, band] } }
  }, { recalc: false }),
  updateEdgeBand: (id, patch) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    return { ...p, production: { ...production, edgeBands: production.edgeBands.map((b) => (b.id === id ? { ...b, ...patch } : b)) } }
  }, { recalc: false }),
  removeEdgeBand: (id) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    if (production.edgeBands.length <= 1) return p
    const edgeBands = production.edgeBands.filter((b) => b.id !== id)
    const boards = production.boards.map((b) => (b.edgeBandId === id ? { ...b, edgeBandId: undefined } : b))
    return {
      ...p,
      production: {
        ...production, edgeBands, boards,
        defaultEdgeBandId: production.defaultEdgeBandId === id ? edgeBands[0].id : production.defaultEdgeBandId,
      },
    }
  }, { recalc: false }),
  addFeature: (panelId, feature) => {
    const id = `custom:${panelId}:${uid().slice(0, 8)}`
    mutate(get, set, (p) => {
      const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
      const list = production.customFeatures?.[panelId] ?? []
      return {
        ...p,
        production: { ...production, customFeatures: { ...(production.customFeatures ?? {}), [panelId]: [...list, { ...feature, id, panelId, custom: true }] } },
      }
    }, { recalc: false })
    return id
  },
  updateFeature: (panelId, featureId, patch) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    const custom = production.customFeatures ?? {}
    const customList = custom[panelId]
    if (customList?.some((f) => f.id === featureId)) {
      const clean = { ...patch }
      delete clean.id; delete clean.panelId; delete clean.type
      return {
        ...p,
        production: {
          ...production,
          customFeatures: { ...custom, [panelId]: customList.map((f) => (f.id === featureId ? { ...f, ...clean } : f)) },
        },
      }
    }
    const clean = { ...patch }
    delete clean.id; delete clean.panelId
    const prev = production.featureEdits?.[featureId] ?? {}
    return {
      ...p,
      production: { ...production, featureEdits: { ...(production.featureEdits ?? {}), [featureId]: { ...prev, ...clean } } },
    }
  }, { recalc: false }),
  removeFeature: (panelId, featureId) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    const custom = production.customFeatures ?? {}
    const customList = custom[panelId]
    if (customList?.some((f) => f.id === featureId)) {
      return { ...p, production: { ...production, customFeatures: { ...custom, [panelId]: customList.filter((f) => f.id !== featureId) } } }
    }
    const disabled = new Set(production.disabledFeatures ?? [])
    disabled.add(featureId)
    const edits = { ...(production.featureEdits ?? {}) }
    delete edits[featureId]
    return { ...p, production: { ...production, disabledFeatures: [...disabled], featureEdits: edits } }
  }, { recalc: false }),
  resetFeatures: (panelId) => mutate(get, set, (p) => {
    const production = normalizeProductionSettings(p.production ?? createDefaultProductionSettings())
    const disabled = (production.disabledFeatures ?? []).filter((id) => !id.startsWith(`${panelId}:`))
    const edits: Record<string, Partial<MachiningFeature>> = {}
    for (const [k, v] of Object.entries(production.featureEdits ?? {})) if (!k.startsWith(`${panelId}:`)) edits[k] = v
    const custom = { ...(production.customFeatures ?? {}) }
    delete custom[panelId]
    return { ...p, production: { ...production, disabledFeatures: disabled, featureEdits: edits, customFeatures: custom } }
  }, { recalc: false }),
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
    const mark = 'position' in p || 'rotation' in p || 'size' in p ? { customized: true } : {}
    return {
      project: {
        ...s.project,
        cabinets: s.project.cabinets.map((c) => {
          if (c.id !== cabinetId) return c
          if (kind === 'panel') return { ...c, panels: c.panels.map((x) => x.id === id ? { ...x, ...patch, ...mark } as Panel : x) }
          return { ...c, hardware: c.hardware.map((x) => x.id === id ? { ...x, ...patch, ...mark } as Hardware : x) }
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
    set({ project: previous, history: history.slice(0, -1), future: [structuredClone(project), ...future].slice(0, 50), penPlace: null })
    scheduleAutosave(get, set)
  },
  redo: () => {
    const { history, project, future } = get()
    if (!project || future.length === 0) return
    const next = future[0]
    set({ project: next, history: [...history, structuredClone(project)].slice(-50), future: future.slice(1), penPlace: null })
    scheduleAutosave(get, set)
  },
  showToast: (message) => {
    if (message === null) {
      // 旧提示的定时器不得清掉后来出现的新提示
      if (Date.now() - toastShownAt < 1800) return
      set({ toast: null })
      return
    }
    toastShownAt = Date.now()
    set({ toast: message })
  },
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
