# 云端版本

本项目保留原来的 Python 本机运行方式，并增加可部署到 Sites / Cloudflare Workers 的无依赖云端入口。

## 当前云端能力

- Worker 提供网页、像素素材、`GET /api/health` 与 `GET /api/status`。
- 录音、和声生成、试听、混音和 WAV 导出在访客浏览器内执行。
- 和声日记与曲库保存在该浏览器的 localStorage / IndexedDB，未增加账号、云存储或跨设备同步。之前本机地址上的日记不会自动出现在新域名。
- 加和声按原 LRC 的整句与时间戳选择，只覆盖实际录音区间。不会加载语音识别模型；没有 LRC 时仍可为整次录音生成和声。
- Python 的 faster-whisper、FFmpeg 和外部 Gradio 服务没有迁移到 Worker。对应接口明确返回 503，状态接口不会把未配置的能力标为可用。浏览器仍可直接解码支持的 MP3 / WAV 等格式。

## 构建和检查

需要 Node.js 20 或更新版本，不需要安装 npm 依赖。

```sh
npm test
npm run build
npm run validate
```

构建前必须存在已注册的 `.openai/hosting.json`，其中保留 Sites 返回的 `project_id`，且不包含 `static` 项。本构建不会创建或修改站点标识。

`scripts/build-cloud.mjs` 将固定前端文件及 `assets/` 中的 SVG 嵌入 `dist/server/index.js`，复制原始 manifest 到 `dist/.openai/hosting.json`。输出模块直接导出 `fetch(request)`，没有服务器文件系统、Node 原生模块或外部运行依赖。

修改源文件后重新构建；不要直接编辑 `dist/`。公开路由仅限页面资源白名单，不提供 Python 源代码、配置、测试或文档的 HTTP 下载。

## 验证接口

- `/api/health` 返回服务运行状态。
- `/api/status` 明确返回 `hosting: cloud-worker`、`audioProcessing: browser`、`recordingStorage: browser`，可选音频服务均为 `false`。
- 支持静态资源 HEAD 和 ETag 重新验证。错误方法返回 405；未知路径返回 404。

后续如需服务器端识别或用户账号同步，需要另行部署相应服务与持久存储，当前版本不宣称已提供这些能力。

### 新增伴奏资源

云端构建支持 `assets/` 中名称为小写字母、数字或连字符的 SVG、LRC、M4A、MP3、WAV、OGG、FLAC 文件。二进制音频以 Base64 打包进 Worker，并在响应时还原为原始字节；独立提供正确的音频 MIME、内容长度、ETag 和 HEAD 响应。首页不会预取新伴奏，选择歌曲时再下载、解码。

《我知道》保留原始 5,759,583 字节 M4A 与用户提供的 LRC。当前歌词到 2:20.40，完整伴奏约 4:54，后续可替换同一路径的 LRC 补齐。
