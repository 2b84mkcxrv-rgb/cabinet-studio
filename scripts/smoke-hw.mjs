import { chromium } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[hw]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const waitFor = async (page, fn, arg, timeout = 5000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await page.evaluate(fn, arg)) return true
    await page.waitForTimeout(80)
  }
  return false
}

const state = (page) => page.evaluate(() => {
  const s = window.__store.getState()
  return {
    products: (s.project?.hardwareProducts ?? []).map((p) => ({ id: p.id, name: p.name, source: p.source, confidence: p.confidence, builtin: !!p.builtin })),
    cabinets: (s.project?.cabinets ?? []).map((c) => ({
      id: c.id, name: c.name, freeform: !!c.freeform, category: c.category,
      hardware: c.hardware.map((h) => ({ id: h.id, name: h.name, productId: h.productId, color: h.color, extended: h.extended, spin: h.spin, position: h.position, size: h.size })),
      drawers: c.drawers.map((d) => ({ id: d.id, name: d.name, productId: d.productId, extension: d.extension, sideThickness: d.sideThickness, slideLength: d.slideLength })),
      doors: c.doors.map((d) => ({ id: d.id, isOpen: d.isOpen })),
    })),
    selected: s.selectedCabinetId, selection: s.selection, tool: s.tool, toast: s.toast,
    fit: s.fitResult ? { ok: s.fitResult.ok, product: s.fitResult.product.id, errors: s.fitResult.errors.map((e) => e.code + ':' + e.message), warnings: s.fitResult.warnings.map((w) => w.code + ':' + w.message) } : null,
  }
})

/** 在 3D 画布上截一张图（用于校验模型/颜色/开合变化） */
const canvasShot = async (page) => (await page.locator('.viewport canvas').screenshot()).toString('base64')

/** 新增一个「自定义柜体」并按给定尺寸/空柜配置（删除原有板件/五金，打开柜门便于观察内部模型） */
async function addCustomCabinet(page, cfg) {
  await page.locator('.library-tabs button[title="柜体"]').click()
  await page.waitForTimeout(120)
  await page.locator('.lib-item').filter({ hasText: '自定义柜体' }).first().click()
  await page.waitForTimeout(600)
  const id = await page.evaluate((cfg) => {
    const s = window.__store.getState()
    const c = s.project.cabinets[s.project.cabinets.length - 1]
    s.updateCabinet(c.id, { ...cfg, hardware: [] })
    const c2 = window.__store.getState().project.cabinets.find((x) => x.id === c.id)
    for (const d of c2.doors) s.toggleDoor(c2.id, d.id)
    return c.id
  }, cfg)
  await page.waitForTimeout(450)
  return id
}

const installFromLibrary = async (page, productId) => {
  const card = page.locator(`.hw-card[data-hw-id="${productId}"]`)
  await card.scrollIntoViewIfNeeded()
  await card.locator(`[data-install="${productId}"]`).click()
  await page.waitForTimeout(650)
  // 抽屉类产品在普通柜上安装后先进入「待放置」（不自动出现）：在柜中心格子落点，等效于点击柜内空格放置
  await page.evaluate(() => {
    const s = window.__store.getState()
    if (!s.penPlace?.pending) return
    const id = s.penPlace.cabinetId
    const c = s.project.cabinets.find((x) => x.id === id)
    if (c) s.placePenAt(id, c.width / 2, c.height / 2)
  })
  await page.waitForTimeout(550)
}

const openLib = async (page) => {
  const tab = page.locator('.library-tabs button[title="五金库"]')
  if (await tab.count()) await tab.click()
  await page.waitForTimeout(200)
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }
  await page.getByRole('button', { name: '新建工程' }).first().click()
  await page.waitForSelector('.library')
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(500)

  // === 1. 准备一个 1000×900×900 的空柜作为通用安装柜 ===
  const cabA = await addCustomCabinet(page, { width: 1000, height: 900, depth: 900, shelfCount: 0, dividerCount: 0, drawerCount: 0 })
  let st = await state(page)
  let a = st.cabinets.find((c) => c.id === cabA)
  assert(a && a.hardware.length === 0, '测试柜应已清空五金')
  assert(a.doors.every((d) => d.isOpen), '测试柜门应已打开')
  log('测试柜已准备：1000×900×900 空柜，柜门打开')

  // === 2. 五金库：分类 / 搜索 / 来源徽标 ===
  await openLib(page)
  assert(await page.locator('.hwlib').count() === 1, '五金库面板未显示')
  const total = await page.locator('.hw-card').count()
  assert(total >= 50, `默认五金型号数量不足：${total}`)
  assert(await page.locator('.hw-cats button').count() === 9, '五金分类筛选数量应为 全部 + 8 类')
  assert(await page.locator('.hw-card .hw-badge').first().innerText().then((t) => t.includes('系统估算')), '内置产品应标注「系统估算」来源')
  await page.locator('.hw-search input').fill('水槽')
  await page.waitForTimeout(250)
  const searched = await page.locator('.hw-card').count()
  assert(searched >= 3 && searched < total, `搜索「水槽」结果异常：${searched}/${total}`)
  const searchedText = await page.locator('.hw-card').first().innerText()
  assert(searchedText.includes('水槽'), '搜索结果应包含水槽型号')
  await page.locator('.hw-search input').fill('')
  await page.locator('.hw-cats button').filter({ hasText: '厨房水槽' }).click()
  await page.waitForTimeout(250)
  const sinkCards = await page.locator('.hw-card').count()
  assert(sinkCards === 5, `厨房水槽分类应有 5 个型号，实际 ${sinkCards}`)
  const allSink = await page.locator('.hw-card').evaluateAll((els) => els.every((e) => e.textContent.includes('厨房水槽')))
  assert(allSink, '分类筛选后出现非厨房水槽型号')
  await page.locator('.hw-cats button').filter({ hasText: '全部' }).click()
  await page.waitForTimeout(200)
  log(`五金库：${total} 个型号，分类筛选与搜索正常，来源徽标可区分`)

  // === 3. 拉篮安装 + 开合滑块 + 3D 模型拉出/收回 ===
  await installFromLibrary(page, 'hw-basket-base')
  st = await state(page)
  a = st.cabinets.find((c) => c.id === cabA)
  const basket = a.hardware.find((h) => h.productId === 'hw-basket-base')
  assert(basket, '普通拉篮未安装成功')
  assert(await page.locator('.prop-section-head').filter({ hasText: '选中五金 · 普通拉篮' }).count() === 1, '属性面板未显示已安装的拉篮')
  assert(await page.locator('.hw-info').first().innerText().then((t) => t.includes('最小适配柜体')), '属性面板缺少产品参数信息')
  assert(await page.locator('.fit-ok').count() === 1, '适配复核应显示正常')
  const shotClosed = await canvasShot(page)
  const slider = page.locator('input[aria-label="五金开合程度"]')
  assert(await slider.count() === 1, '缺少五金开合滑块')
  await slider.focus()
  await page.keyboard.press('End')
  assert(await waitFor(page, (id) => {
    const c = window.__store.getState().project.cabinets.find((x) => x.id === id)
    return c.hardware.find((h) => h.productId === 'hw-basket-base')?.extended === 420
  }, cabA), '滑块拖到最大后拉篮应拉出 420mm')
  await page.waitForTimeout(900)
  const shotOpen = await canvasShot(page)
  assert(shotClosed !== shotOpen, '拉篮拉出后 3D 画面应发生变化')
  await page.getByRole('button', { name: /^收回$/ }).click()
  await page.waitForTimeout(300)
  st = await state(page)
  a = st.cabinets.find((c) => c.id === cabA)
  assert(a.hardware.find((h) => h.productId === 'hw-basket-base').extended === 0, '点击收回后拉篮应回到 0')
  await page.getByRole('button', { name: /^拉出$/ }).click()
  await page.waitForTimeout(300)
  st = await state(page)
  assert(st.cabinets.find((c) => c.id === cabA).hardware.find((h) => h.productId === 'hw-basket-base').extended === 420, '再次点击拉出应到 420mm')
  await slider.focus()
  await page.keyboard.press('Home')
  await page.waitForTimeout(250)
  log('拉篮：安装成功，滑块/按钮可拉出 420mm 并收回，3D 模型随动')

  // === 4. 适配拒绝：窄柜装魔术转角 → 明确原因；强制安装保留提示 ===
  const cabNarrow = await addCustomCabinet(page, { width: 600, height: 2000, depth: 600, shelfCount: 0, dividerCount: 0, drawerCount: 0 })
  await page.evaluate((id) => window.__store.getState().selectCabinet(id), cabNarrow)
  await openLib(page)
  await installFromLibrary(page, 'hw-magic-corner')
  st = await state(page)
  let narrow = st.cabinets.find((c) => c.id === cabNarrow)
  assert(!narrow.hardware.some((h) => h.productId === 'hw-magic-corner'), '宽度不足时不应静默安装 Magic Corner')
  assert(st.fit && st.fit.ok === false, '适配失败应写入 fitResult')
  assert(st.fit.errors.some((e) => e.startsWith('width:') && e.includes('宽度不足')), `拒绝原因应包含宽度不足：${st.fit.errors.join(' | ')}`)
  assert(await page.locator('.hwlib .fit-errors').count() === 1, '五金库应显示适配失败原因面板')
  const fitText = await page.locator('.hwlib .fit-errors').innerText()
  assert(fitText.includes('宽度不足') && fitText.includes('900'), '失败面板应显示具体数值原因')
  assert(st.toast && st.toast.includes('无法安装'), '拒绝安装时应弹出提示')
  await page.locator('.hwlib .fit-errors button').filter({ hasText: '强制安装' }).click()
  await page.waitForTimeout(600)
  st = await state(page)
  narrow = st.cabinets.find((c) => c.id === cabNarrow)
  assert(narrow.hardware.some((h) => h.productId === 'hw-magic-corner'), '强制安装后应保留实例')
  assert(st.fit && st.fit.ok === false && st.fit.errors.some((e) => e.startsWith('width:')), '强制安装后仍应保留碰撞 / 尺寸提示')
  await page.locator('.properties .fit-errors button').filter({ hasText: '关闭提示' }).click()
  await page.waitForTimeout(200)
  st = await state(page)
  assert(st.fit === null, '关闭提示后 fitResult 应清空')
  log('窄柜装 Magic Corner：被拒绝并给出宽度原因，强制安装后保留提示')

  // === 5. 水槽 + 饰面颜色 + 开孔信息 ===
  await page.evaluate((id) => window.__store.getState().selectCabinet(id), cabA)
  await openLib(page)
  const beforeSink = await canvasShot(page)
  await installFromLibrary(page, 'hw-sink-single')
  st = await state(page)
  a = st.cabinets.find((c) => c.id === cabA)
  const sink = a.hardware.find((h) => h.productId === 'hw-sink-single')
  assert(sink, '厨房单槽未安装成功')
  assert(await page.locator('.finish-row .finish-swatch').count() === 12, '水槽应显示 12 种饰面颜色')
  const cutText = await page.locator('.cut-info').innerText()
  assert(cutText.includes('台面开孔') && cutText.includes('524') && cutText.includes('424'), `水槽开孔信息异常：${cutText}`)
  assert(cutText.includes('下水口径') && cutText.includes('114'), '缺少下水口径信息')
  const afterSink = await canvasShot(page)
  assert(beforeSink !== afterSink, '安装水槽后 3D 画面应出现水槽模型')
  await page.locator('.finish-swatch[aria-label="纳米哑黑"]').click()
  await page.waitForTimeout(700)
  st = await state(page)
  assert(st.cabinets.find((c) => c.id === cabA).hardware.find((h) => h.productId === 'hw-sink-single').color === '#2e3134', '点击「纳米哑黑」饰面后水槽颜色应更新')
  const shotNano = await canvasShot(page)
  assert(shotNano !== afterSink, '切换水槽饰面后 3D 颜色应变化')
  // 自定义颜色
  await page.locator('input[aria-label="自定义饰面颜色"]').evaluate((el) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(el, '#c0392b')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.waitForTimeout(500)
  st = await state(page)
  assert(st.cabinets.find((c) => c.id === cabA).hardware.find((h) => h.productId === 'hw-sink-single').color === '#c0392b', '自定义水槽颜色未生效')
  log('水槽：安装成功，饰面 12 色 + 自定义颜色可切换，台面开孔 524×424 信息正确')

  // === 6. 卫生间台盆 + 龙头 + 陶瓷饰面 ===
  const cabB = await addCustomCabinet(page, { width: 800, height: 850, depth: 520, shelfCount: 0, dividerCount: 0, drawerCount: 0 })
  await page.evaluate((id) => window.__store.getState().selectCabinet(id), cabB)
  await openLib(page)
  await installFromLibrary(page, 'hw-basin-undermount')
  st = await state(page)
  let b = st.cabinets.find((c) => c.id === cabB)
  const basin = b.hardware.find((h) => h.productId === 'hw-basin-undermount')
  assert(basin, '台下陶瓷盆未安装成功')
  await page.locator('.finish-swatch[aria-label="陶瓷奶白"]').click()
  await page.waitForTimeout(600)
  st = await state(page)
  assert(st.cabinets.find((c) => c.id === cabB).hardware.find((h) => h.productId === 'hw-basin-undermount').color === '#ece3d2', '陶瓷奶白饰面未生效')
  assert(await page.locator('.cut-info').innerText().then((t) => t.includes('台面开孔')), '台盆缺少开孔信息')
  await openLib(page)
  await installFromLibrary(page, 'hw-faucet-basin')
  st = await state(page)
  b = st.cabinets.find((c) => c.id === cabB)
  assert(b.hardware.some((h) => h.productId === 'hw-faucet-basin'), '面盆龙头未安装成功')
  log('卫生间台盆 + 面盆龙头：安装成功，陶瓷奶白饰面与开孔信息正常')

  // === 7. 参数化抽屉：生成真实抽屉、拉出 / 收回 ===
  const cabC = await addCustomCabinet(page, { width: 800, height: 800, depth: 600, shelfCount: 0, dividerCount: 0, drawerCount: 0 })
  await page.evaluate((id) => window.__store.getState().selectCabinet(id), cabC)
  await openLib(page)
  await installFromLibrary(page, 'hw-drawer-wood')
  st = await state(page)
  let c = st.cabinets.find((x) => x.id === cabC)
  const drw = c.drawers.find((d) => d.productId === 'hw-drawer-wood')
  assert(drw, '普通木抽屉未生成 Drawer 实例')
  assert(drw.sideThickness === 15 && drw.slideLength === 400, `抽屉结构参数未按产品写入：${JSON.stringify(drw)}`)
  assert(await page.locator('.prop-section-head').filter({ hasText: '选中抽屉 · 普通木抽屉' }).count() === 1, '属性面板未显示抽屉参数')
  const drwBefore = await canvasShot(page)
  const drwSlider = page.locator('input[aria-label="抽屉开合程度"]')
  assert(await drwSlider.count() === 1, '缺少抽屉开合滑块')
  const maxExt = await page.evaluate(() => {
    const s = window.__store.getState()
    const cab = s.project.cabinets.find((x) => x.id === s.selectedCabinetId)
    const d = cab.drawers.find((x) => x.productId === 'hw-drawer-wood')
    const prod = (s.project.hardwareProducts ?? []).find((p) => p.id === 'hw-drawer-wood')
    return Math.max(60, prod.motion.range)
  })
  await drwSlider.focus()
  await page.keyboard.press('End')
  assert(await waitFor(page, ({ id, max }) => {
    const cab = window.__store.getState().project.cabinets.find((x) => x.id === id)
    return cab.drawers.find((d) => d.productId === 'hw-drawer-wood')?.extension === max
  }, { id: cabC, max: maxExt }), `抽屉滑块拉满后应拉出 ${maxExt}mm`)
  await page.waitForTimeout(900)
  const drwAfter = await canvasShot(page)
  assert(drwBefore !== drwAfter, '抽屉拉出后 3D 画面应发生变化')
  await page.getByRole('button', { name: /收回抽屉/ }).click()
  await page.waitForTimeout(300)
  st = await state(page)
  assert(st.cabinets.find((x) => x.id === cabC).drawers.find((d) => d.productId === 'hw-drawer-wood').extension === 0, '点击收回抽屉后应回到 0')
  log(`抽屉：生成参数化抽盒（侧板 15 / 滑轨 400），可拉出 ${maxExt}mm 并收回`)

  // === 8. 产品库管理：新增 / 编辑 / 复制 / 导出 / 导入 / 删除 / 重置 ===
  await openLib(page)
  const baseCount = (await state(page)).products.length
  await page.locator('.hw-toolbar button').filter({ hasText: '新增产品' }).click()
  await page.waitForSelector('.hw-editor')
  await page.locator('.hw-editor .field').filter({ hasText: '产品名称' }).locator('input').fill('E2E 测试拉篮')
  await page.locator('.hw-editor .field').filter({ hasText: '品牌' }).locator('input').fill('测试品牌')
  await page.locator('.hw-editor .field').filter({ hasText: '型号' }).locator('input').fill('E2E-001')
  await page.getByRole('button', { name: '保存新产品' }).click()
  await page.waitForTimeout(500)
  assert(await page.locator('.hw-editor').count() === 0, '保存后应返回产品列表')
  st = await state(page)
  let created = st.products.find((p) => p.name === 'E2E 测试拉篮')
  assert(created && created.source === 'user' && created.builtin === false, '新增产品应标记为用户录入')
  assert(await page.locator('.hw-card').filter({ hasText: 'E2E 测试拉篮' }).count() === 1, '新增产品未出现在列表')
  // 编辑
  await page.locator(`.hw-card[data-hw-id="${created.id}"] button`).filter({ hasText: '编辑' }).click()
  await page.waitForSelector('.hw-editor')
  await page.locator('.hw-editor .field').filter({ hasText: '产品名称' }).locator('input').fill('E2E 测试拉篮 B')
  await page.getByRole('button', { name: '保存修改' }).click()
  await page.waitForTimeout(400)
  assert((await state(page)).products.some((p) => p.id === created.id && p.name === 'E2E 测试拉篮 B'), '编辑产品名称未生效')
  // 复制
  await page.locator(`.hw-card[data-hw-id="${created.id}"] button`).filter({ hasText: '复制' }).click()
  await page.waitForTimeout(400)
  st = await state(page)
  assert(st.products.length === baseCount + 2 && st.products.some((p) => p.name === 'E2E 测试拉篮 B 副本'), '复制产品未生效')
  // 导出下载
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.hw-toolbar button').filter({ hasText: '导出' }).click(),
  ])
  assert(download.suggestedFilename() === 'hardware-products.json', `导出文件名异常：${download.suggestedFilename()}`)
  const exportPath = await download.path()
  const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'))
  assert(exported.kind === 'cabinet-studio-hardware-products' && Array.isArray(exported.products), '导出 JSON 结构异常')
  assert(exported.products.some((p) => p.name === 'E2E 测试拉篮 B'), '导出的 JSON 缺少新增产品')
  const exportedCount = exported.products.length
  // 导入（合法文件：新增 1 个厂商型号）
  const hinge = exported.products.find((p) => p.id === 'hw-hinge-softclose')
  const importPayload = { products: [{ ...hinge, id: 'hw-e2e-import', name: '导入测试铰链', builtin: false, source: 'manufacturer', confidence: 'verified' }] }
  const importFile = path.join(os.tmpdir(), 'cs-hw-import.json')
  fs.writeFileSync(importFile, JSON.stringify(importPayload), 'utf8')
  await page.locator('.hwlib input[type=file]').setInputFiles(importFile)
  await page.waitForTimeout(700)
  st = await state(page)
  const imported = st.products.find((p) => p.id === 'hw-e2e-import')
  assert(imported && imported.name === '导入测试铰链' && imported.source === 'manufacturer' && imported.confidence === 'verified', '导入产品失败或来源标注丢失')
  assert(st.products.length === exportedCount + 1, '导入后产品数量应 +1')
  // 导入非法 JSON：不改动库
  const badFile = path.join(os.tmpdir(), 'cs-hw-bad.json')
  fs.writeFileSync(badFile, '{ this is not json', 'utf8')
  await page.locator('.hwlib input[type=file]').setInputFiles(badFile)
  const badToast = await waitFor(page, () => (window.__store.getState().toast ?? '').includes('解析失败'), undefined, 4000)
  await page.waitForTimeout(200)
  st = await state(page)
  assert(st.products.length === exportedCount + 1, '非法 JSON 不应改变产品库')
  assert(badToast && st.toast && st.toast.includes('解析失败'), `非法 JSON 应提示失败：${st.toast}`)
  // 搜索定位后删除
  await page.locator('.hw-search input').fill('hw-e2e-import')
  await page.waitForTimeout(300)
  await page.locator('.hw-card[data-hw-id="hw-e2e-import"] button').filter({ hasText: '删除' }).click()
  await page.waitForTimeout(400)
  st = await state(page)
  assert(!st.products.some((p) => p.id === 'hw-e2e-import'), '删除产品未生效')
  await page.locator('.hw-search input').fill('')
  await page.waitForTimeout(200)
  // 重置默认库
  await page.locator('.hw-toolbar button').filter({ hasText: '重置' }).click()
  await page.waitForTimeout(400)
  st = await state(page)
  assert(st.products.length === baseCount && !st.products.some((p) => p.name.startsWith('E2E 测试')), '重置后应恢复默认产品库')
  log(`产品库管理：新增 / 编辑 / 复制 / 导出(${exportedCount} 项) / 导入 / 非法 JSON 提示 / 删除 / 重置 均正常`)

  // === 9. 刷新后数据保留 ===
  await page.waitForTimeout(900)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(800)
  st = await state(page)
  assert(st.products.length === baseCount, `刷新后产品库应保留默认 ${baseCount} 个型号，实际 ${st.products.length}`)
  const a2 = st.cabinets.find((x) => x.id === cabA)
  assert(a2.hardware.some((h) => h.productId === 'hw-basket-base') && a2.hardware.some((h) => h.productId === 'hw-sink-single'), '刷新后已安装五金丢失')
  assert(a2.hardware.find((h) => h.productId === 'hw-sink-single').color === '#c0392b', '刷新后自定义水槽颜色丢失')
  const b2 = st.cabinets.find((x) => x.id === cabB)
  assert(b2.hardware.some((h) => h.productId === 'hw-basin-undermount' && h.color === '#ece3d2'), '刷新后台盆与饰面丢失')
  const c2 = st.cabinets.find((x) => x.id === cabC)
  assert(c2.drawers.some((d) => d.productId === 'hw-drawer-wood'), '刷新后抽屉丢失')
  log('刷新页面：产品库、已安装五金 / 抽屉与自定义饰面均完整恢复')

  // === 10. 自由拼装区：没有柜体也能安装参数化五金 ===
  await page.locator('[title="返回首页"]').click()
  await page.waitForSelector('.catalog-card')
  await page.locator('.recent-actions .btn').filter({ hasText: '新建空白工程' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(600)
  await openLib(page)
  await installFromLibrary(page, 'hw-basket-base')
  st = await state(page)
  const ff = st.cabinets.find((x) => x.freeform)
  const ffHw = ff && ff.hardware.find((h) => h.productId === 'hw-basket-base')
  assert(ffHw, '自由拼装区未安装普通拉篮')
  assert(ffHw.position[0] >= 1000, `自由拼装区五金应摆在原点右侧安装台，避免遮挡手拼板件：x=${ffHw.position[0]}`)
  assert(st.fit === null, '自由拼装区安装不应报错')
  log(`自由拼装区：无柜体时可直接安装参数化拉篮（x=${Math.round(ffHw.position[0])}mm）`)

  // === 11. 移动端（平板 820×1180）：五金库无横向溢出 ===
  const m = await browser.newPage({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true })
  m.on('pageerror', (e) => errors.push('MOBILE PAGEERR ' + String(e)))
  m.on('console', (msg) => { if (msg.type() === 'error') errors.push('MOBILE CONSOLE ' + msg.text()) })
  await m.goto(BASE, { waitUntil: 'networkidle' })
  await m.waitForTimeout(500)
  if (await m.locator('.editor').count()) {
    await m.locator('[title="返回首页"]').click()
    await m.waitForSelector('.catalog-card')
  }
  await m.getByRole('button', { name: '新建工程' }).first().click()
  await m.waitForSelector('.viewport canvas')
  await m.waitForTimeout(500)
  const mBtns = m.locator('.mobile-panel-btns button')
  assert(await mBtns.count() === 2, '平板缺少面板切换按钮')
  await mBtns.nth(0).click()
  await m.waitForTimeout(300)
  await m.locator('.library-tabs button[title="五金库"]').scrollIntoViewIfNeeded()
  await m.locator('.library-tabs button[title="五金库"]').click()
  await m.waitForTimeout(400)
  assert(await m.locator('.hw-card').count() >= 50, '平板五金库卡片未渲染')
  const mInfo = await m.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  assert(mInfo.sw <= mInfo.cw + 1, `平板五金库出现横向溢出：${mInfo.sw} > ${mInfo.cw}`)
  const mCard = await m.locator('.hw-card').first().boundingBox()
  assert(mCard && mCard.x + mCard.width <= 820 + 1, '平板五金卡片超出屏幕')
  await m.close()
  log('平板 820×1180：五金库正常显示、无横向溢出')

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[hw] FAILED:', e.message)
  if (errors.length) console.error(errors.slice(0, 12).join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
