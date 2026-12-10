import { RoundedBox } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { createRestingHandJoints } from '../tracking/handKinematics';
import {
  FINGERTIP_INDICES,
  HAND_BONE_SEGMENTS,
  JOINT_RADII,
  LANDMARK,
  type DualHandControllers,
  type HandSide,
  type Point3D,
} from '../types/handTracking';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const FORWARD_AXIS = new THREE.Vector3(0, 0, 1);

const HAND_THEMES: Record<
  HandSide,
  {
    shellColor: string;
    palmColor: string;
    accentColor: string;
    tipColor: string;
  }
> = {
  Left: {
    shellColor: '#cbd5e1',
    palmColor: '#1e293b',
    accentColor: '#38bdf8',
    tipColor: '#7dd3fc',
  },
  Right: {
    shellColor: '#e2e8f0',
    palmColor: '#1e293b',
    accentColor: '#fb923c',
    tipColor: '#fdba74',
  },
};

export interface Hand3DProps {
  side: HandSide;
  controllersRef: React.RefObject<DualHandControllers>;
  mirrorX: boolean;
}

export function Hand3D({ side, controllersRef, mirrorX }: Hand3DProps) {
  const theme = HAND_THEMES[side];

  // Current interpolated 3D joint positions (pre-allocated, zero GC per frame)
  const restingJoints = useMemo<Point3D[]>(() => createRestingHandJoints(side), [side]);
  const currentJoints = useMemo<THREE.Vector3[]>(
    () => restingJoints.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
    [restingJoints],
  );

  // Refs to individual joint & bone meshes for direct 60-120Hz matrix updates
  const jointMeshRefs = useRef<Array<THREE.Mesh | null>>([]);
  const boneMeshRefs = useRef<Array<THREE.Mesh | null>>([]);
  const palmGroupRef = useRef<THREE.Group | null>(null);
  const palmCoreRef = useRef<THREE.Mesh | null>(null);
  const wristRingRef = useRef<THREE.Mesh | null>(null);
  const pinchOrbRef = useRef<THREE.Mesh | null>(null);
  const pinchRingRef = useRef<THREE.Mesh | null>(null);

  // Shared materials per hand so opacity & emissive intensity transition coherently
  const materials = useMemo(() => {
    const shell = new THREE.MeshStandardMaterial({
      color: theme.shellColor,
      roughness: 0.28,
      metalness: 0.55,
      transparent: true,
      opacity: 0.35,
    });

    const palm = new THREE.MeshStandardMaterial({
      color: theme.palmColor,
      roughness: 0.36,
      metalness: 0.68,
      transparent: true,
      opacity: 0.35,
    });

    const joint = new THREE.MeshStandardMaterial({
      color: theme.accentColor,
      emissive: theme.accentColor,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.4,
      transparent: true,
      opacity: 0.38,
    });

    const fingertip = new THREE.MeshStandardMaterial({
      color: theme.tipColor,
      emissive: theme.accentColor,
      emissiveIntensity: 0.55,
      roughness: 0.2,
      metalness: 0.3,
      transparent: true,
      opacity: 0.42,
    });

    const pinch = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });

    const pinchRing = new THREE.MeshBasicMaterial({
      color: theme.accentColor,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    return { shell, palm, joint, fingertip, pinch, pinchRing };
  }, [theme]);

  useEffect(() => {
    return () => {
      Object.values(materials).forEach((mat) => mat.dispose());
    };
  }, [materials]);

  // Pre-allocated scratch math objects for useFrame
  const scratch = useMemo(
    () => ({
      vA: new THREE.Vector3(),
      vB: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      mid: new THREE.Vector3(),
      palmCenter: new THREE.Vector3(),
      xAxis: new THREE.Vector3(),
      yAxis: new THREE.Vector3(),
      zAxis: new THREE.Vector3(),
      basisMat: new THREE.Matrix4(),
      quat: new THREE.Quaternion(),
      opacityState: { value: 0.34 },
    }),
    [],
  );

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const controller = controllersRef.current[side];
    const isTracked = controller.isTracked;

    // Frame-rate-independent smoothing: snappy when tracked, gentle glide back to standby when idle
    const posLambda = isTracked ? 36 : 6.5;
    const posAlpha = 1 - Math.exp(-posLambda * dt);

    const idlePhase = side === 'Left' ? 0 : Math.PI * 0.85;
    const idleBobY = isTracked ? 0 : Math.sin(state.clock.elapsedTime * 1.7 + idlePhase) * 0.035;

    for (let i = 0; i < 21; i++) {
      const target = isTracked ? controller.worldJoints[i] : restingJoints[i];
      scratch.vA.set(target.x, target.y + idleBobY, target.z);
      currentJoints[i].lerp(scratch.vA, posAlpha);

      const jointMesh = jointMeshRefs.current[i];
      if (jointMesh) {
        jointMesh.position.copy(currentJoints[i]);
      }
    }

    // Update all 23 tapered bone segments
    for (let b = 0; b < HAND_BONE_SEGMENTS.length; b++) {
      const seg = HAND_BONE_SEGMENTS[b];
      const boneMesh = boneMeshRefs.current[b];
      if (!boneMesh) continue;

      const pFrom = currentJoints[seg.from];
      const pTo = currentJoints[seg.to];

      scratch.mid.addVectors(pFrom, pTo).multiplyScalar(0.5);
      scratch.dir.subVectors(pTo, pFrom);
      const len = scratch.dir.length();

      if (len > 1e-4) {
        scratch.dir.multiplyScalar(1 / len);
        boneMesh.position.copy(scratch.mid);
        boneMesh.quaternion.setFromUnitVectors(UP_AXIS, scratch.dir);
        boneMesh.scale.set(1, len, 1);
        boneMesh.visible = true;
      } else {
        boneMesh.visible = false;
      }
    }

    // Compute 3D sculpted palm orientation & dimensions from wrist (0) and MCP knuckles (5, 9, 13, 17)
    const wrist = currentJoints[LANDMARK.WRIST];
    const indexMcp = currentJoints[LANDMARK.INDEX_MCP];
    const middleMcp = currentJoints[LANDMARK.MIDDLE_MCP];
    const ringMcp = currentJoints[LANDMARK.RING_MCP];
    const pinkyMcp = currentJoints[LANDMARK.PINKY_MCP];

    scratch.palmCenter
      .copy(wrist)
      .multiplyScalar(1.35)
      .add(indexMcp)
      .add(middleMcp)
      .add(ringMcp)
      .add(pinkyMcp)
      .multiplyScalar(1 / 5.35);

    // yAxis: wrist -> middle MCP
    scratch.yAxis.subVectors(middleMcp, wrist);
    const palmLength = Math.max(scratch.yAxis.length(), 0.15);
    scratch.yAxis.normalize();

    // Across knuckles vector oriented so (xAxis x yAxis) points out of the palmar surface (+Z when facing viewer)
    // In mirror view (mirrorX=true): Right hand has index at -X, pinky at +X -> (pinky - index) x up = +Z
    // Left hand has pinky at -X, index at +X -> (index - pinky) x up = +Z
    const pinkyMinusIndexForPalmar = (side === 'Right') === mirrorX;
    if (pinkyMinusIndexForPalmar) {
      scratch.xAxis.subVectors(pinkyMcp, indexMcp);
    } else {
      scratch.xAxis.subVectors(indexMcp, pinkyMcp);
    }
    const knuckleWidth = Math.max(scratch.xAxis.length(), 0.14);
    scratch.xAxis.normalize();

    // zAxis: outward palmar normal
    scratch.zAxis.crossVectors(scratch.xAxis, scratch.yAxis);
    if (scratch.zAxis.lengthSq() < 1e-5) {
      scratch.zAxis.set(0, 0, 1);
    } else {
      scratch.zAxis.normalize();
    }
    // Re-orthogonalize xAxis
    scratch.xAxis.crossVectors(scratch.yAxis, scratch.zAxis).normalize();

    scratch.basisMat.makeBasis(scratch.xAxis, scratch.yAxis, scratch.zAxis);
    scratch.quat.setFromRotationMatrix(scratch.basisMat);

    if (palmGroupRef.current) {
      palmGroupRef.current.position.copy(scratch.palmCenter);
      palmGroupRef.current.quaternion.copy(scratch.quat);
      palmGroupRef.current.scale.set(knuckleWidth * 0.94, palmLength * 0.78, palmLength * 0.24);
    }

    if (palmCoreRef.current) {
      const pulse = 1 + (isTracked ? controller.grabStrength * 0.22 + controller.pinchStrength * 0.2 : 0);
      palmCoreRef.current.scale.setScalar(pulse);
    }

    // Wrist telemetry cuff perpendicular to yAxis
    if (wristRingRef.current) {
      wristRingRef.current.position.copy(wrist);
      wristRingRef.current.quaternion.setFromUnitVectors(FORWARD_AXIS, scratch.yAxis);
    }

    // Material opacity & emissive transitions
    const targetOpacity = isTracked ? 0.98 : 0.3;
    scratch.opacityState.value = THREE.MathUtils.lerp(
      scratch.opacityState.value,
      targetOpacity,
      1 - Math.exp(-10 * dt),
    );
    const op = scratch.opacityState.value;

    materials.shell.opacity = op;
    materials.palm.opacity = op * 0.96;
    materials.joint.opacity = op;
    materials.fingertip.opacity = op;

    const pinch = isTracked ? controller.pinchStrength : 0;
    const grab = isTracked ? controller.grabStrength : 0;
    materials.joint.emissiveIntensity = isTracked ? 0.45 + grab * 0.55 : 0.22;
    materials.fingertip.emissiveIntensity = isTracked ? 0.6 + pinch * 1.4 : 0.28;

    // Pinch energy indicator between thumb tip (4) and index tip (8)
    const thumbTip = currentJoints[LANDMARK.THUMB_TIP];
    const indexTip = currentJoints[LANDMARK.INDEX_TIP];
    if (pinchOrbRef.current && pinchRingRef.current) {
      if (isTracked && pinch > 0.42) {
        const intensity = (pinch - 0.42) / 0.58;
        scratch.mid.addVectors(thumbTip, indexTip).multiplyScalar(0.5);

        pinchOrbRef.current.position.copy(scratch.mid);
        pinchOrbRef.current.scale.setScalar(0.45 + intensity * 0.85);
        pinchOrbRef.current.visible = true;
        materials.pinch.opacity = intensity * 0.95;

        pinchRingRef.current.position.copy(scratch.mid);
        pinchRingRef.current.lookAt(state.camera.position);
        pinchRingRef.current.scale.setScalar(0.6 + intensity * 1.15);
        pinchRingRef.current.visible = true;
        materials.pinchRing.opacity = intensity * 0.8;
      } else {
        pinchOrbRef.current.visible = false;
        pinchRingRef.current.visible = false;
        materials.pinch.opacity = 0;
        materials.pinchRing.opacity = 0;
      }
    }
  });

  return (
    <group name={`hand-controller-${side.toLowerCase()}`}>
      {/* Sculpted 3D Palm Plate & Palmar Telemetry Core */}
      <group ref={palmGroupRef}>
        <RoundedBox args={[1, 1, 1]} radius={0.28} smoothness={4} material={materials.palm} castShadow receiveShadow />
        <mesh
          ref={palmCoreRef}
          position={[0, 0.02, 0.52]}
          rotation={[Math.PI / 2, 0, 0]}
          material={materials.joint}
        >
          <cylinderGeometry args={[0.2, 0.24, 0.08, 24]} />
        </mesh>
      </group>

      {/* Wrist Cuff Ring */}
      <mesh ref={wristRingRef} material={materials.joint}>
        <torusGeometry args={[0.095, 0.015, 14, 32]} />
      </mesh>

      {/* 21 Joint Articulation Spheres */}
      {JOINT_RADII.map((radius, idx) => {
        const isTip = FINGERTIP_INDICES.has(idx);
        return (
          <mesh
            key={`joint-${side}-${idx}`}
            ref={(el) => {
              jointMeshRefs.current[idx] = el;
            }}
            material={isTip ? materials.fingertip : materials.joint}
            castShadow
          >
            <sphereGeometry args={[radius, 20, 16]} />
          </mesh>
        );
      })}

      {/* 23 Tapered Anatomical Phalanx & Metacarpal Bones */}
      {HAND_BONE_SEGMENTS.map((seg, idx) => (
        <mesh
          key={`bone-${side}-${seg.from}-${seg.to}`}
          ref={(el) => {
            boneMeshRefs.current[idx] = el;
          }}
          material={seg.isPalmBone ? materials.palm : materials.shell}
          castShadow
          receiveShadow
        >
          <cylinderGeometry args={[seg.radiusTo, seg.radiusFrom, 1, 18, 1]} />
        </mesh>
      ))}

      {/* Thumb-Index Pinch Beacon */}
      <mesh ref={pinchOrbRef} material={materials.pinch} visible={false}>
        <sphereGeometry args={[0.036, 16, 16]} />
      </mesh>
      <mesh ref={pinchRingRef} material={materials.pinchRing} visible={false}>
        <ringGeometry args={[0.052, 0.072, 28]} />
      </mesh>
    </group>
  );
}
