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
/** Manga ink: a warm blue-black. */
export const PEN_INK = '#24232c'
/*
 * Flat colours: one fill and one line colour each. Every fill shares one
 * lightness and one saturation (OKLCH L 0.86, C 0.062), and so does every line
 * (L 0.37, C 0.075) - only the hue changes, so no colour looks louder or darker than another.
 */
export type FlatColour = 'blue' | 'teal' | 'green' | 'peach' | 'pink' | 'violet'
export const FLAT_COLOURS: Record<FlatColour, { fill: string; line: string }> = {
  blue: { fill: '#b0d6f8', line: '#174365' },
  teal: { fill: '#a1dde4', line: '#004a52' },
  green: { fill: '#b8dcb8', line: '#234a26' },
  peach: { fill: '#f0c8a9', line: '#5c3510' },
  pink: { fill: '#f3c1d3', line: '#5e2d42' },
  violet: { fill: '#d7c8f4', line: '#463661' },
}
/** Toned paper: soft charcoal for the shadow family, white chalk for the light family. */
export const CHARCOAL = '#16171d'
export const CHALK = '#fbfaf5'

export type Theme = 'default' | 'dark' | 'light'

/**
 * What sits behind the lit model, for each colour theme. The page draws it (see
 * backdropStyle) and the shader fades dimmed blocks into the same colour, so the two always match.
 *   studio   the plaster study: a lit wall, bright near the lamp and falling off (light, mid, edge)
 *   paper    behind the manga look
 *   flat  behind the flat look
 *   toned    the mid-tone paper the toned-paper look is drawn on
 */
interface Backdrop {
  studio: [string, string, string]
  paper: string
  flat: string
  toned: string
}

export const BACKDROPS: Record<Theme, Backdrop> = {
  default: { studio: ['#b4b2ac', '#93918c', '#6c6a66'], paper: '#f3eee3', flat: '#f3eee8', toned: '#a3a9b4' },
  light: { studio: ['#c4c4c2', '#a2a2a0', '#7a7a78'], paper: '#fafaf8', flat: '#f6f6f4', toned: '#ababa8' },
  dark: { studio: ['#3c3c3c', '#262626', '#111111'], paper: '#141414', flat: '#141414', toned: '#56575c' },
}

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
   * shaded = the plaster study; toned = charcoal and white chalk on mid-tone paper;
   * manga = three toon bands, halftone dots, sketch lines in shadow, a rim light and bold outlines;
   * flat = one plain colour (see flat) and thin, even lines in a deep shade of it, like a printed sticker.
   */
  look: Look
  /** The flat look's colour. */
  flat: FlatColour
}

export type Look = 'shaded' | 'toned' | 'manga' | 'flat'
const LOOK_CODE: Record<Look, number> = { shaded: 0, toned: 1, manga: 2, flat: 3 }

export const DEFAULT_LIGHT: LightSetting = { on: false, x: -0.72, y: 0.52, behind: false, depth: 0.9, plaster: true, locked: false, look: 'shaded', flat: 'blue' }

/** One set of uniforms shared by every block, so a single write relights the whole model. */
const LIGHT = {
  uLightOn: { value: 0 },
  /** Light direction in view space - the light rides on the camera. */
  uLight: { value: new Vector3(-0.72, 0.52, 0.46) },
  uDepth: { value: 0.9 },
  uPlaster: { value: 1 },
  uPlasterColor: { value: new Color(PLASTER) },
  uStudio: { value: new Color(BACKDROPS.default.studio[1]) },
  /** 0 = shaded, 1 = toned, 2 = manga, 3 = flat. */
  uPen: { value: 0 },
  /** Screen pixels per CSS pixel, so halftone dots and sketch lines keep their size on any screen. */
  uPixelRatio: { value: 1 },
  uPenPaper: { value: new Color(BACKDROPS.default.paper) },
  uPenInk: { value: new Color(PEN_INK) },
  uFlatPaper: { value: new Color(BACKDROPS.default.flat) },
  uFlatLine: { value: new Color(FLAT_COLOURS.blue.line) },
  uFlatFill: { value: new Color(FLAT_COLOURS.blue.fill) },
  uTonedPaper: { value: new Color(BACKDROPS.default.toned) },
  uCharcoal: { value: new Color(CHARCOAL) },
  uChalk: { value: new Color(CHALK) },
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
  LIGHT.uFlatFill.value.set(FLAT_COLOURS[l.flat].fill)
  LIGHT.uFlatLine.value.set(FLAT_COLOURS[l.flat].line)
}

/** Points the shader's backdrops at the chosen colour theme. */
export function setBackdrop(theme: Theme) {
  const b = BACKDROPS[theme]
  LIGHT.uStudio.value.set(b.studio[1])
  LIGHT.uPenPaper.value.set(b.paper)
  LIGHT.uFlatPaper.value.set(b.flat)
  LIGHT.uTonedPaper.value.set(b.toned)
}

/** The stage background behind the lit model, for a theme and look. */
export function backdropStyle(theme: Theme, look: Look): { backgroundColor: string; backgroundImage: string } {
  const b = BACKDROPS[theme]
  if (look === 'shaded') {
    const [light, mid, edge] = b.studio
    return { backgroundColor: mid, backgroundImage: `radial-gradient(ellipse at 35% 28%, ${light} 0%, ${mid} 45%, ${edge} 100%)` }
  }
  const flat = look === 'toned' ? b.toned : look === 'flat' ? b.flat : b.paper
  return { backgroundColor: flat, backgroundImage: 'none' }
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
uniform vec3 uFlatPaper;
uniform vec3 uFlatLine;
uniform vec3 uFlatFill;
uniform vec3 uTonedPaper;
uniform vec3 uCharcoal;
uniform vec3 uChalk;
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

vec2 turn(vec2 p, float deg) {
  float a = radians(deg);
  return mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
}

/** 1 on a hatch line, 0 between: lines gap px apart at angle deg, w px wide, kept crisp at any size. */
float hatch(vec2 px, float deg, float gap, float w) {
  float along = abs(fract(turn(px, deg).x / gap) - 0.5) * gap;
  return 1.0 - smoothstep(w - 0.5, w + 0.5, along);
}

/*
 * Toned paper: the academic drawing on mid-grey paper. The paper itself is the halftone,
 * so only two things are drawn on it:
 *   the shadow family in charcoal - a soft smudge, then hatching that thickens and crosses
 *     as the shadow deepens; the core shadow gets the most
 *   the light family in white chalk - strokes that close up into solid chalk at the highlight
 * Both catch on the tooth of the paper, so neither is ever a perfectly flat fill.
 */
vec3 tonedShade(vec3 n, vec3 base) {
  float spec;
  float v = plasterValue(n, spec);
  vec2 px = gl_FragCoord.xy / uPixelRatio;

  // the paper: plaster leaves it bare; colour tints it with the block's own hue
  vec3 paper = mix(mix(uTonedPaper, base, 0.42), uTonedPaper, uPlaster);

  // the tooth of the paper: a fine grain the media catch on, plus a broader drift in the hand
  float tooth = hash3(vec3(floor(px * 0.75), 3.0));
  float drift = noise3(vW * 2.3) * 0.6 + noise3(vW * 7.1 + 4.0) * 0.4;

  // charcoal: smudge first, then one layer of hatching, then a cross layer in the deepest shadow
  float dark = smoothstep(0.56, 0.18, v);
  float smudge = dark * (0.4 + 0.3 * drift);
  float h1 = hatch(px, 118.0, 4.5, 0.4 + dark * 1.3) * smoothstep(0.62, 0.45, v);
  float h2 = hatch(px, 62.0, 5.5, 0.3 + dark * 1.0) * smoothstep(0.34, 0.18, v);
  float charcoal = clamp(max(smudge, max(h1, h2) * 0.9) * mix(0.75, 1.0, tooth), 0.0, 0.95);

  // chalk: strokes in the light, closing up into a solid patch at the highlight
  float lightAmt = smoothstep(0.84, 0.95, v);
  float c1 = hatch(px, 28.0, 4.0, 0.25 + lightAmt * 1.5) * smoothstep(0.8, 0.88, v);
  float solid = smoothstep(0.93, 0.98, v + spec * 2.0);
  float chalk = clamp(max(c1 * 0.85, solid) * mix(0.55, 1.0, tooth) * (0.8 + 0.2 * drift), 0.0, 1.0);

  vec3 col = mix(paper, uCharcoal, charcoal);
  return mix(col, uChalk, chalk);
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
 * Flat: like a printed sticker, not a lit object. One plain colour, with only a
 * faint deeper shade on the side away from the lamp and a soft paler patch
 * where it faces it, so the forms still read; every line is the same deep shade.
 */
vec3 flatShade(vec3 n) {
  float spec;
  float v = plasterValue(n, spec);
  float aa = fwidth(v) * 1.5 + 0.01;
  float lit = smoothstep(0.38 - aa, 0.38 + aa, v);
  float top = smoothstep(0.9 - aa, 0.9 + aa, v);
  vec3 shade = mix(uFlatFill, uFlatLine, 0.16);
  vec3 col = mix(shade, uFlatFill, lit);
  return mix(col, mix(uFlatFill, vec3(1.0), 0.35), top * 0.8);
}

void main() {
  vec3 n = normalize(vN);
  vec3 col;
  vec3 ink = uInk;
  vec3 fade = uPaper;
  if (uLightOn > 0.5) {
    vec3 base = mix(uColor, uPlasterColor, uPlaster);
    if (uPen > 2.5) {
      ink = uFlatLine;
      col = flatShade(n);
      fade = uFlatPaper;
    } else if (uPen > 1.5) {
      // manga: one black ink for everything
      ink = uPenInk;
      col = mangaShade(n, base, ink);
      fade = uPenPaper;
    } else if (uPen > 0.5) {
      // toned paper: every line is charcoal
      ink = uCharcoal;
      col = tonedShade(n, base);
      fade = uTonedPaper;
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
  // manga outlines are bold and even, like a brush pen
  // flat lines are thin and even, like a fine liner; toned paper gets a firm charcoal contour
  float k = uPen > 2.5 ? 0.9 : uPen > 1.5 ? 1.5 : uPen > 0.5 ? 1.0 : mix(1.0, 0.5, uLightOn);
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
uniform vec3 uFlatPaper;
uniform vec3 uFlatLine;
uniform vec3 uTonedPaper;
uniform vec3 uCharcoal;
void main() {
  // the seam is the material itself in deep shadow, not a cartoon line
  vec3 seam = mix(uFill, uPlasterColor, uPlaster) * 0.05;
  vec3 col = mix(uInk, seam, uLightOn);
  vec3 back = mix(uPaper, uStudio, uLightOn);
  if (uPen > 0.5) {
    col = uPen > 1.5 ? uPenInk : uCharcoal;
    back = uPen > 1.5 ? uPenPaper : uTonedPaper;
  }
  if (uPen > 2.5) {
    col = uFlatLine;
    back = uFlatPaper;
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
