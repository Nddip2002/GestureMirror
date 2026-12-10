import {
  ContactShadows,
  Environment,
  Grid,
  Lightformer,
  OrbitControls,
} from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useEffect, useRef, type ComponentRef } from 'react';
import type { DualHandControllers } from '../types/handTracking';
import { Hand3D, type RigMode } from './Hand3D';

export interface HandMirrorSceneProps {
  controllersRef: React.RefObject<DualHandControllers>;
  mirrorX: boolean;
  rigMode: RigMode;
  resetViewSignal: number;
}

function CameraController({ resetViewSignal }: { resetViewSignal: number }) {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);
  const lastSignalRef = useRef<number>(resetViewSignal);

  useEffect(() => {
    if (resetViewSignal !== lastSignalRef.current) {
      lastSignalRef.current = resetViewSignal;
      controlsRef.current?.reset();
    }
  }, [resetViewSignal]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enablePan={false}
      minDistance={2.6}
      maxDistance={8.0}
      minPolarAngle={Math.PI * 0.18}
      maxPolarAngle={Math.PI * 0.68}
      minAzimuthAngle={-Math.PI * 0.45}
      maxAzimuthAngle={Math.PI * 0.45}
      target={[0, -0.05, 0]}
      dampingFactor={0.08}
      enableDamping
    />
  );
}

export function HandMirrorScene({
  controllersRef,
  mirrorX,
  rigMode,
  resetViewSignal,
}: HandMirrorSceneProps) {
  return (
    <div className="canvas-stage" aria-label="3D Dual-Hand Tracking Viewport" role="img">
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [0, 0.15, 4.35], fov: 44, near: 0.1, far: 40 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
      >
        <color attach="background" args={['#070b14']} />
        <fog attach="fog" args={['#070b14', 6.5, 16]} />

        {/* Studio key, fill, and colored rim lighting */}
        <ambientLight intensity={0.45} />
        <directionalLight
          position={[3.5, 5.5, 4.5]}
          intensity={1.5}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-bias={-0.0005}
        />
        <pointLight position={[-3.2, 2.0, 2.2]} intensity={1.8} color="#38bdf8" distance={10} />
        <pointLight position={[3.2, 2.0, 2.2]} intensity={1.8} color="#fb923c" distance={10} />

        {/* Procedural local studio reflections (zero external HDR network fetches) */}
        <Environment resolution={128}>
          <group rotation={[-Math.PI / 4, 0, 0]}>
            <Lightformer
              intensity={2.4}
              rotation-x={Math.PI / 2}
              position={[0, 4, -2]}
              scale={[8, 4, 1]}
              color="#f8fafc"
            />
            <Lightformer
              intensity={1.6}
              rotation-y={Math.PI / 2}
              position={[-5, 1, 0]}
              scale={[6, 2, 1]}
              color="#38bdf8"
            />
            <Lightformer
              intensity={1.6}
              rotation-y={-Math.PI / 2}
              position={[5, 1, 0]}
              scale={[6, 2, 1]}
              color="#fb923c"
            />
          </group>
        </Environment>

        {/* Left & Right Independent 3D Hand Controllers */}
        <Hand3D side="Left" controllersRef={controllersRef} mirrorX={mirrorX} rigMode={rigMode} />
        <Hand3D side="Right" controllersRef={controllersRef} mirrorX={mirrorX} rigMode={rigMode} />

        {/* Spatial Reference Floor & Contact Shadows */}
        <Grid
          position={[0, -1.65, 0]}
          args={[14, 14]}
          cellSize={0.45}
          cellThickness={0.6}
          cellColor="#1e293b"
          sectionSize={1.8}
          sectionThickness={1.1}
          sectionColor="#334155"
          fadeDistance={12}
          fadeStrength={1.4}
          infiniteGrid
        />
        <ContactShadows
          position={[0, -1.64, 0]}
          opacity={0.55}
          scale={8}
          blur={2.4}
          far={4}
          color="#020617"
        />

        <CameraController resetViewSignal={resetViewSignal} />
      </Canvas>
    </div>
  );
}
