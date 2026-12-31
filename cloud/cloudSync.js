// cloudSync.js - 云端历史/收藏同步（主进程模块）
// 签名算法：本目录 sign/（v42 起按 openhongguo 0.4.2 的 v04.10.03 签名重写：v5_*.mjs，
// 旧 medusa/f13 移植自 margbug01/MyDouyin 的 Apache-2.0 实现，保留出处）。
// 应用身份与接口参数同样参考 MyDouyin（Apache-2.0）：红果真实身份 aid=8662，
// 设备档案复用 openhongguo SDK 注册的匿名设备，会话用网页登录的通行证 Cookie。
// 仅访问用户本人账号数据，限个人自用。
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ESM = path.join(__dirname, 'sign', 'index.mjs');

let signMod = null;
async function signModule() {
  if (!signMod) signMod = await import('file://' + ESM);
  return signMod;
}

// ---------- 应用身份（红果短剧 APP 真实身份） ----------
const APP = {
  package: 'com.phoenix.read',
  versionName: '7.3.9.32',
  versionCode: '73932',
  aid: '8662',
  appName: 'novelread',
  devicePlatform: 'android',
  apiHost: 'api5-normal-sinfonlinea.fqnovel.com',
};

const DEFAULT_DEVICE = {
  brand: 'Xiaomi', model: '23127PN0CC', osVersion: '14', osApi: 34,
  build: 'UKQ1.230804.001', resolution: '1200*2670', dpi: 460,
  channel: 'xiaomi_8662_64',
};

// ---------- v93：红果 App 账号登录（短信验证码）----------
// 网页扫码登录发的是「网页身份」的登录凭证，App 的评论服务不认；改走红果 App 自己的
// 通行证接口（aid=8662 的 App 身份）拿会话。接口与参数口径参考公开客户端 hongguo-drama
// （GPL-3.0，仅参考协议字段，不搬其代码）。
const PASSPORT_HOSTS = [
  'api5-normal-sinfonlineb.fqnovel.com',
  'api5-normal-lq.fqnovel.com',
  'api5-normal-sinfonlinea.fqnovel.com',
];
const PASSPORT_API_PATHS = [
  '/passport/mobile/send_code/v1/',
  '/passport/mobile/sms_login/',
  '/passport/upsms/verify/',
  '/passport/account/info/v2/',
];
const PASSPORT_SDK_QUERY = [
  ['passport-sdk-version', '5051452'],
  ['use_new_token_expire_rule', 'true'],
  ['cronet_version', '8d40f833_2026-03-03'],
  ['ttnet_version', '4.2.243.31-douyin'],
  ['use_store_region_cookie', '1'],
];
// 登录接口的 form 里要带上这些 App 身份字段（与 query 同一套设备参数）
const PASSPORT_FORM_FIELDS = new Set([
  'iid', 'device_id', 'ac', 'channel', 'aid', 'app_name', 'version_code', 'version_name',
  'device_platform', 'os', 'ssmix', 'device_type', 'device_brand', 'language', 'os_api',
  'os_version', 'manifest_version_code', 'resolution', 'dpi', 'update_version_code', 'host_abi',
  'dragon_device_type', 'pv_player', 'compliance_status', 'need_personal_recommend',
  'player_so_load', 'is_android_pad_screen', 'cdid',
]);
// 表单序列化：按键名排序（与服务端签名口径一致），值按 URL 组件编码
function encodeForm(fields) {
  return Object.keys(fields).sort().filter(k => fields[k] !== undefined && fields[k] !== null)
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(fields[k]))).join('&');
}
// 登录表单里的手机号 / 验证码 / 固定标记：按字节 ^5 后转十六进制（App 通行证的口径）
function passportObfuscate(value) {
  const bytes = Buffer.from(String(value == null ? '' : value), 'utf8');
  const out = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ 5;
  return out.toString('hex');
}

function userAgent(device) {
  const d = { ...DEFAULT_DEVICE, ...(device || {}) };
  return APP.package + '/' + APP.versionCode +
    ' (Linux; U; Android ' + d.osVersion + '; zh_CN; ' + d.model +
    '; Build/' + d.build +
    '; Cronet/TTNetVersion:8d40f833 2026-03-03 QuicVersion:21ac1950 2025-11-18)';
}

// openhongguo SDK 档案 JSON → 设备身份
function profileToIdentity(profile) {
  const p = profile || {};
  const dev = { ...DEFAULT_DEVICE, ...(p.device || {}) };
  return {
    deviceId: p.device_id_str || p.device_id || '',
    installId: p.install_id_str || p.install_id || '',
    cdid: p.cdid || '',
    openudid: p.openudid || '',
    ttreq: p.ttreq || '',
    storeRegion: p.store_region || '',
    storeRegionSrc: p.store_region_src || '',
    device: dev,
  };
}

function deviceQueryPairs(identity) {
  const d = identity.device || DEFAULT_DEVICE;
  return [
    ['iid', identity.installId],
    ['device_id', identity.deviceId],
    ['ac', 'wifi'],
    ['channel', d.channel],
    ['aid', APP.aid],
    ['app_name', APP.appName],
    ['cdid', identity.cdid],
    ['version_code', APP.versionCode],
    ['version_name', APP.versionName],
    ['device_platform', APP.devicePlatform],
    ['os', 'android'],
    ['ssmix', 'a'],
    ['device_type', d.model],
    ['device_brand', d.brand],
    ['language', 'zh'],
    ['os_api', String(d.osApi)],
    ['os_version', d.osVersion],
    ['manifest_version_code', APP.versionCode],
    ['resolution', d.resolution],
    ['dpi', String(d.dpi)],
    ['update_version_code', APP.versionCode],
    ['host_abi', 'arm64-v8a'],
    ['dragon_device_type', 'phone'],
    ['pv_player', APP.versionCode],
    ['compliance_status', '0'],
    ['need_personal_recommend', '1'],
    ['player_so_load', '1'],
    ['is_android_pad_screen', '0'],
    ['openudid', identity.openudid],
  ];
}

// ---------- 云端同步客户端 ----------
class CloudSync {
  constructor(dataDir) {
    this.session = null; // { cookie }（网页登录的通行证 Cookie）
    this.identity = null; // { deviceId, installId, cdid, openudid, ttreq, storeRegion, storeRegionSrc, device }
    this._lastRaw = null;
    this._lastByPath = {}; // v44：并发请求时按路径各存一份原始响应，避免互相覆盖
  }

  setSession(session) { this.session = session; }

  // 传入 openhongguo SDK 注册好的设备档案（JSON 对象）
  setDeviceProfile(profile) {
    this.identity = profileToIdentity(profile);
  }

  ready() {
    if (!this.identity || !this.identity.deviceId || !this.identity.installId) {
      throw new Error('云端设备尚未就绪');
    }
  }

  readResponse(res, path, bodyText) {
    if (!res.ok) throw new Error('HTTP ' + res.status + ' @ ' + path + ': ' + bodyText.slice(0, 200));
    let json;
    try { json = JSON.parse(bodyText); } catch (e) { throw new Error('响应不是 JSON @ ' + path + ': ' + bodyText.slice(0, 200)); }
    this._lastRaw = { path, status: res.status, body: bodyText, ts: Date.now() };
    this._lastByPath[path] = this._lastRaw;
    const code = json.code;
    if (code !== undefined && code !== 0 && code !== '0') {
      const err = new Error((json.message || json.msg || '') + ' (code=' + code + ') @ ' + path);
      err.code = code;
      err.body = bodyText;
      throw err;
    }
    return json.data !== undefined ? json.data : json;
  }

  guestCookie() {
    const id = this.identity || {};
    return [
      'store-region=' + (id.storeRegion || ''),
      'store-region-src=' + (id.storeRegionSrc || ''),
      'install_id=' + (id.installId || ''),
      'ttreq=' + (id.ttreq || ''),
    ].filter((kv) => !kv.endsWith('=')).join('; ');
  }

  // 合并设备 Cookie 与用户会话 Cookie（网页登录的通行证 Cookie，或 App 短信登录的会话 Cookie）
  mergedCookie() {
    const parts = [this.guestCookie()];
    const sess = this.session && this.session.cookie;
    if (sess) parts.push(String(sess).replace(/\s*;\s*$/, ''));
    return parts.filter(Boolean).join('; ');
  }

  // v93：App 身份登录后，业务请求要带 x-tt-token 与 x-tt-passport-csrf-token（评论/弹幕服务认这套）
  sessionToken() {
    const s = this.session || {};
    if (s.token) return String(s.token);
    return '';
  }

  sessionCsrf() {
    const s = this.session || {};
    if (s.csrf) return String(s.csrf);
    const m = /(?:^|;\s*)passport_csrf_token=([^;]+)/.exec(String(s.cookie || ''));
    return m ? m[1] : '';
  }

  baseHeaders(extra = {}) {
    const headers = {
      'User-Agent': userAgent(this.identity && this.identity.device),
      'x-ss-dp': APP.aid,
      lc: '101',
      'x-reading-request': Date.now() + '-' + (Math.floor(Math.random() * 0x7fffffff) || 1),
      Cookie: this.mergedCookie(),
      'Accept-Encoding': 'gzip',
      'x-tt-token': this.sessionToken(),
      'x-tt-passport-csrf-token': this.sessionCsrf(),
      ...extra,
    };
    for (const [k, v] of Object.entries(headers)) {
      if (v === '' || v === undefined || v === null) delete headers[k];
    }
    return headers;
  }

  // v93：红果 App 通行证接口（短信验证码登录 / 上行短信二次验证 / 账号态核验）。
  // 与业务接口同一套签名，但表单是 x-www-form-urlencoded，query 里追加通行证 SDK 参数；
  // POST 时表单的 _rticket / ts 必须与 query 里的完全一致，不一致就按签名实际落点重建再签。
  async passportCall(apiPath, form, opts = {}) {
    if (!PASSPORT_API_PATHS.includes(apiPath)) throw new Error('不支持的红果账号登录接口');
    this.ready();
    const isPost = apiPath !== '/passport/account/info/v2/';
    if (isPost !== (form != null)) throw new Error('红果账号登录请求方式无效');
    const { signPOST, signGETFor, f13V5, sm3, encodeQuery } = await signModule();
    const host = opts.host || PASSPORT_HOSTS[0];
    const now = Number(opts.now) || Date.now();
    const pairs = [...deviceQueryPairs(this.identity), ...PASSPORT_SDK_QUERY];
    let signed = null;
    let body = null;
    if (isPost) {
      const includeApp = apiPath === '/passport/mobile/send_code/v1/' || apiPath === '/passport/mobile/sms_login/';
      const appForm = {};
      if (includeApp) {
        for (const [k, v] of deviceQueryPairs(this.identity)) {
          if (PASSPORT_FORM_FIELDS.has(k) && v !== undefined && v !== null && v !== '') appForm[k] = String(v);
        }
      }
      // 只有发码 / 短信登录带 App 身份字段与会话 id；上行短信确认只带表单本身（与红果 App 口径一致）
      const baseForm = { ...(includeApp ? { ...appForm, ...(opts.session || {}) } : {}), ...(form || {}) };
      const buildBody = (ticket) => Buffer.from(encodeForm({
        ...baseForm, ts: String(Math.floor(Number(ticket) / 1000)), _rticket: String(ticket),
      }), 'utf8');
      // 表单里的 _rticket / ts 必须和签名实际用的那一个毫秒完全一致（服务器会核对），
      // 而签名只在「签名变体受支持」的毫秒上成立——所以直接找「签名用这个毫秒、表单也填这个毫秒」的解。
      const md5 = (buf) => crypto.createHash('md5').update(buf).digest();
      let chosen = null;
      for (let k = 0; k < 16 && !chosen; k++) {
        const base = now + k * 300;
        for (let off = 0; off < 256; off++) {
          const t = base + off;
          const ts = Math.floor(t / 1000);
          const b = buildBody(String(t));
          const query = encodeQuery([...pairs, ['ts', String(ts)], ['_rticket', String(t)]]);
          if (!f13V5(sm3(Buffer.from(query, 'utf8')), md5(b), ts >>> 0)) continue;
          const s = signPOST(apiPath, pairs, base, this.identity.deviceId, APP.versionName, b, null);
          if (String(s.headers['x-ss-req-ticket'] || '') === String(t)) { chosen = { body: b, signed: s }; break; }
        }
      }
      if (!chosen) throw new Error('无法生成账号登录签名');
      body = chosen.body;
      signed = chosen.signed;
    } else {
      signed = signGETFor(apiPath, pairs, now, this.identity.deviceId, APP.versionName, null);
    }
    const headers = this.baseHeaders({
      ...signed.headers,
      'x-tt-request-tag': 't=0;n=1',
      'x-tt-trace-id': '00-' + crypto.randomBytes(16).toString('hex') + '-' + crypto.randomBytes(8).toString('hex') + '-01',
      'x-vc-bdturing-sdk-version': '4.0.3.cn',
      'passport-sdk-version': '5051452',
      'sdk-version': '2',
      'x-xs-from-web': '0',
      lc: '101',
      'x-tt-store-region': opts.region || 'cn',
      'x-tt-store-region-src': opts.regionSrc || 'did',
      'x-tt-token': opts.token !== undefined ? String(opts.token || '') : this.sessionToken(),
      'x-tt-passport-csrf-token': opts.csrf !== undefined ? String(opts.csrf || '') : this.sessionCsrf(),
    });
    if (opts.cookie !== undefined) {
      if (opts.cookie) headers.Cookie = String(opts.cookie); else delete headers.Cookie;
    }
    if (isPost) headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    const url = 'https://' + host + apiPath + '?' + signed.query;
    const res = await fetch(url, { method: isPost ? 'POST' : 'GET', headers, ...(isPost ? { body } : {}) });
    const bodyText = Buffer.from(await res.arrayBuffer()).toString('utf8');
    let json = null;
    try { json = JSON.parse(bodyText); } catch (e) { /* 非 JSON 由调用方记录 */ }
    let setCookies = [];
    try {
      if (typeof res.headers.getSetCookie === 'function') setCookies = res.headers.getSetCookie();
      else if (res.headers.get('set-cookie')) setCookies = [res.headers.get('set-cookie')];
    } catch (e) { setCookies = []; }
    return {
      path: apiPath, host, status: res.status, ok: res.ok, headers: res.headers,
      bodyText, json, setCookies, token: res.headers.get('x-tt-token') || '',
    };
  }

  // 签名并发送 GET；extraPairs 追加在设备参数之后
  async get(path, extraPairs = []) {
    this.ready();
    const { signGET } = await signModule();
    const pairs = [...deviceQueryPairs(this.identity), ...extraPairs];
    const { query, headers } = signGET(pairs, Date.now(), this.identity.deviceId, APP.versionName, null);
    const url = 'https://' + APP.apiHost + path + '?' + query;
    const allHeaders = this.baseHeaders({ ...headers });
    const res = await fetch(url, { headers: allHeaders });
    const bodyText = Buffer.from(await res.arrayBuffer()).toString('utf8');
    return this.readResponse(res, path, bodyText);
  }

  // v37：不抛业务错误、按真实路径签名的 GET（预约端点探测用）。
  // opts.legacy=true 时沿用旧 signGET（路径固定为搜索页），用于对照两种签名。
  async getRaw(path, extraPairs = [], opts = {}) {
    this.ready();
    const { signGET, signGETFor } = await signModule();
    const pairs = [...deviceQueryPairs(this.identity), ...extraPairs];
    const signFn = opts.legacy ? signGET : signGETFor;
    const { query, headers } = signFn(path, pairs, Date.now(), this.identity.deviceId, APP.versionName, null);
    const url = 'https://' + APP.apiHost + path + '?' + query;
    const res = await fetch(url, { headers: this.baseHeaders({ ...headers }) });
    const bodyText = Buffer.from(await res.arrayBuffer()).toString('utf8');
    let json = null;
    try { json = JSON.parse(bodyText); } catch (e) { /* 非 JSON 由调用方记录 */ }
    this._lastRaw = { path, status: res.status, body: bodyText, ts: Date.now() };
    this._lastByPath[path] = this._lastRaw;
    return { path, status: res.status, ok: res.ok, bytes: bodyText.length, bodyText, json };
  }

  // v41：不抛业务错误的 POST（取消预约等 best-effort 写操作用），返回原始状态与 JSON
  // v89：opts.headers 可追加自定义请求头（发评论要带 Comment-Source / Server-Channel 和 Content-Type）
  async postRaw(path, extraPairs = [], bodyObject = {}, opts = {}) {
    this.ready();
    const { signPOST } = await signModule();
    const body = Buffer.from(JSON.stringify(bodyObject), 'utf8');
    const pairs = [...deviceQueryPairs(this.identity), ...extraPairs];
    const { query, headers } = signPOST(path, pairs, Date.now(), this.identity.deviceId, APP.versionName, body, null);
    const url = 'https://' + APP.apiHost + path + '?' + query;
    const extraHeaders = (opts && opts.headers) || {};
    const res = await fetch(url, { method: 'POST', headers: this.baseHeaders({ ...headers, ...extraHeaders }), body });
    const bodyText = Buffer.from(await res.arrayBuffer()).toString('utf8');
    let json = null;
    try { json = JSON.parse(bodyText); } catch (e) { /* 非 JSON 由调用方记录 */ }
    this._lastRaw = { path, status: res.status, body: bodyText, ts: Date.now() };
    this._lastByPath[path] = this._lastRaw;
    return { path, status: res.status, ok: res.ok, headers: res.headers, bytes: bodyText.length, bodyText, json };
  }

  // 签名并发送 POST JSON
  async post(path, extraPairs = [], bodyObject = {}) {
    this.ready();
    const { signPOST } = await signModule();
    const body = Buffer.from(JSON.stringify(bodyObject), 'utf8');
    const pairs = [...deviceQueryPairs(this.identity), ...extraPairs];
    const { query, headers } = signPOST(path, pairs, Date.now(), this.identity.deviceId, APP.versionName, body, null);
    const url = 'https://' + APP.apiHost + path + '?' + query;
    const allHeaders = this.baseHeaders({ ...headers });
    const res = await fetch(url, { method: 'POST', headers: allHeaders, body });
    const bodyText = Buffer.from(await res.arrayBuffer()).toString('utf8');
    return this.readResponse(res, path, bodyText);
  }

  // ---------- 业务接口 ----------

  // 云端观看历史（红果短剧 book_type=2；首页必须 is_first_load=true，否则服务器回旧缓存）
  async cloudHistory(limit = 200, offset = 0) {
    const data = await this.get('/reading/bookapi/read_history/list/v', [
      ['book_type', '2'], ['offset', String(offset)], ['limit', String(limit)],
      ['query_soft_deleted', 'false'], ['is_first_load', offset === 0 ? 'true' : 'false'],
      ['last_min_read_timestamp_ms', '0'], ['full_field', 'false'],
    ]);
    return data;
  }

  // 云端收藏（短剧书架）
  async cloudShelf() {
    const data = await this.get('/reading/bookapi/bookshelf/video/list/v', []);
    return data;
  }

  // 用户主页（/reading/user/profile/get/v1/，openhongguo SDK 同款参数）。
  // 实测本项目 GET 签名打这个端点能通；APP 侧昵称不在中国网页通行证里，从这里补拿。
  async cloudProfile(userId) {
    const data = await this.get('/reading/user/profile/get/v1/', [
      ['user_id', String(userId || '')], ['user_is_login', '0'],
    ]);
    const u = data && data.ugc_user;
    const base = u && u.base_info;
    if (!base) return null;
    return { nickname: String(base.user_name || ''), avatar: String(base.user_avatar || '') };
  }

  // 上报观看进度（item 为单条结构，或传数组批量上报）
  async reportProgress(item) {
    const body = Array.isArray(item) ? { update_datas: item } : { update_datas: [item] };
    return this.post('/reading/bookapi/read_history/update/v', [], body);
  }

  // v79：发弹幕（APP 社区接口 /novel/commentapi/comment/add/v1/）。
  // 与历史/收藏走同一套签名与合并 Cookie——不签名的裸请求会被网关当匿名（x-tt-agw-login=0），
  // 之前就是因此在已登录状态下被回「未登录/无社区功能」。
  // v93：headers 可带 comment-source / server-channel（评论/弹幕服务按这套识别来源）
  async sendDanmaku(payload, headers) {
    return this.postRaw('/novel/commentapi/comment/add/v1/', [], payload, { headers: headers || null });
  }

  // v86：发评论（同一个 add 接口）
  // v89：改成单集评论的 4 号流程，headers 可带 Comment-Source / Server-Channel / Content-Type
  async sendComment(payload, headers) {
    return this.postRaw('/novel/commentapi/comment/add/v1/', [], payload, { headers: headers || null });
  }

  // v95：给评论点赞 / 取消赞（红果 App 评论服务 do_action，action_type 8=赞 9=取消）
  async commentAction(payload, headers) {
    return this.postRaw('/novel/commentapi/comment/do_action/v1/', [], payload, { headers: headers || null });
  }

  // 收藏/取消收藏
  async setFavorite(seriesId, favorite) {
    return this.post('/reading/bookapi/bookshelf/video/update/v', [], {
      update_bookshelf_video_list: [{
        book_id: seriesId, book_type: 2,
        video_shelf_operate_type: favorite ? 0 : 1,
        modify_time: Date.now(), group_name: '',
      }],
    });
  }
}

module.exports = {
  CloudSync, APP, DEFAULT_DEVICE, profileToIdentity, userAgent, deviceQueryPairs,
  PASSPORT_HOSTS, PASSPORT_API_PATHS, PASSPORT_SDK_QUERY, PASSPORT_FORM_FIELDS, encodeForm, passportObfuscate,
};
