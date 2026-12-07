import { Matrix4, Quaternion, Vector3 } from 'three'
import { DEG, makeFrames, mirrorPoint, mirrorSkin, mul, rotAbout, rotX, rotY, rotZ, translate } from '../engine/frames'
import { mirrorSolid } from '../engine/solid'
import { blendMove } from '../engine/types'
import type { Motion } from '../engine/motion'
import type { FrameGetter, GroupDef, LessonDef, MoveDef, PathPoint, Pose, RigDef, SweepDef, Vec3, ViewDef } from '../engine/types'
import { CARRY, ELBOW_Y, RADIUS_HEAD, TWIST_AXIS, armRig, elbowHalf } from './arm'
import { WRIST, radiusSolid, ulnaSolid } from './armBones'
import { slim } from './body'
import { CARRY_FEMALE, HAND_K, LEG_K, LUMBAR, PELVIC_TILT, Q_EXTRA, RIBS_X, RIBS_Z } from './female'
import { footRig } from './foot'
import { handRig } from './hand'
import { handBones } from './handBones'
import { HIP_X, HIP_X_F, legRig, legRigFemale } from './leg'
import { ANKLE, BALL, FEMUR, KNEE, PATELLA_TURN, patellaFrame } from './legBones'
import { pelvisBlocks } from './pelvis'
import { ARM_MUSCLES, LIFT_MAX, breast, breastGroup, feminize, leftBody, makeShoulder, middle, torsoGroups, waistFrame } from './torso'
import { SHOULDER, cervicalSolids } from './torsoBones'

/*
 * The whole figure (male, or female - see female.ts), put together from the other models so it can strike a pose:
 * the torso (with its head, shoulder girdle and upper arms), the arm's elbow and
 * forearm, the hands, both legs with the glutes, and the feet. Every block is the same
 * one the single-part lessons use; only the frames they ride on are new.
 *
 * Torso space: facing +Z, +X = the figure's left, +Y = up, the origin between the hip
 * joints. Everything is modelled on the left and mirrored, as in the torso.
 *
 * Frames (left side shown; the right side ends in R)
 *   pelvis          the hip block - the root, tipped and turned by the pose
 *   w@k, ribs       waist and rib cage, as in the torso
 *   neck@k          neck and head, turned by k x the head's turn (1 = the skull)
 *   clavL ... armL  shoulder girdle and upper arm, as in the torso
 *   foreL@k, radL   forearm, bent at the elbow and twisted by k x the forearm's twist
 *   handL, handL/x  hand and finger bones
 *   hipL            the leg's own space: its hip joint at the origin
 *   thighL@k ... toesL   the leg, as in the leg lesson; ankleL = the shin's frame at the ankle
 *
 * The pelvis is lifted or dropped so the lower foot always rests on the same floor.
 */

const IDENTITY = new Matrix4()
const FLIP = new Matrix4().makeScale(-1, 1, 1)
const Y = new Vector3(0, 1, 0)
const X = new Vector3(1, 0, 0)
const Z = new Vector3(0, 0, 1)

/** Where the neck bends and the head turns, in rib space (low in the neck). */
const NECK: Vec3 = [0, 5.0, -0.15]

type Side = 'L' | 'R'

/* ───────────────────────── frames of the blocks ───────────────────────── */

type FrameMap = (base: string) => string

/** Moves a block onto the figure's frames: every station, skin point and solid, and its key-shape drives. */
function onto(def: SweepDef, frame: FrameMap, drive: (d: string) => string = (d) => d, id = def.id): SweepDef {
  const mapF = (f: string) => {
    const at = f.indexOf('@')
    return at < 0 ? frame(f) : `${frame(f.slice(0, at))}${f.slice(at)}`
  }
  return {
    ...def,
    id,
    path: def.path.map((pt) => ({ ...pt, f: mapF(pt.f), alt: pt.alt && { ...pt.alt, drive: drive(pt.alt.drive) } })),
    skin: def.skin && { ...def.skin, rows: def.skin.rows.map((row) => row.map((pt) => ({ ...pt, f: mapF(pt.f) }))) },
    solid: def.solid && { ...def.solid, frame: mapF(def.solid.frame) },
  }
}

/** The torso's own key shapes follow how far the arm on that side is raised. */
const leftDrive = (d: string) => (d === 'arms' ? 'armsL' : d === 'elbow' ? 'elbowL' : d)

/** Puts some stations of a block on the neck (the head turns them); `at[i]` = how far up the neck station i rides. */
function onNeck(def: SweepDef, at: (number | null)[]): SweepDef {
  return {
    ...def,
    path: def.path.map((pt, i) => {
      const k = at[i]
      if (k === null || k === undefined) return pt
      return { ...pt, f: k === 1 ? 'neck@1' : `neck@${k}` }
    }),
  }
}

const toRight = (f: string) => f.replace(/^([a-zA-Z]+)L(?=$|@|\/)/, '$1R')
const rightDrive = (d: string) => d.replace(/L$/, 'R')

function mirror(def: SweepDef): SweepDef {
  return {
    ...def,
    id: `${def.id}-r`,
    // only the left copy carries the label
    label: undefined,
    path: def.path.map((pt) => {
      const m = mirrorPoint(pt, toRight)
      return m.alt ? { ...m, alt: { ...m.alt, drive: rightDrive(m.alt.drive) } } : m
    }),
    skin: def.skin && mirrorSkin(def.skin, toRight),
    solid: def.solid && mirrorSolid(def.solid, toRight),
  }
}

const ARM_FRAMES: Record<string, string> = { hum: 'armL', elb: 'elbL', fa: 'foreL', rad: 'radL', hand: 'handL' }
const handFrame = (f: string) => (f === 'palm' ? 'handL' : `handL/${f}`)
const LEG_FRAMES: Record<string, string> = {
  pelvis: 'hipL',
  femur: 'femurL',
  thigh: 'thighL',
  knee: 'kneeL',
  tibia: 'tibiaL',
  patella: 'patellaL',
  foot: 'footL',
  toes: 'toesL',
  shin: 'ankleL',
}
const pelvisIds = new Set(pelvisBlocks().map((d) => d.id))
/** How much of the head's turn a neck vertebra at height y takes: none at the chest, all of it under the skull. */
const neckShare = (y: number) => Math.round(Math.min(1, Math.max(0.05, (y - NECK[1]) / 1.5)) * 100) / 100
const cervicalIds = new Set(cervicalSolids().map((c) => c.id))

/** Every block of one body, both sides. */
function buildSweeps(female: boolean): SweepDef[] {
  const shape = female ? feminize : (d: SweepDef) => d
  const arm = female ? slim(armRig, 0.84) : armRig
  const hand = female ? slim(handRig, 0.9, 0.9) : handRig
  const leg = female ? legRigFemale : legRig
  const foot = female ? slim(footRig, 0.92, 0.92) : footRig

  // ── torso: the head and the neck straps ride the neck ──
  const torsoMiddle = [
    ...middle
      .filter((d) => !cervicalIds.has(d.id))
      .map(shape)
      .map((d) => (d.id === 'head' ? onNeck(d, d.path.map(() => 1)) : d))
      // the top of the trapezius' tendon diamond rides the neck, like the muscle round it
      .map((d) => (d.id === 'trap-tendon' ? onNeck(d, d.path.map((pt) => (pt.p[1] > 5.4 ? neckShare(pt.p[1]) : null))) : d)),
    // the neck vertebrae share the head's turn, a little more at each one up
    ...cervicalSolids((y) => `neck@${neckShare(y)}`).map(({ id, solid }): SweepDef => ({ id, group: 'bone', kind: 'bone', path: [], solid })),
  ]
  const torsoLeft = [...leftBody.map(shape), ...(female ? [breast] : [])].map((d) => {
    const moved = onto(d, (f) => f, leftDrive)
    if (d.id === 'scm') return onNeck(moved, [null, 0.4, 1])
    // the trapezius' neck rides the neck, more of the head's turn the higher it goes
    if (d.id.startsWith('trap') && moved.skin)
      return {
        ...moved,
        skin: {
          ...moved.skin,
          rows: moved.skin.rows.map((row) =>
            row.map((pt) => (pt.f === 'ribs' && pt.p[1] > 5.4 ? { ...pt, f: `neck@${neckShare(pt.p[1])}` } : pt)),
          ),
        },
      }
    return moved
  })

  // ── the arm below the shoulder: the arm lesson's muscles, with a working elbow ──
  const armMuscles = arm.sweeps
    .filter((d) => ARM_MUSCLES.has(d.id))
    .map((d) => {
      // the biceps starts on the shoulder blade, written in the arm lesson's shoulder space
      const shifted: SweepDef = {
        ...d,
        path: d.path.map((pt): PathPoint =>
          pt.f === 'sh' ? { ...pt, f: 'scapL', p: [pt.p[0] + SHOULDER[0], pt.p[1] + SHOULDER[1], pt.p[2] + SHOULDER[2]] } : pt,
        ),
      }
      return onto(shifted, (f) => ARM_FRAMES[f] ?? f, leftDrive)
    })
  const armLeft: SweepDef[] = [
    { id: 'ulna', group: 'bone', kind: 'bone', path: [], solid: ulnaSolid('foreL') },
    { id: 'radius', group: 'bone', kind: 'bone', path: [], solid: radiusSolid('radL') },
    ...handBones().map((d) => onto(d, handFrame)),
    ...armMuscles,
    // the hand's own pads and tendons
    ...hand.sweeps
      .filter((d) => d.kind !== 'bone')
      .map((d) => onto({ ...d, group: d.group === 'tendons' ? 'finger-tendons' : d.group }, handFrame, undefined, `hand-${d.id}`)),
  ]

  // ── the leg: everything but its copy of the pelvis, plus the foot lesson's pads ──
  const legLeft: SweepDef[] = [
    ...leg.sweeps.filter((d) => !pelvisIds.has(d.id)).map((d) => onto(d, (f) => LEG_FRAMES[f] ?? f)),
    // the leg already has the Achilles tendon
    ...foot.sweeps
      .filter((d) => d.kind !== 'bone' && d.id !== 'achilles')
      .map((d) => onto({ ...d, group: d.group === 'tendons' ? 'toe-tendons' : d.group }, (f) => LEG_FRAMES[f] ?? f, undefined, `foot-${d.id}`)),
  ]

  const left = [...torsoLeft, ...armLeft, ...legLeft]
  // labels read the left copy first, so list it first within each group
  return [...torsoMiddle, ...left, ...left.map(mirror)]
}

/* ───────────────────────── groups ───────────────────────── */

const groups: GroupDef[] = [
  ...torsoGroups,
  ...legRig.groups,
  ...footRig.groups
    .filter((g) => g.id !== 'achilles')
    .map((g) => (g.id === 'tendons' ? { ...g, id: 'toe-tendons' } : g)),
  ...handRig.groups.map((g) => (g.id === 'tendons' ? { ...g, id: 'finger-tendons' } : g)),
]
const MUSCLE_GROUPS = [breastGroup.id, ...groups.map((g) => g.id)]

/* ───────────────────────── controls ───────────────────────── */

type Ctl = [id: string, label: string, min: number, max: number, def: number, lo: string, hi: string]

/** Sliders shown in the Move card; the rest are set by the poses only. */
const SHOWN = new Set(['bend', 'lean', 'twist', 'headTurn'])

const perSide = (side: Side, name: string): Ctl[] => [
  [`raise${side}`, `${name} arm: raise`, 0, 165, 0, 'down', 'up'],
  [`fwd${side}`, `${name} arm: forward`, -100, 150, 25, 'back', 'across'],
  [`roll${side}`, `${name} arm: roll`, -70, 90, 0, 'in', 'out'],
  [`elbow${side}`, `${name} elbow`, 0, 145, 10, 'straight', 'bent'],
  [`twist${side}`, `${name} forearm twist`, 0, 160, 80, 'palm forward', 'palm back'],
  [`fist${side}`, `${name} hand`, 0, 100, 0, 'open', 'fist'],
  [`hip${side}`, `${name} leg: raise`, -35, 120, 0, 'back', 'forward'],
  [`spread${side}`, `${name} leg: out`, -15, 60, 0, 'in', 'out'],
  [`turn${side}`, `${name} leg: turn`, -40, 50, 0, 'in', 'out'],
  [`knee${side}`, `${name} knee`, 0, 140, 3, 'straight', 'bent'],
  [`ankle${side}`, `${name} foot: point`, -20, 45, 0, 'toes up', 'toes down'],
]

const CONTROLS: Ctl[] = [
  ['bend', 'Bend forward / back', -22, 40, 0, 'arch back', 'crunch'],
  ['lean', 'Lean sideways', -28, 28, 0, '◀', '▶'],
  ['twist', 'Twist', -40, 40, 0, '◀', '▶'],
  ['headTurn', 'Turn the head', -70, 70, 0, '◀', '▶'],
  ['headNod', 'Nod the head', -30, 35, 0, 'up', 'down'],
  ['headTilt', 'Tilt the head', -25, 25, 0, '◀', '▶'],
  ['hipTurn', 'Turn the hips', -40, 40, 0, '◀', '▶'],
  ['hipTip', 'Tip the hips forward', -20, 40, 0, 'back', 'forward'],
  ['hipTilt', 'Tilt the hips', -15, 15, 0, 'right up', 'left up'],
  ...perSide('L', 'Left'),
  ...perSide('R', 'Right'),
]

/* ───────────────────────── poses ───────────────────────── */

export interface FigurePose {
  id: string
  label: string
  pose: Pose
}

/** Both sides at once: `{ elbow: [left, right] }` -> `{ elbowL, elbowR }`. */
function sides(pairs: Record<string, [number, number]>): Pose {
  const out: Pose = {}
  for (const [k, [l, r]] of Object.entries(pairs)) {
    out[`${k}L`] = l
    out[`${k}R`] = r
  }
  return out
}

const STAND: Pose = Object.fromEntries(CONTROLS.map(([id, , , , def]) => [id, def]))

/** A pose: anything left out stays at the standing figure's value. */
const pose = (own: Pose): Pose => ({ ...STAND, ...own })

export const POSES: FigurePose[] = [
  { id: 'stand', label: 'Standing', pose: pose({}) },
  {
    // standing on one leg - the right or the left, switched in the Move card (see VARIANTS)
    id: 'stance',
    label: 'Single-leg stand',
    pose: pose({}),
  },
  {
    // seated, leaning forward: the right elbow comes down on the left knee, chin on the hand
    id: 'thinker',
    label: 'The Thinker',
    pose: pose({
      bend: 36,
      twist: 16,
      lean: 4,
      headNod: 22,
      headTurn: -6,
      ...sides({
        raise: [22, 36],
        fwd: [85, 140],
        roll: [0, -18],
        elbow: [70, 142],
        twist: [140, 150],
        fist: [35, 70],
        hip: [85, 92],
        spread: [10, 6],
        turn: [6, 4],
        knee: [92, 108],
        ankle: [0, 12],
      }),
    }),
  },
  {
    // the discus swung back at the top of the throw: a deep twist over a bent right leg
    id: 'discus',
    label: 'Discus thrower',
    pose: pose({
      hipTip: 18,
      hipTurn: -12,
      bend: 12,
      twist: -38,
      lean: -6,
      headTurn: -50,
      headNod: 8,
      ...sides({
        raise: [30, 88],
        fwd: [140, -100],
        roll: [0, 10],
        elbow: [35, 14],
        twist: [120, 130],
        fist: [40, 40],
        hip: [-5, 55],
        spread: [2, 6],
        turn: [-8, 5],
        knee: [25, 62],
        ankle: [40, -8],
      }),
    }),
  },
  {
    // the bronze god from Artemision: wide stance, arms spread, aiming along the left arm
    id: 'spear',
    label: 'Spear thrower',
    pose: pose({
      twist: 4,
      lean: 3,
      headTurn: 55,
      headNod: -2,
      ...sides({
        raise: [72, 70],
        fwd: [10, -15],
        roll: [0, 70],
        elbow: [5, 55],
        twist: [110, 80],
        fist: [20, 65],
        hip: [28, -22],
        spread: [10, 8],
        turn: [10, 5],
        knee: [12, 14],
        ankle: [0, 40],
      }),
    }),
  },
  {
    // the bodybuilder's front pose: upper arms out level, forearms up, fists clenched
    id: 'biceps',
    label: 'Double biceps',
    pose: pose({
      bend: -6,
      ...sides({
        raise: [72, 72],
        fwd: [12, 12],
        roll: [85, 85],
        elbow: [115, 115],
        twist: [20, 20],
        fist: [100, 100],
        spread: [7, 7],
        turn: [14, 14],
        knee: [5, 5],
      }),
    }),
  },
  {
    // drawing a bow at full stretch: the left arm locked out at the target, the right elbow pulled back past the face
    id: 'archer',
    label: 'Archer',
    pose: pose({
      hipTurn: -10,
      twist: -10,
      lean: -3,
      bend: -3,
      headTurn: 66,
      headNod: 4,
      ...sides({
        raise: [72, 104],
        fwd: [2, 25],
        roll: [12, 8],
        elbow: [4, 145],
        twist: [40, 40],
        fist: [80, 70],
        hip: [4, -2],
        spread: [16, 14],
        turn: [24, 10],
        knee: [8, 2],
        ankle: [0, 4],
      }),
    }),
  },
  {
    // a straight right punch at full reach: the back foot pivots, the hips and chest drive round, the left fist guards the chin
    id: 'punch',
    label: 'Straight punch',
    pose: pose({
      hipTurn: 22,
      twist: 24,
      bend: 8,
      lean: -3,
      headTurn: -45,
      headNod: 10,
      ...sides({
        raise: [60, 110],
        fwd: [97, 74],
        roll: [-70, 35],
        elbow: [120, 1],
        twist: [30, 10],
        fist: [100, 100],
        hip: [24, -16],
        spread: [8, 6],
        turn: [16, 22],
        knee: [20, 28],
        ankle: [0, 26],
      }),
    }),
  },
  {
    // a relaxed stand seen from behind: weight on the right leg, arms hanging, the head turned and dropped a little
    id: 'rest',
    label: 'Standing, from behind',
    pose: pose({
      hipTilt: -5,
      hipTurn: 4,
      lean: -4,
      twist: 3,
      headTurn: 34,
      headNod: 16,
      headTilt: -4,
      ...sides({
        raise: [0, 0],
        fwd: [8, 14],
        roll: [-10, -6],
        elbow: [6, 22],
        twist: [70, 60],
        fist: [32, 36],
        hip: [4, 0],
        spread: [7, 2],
        turn: [16, 6],
        knee: [14, 2],
        ankle: [4, 0],
      }),
    }),
  },
]

/* ───────────────────────── each pose's own move ───────────────────────── */

/**
 * The one action each pose is about, as two key poses for its slider to blend between
 * (see MoveDef). def = where the pose itself sits; the captions are in TEXT below.
 */
interface Move {
  from: Pose
  /** Optional key poses between the ends, for a motion that is not a straight line. */
  via?: Pose[]
  to: Pose
  def: number
  /** How it plays (see motion.ts). */
  motion: Motion
}

/** Joint names on both sides: both('elbow', 'fist') -> elbowL, elbowR, fistL, fistR. */
const both = (...names: string[]) => names.flatMap((n) => [`${n}L`, `${n}R`])
const LEGS = both('hip', 'knee', 'ankle', 'spread', 'turn')

/*
 * The single-leg stand is two poses, not a move: standing on the right leg and on the left.
 * They are not mirror images - most people are right-handed and settle onto the right leg
 * more deeply (the hip drops further, the shoulders tip back harder, a hand finds the hip);
 * on the left they stand taller.
 */
/** On the left leg: the weaker side - a smaller hip drop and counter-tilt, both arms hanging. */
const STANCE_LEFT: Pose = {
  hipTilt: 6, hipTurn: 4, lean: 8, twist: -4, headTurn: -10, headNod: 6, headTilt: 4,
  ...sides({ raise: [4, 8], fwd: [22, 30], roll: [0, 0], elbow: [10, 30], twist: [85, 90], fist: [20, 30], hip: [0, 18], spread: [-2, 9], turn: [4, 12], knee: [0, 16], ankle: [0, 5] }),
}
/** On the right leg: settled deep - the hip juts out, the shoulders tip hard the other way, a hand on the hip. */
const STANCE_RIGHT: Pose = {
  hipTilt: -10, hipTurn: -6, lean: -12, twist: 6, headTurn: 16, headNod: 8, headTilt: -6,
  // (the right arm is solved so the hand rests on the outside of the hip crest, the wrist clear of
  //  the side, elbow out and back; the free leg so its toes just touch the floor the standing foot is on)
  ...sides({ raise: [6, 63], fwd: [24, -72], roll: [0, -21], elbow: [16, 115], twist: [85, 160], fist: [25, 35], hip: [0, 0], spread: [12, -4], turn: [16, 2], knee: [52, 0], ankle: [20, 0] }),
}

const MOVES: Record<string, Move> = {
  // wound up behind, then unwound: the hips lead, the chest follows, the arm whips through
  discus: {
    from: {
      hipTip: 18, hipTurn: -12, bend: 12, twist: -38, lean: -6, headTurn: -50,
      ...sides({ raise: [30, 88], fwd: [140, -100], elbow: [35, 14], hip: [-5, 55], knee: [25, 62], ankle: [40, -8] }),
    },
    to: {
      hipTip: 12, hipTurn: 14, bend: 12, twist: 30, lean: 4, headTurn: 12,
      ...sides({ raise: [36, 84], fwd: [-40, 125], elbow: [30, 12], hip: [26, 8], knee: [24, 18], ankle: [4, 34] }),
    },
    def: 0,
    // wind back a touch further, then unwind faster and faster: legs and hips first, the arm whips through last and carries past
    motion: { ms: 1400, ease: 'in', power: 3, anticipate: 0.08, overshoot: 0.06, lead: ['hipTip', 'hipTurn', ...LEGS], lag: both('raise', 'fwd', 'elbow'), overlap: 0.22 },
  },
  // sighting along the front arm, then the throw: the back arm comes through as the chest turns
  spear: {
    from: {
      twist: 4, lean: 3, bend: 0, headTurn: 55,
      ...sides({ raise: [72, 70], fwd: [10, -15], roll: [0, 70], elbow: [5, 55], hip: [28, -22], knee: [12, 14], ankle: [0, 40] }),
    },
    to: {
      twist: 34, lean: 6, bend: 10, headTurn: 18,
      ...sides({ raise: [40, 95], fwd: [-20, 95], roll: [0, 20], elbow: [25, 15], hip: [32, -26], knee: [22, 10], ankle: [0, 45] }),
    },
    def: 0,
    // draw back, then the throw speeds up all the way to the release: the body turns before the arm comes over
    motion: { ms: 1300, ease: 'in', power: 3, anticipate: 0.1, overshoot: 0.06, lead: [...LEGS, 'twist', 'lean', 'bend'], lag: both('raise', 'fwd', 'roll', 'elbow'), overlap: 0.2 },
  },
  // the drawing hand starts on the string in front of the chest, then pulls back level, past the face
  // (the two keys between keep the hand travelling along the draw line instead of swinging up)
  archer: {
    // (the chest opens a little as the shoulder blades squeeze together behind the draw)
    // (three keys between, solved so the hand travels back along the draw line at an even pace)
    from: { twist: -4, raiseR: 74, fwdR: 160, rollR: -70, elbowR: 46, twistR: 80, fistR: 60 },
    via: [
      { twist: -5.5, raiseR: 63.5, fwdR: 153.3, rollR: -70, elbowR: 74.8, twistR: 70, fistR: 62.5 },
      { twist: -7, raiseR: 65, fwdR: 104.3, rollR: -70, elbowR: 104.8, twistR: 60, fistR: 65 },
      { twist: -8.5, raiseR: 68, fwdR: 89.3, rollR: -55, elbowR: 126.8, twistR: 50, fistR: 67.5 },
    ],
    to: { twist: -10, raiseR: 104, fwdR: 25, rollR: 8, elbowR: 145, twistR: 40, fistR: 70 },
    def: 100,
    // a steady, even draw that eases in and settles into the anchor at the jaw, the hand touching
    // a hair past it before it locks. Archers draw with the back: the chest and shoulder blades
    // start it, and the whole arm moves as one so the hand stays on the draw line
    motion: { ms: 2200, ease: 'inOut', power: 2.2, overshoot: 0.015, lead: ['twist'], overlap: 0.12 },
  },
  // from the guard to full reach: the back foot turns, the hips and chest drive round, the arm shoots out
  punch: {
    from: {
      hipTurn: 8, twist: -4, bend: 2, headTurn: -12, headNod: 4,
      ...sides({ raise: [60, 35], fwd: [97, 95], roll: [-70, -50], elbow: [120, 125], twist: [30, 30], hip: [24, -14], knee: [20, 16], ankle: [0, 6], turn: [16, 14] }),
    },
    // two keys between, so the fist travels straight out at chin height instead of looping up
    via: [
      {
        hipTurn: 13, twist: 5, bend: 4, headTurn: -23, headNod: 6,
        ...sides({ raise: [60, 44], fwd: [97, 92], roll: [-70, -27], elbow: [120, 104], twist: [30, 23], hip: [24, -15], knee: [20, 20], ankle: [0, 13], turn: [16, 17] }),
      },
      {
        hipTurn: 17, twist: 15, bend: 6, headTurn: -34, headNod: 8,
        ...sides({ raise: [60, 59], fwd: [97, 84], roll: [-70, -7], elbow: [120, 76], twist: [30, 17], hip: [24, -15], knee: [20, 24], ankle: [0, 19], turn: [16, 19] }),
      },
    ],
    to: {
      hipTurn: 22, twist: 24, bend: 8, headTurn: -45, headNod: 10,
      ...sides({ raise: [60, 110], fwd: [97, 74], roll: [-70, 35], elbow: [120, 1], twist: [30, 10], hip: [24, -16], knee: [20, 28], ankle: [0, 26], turn: [16, 22] }),
    },
    def: 100,
    // a small load, then the punch picks up speed all the way to contact - it is fastest as it lands,
    // stops dead and recoils a touch. The back foot and hips fire first, the chest leans in and the chin
    // tucks behind the shoulder, and the fist comes last, turning over as it lands
    motion: { ms: 650, ease: 'in', power: 2, anticipate: 0.06, overshoot: 0.035, lead: ['hipTurn', 'twist', ...LEGS], lag: both('raise', 'fwd', 'roll', 'elbow', 'twist'), overlap: 0.25 },
  },
}

/**
 * Poses that come as a set to switch between (see LessonDef.variants); the labels are in TEXT.
 * An option can bring its own camera, for a shot that is as much about the view as the pose.
 */
const thinker = POSES.find((p) => p.id === 'thinker')!.pose
const biceps = POSES.find((p) => p.id === 'biceps')!.pose
const rest = POSES.find((p) => p.id === 'rest')!.pose

interface Variant {
  pose: Pose
  view?: Partial<ViewDef>
}

const VARIANTS: Record<string, Variant[]> = {
  stance: [{ pose: STANCE_RIGHT }, { pose: STANCE_LEFT }],
  // folded over, chin on the hand / sitting up straight, hands resting on the thighs
  thinker: [
    { pose: thinker },
    {
      pose: {
        ...thinker,
        bend: 0, twist: 0, lean: 0, headNod: 0, headTurn: 0,
        ...sides({ raise: [10, 10], fwd: [55, 55], roll: [0, 0], elbow: [55, 55], twist: [100, 100], fist: [20, 20] }),
      },
    },
  ],
  // the front double biceps, and the back one: turned round, arms a touch higher and wider to
  // spread the lats, one foot drawn back onto its toes
  biceps: [
    { pose: biceps },
    {
      pose: {
        ...biceps,
        hipTurn: 180, bend: -4,
        ...sides({ raise: [80, 80], fwd: [4, 4], hip: [0, -10], spread: [7, 4], turn: [14, 8], knee: [5, 16], ankle: [0, 34] }),
      },
    },
  ],
  rest: [
    { pose: rest },
    // turning to look back over the left shoulder: the head turns first and furthest, the chest follows
    { pose: { ...rest, twist: 32, lean: -6, headTurn: 78, headNod: 6, headTilt: -8, fwdL: -12, fwdR: 40 } },
    // the epic shot: squared up and ready - chest up, shoulders back, a wider stance, fists closed,
    // chin up and the head turned to show the profile. The camera comes in close from straight
    // behind and a little above, so the head, the spread of the shoulders and the back fill the frame
    {
      pose: {
        ...rest,
        hipTilt: -3, hipTurn: 0, bend: -6, lean: -2, twist: 8, headTurn: 42, headNod: -6, headTilt: -3,
        ...sides({ raise: [16, 18], fwd: [4, 8], roll: [-14, -10], elbow: [16, 20], twist: [70, 66], fist: [90, 90], hip: [2, 0], spread: [12, 9], turn: [16, 12], knee: [6, 2], ankle: [2, 0] }),
      },
      view: { target: [0, 3.4, 0], fit: [6.6, 7.8], az: 185, el: 20 },
    },
  ],
}

/* ───────────────────────── the skeleton ───────────────────────── */

/** The body-specific measures of the skeleton (see female.ts). */
interface Build {
  female: boolean
  shoulderAt: ReturnType<typeof makeShoulder>
  hipX: number
  /** Extra slant of the thigh in to the knee (radians), undone at the knee. */
  q: number
  /** The leg's size against the trunk. */
  legK: number
  lumbar: number
  carry: number
  handK: number
}

const MALE: Build = { female: false, shoulderAt: makeShoulder(1, 1), hipX: HIP_X, q: 0, legK: 1, lumbar: 0, carry: CARRY, handK: 1 }
const FEMALE: Build = {
  female: true,
  shoulderAt: makeShoulder(RIBS_X, RIBS_Z),
  hipX: HIP_X_F,
  q: Q_EXTRA * DEG,
  legK: LEG_K,
  lumbar: LUMBAR,
  carry: CARRY_FEMALE,
  handK: HAND_K,
}

/** Quarter-turn helpers. */
const q = (axis: Vector3, deg: number) => new Quaternion().setFromAxisAngle(axis, deg * DEG)
const turnBy = (rot: Quaternion, k: number) => new Matrix4().makeRotationFromQuaternion(new Quaternion().slerp(rot, k))
const flipIf = (side: Side, m: Matrix4) => (side === 'L' ? m : mul(FLIP, m, FLIP))
const scale = (k: number) => new Matrix4().makeScale(k, k, k)

/** The left-hand frames of one leg, in hip-block space, for that side's values. */
function legChain(pose: Pose, s: Side, b: Build) {
  const head = FEMUR.head
  const hipRot = q(X, -pose[`hip${s}`])
    .multiply(new Quaternion().setFromAxisAngle(Z, pose[`spread${s}`] * DEG - b.q))
    .multiply(q(Y, pose[`turn${s}`]))
  const hip = translate(b.hipX, 0, 0)
  // the whole leg is sized about the hip joint, a little more with each step down the thigh
  const thigh = (k: number) =>
    mul(hip, translate(...head), turnBy(hipRot, k), scale(1 + (b.legK - 1) * k), translate(-head[0], -head[1], -head[2]))
  const femur = thigh(1)
  const knee = (k: number) => mul(femur, translate(...KNEE), rotZ(b.q * k), rotX(pose[`knee${s}`] * DEG * k))
  const tibia = knee(1)
  const ankle = mul(tibia, translate(...ANKLE))
  const foot = mul(ankle, rotX(pose[`ankle${s}`] * DEG))
  const toes = mul(foot, translate(...BALL))
  const patella = mul(knee(PATELLA_TURN), translate(...patellaFrame(pose[`knee${s}`] / 135)))
  return { hip, thigh, femur, knee, tibia, ankle, foot, toes, patella }
}

/** Points on the sole (foot frame) and the toe tips (toes frame) that can touch the floor. */
const SOLE: Vec3[] = [
  [0, -0.7, -0.45],
  [-0.3, -0.7, 1.1],
  [0.35, -0.7, 0.9],
]
const TOE_TIP: Vec3 = [-0.25, -0.12, 0.5]

/** The lowest point of either foot, for a hip block placed by `root`. */
function lowest(pose: Pose, root: Matrix4, b: Build): number {
  let low = Infinity
  for (const s of ['L', 'R'] as Side[]) {
    const c = legChain(pose, s, b)
    const at = (m: Matrix4, p: Vec3) => new Vector3(...p).applyMatrix4(mul(root, flipIf(s, m))).y
    for (const p of SOLE) low = Math.min(low, at(c.foot, p))
    low = Math.min(low, at(c.toes, TOE_TIP))
  }
  return low
}

const hipBlock = (pose: Pose) => mul(rotY(pose.hipTurn * DEG), rotX(pose.hipTip * DEG), rotZ(pose.hipTilt * DEG))

/** The height of the floor: where the male feet are when he stands. Both bodies stand on it. */
const FLOOR = lowest(STAND, hipBlock(STAND), MALE)

/*
 * The female pelvis rests tipped a little further forward. The waist bends back by the
 * same amount, so the rib cage stays upright and the small of the back curves more, and
 * the hips swing the legs forward by it, so they still hang straight.
 */
function restTilt(pose: Pose): Pose {
  const t = PELVIC_TILT
  return { ...pose, hipTip: pose.hipTip + t, bend: pose.bend - t, hipL: pose.hipL + t, hipR: pose.hipR + t }
}

/** The hand's finger frames for a fist of 0..100. */
function handPose(fist: number) {
  const t = fist / 100
  return handRig.frames({ curl: 14 + 76 * t, spread: 6 * (1 - t), thumb: 15 + 85 * t })
}

function frames(given: Pose, b: Build): FrameGetter {
  const pose = b.female ? restTilt(given) : given
  // the hip block, lifted so the lower foot stands on the floor
  const tilt = hipBlock(pose)
  const root = mul(translate(0, FLOOR - lowest(pose, tilt, b), 0), tilt)

  const legs = { L: legChain(pose, 'L', b), R: legChain(pose, 'R', b) }
  const hands = { L: handPose(pose.fistL), R: handPose(pose.fistR) }
  const shoulder = (s: Side) => {
    const turn = q(new Vector3(-Math.sin(pose[`fwd${s}`] * DEG), 0, Math.cos(pose[`fwd${s}`] * DEG)), pose[`raise${s}`]).multiply(
      q(Y, pose[`roll${s}`]),
    )
    return b.shoulderAt(pose[`raise${s}`], turn)
  }
  const shoulders = { L: shoulder('L'), R: shoulder('R') }
  const headTurn = q(Y, pose.headTurn).multiply(q(X, pose.headNod)).multiply(q(Z, -pose.headTilt))

  const fore = (s: Side, k: number) => {
    const m = mul(translate(0, ELBOW_Y, 0), rotX(-pose[`elbow${s}`] * DEG), rotZ(b.carry))
    if (k > 0) m.multiply(rotAbout(RADIUS_HEAD, TWIST_AXIS, pose[`twist${s}`] * DEG * k))
    return m
  }

  return makeFrames((name, k, get) => {
    switch (name) {
      case 'pelvis':
        return root
      case 'w':
        if (k === 0) return root
        return mul(root, waistFrame(pose, k, b.lumbar))
      case 'ribs':
        return get('w@1')
      case 'neck':
        return mul(get('ribs'), translate(...NECK), turnBy(headTurn, k), translate(-NECK[0], -NECK[1], -NECK[2]))
    }
    const m = /^([a-z]+)([LR])(?:\/(.+))?$/.exec(name)
    if (!m) return IDENTITY
    const [, part, s, bone] = m as unknown as [string, string, Side, string | undefined]
    const fix = (t: Matrix4) => flipIf(s, t)
    switch (part) {
      // ── shoulder and arm ──
      case 'clav':
      case 'scap':
      case 'sh':
      case 'arm': {
        return mul(get('ribs'), fix(shoulders[s][part as 'clav' | 'scap' | 'sh' | 'arm']))
      }
      case 'hum':
        return mul(get('ribs'), fix(shoulders[s].hum(k)))
      case 'fore':
        return mul(get(`arm${s}`), fix(fore(s, k)))
      case 'elb':
        return mul(get(`arm${s}`), fix(elbowHalf(pose[`elbow${s}`], b.carry)))
      case 'rad':
        return get(`fore${s}@1`)
      case 'hand': {
        const hand = mul(get(`rad${s}`), fix(translate(...WRIST)), scale(b.handK))
        return bone ? mul(hand, fix(hands[s](bone))) : hand
      }
      // ── leg ──
      case 'hip':
        return mul(root, fix(legs[s].hip))
      case 'thigh':
        return mul(root, fix(legs[s].thigh(k)))
      case 'knee':
        return mul(root, fix(legs[s].knee(k)))
      case 'femur':
      case 'tibia':
      case 'patella':
      case 'ankle':
      case 'foot':
      case 'toes':
        return mul(root, fix(legs[s][part as 'femur' | 'tibia' | 'patella' | 'ankle' | 'foot' | 'toes']))
      default:
        return IDENTITY
    }
  })
}

function buildRig(b: Build): RigDef {
  return {
    id: 'figure',
    controls: CONTROLS.map(([id, label, min, max, def, lo, hi]) => ({ id, label, min, max, def, lo, hi, hidden: !SHOWN.has(id) })),
    // the poses are picked in the side panel, each a lesson of its own
    presets: [],
    groups: b.female ? [breastGroup, ...groups] : groups,
    sweeps: buildSweeps(b.female),
    drives: (pose) => ({
      bend: pose.bend / 40,
      armsL: pose.raiseL / LIFT_MAX,
      armsR: pose.raiseR / LIFT_MAX,
      elbowL: pose.elbowL / 145,
      elbowR: pose.elbowR / 145,
    }),
    frames: (pose) => frames(pose, b),
  }
}

export const figureRig = buildRig(MALE)
export const figureRigFemale = buildRig(FEMALE)

/* ───────────────────────── lessons ───────────────────────── */

const SIDES: LessonDef['sides'] = ['Front', 'Left side', 'Back', 'Right side']
const VIEW = { target: [0, -0.6, 0] as Vec3, fit: [9.5, 17.6] as [number, number], az: 22, el: 4 }

interface PoseText {
  title: string
  /** The captions for this pose's move (see MOVES). */
  move?: Pick<MoveDef, 'label' | 'lo' | 'hi'>
  /** The captions for a pair of poses to switch between (see VARIANTS). */
  switch?: { label: string; options: string[] }
  blurb: string
  tips: string[]
  /** The blocks worth a label in this pose. */
  labels: string[]
  view?: Partial<LessonDef['view']>
}

const TEXT: Record<string, PoseText> = {
  stand: {
    title: 'Standing figure',
    blurb: 'Every block in this site on one body. Pick a pose below and watch the same blocks carry it.',
    tips: [
      'The body is three masses - head, rib cage, hips - linked by the neck and the waist.',
      'Arms hang to the middle of the thigh; the elbow sits at the waist.',
      'Use this as the reference: in every pose, ask which of the three masses moved.',
    ],
    labels: ['pecs', 'delts', 'abs', 'obliques', 'biceps', 'quads', 'sartorius', 'shin', 'neck'],
  },
  stance: {
    switch: { label: 'Stand on', options: ['Right leg', 'Left leg'] },
    title: 'Single-leg stand',
    blurb: 'All the weight on one leg. That hip rides up, the other drops, and the shoulders tilt the other way to keep the head over the foot. Switch legs and compare - the two sides are not quite the same.',
    tips: [
      'Draw the hip line and the shoulder line first: they tilt towards each other on the weight-bearing side.',
      'The weight leg is straight and sits under the pit of the neck; the free knee bends and drops.',
      'Most people favour one leg: they sink deeper onto it and often rest a hand on that hip.',
      'The waist squeezes on the weight side and stretches on the free side.',
    ],
    labels: ['obliques', 'abs', 'pecs', 'delts', 'glute-med', 'tfl', 'quads', 'neck'],
    // a three-quarter view from her left, at eye level
    view: { az: 40, el: 0 },
  },
  thinker: {
    switch: { label: 'Pose', options: ['Chin on hand', 'Sitting up'] },
    title: 'The Thinker',
    blurb: 'Seated and folded forward: the rib cage tips down over the hips and twists so the right elbow can land on the left knee.',
    tips: [
      'Look from the side: the back is one long curve from the hips to the head.',
      'The twist lives in the waist - the hips face forward, the chest turns.',
      'Thighs are level and foreshortened from the front; knees and feet carry the weight.',
    ],
    labels: ['abs', 'obliques', 'pecs', 'delts', 'triceps', 'flexors', 'quads', 'calf'],
    view: { target: [0, -3.4, 0.8], fit: [10, 14], az: 35 },
  },
  discus: {
    move: { label: 'Throw', lo: 'wind up', hi: 'release' },
    title: 'Discus thrower',
    blurb: 'The wound-up spring before the throw: hips turned one way, chest the other, the throwing arm swung high behind.',
    tips: [
      'Find the two boxes: the hips face forward-left, the rib cage is wrenched round to the right.',
      'The arms make one long curve through the shoulders, like a bow.',
      'The weight is on the bent right leg; the left trails on its toes.',
    ],
    labels: ['obliques', 'lats', 'serratus', 'delts', 'glute-max', 'quads', 'hamstrings', 'calf'],
    view: { target: [0, -1.2, 0], fit: [11, 16], az: 50 },
  },
  spear: {
    move: { label: 'Throw', lo: 'take aim', hi: 'release' },
    title: 'Spear thrower',
    blurb: 'A wide, steady stance with both arms spread level, sighting along the front arm before the throw.',
    tips: [
      'The arms make one straight line across the shoulders; the chest stays square between them.',
      'The weight sits between the feet - the back heel lifts as the body drives forward.',
      'The head turns to look along the front arm: watch the neck strap stand out.',
    ],
    labels: ['delts', 'pecs', 'neck', 'traps', 'biceps', 'triceps', 'abs', 'quads', 'tfl'],
    view: { target: [0, -0.6, 0], fit: [14, 17.6], az: 15 },
  },
  biceps: {
    switch: { label: 'Side', options: ['Front', 'Back'] },
    title: 'Double biceps',
    blurb: 'Upper arms out level, forearms up, fists tight: every block of the arm and shoulder squeezed into view.',
    tips: [
      'The upper arm turns outward so the forearm can point up - the biceps faces the sky.',
      'With the arms up, the lats flare out under the armpits and the chest stretches wide.',
      'The deltoid caps the shoulder like a ball; the triceps hangs underneath.',
    ],
    labels: ['biceps', 'brachialis', 'delts', 'pecs', 'lats', 'traps', 'flexors', 'abs', 'obliques'],
    view: { target: [0, -0.2, 0], fit: [10.5, 17.6], az: 15 },
  },
  archer: {
    move: { label: 'Draw the bow', lo: 'on the string', hi: 'full draw' },
    title: 'Archer',
    blurb: 'Full draw: one arm locked out at the target, the other elbow pulled back past the face, the shoulder blades squeezed together.',
    tips: [
      'The two arms and the shoulders make one straight line, from the front hand to the back elbow.',
      'The back is the engine: the draw pulls the shoulder blades together and the rhomboids and traps bunch up.',
      'The bow arm is straight but not stiff - the deltoid holds it up, the triceps locks the elbow.',
      'The head turns to sight along the front arm; the chin stays level.',
    ],
    labels: ['delts', 'traps', 'triceps', 'biceps', 'lats', 'neck', 'obliques', 'quads'],
    view: { target: [0, 0.2, 0], fit: [17, 17.6], az: -35, el: 14 },
  },
  punch: {
    move: { label: 'Throw the punch', lo: 'guard', hi: 'full reach' },
    title: 'Straight punch',
    blurb: 'The punch lands at full reach. The power starts at the back foot and climbs up through the turning hips and chest into the arm.',
    tips: [
      'Follow the twist from the floor up: the back heel lifts, the hips turn, the chest turns further.',
      'The punching arm, the shoulders and the back leg line up behind the fist.',
      'The serratus and pecs push the arm out; the deltoid caps the shoulder against the chin.',
      'The other fist stays home by the chin, its elbow tucked over the ribs.',
    ],
    labels: ['pecs', 'serratus', 'delts', 'triceps', 'obliques', 'lats', 'glute-max', 'calf'],
    view: { target: [0, 0, 1.5], fit: [13, 17.6], az: -65, el: 6 },
  },
  rest: {
    switch: { label: 'Pose', options: ['Default', 'Turn head', 'Epic shot'] },
    title: 'Standing, from behind',
    blurb: 'A relaxed stand seen from the back: weight on the right leg, the arms hanging loose, the head turned and dropped a little.',
    tips: [
      'From behind, the spine is the centre line: follow it from the skull down to where it disappears between the hip dimples.',
      'The weight leg is straight and sits under the neck; its hip rides up, and the buttock on that side tightens.',
      'The free knee softens and drops, and its foot turns out a little.',
      'The shoulder blades sit flat on the rib cage with the arms down - the traps and lats frame them.',
    ],
    labels: ['traps', 'lats', 'delts', 'triceps', 'glute-max', 'glute-med', 'hamstrings', 'calf'],
    view: { target: [0, -0.6, 0], fit: [9.5, 17.6], az: 180, el: 6 },
  },
}

export const figureLessons: LessonDef[] = POSES.map((p) => {
  const t = TEXT[p.id]
  const m = MOVES[p.id]
  const move: MoveDef | undefined = m && t.move && { ...t.move, keys: [m.from, ...(m.via ?? []), m.to], def: m.def, motion: m.motion }
  const v = VARIANTS[p.id]
  const sw = t.switch
  const variants: LessonDef['variants'] = v &&
    sw && {
      label: sw.label,
      options: v.map((own, i) => ({ label: sw.options[i], pose: pose(own.pose), view: own.view })),
    }
  return {
    id: p.id === 'stand' ? 'figure' : `pose-${p.id}`,
    rig: 'figure',
    section: 'Poses',
    title: t.title,
    short: p.label,
    blurb: t.blurb,
    show: MUSCLE_GROUPS,
    view: { ...VIEW, ...t.view },
    sides: SIDES,
    tips: t.tips,
    // the pose is where its move rests, so the slider starts in step with the model
    pose: variants ? variants.options[0].pose : move ? { ...p.pose, ...blendMove(move, move.def) } : p.pose,
    labels: t.labels,
    move,
    variants,
  }
})
