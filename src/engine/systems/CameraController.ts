import * as THREE from 'three';
import { INITIAL_CAMERA_POSITION, INITIAL_CAMERA_TARGET } from '../../data/universeData';
import type { CameraMode, ScaleLevel } from '../../types/universe';

interface CameraTransition {
  startPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endPos: THREE.Vector3;
  endTarget: THREE.Vector3;
  /** Snapshot of the followed body's position at transition start, used to track moving bodies */
  anchorInitialPos: THREE.Vector3 | null;
  followBodyId: string | null;
  arcOffset: THREE.Vector3;
  elapsed: number;
  duration: number;
  endRadiusConstraint: number;
  peakWarp: number;
}

const BASE_FOV = 46;
const MAX_WARP_FOV = 58;
const MIN_PHI = 0.06;
const MAX_PHI = Math.PI - 0.06;
const MAX_ORBIT_RADIUS = 11500;
const DAMPING_RATE = 7.5; // frame-rate independent exponential damping speed

function smootherstep(t: number): number {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * SpaceEngine-grade damped 5-scale camera controller spanning:
 *   Observable Universe Cosmic Web (~11,500 units) -> Local Group / Milky Way ->
 *   Solar System (Orion–Cygnus Arm) -> Planet Orbit -> Surface Skim (1.25× radius)
 *
 * Features frame-rate independent inertial damping, dynamic FOV warp dilation
 * (46° -> 58° during cross-scale transitions), dynamic near-plane suggestion
 * (0.08 -> 8.0) to eliminate Z-fighting, logarithmic zoom, real-time tracking of
 * moving/orbiting bodies during curved fly-to transitions, and scale-adaptive flight.
 */
export class CameraController {
  private camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;
  private onUserInteract?: () => void;

  private mode: CameraMode = 'orbit';
  private followedBodyId: string | null = null;
  private lastFollowedPos: THREE.Vector3 | null = null;
  private anchorRadius = 10;
  private minRadius = 1.8;

  // Orbit target & spherical state (current + desired for silky inertia)
  private target = new THREE.Vector3(...INITIAL_CAMERA_TARGET);
  private desiredTarget = new THREE.Vector3(...INITIAL_CAMERA_TARGET);
  private spherical = new THREE.Spherical();
  private desiredSpherical = new THREE.Spherical();

  // Free-flight velocity & orientation
  private freeVelocity = new THREE.Vector3();
  private freeYaw = 0;
  private freePitch = 0;
  private desiredFreeYaw = 0;
  private desiredFreePitch = 0;

  // Active cinematic transition
  private transition: CameraTransition | null = null;

  // Dynamic FOV warp dilation factor in [0..1]
  private warpFactor = 0;

  // Input state
  private activePointerId: number | null = null;
  private dragButton = -1;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private hasNotifiedDrag = false;
  private pressedKeys = new Set<string>();

  // Pinch-to-zoom touch tracking
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDistance: number | null = null;

  // Speed telemetry
  private prevCameraPos = new THREE.Vector3();
  private smoothedSpeed = 0;

  // Scratch vectors (zero per-frame GC allocation)
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();
  private tmpVecC = new THREE.Vector3();
  private tmpForward = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpUp = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private disposed = false;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    onUserInteract?: () => void
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.onUserInteract = onUserInteract;

    this.camera.fov = BASE_FOV;
    this.camera.position.set(...INITIAL_CAMERA_POSITION);
    this.target.set(...INITIAL_CAMERA_TARGET);
    this.desiredTarget.copy(this.target);
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();

    this.syncSphericalFromCamera();
    this.syncFreeAnglesFromCamera();
    this.prevCameraPos.copy(this.camera.position);

    this.bindEvents();
  }

  private bindEvents(): void {
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  private unbindEvents(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
  }

  private syncSphericalFromCamera(): void {
    this.tmpVecA.copy(this.camera.position).sub(this.target);
    if (this.tmpVecA.lengthSq() < 1e-6) {
      this.tmpVecA.set(0, 0, Math.max(this.minRadius, 10));
    }
    this.spherical.setFromVector3(this.tmpVecA);
    this.spherical.phi = THREE.MathUtils.clamp(this.spherical.phi, MIN_PHI, MAX_PHI);
    this.spherical.radius = THREE.MathUtils.clamp(
      this.spherical.radius,
      this.minRadius,
      MAX_ORBIT_RADIUS
    );
    this.desiredSpherical.copy(this.spherical);
  }

  private syncFreeAnglesFromCamera(): void {
    this.camera.lookAt(this.target);
    this.tmpEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.freePitch = THREE.MathUtils.clamp(this.tmpEuler.x, -Math.PI * 0.48, Math.PI * 0.48);
    this.freeYaw = this.tmpEuler.y;
    this.desiredFreePitch = this.freePitch;
    this.desiredFreeYaw = this.freeYaw;
  }

  private notifyUserInteract(): void {
    if (this.onUserInteract) {
      this.onUserInteract();
    }
  }

  // =========================================================================
  // Pointer, Wheel & Keyboard Input Handlers
  // =========================================================================

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.disposed) return;

    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDistance = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.activePointerId = null;
      return;
    }

    if (this.activePointerId !== null) return;
    this.activePointerId = e.pointerId;
    this.dragButton = e.button;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
    this.hasNotifiedDrag = false;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.disposed) return;

    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (this.activePointers.size === 2 && this.lastPinchDistance !== null) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (dist > 1) {
        const ratio = this.lastPinchDistance / dist;
        this.lastPinchDistance = dist;
        this.cancelTransition();
        this.notifyUserInteract();
        this.desiredSpherical.radius = THREE.MathUtils.clamp(
          this.desiredSpherical.radius * ratio,
          this.minRadius,
          MAX_ORBIT_RADIUS
        );
      }
      return;
    }

    if (this.activePointerId !== e.pointerId) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const totalTravel = Math.hypot(
      e.clientX - this.pointerDownX,
      e.clientY - this.pointerDownY
    );
    if (totalTravel < 3) return;

    if (!this.hasNotifiedDrag) {
      this.hasNotifiedDrag = true;
      if (this.transition) {
        this.cancelTransition();
      }
      this.notifyUserInteract();
    }

    const isPan =
      this.dragButton === 2 ||
      this.dragButton === 1 ||
      (this.dragButton === 0 && e.shiftKey);

    if (this.mode === 'free') {
      if (isPan) {
        this.panCamera(dx, dy);
      } else {
        const lookSpeed = 0.0032;
        this.desiredFreeYaw -= dx * lookSpeed;
        this.desiredFreePitch = THREE.MathUtils.clamp(
          this.desiredFreePitch - dy * lookSpeed,
          -Math.PI * 0.48,
          Math.PI * 0.48
        );
      }
    } else {
      if (isPan) {
        this.panCamera(dx, dy);
      } else {
        const rotateSpeed = 0.0052;
        this.desiredSpherical.theta -= dx * rotateSpeed;
        this.desiredSpherical.phi = THREE.MathUtils.clamp(
          this.desiredSpherical.phi - dy * rotateSpeed,
          MIN_PHI,
          MAX_PHI
        );
      }
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDistance = null;
    }
    if (this.activePointerId === e.pointerId) {
      this.activePointerId = null;
      this.dragButton = -1;
      this.hasNotifiedDrag = false;
    }
  };

  private panCamera(dx: number, dy: number): void {
    if (this.followedBodyId !== null) {
      this.followedBodyId = null;
      this.lastFollowedPos = null;
      this.minRadius = 1.5;
    }

    const dist = Math.max(this.desiredSpherical.radius, 12);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const viewportHeight = Math.max(this.domElement.clientHeight, 1);
    const worldPerPixel = (2 * dist * Math.tan(fovRad * 0.5)) / viewportHeight;

    this.camera.updateMatrixWorld();
    this.tmpRight.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.tmpUp.setFromMatrixColumn(this.camera.matrixWorld, 1);

    this.tmpVecA
      .copy(this.tmpRight)
      .multiplyScalar(-dx * worldPerPixel)
      .addScaledVector(this.tmpUp, dy * worldPerPixel);

    this.desiredTarget.add(this.tmpVecA);
    if (this.mode === 'free') {
      this.camera.position.add(this.tmpVecA);
    }
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.disposed) return;
    e.preventDefault();

    if (this.transition) {
      this.cancelTransition();
    }
    this.notifyUserInteract();

    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 24;
    else if (e.deltaMode === 2) delta *= 300;
    delta = THREE.MathUtils.clamp(delta, -220, 220);

    if (this.mode === 'free') {
      const effectiveRadius = Math.max(
        this.spherical.radius,
        this.camera.position.length() * 0.22,
        12
      );
      const step = Math.max(effectiveRadius * 0.08, 2.5) * (-delta / 100);
      this.camera.getWorldDirection(this.tmpForward);
      this.camera.position.addScaledVector(this.tmpForward, step);
      this.target.addScaledVector(this.tmpForward, step);
      this.desiredTarget.copy(this.target);
    } else {
      const zoomFactor = Math.exp(delta * 0.00125);
      this.desiredSpherical.radius = THREE.MathUtils.clamp(
        this.desiredSpherical.radius * zoomFactor,
        this.minRadius,
        MAX_ORBIT_RADIUS
      );
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.disposed) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableElement(document.activeElement)) return;

    const code = e.code;
    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'KeyQ' ||
      code === 'KeyE' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight'
    ) {
      this.pressedKeys.add(code);
      if (code !== 'ShiftLeft' && code !== 'ShiftRight') {
        if (this.transition) {
          this.cancelTransition();
        }
        this.notifyUserInteract();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.pressedKeys.delete(e.code);
  };

  private onWindowBlur = (): void => {
    this.pressedKeys.clear();
    this.activePointerId = null;
    this.activePointers.clear();
    this.lastPinchDistance = null;
  };

  // =========================================================================
  // Public API
  // =========================================================================

  public setMode(mode: CameraMode): void {
    if (mode === this.mode) return;
    const prevMode = this.mode;
    this.mode = mode;

    if (mode === 'free') {
      this.cancelTransition();
      this.followedBodyId = null;
      this.lastFollowedPos = null;
      this.syncFreeAnglesFromCamera();
      this.freeVelocity.set(0, 0, 0);
    } else if (prevMode === 'free') {
      const dist = THREE.MathUtils.clamp(this.desiredSpherical.radius, 25, 450);
      this.camera.getWorldDirection(this.tmpForward);
      this.target.copy(this.camera.position).addScaledVector(this.tmpForward, dist);
      this.desiredTarget.copy(this.target);
      this.syncSphericalFromCamera();
    }
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public followBody(bodyId: string | null): void {
    this.followedBodyId = bodyId;
    this.lastFollowedPos = null;
    if (bodyId === null) {
      this.minRadius = 1.5;
    }
  }

  public getFollowedBodyId(): string | null {
    return this.followedBodyId;
  }

  public applyTourOrbit(azimuthDelta: number, elevationTargetOffset = 0): void {
    if (this.transition) return;
    this.desiredSpherical.theta += azimuthDelta;
    if (elevationTargetOffset !== 0) {
      this.desiredSpherical.phi = THREE.MathUtils.clamp(
        this.desiredSpherical.phi + elevationTargetOffset,
        0.35,
        Math.PI - 0.55
      );
    }
  }

  /**
   * Computes a picturesque sunlit 3/4 framing (or custom offset) around a body
   * and flies there smoothly along a curved trajectory with dynamic FOV warp.
   */
  public focusOn(
    targetPos: THREE.Vector3,
    bodyRadius: number,
    distanceMultiplier = 4.0,
    customOffset?: [number, number, number],
    duration = 1.6
  ): void {
    const safeRadius = Math.max(bodyRadius, 0.6);
    this.anchorRadius = safeRadius;

    // Allow users to smoothly zoom INSIDE enclosing macro volumes (Universe, Local Group,
    // Galaxies, Nebulae) while preventing clipping through compact solid spheres.
    let nextMinRadius: number;
    if (safeRadius > 300) {
      nextMinRadius = 12;
    } else if (safeRadius > 45) {
      nextMinRadius = Math.min(safeRadius * 0.4, 24);
    } else {
      nextMinRadius = Math.max(safeRadius * 1.26, 0.68);
    }
    this.minRadius = Math.min(this.minRadius, nextMinRadius);

    if (this.mode === 'free') {
      this.mode = 'orbit';
    }

    const endTarget = targetPos.clone();
    const endPos = new THREE.Vector3();

    if (customOffset) {
      endPos.set(
        targetPos.x + customOffset[0] * safeRadius,
        targetPos.y + customOffset[1] * safeRadius,
        targetPos.z + customOffset[2] * safeRadius
      );
    } else {
      const dist = THREE.MathUtils.clamp(
        Math.max(safeRadius * distanceMultiplier, safeRadius * 1.45),
        nextMinRadius,
        MAX_ORBIT_RADIUS * 0.92
      );
      const dir = this.computeScenicApproachDir(targetPos, safeRadius);
      endPos.copy(targetPos).addScaledVector(dir, dist);
    }

    this.startTransition(endPos, endTarget, duration, nextMinRadius, targetPos.clone());
  }

  private computeScenicApproachDir(targetPos: THREE.Vector3, radius: number): THREE.Vector3 {
    const dir = new THREE.Vector3();
    const radialDist = targetPos.length();

    // Solar System planets, dwarf planets, and moons orbiting the Sun at [0, 0, 0]
    if (radius < 35 && radialDist > 12 && radialDist < 445) {
      dir.copy(targetPos).negate().normalize();
      const cosA = Math.cos(0.78);
      const sinA = Math.sin(0.78);
      const rx = dir.x * cosA - dir.z * sinA;
      const rz = dir.x * sinA + dir.z * cosA;
      dir.set(rx, 0.34, rz).normalize();
      return dir;
    }

    // Large galaxies & macro cosmic structures (Milky Way, Local Group, Observable Universe)
    if (radius > 500) {
      dir.set(0.42, 0.56, 0.71).normalize();
      return dir;
    }

    // Sun, Sagittarius A*, Orion Nebula, M31, M33, Virgo Supercluster
    dir.copy(this.camera.position).sub(targetPos);
    if (dir.lengthSq() < 1) {
      dir.set(-0.55, 0.34, 0.76);
    } else {
      dir.normalize();
      dir.y = THREE.MathUtils.lerp(dir.y, 0.36, 0.55);
      dir.normalize();
    }
    return dir;
  }

  public flyTo(position: THREE.Vector3, target: THREE.Vector3, duration = 1.7): void {
    if (this.mode === 'free') {
      this.mode = 'orbit';
    }
    this.startTransition(position.clone(), target.clone(), duration, 1.5, null);
  }

  private startTransition(
    endPos: THREE.Vector3,
    endTarget: THREE.Vector3,
    duration: number,
    endRadiusConstraint: number,
    anchorInitialPos: THREE.Vector3 | null
  ): void {
    const startPos = this.camera.position.clone();
    const startTarget = this.target.clone();
    const travelDist = startPos.distanceTo(endPos);

    const arcOffset = new THREE.Vector3();
    if (travelDist > 30) {
      const arcMag = Math.min(travelDist * 0.13, 420);
      this.tmpVecA.copy(endPos).sub(startPos).normalize();
      this.tmpVecB.set(0, 1, 0).cross(this.tmpVecA);
      if (this.tmpVecB.lengthSq() < 0.01) {
        this.tmpVecB.set(1, 0, 0);
      } else {
        this.tmpVecB.normalize();
      }
      arcOffset.set(0, arcMag * 0.72, 0).addScaledVector(this.tmpVecB, arcMag * 0.38);
    }

    // Dynamic warp strength proportional to logarithmic flight distance
    const peakWarp = smoothstep(50, 2200, travelDist);
    const adaptiveDuration = Math.max(0.65, duration);

    this.transition = {
      startPos,
      startTarget,
      endPos,
      endTarget,
      anchorInitialPos,
      followBodyId: this.followedBodyId,
      arcOffset,
      elapsed: 0,
      duration: adaptiveDuration,
      endRadiusConstraint,
      peakWarp,
    };
  }

  public setScalePreset(
    scale: ScaleLevel,
    anchorPos: THREE.Vector3,
    anchorRadius: number
  ): void {
    const safeRadius = Math.max(anchorRadius, 0.8);
    this.anchorRadius = safeRadius;

    if (scale === 'universe') {
      // Sweeping Observable Universe Cosmic Web + Local Group + Virgo Supercluster panorama
      this.followBody(null);
      this.minRadius = 12;
      this.flyTo(
        new THREE.Vector3(3100, 2450, 5200),
        new THREE.Vector3(450, -60, 220),
        2.2
      );
      return;
    }

    if (scale === 'galaxy') {
      // Sweeping Milky Way barred spiral panorama centered on Galactic Core [-460, 14, -340],
      // framing Solar System [0,0,0] accurately on the Orion–Cygnus Arm!
      this.followBody(null);
      this.minRadius = 8;
      this.flyTo(
        new THREE.Vector3(320, 1120, 1080),
        new THREE.Vector3(-460, 14, -340),
        2.0
      );
      return;
    }

    if (scale === 'system') {
      this.followBody(null);
      this.minRadius = 1.8;
      this.flyTo(
        new THREE.Vector3(...INITIAL_CAMERA_POSITION),
        new THREE.Vector3(...INITIAL_CAMERA_TARGET),
        1.65
      );
      return;
    }

    if (scale === 'planet') {
      this.focusOn(anchorPos, safeRadius, 3.5, undefined, 1.5);
      return;
    }

    if (scale === 'surface') {
      // Low-altitude grazing orbital skim framing sunlit limb/terminator,
      // Blue Marble continents, clouds, and Rayleigh blue atmosphere
      const nextMinRadius = Math.max(safeRadius * 1.25, 0.65);
      const approach = this.computeScenicApproachDir(anchorPos, safeRadius);
      approach.y = 0.20;
      approach.normalize();

      const skimDist = safeRadius * 1.48;
      const endPos = anchorPos.clone().addScaledVector(approach, skimDist);
      const tangent = new THREE.Vector3(0, 1, 0).cross(approach).normalize();
      const endTarget = anchorPos
        .clone()
        .addScaledVector(tangent, safeRadius * 0.24)
        .add(new THREE.Vector3(0, safeRadius * 0.08, 0));

      if (this.mode === 'free') {
        this.mode = 'orbit';
      }
      this.startTransition(endPos, endTarget, 1.45, nextMinRadius, anchorPos.clone());
    }
  }

  public resetView(): void {
    this.followBody(null);
    this.anchorRadius = 10;
    this.minRadius = 1.8;
    this.mode = 'orbit';
    this.flyTo(
      new THREE.Vector3(...INITIAL_CAMERA_POSITION),
      new THREE.Vector3(...INITIAL_CAMERA_TARGET),
      1.6
    );
  }

  public cancelTransition(): void {
    if (!this.transition) return;
    this.minRadius = this.transition.endRadiusConstraint;
    this.transition = null;
    this.desiredTarget.copy(this.target);
    this.syncSphericalFromCamera();
    this.syncFreeAnglesFromCamera();
  }

  public isTransitioning(): boolean {
    return this.transition !== null;
  }

  /**
   * Normalized warp intensity in [0..1] for SpaceEngine dynamic FOV dilation
   * and post-processing subtle warp chromatic aberration.
   */
  public getWarpFactor(): number {
    return this.warpFactor;
  }

  /**
   * Scale-adaptive camera near plane in [0.08..8.0] to eliminate Z-fighting
   * at Earth surface skim while maintaining deep-space depth buffer precision.
   */
  public getSuggestedNearPlane(): number {
    const dist = this.camera.position.distanceTo(this.target);
    let suggested: number;

    if (this.followedBodyId !== null && this.anchorRadius > 0 && this.anchorRadius <= 40) {
      const clearance = Math.max(dist - this.anchorRadius, 0.2);
      if (clearance < 14) {
        suggested = THREE.MathUtils.clamp(clearance * 0.032, 0.08, 0.35);
      } else if (dist <= 450) {
        suggested = 0.45;
      } else if (dist <= 2400) {
        suggested = 2.0;
      } else {
        suggested = THREE.MathUtils.clamp(dist * 0.0014, 3.0, 8.0);
      }
    } else if (dist <= 40) {
      suggested = 0.14;
    } else if (dist <= 450) {
      suggested = 0.5;
    } else if (dist <= 2400) {
      suggested = 2.2;
    } else {
      suggested = THREE.MathUtils.clamp(dist * 0.0014, 3.0, 8.0);
    }

    return THREE.MathUtils.clamp(Math.min(suggested, dist * 0.08), 0.08, 8.0);
  }

  public update(
    deltaTime: number,
    getBodyPosition: (id: string) => THREE.Vector3 | null
  ): void {
    if (this.disposed) return;
    const dt = Math.min(Math.max(deltaTime, 0.0001), 0.1);
    const dampAlpha = 1 - Math.exp(-DAMPING_RATE * dt);

    let targetWarp = 0;

    // 1. Handle active cinematic fly-to transition
    if (this.transition) {
      const tr = this.transition;
      tr.elapsed += dt;
      const rawT = Math.min(tr.elapsed / tr.duration, 1);
      const ease = smootherstep(rawT);

      // Dynamically track moving/orbiting target during fly-to
      this.tmpVecA.copy(tr.endPos);
      this.tmpVecB.copy(tr.endTarget);
      if (tr.followBodyId && tr.anchorInitialPos) {
        const livePos = getBodyPosition(tr.followBodyId);
        if (livePos) {
          this.tmpVecC.copy(livePos).sub(tr.anchorInitialPos);
          this.tmpVecA.add(this.tmpVecC);
          this.tmpVecB.add(this.tmpVecC);
        }
      }

      const arcWeight = Math.sin(ease * Math.PI);
      targetWarp = tr.peakWarp * arcWeight;

      this.camera.position
        .lerpVectors(tr.startPos, this.tmpVecA, ease)
        .addScaledVector(tr.arcOffset, arcWeight);

      this.target.lerpVectors(tr.startTarget, this.tmpVecB, ease);
      this.desiredTarget.copy(this.target);
      this.camera.lookAt(this.target);

      if (rawT >= 1) {
        this.minRadius = tr.endRadiusConstraint;
        if (tr.followBodyId) {
          const livePos = getBodyPosition(tr.followBodyId);
          this.lastFollowedPos = livePos ? livePos.clone() : null;
        }
        this.transition = null;
        this.syncSphericalFromCamera();
        this.syncFreeAnglesFromCamera();
      }

      this.updateSpeedTelemetry(dt);
      this.updateWarpFov(targetWarp, dt);
      return;
    }

    // 2. Process keyboard WASD / QE flight inputs
    const hasFlightInput = this.processKeyboardFlight(dt);

    // 3. Track followed orbiting body seamlessly
    if (!hasFlightInput && this.followedBodyId && this.mode !== 'free') {
      const livePos = getBodyPosition(this.followedBodyId);
      if (livePos) {
        if (this.lastFollowedPos) {
          this.tmpVecA.copy(livePos).sub(this.lastFollowedPos);
          this.target.add(this.tmpVecA);
          this.desiredTarget.add(this.tmpVecA);
          this.camera.position.add(this.tmpVecA);
          this.lastFollowedPos.copy(livePos);
        } else {
          this.lastFollowedPos = livePos.clone();
        }
      }
    }

    // 4. Integrate camera state by mode
    if (this.mode === 'free') {
      this.freeYaw += (this.desiredFreeYaw - this.freeYaw) * dampAlpha;
      this.freePitch += (this.desiredFreePitch - this.freePitch) * dampAlpha;

      this.tmpEuler.set(this.freePitch, this.freeYaw, 0, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.camera.quaternion.copy(this.tmpQuat);

      this.camera.position.addScaledVector(this.freeVelocity, dt);
      this.freeVelocity.multiplyScalar(Math.exp(-5.5 * dt));

      this.camera.getWorldDirection(this.tmpForward);
      const lookDist = THREE.MathUtils.clamp(this.desiredSpherical.radius, 30, 450);
      this.target.copy(this.camera.position).addScaledVector(this.tmpForward, lookDist);
      this.desiredTarget.copy(this.target);
    } else {
      this.target.lerp(this.desiredTarget, dampAlpha);

      const logCur = Math.log(Math.max(this.spherical.radius, 0.1));
      const logDes = Math.log(Math.max(this.desiredSpherical.radius, 0.1));
      this.spherical.radius = Math.exp(logCur + (logDes - logCur) * dampAlpha);

      this.spherical.theta += (this.desiredSpherical.theta - this.spherical.theta) * dampAlpha;
      this.spherical.phi += (this.desiredSpherical.phi - this.spherical.phi) * dampAlpha;
      this.spherical.phi = THREE.MathUtils.clamp(this.spherical.phi, MIN_PHI, MAX_PHI);

      this.tmpVecA.setFromSpherical(this.spherical);
      this.camera.position.copy(this.target).add(this.tmpVecA);
      this.camera.lookAt(this.target);
    }

    this.updateSpeedTelemetry(dt);

    // Subtle FOV dilation when flying rapidly with Shift+WASD
    if (this.smoothedSpeed > 320) {
      targetWarp = smoothstep(320, 2600, this.smoothedSpeed) * 0.42;
    }
    this.updateWarpFov(targetWarp, dt);
  }

  private updateWarpFov(targetWarp: number, dt: number): void {
    const warpAlpha = 1 - Math.exp(-8.5 * dt);
    this.warpFactor += (THREE.MathUtils.clamp(targetWarp, 0, 1) - this.warpFactor) * warpAlpha;
    if (this.warpFactor < 0.001) this.warpFactor = 0;

    const nextFov = BASE_FOV + this.warpFactor * (MAX_WARP_FOV - BASE_FOV);
    if (Math.abs(this.camera.fov - nextFov) > 0.008) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private processKeyboardFlight(dt: number): boolean {
    let moveForward = 0;
    let moveRight = 0;
    let moveUp = 0;

    if (this.pressedKeys.has('KeyW')) moveForward += 1;
    if (this.pressedKeys.has('KeyS')) moveForward -= 1;
    if (this.pressedKeys.has('KeyD')) moveRight += 1;
    if (this.pressedKeys.has('KeyA')) moveRight -= 1;
    if (this.pressedKeys.has('KeyE')) moveUp += 1;
    if (this.pressedKeys.has('KeyQ')) moveUp -= 1;

    if (moveForward === 0 && moveRight === 0 && moveUp === 0) {
      return false;
    }

    if (this.followedBodyId !== null) {
      this.followedBodyId = null;
      this.lastFollowedPos = null;
      this.minRadius = 1.5;
    }

    const boost =
      this.pressedKeys.has('ShiftLeft') || this.pressedKeys.has('ShiftRight') ? 3.2 : 1.0;
    const baseSpeed = THREE.MathUtils.clamp(
      this.spherical.radius * 0.55,
      10,
      2000
    );
    const speed = baseSpeed * boost;

    this.camera.getWorldDirection(this.tmpForward);
    this.tmpRight.crossVectors(this.tmpForward, this.camera.up).normalize();
    this.tmpUp.crossVectors(this.tmpRight, this.tmpForward).normalize();

    this.tmpVecA
      .set(0, 0, 0)
      .addScaledVector(this.tmpForward, moveForward)
      .addScaledVector(this.tmpRight, moveRight)
      .addScaledVector(this.tmpUp, moveUp);

    if (this.tmpVecA.lengthSq() > 0) {
      this.tmpVecA.normalize().multiplyScalar(speed);
    }

    if (this.mode === 'free') {
      this.freeVelocity.lerp(this.tmpVecA, 1 - Math.exp(-8 * dt));
    } else {
      this.desiredTarget.addScaledVector(this.tmpVecA, dt);
    }

    return true;
  }

  private updateSpeedTelemetry(dt: number): void {
    const instSpeed = this.camera.position.distanceTo(this.prevCameraPos) / dt;
    this.prevCameraPos.copy(this.camera.position);
    const alpha = 1 - Math.exp(-6 * dt);
    this.smoothedSpeed += (instSpeed - this.smoothedSpeed) * alpha;
    if (this.smoothedSpeed < 0.02) this.smoothedSpeed = 0;
  }

  public getScaleLevel(): ScaleLevel {
    const dist = this.camera.position.distanceTo(this.target);

    if (this.followedBodyId !== null && this.anchorRadius > 0 && this.anchorRadius <= 40) {
      if (dist <= this.anchorRadius * 2.15) return 'surface';
      if (dist <= Math.max(this.anchorRadius * 11, 95)) return 'planet';
      if (dist <= 750) return 'system';
      if (dist <= 3400) return 'galaxy';
      return 'universe';
    }

    if (dist <= 36) return 'planet';
    if (dist <= 750) return 'system';
    if (dist <= 3400) return 'galaxy';
    return 'universe';
  }

  public getTarget(out?: THREE.Vector3): THREE.Vector3 {
    return out ? out.copy(this.target) : this.target.clone();
  }

  public getSpeed(): number {
    return this.smoothedSpeed;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unbindEvents();
    this.pressedKeys.clear();
    this.activePointers.clear();
    this.transition = null;
  }
}
