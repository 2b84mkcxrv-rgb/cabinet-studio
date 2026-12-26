import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[drawn]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const selCab = (page) => page.evaluate(() => {
  const s = window.__store.getState()
  const c = s.project.cabinets.find((x) => x.id === s.selectedCabinetId) ?? s.project.cabinets[0]
  return { id: c.id, name: c.name, width: c.width, height: c.height, depth: c.depth, drawn: c.drawn, panels: c.panels.length, doors: c.doors.length, hardware: c.hardware.map((h) => ({ id: h.id, type: h.type, name: h.name, position: h.position, size: h.size, customized: !!h.customized })) }
})
const countType = (cab, t) => cab.hardware.filter((h) => h.type === t).length

/** 画布 mm 坐标 → 屏幕坐标（与 DrawnStudio 的映射一致：viewBox 780×560、pad 38、按宽高居中等比缩放） */
const mapper = (W, H, box) => {
  const scale = Math.min((780 - 38 * 2) / W, (560 - 38 * 2) / H)
  const ox = (780 - W * scale) / 2
  const oy = (560 - H * scale) / 2
  return (x, y) => ({
    x: box.x + ((ox + x * scale) / 780) * box.width,
    y: box.y + ((oy + (H - y) * scale) / 560) * box.height,
  })
}

async function stroke(page, pts, steps = 8) {
  await page.mouse.move(pts[0].x, pts[0].y)
  await page.mouse.down()
  for (let i = 1; i < pts.length; i++) await page.mouse.move(pts[i].x, pts[i].y, { steps })
  await page.mouse.up()
  await page.waitForTimeout(140)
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
  // 先建一个普通柜体作为工程起点（确保有工程）
  await page.locator('.catalog-card').filter({ hasText: '金属支架衣柜' }).first().click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(900)
  const before = await page.evaluate(() => window.__store.getState().project.cabinets.length)

  // ============ 1. 金属架置衣区：笔触画立柱 / 层板 / 挂衣杆 → 自动生成 ============
  await page.locator('[data-open-drawn]').click()
  await page.waitForSelector('[data-drawn-studio]')
  assert(await page.locator('[data-drawn-mode="metal"].active').count() === 1, '默认应选中「金属架置衣区」')
  await page.waitForTimeout(200)
  let box = await page.locator('[data-drawn-canvas]').boundingBox()
  let M = mapper(1800, 2400, box)

  // 立柱 1（落地通高）
  await stroke(page, [M(300, 30), M(302, 900), M(299, 1700), M(300, 2230)])
  assert((await page.locator('[data-drawn-message]').innerText()).includes('立柱'), '竖线应识别为立柱')
  // 立柱 2
  await stroke(page, [M(1500, 40), M(1501, 1000), M(1499, 2300)])
  // 网格层板（横线）
  await stroke(page, [M(200, 1200), M(700, 1203), M(1200, 1198), M(1600, 1201)])
  // 挂衣杆（指定画笔）
  await page.locator('[data-drawn-brush="rod"]').click()
  await stroke(page, [M(250, 1900), M(700, 1902), M(1100, 1899), M(1550, 1901)])
  assert((await page.locator('[data-drawn-message]').innerText()).includes('挂衣杆'), '挂衣杆画笔 + 横线应识别为挂衣杆')
  assert(await page.locator('[data-drawn-unit-row]').count() === 4, '金属架应有 4 个笔触部件')
  const kinds = await page.locator('[data-drawn-unit-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-drawn-unit-kind')))
  assert(JSON.stringify(kinds) === JSON.stringify(['upright', 'upright', 'shelf', 'rod']), `部件类型异常：${JSON.stringify(kinds)}`)

  // 错误笔触不生成部件，明确提示
  await page.locator('[data-drawn-brush="auto"]').click()
  const shortStart = M(900, 600), shortEnd = M(930, 600)
  await page.mouse.move(shortStart.x, shortStart.y); await page.mouse.down(); await page.mouse.move(shortEnd.x, shortEnd.y, { steps: 2 }); await page.mouse.up()
  await page.waitForTimeout(150)
  const badMsg = await page.locator('[data-drawn-message]').evaluate((e) => e.textContent)
  assert(badMsg.includes('太短') || badMsg.includes('没识别'), `过短笔触应明确提示：${badMsg}`)
  assert(await page.locator('[data-drawn-unit-row]').count() === 4, '错误笔触不应生成部件')
  // 撤销 / 重做按钮可用性
  assert(await page.locator('[data-drawn-undo]').isEnabled(), '撤销按钮应可用')

  await page.locator('[data-drawn-commit]').click()
  await page.waitForSelector('[data-drawn-studio]', { state: 'detached' })
  await page.waitForTimeout(700)
  let cab = await selCab(page)
  log('金属架生成', cab.name, 'drawn', cab.drawn?.mode, 'units', cab.drawn?.units.length, 'hw', cab.hardware.length)
  assert(cab.drawn?.mode === 'metal' && cab.drawn.units.length === 4, '金属架柜体应保存 4 个笔触部件')
  assert(cab.panels === 0 && cab.doors === 0, '手绘结构柜体不应带规则板件/门板')
  assert(countType(cab, 'floorUpright') === 2, `应生成 2 根通天立柱，实际 ${countType(cab, 'floorUpright')}`)
  assert(countType(cab, 'wireShelf') === 1, '应生成 1 块网格层板')
  assert(countType(cab, 'shelfBracket') === 2 && countType(cab, 'wallBracket') === 2, '层板应按立柱自动配 2 组托臂')
  assert(countType(cab, 'hangerRod') === 1, '应生成 1 根挂衣杆')
  assert(countType(cab, 'railBracket') === 2, '挂衣杆两端应自动配支架')
  const shelf = cab.hardware.find((h) => h.type === 'wireShelf')
  assert(Math.abs(shelf.size[0] - 1400) < 2, `层板宽度应按笔触=1400mm，实际 ${shelf.size[0]}`)
  const up1 = cab.hardware.find((h) => h.type === 'floorUpright')
  assert(Math.abs(up1.size[1] - 2230) < 3, `立柱高度应吸附到地面并取笔触顶=2230mm，实际 ${up1.size[1]}`)
  assert(await page.evaluate(() => window.__store.getState().project.cabinets.length) === before + 1, '应新增 1 个手绘柜体')

  // 成品可继续编辑：属性面板显示手绘结构摘要与重新编辑入口
  assert(await page.locator('[data-edit-drawn]').count() === 1, '属性面板缺少「重新编辑手绘结构」入口')
  const sumTxt = await page.locator('[data-drawn-summary]').innerText()
  assert(sumTxt.includes('4') && sumTxt.includes('10'), `手绘结构摘要异常：${sumTxt}`)
  // 选中部件 → 属性面板显示选中五金（可改尺寸/材质）
  const rod = cab.hardware.find((h) => h.type === 'hangerRod')
  await page.evaluate(([cid, hid]) => window.__store.getState().selectPart({ kind: 'hardware', id: hid }), [cab.id, rod.id])
  await page.waitForTimeout(250)
  assert((await page.locator('.properties').innerText()).includes('选中五金'), '选中手绘部件后属性面板应显示五金属性')

  // 属性面板修改挂衣杆位置 → updateHardware 应标 customized；再重算柜体确认不被覆盖
  await page.evaluate(([cid, hid]) => {
    const s = window.__store.getState()
    s.updateHardware(cid, hid, { position: [900, 2010, 375] })
    s.updateCabinet(cid, {})
  }, [cab.id, rod.id])
  await page.waitForTimeout(300)
  const rodEdit = (await selCab(page)).hardware.find((h) => h.type === 'hangerRod')
  assert(rodEdit && Math.abs(rodEdit.position[1] - 2010) < 1 && rodEdit.customized, `属性面板改位置后重算应保留并标 customized：${JSON.stringify(rodEdit?.position)} customized=${rodEdit?.customized}`)
  // 生成后应请求相机聚焦到新柜体（三维画面立刻能看到成品）
  const focusId = await page.evaluate(() => window.__store.getState().cameraFocus?.id)
  assert(focusId === cab.id, '生成手绘结构后应自动聚焦新柜体')

  await page.locator('[data-edit-drawn]').click()
  await page.waitForSelector('[data-drawn-studio]')
  await page.waitForTimeout(250)
  assert(await page.locator('[data-drawn-unit-row]').count() === 4, '重新编辑应载入已有 4 个笔触部件')
  assert(await page.locator('[data-drawn-mode="cat"]').isDisabled(), '编辑已有金属架时不应切换为猫爬架')
  box = await page.locator('[data-drawn-canvas]').boundingBox()
  M = mapper(1800, 2400, box)
  await stroke(page, [M(200, 700), M(900, 702), M(1600, 699)])
  assert(await page.locator('[data-drawn-unit-row]').count() === 5, '新增一笔层板后应有 5 个部件')
  // 删除选中部件再撤销恢复（验证删除/撤销可用）
  await page.locator('[data-drawn-unit-row]').last().locator('.ds-row-del').click()
  await page.waitForTimeout(150)
  assert(await page.locator('[data-drawn-unit-row]').count() === 4, '删除部件后应剩 4 个')
  await page.locator('[data-drawn-undo]').click()
  await page.waitForTimeout(150)
  assert(await page.locator('[data-drawn-unit-row]').count() === 5, '撤销后应恢复 5 个部件')
  await page.locator('[data-drawn-commit]').click()
  await page.waitForSelector('[data-drawn-studio]', { state: 'detached' })
  await page.waitForTimeout(600)
  cab = await selCab(page)
  assert(cab.drawn.units.length === 5, '保存后应有 5 个笔触部件')
  assert(countType(cab, 'wireShelf') === 2, '保存后应有 2 块网格层板')
  const rod2 = cab.hardware.find((h) => h.type === 'hangerRod')
  assert(rod2 && Math.abs(rod2.position[1] - 2010) < 1 && rod2.customized, `重新保存手绘结构应保留挂衣杆手动位置：${JSON.stringify(rod2?.position)} customized=${rod2?.customized}`)
  log('重新编辑保存：层板', countType(cab, 'wireShelf'), '挂衣杆位置保留', rod2.position)

  // ============ 2. 猫爬架：柱子 / 跳台 / 画圈猫窝 → 自动生成 ============
  await page.locator('[data-open-drawn]').click()
  await page.waitForSelector('[data-drawn-studio]')
  await page.locator('[data-drawn-mode="cat"]').click()
  await page.waitForTimeout(250)
  assert(await page.locator('[data-drawn-mode="cat"].active').count() === 1, '应切换到猫爬架模式')
  assert(await page.locator('[data-drawn-unit-row]').count() === 0, '切换模式画布应清空')
  box = await page.locator('[data-drawn-canvas]').boundingBox()
  M = mapper(1200, 2200, box)
  await stroke(page, [M(300, 40), M(301, 900), M(299, 1990)])
  assert((await page.locator('[data-drawn-message]').innerText()).includes('剑麻柱'), '竖线应识别为剑麻柱')
  await stroke(page, [M(900, 30), M(901, 800), M(899, 1600)])
  await stroke(page, [M(250, 800), M(600, 802), M(950, 799)])
  assert((await page.locator('[data-drawn-message]').innerText()).includes('跳台'), '横线应识别为跳台')
  // 画一圈 → 猫窝（世界坐标圆心 (600, 1850) 半径 150mm）
  await page.locator('[data-drawn-brush="auto"]').click()
  const loop = []
  for (let i = 0; i <= 46; i++) {
    const t = (i / 46) * Math.PI * 2
    loop.push(M(600 + Math.cos(t) * 150, 1850 + Math.sin(t) * 150))
  }
  await stroke(page, loop, 1)
  const loopMsg = await page.locator('[data-drawn-message]').innerText()
  assert(loopMsg.includes('猫窝'), `画圈应识别为猫窝：${loopMsg}`)
  assert(await page.locator('[data-drawn-unit-row]').count() === 4, '猫爬架应有 4 个笔触部件')
  const catKinds = await page.locator('[data-drawn-unit-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-drawn-unit-kind')))
  assert(JSON.stringify(catKinds) === JSON.stringify(['post', 'post', 'platform', 'house']), `猫爬架部件异常：${JSON.stringify(catKinds)}`)

  await page.locator('[data-drawn-commit]').click()
  await page.waitForSelector('[data-drawn-studio]', { state: 'detached' })
  await page.waitForTimeout(700)
  cab = await selCab(page)
  log('猫爬架生成', cab.name, 'units', cab.drawn?.units.length, 'hw', cab.hardware.length)
  assert(cab.name.includes('猫爬架') && cab.drawn?.mode === 'cat', '应生成猫爬架手绘柜体')
  assert(cab.panels === 0 && cab.doors === 0, '猫爬架不应生成规则板件')
  assert(countType(cab, 'catPost') === 2, `应生成 2 根剑麻柱，实际 ${countType(cab, 'catPost')}`)
  assert(countType(cab, 'catPlatform') === 3, `应有 1 个跳台 + 2 个落地底座，实际 ${countType(cab, 'catPlatform')}`)
  assert(countType(cab, 'catHouse') === 1, '应生成 1 个猫窝')
  const postA = cab.hardware.find((h) => h.type === 'catPost')
  assert(Math.abs(postA.size[1] - 1990) < 4 && Math.abs(postA.size[0] - 80) < 1, `剑麻柱应落地吸附并取笔触顶 1990mm：${JSON.stringify(postA.size)}`)
  const plat = cab.hardware.find((h) => h.type === 'catPlatform' && h.name.includes('跳台'))
  assert(plat && Math.abs(plat.size[0] - 700) < 3 && Math.abs(plat.position[1] - 800) < 3, `跳台尺寸/位置异常：${JSON.stringify(plat)}`)
  const houseOpen = await page.locator('[data-drawn-summary]').innerText()
  assert(houseOpen.includes('6'), `猫爬架摘要异常：${houseOpen}`)

  // ============ 3. 移动端 390：打开手绘工坊不横向溢出 ============
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await page.locator('[data-open-drawn]').click()
  await page.waitForSelector('[data-drawn-studio]')
  await page.waitForTimeout(300)
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - window.innerWidth,
    card: (() => { const el = document.querySelector('.ds-card'); return el ? el.scrollWidth - el.clientWidth : 0 })(),
  }))
  assert(overflow.doc <= 1, `移动端手绘工坊页面横向溢出 ${overflow.doc}px`)
  assert(overflow.card <= 1, `移动端手绘工坊弹窗横向溢出 ${overflow.card}px`)
  await page.locator('[data-drawn-close]').click()
  await page.waitForSelector('[data-drawn-studio]', { state: 'detached' })

  assert(errors.length === 0, `控制台错误：${errors.slice(0, 4).join(' | ')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[drawn] FAILED:', e.message)
  if (errors.length) console.error('[drawn] errors:', errors.slice(0, 6).join(' | '))
  process.exitCode = 1
} finally {
  await browser.close()
}
