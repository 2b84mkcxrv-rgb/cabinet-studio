import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[outline]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const readState = (page, cabName) => page.evaluate((name) => {
  const s = window.__store.getState()
  const p = s.project
  const cab = (p?.cabinets ?? []).find((c) => !c.freeform && (!name || c.name === name)) ?? (p?.cabinets ?? []).find((c) => !c.freeform)
  return {
    toast: s.toast,
    outlineOpen: s.outlineOpen,
    view: s.view,
    cabinet: cab ? {
      id: cab.id, name: cab.name, shape: cab.shape,
      outline: cab.outline, contour: cab.contour ?? null,
      manualNotes: cab.manualNotes ?? [],
      panels: cab.panels.map((x) => ({ id: x.id, kind: x.kind, shape: x.shape, hasShapePoints: !!x.shapePoints?.length, extrudeAxis: x.extrudeAxis ?? null, extrudeLength: x.extrudeLength ?? null, arcInfo: x.arcInfo ?? null, manualNote: x.manualNote ?? null })),
      doors: cab.doors.map((d) => ({ id: d.id, name: d.name, hasShapePoints: !!d.shapePoints?.length, extrudeAxis: d.extrudeAxis ?? null, curved: !!d.curved, hingeCount: d.hingeCount ?? null, type: d.type })),
    } : null,
  }
}, cabName)

const vcount = (page) => page.locator('[data-outline-editor] [data-vertex-index]').count()
const statusText = (page) => page.locator('.ol-status').innerText()
const issueText = async (page) => ((await page.locator('.ol-issues').count()) ? (await page.locator('.ol-issues').innerText()).replace(/\s+/g, ' ') : '')
const expectValid = async (page, msg) => { if (await page.locator('[data-issue-count="0"]').count() !== 1) throw new Error(msg + '：' + await issueText(page)) }

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  if (await page.locator('.editor').count()) {
    await page.locator('[title="返回首页"]').click()
    await page.waitForSelector('.catalog-card')
  }
  await page.getByRole('button', { name: '新建工程' }).first().click()
  await page.waitForSelector('.library')
  await page.waitForSelector('.viewport canvas')
  await page.waitForTimeout(400)

  // === 1. 新建工程后添加一个衣柜柜体 ===
  await page.locator('.library-tabs button[title="柜体"]').click()
  await page.waitForTimeout(150)
  await page.locator('.lib-item').filter({ hasText: '衣柜' }).first().click()
  await page.waitForTimeout(700)
  let st = await readState(page)
  assert(st.cabinet, '未创建柜体')
  const cabName = st.cabinet.name
  assert(await page.locator('[data-open-outline]').count() === 1, '工具栏缺少「异形轮廓」入口')
  log('工程就绪：', cabName, '初始形状', st.cabinet.shape)

  // === 2. 打开异形轮廓编辑器 ===
  await page.locator('[data-open-outline]').click()
  await page.waitForSelector('[data-outline-editor]')
  await page.waitForTimeout(250)
  assert(await page.locator('[data-outline-svg]').count() === 1, '缺少轮廓画布')
  await expectValid(page, '初始轮廓应无校验错误')
  const initN = await vcount(page)
  assert(initN === 4, `初始矩形轮廓应有 4 个节点，实际 ${initN}`)
  log('轮廓编辑器已打开，初始节点', initN)

  // === 3. 24 个形状模板 ===
  const expectedPresets = {
    'rect': 4, 'concave-front': 8, 'concave-back': 8, 'concave-left': 8, 'concave-right': 8, 'irregular-concave': 7,
    'bevel-left': 5, 'bevel-right': 5, 'bevel-both': 6, 'bevel-multi': 6,
    'trap-narrow': 4, 'trap-wide': 4, 'trap-asym': 4,
    'arc-convex': 4, 'arc-concave': 4, 'arc-semi': 4, 'arc-quarter': 3, 'arc-multi': 5, 'arc-line': 5,
    'poly-5': 5, 'poly-6': 6, 'poly-8': 8, 'poly-irregular': 7, 'irregular': 6,
  }
  const curvePresets = ['arc-convex', 'arc-concave', 'arc-semi', 'arc-quarter', 'arc-multi', 'arc-line']
  for (const [id, n] of Object.entries(expectedPresets)) {
    const btn = page.locator(`[data-preset="${id}"]`)
    assert(await btn.count() === 1, `缺少模板 ${id}`)
    await btn.click()
    await page.waitForTimeout(70)
    const cnt = await vcount(page)
    assert(cnt === n, `模板 ${id} 节点数应为 ${n}，实际 ${cnt}`)
    await expectValid(page, `模板 ${id} 校验未通过`)
    if (curvePresets.includes(id)) {
      const curved = await page.locator('.ol-edge-btn i.curved').count()
      assert(curved >= 1, `模板 ${id} 应至少含 1 条曲线边`)
      const metricsText = await page.locator('.ol-metrics').innerText()
      assert(/曲线边\s*[1-9]/.test(metricsText.replace(/\n/g, ' ')), `模板 ${id} 指标未统计曲线边：${metricsText}`)
    }
  }
  log('24 个形状模板全部通过（节点数 / 校验 / 曲线边）')

  // 自定义多边形边数
  await page.locator('[data-poly-sides]').fill('10')
  await page.locator('[data-preset-polygon]').click()
  await page.waitForTimeout(100)
  assert(await vcount(page) === 10, '自定义 10 边形生成失败')
  await expectValid(page, '10 边形校验失败')
  log('自定义 10 边形生成成功')

  // 凹形模板的凹角标记、指标与凹角连接板提示
  await page.locator('[data-preset="concave-front"]').click()
  await page.waitForTimeout(100)
  assert(await page.locator('.ol-reflex').count() >= 2, '凹形模板应显示凹角标记')
  const concaveMetrics = await page.locator('.ol-metrics').innerText()
  assert(/凹角\s*2/.test(concaveMetrics.replace(/\n/g, ' ')), `凹形凹角统计异常：${concaveMetrics}`)
  log('凹形模板：凹角 2 个，指标面板正常')

  // === 4. 从零自由绘制 ===
  await page.locator('[data-ol-tool="draw"]').click()
  await page.waitForTimeout(100)
  assert(await vcount(page) === 0, '从零绘制应清空节点')
  assert((await statusText(page)).includes('从零绘制'), '从零绘制提示缺失')
  const box = await page.locator('[data-outline-svg]').boundingBox()
  assert(box && box.width > 300 && box.height > 200, '轮廓画布尺寸异常')
  const P = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy]
  const pts = [[0.30, 0.27], [0.72, 0.22], [0.86, 0.52], [0.60, 0.80], [0.20, 0.66]]
  for (const [fx, fy] of pts) {
    const [x, y] = P(fx, fy)
    await page.mouse.click(x, y)
    await page.waitForTimeout(80)
  }
  assert(await vcount(page) === 5, `自由绘制 5 点后节点数应为 5，实际 ${await vcount(page)}`)
  await page.locator('.ol-modal [data-close-outline]').click()
  await page.waitForTimeout(100)
  await expectValid(page, '自由绘制闭合后校验失败')
  assert(await vcount(page) === 5, '闭合后节点数应保持 5')
  log('从零绘制 5 节点多边形并闭合成功')

  // === 5. 拖动节点 ===
  await page.locator('[data-vertex-index="0"]').click()
  await page.waitForSelector('[data-node-editor]')
  const beforeX = Number(await page.locator('[data-node-x]').inputValue())
  const vbox = await page.locator('[data-vertex-index="0"]').boundingBox()
  await page.mouse.move(vbox.x + vbox.width / 2, vbox.y + vbox.height / 2)
  await page.mouse.down()
  await page.mouse.move(vbox.x + vbox.width / 2 - 30, vbox.y + vbox.height / 2 - 24, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(120)
  const afterX = Number(await page.locator('[data-node-x]').inputValue())
  assert(afterX !== beforeX, `拖动节点后 X 坐标未变化（${beforeX} → ${afterX}）`)
  assert((await statusText(page)).length > 0, '状态栏为空')
  await expectValid(page, '拖动节点后轮廓非法（可能自相交）')
  log(`拖动节点成功：P1 X ${beforeX} → ${afterX}（网格吸附）`)

  // === 6. 加点 / 删点 ===
  const nBeforeInsert = await vcount(page)
  await page.locator('[data-insert-mid]').click()
  await page.waitForTimeout(100)
  assert(await vcount(page) === nBeforeInsert + 1, '边中点插点失败')
  await expectValid(page, '插点后校验失败')
  await page.locator('[data-del-vertex]').click()
  await page.waitForTimeout(100)
  assert(await vcount(page) === nBeforeInsert, '删除节点失败')
  log('边中点插点 / 删除节点成功')

  // 画布上点击边插入节点（加点工具）
  await page.locator('[data-ol-tool="add"]').click()
  await page.waitForTimeout(80)
  const midBox = await page.locator('[data-insert-edge="1"]').boundingBox()
  await page.mouse.click(midBox.x + midBox.width / 2, midBox.y + midBox.height / 2)
  await page.waitForTimeout(120)
  assert(await vcount(page) === nBeforeInsert + 1, `加点工具点击边后节点数应为 ${nBeforeInsert + 1}，实际 ${await vcount(page)}`)
  await page.locator('[data-del-vertex]').click()
  await page.waitForTimeout(100)
  await page.locator('[data-ol-tool="select"]').click()
  log('加点工具在边上点击插入节点成功')

  // === 7. 节点属性：坐标 / 内角 ===
  await page.locator('[data-node-index="0"]').click()
  await page.waitForSelector('[data-node-editor]')
  await page.locator('[data-node-x]').fill('120')
  await page.waitForTimeout(80)
  assert(Math.abs(Number(await page.locator('[data-node-x]').inputValue()) - 120) < 0.5, '节点 X 坐标修改未生效')
  const nodeListText = await page.locator('.ol-node-list').innerText()
  assert(nodeListText.includes('120'), '节点列表未同步 X 坐标')
  await page.locator('[data-node-z]').fill('-300')
  await page.waitForTimeout(80)
  assert(Math.abs(Number(await page.locator('[data-node-z]').inputValue()) + 300) < 0.5, '节点 Z 坐标修改未生效')
  await page.locator('[data-node-angle]').fill('100')
  await page.waitForTimeout(80)
  log('节点坐标 X/Z 与内角修改生效')

  // 重置，清理节点编辑带来的形状变化
  await page.locator('[data-reset-outline]').click()
  await page.waitForTimeout(150)
  assert(await vcount(page) === 4, '重置后应恢复柜体当前轮廓（4 节点）')

  // === 8. 边参数编辑 ===
  await page.locator('[data-edge-row="0"]').click()
  await page.waitForSelector('[data-edge-editor="0"]')
  const angleVal = async () => Number(await page.locator('[data-edge-angle]').inputValue())
  const lenVal = async () => Number(await page.locator('[data-edge-length]').inputValue())
  // 水平 / 垂直
  await page.locator('[data-edge-horizontal]').click()
  await page.waitForTimeout(80)
  assert(Math.abs((await angleVal()) % 180) < 0.01 || Math.abs(Math.abs((await angleVal()) % 180) - 180) < 0.01, `设为水平后角度异常：${await angleVal()}`)
  await page.locator('[data-edge-vertical]').click()
  await page.waitForTimeout(80)
  assert(Math.abs((await angleVal()) % 180 - 90) < 0.01, `设为垂直后角度异常：${await angleVal()}`)
  // 垂直上一边
  await page.locator('[data-edge-perp]').click()
  await page.waitForTimeout(80)
  const perpAngle = await angleVal()
  assert(Number.isFinite(perpAngle), '垂直上一边失败')
  // 边长
  await page.locator('[data-edge-length]').fill('300')
  await page.waitForTimeout(80)
  assert(Math.abs((await lenVal()) - 300) < 0.2, `修改边长失败：${await lenVal()}`)
  // 方向角
  await page.locator('[data-edge-angle]').fill('45')
  await page.waitForTimeout(80)
  assert(Math.abs((await angleVal()) - 45) < 0.2, `修改方向角失败：${await angleVal()}`)
  log(`边操作：水平 / 垂直 / 垂直上一边 / 边长 300 / 角度 45 均生效`)

  // 斜边（直线）
  await page.locator('[data-edge-line]').click()
  await page.waitForTimeout(60)
  assert(await page.locator('[data-edge-type]').inputValue() === 'line', '设为直线失败')
  // 设为圆弧 + 弧高 + 半径信息
  await page.locator('[data-edge-arc]').click()
  await page.waitForTimeout(80)
  assert(await page.locator('[data-edge-type]').inputValue() === 'arc', '设为圆弧失败')
  await page.locator('[data-edge-bulge]').fill('35')
  await page.waitForTimeout(80)
  const radiusInfo = await page.locator('[data-edge-radius]').innerText()
  assert(/半径\s*\d+\s*mm/.test(radiusInfo) && /圆心角/.test(radiusInfo) && /弧长/.test(radiusInfo), `圆弧信息缺失：${radiusInfo}`)
  await expectValid(page, '圆弧边导致轮廓非法')
  const arcLen = await lenVal()
  assert(arcLen > 300, `圆弧边长应大于弦长 300，实际 ${arcLen}`)
  log('圆弧边：弧高 35mm，', radiusInfo.replace(/\s+/g, ' '), '真实边长', arcLen)
  // 曲线
  await page.locator('[data-edge-type]').selectOption('curve')
  await page.waitForTimeout(80)
  assert(await page.locator('[data-edge-ctrl-x]').count() === 1 && await page.locator('[data-edge-ctrl-z]').count() === 1, '切换为曲线后缺少控制点输入')
  await page.locator('[data-edge-ctrl-x]').fill('20')
  await page.locator('[data-edge-ctrl-z]').fill('30')
  await page.waitForTimeout(80)
  await expectValid(page, '曲线边导致轮廓非法')
  // 边列表显示曲线标记
  assert(await page.locator('.ol-edge-btn i.curved').count() >= 1, '边列表未标记曲线边')
  // 恢复直线
  await page.locator('[data-edge-type]').selectOption('line')
  await page.waitForTimeout(80)
  assert(await page.locator('[data-edge-bulge]').count() === 0 && await page.locator('[data-edge-ctrl-x]').count() === 0, '恢复直线后仍显示曲线参数')
  log('曲线边（控制点偏移）与恢复直线成功')

  // === 9. 校验：自相交 ===
  await page.locator('[data-ol-tool="draw"]').click()
  await page.waitForTimeout(80)
  for (const [fx, fy] of [[0.25, 0.25], [0.75, 0.75], [0.75, 0.25], [0.25, 0.75]]) {
    const [x, y] = P(fx, fy)
    await page.mouse.click(x, y)
    await page.waitForTimeout(70)
  }
  await page.locator('.ol-modal [data-close-outline]').click()
  await page.waitForTimeout(120)
  if (await page.locator('[data-issue="selfIntersect"]').count() < 1) throw new Error('自相交未检出：' + await issueText(page))
  await page.locator('[data-apply-outline]').click()
  await page.waitForTimeout(150)
  assert(await page.locator('[data-outline-editor]').count() === 1, '存在校验错误时不应应用并关闭')
  assert((await statusText(page)).includes('无法应用'), `应用被阻止提示缺失：${await statusText(page)}`)
  const stAfterBad = await readState(page, cabName)
  assert(stAfterBad.cabinet.shape !== 'custom' || !stAfterBad.cabinet.contour, '非法轮廓不应写入柜体')
  log('自相交检查生效，非法轮廓被阻止应用')

  // === 10. 校验：重复节点 / 零边 ===
  await page.locator('[data-preset="rect"]').click()
  await page.waitForTimeout(100)
  await page.locator('[data-node-index="2"]').click()
  await page.locator('[data-node-x]').fill('0')
  await page.locator('[data-node-z]').fill('0')
  await page.waitForTimeout(120)
  if (await page.locator('[data-issue="duplicate"]').count() < 1) throw new Error('重复节点未检出：' + await issueText(page))
  log('重复节点检查生效：', (await page.locator('[data-issue="duplicate"]').first().innerText()).replace(/\s+/g, ' '))
  await page.locator('[data-node-index="1"]').click()
  await page.locator('[data-node-x]').fill('0')
  await page.locator('[data-node-z]').fill('0')
  await page.waitForTimeout(120)
  if (await page.locator('[data-issue="zeroEdge"]').count() < 1) throw new Error('零长度无效边未检出：' + await issueText(page))
  log('零长度边检查生效：', (await page.locator('[data-issue="zeroEdge"]').first().innerText()).replace(/\s+/g, ' '))
  // 非法轮廓不可应用
  await page.locator('[data-apply-outline]').click()
  await page.waitForTimeout(150)
  assert(await page.locator('[data-outline-editor]').count() === 1, '存在重复节点时不应应用')

  // 重置回柜体当前轮廓
  await page.locator('[data-reset-outline]').click()
  await page.waitForTimeout(150)
  await expectValid(page, '重置后校验应通过')

  // === 11. 吸附开关 ===
  assert(await page.locator('.ol-hint').innerText() === '拖动/绘制按网格步长吸附', '默认应为网格吸附提示')
  await page.locator('[data-snap-grid]').uncheck()
  await page.waitForTimeout(60)
  assert((await page.locator('.ol-hint').innerText()).includes('角度步长吸附'), '关闭网格后应切换为角度吸附提示')
  await page.locator('[data-snap-angle]').uncheck()
  await page.waitForTimeout(60)
  assert((await page.locator('.ol-hint').innerText()).includes('完全自由绘制'), '关闭全部吸附后应提示完全自由绘制')
  await page.locator('[data-snap-grid]').check()
  await page.locator('[data-snap-angle]').check()
  await page.locator('[data-snap-grid-step]').fill('25')
  await page.locator('[data-snap-angle-step]').fill('30')
  await page.waitForTimeout(60)
  assert((await page.locator('.ol-hint').innerText()).includes('网格步长吸附'), '重新开启网格吸附失败')
  log('网格吸附 / 角度吸附 / 自由绘制切换正常')

  // === 12. 应用弧形轮廓到柜体 ===
  await page.locator('[data-preset="arc-convex"]').click()
  await page.waitForTimeout(120)
  await expectValid(page, '弧形模板校验失败')
  await page.locator('[data-apply-outline]').click()
  await page.waitForTimeout(900)
  assert(await page.locator('[data-outline-editor]').count() === 0, '应用后编辑器应关闭')

  let st2 = await readState(page, cabName)
  assert(st2.cabinet.shape === 'custom', `应用后 shape 应为 custom，实际 ${st2.cabinet.shape}`)
  assert(st2.cabinet.outline.length === 4, `应用后轮廓节点数应为 4，实际 ${st2.cabinet.outline.length}`)
  assert(st2.cabinet.contour && st2.cabinet.contour.segs.some((s) => s.type === 'arc'), '柜体未保存圆弧边参数 contour.segs')
  const arcPanels = st2.cabinet.panels.filter((p) => p.kind === 'arcPanel')
  assert(arcPanels.length >= 1, '弧形边未生成弧形立板（arcPanel）')
  assert(arcPanels.some((p) => p.hasShapePoints && p.arcInfo && p.arcInfo.arcLength > p.arcInfo.chord), `弧形立板缺少真实弧形轮廓或弧长参数：${JSON.stringify(arcPanels.map((p) => p.arcInfo))}`)
  const curvedDoors = st2.cabinet.doors.filter((d) => d.hasShapePoints && d.curved)
  assert(curvedDoors.length >= 1, '弧形柜未生成异形弧形门板（shapePoints）')
  assert(curvedDoors.some((d) => d.extrudeAxis === 'y' && d.hingeCount >= 1), '弧形门板缺少挤出轴 / 铰链数量')
  assert(st2.cabinet.manualNotes.length >= 1, '异形柜应输出需人工调整的零件提示 manualNotes')
  log(`应用弧形轮廓成功：弧形立板 ${arcPanels.length} 块，异形门板 ${curvedDoors.length} 扇，人工提示 ${st2.cabinet.manualNotes.length} 条`)
  log('  人工提示示例：', st2.cabinet.manualNotes[0].name, '·', st2.cabinet.manualNotes[0].reason.slice(0, 48))

  // 2D 视图与属性面板
  await page.locator('.view-tabs button').filter({ hasText: '俯视图' }).click()
  await page.waitForTimeout(400)
  assert(await page.locator('.viewport svg').count() >= 1, '俯视图未渲染')
  const topPolygons = await page.locator('.viewport svg polygon').count()
  assert(topPolygons >= 2, `俯视图应使用真实多边形绘制异形板件（当前 polygon ${topPolygons} 个）`)
  await page.locator('.view-tabs button').filter({ hasText: '轮廓图' }).click()
  await page.waitForTimeout(400)
  assert(await page.locator('.viewport .outline-vertex').count() === 4, '轮廓图节点数异常')
  const outlineHint = await page.locator('.viewport').innerText()
  assert(outlineHint.includes('曲线边'), '轮廓图未提示曲线边')
  await page.locator('.view-tabs button').filter({ hasText: '3D 视图' }).click()
  await page.waitForTimeout(600)
  assert(await page.locator('.viewport canvas').count() === 1, '3D 视图未渲染')
  log('2D 俯视图（真实多边形）/ 轮廓图（曲线提示）/ 3D 视图渲染正常')

  // 属性面板：异形参数 + 人工调整提示
  await page.locator('.prop-section-head').filter({ hasText: '异形参数' }).click()
  await page.waitForTimeout(150)
  assert(await page.locator('[data-open-outline-from-panel]').count() === 1, '属性面板缺少打开异形轮廓编辑器按钮')
  assert(await page.locator('[data-manual-notes]').count() === 1, '属性面板未展示需人工调整的零件提示')
  const noteText = await page.locator('[data-manual-notes]').innerText()
  assert(noteText.includes('需人工调整的零件'), '人工提示内容异常')
  log('属性面板：异形参数入口与人工调整提示正常')

  // === 13. 生产中心：异形板件输出完整轮廓几何 ===
  await page.locator('[data-open-production]').click()
  await page.waitForSelector('.prod-modal')
  await page.waitForTimeout(250)
  await page.locator('[data-mode="advanced"]').click()
  await page.waitForTimeout(200)
  const overviewText = await page.locator('.prod-body').innerText()
  assert(overviewText.includes('弧形立板'), '生产总览未包含弧形立板')
  assert(/异形 · \d+节点/.test(overviewText), '生产总览未输出异形板件节点数')
  await page.locator('[data-prod-tab="drawing"]').click()
  await page.waitForTimeout(250)
  const pickPart = (kw) => page.evaluate((k) => {
    const sel = document.querySelector('select[aria-label="图纸板件"]')
    if (!sel) return null
    const o = Array.from(sel.options).find((x) => x.textContent.includes(k))
    return o ? o.value : null
  }, kw)
  const arcOpt = await pickPart('弧形')
  assert(arcOpt, '加工图纸板件列表未包含弧形板件')
  await page.locator('select[aria-label="图纸板件"]').selectOption(arcOpt)
  await page.waitForTimeout(250)
  assert(await page.locator('[data-part-contour-edges]').count() === 1, '加工图纸未输出异形轮廓几何（每边边长/角度/曲线参数）')
  const arcContourTxt = await page.locator('[data-part-contour-edges]').innerText()
  assert(/节点内角/.test(arcContourTxt), '轮廓几何缺少节点内角')
  assert(await page.locator('[data-part-arc]').count() === 1, '弧形板未输出弧长/弦长/弧高/半径参数')
  const arcTxt = await page.locator('[data-part-arc]').innerText()
  assert(/弦长/.test(arcTxt) && /弧高/.test(arcTxt) && /半径/.test(arcTxt) && /弧长/.test(arcTxt), `弧形参数不完整：${arcTxt}`)
  assert(await page.locator('[data-part-manual-reason]').count() === 1, '弧形板未给出需人工调整原因')
  assert((await page.locator('.drawing-info').innerText()).includes('异形'), '加工图纸未标记异形板件')
  log('弧形板图纸：', arcTxt.replace(/\s+/g, ' '), '｜', (await page.locator('[data-part-manual-reason]').innerText()).replace(/\s+/g, ' '))
  // 再选一块带曲线边的底板/顶板：检查轮廓每边边长 / 方向角 / 圆弧参数
  const plateOpt = (await pickPart('底板')) ?? (await pickPart('顶板')) ?? (await pickPart('层板'))
  assert(plateOpt, '加工图纸板件列表未包含底板/顶板')
  await page.locator('select[aria-label="图纸板件"]').selectOption(plateOpt)
  await page.waitForTimeout(250)
  const contourTxt = await page.locator('[data-part-contour-edges]').innerText()
  assert(/圆弧/.test(contourTxt) && /弧高=/.test(contourTxt) && /半径=/.test(contourTxt) && /圆心角=/.test(contourTxt), `轮廓几何缺少圆弧参数：${contourTxt.slice(0, 200)}`)
  assert(/方向角=/.test(contourTxt) && /长=/.test(contourTxt) && /节点内角/.test(contourTxt), '轮廓几何缺少边长/方向角/内角')
  log('生产中心：异形板件清单、加工图纸完整轮廓几何（边长/方向角/圆弧/内角）与人工调整提示正常')
  log('  底板轮廓示例：', contourTxt.replace(/\s+/g, ' ').slice(0, 150))
  await page.locator('.prod-head-right .icon-btn[title="关闭"]').click()
  await page.waitForTimeout(200)

  // === 14. 斜顶（多段/屋顶轮廓）与凹角连接板 ===
  // 通过属性面板选择凹形柜验证凹角连接板
  const shapeSel = page.locator('select:has(option[value="concave"])')
  assert(await shapeSel.count() >= 1, '属性面板缺少柜体类型下拉框')
  await shapeSel.first().selectOption('concave')
  await page.waitForTimeout(700)
  let st3 = await readState(page, cabName)
  assert(st3.cabinet.shape === 'concave', `切换凹形柜失败：${st3.cabinet.shape}`)
  {
    const braces = st3.cabinet.panels.filter((p) => p.kind === 'cornerBrace')
    assert(braces.length >= 2, `凹形柜应生成上下凹角连接板，实际 ${braces.length}`)
    log('凹形柜：凹角连接板', braces.length, '块')
    // 再切到斜顶，设置多段折线斜顶
    await shapeSel.first().selectOption('slopedTop')
    await page.waitForTimeout(500)
    const slopeSel = page.locator('[data-shape-param="slopeMode"]')
    assert(await slopeSel.count() === 1, '斜顶参数缺少斜顶方向选择')
    await slopeSel.selectOption('multi')
    await page.waitForTimeout(500)
    assert(await page.locator('[data-shape-param="roofProfile"]').count() === 1, '多段斜顶缺少屋顶轮廓输入')
    await page.locator('[data-shape-param="roofProfile"]').fill('0:0.5, 0.3:0, 0.62:0.35, 1:0.6')
    await page.waitForTimeout(600)
    const st4 = await readState(page, cabName)
    const slopedPanels = st4.cabinet.panels.filter((p) => p.hasShapePoints)
    assert(slopedPanels.length >= 2, `多段斜顶应生成异形斜顶封板/分段斜顶板，实际 ${slopedPanels.length}`)
    assert((st4.cabinet.manualNotes ?? []).some((n) => /斜顶|门板/.test(n.name + n.reason)), '斜顶柜缺少人工调整提示')
    log('多段斜顶柜：异形斜顶板件', slopedPanels.length, '块，人工提示', st4.cabinet.manualNotes.length, '条')
    await slopeSel.selectOption('left')
    await page.waitForTimeout(500)
    const st5 = await readState(page, cabName)
    assert(st5.cabinet.panels.filter((p) => p.hasShapePoints).length >= 2, '宽度方向单侧斜顶应生成斜顶板件')
    log('宽度方向斜顶（左高右低）板件生成正常')
  }

  // === 15. 移动端（平板 820×1180）布局无横向溢出 ===
  await page.locator('[data-open-outline]').click()
  await page.waitForSelector('[data-outline-editor]')
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.waitForTimeout(350)
  const layout = await page.evaluate(() => {
    const m = document.querySelector('.ol-modal').getBoundingClientRect()
    const c = document.querySelector('.ol-canvas-wrap').getBoundingClientRect()
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      modalW: m.width, modalH: m.height, modalTop: m.top, modalLeft: m.left,
      vw: window.innerWidth, vh: window.innerHeight,
      canvasH: c.height, canvasW: c.width,
      hasApply: !!document.querySelector('[data-apply-outline-foot]'),
    }
  })
  assert(layout.docOverflow <= 1, `移动端页面横向溢出 ${layout.docOverflow}px`)
  assert(layout.modalW <= layout.vw + 1 && layout.modalH <= layout.vh + 1 && layout.modalLeft >= -1 && layout.modalTop >= -1, `移动端弹窗超出视口：${JSON.stringify(layout)}`)
  assert(layout.canvasH >= 240 && layout.canvasW > 0, `移动端画布高度过小：${layout.canvasH}`)
  assert(layout.hasApply, '移动端缺少底部应用按钮')
  log(`平板 820×1180：弹窗 ${Math.round(layout.modalW)}×${Math.round(layout.modalH)}，画布 ${Math.round(layout.canvasW)}×${Math.round(layout.canvasH)}，无横向溢出`)
  await page.locator('[data-close-outline-editor]').click()
  await page.waitForTimeout(200)
  await page.setViewportSize({ width: 1440, height: 900 })

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  console.log('[outline] ALL PASSED')
} catch (e) {
  console.error('[outline] FAILED:', e.message)
  if (errors.length) console.error(errors.join('\n'))
  process.exitCode = 1
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))])
}
