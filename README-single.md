# 单文件可打包版（qwen3-local-single.js）

引擎（wllama 4.0.0 ESM）和 wasm 二进制**全部内联**在一个 JS 文件里，加载扩展时只需要这一个文件，不再依赖 `wllama-esm.js` / `wllama.wasm`。

## 关于"单文件"的边界

| 组成 | 能否内联 | 说明 |
|------|---------|------|
| 扩展积木逻辑 | ✅ 已内联 | |
| wllama ESM 引擎（192KB） | ✅ 已内联 | 转成 IIFE 注入 |
| wasm 二进制（11MB） | ✅ 已内联 | base64 编码，运行时转 Blob URL |
| **GGUF 模型（462MB）** | ❌ 无法内联 | base64 后 616MB，浏览器解析会崩 |

所以产物 `qwen3-local-single.js` 约 **14MB**（引擎+wasm），模型 GGUF 仍需单独放在同目录。这是浏览器解析能力与体积的硬限制，不是打包方式问题。

## 使用步骤

1. 确认目录里有这两个文件：
   - `qwen3-local-single.js`（14MB，自包含扩展）
   - `Qwen3-0.6B-Q4_K_M.gguf`（462MB，模型）
   - （`start-server.bat` 可选）

2. 启动本地服务器：双击 `start-server.bat`（需 Python 3），保持窗口开着。

3. 打开 https://turbowarp.org/editor → 添加扩展 → 自定义扩展 → URL 填：
   ```
   http://localhost:8000/qwen3-local-single.js
   ```
   来自 localhost:8000，会自动无沙盒加载。

4. 「加载模型」积木 URL 用默认值 `./Qwen3-0.6B-Q4_K_M.gguf`，等状态变「模型已就绪」即可提问。

## 打包成独立应用（可选）

用 TurboWarp Packager 把项目打包成 HTML/EXE 时：
- 扩展选 `qwen3-local-single.js`——因为引擎和 wasm 都内联，打包后不会因相对路径丢失 wasm。
- 模型 GGUF 体积太大，通常**不进包内**，把它放在打包输出目录，并在积木里填对应 URL（本地服务器或可访问的 HTTP 地址）。
- 打包后的应用仍需通过 HTTP 提供服务（file:// 下 fetch wasm/模型会被 CORS 拦截）。

## 重新生成

修改了 `qwen3-local.js` 后，重新构建单文件版：
```
node build-single.js
```
脚本会把 `wllama-esm.js`（去 export 转 IIFE）和 `wllama.wasm`（base64）注入，产出 `qwen3-local-single.js`。

## 校验记录

- 生成物 `node --check` 语法通过。
- 内联引擎求值正常，22 个导出齐全，`Wllama` 可用。
- 内联 wasm 还原为 10,838,652 字节，魔数 `0061736d`，`WebAssembly.compile()` 成功。
