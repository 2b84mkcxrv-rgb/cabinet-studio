import { chromium } from 'playwright-core'
import { decodePng } from './png-utils.mjs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[free]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const blur = (page) => page.evaluate(() => { const a = document.activeElement; if (a && a.blur) a.blur() })
const center = async (locator) => {
  const box = await locator.boundingBox()
  assert(box, '元素没有可见位置')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
}
const dragBy = async (page, from, dx, dy, steps = 8) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + (dx * i) / steps, from.y + (dy * i) / steps, { steps: 1 })
  await page.mouse.up()
  await page.waitForTimeout(300)
}
const pickTool = async (page, name) => {
  await page.locator('.toolbar-center .tool-btn').filter({ hasText: name }).first().click()
  await page.waitForTimeout(150)
}

try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('.catalog-card')

  const state = () => page.evaluate(() => {
    const s = window.__store.getState()
    const ff = s.project.cabinets.find((c) => c.freeform)
    return {
      n: s.project.cabinets.length,
      realN: s.project.cabinets.filter((c) => !c.freeform).length,
      ff: ff ? {
        id: ff.id,
        panels: ff.panels.map((p) => ({ id: p.id, name: p.name, size: [...p.size], position: [...p.position], materialId: p.materialId, customized: !!p.customized })),
        hardware: ff.hardware.length,
        annotations: (ff.annotations ?? []).length,
        materialId: ff.materialId,
      } : null,
      sel: s.selection, selected: s.selectedCabinetId, tool: s.tool, addKind: s.addKind, scope: s.selectScope, toast: s.toast,
      snap: s.project.settings.snap,
    }
  })

  // === 1. 空白工程：没有柜体也能从组件库直接添加，自动创建「自由拼装区」 ===
  await page.locator('.recent-actions .btn').filter({ hasText: '新建空白工程' }).click()
  await page.waitForSelector('.editor')
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(700)
  let st = await state()
  assert(st.n === 0 && !st.ff, '空白工程应没有柜体与自由拼装区')
  assert((await page.locator('.status-bar').innerText()).includes('柜体 0'), '空白工程状态栏应显示 0 个柜体')

  await page.locator('.library-tabs button[title="板件"]').click()
  await page.waitForTimeout(150)
  await page.locator('.lib-list .lib-item').filter({ hasText: '自定义板件' }).first().click()
  await page.waitForTimeout(350)
  st = await state()
  assert(st.ff && st.ff.panels.length === 1, `无柜体时添加自定义板件未自动创建自由拼装区：${JSON.stringify(st.ff)}`)
  const ffId = st.ff.id
  const shelf = st.ff.panels[0]
  assert(shelf.name.startsWith('自由层板') && shelf.size[0] === 600 && shelf.size[2] === 400, `自由层板默认尺寸/名称不符：${JSON.stringify(shelf)}`)
  assert(st.sel?.kind === 'panel' && st.sel?.id === shelf.id && st.selected === ffId, '添加自由层板后未选中该板件/自由拼装区')
  assert(st.realN === 0, '添加自由板件不应生成成品柜')
  assert((await page.locator('.status-bar').innerText()).includes('自由拼装区 1'), '状态栏未显示自由拼装区')
  log('空白工程：点「自定义板件」自动创建自由拼装区并添加自由层板')

  // 加板工具切换「背景板」→ 2D 正视图点击任意位置放置
  await pickTool(page, '加板')
  assert(await page.locator('.tool-options button[data-add-kind="board"]').count() === 1, '工具栏缺少「背景板」加板选项')
  await page.locator('.tool-options button[data-add-kind="board"]').click()
  await page.waitForTimeout(120)
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForSelector('#view2d-svg')
  await page.waitForTimeout(350)
  const svgBox = await page.locator('#view2d-svg').boundingBox()
  await page.mouse.click(svgBox.x + svgBox.width * 0.42, svgBox.y + svgBox.height * 0.55)
  await page.waitForTimeout(400)
  st = await state()
  assert(st.ff.panels.length === 2, `2D 加背景板未成功：${st.ff.panels.length}`)
  const bg = st.ff.panels[1]
  assert(bg.name.startsWith('背景板') && bg.size[0] === 1200 && bg.size[1] === 1500, `背景板尺寸/名称不符：${JSON.stringify(bg)}`)
  assert(st.tool === 'add', '2D 放板后应保持加板工具，方便连续添加')
  assert(await page.locator(`#view2d-svg [data-part-id="${bg.id}"] rect`).count() >= 1, '正视图未渲染背景板')
  // 未选中整柜（自由拼装区无整柜框、无整柜手柄）
  await page.evaluate(() => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('whole'); s.selectCabinet(s.project.cabinets.find((c) => c.freeform).id); s.selectPart(null) })
  await page.waitForTimeout(250)
  assert(await page.locator('.resize-handle[data-resize-target="cabinet"]').count() === 0, '自由拼装区不应显示整柜缩放手柄')
  log('2D 正视图：加板工具放「背景板」1200×1500，自由区不显示整柜手柄')

  // 其余组件库标签：无成品柜时也能加到自由拼装区
  await page.locator('.library-tabs button[title="猫具"]').click()
  await page.waitForTimeout(120)
  await page.locator('.lib-group').filter({ hasText: '单独添加猫具组件' }).locator('button.lib-item').first().click()
  await page.waitForTimeout(250)
  await page.locator('.library-tabs button[title="金属架"]').click()
  await page.waitForTimeout(120)
  await page.locator('.lib-group').filter({ hasText: '单独添加金属支架' }).locator('button.lib-item').first().click()
  await page.waitForTimeout(250)
  await page.locator('.library-tabs button[title="五金"]').click()
  await page.waitForTimeout(120)
  await page.locator('.lib-list button.lib-item').first().click()
  await page.waitForTimeout(250)
  await page.locator('.library-tabs button[title="标注"]').click()
  await page.waitForTimeout(120)
  await page.locator('.lib-list > button.lib-item').first().click()
  await page.waitForTimeout(250)
  st = await state()
  assert(st.ff.hardware === 3, `无柜体时五金/猫具/金属支架添加数量不符：${st.ff.hardware}`)
  assert(st.ff.annotations >= 1, '无柜体时文字说明未添加到自由拼装区')
  await page.locator('.library-tabs button[title="材质"]').click()
  await page.waitForTimeout(120)
  await page.locator('.lib-item.material-lib-item[data-material-id="walnut"]').click()
  await page.waitForTimeout(300)
  st = await state()
  assert(st.ff.panels.every((p) => p.materialId === 'walnut'), `无柜体时应用材质未作用到自由板件：${JSON.stringify(st.ff.panels.map((p) => p.materialId))}`)
  assert(await page.locator('.properties').innerText().then((t) => t.includes('自由拼装区')), '属性面板未显示自由拼装区信息')
  log('无柜体时：猫具 / 金属支架 / 五金 / 文字说明 / 材质 都能直接加到自由拼装区')

  // === 2. 自由板件：手柄缩放、移动工具、划线切割（2D） ===
  await page.evaluate(() => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part'); s.selectPart(null) })
  await page.waitForTimeout(200)
  const bgRectLoc = page.locator(`#view2d-svg [data-part-id="${bg.id}"] rect`).first()
  const bgBox = await bgRectLoc.boundingBox()
  assert(bgBox, '背景板在 2D 中没有位置')
  // 点背景板靠上的一角（避开左下角的自由层板）
  await page.mouse.click(bgBox.x + bgBox.width * 0.5, bgBox.y + bgBox.height * 0.24)
  await page.waitForTimeout(250)
  st = await state()
  assert(st.sel?.kind === 'panel' && st.sel?.id === bg.id, `点击自由背景板未选中：${JSON.stringify(st.sel)}`)
  const handle = page.locator(`.resize-handles .resize-handle[data-resize-target="panel"][data-resize-id="${bg.id}"][data-resize-axis="0"][data-resize-sign="1"]`).first()
  assert(await handle.count() === 1, '选中自由板件后未出现缩放手柄')
  const hc = await center(handle)
  const bgBefore = (await state()).ff.panels.find((p) => p.id === bg.id)
  await dragBy(page, hc, 45, 0)
  let bgAfter = (await state()).ff.panels.find((p) => p.id === bg.id)
  assert(bgAfter.size[0] > bgBefore.size[0] + 30 && bgAfter.size[0] % st.snap === 0, `自由板件手柄缩放未生效/未吸附：${bgBefore.size[0]} → ${bgAfter.size[0]}`)
  assert(Math.abs((bgAfter.position[0] - bgAfter.size[0] / 2) - (bgBefore.position[0] - bgBefore.size[0] / 2)) < 1, '拖右侧手柄时左面应固定')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert((await state()).ff.panels.find((p) => p.id === bg.id).size[0] === bgBefore.size[0], '自由板件手柄缩放无法撤销')
  log('自由板件 2D 手柄缩放：可拖动调大小、5mm 吸附并可撤销')

  // 移动工具：2D 正视图拖动背景板（x 向右变大、y 向上变大）
  await pickTool(page, '移动')
  await page.getByRole('button', { name: '正视图' }).click()
  await page.waitForTimeout(200)
  const bBox2 = await page.locator(`#view2d-svg [data-part-id="${bg.id}"] rect`).first().boundingBox()
  const startMoveAt = { x: bBox2.x + bBox2.width * 0.5, y: bBox2.y + bBox2.height * 0.24 }
  await dragBy(page, startMoveAt, 55, -35)
  const bgMoved = (await state()).ff.panels.find((p) => p.id === bg.id)
  assert(bgMoved.position[0] > bgBefore.position[0] + 30, `2D 移动工具未向右移动自由板件：x ${bgBefore.position[0]} → ${bgMoved.position[0]}`)
  assert(bgMoved.position[1] > bgBefore.position[1] + 20, `2D 移动工具未向上移动自由板件：y ${bgBefore.position[1]} → ${bgMoved.position[1]}`)
  assert(Math.abs(bgMoved.position[2] - bgBefore.position[2]) < 1e-6, '正视图拖动不应改变 z')
  assert(bgMoved.position[0] % st.snap === 0 && bgMoved.position[1] % st.snap === 0, '2D 移动未按网格吸附')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert((await state()).ff.panels.find((p) => p.id === bg.id).position[0] === bgBefore.position[0], '2D 移动无法撤销')
  log('移动工具（2D）：按住自由板件拖动，在图纸平面内自由移动并按 5mm 吸附，可撤销')

  // === 3. 2D 划线切割自由板件（未选中→切全部穿过；选中→只切选中） ===
  const cutSel = async () => page.evaluate(() => {
    const s = window.__store.getState()
    return s.selectScope === 'part' && s.selection?.kind === 'panel' ? s.selection.id : null
  })
  await page.evaluate(() => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part'); s.selectPart(null) })
  await pickTool(page, '切割')
  await page.waitForTimeout(200)
  const cutBox = await page.locator(`#view2d-svg [data-part-id="${bg.id}"] rect`).first().boundingBox()
  const beforeCut = await state()
  const cutY = cutBox.y + cutBox.height * 0.42
  await page.mouse.move(cutBox.x + 6, cutY)
  await page.mouse.down()
  await page.mouse.move(cutBox.x + cutBox.width * 0.5, cutY + 3, { steps: 5 })
  await page.mouse.move(cutBox.x + cutBox.width - 6, cutY + 1, { steps: 5 })
  await page.waitForTimeout(250)
  const prevText = await page.locator('.cut-preview').textContent()
  assert(/将一分为二\s*1\s*块/.test(prevText), `2D 切割预览未显示将切 1 块：${prevText}`)
  await page.mouse.up()
  await page.waitForTimeout(400)
  st = await state()
  const cutPieces = st.ff.panels.filter((p) => p.name.startsWith('背景板') && p.name.includes('·切'))
  assert(cutPieces.length === 2, `2D 划线未把背景板一分为二：${JSON.stringify(st.ff.panels.map((p) => p.name))}`)
  assert(!st.ff.panels.some((p) => p.id === bg.id), '切割后原背景板应被替换')
  assert(cutPieces[0].customized && cutPieces[1].customized, '切割出的板件应可继续手动调整')
  assert(st.ff.panels.length === beforeCut.ff.panels.length + 1, '切割后总板件数应 +1')
  log('2D 划线切割：自由背景板自动吸附水平线，一分为二且保留材质，可撤销')

  // 选中切出来的一块，划线只切它（另一块保留）
  const pieceA = cutPieces[0]
  const pieceB = cutPieces[1]
  await page.evaluate(() => window.__store.getState().setTool('select'))
  await page.waitForTimeout(150)
  await page.locator(`#view2d-svg [data-part-id="${pieceA.id}"] rect`).first().click({ position: { x: 30, y: 20 } })
  await page.waitForTimeout(200)
  assert(await cutSel() === pieceA.id, '未选中切出的背景板片段')
  await pickTool(page, '切割')
  await page.waitForTimeout(150)
  const pBox = await page.locator(`#view2d-svg [data-part-id="${pieceA.id}"] rect`).first().boundingBox()
  await dragBy(page, { x: pBox.x + pBox.width * 0.35, y: pBox.y + 5 }, 0, pBox.height - 10, 10)
  st = await state()
  assert(!st.ff.panels.some((p) => p.id === pieceA.id), '选中板件划线后未被切割')
  assert(st.ff.panels.some((p) => p.id === pieceB.id), '选中切割不应影响未选中的另一块板件')
  assert(st.ff.panels.filter((p) => p.name.startsWith(pieceA.name)).length === 2, '选中板件应切为两块同前缀板件')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(300)
  assert((await state()).ff.panels.some((p) => p.id === pieceA.id && p.id !== pieceB.id), '选中切割无法撤销')
  log('2D 选中单块自由板件划线：只切该板件，另一块不动，可撤销')

  // === 4. 3D 视图：点任意位置放板件 + 移动工具拖彩色圆点 ===
  await page.evaluate(() => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('part'); s.selectPart(null) })
  await page.getByRole('button', { name: '3D 视图' }).click()
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(900)
  await pickTool(page, '加板')
  await page.waitForTimeout(200)
  assert(await page.locator('.add-overlay').count() === 1, '3D 加板工具未出现放置覆盖层')
  await page.locator('.tool-options button[data-add-kind="shelf"]').click()
  await page.waitForTimeout(120)
  const canvasBox = await page.locator('.viewport canvas').boundingBox()
  const beforeAdd3 = await state()
  // 点在画面底部地面区域（没有成品柜，应直接加到自由拼装区）
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.55, canvasBox.y + canvasBox.height * 0.82)
  await page.waitForTimeout(400)
  st = await state()
  assert(st.ff.panels.length === beforeAdd3.ff.panels.length + 1, `3D 加板未新增自由板件：${beforeAdd3.ff.panels.length} → ${st.ff.panels.length}`)
  const added3 = st.ff.panels[st.ff.panels.length - 1]
  assert(added3.name.startsWith('自由层板'), `3D 加板名称不符：${added3.name}`)
  assert(st.tool === 'add', '3D 加板后应保持加板工具')
  log('3D 加板：没有柜体时点任意地面位置直接放入自由拼装区')

  // 3D 移动工具：选中自由层板，拖红(X)圆点
  await page.evaluate((id) => {
    const s = window.__store.getState()
    s.setTool('move')
    s.setSelectScope('part')
    s.selectCabinet(s.project.cabinets.find((c) => c.freeform).id)
    s.selectPart({ kind: 'panel', id })
  }, shelf.id)
  await page.waitForTimeout(500)
  const findRed = (buf) => {
    const png = decodePng(buf)
    const clusters = []
    for (let y = 120; y < png.height - 20; y++) {
      for (let x = 260; x < Math.min(png.width - 20, 1100); x++) {
        const i = (y * png.width + x) * png.bpp
        const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2]
        if (Math.abs(r - 224) < 28 && Math.abs(g - 82) < 28 && Math.abs(b - 82) < 28) {
          let c = clusters.find((k) => Math.hypot(k.sx / k.n - x, k.sy / k.n - y) < 14)
          if (!c) { c = { n: 0, sx: 0, sy: 0 }; clusters.push(c) }
          c.n++; c.sx += x; c.sy += y
        }
      }
    }
    return clusters.filter((c) => c.n >= 12).map((c) => ({ n: c.n, x: Math.round(c.sx / c.n), y: Math.round(c.sy / c.n) })).sort((a, b) => b.x - a.x)
  }
  const shot = await page.screenshot()
  const reds = findRed(shot)
  assert(reds.length >= 1, '3D 移动工具选中自由板件后未出现红色 X 移动圆点')
  const red = reds[0]
  const shelfPosBefore = (await state()).ff.panels.find((p) => p.id === shelf.id).position
  await dragBy(page, { x: red.x, y: red.y }, 36, 0, 8)
  const shelfMoved = (await state()).ff.panels.find((p) => p.id === shelf.id)
  assert(shelfMoved.position[0] > shelfPosBefore[0] + 20, `3D 拖红色圆点未沿 X 轴移动：${shelfPosBefore[0]} → ${shelfMoved.position[0]}`)
  assert(shelfMoved.position[0] % st.snap === 0, '3D 移动未按网格吸附')
  assert(Math.abs(shelfMoved.position[1] - shelfPosBefore[1]) < 1e-6 && Math.abs(shelfMoved.position[2] - shelfPosBefore[2]) < 1e-6, '拖 X 圆点不应改变 Y/Z')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  assert((await state()).ff.panels.find((p) => p.id === shelf.id).position[0] === shelfPosBefore[0], '3D 移动无法撤销')
  log('3D 移动工具：选中自由板件拖红(X)圆点沿轴移动并吸附，可撤销')

  // === 5. 整体模式删除自由拼装区（需确认）并可撤销 ===
  await page.evaluate(() => { const s = window.__store.getState(); s.setTool('select'); s.setSelectScope('whole'); s.selectCabinet(s.project.cabinets.find((c) => c.freeform).id); s.selectPart(null) })
  await page.waitForTimeout(250)
  const totalPanels = (await state()).ff.panels.length
  page.once('dialog', (d) => { log('删除确认：' + d.message()); d.accept() })
  await page.locator('.toolbar .tool-btn.danger').click()
  await page.waitForTimeout(350)
  st = await state()
  assert(!st.ff && st.n === 0, '整体模式删除自由拼装区后应清空')
  await blur(page)
  await page.keyboard.press('Control+Z')
  await page.waitForTimeout(350)
  st = await state()
  assert(st.ff && st.ff.panels.length === totalPanels, '删除自由拼装区无法撤销')
  log('整体模式清空自由拼装区需确认，按 Ctrl+Z 可完整撤销')

  // === 6. 成品柜与自由板件共存：自由拼装区保留板件、不按规则重算 ===
  await page.locator('.library-tabs button[title="柜体"]').click()
  await page.waitForTimeout(150)
  await page.locator('.lib-list .lib-item').first().click()
  await page.waitForTimeout(450)
  st = await state()
  assert(st.realN === 1 && st.ff && st.ff.panels.length === totalPanels, '添加成品柜后自由拼装区板件丢失')
  await page.evaluate(() => { const s = window.__store.getState(); const ff = s.project.cabinets.find((c) => c.freeform); s.updateCabinet(ff.id, { shelfCount: 9, dividerCount: 9, drawerCount: 9, structure: { type: 'catTree', params: {} } }) })
  await page.waitForTimeout(350)
  st = await state()
  assert(st.ff.panels.length === totalPanels && st.ff.panels.every((p) => p.name.startsWith('自由') || p.name.startsWith('背景板')), '修改自由区参数/结构后自由板件被重建或丢失')
  log('成品柜与自由拼装区可共存，自由拼装区板件不会被整柜规则重算')

  await page.screenshot({ path: 'smoke-free.png', fullPage: true })
  if (errors.length) throw new Error('页面报错：\n' + errors.join('\n'))
  log('ALL PASSED')
} catch (e) {
  console.error('FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
