# Cabinet Studio · 全屋定制智能柜体设计器

一个完全在浏览器本地运行的全屋定制柜体设计工具。无需注册、无需服务器、不上传工程数据，通过 GitHub Pages 免费部署。

## 功能

- 22 种柜体类型：衣柜、衣帽间、厨房地柜/吊柜、高柜、浴室柜、鞋柜、电视柜、酒柜、书柜、榻榻米、楼梯柜、异形柜等
- 猫爬架 / 猫城堡工具：参数化生成剑麻柱、跳台、猫窝、跳桥、吊床、爬梯、猫抓板与逗猫球，层数/塔数/尺寸实时重算
- 金属支架工具：通天钢立柱、壁挂槽轨、墙上固定托臂、层板托、挂衣杆支架、网格层板，可一键生成金属衣柜框架，也支持在任意柜体中单独添加
- 11 种轮廓形状：一字型、L 型、U 型、转角、梯形、斜角、弧形、多边形、斜顶、不规则异形、自定义轮廓
- 真实板件结构：侧板、顶底板、背板、层板、隔板、门板、抽屉板件、踢脚板，每块板件可独立选择、移动、改尺寸
- 门板系统：平开、双开、推拉、折叠、上翻、下翻、玻璃门、开放格，3D 中可点击开合
- 抽屉与五金：抽屉拉出动画、拉篮、旋转五金、衣通、灯带、水槽、龙头、插座预留位
- 文字说明 / 标注：可为整个柜体、任意板件/门板/抽屉/五金添加用途说明（如「长衣区 · 挂大衣」「叠放区」「调味拉篮」），内置常用模板；标注显示在 3D 视图、全部 2D 图纸及导出的 PNG / PDF / CSV 中，3D 中可用「移动」工具拖动，关联部件的标注会随部件移动，可换行、可隐藏、可解除关联
- 2D / 3D 实时同步：正视图、侧视图、俯视图、结构图、轮廓图，共用同一份工程数据，图纸文字随图幅自动缩放
- 尺寸计算引擎：按柜体规则自动重算板件与结构五金，每个板件/组件保留可追溯的计算公式
- 本地保存：IndexedDB 自动保存、刷新恢复、工程复制/重命名/删除、JSON 导入导出
- 图纸输出：3D/2D PNG、板件尺寸 CSV、五金清单 CSV、文字说明清单 CSV、工程 PDF（含文字说明页）、工程 JSON
- AI 辅助设计（可选）：用户自填 API 地址/模型/Key，生成参数经本地规则校验

## 本地测试：不需要部署

**全部功能都在浏览器本地运行，不用先部署到 GitHub Pages，也不用联网。** 部署只是为了让别人通过公网网址访问。

### 方式一：双击启动（不懂命令行也能用）

在 Windows 资源管理器里打开项目目录 `C://尚硕//side//柜子//cabinet-studio`，**双击 `start-local.bat`**。会弹出一个标题为 `Cabinet Studio Local Server` 的黑色窗口，几秒后浏览器自动打开，默认地址是：

```
http://127.0.0.1:5180/cabinet-studio/
```

说明：

- 在聊天/编辑器里点开 `start-local.bat` 只是查看文件内容，不会运行；必须双击运行它。
- 如果 5180 端口已被占用，服务会自动换成 5181、5182…，浏览器也会自动打开实际端口，以黑色窗口里 `Local:` 那一行地址为准。
- 第一次使用需先装过依赖（`npm install`，本项目已经装好）。保持黑色窗口开着，关掉窗口即停止服务。
- 电脑没装 Node.js 或命令行里找不到 `npm` 也没关系：脚本会自动查找常见安装位置以及 WorkBuddy 自带的 Node，并直接调用项目里的 Vite，不依赖 `npm` 命令。
- 如果双击后窗口一闪而过或浏览器打不开，按 `Win+R` 输入 `cmd` 回车，手动执行下面两行，并把窗口里的报错截图：
  ```
  cd /d C://尚硕//side//柜子//cabinet-studio
  npm run dev -- --open
  ```

### 方式二：命令行

```bash
npm run dev        # 开发模式，改代码即时生效 → http://127.0.0.1:5180/cabinet-studio/（被占用会自动换端口，以终端输出为准）
npm run build      # 生成生产版本到 dist/
npm run preview    # 预览生产版本 → http://127.0.0.1:4173/cabinet-studio/
```

### 本地手工验收清单

1. 首页点任一柜体入口（含猫爬架、猫城堡、金属支架衣柜）→ 3D 出现实体。
2. 右侧改宽度/高度/深度 → 3D 与正视图同步变化。
3. 底部切正视图/侧视图/俯视图/结构图/轮廓图 → 图纸与尺寸标注来自同一工程。
4. 左侧组件库添加板件、门板、抽屉、五金、金属支架、猫具 → 3D 与结构图都出现。
5. 3D 中点门板开合、抽屉拉出、旋转五金旋转。
6. 选中某个板件（或整个柜体）→ 右侧点「为此板件添加文字说明」→ 直接输入文字；或点左侧「标注」标签选模板；切到正视图/结构图看标注；3D 里切到「移动」工具可拖动标注，`Ctrl+Z` 可撤销。
7. 刷新页面 → 工程自动恢复；导出 JSON 再导入 → 结构、材料、组件、文字说明完整还原。
8. 导出面板里逐项导出 PNG / CSV / PDF / JSON，检查文件内容（含文字说明清单）。

### 自动测试（需要本机 Microsoft Edge）

```bash
npm test                                   # 37 项单元测试（计算引擎 + 文字说明引擎）
npm run test:e2e                           # 7 套浏览器端到端测试（默认连 5180 开发服务）
BASE_URL=http://127.0.0.1:4173/cabinet-studio/ npm run test:e2e   # 测生产构建（需先 npm run build && npm run preview）
```

七套端到端脚本覆盖：首页/3D/2D/保存恢复/导出面板，形状与门板抽屉五金动画，全部图纸清单导出与 JSON 回导，猫爬架/猫城堡/金属支架工具，手机 390×844、平板 820×1180、电脑 1440×900 三种视口（含横向溢出与 3D 实体像素断言），优化专项（中文板件类型、输入下限夹紧、删除二次确认、返回首页落盘、快捷键、拖动只记一条历史且可撤销），以及文字说明专项（部件/柜体/独立标注、模板、3D 精灵渲染、2D 五视图显示与点选、拖动与撤销、复制重映射、CSV/JSON/PDF/PNG 导出、刷新恢复、手机端抽屉）。

## 发布到 GitHub Pages（上线）

项目已按 GitHub 账号 `2b84mkcxrv-rgb` 的 `cabinet-studio` 仓库配置好，Vite base 固定为 `/cabinet-studio/`，并通过 GitHub Actions 自动测试、构建、部署。

1. 打开 https://github.com/new 新建仓库：
   - **Repository name** 填 `cabinet-studio`（必须同名）
   - 选择 **Public**
   - 不要勾选 Add a README / .gitignore / license（必须是空仓库）
   - 点击 **Create repository**
2. 回到项目文件夹 `C://尚硕//side//柜子//cabinet-studio`，双击 **`push-to-github.bat`**：
   - 弹出 GitHub 登录窗口时按提示登录并授权；
   - 看到 `Push succeeded!` 即推送成功。
   - 也可以手动执行：`git remote add origin https://github.com/2b84mkcxrv-rgb/cabinet-studio.git`，再 `git push -u origin main`。
3. 打开 https://github.com/2b84mkcxrv-rgb/cabinet-studio/settings/pages ，把 **Build and deployment → Source** 选为 **GitHub Actions**。
4. 打开 https://github.com/2b84mkcxrv-rgb/cabinet-studio/actions 查看进度。`deploy` 变绿后访问：

```
https://2b84mkcxrv-rgb.github.io/cabinet-studio/
```

首次部署约 1–2 分钟。若 Actions 报 “Get Pages site failed / Pages not enabled”，回到第 3 步设置 Source 后点 **Re-run jobs** 即可。之后每次修改代码，提交并推送，Actions 会自动重新测试、构建、部署。

> 如果仓库名不是 `cabinet-studio`，或换了 GitHub 账号，需要同步修改 `vite.config.ts` 中的 `base` 路径和 `push-to-github.bat` 里的用户名。

## 数据与安全

工程保存在浏览器 IndexedDB 中，清除浏览器数据会导致本地工程丢失，重要项目请定期导出 JSON 备份。AI 功能完全可选，API Key 只保存在用户本地工程中，不会写入代码或自动上传工程。
