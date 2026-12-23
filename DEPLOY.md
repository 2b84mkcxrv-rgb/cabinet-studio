# 部署上线教程：GitHub Pages + AtomGit Pages

Cabinet Studio 是纯前端静态网站：不需要服务器、不需要数据库，打包后只有 `index.html`、图标和 `assets` 文件夹（几个 JS / CSS 文件），放到任何静态托管上就能打开。

两个平台都可以用，互不影响，可以同时部署：

| | GitHub Pages | AtomGit Pages |
| --- | --- | --- |
| 访问地址 | `https://<GitHub用户名>.github.io/cabinet-studio/` | `https://<AtomGit用户名>.atomgit.net/cabinet-studio/` |
| 国内访问 | 服务器在海外，较慢、偶尔不稳 | 国内直连，快 |
| 部署方式 | 推送代码后，GitHub 云端自动测试、构建、发布 | 本地打包后，推送 `pages` 分支，平台直接托管 |
| 需要准备 | GitHub 账号 | AtomGit 账号 + 访问令牌（PAT） |
| 适合 | 演示、海外访问 | 国内使用、发给朋友用 |

> 两个平台有两个共同要求，**仓库名必须叫 `cabinet-studio`、仓库必须是公开（Public）**。
> 网站是按 `/cabinet-studio/` 这个路径打包的（见 `vite.config.ts` 里的 `base`），仓库名不一样资源会 404。

---

## 一、GitHub Pages（推荐先做这个，全自动）

### 1. 注册 / 登录 GitHub

打开 https://github.com ，已有账号直接登录；没有就点右上角 Sign up 注册。

### 2. 新建空仓库

1. 打开 https://github.com/new
2. **Repository name** 填 `cabinet-studio`
3. 选择 **Public**
4. **不要**勾选 Add a README file、Add .gitignore、Choose a license（必须是空仓库）
5. 点 **Create repository**

### 3. 推送代码

在资源管理器里打开 `C:\尚硕\side\柜子\cabinet-studio`，**双击 `push-to-github.bat`**。

- 第一次会弹出 GitHub 登录窗口，登录并点授权；
- 窗口里出现 `Push succeeded!` 就是推送成功；
- 仓库里的 `.github/workflows/deploy.yml` 会自动执行：安装依赖 → 单元测试 → 打包 → 部署。

> 脚本里已经写好 GitHub 账号 `2b84mkcxrv-rgb` 和仓库地址 `https://github.com/2b84mkcxrv-rgb/cabinet-studio.git`。如果你换了 GitHub 账号，告诉我改一下脚本。

### 4. 开启 Pages

打开 https://github.com/2b84mkcxrv-rgb/cabinet-studio/settings/pages

在 **Build and deployment → Source** 下拉里选择 **GitHub Actions**（不要选 Deploy from a branch）。

### 5. 看部署进度，拿到网址

打开 https://github.com/2b84mkcxrv-rgb/cabinet-studio/actions ，等 `Deploy Cabinet Studio to GitHub Pages` 变成绿色对勾（约 1–2 分钟），然后访问：

```
https://2b84mkcxrv-rgb.github.io/cabinet-studio/
```

### 以后怎么更新

改完代码后：再双击一次 `push-to-github.bat` 把新代码推上去，Actions 会自动重新测试、构建、部署，等 1–2 分钟刷新网页即可。

### GitHub 常见问题

- **提示 `rejected` / `fetch first`**：建仓库时勾了 README 等文件，仓库不是空的。删除这个仓库（Settings → 最下方 Delete this repository），重新建一个什么都不勾的空仓库，再运行脚本。
- **Actions 里报 “Get Pages site failed” / “Pages not enabled”**：第 4 步的 Source 还没选 GitHub Actions。选好之后回到 Actions，点失败的记录右上角 **Re-run jobs**。
- **打开是 404**：依次检查：仓库名是不是 `cabinet-studio`、仓库是不是 Public、Pages 的 Source 是不是 GitHub Actions、Actions 是否已经变绿。
- **打开很慢或偶尔打不开**：GitHub Pages 服务器在海外，属于正常，国内推荐用下面的 AtomGit Pages。

---

## 二、AtomGit Pages（国内访问快）

AtomGit 是开放原子开源基金会运营的代码托管平台。它的 Pages 直接托管仓库里**现成的静态文件**（不像 GitHub 那样云端自动构建），所以发布脚本会先在本地打包，再把成品推到仓库的 `pages` 分支。

### 1. 注册 / 登录 AtomGit

打开 https://atomgit.com ，右上角注册（手机号），然后登录。

### 2. 新建仓库

1. 打开 https://atomgit.com/project/new （或右上角「+」→ 新建代码库 / 创建项目）
2. 代码库名称填 `cabinet-studio`
3. 可见性选 **公开**
4. README、.gitignore 勾不勾都行（脚本都能处理）
5. 点创建

创建后仓库地址是 `https://atomgit.com/<你的用户名>/cabinet-studio`，**记住 `atomgit.com/` 后面那一段用户名**，下一步要用。

### 3. 生成访问令牌（PAT）

AtomGit 推送代码**不能用登录密码**，必须用访问令牌：

1. 点右上角头像 → **个人设置 / 设置**（或 **安全设置**）→ 左侧 **访问令牌**
2. 点 **新建访问令牌 / 生成新令牌**
3. 令牌名称随便填，例如 `cabinet-studio-deploy`
4. 权限：在「项目 / 仓库」一栏里，把 **Repository**（Git 客户端上传下载）设为 **读写**
5. 有效期选 30 天或更长，点创建
6. 页面会显示一串字符，**立刻复制保存**（只显示这一次）

### 4. 双击发布脚本

在资源管理器里打开 `C:\尚硕\side\柜子\cabinet-studio`，**双击 `publish-to-atomgit.bat`**：

1. 窗口问 `Username:` → 输入你的 AtomGit 用户名，回车；
2. 窗口问 `Token:` → 在黑色窗口里**点右键即可粘贴**刚才的令牌，回车（输入内容会显示出来，粘贴完直接回车即可）；
3. 脚本自动完成：打包网站 → 生成 `pages` 分支 → 推送 `main`（源码）和 `pages`（成品）；
4. 看到 `Success!` 即成功。用户名和令牌会记在这台电脑的 `C:\Users\<你>\AppData\Local\CabinetStudio` 里，以后更新不用再输入。

如果提示 `Cannot access ...`，说明用户名或令牌有问题，看下面常见问题。

### 5. 开启 Pages

1. 打开 `https://atomgit.com/<你的用户名>/cabinet-studio`
2. 进入仓库的 **设置 → Pages**（有的页面叫「Pages 服务」）
3. 按页面提示 **安装 / 启用 Pages 应用**
4. 分支选择 **`pages`**（不是 `main`），保存
5. 页面会显示访问地址：

```
https://<你的用户名>.atomgit.net/cabinet-studio/
```

首次开启后等 1–2 分钟再打开。

### 以后怎么更新

改完代码后，**再双击一次 `publish-to-atomgit.bat`**（不用再输入用户名和令牌），脚本重新打包并覆盖 `pages` 分支，等 1–2 分钟刷新网页就是最新版。

仓库里的 `main` 永远是最新源码，`pages` 永远是线上成品，都由脚本维护，不需要手动改。

### AtomGit 常见问题

- **`Cannot access` / 403 / authentication failed**：
  - 用户名要和仓库地址里的完全一致；
  - 令牌必须勾了 **Repository 读写**，且没过期；
  - 仓库必须已创建、名字是 `cabinet-studio`、并且是公开；
  - 想重新输入用户名和令牌：在资源管理器地址栏粘贴 `%LOCALAPPDATA%\CabinetStudio` 回车，把里面的两个 txt 删掉，再运行脚本。
- **打开是 404 或白屏**：
  - 确认 Pages 设置里分支选的是 `pages`。选 `main` 会白屏，因为 `main` 里是源码不是成品；
  - 确认仓库是公开的；
  - 刚开启 Pages 等 1–2 分钟。
  - 如果设置页里没有 `pages` 分支可选，先确认脚本已经运行成功（仓库里能看到 `pages` 分支），刷新设置页再选；如果平台只允许选 `main`，告诉我，我改成「独立发布仓库」方案。
- **更新后还是旧页面**：按 `Ctrl + F5` 强制刷新；确认这次脚本输出的是 `Success!`。
- **推送成功但仓库主页看不到源码**：仓库的默认分支可能不是 `main`。进入仓库设置把默认分支改为 `main`，或点分支下拉切到 `main` 查看。
- **令牌泄露或过期**：到访问令牌页面删掉旧的、新建一个，再删除 `%LOCALAPPDATA%\CabinetStudio\atomgit-token.txt` 重新运行脚本。

---

## 三、两个平台怎么选

- **只部署一个**：优先 **AtomGit Pages**（国内打开快，发给别人也能用）。
- **两个都部署**：互不影响。GitHub 用 `origin` 远端，AtomGit 用 `atomgit` 远端，分别运行各自的脚本即可；同一份本地代码两边都保持最新。
- 发朋友圈 / 给客户看：用 AtomGit 的地址；展示代码仓库：用 GitHub 的地址。

## 四、常见疑问

- **网站数据存在哪？** 每个访问者的浏览器本地（IndexedDB），不会上传到服务器，也不需要登录；换电脑或清缓存前请在页面里导出 JSON 备份。
- **会上传我的 AI Key 或工程吗？** 不会。仓库里只有程序代码；工程和 AI 设置只保存在你自己的浏览器里。
- **改了功能怎么发布？** 代码提交后，GitHub 重新运行 `push-to-github.bat`；AtomGit 重新运行 `publish-to-atomgit.bat` 即可。
