import * as THREE from 'three';
import type { ResolvedQuality } from '../../types/universe';

export interface EarthTextureSet {
  dayMap: THREE.CanvasTexture;
  nightMap: THREE.CanvasTexture;
  specularBumpMap: THREE.CanvasTexture;
  cloudMap: THREE.CanvasTexture;
  texWidth: number;
  texHeight: number;
  dispose: () => void;
}

// Deterministic PRNG so Earth looks identical and crisp on every load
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

// Convert geographic [lon (-180..180), lat (-90..90)] to equirectangular canvas [x, y]
function lonLatToXY(lon: number, lat: number, w: number, h: number): [number, number] {
  const x = ((lon + 180) / 360) * w;
  const y = ((90 - lat) / 180) * h;
  return [x, y];
}

// Fast 2D periodic value noise for natural coastline roughness, terrain & clouds
function createValueNoise2D(gridW: number, gridH: number, seed: number) {
  const rand = mulberry32(seed);
  const grid = new Float32Array(gridW * gridH);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = rand();
  }
  return (u: number, v: number): number => {
    // u wraps horizontally (longitude), v clamps vertically (latitude)
    const gx = (((u % 1) + 1) % 1) * gridW;
    const gy = Math.max(0, Math.min(0.9999, v)) * (gridH - 1);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % gridW;
    const y1 = Math.min(y0 + 1, gridH - 1);
    const fx = gx - x0;
    const fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const v00 = grid[y0 * gridW + x0];
    const v10 = grid[y0 * gridW + x1];
    const v01 = grid[y1 * gridW + x0];
    const v11 = grid[y1 * gridW + x1];
    return (v00 * (1 - sx) + v10 * sx) * (1 - sy) + (v01 * (1 - sx) + v11 * sx) * sy;
  };
}

// ============================================================================
// REAL WORLD CONTINENT & MAJOR ISLAND POLYGONS ([lon, lat] degrees)
// ============================================================================

const CONTINENT_POLYGONS: Array<Array<[number, number]>> = [
  // North America & Central America
  [
    [-168, 66], [-162, 70], [-150, 71], [-136, 69], [-124, 69], [-110, 68],
    [-95, 68], [-82, 63], [-92, 60], [-92, 55], [-82, 52], [-78, 56],
    [-77, 62], [-66, 60], [-60, 55], [-55, 52], [-53, 47], [-60, 46],
    [-65, 44], [-70, 42], [-74, 40], [-76, 35], [-81, 31], [-80, 25],
    [-82, 27], [-84, 30], [-90, 29], [-97, 26], [-97, 20], [-92, 18],
    [-87, 21], [-88, 16], [-83, 15], [-83, 10], [-79, 9], [-77, 8],
    [-80, 7], [-84, 9], [-88, 13], [-93, 15], [-100, 17], [-105, 20],
    [-109, 25], [-113, 31], [-111, 24], [-110, 23], [-115, 29], [-117, 32],
    [-121, 35], [-124, 40], [-124, 48], [-129, 53], [-135, 58], [-145, 60],
    [-152, 59], [-160, 56], [-164, 59], [-166, 63],
  ],
  // Baffin Island & Canadian Arctic
  [[-84, 72], [-72, 72], [-64, 66], [-66, 62], [-76, 64], [-82, 68]],
  [[-118, 74], [-102, 74], [-104, 69], [-116, 70]],
  [[-96, 81], [-72, 82], [-68, 76], [-84, 74], [-96, 76]],
  // Greenland
  [
    [-72, 78], [-55, 82], [-34, 83], [-18, 81], [-18, 74], [-22, 70],
    [-35, 66], [-43, 60], [-49, 61], [-53, 66], [-54, 71], [-62, 75],
  ],
  // Iceland
  [[-24, 65], [-18, 66], [-14, 65], [-15, 64], [-22, 63.5]],
  // Cuba & Hispaniola
  [[-85, 22], [-79, 23], [-74, 20], [-77, 20], [-83, 21.5]],
  [[-74, 19.5], [-68.5, 19], [-69, 18], [-74, 18.2]],
  // South America
  [
    [-78, 9], [-75, 11], [-70, 12], [-62, 10], [-52, 5], [-49, 0],
    [-40, -3], [-35, -6], [-35, -10], [-39, -15], [-41, -22], [-48, -26],
    [-53, -34], [-58, -38], [-64, -41], [-66, -46], [-68, -52], [-67, -55],
    [-73, -54], [-75, -47], [-73, -38], [-71, -30], [-70, -18], [-76, -14],
    [-81, -5], [-80, 1], [-78, 5],
  ],
  // Africa
  [
    [-17, 15], [-16, 21], [-12, 28], [-6, 36], [3, 37], [11, 37],
    [11, 33], [20, 32], [25, 31.5], [32, 31], [34, 28], [38, 21],
    [43, 12], [51, 11.5], [48, 5], [41, -2], [40, -10], [40, -15],
    [35, -20], [33, -26], [28, -33], [20, -35], [18, -34], [15, -26],
    [12, -16], [12, -6], [9, 0], [9, 4], [3, 6], [-4, 5],
    [-8, 5], [-14, 9], [-17, 13],
  ],
  // Madagascar
  [[49, -12], [50.5, -16], [47, -25], [44, -25], [44, -18], [47, -14]],
  // Eurasia (Europe + Asia + Arabian Peninsula + India + Southeast Asia)
  [
    // Western & Northern Europe
    [-9, 37], [-9, 43], [-2, 43.5], [-4, 48], [2, 51], [8, 54],
    [9, 57], [12, 56], [14, 54], [21, 55], [24, 59], [29, 60],
    // Scandinavia
    [22, 60], [21, 65], [26, 66], [19, 63], [16, 56], [11, 59],
    [5, 60], [6, 63], [14, 68], [24, 71], [31, 70],
    // Northern Russia & Siberia (Chukotka cleanly inside +177.5° so zero edge clamping)
    [40, 67], [44, 66], [52, 69], [66, 69], [72, 72], [86, 74],
    [104, 77], [114, 73], [134, 72], [154, 71], [174.5, 67], [177.0, 66],
    // Far East, Kamchatka, Korea, China, Indochina
    [172, 61], [163, 60], [162, 55], [156, 51], [156, 58], [142, 59],
    [136, 54], [141, 51], [139, 45], [131, 42], [129, 35], [126, 35],
    [126, 39], [122, 40], [118, 39], [122, 37], [120, 34], [122, 31],
    [120, 26], [114, 22], [108, 21], [109, 13], [105, 9], [100, 13],
    [103, 5], [104, 1.5], [101, 2], [98, 8], [98, 16], [94, 16],
    // India & Arabian Sea
    [89, 22], [85, 20], [80, 13], [77.5, 8], [74, 14], [72, 21],
    [68, 23], [66, 25], [57, 26], [50, 30],
    // Arabian Peninsula
    [51, 26], [56, 25], [59.5, 22], [54, 17], [44, 12.5], [40, 19],
    [35, 28], [34, 31], [36, 36],
    // Anatolia, Greece, Italy, Mediterranean coast
    [27, 37], [26, 40], [29, 41], [36, 41], [41, 41], [38, 45],
    [30, 46], [28, 41], [23, 40], [22, 37], [20, 40], [14, 45],
    [12, 44], [16, 41], [18, 40], [16, 38], [13, 41], [9, 44],
    [5, 43], [3, 42], [0, 38], [-5.5, 36],
  ],
  // Great Britain & Ireland
  [[-5.5, 50], [1.5, 51], [1.5, 53], [-1.5, 55.5], [-3, 58.5], [-6, 57], [-4.5, 54], [-5, 51.5]],
  [[-10, 51.5], [-6, 52], [-6, 55], [-9.5, 54.5]],
  // Sri Lanka
  [[80, 9.5], [81.8, 7.5], [80.5, 6], [79.8, 7.5]],
  // Taiwan & Hainan
  [[121.5, 25.2], [122, 23.5], [120.8, 22], [120, 23.5]],
  [[109.5, 20], [111, 19.5], [110, 18.2], [108.7, 19]],
  // Japan (Hokkaido, Honshu, Kyushu)
  [[141.5, 45.4], [145.5, 43.3], [143, 42], [140, 42.5]],
  [[141, 41], [141.5, 38], [140.5, 35.2], [136, 34], [131, 34], [134, 36], [138, 37.5]],
  [[130, 33.8], [131.8, 32.5], [130.6, 31], [129.6, 32.5]],
  // Philippines
  [[120, 18.5], [122.5, 17], [123.5, 13.5], [120.5, 14]],
  [[123.5, 10], [126.5, 9], [125.5, 6], [122, 7.5]],
  // Indonesia & New Guinea
  [[95.5, 5.5], [99, 3], [105.5, -5.8], [103.5, -5.5], [98, 0.5]], // Sumatra
  [[105.5, -6], [114.5, -8.3], [114, -7], [106.5, -5.8]], // Java
  [[109, 1], [115, 5.5], [118.5, 5], [118, 1], [116, -3.5], [111, -3.2]], // Borneo
  [[119, 1], [125, 1.5], [122, -4.5], [119.5, -5]], // Sulawesi
  [[131, -1.5], [138, -2], [146, -6], [150.5, -10.2], [146, -9.5], [139, -8], [134, -4]], // New Guinea
  // Australia & Tasmania
  [
    [114, -22], [122, -18], [129, -15], [131, -12], [136, -12], [136, -15],
    [141, -17], [142.5, -11], [146, -18], [153, -26], [153, -30], [150, -37],
    [144, -38.5], [138, -35.5], [131, -31.5], [122, -34], [115, -34], [114, -27],
  ],
  [[145, -41], [148, -41], [147, -43.5], [145.5, -43]],
  // New Zealand (North & South Islands)
  [[173, -35], [178, -37.5], [175.5, -41.3], [174, -39]],
  [[172.5, -41], [174, -42], [169, -46.5], [166.5, -45.5], [170, -43]],
  // Antarctica
  [
    [-180, -72], [-150, -74], [-120, -73], [-95, -72], [-72, -70], [-62, -64],
    [-57, -64], [-60, -72], [-45, -77], [-25, -75], [-5, -70], [20, -70],
    [45, -68], [70, -69], [90, -66], [115, -66], [138, -67], [165, -71],
    [172, -77], [180, -77], [180, -90], [-180, -90],
  ],
];

// Real-world major biome patches: [lon, lat, rxDeg, ryDeg, color, alpha]
const BIOME_PATCHES: Array<[number, number, number, number, string, number]> = [
  // Deserts & arid zones (natural warm sandy tones blended softly)
  [12, 23, 30, 11, '#d6bc8e', 0.86],     // Sahara
  [45, 22, 13, 8.5, '#d4b88a', 0.84],    // Arabian Desert
  [60, 36, 17, 9.5, '#bfa87e', 0.72],    // Iranian / Central Asian steppe
  [98, 42, 19, 7.5, '#c4ad82', 0.74],    // Gobi / Taklamakan
  [132, -25, 17, 8.5, '#c98e62', 0.80],  // Australian Outback
  [-110, 33, 12, 8.5, '#c2a47a', 0.68],  // US Southwest / Mojave / Sonora
  [21, -24, 10, 7.5, '#c2a476', 0.68],   // Kalahari / Namib
  [-69, -24, 4.5, 11, '#b59d78', 0.65],  // Atacama / Andes dry
  [-68, -44, 5.5, 9.5, '#a89678', 0.62], // Patagonia

  // Equatorial lush rainforests
  [-61, -4, 17, 11, '#276e36', 0.86],    // Amazon Basin
  [21, 0, 14, 9, '#297038', 0.84],       // Congo Basin
  [108, 2, 22, 12, '#2c743c', 0.80],     // SE Asia & Maritime Continent
  [141, -5, 11, 5.5, '#286e37', 0.80],   // New Guinea

  // Boreal Taiga forests
  [90, 60, 52, 10, '#3a6345', 0.74],     // Siberian Taiga
  [-105, 58, 35, 9, '#3d6649', 0.72],    // Canadian Boreal
  [18, 63, 13, 6.5, '#3c684a', 0.68],    // Scandinavia

  // Temperate lush green lowlands
  [12, 50, 22, 9, '#498249', 0.72],      // Europe
  [-85, 38, 18, 9, '#468047', 0.72],     // Eastern North America
  [114, 30, 13, 10, '#48844c', 0.74],    // Eastern China
  [79, 21, 10, 10, '#5d8448', 0.66],     // India
  [-56, -26, 11, 11, '#588048', 0.66],   // Pampas / Southern Brazil

  // Major mountain ranges & snow peaks
  [86, 32, 14, 5.5, '#c2bbb0', 0.76],    // Tibetan Plateau / Himalayas
  [84, 29, 9.5, 2.8, '#ecf2f8', 0.78],   // Himalayan snow crest
  [-71, -18, 3.6, 25, '#9d9284', 0.74],  // Andes mountain chain
  [-113, 46, 7.5, 15, '#8f897f', 0.64],  // Rocky Mountains
  [10, 46.5, 5.5, 2.5, '#e2ebf4', 0.68], // Alps

  // Polar ice sheets
  [-42, 73, 17, 11, '#e6eff8', 0.90],    // Greenland Ice Sheet
  [0, -82, 180, 14, '#e8f1fa', 0.96],    // Antarctica Ice Sheet
];

// Real-world major nocturnal city light clusters: [lon, lat, radiusDeg, intensity]
const CITY_LIGHTS: Array<[number, number, number, number]> = [
  // East Asia (China, Japan, Korea, Taiwan)
  [116.4, 39.9, 3.6, 1.0],   // Beijing - Tianjin
  [121.4, 31.2, 3.8, 1.0],   // Shanghai - Yangtze Delta
  [113.5, 22.8, 3.2, 1.0],   // Guangzhou - Shenzhen - Hong Kong
  [114.3, 30.6, 2.5, 0.75],  // Wuhan
  [104.1, 30.6, 2.8, 0.78],  // Chengdu - Chongqing
  [108.9, 34.3, 2.2, 0.65],  // Xi'an
  [118.8, 32.1, 2.4, 0.78],  // Nanjing
  [120.2, 36.1, 2.4, 0.72],  // Qingdao - Shandong
  [123.4, 41.8, 2.4, 0.68],  // Shenyang - Dalian
  [121.5, 25.0, 1.8, 0.85],  // Taipei
  [139.7, 35.7, 3.2, 1.0],   // Tokyo
  [135.5, 34.7, 2.8, 0.95],  // Osaka - Nagoya
  [127.0, 37.5, 2.6, 0.95],  // Seoul
  [129.0, 35.2, 1.8, 0.78],  // Busan

  // South & Southeast Asia
  [77.2, 28.6, 4.2, 0.95],   // Delhi - Ganges Plain
  [82.5, 26.2, 3.8, 0.80],   // Uttar Pradesh / Bihar
  [88.4, 22.6, 2.8, 0.82],   // Kolkata - Dhaka
  [72.9, 19.1, 2.8, 0.88],   // Mumbai - Pune
  [77.6, 13.0, 2.6, 0.80],   // Bengaluru - Chennai
  [67.0, 24.9, 2.2, 0.72],   // Karachi
  [74.3, 31.5, 2.5, 0.78],   // Lahore
  [100.5, 13.8, 2.3, 0.82],  // Bangkok
  [103.8, 1.4, 2.0, 0.88],   // Singapore - Kuala Lumpur
  [106.8, -6.2, 2.5, 0.82],  // Jakarta - Java
  [121.0, 14.6, 2.0, 0.78],  // Manila
  [106.7, 10.8, 1.8, 0.70],  // Ho Chi Minh City

  // Europe
  [-0.1, 51.5, 3.2, 1.0],    // London - England
  [2.3, 48.9, 3.2, 0.95],    // Paris
  [4.8, 51.5, 3.4, 1.0],     // Benelux - Ruhr
  [9.2, 45.5, 3.6, 0.95],    // Northern Italy / Po Valley
  [12.5, 41.9, 2.4, 0.82],   // Rome - Naples
  [-3.7, 40.4, 2.6, 0.82],   // Madrid
  [2.1, 41.4, 2.0, 0.80],    // Barcelona
  [13.4, 52.5, 2.8, 0.85],   // Berlin
  [21.0, 52.2, 2.8, 0.78],   // Warsaw - Poland
  [37.6, 55.8, 3.4, 0.95],   // Moscow
  [30.3, 59.9, 2.0, 0.72],   // St. Petersburg
  [29.0, 41.0, 2.5, 0.88],   // Istanbul
  [18.1, 59.3, 1.8, 0.65],   // Stockholm

  // Middle East & Africa
  [31.2, 30.0, 2.4, 1.0],    // Cairo - Nile Delta
  [32.5, 26.8, 1.2, 0.72],   // Nile Valley Mid
  [32.9, 24.1, 1.0, 0.62],   // Nile Valley Upper
  [46.7, 24.7, 2.2, 0.75],   // Riyadh
  [55.3, 25.2, 2.2, 0.88],   // Dubai - Persian Gulf
  [51.4, 35.7, 2.4, 0.80],   // Tehran
  [34.8, 32.1, 1.8, 0.82],   // Tel Aviv - Levant
  [28.0, -26.2, 2.4, 0.80],  // Johannesburg - Pretoria
  [3.4, 6.5, 2.0, 0.72],     // Lagos
  [-7.6, 33.6, 1.8, 0.68],   // Casablanca

  // North America
  [-74.0, 40.7, 4.2, 1.0],   // New York - BosWash Corridor
  [-77.0, 38.9, 3.2, 0.92],  // Washington DC - Baltimore
  [-71.1, 42.4, 2.6, 0.88],  // Boston
  [-87.6, 41.9, 3.8, 0.92],  // Chicago - Great Lakes
  [-79.4, 43.7, 2.8, 0.86],  // Toronto - Montreal
  [-84.4, 33.8, 3.0, 0.82],  // Atlanta - Southeast US
  [-80.2, 25.8, 2.6, 0.88],  // Miami - Florida
  [-95.4, 29.8, 3.2, 0.88],  // Houston - Dallas Texas Triangle
  [-97.0, 32.8, 2.8, 0.85],  // Dallas
  [-118.2, 34.1, 3.2, 0.95], // Los Angeles
  [-122.4, 37.8, 2.5, 0.88], // San Francisco Bay
  [-122.3, 47.6, 2.2, 0.75], // Seattle - Vancouver
  [-99.1, 19.4, 2.8, 0.90],  // Mexico City

  // South America & Oceania
  [-46.6, -23.5, 3.0, 0.92], // Sao Paulo
  [-43.2, -22.9, 2.2, 0.82], // Rio de Janeiro
  [-58.4, -34.6, 2.8, 0.88], // Buenos Aires
  [-70.7, -33.4, 1.8, 0.75], // Santiago
  [-77.0, -12.0, 1.6, 0.68], // Lima
  [-74.1, 4.7, 1.8, 0.72],   // Bogota
  [151.2, -33.9, 2.2, 0.85], // Sydney
  [145.0, -37.8, 2.0, 0.80], // Melbourne
  [174.8, -36.8, 1.4, 0.62], // Auckland
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Traces a smooth Catmull-Rom closed spline with 3-octave perpendicular fractal coastline
 * displacement so continents & islands show organic bays/peninsulas with zero straight corners.
 */
function traceContinentPath(
  ctx: CanvasRenderingContext2D,
  poly: Array<[number, number]>,
  w: number,
  h: number,
  noiseFn?: (u: number, v: number) => number,
  xOffsetPx = 0
) {
  const n = poly.length;
  if (n < 3) return;
  ctx.beginPath();

  let started = false;
  for (let i = 0; i < n; i++) {
    const p0 = poly[(i - 1 + n) % n];
    const p1 = poly[i];
    const p2 = poly[(i + 1) % n];
    const p3 = poly[(i + 2) % n];

    const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const isPolarEdge =
      Math.abs(p1[1]) >= 86 ||
      Math.abs(p2[1]) >= 86 ||
      Math.abs(p2[0] - p1[0]) > 90;

    const steps = isPolarEdge
      ? 2
      : Math.max(4, Math.min(18, Math.ceil(segLen / 1.15)));

    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      let lon: number;
      let lat: number;

      if (isPolarEdge) {
        lon = p1[0] + (p2[0] - p1[0]) * t;
        lat = p1[1] + (p2[1] - p1[1]) * t;
      } else {
        lon = catmullRom(p0[0], p1[0], p2[0], p3[0], t);
        lat = catmullRom(p0[1], p1[1], p2[1], p3[1], t);

        if (noiseFn && Math.abs(lat) < 82) {
          // 3-octave periodic fractal coastline micro-bays & headlands
          const u = (lon + 180) / 360;
          const v = (90 - lat) / 180;
          const oct1 = noiseFn(u * 14.0, v * 7.0) - 0.5;
          const oct2 = noiseFn(u * 34.0 + 0.31, v * 17.0 + 0.17) - 0.5;
          const oct3 = noiseFn(u * 76.0 + 0.67, v * 38.0 + 0.43) - 0.5;
          const fractal = oct1 * 0.95 + oct2 * 0.55 + oct3 * 0.28;
          const fractalB =
            (noiseFn(u * 16.0 + 0.5, v * 8.0 + 0.2) - 0.5) * 0.8 +
            oct3 * 0.35;
          const amp = Math.min(1.65, 0.42 + segLen * 0.11);
          lon += fractal * amp;
          lat += fractalB * amp * 0.72;
        }
      }

      lat = Math.max(-90, Math.min(90, lat));

      const [x, y] = lonLatToXY(lon, lat, w, h);
      const wx = x + xOffsetPx;
      if (!started) {
        ctx.moveTo(wx, y);
        started = true;
      } else {
        ctx.lineTo(wx, y);
      }
    }
  }
  ctx.closePath();
}

function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Generates deterministic NASA Blue Marble equirectangular textures for Earth
 * (3072x1536 on High, 2048x1024 on Medium/Low; fast <120ms, zero external fetches).
 */
export function generateEarthTextures(quality: ResolvedQuality = 'high'): EarthTextureSet {
  const TEX_W = quality === 'high' ? 3072 : 2048;
  const TEX_H = quality === 'high' ? 1536 : 1024;

  const coastNoise = createValueNoise2D(128, 64, 19690720);
  const rand = mulberry32(20260422);

  // -------------------------------------------------------------------------
  // 1. LAND MASK (Seamless horizontal wrap across ±180° meridian)
  // -------------------------------------------------------------------------
  const landMaskCanvas = createCanvas(TEX_W, TEX_H);
  const landCtx = landMaskCanvas.getContext('2d')!;
  landCtx.clearRect(0, 0, TEX_W, TEX_H);
  landCtx.fillStyle = '#ffffff';
  for (const poly of CONTINENT_POLYGONS) {
    traceContinentPath(landCtx, poly, TEX_W, TEX_H, coastNoise, 0);
    landCtx.fill();
    // Draw wrapped copies for any coastline near ±180° so fractal bays never clip
    let nearDateLine = false;
    for (let i = 0; i < poly.length; i++) {
      if (Math.abs(poly[i][0]) > 165) {
        nearDateLine = true;
        break;
      }
    }
    if (nearDateLine) {
      traceContinentPath(landCtx, poly, TEX_W, TEX_H, coastNoise, -TEX_W);
      landCtx.fill();
      traceContinentPath(landCtx, poly, TEX_W, TEX_H, coastNoise, TEX_W);
      landCtx.fill();
    }
  }

  // Horizontally seamless coastal shelf blur using 3x-tiled padded blur buffer
  const sW = 256;
  const sH = 128;
  const pad = 16;
  const shelfTiled = createCanvas(sW + pad * 2, sH);
  const stCtx = shelfTiled.getContext('2d')!;
  stCtx.filter = 'blur(4px)';
  stCtx.drawImage(landMaskCanvas, pad - sW, 0, sW, sH);
  stCtx.drawImage(landMaskCanvas, pad, 0, sW, sH);
  stCtx.drawImage(landMaskCanvas, pad + sW, 0, sW, sH);

  const shelfSmall = createCanvas(sW, sH);
  const shelfSmallCtx = shelfSmall.getContext('2d')!;
  shelfSmallCtx.drawImage(shelfTiled, pad, 0, sW, sH, 0, 0, sW, sH);

  // -------------------------------------------------------------------------
  // 2. FAST PROCEDURAL FBM TERRAIN / OCEAN NOISE FIELD (512x256 -> upscaled)
  // -------------------------------------------------------------------------
  const nW = 512;
  const nH = 256;
  const n1 = createValueNoise2D(16, 8, 101);
  const n2 = createValueNoise2D(32, 16, 202);
  const n3 = createValueNoise2D(64, 32, 303);
  const n4 = createValueNoise2D(128, 64, 404);

  const terrainNoiseCanvas = createCanvas(nW, nH);
  const tnCtx = terrainNoiseCanvas.getContext('2d')!;
  const tnImg = tnCtx.createImageData(nW, nH);
  const tnData = tnImg.data;

  for (let y = 0; y < nH; y++) {
    const v = y / nH;
    for (let x = 0; x < nW; x++) {
      const u = x / nW;
      const f =
        n1(u, v) * 0.45 +
        n2(u, v) * 0.28 +
        n3(u, v) * 0.17 +
        n4(u, v) * 0.10;
      const val = Math.max(0, Math.min(255, Math.floor(f * 255)));
      const idx = (y * nW + x) * 4;
      tnData[idx] = val;
      tnData[idx + 1] = val;
      tnData[idx + 2] = val;
      tnData[idx + 3] = 255;
    }
  }
  tnCtx.putImageData(tnImg, 0, 0);

  // -------------------------------------------------------------------------
  // 3. DAY MAP (Ocean Bathymetry + Coastal Shelves + Biomes + Terrain Detail)
  // -------------------------------------------------------------------------
  const dayCanvas = createCanvas(TEX_W, TEX_H);
  const dayCtx = dayCanvas.getContext('2d')!;

  // Deep ocean latitude gradient (NASA Blue Marble rich sapphire-cobalt waters)
  const oceanGrad = dayCtx.createLinearGradient(0, 0, 0, TEX_H);
  oceanGrad.addColorStop(0.0, '#183760');
  oceanGrad.addColorStop(0.14, '#113870');
  oceanGrad.addColorStop(0.5, '#0f4485');
  oceanGrad.addColorStop(0.86, '#113870');
  oceanGrad.addColorStop(1.0, '#1a3d68');
  dayCtx.fillStyle = oceanGrad;
  dayCtx.fillRect(0, 0, TEX_W, TEX_H);

  // Subtle oceanic abyssal bathymetry variation
  dayCtx.save();
  dayCtx.globalAlpha = 0.16;
  dayCtx.globalCompositeOperation = 'screen';
  dayCtx.drawImage(terrainNoiseCanvas, 0, 0, TEX_W, TEX_H);
  dayCtx.restore();

  // Turquoise continental shelves glowing softly around every coastline
  const shelfLayer = createCanvas(TEX_W, TEX_H);
  const sCtx = shelfLayer.getContext('2d')!;
  sCtx.drawImage(shelfSmall, 0, 0, TEX_W, TEX_H);
  sCtx.globalCompositeOperation = 'source-in';
  sCtx.fillStyle = '#2da3bd';
  sCtx.fillRect(0, 0, TEX_W, TEX_H);

  dayCtx.save();
  dayCtx.globalAlpha = 0.68;
  dayCtx.drawImage(shelfLayer, 0, 0);
  dayCtx.restore();

  // Paint land canvas with vibrant NASA Blue Marble base foliage + softly blended biomes
  const landColorCanvas = createCanvas(TEX_W, TEX_H);
  const lcCtx = landColorCanvas.getContext('2d')!;

  const landBaseGrad = lcCtx.createLinearGradient(0, 0, 0, TEX_H);
  landBaseGrad.addColorStop(0.0, '#e2ecf5');  // Arctic tundra / snow
  landBaseGrad.addColorStop(0.11, '#6b8566'); // Sub-arctic tundra
  landBaseGrad.addColorStop(0.28, '#467a45'); // Northern temperate green
  landBaseGrad.addColorStop(0.50, '#36753b'); // Equatorial lush base
  landBaseGrad.addColorStop(0.75, '#558049'); // Southern temperate
  landBaseGrad.addColorStop(0.88, '#d0dde9'); // Sub-Antarctic
  landBaseGrad.addColorStop(1.0, '#eaf2fa');  // Antarctica snow
  lcCtx.fillStyle = landBaseGrad;
  lcCtx.fillRect(0, 0, TEX_W, TEX_H);

  // Helper to convert hex to same-hue rgba stops (eliminates dark rings around biome ellipses)
  const hexToRgb = (hex: string): [number, number, number] => {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };

  // Draw biome regions with silky natural feathering (handling longitude wrap cleanly)
  for (const [lon, lat, rxDeg, ryDeg, color, alpha] of BIOME_PATCHES) {
    const [cx, cy] = lonLatToXY(lon, lat, TEX_W, TEX_H);
    const rx = (rxDeg / 360) * TEX_W;
    const ry = (ryDeg / 180) * TEX_H;
    const [r, gCol, b] = hexToRgb(color);

    const drawEllip = (ox: number) => {
      lcCtx.save();
      lcCtx.translate(cx + ox, cy);
      lcCtx.scale(rx, ry);
      const grad = lcCtx.createRadialGradient(0, 0, 0.0, 0, 0, 1);
      grad.addColorStop(0.0, `rgba(${r}, ${gCol}, ${b}, ${alpha})`);
      grad.addColorStop(0.35, `rgba(${r}, ${gCol}, ${b}, ${alpha * 0.82})`);
      grad.addColorStop(0.72, `rgba(${r}, ${gCol}, ${b}, ${alpha * 0.30})`);
      grad.addColorStop(1.0, `rgba(${r}, ${gCol}, ${b}, 0)`);
      lcCtx.fillStyle = grad;
      lcCtx.beginPath();
      lcCtx.arc(0, 0, 1, 0, Math.PI * 2);
      lcCtx.fill();
      lcCtx.restore();
    };

    drawEllip(0);
    if (cx - rx < 0) drawEllip(TEX_W);
    if (cx + rx > TEX_W) drawEllip(-TEX_W);
  }

  // Modulate land with crisp natural terrain noise (overlay/soft-light)
  lcCtx.save();
  lcCtx.globalCompositeOperation = 'overlay';
  lcCtx.globalAlpha = 0.42;
  lcCtx.drawImage(terrainNoiseCanvas, 0, 0, TEX_W, TEX_H);
  lcCtx.restore();

  // Clip land colors strictly to the real continent silhouettes
  lcCtx.globalCompositeOperation = 'destination-in';
  lcCtx.drawImage(landMaskCanvas, 0, 0);

  // Composite continents onto ocean map
  dayCtx.drawImage(landColorCanvas, 0, 0);

  // Subtle North Pole Arctic sea ice pack
  const arcticGrad = dayCtx.createLinearGradient(0, 0, 0, TEX_H * 0.085);
  arcticGrad.addColorStop(0.0, 'rgba(220, 234, 246, 0.92)');
  arcticGrad.addColorStop(0.65, 'rgba(205, 224, 240, 0.45)');
  arcticGrad.addColorStop(1.0, 'rgba(205, 224, 240, 0.0)');
  dayCtx.fillStyle = arcticGrad;
  dayCtx.fillRect(0, 0, TEX_W, TEX_H * 0.09);

  // -------------------------------------------------------------------------
  // 4. NIGHT MAP (Real Geographic City Lights, Strictly Land-Masked)
  // -------------------------------------------------------------------------
  const nightCanvas = createCanvas(TEX_W, TEX_H);
  const nightCtx = nightCanvas.getContext('2d')!;
  nightCtx.fillStyle = '#000000';
  nightCtx.fillRect(0, 0, TEX_W, TEX_H);

  const lightsRaw = createCanvas(TEX_W, TEX_H);
  const lrCtx = lightsRaw.getContext('2d')!;
  lrCtx.globalCompositeOperation = 'lighter';

  for (const [lon, lat, radiusDeg, intensity] of CITY_LIGHTS) {
    const [cx, cy] = lonLatToXY(lon, lat, TEX_W, TEX_H);
    const rPx = (radiusDeg / 360) * TEX_W;

    // Subtle regional light-pollution glow halo
    const g = lrCtx.createRadialGradient(cx, cy, 0, cx, cy, rPx * 1.18);
    g.addColorStop(0, `rgba(255, 224, 152, ${0.72 * intensity})`);
    g.addColorStop(0.28, `rgba(255, 174, 78, ${0.42 * intensity})`);
    g.addColorStop(0.68, `rgba(218, 118, 42, ${0.14 * intensity})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    lrCtx.fillStyle = g;
    lrCtx.beginPath();
    lrCtx.arc(cx, cy, rPx * 1.18, 0, Math.PI * 2);
    lrCtx.fill();

    // Sharp pinpoint satellite cities & glowing urban corridor beads
    const subCount = Math.floor(24 + intensity * 38);
    for (let s = 0; s < subCount; s++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.76) * rPx * 1.55;
      const sx = cx + Math.cos(ang) * dist;
      const sy = cy + Math.sin(ang) * dist * 0.72;
      const dotR = (0.55 + rand() * 1.45) * (TEX_W / 2048);
      const lum = (0.45 + rand() * 0.55) * intensity;
      lrCtx.fillStyle = `rgba(255, ${192 + Math.floor(rand() * 52)}, ${105 + Math.floor(rand() * 68)}, ${lum})`;
      lrCtx.beginPath();
      lrCtx.arc(sx, sy, dotR, 0, Math.PI * 2);
      lrCtx.fill();
    }
  }

  // Strictly mask city lights to land so ZERO lights appear in oceans
  lrCtx.globalCompositeOperation = 'destination-in';
  lrCtx.drawImage(landMaskCanvas, 0, 0);
  nightCtx.drawImage(lightsRaw, 0, 0);

  // -------------------------------------------------------------------------
  // 5. SPECULAR & RELIEF MAP (R = Ocean Glint Mask, G = Terrain Elevation)
  // -------------------------------------------------------------------------
  const specBumpCanvas = createCanvas(TEX_W, TEX_H);
  const sbCtx = specBumpCanvas.getContext('2d')!;
  // Ocean base: high specular R = 255, low terrain elevation G = 20
  sbCtx.fillStyle = 'rgb(255, 20, 0)';
  sbCtx.fillRect(0, 0, TEX_W, TEX_H);

  // Land overlay: zero ocean specular R = 0, moderate elevation G = 128
  const landElev = createCanvas(TEX_W, TEX_H);
  const leCtx = landElev.getContext('2d')!;
  leCtx.drawImage(terrainNoiseCanvas, 0, 0, TEX_W, TEX_H);
  // Keep red = 0 (no water glint on land), map terrain noise into green channel
  leCtx.globalCompositeOperation = 'multiply';
  leCtx.fillStyle = 'rgb(0, 235, 0)';
  leCtx.fillRect(0, 0, TEX_W, TEX_H);

  // Boost mountain ranges (Himalayas, Andes, Rockies, Alps) in green elevation channel
  leCtx.globalCompositeOperation = 'lighter';
  const mountainRanges: Array<[number, number, number, number]> = [
    [85, 31, 13, 4.5],
    [-71, -18, 3.5, 23],
    [-113, 46, 6.5, 14],
    [10, 46.5, 5, 2.2],
  ];
  for (const [lon, lat, rxDeg, ryDeg] of mountainRanges) {
    const [cx, cy] = lonLatToXY(lon, lat, TEX_W, TEX_H);
    const rx = (rxDeg / 360) * TEX_W;
    const ry = (ryDeg / 180) * TEX_H;
    leCtx.save();
    leCtx.translate(cx, cy);
    leCtx.scale(rx, ry);
    const g = leCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(0, 140, 0, 0.9)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    leCtx.fillStyle = g;
    leCtx.beginPath();
    leCtx.arc(0, 0, 1, 0, Math.PI * 2);
    leCtx.fill();
    leCtx.restore();
  }

  leCtx.globalCompositeOperation = 'destination-in';
  leCtx.drawImage(landMaskCanvas, 0, 0);
  sbCtx.drawImage(landElev, 0, 0);

  // -------------------------------------------------------------------------
  // 6. DYNAMIC GLOBAL CLOUD MAP (Balanced ~38% Coverage + Cyclonic Swirls)
  // -------------------------------------------------------------------------
  const cW = 1024;
  const cH = 512;
  const cn1 = createValueNoise2D(16, 8, 911);
  const cn2 = createValueNoise2D(36, 18, 922);
  const cn3 = createValueNoise2D(72, 36, 933);
  const cn4 = createValueNoise2D(144, 72, 944);

  const cloudCanvas = createCanvas(cW, cH);
  const clCtx = cloudCanvas.getContext('2d')!;
  const clImg = clCtx.createImageData(cW, cH);
  const clData = clImg.data;

  // Curated mid-latitude cyclone centers [u, v, radius, spin]
  const cyclones: Array<[number, number, number, number]> = [
    [0.39, 0.25, 0.085, 1.0],   // North Atlantic low
    [0.12, 0.27, 0.09, 1.0],    // North Pacific storm
    [0.78, 0.34, 0.075, 1.0],   // Western Pacific typhoon
    [0.54, 0.74, 0.095, -1.0],  // Southern Ocean cyclone
    [0.24, 0.72, 0.085, -1.0],  // South Pacific front
  ];

  for (let y = 0; y < cH; y++) {
    const v = y / cH;
    const latRad = (0.5 - v) * Math.PI;
    const absLat = Math.abs(latRad) / (Math.PI * 0.5); // 0 equator -> 1 pole

    // Realistic meteorological cloud latitude profile:
    // ITCZ near equator, clear subtropics (deserts), active mid-lat storm tracks
    const itcz = Math.exp(-Math.pow((absLat - 0.06) * 8.5, 2)) * 0.14;
    const midLatTrack = Math.exp(-Math.pow((absLat - 0.55) * 4.5, 2)) * 0.20;
    const subtropClear = Math.exp(-Math.pow((absLat - 0.27) * 7.0, 2)) * 0.15;

    for (let x = 0; x < cW; x++) {
      let u = x / cW;
      let vv = v;

      // Apply swirling baroclinic vortex curl around cyclone centers
      let cycloneBoost = 0;
      for (let c = 0; c < cyclones.length; c++) {
        const [cu, cv, cr, spin] = cyclones[c];
        let du = u - cu;
        if (du > 0.5) du -= 1;
        if (du < -0.5) du += 1;
        const dv = (vv - cv) * 0.55;
        const dist = Math.hypot(du, dv);
        if (dist < cr) {
          const factor = 1 - dist / cr;
          const swirl = factor * factor * 2.4 * spin;
          const cosS = Math.cos(swirl);
          const sinS = Math.sin(swirl);
          u = cu + (du * cosS - dv * sinS);
          vv = cv + (du * sinS + dv * cosS) / 0.55;
          cycloneBoost += factor * 0.24;
        }
      }

      // Gentle zonal jet-stream shear (strictly periodic in u across [0, 1) -> zero ±180° seam!)
      const warpU = u + (cn1(u, vv) - 0.5) * 0.08;
      const warpV = vv + (cn2(u + 0.25, vv) - 0.5) * 0.045;

      // Integer horizontal multipliers guarantee exact periodicity at u = 0 and u = 1
      const fbm =
        cn1(warpU, warpV) * 0.42 +
        cn2(warpU, warpV) * 0.28 +
        cn3(warpU, warpV) * 0.19 +
        cn4(warpU, warpV) * 0.11;

      const raw = fbm + itcz + midLatTrack - subtropClear + cycloneBoost;
      // Wispy ~26-30% macro coverage so continents & coastlines stay crystal clear even at Surface zoom
      const alpha = Math.max(0, Math.min(1, (raw - 0.58) / 0.28));
      const smoothA = alpha * alpha * (3 - 2 * alpha);

      const idx = (y * cW + x) * 4;
      clData[idx] = 248;
      clData[idx + 1] = 250;
      clData[idx + 2] = 255;
      clData[idx + 3] = Math.floor(smoothA * 255);
    }
  }
  clCtx.putImageData(clImg, 0, 0);

  // Build Three.js CanvasTextures with crisp anisotropic filtering
  const configureTex = (canvas: HTMLCanvasElement, isSRGB: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const dayMap = configureTex(dayCanvas, true);
  const nightMap = configureTex(nightCanvas, true);
  const specularBumpMap = configureTex(specBumpCanvas, false);
  const cloudMap = configureTex(cloudCanvas, true);

  return {
    dayMap,
    nightMap,
    specularBumpMap,
    cloudMap,
    texWidth: TEX_W,
    texHeight: TEX_H,
    dispose: () => {
      dayMap.dispose();
      nightMap.dispose();
      specularBumpMap.dispose();
      cloudMap.dispose();
    },
  };
}
