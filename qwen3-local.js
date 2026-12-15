/*
 * Qwen3 本地模型扩展 for TurboWarp
 * 基于 wllama 4.0.0 (WASM 版 llama.cpp)，在浏览器本地跑 GGUF 模型
 *
 * 【必须用无沙盒方式加载】
 *   方式 A（本地开发，推荐）：把本文件放到 http://localhost:8000/ 目录，
 *          在 TurboWarp 里用 URL 加载 -> 会自动无沙盒运行。
 *   方式 B：加载本地文件时勾选 "Run extension without sandbox"。
 *
 * 【依赖文件】同目录下需有 wllama-esm.js 和 wllama.wasm（已随骨架提供）。
 * 【模型】默认从 hf-mirror 国内镜像下载 Qwen3-0.6B Q4_K_M (~400MB)，
 *          首次加载后由 wllama 缓存在浏览器 OPFS，之后离线可用。
 */

(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('Qwen3 Local 扩展必须无沙盒运行（加载时勾选 "Run extension without sandbox"，或用 http://localhost:8000/ 提供）');
  }

  // ---------- 可配置项 ----------
  // WASM / ESM 依赖的地址。留空字符串表示用与扩展同目录的相对路径。
  // 如果扩展是通过 http://localhost:8000/ 加载的，相对路径就能正确解析。
  var WLLAMA_ESM_URL = './wllama-esm.js';
  // wllama 需要 wasm 路径配置；用 jsdmirror 国内镜像兜底，保证跨 origin 也能加载。
  var WASM_CDN = 'https://cdn.jsdmirror.com/npm/@wllama/wllama@4.0.0/esm/wasm/wllama.wasm';
  var LOCAL_WASM_URL = './wllama.wasm';

  // 默认用本地模型文件（随骨架下载到同目录），避免 hf-mirror 的多连接下载触发 429 限流。
  // 也可在积木里传入任意 GGUF 的远程 URL 换模型。
  var DEFAULT_MODEL_URL = './Qwen3-0.6B-Q4_K_M.gguf';
  var REMOTE_FALLBACK_URL = 'https://hf-mirror.com/lmstudio-community/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf';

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

  // 动态 import ESM 模块（无沙盒扩展运行在主窗口的 <script> 中，可用动态 import）
  function getWllama() {
    if (wllama) return Promise.resolve(wllama);
    if (initPromise) return initPromise;
    initPromise = (async function () {
      setStatus('正在加载推理引擎…');
      try {
        var mod;
        try {
          mod = await import(/* @vite-ignore */ WLLAMA_ESM_URL);
        } catch (e) {
          // 相对路径失败时退回 CDN（同样为国内镜像）
          mod = await import(/* @vite-ignore */ 'https://cdn.jsdmirror.com/npm/@wllama/wllama@4.0.0/esm/index.js');
        }
        var Wllama = mod.Wllama;
        // 优先本地 wasm，配置里同时给出 CDN 作为 URL 构造依据
        var paths = { default: LOCAL_WASM_URL };

        // 探测本地 wasm 是否可用，不可用则切 CDN
        try {
          var res = await fetch(LOCAL_WASM_URL, { method: 'HEAD' });
          if (!res.ok) paths.default = WASM_CDN;
        } catch (e) {
          paths.default = WASM_CDN;
        }

        wllama = new Wllama(paths);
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

        // 本地模型文件：若探测到就直读，不经过网络、不触发限流。
        var useLocal = false;
        if (url.charAt(0) === '.') {
          try {
            var head = await fetch(url, { method: 'HEAD' });
            var len = head.headers.get('content-length');
            useLocal = head.ok && (!len || Number(len) > 1000000);
          } catch (e) { useLocal = false; }
        }
        if (!useLocal && url === DEFAULT_MODEL_URL) {
          // 本地文件缺失时退回远程镜像兜底（单连接，避免并发触发 429）
          url = REMOTE_FALLBACK_URL;
        }

        setStatus(useLocal ? '正在读取本地模型…' : '正在从镜像下载模型…');
        var loadOpts = {
          connections: 1, // 关键：限制为单连接，避免 hf-mirror 多连接分段触发 429
          progressCallback: function (opts) {
            if (opts.total > 0) {
              progress = Math.round((opts.loaded / opts.total) * 100);
            }
            setStatus((useLocal ? '读取本地模型 ' : '下载模型 ') + progress + '%');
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
