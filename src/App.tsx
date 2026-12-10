import { useState } from 'react';
import { CameraPreviewOverlay } from './components/CameraPreviewOverlay';
import { SwitchControl } from './components/SwitchControl';
import { HandMirrorScene } from './three/HandMirrorScene';
import { useHandTracker } from './tracking/useHandTracker';

function statusLabel(
  status: ReturnType<typeof useHandTracker>['hud']['cameraStatus'],
  delegate: 'GPU' | 'CPU' | null,
): string {
  switch (status) {
    case 'idle':
      return 'Camera Standby';
    case 'initializing-model':
      return 'Loading MediaPipe Model…';
    case 'requesting-permission':
      return 'Waiting for Camera Permission…';
    case 'running':
      return delegate ? `Tracking Live (${delegate})` : 'Tracking Live';
    case 'stopping':
      return 'Stopping Camera…';
    case 'error':
      return 'Camera Error';
  }
}

export function App() {
  const [showPreview, setShowPreview] = useState<boolean>(true);
  const [mirrorX, setMirrorX] = useState<boolean>(true);
  const [swapHandedness, setSwapHandedness] = useState<boolean>(false);
  const [debugRig, setDebugRig] = useState<boolean>(false);
  const [resetViewSignal, setResetViewSignal] = useState<number>(0);

  const { controllersRef, videoRef, hud, startCamera, toggleCamera } = useHandTracker({
    mirrorX,
    swapHandedness,
  });

  const isBusy =
    hud.cameraStatus === 'initializing-model' || hud.cameraStatus === 'requesting-permission';
  const isRunning = hud.cameraStatus === 'running';
  const isActiveOrStarting = isRunning || isBusy;

  const currentStatusText = statusLabel(hud.cameraStatus, hud.delegate);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" aria-hidden="true" className="brand-icon">
              <path
                fill="currentColor"
                d="M12 2.5a1.5 1.5 0 0 1 1.5 1.5v6.25h1V5a1.5 1.5 0 0 1 3 0v5.75h1V7a1.5 1.5 0 0 1 3 0v7.25A7.75 7.75 0 0 1 13.75 22h-2.5a7.75 7.75 0 0 1-6.71-3.87l-2.3-3.98a1.5 1.5 0 0 1 2.6-1.5l1.16 2.01V5.5a1.5 1.5 0 0 1 3 0v4.75h1V4A1.5 1.5 0 0 1 12 2.5Z"
              />
            </svg>
          </div>
          <div>
            <h1 className="app-title">GestureMirror</h1>
            <p className="app-subtitle">Dual-Hand 3D MediaPipe &amp; React Three Fiber Mirror</p>
          </div>
        </div>

        <div className="status-cluster">
          <div
            className={`status-pill status-${hud.cameraStatus}`}
            role="status"
            aria-live="polite"
          >
            <span
              className={isRunning ? 'live-dot is-live' : 'live-dot'}
              aria-hidden="true"
            />
            <span>{currentStatusText}</span>
          </div>

          {isRunning && (
            <div className="perf-badge" aria-label="Video tracking performance">
              <span>{hud.fps} FPS</span>
              <span aria-hidden="true">•</span>
              <span>{hud.inferenceMs.toFixed(1)} ms</span>
            </div>
          )}
        </div>

        <div className="controls-bar">
          <SwitchControl
            label="Preview"
            checked={showPreview}
            onChange={setShowPreview}
          />
          <SwitchControl
            label="Mirror X"
            checked={mirrorX}
            onChange={setMirrorX}
          />
          <SwitchControl label="Debug Rig" checked={debugRig} onChange={setDebugRig} />
          <SwitchControl
            label="Swap L/R"
            checked={swapHandedness}
            onChange={setSwapHandedness}
          />

          <button
            type="button"
            className="secondary-btn"
            onClick={() => setResetViewSignal((n) => n + 1)}
          >
            Reset View
          </button>

          <button
            type="button"
            className={isActiveOrStarting ? 'primary-btn is-stop' : 'primary-btn'}
            onClick={toggleCamera}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="btn-icon">
              {isActiveOrStarting ? (
                <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
              ) : (
                <path
                  fill="currentColor"
                  d="M4 6.5A2.5 2.5 0 0 1 6.5 4h7A2.5 2.5 0 0 1 16 6.5v1.88l3.48-2.09A1 1 0 0 1 21 7.15v9.7a1 1 0 0 1-1.52.86L16 15.62v1.88A2.5 2.5 0 0 1 13.5 20h-7A2.5 2.5 0 0 1 4 17.5v-11Z"
                />
              )}
            </svg>
            <span>{isActiveOrStarting ? 'Stop Camera' : 'Start Camera'}</span>
          </button>
        </div>
      </header>

      <main className="stage-main">
        <HandMirrorScene
          controllersRef={controllersRef}
          mirrorX={mirrorX}
          rigMode={debugRig ? 'debug' : 'articulated'}
          resetViewSignal={resetViewSignal}
        />

        {/* Accessible Error Banner */}
        {hud.error && (
          <div className="alert-banner" role="alert">
            <div className="alert-body">
              <strong className="alert-title">{hud.error.title}</strong>
              <p className="alert-message">{hud.error.message}</p>
            </div>
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                void startCamera();
              }}
            >
              Retry Camera
            </button>
          </div>
        )}

        {/* Standby Call-to-Action Card */}
        {hud.cameraStatus === 'idle' && !hud.error && (
          <div className="welcome-card">
            <h2 className="welcome-heading">Ready for Real-Time 3D Hand Tracking</h2>
            <p className="welcome-copy">
              Start your webcam to track both hands simultaneously in 3D. Raise your left and right
              hands in front of the camera—pinch thumb and index fingers or rotate your palms to
              test live articulation.
            </p>
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                void startCamera();
              }}
            >
              Start Camera
            </button>
          </div>
        )}

        {/* Dual Hand Controller Telemetry Cards */}
        <div className="controllers-hud" aria-label="Hand controller tracking status">
          <div className={`controller-card is-left ${hud.leftTracked ? 'is-tracked' : ''}`}>
            <div className="controller-header">
              <span className="controller-swatch swatch-left" aria-hidden="true" />
              <span className="controller-name">Left Hand</span>
              {hud.leftPinching && <span className="gesture-chip chip-left">Pinch</span>}
            </div>
            <div className="controller-meta">
              {hud.leftTracked ? `Tracked • ${hud.leftConfidence}%` : 'Standby'}
            </div>
          </div>

          <div className={`controller-card is-right ${hud.rightTracked ? 'is-tracked' : ''}`}>
            <div className="controller-header">
              <span className="controller-swatch swatch-right" aria-hidden="true" />
              <span className="controller-name">Right Hand</span>
              {hud.rightPinching && <span className="gesture-chip chip-right">Pinch</span>}
            </div>
            <div className="controller-meta">
              {hud.rightTracked ? `Tracked • ${hud.rightConfidence}%` : 'Standby'}
            </div>
          </div>
        </div>

        {/* Optional Small Webcam Preview Overlay (always keeps <video> mounted) */}
        <CameraPreviewOverlay
          videoRef={videoRef}
          controllersRef={controllersRef}
          visible={showPreview}
          isRunning={isRunning}
          mirrorX={mirrorX}
          onClose={() => setShowPreview(false)}
        />
      </main>
    </div>
  );
}

export default App;
