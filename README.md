# 🎄 圣诞树 v17.6 · Grand Luxury Tree

手势控制的 3D 粒子圣诞树，纯静态单页，可以直接部署到 GitHub Pages。
45,000+ 发光粒子 \+ 哑光绿/金属金/圣诞红配色 + 照片云 + 飘雪 + 背景音乐。

页面入口就是 **`index.html`**，没有任何构建步骤。

![桌面端](preview/desktop.png)

---

## 出处与署名（请保留）

- 原始创意与代码：**国内某厂 AI 产品经理**（2025-11-29 由 Gemini 3 生成，最初发布在飞书文档《12.13号圣诞树代码🎄V17.6版本》）。
- 代码整理与缺陷修复（飞书导出吞换行、照片泛光过曝、移动端适配）：GitHub [@Hwescon](https://github.com/Hwescon/christmas-tree-v17.6)。
- 本仓库：在 v17.6.5 基础上做「部署向」改造，方便直接托管到 GitHub Pages。

原作者的唯一要求是**转载/二创时注明原作者**，分享给朋友时记得带上这一段。

---

## 目录结构

```
index.html                     主页面（唯一入口）
gestures.js                    手势判定（比值 + 平滑 + 防抖，可单测）
manifest.json                  PWA 清单（添加到主屏幕 / 独立窗口）
sw.js                          Service Worker（断网可开、二次打开秒开）
icons/                         PWA 图标（192 / 512 / apple-touch-icon）
fonts/                         本地字体（Cinzel / Great Vibes / Monoton / Abril Fatface）
models/hand_landmarker.task    手势识别模型（本地，7.5 MB）
vendor/three/                  three.js 0.160 + 用到的 addons（本地）
vendor/mediapipe/              手势识别运行时 vision_bundle + wasm（本地）
tools/serve.mjs                本地预览服务器
tools/test-gestures.mjs        手势判定单测（14 项）
tools/verify-render.mjs        无头浏览器渲染自检
tools/verify-gestures.mjs      无头浏览器手势端到端自检（7 项）
tools/verify-mobile.mjs        无头浏览器手机布局自检（13 项，含 PWA）
tools/verify-harmony.mjs       鸿蒙 / 微信 UA 模拟自检（各 11 项）
tools/make-icons.py            重新生成 PWA 图标
deploy.mjs                     一键部署脚本
.nojekyll                      让 GitHub Pages 跳过 Jekyll 处理
```

## 本地预览

```bash
node tools/serve.mjs
# 打开 http://127.0.0.1:8123/
```

必须走 `http://`，直接双击 `index.html`（`file://`）浏览器不给摄像头权限。

## 部署到 GitHub Pages

### 方式一：一键脚本（推荐）

1. 生成 token：<https://github.com/settings/tokens/new?scopes=repo&description=christmas-tree-deploy>
   勾选 **`repo`**（classic PAT），有效期按需选择，生成后复制。
2. 在本目录执行：

   ```bash
   node deploy.mjs
   ```

   粘贴 token（不回显）→ 自动建仓库 `christmas-tree-v17.6` → 一次提交推送全部文件 → 开启 Pages → 轮询构建状态。

   常用参数：

   ```bash
   node deploy.mjs --repo my-xmas-tree   # 换仓库名
   node deploy.mjs --user someorg        # 推到组织（token 需有该组织权限）
   node deploy.mjs --private             # 私有仓库（Pages 需 GitHub Pro）
   node deploy.mjs --dry-run             # 只列文件，不联网
   ```

3. 已经部署过的话，直接再跑一次 `node deploy.mjs` 即可：脚本会认出已有仓库，在 `main` 上追加一次提交，Pages 自动重建。

4. 完成后脚本会打印地址：`https://<你的用户名>.github.io/christmas-tree-v17.6/`

   首次构建 1–2 分钟，页面 404 就先等一会儿再刷新。
   仓库 Settings → Pages 里可以看到构建进度与自定义域名。

> 仓库约 26 MB（three.js + MediaPipe wasm + 模型都本地化了），首次上传视上行带宽而定，一般 1–3 分钟。

### 方式二：手动上传

1. 新建一个 public 仓库。
2. 把本目录所有文件（**包含 `.nojekyll`、`vendor/`、`models/`、`fonts/`**）传上去，保证 `index.html` 在仓库根目录。
3. Settings → Pages → Source 选 **Deploy from a branch** → `main` / `/ (root)` → Save。

## 玩法

- **手势**（需允许摄像头，距离 30–50 cm、手掌正对镜头、光线充足）：张开五指散开、合拢成树、捏合抓取照片。摄像头预览左上角的徽标会实时显示识别到的手势。
- **键盘**：`空格` 聚合 / `Z` 散开 / `X` 抓照片 / 方向键旋转。
- **鼠标**：拖标题移动、拖画面旋转、滑杆调粒子密度与雪花。
- **手机**：单指拖拽旋转、双指捏合缩放，底部工具条切换聚合/散开/抓图/镜头/设置。
- **左上角**：改祝福语、字体、字号、颜色；上传自己的照片（存 IndexedDB，不上传服务器）；上传 mp3 当 BGM。

## 华为鸿蒙（HarmonyOS 5/6/7）上怎么用

鸿蒙的浏览器（华为浏览器 / ArkWeb，Chromium 114+ 内核）是能跑的，但和 iOS/Android 有几处不一样，这一版都处理好了：

| 情况 | 现在的处理 |
| --- | --- |
| 鸿蒙没有楷体/华文行楷 | 标题中文回退到系统字体，英文仍用自带的书写体（Ma Shan Zheng 拉丁子集已本地化） |
| 微信里打开收不到摄像头 | 顶部直接弹提示条「点右上角 ··· → 在浏览器打开」，且点「✋ 手势」不会再去申请权限、只高亮提示 |
| 中端机型（nova 等）掉帧 | 连续掉帧自动降渲染分辨率与辉光（两档），不影响交互 |
| 不知道卡在哪 | 左栏「资源管理」面板底部有**环境自检**：内核 / WebGL2 / WASM SIMD / 摄像头 / 离线缓存 各自 ✅ 还是 ❌ |

**用之前先确认两件事：**

1. 用**华为浏览器**（或 Chrome / Edge）打开，别在微信、QQ 内置浏览器里用 —— 那些 WebView 禁摄像头。
2. 必须是 `https://`（GitHub Pages 就是）。http 下浏览器不给摄像头，也没有离线缓存。

**加到桌面**：华为浏览器右下角菜单 → 「添加到桌面」；Chrome 是菜单里的「安装应用 / 添加到主屏幕」。加完是独立窗口，没有地址栏。

调试时可在网址后加 `?adaptive=0` 关掉自动降画质。

**鸿蒙特有注意**：切到后台再回来，摄像头会断开（系统回收），点一下右下角的「重试」或底部「✋ 手势」重新连；省电模式下建议把浏览器加进「应用启动管理 → 允许后台活动」，动画会更稳。

自检脚本（用鸿蒙/微信 UA 模拟，不需要真机）：

```bash
UA=harmony node tools/verify-harmony.mjs   # 华为浏览器：识别、WebGL2、环境自检、摄像头申请
UA=wechat  node tools/verify-harmony.mjs   # 微信：提示条出现、不误开摄像头
```

真机上如果哪一项 ❌，把「环境自检」那两行文字发我就能定位。

## 手机上用（v17.6.8）

同一个 `index.html`，手机打开自动切移动端布局：

![手机竖屏](preview/mobile-390x844.png)

- **竖屏自动取景**：原版相机固定 z=50，窄屏会把树两侧和底座切掉；现在按宽高比算距离，整棵树都进画面，横屏也照顾。
- **底部工具条**：聚合 / 散开 / 抓图 / 手势 / 设置；「设置」是上拉抽屉，祝福语、字体、照片、音乐、粒子密度都在里面。
- **手势按需开启**：模型 + wasm 约 24 MB，手机不再一进页面就申请摄像头、也不白发那 24 MB；点底部「✋ 手势」才加载，加载失败也有提示。
- **触控**：单指拖动旋转，双指捏合缩放（手动缩放后不会被自动取景覆盖）。
- **PWA**：支持「添加到主屏幕」，全屏无地址栏，断网也能打开；iOS Safari 会提示一次「分享 → 添加到主屏幕」。
- **性能**：粒子 700 / 星尘 1000 / 雪花 600，DPR 封顶 1.6，关 MSAA，bloom 减弱。

已用 Chromium 设备模拟验证：390×844（iPhone 12/13/14）与 844×390 横屏，13 项断言全过 —— 含 PWA 可安装、Service Worker 激活、点「手势」真的申请摄像头、抽屉能开、无横向溢出、无控制台报错。

```bash
node tools/verify-mobile.mjs            # 默认 390x844
node tools/verify-mobile.mjs 844 390    # 横屏
```

> PWA 与摄像头都要求安全上下文：`https://` 或 `http://127.0.0.1`。GitHub Pages 天然是 https；本地 `file://` 打开则两者都不可用。

## 手势判定已重写（v17.6.9）

原版用的是「拇指-食指绝对距离 < 0.05」「腕-中指 > 0.4」这类像素阈值：手离远一点全部失效，离近一点到处误触，而且**握拳时拇指本来就会蹭到食指，所以老是把握拳判成捏合**。现在：

| 原来 | 现在 |
| --- | --- |
| 绝对距离阈值，随手到摄像头的距离漂移 | 全部除以**手掌长度**（腕→中指根）的比值，手大手小、离远离开都不影响 |
| 只看「拇指-食指」一个距离 | 分别看**四个手指的伸展度** + 拇指到食指/中指的距离 |
| 握拳时拇指蹭到食指 → 误判成捏合 | **握拳优先**：四个手指都收起来就直接算握拳，拇指蹭到哪都不影响 |
| 捏合随便两指靠一下就触发 | 捏合要求**拇指+1~2 根手指**靠近，且**其余手指是伸开的**（真正的两指/三指捏） |
| 单帧判定，抖一下就切状态 | EMA 平滑 + 连续 3 帧确认（稳定档 5 帧、灵敏档 2 帧） |
| 切状态有 300~800ms 冷却，显得“不跟手” | 冷却降到 120~600ms，粒子收放速度也调快了 |
| 手离太远也硬判 | 手掌在画面里太小时显示「↔ 靠近一点」并暂停判定 |

**三态定义**

- ✊ **握拳** = 五指一起握起来（四个指尖都贴近掌心）→ 聚合
- 🤏 **捏合** = 拇指和食指（或中指）捏在一起，其余手指基本伸开 → 抓图
- 🖐 **张开** = 至少三个手指伸开且没捏 → 散开

左栏「交互中控 → 手势灵敏度」三档，选过会记住：

- **稳定**：5 帧确认，最不容易误触；
- **标准**：3 帧，默认；
- **灵敏**：2 帧、阈值更宽。

**还是不顺？** 按顺序排查：① 手掌正对镜头，别侧着；② 距离 30–50 cm，手掌至少占画面 1/4；③ 张开/握拳各停 0.2 秒再做下一个；④ 先换「稳定」档。

判定逻辑在 `gestures.js`，纯函数、不依赖 three.js，改阈值直接改 `PRESETS` 即可，改完跑：

```bash
node tools/test-gestures.mjs      # 14 项：尺度不变性、三态识别、防抖、冷却、三档预设
node tools/verify-gestures.mjs    # 7 项：无头浏览器里喂关键点，验证页面真的切状态（需先起 serve）
```

## 这一版做了什么改造

| 改造 | 原因 |
| --- | --- |
| three.js 与 addons 放进 `vendor/three/`，importmap 改成本地路径 | 原来依赖 jsdelivr，国内经常打不开，整页会白屏 |
| 手势模块从顶部静态 `import` 改为点击摄像头后**动态加载** | 原来 CDN 一挂，整个 module 脚本报错，树也一起没了 |
| MediaPipe `vision_bundle` + wasm + `hand_landmarker.task` 全部本地化 | 手势识别不再依赖 jsdelivr / googleapis，离线也能用 |
| Google Fonts 改为本地 latin 子集，中文书法字体加系统回退（STXingkai/KaiTi） | fonts.googleapis.com 国内不可达，标题字形会掉 |
| `<title>` 改成「圣诞树 v17.6 · Merry Christmas」 | 原标题带 "UI Hints"，分享出去不好看 |
| 手势判定重写为比值 + 平滑 + 连帧确认 + 冷却，加实时手势徽标与三档灵敏度 | 原版阈值随距离漂移，手势时灵时不灵 |
| 手机端：竖屏自动取景、底部工具条 + 上拉抽屉、手势按需加载、PWA 可安装可离线 | 原版固定取景会切树，24 MB 手势包一进页面就下，手机上没有安装入口 |
| 鸿蒙适配：ArkWeb 识别、微信内提示、自动降画质、页内环境自检 | 鸿蒙缺楷体、微信 WebView 禁摄像头、中端机掉帧 |

## 常见问题

**打开后一直转圈 / 白屏？**
本版已不依赖任何外网 CDN。若仍白屏，按 F12 看 Console：多半是 `vendor/` 或 `models/` 没传全（大小写、目录层级要对）。

**摄像头没反应？**
必须是 `https://` 或 `http://127.0.0.1`；浏览器地址栏的摄像头图标要允许；被占用时点右下角「重试」。
不允许摄像头也不影响看树 —— 键盘 `空格 / Z / X` 一样能玩。

**手机上很卡？**
页面已按移动端降规格（粒子 1500→700 等）。仍卡就调低「粒子控制」里的三个滑杆。

**照片会上传吗？**
不会。照片和音乐只存在你自己浏览器的 IndexedDB / localStorage 里。
