import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[r6]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const st = (page, fn, arg) => page.evaluate(fn, arg)
const selCab = (page) => page.evaluate(() => {
  const s = window.__store.getState()
  const c = s.project.cabinets.find((x) => x.id === s.selectedCabinetId) ?? s.project.cabinets[0]
  return c
})

const dragPath = async (page, pts, steps = 2) => {
  await page.mouse.move(pts[0].x, pts[0].y)
  await page.mouse.down()
  for (let i = 1; i < pts.length; i++) await page.mouse.move(pts[i].x, pts[i].y, { steps })
  await page.mouse.up()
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

  // === 1. 进入书柜 ===
  await page.locator('.catalog-card').filter({ hasText: '书柜' }).first().click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(1200)
  const book = await selCab(page)
  const bookId = book.id
  log('进入书柜工程', bookId, '板件', book.panels.length)
  const shelf = book.panels.find((p) => (p.kind === 'fixedShelf' || p.kind === 'adjustableShelf') && p.rotation.every((v) => Math.abs(v) < 1e-3) && Math.min(p.size[0], p.size[1], p.size[2]) > 10)
  assert(shelf, '未找到可用于笔触编辑的层板')
  const shelf2 = book.panels.find((p) => p.id !== shelf.id && (p.kind === 'fixedShelf' || p.kind === 'adjustableShelf') && p.rotation.every((v) => Math.abs(v) < 1e-3))
  assert(shelf2, '未找到第二块层板')

  // === 2. 选中板件 → 属性面板入口 → 笔触画圆开孔 ===
  await st(page, ([id]) => window.__store.getState().selectPart({ kind: 'panel', id }), [shelf.id])
  await page.waitForTimeout(300)
  assert(await page.locator('[data-open-board-cut]').count() === 1, '属性面板缺少笔触编辑板件入口')
  await page.locator('[data-open-board-cut]').click()
  await page.waitForSelector('[data-board-cut-editor]')
  const box = await page.locator('[data-bc-canvas]').boundingBox()
  assert(box, '板件笔触编辑画布未渲染')
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2, rad = 36
  const circlePts = Array.from({ length: 40 }, (_, i) => {
    const t = (i / 39) * Math.PI * 2
    return { x: cx + Math.cos(t) * rad, y: cy + Math.sin(t) * rad }
  })
  await dragPath(page, circlePts, 1)
  await page.waitForTimeout(350)
  const rec = await page.locator('[data-bc-result]').getAttribute('data-bc-rec')
  assert(rec === 'circle', `整圆笔触未被识别为圆：${rec} / ${await page.locator('[data-bc-result]').innerText()}`)
  assert(await page.locator('[data-bc-piece-row]').count() === 2, '圆分块应有主板 + 圆片 2 块')
  const keepVals = await page.locator('[data-bc-keep]').evaluateAll((els) => els.map((e) => e.checked))
  assert(keepVals[0] === true && keepVals[1] === false, `默认保留/丢弃异常：${JSON.stringify(keepVals)}`)
  await page.locator('[data-bc-apply]').click()
  await page.waitForTimeout(900)
  assert(await page.locator('[data-board-cut-editor]').count() === 0, '应用分块后弹窗未关闭')
  const afterCircle = await selCab(page)
  const holePanel = afterCircle.panels.find((p) => p.holes && p.holes.length && (p.name.includes('圆孔') || p.name.includes('开孔')))
  assert(holePanel, '应用圆孔后未生成带真实圆孔的板件')
  assert(holePanel.holes[0].length >= 30, '圆孔轮廓点数不足')
  assert((holePanel.manualNote ?? '').includes('圆形通透孔'), '开孔板件缺少加工说明')
  const circlePanelCount = afterCircle.panels.length
  log('板件笔触画圆：识别整圆 → 主板带 Ø' + Math.round(holePanel.holes[0].reduce((m, p) => Math.max(m, Math.hypot(p[0], p[1])), 0) * 2) + 'mm 真实圆孔，圆片丢弃 OK')

  // === 3. 笔触画贯穿直线 → 自动切两块 → 两块均保留 ===
  await st(page, ([id]) => window.__store.getState().openBoardCut(window.__store.getState().project.cabinets.find((c) => c.id === window.__store.getState().selectedCabinetId)?.id ?? window.__store.getState().project.cabinets[0].id, id), [shelf2.id])
  await page.waitForSelector('[data-board-cut-editor]')
  const box2 = await page.locator('[data-bc-canvas]').boundingBox()
  const yLine = box2.y + box2.height * 0.42
  await dragPath(page, [
    { x: box2.x + box2.width * 0.12, y: yLine },
    { x: box2.x + box2.width * 0.5, y: yLine + 2 },
    { x: box2.x + box2.width * 0.88, y: yLine + 4 },
  ], 6)
  await page.waitForTimeout(350)
  const rec2 = await page.locator('[data-bc-result]').getAttribute('data-bc-rec')
  assert(rec2 === 'line', `直线笔触未识别为直线：${rec2} / ${await page.locator('[data-bc-result]').innerText()}`)
  assert(await page.locator('[data-bc-piece-row]').count() === 2, '直线应切为 2 块')
  await page.locator('[data-bc-apply]').click()
  await page.waitForTimeout(900)
  const afterLine = await selCab(page)
  assert(afterLine.panels.length === circlePanelCount + 1, `直线切分后板件数应为 ${circlePanelCount + 1}，实际 ${afterLine.panels.length}`)
  const pieces = afterLine.panels.filter((p) => (p.name ?? '').includes('切分块'))
  assert(pieces.length === 2, `应有 2 块切分块，实际 ${pieces.length}`)
  assert(pieces.every((p) => p.shapePoints && p.shapePoints.length >= 3 && p.extrudeLength > 0), '切分块应为真实多边形板件')
  log('板件笔触画线：识别标准直线 → 切成 2 块真实多边形板件并保留 OK')

  // === 4. 一键隐藏 / 显示全部文字 ===
  await st(page, ([id]) => window.__store.getState().addAnnotation(id, { text: '测试用途：放书与展示' }), [bookId])
  await page.waitForTimeout(300)
  assert(await page.locator('[data-toggle-annotations]').count() === 1, '工具栏缺少一键隐藏文字按钮')
  await page.locator('[data-toggle-annotations]').click()
  await page.waitForTimeout(200)
  assert(await st(page, () => window.__store.getState().annotationsHidden) === true, '点击后未进入隐藏文字状态')
  assert((await page.locator('[data-toggle-annotations]').innerText()).includes('显示文字'), '隐藏后按钮文案应变为「显示文字」')
  await page.locator('[data-toggle-annotations]').click()
  await page.waitForTimeout(200)
  assert(await st(page, () => window.__store.getState().annotationsHidden) === false, '再次点击未恢复显示文字')
  log('一键隐藏 / 显示全部文字：状态与按钮文案切换正常 OK')

  // === 5. 模拟墙 + 墙面收纳零件（墙上置物篮 / 毛巾杆 / 挂钩排）===
  await page.locator('button[title^="加板"]').click()
  await page.waitForTimeout(200)
  assert(await page.locator('[data-add-kind="wall"]').count() === 1, '工具栏加板缺少「模拟墙」')
  await page.locator('[data-add-kind="wall"]').click()
  await page.waitForTimeout(150)
  const ffInfo = await st(page, () => {
    const s = window.__store.getState()
    const ffId = s.ensureFreeform()
    s.addFreeBoard('wall', [1600, 0, 900])
    s.addHardware(ffId, 'wallBasket')
    s.addHardware(ffId, 'towelBar')
    s.addHardware(ffId, 'hookRail')
    const s2 = window.__store.getState()
    const ff = s2.project.cabinets.find((c) => c.id === ffId)
    return {
      ff: !!ff?.freeform,
      wall: ff?.panels.filter((p) => p.name.includes('模拟墙')).map((p) => p.size),
      hw: ff?.hardware.map((h) => h.type),
    }
  })
  assert(ffInfo.ff, '未创建自由拼装区 / 模拟墙')
  assert(ffInfo.wall.length === 1 && ffInfo.wall[0][0] === 2400 && ffInfo.wall[0][1] === 2200, `模拟墙尺寸异常：${JSON.stringify(ffInfo.wall)}`)
  assert(['wallBasket', 'towelBar', 'hookRail'].every((t) => ffInfo.hw.includes(t)), `墙面收纳五金缺失：${JSON.stringify(ffInfo.hw)}`)
  log('模拟墙（2400×2200）+ 墙上置物篮 / 毛巾杆 / 挂钩排添加 OK')

  // === 6. 自由画柜：笔触长度局部线 + 抽拉置物架 + 拖线调节分区 ===
  await page.locator('[data-open-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForSelector('[data-sketch-svg]')
  await page.waitForTimeout(700)
  const spanSel = page.locator('[data-sketch-span]')
  assert(await spanSel.count() === 1, '画柜缺少笔触长度模式选择')
  await spanSel.selectOption('stroke')
  await page.waitForTimeout(200)
  const toScreen = (wx, wy) => page.evaluate(([wx, wy]) => {
    const svg = document.querySelector('[data-sketch-svg]')
    const ctm = svg.getScreenCTM()
    const pt = svg.createSVGPoint()
    pt.x = wx + 160
    pt.y = 160 + 2400 - wy
    const p = pt.matrixTransform(ctm)
    return { x: p.x, y: p.y }
  }, [wx, wy])
  const a = await toScreen(320, 1720), b = await toScreen(640, 1724)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 })
  await page.mouse.move(b.x, b.y, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  assert(await page.locator('[data-sketch-line]').count() === 1, '短笔触未生成局部线')
  // 点击下方格子 → 面板出现 抽拉置物架 选项并选择
  const cells = page.locator('[data-sketch-cell]')
  const cellCount = await cells.count()
  assert(cellCount >= 1, '画布应保留可点击分区')
  await cells.nth(0).click()
  await page.waitForSelector('[data-cell-palette]')
  const palTxt = await page.locator('[data-cell-palette]').innerText()
  assert(palTxt.includes('抽拉置物架'), '功能面板缺少「抽拉置物架」')
  await page.locator('[data-cell-palette] button').filter({ hasText: '抽拉置物架' }).first().click()
  await page.waitForTimeout(250)
  await page.locator('[data-sketch-commit]').click()
  await page.waitForTimeout(1200)
  const skCab = await selCab(page)
  const skLines = skCab.sketch?.lines ?? []
  assert(skLines.length === 1 && skLines[0].free === true, `笔触长度模式未生成局部 free 线：${JSON.stringify(skLines)}`)
  assert(skLines[0].b - skLines[0].a < skCab.width - 100, `局部线长度异常：${skLines[0].b - skLines[0].a} / 宽 ${skCab.width}`)
  assert(skCab.hardware.some((h) => h.type === 'pullOutShelf'), `抽拉置物架未生成网篮五金：${JSON.stringify(skCab.hardware.map((h) => h.type))}`)
  log('自由画柜：按笔触长度生成局部线（长 ' + Math.round(skLines[0].b - skLines[0].a) + 'mm）+ 抽拉置物架网篮五金 OK')

  // === 7. 异形轮廓：先选方向 → 笔触画三角闭合 → 应用到正面轮廓生成真实柜体 ===
  await st(page, ([id]) => window.__store.getState().selectCabinet(id), [bookId])
  await st(page, () => window.__store.getState().setOutlineOpen(true))
  await page.waitForSelector('[data-outline-editor]')
  assert(await page.locator('[data-outline-start]').count() === 1, '异形编辑器缺少方向选择入口')
  const modeCount = await page.locator('[data-outline-mode]').count()
  assert(modeCount === 3, `方向入口应为 3 个，实际 ${modeCount}`)
  await page.locator('[data-outline-mode="front"]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('[data-outline-start]').count() === 0, '选择方向后选择层应关闭')
  const badge = await page.locator('[data-outline-dir-badge]').innerText()
  assert(badge.includes('正面'), `方向徽标异常：${badge}`)
  const obox = await page.locator('[data-outline-svg]').boundingBox()
  const sp = (fx, fy) => ({ x: obox.x + obox.width * fx, y: obox.y + obox.height * fy })
  // 第 1 笔
  await dragPath(page, [sp(0.34, 0.46), sp(0.4, 0.45), sp(0.46, 0.44), sp(0.52, 0.43), sp(0.58, 0.42), sp(0.64, 0.41)], 3)
  await page.waitForTimeout(350)
  // 第 2 笔
  await dragPath(page, [sp(0.5, 0.5), sp(0.56, 0.56), sp(0.6, 0.62)], 3)
  await page.waitForTimeout(350)
  const v0 = await page.locator('[data-vertex-index="0"]').first().boundingBox()
  assert(v0, '未找到首个轮廓节点')
  // 第 3 笔画回起点附近 → 自动闭合
  await dragPath(page, [sp(0.5, 0.6), sp(0.42, 0.54), { x: v0.x + v0.width / 2, y: v0.y + v0.height / 2 }], 3)
  await page.waitForTimeout(400)
  const rpt = await page.locator('[data-outline-report]').innerText()
  assert(rpt.includes('已闭合'), `轮廓未自动闭合：${rpt.replace(/\n/g, ' | ')}`)
  const shapeTxt = await page.locator('[data-report-shape]').innerText()
  assert(shapeTxt && shapeTxt !== '识别形状', `识别形状为空：${shapeTxt}`)
  await page.locator('[data-apply-outline]').first().click()
  await page.waitForTimeout(1200)
  const outCab = await selCab(page)
  assert(outCab.shape === 'custom' && outCab.outlineDir === 'front', `未保存正面轮廓方向：shape=${outCab.shape} dir=${outCab.outlineDir}`)
  const names = outCab.panels.map((p) => p.name)
  assert(names.some((n) => n.includes('异形背板')), `正面轮廓未生成真实异形背板：${JSON.stringify(names)}`)
  assert(outCab.doors.length > 0 && outCab.doors.some((d) => (d.name ?? '').includes('门板')), `未生成门板：${JSON.stringify(outCab.doors.map((d) => d.name))}`)
  log('异形轮廓：三方向入口 → 选正面 → 笔触 3 笔画自动闭合（' + shapeTxt + '）→ 生成真实三维柜体（' + names.slice(0, 6).join('、') + ' …）OK')

  assert(errors.length === 0, '页面出现错误：' + errors.slice(0, 3).join(' || '))
  log('ALL PASSED')
} catch (e) {
  console.error('[r6] FAILED:', e?.message ?? e)
  if (errors.length) console.error('[r6] page errors:', errors.slice(0, 5))
  process.exitCode = 1
} finally {
  await browser.close()
}
