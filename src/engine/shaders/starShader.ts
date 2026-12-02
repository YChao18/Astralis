import * as THREE from 'three';
import type { CelestialBody, ResolvedQuality } from '../../types/universe';
import { getPixelRatioForQuality } from '../QualityManager';
import { GLSL_FBM_3D, GLSL_HASH_CRATERS, GLSL_SIMPLEX_3D } from './noiseChunks';

// ============================================================================
// 1. NASA SDO SUN PHOTOSPHERE SHADER
//    (Cellular Voronoi Granulation + Active-Latitude Sunspots + Faculae + Eddington Limb)
// ============================================================================

const starPhotosphereVertexShader = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const starPhotosphereFragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uPrimaryColor;
uniform vec3 uCoreColor;
uniform float uIsPulsar;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}
${GLSL_HASH_CRATERS}

// 3D cellular Voronoi distance returning (F1, F2 - F1) for boiling solar granulation cells
vec2 solarGranules(vec3 p) {
  vec3 ip = floor(p);
  vec3 fp = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int z = -1; z <= 1; z++) {
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec3 nb = vec3(float(x), float(y), float(z));
        vec3 rnd = hash33(ip + nb);
        // Gentle boiling convection cell drift
        vec3 pt = nb + 0.5 + 0.42 * sin(uTime * 0.42 + rnd * 6.2831);
        float d = length(pt - fp);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
  }
  return vec2(f1, f2 - f1);
}

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 dir = normalize(vLocalDir);
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);

  if (uIsPulsar > 0.5) {
    vec3 flow = vec3(uTime * 0.55, -uTime * 0.4, uTime * 0.25);
    float plasma = clamp(fbm5(dir * 5.2 + flow) * 0.5 + 0.5, 0.0, 1.0);
    float poleHeat = pow(abs(dir.y), 4.5);
    float pulse = 0.86 + 0.14 * sin(uTime * 11.0);
    vec3 col = mix(uPrimaryColor * 0.78, uCoreColor * 1.18, plasma * 0.65 + pow(max(ndotv, 0.001), 0.5) * 0.35);
    col += uCoreColor * poleHeat * 0.75 * pulse;
    gl_FragColor = vec4(col * uDomainOpacity, uDomainOpacity);
    return;
  }

  // Subtle domain-warped large-scale solar supergranulation & fine rice-grain convection cells
  vec3 slowFlow = vec3(uTime * 0.045, -uTime * 0.028, uTime * 0.036);
  vec3 warp = vec3(
    snoise(dir * 3.8 + slowFlow),
    snoise(dir * 3.8 - slowFlow.yzx + vec3(4.3)),
    snoise(dir * 3.8 + slowFlow.zxy + vec3(9.1))
  );

  // ~2.5x finer cellular granulation matching NASA SDO HMI/AIA photosphere scale
  vec2 cellFine = solarGranules(dir * 32.0 + warp * 0.55);
  float riceGrains = smoothstep(0.04, 0.34, cellFine.y);
  float microMottle = snoise(dir * 68.0 - warp * 0.65 + slowFlow * 1.4) * 0.5 + 0.5;
  float superGran = fbm5(dir * 6.5 + warp * 0.50 + slowFlow * 0.65) * 0.5 + 0.5;
  float plasmaMottle = clamp(superGran * 0.52 + riceGrains * 0.30 + microMottle * 0.18, 0.0, 1.0);

  // 3 localized magnetic Active Region (AR) bipolar sunspot groups at realistic active latitudes (±14°..±25°)
  float detailWarp = snoise(dir * 26.0 + warp * 0.4) * 0.022;
  vec3 ar1a = normalize(vec3(0.76,  0.29,  0.58));
  vec3 ar1b = normalize(vec3(0.84,  0.25,  0.48));
  vec3 ar2a = normalize(vec3(-0.72, -0.34,  0.60));
  vec3 ar2b = normalize(vec3(-0.62, -0.37,  0.69));
  vec3 ar3a = normalize(vec3(0.18, -0.26, -0.95));
  vec3 ar3b = normalize(vec3(0.30, -0.22, -0.93));

  float d1a = length(dir - ar1a) + detailWarp;
  float d1b = length(dir - ar1b) + detailWarp * 0.85;
  float d2a = length(dir - ar2a) + detailWarp;
  float d2b = length(dir - ar2b) + detailWarp * 0.85;
  float d3a = length(dir - ar3a) + detailWarp;
  float d3b = length(dir - ar3b) + detailWarp * 0.85;

  // Primary leader spots (umbra + fibrous penumbra) & smaller trailing pores
  float umbra = max(
    max(smoothstep(0.056, 0.030, d1a), smoothstep(0.032, 0.016, d1b)),
    max(
      max(smoothstep(0.050, 0.026, d2a), smoothstep(0.028, 0.014, d2b)),
      max(smoothstep(0.054, 0.028, d3a), smoothstep(0.030, 0.015, d3b))
    )
  );
  float penumbraMask = max(
    max(smoothstep(0.115, 0.055, d1a), smoothstep(0.064, 0.030, d1b)),
    max(
      max(smoothstep(0.102, 0.048, d2a), smoothstep(0.056, 0.026, d2b)),
      max(smoothstep(0.110, 0.052, d3a), smoothstep(0.060, 0.028, d3b))
    )
  ) * (1.0 - umbra);

  float penumbraFibers = 0.72 + 0.28 * sin(snoise(dir * 58.0) * 12.0);

  // Bright magnetic faculae & plages surrounding ONLY the 3 active regions
  float activeEnvelope = max(
    smoothstep(0.30, 0.09, min(d1a, d1b)),
    max(smoothstep(0.28, 0.08, min(d2a, d2b)), smoothstep(0.29, 0.08, min(d3a, d3b)))
  );
  float faculae = activeEnvelope * smoothstep(0.42, 0.76, superGran) * (1.0 - umbra - penumbraMask * 0.6);

  // Physical Eddington Solar Limb Darkening (blazing 5778K white-gold center -> deep fiery amber limb)
  float limb = pow(max(ndotv, 0.001), 0.56);
  float edgeChromosphere = pow(clamp(1.0 - ndotv, 0.0, 1.0), 4.5);

  // Soft incandescent photosphere palette (delicate plasma mottle, zero stained-glass web contrast)
  vec3 warmAmber = vec3(0.95, 0.54, 0.14);
  vec3 solarGold = mix(uPrimaryColor, vec3(1.0, 0.80, 0.36), 0.55);
  vec3 hotWhiteGold = mix(uCoreColor, vec3(1.0, 0.97, 0.86), 0.65);

  vec3 col = mix(warmAmber, solarGold * 1.06, smoothstep(0.14, 0.86, plasmaMottle));
  col = mix(col, hotWhiteGold * 1.18, smoothstep(0.32, 0.92, plasmaMottle) * limb * 0.76);

  // Eddington limb darkening curve (crisp glowing gold center -> rich deep orange edge)
  vec3 limbTint = mix(vec3(0.76, 0.26, 0.05), vec3(1.0, 0.98, 0.94), limb);
  col *= limbTint;

  // Bright active-region magnetic faculae (strongest near solar limb, just like real NASA SDO)
  col += vec3(1.28, 1.08, 0.64) * faculae * mix(0.22, 0.62, 1.0 - limb);

  // Localized sunspot penumbra (~5000K amber-brown) & umbra (~3800K dark crimson-charcoal)
  vec3 penumbraCol = vec3(0.42, 0.17, 0.04) * penumbraFibers;
  vec3 umbraCol = vec3(0.055, 0.018, 0.006);
  col = mix(col, penumbraCol, penumbraMask * 0.82);
  col = mix(col, umbraCol, umbra * 0.94);

  // Subtle fiery H-alpha chromospheric spicule rim right at the solar limb
  col += vec3(1.10, 0.38, 0.08) * edgeChromosphere * 0.68;

  gl_FragColor = vec4(col * uDomainOpacity, uDomainOpacity);
}
`;

// ============================================================================
// 2. 3D SOLAR PROMINENCE / CORONAL MAGNETIC LOOP SHADER
// ============================================================================

const prominenceVertexShader = /* glsl */ `
uniform float uTime;
uniform float uPhase;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  // Subtle magnetic Alfvén oscillation along the plasma arch crest
  float archMid = sin(uv.x * 3.14159265);
  vec3 displaced = position + normal * (sin(uv.x * 10.0 - uTime * 2.2 + uPhase) * 0.16 * archMid);

  vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const prominenceFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uDomainOpacity;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

${GLSL_SIMPLEX_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  // vUv.x = position along magnetic loop (0 -> 1); vUv.y = circumference around plasma tube
  float archT = vUv.x;
  float footFade = smoothstep(0.0, 0.14, archT) * smoothstep(1.0, 0.86, archT);

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  // Soft volumetric tube falloff (ethereal gaseous plasma arch, zero hard cylinder rim)
  float tubeSoft = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.85);

  // Smooth continuous incandescent H-alpha plasma strands along the magnetic flux loop
  float streamA = snoise(vec3(archT * 5.2 - uTime * 0.52 + uPhase, vUv.y * 2.2, uTime * 0.22));
  float streamB = snoise(vec3(archT * 10.5 + uTime * 0.36 - uPhase, vUv.y * 3.8, -uTime * 0.25));
  float filaments = smoothstep(-0.55, 0.62, streamA * 0.65 + streamB * 0.35);

  float flarePulse = 0.78 + 0.22 * sin(uTime * 1.05 + uPhase * 2.7 + archT * 3.5);

  vec3 baseRed = vec3(0.95, 0.26, 0.05);
  vec3 midAmber = vec3(1.18, 0.58, 0.14);
  vec3 hotCore = vec3(1.42, 1.08, 0.56);

  vec3 col = mix(baseRed, midAmber, filaments);
  col = mix(col, hotCore, smoothstep(0.55, 0.96, filaments) * tubeSoft);

  float alpha = footFade * tubeSoft * (0.42 + 0.58 * filaments) * flarePulse * 0.64 * uDomainOpacity;
  if (alpha < 0.005) discard;

  gl_FragColor = vec4(col * alpha * 1.28, clamp(alpha, 0.0, 0.88));
}
`;

// ============================================================================
// 3. VOLUMETRIC CORONA GLOW + DELICATE ANAMORPHIC OPTICAL GLARE
// ============================================================================

const coronaBillboardVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const coronaBillboardFragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uPrimaryColor;
uniform vec3 uCoreColor;
uniform float uIntensity;
uniform float uAnamorphicStrength;
uniform float uDomainOpacity;

varying vec2 vUv;

${GLSL_SIMPLEX_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float angle = atan(p.y, p.x);

  // Wispy animated radial helmet streamers & coronal plumes (SpaceEngine / eclipse aesthetic)
  vec3 rayCoord = vec3(cos(angle) * 2.8, sin(angle) * 2.8, uTime * 0.14);
  float streamers = 0.5 + 0.5 * snoise(rayCoord);
  float finePlumes = 0.5 + 0.5 * snoise(vec3(cos(angle * 3.0) * 5.2, sin(angle * 3.0) * 5.2, -uTime * 0.22));
  float rayMod = mix(0.68, 1.38, streamers * 0.62 + finePlumes * 0.38);

  // Refined tight radial falloff so the Sun never blows out into a flat white ball
  float innerGlow = exp(-r * 8.8) * 0.76;
  float midCorona = exp(-r * 4.1) * 0.32 * rayMod;
  float outerHaze = pow(clamp(1.0 - r, 0.0, 1.0), 4.6) * 0.10;

  // Subtle SpaceEngine optical anamorphic streak
  float horizStreak = exp(-abs(p.y) * 34.0) * exp(-abs(p.x) * 3.1) * uAnamorphicStrength;
  float vertStreak = exp(-abs(p.x) * 40.0) * exp(-abs(p.y) * 6.0) * uAnamorphicStrength * 0.24;

  float total = (innerGlow + midCorona + outerHaze + horizStreak + vertStreak) * uIntensity * uDomainOpacity;
  float edgeFade = smoothstep(1.0, 0.65, r);
  total *= edgeFade;

  vec3 col = mix(uPrimaryColor, uCoreColor, smoothstep(0.42, 0.04, r));
  col += uCoreColor * (horizStreak + vertStreak) * 0.42;

  gl_FragColor = vec4(col * total, clamp(total, 0.0, 0.90));
}
`;

// ============================================================================
// 4. CHROMOSPHERE VOLUMETRIC SHELL (BackSide 3D Fresnel Depth)
// ============================================================================

const chromosphereVertexShader = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const chromosphereFragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uPrimaryColor;
uniform vec3 uCoreColor;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

${GLSL_SIMPLEX_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewDot = clamp(dot(-N, V), 0.0, 1.0);
  float rim = clamp(viewDot / 0.55, 0.0, 1.0);
  float halo = pow(max(rim, 0.0001), 2.5);

  float flare = 0.72 + 0.28 * snoise(vLocalDir * 6.5 + vec3(uTime * 0.28, -uTime * 0.22, uTime * 0.16));
  vec3 col = mix(vec3(1.0, 0.36, 0.08), mix(uPrimaryColor, uCoreColor, 0.55), pow(max(rim, 0.0001), 1.6));
  float alpha = halo * flare * 0.62 * uDomainOpacity;

  gl_FragColor = vec4(col * alpha * 1.32, alpha);
}
`;

// ============================================================================
// 5. PULSAR RELATIVISTIC POLAR RADIATION JETS (Kept for Pulsar Compatibility)
// ============================================================================

const pulsarJetVertexShader = /* glsl */ `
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

const pulsarJetFragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uCoreColor;
uniform vec3 uOuterColor;
uniform float uOpacity;
uniform float uDomainOpacity;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

${GLSL_SIMPLEX_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  float axial = clamp(vUv.y, 0.0, 1.0);
  float angle = vUv.x * 6.2831853;

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float edgeSoft = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.45);

  float helixAngle = angle + axial * 12.0 - uTime * 7.5;
  vec3 waveCoord = vec3(cos(helixAngle) * 1.6, sin(helixAngle) * 1.6, axial * 6.5 - uTime * 4.8);
  float plasma = 0.5 + 0.5 * snoise(waveCoord);
  float pulse = 0.72 + 0.28 * sin(axial * 24.0 - uTime * 11.5);

  float baseFade = smoothstep(0.0, 0.08, axial);
  float tipFade = pow(max(1.0 - axial, 0.0001), 1.65);

  float intensity = baseFade * tipFade * edgeSoft * mix(0.55, 1.35, plasma) * pulse * uOpacity * uDomainOpacity;
  vec3 col = mix(uCoreColor, uOuterColor, smoothstep(0.08, 0.78, axial));
  col += vec3(0.92, 0.98, 1.0) * exp(-axial * 5.0) * edgeSoft * 0.7;

  gl_FragColor = vec4(col * intensity * 1.35, clamp(intensity, 0.0, 0.95));
}
`;

const pulsarParticlesVertexShader = /* glsl */ `
uniform float uTime;
uniform float uJetLength;
uniform float uPixelRatio;

attribute float aPhase;
attribute float aSpread;
attribute float aAngle;
attribute float aPole;
attribute float aSize;

varying float vLife;

void main() {
  float life = fract(aPhase + uTime * 0.42);
  vLife = life;

  float y = aPole * (1.0 + life * uJetLength);
  float radius = (0.14 + life * 1.35) * aSpread;
  float twist = aAngle + life * 7.5 - uTime * 3.2 * aPole;
  vec3 pos = vec3(cos(twist) * radius, y, sin(twist) * radius);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float dist = max(-mvPosition.z, 1.0);
  gl_PointSize = clamp((aSize * 210.0 * uPixelRatio) / dist, 1.2, 16.0);
}
`;

const pulsarParticlesFragmentShader = /* glsl */ `
uniform vec3 uCoreColor;
uniform vec3 uOuterColor;
uniform float uDomainOpacity;

varying float vLife;

void main() {
  if (uDomainOpacity < 0.005) discard;
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float glow = pow(clamp(1.0 - r, 0.0, 1.0), 2.2);
  float fade = smoothstep(0.0, 0.12, vLife) * smoothstep(1.0, 0.25, vLife) * uDomainOpacity;
  vec3 col = mix(uCoreColor, uOuterColor, vLife);

  gl_FragColor = vec4(col * glow * fade * 1.4, glow * fade);
}
`;

// ============================================================================
// HELPER: CREATE 3D MAGNETIC SOLAR PROMINENCE ARCH GEOMETRY
// ============================================================================

function createProminenceLoopGeometry(
  starRadius: number,
  latRad: number,
  lonRad: number,
  spanRad: number,
  archHeight: number,
  tiltAngle: number,
  tubeRadius: number
): THREE.TubeGeometry {
  // Build an arched dipole magnetic flux loop anchored into the photosphere at both footpoints
  const pStart = new THREE.Vector3();
  const pEnd = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();

  const halfSpan = spanRad * 0.5;
  const toSphere = (lat: number, lon: number, rad: number, out: THREE.Vector3) => {
    const cl = Math.cos(lat);
    return out.set(cl * Math.cos(lon) * rad, Math.sin(lat) * rad, cl * Math.sin(lon) * rad);
  };

  const dLat = Math.sin(tiltAngle) * halfSpan;
  const dLon = Math.cos(tiltAngle) * halfSpan;

  toSphere(latRad - dLat, lonRad - dLon, starRadius * 0.96, pStart);
  toSphere(latRad + dLat, lonRad + dLon, starRadius * 0.96, pEnd);
  toSphere(latRad - dLat * 0.42, lonRad - dLon * 0.42, starRadius + archHeight, c1);
  toSphere(latRad + dLat * 0.42, lonRad + dLon * 0.42, starRadius + archHeight, c2);

  const curve = new THREE.CubicBezierCurve3(pStart, c1, c2, pEnd);
  return new THREE.TubeGeometry(curve, 36, tubeRadius, 10, false);
}

// ============================================================================
// BUILDERS
// ============================================================================

export interface StarBuildResult {
  group: THREE.Group;
  pickTarget: THREE.Object3D;
  update: (elapsedTime: number, deltaTime: number, camera: THREE.Camera, simDelta: number) => void;
  setQuality: (quality: ResolvedQuality) => void;
  setDomainOpacity: (opacity: number) => void;
  dispose: () => void;
}

export function createStarObject(
  body: CelestialBody,
  quality: ResolvedQuality
): StarBuildResult {
  const group = new THREE.Group();
  group.name = `star-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius;
  const primaryColor = new THREE.Color(body.color || '#ffbe55');
  const coreColor = new THREE.Color(body.secondaryColor || '#fff4d4');

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // 1. NASA SDO Boiling Photosphere Shader (Granulation + Sunspots + Faculae)
  const photoMat = new THREE.ShaderMaterial({
    vertexShader: starPhotosphereVertexShader,
    fragmentShader: starPhotosphereFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uCoreColor: { value: coreColor.clone() },
      uIsPulsar: { value: 0.0 },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: false,
  });
  materials.push(photoMat);

  const lod = new THREE.LOD();
  const hiGeo = new THREE.SphereGeometry(R, 64, 64);
  const medGeo = new THREE.SphereGeometry(R, 36, 36);
  const loGeo = new THREE.SphereGeometry(R, 18, 18);
  geometries.push(hiGeo, medGeo, loGeo);

  const hiMesh = new THREE.Mesh(hiGeo, photoMat);
  const medMesh = new THREE.Mesh(medGeo, photoMat);
  const loMesh = new THREE.Mesh(loGeo, photoMat);
  hiMesh.userData.bodyId = body.id;
  medMesh.userData.bodyId = body.id;
  loMesh.userData.bodyId = body.id;

  lod.addLevel(hiMesh, 0);
  lod.addLevel(medMesh, R * 14);
  lod.addLevel(loMesh, R * 42);

  const spinGroup = new THREE.Group();
  spinGroup.rotation.z = body.axialTilt;
  spinGroup.add(lod);
  group.add(spinGroup);

  // 2. 3D Animated Solar Prominences & Coronal Magnetic Loops around Active Latitudes
  const prominenceGroup = new THREE.Group();
  prominenceGroup.name = `${body.id}-prominences`;
  spinGroup.add(prominenceGroup);

  const prominenceSpecs = [
    { lat: 0.24, lon: 0.35, span: 0.40, height: R * 0.22, tilt: 0.35, tube: R * 0.032, phase: 0.0 },
    { lat: -0.28, lon: 1.55, span: 0.46, height: R * 0.27, tilt: -0.45, tube: R * 0.036, phase: 1.4 },
    { lat: 0.18, lon: 2.85, span: 0.36, height: R * 0.19, tilt: 0.22, tube: R * 0.030, phase: 2.9 },
    { lat: -0.20, lon: 4.10, span: 0.44, height: R * 0.25, tilt: 0.60, tube: R * 0.034, phase: 4.1 },
    { lat: 0.34, lon: 5.25, span: 0.34, height: R * 0.18, tilt: -0.30, tube: R * 0.028, phase: 5.3 },
    { lat: -0.14, lon: 0.95, span: 0.30, height: R * 0.15, tilt: 0.78, tube: R * 0.026, phase: 3.6 },
  ];

  const promMats: THREE.ShaderMaterial[] = [];
  for (const spec of prominenceSpecs) {
    const pGeo = createProminenceLoopGeometry(
      R,
      spec.lat,
      spec.lon,
      spec.span,
      spec.height,
      spec.tilt,
      spec.tube
    );
    const pMat = new THREE.ShaderMaterial({
      vertexShader: prominenceVertexShader,
      fragmentShader: prominenceFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: spec.phase },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.renderOrder = 3;
    prominenceGroup.add(pMesh);
    geometries.push(pGeo);
    materials.push(pMat);
    promMats.push(pMat);
  }

  // 3. 3D Chromosphere Volumetric Shell
  const chromoGeo = new THREE.SphereGeometry(R * 1.19, 36, 36);
  const chromoMat = new THREE.ShaderMaterial({
    vertexShader: chromosphereVertexShader,
    fragmentShader: chromosphereFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uCoreColor: { value: coreColor.clone() },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const chromoMesh = new THREE.Mesh(chromoGeo, chromoMat);
  spinGroup.add(chromoMesh);
  geometries.push(chromoGeo);
  materials.push(chromoMat);

  // 4. Wispy Volumetric Corona Glow + Delicate Optical Glare Billboard
  const coronaExtent = R * 6.4;
  const coronaGeo = new THREE.PlaneGeometry(coronaExtent, coronaExtent);
  const coronaMat = new THREE.ShaderMaterial({
    vertexShader: coronaBillboardVertexShader,
    fragmentShader: coronaBillboardFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uCoreColor: { value: coreColor.clone() },
      uIntensity: { value: 0.72 },
      uAnamorphicStrength: { value: 0.34 },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });
  const coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
  coronaMesh.renderOrder = 4;
  group.add(coronaMesh);
  geometries.push(coronaGeo);
  materials.push(coronaMat);

  // Pick sphere
  const pickGeo = new THREE.SphereGeometry(R * 1.25, 16, 16);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);
  geometries.push(pickGeo);
  materials.push(pickMat);

  const camWorldPos = new THREE.Vector3();
  const groupWorldPos = new THREE.Vector3();
  const parentInvQuat = new THREE.Quaternion();
  const camWorldQuat = new THREE.Quaternion();

  const update = (
    elapsedTime: number,
    _deltaTime: number,
    camera: THREE.Camera,
    simDelta: number
  ) => {
    if (!group.visible) return;

    photoMat.uniforms.uTime.value = elapsedTime;
    chromoMat.uniforms.uTime.value = elapsedTime;
    coronaMat.uniforms.uTime.value = elapsedTime;
    for (let i = 0; i < promMats.length; i++) {
      promMats[i].uniforms.uTime.value = elapsedTime;
    }

    spinGroup.rotation.y += body.rotationSpeed * simDelta;
    lod.update(camera);

    camera.getWorldQuaternion(camWorldQuat);
    group.getWorldQuaternion(parentInvQuat).invert();
    coronaMesh.quaternion.copy(parentInvQuat).multiply(camWorldQuat);

    group.getWorldPosition(groupWorldPos);
    camera.getWorldPosition(camWorldPos);
    const dist = groupWorldPos.distanceTo(camWorldPos);
    const farBoost = THREE.MathUtils.clamp((dist - R * 12) / (R * 80), 0, 1);
    coronaMesh.scale.setScalar(1.0 + farBoost * 0.55);
  };

  const setQuality = (q: ResolvedQuality) => {
    chromoMesh.visible = q !== 'low';
    prominenceGroup.visible = q !== 'low';
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    photoMat.uniforms.uDomainOpacity.value = clamped;
    photoMat.transparent = clamped < 0.995;
    chromoMat.uniforms.uDomainOpacity.value = clamped;
    coronaMat.uniforms.uDomainOpacity.value = clamped;
    for (let i = 0; i < promMats.length; i++) {
      promMats[i].uniforms.uDomainOpacity.value = clamped;
    }
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}

// ============================================================================
// PULSAR BUILDER
// ============================================================================

export function createPulsarObject(
  body: CelestialBody,
  quality: ResolvedQuality
): StarBuildResult {
  const group = new THREE.Group();
  group.name = `pulsar-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius;
  const primaryColor = new THREE.Color(body.color || '#22d3ee');
  const outerColor = new THREE.Color(body.secondaryColor || '#a855f7');
  const coreWhite = new THREE.Color('#f0faff');

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const tiltFrame = new THREE.Group();
  tiltFrame.rotation.z = body.axialTilt;
  group.add(tiltFrame);

  const spinFrame = new THREE.Group();
  tiltFrame.add(spinFrame);

  const magneticFrame = new THREE.Group();
  magneticFrame.rotation.z = 0.34;
  spinFrame.add(magneticFrame);

  const coreRadius = R * 0.72;
  const coreGeo = new THREE.SphereGeometry(coreRadius, 40, 40);
  const coreMat = new THREE.ShaderMaterial({
    vertexShader: starPhotosphereVertexShader,
    fragmentShader: starPhotosphereFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uCoreColor: { value: coreWhite.clone() },
      uIsPulsar: { value: 1.0 },
      uDomainOpacity: { value: 1.0 },
    },
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.userData.bodyId = body.id;
  magneticFrame.add(coreMesh);
  geometries.push(coreGeo);
  materials.push(coreMat);

  const jetLength = R * 18.5;
  const createJetPair = (
    topRadius: number,
    bottomRadius: number,
    length: number,
    opacity: number
  ) => {
    const geo = new THREE.CylinderGeometry(topRadius, bottomRadius, length, 32, 24, true);
    geo.translate(0, length * 0.5 + coreRadius * 0.85, 0);

    const mat = new THREE.ShaderMaterial({
      vertexShader: pulsarJetVertexShader,
      fragmentShader: pulsarJetFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uCoreColor: { value: primaryColor.clone() },
        uOuterColor: { value: outerColor.clone() },
        uOpacity: { value: opacity },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const northJet = new THREE.Mesh(geo, mat);
    northJet.renderOrder = 3;
    magneticFrame.add(northJet);

    const southJet = new THREE.Mesh(geo, mat);
    southJet.rotation.x = Math.PI;
    southJet.renderOrder = 3;
    magneticFrame.add(southJet);

    geometries.push(geo);
    materials.push(mat);
    return mat;
  };

  const innerJetMat = createJetPair(R * 0.95, R * 0.18, jetLength, 1.05);
  const outerJetMat = createJetPair(R * 2.5, R * 0.42, jetLength * 0.94, 0.56);

  const maxParticles = 640;
  const partGeo = new THREE.BufferGeometry();
  const positions = new Float32Array(maxParticles * 3);
  const phases = new Float32Array(maxParticles);
  const spreads = new Float32Array(maxParticles);
  const angles = new Float32Array(maxParticles);
  const poles = new Float32Array(maxParticles);
  const sizes = new Float32Array(maxParticles);

  for (let i = 0; i < maxParticles; i++) {
    positions[i * 3] = 0;
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = 0;
    phases[i] = Math.random();
    spreads[i] = 0.25 + Math.random() * 0.95;
    angles[i] = Math.random() * Math.PI * 2;
    poles[i] = i % 2 === 0 ? 1.0 : -1.0;
    sizes[i] = 0.7 + Math.random() * 1.4;
  }

  partGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  partGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  partGeo.setAttribute('aSpread', new THREE.BufferAttribute(spreads, 1));
  partGeo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
  partGeo.setAttribute('aPole', new THREE.BufferAttribute(poles, 1));
  partGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  partGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), jetLength + R * 4);

  const partMat = new THREE.ShaderMaterial({
    vertexShader: pulsarParticlesVertexShader,
    fragmentShader: pulsarParticlesFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uJetLength: { value: jetLength },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uCoreColor: { value: coreWhite.clone() },
      uOuterColor: { value: outerColor.clone() },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const jetParticles = new THREE.Points(partGeo, partMat);
  jetParticles.frustumCulled = false;
  jetParticles.renderOrder = 4;
  magneticFrame.add(jetParticles);
  geometries.push(partGeo);
  materials.push(partMat);

  const haloGeo = new THREE.PlaneGeometry(R * 5.2, R * 5.2);
  const haloMat = new THREE.ShaderMaterial({
    vertexShader: coronaBillboardVertexShader,
    fragmentShader: coronaBillboardFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uCoreColor: { value: coreWhite.clone() },
      uIntensity: { value: 0.48 },
      uAnamorphicStrength: { value: 0.32 },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.renderOrder = 4;
  group.add(haloMesh);
  geometries.push(haloGeo);
  materials.push(haloMat);

  const pickGeo = new THREE.SphereGeometry(R * 2.6, 16, 16);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);
  geometries.push(pickGeo);
  materials.push(pickMat);

  const parentInvQuat = new THREE.Quaternion();
  const camWorldQuat = new THREE.Quaternion();

  const update = (
    elapsedTime: number,
    deltaTime: number,
    camera: THREE.Camera,
    simDelta: number
  ) => {
    if (!group.visible) return;
    coreMat.uniforms.uTime.value = elapsedTime;
    innerJetMat.uniforms.uTime.value = elapsedTime;
    outerJetMat.uniforms.uTime.value = elapsedTime;
    partMat.uniforms.uTime.value = elapsedTime;
    haloMat.uniforms.uTime.value = elapsedTime;

    const spinStep = Math.max(Math.abs(simDelta) * 0.45, deltaTime * 0.65);
    spinFrame.rotation.y += body.rotationSpeed * spinStep * 0.55;

    camera.getWorldQuaternion(camWorldQuat);
    group.getWorldQuaternion(parentInvQuat).invert();
    haloMesh.quaternion.copy(parentInvQuat).multiply(camWorldQuat);
  };

  const setQuality = (q: ResolvedQuality) => {
    const count = q === 'high' ? maxParticles : q === 'medium' ? 380 : 180;
    partGeo.setDrawRange(0, count);
    outerJetMat.visible = q !== 'low';
    partMat.uniforms.uPixelRatio.value = getPixelRatioForQuality(q);
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    coreMat.uniforms.uDomainOpacity.value = clamped;
    coreMat.transparent = clamped < 0.995;
    innerJetMat.uniforms.uDomainOpacity.value = clamped;
    outerJetMat.uniforms.uDomainOpacity.value = clamped;
    partMat.uniforms.uDomainOpacity.value = clamped;
    haloMat.uniforms.uDomainOpacity.value = clamped;
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}
