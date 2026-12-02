import * as THREE from 'three';
import type { CelestialBody, TourStop } from '../../types/universe';
import type { CameraController } from './CameraController';

export interface TourStateUpdate {
  active: boolean;
  stopIndex: number;
  totalStops: number;
  caption: string | null;
  bodyName: string | null;
  bodyId: string | null;
}

type TourPhase = 'idle' | 'flying' | 'dwelling';

const DEFAULT_ORBIT_RAD_PER_SEC = 0.135;
const MACRO_ORBIT_RAD_PER_SEC = 0.055;

/**
 * Drives the cinematic Grand Auto-Tour across all 8 SpaceEngine-scale stops:
 * Earth & Moon -> Sun (SDO granulation/prominences) -> Jupiter -> Saturn ->
 * Orion Nebula M42 -> Sagittarius A* (Galactic Core) -> Andromeda M31 ->
 * Observable Universe Cosmic Web.
 *
 * Orbiting planets always use live sunlit 3/4 terminator framing regardless of orbital
 * phase, and cross-domain leaps trigger smooth dynamic FOV warp transitions while
 * notifying UniverseEngine / ScaleLayerManager to seamlessly fade in target domains.
 */
export class AutoTourController {
  private stops: TourStop[];
  private bodyMap = new Map<string, CelestialBody>();
  private cameraController: CameraController;
  private getBodyPosition: (id: string) => THREE.Vector3 | null;
  private onUpdate: (state: TourStateUpdate) => void;

  private active = false;
  private stopIndex = 0;
  private phase: TourPhase = 'idle';
  private dwellElapsed = 0;
  private disposed = false;

  constructor(
    stops: TourStop[],
    bodies: CelestialBody[],
    cameraController: CameraController,
    getBodyPosition: (id: string) => THREE.Vector3 | null,
    onUpdate: (state: TourStateUpdate) => void
  ) {
    this.stops = stops;
    this.cameraController = cameraController;
    this.getBodyPosition = getBodyPosition;
    this.onUpdate = onUpdate;

    for (const body of bodies) {
      this.bodyMap.set(body.id, body);
    }
  }

  public start(startIndex = 0): void {
    if (this.disposed || this.stops.length === 0) return;
    this.active = true;
    this.stopIndex = ((startIndex % this.stops.length) + this.stops.length) % this.stops.length;
    this.goToStop(this.stopIndex);
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;
    this.phase = 'idle';
    this.dwellElapsed = 0;
    this.emitState();
  }

  public toggle(): void {
    if (this.active) {
      this.stop();
    } else {
      this.start(0);
    }
  }

  public next(): void {
    if (this.disposed || this.stops.length === 0) return;
    if (!this.active) {
      this.start(0);
      return;
    }
    this.stopIndex = (this.stopIndex + 1) % this.stops.length;
    this.goToStop(this.stopIndex);
  }

  public prev(): void {
    if (this.disposed || this.stops.length === 0) return;
    if (!this.active) {
      this.start(this.stops.length - 1);
      return;
    }
    this.stopIndex = (this.stopIndex - 1 + this.stops.length) % this.stops.length;
    this.goToStop(this.stopIndex);
  }

  public isActive(): boolean {
    return this.active;
  }

  private goToStop(index: number): void {
    const stop = this.stops[index];
    if (!stop) return;

    const body = this.bodyMap.get(stop.bodyId);
    const pos = this.getBodyPosition(stop.bodyId);
    if (!body || !pos) {
      if (this.stops.length > 1) {
        this.stopIndex = (index + 1) % this.stops.length;
      }
      return;
    }

    this.phase = 'flying';
    this.dwellElapsed = 0;

    // Emit state BEFORE starting fly-to so ScaleLayerManager unlocks & fades in the target domain immediately
    this.emitState();

    const currentTarget = this.cameraController.getTarget();
    const travelDist = currentTarget.distanceTo(pos);
    const isMacroJump =
      body.type === 'universe' ||
      body.type === 'galaxy_group' ||
      body.type === 'galaxy' ||
      travelDist > 900;
    const flyDuration = isMacroJump
      ? THREE.MathUtils.clamp(2.3 + travelDist / 1400, 2.4, 3.6)
      : THREE.MathUtils.clamp(1.75 + travelDist / 360, 1.85, 3.0);

    const isOrbitingWorld =
      body.type === 'planet' || body.type === 'dwarf_planet' || body.type === 'moon';

    if (body.type === 'universe' || body.type === 'galaxy_group') {
      this.cameraController.followBody(null);
    } else {
      this.cameraController.followBody(stop.bodyId);
    }

    if (isOrbitingWorld) {
      const mult = stop.cameraOffset
        ? Math.hypot(stop.cameraOffset[0], stop.cameraOffset[1], stop.cameraOffset[2])
        : (body.cameraDistanceMultiplier ?? 3.6);
      this.cameraController.focusOn(pos, body.radius, mult, undefined, flyDuration);
    } else {
      this.cameraController.focusOn(
        pos,
        body.radius,
        body.cameraDistanceMultiplier ?? 4.0,
        stop.cameraOffset,
        flyDuration
      );
    }
  }

  private emitState(): void {
    const stop = this.active ? (this.stops[this.stopIndex] ?? null) : null;
    this.onUpdate({
      active: this.active,
      stopIndex: this.stopIndex,
      totalStops: this.stops.length,
      caption: stop ? stop.caption : null,
      bodyName: stop ? stop.title : null,
      bodyId: stop ? stop.bodyId : null,
    });
  }

  public update(deltaTime: number): void {
    if (this.disposed || !this.active || this.stops.length === 0) return;

    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    const currentStop = this.stops[this.stopIndex];
    if (!currentStop) return;

    if (this.phase === 'flying') {
      if (!this.cameraController.isTransitioning()) {
        this.phase = 'dwelling';
        this.dwellElapsed = 0;
      }
      return;
    }

    if (this.phase === 'dwelling') {
      this.dwellElapsed += dt;

      const body = this.bodyMap.get(currentStop.bodyId);
      const isMacro =
        body !== undefined &&
        (body.type === 'universe' || body.type === 'galaxy_group' || body.type === 'galaxy');
      const orbitSpeed = isMacro ? MACRO_ORBIT_RAD_PER_SEC : DEFAULT_ORBIT_RAD_PER_SEC;

      const elevationBreath = Math.sin(this.dwellElapsed * 0.48) * 0.014 * dt;
      this.cameraController.applyTourOrbit(orbitSpeed * dt, elevationBreath);

      const dwellDuration = Math.max(currentStop.duration, 4);
      if (this.dwellElapsed >= dwellDuration) {
        this.stopIndex = (this.stopIndex + 1) % this.stops.length;
        this.goToStop(this.stopIndex);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.active = false;
    this.phase = 'idle';
  }
}
