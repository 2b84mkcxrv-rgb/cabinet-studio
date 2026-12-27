import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[p11]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const st = (page, fn, arg) => page.evaluate(fn, arg)
const cabById = (page, id) => st(page, ([id]) => window.__store.getState().project?.cabinets.find((c) => c.id === id), [id])
const tab = async (page, name) => {
  await page.locator('.library-tabs button').filter({ hasText: name }).first().click()
  await page.waitForTimeout(220)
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
/** 屏幕坐标 → 2D 图纸毫米坐标（viewBox 单位即 mm） */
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

  // ============================================================
  // 建一个默认衣柜（带 2 扇平开门 + 2 个抽屉 + 层板/竖隔板/衣通/灯带）
  // ============================================================
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(1000)
  const regId = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(c.id); s.selectPart(null)
    return c.id
  })
  await page.waitForTimeout(650)
  let cab = await cabById(page, regId)
  assert(cab && cab.doors.length >= 1 && cab.drawers.length >= 1, `默认衣柜应带门板和抽屉：doors=${cab?.doors.length} drawers=${cab?.drawers.length}`)
  const doorId = cab.doors[0].id
  const drawerId = cab.drawers[0].id
  const backId = cab.panels.find((p) => p.kind === 'back').id
  const backBox0 = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  assert(backBox0, '2D 正视图背板不可见')
  const mmPerPx = cab.width / backBox0.width

  // ============================================================
  // 1. 双击语义：选择工具双击门板 / 抽屉 = 进入编辑界面（不开关）；开合工具双击 = 只开关一次
  // ============================================================
  assert(await page.locator(`#view2d-svg [data-door-id="${doorId}"]`).count() === 1, '2D 正视图未显示门板')
  const doorRect = page.locator(`#view2d-svg [data-door-id="${doorId}"] rect`).first()
  const dc = await centerOf(doorRect)
  await page.mouse.dblclick(dc.x, dc.y)
  await page.waitForTimeout(400)
  let s1 = await st(page, () => window.__store.getState())
  assert(s1.cabinetQuick === regId, `选择工具双击门板应进入编辑界面，实际 cabinetQuick=${s1.cabinetQuick}`)
  let c1 = await cabById(page, regId)
  assert(c1.doors.find((d) => d.id === doorId).isOpen === false, '选择工具双击门板不应打开门板')
  log('选择工具双击门板：进入编辑界面，门板保持关闭 OK')
  await st(page, () => { window.__store.getState().closeCabinetQuick(); window.__store.getState().setSelectScope('part') })
  await page.waitForTimeout(300)

  // 选择工具双击抽屉（先隐藏门板避免门板遮挡）
  await st(page, () => window.__store.setState({ showDoors: false }))
  await page.waitForTimeout(300)
  const drEl = page.locator(`#view2d-svg [data-drawer-id="${drawerId}"] rect`).first()
  assert(await drEl.count() === 1, '2D 正视图未显示抽屉')
  const drc = await centerOf(drEl)
  await page.mouse.dblclick(drc.x, drc.y)
  await page.waitForTimeout(400)
  s1 = await st(page, () => window.__store.getState())
  assert(s1.cabinetQuick === regId, `选择工具双击抽屉应进入编辑界面，实际 cabinetQuick=${s1.cabinetQuick}`)
  c1 = await cabById(page, regId)
  assert(c1.drawers.find((d) => d.id === drawerId).extension === 0, '选择工具双击抽屉不应拉出抽屉')
  log('选择工具双击抽屉：进入编辑界面，抽屉保持关闭 OK')
  await st(page, () => { window.__store.getState().closeCabinetQuick(); window.__store.getState().setSelectScope('part'); window.__store.getState().setTool('openclose') })
  await page.waitForTimeout(350)

  // 开合工具：双击抽屉只拉出一次、再双击收回；双击门板同理（门板重新显示）
  await page.mouse.dblclick(drc.x, drc.y)
  await page.waitForTimeout(400)
  c1 = await cabById(page, regId)
  assert(c1.drawers.find((d) => d.id === drawerId).extension > 0, '开合工具双击抽屉未拉出（或切换了两次）')
  s1 = await st(page, () => window.__store.getState())
  assert(s1.cabinetQuick === null, '开合工具双击抽屉不应进入编辑界面')
  await page.mouse.dblclick(drc.x, drc.y)
  await page.waitForTimeout(400)
  c1 = await cabById(page, regId)
  assert(c1.drawers.find((d) => d.id === drawerId).extension === 0, '开合工具再次双击抽屉未收回（或切换了两次）')
  log('开合工具：双击抽屉拉出 / 收回各一次，不进入编辑界面 OK')

  await st(page, () => window.__store.setState({ showDoors: true }))
  await page.waitForTimeout(350)
  const dc2 = await centerOf(page.locator(`#view2d-svg [data-door-id="${doorId}"] rect`).first())
  await page.mouse.dblclick(dc2.x, dc2.y)
  await page.waitForTimeout(400)
  c1 = await cabById(page, regId)
  assert(c1.doors.find((d) => d.id === doorId).isOpen === true, '开合工具双击门板未打开（或切换了两次）')
  await page.mouse.dblclick(dc2.x, dc2.y)
  await page.waitForTimeout(400)
  c1 = await cabById(page, regId)
  assert(c1.doors.find((d) => d.id === doorId).isOpen === false, '开合工具再次双击门板未关闭（或切换了两次）')
  s1 = await st(page, () => window.__store.getState())
  assert(s1.cabinetQuick === null, '开合工具双击门板不应进入编辑界面')
  log('开合工具：双击门板打开 / 关闭各一次，不进入编辑界面 OK')

  // 后续 2D 编辑统一隐藏门板，避免遮挡内部
  await st(page, () => { window.__store.getState().setTool('select'); window.__store.setState({ showDoors: false }) })
  await page.waitForTimeout(300)

  // ============================================================
  // 2. 左侧 / 右侧视图：显示柜体内部分割板侧面位置；目标侧板可点选、可短划线分割，另一侧板不受影响
  // ============================================================
  cab = await cabById(page, regId)
  const leftId = cab.panels.find((p) => p.kind === 'leftSide').id
  const rightId = cab.panels.find((p) => p.kind === 'rightSide').id
  const shelfP = cab.panels.find((p) => p.kind === 'fixedShelf' || p.kind === 'adjustableShelf')
  assert(shelfP, '衣柜缺少层板')
  await page.getByRole('button', { name: '左侧视图' }).click()
  await page.waitForTimeout(450)
  assert((await page.locator('.viewport-badge').last().innerText()).includes('左侧视图'), '左侧视图徽标异常')
  assert(await page.locator(`#view2d-svg [data-part-id="${leftId}"]`).count() === 1, '左侧视图未显示左侧板')
  assert(await page.locator(`#view2d-svg [data-part-id="${rightId}"]`).count() === 0, '左侧视图不应显示右侧板')
  assert(await page.locator(`#view2d-svg [data-part-id="${shelfP.id}"]`).count() === 1, '左侧视图应显示柜内层板的侧面位置')
  assert(await page.locator(`#view2d-svg [data-part-id="${shelfP.id}"]`).getAttribute('data-side-interior') === '1', '侧视图内的层板应标记为内部参考板（不拦截选择侧板）')
  // 侧视图中点层板覆盖的区域：应选中底下的左侧板（内部分割板只用于显示位置）
  const sb = await page.locator(`#view2d-svg [data-part-id="${shelfP.id}"] rect`).first().boundingBox()
  assert(sb, '侧视图层板不可见')
  await page.mouse.click(sb.x + sb.width * 0.5, sb.y + sb.height * 0.5)
  await page.waitForTimeout(250)
  let sel = await st(page, () => window.__store.getState().selection)
  assert(sel?.kind === 'panel' && sel?.id === leftId, `左侧视图中应能选中左侧板，实际 ${JSON.stringify(sel)}`)
  // 左侧视图短划线竖切：只把左侧板一分为二，右侧板不变
  await st(page, () => window.__store.getState().setTool('cut'))
  await page.waitForTimeout(200)
  const lb = await page.locator(`#view2d-svg [data-part-id="${leftId}"] rect`).first().boundingBox()
  const lx = lb.x + lb.width * 0.5
  await dragAbs(page, { x: lx, y: lb.y + lb.height * 0.18 }, { x: lx + 1, y: lb.y + lb.height * 0.62 }, 8)
  await page.waitForTimeout(500)
  cab = await cabById(page, regId)
  assert(cab.panels.filter((p) => p.kind === 'leftSide' && p.name.startsWith('左侧板·切')).length === 2, '左侧视图短划线未把左侧板分成两块')
  assert(!cab.panels.some((p) => p.name.startsWith('右侧板·切')), '左侧视图切割不应切到右侧板')
  assert(cab.panels.some((p) => p.id === rightId), '右侧板应保持整体')
  // 切出的两块可分别单点选中（同步到 3D 同一份数据）
  await st(page, () => window.__store.getState().setTool('select'))
  await page.waitForTimeout(300)
  cab = await cabById(page, regId)
  const lps = cab.panels.filter((p) => p.kind === 'leftSide' && p.name.startsWith('左侧板·切'))
  assert(lps.length === 2, '左侧板切块数量异常')
  for (const p of lps) {
    const box = await page.locator(`#view2d-svg [data-part-id="${p.id}"] rect`).first().boundingBox()
    assert(box, `切块 ${p.name} 不可见`)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(220)
    const s = await st(page, () => window.__store.getState().selection)
    assert(s?.kind === 'panel' && s?.id === p.id, `切块 ${p.name} 不能单独选中：${JSON.stringify(s)}`)
  }
  log('左侧视图：显示内部分割板侧面位置；短划线把左侧板分成两块独立板件（各自可选中），右侧板不变 OK')

  await page.getByRole('button', { name: '右侧视图' }).click()
  await page.waitForTimeout(450)
  assert((await page.locator('.viewport-badge').last().innerText()).includes('右侧视图'), '右侧视图徽标异常')
  assert(await page.locator(`#view2d-svg [data-part-id="${rightId}"]`).count() === 1, '右侧视图未显示右侧板')
  assert(await page.locator(`#view2d-svg [data-part-id="${leftId}"]`).count() === 0 && await page.locator(`#view2d-svg [data-part-id="${lps[0].id}"]`).count() === 0, '右侧视图不应显示左侧板 / 左侧切块')
  assert(await page.locator(`#view2d-svg [data-part-id="${shelfP.id}"]`).count() === 1, '右侧视图应显示柜内层板的侧面位置')
  log('右侧视图：显示右侧板 + 内部分割板侧面位置，不显示左侧板 OK')

  // 撤销左侧板切割，恢复原始单块侧板
  await st(page, () => window.__store.getState().undo())
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  assert(cab.panels.find((p) => p.id === leftId) && !cab.panels.some((p) => p.name.startsWith('左侧板·切')), '撤销后左侧板应恢复为整块')

  // ============================================================
  // 3. 主界面（正视图）切割：只划一小段直线也能把板件整块一分为二；切割时门板/抽屉临时隐藏
  // ============================================================
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(450)
  await st(page, () => window.__store.setState({ showDoors: true }))
  await page.waitForTimeout(250)
  await st(page, () => window.__store.getState().setTool('cut'))
  await page.waitForTimeout(300)
  assert(await page.locator('#view2d-svg [data-door-id]').count() === 0, '切割工具下门板应临时隐藏')
  assert(await page.locator('#view2d-svg [data-drawer-id]').count() === 0, '切割工具下抽屉应临时隐藏')
  const bb = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  assert(bb, '正视图背板不可见')
  const cutY = bb.y + bb.height * 0.42
  // 只划 12% 柜宽的一小段水平线
  await dragAbs(page, { x: bb.x + bb.width * 0.44, y: cutY }, { x: bb.x + bb.width * 0.56, y: cutY + 1 }, 6)
  await page.waitForTimeout(600)
  cab = await cabById(page, regId)
  const cutLeft = cab.panels.filter((p) => p.kind === 'leftSide' && p.name.startsWith('左侧板·切'))
  const cutRight = cab.panels.filter((p) => p.kind === 'rightSide' && p.name.startsWith('右侧板·切'))
  const cutBack = cab.panels.filter((p) => p.kind === 'back' && p.name.startsWith('背板·切'))
  assert(cutLeft.length === 2, `正视图短划线后左侧板应一分为二：${cab.panels.filter((p) => p.kind === 'leftSide').map((p) => p.name)}`)
  assert(cutRight.length === 2, `正视图短划线后右侧板应一分为二：${cab.panels.filter((p) => p.kind === 'rightSide').map((p) => p.name)}`)
  assert(cutBack.length === 2, `正视图短划线后背板应一分为二：${cab.panels.filter((p) => p.kind === 'back').map((p) => p.name)}`)
  const cutToast = await st(page, () => window.__store.getState().toast ?? '')
  assert(cutToast.includes('已切割') && cutToast.includes('一分为二'), `切割提示异常：${cutToast}`)
  // 切完每块是独立板件（id 不同），可分别选中
  await st(page, () => window.__store.getState().setTool('select'))
  await page.waitForTimeout(350)
  assert(await page.locator('#view2d-svg [data-door-id]').count() >= 1, '切回选择工具后门板应恢复显示')
  await st(page, () => window.__store.setState({ showDoors: false }))
  await page.waitForTimeout(300)
  const cutPairs = [[cutLeft[0], cutLeft[1]], [cutRight[0], cutRight[1]]]
  for (const pair of cutPairs) {
    const ids = new Set()
    for (const p of pair) {
      const box = await page.locator(`#view2d-svg [data-part-id="${p.id}"] rect`).first().boundingBox()
      assert(box, `切块 ${p.name} 不可见`)
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await page.waitForTimeout(200)
      const s = await st(page, () => window.__store.getState().selection)
      assert(s?.kind === 'panel' && s?.id === p.id, `切块 ${p.name} 不能单独选中：${JSON.stringify(s)}`)
      ids.add(s.id)
    }
    assert(ids.size === 2, '切出的两块应是两个独立板件')
  }
  log(`主界面短划线切割：仅划 12% 柜宽，左侧板/右侧板/背板均一分为二（共 ${cutLeft.length + cutRight.length + cutBack.length} 块独立板件），可分别点选；切割时门板和抽屉临时隐藏 OK`)
  // 撤销切割恢复原柜
  await st(page, () => window.__store.getState().undo())
  await page.waitForTimeout(350)
  cab = await cabById(page, regId)
  assert(cab.panels.find((p) => p.id === leftId) && !cab.panels.some((p) => p.name.startsWith('左侧板·切')), '撤销后应恢复整块板件')

  // ============================================================
  // 4. 正视图画分隔线（画柜）：生成层板/竖隔板，切 3D 视图数据同步
  // ============================================================
  await st(page, () => window.__store.setState({ showDoors: false }))
  await st(page, () => { const s = window.__store.getState(); s.setTool('add'); s.setAddKind('shelf') })
  await page.waitForTimeout(300)
  const bb2 = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  const beforePanels = (await cabById(page, regId)).panels.length
  const hy = bb2.y + bb2.height * 0.33
  await dragAbs(page, { x: bb2.x + bb2.width * 0.14, y: hy }, { x: bb2.x + bb2.width * 0.86, y: hy + 2 }, 8)
  await page.waitForTimeout(500)
  cab = await cabById(page, regId)
  const divBoards = cab.panels.filter((p) => p.name.startsWith('画线层板'))
  assert(divBoards.length >= 1 && cab.panels.length > beforePanels, '正视图画横线未生成层板')
  assert(divBoards.every((p) => p.kind === 'fixedShelf'), '画线生成的层板类型应为固定层板')
  assert(await st(page, () => window.__store.getState().selection?.id === window.__store.getState().project.cabinets.find((c) => !c.freeform).panels.find((p) => p.name.startsWith('画线层板'))?.id), '画线后应选中生成的层板')
  // 切到 3D：同一份数据（新层板存在）且正常渲染
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(800)
  assert(await page.locator('.viewport canvas').count() === 1 && errors.length === 0, '3D 视图渲染报错：' + errors.join(' | '))
  const in3d = await st(page, () => {
    const c = window.__store.getState().project.cabinets.find((x) => !x.freeform)
    return c.panels.filter((p) => p.name.startsWith('画线层板')).map((p) => ({ id: p.id, kind: p.kind, custom: !!p.customized }))
  })
  assert(in3d.length === divBoards.length && in3d.every((p) => p.kind === 'fixedShelf'), '3D 视图数据未同步正视图画的层板')
  log(`正视图画分隔线：生成 ${divBoards.length} 块层板并自动选中；切到 3D 后同步为层板（同一份数据，渲染正常） OK`)

  // ============================================================
  // 5. 加板按笔触：2D 拖多长生成多长（背景板宽×高 = 笔触、自由层板长 = 笔触水平长度、深 400）
  // ============================================================
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(450)
  await st(page, () => { const s = window.__store.getState(); s.setTool('add'); s.setAddKind('board') })
  await page.waitForTimeout(300)
  const svgBox = await page.locator('#view2d-svg').boundingBox()
  assert(svgBox, '2D 画布不可见')
  const boardBefore = await st(page, () => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    return { ff: ff?.id ?? null, n: ff?.panels.length ?? 0 }
  })
  const bA = { x: svgBox.x + svgBox.width * 0.78, y: svgBox.y + svgBox.height * 0.26 }
  const bB = { x: bA.x + svgBox.width * 0.13, y: bA.y + svgBox.height * 0.13 }
  const bMa = await mmPoint(page, bA.x, bA.y)
  const bMb = await mmPoint(page, bB.x, bB.y)
  await page.mouse.move(bA.x, bA.y)
  await page.mouse.down()
  await page.mouse.move((bA.x + bB.x) / 2, (bA.y + bB.y) / 2, { steps: 4 })
  await page.waitForTimeout(200)
  assert(await page.locator('.add-preview').count() === 1, '2D 拖动加板未出现笔触预览')
  const prevTxt = (await page.locator('.add-preview').innerText().catch(() => '')) || (await page.locator('.add-preview text').textContent().catch(() => '')) || ''
  assert(prevTxt.includes('背景板'), `笔触预览文案应提示背景板尺寸：${prevTxt}`)
  await page.mouse.move(bB.x, bB.y, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(500)
  const boardNow = await st(page, () => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    const p = ff?.panels[ff.panels.length - 1]
    return { ff: ff?.id, n: ff?.panels.length, panel: p ? { id: p.id, name: p.name, size: p.size, pos: p.position } : null, toast: window.__store.getState().toast ?? '', tool: window.__store.getState().tool }
  })
  assert(boardNow.ff && boardNow.n === boardBefore.n + 1 && boardNow.panel, '2D 拖动加板未生成背景板')
  assert(boardNow.panel.name.startsWith('背景板'), `加板生成的应为背景板：${boardNow.panel.name}`)
  const expW = Math.abs(bMb.x - bMa.x)
  const expH = Math.abs(bMb.y - bMa.y)
  assert(Math.abs(boardNow.panel.size[0] - expW) <= Math.max(70, expW * 0.12), `背景板宽度应≈笔触长度 ${Math.round(expW)}mm，实际 ${boardNow.panel.size[0]}`)
  assert(Math.abs(boardNow.panel.size[1] - expH) <= Math.max(70, expH * 0.12), `背景板高度应≈笔触高度 ${Math.round(expH)}mm，实际 ${boardNow.panel.size[1]}`)
  assert(boardNow.toast.includes('已按笔触生成') && boardNow.toast.includes('背景板'), `加板提示应为已按笔触生成：${boardNow.toast}`)
  assert(boardNow.tool === 'add', '按笔触加板后应保持加板工具，方便连续添加')
  log(`2D 笔触加背景板：拖动 ${Math.round(expW)}×${Math.round(expH)}mm → 生成 ${boardNow.panel.size[0]}×${boardNow.panel.size[1]}mm 背景板（笔触画多长就多长） OK`)

  // 自由层板按笔触水平长度生成（深 400）——加完背景板后图幅缩放可能变化，重新按当前背板像素宽换算
  await page.locator('.toolbar [data-add-kind="shelf"]').click()
  await page.waitForTimeout(250)
  const bb4 = await page.locator(`#view2d-svg [data-part-id="${boardNow.panel.id}"] rect`).first().boundingBox()
  assert(bb4 && bb4.width > 10, '背景板在 2D 中不可见')
  const sA = { x: bb4.x + bb4.width * 0.1, y: bb4.y + bb4.height * 0.25 }
  const sB = { x: bb4.x + bb4.width * 1.05, y: sA.y + 1 }
  const sMa = await mmPoint(page, sA.x, sA.y)
  const sMb = await mmPoint(page, sB.x, sB.y)
  const expLen = Math.abs(sMb.x - sMa.x)
  await dragAbs(page, sA, sB, 8)
  await page.waitForTimeout(500)
  const shelfNow = await st(page, () => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    const p = ff?.panels[ff.panels.length - 1]
    return { name: p?.name, size: p?.size, pos: p?.position, toast: window.__store.getState().toast ?? '', selected: window.__store.getState().selectedCabinetId }
  })
  assert(shelfNow.name?.startsWith('自由层板'), `2D 笔触加层板未生成自由层板：${shelfNow.name}`)
  assert(Math.abs(shelfNow.size[0] - expLen) <= Math.max(70, expLen * 0.12), `自由层板长度应≈笔触长度 ${Math.round(expLen)}mm，实际 ${shelfNow.size[0]}`)
  assert(shelfNow.size[2] === 400, `自由层板深度应为 400mm，实际 ${shelfNow.size[2]}`)
  assert(shelfNow.toast.includes('已按笔触生成') && shelfNow.toast.includes('自由层板'), `层板笔触提示异常：${shelfNow.toast}`)
  log(`2D 笔触加层板：拖动 ${Math.round(expLen)}mm → 自由层板 ${shelfNow.size[0]}×${shelfNow.size[1]}×${shelfNow.size[2]}mm OK`)

  // ============================================================
  // 6. 组件笔触添加：自定义板件 / 五金（点哪移到哪，继续点可换位置，点它本身或 Esc 结束）
  // ============================================================
  await st(page, ([id]) => { const s = window.__store.getState(); s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(id); s.selectPart(null) }, [regId])
  await page.waitForTimeout(350)
  await tab(page, '板件')
  const panelsBefore = (await cabById(page, regId)).panels.length
  await page.locator('.lib-item').filter({ hasText: '自定义板件' }).first().click()
  await page.waitForTimeout(380)
  // 新交互：点击自定义板件只进入待放置（不自动出现在柜里），点柜内格子才创建
  const ppBoard0 = await st(page, () => window.__store.getState().penPlace)
  assert(ppBoard0?.kind === 'board' && ppBoard0?.pending === true, `点击自定义板件后应进入待放置：${JSON.stringify(ppBoard0)}`)
  assert((await cabById(page, regId)).panels.length === panelsBefore, '待放置自定义板件不应自动出现')
  const bb3 = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  // 点柜内左下：板件在点击处按格子创建
  const t1 = { x: bb3.x + bb3.width * 0.28, y: bb3.y + bb3.height * 0.78 }
  await page.mouse.click(t1.x, t1.y)
  await page.waitForTimeout(480)
  cab = await cabById(page, regId)
  assert(cab.panels.length === panelsBefore + 1, '点空格后添加自定义板件失败')
  const customP = cab.panels.find((p) => p.id === ppBoard0.id)
  assert(customP, '点空格后未创建自定义板件')
  let pp = await st(page, () => window.__store.getState().penPlace)
  assert(pp?.kind === 'board' && pp?.id === customP.id && !pp?.pending, `点空格放置后应进入笔触放置：${JSON.stringify(pp)}`)
  let cp = cab.panels.find((p) => p.id === customP.id)
  const expX = (t1.x - bb3.x) / bb3.width * cab.width
  const expY = (bb3.y + bb3.height - t1.y) / bb3.height * cab.height
  // 点柜内左下 → 落在左侧大格（18..891 → 宽 873，中心 454.5）：板件按格子铺满该格宽度、居中，高度放在点击处
  assert(Math.abs(cp.size[0] - 873) <= 12, `自定义板件应按点击处格子铺满宽度（≈873）：实际 ${cp.size[0]}`)
  assert(Math.abs(cp.position[0] - 454.5) <= 12, `自定义板件应居中于点击处格子（≈454.5）：实际 ${Math.round(cp.position[0])}`)
  assert(Math.abs(cp.position[1] - expY) <= 30, `自定义板件高度应放在点击处：期望≈${Math.round(expY)} 实际 ${Math.round(cp.position[1])}`)
  void expX
  pp = await st(page, () => window.__store.getState().penPlace)
  assert(pp?.kind === 'board' && pp?.id === customP.id, '笔触放置后应保持笔触状态可继续点按换位置')
  log(`自定义板件笔触放置：点击后移到 (${Math.round(cp.position[0])}，${Math.round(cp.position[1])})mm OK`)
  // 再点另一处：同一块板件继续移动
  const t2 = { x: bb3.x + bb3.width * 0.72, y: bb3.y + bb3.height * 0.30 }
  await page.mouse.click(t2.x, t2.y)
  await page.waitForTimeout(450)
  const cp2 = (await cabById(page, regId)).panels.find((p) => p.id === customP.id)
  assert(Math.abs(cp2.position[0] - cp.position[0]) > 20 || Math.abs(cp2.position[1] - cp.position[1]) > 20, '笔触放置再点另一处未移动')
  // 换到右列格子：宽度 / 居中位置随格子重新适配
  assert(Math.abs(cp2.size[0] - 873) <= 12 && cp2.position[0] > 900, `自定义板件换到右列应按右侧格子适配：${cp2.size[0]} / x=${cp2.position[0]}`)
  assert((await cabById(page, regId)).panels.length === panelsBefore + 1, '笔触放置换位置不应复制多块板件')
  // 点击它本身：笔触仍在（按点击处所在格子重新适配），不取消、不复制
  const selfBox = await page.locator(`#view2d-svg [data-part-id="${customP.id}"] rect`).first().boundingBox()
  assert(selfBox, '自定义板件在 2D 中不可见')
  await page.mouse.click(selfBox.x + selfBox.width / 2, selfBox.y + Math.max(1.2, selfBox.height / 2))
  await page.waitForTimeout(450)
  let stNow = await st(page, () => window.__store.getState())
  assert(stNow.penPlace?.kind === 'board' && stNow.penPlace?.id === customP.id, `点击板件自身后应保持笔触放置（按格子继续适配）：${JSON.stringify(stNow.penPlace)}`)
  assert(stNow.selection?.kind === 'panel' && stNow.selection?.id === customP.id, `点击板件自身后应选中该板件：${JSON.stringify(stNow.selection)}`)
  assert(stNow.project.cabinets.find((c) => c.id === regId).panels.length === panelsBefore + 1, '点击板件自身不应复制板件')
  const cpSelf = stNow.project.cabinets.find((c) => c.id === regId).panels.find((p) => p.id === customP.id)
  assert(cpSelf.size[0] >= 300, `板件按点击格子适配宽度异常：${cpSelf.size[0]}`)
  // Esc 结束笔触，选中保留
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  stNow = await st(page, () => window.__store.getState())
  assert(stNow.penPlace === null, 'Esc 未结束板件笔触放置')
  assert(stNow.selection?.kind === 'panel' && stNow.selection?.id === customP.id, 'Esc 结束笔触后应保留选中该板件')
  log('自定义板件笔触放置：继续点按格子重新适配且不复制；点击自身不取消；Esc 结束并保留选中 OK')

  // 基础五金（灯带）笔触放置
  await tab(page, '五金')
  const hwBefore = (await cabById(page, regId)).hardware.length
  await page.locator('.lib-item').filter({ hasText: '灯带' }).first().click()
  await page.waitForTimeout(380)
  // 新交互：点击灯带只进入待放置（不自动出现），点柜内格子才创建并按格适配
  const ppHw0 = await st(page, () => window.__store.getState().penPlace)
  assert(ppHw0?.kind === 'hardware' && ppHw0?.pending === true, `点击灯带后应进入待放置：${JSON.stringify(ppHw0)}`)
  assert((await cabById(page, regId)).hardware.length === hwBefore, '待放置五金不应自动出现')
  const ht = { x: bb3.x + bb3.width * 0.42, y: bb3.y + bb3.height * 0.52 }
  await page.mouse.click(ht.x, ht.y)
  await page.waitForTimeout(480)
  cab = await cabById(page, regId)
  assert(cab.hardware.length === hwBefore + 1, '点空格后添加基础五金灯带失败')
  const hw = cab.hardware.find((h) => h.id === ppHw0.id)
  assert(hw, '点空格后未创建灯带五金')
  pp = await st(page, () => window.__store.getState().penPlace)
  assert(pp?.kind === 'hardware' && pp?.id === hw.id && !pp?.pending, `点空格放置后应进入笔触放置：${JSON.stringify(pp)}`)
  const hb = await page.locator(`#view2d-svg [data-part-id="${hw.id}"] rect`).first().boundingBox()
  assert(hb, '灯带在 2D 中不可见')
  const hw2 = (await cabById(page, regId)).hardware.find((h) => h.id === hw.id)
  const hExpY = (bb3.y + bb3.height - ht.y) / bb3.height * cab.height
  // 默认衣柜点击处位于左列格子（约 x 18..891）：通长灯带按格子居中（≈454.5）并铺满格子宽（≈873）
  assert(Math.abs(hw2.position[0] - 454.5) <= 12, `通长灯带应按格子居中放置：期望≈454.5 实际 ${Math.round(hw2.position[0])}`)
  assert(Math.abs(hw2.position[1] - hExpY) <= 35, `五金高度应放在点击处：期望≈${Math.round(hExpY)} 实际 ${Math.round(hw2.position[1])}`)
  assert(Math.abs(hw2.size[0] - 873) <= 12, `通长灯带长度应铺满点击处格子宽（≈873）：实际 ${Math.round(hw2.size[0])}`)
  assert((await st(page, () => window.__store.getState().penPlace?.id)) === hw.id, '五金笔触放置后应保持可继续点按')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert(await st(page, () => window.__store.getState().penPlace === null), 'Esc 未结束五金笔触放置')
  log(`基础五金笔触放置：灯带移到 (${Math.round(hw2.position[0])}，${Math.round(hw2.position[1])})mm，可继续点按、Esc 结束 OK`)

  // ============================================================
  // 6.5 参数化抽屉产品（普通木抽屉）：安装后同样按笔触放置；换分块按分块适配并保留产品型号与结构参数
  // ============================================================
  await st(page, () => { const s = window.__store.getState(); s.setView('front'); s.setTool('select'); s.setSelectScope('part') })
  await page.waitForTimeout(300)
  const drRes = await st(page, ([id]) => {
    const s = window.__store.getState()
    const r = s.addHardwareProduct(id, 'hw-drawer-wood', { force: true })
    const st2 = window.__store.getState()
    const c = st2.project.cabinets.find((x) => x.id === id)
    const d = c.drawers.find((x) => x.id === r.id)
    return {
      ok: r.ok, kind: r.kind, id: r.id, pen: st2.penPlace, sel: st2.selection,
      drawer: d ? { id: d.id, productId: d.productId, size: d.size, pos: d.position, sideT: d.sideThickness, bottomT: d.bottomThickness, backT: d.backThickness, gap: d.gap, slide: d.slideLength, soft: d.softClose, frontT: d.frontThickness } : null,
      drawers: c.drawers.length, panels: c.panels.length,
    }
  }, [regId])
  assert(drRes.ok && drRes.kind === 'drawer' && drRes.id && drRes.drawer, `参数化抽屉安装失败：${JSON.stringify(drRes)}`)
  assert(drRes.drawer.productId === 'hw-drawer-wood', `参数化抽屉应带产品型号：${drRes.drawer.productId}`)
  assert(drRes.pen?.kind === 'drawer' && drRes.pen?.id === drRes.id, `参数化抽屉安装后应进入笔触放置：${JSON.stringify(drRes.pen)}`)
  assert(drRes.sel?.kind === 'drawer' && drRes.sel?.id === drRes.id, `参数化抽屉安装后应选中该抽屉：${JSON.stringify(drRes.sel)}`)
  const bb5 = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  assert(bb5, '正视图背板不可见')
  const drClick = { x: bb5.x + bb5.width * 0.5, y: bb5.y + bb5.height * 0.12 }
  await page.mouse.click(drClick.x, drClick.y)
  await page.waitForTimeout(500)
  const drAfter = await st(page, ([id, did]) => {
    const st2 = window.__store.getState()
    const c = st2.project.cabinets.find((x) => x.id === id)
    const d = c.drawers.find((x) => x.id === did)
    return {
      pen: st2.penPlace, sel: st2.selection, toast: st2.toast ?? '',
      drawer: d ? { productId: d.productId, size: d.size, pos: d.position, sideT: d.sideThickness, bottomT: d.bottomThickness, backT: d.backThickness, gap: d.gap, slide: d.slideLength, soft: d.softClose, frontT: d.frontThickness } : null,
      drawers: c.drawers.length, samePanels: c.panels.filter((p) => p.groupId === did).length,
    }
  }, [regId, drRes.id])
  assert(drAfter.drawer, '笔触放置后参数化抽屉丢失')
  const d0 = drRes.drawer
  const d1 = drAfter.drawer
  assert(drAfter.drawers === drRes.drawers, `笔触放置参数化抽屉不应复制：${drRes.drawers} → ${drAfter.drawers}`)
  assert(d1.productId === 'hw-drawer-wood', `笔触移动后丢了产品型号：${d1.productId}`)
  assert(d1.sideT === d0.sideT && d1.bottomT === d0.bottomT && d1.backT === d0.backT && d1.gap === d0.gap && d1.soft === d0.soft && d1.frontT === d0.frontT, `笔触移动后结构参数丢失：${JSON.stringify(d0)} → ${JSON.stringify(d1)}`)
  assert(Math.abs(d1.pos[0] - d0.pos[0]) > 5 || Math.abs(d1.pos[1] - d0.pos[1]) > 20, `参数化抽屉未移到点击分块：${d0.pos} → ${d1.pos}`)
  assert(d1.pos[1] > d0.pos[1] + 20, `点击柜内上方，抽屉应移到上方分块：${d0.pos} → ${d1.pos}`)
  assert(drAfter.samePanels === 0, `参数化抽屉由产品模型渲染，不应生成普通抽屉板件：${drAfter.samePanels}`)
  assert(d1.slide <= d1.size[2] + 0.01, `滑轨长度不应超过抽盒深度：${d1.slide} / ${d1.size[2]}`)
  assert(drAfter.pen?.kind === 'drawer' && drAfter.pen?.id === drRes.id, '参数化抽屉笔触放置后应保持可继续点按')
  assert(drAfter.sel?.kind === 'drawer' && drAfter.sel?.id === drRes.id, '参数化抽屉笔触放置后应保持选中')
  assert(drAfter.toast.includes('笔触放置') && drAfter.toast.includes('保留产品型号'), `参数化抽屉笔触提示异常：${drAfter.toast}`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  assert(await st(page, () => window.__store.getState().penPlace === null), 'Esc 未结束参数化抽屉笔触放置')
  log(`参数化抽屉笔触放置：普通木抽屉移到上方分块 (${Math.round(d1.pos[0])}，${Math.round(d1.pos[1])})mm，按分块适配 ${Math.round(d1.size[0])}×${Math.round(d1.size[1])}mm，保留型号与结构参数 OK`)

  // ============================================================
  // 7. 3D 视图：加板按住拖动按笔触生成；切割叠加层可用
  // ============================================================
  await st(page, () => { const s = window.__store.getState(); s.setTool('select') })
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(800)
  await st(page, () => { const s = window.__store.getState(); s.setTool('add'); s.setAddKind('shelf') })
  await page.waitForTimeout(400)
  assert(await page.locator('[data-add-overlay]').count() === 1, '3D 加板工具未显示叠加层')
  const freeBefore = await st(page, () => {
    const ff = window.__store.getState().project.cabinets.find((c) => c.freeform)
    return { id: ff.id, ids: ff.panels.map((p) => p.id) }
  })
  const cb = await page.locator('.viewport canvas').boundingBox()
  assert(cb, '3D 画布不可见')
  const g3a = { x: cb.x + cb.width * 0.12, y: cb.y + cb.height * 0.84 }
  const g3b = { x: cb.x + cb.width * 0.42, y: cb.y + cb.height * 0.84 }
  await page.mouse.move(g3a.x, g3a.y)
  await page.mouse.down()
  await page.mouse.move((g3a.x + g3b.x) / 2, g3a.y, { steps: 5 })
  await page.waitForTimeout(250)
  assert(await page.locator('[data-add-overlay] svg.cut-overlay-svg').count() === 1, '3D 按住拖动画板未出现笔触预览')
  await page.mouse.move(g3b.x, g3b.y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(700)
  const added3d = await st(page, ([ids]) => {
    const s = window.__store.getState()
    const ff = s.project.cabinets.find((c) => c.freeform)
    const p = ff.panels.find((q) => !ids.includes(q.id))
    return { panel: p ? { id: p.id, name: p.name, size: p.size } : null, toast: s.toast ?? '' }
  }, [freeBefore.ids])
  assert(added3d.panel, '3D 按住拖动加板未生成新板件')
  assert(added3d.panel.name.startsWith('自由层板'), `3D 笔触加板应为自由层板：${added3d.panel.name}`)
  assert(added3d.toast.includes('已按笔触生成') && added3d.panel.size[2] === 400, `3D 笔触加板提示/深度异常：${added3d.toast} / ${JSON.stringify(added3d.panel.size)}`)
  assert(added3d.panel.size[0] >= 200, `3D 笔触层板长度应按拖动笔触生成：${added3d.panel.size[0]}`)
  log(`3D 加板按住拖动：按笔触生成自由层板 ${added3d.panel.size[0]}×${added3d.panel.size[1]}×${added3d.panel.size[2]}mm OK`)

  await st(page, () => window.__store.getState().setTool('cut'))
  await page.waitForTimeout(350)
  assert(await page.locator('[data-cut-overlay]').count() === 1, '3D 切割工具未显示切割叠加层')
  await st(page, () => window.__store.getState().setTool('select'))
  await page.waitForTimeout(250)
  assert(errors.length === 0, '页面报错：' + errors.join(' | '))
  log('3D 视图：加板笔触 / 切割叠加层正常，无页面报错 OK')
  log('ALL PASSED')
  await browser.close()
} catch (e) {
  console.error('[p11] FAILED:', e instanceof Error ? e.message : e)
  if (errors.length) console.error('[p11] 页面错误:', errors.join(' | '))
  await browser.close()
  process.exit(1)
}
