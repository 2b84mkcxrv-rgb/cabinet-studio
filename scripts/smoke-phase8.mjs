import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[p8]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const st = (page, fn, arg) => page.evaluate(fn, arg)
const cabById = (page, id) => st(page, ([id]) => window.__store.getState().project?.cabinets.find((c) => c.id === id), [id])
const M = 160
/** 画柜画布：柜体世界坐标（原点左下，mm）→ 屏幕像素 */
const toScreen = (page, wx, wy, H = 2400) => page.evaluate(([wx, wy, H, M]) => {
  const svg = document.querySelector('[data-sketch-svg]')
  const ctm = svg.getScreenCTM()
  const pt = svg.createSVGPoint()
  pt.x = wx + M
  pt.y = M + H - wy
  const p = pt.matrixTransform(ctm)
  return { x: p.x, y: p.y }
}, [wx, wy, H, M])

const dragBy = async (page, box, dx, dy) => {
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 })
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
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

  // ============================================================
  // 1. 自由画柜实时标注：上下距离 + 画了多长（按柜体实际 mm，不是屏幕笔迹）
  // ============================================================
  await page.locator('[data-home-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]')
  await page.waitForSelector('[data-sketch-svg]')
  await page.waitForTimeout(700)

  // 1.1 整格贯穿模式：画了多长 = 整柜宽 1800mm（相对柜体尺寸），同时显示上下距离且上下之和=柜高 2400
  let p0 = await toScreen(page, 300, 1720)
  let pMid = await toScreen(page, 520, 1724)
  let p1 = await toScreen(page, 900, 1728)
  await page.mouse.move(p0.x, p0.y)
  await page.mouse.down()
  await page.mouse.move(pMid.x, pMid.y, { steps: 6 })
  await page.waitForTimeout(160)
  const pv1 = await page.locator('[data-sketch-preview]').evaluate((e) => ({ text: e.textContent ?? '', len: e.getAttribute('data-preview-len') }))
  assert(pv1.text.includes('长 1800'), `贯穿模式预览应显示「长 1800」（相对柜宽），实际：${pv1.text}`)
  assert(pv1.text.includes('上') && pv1.text.includes('下'), `预览缺少上下距离：${pv1.text}`)
  assert(pv1.len === '1800', `预览线长属性应为 1800，实际 ${pv1.len}`)
  const m1 = pv1.text.match(/上 (\d+) · 下 (\d+)/)
  assert(m1 && Math.abs(Number(m1[1]) + Number(m1[2]) - 2400) <= 2, `上下距离之和应≈柜高 2400：${pv1.text}`)
  await page.mouse.move(p1.x, p1.y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(320)
  assert(await page.locator('[data-sketch-line]').count() === 1, '贯穿横线后应有 1 条分隔线')
  log(`贯穿模式预览「${pv1.text.trim()}」→ 线长按柜宽 1800mm OK`)

  // 1.2 按笔触长度模式：画一段局部线，长度 = 按柜体比例吸附后的实际毫米（不是屏幕像素）
  await page.locator('[data-sketch-span]').selectOption('stroke')
  await page.waitForTimeout(120)
  p0 = await toScreen(page, 300, 850)
  pMid = await toScreen(page, 520, 852)
  p1 = await toScreen(page, 900, 856)
  await page.mouse.move(p0.x, p0.y)
  await page.mouse.down()
  await page.mouse.move(pMid.x, pMid.y, { steps: 6 })
  await page.waitForTimeout(160)
  const pv2 = await page.locator('[data-sketch-preview]').evaluate((e) => ({ text: e.textContent ?? '', len: Number(e.getAttribute('data-preview-len')) }))
  assert(pv2.text.includes('长') && pv2.text.includes('上') && pv2.text.includes('下'), `局部线预览缺少长度/上下：${pv2.text}`)
  assert(pv2.len > 80 && pv2.len < 1000, `局部线预览长度应小于整柜宽且 >80mm，实际 ${pv2.len}`)
  await page.mouse.move(p1.x, p1.y, { steps: 6 })
  await page.waitForTimeout(160)
  const pv3 = await page.locator('[data-sketch-preview]').evaluate((e) => ({ text: e.textContent ?? '', len: Number(e.getAttribute('data-preview-len')) }))
  await page.mouse.up()
  await page.waitForTimeout(350)
  const lines = await page.locator('[data-sketch-line]').evaluateAll((els) => els.map((e) => ({
    id: e.getAttribute('data-sketch-line'),
    dir: e.getAttribute('data-line-dir'),
    len: Number(e.getAttribute('data-line-len')),
    free: e.getAttribute('data-line-free'),
  })))
  assert(lines.length === 2, `应有整格线 + 局部线 2 条，实际 ${lines.length}`)
  const freeLine = lines.find((l) => l.free === '1')
  assert(freeLine, '按笔触长度模式未生成局部线（free）')
  assert(freeLine.len === pv3.len, `生成线长 ${freeLine.len} 应与预览标注 ${pv3.len} 一致`)
  assert(freeLine.len > 300 && freeLine.len < 1200, `局部线长应按柜体比例在 300~1200mm，实际 ${freeLine.len}`)
  assert(pv3.text.includes(`长 ${freeLine.len}`), `最终预览文字未包含实际线长：${pv3.text}`)
  log(`按笔触长度：预览「${pv3.text.trim()}」→ 生成局部线长 ${freeLine.len}mm（与预览一致、按柜体比例换算）OK`)

  // 1.2b 手写笔拖动已有分隔线：实时显示线长与上下距离（相对柜体实际 mm），松手后消失
  // 第十轮起「画线」工具只管画线，拖动已有分隔线需切到「选择」工具
  await page.locator('[data-sketch-tool="select"]').click()
  await page.waitForTimeout(200)
  const lineEl = page.locator('[data-sketch-line]').first()
  const lineBox = await lineEl.boundingBox()
  assert(lineBox, '找不到已有分隔线用于拖动')
  const linePos0 = Number(await lineEl.getAttribute('data-line-pos'))
  const lineLen0 = Number(await lineEl.getAttribute('data-line-len'))
  await page.mouse.move(lineBox.x + lineBox.width * 0.5, lineBox.y + lineBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(lineBox.x + lineBox.width * 0.5, lineBox.y + lineBox.height / 2 - 14, { steps: 5 })
  await page.mouse.move(lineBox.x + lineBox.width * 0.5, lineBox.y + lineBox.height / 2 - 28, { steps: 5 })
  await page.waitForTimeout(180)
  const lineLive = await page.locator('[data-sketch-line-live]').evaluate((e) => ({
    text: e.textContent ?? '', len: Number(e.getAttribute('data-line-live-len')), pos: Number(e.getAttribute('data-line-live-pos')),
  }))
  assert(lineLive.text.includes(`长 ${lineLen0}`) && lineLive.len === lineLen0, `拖动分隔线实时标注线长异常：${lineLive.text}（应为 ${lineLen0}）`)
  assert(lineLive.text.includes('上') && lineLive.text.includes('下'), `拖动分隔线缺少上下距离：${lineLive.text}`)
  await page.mouse.up()
  await page.waitForTimeout(300)
  const linePos1 = Number(await lineEl.getAttribute('data-line-pos'))
  assert(linePos1 !== linePos0 && linePos1 === lineLive.pos, `拖动分隔线位置未变化：${linePos0} → ${linePos1}（实时 ${lineLive.pos}）`)
  assert(await page.locator('[data-sketch-line-live]').count() === 0, '松手后拖动实时标注应消失')
  log(`拖动已有分隔线：实时「${lineLive.text.replace(/\s+/g, ' ').trim()}」，位置 ${linePos0}→${linePos1}mm OK`)

  // 1.3 生成柜体
  await page.locator('[data-sketch-commit]').click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(950)
  const sk = await st(page, () => window.__store.getState().project.cabinets.find((c) => c.sketch))
  assert(sk, '生成后未找到画柜柜体')
  const skId = sk.id
  assert(sk.panels.length >= 7 && sk.doors.length >= 1, `生成画柜板件/门板异常：${sk.panels.length}/${sk.doors.length}`)

  // 1.4 双击画柜成品：选择工具双击门板进入编辑界面（不切换开合）；开合工具双击切换开合；板件直接进入组件编辑（板件笔触编辑，不再强制打开画柜编辑器）
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(id); s.selectPart(null)
  }, [skId])
  await page.waitForTimeout(450)
  const skDoor = page.locator('#view2d-svg [data-door-id]').first()
  assert(await skDoor.count() >= 1, '画柜成品在正视图没有可双击的门板')
  const skDoorBox = await skDoor.boundingBox()
  assert(skDoorBox && skDoorBox.width > 4, '画柜门板过小无法双击')
  const skDoorId = await skDoor.getAttribute('data-door-id')
  await page.mouse.dblclick(skDoorBox.x + skDoorBox.width * 0.5, skDoorBox.y + skDoorBox.height * 0.5)
  await page.waitForTimeout(360)
  let skNow = await cabById(page, skId)
  assert(skNow.doors.find((d) => d.id === skDoorId)?.isOpen === false, '选择工具双击画柜成品门板不应切换开合')
  // 选择工具双击 = 进入编辑界面，但画柜 / 手绘成品不劫持到画柜编辑器：选中该门板并提示用右侧面板编辑
  const skSel = await st(page, () => window.__store.getState().selection)
  assert(skSel?.kind === 'door' && skSel?.id === skDoorId, '选择工具双击画柜成品门板应选中该门板：' + JSON.stringify(skSel))
  assert(await page.locator('[data-sketch-studio]').count() === 0, '双击画柜成品门板不应打开画柜编辑器')
  await st(page, () => { const s = window.__store.getState(); s.setSelectScope('part'); s.setTool('openclose') })
  await page.waitForTimeout(350)
  await page.mouse.dblclick(skDoorBox.x + skDoorBox.width * 0.5, skDoorBox.y + skDoorBox.height * 0.5)
  await page.waitForTimeout(360)
  skNow = await cabById(page, skId)
  assert(skNow.doors.find((d) => d.id === skDoorId)?.isOpen === true, '开合工具双击画柜成品门板应切换为打开')
  await page.mouse.dblclick(skDoorBox.x + skDoorBox.width * 0.5, skDoorBox.y + skDoorBox.height * 0.5)
  await page.waitForTimeout(360)
  skNow = await cabById(page, skId)
  assert(skNow.doors.find((d) => d.id === skDoorId)?.isOpen === false, '开合工具再次双击门板应关闭')
  await st(page, () => window.__store.getState().setTool('select'))
  await page.waitForTimeout(300)
  // 隐藏门板后双击成品板件 → 进入板件组件编辑
  if (await st(page, () => window.__store.getState().showDoors)) await page.locator('.toolbar [title="隐藏门板"]').click()
  await page.waitForTimeout(360)
  const skBack = skNow.panels.find((p) => p.id === `${skId}-panel-back`) ?? skNow.panels.find((p) => p.visible)
  const skPart = page.locator(`#view2d-svg [data-part-id="${skBack.id}"]`).first()
  const skPartBox = await skPart.boundingBox()
  assert(skPartBox && skPartBox.width > 20 && skPartBox.height > 20, '画柜成品板件不可见无法双击')
  await page.mouse.dblclick(skPartBox.x + skPartBox.width * 0.32, skPartBox.y + skPartBox.height * 0.72)
  await page.waitForSelector('[data-board-cut-editor]', { timeout: 3000 })
  const bcSk = await st(page, () => window.__store.getState().boardCut)
  assert(bcSk && bcSk.cabinetId === skId && bcSk.panelId === skBack.id, '双击画柜成品板件应直接打开板件组件编辑：' + JSON.stringify(bcSk))
  assert(await page.locator('[data-sketch-studio]').count() === 0, '双击画柜成品板件不应打开画柜编辑器')
  await page.locator('[data-bc-cancel]').click()
  await page.waitForTimeout(300)
  await st(page, () => window.__store.getState().selectPart(null))
  await page.waitForTimeout(240)
  assert(await page.locator(`.resize-handle[data-resize-target="cabinet"][data-resize-id="${skId}"]`).count() >= 4, '组件作用域未选中部件时 2D 也应显示整柜缩放手柄（可直接拖宽/高/深）')
  // 画柜编辑器入口仍保留：属性面板「重新进入画柜编辑」
  assert(await page.locator('[data-reedit-sketch]').count() === 1, '属性面板缺少「重新进入画柜编辑」入口')
  await page.locator('[data-reedit-sketch]').click()
  await page.waitForSelector('[data-sketch-studio]', { timeout: 3000 })
  await page.locator('[data-close-sketch-editor]').click()
  await page.waitForTimeout(350)
  log('画柜成品双击：选择工具双击门板进入编辑界面、开合工具双击切换开合、板件直接进板件组件编辑（非画柜编辑器）；属性面板仍可重进画柜编辑 OK')

  // ============================================================
  // 2. 画柜成品整柜拖动缩放（2D 正面右/上 + 侧面深度）：宽高深三方向联动草图
  // ============================================================
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setTool('select'); s.setSelectScope('whole'); s.selectCabinet(id); s.selectPart(null)
  }, [skId])
  await page.waitForTimeout(500)
  const before = { w: sk.width, h: sk.height, d: sk.depth, doors: sk.doors.length, panels: sk.panels.length }
  const hRight = page.locator(`.resize-handle[data-resize-target="cabinet"][data-resize-id="${skId}"][data-resize-axis="0"][data-resize-sign="1"]`)
  assert(await hRight.count() === 1, '画柜成品选中后未出现整柜横向（宽）缩放手柄')
  await dragBy(page, await hRight.boundingBox(), 70, 0)
  await page.waitForTimeout(550)
  let sk1 = await cabById(page, skId)
  assert(sk1.width > before.w + 20, `拖右柄后宽度应增大：${before.w} → ${sk1.width}`)
  assert(sk1.sketch.width === sk1.width, `草图宽度应与柜宽同步：sketch=${sk1.sketch.width} cab=${sk1.width}`)
  const rightP = sk1.panels.find((p) => p.id === `${skId}-panel-right`)
  const leftP = sk1.panels.find((p) => p.id === `${skId}-panel-left`)
  assert(rightP && Math.abs(rightP.position[0] - (sk1.width - sk1.boardThickness / 2)) < 0.6, `右侧板未随新宽度移动：${rightP?.position[0]} vs ${sk1.width}`)
  assert(leftP && Math.abs(leftP.position[0] - sk1.boardThickness / 2) < 0.6, '拖右侧手柄时左侧面应固定')
  assert(sk1.doors.length === before.doors, `改宽后门板数量应保留：${sk1.doors.length} vs ${before.doors}`)

  const hTop = page.locator(`.resize-handle[data-resize-target="cabinet"][data-resize-id="${skId}"][data-resize-axis="1"][data-resize-sign="1"]`)
  assert(await hTop.count() === 1, '画柜成品选中后未出现整柜纵向（高）缩放手柄')
  await dragBy(page, await hTop.boundingBox(), 0, -55)
  await page.waitForTimeout(550)
  sk1 = await cabById(page, skId)
  assert(sk1.height > before.h + 20, `拖上手柄后高度应增大：${before.h} → ${sk1.height}`)
  assert(sk1.sketch.height === sk1.height, `草图高度应与柜高同步：${sk1.sketch.height} vs ${sk1.height}`)
  const topP = sk1.panels.find((p) => p.id === `${skId}-panel-top`)
  assert(topP && Math.abs(topP.position[1] - (sk1.height - sk1.boardThickness / 2)) < 0.6, '顶板未随新高度移动')

  await st(page, () => window.__store.getState().setView('side'))
  await page.waitForTimeout(450)
  const hDepth = page.locator(`.resize-handle[data-resize-target="cabinet"][data-resize-id="${skId}"][data-resize-axis="2"][data-resize-sign="1"]`)
  assert(await hDepth.count() === 1, '侧视图未出现整柜深度（Z）缩放手柄')
  await dragBy(page, await hDepth.boundingBox(), 45, 0)
  await page.waitForTimeout(550)
  const sk2 = await cabById(page, skId)
  assert(sk2.depth > before.d + 10, `拖深度手柄后深度应增大：${before.d} → ${sk2.depth}`)
  assert(sk2.sketch.depth === sk2.depth, `草图深度应与柜深同步：${sk2.sketch.depth} vs ${sk2.depth}`)
  const rightP2 = sk2.panels.find((p) => p.id === `${skId}-panel-right`)
  assert(rightP2 && Math.abs(rightP2.size[2] - sk2.depth) < 0.6, `侧板深度应按新深度重建：${rightP2?.size[2]} vs ${sk2.depth}`)
  log(`画柜成品拖手柄缩放：宽 ${before.w}→${sk2.width} / 高 ${before.h}→${sk2.height} / 深 ${before.d}→${sk2.depth}，草图与板件同步 OK`)

  // ============================================================
  // 3. 普通柜体：双击（整体作用域）打开快速编辑 → 改宽/高/形状
  // ============================================================
  await page.locator('[title="返回首页"]').click()
  await page.waitForSelector('.catalog-card')
  await page.locator('.catalog-card').filter({ hasText: '书柜' }).first().click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(1100)
  const reg0 = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn) ?? s.project.cabinets[0]
    s.setView('front'); s.setTool('select'); s.setSelectScope('whole'); s.selectCabinet(c.id); s.selectPart(null)
    return c
  })
  assert(reg0, '书柜未创建')
  const regId = reg0.id
  await page.waitForTimeout(550)
  // 整体作用域双击普通柜体板件 → 直接进入板件组件编辑（不是快速编辑）
  if (await st(page, () => window.__store.getState().showDoors)) await page.locator('.toolbar [title="隐藏门板"]').click()
  await page.waitForTimeout(360)
  const shelf0 = reg0.panels.find((p) => ['fixedShelf', 'adjustableShelf'].includes(p.kind) && p.visible && p.rotation.every((v) => Math.abs(v) < 1e-4))
    ?? reg0.panels.find((p) => p.visible)
  assert(shelf0, '书柜未找到可视板件')
  const dtTarget = page.locator(`#view2d-svg [data-part-id="${shelf0.id}"]`).first()
  const dtBox = await dtTarget.boundingBox()
  assert(dtBox, '找不到可双击的柜体板件')
  await page.mouse.dblclick(dtBox.x + dtBox.width * 0.2, dtBox.y + dtBox.height / 2)
  await page.waitForSelector('[data-board-cut-editor]', { timeout: 3000 })
  assert(await page.locator('[data-cabinet-quick]').count() === 0, '整体作用域双击板件不应打开快速编辑')
  await page.locator('[data-bc-cancel]').click()
  await page.waitForTimeout(300)
  // 双击柜体名称 → 打开柜体快速编辑（改尺寸与形状）
  const lbl = page.locator('#view2d-svg [data-cabinet-label]').first()
  const lblBox = await lbl.boundingBox()
  assert(lblBox, '二维视图缺少柜体名称标签')
  await page.mouse.dblclick(lblBox.x + lblBox.width / 2, lblBox.y + lblBox.height / 2)
  await page.waitForSelector('[data-cabinet-quick]', { timeout: 3000 })
  assert(await page.locator('[data-cabinet-quick]').count() === 1, '整体作用域双击板件不应打开快速编辑')
  await page.locator('[data-quick-dim="width"]').fill('2000')
  await page.waitForTimeout(480)
  let reg1 = await cabById(page, regId)
  assert(reg1.width === 2000, `快速编辑改宽未生效：${reg1.width}`)
  const rightReg = reg1.panels.find((p) => p.kind === 'rightSide')
  if (rightReg) assert(Math.abs(rightReg.position[0] - (2000 - reg1.boardThickness / 2)) < 0.8, `改宽后右侧板未重算：${rightReg.position[0]}`)
  await page.locator('[data-quick-dim="height"]').fill('2300')
  await page.waitForTimeout(480)
  reg1 = await cabById(page, regId)
  assert(reg1.height === 2300, `快速编辑改高未生效：${reg1.height}`)
  assert(await page.locator('[data-quick-shape]').count() === 1, '快速编辑缺少柜体形状（类型）选择')
  await page.locator('[data-quick-done]').click()
  await page.waitForTimeout(280)
  assert(await page.locator('[data-cabinet-quick]').count() === 0, '点击完成后快速编辑弹窗未关闭')
  log('普通柜体：双击板件直接进板件编辑；双击柜名打开快速编辑，宽 2000 / 高 2300 重算生效、形状可选 OK')

  // 3b 属性面板「快速编辑尺寸与形状」按钮入口
  assert(await page.locator('[data-open-cabinet-quick]').count() === 1, '属性面板缺少「快速编辑尺寸与形状」按钮')
  await page.locator('[data-open-cabinet-quick]').click()
  await page.waitForSelector('[data-cabinet-quick]', { timeout: 3000 })
  await page.locator('[data-quick-done]').click()
  await page.waitForTimeout(280)
  assert(await page.locator('[data-cabinet-quick]').count() === 0, '属性面板快速编辑弹窗未关闭')
  log('属性面板「快速编辑尺寸与形状」按钮打开/关闭 OK')

  // ============================================================
  // 4. 普通柜体：组件作用域双击板件 → 板件编辑（尺寸 + 形状 / 实时笔长）
  // ============================================================
  if ((await page.locator('.toolbar [title="隐藏门板"]').count()) > 0) {
    await page.locator('.toolbar [title="隐藏门板"]').click()
    await page.waitForTimeout(300)
  }
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setSelectScope('part'); s.setTool('select'); s.selectCabinet(id); s.selectPart(null)
  }, [regId])
  await page.waitForTimeout(400)
  reg1 = await cabById(page, regId)
  const shelfNow = reg1.panels.find((p) => ['fixedShelf', 'adjustableShelf'].includes(p.kind) && p.visible)
    ?? reg1.panels.find((p) => p.visible && p.id !== `${regId}-panel-back` && p.id !== `${regId}-panel-top` && p.id !== `${regId}-panel-bottom`)
  assert(shelfNow, '未找到可双击编辑的板件')
  const sg = page.locator(`#view2d-svg [data-part-id="${shelfNow.id}"]`).first()
  const sgBox = await sg.boundingBox()
  assert(sgBox && sgBox.width > 8 && sgBox.height > 2, `板件不可见/过小：${JSON.stringify(sgBox)}`)
  // 避开位于层板中部的竖向隔板（会遮挡层板中心点的双击命中）
  await page.mouse.dblclick(sgBox.x + sgBox.width * 0.22, sgBox.y + sgBox.height / 2)
  await page.waitForSelector('[data-board-cut-editor]', { timeout: 3000 })
  const bcTarget = await st(page, () => window.__store.getState().boardCut)
  assert(bcTarget && bcTarget.panelId === shelfNow.id, '双击层板未打开对应板件编辑：' + JSON.stringify(bcTarget));
  assert(await page.locator('[data-bc-size="0"]').count() === 1, '板件编辑缺少尺寸输入')
  const size0 = Math.round(shelfNow.size[0])
  await page.locator('[data-bc-size="0"]').fill(String(size0 + 40))
  await page.waitForTimeout(420)
  const regBC = await cabById(page, regId)
  const shelfBC = regBC.panels.find((p) => p.id === shelfNow.id)
  assert(shelfBC && Math.abs(shelfBC.size[0] - (size0 + 40)) <= 1, `板件尺寸输入未生效：${shelfBC?.size[0]} vs ${size0 + 40}`)
  assert(shelfBC.customized === true, '板件改尺寸后应标记 customized')
  // 实时笔迹：长 + 上下距离（相对板件真实尺寸）
  const bcBox = await page.locator('[data-bc-canvas]').boundingBox()
  assert(bcBox, '板件编辑画布未渲染')
  await page.mouse.move(bcBox.x + bcBox.width * 0.28, bcBox.y + bcBox.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(bcBox.x + bcBox.width * 0.45, bcBox.y + bcBox.height * 0.515, { steps: 10 })
  await page.mouse.move(bcBox.x + bcBox.width * 0.68, bcBox.y + bcBox.height * 0.53, { steps: 12 })
  await page.waitForTimeout(160)
  const bcLabel = (await page.locator('[data-bc-live-label]').count()) > 0 ? await page.locator('[data-bc-live-label]').first().textContent() : ''
  assert(bcLabel.includes('长') && bcLabel.includes('上') && bcLabel.includes('下'), `板件笔触实时标注缺少长度/上下：${bcLabel}`)
  await page.mouse.up()
  await page.waitForTimeout(180)
  await page.locator('[data-bc-cancel]').click()
  await page.waitForTimeout(260)
  assert(await page.locator('[data-board-cut-editor]').count() === 0, '取消后板件编辑未关闭')
  log(`组件作用域双击板件 → 板件编辑：尺寸 ${size0}→${size0 + 40}、实时「${bcLabel.replace(/\s+/g, ' ').trim()}」OK`)

  // ============================================================
  // 5. 五金拖动缩放（横向）：选中五金出现专属缩放手柄
  // ============================================================
  reg1 = await cabById(page, regId)
  let hw = reg1.hardware.find((h) => h.visible)
  if (!hw) {
    await st(page, ([id]) => window.__store.getState().addHardware(id, 'hangerRod'), [regId])
    await page.waitForTimeout(520)
    reg1 = await cabById(page, regId)
    hw = reg1.hardware[reg1.hardware.length - 1]
  }
  assert(hw, '普通柜体没有可缩放的五金')
  await st(page, ([cid, hid]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(cid); s.selectPart({ kind: 'hardware', id: hid })
  }, [regId, hw.id])
  await page.waitForTimeout(500)
  const hh = page.locator(`.resize-handle[data-resize-target="hardware"][data-resize-id="${hw.id}"][data-resize-axis="0"][data-resize-sign="1"]`)
  assert(await hh.count() === 1, '选中五金后在 2D 未出现横向缩放手柄')
  const hwSize0 = [...hw.size]
  const hwPos0 = [...hw.position]
  await dragBy(page, await hh.boundingBox(), 40, 0)
  await page.waitForTimeout(520)
  const regHw2 = await cabById(page, regId)
  const hw2 = regHw2.hardware.find((h) => h.id === hw.id)
  assert(hw2, '缩放后五金丢失')
  assert(hw2.size[0] > hwSize0[0] + 5, `拖五金横向手柄尺寸未增大：${hwSize0[0]} → ${hw2.size[0]}`)
  assert(hw2.customized === true, '五金拖动缩放后应标记 customized')
  assert(Math.abs((hw2.position[0] - hw2.size[0] / 2) - (hwPos0[0] - hwSize0[0] / 2)) < 1.5, '拖五金右侧手柄时左面应固定')
  log(`五金拖动缩放：${hw.name} 宽 ${Math.round(hwSize0[0])}→${Math.round(hw2.size[0])}mm，customized 标记 OK`)

  // ============================================================
  // 6. 手绘结构柜体：改宽自动按比例缩放笔触 + 打开工坊实时显示线长
  // ============================================================
  const drawnId = await st(page, () => window.__store.getState().commitDrawn({
    drawn: {
      mode: 'metal', width: 1200, height: 1800, depth: 450, postSize: 35, shelfDepth: 350,
      units: [{ id: 'u1', kind: 'upright', x1: 200, y1: 0, x2: 200, y2: 1700 }],
    },
  }))
  await page.waitForTimeout(700)
  assert(drawnId, '手绘结构柜体创建失败')
  let dr = await cabById(page, drawnId)
  const up0 = dr.hardware.find((h) => h.id.startsWith(`${drawnId}-drawn-`) && (h.type === 'floorUpright' || h.type === 'slottedUpright'))
  assert(up0 && dr.drawn, '手绘结构未生成立柱五金')
  await st(page, ([id]) => window.__store.getState().updateCabinet(id, { width: 1500 }), [drawnId])
  await page.waitForTimeout(620)
  dr = await cabById(page, drawnId)
  assert(dr.width === 1500 && dr.drawn.width === 1500, `手绘柜改宽后草图尺寸未同步：${dr.width}/${dr.drawn?.width}`)
  const up1 = dr.hardware.find((h) => h.id.startsWith(`${drawnId}-drawn-`) && (h.type === 'floorUpright' || h.type === 'slottedUpright'))
  assert(up1 && up1.position[0] > up0.position[0] + 30, `手绘柜改宽后五金应按比例移动：${up0.position[0]} → ${up1?.position[0]}`)
  // 6b 双击手绘成品五金 → 选中该五金（可调尺寸），不强制进入手绘工坊；工坊入口在属性面板
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(id); s.selectPart(null)
  }, [drawnId])
  await page.waitForTimeout(450)
  const dhw = page.locator(`#view2d-svg [data-part-id^="${drawnId}-drawn-"]`).first()
  assert(await dhw.count() >= 1, '手绘成品在正视图没有可双击的五金')
  const dhwBox = await dhw.boundingBox()
  assert(dhwBox && dhwBox.width > 2, '手绘五金过小无法双击')
  const dhwId = await dhw.getAttribute('data-part-id')
  await page.mouse.dblclick(dhwBox.x + dhwBox.width * 0.5, dhwBox.y + dhwBox.height * 0.5)
  await page.waitForTimeout(320)
  const dhwSel = await st(page, () => window.__store.getState().selection)
  assert(dhwSel && dhwSel.kind === 'hardware' && dhwSel.id === dhwId, '双击手绘成品五金应选中该五金：' + JSON.stringify(dhwSel))
  assert(await page.locator('[data-drawn-studio]').count() === 0, '双击手绘成品五金不应打开手绘工坊')
  assert(await page.locator('[data-edit-drawn]').count() === 1, '属性面板缺少「重新编辑手绘结构」入口')
  log('双击手绘成品五金 → 选中五金（不强制进手绘工坊），属性面板保留手绘工坊入口 OK')

  // 打开手绘工坊：实时笔迹显示 长 + 上/下（按画布真实 mm）
  await st(page, ([id]) => window.__store.getState().openDrawn(id), [drawnId])
  await page.waitForSelector('[data-drawn-studio]')
  await page.waitForTimeout(300)
  const dbox = await page.locator('[data-drawn-canvas]').boundingBox()
  assert(dbox, '手绘工坊画布未渲染')
  await page.mouse.move(dbox.x + dbox.width * 0.28, dbox.y + dbox.height * 0.45)
  await page.mouse.down()
  await page.mouse.move(dbox.x + dbox.width * 0.44, dbox.y + dbox.height * 0.452, { steps: 10 })
  await page.mouse.move(dbox.x + dbox.width * 0.62, dbox.y + dbox.height * 0.455, { steps: 12 })
  await page.waitForTimeout(160)
  const dl = (await page.locator('[data-drawn-live-len]').count()) > 0 ? await page.locator('[data-drawn-live-len]').first().textContent() : ''
  assert(dl.includes('长') && dl.includes('上') && dl.includes('下'), `手绘工坊实时标注缺少长度/上下：${dl}`)
  await page.mouse.up()
  await page.waitForTimeout(180)
  await page.locator('[data-drawn-cancel]').click()
  await page.waitForTimeout(280)
  log(`手绘柜改宽缩放：立柱 x ${Math.round(up0.position[0])}→${Math.round(up1.position[0])}mm；工坊实时「${dl.replace(/\s+/g, ' ').trim()}」OK`)

  // ============================================================
  // 7. 柜体形状改为自定义轮廓 → 双击打开异形编辑器 → 笔触实时显示线长与上下
  // ============================================================
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setTool('select'); s.setSelectScope('whole'); s.selectCabinet(id); s.selectPart(null)
  }, [regId])
  await page.waitForTimeout(500)
  // 双击柜体名称 → 快速编辑 → 改柜体类型为自定义轮廓
  const lbl7 = page.locator(`#view2d-svg [data-cabinet-label="${regId}"]`).first()
  const lbl7Box = await lbl7.boundingBox()
  assert(lbl7Box, '找不到柜体名称标签')
  await page.mouse.dblclick(lbl7Box.x + lbl7Box.width / 2, lbl7Box.y + lbl7Box.height / 2)
  await page.waitForSelector('[data-cabinet-quick]', { timeout: 3000 })
  await page.locator('[data-quick-shape]').selectOption('custom')
  await page.waitForTimeout(380)
  assert((await cabById(page, regId)).shape === 'custom', '快速编辑改柜体类型为自定义轮廓未生效')
  await page.locator('[data-quick-done]').click()
  await page.waitForTimeout(320)
  // 改形状后双击板件 → 仍是板件组件编辑（不会被异形编辑器劫持）
  reg1 = await cabById(page, regId)
  const regShelf = reg1.panels.find((p) => p.visible && p.kind !== 'back' && p.kind !== 'top' && p.kind !== 'bottom') ?? reg1.panels.find((p) => p.visible)
  const rg = page.locator(`#view2d-svg [data-part-id="${regShelf.id}"]`).first()
  let rb = await rg.boundingBox()
  assert(rb, '改形状后找不到柜体板件')
  await page.mouse.dblclick(rb.x + rb.width / 2, rb.y + rb.height / 2)
  await page.waitForSelector('[data-board-cut-editor]', { timeout: 3000 })
  assert(await page.locator('[data-outline-editor]').count() === 0, '双击板件不应被异形编辑器劫持')
  await page.locator('[data-bc-cancel]').click()
  await page.waitForTimeout(300)
  // 双击柜体名称 → 打开专属异形编辑器（方向选择）
  const lbl7b = page.locator(`#view2d-svg [data-cabinet-label="${regId}"]`).first()
  const lbl7bBox = await lbl7b.boundingBox()
  assert(lbl7bBox, '改形状后找不到柜体名称标签')
  await page.mouse.dblclick(lbl7bBox.x + lbl7bBox.width / 2, lbl7bBox.y + lbl7bBox.height / 2)
  await page.waitForSelector('[data-outline-editor]', { timeout: 3000 })
  assert(await page.locator('[data-outline-start]').count() === 1, '自定义轮廓柜体未进入方向选择')
  await page.locator('[data-outline-mode="front"]').click()
  await page.waitForTimeout(300)
  const oBox = await page.locator('[data-outline-svg]').boundingBox()
  assert(oBox, '异形编辑器画布未渲染')
  await page.mouse.move(oBox.x + oBox.width * 0.3, oBox.y + oBox.height * 0.55)
  await page.mouse.down()
  await page.mouse.move(oBox.x + oBox.width * 0.46, oBox.y + oBox.height * 0.56, { steps: 10 })
  await page.mouse.move(oBox.x + oBox.width * 0.68, oBox.y + oBox.height * 0.57, { steps: 12 })
  await page.waitForTimeout(160)
  const ol = (await page.locator('[data-outline-live-len]').count()) > 0 ? await page.locator('[data-outline-live-len]').first().textContent() : ''
  assert(ol.includes('长') && ol.includes('上') && ol.includes('下'), `异形笔触实时标注缺少长度/上下：${ol}`)
  await page.mouse.up()
  await page.waitForTimeout(200)
  await page.locator('[data-close-outline-editor]').click()
  await page.waitForTimeout(280)
  log(`自定义形状双击 → 异形编辑器方向选择 → 笔触实时「${ol.replace(/\s+/g, ' ').trim()}」OK`)

  assert(errors.length === 0, `页面出现错误：${JSON.stringify(errors.slice(0, 4))}`)
  log('ALL PASSED')
} finally {
  await browser.close()
}
