// v93：手机号 + 短信验证码登录小窗
(function () {
  const $ = (s) => document.querySelector(s);
  const phoneEl = $('#phone');
  const codeEl = $('#code');
  const btnSend = $('#btnSend');
  const btnLogin = $('#btnLogin');
  const btnVerify = $('#btnVerify');
  const msgEl = $('#msg');
  const mfaEl = $('#mfa');
  const mfaContent = $('#mfaContent');
  const mfaDest = $('#mfaDest');
  let countdownTimer = null;
  let countdownLeft = 0;
  let busy = false;

  function setMsg(text, kind) {
    msgEl.textContent = text || '';
    msgEl.className = 'msg' + (kind ? ' ' + kind : '');
  }
  function cleanPhone() {
    return String(phoneEl.value || '').replace(/[^\d]/g, '').slice(0, 11);
  }
  function phoneOk() {
    return /^1[3-9]\d{9}$/.test(cleanPhone());
  }
  function refreshSendBtn() {
    if (countdownLeft > 0) {
      btnSend.disabled = true;
      btnSend.textContent = countdownLeft + ' 秒后重发';
    } else {
      btnSend.disabled = false;
      btnSend.textContent = '获取验证码';
    }
  }
  function startCountdown(sec) {
    countdownLeft = Math.max(1, Math.min(600, Math.round(Number(sec) || 60)));
    refreshSendBtn();
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      countdownLeft -= 1;
      if (countdownLeft <= 0) {
        countdownLeft = 0;
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      refreshSendBtn();
    }, 1000);
  }
  function setBusy(v) {
    busy = !!v;
    btnLogin.disabled = busy;
    btnVerify.disabled = busy;
    if (busy) btnSend.disabled = true; else refreshSendBtn();
  }
  function showMfa(r) {
    mfaEl.classList.add('show');
    mfaContent.textContent = String(r.content || '').trim();
    mfaDest.textContent = r.destination ? ('发送到：' + r.destination) : '';
  }
  function hideMfa() { mfaEl.classList.remove('show'); }

  phoneEl.addEventListener('input', () => {
    const digits = cleanPhone();
    if (phoneEl.value !== digits) phoneEl.value = digits;
  });
  codeEl.addEventListener('input', () => {
    const digits = String(codeEl.value || '').replace(/[^\d]/g, '').slice(0, 8);
    if (codeEl.value !== digits) codeEl.value = digits;
  });
  $('#btnClose').addEventListener('click', () => { try { window.hgSms.close(); } catch (e) {} });

  btnSend.addEventListener('click', async () => {
    if (busy) return;
    const phone = cleanPhone();
    if (!phoneOk()) { setMsg('请填写正确的 11 位手机号', 'err'); phoneEl.focus(); return; }
    setBusy(true);
    setMsg('正在发送验证码…');
    hideMfa();
    let r = null;
    try { r = await window.hgSms.smsSend(phone); } catch (e) { r = { ok: false, error: '验证码没发出去，请稍后再试' }; }
    setBusy(false);
    if (r && r.ok) {
      startCountdown(r.retryAfter || 60);
      setMsg('验证码已发出，请查看手机短信。收到后填在下面点「登录」。', 'ok');
      codeEl.focus();
      return;
    }
    if (r && r.retryAfter) startCountdown(r.retryAfter);
    let text = (r && r.error) || '验证码没发出去，请稍后再试';
    if (r && r.suggestAppCode) text += '\n也可以打开手机上的红果 App 获取验证码，填到下面点「登录」。';
    setMsg(text, 'err');
  });

  async function doLogin() {
    if (busy) return;
    const phone = cleanPhone();
    const code = String(codeEl.value || '').trim();
    if (!phoneOk()) { setMsg('请填写正确的 11 位手机号', 'err'); phoneEl.focus(); return; }
    if (!/^\d{4,8}$/.test(code)) { setMsg('请输入 4–8 位短信验证码', 'err'); codeEl.focus(); return; }
    setBusy(true);
    setMsg('正在登录…');
    let r = null;
    try { r = await window.hgSms.smsLogin(phone, code); } catch (e) { r = { ok: false, error: '登录没成功，请稍后再试' }; }
    setBusy(false);
    if (r && r.ok) {
      setMsg('登录成功，正在返回…', 'ok');
      hideMfa();
      setTimeout(() => { try { window.hgSms.close(); } catch (e) {} }, 700);
      return;
    }
    if (r && r.needVerify) {
      showMfa(r);
      setMsg('红果需要再确认一次，按下面提示发一条短信后点「我确认好了，继续」。');
      return;
    }
    setMsg((r && r.error) || '登录没成功，请稍后再试', 'err');
  }
  btnLogin.addEventListener('click', doLogin);
  codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  phoneEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') btnSend.click(); });

  btnVerify.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    setMsg('正在确认…');
    let r = null;
    try { r = await window.hgSms.smsVerify(); } catch (e) { r = { ok: false, error: '验证没成功，请稍后再试' }; }
    setBusy(false);
    if (r && r.ok) {
      setMsg('登录成功，正在返回…', 'ok');
      hideMfa();
      setTimeout(() => { try { window.hgSms.close(); } catch (e) {} }, 700);
      return;
    }
    if (r && r.needVerify) { showMfa(r); setMsg((r && r.error) || '还需要再确认一次，按上面提示再试。'); return; }
    if (r && r.pending) { setMsg(r.error || '红果还没确认这条短信，稍等几秒再点一次', 'err'); return; }
    setMsg((r && r.error) || '验证没成功，请稍后再试', 'err');
    if (r && r.expired) hideMfa();
  });

  phoneEl.focus();
})();
