# 影匣 · 全网影视聚合搜索

影匣是一个部署在 Cloudflare Workers 上的影视聚合搜索站。它把多个「苹果 CMS V10」采集接口的搜索结果合并成一张片单，按片名和年份分组，点进去能同时拿到多个片源的线路，优先播放直连 m3u8，失败自动换源。

界面是深色影院风，默认中文，不需要登录。收藏、观看进度和片源设置都存在浏览器本地。

> 这是对 [9600bits/mujian](https://github.com/9600bits/mujian) 的思路复刻与重写，没有复制它的代码。原项目是单文件 Worker；影匣改成了「Worker API + 静态前端」，并补上了多源详情合并、自动换源、图片代理和片源管理。

## 和幕间的差别

| | 幕间 mujian | 影匣 |
| --- | --- | --- |
| 形态 | 一个 3.7MB 的 `worker.js`，页面、海报、字体全塞在里面 | `src/index.js` + `public/` 静态资源，Worker 约 15KB |
| 海报 | 250 张豆瓣海报以 base64 内嵌 | 不内置海报，搜索时经 `/api/img` 代理，解决防盗链和混合内容 |
| 搜索 | 浏览器逐源请求，原始 JSON 原样透传 | 浏览器并发请求，Worker 归一化成统一字段并做边缘缓存 |
| 合并 | 按片名分组 | 按片名 + 年份分组，同名不同年不混在一起 |
| 详情 | 搜索结果里已带播放地址 | 点开后再按 `ids` 拉详情，页面更轻 |
| 换源 | 同一部片的不同来源散落在结果里 | 一次取多个源的线路，合并成线路列表，按 m3u8/https/集数排序 |
| 播放失败 | 手动换源 | 自动换到下一线路，并尽量对齐同一集 |
| 首页 | 豆瓣 Top 250 海报墙 | 编辑片单手写卡片 + 继续观看，不占包体 |
| 弹幕 | 支持本地导入和在线匹配 | 暂未做，接口位置已留好 |
| 片源 | 30 多个默认源 | 14 个实测可用的默认源，支持在页面里增删/排序/测速 |

## 功能

- 多源并发搜索：默认 14 个片源，6 路并发，结果渐进渲染。
- 智能分组：片名归一化后按年份合并；同一片源的多条重复结果只保留信息最全的一条。
- 筛选与排序：类型、年份、相关度 / 片源数 / 年份。
- 多线路详情：点开一部片，同时向最多 8 个片源请求详情，合并线路并去重。
- 播放器：m3u8 用本地托管的 hls.js（Safari 走原生 HLS），mp4 直连，其余线路用 iframe。
- 自动换源：直链播放失败时，自动找下一个有同一集的线路；全部失败才停。
- 观看进度：记录看到第几集、播放到哪一秒，首页「继续观看」可恢复。
- 收藏：本地收藏片单，不需要账号。
- 片源管理：启停、排序、测速、添加自定义采集接口、恢复默认。
- 图片代理：统一走 `/api/img`，带边缘缓存和大小限制，避免海报 403 与 http 混合内容。
- 轻量部署：`npx wrangler deploy` 一条命令，使用 Workers Static Assets。

## 快速开始

需要 Node.js 18+ 和 Cloudflare 账号。

```bash
npm install
npm run dev        # wrangler 本地开发
# 或者不装 wrangler，用纯 Node 适配器：
npm run dev:node   # http://127.0.0.1:8787
```

部署：

```bash
npm run deploy
# 等价于 npx wrangler deploy
```

首次部署后，Wrangler 会输出 `*.workers.dev` 地址。想绑自己的域名，在 Cloudflare 控制台给这个 Worker 加 Custom Domain。

## 配置

在 Cloudflare 控制台打开 Worker 的 **Settings → Variables and Secrets**，添加后重新部署或保存生效。

| 变量 | 作用 |
| --- | --- |
| `ALLOWED_SOURCE_HOSTS` | 可选。允许自定义片源使用的域名，逗号分隔，例如 `api.example.com,api.example.org`。不填则不限制。内置片源不受影响。 |
| `ALLOWED_ORIGIN` | 可选。允许跨域读取 API 的站点源，逗号分隔。默认只允许同源。 |

公开部署强烈建议设置 `ALLOWED_SOURCE_HOSTS`。因为「添加自定义片源」会把 URL 传给 Worker，不限制时它相当于一个只放行类 MacCMS 路径的公开代理。

## 片源

内置片源在 `src/sources.js`，都是兼容苹果 CMS V10 的采集接口：

- 搜索：`GET {api}?ac=detail&wd=关键词&pg=1`
- 详情：`GET {api}?ac=detail&ids=影片ID`

接口返回 `{ list: [{ vod_id, vod_name, vod_pic, vod_year, vod_play_from, vod_play_url, ... }] }` 即可。播放地址按 `线路$$$线路`、`第01集$url#第02集$url` 的格式解析。

内置列表在 2026-12-02 实测可搜索、可拿详情、可播放。片源会失效，失效时在「片源」页关掉即可，或换一个新的。

自定义片源也可以直接在页面里添加，存在 `localStorage`，不需要改代码。接口地址只接受 http/https，且路径需要看起来像采集接口（含 `api`/`vod`/`provide`，或以 `.php`、`/` 结尾）。

新增内置源后，把 `src/sources.js` 里的 `SOURCES_VERSION` 加 1，老用户的本地配置才会合并新源。

## API

| 路径 | 说明 |
| --- | --- |
| `GET /api/sources` | 默认片源列表和版本号 |
| `GET /api/search?source=bfzy&wd=庆余年&page=1` | 单源搜索，返回归一化后的条目 |
| `GET /api/search?url=https://.../api.php/provide/vod/&wd=庆余年` | 自定义源搜索 |
| `GET /api/detail?source=bfzy&id=139284` | 单源详情，返回线路和分集 |
| `GET /api/ping?source=bfzy` | 测速/探活 |
| `GET /api/img?u=<encodeURIComponent(海报URL)>&r=bfzy` | 海报代理 |

所有接口都做了 8 秒上游超时、3MB 响应上限、私有地址拦截和协议校验。搜索和详情的归一化结果会写进 Cache API：搜索 10 分钟（空结果不缓存），详情 30 分钟；图片 7 天。

## 目录结构

```
src/index.js          Worker：路由、聚合、归一化、缓存、安全校验
src/sources.js        默认片源
public/index.html     页面骨架
public/app.js         前端：路由、搜索、详情、播放器、片源管理
public/styles.css     样式
public/favicon.svg    站标
public/vendor/        本地托管的 hls.js light
scripts/dev-server.mjs 纯 Node 本地开发服务器（模拟 Workers Assets 和 Cache API）
wrangler.toml         Workers + Static Assets 配置
```

## 已知限制

- 片源都是第三方采集接口，可用性、画质、广告和内容都不受本项目控制；本站不存储、不转码任何影片。
- 部分网页线路是 HTTP，HTTPS 页面里的 iframe 会被浏览器拦截；这类线路会排在直连 m3u8 后面。
- 网页线路无法可靠判断播放失败，只能提示手动换源；直连 m3u8 的失败会自动换。
- 搜索每个源只取第一页（最多 40 条），适合找片，不适合做全量索引。
- 没有账号体系，换设备/清浏览器数据后收藏和进度会丢失。
- 没有弹幕。需要的话可以接 [danmu_api](https://github.com/huangxd-/danmu_api)，播放器位置已经留出来了。
- 自定义片源功能在未设置 `ALLOWED_SOURCE_HOSTS` 时存在被当作代理滥用的风险，公开部署请限制域名。

## 声明

本项目只做搜索结果聚合，不提供、不存储、不分发影片文件。影视内容的版权归各自权利人所有，请仅在合法范围内使用。部署到公网前请自行评估所在地法律和平台政策风险。
