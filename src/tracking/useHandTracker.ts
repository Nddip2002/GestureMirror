import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DualHandControllers,
  TrackingError,
  TrackingHudSnapshot,
} from '../types/handTracking';
import {
  createDualHandControllers,
  DualHandControllerProcessor,
} from './handKinematics';
import { getHandLandmarker } from './handLandmarkerService';

function classifyMediaError(err: unknown): TrackingError {
  if (err instanceof DOMException || (err && typeof err === 'object' && 'name' in err)) {
    const name = String((err as { name: unknown }).name);
    if (
      name === 'NotAllowedError' ||
      name === 'PermissionDeniedError' ||
      name === 'SecurityError'
    ) {
      return {
        kind: 'permission-denied',
        title: 'Camera Permission Denied',
        message:
          'Allow camera access in your browser address bar or site permissions, then click Start Camera.',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        kind: 'no-camera',
        title: 'No Webcam Detected',
        message: 'Connect a webcam to your device and try starting tracking again.',
      };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return {
        kind: 'camera-in-use',
        title: 'Camera Unavailable',
        message:
          'Your webcam appears to be in use by another application. Close other camera apps and retry.',
      };
    }
  }

  const message =
    err instanceof Error ? err.message : 'An unexpected error occurred while starting the webcam.';
  return {
    kind: 'unknown',
    title: 'Camera Error',
    message,
  };
}

export interface UseHandTrackerOptions {
  mirrorX: boolean;
  swapHandedness: boolean;
}

export interface UseHandTrackerReturn {
  /** Mutable dual-hand controller state read directly at 60-120Hz in R3F useFrame & 2D preview */
  controllersRef: React.RefObject<DualHandControllers>;
  /** Managed HTMLVideoElement receiving the live webcam MediaStream */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Throttled React state snapshot for UI controls, status badges, and error alerts */
  hud: TrackingHudSnapshot;
  startCamera: () => Promise<void>;
  stopCamera: () => void;
  toggleCamera: () => void;
}

export function useHandTracker({
  mirrorX,
  swapHandedness,
}: UseHandTrackerOptions): UseHandTrackerReturn {
  const controllersRef = useRef<DualHandControllers>(createDualHandControllers());
  const processorRef = useRef<DualHandControllerProcessor>(new DualHandControllerProcessor());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafIdRef = useRef<number | null>(null);

  // Monotonic guards for VIDEO mode frame gating
  const lastVideoTimeRef = useRef<number>(-1);
  const lastTimestampMsRef = useRef<number>(0);

  // Generation counter prevents stale async getUserMedia/model promises from racing stopCamera()
  const sessionGenRef = useRef<number>(0);

  // Keep latest options in refs so the active rAF loop reads updates immediately without restarting stream
  const mirrorXRef = useRef<boolean>(mirrorX);
  const swapHandednessRef = useRef<boolean>(swapHandedness);
  mirrorXRef.current = mirrorX;
  swapHandednessRef.current = swapHandedness;

  const [hud, setHud] = useState<TrackingHudSnapshot>({
    cameraStatus: 'idle',
    error: null,
    delegate: null,
    fps: 0,
    inferenceMs: 0,
    leftTracked: false,
    leftConfidence: 0,
    leftPinching: false,
    rightTracked: false,
    rightConfidence: 0,
    rightPinching: false,
  });

  const cleanupMedia = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }

    const videoEl = videoRef.current;
    if (videoEl) {
      videoEl.pause();
      videoEl.srcObject = null;
    }

    lastVideoTimeRef.current = -1;
    processorRef.current.reset(controllersRef.current);
  }, []);

  const stopCamera = useCallback(() => {
    sessionGenRef.current += 1;
    cleanupMedia();
    setHud((prev) => ({
      ...prev,
      cameraStatus: 'idle',
      fps: 0,
      inferenceMs: 0,
      leftTracked: false,
      leftConfidence: 0,
      leftPinching: false,
      rightTracked: false,
      rightConfidence: 0,
      rightPinching: false,
    }));
  }, [cleanupMedia]);

  const startCamera = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setHud((prev) => ({
        ...prev,
        cameraStatus: 'error',
        error: {
          kind: 'unsupported-browser',
          title: 'Webcam API Unavailable',
          message:
            'navigator.mediaDevices.getUserMedia is not supported in this context. Open the app over HTTPS or localhost.',
        },
      }));
      return;
    }

    const currentGen = ++sessionGenRef.current;
    cleanupMedia();

    setHud((prev) => ({
      ...prev,
      cameraStatus: 'initializing-model',
      error: null,
    }));

    // 1. Load MediaPipe HandLandmarker (cached after first load)
    let landmarkerInstance;
    try {
      landmarkerInstance = await getHandLandmarker();
    } catch (err) {
      if (currentGen !== sessionGenRef.current) return;
      const detail = err instanceof Error ? err.message : 'Failed to load HandLandmarker assets.';
      setHud((prev) => ({
        ...prev,
        cameraStatus: 'error',
        error: {
          kind: 'model-init-failed',
          title: 'Hand Tracker Initialization Failed',
          message: `Could not initialize MediaPipe HandLandmarker (${detail}).`,
        },
      }));
      return;
    }

    if (currentGen !== sessionGenRef.current) return;

    setHud((prev) => ({
      ...prev,
      cameraStatus: 'requesting-permission',
      delegate: landmarkerInstance.delegate,
    }));

    // 2. Request front-facing webcam stream with graceful constraint fallback
    let stream: MediaStream;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 60 },
          },
          audio: false,
        });
      } catch (constraintErr) {
        if (
          constraintErr instanceof DOMException &&
          constraintErr.name === 'OverconstrainedError'
        ) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        } else {
          throw constraintErr;
        }
      }
    } catch (err) {
      if (currentGen !== sessionGenRef.current) return;
      setHud((prev) => ({
        ...prev,
        cameraStatus: 'error',
        error: classifyMediaError(err),
      }));
      return;
    }

    // If user clicked Stop while awaiting permission dialog, release tracks immediately
    if (currentGen !== sessionGenRef.current) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      return;
    }

    streamRef.current = stream;

    // Detect unexpected hardware disconnect while running
    const primaryVideoTrack = stream.getVideoTracks()[0];
    if (primaryVideoTrack) {
      primaryVideoTrack.addEventListener(
        'ended',
        () => {
          if (currentGen !== sessionGenRef.current) return;
          cleanupMedia();
          setHud((prev) => ({
            ...prev,
            cameraStatus: 'error',
            fps: 0,
            leftTracked: false,
            rightTracked: false,
            error: {
              kind: 'no-camera',
              title: 'Camera Disconnected',
              message: 'The webcam video stream ended unexpectedly. Reconnect your camera and retry.',
            },
          }));
        },
        { once: true },
      );
    }

    // 3. Attach MediaStream to the managed <video> element and start playback
    const videoEl = videoRef.current;
    if (!videoEl) {
      cleanupMedia();
      return;
    }

    videoEl.srcObject = stream;
    try {
      await videoEl.play();
    } catch (playErr) {
      if (currentGen !== sessionGenRef.current) return;
      cleanupMedia();
      setHud((prev) => ({
        ...prev,
        cameraStatus: 'error',
        error: classifyMediaError(playErr),
      }));
      return;
    }

    if (currentGen !== sessionGenRef.current) {
      cleanupMedia();
      return;
    }

    lastVideoTimeRef.current = -1;
    processorRef.current.reset(controllersRef.current);

    setHud((prev) => ({
      ...prev,
      cameraStatus: 'running',
      delegate: landmarkerInstance.delegate,
      error: null,
    }));

    // 4. Frame-gated VIDEO tracking loop: only runs detectForVideo when a new video frame arrives
    let processedFrames = 0;
    let fpsWindowStart = performance.now();
    let smoothedInferenceMs = 0;
    let lastHudCommitMs = 0;

    const { landmarker } = landmarkerInstance;

    const tick = () => {
      if (currentGen !== sessionGenRef.current) return;

      const v = videoRef.current;
      if (
        v &&
        v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        !v.paused &&
        !v.ended &&
        v.videoWidth > 0 &&
        v.videoHeight > 0 &&
        v.currentTime !== lastVideoTimeRef.current
      ) {
        lastVideoTimeRef.current = v.currentTime;

        const nowMs = performance.now();
        const monotonicTimestampMs =
          nowMs > lastTimestampMsRef.current ? nowMs : lastTimestampMsRef.current + 1;
        lastTimestampMsRef.current = monotonicTimestampMs;

        const inferStart = performance.now();
        const result = landmarker.detectForVideo(v, monotonicTimestampMs);
        const inferElapsed = performance.now() - inferStart;

        smoothedInferenceMs =
          smoothedInferenceMs === 0
            ? inferElapsed
            : smoothedInferenceMs * 0.85 + inferElapsed * 0.15;

        const videoAspect = v.videoWidth / v.videoHeight;
        processorRef.current.updateFromResult(result, controllersRef.current, nowMs, {
          mirrorX: mirrorXRef.current,
          swapHandedness: swapHandednessRef.current,
          videoAspect,
        });

        processedFrames += 1;

        // Throttle React HUD state updates (~5 Hz) while R3F reads controllersRef at full 60-120 Hz
        if (nowMs - lastHudCommitMs >= 180) {
          const elapsedSec = Math.max((nowMs - fpsWindowStart) * 0.001, 0.001);
          const currentFps =
            nowMs - fpsWindowStart >= 450 ? Math.round(processedFrames / elapsedSec) : null;
          if (currentFps !== null) {
            processedFrames = 0;
            fpsWindowStart = nowMs;
          }

          const left = controllersRef.current.Left;
          const right = controllersRef.current.Right;
          const leftPinching = left.isTracked && left.pinchStrength > 0.75;
          const rightPinching = right.isTracked && right.pinchStrength > 0.75;
          const roundedInfer = Math.round(smoothedInferenceMs * 10) / 10;

          lastHudCommitMs = nowMs;
          setHud((prev) => ({
            ...prev,
            fps: currentFps ?? prev.fps,
            inferenceMs: roundedInfer,
            leftTracked: left.isTracked,
            leftConfidence: Math.round(left.confidence * 100),
            leftPinching,
            rightTracked: right.isTracked,
            rightConfidence: Math.round(right.confidence * 100),
            rightPinching,
          }));
        }
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);
  }, [cleanupMedia]);

  const toggleCamera = useCallback(() => {
    if (
      hud.cameraStatus === 'running' ||
      hud.cameraStatus === 'initializing-model' ||
      hud.cameraStatus === 'requesting-permission'
    ) {
      stopCamera();
    } else {
      void startCamera();
    }
  }, [hud.cameraStatus, startCamera, stopCamera]);

  // Ensure webcam tracks & animation frame are released on unmount
  useEffect(() => {
    return () => {
      sessionGenRef.current += 1;
      cleanupMedia();
    };
  }, [cleanupMedia]);

  return {
    controllersRef,
    videoRef,
    hud,
    startCamera,
    stopCamera,
    toggleCamera,
  };
}
