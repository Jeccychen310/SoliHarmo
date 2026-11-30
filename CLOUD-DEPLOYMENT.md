# 云端版本

本项目保留原来的 Python 本机运行方式。公开网站通过 Sites 的静态资源托管发布，站点标识、网址和访问范围保持不变。

## 当前云端能力

- 云端提供网页、像素素材、原始伴奏与 LRC；歌曲按需下载到浏览器，不再把不断增加的音频塞进 Worker 代码包。
- 录音、和声生成、试听、混音和 WAV 导出在访客浏览器内执行。
- 和声日记与曲库保存在该浏览器的 localStorage / IndexedDB，未增加账号、云存储或跨设备同步。之前本机地址上的日记不会自动出现在新域名。
- 加和声按原 LRC 的整句与时间戳选择，只覆盖实际录音区间。不会加载语音识别模型；没有 LRC 时仍可为整次录音生成和声。
- 云端未配置 Python 的 faster-whisper、FFmpeg 或外部 Gradio 服务。状态资源将这些可选能力设为 false，页面不发起相应请求；浏览器仍可直接解码支持的 M4A / MP3 / WAV 等格式。
- `server.py` 保留本机服务及可选后端集成，`worker/index.js` 保留此前独立 Worker 的实现与兼容测试，二者不进入当前静态发布目录。

## 构建和检查

需要 Node.js 20 或更新版本，不需要安装 npm 依赖。

```sh
npm test
npm run build
npm run validate
```

构建前必须存在已注册的 `.openai/hosting.json`，保留 Sites 返回的 `project_id`，并配置 `static.directory: dist/client`。`not_found_handling: none` 避免未知资源路径返回首页。本构建不会创建或修改站点标识。

`scripts/build-cloud.mjs` 只将固定前端文件、允许扩展名的平铺 `assets/` 资源，以及两个状态 JSON 文件复制到 `dist/client/`；原始 manifest 复制到 `dist/.openai/hosting.json`。构建会删除旧的生成目录 `dist/server/`，避免发布过期的嵌入式 Worker。

修改源文件后重新构建；不要直接编辑 `dist/`。发布白名单不包含 Python 源代码、配置、测试或文档。验证会比较全部发布资源与源文件的字节，并检查目录白名单。

## 状态资源

- `/api/health` 是静态部署检查 JSON，表示当前前端资源可访问，不是后端模型健康检查。
- `/api/status` 是静态能力声明，返回 `hosting: cloud-static`、`audioProcessing: browser`、`recordingStorage: browser`，可选音频服务均为 `false`。
- 不支持云端音频处理 POST 接口；未部署的路径由静态托管返回未找到或不支持的方法，不会接受任务。页面已有失败处理。
- HTTPS、静态文件响应与缓存由托管平台处理；音频解码不依赖自定义服务器运行时。

后续如需服务器端识别或用户账号同步，需要另行部署相应服务与持久存储，当前版本不宣称已提供这些能力。

## 新增伴奏资源

云端构建支持 `assets/` 中名称为小写字母、数字或连字符的 SVG、LRC、M4A、MP3、WAV、OGG、FLAC 文件。音频作为原文件直接发布，不转码、不裁剪；首页不会预取新伴奏，选择歌曲时再下载、解码。

《我知道》保留原始 5,759,583 字节 M4A 与用户提供的 LRC。当前歌词到 2:20.40，完整伴奏约 4:54，后续可替换同一路径的 LRC 补齐。《兜圈》同样使用提供的原始 M4A 与原始 LRC 时间戳。
