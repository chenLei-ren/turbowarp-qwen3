# 打包专用版（qwen3-local-package.js）

## 为什么会卡住（重要）

TurboWarp Packager 默认开启 **bakeExtensions**：打包时会把每个自定义扩展的源码用 `encodeURIComponent` 编码后内联进产物。

- 之前的 `qwen3-local-single.js` 把 wasm 内联成 base64，源码 **14MB**，编码后仍是十几 MB 的超长字符串 → 桌面版打包器解析时直接假死。
- 分片 base64 也救不了，因为瓶颈是 `encodeURIComponent` 对整份源码的处理，不是单个字符串字面量。

**结论**：能顺利打包的扩展，源码必须小。`qwen3-local-package.js` 只有 **7.7KB**（编码后 18.9KB），打包器秒过。

真正"单文件"的是**打包产物**（HTML/EXE），不是扩展源码本身——这两者不要混淆。

## 这个版本怎么工作

- 扩展源码：7.7KB，只有积木逻辑。
- wllama 引擎 + wasm：运行时从**国内 CDN 绝对地址**（jsdmirror）动态加载，不进扩展源码。
  - 用绝对地址是因为打包后运行在 `file://` 或任意部署路径，相对路径 `./wllama-esm.js` 会失效。
- 模型：默认从 hf-mirror 国内镜像下载（Qwen3-0.6B Q4_K_M，约 462MB），已设 `connections:1` 避免 429。首次下载后浏览器缓存，之后离线可用。

## 打包步骤（桌面版 Packager）

1. **编辑器里加载打包版扩展**：
   打开 https://turbowarp.org/editor → 添加扩展 → 自定义扩展 → URL 填：
   ```
   http://localhost:8000/qwen3-local-package.js
   ```
   （`start-server.bat` 起本地服务器；来自 localhost:8000 会自动无沙盒加载）

2. **搭好项目**：加上「加载模型」和「问 AI」积木，保存 `.sb3`。

3. **打开桌面版 Packager**，载入这个 `.sb3`。

4. **关键——保持 bakeExtensions 开启**（默认就是开的）：
   在打包器设置里找到 "Bake extensions"（烘焙扩展）相关选项，**不要关闭**。
   这样它会把 7.7KB 的扩展代码烘进产物，运行时无需再访问 `localhost:8000` 的扩展文件。

5. 选择目标（HTML / Windows EXE 等），正常打包。这次应该不会再卡住。

6. 打包产物运行时需要联网：首次要从 jsdmirror 拉引擎+wasm、从 hf-mirror 拉模型。之后模型缓存在浏览器/应用缓存里。

## 常见问题

- **还是卡住？** 确认你加载的是 `qwen3-local-package.js`（7.7KB），不是 14MB 的 `qwen3-local-single.js`。在编辑器扩展列表里检查扩展 ID 是 `qwen3local`，名字「Qwen3 本地模型」。
- **打包后提示引擎加载失败？** 多半是运行时无网络，或 jsdmirror 不可达。可把 `WLLAMA_ESM_URL` / `WASM_CDN` 换成你自己的 CDN。
- **模型下载 429？** 已设单连接。若仍触发，把模型下载到本地后用积木传本地 HTTP URL。
- **想完全离线？** 不现实——模型 462MB 无法内联。离线需自行部署模型到局域网 HTTP 服务。

## 三个版本怎么选

| 版本 | 源码大小 | 依赖 | 适用场景 |
|------|---------|------|---------|
| `qwen3-local.js` | 11KB | 同目录 wasm/esm + 本地模型 | 本地开发调试 |
| `qwen3-local-single.js` | 14MB | 仅外部模型 | 编辑器里单文件加载（**别拿去打包**） |
| `qwen3-local-package.js` | 7.7KB | CDN + 模型 URL | **打包成 HTML/EXE 用这个** |

## 校验记录

- `node --check` 语法通过；无本地路径残留引用。
- 源码 7.7KB，`encodeURIComponent` 后 18.9KB（对比 single 版 14MB）。
- 依赖的 jsdmirror ESM 与 wasm 地址均返回 HTTP 200。
