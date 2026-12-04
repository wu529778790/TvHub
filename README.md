<div align="center">

# TvHub

**一次搜索，比对全网片源线路；点开就能接着上次看。**

部署在 Cloudflare Workers 上的影视聚合搜索站：把多个苹果 CMS V10 采集接口的结果合并成一张片单，点进去拿到多个片源的线路，在浏览器里真实试播、自动起播并继续补全测速结果；播放失败自动换源，收藏和进度只存本机。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/wu529778790/TvHub/actions/workflows/ci.yml/badge.svg)](https://github.com/wu529778790/TvHub/actions/workflows/ci.yml)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)

[在线演示](https://tvhub.shenzjd.workers.dev/) · [一键部署](#一键部署) · [功能](#功能) · [已知限制](#已知限制)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wu529778790/TvHub)

<img src="docs/screenshots/home.jpg" width="100%" alt="首页：TMDB 剧照 banner、精选片单和分类网格">

</div>

## 这是什么

搜索一部片，它会并发问二十多个采集源，把结果按「片名 + 年份」合并成一张片单，哪个源先回就先画哪张卡片。点进去后，同一部片在不同源里的线路会合并成一个列表：先在浏览器里真实试播（加载清单 + 首个分片，量出分辨率和首片耗时），能播的先起播，其余线路继续在后台逐条测完，结果都会留在右侧面板里。

再看过的片子直接从首页「观看记录」或「我的片匣」回到上次片源、线路、集数和秒数；上次地址失效才回退到全源搜索。不需要登录，收藏、观看进度、片源设置都存在浏览器本地。

## 截图

| 搜索：多源并发，逐个点亮 | 详情：线路自动与手动全量测速，测速按钮在右侧面板 | 设置：片源管理 + 播放偏好 |
| --- | --- | --- |
| <img src="docs/screenshots/search.jpg" alt="搜索结果与片源状态"> | <img src="docs/screenshots/detail.jpg" alt="详情页与线路测速面板"> | <img src="docs/screenshots/sources.jpg" alt="设置页：片源管理与播放偏好"> |

## 和同类实现的区别

这类项目常见做法是单文件 Worker，把页面、图片、字体全部内联，搜索结果直接透传给浏览器。TvHub 在几个地方做了不同的取舍：

| | 常见写法 | TvHub |
| --- | --- | --- |
| 形态 | 单文件 Worker，页面资源全内联 | `src/index.js` + `public/` 静态资源，Worker 约 36KB（gzip 约 10KB） |
| 海报 | 图片转 base64 塞进脚本 | 不内置海报，走 `/api/img` 代理，解决防盗链和混合内容 |
| 搜索 | 浏览器逐源请求，原始 JSON 原样透传 | 浏览器并发请求，Worker 归一化成统一字段并做边缘缓存 |
| 合并 | 只按片名分组 | 按片名 + 年份分组，同名不同年不混在一起 |
| 详情 | 搜索结果里已经带播放地址 | 点开后再按 `ids` 拉详情，页面更轻 |
| 换源 | 同一部片的不同来源散落在结果里 | 一次取多个源的线路，合并成线路列表，按 m3u8/https/集数排序 |
| 播放失败 | 手动换源 | 自动换到下一线路，并尽量对齐同一集 |
| 首页 | 手写海报墙 | TMDB 剧照 banner + 精选横排 + 观看记录单行网格 + 分类 / 排行 tab 网格；海报走代理不占包体 |
| 片源 | 写死在代码里 | 39 个默认源（28 个启用），支持在页面里增删/排序/测速，也能从 TVBox 配置导入 |

其中两个是真正拉开差距的部分：

- **浏览器内真实试播 + 全量测速**。服务端只能探到「HTTP 200」，探不出清单里的分片 403、跨域和 CDN 限速。TvHub 直接在第一集上跑一次 hls.js，量出真实分辨率和首片耗时，选出能播且最快的一条立即起播；其余线路继续在后台逐条测完，结果留在右侧面板里，起播后也不抢正片带宽。
- **渐进渲染**。28 个源不等到齐，哪个先回就先画，状态点原地更新，搜索过程中列表不会整体闪烁。

## 功能

- 多源并发搜索：默认 28 个启用片源，6 路并发，结果渐进渲染。
- 标题降级搜索：片名带年份、季数、清晰度注释导致零结果时，自动退回主标题再搜一次，状态栏会提示「已扩展」。
- 智能分组：片名归一化后按年份合并；同一片源的多条重复结果只保留信息最全的一条。
- 筛选与排序：类型、年份、相关度 / 片源数 / 年份。
- 首页推荐：配置 TMDB Key 后，从 `/api/discover` 取真实横版剧照；背景铺满首屏，大字标题随轮播淡切，底部叠一行 6 张扁平化横版 banner，每 6.5 秒自动轮播、双层交叉淡入，激活卡片有从左到右的切换进度条。点未选中卡片切换背景，再点已选中卡片或背景进入详情播放。首页顶栏浮在 banner 上，只留左上角 logo 和右上角搜索、设置，滚动后变实底，主导航隐藏；分类 tab 滚到网格后吸在顶栏下面，随时切分类，后面接 Top 250 / 热播剧 / 番剧 / 热门综艺四个排行入口，点了直接看榜单第一页；卡片本身不加小字。图片统一走 `/api/img`，不直连 `image.tmdb.org`。没有 Key 或 TMDB 拉不到时自动隐藏 banner，只保留分类网格。
- 分类浏览：独立的分类页已经删掉，首页就是片库——电影 / 电视剧 / 动漫 / 综艺 / 短剧五个 tab，点哪个就切该 type 的最新入库，并发问 8 个启用源后按片名+年份合并，每页 48 部，滚到底自动加载更多。成人向、纪录片、解说类内容直接排除。
- 多线路详情：点开一部片，同时向最多 8 个片源请求详情，合并线路并去重；首屏 8 个片源都没线路时自动继续往后取，其余片源也能在线路面板里单独点「取线路」。
- 线路命名：线路面板里同一片源的多条线路会带上线路名（如爱蛋的 `wjm3u8` / `1080zyk`），不会全撞成同一个名字。
- 线路面板（网页端）：固定在播放器右侧，按片源列出已取到的线路及试播状态（未测速 / 试播中 / 分辨率与首片耗时 / 失败原因 / 网页），按结果从好到差排序，标出当前线路与正在播放的那条；选集在播放器下方，支持正序/倒序；窄屏（≤1160px）线路面板落到播放器下方。
- 电视端详情是另一套版式：标题、元信息和「播放 / 收藏 / 片源 / 选集」在播放器上方一行，片源与选集走右侧抽屉，960×540 一屏放完；两套只共用取源和播放逻辑。
- 全量测速：进入详情先并发试播，试出可用线路就立即起播，剩余线路继续在后台逐条测完；手动点「测速」同样覆盖全部可试线路，起播后不抢带宽，结果和失败原因都会保留在面板里。
- 播放状态条：播放器上依次显示 正在寻找片源 → 正在试播线路 → 正在加载画面 → 正在播放；自动挑可播放线路、播放失败换源时也会提示切到了哪个片源。
- 播放器：m3u8 用本地托管的 hls.js（Safari 走原生 HLS），mp4 直连，其余线路用 iframe；点进详情才预加载 hls.js。
- 清单代理：m3u8 播放清单先走 `/api/m3u8`，由 Worker 带上源站 Referer 取回并改写相对地址；分片仍直连源站，不占 Worker 流量。
- 自动换源：直链播放失败或 12 秒没有任何播放进度时自动换源，换源顺序按试播结果排，试播失败的留到最后。
- 观看进度：记录看到第几集、播放到哪一秒以及上次片源、线路和播放地址；点「观看记录」里的片子先直连上次地址续播，失败后才回退全源搜索和试播。
- 片头片尾跳过：按片名+年份记住时间点，下一集自动跳过片头、片尾自动切下一集。
- 收藏：本地收藏片单，不需要账号。
- 我的片匣入口：桌面端在首页「观看记录」右侧的「更多」，移动端是底部「我的」标签；收藏、进度和片源设置都只存在当前浏览器。
- 我的片匣版面：不再有大标题区，第一屏直接是「收藏」，下面是「观看记录」，两块都是和首页一致的海报网格（桌面 7 列、≤900px 三列），标题右边带数量；卡片右上角的小圆钮负责移除记录 / 取消收藏，桌面悬停出现、触屏常显。
- 设置页（顶栏右上角齿轮进入，桌面和手机都有，路由是 `#/sources`；电视端顶栏有「片源」直达）：从上到下依次是播放偏好（自动跳过片头片尾开关、已记录数量、清除标记）、片源管理工具条、添加自定义采集接口、从 TVBox 配置导入 CMS 站点，最后才是片源列表；片源默认有近 40 个，网页端把列表收进一个最高 46vh（不超过 480px）的滚动区，添加 / 导入 / 偏好不用再翻几千像素；电视端保留整页滚动，遥控器交互不变。列表里可启停、排序、测速，还有恢复默认。标题右侧有 GitHub 入口，页脚也常驻一条源码链接，方便顺手点个 Star。
- 移动端与详情页：底部标签栏、筛选条件横滑、选集正序/倒序；网页详情页不放返回按钮，返回交给浏览器或系统手势，从详情返回保留搜索结果位置。
- 图片代理：统一走 `/api/img`，带边缘缓存和大小限制；只放行位图，SVG 等类型直接 415。
- 轻量部署：一条命令，使用 Workers Static Assets；页面响应带 CSP、nosniff、Referrer-Policy 等安全头。

## 一键部署

点上面的 **Deploy to Cloudflare** 按钮，或者手动：

```bash
git clone https://github.com/wu529778790/TvHub.git
cd TvHub
npm install
npx wrangler deploy
```

需要 Node.js 18+ 和 Cloudflare 账号。部署后会得到一个 `*.workers.dev` 地址，想绑自己的域名就在 Cloudflare 控制台给这个 Worker 加 Custom Domain。

部署表单里**一个字段都不用填**：项目名保持默认即可，构建命令会自动填成 `npm run build`（跑一遍语法检查），部署命令自动用 `npx wrangler deploy`。仓库里不放 `.dev.vars.example` / `.env.example`，`wrangler.toml` 里也不声明 `[vars]`，所以表单列表里不会出现任何密钥项；等站点跑起来后想加变量，再去 Worker 的 **Settings → Variables and Secrets** 补。

**不改任何配置也能跑起来**，所有变量都是可选增强：

| 变量 | 作用 |
| --- | --- |
| `ALLOWED_SOURCE_HOSTS` | 可选。限制自定义片源允许的域名，逗号分隔，子域名自动放行。不填则不限制。内置片源不受影响。 |
| `ALLOWED_ORIGIN` | 可选。允许跨域读取 API 的站点源，逗号分隔。默认只允许同源。 |
| `TVBOX_PASSWORD` | 可选。设置后才开启 `/api/tvbox/config`，值作为 TVBox 订阅口令。不设置时接口返回 403。 |
| `TVHUB_CONFIG` | 可选。KV 命名空间绑定，键 `config` 存配置补丁 JSON；改完一分钟内生效，不用发版。 |
| `TVHUB_CONFIG_JSON` | 可选。直接填一份补丁 JSON，适合临时调试；优先级低于 KV。 |
| `TMDB_API_KEY` / `TMDB_TOKEN` | 可选。首页片单改用 TMDB。两个填一个，v3 key 或 v4 Read Access Token。 |

在 Cloudflare 控制台 Worker 的 **Settings → Variables and Secrets** 填。本地开发需要时自己建一个 `.dev.vars`（已被 `.gitignore` 忽略，不会影响别人一键部署）：

```ini
# 全部可选，需要哪项就留哪项，不需要的直接不写
ALLOWED_SOURCE_HOSTS=
ALLOWED_ORIGIN=
TVBOX_PASSWORD=
TVHUB_CONFIG_JSON=
TMDB_API_KEY=
TMDB_TOKEN=
```

自定义片源默认不限制域名——这个功能本来就是让使用者自己粘贴接口地址，预先列一份域名清单反而会把它废掉。公开部署时 `/api/search?url=`、`/api/img`、`/api/probe`、`/api/m3u8` 都是公网取数入口，最省事的兜底是在 Cloudflare 控制台给 `/api/*` 配一条速率限制规则（例如每 IP 每分钟 60 次），避免被脚本当成免费代理；只想允许自己认可的域名，就配 `ALLOWED_SOURCE_HOSTS`。

页面响应统一带 `Content-Security-Policy`（脚本只允许同源）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 和 `Permissions-Policy`。

## 本地开发

```bash
npm install
npm run dev        # wrangler dev
# 或者不装 wrangler，用纯 Node 适配器：
npm run dev:node   # http://127.0.0.1:8787
```

测试不依赖网络，也不需要 `npm install`：`tests/` 里会 stub 上游 `fetch`，直接调用 Worker 的 `fetch` 处理器。

```bash
npm test        # node --test，接口 + 前端纯函数
npm run check   # 语法检查
```

UI 冒烟需要先 `npm install`（只装 `playwright-core`，不下载浏览器），并准备一个本机 Chrome：

```bash
npm run smoke                  # 自动起 dev server + headless Chrome，走完首页/搜索/详情/片匣/设置
CHROME_BIN=/path/to/chrome npm run smoke
```

它会检查路由是否渲染、详情页换线与选集、收藏按钮，并把 JS 异常当失败；第三方片源的超时/跨域只记为提示，不影响结论。README 里的截图也是同一套工具生成的：`npm run shots`。

## 电视模式

URL 加 `?tv=1`，或者 UA 里带 `TvHubTV`，页面会切到 1080p 大屏布局：

- 节点只按 `html.tv` 生效，普通网页完全不受影响；TV 模式下隐藏底部标签栏和页脚，顶栏额外保留「片源」入口，卡片字号与网格按 6 列重排。
- 详情页是电视单独一版：标题、年份 / 类型 / 片源数和「播放 / 收藏 / 片源 / 选集」压在播放器上方一行，播放器按 16:9 撑满剩余高度，960×540 下不用滚动就能看全；网页端仍是竖版海报 + 标题在播放器下方的分栏版式，两边只共用取源和播放逻辑。
- 遥控器方向键做空间导航，OK/Enter 触发点击，返回键/ Escape 逐层退回；返回列表时会回到上次那张卡片。
- 播放器上左右键快进/快退 10 秒，空格暂停/继续；播放开始后焦点自动交给 `<video>`，由系统控件接管声音与全屏。
- TV 模式的片源不走 `/api/sources`，而是读 `/api/config`：按站点上的 `tv` 开关决定默认启用哪些源，`rules.concurrency` 控制搜索并发。社区源带 `api` 时直接当自定义源处理。
- 配置里只有内建源的 `id` 和展示用 `host`，上游地址仍然只在 Worker 内部使用。

APK 壳（WebView + ExoPlayer）见下节。

### Android 电视端（APK）

`android/` 是一个 WebView + ExoPlayer 的壳，只通过 GitHub Release 分发，不上架应用商店：

- 网页负责搜索、详情、选集、换源与进度；壳只做两件事：整屏跑网页，以及在网页调用 `window.TvHubNative.play()` 时用原生 ExoPlayer 播 m3u8/mp4。视频交给盒子硬解，避开电视 WebView 的软解和 HLS 兼容问题。
- 壳把 UA 加上 `TvHubTV/1.0`，启动 URL 固定带 `?tv=1`；网页用能力检测（有没有 `TvHubNative.play`）决定走原生播放还是浏览器 `<video>`，不依赖壳版本号。
- 遥控器：方向键移动焦点，OK 触发点击；播放页左右键 ±10 秒、OK 暂停/继续；返回键先交给网页退一层，网页退不动时退出应用。
- 启动时问一次 `/api/tv/latest?current=<版本>`，有新版本弹窗展示更新说明；点「下载更新」由系统下载器下载，完成后直接调起安装器（首次需要在系统设置里允许 TvHub 安装未知应用）。
- 壳每秒回传播放进度，网页沿用原有逻辑落盘、自动跳片尾并切下一集；在播放页按返回会先存进度再回详情页。
- 桌面图标与电视横幅由 `npm run icons` 生成（headless Chrome 渲染 `scripts/gen-icons.mjs` 里的 logo，输出 `mipmap-*/ic_launcher.png`、自适应图标前景和 `drawable-xhdpi/tv_banner.png`）；改网页 logo 时同步改脚本里的图形并重跑。

构建（JDK 17 + Android SDK，`android/local.properties` 里写 `sdk.dir`）：

```bash
cd android
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

换站点不用改代码：`./gradlew assembleDebug -PtvhubUrl="https://example.com/?tv=1"`。版本号同理：`-PversionName=1.2.0 -PversionCode=10200`，不传就用 `1.0.0 / 1`。

正式签名放 `android/keystore.properties`（已 gitignore，字段 `storeFile` / `storePassword` / `keyAlias` / `keyPassword`）。没有配置时 release 包回退 debug 签名，只够自测；正式分发前必须补上，否则以后换签名会导致老用户无法覆盖安装。

### 发布新版本

正式包由 `.github/workflows/android.yml` 出：推 `v1.2.0` 这样的标签会自动用 Secrets 里的签名打包，校验证书不是 `CN=Android Debug` 后，把 `tvhub-1.2.0-universal.apk` 和 `.sha256` 挂到同名 Release；在 Actions 里手动触发（填版本号）只留工作流产物，方便先验构建——没配签名 Secrets 时自动降级成 debug 包，不会建 Release。

发版就是 `git tag v1.2.0 && git push origin v1.2.0`。**产物名 `tvhub-<版本>-universal.apk` 是壳内更新的约定**：`/api/tv/latest` 走 atom 兜底时会按这个格式拼下载直链，改工作流里的命名要同步改 Worker。

需要四个仓库 Secrets：

| Secret | 内容 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | 签名 keystore 的 base64 |
| `ANDROID_STORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | key 别名 |
| `ANDROID_KEY_PASSWORD` | key 密码 |

生成并录入：

```bash
keytool -genkeypair -v -keystore tvhub-release.jks -alias tvhub \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=TvHub, O=shenzjd, C=CN"
base64 tvhub-release.jks    # 输出的整段粘到 ANDROID_KEYSTORE_BASE64
```

`versionName` 取自标签（`v1.2.0` → `1.2.0`），`versionCode` 按 `1.2.0 → 10200` 生成，不用手改 Gradle。**keystore 必须另存一份**：丢了就再也发不出能覆盖安装的更新。

桥接契约：

| 方向 | 接口 | 说明 |
| --- | --- | --- |
| 网页 → 壳 | `TvHubNative.getShellInfo()` | 返回 `{name,version,platform,sdk,player,tv}` |
| 网页 → 壳 | `TvHubNative.play(payload)` | `{session,url,title,startTime,referer,userAgent}` |
| 网页 → 壳 | `TvHubNative.stop()` | 关闭原生播放页 |
| 壳 → 网页 | `window.__tvhubShellEvent(json)` | `{type:'player',event:'ready\|time\|ended\|error\|closed',session,url,position,duration,playing,message}` |

`session` 由网页生成并在每次起播时变化，切集/换源时上一部片的残留事件会被丢弃，不会覆盖当前进度。

## 片源

内置片源在 `src/sources.js`，都是兼容苹果 CMS V10 的采集接口，**作为示例和自测记录提供**——别人维护的接口随时会挂、会换域名、会改内容，部署到公网时请按自己所在地的法律和平台政策，自行确认、替换或删除这份清单。

- 搜索：`GET {api}?ac=detail&wd=关键词&pg=1`
- 详情：`GET {api}?ac=detail&ids=影片ID`

接口返回 `{ list: [{ vod_id, vod_name, vod_pic, vod_year, vod_play_from, vod_play_url, ... }] }` 即可。播放地址按 `线路$$$线路`、`第01集$url#第02集$url` 的格式解析。

内置列表在 2026-12-02 实测可搜索、可拿详情、可播放。片源会失效，失效时在设置页关掉即可，或换一个新的。

选源时踩过的坑，写下来省得重复试：

- 大量标着「100% 可用」的接口（天涯、快车、丫丫、索尼、OK、牛牛、闪电、茅台）只开了列表，搜索返回「暂不支持搜索」或 `Current API forbids keyword search.`，做聚合搜索没用。
- 卧龙、天空、黑木耳、豆瓣资源等域名返回的是 Cloudflare 跳转或广告页，不是 JSON。
- 最大资源（`api.zuidapi.com`）忽略 `wd`，返回的是最新入库列表（体育赛程之类），不能当搜索源。
- 量子（`cj.lziapi.com`）与量子资源（`cj.lzcaiji.com`）返回的是同一份内容、同一个 `v.cdnlz28.com` 清单，只默认启用后者，前者作为镜像备用。
- 优质资源（`api.yzzy-api.com`）：标准路径 `inc/api_mac10.php` 会忽略 `wd`，必须用 `inc/apijson.php`，搜索和详情才正常，m3u8 直连可用。备用接口 `api.yyzy-tv.vip` 返回同一批片、同一个 `svip.high25-playback.com` 清单，价值只在接口域名互备，已作为「优质备用」默认启用。
- 鲸鱼资源（`jyzyapi.com`）与金鹰资源（`jinyingzy.com`）返回完全相同的片单和 `hd.kuktxu.com` 播放地址，同样只做接口互备，已默认启用。
- 新浪（`api.xinlangapi.com`）、虎牙（`www.huyaapi.com`）、速播（`subocj.com`）、速博（`subocaiji.com`）、红牛3（`hongniuzy3.com`）是同一份片库，区别只是 CDN：红牛走 `hn.bfvvs.com`，新浪走 `play.xluuss.com`，虎牙走 `1080p.huyall.com`。新版只把新浪、虎牙作为换线补充加进来。
- 猫眼资源（`api.maoyanapi.top`）的播放清单会 301 到成人域名，不能用，已排除。
- 淘片（`taopianapi.com`）片库独立，m3u8 在 43333 端口，同时提供 `tpiframe` 网页线路，播放器会自动走 iframe。
- MoonTV 的 `config.json` 共 10 个接口：暴风、魔都、红牛、非凡、IK 这 5 个我们已有；豪华、量子资源、非凡新域名验证后已加入；索尼和牛牛直接返回「暂不支持搜索」，IK 的 `from/ikm3u8` 子路径与现有 iKun 同源，作为可选项默认关闭。

社区里有几个值得定期看的清单，源失效时从这些地方捞新的：

- [tongmaoa/LunaTV-config](https://github.com/tongmaoa/LunaTV-config) 的 `report.md`：每日探测 80 个 CMS 接口的可用率
- [jiji262/awesome-tvbox](https://github.com/jiji262/awesome-tvbox)：TVBox 生态索引
- [guoymwork/apple-cms-collector](https://github.com/guoymwork/apple-cms-collector)：批量搜索活跃采集站

拿到新地址后，用 `GET {api}?ac=detail&wd=沙丘` 自测：能返回 JSON、`list` 里的片名确实包含关键词、`vod_play_url` 里有能打开（HTTP 200、内容是 `#EXTM3U`）的 m3u8，三条都满足再加进 `src/sources.js`。

自定义片源也可以直接在页面里添加，存在 `localStorage`，不需要改代码。接口地址只接受 http/https，路径需要看起来像采集接口（含 `api`/`vod`/`provide`，或以 `.php`、`/` 结尾），域名默认不限制；想收紧就配 `ALLOWED_SOURCE_HOSTS`。

新增内置源后，把 `src/sources.js` 里的 `SOURCES_VERSION` 加 1，老用户的本地配置才会合并新源。

## TVBox 订阅

设置 `TVBOX_PASSWORD` 后，把下面的地址填进 TVBox 的订阅/配置：

```
https://你的域名/api/tvbox/config?pwd=你的口令
```

返回的是 TVBox 的 `sites` 结构，内容就是 `src/sources.js` 里的内置片源。不设置 `TVBOX_PASSWORD` 时接口返回 403，避免片源清单被公开抓取；口令建议用一长串随机字符，并在 Cloudflare 控制台给 `/api/tvbox/*` 加一条速率限制。

这个接口只导出片源，不代理播放，也不改变网页端行为。自定义片源存在浏览器 localStorage 里，不会出现在 TVBox 配置中。

反过来，网页端也能从 TVBox 配置导入片源：在设置页底部粘贴配置地址，Worker 通过 `/api/tvbox/import` 代取并解析 `sites[]`，只保留 `type=1` 的 CMS 站点（`type=3` 的 spider 需要 JS 运行时，不支持），勾选后存为自定义片源。默认片源不变；同一接口的 http/https 写法会去重，已经在用的地址标为「已添加」。多仓配置需要换成具体线路的配置地址。

如果给 Worker 配了 `ALLOWED_SOURCE_HOSTS`，记得把导入站点的域名一起加进去，否则搜索会返回 403。

配置框上方还有一排「常用接口」预设，来自 [tvbox.shenzjd.com](https://tvbox.shenzjd.com/) 的接口清单（`/api/tvbox/presets`，服务端取回并缓存 30 分钟），点一下直接读取，不用手打地址。导航站最近一次检测没通过的接口会淡化显示，仍然可以点开试；清单拉取失败时只保留手工粘贴。

## 配置中心

`GET /api/config` 返回一份可以公开的配置，TV 壳、TV 网页模式和社区订阅共用同一份：

- `sites[]` 只给 `id`（内建源）或 `api`（社区源）。内建源的上游地址留在 Worker，不会出现在响应里。
- `home.boards` 是首页排行 tab 的榜单定义，`rules` 是搜索并发、线路数、测速超时等默认值，`shell` 给壳保留最低版本和下载地址。
- `lives` / `pars` 先留空，占位给后面的直播和网页解析。

改配置不用发版：在 Cloudflare 控制台建一个 KV 命名空间，绑定为 `TVHUB_CONFIG`，键 `config` 放一份补丁 JSON：

```json
{
  "version": 12,
  "updatedAt": "2026-12-03T12:00:00Z",
  "rules": { "concurrency": 4 },
  "sites": [{ "key": "bfzy", "enabled": false }],
  "disableSources": ["360zy"]
}
```

补丁是增量合并：`sites` 按 `key` 覆盖字段或追加社区源，`disableSources` 一键下线；`home`、`rules`、`shell` 做浅合并，其余内建源保持不变。KV 读失败或 JSON 坏了会退回代码里的默认配置并打日志，接口不会因此 500。响应带 ETag 和 60 秒缓存，内容变了下一个请求就能拿到。

多订阅沿用 TVBox 的多仓包装格式，壳按顺序拉取后合并，先出现的优先（官方站点不会被社区配置顶掉）：

```json
{ "urls": [
  { "name": "官方", "url": "https://你的域名/api/config" },
  { "name": "社区", "url": "https://example.com/tvhub.json" }
] }
```

临时调试也可以不建 KV，直接在 Worker 变量里填 `TVHUB_CONFIG_JSON`（同一份补丁 JSON，优先级低于 KV）。

## 榜单片单从哪来

首页分类 tab 后面那组排行入口（Top 250 / 热播剧 / 番剧 / 热门综艺），电影 / 电视剧 / 动漫 / 综艺分别对应豆瓣的「Top 250 / 热播剧集 / 动画番剧 / 热门综艺」。数据来自豆瓣公开接口（`m.douban.com/rexxar/api/v2/subject_collection/<集合>/items`），Worker 侧 `/api/discover` 拉取并归一化成 `{ title, year, area, genres, cover, backdrop, rate, episodes, rank, kind }`，同时带上整个榜单的 `total`，边缘缓存 6 小时。它只提供陈列用的元数据（海报、横版剧照、评分、年份、地区、类型），不提供播放地址；点卡片仍然是去采集片源里搜。短剧暂时没有对应榜单，只显示「最新」。

点排行 tab 时取 `/api/board` 的第一页 60 条，带排名角标，结果按榜单 id 缓存在内存里；完整榜单页已经删掉，页脚不再给「查看完整榜单」。旧的分类页、榜单页入口（`#/browse/<type>`、`#/discover`、`#/board/<id>`）统一回首页，老链接不会白屏。

电视盒子上的影视 App 常用 TMDB 做这件事，数据更全、有英文简介和剧照，但要申请 API Key，且大陆网络访问不稳。TvHub 选豆瓣是因为它不需要 Key、中文简介和评分更贴合中文片名，缺点是接口非官方、随时可能变。

想用 TMDB：申请 Key 后填进 Worker 变量 `TMDB_API_KEY`（v3 key）或 `TMDB_TOKEN`（v4 Read Access Token），不用改代码。此时各分类的榜单改为 TMDB 的「热门剧集 / 高分电影 / 综艺 / 番剧」，海报走 `image.tmdb.org` 的 w342 图，横版剧照走 w1280；首页也据此启用 banner 和精选卡。TMDB 拉不到（网络不通、Key 失效）时榜单退回豆瓣，首页隐藏 banner、只显示分类网格。

榜单取不到时，首页网格里只显示错误提示，切回分类 tab 就能继续看最新入库。

## 首页分类从哪来

首页按「banner + 精选横排 + 观看记录单行网格 + 分类 tab 网格」组织：banner 和精选卡的数据来自上一节的 TMDB 榜单，横版剧照只在配置 Key 时显示；下方的分类网格直接问采集站要内容，点分类 tab 切到该 type 的最新入库；点排行 tab 换成该榜单的第一页。

分类数据不依赖豆瓣，也不靠手写片单。苹果 CMS 的顶层类目（电影片、连续剧、综艺片）经常没有直属内容，真正有片的是叶子类目（动作片、国产剧、大陆综艺、国产动漫），所以 `/api/browse` 先取一次 `ac=list` 拿到该源的类目表，筛出对应分类的叶子类目，再按 `ac=videolist&t=<type_id>&pg=<页码>` 拉一页，同一个源最多并两个类目。类目表缓存 6 小时，内容缓存 10 分钟。

浏览器会把已启用片源里优先级最高的 8 个并发问一遍，按「片名 + 年份」合并、去掉年份写进片名的重复项，再按年份倒序排版。首页分类网格每页最多展示 48 部，滚到底继续翻页。单个源返回空或超时只影响它自己，其余源照常出片。分类只收电影、电视剧、动漫、综艺、短剧，成人向、纪录片和解说类会在归类和过滤阶段被排除。

同一条链路的分类参数是 `ac=videolist&t=`，所以换片源、换分类都不需要额外适配；但上游的类目 id 和命名并不统一，`/api/browse` 会在类目名上做归一化匹配，匹配不到时退回最新列表按 `type_name` 过滤，保证页面不会因为某个源的类目表异常而整块空掉。

## API

| 路径 | 说明 |
| --- | --- |
| `GET /api/sources` | 默认片源列表和版本号（只返回 id、名称、域名和开关，不含上游地址） |
| `GET /api/config` | 公开配置（站点只给 `id`，供 TV 壳和社区订阅使用；带 ETag，KV 覆盖后一分钟内生效） |
| `GET /api/search?source=bfzy&wd=庆余年&page=1` | 单源搜索，返回归一化后的条目 |
| `GET /api/search?url=https://.../api.php/provide/vod/&wd=庆余年` | 自定义源搜索 |
| `GET /api/detail?source=bfzy&id=139284` | 单源详情，返回线路和分集 |
| `GET /api/browse?source=bfzy&cat=movie&page=1` | 首页分类：按采集站的叶子类目取一页内容（`cat` 为 movie / series / anime / variety / short；类目不全时退回最新列表过滤） |
| `GET /api/ping?source=bfzy` | 测速/探活 |
| `GET /api/probe?u=<encodeURIComponent(播放地址)>&r=bfzy` | 服务端 HTTP 可达检查（`r` 为内置源 id，用于带源站 Referer；只接受视频地址，私有地址会拦截，成功结果缓存 2 分钟；前端排序改用在浏览器里真实试播） |
| `GET /api/m3u8?u=<encodeURIComponent(清单地址)>&r=bfzy` | m3u8 清单代理（带上源站 Referer，把相对地址改写成源站绝对地址；只接受 m3u8，1MB 上限，不缓存） |
| `GET /api/discover` | 首页 banner 与排行 tab 的片单（豆瓣公开榜单，边缘缓存 6 小时；配了 TMDB Key 则走 TMDB） |
| `GET /api/board?board=top250&page=1&size=60` | 榜单分页（首页排行 tab 取第一页；`size` 12–60；返回 `total`、`hasMore` 和带 `rank` 的条目） |
| `GET /api/img?u=<encodeURIComponent(海报URL)>&r=bfzy` | 海报代理（只接受位图，SVG 等类型返回 415） |
| `GET /api/tvbox/config?pwd=xxx` | TVBox 订阅配置（需先设置 `TVBOX_PASSWORD`，返回内置片源的 `sites` 列表） |
| `GET /api/tvbox/import?url=<encodeURIComponent(配置地址)>` | 代取 TVBox 配置并解析出可导入的 CMS 站点（只返回 `type=1`，按域名+路径去重，最多 80 条） |
| `GET /api/tvbox/presets` | TVBox 导航站的接口清单（过滤 `category=api`，带上最近一次检测状态；上游固定、无参数，边缘缓存 30 分钟） |
| `GET /api/tv/latest?current=1.0.0` | 电视壳更新检查：代理 GitHub Release，返回版本号、更新说明和 apk 直链；仓库还没发布过时返回空结果而不是报错；边缘缓存 10 分钟（空结果只缓存 1 分钟） |

所有接口都做了上游超时（搜索 5 秒、详情 10 秒、清单 8 秒、图片 10 秒、线路探测 5 秒、片库 8 秒）、响应大小上限（JSON 3MB、清单 1MB、海报 8MB）、私有地址拦截和协议校验。搜索和详情的归一化结果会写进 Cache API：搜索 10 分钟（空结果只缓存 2 分钟，避免冷门词每次都把 28 个上游打一遍）、详情 30 分钟、片库 10 分钟；图片 7 天。缓存键带 `CACHE_SCHEMA` 版本，归一化结构变更时整体失效。同一 isolate 内对同一个缓存键的并发请求只回源一次（浏览器一次搜索会同时打 28 个源）。搜索/详情响应另外带 60 秒 / 5 分钟的浏览器缓存，重复搜索不再回到边缘节点。

更新检查优先走 GitHub API；匿名请求按出口 IP 限流，Worker 的共享出口基本都会吃 403，这时自动退回发布页的 `releases.atom`（不吃 API 限流），版本号和说明从订阅里取，apk 直链按 CI 的固定命名 `tvhub-<版本>-universal.apk` 拼出来并用 HEAD 确认产物已上传。给 Worker 配 `GITHUB_TOKEN` Secret 可以走回完整接口（不需要，配了更精确）。

`/api/m3u8` 只改写播放清单：分片、密钥和 init 分片都换成源站绝对地址直连，只有子清单继续走代理。清单请求失败时播放器会自动回退直连一次；代理本身不解决分片的 Referer/CORS 限制。

搜索在零结果且片名带年份/季数/括号注释时会自动降级重试，成功时响应里多一个 `fallbackQuery` 字段。失败响应统一是 `{ ok: false, error, code }`，`code` 取值 `timeout`、`network`、`upstream`、`bad_payload`、`too_large`、`not_found` 等，前端据此在错误面板里汇总「超时 / 网络错误 / 源站异常」。

## 目录结构

```
src/index.js            Worker 入口：路由、处理器、安全头
src/lib/errors.js       HttpError（状态码 + 机器可读 code）
src/lib/http.js         超时 fetch、受限读取、CORS、JSON 响应
src/lib/url.js          公网地址校验、私有 IP 判断、m3u8 地址识别
src/lib/maccms.js       苹果 CMS 字段归一化、线路与选集解析
src/lib/manifest.js     m3u8 清单改写
src/lib/cache.js        Cache API 封装：schema、并发回源合并、TTL 策略
src/lib/text.js         上游文本清洗
src/sources.js          默认片源
src/search-title.js     零结果时把带年份/季数的片名降级成主标题
src/discover.js         首页片单与榜单接口（豆瓣公开榜单 / TMDB）
public/index.html       页面骨架
public/app.js           入口：初始化、路由分发、全局事件
public/lib/text.js      前端纯文本/URL 工具（不碰 DOM，可在 Node 里测）
public/lib/group.js     片名分组与相关性排序（不碰 DOM，可在 Node 里测）
public/lib/store.js     全局 state + localStorage 读写
public/lib/ui.js        #app 容器、图标、标题、toast
public/lib/api.js       搜索/详情请求、并发池、图片地址
public/lib/media.js     媒体地址/线路展示的纯计算（类型、代理清单、测速文案）
public/lib/hls.js       hls.js 按需加载与预热
public/lib/nav.js       路由跳转（openTitle / openGroup）
public/lib/categories.js 分类与榜单映射
public/lib/tv.js       电视模式：布局开关、遥控器空间导航、返回层级
public/lib/shell.js     电视壳桥接：能力检测、原生播放调用、壳事件分发
public/lib/favorites.js 收藏动作
public/lib/source-list.js 片源列表加载与持久化
public/views/home.js    首页（banner / 精选 / 观看记录 / 分类与排行 tab）
public/lib/catalog.js   片库取数、跨源合并与海报卡（首页分类 tab 用）
public/views/search.js  搜索结果、筛选、排序
public/views/detail.js  详情页：多源取片、匹配合并、页面骨架、事件绑定
public/views/lines.js   线路获取、合并、试播编排、自动选线
public/views/line-panel.js 线路面板与播放状态条
public/views/media-test.js  浏览器内真实试播（hls.js / 原生 video）
public/views/player.js  播放器：起播、换源、选集、进度、片头片尾
public/views/library.js 我的片匣
public/views/sources.js 设置页：片源管理与播放偏好
public/styles.css       样式
public/favicon.svg      站标
public/vendor/          本地托管的 hls.js light
scripts/dev-server.mjs  纯 Node 本地开发服务器（模拟 Workers Assets 和 Cache API）
scripts/smoke.mjs       UI 冒烟（headless Chrome）
scripts/screenshots.mjs README 截图
android/                Android 电视壳（WebView + ExoPlayer，见「电视模式」）
tests/                  node:test：Worker 接口 + 前端纯函数
docs/screenshots/       README 截图
.github/workflows/ci.yml CI：语法检查 + 测试
wrangler.toml           Workers + Static Assets 配置
```

## 已知限制

- 片源都是第三方采集接口，可用性、画质、广告和内容都不受本项目控制；本项目不存储、不转码任何影片。
- 部分网页线路是 HTTP，HTTPS 页面里的 iframe 会被浏览器拦截；这类线路会排在直连 m3u8 后面。
- HTTPS 页面里的 http 直链（m3u8/mp4）会被浏览器按混合内容拦截，排序时已降权并标为「需 https」。
- 网页线路无法可靠判断播放失败，只能提示手动换源；直连 m3u8 的失败会自动换。
- m3u8 清单代理只解决清单层的 403/跨域；分片请求由浏览器直连源站，如果 CDN 对分片也校验 Referer，仍然会播不了。
- 片头片尾跳过只对直连 m3u8/mp4 生效，网页 iframe 控制不到播放进度。
- 线路试播走真实播放路径，会实际拉取首个分片（每条约 1–3MB），自动和手动测速都会覆盖全部可试线路；起播后改为单条排队，不抢正片带宽，移动网络下仍会多耗一点流量。无 MSE 的浏览器只测到元数据；网页线路不参与。
- 详情首屏向排序靠前的 8 个片源取播放地址；一条线路都没取到时会自动继续往后试。
- 搜索每个源只取第一页（最多 40 条），适合找片，不适合做全量索引。
- 没有账号体系，换设备/清浏览器数据后收藏和进度会丢失。
- 没有弹幕。弹幕需要单独部署 danmu_api 并由 Worker 代理，还要处理片名/集数映射和网页线路拿不到时间轴的问题，暂不计划。
- 自定义片源默认不限制域名，公开部署建议配 `ALLOWED_SOURCE_HOSTS` 或速率限制，避免 Worker 被当成公共代理。

## 后续优化

1. 片源健康度：服务端定时探活所有源，自动降权或摘除连续失败的源，而不是等用户发现搜不到。
2. 公开部署时给 `/api/*` 配 Cloudflare 速率限制规则。Worker 内部不适合做全局限流：多个 isolate 内存不共享，统计不准。
3. 搜索目前由浏览器并发打 28 个源，换来渐进渲染和按源缓存命中；如果要降低移动端请求数，可以加服务端聚合接口，代价是首屏要等最慢的源。

## 声明

本项目只做搜索结果聚合，不提供、不存储、不分发影片文件。`src/sources.js` 中的接口清单是公开采集接口的示例与自测记录，不代表本项目推荐或保证其内容合法性。影视内容的版权归各自权利人所有，请仅在合法范围内使用。部署到公网前请自行评估所在地法律和平台政策风险。

This product uses the TMDB API but is not endorsed or certified by TMDB.

## License

[MIT](LICENSE)
