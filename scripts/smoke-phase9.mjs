import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[p9]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const st = (page, fn, arg) => page.evaluate(fn, arg)
const cabById = (page, id) => st(page, ([id]) => window.__store.getState().project?.cabinets.find((c) => c.id === id), [id])
const tab = async (page, name) => {
  await page.locator('.library-tabs button').filter({ hasText: name }).first().click()
  await page.waitForTimeout(240)
}
/** 读取组件库目标分块下拉里的「空余」分块尺寸（选项文字：分块 #n · W×H mm · 空余） */
const readEmptyBlocks = (page) => page.locator('[data-comp-block]').evaluate((e) => Array.from(e.options).slice(1).map((o) => ({ idx: Number(o.value), text: o.textContent ?? '' })))
  .then((opts) => opts.filter((o) => o.text.includes('空余')).map(({ idx, text }) => {
    const m = text.match(/(\d+)×(\d+) mm/)
    return { idx, w: Number(m[1]), h: Number(m[2]), text }
  }))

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
  // 1. 建立书柜（开放格：2 列 × 7 行 = 14 个分块），所有分块空余
  // ============================================================
  await page.locator('.catalog-card').filter({ hasText: '书柜' }).first().click()
  await page.waitForSelector('.editor')
  await page.waitForTimeout(1000)
  const regId = await st(page, () => {
    const s = window.__store.getState()
    const c = s.project.cabinets.find((x) => !x.freeform && !x.sketch && !x.drawn)
    s.updateCabinet(c.id, { shapeParams: { ...c.shapeParams, doorType: 'open' } })
    s.setView('front'); s.setTool('select'); s.setSelectScope('part'); s.selectCabinet(c.id); s.selectPart(null)
    return c.id
  })
  await page.waitForTimeout(600)
  let cab = await cabById(page, regId)
  assert(cab && cab.doors.length === 0, `书柜开放格应无默认门，实际 ${cab?.doors.length}`)
  if (await st(page, () => window.__store.getState().showDoors)) {
    await page.locator('.toolbar [title="隐藏门板"]').click()
    await page.waitForTimeout(250)
  }

  // ============================================================
  // 2. 组件库「门板」：左 / 右 / 上翻 / 下翻 / 玻璃 / 推拉 都可添加，按空余分块自动适配
  // ============================================================
  await tab(page, '门板')
  const doorBtns = await page.locator('[data-add-door]').evaluateAll((els) => els.map((e) => e.getAttribute('data-add-door')))
  assert(doorBtns.length === 7, `门板页应提供 7 种可添加门型，实际 ${doorBtns.length}：${doorBtns.join(',')}`)
  assert(await page.locator('[data-comp-block]').count() === 1, '门板页缺少目标分块选择器')
  const allOpts = await page.locator('[data-comp-block] option').count()
  assert(allOpts === 15, `书柜应有 14 个分块 + 自动选项，实际 ${allOpts}`)
  let empty = await readEmptyBlocks(page)
  assert(empty.length === 14, `书柜应有 14 个空余分块，实际 ${empty.length}`)
  const gap = cab.doorGap ?? 3
  const DT = cab.doorThickness || 18
  const backId = cab.panels.find((p) => p.kind === 'back').id
  // 新交互：点击组件按钮只进入「待放置」（不自动出现），再点柜内空格/格子才按该格大小放置
  // 书柜分块 2 列 × 7 行（从上到下、从左到右），用分块序号点击对应格子中心
  const placeBlock = async (idx) => {
    const box = await page.locator(`#view2d-svg [data-part-id="${backId}"] rect`).first().boundingBox()
    assert(box, '2D 背板不可见，无法点击分块')
    const col = idx % 2, row = Math.floor(idx / 2)
    await page.mouse.click(box.x + box.width * ((col + 0.5) / 2), box.y + box.height * ((row + 0.5) / 7))
    await page.waitForTimeout(520)
  }

  // 2.1 上翻门：先进入待放置（不自动出现），再点面积最大的空余分块放置并按该格适配
  const largest = empty.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]
  await page.locator('[data-add-door="up"]').click()
  await page.waitForTimeout(380)
  let st9 = await st(page, () => window.__store.getState())
  assert((await cabById(page, regId)).doors.length === 0, '点击上翻门后尚未点格子，不应自动出现门板')
  assert(st9.penPlace?.kind === 'door' && st9.penPlace?.pending === true && st9.selection === null, `上翻门点击后应处于待放置：${JSON.stringify(st9.penPlace)}/${JSON.stringify(st9.selection)}`)
  assert(st9.toast && st9.toast.includes('待放置'), `待放置提示异常：${st9.toast}`)
  await placeBlock(largest.idx)
  cab = await cabById(page, regId)
  const dUp = cab.doors[cab.doors.length - 1]
  assert(cab.doors.length === 1 && dUp, '点击上翻门未生成门板')
  assert(dUp.type === 'liftUp' && dUp.openDir === 'up' && dUp.customized === true, `上翻门类型/开向异常：${dUp.type}/${dUp.openDir}/${dUp.customized}`)
  assert(dUp.name.includes('上翻门'), `上翻门命名异常：${dUp.name}`)
  assert(Math.abs(dUp.size[0] - (largest.w - gap * 2)) <= 1.5 && Math.abs(dUp.size[1] - (largest.h - gap * 2)) <= 1.5,
    `上翻门尺寸应按最大分块 ${largest.w}×${largest.h} 适配：实际 ${dUp.size[0]}×${dUp.size[1]}`)
  assert(Math.abs(dUp.size[2] - DT) < 0.01, `门板厚度应=${DT}，实际 ${dUp.size[2]}`)
  assert(Math.abs(dUp.position[2] - (cab.depth + DT / 2 + gap)) < 0.01, `门板应外挂在柜前：z=${dUp.position[2]}`)
  const toastUp = await st(page, () => window.__store.getState().toast)
  assert(toastUp && toastUp.includes('上翻门') && toastUp.includes('按分块') && toastUp.includes('适配为'), `上翻门 toast 异常：${toastUp}`)
  log(`组件库添加门上翻门：点添加先待放置（不自动出现），点最大空余分块 ${largest.w}×${largest.h} 才生成并适配为 ${Math.round(dUp.size[0])}×${Math.round(dUp.size[1])}×${dUp.size[2]}mm、外挂 z=${dUp.position[2]} OK`)

  // 2.2 右开 / 下翻 / 玻璃左开 / 推拉 / 左开
  const more = [
    { btn: 'right', type: 'rightHinge', openDir: 'right', name: '右开平开门' },
    { btn: 'down', type: 'flipDown', openDir: 'down', name: '下翻门' },
    { btn: 'glass-left', type: 'leftHinge', openDir: 'left', name: '玻璃左开平开门', glass: true },
    { btn: 'slide', type: 'sliding', openDir: 'slide', name: '推拉门' },
    { btn: 'left', type: 'leftHinge', openDir: 'left', name: '左开平开门' },
  ]
  for (const m of more) {
    const before = (await cabById(page, regId)).doors.length
    const emptyNow = await readEmptyBlocks(page)
    assert(emptyNow.length > 0, `添加 ${m.btn} 前应有空余分块`)
    const tgt = emptyNow.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]
    await page.locator(`[data-add-door="${m.btn}"]`).click()
    await page.waitForTimeout(320)
    assert((await cabById(page, regId)).doors.length === before, `点击 ${m.btn} 后未点格子不应自动出现门板`)
    await placeBlock(tgt.idx)
    const c2 = await cabById(page, regId)
    assert(c2.doors.length === before + 1, `添加 ${m.btn} 后门数应 +1：${before} → ${c2.doors.length}`)
    const d = c2.doors[c2.doors.length - 1]
    assert(d.type === m.type && d.openDir === m.openDir, `${m.btn} 类型/开向异常：${d.type}/${d.openDir}`)
    assert(d.name.startsWith(m.name), `${m.btn} 命名应以「${m.name}」开头：${d.name}`)
    assert(!!d.glass === !!m.glass && d.materialId === (m.glass ? 'glass' : c2.materialId), `${m.btn} 玻璃材质异常：${d.glass}/${d.materialId}`)
    assert(d.size[0] <= c2.width && d.size[1] <= c2.height, `${m.btn} 门板尺寸应适配柜体：${d.size}`)
    assert(Math.abs(d.position[2] - (c2.depth + DT / 2 + gap)) < 0.01, `${m.btn} 未外挂在柜前`)
    if (m.btn === 'slide') assert(d.hingeCount === 0, `推拉门不应有铰链：${d.hingeCount}`)
    else assert(d.hingeCount >= 2, `${m.btn} 铰链数应≥2：${d.hingeCount}`)
    assert(await page.locator('[data-comp-block]').count() === 1, '添加后目标分块选择器不应消失')
  }
  cab = await cabById(page, regId)
  assert(cab.doors.length === 6, `应有 6 扇按分块添加的门，实际 ${cab.doors.length}`)
  empty = await readEmptyBlocks(page)
  assert(empty.length === 8, `加 6 扇门后应剩 8 个空余分块，实际 ${empty.length}`)
  log(`组件库添加门：右开 / 下翻 / 玻璃左开 / 推拉 / 左开 全部生成且按分块适配、门缝外挂一致（6 扇门 / 剩 8 空余分块）OK`)

  // ============================================================
  // 3. 组件库「抽屉」：按空余分块自动适配（面板 + 4 块箱体板件）
  // ============================================================
  await tab(page, '抽屉')
  assert(await page.locator('[data-add-drawer]').count() === 1, '抽屉页缺少「添加抽屉」按钮')
  assert(await page.locator('[data-comp-block]').count() === 1, '抽屉页缺少目标分块选择器')
  const emptyBeforeDrawer = await readEmptyBlocks(page)
  const drawerTarget = emptyBeforeDrawer.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]
  await page.locator('[data-add-drawer]').click()
  await page.waitForTimeout(380)
  st9 = await st(page, () => window.__store.getState())
  assert((await cabById(page, regId)).drawers.length === 0, '点击添加抽屉后尚未点格子，不应自动出现抽屉')
  assert(st9.penPlace?.kind === 'drawer' && st9.penPlace?.pending === true, `添加抽屉后应处于待放置：${JSON.stringify(st9.penPlace)}`)
  const hintDr = await page.locator('[data-pen-place-hint]').innerText()
  assert(hintDr.includes('待放置') && hintDr.includes('尚未加入柜体'), `待放置提示条异常：${hintDr}`)
  await placeBlock(drawerTarget.idx)
  cab = await cabById(page, regId)
  const dr = cab.drawers[cab.drawers.length - 1]
  assert(cab.drawers.length === 1 && dr && dr.customized === true, '点空格后未生成抽屉')
  const drPanels = cab.panels.filter((p) => p.groupId === dr.id)
  assert(drPanels.length === 4, `抽屉应生成 4 块箱体板件，实际 ${drPanels.length}`)
  const fits = emptyBeforeDrawer.some((b) => Math.abs(dr.size[0] - (b.w - gap * 2)) <= 1.5 && Math.abs(dr.size[1] - (b.h <= 620 ? b.h - gap * 2 : 260)) <= 1.5)
  assert(fits, `抽屉尺寸 ${Math.round(dr.size[0])}×${Math.round(dr.size[1])} 应适配某个空余分块：${JSON.stringify(emptyBeforeDrawer.map((b) => [b.w, b.h]))}`)
  const front = drPanels.find((p) => p.kind === 'drawerFront')
  assert(front && Math.abs(front.size[0] - dr.size[0]) < 0.01 && Math.abs(front.size[1] - dr.size[1]) < 0.01, '抽屉面板应等同抽屉宽高')
  assert(front.position[2] > cab.depth, `抽屉面板应位于柜前外侧：z=${front.position[2]}`)
  const sidePanels = drPanels.filter((p) => p.kind === 'drawerSide')
  assert(sidePanels.length === 2 && drPanels.some((p) => p.kind === 'drawerBottom'), '抽屉缺少左右侧板或底板')
  const toastDr = await st(page, () => window.__store.getState().toast)
  assert(toastDr && toastDr.includes('抽屉') && toastDr.includes('按分块') && toastDr.includes('适配为'), `抽屉 toast 异常：${toastDr}`)
  log(`组件库添加抽屉：点添加先待放置（不自动出现），点空余分块 ${drawerTarget.w}×${drawerTarget.h} 才适配为 ${Math.round(dr.size[0])}×${Math.round(dr.size[1])}×${Math.round(dr.size[2])}mm，生成面板+左右侧板+底板 4 件 OK`)

  // ============================================================
  // 4. 组件库「板件」→ 洞洞板：按分块适配、阵列真实圆孔、2D 显示孔
  // ============================================================
  await tab(page, '板件')
  assert(await page.locator('[data-add-pegboard]').count() === 1, '板件页缺少洞洞板添加按钮')
  const emptyBeforePeg = await readEmptyBlocks(page)
  assert(emptyBeforePeg.length === 7, `加 6 门 + 1 抽屉后应剩 7 个空余分块，实际 ${emptyBeforePeg.length}`)
  const pegBlock = emptyBeforePeg.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0]
  const panelsBeforePeg = (await cabById(page, regId)).panels.length
  await page.locator('[data-add-pegboard]').click()
  await page.waitForTimeout(380)
  assert((await cabById(page, regId)).panels.length === panelsBeforePeg, '点击洞洞板后尚未点格子，不应自动出现洞洞板')
  await placeBlock(pegBlock.idx)
  cab = await cabById(page, regId)
  const peg = cab.panels.find((p) => p.holes && p.holes.length > 0)
  assert(peg, '点空格后未生成带圆孔板件')
  assert(peg.kind === 'fixedShelf' && peg.customized === true, `洞洞板类型/标记异常：${peg.kind}/${peg.customized}`)
  assert(Math.abs(peg.size[0] - (pegBlock.w - 24)) <= 1.5 && Math.abs(peg.size[1] - (pegBlock.h - 24)) <= 1.5,
    `洞洞板应按最大空余分块 ${pegBlock.w}×${pegBlock.h} 收缩 24mm 适配：实际 ${peg.size[0]}×${peg.size[1]}`)
  assert(peg.size[2] <= 12, `洞洞板厚度应 ≤12mm：${peg.size[2]}`)
  assert(peg.extrudeAxis === 'z' && Math.abs(peg.extrudeLength - peg.size[2]) < 0.01, '洞洞板应为 z 向挤出真实厚度')
  assert(Math.abs(peg.position[2] - ((cab.backThickness || 9) + peg.size[2] / 2 + 2)) < 0.01, `洞洞板应挂装在背板前：z=${peg.position[2]}`)
  assert(peg.holes.length >= 20 && peg.holes.length <= 300, `洞洞板孔数应在 20~300：${peg.holes.length}`)
  let holeOk = true
  for (const h of peg.holes) {
    const cx = h.reduce((a, p) => a + p[0], 0) / h.length
    const cy = h.reduce((a, p) => a + p[1], 0) / h.length
    const r = Math.hypot(h[0][0] - cx, h[0][1] - cy)
    if (h.length !== 10 || r < 4.2 || r > 4.8 || Math.abs(cx) > peg.size[0] / 2 || Math.abs(cy) > peg.size[1] / 2) { holeOk = false; break }
  }
  assert(holeOk, '洞洞板圆孔应全部落在板内、半径≈4.5mm')
  assert(peg.shapePoints && peg.shapePoints.length === 4, '洞洞板缺少外形轮廓')
  const toastPeg = await st(page, () => window.__store.getState().toast)
  assert(toastPeg && toastPeg.includes('洞洞板'), `洞洞板 toast 异常：${toastPeg}`)
  const holePoly2D = await page.locator('#view2d-svg [data-part-hole]').count()
  assert(holePoly2D === peg.holes.length, `正视 2D 应绘制 ${peg.holes.length} 个孔，实际 ${holePoly2D}`)
  log(`组件库添加洞洞板：${peg.size[0]}×${peg.size[1]}×${peg.size[2]}mm、${peg.holes.length} 个 Ø9 真孔（孔距阵列）、背板前挂装、2D 绘制 ${holePoly2D} 个孔 OK`)

  // 4b 结构图也显示孔；切到 3D 渲染不报错
  await page.locator('.view-tabs button').filter({ hasText: '结构图' }).click()
  await page.waitForTimeout(450)
  const holePolyStruct = await page.locator('#view2d-svg [data-part-hole]').count()
  assert(holePolyStruct === peg.holes.length, `结构图应绘制 ${peg.holes.length} 个孔，实际 ${holePolyStruct}`)
  await page.locator('.view-tabs button').filter({ hasText: '3D 视图' }).click()
  await page.waitForTimeout(900)
  assert(await page.locator('canvas').count() >= 1, '3D 视图未渲染 canvas')
  await page.locator('.view-tabs button').filter({ hasText: '正视图' }).click()
  await page.waitForTimeout(450)
  assert(errors.length === 0, '3D 渲染洞洞板 / 抽屉 / 门板出现报错：' + errors.join(' | '))
  log('结构图显示洞洞孔、3D 视图渲染门板/抽屉/洞洞板无报错 OK')

  // ============================================================
  // 5. 手动选块：把门添加到指定分块（替换该块旧门/抽屉）
  // ============================================================
  await tab(page, '门板')
  const pickOpts = await page.locator('[data-comp-block] option').evaluateAll((els) => els.map((e) => ({ v: e.value, t: e.textContent ?? '' })))
  const targetOpt = pickOpts.find((o) => o.t.includes('已有门/抽屉'))
  assert(targetOpt, '下拉应列出已占用分块（添加将替换）：' + JSON.stringify(pickOpts.map((o) => o.t)))
  await page.locator('[data-comp-block]').selectOption(targetOpt.v)
  await page.waitForTimeout(150)
  const beforeSel = await cabById(page, regId)
  const selBlockIdx = Number(targetOpt.v)
  await page.locator('[data-add-door="glass-right"]').click()
  await page.waitForTimeout(360)
  assert((await cabById(page, regId)).doors.length === beforeSel.doors.length, '点击门型后尚未点格子不应自动出现门板')
  await placeBlock(selBlockIdx)
  const afterSel = await cabById(page, regId)
  const gDoor = afterSel.doors[afterSel.doors.length - 1]
  assert(gDoor.name.startsWith('玻璃右开平开门') && gDoor.type === 'rightHinge' && gDoor.glass === true, `指定分块添加玻璃右开门异常：${gDoor.name}/${gDoor.type}`)
  assert(afterSel.doors.length <= beforeSel.doors.length + 1, '指定分块添加门后门数异常')
  const selReset = await st(page, () => window.__store.getState().selection)
  assert(selReset && selReset.kind === 'door' && selReset.id === gDoor.id, '添加后应自动选中新门')
  log(`手动选择占用分块添加玻璃右开门：替换该块旧门并选中新门（门数 ${beforeSel.doors.length} → ${afterSel.doors.length}）OK`)

  // ============================================================
  // 6. 改柜体宽高重算：手动添加的门 / 抽屉 / 洞洞板不被清掉
  // ============================================================
  const snap = afterSel
  await st(page, ([id]) => window.__store.getState().updateCabinet(id, { width: 1500, height: 2300 }), [regId])
  await page.waitForTimeout(800)
  cab = await cabById(page, regId)
  assert(cab.width === 1500 && cab.height === 2300, `改宽高未生效：${cab.width}×${cab.height}`)
  const snapDoors = snap.doors.filter((d) => d.customized).length
  assert(cab.doors.filter((d) => d.customized).length === snapDoors, `重算后手动门应保留 ${snapDoors} 扇，实际 ${cab.doors.filter((d) => d.customized).length}`)
  for (const d of snap.doors.filter((x) => x.customized)) assert(cab.doors.some((x) => x.id === d.id), `重算后门「${d.name}」丢失`)
  if (snap.drawers.some((d) => d.id === dr.id)) {
    assert(cab.drawers.some((d) => d.id === dr.id), '重算后手动抽屉丢失')
    assert(cab.panels.filter((p) => p.groupId === dr.id).length === 4, '重算后抽屉箱体板件丢失')
  } else {
    assert(cab.drawers.length === snap.drawers.length, '重算后抽屉数量异常')
  }
  const peg2 = cab.panels.find((p) => p.id === peg.id)
  assert(peg2 && peg2.holes && peg2.holes.length === peg.holes.length, '重算后洞洞板丢失或孔丢失')
  log(`改柜宽 1500 / 高 2300 重算后：${snapDoors} 扇手动门 + 抽屉（${snap.drawers.length} 只）及箱体板 + ${peg.holes.length} 孔洞洞板全部保留 OK`)

  // ============================================================
  // 7. 自由拼装区：不显示门/抽屉/洞洞板添加项并给出提示，不崩溃
  // ============================================================
  const ffId = await st(page, () => window.__store.getState().ensureFreeform())
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setTool('select'); s.selectCabinet(id); s.selectPart(null)
  }, [ffId])
  await page.waitForTimeout(450)
  const ffBefore = await cabById(page, ffId)
  await tab(page, '门板')
  assert(await page.locator('[data-add-door]').count() === 0, '自由拼装区不应显示单扇门添加按钮')
  const ffHint = await page.locator('.library-content .lib-hint').first().textContent()
  assert(ffHint.includes('自由拼装区'), `自由拼装区门板提示异常：${ffHint}`)
  await tab(page, '板件')
  assert(await page.locator('[data-add-pegboard]').isDisabled(), '自由拼装区洞洞板按钮应禁用')
  await st(page, ([id]) => window.__store.getState().addDoor(id, { openDir: 'up' }), [ffId])
  await page.waitForTimeout(250)
  const ffToast = await st(page, () => window.__store.getState().toast)
  assert(ffToast && ffToast.includes('自由拼装区'), `自由拼装区 addDoor 提示异常：${ffToast}`)
  const ffAfter = await cabById(page, ffId)
  assert(ffAfter.doors.length === ffBefore.doors.length, '自由拼装区 addDoor 不应新增门')
  log('自由拼装区：门/洞洞板按钮隐藏并给出提示，程序调用 addDoor 只提示不新增、不崩溃 OK')

  // ============================================================
  // 8. 板件编辑「全部保留」：把一块整体板按笔触分成两块独立板件
  // ============================================================
  await st(page, ([id]) => {
    const s = window.__store.getState()
    s.setView('front'); s.setSelectScope('part'); s.setTool('select'); s.selectCabinet(id); s.selectPart(null)
  }, [regId])
  await page.waitForTimeout(400)
  cab = await cabById(page, regId)
  const shelf = cab.panels.find((p) => ['fixedShelf', 'adjustableShelf'].includes(p.kind) && p.visible && !p.shapePoints && !p.holes)
  assert(shelf, '书柜未找到可用于分块的普通层板')
  const panelsBefore = cab.panels.length
  await st(page, ([cid, pid]) => window.__store.getState().openBoardCut(cid, pid), [regId, shelf.id])
  await page.waitForSelector('[data-board-cut-editor]', { timeout: 3000 })
  await page.waitForTimeout(250)
  const boardBox = await page.locator('[data-bc-canvas] .bc-board').first().boundingBox()
  assert(boardBox && boardBox.width > 60, '板件编辑画布未绘制板件轮廓')
  // 横贯板件整宽画一笔直线（从板外左侧拖到板外右侧，确保线贯穿左右板边）
  await page.mouse.move(boardBox.x - 14, boardBox.y + boardBox.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(boardBox.x + boardBox.width * 0.35, boardBox.y + boardBox.height * 0.508, { steps: 8 })
  await page.mouse.move(boardBox.x + boardBox.width * 0.7, boardBox.y + boardBox.height * 0.515, { steps: 8 })
  await page.mouse.move(boardBox.x + boardBox.width + 14, boardBox.y + boardBox.height * 0.52, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  const recKind = await page.locator('[data-bc-result]').getAttribute('data-bc-rec')
  const pieceRows = await page.locator('[data-bc-piece-row]').count()
  const recText = await page.locator('[data-bc-result]').textContent()
  assert(pieceRows === 2, `贯穿直线应识别为 2 块，实际 ${pieceRows} 块（${recKind}：${recText}）`)
  assert(recKind === 'line', `应识别为标准直线，实际 ${recKind}`)
  const keepDefault = await page.locator('[data-bc-keep]').evaluateAll((els) => els.map((e) => e.checked))
  await page.locator('[data-bc-keep-all]').click()
  await page.waitForTimeout(150)
  const keepAll = await page.locator('[data-bc-keep]').evaluateAll((els) => els.map((e) => e.checked))
  assert(keepAll.length === 2 && keepAll.every(Boolean), `点击「全部保留」后应两块都勾选：${keepAll}`)
  const applyText = await page.locator('[data-bc-apply]').textContent()
  assert(applyText.includes('保留 2 块'), `应用按钮应显示「保留 2 块」：${applyText}`)
  await page.locator('[data-bc-apply]').click()
  await page.waitForTimeout(550)
  assert(await page.locator('[data-board-cut-editor]').count() === 0, '应用分块后板件编辑弹窗未关闭')
  const cabCut = await cabById(page, regId)
  assert(cabCut.panels.length === panelsBefore + 1, `全部保留后应多出 1 块独立板件：${panelsBefore} → ${cabCut.panels.length}`)
  assert(!cabCut.panels.some((p) => p.id === shelf.id), '原整合板件应被替换为分块')
  const toastCut = await st(page, () => window.__store.getState().toast)
  assert(toastCut && toastCut.includes('全部保留') && toastCut.includes('保留 2/2 块'), `全部保留 toast 异常：${toastCut}`)
  const cutSel = await st(page, () => window.__store.getState().selection)
  assert(cutSel && cutSel.kind === 'panel', '应用分块后应选中保留的首块板件')
  log(`板件编辑「全部保留」：默认勾选 ${JSON.stringify(keepDefault)} → 全部保留 ${JSON.stringify(keepAll)}、应用后原层板替换为 2 块独立板件（总板件 ${panelsBefore}→${cabCut.panels.length}）OK`)

  assert(errors.length === 0, '存在页面/控制台错误：' + errors.join(' | '))
  console.log('[p9] ALL PASSED')
} catch (e) {
  console.error('[p9] FAILED:', e.message)
  if (errors.length) console.error('[p9] errors:', errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
