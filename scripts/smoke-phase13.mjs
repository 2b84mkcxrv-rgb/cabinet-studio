import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[p13]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const st = (page, fn, arg) => page.evaluate(fn, arg)
const cabById = (page, id) => st(page, ([id]) => window.__store.getState().project?.cabinets.find((c) => c.id === id), [id])
const tab = async (page, name) => {
  await page.locator('.library-tabs button').filter({ hasText: name }).first().click()
  await sleep(260)
}
const dragAbs = async (page, from, to, steps = 8) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: Math.max(3, Math.floor(steps / 2)) })
  await page.mouse.move(to.x, to.y, { steps })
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
  await page.locator('.catalog-card').filter({ hasText: '衣柜' }).first().click()
  await page.waitForSelector('.editor')
  await sleep(1000)
  const regId = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(c.id); s.selectPart(null)
    window.__store.setState({ showDoors: false })
    return c.id
  })
  await sleep(600)
  // 非对称内部结构：竖隔板在 x=600，层板只留在左列（宽 573、中心 304.5）→ 左列被层板围成多格，右列整列一个大柜隔
  await st(page, ([id]) => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => x.id === id)
    const div = c.panels.find((p) => p.kind === 'divider')
    if (div) s.updatePanel(id, div.id, { position: [600, div.position[1], div.position[2]] })
    const shelves = c.panels.filter((p) => p.kind === 'adjustableShelf' || p.kind === 'fixedShelf')
    for (const p of shelves) s.updatePanel(id, p.id, { position: [304.5, p.position[1], p.position[2]], size: [573, p.size[1], p.size[2]] })
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(id); s.selectPart(null)
  }, [regId])
  await sleep(650)
  let cab = await cabById(page, regId)
  const backId = cab.panels.find((p) => p.kind === 'back').id
  const bb = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
  assert(bb, '2D 正视图背板不可见')
  const rightPt = { x: bb.x + bb.width * 0.72, y: bb.y + bb.height * 0.5 } // 右列整列大格（1173×2364）
  const leftTopPt = { x: bb.x + bb.width * 0.22, y: bb.y + bb.height * 0.14 } // 左列最上面一格（573×552，≤620）
  const leftPt = { x: bb.x + bb.width * 0.22, y: bb.y + bb.height * 0.35 } // 左列层板围成小格（573×425）
  const gap = cab.doorGap ?? 3

  // ============================================================
  // 1. 点击「添加抽屉」不自动出现；点内部隔板围成的空格 → 按该格大小自动创建；放好后可手动改大小、挪位置
  // ============================================================
  await tab(page, '抽屉')
  const drawers0 = (await cabById(page, regId)).drawers.length
  await page.locator('[data-add-drawer]').click()
  await sleep(420)
  let s1 = await st(page, () => window.__store.getState())
  assert((await cabById(page, regId)).drawers.length === drawers0, '点击「添加抽屉」后尚未点空格，不应自动出现抽屉')
  assert(s1.penPlace?.kind === 'drawer' && s1.penPlace?.pending === true && s1.selection === null, `添加抽屉后应处于待放置：${JSON.stringify(s1.penPlace)}/${JSON.stringify(s1.selection)}`)
  assert(s1.toast && s1.toast.includes('待放置') && s1.toast.includes('尚未加入柜体'), `待放置提示异常：${s1.toast}`)
  const hintTxt = await page.locator('[data-pen-place-hint]').innerText()
  assert(hintTxt.includes('待放置') && hintTxt.includes('尚未加入柜体'), `待放置提示条异常：${hintTxt}`)
  assert((await page.locator('#view2d-svg [data-drawer-id]').count()) === drawers0, '待放置抽屉不应出现在 2D')
  // Esc 取消：不留下抽屉
  await page.keyboard.press('Escape')
  await sleep(300)
  assert((await cabById(page, regId)).drawers.length === drawers0, '待放置 Esc 取消后不应留下抽屉')
  assert(await st(page, () => window.__store.getState().penPlace === null), 'Esc 后 penPlace 应为空')
  log('点击「添加抽屉」：不自动出现，进入待放置；Esc 取消不留残件 OK')

  // 点左列上层格（内部隔板围成）：自动按该格大小创建
  await page.locator('[data-add-drawer]').click()
  await sleep(400)
  const dr1Pending = await st(page, () => window.__store.getState().penPlace)
  assert(dr1Pending?.kind === 'drawer' && dr1Pending.pending === true, '第二次添加抽屉未进入待放置')
  await page.mouse.click(leftTopPt.x, leftTopPt.y)
  await sleep(550)
  cab = await cabById(page, regId)
  const dr1 = cab.drawers.find((d) => d.id === dr1Pending.id)
  assert(dr1, '点内部隔板围成的空格后未生成抽屉')
  assert(Math.abs(dr1.size[0] - 567) <= 16 && Math.abs(dr1.size[1] - 546) <= 18, `抽屉应按左列上层格（573×552）适配为 567×546：实际 ${dr1.size}`)
  assert(Math.abs(dr1.position[0] - 304.5) <= 12 && Math.abs(dr1.position[1] - 2106) <= 26, `抽屉应放在点击的内部格子内：实际 ${dr1.position}`)
  assert(cab.panels.filter((p) => p.groupId === dr1.id).length === 4, '抽屉应带 4 块箱体板件')
  let penNow = await st(page, () => window.__store.getState().penPlace)
  assert(penNow?.id === dr1.id && !penNow.pending, `放置后应清除待放置并可继续换格：${JSON.stringify(penNow)}`)
  assert(((await st(page, () => window.__store.getState().toast)) ?? '').includes('按分块'), '放置提示应显示按分块适配')
  log(`点内部隔板围成的格子放置抽屉：按格自动适配 ${dr1.size[0]}×${dr1.size[1]}mm、居中格内 OK`)

  // 再点另一个内部小格：同一只抽屉按新格重新适配，不复制
  const drawersAfter1 = (await cabById(page, regId)).drawers.length
  await page.mouse.click(leftPt.x, leftPt.y)
  await sleep(550)
  cab = await cabById(page, regId)
  assert(cab.drawers.length === drawersAfter1, '换格放置不应复制抽屉')
  const dr1b = cab.drawers.find((d) => d.id === dr1.id)
  assert(Math.abs(dr1b.size[0] - 567) <= 16 && Math.abs(dr1b.size[1] - 419) <= 18, `换到左列小格应按该格适配为 567×419：实际 ${dr1b.size}`)
  assert(Math.abs(dr1b.position[0] - 304.5) <= 12 && Math.abs(dr1b.position[1] - 1599) <= 22, `换格后位置应在左列小格内：实际 ${dr1b.position}`)
  await page.keyboard.press('Escape')
  await sleep(300)

  // 手动改大小、挪位置（选择工具：直接拖本体 + 拖四边手柄）
  await st(page, ([id, did]) => { const s = window.__store.getState(); s.selectCabinet(id); s.selectPart({ kind: 'drawer', id: did }) }, [regId, dr1.id])
  await sleep(350)
  const dbox0 = await page.locator(`#view2d-svg [data-drawer-id="${dr1.id}"] rect`).first().boundingBox()
  assert(dbox0, '放置后的抽屉在 2D 不可见')
  const posBefore = [...dr1b.position]
  await dragAbs(page, { x: dbox0.x + dbox0.width / 2, y: dbox0.y + dbox0.height / 2 }, { x: dbox0.x + dbox0.width / 2 + 26, y: dbox0.y + dbox0.height / 2 - 16 }, 8)
  await sleep(480)
  let dNow = (await cabById(page, regId)).drawers.find((d) => d.id === dr1.id)
  assert(Math.abs(dNow.position[0] - posBefore[0]) > 12 || Math.abs(dNow.position[1] - posBefore[1]) > 12, `选择工具拖动抽屉未移动位置：${posBefore} → ${dNow.position}`)
  const wBefore = dNow.size[0]
  const rh = await page.locator(`.resize-handle[data-resize-id="${dr1.id}"][data-resize-sign="1"]`).first().boundingBox()
  assert(rh, '抽屉缺少右侧缩放手柄')
  await dragAbs(page, { x: rh.x + rh.width / 2, y: rh.y + rh.height / 2 }, { x: rh.x + rh.width / 2 - 26, y: rh.y + rh.height / 2 }, 6)
  await sleep(480)
  dNow = (await cabById(page, regId)).drawers.find((d) => d.id === dr1.id)
  assert(Math.abs(dNow.size[0] - wBefore) > 12, `拖手柄未改变抽屉宽度：${wBefore} → ${dNow.size[0]}`)
  const hBefore = dNow.size[1]
  const th = await page.locator(`.resize-handle[data-resize-id="${dr1.id}"][data-resize-axis="1"][data-resize-sign="1"]`).first().boundingBox()
  assert(th, '抽屉缺少上边缩放手柄')
  await dragAbs(page, { x: th.x + th.width / 2, y: th.y + th.height / 2 }, { x: th.x + th.width / 2, y: th.y + th.height / 2 - 22 }, 6)
  await sleep(450)
  dNow = (await cabById(page, regId)).drawers.find((d) => d.id === dr1.id)
  assert(Math.abs(dNow.size[1] - hBefore) > 8, `拖上手柄未改变抽屉高度：${hBefore} → ${dNow.size[1]}`)
  log(`放好后手动调整：拖动位置 ${JSON.stringify(posBefore)}→${JSON.stringify(dNow.position)}，改宽 ${Math.round(wBefore)}→${Math.round(dNow.size[0])}，改高 ${Math.round(hBefore)}→${Math.round(dNow.size[1])} OK`)

  // ============================================================
  // 2. 其他组件同样「选组件不自动出现，点格子才按格创建」
  // ============================================================
  // 门板：点添加 → 待放置（门数不变） → 点右列整列大格 → 按整列适配 1167×2358
  await tab(page, '门板')
  const doors0 = (await cabById(page, regId)).doors.length
  await page.locator('[data-add-door="left"]').click()
  await sleep(400)
  const ppDoor = await st(page, () => window.__store.getState().penPlace)
  assert(ppDoor?.kind === 'door' && ppDoor.pending === true, `门板应进入待放置：${JSON.stringify(ppDoor)}`)
  assert((await cabById(page, regId)).doors.length === doors0, '待放置门板不应自动出现')
  await page.mouse.click(rightPt.x, rightPt.y)
  await sleep(550)
  cab = await cabById(page, regId)
  const newDoor = cab.doors.find((d) => d.id === ppDoor.id)
  assert(newDoor, '点右列大格后未生成门板')
  assert(Math.abs(newDoor.size[0] - 1167) <= 16 && Math.abs(newDoor.size[1] - 2358) <= 16, `门板应按右列整列大格适配 1167×2358：实际 ${newDoor.size}`)
  assert(Math.abs(newDoor.position[0] - 1195.5) <= 12, `门板应居中于右列大格：实际 ${newDoor.position[0]}`)
  await page.keyboard.press('Escape')
  await sleep(250)
  log('门板：点添加不自动出现，点右列大格才按整列适配 1167×2358 OK')

  // 洞洞板：点添加 → 待放置 → 点左列小格 → 按格收缩 24mm 适配
  await tab(page, '板件')
  const panels0 = (await cabById(page, regId)).panels.length
  await page.locator('[data-add-pegboard]').click()
  await sleep(380)
  const ppPeg = await st(page, () => window.__store.getState().penPlace)
  assert(ppPeg?.kind === 'pegboard' && ppPeg.pending === true, `洞洞板应进入待放置：${JSON.stringify(ppPeg)}`)
  assert((await cabById(page, regId)).panels.length === panels0, '待放置洞洞板不应自动出现')
  await page.mouse.click(leftPt.x, leftPt.y)
  await sleep(550)
  cab = await cabById(page, regId)
  const peg = cab.panels.find((p) => p.id === ppPeg.id)
  assert(peg && Math.abs(peg.size[0] - 549) <= 16 && Math.abs(peg.size[1] - 401) <= 16, `洞洞板应按左列小格收缩 24mm 适配 549×401：实际 ${peg?.size}`)
  assert(peg.holes && peg.holes.length > 10, '洞洞板应带阵列圆孔')
  await page.keyboard.press('Escape')
  await sleep(250)
  log('洞洞板：点添加不自动出现，点左列小格才按格适配 549×401 OK')

  // 自定义板件 / 灯带：点击后均为待放置，Esc 取消不加进柜体
  await page.locator('.lib-item').filter({ hasText: '自定义板件' }).first().click()
  await sleep(380)
  let ppBoard = await st(page, () => window.__store.getState().penPlace)
  assert(ppBoard?.kind === 'board' && ppBoard.pending === true, `自定义板件应进入待放置：${JSON.stringify(ppBoard)}`)
  assert((await cabById(page, regId)).panels.length === panels0 + 1, '待放置自定义板件不应自动出现')
  await page.keyboard.press('Escape')
  await sleep(250)
  assert((await cabById(page, regId)).panels.length === panels0 + 1, 'Esc 取消后不应留下自定义板件')

  await tab(page, '五金')
  const hw0 = (await cabById(page, regId)).hardware.length
  await page.locator('.lib-item').filter({ hasText: '灯带' }).first().click()
  await sleep(380)
  const ppHw = await st(page, () => window.__store.getState().penPlace)
  assert(ppHw?.kind === 'hardware' && ppHw.pending === true && ppHw.hardwareType === 'ledStrip', `灯带应进入待放置：${JSON.stringify(ppHw)}`)
  assert((await cabById(page, regId)).hardware.length === hw0, '待放置灯带不应自动出现')
  await page.mouse.click(leftTopPt.x, leftTopPt.y)
  await sleep(550)
  cab = await cabById(page, regId)
  const led = cab.hardware.find((h) => h.id === ppHw.id)
  assert(led && Math.abs(led.size[0] - 573) <= 12 && Math.abs(led.position[0] - 304.5) <= 12, `灯带应按左列格宽 573 居中：实际 ${led?.size}/${led?.position}`)
  await page.keyboard.press('Escape')
  await sleep(250)
  log('自定义板件 / 灯带：点击后均待放置不自动出现；灯带点格才按格宽居中 OK')

  // 参数化抽屉产品（五金库安装）：同样待放置，点格才创建并保留产品型号与参数
  await page.locator('.lib-item').filter({ hasText: '打开五金产品库' }).first().click()
  await sleep(350)
  const drawersBeforeParam = (await cabById(page, regId)).drawers.length
  await page.locator('[data-install="hw-drawer-wood"]').first().click()
  await sleep(480)
  const ppParam = await st(page, () => window.__store.getState().penPlace)
  assert(ppParam?.kind === 'drawer' && ppParam.pending === true && ppParam.productId === 'hw-drawer-wood', `参数化抽屉应进入待放置：${JSON.stringify(ppParam)}`)
  assert((await cabById(page, regId)).drawers.length === drawersBeforeParam, '待放置参数化抽屉不应自动出现')
  await page.mouse.click(leftTopPt.x, leftTopPt.y)
  await sleep(580)
  cab = await cabById(page, regId)
  const pdr = cab.drawers.find((d) => d.id === ppParam.id)
  assert(pdr && pdr.productId === 'hw-drawer-wood', '点格后未创建参数化抽屉或型号丢失')
  assert(pdr.sideThickness === 15 && pdr.slideLength <= pdr.size[2] + 0.01, `参数化抽屉结构参数/滑轨异常：side=${pdr.sideThickness}, slide=${pdr.slideLength}, depth=${pdr.size[2]}`)
  assert(Math.abs(pdr.size[0] - 567) <= 16 && Math.abs(pdr.position[0] - 304.5) <= 12, `参数化抽屉应按点击的内部格子适配：${pdr.size}/${pdr.position}`)
  await page.keyboard.press('Escape')
  await sleep(250)
  log('参数化抽屉产品：安装后待放置不自动出现，点内部格子才按格适配并保留型号/结构参数 OK')

  assert(errors.length === 0, '存在页面/控制台错误：' + errors.join(' | '))
  console.log('[p13] ALL PASSED')
} catch (e) {
  console.error('[p13] FAILED:', e.message)
  if (errors.length) console.error('[p13] errors:', errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
