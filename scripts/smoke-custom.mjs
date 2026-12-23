import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[custom]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const setNativeValue = (page, locator, value) => locator.evaluate((el, v) => {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}, value)

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.catalog-card')
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(600)

  const cab = () => page.evaluate(() => window.__store.getState().project.cabinets[0])
  const materials = () => page.evaluate(() => window.__store.getState().project.materials)

  // === 1. 属性面板「颜色与材质」：选中部件后切换材质 ===
  await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    const p = c.panels.find((x) => x.kind === 'leftSide')
    s.selectPart({ kind: 'panel', id: p.id })
  })
  await page.waitForTimeout(250)
  const matSec = page.locator('.properties .prop-section').filter({ hasText: '颜色与材质' })
  await matSec.scrollIntoViewIfNeeded()
  const targetText = await matSec.locator('.material-target').innerText()
  assert(targetText.includes('选中部件') && targetText.includes('左侧板'), `材质应用目标未指向选中板件：${targetText}`)
  const chips = await matSec.locator('.material-chip').count()
  assert(chips >= 20, `属性面板色块数量不足：${chips}`)
  const beforePanelCount = (await cab()).panels.length
  const rightMatBefore = (await cab()).panels.find((p) => p.kind === 'rightSide').materialId
  await matSec.locator('.material-chip[data-material-id="walnut"]').click()
  await page.waitForTimeout(250)
  let c = await cab()
  const leftId = c.panels.find((p) => p.kind === 'leftSide').id
  assert(c.panels.find((p) => p.id === leftId).materialId === 'walnut', '点击胡桃木色块后选中板件材质未切换')
  assert(c.panels.find((p) => p.kind === 'rightSide').materialId === rightMatBefore, '只改选中部件时不应影响其他板件')
  log('属性面板材质切换：仅左侧板变为胡桃木')

  // === 2. 修改主色 / 纹理类型 / 纹理色 / 粗糙度 ===
  const editor = matSec.locator('.material-editor')
  assert((await editor.innerText()).includes('胡桃木'), '材质编辑器未跟随到胡桃木')
  await editor.locator('select').selectOption('fabric')
  await page.waitForTimeout(200)
  let mats = await materials()
  let walnut = mats.find((m) => m.id === 'walnut')
  assert(walnut.type === 'fabric', `切换纹理类型失败：${walnut.type}`)
  assert(/^#[0-9a-f]{6}$/i.test(walnut.color2 ?? ''), '切换纹理类型未补齐纹理色')
  await matSec.locator('.palette-dot[title="雾霾蓝"]').click()
  await page.waitForTimeout(200)
  walnut = (await materials()).find((m) => m.id === 'walnut')
  assert(walnut.color === '#8aa2b8' && walnut.color2 === '#6d879f', `常用色盘未同时写入主色与纹理色：${JSON.stringify(walnut)}`)
  await setNativeValue(page, editor.locator('.color-field input[type=color]').first(), '#3366cc')
  await page.waitForTimeout(200)
  walnut = (await materials()).find((m) => m.id === 'walnut')
  assert(walnut.color === '#3366cc', `自定义主色未生效：${walnut.color}`)
  await setNativeValue(page, editor.locator('input[type=range]').first(), '0.9')
  await page.waitForTimeout(200)
  walnut = (await materials()).find((m) => m.id === 'walnut')
  assert(Math.abs(walnut.roughness - 0.9) < 0.001, `粗糙度未生效：${walnut.roughness}`)
  log('自定义颜色/布纹/纹理色/粗糙度全部生效')

  // === 3. 另存为新材质，只影响当前部件 ===
  const matCountBefore = (await materials()).length
  await matSec.getByRole('button', { name: /另存为新材质/ }).click()
  await page.waitForTimeout(300)
  mats = await materials()
  assert(mats.length === matCountBefore + 1, '另存为新材质未增加材质')
  const copied = mats[mats.length - 1]
  assert(copied.name === '胡桃木 副本' && copied.type === 'fabric' && copied.color === '#3366cc', `新材质内容不正确：${JSON.stringify(copied)}`)
  c = await cab()
  assert(c.panels.find((p) => p.id === leftId).materialId === copied.id, '另存的新材质未应用到当前部件')
  assert((await cab()).panels.find((p) => p.kind === 'rightSide').materialId === rightMatBefore, '另存新材质不应影响其他部件')
  log('另存为新材质并应用：', copied.name)

  // === 4. 上传图片纹理到当前部件 ===
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  await matSec.locator('input[type=file]').setInputFiles({ name: 'my-texture.png', mimeType: 'image/png', buffer: png })
  await page.waitForTimeout(600)
  mats = await materials()
  const texMat = mats[mats.length - 1]
  assert(texMat.type === 'texture' && String(texMat.textureData).startsWith('data:image/png'), '上传纹理未生成图片纹理材质')
  c = await cab()
  assert(c.panels.find((p) => p.id === leftId).materialId === texMat.id, '上传的纹理未应用到当前部件')
  log('上传自定义纹理并应用：', texMat.name)

  // === 5. 组件库「材质」标签：色盘新建自定义大理石材质并应用到整柜 ===
  await page.evaluate(() => window.__store.getState().selectPart(null))
  await page.locator('.library-tabs button').filter({ hasText: '材质' }).click()
  await page.waitForTimeout(250)
  const libMatItems = await page.locator('.library .material-lib-item').count()
  assert(libMatItems >= 23, `材质库列表数量不足：${libMatItems}`)
  const form = page.locator('.library .custom-material')
  await form.locator('input[aria-label="自定义材质名称"]').fill('测试岩板')
  await form.locator('select').selectOption('marble')
  await form.locator('.palette-dot[title="鼠尾草绿"]').click()
  const countBeforeCustom = (await materials()).length
  await form.getByRole('button', { name: /新建并应用/ }).click()
  await page.waitForTimeout(400)
  mats = await materials()
  assert(mats.length === countBeforeCustom + 1, '组件库新建自定义材质失败')
  const customMat = mats[mats.length - 1]
  assert(customMat.name === '测试岩板' && customMat.type === 'marble' && customMat.color === '#9db69b' && customMat.color2 === '#7f9a7e', `自定义材质内容不正确：${JSON.stringify(customMat)}`)
  c = await cab()
  assert(c.materialId === customMat.id, '整柜材质未切换')
  assert(c.panels.every((p) => p.materialId === customMat.id), '整柜应用时板件未全部换材质')
  assert(c.doors.every((d) => d.materialId === customMat.id), '整柜应用时门板未全部换材质')
  assert(c.drawers.every((d) => d.materialId === customMat.id), '整柜应用时抽屉未全部换材质')
  assert(c.panels.length === beforePanelCount, '换材质不应改变板件数量')
  log('组件库新建自定义大理石材质并应用到整柜')

  // 2D 正视图颜色同步
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(400)
  const svgColored = await page.locator(`.view2d-svg rect[fill="${customMat.color}"]`).count()
  assert(svgColored > 0, '正视图未使用新材质颜色')
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForTimeout(500)

  // 刷新后持久化
  await page.waitForTimeout(900)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.viewport canvas', { timeout: 15000 })
  await page.waitForTimeout(600)
  mats = await materials()
  assert(mats.some((m) => m.name === '测试岩板' && m.type === 'marble'), '刷新后自定义材质丢失')
  assert((await cab()).materialId === customMat.id, '刷新后整柜材质未恢复')
  log('刷新后自定义材质与整柜应用已恢复')

  // === 6. 删除弹窗：勾选部分结构（活动层板 1 + 门板 1）删除 ===
  const openDelete = async () => {
    await page.locator('.toolbar [title="删除"]').click()
    await page.waitForSelector('.delete-modal')
    await page.waitForTimeout(200)
  }
  await page.evaluate(() => window.__store.getState().selectPart(null))
  c = await cab()
  const shelfId = c.panels.find((p) => p.name === '活动层板 1').id
  const doorId = c.doors[0].id
  const baseCounts = { panels: c.panels.length, doors: c.doors.length, drawers: c.drawers.length }
  await openDelete()
  assert(await page.locator('.delete-group').count() >= 5, '删除弹窗缺少分类分组')
  const deleteBtn = page.locator('.delete-modal .delete-footer .btn.danger')
  assert(await deleteBtn.isDisabled(), '未勾选时删除所选按钮应禁用')
  await page.locator('.delete-item').filter({ hasText: '活动层板 1' }).locator('input').check()
  await page.locator('.delete-item').filter({ hasText: '门板 1' }).locator('input').check()
  assert((await deleteBtn.innerText()).includes('2 项'), '删除所选计数不正确')
  await deleteBtn.click()
  await page.waitForTimeout(400)
  assert(await page.locator('.delete-modal').count() === 0, '删除所选后弹窗未关闭')
  c = await cab()
  assert(c.panels.length === baseCounts.panels - 1 && !c.panels.some((p) => p.id === shelfId), '部分删除未移除活动层板 1')
  assert(c.doors.length === baseCounts.doors - 1 && !c.doors.some((d) => d.id === doorId), '部分删除未移除门板 1')
  assert((c.removedIds ?? []).includes(shelfId) && (c.removedIds ?? []).includes(doorId), '已删除的自动部件未记录 removedIds')
  const toastText = await page.locator('.toast').innerText().catch(() => '')
  assert(toastText.includes('已删除 2 项'), `删除后提示不正确：${toastText}`)
  log('删除弹窗勾选部分结构删除成功：活动层板 1 + 门板 1')

  // 改尺寸重算后仍保持删除
  await page.evaluate(() => {
    const s = window.__store.getState(); const cc = s.project.cabinets[0]
    s.updateCabinet(cc.id, { width: cc.width + 100 })
  })
  await page.waitForTimeout(400)
  c = await cab()
  assert(c.width > 0 && c.panels.length === baseCounts.panels - 1 && c.doors.length === baseCounts.doors - 1, '改尺寸重算后被删部件重新出现')
  assert(!c.panels.some((p) => p.id === shelfId) && !c.doors.some((d) => d.id === doorId), '改尺寸后删除的自动部件复活')
  log('改尺寸重算后已删除部件保持删除')

  // 恢复已删除的自动部件
  const structureSection = page.locator('.properties .prop-section').filter({ hasText: '板材与结构' })
  await structureSection.locator('.prop-section-head').click()
  await structureSection.scrollIntoViewIfNeeded()
  const restoreBtn = structureSection.getByRole('button', { name: /恢复已删除的自动部件/ })
  assert(await restoreBtn.count() === 1, '属性面板缺少恢复已删除自动部件按钮')
  await restoreBtn.click()
  await page.waitForTimeout(400)
  c = await cab()
  assert(c.panels.length === baseCounts.panels && c.doors.length === baseCounts.doors, '恢复自动部件后数量不正确')
  assert(c.panels.some((p) => p.id === shelfId) && c.doors.some((d) => d.id === doorId), '恢复后未重新生成原部件')
  assert((c.removedIds ?? []).length === 0, '恢复后 removedIds 未清空')
  log('恢复已删除的自动部件成功')

  // === 7. 分类全选删除抽屉 + Ctrl+Z 撤销 ===
  await openDelete()
  await page.locator('.delete-group[data-delete-group="drawer"] .delete-group-head input').check()
  assert((await page.locator('.delete-modal .delete-footer .btn.danger').innerText()).includes(`${baseCounts.drawers} 项`), '抽屉分类全选计数不正确')
  await page.locator('.delete-modal .delete-footer .btn.danger').click()
  await page.waitForTimeout(400)
  c = await cab()
  assert(c.drawers.length === 0, '分类全选删除抽屉失败')
  await page.evaluate(() => { const a = document.activeElement; if (a instanceof HTMLElement) a.blur() })
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  c = await cab()
  assert(c.drawers.length === baseCounts.drawers, 'Ctrl+Z 未撤销抽屉删除')
  log('分类全选删除抽屉 + Ctrl+Z 撤销成功')

  // === 8. 删除整个柜体 + 撤销 ===
  await openDelete()
  let confirmMsg = ''
  page.once('dialog', async (d) => { confirmMsg = d.message(); await d.accept() })
  await page.locator('.delete-modal').getByRole('button', { name: '删除整个柜体' }).click()
  await page.waitForTimeout(200)
  assert(confirmMsg.includes('确定删除整个柜体'), `删除整个柜体确认文案不正确：${confirmMsg}`)
  await page.waitForTimeout(400)
  let cabCount = await page.evaluate(() => window.__store.getState().project.cabinets.length)
  assert(cabCount === 0, '删除整个柜体失败')
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  cabCount = await page.evaluate(() => window.__store.getState().project.cabinets.length)
  assert(cabCount === 1, 'Ctrl+Z 未恢复整个柜体')
  log('删除整个柜体 + Ctrl+Z 撤销成功')

  // === 9. Delete 键直接删除选中的部件并记录删除 ===
  c = await cab()
  const targetPanel = c.panels.find((p) => p.name.includes('踢脚板')) ?? c.panels.find((p) => p.kind === 'back') ?? c.panels[0]
  await page.evaluate((pid) => {
    const s = window.__store.getState(); const cc = s.project.cabinets[0]
    s.selectCabinet(cc.id); s.selectPart({ kind: 'panel', id: pid })
  }, targetPanel.id)
  await page.waitForTimeout(200)
  await page.evaluate(() => { const a = document.activeElement; if (a instanceof HTMLElement) a.blur() })
  await page.keyboard.press('Delete')
  await page.waitForTimeout(350)
  c = await cab()
  assert(!c.panels.some((p) => p.id === targetPanel.id), 'Delete 键未删除选中板件')
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  c = await cab()
  assert(c.panels.some((p) => p.id === targetPanel.id), 'Ctrl+Z 未恢复 Delete 键删除的板件')
  log('Delete 键删除选中部件 + 撤销成功')

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[custom] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
