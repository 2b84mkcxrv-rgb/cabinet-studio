import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[p10]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const st = (page, fn, arg) => page.evaluate(fn, arg)
const cabById = (page, id) => st(page, ([id]) => window.__store.getState().project?.cabinets.find((c) => c.id === id), [id])
const tab = async (page, name) => {
  await page.locator('.library-tabs button').filter({ hasText: name }).first().click()
  await page.waitForTimeout(240)
}
const centerOf = async (loc) => {
  const b = await loc.boundingBox()
  assert(b, '元素不可见，无法取中心点')
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const dragAbs = async (page, from, to, steps = 8) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: Math.max(3, Math.floor(steps / 2)) })
  await page.mouse.move(to.x, to.y, { steps })
  await page.mouse.up()
}
const M = 160
const toSketchScreen = (page, wx, wy, H = 2400) => page.evaluate(([wx, wy, H, M]) => {
  const svg = document.querySelector('[data-sketch-svg]')
  const ctm = svg.getScreenCTM()
  const pt = svg.createSVGPoint()
  pt.x = wx + M
  pt.y = M + H - wy
  const p = pt.matrixTransform(ctm)
  return { x: p.x, y: p.y }
}, [wx, wy, H, M])

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }

  // ============================================================
  // 1. 建开放书柜（2 列 × 7 行 = 14 个分块），全部空余
  // ============================================================
  await page.locator('.catalog-card').filter({ hasText: '书柜' }).first().click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(1000)
  const regId = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    s.updateCabinet(c.id, { shapeParams: { ...c.shapeParams, doorType: 'open' } })
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(c.id); s.selectPart(null)
    return c.id
  })
  await page.waitForTimeout(650)
  let cab = await cabById(page, regId)
  assert(cab && cab.doors.length === 0, `开放书柜应无默认门，实际 ${cab?.doors.length}`)
  if (await st(page, () => window.__store.getState().showDoors)) {
    await page.locator('.toolbar [title="隐藏门板"]').click()
    await page.waitForTimeout(250)
  }
  const blockCount = await page.locator('[data-comp-block] option').count().catch(() => 0)
  void blockCount

  // 2D 图纸上：分块序号（从上到下、从左到右，2 列）→ 屏幕点击坐标
  const backPanelId = cab.panels.find((p) => p.kind === 'back').id
  const blockPoint = async (idx, cols = 2) => {
    const box = await page.locator(`#view2d-svg [data-part-id="${backPanelId}"] rect`).first().boundingBox()
    assert(box, '2D 背板不可见')
    const c = await cabById(page, regId)
    const rows = 7
    const col = idx % cols
    const row = Math.floor(idx / cols)
    const fx = (col + 0.5) / cols
    const fy = (row + 0.5) / rows // 从顶部往下
    return { x: box.x + box.width * fx, y: box.y + box.height * fy }
  }

  // ============================================================
  // 2. 抽屉：2D 可选中、拖手柄改大小、移动工具改位置，箱体板件同步（3D 读取同一数据）
  // ============================================================
  await tab(page, '抽屉')
  assert(await page.locator('[data-add-drawer]').count() === 1, '抽屉页缺少添加抽屉按钮')
  await page.locator('[data-comp-block]').selectOption({ index: 13 }) // 第 12 个空余分块（左下）
  await page.waitForTimeout(150)
  await page.locator('[data-add-drawer]').click()
  await page.waitForTimeout(400)
  // 新交互：点击「添加抽屉」只进入待放置（不自动出现），点上一步选中的分块格子才放置并按格大小适配
  let ppDr = await st(page, () => window.__store.getState().penPlace)
  assert(ppDr?.kind === 'drawer' && ppDr?.pending === true, `添加抽屉后应进入待放置：${JSON.stringify(ppDr)}`)
  assert((await cabById(page, regId)).drawers.length === 0, '待放置抽屉不应自动出现在柜体里')
  const drTarget = await blockPoint(12)
  await page.mouse.click(drTarget.x, drTarget.y)
  await page.waitForTimeout(520)
  cab = await cabById(page, regId)
  const dr = cab.drawers[cab.drawers.length - 1]
  assert(dr, '点空格后添加抽屉失败')
  ppDr = await st(page, () => window.__store.getState().penPlace)
  assert(ppDr?.kind === 'drawer' && ppDr?.id === dr.id && !ppDr?.pending, '点空格放置后应保持笔触放置状态且已创建抽屉')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  assert(await st(page, () => window.__store.getState().penPlace === null), 'Esc 未结束抽屉笔触放置')
  await st(page, () => window.__store.getState().setTool('select'))
  await page.waitForTimeout(250)

  const drEl = page.locator(`#view2d-svg [data-drawer-id="${dr.id}"]`).first()
  assert(await drEl.count() === 1, '2D 正视图未渲染抽屉')
  assert(await drEl.getAttribute('data-part-kind') === 'drawer', '2D 抽屉缺少 data-part-kind=drawer 标记')
  assert(await drEl.getAttribute('data-part-id') === cab.panels.find((p) => p.groupId === dr.id && p.kind === 'drawerFront').id, '2D 抽屉 data-part-id 应指向抽屉面板')
  const drCenter = await centerOf(drEl.locator('rect').first())
  await page.mouse.click(drCenter.x, drCenter.y)
  await page.waitForTimeout(300)
  let sel = await st(page, () => window.__store.getState().selection)
  assert(sel?.kind === 'drawer' && sel?.id === dr.id, `点击 2D 抽屉未选中：${JSON.stringify(sel)}`)
  assert(await page.locator(`#view2d-svg [data-resize-target="drawer"][data-resize-id="${dr.id}"]`).count() === 4, '选中抽屉后未显示 4 个缩放手柄')
  log('2D 抽屉：可点选，出现缩放手柄（4 个）OK')

  // 2.1 拖右手柄加宽
  const beforeDr = JSON.parse(JSON.stringify(dr))
  const rightHandle = page.locator(`#view2d-svg [data-resize-target="drawer"][data-resize-id="${dr.id}"][data-resize-axis="0"][data-resize-sign="1"]`)
  const rh = await centerOf(rightHandle)
  await dragAbs(page, rh, { x: rh.x + 45, y: rh.y })
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  let drNow = cab.drawers.find((d) => d.id === dr.id)
  assert(drNow.size[0] > beforeDr.size[0] + 20, `拖抽屉右手柄未加宽：${beforeDr.size[0]} → ${drNow.size[0]}`)
  let drFront = cab.panels.find((p) => p.groupId === dr.id && p.kind === 'drawerFront')
  assert(Math.abs(drFront.size[0] - drNow.size[0]) < 0.01 && Math.abs(drFront.position[0] - drNow.position[0]) < 0.01, '抽屉加宽后面板未同步')
  let drSides = cab.panels.filter((p) => p.groupId === dr.id && p.kind === 'drawerSide')
  assert(Math.abs(Math.abs(drSides[0].position[0] - drSides[1].position[0]) - (drNow.size[0] - (cab.boardThickness || 18))) < 1, '抽屉侧板间距未随抽屉宽度同步')
  log(`2D 抽屉拖手柄加宽：${Math.round(beforeDr.size[0])} → ${Math.round(drNow.size[0])}mm，抽面/侧板同步 OK`)

  // 2.2 上边手柄增高
  const beforeH = drNow.size[1]
  const topHandle = page.locator(`#view2d-svg [data-resize-target="drawer"][data-resize-id="${dr.id}"][data-resize-axis="1"][data-resize-sign="1"]`)
  const th = await centerOf(topHandle)
  await dragAbs(page, th, { x: th.x, y: th.y - 25 })
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  drNow = cab.drawers.find((d) => d.id === dr.id)
  assert(drNow.size[1] > beforeH + 5, `拖抽屉上手柄未增高：${beforeH} → ${drNow.size[1]}`)
  drFront = cab.panels.find((p) => p.groupId === dr.id && p.kind === 'drawerFront')
  assert(Math.abs(drFront.size[1] - drNow.size[1]) < 0.01, '抽屉增高后抽面高度未同步')
  log(`2D 抽屉拖上手柄改高：${Math.round(beforeH)} → ${Math.round(drNow.size[1])}mm OK`)

  // 2.3 移动工具拖动抽屉换位置
  await st(page, () => window.__store.getState().setTool('move'))
  await page.waitForTimeout(250)
  const beforePos = [...(await cabById(page, regId)).drawers.find((d) => d.id === dr.id).position]
  const drEl2 = page.locator(`#view2d-svg [data-drawer-id="${dr.id}"]`).first()
  const dc2 = await centerOf(drEl2.locator('rect').first())
  await dragAbs(page, dc2, { x: dc2.x + 50, y: dc2.y - 35 })
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  drNow = cab.drawers.find((d) => d.id === dr.id)
  assert(Math.abs(drNow.position[0] - beforePos[0]) > 15, `移动工具拖动抽屉未改变水平位置：${beforePos[0]} → ${drNow.position[0]}`)
  assert(Math.abs(drNow.position[1] - beforePos[1]) > 10, `移动工具拖动抽屉未改变垂直位置：${beforePos[1]} → ${drNow.position[1]}`)
  drFront = cab.panels.find((p) => p.groupId === dr.id && p.kind === 'drawerFront')
  assert(Math.abs(drFront.position[0] - drNow.position[0]) < 0.01 && Math.abs(drFront.position[1] - drNow.position[1]) < 0.01, '抽屉移动后面板位置未同步')
  log(`2D 抽屉移动工具拖动：x ${Math.round(beforePos[0])}→${Math.round(drNow.position[0])}、y ${Math.round(beforePos[1])}→${Math.round(drNow.position[1])}，抽盒板件同步 OK`)

  // ============================================================
  // 3. 添加门板 → 笔触放置：选中后点击柜体任意分块按该处大小适配放置
  // ============================================================
  await st(page, () => window.__store.getState().setTool('select'))
  await page.locator('.toolbar [title="显示门板"]').click().catch(() => {})
  await page.waitForTimeout(300)
  await tab(page, '门板')
  const doorsBefore = (await cabById(page, regId)).doors.length
  await page.locator('[data-comp-block]').selectOption({ index: 1 })
  await page.waitForTimeout(150)
  await page.locator('[data-add-door="left"]').click()
  await page.waitForTimeout(380)
  // 新交互：点击门型只进入待放置（不自动出现），点上一步选中的分块格子（blockPoint(0)）才放置
  const ppDoor0 = await st(page, () => window.__store.getState().penPlace)
  assert(ppDoor0?.kind === 'door' && ppDoor0?.pending === true, `点击门型后应进入待放置：${JSON.stringify(ppDoor0)}`)
  assert((await cabById(page, regId)).doors.length === doorsBefore, '待放置门板不应自动出现在柜体里')
  const doorInitPt = await blockPoint(0)
  await page.mouse.click(doorInitPt.x, doorInitPt.y)
  await page.waitForTimeout(480)
  cab = await cabById(page, regId)
  assert(cab.doors.length === doorsBefore + 1, '点空格后添加门板失败')
  const drNew = cab.doors[cab.doors.length - 1]
  const oldDoorPos = [...drNew.position]
  const oldDoorSize = [...drNew.size]
  const oldDoorName = drNew.name
  const pp = await st(page, () => window.__store.getState().penPlace)
  assert(pp?.kind === 'door' && pp?.id === drNew.id && !pp?.pending, `点空格放置后未进入笔触放置：${JSON.stringify(pp)}`)
  assert(await page.locator('[data-pen-place-hint]').count() === 1, '笔触放置未显示提示条')
  // 点击另一个分块（中间偏右，第 7 个空余分块）
  const targetPt = await blockPoint(7)
  await page.mouse.click(targetPt.x, targetPt.y)
  await page.waitForTimeout(450)
  cab = await cabById(page, regId)
  const movedDoor = cab.doors.find((d) => d.id === drNew.id)
  assert(movedDoor, '笔触放置后门板 id 应保持不变')
  assert(movedDoor.name === oldDoorName, '笔触放置后门板名称应保留')
  assert(Math.abs(movedDoor.position[0] - oldDoorPos[0]) > 20 || Math.abs(movedDoor.position[1] - oldDoorPos[1]) > 20, '笔触放置点击其他分块后门板位置应改变')
  assert(movedDoor.size[0] !== oldDoorSize[0] || movedDoor.size[1] !== oldDoorSize[1], '换分块放置后门板尺寸应按新分块重新适配')
  const pp2 = await st(page, () => window.__store.getState().penPlace)
  assert(pp2?.id === drNew.id, '笔触放置后应仍保持该组件选中，可继续点按换位置')
  log(`笔触放置（门板）：点击分块后同一门板按新分块适配为 ${Math.round(movedDoor.size[0])}×${Math.round(movedDoor.size[1])}mm（原 ${Math.round(oldDoorSize[0])}×${Math.round(oldDoorSize[1])}），可继续点按 OK`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  assert(await st(page, () => window.__store.getState().penPlace === null), 'Esc 未结束笔触放置')
  assert(await page.locator('[data-pen-place-hint]').count() === 0, 'Esc 后笔触提示条未消失')
  log('笔触放置 Esc 结束 OK')

  // ============================================================
  // 4. 开合工具下双击门板 / 抽屉直接打开（不进编辑界面）
  // ============================================================
  await st(page, () => window.__store.getState().setTool('openclose'))
  await page.waitForTimeout(300)
  const doorEl = page.locator(`#view2d-svg [data-door-id="${drNew.id}"]`).first()
  const dcenter = await centerOf(doorEl)
  await page.mouse.dblclick(dcenter.x, dcenter.y)
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  assert(cab.doors.find((d) => d.id === drNew.id)?.isOpen === true, '开合工具下双击门板未打开')
  await page.mouse.dblclick(dcenter.x, dcenter.y)
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  assert(cab.doors.find((d) => d.id === drNew.id)?.isOpen === false, '开合工具下再次双击门板未关闭')
  // 抽屉双击（若门板放置后在抽屉同块，找到任一抽屉）
  const drElems = page.locator('#view2d-svg [data-drawer-id]')
  if (await drElems.count() > 0) {
    const dId = await drElems.first().getAttribute('data-drawer-id')
    const dcenter2 = await centerOf(drElems.first().locator('rect').first())
    await page.mouse.dblclick(dcenter2.x, dcenter2.y)
    await page.waitForTimeout(350)
    cab = await cabById(page, regId)
    assert(cab.drawers.find((d) => d.id === dId)?.extension > 0, '开合工具下双击抽屉未拉出')
    await page.mouse.dblclick(dcenter2.x, dcenter2.y)
    await page.waitForTimeout(350)
    cab = await cabById(page, regId)
    assert(cab.drawers.find((d) => d.id === dId)?.extension === 0, '开合工具下再次双击抽屉未收回')
    log('开合工具：双击门板 / 抽屉直接开关，不进入编辑界面 OK')
  } else {
    log('开合工具：双击门板开关 OK（抽屉被门板覆盖已替换，跳过抽屉双击）')
  }

  // ============================================================
  // 5. 正视图画线分块：横线生成层板、竖线生成竖隔板，选中生成的板件，3D 同步（同一数据）
  // ============================================================
  await st(page, () => window.__store.getState().setTool('add'))
  await page.waitForTimeout(250)
  const backBox = await page.locator(`#view2d-svg [data-part-id="${backPanelId}"] rect`).first().boundingBox()
  const beforeDivide = (await cabById(page, regId)).panels.length
  const hA = { x: backBox.x + backBox.width * 0.12, y: backBox.y + backBox.height * 0.36 }
  const hB = { x: backBox.x + backBox.width * 0.88, y: hA.y + 2 }
  await page.mouse.move(hA.x, hA.y)
  await page.mouse.down()
  await page.mouse.move((hA.x + hB.x) / 2, hA.y, { steps: 5 })
  await page.waitForTimeout(200)
  assert(await page.locator('.divide-preview').count() === 1, '正视图加板拖动划横线未出现分块预览')
  assert((await page.locator('.divide-preview').textContent() ?? '').includes('层板'), '横线分块预览文案应提示生成层板')
  await page.mouse.move(hB.x, hB.y, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(450)
  cab = await cabById(page, regId)
  const hBoards = cab.panels.filter((p) => p.name.startsWith('画线层板'))
  assert(hBoards.length >= 1, `正视图横线画柜未生成层板：${JSON.stringify(cab.panels.map((p) => p.name))}`)
  assert(cab.panels.length > beforeDivide, '画线生成层板后板件数未增加')
  sel = await st(page, () => window.__store.getState().selection)
  assert(sel?.kind === 'panel' && sel?.id === hBoards[0].id, `画线完成应选中生成的层板：${JSON.stringify(sel)}`)
  assert(await st(page, () => window.__store.getState().penPlace === null), '画线分块后不应残留笔触放置状态')
  assert(hBoards.every((b) => b.kind === 'fixedShelf' && b.customized), '画线生成的层板类型/自定义标记异常')
  log(`正视图画线：横线生成 ${hBoards.length} 块层板（画线层板），自动选中首块 OK`)

  await st(page, () => window.__store.getState().setTool('add'))
  await page.waitForTimeout(200)
  const vA = { x: backBox.x + backBox.width * 0.72, y: backBox.y + backBox.height * 0.08 }
  const vB = { x: vA.x + 2, y: backBox.y + backBox.height * 0.34 }
  await page.mouse.move(vA.x, vA.y)
  await page.mouse.down()
  await page.mouse.move(vA.x, (vA.y + vB.y) / 2, { steps: 4 })
  await page.waitForTimeout(180)
  const vPrev = (await page.locator('.divide-preview').textContent().catch(() => '')) ?? ''
  assert(vPrev.includes('竖隔板'), `竖线分块预览文案应提示生成竖隔板：${vPrev}`)
  await page.mouse.move(vB.x, vB.y, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(450)
  cab = await cabById(page, regId)
  const vBoards = cab.panels.filter((p) => p.name.startsWith('画线隔板'))
  assert(vBoards.length >= 1, `正视图竖线画柜未生成竖隔板：${JSON.stringify(cab.panels.map((p) => p.name))}`)
  assert(vBoards.every((b) => b.kind === 'divider' && b.customized), '画线生成的竖隔板类型/标记异常')
  log(`正视图画线：竖线生成 ${vBoards.length} 块竖隔板（画线隔板） OK`)

  // 切 3D 检查同一数据可渲染（新生成板件在 3D 中同步存在）
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(700)
  assert(await page.locator('.viewport canvas').count() === 1 && errors.length === 0, '切到 3D 后渲染报错：' + errors.join(' | '))

  // ============================================================
  // 6. 左侧视图 / 右侧视图：只显示对应侧板，切割只切该侧板，切成两块独立板件且同步数据
  // ============================================================
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(400)
  cab = await cabById(page, regId)
  const leftId = cab.panels.find((p) => p.kind === 'leftSide').id
  const rightId = cab.panels.find((p) => p.kind === 'rightSide').id
  await page.getByRole('button', { name: '左侧视图' }).click()
  await page.waitForTimeout(450)
  assert((await page.locator('.viewport-badge').last().innerText()).includes('左侧视图'), '左侧视图徽标异常')
  assert(await page.locator('#view2d-svg [data-door-id]').count() === 0, '左侧视图不应显示门板')
  assert(await page.locator('#view2d-svg [data-drawer-id]').count() === 0, '左侧视图不应显示抽屉')
  assert(await page.locator(`#view2d-svg [data-part-id="${leftId}"]`).count() === 1, '左侧视图未显示左侧板')
  assert(await page.locator(`#view2d-svg [data-part-id="${rightId}"]`).count() === 0, '左侧视图不应显示右侧板')
  await st(page, () => window.__store.getState().setTool('cut'))
  await page.waitForTimeout(200)
  let lb = await page.locator(`#view2d-svg [data-part-id="${leftId}"] rect`).first().boundingBox()
  assert(lb, '左侧视图左侧板不可见')
  const lx = lb.x + lb.width * 0.5
  await dragAbs(page, { x: lx, y: lb.y + lb.height * 0.12 }, { x: lx + 1, y: lb.y + lb.height * 0.88 }, 8)
  await page.waitForTimeout(500)
  cab = await cabById(page, regId)
  let leftPieces = cab.panels.filter((p) => p.name.startsWith('左侧板·切'))
  assert(leftPieces.length === 2, `左侧视图竖切后左侧板应分成两块独立板件：${JSON.stringify(cab.panels.filter((p) => p.kind === 'leftSide').map((p) => p.name))}`)
  assert(Math.abs(leftPieces[0].size[2] + leftPieces[1].size[2] - cab.depth) < 5, '左侧板两块深度之和应等于柜深')
  assert(cab.panels.some((p) => p.id === rightId), '左侧视图切左侧板不应切到右侧板')
  assert(!cab.panels.some((p) => p.name.startsWith('右侧板·切')), '左侧视图不应生成右侧板切块')
  // 切后两块可分别选中
  await st(page, () => window.__store.getState().setTool('select'))
  await page.waitForTimeout(350)
  const lp0 = cab.panels.find((p) => p.kind === 'leftSide' && p.name.startsWith('左侧板·切') && p.position[2] < cab.depth / 2)
  const lp1 = cab.panels.find((p) => p.kind === 'leftSide' && p.name.startsWith('左侧板·切') && p.position[2] >= cab.depth / 2)
  assert(lp0 && lp1, '找不到左侧板切出的前后两块')
  for (const p of [lp0, lp1]) {
    const box = await page.locator(`#view2d-svg [data-part-id="${p.id}"] rect`).first().boundingBox()
    assert(box, `切出的板件 ${p.name} 在左侧视图不可见`)
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5)
    await page.waitForTimeout(200)
    const s2 = await st(page, () => window.__store.getState().selection)
    assert(s2?.kind === 'panel' && s2?.id === p.id, `切出的板件 ${p.name} 不能单独选中：${JSON.stringify(s2)}`)
  }
  log(`左侧视图：只显示左侧板，竖切后左侧板分为两块独立板件（各可单独选中），右侧板不变 OK`)

  await page.getByRole('button', { name: '右侧视图' }).click()
  await page.waitForTimeout(500)
  assert((await page.locator('.viewport-badge').last().innerText()).includes('右侧视图'), '右侧视图徽标异常')
  assert(await page.locator(`#view2d-svg [data-part-id="${rightId}"]`).count() === 1, '右侧视图未显示右侧板')
  assert(await page.locator(`#view2d-svg [data-part-id="${lp0.id}"]`).count() === 0, '右侧视图不应显示左侧板切块')
  assert(await page.locator('#view2d-svg [data-door-id]').count() === 0 && await page.locator('#view2d-svg [data-drawer-id]').count() === 0, '右侧视图不应显示门 / 抽屉')
  await st(page, () => window.__store.getState().setTool('cut'))
  await page.waitForTimeout(250)
  let rb = await page.locator(`#view2d-svg [data-part-id="${rightId}"] rect`).first().boundingBox()
  assert(rb, '右侧视图右侧板不可见')
  const rx = rb.x + rb.width * 0.5
  await dragAbs(page, { x: rx, y: rb.y + rb.height * 0.12 }, { x: rx + 1, y: rb.y + rb.height * 0.88 }, 8)
  await page.waitForTimeout(500)
  cab = await cabById(page, regId)
  const rightPieces = cab.panels.filter((p) => p.name.startsWith('右侧板·切'))
  assert(rightPieces.length === 2, `右侧视图竖切后右侧板应分成两块：${JSON.stringify(cab.panels.filter((p) => p.kind === 'rightSide').map((p) => p.name))}`)
  assert(cab.panels.filter((p) => p.name.startsWith('左侧板·切')).length === 2, '切右侧板不应影响已切好的左侧板两块')
  assert(Math.abs(rightPieces[0].size[2] + rightPieces[1].size[2] - cab.depth) < 5, '右侧板两块深度之和应等于柜深')
  // 3D 同步同一份数据：左侧/右侧切块都在
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(700)
  const sync = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    return c.panels.filter((p) => p.name.startsWith('左侧板·切') || p.name.startsWith('右侧板·切')).length
  })
  assert(sync === 4, `3D 数据应同步包含左侧板 2 块 + 右侧板 2 块切块，实际 ${sync}`)
  log('右侧视图：只显示右侧板，竖切后右侧板分为两块（左侧板两块不受影响），3D 数据同步 4 块切板 OK')

  // ============================================================
  // 7. 自由画柜：提示不挡柜体、选择工具拖线、画线不误选、续画合并、自定义标识
  // ============================================================
  await page.locator('[title="返回首页"]').click()
  await page.waitForSelector('.catalog-card')
  await page.locator('[data-home-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForSelector('[data-sketch-svg]')
  await page.waitForTimeout(800)

  const hintBox = await page.locator('[data-sketch-hint]').boundingBox()
  const stageBox = await page.locator('.sk-stage').boundingBox()
  assert(hintBox && stageBox, '自由画柜提示或画布不可见')
  assert(hintBox.y > stageBox.y + stageBox.height * 0.55, `提示文字仍挡在画布上方/柜体处：hint=${JSON.stringify(hintBox)} stage=${JSON.stringify(stageBox)}`)
  assert(hintBox.x < stageBox.x + 60, `提示未移动到底部左侧：hint.x=${hintBox.x} stage.x=${stageBox.x}`)
  assert(await page.locator('[data-sketch-tool="select"]').count() === 1, '自由画柜缺少「选择」工具')
  log(`自由画柜提示位置：移到画布左下角（y=${Math.round(hintBox.y)}，画布底 ${Math.round(stageBox.y + stageBox.height)}），不遮挡柜体 OK`)

  // 7.1 画线工具划一条横线
  let p0 = await toSketchScreen(page, 300, 1200)
  let p1 = await toSketchScreen(page, 1000, 1204)
  await dragAbs(page, p0, p1, 6)
  await page.waitForTimeout(350)
  assert(await page.locator('[data-sketch-line]').count() === 1, '画线工具未画出第 1 条横线')
  const linePosBefore = Number(await page.locator('[data-sketch-line]').first().getAttribute('data-line-pos'))
  assert(Math.abs(linePosBefore - 1200) <= 30, `横线位置异常：${linePosBefore}`)

  // 7.2 画线工具不会误拖已有线：在已有线上按住轻拖一下再回来（仍只新增/不移动原线由选择工具负责）——直接验证选择工具才能拖线
  await page.locator('[data-sketch-tool="select"]').click()
  await page.waitForTimeout(200)
  const lineMid = await toSketchScreen(page, 900, linePosBefore)
  const lineDest = await toSketchScreen(page, 900, 1520)
  await dragAbs(page, lineMid, lineDest, 8)
  await page.waitForTimeout(350)
  assert(await page.locator('[data-sketch-line]').count() === 1, '选择工具拖动分隔线不应新增线')
  const linePosAfter = Number(await page.locator('[data-sketch-line]').first().getAttribute('data-line-pos'))
  assert(Math.abs(linePosAfter - 1500) <= 40, `选择工具拖动后分隔线位置应≈1520：${linePosAfter}`)
  assert((await page.locator('[data-sketch-message]').innerText().catch(() => '')).includes('拖动'), '拖线后未提示已拖动调节分区')
  log(`自由画柜选择工具：拖动白线 ${linePosBefore} → ${linePosAfter}mm 调节上下分区 OK`)

  // 7.3 画线工具在下方格子画竖线（整格贯穿到该格边界）
  await page.locator('[data-sketch-tool="pen"]').click()
  await page.waitForTimeout(200)
  const vy0 = await toSketchScreen(page, 520, 250)
  const vy1 = await toSketchScreen(page, 524, 850)
  await dragAbs(page, vy0, vy1, 6)
  await page.waitForTimeout(350)
  assert(await page.locator('[data-sketch-line]').count() === 2, '画线工具未画出竖线')
  const vLine = page.locator('[data-sketch-line][data-line-dir="v"]').first()
  assert(await vLine.count() === 1, '找不到竖线')
  const vId = await vLine.getAttribute('data-sketch-line')
  const vLenBefore = Number(await vLine.getAttribute('data-line-len'))
  assert(vLenBefore > 1200 && vLenBefore < 1600, `下方格子里竖线应贯穿到该格高度（约 1500）：${vLenBefore}`)
  assert(await page.locator('[data-sketch-cell]').count() === 3, '画竖线后应有 3 格')

  // 7.4 在竖线末端继续画 → 自动识别成同一条线（id 不变、长度延长整柜高、格数 +1）
  const contStart = await toSketchScreen(page, 522, vLenBefore - 30)
  const contEnd = await toSketchScreen(page, 520, vLenBefore + 500)
  await dragAbs(page, contStart, contEnd, 8)
  await page.waitForTimeout(400)
  assert(await page.locator('[data-sketch-line]').count() === 2, '按着已有线末端续画不应新增一条线，应自动合并成一条')
  assert(await page.locator('[data-sketch-line][data-line-dir="v"]').count() === 1, '续画后竖线应仍只有一条')
  const vLine2 = page.locator('[data-sketch-line][data-line-dir="v"]').first()
  const vId2 = await vLine2.getAttribute('data-sketch-line')
  const vLenAfter = Number(await vLine2.getAttribute('data-line-len'))
  assert(vId2 === vId, `续画后应合并回原线段（id 不变）：${vId} → ${vId2}`)
  assert(vLenAfter >= 2380, `续画合并后竖线应延长到柜高 2400：${vLenAfter}`)
  assert(await page.locator('[data-sketch-cell]').count() === 4, `续画合并后应多分出一格（共 4 格），实际 ${await page.locator('[data-sketch-cell]').count()}`)
  const mergeMsg = await page.locator('[data-sketch-message]').innerText().catch(() => '')
  assert(mergeMsg.includes('合并') || mergeMsg.includes('接在'), `续画后未提示已合并：${mergeMsg}`)
  log(`自由画柜续画合并：竖线 ${vLenBefore} → ${vLenAfter}mm，id 不变，共 2 线 4 格 OK`)

  // 7.5 格子单独选中并自定义标识
  await page.locator('[data-sketch-tool="select"]').click()
  await page.waitForTimeout(200)
  const cellPt = await toSketchScreen(page, 260, 2100)
  await page.mouse.click(cellPt.x, cellPt.y)
  await page.waitForTimeout(350)
  assert(await page.locator('[data-cell-palette]').count() === 1, '选择工具点击格子未弹出功能面板')
  assert(await page.locator('[data-set-module-custom]').count() === 1, '功能面板缺少自定义标识输入框')
  await page.locator('[data-set-module-custom]').fill('酒格')
  await page.locator('[data-apply-custom-label]').click()
  await page.waitForTimeout(400)
  const palTxt = await page.locator('[data-cell-palette]').innerText()
  assert(palTxt.includes('手动指定：酒格'), `自定义标识未写入手动指定：${palTxt.slice(0, 120)}`)
  assert(await page.locator('[data-cell-hint="酒格"]').count() === 1, '线稿分区标注未显示自定义标识「酒格」')
  const customCell = await page.locator('[data-cell-hint="酒格"][data-cell-custom="1"]').count()
  assert(customCell === 1, '自定义标识格子缺少 data-cell-custom=1')
  await page.locator('[data-set-module="auto"]').click()
  await page.waitForTimeout(350)
  assert(await page.locator('[data-cell-hint="酒格"]').count() === 0, '恢复自动后不应再显示自定义标识')
  log('自由画柜格子：可单独选中，支持自定义标识「酒格」，恢复自动识别 OK')

  await page.locator('[data-close-sketch-editor]').click()
  await page.waitForSelector('[data-sketch-studio]', { state: 'detached' })
  assert(errors.length === 0, '运行中出现错误：' + errors.join(' | '))
  log('ALL PASSED')
} catch (e) {
  console.error('[p10] FAILED:', e?.message ?? e)
  if (errors.length) console.error('[p10] errors:', errors.join(' | '))
  process.exitCode = 1
} finally {
  await browser.close()
}
