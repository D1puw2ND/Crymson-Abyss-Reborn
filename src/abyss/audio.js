export class AudioManager {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicVol = 0.35;
    this.sfxVol = 0.6;
    this.lastPlayed = new Map();
    this.bgmTimer = null;
    this.bgmMode = "menu";
    this.bgmStep = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx?.state === "suspended") this.ctx.resume().catch(() => {});
  }

  setMuted(m) {
    this.muted = !!m;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playTone(freq, dur, type = "square", gain = 0.12, slide = 0, key = "") {
    if (this.muted || !this.ctx || this.sfxVol <= 0.01) return;
    const now = performance.now();
    if (key && now - (this.lastPlayed.get(key) || 0) < 55) return;
    if (key) this.lastPlayed.set(key, now);
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freq), t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    const vol = gain * this.sfxVol;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur);
  }

  playSlash(heavy = false) {
    this.playTone(heavy ? 180 : 320, heavy ? 0.14 : 0.08, "sawtooth", 0.11, heavy ? -110 : -180, "slash");
  }
  playHit(crit = false) {
    this.playTone(crit ? 520 : 210, crit ? 0.14 : 0.09, crit ? "triangle" : "square", crit ? 0.16 : 0.11, -120, "hit");
  }
  playDash() {
    this.playTone(420, 0.09, "sine", 0.09, -240, "dash");
  }
  playJump() {
    this.playTone(240, 0.09, "triangle", 0.09, 180, "jump");
  }
  playSkill(big = false) {
    this.playTone(big ? 140 : 360, big ? 0.35 : 0.16, "sawtooth", big ? 0.18 : 0.13, big ? -70 : 120, "skill");
  }
  playExplosion() {
    this.playTone(95, 0.32, "sawtooth", 0.2, -55, "boom");
  }
  playHurt() {
    this.playTone(140, 0.16, "square", 0.15, -70, "hurt");
  }
  playDeath() {
    this.playTone(190, 0.22, "sawtooth", 0.13, -120, "death");
  }
  playLevelUp() {
    this.playTone(440, 0.12, "triangle", 0.13, 220, "lvl");
    setTimeout(() => this.playTone(660, 0.18, "triangle", 0.13, 220), 90);
  }
  playUi() {
    this.playTone(540, 0.05, "triangle", 0.07, 80, "ui");
  }

  startBgm(mode = "combat") {
    this.bgmMode = mode;
    if (this.bgmTimer) return;
    const notesCombat = [110, 130.8, 146.8, 130.8, 110, 98, 110, 164.8];
    const notesBoss = [98, 116.5, 130.8, 98, 146.8, 130.8, 116.5, 87.3];
    this.bgmTimer = setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== "running" || this.musicVol <= 0.01) return;
      const arr = this.bgmMode === "boss" ? notesBoss : notesCombat;
      const freq = arr[this.bgmStep++ % arr.length];
      const t0 = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = this.bgmMode === "boss" ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(freq, t0);
      const vol = 0.045 * this.musicVol;
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.35);
    }, 360);
  }

  dispose() {
    if (this.bgmTimer) clearInterval(this.bgmTimer);
    this.bgmTimer = null;
  }
}
