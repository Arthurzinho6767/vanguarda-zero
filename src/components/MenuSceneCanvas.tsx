import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { detectSoftwareWebGL } from '../engine/FPSEngine';
import { buildOperatorModel, buildWeaponModel, OperatorParts } from '../engine/models';
import { OperatorCustomization, WeaponLoadoutConfig } from '../types/game';

interface MenuSceneCanvasProps {
  customization: OperatorCustomization;
  equippedWeaponId: string;
  weaponConfig?: WeaponLoadoutConfig;
  showcaseMode: 'operator' | 'weapon';
  inspectWeaponId?: string;
}

export function MenuSceneCanvas({
  customization,
  equippedWeaponId,
  weaponConfig,
  showcaseMode,
  inspectWeaponId,
}: MenuSceneCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const subjectGroupRef = useRef<THREE.Group | null>(null);
  const operatorPartsRef = useRef<OperatorParts | null>(null);
  const modeRef = useRef(showcaseMode);
  modeRef.current = showcaseMode;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090b10');
    scene.fog = new THREE.FogExp2('#090b10', 0.055);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      40,
      (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
      0.1,
      100
    );
    camera.position.set(1.2, 1.45, 3.8);
    camera.lookAt(-0.4, 1.05, 0);

    // 3-Point Studio Tactical Lighting
    const hemi = new THREE.HemisphereLight('#94a3b8', '#0f172a', 0.65);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#ffedd5', 2.0);
    keyLight.position.set(3.5, 5.5, 4);
    keyLight.castShadow = !isSoftwareGl;
    if (!isSoftwareGl) {
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 1.4);
    rimLight.position.set(-4, 3.5, -3.5);
    scene.add(rimLight);

    const amberAccent = new THREE.PointLight('#f59e0b', 3.5, 8);
    amberAccent.position.set(1.5, 0.8, 2);
    scene.add(amberAccent);

    // Tactical hangar floor & pedestal
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(18, 48),
      new THREE.MeshStandardMaterial({
        color: '#101319',
        roughness: 0.55,
        metalness: 0.45,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.35, 0.14, 32),
      new THREE.MeshStandardMaterial({ color: '#1b1f28', metalness: 0.72, roughness: 0.3 })
    );
    pedestal.position.y = 0.07;
    pedestal.receiveShadow = !isSoftwareGl;
    scene.add(pedestal);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.18, 0.02, 8, 48),
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 0.9,
      })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.14;
    scene.add(ring);

    const subjectGroup = new THREE.Group();
    subjectGroup.position.set(0.35, 0.14, 0);
    scene.add(subjectGroup);
    subjectGroupRef.current = subjectGroup;

    // Subtle floating tactical dust motes
    const moteCount = 60;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 9;
      motePos[i * 3 + 1] = Math.random() * 3.5;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 6;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const motes = new THREE.Points(
      moteGeo,
      new THREE.PointsMaterial({ color: '#f59e0b', size: 0.028, transparent: true, opacity: 0.45 })
    );
    scene.add(motes);

    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.08);
      const t = clock.elapsedTime;

      const isWeapon = modeRef.current === 'weapon';
      const targetCamX = isWeapon ? 0.1 : 0.62;
      const targetCamY = isWeapon ? 1.18 : 1.38;
      const targetCamZ = isWeapon ? 1.55 : 3.05;
      const lookX = isWeapon ? 0.15 : -0.28;
      const lookY = isWeapon ? 1.05 : 1.12;

      camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamX + Math.sin(t * 0.4) * 0.06, 4, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamY, 4, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, targetCamZ, 4, dt);
      camera.lookAt(lookX, lookY, 0);

      if (subjectGroupRef.current) {
        if (isWeapon) {
          subjectGroupRef.current.rotation.y += dt * 0.55;
          subjectGroupRef.current.position.y = 1.02 + Math.sin(t * 1.8) * 0.025;
        } else {
          subjectGroupRef.current.rotation.y = Math.sin(t * 0.4) * 0.16 + 0.62;
          subjectGroupRef.current.position.y = 0.14;
        }
      }

      if (operatorPartsRef.current && !isWeapon) {
        const op = operatorPartsRef.current;
        op.torso.position.y = 0.9 + Math.sin(t * 2.0) * 0.01;
        op.torso.rotation.x = Math.sin(t * 2.0) * 0.012;
        op.headGroup.rotation.y = Math.sin(t * 0.78) * 0.12 - 0.14;
        op.headGroup.rotation.x = Math.sin(t * 1.2) * 0.035;
        op.leftArm.rotation.x = Math.sin(t * 2.0) * 0.02;
        op.rightArm.rotation.x = -Math.sin(t * 2.0) * 0.02;
        op.weaponMount.position.y = 0.34 + Math.sin(t * 2.0) * 0.008;
      }

      motes.rotation.y = t * 0.04;
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild 3D operator or weapon preview whenever customization/weapon changes
  useEffect(() => {
    const group = subjectGroupRef.current;
    const renderer = rendererRef.current;
    if (!group || !renderer) return;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }
    operatorPartsRef.current = null;

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    if (showcaseMode === 'weapon') {
      const wId = inspectWeaponId || equippedWeaponId;
      const wModel = buildWeaponModel(wId, weaponConfig, maxAniso);
      wModel.rotation.y = Math.PI * 0.5;
      const bbox = new THREE.Box3().setFromObject(wModel);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      bbox.getSize(size);
      bbox.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.25);
      const fitScale = THREE.MathUtils.clamp(1.22 / maxDim, 1.15, 2.55);
      wModel.position.set(-center.x * fitScale, -center.y * fitScale, -center.z * fitScale);
      wModel.scale.setScalar(fitScale);
      group.add(wModel);
    } else {
      const op = buildOperatorModel(customization, equippedWeaponId, weaponConfig, maxAniso);
      operatorPartsRef.current = op;
      group.add(op.root);
    }
  }, [customization, equippedWeaponId, weaponConfig, showcaseMode, inspectWeaponId]);

  return <div ref={mountRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
}
