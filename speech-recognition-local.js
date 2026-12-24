/*
 * 本地语音识别扩展 for TurboWarp —— Vosk 离线中文识别（打包专用轻量版）
 *
 * 与浏览器原生 SpeechRecognition 的区别：
 *   原生版走 Google 服务，国内报 network 不可用；本版用 Vosk WASM 在本地识别，
 *   不联网、中文可用，首次需加载 ~42MB 模型（model.tar.gz）。
 *
 * 【依赖文件】同目录 asr/ 下需有：
 *   vosk.js（5.6MB，UMD 运行时，内嵌 Worker/WASM）
 *   model.tar.gz（约 42MB，vosk-model-small-cn-0.22 中文小模型）
 *   recognizer-processor.js（AudioWorklet 处理器）
 *   默认从当前页面同目录 ./asr/ 加载；也可用「加载本地语音识别模型 [URL]」指定模型地址。
 *
 * 【必须无沙盒】需要 AudioWorklet / MessageChannel / getUserMedia。
 * 【必须 http(s)】file:// 下 Worker 与麦克风受限，请用 start-server.bat 或 GitHub Pages。
 * 【用户手势】麦克风需用户点击触发，请在"按钮被点击"事件里调用「开始语音监听」或「听一句话」。
 */

(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('本地语音识别扩展必须无沙盒运行');
  }

  // ---------- 可配置项 ----------
  var RUNTIME_URL = './asr/vosk.js';
  var PROCESSOR_URL = './asr/recognizer-processor.js';
  var DEFAULT_MODEL_URL = './asr/model.tar.gz';
  var SAMPLE_RATE = 48000;

  // ---------- 内部状态 ----------
  var model = null;
  var modelPromise = null;
  var modelUrl = DEFAULT_MODEL_URL;
  var recognizer = null;
  var audioContext = null;
  var mediaStream = null;
  var source = null;
  var processor = null;
  var workletLoaded = false;
  var listening = false;
  var starting = false;
  var finalText = '';
  var interimText = '';
  var lastResult = '';
  var status = '未加载';
  var lastError = '';
  var resourceBase = '';      // 用户可手动设置的资源根目录（含 asr/ 子目录），如 http://localhost:8000/

  function setStatus(s) { status = s; }
  function safeString(v) {
    if (v === null || v === undefined) return '';
    return String(v);
  }
  // 扩展自身脚本地址（同步捕获，异步后 document.currentScript 会失效）
  // 打包产物里扩展是内联脚本，回退到页面 location.href（产物与 asr/ 同目录）。
  var EXT_BASE = (function () {
    try {
      var s = typeof document !== 'undefined' ? document.currentScript : null;
      if (s && s.src && /^https?:/.test(s.src)) return s.src;
    } catch (e) {}
    return typeof location !== 'undefined' ? location.href : 'http://localhost/';
  })();

  // 把相对路径解析为可加载的绝对 URL。
  // TurboWarp 编辑器可能运行在 tw-editor:// 虚拟协议下（导致 ./asr/vosk.js 解析成
  // 无效的 tw-editor://.../asr/vosk.js），此时自动回退到 http://localhost:8000/。
  // 也可用「设置资源根目录」积木手动指定（如 GitHub Pages 地址）。
  function baseForAssets() {
    if (resourceBase) return resourceBase;
    if (/^https?:/i.test(EXT_BASE)) return EXT_BASE;
    return 'http://localhost:8000/';
  }
  function absUrl(u) {
    if (/^https?:/i.test(u)) return u;
    try { return new URL(u, baseForAssets()).href; }
    catch (e) { return u; }
  }

  // 动态注入 UMD 脚本（vosk.js 挂到 globalThis.Vosk）
  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      if (typeof document === 'undefined') { reject(new Error('无 DOM 环境')); return; }
      if (typeof globalThis.Vosk !== 'undefined') { resolve(); return; }
      var s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = function () {
        if (typeof globalThis.Vosk !== 'undefined') resolve();
        else reject(new Error('Vosk 运行时加载后未导出 Vosk 对象'));
      };
      s.onerror = function () {
        reject(new Error('无法加载 Vosk 运行时：' + url + '（请确认 start-server.bat 已启动，或用「设置资源根目录」积木指定 asr/ 所在网址）'));
      };
      document.head.appendChild(s);
    });
  }

  // 解析模型地址：优先单文件；若默认地址不可用（如 GitHub 网页上传限 25MB，
  // 只能传分卷），自动 fetch .001 + .002 合并成 Blob URL 再交给 Vosk。
  async function resolveModelUrl() {
    var direct = absUrl(modelUrl);
    try {
      var head = await fetch(direct, { method: 'HEAD' });
      if (head.ok) return direct;
    } catch (e) {}
    if (modelUrl === DEFAULT_MODEL_URL) {
      var base = absUrl(DEFAULT_MODEL_URL);
      try {
        setStatus('正在合并分卷模型（.001 + .002）…');
        var rs = await Promise.all([fetch(base + '.001'), fetch(base + '.002')]);
        if (!rs[0].ok || !rs[1].ok) throw new Error('分卷 HTTP 错误');
        var bs = await Promise.all([rs[0].blob(), rs[1].blob()]);
        var merged = new Blob([bs[0], bs[1]], { type: 'application/gzip' });
        setStatus('分卷合并完成，正在载入模型…');
        return URL.createObjectURL(merged);
      } catch (e) {
        console.warn('[Vosk ASR] 分卷合并失败，将尝试原地址:', e);
      }
    }
    return direct;
  }

  async function ensureModel() {
    if (model) return model;
    if (modelPromise) return modelPromise;
    modelPromise = (async function () {
      setStatus('正在加载 Vosk 运行时…');
      await loadScript(absUrl(RUNTIME_URL));
      setStatus('正在加载中文语音识别模型（首次约 42MB）…');
      var url = await resolveModelUrl();
      model = await globalThis.Vosk.createModel(url);
      setStatus('识别模型已就绪');
      return model;
    })().catch(function (e) {
      lastError = String(e && e.message || e);
      setStatus('模型加载失败：' + lastError);
      modelPromise = null;
      throw e;
    });
    return modelPromise;
  }

  async function startListening() {
    if (listening || starting) return;
    starting = true;
    try {
      if (typeof location !== 'undefined' && location.protocol === 'file:') {
        setStatus('双击 HTML（file://）不能麦克风识别，请用 http 打开');
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('此浏览器不支持麦克风采集（需 https 或 localhost）');
        return;
      }
      var m = await ensureModel();
      var channel = new MessageChannel();
      recognizer = new m.KaldiRecognizer(SAMPLE_RATE);
      recognizer.setWords(true);
      m.registerPort(channel.port1);
      recognizer.on('result', function (message) {
        var t = message && message.result && message.result.text;
        if (t && t.trim()) {
          t = t.trim();
          finalText = finalText ? (finalText + '\n' + t) : t;
          lastResult = t;
          interimText = '';
        }
      });
      recognizer.on('partialresult', function (message) {
        interimText = (message && message.result && message.result.partial) || '';
      });

      setStatus('正在请求麦克风…');
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1, sampleRate: SAMPLE_RATE }
      });
      if (!audioContext) {
        audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
      }
      if (audioContext.state === 'suspended') await audioContext.resume();
      if (!workletLoaded) {
        await audioContext.audioWorklet.addModule(absUrl(PROCESSOR_URL));
        workletLoaded = true;
      }
      source = audioContext.createMediaStreamSource(mediaStream);
      processor = new AudioWorkletNode(audioContext, 'recognizer-processor', {
        channelCount: 1, numberOfInputs: 1, numberOfOutputs: 1
      });
      processor.port.postMessage({ action: 'init', recognizerId: recognizer.id }, [channel.port2]);
      processor.connect(audioContext.destination);
      source.connect(processor);
      listening = true;
      setStatus('正在识别中…');
    } catch (e) {
      lastError = String(e && e.message || e);
      setStatus('启动识别失败：' + lastError);
      console.error('[Vosk ASR]', e);
    } finally {
      starting = false;
    }
  }

  function stopListening() {
    if (mediaStream) {
      try { mediaStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      mediaStream = null;
    }
    if (source) { try { source.disconnect(); } catch (e) {} source = null; }
    if (processor) { try { processor.disconnect(); } catch (e) {} processor = null; }
    if (audioContext) { try { audioContext.suspend(); } catch (e) {} }
    recognizer = null;
    listening = false;
    setStatus('已停止监听');
  }

  class LocalSpeechRecognition {
    getInfo() {
      return {
        id: 'localasr',
        name: '本地语音识别（Vosk）',
        color1: '#2E9E8F',
        color2: '#238075',
        color3: '#166057',
        blocks: [
          {
            opcode: 'setResourceBase',
            blockType: Scratch.BlockType.COMMAND,
            text: '设置资源根目录 [URL]（含 asr/ 的网址）',
            arguments: { URL: { type: Scratch.ArgumentType.STRING, defaultValue: 'http://localhost:8000/' } }
          },
          {
            opcode: 'loadModel',
            blockType: Scratch.BlockType.COMMAND,
            text: '加载本地识别模型 [URL]（默认 42MB）',
            arguments: { URL: { type: Scratch.ArgumentType.STRING, defaultValue: DEFAULT_MODEL_URL } }
          },
          {
            opcode: 'start',
            blockType: Scratch.BlockType.COMMAND,
            text: '开始语音监听'
          },
          {
            opcode: 'stop',
            blockType: Scratch.BlockType.COMMAND,
            text: '停止语音监听'
          },
          {
            opcode: 'listenOnce',
            blockType: Scratch.BlockType.REPORTER,
            text: '听一句话（等到说完）'
          },
          {
            opcode: 'result',
            blockType: Scratch.BlockType.REPORTER,
            text: '识别结果'
          },
          {
            opcode: 'interim',
            blockType: Scratch.BlockType.REPORTER,
            text: '实时文字'
          },
          {
            opcode: 'isListening',
            blockType: Scratch.BlockType.BOOLEAN,
            text: '正在监听？'
          },
          {
            opcode: 'modelReady',
            blockType: Scratch.BlockType.BOOLEAN,
            text: '识别模型已就绪？'
          },
          {
            opcode: 'status',
            blockType: Scratch.BlockType.REPORTER,
            text: '识别状态'
          },
          {
            opcode: 'clear',
            blockType: Scratch.BlockType.COMMAND,
            text: '清空识别结果'
          }
        ]
      };
    }

    setResourceBase(args) {
      var u = safeString(args.URL).trim();
      if (u && !/^https?:/i.test(u)) u = 'http://' + u;
      resourceBase = u;
      // 换资源目录后旧运行时/模型失效，重置以便重新加载
      if (listening) stopListening();
      model = null;
      modelPromise = null;
      workletLoaded = false;
      setStatus(u ? '资源根目录：' + u : '资源根目录已重置为自动');
    }

    async loadModel(args) {
      var u = safeString(args.URL).trim() || DEFAULT_MODEL_URL;
      // 换模型时先卸载旧的
      if (listening) stopListening();
      model = null;
      modelPromise = null;
      modelUrl = u;
      try { await ensureModel(); }
      catch (e) { setStatus('模型加载失败：' + String(e && e.message || e)); }
    }

    async start() { await startListening(); }
    stop() { stopListening(); }

    // 启动监听并等待一句完整结果（最多 15 秒），适合直接串进「问 AI」
    async listenOnce() {
      lastResult = '';
      if (!listening) await startListening();
      if (!listening) return '（无法启动监听：' + status + '）';
      return await new Promise(function (resolve) {
        var t0 = Date.now();
        var timer = setInterval(function () {
          if (lastResult) {
            clearInterval(timer);
            var r = lastResult;
            lastResult = '';
            resolve(r);
          } else if (!listening || Date.now() - t0 > 15000) {
            clearInterval(timer);
            resolve('（没听清，请再说一次）');
          }
        }, 100);
      });
    }

    result() { return finalText; }
    interim() { return interimText; }
    isListening() { return listening; }
    modelReady() { return !!model; }
    status() { return status; }
    clear() { finalText = ''; interimText = ''; lastResult = ''; setStatus('识别结果已清空'); }
  }

  Scratch.extensions.register(new LocalSpeechRecognition());
})(Scratch);
