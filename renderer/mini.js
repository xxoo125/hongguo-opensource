// 系统悬浮小窗渲染层：只负责播画面和上报事件
const v = document.getElementById('v');
const titleEl = document.getElementById('title');
const flash = document.getElementById('flash');
let lastTime = 0, lastDur = 0;
// v70：本地解密流不能原生定位——主进程按目标秒重新起一路流，视频元素从 0 播，
// base = 这一路开头对应整集的第几秒；整集时间 = base + v.currentTime
let base = 0, totalDur = 0;
function absNow() { return base + (isFinite(v.currentTime) ? v.currentTime : 0); }
function fullDur() { return totalDur || (base + (isFinite(v.duration) ? v.duration : 0)) || 0; }

// v74：统一线条图标（播放/暂停 大图标提示）
const FLASH_ICO = {
  play: '<path d="M8.2 5.4 L18.6 12 L8.2 18.6 Z" fill="currentColor" stroke-width="1.4"/>',
  pause: '<rect x="7.4" y="5.4" width="3.2" height="13.2" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.4" y="5.4" width="3.2" height="13.2" rx="1.2" fill="currentColor" stroke="none"/>'
};
function showFlash(name) {
  flash.innerHTML = '<svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (FLASH_ICO[name] || '') + '</svg>';
  flash.style.opacity = '1';
  clearTimeout(flash._t);
  flash._t = setTimeout(() => { flash.style.opacity = '0'; }, 500);
}

v.addEventListener('loadedmetadata', () => {
  lastDur = fullDur();
  window.mini.event({ type: 'ready', time: absNow(), duration: lastDur });
});
v.addEventListener('ended', () => window.mini.event({ type: 'ended' }));
v.addEventListener('play', () => window.mini.event({ type: 'playstate', paused: false }));
v.addEventListener('pause', () => window.mini.event({ type: 'playstate', paused: true }));
// 每 4 秒上报一次进度
setInterval(() => {
  if (!v.paused && !v.ended && v.src) {
    lastTime = absNow(); lastDur = fullDur();
    window.mini.event({ type: 'time', time: lastTime, duration: lastDur });
  }
}, 4000);

function applyState(s) {
  if (!s) return;
  if (s.title !== undefined) titleEl.textContent = s.title || '';
  if (s.volume !== undefined) v.volume = Math.min(1, Math.max(0, s.volume));
  if (s.muted !== undefined) v.muted = !!s.muted;
  if (s.rate !== undefined) v.playbackRate = s.rate || 1;
  if (s.base !== undefined) base = Math.max(0, Number(s.base) || 0);
  if (s.total !== undefined) totalDur = Math.max(0, Number(s.total) || 0);
  if (s.src !== undefined && s.src !== v.src) {
    v.src = s.src;
    v.currentTime = 0;
  }
  // 本地解密流（hgvideo）不能设 currentTime，位置由 base 决定；普通直链仍可按时间跳
  if (s.time > 1 && !String(s.src || v.src || '').startsWith('hgvideo:')) { try { v.currentTime = s.time; } catch (_) {} }
  if (s.paused) v.pause(); else v.play().catch(() => {});
}

window.mini.onMiniLoad(applyState);
window.mini.onMiniStream(applyState);
window.mini.onMiniToggle(() => { if (v.paused) v.play().catch(() => {}); else v.pause(); });
window.mini.onMiniSeek(t => { try { v.currentTime = t; } catch (_) {} });

// 点击画面：切换播放/暂停并闪现图标
v.addEventListener('click', () => {
  if (v.paused) { v.play().catch(() => {}); showFlash('play'); } else { v.pause(); showFlash('pause'); }
});

document.getElementById('back').addEventListener('click', () => window.mini.event({ type: 'back' }));
document.getElementById('close').addEventListener('click', () => window.mini.event({ type: 'stop' }));
