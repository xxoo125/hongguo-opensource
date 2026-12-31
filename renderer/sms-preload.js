// v93：手机号验证码登录小窗的预加载脚本（只暴露登录需要的几个动作）
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hgSms', {
  smsSend: phone => ipcRenderer.invoke('account:smsSend', { phone }),
  smsLogin: (phone, code) => ipcRenderer.invoke('account:smsLogin', { phone, code }),
  smsVerify: () => ipcRenderer.invoke('account:smsVerify'),
  close: () => ipcRenderer.send('hg-sms-close'),
});
