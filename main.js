// Backyard: first-person yard simulation.
// Assets come from geometry.js / textures.js (generated). Everything below is hand-written and safe to edit.
import * as THREE from './three.module.min.js';

const { meta, bin, tex: TEXSRC } = self.YARD;
const $ = id => document.getElementById(id);
const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TOUCH = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const params = new URLSearchParams(location.search);

/* ------------------------------------------------------------------ renderer */
const canvas = $('view');
const R = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false, alpha: false });
R.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders write display-ready colour themselves
R.toneMapping = THREE.NoToneMapping;
R.autoClear = false; R.info.autoReset = true;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(66, 1, .035, 260);
scene.matrixAutoUpdate = false;

/* ------------------------------------------------------------------ constants */
const EL = 36 * Math.PI / 180, AZ = 50 * Math.PI / 180;
const SUN = V3(Math.cos(EL) * Math.sin(AZ), Math.sin(EL), -Math.cos(EL) * Math.cos(AZ));
const YARD = { x0: -5, x1: 5, z0: -5.6, z1: 3.4 };
const PATIO = { x0: -2.5, x1: 2.0, z0: 1.15, z1: 3.4, y: .055 };
const H = (x, z) => .022 * Math.sin(x * .9 + 1.3) * Math.cos(z * .75 + .4) + .012 * Math.sin(x * 2.3 + z * 1.7) + .006 * Math.sin(z * 4.1 - x * 3.3);
const onPatio = (x, z) => x > PATIO.x0 && x < PATIO.x1 && z > PATIO.z0;
const groundY = (x, z) => onPatio(x, z) ? PATIO.y : (x > 3.35 && x < 4.45 && z > 2.3 ? .06 : H(x, z));

/* ------------------------------------------------------------------ textures */
function loadTex(name, o = {}) {
  return new Promise((ok, bad) => {
    const im = new Image();
    im.onload = () => {
      const t = new THREE.Texture(im);
      t.colorSpace = o.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      t.wrapS = o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      t.wrapT = (o.clamp || o.clampT) ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      t.generateMipmaps = !o.nomip; t.minFilter = o.nomip ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
      t.anisotropy = o.aniso ?? 4; t.flipY = !o.noflip; t.needsUpdate = true; ok(t);
    };
    im.onerror = () => bad(new Error('texture ' + name)); im.src = TEXSRC[name];
  });
}
// tileable gradient noise: r = slow gusts, g = medium, b = fine, a = turbulence
const NN = 256, noiseData = new Uint8Array(NN * NN * 4);
{
  let s = 7; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const layer = (f0, oct) => {
    const out = new Float32Array(NN * NN); let amp = 1, tot = 0;
    for (let o = 0; o < oct; o++) {
      const f = f0 << o, g = new Float32Array(f * f * 2);
      for (let i = 0; i < f * f; i++) { const a = rnd() * 6.2832; g[2 * i] = Math.cos(a); g[2 * i + 1] = Math.sin(a); }
      for (let y = 0; y < NN; y++) for (let x = 0; x < NN; x++) {
        const u = x / NN * f, v = y / NN * f, i = u | 0, j = v | 0, a = u - i, b = v - j, q = t => t * t * t * (t * (t * 6 - 15) + 10);
        const d = (p, r) => { const k = 2 * (((j + r) % f) * f + (i + p) % f); return g[k] * (a - p) + g[k + 1] * (b - r); };
        out[y * NN + x] += amp * lerp(lerp(d(0, 0), d(1, 0), q(a)), lerp(d(0, 1), d(1, 1), q(a)), q(b));
      }
      tot += amp; amp *= .5;
    }
    let lo = 9, hi = -9; for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return out.map(v => (v - lo) / (hi - lo));
  };
  const L = [layer(4, 3), layer(8, 3), layer(32, 3), layer(16, 2)];
  for (let i = 0; i < NN * NN; i++) for (let k = 0; k < 4; k++) noiseData[i * 4 + k] = L[k][i] * 255;
}
const noiseAt = (u, v, k) => { u = (u - Math.floor(u)) * NN; v = (v - Math.floor(v)) * NN; const i = u | 0, j = v | 0, a = u - i, b = v - j, g = (x, y) => noiseData[((y & 255) * NN + (x & 255)) * 4 + k] / 255; return lerp(lerp(g(i, j), g(i + 1, j), a), lerp(g(i, j + 1), g(i + 1, j + 1), a), b); };
const tNoise = new THREE.DataTexture(noiseData, NN, NN, THREE.RGBAFormat);
tNoise.wrapS = tNoise.wrapT = THREE.RepeatWrapping; tNoise.magFilter = THREE.LinearFilter; tNoise.minFilter = THREE.LinearMipmapLinearFilter; tNoise.generateMipmaps = true; tNoise.needsUpdate = true;

const T = {};
await Promise.all([
  ['wood', { aniso: 8 }], ['concrete', { aniso: 8 }], ['lawn', { aniso: 8, noflip: true }], ['mulch', { aniso: 8, noflip: true }], ['shingle', {}], ['denim', { linear: true, aniso: 8 }], ['bark', {}],
  ['oakleaf', { clamp: true }], ['ashleaf', { clamp: true }], ['suit', { aniso: 8 }], ['suitn', { linear: true, aniso: 8 }], ['shoes', {}], ['skin', {}], ['hair', {}], ['eye', {}], ['fallen', { clamp: true }],
  ['sky', { clampT: true, nomip: true, noflip: false }], ['glight', { linear: true, clamp: true, nomip: true, noflip: true }], ['mask', { linear: true, clamp: true, nomip: true, noflip: true }],
].map(async ([n, o]) => { T[n] = await loadTex(n, o); }));

/* ------------------------------------------------------------------ trample map: how the lawn is bent right now */
const TN = 256, bendX = new Float32Array(TN * TN), bendZ = new Float32Array(TN * TN), press = new Float32Array(TN * TN), trData = new Uint8Array(TN * TN * 4).fill(128);
for (let i = 0; i < TN * TN; i++) trData[i * 4 + 2] = 0;
const tTr = new THREE.DataTexture(trData, TN, TN, THREE.RGBAFormat); tTr.magFilter = tTr.minFilter = THREE.LinearFilter; tTr.needsUpdate = true;
const GX0 = -5.2, GZ0 = -5.8, GW = 10.4, GD = 9.4;

/* ------------------------------------------------------------------ shared uniforms + GLSL */
const G = {
  uT: { value: 0 }, uSun: { value: SUN }, uSunC: { value: V3(1.06, .885, .655) }, uExpo: { value: 12 }, uWind: { value: new THREE.Vector4(0, 0, 0, 1) },
  tSky: { value: T.sky }, tGL: { value: T.glight }, tMask: { value: T.mask }, tNoise: { value: tNoise }, tTr: { value: tTr },
  tSh: { value: null }, tShB: { value: null }, tCk: { value: null }, uShM: { value: new THREE.Matrix4() }, uShB: { value: new THREE.Matrix4() }, uCkM: { value: new THREE.Matrix4() },
  uFoot: { value: [new THREE.Vector4(9, 9, 9, 0), new THREE.Vector4(9, 9, 9, 0)] }, uHip: { value: V3(0, 1, 0) }, uSunward: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
};
const COMMON = /*glsl*/`
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DShadow;
uniform float uT,uExpo; uniform vec3 uSun,uSunC,cameraPosition; uniform vec4 uWind;
uniform sampler2D tSky,tGL,tMask,tNoise,tTr,tCk; uniform highp sampler2DShadow tSh,tShB;
uniform mat4 uShM,uShB,uCkM; uniform vec4 uFoot[2]; uniform vec3 uHip; uniform float uSunward;
#define PI 3.14159265
#define sat(x) clamp(x,0.,1.)
const float LS=${meta.lightScale.toFixed(3)}, SKYM=${meta.skyMax.toFixed(3)};
vec2 gUV(vec2 p){ return (p-vec2(${GX0.toFixed(2)},${GZ0.toFixed(2)}))/vec2(${GW.toFixed(2)},${GD.toFixed(2)}); }
vec3 unl(vec3 c){ return c*c*LS*vec3(1.42,1.18,.86); } // baked sky and bounce light, white-balanced the way an eye adapts
vec3 groundLight(vec2 p){ return unl(textureLod(tGL,gUV(p),0.).rgb); }
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 skyRad(vec3 d,float lod){ float u=atan(d.x,-d.z)/(2.*PI), v=asin(clamp(d.y,-1.,1.))/(PI*.5); return pow(textureLod(tSky,vec2(u,max(v,.004)),lod).rgb,vec3(1.))*SKYM; }
// wind: travelling gusts, shared by grass, leaves and the dappled light
vec3 windAt(vec2 p){ vec2 q=p-uWind.xy; float a=textureLod(tNoise,q*.055,0.).r, b=textureLod(tNoise,q*.16+vec2(.3,-uT*.012),0.).g; float g=smoothstep(.34,.82,a*.68+b*.38)*uWind.w; return vec3(g,a,b); }
float shStatic(vec3 p){ vec3 q=(uShM*vec4(p,1.)).xyz; if(any(greaterThan(abs(q.xy-.5),vec2(.5)))) return 1.; return textureLod(tSh,vec3(q.xy,min(q.z,.9999)),0.); }
float shBody(vec3 p){ vec3 q=(uShB*vec4(p,1.)).xyz; if(any(greaterThan(abs(q.xy-.5),vec2(.49)))||q.z>.99) return 1.; return textureLod(tShB,q,0.); }
float dapple(vec3 p){ vec2 q=(uCkM*vec4(p,1.)).xy; vec2 w=(vec2(textureLod(tNoise,p.xz*.05+vec2(uT*.010,uT*.006),0.).g,textureLod(tNoise,p.zx*.05+vec2(-uT*.008,uT*.009),0.).g)-.5); float g=.16+uWind.z*.30;
  float a=textureLod(tCk,q+w*.014*g,0.).r, b=textureLod(tCk,q-w.yx*.021*g,0.).g; return a*b; }
#ifdef FRAG
float shStaticSoft(vec3 p){ vec3 q=(uShM*vec4(p,1.)).xyz; if(any(greaterThan(abs(q.xy-.5),vec2(.499)))) return 1.; q.z=min(q.z,.9999); float s=0.; vec2 e=vec2(1.1/2048.); s+=textureLod(tSh,vec3(q.xy+e*vec2(-.9,-.4),q.z),0.); s+=textureLod(tSh,vec3(q.xy+e*vec2(.4,-.9),q.z),0.); s+=textureLod(tSh,vec3(q.xy+e*vec2(.9,.4),q.z),0.); s+=textureLod(tSh,vec3(q.xy+e*vec2(-.4,.9),q.z),0.); return s*.25; }
float shBodySoft(vec3 p,float r){ vec3 q=(uShB*vec4(p,1.)).xyz; if(any(greaterThan(abs(q.xy-.5),vec2(.485)))||q.z>.99) return 1.; float s=0.; vec2 e=vec2(r/1024.); for(int i=0;i<5;i++){ float a=float(i)*2.4+.6; s+=textureLod(tShB,vec3(q.xy+e*vec2(cos(a),sin(a))*sqrt((float(i)+.5)/5.),q.z),0.); } return s*.2; }
// filmic display transform (AgX, compact fit) with a little contrast and warmth
vec3 agx(vec3 c){ const mat3 A=mat3(.842479062,.0423282423,.0423756950,.0784336000,.878468637,.0784336000,.0792237450,.0791661470,.879142974);
  const mat3 B=mat3(1.19687901,-.0528968517,-.0529716355,-.0980208811,1.15190313,-.0980434501,-.0990297450,-.0989611768,1.15107368);
  c=A*max(c,1e-6); c=clamp((log2(c)+12.47393)/(4.026069+12.47393),0.,1.); vec3 x2=c*c,x4=x2*x2; c=15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+.4298*x2+.1191*c-.00232;
  c=pow(max(c,0.),vec3(1.16)); float l=dot(c,vec3(.2126,.7152,.0722)); c=l+(c-l)*1.19; c*=vec3(1.02,1.0,.985); return pow(max(B*c,0.),vec3(2.2)); }
vec3 show(vec3 c,float dist){ float f=1.-exp(-max(dist-5.,0.)*.0034); c=mix(c,vec3(.078,.086,.096)+vec3(.085,.062,.036)*uSunward,f); c=agx(c*uExpo); c=mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c)); return c+(h12(gl_FragCoord.xy)-.5)*.006; }
float ggx(vec3 N,vec3 V,vec3 L,float r,float f0){ vec3 Hh=normalize(V+L); float a=r*r,a2=a*a,nh=sat(dot(N,Hh)),nl=sat(dot(N,L)),nv=sat(dot(N,V))+1e-3,vh=sat(dot(V,Hh)); float d=nh*nh*(a2-1.)+1.; float D=a2/(PI*d*d); float k=a*.5; float G_=1./((nl*(1.-k)+k)*(nv*(1.-k)+k)*4.); float F=f0+(1.-f0)*pow(1.-vh,5.); return min(D*G_*F*nl,30.); }
vec3 bumpN(vec3 N,vec3 P,float h,float k){ vec3 dx=dFdx(P),dy=dFdy(P); vec3 r1=cross(dy,N),r2=cross(N,dx); float det=dot(dx,r1); vec3 g=sign(det)*(dFdx(h)*r1+dFdy(h)*r2); return normalize(abs(det)*N-k*g); }
float footAO(vec3 p){ float a=1.; for(int i=0;i<2;i++){ vec3 d=p-uFoot[i].xyz; float r2=dot(d,d); a*=1.-.62*exp(-r2*32.)*uFoot[i].w; } vec2 b=p.xz-uHip.xz; a*=1.-.22*exp(-dot(b,b)*3.2); return a; }
#endif
`;
const mats = [];
function material(vs, fs, uniforms = {}, o = {}) {
  const defs = Object.entries(o.defines || {}).map(([k, v]) => `#define ${k} ${v === true ? '' : v}\n`).join('');
  const m = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: { ...G, ...uniforms },
    vertexShader: defs + COMMON + 'uniform mat4 modelMatrix,viewMatrix,projectionMatrix;\n' + vs,
    fragmentShader: '#define FRAG\n' + defs + COMMON + 'layout(location=0) out vec4 o;\n' + fs,
    side: o.side ?? THREE.FrontSide, transparent: !!o.transparent, depthWrite: o.depthWrite ?? true, depthTest: o.depthTest ?? true, blending: o.blending ?? (o.transparent ? THREE.NormalBlending : THREE.NoBlending),
    alphaToCoverage: !!o.a2c,
  });
  if (o.blend) Object.assign(m, o.blend);
  mats.push(m); return m;
}

/* ------------------------------------------------------------------ geometry unpacking */
const raw = (() => { const s = atob(bin), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; })();
self.YARD.bin = null;
const MESH = {}; for (const m of meta.mesh) MESH[m.name] = m;
function geom(name, light) {
  const m = MESH[name], g = new THREE.BufferGeometry(), n = m.nv, at = (A, o, k, norm) => new THREE.BufferAttribute(new A(raw, o, n * k), k, norm);
  g.setAttribute('position', at(Int16Array, m.p, 4, true)); g.setAttribute('normal', at(Int8Array, m.n, 4, true)); g.setAttribute('uv', at(Uint16Array, m.uv, 2, true));
  if (light ?? m.l) g.setAttribute('light', at(Uint8Array, light ?? m.l, 4, true));
  if (m.t) g.setAttribute('tint', at(Uint8Array, m.t, 4, true));
  if (m.ao) g.setAttribute('ao', at(Uint8Array, m.ao, 4, true));
  if (m.si) { g.setAttribute('si', new THREE.BufferAttribute(new Uint8Array(raw, m.si, n * 4), 4, false)); g.attributes.si.gpuType = THREE.IntType; g.setAttribute('sw', at(Uint8Array, m.sw, 4, true)); }
  g.setIndex(new THREE.BufferAttribute(m.w === 2 ? new Uint16Array(raw, m.i, m.ni) : new Uint32Array(raw, m.i, m.ni), 1));
  g.boundingSphere = new THREE.Sphere(V3(), 1.75); return g;
}
const decode = m => ({ uC: { value: V3(...m.c) }, uS: { value: V3(...m.s) }, uU0: { value: new THREE.Vector2(...m.u0) }, uU1: { value: new THREE.Vector2(...m.u1) } });
const VIN = /*glsl*/`in vec4 position; in vec4 normal; in vec2 uv; uniform vec3 uC,uS; uniform vec2 uU0,uU1;`;

/* ------------------------------------------------------------------ static world */
const V_STATIC = /*glsl*/`${VIN} in vec4 light,tint; out vec3 vP,vN,vL,vC; out vec2 vU; out float vS;
void main(){ vec3 p=uC+uS*position.xyz; vP=p; vN=normal.xyz; vL=unl(light.rgb); vS=light.a; vC=tint.rgb*tint.rgb; vU=uU0+uU1*uv; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const F_STATIC = /*glsl*/`in vec3 vP,vN,vL,vC; in vec2 vU; in float vS; uniform sampler2D tMap; uniform float uRough,uF0;
void main(){ vec3 Vv=cameraPosition-vP; float dist=length(Vv); vec3 V=Vv/dist, N=normalize(vN); vec3 alb=vC; float rough=uRough, ao=1.; float near=1.-smoothstep(1.5,7.,dist);
#if KIND==0 /* cedar */
  vec3 t=texture(tMap,vU).rgb; float h=dot(t,vec3(.33)); alb*=t*1.02; float fine=texture(tNoise,vU*vec2(180.,9.)).b; alb*=.93+.14*fine; N=bumpN(N,vP,h*.0034+fine*.0005*near,1.1); rough=.82-.12*h;
#elif KIND==1 /* concrete */
  vec3 t=texture(tMap,vU).rgb; float n=texture(tNoise,vU*23.).b, n2=texture(tNoise,vU*.6).g; alb*=t*(.9+.2*n)*(.88+.24*n2); N=bumpN(N,vP,dot(t,vec3(.33))*.004+n*.0007*near,1.); rough=.85;
#elif KIND==2 /* vinyl siding */
  float g1=texture(tNoise,vU*vec2(1.1,38.)).b, g2=texture(tNoise,vU*.35).g; alb*=.93+.09*g2; alb*=1.-.10*smoothstep(1.,.15,vP.y)*texture(tNoise,vU*vec2(2.,.7)).r; N=bumpN(N,vP,g1*.0009,near);
#elif KIND==3 /* shingles */
  alb*=texture(tMap,vU).rgb*.95; rough=.9;
#elif KIND==4 /* stained chair slats */
  vec3 t=texture(tMap,vU).rgb; float h=dot(t,vec3(.33)); alb*=pow(t/.42,vec3(1.35)); N=bumpN(N,vP,h*.0022,1.); rough=.5+.12*h;
#elif KIND==5 /* football */
  float v=vU.y,u=vU.x; float peb=texture(tNoise,vec2(u*9.,v*7.)).b; alb=vec3(.105,.036,.017)*(.75+.5*texture(tNoise,vU*vec2(3.,2.)).g); float seam=min(abs(fract(u*4.+.5)-.5),1.)/4.; alb*=mix(.45,1.,smoothstep(.0,.006,seam)); float st=smoothstep(.0,.006,.024-abs(abs(v-.5)-.29)); alb=mix(alb,vec3(.55,.53,.48),st*.9);
  float lc=smoothstep(.0,.003,.009-abs(u-.5))*step(abs(v-.5),.17); float cr=smoothstep(0.,.004,.0065-abs(fract((v-.33)/.34*8.)-.5)*.34/8.)*step(abs(u-.5),.032)*step(abs(v-.5),.165); alb=mix(alb,vec3(.6,.58,.52),max(lc,cr)); N=bumpN(N,vP,peb*.0012,1.); rough=.5;
#elif KIND==6 /* plain surfaces */
  float g=texture(tNoise,vP.xy*3.+vP.z*2.).b; rough*=.85+.3*g;
#endif
  float sun=vS;
#ifndef BAKEDSUN
  vec3 sp=vP+N*.012; float nd=dot(N,uSun); sun=nd>0.?shStaticSoft(sp)*dapple(vP)*shBodySoft(sp,2.):0.;
#endif
  float nl=sat(dot(N,uSun)); vec3 E=uSunC*nl*sun; ao*=mix(1.,footAO(vP),step(vP.y,.3));
  vec3 amb=vL*1.12*ao*(1.+.18*dot(N-normalize(vN),vec3(0,1,0)));
  vec3 c=alb/PI*(E+amb); c+=uSunC*sun*ggx(N,V,uSun,rough,uF0);
  vec3 r=reflect(-V,N); float fr=uF0+(1.-uF0)*pow(1.-sat(dot(N,V)),5.)*(1.-rough*.75); vec3 env=mix(vL*.24,skyRad(vec3(r.x,abs(r.y),r.z),0.),(1.-rough)*smoothstep(-.05,.35,r.y)); c+=env*fr*sat(dot(vL,vec3(5.)));
  o=vec4(show(c,dist),1.); }`;
const add = (g, m, order = 0, sc = scene) => { const x = new THREE.Mesh(g, m); x.matrixAutoUpdate = false; x.renderOrder = order; sc.add(x); return x; };
const KINDS = { wood: [0, 'wood', .8, .035], stain: [4, 'wood', .5, .045], concrete: [1, 'concrete', .85, .035], siding: [2, null, .55, .04], farwall: [2, null, .6, .04, 1], shingle: [3, 'shingle', .9, .03, 1], paint: [6, null, .42, .045], metal: [6, null, .45, .3], rubber: [6, null, .5, .04], ceramic: [6, null, .22, .05], enamel: [6, null, .16, .05], ball: [5, null, .5, .04] };
const staticGeo = {};
for (const [n, [kind, map, rough, f0, baked]] of Object.entries(KINDS)) {
  const g = staticGeo[n] = geom(n); const d = { KIND: kind }; if (baked) d.BAKEDSUN = true;
  const x = add(g, material(V_STATIC, F_STATIC, { ...decode(MESH[n]), tMap: { value: map ? T[map] : tNoise }, uRough: { value: rough }, uF0: { value: f0 } }, { defines: d, side: n === 'paint' || n === 'shingle' ? THREE.DoubleSide : THREE.FrontSide }), n === 'wood' ? 3 : 2); x.frustumCulled = false;
}

/* ground: soil and thatch under the blades, mulch beds */
const F_GROUND = /*glsl*/`in vec3 vP,vN,vL,vC; in vec2 vU; in float vS; uniform sampler2D tLawn,tMulch;
void main(){ vec3 Vv=cameraPosition-vP; float dist=length(Vv); vec3 V=Vv/dist,N=normalize(vN); vec2 p=vP.xz; vec3 m=texture(tMask,gUV(p)).rgb; vec4 nz=texture(tNoise,p*.21);
  vec3 lawn=texture(tLawn,p*.78).rgb; vec3 l2=texture(tLawn,p.yx*.43+.37).rgb; lawn=mix(lawn,l2,.35)*(.78+.45*nz.g); float under=mix(.62,1.,smoothstep(1.5,7.,dist)); 
  vec3 soil=vec3(.085,.062,.042)*(.6+.8*texture(tNoise,p*3.).b); vec3 a=mix(soil,lawn*under,smoothstep(.1,.7,m.r+.25*(nz.b-.5)));
  vec3 mu=texture(tMulch,p*1.35).rgb; float hm=dot(mu,vec3(1.)); float k=smoothstep(.35,.62,m.g+hm*.35-.1); a=mix(a,mu*1.15,k); N=bumpN(N,vP,mix(dot(lawn,vec3(1.))*.012,hm*.035,k),1.-smoothstep(3.,9.,dist));
  vec3 sp=vP+vec3(0,.02,0); float sun=shStaticSoft(sp)*dapple(vP)*shBodySoft(sp,2.5); float self=mix(mix(.42,.8,smoothstep(2.,8.,dist)),1.,k); vec3 E=uSunC*sat(dot(N,uSun))*sun*self+groundLight(p)*mix(.8,1.35,k)*footAO(vP); o=vec4(show(a/PI*E,dist),1.); }`;
{ const x = add(geom('ground'), material(V_STATIC.replace('in vec4 light,tint;', 'in vec4 light,tint;'), F_GROUND, { ...decode(MESH.ground), tLawn: { value: T.lawn }, tMulch: { value: T.mulch } }), 6); x.frustumCulled = false; }
{ const x = add(geom('outside'), material(V_STATIC, /*glsl*/`in vec3 vP,vN,vL,vC; in vec2 vU; in float vS; uniform sampler2D tLawn; void main(){ float d=distance(cameraPosition,vP); vec3 a=texture(tLawn,vP.xz*.5).rgb*(.8+.5*texture(tNoise,vP.xz*.03).g); o=vec4(show(a/PI*(uSunC*uSun.y*vS+vL),d),1.); }`, { ...decode(MESH.outside), tLawn: { value: T.lawn } }), 7); x.frustumCulled = false; }

/* glass: traced reflection of the yard over a dim room */
const GLSL_REFL = /*glsl*/`uniform sampler2D tWood,tLawn;
vec3 yardRefl(vec3 p,vec3 r){ float tx=((r.x>0.?5.:-5.)-p.x)/r.x, tz=r.z<0.?(-5.6-p.z)/r.z:1e5; float t=min(tx,tz); vec3 h=p+r*t; if(r.y<0.){ float tg=-p.y/r.y; if(tg<t){ vec3 g=p+r*tg; vec3 a=onP(g.xz)>.5?vec3(.33,.32,.29):texture(tLawn,g.xz*.78).rgb*.9; return a/PI*(uSunC*uSun.y*shStatic(g+vec3(0,.03,0))*dapple(g)*shBody(g+vec3(0,.03,0))+groundLight(g.xz)); } }
  if(h.y<1.86){ float s=tx<tz?h.z:h.x; vec3 a=texture(tWood,vec2(fract(s/2.05),h.y/1.95)).rgb*.62; float su=(tx<tz&&r.x<0.)?uSun.x*shStatic(h+vec3(.05,0,0))*dapple(h):0.; float gap=smoothstep(.0,.03,abs(fract(s/.1465)-.5)*2.-.0); return a/PI*(uSunC*su+groundLight(clamp(h.xz,vec2(-4.7,-5.2),vec2(4.7,3.)))*1.7)*mix(.4,1.,gap); }
  float az=atan(r.x,-r.z); vec2 q=vec2(az*1.1,r.y*1.6); float n1=texture(tNoise,q*.45+.2).g,n2=texture(tNoise,q*1.7).b,n3=texture(tNoise,q*5.).b; float top=.30+.22*texture(tNoise,vec2(az*.4,.2)).g; float tr=smoothstep(.05,-.05,r.y-top+.10*(n2-.5)+.09*(n3-.5)); tr*=1.-.55*smoothstep(.62,.8,n2*.5+n3*.5)*smoothstep(.1,.35,r.y); vec3 leaf=mix(vec3(.004,.007,.003),vec3(.036,.052,.016),smoothstep(.25,.75,n1*.45+n2*.3+n3*.35)); return mix(skyRad(normalize(r),0.),leaf,tr); }`;
const ONP = `float onP(vec2 p){ return step(-2.5,p.x)*step(p.x,2.)*step(1.15,p.y); }\n`;
add(geom('glass'), material(V_STATIC, ONP + GLSL_REFL + /*glsl*/`in vec3 vP,vN,vL,vC; in vec2 vU; in float vS; void main(){ vec3 Vv=cameraPosition-vP; float dist=length(Vv); vec3 V=Vv/dist,N=normalize(vN); vec3 c;
  if(vP.z>3.&&vP.z<4.){ vec2 w=texture(tNoise,vP.xy*.35).rg-.5; N=normalize(N+vec3(w*.012,0.)); vec3 r=reflect(-V,N); vec3 d=-V; // room behind
    float tz=(6.8-vP.z)/max(d.z,1e-3), tx=((d.x>0.?4.5:-3.2)-vP.x)/d.x, ty=((d.y>0.?2.45:.12)-vP.y)/d.y; float t=min(tz,min(tx,ty)); vec3 h=vP+d*t; float fall=exp(-(h.z-3.4)*.55); vec3 room=t==ty&&d.y<0.?vec3(.045,.032,.022)*(.7+.6*texture(tNoise,h.xz*vec2(.4,3.)).b):vec3(.05,.047,.042); room*=.10*(.25+1.5*fall);
    vec2 cu=vP.xy+d.xy/max(d.z,.2)*.16; float inD=step(vP.x,.6); float cz=inD*smoothstep(-.86,-.90,cu.x)+(1.-inD)*max(smoothstep(2.86,2.82,cu.x),smoothstep(3.44,3.48,cu.x)); float f=.5+.5*sin(cu.x*74.+sin(cu.y*1.3)*.8); vec3 drape=vec3(.44,.42,.38)*(.35+.65*f)*(vL*.75+.004)/PI*1.5; room=mix(room,drape,cz);
    float F=.045+.955*pow(1.-sat(dot(N,V)),5.); F=min(1.,F*2.7); c=room*(1.-F)+yardRefl(vP,r)*F; c+=uSunC*shStatic(vP-vec3(0,0,.05))*dapple(vP)*ggx(N,V,uSun,.05,.05)*.2; }
  else { vec3 r=reflect(-V,N); c=mix(vec3(.006),skyRad(vec3(r.x,abs(r.y)+.1,r.z),0.),.18+.6*pow(1.-sat(dot(N,V)),4.)); }
  o=vec4(show(c,dist),1.); }`, { ...decode(MESH.glass), tWood: { value: T.wood }, tLawn: { value: T.lawn } }, { side: THREE.DoubleSide, depthWrite: false }), 21).frustumCulled = false; // after the sky, so the reflected body can be laid over it

/* ------------------------------------------------------------------ trees */
const V_TREE = /*glsl*/`${VIN} in vec4 light; uniform vec4 uTr; uniform vec2 uRot; out vec3 vP,vN,vL; out vec2 vU; out float vS,vR;
void main(){ vec3 q=(uC+uS*position.xyz)*uTr.w; vec3 p=vec3(uRot.x*q.x+uRot.y*q.z,q.y,-uRot.y*q.x+uRot.x*q.z)+uTr.xyz; vec3 n=normal.xyz; vN=normalize(vec3(uRot.x*n.x+uRot.y*n.z,n.y,-uRot.y*n.x+uRot.x*n.z)); vU=uU0+uU1*uv; vL=unl(light.rgb); vS=light.a; vR=length(q.xz);
  float w=windAt(p.xz*.6).x, flex=smoothstep(.2,1.,q.y/6.)*(.2+length(q.xz)*.2), ph=uTr.x*3.+uTr.z; vec2 sway=(vec2(.83,.36)*(w*.022+(.004+.010*w)*sin(uT*.62+ph+p.y*.35))+vec2(-.36,.83)*(.003+.006*w)*sin(uT*.47+ph*1.7+p.x*.3))*flex;
#ifdef LEAF
  float id=float(gl_VertexID/8), a1=fract(id*.7548777)*6.2832, a2=fract(id*.5698403)*6.2832; float k=vU.y*(.0016+.0050*w)*SW; sway+=vec2(sin(uT*1.35+a1),cos(uT*1.12+a2))*k; p.y+=sin(uT*1.55+a2)*k*.8; // whole twig cards move together
#endif
  p.xz+=sway; p.y-=dot(sway,sway)*.15; vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const F_LEAF = /*glsl*/`in vec3 vP,vN,vL; in vec2 vU; in float vS,vR; uniform sampler2D tMap; uniform vec3 uTint;
void main(){ vec4 t=texture(tMap,vU); vec2 dx=dFdx(vU)*1024.,dy=dFdy(vU)*1024.; float lod=max(0.,.5*log2(max(dot(dx,dx),dot(dy,dy)))); float a=t.a*(1.+lod*.22); a=(a-.36)/max(fwidth(a)*.7,.0001)+.5; vec3 fn=normalize(cross(dFdx(vP),dFdy(vP))); a*=smoothstep(.05,.24,abs(dot(fn,normalize(cameraPosition-vP)))); if(a<.04) discard;
  vec3 Vv=cameraPosition-vP; float dist=length(Vv); vec3 V=Vv/dist,N=normalize(vN); if(dot(fn,V)<0.) fn=-fn; vec3 alb=t.rgb*uTint; vec3 n=normalize(mix(N,fn,.45));
  float nl=dot(n,uSun); float fr=sat(nl*.75+.25), back=pow(sat(dot(-V,uSun)),3.); float sun=vS; alb=mix(vec3(dot(alb,vec3(.3,.6,.1))),alb,.94)*vec3(.92,.86,.80); vec3 tr=alb*vec3(1.28,1.22,.42); vec3 c=alb/PI*(uSunC*fr*sun*.62+vL*1.15)+tr/PI*uSunC*sun*(.22+1.35*back)*.46+tr/PI*vL*.35;
  c+=uSunC*sun*ggx(n,V,uSun,.42,.04)*.22; o=vec4(show(c,dist),sat(a)); }`;
const F_BARK = /*glsl*/`in vec3 vP,vN,vL; in vec2 vU; in float vS,vR; uniform sampler2D tMap; void main(){ vec3 Vv=cameraPosition-vP; float dist=length(Vv); vec3 V=Vv/dist,N=normalize(vN); vec3 t=texture(tMap,vec2(vU.x,vP.y*BV)).rgb; float h=dot(t,vec3(.33)); vec3 alb=t*vec3(.92,.88,.82); N=bumpN(N,vP,h*.03,1.);
  float s=vS;
#ifdef NEARTREE
  s=mix(vS,shStaticSoft(vP+N*.03)*dapple(vP)*shBodySoft(vP+N*.02,2.),smoothstep(2.6,1.6,vP.y));
#endif
  o=vec4(show(alb/PI*(uSunC*sat(dot(N,uSun))*s+vL*(.75+.25*h*4.)),dist),1.); }`;
const nearTree = meta.trees[0];
function tree(t, i, o = {}) {
  const un = { uTr: { value: new THREE.Vector4(t.x, t.y, t.z, t.s) }, uRot: { value: new THREE.Vector2(Math.cos(t.r), Math.sin(t.r)) } };
  const lk = 'leaf_' + t.kind, bk = 'branch_' + t.kind, near = i === 0, bush = t.kind === 'bush', map = MESH[lk].mat;
  const R0 = V3(t.x, t.y, t.z), sph = (n) => { const m = MESH[n], c = V3(...m.c).multiplyScalar(t.s), r = V3(...m.s).length() * t.s; return new THREE.Sphere(R0.clone().add(V3(0, c.y, 0)), r + Math.hypot(c.x, c.z) + .4); };
  const lg = geom(lk, t.ll), bg = geom(bk, t.lb); lg.boundingSphere = sph(lk); bg.boundingSphere = sph(bk);
  const tint = bush ? V3(.72, .82, .8) : t.kind === 'yard' ? V3(.92, 1, .9) : V3(...(o.tint || [.68, .74, .66]));
  const lm = material(V_TREE, F_LEAF, { ...decode(MESH[lk]), ...un, tMap: { value: T[map] }, uTint: { value: tint } }, { side: THREE.DoubleSide, a2c: true, defines: { LEAF: true, SW: bush ? '0.35' : '1.0' } });
  const bm = material(V_TREE, F_BARK, { ...decode(MESH[bk]), ...un, tMap: { value: T.bark } }, { defines: near ? { NEARTREE: true, BV: '1.05' } : { BV: '.6' } });
  if (o.part) lg.setDrawRange(0, Math.floor(lg.index.count * o.part / 6) * 6);
  add(bg, bm, 5); add(lg, lm, 5); return { lg, bg, un, lk, bk };
}
const treeObjs = meta.trees.map((t, i) => tree(t, i));
// far tree line, reusing two of the baked trees
{
  let s = 11; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; const src = [1, 2, 3, 5, 6];
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2 + rnd() * .2, d = 21 + rnd() * 17; const x = Math.sin(a) * d, z = -Math.cos(a) * d - 1; if (z > 12) continue;
    const da = Math.abs(((a - AZ + Math.PI) % (2 * Math.PI)) - Math.PI), b = meta.trees[src[i % 5]], sc = b.s * (da < .5 ? .8 : 1.05 + rnd() * .35);
    tree({ ...b, x, z, y: -.1, s: sc, r: b.r + (rnd() - .5) * .5 }, 100 + i, { part: .5, tint: [.50 + rnd() * .18, .60 + rnd() * .12, .46 + rnd() * .16] });
  }
}

/* ------------------------------------------------------------------ sky */
const triG = new THREE.BufferGeometry(); triG.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); triG.boundingSphere = new THREE.Sphere(V3(), 1e9);
add(triG, material(`in vec3 position; uniform mat4 uInv; out vec3 vD; void main(){ vec4 a=uInv*vec4(position.xy,1.,1.); vD=a.xyz/a.w-cameraPosition; gl_Position=vec4(position.xy,.99999,1.); }`,
  `in vec3 vD; void main(){ vec3 d=normalize(vD); vec3 c=skyRad(d,0.); float lu=dot(c,vec3(.3,.5,.2)); c=mix(vec3(lu)*vec3(.955,.995,1.05),c,1.25)*1.62; float m=dot(d,uSun); float a=acos(clamp(m,-1.,1.)); c+=vec3(1.,.9,.74)*(.10*exp(-a*7.)+.75*exp(-a*30.)); c+=vec3(1.,.93,.8)*60.*smoothstep(.0088,.0066,a); o=vec4(show(c,0.),1.); }`, { uInv: { value: new THREE.Matrix4() } }), 20).frustumCulled = false;
const skyMat = mats[mats.length - 1];

/* ------------------------------------------------------------------ grass: real blades */
const BL = 4096, TILE = 1;
const grassG = [6, 4, 2].map(seg => {
  const g = new THREE.InstancedBufferGeometry(), p = [], ix = [];
  for (let i = 0; i <= seg; i++) p.push(-1, i / seg, 0, 1, i / seg, 0);
  for (let i = 0; i < seg; i++) { const k = i * 2; ix.push(k, k + 1, k + 3, k, k + 3, k + 2); }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3)); g.setIndex(ix); return g;
});
const bladeA = new Float32Array(BL * 4), bladeB = new Float32Array(BL * 4);
{ // blue-noise-ish order: best-candidate so that any prefix is evenly spread
  let s = 3; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; const g = 64, cell = Array.from({ length: g * g }, () => []);
  for (let i = 0; i < BL; i++) {
    let bx = 0, bz = 0, bd = -1; const tries = i < 1500 ? 5 : 3, rad = Math.min(8, Math.ceil(g * .7 / Math.sqrt(i + 1)));
    for (let k = 0; k < tries; k++) {
      const x = rnd(), z = rnd(), cx = x * g | 0, cz = z * g | 0; let d = 9;
      for (let a = -rad; a <= rad; a++) for (let b = -rad; b <= rad; b++) for (const q of cell[((cz + b + g) % g) * g + (cx + a + g) % g]) { let dx = Math.abs(q[0] - x), dz = Math.abs(q[1] - z); dx = Math.min(dx, 1 - dx); dz = Math.min(dz, 1 - dz); d = Math.min(d, dx * dx + dz * dz); }
      if (d > bd) { bd = d; bx = x; bz = z; }
    }
    cell[(bz * g | 0) * g + (bx * g | 0)].push([bx, bz]);
    bladeA.set([bx, bz, (i + .5) / BL, rnd()], i * 4); bladeB.set([rnd(), rnd(), rnd(), rnd()], i * 4);
  }
}
const iA = new THREE.InstancedBufferAttribute(bladeA, 4), iB = new THREE.InstancedBufferAttribute(bladeB, 4);
const uDens = { value: new THREE.Vector4(1.7, 1.25, 1, 0) }, uCamR = { value: V3(1, 0, 0) }, uPxl = { value: .001 };
const V_GRASS = /*glsl*/`in vec3 position; in vec4 aA,aB; uniform vec4 uDens; uniform vec3 uCamR; uniform float uPxl; out vec3 vP,vN,vE,vAlb; out vec4 vX;
float dens(float d){ return min(1.,pow(uDens.x/max(d,.01),uDens.y))*uDens.z; }
void main(){ vec2 org=modelMatrix[3].xz; float hs=h12(org*1.37+3.1); float hq=floor(hs*4.); vec2 f=aA.xy; if(hq>=2.) f=f.yx; f=fract(f+vec2(hs*7.3,hs*3.9)); vec2 xz=org+f; vec4 rn=fract(aB+hs*vec4(3.7,9.1,5.3,1.9));
  vec3 mk=textureLod(tMask,gUV(xz),0.).rgb; float y0=.022*sin(xz.x*.9+1.3)*cos(xz.y*.75+.4)+.012*sin(xz.x*2.3+xz.y*1.7)+.006*sin(xz.y*4.1-xz.x*3.3);
  vec3 root=vec3(xz.x,y0-.004,xz.y); float dist=distance(cameraPosition,root); float dn=dens(dist); float keep=smoothstep(0.,.12,(dn-aA.z)/max(dn,.02)+.02); 
  if(keep*mk.r<.05){ gl_Position=vec4(2.,2.,2.,1.); vX=vec4(0); vP=vN=vE=vAlb=vec3(0); return; }
  vec4 nz=textureLod(tNoise,xz*.13,0.), nf=textureLod(tNoise,xz*.71+.4,0.);
  float cut=step(.38,rn.x); float hgt=mix(mix(.050,.088,rn.y),mix(.074,.090,rn.y),cut)*(.80+.42*nz.g)*(mk.b*2.); hgt*=mix(.9,1.,mk.r)*keep; float dry=step(.93,rn.z); hgt*=1.-.35*dry;
  // resting lean + mower stripes + footsteps, as one bend vector (radians). no wind: the fence shelters the lawn
  float ya=rn.w*2.*PI; vec2 bend=vec2(cos(ya),sin(ya))*(.12+.85*rn.x*rn.x+.55*dry); float stripe=sign(sin((xz.x+.18)*PI/.56)); bend+=vec2(0.,stripe*.20); bend+=(nf.rg-.5)*1.1;
  vec4 tr=textureLod(tTr,gUV(xz),0.); vec2 tb=(tr.rg-.50196)*2.; float tl=length(tb); bend=mix(bend,bend*.35,sat(tl*1.4))+tb*2.3; hgt*=1.-.66*tr.b;
  float th=clamp(length(bend),.001,1.75); vec2 bd=bend/max(length(bend),.001);
  float t=position.y; float a=th*t; float hx=hgt*(1.-cos(a))/th, hy=hgt*sin(a)/th; vec3 D=vec3(bd.x,0.,bd.y); vec3 P=root+D*hx+vec3(0,hy+.0015,0); vec3 Tn=D*sin(a)+vec3(0,cos(a),0);
  float fa=(rn.z*2.-1.)*1.25; vec3 S0=vec3(-bd.y,0.,bd.x); vec3 S=normalize(S0*cos(fa)+cross(Tn,S0)*sin(fa)); vec3 N=normalize(cross(S,Tn));
  vec3 V=normalize(cameraPosition-P); float edge=1.-abs(dot(N,V)); S=normalize(S+uCamR*sign(dot(S,uCamR)+1e-4)*edge*edge*.7);
  float wid=mix(.0017,.0027,rn.w)*pow(dn/uDens.z,-.62)/sqrt(uDens.z); wid=max(wid,dist*uPxl*.42); float prof=mix(1.-pow(t,2.6)*.94,(1.-.28*t)*(t>.99?.72:1.),cut); prof*=.72+.28*smoothstep(0.,.25,t);
  P+=S*position.x*wid*prof; vP=P; vN=normalize(N+S*position.x*.55);
  // light arriving at this blade
  vec3 base=root+vec3(0,.045,0); float sun=shStatic(P+vec3(0,.012,0))*dapple(base)*shBody(P+uSun*.03); float dl=t*.75+.25*sat(hy/.08); float cl=.72+.5*nf.b;
  float self=mix(.10,1.,smoothstep(.02,.86,dl))*cl; vE=uSunC*sun*self; vX=vec4(t,mix(.24,1.05,pow(sat(dl),.85))*(.8+.35*nf.b),stripe,rn.y);
  vec3 g1=vec3(.047,.105,.021), g2=vec3(.086,.142,.030), g3=vec3(.034,.082,.027); vec3 alb=mix(mix(g3,g1,smoothstep(.25,.6,nz.r)),g2,sat(rn.z*.75+(nz.b-.5)*.9)); alb*=.84+.36*rn.w; vec3 tip=mix(alb*1.30,vec3(.20,.19,.075),cut*.28*smoothstep(.93,1.,t)); alb=mix(mix(vec3(.105,.115,.045),alb,smoothstep(0.,.42,t)),tip,t*t); vAlb=mix(alb,mix(vec3(.27,.21,.10),vec3(.17,.12,.06),rn.w),dry);
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.); }`;
const F_GRASS = /*glsl*/`in vec3 vP,vN,vE,vAlb; in vec4 vX;
void main(){ vec3 Vv=cameraPosition-vP; float dist=length(Vv); vec3 V=Vv/dist; vec3 N=normalize(vN); if(dot(N,V)<0.) N=-N; float far=smoothstep(2.,9.,dist); vec3 Nd=normalize(mix(N,vec3(0,1,0),.18+.42*far));
  float nl=dot(Nd,uSun); float fr=max(nl,0.), bk=max(-dot(N,uSun),0.); float vs=pow(sat(dot(-V,uSun)),2.); vec3 tc=vAlb*vec3(1.30,1.32,.48);
  vec3 c=vAlb*fr*vE*1.12; c+=tc*vE*(bk*.85+vs*.55*(.35+.65*vX.x)+.10); 
  float ao=vX.y; float f0=1.; for(int i=0;i<2;i++){ vec3 d=vP-uFoot[i].xyz; f0*=1.-.55*exp(-dot(d,d)*36.)*uFoot[i].w; } vec3 amb=groundLight(vP.xz)*ao*f0*1.75; c+=vAlb*amb*(.9+.2*Nd.y)+tc*amb*.22;
  c/=PI; float sp=ggx(N,V,uSun,.40,.045); c+=vE*sp*.27*smoothstep(.25,.9,vX.x); vec3 r=reflect(-V,N); float F=.03+.28*pow(1.-sat(dot(N,V)),5.); c+=amb/PI*F*.8*vX.x;
  o=vec4(show(c,dist),1.); }`;
const grassM = material(V_GRASS, F_GRASS, { uDens, uCamR, uPxl }, { side: THREE.DoubleSide });
const tiles = [];
for (let z = 0; z < 9; z++) for (let x = 0; x < 10; x++) {
  const ox = -5 + x, oz = -5.6 + z; if (ox >= -2.5 && ox + 1 <= 2 && oz >= 1.15) continue;
  const gs = grassG.map(b => { const g = new THREE.InstancedBufferGeometry(); g.index = b.index; g.setAttribute('position', b.attributes.position); g.setAttribute('aA', iA); g.setAttribute('aB', iB); g.boundingSphere = new THREE.Sphere(V3(.5, .05, .5), .8); g.instanceCount = 1; return g; });
  const m = add(gs[0], grassM, 1); m.matrix.setPosition(ox, 0, oz); m.matrixWorld.copy(m.matrix); m.matrixWorldAutoUpdate = false; tiles.push({ m, gs, cx: ox + .5, cz: oz + .5, d: 0 });
}
const Q = { density: TOUCH ? .72 : 1, pr: 1, maxPr: 1 };
function updateGrass() {
  uDens.value.set(1.7, 1.25, Q.density, 0); let n = 0;
  for (const t of tiles) {
    const dx = Math.max(Math.abs(cam.position.x - t.cx) - .5, 0), dz = Math.max(Math.abs(cam.position.z - t.cz) - .5, 0), d = Math.hypot(dx, dz, cam.position.y - .05);
    const k = Math.min(1, Math.pow(1.7 / Math.max(d, .01), 1.25)) * Q.density, l = d < 2.1 ? 0 : d < 4.2 ? 1 : 2; t.m.geometry = t.gs[l]; t.gs[l].instanceCount = Math.max(1, Math.ceil(k * BL)); n += t.gs[l].instanceCount;
  }
  return n;
}

/* fallen leaves resting on top of the lawn */
{
  let s = 5; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; const P = [], U = [], C = [], I = []; const N = 4;
  for (let i = 0; i < 52; i++) {
    let x, z; do { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 3.6; x = 1.6 + Math.cos(a) * r; z = -1.8 + Math.sin(a) * r * .95; } while (x > 4.8 || z < -5.3);
    const pat = onPatio(x, z); if (pat && rnd() < .6) continue; const y = pat ? .062 : H(x, z) + .062 + rnd() * .02, sz = .022 + rnd() * .018, ya = rnd() * 6.28, tx = (rnd() - .5) * (pat ? .2 : .9), tz = (rnd() - .5) * (pat ? .2 : .9), cu = .25 + rnd() * .6, b = P.length / 3; const br = .20 + rnd() * .34, col = [br, br * (.74 + rnd() * .32), br * (1 + rnd() * .6)];
    for (let j = 0; j <= N; j++) for (let k = 0; k <= N; k++) { const u = k / N * 2 - 1, v = j / N * 2 - 1, a = u * sz, c = v * sz * 1.1; const h = y + (u * u * cu * .45 + v * v * cu * .25) * sz + a * tx + c * tz; P.push(x + Math.cos(ya) * a - Math.sin(ya) * c, h, z + Math.sin(ya) * a + Math.cos(ya) * c); U.push(k / N, j / N); C.push(...col); }
    for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) { const q = b + j * (N + 1) + k; I.push(q, q + 1, q + N + 2, q, q + N + 2, q + N + 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2)); g.setAttribute('col', new THREE.BufferAttribute(new Float32Array(C), 3)); g.setIndex(I); g.boundingSphere = new THREE.Sphere(V3(1.6, 0, -1.8), 5);
  add(g, material(`in vec3 position,col; in vec2 uv; out vec3 vP,vC; out vec2 vU; void main(){ vP=position; vU=uv; vC=col; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    /*glsl*/`in vec3 vP,vC; in vec2 vU; uniform sampler2D tMap; void main(){ vec4 t=texture(tMap,vU); float a=(t.a-.45)/max(fwidth(t.a),1e-4)+.5; if(a<.05) discard; vec3 V=cameraPosition-vP; float d=length(V); V/=d; vec3 N=normalize(cross(dFdx(vP),dFdy(vP))); if(dot(N,V)<0.) N=-N; vec3 alb=t.rgb*vC; float s=shStaticSoft(vP+vec3(0,.01,0))*dapple(vP)*shBodySoft(vP+vec3(0,.01,0),2.); float nl=dot(N,uSun); vec3 c=alb/PI*(uSunC*s*(max(nl,0.)+max(-nl,0.)*.5)+groundLight(vP.xz)); c+=uSunC*s*ggx(N,V,uSun,.45,.04)*.6; o=vec4(show(c,d),sat(a)); }`, { tMap: { value: T.fallen } }, { side: THREE.DoubleSide, a2c: true }), 5);
}

/* ------------------------------------------------------------------ shadow maps */
const lightView = new THREE.Matrix4(), bias = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
function lightCam(center, hw, hh, near, far) { const c = new THREE.OrthographicCamera(-hw, hw, hh, -hh, near, far); c.position.copy(center).addScaledVector(SUN, far * .5); c.up.set(0, 1, 0); c.lookAt(center); c.updateMatrixWorld(true); c.updateProjectionMatrix(); return c; }
const camMat = (c, m) => m.multiplyMatrices(bias, new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
function depthRT(n) { const d = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); d.compareFunction = THREE.LessEqualCompare; d.magFilter = d.minFilter = THREE.LinearFilter; const rt = new THREE.WebGLRenderTarget(n, n, { depthTexture: d, depthBuffer: true, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, generateMipmaps: false }); return rt; }
const shRT = depthRT(2048), shBRT = depthRT(1024), ckRT = [0, 1].map(() => new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter }));
const ckT = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false });
const SC = V3(0, .7, -1.1), sunCam = lightCam(SC, 7.4, 6.2, .1, 30); camMat(sunCam, G.uShM.value); G.uCkM.value.copy(G.uShM.value);
const bodyCam = lightCam(V3(), 1.12, 1.12, .1, 12);
G.tSh.value = shRT.depthTexture; G.tShB.value = shBRT.depthTexture;
const DPRE = 'precision highp float; precision highp int;\nuniform mat4 projectionMatrix,viewMatrix;\n';
const simple = (vs, fs, un, o = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: DPRE + vs, fragmentShader: 'precision highp float; precision highp sampler2D; layout(location=0) out vec4 o;\n' + fs, uniforms: un, side: THREE.DoubleSide, blending: THREE.NoBlending, ...o });
{
  const s = new THREE.Scene(), dv = VIN + 'void main(){ gl_Position=projectionMatrix*viewMatrix*vec4(uC+uS*position.xyz,1.); }';
  for (const n of ['wood', 'metal', 'paint', 'stain', 'enamel', 'rubber', 'ceramic', 'ball', 'shingle', 'concrete']) add(staticGeo[n], simple(dv, 'void main(){o=vec4(1);}', decode(MESH[n]), { polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 }), 0, s).frustumCulled = false;
  const tv = VIN + 'uniform vec4 uTr; uniform vec2 uRot; out vec2 vU; out float vH; void main(){ vec3 q=(uC+uS*position.xyz)*uTr.w; vH=q.y; vec3 p=vec3(uRot.x*q.x+uRot.y*q.z,q.y,-uRot.y*q.x+uRot.x*q.z)+uTr.xyz; vU=uU0+uU1*uv; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }';
  const tr = treeObjs[0]; add(tr.bg, simple(tv, 'in float vH; void main(){ o=vec4(1); if(vH>2.4) discard; }', { ...decode(MESH[tr.bk]), ...tr.un }), 0, s).frustumCulled = false;
  meta.trees.forEach((t, i) => { if (t.kind !== 'bush') return; const q = treeObjs[i]; add(q.lg, simple(tv, 'in vec2 vU; uniform sampler2D tMap; void main(){ if(texture(tMap,vU).a<.5) discard; o=vec4(1); }', { ...decode(MESH[q.lk]), ...q.un, tMap: { value: T.ashleaf } }), 0, s).frustumCulled = false; });
  R.setRenderTarget(shRT); R.setClearColor(0, 1); R.clear(); R.render(s, sunCam);
  // canopy light cookie: r = lower half of the crown, g = upper half
  const c = new THREE.Scene(), mul = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, transparent: true, depthTest: false, depthWrite: false };
  const hy = MESH[tr.lk].c[1] * nearTree.s;
  add(tr.lg, simple(tv, `in vec2 vU; in float vH; uniform sampler2D tMap; void main(){ float a=smoothstep(.3,.6,texture(tMap,vU).a); float k=smoothstep(-.4,.4,vH-${hy.toFixed(2)}); o=vec4(1.-a*(1.-k)*.93,1.-a*k*.93,1,1); }`, { ...decode(MESH[tr.lk]), ...tr.un, tMap: { value: T.oakleaf } }, mul), 0, c).frustumCulled = false;
  add(tr.bg, simple(tv, `in vec2 vU; in float vH; void main(){ if(vH<2.2) discard; float k=smoothstep(-.4,.4,vH-${hy.toFixed(2)}); o=vec4(k,1.-k,1,1); }`, { ...decode(MESH[tr.bk]), ...tr.un }, mul), 0, c).frustumCulled = false;
  R.setRenderTarget(ckT); R.setClearColor(0xffffff, 1); R.clear(); R.render(c, sunCam);
  const bl = { t: { value: null }, d: { value: new THREE.Vector2() } }, bs = new THREE.Scene(), one = new THREE.Camera();
  add(triG, simple('in vec3 position; out vec2 v; void main(){ v=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }', 'in vec2 v; uniform sampler2D t; uniform vec2 d; void main(){ vec4 s=vec4(0); float w=0.,w2=0.; for(int i=-7;i<=7;i++){ float x=float(i); vec4 c=texture(t,v+d*x); float a=exp(-x*x/9.),b=exp(-x*x/22.); s.r+=c.r*a; s.g+=c.g*b; w+=a; w2+=b; } o=vec4(s.r/w,s.g/w2,1,1); }', bl, { depthTest: false }), 0, bs).frustumCulled = false;
  bl.t.value = ckT.texture; bl.d.value.set(1 / 1024, 0); R.setRenderTarget(ckRT[0]); R.render(bs, one); bl.t.value = ckRT[0].texture; bl.d.value.set(0, 1 / 1024); R.setRenderTarget(ckRT[1]); R.render(bs, one);
  G.tCk.value = ckRT[1].texture; R.setRenderTarget(null); ckT.dispose();
}

/* ------------------------------------------------------------------ body: skeleton, posing, walking */
const SK = meta.skel, NBn = SK.bones.length, BI = {}; SK.bones.forEach((b, i) => BI[b.n] = i);
const rest = SK.bones.map(b => V3(...b.x)), par = SK.bones.map(b => b.p), locQ = rest.map(() => new THREE.Quaternion()), wQ = rest.map(() => new THREE.Quaternion()), wP = rest.map(() => V3());
const order = [...rest.keys()].sort((a, b) => { const d = i => par[i] < 0 ? 0 : 1 + d(par[i]); return d(a) - d(b); });
const boneData = new Float32Array(NBn * 16), tBone = new THREE.DataTexture(boneData, 4, NBn, THREE.RGBAFormat, THREE.FloatType); tBone.magFilter = tBone.minFilter = THREE.NearestFilter;
const _v = V3(), _w = V3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), ONE = V3(1, 1, 1), UP = V3(0, 1, 0);
const rootP = V3(), rootQ = new THREE.Quaternion();
function world(i) { const p = par[i]; if (p < 0) { wP[i].copy(rootP); wQ[i].copy(rootQ).multiply(locQ[i]); } else { wP[i].copy(rest[i]).sub(rest[p]).applyQuaternion(wQ[p]).add(wP[p]); wQ[i].copy(wQ[p]).multiply(locQ[i]); } }
const allWorld = () => { for (const i of order) world(i); };
function chain(from) { for (const i of order) { let k = i; while (k >= 0 && k !== from) k = par[k]; if (k === from) world(i); } }
function basis(d, pole, out) { const y = d.clone().normalize(), x = V3().crossVectors(y, pole).normalize(), z = V3().crossVectors(x, y); return out.setFromRotationMatrix(_m.makeBasis(x, y, z)); }
// point bone i (rest direction rd, rest pole rp) along world direction d with pole p
function aim(i, rd, rp, d, p) { const a = basis(rd, rp, new THREE.Quaternion()), b = basis(d, p, new THREE.Quaternion()); wQ[i].copy(b).multiply(a.invert()); if (par[i] >= 0) locQ[i].copy(wQ[par[i]]).invert().multiply(wQ[i]); }
const rv = (a, b) => rest[BI[b]].clone().sub(rest[BI[a]]);
const eul = (q, x, y, z) => q.setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
const FWD = V3(0, 0, 1), sides = ['L', 'R'], sg = { L: 1, R: -1 };
const LEG = {}, ARM = {};
// palm direction, finger curl axes: worked out from the rest pose
function handSetup(s) {
  const A = ARM[s], W = rest[A.w], f = (i, j) => rest[BI[`finger${i}-${j}.${s}`]], tip = i => V3(...SK.tips[`finger${i}-3${'.' + s}`]);
  const n = V3().crossVectors(f(2, 1).clone().sub(W), f(5, 1).clone().sub(W)).normalize(); const bend = tip(3).clone().sub(f(3, 2)).normalize().sub(f(3, 2).clone().sub(f(3, 1)).normalize()); if (n.dot(bend) < 0) n.negate(); A.palm = n;
  const mid = f(3, 2).clone().sub(f(3, 1)).normalize(); A.curl = [];
  for (let i = 1; i <= 5; i++) for (let j = 1; j <= 3; j++) {
    const a = f(i, j), b = j < 3 ? f(i, j + 1) : tip(i), d = b.clone().sub(a).normalize(), ax = V3().crossVectors(d, n).normalize(); const q = new THREE.Quaternion();
    if (i > 1) { const c = [0, 0, .20, .30, .38, .46][i] * [0, 1, 1.35, .9][j]; q.setFromAxisAngle(ax, c); if (j === 1) { const flat = d.clone().addScaledVector(n, -d.dot(n)).normalize(), mf = mid.clone().addScaledVector(n, -mid.dot(n)).normalize(); const to = new THREE.Quaternion().setFromUnitVectors(flat, flat.clone().lerp(mf, .86).normalize()); q.multiply(to); } }
    else { const to = V3().crossVectors(d, mid).normalize(); q.setFromAxisAngle(to, [0, .22, .12, .25][j]); }
    A.curl.push([BI[`finger${i}-${j}.${s}`], q, new THREE.Quaternion().slerp(q, .35)]);
  }
}
for (const s of sides) {
  const h = 'upperleg01.' + s, k = 'lowerleg01.' + s, a = 'foot.' + s; LEG[s] = { h: BI[h], h2: BI['upperleg02.' + s], k: BI[k], k2: BI['lowerleg02.' + s], a: BI[a], t: BI['toe.' + s], r1: rv(h, k), r2: rv(k, a), l1: rv(h, k).length(), l2: rv(k, a).length(), ankle: rest[BI[a]].clone(), ball: V3(rest[BI['toe.' + s]].x, 0, rest[BI['toe.' + s]].z), heel: V3(rest[BI[a]].x, 0, rest[BI[a]].z - .055) };
  const u = 'upperarm01.' + s, e = 'lowerarm01.' + s, w = 'wrist.' + s; ARM[s] = { u: BI[u], e: BI[e], w: BI[w], r1: rv(u, e), r2: rv(e, w), l1: rv(u, e).length(), l2: rv(e, w).length(), hand: rest[BI['finger3-1.' + s]].clone().sub(rest[BI[w]]).normalize() }; handSetup(s);
}
const V_BODY = /*glsl*/`${VIN} in uvec4 si; in vec4 sw,ao; out float vAO; uniform highp sampler2D tBone; uniform vec4 uMir; out vec3 vP,vN,vR; out vec2 vU;
mat4 bm(uint i){ int k=int(i); return mat4(texelFetch(tBone,ivec2(0,k),0),texelFetch(tBone,ivec2(1,k),0),texelFetch(tBone,ivec2(2,k),0),texelFetch(tBone,ivec2(3,k),0)); }
void main(){ mat4 m=bm(si.x)*sw.x+bm(si.y)*sw.y+bm(si.z)*sw.z+bm(si.w)*sw.w; vR=uC+uS*position.xyz; vec3 p=(m*vec4(vR,1.)).xyz; vN=normalize(mat3(m)*normal.xyz); vP=p; vU=uU0+uU1*uv; vAO=ao.r;
  if(uMir.w>0.) p.z=2.*uMir.z-p.z; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const F_BODY = /*glsl*/`in vec3 vP,vN,vR; in vec2 vU; in float vAO; uniform sampler2D tMap,tNrm,tDen; uniform vec4 uMir;
vec3 nmap(vec3 N,vec3 t,vec2 uv_){ vec3 dp1=dFdx(vP),dp2=dFdy(vP); vec2 d1=dFdx(uv_),d2=dFdy(uv_); vec3 a=cross(dp2,N),b=cross(N,dp1); vec3 Tt=a*d1.x+b*d2.x,Bt=a*d1.y+b*d2.y; float iv=inversesqrt(max(max(dot(Tt,Tt),dot(Bt,Bt)),1e-20)); return normalize(Tt*iv*t.x+Bt*iv*t.y+N*t.z); }
void main(){ vec3 cp=cameraPosition; if(uMir.w>0.) cp.z=2.*uMir.z-cp.z; vec3 Vv=cp-vP; float dist=length(Vv); vec3 V=Vv/dist,N=normalize(vN); if(!gl_FrontFacing==(uMir.w<.5)) N=-N; vec4 t=texture(tMap,vU); vec3 alb=t.rgb; float rough=.85,f0=.03,wrap=0.; vec3 sss=vec3(0);
#if PART==0 /* jeans and tee */
  float jean=smoothstep(.585,.575,vU.y); vec3 nt=texture(tNrm,vU).xyz*2.-1.; nt.xy*=1.35; N=nmap(N,nt,vU); vec4 dn=texture(tDen,vU*34.); float nr=1.-smoothstep(.9,2.6,dist);
  vec3 dalb=alb*mix(1.,.62+.76*dn.g,.75*nr+.12); dalb*=vec3(.80,.86,.98)*.92; float kn=texture(tNoise,vU*vec2(40.,26.)).b; vec3 talb=alb*(.92+.16*kn); alb=mix(talb,dalb,jean); N=bumpN(N,vP,mix(kn*.0004,dn.r*.00055,jean)*nr,1.); rough=mix(.9,.82,jean); f0=.03; float fz=pow(1.-sat(dot(N,V)),3.); alb+=alb*fz*mix(.5,.35,jean);
#elif PART==1 /* skin */
  rough=.48; f0=.028; wrap=.28; sss=vec3(.62,.20,.10); alb*=vec3(1.,.93,.88)*.95; N=bumpN(N,vP,texture(tNoise,vU*38.).b*.0007,1.);
#elif PART==2 /* shoes */
  rough=.55; f0=.04; N=bumpN(N,vP,dot(alb,vec3(.33))*.006,1.); alb*=1.1;
#elif PART==3 /* hair */
  if(t.a<.35) discard; alb=t.rgb*.75; rough=.5; f0=.045;
#elif PART==4 /* eyes */
  rough=.12; f0=.04;
#endif
  vec3 sp=vP+normalize(vN)*.012; float sun=shStaticSoft(vP+vec3(0,.02,0))*dapple(vP)*shBodySoft(sp,1.6); float nl=dot(N,uSun); vec3 E=uSunC*sun*(sat(nl)+wrap*sss*smoothstep(-.35,.25,nl)*smoothstep(.45,-.05,nl));
  vec3 up=groundLight(clamp(vP.xz,vec2(-4.9,-5.4),vec2(4.9,3.2))); vec3 gc=onGrass(vP.xz); vec3 dnE=gc*(uSunC*uSun.y*.55+up); float hgt=smoothstep(0.,1.1,vP.y); float ao=mix(.42,1.,smoothstep(-.02,.42,vP.y)); float inner=1.-.45*smoothstep(.13,.02,abs(vR.x))*smoothstep(1.,.86,vR.y)*smoothstep(.45,.75,vR.y); vec3 amb=mix(dnE,up*1.35,N.y*.5+.5)*ao*inner;
  float occ=mix(.18,1.,smoothstep(0.,.95,vAO)); amb*=occ; vec3 bounce=mix(vec3(1.),alb*1.6+.2,.35*(1.-occ)); vec3 c=alb/PI*(E*mix(.72,1.,occ)+amb*bounce)+uSunC*sun*mix(.4,1.,occ)*ggx(N,V,uSun,rough,f0)+amb/PI*(f0+.25*pow(1.-sat(dot(N,V)),5.));
  if(uMir.w>0.){ float k=uMir.w; o=vec4(show(c*.72+.003,dist),k); } else o=vec4(show(c,0.),1.); }`;
const ONG = `vec3 onGrass(vec2 p){ return mix(vec3(.05,.095,.018),vec3(.30,.29,.26),step(-2.5,p.x)*step(p.x,2.)*step(1.15,p.y)); }\n`;
const bodyParts = [['suit', 0, 'suit'], ['skin', 1, 'skin'], ['shoes', 2, 'shoes'], ['head', 1, 'skin'], ['hair', 3, 'hair'], ['eyes', 4, 'eye']], bodyScene = new THREE.Scene(), bodyG = {}, mirrorM = [];
for (const [n, part, map] of bodyParts) {
  const k = 'body_' + n, g = bodyG[n] = geom(k), un = { ...decode(MESH[k]), tMap: { value: T[map] }, tNrm: { value: T.suitn }, tDen: { value: T.denim }, tBone: { value: tBone } };
  if (part === 0 || n === 'skin' || n === 'shoes') add(g, material(V_BODY, ONG + F_BODY, { ...un, uMir: { value: new THREE.Vector4(0, 0, 0, 0) } }, { defines: { PART: part }, side: THREE.DoubleSide }), 0).frustumCulled = false;
  const mm = add(g, material(V_BODY, ONG + F_BODY, { ...un, uMir: { value: new THREE.Vector4(0, 0, 3.435, .3) } }, { defines: { PART: part }, side: THREE.DoubleSide, transparent: true }), 22); mm.frustumCulled = false; mirrorM.push(mm); mm.material.depthWrite = false; mm.material.depthFunc = THREE.LessEqualDepth;
  const md = add(g, material(V_BODY, ONG + F_BODY, { ...un, uMir: mm.material.uniforms.uMir }, { defines: { PART: part }, side: THREE.DoubleSide }), 21.5); md.material.colorWrite = false; md.frustumCulled = false; mm.userData.pre = md; // nearest surface wins
  add(g, simple(V_BODY.replace(/out vec3 vP,vN,vR; out vec2 vU;/, 'vec3 vP,vN,vR; vec2 vU;').replace('out float vAO;', 'float vAO;').replace('mat4 bm', 'mat4 bm'), 'void main(){o=vec4(1);}', { ...un, uMir: { value: new THREE.Vector4(0, 0, 0, 0) } }, { polygonOffset: true, polygonOffsetFactor: 1.2, polygonOffsetUnits: 2 }), 0, bodyScene).frustumCulled = false;
}

const me = { x: -.35, z: .55, yaw: 0, pitch: -.12, bodyYaw: 0, vx: 0, vz: 0, y: 0, crouch: 0, crouchT: 0, phase: 0, pelvisY: .93, breath: 0, lean: 0, speed: 0, hand: 0, walk: 0, T: 1.1, A: 1, rate: .9, moving: false, fwd: 1 };
{ const s = window.claude?.hot?.data; if (s && isFinite(s.x)) Object.assign(me, { x: s.x, z: s.z, yaw: s.yaw, pitch: s.pitch, bodyYaw: s.yaw }); window.claude?.hot?.snapshot?.(() => ({ x: me.x, z: me.z, yaw: me.yaw, pitch: me.pitch })); }
/* ---- walking, driven by measured human gait: hip/knee/foot angles over one stride (0 = heel strike, .62 = toe-off) */
const HIPX = .092, TOEOFF = .62, D2R = Math.PI / 180;
const curve = pts => { // monotone cubic through (phase, degrees)
  const n = pts.length, h = [], d = [], m = []; for (let i = 0; i < n - 1; i++) { h[i] = pts[i + 1][0] - pts[i][0]; d[i] = (pts[i + 1][1] - pts[i][1]) / h[i]; }
  for (let i = 0; i < n; i++) m[i] = i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 3 * (h[i - 1] + h[i]) / ((2 * h[i] + h[i - 1]) / d[i - 1] + (h[i] + 2 * h[i - 1]) / d[i]);
  return x => { let i = 0; while (i < n - 2 && x > pts[i + 1][0]) i++; const t = clamp((x - pts[i][0]) / h[i], 0, 1), t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h[i] * m[i] + (3 * t2 - 2 * t3) * pts[i + 1][1] + (t3 - t2) * h[i] * m[i + 1]; };
};
const hipA = curve([[0, 26], [.05, 25], [.12, 21], [.2, 13], [.3, 2], [.4, -8], [.5, -14], [.54, -14], [.6, -8], [.66, 4], [.72, 16], [.8, 27], [.87, 31], [.94, 29], [1, 26]]);
const kneeA = curve([[0, 4], [.05, 10], [.12, 17], [.15, 18], [.2, 16], [.3, 8], [.4, 4], [.45, 5], [.5, 11], [.55, 22], [.6, 38], [.66, 55], [.72, 62], [.78, 56], [.85, 36], [.91, 15], [.95, 4], [1, 4]]);
const footA = curve([[0, -20], [.04, -11], [.08, -1], [.12, 0], [.36, 0], [.42, 3], [.48, 11], [.53, 23], [.58, 41], [.62, 55], [.66, 60], [.70, 51], [.75, 31], [.8, 12], [.85, -4], [.9, -14], [.95, -20], [1, -20]]);
const strideLen = v => 1.32 * Math.pow(clamp(v, .25, 2.6) / 1.30, .55);
const HIPH = rest[LEG.L.h].y, legL = LEG.L.l1 + LEG.L.l2;
// ankle position (forward, up) of a foot whose flat ankle would sit at 0, pitched about ball or heel
function anklePivot(p) { const L = LEG.L, pv = p >= 0 ? L.ball.z - L.ankle.z : L.heel.z - L.ankle.z, c = Math.cos(p), s = Math.sin(p), y = L.ankle.y; return [pv - pv * c + y * s, pv * s + y * c + Math.max(0, p - .6) * .06]; }
const hipBob = p => -.023 * Math.cos(4 * Math.PI * (p - .035)); // both-feet-down is the low point
const SWN = 24, swX = [], swY = []; // swing path in the world: forward progress 0..1 and height above the straight line
{
  const SL = 1.40, y0 = HIPH - .040, f = p => { const h = hipA(p) * D2R, k = kneeA(p) * D2R; return [SL * p + LEG.L.l1 * Math.sin(h) + LEG.L.l2 * Math.sin(h - k), y0 + hipBob(p) - LEG.L.l1 * Math.cos(h) - LEG.L.l2 * Math.cos(h - k)]; };
  const a = f(TOEOFF), b = f(1); for (let i = 0; i <= SWN; i++) { const u = i / SWN, q = f(lerp(TOEOFF, 1, u)); swX.push((q[0] - a[0]) / (b[0] - a[0])); swY.push(q[1] - lerp(a[1], b[1], u)); }
}
const tab = (T_, u) => { u = clamp(u, 0, 1) * SWN; const i = Math.min(SWN - 1, u | 0); return lerp(T_[i], T_[i + 1], u - i); };
const feet = {}; for (const s of sides) feet[s] = { x: 0, z: 0, yaw: 0, y: 0, sw: -1, dur: .4, pitch: 0, a: V3(), a0: V3(), yaw0: 0, p0: 0, idle: false, pe: 0, out: sg[s] * .09 };
function footHome(s, out) { // where this foot would stand under the body
  const c = Math.cos(me.bodyYaw), n = Math.sin(me.bodyYaw), lx = -sg[s] * (lerp(HIPX + .012, .058, me.walk) + me.crouch * .06), lz = me.crouch * (s === 'L' ? -.16 : .1) * (1 - me.walk * .6); out.x = me.x + lx * c + lz * n; out.z = me.z - lx * n + lz * c; return out;
}
function flatAnkle(f, pitch, out) { const [d, y] = anklePivot(pitch), a = f.yaw + Math.PI + f.out; return out.set(f.x + Math.sin(a) * d, f.y + y, f.z + Math.cos(a) * d); }
for (const s of sides) { const f = feet[s]; footHome(s, f); f.yaw = me.bodyYaw; f.y = groundY(f.x, f.z); flatAnkle(f, 0, f.a); }
function lift(f, dur, idle) { f.sw = 0; f.a0.copy(f.a); f.yaw0 = f.yaw; f.p0 = f.pitch; f.dur = dur; f.idle = idle; }
const angd = (a, b) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };

function stepFeet(dt, sp, moving) {
  const dirF = sp > .05 ? (me.vx * -Math.sin(me.bodyYaw) + me.vz * -Math.cos(me.bodyYaw)) / sp : 1; me.fwd = damp(me.fwd, clamp(dirF, -1, 1), 7, dt);
  const SL = strideLen(sp) * (1 - .25 * me.crouch) * lerp(.60, 1, sstep(-.1, .95, me.fwd)), T_ = clamp(SL / Math.max(sp, .2), .62, 1.5), A = clamp(SL / 1.40, .3, 1.15); me.T = T_; me.A = A;
  const vx = me.vx / Math.max(sp, .01), vz = me.vz / Math.max(sp, .01), fx = -Math.sin(me.bodyYaw), fz = -Math.cos(me.bodyYaw), fw = Math.max(0, me.fwd);
  if (moving) {
    if (!me.moving) { // first step: the foot that is further back leaves the ground
      const back = s => (feet[s].x - me.x) * vx + (feet[s].z - me.z) * vz; me.phase = back('L') < back('R') ? TOEOFF - .001 : (TOEOFF + .5) % 1 - .001;
      for (const s of sides) if (feet[s].sw >= 0) me.phase = s === 'L' ? TOEOFF : TOEOFF - .5;
    }
    let rate = 1 / T_; for (const s of sides) { const f = feet[s]; if (f.sw < 0) { const lag = (me.x - f.x) * vx + (me.z - f.z) * vz; if (lag > SL * .40) rate *= 1 + Math.min(1.5, (lag - SL * .40) * 9); } } // caught behind: hurry
    me.phase = (me.phase + dt * rate) % 1; me.rate = rate;
  }
  me.moving = moving;
  for (const s of sides) {
    const f = feet[s], p = (me.phase + (s === 'L' ? 0 : .5)) % 1;
    if (moving && f.sw < 0 && p >= TOEOFF && p < .93) lift(f, 0, false);
    if (f.sw >= 0) {
      const h = footHome(s, {}); let u;
      if (moving && !f.idle) { u = (p >= TOEOFF ? (p - TOEOFF) / (1 - TOEOFF) : 1); const left = (1 - u) * (1 - TOEOFF) / me.rate, lead = SL * .278; h.x += me.vx * left + vx * lead; h.z += me.vz * left + vz * lead; f.sw = u; }
      else { if (!f.idle) { f.idle = true; f.a0.copy(f.a); f.yaw0 = f.yaw; f.p0 = f.pitch; f.sw = 0; f.dur = .34; } f.sw += dt / f.dur; u = Math.min(1, f.sw); h.x += me.vx * (1 - u) * f.dur; h.z += me.vz * (1 - u) * f.dur; }
      const land = f.idle ? 0 : footA(1) * D2R * A * fw, ty = groundY(h.x, h.z), yw = me.bodyYaw; const [d, y] = anklePivot(land), a = yw + Math.PI + f.out, tx = h.x + Math.sin(a) * d, tz = h.z + Math.cos(a) * d, tyA = ty + y;
      const k = f.idle ? u * u * (3 - 2 * u) : lerp(u * u * (3 - 2 * u), tab(swX, u), fw), up = f.idle ? .045 * Math.sin(Math.PI * u) : lerp(.075 * Math.sin(Math.PI * u) * A, tab(swY, u) * A, fw);
      f.a.set(lerp(f.a0.x, tx, k), lerp(f.a0.y, tyA, f.idle ? k : u) + Math.max(up, -.02), lerp(f.a0.z, tz, k)); f.yaw = f.yaw0 + angd(f.yaw0, yw) * sstep(.05, .85, u);
      const pr = f.idle ? .20 * Math.sin(Math.PI * Math.min(1, u * 1.25)) * (u < .8) : footA(lerp(TOEOFF, 1, u)) * D2R * A * fw + .25 * Math.sin(Math.PI * u) * (1 - fw); f.pitch = pr + (f.p0 - (f.idle ? 0 : footA(TOEOFF) * D2R * A * fw)) * (1 - sstep(0, .45, u));
      const g = groundY(f.a.x, f.a.z); f.a.y = Math.max(f.a.y, g + anklePivot(clamp(f.pitch, -.4, 1.1))[1] - .004); // never through the ground
      if (u >= 1) { f.sw = -1; f.x = h.x; f.z = h.z; f.y = ty; f.yaw = yw; f.pe = f.pitch - land; f.idle = false; footfall(f, sp); }
    }
    if (f.sw < 0) { const want = moving ? footA(Math.min(p, TOEOFF)) * D2R * A * fw : 0; f.pe *= Math.exp(-dt * 14); if (!moving || f.wasMoving !== moving) f.pitch = damp(f.pitch, want, 14, dt); else f.pitch = damp(f.pitch, want + f.pe, 45, dt); f.y = damp(f.y, groundY(f.x, f.z), 20, dt); flatAnkle(f, f.pitch, f.a); }
    f.wasMoving = moving;
  }
  if (!moving && feet.L.sw < 0 && feet.R.sw < 0) { // settle or re-step on the spot, one foot at a time
    let bs = null, be = 0; for (const s of sides) { const h = footHome(s, {}), f = feet[s], e = Math.hypot(h.x - f.x, h.z - f.z) + Math.abs(angd(f.yaw, me.bodyYaw)) * .15; if (e > be) { be = e; bs = s; } } if (be > .07) lift(feet[bs], clamp(.30 + be * .3, .32, .46), true);
  }
}

function animate(dt, t) {
  const sp = me.speed = Math.hypot(me.vx, me.vz), moving = sp > .12;
  // torso follows the eyes; feet follow the torso
  const dy = angd(me.bodyYaw, me.yaw), lim = moving ? .05 : .62; const pull = Math.abs(dy) > lim ? dy - Math.sign(dy) * lim * .4 : moving ? dy : 0; me.bodyYaw += pull * (1 - Math.exp(-(moving ? 9 : 6) * dt));
  me.walk = damp(me.walk, moving ? Math.min(1, sp / 1.0) : 0, moving ? 5 : 6, dt);
  stepFeet(dt, sp, moving);
  // pelvis: rises over the standing leg, drops when both feet are down, tips and turns with each step
  const bodyFwd = V3(Math.sin(me.bodyYaw + Math.PI), 0, Math.cos(me.bodyYaw + Math.PI)), bodyRight = V3(Math.cos(me.bodyYaw), 0, -Math.sin(me.bodyYaw)), wk = me.walk, A = me.A, ph = me.phase, cyc = x => Math.cos(2 * Math.PI * x);
  me.breath += dt * (1.45 + .5 * wk); const br = Math.sin(me.breath), sn = x => Math.sin(2 * Math.PI * x);
  const gy = (feet.L.y * (feet.L.sw < 0) + feet.R.y * (feet.R.sw < 0)) / Math.max(1, (feet.L.sw < 0) + (feet.R.sw < 0)); if (feet.L.sw < 0 || feet.R.sw < 0) me.y = damp(me.y, gy, 8, dt);
  const shift = .010 * (1 - wk) * Math.sin(t * .37) * Math.sin(t * .11 + 1); // idle weight shift
  const sway = -.019 * wk * sn(ph - .05) + shift, surge = .007 * wk * cyc(2 * ph);
  const pX = me.x + bodyRight.x * sway + bodyFwd.x * (surge - me.crouch * .10), pZ = me.z + bodyRight.z * sway + bodyFwd.z * (surge - me.crouch * .10);
  let py = me.y + HIPH - .010 - .032 * wk * A * A + hipBob(ph) * wk * A * A - Math.abs(shift) * .4 - me.crouch * .54;
  for (const s of sides) { const f = feet[s]; if (f.sw >= 0 && f.sw < .8) continue; const hx = pX - bodyRight.x * sg[s] * .111, hz = pZ - bodyRight.z * sg[s] * .111, d2 = (f.a.x - hx) ** 2 + (f.a.z - hz) ** 2; py = Math.min(py, f.a.y + Math.sqrt(Math.max(.05, (legL * .998) ** 2 - d2))); } // never stretch a leg past its length
  me.pelvisY = damp(me.pelvisY, py, 34, dt);
  const yawQ = _q.setFromAxisAngle(UP, me.bodyYaw + Math.PI).clone(), pelYaw = -.085 * wk * A * cyc(ph), pelRoll = .058 * wk * A * sn(ph + .07), thYaw = .10 * wk * A * cyc(ph - .02);
  const lookD = clamp(-me.pitch / 1.4, 0, 1); me.lean = damp(me.lean, lookD, 7, dt);
  for (const q of locQ) q.identity();
  const pitchP = me.crouch * .56 + .035 * wk + .012 * wk * cyc(2 * ph + .1); rootQ.copy(yawQ).multiply(eul(_q2, pitchP, pelYaw, pelRoll));
  // root bone sits behind the hips: place it so the hip line lands on the pelvis target
  const hipMid = rest[LEG.L.h].clone().setX(0).sub(rest[BI.root]).applyQuaternion(rootQ); rootP.set(pX, me.pelvisY, pZ).sub(hipMid);
  const sx = (me.crouch * .30 + me.lean * (-.17 + .22 * me.crouch) + br * .006 + .02 * wk) / 5, look = clamp(angd(me.bodyYaw, me.yaw), -.6, .6) * .5, sy = (thYaw - pelYaw + look) / 5;
  for (const b of ['spine05', 'spine04', 'spine03', 'spine02', 'spine01']) eul(locQ[BI[b]], sx, sy, -pelRoll * .9 / 5);
  for (const s of sides) eul(locQ[BI['clavicle.' + s]], 0, sg[s] * .03 * wk * cyc(ph + (s === 'L' ? .5 : 0)), sg[s] * .012 * br);
  const nk = clamp(-me.pitch, -1.1, 1.45), ny = clamp(angd(me.bodyYaw, me.yaw), -.8, .8) - look - thYaw; const np = (nk * .62 - pitchP * .8 - sx * 5);
  eul(locQ[BI.neck01], np * .32, ny * .3, 0); eul(locQ[BI.neck02], np * .22, ny * .25, 0); eul(locQ[BI.neck03], np * .2, ny * .2, 0); eul(locQ[BI.head], np * .26, ny * .25, 0);
  allWorld();
  // legs
  for (const s of sides) {
    const L = LEG[s], f = feet[s], fy = f.yaw + Math.PI + f.out, c = Math.cos(fy), n = Math.sin(fy), fq = new THREE.Quaternion().setFromAxisAngle(UP, fy), crHeel = me.crouch * (s === 'L' ? .75 : .12) * (f.sw < 0 ? 1 : .5), pitch = f.pitch + crHeel;
    const pq = new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), pitch), ank = crHeel > .005 && f.sw < 0 ? flatAnkle(f, pitch, V3()) : f.a.clone();
    const hip = wP[L.h].clone(), d = ank.clone().sub(hip); let D = d.length(); const mx = (L.l1 + L.l2) * .9985; if (D > mx) { ank.copy(hip).addScaledVector(d, mx / D); D = mx; d.copy(ank).sub(hip); }
    const u = d.clone().normalize(), a = (L.l1 * L.l1 - L.l2 * L.l2 + D * D) / (2 * D), hh = Math.sqrt(Math.max(0, L.l1 * L.l1 - a * a)), pole = V3(n, 0, c).multiplyScalar(1).addScaledVector(V3(Math.cos(me.bodyYaw), 0, -Math.sin(me.bodyYaw)), -sg[s] * (.06 + .55 * me.crouch)); pole.addScaledVector(u, -pole.dot(u)).normalize();
    const knee = hip.clone().addScaledVector(u, a).addScaledVector(pole, hh);
    aim(L.h, L.r1, FWD, knee.clone().sub(hip), pole); world(L.h2); world(L.k); aim(L.k, L.r2, FWD, ank.clone().sub(knee), pole); world(L.k2); world(L.a); wQ[L.a].copy(fq).multiply(pq); locQ[L.a].copy(wQ[par[L.a]]).invert().multiply(wQ[L.a]); world(L.t); const toe = clamp(pitch, 0, .62); wQ[L.t].copy(fq).multiply(_q2.setFromAxisAngle(V3(1, 0, 0), pitch - toe));
    f.knee = knee;
  }
  // arms: hang and swing; when crouched the right hand reaches down into the grass
  const right = V3(-Math.cos(me.bodyYaw + Math.PI), 0, Math.sin(me.bodyYaw + Math.PI)); // body's own right
  me.hand = damp(me.hand, me.crouch > .6 ? 1 : 0, 4, dt);
  for (const s of sides) {
    const A = ARM[s], out = right.clone().multiplyScalar(-sg[s]), ap = ph + (s === 'L' ? 0 : .5), sf = (wk * me.A * (-3 - 15 * cyc(ap - .03)) + 1.5 + Math.sin(t * .7 + (s === 'L')) * .7) * D2R + .46 * me.crouch, ef = lerp(13, 23 - 9 * me.A * cyc(ap - .10), wk) * D2R + .36 * me.crouch;
    const dU = V3(0, -Math.cos(sf), 0).addScaledVector(bodyFwd, Math.sin(sf)).addScaledVector(out, .13 + .05 * me.crouch).normalize();
    aim(A.u, A.r1, V3(sg[s] * .3, .2, -1), dU, bodyFwd.clone().multiplyScalar(-1).addScaledVector(out, .35)); chain(A.u);
    const dF = V3(0, -Math.cos(sf + ef), 0).addScaledVector(bodyFwd, Math.sin(sf + ef)).addScaledVector(out, .02 - .10 * me.crouch - .05 * wk * Math.max(0, sf)).normalize(); let el = wP[A.e], fore = dF;
    if (me.hand > .01) { // crouched: right hand into the grass, left forearm rests on the knee
      let tg; if (s === 'R') { tg = V3(me.x, 0, me.z).addScaledVector(bodyFwd, .74 + .05 * Math.sin(t * .6)).addScaledVector(right, .07 + Math.sin(t * .9) * .11); tg.y = groundY(tg.x, tg.z) + .165 + .02 * Math.sin(t * 1.3); } else tg = feet.L.knee.clone().add(V3(0, .085, 0)).addScaledVector(bodyFwd, .03).addScaledVector(out, -.03);
      const S = wP[A.u].clone(), d = tg.clone().sub(S), D = clamp(d.length(), .12, (A.l1 + A.l2) * .985), u = d.normalize(), a = (A.l1 ** 2 - A.l2 ** 2 + D * D) / (2 * D), hh = Math.sqrt(Math.max(0, A.l1 ** 2 - a * a)), pole = out.clone().multiplyScalar(.75).addScaledVector(bodyFwd, -.35).add(V3(0, -.1, 0)); pole.addScaledVector(u, -pole.dot(u)).normalize();
      const E = S.clone().addScaledVector(u, a).addScaledVector(pole, hh), k = me.hand * me.hand * (3 - 2 * me.hand), du = dU.clone().lerp(E.clone().sub(S).normalize(), k).normalize(); aim(A.u, A.r1, V3(sg[s] * .3, .2, -1), du, bodyFwd.clone().multiplyScalar(-1).addScaledVector(out, .35)); chain(A.u);
      const W = S.clone().addScaledVector(u, D); fore = dF.clone().lerp(W.clone().sub(wP[A.e]).normalize(), k).normalize(); if (s === 'R') me.handPos = W;
    }
    const h = me.hand, palm = out.clone().multiplyScalar(-1).addScaledVector(bodyFwd, -.38 + .2 * me.crouch).lerp(V3(0, -.35, 0).addScaledVector(bodyFwd, -.8).addScaledVector(out, -.2), h);
    aim(A.e, A.r2, A.palm, fore, palm); chain(A.e);
    // hand continues the forearm; when touching the lawn it lays flatter, palm down
    const hq = wQ[A.w].clone(), hd = A.hand.clone().applyQuaternion(hq).lerp((s === 'R' ? bodyFwd.clone().multiplyScalar(.85).add(V3(0, -.42 + .1 * Math.sin(t * 1.7), 0)).addScaledVector(right, .12 * Math.sin(t * .9 + .6)) : bodyFwd.clone().multiplyScalar(.7).add(V3(0, -.55, 0)).addScaledVector(out, -.3)), h * .92).normalize(); aim(A.w, A.hand, A.palm, hd, palm.clone().lerp(V3(0, -1, 0).addScaledVector(bodyFwd, -.3), h)); if (h < .001) locQ[A.w].identity();
    for (const [i, q, o] of A.curl) locQ[i].copy(q).slerp(o, h); chain(A.w);
  }
  for (let i = 0; i < NBn; i++) { _m.compose(wP[i], wQ[i], ONE); _w.copy(rest[i]).negate(); const e = _m.elements, x = _w.x, y = _w.y, z = _w.z; for (let k = 0; k < 12; k++) boneData[i * 16 + k] = e[k]; boneData[i * 16 + 12] = e[0] * x + e[4] * y + e[8] * z + e[12]; boneData[i * 16 + 13] = e[1] * x + e[5] * y + e[9] * z + e[13]; boneData[i * 16 + 14] = e[2] * x + e[6] * y + e[10] * z + e[14]; boneData[i * 16 + 15] = 1; }
  tBone.needsUpdate = true;
  // eyes
  const hd = BI.head, eye = V3(...SK.eye).sub(rest[hd]).applyQuaternion(wQ[hd]).add(wP[hd]);
  cam.position.copy(eye).addScaledVector(V3(-Math.sin(me.yaw), 0, -Math.cos(me.yaw)), .02 + .17 * me.lean * (1 - .5 * me.crouch)); if (cam.position.z > 3.2) cam.position.z = 3.2;
  // the eyes stay level on their target; only a trace of the step gets through
  const roll = .0035 * wk * sn(ph - .05) + .0012 * Math.sin(t * .41), micro = .0010 * Math.sin(t * 1.1) + .0007 * Math.sin(t * 2.3) - .0030 * wk * cyc(2 * ph - .1);
  cam.quaternion.setFromEuler(new THREE.Euler(me.pitch + micro, me.yaw + .0010 * Math.sin(t * .77) + .0025 * wk * sn(ph), roll, 'YXZ'));
  cam.updateMatrixWorld(true);
  G.uHip.value.set(me.x, me.pelvisY, me.z); sides.forEach((s, i) => { const f = feet[s], q = sole(f); G.uFoot.value[i].set(q.x, groundY(q.x, q.z) + q.h + .03, q.z, clamp(1 - q.h * 7, 0, 1)); });
}

/* grass reacting to feet and the hand */
// middle of the part of the shoe that is near the ground, and how high it is
function sole(f) { const a = f.yaw + Math.PI + f.out, up = clamp(f.pitch / .5, 0, 1), k = lerp(.055, .13, up), h = Math.max(0, f.a.y - anklePivot(f.pitch)[1] - groundY(f.a.x, f.a.z)); return { x: f.a.x + Math.sin(a) * k, z: f.a.z + Math.cos(a) * k, h, dx: Math.sin(a), dz: Math.cos(a), len: lerp(.085, .03, up) }; }
function stamp(x, z, dx, dz, len, wid, down, reach) {
  const ex = GW / TN, ez = GD / TN, r = reach + len, i0 = Math.max(0, Math.floor((x - r - GX0) / ex)), i1 = Math.min(TN - 1, Math.ceil((x + r - GX0) / ex)), j0 = Math.max(0, Math.floor((z - r - GZ0) / ez)), j1 = Math.min(TN - 1, Math.ceil((z + r - GZ0) / ez));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const px = GX0 + (i + .5) * ex - x, pz = GZ0 + (j + .5) * ez - z, l = clamp(px * dx + pz * dz, -len, len), qx = px - dx * l, qz = pz - dz * l, d = Math.hypot(qx, qz), k = j * TN + i; if (d > wid + reach) continue;
    const inside = sstep(wid + .022, wid - .012, d) * down, push = (1 - sstep(wid, wid + reach, d)) * down; const nx = d > 1e-3 ? qx / d : dx, nz = d > 1e-3 ? qz / d : dz; const bx = lerp(nx, dx, inside * .6) * push, bz = lerp(nz, dz, inside * .6) * push;
    const a = push * .55; bendX[k] = lerp(bendX[k], bx * .95, a); bendZ[k] = lerp(bendZ[k], bz * .95, a); press[k] = Math.max(press[k], inside);
  }
}
let trRow = 0;
function updateTrample(dt) {
  const n = 4, rows = TN / n, a = Math.exp(-dt * n / 16), b = Math.exp(-dt * n / .55);
  for (let k = trRow * rows * TN, e = k + rows * TN; k < e; k++) { const m = Math.abs(bendX[k]) + Math.abs(bendZ[k]); const q = m > .55 ? Math.exp(-dt * n / 2.2) : a; bendX[k] *= q; bendZ[k] *= q; press[k] *= b; }
  trRow = (trRow + 1) % n;
  for (const s of sides) { const q = sole(feet[s]); if (q.h > .09 || onPatio(q.x, q.z)) continue; stamp(q.x, q.z, q.dx, q.dz, q.len, .045, 1 - sstep(.015, .09, q.h), .055); }
  if (me.hand > .5 && me.handPos) stamp(me.handPos.x + Math.sin(me.bodyYaw + Math.PI) * .09, me.handPos.z + Math.cos(me.bodyYaw + Math.PI) * .09, 1, 0, .03, .02, .55 * (me.hand - .5) * 2, .08);
  for (let k = 0; k < TN * TN; k++) { trData[k * 4] = 128 + bendX[k] * 127; trData[k * 4 + 1] = 128 + bendZ[k] * 127; trData[k * 4 + 2] = press[k] * 255; }
  tTr.needsUpdate = true;
}

/* ------------------------------------------------------------------ pollen drifting through the light, sun glare, eyelids */
{
  const N = 150, p = new Float32Array(N * 3); for (let i = 0; i < N * 3; i++) p[i] = Math.random(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.boundingSphere = new THREE.Sphere(V3(), 1e6);
  const x = new THREE.Points(g, material(`in vec3 position; uniform vec2 uRes; out float vA; void main(){ vec3 b=vec3(5.,2.6,5.); vec3 d=position*b+vec3(uT*.018+sin(uT*.22+position.y*20.)*.08,sin(uT*.17+position.x*30.)*.07-uT*.008,uT*.010+cos(uT*.19+position.z*20.)*.08); vec3 c=cameraPosition-b*.5; vec3 p=c+mod(d-c,b); float l=distance(p,cameraPosition); float s=shStatic(p)*dapple(p); vA=s*smoothstep(2.5,1.2,l)*smoothstep(.25,.6,l)*step(.05,p.y)*(.2+1.8*pow(sat(dot(normalize(p-cameraPosition),uSun)),4.)); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); gl_PointSize=max(1.,uRes.y*.0022/l*(.5+position.x)); }`,
    `in float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; o=vec4(vec3(1.,.94,.8)*.55,vA*(1.-smoothstep(.2,1.,d))); }`, { uRes: G.uRes }, { transparent: true, depthWrite: false, blend: { blending: THREE.AdditiveBlending } }), 30); x.renderOrder = 30; x.frustumCulled = false; scene.add(x);
}
const overlay = new THREE.Scene(), one = new THREE.Camera();
const glare = material(`in vec3 position; uniform vec3 uSp; uniform float uAsp; out vec2 v; out float vV; void main(){ vec3 e=cameraPosition; float s=0.; for(int i=0;i<4;i++){ vec3 p=e+vec3(float(i&1)-.5,float(i>>1)-.5,.3)*.05; s+=shStatic(p)*dapple(p); } vV=s*.25*uSp.z; v=vec2((position.x-uSp.x)*uAsp,position.y-uSp.y); gl_Position=vec4(position.xy,0.,1.); }`,
  `in vec2 v; in float vV; void main(){ if(vV<.004) discard; float r=length(v),a=atan(v.y,v.x); float ray=.6+.4*sin(a*7.+1.)*sin(a*13.)+.25*sin(a*31.); vec3 c=vec3(1.,.86,.62)*(.42*exp(-r*2.3)+1.5*exp(-r*11.)+.20*ray*exp(-r*4.)); o=vec4(c*vV,1.); }`, { uSp: { value: V3() }, uAsp: { value: 1 } }, { transparent: true, depthTest: false, depthWrite: false, blend: { blending: THREE.AdditiveBlending } });
add(triG, glare, 1, overlay).frustumCulled = false;
const lids = material(`in vec3 position; out vec2 v; void main(){ v=position.xy; gl_Position=vec4(position.xy,0.,1.); }`,
  /*glsl*/`in vec2 v; uniform float uLid,uGlow,uAsp; uniform vec2 uLidS;
  void main(){ float x=v.x*min(uAsp,1.35)*.62; float up=mix(1.62,-.34,uLid)-x*x*mix(.42,.10,uLid)+.03*x, lo=mix(-1.62,-.36,pow(uLid,1.3))+x*x*mix(.36,.02,uLid); float soft=mix(.34,.10,uLid);
    float lash=.05*abs(sin(v.x*61.+sin(v.x*17.)*2.))+.035*abs(sin(v.x*97.)); float cu=smoothstep(up-soft-lash*(.4+uLid),up+.02,v.y), cl_=smoothstep(lo+soft*.8,lo-.02,v.y); float k=max(cu,cl_);
    float vign=smoothstep(.75,1.95,length(v*vec2(min(uAsp,1.2)*.9,.92)))*.32; vec3 lid=mix(vec3(.018,.007,.005),vec3(.34,.075,.028),uGlow*(.55+.45*smoothstep(1.3,0.,length(v-uLidS)))); lid*=.8+.2*texture(tNoise,v*.35+.2).g; lid*=1.-.75*smoothstep(.0,.10,.05-abs(v.y-up))*(1.-uLid*.8); float a=max(k,vign*(1.-k)); o=vec4(mix(vec3(0),lid,k/max(a,1e-3)),a); }`, { uLid: { value: 1 }, uGlow: { value: 0 }, uAsp: { value: 1 }, uLidS: { value: new THREE.Vector2() } }, { transparent: true, depthTest: false, depthWrite: false });
add(triG, lids, 2, overlay).frustumCulled = false;

const blink = { v: 1, next: 9, t: -1, dur: .3, hold: false, open: 0, dbl: false };
function blinkUpdate(dt, t) {
  // eyes open slowly the first time, then blink every few seconds: fast down (~75 ms), slower up (~170 ms)
  if (!started) { blink.v = 1; return; }
  if (blink.open < 1) { blink.open = Math.min(1, blink.open + dt / 1.9); const u = blink.open; blink.v = clamp(1 - sstep(0, 1, u) * 1 + .28 * Math.exp(-(((u - .45) / .09) ** 2)), 0, 1); if (blink.open >= 1) blink.next = t + 2.2; return; }
  if (blink.hold) { blink.v = damp(blink.v, 1, 16, dt); blink.t = -1; blink.next = t + 2; return; }
  if (blink.t < 0) { blink.v = damp(blink.v, squint, 9, dt); if (t > blink.next) { blink.t = 0; blink.depth = Math.random() < .12 ? .7 : 1; } }
  if (blink.t >= 0) { blink.t += dt; const a = .075, h = .035, b = .18; const q = blink.t < a ? sstep(0, a, blink.t) : blink.t < a + h ? 1 : 1 - sstep(a + h, a + h + b, blink.t); blink.v = Math.max(squint, q * blink.depth); if (blink.t > a + h + b) { blink.t = -1; blink.next = t + (Math.random() < .13 ? .12 : 1.9 + Math.random() * 3.6 + (Math.random() < .2 ? 2.5 : 0)); } }
}
let squint = 0, started = false, intro = 0;

/* ------------------------------------------------------------------ sound */
const snd = { on: true, ctx: null };
function audioStart() {
  if (snd.ctx) { snd.ctx.resume?.(); return; } const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; let c; try { c = new AC(); } catch { return; } snd.ctx = c;
  const len = c.sampleRate * 4, nb = c.createBuffer(2, len, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = nb.getChannelData(ch); let a = 0, b = 0, e = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; a = .997 * a + w * .03; b = .96 * b + w * .1; e = .6 * e + w * .3; d[i] = (a * 1.4 + b * .7 + e * .35) * .6; } for (let i = 0; i < 4000; i++) { const k = i / 4000; d[i] = d[i] * k + d[len - 4000 + i] * (1 - k); } } snd.noise = nb;
  const out = snd.out = c.createGain(); out.gain.value = 0; out.gain.linearRampToValueAtTime(.9, c.currentTime + 2.5); const cmp = c.createDynamicsCompressor(); out.connect(cmp); cmp.connect(c.destination);
  const loop = (type, f, q, g) => { const s = c.createBufferSource(); s.buffer = nb; s.loop = true; s.loopEnd = 3.9; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const gn = c.createGain(); gn.gain.value = g; s.connect(fl); fl.connect(gn); gn.connect(out); s.start(0, Math.random() * 3); return { f: fl.frequency, g: gn.gain }; };
  snd.low = loop('lowpass', 260, .3, .1); snd.leaf = loop('bandpass', 3400, .5, .05); snd.grass = loop('highpass', 5200, .4, .01);
  const ir = c.createBuffer(2, c.sampleRate * 1.3, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3.2) * .5; } const rv_ = c.createConvolver(); rv_.buffer = ir; rv_.connect(out); snd.rev = rv_;
  { // late-summer cicadas, far off
    const s = c.createBufferSource(); s.buffer = nb; s.loop = true; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 5600; f.Q.value = 9; const am = c.createGain(); am.gain.value = .5; const lfo = c.createOscillator(); lfo.frequency.value = 38; const lg = c.createGain(); lg.gain.value = .5; lfo.connect(lg); lg.connect(am.gain); const g = c.createGain(); g.gain.value = .0; const slow = c.createOscillator(); slow.frequency.value = .045; const sgn = c.createGain(); sgn.gain.value = .011; slow.connect(sgn); sgn.connect(g.gain); g.gain.value = .012; s.connect(f); f.connect(am); am.connect(g); g.connect(rv_); g.connect(out); s.start(); lfo.start(); slow.start();
  }
  snd.bird = c.currentTime + 1.5;
}
document.addEventListener('visibilitychange', () => { if (!snd.ctx) return; document.hidden ? snd.ctx.suspend?.() : snd.ctx.resume?.(); });
function chirp() {
  const c = snd.ctx, t0 = c.currentTime + .05, pan = c.createStereoPanner ? c.createStereoPanner() : null; const src = [[-7, -8], [2, -12], [-10, -2], [11, 0], [3, -3]][Math.random() * 5 | 0], a = Math.atan2(src[0] - me.x, -(src[1] - me.z)) + me.yaw, d = Math.hypot(src[0] - me.x, src[1] - me.z), g = c.createGain(); g.gain.value = .5 / (1 + d * .16); if (pan) { pan.pan.value = Math.sin(a) * .85; g.connect(pan); pan.connect(snd.out); const w = c.createGain(); w.gain.value = .7; pan.connect(w); w.connect(snd.rev); } else g.connect(snd.out);
  const kind = Math.random(), n = kind < .4 ? 2 + (Math.random() * 3 | 0) : kind < .75 ? 1 : 6 + (Math.random() * 6 | 0), base = kind < .4 ? 3100 + Math.random() * 900 : kind < .75 ? 2300 + Math.random() * 500 : 4200 + Math.random() * 1200; let t = t0;
  for (let i = 0; i < n; i++) { const o = c.createOscillator(), e = c.createGain(), dur = kind < .4 ? .16 : kind < .75 ? .55 : .055, f = base * (1 + (Math.random() - .5) * .05); o.type = 'sine'; o.frequency.setValueAtTime(f * (kind < .75 ? 1.28 : 1.1), t); o.frequency.exponentialRampToValueAtTime(f * (kind < .4 ? .82 : kind < .75 ? .9 : .86), t + dur); if (kind >= .4 && kind < .75) o.frequency.exponentialRampToValueAtTime(f * 1.06, t + dur * 1.4); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.05, t + dur * .2); e.gain.exponentialRampToValueAtTime(.0006, t + dur * 1.4); o.connect(e); e.connect(g); o.start(t); o.stop(t + dur * 1.5); t += dur * (kind < .4 ? 1.7 : 1.5) * (.9 + Math.random() * .25); }
}
function footfall(f, sp) {
  if (!snd.ctx || !snd.on || snd.ctx.state !== 'running') return; const c = snd.ctx, hard = onPatio(f.x, f.z), v = .10 + .13 * Math.min(1.4, sp), t = c.currentTime; const hit = (type, fr, q, g, d, off) => { const s = c.createBufferSource(); s.buffer = snd.noise; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = fr * (.85 + Math.random() * .3); fl.Q.value = q; const e = c.createGain(); e.gain.setValueAtTime(0, t + off); e.gain.linearRampToValueAtTime(g * v, t + off + .012); e.gain.exponentialRampToValueAtTime(.0005, t + off + d); s.connect(fl); fl.connect(e); e.connect(snd.out); s.start(t + off, Math.random() * 3, d + .05); };
  if (hard) { hit('lowpass', 420, .8, 3.2, .12, 0); hit('bandpass', 1900, .8, .9, .07, .01); } else { hit('lowpass', 190, .7, 2.6, .13, 0); hit('bandpass', 2700, .6, 1.5, .17, .015); for (let i = 0; i < 4; i++) hit('highpass', 4200, .7, .8 * Math.random(), .045, .02 + Math.random() * .13); }
}
function audioUpdate(t, gust) {
  if (!snd.ctx || snd.ctx.state !== 'running') return; const k = snd.on ? 1 : 0, n = snd.ctx.currentTime; snd.low.g.setTargetAtTime((.022 + .10 * gust) * k, n, .35); snd.low.f.setTargetAtTime(200 + 260 * gust, n, .4); snd.leaf.g.setTargetAtTime((.007 + .05 * gust) * k, n, .3); snd.grass.g.setTargetAtTime(.0015 * k, n, .2); snd.out.gain.setTargetAtTime(k * .9, n, .2);
  if (k && n > snd.bird) { chirp(); snd.bird = n + 1.6 + Math.random() * 6; }
}

/* ------------------------------------------------------------------ controls */
const keys = {}, joy = { id: null, x: 0, y: 0, ox: 0, oy: 0 }, look = { id: null, x: 0, y: 0 }; let lvx = 0, lvy = 0;
const turnBy = (dx, dy) => { const s = 2.7 / Math.min(innerWidth, innerHeight) * (TOUCH ? 1 : .8); me.yaw -= dx * s; me.pitch = clamp(me.pitch - dy * s, -1.42, 1.35); };
const setCrouch = v => { me.crouchT = v; me.glance = v ? 1.1 : 0; $('crouch').setAttribute('aria-pressed', !!v); };
addEventListener('keydown', e => { if (e.metaKey || e.altKey) return; const k = e.code; if (/^(Arrow|Key[WASDCB]|Space|Shift)/.test(k) && started) e.preventDefault(); if (!e.repeat) { if (k === 'KeyC' || k === 'Space') setCrouch(me.crouchT ? 0 : 1); if (k === 'KeyB') blink.hold = true; } keys[k] = true; });
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'KeyB') blink.hold = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; blink.hold = false; });
const stick = $('stick'), nub = $('nub');
canvas.addEventListener('pointerdown', e => {
  if (!started) return; if (e.pointerType === 'mouse') { try { const p = canvas.requestPointerLock?.(); p?.catch?.(() => {}); } catch { } if (look.id === null) { look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; } return; }
  try { canvas.setPointerCapture(e.pointerId); } catch { }
  if (e.clientX < innerWidth * .46 && e.clientY > innerHeight * .3 && joy.id === null) { joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0; stick.style.transform = `translate(${e.clientX - 56}px,${e.clientY - 56}px)`; nub.style.transform = ''; stick.classList.add('on'); }
  else if (look.id === null) { look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; lvx = lvy = 0; }
});
addEventListener('pointermove', e => {
  if (document.pointerLockElement === canvas) { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) intro = 0; turnBy(e.movementX * .9, e.movementY * .9); return; }
  if (e.pointerId === joy.id) { let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy; const l = Math.hypot(dx, dy), m = 46; if (l > m) { dx *= m / l; dy *= m / l; } joy.x = dx / m; joy.y = dy / m; nub.style.transform = `translate(${dx}px,${dy}px)`; }
  else if (e.pointerId === look.id) { const dx = e.clientX - look.x, dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY; turnBy(dx, dy); lvx = lerp(lvx, dx, .5); lvy = lerp(lvy, dy, .5); }
});
const up = e => { if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; stick.classList.remove('on'); } if (e.pointerId === look.id) look.id = null; };
addEventListener('pointerup', up); addEventListener('pointercancel', up);
for (const ev of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(ev, e => e.preventDefault()); document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
$('crouch').onclick = () => setCrouch(me.crouchT ? 0 : 1);
$('sound').onclick = () => { snd.on = !snd.on; $('sound').setAttribute('aria-pressed', snd.on); audioStart(); };
{ const b = $('eyes'); const s = v => e => { e.preventDefault(); blink.hold = v; b.setAttribute('aria-pressed', v); }; b.addEventListener('pointerdown', s(true)); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, s(false)); }

const boxes = [[-2.12, -1.3, 1.68, 2.62], [.72, 1.55, 1.75, 2.68], [3.45, 4.35, 2.35, 3.25], [-1.16, -.68, 2.4, 2.86]], circles = [[2.9, -3.1, .17], [1.62, 2.9, .3], [-4.05, -5.12, .42], [-2.35, -5.14, .4], [-.65, -5.12, .4], [-2.15, -1.35, .06]];
function collide() {
  const r = .24; for (let n = 0; n < 2; n++) {
    for (const [a, b, c, d] of boxes) { const x0 = a - r, x1 = b + r, z0 = c - r, z1 = d + r; if (me.x > x0 && me.x < x1 && me.z > z0 && me.z < z1) { const q = [me.x - x0, x1 - me.x, me.z - z0, z1 - me.z], m = Math.min(...q); if (m === q[0]) me.x = x0; else if (m === q[1]) me.x = x1; else if (m === q[2]) me.z = z0; else me.z = z1; } }
    for (const [x, z, c] of circles) { const dx = me.x - x, dz = me.z - z, d = Math.hypot(dx, dz), m = c + r; if (d < m) { me.x = x + dx / (d || 1) * m; me.z = z + dz / (d || 1) * m; } }
    me.x = clamp(me.x, -4.62, 4.52); me.z = clamp(me.z, -5.12, 2.98);
  }
}

/* ------------------------------------------------------------------ frame loop + automatic quality */
function resize() {
  const w = innerWidth, h = innerHeight, d = Math.min(devicePixelRatio || 1, TOUCH ? 2.25 : 2); Q.maxPr = d; if (!Q.set) { Q.pr = Math.min(d, TOUCH ? 1.75 : 1.5); Q.set = true; } Q.pr = Math.min(Q.pr, d);
  R.setPixelRatio(Q.pr); R.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? lerp(74, 66, clamp((w / h - .45) / .5, 0, 1)) : 60; cam.updateProjectionMatrix(); G.uRes.value.set(w * Q.pr, h * Q.pr); glare.uniforms.uAsp.value = lids.uniforms.uAsp.value = w / h; uPxl.value = 2 * Math.tan(cam.fov * Math.PI / 360) / (h * Q.pr);
}
addEventListener('resize', resize); resize();
let last = 0, T0 = 0, acc = 0, cnt = 0, warm = 0, expo = 12; const wind = { x: 0, z: 0, g: 0, s: 1 };
function step(dt, t) {
  G.uT.value = t;
  // input → velocity
  const kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x, kz = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0) + joy.y; let l = Math.hypot(kx, kz); const n = Math.max(1, l), top = (keys.ShiftLeft || keys.ShiftRight ? 2.4 : 1.32) * (1 - .62 * me.crouch) * (Math.hypot(joy.x, joy.y) > .97 ? 1.12 : 1) * lerp(.70, 1, clamp(-kz / (l || 1), 0, 1)); const c = Math.cos(me.yaw), s = Math.sin(me.yaw), tx = started ? (kx * c + kz * s) / n * top : 0, tz = started ? (-kx * s + kz * c) / n * top : 0;
  me.vx = damp(me.vx, tx, l > .05 ? 6.5 : 9, dt); me.vz = damp(me.vz, tz, l > .05 ? 6.5 : 9, dt); const ox = me.x, oz = me.z; me.x += me.vx * dt; me.z += me.vz * dt; collide(); if (dt > 0) { me.vx = lerp(me.vx, (me.x - ox) / dt, .5); me.vz = lerp(me.vz, (me.z - oz) / dt, .5); }
  if (look.id === null && document.pointerLockElement !== canvas) { turnBy(lvx, lvy); const f = Math.exp(-dt * 11); lvx *= f; lvy *= f; if (Math.abs(lvx) + Math.abs(lvy) < .02) lvx = lvy = 0; }
  if (me.glance > 0) { me.glance -= dt; if (look.id === null) me.pitch = damp(me.pitch, Math.min(me.pitch, -.98), 3.2, dt); } // eyes follow the hand down
  me.crouch = damp(me.crouch, me.crouchT, 4.2, dt); if (Math.abs(me.crouch - me.crouchT) < .002) me.crouch = me.crouchT;
  if (intro > 0) { intro -= dt; if (look.id !== null || document.pointerLockElement === canvas && Math.abs(lvx) > 0) intro = 0; else if (intro < 2.4) me.pitch = damp(me.pitch, -.14, 1.9, dt); }
  // wind field drifts across the yard
  wind.s = .62 + .38 * Math.sin(t * .11) * Math.sin(t * .067 + 1); const ws = .55 + .2 * wind.s; wind.x += .83 * ws * dt; wind.z += .36 * ws * dt; const a = noiseAt((me.x - wind.x) * .055, (me.z - wind.z) * .055, 0); wind.g = sstep(.34, .82, a * 1.06) * wind.s * .4; G.uWind.value.set(wind.x, wind.z, wind.g, .55 + .4 * wind.s);
  animate(dt, t); updateTrample(dt);
  // sun in the eyes: squint and stop down a little
  const f = V3(0, 0, -1).applyQuaternion(cam.quaternion), toSun = f.dot(SUN), up = f.y; const sunny = sstep(.62, .98, toSun); squint = damp(squint, sunny * .16, 2, dt); expo = damp(expo, 13.2 - 2.6 * sunny - 1.6 * sstep(.15, .8, up) + 1.3 * sstep(-.3, -1, up) + 1.1 * me.crouch, blink.v > .8 ? 6 : 1.6, dt); G.uExpo.value = expo; G.uSunward.value = sstep(-.1, 1, toSun);
  const sp = SUN.clone().multiplyScalar(100).add(cam.position).project(cam); glare.uniforms.uSp.value.set(sp.x, sp.y, toSun > .1 ? 1 - blink.v * .9 : 0); lids.uniforms.uLidS.value.set(sp.x, sp.y); lids.uniforms.uGlow.value = sstep(-.2, .85, toSun) * .8 + .08;
  blinkUpdate(dt, t); lids.uniforms.uLid.value = blink.v;
  audioUpdate(t, wind.g);
}
function draw() {
  bodyCam.position.set(me.x, me.pelvisY - .05 + me.crouch * -.05, me.z).addScaledVector(SUN, 6); bodyCam.updateMatrixWorld(true); camMat(bodyCam, G.uShB.value);
  R.setRenderTarget(shBRT); R.setClearColor(0, 1); R.clear(); R.render(bodyScene, bodyCam); R.setRenderTarget(null);
  const nearGlass = me.z > -3.5; for (const m of mirrorM) m.visible = !!(nearGlass && Math.cos(me.yaw) < .45) || m.material.uniforms.uMir.value.w === 0, m.userData.pre.visible = m.visible;
  skyMat.uniforms.uInv.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse); uCamR.value.setFromMatrixColumn(cam.matrixWorld, 0);
  const n = updateGrass(); R.clear(true, true, false); R.render(scene, cam); R.render(overlay, one); return n;
}
function loop(now) {
  requestAnimationFrame(loop); now /= 1000; if (!last) { last = now; T0 = now; } const raw_ = now - last; last = now; const dt = Math.min(raw_, .05); step(dt, now - T0); draw();
  // keep it smooth: trade resolution and blade count for frame rate
  if (raw_ < .25 && document.visibilityState === 'visible') { warm++; if (warm > 20) { acc += raw_; cnt++; } if (cnt >= 45) { const ms = acc / cnt * 1000; acc = cnt = 0; if (ms > 23) { if (Q.pr > 1.1) Q.pr = Math.max(1.05, Q.pr * .87); else if (Q.density > .34) Q.density *= .82; else Q.pr = Math.max(.75, Q.pr * .9); resize(); Q.up = 0; } else if (ms < 17.6 && (Q.up = (Q.up || 0) + 1) === 5 && !Q.tried) { Q.tried = 1; if (Q.pr < Q.maxPr) { Q.pr = Math.min(Q.maxPr, Q.pr * 1.15); resize(); } } } }
}
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); $('msg').textContent = 'The graphics view was interrupted. Reload to step back outside.'; $('start').classList.remove('gone'); $('go').hidden = true; });

/* ------------------------------------------------------------------ start */
function begin() { if (started) return; started = true; if (!window.claude?.hot?.data) { me.pitch = -1.2; me.lean = 1; intro = 5.4; } audioStart(); $('start').classList.add('gone'); $('ui').classList.add('on'); setTimeout(() => $('hint').classList.add('off'), 9000); canvas.focus?.(); }
if (params.has('test')) {
  self.SIM = { mirrorM, updateGrass, THREE, me, step, draw, blink, G, Q, resize, cam, keys, R, start() { started = true; blink.open = 1; blink.v = 0; $('start').style.display = 'none'; $('ui').classList.add('on'); }, wind, feet, joy, tiles, T, setCrouch };
  document.title = 'ready';
} else {
  R.compile(scene, cam); step(.016, 0); draw(); requestAnimationFrame(loop);
  $('msg').hidden = true; $('bar').hidden = true; $('go').hidden = false; $('go').onclick = begin; $('start').onclick = begin; addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') begin(); }, { once: true });
}
