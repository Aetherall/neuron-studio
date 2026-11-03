class SpaceAudio {
  constructor() {
    try {
      this.enabled = localStorage.getItem("neuron-noir-sound") !== "off";
    } catch {
      this.enabled = true;
    }
    this.context = null;
    this.lastTone = 0;
    this.lastHover = 0;
  }

  async unlock() {
    if (!this.enabled || document.hidden) return;
    try {
      if (!this.context) this.setup();
      if (this.context?.state === "suspended") await this.context.resume();
    } catch {}
  }

  setup() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const context = (this.context = new AudioContext());
    this.master = context.createGain();
    this.master.gain.value = 0.24;
    this.master.connect(context.destination);
  }

  toggle() {
    this.enabled = !this.enabled;
    try {
      localStorage.setItem("neuron-noir-sound", this.enabled ? "on" : "off");
    } catch {}
    if (this.enabled) this.unlock();
    else if (this.context) this.context.suspend().catch(() => {});
    return this.enabled;
  }

  tone(frequency, volume = 0.1, duration = 0.16, delay = 0, waveform = "sine") {
    if (!this.enabled || this.context?.state !== "running" || document.hidden) return;
    const context = this.context;
    const startTime = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, startTime);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.98, startTime + duration);
    envelope.gain.setValueAtTime(0, startTime);
    envelope.gain.linearRampToValueAtTime(volume, startTime + 0.008);
    envelope.gain.exponentialRampToValueAtTime(1e-4, startTime + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(startTime);
    oscillator.stop(startTime + duration + 0.03);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  hover(intervention) {
    const now = performance.now();
    if (now - this.lastHover < 120) return;
    this.lastHover = now;
    const scale = [0, 2, 4, 7, 9];
    this.tone(440 * 2 ** (scale[(intervention.layer + intervention.neuron) % 5] / 12), 0.025, 0.09);
  }

  select(intervention) {
    const frequency = 220 * 2 ** ([0, 2, 4, 7, 9][intervention.layer % 5] / 12);
    this.tone(frequency, 0.13, 0.35);
    this.tone(frequency * 2, 0.07, 0.42, 0.045);
    this.tone(80, 0.1, 0.12);
  }

  dose(value) {
    const now = performance.now();
    if (now - this.lastTone < 45) return;
    this.lastTone = now;
    this.tone(260 * 2 ** ((value + 3) / 6), 0.07, 0.055);
  }

  click() {
    this.tone(520, 0.055, 0.075);
  }

  reset() {
    this.tone(440, 0.08, 0.25);
    this.tone(220, 0.09, 0.35, 0.08);
  }

  layer(direction) {
    this.tone(direction > 0 ? 330 : 262, 0.07, 0.16);
  }

  pause() {
    this.context?.suspend().catch(() => {});
  }

  destroy() {
    this.context?.close().catch(() => {});
  }
}

export { SpaceAudio };
