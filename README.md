# TurboWarp 本地运行 Qwen3-0.6B

TurboWarp 自定义扩展，在浏览器本地跑 Qwen3-0.6B GGUF 模型。基于 [wllama 4.0.0](https://github.com/ngxson/wllama)（WASM 版 llama.cpp），推理由浏览器 Web Worker 完成，数据不出本机。

## 三个版本怎么选

| 文件 | 源码大小 | 依赖 | 用途 |
|------|---------|------|------|
| `qwen3-local.js` | 11KB | 同目录 `wllama-esm.js` + `wllama.wasm` + 本地模型 | 本地开发调试 |
| `qwen3-local-single.js` | 14MB | 引擎+wasm 已内联，仅外部模型 | 编辑器里单文件加载（**别拿去打包**） |
| `qwen3-local-package.js` | 7.7KB | 引擎/wasm 走 CDN，模型走 URL | **打包成 HTML/EXE 用这个** |

本仓库包含 `qwen3-local.js`、`qwen3-local-package.js`、`wllama-esm.js`、`build-single.js` 和文档。`qwen3-local-single.js` 可由 `build-single.js` 生成；wasm 和模型因体积/格式限制未入库（见下方获取方式）。

更多细节见 [打包版说明](README-package.md) 和 [单文件版说明](README-single.md)。本 README 即本地开发版的总览。

## 快速开始（本地开发版）

1. **准备依赖文件**（本仓库未包含二进制与模型）：
   - `wllama.wasm`（约 11MB）——本仓库已含 `wllama-esm.js`，但 wasm 二进制需自行下载：
     ```
     curl -L -o wllama.wasm "https://cdn.jsdmirror.com/npm/@wllama/wllama@4.0.0/esm/wasm/wllama.wasm"
     ```
   - `Qwen3-0.6B-Q4_K_M.gguf`（约 462MB）——从 hf-mirror 国内镜像下载：
     ```
     curl -L -C - -o Qwen3-0.6B-Q4_K_M.gguf \
       "https://hf-mirror.com/lmstudio-community/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf"
     ```
2. 双击 `start-server.bat` 启动本地服务器（端口 8000，需 Python 3；没有则 `npx http-server -p 8000 -c-1`）。
3. 打开 https://turbowarp.org/editor → 添加扩展 → 自定义扩展 → URL 填 `http://localhost:8000/qwen3-local.js`（来自 localhost:8000 会自动无沙盒加载）。
4. 拖出「加载模型」积木（默认 `./Qwen3-0.6B-Q4_K_M.gguf`），状态变「模型已就绪」后用「问 AI」积木提问。

> 想生成 14MB 的单文件版：备齐 `wllama-esm.js` + `wllama.wasm` 后运行 `node build-single.js`，产出 `qwen3-local-single.js`。

## 打包成 HTML/EXE

用 `qwen3-local-package.js`，并保持打包器的 **Bake extensions** 开启（默认开）。14MB 的 single 版会让打包器假死，原因和步骤见 [README-package.md](README-package.md)。打包产物运行时需联网拉引擎和模型。

## 积木

| 积木 | 作用 |
|------|------|
| 加载模型 [URL] | 下载/加载 GGUF；传自定义 URL 可换模型 |
| 问 AI [TEXT] | 返回完整回答（含多轮上下文） |
| 问 AI（逐字）[TEXT] 每段回调 [CB] | 流式输出 |
| 模型已加载？ | 布尔值，判断是否就绪 |
| 引擎状态 / 下载进度 % | 显示加载进度 |
| 清空对话历史 / 卸载模型释放内存 | 管理工具 |

## 为什么仓库里没有 wasm 和模型

- 模型 462MB 超过 GitHub 单文件 100MB 上限，无法上传。
- wasm 是二进制，经文本接口传输会损坏。
- 两者都改由国内 CDN / hf-mirror 在运行时获取，命令见上。

## 限制

- 自定义扩展项目不能上传 Scratch 官网；可用 TurboWarp Packager 打包。
- 无沙盒扩展权限较大，只加载你信任的扩展文件。
- 首次需联网下载模型（约 462MB），之后由浏览器缓存。
- 模型 Q4_K_M 量化，8K 上下文约需 2GB 内存。

## 国内镜像

- wllama npm 包：`registry.npmmirror.com` / `cdn.npmmirror.com`
- WASM/ESM 在线：`cdn.jsdmirror.com`（jsDelivr 国内镜像，含 CORS 头）
- 模型：`hf-mirror.com`
