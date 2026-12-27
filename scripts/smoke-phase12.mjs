import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[p12]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const st = (page, fn, arg) => page.evaluate(fn, arg)
const cabById = (page, id) => st(page, ([id]) => window.__store.getState().project?.cabinets.find((c) => c.id === id), [id])
const tab = async (page, name) => {
  await page.locator('.library-tabs button').filter({ hasText: name }).first().click()
  await page.waitForTimeout(240)
}
const dragAbs = async (page, from, to, steps = 8) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: Math.max(3, Math.floor(steps / 2)) })
  await page.mouse.move(to.x, to.y, { steps })
  await page.mouse.up()
}
const mmPoint = (page, x, y) => page.evaluate(([sx, sy]) => {
  const svg = document.querySelector('#view2d-svg')
  const p = new DOMPoint(sx, sy).matrixTransform(svg.getScreenCTM().inverse())
  return { x: p.x, y: p.y }
}, [x, y])

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.editor')
  await sleep(1000)
  const regId = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(c.id); s.selectPart(null)
    window.__store.setState({ showDoors: false })
    return c.id
  })
  await sleep(700)
  let cab = await cabById(page, regId)
  const backId = cab.panels.find((p) => p.kind === 'back').id
  const bb = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  assert(bb, '2D 正视图背板不可见')
  const W = cab.width, H = cab.height
  const pxToMmX = (px) => (px - bb.x) / bb.width * W

  // ============================================================
  // 1. 添加的抽屉（普通 + 参数化）在选择工具下可直接拖动改位置、拖手柄改大小
  // ============================================================
  await tab(page, '抽屉')
  await page.locator('.lib-item').first().click()
  await page.waitForTimeout(420)
  // 新交互：点击「添加抽屉」只进入待放置（不自动出现），再点柜内空格/格子才按格大小创建
  const ppDr0 = await st(page, () => window.__store.getState().penPlace)
  assert(ppDr0?.kind === 'drawer' && ppDr0?.pending === true, `点击添加抽屉后应处于待放置：${JSON.stringify(ppDr0)}`)
  assert((await cabById(page, regId)).drawers.length === 2, '待放置抽屉不应自动出现在柜体里（默认仍 2 只）')
  const drInitPt = { x: bb.x + bb.width * 0.72, y: bb.y + bb.height * 0.28 }
  await page.mouse.click(drInitPt.x, drInitPt.y)
  await page.waitForTimeout(520)
  cab = await cabById(page, regId)
  const addedDrawer = cab.drawers.find((d) => d.id === ppDr0.id)
  assert(addedDrawer && addedDrawer.name.startsWith('抽屉'), `点空格后添加抽屉失败：${addedDrawer?.name}`)
  // 笔触激活时点击抽屉本体不取消笔触、不拖动
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await st(page, () => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part') })
  await page.waitForTimeout(250)
  let dbox = await page.locator(`#view2d-svg [data-drawer-id="${addedDrawer.id}"] rect`).first().boundingBox()
  assert(dbox && dbox.width > 8 && dbox.height > 8, '新添加抽屉在 2D 不可见')
  const before = await cabById(page, regId)
  const d0 = before.drawers.find((d) => d.id === addedDrawer.id)
  const pos0 = [...d0.position]
  // 选择工具下直接拖抽屉本体：位置变化
  await dragAbs(page, { x: dbox.x + dbox.width / 2, y: dbox.y + dbox.height / 2 }, { x: dbox.x + dbox.width / 2 + 28, y: dbox.y + dbox.height / 2 - 16 }, 8)
  await page.waitForTimeout(450)
  let cNow = await cabById(page, regId)
  let dNow = cNow.drawers.find((d) => d.id === addedDrawer.id)
  assert(Math.abs(dNow.position[0] - pos0[0]) > 15 || Math.abs(dNow.position[1] - pos0[1]) > 15, `选择工具拖不动添加的抽屉：${JSON.stringify(pos0)} → ${JSON.stringify(dNow.position)}`)
  const movedOnce = [...dNow.position]
  // 拖右手柄改宽度
  dbox = await page.locator(`#view2d-svg [data-drawer-id="${addedDrawer.id}"] rect`).first().boundingBox()
  const wBefore = dNow.size[0]
  const rh = await page.locator(`.resize-handle[data-resize-id="${addedDrawer.id}"][data-resize-sign="1"]`).first().boundingBox()
  assert(rh, '新添加抽屉缺少右侧缩放手柄（选择工具）')
  await dragAbs(page, { x: rh.x + rh.width / 2, y: rh.y + rh.height / 2 }, { x: rh.x + rh.width / 2 - 26, y: rh.y + rh.height / 2 }, 6)
  await page.waitForTimeout(450)
  dNow = (await cabById(page, regId)).drawers.find((d) => d.id === addedDrawer.id)
  assert(Math.abs(dNow.size[0] - wBefore) > 15, `拖手柄未改变添加抽屉的宽度：${wBefore} → ${dNow.size[0]}`)
  log(`新增抽屉：选择工具直接拖动改位置 ${JSON.stringify(pos0)}→${JSON.stringify(movedOnce)}，拖手柄改宽 ${Math.round(wBefore)}→${Math.round(dNow.size[0])} OK`)

  // 参数化抽屉（普通木抽屉）：同样可拖动、拖手柄，且保留产品型号
  const pdr = await st(page, ([id]) => {
    const s = window.__store.getState()
    const r = s.addHardwareProduct(id, 'hw-drawer-wood', { force: true })
    window.__store.getState().cancelPenPlace()
    const c = window.__store.getState().project.cabinets.find((x) => x.id === id)
    const d = c.drawers.find((x) => x.id === r.id)
    return d ? { id: d.id, pos: d.position, size: d.size, productId: d.productId } : null
  }, [regId])
  assert(pdr && pdr.productId === 'hw-drawer-wood', '参数化抽屉安装失败')
  await st(page, () => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part') })
  await page.waitForTimeout(300)
  let pbox = await page.locator(`#view2d-svg [data-drawer-id="${pdr.id}"] rect`).first().boundingBox()
  assert(pbox && pbox.width > 8, '参数化抽屉在 2D 不可见')
  await dragAbs(page, { x: pbox.x + pbox.width / 2, y: pbox.y + pbox.height / 2 }, { x: pbox.x + pbox.width / 2 + 24, y: pbox.y + pbox.height / 2 + 14 }, 8)
  await page.waitForTimeout(450)
  let pnow = (await cabById(page, regId)).drawers.find((d) => d.id === pdr.id)
  assert(Math.abs(pnow.position[0] - pdr.pos[0]) > 12 || Math.abs(pnow.position[1] - pdr.pos[1]) > 12, `参数化抽屉拖动无效：${JSON.stringify(pdr.pos)} → ${JSON.stringify(pnow.position)}`)
  const prh = await page.locator(`.resize-handle[data-resize-id="${pdr.id}"][data-resize-sign="1"]`).first().boundingBox()
  assert(prh, '参数化抽屉缺少右侧缩放手柄')
  const pw0 = pnow.size[0]
  await dragAbs(page, { x: prh.x + prh.width / 2, y: prh.y + prh.height / 2 }, { x: prh.x + prh.width / 2 - 24, y: prh.y + prh.height / 2 }, 6)
  await page.waitForTimeout(400)
  pnow = (await cabById(page, regId)).drawers.find((d) => d.id === pdr.id)
  assert(Math.abs(pnow.size[0] - pw0) > 12, `参数化抽屉拖手柄改宽无效：${pw0} → ${pnow.size[0]}`)
  assert(pnow.productId === 'hw-drawer-wood', '参数化抽屉改大小后丢失产品型号')
  assert(pnow.slideLength <= pnow.size[2] + 0.01, `滑轨长度不应超过抽盒深度：${pnow.slideLength}/${pnow.size[2]}`)
  log(`参数化抽屉：拖动改位置 / 拖手柄改宽 ${Math.round(pw0)}→${Math.round(pnow.size[0])}，保留型号 ${pnow.productId} OK`)

  // ============================================================
  // 2. 开合工具：所有抽屉（新添加 / 门板覆盖下 / 玻璃门后 / 参数化）都能双击打开收回；选择工具双击进编辑界面
  // ============================================================
  await st(page, () => { window.__store.setState({ showDoors: true }); window.__store.getState().setTool('openclose') })
  await page.waitForTimeout(450)
  // 2.1 新添加抽屉
  let box = await page.locator(`#view2d-svg [data-drawer-id="${addedDrawer.id}"] rect`).first().boundingBox()
  assert(box, '新添加抽屉在开合工具下不可见')
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(400)
  let ext1 = (await cabById(page, regId)).drawers.find((d) => d.id === addedDrawer.id).extension
  assert(ext1 > 0, '开合工具双击新添加抽屉未打开')
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(400)
  ext1 = (await cabById(page, regId)).drawers.find((d) => d.id === addedDrawer.id).extension
  assert(ext1 === 0, '开合工具再次双击新添加抽屉未收回')
  log('开合工具：双击新添加抽屉打开 / 收回 OK')

  // 2.2 默认抽屉（位于门板覆盖之下）：点偏左 1/3 处（原被门板挡住）双击也能打开
  cab = await cabById(page, regId)
  const defDrawer = cab.drawers[0]
  const dbox2 = await page.locator(`#view2d-svg [data-drawer-id="${defDrawer.id}"] rect`).first().boundingBox()
  assert(dbox2, '默认抽屉不可见')
  const underDoor = { x: dbox2.x + dbox2.width * 0.3, y: dbox2.y + dbox2.height * 0.5 }
  const topEl = await st(page, ([x, y]) => { const e = document.elementFromPoint(x, y); return e ? { drawer: !!e.closest('[data-drawer-id]'), door: !!e.closest('[data-door-id]') } : null }, [underDoor.x, underDoor.y])
  assert(topEl?.drawer, `开合工具下门板不应挡住抽屉点击：${JSON.stringify(topEl)}`)
  await page.mouse.dblclick(underDoor.x, underDoor.y)
  await page.waitForTimeout(400)
  assert((await cabById(page, regId)).drawers.find((d) => d.id === defDrawer.id).extension > 0, '门板覆盖处的抽屉双击未打开')
  const openAttr = await page.locator(`#view2d-svg [data-drawer-id="${defDrawer.id}"]`).first().getAttribute('data-open')
  assert(openAttr === '1', `抽屉打开后 2D 应有 data-open=1：${openAttr}`)
  await page.mouse.dblclick(underDoor.x, underDoor.y)
  await page.waitForTimeout(400)
  assert((await cabById(page, regId)).drawers.find((d) => d.id === defDrawer.id).extension === 0, '门板覆盖处的抽屉再次双击未收回')
  log('开合工具：门板覆盖下的默认抽屉双击打开 / 收回（抽屉在门板之上可点中） OK')

  // 2.3 参数化抽屉（若在门板下）双击打开
  const pbox2 = await page.locator(`#view2d-svg [data-drawer-id="${pdr.id}"] rect`).first().boundingBox()
  assert(pbox2, '参数化抽屉不可见')
  await page.mouse.dblclick(pbox2.x + pbox2.width / 2, pbox2.y + pbox2.height / 2)
  await page.waitForTimeout(450)
  assert((await cabById(page, regId)).drawers.find((d) => d.id === pdr.id).extension > 0, '开合工具双击参数化抽屉未打开')
  await page.mouse.dblclick(pbox2.x + pbox2.width / 2, pbox2.y + pbox2.height / 2)
  await page.waitForTimeout(450)
  assert((await cabById(page, regId)).drawers.find((d) => d.id === pdr.id).extension === 0, '开合工具再次双击参数化抽屉未收回')
  log('开合工具：双击参数化抽屉打开 / 收回 OK')

  // 2.4 玻璃门：框格可见（一线/玻璃门能看出是门），玻璃门后抽屉可双击打开；玻璃门本身双击可开关
  await tab(page, '门板')
  await page.locator('[data-add-door="glass-left"]').click()
  await page.waitForTimeout(420)
  const glassId = await st(page, () => window.__store.getState().penPlace?.id)
  assert(glassId, '添加玻璃门后未进入待放置')
  const ppGlass0 = await st(page, () => window.__store.getState().penPlace)
  assert(ppGlass0?.pending === true, `玻璃门点击后应处于待放置：${JSON.stringify(ppGlass0)}`)
  // 点柜内上方格子放置玻璃门（之后测试会再把它移到抽屉处）
  await page.mouse.click(bb.x + bb.width * 0.76, bb.y + bb.height * 0.22)
  await page.waitForTimeout(480)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  cab = await cabById(page, regId)
  const glassDoor = cab.doors.find((d) => d.id === glassId)
  assert(glassDoor && glassDoor.glass, '玻璃门未标记 glass')
  assert(await page.locator(`#view2d-svg [data-door-id="${glassId}"]`).getAttribute('data-glass') === '1', '玻璃门 2D 应标记 data-glass=1')
  const frameCount = await page.locator(`#view2d-svg [data-door-id="${glassId}"] .glass-door-frame *`).count()
  assert(frameCount >= 4, `玻璃门应绘制可见框格（外框 + 中梃 / 横档），实际元素数 ${frameCount}`)
  const glassTxt = await page.locator(`#view2d-svg [data-door-id="${glassId}"]`).first().textContent()
  assert(glassTxt.includes('玻璃门'), `玻璃门文字标识异常：${glassTxt}`)
  // 把玻璃门移到上方空白区域：双击玻璃门本身（非抽屉处）应开关门
  await st(page, ([id, gid, x, y]) => { window.__store.getState().updateDoor(id, gid, { position: [x, y, 612], size: [850, 900, 18] }) }, [regId, glassId, 450, 1700])
  await page.waitForTimeout(350)
  const gb = await page.locator(`#view2d-svg [data-door-id="${glassId}"] rect`).first().boundingBox()
  assert(gb, '玻璃门不可见')
  await page.mouse.dblclick(gb.x + gb.width / 2, gb.y + gb.height / 2)
  await page.waitForTimeout(400)
  assert((await cabById(page, regId)).doors.find((d) => d.id === glassId).isOpen === true, '开合工具双击玻璃门未打开')
  await page.mouse.dblclick(gb.x + gb.width / 2, gb.y + gb.height / 2)
  await page.waitForTimeout(400)
  assert((await cabById(page, regId)).doors.find((d) => d.id === glassId).isOpen === false, '开合工具再次双击玻璃门未关闭')
  // 把玻璃门盖到某抽屉上：双击玻璃门处 → 优先打开后面的抽屉
  const targetDrawer = (await cabById(page, regId)).drawers.find((d) => d.id === addedDrawer.id)
  await st(page, ([id, gid, pos, size]) => { window.__store.getState().updateDoor(id, gid, { position: [pos[0], pos[1], 612], size: [size[0] + 12, size[1] + 12, 18] }) }, [regId, glassId, targetDrawer.position, targetDrawer.size])
  await page.waitForTimeout(350)
  const gb2 = await page.locator(`#view2d-svg [data-door-id="${glassId}"] rect`).first().boundingBox()
  assert(gb2, '玻璃门（盖抽屉）不可见')
  await page.mouse.dblclick(gb2.x + gb2.width / 2, gb2.y + gb2.height / 2)
  await page.waitForTimeout(450)
  cab = await cabById(page, regId)
  assert(cab.drawers.find((d) => d.id === addedDrawer.id).extension > 0, '玻璃门后的抽屉双击未打开')
  assert(cab.doors.find((d) => d.id === glassId).isOpen === false, '点击玻璃门后的抽屉不应同时把玻璃门打开')
  await page.mouse.dblclick(gb2.x + gb2.width / 2, gb2.y + gb2.height / 2)
  await page.waitForTimeout(450)
  assert((await cabById(page, regId)).drawers.find((d) => d.id === addedDrawer.id).extension === 0, '玻璃门后的抽屉再次双击未收回')
  log(`玻璃门：2D 框格 ${frameCount} 个元素可见；双击玻璃门本身可开关；玻璃门后的抽屉双击也能打开 / 收回 OK`)

  // 2.5 选择工具双击「添加的抽屉」= 进入编辑界面（不打开抽屉）
  await st(page, () => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part'); window.__store.setState({ showDoors: false }) })
  await page.waitForTimeout(350)
  const sbox = await page.locator(`#view2d-svg [data-drawer-id="${addedDrawer.id}"] rect`).first().boundingBox()
  assert(sbox, '选择工具下新添加抽屉不可见')
  await page.mouse.dblclick(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2)
  await page.waitForTimeout(500)
  let stNow = await st(page, () => window.__store.getState())
  assert(stNow.cabinetQuick === regId, `选择工具双击添加的抽屉应进入编辑界面：cabinetQuick=${stNow.cabinetQuick}`)
  assert((await cabById(page, regId)).drawers.find((d) => d.id === addedDrawer.id).extension === 0, '选择工具双击抽屉不应拉出抽屉')
  await st(page, () => { const s = window.__store.getState(); s.closeCabinetQuick(); window.__store.setState({ showDoors: false }); s.setSelectScope('part') })
  await page.waitForTimeout(350)
  log('选择工具双击新添加抽屉：进入编辑界面，抽屉保持关闭 OK')

  // 2.6 3D：开合工具双击抽屉（门板关闭挡在前面）也能拉出 / 收回
  await st(page, ([id, gid]) => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => x.id === id)
    for (const d of c.doors) s.updateDoor(id, d.id, { isOpen: false })
    for (const d of c.drawers) s.updateDrawer(id, d.id, { extension: 0 })
    s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(id); s.selectPart({ kind: 'door', id: gid })
    if (window.__store.getState().selection?.id === gid) window.__store.getState().removeSelectedPart()
    s.setTool('openclose'); window.__store.getState().cancelPenPlace()
    window.__store.setState({ showDoors: true })
  }, [regId, glassId])
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(1100)
  await st(page, () => window.__store.getState().setTool('openclose'))
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  const cb = await page.locator('.viewport canvas').boundingBox()
  assert(cb, '3D 画布不可见')
  // 相机初始位置 [4.4,3.1,5.8] 看向原点，fov 45
  const proj = (wx, wy, wz) => {
    const eye = [4.4, 3.1, 5.8], tgt = [0, 0, 0]
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l) }
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    const f = norm(sub(tgt, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f)
    const v = sub([wx, wy, wz], eye)
    const z = dot(v, f), x = dot(v, r), y = dot(v, u)
    const th = Math.tan(45 * Math.PI / 360), asp = cb.width / cb.height
    const nx = x / (z * th * asp), ny = y / (z * th)
    return { x: cb.x + (nx * 0.5 + 0.5) * cb.width, y: cb.y + (1 - (ny * 0.5 + 0.5)) * cb.height }
  }
  const posC = cab.position
  const hasDoorFront = cab.doors.some((d) => d.visible)
  const wpt = (lx, ly, lz) => proj((posC[0] + lx) / 1000, (posC[1] + ly) / 1000, (posC[2] + lz) / 1000)
  const d3 = cab.drawers.find((d) => d.id === defDrawer.id)
  // 点在抽屉偏左 1/4 处：该处正被关闭的左侧门板挡住（门板在抽屉前面），验证 3D 也能优先开合抽屉
  const d3x = d3.position[0] - d3.size[0] * 0.25
  const p3 = wpt(d3x, d3.position[1], posC[2] + 620)
  await page.mouse.dblclick(p3.x, p3.y)
  await page.waitForTimeout(800)
  let c3 = await cabById(page, regId)
  assert(c3.drawers.find((d) => d.id === defDrawer.id).extension > 0, `3D 开合工具双击抽屉未打开（doorFront=${hasDoorFront}）`)
  assert(c3.doors.every((d) => !d.isOpen), '3D 开合工具双击抽屉不应把门板一起打开')
  const ext3 = c3.drawers.find((d) => d.id === defDrawer.id).extension
  const p3b = wpt(d3x, d3.position[1], posC[2] + 620 + ext3)
  await page.mouse.dblclick(p3b.x, p3b.y)
  await page.waitForTimeout(800)
  c3 = await cabById(page, regId)
  assert(c3.drawers.find((d) => d.id === defDrawer.id).extension === 0, '3D 开合工具再次双击抽屉未收回')
  log('3D 开合工具：门板关闭时双击抽屉拉出 / 收回（不会误开门板） OK')
  // 3D 双击门板上部空白处（避开抽屉）→ 打开门板
  const doorPt = await st(page, ([id]) => {
    const s = window.__store.getState()
    let c = s.project.cabinets.find((x) => x.id === id)
    if (!c.doors.some((d) => d.visible)) { s.addDoor(id, { openDir: 'right' }); window.__store.getState().cancelPenPlace(); c = window.__store.getState().project.cabinets.find((x) => x.id === id) }
    for (const d of c.doors) {
      for (const f of [0.72, 0.58, 0.44, 0.3, 0.15]) {
        const x = d.position[0], y = d.position[1] + (f - 0.5) * d.size[1]
        const covered = c.drawers.some((dr) => Math.abs(x - dr.position[0]) <= dr.size[0] / 2 + 16 && Math.abs(y - dr.position[1]) <= dr.size[1] / 2 + 16)
        if (!covered) return { x, y, z: c.depth + 20 + (d.position[2] - c.depth) }
      }
    }
    return null
  }, [regId])
  assert(doorPt, '3D 找不到未被抽屉覆盖的门板点击点')
  const dp3 = wpt(doorPt.x, doorPt.y, doorPt.z)
  const doorsBeforeClick = (await cabById(page, regId)).doors.map((d) => d.isOpen)
  await page.mouse.dblclick(dp3.x, dp3.y)
  await page.waitForTimeout(800)
  c3 = await cabById(page, regId)
  assert(c3.doors.some((d) => d.isOpen), `3D 开合工具双击门板未打开（之前 ${JSON.stringify(doorsBeforeClick)}，点 ${JSON.stringify(doorPt)}）`)
  await st(page, ([id]) => { const s = window.__store.getState(); const c = s.project.cabinets.find((x) => x.id === id); for (const d of c.doors) s.updateDoor(id, d.id, { isOpen: false }); for (const d of c.drawers) s.updateDrawer(id, d.id, { extension: 0 }) }, [regId])
  log('3D 开合工具：双击门板可正常开关 OK')

  // ============================================================
  // 3. 格子识别（棋盘式）：非对称柜 右列整列一个大柜隔、左列多格；组件笔触落到哪格就按哪格适配
  // ============================================================
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(600)
  await st(page, ([id]) => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => x.id === id)
    const div = c.panels.find((p) => p.kind === 'divider')
    if (div) s.updatePanel(id, div.id, { position: [600, div.position[1], div.position[2]] })
    const shelves = c.panels.filter((p) => p.kind === 'adjustableShelf' || p.kind === 'fixedShelf')
    for (const p of shelves) s.updatePanel(id, p.id, { position: [304.5, p.position[1], p.position[2]], size: [573, p.size[1], p.size[2]] })
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(id)
    window.__store.setState({ showDoors: true })
  }, [regId])
  await page.waitForTimeout(600)
  const rightPt = { x: bb.x + bb.width * 0.72, y: bb.y + bb.height * 0.5 } // 右列中部 → 整列大格（1173×2364，中心 1195.5, 1200）
  const leftPt = { x: bb.x + bb.width * 0.22, y: bb.y + bb.height * 0.35 } // 左列带层板小格（573×425，中心 304.5, 1598.9）
  const leftTopPt = { x: bb.x + bb.width * 0.22, y: bb.y + bb.height * 0.14 } // 左列最上面一格（573×552，中心 304.5, 2106）

  // 3.1 门板：笔触点右列大格 → 按大格适配；点左列小格 → 按小格适配（同一扇门，不复制）
  await tab(page, '门板')
  await page.locator('[data-add-door="left"]').click()
  await page.waitForTimeout(450)
  const pdoorId = await st(page, () => window.__store.getState().penPlace?.id)
  assert(pdoorId, '添加门板未进入笔触放置')
  await page.mouse.click(rightPt.x, rightPt.y)
  await page.waitForTimeout(450)
  let pd = (await cabById(page, regId)).doors.find((d) => d.id === pdoorId)
  assert(Math.abs(pd.size[0] - 1167) <= 14 && Math.abs(pd.size[1] - 2358) <= 14, `点右列大格门板应按整列适配 1167×2358：实际 ${pd.size}`)
  assert(Math.abs(pd.position[0] - 1195.5) <= 12, `右列大格门板 x 应居中于整列（≈1195.5）：实际 ${pd.position[0]}`)
  assert(await page.locator(`#view2d-svg [data-door-id="${pdoorId}"]`).count() === 1, '笔触放置后门板在 2D 不可见')
  await page.mouse.click(leftPt.x, leftPt.y)
  await page.waitForTimeout(450)
  let cabN = await cabById(page, regId)
  assert(cabN.doors.filter((d) => d.id === pdoorId).length === 1, '笔触换格不应复制门板')
  pd = cabN.doors.find((d) => d.id === pdoorId)
  assert(Math.abs(pd.size[0] - 567) <= 16 && Math.abs(pd.size[1] - 419) <= 16, `点左列小格门板应按小格适配 567×419：实际 ${pd.size}`)
  assert(Math.abs(pd.position[0] - 304.5) <= 12 && Math.abs(pd.position[1] - 1599) <= 22, `门板位置应落在左列小格中心：实际 ${pd.position}`)
  let penToast = await st(page, () => window.__store.getState().toast ?? '')
  assert(penToast.includes('按分块') && penToast.includes('573×425'), `门板笔触提示应显示识别到的格子：${penToast}`)
  // 笔触放置后拖手柄改大小（先点手柄取消笔触再拖）
  const hbox = await page.locator(`.resize-handle[data-resize-id="${pdoorId}"][data-resize-sign="1"]`).first().boundingBox()
  assert(hbox, '门板缺少右侧缩放手柄')
  const pdW = pd.size[0]
  await dragAbs(page, { x: hbox.x + hbox.width / 2, y: hbox.y + hbox.height / 2 }, { x: hbox.x + hbox.width / 2 - 24, y: hbox.y + hbox.height / 2 }, 6)
  await page.waitForTimeout(450)
  pd = (await cabById(page, regId)).doors.find((d) => d.id === pdoorId)
  assert(Math.abs(pd.size[0] - pdW) > 15, `笔触放置后的门板拖手柄未改大小：${pdW} → ${pd.size[0]}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  log('门板按格适配：右列大格 1167×2358 → 左列小格 567×419，位置居中格内，可拖手柄改大小 OK')

  // 3.2 自定义板件：右列大格 → 宽铺满整列；左列小格 → 宽铺满小格
  await st(page, () => { const s = window.__store.getState(); s.setTool('select'); window.__store.setState({ showDoors: false }) })
  await tab(page, '板件')
  await page.locator('.lib-item').filter({ hasText: '自定义板件' }).first().click()
  await page.waitForTimeout(450)
  const pbId = await st(page, () => window.__store.getState().penPlace?.id)
  assert(pbId, '添加自定义板件未进入笔触放置')
  await page.mouse.click(rightPt.x, rightPt.y)
  await page.waitForTimeout(450)
  let pb = (await cabById(page, regId)).panels.find((p) => p.id === pbId)
  assert(Math.abs(pb.size[0] - 1173) <= 14, `自定义板件点右列大格应铺满整列宽（≈1173）：实际 ${pb.size[0]}`)
  assert(Math.abs(pb.position[0] - 1195.5) <= 12, `自定义板件应居中于右列大格（≈1195.5）：实际 ${pb.position[0]}`)
  await page.mouse.click(leftPt.x, leftPt.y)
  await page.waitForTimeout(450)
  pb = (await cabById(page, regId)).panels.find((p) => p.id === pbId)
  assert(Math.abs(pb.size[0] - 573) <= 14, `自定义板件点左列小格应铺满小格宽（≈573）：实际 ${pb.size[0]}`)
  assert(Math.abs(pb.position[0] - 304.5) <= 12, `自定义板件应居中于左列小格（≈304.5）：实际 ${pb.position[0]}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  log('自定义板件按格适配：右列大格宽 1173 → 左列小格宽 573，居中格内，换格自动适配 OK')

  // 3.3 灯带（通长五金）：点大格铺满整列宽并居中
  await tab(page, '五金')
  const hwBefore = (await cabById(page, regId)).hardware.length
  await page.locator('.lib-item').filter({ hasText: '灯带' }).first().click()
  await page.waitForTimeout(400)
  const ppHw0 = await st(page, () => window.__store.getState().penPlace)
  assert(ppHw0?.kind === 'hardware' && ppHw0?.pending === true, `点击灯带后应处于待放置：${JSON.stringify(ppHw0)}`)
  cabN = await cabById(page, regId)
  assert(cabN.hardware.length === hwBefore, '待放置灯带不应自动出现')
  const hwId = ppHw0.id
  await page.mouse.click(rightPt.x, rightPt.y)
  await page.waitForTimeout(450)
  let hwN = (await cabById(page, regId)).hardware.find((h) => h.id === hwId)
  assert(Math.abs(hwN.size[0] - 1173) <= 14, `灯带点右列大格应铺满整列宽（≈1173）：实际 ${hwN.size[0]}`)
  assert(Math.abs(hwN.position[0] - 1195.5) <= 12, `灯带应居中于右列大格：实际 ${hwN.position[0]}`)
  await page.mouse.click(leftPt.x, leftPt.y)
  await page.waitForTimeout(450)
  hwN = (await cabById(page, regId)).hardware.find((h) => h.id === hwId)
  assert(Math.abs(hwN.size[0] - 573) <= 14, `灯带点左列小格应铺满小格宽（≈573）：实际 ${hwN.size[0]}`)
  assert(Math.abs(hwN.position[0] - 304.5) <= 12, `灯带应居中于左列小格：实际 ${hwN.position[0]}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  log(`灯带按格适配：右列整列宽 1173 → 左列小格宽 573，居中格内 OK`)

  // 3.4 抽屉（组件库添加）：点右列大格 → 宽度按整列、高度 260 靠格底；点左列上层格（≤620）→ 整格适配 567×546
  await tab(page, '抽屉')
  await page.locator('.lib-item').first().click()
  await page.waitForTimeout(500)
  const blockDrawerId = await st(page, () => window.__store.getState().penPlace?.id)
  assert(blockDrawerId, '添加抽屉未进入笔触放置')
  await page.mouse.click(rightPt.x, rightPt.y)
  await page.waitForTimeout(450)
  let bd = (await cabById(page, regId)).drawers.find((d) => d.id === blockDrawerId)
  assert(Math.abs(bd.size[0] - 1167) <= 14, `抽屉点右列大格宽度应按整列（≈1167）：实际 ${bd.size[0]}`)
  assert(Math.abs(bd.position[0] - 1195.5) <= 12 && Math.abs(bd.position[1] - 151) <= 20, `抽屉点右列大格应靠格底放置：实际 ${bd.position}`)
  await page.mouse.click(leftTopPt.x, leftTopPt.y)
  await page.waitForTimeout(450)
  bd = (await cabById(page, regId)).drawers.find((d) => d.id === blockDrawerId)
  // 左列最上面一格（573×552，≤620 按整格适配为抽屉面板 567×546，靠格底）
  assert(Math.abs(bd.size[0] - 567) <= 16 && Math.abs(bd.size[1] - 546) <= 18, `抽屉点左列上层格应按该格适配 567×546：实际 ${bd.size}`)
  assert(Math.abs(bd.position[0] - 304.5) <= 12 && Math.abs(bd.position[1] - 2106) <= 26, `抽屉位置应在左列上层格内：实际 ${bd.position}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  // 该抽屉：选择工具拖动改位置 / 手柄改大小
  await st(page, () => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part') })
  await page.waitForTimeout(250)
  const bd0 = { pos: [...bd.position], size: [...bd.size] }
  const bdBox = await page.locator(`#view2d-svg [data-drawer-id="${blockDrawerId}"] rect`).first().boundingBox()
  assert(bdBox, '按格适配后的抽屉不可见')
  await dragAbs(page, { x: bdBox.x + bdBox.width / 2, y: bdBox.y + bdBox.height / 2 }, { x: bdBox.x + bdBox.width / 2 + 22, y: bdBox.y + bdBox.height / 2 + 12 }, 8)
  await page.waitForTimeout(450)
  bd = (await cabById(page, regId)).drawers.find((d) => d.id === blockDrawerId)
  assert(Math.abs(bd.position[0] - bd0.pos[0]) > 10 || Math.abs(bd.position[1] - bd0.pos[1]) > 10, '按格适配后的抽屉选择工具拖动无效')
  const bdrh = await page.locator(`.resize-handle[data-resize-id="${blockDrawerId}"][data-resize-sign="1"]`).first().boundingBox()
  assert(bdrh, '按格适配后的抽屉缺少右侧缩放手柄')
  await dragAbs(page, { x: bdrh.x + bdrh.width / 2, y: bdrh.y + bdrh.height / 2 }, { x: bdrh.x + bdrh.width / 2 - 20, y: bdrh.y + bdrh.height / 2 }, 6)
  await page.waitForTimeout(450)
  bd = (await cabById(page, regId)).drawers.find((d) => d.id === blockDrawerId)
  assert(Math.abs(bd.size[0] - bd0.size[0]) > 12, '按格适配后的抽屉拖手柄改宽无效')
  log(`抽屉按格适配：右列大格 ${bd0.size[0]}×${bd0.size[1]} → 左列上层格 567×546；之后仍可拖动 / 拖手柄改大小 OK`)

  // ============================================================
  // 4. 加板按笔触：柜外空白处拖动 → 自由板件，长度 = 笔触长度；柜内起笔仍画线分柜
  // ============================================================
  await st(page, (id) => { const s = window.__store.getState(); s.setTool('add'); s.setAddKind('shelf'); s.selectCabinet(id) }, regId)
  await page.waitForTimeout(350)
  const svgBox = await page.locator('#view2d-svg').boundingBox()
  assert(svgBox, '2D 画布不可见')
  const rightGap = (svgBox.x + svgBox.width) - (bb.x + bb.width)
  const leftGap = bb.x - svgBox.x
  const side = rightGap >= leftGap ? 1 : -1
  const gap = Math.max(rightGap, leftGap)
  assert(gap > 40, `柜体外空白区域太小，无法测试笔触加板：gap=${gap}`)
  const edge = side === 1 ? bb.x + bb.width : bb.x
  const sA = { x: edge + side * gap * 0.22, y: bb.y + bb.height * 0.34 }
  const sB = { x: edge + side * gap * 0.78, y: sA.y - 30 }
  const mAp = await mmPoint(page, sA.x, sA.y)
  const mBp = await mmPoint(page, sB.x, sB.y)
  const expLen = Math.abs(mBp.x - mAp.x)
  assert(expLen > 80, `测试笔触太短：${expLen}`)
  const ffBefore = await st(page, () => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    return { n: ff?.panels.length ?? 0 }
  })
  await dragAbs(page, sA, sB, 8)
  await page.waitForTimeout(550)
  const freeAdded = await st(page, () => {
    const s = window.__store.getState()
    const ff = s.project.cabinets.find((c) => c.freeform)
    const p = ff?.panels[ff.panels.length - 1]
    return { n: ff?.panels.length ?? 0, panel: p ? { name: p.name, size: p.size, custom: !!p.customized } : null, toast: s.toast ?? '', tool: s.tool }
  })
  assert(freeAdded.n === ffBefore.n + 1 && freeAdded.panel, '柜外空白处笔触加板未生成自由板件')
  assert(freeAdded.panel.name.startsWith('自由层板'), `柜外笔触加板应生成自由层板：${freeAdded.panel.name}`)
  assert(Math.abs(freeAdded.panel.size[0] - expLen) <= Math.max(70, expLen * 0.12), `自由层板长度应≈笔触长度 ${Math.round(expLen)}mm：实际 ${freeAdded.panel.size[0]}`)
  assert(freeAdded.toast.includes('已按笔触生成'), `加板笔触提示异常：${freeAdded.toast}`)
  log(`加板按笔触（柜外空白）：笔触 ${Math.round(expLen)}mm → 自由层板长 ${freeAdded.panel.size[0]}mm（画多长显示多长） OK`)

  // 柜内起笔：仍是画线分柜（生成画线层板，铺满该行）
  const bbIn = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  const inY = bbIn.y + bbIn.height * 0.47
  await dragAbs(page, { x: bbIn.x + bbIn.width * 0.30, y: inY }, { x: bbIn.x + bbIn.width * 0.52, y: inY + 1 }, 6)
  await page.waitForTimeout(550)
  const divRes = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    const ps = c.panels.filter((p) => p.name.startsWith('画线层板'))
    return { count: ps.length, last: ps.length ? { name: ps[ps.length - 1].name, kind: ps[ps.length - 1].kind, w: ps[ps.length - 1].size[0] } : null, toast: s.toast ?? '' }
  })
  assert(divRes.count >= 1 && divRes.last?.kind === 'fixedShelf', `柜内起笔画线应生成画线层板（画柜分格）：${JSON.stringify(divRes)}`)
  assert(divRes.last.w > 500, `柜内画线生成的层板应铺满起笔所在列（约 573mm）：${divRes.last.w}`)
  log(`加板按笔触（柜内起笔）：仍为画线分柜，生成画线层板宽 ${divRes.last.w}mm（铺满起笔所在列） OK`)

  // ============================================================
  // 5. 3D 加板按住拖动：画多长生成多长（更长笔触 → 更长板件）
  // ============================================================
  await st(page, () => window.__store.getState().setTool('select'))
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(1000)
  await st(page, () => { const s = window.__store.getState(); s.setTool('add'); s.setAddKind('shelf') })
  await page.waitForTimeout(400)
  assert(await page.locator('[data-add-overlay]').count() === 1, '3D 加板工具未显示叠加层')
  const idsBefore = await st(page, () => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    return ff.panels.map((p) => p.id)
  })
  const c3box = await page.locator('.viewport canvas').boundingBox()
  const drag3d = async (x1, y1, x2) => {
    await page.mouse.move(c3box.x + c3box.width * x1, c3box.y + c3box.height * y1)
    await page.mouse.down()
    await page.mouse.move(c3box.x + c3box.width * ((x1 + x2) / 2), c3box.y + c3box.height * y1, { steps: 4 })
    await page.waitForTimeout(180)
    assert(await page.locator('[data-add-overlay] svg.cut-overlay-svg').count() === 1, '3D 笔触加板未出现笔触预览')
    await page.mouse.move(c3box.x + c3box.width * x2, c3box.y + c3box.height * y1, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(600)
  }
  await drag3d(0.10, 0.84, 0.20)
  const new1 = await st(page, ([ids]) => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    const p = ff.panels.find((q) => !ids.includes(q.id))
    return p ? { id: p.id, name: p.name, size: p.size } : null
  }, [idsBefore])
  assert(new1 && new1.name.startsWith('自由层板'), '3D 短笔触未生成自由层板')
  const ids2 = [...idsBefore, new1.id]
  await drag3d(0.10, 0.78, 0.34)
  const new2 = await st(page, ([ids]) => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    const p = ff.panels.find((q) => !ids.includes(q.id))
    return p ? { id: p.id, name: p.name, size: p.size } : null
  }, [ids2])
  assert(new2 && new2.name.startsWith('自由层板'), '3D 长笔触未生成自由层板')
  assert(new2.size[0] > new1.size[0] + 80, `3D 加板长度应随笔触长度变化：短笔触 ${new1.size[0]}mm，长笔触 ${new2.size[0]}mm`)
  assert(new2.size[2] === 400 && new1.size[2] === 400, `3D 笔触层板深度应为 400：${new1.size[2]} / ${new2.size[2]}`)
  log(`3D 加板按笔触：短笔触 ${new1.size[0]}mm → 长笔触 ${new2.size[0]}mm（更长笔触生成更长板件） OK`)

  assert(errors.length === 0, '页面报错：' + errors.join(' | '))
  log('ALL PASSED')
  await browser.close()
} catch (e) {
  console.error('[p12] FAILED:', e instanceof Error ? e.message : e)
  if (errors.length) console.error('[p12] 页面错误:', errors.join(' | '))
  await browser.close()
  process.exit(1)
}
