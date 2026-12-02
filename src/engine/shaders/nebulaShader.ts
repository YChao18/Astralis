import * as THREE from 'three';
import type { BackdropHandle, CelestialBody, ResolvedQuality } from '../../types/universe';
import { getPixelRatioForQuality } from '../QualityManager';
import { GLSL_FBM_3D, GLSL_SIMPLEX_3D } from './noiseChunks';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 1. VOLUMETRIC FLUID NEBULA SHADER (Zero Hard Edges, Domain-Warped FBM)
// ============================================================================

const nebulaCloudVertexShader = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const nebulaCloudFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uSliceSeed;
uniform vec3 uColorPrimary;
uniform vec3 uColorSecondary;
uniform vec3 uColorGold;
uniform float uOpacity;
uniform float uUseAngleFade;
uniform float uDomainOpacity;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float radialMask = pow(clamp(1.0 - r * r, 0.0, 1.0), 2.25);

  float angleFade = 1.0;
  if (uUseAngleFade > 0.5) {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);
    angleFade = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.35);
  }

  vec3 basePos = vec3(p * 1.95, uSliceSeed * 3.17);
  vec3 drift = vec3(uTime * 0.016, -uTime * 0.011, uTime * 0.009);
  vec3 warp = vec3(
    fbm3(basePos + drift),
    fbm3(basePos - drift.yzx + vec3(5.2, 1.3, 2.8)),
    fbm3(basePos + drift.zxy + vec3(9.4, 3.7, 6.1))
  );

  float cloud = fbm5(basePos * 1.15 + warp * 0.72 + drift * 0.5);
  float wisps = fbm3(basePos * 2.4 - warp * 0.55 - drift * 0.8);

  float density = smoothstep(-0.24, 0.58, cloud * 0.75 + wisps * 0.35);
  density *= radialMask * angleFade;

  if (density < 0.004) discard;

  float colorMix = clamp(warp.x * 0.55 + 0.5, 0.0, 1.0);
  float goldFilament = smoothstep(0.28, 0.72, wisps) * exp(-r * 1.85);

  vec3 col = mix(uColorPrimary, uColorSecondary, colorMix);
  col = mix(col, uColorGold, goldFilament * 0.54);

  float ridge = smoothstep(0.45, 0.85, cloud) * radialMask * 0.45;
  col += mix(uColorSecondary, vec3(0.92, 0.96, 1.0), 0.45) * ridge;

  float alpha = clamp(density * uOpacity * uDomainOpacity, 0.0, 0.55);
  gl_FragColor = vec4(col * alpha * 1.35, alpha);
}
`;

// ============================================================================
// 2. 4-LAYER HUBBLE SPIRAL GALAXY & COSMIC WEB SHADERS
// ============================================================================

const galaxyPointsVertexShader = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uSizeScale;
uniform float uMasterOpacity;

attribute vec3 aColor;
attribute float aSize;
attribute float aTwinkle;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(-mvPosition.z, 1.0);
  float shimmer = 0.88 + 0.12 * sin(uTime * 1.6 + aTwinkle * 40.0);
  vAlpha = shimmer * uMasterOpacity;

  float ptSize = (aSize * uSizeScale * uPixelRatio) / pow(dist, 0.66);
  gl_PointSize = clamp(ptSize, 1.05, 22.0);
}
`;

const galaxyPointsFragmentShader = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
  if (vAlpha < 0.004) discard;
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float core = exp(-r * r * 6.0);
  float halo = pow(clamp(1.0 - r, 0.0, 1.0), 2.3) * 0.38;
  float intensity = (core + halo) * vAlpha;

  gl_FragColor = vec4(vColor * intensity, clamp(intensity, 0.0, 1.0));
}
`;

// Layer 3: Dark Absorptive Interstellar Dust Lanes (NormalBlending cloud puffs)
const dustLaneVertexShader = /* glsl */ `
uniform float uPixelRatio;
uniform float uSizeScale;
uniform float uMasterOpacity;

attribute float aSize;
attribute float aOpacity;

varying float vAlpha;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(-mvPosition.z, 1.0);
  vAlpha = aOpacity * uMasterOpacity;

  float ptSize = (aSize * uSizeScale * uPixelRatio) / pow(dist, 0.78);
  gl_PointSize = clamp(ptSize, 2.0, 56.0);
}
`;

const dustLaneFragmentShader = /* glsl */ `
varying float vAlpha;

void main() {
  if (vAlpha < 0.004) discard;
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float puff = pow(clamp(1.0 - r * r, 0.0, 1.0), 2.1);
  // Deep absorptive dark umber-indigo cosmic dust that carves authentic rifts through spiral arms
  vec3 dustCol = vec3(0.025, 0.018, 0.032);
  gl_FragColor = vec4(dustCol, clamp(puff * vAlpha, 0.0, 0.65));
}
`;

const galaxyCoreVertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const galaxyCoreFragmentShader = /* glsl */ `
uniform vec3 uCoreColor;
uniform vec3 uArmColor;
uniform float uOpacity;
uniform float uDomainOpacity;

varying vec2 vUv;

void main() {
  if (uDomainOpacity < 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float core = exp(-r * 5.2) * 1.15;
  float disk = pow(clamp(1.0 - r, 0.0, 1.0), 2.8) * 0.40;
  vec3 col = mix(uArmColor, uCoreColor, exp(-r * 3.0));
  float a = (core + disk) * uOpacity * uDomainOpacity * smoothstep(1.0, 0.72, r);

  gl_FragColor = vec4(col * a * 1.12, clamp(a, 0.0, 0.90));
}
`;

// Cosmic Web Filament Lines Shader
const cosmicWebLineVertexShader = /* glsl */ `
attribute vec3 aColor;
attribute float aStrength;

varying vec3 vColor;
varying float vStrength;

void main() {
  vColor = aColor;
  vStrength = aStrength;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const cosmicWebLineFragmentShader = /* glsl */ `
uniform float uMasterOpacity;

varying vec3 vColor;
varying float vStrength;

void main() {
  float a = vStrength * uMasterOpacity;
  if (a < 0.002) discard;
  gl_FragColor = vec4(vColor * a * 1.15, clamp(a, 0.0, 0.85));
}
`;

// Subtle spherical gravitational / Hubble boundary shell
const macroHaloVertexShader = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const macroHaloFragmentShader = /* glsl */ `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uMasterOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float rim = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 3.2);
  vec3 col = mix(uColorA, uColorB, rim);
  float a = rim * uMasterOpacity;
  if (a < 0.002) discard;
  gl_FragColor = vec4(col * a * 1.1, a);
}
`;

// ============================================================================
// 3. GAIA-STYLE DEEP PARALLAX STARFIELD + MILKY WAY DARK RIFT SKY BAND + DUST
// ============================================================================

const deepStarsVertexShader = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;

attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;

varying vec3 vColor;
varying float vIntensity;
varying float vSparkle;

void main() {
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(-mvPosition.z, 10.0);
  float twinkle = 0.86 + 0.14 * sin(uTime * (1.1 + fract(aPhase) * 2.0) + aPhase * 62.83);
  vIntensity = twinkle;
  vSparkle = smoothstep(2.4, 3.8, aSize);

  float ptSize = aSize * uPixelRatio * (3400.0 / (dist + 2200.0));
  gl_PointSize = clamp(ptSize, 0.9, 8.2);
}
`;

const deepStarsFragmentShader = /* glsl */ `
varying vec3 vColor;
varying float vIntensity;
varying float vSparkle;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float pinpoint = exp(-r * r * 8.2);
  float softHalo = pow(clamp(1.0 - r, 0.0, 1.0), 2.8) * 0.30;

  float spikeX = exp(-abs(c.y) * 28.0) * exp(-abs(c.x) * 4.8);
  float spikeY = exp(-abs(c.x) * 28.0) * exp(-abs(c.y) * 4.8);
  float spikes = (spikeX + spikeY) * 0.38 * vSparkle;

  float lum = (pinpoint + softHalo + spikes) * vIntensity;
  gl_FragColor = vec4(vColor * lum, clamp(lum, 0.0, 1.0));
}
`;

const skyBandVertexShader = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const skyBandFragmentShader = /* glsl */ `
uniform float uTime;

varying vec3 vDir;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}

void main() {
  // Inclined galactic plane direction for sweeping Gaia-style Milky Way sky arch
  vec3 galNormal = normalize(vec3(0.28, 0.86, 0.42));
  float planeDist = abs(dot(vDir, galNormal));

  float bandProfile = exp(-planeDist * planeDist * 16.0);
  float wideHaze = exp(-planeDist * planeDist * 4.0);

  float n1 = fbm5(vDir * 3.8 + vec3(1.2, -0.7, 2.4));
  float n2 = fbm3(vDir * 9.0 + vec3(n1 * 0.7));
  float n3 = snoise(vDir * 18.0 - vec3(n2 * 0.5));

  // Authentic Great Rift dark absorptive interstellar dust lane splitting the Milky Way band
  float riftMask = smoothstep(-0.18, 0.38, n2 + n3 * 0.25) * exp(-planeDist * planeDist * 68.0);

  vec3 deepIndigo = vec3(0.020, 0.040, 0.098);
  vec3 cosmicBlue = vec3(0.10, 0.22, 0.45);
  vec3 nebulaViolet = vec3(0.22, 0.11, 0.36);
  vec3 warmCore = vec3(0.54, 0.39, 0.22);

  // Direction toward Sagittarius A* Galactic Core [-460, 14, -340]
  vec3 coreDir = normalize(vec3(-0.80, 0.03, -0.60));
  float centerBias = pow(max(dot(vDir, coreDir), 0.0), 3.2);

  vec3 col = mix(deepIndigo, cosmicBlue, smoothstep(-0.3, 0.45, n1));
  col = mix(col, nebulaViolet, smoothstep(0.05, 0.55, n2) * 0.48);
  col = mix(col, warmCore, centerBias * bandProfile * 0.72);

  float intensity = (bandProfile * (0.26 + 0.34 * (n1 * 0.5 + 0.5)) + wideHaze * 0.07);
  intensity *= (1.0 - riftMask * 0.74);

  gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 0.52));
}
`;

const dustParticlesVertexShader = /* glsl */ `
uniform float uTime;
uniform vec3 uCameraPos;
uniform float uBoxSize;
uniform float uPixelRatio;

attribute float aSize;
attribute float aSeed;

varying float vAlpha;
varying vec3 vColor;

void main() {
  float halfBox = uBoxSize * 0.5;
  vec3 drift = vec3(
    sin(uTime * 0.12 + aSeed * 12.0),
    cos(uTime * 0.09 + aSeed * 19.0),
    sin(uTime * 0.11 - aSeed * 15.0)
  ) * 1.4;

  vec3 rel = mod((position + drift) - uCameraPos + halfBox, uBoxSize) - halfBox;
  vec3 worldPos = uCameraPos + rel;

  float dist = length(rel);
  float nearFade = smoothstep(5.0, 22.0, dist);
  float farFade = smoothstep(halfBox * 0.96, halfBox * 0.55, dist);
  vAlpha = nearFade * farFade * (0.26 + 0.22 * sin(uTime * 1.1 + aSeed * 31.0));

  vColor = mix(vec3(0.56, 0.78, 1.0), vec3(0.92, 0.86, 0.76), fract(aSeed * 7.3));

  vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp((aSize * 90.0 * uPixelRatio) / max(-mvPosition.z, 2.0), 1.0, 4.2);
}
`;

const dustParticlesFragmentShader = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float soft = pow(clamp(1.0 - r, 0.0, 1.0), 2.4);
  gl_FragColor = vec4(vColor * soft * vAlpha, soft * vAlpha);
}
`;

// ============================================================================
// BUILDER 1: FLUID VOLUMETRIC NEBULA (Orion Nebula M42)
// ============================================================================

export interface DeepSpaceBuildResult {
  group: THREE.Group;
  pickTarget: THREE.Object3D;
  update: (elapsedTime: number, deltaTime: number, camera: THREE.Camera, simDelta: number) => void;
  setQuality: (quality: ResolvedQuality) => void;
  setDomainOpacity: (opacity: number) => void;
  dispose: () => void;
}

export function createNebulaObject(
  body: CelestialBody,
  quality: ResolvedQuality
): DeepSpaceBuildResult {
  const group = new THREE.Group();
  group.name = `nebula-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius;
  const primaryColor = new THREE.Color(body.color || '#8b5cf6');
  const secondaryColor = new THREE.Color(body.secondaryColor || '#38bdf8');
  const goldDust = new THREE.Color('#d4a359');

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const sliceMeshes: THREE.Mesh[] = [];
  const sliceMats: THREE.ShaderMaterial[] = [];
  const billboardSlices: THREE.Mesh[] = [];

  const rand = mulberry32(4219);
  const sharedPlaneGeo = new THREE.PlaneGeometry(1, 1);
  geometries.push(sharedPlaneGeo);

  const totalSlices = 22;
  for (let i = 0; i < totalSlices; i++) {
    const isBillboard = i < 6;
    const mat = new THREE.ShaderMaterial({
      vertexShader: nebulaCloudVertexShader,
      fragmentShader: nebulaCloudFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uSliceSeed: { value: 0.7 + i * 1.13 },
        uColorPrimary: { value: primaryColor.clone() },
        uColorSecondary: { value: secondaryColor.clone() },
        uColorGold: { value: goldDust.clone() },
        uOpacity: { value: isBillboard ? 0.31 : 0.25 },
        uUseAngleFade: { value: isBillboard ? 0.0 : 1.0 },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const mesh = new THREE.Mesh(sharedPlaneGeo, mat);
    const scale = R * (isBillboard ? 1.55 + rand() * 0.95 : 1.35 + rand() * 1.15);
    mesh.scale.set(scale * (0.9 + rand() * 0.35), scale * (0.85 + rand() * 0.3), 1);

    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const radialOffset = R * (isBillboard ? 0.26 : 0.46) * Math.pow(rand(), 0.7);
    mesh.position.set(
      Math.sin(phi) * Math.cos(theta) * radialOffset * 1.2,
      Math.cos(phi) * radialOffset * 0.75,
      Math.sin(phi) * Math.sin(theta) * radialOffset
    );

    if (!isBillboard) {
      mesh.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
    } else {
      billboardSlices.push(mesh);
    }

    mesh.renderOrder = 2;
    group.add(mesh);
    sliceMeshes.push(mesh);
    sliceMats.push(mat);
    materials.push(mat);
  }

  // Embedded Trapezium O-type newborn star cluster + protostars
  const maxStars = 460;
  const starGeo = new THREE.BufferGeometry();
  const posArr = new Float32Array(maxStars * 3);
  const colArr = new Float32Array(maxStars * 3);
  const sizeArr = new Float32Array(maxStars);
  const twinkleArr = new Float32Array(maxStars);

  const starPalette = [
    new THREE.Color('#e0f7ff'),
    new THREE.Color('#7dd3fc'),
    new THREE.Color('#c4b5fd'),
    new THREE.Color('#f0c987'),
  ];

  for (let i = 0; i < maxStars; i++) {
    const isTrapezium = i < 8;
    const u = rand() * Math.PI * 2;
    const v = Math.acos(2 * rand() - 1);
    const rad = isTrapezium
      ? R * (0.04 + rand() * 0.14)
      : R * 0.95 * Math.pow(rand(), 0.55);
    posArr[i * 3] = Math.sin(v) * Math.cos(u) * rad * 1.15;
    posArr[i * 3 + 1] = Math.cos(v) * rad * 0.78;
    posArr[i * 3 + 2] = Math.sin(v) * Math.sin(u) * rad;

    const c = isTrapezium ? starPalette[0] : starPalette[Math.floor(rand() * starPalette.length)];
    colArr[i * 3] = c.r;
    colArr[i * 3 + 1] = c.g;
    colArr[i * 3 + 2] = c.b;

    sizeArr[i] = isTrapezium ? 3.2 + rand() * 2.2 : 1.2 + Math.pow(rand(), 2.2) * 3.6;
    twinkleArr[i] = rand();
  }

  starGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(colArr, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizeArr, 1));
  starGeo.setAttribute('aTwinkle', new THREE.BufferAttribute(twinkleArr, 1));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: galaxyPointsVertexShader,
    fragmentShader: galaxyPointsFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uSizeScale: { value: 44.0 },
      uMasterOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const protoStars = new THREE.Points(starGeo, starMat);
  protoStars.renderOrder = 3;
  group.add(protoStars);
  geometries.push(starGeo);
  materials.push(starMat);

  const pickGeo = new THREE.SphereGeometry(R * 0.85, 14, 14);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);
  geometries.push(pickGeo);
  materials.push(pickMat);

  const camWorldQuat = new THREE.Quaternion();
  const parentInvQuat = new THREE.Quaternion();

  const update = (
    elapsedTime: number,
    _deltaTime: number,
    camera: THREE.Camera,
    simDelta: number
  ) => {
    if (!group.visible) return;

    for (let i = 0; i < sliceMats.length; i++) {
      sliceMats[i].uniforms.uTime.value = elapsedTime;
    }
    starMat.uniforms.uTime.value = elapsedTime;

    group.rotation.y += body.rotationSpeed * simDelta * 0.4;

    camera.getWorldQuaternion(camWorldQuat);
    group.getWorldQuaternion(parentInvQuat).invert();
    for (let i = 0; i < billboardSlices.length; i++) {
      billboardSlices[i].quaternion.copy(parentInvQuat).multiply(camWorldQuat);
    }
  };

  const setQuality = (q: ResolvedQuality) => {
    const activeSlices = q === 'high' ? totalSlices : q === 'medium' ? 14 : 9;
    for (let i = 0; i < sliceMeshes.length; i++) {
      sliceMeshes[i].visible = i < activeSlices;
    }
    const activeStars = q === 'high' ? maxStars : q === 'medium' ? 280 : 150;
    starGeo.setDrawRange(0, activeStars);
    starMat.uniforms.uPixelRatio.value = getPixelRatioForQuality(q);
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    for (let i = 0; i < sliceMats.length; i++) {
      sliceMats[i].uniforms.uDomainOpacity.value = clamped;
    }
    starMat.uniforms.uMasterOpacity.value = clamped;
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}

// ============================================================================
// BUILDER 2: SPACEENGINE / HUBBLE 4-LAYER SPIRAL GALAXIES & SUPERCLUSTER
//   Layer 1: Golden-White Ellipsoidal Bulge & Central Galactic Bar
//   Layer 2: Multi-Branch Logarithmic Spiral Arms & Inter-Arm Spurs (48k stars)
//   Layer 3: Dark Absorptive Interstellar Dust Lanes (NormalBlending)
//   Layer 4: Pink-Rose H-II Star-Forming Knots & Blue OB Supergiant Clusters
// ============================================================================

export function createGalaxyObject(
  body: CelestialBody,
  quality: ResolvedQuality
): DeepSpaceBuildResult {
  const group = new THREE.Group();
  group.name = `galaxy-${body.id}`;
  group.userData.bodyId = body.id;

  const isMilkyWay = body.id === 'milky-way';
  const isTriangulum = body.id === 'triangulum-m33';
  const isVirgo = body.id === 'virgo-supercluster';
  const visualRadius = body.radius * 1.08;

  const armColor = new THREE.Color(body.color || '#7aa8ff');
  const coreColor = new THREE.Color(body.secondaryColor || '#ffcf87');
  const warmDiskGold = new THREE.Color('#f4c488');
  const dustViolet = new THREE.Color('#7c3aed');
  const h2Rose = new THREE.Color('#f472b6');
  const h2Magenta = new THREE.Color('#fb7185');
  const obBlue = new THREE.Color('#93dcff');
  const whiteHot = new THREE.Color('#fbfdff');

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.x = isVirgo ? 0.45 : isMilkyWay ? 0.14 : body.axialTilt * 0.72;
  tiltGroup.rotation.z = isMilkyWay ? 0.08 : body.axialTilt * 0.42;
  group.add(tiltGroup);

  const spinGroup = new THREE.Group();
  tiltGroup.add(spinGroup);

  const seed = isMilkyWay ? 1107 : isTriangulum ? 5519 : isVirgo ? 9041 : 7731;
  const rand = mulberry32(seed);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  // High-density Hubble-grade star budget (48,000 for MW/M31, 38,000 for M33/Virgo)
  const maxStars = isMilkyWay || body.id === 'andromeda-m31' ? 48000 : 36000;
  const positions = new Float32Array(maxStars * 3);
  const colors = new Float32Array(maxStars * 3);
  const sizes = new Float32Array(maxStars);
  const twinkles = new Float32Array(maxStars);

  const numArms = isMilkyWay ? 4 : isTriangulum ? 3 : 2;
  const spinTightness = isTriangulum ? 3.2 : isMilkyWay ? 4.1 : 4.5;
  const tmpCol = new THREE.Color();

  // For Virgo Supercluster: pre-seed 24 satellite member galaxy cluster centers
  const virgoSubClusters: THREE.Vector3[] = [];
  if (isVirgo) {
    for (let c = 0; c < 24; c++) {
      const u = rand() * Math.PI * 2;
      const v = Math.acos(2 * rand() - 1);
      const r = visualRadius * (0.24 + rand() * 0.88);
      virgoSubClusters.push(
        new THREE.Vector3(
          Math.sin(v) * Math.cos(u) * r,
          Math.cos(v) * r * 0.62,
          Math.sin(v) * Math.sin(u) * r
        )
      );
    }
  }

  for (let i = 0; i < maxStars; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let radialNorm = 0;
    let layerType = 1; // 0 = bulge/bar, 1 = spiral arm/spur, 2 = H-II rose knot, 3 = OB blue cluster

    if (isVirgo) {
      const inM87Core = rand() < 0.42;
      if (inM87Core) {
        const u = rand() * Math.PI * 2;
        const v = Math.acos(2 * rand() - 1);
        const r = visualRadius * 0.46 * Math.pow(rand(), 1.9);
        x = Math.sin(v) * Math.cos(u) * r;
        y = Math.cos(v) * r * 0.78;
        z = Math.sin(v) * Math.sin(u) * r;
        radialNorm = r / visualRadius;
        layerType = 0;
      } else {
        const cl = virgoSubClusters[i % virgoSubClusters.length];
        const u = rand() * Math.PI * 2;
        const v = Math.acos(2 * rand() - 1);
        const subR = visualRadius * 0.16 * Math.pow(rand(), 1.5);
        x = cl.x + Math.sin(v) * Math.cos(u) * subR;
        y = cl.y + Math.cos(v) * subR * 0.55;
        z = cl.z + Math.sin(v) * Math.sin(u) * subR;
        radialNorm = Math.min(1.0, Math.hypot(x, y, z) / visualRadius);
        layerType = rand() < 0.12 ? 3 : 1;
      }
    } else {
      const roll = rand();
      const bulgeFrac = isTriangulum ? 0.11 : isMilkyWay ? 0.22 : 0.20;
      const barFrac = isMilkyWay ? 0.08 : 0.0;

      if (roll < bulgeFrac) {
        // LAYER 1A: Dense luminous golden-white ellipsoidal Galactic Bulge
        layerType = 0;
        const u = rand() * Math.PI * 2;
        const v = Math.acos(2 * rand() - 1);
        const rBulge = visualRadius * 0.19 * Math.pow(rand(), 1.95);
        x = Math.sin(v) * Math.cos(u) * rBulge;
        y = Math.cos(v) * rBulge * 0.44;
        z = Math.sin(v) * Math.sin(u) * rBulge;
        radialNorm = rBulge / visualRadius;
      } else if (roll < bulgeFrac + barFrac) {
        // LAYER 1B: Milky Way SBbc Central Galactic Bar
        layerType = 0;
        const barLen = visualRadius * 0.28;
        const barWidth = visualRadius * 0.075;
        const along = (rand() - 0.5) * 2.0 * barLen;
        const across = (rand() - 0.5) * 2.0 * barWidth * (1.0 - Math.abs(along / barLen) * 0.5);
        const barAngle = 0.52; // ~30° galactic bar inclination
        x = along * Math.cos(barAngle) - across * Math.sin(barAngle);
        z = along * Math.sin(barAngle) + across * Math.cos(barAngle);
        y = (rand() - 0.5) * visualRadius * 0.045;
        radialNorm = Math.min(1.0, Math.hypot(x, z) / visualRadius);
      } else {
        // LAYER 2 + LAYER 4: Multi-branch logarithmic spiral arms + inter-arm spurs + H-II / OB knots
        radialNorm = 0.12 + 0.88 * Math.pow(rand(), 0.82);
        const radius = radialNorm * visualRadius;
        const armIndex = i % numArms;
        const baseAngle = (armIndex / numArms) * Math.PI * 2;
        const spiralTwist = Math.pow(radialNorm, 0.70) * spinTightness;

        // Occasional inter-arm spurs branching gently outward (e.g. Orion-Cygnus spur!)
        const isSpur = rand() < 0.18;
        const spurOffset = isSpur ? 0.34 + 0.25 * Math.sin(radialNorm * 9.0) : 0.0;

        // Layer 4 classification: H-II pink-rose nebulae (6%) & bright blue OB clusters (8%)
        const knotRoll = rand();
        const isH2 = !isSpur && radialNorm > 0.22 && radialNorm < 0.88 && knotRoll < 0.058;
        const isOB = !isH2 && !isSpur && radialNorm > 0.20 && knotRoll < 0.14;
        layerType = isH2 ? 2 : isOB ? 3 : 1;

        const armTightness = isH2 || isOB ? 0.22 : isSpur ? 0.52 : 0.64;
        const spread = (rand() - 0.5) * armTightness * (0.28 + radialNorm * 0.85);
        const theta = baseAngle + spiralTwist + spurOffset + spread;

        const radialJitter = (rand() - 0.5) * visualRadius * (isH2 || isOB ? 0.025 : 0.068) * (0.4 + radialNorm);
        const rFinal = Math.max(radius + radialJitter, 0.5);

        x = Math.cos(theta) * rFinal;
        z = Math.sin(theta) * rFinal;

        const diskHeight = visualRadius * (isH2 || isOB ? 0.016 : 0.044) * Math.exp(-radialNorm * 1.35);
        y = (rand() - 0.5) * 2.0 * diskHeight * Math.pow(rand(), 0.72);
      }
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    if (layerType === 0) {
      tmpCol.copy(whiteHot).lerp(coreColor, Math.min(1.0, radialNorm * 3.2));
      sizes[i] = 1.2 + Math.pow(rand(), 1.9) * 2.6;
    } else if (layerType === 2) {
      // Pink-rose H-II star-forming regions (like M42, Lagoon, Carina, NGC 604)
      tmpCol.copy(h2Rose).lerp(h2Magenta, rand());
      sizes[i] = 2.4 + rand() * 3.0;
    } else if (layerType === 3) {
      // Luminous young blue-white OB supergiant associations
      tmpCol.copy(obBlue).lerp(whiteHot, 0.35 + rand() * 0.45);
      sizes[i] = 1.8 + rand() * 2.6;
    } else {
      if (radialNorm < 0.35) {
        tmpCol.copy(warmDiskGold).lerp(armColor, (radialNorm - 0.12) / 0.23);
      } else if (radialNorm < 0.78) {
        tmpCol.copy(armColor).lerp(whiteHot, rand() * 0.22);
      } else {
        tmpCol.copy(armColor).lerp(dustViolet, (radialNorm - 0.78) / 0.22);
      }
      sizes[i] = 0.85 + Math.pow(rand(), 2.4) * 2.6;
    }

    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
    twinkles[i] = rand();
  }

  const pointsGeo = new THREE.BufferGeometry();
  pointsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  pointsGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  pointsGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  pointsGeo.setAttribute('aTwinkle', new THREE.BufferAttribute(twinkles, 1));

  const pointsMat = new THREE.ShaderMaterial({
    vertexShader: galaxyPointsVertexShader,
    fragmentShader: galaxyPointsFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uSizeScale: { value: isMilkyWay ? 115.0 : 88.0 },
      uMasterOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const galaxyPoints = new THREE.Points(pointsGeo, pointsMat);
  galaxyPoints.renderOrder = 3;
  spinGroup.add(galaxyPoints);
  geometries.push(pointsGeo);
  materials.push(pointsMat);

  // LAYER 3: Dark Absorptive Interstellar Dust Lanes lining inner concave spiral arm edges!
  let dustGeo: THREE.BufferGeometry | null = null;
  let dustMat: THREE.ShaderMaterial | null = null;
  const maxDustLanes = isVirgo ? 0 : 3600;
  if (maxDustLanes > 0) {
    const dustPos = new Float32Array(maxDustLanes * 3);
    const dustSizes = new Float32Array(maxDustLanes);
    const dustOpac = new Float32Array(maxDustLanes);

    for (let i = 0; i < maxDustLanes; i++) {
      const radialNorm = 0.16 + 0.76 * Math.pow(rand(), 0.9);
      const radius = radialNorm * visualRadius;
      const armIndex = i % numArms;
      const baseAngle = (armIndex / numArms) * Math.PI * 2;
      // Offset slightly INSIDE the concave shock-front edge of each spiral arm
      const spiralTwist = Math.pow(radialNorm, 0.70) * spinTightness - 0.18;
      const spread = (rand() - 0.5) * 0.24 * (0.4 + radialNorm);
      const theta = baseAngle + spiralTwist + spread;

      dustPos[i * 3] = Math.cos(theta) * radius;
      dustPos[i * 3 + 1] = (rand() - 0.5) * visualRadius * 0.018;
      dustPos[i * 3 + 2] = Math.sin(theta) * radius;

      dustSizes[i] = 4.5 + rand() * 8.5;
      dustOpac[i] = (0.28 + rand() * 0.34) * (1.0 - radialNorm * 0.35);
    }

    dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSizes, 1));
    dustGeo.setAttribute('aOpacity', new THREE.BufferAttribute(dustOpac, 1));

    dustMat = new THREE.ShaderMaterial({
      vertexShader: dustLaneVertexShader,
      fragmentShader: dustLaneFragmentShader,
      uniforms: {
        uPixelRatio: { value: pixelRatio },
        uSizeScale: { value: isMilkyWay ? 240.0 : 180.0 },
        uMasterOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const dustMesh = new THREE.Points(dustGeo, dustMat);
    dustMesh.renderOrder = 2; // Draws over disk glow, darkens inner spiral shock fronts
    spinGroup.add(dustMesh);
    geometries.push(dustGeo);
    materials.push(dustMat);
  }

  // Soft volumetric disk glow underneath stars & dust lanes
  const diskGlowGeo = new THREE.PlaneGeometry(visualRadius * 2.1, visualRadius * 2.1);
  diskGlowGeo.rotateX(-Math.PI / 2);
  const diskGlowMat = new THREE.ShaderMaterial({
    vertexShader: galaxyCoreVertexShader,
    fragmentShader: galaxyCoreFragmentShader,
    uniforms: {
      uCoreColor: { value: coreColor.clone() },
      uArmColor: { value: armColor.clone().multiplyScalar(0.50) },
      uOpacity: { value: 0.36 },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const diskGlowMesh = new THREE.Mesh(diskGlowGeo, diskGlowMat);
  diskGlowMesh.renderOrder = 1;
  spinGroup.add(diskGlowMesh);
  geometries.push(diskGlowGeo);
  materials.push(diskGlowMat);

  // Camera-facing luminous galactic nucleus halo
  const coreBillboardGeo = new THREE.PlaneGeometry(visualRadius * 0.78, visualRadius * 0.78);
  const coreBillboardMat = new THREE.ShaderMaterial({
    vertexShader: galaxyCoreVertexShader,
    fragmentShader: galaxyCoreFragmentShader,
    uniforms: {
      uCoreColor: { value: whiteHot.clone().lerp(coreColor, 0.35) },
      uArmColor: { value: coreColor.clone() },
      uOpacity: { value: isVirgo ? 0.62 : 0.48 },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const coreBillboard = new THREE.Mesh(coreBillboardGeo, coreBillboardMat);
  coreBillboard.renderOrder = 4;
  group.add(coreBillboard);
  geometries.push(coreBillboardGeo);
  materials.push(coreBillboardMat);

  const pickGeo = new THREE.SphereGeometry(visualRadius * 0.55, 14, 14);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);
  geometries.push(pickGeo);
  materials.push(pickMat);

  const camWorldQuat = new THREE.Quaternion();
  const parentInvQuat = new THREE.Quaternion();

  const update = (
    elapsedTime: number,
    deltaTime: number,
    camera: THREE.Camera,
    simDelta: number
  ) => {
    if (!group.visible) return;
    pointsMat.uniforms.uTime.value = elapsedTime;
    const rotStep = body.rotationSpeed * (Math.abs(simDelta) > 0.0001 ? simDelta : deltaTime * 0.4);
    spinGroup.rotation.y += rotStep;

    camera.getWorldQuaternion(camWorldQuat);
    group.getWorldQuaternion(parentInvQuat).invert();
    coreBillboard.quaternion.copy(parentInvQuat).multiply(camWorldQuat);
  };

  const setQuality = (q: ResolvedQuality) => {
    const starCount =
      q === 'high' ? maxStars : q === 'medium' ? Math.floor(maxStars * 0.58) : Math.floor(maxStars * 0.29);
    pointsGeo.setDrawRange(0, starCount);
    const pr = getPixelRatioForQuality(q);
    pointsMat.uniforms.uPixelRatio.value = pr;
    if (dustGeo) {
      const dustCount =
        q === 'high' ? maxDustLanes : q === 'medium' ? Math.floor(maxDustLanes * 0.6) : Math.floor(maxDustLanes * 0.3);
      dustGeo.setDrawRange(0, dustCount);
    }
    if (dustMat) {
      dustMat.uniforms.uPixelRatio.value = pr;
    }
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    pointsMat.uniforms.uMasterOpacity.value = clamped;
    if (dustMat) dustMat.uniforms.uMasterOpacity.value = clamped;
    diskGlowMat.uniforms.uDomainOpacity.value = clamped;
    coreBillboardMat.uniforms.uDomainOpacity.value = clamped;
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}

// ============================================================================
// BUILDER 3: OBSERVABLE UNIVERSE COSMIC WEB (Domain-Controlled Filament Network)
// ============================================================================

export function createObservableUniverseObject(
  body: CelestialBody,
  quality: ResolvedQuality
): DeepSpaceBuildResult {
  const group = new THREE.Group();
  group.name = `universe-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius; // 4200
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const rand = mulberry32(13799);

  // Anchor key cosmological landmarks to their exact world positions in universeData.ts
  const nodes: THREE.Vector3[] = [
    new THREE.Vector3(-460, 14, -340),     // Milky Way
    new THREE.Vector3(2150, 340, -1650),   // Andromeda M31
    new THREE.Vector3(2620, 190, -980),    // Triangulum M33
    new THREE.Vector3(4600, -480, 3300),   // Virgo Supercluster M87
  ];

  const totalNodes = 165;
  while (nodes.length < totalNodes) {
    const u = rand() * Math.PI * 2;
    const v = Math.acos(2 * rand() - 1);
    const rad = 1800 + Math.pow(rand(), 0.72) * (R * 1.95 - 1800);
    nodes.push(
      new THREE.Vector3(
        Math.sin(v) * Math.cos(u) * rad,
        Math.cos(v) * rad * 0.85,
        Math.sin(v) * Math.sin(u) * rad
      )
    );
  }

  // Interconnected Cosmic Web filament edges
  const edgePairs: Array<[number, number]> = [];
  const seenEdges = new Set<string>();

  for (let i = 0; i < nodes.length; i++) {
    const dists: Array<{ idx: number; d: number }> = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const d = nodes[i].distanceTo(nodes[j]);
      if (d < 3100) {
        dists.push({ idx: j, d });
      }
    }
    dists.sort((a, b) => a.d - b.d);
    const maxConn = i < 4 ? 5 : 3;
    for (let k = 0; k < Math.min(maxConn, dists.length); k++) {
      const a = Math.min(i, dists[k].idx);
      const b = Math.max(i, dists[k].idx);
      const key = `${a}_${b}`;
      if (!seenEdges.has(key)) {
        seenEdges.add(key);
        edgePairs.push([a, b]);
      }
    }
  }

  const segsPerEdge = 4;
  const lineVertCount = edgePairs.length * segsPerEdge * 2;
  const linePositions = new Float32Array(lineVertCount * 3);
  const lineColors = new Float32Array(lineVertCount * 3);
  const lineStrengths = new Float32Array(lineVertCount);

  const goldNode = new THREE.Color('#f0c987');
  const cosmicBlue = new THREE.Color('#4f8cff');
  const nebulaViolet = new THREE.Color('#7c3aed');
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const midOff = new THREE.Vector3();
  const colTmp = new THREE.Color();

  const maxWebPoints = 13500;
  const ptPositions = new Float32Array(maxWebPoints * 3);
  const ptColors = new Float32Array(maxWebPoints * 3);
  const ptSizes = new Float32Array(maxWebPoints);
  const ptTwinkles = new Float32Array(maxWebPoints);

  let lvIdx = 0;
  for (let e = 0; e < edgePairs.length; e++) {
    const [ia, ib] = edgePairs[e];
    const pA = nodes[ia];
    const pB = nodes[ib];
    const edgeLen = pA.distanceTo(pB);

    midOff
      .set(rand() - 0.5, rand() - 0.5, rand() - 0.5)
      .normalize()
      .multiplyScalar(edgeLen * (0.06 + rand() * 0.12));

    const evalCurve = (t: number, out: THREE.Vector3) => {
      out.lerpVectors(pA, pB, t);
      out.addScaledVector(midOff, Math.sin(t * Math.PI));
      return out;
    };

    const edgeColorMid = rand() < 0.55 ? cosmicBlue : nebulaViolet;

    for (let s = 0; s < segsPerEdge; s++) {
      const t0 = s / segsPerEdge;
      const t1 = (s + 1) / segsPerEdge;
      evalCurve(t0, tmpA);
      evalCurve(t1, tmpB);

      const writeVert = (pos: THREE.Vector3, t: number) => {
        const endProximity = Math.abs(t - 0.5) * 2.0;
        colTmp.copy(edgeColorMid).lerp(goldNode, Math.pow(endProximity, 1.8) * 0.72);
        linePositions[lvIdx * 3] = pos.x;
        linePositions[lvIdx * 3 + 1] = pos.y;
        linePositions[lvIdx * 3 + 2] = pos.z;
        lineColors[lvIdx * 3] = colTmp.r;
        lineColors[lvIdx * 3 + 1] = colTmp.g;
        lineColors[lvIdx * 3 + 2] = colTmp.b;
        lineStrengths[lvIdx] = 0.14 + 0.24 * endProximity;
        lvIdx++;
      };

      writeVert(tmpA, t0);
      writeVert(tmpB, t1);
    }
  }

  const warmWhite = new THREE.Color('#fff5e0');
  for (let i = 0; i < maxWebPoints; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let nodeWeight = 0;

    if (i < maxWebPoints * 0.28) {
      const n = nodes[i % nodes.length];
      const u = rand() * Math.PI * 2;
      const v = Math.acos(2 * rand() - 1);
      const spread = 380 * Math.pow(rand(), 1.65);
      x = n.x + Math.sin(v) * Math.cos(u) * spread;
      y = n.y + Math.cos(v) * spread;
      z = n.z + Math.sin(v) * Math.sin(u) * spread;
      nodeWeight = 1.0 - spread / 380;
    } else {
      const [ia, ib] = edgePairs[i % edgePairs.length];
      const t = rand();
      tmpA.lerpVectors(nodes[ia], nodes[ib], t);
      const tubeR = (75 + 230 * Math.sin(t * Math.PI)) * Math.pow(rand(), 0.75);
      const u = rand() * Math.PI * 2;
      const v = Math.acos(2 * rand() - 1);
      x = tmpA.x + Math.sin(v) * Math.cos(u) * tubeR;
      y = tmpA.y + Math.cos(v) * tubeR;
      z = tmpA.z + Math.sin(v) * Math.sin(u) * tubeR;
      nodeWeight = Math.pow(Math.abs(t - 0.5) * 2.0, 1.4) * 0.7;
    }

    ptPositions[i * 3] = x;
    ptPositions[i * 3 + 1] = y;
    ptPositions[i * 3 + 2] = z;

    if (nodeWeight > 0.55) {
      colTmp.copy(goldNode).lerp(warmWhite, (nodeWeight - 0.55) * 1.4);
    } else {
      colTmp.copy(nebulaViolet).lerp(cosmicBlue, rand());
      colTmp.lerp(goldNode, nodeWeight * 0.65);
    }

    ptColors[i * 3] = colTmp.r;
    ptColors[i * 3 + 1] = colTmp.g;
    ptColors[i * 3 + 2] = colTmp.b;

    ptSizes[i] = 1.7 + Math.pow(rand(), 2.2) * (3.8 + nodeWeight * 3.2);
    ptTwinkles[i] = rand();
  }

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  lineGeo.setAttribute('aColor', new THREE.BufferAttribute(lineColors, 3));
  lineGeo.setAttribute('aStrength', new THREE.BufferAttribute(lineStrengths, 1));

  const lineMat = new THREE.ShaderMaterial({
    vertexShader: cosmicWebLineVertexShader,
    fragmentShader: cosmicWebLineFragmentShader,
    uniforms: {
      uMasterOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const webLines = new THREE.LineSegments(lineGeo, lineMat);
  webLines.renderOrder = -2;
  group.add(webLines);
  geometries.push(lineGeo);
  materials.push(lineMat);

  const ptsGeo = new THREE.BufferGeometry();
  ptsGeo.setAttribute('position', new THREE.BufferAttribute(ptPositions, 3));
  ptsGeo.setAttribute('aColor', new THREE.BufferAttribute(ptColors, 3));
  ptsGeo.setAttribute('aSize', new THREE.BufferAttribute(ptSizes, 1));
  ptsGeo.setAttribute('aTwinkle', new THREE.BufferAttribute(ptTwinkles, 1));

  const ptsMat = new THREE.ShaderMaterial({
    vertexShader: galaxyPointsVertexShader,
    fragmentShader: galaxyPointsFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uSizeScale: { value: 235.0 },
      uMasterOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const webPoints = new THREE.Points(ptsGeo, ptsMat);
  webPoints.renderOrder = -1;
  group.add(webPoints);
  geometries.push(ptsGeo);
  materials.push(ptsMat);

  const horizonGeo = new THREE.SphereGeometry(R * 2.05, 48, 32);
  const horizonMat = new THREE.ShaderMaterial({
    vertexShader: macroHaloVertexShader,
    fragmentShader: macroHaloFragmentShader,
    uniforms: {
      uColorA: { value: new THREE.Color('#4f8cff') },
      uColorB: { value: new THREE.Color('#7c3aed') },
      uMasterOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const horizonShell = new THREE.Mesh(horizonGeo, horizonMat);
  horizonShell.renderOrder = -3;
  group.add(horizonShell);
  geometries.push(horizonGeo);
  materials.push(horizonMat);

  const pickTarget = new THREE.Object3D();
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);

  const update = (
    elapsedTime: number,
    _deltaTime: number,
    _camera: THREE.Camera,
    simDelta: number
  ) => {
    if (!group.visible) return;
    ptsMat.uniforms.uTime.value = elapsedTime;
    group.rotation.y += body.rotationSpeed * simDelta * 0.12;
  };

  const setQuality = (q: ResolvedQuality) => {
    const count =
      q === 'high' ? maxWebPoints : q === 'medium' ? Math.floor(maxWebPoints * 0.60) : Math.floor(maxWebPoints * 0.32);
    ptsGeo.setDrawRange(0, count);
    ptsMat.uniforms.uPixelRatio.value = getPixelRatioForQuality(q);
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    lineMat.uniforms.uMasterOpacity.value = clamped * 0.62;
    ptsMat.uniforms.uMasterOpacity.value = clamped * 0.90;
    horizonMat.uniforms.uMasterOpacity.value = clamped * 0.16;
  };

  // Start hidden until ScaleLayerManager fades in universe domain
  setDomainOpacity(0);

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}

// ============================================================================
// BUILDER 4: LOCAL GROUP GRAVITATIONAL HALO & INTERGALACTIC STREAMS
// ============================================================================

export function createLocalGroupObject(
  body: CelestialBody,
  quality: ResolvedQuality
): DeepSpaceBuildResult {
  const group = new THREE.Group();
  group.name = `galaxy-group-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius; // 2200
  const origin = body.fixedPosition
    ? new THREE.Vector3(...body.fixedPosition)
    : new THREE.Vector3(750, 110, -560);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const rand = mulberry32(31337);

  const shellGeo = new THREE.SphereGeometry(R * 1.15, 44, 32);
  const shellMat = new THREE.ShaderMaterial({
    vertexShader: macroHaloVertexShader,
    fragmentShader: macroHaloFragmentShader,
    uniforms: {
      uColorA: { value: new THREE.Color('#38bdf8') },
      uColorB: { value: new THREE.Color('#9333ea') },
      uMasterOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const shellMesh = new THREE.Mesh(shellGeo, shellMat);
  shellMesh.renderOrder = -2;
  group.add(shellMesh);
  geometries.push(shellGeo);
  materials.push(shellMat);

  // Intergalactic dwarf galaxies & dark-matter tidal streams relative to Local Group center
  const maxDwarfs = 2000;
  const positions = new Float32Array(maxDwarfs * 3);
  const colors = new Float32Array(maxDwarfs * 3);
  const sizes = new Float32Array(maxDwarfs);
  const twinkles = new Float32Array(maxDwarfs);

  const mwLocal = new THREE.Vector3(-460, 14, -340).sub(origin);
  const m31Local = new THREE.Vector3(2150, 340, -1650).sub(origin);
  const m33Local = new THREE.Vector3(2620, 190, -980).sub(origin);

  const cBlue = new THREE.Color('#7dd3fc');
  const cViolet = new THREE.Color('#c084fc');
  const cGold = new THREE.Color('#f0c987');
  const tmpP = new THREE.Vector3();
  const tmpC = new THREE.Color();

  for (let i = 0; i < maxDwarfs; i++) {
    if (i < maxDwarfs * 0.44) {
      const t = rand();
      if (i % 3 === 0) {
        tmpP.lerpVectors(mwLocal, m31Local, t);
      } else if (i % 3 === 1) {
        tmpP.lerpVectors(m31Local, m33Local, t);
      } else {
        tmpP.lerpVectors(mwLocal, m33Local, t);
      }
      const spread = 190 + 260 * Math.sin(t * Math.PI);
      tmpP.x += (rand() - 0.5) * spread;
      tmpP.y += (rand() - 0.5) * spread * 0.65;
      tmpP.z += (rand() - 0.5) * spread;
      tmpC.copy(cBlue).lerp(cViolet, rand());
    } else {
      const u = rand() * Math.PI * 2;
      const v = Math.acos(2 * rand() - 1);
      const r = 600 + Math.pow(rand(), 0.72) * (R * 1.12 - 600);
      tmpP.set(Math.sin(v) * Math.cos(u) * r, Math.cos(v) * r * 0.72, Math.sin(v) * Math.sin(u) * r);
      tmpC.copy(rand() < 0.65 ? cBlue : cGold).lerp(cViolet, rand() * 0.45);
    }

    positions[i * 3] = tmpP.x;
    positions[i * 3 + 1] = tmpP.y;
    positions[i * 3 + 2] = tmpP.z;

    colors[i * 3] = tmpC.r;
    colors[i * 3 + 1] = tmpC.g;
    colors[i * 3 + 2] = tmpC.b;

    sizes[i] = 1.2 + Math.pow(rand(), 2.4) * 3.4;
    twinkles[i] = rand();
  }

  const ptsGeo = new THREE.BufferGeometry();
  ptsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  ptsGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  ptsGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  ptsGeo.setAttribute('aTwinkle', new THREE.BufferAttribute(twinkles, 1));

  const ptsMat = new THREE.ShaderMaterial({
    vertexShader: galaxyPointsVertexShader,
    fragmentShader: galaxyPointsFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uSizeScale: { value: 125.0 },
      uMasterOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const dwarfPoints = new THREE.Points(ptsGeo, ptsMat);
  dwarfPoints.renderOrder = -1;
  group.add(dwarfPoints);
  geometries.push(ptsGeo);
  materials.push(ptsMat);

  const pickTarget = new THREE.Object3D();
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);

  const update = (
    elapsedTime: number,
    _deltaTime: number,
    _camera: THREE.Camera,
    _simDelta: number
  ) => {
    if (!group.visible) return;
    ptsMat.uniforms.uTime.value = elapsedTime;
  };

  const setQuality = (q: ResolvedQuality) => {
    const count =
      q === 'high' ? maxDwarfs : q === 'medium' ? Math.floor(maxDwarfs * 0.65) : Math.floor(maxDwarfs * 0.35);
    ptsGeo.setDrawRange(0, count);
    ptsMat.uniforms.uPixelRatio.value = getPixelRatioForQuality(q);
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    shellMat.uniforms.uMasterOpacity.value = clamped * 0.14;
    ptsMat.uniforms.uMasterOpacity.value = clamped * 0.72;
  };

  setDomainOpacity(0);

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}

// ============================================================================
// BUILDER 5: GAIA MULTI-MAGNITUDE PARALLAX STARFIELD + SKY BAND + DUST
// ============================================================================

interface StarShellRecord {
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  maxCount: number;
}

export function createBackdropGroup(quality: ResolvedQuality): BackdropHandle {
  const group = new THREE.Group();
  group.name = 'aether-space-backdrop';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const starShells: StarShellRecord[] = [];

  const rand = mulberry32(202612);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  // 1. Subtle Gaia Milky Way Galactic Sky Band Sphere (r = 24000 fits comfortably inside far = 42000)
  const skyGeo = new THREE.SphereGeometry(24000, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: skyBandVertexShader,
    fragmentShader: skyBandFragmentShader,
    uniforms: {
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -10;
  group.add(skyMesh);
  geometries.push(skyGeo);
  materials.push(skyMat);

  const blackbodyColors = [
    new THREE.Color('#9bbcff'), // O/B blue-white
    new THREE.Color('#cad8ff'), // A crisp blue-white
    new THREE.Color('#f4f7ff'), // F cold white
    new THREE.Color('#fff2d6'), // G solar pale gold
    new THREE.Color('#ffd3a1'), // K soft amber
    new THREE.Color('#ffb885'), // M warm red-orange dwarf
  ];
  const colorWeights = [0.18, 0.24, 0.26, 0.17, 0.10, 0.05];

  const pickBlackbodyColor = (): THREE.Color => {
    let r = rand();
    for (let i = 0; i < colorWeights.length; i++) {
      r -= colorWeights[i];
      if (r <= 0) return blackbodyColors[i];
    }
    return blackbodyColors[2];
  };

  // 2. Three Gaia Multi-Magnitude Parallax Starfield Shells (15,000 stars total on High)
  const shellSpecs = [
    { name: 'near', count: 2800, minR: 2600, maxR: 5400, minSize: 1.15, maxSize: 3.6 },
    { name: 'mid', count: 5200, minR: 5800, maxR: 11200, minSize: 0.95, maxSize: 3.1 },
    { name: 'far', count: 7000, minR: 11800, maxR: 20500, minSize: 0.85, maxSize: 2.5 },
  ];

  const galNormal = new THREE.Vector3(0.28, 0.86, 0.42).normalize();
  const galQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), galNormal);
  const tmpDir = new THREE.Vector3();

  for (const spec of shellSpecs) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(spec.count * 3);
    const col = new Float32Array(spec.count * 3);
    const sizes = new Float32Array(spec.count);
    const phases = new Float32Array(spec.count);

    for (let i = 0; i < spec.count; i++) {
      const clusterInBand = rand() < 0.40;
      const theta = rand() * Math.PI * 2;
      let cosPhi = 2 * rand() - 1;
      if (clusterInBand) {
        cosPhi = (rand() - 0.5) * 0.38;
      }
      const sinPhi = Math.sqrt(Math.max(1 - cosPhi * cosPhi, 0));
      tmpDir.set(sinPhi * Math.cos(theta), cosPhi, sinPhi * Math.sin(theta));

      if (clusterInBand) {
        tmpDir.applyQuaternion(galQuat);
      }

      const r = spec.minR + rand() * (spec.maxR - spec.minR);
      pos[i * 3] = tmpDir.x * r;
      pos[i * 3 + 1] = tmpDir.y * r;
      pos[i * 3 + 2] = tmpDir.z * r;

      const c = pickBlackbodyColor();
      const mag = Math.pow(rand(), 1.6);
      const lum = 0.45 + 0.55 * (1.0 - mag * 0.65);
      col[i * 3] = c.r * lum;
      col[i * 3 + 1] = c.g * lum;
      col[i * 3 + 2] = c.b * lum;

      // Authentic Gaia stellar magnitude power-law (countless crisp pinpoints, rare bright beacons)
      sizes[i] = spec.minSize + Math.pow(rand(), 3.6) * (spec.maxSize - spec.minSize);
      phases[i] = rand();
    }

    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const mat = new THREE.ShaderMaterial({
      vertexShader: deepStarsVertexShader,
      fragmentShader: deepStarsFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const pts = new THREE.Points(geo, mat);
    pts.name = `starfield-${spec.name}`;
    pts.renderOrder = -8;
    group.add(pts);

    geometries.push(geo);
    materials.push(mat);
    starShells.push({ geometry: geo, material: mat, maxCount: spec.count });
  }

  // 3. Floating Interstellar Local-Space Dust Particles
  const maxDust = 1400;
  const boxSize = 230.0;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(maxDust * 3);
  const dustSize = new Float32Array(maxDust);
  const dustSeed = new Float32Array(maxDust);

  for (let i = 0; i < maxDust; i++) {
    dustPos[i * 3] = (rand() - 0.5) * boxSize;
    dustPos[i * 3 + 1] = (rand() - 0.5) * boxSize;
    dustPos[i * 3 + 2] = (rand() - 0.5) * boxSize;
    dustSize[i] = 0.7 + rand() * 1.5;
    dustSeed[i] = rand();
  }

  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeed, 1));

  const dustMat = new THREE.ShaderMaterial({
    vertexShader: dustParticlesVertexShader,
    fragmentShader: dustParticlesFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uBoxSize: { value: boxSize },
      uPixelRatio: { value: pixelRatio },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.name = 'interstellar-dust';
  dustPoints.frustumCulled = false;
  dustPoints.renderOrder = 5;
  group.add(dustPoints);
  geometries.push(dustGeo);
  materials.push(dustMat);

  const camPos = new THREE.Vector3();

  const update = (elapsedTime: number, camera: THREE.Camera) => {
    camera.getWorldPosition(camPos);

    skyMesh.position.copy(camPos);
    skyMat.uniforms.uTime.value = elapsedTime;

    for (let i = 0; i < starShells.length; i++) {
      starShells[i].material.uniforms.uTime.value = elapsedTime;
    }

    dustMat.uniforms.uTime.value = elapsedTime;
    dustMat.uniforms.uCameraPos.value.copy(camPos);
  };

  const setQuality = (q: ResolvedQuality) => {
    const ratio = q === 'high' ? 1.0 : q === 'medium' ? 0.62 : 0.35;
    const pr = getPixelRatioForQuality(q);
    for (const shell of starShells) {
      shell.geometry.setDrawRange(0, Math.floor(shell.maxCount * ratio));
      shell.material.uniforms.uPixelRatio.value = pr;
    }
    dustGeo.setDrawRange(0, Math.floor(maxDust * ratio));
    dustMat.uniforms.uPixelRatio.value = pr;
    skyMesh.visible = true;
  };
  setQuality(quality);

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, update, setQuality, dispose };
}
