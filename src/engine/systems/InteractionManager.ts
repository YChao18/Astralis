import * as THREE from 'three';
import type {
  CelestialBody,
  CelestialObjectHandle,
  HoverInfo,
  ScreenLabel,
} from '../../types/universe';

export interface InteractionCallbacks {
  onHover: (hover: HoverInfo | null) => void;
  onSelect: (bodyId: string | null, doubleClick: boolean) => void;
  /** Optional domain-culling predicate from ScaleLayerManager to prevent ghost hits/labels */
  isBodyInteractable?: (id: string) => boolean;
}

const CLICK_MAX_TRAVEL_PX = 5;
const DOUBLE_CLICK_MS = 320;
const HOVER_THROTTLE_MS = 28; // ~35 Hz raycast throttle on pointermove
const MIN_INTERACTABLE_DOMAIN_OPACITY = 0.15;
const HOVER_RING_TINT = new THREE.Color('#d8eeff');

function formatDistanceLabel(distUnits: number): string {
  if (distUnits > 2200) {
    return `${(distUnits * 0.018).toFixed(1)} Gly`;
  }
  if (distUnits > 750) {
    return `${(distUnits * 0.0028).toFixed(2)} Mly`;
  }
  if (distUnits > 380) {
    return `${(distUnits * 0.055).toFixed(1)} kly`;
  }
  if (distUnits > 38) {
    return `${(distUnits * 0.028).toFixed(2)} AU`;
  }
  return `${Math.round(distUnits * 3200).toLocaleString()} km`;
}

function getLabelPriority(
  body: CelestialBody,
  isSelected: boolean,
  isHovered: boolean,
  isMacroScale: boolean
): number {
  if (isSelected) return 120;
  if (isHovered) return 110;

  if (isMacroScale) {
    switch (body.type) {
      case 'universe':
        return 92;
      case 'galaxy_group':
        return 88;
      case 'galaxy':
        return body.id === 'milky-way' || body.id === 'andromeda-m31' ? 86 : 80;
      case 'blackhole':
        return 76;
      case 'star':
        return 74;
      case 'nebula':
        return 68;
      default:
        return 20;
    }
  }

  if (body.id === 'earth') return 84;
  if (body.id === 'sun') return 82;
  if (body.id === 'saturn' || body.id === 'jupiter') return 74;
  if (body.id === 'moon') return 66;

  switch (body.type) {
    case 'blackhole':
      return 70;
    case 'star':
      return 72;
    case 'planet':
      return 64;
    case 'dwarf_planet':
      return 56;
    case 'nebula':
      return 52;
    case 'galaxy':
      return 48;
    case 'pulsar':
      return 50;
    case 'asteroid_belt':
      return 34;
    case 'moon':
      return 30;
    default:
      return 10;
  }
}

/**
 * Handles domain-aware 3D celestial picking (distance-scaled analytical hit-spheres),
 * click vs drag disambiguation, double-click focus, subtle 3D hover highlight ring,
 * and 5-scale-aware priority-culled 2D spatial landmark label projection.
 *
 * Strictly respects ScaleLayerManager domain visibility (`isBodyInteractable`,
 * `handle.group.visible`, and `domainOpacity > 0.15`) so culled domains never produce
 * ghost hover hits or floating labels.
 */
export class InteractionManager {
  private camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;
  private bodies: CelestialBody[];
  private bodyMap = new Map<string, CelestialBody>();
  private handles: Map<string, CelestialObjectHandle>;
  private callbacks: InteractionCallbacks;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private pointerClientX = 0;
  private pointerClientY = 0;
  private pointerInside = false;
  private lastHoverCheckMs = 0;

  // Click / drag tracking
  private downX = 0;
  private downY = 0;
  private downButton = -1;
  private lastClickBodyId: string | null = null;
  private lastClickTime = 0;

  // Current hover state
  private hoveredBodyId: string | null = null;
  private lastEmittedHoverKey = '';

  // Subtle 3D spatial hover ring
  private hoverRingGroup: THREE.Group | null = null;
  private hoverRingOuter: THREE.Mesh | null = null;
  private hoverRingMat: THREE.MeshBasicMaterial | null = null;
  private hoverRingScale = 1;
  private hoverRingOpacity = 0;

  // Scratch vectors (zero per-frame GC pressure)
  private tmpPos = new THREE.Vector3();
  private tmpProj = new THREE.Vector3();
  private tmpToBody = new THREE.Vector3();
  private tmpClosest = new THREE.Vector3();

  private disposed = false;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    bodies: CelestialBody[],
    handles: Map<string, CelestialObjectHandle>,
    callbacks: InteractionCallbacks
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.bodies = bodies;
    this.handles = handles;
    this.callbacks = callbacks;

    for (const body of bodies) {
      this.bodyMap.set(body.id, body);
    }

    this.initHoverRing();
    this.bindEvents();
  }

  private isBodyActiveInDomain(body: CelestialBody, handle: CelestialObjectHandle): boolean {
    if (this.callbacks.isBodyInteractable && !this.callbacks.isBodyInteractable(body.id)) {
      return false;
    }
    if (!handle.group.visible) return false;
    const domainOpacity = handle.group.userData.domainOpacity;
    if (typeof domainOpacity === 'number' && domainOpacity <= MIN_INTERACTABLE_DOMAIN_OPACITY) {
      return false;
    }
    return true;
  }

  private initHoverRing(): void {
    const firstHandle = this.handles.values().next().value as CelestialObjectHandle | undefined;
    const parentScene = firstHandle?.group.parent;
    if (!parentScene) return;

    const group = new THREE.Group();
    group.name = 'HoverHighlightRing';
    group.visible = false;

    const ringGeo = new THREE.RingGeometry(1.22, 1.28, 72);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#9ad4ff'),
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.renderOrder = 10;
    group.add(ringMesh);
    parentScene.add(group);

    this.hoverRingGroup = group;
    this.hoverRingOuter = ringMesh;
    this.hoverRingMat = ringMat;
  }

  private bindEvents(): void {
    this.domElement.addEventListener('pointermove', this.onPointerMove);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.domElement.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('pointerleave', this.onPointerLeave);
  }

  private unbindEvents(): void {
    this.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('pointerleave', this.onPointerLeave);
  }

  private updatePointerNdc(clientX: number, clientY: number): void {
    const rect = this.domElement.getBoundingClientRect();
    const w = Math.max(rect.width, 1);
    const h = Math.max(rect.height, 1);
    this.pointerClientX = clientX - rect.left;
    this.pointerClientY = clientY - rect.top;
    this.pointerNdc.x = (this.pointerClientX / w) * 2 - 1;
    this.pointerNdc.y = -(this.pointerClientY / h) * 2 + 1;
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (this.disposed) return;
    this.pointerInside = true;
    this.updatePointerNdc(e.clientX, e.clientY);

    const now = performance.now();
    if (now - this.lastHoverCheckMs >= HOVER_THROTTLE_MS) {
      this.lastHoverCheckMs = now;
      this.performHoverRaycast();
    }
  };

  private onPointerLeave = (): void => {
    this.pointerInside = false;
    if (this.hoveredBodyId !== null) {
      this.hoveredBodyId = null;
      this.lastEmittedHoverKey = '';
      this.domElement.style.cursor = '';
      this.callbacks.onHover(null);
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.disposed) return;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.downButton = e.button;
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.disposed) return;
    if (this.downButton !== 0 || e.button !== 0) {
      this.downButton = -1;
      return;
    }

    const travel = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
    this.downButton = -1;
    if (travel >= CLICK_MAX_TRAVEL_PX) return;

    this.updatePointerNdc(e.clientX, e.clientY);
    const hitId = this.pickBodyAtNdc();
    const now = performance.now();

    if (hitId) {
      const isDoubleClick =
        hitId === this.lastClickBodyId && now - this.lastClickTime <= DOUBLE_CLICK_MS;
      this.lastClickBodyId = hitId;
      this.lastClickTime = now;
      this.callbacks.onSelect(hitId, isDoubleClick);
    } else {
      this.lastClickBodyId = null;
      this.lastClickTime = 0;
      this.callbacks.onSelect(null, false);
    }
  };

  private pickBodyAtNdc(): string | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const rayOrigin = this.raycaster.ray.origin;
    const rayDir = this.raycaster.ray.direction;

    let bestId: string | null = null;
    let bestTier = -1;
    let bestScore = Infinity;

    for (let i = 0; i < this.bodies.length; i++) {
      const body = this.bodies[i];
      if (
        body.type === 'universe' ||
        body.type === 'galaxy_group' ||
        body.type === 'asteroid_belt'
      ) {
        continue;
      }

      const handle = this.handles.get(body.id);
      if (!handle || !this.isBodyActiveInDomain(body, handle)) continue;

      const worldPos = handle.group.position;
      this.tmpToBody.copy(worldPos).sub(rayOrigin);
      const t = this.tmpToBody.dot(rayDir);
      if (t <= 0.1) continue;

      this.tmpClosest.copy(rayOrigin).addScaledVector(rayDir, t);
      const perpDist = this.tmpClosest.distanceTo(worldPos);

      let hitRadius: number;
      let tier: number;

      if (body.type === 'nebula' || body.type === 'galaxy') {
        hitRadius = Math.max(body.radius * 0.7, t * 0.022);
        tier = 0;
      } else if (body.type === 'blackhole') {
        hitRadius = Math.max(body.radius * 1.9, t * 0.026);
        tier = 1;
      } else if (body.type === 'star' || body.type === 'pulsar') {
        hitRadius = Math.max(body.radius * 1.3, t * 0.022);
        tier = 1;
      } else if (body.type === 'moon') {
        const angularPad = Math.min(t * 0.015, body.radius * 4.5);
        hitRadius = Math.max(body.radius * 1.45, angularPad);
        tier = 2;
      } else if (body.type === 'dwarf_planet') {
        hitRadius = Math.max(body.radius * 1.45, t * 0.02);
        tier = 2;
      } else {
        const visualRadius =
          body.hasRings && body.ringOuterRadius
            ? Math.max(body.radius * 1.3, body.ringOuterRadius * 0.72)
            : body.radius * 1.3;
        hitRadius = Math.max(visualRadius, t * 0.019);
        tier = 1;
      }

      if (perpDist > hitRadius) continue;

      const normalizedError = perpDist / hitRadius;
      const score = normalizedError + t * 0.00003;

      if (tier > bestTier || (tier === bestTier && score < bestScore)) {
        bestTier = tier;
        bestScore = score;
        bestId = body.id;
      }
    }

    return bestId;
  }

  private performHoverRaycast(): void {
    const hitId = this.pickBodyAtNdc();
    if (hitId !== this.hoveredBodyId) {
      this.hoveredBodyId = hitId;
      this.domElement.style.cursor = hitId ? 'pointer' : '';
    }
    this.emitHoverInfo();
  }

  private emitHoverInfo(): void {
    if (!this.hoveredBodyId) {
      if (this.lastEmittedHoverKey !== '') {
        this.lastEmittedHoverKey = '';
        this.callbacks.onHover(null);
      }
      return;
    }

    const body = this.bodyMap.get(this.hoveredBodyId);
    const handle = this.handles.get(this.hoveredBodyId);
    if (!body || !handle || !this.isBodyActiveInDomain(body, handle)) {
      this.hoveredBodyId = null;
      this.lastEmittedHoverKey = '';
      this.domElement.style.cursor = '';
      this.callbacks.onHover(null);
      return;
    }

    const width = Math.max(this.domElement.clientWidth, 1);
    const height = Math.max(this.domElement.clientHeight, 1);

    this.tmpProj.copy(handle.group.position).project(this.camera);
    if (this.tmpProj.z > 1) {
      this.hoveredBodyId = null;
      this.lastEmittedHoverKey = '';
      this.callbacks.onHover(null);
      return;
    }

    const screenX = (this.tmpProj.x * 0.5 + 0.5) * width;
    const screenY = (-this.tmpProj.y * 0.5 + 0.5) * height;
    const dist = this.camera.position.distanceTo(handle.group.position);
    const distanceLabel = formatDistanceLabel(dist);

    const key = `${body.id}:${Math.round(screenX)}:${Math.round(screenY)}:${distanceLabel}`;
    if (key !== this.lastEmittedHoverKey) {
      this.lastEmittedHoverKey = key;
      this.callbacks.onHover({
        body,
        screenX,
        screenY,
        distanceLabel,
      });
    }
  }

  private updateHoverRing(deltaTime = 1 / 60): void {
    if (!this.hoverRingGroup || !this.hoverRingMat) return;

    const dt = Math.min(Math.max(deltaTime, 0.001), 0.1);
    const ringAlpha = 1 - Math.exp(-16 * dt);

    const targetBody = this.hoveredBodyId ? (this.bodyMap.get(this.hoveredBodyId) ?? null) : null;
    const targetHandle = this.hoveredBodyId ? (this.handles.get(this.hoveredBodyId) ?? null) : null;

    const showRing =
      targetBody !== null &&
      targetHandle !== null &&
      this.isBodyActiveInDomain(targetBody, targetHandle) &&
      targetBody.type !== 'universe' &&
      targetBody.type !== 'galaxy_group' &&
      targetBody.type !== 'nebula' &&
      targetBody.type !== 'galaxy' &&
      targetBody.type !== 'asteroid_belt';

    if (showRing && targetBody && targetHandle) {
      const worldPos = targetHandle.group.position;
      const dist = this.camera.position.distanceTo(worldPos);
      const baseScale =
        targetBody.hasRings && targetBody.ringOuterRadius
          ? Math.max(targetBody.radius * 1.25, targetBody.ringOuterRadius * 0.85)
          : targetBody.radius * 1.15;
      const desiredScale = Math.max(baseScale, dist * 0.016);

      if (!this.hoverRingGroup.visible) {
        this.hoverRingScale = desiredScale * 1.15;
      }
      this.hoverRingScale += (desiredScale - this.hoverRingScale) * ringAlpha;
      this.hoverRingOpacity += (0.62 - this.hoverRingOpacity) * ringAlpha;

      this.hoverRingGroup.visible = true;
      this.hoverRingGroup.position.copy(worldPos);
      this.hoverRingGroup.quaternion.copy(this.camera.quaternion);
      this.hoverRingGroup.scale.setScalar(this.hoverRingScale);

      this.hoverRingMat.color.set(targetBody.color).lerp(HOVER_RING_TINT, 0.55);
      this.hoverRingMat.opacity = this.hoverRingOpacity;
    } else {
      this.hoverRingOpacity += (0 - this.hoverRingOpacity) * ringAlpha;
      if (this.hoverRingOpacity < 0.01) {
        this.hoverRingOpacity = 0;
        this.hoverRingGroup.visible = false;
      } else {
        this.hoverRingMat.opacity = this.hoverRingOpacity;
        this.hoverRingGroup.quaternion.copy(this.camera.quaternion);
      }
    }
  }

  /**
   * Per-frame (60fps) hover ring damping and live hover tooltip screen tracking.
   */
  public updateHoverVisuals(deltaTime = 1 / 60): void {
    if (this.pointerInside && this.hoveredBodyId) {
      this.emitHoverInfo();
    }
    this.updateHoverRing(deltaTime);
  }

  /**
   * Projects active-domain celestial landmarks into 2D screen space with 5-scale
   * visibility filtering and screen-space anti-overlap culling.
   */
  public projectLabels(selectedBodyId: string | null): ScreenLabel[] {
    const width = Math.max(this.domElement.clientWidth, 1);
    const height = Math.max(this.domElement.clientHeight, 1);
    const camDistFromOrigin = this.camera.position.length();
    const isMacroScale = camDistFromOrigin > 760;

    interface LabelCandidate {
      label: ScreenLabel;
      priority: number;
    }

    const candidates: LabelCandidate[] = [];

    for (let i = 0; i < this.bodies.length; i++) {
      const body = this.bodies[i];
      const handle = this.handles.get(body.id);
      if (!handle) continue;

      const isSelected = body.id === selectedBodyId;
      const isHovered = body.id === this.hoveredBodyId;

      // Never emit ghost labels for culled domains
      if (!this.isBodyActiveInDomain(body, handle)) {
        // Exception: allow the Sun landmark pin at Milky Way galaxy scale so users see
        // where the Solar System sits on the Orion–Cygnus Arm!
        const isOrionArmSunPin =
          body.id === 'sun' && isMacroScale && camDistFromOrigin < 3400;
        if (!isOrionArmSunPin) continue;
      }

      this.tmpPos.copy(handle.group.position);

      // Anchor enclosing container labels cleanly so they never stack over embedded cores
      if (body.type === 'universe') {
        this.tmpPos.set(0, 1450, 0);
      } else if (body.type === 'galaxy_group') {
        this.tmpPos.y += 420;
      } else if (body.type === 'asteroid_belt') {
        const rim = (body.ringInnerRadius ?? 90) * 0.78;
        this.tmpPos.x += rim;
        this.tmpPos.z += rim * 0.72;
        this.tmpPos.y += 3;
      }

      const dist = this.camera.position.distanceTo(this.tmpPos);

      if (!isSelected && !isHovered) {
        if (isMacroScale) {
          if (
            body.type === 'planet' ||
            body.type === 'dwarf_planet' ||
            body.type === 'moon' ||
            body.type === 'asteroid_belt'
          ) {
            continue;
          }
          if (body.type === 'universe' && camDistFromOrigin < 2600) continue;
          if (body.type === 'galaxy_group' && camDistFromOrigin < 1500) continue;
          if (body.id === 'virgo-supercluster' && camDistFromOrigin < 2100) continue;
        } else {
          if (body.type === 'universe' || body.type === 'galaxy_group') continue;
          if (body.type === 'moon') {
            const parentSelected = body.parentId !== null && body.parentId === selectedBodyId;
            const moonRange = body.id === 'moon' ? 165 : 95;
            if (!parentSelected && dist > moonRange) continue;
          } else if (body.type === 'asteroid_belt') {
            if (dist < 85 || dist > 420) continue;
          }
        }
      }

      // Hide label when skimming ultra-close to a compact body's surface
      if (
        body.type !== 'asteroid_belt' &&
        body.type !== 'universe' &&
        body.type !== 'galaxy_group' &&
        dist < body.radius * 1.9 &&
        !isHovered
      ) {
        continue;
      }

      this.tmpProj.copy(this.tmpPos).project(this.camera);
      if (this.tmpProj.z < -1 || this.tmpProj.z > 1) continue;

      const x = (this.tmpProj.x * 0.5 + 0.5) * width;
      const y = (-this.tmpProj.y * 0.5 + 0.5) * height;

      if (x < -40 || x > width + 40 || y < -30 || y > height + 30) continue;

      const priority = getLabelPriority(body, isSelected, isHovered, isMacroScale);

      candidates.push({
        priority,
        label: {
          id: body.id,
          name: body.name,
          englishName: body.englishName,
          type: body.type,
          x,
          y,
          visible: true,
          distance: dist,
          color: body.color,
          isSelected,
          isHovered,
        },
      });
    }

    candidates.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.label.distance - b.label.distance;
    });

    const accepted: ScreenLabel[] = [];
    const MIN_DX = 94;
    const MIN_DY = 26;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i].label;
      let overlaps = false;

      if (!cand.isSelected && !cand.isHovered) {
        for (let j = 0; j < accepted.length; j++) {
          const other = accepted[j];
          if (Math.abs(cand.x - other.x) < MIN_DX && Math.abs(cand.y - other.y) < MIN_DY) {
            overlaps = true;
            break;
          }
        }
      }

      if (!overlaps) {
        accepted.push(cand);
      }
    }

    return accepted;
  }

  public update(selectedBodyId: string | null): {
    hoveredBodyId: string | null;
    labels: ScreenLabel[];
  } {
    this.updateHoverVisuals();
    return {
      hoveredBodyId: this.hoveredBodyId,
      labels: this.projectLabels(selectedBodyId),
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unbindEvents();
    this.domElement.style.cursor = '';

    if (this.hoverRingGroup) {
      this.hoverRingGroup.parent?.remove(this.hoverRingGroup);
    }
    if (this.hoverRingOuter) {
      this.hoverRingOuter.geometry.dispose();
    }
    if (this.hoverRingMat) {
      this.hoverRingMat.dispose();
    }
    this.hoverRingGroup = null;
    this.hoverRingOuter = null;
    this.hoverRingMat = null;
  }
}
