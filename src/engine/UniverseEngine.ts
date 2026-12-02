import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import {
  BODY_MAP,
  CELESTIAL_BODIES,
  INITIAL_CAMERA_POSITION,
  INITIAL_CAMERA_TARGET,
  TOUR_STOPS,
} from '../data/universeData';
import type {
  BackdropHandle,
  CameraMode,
  CelestialBody,
  CelestialObjectHandle,
  CoordinatesInfo,
  EngineAPI,
  EngineCallbacks,
  HoverInfo,
  QualityLevel,
  ScaleLevel,
  ScreenLabel,
  SimState,
} from '../types/universe';
import { QualityManager } from './QualityManager';
import { ScaleLayerManager } from './ScaleLayerManager';
import { createCelestialObject, createSpaceBackdrop } from './objects/CelestialFactory';
import { OrbitalMechanics } from './systems/OrbitalMechanics';
import { CameraController } from './systems/CameraController';
import { InteractionManager } from './systems/InteractionManager';
import { AutoTourController, type TourStateUpdate } from './systems/AutoTourController';

const BASE_SIM_EPOCH = new Date('2026-01-01T00:00:00Z').getTime();
const MS_PER_SIM_SECOND = 86_400_000 * 1.5; // 1.5 Earth days per sim second at 1x
const HUD_EMIT_INTERVAL = 1 / 18; // ~18 Hz throttled React updates

const SpaceEngineOpticalShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uWarpFactor: { value: 0.0 },
    uVignetteStrength: { value: 0.14 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uWarpFactor;
    uniform float uVignetteStrength;
    varying vec2 vUv;

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Zero chromatic aberration at rest; subtle radial optical prism shift only during fast warps
      float ca = uWarpFactor * 0.0045 * r2;
      vec2 offset = centered * ca;

      float r = texture2D(tDiffuse, vUv + offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - offset).b;
      vec3 col = vec3(r, g, b);

      // Subtle SpaceEngine filmic corner vignette (keeps center 100% crisp)
      float dist = length(centered) * 1.4142;
      float vig = 1.0 - smoothstep(0.58, 1.25, dist) * uVignetteStrength;
      col *= vig;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class UniverseEngine implements EngineAPI {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composerTarget: THREE.WebGLRenderTarget;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private outputPass: OutputPass;
  private opticalPass: ShaderPass;

  private qualityManager: QualityManager;
  private scaleLayerManager: ScaleLayerManager;
  private backdrop: BackdropHandle;
  private handles = new Map<string, CelestialObjectHandle>();
  private illuminatorIds = new Map<string, string | null>();
  private orbitalMechanics: OrbitalMechanics;
  private cameraController: CameraController;
  private interactionManager: InteractionManager;
  private tourController: AutoTourController;
  private resizeObserver: ResizeObserver | null = null;

  private rafId: number | null = null;
  private disposed = false;
  private contextLost = false;
  private lastFrameTime = 0;
  private elapsedTime = 0;
  private simTime = 0;
  private hudEmitTimer = 0;
  private stateDirty = true;

  private playing = true;
  private timeScale = 1;
  private selectedBodyId: string | null = null;
  private hoveredBodyId: string | null = null;
  private showOrbits = true;
  private showLabels = true;
  private showHud = true;

  private tourState: TourStateUpdate = {
    active: false,
    stopIndex: 0,
    totalStops: TOUR_STOPS.length,
    caption: null,
    bodyName: null,
    bodyId: null,
  };

  private latestLabels: ScreenLabel[] = [];
  private labelsClearedEmitted = false;
  private lastEmittedCoords: CoordinatesInfo | null = null;
  private lastEmittedFps = -1;
  private lastEmittedSimMinute = -1;
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();
  private tmpVecC = new THREE.Vector3();
  private followPosScratch = new THREE.Vector3();
  private sunLight: THREE.PointLight;
  private sgrLight: THREE.PointLight;
  private orionLight: THREE.PointLight;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.qualityManager = new QualityManager('auto');
    this.scaleLayerManager = new ScaleLayerManager();
    const profile = this.qualityManager.getProfile();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(profile.pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Scene & Camera (dynamic near plane + 42,000 far plane for Observable Universe)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#02040a');

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.35, 42000);
    this.camera.position.set(...INITIAL_CAMERA_POSITION);
    this.camera.lookAt(...INITIAL_CAMERA_TARGET);

    // Lighting rig aligned with true astronomical coordinates
    const ambientLight = new THREE.AmbientLight('#446090', 0.32);
    this.scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight('#8cb8ff', '#141828', 0.25);
    this.scene.add(hemiLight);

    this.sunLight = new THREE.PointLight('#ffdfaa', 3.5, 1100, 0.65);
    this.sunLight.position.set(0, 0, 0);
    this.scene.add(this.sunLight);

    const sgrFixed = BODY_MAP['sagittarius-a']?.fixedPosition ?? [-460, 14, -340];
    this.sgrLight = new THREE.PointLight('#ffb060', 0, 700, 0.75);
    this.sgrLight.position.set(sgrFixed[0], sgrFixed[1], sgrFixed[2]);
    this.scene.add(this.sgrLight);

    const orionFixed = BODY_MAP['orion-nebula']?.fixedPosition ?? [260, -32, 220];
    this.orionLight = new THREE.PointLight('#8bc8ff', 0, 650, 0.75);
    this.orionLight.position.set(orionFixed[0], orionFixed[1], orionFixed[2]);
    this.scene.add(this.orionLight);

    // Post-processing pipeline (HDR HalfFloat target + selective Bloom + Output + SpaceEngine Optical Pass)
    this.composerTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(profile.pixelRatio);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      profile.bloomStrength,
      profile.bloomRadius,
      profile.bloomThreshold
    );
    this.bloomPass.enabled = profile.bloomEnabled;
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.opticalPass = new ShaderPass(SpaceEngineOpticalShader);
    this.composer.addPass(this.opticalPass);

    // Space Backdrop (Gaia-style multi-magnitude parallax stars + Milky Way sky band)
    this.backdrop = createSpaceBackdrop(profile.level);
    this.scene.add(this.backdrop.group);

    // Build all celestial objects & precompute illuminator lookup once
    for (const body of CELESTIAL_BODIES) {
      const handle = createCelestialObject(body, profile.level);
      handle.group.userData.bodyId = body.id;
      handle.group.userData.domain = body.domain;
      if (handle.pickTarget) {
        handle.pickTarget.userData.bodyId = body.id;
      }
      if (
        body.type === 'planet' ||
        body.type === 'dwarf_planet' ||
        body.type === 'moon' ||
        body.type === 'asteroid_belt'
      ) {
        handle.group.userData.lightPosition = new THREE.Vector3();
        this.illuminatorIds.set(body.id, this.findIlluminatorId(body));
      }
      this.handles.set(body.id, handle);
      this.scene.add(handle.group);
    }

    // Systems
    this.orbitalMechanics = new OrbitalMechanics(CELESTIAL_BODIES, this.scene);
    this.scaleLayerManager.update(0, this.camera.position, this.handles, null, null);
    this.orbitalMechanics.updatePositions(
      this.simTime,
      this.handles,
      this.camera,
      this.scaleLayerManager.getDomainOpacity('solar'),
      1 / 60
    );
    this.orbitalMechanics.setShowOrbits(this.showOrbits);

    this.cameraController = new CameraController(
      this.camera,
      this.renderer.domElement,
      () => {
        if (this.tourController.isActive()) {
          this.tourController.stop();
        }
      }
    );

    const interactionCallbacks = {
      onHover: (hover: HoverInfo | null) => {
        const nextId = hover ? hover.body.id : null;
        if (nextId !== this.hoveredBodyId) {
          this.hoveredBodyId = nextId;
          this.orbitalMechanics.setHoveredBody(nextId);
        }
        this.callbacks.onHoverChange(hover);
      },
      onSelect: (bodyId: string | null, doubleClick: boolean) => {
        if (bodyId) {
          this.selectBody(bodyId, doubleClick);
        } else if (!doubleClick) {
          this.selectBody(null, false);
        }
      },
      isBodyInteractable: this.scaleLayerManager.isBodyInteractable,
    };

    this.interactionManager = new InteractionManager(
      this.camera,
      this.renderer.domElement,
      CELESTIAL_BODIES,
      this.handles,
      interactionCallbacks
    );

    this.tourController = new AutoTourController(
      TOUR_STOPS,
      CELESTIAL_BODIES,
      this.cameraController,
      (id) => this.getBodyWorldPosition(id),
      (update) => {
        this.tourState = update;
        if (update.active && update.bodyId) {
          this.selectedBodyId = update.bodyId;
          this.scaleLayerManager.setActiveTarget(update.bodyId);
          this.orbitalMechanics.setSelectedBody(update.bodyId);
        } else if (!update.active) {
          this.scaleLayerManager.setActiveTarget(this.selectedBodyId);
        }
        this.stateDirty = true;
        this.emitSimState();
      }
    );

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    } else {
      window.addEventListener('resize', this.handleResize);
    }
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.emitSimState();

    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  private findIlluminatorId(body: CelestialBody): string | null {
    let cur: CelestialBody | undefined = body;
    while (cur && cur.parentId) {
      const parent: CelestialBody | undefined = BODY_MAP[cur.parentId];
      if (!parent) break;
      if (parent.type === 'star' || parent.type === 'blackhole') {
        return parent.id;
      }
      cur = parent;
    }
    return null;
  }

  private getBodyWorldPosition = (id: string): THREE.Vector3 | null => {
    const handle = this.handles.get(id);
    if (!handle) return null;
    return this.orbitalMechanics.getWorldPosition(id, new THREE.Vector3());
  };

  private getBodyWorldPositionFast = (id: string): THREE.Vector3 | null => {
    const handle = this.handles.get(id);
    if (!handle) return null;
    return this.orbitalMechanics.getWorldPosition(id, this.followPosScratch);
  };

  private handleVisibilityChange = (): void => {
    if (!document.hidden) {
      this.lastFrameTime = performance.now();
      this.qualityManager.resetSampling();
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private handleContextRestored = (): void => {
    this.contextLost = false;
    this.lastFrameTime = performance.now();
    this.qualityManager.resetSampling();
    this.handleResize();
  };

  private applyQualityProfile(): void {
    const profile = this.qualityManager.getProfile();
    this.renderer.setPixelRatio(profile.pixelRatio);
    this.composer.setPixelRatio(profile.pixelRatio);
    this.bloomPass.strength = profile.bloomStrength;
    this.bloomPass.radius = profile.bloomRadius;
    this.bloomPass.threshold = profile.bloomThreshold;
    this.bloomPass.enabled = profile.bloomEnabled;

    this.backdrop.setQuality(profile.level);
    for (const handle of this.handles.values()) {
      handle.setQuality?.(profile.level);
    }
    this.stateDirty = true;
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  };

  private updateDynamicNearPlane(): void {
    const nextNear = this.cameraController.getSuggestedNearPlane();
    if (Math.abs(nextNear - this.camera.near) / Math.max(this.camera.near, 0.01) > 0.08) {
      this.camera.near = nextNear;
      this.camera.updateProjectionMatrix();
    }
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    if (this.contextLost) {
      this.lastFrameTime = now;
      return;
    }

    const deltaTime = Math.min(Math.max((now - this.lastFrameTime) / 1000, 0.0001), 0.1);
    this.lastFrameTime = now;
    this.elapsedTime += deltaTime;

    const simDelta = this.playing ? deltaTime * this.timeScale : 0;
    this.simTime += simDelta;

    // 1. Quality / FPS monitoring
    const qTick = this.qualityManager.tick(deltaTime);
    if (qTick.changed) {
      this.applyQualityProfile();
    }

    // 2. Auto-Tour & Camera update
    this.tourController.update(deltaTime);
    this.cameraController.update(deltaTime, this.getBodyWorldPositionFast);
    this.updateDynamicNearPlane();

    // 3. Cross-scale domain isolation & smooth opacity blending
    this.scaleLayerManager.update(
      deltaTime,
      this.camera.position,
      this.handles,
      this.selectedBodyId,
      this.cameraController.getFollowedBodyId()
    );

    const solarOpacity = this.scaleLayerManager.getDomainOpacity('solar');
    const coreOpacity = this.scaleLayerManager.getDomainOpacity('galactic_core');
    const interstellarOpacity = this.scaleLayerManager.getDomainOpacity('interstellar');

    // Modulate domain-specific point lights so inactive domains never bleed light
    this.sunLight.intensity = 3.5 * solarOpacity;
    this.sgrLight.intensity = 3.6 * coreOpacity;
    this.orionLight.intensity = 2.8 * interstellarOpacity;

    // 4. Orbital positions (passing camera + solar domain opacity + deltaTime for smooth orbit fade)
    this.orbitalMechanics.updatePositions(
      this.simTime,
      this.handles,
      this.camera,
      solarOpacity,
      deltaTime
    );

    // 5. Update backdrop, hover visuals (60fps), & visible celestial objects
    this.backdrop.update(this.elapsedTime, this.camera);
    this.interactionManager.updateHoverVisuals(deltaTime);

    for (const handle of this.handles.values()) {
      if (!handle.group.visible) continue;
      const lightPos = handle.group.userData.lightPosition as THREE.Vector3 | undefined;
      if (lightPos) {
        const starId = this.illuminatorIds.get(handle.body.id);
        if (starId) {
          this.orbitalMechanics.getWorldPosition(starId, lightPos);
        } else {
          lightPos.set(0, 0, 0);
        }
      }
      handle.update(this.elapsedTime, deltaTime, this.camera, simDelta);
    }

    // 6. Optical post-processing uniforms & Render
    this.opticalPass.uniforms.uWarpFactor.value = this.cameraController.getWarpFactor();

    if (this.bloomPass.enabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // 7. Throttled & diffed HUD / Labels / Coordinates emission (~18Hz)
    this.hudEmitTimer += deltaTime;
    if (this.hudEmitTimer >= HUD_EMIT_INTERVAL) {
      this.hudEmitTimer = 0;

      if (this.showLabels && this.showHud) {
        this.latestLabels = this.interactionManager.projectLabels(this.selectedBodyId);
        this.labelsClearedEmitted = false;
        this.callbacks.onLabelsChange(this.latestLabels);
      } else if (!this.labelsClearedEmitted) {
        this.latestLabels = [];
        this.labelsClearedEmitted = true;
        this.callbacks.onLabelsChange([]);
      }

      if (this.showHud) {
        const nextCoords = this.computeCoordinates();
        if (!this.coordsEqual(this.lastEmittedCoords, nextCoords)) {
          this.lastEmittedCoords = nextCoords;
          this.callbacks.onCoordinatesChange(nextCoords);
        }
      }

      const currentFps = this.qualityManager.getFps();
      const currentSimMinute = Math.floor(
        (BASE_SIM_EPOCH + this.simTime * MS_PER_SIM_SECOND) / 60_000
      );
      if (
        this.stateDirty ||
        currentFps !== this.lastEmittedFps ||
        (this.playing && currentSimMinute !== this.lastEmittedSimMinute)
      ) {
        this.emitSimState();
      }
    } else if (this.stateDirty) {
      this.emitSimState();
    }
  };

  private coordsEqual(a: CoordinatesInfo | null, b: CoordinatesInfo): boolean {
    if (!a) return false;
    return (
      a.ra === b.ra &&
      a.dec === b.dec &&
      a.sector === b.sector &&
      a.distanceToTarget === b.distanceToTarget &&
      a.speedLabel === b.speedLabel &&
      a.scaleLevel === b.scaleLevel
    );
  }

  private computeCoordinates(): CoordinatesInfo {
    const camPos = this.camera.position;
    const target = this.cameraController.getTarget(this.tmpVecC);
    const distUnits = camPos.distanceTo(target);

    // Compute astronomical Right Ascension & Declination from camera direction
    this.tmpVecA.copy(camPos).normalize();
    const decDeg = THREE.MathUtils.radToDeg(
      Math.asin(THREE.MathUtils.clamp(this.tmpVecA.y, -1, 1))
    );
    let raHours = (THREE.MathUtils.radToDeg(Math.atan2(this.tmpVecA.z, this.tmpVecA.x)) + 360) % 360;
    raHours = raHours / 15;
    const raH = Math.floor(raHours);
    const raM = Math.floor((raHours - raH) * 60);
    const raS = Math.floor(((raHours - raH) * 60 - raM) * 60);
    const decSign = decDeg >= 0 ? '+' : '-';
    const decAbs = Math.abs(decDeg);
    const decD = Math.floor(decAbs);
    const decM = Math.floor((decAbs - decD) * 60);

    const ra = `${String(raH).padStart(2, '0')}h ${String(raM).padStart(2, '0')}m ${String(raS).padStart(2, '0')}s`;
    const dec = `${decSign}${String(decD).padStart(2, '0')}° ${String(decM).padStart(2, '0')}'`;

    // Determine active cosmic sector from domain opacities & scale
    const scaleLevel = this.cameraController.getScaleLevel();
    const coreOpacity = this.scaleLayerManager.getDomainOpacity('galactic_core');
    const interstellarOpacity = this.scaleLayerManager.getDomainOpacity('interstellar');
    const localGroupOpacity = this.scaleLayerManager.getDomainOpacity('local_group');
    const universeOpacity = this.scaleLayerManager.getDomainOpacity('universe');

    let sector = 'SOLAR SYSTEM // ORION ARM';
    if (coreOpacity > 0.5) {
      sector = 'GALACTIC CORE // SGR A*';
    } else if (interstellarOpacity > 0.5) {
      sector = 'ORION ARM // M42 NEBULA';
    } else if (scaleLevel === 'universe' || universeOpacity > 0.6) {
      sector = 'OBSERVABLE UNIVERSE // ΛCDM';
    } else if (scaleLevel === 'galaxy' || localGroupOpacity > 0.55) {
      sector =
        localGroupOpacity > 0.55 || camPos.length() > 1900
          ? 'LOCAL GROUP // MW–M31'
          : 'MILKY WAY GALAXY';
    } else {
      const sgrFixed = BODY_MAP['sagittarius-a']?.fixedPosition ?? [-460, 14, -340];
      const dSgr = camPos.distanceTo(this.tmpVecB.set(sgrFixed[0], sgrFixed[1], sgrFixed[2]));
      if (dSgr < 200 && coreOpacity > 0.2) sector = 'GALACTIC CORE // SGR A*';
    }

    // Format distance cleanly across all 5 cosmic scales
    let distanceToTarget: string;
    if (distUnits > 3200) {
      distanceToTarget = `${(distUnits * 0.014).toFixed(1)} Gly`;
    } else if (distUnits > 1250) {
      distanceToTarget = `${(distUnits * 0.0022).toFixed(2)} Mly`;
    } else if (distUnits > 450) {
      distanceToTarget = `${(distUnits * 0.048).toFixed(1)} kly`;
    } else if (distUnits > 38) {
      distanceToTarget = `${(distUnits * 0.028).toFixed(2)} AU`;
    } else {
      distanceToTarget = `${Math.round(distUnits * 3200).toLocaleString()} km`;
    }

    const speed = this.cameraController.getSpeed();
    let speedLabel = '0.00 c';
    if (speed > 260) speedLabel = `${(speed * 0.05).toFixed(1)} Mly/s`;
    else if (speed > 120) speedLabel = `${(speed * 0.08).toFixed(1)} ly/s`;
    else if (speed > 5) speedLabel = `${(speed * 0.04).toFixed(2)} c`;
    else if (speed > 0.2) speedLabel = `${Math.round(speed * 1200)} km/s`;

    return {
      ra,
      dec,
      sector,
      distanceToTarget,
      speedLabel,
      scaleLevel,
    };
  }

  private emitSimState(): void {
    this.stateDirty = false;
    const simMs = BASE_SIM_EPOCH + this.simTime * MS_PER_SIM_SECOND;
    const fps = this.qualityManager.getFps();
    this.lastEmittedFps = fps;
    this.lastEmittedSimMinute = Math.floor(simMs / 60_000);

    const state: SimState = {
      playing: this.playing,
      timeScale: this.timeScale,
      simDate: new Date(simMs),
      selectedBodyId: this.selectedBodyId,
      cameraMode: this.tourController.isActive() ? 'tour' : this.cameraController.getMode(),
      scaleLevel: this.cameraController.getScaleLevel(),
      showOrbits: this.showOrbits,
      showLabels: this.showLabels,
      showHud: this.showHud,
      quality: this.qualityManager.getMode(),
      resolvedQuality: this.qualityManager.getResolvedQuality(),
      fps,
      tourActive: this.tourState.active,
      tourStopIndex: this.tourState.stopIndex,
      tourTotalStops: this.tourState.totalStops,
      tourCaption: this.tourState.caption,
      tourBodyName: this.tourState.bodyName,
    };
    this.callbacks.onSimStateChange(state);
  }

  // =========================================================================
  // EngineAPI Public Methods
  // =========================================================================

  public selectBody = (id: string | null, focus = false): void => {
    this.selectedBodyId = id;
    this.orbitalMechanics.setSelectedBody(id);
    if (focus && id) {
      this.focusBody(id);
    } else if (id === null) {
      this.scaleLayerManager.setActiveTarget(this.cameraController.getFollowedBodyId());
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public focusBody = (id: string): void => {
    const body = BODY_MAP[id];
    if (!body) return;
    if (this.tourController.isActive()) {
      this.tourController.stop();
    }
    this.selectedBodyId = id;
    this.scaleLayerManager.setActiveTarget(id);
    this.orbitalMechanics.setSelectedBody(id);

    const pos = this.getBodyWorldPosition(id);
    if (!pos) return;

    this.cameraController.followBody(id);
    this.cameraController.focusOn(
      pos,
      body.radius,
      body.cameraDistanceMultiplier ?? 4.0,
      undefined,
      1.65
    );
    this.stateDirty = true;
    this.emitSimState();
  };

  public setScalePreset = (scale: ScaleLevel): void => {
    if (this.tourController.isActive()) {
      this.tourController.stop();
    }

    if (scale === 'universe') {
      const uni = BODY_MAP['observable-universe'];
      this.scaleLayerManager.setActiveTarget('observable-universe');
      this.cameraController.followBody(null);
      this.cameraController.setScalePreset(
        'universe',
        new THREE.Vector3(0, 0, 0),
        uni?.radius ?? 4200
      );
    } else if (scale === 'galaxy') {
      const mw = BODY_MAP['milky-way'];
      const pos = this.getBodyWorldPosition('milky-way') ?? new THREE.Vector3(-460, 14, -340);
      this.scaleLayerManager.setActiveTarget('milky-way');
      this.cameraController.followBody(null);
      this.cameraController.setScalePreset('galaxy', pos, mw?.radius ?? 980);
    } else if (scale === 'system') {
      this.scaleLayerManager.setActiveTarget('sun');
      this.cameraController.followBody(null);
      this.cameraController.flyTo(
        new THREE.Vector3(...INITIAL_CAMERA_POSITION),
        new THREE.Vector3(...INITIAL_CAMERA_TARGET),
        1.6
      );
    } else {
      const current = this.selectedBodyId ? BODY_MAP[this.selectedBodyId] : null;
      const isCloseable =
        current &&
        (current.type === 'planet' ||
          current.type === 'dwarf_planet' ||
          current.type === 'moon' ||
          current.type === 'star' ||
          current.type === 'blackhole');
      const targetId = isCloseable ? current.id : 'earth';
      const body = BODY_MAP[targetId];
      const pos = this.getBodyWorldPosition(targetId) ?? new THREE.Vector3();
      this.selectedBodyId = targetId;
      this.scaleLayerManager.setActiveTarget(targetId);
      this.orbitalMechanics.setSelectedBody(targetId);
      this.cameraController.followBody(targetId);
      this.cameraController.setScalePreset(scale, pos, body.radius);
    }

    this.stateDirty = true;
    this.emitSimState();
  };

  public setTimeScale = (scale: number): void => {
    this.timeScale = THREE.MathUtils.clamp(scale, -1000, 1000);
    if (this.timeScale !== 0 && !this.playing) {
      this.playing = true;
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public togglePlay = (): void => {
    this.playing = !this.playing;
    this.stateDirty = true;
    this.emitSimState();
  };

  public setPlaying = (playing: boolean): void => {
    this.playing = playing;
    this.stateDirty = true;
    this.emitSimState();
  };

  public setSimTimeOffset = (days: number): void => {
    this.simTime += days / 1.5;
    this.stateDirty = true;
    this.emitSimState();
  };

  public setShowOrbits = (show: boolean): void => {
    this.showOrbits = show;
    this.orbitalMechanics.setShowOrbits(show);
    this.stateDirty = true;
    this.emitSimState();
  };

  public toggleOrbits = (): void => {
    this.setShowOrbits(!this.showOrbits);
  };

  public setShowLabels = (show: boolean): void => {
    this.showLabels = show;
    if (!show) {
      this.latestLabels = [];
      this.labelsClearedEmitted = true;
      this.callbacks.onLabelsChange([]);
    } else {
      this.labelsClearedEmitted = false;
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public toggleLabels = (): void => {
    this.setShowLabels(!this.showLabels);
  };

  public setShowHud = (show: boolean): void => {
    this.showHud = show;
    if (!show) {
      this.latestLabels = [];
      this.labelsClearedEmitted = true;
      this.callbacks.onLabelsChange([]);
    } else {
      this.labelsClearedEmitted = false;
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public setQuality = (quality: QualityLevel): void => {
    const res = this.qualityManager.setQuality(quality);
    if (res.changed) {
      this.applyQualityProfile();
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public toggleTour = (): void => {
    this.tourController.toggle();
    this.stateDirty = true;
    this.emitSimState();
  };

  public stopTour = (): void => {
    if (this.tourController.isActive()) {
      this.tourController.stop();
      this.stateDirty = true;
      this.emitSimState();
    }
  };

  public nextTourStop = (): void => {
    if (!this.tourController.isActive()) {
      this.tourController.start(0);
    } else {
      this.tourController.next();
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public prevTourStop = (): void => {
    if (!this.tourController.isActive()) {
      this.tourController.start(TOUR_STOPS.length - 1);
    } else {
      this.tourController.prev();
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public resetView = (): void => {
    if (this.tourController.isActive()) {
      this.tourController.stop();
    }
    this.selectedBodyId = null;
    this.scaleLayerManager.setActiveTarget(null);
    this.orbitalMechanics.setSelectedBody(null);
    this.cameraController.followBody(null);
    this.cameraController.resetView();
    this.stateDirty = true;
    this.emitSimState();
  };

  public setCameraMode = (mode: CameraMode): void => {
    if (mode === 'tour') {
      if (!this.tourController.isActive()) {
        this.tourController.start();
      }
    } else {
      if (this.tourController.isActive()) {
        this.tourController.stop();
      }
      this.cameraController.setMode(mode);
    }
    this.stateDirty = true;
    this.emitSimState();
  };

  public dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    } else {
      window.removeEventListener('resize', this.handleResize);
    }
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.tourController.dispose();
    this.interactionManager.dispose();
    this.cameraController.dispose();
    this.orbitalMechanics.dispose();
    this.backdrop.dispose();

    for (const handle of this.handles.values()) {
      handle.dispose();
    }
    this.handles.clear();
    this.illuminatorIds.clear();

    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.opticalPass.dispose();
    this.composer.dispose();
    this.composerTarget.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  };
}
