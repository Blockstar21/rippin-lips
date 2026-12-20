// Tree impostors: photo-scanned trees baked offline into 8 views (colour, normal, sky occlusion).
// Each tree is drawn as one camera-facing card lit like a real mesh (sun, sky light, shadows, fog).
import * as THREE from 'three';
import { U, CLOUD_GLSL } from './world.js';

const VERT_HEAD = `
attribute vec3 iPos; attribute vec2 iSY; attribute vec3 iTint;
uniform vec4 uDim; // R, H, y0, frames
uniform float uTime; uniform vec2 uFar; // fade start, cull distance; sway strength
varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying vec3 vTint; varying vec3 vWPos;
varying vec3 vRightW; varying vec3 vDirW; varying float vDist;
`;
const VERT_BILLBOARD = `
  vec3 toCam = cameraPosition - iPos;
  vec2 hz = toCam.xz; float hl = length(hz); hz = hl > 1e-4 ? hz / hl : vec2(0.0, 1.0);
  vec3 dirW = vec3(hz.x, 0.0, hz.y);
  vec3 rightW = vec3(dirW.z, 0.0, -dirW.x);
  float s = iSY.x * (uFar.x > 0.0 ? 1.0 - smoothstep(uFar.x * 0.75, uFar.x, length(toCam)) : 1.0);
  float sway = sin(uTime * (0.9 + uFar.y * 1.2) + iPos.x * 0.21 + iPos.z * 0.13) * (0.012 + uFar.y) * position.y * position.y;
  vec3 tr = iPos + rightW * ((position.x + sway) * 2.0 * uDim.x * s) + vec3(0.0, (uDim.z + position.y * uDim.y) * s, 0.0);
  float ang = atan(dirW.x, dirW.z) - iSY.y;
  float f = ang / 6.2831853 * uDim.w; f = mod(f, uDim.w);
  float i0 = floor(f), i1 = mod(i0 + 1.0, uDim.w);
  vBlend = f - i0;
  vec2 cr = vec2(4.0, 2.0);
  vUvA = (vec2(mod(i0, 4.0), 1.0 - floor(i0 / 4.0)) + uv) / cr;
  vUvB = (vec2(mod(i1, 4.0), 1.0 - floor(i1 / 4.0)) + uv) / cr;
  vTint = iTint; vRightW = rightW; vDirW = dirW; vWPos = tr; vDist = length(toCam);
`;
const FRAG_HEAD = `
uniform sampler2D uAlb; uniform sampler2D uNrm; uniform float uUpN; uniform vec3 uTint; uniform float uAbove; uniform vec3 uSunDirW; uniform vec3 uSunColW;
varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying vec3 vTint; varying vec3 vWPos;
varying vec3 vRightW; varying vec3 vDirW; varying float vDist;
vec4 rlA; vec4 rlN;
`;
const FRAG_SAMPLE = `
  vec4 a0 = texture2D(uAlb, vUvA), a1 = texture2D(uAlb, vUvB);
  rlA = mix(a0, a1, vBlend);
  float cover = rlA.a * (1.0 + clamp(vDist / 120.0, 0.0, 1.3));
`;

function patchVertex(sh, depth) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 0.0, 1.0);')
    .replace('#include <begin_vertex>', VERT_BILLBOARD + '\nvec3 transformed = tr;' + (depth ? '' : '\nobjectNormal = dirW;'));
}

export function makeForest(scene, info, list, opts = {}) {
  // list: [x, y, z, height, yaw, tintR, tintG, tintB]
  const n = list.length;
  const base = new THREE.PlaneGeometry(1, 1, 1, 4).translate(0, 0.5, 0);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv); g.setAttribute('normal', base.attributes.normal);
  const P = new Float32Array(n * 3), S = new Float32Array(n * 2), T = new Float32Array(n * 3);
  list.forEach((t, i) => { P.set([t[0], t[1], t[2]], i * 3); S.set([t[3] / info.H, t[4]], i * 2); T.set([t[5], t[6], t[7]], i * 3); });
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(P, 3));
  g.setAttribute('iSY', new THREE.InstancedBufferAttribute(S, 2));
  g.setAttribute('iTint', new THREE.InstancedBufferAttribute(T, 3));
  g.instanceCount = n;
  const uDim = { value: new THREE.Vector4(info.R, info.H, info.y0, info.COLS * info.ROWS) };
  const uAlb = { value: info.albedo }, uNrm = { value: info.normal }, uFar = { value: new THREE.Vector2(opts.far || 0, opts.sway || 0) };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide, envMapIntensity: 0.55, alphaToCoverage: !!opts.a2c });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uDim, uAlb, uNrm, uFar, uUpN: { value: opts.upN || 0 }, uTime: U.uTime, uTint: U.uTint, uAbove: U.uAbove, uSunDirW: opts.sunDir, uSunColW: opts.sunCol, uCloudSh: U.uCloudSh });
    patchVertex(sh, false);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\n' + FRAG_HEAD + CLOUD_GLSL)
      .replace('#include <map_fragment>', FRAG_SAMPLE + `
        diffuseColor.rgb *= rlA.rgb * vTint; diffuseColor.a = cover;
        vec4 n0 = texture2D(uNrm, vUvA), n1 = texture2D(uNrm, vUvB); rlN = mix(n0, n1, vBlend);`)
      .replace('#include <normal_fragment_begin>', `
        vec3 nb = rlN.xyz * 2.0 - 1.0;
        vec3 nW = normalize(vRightW * nb.x + vec3(0.0, 1.0, 0.0) * nb.y + vDirW * nb.z);
        nW = normalize(mix(nW, vec3(0.0, 1.0, 0.0), uUpN));
        vec3 normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        vec3 nonPerturbedNormal = normal;
        float faceDirection = 1.0;`)
      .replace('#include <normal_fragment_maps>', '')
      .replace('#include <aomap_fragment>', `
        { float ao = rlN.a;
          reflectedLight.indirectDiffuse *= ao * ao;
          reflectedLight.indirectSpecular *= ao;
          reflectedLight.directDiffuse *= 0.25 + 0.75 * smoothstep(0.15, 0.85, ao);
          // leaves let light through when the sun is behind them
          vec3 Vw = normalize(cameraPosition - vWPos);
          float bl = pow(max(dot(-Vw, uSunDirW), 0.0), 4.0);
          reflectedLight.directDiffuse += uSunColW * diffuseColor.rgb * bl * 0.6 * ao;
          float cs = rlCloudShade(vWPos, uTime); reflectedLight.directDiffuse *= cs; reflectedLight.directSpecular *= cs; }`)
      .replace('#include <fog_fragment>', `
        if (vWPos.y < 0.08) { float dd = max(-vWPos.y, 0.0); gl_FragColor.rgb = mix(gl_FragColor.rgb, uTint, (1.0 - exp(-dd * 0.32)) * uAbove); }
        #include <fog_fragment>`);
  };
  mat.customProgramCacheKey = () => 'imp' + (opts.a2c ? 'c' : '');
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = !!opts.shadows;
  const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5, side: THREE.DoubleSide });
  dm.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uDim, uAlb, uFar, uTime: U.uTime });
    patchVertex(sh, true);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uAlb; varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying float vDist; vec4 rlA;')
      .replace('#include <map_fragment>', 'rlA = mix(texture2D(uAlb, vUvA), texture2D(uAlb, vUvB), vBlend); diffuseColor.a = rlA.a;');
  };
  dm.customProgramCacheKey = () => 'impd';
  mesh.customDepthMaterial = dm;
  scene.add(mesh);
  return mesh;
}
