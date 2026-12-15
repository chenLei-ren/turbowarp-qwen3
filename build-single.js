/*
 * build-single.js — 生成「单文件可打包」版 TurboWarp 扩展
 *
 * 把 wllama 的 ESM 引擎和 wasm 二进制全部内联进一个 JS 文件，
 * 产物 qwen3-local-single.js 自包含，不再需要同目录的 wllama-esm.js / wllama.wasm。
 * 模型 GGUF 因体积太大（数百 MB）仍作为外部文件，无法内联。
 *
 * 运行: node build-single.js
 */
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const esmSrc = fs.readFileSync(path.join(DIR, 'wllama-esm.js'), 'utf8');
const wasmBuf = fs.readFileSync(path.join(DIR, 'wllama.wasm'));
const wasmB64 = wasmBuf.toString('base64');

// 把 base64 切成小块数组：单个超长字符串字面量（14MB）会让打包器/解析器
// 退化到极慢甚至假死；拆成 64KB 的小字面量后 join，语义不变但解析流畅。
const CHUNK_SIZE = 65536;
const b64Chunks = [];
for (let i = 0; i < wasmB64.length; i += CHUNK_SIZE) {
  b64Chunks.push("    '" + wasmB64.slice(i, i + CHUNK_SIZE) + "'");
}
const wasmB64Expr = '[\n' + b64Chunks.join(',\n') + "\n  ].join('')";

// 1) 把 ESM 转成 IIFE：移除末尾的 export { ... }，改为把导出挂到局部对象 WLLAMA。
//    该 ESM 只有一个 export 语句，且无 import / import.meta，转换是安全的。
const exportMatch = esmSrc.match(/export\s*\{([\s\S]*?)\};\s*$/);
if (!exportMatch) throw new Error('未找到 ESM 末尾的 export 语句，构建中止');
const exportNames = exportMatch[1]
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const bodyWithoutExport = esmSrc.slice(0, exportMatch.index);
const assignExports = 'const WLLAMA = { ' + exportNames.join(', ') + ' };';

const engineIIFE = '(function(){\n' + bodyWithoutExport + '\n' + assignExports + '\nreturn WLLAMA;\n})()';

// 2) 读出扩展源码，替换其中的引擎加载段与 wasm 配置，注入内联引擎。
let ext = fs.readFileSync(path.join(DIR, 'qwen3-local.js'), 'utf8');

// 注入内联引擎与 wasm 常量（放在 IIFE 顶部，Scratch 检查之前）
const inject = `
  // ===== 内联的 wllama 引擎 (由 build-single.js 生成，勿手改) =====
  var WLLAMA = ${engineIIFE};
  var INLINE_WASM_B64 = ${wasmB64Expr};
  function makeInlineWasmURL() {
    var bin = atob(INLINE_WASM_B64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
  }
`;
ext = ext.replace("  'use strict';", "  'use strict';\n" + inject);

// 3) 替换 getWllama()：直接用内联 Wllama + 内联 wasm，去掉动态 import 与网络探测。
const startMarker = '  function getWllama() {';
const endMarker = '\n  function isLoaded() {';
const s = ext.indexOf(startMarker);
const e = ext.indexOf(endMarker);
if (s === -1 || e === -1) throw new Error('未找到 getWllama/isLoaded 边界');
const newGetWllama = `  function getWllama() {
    if (wllama) return Promise.resolve(wllama);
    if (initPromise) return initPromise;
    initPromise = (async function () {
      setStatus('正在初始化内置推理引擎…');
      try {
        var Wllama = WLLAMA.Wllama;
        var wasmURL = makeInlineWasmURL();
        wllama = new Wllama({ default: wasmURL }, { suppressNativeLog: true });
        setStatus('引擎就绪，模型未加载');
        return wllama;
      } catch (err) {
        lastError = String(err && err.message || err);
        setStatus('引擎加载失败：' + lastError);
        initPromise = null;
        throw err;
      }
    })();
    return initPromise;
  }
`;
ext = ext.slice(0, s) + newGetWllama + ext.slice(e + 1);

// 4) 顶部注释更新
ext = ext.replace(
  ' * 基于 wllama 4.0.0 (WASM 版 llama.cpp)，在浏览器本地跑 GGUF 模型',
  ' * 【单文件版】引擎与 wasm 已内联，无需 wllama-esm.js / wllama.wasm 依赖文件\n * 基于 wllama 4.0.0 (WASM 版 llama.cpp)，在浏览器本地跑 GGUF 模型'
);
ext = ext.replace(
  ' * 【依赖文件】同目录下需有 wllama-esm.js 和 wllama.wasm（已随骨架提供）。',
  ' * 【依赖文件】无。引擎与 wasm 均已内联。模型 GGUF 仍需单独提供（见积木 URL）。'
);

const out = path.join(DIR, 'qwen3-local-single.js');
fs.writeFileSync(out, ext);
const mb = (fs.statSync(out).size / 1024 / 1024).toFixed(2);
console.log('生成完成: ' + out);
console.log('大小: ' + mb + ' MB');
console.log('内联导出: ' + exportNames.length + ' 个');
