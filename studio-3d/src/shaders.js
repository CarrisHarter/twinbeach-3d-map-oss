import * as THREE from "three";

export function createStudioTerrainMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.45, 0.86, 0.25).normalize() },
      uSunColor: { value: new THREE.Color("#fff4d9") },
      uAmbient: { value: new THREE.Color("#dfd8c5") },
      uSand: { value: new THREE.Color("#e2c88d") },
      uLowland: { value: new THREE.Color("#4a8255") },
      uHighland: { value: new THREE.Color("#285842") },
      uRidge: { value: new THREE.Color("#1b3f33") },
      uFoam: { value: new THREE.Color("#f5eed9") },
      uInk: { value: new THREE.Color("#161d22") },
      uFogColor: { value: new THREE.Color("#cad5d4") },
      uContours: { value: 1.0 },
      uContourStep: { value: 16.0 },
      uContourAlpha: { value: 0.44 },
      uCelSteps: { value: 3.0 },
      uFlatFacets: { value: 0.0 },
      uGrainAmt: { value: 0.028 },
      uHalftone: { value: 0.0 },
      uGlassFresnel: { value: 0.0 },
      uRimInk: { value: 0.45 },
      uWoodStepEdge: { value: 0.0 },
      uBeachWidthBoost: { value: 1.0 },
      uTime: { value: 0.0 }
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
      uniform float uContourStep;
      uniform float uContourAlpha;
      uniform float uCelSteps;
      uniform float uFlatFacets;
      uniform float uGrainAmt;
      uniform float uHalftone;
      uniform float uGlassFresnel;
      uniform float uRimInk;
      uniform float uWoodStepEdge;
      uniform float uBeachWidthBoost;
      uniform float uTime;

      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vElev;
      varying float vCoastDist;
      varying float vHero;

      void main() {
        if (vCoastDist < -0.35) discard;

        // Smooth normal vs crisp flat-faceted triangle normal (for Monument Valley / Low-Poly!)
        vec3 flatN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        vec3 N = normalize(mix(normalize(vNormalW), flatN, uFlatFacets));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndl = clamp(dot(N, normalize(uSunDir)), 0.0, 1.0);

        // Smooth shading vs quantized 2/3-band cel shading
        float cel = 0.68 + ndl * 0.42;
        if (uCelSteps > 1.5 && uCelSteps < 2.5) {
          cel = ndl > 0.42 ? 1.08 : 0.72;
        } else if (uCelSteps >= 2.5) {
          if (ndl > 0.62) cel = 1.06;
          else if (ndl > 0.28) cel = 0.86;
          else cel = 0.68;
        }

        // Organic woodblock / paper / basswood grain
        float grain = (sin(vWorldPos.x * 1.15 + sin(vWorldPos.z * 0.35) * 1.8) * 0.65
          + sin(vWorldPos.z * 3.8 + vWorldPos.x * 0.6) * 0.35) * uGrainAmt;

        // Elevation & coastal mineral bands
        float beachWidth = mix(2.2, 4.1, vHero) * uBeachWidthBoost;
        vec3 base = uSand;
        if (vCoastDist > beachWidth) {
          if (uCelSteps > 0.5) {
            base = (vElev < 26.0) ? uLowland : ((vElev < 64.0) ? uHighland : uRidge);
          } else {
            float t1 = smoothstep(beachWidth, beachWidth + 2.8, vCoastDist);
            float t2 = smoothstep(18.0, 44.0, vElev);
            float t3 = smoothstep(50.0, 92.0, vElev);
            base = mix(uSand, uLowland, t1);
            base = mix(base, uHighland, t2);
            base = mix(base, uRidge, t3);
          }
        }
        if (vCoastDist < 0.85 && uBeachWidthBoost > 0.5) {
          base = mix(uFoam, uSand, smoothstep(0.0, 0.85, vCoastDist));
        }

        // Laser-cut vertical riser burn darkening for stepped basswood / papercraft!
        float steepness = 1.0 - clamp(N.y, 0.0, 1.0);
        if (uWoodStepEdge > 0.01) {
          float riser = smoothstep(0.32, 0.68, steepness);
          base = mix(base, uInk, riser * 0.42 * uWoodStepEdge);
        }

        // Warm sanctuary highlight across the 40-acre Twin Beach waist
        base = mix(base, base * vec3(1.06, 1.03, 0.98), vHero * 0.32);

        vec3 lit = base * (mix(uAmbient * 0.92, uSunColor, cel) + grain);

        // Risograph halftone dot pattern
        if (uHalftone > 0.01) {
          vec2 cell = fract(gl_FragCoord.xy / 5.5) - 0.5;
          float dotMask = smoothstep(0.42 - ndl * 0.25, 0.14, length(cell));
          lit = mix(lit, uInk, dotMask * 0.16 * uHalftone * (1.0 - ndl * 0.65));
        }

        // Anti-aliased elevation contour lines (Ukiyo-e / Swiss Gold / Parchment / Glass)
        if (uContours > 0.5 && uContourAlpha > 0.01 && vElev > 2.5 && vCoastDist > 0.8) {
          float f = abs(fract(vElev / uContourStep - 0.5) - 0.5) / max(fwidth(vElev / uContourStep), 0.0001);
          float line = 1.0 - smoothstep(0.42, 1.32, f);
          lit = mix(lit, uInk, line * uContourAlpha);
        }

        // Frosted sea-glass Fresnel rim glow (Style #19)
        float fresnel = pow(1.0 - abs(dot(N, V)), 2.4);
        if (uGlassFresnel > 0.01) {
          lit += mix(uFoam, uInk, 0.5) * fresnel * uGlassFresnel * 0.85;
        }

        // Sumi-ink / stylized rim silhouette linework
        if (uRimInk > 0.01) {
          float edge = 1.0 - abs(dot(N, V));
          float rim = smoothstep(0.68, 0.88, edge);
          float shoreInk = 1.0 - smoothstep(0.0, 0.62, abs(vCoastDist));
          lit = mix(lit, uInk, max(rim * uRimInk, shoreInk * uRimInk * 0.7));
        }

        // Soft horizon blend
        float distCam = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(130.0, 320.0, distCam);
        lit = mix(lit, uFogColor, fogAmt * 0.54);

        gl_FragColor = vec4(lit, 1.0);
      }
    `
  });
}

export function createStudioOceanMaterial(distTex, worldW, worldH) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDistTex: { value: distTex },
      uWorldSize: { value: new THREE.Vector2(worldW, worldH) },
      uDeepSea: { value: new THREE.Color("#193b61") },
      uMidSea: { value: new THREE.Color("#31688a") },
      uShallowSea: { value: new THREE.Color("#5ba0ab") },
      uFoam: { value: new THREE.Color("#f5eed9") },
      uReef: { value: new THREE.Color("#297478") },
      uInk: { value: new THREE.Color("#161d22") },
      uFogColor: { value: new THREE.Color("#cad5d4") },
      uReefLayer: { value: 1.0 },
      uReefAmt: { value: 0.48 },
      uWaveStyle: { value: 1.0 }, // 0=caustics, 1=ukiyo-e strokes, 2=wind waker foam, 3=calm rings
      uGridAmt: { value: 0.0 },
      uFoamWidth: { value: 1.5 },
      uBiolum: { value: 0.0 },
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
      uniform vec2 uWorldSize;
      uniform vec3 uDeepSea;
      uniform vec3 uMidSea;
      uniform vec3 uShallowSea;
      uniform vec3 uFoam;
      uniform vec3 uReef;
      uniform vec3 uInk;
      uniform vec3 uFogColor;
      uniform float uReefLayer;
      uniform float uReefAmt;
      uniform float uWaveStyle;
      uniform float uGridAmt;
      uniform float uFoamWidth;
      uniform float uBiolum;
      uniform float uTime;
      varying vec3 vWorldPos;

      float sampleCoastDist(vec2 worldXZ) {
        vec2 uv = worldXZ / uWorldSize + 0.5;
        uv.y = 1.0 - uv.y;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return -60.0;
        return texture2D(uDistTex, uv).r * 120.0 - 60.0;
      }

      void main() {
        float d = sampleCoastDist(vWorldPos.xz);
        float outDist = max(0.0, -d);

        // Stepped vs smooth depth transition
        vec3 col = uDeepSea;
        if (uWaveStyle < 0.5) {
          col = mix(uShallowSea, uMidSea, smoothstep(2.0, 12.0, outDist));
          col = mix(col, uDeepSea, smoothstep(11.0, 28.0, outDist));
        } else {
          if (outDist < 19.0) col = uMidSea;
          if (outDist < 8.5) col = uShallowSea;
          float b1 = 1.0 - smoothstep(0.0, 0.55, abs(outDist - 8.5));
          float b2 = 1.0 - smoothstep(0.0, 0.65, abs(outDist - 19.0));
          col = mix(col, uInk, max(b1 * 0.22, b2 * 0.14));
        }

        // Optional coral reef & seagrass motif
        if (uReefLayer > 0.5 && uReefAmt > 0.02 && outDist > 1.0 && outDist < 14.0) {
          float n = sin(vWorldPos.x * 0.52 + sin(vWorldPos.z * 0.31) * 1.6) * cos(vWorldPos.z * 0.44 - sin(vWorldPos.x * 0.22));
          float patchMask = smoothstep(0.28, 0.42, n) * (1.0 - smoothstep(8.5, 14.0, outDist));
          col = mix(col, uReef, patchMask * uReefAmt);
        }

        // Wave & foam styles
        float waveShift = sin(vWorldPos.x * 0.32 + uTime * 0.9) * 0.4 + cos(vWorldPos.z * 0.28 - uTime * 0.7) * 0.4;
        float shoreEdge = 1.0 - smoothstep(0.0, uFoamWidth, outDist);

        if (uWaveStyle < 0.5) {
          // Drone / Photoreal gentle caustic shimmer
          float caust = sin(vWorldPos.x * 1.1 + uTime * 1.2) * sin(vWorldPos.z * 1.2 - uTime * 0.9);
          float shallow = 1.0 - smoothstep(0.0, 12.0, outDist);
          col += uFoam * max(0.0, caust) * shallow * 0.08;
          col = mix(col, uFoam, shoreEdge * 0.72);
        } else if (uWaveStyle < 1.5) {
          // Ukiyo-e / Ghibli / Riso curling shoreline bands + distant wave dashes
          float ring = 1.0 - smoothstep(0.0, 0.72, abs(mod(outDist + waveShift - uTime * 0.85, 6.2) - 1.1));
          float nearMask = 1.0 - smoothstep(0.0, 16.0, outDist);
          col = mix(col, uFoam, max(shoreEdge * 0.92, ring * nearMask * 0.55));
          float row = fract(vWorldPos.z * 0.105);
          float sc = sin(vWorldPos.x * 0.24 + floor(vWorldPos.z * 0.105) * 1.9 + uTime * 0.5) * 0.5 + 0.5;
          float stroke = (1.0 - smoothstep(0.0, 0.09, abs(row - 0.5))) * smoothstep(0.58, 0.75, sc);
          col = mix(col, mix(uFoam, uInk, 0.2), stroke * smoothstep(10.0, 26.0, outDist) * 0.24);
        } else if (uWaveStyle < 2.5) {
          // Wind Waker / Cozy bold cartoon foam rings
          float ring1 = 1.0 - smoothstep(0.0, 0.95, abs(mod(outDist + waveShift * 1.1 - uTime * 1.1, 7.0) - 1.5));
          float nearMask = 1.0 - smoothstep(0.0, 18.0, outDist);
          col = mix(col, uFoam, max(shoreEdge * 0.98, ring1 * nearMask * 0.75));
          float swirl = sin(vWorldPos.x * 0.18 + uTime * 0.35) * cos(vWorldPos.z * 0.18 - uTime * 0.25);
          float wline = 1.0 - smoothstep(0.0, 0.045, abs(swirl - 0.65));
          col = mix(col, uFoam, wline * smoothstep(14.0, 28.0, outDist) * 0.22);
        } else {
          // Monument Valley / Swiss Topo / Watercolor calm concentric rings
          float ring = 1.0 - smoothstep(0.0, 0.42, abs(mod(outDist - uTime * 0.35, 5.8) - 2.0));
          float nearMask = 1.0 - smoothstep(0.0, 24.0, outDist);
          col = mix(col, uFoam, max(shoreEdge * 0.78, ring * nearMask * 0.42));
        }

        // Architectural / Nautical / Retro tile grid overlay
        if (uGridAmt > 0.02) {
          vec2 g = abs(fract(vWorldPos.xz / 10.0 - 0.5) - 0.5) / max(fwidth(vWorldPos.xz / 10.0), vec2(0.0001));
          float gl = 1.0 - min(min(smoothstep(0.3, 1.3, g.x), smoothstep(0.3, 1.3, g.y)), 1.0);
          col = mix(col, mix(uInk, uFoam, 0.4), gl * 0.24 * uGridAmt);
        }

        // Bioluminescent extra glow hugging shore at night
        if (uBiolum > 0.01) {
          float bioGlow = (1.0 - smoothstep(0.0, 4.0, outDist)) * (0.65 + 0.35 * sin(uTime * 2.1 + vWorldPos.x * 0.4 + vWorldPos.z * 0.3));
          col += vec3(0.14, 0.88, 0.84) * bioGlow * uBiolum * 0.52;
        }

        float distCam = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(125.0, 340.0, distCam);
        col = mix(col, uFogColor, fogAmt * 0.88);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

export function createStudioSkyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color("#3f79a3") },
      uHorizon: { value: new THREE.Color("#e9e0ca") },
      uSunDir: { value: new THREE.Vector3(0.45, 0.86, 0.25).normalize() },
      uSunColor: { value: new THREE.Color("#fff4d9") },
      uStars: { value: 0.0 },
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
        vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h));

        float sDot = dot(normalize(vDir), normalize(uSunDir));
        float disc = smoothstep(0.992, 0.994, sDot);
        float halo = smoothstep(0.94, 0.994, sDot) * 0.22;
        col = mix(col, uSunColor, min(1.0, disc * 0.9 + halo));

        // Delicate round pinpoint stars (smooth circular SDF per cell)
        if (uStars > 0.01 && vDir.y > 0.08) {
          vec3 scaled = vDir * 72.0;
          vec3 cell = floor(scaled);
          vec3 f = fract(scaled) - 0.5;
          float n = hash(cell);
          if (n > 0.94) {
            vec3 jitter = vec3(hash(cell + 1.1) - 0.5, hash(cell + 2.3) - 0.5, hash(cell + 3.7) - 0.5) * 0.45;
            float d = length(f - jitter);
            float sz = 0.095 + (n - 0.94) * 1.15;
            float star = smoothstep(sz, sz * 0.14, d);
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.1 + n * 120.0);
            float horizonFade = smoothstep(0.08, 0.22, vDir.y);
            col += vec3(1.0, 0.94, 0.78) * uStars * star * twinkle * horizonFade;
          }
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}
