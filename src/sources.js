// 影视源：兼容苹果 CMS V10（MacCMS）的采集接口。
// 只要接口支持 ?ac=detail&wd=关键词 与 ?ac=detail&ids=ID，就能加进来。
// priority 越小越先请求，数字相同按数组顺序。

export const SOURCES_VERSION = 2

export const SOURCES = [
  { id: 'bfzy', name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod/', priority: 1, enabled: true, note: 'm3u8 直连，速度稳定' },
  { id: '360zy', name: '360资源', url: 'https://360zy.com/api.php/provide/vod/', priority: 2, enabled: true, note: 'm3u8 直连' },
  { id: 'ikun', name: 'iKun资源', url: 'https://ikunzyapi.com/api.php/provide/vod/', priority: 3, enabled: true, note: 'm3u8 直连' },
  { id: 'bdzy', name: '百度云资源', url: 'https://api.apibdzy.com/api.php/provide/vod/', priority: 4, enabled: true, note: 'm3u8 直连' },
  { id: 'wujin', name: '无尽资源', url: 'https://api.wujinapi.com/api.php/provide/vod/', priority: 5, enabled: true, note: 'm3u8 直连' },
  { id: 'ruyi', name: '如意资源', url: 'https://cj.rycjapi.com/api.php/provide/vod/', priority: 6, enabled: true, note: '线路多，更新快' },
  { id: 'aidan', name: '爱蛋资源', url: 'https://lovedan.net/api.php/provide/vod/', priority: 7, enabled: true, note: '线路多' },
  { id: 'modu', name: '魔都资源', url: 'https://www.mdzyapi.com/api.php/provide/vod/', priority: 8, enabled: true, note: 'm3u8 直连' },
  { id: 'jisu', name: '极速资源', url: 'https://jszyapi.com/api.php/provide/vod/', priority: 9, enabled: true, note: 'm3u8 与网页线路' },
  { id: 'uku', name: '优酷资源', url: 'https://api.ukuapi.com/api.php/provide/vod/', priority: 10, enabled: true, note: '网页线路为主' },
  { id: 'hongniu', name: '红牛资源', url: 'https://www.hongniuzy2.com/api.php/provide/vod/', priority: 11, enabled: true, note: '网页线路为主' },
  { id: 'guangsu', name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod/', priority: 12, enabled: true, note: '网页线路为主' },
  { id: 'ffzy', name: '非凡资源', url: 'http://ffzy5.tv/api.php/provide/vod/', priority: 13, enabled: true, note: '老牌采集站' },
  { id: 'dytt', name: '电影天堂', url: 'http://caiji.dyttzyapi.com/api.php/provide/vod/', priority: 14, enabled: true, note: '老片资源多' },
  { id: 'jinying', name: '金鹰资源', url: 'https://jinyingzy.com/api.php/provide/vod/', priority: 15, enabled: true, note: 'm3u8 直连，新片跟进快' },
  { id: 'iqiyi', name: '爱奇艺资源', url: 'https://iqiyizyapi.com/api.php/provide/vod/', priority: 16, enabled: true, note: '片库偏少，带片头水印' }
]

export function publicSources() {
  return SOURCES.map(({ id, name, url, priority, enabled, note }) => ({ id, name, url, priority, enabled, note }))
}
