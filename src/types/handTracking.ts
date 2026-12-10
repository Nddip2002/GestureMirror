export type HandSide = 'Left' | 'Right';

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export type CameraStatus =
  | 'idle'
  | 'initializing-model'
  | 'requesting-permission'
  | 'running'
  | 'stopping'
  | 'error';

export type TrackingErrorKind =
  | 'permission-denied'
  | 'no-camera'
  | 'camera-in-use'
  | 'unsupported-browser'
  | 'model-init-failed'
  | 'unknown';

export interface TrackingError {
  kind: TrackingErrorKind;
  title: string;
  message: string;
}

export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export const FINGER_NAMES: readonly FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

/** Landmark chains per finger (base joint -> tip) */
export const FINGER_CHAINS: Record<FingerName, readonly [number, number, number, number]> = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

/** Palm coordinate frame derived from wrist (0), index MCP (5), pinky MCP (17) */
export interface PalmFrame {
  origin: Point3D;
  /** Across the knuckles */
  xAxis: Point3D;
  /** Wrist toward fingers */
  yAxis: Point3D;
  /** Palm normal, pointing out of the palm */
  zAxis: Point3D;
  length: number;
  width: number;
}

export interface FingerCurl {
  /** Bend angles (radians) at the base, middle and distal joints */
  angles: [number, number, number];
  /** Overall curl 0 (straight) .. 1 (fully curled) */
  curl: number;
}

export function createPalmFrame(): PalmFrame {
  return {
    origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 },
    yAxis: { x: 0, y: 1, z: 0 },
    zAxis: { x: 0, y: 0, z: 1 },
    length: 0.5,
    width: 0.4,
  };
}

export interface HandControllerData {
  /** Palm orientation frame (from landmarks 0, 5, 17) in scene space */
  palm: PalmFrame;
  /** Per-finger joint bend angles and curl, ordered as FINGER_NAMES */
  fingers: FingerCurl[];
  side: HandSide;
  /** Whether this hand is actively detected in the live video stream */
  isTracked: boolean;
  /** MediaPipe handedness confidence score (0..1) */
  confidence: number;
  /** High-resolution timestamp (performance.now()) when last detected */
  lastSeenMs: number;
  /**
   * 21 normalized landmarks in [0..1] image coordinates.
   * X is already mirrored when front-facing mirror mode is active.
   */
  normalizedLandmarks: Point3D[];
  /**
   * 21 3D joint positions mapped into React Three Fiber world space (+X right, +Y up, +Z toward viewer).
   */
  worldJoints: Point3D[];
  /** 0..1 proximity metric between thumb tip (4) and index tip (8) */
  pinchStrength: number;
  /** 0..1 average finger curl metric (0 = open palm, 1 = closed fist) */
  grabStrength: number;
}

export interface DualHandControllers {
  Left: HandControllerData;
  Right: HandControllerData;
}

export interface TrackingHudSnapshot {
  cameraStatus: CameraStatus;
  error: TrackingError | null;
  delegate: 'GPU' | 'CPU' | null;
  fps: number;
  inferenceMs: number;
  leftTracked: boolean;
  leftConfidence: number;
  leftPinching: boolean;
  rightTracked: boolean;
  rightConfidence: number;
  rightPinching: boolean;
}

/** MediaPipe 21 hand landmark indices */
export const LANDMARK = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

export interface BoneSegmentDef {
  from: number;
  to: number;
  radiusFrom: number;
  radiusTo: number;
  isPalmBone?: boolean;
}

/**
 * Anatomical bone segments with tapered radii (in 3D scene units)
 */
export const HAND_BONE_SEGMENTS: readonly BoneSegmentDef[] = [
  // Metacarpals (wrist to knuckles)
  { from: 0, to: 1, radiusFrom: 0.068, radiusTo: 0.062, isPalmBone: true },
  { from: 0, to: 5, radiusFrom: 0.064, radiusTo: 0.056, isPalmBone: true },
  { from: 0, to: 9, radiusFrom: 0.066, radiusTo: 0.058, isPalmBone: true },
  { from: 0, to: 13, radiusFrom: 0.064, radiusTo: 0.055, isPalmBone: true },
  { from: 0, to: 17, radiusFrom: 0.060, radiusTo: 0.050, isPalmBone: true },
  // Knuckle arch bridges
  { from: 5, to: 9, radiusFrom: 0.050, radiusTo: 0.050, isPalmBone: true },
  { from: 9, to: 13, radiusFrom: 0.048, radiusTo: 0.048, isPalmBone: true },
  { from: 13, to: 17, radiusFrom: 0.045, radiusTo: 0.045, isPalmBone: true },

  // Thumb phalanges
  { from: 1, to: 2, radiusFrom: 0.060, radiusTo: 0.054 },
  { from: 2, to: 3, radiusFrom: 0.052, radiusTo: 0.046 },
  { from: 3, to: 4, radiusFrom: 0.044, radiusTo: 0.036 },

  // Index phalanges
  { from: 5, to: 6, radiusFrom: 0.054, radiusTo: 0.047 },
  { from: 6, to: 7, radiusFrom: 0.045, radiusTo: 0.039 },
  { from: 7, to: 8, radiusFrom: 0.038, radiusTo: 0.031 },

  // Middle phalanges
  { from: 9, to: 10, radiusFrom: 0.056, radiusTo: 0.049 },
  { from: 10, to: 11, radiusFrom: 0.047, radiusTo: 0.041 },
  { from: 11, to: 12, radiusFrom: 0.039, radiusTo: 0.032 },

  // Ring phalanges
  { from: 13, to: 14, radiusFrom: 0.052, radiusTo: 0.046 },
  { from: 14, to: 15, radiusFrom: 0.044, radiusTo: 0.038 },
  { from: 15, to: 16, radiusFrom: 0.037, radiusTo: 0.030 },

  // Pinky phalanges
  { from: 17, to: 18, radiusFrom: 0.046, radiusTo: 0.040 },
  { from: 18, to: 19, radiusFrom: 0.039, radiusTo: 0.034 },
  { from: 19, to: 20, radiusFrom: 0.033, radiusTo: 0.027 },
] as const;

/** Radius per joint index (0..20) for 3D knuckle/joint spheres */
export const JOINT_RADII: readonly number[] = [
  0.082, // 0: Wrist
  0.062, // 1: Thumb CMC
  0.055, // 2: Thumb MCP
  0.047, // 3: Thumb IP
  0.038, // 4: Thumb Tip
  0.058, // 5: Index MCP
  0.047, // 6: Index PIP
  0.040, // 7: Index DIP
  0.033, // 8: Index Tip
  0.060, // 9: Middle MCP
  0.049, // 10: Middle PIP
  0.041, // 11: Middle DIP
  0.034, // 12: Middle Tip
  0.056, // 13: Ring MCP
  0.046, // 14: Ring PIP
  0.039, // 15: Ring DIP
  0.032, // 16: Ring Tip
  0.051, // 17: Pinky MCP
  0.041, // 18: Pinky PIP
  0.035, // 19: Pinky DIP
  0.029, // 20: Pinky Tip
] as const;

export const FINGERTIP_INDICES = new Set<number>([4, 8, 12, 16, 20]);

/** 2D preview skeleton connections */
export const HAND_2D_CONNECTIONS: readonly [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];
