/* AudioWorklet 处理器：采集麦克风 PCM，转成 Int16 送给 Vosk 识别 Worker
 * 配合 asr/vosk.js 使用（MessageChannel 协议）。
 */
class RecognizerAudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    this._recognizerId = null;
    this._recognizerPort = null;
    this.port.onmessage = this._processMessage.bind(this);
  }

  _processMessage(event) {
    if (event.data && event.data.action === 'init') {
      this._recognizerId = event.data.recognizerId;
      this._recognizerPort = event.ports[0];
    }
  }

  process(inputs) {
    const data = inputs[0] && inputs[0][0];
    if (this._recognizerPort && data) {
      // 与 gitee browser-asr 示例保持一致：Float32 [-1,1] → ±32768 缩放
      const audioArray = data.map((value) => value * 0x8000);
      this._recognizerPort.postMessage({
        action: 'audioChunk',
        data: audioArray,
        recognizerId: this._recognizerId,
        sampleRate: sampleRate
      }, [audioArray.buffer]);
    }
    return true;
  }
}

registerProcessor('recognizer-processor', RecognizerAudioProcessor);
