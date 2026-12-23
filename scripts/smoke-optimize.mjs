import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[opt]', ...a)
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

async function newPage() {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', (e) => errors.push(String(e)))
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  return p
}

const snapshotPositions = (page) => page.evaluate(() => {
  const c = window.__store.getState().project.cabinets[0]
  const sum = (arr) => arr.reduce((n, x) => n + x.position[0] + x.position[1] + x.position[2], 0)
  return {
    cab: c.position.join(','),
    parts: (sum(c.panels) + sum(c.hardware)).toFixed(3),
    history: window.__store.getState().history.length,
  }
})
const blur = (page) => page.evaluate(() => { const a = document.activeElement; if (a && a.blur) a.blur() })

try {
  const page = await newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.catalog-card')
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(600)

  // === 1. 板件类型中文化 ===
  await page.evaluate(() => {
    const s = window.__store.getState()
    const c = s.project.cabinets[0]
    const panel = c.panels.find((p) => p.kind === 'leftSide') ?? c.panels[0]
    s.selectCabinet(c.id)
    s.selectPart({ kind: 'panel', id: panel.id })
  })
  await page.waitForTimeout(250)
  const panelSection = page.locator('.prop-section').filter({ hasText: '选中板件' })
  const options = await panelSection.locator('select option').allTextContents()
  if (!options.some((t) => t.includes('左侧板') || t.includes('顶板') || t.includes('层板'))) {
    throw new Error(`板件类型未中文化，option：${options.join('|')}`)
  }
  log('板件类型已中文化，选项：', options.join(' / '))

  // === 2. 尺寸输入 min 边界 ===
  const widthMin = await page.locator('.properties .field-grid input[type=number]').first().getAttribute('min')
  if (widthMin !== '100') throw new Error(`柜体宽度输入 min 应为 100，实际 ${widthMin}`)
  const panelSizeMin = await panelSection.locator('.field-grid input[type=number]').first().getAttribute('min')
  if (panelSizeMin !== '1') throw new Error(`板件尺寸输入 min 应为 1，实际 ${panelSizeMin}`)
  log('尺寸输入 min 已设置：柜体宽度', widthMin, '，板件尺寸', panelSizeMin)

  // 负值输入被夹紧到下限
  const widthInput = page.locator('.properties .field-grid input[type=number]').first()
  await widthInput.fill('-50')
  await widthInput.blur()
  await page.waitForTimeout(200)
  const widthAfter = await page.evaluate(() => window.__store.getState().project.cabinets[0].width)
  if (widthAfter < 100) throw new Error(`负值宽度未被夹紧：${widthAfter}`)
  log('负值输入被夹紧，柜体宽度 =', widthAfter)

  // === 3. 删除弹窗：删除整个柜体需确认（取消不删，确认才删，且可撤销） ===
  const cabinetCount = () => page.evaluate(() => window.__store.getState().project?.cabinets.length ?? 0)
  await page.evaluate(() => window.__store.getState().selectPart(null))
  await page.waitForTimeout(150)
  let dialogs = 0
  const c0 = await cabinetCount()
  await page.locator('.toolbar [title="删除"]').click()
  await page.waitForSelector('.delete-modal')
  page.once('dialog', (d) => { dialogs++; d.dismiss() })
  await page.locator('.delete-modal').getByRole('button', { name: '删除整个柜体' }).click()
  await page.waitForTimeout(250)
  if (dialogs !== 1) throw new Error('删除整个柜体未弹出确认对话框')
  if (await cabinetCount() !== c0) throw new Error('取消确认后柜体仍被删除')
  page.once('dialog', (d) => { dialogs++; d.accept() })
  await page.locator('.delete-modal').getByRole('button', { name: '删除整个柜体' }).click()
  await page.waitForTimeout(300)
  if (await cabinetCount() !== c0 - 1) throw new Error('确认后柜体未删除')
  if (await page.locator('.delete-modal').count()) throw new Error('删除整个柜体后弹窗未关闭')
  log('删除弹窗：删除整个柜体取消保留、确认删除')

  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  if (await cabinetCount() !== c0) throw new Error('Ctrl+Z 未撤销删除')
  log('Ctrl+Z 撤销删除成功')

  // === 4. 返回首页会落盘当前工程；新建工程后测试快捷键 ===
  const leaveId = await page.evaluate(() => window.__store.getState().project.id)
  await page.locator('.toolbar [title="返回首页"]').click()
  await page.waitForSelector('.catalog-card')
  await page.waitForTimeout(400)
  const saved = await page.evaluate((id) => new Promise((resolve) => {
    const req = indexedDB.open('cabinet-studio-db')
    req.onsuccess = () => {
      const db = req.result
      const g = db.transaction('projects', 'readonly').objectStore('projects').get(id)
      g.onsuccess = () => {
        const r = g.result
        resolve(r ? { cabinets: r.cabinets.length, width: r.cabinets[0]?.width } : null)
        db.close()
      }
      g.onerror = () => resolve(null)
    }
    req.onerror = () => resolve(null)
  }), leaveId)
  if (!saved || saved.cabinets !== 1 || saved.width !== 100) {
    throw new Error(`返回首页时当前工程未落盘：${JSON.stringify(saved)}`)
  }
  log('返回首页时当前工程已落盘（含最新宽度 100）')
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(400)

  const beforeCopy = await cabinetCount()
  await blur(page)
  await page.keyboard.press('Control+D')
  await page.waitForTimeout(300)
  const afterCopy = await cabinetCount()
  if (afterCopy !== beforeCopy + 1) throw new Error(`Ctrl+D 复制失败：${beforeCopy} → ${afterCopy}`)
  log('Ctrl+D 复制成功：', beforeCopy, '→', afterCopy)

  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  const afterUndo = await cabinetCount()
  if (afterUndo !== beforeCopy) throw new Error(`Ctrl+Z 撤销失败：${afterCopy} → ${afterUndo}`)
  await page.keyboard.press('Control+Y')
  await page.waitForTimeout(300)
  const afterRedo = await cabinetCount()
  if (afterRedo !== afterCopy) throw new Error(`Ctrl+Y 重做失败：${afterUndo} → ${afterRedo}`)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  log('Ctrl+Z 撤销 / Ctrl+Y 重做正常')

  await page.keyboard.press('Control+S')
  await page.waitForFunction(() => (window.__store.getState().toast ?? '').includes('已保存'), null, { timeout: 3000 })
  log('Ctrl+S 保存成功并出现提示')

  // === 5. 拖动性能：move 工具拖动，不卡死、入历史、可撤销 ===
  if (await page.evaluate(() => window.__store.getState().showDoors)) {
    await page.evaluate(() => window.__store.getState().toggleDoors())
    await page.waitForTimeout(200)
  }
  await page.locator('.toolbar .tool-btn').filter({ hasText: '移动' }).click()
  await page.waitForTimeout(200)
  const before = await snapshotPositions(page)
  const box = await page.locator('.viewport canvas').boundingBox()
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2
  const t0 = Date.now()
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  for (let i = 1; i <= 16; i++) {
    await page.mouse.move(cx + i * 4, cy + i * 2, { steps: 1 })
  }
  await page.mouse.up()
  const elapsed = Date.now() - t0
  await page.waitForTimeout(250)
  const after = await snapshotPositions(page)
  if (after.cab === before.cab && after.parts === before.parts) {
    throw new Error(`拖动后位置未变化：${JSON.stringify(before)} → ${JSON.stringify(after)}`)
  }
  if (after.history !== before.history + 1) throw new Error(`一次拖动应只新增 1 条历史：${before.history} → ${after.history}`)
  if (elapsed > 4000) throw new Error(`拖动耗时过长：${elapsed}ms`)
  log('拖动正常且只入 1 条历史，耗时', `${elapsed}ms`, '，柜体', before.cab, '→', after.cab, '，部件位置和', before.parts, '→', after.parts)

  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  const undone = await snapshotPositions(page)
  if (undone.cab !== before.cab || undone.parts !== before.parts) {
    throw new Error(`撤销拖动未恢复位置：${JSON.stringify(before)} vs ${JSON.stringify(undone)}`)
  }
  log('撤销拖动恢复到拖动前位置')

  // === 6. 点击（未移动）不产生历史 ===
  const beforeClick = await snapshotPositions(page)
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(200)
  const afterClick = await snapshotPositions(page)
  if (afterClick.history !== beforeClick.history) throw new Error('未移动的点击不应写入历史')
  log('未移动的点击不写入历史')

  await page.close()
  if (errors.length) throw new Error(`控制台错误：${errors.slice(0, 5).join(' | ')}`)
  log('ALL PASSED')
} finally {
  await browser.close()
}
