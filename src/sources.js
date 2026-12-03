// 影视源：兼容苹果 CMS V10（MacCMS）的采集接口。
// 只要接口支持 ?ac=detail&wd=关键词 与 ?ac=detail&ids=ID，就能加进来。
// priority 越小越先请求，数字相同按数组顺序。

export const SOURCES_VERSION = 8

export const SOURCES = [
  { id: 'bfzy', name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod/', priority: 1, enabled: true, note: 'm3u8 直连，速度稳定' },
  { id: '360zy', name: '360资源', url: 'https://360zy.com/api.php/provide/vod/', priority: 2, enabled: true, note: 'm3u8 直连' },
  { id: 'ikun', name: 'iKun资源', url: 'https://ikunzyapi.com/api.php/provide/vod/', priority: 3, enabled: true, note: 'm3u8 直连' },
  { id: 'hhzy', name: '豪华资源', url: 'https://hhzyapi.com/api.php/provide/vod', priority: 3, enabled: true, note: 'MoonTV 默认源，m3u8 与网页线路' },
  { id: 'bdzy', name: '百度云资源', url: 'https://api.apibdzy.com/api.php/provide/vod/', priority: 4, enabled: true, note: 'm3u8 直连' },
  { id: 'mg', name: 'MG资源', url: 'https://caiji.mgzyapi.com/api.php/provide/vod/', priority: 5, enabled: true, note: 'm3u8 直连，另有 mgtv 网页线路，含 4K 片源' },
  { id: 'wujin', name: '无尽资源', url: 'https://api.wujinapi.com/api.php/provide/vod/', priority: 5, enabled: true, note: 'm3u8 直连' },
  { id: 'ruyi', name: '如意资源', url: 'https://cj.rycjapi.com/api.php/provide/vod/', priority: 6, enabled: true, note: '线路多，更新快' },
  { id: 'lzcaiji', name: '量子资源', url: 'https://cj.lzcaiji.com/api.php/provide/vod', priority: 6, enabled: true, note: 'MoonTV 默认源，清单可达' },
  { id: 'xigua', name: '西瓜资源', url: 'https://caiji.xgzyapi.com/api.php/provide/vod/', priority: 6, enabled: true, note: 'm3u8 直连，另有西瓜播放页，以 1080P 为主' },
  { id: 'aidan', name: '爱蛋资源', url: 'https://lovedan.net/api.php/provide/vod/', priority: 7, enabled: true, note: '线路多' },
  { id: 'modu', name: '魔都资源', url: 'https://www.mdzyapi.com/api.php/provide/vod/', priority: 8, enabled: true, note: 'm3u8 直连' },
  { id: 'jisu', name: '极速资源', url: 'https://jszyapi.com/api.php/provide/vod/', priority: 9, enabled: true, note: 'm3u8 与网页线路' },
  { id: 'uku', name: '优酷资源', url: 'https://api.ukuapi.com/api.php/provide/vod/', priority: 10, enabled: true, note: '网页线路为主' },
  { id: 'ffzyapi', name: '非凡新域名', url: 'https://api.ffzyapi.com/api.php/provide/vod', priority: 10, enabled: true, note: 'MoonTV 默认源，HTTPS 新域名' },
  { id: 'hongniu', name: '红牛资源', url: 'https://www.hongniuzy2.com/api.php/provide/vod/', priority: 11, enabled: true, note: '网页线路为主' },
  { id: 'guangsu', name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod/', priority: 12, enabled: true, note: '网页线路为主' },
  { id: 'ffzy', name: '非凡资源', url: 'http://ffzy5.tv/api.php/provide/vod/', priority: 13, enabled: true, note: '老牌采集站' },
  { id: 'dytt', name: '电影天堂', url: 'http://caiji.dyttzyapi.com/api.php/provide/vod/', priority: 14, enabled: true, note: '老片资源多' },
  { id: 'jinying', name: '金鹰资源', url: 'https://jinyingzy.com/api.php/provide/vod/', priority: 15, enabled: true, note: 'm3u8 直连，新片跟进快' },
  { id: 'iqiyi', name: '爱奇艺资源', url: 'https://iqiyizyapi.com/api.php/provide/vod/', priority: 16, enabled: true, note: '片库偏少，带片头水印' },
  { id: 'yzzy', name: '优质资源', url: 'https://api.yzzy-api.com/inc/apijson.php', priority: 17, enabled: true, note: '十万级片库，m3u8 直连' },
  { id: 'qilin', name: '麒麟影音', url: 'https://www.qlys.cc/api.php/provide/vod/', priority: 18, enabled: true, note: '西瓜线路，m3u8 直连' },
  { id: 'taopian', name: '淘片资源', url: 'https://taopianapi.com/cjapi/mc/vod/json.html', priority: 19, enabled: true, note: '独立片库，m3u8 与网页线路' },
  { id: 'xinlang', name: '新浪资源', url: 'https://api.xinlangapi.com/xinlangapi.php/provide/vod/', priority: 20, enabled: true, note: '与红牛同库，xluuss 独立线路' },
  { id: 'huya', name: '虎牙资源', url: 'https://www.huyaapi.com/api.php/provide/vod/', priority: 21, enabled: true, note: '与红牛同库，huyall 独立线路' },
  { id: 'jingyu', name: '鲸鱼资源', url: 'https://jyzyapi.com/provide/vod', priority: 22, enabled: true, note: '与金鹰同库，kuktxu 线路，接口挂了可顶上' },
  { id: 'yzzy2', name: '优质备用', url: 'https://api.yyzy-tv.vip/inc/apijson.php', priority: 23, enabled: true, note: '与优质资源同库，备用接口' },
  { id: 'lziapi', name: '量子（镜像）', url: 'https://cj.lziapi.com/api.php/provide/vod', priority: 24, enabled: false, note: 'MoonTV 默认源，与量子资源同内容，默认关闭' },
  { id: 'ikunm3u8', name: 'iKun m3u8 版', url: 'https://ikunzyapi.com/api.php/provide/vod/from/ikm3u8/', priority: 25, enabled: false, note: 'MoonTV 默认源，与 iKun 同源的纯 m3u8 接口，默认关闭' },
  // 以下接口来自同类聚合站的配置，当前各有硬伤，先留作备选，默认关闭。
  { id: 'fuying4k', name: '4K路线', url: 'https://kuyingju.cc/api/fuyingapi.php?fy=4k', priority: 26, enabled: false, note: '只返回平台播放页，需要服务端解析器，暂未接入' },
  { id: 'maoyan', name: '猫眼资源', url: 'https://api.maoyanapi.top/api.php/provide/vod/', priority: 27, enabled: false, note: '可搜索，播放域名在边缘超时' },
  { id: 'subo', name: '速播资源', url: 'https://subocaiji.com/api.php/provide/vod/', priority: 28, enabled: false, note: '可搜索，清单在边缘被拦（444）' },
  { id: 'zuida', name: '最大资源', url: 'https://api.zuidapi.com/api.php/provide/vod/', priority: 29, enabled: false, note: '接口忽略关键词，只能取最新' },
  { id: 'wsyzy', name: '无水印资源', url: 'https://api.wsyzy.net/api.php/provide/vod/', priority: 30, enabled: false, note: '接口不支持关键词搜索' },
  { id: 'suoni', name: '索妮资源', url: 'https://suoniapi.com/api.php/provide/vod/', priority: 31, enabled: false, note: '接口不支持关键词搜索' },
  { id: 'niuniu', name: '牛牛资源', url: 'https://api.niuniuzy.me/api.php/provide/vod/', priority: 32, enabled: false, note: '接口不支持关键词搜索' },
  { id: 'maotai', name: '茅台资源', url: 'https://caiji.maotaizy.cc/api.php/provide/vod/', priority: 33, enabled: false, note: '接口禁止关键词搜索' },
  { id: 'dbzy', name: '豆瓣资源', url: 'https://caiji.dbzy5.com/api.php/provide/vod/', priority: 34, enabled: false, note: '采集域名连接超时' }
]

// 公开给浏览器的只保留展示所需字段：上游地址留在 Worker，配置和接口都不外泄。
export function publicSources() {
  return SOURCES.map(({ id, name, url, priority, enabled, note }) => ({
    id,
    name,
    host: sourceHost(url),
    priority,
    enabled,
    note
  }))
}

function sourceHost(value) {
  try {
    const url = new URL(value)
    return url.hostname + url.pathname
  } catch {
    return ''
  }
}
