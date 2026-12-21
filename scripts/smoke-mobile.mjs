import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[mobile]', ...a)
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })
const errors = []

const DEVICES = [
  { name: '手机 390×844', viewport: { width: 390, height: 844 }, mobile: true },
  { name: '平板 820×1180', viewport: { width: 820, height: 1180 }, mobile: true },
  { name: '电脑 1440×900', viewport: { width: 1440, height: 900 }, mobile: false },
]

function checkNoOverflow(label, info) {
  if (info.sw > info.cw + 1) throw new Error(`${label} 出现横向溢出：${info.sw} > ${info.cw}`)
}

try {
  for (const dev of DEVICES) {
    const page = await browser.newPage({ viewport: dev.viewport, deviceScaleFactor: 1, hasTouch: dev.mobile, isMobile: dev.mobile })
    page.on('pageerror', (e) => errors.push(`${dev.name}: ${e}`))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${dev.name}: ${m.text()}`) })
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    await page.waitForSelector('.catalog-card')

    const home = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, cards: document.querySelectorAll('.catalog-card').length }))
    checkNoOverflow(`${dev.name} 首页`, home)
    if (home.cards !== 22) throw new Error(`${dev.name} 首页柜体入口数量异常：${home.cards}`)

    await page.locator('.catalog-card').filter({ hasText: '金属支架衣柜' }).first().click()
    await page.waitForSelector('.viewport canvas')
    await page.waitForTimeout(900)
    const editor = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
    checkNoOverflow(`${dev.name} 编辑器`, editor)

    const bright = await page.evaluate(() => {
      const c = document.querySelector('canvas')
      const gl = c.getContext('webgl2') || c.getContext('webgl')
      const w = Math.min(300, c.width), h = Math.min(300, c.height)
      const arr = new Uint8Array(w * h * 4)
      gl.readPixels(Math.floor(c.width / 2 - w / 2), Math.floor(c.height / 2 - h / 2), w, h, gl.RGBA, gl.UNSIGNED_BYTE, arr)
      let n = 0
      for (let i = 0; i < arr.length; i += 4) if (arr[i] > 110 && arr[i + 1] > 110 && arr[i + 2] > 110) n++
      return n
    })
    if (bright < 80) throw new Error(`${dev.name} 3D 未渲染出实体（${bright} 像素）`)

    // 窄屏的抽屉式面板
    if (dev.mobile) {
      const btns = page.locator('.mobile-panel-btns button')
      if (await btns.count() !== 2) throw new Error(`${dev.name} 缺少面板切换按钮`)
      await btns.nth(0).click()
      await page.waitForTimeout(280)
      const lib = await page.locator('.library').boundingBox()
      if (!lib || lib.x < -2) throw new Error(`${dev.name} 组件库抽屉未打开`)
      await btns.nth(1).click()
      await page.waitForTimeout(280)
      const prop = await page.locator('.properties').boundingBox()
      if (!prop || prop.x + prop.width > dev.viewport.width + 2) throw new Error(`${dev.name} 属性抽屉位置异常`)
      if (await page.locator('.editor-body.show-properties').count() === 0) throw new Error(`${dev.name} 属性抽屉未打开`)
      await page.locator('.mobile-scrim').click({ position: { x: 20, y: 200 } })
      await page.waitForTimeout(280)
      if (await page.locator('.editor-body.show-properties, .editor-body.show-library').count() !== 0) throw new Error(`${dev.name} 点击遮罩后抽屉未关闭`)
      log(`${dev.name} 抽屉面板开合与遮罩关闭正常`)
    }

    await page.getByRole('button', { name: '结构图' }).click()
    await page.waitForTimeout(300)
    const shapes = await page.locator('#view2d-svg rect').count()
    if (shapes < 10) throw new Error(`${dev.name} 2D 结构图图元异常：${shapes}`)
    log(`${dev.name} 首页/3D/2D 均正常，无横向溢出，3D 高亮像素 ${bright}，2D 图元 ${shapes}`)
    await page.close()
  }
  if (errors.length) throw new Error(`控制台错误：${errors.join(' | ')}`)
  log('ALL PASSED')
} finally {
  await browser.close()
}
