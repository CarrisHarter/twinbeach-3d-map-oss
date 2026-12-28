import * as THREE from "three";

// Authentic Japanese Woodblock Print (Ukiyo-e) mineral pigment palettes
export const PALETTES = {
  sunrise: {
    label: "Akebono · Sunrise",
    skyTop: "#365678",
    skyHorizon: "#f2b89b",
    sunColor: "#ffe1bd",
    sunDir: new THREE.Vector3(0.88, 0.34, -0.18).normalize(),
    ambient: "#e8c4b0",
    deepSea: "#1d3b59",
    midSea: "#3b6e84",
    shallowSea: "#76b2b0",
    foam: "#fff2e0",
    reef: "#317a78",
    sand: "#efd3a2",
    lowland: "#5c8c5b",
    highland: "#2e5c45",
    ridge: "#1e4237",
    ink: "#1c1f24",
    fog: "#dca896",
    lantern: 0.45,
    stars: 0.0,
    cloudAlpha: 0.72,
    biolum: 0.0
  },
  midday: {
    label: "Hiru · Midday Print",
    skyTop: "#3f79a3",
    skyHorizon: "#e9e0ca",
    sunColor: "#fff4d9",
    sunDir: new THREE.Vector3(0.45, 0.86, 0.25).normalize(),
    ambient: "#dfd8c5",
    deepSea: "#193b61",
    midSea: "#31688a",
    shallowSea: "#5ba0ab",
    foam: "#f5eed9",
    reef: "#297478",
    sand: "#e2c88d",
    lowland: "#4a8255",
    highland: "#285842",
    ridge: "#1b3f33",
    ink: "#161d22",
    fog: "#cad5d4",
    lantern: 0.0,
    stars: 0.0,
    cloudAlpha: 0.85,
    biolum: 0.0
  },
  sunset: {
    label: "Yūyake · Sunset",
    skyTop: "#2c385a",
    skyHorizon: "#e2764c",
    sunColor: "#ffbe75",
    sunDir: new THREE.Vector3(-0.88, 0.28, 0.22).normalize(),
    ambient: "#cf8c72",
    deepSea: "#1a2947",
    midSea: "#3f536e",
    shallowSea: "#9e7c6d",
    foam: "#f7d4a8",
    reef: "#494e66",
    sand: "#e6b479",
    lowland: "#577049",
    highland: "#2e483c",
    ridge: "#1b2e2c",
    ink: "#17161c",
    fog: "#b87462",
    lantern: 0.92,
    stars: 0.08,
    cloudAlpha: 0.78,
    biolum: 0.0
  },
  night: {
    label: "Yoru · Stargazing",
    skyTop: "#060e1c",
    skyHorizon: "#132944",
    sunColor: "#a8c7e8",
    sunDir: new THREE.Vector3(-0.32, 0.78, -0.46).normalize(),
    ambient: "#324f72",
    deepSea: "#091529",
    midSea: "#122b49",
    shallowSea: "#1c4a62",
    foam: "#7df4ea",
    reef: "#196d78",
    sand: "#5e727c",
    lowland: "#264f4d",
    highland: "#1a3940",
    ridge: "#122930",
    ink: "#09101a",
    fog: "#122842",
    lantern: 1.45,
    stars: 1.0,
    cloudAlpha: 0.22,
    biolum: 1.0
  }
};

export function createUkiyoTerrainMaterial(initialPalette) {
  const p = initialPalette;
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: p.sunDir.clone() },
      uSunColor: { value: new THREE.Color(p.sunColor) },
      uAmbient: { value: new THREE.Color(p.ambient) },
      uSand: { value: new THREE.Color(p.sand) },
      uLowland: { value: new THREE.Color(p.lowland) },
      uHighland: { value: new THREE.Color(p.highland) },
      uRidge: { value: new THREE.Color(p.ridge) },
      uFoam: { value: new THREE.Color(p.foam) },
      uInk: { value: new THREE.Color(p.ink) },
      uFogColor: { value: new THREE.Color(p.fog) },
      uContours: { value: 1.0 },
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      attribute float aElev;
      attribute float aCoastDist;
      attribute float aHero;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vElev;
      varying float vCoastDist;
      varying float vHero;
      void main() {
        vElev = aElev;
        vCoastDist = aCoastDist;
        vHero = aHero;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uAmbient;
      uniform vec3 uSand;
      uniform vec3 uLowland;
      uniform vec3 uHighland;
      uniform vec3 uRidge;
      uniform vec3 uFoam;
      uniform vec3 uInk;
      uniform vec3 uFogColor;
      uniform float uContours;
      uniform float uTime;

      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vElev;
      varying float vCoastDist;
      varying float vHero;

      void main() {
        if (vCoastDist < -0.35) discard;

        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = clamp(dot(N, normalize(uSunDir)), 0.0, 1.0);

        // Quantized 3-step woodblock cel ramp (keeps shadows rich mineral tone, never pitch black)
        float cel = 0.68;
        if (ndl > 0.62) cel = 1.06;
        else if (ndl > 0.28) cel = 0.86;
        else cel = 0.68;

        // Subtle organic woodblock grain so flats feel hand-pulled on washi
        float grain = sin(vWorldPos.x * 1.15 + sin(vWorldPos.z * 0.35) * 1.8) * 0.028;
        grain += sin(vWorldPos.z * 3.8 + vWorldPos.x * 0.6) * 0.014;

        // Mineral color elevation bands + generous beach zone at the Twin Beach waist
        float beachWidth = mix(2.2, 4.1, vHero);
        vec3 base = uSand;
        if (vCoastDist > beachWidth) {
          float hNorm = clamp((vElev - 6.0) / 115.0, 0.0, 1.0);
          if (hNorm < 0.28) base = mix(uSand, uLowland, smoothstep(beachWidth, beachWidth + 2.0, vCoastDist));
          else if (hNorm < 0.62) base = uHighland;
          else base = uRidge;
          // Crisp transition step for woodblock charm
          if (vCoastDist > beachWidth + 2.2) {
            base = (vElev < 26.0) ? uLowland : ((vElev < 64.0) ? uHighland : uRidge);
          }
        }

        // Crisp sandy shoreline rim
        if (vCoastDist < 0.9) {
          base = mix(uFoam, uSand, smoothstep(0.0, 0.9, vCoastDist));
        }

        // Subtle warm sanctuary highlight across the 40-acre Twin Beach waist
        base = mix(base, base * vec3(1.07, 1.04, 0.97), vHero * 0.45);

        vec3 lit = base * (mix(uAmbient * 0.92, uSunColor, cel) + grain);

        // Anti-aliased carved sumi-ink elevation contour lines
        if (uContours > 0.5 && vElev > 3.5 && vCoastDist > 1.0) {
          float stepM = 16.0;
          float f = abs(fract(vElev / stepM - 0.5) - 0.5) / max(fwidth(vElev / stepM), 0.0001);
          float contour = 1.0 - smoothstep(0.45, 1.35, f);
          lit = mix(lit, uInk, contour * 0.42);
        }

        // Sumi-ink key-block outline along steep cliff faces and grazing silhouettes
        float edge = 1.0 - abs(dot(N, V));
        float rimInk = smoothstep(0.66, 0.86, edge);
        float shoreInk = 1.0 - smoothstep(0.0, 0.65, abs(vCoastDist));
        lit = mix(lit, uInk, max(rimInk * 0.55, shoreInk * 0.42));

        // Gentle atmospheric print horizon fade
        float distCam = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(130.0, 320.0, distCam);
        lit = mix(lit, uFogColor, fogAmt * 0.58);

        gl_FragColor = vec4(lit, 1.0);
      }
    `
  });
}

export function createUkiyoOceanMaterial(distTex, worldW, worldH, initialPalette) {
  const p = initialPalette;
  return new THREE.ShaderMaterial({
    uniforms: {
      uDistTex: { value: distTex },
      uWorldSize: { value: new THREE.Vector2(worldW, worldH) },
      uDeepSea: { value: new THREE.Color(p.deepSea) },
      uMidSea: { value: new THREE.Color(p.midSea) },
      uShallowSea: { value: new THREE.Color(p.shallowSea) },
      uFoam: { value: new THREE.Color(p.foam) },
      uReef: { value: new THREE.Color(p.reef) },
      uInk: { value: new THREE.Color(p.ink) },
      uFogColor: { value: new THREE.Color(p.fog) },
      uReefLayer: { value: 1.0 },
      uBiolum: { value: p.biolum },
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDistTex;
      uniform vec2 uWorldSize;
      uniform vec3 uDeepSea;
      uniform vec3 uMidSea;
      uniform vec3 uShallowSea;
      uniform vec3 uFoam;
      uniform vec3 uReef;
      uniform vec3 uInk;
      uniform vec3 uFogColor;
      uniform float uReefLayer;
      uniform float uBiolum;
      uniform float uTime;
      varying vec3 vWorldPos;

      // Signed distance in cells decoded from texture (stored as 0..1 mapping -60..+60)
      float sampleCoastDist(vec2 worldXZ) {
        vec2 uv = worldXZ / uWorldSize + 0.5;
        uv.y = 1.0 - uv.y;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return -60.0;
        float enc = texture2D(uDistTex, uv).r;
        return enc * 120.0 - 60.0;
      }

      void main() {
        float d = sampleCoastDist(vWorldPos.xz); // negative in ocean
        float outDist = max(0.0, -d);

        // Stepped Hiroshige mineral depth bands
        vec3 col = uDeepSea;
        if (outDist < 19.0) col = uMidSea;
        if (outDist < 8.5) col = uShallowSea;

        // Crisp sumi-ink bathymetric step borders
        float step1 = 1.0 - smoothstep(0.0, 0.55, abs(outDist - 8.5));
        float step2 = 1.0 - smoothstep(0.0, 0.65, abs(outDist - 19.0));
        col = mix(col, uInk, max(step1 * 0.25, step2 * 0.16));

        // Subtle coral reef & seagrass woodblock motif inside shallow bay
        if (uReefLayer > 0.5 && outDist > 1.2 && outDist < 13.5) {
          float n = sin(vWorldPos.x * 0.52 + sin(vWorldPos.z * 0.31) * 1.6) * cos(vWorldPos.z * 0.44 - sin(vWorldPos.x * 0.22));
          float patchMask = smoothstep(0.32, 0.42, n) * (1.0 - smoothstep(9.0, 13.5, outDist));
          col = mix(col, uReef, patchMask * 0.48);
          float patchRing = smoothstep(0.28, 0.33, n) - smoothstep(0.33, 0.38, n);
          col = mix(col, uInk, patchRing * 0.22);
        }

        // Animated curling Hokusai/Hiroshige foam bands hugging real Pulau Sibu coastline
        float waveShift = sin(vWorldPos.x * 0.32 + uTime * 0.9) * 0.45 + cos(vWorldPos.z * 0.28 - uTime * 0.7) * 0.45;
        float foamPhase = outDist + waveShift;
        float ring1 = 1.0 - smoothstep(0.0, 0.75, abs(mod(foamPhase - uTime * 0.9, 6.2) - 1.1));
        float nearMask = 1.0 - smoothstep(0.0, 16.0, outDist);
        float shoreEdge = 1.0 - smoothstep(0.0, 1.35, outDist);

        float foamAlpha = max(shoreEdge * 0.94, ring1 * nearMask * 0.58);
        col = mix(col, uFoam, foamAlpha);

        // Bioluminescent extra glow hugging shore at night
        if (uBiolum > 0.01) {
          float bioGlow = (1.0 - smoothstep(0.0, 3.8, outDist)) * (0.65 + 0.35 * sin(uTime * 2.1 + vWorldPos.x * 0.4 + vWorldPos.z * 0.3));
          col += vec3(0.14, 0.85, 0.82) * bioGlow * uBiolum * 0.52;
        }

        // Distant rhythmic woodblock ocean wave strokes
        float row = fract(vWorldPos.z * 0.105);
        float scallop = sin(vWorldPos.x * 0.24 + floor(vWorldPos.z * 0.105) * 1.9 + uTime * 0.5) * 0.5 + 0.5;
        float stroke = (1.0 - smoothstep(0.0, 0.09, abs(row - 0.5))) * smoothstep(0.58, 0.75, scallop);
        float farMask = smoothstep(10.0, 26.0, outDist);
        col = mix(col, mix(uFoam, uInk, 0.25), stroke * farMask * 0.24);

        // Subtle horizontal bokashi woodgrain sheen
        float grain = sin(vWorldPos.x * 0.9 + vWorldPos.z * 0.15) * 0.018;
        col += vec3(grain);

        // Seamless print horizon fog
        float distCam = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(125.0, 340.0, distCam);
        col = mix(col, uFogColor, fogAmt * 0.88);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

export function createUkiyoSkyMaterial(initialPalette) {
  const p = initialPalette;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(p.skyTop) },
      uHorizon: { value: new THREE.Color(p.skyHorizon) },
      uSunDir: { value: p.sunDir.clone() },
      uSunColor: { value: new THREE.Color(p.sunColor) },
      uStars: { value: p.stars },
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uStars;
      uniform float uTime;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        float h = clamp(vDir.y * 1.4, 0.0, 1.0);
        // Classic Hiroshige bokashi vertical sky gradation
        vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h));

        // Crisp flat woodblock sun / moon disc
        float sDot = dot(normalize(vDir), normalize(uSunDir));
        float disc = smoothstep(0.992, 0.994, sDot);
        float halo = smoothstep(0.94, 0.994, sDot) * 0.24;
        col = mix(col, uSunColor, min(1.0, disc * 0.92 + halo));

        // Delicate round pinpoint gold-leaf woodblock stars in night mode
        if (uStars > 0.01 && vDir.y > 0.08) {
          vec3 scaled = vDir * 72.0;
          vec3 cell = floor(scaled);
          vec3 f = fract(scaled) - 0.5;
          float n = hash(cell);
          if (n > 0.94) {
            vec3 jitter = vec3(hash(cell + 1.1) - 0.5, hash(cell + 2.3) - 0.5, hash(cell + 3.7) - 0.5) * 0.45;
            float d = length(f - jitter);
            float starSize = 0.09 + (n - 0.94) * 1.1;
            float star = smoothstep(starSize, starSize * 0.15, d);
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.1 + n * 120.0);
            float horizonFade = smoothstep(0.08, 0.22, vDir.y);
            col += vec3(1.0, 0.94, 0.78) * uStars * star * twinkle * horizonFade * 0.95;
          }
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}
