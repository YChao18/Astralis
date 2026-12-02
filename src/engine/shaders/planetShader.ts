import * as THREE from 'three';
import type { CelestialBody, PlanetArchetype, ResolvedQuality } from '../../types/universe';
import { generateEarthTextures, type EarthTextureSet } from './earthTextureGenerator';
import { GLSL_FBM_3D, GLSL_HASH_CRATERS, GLSL_SIMPLEX_3D } from './noiseChunks';

function archetypeToIndex(archetype?: PlanetArchetype): number {
  switch (archetype) {
    case 'mercury':
      return 1;
    case 'venus':
      return 2;
    case 'mars':
    case 'desert':
      return 3;
    case 'jupiter':
    case 'gas_giant':
      return 4;
    case 'saturn':
      return 5;
    case 'uranus':
      return 6;
    case 'neptune':
    case 'ice_giant':
      return 7;
    case 'pluto':
      return 8;
    case 'moon':
    case 'rocky_moon':
      return 9;
    case 'europa':
      return 10;
    case 'ganymede':
      return 11;
    case 'titan':
      return 12;
    case 'triton':
      return 13;
    case 'lava':
      return 14;
    case 'ocean_world':
      return 15;
    case 'terrestrial':
    case 'earth':
    default:
      return 0;
  }
}

function hashStringToSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 100.0;
}

// ============================================================================
// 1. REALISTIC TEXTURED EARTH SHADERS (Continents, Oceans, City Lights, Clouds)
// ============================================================================

const earthVertexShader = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vTangentWorld;
varying vec3 vBitangentWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

void main() {
  vUv = uv;
  vLocalDir = normalize(position);
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;

  mat3 worldRot = mat3(modelMatrix);
  vNormalWorld = normalize(worldRot * normal);

  // Spherical eastward tangent (dPos/dLon) for analytic tangent-space normal mapping
  vec3 localT = vec3(-position.z, 0.0, position.x);
  float tLen = length(localT);
  localT = tLen > 1e-4 ? (localT / tLen) : vec3(1.0, 0.0, 0.0);
  vec3 localB = normalize(cross(normal, localT));

  vTangentWorld = normalize(worldRot * localT);
  vBitangentWorld = normalize(worldRot * localB);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const earthFragmentShader = /* glsl */ `
uniform sampler2D uDayMap;
uniform sampler2D uNightMap;
uniform sampler2D uSpecBumpMap;
uniform sampler2D uCloudMap;
uniform vec2 uTexelSize;
uniform float uCloudOffset;
uniform vec3 uLightPos;
uniform vec3 uAtmosphereColor;
uniform float uDomainOpacity;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vTangentWorld;
varying vec3 vBitangentWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 dir = normalize(vLocalDir);
  vec3 N = normalize(vNormalWorld);
  vec3 T = normalize(vTangentWorld);
  vec3 B = normalize(vBitangentWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightPos - vWorldPos);

  // THREE.SRGBColorSpace textures are already hardware-decoded to linear RGB in WebGL2
  vec3 dayLinear = texture2D(uDayMap, vUv).rgb;
  vec3 nightLinear = texture2D(uNightMap, vUv).rgb;

  vec2 specBump = texture2D(uSpecBumpMap, vUv).rg;
  float waterMask = specBump.r;
  float isLand = 1.0 - waterMask;

  // High-frequency 3D GPU FBM micro-terrain detail for razor-sharp Surface close-ups
  float microLand = fbm3(dir * 42.0);
  float fineGrain = snoise(dir * 108.0);
  float landDetail = (microLand * 0.65 + fineGrain * 0.35);

  // Natural foliage/soil/rock micro-variation on continents
  dayLinear *= mix(1.0, clamp(1.0 + landDetail * 0.22, 0.74, 1.26), isLand);
  dayLinear *= mix(1.0, clamp(1.0 + microLand * 0.07, 0.92, 1.08), waterMask);

  // Tangent-space normal mapping via central finite differences on Earth's elevation map
  float hL = texture2D(uSpecBumpMap, vec2(vUv.x - uTexelSize.x * 1.5, vUv.y)).g;
  float hR = texture2D(uSpecBumpMap, vec2(vUv.x + uTexelSize.x * 1.5, vUv.y)).g;
  float hD = texture2D(uSpecBumpMap, vec2(vUv.x, clamp(vUv.y - uTexelSize.y * 1.5, 0.001, 0.999))).g;
  float hU = texture2D(uSpecBumpMap, vec2(vUv.x, clamp(vUv.y + uTexelSize.y * 1.5, 0.001, 0.999))).g;

  float dhdu = (hR - hL) * 2.2 + dFdx(landDetail) * 0.35;
  float dhdv = (hU - hD) * 2.2 + dFdy(landDetail) * 0.35;
  vec3 bumpNormal = normalize(N - (T * dhdu + B * dhdv) * isLand * 0.65);

  // Cloud shadow sample offset smoothly using GPU RepeatWrapping + wispy FBM modulation
  vec2 cloudUv = vec2(vUv.x - uCloudOffset, vUv.y);
  float macroCloud = texture2D(uCloudMap, cloudUv).a;
  float wispyCloud = smoothstep(0.08, 0.72, macroCloud * (0.72 + 0.55 * fbm3(dir * 18.0)));

  float ndotlGeom = dot(N, L);
  float ndotlBump = dot(bumpNormal, L);

  // Crisp sunlit hemisphere with smooth atmospheric twilight wrap
  float dayFactor = smoothstep(-0.10, 0.14, ndotlGeom);
  float diffuse = dayFactor * max(ndotlBump, 0.0);

  // Subtle soft cloud shadow projected onto continents & oceans underneath
  float cloudShadow = 1.0 - wispyCloud * 0.30 * smoothstep(0.0, 0.30, ndotlGeom);

  // Warm orange-amber Rayleigh sunset scattering along the day/night terminator
  float terminator = exp(-pow((ndotlGeom - 0.01) * 6.0, 2.0));
  vec3 sunsetTint = vec3(1.0, 0.46, 0.18);

  // Ocean solar specular sun glint strictly on water surfaces with subtle wave shimmer
  vec3 H = normalize(L + V);
  float waveSparkle = 0.88 + 0.24 * fineGrain;
  float spec = pow(max(dot(N, H), 0.0), 58.0) * waterMask * 0.78 * waveSparkle * smoothstep(0.02, 0.20, ndotlGeom);
  spec *= (1.0 - wispyCloud * 0.60);

  // Vivid Rayleigh atmospheric blue scattering along the sunlit limb
  float fresnel = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.2);
  vec3 limbAtmo = uAtmosphereColor * fresnel * smoothstep(-0.16, 0.38, ndotlGeom) * 0.48;

  // Real-world pinpoint golden nocturnal city lights along dark hemisphere & terminator
  float nightMask = smoothstep(0.08, -0.18, ndotlGeom);
  vec3 cityGlow = nightLinear * vec3(1.55, 1.15, 0.70) * nightMask * (1.0 - wispyCloud * 0.35) * 1.90;

  // Gentle cosmic starlight ambient so dark continents retain subtle silhouette
  vec3 ambient = dayLinear * vec3(0.026, 0.038, 0.068);

  vec3 col = ambient
           + dayLinear * (diffuse * 1.12 * cloudShadow)
           + dayLinear * sunsetTint * terminator * 0.26
           + vec3(1.0, 0.96, 0.90) * spec
           + limbAtmo
           + cityGlow;

  gl_FragColor = vec4(col * uDomainOpacity, uDomainOpacity);
}
`;

const earthCloudFragmentShader = /* glsl */ `
uniform sampler2D uCloudMap;
uniform vec3 uLightPos;
uniform float uDomainOpacity;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}

void main() {
  if (uDomainOpacity < 0.005) discard;

  float macroDensity = texture2D(uCloudMap, vUv).a;
  if (macroDensity < 0.015) discard;

  // Modulate macro cyclonic weather map with crisp high-frequency 3D GPU FBM wisps
  vec3 dir = normalize(vLocalDir);
  float wispA = fbm3(dir * 18.0 + vec3(2.4, -1.3, 0.8));
  float wispB = snoise(dir * 52.0 - vec3(1.1, 3.2, -2.5));
  float detailMask = clamp(0.68 + wispA * 0.58 + wispB * 0.26, 0.0, 1.25);

  float density = smoothstep(0.14, 0.84, macroDensity * detailMask);
  if (density < 0.02) discard;

  vec3 N = normalize(vNormalWorld);
  vec3 L = normalize(uLightPos - vWorldPos);

  float ndotl = dot(N, L);
  float dayLit = smoothstep(-0.12, 0.26, ndotl);
  float twilight = exp(-pow((ndotl - 0.01) * 5.6, 2.0));

  vec3 dayCol = vec3(0.86, 0.90, 0.95);
  vec3 sunsetCol = vec3(0.98, 0.58, 0.30);
  vec3 nightCol = vec3(0.022, 0.036, 0.068);

  vec3 col = mix(nightCol, dayCol, dayLit);
  col = mix(col, sunsetCol, twilight * 0.46);

  float alpha = density * mix(0.18, 0.68, dayLit) * uDomainOpacity;
  gl_FragColor = vec4(col, alpha);
}
`;

// ============================================================================
// 2. PROCEDURAL SOLAR SYSTEM PLANETS & MOONS SHADER (All Real Archetypes)
// ============================================================================

const planetVertexShader = /* glsl */ `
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

const planetFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uArchetype;
uniform float uSeed;
uniform vec3 uPrimaryColor;
uniform vec3 uSecondaryColor;
uniform vec3 uAtmosphereColor;
uniform float uHasAtmosphere;
uniform vec3 uLightPos;
uniform float uHasRings;
uniform vec3 uPlanetCenter;
uniform vec3 uRingNormal;
uniform float uRingInner;
uniform float uRingOuter;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vLocalDir;

${GLSL_SIMPLEX_3D}
${GLSL_FBM_3D}
${GLSL_HASH_CRATERS}

void main() {
  if (uDomainOpacity < 0.005) discard;
  vec3 dir = normalize(vLocalDir);
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightPos - vWorldPos);

  vec3 pSeed = dir + vec3(uSeed * 1.37, uSeed * 0.71, -uSeed * 1.13);
  float lat = abs(dir.y);

  vec3 albedo = uPrimaryColor;
  vec3 emissive = vec3(0.0);
  float specularStrength = 0.06;
  float shininess = 20.0;
  float heightVal = 0.0;
  float bumpStrength = 0.42;

  // -------------------------------------------------------------------------
  // 1: MERCURY (Heavily Cratered Silicate Crust + Caloris Basin + Ray Craters)
  // -------------------------------------------------------------------------
  if (uArchetype > 0.5 && uArchetype < 1.5) {
    float rego = fbm5(pSeed * 3.8);
    vec2 bigC = craterField(pSeed, 4.2);
    vec2 medC = craterField(pSeed + vec3(4.1), 9.6);
    vec2 fineC = craterField(pSeed - vec3(2.7), 18.0);

    // Caloris-like broad smooth basin
    float basin = smoothstep(0.45, 0.12, length(dir - normalize(vec3(0.65, 0.35, 0.67))));
    heightVal = rego * 0.32 + bigC.x * 0.44 + bigC.y * 0.30 + medC.x * 0.24 + medC.y * 0.18 + fineC.x * 0.10;

    vec3 darkCrust = vec3(0.24, 0.23, 0.23);
    vec3 midCrust = vec3(0.46, 0.44, 0.42);
    vec3 brightEjecta = vec3(0.68, 0.66, 0.63);

    albedo = mix(darkCrust, midCrust, smoothstep(-0.38, 0.42, rego));
    albedo = mix(albedo, vec3(0.38, 0.35, 0.33), basin * 0.55);
    albedo *= 1.0 + bigC.x * 0.28 + medC.x * 0.20 + fineC.x * 0.10;
    albedo = mix(albedo, brightEjecta, clamp(bigC.y * 0.55 + medC.y * 0.45, 0.0, 0.72));
    bumpStrength = 0.55;
  }
  // -------------------------------------------------------------------------
  // 2: VENUS (Thick Creamy-Amber Sulfuric Cloud Chevrons & Super-Rotation)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 1.5 && uArchetype < 2.5) {
    float chevron = abs(dir.y) * 1.4;
    float spin = uTime * 0.025;
    vec3 q = vec3(dir.x * 2.4 + chevron * 0.6 + spin, dir.y * 4.8, dir.z * 2.4 - spin);
    float warp = fbm3(q);
    float clouds = fbm5(vec3(dir.x * 3.2 + warp * 0.8 + spin, dir.y * 7.5 + warp * 0.35, dir.z * 3.2));
    float yWave = sin((dir.y * 12.0 + warp * 2.6)) * 0.5 + 0.5;

    vec3 deepAmber = vec3(0.62, 0.42, 0.18);
    vec3 goldCloud = vec3(0.84, 0.66, 0.36);
    vec3 creamCloud = vec3(0.95, 0.86, 0.64);

    albedo = mix(deepAmber, goldCloud, smoothstep(-0.35, 0.35, clouds));
    albedo = mix(albedo, creamCloud, smoothstep(0.25, 0.82, yWave * 0.55 + (clouds * 0.5 + 0.5) * 0.45) * 0.72);
    // Brighter polar hood
    albedo = mix(albedo, creamCloud * 0.96, smoothstep(0.70, 0.96, lat) * 0.42);
    heightVal = clouds * 0.06;
    bumpStrength = 0.08;
    specularStrength = 0.10;
  }
  // -------------------------------------------------------------------------
  // 3: MARS (Rusty Iron-Oxide, Dark Basalt Syrtis/Valles Canyons, Polar Caps)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 2.5 && uArchetype < 3.5) {
    float terrain = fbm5(pSeed * 2.8);
    float canyons = ridgedFbm(pSeed * 5.2);
    vec2 cr = craterField(pSeed, 5.4);

    // Dark basaltic albedo regions (Syrtis Major / Acidalia / Valles Marineris scar)
    float darkRegion = smoothstep(0.05, 0.46, fbm3(pSeed * 1.9 + vec3(3.4, -1.2, 2.1)));
    float valles = exp(-pow((dir.y + 0.14 + terrain * 0.06) * 16.0, 2.0)) * smoothstep(0.2, 0.75, dir.x);

    heightVal = terrain * 0.48 + canyons * 0.34 + cr.x * 0.28 + cr.y * 0.22 - valles * 0.45;

    vec3 darkBasalt = vec3(0.32, 0.14, 0.08);
    vec3 rustMid = vec3(0.72, 0.31, 0.16);
    vec3 ochreDust = vec3(0.86, 0.50, 0.29);

    albedo = mix(rustMid, ochreDust, smoothstep(-0.25, 0.45, terrain));
    albedo = mix(albedo, darkBasalt, darkRegion * 0.62);
    albedo = mix(albedo, darkBasalt * 0.75, valles * 0.75);
    albedo *= 1.0 + cr.x * 0.20 + cr.y * 0.16;

    // Distinct crisp Martian North & South Polar Ice Caps
    float polarCap = smoothstep(0.84, 0.91, lat + terrain * 0.045);
    albedo = mix(albedo, vec3(0.92, 0.90, 0.88), polarCap * 0.92);
    bumpStrength = 0.48;
  }
  // -------------------------------------------------------------------------
  // 4: JUPITER (Juno-Style Turbulent Eddies, Festoons & Swirling Great Red Spot)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 3.5 && uArchetype < 4.5) {
    float tFlow = uTime * 0.014;
    float warpA = fbm3(vec3(dir.x * 2.8, dir.y * 8.0, dir.z * 2.8) + vec3(tFlow, 0.0, 0.0));
    float warpB = fbm3(vec3(dir.x * 6.4, dir.y * 16.5, dir.z * 6.4) - vec3(tFlow * 1.4, 0.0, 0.0));
    // Juno-style Kelvin-Helmholtz boundary eddies & bluish equatorial festoons
    float eddies = snoise(vec3(dir.x * 14.0 + warpA * 2.8, dir.y * 28.0, dir.z * 14.0 - warpB * 2.4));

    float yBand = dir.y + warpA * 0.058 + warpB * 0.025 + eddies * 0.008;
    float eqZone = exp(-pow(yBand * 9.5, 2.0));
    float neb = exp(-pow((yBand - 0.18) * 11.0, 2.0));
    float seb = exp(-pow((yBand + 0.24) * 10.0, 2.0));
    float festoonBand = exp(-pow((yBand - 0.10) * 24.0, 2.0)) * smoothstep(0.15, 0.72, eddies);
    float multiBands = sin(yBand * 30.0 + warpB * 3.1) * 0.5 + 0.5;
    float fineStreaks = sin(yBand * 72.0 - warpA * 4.5 + eddies * 1.4) * 0.5 + 0.5;

    // Iconic Great Red Spot anticyclone oval in Southern Equatorial Belt
    vec3 grsCenter = normalize(vec3(0.84, -0.31, 0.44));
    vec3 diff = dir - grsCenter;
    vec3 grsEast = normalize(cross(vec3(0.0, 1.0, 0.0), grsCenter));
    vec3 grsNorth = cross(grsCenter, grsEast);
    vec2 grsUV = vec2(dot(diff, grsEast) * 3.1, dot(diff, grsNorth) * 5.6);
    float grsDist = length(grsUV);
    float grsMask = smoothstep(0.56, 0.10, grsDist);
    float grsHalo = smoothstep(0.74, 0.44, grsDist) * (1.0 - grsMask);
    float grsAngle = atan(grsUV.y, grsUV.x) + (1.0 - clamp(grsDist, 0.0, 1.0)) * 5.8 - uTime * 0.14;
    float grsSwirl = 0.5 + 0.5 * sin(grsAngle * 2.0 + grsDist * 18.0 + warpB * 2.5);

    vec3 ivoryZone = vec3(0.91, 0.86, 0.76);
    vec3 ochreBand = vec3(0.76, 0.55, 0.35);
    vec3 terracottaBelt = vec3(0.62, 0.31, 0.18);
    vec3 festoonSlate = vec3(0.46, 0.52, 0.58);
    vec3 polarSlate = vec3(0.36, 0.40, 0.48);
    vec3 grsCore = mix(vec3(0.76, 0.22, 0.11), vec3(0.94, 0.48, 0.25), grsSwirl);

    albedo = mix(ochreBand, ivoryZone, smoothstep(0.22, 0.78, multiBands));
    albedo = mix(albedo, ivoryZone * 1.04, eqZone * 0.65);
    albedo = mix(albedo, terracottaBelt, clamp((neb + seb) * 0.86, 0.0, 0.92));
    albedo = mix(albedo, festoonSlate, festoonBand * 0.52);
    albedo = mix(albedo, ivoryZone, fineStreaks * 0.24);
    albedo = mix(albedo, ivoryZone * 1.02, grsHalo * 0.64);
    albedo = mix(albedo, grsCore, grsMask * 0.96);
    albedo = mix(albedo, polarSlate, smoothstep(0.70, 0.96, lat) * 0.76);

    heightVal = multiBands * 0.05 + eddies * 0.02;
    bumpStrength = 0.08;
    specularStrength = 0.07;
  }
  // -------------------------------------------------------------------------
  // 5: SATURN (Silky Champagne-Gold & Butterscotch Subtle Bands + Polar Hue)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 4.5 && uArchetype < 5.5) {
    float warp = fbm3(vec3(dir.x * 2.0, dir.y * 6.0, dir.z * 2.0) + vec3(uTime * 0.01, 0.0, 0.0));
    float yBand = dir.y + warp * 0.028;
    float bands = sin(yBand * 22.0) * 0.5 + 0.5;
    float fine = sin(yBand * 52.0 + warp * 2.0) * 0.5 + 0.5;

    vec3 paleCream = vec3(0.92, 0.86, 0.71);
    vec3 champagneGold = vec3(0.83, 0.71, 0.48);
    vec3 mutedOchre = vec3(0.68, 0.55, 0.36);
    vec3 polarHex = vec3(0.48, 0.54, 0.52);

    albedo = mix(mutedOchre, champagneGold, smoothstep(0.15, 0.82, bands));
    albedo = mix(albedo, paleCream, smoothstep(0.45, 0.95, fine) * 0.48);
    // Bright equatorial ammonia band
    albedo = mix(albedo, paleCream * 1.02, exp(-pow(yBand * 7.5, 2.0)) * 0.42);
    // Subtle north/south polar hexagon slate-olive tint
    albedo = mix(albedo, polarHex, smoothstep(0.76, 0.98, lat) * 0.65);

    heightVal = bands * 0.02;
    bumpStrength = 0.04;
    specularStrength = 0.08;
  }
  // -------------------------------------------------------------------------
  // 6: URANUS (Serene Pale Cyan-Aquamarine Methane Haze + Subtle Polar Hood)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 5.5 && uArchetype < 6.5) {
    float warp = fbm3(vec3(dir.x * 2.2, dir.y * 4.5, dir.z * 2.2));
    float bands = sin((dir.y + warp * 0.025) * 14.0) * 0.5 + 0.5;

    vec3 deepAqua = vec3(0.36, 0.74, 0.82);
    vec3 paleCyan = vec3(0.62, 0.88, 0.93);
    vec3 polarMist = vec3(0.78, 0.94, 0.97);

    albedo = mix(deepAqua, paleCyan, smoothstep(0.1, 0.9, bands) * 0.55 + 0.25);
    albedo = mix(albedo, polarMist, smoothstep(0.55, 0.96, lat) * 0.45);
    bumpStrength = 0.03;
    specularStrength = 0.14;
  }
  // -------------------------------------------------------------------------
  // 7: NEPTUNE (Deep Cobalt-Azure + White Methane Cirrus + Great Dark Spot)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 6.5 && uArchetype < 7.5) {
    float warp = fbm3(vec3(dir.x * 2.6, dir.y * 5.8, dir.z * 2.6) + vec3(uTime * 0.022, 0.0, 0.0));
    float bandLat = dir.y + warp * 0.048;
    float bands = sin(bandLat * 20.0) * 0.5 + 0.5;
    float cirrus = smoothstep(0.50, 0.78, fbm3(vec3(dir.x * 5.5, dir.y * 24.0, dir.z * 5.5) - vec3(uTime * 0.035, 0.0, 0.0)));

    vec3 deepCobalt = vec3(0.09, 0.22, 0.62);
    vec3 vividAzure = vec3(0.18, 0.42, 0.88);
    vec3 electricBlue = vec3(0.32, 0.62, 0.96);

    albedo = mix(deepCobalt, vividAzure, smoothstep(0.15, 0.82, bands));
    albedo = mix(albedo, electricBlue, smoothstep(0.60, 0.94, bands) * 0.48);

    // Great Dark Spot oval with companion bright white methane cloud scooter
    vec3 gdsCenter = normalize(vec3(0.78, -0.28, 0.56));
    float gdsDist = length((dir - gdsCenter) * vec3(1.8, 3.2, 1.8));
    float gds = smoothstep(0.36, 0.06, gdsDist);
    float scooter = smoothstep(0.42, 0.24, gdsDist) * smoothstep(0.16, 0.26, gdsDist) * smoothstep(-0.34, -0.22, dir.y);

    albedo = mix(albedo, vec3(0.05, 0.11, 0.36), gds * 0.78);
    albedo = mix(albedo, vec3(0.88, 0.95, 1.0), clamp(cirrus * 0.44 + scooter * 0.55, 0.0, 0.78));

    bumpStrength = 0.05;
    specularStrength = 0.15;
  }
  // -------------------------------------------------------------------------
  // 8: PLUTO (Reddish Tholin Crust + Bright Heart-Shaped Tombaugh Regio!)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 7.5 && uArchetype < 8.5) {
    float terrain = fbm5(pSeed * 3.4);
    vec2 cr = craterField(pSeed, 4.8);
    heightVal = terrain * 0.4 + cr.x * 0.28 + cr.y * 0.20;

    // Dark reddish-brown Cthulhu Macula equatorial band
    float cthulhu = exp(-pow((dir.y + 0.12 + terrain * 0.08) * 5.2, 2.0)) * smoothstep(-0.6, 0.4, -dir.x);

    // Iconic bright creamy-white HEART-SHAPED Tombaugh Regio (Sputnik Planitia)
    vec3 heartCenter = normalize(vec3(0.86, 0.06, 0.50));
    vec3 hEast = normalize(cross(vec3(0.0, 1.0, 0.0), heartCenter));
    vec3 hNorth = cross(heartCenter, hEast);
    vec3 hDiff = dir - heartCenter;
    vec2 hp = vec2(dot(hDiff, hEast), dot(hDiff, hNorth)) * 3.0;
    // Analytic heart implicit function: (x^2 + (y - sqrt(|x|)*0.55)^2) < R^2
    float heartX = hp.x;
    float heartY = hp.y - sqrt(abs(heartX) + 0.001) * 0.48 + 0.12;
    float heartDist = length(vec2(heartX * 0.92, heartY * 1.05));
    float heartMask = smoothstep(0.76, 0.58, heartDist + terrain * 0.08);

    vec3 tholinRed = vec3(0.46, 0.24, 0.18);
    vec3 tanPlain = vec3(0.76, 0.64, 0.55);
    vec3 nitrogenHeart = vec3(0.92, 0.89, 0.85);

    albedo = mix(tholinRed * 1.15, tanPlain, smoothstep(-0.32, 0.45, terrain));
    albedo = mix(albedo, vec3(0.28, 0.13, 0.10), cthulhu * 0.72);
    albedo *= 1.0 + cr.x * 0.20 + cr.y * 0.14;
    // Smooth young nitrogen ice glacier overwrites craters inside Tombaugh Regio
    albedo = mix(albedo, nitrogenHeart, heartMask * 0.94);
    heightVal *= (1.0 - heartMask * 0.75);
    bumpStrength = 0.40;
  }
  // -------------------------------------------------------------------------
  // 9: EARTH'S MOON (Dark Basaltic Maria + Bright Cratered Highlands)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 8.5 && uArchetype < 9.5) {
    float highland = fbm5(pSeed * 3.6);
    // Large dark lunar maria patches (Mare Imbrium, Tranquillitatis, Procellarum)
    float mariaField = fbm3(dir * 1.9 + vec3(1.4, -0.6, 2.2));
    float isMaria = smoothstep(0.08, 0.44, mariaField) * smoothstep(0.82, 0.35, lat);

    vec2 bigC = craterField(pSeed, 3.8);
    vec2 medC = craterField(pSeed + vec3(5.3), 9.4);
    vec2 microC = craterField(pSeed - vec3(3.1), 19.0);
    heightVal = highland * 0.35 + bigC.x * 0.44 + bigC.y * 0.32 + medC.x * 0.22 + medC.y * 0.16;

    vec3 mariaBasalt = vec3(0.25, 0.26, 0.28);
    vec3 highlandGrey = vec3(0.66, 0.67, 0.68);
    vec3 brightRay = vec3(0.84, 0.85, 0.86);

    albedo = mix(highlandGrey * 0.82, highlandGrey, smoothstep(-0.35, 0.45, highland));
    albedo = mix(albedo, mariaBasalt, isMaria * 0.82);
    albedo *= 1.0 + bigC.x * 0.28 + medC.x * 0.18 + microC.x * 0.08;
    albedo = mix(albedo, brightRay, clamp(bigC.y * 0.45 + medC.y * 0.38, 0.0, 0.62));
    bumpStrength = 0.56;
  }
  // -------------------------------------------------------------------------
  // 10: EUROPA (Gleaming Water-Ice Shell + Red-Brown Tectonic Lineae Cracks)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 9.5 && uArchetype < 10.5) {
    float iceBase = fbm3(pSeed * 3.2);
    // Intersecting razor-sharp tidal fracture lineae across the icy shell
    float crackA = ridgedFbm(dir * 4.5 + vec3(1.2, 3.4, -0.8));
    float crackB = ridgedFbm(dir * 7.8 + vec3(-2.6, 0.9, 4.1));
    float lineae = smoothstep(0.76, 0.95, crackA) + smoothstep(0.80, 0.96, crackB) * 0.72;
    lineae = clamp(lineae, 0.0, 1.0);
    heightVal = iceBase * 0.15 - lineae * 0.28;

    vec3 paleIce = vec3(0.84, 0.89, 0.93);
    vec3 blueIce = vec3(0.70, 0.80, 0.88);
    vec3 rustLineae = vec3(0.54, 0.33, 0.22);

    albedo = mix(blueIce, paleIce, smoothstep(-0.3, 0.45, iceBase));
    albedo = mix(albedo, rustLineae, lineae * 0.78);
    specularStrength = 0.36;
    shininess = 36.0;
    bumpStrength = 0.35;
  }
  // -------------------------------------------------------------------------
  // 11: GANYMEDE (Dark Ancient Galileo Regio + Lighter Grooved Ice Plains)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 10.5 && uArchetype < 11.5) {
    float regio = smoothstep(-0.05, 0.38, fbm3(pSeed * 2.4));
    float grooves = ridgedFbm(pSeed * 6.5);
    vec2 cr = craterField(pSeed, 6.2);
    heightVal = regio * 0.25 + grooves * 0.25 + cr.x * 0.30 + cr.y * 0.20;

    vec3 darkRegio = vec3(0.33, 0.30, 0.27);
    vec3 groovedLight = vec3(0.68, 0.65, 0.60);
    albedo = mix(groovedLight, darkRegio, regio * 0.82);
    albedo *= 1.0 + cr.x * 0.20 + cr.y * 0.26 + (grooves - 0.5) * 0.14;
    bumpStrength = 0.48;
  }
  // -------------------------------------------------------------------------
  // 12: TITAN (Dense Golden-Orange Organic Haze + Darker Polar Vortex Hood)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 11.5 && uArchetype < 12.5) {
    float haze = fbm3(vec3(dir.x * 2.5, dir.y * 5.0, dir.z * 2.5) + vec3(uTime * 0.012, 0.0, 0.0));
    vec3 amberHaze = vec3(0.82, 0.56, 0.24);
    vec3 goldenMid = vec3(0.92, 0.68, 0.34);
    vec3 polarHood = vec3(0.56, 0.34, 0.16);

    albedo = mix(amberHaze, goldenMid, smoothstep(-0.35, 0.45, haze));
    albedo = mix(albedo, polarHood, smoothstep(0.66, 0.96, lat) * 0.65);
    bumpStrength = 0.04;
    specularStrength = 0.08;
  }
  // -------------------------------------------------------------------------
  // 13: TRITON (Pinkish Nitrogen Ice Cap + Bluish-Grey Cantaloupe Terrain)
  // -------------------------------------------------------------------------
  else if (uArchetype >= 12.5 && uArchetype < 13.5) {
    float cantaloupe = fbm5(pSeed * 7.5);
    vec2 dimples = craterField(pSeed, 11.0);
    heightVal = cantaloupe * 0.28 + dimples.x * 0.18 + dimples.y * 0.14;

    vec3 cryoGrey = vec3(0.60, 0.67, 0.72);
    vec3 roseNitrogen = vec3(0.84, 0.74, 0.70);
    float southCap = smoothstep(-0.15, -0.68, dir.y + cantaloupe * 0.14);

    albedo = mix(cryoGrey, roseNitrogen, smoothstep(-0.3, 0.5, cantaloupe) * 0.45 + southCap * 0.72);
    albedo *= 1.0 + dimples.x * 0.14 + dimples.y * 0.12;
    specularStrength = 0.20;
    bumpStrength = 0.40;
  }
  // -------------------------------------------------------------------------
  // 14: LAVA / FALLBACK VOLCANIC
  // -------------------------------------------------------------------------
  else if (uArchetype >= 13.5 && uArchetype < 14.5) {
    float crustNoise = fbm5(pSeed * 3.6);
    float cracks = ridgedFbm(pSeed * 4.4 + vec3(0.0, uTime * 0.012, 0.0));
    float lavaMask = clamp(smoothstep(0.62, 0.88, cracks), 0.0, 1.0);
    heightVal = crustNoise * 0.45 - lavaMask * 0.35;
    albedo = mix(vec3(0.07, 0.045, 0.045), vec3(0.20, 0.12, 0.10), smoothstep(-0.35, 0.45, crustNoise));
    emissive += mix(vec3(0.95, 0.18, 0.03), vec3(1.5, 0.85, 0.25), lavaMask) * lavaMask * 1.1;
  }
  // -------------------------------------------------------------------------
  // 0 / 15: PROCEDURAL TERRESTRIAL / OCEAN FALLBACK
  // -------------------------------------------------------------------------
  else {
    float cont = fbm5(pSeed * 2.2);
    float isLand = smoothstep(0.04, 0.09, cont);
    albedo = mix(vec3(0.04, 0.22, 0.46), vec3(0.18, 0.42, 0.22), isLand);
    specularStrength = mix(0.65, 0.06, isLand);
    shininess = 48.0;
  }

  // Screen-space procedural micro-bump normal perturbation
  vec3 dPosX = dFdx(vWorldPos);
  vec3 dPosY = dFdy(vWorldPos);
  float dHx = dFdx(heightVal);
  float dHy = dFdy(heightVal);
  vec3 bumpNormal = N;
  vec3 r1 = cross(dPosY, N);
  vec3 r2 = cross(N, dPosX);
  float fDet = dot(dPosX, r1);
  if (abs(fDet) > 1e-7) {
    vec3 surfGrad = (r1 * dHx + r2 * dHy) / fDet;
    float gLen = length(surfGrad);
    if (gLen > 1.5) surfGrad *= 1.5 / gLen;
    bumpNormal = normalize(N - surfGrad * bumpStrength * 0.22);
  }

  // Real-time Solar illumination: crisp day/night hemisphere + sunset terminator
  float ndotlGeom = dot(N, L);
  float ndotlBump = dot(bumpNormal, L);
  float diffuse = smoothstep(-0.10, 0.14, ndotlGeom) * max(ndotlBump, 0.0);

  // Analytic Ray-Plane Ring Shadow cast ONTO Saturn's (and Uranus's) cloud bands!
  float ringShadow = 1.0;
  if (uHasRings > 0.5 && ndotlGeom > -0.05) {
    float denom = dot(L, uRingNormal);
    if (abs(denom) > 1e-4) {
      float tHit = dot(uPlanetCenter - vWorldPos, uRingNormal) / denom;
      if (tHit > 0.0) {
        vec3 hitPos = vWorldPos + L * tHit;
        float rHit = length(hitPos - uPlanetCenter);
        if (rHit > uRingInner && rHit < uRingOuter) {
          float rt = (rHit - uRingInner) / max(uRingOuter - uRingInner, 0.001);
          float innerF = smoothstep(0.0, 0.05, rt);
          float outerF = smoothstep(1.0, 0.93, rt);
          float cR = smoothstep(0.0, 0.20, rt) * smoothstep(0.24, 0.18, rt) * 0.28;
          float bR = smoothstep(0.20, 0.26, rt) * smoothstep(0.63, 0.57, rt) * 0.92;
          float aR = smoothstep(0.66, 0.71, rt) * smoothstep(1.0, 0.92, rt) * 0.72;
          float cassini = 1.0 - exp(-pow((rt - 0.638) * 28.0, 2.0)) * 0.95;
          float encke = 1.0 - exp(-pow((rt - 0.875) * 62.0, 2.0)) * 0.85;
          float fineStrip = 0.82 + 0.18 * sin(rt * 155.0);
          float optDepth = innerF * outerF * max(cR, max(bR, aR)) * cassini * encke * fineStrip;
          // Uranus rings are tenuous; Saturn rings cast bold dramatic striped shadows
          float shadowStrength = (uArchetype > 5.5 && uArchetype < 6.5) ? 0.22 : 0.86;
          ringShadow = 1.0 - clamp(optDepth * shadowStrength, 0.0, 0.88);
        }
      }
    }
  }

  float terminator = exp(-pow((ndotlGeom - 0.02) * 5.8, 2.0)) * uHasAtmosphere;
  vec3 twilightTint = mix(vec3(1.0, 0.46, 0.18), uAtmosphereColor, 0.38);

  vec3 ambient = albedo * vec3(0.032, 0.042, 0.065);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(bumpNormal, H), 0.0), shininess) * specularStrength * smoothstep(0.0, 0.16, ndotlGeom) * ringShadow;

  float fresnel = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.4);
  vec3 limbAtmo = uAtmosphereColor * fresnel * smoothstep(-0.18, 0.35, ndotlGeom) * uHasAtmosphere * 0.36;

  vec3 col = ambient
           + albedo * (diffuse * 0.98 * ringShadow)
           + albedo * twilightTint * terminator * 0.22
           + vec3(1.0, 0.96, 0.90) * spec * 0.85
           + limbAtmo
           + emissive;

  gl_FragColor = vec4(col * uDomainOpacity, uDomainOpacity);
}
`;

// ============================================================================
// 3. ATMOSPHERIC RAYLEIGH / MIE SCATTERING SHELL (BackSide Fresnel)
// ============================================================================

const atmosphereVertexShader = /* glsl */ `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const atmosphereFragmentShader = /* glsl */ `
uniform vec3 uAtmosphereColor;
uniform vec3 uLightPos;
uniform float uIntensity;
uniform float uDomainOpacity;

varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  if (uDomainOpacity < 0.005) discard;

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightPos - vWorldPos);

  float viewEdge = clamp(dot(-N, V), 0.0, 1.0);
  float rim = clamp(viewEdge / 0.38, 0.0, 1.0);
  float limbGlow = pow(max(rim, 0.0001), 2.35);

  float sunDot = dot(N, L);
  float sunSide = smoothstep(-0.34, 0.52, sunDot);
  float terminator = exp(-pow((sunDot + 0.04) * 4.2, 2.0));

  vec3 scatterColor = mix(uAtmosphereColor, vec3(1.0, 0.56, 0.28), terminator * 0.36);
  float alpha = limbGlow * (0.09 + 0.91 * sunSide) * uIntensity * 0.85 * uDomainOpacity;

  gl_FragColor = vec4(scatterColor * alpha * 1.32, clamp(alpha, 0.0, 0.92));
}
`;

// ============================================================================
// 4. PROCEDURAL PLANETARY RINGS WITH ANALYTIC PLANET SHADOW (Saturn & Uranus)
// ============================================================================

const ringVertexShader = /* glsl */ `
varying vec3 vLocalPos;
varying vec3 vWorldPos;

void main() {
  vLocalPos = position;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const ringFragmentShader = /* glsl */ `
uniform float uInnerRadius;
uniform float uOuterRadius;
uniform vec3 uColorInner;
uniform vec3 uColorOuter;
uniform vec3 uLightPos;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uIsIcyThin;
uniform float uDomainOpacity;

varying vec3 vLocalPos;
varying vec3 vWorldPos;

void main() {
  if (uDomainOpacity < 0.005) discard;
  float r = length(vLocalPos.xz);
  float t = clamp((r - uInnerRadius) / max(uOuterRadius - uInnerRadius, 0.001), 0.0, 1.0);
  if (r < uInnerRadius || r > uOuterRadius) discard;

  float fine1 = 0.5 + 0.5 * sin(t * 155.0);
  float fine2 = 0.5 + 0.5 * sin(t * 320.0 + 1.4);
  float medBand = 0.5 + 0.5 * sin(t * 38.0 + sin(t * 11.0) * 1.5);

  float density = 0.0;
  if (uIsIcyThin > 0.5) {
    // Uranus delicate slender dark-icy sideways ring system (Epsilon & inner rings)
    float r1 = exp(-pow((t - 0.22) * 14.0, 2.0)) * 0.42;
    float r2 = exp(-pow((t - 0.54) * 12.0, 2.0)) * 0.55;
    float r3 = exp(-pow((t - 0.86) * 18.0, 2.0)) * 0.72;
    density = (r1 + r2 + r3) * mix(0.68, 1.22, fine1 * 0.6 + fine2 * 0.4);
  } else {
    // Saturn authentic multi-band ring structure: C-ring, B-ring, Cassini Division, A-ring, Encke Gap
    float innerFade = smoothstep(0.0, 0.06, t);
    float outerFade = smoothstep(1.0, 0.93, t);

    float cRing = smoothstep(0.0, 0.20, t) * smoothstep(0.24, 0.18, t) * 0.36;
    float bRing = smoothstep(0.20, 0.26, t) * smoothstep(0.63, 0.57, t) * 0.96;
    float aRing = smoothstep(0.66, 0.71, t) * smoothstep(1.0, 0.92, t) * 0.76;

    // Crisp Cassini Division (~0.605..0.675) & Encke Gap (~0.875)
    float cassiniGap = 1.0 - exp(-pow((t - 0.638) * 28.0, 2.0)) * 0.95;
    float enckeGap = 1.0 - exp(-pow((t - 0.875) * 62.0, 2.0)) * 0.86;

    density = innerFade * outerFade * max(cRing, max(bRing, aRing)) * cassiniGap * enckeGap;
    density *= mix(0.72, 1.18, medBand * 0.48 + fine1 * 0.34 + fine2 * 0.18);
  }

  if (density < 0.015) discard;

  // Analytic ray-sphere intersection: planet casts a crisp shadow with soft penumbra across its rings
  vec3 toLight = uLightPos - vWorldPos;
  float lightDist = length(toLight);
  vec3 lightDir = toLight / max(lightDist, 0.001);

  vec3 oc = vWorldPos - uPlanetCenter;
  float proj = dot(oc, lightDir);
  float shadow = 1.0;

  if (proj < 0.0) {
    vec3 closest = oc - lightDir * proj;
    float perpDist = length(closest);
    shadow = smoothstep(uPlanetRadius * 0.97, uPlanetRadius * 1.055, perpDist);
  }

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float phase = pow(max(dot(-viewDir, lightDir), 0.0), 4.0) * 0.32;
  float sparkle = (0.90 + 0.16 * fine2) * (1.0 + phase);

  vec3 ringCol = mix(uColorInner, uColorOuter, smoothstep(0.12, 0.88, t));
  ringCol = mix(ringCol, ringCol * 1.12, fine1 * 0.32);

  vec3 litCol = ringCol * sparkle * mix(0.055, 1.02, shadow);
  float alpha = clamp(density * (uIsIcyThin > 0.5 ? 0.52 : 0.86), 0.0, 0.92) * uDomainOpacity;

  gl_FragColor = vec4(litCol, alpha);
}
`;

// ============================================================================
// BUILDER
// ============================================================================

export interface PlanetBuildResult {
  group: THREE.Group;
  pickTarget: THREE.Object3D;
  update: (elapsedTime: number, deltaTime: number, camera: THREE.Camera, simDelta: number) => void;
  setQuality: (quality: ResolvedQuality) => void;
  setDomainOpacity: (opacity: number) => void;
  dispose: () => void;
}

export function createPlanetObject(
  body: CelestialBody,
  quality: ResolvedQuality
): PlanetBuildResult {
  const group = new THREE.Group();
  group.name = `planet-${body.id}`;
  group.userData.bodyId = body.id;

  const R = body.radius;
  const isEarth = body.archetype === 'earth' || body.id === 'earth';
  const archetypeIdx = archetypeToIndex(body.archetype);
  const seed = hashStringToSeed(body.id);

  const primaryColor = new THREE.Color(body.color || '#38bdf8');
  const secondaryColor = new THREE.Color(body.secondaryColor || '#1e293b');
  const atmosphereColor = new THREE.Color(body.atmosphereColor || body.color || '#4da6ff');
  const hasAtmosphere = Boolean(body.hasAtmosphere);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // Axial tilt container (accurate obliquities: Earth 23.4°, Saturn 26.7°, Uranus 97.77°!)
  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.z = body.axialTilt;
  group.add(tiltGroup);

  // Spinning planet surface frame
  const spinGroup = new THREE.Group();
  // Orient Earth initially so Europe, Africa, Asia, and Americas frame dramatically across day/night
  if (isEarth) {
    spinGroup.rotation.y = -2.15;
  }
  tiltGroup.add(spinGroup);

  let earthTextures: EarthTextureSet | null = null;
  let surfaceMat: THREE.ShaderMaterial;
  let cloudMesh: THREE.Mesh | null = null;
  let cloudMat: THREE.ShaderMaterial | null = null;
  let cloudDriftAngle = 0;

  if (isEarth) {
    earthTextures = generateEarthTextures(quality);

    surfaceMat = new THREE.ShaderMaterial({
      vertexShader: earthVertexShader,
      fragmentShader: earthFragmentShader,
      uniforms: {
        uDayMap: { value: earthTextures.dayMap },
        uNightMap: { value: earthTextures.nightMap },
        uSpecBumpMap: { value: earthTextures.specularBumpMap },
        uCloudMap: { value: earthTextures.cloudMap },
        uTexelSize: { value: new THREE.Vector2(1 / earthTextures.texWidth, 1 / earthTextures.texHeight) },
        uCloudOffset: { value: 0 },
        uLightPos: { value: new THREE.Vector3(0, 0, 0) },
        uAtmosphereColor: { value: atmosphereColor.clone() },
        uDomainOpacity: { value: 1.0 },
      },
    });
    materials.push(surfaceMat);

    // Separate rotating translucent real-weather cloud sphere
    const cloudGeo = new THREE.SphereGeometry(R * 1.016, quality === 'low' ? 32 : 56, quality === 'low' ? 32 : 56);
    cloudMat = new THREE.ShaderMaterial({
      vertexShader: earthVertexShader,
      fragmentShader: earthCloudFragmentShader,
      uniforms: {
        uCloudMap: { value: earthTextures.cloudMap },
        uLightPos: { value: new THREE.Vector3(0, 0, 0) },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
    });
    cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    cloudMesh.rotation.y = spinGroup.rotation.y;
    cloudMesh.renderOrder = 2;
    tiltGroup.add(cloudMesh);
    geometries.push(cloudGeo);
    materials.push(cloudMat);
  } else {
    const hasRings = Boolean(body.hasRings && body.ringInnerRadius && body.ringOuterRadius);
    surfaceMat = new THREE.ShaderMaterial({
      vertexShader: planetVertexShader,
      fragmentShader: planetFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uArchetype: { value: archetypeIdx },
        uSeed: { value: seed },
        uPrimaryColor: { value: primaryColor.clone() },
        uSecondaryColor: { value: secondaryColor.clone() },
        uAtmosphereColor: { value: atmosphereColor.clone() },
        uHasAtmosphere: { value: hasAtmosphere ? 1.0 : 0.0 },
        uLightPos: { value: new THREE.Vector3(0, 0, 0) },
        uHasRings: { value: hasRings ? 1.0 : 0.0 },
        uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
        uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
        uRingInner: { value: body.ringInnerRadius ?? 0 },
        uRingOuter: { value: body.ringOuterRadius ?? 0 },
        uDomainOpacity: { value: 1.0 },
      },
    });
    materials.push(surfaceMat);
  }

  // Automatic THREE.LOD for crisp close-ups & high FPS at system/galaxy zoom
  const lod = new THREE.LOD();
  const hiGeo = new THREE.SphereGeometry(R, 64, 64);
  const medGeo = new THREE.SphereGeometry(R, 32, 32);
  const loGeo = new THREE.SphereGeometry(R, 16, 16);
  geometries.push(hiGeo, medGeo, loGeo);

  const hiMesh = new THREE.Mesh(hiGeo, surfaceMat);
  const medMesh = new THREE.Mesh(medGeo, surfaceMat);
  const loMesh = new THREE.Mesh(loGeo, surfaceMat);
  hiMesh.userData.bodyId = body.id;
  medMesh.userData.bodyId = body.id;
  loMesh.userData.bodyId = body.id;

  lod.addLevel(hiMesh, 0);
  lod.addLevel(medMesh, R * 14);
  lod.addLevel(loMesh, R * 48);
  spinGroup.add(lod);

  // 3. Atmospheric Rayleigh / Mie Scattering Shell
  let atmoMesh: THREE.Mesh | null = null;
  let atmoMat: THREE.ShaderMaterial | null = null;
  if (hasAtmosphere) {
    const isGiant =
      body.archetype === 'jupiter' ||
      body.archetype === 'saturn' ||
      body.archetype === 'uranus' ||
      body.archetype === 'neptune' ||
      body.archetype === 'gas_giant' ||
      body.archetype === 'ice_giant';
    const atmoScale = isGiant ? 1.055 : isEarth ? 1.074 : 1.072;
    const atmoIntensity =
      body.archetype === 'titan' || body.archetype === 'venus'
        ? 1.25
        : isEarth
          ? 1.18
          : body.archetype === 'pluto'
            ? 0.65
            : 0.96;

    const atmoGeo = new THREE.SphereGeometry(R * atmoScale, 44, 44);
    atmoMat = new THREE.ShaderMaterial({
      vertexShader: atmosphereVertexShader,
      fragmentShader: atmosphereFragmentShader,
      uniforms: {
        uAtmosphereColor: { value: atmosphereColor.clone() },
        uLightPos: { value: new THREE.Vector3(0, 0, 0) },
        uIntensity: { value: atmoIntensity },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
    });
    atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    atmoMesh.renderOrder = 3;
    tiltGroup.add(atmoMesh);
    geometries.push(atmoGeo);
    materials.push(atmoMat);
  }

  // 4. Procedural Planetary Rings with Analytic Planet Shadow (Saturn & Uranus)
  let ringMat: THREE.ShaderMaterial | null = null;
  if (body.hasRings && body.ringInnerRadius && body.ringOuterRadius) {
    const ringInner = body.ringInnerRadius;
    const ringOuter = body.ringOuterRadius;
    const isIcyThin = body.archetype === 'uranus' || body.archetype === 'ice_giant';

    const ringGeo = new THREE.RingGeometry(ringInner, ringOuter, 128, 1);
    ringGeo.rotateX(-Math.PI / 2);

    const ringColorInner = isIcyThin
      ? new THREE.Color('#9be5f0')
      : new THREE.Color('#f4e5c8');
    const ringColorOuter = isIcyThin
      ? new THREE.Color('#4a8696')
      : new THREE.Color('#c3a479');

    ringMat = new THREE.ShaderMaterial({
      vertexShader: ringVertexShader,
      fragmentShader: ringFragmentShader,
      uniforms: {
        uInnerRadius: { value: ringInner },
        uOuterRadius: { value: ringOuter },
        uColorInner: { value: ringColorInner },
        uColorOuter: { value: ringColorOuter },
        uLightPos: { value: new THREE.Vector3(0, 0, 0) },
        uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
        uPlanetRadius: { value: R },
        uIsIcyThin: { value: isIcyThin ? 1.0 : 0.0 },
        uDomainOpacity: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.renderOrder = 4;
    tiltGroup.add(ringMesh);
    geometries.push(ringGeo);
    materials.push(ringMat);
  }

  // Invisible pick sphere sized generously for small moons & dwarf planets
  const pickRadius = Math.max(R * 1.28, 2.0);
  const pickGeo = new THREE.SphereGeometry(pickRadius, 14, 14);
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(pickGeo, pickMat);
  pickTarget.name = `${body.id}-pick`;
  pickTarget.userData.bodyId = body.id;
  group.add(pickTarget);
  geometries.push(pickGeo);
  materials.push(pickMat);

  const planetWorldPos = new THREE.Vector3();
  const ringNormalWorld = new THREE.Vector3();
  const tiltWorldQuat = new THREE.Quaternion();

  const update = (
    elapsedTime: number,
    deltaTime: number,
    camera: THREE.Camera,
    simDelta: number
  ) => {
    if (!group.visible) return;

    if (!isEarth) {
      surfaceMat.uniforms.uTime.value = elapsedTime;
    }

    // Axial spin (supports negative rotationSpeed for Venus, Uranus, Pluto!)
    spinGroup.rotation.y += body.rotationSpeed * simDelta;

    // Earth cloud layer drifts slightly faster than surface; sync shadow offset
    if (isEarth && cloudMesh && cloudMat) {
      cloudDriftAngle += deltaTime * 0.014 + simDelta * 0.035;
      cloudMesh.rotation.y = spinGroup.rotation.y + cloudDriftAngle;
      surfaceMat.uniforms.uCloudOffset.value = cloudDriftAngle / (Math.PI * 2);
    }

    // Read parent star world light position injected by UniverseEngine
    const lightPos = group.userData.lightPosition as THREE.Vector3 | undefined;
    if (lightPos) {
      surfaceMat.uniforms.uLightPos.value.copy(lightPos);
      if (cloudMat) cloudMat.uniforms.uLightPos.value.copy(lightPos);
      if (atmoMat) atmoMat.uniforms.uLightPos.value.copy(lightPos);
      if (ringMat) ringMat.uniforms.uLightPos.value.copy(lightPos);
    }

    if (ringMat) {
      group.getWorldPosition(planetWorldPos);
      ringMat.uniforms.uPlanetCenter.value.copy(planetWorldPos);
      if (!isEarth) {
        surfaceMat.uniforms.uPlanetCenter.value.copy(planetWorldPos);
        tiltGroup.getWorldQuaternion(tiltWorldQuat);
        ringNormalWorld.set(0, 1, 0).applyQuaternion(tiltWorldQuat).normalize();
        surfaceMat.uniforms.uRingNormal.value.copy(ringNormalWorld);
      }
    }

    lod.update(camera);
  };

  const setQuality = (q: ResolvedQuality) => {
    if (cloudMesh) cloudMesh.visible = q !== 'low';
    if (atmoMesh) atmoMesh.visible = true;
  };
  setQuality(quality);

  const setDomainOpacity = (opacity: number) => {
    const clamped = THREE.MathUtils.clamp(opacity, 0, 1);
    group.visible = clamped > 0.005;
    surfaceMat.uniforms.uDomainOpacity.value = clamped;
    surfaceMat.transparent = clamped < 0.995;
    if (cloudMat) cloudMat.uniforms.uDomainOpacity.value = clamped;
    if (atmoMat) atmoMat.uniforms.uDomainOpacity.value = clamped;
    if (ringMat) ringMat.uniforms.uDomainOpacity.value = clamped;
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    if (earthTextures) earthTextures.dispose();
  };

  return { group, pickTarget, update, setQuality, setDomainOpacity, dispose };
}
