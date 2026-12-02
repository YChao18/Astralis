import * as THREE from 'three';
import type { CelestialBody, ResolvedQuality } from '../../types/universe';
import { GLSL_FBM_3D, GLSL_SIMPLEX_3D } from './noiseChunks';

// ============================================================================
// 1. EVENT HORIZON + RAZOR-THIN PHOTON RING SHADER
// ============================================================================

const eventHorizonVertexShader = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const eventHorizonFragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uAccentColor;
uniform vec3 uHotColor;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float rim = 1.0 - ndotv;

  // Absolute pitch-black Event Horizon interior with a razor-thin photon ring strictly at the limb
  float hairline = pow(max(rim, 0.0001), 22.0) * smoothstep(0.84, 0.995, rim);
  float subtlePulse = 0.95 + 0.05 * sin(uTime * 2.1 + vNormalWorld.y * 5.0);

  vec3 ringColor = mix(uAccentColor, uHotColor, smoothstep(0.91, 0.995, rim));
  vec3 col = ringColor * hairline * 1.25 * subtlePulse;

  gl_FragColor = vec4(col * uDomainOpacity, uDomainOpacity);
}
`;

// ============================================================================
// 2. RELATIVISTIC ACCRETION DISK SHADER (Keplerian Shear + Doppler Beaming)
// ============================================================================

const accretionDiskVertexShader = /* glsl */ `
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldTangent;
varying vec3 vDiskNormal;
varying vec2 vUv;

void main() {
  vLocalPos = position;
  vUv = uv;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;

  // Counter-clockwise Keplerian tangent velocity in local XZ plane (+z, 0, -x)
  vec3 localTangent = vec3(position.z, 0.0, -position.x);
  float lenT = length(localTangent);
  localTangent = lenT > 1e-5 ? (localTangent / lenT) : vec3(1.0, 0.0, 0.0);

  mat3 worldRot = mat3(modelMatrix);
  vWorldTangent = normalize(worldRot * localTangent);
  vDiskNormal = normalize(worldRot * vec3(0.0, 1.0, 0.0));

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const accretionDiskFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uInnerRadius;
uniform float uOuterRadius;
uniform vec3 uHotColor;
uniform vec3 uMidColor;
uniform vec3 uOuterColor;
uniform float uOpacityScale;
uniform float uLayerPhase;
uniform float uDomainOpacity;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldTangent;
varying vec3 vDiskNormal;
varying vec2 vUv;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;
  // Local XZ plane coordinates (ring geometry lies in XZ after rotation)
  float r = length(vLocalPos.xz);
  float t = clamp((r - uInnerRadius) / max(uOuterRadius - uInnerRadius, 0.001), 0.0, 1.0);

  if (r < uInnerRadius || r > uOuterRadius) {
    discard;
  }

  float angle = atan(vLocalPos.z, vLocalPos.x);

  // Differential Keplerian shear: inner orbits spin dramatically faster
  float shear = 5.8 * pow(max(1.0 - t, 0.001), 1.55);
  float spin = uTime * (0.52 + 0.58 * (1.0 - t)) + uLayerPhase;
  float spiralA = angle + shear - spin;
  float spiralB = angle * 2.0 + shear * 1.4 - spin * 1.25;

  // Seamless 3D coordinates around the ring (zero atan wrap seam)
  float radCoord = 1.25 + t * 3.6;
  vec3 p1 = vec3(cos(spiralA) * radCoord, sin(spiralA) * radCoord, t * 4.8 - uTime * 0.14 + uLayerPhase);
  vec3 p2 = vec3(cos(spiralB) * (radCoord * 1.55), sin(spiralB) * (radCoord * 1.55), t * 7.8 + uTime * 0.22);

  float n1 = fbm3(p1);
  float n2 = fbm3(p2 * 1.7);

  // High-contrast concentric sheared plasma lanes + dark dust gaps
  float rings = 0.5 + 0.5 * sin(t * 48.0 + n1 * 5.2 - uTime * 1.4);
  float fineRings = 0.5 + 0.5 * sin(t * 108.0 - n2 * 3.4 + uTime * 0.95);
  float turbContrast = smoothstep(-0.32, 0.58, n1 * 0.65 + n2 * 0.45);
  float filament = mix(0.24, 1.25, turbContrast) * mix(0.55, 1.25, rings * 0.65 + fineRings * 0.35);

  // Radial density profile: crisp luminous ISCO inner rim, dramatic textured mid-disk, smooth outer fade
  float innerFade = smoothstep(0.0, 0.065, t);
  float outerFade = pow(max(1.0 - smoothstep(0.22, 1.0, t), 0.0001), 1.75);
  float iscoRim = exp(-pow((t - 0.045) * 19.0, 2.0)) * 0.95;
  float density = innerFade * outerFade * filament + iscoRim * innerFade;

  // Relativistic Doppler beaming using world-space tangent passed from vertex shader
  vec3 worldTangent = normalize(vWorldTangent);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float doppler = dot(worldTangent, viewDir);

  // Approaching side brightens & shifts slightly cold white-blue; receding dims & deepens to ember
  float beaming = pow(clamp(1.0 + 0.36 * doppler, 0.46, 1.46), 2.1);

  // Radial blackbody temperature ramp: white-gold ISCO -> radiant amber -> burnt crimson -> deep violet
  vec3 col = mix(uHotColor, uMidColor, smoothstep(0.02, 0.32, t));
  col = mix(col, vec3(0.68, 0.22, 0.09), smoothstep(0.32, 0.70, t));
  col = mix(col, uOuterColor, smoothstep(0.68, 0.98, t));

  vec3 blueShift = vec3(0.88, 0.96, 1.12);
  vec3 redShift = vec3(1.10, 0.68, 0.46);
  col *= mix(redShift, blueShift, clamp(doppler * 0.5 + 0.5, 0.0, 1.0));

  col += uHotColor * iscoRim * 0.48;

  // Slight grazing-angle brightness for volumetric plasma feel
  vec3 diskNormal = normalize(vDiskNormal);
  float viewGrazing = 1.0 - abs(dot(diskNormal, viewDir));
  float thicknessBoost = mix(0.95, 1.22, pow(max(viewGrazing, 0.0001), 2.0));

  vec3 finalColor = col * density * beaming * thicknessBoost * 0.92 * uDomainOpacity;
  float alpha = clamp(density * beaming * uOpacityScale, 0.0, 0.92) * uDomainOpacity;

  gl_FragColor = vec4(finalColor, alpha);
}
`;

// ============================================================================
// 3. GRAVITATIONAL LENSING WARPED HALO SHADER (Interstellar Upper/Lower Arches)
// ============================================================================

const lensingHaloVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const lensingHaloFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uQuadRadius;   // Half-size of billboard in units of Event Horizon radius R
uniform float uViewElevation; // abs(dot(viewDir, spinAxis)) in [0, 1]
uniform vec3 uHotColor;
uniform vec3 uMidColor;
uniform vec3 uOuterColor;
uniform float uDomainOpacity;

varying vec2 vUv;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;
  // Coordinates in units of Event Horizon radius R (r = 1.0 is the event horizon edge)
  vec2 p = (vUv * 2.0 - 1.0) * uQuadRadius;
  float r = length(p);

  // Strictly outside the pitch-black Event Horizon shadow (zero wash over the void!)
  if (r < 1.02 || r > uQuadRadius) {
    discard;
  }

  float angle = atan(p.y, p.x);
  // Edge-on viewing maximizes the iconic upper & lower bent accretion arches
  float edgeOnFactor = smoothstep(0.90, 0.14, uViewElevation);

  // Upper arch curves cleanly OVER the shadow; lower arch curves tighter UNDER the shadow
  float vertBias = abs(p.y) / max(r, 0.001);
  float archMask = smoothstep(0.10, 0.74, vertBias);

  float upperLowerScale = p.y >= 0.0 ? 1.0 : 0.82;
  float archOuter = mix(1.30, 2.38 * upperLowerScale, archMask * edgeOnFactor);
  float archT = clamp((r - 1.04) / max(archOuter - 1.04, 0.05), 0.0, 1.0);

  // Swirling high-contrast plasma filaments wrapped along the gravitationally bent light path
  float flowAngle = angle - uTime * 0.58 - 2.9 * pow(max(1.0 - archT, 0.001), 1.45);
  vec3 noiseCoord = vec3(
    cos(flowAngle) * (1.5 + archT * 2.6),
    sin(flowAngle) * (1.5 + archT * 2.6),
    archT * 4.2 - uTime * 0.18
  );
  float turb = fbm3(noiseCoord);
  float streaks = 0.5 + 0.5 * sin(archT * 34.0 + turb * 4.6 - uTime * 1.45);

  float horizonSoft = smoothstep(1.02, 1.075, r);
  float archFalloff = pow(max(1.0 - archT, 0.0001), 2.35);
  float filamentMod = mix(0.32, 1.28, streaks * 0.55 + smoothstep(-0.35, 0.55, turb) * 0.45);
  float archIntensity = horizonSoft * archFalloff * mix(0.18, 0.92, archMask * edgeOnFactor) * filamentMod;

  // Razor-sharp bright Einstein Photon Ring hugging r ~ 1.055 from ALL angles
  float photonRing = exp(-pow((r - 1.055) * 28.0, 2.0)) * 1.18;
  float secondaryRing = exp(-pow((r - 1.15) * 14.0, 2.0)) * 0.28;

  // Relativistic Doppler asymmetry matching the main accretion disk
  float doppler = clamp(-p.x / max(r, 0.001), -1.0, 1.0);
  float beaming = pow(clamp(1.0 + 0.32 * doppler * (0.4 + 0.6 * edgeOnFactor), 0.52, 1.42), 1.85);

  // Rich Interstellar color palette: hot ivory-gold inner -> deep amber -> ember -> cosmic violet
  vec3 archColor = mix(uHotColor, uMidColor, smoothstep(0.04, 0.40, archT));
  archColor = mix(archColor, vec3(0.68, 0.22, 0.10), smoothstep(0.40, 0.80, archT));
  archColor = mix(archColor, uOuterColor, smoothstep(0.75, 1.0, archT));

  // Approaching side gets subtle crisp cosmic-blue tint, receding deepens to amber-red
  vec3 dopplerTint = mix(vec3(1.10, 0.72, 0.50), vec3(0.88, 0.96, 1.14), doppler * 0.5 + 0.5);
  archColor *= dopplerTint;

  // Delicate outer spacetime aura (kept restrained so deep space stays pitch-dark)
  float outerAura = exp(-pow((r - 1.08) * 1.15, 2.0)) * 0.09 * horizonSoft;
  vec3 auraColor = mix(uMidColor, uOuterColor, smoothstep(1.3, 3.0, r));

  vec3 col = archColor * archIntensity * beaming * 0.88
           + mix(uHotColor, vec3(0.78, 0.90, 1.0), clamp(doppler * 0.4, 0.0, 0.4)) * (photonRing + secondaryRing) * (0.78 + 0.28 * beaming)
           + auraColor * outerAura;

  float quadEdgeFade = smoothstep(uQuadRadius, uQuadRadius * 0.74, r);
  col *= quadEdgeFade * uDomainOpacity;

  float alpha = clamp((archIntensity * 0.82 + photonRing * 0.95 + secondaryRing + outerAura) * quadEdgeFade, 0.0, 0.95) * uDomainOpacity;
  gl_FragColor = vec4(col, alpha);
}
`;

// ============================================================================
// 4. OUTER SPACETIME DISTORTION / EINSTEIN SHIMMER SHELL
// ============================================================================

const distortionShellVertexShader = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalPos;

void main() {
  vLocalPos = position;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const distortionShellFragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uRimColorA;
uniform vec3 uRimColorB;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalPos;

${GLSL_SIMPLEX_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = abs(dot(N, V));

  float fresnel = pow(clamp(1.0 - ndotv, 0.0, 1.0), 4.2);
  float innerFade = smoothstep(0.05, 0.42, ndotv);

  float ripple = snoise(normalize(vLocalPos) * 3.8 + vec3(uTime * 0.14, -uTime * 0.11, uTime * 0.09));
  float shimmer = 0.65 + 0.35 * sin(ripple * 6.0 + uTime * 0.8);

  vec3 col = mix(uRimColorA, uRimColorB, clamp(ripple * 0.5 + 0.5, 0.0, 1.0));
  float intensity = fresnel * innerFade * shimmer * 0.28 * uDomainOpacity;

  gl_FragColor = vec4(col * intensity, intensity);
}
`;

// ============================================================================
// BUILDER
// ============================================================================

export interface BlackHoleBuildResult {
  group: THREE.Group;
  pickTarget: THREE.Object3D;
  update: (elapsedTime: number, deltaTime: number, camera: THREE.Camera, simDelta: number) => void;
  setQuality: (quality: ResolvedQuality) => void;
  setDomainOpacity: (opacity: number) => void;
  dispose: () => void;
}

export function createBlackHoleObject(
  body: CelestialBody,
  quality: ResolvedQuality
): BlackHoleBuildResult {
  const group = new THREE.Group();
  group.name = `blackhole-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius;
  const midColor = new THREE.Color(body.color || '#ff9d3b');
  const hotColor = new THREE.Color(body.secondaryColor || '#fff5e0');
  const outerColor = new THREE.Color('#6b21a8'); // Deep nebula violet-crimson tail

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // Tilted gravitational frame (Kerr spin axis)
  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.z = body.axialTilt;
  tiltGroup.rotation.x = 0.14;
  group.add(tiltGroup);

  // 1. Event Horizon Sphere (pure pitch-black shadow + razor-thin photon ring)
  const sphereSegs = quality === 'low' ? 32 : 64;
  const horizonGeo = new THREE.SphereGeometry(R, sphereSegs, sphereSegs);
  const horizonMat = new THREE.ShaderMaterial({
    vertexShader: eventHorizonVertexShader,
    fragmentShader: eventHorizonFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uAccentColor: { value: midColor.clone() },
      uHotColor: { value: hotColor.clone() },
      uDomainOpacity: { value: 1.0 },
    },
    depthWrite: true,
    depthTest: true,
    transparent: false,
  });
  const horizonMesh = new THREE.Mesh(horizonGeo, horizonMat);
  horizonMesh.name = `${body.id}-horizon`;
  horizonMesh.renderOrder = 1;
  horizonMesh.userData.bodyId = body.id;
  tiltGroup.add(horizonMesh);
  geometries.push(horizonGeo);
  materials.push(horizonMat);

  // 2. Relativistic Accretion Disk (multi-layered for lush volumetric depth)
  const diskInner = R * 1.28;
  const diskOuter = R * 4.55;
  const radialSegs = quality === 'low' ? 72 : 128;
  const ringSegs = quality === 'low' ? 16 : 32;

  const createDiskLayer = (
    inner: number,
    outer: number,
    yOffset: number,
    opacityScale: number,
    layerPhase: number
  ) => {
    const geo = new THREE.RingGeometry(inner, outer, radialSegs, ringSegs);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: accretionDiskVertexShader,
      fragmentShader: accretionDiskFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uInnerRadius: { value: inner },
        uOuterRadius: { value: outer },
        uHotColor: { value: hotColor.clone() },
        uMidColor: { value: midColor.clone() },
        uOuterColor: { value: outerColor.clone() },
        uOpacityScale: { value: opacityScale },
        uLayerPhase: { value: layerPhase },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = yOffset;
    mesh.renderOrder = 3;
    tiltGroup.add(mesh);
    geometries.push(geo);
    materials.push(mat);
    return mat;
  };

  const mainDiskMat = createDiskLayer(diskInner, diskOuter, 0, 0.9, 0.0);
  const upperCoronaDiskMat = createDiskLayer(diskInner * 1.04, diskOuter * 0.84, R * 0.05, 0.18, 2.1);
  const lowerCoronaDiskMat = createDiskLayer(diskInner * 1.04, diskOuter * 0.84, -R * 0.05, 0.18, 4.3);

  // 3. View-aligned Gravitational Lensing Warped Halo (Upper & Lower Gargantua Arches)
  const quadRadiusFactor = 4.9;
  const lensingGeo = new THREE.PlaneGeometry(R * quadRadiusFactor * 2, R * quadRadiusFactor * 2);
  const lensingMat = new THREE.ShaderMaterial({
    vertexShader: lensingHaloVertexShader,
    fragmentShader: lensingHaloFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uQuadRadius: { value: quadRadiusFactor },
      uViewElevation: { value: 0.2 },
      uHotColor: { value: hotColor.clone() },
      uMidColor: { value: midColor.clone() },
      uOuterColor: { value: outerColor.clone() },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const lensingMesh = new THREE.Mesh(lensingGeo, lensingMat);
  lensingMesh.renderOrder = 2;
  group.add(lensingMesh);
  geometries.push(lensingGeo);
  materials.push(lensingMat);

  // 4. Outer Spacetime Distortion Shell
  const distGeo = new THREE.SphereGeometry(R * 2.85, 40, 40);
  const distMat = new THREE.ShaderMaterial({
    vertexShader: distortionShellVertexShader,
    fragmentShader: distortionShellFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uRimColorA: { value: new THREE.Color('#7c3aed') },
      uRimColorB: { value: new THREE.Color('#f0c987') },
      uDomainOpacity: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const distMesh = new THREE.Mesh(distGeo, distMat);
  distMesh.renderOrder = 4;
  tiltGroup.add(distMesh);
  geometries.push(distGeo);
  materials.push(distMat);

  // Invisible generous pick sphere so clicking anywhere near the black hole or inner disk selects it
  const pickGeo = new THREE.SphereGeometry(R * 2.35, 16, 16);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);
  geometries.push(pickGeo);
  materials.push(pickMat);

  // Reusable scratch vectors for zero-GC per-frame billboard orientation
  const bhWorldPos = new THREE.Vector3();
  const camWorldPos = new THREE.Vector3();
  const viewDir = new THREE.Vector3();
  const spinAxisWorld = new THREE.Vector3();
  const rightAxis = new THREE.Vector3();
  const upAxis = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();
  const parentInvQuat = new THREE.Quaternion();
  const targetQuat = new THREE.Quaternion();
  const tiltWorldQuat = new THREE.Quaternion();

  const update = (
    elapsedTime: number,
    _deltaTime: number,
    camera: THREE.Camera,
    _simDelta: number
  ) => {
    if (!group.visible) return;
    const t = elapsedTime;
    horizonMat.uniforms.uTime.value = t;
    mainDiskMat.uniforms.uTime.value = t;
    upperCoronaDiskMat.uniforms.uTime.value = t;
    lowerCoronaDiskMat.uniforms.uTime.value = t;
    lensingMat.uniforms.uTime.value = t;
    distMat.uniforms.uTime.value = t;

    // Orient the gravitational lensing halo billboard toward camera,
    // aligned with the black hole's tilted spin axis so upper & lower arches
    // wrap seamlessly around the event horizon from ANY viewing angle.
    group.getWorldPosition(bhWorldPos);
    camera.getWorldPosition(camWorldPos);
    viewDir.subVectors(camWorldPos, bhWorldPos);
    const dist = viewDir.length();
    if (dist > 0.0001) {
      viewDir.divideScalar(dist);
    } else {
      viewDir.set(0, 0, 1);
    }

    tiltGroup.getWorldQuaternion(tiltWorldQuat);
    spinAxisWorld.set(0, 1, 0).applyQuaternion(tiltWorldQuat).normalize();

    const elevation = Math.abs(viewDir.dot(spinAxisWorld));
    lensingMat.uniforms.uViewElevation.value = elevation;

    // Gram-Schmidt orthonormal basis: Z = viewDir, Y = projected spinAxis, X = Y x Z
    upAxis.copy(spinAxisWorld).addScaledVector(viewDir, -viewDir.dot(spinAxisWorld));
    if (upAxis.lengthSq() < 1e-4) {
      // Camera is near pole: use fallback tangent axis
      upAxis.set(1, 0, 0).applyQuaternion(tiltWorldQuat);
      upAxis.addScaledVector(viewDir, -viewDir.dot(upAxis));
    }
    upAxis.normalize();
    rightAxis.crossVectors(upAxis, viewDir).normalize();
    upAxis.crossVectors(viewDir, rightAxis).normalize();

    basisMat.makeBasis(rightAxis, upAxis, viewDir);
    targetQuat.setFromRotationMatrix(basisMat);

    // Convert world quaternion to group's local space
    group.getWorldQuaternion(parentInvQuat).invert();
    lensingMesh.quaternion.copy(parentInvQuat).multiply(targetQuat);
  };

  const setQuality = (q: ResolvedQuality) => {
    const showExtraLayers = q !== 'low';
    upperCoronaDiskMat.visible = showExtraLayers;
    lowerCoronaDiskMat.visible = showExtraLayers;
    distMesh.visible = q !== 'low';
  };

  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    horizonMat.uniforms.uDomainOpacity.value = clamped;
    horizonMat.transparent = clamped < 0.995;
    mainDiskMat.uniforms.uDomainOpacity.value = clamped;
    upperCoronaDiskMat.uniforms.uDomainOpacity.value = clamped;
    lowerCoronaDiskMat.uniforms.uDomainOpacity.value = clamped;
    lensingMat.uniforms.uDomainOpacity.value = clamped;
    distMat.uniforms.uDomainOpacity.value = clamped;
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}
