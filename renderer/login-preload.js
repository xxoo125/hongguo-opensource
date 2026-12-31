// v73：扫码登录窗专用预加载。登录窗是无边框小窗，只显示二维码卡片：
// 1) 右上角「×」关闭按钮 + 整窗可拖动（无边框窗口没有系统标题栏）
// 2) 官网扫码卡片裁好之前，用整块深色遮罩盖住页面，绝不露出红果网页版
const { ipcRenderer } = require('electron');

const STYLE = `
  html, body { -webkit-app-region: drag; }
  #hg-login-close { position: fixed !important; top: 10px !important; right: 10px !important; width: 30px !important; height: 30px !important;
    margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 50% !important;
    background: rgba(255,255,255,0.10) !important; color: #c9cccf !important; font: 20px/30px Arial, sans-serif !important;
    text-align: center !important; cursor: pointer !important; z-index: 2147483647 !important; -webkit-app-region: no-drag !important; }
  #hg-login-close:hover { background: rgba(255,255,255,0.22) !important; color: #ffffff !important; }
  #hg-login-mask { position: fixed !important; left: 0 !important; top: 0 !important; right: 0 !important; bottom: 0 !important;
    z-index: 2147483646 !important; background: #222424 !important;
    display: flex !important; flex-direction: column !important; align-items: center !important; justify-content: center !important;
    color: #d6d8da !important; -webkit-app-region: drag !important; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif !important; }
  #hg-login-mask .hg-spin { width: 26px; height: 26px; border-radius: 50%; border: 3px solid #3a3f42; border-top-color: #ff6a3d; margin-bottom: 16px; animation: hg-login-spin 0.9s linear infinite; }
  @keyframes hg-login-spin { to { transform: rotate(360deg); } }
  #hg-login-mask .hg-t { font-size: 15px; letter-spacing: 0.5px; }
  #hg-login-mask .hg-s { margin-top: 8px; font-size: 12px; color: #8b9095; }
  html[data-hg-scan="1"] #hg-login-mask, html[data-hg-page="1"] #hg-login-mask { display: none !important; }
`;

function mount() {
  const root = document.documentElement;
  if (!root || document.getElementById('hg-login-close')) return;
  const style = document.createElement('style');
  style.id = 'hg-login-chrome';
  style.textContent = STYLE;
  (document.head || root).appendChild(style);
  const btn = document.createElement('button');
  btn.id = 'hg-login-close';
  btn.type = 'button';
  btn.title = '关闭 (Esc)';
  btn.setAttribute('aria-label', '关闭');
  btn.textContent = '×';
  btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); ipcRenderer.send('hg-login-close'); });
  root.appendChild(btn);
  // 本地「正在打开…」页自己就有加载动画，不用再盖遮罩
  if (!document.getElementById('hg-login-mask') && !/login-loading\.html$/i.test(location.pathname || '')) {
    const mask = document.createElement('div');
    mask.id = 'hg-login-mask';
    const sp = document.createElement('div'); sp.className = 'hg-spin';
    const t1 = document.createElement('div'); t1.className = 'hg-t'; t1.textContent = '正在打开扫码登录页…';
    const t2 = document.createElement('div'); t2.className = 'hg-s'; t2.textContent = '二维码马上出来，请稍候';
    mask.appendChild(sp); mask.appendChild(t1); mask.appendChild(t2);
    root.appendChild(mask);
  }
}

if (document.readyState === 'loading') {
  // 尽早盖住页面，避免官网首页闪出来
  mount();
  window.addEventListener('DOMContentLoaded', mount);
} else {
  mount();
}
window.addEventListener('keydown', e => { if (e.key === 'Escape') ipcRenderer.send('hg-login-close'); }, true);
ipcRenderer.on('hg-login-scan', () => { try { document.documentElement.setAttribute('data-hg-scan', '1'); } catch (_) {} });
// 裁剪失败退回整页时也要把遮罩拿掉，用户至少能看着官网页面自己登录
ipcRenderer.on('hg-login-page', () => { try { document.documentElement.setAttribute('data-hg-page', '1'); } catch (_) {} });
