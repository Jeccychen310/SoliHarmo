# 人声和声处理

录音保留一份不变的原声，另复制一份在浏览器的离线 Web Worker 中生成和声。新录音的内部采样率为 48 kHz；降噪与移调适配器也支持已有的 24 kHz 单声道人声。麦克风录制、歌词选择和播放继续使用原录音时间轴，处理不上传人声，也不增加后端推理服务。

## 处理顺序

1. **轻度降噪**：`noise-engine.js` 调用真实 RNNoise WASM，按 48 kHz、每帧 480 个样本处理。默认结果为 **65% 原声 + 35% 降噪声**；先冲洗并补偿该版本 960 个样本（20 ms）的延迟，再混合，避免相位错位。不会根据语音活动分数硬切气声和尾音。关闭降噪时返回原声副本。
2. **旋律与规则分析**：`harmony-rules.js` 在原录音时间轴上分析音高，生成每 20 ms 一个移调控制点；自动估计调性，也可手动指定大小调。短辅音保留衔接，较长无声区间渐隐，不把底噪持续移调为和声。
3. **共振峰保护移调**：`pitch-engine.js` 调用 Signalsmith Stretch 1.3.2 的真实 WASM。`setFormantSemitones(0, true)` 补偿移调引起的谱包络移动；人声音高变化时尽量保留原音色，较少出现整个人声一起变尖或变厚的效果。F0 提示来自上一步，缺失时交给引擎估计。默认用 20–25 ms 过渡平滑音程变化。
4. **按所选时间加入**：Worker 应用规则的音量包络；既有整段或 LRC 句子选择继续限制实际加入范围。独立和声音轨保留原录音长度，原声轨保持不变。

5. **人味润色**：`voice-humanizer.js` 让每个和声声部晚 16 到 27 毫秒进入，延迟本身以 0.2 到 0.3 Hz 缓慢游走，带来不到 15 音分的音高起伏；再用一阶高通和低通削掉低频浑浊与刺耳高频。每个声部的参数在文件顶部的 `PROFILES` 里，最后混入一点短混响，让和声退到主唱身后。`humanize` 可以取 `close`（贴近）、`natural`（自然）、`loose`（松弛），它们按比例缩放延迟、起伏和混响；传入 `false` 或 `off` 关闭。引擎同时返回润色前的 `dry` 音轨，调音量页的「正在听」按钮用它做即时对比。

RNNoise 原本面向语音，轻度混合只是降低其对唱歌气息、弱音和延音的影响，不能保证消除所有伴奏串音。共振峰保护也不是声纹克隆模型；大音程、混响很重或多人同时演唱时仍可能有处理痕迹，适合用干净的单人原声试听调整。

## 高六度与和弦

- 支持低三度、高三度和高六度。按当前调性数音阶，高六度会随音阶位置采用 8 或 9 个半音，不能一律固定为 +9。
- 手动调性优先于自动估计；旋律素材太少时自动调性不可靠，界面应提示手动确认。
- 手动时间和弦按伴奏的绝对时间填写，例如 `0:00 C`、`0:16 Am`。规则用 `takeStart + 录音内时间` 对齐，录音从歌曲中间开始也不会把和弦错移到零点。
- 时间和弦优先时，从当前和弦音中选择接近目标音程、且处于指定方向与音域的音。此时可偏离严格三度或六度；无合适音时淡出。没有给出和弦的区间继续使用调性规则，`N.C.` 解除之前的和弦约束。
- 当前没有从伴奏自动识别和弦，也没有新增识别人声位置并实时追随歌手的引擎。这里更新的是**录后离线生成**；现场模式仍使用已有播放与进入时间机制。

## 移调适配器接口

浏览器或模块 Worker 先依次加载同源脚本：

```js
import './vendor/signalsmith-stretch-1.3.2.js';
import './pitch-engine.js';

const engine = await globalThis.StudioPitchEngine.create();
try {
  const harmony = await engine.render(monoFloat32Array, {
    sampleRate: 48000,
    timeline: [{ at: 0, semitones: 9, f0: 220 }],
    formantPreserve: true,
    signal: abortController.signal,
    onProgress: fraction => { /* 0 … 1 */ }
  });
} finally {
  engine.dispose();
}
```

同一实例可顺序生成多个声部，不能并发调用。`at` 单位是秒，使用录音内时间，必须升序、非负且不超过录音长度；恰好等于结尾的控制点合法。第一点应设为 0；没有 timeline 时可用 `semitones` 指定常量移调。`f0` 为 Hz，0 或缺失代表自动估计。`gain`、`voiced`、`chord` 等规则字段由外围 Worker 处理，移调适配器只读取时间、音程与 F0。

适配器分块处理并冲洗尾部，去掉分析与合成的总延迟：24 kHz 默认 2,880 个样本，48 kHz 默认 5,760 个样本。输出样本数严格等于输入；尾部零填充不会提前启用录音结束后的控制点。无效采样、越界时间、超出 ±24 半音的移调以及非法采样率明确报错；取消抛出 `AbortError`。`engine.lastRender` 可检查实际延迟、采样率与 WASM 内存。

## 依赖与验证

依赖均随网站打包，本链不从 CDN 载入引擎：

| 依赖 | 固定版本 | 许可与随包文件 |
| --- | --- | --- |
| Signalsmith Stretch | 1.3.2 | MIT；`vendor/signalsmith-license.txt`、`vendor/signalsmith-notice.txt` |
| @shiguredo/rnnoise-wasm | 2025.1.5 | 包装层 Apache-2.0；`vendor/rnnoise/LICENSE-APACHE-2.0.txt` |
| 内嵌 RNNoise | 源码修订见 NOTICE | BSD-3-Clause；`vendor/rnnoise/LICENSE-RNNOISE.txt`、`vendor/rnnoise/NOTICE.txt` |

Signalsmith 从官方发布包提取 Emscripten 工厂部分，保留嵌入 WASM 不变，去掉未使用的 AudioWorklet 包装；来源、变更说明及发布包哈希见 NOTICE。发布时需要一并保留许可与来源文件。

`tests/pitch-engine.test.cjs` 使用真实 WASM 验证 24/48 kHz 音程、原声不变、首尾瞬态对齐、时序控制、合成元音共振峰保护、取消、无网络加载及 90 秒录音的内存边界。开发机 Node 实测单条 90 秒/48 kHz 移调约 0.6–0.8 秒，DSP WASM heap 约 0.75 MiB；这不包括降噪、音高分析、混音或浏览器设备差异，不代表整个生成流程耗时，也不能替代实际人声听感验证。
