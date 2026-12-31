# 红果短剧电脑版

一款自研的 Windows 桌面短剧播放器，让你在大屏幕上舒服地刷红果短剧。基于开源接口库 [openhongguo](https://github.com/beilunyang/openhongguo)（Apache-2.0）对接红果短剧，界面、播放器和全部桌面功能均为原创实现。

> 电脑上刷短剧，不用手机举着看了。

## 功能特性

- **推荐流刷剧**：推荐、排行榜、新剧一屏浏览，双击即播
- **搜索**：支持输入联想，找剧快
- **自动连播**：一集播完自动下一集，跨季也能自动接上（新的一季从头播，不跳集）
- **弹幕**：支持弹幕显示，换集、拖动进度条都能跟得上画面
- **竖屏模式**：窗口自适应竖屏比例，还原手机刷剧的手感
- **观看历史 & 收藏**：本地保存，可搜索可删除，每部剧记住看到哪一集、进度到哪一秒
- **单集书签**：某一集想回头再看？单独标记，选集面板有小圆点提示
- **追更 & 预约**：追的剧更新了自动同步，登录后云端同步不丢失
- **评论 & 表情**：看剧顺便逛评论区，官方表情原样支持
- **深色主题**：石墨灰深色界面，晚上看剧不刺眼；鼠标不动自动隐藏控制条
- **软件内更新**：点一下「检查更新」直接升级，国内线路 + GitHub 双通道
- **播放加固**：闪黑自动检测修复、H.265 无扩展时自动转码兜底，尽量不折腾

## 界面预览

| 首页推荐流 | 播放页（含弹幕） |
|:---:|:---:|
| ![首页推荐流](docs/screenshots/home.png) | ![播放页](docs/screenshots/player.png) |

| 历史与收藏 | 找剧搜索 |
|:---:|:---:|
| ![历史与收藏](docs/screenshots/history.png) | ![找剧搜索](docs/screenshots/search.png) |

## 下载安装

前往 [Releases](../../releases) 页面下载最新的 Windows 安装包，双击安装即可。

也可以在软件内点「检查更新」升级到最新版。

## 从源码构建

要求 Node.js 20+。

```bash
npm install
npm start          # 开发运行
npm run pack:win   # 打包 Windows 安装包（需在 Windows 上执行）
```

> `ffmpeg.exe` 未随仓库分发，打包前请自行放置，或修改构建脚本从 [ffmpeg 官网](https://ffmpeg.org) 获取。

## 技术栈

- [Electron](https://www.electronjs.org/) — 桌面壳与主进程
- [openhongguo](https://github.com/beilunyang/openhongguo)（Apache-2.0）— 红果短剧接口库
- [openfanqie](https://github.com/J3n5en/openfanqie)（MIT，见 `cloud/LICENSE.openfanqie`）— 请求签名算法，仅做最小适配
- 原生 JavaScript + HTML/CSS，无前端框架

## 项目结构

```
main.js            主进程：窗口、播放、登录、更新、下载
preload.js         预加载桥接
renderer/          界面（原生 HTML/CSS/JS）
cloud/             云端同步与请求签名
launcher/          启动器与更新补丁脚本（NSIS）
```

## 免责声明

- 本项目与红果短剧、抖音、字节跳动官方**无关**，纯属个人学习交流用途，请勿用于商业用途。
- 所有剧集内容版权归原平台及权利方所有，请**支持正版**，到红果短剧官方 App 观看。
- 接口为非官方通道，存在被调整或风控的可能，本项目不保证持续可用。
- 如有侵权请联系删除。

## 许可证

本项目代码以 [MIT License](LICENSE) 发布。依赖的开源组件遵循其各自许可证。
