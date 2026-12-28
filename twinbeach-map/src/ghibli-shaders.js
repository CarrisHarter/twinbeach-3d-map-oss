import * as THREE from "three";

// Hand-tuned Miyazaki / Kazuo Oga color-theory palettes
// Key secret: shadows shift cool (cerulean-teal / violet-indigo), highlights warm (butter-gold / peach)
export const GHIBLI_PALETTES = {
  sunrise: {
    label: "Sunrise",
    edition: "Dawn over South China Sea",
    skyTop: "#3d7ab5",
    skyHorizon: "#f6c6a8",
    skyCloud: "#ffe8d6",
    sunColor: "#ffe4bd",
    sunDir: new THREE.Vector3(0.86, 0.34, -0.18).normalize(),
    shadowTint: "#3c587a",
    deepSea: "#1d5787",
    midSea: "#3a89a8",
    shallowSea: "#82dbd1",
    foam: "#fff4e6",
    reef: "#2d7f85",
    sand: "#f5dcb0",
    meadow: "#74bd64",
    lowland: "#4a9954",
    highland: "#2d7548",
    ridge: "#235742",
    ink: "#3a2d24",
    fog: "#e8c4b0",
    lantern: 0.45,
    stars: 0.0,
    cloudAlpha: 0.9,
    cloudColor: "#ffe9db",
    biolum: 0.0,
    isNight: false
  },
  midday: {
    label: "Midday",
    edition: "Summer Lagoon Clarity",
    skyTop: "#1f74bc",
    skyHorizon: "#e4f4f6",
    skyCloud: "#ffffff",
    sunColor: "#fff8df",
    sunDir: new THREE.Vector3(0.42, 0.84, 0.28).normalize(),
    shadowTint: "#1f6174",
    deepSea: "#1668ad",
    midSea: "#289ec9",
    shallowSea: "#62e2dc",
    foam: "#ffffff",
    reef: "#268499",
    sand: "#faf0c8",
    meadow: "#7cd15a",
    lowland: "#4cae50",
    highland: "#2e8549",
    ridge: "#1f6142",
    ink: "#38291d",
    fog: "#cde8ec",
    lantern: 0.0,
    stars: 0.0,
    cloudAlpha: 0.96,
    cloudColor: "#fffdf8",
    biolum: 0.0,
    isNight: false
  },
  sunset: {
    label: "Sunset",
    edition: "Golden Hour on Sunset Beach",
    skyTop: "#243b6b",
    skyHorizon: "#f28c55",
    skyCloud: "#ffd099",
    sunColor: "#ffd288",
    sunDir: new THREE.Vector3(-0.88, 0.26, 0.22).normalize(),
    shadowTint: "#333963",
    deepSea: "#1e3c6b",
    midSea: "#4b5f87",
    shallowSea: "#c49b7d",
    foam: "#ffe5bd",
    reef: "#494d70",
    sand: "#f5c484",
    meadow: "#80a14c",
    lowland: "#4a7342",
    highland: "#2b5442",
    ridge: "#1e3c3b",
    ink: "#2d1f1e",
    fog: "#d18f75",
    lantern: 1.0,
    stars: 0.08,
    cloudAlpha: 0.92,
    cloudColor: "#ffcca0",
    biolum: 0.0,
    isNight: false
  },
  night: {
    label: "Stargazing",
    edition: "Moonlit Coast & Lanterns",
    skyTop: "#061024",
    skyHorizon: "#163052",
    skyCloud: "#2a476b",
    sunColor: "#b8d7f5",
    sunDir: new THREE.Vector3(-0.34, 0.78, -0.44).normalize(),
    shadowTint: "#0e223d",
    deepSea: "#091933",
    midSea: "#123257",
    shallowSea: "#1e5d75",
    foam: "#82faf0",
    reef: "#197585",
    sand: "#5e7582",
    meadow: "#2b5e57",
    lowland: "#1f4748",
    highland: "#14333b",
    ridge: "#0e242c",
    ink: "#0b1420",
    fog: "#132c4c",
    lantern: 1.5,
    stars: 1.0,
    cloudAlpha: 0.35,
    cloudColor: "#2e4b70",
    biolum: 1.0,
    isNight: true
  }
};

export function createGhibliTerrainMaterial(p) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: p.sunDir.clone() },
      uSunColor: { value: new THREE.Color(p.sunColor) },
      uShadowTint: { value: new THREE.Color(p.shadowTint) },
      uSand: { value: new THREE.Color(p.sand) },
      uMeadow: { value: new THREE.Color(p.meadow) },
      uLowland: { value: new THREE.Color(p.lowland) },
      uHighland: { value: new THREE.Color(p.highland) },
      uRidge: { value: new THREE.Color(p.ridge) },
      uFoam: { value: new THREE.Color(p.foam) },
      uInk: { value: new THREE.Color(p.ink) },
      uFogColor: { value: new THREE.Color(p.fog) },
      uTime: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      attribute float aElev;
      attribute float aCoastDist;
      attribute float aBeachWidth;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vElev;
      varying float vCoastDist;
      varying float vBeachWidth;
      void main() {
        vElev = aElev;
        vCoastDist = aCoastDist;
        vBeachWidth = aBeachWidth;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uSand;
      uniform vec3 uMeadow;
      uniform vec3 uLowland;
      uniform vec3 uHighland;
      uniform vec3 uRidge;
      uniform vec3 uFoam;
      uniform vec3 uInk;
      uniform vec3 uFogColor;
      uniform float uTime;

      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vElev;
      varying float vCoastDist;
      varying float vBeachWidth;

      float painterNoise(vec2 p) {
        return sin(p.x * 0.45 + sin(p.y * 0.31) * 1.4) * cos(p.y * 0.38 - sin(p.x * 0.24) * 1.2);
      }

      void main() {
        if (vCoastDist < -0.35) discard;

        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = dot(N, normalize(uSunDir));

        // Gentle drifting Miyazaki cloud shadows gliding across Pulau Sibu
        float cloudShadow = smoothstep(0.25, 0.72, painterNoise(vWorldPos.xz * 0.08 + vec2(uTime * 0.14, uTime * 0.04)));

        // Soft 3-step gouache cel ramp with painterly brushwork perturbation
        float brush = painterNoise(vWorldPos.xz * 1.35) * 0.06;
        float litVal = ndl + brush - cloudShadow * 0.26;
        float band = smoothstep(0.08, 0.18, litVal) * 0.42 + smoothstep(0.46, 0.56, litVal) * 0.58;

        // Lush coastal-to-ridge hand-painted color zones
        // Measured Twin Beach sand widths live in aBeachWidth (coast cells);
        // the rest of the island keeps the previous illustrated margin.
        float beachW = max(0.06, vBeachWidth) + painterNoise(vWorldPos.xz * 0.75) * 0.07;
        vec3 base = uSand;
        if (vCoastDist > beachW) {
          float grassBlend = smoothstep(beachW, beachW + 0.75, vCoastDist);
          vec3 veg = uMeadow;
          float nPatch = painterNoise(vWorldPos.xz * 0.28 + 3.1) * 10.0;
          if (vElev + nPatch > 20.0) veg = uLowland;
          if (vElev + nPatch > 48.0) veg = uHighland;
          if (vElev + nPatch > 82.0) veg = uRidge;
          base = mix(uSand, veg, grassBlend);
        }

        // Delicate sunlit foam lip where sand meets sea
        if (vCoastDist < 0.3) {
          base = mix(uFoam, base, smoothstep(0.0, 0.3, vCoastDist));
        }

        // Cool-tinted shadows vs warm sunlit gouache highlights
        vec3 shadowCol = mix(base * 0.58, base * uShadowTint * 1.18, 0.52);
        vec3 litCol = base * mix(vec3(1.0), uSunColor * 1.08, 0.65);
        vec3 col = mix(shadowCol, litCol, band);

        // Subtle warm painted brushwork texture
        col += vec3(painterNoise(vWorldPos.xz * 2.6) * 0.018);

        // Soft warm-brown painted edge contour along grazing silhouettes
        float rim = smoothstep(0.74, 0.92, 1.0 - abs(dot(N, V)));
        float shoreLine = 1.0 - smoothstep(0.0, 0.42, abs(vCoastDist));
        col = mix(col, uInk, max(rim * 0.26, shoreLine * 0.28));

        // Gentle atmospheric aerial perspective mist
        float distCam = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(125.0, 320.0, distCam) * 0.56);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

export function createGhibliOceanMaterial(distTex, worldW, worldH, p, local = null) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDistTex: { value: distTex },
      uLocalDistTex: { value: local ? local.texture : distTex },
      uLocalBounds: { value: local ? new THREE.Vector4(...local.bounds) : new THREE.Vector4(1, 0, 1, 0) },
      uLocalRangeM: { value: local ? local.rangeM : 800.0 },
      uLocalCellM: { value: local ? local.cellM : 31.5 },
      uHasLocalDist: { value: local ? 1.0 : 0.0 },
      uWorldSize: { value: new THREE.Vector2(worldW, worldH) },
      uDeepSea: { value: new THREE.Color(p.deepSea) },
      uMidSea: { value: new THREE.Color(p.midSea) },
      uShallowSea: { value: new THREE.Color(p.shallowSea) },
      uFoam: { value: new THREE.Color(p.foam) },
      uReef: { value: new THREE.Color(p.reef) },
      uCloudColor: { value: new THREE.Color(p.cloudColor) },
      uFogColor: { value: new THREE.Color(p.fog) },
      uReefLayer: { value: 1.0 },
      uBiolum: { value: p.biolum },
      uCloudAlpha: { value: p.cloudAlpha },
      uTime: { value: 0.0 }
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
      uniform sampler2D uLocalDistTex;
      uniform vec4 uLocalBounds;
      uniform float uLocalRangeM;
      uniform float uLocalCellM;
      uniform float uHasLocalDist;
      uniform vec2 uWorldSize;
      uniform vec3 uDeepSea;
      uniform vec3 uMidSea;
      uniform vec3 uShallowSea;
      uniform vec3 uFoam;
      uniform vec3 uReef;
      uniform vec3 uCloudColor;
      uniform vec3 uFogColor;
      uniform float uReefLayer;
      uniform float uBiolum;
      uniform float uCloudAlpha;
      uniform float uTime;
      varying vec3 vWorldPos;

      float sampleCoastDist(vec2 worldXZ) {
        vec2 uv = worldXZ / uWorldSize + 0.5;
        uv.y = 1.0 - uv.y;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return -60.0;
        return texture2D(uDistTex, uv).r * 120.0 - 60.0;
      }

      float cloudNoise(vec2 p) {
        return sin(p.x * 0.6 + sin(p.y * 0.5) * 1.3) * cos(p.y * 0.55 + sin(p.x * 0.35) * 1.1);
      }

      void main() {
        float d = sampleCoastDist(vWorldPos.xz);
        if (uHasLocalDist > 0.5) {
          vec2 luv = vec2(
            (vWorldPos.x - uLocalBounds.x) / (uLocalBounds.y - uLocalBounds.x),
            (vWorldPos.z - uLocalBounds.z) / (uLocalBounds.w - uLocalBounds.z)
          );
          if (luv.x > 0.0 && luv.x < 1.0 && luv.y > 0.0 && luv.y < 1.0) {
            float edge = min(min(luv.x, 1.0 - luv.x), min(luv.y, 1.0 - luv.y));
            float blend = smoothstep(0.0, 0.06, edge);
            float outDistM = texture2D(uLocalDistTex, vec2(luv.x, 1.0 - luv.y)).r * uLocalRangeM;
            float localD = -(outDistM / uLocalCellM);
            d = mix(d, localD, blend);
          }
        }
        float outDist = max(0.0, -d);

        // Soft painterly Ghibli lagoon-to-deep cerulean depth blend
        vec3 col = mix(uShallowSea, uMidSea, smoothstep(2.0, 11.5, outDist));
        col = mix(col, uDeepSea, smoothstep(10.5, 28.0, outDist));

        // Optional coral reef & seagrass patches glimpsed beneath clear shallows
        if (uReefLayer > 0.5 && outDist > 1.0 && outDist < 13.5) {
          float n = sin(vWorldPos.x * 0.48 + sin(vWorldPos.z * 0.34) * 1.5) * cos(vWorldPos.z * 0.42 - sin(vWorldPos.x * 0.25));
          float reefMask = smoothstep(0.24, 0.44, n) * (1.0 - smoothstep(8.0, 13.5, outDist));
          col = mix(col, uReef, reefMask * 0.52);
        }

        // Soft drifting cumulus cloud reflections on the outer ocean!
        float refl = smoothstep(0.36, 0.72, cloudNoise(vWorldPos.xz * 0.042 + vec2(-uTime * 0.025, 0.0)));
        float outerMask = smoothstep(14.0, 38.0, outDist);
        col = mix(col, uCloudColor, refl * outerMask * 0.16 * uCloudAlpha);

        // Creamy animated double anime shoreline foam rings
        float wob = sin(vWorldPos.x * 0.35 + uTime * 1.0) * 0.38 + cos(vWorldPos.z * 0.3 - uTime * 0.8) * 0.38;
        float shore1 = 1.0 - smoothstep(0.0, 1.35, outDist);
        float ring = 1.0 - smoothstep(0.0, 0.72, abs(mod(outDist + wob - uTime * 0.85, 5.8) - 1.2));
        float nearMask = 1.0 - smoothstep(0.0, 15.0, outDist);
        col = mix(col, uFoam, max(shore1 * 0.94, ring * nearMask * 0.56));

        // Crisp horizontal painted white Ghibli water-glint sparkle dashes
        float rowIdx = floor(vWorldPos.z * 0.42);
        float rowF = abs(fract(vWorldPos.z * 0.42) - 0.5);
        float glintWave = sin(vWorldPos.x * 0.28 + rowIdx * 2.7 + uTime * 0.85) * cos(vWorldPos.x * 0.13 - rowIdx * 1.4 - uTime * 0.4);
        float dash = (1.0 - smoothstep(0.0, 0.095, rowF)) * smoothstep(0.68, 0.82, glintWave);
        float sparkMask = smoothstep(3.0, 16.0, outDist) * (1.0 - smoothstep(105.0, 185.0, length(cameraPosition - vWorldPos)));
        col = mix(col, uFoam, dash * sparkMask * 0.48);

        // Luminous turquoise-cyan bioluminescent surf at night
        if (uBiolum > 0.01) {
          float bio = (1.0 - smoothstep(0.0, 3.8, outDist)) * (0.65 + 0.35 * sin(uTime * 2.0 + vWorldPos.x * 0.4 + vWorldPos.z * 0.3));
          col += vec3(0.14, 0.88, 0.84) * bio * uBiolum * 0.52;
        }

        float distCam = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(120.0, 330.0, distCam) * 0.88);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

export function createGhibliSkyMaterial(p) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(p.skyTop) },
      uHorizon: { value: new THREE.Color(p.skyHorizon) },
      uCloudColor: { value: new THREE.Color(p.skyCloud) },
      uSunDir: { value: p.sunDir.clone() },
      uSunColor: { value: new THREE.Color(p.sunColor) },
      uStars: { value: p.stars },
      uCloudAlpha: { value: p.cloudAlpha },
      uTime: { value: 0.0 }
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
      uniform vec3 uCloudColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uStars;
      uniform float uCloudAlpha;
      uniform float uTime;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        float h = clamp(vDir.y * 1.4, 0.0, 1.0);
        vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h));

        // Soft painted distant cumulus cloud bank along horizon
        float ang = atan(vDir.z, vDir.x);
        float ridge = 0.09 + 0.055 * sin(ang * 5.0 + uTime * 0.01) + 0.035 * cos(ang * 11.0 - 0.5) + 0.02 * sin(ang * 19.0);
        float cMask = smoothstep(ridge + 0.025, ridge - 0.01, vDir.y) * smoothstep(-0.02, 0.04, vDir.y);
        col = mix(col, uCloudColor, cMask * 0.42 * uCloudAlpha);

        // Glowing warm sun / moon disc
        float sDot = dot(normalize(vDir), normalize(uSunDir));
        float disc = smoothstep(0.991, 0.994, sDot);
        float halo = smoothstep(0.92, 0.994, sDot) * 0.28;
        col = mix(col, uSunColor, min(1.0, disc * 0.95 + halo));

        // Crisp round pinpoint twinkling stars in night mode
        if (uStars > 0.01 && vDir.y > 0.08) {
          vec3 scaled = vDir * 72.0;
          vec3 cell = floor(scaled);
          vec3 f = fract(scaled) - 0.5;
          float n = hash(cell);
          if (n > 0.935) {
            vec3 jitter = vec3(hash(cell + 1.1) - 0.5, hash(cell + 2.3) - 0.5, hash(cell + 3.7) - 0.5) * 0.45;
            float d = length(f - jitter);
            float sz = 0.095 + (n - 0.935) * 1.1;
            float star = smoothstep(sz, sz * 0.14, d);
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.1 + n * 120.0);
            float hFade = smoothstep(0.08, 0.22, vDir.y);
            col += vec3(1.0, 0.94, 0.8) * uStars * star * twinkle * hFade;
          }
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

// Bespoke Ghibli Bent-Normal Cel Foliage Material with gentle breeze sway & explicit aTreeColor
export function createGhibliFoliageMaterial(p) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: p.sunDir.clone() },
      uSunColor: { value: new THREE.Color(p.sunColor) },
      uShadowTint: { value: new THREE.Color(p.shadowTint) },
      uInk: { value: new THREE.Color(p.ink) },
      uFogColor: { value: new THREE.Color(p.fog) },
      uTime: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      attribute vec3 aTreeColor;
      varying vec3 vColor;
      varying vec3 vBentN;
      varying vec3 vWorldPos;
      uniform float uTime;
      void main() {
        vColor = aTreeColor;
        // Soft sea-breeze sway proportional to height above base
        vec3 pos = position;
        float sway = smoothstep(0.4, 2.8, pos.y);
        float phase = instanceMatrix[3][0] * 0.35 + instanceMatrix[3][2] * 0.27;
        pos.x += sin(uTime * 1.45 + phase) * 0.14 * sway;
        pos.z += cos(uTime * 1.2 + phase) * 0.09 * sway;

        vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        // Upward-biased spherical bent normal = lush hand-painted Ghibli crown lighting!
        vec3 rawN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vBentN = normalize(mix(rawN, vec3(0.0, 1.0, 0.0), 0.52));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uInk;
      uniform vec3 uFogColor;
      varying vec3 vColor;
      varying vec3 vBentN;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vBentN);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = dot(N, normalize(uSunDir));
        float cel = smoothstep(0.12, 0.24, ndl) * 0.45 + smoothstep(0.48, 0.62, ndl) * 0.55;

        vec3 shadowCol = mix(vColor * 0.52, vColor * uShadowTint * 1.25, 0.5);
        vec3 litCol = vColor * mix(vec3(1.06, 1.04, 0.92), uSunColor * 1.12, 0.55);
        vec3 col = mix(shadowCol, litCol, cel);

        float rim = smoothstep(0.76, 0.94, 1.0 - abs(dot(N, V)));
        col = mix(col, uInk, rim * 0.24);

        float distCam = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(130.0, 320.0, distCam) * 0.52);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}
