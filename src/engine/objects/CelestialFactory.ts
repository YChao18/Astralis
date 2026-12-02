import * as THREE from 'three';
import type {
  BackdropHandle,
  CelestialBody,
  CelestialObjectHandle,
  ResolvedQuality,
} from '../../types/universe';
import { createBlackHoleObject } from '../shaders/blackHoleShader';
import {
  createBackdropGroup,
  createGalaxyObject,
  createLocalGroupObject,
  createNebulaObject,
  createObservableUniverseObject,
} from '../shaders/nebulaShader';
import { createPlanetObject } from '../shaders/planetShader';
import { createPulsarObject, createStarObject } from '../shaders/starShader';

// ============================================================================
// INSTANCED ASTEROID BELT SHADER (GPU Keplerian Orbit + Per-Rock 3D Tumbling)
// ============================================================================

const asteroidVertexShader = /* glsl */ `
uniform float uSimTime;
uniform float uElapsedTime;

attribute vec4 aOrbit;     // x = radius, y = initialAngle, z = yOffset, w = angularSpeed
attribute vec4 aTumble;    // xyz = normalized spin axis, w = spinSpeed
attribute vec3 aScale;     // non-uniform rock dimensions
attribute vec3 aRockColor; // per-instance silicate/iron albedo

varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vColor;

vec3 rotateAxisAngle(vec3 v, vec3 axis, float angle) {
  float s = sin(angle);
  float c = cos(angle);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

void main() {
  vColor = aRockColor;

  // Individual 3D tumbling around each asteroid's unique spin axis
  float spinAngle = aTumble.w * (uElapsedTime * 0.55 + uSimTime * 0.35) + aOrbit.y * 5.0;
  vec3 scaledPos = position * aScale;
  vec3 rotatedPos = rotateAxisAngle(scaledPos, aTumble.xyz, spinAngle);
  vec3 rotatedNorm = normalize(rotateAxisAngle(normal / max(aScale, vec3(0.05)), aTumble.xyz, spinAngle));

  // Differential Keplerian orbital revolution around parent star
  float orbitAngle = aOrbit.y + aOrbit.w * uSimTime;
  float bob = sin(orbitAngle * 2.0 + aOrbit.y * 3.0) * 0.65;
  vec3 orbitCenter = vec3(
    cos(orbitAngle) * aOrbit.x,
    aOrbit.z + bob,
    sin(orbitAngle) * aOrbit.x
  );

  vec3 localPos = orbitCenter + rotatedPos;
  vec4 worldPosition = modelMatrix * vec4(localPos, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * rotatedNorm);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const asteroidFragmentShader = /* glsl */ `
uniform vec3 uLightPos;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vColor;

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 N = normalize(vNormalWorld);
  vec3 L = normalize(uLightPos - vWorldPos);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float ndotl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 22.0) * 0.24 * smoothstep(0.0, 0.25, ndotl);

  vec3 ambient = vColor * vec3(0.06, 0.075, 0.11);
  vec3 sunTint = vec3(1.0, 0.94, 0.84);
  vec3 col = ambient + vColor * sunTint * (ndotl * 1.15) + sunTint * spec;

  gl_FragColor = vec4(col * uDomainOpacity, uDomainOpacity);
}
`;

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

/**
 * Generates an irregular faceted rocky asteroid geometry by displacing an
 * icosahedron along deterministic multi-frequency ridges.
 */
function createIrregularAsteroidGeometry(): THREE.BufferGeometry {
  const baseGeo = new THREE.IcosahedronGeometry(1.0, 1);
  // Only convert if indexed (IcosahedronGeometry is already non-indexed in Three.js)
  const geo = baseGeo.index !== null ? baseGeo.toNonIndexed() : baseGeo;
  if (geo !== baseGeo) baseGeo.dispose();

  const posAttr = geo.getAttribute('position');
  const v = new THREE.Vector3();

  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    const n1 = Math.sin(v.x * 3.1 + v.y * 2.4) * Math.cos(v.z * 2.9 - v.x * 1.7);
    const n2 = Math.sin(v.y * 5.7 - v.z * 4.3) * 0.5;
    const displacement = 1.0 + n1 * 0.24 + n2 * 0.12;
    v.multiplyScalar(displacement);
    posAttr.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

function createAsteroidBeltObject(
  body: CelestialBody,
  quality: ResolvedQuality
): CelestialObjectHandle {
  const group = new THREE.Group();
  group.name = `asteroid-belt-${body.id}`;
  group.userData.bodyId = body.id;

  const innerR = body.ringInnerRadius ?? Math.max(body.radius - 10, 10);
  const outerR = body.ringOuterRadius ?? body.radius + 10;
  const midR = (innerR + outerR) * 0.5;
  const halfSpan = Math.max((outerR - innerR) * 0.5, 2);

  const maxCount = 2200;
  const rockGeo = createIrregularAsteroidGeometry();

  const orbitAttr = new Float32Array(maxCount * 4);
  const tumbleAttr = new Float32Array(maxCount * 4);
  const scaleAttr = new Float32Array(maxCount * 3);
  const colorAttr = new Float32Array(maxCount * 3);

  const rand = mulberry32(88317);
  const axis = new THREE.Vector3();
  const palette = [
    new THREE.Color('#7c7670'), // S-type silicate grey
    new THREE.Color('#5a5552'), // C-type carbonaceous charcoal
    new THREE.Color('#968877'), // Dusty warm ochre rock
    new THREE.Color('#6f7987'), // M-type iron-nickel cool steel
  ];
  const cTmp = new THREE.Color();

  for (let i = 0; i < maxCount; i++) {
    // Gaussian-like concentration near belt midpoint
    const g = (rand() + rand() + rand()) / 3.0; // [0..1] peaked at 0.5
    const r = innerR + g * (outerR - innerR);
    const angle = rand() * Math.PI * 2;
    const yOff = (rand() - 0.5) * 2.0 * (2.6 + (1.0 - Math.abs(g - 0.5) * 2.0) * 2.8);

    // Keplerian differential speed: inner rocks move faster than outer rocks
    const keplerRatio = Math.pow(midR / Math.max(r, 1), 1.5);
    const angularSpeed = (body.orbitSpeed || 0.045) * keplerRatio * (0.85 + rand() * 0.3);

    orbitAttr[i * 4] = r;
    orbitAttr[i * 4 + 1] = angle;
    orbitAttr[i * 4 + 2] = yOff;
    orbitAttr[i * 4 + 3] = angularSpeed;

    axis.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
    tumbleAttr[i * 4] = axis.x;
    tumbleAttr[i * 4 + 1] = axis.y;
    tumbleAttr[i * 4 + 2] = axis.z;
    tumbleAttr[i * 4 + 3] = (0.3 + rand() * 1.4) * (rand() < 0.5 ? 1 : -1);

    // Power-law asteroid size distribution (many pebbles/boulders, occasional larger proto-rocks)
    const baseSize = 0.16 + Math.pow(rand(), 3.2) * 0.92;
    scaleAttr[i * 3] = baseSize * (0.72 + rand() * 0.65);
    scaleAttr[i * 3 + 1] = baseSize * (0.65 + rand() * 0.58);
    scaleAttr[i * 3 + 2] = baseSize * (0.72 + rand() * 0.65);

    cTmp.copy(palette[Math.floor(rand() * palette.length)]);
    const shade = 0.72 + rand() * 0.45;
    colorAttr[i * 3] = cTmp.r * shade;
    colorAttr[i * 3 + 1] = cTmp.g * shade;
    colorAttr[i * 3 + 2] = cTmp.b * shade;
  }

  rockGeo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbitAttr, 4));
  rockGeo.setAttribute('aTumble', new THREE.InstancedBufferAttribute(tumbleAttr, 4));
  rockGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scaleAttr, 3));
  rockGeo.setAttribute('aRockColor', new THREE.InstancedBufferAttribute(colorAttr, 3));

  const rockMat = new THREE.ShaderMaterial({
    vertexShader: asteroidVertexShader,
    fragmentShader: asteroidFragmentShader,
    uniforms: {
      uSimTime: { value: 0 },
      uElapsedTime: { value: 0 },
      uLightPos: { value: new THREE.Vector3(0, 0, 0) },
      uDomainOpacity: { value: 1.0 },
    },
  });

  const instancedMesh = new THREE.InstancedMesh(rockGeo, rockMat, maxCount);
  instancedMesh.name = `${body.id}-instances`;
  instancedMesh.frustumCulled = false;

  // Identity instance matrices since GPU shader places & tumbles each asteroid smoothly
  const identity = new THREE.Matrix4();
  for (let i = 0; i < maxCount; i++) {
    instancedMesh.setMatrixAt(i, identity);
  }
  instancedMesh.instanceMatrix.needsUpdate = true;

  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.z = body.orbitInclination || 0.02;
  tiltGroup.add(instancedMesh);
  group.add(tiltGroup);

  // Invisible torus pick target aligned with the belt ring
  const pickGeo = new THREE.TorusGeometry(midR, halfSpan * 0.55, 10, 48);
  pickGeo.rotateX(Math.PI / 2);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  tiltGroup.add(pickTarget);

  let accumulatedSimTime = 0;

  const update = (
    elapsedTime: number,
    _deltaTime: number,
    _camera: THREE.Camera,
    simDelta: number
  ) => {
    accumulatedSimTime += simDelta;
    if (!group.visible) return;
    rockMat.uniforms.uSimTime.value = accumulatedSimTime;
    rockMat.uniforms.uElapsedTime.value = elapsedTime;

    const lightPos = group.userData.lightPosition as THREE.Vector3 | undefined;
    if (lightPos) {
      rockMat.uniforms.uLightPos.value.copy(lightPos);
    }
  };

  const setQuality = (q: ResolvedQuality) => {
    instancedMesh.count = q === 'high' ? maxCount : q === 'medium' ? 1350 : 750;
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    rockMat.uniforms.uDomainOpacity.value = clamped;
    rockMat.transparent = clamped < 0.995;
  };

  const dispose = () => {
    rockGeo.dispose();
    rockMat.dispose();
    pickGeo.dispose();
    pickMat.dispose();
  };

  return {
    id: body.id,
    body,
    group,
    pickTarget,
    update,
    setQuality,
    setDomainOpacity,
    dispose,
  };
}

// ============================================================================
// PUBLIC FACTORY API (Matches UniverseEngine Contract)
// ============================================================================

export function createSpaceBackdrop(quality: ResolvedQuality): BackdropHandle {
  return createBackdropGroup(quality);
}

export function createCelestialObject(
  body: CelestialBody,
  quality: ResolvedQuality
): CelestialObjectHandle {
  let result: {
    group: THREE.Group;
    pickTarget: THREE.Object3D;
    update: (elapsedTime: number, deltaTime: number, camera: THREE.Camera, simDelta: number) => void;
    setQuality?: (quality: ResolvedQuality) => void;
    setDomainOpacity?: (opacity: number) => void;
    dispose: () => void;
  };

  switch (body.type) {
    case 'universe':
      result = createObservableUniverseObject(body, quality);
      break;
    case 'galaxy_group':
      result = createLocalGroupObject(body, quality);
      break;
    case 'blackhole':
      result = createBlackHoleObject(body, quality);
      break;
    case 'star':
      result = createStarObject(body, quality);
      break;
    case 'pulsar':
      result = createPulsarObject(body, quality);
      break;
    case 'nebula':
      result = createNebulaObject(body, quality);
      break;
    case 'galaxy':
      result = createGalaxyObject(body, quality);
      break;
    case 'asteroid_belt':
      return createAsteroidBeltObject(body, quality);
    case 'planet':
    case 'dwarf_planet':
    case 'moon':
    default:
      result = createPlanetObject(body, quality);
      break;
  }

  result.group.userData.bodyId = body.id;
  result.pickTarget.userData.bodyId = body.id;

  return {
    id: body.id,
    body,
    group: result.group,
    pickTarget: result.pickTarget,
    update: result.update,
    setQuality: result.setQuality,
    setDomainOpacity: result.setDomainOpacity,
    dispose: result.dispose,
  };
}
