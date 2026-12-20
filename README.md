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
- 2D / 3D 实时同步：正视图、侧视图、俯视图、结构图、轮廓图，共用同一份工程数据
- 尺寸计算引擎：按柜体规则自动重算板件与结构五金，每个板件/组件保留可追溯的计算公式
- 本地保存：IndexedDB 自动保存、刷新恢复、工程复制/重命名/删除、JSON 导入导出
- 图纸输出：3D/2D PNG、板件尺寸 CSV、五金清单 CSV、工程 PDF、工程 JSON
- AI 辅助设计（可选）：用户自填 API 地址/模型/Key，生成参数经本地规则校验

## 本地开发

```bash
npm install
npm run dev
npm test
npm run build
```

## 部署（GitHub Pages）

项目已配置 GitHub Actions 自动部署，Vite base 路径固定为 `/cabinet-studio/`，与仓库名对应。

1. 在 GitHub 新建一个名为 `cabinet-studio` 的公开仓库（不要勾选 README/gitignore/license 初始化选项）。
2. 在本地项目目录执行：
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/cabinet-studio.git
   git push -u origin main
   ```
3. 打开仓库 `Settings → Pages → Build and deployment`，Source 选择 **GitHub Actions**。
4. 推送后 `Actions` 页会自动运行测试、构建和部署。完成后网址为 `https://<你的用户名>.github.io/cabinet-studio/`。

> 如果仓库名不是 `cabinet-studio`，需同步修改 `vite.config.ts` 中的 `base` 路径。

## 浏览器端测试

```bash
npm run dev
npm run test:e2e        # 需要本机安装 Microsoft Edge
```

四套端到端脚本分别覆盖：首页/3D/2D/保存恢复/导出面板，形状与门板抽屉五金动画，全部图纸和清单导出与 JSON 回导，猫爬架/猫城堡/金属支架工具的参数编辑与视图切换。

## 数据与安全

工程保存在浏览器 IndexedDB 中，清除浏览器数据会导致本地工程丢失，重要项目请定期导出 JSON 备份。AI 功能完全可选，API Key 只保存在用户本地工程中，不会写入代码或自动上传工程。
