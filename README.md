<div align="center">

<img src="web/assets/logo.svg" width="64" alt="SoliHarmo logo">

# SoliHarmo

### 独唱出发，和声相遇

录下自己的声音，选好另一条旋律在哪个字加入，<br>让同一种音色陪自己合唱。

[![在线体验](https://img.shields.io/badge/在线体验-打开录音室-7c8fb5?style=for-the-badge)](https://rayford295.github.io/SoliHarmo/)

[![Deploy](https://img.shields.io/github/actions/workflow/status/rayford295/SoliHarmo/pages.yml?label=部署&style=flat-square&color=8fb5a6)](https://github.com/rayford295/SoliHarmo/actions/workflows/pages.yml)
![Tests](https://img.shields.io/badge/测试-126_通过-8fb5a6?style=flat-square)
![No dependencies](https://img.shields.io/badge/npm_依赖-0-c9a0c4?style=flat-square)
![In browser](https://img.shields.io/badge/人声-不离开浏览器-d9a3bd?style=flat-square)

[使用说明](docs/user-guide.md) · [和声引擎](docs/audio-engine.md) · [产品手记](web/product.md) · [路线图](#路线图)

<br>

<img src="docs/images/home.png" width="860" alt="SoliHarmo 首页">

</div>

<br>

## 认识小满

<table>
<tr>
<td width="300" align="center"><img src="docs/images/xiaoman.gif" width="280" alt="小满在摇头晃脑"></td>
<td>

小满是 SoliHarmo 的陪唱女孩。她听你唱第一句，帮你安排另一条旋律，再陪你听一遍。她不替你唱，也不评判唱得好不好。

- **待机时**摇头晃脑，隔几秒自己小跳或歪头
- **你移动鼠标时**她会朝那边看
- **你录音时**她安静地听，声音大了会冒星光
- **播放和合唱时**她按歌曲的速度点头，飘出音符

想让她安静，点一下「静静陪伴」。

</td>
</tr>
</table>

## 它能做什么

<table>
<tr>
<td width="33%" valign="top"><h3>🎤 录下原声</h3>上传伴奏、选内置歌曲或直接清唱，单次最长 90 秒。</td>
<td width="33%" valign="top"><h3>🎼 指定和声位置</h3>整首加和声，或按 LRC 歌词逐字、逐词、逐句选择。</td>
<td width="33%" valign="top"><h3>🎚️ 三种音程</h3>低三度、高三度、高六度，按调性和手动和弦取音。</td>
</tr>
<tr>
<td valign="top"><h3>🫧 像第二遍演唱</h3>和声晚十几毫秒进入，音高轻微起伏。贴近、自然、松弛三档可选，润色前后一键对比。</td>
<td valign="top"><h3>🎧 四轨混音</h3>伴奏、人声、上下和声分别调音量，导出合唱 WAV 和分享卡片。</td>
<td valign="top"><h3>📔 和声日记</h3>录音次数、时长和连续天数，全部存在自己的浏览器。</td>
</tr>
</table>

所有音频处理都在浏览器里完成：人声不上传，也没有后端推理服务。

## 快速开始

本机运行需要 Python 3.9 以上，推荐桌面 Chrome，戴耳机录音。

```sh
git clone https://github.com/rayford295/SoliHarmo.git
cd SoliHarmo
python3 local/start-studio.py
```

macOS 可以双击 `启动录音室.command`，Windows 可以双击 `start-windows.bat`。启动器会自动打开网页，不安装任何依赖。

## 和声是怎么生成的

```
原声 ─► 轻度降噪 ─► 音高与调性分析 ─► 共振峰保护移调 ─► 按所选字词加入 ─► 人味润色 ─► 混音
        RNNoise      harmony-rules     Signalsmith Stretch    LRC 时间轴      voice-humanizer
```

和声是对你自己录音的变调处理，不是另一个人声合成模型。细节和已知局限见 [docs/audio-engine.md](docs/audio-engine.md)。

## 仓库结构

```
web/        网页本体：页面、样式、脚本、插画和内置歌曲（部署时原样发布）
worker/     云端入口：公共曲库 API 和曲库工作台
local/      本机服务和启动器（Python）
scripts/    构建、校验和本地预览脚本
drizzle/    曲库数据库迁移
tests/      126 个回归测试
docs/       使用说明、引擎、部署、曲库和插画文档
```

<details>
<summary>开发与部署</summary>

需要 Node.js 22.13 以上，没有 npm 依赖。

```sh
npm test            # 运行全部测试
npm run build       # 生成 dist/client 和 dist/server
npm run validate    # 校验构建产物与公开文件白名单
npm run dev         # 本地预览曲库工作台
```

线上站是 Cloudflare Worker 加静态资源，曲库元数据存 D1，伴奏和封面存 R2。部署说明见 [docs/deployment.md](docs/deployment.md)，曲库工作台见 [docs/library.md](docs/library.md)，插画来源见 [docs/artwork.md](docs/artwork.md)。

</details>

## 路线图

- [x] 和声像第二遍演唱：晚进入、音高轻微起伏、带一点房间感
- [x] 三档和声质感：贴近、自然、松弛
- [x] 润色前后一键对比试听
- [x] 小满不用点击也会动，播放时按歌曲速度点头
- [x] 分享卡片：把这一遍存成一张图
- [x] 可以添加到手机主屏幕
- [ ] 导出 MP3
- [ ] 更像自己的音色：现在靠共振峰保护，下一步评估音色模型
- [ ] 小满的新立绘和口型

## 致谢

降噪使用 [RNNoise](https://github.com/xiph/rnnoise)，移调使用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)。两者的许可文件保存在 `web/vendor/`。
