# 本地语音识别扩展（Vosk 离线中文）

给 Scratch 伪系统补上"耳朵"。与之前的 `speech-recognition.js`（浏览器原生）区别：

| 版本 | 原理 | 国内可用性 | 离线 |
|------|------|-----------|------|
| `speech-recognition.js`（原生） | `webkitSpeechRecognition` 走 Google 服务 | ❌ 实测报 `network` | 否 |
| **`speech-recognition-local.js`（本版）** | Vosk WASM 本地识别 | ✅ 中文离线可用 | ✅ |

## 文件清单

本扩展需要 `asr/` 目录下三个文件（已随项目提供）：

| 文件 | 大小 | 作用 |
|------|------|------|
| `asr/vosk.js` | 5.6MB | Vosk UMD 运行时（内嵌 Worker/WASM） |
| `asr/model.tar.gz` | ~42MB | `vosk-model-small-cn-0.22` 中文小模型（本地用完整版；传 GitHub 用下面的分卷） |
| `asr/model.tar.gz.001` / `.002` | 各 20.93MB | 同一模型的两个分卷，专为 GitHub 网页上传 25MB 限制准备 |
| `asr/recognizer-processor.js` | 1KB | AudioWorklet 麦克风采集处理器 |

扩展本体 `speech-recognition-local.js` 仅 10KB，运行时按相对路径自动加载上面三个文件。

## 积木（10 个）

| 积木 | 类型 | 作用 |
|------|------|------|
| **设置资源根目录 [URL]** | 命令 | 指定 `asr/` 所在网站的根目录，如 `http://localhost:8000/` 或 GitHub Pages 网址；编辑器里可省略（自动回退 localhost:8000） |
| **加载本地识别模型 [URL]** | 命令 | 指定模型地址；留空用默认 `./asr/model.tar.gz` |
| **听一句话（等到说完）** | 报告 | 启动监听、等一句完整结果返回（最多 15 秒），可直接串进「问 AI」 |
| 开始语音监听 / 停止语音监听 | 命令 | 持续监听模式 |
| 识别结果 | 报告 | 所有已识别的完整句子（换行分隔） |
| 实时文字 | 报告 | 正在说的临时文字（边说边变） |
| 正在监听？ | 布尔 | 判断状态 |
| 识别模型已就绪？ | 布尔 | 判断模型是否加载完 |
| 识别状态 | 报告 | 显示状态文字，给伪系统做提示 |
| 清空识别结果 | 命令 | 清空缓冲区 |

## 伪系统里怎么接（最短路径）

```
当 麦克风按钮被点击
  问 AI 并朗读 (听一句话（等到说完）)
```

一个积木串起完整链路：**耳朵（本扩展）→ 大脑+嘴巴（Qwen3 扩展）**。

想做成"按住说话"或"点击开始/停止"：

```
当 开始按钮被点击
  清空识别结果
  开始语音监听

当 停止按钮被点击
  停止语音监听
  问 AI 并朗读 (识别结果)
```

## ⚠️ 三个硬性要求

1. **必须 http(s) 打开**：`file://` 双击 HTML 下 Worker 和麦克风都受限。用 `start-server.bat` 或 GitHub Pages。
2. **必须用户点击触发**：麦克风和文件加载需要用户手势，把「听一句话」或「开始语音监听」放在"按钮被点击"事件里，不要放绿旗自动启动。
3. **首次加载 42MB**：模型由浏览器缓存，之后秒开；可以预先把 `asr/model.tar.gz` 随包分发，完全离线。

**编辑器里报 `无法加载 Vosk 运行时：tw-editor://.../asr/vosk.js`**：TurboWarp 编辑器有时运行在 `tw-editor://` 虚拟协议下，相对路径会解析错。本扩展已自动回退到 `http://localhost:8000/`——只要先双击 `start-server.bat` 起服务就能用。若资源不在本机 8000 端口，加一个「设置资源根目录」积木填完整网址（如 `http://localhost:8000/` 或 `https://你的名字.github.io/仓库名/`），放在「加载本地识别模型」之前。

### 传到 GitHub Pages（绕过网页 25MB 限制）

GitHub 网页拖拽上传单文件上限 **25MB**，完整的 `model.tar.gz`（42MB）传不上去。解决办法：

1. 把 `speech-recognition-local.zip` 解压，只传这 4 个文件到仓库对应目录，每个都 <25MB：
   - `speech-recognition-local.js`（11KB）
   - `asr/vosk.js`（5.6MB）
   - `asr/recognizer-processor.js`（1.2KB）
   - `asr/model.tar.gz.001` + `asr/model.tar.gz.002`（各 20.93MB）
2. 扩展检测到完整 `model.tar.gz` 不存在时，会**自动 fetch 两个分卷、在浏览器里合并成 Blob URL 再交给 Vosk**——无需任何配置。
3. 编辑器里加「设置资源根目录 [https://chenLei-ren.github.io/turbowarp-qwen3/]」即可，不用开本地服务器；打包产物与 `asr/` 同目录时连这步都不用。

注意：GitHub Release 附件虽然能传 >25MB，但**没有 CORS 头**，浏览器 fetch 会被拦，所以不要放 Release 里。

### 如果网页提交仍失败：用一键脚本推送（推荐）

GitHub 网页有时连分卷一起提交也会报 `Commit failed: The file is too large`。这时用 `push-asr.bat` 一次搞定：

1. 打开 https://github.com/settings/tokens → Generate new token (classic) → 勾选 `repo` → 生成并复制
   - 也可以用细粒度 token：仓库选 `chenLei-ren/turbowarp-qwen3`，权限 `Contents: Read and write`
   - 若之前截图泄露过 token，务必先在同一个页面 Revoke 旧 token，再生成新的
2. 双击 `push-asr.bat`，粘贴 token 回车
3. 脚本会**先校验 token 是否有该仓库的写权限**，通过后自动 clone、复制完整 `asr/model.tar.gz`（42MB）、commit、push

推完后仓库里是**完整模型**，扩展优先用完整文件，不需要分卷合并。token 只在本次推送的命令行里使用，不写进脚本、git 配置或仓库。

**报 `Permission to chenlei-ren/turbowarp-qwen3.git denied to chenLei-ren` / HTTP 403**：说明 token 已吊销、过期，或没有写权限（克隆能成功只是因为仓库公开）。新脚本会在第一步直接提示 `FAIL:401`（token 失效）或 `NOPUSH`（无写权限），按提示重新生成 token 即可。

若坚持网页上传：一次只拖**一个**分卷文件、分两次提交，不要把 5 个文件一起拖。

## 打包 / 分发

两个扩展（`qwen3-local-package.js` + `speech-recognition-local.js`）可以同时无沙盒加载，打包时都会烘进产物。分发时把 `asr/` 目录和打包 HTML 放同一层：

```
语音助手/
  index.html（打包产物）
  asr/
    vosk.js
    model.tar.gz
    recognizer-processor.js
```

部署到 GitHub Pages 后，别人打开网址、点麦克风按钮即可说话，42MB 模型首次从你的站点加载并缓存，之后离线可用。

## 技术说明

- 模型来自 `vosk-model-small-cn-0.22`（中文小模型，42MB），国内镜像 `hf-mirror.com/guloooovoooo/vosk-model-small-cn`。
- 音频采集用 `AudioWorklet` + `MessageChannel`，识别在独立 Worker 内运行，不卡主线程。
- 采样率 48000Hz，`echoCancellation` / `noiseSuppression` 开启。
- **实测发现**：`Vosk.createModel()` 必须传**绝对 URL**——它内部在 Blob Worker 里解析路径，相对路径 `./asr/model.tar.gz` 会卡住不返回。扩展已用 `absUrl()` 自动把相对路径转成绝对地址；手动填 URL 时也请填完整 `http(s)://`。浏览器实测：绝对 URL 下模型 1.4 秒加载完成，识别器与 AudioWorklet 均就绪。
- 接口与旧版 `speech-recognition.js` 保持兼容，替换扩展后积木逻辑不用改。
