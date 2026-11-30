<div align="center">

<img src="web/assets/logo.svg" width="72" alt="SoliHarmo logo">

# SoliHarmo

**独唱出发，和声相遇。**

录下自己的声音，选好另一条旋律在哪个字加入，让同一种音色陪自己合唱。

[在线体验](https://rayford295.github.io/SoliHarmo/) · [使用说明](docs/user-guide.md) · [和声引擎](docs/audio-engine.md) · [产品手记](web/product.md)

<img src="docs/images/home.png" width="820" alt="SoliHarmo 首页">

</div>

## 它能做什么

| | |
|---|---|
| 🎤 **录下原声** | 上传伴奏、选内置歌曲或直接清唱，单次最长 90 秒 |
| 🎼 **指定和声位置** | 整首加和声，或按 LRC 歌词逐字、逐词、逐句选择 |
| 🎚️ **三种音程** | 低三度、高三度、高六度，按调性和手动和弦取音 |
| 🎧 **四轨混音** | 伴奏、人声、上下和声分别调音量，导出合唱 WAV |
| 📔 **和声日记** | 录音次数、时长和连续天数，全部存在自己的浏览器 |
| 🌸 **小满陪唱** | AI 陪唱女孩，听你唱第一句，陪你再听一遍 |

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
tests/      122 个回归测试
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

- [x] 和声更像第二遍演唱：每个声部晚 16 到 27 毫秒进入，音高有不到 15 音分的缓慢起伏
- [x] 和声更干净：削掉移调带来的低频浑浊和刺耳的高频，主唱保持最清楚
- [x] 小满不用点击也会动：摇头晃脑、小跳、歪头，跟着鼠标看，随状态飘出音符和花瓣
- [ ] 更像自己的音色：现在靠共振峰保护，下一步评估音色模型
- [ ] 小满的新立绘和口型

## 致谢

降噪使用 [RNNoise](https://github.com/xiph/rnnoise)，移调使用 [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)。两者的许可文件保存在 `web/vendor/`。
