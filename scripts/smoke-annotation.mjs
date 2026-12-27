import { chromium } from 'playwright-core'
import fs from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[note]', ...a)
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const assert = (cond, msg) => { if (!cond) throw new Error(msg) }

async function canvasHash(page) {
  return page.evaluate(() => {
    const c = document.querySelector('canvas')
    const url = c.toDataURL('image/png')
    let h = 0
    for (let i = 0; i < url.length; i += 5) h = (h * 31 + url.charCodeAt(i)) | 0
    return { h, len: url.length }
  })
}

async function clickDownload(page, cardText) {
  const card = page.locator('.export-card').filter({ hasText: cardText }).first()
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 25000 }),
    card.click(),
  ])
  const path = await download.path()
  const content = path && /\.(csv|json)$/.test(download.suggestedFilename()) ? fs.readFileSync(path, 'utf8') : ''
  return { name: download.suggestedFilename(), size: path ? fs.statSync(path).size : 0, content }
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.catalog-card')
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(900)

  const init = await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    return { annotations: c.annotations, panels: c.panels.length }
  })
  assert(Array.isArray(init.annotations) && init.annotations.length === 0, '新柜体应带有空的 annotations 数组')
  log('新柜体 annotations 初始为空')

  // 等待 3D 画面稳定
  let stable = await canvasHash(page)
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(220)
    const next = await canvasHash(page)
    if (next.h === stable.h) break
    stable = next
  }

  // === 1. 选中板件 → 「为此板件添加文字说明」→ 输入文字 ===
  const panelId = await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    const panel = c.panels.find((p) => p.kind === 'leftSide') ?? c.panels[0]
    s.selectCabinet(c.id)
    s.selectPart({ kind: 'panel', id: panel.id })
    return panel.id
  })
  await page.waitForTimeout(250)
  const panelSection = page.locator('.prop-section').filter({ hasText: '选中板件' })
  assert(await panelSection.count() > 0, '未显示选中板件属性区')
  await panelSection.getByRole('button', { name: /为此板件添加文字说明/ }).click()
  await page.waitForTimeout(300)

  const afterAttach = await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    return { sel: s.selection, anns: c.annotations, focused: document.activeElement?.className ?? '' }
  })
  assert(afterAttach.sel?.kind === 'annotation', '添加后应选中新文字说明')
  assert(afterAttach.anns.length === 1, `应有 1 条说明，实际 ${afterAttach.anns.length}`)
  assert(afterAttach.anns[0].target?.kind === 'panel' && afterAttach.anns[0].target?.id === panelId, '说明未关联到选中的板件')
  assert(afterAttach.focused.includes('annotation-input'), '新增说明后文本框未自动聚焦')
  log('板件关联说明已创建并自动聚焦文本框')

  const textarea = page.locator('.annotation-input')
  await textarea.fill('长衣区 · 挂大衣，高度 1400mm')
  await page.waitForTimeout(350)
  const storedText = await page.evaluate(() => window.__store.getState().project.cabinets[0].annotations[0].text)
  assert(storedText === '长衣区 · 挂大衣，高度 1400mm', `说明文字未写入：${storedText}`)
  const uiText = await page.locator('.annotation-item').first().innerText()
  assert(uiText.includes('长衣区') && uiText.includes('板件 ·'), `说明列表未显示内容与关联：${uiText}`)

  // 3D 画面应出现标注（像素级变化）
  await page.waitForTimeout(300)
  const withLabel = await canvasHash(page)
  assert(withLabel.h !== stable.h || withLabel.len !== stable.len, '添加文字说明后 3D 画面没有变化（精灵未渲染）')
  log('3D 画面出现文字标注，canvas 指纹', stable.h, '→', withLabel.h)

  // === 2. 组件库「标注」标签页：模板添加独立说明 ===
  await page.locator('.library-tabs button').filter({ hasText: '标注' }).click()
  await page.waitForTimeout(200)
  const templateText = '叠放区 · 毛衣、T 恤'
  await page.locator('.lib-item').filter({ hasText: templateText }).first().click()
  await page.waitForTimeout(300)
  const afterTemplate = await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    const a = c.annotations[c.annotations.length - 1]
    return { count: c.annotations.length, text: a.text, hasTarget: !!a.target, sel: s.selection, input: document.querySelector('.annotation-input')?.value }
  })
  assert(afterTemplate.count === 2, `模板添加后应有 2 条说明，实际 ${afterTemplate.count}`)
  assert(afterTemplate.text === templateText && !afterTemplate.hasTarget, '模板说明文字或独立属性不正确')
  assert(afterTemplate.input === templateText, '属性面板未同步模板文字')
  assert(await page.locator('.lib-item').filter({ hasText: '当前柜体的文字说明' }).count() + await page.locator('.lib-group-title').filter({ hasText: '当前柜体的文字说明' }).count() > 0, '组件库未列出当前柜体说明')
  log('组件库模板添加独立说明成功：', templateText)

  // === 3. 属性面板「关联整个柜体」===
  await page.locator('.prop-section').filter({ hasText: '文字说明（' }).getByRole('button', { name: '关联整个柜体' }).click()
  await page.waitForTimeout(300)
  await page.locator('.annotation-input').fill('衣柜整体 · 宽 1800 高 2400')
  await page.waitForTimeout(250)
  const afterCab = await page.evaluate(() => {
    const c = window.__store.getState().project.cabinets[0]
    return c.annotations.map((a) => ({ text: a.text, kind: a.target?.kind ?? null }))
  })
  assert(afterCab.length === 3 && afterCab[2].kind === 'cabinet' && afterCab[2].text.startsWith('衣柜整体'), `柜体说明异常：${JSON.stringify(afterCab)}`)
  log('柜体整体说明创建成功')

  // === 4. 工具栏「标注」新增 → Delete 键删除 ===
  await page.locator('.toolbar-center .tool-btn').filter({ hasText: '标注' }).click()
  await page.waitForTimeout(300)
  assert(await page.evaluate(() => window.__store.getState().project.cabinets[0].annotations.length) === 4, '工具栏标注按钮未新增说明')
  await page.evaluate(() => { const el = document.activeElement; if (el && el.blur) el.blur() })
  await page.keyboard.press('Delete')
  await page.waitForTimeout(300)
  const afterDel = await page.evaluate(() => {
    const s = window.__store.getState()
    return { count: s.project.cabinets[0].annotations.length, sel: s.selection }
  })
  assert(afterDel.count === 3, `Delete 键未删除选中的说明：${afterDel.count}`)
  log('工具栏新增说明 + Delete 键删除正常')

  // === 5. 2D 各视图显示标注，可点击选中 ===
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(400)
  const frontCount = await page.locator('#view2d-svg .annotation').count()
  assert(frontCount === 3, `正视图应显示 3 个标注，实际 ${frontCount}`)
  const svgText = await page.locator('#view2d-svg').textContent()
  for (const kw of ['长衣区', '叠放区', '衣柜整体']) assert(svgText.includes(kw), `正视图缺少标注文字：${kw}`)
  await page.locator('#view2d-svg .annotation').filter({ hasText: '叠放区' }).click()
  await page.waitForTimeout(250)
  const sel2d = await page.evaluate(() => {
    const s = window.__store.getState()
    return s.project.cabinets[0].annotations.find((a) => a.id === s.selection?.id)?.text ?? ''
  })
  assert(sel2d.includes('叠放区'), `点击 2D 标注未选中：${sel2d}`)
  for (const viewName of ['左侧视图', '右侧视图', '俯视图', '结构图', '轮廓图']) {
    await page.getByRole('button', { name: viewName }).click()
    await page.waitForTimeout(300)
    const n = await page.locator('#view2d-svg .annotation').count()
    assert(n === 3, `${viewName} 应显示 3 个标注，实际 ${n}`)
  }
  log('2D 五种视图均显示标注，点击可选中')

  // === 6. 3D 拖动数据链路：beginDrag → liveUpdateAnnotation → commitDrag，可撤销 ===
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForTimeout(500)
  const moveInfo = await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    const free = c.annotations.find((a) => !a.target)
    const attached = c.annotations.find((a) => a.target?.kind === 'panel')
    const panel = c.panels.find((p) => p.id === attached.target.id)
    const before = { free: [...free.position], attached: [...attached.position], history: s.history.length }
    s.beginDrag()
    s.liveUpdateAnnotation(c.id, free.id, [free.position[0] + 150, free.position[1] + 80, free.position[2]])
    s.commitDrag()
    const c2 = window.__store.getState().project.cabinets[0]
    const freeAfter = c2.annotations.find((a) => a.id === free.id).position
    const historyAfter = window.__store.getState().history.length
    // 关联板件的说明：传入局部绝对坐标，应换算为相对板件中心的偏移
    s.liveUpdateAnnotation(c.id, attached.id, [panel.position[0] + 300, panel.position[1] + 400, panel.position[2] + 50])
    const c3 = window.__store.getState().project.cabinets[0]
    const attachedAfter = c3.annotations.find((a) => a.id === attached.id).position
    return { freeId: free.id, attachedId: attached.id, before, freeAfter, attachedAfter, historyAfter }
  })
  assert(Math.abs(moveInfo.freeAfter[0] - moveInfo.before.free[0] - 150) < 0.01, `自由标注拖动 X 未变化：${JSON.stringify(moveInfo.freeAfter)}`)
  assert(moveInfo.historyAfter === moveInfo.before.history + 1, `拖动应只新增 1 条历史：${moveInfo.before.history} → ${moveInfo.historyAfter}`)
  assert(moveInfo.attachedAfter.join(',') === '300,400,50', `关联标注未换算为相对偏移：${JSON.stringify(moveInfo.attachedAfter)}`)
  await page.evaluate(() => { const el = document.activeElement; if (el && el.blur) el.blur() })
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  const restored = await page.evaluate((ids) => {
    const c = window.__store.getState().project.cabinets[0]
    return {
      free: c.annotations.find((a) => a.id === ids.freeId).position,
      attached: c.annotations.find((a) => a.id === ids.attachedId).position,
    }
  }, { freeId: moveInfo.freeId, attachedId: moveInfo.attachedId })
  assert(restored.free.join(',') === moveInfo.before.free.join(','), `撤销后自由标注未恢复：${JSON.stringify(restored.free)}`)
  assert(restored.attached.join(',') === moveInfo.before.attached.join(','), `撤销后关联标注未恢复：${JSON.stringify(restored.attached)}`)
  log('标注拖动更新、单条历史与撤销恢复正常')

  // === 7. 复制柜体：说明与新部件 id 正确重映射 ===
  await page.locator('.toolbar-center .tool-btn').filter({ hasText: '复制' }).click()
  await page.waitForTimeout(400)
  const dup = await page.evaluate(() => {
    const cabs = window.__store.getState().project.cabinets
    const src = cabs[0], copy = cabs[1]
    return {
      count: cabs.length,
      copyAnns: copy.annotations.length,
      idsDiffer: copy.annotations.every((a) => !src.annotations.some((s) => s.id === a.id)),
      panelTargetOk: copy.annotations.filter((a) => a.target?.kind === 'panel').every((a) => a.target.id.startsWith(copy.id) && copy.panels.some((p) => p.id === a.target.id)),
      texts: copy.annotations.map((a) => a.text),
    }
  })
  assert(dup.count === 2 && dup.copyAnns === 3 && dup.idsDiffer && dup.panelTargetOk, `复制柜体后说明未正确重映射：${JSON.stringify(dup)}`)
  await page.evaluate(() => { const el = document.activeElement; if (el && el.blur) el.blur() })
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert(await page.evaluate(() => window.__store.getState().project.cabinets.length) === 1, '撤销复制失败')
  log('复制柜体时说明 id 与关联部件正确重映射')

  // === 8. 导出：文字说明 CSV / JSON / PDF / 正视图 PNG ===
  await page.locator('.toolbar-right .btn.primary').click()
  await page.waitForSelector('.modal')
  const csv = await clickDownload(page, '文字说明清单')
  assert(csv.name.endsWith('文字说明.csv'), `说明清单文件名异常：${csv.name}`)
  const csvText = csv.content.replace(/^\ufeff/, '')
  for (const kw of ['柜体,文字说明,关联对象', '长衣区', '叠放区 · 毛衣、T 恤', '衣柜整体', '板件 ·', '整个柜体']) {
    assert(csvText.includes(kw), `文字说明 CSV 缺少内容：${kw}\n${csvText}`)
  }
  assert(csvText.trim().split(/\r?\n/).length === 4, `文字说明 CSV 行数应为 4，实际：${csvText}`)
  log('文字说明 CSV 导出正确：', csv.name, csv.size, 'bytes')

  const json = await clickDownload(page, '工程 JSON')
  const parsed = JSON.parse(json.content)
  assert(parsed.cabinets[0].annotations?.length === 3, '导出 JSON 缺少标注')
  assert(parsed.cabinets[0].annotations.some((a) => a.target?.kind === 'panel'), '导出 JSON 丢失标注关联')
  log('工程 JSON 包含标注及其关联关系')

  const png = await clickDownload(page, '正视图 PNG')
  assert(png.name.endsWith('正视图.png') && png.size > 10000, `正视图 PNG 导出异常：${png.name} ${png.size}`)
  const pdf = await clickDownload(page, '工程 PDF')
  assert(pdf.name.endsWith('.pdf') && pdf.size > 5000, `PDF 导出异常：${pdf.name} ${pdf.size}`)
  log('含标注的正视图 PNG / 工程 PDF 导出正常：', png.size, pdf.size, 'bytes')
  await page.locator('.modal-head button').click()

  // === 9. 保存并刷新后恢复 ===
  await page.keyboard.press('Control+S')
  await page.waitForFunction(() => (window.__store.getState().toast ?? '').includes('已保存'), null, { timeout: 3000 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.viewport canvas', { timeout: 10000 })
  await page.waitForTimeout(600)
  const reloaded = await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project?.cabinets[0]
    if (!c) return null
    return {
      anns: c.annotations.map((a) => ({ text: a.text, kind: a.target?.kind ?? null, ok: !a.target || a.target.kind === 'cabinet' || c.panels.some((p) => p.id === a.target.id) || c.doors.some((p) => p.id === a.target.id) || c.drawers.some((p) => p.id === a.target.id) || c.hardware.some((p) => p.id === a.target.id) })),
      status: document.querySelector('.status-bar')?.textContent ?? '',
    }
  })
  assert(reloaded && reloaded.anns.length === 3, `刷新后标注丢失：${JSON.stringify(reloaded)}`)
  assert(reloaded.anns.every((a) => a.ok), '刷新后标注关联部件失效')
  assert(reloaded.anns[0].text.includes('长衣区') && reloaded.anns[1].text.includes('叠放区'), '刷新后标注文字不一致')
  assert(/说明\s*3/.test(reloaded.status), `状态栏说明数量异常：${reloaded.status}`)
  log('刷新页面后 3 条文字说明及关联完整恢复，状态栏显示说明 3')
  await page.close()

  // === 10. 手机视口 390×844：组件库「标注」抽屉可用、无横向溢出 ===
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true })
  m.on('pageerror', (e) => errors.push('mobile: ' + String(e)))
  m.on('console', (msg) => { if (msg.type() === 'error') errors.push('mobile: ' + msg.text()) })
  await m.goto(BASE, { waitUntil: 'networkidle' })
  await m.waitForSelector('.catalog-card')
  await m.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await m.waitForSelector('.viewport canvas')
  await m.waitForTimeout(600)
  await m.locator('.mobile-panel-btns button').nth(0).click()
  await m.waitForTimeout(300)
  await m.locator('.library-tabs button').filter({ hasText: '标注' }).click()
  await m.waitForTimeout(200)
  await m.locator('.lib-item').filter({ hasText: '被褥区 · 换季被褥' }).first().click()
  await m.waitForTimeout(300)
  // 组件库抽屉在左侧，点击右侧露出的遮罩关闭
  await m.locator('.mobile-scrim').click({ position: { x: 340, y: 300 } })
  await m.waitForTimeout(300)
  await m.locator('.mobile-panel-btns button').nth(1).click()
  await m.waitForTimeout(350)
  const mState = await m.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    const ta = document.querySelector('.annotation-input')
    const rect = ta?.getBoundingClientRect()
    return {
      count: c.annotations.length,
      text: c.annotations[0]?.text,
      input: ta?.value,
      inputVisible: !!rect && rect.width > 50 && rect.right <= window.innerWidth + 1,
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }
  })
  assert(mState.count === 1 && mState.text.includes('被褥区'), `手机端添加说明失败：${JSON.stringify(mState)}`)
  assert(mState.inputVisible, '手机端属性面板未显示说明文本框')
  assert(mState.sw <= mState.cw + 1, `手机端出现横向溢出：${mState.sw} > ${mState.cw}`)
  log('手机 390×844「标注」模板添加与属性编辑正常、无横向溢出')
  await m.close()

  if (errors.length) throw new Error(`控制台错误：${errors.slice(0, 5).join(' | ')}`)
  log('ALL PASSED')
} finally {
  await browser.close()
}
