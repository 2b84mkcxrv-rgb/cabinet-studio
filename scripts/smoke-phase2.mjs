import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const errors = []
const log = (...a) => console.log('[phase2]', ...a)

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }
  await page.getByRole('button', { name: '新建工程' }).first().click()
  await page.waitForSelector('.library')
  await page.locator('.lib-item').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  log('新建衣柜成功')

  // 形状切换
  await page.locator('.library-tabs button').filter({ hasText: '形状' }).click()
  await page.locator('.lib-item').filter({ hasText: 'L 型柜体' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '轮廓图' }).click()
  await page.waitForTimeout(200)
  const vertices = await page.locator('.outline-vertex').count()
  if (vertices !== 6) throw new Error(`L 型轮廓节点应为 6，实际 ${vertices}`)
  log('L 型轮廓节点数', vertices)

  // 拖动节点
  const first = page.locator('.outline-vertex').first()
  const box = await first.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 15, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  if (await page.locator('.outline-vertex').count() !== 6) throw new Error('拖动节点后轮廓结构异常')
  log('轮廓节点拖动成功')

  // 门板开合
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(200)
  await page.locator('#view2d-svg text').filter({ hasText: /^门1$/ }).first().click()
  await page.waitForTimeout(200)
  const openBtn = page.getByRole('button', { name: /打开门板/ })
  if (await openBtn.count() === 0) throw new Error('未选中门板，属性面板缺少开门按钮')
  await openBtn.click()
  const closeBtn = page.getByRole('button', { name: /关闭门板/ })
  if (await closeBtn.count() === 0) throw new Error('门板状态未切换')
  log('门板开合切换成功')

  // 抽屉拉出（抽屉在矩形柜体规则下生成，先切回一字型）
  await page.locator('.library-tabs button').filter({ hasText: '形状' }).click()
  await page.locator('.lib-item').filter({ hasText: '一字型' }).click()
  await page.waitForTimeout(300)
  await page.locator('.library-tabs button').filter({ hasText: '抽屉' }).click()
  await page.locator('.lib-item').filter({ hasText: '抽屉 1' }).click()
  await page.waitForTimeout(200)
  const pullBtn = page.getByRole('button', { name: /拉出抽屉/ })
  if (await pullBtn.count() === 0) throw new Error('缺少拉出抽屉按钮')
  await pullBtn.click()
  if (await page.getByRole('button', { name: /收回抽屉/ }).count() === 0) throw new Error('抽屉状态未切换')
  log('抽屉拉出/收回切换成功')

  // 五金添加与旋转
  await page.locator('.library-tabs button').filter({ hasText: '五金' }).click()
  await page.locator('.lib-item').filter({ hasText: '旋转转盘' }).click()
  await page.waitForTimeout(200)
  const spinInputs = page.locator('.prop-section-body input[type=number]')
  if (await spinInputs.count() === 0) throw new Error('五金属性面板未显示')
  log('五金添加成功')

  // 3D 动画渲染
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForTimeout(900)
  await page.screenshot({ path: 'smoke-phase2.png', fullPage: true })
  log('3D 动画视图渲染成功')

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  console.log('[phase2] ALL PASSED')
} catch (e) {
  console.error('[phase2] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
