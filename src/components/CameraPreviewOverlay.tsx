import { useEffect, useRef } from 'react';
import {
  FINGERTIP_INDICES,
  HAND_2D_CONNECTIONS,
  type DualHandControllers,
  type HandSide,
} from '../types/handTracking';

const SIDE_COLORS: Record<HandSide, { stroke: string; fill: string }> = {
  Left: { stroke: '#38bdf8', fill: '#bae6fd' },
  Right: { stroke: '#fb923c', fill: '#fed7aa' },
};

export interface CameraPreviewOverlayProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  controllersRef: React.RefObject<DualHandControllers>;
  visible: boolean;
  isRunning: boolean;
  mirrorX: boolean;
  onClose: () => void;
}

/**
 * Keeps the managed <video> element continuously mounted so hardware video decoding
 * and MediaPipe detectForVideo() run uninterrupted even when the preview card is hidden.
 * When `visible` is true, displays a compact Picture-in-Picture webcam preview with
 * mirrored video and live 2D Left/Right hand skeleton overlays.
 */
export function CameraPreviewOverlay({
  videoRef,
  controllersRef,
  visible,
  isRunning,
  mirrorX,
  onClose,
}: CameraPreviewOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!visible || !isRunning) {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    let rafId = 0;

    const renderOverlay = () => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (canvas && video) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = canvas.getBoundingClientRect();
        const targetW = Math.max(1, Math.round(rect.width * dpr));
        const targetH = Math.max(1, Math.round(rect.height * dpr));

        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, targetW, targetH);

          // Account for object-fit: cover cropping between video intrinsic aspect and preview box
          const vw = video.videoWidth || 16;
          const vh = video.videoHeight || 9;
          const videoAspect = vw / vh;
          const boxAspect = targetW / targetH;

          let drawW = targetW;
          let drawH = targetH;
          let offsetX = 0;
          let offsetY = 0;

          if (videoAspect > boxAspect) {
            drawH = targetH;
            drawW = targetH * videoAspect;
            offsetX = (targetW - drawW) * 0.5;
          } else {
            drawW = targetW;
            drawH = targetW / videoAspect;
            offsetY = (targetH - drawH) * 0.5;
          }

          for (const side of ['Left', 'Right'] as const) {
            const ctrl = controllersRef.current[side];
            if (!ctrl.isTracked) continue;

            const palette = SIDE_COLORS[side];
            const pts = ctrl.normalizedLandmarks;

            ctx.strokeStyle = palette.stroke;
            ctx.lineWidth = 2 * dpr;
            ctx.lineCap = 'round';

            ctx.beginPath();
            for (const [a, b] of HAND_2D_CONNECTIONS) {
              const pa = pts[a];
              const pb = pts[b];
              ctx.moveTo(offsetX + pa.x * drawW, offsetY + pa.y * drawH);
              ctx.lineTo(offsetX + pb.x * drawW, offsetY + pb.y * drawH);
            }
            ctx.stroke();

            for (let i = 0; i < pts.length; i++) {
              const p = pts[i];
              const px = offsetX + p.x * drawW;
              const py = offsetY + p.y * drawH;
              const isTip = FINGERTIP_INDICES.has(i);

              ctx.fillStyle = isTip ? palette.fill : palette.stroke;
              ctx.beginPath();
              ctx.arc(px, py, (isTip ? 3.4 : 2.3) * dpr, 0, Math.PI * 2);
              ctx.fill();
            }

            // Wrist controller badge (L / R)
            const wrist = pts[0];
            const wx = offsetX + wrist.x * drawW;
            const wy = offsetY + wrist.y * drawH;
            ctx.font = `700 ${Math.round(11 * dpr)}px system-ui, sans-serif`;
            ctx.fillStyle = '#070b14';
            ctx.strokeStyle = palette.stroke;

            const tag = side === 'Left' ? 'L' : 'R';
            const pillR = 9 * dpr;
            ctx.beginPath();
            ctx.arc(wx, wy + 13 * dpr, pillR, 0, Math.PI * 2);
            ctx.fillStyle = palette.stroke;
            ctx.fill();

            ctx.fillStyle = '#070b14';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, wx, wy + 13.5 * dpr);
          }
        }
      }

      rafId = requestAnimationFrame(renderOverlay);
    };

    rafId = requestAnimationFrame(renderOverlay);
    return () => cancelAnimationFrame(rafId);
  }, [controllersRef, isRunning, videoRef, visible]);

  return (
    <aside
      className={visible ? 'preview-card is-visible' : 'preview-card is-hidden-offscreen'}
      aria-label="Webcam preview"
    >
      {visible && (
        <div className="preview-header">
          <span className="preview-title">
            <span className={isRunning ? 'live-dot is-live' : 'live-dot'} aria-hidden="true" />
            Camera Preview {mirrorX ? '(Mirrored)' : '(Raw)'}
          </span>
          <button
            type="button"
            className="preview-close-btn"
            onClick={onClose}
            aria-label="Hide camera preview"
          >
            Hide
          </button>
        </div>
      )}

      <div className="preview-media">
        <video
          ref={videoRef}
          className={mirrorX ? 'preview-video is-mirrored' : 'preview-video'}
          playsInline
          muted
          aria-hidden="true"
        />
        {visible && <canvas ref={canvasRef} className="preview-canvas" aria-hidden="true" />}
        {visible && !isRunning && (
          <div className="preview-placeholder">Camera stopped</div>
        )}
      </div>
    </aside>
  );
}
