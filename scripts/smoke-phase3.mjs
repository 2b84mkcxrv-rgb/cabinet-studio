import { chromium } from 'playwright-core'
import fs from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const errors = []
const log = (...a) => console.log('[phase3]', ...a)
const downloads = []

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))
page.on('download', async (d) => {
  const path = await d.path()
  downloads.push({ name: d.suggestedFilename(), size: path ? fs.statSync(path).size : 0 })
})

async function clickExport(name) {
  const card = page.locator('.export-card').filter({ hasText: name }).first()
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    card.click(),
  ])
  const path = await download.path()
  const size = path ? fs.statSync(path).size : 0
  return { name: download.suggestedFilename(), size, path }
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }
  await page.locator('.catalog-card').first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(800)

  await page.locator('.toolbar-right .btn.primary').click()
  await page.waitForSelector('.modal')

  const expected = [
    ['3D 效果图', '.png', 10000],
    ['正视图 PNG', '.png', 10000],
    ['左侧视图 PNG', '.png', 10000],
    ['右侧视图 PNG', '.png', 10000],
    ['俯视图 PNG', '.png', 10000],
    ['结构图 PNG', '.png', 10000],
    ['轮廓图 PNG', '.png', 10000],
    ['板件尺寸清单', '.csv', 200],
    ['五金清单', '.csv', 100],
    ['工程 PDF', '.pdf', 5000],
    ['工程 JSON', '.json', 2000],
  ]
  for (const [label, ext, minSize] of expected) {
    // 每次导出后视图可能切换，重新打开弹窗
    if (await page.locator('.modal').count() === 0) {
      await page.locator('.toolbar-right .btn.primary').click()
      await page.waitForSelector('.modal')
    }
    const result = await clickExport(label)
    if (!result.name.endsWith(ext) || result.size < minSize) {
      throw new Error(`${label} 导出异常：${result.name} ${result.size} bytes`)
    }
    log(`${label} → ${result.name} (${result.size} bytes)`)
    if (ext === '.json') globalThis.__jsonPath = result.path
  }

  // 关闭弹窗，回首页导入 JSON 验证完整性
  await page.locator('.modal-head button').click()
  await page.locator('[title="返回首页"]').click()
  await page.waitForSelector('.catalog-card')
  const jsonPath = globalThis.__jsonPath
  const content = fs.readFileSync(jsonPath, 'utf8')
  const parsed = JSON.parse(content)
  if (!parsed.cabinets?.length || parsed.cabinets[0].panels.length < 5) throw new Error('导出 JSON 缺少柜体或板件数据')
  await page.locator('input[type=file]').setInputFiles({ name: 'project.json', mimeType: 'application/json', buffer: Buffer.from(content) })
  await page.waitForSelector('.editor', { timeout: 10000 })
  await page.waitForTimeout(500)
  const status = await page.locator('.status-bar').innerText()
  if (!/柜体\s*1/.test(status)) throw new Error(`JSON 导入后工程不完整：${status}`)
  log('JSON 重新导入恢复成功：', status.replace(/\s+/g, ' '))

  // 材料库与自定义纹理入口
  await page.locator('.library-tabs button').filter({ hasText: '材质' }).click()
  const materials = await page.locator('.lib-item').count()
  if (materials < 10) throw new Error(`材料库数量不足：${materials}`)
  log('材料库可用，材料数', materials)

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  console.log('[phase3] ALL PASSED')
} catch (e) {
  console.error('[phase3] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
