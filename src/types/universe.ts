import type * as THREE from 'three';

export type BodyType =
  | 'universe'
  | 'galaxy_group'
  | 'galaxy'
  | 'blackhole'
  | 'star'
  | 'planet'
  | 'dwarf_planet'
  | 'moon'
  | 'nebula'
  | 'asteroid_belt'
  | 'pulsar';

export type ScaleDomain =
  | 'solar'
  | 'galactic_core'
  | 'interstellar'
  | 'galaxy'
  | 'local_group'
  | 'universe';

export type PlanetArchetype =
  | 'earth'
  | 'mercury'
  | 'venus'
  | 'mars'
  | 'jupiter'
  | 'saturn'
  | 'uranus'
  | 'neptune'
  | 'pluto'
  | 'moon'
  | 'europa'
  | 'ganymede'
  | 'titan'
  | 'triton'
  | 'terrestrial'
  | 'lava'
  | 'desert'
  | 'gas_giant'
  | 'ice_giant'
  | 'rocky_moon'
  | 'ocean_world';

export type ScaleLevel = 'universe' | 'galaxy' | 'system' | 'planet' | 'surface';

export type CameraMode = 'orbit' | 'free' | 'tour';

export type QualityLevel = 'auto' | 'high' | 'medium' | 'low';

export type ResolvedQuality = 'high' | 'medium' | 'low';

export interface AtmosphereGas {
  gas: string;
  percent: number;
  color?: string;
}

export interface TelemetryMetric {
  label: string;
  labelEn: string;
  value: string;
  unit?: string;
}

export interface TelemetryData {
  mass: string;
  diameter: string;
  distance: string;
  temperature: string;
  orbitalPeriod: string;
  rotationPeriod: string;
  gravity: string;
  luminosity?: string;
  atmosphere: AtmosphereGas[];
  compositionTitle?: string;
  compositionTitleEn?: string;
  metrics?: TelemetryMetric[];
}

export interface CelestialBody {
  id: string;
  name: string;
  englishName: string;
  designation: string;
  type: BodyType;
  domain: ScaleDomain;
  archetype?: PlanetArchetype;
  parentId: string | null;
  childrenIds?: string[];
  /** Visual radius in 3D world units */
  radius: number;
  /** Semi-major axis in 3D world units (0 for fixed/root bodies) */
  orbitRadius: number;
  /** Angular orbital speed in radians per simulation-second (negative = retrograde) */
  orbitSpeed: number;
  /** Orbital inclination in radians */
  orbitInclination: number;
  /** Orbital eccentricity (0 = circular) */
  orbitEccentricity: number;
  /** Initial orbital phase in radians */
  initialAngle: number;
  /** Axial rotation speed in radians per simulation-second (negative = retrograde) */
  rotationSpeed: number;
  /** Axial tilt in radians */
  axialTilt: number;
  /** Primary representative hex color */
  color: string;
  /** Secondary accent hex color */
  secondaryColor?: string;
  hasRings?: boolean;
  ringInnerRadius?: number;
  ringOuterRadius?: number;
  hasAtmosphere?: boolean;
  atmosphereColor?: string;
  /** Fixed world position for root/deep-space anchors */
  fixedPosition?: [number, number, number];
  /** Optional multiplier for ideal camera focus distance relative to radius */
  cameraDistanceMultiplier?: number;
  telemetry: TelemetryData;
  description: string;
  tourNarration: string;
}

export interface TourStop {
  bodyId: string;
  title: string;
  caption: string;
  /** Dwell duration in seconds */
  duration: number;
  /** Offset multiplier [x, y, z] multiplied by body radius */
  cameraOffset?: [number, number, number];
}

export interface HoverInfo {
  body: CelestialBody;
  screenX: number;
  screenY: number;
  distanceLabel: string;
}

export interface ScreenLabel {
  id: string;
  name: string;
  englishName: string;
  type: BodyType;
  x: number;
  y: number;
  visible: boolean;
  distance: number;
  color: string;
  isSelected: boolean;
  isHovered: boolean;
}

export interface CoordinatesInfo {
  ra: string;
  dec: string;
  sector: string;
  distanceToTarget: string;
  speedLabel: string;
  scaleLevel: ScaleLevel;
}

export interface SimState {
  playing: boolean;
  timeScale: number;
  simDate: Date;
  selectedBodyId: string | null;
  cameraMode: CameraMode;
  scaleLevel: ScaleLevel;
  showOrbits: boolean;
  showLabels: boolean;
  showHud: boolean;
  quality: QualityLevel;
  resolvedQuality: ResolvedQuality;
  fps: number;
  tourActive: boolean;
  tourStopIndex: number;
  tourTotalStops: number;
  tourCaption: string | null;
  tourBodyName: string | null;
}

export interface EngineAPI {
  selectBody: (id: string | null, focus?: boolean) => void;
  focusBody: (id: string) => void;
  setScalePreset: (scale: ScaleLevel) => void;
  setTimeScale: (scale: number) => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setSimTimeOffset: (days: number) => void;
  setShowOrbits: (show: boolean) => void;
  toggleOrbits: () => void;
  setShowLabels: (show: boolean) => void;
  toggleLabels: () => void;
  setShowHud: (show: boolean) => void;
  setQuality: (quality: QualityLevel) => void;
  toggleTour: () => void;
  stopTour: () => void;
  nextTourStop: () => void;
  prevTourStop: () => void;
  resetView: () => void;
  setCameraMode: (mode: CameraMode) => void;
  dispose: () => void;
}

export interface CelestialObjectHandle {
  id: string;
  body: CelestialBody;
  group: THREE.Group;
  /** Primary mesh/object used for raycasting hover & selection */
  pickTarget: THREE.Object3D;
  update: (
    elapsedTime: number,
    deltaTime: number,
    camera: THREE.Camera,
    simDelta: number
  ) => void;
  setQuality?: (quality: ResolvedQuality) => void;
  /** Smoothly modulates cross-scale domain opacity [0..1] and hides group when <= 0.005 */
  setDomainOpacity?: (opacity: number) => void;
  dispose: () => void;
}

export interface BackdropHandle {
  group: THREE.Group;
  update: (elapsedTime: number, camera: THREE.Camera) => void;
  setQuality: (quality: ResolvedQuality) => void;
  dispose: () => void;
}

export interface QualityProfile {
  level: ResolvedQuality;
  pixelRatio: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  bloomEnabled: boolean;
  particleMultiplier: number;
}

export interface EngineCallbacks {
  onSimStateChange: (state: SimState) => void;
  onHoverChange: (hover: HoverInfo | null) => void;
  onCoordinatesChange: (coords: CoordinatesInfo) => void;
  onLabelsChange: (labels: ScreenLabel[]) => void;
}
