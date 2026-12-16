// GLSL sources for the chamber renderer (WebGL2, GLSL ES 3.00).
// Coordinates: "world" is the 320x180 chamber; "px" is backing-store pixels, origin top-left.
// uK = px per world unit, uOff = px offset of world (0,0); uRes = backing size.

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

const COMMON = `
uniform vec2 uRes;
uniform float uK;
uniform vec2 uOff;
vec2 toClip(vec2 px) { return vec2(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0); }
uint pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float rnd(inout uint s) { s = pcg(s); return float(s) * (1.0 / 4294967295.0); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5; float s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.13; a *= 0.5; }
  return s;
}
`;

// ---------- full screen triangle ----------
export const FULL_VS = `${HEAD}
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

export const CLEAR_FS = `${HEAD}
uniform vec4 uColor;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oQ;
void main() { o = uColor; oQ = uColor; }`;

// ---------- paper (baked once per resize) ----------
export const PAPER_FS = `${HEAD}${COMMON}
uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uLight;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 w = (fc - uOff) / uK;
  float m = fbm(w * 0.011 + 3.7);
  float m2 = fbm(w * 0.045 + 11.0);
  vec3 col = mix(uDeep, uMid, smoothstep(0.22, 0.78, m));
  col = mix(col, uLight, smoothstep(0.55, 0.9, m2) * 0.28);
  // brush strokes of the coating: long, nearly horizontal
  float br = fbm(vec2(w.x * 0.005 + w.y * 0.002, w.y * 0.085));
  col *= 0.88 + 0.22 * br;
  // fibres: thin ridges of stretched noise in three directions
  float f = 0.0;
  for (int i = 0; i < 3; i++) {
    float a = float(i) * 1.9 + 0.4;
    mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
    vec2 q = r * w;
    float ridge = 1.0 - abs(2.0 * vnoise(vec2(q.x * 0.22, q.y * 2.0) + float(i) * 17.0) - 1.0);
    f += pow(ridge, 22.0) * (0.6 + 0.8 * vnoise(q * 0.05));
  }
  col += vec3(0.62, 0.78, 1.0) * f * 0.05;
  // speckle: undeveloped specks and tiny pale flecks
  float sp = hash12(floor(w * 3.0) + 0.5);
  col += vec3(0.5, 0.65, 0.9) * step(0.9975, sp) * 0.12;
  col -= vec3(0.02, 0.03, 0.04) * step(0.997, hash12(floor(w * 2.0) + 9.0));
  col *= 0.97 + 0.06 * hash12(fc);
  o = vec4(col, 1.0);
}`;

// ---------- track segments (instanced) into the trail buffer ----------
const SEG_EXPAND = `
out vec2 vLocal; out float vHalf; out vec3 vCol; out float vI; out vec2 vWorld; out vec2 vDir; out float vDash; out vec2 vQ;
// style: 0 neutral solid, 1 dashed (gamma), 2 negative charge, 3 positive charge
void emitSeg(vec2 a, vec2 b, float widthW, vec3 col, float inten, float style, int corner) {
  float dash = style > 0.5 && style < 1.5 ? 1.0 : 0.0;
  vQ = vec2(style > 1.5 && style < 2.5 ? 1.0 : 0.0, style > 2.5 ? 1.0 : 0.0);
  vec2 p0 = a * uK + uOff; vec2 p1 = b * uK + uOff;
  vec2 d = p1 - p0; float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  float hw = max(widthW * uK * 0.5, 0.45);
  float ext = hw + 1.2;
  float u = (corner == 1 || corner == 4 || corner == 5) ? 1.0 : 0.0;
  float v = (corner == 2 || corner == 3 || corner == 5) ? 1.0 : -1.0;
  float along = u * len;
  vec2 pos = p0 + dir * along + n * v * ext;
  vLocal = vec2(along, v * ext); vHalf = hw; vCol = col; vI = inten;
  vWorld = (pos - uOff) / uK; vDir = dir; vDash = dash;
  gl_Position = vec4(toClip(pos), 0.0, 1.0);
}
`;

export const SEG_VS = `${HEAD}${COMMON}
layout(location = 0) in vec4 aSeg;   // x0 y0 x1 y1 (world)
layout(location = 1) in vec4 aCol;   // r g b intensity
layout(location = 2) in vec2 aW;     // width (world), dash flag
${SEG_EXPAND}
void main() { emitSeg(aSeg.xy, aSeg.zw, aW.x, aCol.rgb, aCol.a, aW.y, gl_VertexID); }`;

export const SEG_FS = `${HEAD}
in vec2 vLocal; in float vHalf; in vec3 vCol; in float vI; in vec2 vWorld; in vec2 vDir; in float vDash; in vec2 vQ;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oQ;   // charge density: r negatives, g positives (where beams cross)
void main() {
  float d = abs(vLocal.y);
  float a = 1.0 - smoothstep(vHalf - 0.7, vHalf + 0.7, d);
  a *= 1.0 - 0.45 * smoothstep(0.0, vHalf + 0.7, d);
  // a hot core down the middle of thick tracks
  a += 0.35 * exp(-d * d / max(vHalf * vHalf * 0.12, 0.08)) * step(1.6, vHalf);
  if (vDash > 0.5) {
    float s = dot(vWorld, vDir);
    a *= smoothstep(0.35, 0.45, fract(s / 6.0)) * (1.0 - smoothstep(0.62, 0.72, fract(s / 6.0)));
  }
  o = vec4(vCol * a * vI, a * vI);
  oQ = vec4(vQ * a * vI, 0.0, 0.0);
}`;

// ---------- sparks: stateless GPU particles from a burst list, drawn as streaks into the trail ----------
// Per instance (one burst): aB0 = x, y, t0, kind ; aB1 = dir, seed, cone, power ; aB2 = r g b, n
export const SPARK_VS = `${HEAD}${COMMON}
layout(location = 0) in vec4 aB0;
layout(location = 1) in vec4 aB1;
layout(location = 2) in vec4 aB2;
uniform float uT; uniform float uDt;
${SEG_EXPAND}
vec2 sparkPos(vec2 o, float th, float spd, float rad, float curl, float t) {
  float s = spd * (1.0 - exp(-3.2 * t)) / 3.2;
  float ph = th + curl * s / rad;
  return o + curl * rad * vec2(sin(ph) - sin(th), -(cos(ph) - cos(th)));
}
void main() {
  int si = gl_VertexID / 6; int c = gl_VertexID - si * 6;
  float age = uT - aB0.z;
  if (float(si) >= aB2.w || age < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  uint s = uint(aB1.y * 9973.0) * 7919u + uint(si) * 104729u + 17u;
  float life = 0.35 + 0.55 * rnd(s);
  if (age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float th = aB1.x + (rnd(s) - 0.5) * aB1.z;
  float spd = aB1.w * (14.0 + 46.0 * rnd(s) * rnd(s) + 10.0 * rnd(s));
  float rad = 2.5 + 14.0 * rnd(s);
  float curl = rnd(s) < 0.5 ? -1.0 : 1.0;
  if (aB0.w > 2.5 && aB0.w < 3.5) rad *= 6.0;
  vec2 o = aB0.xy;
  vec2 p1 = sparkPos(o, th, spd, rad, curl, age);
  vec2 p0 = sparkPos(o, th, spd, rad, curl, max(age - uDt * 1.3, 0.0));
  float k = 1.0 - age / life;
  emitSeg(p0, p1, 0.32, aB2.rgb, k * k * 1.1, 0.0, c);
}`;

// ---------- flashes: one soft glow quad per burst, straight to the screen ----------
export const FLASH_VS = `${HEAD}${COMMON}
layout(location = 0) in vec4 aB0;
layout(location = 1) in vec4 aB1;
layout(location = 2) in vec4 aB2;
uniform float uT;
out vec2 vQ; out vec3 vCol; out float vI; out float vKind;
void main() {
  int c = gl_VertexID;
  float age = uT - aB0.z;
  float kind = aB0.w;
  float life = kind > 1.5 && kind < 2.5 ? 0.4 : 0.32;
  if (age < 0.0 || age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float rW = kind > 1.5 && kind < 2.5 ? 6.0 : (kind > 2.5 ? 4.0 : 7.0);
  rW *= 0.7 + 0.6 * sqrt(age / life);
  float u = (c == 1 || c == 4 || c == 5) ? 1.0 : -1.0;
  float v = (c == 2 || c == 3 || c == 5) ? 1.0 : -1.0;
  vQ = vec2(u, v);
  vec2 px = aB0.xy * uK + uOff + vec2(u, v) * rW * uK;
  float k = 1.0 - age / life;
  vCol = aB2.rgb; vI = k * k; vKind = kind;
  gl_Position = vec4(toClip(px), 0.0, 1.0);
}`;

export const FLASH_FS = `${HEAD}
in vec2 vQ; in vec3 vCol; in float vI; in float vKind;
out vec4 o;
void main() {
  float d = length(vQ);
  float g = exp(-d * d * 9.0) * 0.9 + exp(-d * d * 60.0) * 1.2;
  if (vKind > 1.5 && vKind < 2.5) {
    // pair production: a four-point glint
    float star = exp(-abs(vQ.x) * 40.0) * exp(-abs(vQ.y) * 3.0) + exp(-abs(vQ.y) * 40.0) * exp(-abs(vQ.x) * 3.0);
    g += star * 0.7;
  }
  g *= 1.0 - smoothstep(0.8, 1.0, d);
  o = vec4(vCol * g * vI * (vKind > 1.5 && vKind < 2.5 ? 0.45 : 0.8), 0.0);
}`;

// ---------- ambient mist: stateless droplets ----------
export const MIST_VS = `${HEAD}${COMMON}
uniform float uT;
uniform float uPx;   // css-to-backing scale for point size
out float vA; out float vSz;
void main() {
  uint s = uint(gl_VertexID) * 2654435761u + 12345u;
  vec2 base = vec2(rnd(s) * 340.0 - 10.0, rnd(s) * 200.0 - 10.0);
  vec2 vel = vec2((rnd(s) - 0.5) * 2.4, (rnd(s) - 0.35) * 1.6);
  float ph = rnd(s) * 6.2831;
  vec2 pos = base + vel * uT + vec2(sin(uT * 0.31 + ph), cos(uT * 0.23 + ph * 1.3)) * 1.6;
  pos = mod(pos + 10.0, vec2(340.0, 200.0)) - 10.0;
  float fr = 0.4 + 2.6 * rnd(s);
  float fl = 0.5 + 0.5 * sin(uT * fr + ph * 3.0);
  float big = rnd(s);
  vA = pow(fl, 6.0) * (0.05 + 0.2 * rnd(s)) * (big > 0.99 ? 1.6 : 1.0);
  vSz = (0.6 + 1.2 * rnd(s) * rnd(s) + (big > 0.99 ? 1.2 : 0.0)) * uPx;
  gl_PointSize = vSz + 1.0;
  gl_Position = vec4(toClip(pos * uK + uOff), 0.0, 1.0);
}`;

export const MIST_FS = `${HEAD}
in float vA; in float vSz;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5) * (vSz + 1.0);
  float a = (1.0 - smoothstep(vSz * 0.5 - 0.5, vSz * 0.5 + 0.5, d)) * vA;
  o = vec4(vec3(0.82, 0.9, 1.0) * a, 0.0);
}`;

// ---------- glow chain ----------
export const DOWN_FS = `${HEAD}
uniform sampler2D uTex; uniform vec2 uTexel;
in vec2 vUv; out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  o = vec4(c * 0.25, 1.0);
}`;

export const BLUR_FS = `${HEAD}
uniform sampler2D uTex; uniform vec2 uDir;
in vec2 vUv; out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.2270270270;
  c += texture(uTex, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
  c += texture(uTex, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
  c += texture(uTex, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
  c += texture(uTex, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
  o = vec4(c, 1.0);
}`;

// ---------- composite ----------
export const COMP_FS = `${HEAD}${COMMON}
uniform sampler2D uPaper; uniform sampler2D uGrid; uniform sampler2D uTrail; uniform sampler2D uGlowA; uniform sampler2D uGlowB; uniform sampler2D uCharge;
uniform float uTime; uniform float uSweep; uniform float uGridBoost; uniform float uFrozen; uniform float uParty;
in vec2 vUv; out vec4 o;

float droplets(vec2 w, float cell) {
  vec2 q = w / cell; vec2 c = floor(q); vec2 f = fract(q);
  vec2 ctr = 0.28 + 0.44 * hash22(c);
  float r = 0.16 + 0.24 * hash12(c + 7.1);
  float d = length(f - ctr);
  return 1.0 - smoothstep(r * 0.45, r, d);
}

void main() {
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 w = (fc - uOff) / uK;
  vec3 col = texture(uPaper, vUv).rgb;


  // the drafting grid (2D layer, premultiplied)
  vec4 g = texture(uGrid, vUv);
  float sweepBand = 0.0;
  if (uSweep >= 0.0) {
    float bx = mix(-0.25, 1.25, uSweep);
    float xx = vUv.x - bx + (vUv.y - 0.5) * 0.18;
    sweepBand = exp(-xx * xx / 0.004) + 0.35 * exp(-xx * xx / 0.03);
  }
  col = col * (1.0 - g.a) + g.rgb * (uGridBoost + sweepBand * 1.6);

  // condensation trails: beaded droplets, plus glow
  vec4 TA = texture(uTrail, vUv);
  vec3 T = TA.rgb;
  float lum = max(T.r, max(T.g, T.b));
  if (lum > 0.002) {
    // soft exposure: dense beams saturate gently instead of clipping, and keep their tint
    float ex = (1.0 - exp(-lum * 1.6)) / (lum * 1.6) * 1.25;
    T *= ex;
    // condensation is opaque-ish: it hides the blue paper a little so warm tints stay warm
    float cov = 1.0 - exp(-TA.a * ex * 1.8);
    col *= 1.0 - cov * 0.55;
    float cell = max(0.5, 2.6 / uK);
    float dr = droplets(w, cell) * 0.75 + droplets(w + 31.7, cell * 1.7) * 0.5;
    float grain = 0.5 + 1.15 * dr;
    // older (fainter) trails break up more into droplets
    grain = mix(grain, 0.15 + 1.9 * dr, 1.0 - smoothstep(0.08, 0.6, lum));
    col += T * grain;
  }
  // chromatic warmth where opposite charges cross (both channels dense at once)
  vec2 Q = texture(uCharge, vUv).rg;
  float xq = sqrt(max(Q.r * Q.g, 0.0));
  float warm = (1.0 - exp(-xq * 2.2));
  col += vec3(1.0, 0.62, 0.30) * warm * 0.22 * (0.85 + 0.15 * sin(uTime * 3.0 + w.x * 0.15));

  vec3 GA = texture(uGlowA, vUv).rgb; vec3 GB = texture(uGlowB, vUv).rgb;
  vec3 G = GA * 0.34 + GB * 0.46;
  float gl = max(G.r, max(G.g, G.b));
  G *= (1.0 - exp(-gl * 1.4)) / max(gl * 1.4, 1e-4);
  col += G * vec3(0.8, 0.9, 1.0);
  // beam cores: where the near glow is dense, a hot, tinted bloom that keeps its species colour
  float ga = max(GA.r, max(GA.g, GA.b));
  float core = smoothstep(0.18, 1.1, ga);
  col += GA / max(ga, 1e-4) * core * core * 0.32;
  col += vec3(1.0) * smoothstep(0.9, 2.6, ga) * 0.08;
  // the run is won: the glow breathes through the spectrum
  if (uParty > 0.0) {
    vec3 hue = 0.5 + 0.5 * cos(6.2831 * (uTime * 0.35 - w.x / 320.0 + vec3(0.0, 0.33, 0.67)));
    col += hue * (GA * 0.4 + GB * 0.9) * uParty;
  }

  col += vec3(0.55, 0.75, 1.0) * sweepBand * 0.10;

  // paused: the tracks hold still and a touch brighter, so they read through the pause veil
  if (uFrozen > 0.5) col += T * 0.25;
  // vignette and soft shoulder
  vec2 vq = vUv - 0.5;
  float vig = 1.0 - 0.42 * pow(length(vq * vec2(1.0, 1.25)) * 1.25, 2.4);
  col *= vig;
  col = col / (1.0 + max(col - 0.85, 0.0) * 0.6);
  col += (hash12(fc + fract(uTime) * 91.0) - 0.5) / 255.0;
  o = vec4(col, 1.0);
}`;


// ---------- magnet field disks: one quad per magnet, added on top of the composite ----------
export const FIELD_VS = `${HEAD}${COMMON}
uniform vec4 uM;      // x y sign pulse
uniform float uR;
out vec2 vW;
void main() {
  int c = gl_VertexID;
  float u = (c == 1 || c == 4 || c == 5) ? 1.0 : -1.0;
  float v = (c == 2 || c == 3 || c == 5) ? 1.0 : -1.0;
  vec2 w = uM.xy + vec2(u, v) * uR * 1.75;
  vW = w;
  gl_Position = vec4(toClip(w * uK + uOff), 0.0, 1.0);
}`;

export const FIELD_FS = `${HEAD}${COMMON}
uniform vec4 uM; uniform float uR; uniform float uTime; uniform vec3 uWarm; uniform vec3 uCool;
in vec2 vW; out vec4 o;
void main() {
  vec2 dv = vW - uM.xy; float d = length(dv);
  float sgn = uM.z > 0.0 ? 1.0 : -1.0;
  vec3 tint = sgn > 0.0 ? uWarm : uCool;
  float aa = 1.2 / uK;
  vec3 field = vec3(0.0);
  float inside = 1.0 - smoothstep(uR - aa, uR + aa, d);
  if (inside > 0.0) {
    float rim = smoothstep(uR * 0.45, uR, d);
    float ang = atan(dv.y, dv.x);
    // a slow swirl turning the way positive charges curl
    float sw = 0.5 + 0.5 * sin(ang * 9.0 - sgn * uTime * 1.1 + d * 0.12 * sgn);
    sw = smoothstep(0.55, 1.0, sw) * smoothstep(uR * 0.3, uR * 0.55, d) * (1.0 - smoothstep(uR * 0.85, uR * 0.97, d));
    field += tint * inside * (0.03 + 0.065 * rim * rim + 0.03 * sw);
    field += tint * inside * (1.0 - smoothstep(0.0, uR * 0.25, d)) * 0.03;
  }
  if (uM.w < 1.4) {
    float rr = uR * (0.15 + uM.w * 1.1);
    float ring = exp(-pow((d - rr) * uK / (3.0 + 6.0 * uM.w), 2.0)) * pow(1.0 - uM.w / 1.4, 1.5);
    field += tint * ring * 0.35;
  }
  vec2 uv = gl_FragCoord.xy / uRes - 0.5;
  field *= 1.0 - 0.42 * pow(length(uv * vec2(1.0, 1.25)) * 1.25, 2.4);
  o = vec4(field, 0.0);
}`;
