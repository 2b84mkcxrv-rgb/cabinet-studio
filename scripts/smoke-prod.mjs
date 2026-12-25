import { chromium } from 'playwright-core'
import fs from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180/cabinet-studio/'
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const log = (...a) => console.log('[prod]', ...a)
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const errors = []
const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] })

const waitFor = async (page, fn, arg, timeout = 5000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await page.evaluate(fn, arg)) return true
    await page.waitForTimeout(80)
  }
  return false
}

/** 从 store 读取生产配置与柜体板件/门板信息 */
const readState = (page) => page.evaluate(() => {
  const s = window.__store.getState()
  const p = s.project
  return {
    production: p?.production ?? null,
    toast: s.toast,
    cabinets: (p?.cabinets ?? []).map((c) => ({
      id: c.id, name: c.name, freeform: !!c.freeform, shapeParams: c.shapeParams ?? {},
      panels: c.panels.map((x) => ({ id: x.id, kind: x.kind, edges: x.edges ?? null })),
      doors: c.doors.map((d) => ({ id: d.id, size: d.size, cover: d.cover ?? null, hingeCount: d.hingeCount ?? null, type: d.type })),
    })),
  }
})

async function grabDownload(page, clicker, timeout = 15000) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout }), clicker()])
  const p = await download.path()
  return { name: download.suggestedFilename(), content: p ? fs.readFileSync(p, 'utf8') : '' }
}

const num = (s) => Number(String(s).replace(/[^\d.\-]/g, ''))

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
  await page.waitForTimeout(500)

  // === 1. 添加一个自定义柜体 + 一个衣柜，作为生产数据来源 ===
  await page.locator('.library-tabs button[title="柜体"]').click()
  await page.waitForTimeout(150)
  await page.locator('.lib-item').filter({ hasText: '自定义柜体' }).first().click()
  await page.waitForTimeout(600)
  await page.locator('.library-tabs button[title="柜体"]').click()
  await page.waitForTimeout(150)
  await page.locator('.lib-item').filter({ hasText: '衣柜' }).first().click()
  await page.waitForTimeout(700)
  let st = await readState(page)
  assert(st.cabinets.length === 2, `应生成 2 个柜体，实际 ${st.cabinets.length}`)
  assert(st.production && st.production.mode === 'basic', '默认应为生产基础模式')
  assert(st.production.boards.length === 9 && st.production.edgeBands.length === 7, '默认板材/封边带数量异常')
  log('工程准备完成：2 个柜体，默认 9 种板材、7 种封边带、基础模式')

  // === 2. 打开生产中心：基础模式只显示普通用户需要的基础页 ===
  await page.locator('[data-open-production]').click()
  await page.waitForSelector('.prod-modal')
  await page.waitForTimeout(300)
  assert(await page.locator('.prod-tabs [role="tab"]').count() === 3, '基础模式应只显示 3 个标签（板件清单/板材规格/排版工作台）')
  assert(await page.locator('.prod-tabs [data-prod-tab="overview"]').count() === 1, '基础模式缺少板件清单标签')
  assert(await page.locator('.prod-tabs [data-prod-tab="edges"]').count() === 0, '基础模式不应显示封边设置（高级）')
  assert(await page.locator('.prod-tabs [data-prod-tab="features"]').count() === 0, '基础模式不应显示孔位编辑器（高级）')
  assert(await page.locator('.prod-tabs [data-prod-tab="drawing"]').count() === 0, '基础模式不应显示加工图纸（高级）')
  assert(await page.locator('.prod-tabs .prod-confidence').innerText().then((t) => t.includes('参考工艺规则')), '未标定工艺时不应显示生产级')
  assert(await page.locator('.prod-pane[data-pane="overview"] .stat-card').count() === 6, '板件清单应有 6 个统计卡片')
  const statsText = await page.locator('.prod-pane[data-pane="overview"] .prod-stats').innerText()
  assert(num(statsText.match(/板件[\s\S]*?(\d+)\s*块/)?.[1] ?? '0') >= 20, '统计的板件数量应 >= 20')
  assert(num(statsText.match(/门板[\s\S]*?(\d+)\s*扇/)?.[1] ?? '0') >= 2, '统计的门板数量应 >= 2')
  assert(num(statsText.match(/孔位\/加工特征[\s\S]*?(\d+)\s*项/)?.[1] ?? '0') >= 20, '统计的孔位/加工特征应 >= 20')
  log('基础模式：仅 3 个标签、6 项统计、标为「参考工艺规则」')

  // === 3. 板件清单：成品 / 开料 / 封边后尺寸明确区分，封边标记逐边显示 ===
  const headText = await page.locator('.prod-pane[data-pane="overview"] .prod-table thead').innerText()
  assert(headText.includes('成品尺寸') && headText.includes('开料尺寸') && headText.includes('封边后尺寸'), '板件清单表头应同时列成品/开料/封边后尺寸')
  const rows = await page.locator('.prod-pane[data-pane="overview"] .prod-table tbody tr[data-part-id]').evaluateAll((trs) => trs.map((tr) => ({
    id: tr.getAttribute('data-part-id'),
    cells: Array.from(tr.querySelectorAll('td')).map((td) => td.innerText.trim()),
    pills: tr.querySelectorAll('.edge-pill').length,
  })))
  assert(rows.length >= 25, `板件清单行数不足：${rows.length}`)
  const bandedRow = rows.find((r) => r.pills > 0 && /\d/.test(r.cells[3]) && /\d/.test(r.cells[4]) && /\d/.test(r.cells[5]))
  assert(bandedRow, '找不到带封边的板件行')
  const fin = bandedRow.cells[3].split('×').map(num)
  const cut = bandedRow.cells[4].split('×').map(num)
  const ae = bandedRow.cells[5].split('×').map(num)
  assert(fin.length === 3 && fin[2] === 18, `成品尺寸应包含长×宽×厚：${bandedRow.cells[3]}`)
  assert(cut.length === 2 && ae.length === 2, `开料/封边后尺寸格式异常：${bandedRow.cells[4]} / ${bandedRow.cells[5]}`)
  assert(cut[0] !== fin[0] || cut[1] !== fin[1], '开料尺寸应与成品尺寸不同（含开料余量/封边补偿）')
  assert(ae[0] > cut[0] - 0.01 && (ae[0] > cut[0] || ae[1] > cut[1]), `封边后尺寸应大于开料尺寸（加上封边厚）：${bandedRow.cells[5]}`)
  log(`板件清单 ${rows.length} 行；`+`示例：成品 ${bandedRow.cells[3]} → 开料 ${bandedRow.cells[4]} → 封边后 ${bandedRow.cells[5]}`)

  // 导出开料清单 CSV
  const dl = await grabDownload(page, () => page.locator('.prod-pane[data-pane="overview"] button', { hasText: '开料清单 CSV' }).click())
  assert(dl.name.endsWith('.csv'), `开料清单文件名异常：${dl.name}`)
  assert(dl.content.includes('成品长(mm)') && dl.content.includes('开料长(mm)') && dl.content.includes('封边后长(mm)') && dl.content.includes('四边封边'), '开料清单 CSV 缺少成品/开料/封边后/封边列')
  assert(dl.content.includes('轮廓节点数') && dl.content.includes('曲线边数') && dl.content.includes('异形轮廓参数') && dl.content.includes('需人工调整'), '开料清单 CSV 缺少异形轮廓参数列')
  const dlLines = dl.content.trim().split(/\r?\n/).length
  assert(dlLines > 20, `开料清单 CSV 行数不足：${dlLines}`)
  log(`开料清单 CSV 导出正常：${dl.name}，${dlLines} 行`)

  // === 4. 板材规格（基础页）：厚度与板材独立管理，预设厚度可添加，重复时提示 ===
  await page.locator('[data-prod-tab="boards"]').click()
  await page.waitForTimeout(250)
  const cardsBefore = await page.locator('.board-card').count()
  assert(cardsBefore === 9, `板材卡片应为 9，实际 ${cardsBefore}`)
  await page.locator('[data-add-thickness="25"]').click()
  await page.waitForTimeout(250)
  assert(await page.locator('.board-card').count() === cardsBefore + 1, '点击 25mm 预设厚度应新增一块板材')
  st = await readState(page)
  assert(st.production.boards.some((b) => b.thickness === 25 && b.material === '颗粒板'), '新增的 25mm 颗粒板未写入工程')
  await page.locator('[data-add-thickness="18"]').click()
  await page.waitForTimeout(250)
  assert(await page.locator('.board-card').count() === cardsBefore + 1, '已有 18mm 颗粒板时不应重复添加')
  assert(await waitFor(page, () => (window.__store.getState().toast ?? '').includes('已有 18mm'), undefined, 2000), '重复添加预设厚度应提示「已有 18mm 颗粒板规格」')
  await waitFor(page, () => !window.__store.getState().toast, undefined, 4000)
  // 修改参考单价
  const priceInput = page.locator('.board-card').first().locator('input[aria-label="板材参考单价"]')
  await priceInput.fill('199')
  await priceInput.dispatchEvent('change')
  await page.waitForTimeout(200)
  st = await readState(page)
  assert(st.production.boards[0].pricePerSheet === 199, '板材参考单价修改未写入工程')
  log('板材规格：预设厚度添加/重复提示/单价编辑正常')

  // === 5. 切换高级模式：显示专业页 ===
  await page.locator('.pf-mode [data-mode="advanced"]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('.prod-tabs [role="tab"]').count() === 7, '高级模式应显示 7 个标签')
  st = await readState(page)
  assert(st.production.mode === 'advanced', '模式切换未写入工程')
  for (const t of ['edges', 'craft', 'features', 'nesting', 'drawing']) {
    assert(await page.locator(`.prod-tabs [data-prod-tab="${t}"]`).count() === 1, `高级模式缺少标签：${t}`)
  }
  log('高级模式：7 个专业标签全部出现')

  // === 6. 封边设置（高级）：新增/删除封边带、逐边设置封边 ===
  await page.locator('[data-prod-tab="edges"]').click()
  await page.waitForTimeout(300)
  const bandsBefore = await page.locator('.edgeband-card').count()
  await page.locator('.prod-pane[data-pane="edges"] button', { hasText: '新增封边带' }).click()
  await page.waitForTimeout(250)
  assert(await page.locator('.edgeband-card').count() === bandsBefore + 1, '新增封边带未生效')
  await page.locator('.edgeband-card').last().locator('button[title="删除封边带"]').click()
  await page.waitForTimeout(250)
  assert(await page.locator('.edgeband-card').count() === bandsBefore, '删除封边带未生效')
  // 逐边设置：给某块左侧板的前边加封边
  st = await readState(page)
  const leftPanel = st.cabinets.flatMap((c) => c.panels.map((p) => ({ ...p, cabinetId: c.id }))).find((p) => p.kind === 'leftSide')
  assert(leftPanel, '找不到左侧板')
  const bandId = st.production.edgeBands[0].id
  const edgeSel = page.locator(`select[data-edge="${leftPanel.id}:front"]`)
  assert(await edgeSel.count() === 1, `封边逐边设置下拉未找到：${leftPanel.id}:front`)
  const lenBefore = await page.locator(`select[data-edge="${leftPanel.id}:front"]`).evaluate((el) => el.closest('tr').querySelector('td.mono').innerText)
  await edgeSel.selectOption(bandId)
  await page.waitForTimeout(350)
  st = await readState(page)
  const updated = st.cabinets.flatMap((c) => c.panels).find((p) => p.id === leftPanel.id)
  assert(updated.edges && updated.edges.front === bandId, '逐边封边设置未写入板件')
  const lenAfter = await page.locator(`select[data-edge="${leftPanel.id}:front"]`).evaluate((el) => el.closest('tr').querySelector('td.mono').innerText)
  assert(num(lenAfter) > num(lenBefore), `加封边后封边总长应增加：${lenBefore} → ${lenAfter}`)
  const sumText = await page.locator('.prod-edge-summary').innerText()
  assert(sumText.includes('封边汇总') && /\d+\.\d+m/.test(sumText), '封边汇总未显示长度')
  const dlEdge = await grabDownload(page, () => page.locator('.prod-pane[data-pane="edges"] button', { hasText: '封边清单 CSV' }).click())
  assert(dlEdge.name.endsWith('.csv') && dlEdge.content.includes('封边带') && dlEdge.content.includes('总长度'), '封边清单 CSV 内容异常')
  log(`封边：新增/删除封边带正常；左侧板前边加封边后总长 ${num(lenBefore)}→${num(lenAfter)}mm，封边 CSV 正常`)

  // === 7. 孔位与工艺（高级）：门板覆盖、连接方式、余量、生产级标记 ===
  await page.locator('[data-prod-tab="craft"]').click()
  await page.waitForTimeout(300)
  for (const cover of ['full', 'half', 'inset', 'flush']) {
    assert(await page.locator(`[data-cover="${cover}"]`).count() === 1, `缺少门板覆盖选项：${cover}`)
  }
  for (const c of ['cam', 'dowel', 'screw', 'bracket']) {
    assert(await page.locator(`[data-connection="${c}"]`).count() === 1, `缺少连接方式选项：${c}`)
  }
  st = await readState(page)
  const doorBefore = st.cabinets.flatMap((c) => c.doors)[0]
  await page.locator('[data-cover="inset"]').click()
  await page.waitForTimeout(450)
  st = await readState(page)
  const doorInset = st.cabinets.flatMap((c) => c.doors).find((d) => d.id === doorBefore.id)
  assert(st.production.doorCover === 'inset', '门板覆盖方式未写入工程')
  assert(doorInset && doorInset.cover === 'inset', '重算后的门板未带覆盖方式')
  assert(doorInset.size[0] < doorBefore.size[0] - 5, `内嵌门板宽应小于全盖：${doorBefore.size[0]} → ${doorInset.size[0]}`)
  assert(st.cabinets.some((c) => c.shapeParams.doorCover === 'inset'), '柜体 shapeParams.doorCover 未同步')
  await page.locator('[data-cover="half"]').click()
  await page.waitForTimeout(350)
  st = await readState(page)
  const doorHalf = st.cabinets.flatMap((c) => c.doors).find((d) => d.id === doorBefore.id)
  assert(doorHalf.size[0] > doorInset.size[0] && doorHalf.size[0] < doorBefore.size[0], '半盖门板宽应介于内嵌与全盖之间')
  await page.locator('[data-cover="full"]').click()
  await page.waitForTimeout(400)
  st = await readState(page)
  const doorFull = st.cabinets.flatMap((c) => c.doors).find((d) => d.id === doorBefore.id)
  assert(Math.abs(doorFull.size[0] - doorBefore.size[0]) < 0.6, `恢复全盖后门板尺寸应还原：${doorBefore.size[0]} vs ${doorFull.size[0]}`)
  log(`门板覆盖：全盖 ${doorBefore.size[0].toFixed(1)} → 内嵌 ${doorInset.size[0].toFixed(1)} → 半盖 ${doorHalf.size[0].toFixed(1)} → 全盖还原`)

  // 铰链数量参考值随门板尺寸变化并可在属性面板覆盖
  assert(st.cabinets.some((c) => c.doors.some((d) => typeof d.hingeCount === 'number' && d.hingeCount >= 2)), '门板应带铰链数量参考值')
  // 加工余量 5 项独立设置
  const allowLabels = ['开料余量', '封边补偿系数', '开槽余量', '铣型余量', '安装间隙']
  for (const l of allowLabels) assert(await page.locator(`input[aria-label="${l}"]`).count() === 1, `缺少余量字段：${l}`)
  const cutInput = page.locator('input[aria-label="开料余量"]')
  await cutInput.fill('3')
  await cutInput.dispatchEvent('change')
  await page.waitForTimeout(250)
  st = await readState(page)
  assert(st.production.allowances.cut === 3, '开料余量修改未写入工程')
  assert(st.production.allowances.edge !== 3 && st.production.allowances.groove !== 3, '不同余量不应被联动为同一个值')
  await cutInput.fill('2')
  await cutInput.dispatchEvent('change')
  await page.waitForTimeout(200)

  // 生产级标记
  await page.locator('[data-mark-production]').click()
  await page.waitForTimeout(250)
  st = await readState(page)
  assert(st.production.ruleConfidence === 'production', '生产级标记未写入工程')
  assert(await page.locator('.prod-tabs .prod-confidence.ok').count() === 1, '标记生产级后应显示「生产级工艺」徽标')
  await page.locator('.prod-pane[data-pane="craft"] button', { hasText: '改回参考规则' }).click()
  await page.waitForTimeout(250)
  st = await readState(page)
  assert(st.production.ruleConfidence === 'reference', '改回参考规则失败')
  log('孔位与工艺：余量独立、生产级标记可切换、参考规则可恢复')

  // 连接方式 → 特征重新计算
  st = await readState(page)
  const c0 = st.cabinets.find((c) => c.panels.some((p) => p.kind === 'leftSide'))
  const sidePanelId = c0.panels.find((p) => p.kind === 'leftSide').id
  await page.locator('[data-connection="dowel"]').click()
  await page.waitForTimeout(300)
  st = await readState(page)
  assert(st.production.connection === 'dowel', '连接方式切换未写入工程')
  await page.locator('[data-prod-tab="features"]').click()
  await page.waitForTimeout(350)
  await page.locator('select[aria-label="选择板件"]').selectOption(sidePanelId)
  await page.waitForTimeout(350)
  const dowelRows = await page.locator('.feat-row .feat-head strong').allInnerTexts()
  assert(dowelRows.length > 0, '左侧板应有规则孔位')
  assert(!dowelRows.some((t) => t.includes('偏心件')), `切换木榫后仍有偏心件孔：${dowelRows.join(',')}`)
  assert(dowelRows.some((t) => t.includes('木榫孔')), `切换木榫后缺少木榫孔：${dowelRows.join(',')}`)
  // 切回三合一，偏心件孔恢复
  await page.locator('[data-prod-tab="craft"]').click()
  await page.waitForTimeout(250)
  await page.locator('[data-connection="cam"]').click()
  await page.waitForTimeout(250)
  await page.locator('[data-prod-tab="features"]').click()
  await page.waitForTimeout(350)
  await page.locator('select[aria-label="选择板件"]').selectOption(sidePanelId)
  await page.waitForTimeout(350)
  const camRows = await page.locator('.feat-row .feat-head strong').allInnerTexts()
  assert(camRows.some((t) => t.includes('偏心件')), '三合一连接应生成偏心件孔')
  log(`连接方式联动：三合一 ${camRows.length} 项 ↔ 木榫 ${dowelRows.length} 项，孔位类型随连接方式重算`)

  // === 8. 孔位编辑器（高级）：2D 孔位图、添加/修改/删除自定义孔、停用规则孔、恢复 ===
  const featCount = await page.locator('.feat-row').count()
  assert(featCount === camRows.length && featCount >= 4, `侧板特征数量异常：${featCount}`)
  assert(await page.locator('.feature-canvas .panel-drawing').count() === 1, '孔位编辑器缺少 2D 加工图')
  const svgFeat = await page.locator('.feature-canvas [data-feature]').count()
  assert(svgFeat >= featCount, `2D 图中的孔位元素不足：${svgFeat} < ${featCount}`)
  // 添加自定义孔
  await page.locator('input[aria-label="新特征X"]').fill('120')
  await page.locator('input[aria-label="新特征Y"]').fill('300')
  await page.locator('input[aria-label="新特征直径"]').fill('10')
  await page.locator('[data-add-feature]').click()
  await page.waitForTimeout(350)
  assert(await page.locator('.feat-row').count() === featCount + 1, '添加自定义孔后特征行数未增加')
  st = await readState(page)
  const customList = st.production.customFeatures?.[sidePanelId] ?? []
  assert(customList.length === 1 && customList[0].x === 120 && customList[0].y === 300 && customList[0].diameter === 10, `自定义孔数据异常：${JSON.stringify(customList)}`)
  assert(await page.locator('.feat-row').last().innerText().then((t) => t.includes('自定义')), '自定义特征应显示「自定义」标记')
  // 修改自定义孔 X 坐标
  const lastRow = page.locator('.feat-row').last()
  await lastRow.locator('.feat-fields input').first().fill('260')
  await lastRow.locator('.feat-fields input').first().dispatchEvent('change')
  await page.waitForTimeout(250)
  st = await readState(page)
  assert(st.production.customFeatures[sidePanelId][0].x === 260, '修改自定义孔坐标未写入工程')
  // 删除自定义孔
  await lastRow.locator('[data-remove-feature]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('.feat-row').count() === featCount, '删除自定义孔后特征行数未还原')
  // 停用一条规则孔
  const firstFeatId = await page.locator('.feat-row').first().getAttribute('data-feature-id')
  await page.locator('.feat-row').first().locator('[data-remove-feature]').click()
  await page.waitForTimeout(300)
  st = await readState(page)
  assert(await page.locator('.feat-row').count() === featCount - 1, '删除规则孔后特征行数应减少')
  assert((st.production.disabledFeatures ?? []).includes(firstFeatId), '被停用的规则孔未记录到 disabledFeatures')
  // 修改规则孔坐标
  const editRow = page.locator('.feat-row').first()
  const editId = await editRow.getAttribute('data-feature-id')
  const yInput = editRow.locator('.feat-fields input').nth(1)
  await yInput.fill('420')
  await yInput.dispatchEvent('change')
  await page.waitForTimeout(250)
  st = await readState(page)
  assert(st.production.featureEdits?.[editId]?.y === 420, `规则孔坐标修改未写入 featureEdits：${JSON.stringify(st.production.featureEdits)}`)
  // 恢复规则特征
  await page.locator('.prod-pane[data-pane="features"] button', { hasText: '恢复规则特征' }).click()
  await page.waitForTimeout(350)
  st = await readState(page)
  assert(await page.locator('.feat-row').count() === featCount, '恢复规则特征后孔位数未还原')
  assert((st.production.disabledFeatures ?? []).length === 0, '恢复规则特征后停用列表应为空')
  assert(Object.keys(st.production.featureEdits ?? {}).length === 0, '恢复规则特征后坐标修改应清空')
  await page.locator('[data-prod-tab="overview"]').click()
  await page.waitForTimeout(300)
  const dlFeat = await grabDownload(page, () => page.locator('.prod-pane[data-pane="overview"] button', { hasText: '孔位清单 CSV' }).click())
  assert(dlFeat.name.endsWith('.csv') && dlFeat.content.includes('孔位类型') && dlFeat.content.includes('X(mm)'), '孔位清单 CSV 内容异常')
  log(`孔位编辑器：2D 图 ${svgFeat} 个孔位元素；自定义孔添加/改坐标/删除、规则孔停用/改坐标/恢复全部正常`)

  // === 9. 排版工作台：自动读取全部待加工板件、真实二维排版、利用率/余料/成本 ===
  await page.locator('[data-prod-tab="nesting"]').click()
  await page.waitForTimeout(300)
  await page.locator('[data-run-nesting]').click()
  await page.waitForSelector('.nest-result', { timeout: 15000 })
  await page.waitForTimeout(500)
  const nestStats = await page.locator('.nest-result .prod-stats').innerText()
  const sheetCount = num(nestStats.match(/大板数量\s*(\d+)/)?.[1] ?? '0')
  const util = num(nestStats.match(/综合利用率\s*([\d.]+)/)?.[1] ?? '0')
  const unplaced = num(nestStats.match(/未排版\s*(\d+)/)?.[1] ?? '0')
  const cost = num(nestStats.match(/材料成本估算\s*(\d+)/)?.[1] ?? '0')
  assert(sheetCount >= 3, `大板数量应 >= 3，实际 ${sheetCount}`)
  assert(util > 30 && util < 100, `综合利用率应在合理区间：${util}%`)
  assert(unplaced === 0, `不应有未排版板件：${unplaced}`)
  assert(cost > 0, '材料成本估算应 > 0')
  assert(await page.locator('.nest-sheet-svg').count() === sheetCount, '排版图数量应与大板数量一致')
  const totalPlacements = await page.locator('.nest-sheet-svg [data-placement]').count()
  assert(totalPlacements >= 30, `排版板件数量不足：${totalPlacements}`)
  // 校验第一张排版图：不越界、不重叠、旋转与尺寸一致（真实二维排版）
  const geom = await page.evaluate(() => {
    const svgs = Array.from(document.querySelectorAll('.nest-sheet-svg'))
    const res = []
    for (const svg of svgs) {
      const vb = svg.getAttribute('viewBox').split(/\s+/).map(Number)
      const rects = Array.from(svg.querySelectorAll('[data-placement] rect')).map((r) => ({
        x: Number(r.getAttribute('x')), y: Number(r.getAttribute('y')), w: Number(r.getAttribute('width')), h: Number(r.getAttribute('height')),
      }))
      const inBounds = rects.every((r) => r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= vb[2] + 0.5 && r.y + r.h <= vb[3] + 0.5)
      let overlap = false
      for (let i = 0; i < rects.length && !overlap; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i], b = rects[j]
          if (a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01) { overlap = true; break }
        }
      }
      res.push({ sheetLen: vb[2], sheetWid: vb[3], count: rects.length, inBounds, overlap })
    }
    return res
  })
  assert(geom.every((g) => g.inBounds), `排版图存在越界板件：${JSON.stringify(geom.find((g) => !g.inBounds))}`)
  assert(geom.every((g) => !g.overlap), `排版图存在重叠板件：${JSON.stringify(geom.find((g) => g.overlap))}`)
  const offcuts = await page.locator('.nest-offcuts').count()
  assert(await page.locator('.nest-sheet-svg rect[stroke="#f59e0b"]').count() >= 1, '排版图应标出剩余料（余料框）')
  const dlNest = await grabDownload(page, () => page.locator('.prod-pane[data-pane="nesting"] button', { hasText: '排版清单 CSV' }).click())
  assert(dlNest.name.endsWith('.csv') && dlNest.content.includes('大板张数') && dlNest.content.includes('旋转90°'), '排版清单 CSV 内容异常')
  assert(dlNest.content.trim().split(/\r?\n/).length > 30, '排版清单 CSV 行数不足')
  log(`排版：${sheetCount} 张大板，利用率 ${util}%，成本 ${cost} 元，${totalPlacements} 块板件均不越界/不重叠，余料标注 ${offcuts} 张，CSV 正常`)

  // === 10. 加工图纸（高级）：板件信息、轮廓/孔位 2D 图、特征表、SVG 导出 ===
  await page.locator('[data-prod-tab="drawing"]').click()
  await page.waitForTimeout(350)
  assert(await page.locator('.drawing-canvas .panel-drawing.full').count() === 1, '加工图纸未渲染完整加工图')
  const info = await page.locator('.drawing-info-grid').innerText()
  for (const k of ['成品尺寸', '开料尺寸', '封边后尺寸', '板材', '封边', '封边总长', '面积', '轮廓']) {
    assert(info.includes(k), `加工图纸信息缺少：${k}`)
  }
  assert(info.includes('×') && info.includes('mm'), '图纸尺寸信息格式异常')
  await page.locator('select[aria-label="图纸板件"]').selectOption(sidePanelId)
  await page.waitForTimeout(350)
  const schedRows = await page.locator('.feature-schedule tbody tr[data-schedule-feature]').count()
  assert(schedRows >= 4, `加工特征表行数不足：${schedRows}`)
  const schedText = await page.locator('.feature-schedule').innerText()
  assert(schedText.includes('X') && schedText.includes('Y') && schedText.includes('规则生成'), '加工特征表缺少坐标/来源列')
  const svgDrawing = await grabDownload(page, () => page.locator('.prod-pane[data-pane="drawing"] button', { hasText: '导出加工图 SVG' }).click())
  assert(svgDrawing.name.endsWith('.svg') && svgDrawing.name.includes('加工图'), `加工图 SVG 文件名异常：${svgDrawing.name}`)
  assert(svgDrawing.content.includes('<svg') && svgDrawing.content.includes('加工图') && svgDrawing.content.includes('成品'), '加工图 SVG 内容异常')
  log(`加工图纸：8 项板件信息、特征表 ${schedRows} 行、SVG 导出 ${svgDrawing.name}`)

  // === 11. 切回基础模式：高级页隐藏并回到板件清单 ===
  await page.locator('.pf-mode [data-mode="basic"]').click()
  await page.waitForTimeout(350)
  assert(await page.locator('.prod-tabs [role="tab"]').count() === 3, '切回基础模式后应只显示 3 个标签')
  assert(await page.locator('.prod-pane[data-pane="overview"]').count() === 1, '从高级页切回基础模式应回到板件清单')
  assert(await page.locator('.prod-pane[data-pane="drawing"]').count() === 0, '基础模式不应残留加工图纸页')
  log('基础/高级模式切换正常：高级参数不暴露给普通用户')

  // === 12. 平板 820×1180：无横向溢出，各标签正常显示 ===
  await page.locator('.pf-mode [data-mode="advanced"]').click()
  await page.waitForTimeout(300)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.waitForTimeout(400)
  for (const tab of ['overview', 'boards', 'nesting', 'features', 'drawing']) {
    await page.locator(`[data-prod-tab="${tab}"]`).click()
    await page.waitForTimeout(tab === 'nesting' ? 300 : 450)
    if (tab === 'nesting') {
      // 排版结果已计算过，可重新运行确认平板可用
      await page.locator('[data-run-nesting]').click()
      await page.waitForSelector('.nest-result', { timeout: 15000 })
      await page.waitForTimeout(300)
    }
    const ov = await page.evaluate(() => {
      const m = document.querySelector('.prod-modal')
      return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, mw: m ? m.scrollWidth : 0, mc: m ? m.clientWidth : 0, mh: m ? m.getBoundingClientRect().height : 0, ih: window.innerHeight }
    })
    assert(ov.sw <= ov.cw + 1, `平板 ${tab} 页面横向溢出：${ov.sw} > ${ov.cw}`)
    assert(ov.mw <= ov.mc + 1, `平板 ${tab} 弹窗内部横向溢出：${ov.mw} > ${ov.mc}`)
    assert(ov.mh <= ov.ih + 1, `平板 ${tab} 弹窗高度超出屏幕：${ov.mh} > ${ov.ih}`)
  }
  const mShot = await page.locator('.prod-modal').boundingBox()
  assert(mShot && mShot.width <= 821, '平板弹窗宽度超出屏幕')
  log('平板 820×1180：5 个代表标签无横向溢出、弹窗未超出屏幕')

  // === 13. 关闭 ===
  await page.locator('.prod-head button[title="关闭"]').click()
  await page.waitForTimeout(300)
  assert(await page.locator('.prod-modal').count() === 0, '关闭生产中心后弹窗仍存在')
  log('关闭生产中心正常')

  if (errors.length) throw new Error(`浏览器控制台错误：\n${errors.join('\n')}`)
  log('ALL PASSED')
} catch (e) {
  console.error('[prod] FAILED:', e.message)
  if (errors.length) console.error(errors.slice(0, 12).join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
