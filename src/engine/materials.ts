import { BackSide, Color, GreaterDepth, Matrix4, MeshBasicMaterial, ShaderMaterial, Vector3 } from 'three'
import type { Texture } from 'three'

export const PAPER = '#e7e6e1'
export const BONE = '#fdfdfa'
export const BONE_INK = '#343852'

/** A darker, punchier version of a fill colour - used for outlines and guide lines. */
export function inkOf(fill: string): Color {
  const c = new Color(fill)
  const hsl = { h: 0, s: 0, l: 0 }
  c.getHSL(hsl)
  return new Color().setHSL(hsl.h, Math.min(1, hsl.s * 1.25 + 0.1), hsl.l * 0.58)
}

/** Paler version, for tendons. */
export function paleOf(fill: string, amount = 0.55): Color {
  return new Color(fill).lerp(new Color('#ffffff'), amount)
}

/** Plaster: a warm cast-white, the colour of a studio cast under a lamp. */
export const PLASTER = '#eeeae2'
/** The studio backdrop behind the cast (matches .stage.is-studio in the CSS). */
export const STUDIO = '#8f8d88'
/** Paper behind the painted and manga looks (matches .stage.is-paper in the CSS). */
export const PEN_PAPER = '#f3eee3'
/** Manga ink: a warm blue-black. */
export const PEN_INK = '#24232c'
/** Sticker look: cream paper, pink fill, coral line (matches .stage.is-sticker in the CSS). */
export const STICKER_PAPER = '#f3eee8'
export const STICKER_LINE = '#ec5f58'
export const STICKER_FILL = '#f7c1ca'

/** Where the light comes from, and how hard it is. */
export interface LightSetting {
  /**
   * Off = the reference look: faceted coloured blocks, see-through bones, a fixed drawing light.
   * On = a plaster cast under one lamp: smooth, solid, with the full light-to-shadow value range.
   */
  on: boolean
  /** Direction on a disc seen from the front: x = right, y = up (each -1..1). */
  x: number
  y: number
  /** Light sits behind the model (set by the Rim preset). */
  behind: boolean
  /** 0 = soft and flat, 1 = a hard lamp with deep shadows. */
  depth: number
  /** true = everything is cast-white plaster; false = keep the muscle colours. */
  plaster: boolean
  /**
   * Lock light: the lamp stays put in the room while you turn the model, so you can
   * walk round a cast and watch the shadows change. Unlocked, it rides on your view.
   */
  locked: boolean
  /**
   * How the lit model is drawn:
   * shaded = the plaster study; paint = acrylic / oil brush strokes, cool shadows and warm lights;
   * manga = three toon bands, halftone dots, sketch lines in shadow, a rim light and bold outlines;
   * sticker = flat pink fill and thin, even coral lines on cream paper.
   */
  look: Look
}

export type Look = 'shaded' | 'paint' | 'manga' | 'sticker'
const LOOK_CODE: Record<Look, number> = { shaded: 0, paint: 1, manga: 2, sticker: 3 }

export const DEFAULT_LIGHT: LightSetting = { on: false, x: -0.72, y: 0.52, behind: false, depth: 0.9, plaster: true, locked: false, look: 'shaded' }

/** One set of uniforms shared by every block, so a single write relights the whole model. */
const LIGHT = {
  uLightOn: { value: 0 },
  /** Light direction in view space - the light rides on the camera. */
  uLight: { value: new Vector3(-0.72, 0.52, 0.46) },
  uDepth: { value: 0.9 },
  uPlaster: { value: 1 },
  uPlasterColor: { value: new Color(PLASTER) },
  uStudio: { value: new Color(STUDIO) },
  /** 0 = shaded, 1 = paint, 2 = manga, 3 = sticker. */
  uPen: { value: 0 },
  /** Screen pixels per CSS pixel, so halftone dots and sketch lines keep their size on any screen. */
  uPixelRatio: { value: 1 },
  uPenPaper: { value: new Color(PEN_PAPER) },
  uPenInk: { value: new Color(PEN_INK) },
  uStickerPaper: { value: new Color(STICKER_PAPER) },
  uStickerLine: { value: new Color(STICKER_LINE) },
  uStickerFill: { value: new Color(STICKER_FILL) },
  // cast shadows: a depth picture of the model taken from the lamp
  uShadowMap: { value: null as Texture | null },
  uShadowMatrix: { value: new Matrix4() },
  uShadowOn: { value: 0 },
  uShadowTexel: { value: 1 / 2048 },
}

export function applyLight(l: LightSetting) {
  const flat = Math.min(1, Math.hypot(l.x, l.y))
  const z = Math.sqrt(Math.max(0, 1 - flat * flat)) * (l.behind ? -1 : 1)
  LIGHT.uLightOn.value = l.on ? 1 : 0
  LIGHT.uLight.value.set(l.x, l.y, z).normalize()
  LIGHT.uDepth.value = l.depth
  LIGHT.uPlaster.value = l.plaster ? 1 : 0
  LIGHT.uPen.value = l.on ? LOOK_CODE[l.look] : 0
}

export function setPixelRatio(r: number) {
  LIGHT.uPixelRatio.value = r
}

/** The lamp's direction in view space (the shadow pass turns it into world space). */
export const lightInView = () => LIGHT.uLight.value

/*
 * Where a locked lamp sits as seen from the current view.
 * The 3D view writes it every frame; the light ball reads it so the sun on the
 * ball always shows where the lamp is from where you are looking.
 */
export interface LampView {
  x: number
  y: number
  behind: boolean
}
let lampView: LampView = { x: DEFAULT_LIGHT.x, y: DEFAULT_LIGHT.y, behind: false }
const lampListeners = new Set<() => void>()

export const lampViewStore = {
  get: () => lampView,
  subscribe(fn: () => void) {
    lampListeners.add(fn)
    return () => lampListeners.delete(fn)
  },
  set(dir: Vector3) {
    const next = { x: dir.x, y: dir.y, behind: dir.z < 0 }
    const moved = Math.abs(next.x - lampView.x) + Math.abs(next.y - lampView.y) > 0.004
    if (!moved && next.behind === lampView.behind) return
    lampView = next
    lampListeners.forEach((fn) => fn())
  },
}

export function setShadow(map: Texture | null, lampClip: Matrix4 | null, size: number) {
  LIGHT.uShadowMap.value = map
  LIGHT.uShadowOn.value = map && lampClip ? 1 : 0
  LIGHT.uShadowTexel.value = 1 / size
  if (lampClip) LIGHT.uShadowMatrix.value.copy(lampClip)
}

const FILL_VERT = /* glsl */ `
attribute vec2 coord;
uniform mat4 uShadowMatrix;
varying vec3 vN;
varying vec2 vC;
varying vec4 vS;
varying vec3 vW;
varying vec3 vV;
void main() {
  vN = normalMatrix * normal;
  vW = (modelMatrix * vec4(position, 1.0)).xyz;
  vC = coord;
  // where this point sits in the lamp's depth picture, nudged off the surface so a form never shades itself
  vS = uShadowMatrix * (modelMatrix * vec4(position + normal * 0.035, 1.0));
  // same order of operations as three's own materials, so the see-through bone pass
  // lands on exactly the same depth as this surface and never flickers through it
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vV = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
}`

const FILL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uInk;
uniform vec3 uPaper;
uniform float uDim;
uniform float uEdge;
uniform float uRing;
uniform float uLightOn;
uniform vec3 uLight;
uniform float uDepth;
uniform float uPlaster;
uniform vec3 uPlasterColor;
uniform vec3 uStudio;
uniform sampler2D uShadowMap;
uniform float uShadowOn;
uniform float uShadowTexel;
uniform float uPen;
uniform vec3 uPenPaper;
uniform vec3 uPenInk;
uniform vec3 uStickerPaper;
uniform vec3 uStickerLine;
uniform vec3 uStickerFill;
uniform float uPixelRatio;
varying vec3 vN;
varying vec2 vC;
varying vec4 vS;
varying vec3 vW;
varying vec3 vV;

// The reference look: a light glued to the camera (top-left, like a drawing),
// soft enough that every plane keeps its colour and the top / side split still reads.
vec3 referenceShade(vec3 n) {
  float d = dot(n, normalize(vec3(-0.5, 0.7, 0.55)));
  float lit = smoothstep(-0.4, 0.95, d);
  vec3 shadow = uColor * vec3(0.66, 0.64, 0.76);
  vec3 light = mix(uColor, vec3(1.0), 0.3);
  vec3 col = mix(shadow, uColor, smoothstep(0.05, 0.5, lit));
  return mix(col, light, smoothstep(0.6, 1.0, lit));
}

// 1 = the lamp reaches this point, 0 = another form is in the way (a cast shadow)
float lampReaches() {
  if (uShadowOn < 0.5) return 1.0;
  vec3 c = vS.xyz / vS.w * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float sum = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float nearest = texture2D(uShadowMap, c.xy + vec2(float(x), float(y)) * uShadowTexel * 1.25).r;
      sum += step(c.z - 0.0015, nearest);
    }
  }
  return sum / 9.0;
}

/*
 * The plaster study: one lamp, and the value structure every cast drawing is built on.
 *
 *   light family                     shadow family
 *   highlight  -> light -> halftone | core shadow -> reflected light
 *                                   | cast shadow (another form blocks the lamp)
 *
 * Values are worked out on a 0 (black) .. 1 (paper white) scale, the way they are
 * judged by eye, then turned into light for the screen at the end.
 */
float plasterValue(vec3 n, out float spec) {
  vec3 L = normalize(uLight);
  float ndl = dot(n, L);
  float reach = lampReaches();

  // the terminator: crisp, like a single lamp on plaster, but not a hard cut
  float lit = smoothstep(-0.05, 0.14, ndl) * reach;

  // light family: halftone where the form turns away, full light where it faces the lamp
  float vLight = mix(0.58, 0.95, smoothstep(0.08, 0.8, ndl));

  // reflected light bounces back from the room on the far side and the table below
  vec3 bounceDir = normalize(vec3(-L.x, -0.7, -L.z * 0.3));
  float bounce = clamp(dot(n, bounceDir), 0.0, 1.0);
  bounce *= bounce;

  // core shadow: the darkest band just past the terminator, before any bounce reaches it
  float intoShadow = smoothstep(0.02, 0.5, -ndl);
  float vForm = 0.15 + 0.17 * bounce * intoShadow;

  // cast shadow on a side that faces the lamp: dark, with a little bounce, no core band
  float vCast = 0.19 + 0.08 * bounce;
  float vShadow = mix(vCast, vForm, smoothstep(0.08, -0.08, ndl));

  float v = mix(vShadow, vLight, lit);

  // a matte plaster sheen - broad and soft, only where the lamp lands
  vec3 h = normalize(L + vec3(0.0, 0.0, 1.0));
  spec = pow(max(dot(n, h), 0.0), 28.0) * 0.1 * lit;

  // the depth slider runs from a soft, flat lamp (0) to a hard one (1)
  float soft = mix(0.7, 0.93, lit);
  return mix(soft, v, uDepth);
}

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

/** Smooth value noise in 3D. */
float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

/*
 * One layer of brush strokes: noise stretched far along dir, so its blotches turn into
 * long dabs of paint. It lives in world space, so the paint stays on the model as you turn it.
 */
float strokes(vec3 dir, float len, float width) {
  vec3 b = normalize(cross(dir, vec3(0.3, 0.9, 0.2)));
  vec3 c = cross(dir, b);
  vec3 q = vec3(dot(vW, dir) / len, dot(vW, b) / width, dot(vW, c) / width);
  return noise3(q) * 0.65 + noise3(q * 2.03 + 7.1) * 0.35;
}

/*
 * The painted look, like acrylic or oil on canvas:
 *   the lamp's value is nudged about by the brush strokes, then laid in as a few flat mixes,
 *     so every change of tone has the ragged edge of a stroke rather than a smooth gradient
 *   cool, darker shadows and warm lights, the way a painter mixes them
 *   each dab mixed a little warmer or cooler than its neighbour
 *   bristle grooves running along each stroke
 * Strokes change direction from patch to patch, like a painter following the form.
 */
vec3 paintShade(vec3 n, vec3 base) {
  float spec;
  float v = plasterValue(n, spec);
  vec3 d1 = normalize(vec3(0.8, 0.55, 0.2));
  vec3 d2 = normalize(vec3(-0.3, 0.9, 0.3));
  float which = smoothstep(-0.35, 0.35, sin(dot(vW, vec3(1.3, 0.7, 1.1)) * 1.6));
  float s = mix(strokes(d1, 0.9, 0.17), strokes(d2, 0.8, 0.16), which);

  // the painter's value: laid in as four mixes, with stroke-shaped edges between them
  float q = clamp(v + (s - 0.5) * 0.5, 0.0, 1.0) * 4.0;
  float edge = fwidth(q) * 1.2 + 0.04;
  float vq = (floor(q) + smoothstep(0.5 - edge, 0.5 + edge, fract(q))) / 4.0;

  vec3 shadowC = base * vec3(0.3, 0.28, 0.46);
  vec3 lightC = mix(base, vec3(1.0, 0.9, 0.7), 0.3);
  vec3 col = mix(mix(shadowC, base, smoothstep(0.0, 0.55, vq)), lightC, smoothstep(0.55, 1.0, vq));

  // each dab a little warmer or cooler
  float mixVar = noise3(vW * 3.1 + 13.0);
  col *= mix(vec3(0.86, 0.96, 1.12), vec3(1.14, 1.0, 0.84), mixVar);

  // bristle grooves along the stroke
  float bristle = mix(strokes(d1, 0.9, 0.018), strokes(d2, 0.8, 0.018), which);
  col *= 0.86 + 0.24 * bristle;
  return col;
}

vec2 turn(vec2 p, float deg) {
  float a = radians(deg);
  return mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
}

/*
 * The manga look, layer by layer (like a comic print):
 *   three flat toon bands - light, mid, shadow
 *   halftone dots in the mid band that swell into the light, so the bands blend like screentone
 *   sketch lines across the shadow band, heavier the deeper it gets
 *   a rim light hugging the silhouette on the lamp's side
 * Dots and lines sit on the screen, the way screentone sits on a printed page.
 */
vec3 mangaShade(vec3 n, vec3 base, vec3 ink) {
  float spec;
  float v = plasterValue(n, spec);
  float aa = fwidth(v) * 1.5 + 0.01;
  float toLight = smoothstep(0.84 - aa, 0.84 + aa, v);
  float toMid = smoothstep(0.42 - aa, 0.42 + aa, v);
  vec3 hi = mix(base, vec3(1.0), 0.32);
  // coloured shadows go warmer and deeper, like printed ink; plaster just goes grey
  vec3 sh = mix(base * vec3(0.55, 0.36, 0.34), base * 0.42, uPlaster);
  vec3 col = mix(sh, mix(base, hi, toLight), toMid);

  vec2 px = gl_FragCoord.xy / uPixelRatio;
  // halftone screen: 7 px cells at 30 degrees
  float cell = 7.0;
  vec2 f = fract(turn(px, 30.0) / cell) - 0.5;
  float d = length(f) * cell;
  float r = smoothstep(0.5, 0.84, v) * cell * 0.52;
  float spot = (1.0 - smoothstep(r - 0.5, r + 0.5, d)) * toMid * (1.0 - toLight);
  col = mix(col, hi, spot);

  // sketch lines: 5 px apart at 120 degrees
  float gap = 5.0;
  float along = abs(fract(turn(px, 120.0).x / gap) - 0.5) * gap;
  float w = 0.35 + smoothstep(0.42, 0.12, v) * 1.2;
  float line = (1.0 - smoothstep(w - 0.5, w + 0.5, along)) * (1.0 - toMid);
  col = mix(col, ink, line * 0.85);

  // rim light: a crisp bright band just inside the outline, on the side the lamp comes from
  vec3 V = normalize(vV);
  float grazing = 1.0 - max(dot(n, V), 0.0);
  vec2 lampSide = uLight.xy / max(length(uLight.xy), 1e-3);
  float facing = smoothstep(-0.1, 0.35, dot(normalize(n.xy + 1e-4), lampSide));
  float rim = smoothstep(0.6, 0.66, grazing) * facing;
  return mix(col, vec3(1.0), rim * 0.9);
}

/*
 * Sticker: a printed sticker, not a lit object. One flat pink, with only a
 * faint deeper pink on the side away from the lamp and a soft paler patch
 * where it faces it, so the forms still read; every line is the same coral.
 */
vec3 stickerShade(vec3 n) {
  float spec;
  float v = plasterValue(n, spec);
  float aa = fwidth(v) * 1.5 + 0.01;
  float lit = smoothstep(0.38 - aa, 0.38 + aa, v);
  float top = smoothstep(0.9 - aa, 0.9 + aa, v);
  vec3 shade = mix(uStickerFill, uStickerLine, 0.16);
  vec3 col = mix(shade, uStickerFill, lit);
  return mix(col, mix(uStickerFill, vec3(1.0), 0.35), top * 0.8);
}

void main() {
  vec3 n = normalize(vN);
  vec3 col;
  vec3 ink = uInk;
  vec3 fade = uPaper;
  if (uLightOn > 0.5) {
    vec3 base = mix(uColor, uPlasterColor, uPlaster);
    if (uPen > 2.5) {
      ink = uStickerLine;
      col = stickerShade(n);
      fade = uStickerPaper;
    } else if (uPen > 1.5) {
      // manga: one black ink for everything
      ink = uPenInk;
      col = mangaShade(n, base, ink);
      fade = uPenPaper;
    } else if (uPen > 0.5) {
      // paint: guide lines are a dark mix of the form's own colour
      ink = base * 0.3;
      col = paintShade(n, base);
      fade = uPenPaper;
    } else {
      float spec;
      float v = plasterValue(n, spec);
      // value (as the eye judges it) -> light on screen
      col = base * pow(v, 2.2) + spec * uDepth;
      // guide lines become pencil; faded forms sink into the studio backdrop
      ink = mix(uInk, vec3(0.06, 0.06, 0.07), uPlaster);
      fade = uStudio;
    }
  } else {
    col = referenceShade(n);
  }

  // ink the edges between planes: wherever the across-strip coordinate is a whole number
  // (the strips of a block run 0..1 and are inked at both edges; carved props also go negative)
  float da = abs(vC.y - floor(vC.y + 0.5)) / max(fwidth(vC.y), 1e-5);
  float edge = 1.0 - smoothstep(0.4, 1.4, da);
  // cross-contour rings at every station
  float fx = abs(fract(vC.x + 0.5) - 0.5);
  float dr = fx / max(fwidth(vC.x), 1e-5);
  float ring = 1.0 - smoothstep(0.5, 1.5, dr);
  col = mix(col, ink, max(edge * uEdge, ring * uRing * mix(1.0, 0.55, uLightOn)));

  col = mix(col, fade, uDim);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`

const OUTLINE_VERT = /* glsl */ `
attribute vec3 onormal;
uniform float uThickness;
uniform float uLightOn;
uniform float uPen;
void main() {
  // under the lamp the outline becomes a thin seam where two forms meet;
  // painted, it is a dark brushed edge whose weight swells and thins along its length
  float pressure = 0.55 + 0.45 * (0.5 + 0.5 * sin(dot(position, vec3(5.1, 3.7, 4.3)))) + 0.35 * sin(dot(position, vec3(-2.3, 6.1, 1.7)));
  // manga outlines are bold and even, like a brush pen
  // sticker lines are thin and even, like a fine liner
  float k = uPen > 2.5 ? 0.9 : uPen > 1.5 ? 1.5 : uPen > 0.5 ? 0.85 * pressure : mix(1.0, 0.5, uLightOn);
  vec3 p = position + onormal * uThickness * k;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`

const OUTLINE_FRAG = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uFill;
uniform vec3 uPaper;
uniform float uDim;
uniform float uLightOn;
uniform float uPlaster;
uniform vec3 uPlasterColor;
uniform vec3 uStudio;
uniform float uPen;
uniform vec3 uPenPaper;
uniform vec3 uPenInk;
uniform vec3 uStickerPaper;
uniform vec3 uStickerLine;
void main() {
  // the seam is the material itself in deep shadow, not a cartoon line
  vec3 seam = mix(uFill, uPlasterColor, uPlaster) * 0.05;
  vec3 col = mix(uInk, seam, uLightOn);
  vec3 back = mix(uPaper, uStudio, uLightOn);
  if (uPen > 0.5) {
    col = uPen > 1.5 ? uPenInk : mix(uFill, uPlasterColor, uPlaster) * vec3(0.26, 0.24, 0.32);
    back = uPenPaper;
  }
  if (uPen > 2.5) {
    col = uStickerLine;
    back = uStickerPaper;
  }
  gl_FragColor = vec4(mix(col, back, uDim), 1.0);
  #include <colorspace_fragment>
}`

export function makeFill(color: Color, ink: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: color.clone() },
      uInk: { value: ink.clone() },
      uPaper: { value: new Color(PAPER) },
      uDim: { value: 0 },
      uEdge: { value: 0 },
      uRing: { value: 0 },
      ...LIGHT,
    },
    vertexShader: FILL_VERT,
    fragmentShader: FILL_FRAG,
  })
}

export function makeOutline(ink: Color, thickness: number, fill: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      ...LIGHT,
      uInk: { value: ink.clone() },
      uFill: { value: fill.clone() },
      uPaper: { value: new Color(PAPER) },
      uDim: { value: 0 },
      uThickness: { value: thickness },
    },
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: BackSide,
  })
}

/** Faint bone that shows through whatever is in front of it. */
export function makeGhost(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: BONE,
    transparent: true,
    opacity: 0.26,
    depthFunc: GreaterDepth,
    depthWrite: false,
    // only show through when clearly behind something, not on the surface itself
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  })
}
