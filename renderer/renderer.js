// 红果短剧电脑版 v1.7 - 渲染进程
// 封面走 hgimg:// 本地转图通道（HEIC→JPEG）
const coverSrc = u => u ? 'hgimg://p/' + encodeURIComponent(u) : '';
// v94：本地解密流（hgvideo://）必须带跨域属性加载。不然画布被当成跨域污染，
// 取帧看亮度的「黑屏检测」永远读不到像素（返回 null 直接当有画面），
// 遇到「解码器说能解、实际解出一片黑」就永远黑屏且没有任何提示。
// 普通 https 直链（网页 360p 兜底）不加跨域属性，免得对方没开跨域头时视频反而加载不了。
function setVideoSrc(el, src) {
  if (!el) return;
  try {
    if (String(src || '').indexOf('hgvideo://') === 0) el.crossOrigin = 'anonymous';
    else el.removeAttribute('crossorigin');
  } catch (_) {}
  el.src = src;
}
let store = { history: {}, favorites: {}, epMarks: {}, settings: {} };
let currentSeries = null;   // 当前播放的剧
let currentEps = [];        // 当前剧的分集
let currentEpIdx = -1;
let currentPlayback = null; // 当前播放地址信息
// v40：推荐流状态——记住推荐列表与当前位置，滚轮在推荐流里切上一部/下一部剧（-1 = 不在推荐流）
// v41：推荐流支持分页加载（cursor / hasMore / 去重），滚到最后一部自动拉下一页
let recItems = [];
let recIdx = -1;
let recCursor = '';
let recHasMore = false;
let recLoading = false;
let recSeen = new Set();
let feedSwitchBusy = false;
let hideTimer = null;
let accProfile = null; // v86：登录账号资料（发评论后本地先显示自己的昵称头像）

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);

// ---------- v74：统一图标库（极简线条 SVG，颜色跟随文字） ----------
const ICO_PATHS = {
  home: '<path d="M3.6 11.4 L12 4.4 L20.4 11.4"/><path d="M5.7 10.2 V19.6 H18.3 V10.2"/><path d="M9.9 19.6 V15.2 H14.1 V19.6"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.1"/><path d="M15.4 15.4 L20 20"/>',
  rank: '<path d="M6.2 19.4 V13"/><path d="M12 19.4 V8"/><path d="M17.8 19.4 V4.6"/>',
  sparkle: '<path d="M11 3.6 C11.6 7.6 13.4 9.4 17.4 10 C13.4 10.6 11.6 12.4 11 16.4 C10.4 12.4 8.6 10.6 4.6 10 C8.6 9.4 10.4 7.6 11 3.6 Z"/><path d="M18.2 15.4 V19.6"/><path d="M16.1 17.5 H20.3"/>',
  grid: '<rect x="4" y="4" width="6.6" height="6.6" rx="1.5"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.5"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.5"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.5"/>',
  clock: '<circle cx="12" cy="12" r="8.1"/><path d="M12 7.3 V12.1 L15.7 14.4"/>',
  bell: '<path d="M6.1 17.4 H17.9 C16.3 15.9 15.6 14 15.6 11 A3.6 3.6 0 0 0 8.4 11 C8.4 14 7.7 15.9 6.1 17.4 Z"/><path d="M10.2 20.2 A2 2 0 0 0 13.8 20.2"/>',
  chat: '<path d="M4.7 7.4 A2.7 2.7 0 0 1 7.4 4.7 H16.6 A2.7 2.7 0 0 1 19.3 7.4 V14.2 A2.7 2.7 0 0 1 16.6 16.9 H11.2 L7.2 20.2 V16.9 A2.7 2.7 0 0 1 4.7 14.2 Z"/><path d="M8.8 10.8 h.01"/><path d="M12 10.8 h.01"/><path d="M15.2 10.8 h.01"/>',
  'chat-off': '<path d="M8.6 4.7 H16.6 A2.7 2.7 0 0 1 19.3 7.4 V14.2 A2.7 2.7 0 0 1 16.6 16.9 H11.2 L7.2 20.2 V16.9 A2.7 2.7 0 0 1 4.7 14.2 V9.6"/><path d="M4.2 4.2 L19.8 19.8"/>',
  download: '<path d="M12 4.2 V14.8"/><path d="M7.9 10.7 L12 14.8 L16.1 10.7"/><path d="M4.8 19.4 H19.2"/>',
  user: '<circle cx="12" cy="8.3" r="3.7"/><path d="M5.2 19.8 C5.2 16 8.3 13.9 12 13.9 S18.8 16 18.8 19.8"/>',
  sliders: '<path d="M4 6.8 H7.9"/><circle cx="10.2" cy="6.8" r="2.3"/><path d="M12.5 6.8 H20"/><path d="M4 12 H13.2"/><circle cx="15.5" cy="12" r="2.3"/><path d="M17.8 12 H20"/><path d="M4 17.2 H5.1"/><circle cx="7.4" cy="17.2" r="2.3"/><path d="M9.7 17.2 H20"/>',
  heart: '<path d="M12 19.6 C4.9 15.1 4.3 10.9 6.7 8.6 C8.6 7 11 7.8 12 9.7 C13 7.8 15.4 7 17.3 8.6 C19.7 10.9 19.1 15.1 12 19.6 Z"/>',
  'heart-fill': '<path d="M12 19.9 C4.9 15.4 4.3 11.1 6.7 8.8 C8.6 7.2 11 8 12 9.9 C13 8 15.4 7.2 17.3 8.8 C19.7 11.1 19.1 15.4 12 19.9 Z" fill="currentColor"/>',
  moon: '<path d="M19.3 14.7 A7.7 7.7 0 1 1 9.3 4.7 A6.1 6.1 0 0 0 19.3 14.7 Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3.4 V5.2"/><path d="M12 18.8 V20.6"/><path d="M3.4 12 H5.2"/><path d="M18.8 12 H20.6"/><path d="M5.9 5.9 L7.2 7.2"/><path d="M16.8 16.8 L18.1 18.1"/><path d="M18.1 5.9 L16.8 7.2"/><path d="M7.2 16.8 L5.9 18.1"/>',
  pin: '<path d="M9.6 4.4 H14.4 V9.4 L16.6 11.6 V12.7 H7.4 V11.6 L9.6 9.4 Z"/><path d="M12 12.7 V19.8"/>',
  minus: '<path d="M5.5 12 H18.5"/>',
  square: '<rect x="5.4" y="5.4" width="13.2" height="13.2" rx="1.6"/>',
  x: '<path d="M6.4 6.4 L17.6 17.6"/><path d="M17.6 6.4 L6.4 17.6"/>',
  'chev-left': '<path d="M12.4 6.6 L7 12 L12.4 17.4"/><path d="M17.6 6.6 L12.2 12 L17.6 17.4"/>',
  'chev-right': '<path d="M11.6 6.6 L17 12 L11.6 17.4"/><path d="M6.4 6.6 L11.8 12 L6.4 17.4"/>',
  'chev-down': '<path d="M6.6 9.4 L12 14.8 L17.4 9.4"/>',
  info: '<circle cx="12" cy="12" r="8.2"/><path d="M12 11.2 V16"/><path d="M12 7.9 h.01"/>',
  expand: '<path d="M9.2 4.6 H4.6 V9.2"/><path d="M14.8 4.6 H19.4 V9.2"/><path d="M9.2 19.4 H4.6 V14.8"/><path d="M14.8 19.4 H19.4 V14.8"/>',
  pip: '<rect x="3.6" y="4.8" width="16.8" height="14.4" rx="2.2"/><rect x="12.2" y="11.4" width="5.6" height="4.4" rx="1.2"/>',
  'skip-prev': '<path d="M18.2 6.6 L9.8 12 L18.2 17.4 Z"/><path d="M6.2 6.8 V17.2"/>',
  'skip-next': '<path d="M5.8 6.6 L14.2 12 L5.8 17.4 Z"/><path d="M17.8 6.8 V17.2"/>',
  play: '<path d="M8.2 5.4 L18.6 12 L8.2 18.6 Z" fill="currentColor" stroke-width="1.4"/>',
  pause: '<rect x="7.4" y="5.4" width="3.2" height="13.2" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.4" y="5.4" width="3.2" height="13.2" rx="1.2" fill="currentColor" stroke="none"/>',
  vol: '<path d="M4.4 9.4 H7.4 L11.2 6 V18 L7.4 14.6 H4.4 Z"/><path d="M14.4 9.5 A3.5 3.5 0 0 1 14.4 14.5"/><path d="M16.6 7.2 A6.6 6.6 0 0 1 16.6 16.8"/>',
  'vol-low': '<path d="M4.4 9.4 H7.4 L11.2 6 V18 L7.4 14.6 H4.4 Z"/><path d="M14.4 9.5 A3.5 3.5 0 0 1 14.4 14.5"/>',
  'vol-mute': '<path d="M4.4 9.4 H7.4 L11.2 6 V18 L7.4 14.6 H4.4 Z"/><path d="M14.8 9.6 L18.8 13.6"/><path d="M18.8 9.6 L14.8 13.6"/>',
  smile: '<circle cx="12" cy="12" r="8.2"/><path d="M8.7 13.9 A4 4 0 0 0 15.3 13.9"/><path d="M9.4 9.6 h.01"/><path d="M14.6 9.6 h.01"/>',
  coffee: '<path d="M5 8.6 H15 V13.4 A3.6 3.6 0 0 1 11.4 17 H8.6 A3.6 3.6 0 0 1 5 13.4 Z"/><path d="M15 10 H17.2 A2.4 2.4 0 0 1 17.2 14.8 H15"/><path d="M8 5 V6.6"/><path d="M11.4 5 V6.6"/>',
  // v86：播放页互动栏 / 评论抽屉图标
  star: '<path d="M12 4.6 L14.3 9.2 L19.4 9.9 L15.7 13.5 L16.6 18.6 L12 16.2 L7.4 18.6 L8.3 13.5 L4.6 9.9 L9.7 9.2 Z"/>',
  'star-fill': '<path d="M12 4.6 L14.3 9.2 L19.4 9.9 L15.7 13.5 L16.6 18.6 L12 16.2 L7.4 18.6 L8.3 13.5 L4.6 9.9 L9.7 9.2 Z" fill="currentColor"/>',
  // v103：单集书签（只记这一集，不是整部剧）
  bookmark: '<path d="M6.6 4.8 H17.4 V19.4 L12 15.4 L6.6 19.4 Z"/>',
  'bookmark-fill': '<path d="M6.6 4.8 H17.4 V19.4 L12 15.4 L6.6 19.4 Z" fill="currentColor"/>',
  share: '<path d="M13.4 5.4 L19.6 11.4 L13.4 17.4 V14.1 C8.9 14.1 6.2 15.6 4.4 18.6 C4.7 12.9 7.6 9.1 13.4 8.7 Z"/>',
  ban: '<circle cx="12" cy="12" r="8.1"/><path d="M6.4 6.4 L17.6 17.6"/>',
  image: '<rect x="4" y="5.4" width="16" height="13.2" rx="2"/><circle cx="9" cy="10.2" r="1.4"/><path d="M5.2 17 L10.2 12.6 L13.4 15.4 L15.6 13.4 L18.8 16.4"/>',
  at: '<circle cx="12" cy="12" r="3.6"/><path d="M15.6 8.4 V13.6 A2.2 2.2 0 0 0 20 13.6 V12 A8 8 0 1 0 16.4 18.4"/>',
  danmaku: '<path d="M4.6 6.8 H19.4 V15.4 H10.6 L6.8 18.6 V15.4 H4.6 Z"/><path d="M8.2 10 H15.8"/><path d="M8.2 12.6 H13.4"/>'
};
function ico(name) {
  const d = ICO_PATHS[name] || '';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
}
function setIco(el, name) {
  if (!el) return;
  const t = (el.classList && el.classList.contains('ic')) ? el : (el.querySelector ? (el.querySelector('.ic[data-ico]') || el) : el);
  t.innerHTML = ico(name);
}
function hydrateIcons(root) {
  (root || document).querySelectorAll('.ic[data-ico]').forEach(el => { el.innerHTML = ico(el.dataset.ico); });
}
hydrateIcons();

// 启动兜底：脚本级错误显示成可见提示条，不再无声黑屏（最多提示 3 次，点击关闭）
let bootErrCount = 0;
function showBootError(msg) {
  if (bootErrCount >= 3) return;
  bootErrCount++;
  let bar = document.getElementById('bootErrBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'bootErrBar';
    bar.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;max-width:70%;background:rgba(26,28,31,.95);border:1px solid #3a3d42;border-radius:10px;padding:10px 14px;color:#e8e8e8;font-size:12px;cursor:pointer;';
    bar.title = '点击关闭';
    bar.addEventListener('click', () => bar.remove());
    (document.body || document.documentElement).appendChild(bar);
  }
  bar.textContent = '⚠ ' + msg + '（点我关闭）';
}
window.addEventListener('error', e => showBootError('页面脚本出错：' + ((e && e.message) || '未知')));
// 全局图片兜底：封面加载失败就地变占位块，不弹错误、不影响播放
window.addEventListener('error', e => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && !t.classList.contains('cover-ph')) {
    t.classList.add('cover-ph');
    t.removeAttribute('src');
  }
}, true);

// ---------- 设置 ----------
// v76：默认皮肤改为「浅色 + 经典红」
const DEFAULT_THEME = 'light', DEFAULT_ACCENT = '#e5484d';
const OLD_DEFAULT_THEME = 'dark', OLD_DEFAULT_ACCENT = '#ff8a3c';
const DEFAULTS = {
  zoom: 100, theme: DEFAULT_THEME, accent: DEFAULT_ACCENT,
  sidebarMode: 'show', startPage: 'recommend',
  seekSeconds: 5, holdSpeed: 2, skipIntro: 0, skipOutro: 0,
  volume: 100, muted: false, playSpeed: 1,
  prefetchCount: 2, idlePauseMin: 0, autoNextSeries: true,
  blurFill: false, fsWindow: true, dblClick: 'fullscreen',
  middleFs: false, wheelAction: 'episode',
  bossKey: '', opacity: 100, pauseOnMinimize: true, tray: true, closeBehavior: 'ask',
  swDecode: false, disableGpu: false, defaultHighest: true, proxy: 'none', proxyUrl: '',
  danmakuOn: true, resumeLast: true, downloadDir: ''
};
function S(key) { return store.settings[key] !== undefined ? store.settings[key] : DEFAULTS[key]; }
function saveSetting(key, val) {
  store.settings[key] = val;
  window.hg.dataSave(store);
  window.hg.notifySettings(store.settings);
  applySettings(key);
}

// 把 #rrggbb 主色拆成 rgba 浅底，换皮肤时按钮底色/选中底色跟着变（v76）
function accentSoft(hex, alpha) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}

function applySettings(changed) {
  const root = document.documentElement;
  document.body.classList.toggle('light', S('theme') === 'light');
  root.style.setProperty('--accent', S('accent'));
  const soft = accentSoft(S('accent'), .08);
  if (soft) {
    root.style.setProperty('--accent-soft', soft);
    root.style.setProperty('--accent-soft2', accentSoft(S('accent'), .12));
    root.style.setProperty('--accent-soft3', accentSoft(S('accent'), .06));
  }
  document.body.style.zoom = S('zoom') / 100;
  // 皮肤选中态
  $$('#swatches .swatch').forEach(el => el.classList.toggle('on', el.dataset.color === S('accent')));
  $('#themeDark').classList.toggle('on', S('theme') === 'dark');
  $('#themeLight').classList.toggle('on', S('theme') === 'light');
  $('#proxyCustomRow').style.display = S('proxy') === 'custom' ? 'flex' : 'none';
  if (changed === 'opacity') $('#opacityVal').textContent = S('opacity') + '%';
  // 标题栏快捷按钮：主题图标 + 置顶高亮
  const light = S('theme') === 'light';
  setIco($('#themeIcon'), light ? 'sun' : 'moon');
  $('#btnThemeQuick').title = light ? '切换为深色' : '切换为浅色';
  $('#btnPin').classList.toggle('on', !!S('alwaysOnTop'));
}

function initSettingsUI() {
  // 皮肤色板
  const presets = [
    ['经典红', '#e5484d'], ['海蓝', '#3b82f6'], ['青碧', '#14b8a6'], ['抹茶', '#22c55e'],
    ['紫罗兰', '#8b5cf6'], ['樱花粉', '#ec4899'], ['琥珀', '#ff8a3c'], ['墨灰', '#64748b']
  ];
  const box = $('#swatches');
  presets.forEach(([name, color]) => {
    const d = document.createElement('div');
    d.className = 'swatch';
    d.dataset.color = color;
    d.innerHTML = `<div class="chip" style="background:${color}22"><i style="background:${color}"></i><u style="background:${color}"></u></div>${name}`;
    d.addEventListener('click', () => saveSetting('accent', color));
    box.appendChild(d);
  });
  const custom = document.createElement('div');
  custom.className = 'swatch';
  custom.innerHTML = `<div class="chip" style="background:var(--card2)"><input type="color" id="customAccent" value="${S('accent')}"></div>自定义`;
  custom.querySelector('input').addEventListener('input', e => saveSetting('accent', e.target.value));
  box.appendChild(custom);

  // 控件初始值
  $('#setZoom').value = S('zoom'); $('#setSidebar').value = S('sidebarMode');
  $('#setStartPage').value = S('startPage'); $('#setSeek').value = S('seekSeconds');
  $('#setResumeLast').checked = S('resumeLast');
  $('#setHoldSpeed').value = S('holdSpeed'); $('#setSkipIntro').value = S('skipIntro');
  $('#setSkipOutro').value = S('skipOutro'); $('#setPrefetch').value = S('prefetchCount');
  $('#setIdlePause').value = S('idlePauseMin'); $('#setAutoNext').checked = S('autoNextSeries');
  $('#setBlurFill').checked = S('blurFill'); $('#setFsWindow').checked = S('fsWindow');
  $('#setDblClick').value = S('dblClick'); $('#setMiddleFs').checked = S('middleFs');
  $('#setWheel').value = S('wheelAction'); $('#setBossKey').value = S('bossKey');
  $('#setOpacity').value = S('opacity'); $('#setPauseMin').checked = S('pauseOnMinimize');
  $('#setTray').checked = S('tray'); $('#setClose').value = S('closeBehavior');
  $('#setSwDecode').checked = S('swDecode'); $('#setGpuSafe').checked = S('disableGpu'); $('#setHighest').checked = S('defaultHighest');
  $('#setProxy').value = S('proxy'); $('#setProxyUrl').value = S('proxyUrl');

  // 绑定
  $('#setZoom').addEventListener('change', e => saveSetting('zoom', +e.target.value));
  $('#themeDark').addEventListener('click', () => saveSetting('theme', 'dark'));
  $('#themeLight').addEventListener('click', () => saveSetting('theme', 'light'));
  // 标题栏快捷：主题一键切换
  $('#btnThemeQuick').addEventListener('click', () => saveSetting('theme', S('theme') === 'light' ? 'dark' : 'light'));
  // 标题栏快捷：窗口置顶
  $('#btnPin').addEventListener('click', async () => {
    const next = !S('alwaysOnTop');
    saveSetting('alwaysOnTop', next);
    await window.hg.win('setAlwaysOnTop', next);
  });
  // 标题栏：收藏入口与窗口控制
  $('#tbFav').addEventListener('click', () => showPage('favorites'));
  $('#tbMin').addEventListener('click', () => window.hg.win('minimize'));
  $('#tbMax').addEventListener('click', () => window.hg.win('maximize-or-restore'));
  $('#tbClose').addEventListener('click', () => window.hg.win('close'));
  $('#titlebar').addEventListener('dblclick', e => { if (!e.target.closest('.tb-btn')) window.hg.win('maximize-or-restore'); });
  // 打赏作者弹窗
  $('#btnDonate').addEventListener('click', () => { $('#donateModal').style.display = 'flex'; });
  $('#donateClose').addEventListener('click', () => { $('#donateModal').style.display = 'none'; });
  $('#donateModal').addEventListener('click', e => { if (e.target === $('#donateModal')) $('#donateModal').style.display = 'none'; });
  // v95：分享弹窗（文案带剧集链接）
  bindShareModal();
  // 账号：内嵌官方网页扫码登录
  $('#sideAccount').addEventListener('click', () => { showPage('settings'); $('#sec-account').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  // v66：拉起登录窗统一走这里——主进程打不开会返回 ok:false 或推提示，别让点了没反应
  window.hg.onToast(t => showToast(t));
  $('#btnAccLogin').addEventListener('click', () => { openLoginWindow('正在打开官方登录页，扫码后自动完成登录'); });
  // v93：手机号验证码登录（按红果 App 的方式登录）
  if ($('#btnAccSms')) $('#btnAccSms').addEventListener('click', () => { openSmsWindow('正在打开手机号登录窗…'); });
  $('#btnAccLogout').addEventListener('click', async () => {
    await window.hg.accountLogout();
    refreshAccountUI({ loggedIn: false });
    showToast('已退出登录');
  });
  window.hg.onAccount(st => {
    refreshAccountUI(st);
    // 登录成功后自动同步一次云端记录（静默，失败不打扰）
    if (st && st.loggedIn) {
      setTimeout(() => cloudPull({ silent: true }).catch(() => {}), 800);
      // v48：播放页因「登录过期」停在提示条或标清兜底时，扫码成功后自动重试高清
      const pe = $('#playErrorBar'), sd = $('#sdBar');
      const needLogin = (pe && pe.style.display !== 'none' && /登录/.test(($('#peReason') || {}).textContent || ''))
        || (sd && sd.style.display !== 'none' && /登录/.test(($('#sdText') || {}).textContent || ''));
      if (needLogin && $('#page-play').classList.contains('active') && currentSeries && currentEps[currentEpIdx]) {
        showToast('登录成功，正在重新加载高清…');
        hidePlayError();
        setTimeout(() => playEpisode(currentEpIdx, { forceHD: true }), 600);
      }
    }
  });
  refreshAccountUI();
  // 启动时已登录则延迟自动同步（随机 8~20 秒错开启动高峰）
  setTimeout(async () => {
    try {
      const st = await window.hg.accountStatus();
      if (st && st.loggedIn) await cloudPull({ silent: true });
    } catch (e) { /* 静默降级 */ }
  }, 2500 + Math.floor(Math.random() * 2500)); // v44：启动同步提前到 2.5~5 秒（原来 8~20 秒）
  // 云端同步：拉取 / 推送
  $('#btnCloudPull').addEventListener('click', cloudPull);
  $('#btnCloudPush').addEventListener('click', cloudPush);
  // 联系作者：复制到剪贴板
  $$('.dc-copy').forEach(el => el.addEventListener('click', () => {
    if (window.hg.copyText) window.hg.copyText(el.dataset.copy);
    else navigator.clipboard.writeText(el.dataset.copy).catch(() => {});
    const old = el.textContent;
    el.textContent = '已复制';
    setTimeout(() => { el.textContent = old; }, 1200);
  }));
  $('#setSidebar').addEventListener('change', e => {
    saveSetting('sidebarMode', e.target.value);
    // 切到「一直显示」时展开侧栏；自动隐藏模式交给播放页逻辑
    if (S('sidebarMode') === 'show') sideCollapse(false);
  });
  $('#setStartPage').addEventListener('change', e => saveSetting('startPage', e.target.value));
  $('#setResumeLast').addEventListener('change', e => saveSetting('resumeLast', e.target.checked));
  $('#setSeek').addEventListener('change', e => saveSetting('seekSeconds', +e.target.value));
  $('#setHoldSpeed').addEventListener('change', e => saveSetting('holdSpeed', +e.target.value));
  $('#setSkipIntro').addEventListener('change', e => saveSetting('skipIntro', +e.target.value));
  $('#setSkipOutro').addEventListener('change', e => saveSetting('skipOutro', +e.target.value));
  $('#setPrefetch').addEventListener('change', e => saveSetting('prefetchCount', Math.min(5, Math.max(0, +e.target.value || 0))));
  $('#setIdlePause').addEventListener('change', e => saveSetting('idlePauseMin', Math.max(0, +e.target.value || 0)));
  $('#setAutoNext').addEventListener('change', e => saveSetting('autoNextSeries', e.target.checked));
  $('#setBlurFill').addEventListener('change', e => saveSetting('blurFill', e.target.checked));
  $('#setFsWindow').addEventListener('change', e => saveSetting('fsWindow', e.target.checked));
  $('#setDblClick').addEventListener('change', e => saveSetting('dblClick', e.target.value));
  $('#setMiddleFs').addEventListener('change', e => saveSetting('middleFs', e.target.checked));
  $('#setWheel').addEventListener('change', e => saveSetting('wheelAction', e.target.value));
  $('#setBossKey').addEventListener('change', e => saveSetting('bossKey', e.target.value));
  $('#setOpacity').addEventListener('input', e => saveSetting('opacity', +e.target.value));
  $('#setPauseMin').addEventListener('change', e => saveSetting('pauseOnMinimize', e.target.checked));
  $('#setTray').addEventListener('change', e => saveSetting('tray', e.target.checked));
  $('#setClose').addEventListener('change', e => saveSetting('closeBehavior', e.target.value));
  $('#setSwDecode').addEventListener('change', e => {
    saveSetting('swDecode', e.target.checked);
    if (e.target.checked && confirm('软件解码需要重启应用生效，现在重启吗？')) window.hg.win('relaunch');
  });
  $('#setGpuSafe').addEventListener('change', e => {
    saveSetting('disableGpu', e.target.checked);
    if (confirm('兼容显示需要重启应用生效，现在重启吗？')) window.hg.win('relaunch');
  });
  $('#setHighest').addEventListener('change', e => saveSetting('defaultHighest', e.target.checked));
  $('#setProxy').addEventListener('change', e => saveSetting('proxy', e.target.value));
  $('#setProxyUrl').addEventListener('change', e => saveSetting('proxyUrl', e.target.value.trim()));

  // 左侧导航滚动定位
  $$('#setNav div').forEach(el => el.addEventListener('click', () => {
    $$('#setNav div').forEach(x => x.classList.remove('active'));
    el.classList.add('active');
    $('#sec-' + el.dataset.sec).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  // 滚动高亮导航：rAF 节流，滚动再密也只按帧计算
  let setScrollRaf = 0;
  $('#setBody').addEventListener('scroll', () => {
    if (setScrollRaf) return;
    setScrollRaf = requestAnimationFrame(() => {
      setScrollRaf = 0;
      let cur = 'about';
      $$('#setBody .set-sec').forEach(sec => { if (sec.getBoundingClientRect().top < 200) cur = sec.id.replace('sec-', ''); });
      $$('#setNav div').forEach(x => x.classList.toggle('active', x.dataset.sec === cur));
    });
  });

  // 数据与缓存（v48：存储位置可更换）
  const loadDataDirInfo = async () => {
    try {
      const info = await window.hg.win('dataDirInfo');
      if (!info) return;
      $('#dataPath').textContent = info.dir;
      $('#dataPath').title = info.dir;
      $('#btnResetData').style.display = info.isDefault ? 'none' : 'inline-block';
    } catch (_) {}
  };
  loadDataDirInfo();
  // v80：下载保存位置
  refreshDlDirUI();
  $('#btnDlDirSet').addEventListener('click', chooseDownloadDir);
  $('#btnDlDirReset').addEventListener('click', resetDownloadDir);
  $('#btnMoveData').addEventListener('click', async () => {
    const dir = await window.hg.win('pickDataDir');
    if (!dir) return;
    if (!confirm('把观看记录、收藏、设置和登录状态搬到：\n' + dir + '\n\n搬完软件会自动重启，原位置的数据也会留着。要继续吗？')) return;
    $('#btnMoveData').disabled = true; $('#btnMoveData').textContent = '正在搬…';
    const res = await window.hg.win('applyDataDir', dir);
    if (!res || !res.ok) {
      $('#btnMoveData').disabled = false; $('#btnMoveData').textContent = '更换位置';
      showToast((res && res.msg) || '更换位置失败');
    } else {
      showToast('已搬到新位置，正在重启…');
    }
  });
  $('#btnResetData').addEventListener('click', async () => {
    if (!confirm('把数据搬回默认位置（C 盘用户目录）并重启软件？')) return;
    $('#btnResetData').disabled = true; $('#btnResetData').textContent = '正在搬…';
    const res = await window.hg.win('resetDataDir');
    if (!res || !res.ok) {
      $('#btnResetData').disabled = false; $('#btnResetData').textContent = '恢复默认';
      showToast((res && res.msg) || '恢复默认失败');
    } else {
      showToast('已恢复默认位置，正在重启…');
    }
  });
  const refreshCache = () => window.hg.win('cacheSize').then(n => $('#cacheInfo').textContent = '封面缓存共 ' + (n / 1024 / 1024).toFixed(1) + ' MB');
  refreshCache();
  $('#btnClearCache').addEventListener('click', async () => { await window.hg.win('clearCache'); refreshCache(); });
  // v88：不感兴趣的剧——显示屏蔽数量，支持一键全部恢复
  renderNotInterestedRow();
  $('#btnClearNotInterested').addEventListener('click', clearAllNotInterested);

  // 主进程同步（关闭按钮记住选择等）
  window.hg.onSettingsSync(s => { store.settings = s || store.settings; initSettingsValues(); applySettings(); });
  bindUpdateUI();
}
function initSettingsValues() {
  $('#setZoom').value = S('zoom'); $('#setSidebar').value = S('sidebarMode');
  $('#setStartPage').value = S('startPage'); $('#setSeek').value = S('seekSeconds');
  $('#setResumeLast').checked = S('resumeLast');
  $('#setHoldSpeed').value = S('holdSpeed'); $('#setSkipIntro').value = S('skipIntro');
  $('#setSkipOutro').value = S('skipOutro'); $('#setPrefetch').value = S('prefetchCount');
  $('#setIdlePause').value = S('idlePauseMin'); $('#setAutoNext').checked = S('autoNextSeries');
  $('#setBlurFill').checked = S('blurFill'); $('#setFsWindow').checked = S('fsWindow');
  $('#setDblClick').value = S('dblClick'); $('#setMiddleFs').checked = S('middleFs');
  $('#setWheel').value = S('wheelAction'); $('#setBossKey').value = S('bossKey');
  $('#setOpacity').value = S('opacity'); $('#setPauseMin').checked = S('pauseOnMinimize');
  $('#setTray').checked = S('tray'); $('#setClose').value = S('closeBehavior');
  $('#setSwDecode').checked = S('swDecode'); $('#setGpuSafe').checked = S('disableGpu'); $('#setHighest').checked = S('defaultHighest');
  $('#setProxy').value = S('proxy'); $('#setProxyUrl').value = S('proxyUrl');
}

// ---------- v54：自动更新 ----------
// v81：发现新版本先在后台悄悄下载（不打扰看剧），下好再弹窗，点一下「立刻更新」几秒装好重新打开；
// 下载失败才弹重试窗。设置页版本号下方同步显示后台下载进度/已下好提示。
let updBusy = false, updShown = false, updShownVer = null;
let updMode = '', updInfo = null, updMsg = '';
function updSizeTxt(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
// v78：下载速度文字（KB/s 或 MB/s）
function updSpeedTxt(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB/s' : Math.max(1, Math.round(n / 1024)) + ' KB/s'; }
// v81：设置页版本号旁的小字提示（后台下载进度 / 已下好 / 下载失败）
function setVerHint(text) {
  const el = $('#verHint');
  if (!el) return;
  el.textContent = text || '';
  el.style.display = text ? '' : 'none';
}
// v68：更新说明是 Markdown，弹窗里按标题/条目/加粗/代码简单排版，不再露出 ### 和反引号
function setUpdNotes(el, text) {
  el.textContent = '';
  if (!text) { el.textContent = '修复了一些问题，建议更新到最新版本。'; return; }
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    let line = raw.trim();
    if (!line) { const gap = document.createElement('div'); gap.style.height = '6px'; el.appendChild(gap); continue; }
    const head = /^#+\s*/.test(line);
    const bullet = /^[-*]\s+/.test(line);
    if (head) line = line.replace(/^#+\s*/, '');
    else if (bullet) line = line.replace(/^[-*]\s+/, '');
    line = line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
    const row = document.createElement('div');
    if (head) row.style.cssText = 'color:var(--text); font-weight:600; margin:8px 0 2px;';
    else if (bullet) row.style.cssText = 'padding-left:12px; text-indent:-12px;';
    row.textContent = (bullet ? '· ' : '') + line;
    el.appendChild(row);
  }
}
// v81：按模式打开弹窗（downloading 下载中 / ready 已下好可安装 / failed 下载失败）
function openUpdModal(info, mode, msg) {
  updMode = mode || 'ready';
  updMsg = msg || '';
  showUpdModal(info);
}
function showUpdModal(info) {
  if (!info) return;
  let mode = updMode || 'ready';
  // v85：后台其实还在下载（例如重复点了重试），不要把「正在下载中」当成下载失败展示
  if (mode === 'failed' && /正在下载中/.test(updMsg || '')) mode = 'downloading';
  updShown = true;
  updShownVer = info.version;
  updInfo = info;
  $('#updVer').textContent = 'v' + info.version;
  setUpdNotes($('#updNotes'), (info.notes || '').trim());
  $('#updNotes').style.display = 'block';
  $('#updManual').style.display = 'none';
  $('#updProgWrap').style.display = 'none';
  $('#updProgBar').style.width = '0%';
  $('#updProgTxt').textContent = '';
  $('#updGo').disabled = false;
  if (mode === 'downloading') {
    $('#updSub').textContent = '正在后台下载新版本，下好会提示你，不影响看剧';
    $('#updProgWrap').style.display = 'block';
    $('#updProgTxt').textContent = '正在下载新版本…';
    $('#updGo').style.display = 'none';
    $('#updLater').textContent = '关闭';
  } else if (mode === 'failed') {
    $('#updSub').textContent = '新版本已经找到了，但自动下载没成功，可以重试一次';
    $('#updProgWrap').style.display = 'block';
    $('#updProgTxt').textContent = '下载失败：' + (updMsg || '网络错误') + '，请稍后重试';
    $('#updGo').textContent = '重试下载';
    $('#updGo').style.display = '';
    $('#updLater').textContent = '关闭';
    $('#updManual').style.display = 'block';
  } else {
    $('#updSub').textContent = '已经下载好了，点「立刻更新」马上装好并重新打开';
    $('#updGo').textContent = '立刻更新';
    $('#updGo').style.display = '';
    $('#updLater').textContent = '稍后';
  }
  $('#updLater').style.display = '';
  $('#updClose').style.display = '';
  $('#updModal').style.display = 'flex';
}
function hideUpdModal() { $('#updModal').style.display = 'none'; updShown = false; updShownVer = null; }
function bindUpdateUI() {
  $('#btnCheckUpdate').addEventListener('click', async () => {
    const btn = $('#btnCheckUpdate');
    if (btn.dataset.busy) return;
    btn.dataset.busy = '1'; btn.textContent = '检查中…';
    let r = null;
    try { r = await window.hg.updCheck(); } catch (e) { r = { ok: false }; }
    btn.textContent = '检查更新'; delete btn.dataset.busy;
    if (!r || !r.ok) { showToast((r && r.msg) || '检查更新失败，请检查网络后重试'); return; }
    if (!r.hasUpdate) { setVerHint(''); showToast('当前已是最新版本 v' + r.current); return; }
    // v81：手动检查到新版本 → 弹窗里显示下载进度；已经下好就直接让点「立刻更新」
    let st = null;
    try { st = await window.hg.updState(); } catch (e) { st = null; }
    const info = (st && st.info) || r.info;
    if (st && st.phase === 'ready') openUpdModal(info, 'ready');
    else if (st && st.phase === 'failed') openUpdModal(info, 'failed', st.msg || '');
    else openUpdModal(info, 'downloading');
  });
  const skip = () => {
    if (updBusy) return;
    // v81：后台下载中只是收起弹窗，不打断下载（下好还会再提示）；已下好/下载失败才记下「稍后」
    if (updMode === 'downloading') { hideUpdModal(); return; }
    window.hg.updSkip();
    setVerHint('');
    hideUpdModal();
  };
  $('#updManualLink').addEventListener('click', e => { e.preventDefault(); window.hg.updOpenPage(); });
  $('#updLater').addEventListener('click', skip);
  $('#updClose').addEventListener('click', skip);
  $('#updGo').addEventListener('click', async () => {
    if (updBusy) return;
    updBusy = true;
    $('#updGo').disabled = true;
    $('#updLater').style.display = 'none';
    $('#updClose').style.display = 'none';
    $('#updManual').style.display = 'none'; // v69：重试下载时先收起上次失败留下的手动下载入口
    if (updMode === 'ready') {
      // v81：已经下好了，点一下直接装，几秒就重新打开
      $('#updGo').textContent = '正在更新…';
      $('#updProgWrap').style.display = 'block';
      $('#updProgBar').style.width = '100%';
      $('#updProgTxt').textContent = '正在安装，软件会自动重新打开…';
      let r2 = null;
      try { r2 = await window.hg.updInstall(); } catch (e) { r2 = { ok: false, msg: (e && e.message) || '' }; }
      if (!r2 || !r2.ok) {
        updBusy = false;
        $('#updGo').disabled = false; $('#updGo').textContent = '重试更新';
        $('#updLater').style.display = ''; $('#updLater').textContent = '关闭';
        $('#updClose').style.display = '';
        $('#updProgTxt').textContent = '安装失败：' + ((r2 && r2.msg) || '未知错误');
      }
      return;
    }
    $('#updGo').textContent = '下载中…';
    $('#updProgWrap').style.display = 'block';
    $('#updProgBar').style.width = '0%';
    $('#updProgTxt').textContent = '正在下载新版本…';
    let r = null;
    try { r = await window.hg.updDownload(); } catch (e) { r = { ok: false, msg: (e && e.message) || '' }; }
    if (!r || !r.ok) {
      updBusy = false;
      // v85：下载仍在后台进行时，切回「下载中」状态继续等，不误报下载失败
      if (r && (r.busy || /正在下载中/.test(r.msg || '')) && updInfo) {
        openUpdModal(updInfo, 'downloading');
        return;
      }
      updMode = 'failed';
      $('#updGo').disabled = false; $('#updGo').textContent = '重试下载';
      $('#updLater').style.display = ''; $('#updLater').textContent = '关闭';
      $('#updClose').style.display = '';
      $('#updProgTxt').textContent = '下载失败：' + ((r && r.msg) || '网络错误') + '，请稍后重试';
      $('#updManual').style.display = 'block';
      return;
    }
    // v81：下载完不直接重启，切到「已下载好」，让用户点一下立刻更新
    updBusy = false;
    if (updInfo) openUpdModal(updInfo, 'ready');
  });
  // v81：主进程推送更新阶段——后台下载不打扰；下好弹窗让点「立刻更新」；失败才弹重试窗
  window.hg.onUpdPhase(st => {
    if (!st || !st.info) return;
    const info = st.info;
    updInfo = info;
    // v72：下载中又查到更新的版本，只把弹窗上的版本号改成最新的
    if (updBusy) { const el = $('#updVer'); if (el) el.textContent = 'v' + info.version; return; }
    if (st.phase === 'downloading') {
      setVerHint('正在后台下载新版本 v' + info.version + '…');
      if (updShown && updShownVer === info.version && updMode === 'downloading') {
        $('#updProgWrap').style.display = 'block';
        $('#updGo').style.display = 'none';
        $('#updLater').textContent = '关闭';
      }
      return;
    }
    if (st.phase === 'ready') {
      setVerHint('新版本 v' + info.version + ' 已下载好，重启即可更新');
      if (!updShown || updShownVer !== info.version) openUpdModal(info, 'ready');
      else if (updMode !== 'ready') openUpdModal(info, 'ready');
      return;
    }
    if (st.phase === 'failed') {
      setVerHint('新版本 v' + info.version + ' 下载失败，可在设置里重试');
      if (!updShown || updShownVer !== info.version) openUpdModal(info, 'failed', st.msg || '');
    }
  });
  window.hg.onUpdProgress(p => {
    if (!p) return;
    const pct = Math.max(0, Math.min(100, p.pct || 0));
    $('#updProgBar').style.width = pct + '%';
    if (!p.done) {
      const ver = updInfo ? (' v' + updInfo.version) : '';
      setVerHint('正在后台下载新版本' + ver + ' ' + pct + '%');
    }
    if (p.done) return;
    const sp = (p.speed > 0) ? (' · ' + updSpeedTxt(p.speed)) : '';
    $('#updProgTxt').textContent = p.total
      ? ('正在下载 ' + pct + '%（' + updSizeTxt(p.got || 0) + ' / ' + updSizeTxt(p.total) + sp + '）')
      : ('正在下载 ' + pct + '%' + sp);
  });
  // 页面加载完补查一次：主进程可能已经下好新版本，别错过
  const pullUpdInfo = () => window.hg.updState().then(st => {
    if (!st || !st.info) { if (!updBusy && !updShown) setVerHint(''); return; }
    const info = st.info;
    updInfo = info;
    if (updBusy) return;
    if (st.phase === 'ready') {
      setVerHint('新版本 v' + info.version + ' 已下载好，重启即可更新');
      if (!updShown || updShownVer !== info.version) openUpdModal(info, 'ready');
    } else if (st.phase === 'failed') {
      setVerHint('新版本 v' + info.version + ' 下载失败，可在设置里重试');
      if (!updShown || updShownVer !== info.version) openUpdModal(info, 'failed', st.msg || '');
    } else {
      setVerHint('正在后台下载新版本 v' + info.version + '…');
    }
  }).catch(() => {});
  pullUpdInfo();
  // v58：每次切回窗口再兜底问一次主进程有没有待更新的版本（防止推送那一下刚好没收到）
  window.addEventListener('focus', pullUpdInfo);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pullUpdInfo(); });
}

async function init() {
  try { store = await window.hg.dataGet(); }
  catch (e) { showBootError('本地数据读取失败，先用默认设置启动：' + (e.message || e)); }
  if (!store.history) store.history = {};
  if (!store.favorites) store.favorites = {};
  if (!store.epMarks) store.epMarks = {}; // v103：单集书签（只存本机，不同步红果账号）
  if (!store.settings) store.settings = {};
  // v104：侧栏默认改为「一直显示」；老设置里还停在「自动隐藏」的一并放开，之后想收起点顶部「«」手动收
  if (store.settings.sidebarMode === 'auto') {
    delete store.settings.sidebarMode;
    try { window.hg.dataSave(store); } catch (_) {}
  }
  // v76：默认皮肤改成「浅色 + 经典红」；老用户没自己改过配色的（还停在旧的深色 + 琥珀）自动换到新默认
  if (!store.skinV2) {
    const st = store.settings;
    const untouched = (st.theme === undefined || st.theme === OLD_DEFAULT_THEME) && (st.accent === undefined || st.accent === OLD_DEFAULT_ACCENT);
    if (untouched) { st.theme = DEFAULT_THEME; st.accent = DEFAULT_ACCENT; }
    store.skinV2 = true;
    try { window.hg.dataSave(store); } catch (_) {}
  }
  if (!store.reservations) store.reservations = {};
  if (!store.reservationsRemoved) store.reservationsRemoved = {};
  if (!store.messages) store.messages = [];
  updateFollowBadge();
  updateMsgBadge();
  // v41：推荐页「加载更多」按钮 + 滚动到底自动加载下一页
  const recMoreBtn = $('#recMore');
  if (recMoreBtn) recMoreBtn.addEventListener('click', () => loadMoreDiscover());
  const recPage = $('#page-recommend');
  if (recPage) recPage.addEventListener('scroll', () => {
    if (!recHasMore || recLoading) return;
    if (recPage.scrollTop + recPage.clientHeight >= recPage.scrollHeight - 300) loadMoreDiscover();
  });
  // 上新消息：启动后检查一次，之后每 30 分钟检查预约上线/追剧更新
  setTimeout(() => checkUpdates().catch(() => {}), 8000);
  setInterval(() => checkUpdates().catch(() => {}), 30 * 60 * 1000);
  const discoverP = loadDiscover();
  renderFav();
  bindSidebar();
  bindSearch();
  bindPlay();
  bindFsClock();
  initSettingsUI();
  initHevcUI();
  applySettings();
  // 启动时恢复窗口置顶状态
  if (S('alwaysOnTop')) window.hg.win('setAlwaysOnTop', true);
  // v62：启动默认接着上次没看完的那一集播；没得续播时，按「启动后打开」进页面（推荐页会自动起播推荐第一个）
  const sp = S('startPage');
  const resumeT = S('resumeLast') ? findResumeTarget() : null;
  if (resumeT) resumeOnStart(resumeT, discoverP).catch(() => autoPlayRecommend(discoverP));
  else if (sp && sp !== 'recommend') showPage(sp);
  else autoPlayRecommend(discoverP);
  // 主进程暂停/恢复事件（最小化、老板键、关闭到托盘）
  window.hg.onPause(() => $('#video').pause());
  window.hg.onResume(() => { const v = $('#video'); if ($('#page-play').classList.contains('active') && v.src) v.play().catch(() => {}); });
}

// ---------- v62：启动续播 ----------
// 从观看历史里挑「上次没看完」的那一集：按最后观看时间从新到旧找。
// 一集看到九成以上算这集看完——还有下一集就接下一集；整部都看完的，就看再上一条历史。
function findResumeTarget() {
  const hist = store.history || {};
  const list = Object.keys(hist).map(k => hist[k]).filter(h => h && h.seriesId).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  for (const h of list) {
    const epIdx = Math.max(0, h.epIdx || 0);
    const dur = +h.duration || 0;
    const pg = +h.progress || 0;
    const watchedEnd = dur > 0 && pg >= dur * 0.92; // 这集基本看到头了
    if (!watchedEnd) return { seriesId: h.seriesId, epIdx, progress: pg, title: h.title || '' };
    if (!h.epCount || epIdx + 1 < h.epCount) return { seriesId: h.seriesId, epIdx: epIdx + 1, progress: 0, title: h.title || '' };
  }
  return null;
}

async function resumeOnStart(t, discoverP) {
  const ok = await playFromCard(t.seriesId, { epIdx: t.epIdx });
  if (!ok) { autoPlayRecommend(discoverP); return; } // 续播的那部打不开（下架/接口失败）→ 退回原来的推荐起播
  const ep = currentEps[t.epIdx];
  const m = ep && String(ep.title || '').match(/第\s*\d+\s*集/);
  showToast('接着上次没看完的《' + (t.title || currentSeries.title || '') + '》' + (m ? m[0] : '第 ' + (t.epIdx + 1) + ' 集') + '继续播');
}

// 启动自动起播推荐第一个（失败自动重试，不再静默放弃）
async function autoPlayRecommend(discoverP) {
  let opened = false;
  for (let i = 0; i < 3; i++) {
    try {
      if (!opened) {
        const items = (i === 0 && discoverP) ? await discoverP : await loadDiscover();
        if (!items || !items.length) throw new Error('recommend-empty');
        await openDetail(items[0].id);
        recIdx = 0; // v40：启动自动起播的就是推荐第 1 部，滚轮从这里往下切剧
        opened = true;
      }
      await playEpisode(0, { autoStart: true });
      return;
    } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
  }
}

// ---------- 侧边栏导航 ----------
// 收起/展开侧栏（收起 = 窄图标条），并同步顶部切换按钮图标
function sideCollapse(c) {
  $('#sidebar').classList.toggle('collapsed', c);
  const ic = $('#sideToggleIcon');
  if (ic) setIco(ic, c ? 'chev-right' : 'chev-left');
}
function bindSidebar() {
  $$('.side-item').forEach(el => {
    el.addEventListener('click', () => {
      const page = el.dataset.page;
      if (!page) return;
      showPage(page);
    });
  });
  // 顶部收起/展开按钮
  $('#sideToggle').addEventListener('click', () => sideCollapse(!$('#sidebar').classList.contains('collapsed')));
  // 点继续播放浮窗：回到播放页接着上次那集（v40：直接回播放页起播，不再先跳一下详情页）
  $('#miniResume').addEventListener('click', async () => {
    $('#miniResume').style.display = 'none';
    if (!miniInfo) return;
    const info = miniInfo;
    playFromCard(info.seriesId, { epIdx: info.epIdx, feedIdx: info.recIdx >= 0 ? info.recIdx : undefined });
  });
}
let prevPage = null;
function showPage(name) {
  $$('.side-item').forEach(el => el.classList.toggle('active', el.dataset.page === name));
  $$('.page').forEach(p => p.classList.remove('active'));
  $('#page-' + name).classList.add('active');
  if (name === 'follow') { followTab = 'online'; renderFollow(); } // v53：每次进追更页默认看已上线
  if (name === 'msg') renderMsg();
  if (name === 'settings') renderNotInterestedRow(); // v88：进设置页刷新「不感兴趣的剧」
  if (name === 'favorites') renderFav();
  if (name === 'download') { refreshDlDirUI(); refreshDlList(); }
  // 各页面数据按需加载
  if (name === 'rank' && !rankState.loaded) loadRank();
  if (name === 'new' && !newState.loaded) loadNew();
  if (name === 'category' && !catState.loaded) loadCategory();
  if (name === 'search') loadHotSearch();
  if (name !== 'play') {
    const dmi = $('#dmInput'); if (dmi && document.activeElement === dmi) dmi.blur(); // v63：离开播放页先让弹幕输入框失焦
    closeDmEmoji(); // v64：离开播放页收起表情面板
    if (typeof closeComments === 'function') closeComments(); // v86：离开播放页顺手收起评论抽屉
    const v = $('#video');
    if (pipActive) {
      // 小窗已在播，保持继续播
    } else if (v.src && !v.paused && enterPip()) {
      // 正在播 → 转入右下角小窗继续播，不暂停
    } else {
      v.pause();
      if (prevPage === 'play') sideCollapse(false); // 离开播放页时恢复侧栏
      clearTimeout(hideTimer); // 取消未触发的自动隐藏
      showMiniResume(); // 右下角「继续播放」浮窗
    }
  } else {
    exitPip(); // 回到播放页：小窗视频放回原位
    if (S('sidebarMode') === 'auto') {
      // 播放页默认收起成窄图标条，悬停窄条或点「»」展开
      sideCollapse(true);
    }
    clearTimeout(hideTimer);
    $('#miniResume').style.display = 'none';
  }
  prevPage = name;
  if (typeof syncFsClock === 'function') syncFsClock(); // v50：全屏时钟只在播放页显示
}
// ---------- 画中画小窗：离开播放页右下角继续播，可拖动、可回到播放页 ----------
let pipActive = false;
function enterPip() {
  const v = $('#video');
  if (pipActive || !v.src || v.paused || v.ended) return false;
  $('#pipSlot').appendChild(v);
  v.classList.remove('portrait', 'landscape');
  v.classList.add('pip-video');
  $('#pipTitle').textContent = (currentSeries && currentSeries.title ? currentSeries.title : '') +
    (currentEps[currentEpIdx] ? ' · ' + (currentEps[currentEpIdx].title || ('第' + (currentEpIdx + 1) + '集')) : '');
  $('#miniPip').style.display = 'block';
  const pt = $('#pipToggle');
  if (pt) setIco(pt, v.paused ? 'play' : 'pause');
  pipActive = true;
  return true;
}
function exitPip() {
  if (!pipActive) return;
  pipActive = false;
  $('#miniPip').style.display = 'none';
  const v = $('#video');
  v.classList.remove('pip-video');
  // v40：放回播放页时按当前画面方向恢复尺寸类（小窗期间可能换过集/自动连播）
  const portrait = v.videoHeight > v.videoWidth;
  v.classList.toggle('portrait', portrait);
  v.classList.toggle('landscape', !portrait);
  $('#videoWrap').insertBefore(v, $('#danmakuLayer'));
}
// 小窗拖动：按住顶栏移动，限制在窗口内
(function bindPipDrag() {
  const bar = $('#pipBar'), box = $('#miniPip');
  let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false;
  bar.addEventListener('mousedown', e => {
    if (e.target.closest('.pip-btn')) return;
    dragging = true;
    sx = e.clientX; sy = e.clientY;
    const r = box.getBoundingClientRect();
    ox = r.left; oy = r.top;
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!dragging) return;
    const w = box.offsetWidth, h = box.offsetHeight;
    const nx = Math.min(Math.max(ox + e.clientX - sx, 0), window.innerWidth - w);
    const ny = Math.min(Math.max(oy + e.clientY - sy, 0), window.innerHeight - h);
    box.style.left = nx + 'px'; box.style.top = ny + 'px';
    box.style.right = 'auto'; box.style.bottom = 'auto';
  });
  window.addEventListener('mouseup', () => { dragging = false; });
})();
$('#pipToggle').addEventListener('click', e => {
  e.stopPropagation();
  const v = $('#video');
  if (v.paused) v.play().catch(() => {}); else v.pause();
  setIco($('#pipToggle'), v.paused ? 'play' : 'pause');
});
$('#pipSlot').addEventListener('click', () => { // 点小窗画面也能暂停/继续
  const v = $('#video');
  if (v.paused) v.play().catch(() => {}); else v.pause();
  setIco($('#pipToggle'), v.paused ? 'play' : 'pause');
});
$('#pipBack').addEventListener('click', () => showPage('play'));
$('#pipClose').addEventListener('click', () => {
  const v = $('#video');
  v.pause();
  exitPip();
  showMiniResume(); // 关掉小窗后给「继续播放」提示，方便回来
});
// 右下角继续播放：离开播放页时若正在追剧就显示，点击回到播放页接着看
let miniInfo = null;
function showMiniResume() {
  const el = $('#miniResume');
  if (!currentSeries || currentEpIdx < 0 || currentEpIdx >= currentEps.length) { el.style.display = 'none'; return; }
  miniInfo = { seriesId: currentSeries.id, epIdx: currentEpIdx, recIdx };
  el.querySelector('img').src = coverSrc(currentSeries.cover);
  el.querySelector('.mr-title').textContent = currentSeries.title || '';
  const h = store.history[currentSeries.id] || {};
  const fmt = s => { s = Math.floor(s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  el.querySelector('.mr-sub').textContent = '第' + (currentEpIdx + 1) + '集' + (h.progress > 1 ? ' · 看到 ' + fmt(h.progress) : '');
  el.style.display = 'flex';
}

// ---------- 下载：播放页下载本集 + 下载页任务列表 ----------
// v80：每部剧一个剧名文件夹；失败置顶 + 醒目提示 + 可重试；删除可选「只删记录」或「连文件一起删」；下载位置可改
const dlTasks = new Map(); // id -> task（主进程推送 + dlList 拉取）
let dlFilter = 'all'; // all / error / active / done
let dlDirInfo = { dir: '', defaultDir: '' };
let dlDelTarget = null;

function dlStatusText(t) {
  if (t.status === 'queued') return '排队中';
  if (t.status === 'downloading') return (t.pct || 0) > 0 ? '下载中 ' + t.pct + '%' : '下载中…';
  if (t.status === 'done') return '已完成';
  if (t.status === 'error') return '下载失败';
  return '已取消';
}
function dlStatusRank(s) { return s === 'error' ? 0 : s === 'downloading' ? 1 : s === 'queued' ? 2 : s === 'done' ? 3 : 4; }
function dlSorted() {
  const list = [...dlTasks.values()];
  list.sort((a, b) => {
    const ra = dlStatusRank(a.status), rb = dlStatusRank(b.status);
    if (ra !== rb) return ra - rb;
    return (b.seq || 0) - (a.seq || 0);
  });
  return list;
}
function dlCounts(list) {
  const c = { all: list.length, error: 0, active: 0, done: 0 };
  list.forEach(t => { if (t.status === 'error') c.error++; else if (t.status === 'downloading' || t.status === 'queued') c.active++; else if (t.status === 'done') c.done++; });
  return c;
}
function renderDl() {
  const box = $('#dlList');
  const all = dlSorted();
  const c = dlCounts(all);
  const sum = $('#dlSummary');
  if (all.length) {
    sum.style.display = 'block';
    sum.innerHTML = `<span class="dl-sum-big">共 ${c.all} 集</span><span>已完成 ${c.done}</span><span>下载中 ${c.active}</span>` +
      (c.error ? `<span class="dl-sum-err">下载失败 ${c.error}</span>` : '');
  } else { sum.style.display = 'none'; sum.innerHTML = ''; }
  // 失败提示条：有失败就挂在最上面，一键重试全部失败
  const oldBar = document.getElementById('dlFailBar');
  if (oldBar) oldBar.remove();
  if (c.error > 0) {
    const bar = document.createElement('div');
    bar.id = 'dlFailBar';
    bar.className = 'dl-failbar';
    bar.innerHTML = `<span>有 ${c.error} 集下载失败了，已经排在最上面</span><button class="btn-mini" id="btnDlRetryAll">重试全部失败</button>`;
    sum.parentNode.insertBefore(bar, sum.nextSibling);
    bar.querySelector('#btnDlRetryAll').addEventListener('click', retryAllDlFailed);
  }
  // 筛选条
  const fbox = $('#dlFilter');
  if (all.length) {
    fbox.style.display = 'flex';
    const defs = [['all', '全部', c.all], ['error', '失败', c.error], ['active', '进行中', c.active], ['done', '已完成', c.done]];
    fbox.innerHTML = defs.map(([k, label, n]) => `<span class="dl-chip${dlFilter === k ? ' active' : ''}" data-filter="${k}">${label} ${n}</span>`).join('');
    fbox.querySelectorAll('.dl-chip').forEach(el => el.addEventListener('click', () => { dlFilter = el.dataset.filter; renderDl(); }));
  } else fbox.style.display = 'none';

  // 排队名次（按先后）
  const queued = all.filter(t => t.status === 'queued').sort((a, b) => (a.seq || 0) - (b.seq || 0));
  const qPos = new Map(queued.map((t, i) => [t.id, i + 1]));

  let list = all;
  if (dlFilter === 'error') list = all.filter(t => t.status === 'error');
  else if (dlFilter === 'active') list = all.filter(t => t.status === 'downloading' || t.status === 'queued');
  else if (dlFilter === 'done') list = all.filter(t => t.status === 'done');

  box.innerHTML = '';
  if (!all.length) { box.innerHTML = '<div class="empty">还没有下载任务，播放时点右上角的下载按钮下载本集</div>'; return; }
  if (!list.length) { box.innerHTML = '<div class="empty">这个分类里没有任务</div>'; return; }

  list.forEach(t => {
    const row = document.createElement('div');
    row.className = 'dl-row' + (t.status === 'error' ? ' error' : '');
    row.dataset.id = t.id;
    let statusTxt = dlStatusText(t);
    if (t.status === 'queued') statusTxt += '（第 ' + (qPos.get(t.id) || 1) + ' 个）';
    const errMsg = (t.status === 'error' && t.errorMsg) ? `<span class="dl-errmsg">${esc(t.errorMsg)}</span>` : '';
    let acts = '';
    if (t.status === 'downloading' || t.status === 'queued') acts = '<span class="ctrl-btn" data-act="cancel">取消</span>';
    else if (t.status === 'error') acts = '<span class="ctrl-btn retry" data-act="retry">重试</span><span class="ctrl-btn danger" data-act="delete">删除</span>';
    else acts = '<span class="ctrl-btn" data-act="open">打开位置</span><span class="ctrl-btn danger" data-act="delete">删除</span>';
    row.innerHTML = `<div class="dl-info"><div class="dl-title">${esc(t.seriesTitle || '未命名')} · ${esc(t.epTitle || '')}</div>` +
      `<div class="dl-status ${t.status}">${statusTxt}${errMsg}</div>` +
      (t.status === 'downloading' ? '<div class="dl-bar"><i></i></div>' : '') +
      `</div><div class="dl-act">${acts}</div>`;
    if (t.status === 'downloading') {
      const bar = row.querySelector('.dl-bar i');
      if (bar) bar.style.width = (t.pct || 0) + '%';
    }
    row.querySelectorAll('.dl-act .ctrl-btn').forEach(btn => btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      if (act === 'cancel') {
        await window.hg.dlCancel(t.id);
        dlTasks.delete(t.id);
        renderDl();
        showToast('已取消下载：' + (t.epTitle || ''));
      } else if (act === 'retry') retryDlTask(t);
      else if (act === 'open') window.hg.dlOpenFolder({ id: t.id });
      else if (act === 'delete') openDlDeleteModal(t);
    }));
    box.appendChild(row);
  });
}
function updateDlRow(t) {
  const row = document.querySelector(`#dlList .dl-row[data-id="${t.id}"]`);
  if (!row) { renderDl(); return; }
  const bar = row.querySelector('.dl-bar i');
  if (t.status === 'downloading' && bar) {
    const st = row.querySelector('.dl-status');
    if (st) { st.textContent = dlStatusText(t); st.className = 'dl-status downloading'; }
    bar.style.width = (t.pct || 0) + '%';
  } else {
    renderDl();
  }
}
async function refreshDlList() {
  try {
    const l = await window.hg.dlList();
    dlTasks.clear();
    (l || []).forEach(x => dlTasks.set(x.id, x));
    if ($('#page-download').classList.contains('active')) renderDl();
  } catch (_) {}
}
async function refreshDlDirUI() {
  try {
    const info = await window.hg.dlInfo();
    if (!info) return;
    dlDirInfo = info;
    const dir = info.dir || '';
    ['#dlDirPath', '#dlDirPathSet'].forEach(sel => { const el = $(sel); if (el) { el.textContent = dir; el.title = dir; } });
    const isDefault = !dir || !info.defaultDir || dir === info.defaultDir;
    const rst = $('#btnDlDirReset');
    if (rst) rst.style.display = isDefault ? 'none' : 'inline-block';
  } catch (_) {}
}
async function chooseDownloadDir() {
  try {
    const dir = await window.hg.dlChooseDir();
    if (!dir) return;
    if (dlDirInfo.dir && dir === dlDirInfo.dir) { showToast('下载位置没有变化'); return; }
    store.settings.downloadDir = dir;
    await window.hg.dataSave(store);
    await window.hg.notifySettings(store.settings);
    await refreshDlDirUI();
    showToast('下载位置已改为：' + dir + '（新下载的剧集会存到这里）');
  } catch (e) { showToast('更改下载位置失败：' + (e.message || e)); }
}
async function resetDownloadDir() {
  try {
    store.settings.downloadDir = '';
    await window.hg.dataSave(store);
    await window.hg.notifySettings(store.settings);
    await refreshDlDirUI();
    showToast('下载位置已恢复默认');
  } catch (e) { showToast('恢复默认失败：' + (e.message || e)); }
}
function openDlDeleteModal(t) {
  dlDelTarget = t;
  $('#dlDelName').textContent = (t.seriesTitle || '未命名') + ' · ' + (t.epTitle || '');
  $('#dlDelPath').textContent = t.file || '';
  $$('input[name="dlDelMode"]').forEach(r => { r.checked = r.value === 'record'; });
  $('#dlDelModal').style.display = 'flex';
}
function closeDlDeleteModal() { dlDelTarget = null; $('#dlDelModal').style.display = 'none'; }
async function confirmDlDelete() {
  const t = dlDelTarget;
  if (!t) return;
  const modeEl = document.querySelector('input[name="dlDelMode"]:checked');
  const deleteFile = !!modeEl && modeEl.value === 'file';
  closeDlDeleteModal();
  try {
    await window.hg.dlRemove(t.id, { deleteFile });
    dlTasks.delete(t.id);
    renderDl();
    showToast(deleteFile ? '已删除下载记录和本地文件' : '已删除下载记录（电脑里的文件还留着）');
  } catch (e) { showToast('删除失败：' + (e.message || e)); }
}
function dlPickStream(pb) {
  if (!pb || !pb.streams || !pb.streams.length) return null;
  return pickStream(pb) || pb.streams[pb.streams.length - 1]; // v110：下载的文件也要本机能放，同样避开 H.265 档
}
async function retryDlTask(t) {
  if (!t || !t.epId || !t.seriesId) { showToast('这条记录缺少剧集信息，没法重试，请去剧里重新下载'); return; }
  try {
    showToast('正在重新获取这一集的地址…');
    const pb = await window.hg.playback(t.epId, t.seriesId);
    const stream = dlPickStream(pb);
    if (!stream) { showToast('这一集暂时拿不到播放地址，稍后再试'); return; }
    const ok = await window.hg.dlRetry(t.id, {
      url: stream.url,
      key: pb.protected && pb.contentKey ? pb.contentKey : '',
      duration: t.duration || 0
    });
    if (!ok) { showToast('这条任务现在没法重试'); return; }
    showToast('重新开始下载：' + (t.epTitle || ''));
    await refreshDlList();
  } catch (e) { showToast('重试失败：' + (e.message || e)); }
}
async function retryAllDlFailed() {
  const failed = dlSorted().filter(t => t.status === 'error');
  if (!failed.length) return;
  let n = 0;
  for (const t of failed) {
    if (!t.epId || !t.seriesId) continue;
    try {
      const pb = await window.hg.playback(t.epId, t.seriesId);
      const stream = dlPickStream(pb);
      if (!stream) continue;
      const ok = await window.hg.dlRetry(t.id, {
        url: stream.url,
        key: pb.protected && pb.contentKey ? pb.contentKey : '',
        duration: t.duration || 0
      });
      if (ok) n++;
    } catch (_) {}
  }
  await refreshDlList();
  showToast(n ? ('已重新开始下载 ' + n + ' 集') : '暂时拿不到播放地址，稍后再试');
}
async function downloadCurrent() {
  try {
    if (!currentPlayback || !currentSeries || !currentEps[currentEpIdx]) return;
    const ep = currentEps[currentEpIdx];
    const stream = currentPlayback.streams[curStreamIdx];
    if (!stream) return;
    const r = await window.hg.dlStart({
      epId: ep.id,
      seriesId: currentSeries.id,
      seriesTitle: currentSeries.title || '未命名',
      epTitle: ep.title || ('第' + (currentEpIdx + 1) + '集'),
      url: stream.url,
      key: currentPlayback.protected && currentPlayback.contentKey ? currentPlayback.contentKey : '',
      duration: effDur || 0
    });
    if (r.exists && r.status === 'done') { showToast('这一集已经下载过了'); return; }
    if (r.exists) { showToast('这一集正在下载中'); return; }
    await refreshDlList();
    showToast('已开始下载：' + (ep.title || '第' + (currentEpIdx + 1) + '集'));
  } catch (e) { showToast('下载启动失败：' + (e.message || e)); }
}
window.hg.onDlProgress(t => {
  const task = dlTasks.get(t.id) || { id: t.id };
  Object.assign(task, t);
  dlTasks.set(t.id, task);
  if ($('#page-download').classList.contains('active')) {
    const row = document.querySelector(`#dlList .dl-row[data-id="${t.id}"]`);
    if (row) updateDlRow(task); else renderDl();
  }
});
// 下载全集：逐集取播放地址入队，主进程最多同时 2 路，其余排队
async function downloadAllEps() {
  try {
    if (!currentSeries || !currentEps.length) return;
    let added = 0, skipped = 0;
    for (let i = 0; i < currentEps.length; i++) {
      const ep = currentEps[i];
      let pb = pbCache.get(ep.id);
      if (!pb) { pb = await window.hg.playback(ep.id, currentSeries.id); if (pb && pb.source !== 'web') pbCacheSet(ep.id, pb); }
      const stream = dlPickStream(pb);
      if (!stream) { skipped++; continue; }
      const r = await window.hg.dlStart({
        epId: ep.id,
        seriesId: currentSeries.id,
        seriesTitle: currentSeries.title || '未命名',
        epTitle: ep.title || ('第' + (i + 1) + '集'),
        url: stream.url,
        key: pb.protected && pb.contentKey ? pb.contentKey : '',
        duration: ep.duration || 0
      });
      if (r.exists) { skipped++; continue; }
      added++;
    }
    await refreshDlList();
    renderDl();
    if (added) showToast('已加入下载：' + added + ' 集' + (skipped ? '（跳过 ' + skipped + ' 集）' : ''));
    else showToast('全集都已下载或正在下载');
  } catch (e) { showToast('下载全集失败：' + (e.message || e)); }
}
$('#btnDlAllDetail').addEventListener('click', downloadAllEps);
$('#btnDlFolder').addEventListener('click', () => window.hg.dlOpenFolder());
$('#btnDlChangeDir').addEventListener('click', chooseDownloadDir);
$('#dlDelCancel').addEventListener('click', closeDlDeleteModal);
$('#dlDelOk').addEventListener('click', confirmDlDelete);
$('#dlDelModal').addEventListener('click', e => { if (e.target === $('#dlDelModal')) closeDlDeleteModal(); });

// ---------- 数据加载 ----------
// v41：推荐流分页——首屏 + 滚到底部/按钮加载更多，按 id 去重，保留完整条目供卡片渲染
function appendFeedItems(items) {
  let added = 0;
  for (const s of (items || [])) {
    if (!s) continue;
    const id = String(s.id || '');
    if (!id || recSeen.has(id)) continue;
    if (store.notInterested && store.notInterested[id]) continue; // v86：标了不感兴趣的剧不再进推荐流
    recSeen.add(id);
    recItems.push({
      id, title: s.title || '', cover: s.cover || '', abstract: s.abstract || '',
      episode_count: s.episode_count || 0, tags: s.tags || [],
      status: s.status !== undefined ? s.status : null, score: s.score || ''
    });
    added++;
  }
  return added;
}
function renderRecMore() {
  const btn = $('#recMore');
  if (btn) btn.style.display = recHasMore ? '' : 'none';
}
async function loadDiscover() {
  // 网络抖动自动重试一次，避免启动时推荐页空白
  for (let i = 0; i < 2; i++) {
    try {
      const page = await window.hg.discover({});
      const items = (page && page.items) || [];
      // v40：存下推荐列表，播放页滚轮在推荐流里按这个列表切上一部/下一部
      recSeen = new Set();
      recItems = [];
      recCursor = (page && page.cursor) || '';
      recHasMore = !!(page && page.hasMore);
      appendFeedItems(items);
      renderGrid($('#recGrid'), recItems, { feed: true });
      renderRecMore();
      return recItems;
    } catch (e) {
      if (i === 1) { $('#recGrid').innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>'; return []; }
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  return [];
}
// 加载下一页推荐（追加卡片，不整表重绘，避免滚动位置跳动）
// 并发调用复用同一次请求（预取与滚轮同时触发时不重复拉取、不互相打断）
let recMorePromise = null;
function loadMoreDiscover() {
  if (recMorePromise) return recMorePromise;
  if (!recHasMore) return Promise.resolve(0);
  recMorePromise = (async () => {
    recLoading = true;
    const btn = $('#recMore');
    if (btn) btn.textContent = '加载中…';
    let addedTotal = 0;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const prevCursor = recCursor;
        const page = await window.hg.discover({ cursor: recCursor });
        const items = (page && page.items) || [];
        const start = recItems.length;
        const added = appendFeedItems(items);
        recCursor = (page && page.cursor) || '';
        recHasMore = !!(page && page.hasMore);
        if (added) {
          const grid = $('#recGrid');
          const empty = grid.querySelector('.empty');
          if (empty) empty.remove();
          recItems.slice(start).forEach((s, k) => grid.appendChild(makeCard(s, start + k, true)));
          addedTotal += added;
          break;
        }
        if (!recHasMore || !recCursor || recCursor === prevCursor) break;
      }
      renderRecMore();
      return addedTotal;
    } catch (e) {
      showToast('加载更多推荐失败：' + (e.message || e));
      return addedTotal;
    } finally {
      recLoading = false;
      if (btn) btn.textContent = '加载更多';
    }
  })();
  return recMorePromise.finally(() => { recMorePromise = null; });
}
// ---------- 排行榜：内容标签 + 榜单标签 + 加载更多 ----------
const rankState = { contents: [], content: '', board: '', items: [], hasMore: false, cursor: '', loaded: false };
async function loadRank(reset) {
  try {
    if (reset || !rankState.loaded) {
      $('#rankList').innerHTML = '<div class="empty">加载中…</div>';
      const r = await window.hg.rank(rankState.content ? { content: rankState.content, board: rankState.board } : {});
      rankState.contents = r.contents || [];
      rankState.content = r.content || (rankState.contents[0] || {}).id || '';
      rankState.board = r.board || '';
      rankState.items = r.items || [];
      rankState.hasMore = r.hasMore; rankState.cursor = r.cursor; rankState.loaded = true;
      renderRankTabs();
    } else {
      const r = await window.hg.rank({ content: rankState.content, board: rankState.board, cursor: rankState.cursor });
      rankState.items = rankState.items.concat(r.items || []);
      rankState.hasMore = r.hasMore; rankState.cursor = r.cursor;
    }
    renderRankList();
  } catch (e) { $('#rankList').innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>'; }
}
function renderRankTabs() {
  const ct = $('#rankContentTabs'), bt = $('#rankBoardTabs');
  ct.innerHTML = ''; bt.innerHTML = '';
  rankState.contents.forEach(c => {
    const s = document.createElement('span');
    s.textContent = c.name;
    if (c.id === rankState.content) s.classList.add('on');
    s.addEventListener('click', () => { rankState.content = c.id; rankState.board = ''; rankState.loaded = false; loadRank(); });
    ct.appendChild(s);
  });
  const cur = rankState.contents.find(c => c.id === rankState.content);
  (cur ? cur.boards : []).forEach(b => {
    const s = document.createElement('span');
    s.textContent = b.name;
    if (b.id === rankState.board || (!rankState.board && b.selected)) s.classList.add('on');
    s.addEventListener('click', () => { rankState.board = b.id; rankState.loaded = false; loadRank(); });
    bt.appendChild(s);
  });
  bt.style.display = (cur && cur.boards && cur.boards.length > 1) ? '' : 'none';
}
function renderRankList() {
  const list = $('#rankList');
  list.innerHTML = '';
  rankState.items.forEach((it, i) => {
    const row = document.createElement('div');
    row.className = 'rank-row' + (it.seriesId ? '' : ' actor-row');
    row.innerHTML = `<div class="no">${it.rank || i + 1}</div>` +
      (it.cover ? `<img src="${coverSrc(it.cover)}" loading="lazy" decoding="async">` : '') +
      `<div class="info"><div class="t">${esc(it.title || it.actor || '')}</div><div class="s">${esc(it.score || '')}${it.episodeCount ? ' · ' + it.episodeCount + '集' : ''}${it.actor ? ' · ' + esc(it.actor) : ''}</div></div>`;
    row.addEventListener('click', () => {
      if (it.seriesId) playFromCard(it.seriesId); // v38：榜单点卡片直接起播
      else if (it.actorId) openPerson(it.actorId, it.actor);
      else if (it.actor) { showPage('search'); doSearch(it.actor); } // 演员无ID时用搜索兜底
    });
    list.appendChild(row);
  });
  if (!rankState.items.length) list.innerHTML = '<div class="empty">暂无内容</div>';
  $('#rankMore').style.display = rankState.hasMore ? '' : 'none';
}

// ---------- 新剧上线：日期标签 + 预告/已上线 + 加载更多 ----------
const newState = { dates: [], date: '', items: [], hasMore: false, cursor: '', loaded: false };
async function loadNew(reset) {
  try {
    if (reset || !newState.loaded) {
      $('#newList').innerHTML = '<div class="empty">加载中…</div>';
      const r = await window.hg.newReleases(newState.date ? { date: newState.date } : {});
      newState.dates = r.dates || [];
      newState.date = r.date || newState.date;
      newState.items = r.items || [];
      newState.hasMore = r.hasMore; newState.cursor = r.cursor; newState.loaded = true;
      renderNewDateTabs();
    } else {
      const r = await window.hg.newReleases({ date: newState.date, cursor: newState.cursor });
      newState.items = newState.items.concat(r.items || []);
      newState.hasMore = r.hasMore; newState.cursor = r.cursor;
    }
    renderNewList();
  } catch (e) { $('#newList').innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>'; }
}
function renderNewDateTabs() {
  const box = $('#newDateTabs');
  box.innerHTML = '';
  newState.dates.forEach(d => {
    const s = document.createElement('span');
    const label = d === newState.date ? '今天' : (String(d).slice(4, 6) + '月' + String(d).slice(6, 8) + '日');
    s.textContent = label;
    if (d === newState.date) s.classList.add('on');
    s.addEventListener('click', () => { newState.date = d; newState.loaded = false; loadNew(); });
    box.appendChild(s);
  });
}
function renderNewList() {
  const list = $('#newList');
  list.innerHTML = '';
  newState.items.forEach(n => {
    const row = document.createElement('div');
    row.className = 'rank-row' + (n.online ? '' : ' preview');
    row.innerHTML = (n.cover ? `<img src="${coverSrc(n.cover)}" loading="lazy" decoding="async">` : '') +
      `<div class="info"><div class="t">${esc(n.title)}${n.online ? '' : '<span class="tag">预告</span>'}</div>` +
      `<div class="s">${n.online ? esc(n.heat || '') + (n.episodeCount ? ' · ' + n.episodeCount + '集' : '') : esc(n.note || n.publishAt || '待上线')}${n.categories && n.categories.length ? ' · ' + esc(n.categories.join(' ')) : ''}</div></div>`;
    if (n.online) row.addEventListener('click', () => playFromCard(n.seriesId)); // v38：新剧点卡片直接起播
    list.appendChild(row);
  });
  if (!newState.items.length) list.innerHTML = '<div class="empty">这一天暂无上新</div>';
  $('#newMore').style.display = newState.hasMore ? '' : 'none';
}

// ---------- 演员主页 ----------
let personState = { userId: '', cursor: '', hasMore: false };
async function openPerson(userId, name) {
  showPage('person');
  $('#personProfile').innerHTML = '<div class="empty">加载中…</div>';
  $('#personWorks').innerHTML = '';
  personState = { userId, cursor: '', hasMore: false };
  try {
    const p = await window.hg.person(userId);
    $('#personProfile').innerHTML = (p.avatar ? `<img src="${coverSrc(p.avatar)}" loading="lazy" decoding="async">` : '') +
      `<div><div class="nm">${esc(p.name || name || '')}</div>` +
      (p.tags && p.tags.length ? `<div class="ds">${esc(p.tags.join(' · '))}</div>` : '') +
      `<div class="lb">${[p.followers ? '粉丝 ' + p.followers : '', p.likes ? '获赞 ' + p.likes : '', esc(p.description || '')].filter(Boolean).join(' · ')}</div></div>`;
    await loadPersonWorks();
  } catch (e) { $('#personProfile').innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>'; }
}
async function loadPersonWorks() {
  if (!personState.userId) return;
  try {
    const r = await window.hg.personWorks({ userId: personState.userId, cursor: personState.cursor });
    const grid = $('#personWorks');
    if (!personState.cursor) grid.innerHTML = '';
    (r.items || []).forEach(w => {
      const div = document.createElement('div');
      div.className = 'card';
      div.innerHTML = `<img src="${coverSrc(w.cover)}" loading="lazy" decoding="async"><div class="t">${esc(w.title)}</div><div class="s">${(w.tags || []).join(' ')}${w.episodeCount ? ' ' + w.episodeCount + '集' : ''}</div>`;
      if (w.seriesId) div.addEventListener('click', () => playFromCard(w.seriesId)); // v38：演员作品点卡片直接起播
      grid.appendChild(div);
    });
    if (!grid.children.length) grid.innerHTML = '<div class="empty">暂无作品</div>';
    personState.hasMore = r.hasMore; personState.cursor = r.cursor || '';
    $('#personMore').style.display = r.hasMore ? '' : 'none';
  } catch (e) { if (!$('#personWorks').children.length) $('#personWorks').innerHTML = '<div class="empty">加载失败</div>'; }
}

// ---------- 分类浏览：筛选面板 + 加载更多（shortFilterPanel/shortFilter 游标翻页） ----------
const catState = { filterDefs: [], filters: {}, items: [], hasMore: false, cursor: '', loaded: false };
async function loadCategory(reset) {
  try {
    if (reset || !catState.loaded) {
      $('#catGrid').innerHTML = '<div class="empty">加载中…</div>';
      catState.filterDefs = await window.hg.filterPanel('') || [];
      catState.filters = {};
      const r = await window.hg.shortFilter({});
      catState.items = r.items || [];
      catState.hasMore = r.hasMore; catState.cursor = r.cursor || ''; catState.loaded = true;
      renderCatFilters();
    } else {
      if (!catState.cursor) { renderCatGrid(); return; }
      const r = await window.hg.shortFilter(Object.assign({}, catState.filters, { cursor: catState.cursor }));
      catState.items = catState.items.concat(r.items || []);
      catState.hasMore = r.hasMore; catState.cursor = r.cursor || '';
    }
    renderCatGrid();
  } catch (e) { $('#catGrid').innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>'; }
}
function renderCatFilters() {
  const box = $('#catFilters');
  box.innerHTML = '';
  catState.filterDefs.forEach(g => {
    if (!g.options || g.options.length <= 1) return;
    const row = document.createElement('div');
    row.className = 'seg-tabs sub';
    // 每组前置「全部」chip：清空该组筛选
    const all = document.createElement('span');
    all.textContent = '全部';
    if (!catState.filters[g.key]) all.classList.add('on');
    all.addEventListener('click', () => {
      if (!catState.filters[g.key]) return;
      delete catState.filters[g.key];
      catState.loaded = false;
      renderCatFilters();
      loadCategory();
    });
    row.appendChild(all);
    g.options.forEach(o => {
      const s = document.createElement('span');
      s.textContent = o.name;
      const val = String(o.value);
      if (catState.filters[g.key] === val) s.classList.add('on');
      s.addEventListener('click', () => {
        if (catState.filters[g.key] === val) return;
        catState.filters[g.key] = val;
        catState.loaded = false;
        renderCatFilters();
        loadCategory();
      });
      row.appendChild(s);
    });
    box.appendChild(row);
  });
}
function renderCatGrid() {
  renderGrid($('#catGrid'), catState.items);
  $('#catMore').style.display = catState.hasMore ? '' : 'none';
}

// ---------- 热搜：找剧页空态展示热榜，搜索框下拉联想词 ----------
let hotLoaded = false;
async function loadHotSearch() {
  if (hotLoaded) return;
  hotLoaded = true;
  try {
    const r = await window.hg.hotSearch();
    const box = $('#hotSearchBox');
    box.innerHTML = '';
    (r.boards || []).slice(0, 2).forEach(b => {
      const sec = document.createElement('div');
      sec.className = 'hot-board';
      sec.innerHTML = `<div class="hot-title">${esc(b.name || '热搜榜')}</div>`;
      (b.items || []).slice(0, 10).forEach(it => {
        const row = document.createElement('span');
        row.className = 'hot-row';
        row.innerHTML = `<span class="pos">${it.position || ''}</span>${esc(it.title)}<span class="ht">${esc(it.searchScore || it.heat || '')}</span>`;
        row.addEventListener('click', () => { if (it.seriesId) playFromCard(it.seriesId); }); // v38：热搜点卡片直接起播
        sec.appendChild(row);
      });
      (b.topics || []).slice(0, 5).forEach(t => {
        const row = document.createElement('span');
        row.className = 'hot-row';
        row.innerHTML = `🔥 ${esc(t.title)}<span class="ht">${esc(t.heat || '')}</span>`;
        row.addEventListener('click', () => { showPage('search'); doSearch(t.query || t.title); });
        sec.appendChild(row);
      });
      box.appendChild(sec);
    });
  } catch (e) { hotLoaded = false; /* 热搜拉不到就先不展示 */ }
}

// 封面补取：搜索等接口不返回封面，先占位再按小并发逐个补（会话内去重）
const coverFetched = new Set();
const coverPending = [];
let coverFetching = 0;
const COVER_CONCURRENT = 4;
function fillCovers() {
  while (coverFetching < COVER_CONCURRENT && coverPending.length) {
    const { id, onOk } = coverPending.shift();
    coverFetching++;
    window.hg.cover(id).then(u => { if (u) onOk(u); }).catch(() => {}).finally(() => {
      coverFetching--;
      fillCovers();
    });
  }
}
function requestCover(s, imgEl) {
  if (!s.id || coverFetched.has(s.id)) return;
  coverFetched.add(s.id);
  coverPending.push({ id: s.id, onOk: u => {
    imgEl.src = coverSrc(u);
    imgEl.classList.remove('cover-ph');
  }});
  fillCovers();
}

// v41：卡片构造抽成 makeCard，推荐流加载更多时只追加新卡片
function makeCard(s, i, feed) {
  const div = document.createElement('div');
  div.className = 'card';
  div.innerHTML = `<img ${s.cover ? `src="${coverSrc(s.cover)}"` : 'class="cover-ph"'} loading="lazy" decoding="async"><div class="t">${esc(s.title)}</div><div class="s">${s.episode_count ? s.episode_count + '集' : ''} ${esc(s.score || '')}</div>`;
  if (!s.cover) requestCover(s, div.querySelector('img'));
  div.addEventListener('click', () => playFromCard(s.id, feed ? { feedIdx: i } : {})); // v38：点卡片直接起播
  return div;
}
function renderGrid(container, items, opts = {}) {
  container.innerHTML = '';
  const feed = !!opts.feed; // v40：推荐页的卡片带上在推荐列表里的位置，播放时滚轮才能切上一部/下一部
  (items || []).forEach((s, i) => container.appendChild(makeCard(s, i, feed)));
  if (!items || !items.length) container.innerHTML = '<div class="empty">暂无内容</div>';
}
function esc(s) { return String(s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }

// ---------- 账号 UI：登录状态展示 ----------
async function refreshAccountUI(st) {
  try {
    if (!st) st = await window.hg.accountStatus();
    const loggedIn = !!(st && st.loggedIn);
    loggedInNow = loggedIn;
    accProfile = loggedIn && st.profile ? st.profile : null;
    const nick = loggedIn && st.profile ? (st.profile.nickname || '红果用户') : '';
    $('#accState').textContent = loggedIn ? ('已登录：' + nick) : '未登录';
    $('#accDesc').textContent = loggedIn ? '登录数据保存在本机，仅用于同步收藏、观看记录和发评论弹幕' : '用手机号验证码登录红果官方账号（推荐），也可以扫码登录；登录后可同步收藏与观看记录';
    $('#btnAccLogin').style.display = loggedIn ? 'none' : '';
    if ($('#btnAccSms')) $('#btnAccSms').style.display = loggedIn ? 'none' : '';
    $('#btnAccLogout').style.display = loggedIn ? '' : 'none';
    $('#cloudSyncRow').style.display = loggedIn ? '' : 'none';
    $('#sideAccountText').textContent = loggedIn ? (nick || '已登录') : '登录账号';
  } catch (e) { /* 状态拉不到就保持现状 */ }
}

// ---------- 云端同步：拉取 / 推送 ----------
// v44：小并发任务池（补详情用），最多 limit 个同时跑
async function detailPool(jobs, limit, fn) {
  let idx = 0;
  const n = Math.max(1, Math.min(limit || 4, jobs.length));
  const workers = [];
  for (let w = 0; w < n; w++) {
    workers.push((async () => {
      while (idx < jobs.length) {
        const job = jobs[idx++];
        await fn(job);
      }
    })());
  }
  await Promise.all(workers);
}
let cloudBusy = false;
let loggedInNow = false; // 登录态缓存：收藏改动据此决定是否推云端

async function cloudPull(opts = {}) {
  const silent = !!opts.silent;
  if (cloudBusy) return;
  cloudBusy = true;
  const btn = $('#btnCloudPull');
  if (!silent) btn.textContent = '拉取中…';
  try {
    const r = await window.hg.cloudPull();
    if (!r || !r.ok) throw new Error((r && r.error) || '拉取失败');
    let nHist = 0, nFav = 0;
    // 云端历史：与本地同 id 记录取时间更靠前者
    (r.history || []).forEach(it => {
      const id = it.book_id_str || String(it.book_id || '');
      if (!id) return;
      const local = store.history[id];
      const cloud = {
        // v37：云端 read_history 的 vid_index 是 0 起算（第1集=0），之前误按 1 起算导致整体偏 1 集
        epIdx: Math.max(0, it.vid_index || 0),
        seriesId: id,
        title: it.book_name || (local && local.title) || '',
        cover: it.thumb_url || (local && local.cover) || '',
        ts: it.read_timestamp_ms || 0,
        progress: (it.current_play_position || 0) / 1000,
        // v37：云端 duration 是整部剧总时长（如 160 集共 10480892ms），不能当单集时长用。
        // 单集时长只保留本地播放器实测值；总时长单独存 seriesDuration 供进度估算。
        duration: (local && local.duration) || 0,
        seriesDuration: (it.duration || 0) / 1000,
        epCount: it.episode_cnt || (local && local.epCount) || 0,
      };
      if (!local || (cloud.ts || 0) > (local.ts || 0)) { store.history[id] = local ? { ...local, ...cloud } : cloud; nHist++; }
    });
    // 云端收藏：本地没有的才加
    const needDetail = [];
    (r.shelf || []).forEach(it => {
      const id = String(it.series_id || it.book_id || '');
      if (!id || store.favorites[id]) return;
      // v37：collect_time 本身已是毫秒（如 1790302478835），不再 ×1000；兼容秒级旧值
      const ct = Number(it.collect_time || 0);
      const favTs = ct > 0 ? (ct > 1e12 ? ct : ct * 1000) : Date.now();
      store.favorites[id] = { seriesId: id, title: it.book_name || '', cover: it.thumb_url || '', ts: favTs };
      if (!it.book_name) needDetail.push(id);
      nFav++;
    });
    // v44：缺标题的条目不再在这里串行补详情（原来最多 60 次串行请求，同步要等十几秒），
    // 改为先把数据落盘并刷新界面，再在下面并发补详情。
    // v41：云端预约——并入本地预约列表；已存在条目也刷新上线状态/日期/封面；本机取消过的（tombstone）不再拉回
    let nRsv = 0;
    const needRsvDetail = [];
    const removedRsv = store.reservationsRemoved || {};
    if (!store.reservations) store.reservations = {};
    (r.reservations || []).forEach(it => {
      const id = String(it.series_id || it.book_id || (it.video_shelf_info && it.video_shelf_info.series_id) || '');
      if (!id || removedRsv[id]) return;
      const prev = store.reservations[id];
      const rec = {
        seriesId: id,
        title: it.book_name || (prev && prev.title) || '',
        cover: it.cover || (prev && prev.cover) || '',
        ts: (prev && prev.ts) || Date.now(),
        online: it.online === undefined ? (prev ? prev.online : undefined) : !!it.online,
        publishAt: it.publish_at || (prev && prev.publishAt) || 0,
        note: it.note || (prev && prev.note) || '',
        epCount: it.episode_count || (prev && prev.epCount) || 0,
      };
      if (!prev) nRsv++;
      store.reservations[id] = rec;
      if (!rec.title) needRsvDetail.push(id);
    });
    // v44：先落盘 + 刷新界面（历史/收藏/预约立刻可见），缺标题的再并发后台补齐
    await window.hg.dataSave(store);
    renderFav();
    updateFollowBadge();
    if ($('#page-follow') && $('#page-follow').classList.contains('active')) renderFollow();
    const rsvCounts = r.reservationCounts || null;
    const rsvInfo = r.reservationPersonal ? `（共 ${(r.reservations || []).length} 条${rsvCounts ? '：已上线 ' + rsvCounts.online + ' / 待上线 ' + rsvCounts.offline : ''}）` : '';
    if (nHist === 0 && nFav === 0 && nRsv === 0 && r.diagPath && !r.reservationPersonal) {
      showToast('云端拉取完成：0 条。诊断文件已生成，请把软件目录下的 cloud-pull-diag.txt 发给我');
    } else if (silent) {
      if (nHist > 0 || nFav > 0 || nRsv > 0) showToast(`已自动同步云端记录：历史 ${nHist} 条、收藏 ${nFav} 条、预约 ${nRsv} 条`);
    } else {
      showToast(`云端拉取完成：历史更新 ${nHist} 条、新增收藏 ${nFav} 条、预约 ${nRsv} 条${rsvInfo}`);
    }
    const jobs = [];
    needDetail.slice(0, 30).forEach(id => jobs.push({ id, kind: 'fav' }));
    needRsvDetail.slice(0, 30).forEach(id => jobs.push({ id, kind: 'rsv' }));
    if (jobs.length) {
      await detailPool(jobs, 6, async (job) => {
        try {
          const d = await window.hg.detail(job.id);
          const tgt = job.kind === 'fav' ? store.favorites[job.id] : store.reservations[job.id];
          if (tgt && d) {
            if (d.title) tgt.title = d.title;
            if (job.kind === 'fav' && d.cover) tgt.cover = d.cover;
          }
        } catch (e) { /* 单个失败不影响整体 */ }
      });
      await window.hg.dataSave(store);
      renderFav();
      if ($('#page-follow') && $('#page-follow').classList.contains('active')) renderFollow();
    }
  } catch (e) {
    if (!silent) showToast('云端拉取失败：' + (e.message || e));
  } finally {
    if (!silent) btn.textContent = '从云端拉取';
    cloudBusy = false;
  }
}

async function cloudPush() {
  if (cloudBusy) return;
  cloudBusy = true;
  const btn = $('#btnCloudPush');
  btn.textContent = '推送中…';
  try {
    const items = Object.values(store.history || {}).map(h => ({
      seriesId: h.seriesId, epIdx: h.epIdx, ts: h.ts,
      progress: h.progress || 0, duration: h.duration || 0,
      epCount: h.epCount || 0, title: h.title || '', cover: h.cover || '',
    }));
    if (!items.length) { showToast('本地没有观看记录可推送'); return; }
    const r = await window.hg.cloudPushHistory(items);
    if (!r || !r.ok) throw new Error((r && r.error) || '推送失败');
    showToast(`已把 ${items.length} 条本地观看记录推送到云端`);
  } catch (e) {
    showToast('云端推送失败：' + (e.message || e));
  } finally {
    btn.textContent = '推送到云端';
    cloudBusy = false;
  }
}

// ---------- 搜索 ----------
function bindSearch() {
  const inputs = [$('#searchInput'), $('#searchInput2')];
  inputs.forEach(inp => {
    inp.addEventListener('focus', async () => {
      showPage('search');
      // 空输入时下拉热搜词
      if (!inp.value.trim()) {
        try { showSuggest(await window.hg.searchCues(), inp); } catch (e) { /* 联想拉不到就算了 */ }
      }
    });
    inp.addEventListener('input', async () => {
      const q = inp.value.trim();
      if (q.length < 1) { hideSuggest(); return; }
      try {
        const sug = await window.hg.suggest(q);
        showSuggest(sug, inp);
      } catch (e) { hideSuggest(); }
    });
    inp.addEventListener('keydown', async e => {
      if (e.key === 'Enter') {
        hideSuggest();
        doSearch(inp.value.trim());
      }
    });
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('.search-wrap')) hideSuggest();
  });
}
function showSuggest(list, inp) {
  hideSuggest();
  if (!list || !list.length) return;
  const box = document.createElement('div');
  box.id = 'suggestBox';
  list.forEach(t => {
    const d = document.createElement('div');
    d.textContent = t;
    d.addEventListener('click', () => { inp.value = t; hideSuggest(); doSearch(t); });
    box.appendChild(d);
  });
  inp.parentElement.appendChild(box);
}
function hideSuggest() { const b = $('#suggestBox'); if (b) b.remove(); }

async function doSearch(q) {
  if (!q) return;
  showPage('search');
  $('#searchGrid').innerHTML = '<div class="empty">搜索中…</div>';
  try {
    const items = await window.hg.search(q);
    renderGrid($('#searchGrid'), items);
  } catch (e) { $('#searchGrid').innerHTML = '<div class="empty">搜索失败：' + esc(e.message || e) + '</div>'; }
}

// ---------- 详情 ----------
let detailToken = 0; // 详情会话令牌：连点不同剧时，慢的旧请求不覆盖新剧
function withTimeout(p, ms, tag) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(tag || '超时')), ms))]);
}
async function openDetail(seriesId, opts = {}) {
  const token = ++detailToken;
  // v105：自动接下一季/下一部时传 silent，不切到详情页（否则播放页会闪一下「加载中…」再跳回来）
  if (!opts.silent) showPage('detail');
  // 立即清掉上一部剧的残留，避免接口慢时看起来「卡在旧详情」
  $('#detailTitle').textContent = '加载中…';
  $('#detailAbstract').textContent = '';
  $('#detailCover').removeAttribute('src');
  $('#recGridDetail').innerHTML = '<div class="empty">加载中…</div>';
  $('#epGridDetail').innerHTML = '';
  $('#epSegDetail').innerHTML = '';
  try {
    const d = await withTimeout(window.hg.detail(seriesId), 15000, '详情超时');
    if (token !== detailToken) return; // 期间已点开别的剧
    currentSeries = d;
    $('#detailCover').src = coverSrc(d.cover);
    $('#detailTitle').textContent = d.title;
    $('#detailAbstract').textContent = d.abstract || '';
    updateFavBtn();
    // 相关推荐：异步加载，不阻塞详情展示
    window.hg.recommend(seriesId).then(items => {
      if (token === detailToken) renderGrid($('#recGridDetail'), (items || []).filter(x => !(store.notInterested && x && store.notInterested[x.id])));
    }).catch(() => { if (token === detailToken) $('#recGridDetail').innerHTML = ''; });
    const eps = await withTimeout(window.hg.episodes(seriesId), 15000, '分集超时');
    if (token !== detailToken) return;
    currentEps = eps;
    const grid = $('#epGridDetail');
    grid.innerHTML = '';
    const histIdx = store.history[seriesId] ? store.history[seriesId].epIdx : -1;
    const renderSeg = si => {
      grid.innerHTML = '';
      const PER = 30;
      eps.slice(si * PER, si * PER + PER).forEach((ep, j) => {
        const i = si * PER + j;
        const b = document.createElement('div');
        b.className = 'ep-btn' + (histIdx === i ? ' watched' : '');
        const m = String(ep.title || '').match(/第\s*(\d+)\s*集/);
        b.textContent = m ? m[1] : String(i + 1);
        b.addEventListener('click', () => playEpisode(i));
        grid.appendChild(b);
      });
      $$('#epSegDetail span').forEach((el, k) => el.classList.toggle('on', k === si));
    };
    buildSegments($('#epSegDetail'), eps.length, histIdx, renderSeg);
  } catch (e) {
    if (token !== detailToken) return;
    $('#detailTitle').textContent = '加载失败，点击标题栏重进或稍后再试';
  }
}

// v38：点推荐/榜单/搜索/分类/新剧/追更卡片 → 直接起播（有历史从上次那集续播，没有从第 1 集）
// 分集先到位就起播；详情并行拉、最多再等 800ms，拉不到先用占位信息播，回来后再补标题/简介
async function playFromCard(seriesId, opts = {}) {
  if (!seriesId) return false;
  // v40：记住是不是从推荐流进来的——决定滚轮是切剧还是换集
  if (opts.feedIdx != null) {
    const hit = recItems[opts.feedIdx] && recItems[opts.feedIdx].id === String(seriesId);
    recIdx = hit ? opts.feedIdx : recItems.findIndex(x => x.id === String(seriesId));
  } else {
    recIdx = -1;
  }
  const token = ++detailToken;
  const h = store.history[seriesId];
  const wantIdx = opts.epIdx != null ? opts.epIdx : (h ? Math.max(0, h.epIdx || 0) : 0);
  showPage('play');
  $('#playTitle').textContent = '正在加载…';
  $('#playAbstract').textContent = '';
  hidePlayError();
  stopMiniWindow(); // v49：系统小窗还停在上一部 → 关掉，新点的这部剧在主窗口播
  clearPlayerPicture(); // v49：旧剧画面/模糊背景/预载立刻清掉，播不了也不会留着上一部
  currentPlayback = null;
  const detailP = withTimeout(window.hg.detail(seriesId), 15000, '详情超时').catch(() => null);
  let eps = null;
  try { eps = await withTimeout(window.hg.episodes(seriesId), 15000, '分集超时'); } catch (e) { eps = null; }
  if (token !== detailToken) return false;
  if (!eps || !eps.length) {
    await detailP; // 等详情超时/返回再回详情页，避免重复请求
    if (token !== detailToken) return false;
    showToast('播放信息加载失败，已打开详情页');
    openDetail(seriesId);
    return false;
  }
  let d = null;
  try { d = await Promise.race([detailP, new Promise(r => setTimeout(() => r(null), 800))]); } catch (e) { d = null; }
  if (token !== detailToken) return false;
  currentSeries = d || { id: seriesId, title: '', cover: '', abstract: '' };
  currentEps = eps;
  updateFavBtn();
  const idx = Math.min(Math.max(0, wantIdx), eps.length - 1);
  await playEpisode(idx);
  if (!d) { // 详情晚到：补上标题/简介，不影响已经开始的播放
    detailP.then(dd => {
      if (!dd || token !== detailToken || !currentSeries || currentSeries.id !== seriesId) return;
      Object.assign(currentSeries, dd);
      if ($('#page-play').classList.contains('active')) {
        const ep = currentEps[currentEpIdx];
        $('#playTitle').textContent = currentSeries.title + ' · ' + ((ep && ep.title) || ('第' + (currentEpIdx + 1) + '集'));
        $('#playAbstract').textContent = currentSeries.abstract || '';
      }
    }).catch(() => {});
  }
  return true;
}

// 分段条：每30集一段，超过一段才显示；renderSeg(k) 负责画第 k 段
function buildSegments(bar, total, currentIdx, renderSeg) {
  bar.innerHTML = '';
  const PER = 30;
  const segCount = Math.ceil(total / PER);
  if (segCount > 1) {
    bar.style.display = '';
    for (let k = 0; k < segCount; k++) {
      const a = k * PER + 1, bEnd = Math.min(total, (k + 1) * PER);
      const sp = document.createElement('span');
      sp.textContent = a + '-' + bEnd;
      sp.addEventListener('click', () => renderSeg(k));
      bar.appendChild(sp);
    }
  } else {
    bar.style.display = 'none';
  }
  renderSeg(currentIdx >= 0 ? Math.floor(currentIdx / PER) : 0);
}

// ---------- 播放 ----------
function bindPlay() {
  $('#btnPlay').addEventListener('click', () => {
    let idx = 0;
    if (currentSeries && store.history[currentSeries.id]) idx = store.history[currentSeries.id].epIdx || 0;
    playEpisode(idx);
  });
  $('#btnFav').addEventListener('click', toggleFav);
  $('#btnClosePlay').addEventListener('click', () => { $('#video').pause(); showPage('recommend'); });
  // v38：播放页「简介」按钮 → 回详情页（选集/简介/相关推荐都在那里）
  $('#btnInfoPlay').addEventListener('click', () => { if (currentSeries && currentSeries.id) openDetail(currentSeries.id); });
  $('#btnPrev').addEventListener('click', () => playEpisode(currentEpIdx - 1));
  $('#btnNext').addEventListener('click', () => playEpisode(currentEpIdx + 1));
  $('#btnEpList').addEventListener('click', () => $('#epPanel').classList.toggle('open'));
  // 播放/暂停（系统小窗激活时转发到小窗）
  $('#btnPlayPause').addEventListener('click', () => {
    const v = $('#video');
    if (miniActive) { window.hg.miniToggle(); return; }
    if (v.paused) v.play().catch(() => {}); else v.pause();
  });
  const v0 = $('#video');
  const syncPlayPause = () => {
    setIco($('#btnPlayPause'), v0.paused ? 'play' : 'pause');
    const pt = $('#pipToggle'); if (pt) setIco(pt, v0.paused ? 'play' : 'pause');
  };
  v0.addEventListener('play', syncPlayPause);
  v0.addEventListener('pause', syncPlayPause);
  // 音量
  const volHint = txt => { const h = $('#speedHint'); h.textContent = txt; h.style.display = 'block'; clearTimeout(volHint._t); volHint._t = setTimeout(() => h.style.display = 'none', 1200); };
  const applyVol = (showTip) => {
    if (miniActive) { // 小窗音量：转发静音状态即可（小窗音量随主窗口设置）
      setIco($('#btnVol'), volIco(S('muted'), S('volume')));
      if (showTip) volHint((S('muted') || S('volume') === 0) ? '静音' : '音量 ' + S('volume') + '%');
      return;
    }
    const v = $('#video');
    v.volume = Math.min(1, Math.max(0, S('volume') / 100));
    v.muted = !!S('muted');
    $('#volSlider').value = S('volume');
    setIco($('#btnVol'), volIco(S('muted'), S('volume')));
    if (showTip) volHint((S('muted') || S('volume') === 0) ? '静音' : '音量 ' + S('volume') + '%');
  };
  $('#btnVol').addEventListener('click', () => { saveSetting('muted', !S('muted')); applyVol(true); });
  $('#volSlider').addEventListener('input', e => {
    const val = Number(e.target.value);
    store.settings.volume = val; store.settings.muted = val === 0 ? S('muted') : false;
    window.hg.dataSave(store); window.hg.notifySettings(store.settings);
    applyVol(true);
  });
  // 倍速：弹出菜单选择，与按住 → 加速互不干扰
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const speedMenu = $('#speedMenu');
  const renderSpeedMenu = () => {
    speedMenu.innerHTML = '';
    SPEEDS.forEach(sp => {
      const d = document.createElement('div');
      d.textContent = sp + 'x';
      if ((S('playSpeed') || 1) === sp) d.classList.add('on');
      d.addEventListener('click', e => {
        e.stopPropagation();
        saveSetting('playSpeed', sp);
        if (miniActive) window.hg.miniStream({ rate: sp }); // 小窗倍速转发
        else $('#video').playbackRate = sp;
        $('#btnSpeed').textContent = sp + 'x';
        speedMenu.classList.remove('open');
        volHint('倍速 ' + sp + 'x');
      });
      speedMenu.appendChild(d);
    });
  };
  $('#btnSpeed').addEventListener('click', e => {
    e.stopPropagation();
    renderSpeedMenu();
    speedMenu.classList.toggle('open');
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#speedWrap')) speedMenu.classList.remove('open');
    if (!e.target.closest('#qualityWrap')) $('#qualityMenu').classList.remove('open');
    // 点选集面板外面（含播放画面）直接收起面板
    if (!e.target.closest('#epPanel') && !e.target.closest('#btnEpList')) $('#epPanel').classList.remove('open');
  });
  // 清晰度菜单
  $('#btnQuality').addEventListener('click', e => {
    e.stopPropagation();
    $('#qualityMenu').classList.toggle('open');
  });
  // 弹幕开关在右侧互动栏 + v63 发弹幕输入条（v91：右上角重复的弹幕按钮删掉）
  updateDanmakuBtn();
  bindDanmakuSend();
  bindRail(); // v86：右侧点赞/评论/收藏/弹幕/分享/下载/不感兴趣
  bindComments(); // v86：评论抽屉
  $('#epClose').addEventListener('click', () => $('#epPanel').classList.remove('open'));
  // 加载更多
  $('#rankMore').addEventListener('click', () => loadRank());
  $('#newMore').addEventListener('click', () => loadNew());
  $('#personMore').addEventListener('click', () => loadPersonWorks());
  $('#catMore').addEventListener('click', () => loadCategory());
  // 选集面板标签页
  $('#tabEps').addEventListener('click', () => switchEpTab('eps'));
  $('#tabSeries').addEventListener('click', () => switchEpTab('series'));
  $('#btnFs2').addEventListener('click', toggleFullscreen);
  $('#btnMini').addEventListener('click', openMini);
  // 进度条：点击和拖动都能跳转（v70：拖动时先预览，松手才真正跳；本地解密流由主进程从目标秒重新起流）
  const prog = $('#progress');
  let progDrag = false;
  const progTotal = () => miniActive ? (miniDur || effDur || 0) : (effDur || (playBase + ($('#video').duration || 0)) || 0);
  const progRatioAt = e => {
    const rect = prog.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  };
  const previewSeek = e => {
    const ratio = progRatioAt(e);
    const total = progTotal();
    $('#progressFill').style.width = ratio * 100 + '%';
    if (total) $('#timeNow').textContent = fmtClock(ratio * total);
    return ratio * total;
  };
  const applySeek = async target => {
    const total = progTotal();
    if (total > 0) target = Math.min(target, total - 0.5); // 别跳到片尾之后（会起不来）
    target = Math.max(0, target);
    if (miniActive) {
      if (currentPlayback && currentPlayback.protected && currentPlayback.contentKey) window.hg.miniSeekStream(target);
      else window.hg.miniSeek(target);
      return;
    }
    if (!(await streamSeek(target))) seekTip();
  };
  prog.addEventListener('mousedown', e => { progDrag = true; previewSeek(e); });
  window.addEventListener('mousemove', e => { if (progDrag) previewSeek(e); });
  window.addEventListener('mouseup', e => {
    if (!progDrag) return;
    progDrag = false;
    const target = previewSeek(e);
    if (progTotal() > 0) applySeek(target);
  });
  window.addEventListener('blur', () => { progDrag = false; });
  bindVideoEvents($('#video'));
  // 鼠标不动时隐藏控制条；播放页自动隐藏模式下侧栏收成窄条
  document.addEventListener('mousemove', () => {
    if ($('#page-play').classList.contains('active')) {
      $('#playOverlay').classList.remove('hidden');
      const rail = $('#playRail'); if (rail) rail.classList.remove('rail-hide'); // v90：全屏里一动鼠标互动栏跟着出来
      armIdleHide();
    }
  });
  // 播放页自动隐藏模式：悬停窄条展开侧栏；鼠标离开侧栏后自动收起
  $('#sidebar').addEventListener('mouseenter', () => {
    if (!$('#page-play').classList.contains('active') || S('sidebarMode') !== 'auto') return;
    $('#sidebar').classList.remove('collapsed');
    clearTimeout(hideTimer);
  });
  $('#sidebar').addEventListener('mouseleave', () => {
    if (!$('#page-play').classList.contains('active') || S('sidebarMode') !== 'auto') return;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => sideCollapse(true), 400);
  });
  bindPlayerExtras();
}

// 播放地址缓存（提前缓存集数）
const pbCache = new Map(); // epId -> playback
// 播放地址有时效，缓存封顶 60 条，超过淘汰最早的
function pbCacheSet(k, v) {
  if (pbCache.has(k)) pbCache.delete(k);
  else if (pbCache.size >= 60) pbCache.delete(pbCache.keys().next().value);
  pbCache.set(k, v);
}
let skipOutroFired = false;
let playToken = 0; // 播放会话令牌：换集竞态时旧视频的 ended/跳片尾不再重复切集
// v37：启动自动起播标记。自动起播不算用户观看：不写历史、不覆盖已有进度、不推进度
let autoStartMode = false;
let effDur = 0; // 有效总时长：视频元数据不可靠时用接口时长兜底
// v70：本地解密流不能原生定位。跳转时主进程按目标秒重新起一路流，视频元素从 0 播这一路；
// playBase = 这一路开头对应剧集的第几秒（整集时间 = playBase + v.currentTime）。
let playBase = 0;
let seekBusy = false;
let pendingSeek = null;
function absTime(v) {
  const el = v || $('#video');
  return playBase + ((el && isFinite(el.currentTime)) ? el.currentTime : 0);
}
function fmtClock(s) {
  s = Math.max(0, Math.floor(s || 0));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
// 进度条/快进快退的统一入口：本地解密流让主进程从目标秒重新起流，网页直链照旧设 currentTime
async function streamSeek(target) {
  const v = $('#video');
  const total = effDur || (playBase + (v.duration || 0)) || 0;
  target = Math.max(0, Math.min(total > 0 ? total - 0.3 : target, target));
  if (!currentPlayback || !(currentPlayback.protected && currentPlayback.contentKey)) return safeSeek(v, target);
  if (seekBusy) { pendingSeek = target; return true; } // 正在跳：记住最后一次，跳完接着跳
  seekBusy = true;
  try {
    const wasPaused = v.paused;
    const tok = playToken;
    const res = await window.hg.videoSeek(target);
    if (tok !== playToken) return true; // 期间换了集：不算失败，不弹提示
    if (!res || !res.src) return false;
    playBase = Math.max(0, Number(res.base) || 0);
    rendererDiag(['seek target=' + Math.round(target) + ' base=' + Math.round(playBase) + ' probed=' + (res && res.probed ? 'yes' : 'no')]); // v112：跳转基线与探测结果落诊断
    armPlayWatchdog(tok);
    v.addEventListener('loadedmetadata', function onSeekMeta() {
      v.removeEventListener('loadedmetadata', onSeekMeta);
      disarmPlayWatchdog(); hidePlayError();
    }, { once: true });
    setVideoSrc(v, res.src);
    v.dataset.tok = tok;
    v.playbackRate = S('playSpeed') || 1;
    const bg = $('#videoBg');
    if (S('blurFill') && bg) { setVideoSrc(bg, res.src); bg.play().catch(() => {}); }
    if (total) {
      $('#progressFill').style.width = Math.min(100, playBase / total * 100) + '%';
      $('#timeNow').textContent = fmtClock(playBase);
      $('#timeTotal').textContent = fmtClock(total);
    }
    if (!wasPaused) v.play().catch(() => {});
    return true;
  } catch (_) {
    return false;
  } finally {
    seekBusy = false;
    if (pendingSeek != null) {
      const next = pendingSeek;
      pendingSeek = null;
      streamSeek(next).then(ok => { if (!ok) seekTip(); });
    }
  }
}

// ---------- v48：只有流真的能定位才设 currentTime ----------
// 本地解密流是「从头到尾一条流」，不能定位（seekable 只有 [0,0]）；硬设 currentTime 等于
// 让播放器跳到它拿不到的位置——实测会停在黑画面不动。能定位的（如网页直链）照常跳。
function canSeekTo(v, t) {
  try {
    if (!v || !v.seekable || !v.seekable.length) return false;
    const end = v.seekable.end(v.seekable.length - 1);
    return end > 0 && end + 0.5 >= t;
  } catch (_) { return false; }
}
function safeSeek(v, t) {
  if (!canSeekTo(v, t)) return false;
  try { v.currentTime = t; return true; } catch (_) { return false; }
}
let _seekTipAt = 0;
function seekTip() {
  const now = Date.now();
  if (now - _seekTipAt < 3000) return;
  _seekTipAt = now;
  showToast('这一集暂时跳不过去，请稍后再试');
}

// ---------- 连播无缝切换：预载下一集到隐藏 video，播完直接换元素，避免黑屏 ----------
let preState = { epId: null, ready: false };

function resetPreload() {
  const pre = $('#videoPre');
  if (pre) { try { pre.pause(); } catch (_) {} pre.removeAttribute('src'); try { pre.load(); } catch (_) {} }
  preState = { epId: null, ready: false };
}

// 剩约 6 秒时预取下一集解密流并预载（不触碰正在播放的旧流）
async function maybePrefetchNext(v, total) {
  if (!total || !currentEps || currentEpIdx >= currentEps.length - 1) return;
  const t = playBase + v.currentTime;
  if (t < 1 || total - t > 6) return;
  const nxt = currentEps[currentEpIdx + 1];
  if (!nxt || preState.epId === nxt.id) return;
  preState = { epId: nxt.id, ready: false };
  try {
    let pb = pbCache.get(nxt.id);
    if (!pb) { pb = await window.hg.playback(nxt.id, currentSeries.id); if (pb && pb.source !== 'web') pbCacheSet(nxt.id, pb); }
    if (!pb || pb.source === 'web') return; // v47：标清兜底不预载、不缓存，留给正式播放再试高清
    const best = pickStream(pb) || pb.streams[pb.streams.length - 1]; // v110：预载同样避开本机解不了的 H.265 档
    const preR = (pb.protected && pb.contentKey) ? await window.hg.videoProxy(best.url, pb.contentKey, 'prefetch') : null;
    const url = preR ? (preR.src || preR) : best.url;
    if (preState.epId !== nxt.id) return; // 期间已换集
    const pre = $('#videoPre');
    pre.oncanplay = () => { if (preState.epId === nxt.id) preState.ready = true; };
    pre.onerror = () => { if (preState.epId === nxt.id) preState = { epId: null, ready: false }; };
    setVideoSrc(pre, url);
  } catch (e) {
    // 预载失败释放状态，下次 timeupdate 可重试；不影响当前播放
    if (preState.epId === nxt.id) preState = { epId: null, ready: false };
  }
}

// 新流已就绪：把预载元素转正（id 互换），旧元素隐藏释放，全程不清空画面
function swapToPreloaded() {
  const old = $('#video'), pre = $('#videoPre');
  if (!old || !pre) return false;
  stopNoPictureCheck(old); // v98：旧元素的检查先停掉，免得换位后还在空转
  old.id = 'videoPre';
  pre.id = 'video';
  try { old.pause(); } catch (_) {}
  old.removeAttribute('src');
  try { old.load(); } catch (_) {}
  old.classList.remove('pip-video');
  bindVideoEvents($('#video'));
  if (pipActive) { // 小窗连播：转正的新视频元素跟进小窗，并补上 pip-video 类（尺寸才不会被播放页样式撑爆）
    const nv = $('#video');
    nv.classList.remove('portrait', 'landscape');
    nv.classList.add('pip-video');
    $('#pipSlot').appendChild(nv);
  }
  if (window.hg.videoPromote) window.hg.videoPromote();
  preState = { epId: null, ready: false };
  return true;
}

// ---------- v46：播完一季自动接下一季 ----------
// 系列剧合集缓存：同一合集的每一季都指向同一份列表，播完找下一季不用再等接口
const seasonCache = new Map();
function cacheSeasons(seriesId, seasons) {
  if (!Array.isArray(seasons) || !seriesId) return;
  seasonCache.set(seriesId, seasons);
  seasons.forEach(s => { if (s && s.seriesId) seasonCache.set(s.seriesId, seasons); });
}

// 当前这一季播完：如果它是系列剧且后面还有已上线的季，就接着放下一季（返回 true 表示已接手）
// 没有下一季（已是最后一季 / 不是系列剧）返回 false，交回原来的「自动放下一部」
async function tryPlayNextSeason() {
  if (!currentSeries) return false;
  const myId = currentSeries.id;
  const tok = playToken;
  let seasons = seasonCache.get(myId);
  if (!seasons) {
    try { seasons = await window.hg.seasons(myId, { light: true }); } catch (e) { seasons = null; }
    if (playToken !== tok) return true; // 等待期间用户已点别的
    if (Array.isArray(seasons) && seasons.length) cacheSeasons(myId, seasons);
  }
  if (!seasons || seasons.length < 2) return false;
  const sorted = seasons.slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const pos = sorted.findIndex(s => s.seriesId === myId);
  if (pos < 0) return false;
  const rest = sorted.slice(pos + 1);
  if (!rest.length) return false; // 已经是最后一季
  const next = rest.find(s => (s.episodeCount || 0) > 0);
  if (!next) {
    // 后面有季但还没上线：停在这里提示，不换剧
    showToast('第' + (rest[0].index || (pos + 2)) + '季还没上线');
    return true;
  }
  try {
    const nextNo = next.index || (pos + 2);
    showToast('接着看第' + nextNo + '季' + (next.title ? ' · ' + next.title : ''));
    switchEpTab('eps');
    const epPanel = $('#epPanel'); if (epPanel) epPanel.classList.remove('open');
    await openDetail(next.seriesId, { silent: true }); // v105：自动换季不闪详情页
    if (playToken !== tok) return true;
    if (!currentSeries || currentSeries.id !== next.seriesId) return true;
    // v104：自动接下一季一律从这一季第 1 集从头播（startAt:0 绕开历史续播），
    // 不能拿这一季以前看过的集数（store.history）来跳，否则第二季播完会直接跳到第三季第9集
    playEpisode(0, { auto: true, startAt: 0 });
    return true;
  } catch (e) {
    return false;
  }
}

function bindVideoEvents(v) {
  // 两个视频元素互换身份复用，重复绑定会让一次 ended 连跳多集——只绑一次
  if (v.dataset.evBound) return;
  v.dataset.evBound = '1';
  // v48：媒体出错（解码失败/流中途断开）以前完全没接——画面会静默变黑停住、按钮变回 ▶，还没提示
  v.addEventListener('error', () => onVideoMediaError(v));
  // 视频元数据后到（时长逐渐修正）时同步有效总时长
  v.addEventListener('durationchange', () => {
    const full = playBase + v.duration;
    if (isFinite(v.duration) && v.duration > 0 && (!effDur || full > effDur)) effDur = full;
  });
  v.addEventListener('timeupdate', () => {
    const t = playBase + v.currentTime;
    const total = effDur || (playBase + v.duration);
    if (total) {
      $('#progressFill').style.width = Math.min(100, t / total * 100) + '%';
      $('#timeNow').textContent = fmtClock(t);
      $('#timeTotal').textContent = fmtClock(total);
    }
    spawnDanmaku(t);
    saveProgress();
    // 跳过片尾
    const so = S('skipOutro');
    if (so > 0 && !skipOutroFired && total && total - t <= so && t > 1) {
      skipOutroFired = true;
      if (currentEpIdx < currentEps.length - 1) playEpisode(currentEpIdx + 1, { auto: true });
    }
    // 连播预载：临近结尾提前拉起下一集
    maybePrefetchNext(v, total);
    // 黑边模糊填充背景层同步进度
    const bg = $('#videoBg');
    if (S('blurFill') && bg.src && !bg.paused !== !v.paused) { if (v.paused) bg.pause(); else bg.play().catch(() => {}); }
  });
  v.addEventListener('ended', async () => {
    // 旧会话的 ended（跳片尾已抢先切集）不再重复触发下一集
    if (Number(v.dataset && v.dataset.tok) !== playToken) return;
    if (currentEpIdx < currentEps.length - 1) { playEpisode(currentEpIdx + 1, { auto: true }); return; }
    // v46：这一季播完先接着放系列剧的下一季，不直接换剧
    if (await tryPlayNextSeason()) return;
    // 一部剧看完：自动放下一部
    if (S('autoNextSeries')) {
      try {
        // v41：从当前推荐流位置往后找没看过的；没有且还有下一页就先加载下一页再找
        const pickNext = () => {
          for (let i = Math.max(0, recIdx + 1); i < recItems.length; i++) {
            const x = recItems[i];
            if (x && x.id && !store.history[x.id] && x.id !== currentSeries.id) return i;
          }
          for (let i = 0; i < Math.min(recItems.length, Math.max(0, recIdx + 1)); i++) {
            const x = recItems[i];
            if (x && x.id && !store.history[x.id] && x.id !== currentSeries.id) return i;
          }
          return -1;
        };
        let nextIdx = pickNext();
        if (nextIdx < 0 && recHasMore) {
          await loadMoreDiscover();
          nextIdx = pickNext();
        }
        if (nextIdx >= 0) {
          // v40：自动接上的这部算推荐流里的一站，滚轮切剧位置跟着更新
          recIdx = nextIdx;
          const nextId = recItems[nextIdx].id;
          await openDetail(nextId, { silent: true }); playEpisode(0, { auto: true }); // v105：自动换剧不闪详情页
        }
      } catch (e) { /* 推荐失败就停在本集结束 */ }
    }
  });
}

// 测试钩子：验证脚本模拟「临近结尾」的时长窗口用，不影响正常功能
window.__hgTestHook = { getEffDur: () => effDur, setEffDur: x => { effDur = x; } };

// ---------- 弹幕（看远程弹幕 + 发弹幕） ----------
// v99：表情换成红果 App 自己那套（红果官网 8662 号表情，编号 1~53 与官方一致，共 53 个）。
// 弹幕/评论接口里的 [代号] 就是红果的写法；表情图内置在 renderer/assets/emoji/emoji_dr_<编号>.png，
// 这里的 emoji 字符只在图片没显示出来时兜底（alt）。
const DANMAKU_EMOJI = {
  微笑: { id: 1, emoji: '🙂' }, 偷笑: { id: 2, emoji: '🤭' }, 笑: { id: 3, emoji: '😄' }, 什么: { id: 4, emoji: '❓' }, 害羞: { id: 5, emoji: '😊' },
  爱慕: { id: 6, emoji: '😍' }, 飞吻: { id: 7, emoji: '😘' }, 奸笑: { id: 8, emoji: '😏' }, 尬笑: { id: 9, emoji: '😅' }, 思考: { id: 10, emoji: '🤔' },
  撇嘴: { id: 11, emoji: '😕' }, 做鬼脸: { id: 12, emoji: '😝' }, 酷: { id: 13, emoji: '😎' }, 翻白眼: { id: 14, emoji: '🙄' }, 惊呆: { id: 15, emoji: '😮' },
  震惊: { id: 16, emoji: '😱' }, 送心: { id: 17, emoji: '💗' }, 委屈: { id: 18, emoji: '🥺' }, 快哭了: { id: 19, emoji: '🥹' }, 笑哭: { id: 20, emoji: '😂' },
  哭: { id: 21, emoji: '😭' }, 大笑: { id: 22, emoji: '😆' }, 舔屏: { id: 23, emoji: '🤤' }, 怒: { id: 24, emoji: '😡' }, 捂脸: { id: 25, emoji: '🤦' },
  吐: { id: 26, emoji: '🤮' }, 恐惧: { id: 27, emoji: '😨' }, 抓狂: { id: 28, emoji: '😫' }, 敬礼: { id: 29, emoji: '🫡' }, 石化: { id: 30, emoji: '🗿' },
  ok: { id: 31, emoji: '👌' }, 赞: { id: 32, emoji: '👍' }, 爱心: { id: 33, emoji: '❤️' }, 伤心: { id: 34, emoji: '💔' }, kiss: { id: 35, emoji: '💋' },
  懂了: { id: 36, emoji: '💡' }, 探究: { id: 37, emoji: '🧐' }, 重拳出击: { id: 38, emoji: '👊' }, 吃瓜: { id: 39, emoji: '🍉' }, 盯: { id: 40, emoji: '👀' },
  你细品: { id: 41, emoji: '🧐' }, 赶稿中: { id: 42, emoji: '✍️' }, 注意: { id: 43, emoji: '⚠️' }, 饱了: { id: 44, emoji: '😋' }, 码住: { id: 45, emoji: '📌' },
  学会了: { id: 46, emoji: '📚' }, 顶帖: { id: 47, emoji: '🔝' }, 求爆更: { id: 48, emoji: '📣' }, 求关注: { id: 49, emoji: '🙏' }, 爽: { id: 50, emoji: '😆' },
  鼓掌: { id: 51, emoji: '👏' }, 没看够: { id: 52, emoji: '🥺' }, 送花: { id: 53, emoji: '🌹' },
};
const EMOJI_IMG_BASE = 'assets/emoji/emoji_dr_';
// 代号查表：大小写不敏感（官方有 ok、kiss 这类小写代号）
const EMOJI_INDEX = {};
for (const [name, info] of Object.entries(DANMAKU_EMOJI)) {
  const rec = { id: info.id, emoji: info.emoji, name };
  EMOJI_INDEX[name] = rec;
  EMOJI_INDEX[name.toLowerCase()] = rec;
}
function emojiImgSrc(id) { return EMOJI_IMG_BASE + id + '.png'; }
// 把弹幕文本拆成 {type:'text'|'emoji', value, id, name} 片段：红果 [代号] 转表情图，未知代号保留原文，去掉 \uFFFC 占位脏字符
function danmakuParts(text) {
  const s = String(text == null ? '' : text).replace(/\uFFFC/g, '');
  const parts = [];
  if (!s.trim()) return { parts, emojiCount: 0, textCount: 0, pureEmoji: false };
  const re = /\[([^\[\]]{1,10})\]/g;
  let last = 0, m, emojiCount = 0, textCount = 0;
  while ((m = re.exec(s))) {
    const info = EMOJI_INDEX[m[1]] || EMOJI_INDEX[m[1].toLowerCase()];
    if (!info) continue; // 未知代号：不切分，留在原文文本里
    if (m.index > last) { const tv = s.slice(last, m.index); parts.push({ type: 'text', value: tv }); if (tv.trim()) textCount += tv.trim().length; }
    parts.push({ type: 'emoji', value: info.emoji, id: info.id, name: info.name });
    emojiCount++;
    last = m.index + m[0].length;
  }
  if (last < s.length) { const tv = s.slice(last); parts.push({ type: 'text', value: tv }); if (tv.trim()) textCount += tv.trim().length; }
  return { parts, emojiCount, textCount, pureEmoji: emojiCount > 0 && textCount === 0 };
}
// 把弹幕文本安全渲染进元素（只用文本节点 + span/img，绝不拼 innerHTML）
function renderDanmakuInto(el, text) {
  const r = danmakuParts(text);
  if (!r.parts.length) return r;
  r.parts.forEach(p => {
    if (p.type === 'emoji') {
      const sp = document.createElement('span');
      sp.className = 'dm-emoji';
      sp.title = '[' + p.name + ']';
      const img = document.createElement('img');
      img.src = emojiImgSrc(p.id);
      img.alt = p.value;
      img.draggable = false;
      sp.appendChild(img);
      el.appendChild(sp);
    } else {
      el.appendChild(document.createTextNode(p.value));
    }
  });
  if (r.pureEmoji) el.classList.add('emoji-only');
  return r;
}
let danmakuList = [], danmakuPtr = 0, danmakuKey = '';
let dmTotal = 0; // v86：本集弹幕总数（接口统计，播放页右侧「弹幕」显示）
// v64：发弹幕——真发到红果（需要登录），同时在本地留一份：
// 发出的弹幕立刻在画面上飘一条，并按「剧集+播放时间」缓存，下次看同一集到同一时间点会重放；
// 远程列表晚点拉到同一条（按 comment_id）时去重，不会出现两遍。
const DM_MAX_LEN = 40;
const DM_STORE_MAX_EP = 200;   // 每集最多留 200 条本机缓存弹幕
const DM_STORE_MAX_KEYS = 300; // 最多留 300 集，超了淘汰最久没发的
let dmLastSent = { text: '', at: 0 };
let dmFlash = []; // v63：刚发出的弹幕，列表晚到时也标记已飘过，避免重弹一遍
let dmSending = false;
let dmEmojiOpen = false;
function dmLocalMap() {
  if (!store.localDanmaku || typeof store.localDanmaku !== 'object' || Array.isArray(store.localDanmaku)) store.localDanmaku = {};
  return store.localDanmaku;
}
function dmLocalList(key) {
  const m = dmLocalMap();
  return Array.isArray(m[key]) ? m[key] : [];
}
// 输入清洗：换行/制表折成空格，去掉控制字符和首尾空白
function dmCleanText(raw) {
  return String(raw == null ? '' : raw).replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
}
// 把本机缓存弹幕并进远程弹幕列表（按时间排序，mine 标记本人）
// v64：按 comment_id 去重——平台列表晚点拉到同一条时只留远程那条并标 mine
function dmMergeList(remote, locals) {
  const locs = locals || [];
  const localIds = new Set(locs.map(d => d && d.id).filter(Boolean));
  const localKeys = new Set(locs.filter(d => d && !d.id).map(d => d.ms + '|' + d.text));
  const remoteIds = new Set((remote || []).map(d => d && d.id).filter(Boolean));
  const remoteKeys = new Set((remote || []).map(d => d && (d.ms + '|' + d.text)));
  const out = (remote || []).map(d => ({
    id: (d && d.id) || '', text: d.text, ms: d.ms,
    mine: !!((d && d.id && localIds.has(d.id)) || (d && localKeys.has(d.ms + '|' + d.text))),
  }));
  for (const d of locs) {
    if (d && d.id && remoteIds.has(d.id)) continue;
    if (d && !d.id && remoteKeys.has(d.ms + '|' + d.text)) continue; // 没拿到 comment_id 的按时间+文本去重
    out.push({ id: (d && d.id) || '', text: d.text, ms: d.ms, mine: true });
  }
  return out.sort((a, b) => a.ms - b.ms);
}
// 保存一条本机缓存弹幕（每集封顶 200 条、最多 300 集）
function dmSaveLocal(key, text, ms, id, now) {
  const map = dmLocalMap();
  const list = Array.isArray(map[key]) ? map[key] : (map[key] = []);
  list.push({ text, ms, at: now, id: id || '' });
  if (list.length > DM_STORE_MAX_EP) list.splice(0, list.length - DM_STORE_MAX_EP);
  const keys = Object.keys(map);
  if (keys.length > DM_STORE_MAX_KEYS) {
    keys.sort((a, b) => {
      const la = map[a] && map[a].length ? map[a][map[a].length - 1].at || 0 : 0;
      const lb = map[b] && map[b].length ? map[b][map[b].length - 1].at || 0 : 0;
      return la - lb;
    });
    while (keys.length > DM_STORE_MAX_KEYS) delete map[keys.shift()];
  }
  window.hg.dataSave(store);
}
// 按时间插进当前播放列表，返回新的指针位置（刚发的这条不再重复弹）
function dmInsertSorted(list, item, ptr) {
  let i = list.length;
  while (i > 0 && list[i - 1].ms > item.ms) i--;
  list.splice(i, 0, item);
  return i <= ptr ? ptr + 1 : ptr;
}
// v44：弹幕轨道分配（原来 5 条轨道纯随机落点，同轨道撞上就叠字）。
// 现在按画面高度算轨道数，逐条挑「已经空出来」的轨道；同一轨道要等上一条的尾巴
// 完全进入画面并留出间距才放下一条，实在排不开就等最早空出的那条（最多等 0.9 秒）。
const DM_LINE_H = 32;      // 行高（含间距）
const DM_GAP_PX = 28;      // 同轨道前后两条的最小水平间距
const DM_MAX_TRACKS = 12;
let dmTrackFree = [];      // 每条轨道下一次可放弹幕的时间（performance.now 口径，毫秒）
let dmTimers = [];
let dmRunId = 0;
function dmClearTimers() {
  dmRunId++;
  dmTimers.forEach(clearTimeout);
  dmTimers = [];
  dmTrackFree = [];
}
function volIco(muted, v) { return (muted || Number(v) === 0) ? 'vol-mute' : (Number(v) < 50 ? 'vol-low' : 'vol'); }
function updateDanmakuBtn() { updateRail(); } // v91：右上角弹幕按钮已去掉，图标状态改由右侧互动栏体现
async function loadDanmaku() {
  danmakuList = []; danmakuPtr = 0; danmakuKey = '';
  dmLastT = -1; // v106：换集后时间基线重来，别把上一集的时间跳变误判成拖动
  dmTotal = 0;
  closeDmEmoji();
  dmClearTimers();
  $('#danmakuLayer').innerHTML = '';
  updateRail();
  if (!currentSeries || !currentEps[currentEpIdx]) return;
  const key = currentSeries.id + '/' + currentEps[currentEpIdx].id;
  const tok = playToken; // v111：等待期间又换集/换剧就作废，别把旧集弹幕挂到新画面上
  danmakuKey = key;
  let list = [], total = 0;
  try {
    const r = await window.hg.danmaku({ seriesId: currentSeries.id, episodeId: currentEps[currentEpIdx].id });
    // v86：主进程现在返回 { items, total }；老版本/测试桩可能还返回纯数组，两种都认
    if (Array.isArray(r)) list = r;
    else if (r) { list = r.items || []; total = Number(r.total) || 0; }
  } catch (e) { /* 拉不到就没有远程弹幕，本机弹幕照常显示 */ }
  if (danmakuKey !== key || playToken !== tok) return; // 等待期间已换集
  dmTotal = total || list.length;
  updateRail();
  const merged = dmMergeList(list, dmLocalList(key)); // v64：远程 + 本机缓存合并，按时间排序
  const nowMs = Date.now();
  dmFlash = dmFlash.filter(f => nowMs - f.at < 10000);
  for (const it of merged) {
    if (it.mine && dmFlash.some(f => f.key === key && f.ms === it.ms && f.text === it.text)) it.sent = true;
  }
  danmakuList = merged;
  danmakuPtr = 0;
  rendererDiag(['dm-load ep=' + (currentEps[currentEpIdx] ? currentEps[currentEpIdx].id : '?') + ' n=' + merged.length + '/' + dmTotal + ' span=' + (merged.length ? Math.round(merged[0].ms / 1000) + '-' + Math.round(merged[merged.length - 1].ms / 1000) + 's' : '-') + ' base=' + Math.round(playBase) + ' t=' + Math.round(absTime())]); // v112：弹幕列表覆盖范围与当时基线落诊断
}
// 把已测好宽度的弹幕从右往左推出去（延迟启动的也走这里）
function dmLaunch(el, track, dist, dur) {
  el.style.top = (track * DM_LINE_H + 8) + 'px';
  el.style.transition = `transform ${dur}s linear`;
  el.style.visibility = '';
  requestAnimationFrame(() => { el.style.transform = `translateX(-${dist}px)`; });
  setTimeout(() => el.remove(), dur * 1000 + 200);
}
// 把一条弹幕放进弹幕层并分配轨道（mine=true 用本人样式）
function dmFire(text, mine) {
  if (!S('danmakuOn')) return false;
  if (!$('#page-play').classList.contains('active')) return false; // 不在播放页（含小窗）时弹幕层不可见，跳过省开销
  const layer = $('#danmakuLayer');
  if (!layer) return false;
  const el = document.createElement('div');
  el.className = 'danmaku' + (mine ? ' mine' : '');
  const dmr = renderDanmakuInto(el, text); // v38：[捂脸] 等代号转 emoji，安全文本节点拼装
  if (!dmr.parts.length) return false; // 去掉 \uFFFC 后是空的就不显示
  el.style.visibility = 'hidden'; // 先量宽度再决定放哪条轨道
  layer.appendChild(el);
  const w = el.offsetWidth || 80;
  const dist = layer.clientWidth + w + 60;
  const dur = Math.max(6, dist / 130);
  const speed = dist / dur; // px/s（实际速度，窄画面时 dur 会被下限抬高）
  const busyMs = (w + DM_GAP_PX) / speed * 1000; // 这条弹幕占住轨道的时长
  const layerH = layer.clientHeight || 360;
  const trackCount = Math.max(2, Math.min(DM_MAX_TRACKS, Math.floor((layerH - 8) / DM_LINE_H)));
  while (dmTrackFree.length < trackCount) dmTrackFree.push(0);
  const now = performance.now();
  let pick = -1, minFree = Infinity, minIdx = 0;
  for (let i = 0; i < trackCount; i++) {
    const freeAt = dmTrackFree[i] || 0;
    if (freeAt <= now) { pick = i; break; }
    if (freeAt < minFree) { minFree = freeAt; minIdx = i; }
  }
  if (pick >= 0) {
    dmTrackFree[pick] = now + busyMs;
    dmLaunch(el, pick, dist, dur);
  } else if (minFree - now <= 900) {
    // 轨道都还占着：排到最早空出来的那条（最多等 0.9 秒），等不到就丢弃，绝不叠字
    dmTrackFree[minIdx] = minFree + busyMs;
    const runId = dmRunId;
    dmTimers.push(setTimeout(() => {
      if (runId !== dmRunId) { el.remove(); return; }
      dmLaunch(el, minIdx, dist, dur);
    }, Math.max(0, minFree - now)));
  } else {
    el.remove();
  }
  return true;
}
let dmLastT = -1; // v106：上一档的播放时间，用来发现拖动进度条/续播造成的时间跳变
function spawnDanmaku(t) {
  if (!S('danmakuOn') || !danmakuList.length) return;
  if (!$('#page-play').classList.contains('active')) return; // 不在播放页（含小窗）时弹幕层不可见，跳过省开销
  // v106：拖动进度条（含本地解密流按秒重起流）后，把弹幕指针重新对齐到新位置——
  // 不对齐的话往回拖时指针还停在老位置，中间的弹幕整段消失；屏幕上飘着的也还是跳转前的旧弹幕
  if (dmLastT >= 0 && Math.abs(t - dmLastT) > 2) {
    rendererDiag(['dm-realign ' + Math.round(dmLastT) + '→' + Math.round(t) + ' n=' + danmakuList.length]); // v112：时间跳变重新对齐落诊断
    let lo = 0, hi = danmakuList.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (danmakuList[mid].ms / 1000 < t - 0.05) lo = mid + 1; else hi = mid; }
    danmakuPtr = lo;
    dmClearTimers();
    $('#danmakuLayer').innerHTML = '';
  }
  dmLastT = t;
  while (danmakuPtr < danmakuList.length && danmakuList[danmakuPtr].ms / 1000 <= t) {
    const d = danmakuList[danmakuPtr++];
    if (d.sent) continue; // v63：刚在本机发出去的，已经直接飘过了
    if (t - d.ms / 1000 > 2) continue; // 拖动进度条后跳过过点的
    if (!d.text) continue;
    dmFire(d.text, !!d.mine);
  }
}
// v63：发弹幕输入框字数
function updateDmLen() {
  const inp = $('#dmInput'), el = $('#dmLen');
  if (inp && el) el.textContent = inp.value.length + '/' + DM_MAX_LEN;
}
// v64：发一条弹幕——POST 到红果，成功后立刻飘出来并写本机缓存
async function sendDanmaku() {
  const inp = $('#dmInput');
  if (!inp || dmSending) return false;
  const text = dmCleanText(inp.value);
  if (!text) { showToast('先输入弹幕内容'); return false; }
  if (text.length > DM_MAX_LEN) { showToast('弹幕最多 ' + DM_MAX_LEN + ' 个字'); return false; }
  if (!currentSeries || !currentEps[currentEpIdx]) { showToast('先播放一集再发弹幕'); return false; }
  if (miniActive) { showToast('悬浮小窗播放时不能发弹幕'); return false; }
  const now = Date.now();
  if (dmLastSent.text === text && now - dmLastSent.at < 1200) return false; // 手快连点不重复发
  const seriesId = currentSeries.id, epId = currentEps[currentEpIdx].id;
  const key = seriesId + '/' + epId;
  const v = $('#video');
  const ms = Math.max(0, Math.round((isFinite(v.currentTime) ? (playBase + v.currentTime) : 0) * 1000));
  const btn = $('#dmSendBtn');
  dmSending = true;
  if (btn) btn.textContent = '发送中';
  let res;
  try {
    res = await window.hg.danmakuSend({ seriesId, episodeId: epId, text, offsetMs: ms });
  } catch (e) { res = { ok: false, error: '发送失败，请检查网络后重试' }; }
  dmSending = false;
  if (btn) btn.textContent = '发送';
  if (!res || !res.ok) {
    if (res && res.needLogin) {
      if (window.hg.accountSmsWindow) openSmsWindow(res.error || '登录后才能发弹幕');
      else if (window.hg.accountLogin) openLoginWindow(res.error || '登录后才能发弹幕');
      else showToast(res.error || '登录后才能发弹幕');
    } else {
      showToast('弹幕没发出去：' + ((res && res.error) || '请稍后重试'));
    }
    return false;
  }
  if (!S('danmakuOn')) { saveSetting('danmakuOn', true); updateDanmakuBtn(); showToast('已打开弹幕'); }
  dmSaveLocal(key, text, ms, res.id, now);
  dmLastSent = { text, at: now };
  dmFlash = dmFlash.filter(f => now - f.at < 10000);
  dmFlash.push({ key, ms, text, at: now });
  // 发送期间可能已经换集：只在同一集时立刻飘出来
  if (danmakuKey === key) {
    danmakuPtr = dmInsertSorted(danmakuList, { id: res.id || '', text, ms, mine: true, sent: true }, danmakuPtr);
    dmFire(text, true);
  }
  if (dmCleanText(inp.value) === text) inp.value = '';
  updateDmLen();
  closeDmEmoji();
  inp.focus();
  showToast('弹幕已发送');
  return true;
}
// v64：弹幕表情面板——点表情往输入框光标处插 [代号]（红果弹幕就是这个写法），发送后按红果表情图显示
// v99：面板换成红果 App 同款表情图（53 个，顺序按官方编号）
function emojiPanelItem(name, info) {
  const it = document.createElement('span');
  it.className = 'dm-emoji-item';
  it.title = name;
  it.dataset.code = name;
  const img = document.createElement('img');
  img.src = emojiImgSrc(info.id);
  img.alt = info.emoji;
  img.draggable = false;
  it.appendChild(img);
  return it;
}
function buildDmEmojiPanel() {
  const panel = $('#dmEmojiPanel');
  if (!panel || panel.childElementCount) return;
  for (const [name, info] of Object.entries(DANMAKU_EMOJI)) {
    const it = emojiPanelItem(name, info);
    it.addEventListener('click', e => { e.stopPropagation(); insertDmEmoji(name); });
    panel.appendChild(it);
  }
}
function toggleDmEmoji(force) {
  const panel = $('#dmEmojiPanel'), btn = $('#dmEmojiBtn');
  if (!panel) return;
  buildDmEmojiPanel();
  dmEmojiOpen = typeof force === 'boolean' ? force : !dmEmojiOpen;
  panel.classList.toggle('open', dmEmojiOpen);
  if (btn) btn.classList.toggle('on', dmEmojiOpen);
  if (dmEmojiOpen) clearTimeout(hideTimer);
}
function closeDmEmoji() { if (dmEmojiOpen) toggleDmEmoji(false); }
function insertDmEmoji(name) {
  const inp = $('#dmInput');
  if (!inp) return false;
  const token = '[' + name + ']';
  const start = typeof inp.selectionStart === 'number' ? inp.selectionStart : inp.value.length;
  const end = typeof inp.selectionEnd === 'number' ? inp.selectionEnd : inp.value.length;
  const next = inp.value.slice(0, start) + token + inp.value.slice(end);
  if (next.length > DM_MAX_LEN) { showToast('弹幕最多 ' + DM_MAX_LEN + ' 个字'); return false; }
  inp.value = next;
  const pos = start + token.length;
  try { inp.setSelectionRange(pos, pos); } catch (e) { /* 输入框未聚焦时忽略 */ }
  updateDmLen();
  inp.focus();
  return true;
}
function bindDanmakuSend() {
  const inp = $('#dmInput'), btn = $('#dmSendBtn'), emojiBtn = $('#dmEmojiBtn');
  if (!inp || !btn) return;
  inp.addEventListener('input', updateDmLen);
  inp.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return; // 中文输入法选词时的回车不算发送
    if (e.key === 'Escape') { closeDmEmoji(); return; }
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); sendDanmaku(); }
  });
  // 正在打字时别把控制条自动收走
  inp.addEventListener('focus', () => { clearTimeout(hideTimer); });
  btn.addEventListener('click', e => { e.stopPropagation(); sendDanmaku(); });
  if (emojiBtn) emojiBtn.addEventListener('click', e => { e.stopPropagation(); toggleDmEmoji(); });
  document.addEventListener('click', e => {
    if (dmEmojiOpen && !e.target.closest('#dmEmojiWrap')) closeDmEmoji();
  });
  updateDmLen();
}

// ---------- v86：播放页右侧互动栏 + 评论抽屉 ----------
// 点赞/评论/收藏/弹幕数量来自接口；点赞接口还没找到，点了只提示、不伪造成功。
// 评论：列表走 comment/list（comment_type=21，匿名可取、cursor 可翻页），发送走 comment/add（要登录）。
const CM_MAX_LEN = 200;
let cmLast = { text: '', at: 0 };
const cmState = { open: false, key: '', items: [], offset: 0, cursor: '', src: '', total: 0, hasMore: false, loading: false, loadingMore: false, error: '', reqId: 0, sending: false, emojiOpen: false, loaded: false };

function fmtCount(n) {
  n = Number(n) || 0;
  if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return String(n);
}
function updateRail() {
  const ep = (currentSeries && currentEps[currentEpIdx]) ? currentEps[currentEpIdx] : null;
  const likeEl = $('#railLikeNum'), cmEl = $('#railCommentNum'), favEl = $('#railFavNum'), dmEl = $('#railDmNum');
  if (likeEl) likeEl.textContent = ep ? fmtCount(ep.digg_count || 0) : '';
  if (cmEl) cmEl.textContent = ep ? fmtCount(ep.comment_count || 0) : '';
  const faved = !!(currentSeries && store.favorites && store.favorites[currentSeries.id]);
  const follow = currentSeries ? (Number(currentSeries.follow_count) || 0) : 0;
  if (favEl) favEl.textContent = currentSeries ? fmtCount(follow + (faved ? 1 : 0)) : '';
  const railFav = $('#railFav');
  if (railFav) { setIco(railFav, faved ? 'star-fill' : 'star'); railFav.classList.toggle('on', faved); }
  // v103：单集书签——只亮当前这一集记没记
  const railMark = $('#railMark');
  if (railMark) {
    const marked = !!(ep && ep.id && store.epMarks && store.epMarks[ep.id]);
    setIco(railMark, marked ? 'bookmark-fill' : 'bookmark');
    railMark.classList.toggle('on', marked);
    railMark.title = marked ? '已记为单集书签，再点一下取消' : '单集书签：只记下这一集';
  }
  if (dmEl) dmEl.textContent = ep ? fmtCount(dmTotal) : '';
  const railDm = $('#railDm');
  if (railDm) { railDm.classList.toggle('on', !!S('danmakuOn')); railDm.title = S('danmakuOn') ? '弹幕已开，点一下关掉' : '弹幕已关，点一下打开'; }
  const railHide = $('#railHide');
  if (railHide) {
    const hid = !!(currentSeries && store.notInterested && store.notInterested[currentSeries.id]);
    railHide.classList.toggle('on', hid);
    railHide.title = hid ? '已标不感兴趣，再点一下取消' : '不感兴趣';
    const lbl = railHide.querySelector('.rail-label');
    if (lbl) lbl.textContent = hid ? '取消屏蔽' : '不感兴趣';
  }
}
function toggleDanmaku() {
  saveSetting('danmakuOn', !S('danmakuOn'));
  updateDanmakuBtn();
  if (!S('danmakuOn')) { dmClearTimers(); $('#danmakuLayer').innerHTML = ''; }
  else if (!danmakuList.length) loadDanmaku();
  updateRail();
  showToast(S('danmakuOn') ? '弹幕已打开' : '弹幕已关闭');
}
// v95：红果没开放给「整部剧 / 单集」点赞的接口（App 和官网都只能看点赞数），点了不能假装成功；
// 能点的是评论的赞——在评论抽屉里每条评论右边。
function railLikeHint() {
  showToast('红果还没开放给剧集点赞，评论里的赞可以点（点右边「评论」进去）');
}
function shareUrl() {
  if (!currentSeries || !currentSeries.id) return '';
  return 'https://hongguoduanju.com/detail?series_id=' + encodeURIComponent(String(currentSeries.id));
}
function shareText() {
  if (!currentSeries) return '';
  const ep = currentEps[currentEpIdx];
  const epTxt = (ep && ep.title) || ('第' + (currentEpIdx + 1) + '集');
  const url = shareUrl();
  return '《' + (currentSeries.title || '红果短剧') + '》' + epTxt + '，挺好看的，推荐给你～' + (url ? '\n' + url : '');
}
// v95：分享弹窗——文案带红果官网的剧集链接，朋友点开就能看
function openShare() {
  if (!currentSeries) return;
  const box = $('#shareText');
  if (box) box.textContent = shareText();
  const m = $('#shareModal');
  if (m) m.style.display = 'flex';
}
function closeShare() { const m = $('#shareModal'); if (m) m.style.display = 'none'; }
function railShare() { openShare(); }
function bindShareModal() {
  const m = $('#shareModal');
  if (!m) return;
  const close = $('#shareClose');
  if (close) close.addEventListener('click', e => { e.stopPropagation(); closeShare(); });
  m.addEventListener('click', e => { if (e.target === m) closeShare(); });
  const copyAll = $('#shareCopyAll'), copyLink = $('#shareCopyLink');
  if (copyAll) copyAll.addEventListener('click', async e => {
    e.stopPropagation();
    const txt = shareText();
    try { await window.hg.copyText(txt); showToast('文案和链接已复制，发给朋友就行'); }
    catch (err) { showToast('复制没成功，手动选中上面的文字复制一下'); }
  });
  if (copyLink) copyLink.addEventListener('click', async e => {
    e.stopPropagation();
    const url = shareUrl();
    if (!url) { showToast('这部剧还没有链接'); return; }
    try { await window.hg.copyText(url); showToast('链接已复制，发给朋友点开就能看'); }
    catch (err) { showToast('复制没成功，手动选中上面的链接复制一下'); }
  });
}
// v88：不感兴趣改成可取消——再点一下同一个按钮就恢复；设置页也能一键全部恢复
let hiddenRecCache = {}; // id -> { item, index }：刚被移出推荐流的剧，取消时放回原位
function markNotInterested() {
  if (!currentSeries || !currentSeries.id) return;
  const id = String(currentSeries.id);
  if (!store.notInterested || typeof store.notInterested !== 'object') store.notInterested = {};
  if (store.notInterested[id]) {
    delete store.notInterested[id];
    window.hg.dataSave(store);
    const hit = hiddenRecCache[id];
    if (hit && hit.item && !recItems.some(x => x && String(x.id) === id)) {
      recItems.splice(Math.min(hit.index, recItems.length), 0, hit.item);
      recIdx = -1;
      renderGrid($('#recGrid'), recItems, { feed: true });
      renderRecMore();
    }
    delete hiddenRecCache[id];
    updateRail();
    showToast('已取消不感兴趣，这部剧会继续推荐给你');
    return;
  }
  store.notInterested[id] = Date.now();
  window.hg.dataSave(store);
  const idx = recItems.findIndex(x => x && String(x.id) === id);
  if (idx >= 0) hiddenRecCache[id] = { item: recItems[idx], index: idx };
  const before = recItems.length;
  recItems = recItems.filter(x => x && String(x.id) !== id);
  if (recItems.length !== before) {
    recIdx = -1;
    renderGrid($('#recGrid'), recItems, { feed: true });
    renderRecMore();
  }
  updateRail();
  showToast('已记下，不再推荐这部剧；再点一下可以取消');
}
// v88：设置页「不感兴趣的剧」一栏 + 一键全部恢复
function renderNotInterestedRow() {
  const desc = $('#notInterestedDesc'), btn = $('#btnClearNotInterested');
  const n = (store.notInterested && typeof store.notInterested === 'object') ? Object.keys(store.notInterested).length : 0;
  if (desc) desc.textContent = n ? ('已屏蔽 ' + n + ' 部剧，不再出现在推荐流里') : '没有屏蔽的剧；点播放页右侧「不感兴趣」会记到这里';
  if (btn) btn.style.display = n ? '' : 'none';
}
function clearAllNotInterested() {
  const n = (store.notInterested && typeof store.notInterested === 'object') ? Object.keys(store.notInterested).length : 0;
  if (!n) { showToast('还没有屏蔽过剧'); return; }
  store.notInterested = {};
  window.hg.dataSave(store);
  hiddenRecCache = {};
  renderNotInterestedRow();
  updateRail();
  showToast('已恢复 ' + n + ' 部剧的推荐');
  loadDiscover();
}
function bindRail() {
  const bind = (sel, fn) => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('click', e => { e.stopPropagation(); fn(); });
  };
  bind('#railLike', railLikeHint);
  bind('#railComment', () => openComments());
  bind('#railFav', () => toggleFav());
  bind('#railMark', () => toggleEpMark()); // v103：单集书签
  bind('#railDm', () => toggleDanmaku());
  bind('#railShare', railShare);
  bind('#railDownload', () => downloadCurrent());
  bind('#railHide', markNotInterested);
  updateRail();
}

function cmFmtDate(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n < 100000000000 ? n * 1000 : n);
  if (isNaN(d.getTime())) return '';
  const p = x => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function cmUpdateLen() {
  const inp = $('#cmInput'), el = $('#cmLen');
  if (!inp || !el) return;
  el.textContent = String(inp.value.length) + '/' + CM_MAX_LEN;
}
function cmTitleUpdate() {
  const t = $('#cmTitle');
  if (!t) return;
  const ep = (currentSeries && currentEps[currentEpIdx]) ? currentEps[currentEpIdx] : null;
  const sameKey = !!(ep && currentSeries && cmState.key === (currentSeries.id + '/' + ep.id));
  // v87：列表接口返回的 total_count 才是这一集真正能看到的条数，没加载完先用剧集自带的评论数垫着
  const total = (sameKey && cmState.total) || (ep && Number(ep.comment_count)) || cmState.items.length;
  t.textContent = '评论' + (total ? ' · ' + fmtCount(total) : '');
}
function cmItemEl(c) {
  const it = document.createElement('div');
  it.className = 'cm-item';
  const av = document.createElement('div');
  av.className = 'cm-avatar';
  if (c.avatar) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = coverSrc(c.avatar);
    img.addEventListener('error', () => { img.remove(); av.classList.add('ic'); av.innerHTML = ico('user'); });
    av.appendChild(img);
  } else {
    av.classList.add('ic');
    av.innerHTML = ico('user');
  }
  const main = document.createElement('div');
  main.className = 'cm-main';
  const nick = document.createElement('div');
  nick.className = 'cm-nick';
  nick.textContent = c.nickname || '红果用户';
  const txt = document.createElement('div');
  txt.className = 'cm-text';
  renderDanmakuInto(txt, c.text || ''); // 评论里的 [代号] 和弹幕同一套表情
  const meta = document.createElement('div');
  meta.className = 'cm-meta';
  const dt = document.createElement('span');
  dt.textContent = cmFmtDate(c.ts);
  meta.appendChild(dt);
  const rep = document.createElement('span');
  rep.className = 'cm-reply';
  rep.textContent = '回复';
  rep.addEventListener('click', e => {
    e.stopPropagation();
    cmInsertToken('@' + (c.nickname || '红果用户') + ' ');
    showToast('已经 @ 上这位朋友，接着写你的回复就行');
  });
  meta.appendChild(rep);
  main.appendChild(nick); main.appendChild(txt); main.appendChild(meta);
  if (Number(c.replyShowCount) > 0) {
    // v87：回复列表接上官网 comment-replies 接口，点开就地展开
    const more = document.createElement('div');
    more.className = 'cm-reply cm-reply-toggle';
    const n = Number(c.replyShowCount) || 0;
    let box = null, loaded = false, open = false, loading = false;
    const label = () => '展开 ' + fmtCount(n) + ' 条回复';
    more.textContent = label();
    more.addEventListener('click', async e => {
      e.stopPropagation();
      if (open) { open = false; if (box) box.style.display = 'none'; more.textContent = label(); return; }
      open = true; if (box) box.style.display = '';
      more.textContent = '收起回复';
      if (loaded || loading) return;
      loading = true;
      let r = null;
      try {
        r = await window.hg.commentReplies({ commentId: c.id, seriesId: (currentSeries && currentSeries.id) || '', scope: 'episode', offset: 0, count: 20 });
      } catch (e2) { r = { ok: false }; }
      loading = false;
      if (!r || !r.ok) { open = false; more.textContent = label(); showToast((r && r.error) || '回复加载失败，请稍后重试'); return; }
      loaded = true;
      const list = r.items || [];
      if (!box) { box = document.createElement('div'); box.className = 'cm-replies'; main.insertBefore(box, more); }
      box.innerHTML = '';
      if (!list.length) { box.textContent = '暂时没有可显示的回复'; }
      list.forEach(x => {
        const row = document.createElement('div');
        row.className = 'cm-reply-item';
        const who = document.createElement('span');
        who.className = 'cm-reply-nick';
        who.textContent = (x.nickname || '红果用户') + '：';
        const body = document.createElement('span');
        body.className = 'cm-reply-text';
        renderDanmakuInto(body, x.text || '');
        row.appendChild(who); row.appendChild(body);
        box.appendChild(row);
      });
    });
    main.appendChild(more);
  }
  const side = document.createElement('div');
  side.className = 'cm-side';
  const like = document.createElement('span');
  like.className = 'ic';
  like.innerHTML = ico(c.userDigg ? 'heart-fill' : 'heart');
  const cnt = document.createElement('span');
  cnt.textContent = fmtCount(c.diggCount || 0);
  side.appendChild(like); side.appendChild(cnt);
  const canLike = c.src === 'app' && /^\d{1,24}$/.test(String(c.id || ''));
  if (canLike) {
    side.classList.add('cm-like');
    side.classList.toggle('on', !!c.userDigg);
    side.title = c.userDigg ? '取消赞' : '给这条评论点赞';
    side.addEventListener('click', e => { e.stopPropagation(); cmToggleLike(c, side, like, cnt); });
  } else {
    side.title = '这条评论暂时点不了赞';
    side.addEventListener('click', e => { e.stopPropagation(); showToast('这条评论暂时点不了赞，刷新一下评论列表再试'); });
  }
  it.appendChild(av); it.appendChild(main); it.appendChild(side);
  return it;
}
// v95：给评论点赞 / 取消赞（红果 App 评论接口，需要登录红果账号）
async function cmToggleLike(c, side, like, cnt) {
  if (!c || c.likeBusy) return;
  if (!currentSeries || !currentEps[currentEpIdx]) return;
  const want = !c.userDigg;
  c.likeBusy = true;
  side.classList.add('busy');
  let res;
  try {
    res = await window.hg.commentLike({
      seriesId: currentSeries.id, episodeId: currentEps[currentEpIdx].id,
      commentId: c.id, liked: want
    });
  } catch (e) { res = { ok: false, error: '点赞失败，请检查网络后重试' }; }
  c.likeBusy = false;
  side.classList.remove('busy');
  if (!res || !res.ok) {
    if (res && res.needLogin) {
      if (window.hg.accountSmsWindow) openSmsWindow(res.error || '登录后才能给评论点赞');
      else showToast(res.error || '登录后才能给评论点赞');
    } else {
      showToast((res && res.error) || '点赞失败，请稍后重试');
    }
    return;
  }
  c.userDigg = want;
  const n = Number(c.diggCount) || 0;
  c.diggCount = want ? n + 1 : Math.max(0, n - 1);
  if (like) like.innerHTML = ico(c.userDigg ? 'heart-fill' : 'heart');
  if (cnt) cnt.textContent = fmtCount(c.diggCount || 0);
  side.classList.toggle('on', !!c.userDigg);
  side.title = c.userDigg ? '取消赞' : '给这条评论点赞';
  showToast(want ? '已点赞' : '已取消赞');
}
function cmRender() {
  const list = $('#cmList');
  if (!list) return;
  list.innerHTML = '';
  if (!cmState.items.length) {
    const d = document.createElement('div');
    if (cmState.error) {
      d.className = 'cm-state retry';
      d.textContent = cmState.error + '，点这里重试';
      d.addEventListener('click', () => cmLoad(true));
    } else {
      d.className = 'cm-state';
      d.textContent = (cmState.loading || !cmState.loaded) ? '评论加载中…' : '还没有人评论，来抢个沙发';
    }
    list.appendChild(d);
    return;
  }
  cmState.items.forEach(c => list.appendChild(cmItemEl(c)));
  if (cmState.loadingMore) {
    const d = document.createElement('div');
    d.className = 'cm-state';
    d.textContent = '加载中…';
    list.appendChild(d);
  } else if (cmState.hasMore) {
    const d = document.createElement('div');
    d.className = 'cm-more';
    d.textContent = '加载更多评论';
    d.addEventListener('click', () => cmLoad(false));
    list.appendChild(d);
  } else {
    const d = document.createElement('div');
    d.className = 'cm-state';
    d.textContent = '没有更多评论了';
    list.appendChild(d);
  }
}
async function cmLoad(reset) {
  const series = currentSeries, ep = currentEps[currentEpIdx];
  if (!series || !ep) return;
  if (!reset && (cmState.loading || cmState.loadingMore || !cmState.hasMore)) return;
  if (reset) {
    cmState.items = []; cmState.offset = 0; cmState.cursor = ''; cmState.src = ''; cmState.total = 0; cmState.hasMore = false; cmState.error = '';
    cmState.loaded = false; cmState.loading = true; cmState.loadingMore = false;
  } else {
    cmState.loadingMore = true;
  }
  cmState.key = series.id + '/' + ep.id;
  const reqId = ++cmState.reqId;
  cmTitleUpdate();
  cmRender();
  let r;
  try {
    r = await window.hg.comments({
      seriesId: series.id, episodeId: ep.id, scope: 'episode',
      offset: reset ? 0 : cmState.offset,
      cursor: reset ? '' : (cmState.cursor || ''),
      count: 20
    });
  } catch (e) { r = { ok: false, error: '评论加载失败，请稍后重试' }; }
  if (reqId !== cmState.reqId) return; // 期间换了集/重新加载，这次结果作废
  cmState.loading = false; cmState.loadingMore = false;
  if (!r || !r.ok) {
    if (reset) { cmState.error = (r && r.error) || '评论加载失败，请稍后重试'; cmState.loaded = false; }
    else showToast((r && r.error) || '加载更多评论失败，请稍后重试');
    cmRender();
    return;
  }
  const got = (r.items || []).filter(x => x && x.id && !cmState.items.some(y => y.id === x.id));
  cmState.items = reset ? got : cmState.items.concat(got);
  cmState.src = r.src || cmState.src || 'web';
  cmState.cursor = r.cursor || '';
  cmState.offset = Number(r.offset) || (cmState.offset + (r.items || []).length);
  if (Number(r.total) > 0) {
    cmState.total = Number(r.total);
    // 列表条数和互动栏上的评论数用同一个口径，别一个 378 一个 301
    if (ep.comment_count !== cmState.total) { ep.comment_count = cmState.total; updateRail(); }
  } else if (reset) {
    cmState.total = 0;
  }
  cmState.hasMore = !!r.hasMore && got.length > 0;
  cmState.error = '';
  if (reset) cmState.loaded = true;
  cmTitleUpdate();
  cmRender();
}
function cmSyncEpisode() {
  const key = (currentSeries && currentEps[currentEpIdx]) ? (currentSeries.id + '/' + currentEps[currentEpIdx].id) : '';
  cmTitleUpdate();
  if (cmState.open && key && key !== cmState.key) cmLoad(true);
}
function openComments() {
  if (!currentSeries || !currentEps[currentEpIdx]) { showToast('先播放一集再看评论'); return; }
  const panel = $('#commentPanel');
  if (!panel) return;
  $('#epPanel').classList.remove('open');
  closeDmEmoji();
  clearTimeout(hideTimer);
  panel.classList.add('open');
  cmState.open = true;
  const key = currentSeries.id + '/' + currentEps[currentEpIdx].id;
  if (key !== cmState.key || !cmState.loaded) cmLoad(true);
  else { cmTitleUpdate(); cmRender(); }
  cmUpdateLen();
}
function closeComments() {
  const panel = $('#commentPanel');
  if (panel) panel.classList.remove('open');
  cmState.open = false;
  cmCloseEmoji();
  const inp = $('#cmInput');
  if (inp && document.activeElement === inp) inp.blur();
}
async function cmSend() {
  if (cmState.sending) return false;
  const inp = $('#cmInput');
  if (!inp) return false;
  if (!currentSeries || !currentEps[currentEpIdx]) return false;
  const raw = inp.value;
  const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) { showToast('先写点内容再发'); inp.focus(); return false; }
  if (text.length > CM_MAX_LEN) { showToast('评论最多 ' + CM_MAX_LEN + ' 个字'); return false; }
  const now = Date.now();
  if (cmLast.text === text && now - cmLast.at < 1200) return false;
  const seriesId = currentSeries.id, ep = currentEps[currentEpIdx], epId = ep.id;
  const btn = $('#cmSendBtn');
  cmState.sending = true;
  if (btn) { btn.classList.add('busy'); btn.textContent = '发送中'; }
  let res;
  try { res = await window.hg.commentSend({ seriesId, episodeId: epId, text }); }
  catch (e) { res = { ok: false, error: '发送失败，请检查网络后重试' }; }
  cmState.sending = false;
  if (btn) { btn.classList.remove('busy'); btn.textContent = '发送'; }
  if (!res || !res.ok) {
    if (res && res.needLogin) {
      if (window.hg.accountSmsWindow) openSmsWindow(res.error || '登录后才能发表评论');
      else if (window.hg.accountLogin) openLoginWindow(res.error || '登录后才能发表评论');
      else showToast(res.error || '登录后才能发表评论');
    } else {
      showToast('评论没发出去：' + ((res && res.error) || '请稍后重试'));
    }
    return false;
  }
  cmLast = { text, at: now };
  if (inp.value === raw) inp.value = '';
  cmUpdateLen();
  cmCloseEmoji();
  const key = seriesId + '/' + epId;
  if (cmState.key === key) {
    cmState.items.unshift({
      id: (res && res.id) || ('local-' + now), text,
      ts: Math.floor(now / 1000), diggCount: 0, replyCount: 0, replyShowCount: 0,
      userId: '', nickname: (accProfile && accProfile.nickname) || '我',
      avatar: (accProfile && accProfile.avatar) || '', userDigg: false, mine: true,
      src: /^\d{1,24}$/.test(String((res && res.id) || '')) ? 'app' : 'local'
    });
    cmRender();
  }
  if (ep.comment_count != null) ep.comment_count = Number(ep.comment_count || 0) + 1;
  if (cmState.key === key) cmState.total = (Number(cmState.total) || 0) + 1;
  cmTitleUpdate();
  updateRail();
  showToast('评论已发布');
  return true;
}
function cmBuildEmojiPanel() {
  const panel = $('#cmEmojiPanel');
  if (!panel || panel.childElementCount) return;
  for (const [name, info] of Object.entries(DANMAKU_EMOJI)) {
    const it = emojiPanelItem(name, info);
    it.addEventListener('click', e => { e.stopPropagation(); cmInsertEmoji(name); });
    panel.appendChild(it);
  }
}
function cmToggleEmoji(force) {
  const panel = $('#cmEmojiPanel'), btn = $('#cmEmojiBtn');
  if (!panel) return;
  cmBuildEmojiPanel();
  cmState.emojiOpen = typeof force === 'boolean' ? force : !cmState.emojiOpen;
  panel.classList.toggle('open', cmState.emojiOpen);
  if (btn) btn.classList.toggle('on', cmState.emojiOpen);
  if (cmState.emojiOpen) clearTimeout(hideTimer);
}
function cmCloseEmoji() { if (cmState.emojiOpen) cmToggleEmoji(false); }
function cmInsertToken(token) {
  const inp = $('#cmInput');
  if (!inp) return false;
  const start = typeof inp.selectionStart === 'number' ? inp.selectionStart : inp.value.length;
  const end = typeof inp.selectionEnd === 'number' ? inp.selectionEnd : inp.value.length;
  const next = inp.value.slice(0, start) + token + inp.value.slice(end);
  if (next.length > CM_MAX_LEN) { showToast('评论最多 ' + CM_MAX_LEN + ' 个字'); return false; }
  inp.value = next;
  const pos = start + token.length;
  try { inp.setSelectionRange(pos, pos); } catch (e) { /* 未聚焦时忽略 */ }
  cmUpdateLen();
  inp.focus();
  return true;
}
function cmInsertEmoji(name) { return cmInsertToken('[' + name + ']'); }
function bindComments() {
  const closeBtn = $('#cmClose');
  if (closeBtn) closeBtn.addEventListener('click', e => { e.stopPropagation(); closeComments(); });
  const inp = $('#cmInput'), btn = $('#cmSendBtn');
  if (inp) {
    inp.addEventListener('input', cmUpdateLen);
    inp.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return; // 中文输入法选词回车不算发送
      if (e.key === 'Escape') { cmCloseEmoji(); return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); cmSend(); }
    });
    inp.addEventListener('focus', () => { clearTimeout(hideTimer); });
  }
  if (btn) btn.addEventListener('click', e => { e.stopPropagation(); cmSend(); });
  const emojiBtn = $('#cmEmojiBtn');
  if (emojiBtn) emojiBtn.addEventListener('click', e => { e.stopPropagation(); cmToggleEmoji(); });
  const likeTool = $('#cmLikeTool');
  if (likeTool) likeTool.addEventListener('click', e => { e.stopPropagation(); railLikeHint(); });
  const imgBtn = $('#cmImgBtn');
  if (imgBtn) imgBtn.addEventListener('click', e => { e.stopPropagation(); showToast('图片评论暂时只能在红果手机版发'); });
  const atBtn = $('#cmAtBtn');
  if (atBtn) atBtn.addEventListener('click', e => { e.stopPropagation(); cmInsertToken('@小果 '); });
  document.addEventListener('click', e => {
    if (cmState.emojiOpen && !e.target.closest('#cmEmojiPanel') && !e.target.closest('#cmEmojiBtn')) cmCloseEmoji();
  });
  cmUpdateLen();
  cmTitleUpdate();
}

// ---------- 清晰度切换 ----------
let curStreamIdx = -1;
function renderQualityMenu(pb) {
  const menu = $('#qualityMenu');
  menu.innerHTML = '';
  (pb.streams || []).forEach((s, i) => {
    const d = document.createElement('div');
    d.textContent = s.definition || (s.height ? s.height + 'p' : '线路' + (i + 1));
    if (i === curStreamIdx) d.classList.add('on');
    d.addEventListener('click', async e => {
      e.stopPropagation();
      menu.classList.remove('open');
      if (i !== curStreamIdx) await switchStream(i);
    });
    menu.appendChild(d);
  });
}
async function switchStream(i) {
  const pb = currentPlayback;
  if (!pb || !pb.streams[i]) return;
  curStreamIdx = i;
  const s = pb.streams[i];
  const v = $('#video');
  const t = miniActive ? miniTime : absTime(v), wasPaused = miniActive ? false : v.paused;
  const prot = !!(pb.protected && pb.contentKey);
  // v70：加密流换清晰度也从当前进度起流（原来换完从头播）
  let r = prot ? await window.hg.videoProxy(s.url, pb.contentKey, undefined, t) : null;
  if (prot && !r) r = await window.hg.videoProxy(s.url, pb.contentKey);
  const src = r ? r.src : s.url;
  const base = (r && Number.isFinite(+r.base)) ? Math.max(0, +r.base) : (prot ? t : 0);
  if (miniActive) { window.hg.miniStream({ src, time: prot ? 0 : t, base: prot ? base : 0, total: effDur || pb.duration || 0, paused: false }); }
  else {
    playBase = base;
    setVideoSrc(v, src);
    v.addEventListener('loadedmetadata', function onMeta() {
      v.removeEventListener('loadedmetadata', onMeta);
      if (!prot && canSeekTo(v, t)) v.currentTime = t; // v48：不能定位的流别硬跳
      if (!wasPaused) v.play().catch(() => {});
    });
    v.play().catch(() => {});
  }
  $('#btnQuality').textContent = s.definition || (s.height ? s.height + 'p' : '线路');
  if (S('blurFill') && !miniActive) { const bg = $('#videoBg'); setVideoSrc(bg, src); bg.play().catch(() => {}); }
}

// ---------- 系统悬浮小窗 ----------
let miniActive = false, miniTime = 0, miniDur = 0, miniWasFirstReady = true;
function openMini() {
  const v = $('#video');
  if (!v.src) return;
  if (miniActive) { window.hg.miniFocus(); return; }
  if (pipActive) $('#pipClose').click(); // 应用内小窗与系统小窗互斥
  const portrait = v.videoHeight > v.videoWidth;
  window.hg.miniOpen({
    src: v.src, time: absTime(v), base: playBase, total: effDur || 0, rate: v.playbackRate,
    volume: Math.round(v.volume * 100) / 100, muted: v.muted,
    title: (currentSeries && currentSeries.title ? currentSeries.title : '') + (currentEps[currentEpIdx] ? ' · ' + (currentEps[currentEpIdx].title || '') : ''),
    paused: v.paused, portrait
  });
}
window.hg.onMiniEvent(ev => {
  if (!ev || !ev.type) return;
  const v = $('#video');
  if (ev.type === 'ready') {
    miniActive = true; miniTime = ev.time || 0; miniDur = ev.duration || 0;
    if (miniWasFirstReady) { // 首次就绪：主窗口停播让路，避免双声
      miniWasFirstReady = false;
      try { v.pause(); } catch (_) {}
      v.removeAttribute('src'); try { v.load(); } catch (_) {}
      resetPreload();
    }
    disarmPlayWatchdog(); hidePlayError();
  } else if (ev.type === 'time') {
    miniTime = ev.time || 0; miniDur = ev.duration || miniDur;
    if (currentSeries) {
      const h = store.history[currentSeries.id];
      if (h && !autoStartMode && h.epIdx === currentEpIdx) { h.progress = miniTime; h.duration = miniDur || h.duration; }
    }
    saveProgress();
  } else if (ev.type === 'playstate') {
    setIco($('#btnPlayPause'), ev.paused ? 'play' : 'pause');
  } else if (ev.type === 'ended') {
    if (currentEpIdx < currentEps.length - 1) { playEpisode(currentEpIdx + 1, { auto: true }); return; }
    tryPlayNextSeason(); // v46：小窗里播完一季也接下一季
  } else if (ev.type === 'back' || ev.type === 'stop' || ev.type === 'wm-closed') {
    miniActive = false; miniWasFirstReady = true;
    restoreMainStream(ev.type === 'back');
  }
});

// 小窗关闭后重建主窗口流（同画质同集，接续进度）
async function restoreMainStream(autoPlay) {
  const pb = currentPlayback;
  if (!pb || !pb.streams[curStreamIdx]) return;
  const s = pb.streams[curStreamIdx];
  const v = $('#video');
  const t = miniTime;
  const prot = !!(pb.protected && pb.contentKey);
  // v70：加密流从进度处重新起流（原来小窗回主窗口会从头播）
  let r = prot ? await window.hg.videoProxy(s.url, pb.contentKey, undefined, t) : null;
  if (prot && !r) r = await window.hg.videoProxy(s.url, pb.contentKey);
  const src = r ? r.src : s.url;
  playBase = (r && Number.isFinite(+r.base)) ? Math.max(0, +r.base) : (prot ? t : 0);
  setVideoSrc(v, src);
  v.addEventListener('loadedmetadata', function onMeta() {
    v.removeEventListener('loadedmetadata', onMeta);
    if (!prot && canSeekTo(v, t)) { try { v.currentTime = t; } catch (_) {} }
  });
  if (autoPlay) { showPage('play'); v.play().catch(() => {}); }
}

// ---------- HEVC 解码扩展：缺扩展是「有声音无画面」的常见根因，检测+引导安装（免费官方扩展） ----------
const HEVC_CANPLAY = document.createElement('video').canPlayType('video/mp4; codecs="hvc1"');
const HEVC_OK = !!HEVC_CANPLAY;
const HEVC_TEXT_DEF = {
  title: '画面需要 HEVC 解码扩展',
  reason: '你的电脑缺少 HEVC（H.265）解码组件，这类剧会黑屏有声音。装上微软官方免费扩展即可硬解，清晰度不降、比转码更省 CPU。',
  hint: '已自动转码兜底播放中；装好扩展后重启软件即可恢复硬解。'
};
function initHevcUI() {
  const row = $('#hevcRow');
  if (!row) return;
  if (HEVC_OK) { row.style.display = 'none'; return; } // 有硬解能力就不打扰用户
  row.style.display = 'flex';
  $('#hevcState').textContent = '未安装——部分剧会黑屏有声音，装微软官方免费扩展即可硬解';
  $('#btnHevcInstall').style.display = 'inline-block';
}
// 实测没画面时：哪怕 canPlayType 说能解（有的机器「嘴上支持、实际解不动」），也把扩展提示亮出来
function markHevcBroken() {
  const row = $('#hevcRow');
  if (!row) return;
  row.style.display = 'flex';
  $('#hevcState').textContent = '系统报告支持，但实际解不出画面——建议装微软官方 HEVC 扩展';
  $('#btnHevcInstall').style.display = 'inline-block';
}
function showHevcBar(msg) {
  const pe = $('#playErrorBar'); if (pe) pe.style.display = 'none'; // 两条提示都居中，别叠在一起
  $('#hevcTitle').textContent = (msg && msg.title) || HEVC_TEXT_DEF.title;
  $('#hevcReason').textContent = (msg && msg.reason) || HEVC_TEXT_DEF.reason;
  $('#hevcHint').textContent = (msg && msg.hint) || HEVC_TEXT_DEF.hint;
  $('#hevcBar').style.display = 'block';
  clearTimeout(showHevcBar._t);
}
function hideHevcBar() { $('#hevcBar').style.display = 'none'; clearTimeout(showHevcBar._t); }
// v110：缺扩展的大弹窗只提醒一次（记进设置持久化），之后默默转码兜底不再打扰；
// 设置页那行小字和安装入口保留，想装随时能装。
function markHevcTold() {
  if (!S('hevcToldOnce')) { try { saveSetting('hevcToldOnce', true); } catch (_) {} }
}
$('#hevcInstall').addEventListener('click', () => { window.hg.openHevcStore(); markHevcTold(); hideHevcBar(); });
$('#hevcDismiss').addEventListener('click', () => { markHevcTold(); hideHevcBar(); });
$('#btnHevcInstall').addEventListener('click', () => window.hg.openHevcStore());
// v110：缺 HEVC 硬解时优先挑 H.264/AVC 流（同一集往往两编码都有），从源头少触发转码
// 实测红果接口的 H.265 编码名是 bytevc1（字节 HEVC），还有 hvc1/hev1/h265/hevc 等写法
function isHevcStream(s) { return !!s && !!s.codec && /h265|hevc|hvc1|hev1|bytevc1/i.test(String(s.codec)); }
function pickStream(pb) {
  const list = (pb && pb.streams && pb.streams.length) ? pb.streams : [];
  if (!list.length) return null;
  // 本机能硬解 HEVC 就按原规则挑（H.265 压缩率更好）；解不了才避开 H.265 档
  const pool = (!HEVC_OK && list.some(s => !isHevcStream(s))) ? list.filter(s => !isHevcStream(s)) : list;
  if (S('defaultHighest')) return pool[pool.length - 1];
  return pool.find(s => s.height && s.height <= 720) || pool[0];
}

// ---------- 「有声音无画面」检测 + 转码兜底 ----------
// 缺 HEVC 硬解时 Chromium 只放音频：currentTime 在走、videoWidth 恒 0。
// v39：多点检测（2.5s/6s/11s，首帧慢也不漏）；转码后换成新地址重新拉流并复查；
// 转码仍无画面就明确提示（不再静默黑屏），同时把检测结果写进 playback-diag.txt。
let transcodeTried = new Set(); // epId 集合
let noPictureNow = false;
function rendererDiag(lines) { try { window.hg.diag(lines); } catch (_) {} }
function setNoPicture(on) {
  noPictureNow = !!on;
  $('#page-play').classList.toggle('nopicture', noPictureNow);
}
function markPictureOk() {
  if (noPictureNow) setNoPicture(false);
  // 转码兜底成功后提示条留几秒再自动收起，别一直挡着画面
  if ($('#hevcBar').style.display === 'block') {
    clearTimeout(showHevcBar._t);
    showHevcBar._t = setTimeout(() => { if (!noPictureNow) hideHevcBar(); }, 6000);
  }
}
// ---------- v48：取帧看亮度 ----------
// 实测「黑屏没画面」有两种：① 解不出来（videoWidth 恒 0，v39 已有检测）；② 系统说能解、
// 实际解出一片黑（videoWidth 正常、帧也在走，老检测会误判成「有画面」）。②靠取一帧看亮度来抓。
const _lumaCanvas = document.createElement('canvas');
_lumaCanvas.width = 32; _lumaCanvas.height = 18;
// 返回 {mean, max} 亮度（0-255）；画布被跨域污染读不到返回 {unreadable:true}；
// 还没画出任何一帧（画布全透明）返回 null —— v98：分清「没帧」和「纯黑帧」，不再把「没帧」当有画面
function sampleFrameLuma(v) {
  try {
    if (!v.videoWidth || !v.videoHeight) return null;
    const ctx = _lumaCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { unreadable: true };
    ctx.clearRect(0, 0, 32, 18);
    ctx.drawImage(v, 0, 0, 32, 18);
    let d;
    try { d = ctx.getImageData(0, 0, 32, 18).data; } catch (_) { return { unreadable: true }; }
    let sum = 0, mx = 0, opaque = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      opaque++;
      const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      sum += l; if (l > mx) mx = l;
    }
    if (!opaque) return null; // 画布上什么都没有：这一帧还没解出来
    return { mean: sum / opaque, max: mx };
  } catch (_) { return { unreadable: true }; }
}
// v100：只取画面正中一半（避开顶栏、底部控制条、右侧互动栏、四角水印）再算一次亮度。
// 和「窗口截图」取的是同一块区域，两边对得上才分得清「解码出来是亮的」和「屏幕上那块是黑的」。
function sampleCenterLuma(v) {
  try {
    if (!v.videoWidth || !v.videoHeight) return null;
    const ctx = _lumaCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { unreadable: true };
    ctx.clearRect(0, 0, 32, 18);
    const sx = Math.round(v.videoWidth * 0.25), sy = Math.round(v.videoHeight * 0.25);
    const sw = Math.max(2, Math.round(v.videoWidth * 0.5)), sh = Math.max(2, Math.round(v.videoHeight * 0.5));
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, 32, 18);
    let d;
    try { d = ctx.getImageData(0, 0, 32, 18).data; } catch (_) { return { unreadable: true }; }
    let sum = 0, mx = 0, opaque = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      opaque++;
      const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      sum += l; if (l > mx) mx = l;
    }
    if (!opaque) return null;
    return { mean: sum / opaque, max: mx };
  } catch (_) { return { unreadable: true }; }
}
function isBlackFrame(s) { return !!s && !s.unreadable && s.mean < 8 && s.max < 24; }
function stopNoPictureCheck(v) {
  if (!v) return;
  if (v.__npTimer) { try { clearTimeout(v.__npTimer); } catch (_) {} v.__npTimer = null; }
  if (v.__npState) v.__npState.done = true;
}

// v98：改成「边播边查」的循环检查——暂停/缓冲时不判也不作废，恢复播放接着判。
// 以前是一次性定时器（2.5/5/8/11/16 秒），用户一暂停或首帧慢，后面的检查全被跳过，
// 结果黑屏有声音也永远不提示、不转码（实测：下一集有声音没图像，停在 6 秒，什么都没弹）。
// v100：确认有画面之后不再收工，整集接着盯（见下面 lateTick）：
//   ① 画布取帧：解码出来变黑/一帧都没画出来；
//   ② 窗口截图：画布上是亮的、屏幕上那一块却全黑（1.8.62 日志里 18:08:49 第 1 秒取帧 luma=63，
//      18:09 屏幕已经全黑、软件却以为一切正常——旧逻辑确认一次就撒手，这种情况永远抓不到）。
// 任何一路连续 3 次不对，按梯子自动救：逼画面重画 → 重新拉流接着当前秒数 → 本机转码 → 明着提示。
let lateFixEp = null, lateFixN = 0, gpuFallbackPending = false;
let blipTimes = [], blipFallbackDone = false; // v106：解码帧闪黑时刻（滚动 10 分钟窗口）与已触发的换解码兜底
function nudgeVideoRepaint(v) {
  try {
    v.style.visibility = 'hidden';
    void v.offsetWidth;
    v.style.visibility = '';
    const wrap = v.parentElement;
    if (wrap) { const t0 = wrap.style.transform; wrap.style.transform = 'translateZ(0)'; void wrap.offsetWidth; wrap.style.transform = t0 || ''; }
  } catch (_) {}
}
function armNoPictureCheck(v, epId, opts = {}) {
  stopNoPictureCheck(v); // 同一元素上旧的检查先停掉，避免叠加
  const tok = v.dataset.tok;
  const st = { done: false, tok, epId, confirmed: false, phase: 'check' };
  v.__npState = st;
  // v109：整集盯画面的采样间隔 1500→600ms（闪黑常短于 1.5 秒，旧间隔直接漏掉；取帧是 32×18 小画布，开销可忽略）
  const INTERVAL = 1200, MAX_PLAYED = 30000, MAX_WALL = 600000, MON_INTERVAL = 600;
  let checks = 0, blackStreak = 0, noSize = 0, noFrame = 0, unreadable = 0, lastLuma = null, playedMs = 0, wallMs = 0;
  const stop = () => { st.done = true; st.phase = 'done'; if (v.__npTimer) { try { clearTimeout(v.__npTimer); } catch (_) {} v.__npTimer = null; } };
  const alive = () => !st.done && tok === v.dataset.tok && v.id !== 'videoPre' && v.isConnected !== false;
  // 确认有画面之后的「整集盯画面」状态
  const late = { black: 0, noFrame: 0, screenBlack: 0, probeN: 0, realN: 0, skipTicks: 0, lastT: -1, needOkLog: false };
  const finish = () => {
    if (st.done) return;
    stop(); st.confirmed = true; markPictureOk();
    // v94：把「确认有画面」也记一笔，下次真出问题一眼能看出是没检测到还是检测到却转码失败
    rendererDiag(['picture-ok ep=' + epId + ' stage=' + (opts.afterTranscode ? 'after-transcode' : 'first') + ' vw=' + v.videoWidth + ' vh=' + v.videoHeight + ' t=' + Math.round(v.currentTime) + ' luma=' + (lastLuma ? lastLuma.mean.toFixed(1) + '/' + lastLuma.max.toFixed(1) : 'na')]);
    // v100：确认有画面 ≠ 后面一直有画面，接着盯
    st.done = false; st.phase = 'monitor';
    late.black = 0; late.noFrame = 0; late.screenBlack = 0; late.skipTicks = 0; late.lastT = -1;
    v.__npTimer = setTimeout(lateTick, MON_INTERVAL);
  };
  const fail = (reason) => {
    if (st.done) return;
    stop();
    handleNoPicture(v, epId, Object.assign({}, opts, { reason }));
  };
  const check = () => {
    if (st.done) return;
    if (tok !== v.dataset.tok || v.id === 'videoPre' || v.isConnected === false) { stop(); return; } // 已换集/换流/元素换位，本次作废
    // 没真正播起来（暂停/缓冲/刚点开）：不判也不作废，下一轮再看——暂停过一会儿再继续也能接着查
    if (v.src && !v.paused && v.currentTime > 0) {
      playedMs += INTERVAL;
      checks++;
      if (!v.videoWidth) { // 解不出画面：给两次机会（首帧可能慢），还没有尺寸就当没画面
        noSize++;
        if (noSize >= 2 && playedMs >= 2400) return fail('no-size');
      } else {
        const s = sampleFrameLuma(v);
        if (s === null) { // v98：尺寸有了但一帧都没画出来（有声音没图像）——几秒还这样就当没画面
          noFrame++; blackStreak = 0;
          if (noFrame === 1) rendererDiag(['luma-noframe ep=' + epId + ' vw=' + v.videoWidth + ' t=' + Math.round(v.currentTime) + ' afterTranscode=' + !!opts.afterTranscode]);
          if (noFrame >= 5 && playedMs >= 6000) return fail('no-frame');
        } else if (s.unreadable) { // 跨域读不到像素：没法判黑，给几轮机会后按老办法当有画面，避免误转码
          unreadable++;
          if (unreadable === 1) rendererDiag(['luma-unreadable ep=' + epId + ' vw=' + v.videoWidth + ' t=' + Math.round(v.currentTime) + ' afterTranscode=' + !!opts.afterTranscode]);
          if (unreadable >= 6) return finish();
        } else if (isBlackFrame(s)) {
          blackStreak++; noFrame = 0; lastLuma = s;
          rendererDiag(['black-frame ep=' + epId + ' streak=' + blackStreak + ' mean=' + s.mean.toFixed(1) + ' max=' + s.max.toFixed(1) + ' t=' + Math.round(v.currentTime) + ' afterTranscode=' + !!opts.afterTranscode]);
          if (blackStreak >= 3) return fail('black'); // 连取 3 帧全黑（跨 3 秒多）才算，片头淡入不会误判
        } else {
          lastLuma = s; blackStreak = 0;
          return finish();
        }
      }
    }
    wallMs += INTERVAL;
    if (playedMs >= MAX_PLAYED || wallMs >= MAX_WALL) { stop(); return; } // 一直确认不了就收手，别无限查
    v.__npTimer = setTimeout(check, INTERVAL);
  };
  // 问主进程把窗口里视频正中那一块截下来看亮度：画布亮、屏幕黑 = 解出来了但没贴到屏幕上
  const screenProbe = async () => {
    try {
      if (!window.hg || !window.hg.screenProbe) return null;
      if (miniActive || !$('#page-play').classList.contains('active')) return null;
      if (document.visibilityState !== 'visible') return null;
      const hevc = $('#hevcBar'), pe = $('#playErrorBar');
      if ((hevc && hevc.style.display === 'block') || (pe && pe.style.display === 'block')) return null; // 已经有提示条挡着就不凑热闹
      const r = v.getBoundingClientRect();
      const w = Math.round(r.width / 2), h = Math.round(r.height / 2);
      if (w < 40 || h < 40) return null;
      const rect = { x: Math.round(r.left + r.width / 4), y: Math.round(r.top + r.height / 4), width: w, height: h };
      if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > window.innerWidth || rect.y + rect.height > window.innerHeight) return null;
      const res = await window.hg.screenProbe({ rect });
      if (!res || !res.ok) return null;
      return res; // { ok, mean, max }
    } catch (_) { return null; }
  };
  // v101：再问一次「真·屏幕」——抓显示器上实际呈现出来的像素（窗口内部截图读的是软件自己合成的画面，
  // 显卡/桌面那一层没把画面显示出来时它照样是亮的，1.8.64 真机就是这么漏掉的）
  const screenRealProbe = async () => {
    try {
      if (!window.hg || !window.hg.screenRealLuma) return null;
      if (miniActive || !$('#page-play').classList.contains('active')) return null;
      if (document.visibilityState !== 'visible') return null;
      const hevc = $('#hevcBar'), pe = $('#playErrorBar');
      if ((hevc && hevc.style.display === 'block') || (pe && pe.style.display === 'block')) return null;
      const r = v.getBoundingClientRect();
      const w = Math.round(r.width / 2), h = Math.round(r.height / 2);
      if (w < 40 || h < 40) return null;
      const rect = { x: Math.round(r.left + r.width / 4), y: Math.round(r.top + r.height / 4), width: w, height: h };
      if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > window.innerWidth || rect.y + rect.height > window.innerHeight) return null;
      const res = await window.hg.screenRealLuma({ rect });
      if (!res || !res.ok) return null;
      return res; // { ok, mean, max }
    } catch (_) { return null; }
  };
  const lateFix = (why) => {
    if (st.phase !== 'monitor' || !alive()) return;
    const t = Math.round(v.currentTime || 0);
    if (lateFixEp !== epId) { lateFixEp = epId; lateFixN = 0; }
    lateFixN++;
    if (opts.afterTranscode) { // 转码都做过了还黑：不再折腾，直接亮提示条
      stop();
      rendererDiag(['late-fix ep=' + epId + ' step=giveup reason=' + why + ' t=' + t]);
      handleNoPicture(v, epId, Object.assign({}, opts, { reason: why }));
      return;
    }
    if (lateFixN === 1) { // 第一步最轻：不换流，只逼画面重画一次（屏幕层黑再多让系统重新合成一次）
      rendererDiag(['late-fix ep=' + epId + ' step=repaint reason=' + why + ' t=' + t]);
      toastHint(why === 'screen-black' ? '画面没显示出来，正在自动恢复…' : '画面卡黑了，正在自动恢复…', 5000);
      late.skipTicks = 2; // 重画后先等两档（约 3 秒）再判
      late.black = 0; late.noFrame = 0; late.screenBlack = 0; late.lastT = -1; late.needOkLog = true;
      nudgeVideoRepaint(v);
      if (why === 'screen-black') {
        // v101：屏幕层黑 = 显卡/桌面这一层没把画面显示出来：① 让窗口整个重新合成一次；
        // ② 记下来，下次启动换稳妥显示（关硬件加速），别等下一次再黑
        try { if (window.hg.forceRecompose) window.hg.forceRecompose(); } catch (_) {}
        try {
          if (!store.settings) store.settings = {};
          if (!store.settings.disableGpu) {
            saveSetting('disableGpu', true);
            gpuFallbackPending = true;
            rendererDiag(['screen-fallback disableGpu=1']);
          }
        } catch (_) {}
      }
      v.__npTimer = setTimeout(lateTick, MON_INTERVAL);
      return;
    }
    if (lateFixN === 2) { // 第二步：丢掉这一路流，重新拉一条，从当前这一秒接着播
      stop();
      const at = playBase + (v.currentTime || 0);
      rendererDiag(['late-fix ep=' + epId + ' step=relaunch reason=' + why + ' t=' + t + ' at=' + Math.round(at)]);
      toastHint('画面卡黑了，正在重新加载…', 5000);
      playEpisode(currentEpIdx, { auto: true, keepRetry: true, fresh: true, startAt: at });
      return;
    }
    // 第三步：本机转码兜底（再不行 handleNoPicture 会亮提示条）
    stop();
    rendererDiag(['late-fix ep=' + epId + ' step=transcode reason=' + why + ' t=' + t]);
    handleNoPicture(v, epId, Object.assign({}, opts, { reason: why }));
  };
  const lateTick = async () => {
    if (st.phase !== 'monitor' || !alive()) { if (st.phase === 'monitor') stop(); return; }
    let again = true;
    try {
      const playing = v.src && !v.paused && !v.ended && !v.seeking && v.currentTime > 0 && v.readyState >= 2;
      if (late.skipTicks > 0 && playing) late.skipTicks--;
      if (!playing || late.skipTicks > 0) { // 暂停/缓冲/播完不判；刚救过一次先给两档缓冲
        if (playing) { late.black = 0; late.noFrame = 0; late.screenBlack = 0; late.lastT = -1; }
      } else if (late.lastT >= 0 && Math.abs(v.currentTime - late.lastT) < 0.05) {
        /* 进度没动（卡死）归 8 秒看门狗管，这里不判 */
      } else {
        late.lastT = v.currentTime;
        const s = sampleFrameLuma(v);
        if (s === null) {
          late.noFrame++; late.black = 0;
          if (late.noFrame >= 5) { again = false; lateFix('no-frame'); }
        } else if (s.unreadable) {
          late.noFrame = 0; late.black = 0;
        } else if (isBlackFrame(s)) {
          late.black++; late.noFrame = 0;
          if (late.black === 1) {
            rendererDiag(['late-black ep=' + epId + ' by=canvas streak=1 mean=' + s.mean.toFixed(1) + ' max=' + s.max.toFixed(1) + ' t=' + Math.round(v.currentTime) + ' fixN=' + lateFixN]);
            // v109：采样缩到 600ms 后单帧黑就能抓到——第一档先轻推重画（不换解码、不增 CPU）
            rendererDiag(['late-fix ep=' + epId + ' step=repaint reason=blip t=' + Math.round(v.currentTime) + ' fixN=' + lateFixN]);
            nudgeVideoRepaint(v);
            // v106：解码帧偶发整帧变黑 1~3 秒又自愈（NVIDIA/Chromium 已知毛病），黑太短等不到三连判黑。
            // 记下闪黑时刻：短时间内闪得太频繁，就记下改用软件解码（重启后生效），别让它反复闪
            try {
              const now = Date.now();
              blipTimes.push(now);
              blipTimes = blipTimes.filter(ts => now - ts < 10 * 60 * 1000);
              if (blipTimes.length >= 3 && !blipFallbackDone) {
                blipFallbackDone = true;
                if (!(store.settings && store.settings.swDecode)) {
                  saveSetting('swDecode', true);
                  rendererDiag(['blip-fallback swDecode=1 blips=' + blipTimes.length + ' window=10min']);
                  toastHint('画面老闪黑，已自动换成更稳的解码方式，重开软件后生效', 6000);
                }
              }
            } catch (_) {}
          }
          if (late.black === 2) {
            // v109：第二档——微回退 0.3 秒，逼解码器重新出一帧（仍不换解码、不增 CPU）
            const back = Math.max(0, (v.currentTime || 0) - 0.3);
            try { v.currentTime = back; } catch (_) {}
            rendererDiag(['late-fix ep=' + epId + ' step=seekback reason=blip t=' + Math.round(back) + ' fixN=' + lateFixN]);
          }
          if (late.black >= 3) { again = false; lateFix('black'); }
        } else {
          late.black = 0; late.noFrame = 0;
          const cs = sampleCenterLuma(v);
          if (cs && !cs.unreadable && cs.mean >= 12) {
            let judged = false; // 这一档有没有拿到「屏幕上是亮的」的结论
            let bad = null;     // { by, mean, max } 画布亮、屏幕上那一块却是黑的
            // ① 窗口内部截图：便宜，每 2 档看一次
            if (late.screenBlack > 0 || (++late.probeN % 2 === 0)) {
              const r = await screenProbe();
              if (st.phase !== 'monitor' || !alive()) return; // 等截图期间换集/换流了
              if (r) {
                judged = true;
                if (r.mean < 10 && r.mean < cs.mean * 0.3) bad = { by: 'window', mean: r.mean, max: r.max };
              }
            }
            // ② 真·屏幕截图：每 3 档看一次；①说黑、或已经在连续判黑时立刻确认
            //    v101：窗口内部截图读的是软件自己合成的画面，显卡/桌面那一层没显示出来时它照样是亮的（1.8.64 真机漏检）
            if (!bad && (late.screenBlack > 0 || (++late.realN % 3 === 0))) {
              const rr = await screenRealProbe();
              if (st.phase !== 'monitor' || !alive()) return;
              if (rr) {
                if (rr.mean < 10 && rr.mean < cs.mean * 0.3) bad = { by: 'real', mean: rr.mean, max: rr.max };
                else judged = true;
              }
            }
            if (bad) { // 画布这块是亮的，屏幕这块却几乎全黑
              late.screenBlack++;
              if (late.screenBlack === 1) rendererDiag(['late-black ep=' + epId + ' by=screen-' + bad.by + ' streak=1 screen=' + bad.mean + '/' + bad.max + ' canvas=' + cs.mean.toFixed(1) + ' t=' + Math.round(v.currentTime) + ' fixN=' + lateFixN]);
              if (late.screenBlack >= 3) { again = false; lateFix('screen-black'); }
            } else if (judged) {
              if (late.screenBlack > 0 || late.needOkLog) {
                late.needOkLog = false;
                rendererDiag(['late-ok ep=' + epId + ' screen=ok canvas=' + cs.mean.toFixed(1) + ' t=' + Math.round(v.currentTime)]);
                if (gpuFallbackPending) { gpuFallbackPending = false; toastHint('画面恢复了；已切到更稳的显示方式，重开软件后生效', 6000); }
              }
              late.screenBlack = 0;
            }
          }
        }
      }
    } catch (_) { /* 盯画面自己出问题，不能影响播放 */ }
    if (again && st.phase === 'monitor' && alive()) v.__npTimer = setTimeout(lateTick, MON_INTERVAL);
  };
  v.__npTimer = setTimeout(check, 1200);
}
async function handleNoPicture(v, epId, opts = {}) {
  setNoPicture(true);
  rendererDiag([
    'no-picture ep=' + epId + ' stage=' + (opts.afterTranscode ? 'after-transcode' : 'first') + ' reason=' + (opts.reason || 'no-size'),
    'hevcOk=' + HEVC_OK + ' canPlayType=' + JSON.stringify(HEVC_CANPLAY),
    'videoWidth=' + v.videoWidth + ' videoHeight=' + v.videoHeight + ' readyState=' + v.readyState,
    'currentTime=' + Math.round(v.currentTime) + ' paused=' + v.paused,
    'src=' + String(v.src).slice(0, 60)
  ]);
  if (HEVC_OK) markHevcBroken(); // canPlayType 说能解、实测解不动：设置页也亮出提示
  if (opts.afterTranscode) {
    // 转码兜底都做了还是没画面：明确告知 + 给安装扩展入口，不再静默黑屏
    if (opts.reason === 'screen-black') { // v100：解码是好的、只是没贴到屏幕上，别冤枉 HEVC 扩展
      showHevcBar({
        title: '画面还是没显示出来',
        reason: '视频本身能正常解出来，但屏幕上没显示。软件已经自动换过方式播放还是没恢复，可以点右下角「重试」或把软件关掉重开。',
        hint: '诊断已记录；仍不行请把软件目录里的 playback-diag.txt 发给开发者定位。'
      });
    } else {
      showHevcBar({
        title: '自动转码后仍然没有画面',
        reason: '已尝试把画面转成通用格式，但还是没解出来。多半是本机缺少 HEVC 解码组件，装上微软官方免费扩展后重启软件即可。',
        hint: '也可以点右下角「重试」，或把软件目录里的 playback-diag.txt 发给开发者定位。'
      });
    }
    const hint = $('#speedHint');
    hint.textContent = '转码后仍无画面，请安装 HEVC 扩展'; hint.style.display = 'block';
    clearTimeout(hint._t); hint._t = setTimeout(() => { hint.style.display = 'none'; }, 6000);
    return;
  }
  if (opts.reason === 'screen-black') { // v100：画面解出来了、屏幕没显示——不是缺 HEVC 扩展，别让用户白装
    showHevcBar({
      title: '画面没显示出来，正在自动换一种方式播放',
      reason: '视频解出来是正常的，只是没贴到屏幕上。软件正在自动重新加载；要是还不行，点右下角「重试」或把软件关掉重开。',
      hint: '诊断已记录；仍不行请把软件目录里的 playback-diag.txt 发给开发者定位。'
    });
  } else if (!S('hevcToldOnce')) { // v110：缺扩展只弹一次，之后默默转码兜底（小字提示保留）
    markHevcTold();
    showHevcBar(); // 实测没画面：不管 canPlayType 怎么说，都把扩展提示亮出来
  }
  if (transcodeTried.has(epId)) return; // 每集只自动转一次
  transcodeTried.add(epId);
  const hint = $('#speedHint');
  hint.textContent = (opts.reason === 'black' || opts.reason === 'no-frame') ? '画面一直是黑的，正在本机转码…' : (opts.reason === 'screen-black' ? '画面没显示出来，正在自动换方式…' : '画面解不出来，正在本机转码…'); hint.style.display = 'block';
  clearTimeout(hint._t); hint._t = setTimeout(() => { hint.style.display = 'none'; }, 6000);
  let newSrc = null;
  try { newSrc = await window.hg.videoTranscode(v.src); } catch (_) {}
  rendererDiag(['transcode ep=' + epId + ' result=' + (newSrc ? 'new-src' : 'fail')]);
  if (newSrc) {
    // 关键：换成新地址重新拉流——旧地址重载会被 Chromium 带 Range 续传请求，本地流没法按字节续传，会黑屏
    setVideoSrc(v, newSrc);
    v.play().catch(() => {});
    armNoPictureCheck(v, epId, { afterTranscode: true });
  } else {
    // 非加密直链（如网页 360p 回退通道）没有可转码的会话
    showHevcBar({
      title: '这个视频源无法自动转码',
      reason: '当前播放的是未加密的网页低清通道，本机缺少 HEVC 解码能力时只能出声音。装上微软官方免费扩展后重启软件即可正常播放。',
      hint: '装好扩展后点「重试」或重新点开这一集。'
    });
  }
}

// ---------- 播放失败可见化：看门狗 + 解密组件错误推送，失败时显示提示条 ----------
let playWatchdog = null;
function armPlayWatchdog(token) {
  if (playWatchdog) { clearTimeout(playWatchdog); playWatchdog = null; }
  playWatchdog = setTimeout(() => {
    if (token !== playToken) return; // 期间已换集
    showPlayError('视频流 15 秒未就绪', { loadPhase: true });
  }, 15000);
}
function disarmPlayWatchdog() {
  if (playWatchdog) { clearTimeout(playWatchdog); playWatchdog = null; }
}
function showPlayError(reason, opts = {}) {
  disarmPlayWatchdog();
  hideHevcBar(); // 两条提示都居中，叠在一起会互相盖住
  const txt = reason || '未知原因';
  const needLogin = /登录/.test(txt); // v48：登录过期这类错误，给一个直接重新扫码的按钮
  $('#peReason').textContent = txt;
  $('#peTitle').textContent = needLogin ? '需要重新登录' : '视频加载失败';
  $('#peLogin').style.display = needLogin ? 'inline-block' : 'none';
  // ffmpeg 提示只在拿到播放地址后的加载阶段才有意义；解析阶段不误导
  $('#peFfmpegHint').style.display = opts.loadPhase ? 'block' : 'none';
  $('#playErrorBar').style.display = 'block';
}
function hidePlayError() { $('#playErrorBar').style.display = 'none'; }

// ---------- v48：播放中断的自动恢复 ----------
// 黑屏停住、按钮变回 ▶、还没有任何提示，多半是播放器自己出错了（解码失败 / 流中途断开 / 卡死）。
// 这里统一收口：先重拉一次流 → 还不行就换本机转码 → 再不行就明确提示 + 「重试」按钮。
let recTries = { epId: null, count: 0, lastAt: 0, tok: 0 };
function toastHint(txt, ms) {
  const h = $('#speedHint'); if (!h) return;
  h.textContent = txt; h.style.display = 'block';
  clearTimeout(h._t); h._t = setTimeout(() => { h.style.display = 'none'; }, ms || 4000);
}
function onPlaybackError(v, kind) {
  if (miniActive) return;
  if (!currentSeries || !currentEps[currentEpIdx]) return;
  if (Number(v.dataset.tok) !== playToken) return; // 旧流的错误，不管
  const ep = currentEps[currentEpIdx];
  const now = Date.now();
  // v52：按「第几次播放尝试」去重，不再按 2.5 秒时间窗——同一次尝试的重复报错（媒体错误 + 解密进程退出）只算一次；
  // 自动恢复后若立刻又失败，那是新的一次尝试（playToken 已变），必须接着往下走，不能被时间窗吞掉。
  if (recTries.epId !== ep.id) recTries = { epId: ep.id, count: 0, lastAt: 0, tok: 0 };
  if (recTries.tok === playToken) return;
  recTries.tok = playToken;
  recTries.count++; recTries.lastAt = now;
  const e = v.error;
  rendererDiag(['play-broken ep=' + ep.id + ' kind=' + kind + ' try=' + recTries.count + ' code=' + (e ? e.code : 0) + ' msg=' + ((e && e.message) || '') + ' t=' + Math.round(v.currentTime || 0) + ' rs=' + v.readyState + ' vw=' + v.videoWidth + ' vh=' + v.videoHeight]);
  if (recTries.count === 1) {
    toastHint('画面中断，正在自动恢复…', 5000);
    // v52：断流恢复必须丢掉旧播放地址、重新取一条新地址（旧地址/会话已失效，复用只会秒失败）
    playEpisode(currentEpIdx, { auto: true, keepRetry: true, fresh: true });
    return;
  }
  if (recTries.count === 2 && !transcodeTried.has(ep.id) && currentPlayback && currentPlayback.protected) {
    toastHint('正在换一种方式解码，请稍等…', 5000);
    handleNoPicture(v, ep.id, { reason: kind });
    return;
  }
  showPlayError(kind === 'stall' ? '视频卡住不动了，点「重试」重新加载' : '视频播放中断，点「重试」重新加载');
}
function onVideoMediaError(v) {
  if (!v || v.id !== 'video') return;
  if (Number(v.dataset.tok) !== playToken) return;
  onPlaybackError(v, 'media');
}
// 播放中「进度不走」看门狗：卡住 8 秒当卡死处理（缓冲慢也算，重拉一次最省事）
let _stallPos = -1, _stallAt = 0, _stallHit = false;
setInterval(() => {
  try {
    const v = $('#video');
    if (miniActive || !v.src || v.paused || v.ended || v.seeking || !$('#page-play').classList.contains('active')) { _stallPos = -1; _stallHit = false; return; }
    if (Number(v.dataset.tok) !== playToken) { _stallPos = -1; return; }
    const t = v.currentTime;
    if (t !== _stallPos) { _stallPos = t; _stallAt = Date.now(); _stallHit = false; return; }
    if (!_stallAt) { _stallAt = Date.now(); return; }
    if (Date.now() - _stallAt > 8000 && !_stallHit) { _stallHit = true; onPlaybackError(v, 'stall'); }
  } catch (_) {}
}, 1500);

window.hg.onVideoError(t => {
  if (!$('#page-play').classList.contains('active')) return;
  const v = $('#video');
  // v71：只认当前这一路流的报错——换集/重试后旧流晚到的报错（token 对不上）直接丢掉，
  // 不然会把「需要重新登录」这种真正的提示盖成「解密组件异常退出」，连重新扫码的按钮都看不见
  if (t && t.token) {
    const curTok = (v && v.src) ? String(v.src).replace(/^hgvideo:\/\/p\//, '') : '';
    if (t.token !== curTok) return;
  }
  // 正在播的流中途断了（解密进程异常退出等）：走自动恢复，而不是只弹一个错误条
  if (v && v.src && Number(v.dataset.tok) === playToken && currentEps[currentEpIdx]) { onPlaybackError(v, 'stream'); return; }
  showPlayError(t && t.reason, { loadPhase: true });
});
$('#peRetry').addEventListener('click', () => {
  hidePlayError();
  playEpisode(currentEpIdx, { fresh: true }); // v52：手动重试也重新取播放地址，别拿失效旧地址再撞一次
});
$('#peLogin').addEventListener('click', () => { // v48：登录过期，一键重新扫码；v66：不先藏错误条，登录窗没开或中途关掉还能再点
  openLoginWindow('正在打开官方登录页，扫码后自动继续播放');
});
// v47：标清提示条（v48：登录过期时把「重试高清」换成「重新登录」）
function showSdBar(on, msg, needLogin) {
  const el = $('#sdBar'); if (!el) return;
  if (!on) { el.style.display = 'none'; return; }
  $('#sdText').textContent = msg || '高清通道暂时不可用，当前为标清 360p';
  const lg = $('#sdLogin'), rt = $('#sdRetry');
  if (lg) lg.style.display = needLogin ? 'inline-block' : 'none';
  if (rt) rt.style.display = needLogin ? 'none' : 'inline-block';
  el.style.display = 'flex';
}
$('#sdRetry').addEventListener('click', () => {
  if (!currentSeries || !currentEps[currentEpIdx]) return;
  playEpisode(currentEpIdx, { forceHD: true });
});
$('#sdLogin').addEventListener('click', () => {
  openLoginWindow('正在打开官方登录页，扫码后自动继续播放');
});

// v37：写观看历史。自动起播（opts.autoStart）直接跳过，避免推荐流第一部污染历史或覆盖在看进度
async function recordHistory(idx, opts = {}) {
  if (opts.autoStart || !currentSeries) return false;
  const prev = store.history[currentSeries.id];
  const keep = (prev && prev.epIdx === idx) ? { progress: prev.progress, duration: prev.duration } : {};
  store.history[currentSeries.id] = { epIdx: idx, seriesId: currentSeries.id, title: currentSeries.title, cover: currentSeries.cover, ts: Date.now(), epCount: currentEps.length, ...keep };
  await window.hg.dataSave(store);
  renderFav();
  return true;
}

// v49：清掉播放器里的旧画面。切剧/播放失败时用——以前切剧失败只弹错误条，
// 上一部的画面/模糊背景还留在播放区（系统小窗还停在上一部），看着就像「点了这部剧播的却是别的剧」。
function clearPlayerPicture() {
  try {
    const v = $('#video');
    if (v) {
      try { v.pause(); } catch (_) {}
      v.removeAttribute('src');
      v.removeAttribute('data-tok');
      try { v.load(); } catch (_) {}
      v.classList.remove('portrait', 'landscape');
    }
    const bg = $('#videoBg');
    if (bg) {
      try { bg.pause(); } catch (_) {}
      bg.removeAttribute('src');
      try { bg.load(); } catch (_) {}
    }
    resetPreload();
    const dm = $('#danmakuLayer');
    if (dm) dm.innerHTML = '';
  } catch (_) {}
}
// v49：主窗口切剧失败时，别让系统悬浮小窗还停在上一部
function stopMiniWindow() {
  if (!miniActive) return;
  miniActive = false; miniWasFirstReady = true;
  try { window.hg.miniClose(); } catch (_) {}
}
// v49：主进程抛回来的错误带一串「Error invoking remote method…」前缀，展示给用户前去掉
function cleanErrMsg(e) {
  let m = (e && e.message) || String(e || '');
  m = m.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
  return m;
}

async function playEpisode(idx, opts = {}) {
  if (!currentSeries || idx < 0 || idx >= currentEps.length) return;
  const token = ++playToken;
  pendingSeek = null; // 换集了：上一次没跳完的进度条位置作废
  autoStartMode = !!opts.autoStart; // 仅启动自动起播为 true；任何用户点播/切集都会清掉
  currentEpIdx = idx;
  skipOutroFired = false;
  effDur = 0;
  hidePlayError();
  hideHevcBar();
  showSdBar(false);
  setNoPicture(false);
  armPlayWatchdog(token); // 15 秒拿不到元数据视为失败
  if (!opts.auto || !pipActive) showPage('play'); // 自动连播且在小窗里播时不打断当前页面；用户主动点「去看」始终回到播放页
  updateFavBtn(); // 换集/换剧后同步心形状态
  const ep = currentEps[idx];
  if (!opts.keepRetry) { recTries = { epId: ep.id, count: 0, lastAt: 0, tok: 0 }; lateFixEp = ep.id; lateFixN = 0; } // v48：用户主动点播才清空自动恢复计数；v100：整集盯画面的补救次数也从头算
  transcodeTried.delete(ep.id); // 每次点播/切集都是新的一次尝试：同一集重播仍可再自动转码
  $('#playTitle').textContent = currentSeries.title + ' · ' + (ep.title || ('第' + (idx + 1) + '集'));
  $('#playAbstract').textContent = currentSeries.abstract || '';
  updateRail(); // v86：换集立刻刷新点赞/评论/弹幕数
  cmSyncEpisode(); // v86：评论抽屉开着时换集，自动刷成这一集的评论
  try {
    let pb = pbCache.get(ep.id);
    if (opts.forceHD || opts.fresh) { pbCache.delete(ep.id); pb = null; } // v47/v52：重试高清、断流重试都丢掉旧缓存，强制重新取地址
    if (!pb) {
      pb = await window.hg.playback(ep.id, currentSeries.id, opts.forceHD ? { forceHD: true } : undefined);
      if (pb && pb.source !== 'web') pbCacheSet(ep.id, pb); // v47：标清兜底地址不缓存，下一集/重播仍先试高清
    }
    if (token !== playToken) return; // 等待期间又换了集，本次作废
    currentPlayback = pb;
    // v47：走的是网页标清兜底（只有 360p）时亮出提示条，可一键重试高清
    const isWebFallback = pb && pb.source === 'web';
    if (isWebFallback) {
      if (pb.loginExpired) { // v48：登录过期自动退登了，提示条直接给「重新登录」
        showSdBar(true, '登录已过期，当前为标清 360p，重新登录后恢复高清', true);
        showToast('登录已过期，请重新登录');
      } else showSdBar(true);
    }
    if (opts.forceHD && !(isWebFallback && pb.loginExpired)) showToast(isWebFallback ? '高清通道还是没通，先用标清播放' : '已恢复高清播放');
    if (pb.deviceReset) { // 匿名设备额度用尽已自动换设备重试成功，让用户知道刚才为什么点不动
      const hint = $('#speedHint');
      hint.textContent = '播放额度已刷新，已自动重试'; hint.style.display = 'block';
      setTimeout(() => { hint.style.display = 'none'; }, 2500);
    }
    let v = $('#video');
    // 清晰度：默认最高；关闭「默认最高画质」则优先 720p 附近档位
    // v110：本机缺 HEVC 硬解时优先挑 H.264/AVC 档，同一集两编码都有就少触发转码
    const best = pickStream(pb) || pb.streams[pb.streams.length - 1];
    curStreamIdx = pb.streams.indexOf(best);
    $('#btnQuality').textContent = best.definition || (best.height ? best.height + 'p' : '画质');
    renderQualityMenu(pb);
    // v111：弹幕等新流的画面真正接上再加载——原来在这里就拉下一集弹幕，
    // 加密流起播要等解密通道（await videoProxy），这几秒旧画面还在播，
    // 新一集的弹幕列表却已就位，timeupdate 一触发就把下一集的弹幕放出来了
    // v70：从哪一秒起播——指定位置 / 续播上次进度 / 跳过片头。
    // 加密流直接把这个秒数交给主进程（解密进程 -ss 从最近关键帧起流），不再等元数据后硬跳（原来跳不动）
    const h0 = currentSeries && store.history[currentSeries.id];
    let startAt = 0;
    if (opts.startAt != null) startAt = Math.max(0, +opts.startAt || 0);
    else if (h0 && h0.epIdx === idx && h0.progress > 1) startAt = h0.progress;
    if (startAt < 1 && S('skipIntro') > 0) startAt = S('skipIntro');
    if (pb.duration && startAt > pb.duration - 1) startAt = 0; // 上次看到末尾了，从头播
    const protStream = !!(pb.protected && pb.contentKey);
    // v112：playBase 不再提前清零——起流要等解密通道（1~4 秒），这几秒旧画面还在播、
    // 旧弹幕列表也还活着（v111 起弹幕等画面接上才换）。提前清零会让旧画面的整集时间
    // 瞬间跳回「流内位置」，弹幕按错位时间重新对齐，旧画面上会飘出早在一分钟前的弹幕。
    // 改成：起流期间保留旧 playBase（旧画面和旧弹幕继续对得上），新基线与换源同一拍生效。
    // 连播无缝切换：预载流已就绪则直接换元素，全程不清空旧画面（要续播位置时不用预载，那一路从头）
    if (preState.epId === ep.id && preState.ready && startAt < 1) {
      playBase = 0; // 预载直换与换元素同一拍，旧元素当场停播，不存在错位窗口
      swapToPreloaded();
      v = $('#video'); // 已切换为预载元素
      v.dataset.tok = token;
      rendererDiag(['swap-preloaded ep=' + ep.id]); // v98：连播是「预载直换」还是「重新拉流」，诊断里能看出来
    } else {
      if (protStream) {
        // 加密流走本地解密代理（带起播位置）
        let r = await window.hg.videoProxy(best.url, pb.contentKey, undefined, startAt);
        if (token !== playToken) return;
        if (!r) r = await window.hg.videoProxy(best.url, pb.contentKey); // 被取代了：退回从头起流
        if (token !== playToken) return;
        if (!r) throw new Error('视频流启动失败，请重试');
        const src = r.src || r;
        playBase = (r && Number.isFinite(+r.base)) ? Math.max(0, +r.base) : startAt; // v112：新基线与换源同一拍生效
        rendererDiag(['stream-start ep=' + ep.id + ' startAt=' + Math.round(startAt) + ' base=' + Math.round(playBase) + ' probed=' + (r && r.probed ? 'yes' : 'no')]); // v112：起播基线与探测结果落诊断
        if (miniActive) window.hg.miniStream({ src, time: 0, base: playBase, total: pb.duration || 0, rate: S('playSpeed') || 1, volume: Math.min(1, Math.max(0, S('volume') / 100)), muted: !!S('muted'), title: currentSeries.title + ' · ' + (ep.title || ''), paused: false });
        else setVideoSrc(v, src);
      } else {
        playBase = 0; // v112：与换源同一拍
        if (miniActive) window.hg.miniStream({ src: best.url, time: 0, base: 0, total: pb.duration || 0, rate: S('playSpeed') || 1, volume: Math.min(1, Math.max(0, S('volume') / 100)), muted: !!S('muted'), title: currentSeries.title + ' · ' + (ep.title || ''), paused: false });
        else setVideoSrc(v, best.url);
      }
      v.dataset.tok = token;
      resetPreload();
    }
    loadDanmaku(); // v111：画面接上了才换弹幕，旧画面不再飘下一集的弹幕
    if (miniActive) { // 系统小窗播放中：主窗口不动画面，进度与时长用接口兜底
      effDur = pb.duration || effDur;
      disarmPlayWatchdog(); hidePlayError();
      $('#playTitle').textContent = currentSeries.title + ' · ' + (ep.title || ('第' + (idx + 1) + '集'));
      renderEpPanel();
      return;
    }
    // 黑边模糊填充：背景层同步同一画面
    const bg = $('#videoBg');
    if (S('blurFill')) { setVideoSrc(bg, v.src); bg.play().catch(() => {}); } else bg.removeAttribute('src');
    // 换集不重置音量/倍速
    v.volume = Math.min(1, Math.max(0, S('volume') / 100));
    v.muted = !!S('muted');
    v.playbackRate = S('playSpeed') || 1;
    $('#btnSpeed').textContent = (S('playSpeed') || 1) + 'x';
    $('#volSlider').value = S('volume');
    setIco($('#btnVol'), volIco(S('muted'), S('volume')));
    v.play().catch(() => {});
    // 竖屏/横屏判断（预载元素元数据可能已就绪，直接补一次）
    const applyMeta = () => {
      const portrait = v.videoHeight > v.videoWidth;
      // v40：用 classList 切换，别整体覆盖 className（会把小窗的 pip-video 冲掉，连播时把小窗撑爆）
      v.classList.toggle('portrait', portrait);
      v.classList.toggle('landscape', !portrait);
      $('#videoWrap').classList.toggle('blurfill', S('blurFill') && portrait);
      // 非加密直链可原生定位：续播/跳片头仍用 currentTime 跳；加密流已在起流时按 startAt 定位
      if (!protStream && startAt > 1 && v.currentTime < 1) safeSeek(v, startAt);
      // 总时长以视频元数据为准；元数据明显偏小（如只解析到前几秒）时用接口时长兜底
      if (pb.duration && (!isFinite(v.duration) || v.duration < pb.duration - 0.5)) effDur = pb.duration;
      else effDur = (isFinite(v.duration) && v.duration > 0) ? (playBase + v.duration) : (pb.duration || 0);
    };
    if (v.readyState >= 1) { applyMeta(); disarmPlayWatchdog(); hidePlayError(); }
    armNoPictureCheck(v, ep.id);
    v.addEventListener('loadedmetadata', function onMeta() {
      v.removeEventListener('loadedmetadata', onMeta);
      disarmPlayWatchdog();
      hidePlayError();
      applyMeta();
    });
    // 提前缓存后面几集
    const n = S('prefetchCount') || 0;
    for (let i = 1; i <= n; i++) {
      const nxt = currentEps[idx + i];
      if (nxt && !pbCache.has(nxt.id)) window.hg.playback(nxt.id, currentSeries.id).then(p => { if (p && p.source !== 'web') pbCacheSet(nxt.id, p); }).catch(() => {});
    }
    // 记录历史（同一集保留续播进度）；启动自动起播不写、不覆盖已有记录
    await recordHistory(idx, opts);
    switchEpTab('eps');
    renderEpPanel();
    renderSeriesTab();
  } catch (e) {
    // v49：播放失败把旧画面清干净（不然屏幕还停在上一部），小窗也一并关掉
    clearPlayerPicture();
    stopMiniWindow();
    currentPlayback = null;
    const msg = cleanErrMsg(e);
    $('#playAbstract').textContent = '播放失败：' + msg;
    showPlayError(msg);
  }
}

function renderEpPanel() {
  const grid = $('#epGridPlay');
  const segBar = $('#epSegBar');
  grid.innerHTML = '';
  const PER = 30;
  const total = currentEps.length;
  $('#epTotal').textContent = '更新至' + total + '集';
  const renderSeg = si => {
    grid.innerHTML = '';
    currentEps.slice(si * PER, si * PER + PER).forEach((ep, j) => {
      const i = si * PER + j;
      const b = document.createElement('div');
      const marked = !!(store.epMarks && ep.id && store.epMarks[ep.id]); // v103：记过单集书签的集
      b.className = 'ep-btn' + (i === currentEpIdx ? ' current' : '') + (marked ? ' marked' : '');
      if (marked) b.title = '记了单集书签';
      const m = String(ep.title || '').match(/第\s*(\d+)\s*集/);
      b.textContent = m ? m[1] : String(i + 1);
      b.addEventListener('click', () => playEpisode(i));
      grid.appendChild(b);
    });
    $$('#epSegBar span').forEach((el, k) => el.classList.toggle('on', k === si));
  };
  buildSegments(segBar, total, currentEpIdx, renderSeg);
}

function switchEpTab(which) {
  $('#tabEps').classList.toggle('active', which === 'eps');
  $('#tabSeries').classList.toggle('active', which === 'series');
  $('#epGridPlay').style.display = which === 'eps' ? '' : 'none';
  $('#epSegBar').style.display = which === 'eps' ? '' : 'none';
  $('#seriesListPlay').style.display = which === 'series' ? '' : 'none';
}

// 系列剧：接口取到多季合集才显示标签页，取不到就不放假标签
async function renderSeriesTab() {
  const tab = $('#tabSeries'), list = $('#seriesListPlay');
  tab.style.display = 'none';
  tab.classList.remove('active');
  list.innerHTML = '';
  if (!currentSeries) return;
  try {
    const seasons = await window.hg.seasons(currentSeries.id);
    cacheSeasons(currentSeries.id, seasons);
    if (!seasons || seasons.length < 2) return;
    tab.textContent = '系列剧 ' + seasons.length;
    tab.style.display = '';
    seasons.forEach(s => {
      const d = document.createElement('div');
      d.className = 'series-card' + (s.seriesId === currentSeries.id ? ' current' : '');
      const fmtHeat = h => {
        const n = Number(String(h).replace(/[^\d.]/g, ''));
        if (!n) return '';
        return n >= 10000 ? (n / 10000).toFixed(n >= 1000000 ? 0 : 1).replace(/\.0$/, '') + '万热度' : n + '热度';
      };
      d.innerHTML = `<img class="sc-cover" ${s.cover ? `src="${coverSrc(s.cover)}"` : 'src=""'} alt="">` +
        `<div class="sc-info"><div class="sc-title">${esc(s.title || ('第' + (s.index || 1) + '部'))}</div>` +
        `<div class="sc-sub">第${s.index || 1}季${s.episodeCount ? ' · 共' + s.episodeCount + '集' : ''}${s.heat ? ' · ' + esc(fmtHeat(s.heat)) : ''}</div></div>`;
      // 未上线的部：右侧显示预约按钮；已上线的显示「播放」
      if (!s.episodeCount) {
        const reserved = !!store.reservations[s.seriesId];
        const btn = document.createElement('span');
        btn.className = 'reserve-btn' + (reserved ? ' on' : '');
        btn.textContent = reserved ? '已预约' : '预约';
        btn.addEventListener('click', e => {
          e.stopPropagation();
          toggleReserve(s);
          renderSeriesTab();
        });
        d.appendChild(btn);
      } else {
        const play = document.createElement('span');
        play.className = 'sc-play';
        play.textContent = '播放';
        d.appendChild(play);
      }
      d.addEventListener('click', async () => {
        if (s.seriesId === currentSeries.id) return;
        switchEpTab('eps');
        $('#epPanel').classList.remove('open');
        await openDetail(s.seriesId);
        // 续播：看过这部就从上次位置继续，没看过从头
        const h = store.history[s.seriesId];
        playEpisode(h ? (h.epIdx || 0) : 0);
      });
      list.appendChild(d);
    });
  } catch (e) { /* 取不到就不显示 */ }
}

// ---------- 播放增强（快捷键/全屏/滚轮/无操作暂停） ----------
let holdTimer = null;
let idleTimer = null;
// v50：全屏时右上角显示本地时间（24 小时制）；退出全屏或不在播放页自动隐藏
let fsActive = false, fsClockTimer = null;
function fsClockText() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function syncFsClock() {
  const el = $('#fsClock');
  if (!el) return;
  // 网页全屏（设置里关掉「窗口全屏」时）只显示全屏元素内部，把时钟临时挪进全屏画面
  const fsEl = document.fullscreenElement;
  const host = fsEl || $('#page-play');
  if (host && el.parentElement !== host) host.appendChild(el);
  const rail = $('#playRail'); // v90：网页全屏时互动栏也一起挪进全屏画面
  if (rail && host && rail.parentElement !== host) host.appendChild(rail);
  const on = (fsActive || !!fsEl) && $('#page-play').classList.contains('active');
  const page = $('#page-play');
  if (page) page.classList.toggle('fs-on', on);
  if (on) {
    el.textContent = fsClockText();
    el.classList.add('on');
    if (!fsClockTimer) fsClockTimer = setInterval(() => { el.textContent = fsClockText(); }, 1000);
    if (rail) rail.classList.add('rail-hide'); // v90：一进全屏先把右侧互动栏收起来，动鼠标再出来
    armIdleHide(); // v90：之后鼠标不动一会儿，控制条和右侧互动栏一起收起
  } else {
    el.classList.remove('on');
    if (fsClockTimer) { clearInterval(fsClockTimer); fsClockTimer = null; }
    if (rail) rail.classList.remove('rail-hide');
  }
}
// v90：全屏时鼠标不动，控制条和右侧互动栏一起隐藏；动一下鼠标都回来
function hideIdleChrome() {
  if (!$('#page-play').classList.contains('active')) return; // 已离开播放页，不再收起侧栏
  if (noPictureNow) return; // 没画面时不收控制条，方便点「安装扩展」/重试
  if (document.activeElement && document.activeElement.id === 'dmInput') return; // v63：正在输入弹幕别收控制条
  if (document.activeElement && document.activeElement.id === 'cmInput') return; // v86：正在写评论别收控制条
  if (dmEmojiOpen) return; // v64：表情面板开着别收控制条
  if (cmState.open || cmState.emojiOpen) return; // v86：评论抽屉开着别收控制条
  $('#playOverlay').classList.add('hidden');
  if (fsActive || document.fullscreenElement) { const rail = $('#playRail'); if (rail) rail.classList.add('rail-hide'); }
  if (S('sidebarMode') === 'auto' && !$('#sidebar').matches(':hover')) sideCollapse(true);
}
function armIdleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideIdleChrome, 2500);
}
function bindFsClock() {
  window.hg.onFullscreen(s => {
    fsActive = !!(s && s.on);
    // 窗口全屏时收起标题栏和侧栏（按钮、快捷键、F11、系统操作都走这里）
    $('#titlebar').classList.toggle('fullscreen-hide', fsActive);
    $('#sidebar').classList.toggle('fullscreen-hide', fsActive);
    syncFsClock();
  });
  document.addEventListener('fullscreenchange', syncFsClock);
  window.hg.win('isFullscreen').then(fs => { fsActive = !!fs; syncFsClock(); }).catch(() => {});
}
function toggleFullscreen() {
  const v = $('#video');
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  if (S('fsWindow')) {
    window.hg.win('isFullscreen').then(fs => {
      window.hg.win('fullscreen', !fs);
      $('#titlebar').classList.toggle('fullscreen-hide', !fs);
      $('#sidebar').classList.toggle('fullscreen-hide', !fs);
    });
  } else {
    // 网页全屏走整个播放区（含弹幕/模糊背景），时钟才能一起带进全屏画面
    const wrap = $('#videoWrap') || v;
    if (wrap.requestFullscreen) wrap.requestFullscreen(); else wrap.webkitRequestFullscreen && wrap.webkitRequestFullscreen();
  }
}
function bindPlayerExtras() {
  const v = $('#video');
  // 键盘：←/→ 快进快退，长按 → 加速；空格暂停；ESC 退出全屏（窗口全屏或网页全屏都管）
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Escape') {
      if (document.fullscreenElement) { document.exitFullscreen(); e.preventDefault(); return; }
      window.hg.win('isFullscreen').then(fs => {
        if (fs) {
          window.hg.win('fullscreen', false);
          $('#titlebar').classList.remove('fullscreen-hide');
          $('#sidebar').classList.remove('fullscreen-hide');
        }
      });
      return;
    }
    if (!$('#page-play').classList.contains('active')) return;
    if (e.key === 'ArrowRight') {
      if (!e.repeat && !holdTimer) {
        holdTimer = setTimeout(() => {
          holdTimer = null; // 已进入加速模式，松开时不再额外快进
          v.playbackRate = S('holdSpeed');
          $('#speedHint').textContent = S('holdSpeed') + 'x 加速中…';
          $('#speedHint').style.display = 'block';
        }, 600);
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft') {
      if (miniActive) { e.preventDefault(); return; }
      streamSeek(Math.max(0, absTime(v) - S('seekSeconds'))).then(ok => { if (!ok) seekTip(); });
      e.preventDefault();
    } else if (e.key === ' ') {
      if (e.target.tagName === 'BUTTON') e.target.blur(); // 别让空格误触聚焦中的按钮
      if (v.paused) v.play().catch(() => {}); else v.pause();
      e.preventDefault();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const step = e.key === 'ArrowUp' ? 5 : -5;
      const val = Math.min(100, Math.max(0, S('volume') + step));
      store.settings.volume = val; store.settings.muted = false;
      window.hg.dataSave(store); window.hg.notifySettings(store.settings);
      v.volume = val / 100; v.muted = false;
      $('#volSlider').value = val;
      setIco($('#btnVol'), volIco(false, val));
      $('#speedHint').textContent = '音量 ' + val + '%';
      $('#speedHint').style.display = 'block';
      clearTimeout(window._volHintT);
      window._volHintT = setTimeout(() => $('#speedHint').style.display = 'none', 1200);
      e.preventDefault();
    }
  });
  document.addEventListener('keyup', e => {
    if (e.key === 'ArrowRight') {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (!$('#page-play').classList.contains('active') || miniActive) return;
      streamSeek(absTime(v) + S('seekSeconds')).then(ok => { if (!ok) seekTip(); });
      v.playbackRate = S('playSpeed') || 1; // 恢复用户设定的倍速，而非固定 1x
      $('#speedHint').style.display = 'none';
    } else if (e.key === 'ArrowLeft') {
      // keydown 已处理
    }
  });
  // 全屏走底部控制条 / 双击 / 中键（v91：右上角重复的全屏按钮删掉）
  $('#videoWrap').addEventListener('dblclick', () => { if (S('dblClick') === 'fullscreen') toggleFullscreen(); });
  $('#videoWrap').addEventListener('auxclick', e => { if (e.button === 1 && S('middleFs')) { e.preventDefault(); toggleFullscreen(); } });
  // 单击画面暂停/继续（按钮、面板、进度条、音量条除外；双击全屏不重复触发）
  $('#page-play').addEventListener('click', e => {
    if (e.detail > 1) return;
    // v92：评论抽屉、右侧互动栏、清晰度/倍速菜单也排除——点里面任何地方都不该顺带暂停/继续
    if (e.target.closest('#epPanel, #speedMenu, #qualityMenu, #qualityWrap, #speedWrap, #playRail, #commentPanel, .ctrl-btn, .overlay-btn, .overlay-top, #progress, #volSlider, #miniResume, #dmSendRow, button, input, textarea, select, a, label')) return;
    const vv = $('#video');
    if (vv.paused) vv.play().catch(() => {}); else vv.pause();
  });
  // 滚轮：推荐流里切上一部/下一部剧（v40），其他入口（搜索/榜单/收藏/历史/追更等）仍是换集。
  // 绑在播放页上，浮层盖住视频层也不影响；面板/菜单内滚动不触发。
  // 一次滚动惯性（连续滚轮事件）只切一次：惯性期间持续顺延锁定，停手 600ms 后才解锁
  // v41：切到当前列表末尾且还有下一页时，先加载下一页再继续切（不再卡在首屏 8 部）
  async function switchFeedSeries(dir) {
    if (recIdx < 0 || !recItems.length) return false;
    const target = recIdx + dir;
    if (target < 0) { showToast('已经是推荐第一部了'); return true; }
    if (target >= recItems.length) {
      if (!recHasMore) { showToast('已经是推荐最后一部了'); return true; }
      if (feedSwitchBusy) { showToast('正在加载更多推荐…'); return true; }
      feedSwitchBusy = true;
      showToast('正在加载更多推荐…');
      try { await loadMoreDiscover(); } catch (e) { /* 失败提示在 loadMoreDiscover 里 */ }
      feedSwitchBusy = false;
      if (target >= recItems.length) {
        if (!recHasMore) showToast('已经是推荐最后一部了');
        else showToast('正在加载更多推荐，请稍后再滚一次');
        return true;
      }
    }
    const it = recItems[target];
    showToast('推荐 第 ' + (target + 1) + '/' + recItems.length + ' 部 · ' + (it.title || ''));
    playFromCard(it.id, { feedIdx: target });
    // 临近末尾后台预取下一页，滚到底不用等
    if (recHasMore && target >= recItems.length - 3 && !recLoading) loadMoreDiscover().catch(() => {});
    return true;
  }
  let wheelLock = false, wheelTimer = null;
  $('#page-play').addEventListener('wheel', e => {
    if (S('wheelAction') !== 'episode') return;
    if (e.target.closest('#epPanel, #speedMenu, #volSlider, #dmSendRow, #commentPanel')) return;
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => wheelLock = false, 600);
    if (wheelLock) return;
    wheelLock = true;
    const dir = e.deltaY > 0 ? 1 : -1;
    if (recIdx >= 0 && recItems.length) { switchFeedSeries(dir); return; } // 推荐流：切剧
    playEpisode(currentEpIdx + dir);
  }, { passive: true });
  // 长时间无操作暂停
  const resetIdle = () => {
    clearTimeout(idleTimer);
    $('#idleHint').style.display = 'none';
    const min = S('idlePauseMin');
    if (min > 0) idleTimer = setTimeout(() => {
      if ($('#page-play').classList.contains('active') && !$('#video').paused) {
        $('#video').pause();
        $('#idleHint').textContent = '已暂停：' + min + ' 分钟无操作，点击画面继续';
        $('#idleHint').style.display = 'block';
      }
    }, min * 60000);
  };
  ['mousemove', 'keydown', 'click'].forEach(ev => document.addEventListener(ev, resetIdle));
  resetIdle();
}

let lastProgressSave = 0;
function saveProgress() {
  const v = $('#video');
  if (autoStartMode) return; // v37：自动起播不推进度、不改历史
  if (miniActive) { // 系统小窗播放中：进度来自小窗上报
    if (currentSeries && miniDur) {
      const h = store.history[currentSeries.id];
      if (h && h.epIdx === currentEpIdx) { h.progress = miniTime; h.duration = miniDur; const now = Date.now(); if (now - lastProgressSave > 5000) { lastProgressSave = now; window.hg.dataSave(store); } }
    }
    return;
  }
  if (currentSeries && currentEpIdx >= 0 && (effDur || v.duration)) {
    const h = store.history[currentSeries.id];
    if (h && h.epIdx === currentEpIdx) {
      const t = playBase + v.currentTime;
      h.progress = effDur > 0 ? Math.min(effDur, t) : t;
      h.duration = effDur || ((isFinite(v.duration) && v.duration > 0) ? (playBase + v.duration) : 0) || h.duration || 0;
      const now = Date.now();
      if (now - lastProgressSave > 5000) { lastProgressSave = now; window.hg.dataSave(store); } // 每5秒落盘一次，重启也能续播
    }
  }
}

// ---------- 预约（追更） ----------
// v41：追更/预约页按「已上线 / 待上线」分两个 tab（云端 is_online 分 tab 拉取）；本机取消记 tombstone 防止再被云端拉回
let followTab = 'online';
function toggleReserve(s) {
  const old = store.reservations[s.seriesId];
  if (old) {
    delete store.reservations[s.seriesId];
    if (!store.reservationsRemoved) store.reservationsRemoved = {};
    store.reservationsRemoved[s.seriesId] = Date.now();
    // 云端同步来的预约（带 online 标记）取消时一并通知云端，失败不影响本地
    if (old.online !== undefined) window.hg.cloudUnreserve(s.seriesId, old.online === true).catch(() => {});
  } else {
    store.reservations[s.seriesId] = { seriesId: s.seriesId, title: s.title || '', ts: Date.now() };
    if (store.reservationsRemoved) delete store.reservationsRemoved[s.seriesId];
  }
  window.hg.dataSave(store);
  updateFollowBadge();
  if ($('#page-follow') && $('#page-follow').classList.contains('active')) renderFollow();
}
function updateFollowBadge() {
  // v102：按页面上真正看得到的卡片数来算（已上线去重、待上线滤掉同名）
  const g = followGroups();
  const n = g.onlineList.length + g.offlineList.length;
  const b = $('#followBadge');
  b.textContent = n;
  b.style.display = n ? '' : 'none';
}
function fmtPublishAt(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '';
  const md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return d.getFullYear() === new Date().getFullYear() ? md : d.getFullYear() + '年' + md;
}
// 本机取消预约：先本地移除 + tombstone，再 best-effort 同步云端删除
async function cancelReserve(id, online) {
  delete store.reservations[id];
  if (!store.reservationsRemoved) store.reservationsRemoved = {};
  store.reservationsRemoved[id] = Date.now();
  await window.hg.dataSave(store);
  updateFollowBadge();
  renderFollow();
  try {
    const res = await window.hg.cloudUnreserve(id, !!online);
    showToast(res && res.ok ? '已取消预约（已同步云端）' : '已在本机取消预约，云端未同步');
  } catch (e) { showToast('已在本机取消预约，云端未同步'); }
}
// v101：同一部剧云端可能同时挂「已上线」「待上线」两条（多季/改期残留）；
// 已上线按剧名去重只留一张卡（取消时云端多条一起取消），待上线里同名剧隐藏
function normTitle(t) { return String(t || '').replace(/\s+/g, '').trim(); }
// v102：把预约列表整理成页面展示的两组（已上线按剧名去重 / 待上线滤掉同名）
// 被隐藏的同名待上线条目挂进已上线组，取消时一起处理，免得取消后又冒出来
function followGroups() {
  const all = Object.keys(store.reservations || {}).map(id => ({ ...store.reservations[id], id }));
  const onlineRaw = all.filter(r => r.online === true);
  const offlineRaw = all.filter(r => r.online !== true);
  const onMap = new Map();
  onlineRaw.forEach(r => {
    const key = normTitle(r.title) || ('id:' + r.id);
    const g = onMap.get(key);
    if (!g) { onMap.set(key, { ...r, ids: [r.id], members: [{ id: r.id, online: true }] }); return; }
    g.ids.push(r.id);
    g.members.push({ id: r.id, online: true });
    if ((r.epCount || 0) > (g.epCount || 0) || ((r.epCount || 0) === (g.epCount || 0) && (r.ts || 0) > (g.ts || 0))) {
      onMap.set(key, { ...r, ids: g.ids, members: g.members });
    }
  });
  const onlineList = Array.from(onMap.values());
  const onlineByTitle = new Map();
  onlineList.forEach(g => { const t = normTitle(g.title); if (t) onlineByTitle.set(t, g); });
  const offlineList = [];
  offlineRaw.forEach(r => {
    const t = normTitle(r.title);
    const g = t && onlineByTitle.get(t);
    if (g) { g.ids.push(r.id); g.members.push({ id: r.id, online: false }); return; }
    offlineList.push(r);
  });
  return { onlineList, offlineList };
}
let followRefreshTimer = null;
function scheduleFollowRefresh() {
  if (followRefreshTimer) return;
  followRefreshTimer = setTimeout(() => {
    followRefreshTimer = null;
    if ($('#page-follow') && $('#page-follow').classList.contains('active')) renderFollow();
  }, 300);
}
// 本机取消多条预约（去重后的一张卡可能对应云端多条，每条各自带 is_online 标志）
async function cancelReserveMany(items) {
  const list = (items || []).filter(x => x && x.id);
  if (!list.length) return;
  if (!store.reservationsRemoved) store.reservationsRemoved = {};
  const now = Date.now();
  list.forEach(it => { delete store.reservations[it.id]; store.reservationsRemoved[it.id] = now; });
  await window.hg.dataSave(store);
  updateFollowBadge();
  renderFollow();
  let okN = 0;
  for (const it of list) {
    try { const res = await window.hg.cloudUnreserve(it.id, it.online === true); if (res && res.ok) okN++; } catch (e) {}
  }
  showToast(okN === list.length ? '已取消预约（已同步云端）' : '已在本机取消预约，云端未同步');
}
function renderFollow() {
  const grid = $('#followGrid');
  const tabs = $('#followTabs');
  if (!grid) return;
  grid.innerHTML = '';
  if (tabs) tabs.innerHTML = '';
  const all = Object.keys(store.reservations || {}).map(id => ({ ...store.reservations[id], id }));
  if (!all.length) {
    if (tabs) tabs.style.display = 'none';
    grid.innerHTML = '<div class="empty">还没有预约。系列剧里没上线的部，点「预约」就会出现在这里</div>';
    return;
  }
  // 已上线按剧名分组去重：组内取集数多的，集数一样取加入晚的；待上线里同名剧不重复显示
  const { onlineList, offlineList } = followGroups();
  // 当前 tab 没内容就自动切到另一组
  if (followTab === 'online' && !onlineList.length) followTab = 'offline';
  if (followTab === 'offline' && !offlineList.length) followTab = 'online';
  if (tabs) {
    tabs.style.display = '';
    [['online', '已上线', onlineList.length], ['offline', '待上线', offlineList.length]].forEach(([key, label, n]) => {
      const sp = document.createElement('span');
      sp.textContent = label + ' ' + n;
      if (followTab === key) sp.classList.add('on');
      sp.addEventListener('click', () => { followTab = key; renderFollow(); });
      tabs.appendChild(sp);
    });
  }
  const list = followTab === 'online' ? onlineList : offlineList;
  if (!list.length) {
    grid.innerHTML = '<div class="empty">' + (followTab === 'online' ? '暂无已上线的预约' : '暂无待上线的预约') + '</div>';
    return;
  }
  // 待上线按预计上线日期从近到远；没日期的排后面；已上线按加入时间倒序
  list.sort((a, b) => {
    if (followTab === 'offline') {
      const pa = a.publishAt || Infinity, pb = b.publishAt || Infinity;
      if (pa !== pb) return pa - pb;
    }
    return (b.ts || 0) - (a.ts || 0);
  });
  list.forEach(r => {
    const id = r.id;
    const div = document.createElement('div');
    div.className = 'card';
    const isOnline = followTab === 'online';
    // v82：已上线卡片显示集数（已上线 · 共 80 集），第二行放「点击播放 / 取消预约」
    const epTxt = r.epCount > 0 ? ' · 共 ' + r.epCount + ' 集' : '';
    const goneTxt = r.gone ? '已下架，查不到了' : (fmtPublishAt(r.publishAt) || r.note || '待上线');
    const sub = isOnline
      ? '<span class="st">已上线' + epTxt + '</span><span class="rsv-row"><span class="st-act">点击播放</span><span class="del-btn">取消预约</span></span>'
      : '<span class="st">' + esc(goneTxt) + '</span><span class="del-btn">取消预约</span>';
    div.innerHTML = `<img ${r.cover ? `src="${coverSrc(r.cover)}"` : 'class="cover-ph"'} loading="lazy" decoding="async"><span class="rsv-tag">已预约</span><div class="t">${esc(r.title || '加载中…')}</div><div class="s rsv-sub">${sub}</div>`;
    if (!r.cover) requestCover(r, div.querySelector('img'));
    div.querySelector('.del-btn').addEventListener('click', e => {
      e.stopPropagation();
      cancelReserveMany(r.members && r.members.length ? r.members : [{ id, online: r.online === true }]);
    });
    div.addEventListener('click', () => {
      // 已上线：直接起播；待上线：进详情页看分集/系列
      if (r.online === true) playFromCard(id);
      else openDetail(id);
    });
    grid.appendChild(div);
    // 10 分钟内查过且确认下架的，不重复请求
    const rec0 = store.reservations && store.reservations[id];
    if (!isOnline && r.gone && rec0 && rec0.rsvCheckAt && (Date.now() - rec0.rsvCheckAt < 10 * 60 * 1000)) return;
    if (rec0) rec0.rsvCheckAt = Date.now();
    // 异步补封面和标题（不覆盖预计上线日期/备注）
    window.hg.detail(id).then(d => {
      if (!d) return;
      // v102：之前因瞬时错误标过「已下架」的，查到了就恢复正常
      if (!isOnline && rec0 && rec0.gone) {
        rec0.gone = false; r.gone = false; window.hg.dataSave(store);
        const st0 = div.querySelector('.st');
        if (st0) st0.textContent = fmtPublishAt(r.publishAt) || r.note || '待上线';
      }
      if (d.cover && !r.cover) { r.cover = d.cover; const img = div.querySelector('img'); if (img) { img.src = coverSrc(d.cover); img.classList.remove('cover-ph'); } }
      if (d.title && !r.title) { r.title = d.title; div.querySelector('.t').textContent = d.title; }
      // v101：待上线的剧其实已经上线了（详情有集数）→ 直接挪到「已上线」
      if (!isOnline && d.episode_count > 0 && rec0 && rec0.online !== true) {
        rec0.online = true;
        rec0.gone = false;
        window.hg.dataSave(store);
        scheduleFollowRefresh();
        return;
      }
      // v82：已上线卡片补上集数并记住（下次直接显示，集数变多也会刷新）
      if (d.episode_count > 0 && r.epCount !== d.episode_count) {
        r.epCount = d.episode_count;
        const st = div.querySelector('.st');
        if (st && isOnline) st.textContent = '已上线 · 共 ' + d.episode_count + ' 集';
        const rec = store.reservations && store.reservations[id];
        if (rec && rec.epCount !== d.episode_count) { rec.epCount = d.episode_count; window.hg.dataSave(store); }
      }
    }).catch(err => {
      // v101：待上线的剧详情查不到（已下架）→ 标成「已下架，查不到了」
      // v102：服务异常/101000 只是临时抽风，不标下架，10 分钟后重试
      const msg = String((err && err.message) || err || '');
      if (!isOnline && /content_gone|已下架|101001/.test(msg)) {
        const rec1 = store.reservations && store.reservations[id];
        if (rec1 && !rec1.gone) { rec1.gone = true; window.hg.dataSave(store); scheduleFollowRefresh(); }
      }
    });
  });
}

// 点历史卡片：直接从上次看的集和进度接着播
async function resumeFromHistory(seriesId) {
  await playFromCard(seriesId); // v38：历史卡片直接续播（playFromCard 自己按历史集数续播）
}

// ---------- 上新消息 ----------
// 检查预约的剧是否上线、追的剧是否更新集数，有变化就生成消息
async function checkUpdates() {
  let changed = false;
  const pushMsg = m => { store.messages.unshift({ ts: Date.now(), read: false, ...m }); changed = true; };
  // 预约的剧上线
  for (const id of Object.keys(store.reservations || {})) {
    try {
      const r = store.reservations[id];
      const d = await window.hg.detail(id);
      if (!d) continue;
      if (d.title) r.title = d.title;
      // v82：顺手把集数记下来（已上线卡片直接显示「共 N 集」）
      if (d.episode_count > 0 && r.epCount !== d.episode_count) { r.epCount = d.episode_count; changed = true; }
      if (r.online === true) continue; // v41：云端已标记已上线，不再重复发上线消息
      if (d.episode_count > 0) {
        r.online = true;
        changed = true;
        if (!store.messages.some(m => m.type === 'online' && m.seriesId === id)) {
          pushMsg({ type: 'online', seriesId: id, title: d.title, text: `你预约的《${d.title}》已上线，共 ${d.episode_count} 集` });
        }
      }
    } catch (e) { /* 单个查询失败不影响其他 */ }
  }
  // 追的剧更新集数（首次只记录集数，不发消息）；只查最近 30 条，历史再多也不拖慢
  const histKeys = Object.keys(store.history || {})
    .sort((a, b) => ((store.history[b] || {}).ts || 0) - ((store.history[a] || {}).ts || 0))
    .slice(0, 30);
  for (const key of histKeys) {
    const h = store.history[key];
    try {
      const d = await window.hg.detail(key);
      if (!d || !d.episode_count) continue;
      if (h.epCount == null) { h.epCount = d.episode_count; changed = true; continue; }
      if (d.episode_count > h.epCount && !store.messages.some(m => m.type === 'update' && m.seriesId === key && m.count === d.episode_count)) {
        pushMsg({ type: 'update', seriesId: key, title: d.title || h.title, count: d.episode_count, text: `你追的《${d.title || h.title}》更新了，已上线 ${d.episode_count} 集` });
      }
      h.epCount = d.episode_count;
    } catch (e) { /* 单个查询失败不影响其他 */ }
  }
  if (changed) {
    await window.hg.dataSave(store);
    updateMsgBadge();
    if ($('#page-msg').classList.contains('active')) renderMsg();
  }
}
function unreadCount() {
  return (store.messages || []).filter(m => !m.read).length;
}
function updateMsgBadge() {
  const n = unreadCount();
  const b = $('#msgBadge');
  if (!b) return;
  b.textContent = n;
  b.style.display = n ? '' : 'none';
}
function renderMsg() {
  const list = $('#msgList');
  list.innerHTML = '';
  const msgs = store.messages || [];
  if (!msgs.length) { list.innerHTML = '<div class="empty">暂无消息。预约的剧上线、追的剧更新时，会在这里提醒你</div>'; return; }
  msgs.forEach(m => {
    const div = document.createElement('div');
    div.className = 'msg-item' + (m.read ? '' : ' unread');
    const t = new Date(m.ts || Date.now());
    const pad = n => (n < 10 ? '0' : '') + n;
    const time = `${t.getMonth() + 1}-${t.getDate()} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
    div.innerHTML = `<div class="msg-text">${esc(m.text || '')}</div><div class="msg-time">${time}</div>`;
    div.addEventListener('click', async () => {
      if (!m.read) { m.read = true; await window.hg.dataSave(store); updateMsgBadge(); }
      if (m.seriesId) openDetail(m.seriesId);
    });
    list.appendChild(div);
  });
  // 打开消息页即全部已读
  if (unreadCount()) {
    msgs.forEach(m => m.read = true);
    window.hg.dataSave(store);
    updateMsgBadge();
  }
}

// ---------- 收藏 ----------
let toastT = null;
function showToast(txt) {
  const t = $('#toast');
  t.textContent = txt;
  t.style.display = 'block';
  clearTimeout(toastT);
  toastT = setTimeout(() => t.style.display = 'none', 1500);
}
// v66：拉起扫码登录窗——登录窗打不开（返回 ok:false 或调用失败）时给出明确提示，不再静默没反应
async function openLoginWindow(hint) {
  if (hint) showToast(hint);
  try {
    const r = await window.hg.accountLogin();
    if (r && r.ok === false) showToast(r.error || '登录窗口没打开，请稍后再点一次');
    return r;
  } catch (e) {
    showToast('登录窗口没打开，请稍后再点一次');
    return null;
  }
}
// v93：拉起手机号验证码登录小窗（按红果 App 方式登录，评论/弹幕才认这个登录）
async function openSmsWindow(hint) {
  if (hint) showToast(hint);
  try {
    const r = await window.hg.accountSmsWindow();
    if (r && r.ok === false) showToast(r.error || '登录窗口没打开，请稍后再点一次');
    return r;
  } catch (e) {
    showToast('登录窗口没打开，请稍后再点一次');
    return null;
  }
}
// v37：同步诊断（收藏推云端失败等），最多留 20 条
function recordSyncDiag(action, err) {
  try {
    if (!Array.isArray(store.syncDiag)) store.syncDiag = [];
    store.syncDiag.unshift({ ts: Date.now(), action: String(action || ''), err: String((err && err.message) || err || '').slice(0, 300) });
    if (store.syncDiag.length > 20) store.syncDiag.length = 20;
    window.hg.dataSave(store);
  } catch (e) { /* 诊断写失败不影响主流程 */ }
}
// v37：收藏/取消收藏后推云端（未登录只存本地；失败不回滚本地，只提示并记诊断）
function syncFavToCloud(seriesId, favorite) {
  if (!seriesId || !loggedInNow) return;
  let p;
  try { p = window.hg.cloudSetFav({ seriesId: String(seriesId), favorite: !!favorite }); }
  catch (e) { recordSyncDiag('setFav', e); return; }
  if (!p || !p.then) return;
  p.then(r => {
    if (!r || !r.ok) {
      const msg = (r && (r.error || r.message)) || '云端未确认';
      showToast('收藏已存本地，云端同步失败：' + msg);
      recordSyncDiag('setFav', msg);
    }
  }).catch(e => {
    const msg = (e && e.message) || String(e);
    showToast('收藏已存本地，云端同步失败：' + msg);
    recordSyncDiag('setFav', msg);
  });
}
function toggleFav() {
  if (!currentSeries) return;
  const id = currentSeries.id;
  const nowFav = !store.favorites[id];
  if (nowFav) store.favorites[id] = { seriesId: id, title: currentSeries.title, cover: currentSeries.cover, ts: Date.now() };
  else delete store.favorites[id];
  window.hg.dataSave(store);
  updateFavBtn();
  renderFav();
  showToast(nowFav ? '已收藏' : '已取消收藏');
  syncFavToCloud(id, nowFav);
}
function updateFavBtn() {
  const faved = currentSeries && store.favorites[currentSeries.id];
  $('#btnFav').textContent = faved ? '已收藏' : '收藏';
  updateRail(); // v86：右侧互动栏的收藏图标和数量跟着变（v91：右上角重复的收藏按钮已删）
}
// ---------- v103：单集书签（只记当前这一集，存本机；与整剧收藏互不影响，红果没有单集收藏接口） ----------
function currentEpItem() {
  return (currentSeries && currentEps[currentEpIdx]) ? currentEps[currentEpIdx] : null;
}
function toggleEpMark() {
  const ep = currentEpItem();
  if (!currentSeries || !ep || !ep.id) return;
  if (!store.epMarks) store.epMarks = {};
  const key = String(ep.id);
  const old = store.epMarks[key];
  if (old) {
    delete store.epMarks[key];
    showToast('已取消这一集的书签');
  } else {
    const epNo = currentEpIdx + 1;
    store.epMarks[key] = {
      epId: key,
      seriesId: currentSeries.id,
      title: currentSeries.title || '',
      cover: currentSeries.cover || '',
      epIdx: currentEpIdx,
      epNo,
      epTitle: ep.title || ('第' + epNo + '集'),
      ts: Date.now()
    };
    showToast('已记下这一集，在「历史与收藏 → 单集」里能找到');
  }
  window.hg.dataSave(store);
  updateRail();
  if (currentEps.length) renderEpPanel(); // 选集上的书签小圆点跟着亮/灭
  if (favTab === 'mark') renderFav();
}

// ---------- 历史与收藏（v37：分 tab、倒序、相对时间、进度条；v43：历史在前、默认进历史） ----------
let favTab = 'hist';
function fmtRelTime(ts) {
  const t = Number(ts || 0);
  if (!t) return '';
  const diff = Date.now() - t;
  if (diff < 0) return '刚刚';
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return '刚刚';
  const min = Math.floor(sec / 60);
  if (min < 60) return min + ' 分钟前';
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + ' 小时前';
  const d = new Date(t), now = new Date();
  const dayDiff = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (dayDiff <= 1) return '昨天';
  if (dayDiff < 30) return dayDiff + ' 天前';
  const p2 = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}
// 单集时长估算：优先本地播放器实测；云端只给了整部总时长，按集数平摊
function histEpDuration(h) {
  if (!h) return 0;
  if (Number(h.duration) > 0) return Number(h.duration);
  if (Number(h.seriesDuration) > 0 && Number(h.epCount) > 0) return Number(h.seriesDuration) / Number(h.epCount);
  return 0;
}
function renderFav() {
  const grid = $('#favGrid');
  if (!grid) return;
  grid.innerHTML = '';
  const isHist = favTab === 'hist';
  const isMark = favTab === 'mark'; // v103：单集书签
  const clearBtn = $('#clearHistory');
  if (clearBtn) clearBtn.style.display = isHist ? '' : 'none';
  const tabs = document.querySelectorAll('#favTabs span');
  if (tabs && tabs.length) tabs.forEach(t => t.classList.toggle('on', t.getAttribute('data-tab') === favTab));
  const filter = (($('#favFilter') && $('#favFilter').value) || '').trim().toLowerCase();
  const src = isHist ? (store.history || {}) : (isMark ? (store.epMarks || {}) : (store.favorites || {}));
  let items = Object.values(src).filter(x => x && x.seriesId && (!isMark || x.epId));
  if (filter) {
    items = items.filter(x => isMark
      ? (String(x.title || '') + ' ' + String(x.epTitle || '') + ' 第' + Number(x.epNo || 0) + '集').toLowerCase().includes(filter)
      : String(x.title || '').toLowerCase().includes(filter));
  }
  items.sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
  items.forEach(x => {
    const div = document.createElement('div');
    div.className = 'card';
    let sub = '';
    let progHtml = '';
    let title = x.title || '加载中…';
    let delText = isHist ? '删除' : '取消收藏';
    if (isHist) {
      const epCount = Number(x.epCount || 0);
      const epNo = Number(x.epIdx || 0) + 1;
      const rel = fmtRelTime(x.ts);
      sub = '看到 第' + epNo + '集' + (epCount > 0 ? '/共' + epCount + '集' : '') + (rel ? ' · ' + rel : '');
      const dur = histEpDuration(x);
      const prog = Number(x.progress || 0);
      if (prog > 1 && dur > 0) {
        const pct = Math.max(1, Math.min(100, Math.round(prog / dur * 100)));
        progHtml = `<div class="fav-prog"><i style="width:${pct}%"></i></div>`;
        sub += ' · 已看' + pct + '%';
      }
    } else if (isMark) {
      const rel = fmtRelTime(x.ts);
      title = (x.title || '加载中…') + ' · 第' + (Number(x.epNo) || (Number(x.epIdx) + 1) || 1) + '集';
      sub = '单集书签' + (rel ? ' · ' + rel : '');
      delText = '取消书签';
    } else {
      const rel = fmtRelTime(x.ts);
      sub = '收藏' + (rel ? ' · ' + rel : '');
    }
    const itemId = isMark ? x.epId : x.seriesId;
    div.innerHTML = `<img src="${coverSrc(x.cover)}" loading="lazy" decoding="async"><div class="t">${esc(title)}</div>${progHtml}<div class="s">${sub} <span class="del-btn" data-id="${esc(itemId)}" data-kind="${isHist ? 'hist' : (isMark ? 'mark' : 'fav')}">${delText}</span></div>`;
    div.addEventListener('click', () => {
      if (isHist) resumeFromHistory(x.seriesId);
      else if (isMark) playFromCard(x.seriesId, { epIdx: Math.max(0, Number(x.epIdx) || 0) }); // 直接播记下的那一集
      else openDetail(x.seriesId);
    });
    const del = div.querySelector('.del-btn');
    if (del) del.addEventListener('click', async e => {
      e.stopPropagation();
      if (isHist) delete store.history[x.seriesId];
      else if (isMark) delete store.epMarks[x.epId];
      else { delete store.favorites[x.seriesId]; syncFavToCloud(x.seriesId, false); }
      await window.hg.dataSave(store);
      renderFav();
      if (isMark) updateRail(); // 取消的是正在播的那一集时，右侧书签跟着灭
    });
    grid.appendChild(div);
  });
  if (!items.length) grid.innerHTML = `<div class="empty">${isHist ? '还没有观看记录' : (isMark ? '还没有单集书签，播放时点右侧的书签就能记下这一集' : '还没有收藏，点剧集页的心形就能收藏')}</div>`;
}
// 只清本地观看记录，不碰云端、不动收藏
async function clearLocalHistory() {
  store.history = {};
  await window.hg.dataSave(store);
  renderFav();
  showToast('已清空本地历史');
}
$('#favFilter').addEventListener('input', renderFav);
$('#clearHistory').addEventListener('click', clearLocalHistory);
document.querySelectorAll('#favTabs span').forEach(t => t.addEventListener('click', () => {
  const k = t.getAttribute('data-tab');
  favTab = (k === 'hist' || k === 'mark') ? k : 'fav'; // v103：三档：历史 / 收藏 / 单集书签
  renderFav();
}));

init();
