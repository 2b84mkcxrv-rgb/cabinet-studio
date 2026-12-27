import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const errors = []
const log = (...a) => console.log('[addon]', ...a)

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))

async function home() {
  if (await page.locator('.editor').count()) await page.locator('[title="返回首页"]').click()
  await page.waitForSelector('.catalog-card')
}

async function assert3DVisible(label) {
  const bright = await page.evaluate(() => {
    const c = document.querySelector('canvas')
    const gl = c.getContext('webgl2') || c.getContext('webgl')
    const w = 300, h = 300
    const arr = new Uint8Array(w * h * 4)
    gl.readPixels(Math.floor(c.width / 2 - w / 2), Math.floor(c.height / 2 - h / 2), w, h, gl.RGBA, gl.UNSIGNED_BYTE, arr)
    let n = 0
    for (let i = 0; i < arr.length; i += 4) if (arr[i] > 110 && arr[i + 1] > 110 && arr[i + 2] > 110) n++
    return n
  })
  if (bright < 80) throw new Error(`${label} 3D 视图未渲染出实体（高亮像素 ${bright}）`)
  log(`${label} 3D 实体渲染正常`, bright, '像素')
}

function structureCount() {
  return page.locator('.prop-section-body').filter({ hasText: '当前结构共生成' }).first().textContent()
    .then((t) => Number(t.match(/共生成\s*(\d+)/)?.[1] ?? 0))
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)
  await home()

  // 猫爬架：创建 → 3D 渲染 → 参数重算
  await page.locator('.catalog-card').filter({ hasText: '猫爬架' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(500)
  const before = await structureCount()
  if (before < 10) throw new Error(`猫爬架组件数量异常：${before}`)
  log('猫爬架创建成功，组件数', before)
  if (await page.locator('.prop-section-head').filter({ hasText: '结构参数' }).count() === 0) throw new Error('缺少结构参数面板')
  await assert3DVisible('猫爬架')

  await page.locator('.library-tabs button').filter({ hasText: '猫具' }).click()
  const levelStepper = page.locator('.stepper').filter({ hasText: '跳台层数' })
  await levelStepper.locator('button[title="增加"]').click()
  await levelStepper.locator('button[title="增加"]').click()
  await page.waitForTimeout(500)
  const after = await structureCount()
  if (after <= before) throw new Error(`层数修改后组件未增加：${before} → ${after}`)
  log('猫爬架参数重算成功', before, '→', after)

  await page.getByRole('button', { name: '结构图' }).click()
  await page.waitForTimeout(300)
  const dashed = await page.locator('#view2d-svg rect[stroke-dasharray]').count()
  if (dashed < after - 2) throw new Error(`2D 结构图缺少五金投影：${dashed}`)
  log('2D 结构图五金投影数量', dashed)

  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForTimeout(800)
  await page.screenshot({ path: 'smoke-addon-cat.png', fullPage: true })

  // 单独添加猫具组件
  await page.locator('.library-tabs button').filter({ hasText: '猫具' }).click()
  await page.locator('.lib-item').filter({ hasText: '剑麻爬柱' }).last().click()
  await page.waitForTimeout(250)
  // 普通/成品柜：先进入待放置，再点柜内格子放置（这里直接调用 store 在柜中心落点）
  await page.evaluate(() => { const s = window.__store.getState(); const id = s.selectedCabinetId ?? s.project.cabinets[0].id; const c = s.project.cabinets.find((x) => x.id === id); if (c && s.penPlace?.pending) s.placePenAt(id, c.width / 2, c.height / 2) })
  await page.waitForTimeout(350)
  if (await page.locator('.prop-section-head').filter({ hasText: '选中五金 · 剑麻爬柱' }).count() === 0) throw new Error('单独添加猫具组件失败')
  log('单独添加猫具组件成功')

  // 猫城堡：创建并检查塔数量参数
  await home()
  await page.locator('.catalog-card').filter({ hasText: '猫城堡' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(400)
  const castleCount = await structureCount()
  if (castleCount < 15) throw new Error(`猫城堡组件数量异常：${castleCount}`)
  await page.locator('.library-tabs button').filter({ hasText: '猫具' }).click()
  if (await page.locator('.stepper').filter({ hasText: '塔数量' }).count() === 0) throw new Error('猫城堡缺少塔数量参数')
  log('猫城堡创建成功，组件数', castleCount)
  await assert3DVisible('猫城堡')

  // 金属支架衣柜：创建 → 安装方式切换 → 参数重算 → 单独添加托臂
  await home()
  await page.locator('.catalog-card').filter({ hasText: '金属支架衣柜' }).first().click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(500)
  const frameBefore = await structureCount()
  if (frameBefore < 25) throw new Error(`金属框架组件数量异常：${frameBefore}`)
  log('金属支架衣柜创建成功，组件数', frameBefore)
  await assert3DVisible('金属支架衣柜')

  await page.locator('.library-tabs button').filter({ hasText: '金属架' }).click()
  await page.locator('.mount-row button').filter({ hasText: '壁挂' }).click()
  await page.waitForTimeout(400)
  const mountSelect = page.locator('.prop-section').filter({ hasText: '结构参数' }).first().locator('select').first()
  const mountValue = await mountSelect.inputValue().catch(() => '')
  log('安装方式切换后属性面板值', mountValue)

  const shelfStepper = page.locator('.stepper').filter({ hasText: '层板层数' })
  await shelfStepper.locator('button[title="增加"]').click()
  await page.waitForTimeout(400)
  const frameAfter = await structureCount()
  if (frameAfter <= frameBefore) throw new Error(`金属框架层数重算失败：${frameBefore} → ${frameAfter}`)
  log('金属框架参数重算成功', frameBefore, '→', frameAfter)

  await page.locator('.lib-item').filter({ hasText: '墙上固定托臂' }).last().click()
  await page.waitForTimeout(250)
  await page.evaluate(() => { const s = window.__store.getState(); const id = s.selectedCabinetId ?? s.project.cabinets[0].id; const c = s.project.cabinets.find((x) => x.id === id); if (c && s.penPlace?.pending) s.placePenAt(id, c.width / 2, c.height / 2) })
  await page.waitForTimeout(350)
  if (await page.locator('.prop-section-head').filter({ hasText: '选中五金 · 墙上固定托臂' }).count() === 0) throw new Error('单独添加金属托臂失败')
  log('单独添加金属托臂成功')

  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForTimeout(900)
  await page.screenshot({ path: 'smoke-addon-metal.png', fullPage: true })

  // JSON 导出应包含结构参数与全部组件
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出' }).first().click()
  const dialogExport = page.locator('.modal').getByRole('button', { name: /工程 JSON/ })
  if (await dialogExport.count()) {
    await dialogExport.click()
    const file = await download
    const path = await file.path()
    const fs = await import('node:fs/promises')
    const json = JSON.parse(await fs.readFile(path, 'utf8'))
    const c = json.cabinets[0]
    if (!c.structure || !c.hardware.some((h) => h.id.includes('-gen-'))) throw new Error('导出的 JSON 缺少结构或生成五金')
    log('JSON 导出包含结构数据', c.structure.type, c.hardware.length, '个组件')
  }

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  console.log('[addon] ALL PASSED')
} catch (e) {
  console.error('[addon] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
