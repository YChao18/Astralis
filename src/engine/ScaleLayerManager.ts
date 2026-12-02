import * as THREE from 'three';
import { BODY_MAP } from '../data/universeData';
import type { CelestialObjectHandle, ScaleDomain } from '../types/universe';

const ALL_DOMAINS: ScaleDomain[] = [
  'solar',
  'galactic_core',
  'interstellar',
  'galaxy',
  'local_group',
  'universe',
];

const GALACTIC_CENTER = new THREE.Vector3(-460, 14, -340);
const ORION_POS = new THREE.Vector3(260, -32, 220);

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Manages smooth cross-scale domain visibility & opacity so that objects from
 * incompatible astronomical scales never photobomb each other (e.g., Sagittarius A*
 * or Andromeda never hover behind Saturn in Solar System view, and foreground
 * nebulae/asteroids never clutter Earth's sky).
 */
export class ScaleLayerManager {
  private opacities: Record<ScaleDomain, number> = {
    solar: 1,
    galactic_core: 0,
    interstellar: 0,
    galaxy: 0,
    local_group: 0,
    universe: 0,
  };

  private targetOpacities: Record<ScaleDomain, number> = {
    solar: 1,
    galactic_core: 0,
    interstellar: 0,
    galaxy: 0,
    local_group: 0,
    universe: 0,
  };

  private activeTargetBodyId: string | null = null;
  private initialized = false;

  public setActiveTarget(bodyId: string | null): void {
    this.activeTargetBodyId = bodyId;
  }

  public getDomainOpacity(domain: ScaleDomain): number {
    return this.opacities[domain] ?? 1;
  }

  public isBodyInteractable = (bodyId: string): boolean => {
    const body = BODY_MAP[bodyId];
    if (!body) return false;
    return (this.opacities[body.domain] ?? 1) > 0.18;
  };

  public update(
    deltaTime: number,
    cameraPos: THREE.Vector3,
    handles: Map<string, CelestialObjectHandle>,
    selectedBodyId: string | null,
    followedBodyId: string | null
  ): void {
    const focusId = followedBodyId ?? this.activeTargetBodyId ?? selectedBodyId;
    const focusBody = focusId ? BODY_MAP[focusId] : null;
    const focusDomain: ScaleDomain | null = focusBody ? focusBody.domain : null;

    const distToSun = cameraPos.length();
    const distToCore = cameraPos.distanceTo(GALACTIC_CENTER);
    const distToOrion = cameraPos.distanceTo(ORION_POS);

    // -----------------------------------------------------------------------
    // Compute desired target opacities per ScaleDomain
    // -----------------------------------------------------------------------
    let solar = 1 - smoothstep(560, 1020, distToSun);
    let galacticCore = 0;
    let interstellar = 0;
    let galaxy = smoothstep(640, 1120, distToSun);
    let localGroup = smoothstep(1450, 2300, distToSun);
    let universe = smoothstep(3200, 4800, distToSun);

    if (focusDomain === 'galactic_core') {
      // Diving into Sagittarius A* at the TRUE Galactic Center
      galacticCore = 1.0;
      solar = 0.0;
      interstellar = 0.0;
      // Keep subtle Milky Way glow only while still approaching from afar; fade as we enter the core
      galaxy = smoothstep(110, 420, distToCore) * 0.55;
      localGroup = smoothstep(1900, 3000, distToCore) * 0.45;
      universe = 0.0;
    } else if (focusDomain === 'interstellar') {
      // Focusing Orion Nebula M42 along Orion Arm
      interstellar = 1.0;
      solar = 0.0;
      galacticCore = 0.0;
      galaxy = smoothstep(420, 950, distToOrion) * 0.65;
      localGroup = 0.0;
      universe = 0.0;
    } else if (focusDomain === 'solar') {
      // Strictly clean Solar System view — ZERO photobombing black holes, nebulae, or extragalactic spirals!
      galacticCore = 0.0;
      interstellar = 0.0;
      if (distToSun < 620) {
        solar = 1.0;
        galaxy = 0.0;
        localGroup = 0.0;
        universe = 0.0;
      }
    } else if (focusDomain === 'galaxy') {
      // Milky Way overview: show dense 4-layer spiral, smoothly hand off if user scrolls in or out
      galaxy = 1.0;
      solar = 1 - smoothstep(420, 820, distToSun);
      galacticCore = 0.0;
      interstellar = 0.0;
      localGroup = smoothstep(1350, 2250, distToCore);
      universe = smoothstep(3200, 4800, distToSun);
    } else if (focusDomain === 'local_group') {
      // Local Group / Andromeda M31 / Triangulum M33
      localGroup = 1.0;
      galaxy = 1.0; // Milky Way is a Local Group primary!
      solar = 1 - smoothstep(420, 760, distToSun);
      galacticCore = 0.0;
      interstellar = 0.0;
      universe = smoothstep(3200, 4800, distToSun);
    } else if (focusDomain === 'universe') {
      // Observable Universe Cosmic Web & Virgo Supercluster (allows zooming all the way back into Solar System)
      universe = smoothstep(900, 2400, distToSun);
      localGroup = smoothstep(650, 1500, distToSun) * 0.92;
      galaxy = smoothstep(550, 1100, distToSun) * 0.85;
      solar = 1 - smoothstep(460, 860, distToSun);
      galacticCore = 0.0;
      interstellar = 0.0;
    } else {
      // Unfocused free roaming: reveal Galactic Core / Orion Nebula only when genuinely close to them
      if (distToSun > 320 && distToCore < 220) {
        galacticCore = 1 - smoothstep(130, 220, distToCore);
        solar *= 1 - galacticCore;
      }
      if (distToSun > 280 && distToOrion < 210) {
        interstellar = 1 - smoothstep(120, 210, distToOrion);
        solar *= 1 - interstellar;
      }
    }

    // Softly dampen Milky Way disk slightly at extreme cosmological scale so Cosmic Web shines
    if (distToSun > 5500 && focusDomain !== 'galaxy') {
      galaxy *= 0.75;
    }

    this.targetOpacities.solar = THREE.MathUtils.clamp(solar, 0, 1);
    this.targetOpacities.galactic_core = THREE.MathUtils.clamp(galacticCore, 0, 1);
    this.targetOpacities.interstellar = THREE.MathUtils.clamp(interstellar, 0, 1);
    this.targetOpacities.galaxy = THREE.MathUtils.clamp(galaxy, 0, 1);
    this.targetOpacities.local_group = THREE.MathUtils.clamp(localGroup, 0, 1);
    this.targetOpacities.universe = THREE.MathUtils.clamp(universe, 0, 1);

    // Smooth exponential cross-fade (snap immediately on very first frame)
    const alpha = this.initialized ? 1 - Math.exp(-Math.max(deltaTime, 0.001) * 5.0) : 1.0;
    this.initialized = true;

    for (const domain of ALL_DOMAINS) {
      const next = THREE.MathUtils.lerp(this.opacities[domain], this.targetOpacities[domain], alpha);
      this.opacities[domain] = next < 0.003 ? 0 : next > 0.997 ? 1 : next;
    }

    // Compute inner-planet close-up attenuation for the Main Asteroid Belt so close orbital/surface
    // views of Earth/Mercury/Venus/Mars/Moon have a pristine, clutter-free starfield sky.
    let asteroidBeltMultiplier = 1.0;
    if (
      focusBody &&
      (focusBody.id === 'mercury' ||
        focusBody.id === 'venus' ||
        focusBody.id === 'earth' ||
        focusBody.id === 'moon' ||
        focusBody.id === 'mars')
    ) {
      const focusHandle = handles.get(focusBody.id);
      if (focusHandle) {
        const distToFocus = cameraPos.distanceTo(focusHandle.group.position);
        const fadeStart = Math.max(focusBody.radius * 4.5, 16);
        const fadeEnd = Math.max(focusBody.radius * 10.5, 42);
        asteroidBeltMultiplier = smoothstep(fadeStart, fadeEnd, distToFocus);
      }
    }

    // Apply domain opacities to all CelestialObjectHandles
    for (const handle of handles.values()) {
      let opacity = this.opacities[handle.body.domain] ?? 1;
      if (handle.body.type === 'asteroid_belt') {
        opacity *= asteroidBeltMultiplier;
      }
      handle.group.userData.domainOpacity = opacity;
      if (handle.setDomainOpacity) {
        handle.setDomainOpacity(opacity);
      } else {
        handle.group.visible = opacity > 0.005;
      }
    }
  }
}
