import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[sketch]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const M = 160
/** 柜体世界坐标 (mm，原点左下) → 屏幕像素坐标 */
const toScreen = (page, wx, wy, H = 2400) => page.evaluate(([wx, wy, H, M]) => {
  const svg = document.querySelector('[data-sketch-svg]')
  const ctm = svg.getScreenCTM()
  const pt = svg.createSVGPoint()
  pt.x = wx + M
  pt.y = M + H - wy
  const p = pt.matrixTransform(ctm)
  return { x: p.x, y: p.y }
}, [wx, wy, H, M])

const counts = (page, sel, attr) => page.evaluate(([sel, attr]) => {
  const out = {}
  document.querySelectorAll(sel).forEach((e) => {
    const v = attr ? e.getAttribute(attr) ?? '' : ''
    out[v] = (out[v] || 0) + 1
  })
  return out
}, [sel, attr])

const centerOf = async (page, sel) => {
  const box = await page.locator(sel).first().boundingBox()
  assert(box, `找不到元素：${sel}`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

const readState = (page) => page.evaluate(() => {
  const s = window.__store.getState()
  const cabs = s.project?.cabinets ?? []
  const cab = cabs.find((c) => c.id === s.selectedCabinetId) ?? cabs[0]
  return {
    sketchOpen: s.sketchOpen, sketchCabinetId: s.sketchCabinetId, view: s.view,
    selectedCabinetId: s.selectedCabinetId, count: cabs.length,
    cab: cab ? {
      id: cab.id, name: cab.name, category: cab.category, ruleId: cab.ruleId,
      width: cab.width, height: cab.height, depth: cab.depth,
      panels: cab.panels.map((p) => p.kind), doors: cab.doors.length, drawers: cab.drawers.length,
      hardware: cab.hardware.map((h) => h.type),
      lines: cab.sketch?.lines?.length ?? -1,
      overrides: cab.sketch?.overrides ?? null,
    } : null,
  }
})

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }

  // === 1. 首页入口 → 空白画柜 ===
  await page.locator('[data-home-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForSelector('[data-sketch-svg]')
  await page.waitForTimeout(700)
  assert(await page.locator('[data-sketch-empty-tip]').count() === 1, '空白画柜未显示引导提示')
  assert(await page.locator('[data-sketch-cell]').count() === 1, '空白画柜应只有 1 个整格')
  assert(await page.locator('[data-sketch-line]').count() === 0, '空白画柜不应有分隔线')
  const blankHint = await page.locator('[data-sketch-hint]').innerText()
  assert(blankHint.includes('拖一小段'), `空白画柜提示异常：${blankHint}`)
  assert((await page.locator('.sk-brand-text').innerText()).includes('新画柜 · 1800×2400×600'), '画柜标题尺寸异常')
  log('空白画柜：1 整格 + 引导提示 OK')

  // === 2. 划一笔横线：拖动中出现预览（橙虚线 + 上/下尺寸），松手自动贯穿撑满 ===
  const p0 = await toScreen(page, 300, 1730)
  const pMid = await toScreen(page, 420, 1735)
  const p1 = await toScreen(page, 520, 1742)
  await page.mouse.move(p0.x, p0.y)
  await page.mouse.down()
  await page.mouse.move(pMid.x, pMid.y, { steps: 6 })
  await page.waitForTimeout(180)
  assert(await page.locator('[data-sketch-preview]').count() === 1, '拖动中未出现划线预览')
  const pvTxt = await page.locator('[data-sketch-preview]').evaluate((e) => e.textContent ?? '')
  assert(pvTxt.includes('上') && pvTxt.includes('下'), `横线预览未显示上下尺寸：${pvTxt}`)
  await page.mouse.move(p1.x, p1.y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(350)
  assert(await page.locator('[data-sketch-preview]').count() === 0, '松手后预览应消失')
  assert(await page.locator('[data-sketch-line]').count() === 1, '划一笔后应生成 1 条分隔线')
  assert(await page.locator('[data-sketch-cell]').count() === 2, '横线应把整格一分为二')
  assert(await page.locator('[data-sketch-empty-tip]').count() === 0, '有分隔线后空状态引导应隐藏')
  const afterH = await counts(page, '[data-sketch-cell]', 'data-cell-module')
  assert(afterH.doubleDoor === 1 && afterH.hanging === 1, `横线分区自动识别异常：${JSON.stringify(afterH)}`)
  log('划横线：预览「' + pvTxt.trim() + '」→ 1 线 2 格（上对开门 660 高 + 下挂衣区）OK')

  // === 3. 竖线只切所在格，不会切穿另一格 ===
  const v0 = await toScreen(page, 700, 200)
  const v1 = await toScreen(page, 740, 520)
  await page.mouse.move(v0.x, v0.y)
  await page.mouse.down()
  await page.mouse.move(v1.x, v1.y, { steps: 6 })
  await page.waitForTimeout(150)
  const pvV = await page.locator('[data-sketch-preview]').evaluate((e) => e.textContent ?? '')
  assert(pvV.includes('左') && pvV.includes('右'), `竖线预览未显示左右尺寸：${pvV}`)
  await page.mouse.up()
  await page.waitForTimeout(350)
  assert(await page.locator('[data-sketch-line]').count() === 2, '竖线后应有 2 条分隔线')
  assert(await page.locator('[data-sketch-cell]').count() === 3, '竖线应只切所在格（共 3 格）')
  log('划竖线：预览「' + pvV.trim() + '」→ 只切所在格（共 3 格）OK')

  // === 4. 擦除 → 合并；撤销 / 恢复 ===
  await page.locator('[data-sketch-tool="erase"]').click()
  const linePt = await toScreen(page, 900, 1740)
  await page.mouse.click(linePt.x, linePt.y)
  await page.waitForTimeout(350)
  assert(await page.locator('[data-sketch-line]').count() === 0, '擦除横线后失去支撑的竖线也应被清理')
  assert(await page.locator('[data-sketch-cell]').count() === 1, '擦除横线后整柜应合并为 1 格')
  const eraseMsg = await page.locator('[data-sketch-message]').innerText()
  assert(eraseMsg.includes('擦除') && eraseMsg.includes('合并'), `擦除提示异常：${eraseMsg}`)
  await page.locator('[data-sketch-undo]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('[data-sketch-cell]').count() === 3, '撤销后应恢复 3 格')
  await page.locator('[data-sketch-redo]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('[data-sketch-cell]').count() === 1, '恢复后应回到 1 格')
  await page.locator('[data-sketch-undo]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('[data-sketch-cell]').count() === 3, '再次撤销应恢复 3 格')
  await page.locator('[data-sketch-tool="pen"]').click()
  log('擦除 + 撤销 + 恢复：OK')

  // === 5. 清空 + 载入示例 ===
  await page.locator('[data-clear-sketch]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('[data-sketch-line]').count() === 0, '清空后应无分隔线')
  await page.locator('[data-load-example]').click()
  await page.waitForTimeout(1100)
  assert(await page.locator('[data-sketch-line]').count() === 7, '示例应为 7 条分隔线')
  assert(await page.locator('[data-sketch-cell]').count() === 9, '示例应为 9 个分区')
  const exMods = await counts(page, '[data-sketch-cell]', 'data-cell-module')
  assert(exMods.doubleDoor === 2 && exMods.drawer === 4 && exMods.hanging === 1 && exMods.niche === 1 && exMods.shoe === 1,
    `示例自动识别分布异常：${JSON.stringify(exMods)}`)
  assert(await page.locator('[data-cell-hint]').count() === 9, '示例应显示 9 个功能标签')
  await page.locator('[data-toggle-hints]').click()
  await page.waitForTimeout(200)
  assert(await page.locator('[data-cell-hint]').count() === 0, '关闭标注后功能标签应隐藏')
  await page.locator('[data-toggle-hints]').click()
  await page.waitForTimeout(200)
  assert(await page.locator('[data-cell-hint]').count() === 9, '重新打开标注后功能标签应恢复')
  log('示例线稿：7 线 9 格', JSON.stringify(exMods), 'OK')

  // === 6. 效果图舞台：门板 / 抽屉 / 挂衣区 / 展示格 / 鞋架 ===
  await page.locator('[data-stage="render"]').click()
  await page.waitForSelector('[data-render-scene]')
  await page.waitForTimeout(1200)
  const rMods = await counts(page, '[data-render-cell]', 'data-render-module')
  assert(JSON.stringify(rMods) === JSON.stringify(exMods), `效果图分区与线稿不一致：${JSON.stringify(rMods)}`)
  assert(await page.locator('[data-render-module="doubleDoor"] [data-knob]').count() === 4, '2 组对开门应画 4 个拉手')
  assert(await page.locator('[data-render-module="hanging"] [data-rod]').count() === 1, '挂衣区缺少衣通')
  assert(await page.locator('[data-render-module="hanging"] [data-garments="3"]').count() === 1, '挂衣区缺少 3 件衣物')
  assert(await page.locator('[data-render-module="niche"] [data-led]').count() === 1, '展示格缺少灯带')
  assert(await page.locator('[data-render-module="niche"] [data-decor]').count() === 1, '展示格缺少摆件')
  assert(await page.locator('[data-render-module="shoe"] [data-shoes]').count() >= 2, '鞋架缺少鞋子')
  assert(await page.locator('[data-render-board]').count() === 7, '效果图应绘制 7 块隔板')
  log('效果图场景：门板拉手/抽屉/挂衣区(衣通+3 件衣物)/展示格(灯带+摆件)/鞋架 OK')

  // === 7. 点格子换功能：展示格 → 层板格 → 恢复自动 ===
  const nichePt = await centerOf(page, '[data-render-module="niche"]')
  await page.mouse.click(nichePt.x, nichePt.y)
  await page.waitForTimeout(400)
  assert(await page.locator('[data-cell-palette]').count() === 1, '点击效果图分区未弹出功能面板')
  const palTxt = await page.locator('[data-cell-palette]').innerText()
  assert(palTxt.includes('自动识别：展示格') && palTxt.includes('mm'), `功能面板内容异常：${palTxt.slice(0, 80)}`)
  await page.locator('[data-set-module="shelf"]').click()
  await page.waitForTimeout(600)
  const rMods2 = await counts(page, '[data-render-cell]', 'data-render-module')
  assert(!rMods2.niche && rMods2.shelf === 1, `改为层板格后效果图未更新：${JSON.stringify(rMods2)}`)
  assert(await page.locator('[data-cell-palette]').innerText().then((t) => t.includes('手动指定：层板格')), '面板未显示手动指定')
  await page.locator('[data-set-module="auto"]').click()
  await page.waitForTimeout(600)
  const rMods3 = await counts(page, '[data-render-cell]', 'data-render-module')
  assert(rMods3.niche === 1 && !rMods3.shelf, `恢复自动后未回到展示格：${JSON.stringify(rMods3)}`)
  await page.locator('[data-palette-close]').click()
  await page.waitForTimeout(200)
  assert(await page.locator('[data-cell-palette]').count() === 0, '功能面板未关闭')
  log('点格换功能：展示格 → 层板格 → 恢复自动识别 OK')

  // === 8. 整柜尺寸：改深度保留全部线；缩小宽度自动清理越界线并可撤销 ===
  await page.locator('[data-stage="sketch"]').click()
  await page.waitForTimeout(600)
  await page.locator('[data-open-size]').click()
  await page.waitForSelector('[data-size-pop]')
  await page.locator('[data-size-d]').fill('650')
  await page.locator('[data-apply-size]').click()
  await page.waitForTimeout(500)
  assert(await page.locator('[data-size-pop]').count() === 0, '应用尺寸后弹层未关闭')
  assert(await page.locator('[data-sketch-line]').count() === 7 && await page.locator('[data-sketch-cell]').count() === 9, '改深度后分区应保持不变')
  assert((await page.locator('.sk-brand-text').innerText()).includes('1800×2400×650'), '改深度后标题尺寸未更新')
  await page.locator('[data-open-size]').click()
  await page.waitForSelector('[data-size-pop]')
  await page.locator('[data-size-h]').fill('1500')
  await page.locator('[data-apply-size]').click()
  await page.waitForTimeout(500)
  assert(await page.locator('[data-sketch-line]').count() === 5, '降低高度后越界/失效的分隔线应被清理（剩 5 条）')
  assert(await page.locator('[data-sketch-cell]').count() === 7, '降低高度后应保留 7 个有效分区')
  const szMsg = await page.locator('[data-sketch-message]').innerText()
  assert(szMsg.includes('2 条线') && szMsg.includes('被清理') && szMsg.includes('可撤销'), `改尺寸清理提示异常：${szMsg}`)
  await page.locator('[data-sketch-undo]').click()
  await page.waitForTimeout(500)
  assert(await page.locator('[data-sketch-line]').count() === 7 && await page.locator('[data-sketch-cell]').count() === 9, '撤销尺寸后应恢复 7 线 9 格')
  // 恢复 600 深度，保持默认示例尺寸
  await page.locator('[data-open-size]').click()
  await page.waitForSelector('[data-size-pop]')
  await page.locator('[data-size-d]').fill('600')
  await page.locator('[data-apply-size]').click()
  await page.waitForTimeout(450)
  assert((await page.locator('.sk-brand-text').innerText()).includes('1800×2400×600'), '深度未恢复 600')
  log('整柜尺寸：改深 650 保留 7 线 9 格 / 改高 1500 清理 2 线剩 5 线 7 格 / 撤销恢复 OK')

  // === 9. 生成柜体 → 真实板件/门板/抽屉/五金 ===
  await page.locator('[data-sketch-commit]').click()
  await page.waitForSelector('[data-sketch-studio]', { state: 'detached' })
  await page.waitForTimeout(750)
  const st = await readState(page)
  assert(st.sketchOpen === false && st.sketchCabinetId === null, '生成后应关闭画柜并清理编辑目标')
  assert(st.count === 1 && st.cab, `应生成 1 个柜体，实际 ${st.count}`)
  const cab = st.cab
  assert(cab.width === 1800 && cab.height === 2400 && cab.depth === 600, `柜体尺寸异常：${cab.width}×${cab.height}×${cab.depth}`)
  assert(cab.lines === 7, `柜体草图应保留 7 条线，实际 ${cab.lines}`)
  assert(cab.doors === 4, `示例应生成 4 扇门板（2 组对开），实际 ${cab.doors}`)
  assert(cab.drawers === 4, `示例应生成 4 个抽屉，实际 ${cab.drawers}`)
  assert(cab.category === 'wardrobe' && cab.ruleId === 'custom', `柜体分类/规则异常：${cab.category}/${cab.ruleId}`)
  assert(cab.hardware.filter((h) => h === 'hangerRod').length === 1, `挂衣杆数量异常：${JSON.stringify(cab.hardware)}`)
  assert(cab.hardware.filter((h) => h === 'ledStrip').length >= 3, `灯带数量异常：${JSON.stringify(cab.hardware)}`)
  const drawerPanels = cab.panels.filter((k) => ['drawerFront', 'drawerSide', 'drawerBottom'].includes(k)).length
  assert(drawerPanels === 16, `4 个抽屉应有 16 块抽屉板件，实际 ${drawerPanels}`)
  assert(cab.panels.filter((k) => k === 'divider').length >= 3 && cab.panels.filter((k) => k === 'fixedShelf').length >= 3, `隔板/固定层板数量不足：${JSON.stringify(cab.panels)}`)
  assert(cab.panels.includes('leftSide') && cab.panels.includes('rightSide') && cab.panels.includes('back'), '缺少柜体侧板/背板')
  assert(st.selectedCabinetId === cab.id && st.view === '3d', '生成后未自动选中新柜体或未切回 3D')
  log(`生成柜体：${cab.panels.length} 块板件 · ${cab.doors} 门 · ${cab.drawers} 抽屉 · 五金 ${JSON.stringify(cab.hardware)} OK`)

  // 属性面板：草图分区摘要 + 重新进入画柜编辑
  await page.waitForSelector('[data-sketch-summary]')
  const sumTxt = await page.locator('[data-sketch-summary]').innerText()
  assert(sumTxt.includes('9 个分区') && sumTxt.includes('挂衣区') && sumTxt.includes('展示格') && sumTxt.includes('鞋架'), `属性面板摘要异常：${sumTxt.replace(/\s+/g, ' ')}`)
  log('属性面板摘要：', sumTxt.replace(/\s+/g, ' ').slice(0, 90))

  // === 10. 重新进入画柜编辑 → 改一格功能 → 更新柜体（不新增柜子） ===
  await page.locator('[data-reedit-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForTimeout(800)
  assert(await page.locator('[data-sketch-cell]').count() === 9, '重新编辑应载入 9 格草图')
  assert((await page.locator('.sk-brand-text').innerText()).includes('正在编辑草图'), '重新编辑标题应显示正在编辑草图')
  assert((await page.locator('[data-sketch-commit]').innerText()).includes('更新柜体'), '重新编辑按钮应为更新柜体')
  const reNiche = await centerOf(page, '[data-sketch-cell][data-cell-module="niche"]')
  await page.mouse.click(reNiche.x, reNiche.y)
  await page.waitForTimeout(350)
  assert(await page.locator('[data-cell-palette]').count() === 1, '线稿单击分区未弹出功能面板')
  await page.locator('[data-set-module="open"]').click()
  await page.waitForTimeout(350)
  await page.locator('[data-palette-close]').click()
  await page.waitForTimeout(200)
  await page.locator('[data-sketch-commit]').click()
  await page.waitForSelector('[data-sketch-studio]', { state: 'detached' })
  await page.waitForTimeout(650)
  const st2 = await readState(page)
  assert(st2.count === 1, `更新柜体不应新增柜子，实际 ${st2.count} 个`)
  assert(st2.cab.id === cab.id && st2.cab.name === cab.name, '更新柜体不应更换 id / 名称')
  assert(st2.cab.lines === 7 && st2.cab.doors === 4 && st2.cab.drawers === 4, '更新后分区/门板/抽屉数量异常')
  const ovVals = Object.values(st2.cab.overrides ?? {})
  assert(ovVals.includes('open'), `更新后未保留手动指定功能：${JSON.stringify(st2.cab.overrides)}`)
  log('重新编辑并更新柜体：同 1 个柜体、覆盖功能 open 已生效 OK')

  // === 11. 关闭按钮（不保存）===
  await page.waitForSelector('[data-reedit-sketch]')
  await page.locator('[data-reedit-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForTimeout(500)
  await page.locator('[data-clear-sketch]').click()
  await page.waitForTimeout(250)
  await page.locator('[data-close-sketch-editor]').click()
  await page.waitForSelector('[data-sketch-studio]', { state: 'detached' })
  await page.waitForTimeout(400)
  const st3 = await readState(page)
  assert(st3.count === 1 && st3.cab.lines === 7, '关闭画柜不应保存未提交的清空操作')
  log('关闭不保存：原有 7 条草图线保持不变 OK')

  // === 12. 手机 390×844：画柜浮层不横向溢出，关键按钮在屏内 ===
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(500)
  await page.evaluate(() => { window.__store.getState().openSketch() })
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForTimeout(900)
  const mob = await page.evaluate(() => {
    const commit = document.querySelector('[data-sketch-commit]').getBoundingClientRect()
    const close = document.querySelector('[data-close-sketch-editor]').getBoundingClientRect()
    const pen = document.querySelector('[data-sketch-tool="pen"]').getBoundingClientRect()
    return {
      sw: document.documentElement.scrollWidth, iw: innerWidth,
      modalSW: document.querySelector('.sk-modal').scrollWidth,
      stageSW: document.querySelector('.sk-stage').scrollWidth,
      commit: [Math.round(commit.left), Math.round(commit.right), Math.round(commit.top), Math.round(commit.bottom)],
      close: [Math.round(close.left), Math.round(close.right)],
      pen: [Math.round(pen.left), Math.round(pen.top), Math.round(pen.width)],
    }
  })
  assert(mob.sw <= 392, `手机 390 宽文档横向溢出：scrollWidth=${mob.sw}`)
  assert(mob.modalSW <= 392 && mob.stageSW <= 392, `手机画柜浮层溢出：modal=${mob.modalSW} stage=${mob.stageSW}`)
  assert(mob.commit[0] >= 0 && mob.commit[1] <= 392 && mob.commit[3] <= 846, `手机端「生成柜体」按钮超出屏幕：${mob.commit}`)
  assert(mob.close[1] <= 392, `手机端关闭按钮超出屏幕：${mob.close}`)
  await page.locator('[data-load-example]').click()
  await page.waitForTimeout(600)
  await page.locator('[data-stage="render"]').click()
  await page.waitForTimeout(1000)
  assert(await page.locator('[data-render-scene]').count() === 1, '手机端效果图场景未渲染')
  const mob2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }))
  assert(mob2.sw <= 392, `手机端效果图横向溢出：${mob2.sw}`)
  await page.locator('[data-close-sketch-editor]').click()
  await page.waitForSelector('[data-sketch-studio]', { state: 'detached' })
  log('手机 390×844：无横向溢出、生成/关闭按钮在屏内、效果图正常 OK')

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[sketch] FAILED:', e.message)
  if (errors.length) console.error(errors.slice(0, 12).join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
