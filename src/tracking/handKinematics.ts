import type { Category, HandLandmarkerResult, Landmark, NormalizedLandmark } from '@mediapipe/tasks-vision';
import {
  createPalmFrame,
  FINGER_CHAINS,
  FINGER_NAMES,
  type FingerCurl,
  type PalmFrame,
  LANDMARK,
  type DualHandControllers,
  type HandControllerData,
  type HandSide,
  type Point3D,
} from '../types/handTracking';
import { LandmarkBankFilter } from './oneEuroFilter';

const STAGE_WIDTH = 4.6;
const STAGE_HEIGHT = 3.1;
const HAND_MODEL_SCALE = 8.6;
const REFERENCE_APPARENT_SPAN = 0.24;
const DEPTH_SENSITIVITY = 5.2;

/** Grace period (ms) before marking a briefly occluded hand as untracked */
export const TRACKING_HOLD_MS = 160;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function dist3D(a: Point3D, b: Point3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Generates an anatomical 21-joint resting pose in 3D scene coordinates
 * for a hand controller before tracking begins or while idle.
 */
export function createRestingHandJoints(side: HandSide): Point3D[] {
  // Mirror-view resting stance:
  // Left hand rests at -X (thumb on inner +X side), Right hand rests at +X (thumb on inner -X side)
  const centerX = side === 'Left' ? -1.15 : 1.15;
  const baseY = -0.68;
  const baseZ = 0.0;
  // Inner direction toward center of screen (+1 for Left hand, -1 for Right hand)
  const innerSign = side === 'Left' ? 1 : -1;

  const joints: Point3D[] = Array.from({ length: 21 }, () => ({ x: centerX, y: baseY, z: baseZ }));

  const set = (idx: number, localInnerX: number, localY: number, localZ: number) => {
    joints[idx] = {
      x: centerX + localInnerX * innerSign,
      y: baseY + localY,
      z: baseZ + localZ,
    };
  };

  // 0: Wrist
  set(0, 0.0, 0.0, 0.0);

  // 1..4: Thumb (angled inward and slightly forward toward viewer)
  set(1, 0.19, 0.16, 0.06);
  set(2, 0.34, 0.35, 0.11);
  set(3, 0.44, 0.53, 0.15);
  set(4, 0.49, 0.68, 0.18);

  // 5..8: Index
  set(5, 0.20, 0.56, 0.02);
  set(6, 0.21, 0.83, 0.06);
  set(7, 0.21, 1.03, 0.11);
  set(8, 0.20, 1.19, 0.16);

  // 9..12: Middle
  set(9, 0.06, 0.59, 0.01);
  set(10, 0.06, 0.89, 0.05);
  set(11, 0.06, 1.11, 0.11);
  set(12, 0.06, 1.28, 0.16);

  // 13..16: Ring
  set(13, -0.08, 0.56, 0.0);
  set(14, -0.09, 0.83, 0.05);
  set(15, -0.09, 1.03, 0.10);
  set(16, -0.09, 1.19, 0.15);

  // 17..20: Pinky
  set(17, -0.21, 0.50, -0.01);
  set(18, -0.23, 0.72, 0.04);
  set(19, -0.24, 0.88, 0.09);
  set(20, -0.24, 1.01, 0.14);

  return joints;
}

function sub(a: Point3D, b: Point3D): Point3D {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function len(a: Point3D): number {
  return Math.hypot(a.x, a.y, a.z);
}

function cross(a: Point3D, b: Point3D): Point3D {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function setNormalized(out: Point3D, v: Point3D): void {
  const l = len(v) || 1;
  out.x = v.x / l;
  out.y = v.y / l;
  out.z = v.z / l;
}

/**
 * Palm orientation from wrist (0), index MCP (5) and pinky MCP (17).
 * Axes are orthonormal; zAxis points out of the palm. `joints` must be in scene space
 * (+X right, +Y up, +Z toward viewer) and `mirrorX` tells whether it is a mirrored (selfie) view.
 */
export function computePalmFrame(
  joints: readonly Point3D[],
  side: HandSide,
  mirrorX: boolean,
  out: PalmFrame,
): void {
  const wrist = joints[LANDMARK.WRIST];
  const index = joints[LANDMARK.INDEX_MCP];
  const pinky = joints[LANDMARK.PINKY_MCP];

  out.origin.x = (wrist.x * 1.35 + index.x + pinky.x) / 3.35;
  out.origin.y = (wrist.y * 1.35 + index.y + pinky.y) / 3.35;
  out.origin.z = (wrist.z * 1.35 + index.z + pinky.z) / 3.35;

  const mid = {
    x: (index.x + pinky.x) * 0.5,
    y: (index.y + pinky.y) * 0.5,
    z: (index.z + pinky.z) * 0.5,
  };
  const up = sub(mid, wrist);
  out.length = Math.max(len(up), 0.15);
  setNormalized(out.yAxis, up);

  // Palm facing the camera: pinky-index vector flips with handedness and mirroring
  const across = (side === 'Right') === mirrorX ? sub(pinky, index) : sub(index, pinky);
  out.width = Math.max(len(across), 0.14);

  let normal = cross(across, out.yAxis);
  if (len(normal) < 1e-5) normal = { x: 0, y: 0, z: 1 };
  setNormalized(out.zAxis, normal);

  // Re-orthogonalize x = y cross z
  setNormalized(out.xAxis, cross(out.yAxis, out.zAxis));
}

function bendAngle(a: Point3D, b: Point3D, c: Point3D): number {
  // Angle between direction a->b and b->c (0 = straight)
  const u = sub(b, a);
  const v = sub(c, b);
  const d = len(u) * len(v);
  if (d < 1e-6) return 0;
  const cos = clamp((u.x * v.x + u.y * v.y + u.z * v.z) / d, -1, 1);
  return Math.acos(cos);
}

/** Maximum plausible bend per finger joint, used to normalize curl to 0..1 */
const MAX_BEND: Record<string, [number, number, number]> = {
  thumb: [0.7, 1.0, 1.1],
  index: [1.5, 1.75, 1.3],
  middle: [1.5, 1.75, 1.3],
  ring: [1.5, 1.75, 1.3],
  pinky: [1.5, 1.75, 1.3],
};

/** Joint bend angles along each of the 5 finger chains. Writes into `out` (length 5). */
export function computeFingerCurls(joints: readonly Point3D[], out: FingerCurl[]): void {
  const wrist = joints[LANDMARK.WRIST];
  for (let f = 0; f < FINGER_NAMES.length; f++) {
    const name = FINGER_NAMES[f];
    const [c0, c1, c2, c3] = FINGER_CHAINS[name];
    const a0 = bendAngle(wrist, joints[c0], joints[c1]);
    const a1 = bendAngle(joints[c0], joints[c1], joints[c2]);
    const a2 = bendAngle(joints[c1], joints[c2], joints[c3]);
    const max = MAX_BEND[name];
    const target = out[f];
    target.angles[0] = a0;
    target.angles[1] = a1;
    target.angles[2] = a2;
    target.curl = clamp(
      (a0 / max[0] + a1 / max[1] + a2 / max[2]) / 3,
      0,
      1,
    );
  }
}

function createFingerCurls(): FingerCurl[] {
  return FINGER_NAMES.map(() => ({ angles: [0, 0, 0] as [number, number, number], curl: 0 }));
}

export function createInitialHandController(side: HandSide): HandControllerData {
  return {
    palm: createPalmFrame(),
    fingers: createFingerCurls(),
    side,
    isTracked: false,
    confidence: 0,
    lastSeenMs: 0,
    normalizedLandmarks: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 })),
    worldJoints: createRestingHandJoints(side),
    pinchStrength: 0,
    grabStrength: 0,
  };
}

export function createDualHandControllers(): DualHandControllers {
  return {
    Left: createInitialHandController('Left'),
    Right: createInitialHandController('Right'),
  };
}

/**
 * Computes pinch strength (0..1) from thumb tip (4) to index tip (8)
 * normalized by palm length (wrist 0 to middle MCP 9).
 */
function computePinchStrength(joints: readonly Point3D[]): number {
  const palmLen = Math.max(dist3D(joints[LANDMARK.WRIST], joints[LANDMARK.MIDDLE_MCP]), 0.25);
  const tipDist = dist3D(joints[LANDMARK.THUMB_TIP], joints[LANDMARK.INDEX_TIP]);
  const ratio = tipDist / palmLen;
  // ratio <= 0.26 -> full pinch (1.0), ratio >= 0.85 -> open (0.0)
  return clamp(1 - (ratio - 0.26) / (0.85 - 0.26), 0, 1);
}

/**
 * Computes average finger curl / grab strength (0 = open hand, 1 = closed fist).
 */
function computeGrabStrength(joints: readonly Point3D[]): number {
  const wrist = joints[LANDMARK.WRIST];
  const palmLen = Math.max(dist3D(wrist, joints[LANDMARK.MIDDLE_MCP]), 0.25);
  const tipIndices = [
    LANDMARK.INDEX_TIP,
    LANDMARK.MIDDLE_TIP,
    LANDMARK.RING_TIP,
    LANDMARK.PINKY_TIP,
  ];

  let sum = 0;
  for (const tipIdx of tipIndices) {
    const ratio = dist3D(wrist, joints[tipIdx]) / palmLen;
    // Open finger tip is ~2.05x palmLen from wrist; curled fist is ~0.95x palmLen
    const curl = clamp(1 - (ratio - 0.95) / (2.0 - 0.95), 0, 1);
    sum += curl;
  }
  return sum / tipIndices.length;
}

/**
 * Converts a single detected hand's raw MediaPipe landmarks into:
 * 1) Mirrored normalized 2D+Z landmarks for the preview overlay (`outNormalized`)
 * 2) Metric 3D scene joint coordinates positioned in the R3F viewport (`outWorld3D`)
 */
export function mapLandmarksToScene(
  rawNormalized: readonly NormalizedLandmark[],
  rawWorld: readonly Landmark[] | undefined,
  mirrorX: boolean,
  videoAspect: number,
  outNormalized: Point3D[],
  outWorld3D: Point3D[],
): void {
  for (let i = 0; i < 21; i++) {
    const lm = rawNormalized[i];
    outNormalized[i].x = mirrorX ? 1 - lm.x : lm.x;
    outNormalized[i].y = lm.y;
    outNormalized[i].z = lm.z;
  }

  const wristNorm = outNormalized[LANDMARK.WRIST];
  const midMcpRaw = rawNormalized[LANDMARK.MIDDLE_MCP];
  const wristRaw = rawNormalized[LANDMARK.WRIST];
  const idxMcpRaw = rawNormalized[LANDMARK.INDEX_MCP];
  const pnkMcpRaw = rawNormalized[LANDMARK.PINKY_MCP];

  // Apparent 2D palm span (aspect-corrected) to estimate distance from camera cleanly
  const palmLen2D = Math.hypot(
    (midMcpRaw.x - wristRaw.x) * videoAspect,
    midMcpRaw.y - wristRaw.y,
  );
  const knuckleWidth2D = Math.hypot(
    (pnkMcpRaw.x - idxMcpRaw.x) * videoAspect,
    pnkMcpRaw.y - idxMcpRaw.y,
  );
  const apparentSpan = Math.max(palmLen2D, knuckleWidth2D * 1.15);

  const wristX = (wristNorm.x - 0.5) * STAGE_WIDTH;
  const wristY = (0.5 - wristNorm.y) * STAGE_HEIGHT - 0.12;
  const wristZ = clamp(
    (apparentSpan - REFERENCE_APPARENT_SPAN) * DEPTH_SENSITIVITY,
    -1.45,
    1.25,
  );

  const signX = mirrorX ? -1 : 1;

  if (rawWorld && rawWorld.length >= 21) {
    const w0 = rawWorld[LANDMARK.WRIST];
    for (let i = 0; i < 21; i++) {
      const wi = rawWorld[i];
      outWorld3D[i].x = wristX + (wi.x - w0.x) * signX * HAND_MODEL_SCALE;
      outWorld3D[i].y = wristY - (wi.y - w0.y) * HAND_MODEL_SCALE;
      outWorld3D[i].z = wristZ - (wi.z - w0.z) * HAND_MODEL_SCALE;
    }
  } else {
    for (let i = 0; i < 21; i++) {
      const ni = outNormalized[i];
      outWorld3D[i].x = wristX + (ni.x - wristNorm.x) * STAGE_WIDTH;
      outWorld3D[i].y = wristY - (ni.y - wristNorm.y) * STAGE_HEIGHT;
      outWorld3D[i].z = wristZ - (ni.z - wristNorm.z) * STAGE_WIDTH * 0.85;
    }
  }
}

interface CandidateHand {
  index: number;
  side: HandSide;
  score: number;
  mirroredWristX: number;
}

function parseHandSide(categories: readonly Category[] | undefined, swapHandedness: boolean): {
  side: HandSide;
  score: number;
} {
  const top = categories?.[0];
  const rawName = top?.categoryName || top?.displayName || 'Right';
  let side: HandSide = rawName.toLowerCase() === 'left' ? 'Left' : 'Right';
  if (swapHandedness) {
    side = side === 'Left' ? 'Right' : 'Left';
  }
  return {
    side,
    score: top?.score ?? 0.5,
  };
}

/**
 * Stateful processor that maps MediaPipe detections cleanly to two independent
 * Left and Right hand controllers with per-controller 1-Euro stabilization
 * and collision-free handedness disambiguation.
 */
export class DualHandControllerProcessor {
  private readonly filters: Record<HandSide, LandmarkBankFilter> = {
    Left: new LandmarkBankFilter(21, 1.75, 0.45),
    Right: new LandmarkBankFilter(21, 1.75, 0.45),
  };

  private readonly scratchWorld: Record<HandSide, Point3D[]> = {
    Left: Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 })),
    Right: Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 })),
  };

  reset(controllers: DualHandControllers): void {
    for (const side of ['Left', 'Right'] as const) {
      this.filters[side].reset();
      const ctrl = controllers[side];
      ctrl.isTracked = false;
      ctrl.confidence = 0;
      ctrl.lastSeenMs = 0;
      ctrl.pinchStrength = 0;
      ctrl.grabStrength = 0;
      const resting = createRestingHandJoints(side);
      for (let i = 0; i < 21; i++) {
        ctrl.worldJoints[i].x = resting[i].x;
        ctrl.worldJoints[i].y = resting[i].y;
        ctrl.worldJoints[i].z = resting[i].z;
      }
    }
  }

  updateFromResult(
    result: HandLandmarkerResult,
    controllers: DualHandControllers,
    timestampMs: number,
    options: {
      mirrorX: boolean;
      swapHandedness: boolean;
      videoAspect: number;
    },
  ): void {
    const { mirrorX, swapHandedness, videoAspect } = options;
    const count = Math.min(result.landmarks?.length ?? 0, 2);
    const handednessList = result.handedness ?? result.handednesses ?? [];

    const candidates: CandidateHand[] = [];
    for (let i = 0; i < count; i++) {
      const lm = result.landmarks[i];
      if (!lm || lm.length < 21) continue;
      const { side, score } = parseHandSide(handednessList[i], swapHandedness);
      const mirroredWristX = mirrorX ? 1 - lm[0].x : lm[0].x;
      candidates.push({ index: i, side, score, mirroredWristX });
    }

    // Disambiguate if 2 hands are visible and MediaPipe momentarily gave both the same label
    const assigned: Partial<Record<HandSide, CandidateHand>> = {};
    if (candidates.length === 1) {
      assigned[candidates[0].side] = candidates[0];
    } else if (candidates.length === 2) {
      const [c0, c1] = candidates;
      if (c0.side !== c1.side) {
        assigned[c0.side] = c0;
        assigned[c1.side] = c1;
      } else {
        // Both hands received the same raw handedness label in this frame.
        // Use temporal wrist continuity if both controllers were recently active;
        // otherwise assign left-most mirrored wrist to Left and right-most to Right.
        const leftRecent =
          controllers.Left.isTracked && timestampMs - controllers.Left.lastSeenMs < 450;
        const rightRecent =
          controllers.Right.isTracked && timestampMs - controllers.Right.lastSeenMs < 450;

        if (leftRecent && rightRecent) {
          const prevLeftX = controllers.Left.normalizedLandmarks[0].x;
          const prevRightX = controllers.Right.normalizedLandmarks[0].x;
          const costDirect =
            Math.abs(c0.mirroredWristX - prevLeftX) + Math.abs(c1.mirroredWristX - prevRightX);
          const costSwapped =
            Math.abs(c0.mirroredWristX - prevRightX) + Math.abs(c1.mirroredWristX - prevLeftX);

          if (costDirect <= costSwapped) {
            assigned.Left = { ...c0, side: 'Left' };
            assigned.Right = { ...c1, side: 'Right' };
          } else {
            assigned.Right = { ...c0, side: 'Right' };
            assigned.Left = { ...c1, side: 'Left' };
          }
        } else if (c0.mirroredWristX <= c1.mirroredWristX) {
          assigned.Left = { ...c0, side: 'Left' };
          assigned.Right = { ...c1, side: 'Right' };
        } else {
          assigned.Right = { ...c0, side: 'Right' };
          assigned.Left = { ...c1, side: 'Left' };
        }
      }
    }

    for (const side of ['Left', 'Right'] as const) {
      const match = assigned[side];
      const controller = controllers[side];

      if (match) {
        const wasUntracked =
          !controller.isTracked && timestampMs - controller.lastSeenMs > TRACKING_HOLD_MS * 2;
        if (wasUntracked) {
          this.filters[side].reset();
        }

        const rawLm = result.landmarks[match.index];
        const rawWorld = result.worldLandmarks?.[match.index];
        const scratch = this.scratchWorld[side];

        mapLandmarksToScene(
          rawLm,
          rawWorld,
          mirrorX,
          videoAspect,
          controller.normalizedLandmarks,
          scratch,
        );

        this.filters[side].filterInPlace(controller.worldJoints, scratch, timestampMs);

        controller.isTracked = true;
        controller.confidence = match.score;
        controller.lastSeenMs = timestampMs;
        computePalmFrame(controller.worldJoints, side, mirrorX, controller.palm);
        computeFingerCurls(controller.worldJoints, controller.fingers);
        controller.pinchStrength = computePinchStrength(controller.worldJoints);
        controller.grabStrength = computeGrabStrength(controller.worldJoints);
      } else if (controller.isTracked && timestampMs - controller.lastSeenMs > TRACKING_HOLD_MS) {
        controller.isTracked = false;
        controller.confidence = 0;
        controller.pinchStrength = 0;
        controller.grabStrength = 0;
      }
    }
  }
}
