import * as THREE from 'three';
import type { CelestialBody, CelestialObjectHandle } from '../../types/universe';

interface OrbitPrecomputed {
  body: CelestialBody;
  a: number;
  b: number;
  e: number;
  cosInc: number;
  sinInc: number;
  cosNode: number;
  sinNode: number;
  hasOrbit: boolean;
}

interface OrbitVisual {
  bodyId: string;
  bodyType: CelestialBody['type'];
  parentId: string | null;
  orbitRadius: number;
  line: THREE.LineLoop;
  material: THREE.LineBasicMaterial;
  baseColor: THREE.Color;
  accentColor: THREE.Color;
  baseOpacity: number;
  currentOpacity: number;
  currentColor: THREE.Color;
}

const DEFAULT_PLANET_ORBIT_COLOR = new THREE.Color('#7ca8dc');
const DEFAULT_DWARF_ORBIT_COLOR = new THREE.Color('#8e92c8');
const DEFAULT_MOON_ORBIT_COLOR = new THREE.Color('#6488b5');
const HOVER_ORBIT_COLOR = new THREE.Color('#bfe4ff');

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes deterministic, hierarchical Kepler-inspired orbital mechanics across the
 * full astronomical hierarchy (universe -> galaxy_group -> galaxy -> star ->
 * planet / dwarf_planet / asteroid_belt -> moon) and manages translucent orbital
 * trajectory lines with smooth camera-distance fading at Galaxy/Universe scales.
 *
 * Supports prograde & retrograde orbits (e.g., Triton), high eccentricities &
 * inclinations (Mercury, Moon, Pluto), and forward/paused/reverse simulation.
 */
export class OrbitalMechanics {
  private bodyMap = new Map<string, CelestialBody>();
  private orderedBodies: OrbitPrecomputed[] = [];
  private worldPositions = new Map<string, THREE.Vector3>();

  private scene: THREE.Scene;
  private orbitGroup: THREE.Group;
  private orbitVisuals = new Map<string, OrbitVisual>();

  private showOrbits = true;
  private masterOpacity = 1;
  private selectedBodyId: string | null = null;
  private hoveredBodyId: string | null = null;

  private tmpColor = new THREE.Color();
  private tmpLocal = new THREE.Vector3();
  private originVec = new THREE.Vector3(0, 0, 0);

  constructor(bodies: CelestialBody[], scene: THREE.Scene) {
    this.scene = scene;
    this.orbitGroup = new THREE.Group();
    this.orbitGroup.name = 'OrbitalTrajectories';
    this.scene.add(this.orbitGroup);

    for (const body of bodies) {
      this.bodyMap.set(body.id, body);
      const initPos = body.fixedPosition
        ? new THREE.Vector3(body.fixedPosition[0], body.fixedPosition[1], body.fixedPosition[2])
        : new THREE.Vector3();
      this.worldPositions.set(body.id, initPos);
    }

    // Topological sort (parents always evaluated before children)
    const visited = new Set<string>();
    const sorted: CelestialBody[] = [];
    const visit = (body: CelestialBody) => {
      if (visited.has(body.id)) return;
      if (body.parentId) {
        const parent = this.bodyMap.get(body.parentId);
        if (parent) visit(parent);
      }
      visited.add(body.id);
      sorted.push(body);
    };
    for (const body of bodies) {
      visit(body);
    }

    // Precompute orbital parameters & build trajectory lines
    for (let i = 0; i < sorted.length; i++) {
      const body = sorted[i];
      const hasOrbit = body.orbitRadius > 0 && body.type !== 'asteroid_belt';
      const a = body.orbitRadius;
      const e = THREE.MathUtils.clamp(body.orbitEccentricity, 0, 0.75);
      const b = a * Math.sqrt(Math.max(0.01, 1 - e * e));
      const inc = body.orbitInclination;
      // Deterministic ascending node longitude per body for natural 3D orbital planes
      const node = hasOrbit ? (body.initialAngle * 0.73 + i * 0.41) : 0;

      const pre: OrbitPrecomputed = {
        body,
        a,
        b,
        e,
        cosInc: Math.cos(inc),
        sinInc: Math.sin(inc),
        cosNode: Math.cos(node),
        sinNode: Math.sin(node),
        hasOrbit,
      };
      this.orderedBodies.push(pre);

      if (hasOrbit) {
        this.createOrbitLine(pre);
      }
    }
  }

  /**
   * Solve Kepler's equation E - e * sin(E) = M via Newton-Raphson.
   * Continuous & jump-free for prograde/retrograde orbits and forward/reverse time.
   */
  private solveKepler(meanAnomaly: number, e: number): number {
    if (e < 1e-4) return meanAnomaly;
    const twoPi = Math.PI * 2;
    let m = meanAnomaly % twoPi;
    if (m > Math.PI) m -= twoPi;
    else if (m < -Math.PI) m += twoPi;

    let E = m + e * Math.sin(m);
    for (let i = 0; i < 5; i++) {
      const f = E - e * Math.sin(E) - m;
      const df = 1 - e * Math.cos(E);
      E -= f / df;
    }
    return E;
  }

  /**
   * Compute local 3D orbital offset relative to parent focus at eccentric anomaly E.
   */
  private computeOrbitOffset(
    pre: OrbitPrecomputed,
    eccentricAnomaly: number,
    out: THREE.Vector3
  ): THREE.Vector3 {
    const xOrb = pre.a * (Math.cos(eccentricAnomaly) - pre.e);
    const zOrb = pre.b * Math.sin(eccentricAnomaly);

    // Tilt by orbital inclination around X axis
    const yInc = -zOrb * pre.sinInc;
    const zInc = zOrb * pre.cosInc;

    // Rotate by ascending node around Y axis
    const x = xOrb * pre.cosNode - zInc * pre.sinNode;
    const z = xOrb * pre.sinNode + zInc * pre.cosNode;

    return out.set(x, yInc, z);
  }

  private createOrbitLine(pre: OrbitPrecomputed): void {
    const { body } = pre;
    const isMoon = body.type === 'moon';
    const isDwarf = body.type === 'dwarf_planet';
    const segments = isMoon ? 96 : isDwarf ? 192 : 160;
    const positions = new Float32Array(segments * 3);
    const pt = new THREE.Vector3();

    for (let i = 0; i < segments; i++) {
      const E = (i / segments) * Math.PI * 2;
      this.computeOrbitOffset(pre, E, pt);
      positions[i * 3] = pt.x;
      positions[i * 3 + 1] = pt.y;
      positions[i * 3 + 2] = pt.z;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const baseColor = (
      isMoon
        ? DEFAULT_MOON_ORBIT_COLOR
        : isDwarf
          ? DEFAULT_DWARF_ORBIT_COLOR
          : DEFAULT_PLANET_ORBIT_COLOR
    ).clone();
    const accentColor = new THREE.Color(body.color).lerp(new THREE.Color('#dbeeff'), 0.45);
    const baseOpacity = isMoon ? 0.14 : isDwarf ? 0.15 : 0.18;

    const material = new THREE.LineBasicMaterial({
      color: baseColor.clone(),
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const line = new THREE.LineLoop(geometry, material);
    line.frustumCulled = false;
    line.renderOrder = 1;
    line.name = `orbit-${body.id}`;
    this.orbitGroup.add(line);

    this.orbitVisuals.set(body.id, {
      bodyId: body.id,
      bodyType: body.type,
      parentId: body.parentId,
      orbitRadius: body.orbitRadius,
      line,
      material,
      baseColor,
      accentColor,
      baseOpacity,
      currentOpacity: baseOpacity,
      currentColor: baseColor.clone(),
    });
  }

  public updatePositions(
    simTime: number,
    handles: Map<string, CelestialObjectHandle>,
    camera?: THREE.Camera,
    solarDomainOpacity = 1,
    deltaTime = 1 / 60
  ): void {
    // 1. Update hierarchical world positions in topological order
    for (let i = 0; i < this.orderedBodies.length; i++) {
      const pre = this.orderedBodies[i];
      const { body } = pre;
      const worldPos = this.worldPositions.get(body.id)!;

      if (body.fixedPosition) {
        worldPos.set(body.fixedPosition[0], body.fixedPosition[1], body.fixedPosition[2]);
      } else if (body.type === 'asteroid_belt') {
        const parentPos = body.parentId ? this.worldPositions.get(body.parentId) : undefined;
        if (parentPos) {
          worldPos.copy(parentPos);
        } else {
          worldPos.set(0, 0, 0);
        }
      } else if (pre.hasOrbit) {
        const meanAnomaly = body.initialAngle + simTime * body.orbitSpeed;
        const E = this.solveKepler(meanAnomaly, pre.e);
        this.computeOrbitOffset(pre, E, this.tmpLocal);

        const parentPos = body.parentId ? this.worldPositions.get(body.parentId) : undefined;
        if (parentPos) {
          worldPos.copy(parentPos).add(this.tmpLocal);
        } else {
          worldPos.copy(this.tmpLocal);
        }
      } else {
        const parentPos = body.parentId ? this.worldPositions.get(body.parentId) : undefined;
        if (parentPos) {
          worldPos.copy(parentPos);
        }
      }

      const handle = handles.get(body.id);
      if (handle) {
        handle.group.position.copy(worldPos);
      }
    }

    // 2. Smoothly update orbit trajectory positions, highlights, and domain/distance fade
    const dt = Math.min(Math.max(deltaTime, 0.001), 0.1);
    const masterAlpha = 1 - Math.exp(-9.5 * dt);
    const visualAlpha = 1 - Math.exp(-10 * dt);

    const domainClamp = THREE.MathUtils.clamp(solarDomainOpacity, 0, 1);
    const targetMaster = this.showOrbits ? domainClamp : 0;
    this.masterOpacity += (targetMaster - this.masterOpacity) * masterAlpha;
    if (Math.abs(targetMaster - this.masterOpacity) < 0.002) {
      this.masterOpacity = targetMaster;
    }
    this.orbitGroup.visible = this.masterOpacity > 0.003;

    if (!this.orbitGroup.visible) return;

    const camPos = camera ? camera.position : null;

    for (const visual of this.orbitVisuals.values()) {
      const parentPos = visual.parentId
        ? (this.worldPositions.get(visual.parentId) ?? this.originVec)
        : this.originVec;

      // Keep orbit rings centered on moving parents (critical for Earth's Moon, Galilean moons, Titan, Triton)
      visual.line.position.copy(parentPos);

      const isSelected = visual.bodyId === this.selectedBodyId;
      const isHovered = visual.bodyId === this.hoveredBodyId;
      const isChildOfSelected = visual.parentId !== null && visual.parentId === this.selectedBodyId;

      // Camera-distance fade: gracefully dissolve Solar System orbit rings at Galaxy/Universe scales
      // and dissolve moon orbits when zoomed far out to the full Solar System.
      let distanceFade = 1;
      if (camPos) {
        const distToParent = camPos.distanceTo(parentPos);
        if (visual.bodyType === 'moon') {
          if (!isSelected && !isHovered && !isChildOfSelected) {
            distanceFade = 1 - smoothstep(140, 340, distToParent);
          } else {
            distanceFade = 1 - smoothstep(550, 1050, distToParent);
          }
        } else {
          // Planets & dwarf planets around the Sun
          const fadeStart = isSelected || isHovered ? 900 : 620;
          const fadeEnd = isSelected || isHovered ? 1650 : 1280;
          distanceFade = 1 - smoothstep(fadeStart, fadeEnd, distToParent);
        }
      }

      let targetOpacity = visual.baseOpacity;
      if (isSelected) {
        targetOpacity = 0.68;
        this.tmpColor.copy(visual.accentColor);
      } else if (isHovered) {
        targetOpacity = 0.48;
        this.tmpColor.copy(HOVER_ORBIT_COLOR);
      } else if (isChildOfSelected) {
        targetOpacity = 0.34;
        this.tmpColor.copy(visual.baseColor).lerp(HOVER_ORBIT_COLOR, 0.35);
      } else {
        this.tmpColor.copy(visual.baseColor);
      }

      const finalTargetOpacity = targetOpacity * this.masterOpacity * distanceFade;
      visual.currentOpacity += (finalTargetOpacity - visual.currentOpacity) * visualAlpha;
      visual.currentColor.lerp(this.tmpColor, visualAlpha);

      visual.line.visible = visual.currentOpacity > 0.004;
      visual.material.opacity = visual.currentOpacity;
      visual.material.color.copy(visual.currentColor);
    }
  }

  public getWorldPosition(bodyId: string, out = new THREE.Vector3()): THREE.Vector3 {
    const pos = this.worldPositions.get(bodyId);
    if (pos) {
      return out.copy(pos);
    }
    return out.set(0, 0, 0);
  }

  public getParentStarPosition(bodyId: string, out = new THREE.Vector3()): THREE.Vector3 {
    let cur = this.bodyMap.get(bodyId);
    while (cur && cur.parentId) {
      const parent = this.bodyMap.get(cur.parentId);
      if (!parent) break;
      if (parent.type === 'star' || parent.type === 'blackhole') {
        return this.getWorldPosition(parent.id, out);
      }
      cur = parent;
    }
    return out.set(0, 0, 0);
  }

  public setShowOrbits(visible: boolean): void {
    this.showOrbits = visible;
  }

  public setSelectedBody(bodyId: string | null): void {
    this.selectedBodyId = bodyId;
  }

  public setHoveredBody(bodyId: string | null): void {
    this.hoveredBodyId = bodyId;
  }

  public dispose(): void {
    for (const visual of this.orbitVisuals.values()) {
      visual.line.geometry.dispose();
      visual.material.dispose();
    }
    this.orbitVisuals.clear();
    this.scene.remove(this.orbitGroup);
  }
}
