import { WeaponCategory } from '../types/game';

class TacticalAudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private masterVolume = 0.75;
  private sfxVolume = 0.85;
  private noiseBuffer: AudioBuffer | null = null;
  private softClipCurve: Float32Array<ArrayBuffer> | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.002;
      this.compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
      this.sfxGain.gain.value = this.sfxVolume;

      // Procedural outdoor tactical acoustic tail (early reflections + air decay)
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.createOutdoorImpulse(this.ctx, 1.35);
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = 0.34;

      this.sfxGain.connect(this.compressor);
      this.sfxGain.connect(this.reverbNode);
      this.reverbNode.connect(this.reverbGain);
      this.reverbGain.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.softClipCurve = this.createSaturationCurve(2.8);
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setVolumes(master: number, sfx: number): void {
    this.masterVolume = master;
    this.sfxVolume = sfx;
    if (this.masterGain) this.masterGain.gain.value = master;
    if (this.sfxGain) this.sfxGain.gain.value = sfx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.8);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // White + slight pink-weighted noise for fuller gunpowder body
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.96 * b0 + white * 0.08;
      b1 = 0.72 * b1 + white * 0.25;
      data[i] = Math.max(-1, Math.min(1, white * 0.65 + b0 * 0.5 + b1 * 0.35));
    }
    return buffer;
  }

  private createOutdoorImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Fast slap-back reflections in first 120ms then smooth outdoor air tail
        const earlyBump = i > ctx.sampleRate * 0.03 && i < ctx.sampleRate * 0.09 ? 1.35 : 1;
        const decay = Math.pow(1 - t, 3.2) * earlyBump;
        data[i] = (Math.random() * 2 - 1) * decay * 0.35;
      }
    }
    return buffer;
  }

  private createSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
    const samples = 256;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((1 + drive) * x) / (1 + drive * Math.abs(x));
    }
    return curve;
  }

  public playWeaponFire(
    category: WeaponCategory,
    silenced = false,
    isPlasma = false,
    weaponId?: string
  ): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const pitchJitter = 0.96 + Math.random() * 0.08;

    if (isPlasma) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.18);
      gain.gain.setValueAtTime(0.32, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.21);
      return;
    }

    if (weaponId === 'balestra_tat') {
      // Crisp compound crossbow bowstring release + carbon bolt whoosh
      const twangOsc = this.ctx.createOscillator();
      const twangGain = this.ctx.createGain();
      twangOsc.type = 'triangle';
      twangOsc.frequency.setValueAtTime(340 * pitchJitter, now);
      twangOsc.frequency.exponentialRampToValueAtTime(92, now + 0.14);
      twangGain.gain.setValueAtTime(0.32, now);
      twangGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      twangOsc.connect(twangGain);
      twangGain.connect(this.sfxGain);
      twangOsc.start(now);
      twangOsc.stop(now + 0.17);

      const whoosh = this.ctx.createBufferSource();
      whoosh.buffer = this.noiseBuffer;
      const whooshFilter = this.ctx.createBiquadFilter();
      whooshFilter.type = 'bandpass';
      whooshFilter.frequency.setValueAtTime(2400, now);
      whooshFilter.frequency.exponentialRampToValueAtTime(750, now + 0.09);
      whooshFilter.Q.value = 1.6;
      const whooshGain = this.ctx.createGain();
      whooshGain.gain.setValueAtTime(0.18, now);
      whooshGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      whoosh.connect(whooshFilter);
      whooshFilter.connect(whooshGain);
      whooshGain.connect(this.sfxGain);
      whoosh.start(now);
      whoosh.stop(now + 0.11);
      return;
    }

    if (weaponId === 'rpg7_foguete') {
      // RPG-7 pressurized launch backblast & rocket motor ignition
      const whoosh = this.ctx.createBufferSource();
      whoosh.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3200, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + 0.42);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.88, now + 0.012);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
      whoosh.connect(filter);
      filter.connect(env);
      env.connect(this.sfxGain);
      whoosh.start(now);
      whoosh.stop(now + 0.46);

      const thump = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(115, now);
      thump.frequency.exponentialRampToValueAtTime(26, now + 0.22);
      thumpGain.gain.setValueAtTime(0.76, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      thump.connect(thumpGain);
      thumpGain.connect(this.sfxGain);
      thump.start(now);
      thump.stop(now + 0.25);
      return;
    }

    // Calibrated ballistic profile per category + signature weapons
    let crackDur = 0.065;
    let bodyDur = 0.21;
    let crackGain = 0.62;
    let bodyGain = 0.52;
    let crackFreq = 4800;
    let punchStartHz = 165;
    let punchEndHz = 38;
    let boltDelay = 0.032;
    let boltFreq = 2600;

    switch (category) {
      case 'pistolas':
        crackDur = weaponId === 'revolver_357' ? 0.068 : 0.048;
        bodyDur = weaponId === 'revolver_357' ? 0.2 : 0.14;
        crackGain = weaponId === 'aguia_50' || weaponId === 'revolver_357' ? 0.74 : 0.48;
        bodyGain = weaponId === 'aguia_50' || weaponId === 'revolver_357' ? 0.62 : 0.4;
        crackFreq = weaponId === 'aguia_50' || weaponId === 'revolver_357' ? 4300 : 4950;
        punchStartHz = weaponId === 'aguia_50' || weaponId === 'revolver_357' ? 142 : 210;
        punchEndHz = weaponId === 'aguia_50' || weaponId === 'revolver_357' ? 36 : 54;
        boltDelay = weaponId === 'revolver_357' ? 0.042 : 0.024;
        boltFreq = 3200;
        break;
      case 'submetralhadoras':
        crackDur = weaponId === 'ump45_tatica' ? 0.046 : 0.036;
        bodyDur = weaponId === 'ump45_tatica' ? 0.125 : 0.1;
        crackGain = weaponId === 'ump45_tatica' ? 0.5 : 0.43;
        bodyGain = weaponId === 'ump45_tatica' ? 0.44 : 0.35;
        crackFreq = weaponId === 'ump45_tatica' ? 4700 : 5500;
        punchStartHz = weaponId === 'ump45_tatica' ? 195 : 240;
        punchEndHz = weaponId === 'ump45_tatica' ? 48 : 64;
        boltDelay = weaponId === 'uzi_pro' ? 0.015 : 0.019;
        boltFreq = 3650;
        break;
      case 'rifles':
        crackDur = weaponId === 'scar_tempestade' || weaponId === 'g3_fal' ? 0.078 : 0.066;
        bodyDur = weaponId === 'scar_tempestade' || weaponId === 'g3_fal' ? 0.25 : 0.21;
        crackGain = weaponId === 'scar_tempestade' || weaponId === 'g3_fal' ? 0.69 : 0.6;
        bodyGain = weaponId === 'ak74_fantasma' || weaponId === 'g3_fal' ? 0.59 : 0.5;
        crackFreq = weaponId === 'ak74_fantasma' ? 4050 : weaponId === 'g36c_comando' ? 5200 : 4950;
        punchStartHz = weaponId === 'scar_tempestade' || weaponId === 'g3_fal' ? 138 : 168;
        punchEndHz = 36;
        boltDelay = 0.028;
        boltFreq = 2750;
        break;
      case 'snipers':
        crackDur = 0.12;
        bodyDur = 0.48;
        crackGain = weaponId === 'barrett_m82' ? 0.94 : 0.84;
        bodyGain = weaponId === 'barrett_m82' ? 0.85 : 0.72;
        crackFreq = 6200;
        punchStartHz = weaponId === 'barrett_m82' ? 105 : 122;
        punchEndHz = 24;
        boltDelay = weaponId === 'barrett_m82' ? 0.045 : 0.24;
        boltFreq = 2100;
        break;
      case 'escopetas':
        crackDur = weaponId === 'cano_duplo' ? 0.115 : 0.095;
        bodyDur = weaponId === 'cano_duplo' ? 0.4 : 0.34;
        crackGain = weaponId === 'cano_duplo' ? 0.9 : 0.84;
        bodyGain = weaponId === 'cano_duplo' ? 0.82 : 0.76;
        crackFreq = weaponId === 'origin_12' ? 3900 : 3500;
        punchStartHz = weaponId === 'cano_duplo' ? 98 : 114;
        punchEndHz = 25;
        boltDelay = weaponId === 'origin_12' || weaponId === 'spas12_impacto' ? 0.032 : 0.22;
        boltFreq = 1850;
        break;
      case 'metralhadoras':
        crackDur = 0.062;
        bodyDur = 0.19;
        crackGain = 0.62;
        bodyGain = 0.54;
        crackFreq = 4500;
        punchStartHz = 152;
        punchEndHz = 38;
        boltDelay = 0.022;
        boltFreq = 2900;
        break;
      case 'especiais':
        crackDur = 0.09;
        bodyDur = 0.34;
        crackGain = 0.66;
        bodyGain = 0.74;
        crackFreq = 2100;
        punchStartHz = 94;
        punchEndHz = 28;
        boltDelay = 0.06;
        boltFreq = 1400;
        break;
    }

    if (silenced) {
      crackGain *= 0.26;
      bodyGain *= 0.34;
      crackFreq = 1650;
      crackDur *= 0.65;
      bodyDur *= 0.58;
    }

    // Layer 0: Razor-fast high-pressure muzzle transient snap
    const snapNoise = this.ctx.createBufferSource();
    snapNoise.buffer = this.noiseBuffer;
    snapNoise.playbackRate.value = pitchJitter * 1.15;
    const snapHp = this.ctx.createBiquadFilter();
    snapHp.type = 'highpass';
    snapHp.frequency.setValueAtTime(silenced ? 1800 : 2400, now);
    const snapGain = this.ctx.createGain();
    snapGain.gain.setValueAtTime(silenced ? 0.14 : crackGain * 0.65, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + (silenced ? 0.012 : 0.022));
    snapNoise.connect(snapHp);
    snapHp.connect(snapGain);
    snapGain.connect(this.sfxGain);
    snapNoise.start(now);
    snapNoise.stop(now + 0.028);

    // Layer 1: Supersonic Muzzle Blast & Propellant Crack (with soft saturation)
    const crackNoise = this.ctx.createBufferSource();
    crackNoise.buffer = this.noiseBuffer;
    crackNoise.playbackRate.value = pitchJitter;

    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = silenced ? 'bandpass' : 'lowpass';
    crackFilter.Q.value = silenced ? 1.8 : 0.9;
    crackFilter.frequency.setValueAtTime(crackFreq * pitchJitter, now);
    crackFilter.frequency.exponentialRampToValueAtTime(silenced ? 420 : 240, now + bodyDur);

    const shaper = this.ctx.createWaveShaper();
    if (this.softClipCurve) shaper.curve = this.softClipCurve;

    const crackEnv = this.ctx.createGain();
    crackEnv.gain.setValueAtTime(0.001, now);
    crackEnv.gain.linearRampToValueAtTime(crackGain * 1.12, now + 0.0022);
    crackEnv.gain.exponentialRampToValueAtTime(crackGain * 0.3, now + crackDur);
    crackEnv.gain.exponentialRampToValueAtTime(0.001, now + bodyDur);

    crackNoise.connect(crackFilter);
    crackFilter.connect(shaper);
    shaper.connect(crackEnv);
    crackEnv.connect(this.sfxGain);
    crackNoise.start(now);
    crackNoise.stop(now + bodyDur + 0.03);

    // Layer 2: Chamber Pressure Low-End Chest Punch
    const punchOsc = this.ctx.createOscillator();
    const punchEnv = this.ctx.createGain();
    punchOsc.type = silenced ? 'sine' : 'triangle';
    punchOsc.frequency.setValueAtTime(punchStartHz * pitchJitter, now);
    punchOsc.frequency.exponentialRampToValueAtTime(punchEndHz, now + Math.min(0.18, bodyDur * 0.72));
    punchEnv.gain.setValueAtTime(bodyGain * 1.12, now);
    punchEnv.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.2, bodyDur * 0.85));
    punchOsc.connect(punchEnv);
    punchEnv.connect(this.sfxGain);
    punchOsc.start(now);
    punchOsc.stop(now + Math.min(0.22, bodyDur));

    // Layer 3: Mechanical Bolt Carrier / Slide Recoil Clack
    const boltNoise = this.ctx.createBufferSource();
    boltNoise.buffer = this.noiseBuffer;
    const boltFilter = this.ctx.createBiquadFilter();
    boltFilter.type = 'bandpass';
    boltFilter.frequency.setValueAtTime(boltFreq * pitchJitter, now + boltDelay);
    boltFilter.Q.value = 3.4;
    const boltEnv = this.ctx.createGain();
    boltEnv.gain.setValueAtTime(0.0001, now);
    boltEnv.gain.setValueAtTime(silenced ? 0.28 : 0.17, now + boltDelay);
    boltEnv.gain.exponentialRampToValueAtTime(0.001, now + boltDelay + 0.038);
    boltNoise.connect(boltFilter);
    boltFilter.connect(boltEnv);
    boltEnv.connect(this.sfxGain);
    boltNoise.start(now + boltDelay);
    boltNoise.stop(now + boltDelay + 0.048);

    // Layer 4: Acoustic Outdoor Reverb Tail (adds realistic ballistic weight)
    if (!silenced) {
      const tailDur = Math.min(0.55, bodyDur * 1.45);
      const tailStart = now + 0.022;
      const tailNoise = this.ctx.createBufferSource();
      tailNoise.buffer = this.noiseBuffer;
      tailNoise.playbackRate.value = 0.86 + Math.random() * 0.14;
      const tailFilter = this.ctx.createBiquadFilter();
      tailFilter.type = 'bandpass';
      tailFilter.frequency.setValueAtTime(1150, tailStart);
      tailFilter.frequency.exponentialRampToValueAtTime(320, tailStart + tailDur);
      tailFilter.Q.value = 0.7;
      const tailEnv = this.ctx.createGain();
      tailEnv.gain.setValueAtTime(0.001, tailStart);
      tailEnv.gain.linearRampToValueAtTime(crackGain * 0.24, tailStart + 0.014);
      tailEnv.gain.exponentialRampToValueAtTime(0.001, tailStart + tailDur);
      tailNoise.connect(tailFilter);
      tailFilter.connect(tailEnv);
      tailEnv.connect(this.sfxGain);
      tailNoise.start(tailStart);
      tailNoise.stop(tailStart + tailDur + 0.02);
    }
  }

  public playDryFire(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1950, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.022);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  public playShellCasing(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const baseFreq = 3200 + Math.random() * 900;

    const ping = (offset: number, freq: number, vol: number) => {
      if (!this.ctx || !this.sfxGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.92, now + offset + 0.04);
      gain.gain.setValueAtTime(vol, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.045);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.05);
    };

    ping(0, baseFreq, 0.035);
    ping(0.065, baseFreq * 1.07, 0.02);
  }

  public playBulletImpact(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1450 + Math.random() * 900, now);
    filter.Q.value = 1.9;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.065);
  }

  public playReload(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const mechClick = (offset: number, freq: number, dur = 0.045, vol = 0.14) => {
      if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.42, now + offset + dur);
      gain.gain.setValueAtTime(vol, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur + 0.01);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.015);

      const scrape = this.ctx.createBufferSource();
      scrape.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq * 2.2, now + offset);
      bp.Q.value = 2.6;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(vol * 0.7, now + offset);
      sg.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      scrape.connect(bp);
      bp.connect(sg);
      sg.connect(this.sfxGain);
      scrape.start(now + offset);
      scrape.stop(now + offset + dur + 0.01);
    };

    // Mag release latch -> Mag seat thud -> Bolt charging handle pull & slam
    mechClick(0.04, 620, 0.035, 0.13);
    mechClick(0.22, 340, 0.065, 0.11);
    mechClick(0.62, 480, 0.055, 0.18);
    mechClick(0.95, 940, 0.045, 0.17);
    mechClick(1.06, 1280, 0.05, 0.21);
  }

  public playHitmarker(isHeadshot: boolean): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Flesh / Kevlar impact thud
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(isHeadshot ? 210 : 155, now);
    thud.frequency.exponentialRampToValueAtTime(44, now + 0.065);
    thudGain.gain.setValueAtTime(0.26, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    thud.connect(thudGain);
    thudGain.connect(this.sfxGain);
    thud.start(now);
    thud.stop(now + 0.085);

    // Sharp tactical confirmation click / CS-style metallic helmet dink on headshot
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isHeadshot ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isHeadshot ? 1980 : 960, now);
    osc.frequency.exponentialRampToValueAtTime(isHeadshot ? 2680 : 540, now + 0.07);
    gain.gain.setValueAtTime(isHeadshot ? 0.28 : 0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.095);

    if (isHeadshot) {
      const dink = this.ctx.createOscillator();
      const dinkGain = this.ctx.createGain();
      dink.type = 'sine';
      dink.frequency.setValueAtTime(3280, now);
      dink.frequency.exponentialRampToValueAtTime(2420, now + 0.08);
      dinkGain.gain.setValueAtTime(0.18, now);
      dinkGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      dink.connect(dinkGain);
      dinkGain.connect(this.sfxGain);
      dink.start(now);
      dink.stop(now + 0.1);
    }
  }

  public playExplosion(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Sub-bass shockwave boom
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + 0.65);
    subGain.gain.setValueAtTime(0.9, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.75);

    // Debris blast roar
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(85, now + 1.05);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.95, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 1.15);
  }

  public playFootstep(sprint = false): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const jitter = 0.88 + Math.random() * 0.24;

    // Heel weight thump
    const heel = this.ctx.createOscillator();
    const heelGain = this.ctx.createGain();
    heel.type = 'sine';
    heel.frequency.setValueAtTime((sprint ? 105 : 85) * jitter, now);
    heel.frequency.exponentialRampToValueAtTime(34, now + 0.055);
    heelGain.gain.setValueAtTime(sprint ? 0.085 : 0.05, now);
    heelGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    heel.connect(heelGain);
    heelGain.connect(this.sfxGain);
    heel.start(now);
    heel.stop(now + 0.065);

    // Sole grit crunch
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.value = jitter;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime((sprint ? 740 : 520) * jitter, now);
    filter.Q.value = 1.2;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(sprint ? 0.1 : 0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.09);
  }

  public playDamage(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);

    const tear = this.ctx.createBufferSource();
    tear.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1100, now);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.16, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    tear.connect(bp);
    bp.connect(tg);
    tg.connect(this.sfxGain);
    tear.start(now);
    tear.stop(now + 0.1);
  }

  public playPickup(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Gear latch snap + tactical confirmation tone
    const clack = this.ctx.createBufferSource();
    clack.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1850, now);
    bp.Q.value = 3.0;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.14, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    clack.connect(bp);
    bp.connect(cg);
    cg.connect(this.sfxGain);
    clack.start(now);
    clack.stop(now + 0.055);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(560, now + 0.02);
    osc.frequency.setValueAtTime(840, now + 0.075);
    gain.gain.setValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now + 0.02);
    osc.stop(now + 0.18);
  }

  public playUiClick(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(460, now + 0.03);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public playWeaponDraw(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const scrape = this.ctx.createBufferSource();
    scrape.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1100, now);
    bp.frequency.exponentialRampToValueAtTime(1850, now + 0.07);
    bp.Q.value = 2.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    scrape.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    scrape.start(now);
    scrape.stop(now + 0.095);
  }

  public playKnifeDraw(weaponId: string): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Blade sheath glide shimmer
    const swish = this.ctx.createBufferSource();
    swish.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2400, now);
    hp.frequency.exponentialRampToValueAtTime(4600, now + 0.12);
    hp.Q.value = 3.6;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.14, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    swish.connect(hp);
    hp.connect(sg);
    sg.connect(this.sfxGain);
    swish.start(now);
    swish.stop(now + 0.14);

    if (weaponId === 'faca_borboleta') {
      // Iconic double balisong handle clack
      for (const offset of [0.035, 0.11, 0.19]) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(2200 + offset * 4000, now + offset);
        osc.frequency.exponentialRampToValueAtTime(900, now + offset + 0.024);
        g.gain.setValueAtTime(0.13, now + offset);
        g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.026);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(now + offset);
        osc.stop(now + offset + 0.03);
      }
    } else {
      const ring = this.ctx.createOscillator();
      const rg = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(weaponId === 'faca_karambit' ? 3100 : 2450, now + 0.02);
      ring.frequency.exponentialRampToValueAtTime(1600, now + 0.16);
      rg.gain.setValueAtTime(0.09, now + 0.02);
      rg.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      ring.connect(rg);
      rg.connect(this.sfxGain);
      ring.start(now + 0.02);
      ring.stop(now + 0.18);
    }
  }

  public playKnifeSwing(heavy: boolean): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = heavy ? 0.16 : 0.11;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(heavy ? 1150 : 1650, now);
    bp.frequency.exponentialRampToValueAtTime(heavy ? 320 : 480, now + dur);
    bp.Q.value = 1.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(heavy ? 0.28 : 0.2, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + dur + 0.01);
  }

  public playKnifeHit(isKill: boolean, isWall = false): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    if (isWall) {
      // Metallic spark scrape against concrete/steel
      const clang = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      clang.type = 'triangle';
      clang.frequency.setValueAtTime(2850, now);
      clang.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
      cg.gain.setValueAtTime(0.18, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      clang.connect(cg);
      cg.connect(this.sfxGain);
      clang.start(now);
      clang.stop(now + 0.11);
      this.playBulletImpact();
      return;
    }

    // Brutal CS-style blade slash into kevlar/flesh
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(isKill ? 155 : 130, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.12);
    tg.gain.setValueAtTime(isKill ? 0.48 : 0.34, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    thump.connect(tg);
    tg.connect(this.sfxGain);
    thump.start(now);
    thump.stop(now + 0.15);

    const tear = this.ctx.createBufferSource();
    tear.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2100, now);
    bp.frequency.exponentialRampToValueAtTime(640, now + 0.11);
    bp.Q.value = 1.4;
    const rg = this.ctx.createGain();
    rg.gain.setValueAtTime(isKill ? 0.36 : 0.25, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    tear.connect(bp);
    bp.connect(rg);
    rg.connect(this.sfxGain);
    tear.start(now);
    tear.stop(now + 0.13);
  }
}

export const audioEngine = new TacticalAudioEngine();
