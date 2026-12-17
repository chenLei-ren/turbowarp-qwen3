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

  // 模型默认从【魔搭 ModelScope 国内镜像】下载（Qwen3-0.6B Q4_K_M，约 462MB）。
  // 为什么不用 hf-mirror：它对大文件下载限流严格（HTTP 429），多次测试后必被封。
  // 魔搭走国内 CDN（cdn-lfs-cn-*.modelscope.cn），不限流、支持 Range、CORS 为 *，更稳。
  // 直链会 302 到带签名/时效的 CDN 地址，浏览器自动跟随。
  // 用 resolve 直链形式（/models/.../resolve/master/...），不走 /api/v1 端点——
  // 后者是魔搭匿名 API，有频率限制（429），resolve 直链无此限制。
  var DEFAULT_MODEL_URL = 'https://modelscope.cn/models/lmstudio-community/Qwen3-0.6B-GGUF/resolve/master/Qwen3-0.6B-Q4_K_M.gguf';

  // ---------- 内部状态 ----------
  var wllama = null;          // Wllama 实例
  var initPromise = null;     // 避免重复初始化
  var messages = [];          // 对话上下文 [{role, content}]
  var status = '未加载';
  var progress = 0;           // 0-100
  var lastError = '';
  var enableThinking = false; // Qwen3 思考模式：默认关闭（语音助手场景下思考会拖慢并污染朗读）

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
        menus: {
          thinkingMode: {
            acceptReporters: true,
            items: [
              { text: '开启（回答更完整，但更慢）', value: 'on' },
              { text: '关闭（更快，适合朗读）', value: 'off' }
            ]
          }
        },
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
            opcode: 'setThinking',
            blockType: Scratch.BlockType.COMMAND,
            text: '设置思考模式 [MODE]',
            arguments: {
              MODE: {
                type: Scratch.ArgumentType.STRING,
                defaultValue: 'off',
                menu: 'thinkingMode'
              }
            }
          },
          {
            opcode: 'isThinking',
            blockType: Scratch.BlockType.BOOLEAN,
            text: '思考模式已开启？'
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
            opcode: 'speak',
            blockType: Scratch.BlockType.COMMAND,
            text: '朗读 [TEXT]（浏览器语音，等读完）',
            arguments: {
              TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: '你好，我是你的语音助手' }
            }
          },
          {
            opcode: 'askAndSpeak',
            blockType: Scratch.BlockType.REPORTER,
            text: '问 AI 并朗读 [TEXT]',
            arguments: {
              TEXT: { type: Scratch.ArgumentType.STRING, defaultValue: '用一句话介绍你自己' }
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
      // file://（双击 HTML）下 wllama 的内部 Worker 无法初始化（浏览器 opaque origin 硬限制），
      // 会永久卡在"载入引擎"。提前检测并给出明确指引，避免用户无谓等待。
      if (typeof location !== 'undefined' && location.protocol === 'file:') {
        lastError = '双击打开的 HTML（file://）无法运行本地模型引擎';
        setStatus('请用「一键启动.bat」打开，不要双击 HTML');
        console.error('[Qwen3 Local] file:// protocol is not supported by wllama Worker; run via http://localhost instead.');
        return;
      }
      try {
        var engine = await getWllama();
        if (engine.isModelLoaded()) {
          setStatus('模型已加载');
          return;
        }
        progress = 0;
        messages = [];

        // 关键：不用 wllama 的 loadModelFromUrl。
        // 原因：它内部会把 URL 里的 /resolve/ 改成 /raw/（getHFFileSHA256），而魔搭 /raw/
        // 端点没有 CORS 头；且它下载时强依赖 OPFS（file:// 下被禁）→ 双重失败。
        // 正解：自己 fetch 带 CORS 的 resolve 直链到内存 Blob，再交给 loadModel([blob])，
        // 彻底绕开 wllama 的下载器与 OPFS。缺点：无法跨会话缓存，每次运行需重新下载。
        setStatus('正在下载模型…');
        var res = await fetch(url, { headers: { 'Accept-Encoding': 'identity' } });
        if (!res.ok) throw new Error('模型下载失败 HTTP ' + res.status);
        var total = Number(res.headers.get('content-length') || 0);
        var reader = res.body && res.body.getReader ? res.body.getReader() : null;
        var blob;
        if (reader) {
          var parts = [];
          var loaded = 0;
          while (true) {
            var chunk = await reader.read();
            if (chunk.done) break;
            if (chunk.value) { parts.push(chunk.value); loaded += chunk.value.byteLength; }
            if (total > 0) progress = Math.min(99, Math.round(loaded / total * 100));
            setStatus('下载模型 ' + progress + '%');
          }
          blob = new Blob(parts, { type: 'application/octet-stream' });
        } else {
          var ab = await res.arrayBuffer();
          blob = new Blob([ab], { type: 'application/octet-stream' });
        }
        // 校验 GGUF 魔数，防止下载到错误页（如限流/登录页）
        var head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
        if (head[0] !== 0x47 || head[1] !== 0x47 || head[2] !== 0x55 || head[3] !== 0x46) {
          throw new Error('下载内容不是有效的 GGUF 文件（可能被限流或跳转）');
        }
        setStatus('模型下载完成，正在载入引擎…');
        await engine.loadModel([blob]);
        blob = null; // 允许 GC 回收这份内存副本，模型已进入 wasm 堆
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
          top_k: 40,
          // 思考模式由「设置思考模式」积木控制；关闭可避免思考 token 挤占额度并污染朗读
          chat_template_kwargs: { enable_thinking: enableThinking }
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
          stream: true,
          chat_template_kwargs: { enable_thinking: enableThinking }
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

    // 浏览器内置语音合成（嘴巴）。返回 Promise，Scratch 会等朗读结束再继续。
    speak(args) {
      var text = safeString(args.TEXT);
      try {
        if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') {
          setStatus('此浏览器不支持语音合成');
          return Promise.resolve();
        }
        speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 1;
        u.pitch = 1;
        // 尽量挑一个中文音色；没有就用浏览器默认
        var voices = speechSynthesis.getVoices() || [];
        var zh = null;
        for (var i = 0; i < voices.length; i++) {
          if (/^zh|^cmn/i.test(voices[i].lang)) { zh = voices[i]; break; }
        }
        if (zh) u.voice = zh;
        return new Promise(function (resolve) {
          u.onend = resolve;
          u.onerror = resolve;
          // 有些浏览器首句 voices 未加载完，兜底超时避免卡死
          var done = false;
          var finish = function () { if (!done) { done = true; resolve(); } };
          u.onend = finish;
          u.onerror = finish;
          setTimeout(finish, Math.max(3000, text.length * 300));
          try { speechSynthesis.speak(u); } catch (e) { finish(); }
        });
      } catch (e) {
        setStatus('朗读失败：' + String(e && e.message || e));
        return Promise.resolve();
      }
    }

    // 问 AI 并直接朗读答案，语音助手的核心积木
    async askAndSpeak(args) {
      var answer = await this.ask(args);
      if (answer && answer.charAt(0) !== '（') {
        await this.speak({ TEXT: answer });
      }
      return answer;
    }

    isLoaded() { return isLoaded(); }
    getStatus() { return status; }
    getProgress() { return progress; }
    setThinking(args) {
      var m = safeString(args.MODE).trim().toLowerCase();
      enableThinking = (m === 'on' || m === 'true' || m === '1' || m === '开启');
      setStatus('思考模式已' + (enableThinking ? '开启' : '关闭'));
    }
    isThinking() { return enableThinking; }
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
