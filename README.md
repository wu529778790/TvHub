<div align="center">

# TvHub

**一次搜索，比对全网片源线路；点开就能接着上次看。**

部署在 Cloudflare Workers 上的影视聚合搜索站：把多个采集接口的结果合并成一张片单，点进去拿到多个片源的真实线路，在浏览器里试播、自动起播并继续测速；播放失败自动换源，收藏和进度只存本机。

零配置即可部署使用，首页首屏就是验证过有片源的剧照 banner + 精选片单；给 Worker 配一个 TMDB Key，首页「排行」tab 会换成 TMDB 榜单。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/wu529778790/TvHub/actions/workflows/ci.yml/badge.svg)](https://github.com/wu529778790/TvHub/actions/workflows/ci.yml)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)

[在线演示](https://tvhub.shenzjd.workers.dev/) · [一键部署](#部署) · [可选配置](#可选配置) · [本地开发](#本地开发) · [电视端](#电视端)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wu529778790/TvHub)

<img src="docs/screenshots/home.jpg" width="100%" alt="首页：剧照 banner、精选片单和分类网格">

</div>

## 这是什么

搜索一部片，它会并发问二十多个采集源，把结果按「片名 + 年份」合并成一张片单，哪个源先回就先画哪张卡片。点进去后，同一部片在不同源里的线路合并成一个列表：先在浏览器里真实试播（加载清单 + 首个分片，量出分辨率和首片耗时），能播的先起播，其余线路继续在后台逐条测完，结果都留在右侧面板里。

再看过的片子直接从首页「观看记录」或「我的片匣」回到上次片源、线路、集数和秒数；上次地址失效才回退到全源搜索。不需要登录，收藏、观看进度、片源设置都存在浏览器本地。

## 截图

| 搜索：多源并发，逐个点亮 | 详情：线路自动与手动全量测速 | 设置：片源管理与播放偏好 |
| --- | --- | --- |
| <img src="docs/screenshots/search.jpg" alt="搜索结果与片源状态"> | <img src="docs/screenshots/detail.jpg" alt="详情页与线路测速面板"> | <img src="docs/screenshots/sources.jpg" alt="设置页：片源管理与播放偏好"> |

## 功能

- **多源并发搜索**：默认启用 28 个片源，6 路并发，结果渐进渲染，哪个先回先出卡片。
- **智能分组**：片名归一化后按年份合并，同名不同年不混在一起；同一片源的重复结果只留信息最全的一条。
- **标题降级**：片名带年份、季数导致零结果时，自动退回主标题再搜一次。
- **首页**：满屏剧照 banner + 精选横排（逐部验证过片源里搜得到，固定清单，不随榜单乱换）+ 观看记录单行网格 + 分类 / 排行 tab 网格；分类 tab 滚到网格后吸顶；桌面顶栏只留 logo、搜索和设置。
- **片库**：电影 / 4K / 电视剧 / 动漫 / 综艺 / 短剧六个 tab，每页 48 部，滚到底自动加载；成人向、纪录片、解说类排除。
- **多线路详情**：同时向最多 8 个片源取详情，线路合并去重；首屏没线路时自动继续往后取。
- **真实试播**：在浏览器里跑 hls.js，量真实分辨率和首片耗时；能播的立即起播，其余线路后台测完，起播后不抢带宽。
- **线路面板**：按结果从好到差排序，标出当前线路，显示未测速 / 试播中 / 分辨率与首片耗时 / 失败原因；选集在播放器下方，支持正序倒序。
- **自动换源**：直链播放失败或 12 秒没有进度时自动换到下一线路，换源顺序按试播结果排。
- **续播**：记住片源、线路、集数和秒数，点「观看记录」先直连上次地址。
- **跳过片头片尾**：按片名 + 年份记住时间点，下一集自动跳过片头、片尾自动切下一集。
- **收藏与我的片匣**：本地收藏，桌面 7 列、手机 3 列的海报网格，移除入口在卡片右上角。
- **设置页**：播放偏好、片源启停 / 排序 / 测速 / 添加 / 从 TVBox 导入；片源列表收进滚动区，常用操作都在第一屏。
- **电视端**：独立的一屏版式，遥控器方向键空间导航，详情页不用滚动。

## 部署

点上面的 **Deploy to Cloudflare** 按钮，或者手动：

```bash
git clone https://github.com/wu529778790/TvHub.git
cd TvHub
npm install
npx wrangler deploy
```

需要 Node.js 18+ 和 Cloudflare 账号。部署后会得到一个 `*.workers.dev` 地址，想绑自己的域名就在 Cloudflare 控制台给这个 Worker 加 Custom Domain。

部署表单里**一个字段都不用填**：项目名保持默认即可，构建命令会自动填成 `npm run build`（跑一遍语法检查），部署命令自动用 `npx wrangler deploy`。

**零配置也能完整使用**：不填任何变量，站点直接用内置片源运行，首页用公开榜单兜底，搜索、详情、播放全部正常；只是首页不会出现剧照 banner。

## 可选配置

所有变量都是锦上添花，不配不影响使用；配置完在 Worker 的 **Settings → Variables and Secrets** 填入即可，本地开发写进 `.dev.vars`（已被 gitignore）。

| 变量 | 不配置 | 配置后 |
| --- | --- | --- |
| `TMDB_API_KEY` 或 `TMDB_TOKEN` | 首屏是内置的精选片单，排行 tab 走豆瓣榜单 | 排行 tab 换成 TMDB 榜单；首屏精选不依赖它 |
| `TVBOX_PASSWORD` | `/api/tvbox/config` 关闭 | 开启 TVBox 订阅，用口令保护片源清单 |
| `ALLOWED_SOURCE_HOSTS` | 自定义片源不限制域名 | 只允许清单里的域名，子域名自动放行 |
| `ALLOWED_ORIGIN` | 只允许同源调用 API | 允许指定站点跨域读取 |
| `TVHUB_CONFIG`（KV）或 `TVHUB_CONFIG_JSON` | 使用代码里的默认配置 | 在线调整启用源、并发等，改完一分钟内生效，不用发版 |
| `GITHUB_TOKEN` | 更新检查走发布页兜底 | 走 GitHub API，版本信息更准 |

**只想要更好看，配一个 `TMDB_API_KEY` 就够了**（v3 key），或者用 v4 的 `TMDB_TOKEN`，两个填一个。TMDB 拉不到时会自动退回公开榜单，不会白屏。

公开部署时 `/api/search?url=`、`/api/img`、`/api/probe`、`/api/m3u8` 都是公网取数入口，建议在 Cloudflare 控制台给 `/api/*` 配一条速率限制规则（例如每 IP 每分钟 60 次）；只想允许自己认可的域名，就配 `ALLOWED_SOURCE_HOSTS`。

页面响应统一带 `Content-Security-Policy`（脚本只允许同源）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 和 `Permissions-Policy`。

## 本地开发

```bash
npm install
npm run dev        # wrangler dev
npm run dev:node   # 或者不装 wrangler，用纯 Node 适配器：http://127.0.0.1:8787
```

```bash
npm test        # node --test：接口 + 前端纯函数
npm run check   # 语法检查
npm run smoke   # UI 冒烟：自动起 dev server + headless Chrome
npm run smoke:tv # 电视端冒烟：假壳 + 遥控器按键走一遍首屏到起播，接口现造、不依赖网络
npm run shots   # 重新生成 README 截图
```

测试不依赖网络，也不需要 `npm install`，会 stub 外部请求直接调 Worker。冒烟和截图需要本机 Chrome（`CHROME_BIN` 可指定路径），片源的超时和跨域只记为提示，不影响结论；电视端冒烟要 `npm install`（用到的 playwright-core 不带浏览器）。

## 电视端

- 网页端 URL 加 `?tv=1`，或 UA 里带 `TvHubTV`，切到 1080p 大屏版式：隐藏底部标签栏和页脚，顶栏保留「片源」入口，海报按 6 列重排。
- 浏览器开 `?tv=1`（没有电视壳）时详情页是电视单独一版：标题、年份 / 类型 / 片源数和「播放 / 收藏 / 片源 / 选集」压在播放器上方一行，960×540 一屏放完；电视壳里没有详情页，见下面。
- 遥控器方向键做空间导航，OK 触发点击，返回键逐层退回并回到上次那张卡片；网页播放页左右键 ±10 秒、空格暂停。

Android 电视壳（WebView + ExoPlayer）只通过 GitHub Release 分发，不上架应用商店：

- 前端资源随 APK 打包，从 `appassets` 本地域加载；`/api/sources`、`/api/config`、`/api/search`、`/api/detail`、`/api/browse`、`/api/img`、`/api/m3u8`、`/api/probe`、`/api/ping` 都由壳内直接实现，TVBox 与更新检查仍透传 Worker。
- 榜单 / 发现接口在电视上不能依赖 Worker 域名：拿不到时自动改用本地片库 `/api/browse` 生成 Banner 与榜单；搜索结果渲染兼容电视 WebView 的老 DOM API。
- 首屏精选清单由 `npm run tmdb:featured` 生成：候选来自 TMDB 剧集 / 电影 / 动画三个榜单（综艺榜整榜不参与，长寿周更节目采集站里多半没有），逐个到片源里搜一遍，至少 2 个片源搜得到、而且取得到播放线路才写入，再按榜单顺序取前 8 条。网页和电视用同一份清单：网页随 `/api/config` 下发，不依赖 TMDB Key；电视打进 APK，跑完要接着 `npm run android:config`。片源会变：点进去确认「片源里没有这部片」的 banner 会自动收起 7 天，由下一张合格的补上。
- 片源完整地址放在 `res/raw/tvhub_config.json`，网页侧只读公开配置，不会拿到上游接口地址。
- 电视壳里所有卡片都是「选中即播」，没有详情页：带片源与影片 ID 的卡片（搜索、分类、排行、观看记录）只取当前片源，拿到线路就进全屏原生播放器；只有片名的卡片（TMDB 精选、收藏）先全源找到这部片，把各片源的线路一起交给播放器。找不到片、取不到线路或线路全部放不了时，全屏舞台层给出「重试 / 返回」；列表页始终留在底下，退出播放器后焦点回到原来那张卡片。
- 原生播放器整屏显示视频；控制栏提供播放 / 暂停、上一集 / 下一集、选集、线路、画面比例、倍速、信息、收藏。隐藏时左右 ±10 秒、长按 ±60 秒，OK 唤出 / 确认，返回先收面板再收控制栏最后退出；MENU/INFO 查看分辨率与缓冲。
- 选集、换线、收藏都在播放器里完成，切集 / 切线 / 收藏回传网页记录；画面比例支持自适应（保留黑边）、拉伸铺满、裁剪放大、16:9 和 4:3。
- 启动时问一次 `/api/tv/latest`，有新版本弹窗展示更新说明并直接调起安装器。
- 页面脚本需要系统 WebView 是 Chromium 80 及以上（大致是 Android 9 以后的固件）。更老的内核解析不了页面脚本，启动时会直接提示「这台电视的系统内核太旧」，不会停在空白页。
- 构建：`cd android && ./gradlew assembleDebug`；改了 `src/sources.js` 后先跑 `npm run android:config` 重新生成 `res/raw/tvhub_config.json`。产物在 `android/app/build/outputs/apk/debug/app-debug.apk`；发版就是 `git tag v1.2.0 && git push origin v1.2.0`，工作流自动签名并挂到同名 Release。

`*.workers.dev` 在部分网络下解析被污染，电视直连不到。给 Worker 绑了自己的域名后，在仓库 Settings → Secrets and variables → Actions → Variables 里加一个 `TVHUB_URL`，发版工作流会改用它（壳的更新检查与远端回退都认这个地址）。

## TVBox 订阅

设置 `TVBOX_PASSWORD` 后，把下面的地址填进 TVBox 的订阅：

```
https://你的域名/api/tvbox/config?pwd=你的口令
```

返回内置片源对应的 `sites` 结构。不设置口令时接口返回 403，避免清单被公开抓取。

反过来，网页端也能从 TVBox 配置导入：设置页粘贴配置地址，只保留 `type=1` 的 CMS 站点，勾选后存为自定义片源，不影响默认片源。

## 接口

| 路径 | 说明 |
| --- | --- |
| `GET /api/sources` | 内置片源列表（只给 id、名称、域名和开关） |
| `GET /api/config` | 公开配置，TV 壳与社区订阅共用，带 ETag |
| `GET /api/search?source=bfzy&wd=庆余年` | 单源搜索；把 `source` 换成 `url=https://...` 就是自定义源 |
| `GET /api/detail?source=bfzy&id=139284` | 单源详情，返回线路和分集 |
| `GET /api/browse?source=bfzy&cat=movie` | 首页分类取一页内容 |
| `GET /api/tvbox/config?pwd=xxx` | TVBox 订阅，需先设置口令 |
| `GET /api/tv/latest?current=1.0.0` | 电视壳更新检查 |

搜索 5 秒、详情 10 秒、清单 8 秒、图片 10 秒超时，结果写边缘缓存（搜索 10 分钟、详情 30 分钟、片库 10 分钟、图片 7 天）；同一缓存键的并发请求只回源一次。

## 已知限制

- 片源都是第三方采集接口，可用性、画质、广告和内容都不受本项目控制；本项目不存储、不转码任何影片。
- HTTPS 页面里的 http 直链和 HTTP 网页线路会被浏览器拦截，这类线路已排在后面。
- 网页线路无法可靠判断播放失败，只能手动换源；直连 m3u8 的失败会自动换。
- 片头片尾跳过只对直连 m3u8 / mp4 生效，网页 iframe 控制不到播放进度。
- 线路试播走真实播放路径，会实际拉取首个分片（每条约 1–3MB）；起播后改为单条排队，移动网络下仍会多耗一点流量。
- 搜索每个源只取第一页（最多 40 条），适合找片，不适合做全量索引。
- 没有账号体系，换设备或清浏览器数据后收藏和进度会丢失。

## 声明

本项目只做搜索结果聚合，不提供、不存储、不分发影片文件。影视内容的版权归各自权利人所有，请仅在合法范围内使用；部署到公网前请自行评估所在地法律和平台政策风险。

This product uses the TMDB API but is not endorsed or certified by TMDB.

## License

[MIT](LICENSE)
