// Zero-dependency Web Audio voiceover loader, peak waveform drawer, and clock sync.

export class AudioSync {
  constructor(waveformCanvas) {
    this.canvas = waveformCanvas;
    this.ctx = waveformCanvas.getContext("2d");
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.audioUrl = null;
    this.buffer = null;
    this.peaks = null;
    this.fileName = "";
    this.sceneDuration = 5;
  }

  get loaded() {
    return Boolean(this.audioUrl);
  }

  get duration() {
    return this.buffer ? this.buffer.duration : this.audio.duration || 0;
  }

  async loadFile(file) {
    this.clear();
    this.fileName = file.name;
    this.audioUrl = URL.createObjectURL(file);
    this.audio.src = this.audioUrl;

    try {
      const arrayBuf = await file.arrayBuffer();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ac = new AudioCtx();
        this.buffer = await ac.decodeAudioData(arrayBuf.slice(0));
        this.peaks = computePeaks(this.buffer, 320);
        ac.close().catch(() => {});
      }
    } catch {
      // Waveform is optional; audio playback still works via HTMLAudioElement.
      this.peaks = null;
    }

    this.draw(this.sceneDuration);
    return { name: this.fileName, duration: this.duration };
  }

  clear() {
    this.audio.pause();
    if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
    this.audioUrl = null;
    this.audio.src = "";
    this.buffer = null;
    this.peaks = null;
    this.fileName = "";
    this.draw(this.sceneDuration);
  }

  play(timeSec, speed = 1) {
    if (!this.loaded) return;
    this.audio.playbackRate = speed;
    if (timeSec < this.duration) {
      if (Math.abs(this.audio.currentTime - timeSec) > 0.08) {
        this.audio.currentTime = Math.max(0, timeSec);
      }
      this.audio.play().catch(() => {});
    }
  }

  pause() {
    if (!this.loaded) return;
    this.audio.pause();
  }

  seek(timeSec) {
    if (!this.loaded) return;
    const clamped = Math.max(0, Math.min(this.duration || timeSec, timeSec));
    if (Number.isFinite(clamped)) this.audio.currentTime = clamped;
  }

  setRate(speed) {
    if (!this.loaded) return;
    this.audio.playbackRate = speed;
  }

  draw(sceneDuration) {
    this.sceneDuration = Math.max(0.01, sceneDuration || 1);
    const w = this.canvas.clientWidth || 300;
    const h = this.canvas.clientHeight || 20;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!this.peaks || !this.buffer) return;

    const mid = h * 0.5;
    const audioDur = this.buffer.duration || this.sceneDuration;
    const bars = this.peaks.length;
    ctx.fillStyle = "rgba(56, 189, 248, 0.32)";

    for (let i = 0; i < bars; i++) {
      const peakTime = (i / bars) * audioDur;
      if (peakTime > this.sceneDuration) break;
      const x = (peakTime / this.sceneDuration) * w;
      const barW = Math.max(1, (audioDur / this.sceneDuration / bars) * w * 0.78);
      const amp = Math.max(1.5, this.peaks[i] * (h - 2));
      ctx.fillRect(x, mid - amp * 0.5, barW, amp);
    }
  }
}

function computePeaks(audioBuffer, buckets) {
  const ch = audioBuffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / buckets));
  const peaks = new Float32Array(buckets);
  let maxPeak = 0.001;
  for (let i = 0; i < buckets; i++) {
    const start = i * step;
    const end = Math.min(ch.length, start + step);
    let m = 0;
    for (let j = start; j < end; j++) {
      const v = Math.abs(ch[j]);
      if (v > m) m = v;
    }
    peaks[i] = m;
    if (m > maxPeak) maxPeak = m;
  }
  for (let i = 0; i < buckets; i++) peaks[i] /= maxPeak;
  return peaks;
}
