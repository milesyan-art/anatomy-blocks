import { Matrix4, Quaternion, Vector3 } from 'three'
import {
  DEG,
  P,
  makeFrames,
  mirrorPoint,
  mirrorSkin,
  mul,
  rotAbout,
  rotX,
  rotY,
  rotZ,
  translate,
} from '../engine/frames'
import type { GroupDef, LessonDef, PathPoint, Pose, RigDef, SkinDef, SkinPoint, SweepDef, Vec3 } from '../engine/types'
import { mirrorSolid } from '../engine/solid'
import { resize } from './body'
import { CARRY, ELBOW_Y, armRig, elbowHalf } from './arm'
import { WRIST, humerusSolid, radiusSolid, ulnaSolid } from './armBones'
import { relaxedHand } from './hand'
import { handBones } from './handBones'
import { CARRY_FEMALE, LUMBAR, RIBS_X, RIBS_Z, WAIST_X, toFemalePelvis } from './female'
import { FEMALE_TOP_Y, femalePelvisSolid, pelvisBlocks } from './pelvis'
import { SHOULDER, cervicalSolids, clavicleSolid, lumbarSolids, onCage, ribCageSolid, scapulaSolid } from './torsoBones'

/*
 * Torso, facing +Z.   +X = the figure's left   +Y = up
 * The origin sits between the two hip joints. Rib cage spans y = 2 ... 5.
 *
 * Frames
 *   pelvis    hip block (never moves)
 *   w@k       waist, turned by k x the bend / lean / twist   (0 = pelvis ... 1 = ribs)
 *   ribs      rib cage (= w@1); the neck vertebrae and the head ride along
 *   clavL/R   collarbone, lifted at the breastbone joint as the arm goes up
 *   scapL/R   shoulder blade: hangs off the collarbone's tip and turns its socket upward
 *   shL/shR   shoulder joint: carried by the blade, still square to the ribs
 *   humL@k    the shoulder joint turned by k x the arm's swing, for flesh that wraps
 *             the joint (0 = square to the ribs ... 1 = with the arm)
 *   armL/R    upper arm, hanging slightly away from the body (or raised)
 *
 * The collarbone, blade and shoulder frames are all identity (in rib space) at rest,
 * so their stations are written in the same coordinates as the ribs.
 * Everything is modelled on the left (+X) and mirrored.
 */

export const WAIST: [number, number, number] = [0, 1.6, -0.35]
/** The collarbone's inner end, where it meets the breastbone. */
const COLLAR_ROOT: [number, number, number] = [0.13, 4.92, 0.62]
/** The tip of the shoulder (acromion), where the collarbone holds the shoulder blade. */
const ACROMION: [number, number, number] = [1.85, 4.98, -0.06]
/** How far the arm hangs away from the body at rest, in degrees. */
export const ARM_HANG = 15
const ARM_OUT = ARM_HANG * DEG
/*
 * The arm lifts in the plane of the shoulder blade, a little forward of straight out
 * to the side - the natural way to raise an arm.
 */
const LIFT_AXIS = new Vector3(-0.4, 0, 0.92).normalize()
/** How far the arm can lift above its resting hang. */
export const LIFT_MAX = 180 - ARM_HANG
/** The collarbone hinges up about a level line square to itself; this far with the arm overhead. */
const COLLAR_AXIS = new Vector3(0.35, 0, 0.94).normalize()
const COLLAR_LIFT = 20 * DEG
/*
 * The shoulder blade, hanging from the tip of the collarbone, turns so the socket faces
 * up: its lower tip swings out and round the side of the ribs, while the top corner
 * by the spine drops a little. Where those two corners sit with the arm overhead:
 */
const BLADE_TOP: [number, number, number] = [1.08, 4.72, -0.76]
const BLADE_TIP: [number, number, number] = [0.86, 3.38, -0.9]
const BLADE_TOP_UP: [number, number, number] = [0.95, 4.6, -0.8]
const BLADE_TIP_UP: [number, number, number] = [1.3, 3.62, -0.42]
const IDENTITY = new Matrix4()
/** Mirror across the midline, to turn a left-side transform into the right one. */
const FLIP = new Matrix4().makeScale(-1, 1, 1)

/** A station's key shape for the arms raised all the way. */
const armsUp = (p: Vec3, w: number, h: number) => ({ alt: { drive: 'arms', p, w, h } })

const FRONT: PathPoint['n'] = [0, 0, 1]
const BACK: PathPoint['n'] = [0, 0, -1]
const OUT: PathPoint['n'] = [1, 0, 0]


/*
 * The flank is not swept like the other blocks: it has to hug the ribs, pinch in at
 * the waist and settle on the hip bone, and a block pushed along a path creases
 * where those meet. It is a skin instead - a smooth pad pinned to the outline of the
 * trunk - so each body only has to say what its outline is.
 *
 * The trunk seen from above, at a few heights, as a slightly boxy oval:
 *   y, half width, z of the front, z of the back, z of the widest point, thickness of the pad
 */
type Trunk = [number, number, number, number, number, number][]

const TRUNK: Trunk = [
  [3.45, 1.445, 1.08, -1.02, -0.02, 0.06],
  [2.85, 1.41, 1.08, -1.02, -0.04, 0.08],
  [2.45, 1.33, 1.06, -1.0, -0.06, 0.11],
  [2.05, 1.27, 1.03, -0.98, -0.08, 0.13],
  [1.78, 1.31, 1.0, -0.98, -0.1, 0.12],
  // from here down the outline is the hip bone itself: its rim, then its front point
  [1.5, 1.43, 0.98, -0.98, -0.12, 0.08],
  [1.26, 1.39, 0.95, -0.96, -0.1, 0.08],
  [0.81, 1.37, 0.9, -0.95, -0.1, 0.07],
  [0.38, 1.3, 0.8, -0.95, -0.1, 0.05],
  [0.0, 1.1, 0.68, -0.95, -0.1, 0.04],
]

/*
 * The female trunk: narrower ribs, a narrower and longer waist (the waist frames stretch
 * it, see `waistFrame`), and below the crest the outline of the wider, lower female
 * pelvis. The flank pad is thinner and does not roll over the crest the way the male
 * obliques do - the width there is bone and the fat over the hips.
 */
const TRUNK_FEMALE: Trunk = [
  [3.45, 1.26, 1.0, -0.95, -0.02, 0.05],
  [2.85, 1.23, 1.0, -0.95, -0.04, 0.06],
  [2.45, 1.12, 0.97, -0.94, -0.06, 0.08],
  [2.15, 1.03, 0.94, -0.93, -0.08, 0.09],
  [1.8, 1.09, 0.92, -0.94, -0.1, 0.09],
  [1.4, 1.36, 0.9, -0.96, -0.12, 0.06],
  [1.17, 1.4, 0.89, -0.96, -0.1, 0.06],
  [0.75, 1.43, 0.88, -0.95, -0.1, 0.06],
  [0.35, 1.4, 0.8, -0.95, -0.1, 0.045],
  [0.0, 1.2, 0.68, -0.95, -0.1, 0.035],
]

/** How boxy the oval is (1 = a true oval; smaller = flatter front, side and back). */
const TRUNK_SQUARE = 0.8

/**
 * The columns of the flank's grid, from the edge of the abs round to the back.
 * Each is: angle round the trunk and height at its top, then at its bottom
 * (degrees; 90 = front, 0 = straight out to the side, -90 = back).
 *
 * The bottom ends trace the rim of the hip bone from the back to its front point,
 * then run down the groin line - so the rows of the grid fan down and forward,
 * the way the muscle's fibres do ("hands in pockets").
 */
const FLANK: [number, number, number, number][] = [
  [68, 3.42, 84, 0.0],
  [50, 3.36, 64, 0.38],
  [33, 3.28, 33, 0.81],
  [15, 3.2, 13, 1.19],
  [-5, 3.12, -6, 1.46],
  [-26, 3.05, -28, 1.5],
  [-46, 3.0, -50, 1.5],
  // far enough round to tuck under the spine columns, so the back never shows a gap
  [-70, 2.95, -73, 1.46],
]
const FLANK_ROWS = 7

/** A point on the outline of the trunk: `deg` round it, at height y. Rides the waist by its height. */
function onTrunk(trunk: Trunk, deg: number, y: number): SkinPoint {
  let i = 0
  while (i < trunk.length - 2 && y < trunk[i + 1][0]) i++
  const a = trunk[i]
  const b = trunk[i + 1]
  const t = Math.min(1, Math.max(0, (y - a[0]) / (b[0] - a[0])))
  const at = (k: number) => a[k] + (b[k] - a[k]) * t
  const [half, front, back, mid, h] = [at(1), at(2), at(3), at(4), at(5)]
  const th = deg * DEG
  const c = Math.pow(Math.abs(Math.cos(th)), TRUNK_SQUARE)
  const s = Math.pow(Math.abs(Math.sin(th)), TRUNK_SQUARE)
  const z = th >= 0 ? mid + (front - mid) * s : mid - (mid - back) * s
  // the waist turns a little at a time, from the hip bone (0) up to the ribs (1)
  const k = Math.round(Math.min(1, Math.max(0, (y - 1.2) / (3.05 - 1.2))) * 100) / 100
  return { f: k === 0 ? 'pelvis' : k === 1 ? 'ribs' : `w@${k}`, p: [half * c, y, z], h }
}

/** The flank pad on a trunk outline; `rimY` lowers the hip-bone end (the lower female pelvis). */
function flank(trunk: Trunk, rimY = 1): SkinDef {
  return {
    rows: Array.from({ length: FLANK_ROWS }, (_, r) => {
      const t = r / (FLANK_ROWS - 1)
      return FLANK.map(([a0, y0, a1, y1]) => onTrunk(trunk, a0 + (a1 - a0) * t, y0 + (y1 * rimY - y0) * t))
    }),
    // five planes round the waist, like the strips of a swept sheet
    lines: [1.5, 3, 4.5, 6],
    label: [2, 3],
  }
}

/*
 * Trapezius, built the way sculptors block it in: two pieces a side.
 *
 *   upper   the neck and shoulder slope: from the skull and the back of the neck to the
 *           outer third of the collarbone and the shoulder tip (acromion). Thick, and seen
 *           from the front as the slope from neck to shoulder.
 *   lower   the kite's half: from the spine (C7 down to T12) across and up to the ridge of
 *           the shoulder blade, its lower fibres gathering onto the ridge's root. Thin.
 *
 * The two meet along a line from the base of the neck (C7) to the shoulder tip. Between
 * the left and right halves, around C7, the muscle gives way to a flat diamond of tendon
 * (see `TRAP_DIAMOND`).
 * Each row of a grid is one band of fibres, from where it ends on the shoulder (left) to
 * where it starts on the spine (right). The shoulder ends ride the collarbone and the
 * blade, so shrugging and raising the arms bunch the neck slope up.
 */
const T = (f: string, x: number, y: number, z: number, h: number): SkinPoint => ({ f, p: [x, y, z], h })
/** The line the two pieces share: base of the neck (beside C7) out to the back of the shoulder tip. */
const TRAP_SPLIT: SkinPoint[] = [
  T('scapL', 1.78, 5.0, -0.46, 0.05),
  T('scapL', 1.42, 5.0, -0.84, 0.08),
  T('ribs', 1.0, 5.04, -0.98, 0.1),
  T('ribs', 0.56, 5.14, -1.02, 0.09),
  // the side corner of the tendon diamond
  T('ribs', 0.19, 5.24, -1.0, 0.06),
]
function trapeziusUpper(): SkinDef {
  return {
    rows: [
      // the front edge: outer third of the collarbone up the side of the neck to the skull
      [T('clavL', 1.3, 5.15, 0.3, 0.05), T('clavL', 1.02, 5.3, 0.1, 0.12), T('ribs', 0.74, 5.5, -0.1, 0.17), T('ribs', 0.54, 5.82, -0.26, 0.15), T('ribs', 0.34, 6.12, -0.36, 0.08)],
      [T('clavL', 1.68, 5.13, 0.0, 0.06), T('clavL', 1.3, 5.32, -0.24, 0.16), T('ribs', 0.84, 5.54, -0.44, 0.2), T('ribs', 0.44, 5.84, -0.57, 0.15), T('ribs', 0.0, 6.08, -0.6, 0.07)],
      // down the back of the neck to the top of the diamond
      [T('scapL', 1.86, 5.07, -0.24, 0.05), T('scapL', 1.44, 5.2, -0.52, 0.14), T('ribs', 0.92, 5.36, -0.72, 0.16), T('ribs', 0.46, 5.54, -0.8, 0.13), T('ribs', 0.02, 5.74, -0.8, 0.08)],
      TRAP_SPLIT,
    ],
    // where the neck turns down into the shoulder slope
    lines: [2],
    rings: [],
    round: 0.4,
    label: [1, 2],
  }
}
function trapeziusLower(): SkinDef {
  return {
    rows: [
      TRAP_SPLIT,
      // the middle fibres: the top chest vertebrae straight across to the ridge
      [T('scapL', 1.46, 4.88, -0.84, 0.04), T('scapL', 1.16, 4.79, -1.02, 0.06), T('ribs', 0.78, 4.68, -1.1, 0.07), T('ribs', 0.4, 4.6, -1.12, 0.06), T('ribs', 0.0, 4.6, -1.1, 0.05)],
      // the lower fibres climb to the root of the ridge: the kite's long tail
      [T('scapL', 0.98, 4.62, -1.06, 0.04), T('scapL', 0.86, 4.4, -1.1, 0.05), T('ribs', 0.62, 4.06, -1.13, 0.05), T('ribs', 0.34, 3.74, -1.15, 0.05), T('ribs', 0.0, 3.5, -1.14, 0.04)],
      // its bottom edge: from the root of the ridge down to T12, over the top of the lats
      [T('scapL', 0.8, 4.48, -1.07, 0.03), T('scapL', 0.7, 4.12, -1.11, 0.035), T('ribs', 0.52, 3.6, -1.15, 0.035), T('ribs', 0.28, 3.02, -1.14, 0.035), T('ribs', 0.0, 2.52, -1.13, 0.03)],
    ],
    lines: [2],
    // between the middle and the lower fibres
    rings: [1],
    round: 0.35,
    label: [1, 2],
  }
}
/** The flat diamond of tendon round C7, between the left and right upper pieces (on the midline). */
const TRAP_DIAMOND: SweepDef = {
  id: 'trap-tendon',
  group: 'traps',
  kind: 'tendon',
  section: 'sheet',
  path: [
    P('ribs', 0, 5.8, -0.76, 0.01, 0.02, { n: BACK }),
    P('ribs', 0, 5.52, -0.88, 0.12, 0.035, { n: BACK }),
    P('ribs', 0, 5.24, -0.96, 0.2, 0.035, { n: BACK }),
    P('ribs', 0, 4.94, -1.04, 0.12, 0.035, { n: BACK }),
    P('ribs', 0, 4.64, -1.07, 0.01, 0.02, { n: BACK }),
  ],
}

/*
 * Serratus anterior: from the outer faces of the upper eight or nine ribs it runs back
 * round the cage, under the shoulder blade, to the blade's inner edge. What you see is
 * the front end: a fan of finger slips on the side of the ribs, below the armpit,
 * coming out from under the front edge of the lat (which it pushes outward from beneath).
 * The fingers point forward and DOWN; each tip sits on its own rib, so the tips step
 * down and forward along a curve, and the lower ones dovetail with the obliques.
 */
/** A skin point on the rib cage: height y, `deg` forward of straight out to the side, `h` thick (on top of the ribs). */
function onRibs(y: number, deg: number, h: number): SkinPoint {
  return { f: 'ribs', p: onCage(y, (90 + deg) * DEG, -h), h }
}
/**
 * The fingers, top to bottom: height of the tip, how far forward it reaches (degrees),
 * and how much higher its root is, under the lat - the lower fingers slope more steeply.
 */
const SERRATUS_FINGERS: [number, number, number][] = [
  [4.14, 22, 0.3],
  [3.88, 30, 0.38],
  [3.62, 37, 0.45],
  [3.36, 43, 0.52],
  [3.1, 48, 0.58],
]
/*
 * One flat pad on the side of the ribs. Its rows alternate tip / notch, so the front
 * edge is the row of fingers, and the ink lines run along the notches between them.
 * Each row is one finger's line: down and forward from under the lat to its tip.
 * Columns run front to back (to the right, seen from outside).
 */
function serratus(): SkinDef {
  const row = (y: number, front: number, slant: number, h: number): SkinPoint[] => [
    onRibs(y, front, h * 0.75),
    onRibs(y + slant * 0.33, front * 0.64, h),
    onRibs(y + slant * 0.67, front * 0.28, h),
    onRibs(y + slant, -8, h * 0.6),
  ]
  // the top slips, up in the armpit under the chest muscle
  const rows: SkinPoint[][] = [row(4.66, 4, 0.12, 0.035), row(4.4, 12, 0.22, 0.05)]
  const rings: number[] = []
  SERRATUS_FINGERS.forEach(([y, deg, slant], i) => {
    rows.push(row(y, deg, slant, 0.08))
    const next = SERRATUS_FINGERS[i + 1]
    // the notch: halfway down to the next tip, set well back between the two fingers
    if (next) {
      rings.push(rows.length)
      rows.push(row((y + next[0]) / 2, (deg + next[1]) / 2 - 11, (slant + next[2]) / 2, 0.065))
    }
  })
  // under the last finger, tucked in above the obliques
  rows.push(row(2.94, 30, 0.5, 0.035))
  return { rows, rings, round: 0.6, label: [4, 1] }
}

/*
 * Latissimus dorsi: the broadest muscle of the back. One fan-shaped sheet from a long
 * origin - the spine from T7 down to T12, then the lumbar fascia beside the spine
 * columns, then the back of the hip crest - whose fibres all converge on the armpit,
 * where they roll into the back fold of the armpit and end on the front of the arm bone.
 *   - its top edge runs almost level from T7 out across the lower tip of the shoulder
 *     blade (holding the tip down), then turns up into the armpit;
 *   - its outer edge climbs the side of the waist from the hip crest to the armpit,
 *     which gives the back its V;
 *   - its upper inner corner slides under the lower trapezius.
 * Each row of the grid is one band of fibres, from the arm (left) to where it starts
 * (right); rows run from the top edge down to the outer edge.
 */
/** A lat point on the trunk: the frame follows the waist by height, like the obliques. */
function onWaist(x: number, y: number, z: number, h: number): SkinPoint {
  const k = Math.round(Math.min(1, Math.max(0, (y - 1.2) / (3.05 - 1.2))) * 100) / 100
  return { f: k === 0 ? 'pelvis' : k === 1 ? 'ribs' : `w@${k}`, p: [x, y, z], h }
}
/**
 * A point of the back fold of the armpit (or over the blade's lower tip). It rides the
 * shoulder blade, whose tip swings out round the ribs as the arm goes up - so the fold
 * climbs the side wall with it instead of flaring out in the air.
 */
const onFold = (x: number, y: number, z: number, h: number): SkinPoint => ({ f: 'scapL', p: [x, y, z], h })
const onArm = (x: number, y: number, z: number, h: number): SkinPoint => ({ f: 'armL', p: [x, y, z], h })
function latissimus(): SkinDef {
  return {
    rows: [
      // the top edge: from T7, level across the tip of the shoulder blade, up into the armpit
      [onArm(-0.16, -0.5, -0.12, 0.06), onFold(1.4, 4.04, -0.86, 0.18), onFold(0.98, 3.56, -1.04, 0.06), onWaist(0.48, 3.52, -1.08, 0.04), onWaist(0.0, 3.56, -1.1, 0.025)],
      [onArm(-0.17, -0.56, -0.07, 0.06), onFold(1.55, 3.9, -0.72, 0.22), onWaist(1.06, 3.32, -0.98, 0.09), onWaist(0.52, 3.08, -1.08, 0.05), onWaist(0.0, 2.98, -1.1, 0.025)],
      // from T12, then from the fascia just beside the spine columns
      [onArm(-0.17, -0.62, -0.02, 0.06), onFold(1.66, 3.72, -0.56, 0.24), onWaist(1.06, 3.08, -0.9, 0.1), onWaist(0.62, 2.68, -1.04, 0.06), onWaist(0.06, 2.45, -1.09, 0.03)],
      [onArm(-0.17, -0.67, 0.03, 0.06), onFold(1.74, 3.66, -0.44, 0.24), onWaist(1.19, 2.78, -0.81, 0.1), onWaist(0.94, 2.25, -0.87, 0.06), onWaist(0.6, 1.88, -1.06, 0.03)],
      // from the back of the hip crest
      [onArm(-0.16, -0.72, 0.07, 0.06), onFold(1.77, 3.64, -0.36, 0.22), onWaist(1.32, 2.65, -0.63, 0.1), onWaist(1.13, 2.02, -0.7, 0.06), onWaist(0.94, 1.48, -0.88, 0.03)],
      // the outer edge, up the side of the waist
      [onArm(-0.15, -0.76, 0.11, 0.06), onFold(1.8, 3.6, -0.24, 0.2), onWaist(1.42, 2.65, -0.42, 0.1), onWaist(1.26, 2.05, -0.49, 0.06), onWaist(1.29, 1.5, -0.63, 0.03)],
    ],
    // where the sheet on the back turns into the fold of the armpit
    lines: [1.6],
    rings: [2, 4],
    round: 0.45,
    label: [2, 2],
  }
}

/*
 * Pectoralis major: a fan. A long origin - the inner half of the collarbone, the whole
 * breastbone and the 6th rib cartilage - gathers into a short, flat tendon on the front
 * of the arm bone. So the lower edge climbs from the bottom of the breastbone to the
 * armpit, and the outer part rolls into the thick front fold of the armpit.
 * Each row is one band of fibres, from where it starts (left, at the midline) to the arm
 * (right); rows run from the collarbone part down to the lower edge. The ring between
 * rows 1 and 2 is the split between the collarbone part and the breastbone part.
 */
const C = (x: number, y: number, z: number, h: number): SkinPoint => ({ f: 'ribs', p: [x, y, z], h })
const onArmFront = (x: number, y: number, z: number, h: number): SkinPoint => ({ f: 'armL', p: [x, y, z], h })
function pectoralis(): SkinDef {
  return {
    rows: [
      // collarbone part: from the middle of the collarbone, under the deltoid, to the arm
      [C(0.82, 4.96, 0.8, 0.08), C(1.06, 4.88, 0.77, 0.12), C(1.25, 4.74, 0.72, 0.14), C(1.5, 4.62, 0.62, 0.14), onArmFront(0.14, -0.4, 0.16, 0.07)],
      [C(0.42, 4.98, 0.84, 0.1), C(0.78, 4.8, 1.08, 0.2), C(1.15, 4.62, 1.04, 0.22), C(1.5, 4.5, 0.9, 0.2), onArmFront(0.14, -0.5, 0.18, 0.08)],
      // breastbone part: from the top of the breastbone ...
      [C(0.13, 4.86, 0.9, 0.12), C(0.55, 4.57, 1.24, 0.28), C(1.0, 4.46, 1.22, 0.3), C(1.48, 4.38, 1.02, 0.26), onArmFront(0.13, -0.6, 0.18, 0.09)],
      [C(0.1, 4.25, 1.1, 0.15), C(0.5, 4.2, 1.3, 0.3), C(0.96, 4.24, 1.25, 0.32), C(1.45, 4.26, 1.04, 0.3), onArmFront(0.12, -0.68, 0.17, 0.1)],
      [C(0.1, 3.82, 1.1, 0.14), C(0.48, 3.8, 1.24, 0.28), C(0.94, 3.96, 1.2, 0.32), C(1.42, 4.14, 1.0, 0.32), onArmFront(0.1, -0.76, 0.15, 0.1)],
      // ... down to the 6th rib cartilage: the lower edge, climbing to the armpit fold
      [C(0.36, 3.56, 1.12, 0.06), C(0.68, 3.6, 1.16, 0.14), C(1.02, 3.76, 1.08, 0.2), C(1.38, 4.04, 0.92, 0.26), onArmFront(0.07, -0.82, 0.12, 0.08)],
    ],
    // where the front of the chest turns into the armpit fold
    lines: [2.4],
    rings: [1.5],
    round: 0.4,
    label: [3, 1],
  }
}

/*
 * Rhomboids: a thin sheet from the spine (C7 to T5) down and out to the inner edge of the
 * shoulder blade. It lies under the trapezius and shows only in the little gap between
 * the trapezius, the lat and the blade (the "triangle of auscultation").
 * Columns run from the blade (left, seen from behind) to the spine; rows run down.
 */
function rhomboids(): SkinDef {
  const B = (x: number, y: number, z: number, h: number): SkinPoint => ({ f: 'scapL', p: [x, y, z], h })
  return {
    rows: [
      [B(0.68, 4.74, -1.02, 0.03), C(0.34, 5.0, -1.03, 0.03), C(0.0, 5.3, -0.97, 0.02)],
      [B(0.7, 4.5, -1.03, 0.035), C(0.36, 4.72, -1.06, 0.035), C(0.0, 4.95, -1.04, 0.03)],
      [B(0.76, 4.0, -1.01, 0.04), C(0.4, 4.3, -1.06, 0.04), C(0.0, 4.6, -1.06, 0.03)],
      // the lowest fibres, from T5 to the blade's lower tip
      [B(0.86, 3.45, -0.98, 0.04), C(0.45, 3.85, -1.05, 0.04), C(0.0, 4.2, -1.06, 0.03)],
    ],
    // minor above, major below
    rings: [1],
    round: 0.5,
    label: [2, 0],
  }
}

/** Things that sit on the midline (not mirrored). */
export const middle: SweepDef[] = [
  ...pelvisBlocks(),
  // the rib cage with the thoracic spine and the breastbone, and the five lumbar
  // vertebrae below it, each riding its share of the bend (see torsoBones.ts)
  { id: 'ribcage', group: 'bone', kind: 'bone', path: [], solid: ribCageSolid() },
  ...lumbarSolids().map(({ id, solid }): SweepDef => ({ id, group: 'bone', kind: 'bone', path: [], solid })),
  // the neck vertebrae, finishing the spine up under the skull (see torsoBones.ts)
  ...cervicalSolids().map(({ id, solid }): SweepDef => ({ id, group: 'bone', kind: 'bone', path: [], solid })),
  {
    // the head alone - the neck is its vertebrae and muscles now, not a tube.
    // Male: a box - a broad, square jaw carried well forward, a flat brow, a squarish skull.
    id: 'head',
    group: 'head',
    kind: 'prop',
    section: 'crate',
    path: [
      P('ribs', 0, 6.0, 0.17, 0.46, 0.5, { n: FRONT }),
      P('ribs', 0, 6.55, 0.17, 0.59, 0.71, { n: FRONT }),
      P('ribs', 0, 7.2, 0.1, 0.6, 0.75, { n: FRONT }),
      P('ribs', 0, 7.66, 0.03, 0.5, 0.62, { n: FRONT }),
      P('ribs', 0, 7.88, -0.02, 0.26, 0.34, { n: FRONT }),
    ],
  },
  // the tendon diamond between the two trapezius muscles, round C7
  TRAP_DIAMOND,

]

/*
 * The whole arm, borrowed from the arm lesson: forearm bones, the hand, and the muscles
 * of the upper arm and forearm - so raising the arms shows what they do. The torso's arm
 * hangs straight at the elbow (with its natural carrying angle), palm forward; the
 * forearm's frames (`foreL`, `radL`, `handL`, `handL/<finger bone>`) are worked out
 * in `armFrame`. Muscle tops on the shoulder blade are moved into the trunk's space.
 */
export const ARM_MUSCLES = new Set([
  'brachialis',
  'biceps',
  'triceps-medial',
  'triceps-long',
  'triceps-lateral',
  'triceps-tendon',
  'flexors',
  'extensors',
  'ridge',
])
const FROM_ARM: Record<string, string> = { hum: 'armL', elb: 'elbL', fa: 'foreL', rad: 'radL', hand: 'handL' }
const fromArm = (pt: PathPoint): PathPoint => {
  const base = pt.f.replace(/@.*/, '')
  if (base === 'sh') return { ...pt, f: 'scapL', p: [pt.p[0] + SHOULDER[0], pt.p[1] + SHOULDER[1], pt.p[2] + SHOULDER[2]] }
  return { ...pt, f: FROM_ARM[base] ?? 'armL' }
}
/** A hand bone's frame on the torso's left hand. */
const handFrame = (f: string) => (f === 'palm' ? 'handL' : `handL/${f}`)
const wholeArm: SweepDef[] = [
  { id: 'ulna', group: 'bone', kind: 'bone', path: [], solid: ulnaSolid('foreL') },
  { id: 'radius', group: 'bone', kind: 'bone', path: [], solid: radiusSolid('radL') },
  ...handBones().map((d) => ({ ...d, solid: d.solid && { ...d.solid, frame: handFrame(d.solid.frame) } })),
  ...armRig.sweeps.filter((d) => ARM_MUSCLES.has(d.id)).map((d) => ({ ...d, path: d.path.map(fromArm) })),
]

/** The left half, without the arm below the shoulder. */
export const leftBody: SweepDef[] = [
  // ───────────── bones + props ─────────────
  { id: 'clavicle', group: 'bone', kind: 'bone', path: [], solid: clavicleSolid('clavL') },
  { id: 'scapula', group: 'bone', kind: 'bone', path: [], solid: scapulaSolid('scapL') },
  // the upper arm bone (shared with the arm rig, see armBones.ts)
  { id: 'arm', group: 'bone', kind: 'bone', path: [], solid: humerusSolid('armL') },


  // ───────────── front ─────────────
  {
    id: 'abs',
    group: 'abs',
    kind: 'muscle',
    bulge: 0.6,
    seg: 2,
    path: [
      P('ribs', 0.35, 3.62, 1.04, 0.31, 0.08, { n: [0, 0.25, 1] }),
      P('ribs', 0.35, 3.05, 1.07, 0.32, 0.12, { n: FRONT }),
      P('w@0.75', 0.33, 2.42, 1.05, 0.31, 0.13, { n: FRONT }),
      P('w@0.5', 0.31, 1.78, 1.0, 0.29, 0.12, { n: FRONT }),
      P('w@0.25', 0.28, 1.14, 0.95, 0.26, 0.1, { n: FRONT }),
      P('pelvis', 0.2, 0.42, 0.84, 0.2, 0.08, { n: [0, -0.2, 1] }),
      // ends on the pubic crest, on top of the joint between the two hip bones
      P('pelvis', 0.11, 0.02, 0.58, 0.1, 0.05, { n: [0, -0.2, 1] }),
    ],
    label: 2,
  },
  {
    id: 'obliques',
    group: 'obliques',
    kind: 'muscle',
    bulge: 0.5,
    // one pad from the side of the ribs to the rim of the hip bone; see `flank`
    path: [],
    skin: flank(TRUNK),
    label: 0,
  },
  {
    id: 'serratus',
    group: 'serratus',
    kind: 'muscle',
    // a saw-tooth row of finger slips on the side of the ribs; see `serratus`
    path: [],
    skin: serratus(),
  },
  {
    id: 'pec',
    group: 'pecs',
    kind: 'muscle',
    // a fan from the collarbone and breastbone into the arm; see `pectoralis`
    path: [],
    skin: pectoralis(),
  },
  {
    id: 'scm',
    group: 'neck',
    kind: 'muscle',
    seg: 2,
    path: [
      P('ribs', 0.14, 4.95, 0.6, 0.08, 0.06, { n: [0.2, 0, 1] }),
      P('ribs', 0.38, 5.6, 0.26, 0.11, 0.08, { n: [0.7, 0, 0.7] }),
      P('ribs', 0.5, 6.12, -0.12, 0.09, 0.06, { n: OUT }),
    ],
    label: 1,
  },

  // ───────────── back ─────────────
  {
    id: 'erector',
    group: 'erectors',
    kind: 'muscle',
    bulge: 0.6,
    path: [
      P('pelvis', 0.3, 0.75, -0.95, 0.22, 0.08, { n: BACK }),
      P('w@0.3', 0.32, 1.4, -0.93, 0.26, 0.14, { n: BACK }),
      P('w@0.7', 0.32, 2.1, -0.9, 0.24, 0.13, { n: BACK }),
      P('ribs', 0.3, 2.9, -1.0, 0.2, 0.08, { n: BACK }),
      // on up the back of the rib cage, thinner, under the trapezius and between the blades
      P('ribs', 0.26, 3.6, -1.03, 0.16, 0.05, { n: BACK }),
      P('ribs', 0.22, 4.25, -1.02, 0.11, 0.03, { n: BACK }),
    ],
    label: 1,
  },
  {
    id: 'lat',
    group: 'lats',
    kind: 'muscle',
    // one fan from the spine, the lumbar fascia and the hip crest into the armpit; see `latissimus`
    path: [],
    skin: latissimus(),
  },
  {
    // infraspinatus and teres minor: the blade below its ridge, from its inner edge, -> the back of the arm's head
    id: 'scap-muscles',
    group: 'scap',
    kind: 'muscle',
    path: [
      P('scapL', 0.84, 4.08, -1.0, 0.3, 0.09, { n: [0.15, 0, -1] }),
      P('scapL', 1.45, 4.25, -0.75, 0.32, 0.14, { n: [0.5, 0, -0.87] }),
      P('armL', 0, -0.35, -0.25, 0.12, 0.08, { n: [0.3, 0, -0.95] }),
    ],
    label: 1,
  },
  {
    // teres major: the blade's lower corner -> the front of the arm, just above the lat,
    // which wraps round it; together they make the back fold of the armpit
    id: 'teres-major',
    group: 'teres',
    kind: 'muscle',
    path: [
      P('scapL', 0.9, 3.58, -1.0, 0.12, 0.07, { n: [0.15, 0, -1] }),
      P('scapL', 1.32, 3.92, -0.86, 0.13, 0.13, { n: [0.65, 0, -0.76] }),
      P('armL', -0.12, -0.42, -0.12, 0.08, 0.05, { n: [-0.5, 0, -0.85] }),
    ],
    label: 1,
  },
  {
    id: 'rhomboids',
    group: 'rhomboids',
    kind: 'muscle',
    // a thin sheet under the trapezius, spine -> inner edge of the blade; see `rhomboids`
    path: [],
    skin: rhomboids(),
  },
  {
    id: 'trap-upper',
    group: 'traps',
    kind: 'muscle',
    bulge: 0.4,
    // the neck and shoulder slope; see `trapeziusUpper`
    path: [],
    skin: trapeziusUpper(),
  },
  {
    id: 'trap-lower',
    group: 'traps',
    kind: 'muscle',
    // the kite's half, from the base of the neck down to T12; see `trapeziusLower`
    path: [],
    skin: trapeziusLower(),
  },

  // ───────────── shoulder cap ─────────────
  {
    id: 'deltoid',
    group: 'delts',
    kind: 'muscle',
    section: 'sheet7',
    path: [
      /*
       * With the arm overhead the insertion ends up above the origin, packed in next
       * to the shoulder tip, and a pad that still ran over the ball would fold on
       * itself. So the top two stations turn with the arm, and their key shapes line
       * them up along it: overhead, the deltoid is a straight teardrop on the arm with
       * its root tucked in under the shoulder tip.
       */
      P('humL@0.8', 0.12, 0.44, 0, 0.62, 0.12, { n: [0.5, 0.85, 0], curl: 3.2, ...armsUp([0.34, 0.09, 0], 0.42, 0.06) }),
      P('humL@1', 0.3, 0.1, 0, 0.58, 0.3, { n: [1, 0.15, 0], curl: 3.0, ...armsUp([0.37, -0.25, 0], 0.52, 0.3) }),
      P('armL', 0.27, -0.5, 0, 0.44, 0.3, { n: OUT, curl: 2.6 }),
      P('armL', 0.21, -1.02, 0, 0.26, 0.2, { n: OUT, curl: 1.8 }),
      P('armL', 0.16, -1.48, 0.01, 0.06, 0.05, { n: OUT }),
    ],
    label: 2,
  },
]

/** The left half. */
const left: SweepDef[] = [...leftBody, ...wholeArm]

const toRight = (f: string) => f.replace(/^(clav|scap|sh|hum|arm|elb|fore|rad|hand)L/, '$1R')

const mirror = (def: SweepDef): SweepDef => ({
  ...def,
  id: `${def.id}-r`,
  // only the left copy carries the label
  label: undefined,
  path: def.path.map((pt) => mirrorPoint(pt, toRight)),
  skin: def.skin && mirrorSkin(def.skin, toRight),
  solid: def.solid && mirrorSolid(def.solid, toRight),
})

/*
 * The female figure uses the same blocks, re-proportioned (see female.ts for the why):
 * narrower ribs and shoulders, a narrower and longer waist, a wider and lower pelvis,
 * a slimmer neck under a relatively bigger head, thinner muscles.
 */
export { RIBS_X }

/**
 * The waist frame `w@k`: the waist turned by k x the bend / lean / twist about `WAIST`.
 * `lumbar` lengthens the waist: the part above rides that much higher (the female body).
 */
export function waistFrame(pose: Pose, k: number, lumbar = 0) {
  return mul(
    translate(...WAIST),
    rotX(pose.bend * DEG * k),
    rotZ(-pose.lean * DEG * k),
    rotY(pose.twist * DEG * k),
    translate(-WAIST[0], -WAIST[1] + lumbar * k, -WAIST[2]),
  )
}

/*
 * Forms that cannot simply be squeezed: the waist is so much narrower than the
 * ribs and hips that the flank and the pelvis are rebuilt in female proportions.
 */
/*
 * The female head is its own shape, not a squeezed male one: an egg rather than a box.
 * A small, narrow chin and a soft jaw that taper up to the cheekbones (the widest part
 * of the face); a rounder, fuller skull with a domed top; and a little taller overall,
 * so against the narrower body the head reads relatively bigger (about 8.5 heads tall).
 */
const FEMALE_HEAD: PathPoint[] = [
  P('ribs', 0, 6.04, 0.19, 0.27, 0.38, { n: FRONT }),
  P('ribs', 0, 6.4, 0.15, 0.45, 0.6, { n: FRONT }),
  P('ribs', 0, 6.86, 0.1, 0.58, 0.72, { n: FRONT }),
  P('ribs', 0, 7.32, 0.04, 0.61, 0.78, { n: FRONT }),
  P('ribs', 0, 7.72, -0.02, 0.53, 0.7, { n: FRONT }),
  P('ribs', 0, 7.96, -0.05, 0.34, 0.47, { n: FRONT }),
  P('ribs', 0, 8.04, -0.06, 0.13, 0.2, { n: FRONT }),
]

const FEMALE_FORMS: Record<string, Partial<SweepDef>> = {
  obliques: { skin: flank(TRUNK_FEMALE, FEMALE_TOP_Y) },
  pelvis: { solid: femalePelvisSolid() },
  head: { path: FEMALE_HEAD },
}

export function feminize(def: SweepDef): SweepDef {
  const own = FEMALE_FORMS[def.id]
  if (own) return { ...def, ...own }
  if (def.solid) {
    // sculpted bones keep their shape and are stretched with the space they sit in
    const base = def.solid.frame.replace(/@.*/, '')
    const k: Vec3 | null =
      base === 'ribs' || base === 'clavL' || base === 'scapL' ? [RIBS_X, 1, RIBS_Z] : base === 'w' ? [0.9, 1, 0.92] : null
    return k ? { ...def, solid: { ...def.solid, scale: k } } : def
  }
  const soft = def.kind === 'muscle' || def.kind === 'tendon'
  if (def.skin) {
    // a pad on the trunk: each point narrowed with the part it rides, and thinner. Points on
    // the arm (the lat's end) are in the arm's own space and stay as they are.
    const squeeze = (f: string, p: Vec3): Vec3 => {
      const base = f.split('@')[0]
      if (base === 'pelvis') return toFemalePelvis(p)
      if (base === 'w') return [p[0] * WAIST_X, p[1], p[2] * 0.9]
      if (base === 'ribs' || base === 'clavL' || base === 'scapL') return [p[0] * (p[1] > 5.4 ? 0.93 : RIBS_X), p[1], p[2] * RIBS_Z]
      return p
    }
    return {
      ...def,
      skin: {
        ...def.skin,
        rows: def.skin.rows.map((row) => row.map((pt) => ({ ...pt, p: squeeze(pt.f, pt.p), h: pt.h * (def.group === 'pecs' ? 0.55 : 0.72) }))),
      },
    }
  }
  return {
    ...def,
    path: def.path.map((pt) => {
      const base = pt.f.split('@')[0]
      let kx = 1
      let kz = 1
      // the collarbone and shoulder blade frames are written in rib coordinates
      if (base === 'ribs' || base === 'clavL' || base === 'scapL') {
        kx = pt.p[1] > 5.4 ? 0.93 : RIBS_X
        kz = RIBS_Z
      } else if (base === 'w') {
        kx = WAIST_X
        // the spine columns bridge the hollow of the back, so they keep their depth
        kz = def.id === 'erector' ? 1 : 0.9
      }
      // pelvis stations move with the landmark they sit on
      const squeeze = (p: Vec3): Vec3 => (base === 'pelvis' ? toFemalePelvis(p) : [p[0] * kx, p[1], p[2] * kz])
      const moved: PathPoint = {
        ...pt,
        p: squeeze(pt.p),
        alt: pt.alt?.p ? { ...pt.alt, p: squeeze(pt.alt.p) } : pt.alt,
      }
      if (soft) return resize(moved, Math.min(kx, 0.93), def.group === 'pecs' ? 0.55 : 0.72)
      if (def.id === 'spine') return resize(moved, 0.9, 0.9)
      if (def.id === 'arm') return resize(moved, 0.8, 0.8)
      return moved
    }),
  }
}

export const breast: SweepDef = {
  id: 'breast',
  group: 'breast',
  kind: 'muscle',
  path: [
    // arms overhead lift it and draw it a little flatter against the chest
    P('ribs', 0.5, 4.36, 1.0, 0.14, 0.04, { n: [0, 0.3, 0.95], ...armsUp([0.52, 4.42, 1.0], 0.14, 0.04) }),
    P('ribs', 0.58, 4.0, 1.07, 0.32, 0.22, { n: [0.1, 0.1, 1], ...armsUp([0.62, 4.14, 1.06], 0.32, 0.2) }),
    P('ribs', 0.64, 3.66, 1.08, 0.38, 0.36, { n: [0.15, -0.1, 1], ...armsUp([0.68, 3.82, 1.07], 0.37, 0.32) }),
    P('ribs', 0.64, 3.38, 1.0, 0.24, 0.14, { n: [0.1, -0.5, 0.85], ...armsUp([0.68, 3.56, 1.0], 0.24, 0.14) }),
  ],
  label: 2,
}

export const breastGroup: GroupDef = {
  id: 'breast',
  name: 'Breast',
  color: '#ffd166',
  real: 'Fat and gland, not muscle - it sits on top of the chest muscle',
  where: 'On the lower, outer part of the chest block; the top blends in below the collarbone.',
  shape: 'A water-balloon teardrop: flat slope on top, full and round underneath. Each one points slightly outward.',
  move: 'It is attached to the rib cage, so it tilts and turns with the ribs. The chest muscle still shows above and towards the armpit.',
}

/*
 * Their groups, as in the arm lesson - recoloured where they would match a neighbour
 * here, and with what to watch when the arm goes up rather than when the elbow bends.
 */
const ARM_GROUPS: Record<string, Partial<GroupDef>> = {
  biceps: {
    move: 'Raise the arm and it swings up with the arm bone, its top tucked under the chest muscle and the deltoid.',
  },
  brachialis: {
    color: '#c9a0f0',
    move: 'From the front it peeks out on both sides of the biceps, just above the elbow.',
  },
  triceps: {
    color: '#ffd166',
    move: 'Raise the arm: the long head stretches out from under the shoulder blade, and the armpit opens between it and the lat.',
  },
  flexors: {},
  extensors: {},
  ridge: {},
}
const upperArmGroups: GroupDef[] = armRig.groups.filter((g) => g.id in ARM_GROUPS).map((g) => ({ ...g, ...ARM_GROUPS[g.id] }))

export const torsoGroups: GroupDef[] = [
  {
    id: 'pecs',
    name: 'Chest',
    color: '#ef86b4',
    real: 'Pectoralis major',
    where: 'Inner half of the collarbone + the whole breastbone → front of the upper arm, tucked under the deltoid.',
    shape: 'A fan: a long origin gathering into a short tendon on the arm. Its lower edge climbs from the bottom of the breastbone to the armpit and rolls into the front fold of the armpit.',
    move: 'It belongs to the rib cage, so it tilts and turns with the ribs - never with the hips.',
  },
  {
    id: 'delts',
    name: 'Deltoid',
    color: '#f5a25a',
    real: 'Deltoid',
    where: 'Outer collarbone + shoulder blade → halfway down the outside of the upper arm.',
    shape: 'A shoulder pad: an upside-down teardrop that caps the corner of the torso.',
    move: 'Chest slides under its front edge, the back muscles slide under its back edge.',
  },
  {
    id: 'abs',
    name: 'Abs',
    color: '#6fb8ec',
    real: 'Rectus abdominis',
    where: 'Lower ribs → pubic bone.',
    shape: 'Two long strips of stacked pillows. The guide lines mark where the pillows divide.',
    move: 'Crunch and they squash short and thick; arch back and they stretch long and flat.',
  },
  {
    id: 'obliques',
    name: 'Obliques',
    color: '#a9dd78',
    real: 'External obliques',
    where: 'Side of the lower ribs → top rim of the hip bone.',
    shape: 'A curved sheet wrapping the waist, ending in a soft bulge that sits on the hip bone.',
    move: 'Lean sideways: one side pinches into folds, the other pulls taut. Twist: they spiral.',
  },
  {
    id: 'serratus',
    name: 'Serratus',
    color: '#f0719f',
    real: 'Serratus anterior',
    where: 'Side of the upper eight or nine ribs, under the armpit → round the ribs, under the shoulder blade, to its inner edge.',
    shape: 'A fan of finger slips coming out from under the lat, each pointing forward and down to its own rib; the tips step down and forward. The lower ones dovetail with the obliques.',
    move: 'It holds the shoulder blade to the ribs and swings it round so the arm can go overhead. Mostly hidden by the arm - lift the arm to see it.',
  },
  {
    id: 'neck',
    name: 'Neck strap',
    color: '#c9a0f0',
    real: 'Sternocleidomastoid',
    where: 'Behind the ear → the notch between the collarbones.',
    shape: 'A slim strap on each side; together they make a V on the front of the neck.',
    move: 'The V always points at the pit of the neck, wherever the rib cage goes.',
  },
  {
    id: 'traps',
    name: 'Trapezius',
    color: '#a2a9f2',
    real: 'Trapezius (upper, middle and lower fibres)',
    where: 'Skull and the spine down to the last rib vertebra (T12) → outer collarbone, shoulder tip and the ridge of the shoulder blade.',
    shape: 'Two pieces a side. The upper one is the thick slope from the neck to the shoulder (you also see it from the front); the lower one is half of the thin kite on the back. Between the two sides, at the base of the neck, sits a flat diamond of tendon.',
    move: 'Shrug or raise the arms: the neck slope bunches up and the outer corners ride up with the shoulder blades. The bottom tip stays on the spine, at the bottom of the rib cage.',
  },
  {
    id: 'lats',
    name: 'Lats',
    color: '#7fd9a4',
    real: 'Latissimus dorsi',
    where: 'Spine from the middle of the back (T7) down, the lower-back fascia and the back of the hip crest → into the armpit, onto the front of the arm bone.',
    shape: 'A huge fan, thin on the back and thick in the armpit. Its top edge runs level across the lower tip of the shoulder blade, under the trapezius; its outer edge climbs the waist to the armpit and makes the V of the back.',
    move: 'It links hips to arm, so it stretches on the outside of a side bend and twists like a towel.',
  },
  {
    id: 'scap',
    name: 'Shoulder blade',
    color: '#6fb8ec',
    real: 'Infraspinatus + teres minor',
    where: 'Shoulder blade, below its ridge → back of the top of the upper arm.',
    shape: 'A chunky block filling the blade below its ridge, between trapezius, deltoid and teres major.',
    move: 'Marks where the shoulder blade is, and turns with it as the arm goes up.',
  },
  {
    id: 'teres',
    name: 'Teres major',
    color: '#5ec4c4',
    real: 'Teres major',
    where: 'Lower corner of the shoulder blade → front of the upper arm, just above the lat.',
    shape: 'A thick round strap. With the lat wrapped round it, it makes the back fold of the armpit.',
    move: 'Raise the arm and it stretches out from the blade\'s lower tip, the lat sliding along under it.',
  },
  {
    id: 'rhomboids',
    name: 'Rhomboids',
    color: '#f2a07b',
    real: 'Rhomboid major + minor',
    where: 'Spine (C7 to T5) → inner edge of the shoulder blade.',
    shape: 'A thin flat sheet, mostly hidden under the trapezius. It shows in the little gap between the trapezius, the lat and the blade.',
    move: 'It pulls the blades together and down. Raise the arms and it stretches as the blades swing out.',
  },
  {
    id: 'erectors',
    name: 'Spine columns',
    color: '#ffd166',
    real: 'Erector spinae',
    where: 'Back of the hip bone → up along both sides of the spine.',
    shape: 'Two ropes with a groove (the spine) between them. Thickest in the small of the back.',
    move: 'Arch back and they bunch up; crunch forward and they stretch and flatten.',
  },
  ...upperArmGroups,
]

/** A turn that carries the pair of directions (a1, a2) onto (b1, b2), as near as a turn can. */
function turnOnto(a1: Vector3, a2: Vector3, b1: Vector3, b2: Vector3): Quaternion {
  const basis = (u: Vector3, v: Vector3) => {
    const x = u.clone().normalize()
    const z = x.clone().cross(v).normalize()
    return new Matrix4().makeBasis(x, z.clone().cross(x), z)
  }
  const m = basis(b1, b2).multiply(basis(a1, a2).transpose())
  return new Quaternion().setFromRotationMatrix(m)
}

/** Builds the left shoulder for one body. `kx` / `kz` narrow the girdle along with the ribs. */
export function makeShoulder(kx: number, kz: number) {
  const at = (p: [number, number, number]) => new Vector3(p[0] * kx, p[1], p[2] * kz)
  const root = at(COLLAR_ROOT)
  const tip = at(ACROMION)
  const joint = at(SHOULDER)
  // the blade's full turn, worked out once from where its corners go
  const tipUp = tip.clone().applyMatrix4(rotAbout(root, COLLAR_AXIS, COLLAR_LIFT))
  const bladeUp = turnOnto(
    at(BLADE_TIP).sub(tip),
    at(BLADE_TOP).sub(tip),
    at(BLADE_TIP_UP).sub(tipUp),
    at(BLADE_TOP_UP).sub(tipUp),
  )
  const still = new Quaternion()

  /**
   * The left shoulder's frames, relative to the rib cage, for an arm raised `lift`
   * degrees above its resting hang. `armTurn` overrides the arm's own turn at the socket
   * (the full figure swings the arm forward or back, and rolls it); the collarbone and
   * blade still follow `lift`.
   */
  return (lift: number, armTurn?: Quaternion) => {
    const t = Math.min(1, Math.max(0, lift / LIFT_MAX))
    const clav = rotAbout(root, COLLAR_AXIS, COLLAR_LIFT * t)
    // the blade hangs from the collarbone's tip and turns about it
    const lifted = tip.clone().applyMatrix4(clav)
    const turn = new Matrix4().makeRotationFromQuaternion(still.clone().slerp(bladeUp, t))
    const scap = mul(translate(lifted.x, lifted.y, lifted.z), turn, translate(-tip.x, -tip.y, -tip.z))
    // the socket rides on the blade; the arm's own angle comes straight from the slider
    const socket = joint.clone().applyMatrix4(scap)
    const hum = (k: number) =>
      mul(
        translate(socket.x, socket.y, socket.z),
        armTurn
          ? new Matrix4().makeRotationFromQuaternion(still.clone().slerp(armTurn, k))
          : new Matrix4().makeRotationAxis(LIFT_AXIS, lift * DEG * k),
      )
    return { clav, scap, sh: hum(0), hum, arm: mul(hum(1), rotZ(ARM_OUT)) }
  }
}

type ShoulderFrames = ReturnType<ReturnType<typeof makeShoulder>>

/** Picks one shoulder frame (`clavL`, `humR@0.3`...), mirrored for the right side. */
function shoulderFrame(sh: ShoulderFrames, name: string, k: number): Matrix4 | null {
  const m = /^(clav|scap|sh|hum|arm)([LR])$/.exec(name)
  if (!m) return null
  const part = m[1] as keyof ShoulderFrames
  const local = part === 'hum' ? sh.hum(k) : sh[part]
  return m[2] === 'L' ? local : mul(FLIP, local, FLIP)
}

/** The forearm hangs straight from the elbow, with its carrying angle (left side, in the arm's frame). */
const forearmAt = (carry: number) => mul(translate(0, ELBOW_Y, 0), rotZ(carry))

/**
 * The forearm and hand frames (`foreL`, `radL`, `handL`, `handL/indexA`...), riding on
 * the arm; mirrored for the right side. The fingers keep the hand lesson's relaxed pose.
 */
function armFrame(name: string, get: (n: string) => Matrix4, carry: number): Matrix4 | null {
  const m = /^(elb|fore|rad|hand)([LR])(?:\/(.+))?$/.exec(name)
  if (!m) return null
  const side = m[2]
  const fix = (t: Matrix4) => (side === 'L' ? t : mul(FLIP, t, FLIP))
  // the torso's elbow is straight: the half-way frame only carries half the carrying angle
  if (m[1] === 'elb') return mul(get(`arm${side}`), fix(elbowHalf(0, carry)))
  const fore = mul(get(`arm${side}`), fix(forearmAt(carry)))
  if (m[1] !== 'hand') return fore
  const hand = mul(fore, fix(translate(...WRIST)))
  return m[3] ? mul(hand, fix(relaxedHand(m[3]))) : hand
}

function build(female: boolean): RigDef {
  const shape = female ? feminize : (d: SweepDef) => d
  const leftSide = [...left.map(shape), ...(female ? [breast] : [])]
  // labels read the left copy first, so list it first within each group
  const sweeps: SweepDef[] = [...middle.map(shape), ...leftSide, ...leftSide.map(mirror)]
  const shoulderAt = female ? makeShoulder(RIBS_X, RIBS_Z) : makeShoulder(1, 1)
  const lumbar = female ? LUMBAR : 0
  const carry = female ? CARRY_FEMALE : CARRY

  return {
    id: 'torso',
    controls: [
      { id: 'bend', label: 'Bend forward / back', min: -22, max: 40, def: 0, lo: 'arch back', hi: 'crunch' },
      { id: 'lean', label: 'Lean sideways', min: -28, max: 28, def: 0, lo: '◀', hi: '▶' },
      { id: 'twist', label: 'Twist', min: -40, max: 40, def: 0, lo: '◀', hi: '▶' },
      // the angle between arm and body, so 90° is straight out to the side
      { id: 'arms', label: 'Raise the arms', min: ARM_HANG, max: 180, def: ARM_HANG, lo: 'down', hi: 'overhead' },
    ],
    presets: [
      { label: 'Upright', pose: { bend: 0, lean: 0, twist: 0, arms: ARM_HANG } },
      { label: 'Crunch', pose: { bend: 38, lean: 0, twist: 0 } },
      { label: 'Arch', pose: { bend: -20, lean: 0, twist: 0 } },
      { label: 'Side bend', pose: { bend: 0, lean: 26, twist: 0 } },
      { label: 'Twist', pose: { bend: 5, lean: 0, twist: 36 } },
      { label: 'Arms out', pose: { arms: 90 } },
      { label: 'Arms up', pose: { arms: 170 } },
    ],
    groups: female ? [breastGroup, ...torsoGroups] : torsoGroups,
    sweeps,
    drives: (pose) => ({ bend: pose.bend / 40, arms: (pose.arms - ARM_HANG) / LIFT_MAX }),
    frames: (pose) => {
      // the rest pose (every control at 0) counts as the resting hang
      const shoulder = shoulderAt(Math.max(0, pose.arms - ARM_HANG))
      return makeFrames((name, k, get) => {
        switch (name) {
          case 'w':
            if (k === 0) return IDENTITY
            return waistFrame(pose, k, lumbar)
          case 'ribs':
            return get('w@1')
          default: {
            const arm = armFrame(name, get, carry)
            if (arm) return arm
            const local = shoulderFrame(shoulder, name, k)
            return local ? mul(get('w@1'), local) : IDENTITY
          }
        }
      })
    },
  }
}

export const torsoRig = build(false)
export const torsoRigFemale = build(true)

const SIDES: LessonDef['sides'] = ['Front', 'Left side', 'Back', 'Right side']

/*
 * Both torso lessons show every muscle of the torso: people turn the model round, and
 * a bare back (or a bare front) reads as something missing. The two lessons differ in
 * where the camera starts, what the text is about, and which muscles are listed first -
 * and each names the other, so the app swaps them as the model is turned.
 */
const FRONT_MUSCLES = ['breast', 'pecs', 'delts', 'abs', 'obliques', 'serratus', 'neck', 'traps', 'biceps', 'brachialis', 'flexors', 'ridge']
const BACK_MUSCLES = ['traps', 'delts', 'scap', 'teres', 'rhomboids', 'lats', 'erectors', 'obliques', 'triceps', 'extensors']
const firstThen = (first: string[], rest: string[]) => [...first, ...rest.filter((id) => !first.includes(id))]

export const torsoLessons: LessonDef[] = [
  {
    id: 'torso-front',
    rig: 'torso',
    section: 'Torso',
    title: 'Torso front',
    short: 'Front',
    blurb: 'Two solid masses - rib cage and hips - with a soft, stretchy middle. Chest and shoulders ride on the ribs; abs and obliques bridge the gap.',
    show: firstThen(FRONT_MUSCLES, BACK_MUSCLES),
    otherSide: 'torso-back',
    view: { target: [0, 3.05, 0], fit: [6.6, 10.6], az: 20, el: 4 },
    sides: SIDES,
    tips: [
      'Draw the rib cage and the hip block first. Every pose is just those two boxes tilting against each other.',
      'Only the waist changes length. Chest stays the same size whatever the pose.',
      'On a side bend, look for the pinch on one side and the long stretch on the other.',
      'Raise the arms: the collarbones tip up into a V and the chest muscle swings up into the armpit.',
    ],
  },
  {
    id: 'torso-back',
    rig: 'torso',
    section: 'Torso',
    title: 'Torso back',
    short: 'Back',
    blurb: 'A kite on top, two big triangles sweeping up to the armpits, and two ropes along the spine.',
    show: firstThen(BACK_MUSCLES, FRONT_MUSCLES),
    otherSide: 'torso-front',
    view: { target: [0, 3.05, 0], fit: [6.6, 10.6], az: 200, el: 4 },
    sides: SIDES,
    tips: [
      'The spine is a groove, not a ridge - the muscles on both sides stand up higher than the bone.',
      'Lats make the V-shape of the back: wide under the armpits, narrow at the waist.',
      'Twist the torso and watch the kite stay square to the shoulders while the hips stay put.',
      'Raise the arms and the shoulder blades turn: their lower tips swing out round the side of the ribs.',
    ],
  },
]
