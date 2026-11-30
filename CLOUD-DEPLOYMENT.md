# SoliHarmo 云端部署

当前为 Sites 托管的 Cloudflare Worker + 静态资源，保留原站点标识、公开网址和访问范围。

## 能力

- 网页、原有伴奏、LRC 和插画位于 `dist/client`，按需加载；音频不嵌入 Worker 代码。
- 曲库工作台位于 `/admin/library`，使用 ChatGPT 身份和服务端管理员白名单。新上传的伴奏、封面保存在 R2；元数据、原始歌词、校准结果与发布快照保存在 D1。
- 公开 `/api/catalog` 只返回发布快照；媒体接口校验发布状态并支持 Range 请求。草稿编辑不影响公开版本。
- 录音、降噪、移调、和声、混音和导出仍在浏览器执行；个人录音与日记仍为浏览器本地数据。
- `/api/status` 返回 `hosting: cloud-worker`、`catalogStorage: cloud`、`audioProcessing: browser`、`recordingStorage: browser`。可选音频服务仍为 false。
- 不支持的外部音频模型接口明确返回 503，不接受后台处理任务。

## 构建

需要 Node.js 22.13+，推荐 24。无 npm 依赖。

```sh
npm test
npm run build
npm run validate
```

源 manifest `.openai/hosting.json` 保留原 project_id，声明 `d1: DB` 和 `r2: BUCKET`，不能保留 static 配置。Sites 在部署时连接持久存储并应用 `drizzle/` 中的追加式迁移。

构建生成 `dist/client` 前端白名单、`dist/server/index.js` Worker 和 `.openai/hosting.json`。通过 Sites source helper 提交源码、打包并发布；不要直接编辑 dist。Python 本机入口继续保留，但不提供云端管理 API。

管理员通过 Sites 环境变量 `LIBRARY_ADMIN_IDS` 或 `LIBRARY_ADMIN_EMAILS` 配置。不要将实际账号和密钥写进源码、浏览器脚本或 manifest。

完整导入与运维说明见 [LIBRARY.md](LIBRARY.md)。
