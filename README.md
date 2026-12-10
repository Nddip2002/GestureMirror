# GestureMirror

Real-time dual-hand 3D tracking web application built with **React**, **TypeScript**, **Vite**, **MediaPipe Hand Landmarker** (`@mediapipe/tasks-vision`), and **React Three Fiber** (`@react-three/fiber`, `@react-three/drei`, `three`).

## Features

- **Webcam & Permission Management**: Clean Start/Stop camera toggle (`navigator.mediaDevices.getUserMedia`), race-safe stream lifecycle cleanup, and actionable error handling for denied permissions, missing devices, or busy cameras.
- **Frame-Gated `VIDEO` Inference**: Configures MediaPipe `HandLandmarker` in `VIDEO` mode (`numHands: 2`) with local WASM/model assets and GPU→CPU delegate fallback, running `detectForVideo` strictly when a new video frame arrives (`video.currentTime !== lastVideoTime`).
- **Front-Facing Mirror & Dual Hand Controllers**: Mirrors X coordinates naturally for selfie/front-facing webcams, stabilizes 21 3D joints per hand with adaptive 1-Euro filtering, and routes `Left` and `Right` handedness cleanly to two independent 3D hand controllers with temporal disambiguation.
- **Articulated 3D Hands in React Three Fiber**: Sculpted 3D palms oriented via live orthonormal knuckle bases, 21 joint nodes, 23 tapered phalanx/metacarpal bones, and thumb-index pinch beacons updated directly inside `useFrame`.
- **Optional Webcam Preview Overlay**: Toggleable Picture-in-Picture preview with mirrored video and synchronized 2D Left/Right hand skeleton overlays.

## Getting Started

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```
