import fs from 'node:fs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[phase4]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

async function grabDownload(page, clicker, timeout = 15000) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout }), clicker()])
  const p = await download.path()
  return { name: download.suggestedFilename(), content: p ? fs.readFileSync(p, 'utf8') : '' }
}

const readCab = (page) => page.evaluate(() => {
  const s = window.__store.getState()
  const cab = (s.project?.cabinets ?? []).find((c) => !c.freeform)
  return {
    selection: s.selection, view: s.view,
    cabinet: cab ? {
      id: cab.id, name: cab.name, shape: cab.shape, width: cab.width, height: cab.height,
      manualNotes: cab.manualNotes ?? [],
      panels: cab.panels.map((p) => ({ id: p.id, kind: p.kind, arcInfo: p.arcInfo ?? null, hasShapePoints: !!p.shapePoints?.length })),
      doors: cab.doors.map((d) => ({
        id: d.id, name: d.name, size: d.size, shapePoints: d.shapePoints ?? null, extrudeAxis: d.extrudeAxis ?? null,
        curved: !!d.curved, openings: d.openings ?? [], hingeCount: d.hingeCount ?? null,
      })),
    } : null,
  }
})

const pickPart = (page, kw) => page.evaluate((k) => {
  const sel = document.querySelector('select[aria-label="图纸板件"]')
  if (!sel) return null
  const o = Array.from(sel.options).find((x) => x.textContent.includes(k))
  return o ? o.value : null
}, kw)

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
  await page.waitForTimeout(400)
  await page.locator('.library-tabs button[title="柜体"]').click()
  await page.waitForTimeout(150)
  await page.locator('.lib-item').filter({ hasText: '衣柜' }).first().click()
  await page.waitForTimeout(700)
  await page.locator('.view-tabs button').filter({ hasText: '正视图' }).click()
  await page.waitForTimeout(400)
  let st = await readCab(page)
  assert(st.cabinet && st.cabinet.doors.length > 0, '未创建带门板的柜体')
  const doorId = st.cabinet.doors[0].id
  await page.locator(`[data-door-id="${doorId}"]`).click()
  await page.waitForTimeout(300)
  st = await readCab(page)
  assert(st.selection?.kind === 'door' && st.selection.id === doorId, '点击门板未选中门板')
  assert(await page.locator('[data-add-opening="circle"]').count() === 1, '门板属性缺少开口添加入口')
  log('门板选中，开口面板就绪：', st.cabinet.doors[0].name, '尺寸', st.cabinet.doors[0].size.map((v) => Math.round(v)).join('×'))

  // === 1. 添加圆形开孔并编辑参数 ===
  await page.locator('[data-add-opening="circle"]').click()
  await page.waitForTimeout(150)
  assert(await page.locator('[data-opening-editor]').count() === 1, '添加圆形开孔后未打开参数编辑器')
  await page.locator('[data-opening-r]').fill('90')
  await page.locator('[data-opening-cx]').fill('20')
  await page.locator('[data-opening-cy]').fill('30')
  await page.waitForTimeout(150)
  st = await readCab(page)
  let ops = st.cabinet.doors[0].openings
  assert(ops.length === 1 && ops[0].kind === 'circle' && Math.abs(ops[0].r - 90) < 0.5, `圆形开孔参数未写入：${JSON.stringify(ops)}`)
  assert(Math.abs(ops[0].cx - 20) < 0.5 && Math.abs(ops[0].cy - 30) < 0.5, '圆形开孔中心坐标未生效')
  const metric1 = await page.locator('[data-opening-metrics]').innerText()
  assert(/开口面积\s*\d+\s*cm²/.test(metric1) && /周长\s*\d+\s*mm/.test(metric1), `开口指标异常：${metric1}`)
  log('圆形开孔：', metric1.replace(/\s+/g, ' '))

  // === 2. 添加矩形开孔（圆角） ===
  await page.locator('[data-add-opening="rect"]').click()
  await page.waitForTimeout(150)
  await page.locator('[data-opening-w]').fill('200')
  await page.locator('[data-opening-h]').fill('260')
  await page.locator('[data-opening-corner]').fill('24')
  await page.locator('[data-opening-cx]').fill('-120')
  await page.locator('[data-opening-cy]').fill('-200')
  await page.locator('[data-opening-fill]').selectOption('hole')
  await page.waitForTimeout(150)
  st = await readCab(page)
  ops = st.cabinet.doors[0].openings
  assert(ops.length === 2 && ops[1].kind === 'rect' && Math.abs(ops[1].w - 200) < 0.5 && Math.abs(ops[1].corner - 24) < 0.5, '矩形开孔参数未写入')
  assert(await page.locator('.opening-row').count() === 2, '开口列表数量异常')
  assert(await page.locator('[data-opening-issues]').count() === 0, '合法开口不应出现校验问题')
  log('矩形圆角开孔：列表 2 项，校验通过')

  // === 3. 2D 正视图孔洞与 3D 挖孔渲染 ===
  assert(await page.locator(`[data-door-id="${doorId}"] [data-door-opening]`).count() === 2, '正视图未绘制 2 个门板开口孔洞')
  assert(await page.locator(`[data-door-id="${doorId}"]`).getAttribute('data-door-openings') === '2', '正视图未标记门板开口数量')
  await page.locator('.view-tabs button').filter({ hasText: '3D 视图' }).click()
  await page.waitForTimeout(900)
  assert(await page.locator('.viewport canvas').count() === 1, '3D 视图未渲染')
  assert(errors.length === 0, `3D 挖孔渲染出现脚本错误：${errors.join(' | ')}`)
  await page.locator('.view-tabs button').filter({ hasText: '正视图' }).click()
  await page.waitForTimeout(400)
  log('2D 正视图 2 个孔洞 + 3D 真实挖孔渲染正常')

  // === 4. 开口校验：过小 / 超出范围 / 相互重叠 ===
  const circleId = ops[0].id
  const rectId = ops[1].id
  await page.locator(`[data-opening-select="${circleId}"]`).click()
  await page.waitForTimeout(120)
  await page.locator('[data-opening-r]').fill('8')
  await page.waitForTimeout(200)
  assert(await page.locator('[data-opening-issue="tooSmall"]').count() >= 1, '开口尺寸过小未实时校验')
  const tooSmallTxt = await page.locator('.opening-issue').first().innerText()
  assert(tooSmallTxt.includes('过小'), `过小校验文案异常：${tooSmallTxt}`)

  await page.locator('[data-opening-r]').fill('5000')
  await page.waitForTimeout(200)
  assert(await page.locator('[data-opening-issue="outside"]').count() >= 1, '开口超出范围未实时校验')
  const outsideTxt = await page.locator('[data-opening-issue="outside"]').first().innerText()

  await page.locator('[data-opening-r]').fill('90')
  await page.locator('[data-opening-cx]').fill('-120')
  await page.locator('[data-opening-cy]').fill('-200')
  await page.waitForTimeout(200)
  assert(await page.locator('[data-opening-issue="overlap"]').count() >= 1, '开口相互重叠未实时校验')
  const overlapTxt = await page.locator('[data-opening-issue="overlap"]').first().innerText()

  await page.locator('[data-opening-cx]').fill('20')
  await page.locator('[data-opening-cy]').fill('30')
  await page.waitForTimeout(250)
  assert(await page.locator('[data-opening-issues]').count() === 0, '恢复合法参数后校验问题未清除')
  log('开口校验生效：', tooSmallTxt.replace(/\s+/g, ' '), '｜', outsideTxt.replace(/\s+/g, ' '), '｜', overlapTxt.replace(/\s+/g, ' '))

  // === 5. 生产中心：门板开口清单、图纸孔洞、CSV 新列 ===
  await page.locator('[data-open-production]').click()
  await page.waitForSelector('.prod-modal')
  await page.waitForTimeout(250)
  await page.locator('.pf-mode [data-mode="advanced"]').click()
  await page.waitForTimeout(250)
  const dl = await grabDownload(page, () => page.locator('.prod-pane[data-pane="overview"] button', { hasText: '开料清单 CSV' }).click())
  assert(dl.name.endsWith('.csv') && dl.content.includes('开口数量') && dl.content.includes('开口总面积(mm²)') && dl.content.includes('开口参数') && dl.content.includes('弯曲展开参数'), '开料清单 CSV 缺少开口/弯曲展开列')
  assert(dl.content.includes('圆形玻璃窗') && dl.content.includes('矩形开口') && dl.content.includes('通透镂空'), '开料清单 CSV 未导出开口明细')
  await page.locator('[data-prod-tab="drawing"]').click()
  await page.waitForTimeout(250)
  const doorOpt = await pickPart(page, '门板')
  assert(doorOpt, '图纸板件列表缺少门板')
  await page.locator('select[aria-label="图纸板件"]').selectOption(doorOpt)
  await page.waitForTimeout(300)
  assert(await page.locator('[data-part-openings="2"]').count() === 1, '加工图纸未输出门板开口清单')
  const openTxt = await page.locator('[data-part-openings]').innerText()
  assert(openTxt.includes('圆形玻璃窗') && openTxt.includes('矩形开孔') && openTxt.includes('镶嵌玻璃') && openTxt.includes('通透镂空'), `开口信息不完整：${openTxt.slice(0, 160)}`)
  assert(/面积\s*\d/.test(openTxt) && /周长\s*\d/.test(openTxt) && /轮廓\s*\d+\s*节点/.test(openTxt), '开口信息缺少面积/周长/轮廓节点')
  assert(await page.locator('[data-part-opening]').count() === 2, '加工图纸开口条目数量异常')
  assert(await page.locator('[data-drawing-opening]').count() === 2, '加工图纸 SVG 未绘制 2 个开口孔洞')
  log('生产图纸：', openTxt.replace(/\s+/g, ' ').slice(0, 150))
  await page.locator('.prod-head-right .icon-btn[title="关闭"]').click()
  await page.waitForTimeout(200)

  // === 6. 弧形柜：弧形立板弯曲展开参数与展开图 ===
  const shapeSel = page.locator('select:has(option[value="arc"])').first()
  assert(await shapeSel.count() >= 1, '属性面板缺少柜体类型下拉框')
  await shapeSel.selectOption('arc')
  await page.waitForTimeout(900)
  st = await readCab(page)
  assert(st.cabinet.shape === 'arc', `切换弧形柜失败：${st.cabinet.shape}`)
  assert(st.cabinet.panels.some((p) => p.kind === 'arcPanel' && p.arcInfo), '弧形柜未生成带弧参数的弧形立板')
  await page.locator('[data-open-production]').click()
  await page.waitForSelector('.prod-modal')
  await page.waitForTimeout(300)
  await page.locator('[data-prod-tab="drawing"]').click()
  await page.waitForTimeout(300)
  const arcOpt = await pickPart(page, '弧形立板')
  assert(arcOpt, '图纸板件列表缺少弧形立板')
  await page.locator('select[aria-label="图纸板件"]').selectOption(arcOpt)
  await page.waitForTimeout(300)
  assert(await page.locator('[data-part-bend]').count() === 1, '弧形立板加工图纸未输出弯曲展开参数')
  const bendTxt = await page.locator('[data-part-bend]').innerText()
  assert(/展开尺寸/.test(bendTxt) && /分 6 段弯曲/.test(bendTxt) && /每段弧长/.test(bendTxt) && /每段折弯角/.test(bendTxt) && /半径/.test(bendTxt), `弯曲展开参数不完整：${bendTxt.slice(0, 180)}`)
  assert(await page.locator('[data-bend-diagram="6"]').count() === 1, '弧形板弯曲展开图（6 段）未绘制')
  await page.locator('[data-prod-tab="overview"]').click()
  await page.waitForTimeout(250)
  const dl2 = await grabDownload(page, () => page.locator('.prod-pane[data-pane="overview"] button', { hasText: '开料清单 CSV' }).click())
  assert(dl2.content.includes('弯曲展开参数') && /分6段/.test(dl2.content), '开料清单 CSV 未导出弧形板弯曲展开参数')
  log('弧形板弯曲展开：', bendTxt.replace(/\s+/g, ' ').slice(0, 150))
  await page.locator('.prod-head-right .icon-btn[title="关闭"]').click()
  await page.waitForTimeout(200)

  // === 7. 斜顶柜：真实异形门板（顶部随屋顶轮廓） ===
  const slopeShapeSel = page.locator('select:has(option[value="slopedTop"])').first()
  await slopeShapeSel.selectOption('slopedTop')
  await page.waitForTimeout(800)
  if (await page.locator('[data-shape-param="slopeMode"]').count() === 0) {
    await page.locator('.prop-section-head').filter({ hasText: '异形参数' }).click()
    await page.waitForTimeout(250)
  }
  const slopeModeSel = page.locator('[data-shape-param="slopeMode"]')
  assert(await slopeModeSel.count() === 1, '斜顶柜缺少斜顶方向选择')
  await slopeModeSel.selectOption('multi')
  await page.waitForTimeout(500)
  await page.locator('[data-shape-param="roofProfile"]').fill('0:0.6, 0.35:0.1, 0.65:0.45, 1:0.7')
  await page.waitForTimeout(700)
  st = await readCab(page)
  assert(st.cabinet.shape === 'slopedTop', '切换斜顶柜失败')
  assert(st.cabinet.doors.length > 0, '斜顶柜未生成门板')
  assert(st.cabinet.doors.every((d) => d.shapePoints && d.shapePoints.length >= 4 && d.extrudeAxis === 'z'), '宽度方向/多段斜顶门板未生成真实异形轮廓')
  assert(st.cabinet.manualNotes.some((n) => n.name.includes('斜顶门板') && n.reason.includes('真实轮廓')), '斜顶异形门板缺少人工调整提示（真实轮廓）')
  assert(!st.cabinet.manualNotes.some((n) => n.reason.includes('按最低点矩形下料')), '斜顶门板不应再按最低点矩形下料')
  log('斜顶异形门板：', st.cabinet.doors.length, '扇，节点数', st.cabinet.doors.map((d) => d.shapePoints.length).join('/'), '')

  // 正视图：斜顶异形门板按真实多边形绘制；并在异形门板上添加「随轮廓镂空」玻璃窗
  await page.locator('.view-tabs button').filter({ hasText: '正视图' }).click()
  await page.waitForTimeout(450)
  assert(await page.locator('.viewport [data-door-shape="polygon"]').count() >= 1, '正视图未按真实多边形绘制斜顶异形门板')
  await page.locator('.viewport [data-door-id]').first().click()
  await page.waitForTimeout(300)
  await page.locator('[data-add-opening="contour"]').click()
  await page.waitForTimeout(350)
  st = await readCab(page)
  const selDoor = st.cabinet.doors.find((d) => d.id === st.selection?.id) ?? st.cabinet.doors[0]
  assert(selDoor.openings.length === 1 && selDoor.openings[0].kind === 'contour', `异形门板随轮廓镂空未写入：${JSON.stringify(selDoor.openings)}`)
  const contourMetric = await page.locator('[data-opening-metrics]').innerText()
  assert(/开口面积\s*\d+\s*cm²/.test(contourMetric) && /多边形\s*[4-9]\d*\s*节点/.test(contourMetric), `随轮廓镂空指标异常：${contourMetric}`)
  assert(await page.locator('[data-opening-issues]').count() === 0, '随轮廓镂空不应出现校验问题')
  assert(await page.locator(`[data-door-id="${selDoor.id}"] [data-door-opening]`).count() === 1, '正视图未绘制随轮廓镂空孔洞')
  log('异形门板随轮廓镂空：', contourMetric.replace(/\s+/g, ' '))

  // 生产中心：异形门板随轮廓镂空输出
  await page.locator('[data-open-production]').click()
  await page.waitForSelector('.prod-modal')
  await page.waitForTimeout(300)
  await page.locator('[data-prod-tab="drawing"]').click()
  await page.waitForTimeout(300)
  const slopeDoorOpt = await pickPart(page, '门板')
  assert(slopeDoorOpt, '图纸板件列表缺少斜顶门板')
  await page.locator('select[aria-label="图纸板件"]').selectOption(slopeDoorOpt)
  await page.waitForTimeout(300)
  assert(await page.locator('[data-part-openings="1"]').count() === 1, '斜顶门板图纸未输出随轮廓镂空')
  const slOpenTxt = await page.locator('[data-part-openings]').innerText()
  assert(slOpenTxt.includes('随轮廓镂空') && slOpenTxt.includes('镶嵌玻璃') && slOpenTxt.includes('开口坐标'), `随轮廓镂空输出不完整：${slOpenTxt.slice(0, 160)}`)
  assert(await page.locator('[data-drawing-opening]').count() === 1, '斜顶门板加工图未绘制随轮廓镂空孔洞')
  log('斜顶门板镂空图纸：', slOpenTxt.replace(/\s+/g, ' ').slice(0, 140))

  // === 8. 平板 820×1180：开口编辑区无横向溢出 ===
  await page.locator('.prod-head-right .icon-btn[title="关闭"]').click()
  await page.waitForTimeout(250)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.waitForTimeout(500)
  const mBtns = page.locator('.mobile-panel-btns button')
  await mBtns.nth(1).click()
  await page.waitForTimeout(400)
  const mProp = await page.locator('.properties').boundingBox()
  assert(mProp && mProp.x >= -2 && mProp.x + mProp.width <= 822, '平板属性抽屉超出屏幕')
  const mOver = await page.evaluate(() => {
    const ed = document.querySelector('.opening-editor')
    const r = ed ? ed.getBoundingClientRect() : null
    return {
      doc: document.documentElement.scrollWidth <= window.innerWidth + 2,
      edRight: r ? r.right <= window.innerWidth + 2 : true,
      edW: r ? r.width : 0,
    }
  })
  assert(mOver.doc, '平板 820×1180 页面出现横向溢出')
  assert(mOver.edRight, '平板 820×1180 开口编辑区超出屏幕')
  log('平板 820×1180：属性抽屉与开口编辑区', Math.round(mOver.edW), 'px，无横向溢出')

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[phase4] FAILED:', e.message)
  if (errors.length) console.error(errors.slice(0, 12).join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
