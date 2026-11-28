export type SoundEffect =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'checkmate'
  | 'promote'
  | 'brilliant'
  | 'blunder'
  | 'success';

class SoundSynthesizer {
  private ctx: AudioContext | null = null;
  private muted = false;

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    gainPeak: number,
    delaySec = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  }

  private playWoodTap(pitch = 190, gainPeak = 0.22, delaySec = 0) {
    const ctx = this.getContext();
    if (!ctx) return;
    // Short filtered triangle + noise-like snap for wooden chess piece feel
    this.playTone(pitch, pitch * 0.45, 0.055, 'triangle', gainPeak, delaySec);
    this.playTone(pitch * 2.6, pitch * 0.8, 0.025, 'sine', gainPeak * 0.45, delaySec);
  }

  play(effect: SoundEffect) {
    if (this.muted) return;
    switch (effect) {
      case 'move':
        this.playWoodTap(210, 0.22);
        break;
      case 'capture':
        this.playWoodTap(310, 0.26);
        this.playTone(135, 75, 0.075, 'sawtooth', 0.09, 0.008);
        break;
      case 'castle':
        this.playWoodTap(200, 0.2, 0);
        this.playWoodTap(240, 0.2, 0.07);
        break;
      case 'promote':
        this.playTone(440, 660, 0.12, 'triangle', 0.16, 0);
        this.playTone(660, 880, 0.14, 'sine', 0.14, 0.06);
        break;
      case 'check':
        this.playWoodTap(250, 0.2, 0);
        this.playTone(680, 520, 0.16, 'triangle', 0.14, 0.015);
        break;
      case 'checkmate':
        this.playWoodTap(220, 0.22, 0);
        this.playTone(523.25, 523.25, 0.16, 'triangle', 0.14, 0.04);
        this.playTone(659.25, 659.25, 0.16, 'triangle', 0.14, 0.12);
        this.playTone(783.99, 783.99, 0.28, 'triangle', 0.16, 0.2);
        break;
      case 'brilliant':
        this.playTone(587.33, 880, 0.14, 'sine', 0.14, 0);
        this.playTone(880, 1174.66, 0.22, 'sine', 0.12, 0.07);
        break;
      case 'blunder':
        this.playWoodTap(160, 0.2, 0);
        this.playTone(195, 130, 0.22, 'triangle', 0.11, 0.03);
        break;
      case 'success':
        this.playTone(523.25, 523.25, 0.1, 'sine', 0.13, 0);
        this.playTone(659.25, 659.25, 0.14, 'sine', 0.15, 0.08);
        break;
    }
  }
}

export const soundEngine = new SoundSynthesizer();

export function soundForSan(san: string, isCapture: boolean, isCastle: boolean): SoundEffect {
  if (san.endsWith('#')) return 'checkmate';
  if (san.endsWith('+')) return 'check';
  if (san.includes('=')) return 'promote';
  if (isCastle) return 'castle';
  if (isCapture) return 'capture';
  return 'move';
}
