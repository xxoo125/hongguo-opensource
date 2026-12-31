// 红果短剧电脑版 v1.7 - 主进程
// 接口层：openhongguo (Apache-2.0, github.com/beilunyang/openhongguo)
const { app, BrowserWindow, ipcMain, globalShortcut, protocol, Tray, Menu, nativeImage, dialog, session, clipboard, shell, net, powerMonitor, screen, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');
const zlib = require('zlib');

// v62：软件图标。以前任务栏显示的是 Electron 默认的原子图标——exe 没写图标、窗口也没设 icon。
// 现在统一用 build-icon.ico 那份（与安装包/托盘同一张），窗口和任务栏都显示自己的图标。
const APP_ICON = path.join(__dirname, 'renderer', 'icon.ico');
const APP_ID = 'com.shawen.hongguo';

// 封面图是 HEIC 格式，浏览器内核不认，走 hgimg:// 协议在主进程转成 JPEG
protocol.registerSchemesAsPrivileged([
  { scheme: 'hgimg', privileges: { standard: false, secure: true, supportFetchAPI: true } },
  // 解密视频流协议：<video> 可直接加载，stream 允许流式响应
  { scheme: 'hgvideo', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }
]);

// ---------- v48：数据存储位置可更换 ----------
// 默认目录（%APPDATA%\hongguo-desktop）下留一个 storage-location.json 指针文件；
// 用户换过位置后，启动时先读指针，把 userData 整个指过去——数据、封面缓存、登录分区都跟着走。
// 指针里指到的文件夹不在了（比如换了盘符/移动硬盘没插）就退回默认目录启动，不会打不开软件。
const DEFAULT_USER_DATA = app.getPath('userData');
function readStoragePointer() {
  try {
    const p = path.join(DEFAULT_USER_DATA, 'storage-location.json');
    if (!fs.existsSync(p)) return null;
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (j && j.dir && path.resolve(j.dir) !== path.resolve(DEFAULT_USER_DATA) && fs.existsSync(j.dir)) return path.resolve(j.dir);
  } catch (e) { /* 指针损坏就按默认目录启动 */ }
  return null;
}
// v48：装在 D 盘（或其它非 C 盘）时，数据默认也放到同盘的 hongguo-desktop\data，别都堆在 C 盘。
// 第一次这么干时把 C 盘里已有的观看记录/收藏/登录一起搬过去，旧封面缓存清掉腾空间。
function autoDataDirForInstall() {
  if (process.platform !== 'win32') return null;
  try {
    const root = path.parse(path.resolve(process.execPath)).root; // 例如 D:\
    if (!root || root.toUpperCase() === 'C:\\') return null;
    const cand = path.join(root, 'hongguo-desktop', 'data');
    if (path.resolve(cand) === path.resolve(DEFAULT_USER_DATA)) return null;
    fs.mkdirSync(cand, { recursive: true });
    const oldData = path.join(DEFAULT_USER_DATA, 'data', 'userdata.json');
    const newData = path.join(cand, 'data', 'userdata.json');
    if (fs.existsSync(oldData) && !fs.existsSync(newData)) {
      copyDirSafe(path.join(DEFAULT_USER_DATA, 'data'), path.join(cand, 'data'));
      copyDirSafe(path.join(DEFAULT_USER_DATA, 'Partitions'), path.join(cand, 'Partitions'));
      try { fs.rmSync(path.join(DEFAULT_USER_DATA, 'covers-v2'), { recursive: true, force: true }); } catch (_) {}
    }
    fs.writeFileSync(path.join(DEFAULT_USER_DATA, 'storage-location.json'), JSON.stringify({ dir: cand, ts: Date.now() }), 'utf8');
    return cand;
  } catch (e) { console.error('auto data dir failed:', e.message); return null; }
}
const CUSTOM_USER_DATA = readStoragePointer() || autoDataDirForInstall();
if (CUSTOM_USER_DATA) {
  try { app.setPath('userData', CUSTOM_USER_DATA); } catch (e) { console.error('setPath userData failed:', e.message); }
}

// v2：带版本目录，绕开旧版本可能被污染的封面缓存
const COVER_CACHE_DIR = () => path.join(app.getPath('userData'), 'covers-v2');
// 合法 JPEG 校验：FFD8 开头且 >1KB，防止把错误页/空数据当封面缓存复用
function isJpeg(buf) { return buf && buf.length > 1000 && buf[0] === 0xFF && buf[1] === 0xD8; }
// HEIC 解码并发限制：同时最多 2 个，其余排队，避免大量封面同时解码打爆内存
let heicRunning = 0;
const heicQueue = [];
function heicSlot(fn) {
  return new Promise((res, rej) => {
    const run = () => { heicRunning++; fn().then(res, rej).finally(() => { heicRunning--; const n = heicQueue.shift(); if (n) n(); }); };
    if (heicRunning < 2) run(); else heicQueue.push(run);
  });
}
const coverMem = new Map(); // url -> Buffer(jpeg)
// 内存缓存封顶：超过就淘汰最早存入的，长时间挂机不涨内存
const COVER_MEM_MAX = 120;
function coverMemSet(k, v) {
  if (coverMem.has(k)) coverMem.delete(k);
  else if (coverMem.size >= COVER_MEM_MAX) coverMem.delete(coverMem.keys().next().value);
  coverMem.set(k, v);
}

function isHeic(buf) {
  if (!buf || buf.length < 12) return false;
  return buf.slice(4, 8).toString('ascii') === 'ftyp';
}

async function fetchCover(srcUrl) {
  if (coverMem.has(srcUrl)) return coverMem.get(srcUrl);
  const cacheFile = path.join(COVER_CACHE_DIR(), crypto.createHash('md5').update(srcUrl).digest('hex') + '.jpg');
  if (fs.existsSync(cacheFile)) {
    const cached = fs.readFileSync(cacheFile);
    if (isJpeg(cached)) { coverMemSet(srcUrl, cached); return cached; }
    try { fs.unlinkSync(cacheFile); } catch (_) {} // 缓存损坏：删掉重新下载转码
  }
  const res = await fetch(srcUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36' } });
  if (!res.ok) throw new Error('封面下载失败 HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  let out;
  if (isHeic(buf)) {
    out = await heicSlot(async () => {
      const decode = require('heic-decode');
      const img = await decode({ buffer: buf });
      const jpeg = require('jpeg-js');
      return Buffer.from(jpeg.encode({ data: Buffer.from(img.data), width: img.width, height: img.height }, 82).data);
    });
  } else {
    out = buf;
  }
  try {
    if (!fs.existsSync(COVER_CACHE_DIR())) fs.mkdirSync(COVER_CACHE_DIR(), { recursive: true });
    if (isJpeg(out)) fs.writeFileSync(cacheFile, out); // 非法内容不落盘
  } catch (e) { /* 缓存写失败不影响显示 */ }
  coverMemSet(srcUrl, out);
  return out;
}

let win = null;
let tray = null;
let bossKeyAccel = '';
let hg = null; // openhongguo 客户端
let hgReady = null;

const DATA_DIR = path.join(app.getPath('userData'), 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA_FILE = path.join(DATA_DIR, 'userdata.json');
// v31：诊断文件里带上版本号，远程一眼看出用户跑的是哪版（与设置页显示保持一致）
const APP_VER = '1.8.74';
let dataSwitching = false; // 正在搬数据/重启：期间的 data:save 不写盘，避免和复制打架

function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { return { history: {}, favorites: {}, settings: {} }; }
}
function saveData(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d)); }
let store = loadData();

// 软件解码开关需在应用就绪前生效
if (store.settings && store.settings.swDecode) {
  app.commandLine.appendSwitch('disable-accelerated-video-decode');
}
// v97：看剧时偶尔整页变黑几秒又恢复——两处低风险规避，均需在应用就绪前生效：
// 1) 关掉 Chromium 的窗口遮挡计算：系统偶尔误判窗口被挡住，会暂停画面绘制，恢复时整页发黑；
// 2) 上次运行中显卡进程崩过（已自动落盘 disableGpu），本次启动改用软件显示，更稳（CPU 略高）。
// v101：Windows 上 Chromium 默认把 <video> 交给显卡「叠加层」单独显示，叠加层出毛病时正好是
// 「界面都在、进度条在走、弹幕在飘，唯独视频那一块全黑」（Chromium/NVIDIA 已知问题，社区给的
// 规避办法就是关掉视频叠加层和 DCompPresenter）。关掉后画面跟界面走同一条路渲染，开销很小。
try { app.commandLine.appendSwitch('disable-direct-composition-video-overlays'); } catch (_) {}
try { app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,DCompPresenter'); } catch (_) {}
if (store.settings && store.settings.disableGpu) {
  try { app.disableHardwareAcceleration(); } catch (_) {}
}

// ---------- 接口客户端 ----------
// v26：服务端已封匿名播放（ANONYMOUS_LIMITED），播放请求改为携带登录会话 Cookie。
// 自定义 transport 在发送前把账号会话合并进 Cookie：保留 SDK 设备 Cookie，同名项以登录会话为准；
// 运行时动态读 store.account，登录/登出无需重建客户端；未登录行为与原来完全一致。
function sessionCookie() {
  const a = store.account;
  return a && a.cookie ? String(a.cookie) : '';
}
function mergeSessionCookie(deviceCookie) {
  const sess = sessionCookie();
  if (!sess) return deviceCookie || '';
  const map = new Map();
  for (const part of String(deviceCookie || '').split(';')) {
    const kv = part.trim();
    if (!kv) continue;
    const eq = kv.indexOf('=');
    if (eq <= 0) continue;
    map.set(kv.slice(0, eq), kv.slice(eq + 1));
  }
  for (const part of sess.replace(/\s*;\s*$/, '').split(';')) {
    const kv = part.trim();
    if (!kv) continue;
    const eq = kv.indexOf('=');
    if (eq <= 0) continue;
    map.set(kv.slice(0, eq), kv.slice(eq + 1)); // 同名项以登录会话为准
  }
  return Array.from(map, ([k, v]) => k + '=' + v).join('; ');
}
// v28：捕获最近一次上新/预约列表（/reading/user/subscribe/list/v1/）的原始响应。
// 该端点本项目 sign 模块签名会被服务器静默拒（HTTP 200 空 body），SDK 自己的签名实测能通，
// 所以预约改走 SDK；这里把原始响应留下来，供诊断文件判断服务端回的是本人预约还是公开日历。
let lastSubscribeRaw = null;
// v35：播放接口 Cookie 身份模式——'merged' 设备+登录会话合并（默认，同名以会话为准）；
// 'session-only' 只带登录会话；'device-only' 只带设备 Cookie。仅在播放探测期间切换，
// 用完立即恢复 'merged'，其余请求（分集/搜索/预约等）不受影响。
let playbackCookieMode = 'merged';
// v35：捕获最近一次播放接口（multi_video_model/video_tab）原始响应摘录，失败时落诊断。
let lastPlayRaw = null;
async function sessionTransport(req) {
  const devCookie = req.headers && req.headers.Cookie;
  let cookie;
  if (playbackCookieMode === 'session-only') cookie = sessionCookie() || devCookie || '';
  else if (playbackCookieMode === 'device-only') cookie = devCookie || '';
  else cookie = mergeSessionCookie(devCookie);
  const headers = cookie ? { ...req.headers, Cookie: cookie } : { ...req.headers };
  const res = await defaultTransport({ ...req, headers });
  // v65：接口响应里的 Set-Cookie（通行证续期）顺手吸收进登录快照，登录态不再只停留在扫码那一刻
  try { absorbSetCookie(res); } catch (e) { /* 续期失败不影响请求本身 */ }
  try {
    const url = req.url || '';
    if (url.indexOf('/reading/user/subscribe/list/v1/') >= 0 && res && res.body) {
      lastSubscribeRaw = { url: req.url, status: res.status, body: Buffer.from(res.body).toString('utf8'), ts: Date.now() };
    }
    // v35：播放接口响应摘录（匿名限额/登录态探测的关键证据），最多留 400 字符
    if (res && res.body && (url.indexOf('multi_video_model') >= 0 || url.indexOf('video_tab') >= 0)) {
      lastPlayRaw = { status: res.status, bodyHead: Buffer.from(res.body).toString('utf8').slice(0, 400), ts: Date.now() };
    }
  } catch (e) { /* 捕获失败不影响请求本身 */ }
  return res;
}
// openhongguo 默认用 node:https 发请求；这里保留其默认实现，仅改写头部
let defaultTransport = null;
async function makeDefaultTransport() {
  // v77：改用 SDK 自带的 nodeTransport —— 它会把响应里的 Set-Cookie 解析成 cookies 字段回给 SDK。
  // 之前自己写的 https 版本漏了 cookies，SDK 拿不到客态会话 Cookie，设备档案就缺 ttreq/store_region，
  // 新电脑第一次用时并发请求会撞出「anonymous registration returned no guest identity」。
  const m = await import('openhongguo');
  return m.nodeTransport({ timeoutMs: 30000 });
}
// ---------- v77：设备档案自检（修「第一次用就卡死」） ----------
// 根因：openhongguo 注册设备失败（网络瞬断/服务器偶发拒绝）时，仍会把一份「半截」档案
// 写到磁盘（只有 cdid/openudid 等随机号，没有 device_id_str/install_id_str）。下次启动
// SDK 把它当已有设备继续用，注册请求体变成空参数，服务器只回「anonymous registration
// returned no guest identity」，从此每次启动都失败——界面表现就是：分类报错、云同步
// 提示「云端设备尚未就绪」（用户名/历史/收藏/预约都拉不到）、高清通道不可用退 360p。
// 这里校验档案关键字段，残缺的先备份再清掉，让 SDK 重新注册一台新设备。
function profileUsable(p) {
  if (!p || typeof p !== 'object') return false;
  const s = v => typeof v === 'string' && v.trim().length > 0;
  // ttreq 是可选字段（部分注册路径不回它，实测缺了照样能用），不能当硬条件
  return s(p.device_id_str) && s(p.install_id_str) && s(p.cdid) && s(p.openudid);
}
function readProfileFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}
// 返回 true：档案在且完整；false：档案缺失或残缺（残缺的已备份删除）
function healDeviceProfile(file, tag) {
  let exists = false;
  try { exists = fs.existsSync(file); } catch (e) { exists = false; }
  if (!exists) return false;
  const p = readProfileFile(file);
  if (profileUsable(p)) return true;
  const base = file.replace(/\.json$/i, '');
  const bak = base + '.bad-' + Date.now() + '.json';
  try { fs.renameSync(file, bak); } catch (e) { try { fs.unlinkSync(file); } catch (_) {} }
  // 同一份档案只保留最近一个备份，避免反复重试把目录堆满
  try {
    const dir = path.dirname(file), pre = path.basename(base) + '.bad-';
    for (const n of fs.readdirSync(dir)) {
      if (n.startsWith(pre) && n.endsWith('.json') && path.join(dir, n) !== bak) {
        try { fs.unlinkSync(path.join(dir, n)); } catch (_) {}
      }
    }
  } catch (e) {}
  try { console.error('[device] ' + (tag || '') + ' 设备档案残缺，已备份并清除，准备重新注册'); } catch (e) {}
  return false;
}
// 建客户端；档案缺失/残缺时顺手探一次把新设备注册好（最多 3 次，失败留下的半截档案会清掉重来）
// makeProfile(profPath) 决定用哪种档案存储（浏览/云端用 guardedProfileStore，播放用原生 fileProfileStore）
async function createWarmClient(m, profPath, tag, makeProfile, extraOpts) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const hadValid = healDeviceProfile(profPath, tag + ' #' + attempt);
    const c = await m.createClient({
      transport: sessionTransport,
      profile: (makeProfile || (p => guardedProfileStore(m.fileProfileStore(p))))(profPath),
      ...(extraOpts || {}),
    });
    if (hadValid) return c; // 档案本来就完整：不跑探针，不拖慢启动
    try {
      await c.hotSearch();
    } catch (err) {
      lastErr = err;
      try { console.error('[device] ' + tag + ' 注册失败(' + attempt + '/3): ' + ((err && err.message) || err)); } catch (e) {}
      healDeviceProfile(profPath, tag + ' 重试'); // 失败留下的半截档案清掉
      await new Promise(r => setTimeout(r, 500 * attempt));
      continue;
    }
    if (profileUsable(readProfileFile(profPath))) return c;
    lastErr = new Error('设备注册未完成');
    healDeviceProfile(profPath, tag + ' 重试');
  }
  throw lastErr || new Error('设备注册失败');
}
async function getClient() {
  if (!hgReady) {
    hgReady = (async () => {
      defaultTransport = await makeDefaultTransport();
      const m = await import('openhongguo');
      // v32：主客户端改用与云端同步同一份设备档案（cloud-device-hg.json）——
      // v31 截图实锤：主客户端原档案已丢，现场注册新设备被服务器拒绝（anonymous
      // registration returned no guest identity），播放/详情/分集全瘫。云端那台设备
      // 实测可用（历史/收藏/预约探测都通），且从未用于播放、额度是新的。两客户端共用
      // 一份档案 + guardedProfileStore 保护（不被重置清掉）。
      // v77：改用 createWarmClient（残缺档案自动清掉重注册，注册失败会重试）；
      // 失败不缓存 Promise，下次调用还能重来，不再一错到底。
      const c = await createWarmClient(m, path.join(DATA_DIR, 'cloud-device-hg.json'), '主设备');
      hg = c;
      return c;
    })().catch(err => { hgReady = null; throw err; });
  }
  return hgReady;
}

// v36：播放专用客户端。openhongguo 0.4.2 已修复空响应协议（设备风险标志位归零 + 播放
// POST 保留 x-medusa），实测全新匿名设备即可拿到全集 5 档 1080p。播放单独用一份设备档案
// （play-device-hg.json），与浏览/云端同步共用的 cloud-device-hg.json 隔离：旧设备被服务端
// 标记（播放空响应）时可放心 resetDevice 换新，不牵连搜索/分集/历史收藏。
let playClientReady = null;
async function getPlayClient() {
  if (!playClientReady) {
    playClientReady = (async () => {
      await getClient(); // 先确保 defaultTransport 已初始化
      const m = await import('openhongguo');
      // v77：和主客户端一样做档案自检——残缺档案清掉、缺档案时探一次把播放设备注册好
      return await createWarmClient(m, path.join(DATA_DIR, 'play-device-hg.json'), '播放设备',
        p => m.fileProfileStore(p),
        { deviceResets: 0, retryAttempts: 1 }); // 换设备由 hg:playback 显式控制，避免 SDK 内部静默重试
    })().catch(err => { playClientReady = null; throw err; });
  }
  return playClientReady;
}

function pickSeries(s) {
  if (!s) return null;
  return {
    id: String(s.id || s.series_id || ''),
    title: s.title || '',
    cover: s.cover_url || s.cover || '',
    abstract: s.abstract || s.description || '',
    episode_count: s.episode_count || 0,
    tags: s.tags || [],
    status: s.status !== undefined ? s.status : null,
    score: s.score || '',
    // v86：播放页右侧互动栏要显示收藏数（追剧数）、点赞数、播放量
    play_count: Number(s.play_count || 0),
    follow_count: Number(s.follow_count || 0),
    digg_count: Number(s.digg_count || 0)
  };
}

// ---------- IPC: 接口 ----------
ipcMain.handle('hg:search', async (e, q) => {
  const c = await getClient();
  const page = await c.search(q, {});
  return (page.items || []).map(pickSeries);
});
ipcMain.handle('hg:suggest', async (e, prefix) => {
  const c = await getClient();
  const r = await c.suggest(prefix);
  return (r || []).filter(x => x.kind === 1).map(x => x.text).slice(0, 8);
});
// v41：推荐流支持分页（cursor），返回 { items, hasMore, cursor }
ipcMain.handle('hg:discover', async (e, opts) => {
  const c = await getClient();
  const o = {};
  if (opts && opts.cursor) o.cursor = opts.cursor;
  const page = await c.discover(o);
  return {
    items: (page.items || []).map(pickSeries),
    hasMore: !!page.has_more,
    cursor: page.cursor || ''
  };
});
// 排行榜：返回完整目录（内容标签+各榜）与分页，前端做两层标签和加载更多
ipcMain.handle('hg:rank', async (e, q) => {
  const c = await getClient();
  const r = await c.shortRank(q || {});
  return {
    contents: (r.contents || []).map(ct => ({
      id: ct.id, name: ct.name,
      boards: (ct.boards || []).map(b => ({ id: b.id, name: b.name, selected: !!b.selected }))
    })),
    content: r.content || '', board: r.board || '',
    items: (r.items || []).map(it => ({
      rank: it.rank, title: it.title || '', cover: it.cover_url || '', score: it.score || '',
      seriesId: String(it.series_id || ''), actor: it.actor || '',
      actorId: String(it.actor_id || it.user_id || ''), episodeCount: it.episode_count || 0
    })),
    hasMore: !!r.has_more, cursor: r.cursor || ''
  };
});
// 新剧上线：返回完整日历分页（日期标签+预告/已上线区分+加载更多）
ipcMain.handle('hg:newReleases', async (e, q) => {
  const c = await getClient();
  const r = await c.newReleases(q || {});
  return {
    date: r.date || '', dates: r.dates || [],
    items: (r.items || []).map(n => ({
      seriesId: String(n.series_id || ''), title: n.title || '', cover: n.cover_url || '',
      description: n.description || '', episodeCount: n.episode_count || 0,
      online: !!n.online, publishAt: n.publish_at || '', heat: n.heat || '',
      note: n.note || '', categories: n.categories || []
    })),
    hasMore: !!r.has_more, cursor: r.cursor || ''
  };
});
// 演员主页与作品
ipcMain.handle('hg:person', async (e, userId) => {
  const c = await getClient();
  const p = await c.person(userId);
  return {
    userId: String(p.user_id || userId), name: p.name || '', description: p.description || '',
    avatar: p.avatar_url || '', tags: p.tags || [], labels: p.labels || [],
    followers: p.followers || 0, likes: p.likes || 0
  };
});
ipcMain.handle('hg:personWorks', async (e, { userId, cursor }) => {
  const c = await getClient();
  const r = await c.personWorks(userId, cursor || '');
  return {
    items: (r.items || []).map(w => ({
      seriesId: String(w.series_id || ''), title: w.title || '', cover: w.cover_url || '',
      description: w.description || '', episodeCount: w.episode_count || 0,
      tags: w.tags || [], heat: w.heat || 0, plays: w.plays || 0
    })),
    hasMore: !!r.has_more, cursor: r.cursor || ''
  };
});
// 热搜：猜你想搜 + 各热榜
ipcMain.handle('hg:hotSearch', async () => {
  const c = await getClient();
  const r = await c.hotSearch();
  return {
    guesses: (r.guesses || []).map(g => g.title || g.text || '').filter(Boolean),
    boards: (r.boards || []).map(b => ({
      name: b.name,
      items: (b.items || []).map(it => ({
        position: it.position, seriesId: String(it.series_id || ''), title: it.title || '',
        cover: it.cover_url || '', searchScore: it.search_score || '', heat: it.heat || '', tag: it.tag || ''
      })),
      topics: (b.topics || []).map(t => ({ id: t.id, title: t.title || '', query: t.query || '', heat: t.heat || '' }))
    }))
  };
});
// 搜索联想词
ipcMain.handle('hg:searchCues', async () => {
  const c = await getClient();
  return (await c.searchCues()) || [];
});
// 分类：筛选面板（shortFilterPanel）+ 筛选结果（shortFilter，支持游标翻页）
ipcMain.handle('hg:filterPanel', async (e, genre) => {
  const c = await getClient();
  const r = await c.shortFilterPanel(genre || '');
  return (r || []).map(g => ({ key: g.key, name: g.name || '', options: (g.options || []).map(o => ({ name: o.name, value: o.value })) }));
});
ipcMain.handle('hg:shortFilter', async (e, q) => {
  const c = await getClient();
  const r = await c.shortFilter(q || {});
  return {
    items: (r.items || []).map(pickSeries),
    hasMore: !!r.has_more, cursor: r.cursor || ''
  };
});
// v30：分集/详情拉取失败也落盘诊断（v27 只挂了播放解析，详情页「加载失败」时
// 播放还没发生，导致 playback-diag.txt 不生成、无法定位——本轮实测漏洞）。
// 拉取失败先自动重试一次（限流/瞬断常见），仍失败才落盘并抛错。
function fetchDiag(kind, seriesId, err1, err2) {
  playbackDiag([
    'kind=' + kind,
    'seriesId=' + seriesId,
    'loggedIn=' + !!(store.account && store.account.cookie),
    'first=' + (err1 ? (err1.code || '?') + ' ' + err1.message : '(no result)'),
    'retry=' + (err2 ? (err2.code || '?') + ' ' + err2.message : '(no result)'),
  ]);
}
// 单次拉取限时（限流时接口可能长时间挂起，超时才算失败，诊断才有内容）
function withFetchTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('fetch timeout ' + ms + 'ms')), ms))]);
}
ipcMain.handle('hg:episodes', async (e, seriesId) => {
  const c = await getClient();
  const fetchOnce = () => withFetchTimeout(c.listEpisodes(seriesId, {}), 12000).then(eps => (eps.items || []).map((ep, i) => {
    const id = String(ep.id || ep.episode_id || '');
    if (id) {
      epReg.set(id, { seriesId: String(seriesId), idx: i });
      if (epReg.size > 3000) epReg.delete(epReg.keys().next().value);
    }
    return {
      id,
      title: ep.title || '',
      index: ep.index !== undefined ? ep.index : null,
      duration: ep.duration_seconds || ep.duration || 0,
      // v86：每集的评论数、点赞数（播放页互动栏显示用）
      comment_count: Number(ep.comment_count || 0),
      digg_count: Number(ep.digg_count || 0)
    };
  }));
  try {
    return await fetchOnce();
  } catch (err1) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      return await fetchOnce();
    } catch (err2) {
      fetchDiag('episodes', seriesId, err1, err2);
      throw err2;
    }
  }
});
ipcMain.handle('hg:detail', async (e, seriesId) => {
  const c = await getClient();
  const fetchOnce = () => withFetchTimeout(c.getSeries(seriesId), 12000).then(pickSeries);
  try {
    return await fetchOnce();
  } catch (err1) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      return await fetchOnce();
    } catch (err2) {
      fetchDiag('detail', seriesId, err1, err2);
      throw err2;
    }
  }
});

// 搜索等列表接口不返回封面，按需单部补取（带缓存与在途去重）
const coverCache = new Map();
const coverInflight = new Map();
// 封面地址缓存封顶，避免长时间使用无限增长
const COVER_URL_MAX = 600;
function coverCacheSet(k, v) {
  if (coverCache.has(k)) coverCache.delete(k);
  else if (coverCache.size >= COVER_URL_MAX) coverCache.delete(coverCache.keys().next().value);
  coverCache.set(k, v);
}
ipcMain.handle('hg:cover', async (e, seriesId) => {
  const key = String(seriesId || '');
  if (!key) return '';
  if (coverCache.has(key)) return coverCache.get(key);
  if (coverInflight.has(key)) return coverInflight.get(key);
  const p = (async () => {
    try {
      const c = await getClient();
      // 限流时 getSeries 可能长时间挂起，5 秒拿不到就放弃本次（下次重试）
      const s = await Promise.race([c.getSeries(key), new Promise((_, rej) => setTimeout(() => rej(new Error('cover timeout')), 5000))]);
      const u = (s && s.cover_url) || '';
      if (u) coverCacheSet(key, u);
      return u;
    } catch (err) { return ''; }
    finally { coverInflight.delete(key); }
  })();
  coverInflight.set(key, p);
  return p;
});
// v27：播放失败落盘诊断（优先 exe 旁，写不进退数据目录），不阻塞播放流程
// v31：同时写 playback-diag.txt 和 cloud-pull-diag.txt 两份——用户回传哪个文件都能拿到诊断，
// 并带上版本号，远程一眼看出跑的是哪版。
function playbackDiag(lines) {
  try {
    const fs = require('fs');
    const path = require('path');
    const text = '===== ' + new Date().toISOString() + ' =====\n[app] version=' + APP_VER + '\n' + lines.join('\n') + '\n';
    for (const name of ['playback-diag.txt', 'cloud-pull-diag.txt']) {
      try {
        fs.appendFileSync(path.join(path.dirname(process.execPath), name), text, 'utf8');
      } catch (e) {
        try { fs.appendFileSync(path.join(DATA_DIR, name), text, 'utf8'); } catch (e2) { /* 两处都写不进就放弃 */ }
      }
    }
  } catch (e) { /* 诊断写失败不影响播放 */ }
}

// v97：显示相关诊断统一写进 playback-diag.txt（带 screen: 前缀），排查「整页黑一下又恢复」用
function screenDiag(lines) {
  try { playbackDiag((lines || []).map(x => 'screen: ' + x)); } catch (_) {}
}

// v97：启动时记一条显示环境；显卡进程崩溃/系统休眠锁屏/显示器变化都记一笔，
// 显卡进程非正常退出时自动落盘 disableGpu，下次启动改用软件显示（用户无感，只弹一条提示）
function setupScreenDiag() {
  try {
    let gpuStatus = '';
    try { gpuStatus = JSON.stringify(app.getGPUFeatureStatus()); } catch (_) {}
    screenDiag([
      'start gpuFeature=' + gpuStatus,
      'hwaccel=' + (store.settings && store.settings.disableGpu ? 'off(disableGpu)' : 'on'),
      'swDecode=' + !!(store.settings && store.settings.swDecode),
      'disableGpu=' + !!(store.settings && store.settings.disableGpu)
    ]);
  } catch (_) {}
  try {
    app.on('child-process-gone', (e, d) => {
      try {
        const type = (d && d.type) || '';
        const reason = (d && d.reason) || '';
        const code = (d && d.exitCode);
        screenDiag(['child-process-gone type=' + type + ' reason=' + reason + ' exitCode=' + code]);
        if (type === 'GPU' && reason && reason !== 'clean-exit') {
          const wasOff = !!(store.settings && store.settings.disableGpu);
          if (!wasOff) {
            store.settings = store.settings || {};
            store.settings.disableGpu = true;
            try { saveData(store); } catch (_) {}
            sendToWin('hg:toast', '画面刚才黑了一下，已自动换稳一点的显示方式，下次打开生效');
          }
        }
      } catch (_) {}
    });
  } catch (_) {}
  try {
    powerMonitor.on('suspend', () => screenDiag(['power suspend']));
    powerMonitor.on('resume', () => screenDiag(['power resume']));
    powerMonitor.on('lock-screen', () => screenDiag(['power lock-screen']));
    powerMonitor.on('unlock-screen', () => screenDiag(['power unlock-screen']));
  } catch (_) {}
  try {
    screen.on('display-metrics-changed', (e, d, changed) => screenDiag(['display-metrics-changed ' + JSON.stringify(changed || [])]));
    screen.on('display-added', () => screenDiag(['display-added']));
    screen.on('display-removed', () => screenDiag(['display-removed']));
  } catch (_) {}
}

// v101：启动那一条显卡状态是「窗口还没建」时取的，那时候显卡进程可能还没起来，全是 disabled_software，
// 看着像纯软件渲染，其实不代表真实情况（1.8.64 日志就因此被误读）。窗口出来后再记一条真实的，
// 顺手带上显卡型号，下次看日志一眼知道这台机器到底有没有用显卡。
function logGpuReady() {
  try {
    const st = app.getGPUFeatureStatus() || {};
    const keys = ['gpu_compositing', 'video_decode', 'video_encode', '2d_canvas', 'rasterization', 'webgl', 'opengl'];
    screenDiag(['gpu-ready ' + keys.map(k => k + '=' + (st[k] || '?')).join(' ') + ' disableGpu=' + !!(store.settings && store.settings.disableGpu) + ' videoOverlay=off']);
  } catch (_) {}
  try {
    const p = app.getGPUInfo && app.getGPUInfo('basic');
    if (p && p.then) p.then(info => {
      const d = (info && info.gpuDevice) || [];
      screenDiag(['gpu-device ' + (d.length ? d.map(x => 'vendor=0x' + Number(x.vendorId).toString(16) + ' device=0x' + Number(x.deviceId).toString(16) + ' active=' + !!x.active).join(' ') : 'none')]);
    }).catch(() => {});
  } catch (_) {}
}

// 播放解析：接口库 0.4.1 已内置 deviceResets=2 自动换设备；这里再加一层兜底——
// 解析报错或返回空流（匿名设备额度被服务端用尽的特征）时，主动弃旧设备重注册再试一次
// v33：新增网页端播放回退通道。实测（2026-12，沙箱双重验证）：
//   POST https://hongguoduanju.com/api/video/protected/fallback-play-info?aid=8662
//   body {"item_id":"v1_xxx"} —— 只认网页端不透明的 v1_ 格式分集 id，
//   传 APP 的纯数字 id 一律 400 public_fallback_unavailable（实测确认）。
//   无需登录 Cookie、无需 msToken/a_bogus 签名，返回未加密 360p MP4（音轨已混流），
//   ffmpeg 无密钥即可完整解码。APP 接口被服务端封禁时由此通道兜底。
//   v1_ id 来源：官网详情页 SSR 数据 GET /detail?series_id=... →
//   _ROUTER_DATA.loaderData.detail_page.seriesDetail.vid_list（仅前 5 集，与第 1..5 集一一对应）。
//   注意：裸域直连 200 正常；www 子域对该路径反而 301，勿改。
const webVidCache = new Map();    // seriesId -> { vids: [...], ts }
const webVidInflight = new Map(); // seriesId -> Promise
const WEB_VID_TTL = 10 * 60 * 1000;
const epReg = new Map();          // episodeId -> { seriesId, idx }（hg:episodes 时登记，供播放映射）
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36';
let webPreferredUntil = 0; // v34：APP 匿名限额冷却期内网页通道优先（此前漏声明导致 ReferenceError）

// 从 SSR HTML 提取 _ROUTER_DATA JSON（数据以 "};\nfunction" 结尾，用括号计数安全截取）
function extractRouterData(html) {
  const key = '_ROUTER_DATA';
  const ki = html.indexOf(key);
  if (ki < 0) throw new Error('web detail no router data');
  let i = html.indexOf('{', ki + key.length);
  if (i < 0) throw new Error('web detail no router data');
  let depth = 0, inStr = false, esc = false;
  for (let j = i; j < html.length; j++) {
    const ch = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return JSON.parse(html.slice(i, j + 1)); }
  }
  throw new Error('web detail router data truncated');
}

async function fetchWebVidList(seriesId) {
  const key = String(seriesId || '');
  if (!key) throw new Error('web no series');
  const cached = webVidCache.get(key);
  if (cached && Date.now() - cached.ts < WEB_VID_TTL) return cached.vids;
  if (webVidInflight.has(key)) return webVidInflight.get(key);
  const p = (async () => {
    const res = await fetch('https://hongguoduanju.com/detail?series_id=' + encodeURIComponent(key), {
      headers: { 'User-Agent': WEB_UA }
    });
    if (!res.ok) throw new Error('web detail http ' + res.status);
    const html = await res.text();
    const data = extractRouterData(html);
    const sd = data && data.loaderData && data.loaderData.detail_page && data.loaderData.detail_page.seriesDetail;
    const vids = (sd && Array.isArray(sd.vid_list) ? sd.vid_list : [])
      .filter(v => typeof v === 'string' && v.indexOf('v1_') === 0);
    if (!vids.length) throw new Error('web detail no vid_list');
    webVidCache.set(key, { vids, ts: Date.now() });
    if (webVidCache.size > 200) webVidCache.delete(webVidCache.keys().next().value);
    return vids;
  })();
  webVidInflight.set(key, p);
  try { return await p; } finally { webVidInflight.delete(key); }
}

async function webFallbackPlayback(episodeId, seriesId) {
  const sid = String(seriesId || (epReg.get(String(episodeId)) || {}).seriesId || '');
  if (!sid) throw new Error('web no series');
  const vids = await fetchWebVidList(sid);
  const reg = epReg.get(String(episodeId));
  const idx = reg && reg.seriesId === sid ? reg.idx : -1;
  if (idx < 0) throw new Error('web no map');
  if (idx >= vids.length) throw new Error('web beyond free'); // 网页端只开放前 5 集
  const res = await fetch('https://hongguoduanju.com/api/video/protected/fallback-play-info?aid=8662', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': WEB_UA,
      Referer: 'https://hongguoduanju.com/'
    },
    body: JSON.stringify({ item_id: vids[idx] })
  });
  if (!res.ok) throw new Error('web http ' + res.status);
  let d = null;
  try { d = await res.json(); } catch (_) { throw new Error('web bad json'); }
  if (!d || !d.main_url) throw new Error('web no url' + (d && d.error ? ' (' + d.error + ')' : ''));
  return {
    episodeId: String(episodeId),
    duration: 0, // 网页接口不返回时长，播放器以视频元数据为准
    expiresAt: d.url_expire || 0,
    protected: false,
    contentKey: null,
    source: 'web',
    streams: [{ definition: '360p', url: d.main_url, width: 640, height: 360, codec: 'h264', bitrate: 708000, protected: false }]
  };
}
ipcMain.handle('hg:playback', async (e, episodeId, seriesId, opts) => {
  // v47：opts.forceHD——用户点「重试高清」时忽略冷却，立刻重试高清通道
  const forceHD = !!(opts && opts.forceHD);
  if (forceHD) webPreferredUntil = 0;
  const parse = pb => {
    const streams = (pb.playback.streams || []).map(s => ({
      definition: s.definition, url: s.url, width: s.width, height: s.height,
      codec: s.codec, bitrate: s.bitrate, protected: !!s.protected
    }));
    return {
      episodeId: String(episodeId),
      duration: pb.playback.duration_seconds || 0,
      expiresAt: pb.playback.expires_at || 0,
      protected: !!pb.playback.protected,
      contentKey: pb.contentKey ? pb.contentKey.key : null,
      source: 'app',
      streams
    };
  };
  // v47：去掉原来的「失败后 30 分钟一律先走网页标清」——一次偶发失败会把之后半小时全锁成 360p。
  // 现在冷却期（60 秒）只用来省掉反复换设备/换身份的重试，每一集仍先快速试一次设备高清通道（约 0.3 秒），
  // 通了立刻恢复 1080p；确实不通才退网页标清。
  const inCooldown = !forceHD && Date.now() < webPreferredUntil;
  // v36：接口库升级 0.4.2 修复空响应（设备风险标志位归零 + 播放 POST 保留 x-medusa），
  // 沙箱实测全新匿名设备即可拿到 5 档 1080p。尝试顺序：
  //   ① 播放专用设备档案 + 仅设备身份（device-only，沙箱实测稳定路径）；
  //   ② 失败：旧设备可能已被服务端标记——resetDevice 换新设备后再试一次 device-only；
  //   ③ 已登录：再用主客户端按 merged / session-only 各试一次（v35 登录态探测保留）；
  //   全部失败落盘诊断（各次身份与错误码 + 播放接口原始响应摘录）→ 网页前 5 集兜底。
  const okPb = x => !!(x && x.playback && (x.playback.streams || []).length);
  const loggedIn = !!(store.account && store.account.cookie);
  let pb = null;
  let lastErr = null;
  let didReset = false;
  let lastModelEp = ''; // v49：播放接口偶尔回别的分集的模型——记下来进诊断，并拒绝播放
  const tries = [];
  // v49：返回的播放模型必须就是请求的这一集（playback.episode_id）。对不上宁可判失败也不播错集。
  const isOtherEp = r => {
    const got = r && r.playback ? String(r.playback.episode_id || '') : '';
    return !!got && got !== String(episodeId);
  };
  // 按指定 Cookie 身份试一次播放；无论成败立即恢复 merged，不影响其他请求
  const tryPlay = async (client, mode, tag) => {
    playbackCookieMode = mode;
    try {
      const r = await client.resolvePlayback(episodeId);
      if (isOtherEp(r)) {
        lastModelEp = String(r.playback.episode_id);
        tries.push(tag + '=other-ep(' + lastModelEp + ')');
        return null;
      }
      if (okPb(r)) return r;
      tries.push(tag + '=empty');
      return null;
    } catch (err) {
      lastErr = err;
      tries.push(tag + '=' + (err.code || '?'));
      return null;
    } finally {
      playbackCookieMode = 'merged';
    }
  };
  let pc = null;
  try { pc = await getPlayClient(); } catch (err) {
    lastErr = err;
    tries.push('playclient=' + (err.code || '?') + ' ' + err.message);
  }
  // v48：已登录优先用账号身份（merged → session-only）——匿名额度有限，登录了就该走账号；
  // 账号身份不行再退回匿名设备（device-only → 换新设备再试）
  if (loggedIn && !inCooldown) {
    try {
      const c = await getClient();
      pb = await tryPlay(c, 'merged', 'merged');
      if (!okPb(pb)) pb = await tryPlay(c, 'session-only', 'session-only');
    } catch (err) { lastErr = err; tries.push('mainclient=' + (err.code || '?') + ' ' + err.message); }
  }
  if (!okPb(pb) && pc) pb = await tryPlay(pc, 'device-only', 'device-only');
  // v49：播放专用设备被标记时，再用浏览用的主设备（cloud-device-hg.json）试一次纯设备身份
  if (!okPb(pb)) {
    try {
      const c = await getClient();
      pb = await tryPlay(c, 'device-only', 'main-device-only');
    } catch (err) { tries.push('mainclient-device=' + (err.code || '?') + ' ' + err.message); }
  }
  if (!okPb(pb) && pc && !inCooldown) {
    // 旧设备可能被服务端标记（空响应）：换一台新匿名设备再试
    try { await pc.resetDevice(); didReset = true; } catch (err) { tries.push('reset=' + (err.code || err.message)); }
    if (didReset) pb = await tryPlay(pc, 'device-only', 'device-only(reset)');
    // v77：换设备注册也可能失败并留下半截档案——清掉档案、重建播放客户端再试一次
    if (!okPb(pb)) {
      const playPath = path.join(DATA_DIR, 'play-device-hg.json');
      if (!profileUsable(readProfileFile(playPath))) {
        try {
          healDeviceProfile(playPath, '播放设备 重建');
          playClientReady = null;
          pc = await getPlayClient();
          pb = await tryPlay(pc, 'device-only', 'device-only(rebuild)');
        } catch (err) { tries.push('rebuild=' + (err.code || err.message)); }
      }
    }
  }
  // v48：已登录但所有身份都被拒（多半是登录会话过期，服务端把账号当成了匿名）——
  // 用网页通行证接口核一下登录态；确认失效就清掉旧登录并让界面引导重新扫码。
  // v65：校验前先把登录分区里续期过的最新 Cookie 同步过来；只有通行证明确说未登录（authInvalid）
  // 才清登录，网络不通/接口报错只记诊断，不能把好端端的登录当过期清掉。
  let loginExpired = false;
  if (!okPb(pb) && loggedIn) {
    const code = lastErr && lastErr.code;
    if (code === 'ANONYMOUS_LIMITED' || code === 'AUTHENTICATION_REQUIRED') {
      try {
        await syncAccountCookieFromPartition();
        await verifyAccountConfirmed(store.account.cookie);
      } catch (err) {
        if (err && err.authInvalid) {
          loginExpired = true;
          // v84：清登录要留痕（只记 Cookie 名，不记值）；分区 Cookie 不在这里清，
          // 下次打开登录窗时会自己清，避免一次误判把还能用的登录彻底抹掉。
          accountDiag('login cleared: playback authInvalid cookie=' + authCookieNameList(store.account && store.account.cookie));
          store.account = null;
          saveData(store);
          cloudSync.setSession(null);
          if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: false, expired: true });
        } else {
          accountDiag('playback verify skipped: ' + ((err && err.message) || err));
        }
      }
    }
  }
  if (!okPb(pb)) {
    // v27：失败详情落盘（exe 旁 playback-diag.txt），便于远程定位
    playbackDiag([
      'episodeId=' + episodeId,
      'loggedIn=' + loggedIn,
      'loginExpired=' + loginExpired,
      ...tries,
      'cooldown=' + (inCooldown ? 'on' : 'off'),
      ...(lastModelEp ? ['modelEp=' + lastModelEp + ' (server returned another episode)'] : []),
      ...(lastPlayRaw ? ['playRaw status=' + lastPlayRaw.status + ' body=' + lastPlayRaw.bodyHead.replace(/\s+/g, ' ')] : []),
    ]);
    // v33：APP 失败后自动回退网页播放通道（仅前 5 集）
    try {
      const out = await webFallbackPlayback(episodeId, seriesId);
      const code = lastErr && lastErr.code;
      if (code === 'ANONYMOUS_LIMITED' || code === 'AUTHENTICATION_REQUIRED') {
        // v47：冷却从 30 分钟缩到 60 秒，只跳过换设备/换身份的重试，不锁死标清
        webPreferredUntil = Date.now() + 60 * 1000;
      }
      playbackDiag(['episodeId=' + episodeId, 'path=web-fallback ok', 'appErr=' + (code || '?')]);
      out.loginExpired = loginExpired; // 让界面提示「登录已过期，重登后点重试高清」
      return out;
    } catch (werr) {
      playbackDiag(['episodeId=' + episodeId, 'path=web-fallback fail', 'web=' + werr.message]);
      // v26：按错误码给友好提示，不再把裸错误抛到界面；v31：附上错误码，用户截图即可定位
      const code = lastErr && lastErr.code;
      if (werr && werr.message === 'web beyond free') {
        if (loginExpired) throw new Error('登录已过期，已自动退出旧登录。请重新扫码登录，登录后即可继续播放（第 6 集起需要登录身份）');
        if (loggedIn) throw new Error('这一集暂时播不了：登录身份和匿名身份都被播放接口拒绝（多半是登录已失效）。点「重新扫码登录」后再试；前 5 集仍可看标清');
        throw new Error('网页播放通道仅开放前 5 集，第 6 集起需 APP 接口（当前被服务端限制，错误码 ' + (code || '?') + '）');
      }
      if (code === 'RATE_LIMITED') throw new Error('请求太频繁，稍后再试（错误码 RATE_LIMITED）');
      if (code === 'ANONYMOUS_LIMITED' || code === 'AUTHENTICATION_REQUIRED') {
        throw new Error((loggedIn
          ? '已用你的登录身份重试仍被拒绝，请退出后重新扫码登录再试'
          : '匿名播放额度已用尽，请先登录账号') + '（错误码 ' + code + '）');
      }
      if (loggedIn) throw new Error('登录身份播放被拒，网页通道也不可用：' + werr.message);
      throw new Error(((lastErr && lastErr.message) || '播放失败') + '（错误码 ' + (code || '?') + '）');
    }
  }
  // v49：双保险——真正要播之前再核一次分集号，绝不把别的分集的流交给播放器
  if (pb && pb.playback && pb.playback.episode_id && String(pb.playback.episode_id) !== String(episodeId)) {
    playbackDiag(['episodeId=' + episodeId, 'path=model-mismatch', 'returnedEp=' + pb.playback.episode_id]);
    throw new Error('播放接口返回的不是这一集（请求 ' + episodeId + '，返回 ' + pb.playback.episode_id + '），已拦下没有播放');
  }
  webPreferredUntil = 0; // 高清通道已恢复
  const out = parse(pb);
  if (didReset) out.deviceReset = true;
  return out;
});

// HEVC 解码扩展：缺扩展时引导用户到微软商店免费版（设备制造商版）页面
ipcMain.handle('sys:openHevcStore', async () => {
  await shell.openExternal('ms-windows-store://pdp/?ProductId=9n4wgh0z6vhq');
  return true;
});

// 弹幕：整集拉齐（分页循环，上限约 1000 条），拉不到就返回空数组不阻塞播放
// v86：同时带回本集弹幕总数（播放页右侧「弹幕」显示数量），返回 { items, total }
ipcMain.handle('hg:danmaku', async (e, { seriesId, episodeId }) => {
  const out = [];
  let total = 0;
  try {
    const c = await getClient();
    let cursor;
    for (let i = 0; i < 12; i++) {
      const page = await c.listDanmaku(seriesId, episodeId, cursor ? { cursor } : { startMs: 0 });
      if (!total && page && page.total) total = Number(page.total) || 0;
      for (const d of (page.items || [])) out.push({ id: d.id || '', text: d.text || '', ms: d.offset_ms || 0 });
      if (!page.has_more || !page.cursor) break;
      cursor = page.cursor;
    }
  } catch (err) { /* 弹幕接口偶发失败不影响播放 */ }
  if (!total) total = out.length;
  return { items: out, total };
});

// ---------- v64：发弹幕（真发到红果，需要登录） ----------
// 接口来自公开客户端实现（MyDouyin PR #140，已用匿名身份探测确认路径可达）：
// POST /novel/commentapi/comment/add/v1/，comment_type=20、group_type=30。
// v79：改走与历史/收藏同一套 APP 签名（cloud/sign 的 signPOST）＋合并 Cookie。
// 原因：不签名的裸 POST 会被网关当匿名（响应头 x-tt-agw-login: 0）回 103008「无社区功能」，
// 旧代码又用 `|| '0'` 把「响应里没这个头」也当成未登录，于是已登录点发送也会弹扫码窗。
// 现在：已登录被拒时先向通行证核实登录是否真过期——只有真过期才拉起扫码；
// 登录有效就提示暂时发不了，并落盘 danmaku-diag.txt 供排查。
function dmAgwLogin(headers) {
  if (!headers) return null;
  const raw = headers['x-tt-agw-login'] !== undefined ? headers['x-tt-agw-login'] : headers['X-Tt-Agw-Login'];
  if (raw === undefined || raw === null) return null; // 缺头 ≠ 未登录
  const s = String(raw).trim();
  return s === '' ? null : s;
}
// 返回 'ok' | 'login'（接口明确说未登录） | 'blocked'（已登录但被拒） | 'fail'
function dmClassify(code, agwLogin) {
  if (code === 0) return 'ok';
  if (code === 103006) return 'login';
  if (code === 103008) return agwLogin === '0' ? 'login' : 'blocked';
  return 'fail';
}
function dmCookieNames(cookieStr) {
  try { return Object.keys(parseCookieMap(cookieStr || '')).join(','); } catch (e) { return ''; }
}
function danmakuDiag(lines) {
  try {
    const text = '[' + new Date().toISOString() + '] v' + APP_VER + '\n' + (lines || []).join('\n') + '\n\n';
    try { fs.appendFileSync(path.join(path.dirname(process.execPath), 'danmaku-diag.txt'), text, 'utf8'); }
    catch (e) { try { fs.appendFileSync(path.join(DATA_DIR, 'danmaku-diag.txt'), text, 'utf8'); } catch (e2) { /* 两处都写不进就放弃 */ } }
  } catch (e) { /* 诊断写失败不影响功能 */ }
}
function dmDeviceProfile() {
  try {
    const p = path.join(DATA_DIR, 'cloud-device-hg.json');
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) { return null; }
}
function dmDeviceQuery(prof, nowMs) {
  const d = prof.device || {};
  const pairs = [
    ['iid', prof.install_id_str], ['device_id', prof.device_id_str], ['ac', 'wifi'], ['channel', d.channel || 'xiaomi_8662_64'],
    ['aid', '8662'], ['app_name', 'novelread'], ['cdid', prof.cdid], ['version_code', '73932'], ['version_name', '7.3.9.32'],
    ['device_platform', 'android'], ['os', 'android'], ['ssmix', 'a'], ['device_type', d.model || '23127PN0CC'], ['device_brand', d.brand || 'Xiaomi'],
    ['language', 'zh'], ['os_api', String(d.os_api || 34)], ['os_version', d.os_version || '14'], ['manifest_version_code', '73932'],
    ['resolution', d.resolution || '1200*2670'], ['dpi', String(d.dpi || 460)], ['update_version_code', '73932'], ['host_abi', 'arm64-v8a'],
    ['dragon_device_type', 'phone'], ['pv_player', '73932'], ['compliance_status', '0'], ['need_personal_recommend', '1'],
    ['player_so_load', '1'], ['is_android_pad_screen', '0'], ['openudid', prof.openudid || ''],
    ['ts', String(Math.floor(nowMs / 1000))], ['_rticket', String(nowMs)],
  ];
  return pairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
}
function dmDeviceCookie(prof) {
  return 'passport_csrf_token=; passport_csrf_token_default=; store-region=' + (prof.store_region || 'cn-sh')
    + '; store-region-src=' + (prof.store_region_src || 'did') + '; install_id=' + (prof.install_id_str || '')
    + '; ttreq=' + (prof.ttreq || '');
}
function dmHttpPost(url, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'POST', headers, timeout: 15000 }, resp => {
      const chunks = [];
      resp.on('data', d => chunks.push(d));
      resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('timeout', () => { r.destroy(new Error('timeout')); });
    r.on('error', reject);
    r.end(body);
  });
}
// v79：签名通道不可用时的兜底（旧的不签名直连方式，同样带合并 Cookie）
// v89：extra 可追加自定义请求头
function dmPostPlain(payload, prof, extra, pathname) {
  const now = Date.now();
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const stub = crypto.createHash('md5').update(gz).digest('hex').toUpperCase();
  const headers = {
    'Content-Type': 'application/json; charset=UTF-8',
    'Content-Encoding': 'gzip',
    'Content-Length': gz.length,
    'x-ss-stub': stub,
    'x-ss-dp': '8662',
    'sdk-version': '2',
    'lc': '101',
    'x-reading-request': now + '-' + Math.floor(Math.random() * 1e9),
    'x-ss-req-ticket': String(now),
    'x-khronos': String(Math.floor(now / 1000)),
    'x-tt-request-tag': 't=0;n=0',
    'x-tt-dt': '',
    'x-xs-from-web': '0',
    'x-vc-bdturing-sdk-version': '3.7.2.cn',
    'passport-sdk-version': '50561',
    'Accept': 'application/json; charset=utf-8,application/x-protobuf',
    'User-Agent': 'com.phoenix.read/73932 (Linux; U; Android 14; zh_CN; 23127PN0CC; Build/UKQ1.230804.001; Cronet/TTNetVersion:8d40f833 2026-03-03 QuicVersion:21ac1950 2025-11-18)',
    'Cookie': mergeSessionCookie(dmDeviceCookie(prof)),
    ...(extra || {}),
  };
  const url = 'https://api5-normal-sinfonlinea.fqnovel.com' + (pathname || '/novel/commentapi/comment/add/v1/') + '?' + dmDeviceQuery(prof, now);
  return dmHttpPost(url, headers, gz).then(r => ({ status: r.status, headers: r.headers, text: r.text }));
}
ipcMain.handle('hg:danmakuSend', async (e, p) => {
  const diag = [];
  try {
    const seriesId = String((p && p.seriesId) || '').trim();
    const episodeId = String((p && p.episodeId) || '').trim();
    let text = String((p && p.text) || '').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    const offsetMs = Math.max(0, Math.round(Number((p && p.offsetMs) || 0)));
    if (!/^\d{1,24}$/.test(seriesId) || !/^\d{1,24}$/.test(episodeId)) return { ok: false, error: '剧集编号无效' };
    if (!text) return { ok: false, error: '弹幕内容不能为空' };
    if (text.length > 100) return { ok: false, error: '弹幕最多 100 个字' };
    if (!sessionCookie()) return { ok: false, needLogin: true, error: '登录后才能发弹幕' };
    // v79：发之前先把登录分区里续期过的最新 Cookie 同步进快照（旧快照会让接口认不到登录）
    try { await syncAccountCookieFromPartition(); } catch (e0) { /* 同步失败就用现有快照 */ }
    const sess = sessionCookie();
    // v93：按红果 App 发弹幕的写法（与公开客户端实测通过的协议一致）：
    // 弹幕走 data_type=20 / commit_source=1500，business_param 只带 book_id / ignore_urge_rule / offset；
    // 请求头带 comment-source: 4、server-channel: 18，评论和弹幕服务按这套认来源。
    const payload = {
      aid: 8662, group_id: episodeId, group_type: 30, data_type: 20, commit_source: 1500,
      text,
      business_param: { book_id: seriesId, ignore_urge_rule: false, offset: offsetMs },
    };
    const dmHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'comment-source': '4', 'server-channel': '18' };
    let res = null;
    let via = 'sign';
    try {
      await cloudDeviceEnsure();
      const r = await cloudSync.sendDanmaku(payload, dmHeaders);
      res = { status: r.status, headers: r.headers, text: r.bodyText };
    } catch (err) {
      via = 'plain';
      diag.push('sign-path failed: ' + ((err && err.message) || err));
      let prof = dmDeviceProfile();
      if (!prof) { try { await getClient(); } catch (e2) { /* 下面会再读一次 */ } prof = dmDeviceProfile(); }
      if (!prof) {
        danmakuDiag(['seriesId=' + seriesId, 'episodeId=' + episodeId, ...diag, 'no device profile']);
        return { ok: false, error: '设备信息还没准备好，请稍后再试' };
      }
      res = await dmPostPlain(payload, prof, dmHeaders);
    }
    diag.unshift('seriesId=' + seriesId, 'episodeId=' + episodeId, 'via=' + via, 'http=' + res.status,
      'cookieNames=' + dmCookieNames(sess));
    const agw = dmAgwLogin(res.headers);
    let j = null;
    try { j = JSON.parse(res.text); } catch (e3) { /* 下面按状态码给错误 */ }
    if (!j) {
      danmakuDiag([...diag, 'agwLogin=' + (agw === null ? '(缺头)' : agw), 'non-json body=' + String(res.text || '').slice(0, 400)]);
      return { ok: false, error: res.status === 200 ? '服务器返回格式异常，请稍后再试' : ('发送失败（HTTP ' + res.status + '）') };
    }
    const code = Number(j.code != null ? j.code : (j.BaseResp && j.BaseResp.StatusCode));
    const apiMsg = String(j.message || (j.BaseResp && j.BaseResp.StatusMessage) || '').trim();
    const cls = dmClassify(code, agw);
    diag.push('code=' + code, 'msg=' + apiMsg, 'agwLogin=' + (agw === null ? '(缺头)' : agw));
    if (cls === 'ok') {
      const data = j.data || {};
      const posted = data.comment_info || data.comment || data;
      const id = String((posted && posted.comment_id) || data.comment_id || '');
      return { ok: true, id };
    }
    if (cls === 'login' || cls === 'blocked') {
      // 本地确实有登录快照：先向通行证核实是不是登录真过期了（网络不通不算过期）
      let expired = false;
      let note = 'ok';
      try {
        await syncAccountCookieFromPartition();
        await verifyAccountConfirmed(store.account.cookie);
      } catch (err) {
        if (err && err.authInvalid) { expired = true; note = 'authInvalid'; }
        else note = 'skip:' + ((err && err.message) || err);
      }
      diag.push('verify=' + note, 'body=' + String(res.text || '').slice(0, 400));
      danmakuDiag(diag);
      if (expired) {
        accountDiag('login cleared: danmaku authInvalid cookie=' + authCookieNameList(store.account && store.account.cookie));
        store.account = null;
        saveData(store);
        cloudSync.setSession(null);
        if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: false, expired: true });
        return { ok: false, code, needLogin: true, error: '登录已过期，请重新登录后再发弹幕' };
      }
      if (cls === 'login') {
        return { ok: false, code, error: '弹幕服务没认到登录状态，这条暂时发不出去（登录本身是好的，不影响看剧）' };
      }
      return { ok: false, code, error: '当前账号暂时不能发弹幕' + (apiMsg ? '（' + apiMsg + '）' : '') };
    }
    diag.push('body=' + String(res.text || '').slice(0, 400));
    danmakuDiag(diag);
    if (res.status !== 200) return { ok: false, error: '发送失败（HTTP ' + res.status + '）' };
    return { ok: false, code, error: apiMsg || ('发送失败（' + code + '）') };
  } catch (err) {
    try { danmakuDiag([...diag, 'exception: ' + ((err && err.message) || err)]); } catch (e5) {}
    return { ok: false, error: '发送失败，请检查网络后重试' };
  }
});

// ---------- v87：评论列表 / 回复 / 发评论（真看真发，匿名也能看） ----------
// v86 用的 /novel/commentapi/comment/list/{episodeId}/v1/ 其实是分时弹幕接口（返回里带
// danmaku_count、offset_time），一集只能拿到几条——所以「评论 · 378」下面只有 6 条。
// v87 改走红果官网 PC 接口（免签名、匿名可用）：
//   GET https://hongguoduanju.com/api/pc/comments?aid=8662&series_id=..&group_id=..&scope=episode|series&offset=&count=
//   返回 total_count / has_more / next_offset / items（自带昵称、头像）
//   GET /api/pc/comment-replies?comment_id=..&scope=..&offset=&count=  （楼中楼回复）
const HG_WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
function hgWebGetJson(pathname, params, seriesId) {
  return new Promise((resolve, reject) => {
    const qs = Object.keys(params).map(k => k + '=' + encodeURIComponent(String(params[k]))).join('&');
    const req = https.request({
      host: 'hongguoduanju.com', path: pathname + '?' + qs, method: 'GET', timeout: 10000,
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': HG_WEB_UA,
        'Referer': 'https://hongguoduanju.com/detail?series_id=' + encodeURIComponent(String(seriesId || ''))
      }
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        let j = null;
        try { j = JSON.parse(txt); } catch (e0) { /* 下面按失败处理 */ }
        resolve({ status: res.statusCode, json: j, text: txt });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}
function pickWebComment(x) {
  const c = x || {};
  return {
    id: String(c.id || ''),
    text: String(c.content || ''),
    ts: Number(c.create_time || 0),
    diggCount: Number(c.digg_count || 0),
    replyCount: Number(c.reply_count || 0),
    replyShowCount: Number(c.reply_count || 0),
    nickname: String(c.user_name || ''),
    avatar: String(c.user_avatar || ''),
    rating: Number(c.rating || 0) || 0,
    userId: String(c.user_id || ''),
    userDigg: false,
    src: 'web'
  };
}
// v95：评论列表优先走红果 App 的评论接口（/novel/commentapi/comment/list/{episodeId}/v1/，comment_type=4）。
// 原因：官网 PC 接口的评论编号和 App 评论编号不是一套，拿官网的编号点不了赞；App 接口每条都带
// comment_id、user_digg（当前账号点没点过赞）、昵称头像、回复数，翻页用 cursor。
// App 接口拿不到时回退官网 PC 接口（还能看评论，只是那批评论点不了赞）。
function appCommentItem(x) {
  const c = (x && x.comment) || {};
  const com = c.common || {}, ui = (com.user_info && com.user_info.base_info) || {};
  const st = c.stat || {}, ex = c.expand || {}, ua = c.user_action || {};
  return {
    id: String(c.comment_id || ''),
    text: String((com.content && com.content.text) || ''),
    ts: Number(com.create_timestamp || 0),
    diggCount: Number(st.digg_count || 0),
    replyCount: Number(st.reply_count || 0),
    replyShowCount: Number(ex.reply_show_count != null ? ex.reply_show_count : (st.reply_count || 0)),
    nickname: String(ui.user_name || ''),
    avatar: String(ui.user_avatar || ''),
    rating: 0,
    userId: String(ui.user_id || ''),
    userDigg: !!ua.user_digg,
    src: 'app'
  };
}
async function hgAppCommentList(seriesId, episodeId, count, cursor) {
  await cloudDeviceEnsure();
  try { cloudSyncAttachSession(); } catch (e0) { /* 没挂上就按匿名请求 */ }
  const body = {
    aid: 8662, comment_source: 4, server_channel: 18, comment_type: 4, group_type: 30,
    group_id: episodeId, count, offset: 0, sort: 1, business_param: { book_id: seriesId }
  };
  if (cursor) body.cursor = cursor;
  const r = await cloudSync.postRaw('/novel/commentapi/comment/list/' + episodeId + '/v1/', [], body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Comment-Source': '4', 'Server-Channel': '18' }
  });
  let j = r && r.json ? r.json : null;
  if (!j && r && r.bodyText) { try { j = JSON.parse(r.bodyText); } catch (e1) { /* 非 JSON 按失败处理 */ } }
  if (!j || Number(j.code) !== 0 || !j.data) return null;
  const data = j.data || {}, info = data.common_list_info || {};
  const items = (data.data_list || []).map(appCommentItem).filter(x => x.id);
  return {
    ok: true, items, total: Number(info.total || 0) || 0, hasMore: !!info.has_more,
    cursor: info.cursor || '', offset: 0, src: 'app'
  };
}
ipcMain.handle('hg:comments', async (e, p) => {
  try {
    const seriesId = String((p && p.seriesId) || '').trim();
    const episodeId = String((p && p.episodeId) || '').trim();
    const scope = (p && p.scope === 'series') ? 'series' : 'episode';
    const offset = Math.max(0, Math.floor(Number((p && p.offset) || 0)) || 0);
    const count = Math.min(50, Math.max(1, Number((p && p.count) || 20)));
    // 红果 App 评论的翻页游标是一段 JSON 文本（session_id + offset），原样回传，别二次加工
    const cursor = (p && p.cursor) || '';
    if (!/^\d{1,24}$/.test(seriesId) || !/^\d{1,24}$/.test(episodeId)) return { ok: false, error: '剧集编号无效', items: [] };
    if (scope === 'episode') {
      try {
        const a = await hgAppCommentList(seriesId, episodeId, count, cursor);
        if (a && (a.items.length || !a.hasMore)) return { ...a, offset: offset + a.items.length };
      } catch (eA) { /* 走下面的官网接口兜底 */ }
    }
    const r = await hgWebGetJson('/api/pc/comments', {
      aid: 8662, series_id: seriesId, group_id: scope === 'series' ? seriesId : episodeId, scope, offset, count
    }, seriesId);
    const j = r && r.json;
    if (!j || !j.isSuccess || !j.data) return { ok: false, error: '评论加载失败，请稍后重试', items: [] };
    const data = j.data || {};
    const items = (data.items || []).map(pickWebComment).filter(x => x.id);
    const nextOffset = Number(data.next_offset);
    return {
      ok: true, items, total: Number(data.total_count || 0) || 0,
      hasMore: !!data.has_more, offset: Number.isFinite(nextOffset) ? nextOffset : offset + items.length,
      cursor: '', src: 'web'
    };
  } catch (err) {
    return { ok: false, error: '评论加载失败，请稍后重试', items: [] };
  }
});
// v95：给评论点赞 / 取消赞。红果 App 评论服务：POST /novel/commentapi/comment/do_action/v1/
// body { object_id, object_type: 8, action_type: 8=赞/9=取消, comment_type: 4, business_param }，带 Comment-Source / Server-Channel。
// 必须登录红果账号（未登录回 103006）；过程写 danmaku-diag.txt 方便真机排查。
ipcMain.handle('hg:commentLike', async (e, p) => {
  const diag = ['kind=comment-like'];
  try {
    const commentId = String((p && p.commentId) || '').trim();
    const liked = !!(p && p.liked);
    if (!/^\d{1,24}$/.test(commentId)) return { ok: false, error: '评论编号无效' };
    if (!sessionCookie()) return { ok: false, needLogin: true, error: '登录后才能给评论点赞' };
    try { await syncAccountCookieFromPartition(); } catch (e0) { /* 同步失败就用现有快照 */ }
    try { cloudSyncAttachSession(); } catch (e1) { /* 没挂上就按当前快照 */ }
    const sess = sessionCookie();
    diag.unshift('commentId=' + commentId, 'liked=' + liked, 'cookieNames=' + dmCookieNames(sess));
    // v96：点赞请求体按红果 App 实际格式（参考公开客户端两处独立实现）：
    // object_id 是被点赞的评论编号，object_type=8 表示「评论」（弹幕是 2），comment_type=4 单集评论，
    // action_type 8=赞 / 9=取消，business_param.shark_param 带来源页；少了 object_id 服务端会回「参数错误」。
    const body = {
      object_id: commentId, object_type: 8, action_type: liked ? 8 : 9, comment_type: 4,
      business_param: { shark_param: { enter_from: 'MainFragmentActivity', previous_page: '', page_list: 'MainFragmentActivity' } }
    };
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Comment-Source': '4', 'Server-Channel': '18' };
    let res = null, via = 'sign';
    try {
      await cloudDeviceEnsure();
      const r = await cloudSync.commentAction(body, headers);
      res = { status: r.status, headers: r.headers, text: r.bodyText };
    } catch (err) {
      via = 'plain';
      diag.push('sign-path failed: ' + ((err && err.message) || err));
      let prof = dmDeviceProfile();
      if (!prof) { try { await getClient(); } catch (e2) { /* 下面会再读一次 */ } prof = dmDeviceProfile(); }
      if (!prof) {
        danmakuDiag([...diag, 'no device profile']);
        return { ok: false, error: '设备信息还没准备好，请稍后再试' };
      }
      res = await dmPostPlain(body, prof, headers, '/novel/commentapi/comment/do_action/v1/');
    }
    const agw = dmAgwLogin(res.headers);
    let j = null;
    try { j = JSON.parse(res.text); } catch (e3) { /* 下面按状态码处理 */ }
    let code = j ? Number(j.code != null ? j.code : (j.BaseResp && j.BaseResp.StatusCode)) : 0;
    let apiMsg = String((j && (j.message || j.msg)) || '').trim();
    // 有些业务把失败放在 data.error_code 里（外层 code 仍是 0），别当成成功
    if (j && code === 0 && j.data && j.data.error_code != null && Number(j.data.error_code) !== 0) {
      code = Number(j.data.error_code);
      apiMsg = apiMsg || String(j.data.error_msg || j.data.error_message || j.data.message || '').trim();
    }
    const cls = j ? dmClassify(code, agw) : 'fail';
    diag.push('via=' + via + ' http=' + res.status + ' code=' + code + ' msg=' + apiMsg
      + ' agwLogin=' + (agw === null ? '(缺头)' : agw));
    if (cls === 'ok') { danmakuDiag([...diag, 'ok']); return { ok: true, liked }; }
    danmakuDiag([...diag, 'body=' + String(res.text || '').slice(0, 300)]);
    if (cls === 'login') return { ok: false, code, needLogin: true, error: '登录后才能给评论点赞' };
    if (cls === 'blocked') return { ok: false, code, error: '当前账号暂时不能点赞' + (apiMsg ? '（' + apiMsg + '）' : '') };
    return { ok: false, code, error: apiMsg || ('点赞没成功（' + code + '）') };
  } catch (err) {
    try { danmakuDiag([...diag, 'exception: ' + ((err && err.message) || err)]); } catch (e5) { /* 写不进就算了 */ }
    return { ok: false, error: '点赞失败，请检查网络后重试' };
  }
});
ipcMain.handle('hg:commentReplies', async (e, p) => {
  try {
    const commentId = String((p && p.commentId) || '').trim();
    const seriesId = String((p && p.seriesId) || '').trim();
    const scope = (p && p.scope === 'series') ? 'series' : 'episode';
    const offset = Math.max(0, Math.floor(Number((p && p.offset) || 0)) || 0);
    const count = Math.min(50, Math.max(1, Number((p && p.count) || 20)));
    if (!/^\d{1,24}$/.test(commentId)) return { ok: false, error: '评论编号无效', items: [] };
    const r = await hgWebGetJson('/api/pc/comment-replies', { comment_id: commentId, scope, offset, count }, seriesId);
    const j = r && r.json;
    if (!j || !j.isSuccess || !j.data) return { ok: false, error: '回复加载失败，请稍后重试', items: [] };
    const data = j.data || {};
    const items = (data.items || []).map(pickWebComment).filter(x => x.id);
    const nextOffset = Number(data.next_offset);
    return {
      ok: true, items, total: Number(data.total_count || 0) || 0,
      hasMore: !!data.has_more, offset: Number.isFinite(nextOffset) ? nextOffset : offset + items.length
    };
  } catch (err) {
    return { ok: false, error: '回复加载失败，请稍后重试', items: [] };
  }
});
// v89：发评论改成「按顺序试几种写法」。
// 之前一直用 comment_type=21（那是弹幕那条流程），服务器回 103001「参数错误 / 有必填项没赋值」。
// 单集评论的列表接口用的是 comment_source=4、server_channel=18、comment_type=4、group_type=30，
// 发评论也照这套来；一次点发送按顺序试几种写法，哪种通过就用哪种，过程记进 danmaku-diag.txt。
function commentSendAttempts(seriesId, episodeId, text) {
  const shark = { enter_from: 'MainFragmentActivity', previous_page: '', page_list: 'MainFragmentActivity', type: 'short_play' };
  const hdr4 = { 'comment-source': '4', 'server-channel': '18' };
  // v93：按红果 App 发评论的写法（与公开客户端实测通过的协议一致）放第一位：
  // 单集评论 data_type=4 / commit_source=3，business_param 带 book_id、offset=0、text_feature、has_aigc_content、log_extra
  const ref4 = {
    aid: 8662, group_id: episodeId, group_type: 30, data_type: 4, commit_source: 3, text,
    business_param: {
      book_id: seriesId, ignore_urge_rule: false, offset: 0, text_feature: {},
      has_aigc_content: false, preset_text_id: '', log_extra: {},
    },
  };
  const ep4 = {
    aid: 8662, comment_source: 4, server_channel: 18, comment_type: 4, group_type: 30,
    group_id: episodeId, text, rich_text: [],
    business_param: { book_id: seriesId, req_type: 0 },
  };
  return [
    { name: 'ref4', headers: hdr4, body: ref4 },
    { name: 'ep4-hdr', headers: hdr4, body: ep4 },
    { name: 'ep4', headers: null, body: ep4 },
    { name: 'ep4-full', headers: hdr4, body: {
      ...ep4, commit_source: 1500, data_type: 4, compliance_status: 0,
      business_param: { book_id: seriesId, req_type: 0, ignore_urge_rule: false, shark_param: shark },
    } },
    { name: 'ep4-item', headers: hdr4, body: {
      ...ep4, compliance_status: 0,
      business_param: { book_id: seriesId, req_type: 0, item_id: episodeId, need_count: false },
    } },
    { name: 'old21', headers: null, body: {
      aid: 8662, comment_source: 601, server_channel: 1000, comment_type: 21,
      commit_source: 1500, data_type: 21, group_type: 30, group_id: episodeId,
      text, rich_text: [],
      business_param: { book_id: seriesId, ignore_urge_rule: false, shark_param: shark },
    } },
  ];
}
ipcMain.handle('hg:commentSend', async (e, p) => {
  const diag = ['kind=comment'];
  try {
    const seriesId = String((p && p.seriesId) || '').trim();
    const episodeId = String((p && p.episodeId) || '').trim();
    const text = String((p && p.text) || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!/^\d{1,24}$/.test(seriesId) || !/^\d{1,24}$/.test(episodeId)) return { ok: false, error: '剧集编号无效' };
    if (!text) return { ok: false, error: '评论内容不能为空' };
    if (text.length > 200) return { ok: false, error: '评论最多 200 个字' };
    if (!sessionCookie()) return { ok: false, needLogin: true, error: '登录后才能发表评论' };
    try { await syncAccountCookieFromPartition(); } catch (e0) { /* 同步失败就用现有快照 */ }
    const sess = sessionCookie();
    diag.unshift('seriesId=' + seriesId, 'episodeId=' + episodeId, 'cookieNames=' + dmCookieNames(sess));
    const attempts = commentSendAttempts(seriesId, episodeId, text);
    let last = null, anyLogin = null, anyBlocked = null;
    for (const a of attempts) {
      let res = null;
      let via = 'sign';
      const headers = { 'Content-Type': 'application/json; charset=utf-8', ...(a.headers || {}) };
      try {
        await cloudDeviceEnsure();
        const r = await cloudSync.sendComment(a.body, headers);
        res = { status: r.status, headers: r.headers, text: r.bodyText };
      } catch (err) {
        via = 'plain';
        diag.push('try ' + a.name + ' sign-path failed: ' + ((err && err.message) || err));
        let prof = dmDeviceProfile();
        if (!prof) { try { await getClient(); } catch (e2) { /* 下面会再读一次 */ } prof = dmDeviceProfile(); }
        if (!prof) {
          danmakuDiag([...diag, 'no device profile']);
          return { ok: false, error: '设备信息还没准备好，请稍后再试' };
        }
        res = await dmPostPlain(a.body, prof, headers);
      }
      const agw = dmAgwLogin(res.headers);
      let j = null;
      try { j = JSON.parse(res.text); } catch (e3) { /* 下面按状态码处理 */ }
      if (!j) {
        diag.push('try ' + a.name + ' via=' + via + ' http=' + res.status + ' agwLogin=' + (agw === null ? '(缺头)' : agw)
          + ' non-json body=' + String(res.text || '').slice(0, 200));
        last = { res, j: null, code: 0, apiMsg: '', agw, cls: 'fail', name: a.name };
        continue;
      }
      const code = Number(j.code != null ? j.code : (j.BaseResp && j.BaseResp.StatusCode));
      const apiMsg = String(j.message || (j.BaseResp && j.BaseResp.StatusMessage) || '').trim();
      const cls = dmClassify(code, agw);
      diag.push('try ' + a.name + ' via=' + via + ' http=' + res.status + ' code=' + code + ' msg=' + apiMsg
        + ' agwLogin=' + (agw === null ? '(缺头)' : agw) + ' debug=' + String(j.debug_info || '').slice(-90));
      last = { res, j, code, apiMsg, agw, cls, name: a.name };
      if (cls === 'ok') {
        const data = j.data || {};
        const posted = data.comment_info || data.comment || data;
        const id = String((posted && posted.comment_id) || data.comment_id || '');
        danmakuDiag([...diag, 'ok via=' + a.name, 'body=' + String(res.text || '').slice(0, 300)]);
        return { ok: true, id };
      }
      if (cls === 'login') anyLogin = last;
      else if (cls === 'blocked') anyBlocked = last;
      await new Promise(r => setTimeout(r, 300));
    }
    const fail = anyLogin || anyBlocked || last;
    if (!fail) return { ok: false, error: '发送失败，请稍后重试' };
    if (fail.cls === 'login' || fail.cls === 'blocked') {
      let expired = false;
      let note = 'ok';
      try {
        await syncAccountCookieFromPartition();
        await verifyAccountConfirmed(store.account.cookie);
      } catch (err) {
        if (err && err.authInvalid) { expired = true; note = 'authInvalid'; }
        else note = 'skip:' + ((err && err.message) || err);
      }
      diag.push('verify=' + note, 'body=' + String(fail.res.text || '').slice(0, 400));
      danmakuDiag(diag);
      if (expired) {
        accountDiag('login cleared: comment authInvalid cookie=' + authCookieNameList(store.account && store.account.cookie));
        store.account = null;
        saveData(store);
        cloudSync.setSession(null);
        if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: false, expired: true });
        return { ok: false, code: fail.code, needLogin: true, error: '登录已过期，请重新登录后再发评论' };
      }
      if (fail.cls === 'login') {
        return { ok: false, code: fail.code, error: '评论服务没认到登录状态，这条暂时发不出去（登录本身是好的，不影响看剧）' };
      }
      return { ok: false, code: fail.code, error: '当前账号暂时不能发评论' + (fail.apiMsg ? '（' + fail.apiMsg + '）' : '') };
    }
    diag.push('body=' + String(fail.res.text || '').slice(0, 400));
    danmakuDiag(diag);
    if (fail.res.status !== 200) return { ok: false, error: '发送失败（HTTP ' + fail.res.status + '）' };
    return { ok: false, code: fail.code, error: fail.apiMsg || ('发送失败（' + fail.code + '）') };
  } catch (err) {
    try { danmakuDiag([...diag, 'exception: ' + ((err && err.message) || err)]); } catch (e5) {}
    return { ok: false, error: '发送失败，请检查网络后重试' };
  }
});

// 相关推荐：取不到返回空数组
ipcMain.handle('hg:recommend', async (e, seriesId) => {
  try {
    const c = await getClient();
    const r = await c.seriesRecommend(seriesId);
    const cells = Array.isArray(r) ? r : [r];
    const items = [];
    for (const cell of cells) {
      for (const s of (cell && cell.items) || []) {
        const p = pickSeries(s);
        if (p && p.id && p.id !== String(seriesId)) items.push(p);
      }
    }
    return items;
  } catch (err) { return []; }
});

// 系列剧（多季合集）：取不到就返回空数组，前端据此隐藏「系列剧」标签
// v46：opts.light=true 时只返回合集列表（季号/集数），不逐季补封面与热度——自动接下一季用，省掉几秒等待
ipcMain.handle('hg:seasons', async (e, seriesId, opts) => {
  const light = !!(opts && opts.light);
  try {
    const c = await getClient();
    const album = await c.seasons(seriesId);
    const list = (album.seasons || []).map(s => ({
      seriesId: String(s.series_id || ''),
      title: s.title || '',
      index: s.index || 0,
      episodeCount: s.episode_count || 0
    })).filter(s => s.seriesId);
    if (light) {
      list.forEach(s => { s.cover = ''; s.heat = ''; });
      return list;
    }
    // 每季补封面与热度（最多 3 路并发，单季失败用当前剧封面兜底、热度留空）
    let done = 0;
    const enrich = async (s) => {
      try {
        const detail = await c.getSeries(s.seriesId);
        s.cover = detail.cover_url || '';
        s.heat = detail.heat || detail.heat_value || '';
      } catch (_) { s.cover = ''; s.heat = ''; }
      done++;
    };
    const CONC = 3;
    const queue = [...list];
    const workers = Array.from({ length: Math.min(CONC, queue.length) }, async () => {
      while (queue.length) { const s = queue.shift(); if (s) await enrich(s); }
    });
    await Promise.all(workers);
    // 单季封面缺失时用当前剧的封面兜底（调用方上下文里的剧）
    try {
      const cur = await c.getSeries(seriesId);
      const curCover = cur.cover_url || '';
      list.forEach(s => { if (!s.cover) s.cover = curCover; });
    } catch (_) {}
    return list;
  } catch (err) { return []; }
});

// ---------- 加密视频解密代理 ----------
// 红果的流是 CENC(AES-CTR) 加密的 HEVC MP4，浏览器 <video> 播不了。
// 用本地 ffmpeg 以内容密钥解密后通过 hgvideo:// 流式喂给播放器。
const { spawn } = require('child_process');

function findFfmpeg() {
  // 优先用应用目录/打包内置的 ffmpeg，其次系统 PATH
  const local = path.join(__dirname, 'ffmpeg.exe');
  if (process.platform === 'win32' && fs.existsSync(local)) return local;
  const bundled = path.join(process.resourcesPath || '', 'ffmpeg.exe');
  if (fs.existsSync(bundled)) return bundled;
  return process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
}

const videoJobs = new Map(); // token -> {url, key, child}
let activeVideoToken = null;      // 正在播放的一路
let prefetchVideoToken = null;    // 连播预载的一路（与播放并存）

function killToken(t) {
  const j = videoJobs.get(t);
  if (j) j.killed = true; // 主动结束：不是「流中途断了」，别再给渲染层推错误
  if (j && j.child && !j.child.killed) { try { j.child.kill('SIGKILL'); } catch (_) {} }
  videoJobs.delete(t);
}

let videoGen = 0; // v70：起流代次，防止异步探测期间又换了集导致旧调用覆盖新流
ipcMain.handle('hg:video', async (e, { url, key, mode, startAt }) => {
  // v70：startAt——从这一秒起流（续播/跳过片头/指定位置），解密进程加 -ss；返回 { src, base }
  // base 是实际起播的关键帧时间（输入跳转只能落到目标前最近的关键帧，探不到就用目标秒）
  const st = Number.isFinite(+startAt) && +startAt > 0.3 ? +startAt : 0;
  if (mode === 'prefetch') {
    // 预载路：只停掉上一个预载，不影响正在播放的一路
    if (prefetchVideoToken) killToken(prefetchVideoToken);
    const token = crypto.randomBytes(16).toString('hex');
    videoJobs.set(token, { url, key });
    prefetchVideoToken = token;
    return { src: 'hgvideo://p/' + token, base: 0 };
  }
  const gen = ++videoGen;
  let base = st, probed = false;
  if (st > 0.3) {
    const kf = await probeSeekStart({ url, key }, st);
    base = pickSeekBase(kf, st);
    probed = Number.isFinite(kf); // v112：探测成败带回渲染层落诊断（探测失败时基线可能比实际画面偏后最多一个关键帧）
  }
  if (gen !== videoGen) return null; // 期间又换了集/换了流，本次作废
  // 正式播放：停掉上一路播放和遗留预载
  if (activeVideoToken) killToken(activeVideoToken);
  if (prefetchVideoToken) killToken(prefetchVideoToken);
  prefetchVideoToken = null;
  const token = crypto.randomBytes(16).toString('hex');
  videoJobs.set(token, { url, key, startAt: st });
  activeVideoToken = token;
  return { src: 'hgvideo://p/' + token, base, probed };
});

// 连播无缝切换：预载路转正，停掉旧播放路
ipcMain.handle('hg:videoPromote', () => {
  if (prefetchVideoToken) {
    if (activeVideoToken) killToken(activeVideoToken);
    activeVideoToken = prefetchVideoToken;
    prefetchVideoToken = null;
  }
  return true;
});

// ---------- v70：进度条跳转（本地解密流按时间重新起流） ----------
// 本地解密流是一条从头到尾的连续流，Chromium 认为不可定位（seekable 只有 [0,0]），
// 点进度条/快进退时没法设 currentTime。做法：杀掉当前解密进程，用同一个源加 `-ss 目标秒`
// 从目标位置重新起一路（新 token），视频元素从头播这一路，界面用 base 偏移还原整集时间。
// 输入跳转只能落到目标之前最近的关键帧（实测红果流关键帧间隔 1~4 秒），先探一下真实落点，
// 让进度条/时间与画面内容对得上。
// 从 ffmpeg 的输入信息里取起始时间（Duration: …, start: 116.200000）
function parseSeekStartInfo(text) {
  const m = String(text || '').match(/start:\s*([0-9.]+)/);
  const v = m ? parseFloat(m[1]) : NaN;
  return Number.isFinite(v) && v >= 0 ? v : null;
}
// 探测到的关键帧时间只在合理范围内才采用（不能比目标还靠后太多，也不能是 0/垃圾值）
function pickSeekBase(kf, t) {
  return (Number.isFinite(kf) && kf > 0 && kf <= t + 0.5) ? kf : t;
}

function probeSeekStart(job, t) {
  return new Promise(resolve => {
    let done = false;
    const tmp = path.join(app.getPath('temp'), 'hg-seek-probe-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.mp4');
    const finish = v => {
      if (done) return; done = true;
      try { fs.unlinkSync(tmp); } catch (_) {}
      resolve(v);
    };
    const ffmpeg = findFfmpeg();
    const args = ['-v', 'error', '-y', '-ss', String(t)];
    if (job.key) args.push('-decryption_key', job.key);
    // -copyts + 非分片 mp4：把原始时间戳留住，再用 ffmpeg -i 读出 start（不依赖 ffprobe）
    args.push('-i', job.url, '-map', '0:v:0', '-c', 'copy', '-copyts', '-frames:v', '1', '-f', 'mp4', tmp);
    let child;
    try { child = spawn(ffmpeg, args, { windowsHide: true }); } catch (_) { return finish(null); }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} finish(null); }, 4000);
    child.on('error', () => { clearTimeout(timer); finish(null); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return finish(null);
      let err = '';
      let info;
      try { info = spawn(ffmpeg, ['-hide_banner', '-i', tmp, '-f', 'null', '-'], { windowsHide: true }); } catch (_) { return finish(null); }
      const t2 = setTimeout(() => { try { info.kill('SIGKILL'); } catch (_) {} finish(null); }, 4000);
      info.stderr.on('data', d => { if (err.length < 8000) err += String(d); });
      info.on('error', () => { clearTimeout(t2); finish(null); });
      info.on('close', () => {
        clearTimeout(t2);
        finish(parseSeekStartInfo(err));
      });
    });
  });
}

// 在 job 的同一路源上，从 t 秒处重新起一路（杀掉旧解密进程，换新 token）
function startVideoJobAt(job, t) {
  if (!job) return null;
  job.killed = true; // 主动换流，不算「流中途断了」
  if (job.child && !job.child.killed) { try { job.child.kill('SIGKILL'); } catch (_) {} }
  const token = crypto.randomBytes(16).toString('hex');
  const st = Number.isFinite(+t) && +t > 0.3 ? +t : 0;
  videoJobs.set(token, { url: job.url, key: job.key, transcode: !!job.transcode, startAt: st });
  return token;
}

async function restartActiveJobAt(t) {
  const job = videoJobs.get(activeVideoToken);
  if (!job) return null;
  const tt = Math.max(0, Number(t) || 0);
  let base = tt, probed = false;
  if (tt > 0.3) {
    const kf = await probeSeekStart(job, tt);
    base = pickSeekBase(kf, tt); // 实际起播的关键帧时间
    probed = Number.isFinite(kf); // v112：探测成败带回渲染层落诊断
  }
  if (videoJobs.get(activeVideoToken) !== job) return null; // 期间又换了集/换了流
  const token = startVideoJobAt(job, tt);
  if (!token) return null;
  videoGen++; // 让还在探测中的 hg:video 调用作废，别覆盖这次跳转
  activeVideoToken = token;
  return { src: 'hgvideo://p/' + token, base, probed };
}

ipcMain.handle('hg:videoSeek', async (e, t) => restartActiveJobAt(t));

// 转码兜底：渲染层检测到画面解不动时，把这一路换成「转码参数」的**新会话**重新拉流。
// v39：不再让渲染层把同一个 hgvideo:// 地址重新赋给 video.src——那样 Chromium 会带
// `Range: bytes=N-` 续传请求，而本地流每次都从头转码、无法按字节偏移续传，结果播放器拿到错位数据
// → 有声音没画面（实测复现：range=bytes=1769472- + 从头返回 → 解码报错、videoWidth 恒 0）。
// 换一个新 token 的地址，Chromium 就会老老实实从 bytes=0- 重新拉，画面正常出来。
ipcMain.handle('hg:videoTranscode', (e, srcUrl) => {
  const token = String(srcUrl || '').replace(/^hgvideo:\/\/p\//, '');
  const job = videoJobs.get(token);
  if (!job) return null;
  job.killed = true;
  if (job.child && !job.child.killed) { try { job.child.kill('SIGKILL'); } catch (_) {} }
  const newToken = crypto.randomBytes(16).toString('hex');
  videoJobs.set(newToken, { url: job.url, key: job.key, transcode: true, startAt: job.startAt || 0 });
  videoJobs.delete(token);
  if (activeVideoToken === token) activeVideoToken = newToken;
  if (prefetchVideoToken === token) prefetchVideoToken = newToken;
  return 'hgvideo://p/' + newToken;
});

// 渲染层诊断落盘：播放页的「有声音无画面」检测、转码结果、解码能力都写进同一个 playback-diag.txt
ipcMain.handle('hg:diag', (e, lines) => {
  const arr = Array.isArray(lines) ? lines : [String(lines || '')];
  playbackDiag(arr.map(x => 'renderer: ' + String(x)));
  return true;
});

// v100：把窗口里视频正中那一块截下来看亮度——「解码出来是亮的、屏幕上那一块却全黑」时，
// 画布取帧是看不出来的（画布读的是解码帧，贴没贴到屏幕上只有截图知道）。
// 渲染层只在播起来、画布那块的亮度够亮时才来问（约 3 秒一次），这里只截一小块、缩到 32×18 算平均亮度。
ipcMain.handle('hg:screenProbe', async (e, p) => {
  try {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return { ok: false };
    const r = p && p.rect;
    if (!r) return { ok: false };
    const rect = {
      x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)),
      width: Math.max(8, Math.round(r.width)), height: Math.max(8, Math.round(r.height))
    };
    const img = await win.webContents.capturePage(rect);
    if (!img || img.isEmpty()) return { ok: false };
    const small = img.resize({ width: 32, height: 18, quality: 'fast' });
    const bmp = small.getBitmap(); // BGRA
    let sum = 0, mx = 0, n = 0;
    for (let i = 0; i + 3 < bmp.length; i += 4) {
      const l = bmp[i] * 0.114 + bmp[i + 1] * 0.587 + bmp[i + 2] * 0.299;
      sum += l; if (l > mx) mx = l; n++;
    }
    if (!n) return { ok: false };
    return { ok: true, mean: +(sum / n).toFixed(1), max: +mx.toFixed(1) };
  } catch (err) { return { ok: false }; }
});

// v101：真·屏幕截图取亮度——抓显示器上实际呈现出来的像素（desktopCapturer 走系统桌面采集），
// 专治「窗口内部截图是亮的、屏幕上那一块却是黑的」：1.8.64 真机日志里画布亮、窗口截图也亮，
// 可用户看到的就是黑屏——黑在显卡/桌面显示这一层，只有抓真实屏幕才看得见。
// 只截一小块区域：把窗口里视频正中那一块换算成屏幕坐标，再从整屏缩略图里裁出来缩到 32×18 算亮度。
ipcMain.handle('hg:screenRealLuma', async (e, p) => {
  try {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return { ok: false };
    if (!win.isFocused()) return { ok: false, why: 'unfocused' }; // 没焦点时上面可能盖着别的窗口，别拿别人的画面判黑
    const r = p && p.rect;
    if (!r) return { ok: false };
    const cb = win.getContentBounds();
    const cx = cb.x + Math.round(r.x + r.width / 2), cy = cb.y + Math.round(r.y + r.height / 2);
    const disp = screen.getDisplayMatching({ x: cx, y: cy, width: 1, height: 1 });
    const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 512, height: 512 } });
    if (!srcs || !srcs.length) return { ok: false };
    const src = srcs.find(s => String(s.display_id) === String(disp.id)) || srcs[0];
    const img = src.thumbnail;
    if (!img || img.isEmpty()) return { ok: false };
    const ts = img.getSize();
    const kx = ts.width / disp.bounds.width, ky = ts.height / disp.bounds.height;
    // v102：两端都夹到缩略图范围内，窗口一部分移出屏幕时不会裁偏
    const clamp = (v, hi) => Math.max(0, Math.min(hi, Math.round(v)));
    const x0 = clamp((cb.x + r.x - disp.bounds.x) * kx, ts.width);
    const y0 = clamp((cb.y + r.y - disp.bounds.y) * ky, ts.height);
    const x1 = clamp((cb.x + r.x + r.width - disp.bounds.x) * kx, ts.width);
    const y1 = clamp((cb.y + r.y + r.height - disp.bounds.y) * ky, ts.height);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 8 || h < 8) return { ok: false };
    const small = img.crop({ x: x0, y: y0, width: w, height: h }).resize({ width: 32, height: 18, quality: 'fast' });
    const bmp = small.getBitmap(); // BGRA
    let sum = 0, mx = 0, n = 0;
    for (let i = 0; i + 3 < bmp.length; i += 4) {
      const l = bmp[i] * 0.114 + bmp[i + 1] * 0.587 + bmp[i + 2] * 0.299;
      sum += l; if (l > mx) mx = l; n++;
    }
    if (!n) return { ok: false };
    return { ok: true, mean: +(sum / n).toFixed(1), max: +mx.toFixed(1) };
  } catch (err) { return { ok: false }; }
});

// v101：逼窗口重新合成一次——视频那块黑在显示层时，刷新一遍窗口（重绘 + 换一下置顶顺序）让系统重新贴图
ipcMain.handle('hg:forceRecompose', async () => {
  try {
    if (!win || win.isDestroyed()) return { ok: false };
    try { win.webContents.invalidate(); } catch (_) {}
    // v102：全屏窗口切置顶可能被系统踢出全屏，只重绘不切置顶
    try { if (!win.isFullScreen()) { const top = win.isAlwaysOnTop(); win.setAlwaysOnTop(true); win.setAlwaysOnTop(top); } } catch (_) {}
    return { ok: true };
  } catch (err) { return { ok: false }; }
});

async function pipeDecryptedStream(token, rangeHeader) {
  const job = videoJobs.get(token);
  if (!job) throw new Error('播放会话不存在');
  const ffmpeg = findFfmpeg();
  // 转码兜底：机器解不动原画面编码时，同画质转成通用编码（音频照搬，不降清晰度）
  // v39：-g 60（2 秒一个关键帧）——分段封装按关键帧切分，关键帧越密首帧到得越快，转码后起播更及时
  const vArgs = job.transcode ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-g', '60', '-c:a', 'copy'] : ['-c', 'copy'];
  const args = [
    '-v', 'error',
    ...(job.startAt > 0.3 ? ['-ss', String(job.startAt)] : []), // v70：从指定秒起解密（落到目标前最近的关键帧）
    '-decryption_key', job.key,
    '-i', job.url,
    ...vArgs,
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4',
    'pipe:1'
  ];
  const child = spawn(ffmpeg, args, { windowsHide: true });
  if (job) job.child = child;
  child.on('error', (err) => {
    console.error('ffmpeg spawn error:', err.message);
    // 解密组件起不来（常见：被杀毒软件拦截/隔离），让播放页看得见
    if (win && !win.isDestroyed()) win.webContents.send('hg:videoError', { reason: '解密组件启动失败，可能被杀毒软件拦截', token });
  });
  child.stderr.on('data', (d) => console.error('ffmpeg:', d.toString().slice(0, 300)));
  // v48：解密进程中途异常退出（网络断了、上游流断了）以前是静默的——播放器拿到的流突然结束，
  // 画面变黑停住还没提示。这里主动告诉渲染层，让它可以自动重连/换转码/给出明确提示。
  child.on('close', (code, signal) => {
    if (!job || job.child !== child || job.killed) return; // 主动换集/转码/退出，不算出错
    if (code === 0) return; // 正常播完
    console.error('ffmpeg closed abnormally:', code, signal);
    // v71：报错带上这一路的 token——换集/重试后旧流晚到的报错，渲染层按 token 丢掉，
    // 不会再盖住「需要重新登录」这类真正的提示；还没吐出过画面就退出的，也别再说成「中途断开」
    const reason = job.gotData ? '视频流中途断开（解密组件异常退出）' : '视频流加载失败（解密组件没能取到画面）';
    if (win && !win.isDestroyed()) win.webContents.send('hg:videoError', { reason, token });
  });
  return child;
}

// ---------- 系统悬浮小窗：置顶迷你播放窗 ----------
let miniWin = null;
function createMiniWin(portrait) {
  if (miniWin && !miniWin.isDestroyed()) { miniWin.focus(); return miniWin; }
  const w = portrait ? 300 : 440, h = portrait ? 534 : 248;
  miniWin = new BrowserWindow({
    width: w, height: h, frame: false, resizable: true, show: false,
    backgroundColor: '#000000', icon: APP_ICON,
    webPreferences: { preload: path.join(__dirname, 'renderer', 'mini-preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  miniWin.setAlwaysOnTop(true, 'screen-saver');
  miniWin.setAspectRatio(portrait ? 9 / 16 : 16 / 9);
  miniWin.loadFile(path.join(__dirname, 'renderer', 'mini.html'));
  miniWin.once('ready-to-show', () => { if (miniWin && !miniWin.isDestroyed()) miniWin.show(); });
  miniWin.on('closed', () => { miniWin = null; if (win && !win.isDestroyed()) win.webContents.send('hg:miniEvent', { type: 'wm-closed' }); });
  return miniWin;
}

ipcMain.handle('mini:open', async (e, state) => {
  const mw = createMiniWin(!!state.portrait);
  let st = state || {};
  // v70：本地解密流给小窗时要从当前进度接着播（同一个 token 再拉一遍会从头开始）
  if (typeof st.src === 'string' && st.src.startsWith('hgvideo://p/')) {
    const t = Math.max(0, Number(st.time) || 0);
    const r = await restartActiveJobAt(t);
    if (r) st = { ...st, src: r.src, time: 0, base: r.base };
  }
  if (mw.webContents.isLoading()) {
    mw.webContents.once('did-finish-load', () => { try { mw.webContents.send('mini:load', st); } catch (_) {} });
  } else {
    try { mw.webContents.send('mini:load', st); } catch (_) {}
  }
  return true;
});
ipcMain.on('mini:stream', (e, p) => { if (miniWin && !miniWin.isDestroyed()) miniWin.webContents.send('mini:stream', p); });
ipcMain.on('mini:toggle', () => { if (miniWin && !miniWin.isDestroyed()) miniWin.webContents.send('mini:toggle'); });
ipcMain.on('mini:seek', (e, t) => { if (miniWin && !miniWin.isDestroyed()) miniWin.webContents.send('mini:seek', t); });
// v70：小窗里的本地解密流跳转——同样按目标秒重新起一路
ipcMain.on('mini:seekStream', async (e, t) => {
  if (!miniWin || miniWin.isDestroyed()) return;
  const r = await restartActiveJobAt(t);
  if (r && miniWin && !miniWin.isDestroyed()) {
    try { miniWin.webContents.send('mini:stream', { src: r.src, time: 0, base: r.base, paused: false }); } catch (_) {}
  }
});
ipcMain.on('mini:event', (e, ev) => {
  if (win && !win.isDestroyed()) win.webContents.send('hg:miniEvent', ev);
  if (ev && (ev.type === 'back' || ev.type === 'stop') && miniWin && !miniWin.isDestroyed()) miniWin.close();
});
ipcMain.handle('mini:focus', () => { if (miniWin && !miniWin.isDestroyed()) miniWin.focus(); return true; });
// v49：主窗口切剧/切集失败时关掉小窗，避免小窗还停在上一部
ipcMain.handle('mini:close', () => { if (miniWin && !miniWin.isDestroyed()) { try { miniWin.close(); } catch (_) {} } return true; });

// ---------- 下载管理：解密转存（每部剧一个文件夹，文件夹名=剧名；保存位置可改） ----------
const downloadTasks = new Map(); // id -> task（child 引用不对外）
const downloadQueue = []; // 满载时排队，最多同时 DL_MAX_CONCURRENT 路
let dlRunning = 0;
const DL_MAX_CONCURRENT = 2;
let dlSeq = 0;
let dlLoaded = false;
let dlSaveTimer = null;
const DL_RECORD_FILE = path.join(DATA_DIR, 'downloads.json');

function defaultDownloadDir() { return path.join(app.getPath('downloads'), '红果短剧'); }
function getDownloadDir() {
  const custom = (store && store.settings && store.settings.downloadDir) ? String(store.settings.downloadDir).trim() : '';
  return custom || defaultDownloadDir();
}

// 剧名/集名做文件夹和文件名：去掉 Windows 不允许的字符，保留中文标点和空格
function sanitizeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '').slice(0, 60) || '未命名';
}
function dlSeriesDir(seriesTitle) { return path.join(getDownloadDir(), sanitizeName(seriesTitle)); }
function dlTargetFile(seriesTitle, epTitle) { return path.join(dlSeriesDir(seriesTitle), sanitizeName(epTitle) + '.mp4'); }

function dlPublic(task) {
  return {
    id: task.id, seq: task.seq || 0, epId: task.epId, seriesId: task.seriesId || '',
    seriesTitle: task.seriesTitle || '', epTitle: task.epTitle || '',
    status: task.status, pct: task.pct || 0, file: task.file || '',
    duration: task.duration || 0, errorMsg: task.errorMsg || '', createdAt: task.createdAt || 0
  };
}

function dlSaveNow() {
  try {
    const rows = [...downloadTasks.values()].map(t => ({
      id: t.id, seq: t.seq || 0, epId: t.epId, seriesId: t.seriesId || '',
      seriesTitle: t.seriesTitle || '', epTitle: t.epTitle || '',
      status: t.status, pct: t.pct || 0, file: t.file || '',
      duration: t.duration || 0, errorMsg: t.errorMsg || '', createdAt: t.createdAt || 0
    }));
    fs.writeFileSync(DL_RECORD_FILE, JSON.stringify(rows));
  } catch (_) {}
}
function dlScheduleSave() {
  if (dlSaveTimer) return;
  dlSaveTimer = setTimeout(() => { dlSaveTimer = null; dlSaveNow(); }, 600);
}

// 启动时读回下载记录：上次没下完的、文件被手动删掉的，标成「失败」，能直接点重试
function dlLoad() {
  if (dlLoaded) return;
  dlLoaded = true;
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(DL_RECORD_FILE, 'utf8')); } catch (_) { rows = []; }
  if (!Array.isArray(rows)) rows = [];
  for (const r of rows) {
    if (!r || !r.id) continue;
    const t = {
      id: r.id, seq: r.seq || 0, epId: r.epId, seriesId: r.seriesId || '',
      seriesTitle: r.seriesTitle || '', epTitle: r.epTitle || '',
      url: '', key: '', duration: r.duration || 0,
      status: r.status || 'done', pct: r.pct || 0, file: r.file || '',
      errorMsg: r.errorMsg || '', createdAt: r.createdAt || 0, child: null
    };
    if (t.status === 'downloading' || t.status === 'queued') {
      t.status = 'error'; t.pct = 0; t.errorMsg = '上次没下完，点重试继续';
    } else if (t.status === 'done' && (!t.file || !fs.existsSync(t.file))) {
      t.status = 'error'; t.errorMsg = '文件不在了（可能被手动删除），点重试重新下';
    }
    downloadTasks.set(t.id, t);
    if (t.seq > dlSeq) dlSeq = t.seq;
  }
}

function dlPush(task) {
  downloadTasks.set(task.id, task);
  dlScheduleSave();
  if (win && !win.isDestroyed()) win.webContents.send('dl:progress', dlPublic(task));
}

function startDlFfmpeg(task) {
  const ffmpeg = findFfmpeg();
  try { fs.mkdirSync(path.dirname(task.file), { recursive: true }); } catch (_) {}
  try { if (fs.existsSync(task.file)) fs.unlinkSync(task.file); } catch (_) {}
  const args = ['-v', 'error', '-y'];
  if (task.key) args.push('-decryption_key', task.key);
  args.push('-i', task.url, '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', '-progress', 'pipe:2', task.file);
  const child = spawn(ffmpeg, args, { windowsHide: true });
  task.child = child;
  // spawn 失败时 error 和 close 会先后触发，只允许扣一次并发计数
  let dlCounted = false;
  const dlCountDown = () => { if (!dlCounted) { dlCounted = true; dlRunning--; } };
  child.on('error', () => {
    dlCountDown();
    if (task.status !== 'canceled') { task.status = 'error'; task.errorMsg = '启动下载失败（找不到下载组件或没有写入权限）'; }
    dlMaybeNext();
    dlPush(task);
  });
  child.stderr.on('data', (d) => {
    // -progress 输出 out_time_ms（微秒），对照总时长算百分比
    let last = null;
    String(d).split('\n').forEach(l => { const m = l.match(/out_time_ms=(\d+)/); if (m) last = parseInt(m[1], 10); });
    if (last !== null && task.duration > 0) {
      task.pct = Math.min(99, Math.round(last / 1e6 / task.duration * 100));
      if (win && !win.isDestroyed()) win.webContents.send('dl:progress', dlPublic(task));
    }
  });
  child.on('close', (code) => {
    dlCountDown();
    if (task.status === 'canceled') { dlDeleteLocalFile(task.file); dlMaybeNext(); return; }
    if (code === 0) { task.status = 'done'; task.pct = 100; task.errorMsg = ''; }
    else { task.status = 'error'; task.errorMsg = '下载中断了（可能是网络不稳或链接过期），点重试重新下'; }
    dlPush(task);
    dlMaybeNext();
  });
}

function dlMaybeNext() {
  while (dlRunning < DL_MAX_CONCURRENT && downloadQueue.length) {
    const next = downloadQueue.shift();
    if (next.status !== 'queued') continue; // 已被取消的排队任务跳过
    next.status = 'downloading';
    dlRunning++;
    dlPush(next);
    startDlFfmpeg(next);
  }
}

function dlEnqueue(task) {
  task.status = 'queued';
  task.pct = 0;
  task.errorMsg = '';
  dlPush(task);
  if (dlRunning < DL_MAX_CONCURRENT) {
    task.status = 'downloading';
    dlRunning++;
    dlPush(task);
    startDlFfmpeg(task);
  } else {
    downloadQueue.push(task);
  }
}

ipcMain.handle('dl:start', async (e, { epId, seriesId, seriesTitle, epTitle, url, key, duration }) => {
  if (!epId || !url) return { id: '', status: 'error', error: '缺少播放地址' };
  for (const t of downloadTasks.values()) {
    if (t.epId === epId && (t.status === 'downloading' || t.status === 'queued' || t.status === 'done')) return { id: t.id, status: t.status, exists: true };
  }
  const file = dlTargetFile(seriesTitle, epTitle);
  // 同一集之前失败/取消过：沿用原来那条记录重新下，不新增重复行
  let task = null;
  for (const t of downloadTasks.values()) {
    if (t.epId === epId && (t.status === 'error' || t.status === 'canceled')) { task = t; break; }
  }
  if (!task) {
    task = {
      id: crypto.randomBytes(8).toString('hex'), seq: ++dlSeq, epId, seriesId: seriesId || '',
      seriesTitle: seriesTitle || '', epTitle: epTitle || '', url: '', key: '',
      duration: duration || 0, status: 'queued', pct: 0, file, errorMsg: '', createdAt: Date.now(), child: null
    };
    downloadTasks.set(task.id, task);
  } else {
    try { if (task.file && fs.existsSync(task.file)) fs.unlinkSync(task.file); } catch (_) {}
    task.seriesId = seriesId || task.seriesId || '';
    task.seriesTitle = seriesTitle || task.seriesTitle || '';
    task.epTitle = epTitle || task.epTitle || '';
    task.file = file;
    task.seq = ++dlSeq; // 重新排到最新
    task.createdAt = Date.now();
    task.child = null;
  }
  task.url = url;
  task.key = key || '';
  task.duration = duration || task.duration || 0;
  dlEnqueue(task);
  return { id: task.id, status: task.status };
});

ipcMain.handle('dl:list', async () => [...downloadTasks.values()].map(t => dlPublic(t)));

ipcMain.handle('dl:cancel', async (e, id) => {
  const t = downloadTasks.get(id);
  if (!t) return false;
  const qi = downloadQueue.indexOf(t);
  if (qi >= 0) downloadQueue.splice(qi, 1);
  if (t.child && !t.child.killed) { try { t.child.kill('SIGKILL'); } catch (_) {} }
  t.status = 'canceled';
  downloadTasks.delete(id);
  dlScheduleSave();
  if (qi >= 0) dlDeleteLocalFile(t.file);
  return true;
});

// 失败重试：界面先用这一集的 epId + seriesId 重新取播放地址，再带新地址回来重下
ipcMain.handle('dl:retry', async (e, { id, url, key, duration }) => {
  const t = downloadTasks.get(id);
  if (!t || !url) return false;
  if (t.status === 'downloading' || t.status === 'queued' || t.status === 'done') return false;
  try { if (t.file && fs.existsSync(t.file)) fs.unlinkSync(t.file); } catch (_) {}
  t.url = url;
  t.key = key || '';
  if (duration) t.duration = duration;
  t.seq = ++dlSeq;
  t.createdAt = Date.now();
  t.child = null;
  dlEnqueue(t);
  return true;
});

// 删本地文件；顺手把已经空了的剧名文件夹也删掉（不碰下载根目录）
function dlDeleteLocalFile(file) {
  if (!file) return false;
  let deleted = false;
  try { if (fs.existsSync(file)) { fs.unlinkSync(file); deleted = true; } } catch (_) {}
  try {
    const dir = path.dirname(file);
    if (dir && dir !== path.resolve(getDownloadDir()) && dirInside(dir, getDownloadDir()) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch (_) {}
  return deleted;
}

// 删除：可只删记录，也可连同本地文件一起删；没下完的残留文件一律清掉
ipcMain.handle('dl:remove', async (e, arg) => {
  const id = typeof arg === 'string' ? arg : (arg && arg.id);
  const deleteFile = !!(arg && typeof arg === 'object' && arg.deleteFile);
  const t = downloadTasks.get(id);
  if (!t) return false;
  const wasActive = t.status === 'downloading' || t.status === 'queued';
  if (wasActive) {
    const qi = downloadQueue.indexOf(t);
    if (qi >= 0) downloadQueue.splice(qi, 1);
    if (t.child && !t.child.killed) { try { t.child.kill('SIGKILL'); } catch (_) {} }
    t.status = 'canceled';
  }
  downloadTasks.delete(id);
  dlScheduleSave();
  if ((deleteFile || wasActive) && t.file) dlDeleteLocalFile(t.file);
  return true;
});

ipcMain.handle('dl:openFolder', async (e, arg) => {
  const id = arg && typeof arg === 'object' ? arg.id : arg;
  if (id) {
    const t = downloadTasks.get(id);
    if (t && t.file) {
      if (fs.existsSync(t.file)) { shell.showItemInFolder(t.file); return true; }
      const d = path.dirname(t.file);
      if (fs.existsSync(d)) { shell.openPath(d); return true; }
    }
  }
  const dir = getDownloadDir();
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
  return true;
});

ipcMain.handle('dl:info', async () => ({ dir: getDownloadDir(), defaultDir: defaultDownloadDir() }));

ipcMain.handle('dl:chooseDir', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择下载保存位置', buttonLabel: '存到这个文件夹', defaultPath: getDownloadDir(), properties: ['openDirectory', 'createDirectory'] });
  return (r && !r.canceled && r.filePaths && r.filePaths[0]) ? r.filePaths[0] : null;
});

// ---------- IPC: 本地数据 ----------
// v84：登录快照（store.account）只留在主进程，界面既拿不到也改不坏。
// 以前界面每次保存都把整份数据回传、主进程直接整份替换，导致：
// ①本次启动后才扫码登录的账号，会被界面手里的旧副本（不含登录）一存就冲掉；
// ②主进程续期后的新凭据，会被界面手里的旧凭据盖回去。表现就是更新/重启后登录掉了。
ipcMain.handle('data:get', () => {
  const out = {};
  for (const k of Object.keys(store || {})) if (k !== 'account') out[k] = store[k];
  return out;
});
ipcMain.handle('data:save', (e, d) => {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const hasAccount = !!store && Object.prototype.hasOwnProperty.call(store, 'account');
  const keepAccount = hasAccount ? store.account : undefined;
  const next = {};
  for (const k of Object.keys(d)) if (k !== 'account') next[k] = d[k];
  store = next;
  if (hasAccount) store.account = keepAccount;
  if (!dataSwitching) saveData(store);
  return true;
});
ipcMain.handle('clip:write', (e, t) => { clipboard.writeText(String(t)); return true; });
ipcMain.handle('clip:read', () => clipboard.readText());

// ---------- 账号：内嵌官方网页扫码登录（全程官方页面，不经手账号密码） ----------
const ACCOUNT_WEB = 'https://hongguoduanju.com';
const ACCOUNT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
let loginWin = null;

function accountSession() { return session.fromPartition('persist:account-login'); }

function accountSaved() { return (store.account && store.account.cookie) ? store.account : null; }

async function accountVerify(cookie) {
  // 用官方网页通行证接口验证登录态并拿昵称
  // v65：区分「登录真的失效」(authInvalid) 和「网络/接口暂时不通」(network)——后者不能当成登录过期清掉登录
  const u = new URL(ACCOUNT_WEB + '/passport/account/info/v2/');
  const q = { aid: '513755', passport_jssdk_version: '3.4.10', passport_jssdk_type: 'normal', account_sdk_source: 'web', is_from_ttaccountsdk: '1', language: 'zh' };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 12000);
  let r;
  try {
    r = await net.fetch(u.href, { headers: { Cookie: cookie, 'User-Agent': ACCOUNT_UA, Referer: ACCOUNT_WEB + '/', Accept: 'application/json, text/javascript' }, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    const err = new Error('网络错误：' + ((e && e.message) || e));
    err.network = true;
    throw err;
  }
  clearTimeout(timer);
  if (!r || !r.ok) {
    const err = new Error('通行证接口返回 ' + (r ? r.status : '?'));
    err.network = true;
    throw err;
  }
  let j;
  try { j = await r.json(); }
  catch (e) {
    const err = new Error('通行证接口返回非 JSON');
    err.network = true;
    throw err;
  }
  const d = (j && j.data) || {};
  const id = String(d.user_id_str || d.user_id || '').trim();
  if (!/^\d{1,30}$/.test(id) || !/[1-9]/.test(id)) {
    const err = new Error('未登录');
    err.authInvalid = true;
    throw err;
  }
  return { id, nickname: String(d.name || d.screen_name || d.username || '').trim() || '红果用户' };
}

// v84：核验登录态稳一点。通行证偶尔会回一份「未登录」，一次就把登录清掉太武断——
// 明确未登录时等 1.2 秒再核一次，两次都说未登录才算真失效；网络/接口报错照旧不算失效。
// v93：手机号验证码登录（App 身份）的会话只认 App 通行证接口，不能用网页通行证去核（会被误判过期）。
async function verifyAccountConfirmed(cookie) {
  const useApp = !!(store.account && store.account.source === 'sms');
  const run = useApp ? ((c) => accountVerifyApp(c, (store.account && store.account.token) || '')) : accountVerify;
  try {
    return await run(cookie);
  } catch (err) {
    if (!err || !err.authInvalid) throw err;
    await new Promise((r) => setTimeout(r, 1200));
    return await run(cookie);
  }
}
// 只列出登录快照里带了哪些通行证 Cookie 名（不写值），用于诊断
function authCookieNameList(cookie) {
  try {
    const names = Object.keys(parseCookieMap(cookie)).filter((n) => AUTH_COOKIE_NAMES.includes(n));
    return names.length ? names.join(',') : '-';
  } catch (e) { return '-'; }
}

// v65：登录态续期相关的小工具（纯逻辑，verify_v54 里单独抽出来跑）
// Cookie 串 ↔ { name: value } 映射
function parseCookieMap(str) {
  const map = {};
  for (const part of String(str || '').split(';')) {
    const kv = part.trim();
    if (!kv) continue;
    const eq = kv.indexOf('=');
    if (eq <= 0) continue;
    map[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
  return map;
}
function serializeCookieMap(map) {
  return Object.entries(map || {}).filter(([k, v]) => k && v).map(([k, v]) => k + '=' + v).join('; ');
}
// v66：两份 Cookie 串是否等价（忽略顺序）；用来判断分区里的是不是「新扫出来的登录」
function cookieMapEqual(a, b) {
  const ma = parseCookieMap(a), mb = parseCookieMap(b);
  const ka = Object.keys(ma).sort(), kb = Object.keys(mb).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i] || ma[ka[i]] !== mb[kb[i]]) return false;
  return true;
}
// sid_guard 形如 "xxxx|<unix秒>|<ttl>|..."，解出其中的过期时间（毫秒），解不出返回 0
function sidGuardExpiry(v) {
  let s = String(v || '');
  try { s = decodeURIComponent(s); } catch (e) { /* 保留原样 */ }
  let best = 0;
  for (const part of s.split('|')) {
    if (/^\d{10}$/.test(part)) {
      const ms = parseInt(part, 10) * 1000;
      if (ms > best) best = ms;
    }
  }
  return best;
}
// 登录态诊断落盘（exe 旁 login-diag.txt，写不进退数据目录），记录续期是否生效
function accountDiag(line) {
  try {
    const text = '[' + new Date().toISOString() + '] v' + APP_VER + ' ' + line + '\n';
    try {
      fs.appendFileSync(path.join(path.dirname(process.execPath), 'login-diag.txt'), text, 'utf8');
    } catch (e) {
      try { fs.appendFileSync(path.join(DATA_DIR, 'login-diag.txt'), text, 'utf8'); } catch (e2) { /* 两处都写不进就放弃 */ }
    }
  } catch (e) { /* 诊断写失败不影响功能 */ }
}
// 把接口响应里的 Set-Cookie（只认通行证 Cookie 名单）吸收进登录快照；有变化才写盘，返回是否变化
function absorbSetCookie(res) {
  try {
    const sc = res && res.headers && res.headers['set-cookie'];
    if (!sc) return false;
    const arr = Array.isArray(sc) ? sc : [String(sc)];
    const a = store.account;
    if (!a || !a.cookie) return false;
    const map = parseCookieMap(a.cookie);
    let changed = false;
    for (const raw of arr) {
      const line = String(raw || '');
      const first = line.split(';')[0].trim();
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const val = first.slice(eq + 1).trim();
      if (!AUTH_COOKIE_NAMES.includes(name) || !val) continue;
      if (map[name] !== val) { map[name] = val; changed = true; }
      // best-effort 写回登录分区，让下次 keepalive/登录窗拿到的是新 Cookie
      try {
        const attrs = {};
        for (const p of line.split(';').slice(1)) {
          const i = p.indexOf('=');
          const k = (i < 0 ? p : p.slice(0, i)).trim().toLowerCase();
          const v = i < 0 ? '' : p.slice(i + 1).trim();
          if (k) attrs[k] = v;
        }
        const host = (attrs.domain || 'hongguoduanju.com').replace(/^\./, '');
        const pathVal = attrs.path || '/';
        const det = { url: 'https://' + host + pathVal, name, value: val, path: pathVal, secure: 'secure' in attrs, httpOnly: 'httponly' in attrs };
        if (attrs.domain) det.domain = attrs.domain;
        if (attrs['max-age'] !== undefined) {
          const n = parseInt(attrs['max-age'], 10);
          if (isFinite(n)) det.expirationDate = Date.now() / 1000 + n;
        } else if (attrs.expires) {
          const t = Date.parse(attrs.expires);
          if (isFinite(t)) det.expirationDate = t / 1000;
        }
        accountSession().cookies.set(det).catch(() => {});
      } catch (e) { /* 分区写入失败不影响快照 */ }
    }
    if (changed) {
      a.cookie = serializeCookieMap(map);
      a.renewedAt = Date.now();
      saveData(store);
      try { cloudSyncAttachSession(); } catch (e) {}
    }
    return changed;
  } catch (e) { return false; }
}
// 从登录分区收集一份有效的通行证 Cookie 串；没有 sessionid 返回空串
async function partitionAuthCookie() {
  try {
    const cookies = await accountSession().cookies.get({});
    const picked = {};
    for (const c of cookies) {
      if (!AUTH_COOKIE_NAMES.includes(c.name) || !c.value) continue;
      if (c.expirationDate && c.expirationDate * 1000 <= Date.now()) continue;
      if (!picked[c.name]) picked[c.name] = c.value;
    }
    if (!picked.sessionid && !picked.sessionid_ss) return '';
    return serializeCookieMap(picked);
  } catch (e) { return ''; }
}
// 用分区里的最新 Cookie 同步登录快照（keepalive / 启动 / 播放校验前调用）
// 分区里的 sid_guard 到期时间比快照还早（分区更旧）时不覆盖，避免把续期过的快照倒回去
async function syncAccountCookieFromPartition() {
  try {
    const a = store.account;
    if (!a || !a.cookie) return false;
    // v93：手机号验证码登录是 App 身份的会话，不在网页登录分区里，别拿分区里的旧网页 Cookie 去覆盖
    if (a.source === 'sms') return false;
    const fresh = await partitionAuthCookie();
    if (!fresh) return false;
    const curMap = parseCookieMap(a.cookie);
    const newMap = parseCookieMap(fresh);
    const curExp = sidGuardExpiry(curMap.sid_guard || '');
    const newExp = sidGuardExpiry(newMap.sid_guard || '');
    if (curExp && newExp && newExp < curExp) return false;
    let changed = false;
    for (const [k, v] of Object.entries(newMap)) {
      if (v && curMap[k] !== v) { curMap[k] = v; changed = true; }
    }
    if (!changed) return false;
    a.cookie = serializeCookieMap(curMap);
    a.renewedAt = Date.now();
    saveData(store);
    try { cloudSyncAttachSession(); } catch (e) {}
    return true;
  } catch (e) { return false; }
}

// 登录链路可能把会话 Cookie 写到多个官方域（hongguoduanju.com、snssdk.com 等），
// 且 APP 接口需要的不止 sessionid：sid_tt/sid_guard/sid_ucp_v1 等全套通行证凭据
// 都要一起带上（名单参照 MyDouyin authCookieNames，Apache-2.0）
const AUTH_COOKIE_NAMES = ['sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'sid_ucp_v1', 'ssid_ucp_v1', 'tt_sessionid', 'uid_tt', 'uid_tt_ss', 'passport_csrf_token', 'passport_auth_status', 'passport_auth_status_ss'];

async function accountInspectCookies() {
  try {
    // 不按域过滤，整个登录分区里按名字收集，首个有效值优先（登录链路各域可能各写一份）
    const cookie = await partitionAuthCookie();
    if (!cookie) return false;
    const profile = await accountVerify(cookie);
    const now = Date.now();
    store.account = { cookie, profile, savedAt: now, renewedAt: now };
    saveData(store);
    if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: true, profile });
    try {
      const m = parseCookieMap(cookie);
      const exp = sidGuardExpiry(m.sid_guard || '');
      accountDiag('login ok sid_guardExpire=' + (exp ? new Date(exp).toISOString() : '?'));
    } catch (e) {}
    // v28：网页通行证只有默认昵称，登录成功后异步补拿 APP 侧真实昵称
    refreshAccountNickname().catch(() => {});
    return true;
  } catch (e) { return false; }
}

// v51：登录窗只留扫码区——官方弹窗左半边是「验证码登录」，藏掉它和大标题/装饰/关闭按钮/页脚，
// 窗口缩成二维码卡片大小（官网在窗口宽度不到 640 时会自己把登录弹窗关掉，所以不能再窄）
// v65：官网改版后旧的 hash 类名选择器全失效，重写为按文字找标签栏 + 整条祖先链藏兄弟
const LOGIN_SCAN_CSS = `
html, body { background: #222424 !important; overflow: hidden !important; }
.web-login-union__login__form { display: none !important; }
.web-login-union__footer { display: none !important; }
.web-login-container, .web-login, .web-login-union, .web-login-union__login { width: auto !important; height: auto !important; }
.web-login-union__login__scan-code { padding: 22px 0 26px !important; height: auto !important; }
`;
const LOGIN_ISOLATE_JS = `(() => {
  const now = Date.now();
  const lastClick = window.__hgLoginClick || 0;
  if (!document.getElementById('hg-scan-only')) {
    const s = document.createElement('style');
    s.id = 'hg-scan-only';
    s.textContent = ${JSON.stringify(LOGIN_SCAN_CSS)};
    (document.head || document.documentElement).appendChild(s);
  }
  const col = document.querySelector('.web-login-union__login__scan-code');
  const cr = col ? col.getBoundingClientRect() : null;
  if (!col || !cr || cr.width < 60 || cr.height < 60) {
    // v65：登录弹窗还没出来——先关掉官网的「体验调研」弹窗（点「暂不参与」），再点官网自己的「登录」按钮
    if (now - lastClick > 800) {
      const exact = txt => Array.from(document.querySelectorAll('button,div,span,a')).filter(e => (e.innerText || '').trim() === txt).sort((a, b) => a.children.length - b.children.length);
      const skip = exact('暂不参与')[0];
      if (skip) { window.__hgLoginClick = now; skip.click(); return { ok: false, step: 'skip' }; }
      const btn = Array.from(document.querySelectorAll('button')).find(x => (x.innerText || '').trim() === '登录');
      if (btn) { window.__hgLoginClick = now; btn.click(); return { ok: false, step: 'login' }; }
    }
    return { ok: false, step: 'wait' };
  }
  const hide = el => { if (el && el.style && el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && el.tagName !== 'HTML' && el.tagName !== 'BODY') el.style.setProperty('display', 'none', 'important'); };
  // v65：切换标签栏（红果短剧App / 抖音App）类名是 hash，按文字找同时含两个 App 名的最内层容器藏掉
  const tabBar = Array.from(col.querySelectorAll('*')).find(e => {
    const t = e.innerText || '';
    return t.includes('抖音App') && t.includes('红果短剧App') && e.children.length <= 8;
  });
  if (tabBar) hide(tabBar);
  // 从扫码区一路往上到 body，逐层把同级兄弟藏掉（页面内容、遮罩、调研弹窗都在这些兄弟里）
  // v73：祖先层的底色也清掉，统一用窗口自己的深色底，卡片四周不再露出官网页面底色
  let n = col;
  while (n && n.parentElement && n !== document.body) {
    for (const sib of n.parentElement.children) if (sib !== n) hide(sib);
    if (n !== col && n.style) n.style.setProperty('background', 'transparent', 'important');
    n = n.parentElement;
  }
  const r = col.getBoundingClientRect();
  const ok = r.width >= 260 && r.height >= 180;
  if (ok) {
    try {
      document.documentElement.style.setProperty('background', '#222424', 'important');
      if (document.body) document.body.style.setProperty('background', '#222424', 'important');
      document.documentElement.setAttribute('data-hg-scan', '1');
    } catch (e) {}
  }
  return { ok, w: Math.round(r.width), h: Math.round(r.height), tab: !!tabBar };
})()`;

// v73：无边框登录窗右上角的「×」（Esc 同效）由页面里的预加载脚本发过来
ipcMain.on('hg-login-close', () => { try { if (loginWin && !loginWin.isDestroyed()) loginWin.close(); } catch (_) {} });

ipcMain.handle('account:login', async () => {
  if (loginWin && !loginWin.isDestroyed()) { try { loginWin.show(); loginWin.focus(); } catch (_) {} return { ok: true }; }
  // v66：先清掉登录分区里的旧 Cookie。用户点「重新扫码登录」就是要重新扫：
  // 旧 Cookie 留着，官网会认为还登着、不弹二维码；旧会话若在通行证接口仍算有效，
  // 页面一加载就会被判成「已登录」把登录窗秒关——表现就是点了没反应。
  const oldCookie = (store.account && store.account.cookie) || '';
  try { await accountSession().clearStorageData({ storages: ['cookies'] }); } catch (e) {}
  accountDiag('login window open');
  loginWin = new BrowserWindow({
    width: 680, height: 400, show: false, title: '红果短剧 · 扫码登录', icon: APP_ICON,
    frame: false, backgroundColor: '#222424', autoHideMenuBar: true, resizable: false, maximizable: false, minimizable: false,
    webPreferences: { preload: path.join(__dirname, 'renderer', 'login-preload.js'), session: accountSession(), contextIsolation: true, nodeIntegration: false, sandbox: true, userAgent: ACCOUNT_UA }
  });
  const w = loginWin;
  // v73：无边框窗口没有系统标题栏，页面改 document.title 也不能把窗口标题带跑（任务栏仍是「红果短剧 · 扫码登录」）
  loginWin.on('page-title-updated', e => e.preventDefault());
  // 官网会按 UA 降级页面：Electron 默认 UA 下顶部没有「登录」按钮，必须伪装成桌面 Chrome
  loginWin.webContents.setUserAgent(ACCOUNT_UA);
  // 官方登录链路域名：登录/验证码/滑块会经字节通行证（sso.douyin.com、passport.*.snssdk.com 等）跳转，
  // 白名单只放行这些官方域，其余跳转照旧拦截，主窗口不受影响
  const OFFICIAL_HOSTS = ['hongguoduanju.com', 'douyin.com', 'snssdk.com', 'bytedance.com', 'iesdouyin.com'];
  const official = value => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && OFFICIAL_HOSTS.some(h => url.hostname === h || url.hostname.endsWith('.' + h));
    } catch (e) { return false; }
  };
  // v73：官网点「登录」时会偷偷用 iframe 跳 bitbrowser://cc/（字节系网页残留的唤起链接），
  // 主框架的 will-navigate 管不到 iframe，Windows 就会弹「需要使用新应用以打开此 bitbrowser 链接」。
  // 这里把 will-frame-navigate 也一起拦住，只放行官方 https 和 about:/data:/blob:。
  const safeNav = value => {
    try {
      const url = new URL(value);
      if (url.protocol === 'about:' || url.protocol === 'data:' || url.protocol === 'blob:') return true;
    } catch (e) { return false; }
    return official(value);
  };
  for (const name of ['will-navigate', 'will-redirect']) loginWin.webContents.on(name, (event, url) => { if (!safeNav(url)) event.preventDefault(); });
  loginWin.webContents.on('will-frame-navigate', event => { if (!safeNav(event.url)) event.preventDefault(); });
  // 官方链路弹窗（如部分验证组件）放行并共用登录会话；其余一律拒绝
  loginWin.webContents.setWindowOpenHandler(({ url }) => {
    if (official(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 480, height: 680, webPreferences: { session: accountSession(), userAgent: ACCOUNT_UA } } };
    return { action: 'deny' };
  });
  // v65：轮询页面状态——先关调研弹窗、再点官网自己的「登录」、弹出扫码区后裁成只剩扫码卡片（680×400）；
  // 25 秒还没裁成就放大成整页（1000×760），保证用户至少能看到二维码和官网页面
  let settled = false;    // 已定型（扫码卡片或整页）
  let loginDone = false;  // 新登录已写回
  let siteLoaded = false;
  let pollTimer = null;
  let cookieTimer = null;
  let pollStart = 0;
  let loadAttempts = 0;
  let watchdog = null;
  const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
  // v66：只有分区里出现了「和旧快照不一样的新通行证 Cookie」才去校验、关窗；
  // 否则页面加载顺手写的普通 Cookie 也会触发校验，旧会话一旦被通行证判成有效就把登录窗秒关
  const tryFinishLogin = async attempt => {
    if (loginDone || !loginWin || loginWin.isDestroyed()) return;
    let cur = '';
    try { cur = await partitionAuthCookie(); } catch (e) { return; }
    if (!cur) return; // 还没扫出登录态
    if (oldCookie && cookieMapEqual(cur, oldCookie)) return; // 还是旧登录，不算新扫
    let ok = false;
    try { ok = await accountInspectCookies(); } catch (e) {}
    if (ok) {
      if (loginWin && !loginWin.isDestroyed()) {
        loginDone = true;
        accountDiag('login ok, close login window');
        loginWin.close();
      }
      return;
    }
    if (attempt < 2) setTimeout(() => { tryFinishLogin(attempt + 1).catch(() => {}); }, 1200); // 通行证刚写完偶发校验失败，稍后重试
  };
  const changed = () => {
    if (loginDone) return;
    if (cookieTimer) clearTimeout(cookieTimer);
    cookieTimer = setTimeout(() => { cookieTimer = null; tryFinishLogin(0).catch(() => {}); }, 600);
  };
  accountSession().cookies.on('changed', changed);
  const failLogin = msg => {
    if (loginDone) return;
    settled = true;
    stopPoll();
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    accountDiag('login failed: ' + msg);
    try { if (loginWin && !loginWin.isDestroyed()) loginWin.destroy(); } catch (_) {}
    if (win && !win.isDestroyed()) { try { win.webContents.send('hg:toast', msg); } catch (_) {} }
  };
  const showLogin = (scanOnly, cardH) => {
    if (settled || w.isDestroyed()) return;
    settled = true;
    stopPoll();
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    try {
      // v73：高度按扫码卡片实际高度收（上下各留 16px），窗口看着就是一张二维码卡片；宽度保持 680 不缩（官网窗口窄于 640 会把登录弹窗收掉）
      if (scanOnly) w.setContentSize(680, Math.max(300, Math.min(760, Math.round((Number(cardH) || 322) + 32)))); else w.setContentSize(1000, 760);
      w.center();
      w.show();
      w.focus();
      accountDiag('login window settled ' + (scanOnly ? 'scan-card' : 'full-page'));
      // v73：扫码卡片裁好了就把加载遮罩拿掉；退回整页时也拿掉遮罩，让用户能看着官网自己登录
      try { w.webContents.send(scanOnly ? 'hg-login-scan' : 'hg-login-page'); } catch (_) {}
      // 缩窗后官网会按新宽度重排，稍后再裁一次把边角收拾干净
      if (scanOnly) setTimeout(() => { if (!w.isDestroyed()) w.webContents.executeJavaScript(LOGIN_ISOLATE_JS).catch(() => {}); }, 250);
    } catch (e) { try { w.show(); } catch (_) {} }
  };
  const tick = () => {
    if (w.isDestroyed()) { stopPoll(); return; }
    if (settled) { stopPoll(); return; }
    if (!pollStart) pollStart = Date.now();
    if (Date.now() - pollStart > 25000) { showLogin(false); return; }
    w.webContents.executeJavaScript(LOGIN_ISOLATE_JS).then(r => {
      if (r && r.ok) showLogin(true, r.h);
    }).catch(() => {});
  };
  const loadSite = () => {
    if (!loginWin || loginWin.isDestroyed()) return;
    loadAttempts++;
    loginWin.loadURL(ACCOUNT_WEB + '/').catch(() => {});
  };
  loginWin.webContents.on('did-finish-load', () => {
    let u = '';
    try { u = loginWin ? loginWin.webContents.getURL() : ''; } catch (_) {}
    if (!/^https:\/\//i.test(u)) return; // 本地「正在打开…」提示页不算
    siteLoaded = true;
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    if (!pollTimer && !settled) pollTimer = setInterval(tick, 300);
  });
  loginWin.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || settled || loginDone) return;
    if (code === -3) return; // ERR_ABORTED：被新导航顶掉，不算失败
    accountDiag('login did-fail-load ' + code + ' ' + desc);
    if (loadAttempts < 2) { setTimeout(loadSite, 1200); return; } // 网络抖一下自动重试一次
    failLogin('登录页打不开，请检查网络后再点「重新扫码登录」');
  });
  loginWin.on('closed', () => {
    stopPoll();
    if (cookieTimer) { clearTimeout(cookieTimer); cookieTimer = null; }
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    if (!loginDone && !settled) accountDiag('login window closed by user');
    loginWin = null;
    // 登录窗关掉就摘掉监听，避免反复登录后监听器越积越多
    try { accountSession().cookies.removeListener('changed', changed); } catch (_) {}
  });
  // v66：先显示「正在打开扫码登录页…」小窗，点完立刻有反馈；官网加载好再自动裁成二维码卡片
  try { await loginWin.loadFile(path.join(__dirname, 'renderer', 'login-loading.html')); } catch (e) {}
  if (!loginWin || loginWin.isDestroyed()) return { ok: false, error: '登录窗口已关闭' };
  try { loginWin.center(); loginWin.show(); loginWin.focus(); } catch (_) {}
  // 兜底：官网一直没加载完（既没成功也没报错）就提示用户，别让窗口一直停在「正在打开…」
  watchdog = setTimeout(() => { if (!siteLoaded && !settled && !loginDone) failLogin('登录页加载超时，请检查网络后重试'); }, 25000);
  loadSite();
  return { ok: true };
});

ipcMain.handle('account:status', async () => {
  const a = accountSaved();
  return a ? { loggedIn: true, profile: a.profile } : { loggedIn: false };
});

ipcMain.handle('account:logout', async () => {
  accountDiag('logout by user');
  smsFlow = null;
  try { if (smsWin && !smsWin.isDestroyed()) smsWin.close(); } catch (_) {}
  store.account = null;
  saveData(store);
  cloudSync.setSession(null);
  try { await accountSession().clearStorageData({ storages: ['cookies'] }); } catch (e) {}
  if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: false });
  return true;
});

// ---------- v93：手机号 + 短信验证码登录（红果 App 身份 aid=8662） ----------
// 网页扫码拿到的是「网页身份」的凭证，App 的评论/弹幕服务不认（回 103008「无社区功能」）；
// 这里改走红果 App 自己的通行证接口，用短信验证码拿 App 会话，评论/弹幕才认这个登录。
// 手机号、验证码、上行短信内容只放在内存里，不写盘、不写日志、不进诊断文件。
const SMS_PATH_SEND = '/passport/mobile/send_code/v1/';
const SMS_PATH_LOGIN = '/passport/mobile/sms_login/';
const SMS_PATH_VERIFY = '/passport/upsms/verify/';
const SMS_PATH_INFO = '/passport/account/info/v2/';
const SMS_ERR_TEXT = {
  '7': '红果暂时拒绝这次请求，请稍后再试',
  '14': '红果没接受这次的客户端参数，请稍后重试',
  '1002': '手机号没填对，请检查后再试',
  '1003': '手机号格式不对，请检查后再试',
  '1009': '登录会话已过期，请重新登录',
  '1045': '红果还没收到你的确认短信，发完稍等几秒再点一次',
  '1104': '这次发码触发了红果的人机校验，请在手机红果 App 里获取验证码，填到下面登录',
  '1105': '这次发码触发了红果的人机校验，请在手机红果 App 里获取验证码，填到下面登录',
  '2003': '验证码不对或已经过期，核对一下再试',
  '2004': '验证码已经过期了，请重新获取',
  '2006': '短信发得太频繁了，过一会儿再试',
};
let smsFlow = null; // 仅内存：{ jar, phone, env, host, token, csrf, region, regionSrc, nextSendAt, challenge }
let smsWin = null;
function smsCleanText(v) {
  return String(v || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}
function smsJarHeader(jar) {
  const out = [];
  for (const [k, v] of jar) if (k && v) out.push(k + '=' + v);
  return out.join('; ');
}
function smsJarAbsorb(jar, setCookies) {
  for (const line of setCookies || []) {
    const pair = String(line || '').split(';')[0];
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i).trim(), val = pair.slice(i + 1).trim();
    if (name) jar.set(name, val);
  }
}
function smsHasSession(jar) { return jar.has('sessionid') || jar.has('sessionid_ss'); }
function smsNewFlow(phone, prof) {
  const jar = new Map();
  const region = (prof && prof.store_region) || 'cn';
  const regionSrc = (prof && prof.store_region_src) || 'did';
  jar.set('store-region', region);
  jar.set('store-region-src', regionSrc);
  if (prof && prof.install_id_str) jar.set('install_id', prof.install_id_str);
  if (prof && prof.ttreq) jar.set('ttreq', prof.ttreq);
  return {
    jar, phone,
    env: { normal_session_id: crypto.randomUUID(), cold_start_session_id: crypto.randomUUID() },
    host: PASSPORT_HOSTS[0], token: '', csrf: '', region, regionSrc,
    nextSendAt: 0, challenge: null, code: '',
  };
}
async function smsPassportCall(flow, apiPath, form) {
  if (!flow.csrf) {
    flow.csrf = crypto.randomBytes(16).toString('hex');
    flow.jar.set('passport_csrf_token', flow.csrf);
    flow.jar.set('passport_csrf_token_default', flow.csrf);
  }
  const r = await cloudSync.passportCall(apiPath, form, {
    host: flow.host, session: form != null ? flow.env : null,
    cookie: smsJarHeader(flow.jar), token: flow.token, csrf: flow.csrf,
    region: flow.region, regionSrc: flow.regionSrc,
  });
  smsJarAbsorb(flow.jar, r.setCookies);
  if (r.token) flow.token = r.token;
  return r;
}
function smsBizCode(root) {
  const data = root && root.data;
  const cands = [];
  if (data && typeof data === 'object') cands.push(data.error_code);
  cands.push(root && root.error_code, root && root.code);
  const nz = cands.find(v => v !== undefined && v !== null && String(v) !== '0');
  const picked = nz !== undefined ? nz : cands[0];
  if (picked === undefined || picked === null) return null;
  const t = String(picked).trim();
  return /^-?\d{1,6}$/.test(t) ? t : null;
}
function smsCheckResponse(root, stage) {
  if (!root || typeof root !== 'object') return { ok: false, message: '红果账号服务返回的格式不太对，请稍后再试', code: null };
  const data = root.data;
  const code = smsBizCode(root);
  const msg = String(root.message || '').trim().toLowerCase();
  const hasError = msg === 'error' || (code !== null && code !== '0');
  if (hasError) {
    const captcha = Boolean(data && typeof data === 'object' && (data.verify_center_decision_conf || data.captcha || code === '1104' || code === '1105'));
    let message = SMS_ERR_TEXT[String(code)] || '';
    if (captcha) message = SMS_ERR_TEXT['1104'];
    if (!message) message = '红果没接受这次操作' + (code ? '（错误码 ' + code + '）' : '') + '，请稍后再试';
    return { ok: false, code, message, captcha, suggestAppCode: captcha && stage === 'send' };
  }
  if (!data || typeof data !== 'object') return { ok: false, code: null, message: '红果账号服务返回的内容不完整，请稍后再试' };
  return { ok: true, code, data };
}
function smsParseChallenge(root, nowMs) {
  const data = root && root.data;
  if (!data || typeof data !== 'object') return null;
  const encryptUid = typeof data.encrypt_uid === 'string' ? data.encrypt_uid.trim() : '';
  const smsCodeKey = typeof data.sms_code_key === 'string' ? data.sms_code_key.trim() : '';
  if (!encryptUid || !smsCodeKey) return null;
  const ways = Array.isArray(data.verify_ways) ? data.verify_ways : [];
  for (const way of ways) {
    if (!way || typeof way !== 'object') continue;
    let dest = way.channel_mobile;
    if (Array.isArray(dest)) dest = dest[0];
    const content = typeof way.sms_content === 'string' ? way.sms_content.slice(0, 500) : '';
    if (typeof dest === 'string' && /^\+?\d{3,20}$/.test(dest.trim()) && content) {
      let ep = data.event_params;
      if (typeof ep === 'string') { try { ep = JSON.parse(ep); } catch (e0) { ep = {}; } }
      const logId = ep && typeof ep === 'object' && typeof ep.log_id === 'string' ? ep.log_id.slice(0, 4096) : '';
      return { encryptUid, smsCodeKey, logId, destination: dest.trim(), content, expiresAt: Number(nowMs) + 300000 };
    }
  }
  throw new Error('红果要求的二次验证方式这边还不支持，请到手机红果 App 里看看账号状态');
}
// 用 App 通行证核验登录态（短信登录的账号态只认 App 接口，网页通行证不认）
async function accountVerifyApp(cookie, token) {
  try { await cloudDeviceEnsure(); } catch (e) {
    const err = new Error('设备信息还没准备好'); err.network = true; throw err;
  }
  let r;
  try {
    r = await cloudSync.passportCall(SMS_PATH_INFO, null, { cookie: cookie || '', token: token || '' });
  } catch (e) {
    const err = new Error('网络错误：' + ((e && e.message) || e)); err.network = true; throw err;
  }
  if (!r || r.status !== 200) {
    const err = new Error('通行证接口返回 ' + (r ? r.status : '?')); err.network = true; throw err;
  }
  if (!r.json) {
    const err = new Error('通行证接口返回非 JSON'); err.network = true; throw err;
  }
  const chk = smsCheckResponse(r.json, 'profile');
  const d = (r.json && r.json.data) || {};
  const id = String(d.user_id_str || d.user_id || '').trim();
  if (!chk.ok || !/^\d{1,30}$/.test(id) || !/[1-9]/.test(id)) {
    const err = new Error('未登录'); err.authInvalid = true; throw err;
  }
  return { id, nickname: smsCleanText(d.screen_name || d.name || d.username) || '红果用户' };
}
async function smsFinishLogin(flow, root) {
  const chk = smsCheckResponse(root, 'login');
  if (!chk.ok) return { ok: false, error: chk.message, code: chk.code };
  const data = chk.data;
  const uid = String(data.user_id_str || data.user_id || '').trim();
  const cookie = smsJarHeader(flow.jar);
  if (!uid || !/^\d{1,30}$/.test(uid) || !/[1-9]/.test(uid)) return { ok: false, error: '红果还没返回完整的登录信息，请重试' };
  if (!smsHasSession(flow.jar) && !flow.token) return { ok: false, error: '红果还没返回完整的登录会话，请重试' };
  let nickname = smsCleanText(data.screen_name || data.name || data.username) || '红果用户';
  // 再用 App 通行证核一次账号态（核验不通不影响登录，用登录接口返回的资料）
  try {
    const info = await accountVerifyApp(cookie, flow.token);
    if (info && info.id === uid && info.nickname && info.nickname !== '红果用户') nickname = info.nickname;
  } catch (e0) { /* 容忍：核验接口偶发不通 */ }
  const profile = { id: uid, nickname };
  const now = Date.now();
  store.account = {
    cookie: cookie || ('sessionid=' + flow.token),
    ...(flow.token ? { token: flow.token } : {}),
    profile, savedAt: now, renewedAt: now, source: 'sms',
  };
  saveData(store);
  cloudSyncAttachSession();
  smsFlow = null;
  accountDiag('sms login ok');
  if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: true, profile });
  refreshAccountNickname().catch(() => {});
  return { ok: true, profile };
}
ipcMain.handle('account:smsWindow', async () => {
  if (smsWin && !smsWin.isDestroyed()) { try { smsWin.show(); smsWin.focus(); } catch (_) {} return { ok: true }; }
  smsWin = new BrowserWindow({
    width: 400, height: 520, show: false, title: '红果短剧 · 手机号登录', icon: APP_ICON,
    frame: false, backgroundColor: '#222424', autoHideMenuBar: true, resizable: false, maximizable: false, minimizable: false,
    webPreferences: { preload: path.join(__dirname, 'renderer', 'sms-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const w = smsWin;
  w.on('page-title-updated', e => e.preventDefault());
  w.once('ready-to-show', () => { try { w.center(); w.show(); w.focus(); } catch (_) {} });
  w.on('closed', () => { if (smsWin === w) smsWin = null; if (smsFlow) smsFlow = null; });
  try { await w.loadFile(path.join(__dirname, 'renderer', 'sms-login.html')); } catch (e) {}
  return { ok: true };
});
ipcMain.on('hg-sms-close', () => { try { if (smsWin && !smsWin.isDestroyed()) smsWin.close(); } catch (_) {} });
ipcMain.handle('account:smsSend', async (e, p) => {
  try {
    const phone = String((p && p.phone) || '').replace(/[\s-]/g, '');
    if (!/^1[3-9]\d{9}$/.test(phone)) return { ok: false, error: '请输入 11 位手机号' };
    const now = Date.now();
    if (smsFlow && smsFlow.phone === phone && smsFlow.nextSendAt > now) {
      const wait = Math.max(1, Math.ceil((smsFlow.nextSendAt - now) / 1000));
      return { ok: false, error: '请等 ' + wait + ' 秒后再获取验证码', retryAfter: wait };
    }
    let prof = null;
    try { prof = await cloudDeviceEnsure(); } catch (e0) { prof = null; }
    if (!prof) return { ok: false, error: '设备信息还没准备好，请稍后再试' };
    const flow = smsNewFlow(phone, prof);
    smsFlow = flow;
    const form = {
      auto_read: '0', account_sdk_source: 'app', passport_support_flow: 'captcha,verify',
      unbind_exist: passportObfuscate('1'), mix_mode: '1',
      mobile: passportObfuscate('+86' + phone), type: passportObfuscate('24'),
    };
    let r;
    try { r = await smsPassportCall(flow, SMS_PATH_SEND, form); }
    catch (err) { accountDiag('sms send net fail'); return { ok: false, error: '网络不太顺，请检查网络后再试' }; }
    if (flow !== smsFlow) return { ok: false, error: '登录会话已失效，请重新发起' };
    if (r.status !== 200 || !r.json) return { ok: false, error: '红果账号服务暂时不可用，请稍后再试' };
    const chk = smsCheckResponse(r.json, 'send');
    if (!chk.ok) {
      flow.nextSendAt = now + (['7', '2006'].includes(String(chk.code || '')) ? 60000 : 5000);
      accountDiag('sms send fail err=' + (chk.code || '?'));
      return { ok: false, error: chk.message, code: chk.code, suggestAppCode: !!chk.suggestAppCode, captcha: !!chk.captcha };
    }
    const raw = Number(chk.data && chk.data.retry_time);
    const retryAfter = Number.isFinite(raw) && raw >= 30 && raw <= 600 ? Math.round(raw) : 60;
    flow.nextSendAt = now + retryAfter * 1000;
    flow.challenge = null;
    accountDiag('sms send ok retry=' + retryAfter);
    return { ok: true, retryAfter };
  } catch (err) {
    accountDiag('sms send exception');
    return { ok: false, error: '验证码没发出去，请稍后再试' };
  }
});
ipcMain.handle('account:smsLogin', async (e, p) => {
  try {
    const phone = String((p && p.phone) || '').replace(/[\s-]/g, '');
    const code = String((p && p.code) || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) return { ok: false, error: '请输入 11 位手机号' };
    if (!/^\d{4,8}$/.test(code)) return { ok: false, error: '请输入 4–8 位短信验证码' };
    const flow = smsFlow;
    if (!flow || flow.phone !== phone) return { ok: false, error: '请先点「获取验证码」，收到短信后再填验证码' };
    const form = {
      account_sdk_source: 'app', passport_support_flow: 'captcha,verify', mix_mode: '1',
      mobile: passportObfuscate('+86' + phone), code: passportObfuscate(code),
    };
    if (flow.challenge) {
      form.passport_mfa_retry_tag = '1';
      form.sms_code_key = passportObfuscate(flow.challenge.smsCodeKey);
    }
    let r;
    try { r = await smsPassportCall(flow, SMS_PATH_LOGIN, form); }
    catch (err) { accountDiag('sms login net fail'); return { ok: false, error: '网络不太顺，请检查网络后再试' }; }
    if (flow !== smsFlow) return { ok: false, error: '登录会话已失效，请重新获取验证码' };
    if (r.status !== 200 || !r.json) return { ok: false, error: '红果账号服务暂时不可用，请稍后再试' };
    let challenge = null;
    try { challenge = smsParseChallenge(r.json, Date.now()); }
    catch (err) { return { ok: false, error: (err && err.message) || '红果要求的二次验证方式这边还不支持' }; }
    if (challenge) {
      flow.challenge = challenge;
      flow.code = code;
      const expiresIn = Math.max(0, Math.round((challenge.expiresAt - Date.now()) / 1000));
      return { ok: false, needVerify: true, destination: challenge.destination, content: challenge.content, expiresIn };
    }
    return await smsFinishLogin(flow, r.json);
  } catch (err) {
    accountDiag('sms login exception');
    return { ok: false, error: '登录没成功，请稍后再试' };
  }
});
ipcMain.handle('account:smsVerify', async () => {
  try {
    const flow = smsFlow;
    if (!flow || !flow.challenge) return { ok: false, error: '没有等待确认的验证，请重新获取验证码' };
    if (Date.now() >= flow.challenge.expiresAt) { flow.challenge = null; return { ok: false, expired: true, error: '这次验证超时了，请重新获取验证码' }; }
    if (!flow.code) return { ok: false, error: '请重新填写验证码' };
    const c = flow.challenge;
    const form = {
      encrypt_uid: c.encryptUid, verify_ticket: '',
      biz_params: JSON.stringify({ passport_mfa_retry_tag: '1', sms_code_key: c.smsCodeKey }),
      verify_scene: 'sms_login', verify_reason: 'ato', copywriting_key: 'sms_login',
      ies_safety_diversion_tag: 'mfa', new_verify_flow: '1', new_authn_sdk_version: '1.1.31',
      new_authn_sdk_log_id: c.logId, new_authn_sdk_verify_reason: 'ato', new_authn_sdk_verify_scene: 'sms_login',
      request_tag_from: 'h5',
    };
    let r;
    try { r = await smsPassportCall(flow, SMS_PATH_VERIFY, form); }
    catch (err) { return { ok: false, error: '网络不太顺，请检查网络后再试' }; }
    if (flow !== smsFlow) return { ok: false, error: '登录会话已失效，请重新获取验证码' };
    if (r.status !== 200 || !r.json) return { ok: false, error: '红果账号服务暂时不可用，请稍后再试' };
    const rawCode = String((r.json.data && r.json.data.error_code) != null ? r.json.data.error_code
      : (r.json.error_code != null ? r.json.error_code : r.json.code));
    if (rawCode === '1045') return { ok: false, pending: true, error: '红果还没收到你的确认短信，发完稍等几秒再点一次' };
    const chk = smsCheckResponse(r.json, 'verify');
    if (!chk.ok) return { ok: false, error: chk.message };
    const ticket = String((chk.data && (chk.data.ticket || chk.data.verify_ticket)) || '').trim();
    if (!ticket) return { ok: false, pending: true, error: '红果还没确认这条短信，稍等几秒再点一次' };
    const retryForm = {
      account_sdk_source: 'app', passport_support_flow: 'captcha,verify', mix_mode: '1',
      mobile: passportObfuscate('+86' + flow.phone), code: passportObfuscate(flow.code),
      passport_mfa_retry_tag: '1', sms_code_key: passportObfuscate(c.smsCodeKey),
    };
    let r2;
    try { r2 = await smsPassportCall(flow, SMS_PATH_LOGIN, retryForm); }
    catch (err) { return { ok: false, error: '网络不太顺，请检查网络后再试' }; }
    if (flow !== smsFlow) return { ok: false, error: '登录会话已失效，请重新获取验证码' };
    if (r2.status !== 200 || !r2.json) return { ok: false, error: '红果账号服务暂时不可用，请稍后再试' };
    let challenge2 = null;
    try { challenge2 = smsParseChallenge(r2.json, Date.now()); }
    catch (err) { return { ok: false, error: (err && err.message) || '红果要求的二次验证方式这边还不支持' }; }
    if (challenge2) {
      flow.challenge = challenge2;
      const expiresIn = Math.max(0, Math.round((challenge2.expiresAt - Date.now()) / 1000));
      return { ok: false, needVerify: true, destination: challenge2.destination, content: challenge2.content, expiresIn };
    }
    return await smsFinishLogin(flow, r2.json);
  } catch (err) {
    accountDiag('sms verify exception');
    return { ok: false, error: '验证没成功，请稍后再试' };
  }
});

// v65：登录态自动续期。以前只在扫码那一刻存一份 Cookie 快照，之后不再访问官网，
// 通行证的滑动续期一直轮不到，登录大约一周就掉。现在启动 45 秒后、之后每 6 小时，
// 用登录分区开一个不显示的窗口静默访问一次官网首页（拦掉视频请求，不耗流量），
// 让官网把续期后的 Cookie 写回分区，再同步回登录快照。
const KEEPALIVE_INTERVAL = 6 * 60 * 60 * 1000;
const KEEPALIVE_FIRST_DELAY = 45 * 1000;
let keepAliveBusy = false;
let keepAliveLast = 0;
async function accountKeepAlive(reason) {
  if (keepAliveBusy) return false;
  if (loginWin && !loginWin.isDestroyed()) return false; // v66：登录窗开着时不打扰（共用同一个登录分区）
  if (!store.account || !store.account.cookie) return false;
  // v93：手机号验证码登录是 App 身份会话，网页续期对它没用，跳过
  if (store.account.source === 'sms') return false;
  if (reason !== 'start' && Date.now() - keepAliveLast < KEEPALIVE_INTERVAL - 60 * 1000) return false;
  keepAliveBusy = true;
  keepAliveLast = Date.now();
  let kw = null;
  let finished = false;
  const ses = accountSession();
  const onBefore = (details, cb) => {
    try {
      const u = String((details && details.url) || '');
      const media = (details && details.resourceType === 'media') || /\.(mp4|m3u8|flv|ts)(\?|$)/i.test(u);
      cb({ cancel: media });
    } catch (e) { cb({}); }
  };
  const finish = async (tag) => {
    if (finished) return;
    finished = true;
    try { if (kw && !kw.isDestroyed()) kw.destroy(); } catch (_) {}
    try { ses.webRequest.onBeforeRequest(null); } catch (_) {}
    try { await syncAccountCookieFromPartition(); } catch (_) {}
    let verifyNote = '';
    try {
      if (store.account && store.account.cookie) { await accountVerify(store.account.cookie); verifyNote = ' verify=ok'; }
    } catch (e) {
      verifyNote = ' verify=' + ((e && e.authInvalid) ? 'invalid' : 'net:' + ((e && e.message) || e));
    }
    try {
      const m = parseCookieMap((store.account && store.account.cookie) || '');
      const exp = sidGuardExpiry(m.sid_guard || '');
      accountDiag('keepalive ' + reason + ' ' + tag + ' sid_guardExpire=' + (exp ? new Date(exp).toISOString() : '?') + ' renewedAt=' + new Date(Date.now()).toISOString() + verifyNote);
    } catch (e) {}
    keepAliveBusy = false;
  };
  try {
    ses.webRequest.onBeforeRequest(onBefore);
    kw = new BrowserWindow({
      width: 640, height: 420, show: false, skipTaskbar: true, focusable: false,
      backgroundColor: '#222424',
      webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, userAgent: ACCOUNT_UA }
    });
    kw.webContents.setAudioMuted(true);
    kw.webContents.once('did-finish-load', () => setTimeout(() => finish('ok'), 5000));
    kw.webContents.once('did-fail-load', (e, code, desc, url, isMain) => { if (isMain) setTimeout(() => finish('loadfail:' + code), 500); });
    setTimeout(() => finish('timeout'), 20000); // 兜底：页面卡住也要收尾
    kw.loadURL(ACCOUNT_WEB + '/').catch(() => {});
    return true;
  } catch (e) {
    try { if (kw && !kw.isDestroyed()) kw.destroy(); } catch (_) {}
    try { ses.webRequest.onBeforeRequest(null); } catch (_) {}
    accountDiag('keepalive ' + reason + ' error ' + ((e && e.message) || e));
    keepAliveBusy = false;
    return false;
  }
}

// ---------- 云端同步：观看历史 / 收藏（APP 私有接口，仅本人账号数据） ----------
const { CloudSync, PASSPORT_HOSTS, passportObfuscate } = require('./cloud/cloudSync.js');
const cloudSync = new CloudSync(DATA_DIR);

// 云端同步使用 openhongguo SDK 注册的红果匿名设备（与播放设备相互独立，档案存本目录）
// v29：SDK 请求改走 sessionTransport（注入登录会话），并把该客户端暴露给预约拉取复用——
// v28 实测主客户端（默认档案）现场注册新设备会失败（anonymous registration returned
// no guest identity），而本档案是历史/收藏实测可用的设备身份，预约请求应复用它。
let cloudDeviceReady = null;
let cloudSdkClient = null;
// v29：保护已知可用设备档案。SDK 请求失败时会重置设备重新注册（deviceResets），
// 一旦重置，历史/收藏依赖的可用设备就丢了。这里拦截：档案已存在时不允许覆盖/删除，
// 首次注册（档案不存在）照常写入。
function guardedProfileStore(fp) {
  return {
    async load() { return fp.load(); },
    async save(json) {
      try {
        const cur = await fp.load();
        if (cur) {
          let parsed = null;
          try { parsed = JSON.parse(cur); } catch (e) { parsed = null; }
          // v77：只有「完整可用」的档案才拒绝覆盖；残缺档案允许被新注册的覆盖
          if (profileUsable(parsed)) return;
        }
      } catch (e) { /* 读取失败按无档案处理 */ }
      await fp.save(json);
    },
    async reset() { /* no-op：不清空已知可用档案（残缺档案由 healDeviceProfile 清理） */ },
  };
}
function cloudDeviceEnsure() {
  if (!cloudDeviceReady) {
    cloudDeviceReady = (async () => {
      // v77：统一复用主客户端（getClient 已做档案自检/必要时重新注册/失败重试），
      // 不再自己另建一个客户端去抢着注册同一份档案；档案不完整就明确报错并让下次重试。
      const profPath = path.join(DATA_DIR, 'cloud-device-hg.json');
      const client = await getClient();
      cloudSdkClient = client;
      const profile = readProfileFile(profPath);
      if (!profileUsable(profile)) throw new Error('云端设备尚未就绪');
      cloudSync.setDeviceProfile(profile);
      return profile;
    })().catch((e) => { cloudDeviceReady = null; throw e; });
  }
  return cloudDeviceReady;
}

// 登录后把网页会话交给云端同步（网页通行证 Cookie 交给 APP 接口，能否被接受以实测为准）
// v93：手机号验证码登录（App 身份）还带 x-tt-token，评论/弹幕服务认这套
function cloudSyncAttachSession() {
  const a = accountSaved();
  if (a && a.cookie) cloudSync.setSession({ cookie: a.cookie, token: a.token || '', source: a.source || 'web' });
  else cloudSync.setSession(null);
}
cloudSyncAttachSession();

function cloudHistoryItem(h) {
  // 本地历史条目 → APP 协议的历史上报结构
  const now = Date.now();
  const item = {
    book_id: parseInt(h.seriesId, 10) || 0,
    book_id_str: String(h.seriesId || ''),
    book_type: 2,
    // v37：云端 read_history 的 vid_index 是 0 起算（第1集=0），写回也用同一口径，否则别的端会整体偏 1 集
    vid_index: Math.max(0, h.epIdx || 0),
    chapter_index: Math.max(0, h.epIdx || 0),
    read_timestamp_ms: h.ts || now,
    update_timestamp_ms: 0,
    current_play_position: Math.floor((h.progress || 0) * 1000),
    player_accumulate_total_time: Math.floor((h.progress || 0) * 1000),
    // v37：云端 duration 是整部剧总时长（ms），不是单集时长；优先用已知总时长，没有则用 单集×集数 估算
    duration: Math.floor((h.seriesDuration || ((h.duration || 0) * (h.epCount || 1))) * 1000),
    episode_cnt: h.epCount || 0,
    is_delete: false,
    use_soft_delete: false,
    genre_type: 2150,
  };
  if (h.title) item.book_name = String(h.title).slice(0, 120);
  if (h.cover) item.thumb_url = String(h.cover).slice(0, 400);
  return item;
}

// v28：预约片单改走 openhongguo SDK 的上新接口（/reading/user/subscribe/list/v1/）。
// SDK 自己的签名实测能通（本项目 sign 模块对该端点被静默拒，返回空 body）；
// v29：改用云端同步的已知可用设备客户端（cloudSdkClient，档案 cloud-device-hg.json），
// 并经 sessionTransport 注入登录 Cookie——v28 实测主客户端现场注册新设备会失败
// （anonymous registration returned no guest identity），请求根本没发出去。
// 若服务端按 Cookie 判定登录态，返回的就是本人预约；若只看 query 里的 user_is_login=0，
// 则返回公开上新日历。区分办法：公开日历响应带 calendar_schema.date_list；
// 据此决定是否并入本地预约，避免把公开日历误当本人预约塞进列表。原始响应落盘诊断。
async function cloudReservationsViaSdk() {
  await cloudDeviceEnsure();
  const c = cloudSdkClient || (await getClient());
  const pages = [];
  let cursor = '';
  for (let i = 0; i < 5; i++) {
    const page = await c.newReleases(cursor ? { cursor } : {});
    pages.push(page);
    if (!page || !page.has_more || !page.cursor) break;
    cursor = page.cursor;
  }
  const raw = lastSubscribeRaw;
  let personal = false;
  try {
    const j = JSON.parse(raw.body);
    const schema = (j.data && j.data.calendar_schema) || {};
    personal = !((schema.date_list || []).length);
  } catch (e) { personal = false; }
  if (!personal) return { list: [], personal, raw };
  const seen = new Set();
  const list = [];
  for (const p of pages) {
    for (const it of (p.items || [])) {
      const id = String(it.series_id || '');
      if (!id || id === '0' || seen.has(id)) continue;
      seen.add(id);
      list.push({
        series_id: id,
        book_name: it.title || '',
        online: !!it.online,
        publish_at: it.publish_at ? (Date.parse(it.publish_at) || 0) : 0,
        note: it.note || it.heat || '',
        cover: it.cover_url || '',
      });
    }
  }
  return { list, personal, raw };
}

// ---------- v41：个人预约（按对照播放器协议还原） ----------
// 对照播放器「我的预约」真实请求：GET /reading/user/subscribe/list/v1/
// query（顺序固定）：tab_type=13、subscribe_order_type=0、swipe_type=0、
// need_calendar_schema=false、offset、limit=20、is_online=true|false、subscribe_offset。
// 已上线 / 待上线各拉一次（is_online），按 tab 判定 online，分页按 has_more / next_offset。
// 之前 v29~v40 用的是 tab_type=5 + user_is_login=0，只会拿到公开上新日历（1 条）。
const SUB_LIST_PATH = '/reading/user/subscribe/list/v1/';
const SUB_TAB_TYPE = '13';
const SUB_PAGE_LIMIT = '20';
const SUB_DELETE_PATH = '/reading/user/subscribe/delete/v/';
function subListPairs(isOnline, offset) {
  return [
    ['tab_type', SUB_TAB_TYPE],
    ['subscribe_order_type', '0'],
    ['swipe_type', '0'],
    ['need_calendar_schema', 'false'],
    ['offset', String(offset)],
    ['limit', SUB_PAGE_LIMIT],
    ['is_online', isOnline ? 'true' : 'false'],
    ['subscribe_offset', String(offset)],
  ];
}
// 脱敏：日志里不出现任何 cookie / token 原文
function scrubSecrets(s) {
  return String(s || '')
    .replace(/((?:sessionid|sid_tt|session_id|passport_csrf_token|passport_auth_status|tt_token|access_token|refresh_token|token|ticket|auth|cookie|Cookie)\s*[=:]\s*)[^;&"'\s]+/g, '$1***')
    .replace(/((?:Cookie|Set-Cookie)\s*:\s*)[^\r\n]+/gi, '$1***');
}
function judgePersonalReservations(json) {
  const d = (json && json.data) || {};
  const items = Array.isArray(d.subscribe_items) ? d.subscribe_items : [];
  const cal = d.calendar_schema || {};
  const hasCalendar = Array.isArray(cal.date_list) && cal.date_list.length > 0;
  const online = Number(d.online_total_count || 0);
  const offline = Number(d.offline_total_count || 0);
  const personal = (online + offline > 0) || (!hasCalendar && (items.length > 0 || Array.isArray(d.subscribe_items)));
  return { personal, hasCalendar, online, offline, items };
}
// 宽松解析预约条目：兼容 subscribe_data / subscribe_item / video_detail 等嵌套结构
function parseReservationItems(items, onlineTab) {
  const seen = new Set();
  const list = [];
  for (const it of (items || [])) {
    if (!it) continue;
    const row = it.subscribe_data || it.subscribe_item || it.video_detail || it.subscribe_video || it;
    const id = String(row.series_id || row.book_id || it.item_id || it.book_id || it.series_id || '');
    if (!id || id === '0' || seen.has(id)) continue;
    seen.add(id);
    let when = Number(it.schedule_publish_time || it.expected_publish_time || row.schedule_publish_time || row.expected_publish_time || 0);
    if (when > 0 && when < 1e12) when = when * 1000; // 兼容秒级时间戳
    list.push({
      series_id: id,
      book_name: row.title || row.book_name || row.series_title || row.name || it.book_name || it.title || '',
      cover: row.cover || row.cover_url || row.thumb_url || row.series_cover || row.series_cover_url || it.cover || it.cover_url || it.pic_url || '',
      online: onlineTab, // 按拉取的 tab 判定（is_online=true/false）
      publish_at: when > 0 ? when : 0,
      note: it.sub_info || it.expected_rec_text || it.rec_text || row.sub_info || '',
      // v82：接口若带集数就先带上（拿不到也没关系，界面会用详情补）
      episode_count: Number(row.episode_count || row.episode_cnt || row.total_episode || it.episode_count || it.episode_cnt || it.total_episode || 0) || 0,
    });
  }
  return list;
}
async function fetchReservationTab(isOnline, log) {
  const tab = isOnline ? 'online' : 'offline';
  const out = [];
  let offset = 0;
  for (let page = 1; page <= 10; page++) {
    let r;
    try {
      r = await cloudSync.getRaw(SUB_LIST_PATH, subListPairs(isOnline, offset));
    } catch (e) {
      log.push('[subscribe-list] tab=' + tab + ' page=' + page + ' offset=' + offset + ' ERR ' + scrubSecrets(e.message).slice(0, 160));
      return { personal: out.length > 0, list: out };
    }
    const j = judgePersonalReservations(r.json);
    const d = (r.json && r.json.data) || {};
    const keys = Object.keys(d).join(',');
    log.push('[subscribe-list] tab=' + tab + ' page=' + page + ' offset=' + offset +
      ' HTTP ' + r.status + ' bytes=' + r.bytes + ' topKeys=' + keys +
      ' counts=' + j.online + '/' + j.offline + ' calendar=' + (j.hasCalendar ? 'yes' : 'no') +
      ' items=' + j.items.length + ' personal=' + (j.personal ? 'yes' : 'no'));
    if (page === 1 && (!j.personal || j.items.length === 0) && r.bytes > 0) {
      log.push('  head=' + scrubSecrets(String(r.bodyText || '').slice(0, 600)).replace(/\s+/g, ' '));
    }
    if (!j.personal) return { personal: out.length > 0, list: out };
    out.push(...parseReservationItems(j.items, isOnline));
    const next = Number(d.next_offset || 0);
    if (!d.has_more || !(next > offset)) break;
    offset = next;
    await new Promise(res => setTimeout(res, 40));
  }
  return { personal: true, list: out };
}
// 登录后拉个人预约：待上线 + 已上线各一遍，同 id 以已上线为准
async function cloudPersonalReservations() {
  const log = [];
  const a = accountSaved();
  if (!a || !a.cookie) { log.push('[subscribe-list] 未登录，跳过'); return { personal: false, list: [], log, winnerName: '', counts: { online: 0, offline: 0 } }; }
  cloudSyncAttachSession();
  await cloudDeviceEnsure();
  // v44：待上线/已上线两个 tab 互不依赖，并发拉取（原来串行，各页之间还要等 150ms）
  const offLog = [], onLog = [];
  const [off, on] = await Promise.all([
    fetchReservationTab(false, offLog),
    fetchReservationTab(true, onLog),
  ]);
  log.push(...offLog, ...onLog);
  const personal = off.personal || on.personal;
  if (!personal) return { personal: false, list: [], log, winnerName: '', counts: { online: 0, offline: 0 } };
  const map = new Map();
  for (const it of (off.list || [])) map.set(it.series_id, it);
  for (const it of (on.list || [])) map.set(it.series_id, it); // 已上线覆盖待上线
  const list = Array.from(map.values());
  const counts = { online: (on.list || []).length, offline: (off.list || []).length };
  log.push('[subscribe-list] merged total=' + list.length + ' online=' + counts.online + ' offline=' + counts.offline);
  return { personal: true, list, log, winnerName: 'v1-tab13', counts };
}

// v28：APP 昵称不在网页通行证里（accountVerify 只能拿默认名），登录后用
// /reading/user/profile/get/v1/ 补拿真实昵称（实测本项目 GET 签名能通）
async function refreshAccountNickname() {
  const a = accountSaved();
  if (!a || !a.profile || !a.profile.id) return;
  try {
    await cloudDeviceEnsure();
    const p = await cloudSync.cloudProfile(a.profile.id);
    const name = p && p.nickname;
    if (name && name !== a.profile.nickname) {
      a.profile.nickname = name;
      if (p.avatar) a.profile.avatar = p.avatar;
      store.account = a;
      saveData(store);
      if (win && !win.isDestroyed()) win.webContents.send('hg:account', { loggedIn: true, profile: a.profile });
    }
  } catch (e) { /* 拿不到就保留网页昵称，不影响使用 */ }
}

ipcMain.handle('cloud:pull', async () => {
  // 拉取云端历史+收藏，返回原始数据（合并去重在渲染层做，与本地记录取更靠前者）
  cloudSyncAttachSession();
  await cloudDeviceEnsure();
  refreshAccountNickname().catch(() => {});
  const out = { ok: true, history: [], shelf: [], error: '' };
  let rawH = null, rawS = null;
  // v44：历史、收藏、预约三个接口互不依赖，全部并发（原来串行 4 次往返 + 固定等待，冷启动还要先等 1.5 秒注册探针）
  const pHist = (async () => {
    try {
      const h = await cloudSync.cloudHistory(200, 0);
      rawH = cloudSync._lastByPath['/reading/bookapi/read_history/list/v'] || cloudSync._lastRaw || null;
      out.history = (h && h.data_list) || [];
    } catch (e) { out.error = '历史: ' + e.message; }
  })();
  const pShelf = (async () => {
    try {
      const s = await cloudSync.cloudShelf();
      rawS = cloudSync._lastByPath['/reading/bookapi/bookshelf/video/list/v'] || cloudSync._lastRaw || null;
      out.shelf = (s && s.video_shelf_info) || [];
    } catch (e) { if (out.error) out.error += '；'; out.error += '收藏: ' + e.message; }
  })();
  // v41：先按对照播放器协议拉个人预约（tab_type=13 + is_online 分 tab）；拿不到个人口径再回退 SDK 公开上新日历（v28 逻辑保留）
  let probeLines = [];
  const pRsv = (async () => {
    try {
      const pr = await cloudPersonalReservations();
      probeLines = pr.log || [];
      if (pr.personal) {
        out.reservations = pr.list;
        out.reservationPersonal = true;
        out.reservationCounts = pr.counts || { online: 0, offline: 0 };
        out.reservationProbe = 'personal via ' + pr.winnerName + ' items=' + pr.list.length +
          ' online=' + out.reservationCounts.online + ' offline=' + out.reservationCounts.offline;
      } else {
        const rsv = await cloudReservationsViaSdk();
        out.reservations = rsv.list;
        out.reservationPersonal = rsv.personal;
        out.reservationProbe = rsv.raw ? ('fallback subscribe/list/v1 HTTP ' + rsv.raw.status + ' bytes=' + rsv.raw.body.length) : '';
      }
    } catch (e) { out.reservations = []; out.reservationError = e.message; }
  })();
  await Promise.all([pHist, pShelf, pRsv]);
  out.ok = !out.error;
  // v27：预约没拉到就落盘诊断（含探测结果与账号行）——历史/收藏正常也写，
  // 否则历史能拉通的用户永远拿不到探测结果（v26 的条件缺陷）
  // v40：改成每次都写——预约有数据但不对（如只有 1 条公开日历条目）时也要有诊断可看；
  //      预约有数据时只写来源摘要+探测结果（不灌整段原始响应），没数据时照旧全量落盘
  {
    try {
      const fs = require('fs');
      const path = require('path');
      // 优先写在软件根目录（exe 旁边），方便用户直接找到；写不进再退回数据目录
      let diagPath = path.join(path.dirname(process.execPath), 'cloud-pull-diag.txt');
      const lines = [];
      lines.push('===== ' + new Date().toISOString() + ' =====');
      lines.push('[app] version=' + APP_VER);
      const acct = accountSaved();
      const prof = (acct && acct.profile) || {};
      lines.push('[account] id=' + (prof.id || '(unknown)') + ' nickname=' + (prof.nickname || '(unknown)'));
      const rsvList = out.reservations || [];
      // v40：预约来源摘要（走了哪条路、拿到几条、前 5 条是什么），脱敏不含 cookie/token
      lines.push('[reservations] count=' + rsvList.length +
        ' personal=' + (out.reservationPersonal === undefined ? '?' : (out.reservationPersonal ? 'yes' : 'no')) +
        ' source=' + scrubSecrets(out.reservationProbe || '?') +
        ' items=' + scrubSecrets(JSON.stringify(rsvList.slice(0, 5).map(x => ({ id: x.series_id || x.book_id || '', name: x.book_name || x.title || '', online: !!x.online, note: x.note || '' })))));
      // v41：个人预约拉取日志（每个 tab 每页一行，已脱敏，无 cookie/token 原文）
      if (probeLines && probeLines.length) lines.push(...probeLines);
      const needRaw = rsvList.length === 0 && out.reservationPersonal !== true;
      if (needRaw) {
        // v29：记录预约请求用的设备档案状态（应复用 cloud-device-hg.json，而非现场注册）
        try {
          const st = fs.statSync(path.join(DATA_DIR, 'cloud-device-hg.json'));
          lines.push('[subscribe-device] cloud-device-hg.json exists size=' + st.size + ' mtime=' + st.mtime.toISOString() + ' client=' + (cloudSdkClient ? 'cloud-profile' : 'main'));
        } catch (e) {
          lines.push('[subscribe-device] cloud-device-hg.json missing (' + (e.code || e.message) + ') client=' + (cloudSdkClient ? 'cloud-profile' : 'main'));
        }
        const summarize = (raw, label) => {
          if (!raw) return;
          let keys = '';
          try { keys = Object.keys(JSON.parse(raw.body).data || {}).join(','); } catch (e) { keys = '(parse-fail)'; }
          lines.push('[' + label + '] HTTP ' + raw.status + ' bytes=' + raw.body.length + ' topKeys=' + keys + '\n' + raw.body);
        };
        summarize(rawH, 'read_history/list/v');
        summarize(rawS, 'bookshelf/video/list/v');
        // v28：预约改走 SDK 上新接口，原始响应落盘（看服务端回的是本人预约还是公开日历）
        if (lastSubscribeRaw) {
          let keys = '';
          try { keys = Object.keys(JSON.parse(lastSubscribeRaw.body).data || {}).join(','); } catch (e) { keys = '(parse-fail)'; }
          lines.push('[subscribe-public-raw] HTTP ' + lastSubscribeRaw.status + ' bytes=' + lastSubscribeRaw.body.length + ' topKeys=' + keys + '\n' + lastSubscribeRaw.body);
        } else {
          lines.push('[subscribe-public-raw] 本次未捕获到上新接口响应');
        }
        if (out.reservationError) lines.push('[subscribe-error] ' + out.reservationError);
        if (out.reservationPersonal === false && rsvList.length === 0) {
          lines.push('[subscribe-judge] 响应带公开日历标记（calendar_schema），未并入本地预约');
        }
      } else if (out.reservationError) {
        lines.push('[subscribe-error] ' + out.reservationError);
      }
      try {
        fs.appendFileSync(diagPath, lines.join('\n') + '\n', 'utf8');
      } catch (e) {
        diagPath = path.join(DATA_DIR, 'cloud-pull-diag.txt');
        fs.appendFileSync(diagPath, lines.join('\n') + '\n', 'utf8');
      }
      out.diagPath = diagPath;
    } catch (e) { out.diagError = e.message; }
  }
  return out;
});

ipcMain.handle('cloud:pushHistory', async (e, items) => {
  // 批量上报本地历史（items 为 cloudHistoryItem 结构数组），分批避免单请求过大
  cloudSyncAttachSession();
  await cloudDeviceEnsure();
  try {
    const list = Array.isArray(items) ? items : [];
    let last;
    for (let i = 0; i < list.length; i += 20) {
      last = await cloudSync.reportProgress(list.slice(i, i + 20));
    }
    return { ok: true, data: last };
  } catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('cloud:setFav', async (e, { seriesId, favorite }) => {
  cloudSyncAttachSession();
  await cloudDeviceEnsure();
  try {
    await cloudSync.setFavorite(String(seriesId), !!favorite);
    return { ok: true };
  } catch (err) { return { ok: false, error: err.message }; }
});

// v41：取消预约（云端删除，best-effort）。协议按对照播放器还原：POST /reading/user/subscribe/delete/v/
// 参数 item_id / all_select=false / tab_type=13 / is_online=true|false；失败不影响本地取消
ipcMain.handle('cloud:unreserve', async (e, payload) => {
  try {
    const { seriesId, online } = payload || {};
    const id = String(seriesId || '');
    if (!id) return { ok: false, error: 'missing seriesId' };
    const a = accountSaved();
    if (!a || !a.cookie) return { ok: false, error: 'not-logged-in' };
    cloudSyncAttachSession();
    await cloudDeviceEnsure();
    const r = await cloudSync.postRaw(SUB_DELETE_PATH, [
      ['item_id', id],
      ['all_select', 'false'],
      ['tab_type', SUB_TAB_TYPE],
      ['is_online', online ? 'true' : 'false'],
    ], {});
    const code = r.json ? r.json.code : undefined;
    const ok = r.ok && (code === 0 || code === '0' || code === undefined);
    return { ok, status: r.status, bytes: r.bytes, code: code === undefined ? null : code };
  } catch (err) { return { ok: false, error: err.message }; }
});

// ---------- 设置应用（托盘/老板键/透明度/代理/关闭行为） ----------
function sendToWin(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

function ensureTray() {
  if (tray) return;
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'icon.png'));
    tray = new Tray(icon);
  } catch (e) { console.error('tray create failed:', e.message); tray = null; return; }
  tray.setToolTip('红果短剧电脑版');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示窗口', click: () => { if (win) { win.show(); win.focus(); } } },
    { label: '退出', click: () => { forceQuit = true; app.quit(); } }
  ]));
  tray.on('click', () => { if (win) { win.show(); win.focus(); } });
}
function removeTray() { if (tray) { tray.destroy(); tray = null; } }

function setBossKey(accel) {
  if (bossKeyAccel) { try { globalShortcut.unregister(bossKeyAccel); } catch (_) {} bossKeyAccel = ''; }
  if (accel) {
    try {
      globalShortcut.register(accel, () => {
        if (!win) return;
        if (win.isVisible()) { sendToWin('hg:pause'); win.hide(); }
        else { win.show(); win.focus(); sendToWin('hg:resume'); }
      });
      bossKeyAccel = accel;
    } catch (e) { console.error('boss key register failed:', e.message); }
  }
}

let winOpacityApplied = false; // v97：只在真需要半透明时才调用 setOpacity（会变分层窗口，硬件加速下可能闪黑）
function applyWinOpacity(s) {
  if (!win || win.isDestroyed() || typeof win.setOpacity !== 'function') return;
  const op = Math.min(1, Math.max(0.3, ((s && s.opacity) || 100) / 100));
  if (op < 1 || winOpacityApplied) {
    try { win.setOpacity(op); winOpacityApplied = op < 1; } catch (_) {}
  }
}
function applyAppSettings(s) {
  s = s || (store.settings || {});
  if (s.tray || s.closeBehavior === 'tray') ensureTray(); else removeTray();
  setBossKey(s.bossKey || '');
  applyWinOpacity(s);
  const proxy = s.proxy || 'none';
  // 自定义代理必须用用户填的 proxyUrl，不能把「custom」字面量当代理地址
  const p = proxy === 'none' ? { mode: 'direct' }
    : proxy === 'system' ? { mode: 'system' }
    : proxy === 'custom' ? { proxyRules: (s.proxyUrl || '').trim() || 'direct' }
    : { proxyRules: proxy };
  session.defaultSession.setProxy(p).catch(() => {});
  // 登录窗口用独立会话（persist:account-login），代理必须同步过去，
  // 否则配了代理的机器上登录页打不开（v20 真机「网页没办法登入」的根因之一）
  accountSession().setProxy(p).catch(() => {});
}

ipcMain.handle('settings:changed', (e, s) => { store.settings = s || {}; applyAppSettings(store.settings); return true; });

// ---------- v48：更换数据存储位置 ----------
// 只搬「真正有用」的两样：data（观看记录/收藏/设置/登录状态）和 Partitions（账号登录的网页 Cookie）。
// 封面缓存不搬（能自动重新下），Chromium 自己的缓存也不搬。
function dirInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function copyDirSafe(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}
function backupFileIfExists(p) {
  try { if (fs.existsSync(p)) fs.copyFileSync(p, p.replace(/\.json$/i, '') + '.bak-' + Date.now() + '.json'); } catch (_) {}
}
function moveDataInto(fromDir, toDir) {
  backupFileIfExists(path.join(toDir, 'data', 'userdata.json'));
  copyDirSafe(path.join(fromDir, 'data'), path.join(toDir, 'data'));
  copyDirSafe(path.join(fromDir, 'Partitions'), path.join(toDir, 'Partitions'));
}
function switchDataDir(target) {
  const cur = app.getPath('userData');
  const dest = path.resolve(String(target || ''));
  if (!target) return { ok: false, msg: '没选文件夹' };
  if (dest === path.resolve(cur)) return { ok: false, msg: '新位置和现在的位置一样，不用换' };
  if (dirInside(dest, cur) || dirInside(cur, dest)) return { ok: false, msg: '不能选当前存储目录本身，也不能选它的上级或下级文件夹' };
  try {
    fs.mkdirSync(dest, { recursive: true });
    fs.accessSync(dest, fs.constants.W_OK);
  } catch (e) { return { ok: false, msg: '这个文件夹写不进去（可能没有权限，或被安全软件拦了）' }; }
  try {
    moveDataInto(cur, dest);
    fs.writeFileSync(path.join(DEFAULT_USER_DATA, 'storage-location.json'), JSON.stringify({ dir: dest, ts: Date.now() }), 'utf8');
    return { ok: true, dir: dest };
  } catch (e) {
    return { ok: false, msg: '搬数据失败：' + (e.message || e) };
  }
}
function resetDataDir() {
  const cur = app.getPath('userData');
  if (path.resolve(cur) === path.resolve(DEFAULT_USER_DATA)) return { ok: true, dir: DEFAULT_USER_DATA };
  try {
    moveDataInto(cur, DEFAULT_USER_DATA);
    const p = path.join(DEFAULT_USER_DATA, 'storage-location.json');
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return { ok: true, dir: DEFAULT_USER_DATA };
  } catch (e) {
    return { ok: false, msg: '恢复默认失败：' + (e.message || e) };
  }
}

ipcMain.handle('hg:win', async (e, { action, val }) => {
  switch (action) {
    case 'fullscreen': if (win) win.setFullScreen(!!val); return true;
    case 'isFullscreen': return win ? win.isFullScreen() : false;
    case 'setAlwaysOnTop': if (win) win.setAlwaysOnTop(!!val); return true;
    case 'isAlwaysOnTop': return win ? win.isAlwaysOnTop() : false;
    case 'maximize-or-restore': if (win) { win.isMaximized() ? win.unmaximize() : win.maximize(); } return true;
    case 'close': if (win) win.close(); return true;
    case 'minimize': if (win) win.minimize(); return true;
    case 'hide': if (win) win.hide(); return true;
    case 'show': if (win) { win.show(); win.focus(); } return true;
    case 'relaunch': app.relaunch(); app.exit(0); return true;
    case 'userDataPath': return app.getPath('userData');
    case 'dataDirInfo': {
      const cur = app.getPath('userData');
      return { dir: cur, def: DEFAULT_USER_DATA, isDefault: path.resolve(cur) === path.resolve(DEFAULT_USER_DATA) };
    }
    case 'pickDataDir': {
      const r = await dialog.showOpenDialog(win, { title: '选择数据存储位置', buttonLabel: '存到这个文件夹', properties: ['openDirectory', 'createDirectory'] });
      return (r && !r.canceled && r.filePaths && r.filePaths[0]) ? r.filePaths[0] : null;
    }
    case 'applyDataDir': {
      if (dataSwitching) return { ok: false, msg: '正在搬数据，请稍等' };
      const res = switchDataDir(val);
      if (res.ok) { dataSwitching = true; setTimeout(() => { try { app.relaunch(); } catch (_) {} app.exit(0); }, 800); }
      return res;
    }
    case 'resetDataDir': {
      if (dataSwitching) return { ok: false, msg: '正在搬数据，请稍等' };
      const res = resetDataDir();
      if (res.ok) { dataSwitching = true; setTimeout(() => { try { app.relaunch(); } catch (_) {} app.exit(0); }, 800); }
      return res;
    }
    case 'cacheSize': {
      const dir = COVER_CACHE_DIR();
      let total = 0;
      try { for (const f of fs.readdirSync(dir)) total += fs.statSync(path.join(dir, f)).size; } catch (_) {}
      return total;
    }
    case 'clearCache': {
      const dir = COVER_CACHE_DIR();
      try { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); } catch (_) {}
      coverMem.clear();
      return true;
    }
  }
  return false;
});

let forceQuit = false;
function setupCloseBehavior() {
  win.on('close', async (e) => {
    const s = store.settings || {};
    if (forceQuit || s.closeBehavior === 'exit') return; // 直接退出
    e.preventDefault();
    if (s.closeBehavior === 'tray') {
      sendToWin('hg:pause');
      win.hide();
      return;
    }
    // ask：每次询问，可记住选择
    const { response, checkboxChecked } = await dialog.showMessageBox(win, {
      type: 'question',
      title: '关闭窗口',
      message: '点击关闭按钮时想要什么行为？',
      checkboxLabel: '记住我的选择',
      checkboxChecked: false,
      buttons: ['最小化到托盘', '直接退出'],
      defaultId: 0
    });
    if (checkboxChecked) {
      store.settings = store.settings || {};
      store.settings.closeBehavior = response === 0 ? 'tray' : 'exit';
      saveData(store);
      applyAppSettings(store.settings);
      if (win && !win.isDestroyed()) win.webContents.send('hg:settingsSync', store.settings);
    }
    if (response === 0) { sendToWin('hg:pause'); win.hide(); }
    else { forceQuit = true; app.quit(); }
  });
  win.on('minimize', () => { if ((store.settings || {}).pauseOnMinimize) sendToWin('hg:pause'); });
  win.on('restore', () => { if ((store.settings || {}).pauseOnMinimize) sendToWin('hg:resume'); });
  // v50：窗口全屏状态变化（按钮/快捷键/F11/系统操作都算）推给界面，用来显示全屏时间
  win.on('enter-full-screen', () => { if (win && !win.isDestroyed()) win.webContents.send('hg:fullscreen', { on: true }); });
  win.on('leave-full-screen', () => { if (win && !win.isDestroyed()) win.webContents.send('hg:fullscreen', { on: false }); });
}

// ---------- v54：自动更新（GitHub Releases） ----------
// 启动后 4 秒查一次有没有新版本，之后每 30 分钟查一次；用户点「立即更新」→ 下载新版的单文件启动器 →
// 本程序退出后由它接管：解压覆盖程序目录，再自动打开新版本。
const UPDATE_REPO = 'xxoo125/hongguo-desktop-updates';
const UPDATE_API = 'https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest';
// v85：更新包改放腾讯 CNB 公开仓库的固定发行版（stable），国内下载快很多；CNB 取不到再回退 GitHub
const UPDATE_CNB_REPO = '888bbb-2026/hongguo-desktop';
const UPDATE_CNB_TAG = 'stable';
const UPDATE_CNB_PAGE = 'https://cnb.cool/' + UPDATE_CNB_REPO + '/-/releases';
const UPDATE_CNB_META = 'https://cnb.cool/' + UPDATE_CNB_REPO + '/-/releases/download/' + UPDATE_CNB_TAG + '/latest.json';
const UPDATE_CHECK_DELAY = 4000;
const UPDATE_CHECK_INTERVAL = 10 * 60 * 1000;
// v81：发现新版本先在后台悄悄下好（不打扰看剧），下完再弹窗让用户点一下立刻更新
let upd = { info: null, skipped: null, pushed: null, downloading: false, ready: null, readyVer: null, checking: false, failedVer: null, failedMsg: '' };

// v56：更新过程落盘（%APPDATA%\hongguo-desktop\update-diag.txt），装不上时能查是哪一步断的
function updLog(line) {
  try {
    const dir = path.join(process.env.APPDATA || app.getPath('userData'), 'hongguo-desktop');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'update-diag.txt');
    try { if (fs.statSync(f).size > 262144) fs.unlinkSync(f); } catch (_) {}
    fs.appendFileSync(f, '[' + new Date().toISOString() + '] v' + APP_VER + ' ' + line + '\n', 'utf8');
  } catch (_) {}
}

// 版本号比较：a 新返回 1，相同返回 0，a 旧返回 -1（按 . 分段逐位比，位数不同补 0）
function cmpVer(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// 从 GitHub「最新发行版」的返回里挑出安装包信息
function parseReleaseJson(j) {
  const tag = String((j && (j.tag_name || j.name)) || '').trim();
  const version = tag.replace(/^v/i, '');
  const assets = (j && Array.isArray(j.assets)) ? j.assets : [];
  const exes = assets.filter(a => /\.exe$/i.test(a.name || ''));
  // v60：发行版如果带了「轻量补丁」（只含 app.asar，几 MB），优先用它更新；没有就用完整安装包
  const patchAsset = exes.find(a => /patch/i.test(a.name || '')) || null;
  const asset = exes.find(a => !/patch/i.test(a.name || '') && /hongguo/i.test(a.name || '')) || exes.find(a => !/patch/i.test(a.name || ''));
  if (!version || !asset || !asset.browser_download_url) throw new Error('发行版里没有安装包');
  return {
    version,
    notes: String(j.body || '').trim(),
    size: Number(asset.size) || 0,
    digest: String(asset.digest || ''),
    url: asset.browser_download_url,
    page: j.html_url || ('https://github.com/' + UPDATE_REPO + '/releases'),
    patch: (patchAsset && patchAsset.browser_download_url) ? {
      size: Number(patchAsset.size) || 0,
      digest: String(patchAsset.digest || ''),
      url: patchAsset.browser_download_url
    } : null,
    source: 'github'
  };
}

// v85：CNB 发行版里的更新清单（latest.json），格式和 GitHub 解析出来的保持一模一样
function parseCnbMeta(j) {
  const version = String((j && j.version) || '').trim().replace(/^v/i, '');
  const url = String((j && j.url) || '').trim();
  if (!version || !url) throw new Error('更新清单里没有安装包');
  const p = (j && j.patch && j.patch.url) ? {
    size: Number(j.patch.size) || 0,
    digest: String(j.patch.digest || ''),
    url: String(j.patch.url)
  } : null;
  return {
    version,
    notes: String((j && j.notes) || '').trim(),
    size: Number(j && j.size) || 0,
    digest: String((j && j.digest) || ''),
    url,
    page: String((j && j.page) || UPDATE_CNB_PAGE),
    patch: p,
    source: 'cnb'
  };
}

// v60：轻量补丁只替换 resources\app.asar（几 MB，几秒装完）；装了运行目录才用得上
function installedAppDir() { return path.dirname(process.execPath); }
function canUsePatch() {
  try {
    return !!(upd.info && upd.info.patch && upd.info.patch.url && fs.existsSync(path.join(installedAppDir(), 'resources', 'app.asar')));
  } catch (_) { return false; }
}

function updateTempDir() {
  const d = path.join(app.getPath('temp'), 'hongguo-update');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
// 启动时顺手清掉上次更新留下的临时文件（正在用的删不掉就跳过）
// v81：已经下好、且比当前版本新的更新包留着——下次启动直接拿来用，不用再下一遍
function cleanupUpdateTemp() {
  try {
    for (const f of fs.readdirSync(updateTempDir())) {
      const m = f.match(/^hongguo-(?:patch|desktop)-([\d.]+)\.exe$/i);
      if (m && cmpVer(m[1], APP_VER) > 0) continue;
      try { fs.unlinkSync(path.join(updateTempDir(), f)); } catch (_) {}
    }
  } catch (_) {}
}

// v81：把更新阶段推给界面（downloading 后台下载中 / ready 已下好可安装 / failed 下载失败）
function pushUpdPhase(phase, info, msg) {
  sendToWin('upd:phase', { phase, info: info || upd.info || null, msg: msg || '' });
}

// v81：临时目录里已有这个版本下好的安装包（上次没装完就关了软件），大小对得上就直接用
function reuseDownloaded(info) {
  if (!info || !info.version) return false;
  const dir = updateTempDir();
  const cands = [];
  if (canUsePatch()) cands.push({ kind: 'patch', file: path.join(dir, 'hongguo-patch-' + info.version + '.exe'), size: info.patch.size });
  cands.push({ kind: 'full', file: path.join(dir, 'hongguo-desktop-' + info.version + '.exe'), size: info.size });
  for (const c of cands) {
    try {
      if (!fs.existsSync(c.file)) continue;
      const st = fs.statSync(c.file);
      if (c.size && st.size !== c.size) { try { fs.unlinkSync(c.file); } catch (_) {} continue; }
      upd.ready = c.file; upd.readyVer = info.version; upd.kind = c.kind;
      return true;
    } catch (_) {}
  }
  return false;
}

// v81：发现新版本 → 后台悄悄下载；下好推 ready，失败推 failed（都不打扰正在看剧的人）
async function backgroundUpdate(info) {
  if (!info || !info.version) return { ok: false };
  if (cmpVer(info.version, APP_VER) <= 0) return { ok: false };
  if (upd.skipped === info.version) return { ok: false };
  if (upd.downloading) return { ok: false, busy: true, msg: '正在下载中' };
  upd.info = info;
  upd.failedVer = null; upd.failedMsg = '';
  if (upd.ready && upd.readyVer === info.version && fs.existsSync(upd.ready)) {
    updLog('background reuse ready v' + info.version);
    pushUpdPhase('ready', info);
    return { ok: true, kind: upd.kind || 'full', cached: true };
  }
  if (reuseDownloaded(info)) {
    updLog('background reuse downloaded v' + info.version + ' kind=' + upd.kind);
    pushUpdPhase('ready', info);
    return { ok: true, kind: upd.kind || 'full', cached: true };
  }
  pushUpdPhase('downloading', info);
  const r = await downloadUpdate({ skipRefresh: true });
  if (r && r.ok) {
    const cur = (upd.info && upd.readyVer === upd.info.version) ? upd.info : info;
    pushUpdPhase('ready', cur);
    return r;
  }
  upd.failedVer = info.version;
  upd.failedMsg = (r && r.msg) || '下载失败';
  pushUpdPhase('failed', info, upd.failedMsg);
  return r || { ok: false, msg: upd.failedMsg };
}

// v85：先取 CNB 的更新清单（国内快），失败或清单不完整再回退 GitHub 最新发行版
async function fetchCnbMeta() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(UPDATE_CNB_META, { headers: { 'User-Agent': 'hongguo-desktop/' + APP_VER, 'Cache-Control': 'no-cache' }, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return parseCnbMeta(j);
  } finally { clearTimeout(timer); }
}

async function fetchGithubRelease() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(UPDATE_API, { headers: { 'User-Agent': 'hongguo-desktop/' + APP_VER, 'Accept': 'application/vnd.github+json' }, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return parseReleaseJson(j);
  } finally { clearTimeout(timer); }
}

async function fetchLatestRelease() {
  let cnbErr = '';
  try {
    const rel = await fetchCnbMeta();
    updLog('source=cnb latest=' + rel.version);
    return rel;
  } catch (e) {
    cnbErr = (e && e.message) || '网络不通';
    updLog('cnb meta fail: ' + cnbErr);
  }
  try {
    const rel = await fetchGithubRelease();
    updLog('source=github latest=' + rel.version);
    return rel;
  } catch (e) {
    const msg = (e && e.message) || '网络不通';
    // 两边都拿不到时，把更贴近原因的那条抛出去（CNB 是主通道）
    throw new Error(cnbErr && /^HTTP 5\d\d|aborted|timeout|ETIMEDOUT|fetch failed|ECONNRESET/i.test(cnbErr) ? cnbErr : msg);
  }
}

async function checkUpdate() {
  if (upd.checking) return { ok: false, msg: '正在检查更新，请稍等' };
  upd.checking = true;
  try {
    const rel = await fetchLatestRelease();
    const has = cmpVer(rel.version, APP_VER) > 0;
    if (has) upd.info = rel;
    else { upd.info = null; upd.skipped = null; upd.pushed = null; }
    updLog('check ok latest=' + rel.version + ' hasUpdate=' + has);
    return { ok: true, hasUpdate: has, current: APP_VER, info: has ? rel : null };
  } catch (e) {
    const msg = (e && e.message) || '网络不通';
    // v69：GitHub 接口限流（403/429）时给一句看得懂的提示
    const fmsg = /^HTTP 403/.test(msg) ? '更新服务暂时限制了访问（HTTP 403），过一会儿再试'
      : (/^HTTP 429/.test(msg) ? '更新服务忙（HTTP 429），过一会儿再试' : msg);
    updLog('check fail: ' + msg);
    return { ok: false, msg: '检查更新失败：' + fmsg };
  } finally { upd.checking = false; }
}

// v60：检查更新撞上网关 5xx 这类临时错误，15 秒后自动重试（最多 3 次），不用干等下一轮 10 分钟
// v69：「发行版刚建好、安装包还没传完」和 429 也算临时情况，同样自动重试
let updRetry = 0, updRetryTimer = null;
function isTransientUpdErr(msg) { return /HTTP 5\d\d|HTTP 429|发行版里没有安装包|ETIMEDOUT|ECONNRESET|socket hang up|fetch failed|aborted|timeout/i.test(String(msg || '')); }
async function autoCheckUpdate() {
  if (!win || win.isDestroyed()) return;
  if (upd.downloading) return;
  const r = await checkUpdate();
  if (r.ok) {
    updRetry = 0;
    // v72：有新版提示挂着时也继续查——又发了更新的版本就刷新提示，保证一步升到最新，不用连着升两次
    // v81：发现新版本先在后台悄悄下好，下好再弹窗提示；又发了更新版本就接着下最新那个
    if (r.hasUpdate && upd.pushed !== r.info.version && upd.skipped !== r.info.version) {
      upd.pushed = r.info.version;
      backgroundUpdate(r.info).catch(() => {});
    }
    return;
  }
  if (isTransientUpdErr(r.msg) && updRetry < 3) {
    updRetry++;
    updLog('check retry #' + updRetry + ' in 15s');
    clearTimeout(updRetryTimer);
    updRetryTimer = setTimeout(() => { autoCheckUpdate().catch(() => {}); }, 15000);
  }
}

// v56：切回窗口时顺手查一次（60 秒内不重复），软件一直开着也能很快看到新版提醒
let updFocusAt = 0;
function autoCheckOnFocus() {
  const now = Date.now();
  if (now - updFocusAt < 60000) return;
  updFocusAt = now;
  autoCheckUpdate().catch(() => {});
}

// v68：下载失败多是网络层（GitHub 资源域名被拦/重置，Node 的 fetch 又不走系统代理）。
// 现在两种通道轮着试：Electron 网络栈（和浏览器一样走系统代理、HTTP/2）→ Node fetch，各试两轮。
// v69：补上连接/响应头阶段 30 秒超时（原来只在收到数据后计时，连上却不回话会一直卡住），
// 以及写盘出错时的处理（原来写文件失败会卡在等 drain，或抛未捕获错误）。
const UPD_IDLE_TIMEOUT = 40000;
const UPD_CONNECT_TIMEOUT = 30000;
// v78：补丁只有两三 MB，单连接被拖慢时只要还有一点数据就会一直慢慢爬，不会换路。
// 现在改成多段并发（按 Range 分 8 段同时下）+ 实时速度；整轮太慢就换另一条通道再试。
const UPD_SEGMENTS = 8;
const UPD_SEG_MIN = 256 * 1024;
const UPD_SLOW_WINDOW = 8000;
const UPD_SLOW_BYTES = 48 * 1024;

// 把网络层报错翻成人话，界面直接显示
function friendlyDlErr(e) {
  const m = String((e && e.message) || (typeof e === 'string' ? e : '') || '');
  if (/^HTTP 4\d\d/.test(m)) return '下载地址暂时打不开（' + m + '）';
  if (/^HTTP 5\d\d/.test(m)) return '服务器暂时不可用（' + m + '）';
  if (/下载不完整|校验|不是有效的安装包/.test(m)) return m;
  if (/太慢/.test(m)) return '下载速度太慢，请检查网络后重试';
  if (/ENOSPC|no space left/i.test(m)) return '磁盘空间不足';
  if (/EACCES|EPERM/i.test(m)) return '没有写入权限';
  if (/超时|timeout|ETIMEDOUT|aborted/i.test(m)) return '下载超时';
  if (/fetch failed|ECONNRESET|socket hang up|ENOTFOUND|EAI_AGAIN|ERR_|net::|network/i.test(m)) return '网络连接失败';
  return m || '网络错误';
}

// Electron 网络栈：和浏览器同一个通道（走系统代理、HTTP/2、系统证书）
function netOpen(url) { return netOpenEx(url, null); }
function netOpenEx(url, extra) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = net.request({ method: 'GET', url, redirect: 'follow', cache: 'no-store' });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { req.abort(); } catch (_) {}
      reject(new Error('连接超时'));
    }, UPD_CONNECT_TIMEOUT);
    req.setHeader('User-Agent', 'hongguo-desktop/' + APP_VER);
    // v78：分段下载要带 Range 头
    if (extra) for (const k of Object.keys(extra)) { try { req.setHeader(k, extra[k]); } catch (_) {} }
    req.on('response', res => {
      if (settled) { try { res.resume(); } catch (_) {} return; }
      settled = true; clearTimeout(timer); resolve(res);
    });
    req.on('error', e => {
      if (settled) return;
      settled = true; clearTimeout(timer); reject(e);
    });
    req.end();
  });
}

// v78：下载速度（按最近 1 秒窗口算），顺便统一进度推送的格式
function makeSpeedMeter(total) {
  let at = Date.now(), got0 = 0, speed = 0;
  return function (got) {
    const now = Date.now();
    if (now - at >= 1000) {
      speed = Math.max(0, Math.round((got - got0) * 1000 / (now - at)));
      at = now; got0 = got;
    }
    return { pct: total ? Math.min(99, Math.round(got / total * 100)) : 0, got, total: total || 0, speed };
  };
}

// 探测下载地址是否支持分段（Range 返回 206），顺便拿服务端文件真实大小；8 秒没结果就当不支持
function probeRange(url) {
  return new Promise((resolve) => {
    let done = false;
    const req = net.request({ method: 'GET', url, redirect: 'follow', cache: 'no-store' });
    const finish = (r) => {
      if (done) return;
      done = true; clearTimeout(timer);
      try { req.abort(); } catch (_) {}
      resolve(r);
    };
    const timer = setTimeout(() => finish(null), 8000);
    req.setHeader('User-Agent', 'hongguo-desktop/' + APP_VER);
    req.setHeader('Range', 'bytes=0-0');
    req.on('response', res => {
      const sc = res.statusCode;
      const cr = String(res.headers['content-range'] || '');
      try { if (typeof res.destroy === 'function') res.destroy(); else res.resume(); } catch (_) {}
      const m = cr.match(/\/(\d+)\s*$/);
      if (sc === 206 && m) finish({ total: Number(m[1]) });
      else finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}

function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(p);
    rs.on('error', reject);
    rs.on('data', d => h.update(d));
    rs.on('end', () => resolve(h.digest('hex')));
  });
}

// 校验：大小对得上、发行版带 sha256 摘要也要一致、文件头是 Windows 程序（MZ）
async function verifyDownloaded(part, digest, total) {
  const st = fs.statSync(part);
  if (total && st.size !== total) throw new Error('下载不完整（' + st.size + '/' + total + '）');
  if (/^sha256:/i.test(digest || '')) {
    const want = String(digest).split(':')[1].trim().toLowerCase();
    if (await sha256File(part) !== want) throw new Error('文件校验不通过');
  }
  const fd = fs.openSync(part, 'r'); const head = Buffer.alloc(2); fs.readSync(fd, head, 0, 2, 0); fs.closeSync(fd);
  if (head.toString('ascii') !== 'MZ') throw new Error('下载到的不是有效的安装包');
}

// 按偏移写文件（多段同时写同一个 part 文件的不同位置，互不干扰）
function writeAt(fd, buf, pos) {
  return new Promise((resolve, reject) => {
    let off = 0;
    const step = () => {
      fs.write(fd, buf, off, buf.length - off, pos + off, (err, n) => {
        if (err) return reject(err);
        off += n;
        if (off < buf.length) return step();
        resolve();
      });
    };
    step();
  });
}

// 打开某一段（Range）的数据流；net / node 两种通道
async function openRange(kind, url, start, end) {
  const range = 'bytes=' + start + '-' + end;
  if (kind === 'net') {
    const res = await netOpenEx(url, { Range: range });
    if (res.statusCode === 206) return { stream: res, cancel: () => { try { res.destroy(); } catch (_) {} } };
    try { res.destroy(); } catch (_) {}
    throw new Error(res.statusCode === 200 ? '分段不可用' : 'HTTP ' + res.statusCode);
  }
  const ctrl = new AbortController();
  let connTimedOut = false;
  const connTimer = setTimeout(() => { connTimedOut = true; try { ctrl.abort(); } catch (_) {} }, UPD_CONNECT_TIMEOUT);
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'hongguo-desktop/' + APP_VER, Range: range }, redirect: 'follow', signal: ctrl.signal });
  } catch (e) {
    if (connTimedOut) throw new Error('连接超时');
    throw e;
  } finally { clearTimeout(connTimer); }
  if (res.status !== 206 || !res.body) {
    try { if (res.body) res.body.cancel(); } catch (_) {}
    throw new Error(res.status === 200 ? '分段不可用' : 'HTTP ' + res.status);
  }
  const stream = require('stream').Readable.fromWeb(res.body);
  return { stream, cancel: () => { try { ctrl.abort(); } catch (_) {} try { stream.destroy(); } catch (_) {} } };
}

// v78：把文件按 Range 切成几段同时下（每条连接一段，各写各的位置），
// 单连接被限速时能明显快起来；整轮速度太低（8 秒后最近 4 秒收不到 48KB）就中止，换另一条通道再试
async function downloadParallel(kind, url, part, digest, total) {
  const segCount = Math.max(2, Math.min(UPD_SEGMENTS, Math.floor(total / UPD_SEG_MIN)));
  const segSize = Math.ceil(total / segCount);
  const fd = fs.openSync(part, 'w+');
  fs.ftruncateSync(fd, total);
  const segs = [];
  for (let i = 0; i < segCount; i++) {
    const start = i * segSize;
    segs.push({ i, start, end: Math.min(total - 1, start + segSize - 1), got: 0, cancel: null });
  }
  let gotAll = 0, lastPush = 0, abortErr = null;
  const meter = makeSpeedMeter(total);
  const push = (force) => {
    const now = Date.now();
    if (!force && now - lastPush < 400) return;
    lastPush = now;
    sendToWin('upd:progress', meter(gotAll));
  };
  const stopAll = (err) => {
    if (!abortErr) abortErr = err;
    for (const s of segs) { try { if (s.cancel) s.cancel(); } catch (_) {} }
  };
  // 整轮低速检测：8 秒后，最近 4 秒收不到 48KB（不到 12KB/s）就判定太慢
  const startedAt = Date.now();
  const samples = [{ t: startedAt, got: 0 }];
  const slowTimer = setInterval(() => {
    const now = Date.now();
    samples.push({ t: now, got: gotAll });
    while (samples.length > 5) samples.shift(); // 留 5 个点，首尾正好跨 4 秒
    if (now - startedAt < UPD_SLOW_WINDOW) return;
    const ref = samples[0];
    if (now - ref.t >= 4000 && (gotAll - ref.got) < UPD_SLOW_BYTES) stopAll(new Error('下载太慢'));
  }, 1000);
  const runSeg = async (s) => {
    const want = s.end - s.start + 1;
    let lastE = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (abortErr) throw abortErr;
      let conn = null, idle = null;
      try {
        conn = await openRange(kind, url, s.start, s.end);
        s.cancel = conn.cancel;
        const arm = () => { clearTimeout(idle); idle = setTimeout(() => { try { conn.stream.destroy(new Error('下载超时')); } catch (_) {} }, UPD_IDLE_TIMEOUT); };
        arm();
        for await (const chunk of conn.stream) {
          arm();
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (abortErr) throw abortErr;
          await writeAt(fd, buf, s.start + s.got);
          s.got += buf.length; gotAll += buf.length;
          push();
        }
        if (s.got !== want) throw new Error('下载不完整（' + s.got + '/' + want + '）');
        clearTimeout(idle);
        try { conn.cancel(); } catch (_) {}
        return;
      } catch (e) {
        lastE = e;
        if (idle) clearTimeout(idle);
        if (conn) { try { conn.cancel(); } catch (_) {} }
        gotAll -= s.got; s.got = 0;
        if (abortErr) throw abortErr;
        await new Promise(r => setTimeout(r, 800));
      }
    }
    throw lastE;
  };
  try {
    await Promise.all(segs.map(runSeg));
  } catch (e) {
    clearInterval(slowTimer);
    stopAll(e);
    await new Promise(r => setTimeout(r, 150));
    try { fs.closeSync(fd); } catch (_) {}
    throw abortErr || e;
  }
  clearInterval(slowTimer);
  try { fs.closeSync(fd); } catch (_) {}
  await verifyDownloaded(part, digest, total);
  push(true);
  return total;
}

// 下到 part 文件并校验（大小 / sha256 / MZ 头），两种通道共用
async function downloadOnce(kind, url, part, digest, totalHint) {
  let stream, total = totalHint || 0, abort = null;
  if (kind === 'net') {
    const res = await netOpen(url);
    if (res.statusCode !== 200) { try { res.resume(); } catch (_) {} throw new Error('HTTP ' + res.statusCode); }
    total = Number(res.headers['content-length']) || total;
    stream = res;
  } else {
    const ctrl = new AbortController();
    let connTimedOut = false;
    abort = () => { try { ctrl.abort(); } catch (_) {} };
    const connTimer = setTimeout(() => { connTimedOut = true; try { ctrl.abort(); } catch (_) {} }, UPD_CONNECT_TIMEOUT);
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': 'hongguo-desktop/' + APP_VER }, redirect: 'follow', signal: ctrl.signal });
    } catch (e) {
      if (connTimedOut) throw new Error('连接超时');
      throw e;
    } finally { clearTimeout(connTimer); }
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    total = Number(res.headers.get('content-length')) || total;
    stream = require('stream').Readable.fromWeb(res.body);
  }
  let got = 0, lastPush = 0;
  const meter = makeSpeedMeter(total); // v78：进度带上实时速度
  const hash = crypto.createHash('sha256');
  const ws = fs.createWriteStream(part);
  // v69：写盘错误先接住，避免未监听的 error 把主进程带崩，也避免一直等 drain 卡死
  let wsErr = null;
  ws.on('error', e => { if (!wsErr) wsErr = e; });
  let idle = null;
  const arm = () => { clearTimeout(idle); idle = setTimeout(() => { try { stream.destroy(new Error('下载超时')); } catch (_) {} }, UPD_IDLE_TIMEOUT); };
  try {
    arm();
    for await (const chunk of stream) {
      arm();
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      hash.update(buf); got += buf.length;
      if (wsErr) throw wsErr;
      if (!ws.write(buf)) {
        await new Promise((resolve, reject) => {
          const onDrain = () => { ws.removeListener('error', onErr); resolve(); };
          const onErr = e => { ws.removeListener('drain', onDrain); reject(e); };
          ws.once('drain', onDrain);
          ws.once('error', onErr);
        });
      }
      if (Date.now() - lastPush > 400) {
        lastPush = Date.now();
        sendToWin('upd:progress', meter(got));
      }
    }
    if (wsErr) throw wsErr;
    await new Promise((resolve, reject) => {
      const onErr = e => { ws.removeListener('error', onErr); reject(e); };
      ws.once('error', onErr);
      ws.end(() => { ws.removeListener('error', onErr); resolve(); });
    });
  } catch (e) {
    try { ws.destroy(); } catch (_) {}
    throw e;
  } finally {
    clearTimeout(idle);
    if (abort) abort();
  }
  // 校验：大小对得上、发行版带 sha256 摘要也要一致、文件头是 Windows 程序（MZ）
  if (total && got !== total) throw new Error('下载不完整（' + got + '/' + total + '）');
  if (/^sha256:/i.test(digest || '')) {
    const want = String(digest).split(':')[1].trim().toLowerCase();
    if (hash.digest('hex') !== want) throw new Error('文件校验不通过');
  }
  const fd = fs.openSync(part, 'r'); const head = Buffer.alloc(2); fs.readSync(fd, head, 0, 2, 0); fs.closeSync(fd);
  if (head.toString('ascii') !== 'MZ') throw new Error('下载到的不是有效的安装包');
  return got;
}

// v68：依次用 Electron 网络栈 / Node fetch 各试两轮；任一轮成功就收工
// v78：先试多段并发（Range 分 4 段同时下），服务端不支持或并发失败再退回单连接轮试
async function downloadToFile(url, file, digest, totalHint) {
  const part = file + '.part';
  let lastErr = null;
  const probe = await probeRange(url);
  const segTotal = (probe && probe.total) || 0;
  if (segTotal && segTotal >= UPD_SEG_MIN * 2) {
    for (const kind of ['net', 'node']) {
      try { fs.unlinkSync(part); } catch (_) {}
      try {
        const got = await downloadParallel(kind, url, part, digest, segTotal);
        updLog('download parallel done ' + got + ' bytes via ' + kind);
        try { fs.unlinkSync(file); } catch (_) {}
        fs.renameSync(part, file);
        return got;
      } catch (e) {
        lastErr = e;
        updLog('download parallel via ' + kind + ' fail: ' + ((e && e.message) || ''));
        try { fs.unlinkSync(part); } catch (_) {}
        if (/分段不可用/.test(String((e && e.message) || ''))) break; // 服务端不支持分段，直接走单连接
      }
    }
  }
  const tries = ['net', 'node', 'net', 'node'];
  for (let i = 0; i < tries.length; i++) {
    try { fs.unlinkSync(part); } catch (_) {}
    try {
      const got = await downloadOnce(tries[i], url, part, digest, totalHint);
      try { fs.unlinkSync(file); } catch (_) {}
      fs.renameSync(part, file);
      return got;
    } catch (e) {
      lastErr = e;
      updLog('download try#' + (i + 1) + ' via ' + tries[i] + ' fail: ' + ((e && e.message) || ''));
      try { fs.unlinkSync(part); } catch (_) {}
      if (i < tries.length - 1) await new Promise(r => setTimeout(r, 1200));
    }
  }
  throw new Error(friendlyDlErr(lastErr));
}

async function downloadUpdate(opts) {
  const o = opts || {};
  if (upd.downloading) return { ok: false, busy: true, msg: '正在下载中' };
  // v72：点「立即更新」前再确认一次最新版本——弹窗停留期间可能又发了新版，直接一步升到最新
  // v81：后台检查时刚查过最新版（skipRefresh），不用再查一遍，省掉一趟请求直接开下
  if (!o.skipRefresh) {
    try {
      const rel = await fetchLatestRelease();
      if (cmpVer(rel.version, APP_VER) > 0 && (!upd.info || cmpVer(rel.version, upd.info.version) > 0)) {
        upd.info = rel;
        updLog('download refresh latest=' + rel.version);
        pushUpdPhase('downloading', rel);
      }
    } catch (e) {
      updLog('download refresh fail: ' + ((e && e.message) || ''));
    }
  }
  if (!upd.info) return { ok: false, msg: '没有可用的更新' };
  const info = upd.info;
  upd.failedVer = null; upd.failedMsg = '';
  // v69：已经下好同一个版本（比如上次安装失败点「重试安装」），直接用现成的，不用再下一遍
  if (upd.ready && upd.readyVer === info.version && fs.existsSync(upd.ready)) {
    updLog('download reuse cached ' + upd.ready);
    return { ok: true, kind: upd.kind || 'full', cached: true };
  }
  const dir = updateTempDir();
  // v60：先试轻量补丁（几 MB）；补丁下不动/校验不过就自动退回完整安装包
  // v85：CNB 线路下不动（清单能取、文件下载失败）时，自动换回 GitHub 线路再试一遍
  const patchUsable = (inf) => {
    try { return !!(inf && inf.patch && inf.patch.url && fs.existsSync(path.join(installedAppDir(), 'resources', 'app.asar'))); } catch (_) { return false; }
  };
  const jobsFor = (inf) => {
    const list = [];
    if (patchUsable(inf)) list.push({ kind: 'patch', url: inf.patch.url, size: inf.patch.size, digest: inf.patch.digest, file: path.join(dir, 'hongguo-patch-' + inf.version + '.exe') });
    list.push({ kind: 'full', url: inf.url, size: inf.size, digest: inf.digest, file: path.join(dir, 'hongguo-desktop-' + inf.version + '.exe') });
    return list;
  };
  upd.downloading = true;
  let lastErr = null;
  try {
    const tryDownload = async (inf) => {
      for (const job of jobsFor(inf)) {
        updLog('download start v' + inf.version + ' kind=' + job.kind + ' via=' + (inf.source || '') + ' size=' + job.size);
        sendToWin('upd:progress', { pct: 0, got: 0, total: job.size || 0 });
        try {
          const got = await downloadToFile(job.url, job.file, job.digest, job.size);
          upd.ready = job.file;
          upd.readyVer = inf.version;
          upd.kind = job.kind;
          updLog('download done ' + got + ' bytes -> ' + job.file);
          sendToWin('upd:progress', { pct: 100, got, total: got, done: true });
          return { ok: true, kind: job.kind };
        } catch (e) {
          lastErr = e;
          updLog('download fail kind=' + job.kind + ': ' + ((e && e.message) || ''));
        }
      }
      return null;
    };
    const r1 = await tryDownload(info);
    if (r1) return r1;
    if (info.source === 'cnb') {
      try {
        const gh = await fetchGithubRelease();
        if (cmpVer(gh.version, info.version) === 0) {
          updLog('download fallback to github v' + gh.version);
          const r2 = await tryDownload(gh);
          if (r2) return r2;
        }
      } catch (e) { updLog('download github fallback fail: ' + ((e && e.message) || '')); }
    }
    return { ok: false, msg: (lastErr && lastErr.message) || '下载失败' };
  } finally { upd.downloading = false; }
}

// v56：安装改成直接运行下载好的新版单文件启动器（不再借道 PowerShell——脚本编码、被杀软拦、
// 临时文件被清都会静默失败）。新启动器自己会等旧进程放开文件，再解压覆盖、自动打开新版。
function installUpdate() {
  if (!upd.ready || !fs.existsSync(upd.ready)) return Promise.resolve({ ok: false, msg: '更新包还没下载好' });
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    try {
      const { spawn } = require('child_process');
      updLog('install kind=' + (upd.kind || 'full'));
      updLog('spawn installer: ' + upd.ready);
      const child = spawn(upd.ready, ['/S'], { detached: true, stdio: 'ignore' });
      child.on('error', (e) => {
        updLog('spawn installer error: ' + ((e && e.message) || ''));
        finish({ ok: false, msg: '启动安装程序失败：' + ((e && e.message) || '') });
      });
      child.unref();
      setTimeout(() => {
        if (done) return;
        updLog('installer running pid=' + (child.pid || '') + ', quitting old version');
        finish({ ok: true });
        setTimeout(() => { forceQuit = true; try { app.quit(); } catch (_) {} }, 400);
      }, 700);
    } catch (e) {
      updLog('installUpdate error: ' + ((e && e.message) || ''));
      finish({ ok: false, msg: (e && e.message) || '启动安装失败' });
    }
  });
}

ipcMain.handle('upd:check', async () => {
  const r = await checkUpdate();
  if (r.ok && r.hasUpdate && r.info) {
    upd.pushed = r.info.version;
    // v81：手动点检查更新也走后台下载（这次先清掉跳过/失败记录，允许重试）
    upd.skipped = null; upd.failedVer = null; upd.failedMsg = '';
    if (!upd.downloading) backgroundUpdate(r.info).catch(() => {});
  }
  return r;
});
ipcMain.handle('upd:info', () => (upd.info && upd.skipped !== upd.info.version) ? upd.info : null);
// v81：界面随时问一句当前更新到哪一步了（后台下载中 / 已下好可安装 / 下载失败）
function updStateNow() {
  const info = upd.info;
  if (!info || upd.skipped === info.version) return { phase: 'idle', info: null };
  if (upd.ready && upd.readyVer === info.version && fs.existsSync(upd.ready)) return { phase: 'ready', info, kind: upd.kind || 'full' };
  if (upd.downloading) return { phase: 'downloading', info };
  if (upd.failedVer === info.version) return { phase: 'failed', info, msg: upd.failedMsg || '' };
  return { phase: 'downloading', info };
}
ipcMain.handle('upd:state', () => updStateNow());
// v72：点「稍后」只跳过这一个版本，同时清掉待更新状态，之后还能继续发现更新的版本
ipcMain.handle('upd:skip', () => { if (upd.info) upd.skipped = upd.info.version; upd.info = null; upd.pushed = null; return true; });
ipcMain.handle('upd:download', async () => {
  const r = await downloadUpdate();
  if ((!r || !r.ok) && upd.info && !/正在下载中/.test((r && r.msg) || '')) {
    upd.failedVer = upd.info.version;
    upd.failedMsg = (r && r.msg) || '下载失败';
  }
  return r;
});
ipcMain.handle('upd:install', () => installUpdate());
// v68：自动下载连不上时，用浏览器打开下载页手动下（浏览器走系统代理更稳）
ipcMain.handle('upd:openPage', () => {
  try { shell.openExternal((upd.info && upd.info.page) || UPDATE_CNB_PAGE); return true; } catch (_) { return false; }
});

// ---------- 窗口 ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800,
    minWidth: 480, minHeight: 400,
    backgroundColor: (store.settings && store.settings.theme === 'dark') ? '#1e2226' : '#f5f6f7',
    frame: false, icon: APP_ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  winOpacityApplied = false;
  win.loadFile('renderer/index.html');
  win.setMenuBarVisibility(false);
  applyWinOpacity(store.settings || {});
  setupCloseBehavior();
  // v56：切回窗口时顺手查一次更新，不用等定时器
  win.on('focus', () => autoCheckOnFocus());
  win.on('show', () => autoCheckOnFocus());
  // 启动兜底：页面加载失败自动重载一次；渲染进程崩溃也拉起来，不再无声黑屏
  let reloadedOnce = false;
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    console.error('page load failed:', code, desc, url);
    if (!isMain) return;
    if (!reloadedOnce) { reloadedOnce = true; setTimeout(() => { try { win.webContents.reload(); } catch (_) {} }, 1000); }
    else if (win && !win.isDestroyed()) win.webContents.send('hg:videoError', { reason: '页面加载失败（' + desc + '），已尝试恢复' });
  });
  win.webContents.on('render-process-gone', (e, d) => {
    console.error('render-process-gone:', d && d.reason);
    screenDiag(['render-process-gone reason=' + (d && d.reason) + ' exitCode=' + (d && d.exitCode)]);
    setTimeout(() => { try { win.webContents.reload(); } catch (_) {} }, 800);
  });
  // v97：画面卡死/恢复、窗口最小化还原、全屏切换都记一笔，方便排查「整页黑一下」
  win.webContents.on('unresponsive', () => screenDiag(['webContents unresponsive']));
  win.webContents.on('responsive', () => screenDiag(['webContents responsive']));
  win.on('minimize', () => screenDiag(['win minimize']));
  win.on('restore', () => screenDiag(['win restore']));
  win.on('enter-full-screen', () => screenDiag(['win enter-full-screen']));
  win.on('leave-full-screen', () => screenDiag(['win leave-full-screen']));
  win.on('show', () => screenDiag(['win show']));
  win.on('hide', () => screenDiag(['win hide']));
  win.webContents.once('did-finish-load', () => { setTimeout(logGpuReady, 3000); });
}

app.whenReady().then(() => {
  // v62：给进程一个固定身份，任务栏按钮/固定到任务栏时认准自家图标，不再按 electron.exe 归堆
  try { app.setAppUserModelId(APP_ID); } catch (_) {}
  applyAppSettings(store.settings);
  setupScreenDiag();
  protocol.handle('hgimg', async (request) => {
    try {
      // img.src 赋值时 Chromium 会把非标准协议地址整体编码一次（%2F→%252F），
      // 这里 decodeURIComponent 恰好还原成原始 URL；签名里的 %2F/%3D 保留原样，图床才认
      const src = decodeURIComponent(request.url.replace(/^hgimg:\/\/p\//, ''));
      const buf = await fetchCover(src);
      return new Response(buf, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } });
    } catch (e) {
      return new Response('', { status: 502 });
    }
  });
  protocol.handle('hgvideo', async (request) => {
    const token = request.url.replace(/^hgvideo:\/\/p\//, '');
    try {
      const child = await pipeDecryptedStream(token);
      const job = videoJobs.get(token);
      const { Readable, Transform } = require('stream');
      // v71：记一下这一路有没有真吐出过画面数据（区分「起不来」和「中途断」）
      const tap = new Transform({ transform(chunk, enc, cb) { if (job) job.gotData = true; cb(null, chunk); } });
      const stream = Readable.toWeb(child.stdout.pipe(tap));
      // v48：本地解密流是「从头到尾一条流」，不能按字节定位——明确告诉播放器不可跳转（Accept-Ranges: none），
      // 免得它发 Range 续传请求拿到错位数据；ACAO 放开是为了渲染层能取帧做「是不是黑屏」的判断。
      return new Response(stream, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'Accept-Ranges': 'none', 'Access-Control-Allow-Origin': '*' } });
    } catch (e) {
      console.error('hgvideo error:', e.message);
      if (win && !win.isDestroyed()) win.webContents.send('hg:videoError', { reason: '视频流加载失败', token });
      return new Response('', { status: 502 });
    }
  });
  dlLoad(); // 读回上次的下载记录（没下完/文件被删的标成失败可重试）
  createWindow();
  // v65：登录态续期——启动先同步一次分区里较新的 Cookie；45 秒后静默访问官网续一次，之后每 6 小时一次；
  // 分区 Cookie 有变化（比如续期写回）时顺手同步回登录快照
  syncAccountCookieFromPartition().catch(() => {});
  setTimeout(() => { accountKeepAlive('start').catch(() => {}); }, KEEPALIVE_FIRST_DELAY);
  setInterval(() => { accountKeepAlive('timer').catch(() => {}); }, KEEPALIVE_INTERVAL);
  let cookieSyncTimer = null;
  try {
    accountSession().cookies.on('changed', () => {
      if (cookieSyncTimer) return;
      cookieSyncTimer = setTimeout(() => {
        cookieSyncTimer = null;
        if (store.account && store.account.cookie) syncAccountCookieFromPartition().catch(() => {});
      }, 1000);
    });
  } catch (e) { /* 监听挂不上不影响主流程 */ }
  // v54：启动后查一次更新，运行中每 30 分钟再查；先清掉上次更新留下的临时文件
  cleanupUpdateTemp();
  updLog('app start exe=' + process.execPath);
  setTimeout(() => { autoCheckUpdate().catch(() => {}); }, UPDATE_CHECK_DELAY);
  setInterval(() => { autoCheckUpdate().catch(() => {}); }, UPDATE_CHECK_INTERVAL);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// v73：任何窗口的任何框架都不许跳去自定义协议（bitbrowser://、snssdk1128://、aweme:// 等），
// 否则 Chromium 会交给系统去「找应用打开」，Windows 弹「需要使用新应用以打开此 xxx 链接」。
// 只放行网页/本地/流媒体这些正常协议，官方登录链路的域名白名单由登录窗自己再拦一层。
app.on('web-contents-created', (e, contents) => {
  try {
    contents.on('will-frame-navigate', ev => {
      try {
        const scheme = new URL(ev.url).protocol;
        if (!['http:', 'https:', 'file:', 'data:', 'blob:', 'about:', 'chrome:', 'devtools:', 'hgimg:', 'hgvideo:'].includes(scheme)) ev.preventDefault();
      } catch (err) { ev.preventDefault(); }
    });
  } catch (err) { /* 挂不上不影响主流程 */ }
});
