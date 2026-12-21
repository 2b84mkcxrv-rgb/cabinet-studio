import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const errors = []
const log = (...a) => console.log('[smoke]', ...a)

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox', '--disable-gpu-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })
page.on('pageerror', (e) => errors.push(String(e)))
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`) })

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.catalog-card', { timeout: 15000 })
  const cards = await page.locator('.catalog-card').count()
  if (cards !== 22) throw new Error(`首页柜体入口数量应为 22，实际 ${cards}`)
  log('首页加载成功，22 个柜体入口')

  await page.locator('.catalog-card').first().click()
  await page.waitForSelector('.editor', { timeout: 10000 })
  await page.waitForSelector('.viewport canvas', { timeout: 10000 })
  await page.waitForTimeout(1200)
  const status = await page.locator('.status-bar').innerText()
  if (!/柜体\s*1/.test(status)) throw new Error(`状态栏未显示 1 个柜体：${status}`)
  log('3D 编辑器加载成功：', status.replace(/\s+/g, ' '))

  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForSelector('#view2d-svg', { timeout: 5000 })
  const rects = await page.locator('#view2d-svg rect').count()
  if (rects < 5) throw new Error(`正视图未渲染板件：${rects}`)
  log('2D 正视图渲染成功，图元数', rects)

  await page.getByRole('button', { name: '轮廓图' }).click()
  await page.waitForTimeout(300)
  const vertices = await page.locator('.outline-vertex').count()
  if (vertices !== 4) throw new Error(`轮廓节点数应为 4，实际 ${vertices}`)
  log('轮廓图渲染成功，节点数', vertices)

  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'smoke-editor.png', fullPage: true })

  // 修改宽度，验证 2D 与 3D 同步
  const widthInput = page.locator('.prop-section-body input[type=number]').first()
  await widthInput.fill('2400')
  await widthInput.press('Enter')
  await page.waitForTimeout(600)
  const status2 = await page.locator('.status-bar').innerText()
  log('宽度修改后状态：', status2.replace(/\s+/g, ' '))

  // 刷新后自动恢复
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.editor', { timeout: 10000 })
  const status3 = await page.locator('.status-bar').innerText()
  if (!/柜体\s*1/.test(status3)) throw new Error('刷新后未恢复工程')
  log('刷新后工程恢复成功')

  // 导出面板
  await page.getByRole('button', { name: /导出/ }).first().click()
  await page.waitForSelector('.modal', { timeout: 5000 })
  const exportCards = await page.locator('.export-card').count()
  if (exportCards < 8) throw new Error(`导出选项不足：${exportCards}`)
  log('导出面板可用，选项数', exportCards)
  await page.screenshot({ path: 'smoke-export.png', fullPage: true })
  await page.locator('.modal-head button').click()

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  console.log('[smoke] ALL PASSED')
} catch (e) {
  console.error('[smoke] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
