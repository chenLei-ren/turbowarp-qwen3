/*
 * Qwen3 本地模型扩展 for TurboWarp —— 【打包专用轻量版】
 * 基于 wllama 4.0.0 (WASM 版 llama.cpp)，在浏览器本地跑 GGUF 模型
 *
 * 为什么单独做这个版本：
 *   TurboWarp Packager 默认开启 bakeExtensions，会把扩展源码用
 *   encodeURIComponent 内联进产物。内联 wasm base64 的 single 版(14MB)
 *   会让这一步膨胀数十倍，导致打包器假死。本版源码仅 ~11KB，打包秒过。
 *
 * 依赖走国内 CDN 绝对地址（jsdmirror），因为打包后的 file:// 或部署路径下
 * 相对路径 ./wllama-esm.js 会失效。模型默认从 URL 下载，单连接避免 429。
 *
 * 【加载】编辑器里用 URL 加载本文件（如 http://localhost:8000/qwen3-local-package.js）
 *         会自动无沙盒；或用本地文件加载并勾选 "Run extension without sandbox"。
 */

(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('Qwen3 Local 扩展必须无沙盒运行（加载时勾选 "Run extension without sandbox"，或用 http://localhost:8000/ 提供）');
  }

  // ---------- 可配置项 ----------
  // 打包专用：全部用绝对 CDN 地址（jsdmirror 国内镜像，已验证 CORS 头），
  // 因为打包后运行在 file:// 或任意部署路径，相对路径无法解析。
  var WLLAMA_ESM_URL = 'https://cdn.jsdmirror.com/npm/@wllama/wllama@4.0.0/esm/index.js';
  var WASM_CDN = 'https://cdn.jsdmirror.com/npm/@wllama/wllama@4.0.0/esm/wasm/wllama.wasm';

  // 模型默认从 hf-mirror 国内镜像下载（Qwen3-0.6B Q4_K_M，约 462MB）。
  // 注意：wllama 默认对大文件开多连接，会触发 hf-mirror 429，故 loadModel 里强制 connections:1。
  // 首次下载后 wllama 缓存到浏览器 IndexedDB/OPFS，之后离线可用。
  var DEFAULT_MODEL_URL = 'https://hf-mirror.com/lmstudio-community/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf';

  // ---------- 内部状态 ----------
  var wllama = null;          // Wllama 实例
  var initPromise = null;     // 避免重复初始化
  var messages = [];          // 对话上下文 [{role, content}]
  var status = '未加载';
  var progress = 0;           // 0-100
  var lastError = '';

  function setStatus(s) { status = s; }
  function safeString(v) {
    if (v === null || v === undefined) return '';
    return String(v);
  }

  // 动态 import 引擎（打包专用：直接从 CDN 绝对地址加载）
  function getWllama() {
    if (wllama) return Promise.resolve(wllama);
    if (initPromise) return initPromise;
    initPromise = (async function () {
      setStatus('正在加载推理引擎…');
      try {
        var mod = await import(/* @vite-ignore */ WLLAMA_ESM_URL);
        var Wllama = mod.Wllama;
        wllama = new Wllama({ default: WASM_CDN }, { suppressNativeLog: true });
        setStatus('引擎就绪，模型未加载');
        return wllama;
      } catch (e) {
        lastError = String(e && e.message || e);
        setStatus('引擎加载失败：' + lastError);
        initPromise = null;
        throw e;
      }
    })();
    return initPromise;
  }

  function isLoaded() {
    return !!(wllama && wllama.isModelLoaded());
  }

  class Qwen3Local {
    getInfo() {
      return {
        id: 'qwen3local',
        name: 'Qwen3 本地模型',
        color1: '#8E5BE0',
        color2: '#6A3FB4',
        color3: '#4A2A85',
        blocks: [
          {
            opcode: 'loadModel',
            blockType: Scratch.BlockType.COMMAND,
            text: '加载模型 [URL]（首次约 400MB）',
            arguments: {
              URL: { type: Scratch.ArgumentType.STRING, defaultValue: DEFAULT_MODEL_URL }
            }
          },
          {
            opcode: 'ask',
            blockType: Scratch.BlockType.REPORTER,
            text: '问 AI [TEXT]',
            arguments: {
              TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: '你好，用中文介绍一下你自己' }
            }
          },
          {
            opcode: 'askStream',
            blockType: Scratch.BlockType.REPORTER,
            text: '问 AI（逐字）[TEXT] 每段回调 [CB]',
            arguments: {
              TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: '讲个短故事' },
              CB: { type: Scratch.ArgumentType.STRING, defaultValue: '' }
            }
          },
          {
            opcode: 'isLoaded',
            blockType: Scratch.BlockType.BOOLEAN,
            text: '模型已加载？'
          },
          {
            opcode: 'getStatus',
            blockType: Scratch.BlockType.REPORTER,
            text: '引擎状态'
          },
          {
            opcode: 'getProgress',
            blockType: Scratch.BlockType.REPORTER,
            text: '下载进度 %'
          },
          {
            opcode: 'clearChat',
            blockType: Scratch.BlockType.COMMAND,
            text: '清空对话历史'
          },
          {
            opcode: 'unload',
            blockType: Scratch.BlockType.COMMAND,
            text: '卸载模型释放内存'
          }
        ]
      };
    }

    // 加载模型。Scratch 会等待返回的 Promise 完成。
    async loadModel(args) {
      var url = safeString(args.URL).trim() || DEFAULT_MODEL_URL;
      try {
        var engine = await getWllama();
        if (engine.isModelLoaded()) {
          setStatus('模型已加载');
          return;
        }
        progress = 0;
        messages = [];

        setStatus('正在从镜像下载模型…');
        var loadOpts = {
          connections: 1, // 关键：单连接，避免 hf-mirror 多连接分段触发 429
          progressCallback: function (opts) {
            if (opts.total > 0) {
              progress = Math.round((opts.loaded / opts.total) * 100);
            }
            setStatus('下载模型 ' + progress + '%');
          }
        };
        await engine.loadModelFromUrl(url, loadOpts);
        progress = 100;
        setStatus('模型已就绪：' + url.split('/').pop());
      } catch (e) {
        lastError = String(e && e.message || e);
        setStatus('模型加载失败：' + lastError);
        console.error('[Qwen3 Local]', e);
      }
    }

    // 一次性返回完整回答
    async ask(args) {
      if (!isLoaded()) return '（模型未加载，请先执行「加载模型」积木）';
      var text = safeString(args.TEXT);
      messages.push({ role: 'user', content: text });
      try {
        var resp = await wllama.createChatCompletion({
          messages: messages,
          max_tokens: 256,
          temperature: 0.7,
          top_p: 0.9,
          top_k: 40
        });
        var answer = resp.choices && resp.choices[0] && resp.choices[0].message
          ? resp.choices[0].message.content : '';
        messages.push({ role: 'assistant', content: answer });
        return answer;
      } catch (e) {
        lastError = String(e && e.message || e);
        messages.pop();
        setStatus('推理失败：' + lastError);
        console.error('[Qwen3 Local]', e);
        return '（推理出错：' + lastError + '）';
      }
    }

    // 流式输出：通过 CB 指定的自定义 Reporter 积木名回传每个 token。
    // 在 Scratch 里先建一个自定义积木 "回调 (text)"，把名字填进 CB，
    // 扩展会用 Scratch.vm.runtime 触发它；简单项目直接用上面的 ask 即可。
    async askStream(args) {
      if (!isLoaded()) return '（模型未加载）';
      var text = safeString(args.TEXT);
      var cbName = safeString(args.CB).trim();
      messages.push({ role: 'user', content: text });
      var full = '';
      try {
        var chunks = await wllama.createChatCompletion({
          messages: messages,
          max_tokens: 256,
          temperature: 0.7,
          stream: true
        });
        for await (var chunk of chunks) {
          var delta = '';
          var c = chunk.choices && chunk.choices[0];
          if (c && c.delta && c.delta.content) delta = c.delta.content;
          full += delta;
          if (cbName && typeof Scratch.vm !== 'undefined') {
            try {
              // 触发名为 cbName 的自定义积木（报导器形态）
              Scratch.vm.runtime.startHats('qwen3local_streamCallback', {}, [delta]);
            } catch (ignore) {}
          }
        }
        messages.push({ role: 'assistant', content: full });
        return full;
      } catch (e) {
        lastError = String(e && e.message || e);
        messages.pop();
        setStatus('流式推理失败：' + lastError);
        return '（推理出错：' + lastError + '）';
      }
    }

    isLoaded() { return isLoaded(); }
    getStatus() { return status; }
    getProgress() { return progress; }
    clearChat() { messages = []; setStatus('对话历史已清空'); }
    async unload() {
      if (wllama) {
        try { await wllama.exit(); } catch (e) {}
      }
      wllama = null;
      initPromise = null;
      messages = [];
      progress = 0;
      setStatus('已卸载');
    }
  }

  Scratch.extensions.register(new Qwen3Local());
})(Scratch);
