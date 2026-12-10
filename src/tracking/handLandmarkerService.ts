import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const LOCAL_WASM_URL = `${import.meta.env.BASE_URL}wasm`;
const CDN_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';

const LOCAL_MODEL_URL = `${import.meta.env.BASE_URL}models/hand_landmarker.task`;
const REMOTE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface HandLandmarkerInstance {
  landmarker: HandLandmarker;
  delegate: 'GPU' | 'CPU';
}

let cachedPromise: Promise<HandLandmarkerInstance> | null = null;

async function createWithFallback(): Promise<HandLandmarkerInstance> {
  let vision;
  try {
    vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_URL);
  } catch {
    vision = await FilesetResolver.forVisionTasks(CDN_WASM_URL);
  }

  const tryCreate = async (
    modelAssetPath: string,
    delegate: 'GPU' | 'CPU',
  ): Promise<HandLandmarkerInstance> => {
    const landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath,
        delegate,
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });
    return { landmarker, delegate };
  };

  const candidates: Array<{ model: string; delegate: 'GPU' | 'CPU' }> = [
    { model: LOCAL_MODEL_URL, delegate: 'GPU' },
    { model: LOCAL_MODEL_URL, delegate: 'CPU' },
    { model: REMOTE_MODEL_URL, delegate: 'GPU' },
    { model: REMOTE_MODEL_URL, delegate: 'CPU' },
  ];

  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      return await tryCreate(candidate.model, candidate.delegate);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to initialize MediaPipe HandLandmarker.');
}

/**
 * Lazily initializes and caches the MediaPipe HandLandmarker instance
 * configured in VIDEO mode with numHands: 2.
 */
export function getHandLandmarker(): Promise<HandLandmarkerInstance> {
  if (!cachedPromise) {
    cachedPromise = createWithFallback().catch((err) => {
      cachedPromise = null;
      throw err;
    });
  }
  return cachedPromise;
}
