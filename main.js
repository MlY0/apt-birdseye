// 단지 3D 뷰어. 모델과 재질표는 export_web.py가 Blender 장면에서 만든다. 단위는 미터, z가 위쪽이다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const $ = id => document.getElementById(id), A = 'assets/', Q = new URLSearchParams(location.search);
const MOBILE = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600, CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const VIEWS = { // 카메라 위치, 바라보는 점
  전체: [[62, -268, 204], [4, 6, 30]], 정문: [[50, 128, 34], [42, 40, 22]], 게이트: [[104, -134, 40], [10, -22, 42]],
  중앙광장: [[-66, -36, 30], [-6, 24, 4]], 토월천: [[176, -64, 44], [72, 2, 22]] };

// ---------------------------------------------------------------- 셰이더 공통부
// Blender의 AgX를 구운 표(lut.py). 낮과 밤을 섞고 화면 색으로 바로 내보낸다
const VIEW = `uniform highp sampler3D lD, lN;
vec3 view(vec3 c, float n){ vec3 q = (clamp((log2(max(c, 1e-6)) + 10.) / 16.5, 0., 1.) * 31. + .5) / 32.; return mix(texture(lD, q).rgb, texture(lN, q).rgb, n); }`;
const U = { lD: { value: null }, lN: { value: null }, uN: { value: 0 }, uT: { value: 0 }, uF: { value: 480 }, uG: { value: Array.from({ length: 10 }, () => new THREE.Vector3(0, 0, -1e4)) }, tD: { value: null }, tL: { value: null }, uL: { value: new THREE.Vector3() }, uK: { value: new THREE.Vector2(1, 1) },
  eD: { value: new THREE.Vector3() }, eN: { value: new THREE.Vector3() }, fD: { value: new THREE.Vector3(.72, .80, .88) }, fN: { value: new THREE.Vector3(.045, .065, .115) } };
const VS_HEAD = `#include <common>
varying vec3 vW, vO; flat varying vec4 vC; flat varying vec2 vE;
#ifdef USE_INSTANCING
attribute vec4 iCol; attribute float iAo;
#endif
#ifdef LEAF
attribute vec2 uv1; varying vec2 vR;
#endif`;
const VS_BODY = `#include <project_vertex>
vO = position; vC = vec4(.19, .195, .205, .8); vE = vec2(1., .5); vec4 w_ = vec4(transformed, 1.);
#ifdef USE_INSTANCING
w_ = instanceMatrix * w_; vC = vec4(pow(iCol.rgb, vec3(2.2)), iCol.a); vE = vec2(iAo, fract(sin(dot(instanceMatrix[3].xyz, vec3(12.99, 78.23, 37.72))) * 43758.5));
#endif
#ifdef LEAF
vR = uv1;
#endif
vW = (modelMatrix * w_).xyz;`;
const FS_HEAD = `#include <common>
${VIEW}
uniform float uN, uT, uF; uniform sampler2D tD, tL; uniform vec3 uL, eD, eN, fD, fN, uG[10]; uniform vec2 uK;
varying vec3 vW, vO; flat varying vec4 vC; flat varying vec2 vE;
#ifdef LEAF
varying vec2 vR;
#endif
float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 17.; a *= .5; } return s; }`;
// 하늘빛, 땅에서 되튄 빛, 가로등 빛: 바닥에 구운 조명 지도를 높이에 따라 섞는다
const AMB = `#include <lights_fragment_begin>
{ vec3 wn = inverseTransformDirection(normal, viewMatrix); vec2 q = (vW.xy + wn.xy * 1.6 - uL.xy) / uL.z; vec2 e = smoothstep(vec2(0.), vec2(.04), q) * smoothstep(vec2(0.), vec2(.04), 1. - q); float inb = e.x * e.y;
  float up = smoothstep(1., 14., vW.z), g = texture2D(tD, q).r; g = mix(1., g * g * uK.x, inb * (1. - up)); vec3 l = texture2D(tL, q).rgb; l = l * l * uK.y * PI * inb * exp(-max(vW.z, 0.) / 7.);
  float a = g * mix(.25, 1., vE.x), sk = wn.z * .5 + .5; irradiance += mix(mix(vec3(1.9, 1.82, 1.7), eD + vec3(1.5, 1.45, 1.35) * (1. - g), sk) * a, mix(vec3(.13, .12, .13), eN, sk) * a + l, uN);
  // 야경: 창문 불빛이 이웃 벽을 물들이는 빛과 옥상 간접조명
  if (uN > 0.) { vec3 c = vec3(.30, .20, .09) * (1. - abs(wn.z)) * inb * a; for (int i = 0; i < 10; i++) { vec3 d = uG[i] - vW; float r = dot(d, d) + 6.; c += vec3(1., .62, .30) * 90. * max(dot(wn, d), 0.) / (r * sqrt(r)); } irradiance += c * uN; } }`;
const FOG = `{ float f = clamp((distance(vW, cameraPosition) - uF) / 1700., 0., 1.) * .93; outgoingLight = mix(outgoingLight, mix(fD, fN, uN), f); }
#include <opaque_fragment>`;
function shade(m, key, { color = '', emit = '', rough = '', leaf = false } = {}) {
  m.side = THREE.DoubleSide; m.toneMapped = false; m.customProgramCacheKey = () => key;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, m.userData.u || {}); const d = leaf ? '#define LEAF\n' : '';
    s.vertexShader = d + s.vertexShader.replace('#include <common>', VS_HEAD).replace('#include <project_vertex>', VS_BODY);
    s.fragmentShader = d + s.fragmentShader.replace('#include <common>', FS_HEAD + (m.userData.head || '')).replace('#include <map_fragment>', '#include <map_fragment>\n' + color).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + rough)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + emit).replace('#include <lights_fragment_begin>', AMB).replace('#include <opaque_fragment>', FOG).replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = view(gl_FragColor.rgb, uN);').replace('#include <colorspace_fragment>', '');
    if (leaf) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);'); // 잎은 뒷면도 바깥쪽 법선을 쓴다
  };
  return m;
}
const nearFor = (p, t) => Math.max(1.2, Math.min(16, p.distanceTo(t) * .05)); // 가까운 한계를 멀리 둘수록 먼 곳의 앞뒤 판정이 정확하다
const v3 = a => `vec3(${a.map(x => (+x).toFixed(4)).join(',')})`, REFLECT = [];
const matte = (key, o) => shade(new THREE.MeshLambertMaterial(), key, o);
const shiny = (key, rough, metal, o, k = 1) => { const m = shade(new THREE.MeshStandardMaterial({ roughness: rough, metalness: metal, envMapIntensity: k }), key, o); REFLECT.push(m); return m; };
// 커튼과 밝기는 창 모듈마다 하나로 정한다. 모듈 안에서 나누면 경계가 창틀과 어긋나 지저분해 보인다
const glass = (key, dark, tone, cur, lit, pow) => shiny(key, .06, 0, { color: `float gr = h2(vec2(3., vE.y * 917.)); float fa = clamp(fwidth(vO.x) * 1.25 - .5, 0., 1.); diffuseColor.rgb = mix(${v3(dark)}, ${v3(tone)}, mix(step(gr, ${cur.toFixed(2)}), ${cur.toFixed(2)}, fa)); gr = mix(gr, .5, fa);`,
  emit: `totalEmissiveRadiance += mix(${v3(lit)}, vec3(1., .871, .686), vE.y) * vC.a * uN * ${pow.toFixed(1)} * (clamp(vO.z * .33, 0., 1.) * .5 + .5) * (gr * .6 + .5);` }, 1.15);
const SPECIAL = {
  wall: () => matte('wall', { color: 'diffuseColor.rgb = vC.rgb * (.92 + .14 * vn(vW.xy * .3 + vW.z * .23));' }), paint: () => shiny('paint', .3, .1, { color: 'diffuseColor.rgb = vC.rgb;' }, .8),
  glass: () => glass('glass', [.0052, .0091, .0137], [.115, .115, .108], .30, [1, .584, .254], 6), blue: () => glass('blue', [.008, .0296, .0497], [.0356, .0931, .1441], .4, [.624, .791, 1], 3), shop: () => glass('shop', [.0103, .0160, .0194], [.0685, .0685, .0595], .3, [1, .694, .352], 9),
  gold: () => shiny('gold', .16, .6, { color: 'float pr = h2(floor(vec2(vO.x * 2.4, vO.z)) + vE.y * 977.); pr = mix(pr, .5, clamp(fwidth(vO.x) * 5. - .5, 0., 1.)); vec3 gc = vC.rgb * mix(vec3(.28, .24, .20), vec3(1.45, 1.4, 1.3), pr); diffuseColor.rgb = gc;', emit: 'totalEmissiveRadiance += gc * vC.a * (.35 + 5.2 * uN);' }, 1.2),
  context: () => matte('context', { color: `float fl = vW.z / 3.4, hh = (vW.x + vW.y) / 2.6, fa = smoothstep(.22, .55, max(fwidth(fl), fwidth(hh))), side = step(abs(inverseTransformDirection(vNormal, viewMatrix).z), .5); float win = mix(step(fract(fl), .42) * step(fract(hh), .62), .26, fa) * side; diffuseColor.rgb = mix(vC.rgb, vec3(.010, .0137, .0194), win * .3);`,
    emit: 'totalEmissiveRadiance += vec3(1., .651, .352) * win * mix(step(.80, h2(floor(vec2(hh, fl)))), .2, fa) * uN * .9;' }),
  pool: () => shiny('pool', .05, 0, { color: 'diffuseColor.rgb = vec3(.05, .205, .262) * (.8 + .5 * fbm(vW.xy * 1.7 + uT * .25));', emit: 'totalEmissiveRadiance += vec3(.038, .485, .687) * .7 * uN;' }),
  water: () => { const m = shiny('water', .08, 0, { color: `vec2 fw = mat2(.725, -.689, .689, .725) * vW.xy; fw = vec2(fw.x * .26 + uT * .14, fw.y * 1.5); float fo = smoothstep(1.02, 1.5, fbm(fw) * 1.25 + vn(vW.xy * .045) * .75); diffuseColor.rgb = mix(vec3(.026, .062, .058), vec3(.74, .80, .82), fo * .7); diffuseColor.a = clamp(.74 + fo * .25, 0., 1.);`,
    rough: 'roughnessFactor = .08 + fo * .5;' }); m.transparent = true; return m; },
};
function material(name, d, tex) {
  if (SPECIAL[name]) return SPECIAL[name]();
  if (name === 'leaf') { // 잎 카드
    const m = matte('leaf', { leaf: true, color: 'vec2 px = dFdx(vMapUv * 512.), py = dFdy(vMapUv * 512.); diffuseColor.a *= 1. + .3 * max(0., .5 * log2(max(dot(px, px), dot(py, py)))); diffuseColor.rgb = vC.rgb * (.55 + .75 * sampledDiffuseColor.r) * (.75 + .5 * vR.x) * mix(.55, 1.12, vR.y) * 1.25;' }); m.map = tex('tex/leafcard.webp', THREE.NoColorSpace); m.alphaTest = .42; m.alphaToCoverage = true; return m;
  }
  if (d.map) { // 바닥 텍스처: 월드 좌표로 깔고, 넓은 얼룩으로 반복 무늬를 감춘다
    const m = matte('tex', { color: 'vec3 t1 = texture2D(tM, vW.xy / uS).rgb, t2 = texture2D(tM, vW.yx / (uS * 3.7) + .37).rgb; diffuseColor.rgb = mix(t1, t2, .35) * (1. - uV + 2. * uV * fbm(vW.xy * .12));' });
    m.userData = { head: '\nuniform sampler2D tM; uniform float uS, uV;', u: { tM: { value: tex(d.map) }, uS: { value: d.size }, uV: { value: d.vary } } }; return m;
  }
  if (name === 'canopy' || name === 'glassr') { const m = shiny(name, .08, 0, { color: `diffuseColor.rgb = ${v3(d.color)};` }); m.transparent = true; m.opacity = name === 'canopy' ? .38 : .35; m.depthWrite = false; return m; }
  // 도로와 경계석처럼 면이 맞닿은 재질은 앞에 올 쪽을 정해 둔다
  const top = m => { if (/^(white|curb|sand|trim)$/.test(name)) { m.polygonOffset = true; m.polygonOffsetFactor = -.5; m.polygonOffsetUnits = -4; } return m; };
  const o = { color: `diffuseColor.rgb = ${v3(d.color)};`, emit: d.emit ? `totalEmissiveRadiance += ${v3(d.emit)} * mix(${d.day.toFixed(2)}, ${d.night.toFixed(2)}, uN);` : '' };
  return top(d.rough < .4 ? shiny('p_' + name, d.rough, d.metal, o, .8) : matte('p_' + name, o));
}

// ---------------------------------------------------------------- 불러오기
const got = {}, want = { 'scene.glb': 8e5, 'instances.bin': 19e5, 'light_day.webp': 3e5, 'light_night.webp': 3e5, 'meta.json': 5e3, 'light.json': 60, 'lut.bin': 262144, 'sky_day.webp': 34e3, 'sky_night.webp': 9e3 };
const step = () => { const t = Object.values(want).reduce((a, b) => a + b); $('p').value = Object.values(got).reduce((a, b) => a + b, 0) / t; };
async function get(f, tries = 3) {
  const r = await fetch(A + f, { cache: 'no-cache' }).catch(e => { if (tries < 2) throw e; }); if (!r) { await new Promise(k => setTimeout(k, 600)); return get(f, tries - 1); } if (!r.ok) throw new Error(`${f} ${r.status}`); const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; if (want[f]) { got[f] = Math.min(n, want[f]); step(); } }
  if (want[f]) { got[f] = want[f]; step(); } return new Blob(parts);
}
async function image(f, cs) { const t = new THREE.Texture(await createImageBitmap(await get(f), { imageOrientation: 'flipY' })); t.flipY = false; t.colorSpace = cs; t.needsUpdate = true; return t; }

async function start() {
  const canvas = $('c'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 5, 4200); cam.up.set(0, 0, 1);

  const draco = new DRACOLoader().setDecoderPath('vendor/addons/libs/draco/gltf/');
  const [meta, light, bin, glb, tD, tL, sD, sN, lut] = await Promise.all([get('meta.json').then(b => b.text()).then(JSON.parse), get('light.json').then(b => b.text()).then(JSON.parse), get('instances.bin').then(b => b.arrayBuffer()),
    get('scene.glb').then(b => b.arrayBuffer()).then(b => new GLTFLoader().setDRACOLoader(draco).parseAsync(b, '')), image('light_day.webp', THREE.NoColorSpace), image('light_night.webp', THREE.NoColorSpace), image('sky_day.webp', THREE.SRGBColorSpace), image('sky_night.webp', THREE.SRGBColorSpace), get('lut.bin').then(b => b.arrayBuffer())]);
  draco.dispose(); U.tD.value = tD; U.tL.value = tL; U.uL.value.set(...meta.light); U.uK.value.set(light.day, light.night); U.eD.value.set(...meta.sky.day.E); U.eN.value.set(...meta.sky.night.E);
  ['lD', 'lN'].forEach((k, i) => { const t = new THREE.Data3DTexture(new Uint8Array(lut, i * 131072, 131072), 32, 32, 32); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; U[k].value = t; });
  for (const t of [tD, tL]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;

  // 하늘과 반사
  const skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { ...U, uN: { value: 0 }, sD: { value: sD }, sN: { value: sN }, k: { value: new THREE.Vector4(meta.sky.day.scale, meta.sky.day.rot, meta.sky.night.scale, meta.sky.night.rot) }, hz: { value: 1 }, raw: { value: 1 } },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); gl_Position.z = gl_Position.w * .99999; }',
    fragmentShader: `varying vec3 d; uniform sampler2D sD, sN; uniform vec4 k; uniform vec3 fD, fN; uniform float uN, hz, raw; ${VIEW} vec3 s(sampler2D t, float r, vec3 v){ return texture2D(t, vec2(fract(.5 - (atan(v.y, v.x) + r) / 6.2831853), asin(clamp(v.z, -1., 1.)) / 3.14159265 + .5)).rgb; }
      void main(){ vec3 v = normalize(d); v.z = abs(v.z); vec3 c = mix(s(sD, k.y, v) * k.x, s(sN, k.w, v) * k.z, uN); c = mix(c, mix(fD, fN, uN), hz * (1. - smoothstep(.0, .30, v.z)) * .92); gl_FragColor = vec4(raw > .5 ? c : view(c, uN), 1.); }` });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), skyMat); dome.frustumCulled = false; dome.renderOrder = -1;
  const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene(); es.add(dome); const env = [0, 1].map(n => { skyMat.uniforms.uN.value = n; skyMat.uniforms.hz.value = .5; return pm.fromScene(es, 0, .1, 100).texture; }); skyMat.uniforms.hz.value = 1; skyMat.uniforms.raw.value = 0; skyMat.uniforms.uN = U.uN; scene.add(dome);

  // 재질과 모델
  const mats = {}, tex = (f, cs = THREE.SRGBColorSpace) => { const t = new THREE.Texture(); get(f).then(b => createImageBitmap(b, { imageOrientation: 'flipY' })).then(i => { t.image = i; t.needsUpdate = true; dirty = 3; if (f.includes('leafcard')) renderer.shadowMap.needsUpdate = true; }); t.flipY = false; t.colorSpace = cs; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = MOBILE ? 4 : 8; return t; };
  const M = n => mats[n] ??= material(n, meta.mats[n], tex), NOSHADOW = new Set(['water', 'pool', 'canopy', 'glassr', 'city', 'line']);
  glb.scene.updateMatrixWorld(true); const parts = []; glb.scene.traverse(o => { if (o.isMesh) parts.push(o); });
  { const p = parts.find(o => o.name.startsWith('buildings_static') && o.material.name === 'glow' || o.parent?.name === 'buildings_static' && o.material.name === 'glow'), v = new THREE.Vector3(), C = []; // 옥상 조명 조각을 16m 안에서 묶어 조명 위치로 쓴다
    for (let i = 0; p && i < p.geometry.attributes.position.count; i++) { v.fromBufferAttribute(p.geometry.attributes.position, i).applyMatrix4(p.matrixWorld); if (v.z < 50) continue; let c = C.find(c => Math.hypot(c.x / c.w - v.x, c.y / c.w - v.y) < 16); if (!c) C.push(c = new THREE.Vector4(0, 0, 0, 0)); c.x += v.x; c.y += v.y; c.z += v.z; c.w++; }
    if (!C.length) console.warn('옥상 조명 위치를 찾지 못함'); C.slice(0, 10).forEach((c, i) => U.uG.value[i].set(c.x, c.y, c.z).divideScalar(c.w)); }
  for (const o of parts) {
    let top = o; while (top.parent && top.parent !== glb.scene) top = top.parent; const kind = top.name, g = o.geometry, name = o.material.name, mat = M(name), I = meta.inst[kind]; let mesh;
    if (I) {
      const n = I.n; if (!n) continue; mesh = new THREE.InstancedMesh(g, mat, n); mesh.instanceMatrix.array.set(new Float32Array(bin, I.m, n * 16)); g.setAttribute('iCol', new THREE.InstancedBufferAttribute(new Uint8Array(bin, I.c, n * 4), 4, true)); g.setAttribute('iAo', new THREE.InstancedBufferAttribute(new Uint8Array(bin, I.a, n), 1, true)); mesh.frustumCulled = false;
      if (MOBILE && name === 'leaf') g.setDrawRange(0, Math.floor(g.index.count * .6 / 6) * 6);
    } else mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = !NOSHADOW.has(name) && kind !== 'roads' && kind !== 'person'; mesh.receiveShadow = true; mesh.name = kind + ':' + name; scene.add(mesh);
  }
  // 가로등 빛무리
  const LI = meta.inst.lamp, lm = new Float32Array(bin, LI.m, LI.n * 16), lp = new Float32Array(LI.n * 3), tmp = new THREE.Vector3(), mm = new THREE.Matrix4();
  for (let k = 0; k < LI.n; k++) tmp.set(0, 0, 4.05).applyMatrix4(mm.fromArray(lm, k * 16)).toArray(lp, k * 3);
  const glow = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(lp, 3)), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uN: U.uN, px: { value: 1 } },
    vertexShader: 'uniform float px; varying float f; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; float s = px * 6.5 / -p.z; gl_PointSize = clamp(s, 3., 260.); f = clamp(s / 3., .25, 1.); }',
    fragmentShader: 'uniform float uN; varying float f; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = pow(max(1. - d, 0.), 2.6) * .55 + smoothstep(.16, .05, d); gl_FragColor = vec4(vec3(1., .78, .50) * a * f * uN, 1.); }' })); glow.frustumCulled = false; scene.add(glow);

  // 해(그림자는 한 번만 계산한다)
  const sun = new THREE.DirectionalLight(0xffffff, 1), dir = new THREE.Vector3(...meta.sun), dC = new THREE.Color(1, .976, .885), nC = new THREE.Color(.55, .68, 1); sun.target.position.set(5, 5, 20); sun.position.copy(dir).multiplyScalar(420).add(sun.target.position); sun.castShadow = true;
  const ms = Math.min(renderer.capabilities.maxTextureSize, MOBILE ? 2048 : 8192); sun.shadow.mapSize.set(ms, ms); Object.assign(sun.shadow.camera, { left: -215, right: 215, top: 190, bottom: -190, near: 120, far: 760 }); sun.shadow.bias = -.0004; sun.shadow.normalBias = MOBILE ? .5 : .16; sun.shadow.camera.up.set(0, 0, 1); scene.add(sun, sun.target); renderer.shadowMap.needsUpdate = true;

  // ---------------------------------------------------------------- 조작
  const ctl = new OrbitControls(cam, canvas); Object.assign(ctl, { enableDamping: !CALM, dampingFactor: .07, zoomToCursor: true, minDistance: 18, maxDistance: 640, maxPolarAngle: 1.50, rotateSpeed: .55, zoomSpeed: .9, screenSpacePanning: false }); ctl.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }; ctl.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  let dirty = 3, fly = null, mood = { t: 0, to: 0 }; const box = new THREE.Box3(new THREE.Vector3(-175, -140, 0), new THREE.Vector3(180, 140, 88)), was = new THREE.Vector3();
  const goal = n => { const [p, t] = VIEWS[n], T = new THREE.Vector3(...t), P = new THREE.Vector3(...p).sub(T).multiplyScalar(Math.max(1, Math.min(2.3, Math.pow(1.35 / cam.aspect, .85)))).add(T); return [P, T]; };
  const mark = n => { for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === n); };
  function go(n, now) { const [P, T] = goal(n); mark(n); if (now || CALM) { cam.position.copy(P); ctl.target.copy(T); fly = null; } else fly = { a: cam.position.clone(), b: P, c: ctl.target.clone(), d: T, t: 0 }; dirty = 3; }
  for (const n in VIEWS) { const b = document.createElement('button'); b.textContent = b.dataset.v = n; b.onclick = () => go(n); $('views').append(b); }
  const setMood = n => { mood.to = n; if (CALM) mood.t = n; for (const b of $('mood').children) b.setAttribute('aria-pressed', +b.dataset.n === n); document.body.classList.toggle('night', !!n); dirty = 3; }; $('mood').onclick = e => { const b = e.target.closest('button'); if (b) setMood(+b.dataset.n); };
  ctl.addEventListener('start', () => { fly = null; mark(''); $('hint').classList.add('off'); }); ctl.addEventListener('change', () => { dirty = Math.max(dirty, 2); });
  $('hint').textContent = MOBILE ? '한 손가락으로 돌리고, 두 손가락으로 확대·이동하세요' : '왼쪽 드래그: 회전 · 휠: 확대 · 오른쪽 드래그: 이동'; setTimeout(() => $('hint').classList.add('off'), 9000);

  let ratio = Math.min(devicePixelRatio, MOBILE ? 1.75 : 2);
  const size = () => { renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = cam.aspect < 1 ? 50 : 40; cam.updateProjectionMatrix(); glow.material.uniforms.px.value = innerHeight * ratio; dirty = 3; }; addEventListener('resize', size); size(); go(VIEWS[Q.get('view')] ? Q.get('view') : '전체', true); if (Q.get('night') === '1') { setMood(1); mood.t = 1; }

  // 낮 해의 세기 9.4 = Blender의 해 4.2 + 하늘 사진 속 해 5.2(실측)
  function apply() { const n = U.uN.value = mood.t * mood.t * (3 - 2 * mood.t); sun.color.copy(dC).lerp(nC, n); sun.intensity = 9.4 * (1 - n) + .12 * n; const e = env[n > .5 ? 1 : 0]; for (const m of REFLECT) if (m.envMap !== e) { m.envMap = e; m.needsUpdate = m.needsUpdate || !m.version; } }
  for (const m of REFLECT) m.envMap = env[0];
  let last = performance.now(), slow = 0, cnt = 0;
  function frame(t) {
    requestAnimationFrame(frame); const dt = Math.min((t - last) / 1000, .1); last = t;
    if (fly) { fly.t = Math.min(1, fly.t + dt / 1.8); const k = fly.t < .5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2; cam.position.lerpVectors(fly.a, fly.b, k); cam.position.z += Math.sin(Math.PI * k) * fly.a.distanceTo(fly.b) * .10; ctl.target.lerpVectors(fly.c, fly.d, k); if (fly.t === 1) fly = null; dirty = 3; }
    if (mood.t !== mood.to) { mood.t = Math.max(0, Math.min(1, mood.t + Math.sign(mood.to - mood.t) * dt / 1.6)); if (Math.abs(mood.t - mood.to) < .01) mood.t = mood.to; dirty = 3; }
    ctl.update(); was.copy(ctl.target); box.clampPoint(ctl.target, ctl.target); cam.position.add(was.sub(ctl.target).negate()); cam.position.z = Math.max(cam.position.z, 2.5);
    if (!MOBILE && !CALM) { U.uT.value += dt; dirty = Math.max(dirty, 1); } if (dirty <= 0 || document.hidden) return; dirty--;
    // uF: 멀리서 봐도 단지에는 안개가 끼지 않게 카메라 거리만큼 뒤로 민다
    apply(); const near = nearFor(cam.position, ctl.target); U.uF.value = Math.max(480, cam.position.distanceTo(ctl.target) + 160);
    if (Math.abs(near - cam.near) > near * .1) { cam.near = near; cam.updateProjectionMatrix(); } renderer.render(scene, cam);
    // 느린 기기에서는 해상도를 단계적으로 낮춘다
    cnt++; if (dt > .034) slow++; if (cnt === 45) { if (slow > 25 && ratio > .8) { ratio = Math.max(.8, ratio * .82); size(); } cnt = slow = 0; }
  }
  window.viewer = { nearFor, renderer, scene, cam, ctl, go, setMood, get ratio() { return ratio; } }; // 점검용
  await renderer.compileAsync(scene, cam); requestAnimationFrame(frame); $('load').classList.add('off');
}
function fail(e) { console.error(e); $('still').src = A + 'still.webp'; $('still').hidden = false; for (const k of ['c', 'views', 'mood', 'hint', 'load']) $(k).hidden = true; $('msg').textContent = '이 기기에서는 3D를 표시할 수 없어 조감도 이미지를 보여드립니다.'; $('msg').hidden = false; }
if (Q.has('nogl') || !window.WebGL2RenderingContext) fail('WebGL2 없음'); else start().catch(fail);
