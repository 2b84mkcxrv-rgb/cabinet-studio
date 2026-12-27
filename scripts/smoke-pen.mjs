import { chromium } from 'playwright-core'
import { decodePng } from './png-utils.mjs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[pen]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const blur = (page) => page.evaluate(() => { const a = document.activeElement; if (a && a.blur) a.blur() })
const center = async (locator) => {
  const box = await locator.boundingBox()
  assert(box, '元素没有可见位置')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
}
const dragBy = async (page, from, dx, dy) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8, { steps: 1 })
  await page.mouse.up()
  await page.waitForTimeout(250)
}
const pickTool = async (page, name) => {
  await page.locator('.toolbar-center .tool-btn').filter({ hasText: name }).first().click()
  await page.waitForTimeout(150)
}
const pickScope = async (page, scope) => {
  await page.locator(`.scope-switch button[data-scope="${scope}"]`).click()
  await page.waitForTimeout(150)
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.catalog-card')
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(700)

  const cab = () => page.evaluate(() => window.__store.getState().project.cabinets[0])
  const ui = () => page.evaluate(() => {
    const s = window.__store.getState()
    return { scope: s.selectScope, tool: s.tool, sel: s.selection, addKind: s.addKind, doors: s.showDoors, cabs: s.project.cabinets.length }
  })

  // === 1. 顶部「选择：组件 / 整体」切换与点击选择范围 ===
  assert(await page.locator('.scope-switch').count() === 1, '顶部缺少「选择组件 / 整体」切换')
  assert((await ui()).scope === 'part', '默认选择目标应为组件')
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(400)
  // 2D 视图也遵循门板显示开关：先隐藏门板便于点选内部板件
  await page.locator('.toolbar [title="隐藏门板"]').click()
  await page.waitForTimeout(250)
  let c = await cab()
  const leftId = c.panels.find((p) => p.kind === 'leftSide').id
  const rightId = c.panels.find((p) => p.kind === 'rightSide').id
  const leftRect = page.locator(`#view2d-svg [data-part-id="${leftId}"] rect`).first()
  await page.mouse.click((await center(leftRect)).x, (await center(leftRect)).y)
  await page.waitForTimeout(200)
  let s = await ui()
  assert(s.sel?.kind === 'panel' && s.sel?.id === leftId, `组件模式点击左侧板未选中：${JSON.stringify(s.sel)}`)
  log('组件模式：点击左侧板只选中该板件')

  // 组件模式改材质：只影响选中的左侧板
  const matSec = page.locator('.properties .prop-section').filter({ hasText: '颜色与材质' })
  await matSec.scrollIntoViewIfNeeded()
  await matSec.locator('.material-chip[data-material-id="walnut"]').click()
  await page.waitForTimeout(250)
  c = await cab()
  assert(c.panels.find((p) => p.id === leftId).materialId === 'walnut', '组件模式改材质未应用到选中板件')
  assert(c.panels.find((p) => p.id === rightId).materialId === 'white', '组件模式改材质误改了其他板件')
  log('组件模式换材质/纹理：只改选中左侧板')

  // 整体模式：点击任意板件仍选中整个柜体，改材质作用于整柜
  await pickScope(page, 'whole')
  s = await ui()
  assert(s.sel === null, '切到整体选择后未清空部件选中')
  await page.mouse.click((await center(leftRect)).x, (await center(leftRect)).y)
  await page.waitForTimeout(200)
  s = await ui()
  assert(s.sel === null && s.scope === 'whole', `整体模式点击板件不应选中单个部件：${JSON.stringify(s)}`)
  const targetLabel = await matSec.locator('.material-target').innerText()
  assert(targetLabel.includes('整个柜体'), `整体模式材质目标提示不正确：${targetLabel}`)
  await matSec.locator('.material-chip[data-material-id="gray"]').click()
  await page.waitForTimeout(250)
  c = await cab()
  assert(c.panels.every((p) => p.materialId === 'gray') && c.doors.every((d) => d.materialId === 'gray') && c.drawers.every((d) => d.materialId === 'gray'), '整体模式换材质未应用到整柜全部板件/门板/抽屉')
  assert(c.hardware.some((h) => h.materialId !== 'gray'), '整体改色不应改掉五金自身材质')
  log('整体模式：点板件仍选整柜，换材质作用于整柜（五金保持自身材质）')

  // 3D 视图帮助文案随选择目标变化
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(500)
  assert((await page.locator('.viewport-help').innerText()).includes('选择整体'), '3D 整体模式帮助文案未显示')
  // === 2. 2D 调整尺寸：选中板件拖蓝色手柄，自动吸附并保持另一面不动 ===
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(400)
  await pickScope(page, 'part')
  await page.mouse.click((await center(leftRect)).x, (await center(leftRect)).y)
  await page.waitForTimeout(200)
  s = await ui()
  assert(s.sel?.id === leftId, '切回组件后点击左侧板未选中')
  c = await cab()
  const leftBefore = c.panels.find((p) => p.id === leftId)
  const rightHandle = page.locator(`.resize-handle[data-resize-target="panel"][data-resize-id="${leftId}"][data-resize-axis="0"][data-resize-sign="1"]`)
  assert(await rightHandle.count() === 1, '选中板件后未出现可拖动的缩放手柄')
  const hCenter = await center(rightHandle)
  await dragBy(page, hCenter, 90, 0)
  c = await cab()
  const leftAfter = c.panels.find((p) => p.id === leftId)
  assert(leftAfter.size[0] > leftBefore.size[0] + 30, `拖动右侧手柄后板件宽度未明显增加：${leftBefore.size[0]} → ${leftAfter.size[0]}`)
  assert(Math.abs(leftAfter.position[0] - leftAfter.size[0] / 2) < 0.01, '拖右侧手柄应保持左面固定')
  assert(leftAfter.customized === true, '拖动手柄调整尺寸后未标记 customized')
  assert(Math.abs(leftAfter.size[0] % 5) < 0.001, `尺寸未按 5mm 网格吸附：${leftAfter.size[0]}`)
  log('2D 板件缩放手柄：宽度', leftBefore.size[0], '→', leftAfter.size[0], '，左面固定，5mm 吸附')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  c = await cab()
  assert(Math.abs(c.panels.find((p) => p.id === leftId).size[0] - leftBefore.size[0]) < 0.001, 'Ctrl+Z 未撤销手柄缩放')
  log('手柄缩放可 Ctrl+Z 撤销')

  // 整柜整体模式：拖动整柜手柄调整柜体宽度
  await pickScope(page, 'whole')
  c = await cab()
  const cabWBefore = c.width
  const cabHandle = page.locator('.resize-handle[data-resize-target="cabinet"][data-resize-axis="0"][data-resize-sign="1"]')
  assert(await cabHandle.count() === 1, '整体选择模式未显示整柜缩放手柄')
  await dragBy(page, await center(cabHandle), 70, 0)
  c = await cab()
  assert(c.width > cabWBefore + 20, `拖动整柜手柄后宽度未增加：${cabWBefore} → ${c.width}`)
  assert(Math.abs(c.position[0]) < 0.001, '拖整柜右侧手柄不应移动柜体原点')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert(Math.abs((await cab()).width - cabWBefore) < 0.001, 'Ctrl+Z 未撤销整柜缩放')
  log('2D 整柜缩放手柄：宽度', cabWBefore, '→ 可拖动并可撤销')

  // === 3. 加板工具：点柜体内部加层板 / 竖隔板 ===
  await pickScope(page, 'part')
  await pickTool(page, '加板')
  assert(await page.locator('.tool-options').count() === 1, '加板工具未显示层板/隔板切换')
  c = await cab()
  const backId = c.panels.find((p) => p.kind === 'back').id
  const backRect = page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first()
  const backBox = await backRect.boundingBox()
  assert(backBox, '背板不可见')
  const countBeforeAdd = c.panels.length
  await page.mouse.click(backBox.x + backBox.width * 0.3, backBox.y + backBox.height * 0.62)
  await page.waitForTimeout(350)
  c = await cab()
  let addedShelf = c.panels.find((p) => p.name.startsWith('手加层板'))
  assert(addedShelf && c.panels.length === countBeforeAdd + 1, '加点内部未生成手加层板')
  assert(addedShelf.customized === true && addedShelf.kind === 'fixedShelf', '手加层板属性不正确')
  assert((await ui()).sel?.id === addedShelf.id, '添加层板后未选中新板件以便继续用笔调尺寸')
  // 切换到隔板再点内部
  await page.locator('.tool-options button[data-add-kind="divider"]').click()
  await page.waitForTimeout(150)
  await page.mouse.click(backBox.x + backBox.width * 0.72, backBox.y + backBox.height * 0.5)
  await page.waitForTimeout(350)
  c = await cab()
  const addedDivider = c.panels.find((p) => p.name.startsWith('手加隔板'))
  assert(addedDivider && c.panels.length === countBeforeAdd + 2, '点内部未生成手加竖隔板')
  assert(addedDivider.kind === 'divider' && addedDivider.position[0] > addedShelf.position[0], '手加竖隔板位置不正确')
  // 改柜体宽度重算后手动加的格子仍保留
  await page.evaluate(({ id, w }) => window.__store.getState().updateCabinet(id, { width: w }), { id: c.id, w: c.width + 120 })
  await page.waitForTimeout(350)
  c = await cab()
  assert(c.panels.some((p) => p.id === addedShelf.id) && c.panels.some((p) => p.id === addedDivider.id), '重算柜体后手加板件丢失')
  assert(c.panels.find((p) => p.id === addedShelf.id).position[1] === addedShelf.position[1], '重算后手加层板高度被重置')
  log('手写笔加板：点内部加层板 + 竖隔板，重算后保留')

  // === 4. 开合工具：点门板 / 抽屉切换打开与关闭；双击也可切换 ===
  await pickTool(page, '开合')
  // 显示门板再点门
  await page.locator('.toolbar [title="显示门板"]').click()
  await page.waitForTimeout(250)
  c = await cab()
  const doorId = c.doors[0].id
  const doorG = page.locator(`#view2d-svg [data-door-id="${doorId}"]`)
  await page.mouse.click((await center(doorG)).x, (await center(doorG)).y)
  await page.waitForTimeout(250)
  assert((await cab()).doors[0].isOpen === true, '开合工具点击门板未打开')
  await page.mouse.click((await center(doorG)).x, (await center(doorG)).y)
  await page.waitForTimeout(250)
  assert((await cab()).doors[0].isOpen === false, '再次点击门板未关闭')
  // 抽屉：先隐藏门板，点抽屉面板
  await page.locator('.toolbar [title="隐藏门板"]').click()
  await page.waitForTimeout(250)
  c = await cab()
  const drawerId = c.drawers[0].id
  const drawerFront = c.panels.find((p) => p.kind === 'drawerFront' && p.groupId === drawerId)
  assert(drawerFront, '找不到抽屉面板')
  const dfRect = page.locator(`#view2d-svg [data-part-id="${drawerFront.id}"] rect`).first()
  await page.mouse.click((await center(dfRect)).x, (await center(dfRect)).y)
  await page.waitForTimeout(250)
  assert((await cab()).drawers[0].extension > 0, '开合工具点击抽屉未拉出')
  await page.mouse.click((await center(dfRect)).x, (await center(dfRect)).y)
  await page.waitForTimeout(250)
  assert((await cab()).drawers[0].extension === 0, '再次点击抽屉未收回')
  // 选择工具下双击门板 = 进入编辑界面（不切换开合；开合请用「开合」工具单击 / 双击）
  await pickTool(page, '选择')
  await page.locator('.toolbar [title="显示门板"]').click()
  await page.waitForTimeout(250)
  await page.mouse.dblclick((await center(doorG)).x, (await center(doorG)).y)
  await page.waitForTimeout(350)
  const quickId = await page.evaluate(() => window.__store.getState().cabinetQuick)
  assert(quickId && quickId === (await cab()).id, '选择工具双击门板应进入编辑界面')
  assert((await cab()).doors[0].isOpen === false, '选择工具双击门板不应切换开合')
  await page.evaluate(() => { const s = window.__store.getState(); s.closeCabinetQuick(); s.setSelectScope('part') })
  await page.waitForTimeout(250)
  await page.locator('.toolbar [title="隐藏门板"]').click()
  await page.waitForTimeout(250)
  log('开合：开合工具点击门/抽屉切换、选择工具双击门板进入编辑界面（不切换开合）')

  // === 5. 切割工具：划直线自动吸附水平/竖直，把板件一分为二 ===
  await pickScope(page, 'part')
  await page.evaluate(() => window.__store.getState().selectPart(null))
  await pickTool(page, '切割')
  c = await cab()
  const panelsBeforeCut = c.panels.length
  const oldLeftId = c.panels.find((p) => p.kind === 'leftSide').id
  const backBox2 = await page.locator(`#view2d-svg [data-part-id="${c.panels.find((p) => p.kind === 'back').id}"] rect`).first().boundingBox()
  assert(backBox2, '切割前背板不可见')
  const cs = { x: backBox2.x - 18, y: backBox2.y + backBox2.height * 0.32 }
  const ce = { x: backBox2.x + backBox2.width + 18, y: cs.y + 14 }
  await page.mouse.move(cs.x, cs.y)
  await page.mouse.down()
  await page.mouse.move((cs.x + ce.x) / 2, (cs.y + ce.y) / 2, { steps: 4 })
  await page.waitForTimeout(150)
  assert(await page.locator('.cut-preview').count() === 1, '切割拖动时未显示自动吸附直线预览')
  const cutLiveTxt = (await page.locator('.cut-preview').textContent()) ?? ''
  const cutLiveLen = Number(await page.locator('.cut-preview [data-cut-live-len]').first().getAttribute('data-cut-live-len'))
  assert(/长 \d+ mm/.test(cutLiveTxt) && cutLiveLen > 100, `2D 切割划线预览未显示相对柜体的实际长度：${cutLiveTxt}`)
  await page.mouse.move(ce.x, ce.y, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  c = await cab()
  assert(!c.panels.some((p) => p.id === oldLeftId), '水平切割后原左侧板应被替换为两块')
  const leftPieces = c.panels.filter((p) => p.name.startsWith('左侧板·切'))
  assert(leftPieces.length === 2 && Math.abs(leftPieces[0].size[1] + leftPieces[1].size[1] - 2400) < 5, `水平切割左侧板未一分为二：${JSON.stringify(leftPieces.map((p) => p.size))}`)
  assert(c.removedIds.includes(oldLeftId), '切割掉的自动生成板件未记录 removedIds')
  assert(c.panels.length > panelsBeforeCut, '切割后板件总数未增加')
  assert((await page.locator('.toast').innerText().catch(() => '')).includes('切割'), '切割后未提示')
  log('2D 切割：划直线自动水平吸附，左侧板一分为二，共切', c.panels.length - panelsBeforeCut, '块')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  c = await cab()
  assert(c.panels.some((p) => p.id === oldLeftId) && c.panels.length === panelsBeforeCut && (c.removedIds ?? []).length === 0, 'Ctrl+Z 未撤销切割')

  // 选中一块层板只切割该层板（竖直切割）
  await pickTool(page, '选择')
  c = await cab()
  const shelfTarget = c.panels.filter((p) => p.kind === 'adjustableShelf').sort((a, b) => b.position[1] - a.position[1])[0]
  const shelfRect = page.locator(`#view2d-svg [data-part-id="${shelfTarget.id}"] rect`).first()
  const shelfBox = await shelfRect.boundingBox()
  assert(shelfBox, '层板不可见')
  await page.mouse.click(shelfBox.x + shelfBox.width * 0.15, shelfBox.y + shelfBox.height / 2, { force: true })
  await page.waitForTimeout(200)
  let selNow = (await ui()).sel
  assert(selNow?.id === shelfTarget.id, `未选中目标层板：${JSON.stringify(selNow)}`)
  await pickTool(page, '切割')
  const cutX = shelfBox.x + shelfBox.width * 0.5
  await page.mouse.move(cutX, shelfBox.y - 50)
  await page.mouse.down()
  await page.mouse.move(cutX + 3, shelfBox.y + shelfBox.height / 2, { steps: 4 })
  await page.mouse.move(cutX, shelfBox.y + shelfBox.height + 50, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  c = await cab()
  assert(!c.panels.some((p) => p.id === shelfTarget.id), '竖直切割后选中的层板应被替换')
  const shelfPieces = c.panels.filter((p) => p.name.startsWith(`${shelfTarget.name}·切`))
  assert(shelfPieces.length === 2 && Math.abs(shelfPieces[0].size[0] + shelfPieces[1].size[0] - shelfTarget.size[0]) < 5, '选中层板未竖直一分为二')
  // 新行为：划线切割不再只切选中板件，线穿过的全部板件（层板 + 背板等）都各自一分为二、互不成整体
  assert(c.panels.length > panelsBeforeCut + 1, `划线穿过的多块板件应全部切开：${c.panels.length} vs ${panelsBeforeCut}`)
  const backCutPieces = c.panels.filter((x) => x.name.startsWith('背板·切'))
  assert(backCutPieces.length >= 2, '同一条竖线穿过的背板也应一分为二，而不是只切选中层板')
  assert(shelfPieces.every((x) => x.id !== backCutPieces[0].id), '切出的层板与背板块应彼此独立可分别选中')
  log('2D 切割：选中层板时划线仍切开穿过的全部板件（层板+背板各自独立成块）')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)

  // === 6. 按选择范围删除：选中部件删部件、整体删整柜、未指定打开删除弹窗 ===
  await pickTool(page, '选择')
  await pickScope(page, 'part')
  c = await cab()
  const delLeftId = c.panels.find((p) => p.kind === 'leftSide').id
  await page.evaluate((id) => { const s = window.__store.getState(); s.selectPart({ kind: 'panel', id }) }, delLeftId)
  await page.waitForTimeout(150)
  await page.locator('.toolbar [title="删除"]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('.delete-modal').count() === 0, '组件模式选中部件后删除应直接删除，不应打开弹窗')
  assert(!(await cab()).panels.some((p) => p.id === delLeftId), '组件模式删除未移除选中板件')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert((await cab()).panels.some((p) => p.id === delLeftId), '撤销部件删除失败')
  // 整体模式删除整柜（确认对话框）
  await pickScope(page, 'whole')
  let confirmMsg = ''
  page.once('dialog', async (d) => { confirmMsg = d.message(); await d.accept() })
  await page.locator('.toolbar [title="删除"]').click()
  await page.waitForTimeout(400)
  assert(confirmMsg.includes('确定删除整个柜体'), `整体删除未弹出整柜确认：${confirmMsg}`)
  assert((await ui()).cabs === 0, '整体模式删除未删除整个柜体')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  assert((await ui()).cabs === 1, '撤销整柜删除失败')
  // 组件模式未选中任何部件：打开删除弹窗可勾选部分结构
  await pickScope(page, 'part')
  await page.evaluate(() => window.__store.getState().selectPart(null))
  await page.waitForTimeout(150)
  await page.locator('.toolbar [title="删除"]').click()
  await page.waitForSelector('.delete-modal')
  await page.locator('.delete-modal').getByRole('button', { name: '取消' }).click()
  await page.waitForTimeout(200)
  assert(await page.locator('.delete-modal').count() === 0, '取消删除弹窗失败')
  // Delete 键直接删除选中部件并可撤销
  await page.evaluate((id) => { const s = window.__store.getState(); s.selectPart({ kind: 'panel', id }) }, delLeftId)
  await blur(page)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(300)
  assert(!(await cab()).panels.some((p) => p.id === delLeftId), 'Delete 键未删除选中部件')
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert((await cab()).panels.some((p) => p.id === delLeftId), '撤销 Delete 键删除失败')
  log('按范围删除：部件删部件、整体删整柜（确认）、未选部件打开删除弹窗，均可撤销')

  // === 7. 3D 视图工具与帮助提示 ===
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(500)
  await pickScope(page, 'part')
  assert((await page.locator('.viewport-help').innerText()).includes('选择组件'), '3D 组件模式帮助文案未显示')
  assert(await page.locator('.toolbar-center .tool-btn').filter({ hasText: '开合' }).count() === 1, '工具栏缺少开合')
  assert(await page.locator('.toolbar-center .tool-btn').filter({ hasText: '加板' }).count() === 1, '工具栏缺少加板')
  assert(await page.locator('.toolbar-center .tool-btn').filter({ hasText: '切割' }).count() === 1, '工具栏缺少切割')
  log('3D 视图与选择/开合/加板/切割工具入口正常')

  // === 8. 平板视口 820×1180（触摸）无横向溢出，顶部选择目标可用 ===
  const tablet = await browser.newPage({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true })
  tablet.on('pageerror', (e) => errors.push('TABLET PAGEERR ' + String(e)))
  tablet.on('console', (m) => { if (m.type() === 'error') errors.push('TABLET CONSOLE ' + m.text()) })
  await tablet.goto(BASE, { waitUntil: 'networkidle' })
  await tablet.waitForSelector('.catalog-card')
  await tablet.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await tablet.waitForSelector('.viewport canvas')
  await tablet.waitForTimeout(700)
  const overflow = await tablet.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  assert(overflow.sw <= overflow.cw + 1, `平板编辑器出现横向溢出：${overflow.sw} > ${overflow.cw}`)
  assert(await tablet.locator('.scope-switch').isVisible(), '平板视图顶部选择目标不可见')
  await tablet.locator('.scope-switch button[data-scope="whole"]').click()
  await tablet.waitForTimeout(200)
  assert(await tablet.evaluate(() => window.__store.getState().selectScope) === 'whole', '平板点击「整体」未生效')
  await tablet.locator('.scope-switch button[data-scope="part"]').click()
  await tablet.waitForTimeout(150)
  assert(await tablet.evaluate(() => window.__store.getState().selectScope) === 'part', '平板点击「组件」未生效')
  await tablet.close()
  log('平板 820×1180：无横向溢出，顶部选择整体/组件可用')

  // === 9. 3D 视图手写笔交互：选板件拖缩放手柄、划线切割、点内部加板、开合、空白处转视角 ===
  const p3 = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  p3.on('pageerror', (e) => errors.push('P3 PAGEERR ' + String(e)))
  p3.on('console', (m) => { if (m.type() === 'error') errors.push('P3 CONSOLE ' + m.text()) })
  await p3.goto(BASE, { waitUntil: 'networkidle' })
  await p3.waitForSelector('.catalog-card')
  await p3.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await p3.waitForSelector('.viewport canvas')
  await p3.waitForTimeout(1100)
  const c3 = () => p3.evaluate(() => window.__store.getState().project.cabinets[0])
  const st3 = () => p3.evaluate(() => { const s = window.__store.getState(); return { tool: s.tool, scope: s.selectScope, sel: s.selection, showDoors: s.showDoors, open: s.project.cabinets[0].doors[0].isOpen } })
  /** 截图中找 3D 缩放手柄（红=X 绿=Y 蓝=Z 的彩色圆球） */
  const findHandles = (buf) => {
    const png = decodePng(buf)
    const targets = { red: [224, 82, 82], green: [69, 176, 106], blue: [63, 143, 224] }
    const clusters = []
    for (let y = 130; y < 820; y++) {
      for (let x = 250; x < 1020; x++) {
        const i = (y * png.width + x) * png.bpp
        const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2]
        for (const [name, [tr, tg, tb]] of Object.entries(targets)) {
          if (Math.abs(r - tr) < 30 && Math.abs(g - tg) < 30 && Math.abs(b - tb) < 30) {
            let c = clusters.find((k) => k.name === name && Math.hypot(k.sx / k.n - x, k.sy / k.n - y) < 14)
            if (!c) { c = { name, n: 0, sx: 0, sy: 0 }; clusters.push(c) }
            c.n++; c.sx += x; c.sy += y
            break
          }
        }
      }
    }
    return { png, handles: clusters.filter((c) => c.n >= 12).map((c) => ({ name: c.name, n: c.n, x: Math.round(c.sx / c.n), y: Math.round(c.sy / c.n) })) }
  }
  const diffRatio = (a, b, x0, y0, x1, y1) => {
    let diff = 0, total = 0
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const i = (y * a.width + x) * a.bpp
      const j = (y * b.width + x) * b.bpp
      const d = Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2])
      total++; if (d > 30) diff++
    }
    return diff / total
  }
  assert(await p3.locator('.toolbar [title="隐藏门板"]').count() === 1, '3D 默认未显示门板')
  await p3.locator('.toolbar [title="隐藏门板"]').click()
  await p3.waitForTimeout(350)
  let picked3 = null
  for (const [x, y] of [[800, 400], [790, 390], [810, 410], [780, 380], [770, 400], [760, 420]]) {
    await p3.mouse.click(x, y)
    await p3.waitForTimeout(300)
    const sel = (await st3()).sel
    if (sel?.kind === 'panel') { picked3 = sel; break }
  }
  assert(picked3, '3D 组件模式下点击柜体未选中板件')
  const before3 = await c3()
  const panel3 = before3.panels.find((p) => p.id === picked3.id)
  const shotA = await p3.screenshot()
  const { png: pngA, handles } = findHandles(shotA)
  const blueHandles = handles.filter((h) => h.name === 'blue').sort((a, b) => b.x - a.x)
  assert(blueHandles.length >= 1, `3D 选中板件后未出现蓝色缩放手柄：${JSON.stringify(handles)}`)
  const h3 = blueHandles[0]
  await p3.mouse.move(h3.x, h3.y)
  await p3.mouse.down()
  for (let i = 1; i <= 10; i++) await p3.mouse.move(h3.x + i * 3, h3.y + i * 1.2, { steps: 1 })
  await p3.mouse.up()
  await p3.waitForTimeout(500)
  const after3 = await c3()
  const panel3After = after3.panels.find((p) => p.id === picked3.id)
  assert(panel3After.size[2] > panel3.size[2] + 40, `3D 拖动蓝色缩放手柄后板件深度未增加：${panel3.size[2]} → ${panel3After.size[2]}`)
  assert(Math.abs((panel3After.position[2] + panel3After.size[2] / 2) - (panel3.position[2] + panel3.size[2] / 2)) < 1, '3D 拖动手柄应保持相对的一面固定不动')
  assert(panel3After.customized === true, '3D 拖缩放手柄后未标记 customized')
  const shotB = await p3.screenshot()
  const pngB = decodePng(shotB)
  // 左下角地面区域只受镜头旋转影响：变化很小说明拖手柄时镜头没有跟着转
  const floorDiff = diffRatio(pngA, pngB, 262, 650, 450, 812)
  assert(floorDiff < 0.02, `3D 拖缩放手柄时镜头发生了旋转（地面区域变化 ${(floorDiff * 100).toFixed(1)}%）`)
  await blur(p3)
  await p3.keyboard.press('Control+Z')
  await p3.waitForTimeout(350)
  assert(Math.abs((await c3()).panels.find((p) => p.id === picked3.id).size[2] - panel3.size[2]) < 0.001, '3D 拖手柄缩放无法 Ctrl+Z 撤销')
  log('3D 缩放手柄：点选板件后拖蓝色手柄调深度，镜头不跟着转，可撤销')

  // 3D 划线切割
  await p3.evaluate(() => window.__store.getState().selectPart(null))
  await pickTool(p3, '切割')
  await p3.waitForTimeout(250)
  assert(await p3.locator('.cut-overlay').count() === 1, '3D 切割工具未出现划线覆盖层')
  const countBefore3 = (await c3()).panels.length
  await p3.mouse.move(520, 320)
  await p3.mouse.down()
  await p3.mouse.move(600, 318, { steps: 3 })
  await p3.mouse.move(700, 316, { steps: 3 })
  await p3.mouse.move(850, 326, { steps: 4 })
  await p3.waitForTimeout(200)
  assert(await p3.locator('.cut-overlay-svg').count() === 1, '3D 划线时未显示自动吸附直线预览')
  const cutText = await p3.locator('.cut-overlay-svg').textContent()
  assert(cutText.includes('自动水平直线切割') || cutText.includes('自动竖直直线切割'), `3D 切割预览未提示自动吸附方向：${cutText}`)
  await p3.mouse.up()
  await p3.waitForTimeout(500)
  const cut3 = await c3()
  assert(cut3.panels.some((p) => p.name.includes('·切')) && cut3.panels.length > countBefore3, '3D 划线后未把板件一分为二')
  await blur(p3)
  await p3.keyboard.press('Control+Z')
  await p3.waitForTimeout(350)
  assert((await c3()).panels.length === countBefore3, '3D 划线切割无法 Ctrl+Z 撤销')
  log('3D 划线切割：拖动时显示自动水平/竖直直线，松开切开板件并可撤销')

  // 3D 点内部加层板 / 竖隔板
  await pickTool(p3, '加板')
  await p3.waitForTimeout(250)
  const countAdd3 = (await c3()).panels.length
  await p3.mouse.click(640, 330)
  await p3.waitForTimeout(500)
  let added3 = (await c3()).panels
  assert(added3.length === countAdd3 + 1 && added3[added3.length - 1].name.startsWith('手加层板'), '3D 加板工具点击柜体内部未添加层板')
  await p3.locator('.tool-options button[data-add-kind="divider"]').click()
  await p3.waitForTimeout(200)
  await p3.mouse.click(720, 350)
  await p3.waitForTimeout(500)
  added3 = (await c3()).panels
  assert(added3.length === countAdd3 + 2 && added3[added3.length - 1].name.startsWith('手加隔板'), '3D 加板工具切换后点击未添加竖隔板')
  log('3D 加板：点柜体内部加层板，切换后加竖隔板')

  // 3D 开合：点门板打开
  await p3.locator('.toolbar [title="显示门板"]').click()
  await p3.waitForTimeout(450)
  await pickTool(p3, '开合')
  await p3.mouse.click(620, 300)
  await p3.waitForTimeout(500)
  assert((await st3()).open === true, '3D 开合工具点击门板未打开')

  // 3D 空白处拖动转视角
  await pickTool(p3, '选择')
  const orbitBefore = decodePng(await p3.screenshot())
  await p3.mouse.move(310, 700)
  await p3.mouse.down()
  for (let i = 1; i <= 12; i++) await p3.mouse.move(310 + i * 10, 700, { steps: 1 })
  await p3.mouse.up()
  await p3.waitForTimeout(700)
  const orbitAfter = decodePng(await p3.screenshot())
  const orbitDiff = diffRatio(orbitBefore, orbitAfter, 250, 130, 1020, 820)
  assert(orbitDiff > 0.03, `3D 在空白处滑动未旋转视角（画面变化 ${(orbitDiff * 100).toFixed(1)}%）`)
  log('3D 开合与空白处滑动转视角正常')
  await p3.close()

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[pen] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
