import type { QualityLevel, QualityProfile, ResolvedQuality } from '../types/universe';

const FRAME_HISTORY_CAPACITY = 45;

export function getPixelRatioForQuality(level: ResolvedQuality): number {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  if (level === 'high') return Math.min(dpr, 2);
  if (level === 'medium') return Math.min(dpr, 1.5);
  return 1.0;
}

const PROFILES: Record<ResolvedQuality, QualityProfile> = {
  high: {
    level: 'high',
    pixelRatio: 2,
    bloomStrength: 0.42,
    bloomRadius: 0.4,
    bloomThreshold: 0.92,
    bloomEnabled: true,
    particleMultiplier: 1.0,
  },
  medium: {
    level: 'medium',
    pixelRatio: 1.5,
    bloomStrength: 0.32,
    bloomRadius: 0.35,
    bloomThreshold: 0.98,
    bloomEnabled: true,
    particleMultiplier: 0.65,
  },
  low: {
    level: 'low',
    pixelRatio: 1.0,
    bloomStrength: 0.2,
    bloomRadius: 0.25,
    bloomThreshold: 1.05,
    bloomEnabled: false,
    particleMultiplier: 0.35,
  },
};

export class QualityManager {
  private mode: QualityLevel = 'auto';
  private resolved: ResolvedQuality = 'high';
  private frameTimes = new Float32Array(FRAME_HISTORY_CAPACITY);
  private frameHead = 0;
  private frameCount = 0;
  private frameSum = 0;
  private fps = 60;
  private sampleTimer = 0;
  private lowFpsStreak = 0;
  private highFpsStreak = 0;

  constructor(initialMode: QualityLevel = 'auto') {
    this.mode = initialMode;
    this.resolved = initialMode === 'auto' ? this.detectInitialQuality() : initialMode;
  }

  private detectInitialQuality(): ResolvedQuality {
    if (typeof navigator === 'undefined') return 'high';
    const cores = navigator.hardwareConcurrency || 4;
    if (cores <= 2) return 'medium';
    return 'high';
  }

  public getMode(): QualityLevel {
    return this.mode;
  }

  public getResolvedQuality(): ResolvedQuality {
    return this.resolved;
  }

  public getFps(): number {
    return this.fps;
  }

  public getProfile(): QualityProfile {
    return {
      ...PROFILES[this.resolved],
      pixelRatio: getPixelRatioForQuality(this.resolved),
    };
  }

  public resetSampling(): void {
    this.frameTimes.fill(0);
    this.frameHead = 0;
    this.frameCount = 0;
    this.frameSum = 0;
    this.sampleTimer = 0;
    this.lowFpsStreak = 0;
    this.highFpsStreak = 0;
  }

  public setQuality(mode: QualityLevel): { changed: boolean; profile: QualityProfile } {
    this.mode = mode;
    const prev = this.resolved;
    this.lowFpsStreak = 0;
    this.highFpsStreak = 0;

    if (mode !== 'auto') {
      this.resolved = mode;
    } else {
      this.resolved = this.detectInitialQuality();
    }

    return {
      changed: prev !== this.resolved,
      profile: this.getProfile(),
    };
  }

  public tick(deltaTime: number): { fps: number; changed: boolean } {
    if (deltaTime > 0 && deltaTime < 0.5) {
      if (this.frameCount === FRAME_HISTORY_CAPACITY) {
        this.frameSum -= this.frameTimes[this.frameHead];
      } else {
        this.frameCount += 1;
      }
      this.frameTimes[this.frameHead] = deltaTime;
      this.frameSum += deltaTime;
      this.frameHead = (this.frameHead + 1) % FRAME_HISTORY_CAPACITY;
    }

    this.sampleTimer += deltaTime;
    let changed = false;

    if (this.sampleTimer >= 0.5 && this.frameCount >= 10) {
      this.sampleTimer = 0;
      const avgDt = this.frameSum / this.frameCount;
      this.fps = Math.min(144, Math.max(1, Math.round(1 / Math.max(avgDt, 0.001))));

      if (this.mode === 'auto') {
        if (this.fps < 36) {
          this.lowFpsStreak += 1;
          this.highFpsStreak = 0;
          if (this.lowFpsStreak >= 4) {
            this.lowFpsStreak = 0;
            if (this.resolved === 'high') {
              this.resolved = 'medium';
              changed = true;
            } else if (this.resolved === 'medium') {
              this.resolved = 'low';
              changed = true;
            }
          }
        } else if (this.fps >= 55) {
          this.highFpsStreak += 1;
          this.lowFpsStreak = 0;
          if (this.highFpsStreak >= 8) {
            this.highFpsStreak = 0;
            if (this.resolved === 'low') {
              this.resolved = 'medium';
              changed = true;
            } else if (this.resolved === 'medium') {
              this.resolved = 'high';
              changed = true;
            }
          }
        } else {
          this.lowFpsStreak = 0;
          this.highFpsStreak = 0;
        }
      }
    }

    return { fps: this.fps, changed };
  }
}
