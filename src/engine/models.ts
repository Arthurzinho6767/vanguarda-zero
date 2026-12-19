import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COSMETICS } from '../data/catalog';
import { getWeaponById, WEAPON_SKINS } from '../data/weapons';
import { OperatorCustomization, WeaponLoadoutConfig } from '../types/game';
import { getProceduralNormalMap, getProceduralTexture, SurfaceType } from './textures';

const _invGroupWorld = new THREE.Matrix4();
const _relMeshMat = new THREE.Matrix4();

export function mergeStaticGroupByMaterial(
  group: THREE.Group,
  preserveNames: string[] = ['muzzle_anchor']
): void {
  group.updateMatrixWorld(true);
  _invGroupWorld.copy(group.matrixWorld).invert();

  const preserved: THREE.Object3D[] = [];
  const buckets = new Map<
    string,
    {
      mat: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      noBulletBlock: boolean;
      geos: THREE.BufferGeometry[];
    }
  >();

  const toRemove: THREE.Object3D[] = [];
  group.traverse((obj) => {
    if (obj === group) return;
    if (preserveNames.includes(obj.name)) {
      preserved.push(obj);
      return;
    }
    if (obj instanceof THREE.Mesh) {
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat || !obj.geometry) return;

      _relMeshMat.multiplyMatrices(_invGroupWorld, obj.matrixWorld);
      const raw = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
      raw.applyMatrix4(_relMeshMat);

      const posAttr = raw.getAttribute('position');
      if (!posAttr) {
        raw.dispose();
        return;
      }
      if (!raw.getAttribute('normal')) {
        raw.computeVertexNormals();
      }
      if (!raw.getAttribute('uv')) {
        raw.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
      }
      // Keep strict attribute parity so mergeGeometries never fails
      for (const attrName of Object.keys(raw.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
          raw.deleteAttribute(attrName);
        }
      }

      const noBullet = Boolean(obj.userData?.noBulletBlock);
      const bucketKey = `${mat.uuid}_${obj.castShadow ? 1 : 0}_${obj.receiveShadow ? 1 : 0}_${noBullet ? 1 : 0}`;
      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          mat,
          castShadow: obj.castShadow,
          receiveShadow: obj.receiveShadow,
          noBulletBlock: noBullet,
          geos: [],
        };
        buckets.set(bucketKey, bucket);
      }
      bucket.geos.push(raw);
    }
  });

  if (buckets.size === 0) return;

  for (const child of [...group.children]) {
    if (!preserved.includes(child)) {
      toRemove.push(child);
    }
  }
  for (const child of toRemove) {
    group.remove(child);
  }

  for (const bucket of buckets.values()) {
    const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (bucket.geos.length > 1) {
      for (const g of bucket.geos) g.dispose();
    }
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, bucket.mat);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    if (bucket.noBulletBlock) {
      mesh.userData.noBulletBlock = true;
    }
    group.add(mesh);
  }
}

function getSkinSurfaceType(pattern: string): SurfaceType | null {
  switch (pattern) {
    case 'digital':
      return 'camo_digital';
    case 'tiger':
      return 'camo_tiger';
    case 'carbon':
      return 'camo_carbon';
    case 'hex':
      return 'camo_hex';
    case 'gold':
      return 'camo_gold';
    default:
      return null;
  }
}

function createBeveledBlockGeo(
  width: number,
  height: number,
  depth: number,
  bevel = 0.0035
): THREE.ExtrudeGeometry {
  const b = Math.min(bevel, width * 0.24, height * 0.24, depth * 0.24);
  const hw = Math.max(0.001, width * 0.5 - b);
  const hh = Math.max(0.001, height * 0.5 - b);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.002, depth - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    steps: 1,
  });
  geo.center();
  return geo;
}

function createCurvedMagGeo(
  width: number,
  height: number,
  depth: number,
  curveX = 0.036
): THREE.ExtrudeGeometry {
  const hw = depth * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.quadraticCurveTo(hw + curveX * 0.45, -height * 0.55, hw + curveX, -height);
  shape.lineTo(-hw + curveX, -height);
  shape.quadraticCurveTo(-hw + curveX * 0.45, -height * 0.55, -hw, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.002,
    bevelSegments: 2,
    steps: 1,
  });
  geo.rotateY(Math.PI / 2);
  geo.center();
  return geo;
}

function createErgonomicGripGeo(width: number, height: number, depth: number): THREE.ExtrudeGeometry {
  const hd = depth * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hd * 0.9, height * 0.5);
  shape.lineTo(hd * 1.15, height * 0.5);
  shape.quadraticCurveTo(hd * 0.85, height * 0.15, hd * 1.25, -height * 0.46);
  shape.lineTo(hd * 0.95, -height * 0.52);
  shape.lineTo(-hd * 0.72, -height * 0.48);
  shape.quadraticCurveTo(-hd * 0.55, 0, -hd * 0.9, height * 0.5);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.0025,
    bevelSegments: 2,
    steps: 1,
  });
  geo.rotateY(Math.PI / 2);
  geo.center();
  return geo;
}

function createTriggerGuardAndTrigger(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  frameMat: THREE.Material,
  triggerMat: THREE.Material
) {
  const guardBottom = new THREE.Mesh(createBeveledBlockGeo(0.013, 0.005, 0.052, 0.0012), frameMat);
  guardBottom.position.set(x, y - 0.02, z - 0.004);
  const guardFront = new THREE.Mesh(createBeveledBlockGeo(0.013, 0.028, 0.006, 0.0012), frameMat);
  guardFront.position.set(x, y - 0.007, z - 0.028);
  guardFront.rotation.x = 0.18;

  const triggerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.008, 0),
    new THREE.Vector3(0, -0.002, 0.005),
    new THREE.Vector3(0, -0.012, -0.002),
  ]);
  const trigger = new THREE.Mesh(new THREE.TubeGeometry(triggerCurve, 8, 0.0024, 6, false), triggerMat);
  trigger.position.set(x, y - 0.006, z - 0.004);
  parent.add(guardBottom, guardFront, trigger);
}

function addPicatinnyRail(
  parent: THREE.Group,
  x: number,
  y: number,
  zStart: number,
  length: number,
  mat: THREE.Material
) {
  const count = Math.max(3, Math.floor(length / 0.016));
  const railGeos: THREE.BufferGeometry[] = [];
  const baseGeo = new THREE.BoxGeometry(0.022, 0.007, length).toNonIndexed();
  baseGeo.translate(x, y, zStart - length / 2);
  railGeos.push(baseGeo);
  for (let i = 0; i < count; i++) {
    const toothGeo = new THREE.BoxGeometry(0.024, 0.005, 0.008).toNonIndexed();
    toothGeo.translate(x, y + 0.005, zStart - 0.008 - i * 0.016);
    railGeos.push(toothGeo);
  }
  const mergedRail = mergeGeometries(railGeos, false);
  for (const g of railGeos) g.dispose();
  if (mergedRail) {
    parent.add(new THREE.Mesh(mergedRail, mat));
  }
}

interface CachedWeaponPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}
const thirdPersonWeaponCache = new Map<string, CachedWeaponPart[]>();
const sharedMatCache = new Map<string, THREE.Material>();

function getCachedStandardMat(
  key: string,
  factory: () => THREE.MeshStandardMaterial
): THREE.MeshStandardMaterial {
  let mat = sharedMatCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!mat) {
    mat = factory();
    sharedMatCache.set(key, mat);
  }
  return mat;
}

export function buildWeaponModel(
  weaponId: string,
  config?: WeaponLoadoutConfig,
  maxAnisotropy = 4,
  includeHands = false
): THREE.Group {
  if (!includeHands && !config) {
    const cached = thirdPersonWeaponCache.get(weaponId);
    if (cached) {
      const grp = new THREE.Group();
      grp.name = `weapon_${weaponId}`;
      for (const part of cached) {
        const m = new THREE.Mesh(part.geo, part.mat);
        m.castShadow = false;
        m.receiveShadow = false;
        grp.add(m);
      }
      return grp;
    }
  }

  const def = getWeaponById(weaponId);
  const skin = WEAPON_SKINS.find((s) => s.id === (config?.skinId || 'skin_padrao')) ?? WEAPON_SKINS[0];
  const attachments = config?.attachments || {};

  const group = new THREE.Group();
  group.name = `weapon_${def.id}`;

  const surfaceType = getSkinSurfaceType(skin.pattern);
  const bodyTex = surfaceType
    ? getProceduralTexture(surfaceType, maxAnisotropy, 1, 1, skin.primaryColor, skin.secondaryColor)
    : getProceduralTexture('gunmetal', maxAnisotropy, 1, 1, skin.primaryColor);

  const gripTex = getProceduralTexture('polymer_grip', maxAnisotropy, 2, 2, skin.secondaryColor);
  const gripNorm = includeHands
    ? getProceduralNormalMap('polymer_grip', maxAnisotropy, 2, 2, 2.6)
    : undefined;

  const isWorldSimple = !includeHands && !config;
  const matKeyPrefix = isWorldSimple ? `w3p_${skin.id}_` : '';

  const primaryMat = isWorldSimple
    ? getCachedStandardMat(`${matKeyPrefix}prim`, () =>
        new THREE.MeshStandardMaterial({
          color: surfaceType ? 0xffffff : skin.primaryColor,
          map: bodyTex,
          metalness: skin.metalness,
          roughness: skin.roughness,
        })
      )
    : new THREE.MeshStandardMaterial({
        color: surfaceType ? 0xffffff : skin.primaryColor,
        map: bodyTex,
        metalness: skin.metalness,
        roughness: skin.roughness,
      });

  const polymerMat = isWorldSimple
    ? getCachedStandardMat(`${matKeyPrefix}poly`, () =>
        new THREE.MeshStandardMaterial({
          color: skin.secondaryColor,
          map: gripTex,
          metalness: 0.08,
          roughness: 0.84,
        })
      )
    : new THREE.MeshStandardMaterial({
        color: skin.secondaryColor,
        map: gripTex,
        normalMap: gripNorm,
        metalness: 0.08,
        roughness: 0.84,
      });

  const steelMat = getCachedStandardMat('wpn_steel', () =>
    new THREE.MeshStandardMaterial({
      color: '#1b1e24',
      map: getProceduralTexture('gunmetal', maxAnisotropy, 1, 1, '#1b1e24'),
      metalness: 0.9,
      roughness: 0.24,
    })
  );

  const brushedSteelMat = includeHands
    ? new THREE.MeshPhysicalMaterial({
        color: '#9ca3af',
        metalness: 0.94,
        roughness: 0.16,
        anisotropy: 0.72,
        clearcoat: 0.35,
      })
    : getCachedStandardMat('wpn_brushed_steel', () =>
        new THREE.MeshStandardMaterial({
          color: '#9ca3af',
          metalness: 0.94,
          roughness: 0.18,
        })
      );

  const brassMat = includeHands
    ? new THREE.MeshPhysicalMaterial({
        color: '#d4a644',
        metalness: 0.94,
        roughness: 0.18,
        clearcoat: 0.25,
      })
    : getCachedStandardMat('wpn_brass', () =>
        new THREE.MeshStandardMaterial({
          color: '#d4a644',
          metalness: 0.94,
          roughness: 0.2,
        })
      );

  const rubberMat = getCachedStandardMat('wpn_rubber', () =>
    new THREE.MeshStandardMaterial({
      color: '#0e1013',
      roughness: 0.92,
      metalness: 0.04,
    })
  );

  const woodMat = getCachedStandardMat('wpn_wood', () =>
    new THREE.MeshStandardMaterial({
      color: '#6e3f20',
      map: getProceduralTexture('wood_crate', maxAnisotropy, 1, 1, '#6e3f20'),
      roughness: 0.62,
      metalness: 0.06,
    })
  );

  const accentMat = isWorldSimple
    ? getCachedStandardMat(`${matKeyPrefix}acc`, () =>
        new THREE.MeshStandardMaterial({
          color: skin.accentColor,
          metalness: 0.65,
          roughness: 0.3,
        })
      )
    : new THREE.MeshStandardMaterial({
        color: skin.accentColor,
        metalness: 0.65,
        roughness: 0.3,
      });

  const lensMat = includeHands
    ? new THREE.MeshPhysicalMaterial({
        color: '#10b981',
        metalness: 0.12,
        roughness: 0.04,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.8,
      })
    : getCachedStandardMat('wpn_lens_3p', () =>
        new THREE.MeshStandardMaterial({
          color: '#10b981',
          metalness: 0.25,
          roughness: 0.08,
        })
      );

  const crimsonMat = getCachedStandardMat('wpn_crimson_tti', () =>
    new THREE.MeshStandardMaterial({
      color: '#dc2626',
      metalness: 0.72,
      roughness: 0.24,
    })
  );

  const titaniumTanMat = getCachedStandardMat('wpn_titanium_tan', () =>
    new THREE.MeshStandardMaterial({
      color: '#9e9587',
      metalness: 0.62,
      roughness: 0.28,
    })
  );

  const smokedPolyMat = getCachedStandardMat('wpn_smoked_poly', () =>
    new THREE.MeshStandardMaterial({
      color: '#52525b',
      metalness: 0.15,
      roughness: 0.22,
      transparent: true,
      opacity: 0.58,
    })
  );

  const oliveWarheadMat = getCachedStandardMat('wpn_olive_warhead', () =>
    new THREE.MeshStandardMaterial({
      color: '#4d5d36',
      metalness: 0.38,
      roughness: 0.44,
    })
  );

  const isDefaultSkin = skin.id === 'skin_padrao';

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'muzzle_anchor';

  if (def.category === 'pistolas') {
    if (def.id === 'revolver_357') {
      // Colt Python / S&W .357 Magnum Stainless Revolver
      const revolverMat = isDefaultSkin ? brushedSteelMat : primaryMat;
      const frame = new THREE.Mesh(createBeveledBlockGeo(0.032, 0.044, 0.128, 0.004), revolverMat);
      frame.position.set(0, 0.005, 0.008);
      const topStrap = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.012, 0.078, 0.002), revolverMat);
      topStrap.position.set(0, 0.034, -0.008);
      group.add(frame, topStrap);

      // Rotating fluted 6-shot cylinder + 6 visible brass cartridge rims
      const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.044, 18), revolverMat);
      cylinder.rotation.x = Math.PI / 2;
      cylinder.position.set(0, 0.006, -0.01);
      group.add(cylinder);
      for (let c = 0; c < 6; c++) {
        const ang = (c * Math.PI) / 3;
        const flute = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.03), steelMat);
        flute.position.set(Math.cos(ang + 0.52) * 0.02, 0.006 + Math.sin(ang + 0.52) * 0.02, -0.01);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.008, 8), brassMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(Math.cos(ang) * 0.0115, 0.006 + Math.sin(ang) * 0.0115, 0.013);
        group.add(flute, rim);
      }

      // Full-underlug barrel + ventilated top rib
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0125, 0.142, 16), revolverMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.022, -0.118);
      const underlug = new THREE.Mesh(createBeveledBlockGeo(0.02, 0.022, 0.138, 0.003), revolverMat);
      underlug.position.set(0, 0.005, -0.116);
      const rib = new THREE.Mesh(createBeveledBlockGeo(0.014, 0.01, 0.136, 0.002), revolverMat);
      rib.position.set(0, 0.035, -0.115);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.0052, 0.0052, 0.012, 10), rubberMat);
      bore.rotation.x = Math.PI / 2;
      bore.position.set(0, 0.022, -0.188);
      group.add(barrel, underlug, rib, bore);
      for (let v = 0; v < 3; v++) {
        const slot = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.006, 0.016), steelMat);
        slot.position.set(0, 0.031, -0.07 - v * 0.034);
        group.add(slot);
      }

      // Exposed spur hammer + round trigger guard + contoured rubber combat grip
      const hammer = new THREE.Mesh(createBeveledBlockGeo(0.007, 0.022, 0.018, 0.002), brushedSteelMat);
      hammer.position.set(0, 0.026, 0.068);
      hammer.rotation.x = -0.55;
      const grip = new THREE.Mesh(createErgonomicGripGeo(0.031, 0.106, 0.044), rubberMat);
      grip.position.set(0, -0.056, 0.066);
      grip.rotation.x = 0.28;
      group.add(hammer, grip);
      createTriggerGuardAndTrigger(group, 0, -0.02, 0.02, revolverMat, brushedSteelMat);

      // Blade front sight & notch rear sight
      const rDotMat = new THREE.MeshBasicMaterial({ color: '#f97316' });
      const frontBlade = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.012, 0.014), steelMat);
      frontBlade.position.set(0, 0.044, -0.175);
      const frontDot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 8, 8), rDotMat);
      frontDot.position.set(0, 0.047, -0.17);
      const rearL = new THREE.Mesh(new THREE.BoxGeometry(0.0065, 0.009, 0.012), steelMat);
      rearL.position.set(-0.0065, 0.042, 0.032);
      const rearR = rearL.clone();
      rearR.position.x = 0.0065;
      group.add(frontBlade, frontDot, rearL, rearR);

      muzzleAnchor.position.set(0, 0.022, -0.192);
    } else if (def.id === 'beretta_m9') {
      // Beretta M9 / 92FS Open-Top Slide exposing Chrome Barrel
      const slideLen = 0.222;
      const slideW = 0.033;
      const slideSideMat = isDefaultSkin ? steelMat : primaryMat;

      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(createBeveledBlockGeo(0.0085, 0.028, slideLen * 0.96, 0.002), slideSideMat);
        rail.position.set(side * 0.0125, 0.02, -0.018);
        group.add(rail);
      }
      const slideRearBridge = new THREE.Mesh(createBeveledBlockGeo(slideW, 0.034, 0.068, 0.003), slideSideMat);
      slideRearBridge.position.set(0, 0.022, 0.056);
      const slideNoseBridge = new THREE.Mesh(createBeveledBlockGeo(slideW * 0.92, 0.028, 0.028, 0.003), slideSideMat);
      slideNoseBridge.position.set(0, 0.019, -0.116);
      group.add(slideRearBridge, slideNoseBridge);

      // Iconic exposed chrome match barrel inside open-top slide
      const exposedBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.01, 0.165, 16), brushedSteelMat);
      exposedBarrel.rotation.x = Math.PI / 2;
      exposedBarrel.position.set(0, 0.023, -0.068);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, 0.012, 10), rubberMat);
      bore.rotation.x = Math.PI / 2;
      bore.position.set(0, 0.023, -0.148);
      group.add(exposedBarrel, bore);

      const frame = new THREE.Mesh(createBeveledBlockGeo(slideW * 0.9, 0.022, slideLen * 0.88, 0.003), steelMat);
      frame.position.set(0, -0.006, -0.008);
      const hammer = new THREE.Mesh(createBeveledBlockGeo(0.007, 0.018, 0.014, 0.002), steelMat);
      hammer.position.set(0, 0.02, 0.095);
      hammer.rotation.x = -0.45;
      const grip = new THREE.Mesh(createErgonomicGripGeo(0.031, 0.112, 0.047), polymerMat);
      grip.position.set(0, -0.064, 0.052);
      grip.rotation.x = 0.22;
      const gripPanelL = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.082, 0.036, 0.002), rubberMat);
      gripPanelL.position.set(0, -0.064, 0.052);
      gripPanelL.rotation.x = 0.22;
      group.add(frame, hammer, grip, gripPanelL);
      createTriggerGuardAndTrigger(group, 0, -0.022, 0.015, steelMat, brushedSteelMat);

      const rDotMat = new THREE.MeshBasicMaterial({ color: '#4ade80' });
      const rearL = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.011, 0.013), steelMat);
      rearL.position.set(-0.0075, 0.044, 0.075);
      const rearR = rearL.clone();
      rearR.position.x = 0.0075;
      const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.0046, 0.011, 0.011), steelMat);
      frontSight.position.set(0, 0.043, -0.118);
      const frontDot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 8, 8), rDotMat);
      frontDot.position.set(0, 0.046, -0.115);
      group.add(rearL, rearR, frontSight, frontDot);

      muzzleAnchor.position.set(0, 0.023, -0.152);
    } else {
      // Glock 34 TTI Custom (Red/Black from Image 3) or Desert Eagle .50 AE
      const isDeagle = def.id === 'aguia_50';
      const isTti = def.id === 'p9_tatica';
      const slideLen = isDeagle ? 0.275 : isTti ? 0.236 : 0.215;
      const slideW = isDeagle ? 0.04 : 0.034;
      const ttiAccentMat = isTti && isDefaultSkin ? crimsonMat : accentMat;

      // Upper machined slide
      const slide = new THREE.Mesh(
        createBeveledBlockGeo(slideW, 0.026, slideLen, 0.004),
        isDeagle && isDefaultSkin ? brushedSteelMat : primaryMat
      );
      slide.position.set(0, 0.027, -0.022);
      group.add(slide);

      // TTI Custom crimson-red anodized lower slide skirt & lightening cuts revealing bronze match barrel
      if (isTti) {
        const redSkirt = new THREE.Mesh(
          createBeveledBlockGeo(slideW + 0.0015, 0.013, slideLen * 0.99, 0.002),
          ttiAccentMat
        );
        redSkirt.position.set(0, 0.011, -0.022);
        const bronzeBarrelCut = new THREE.Mesh(new THREE.BoxGeometry(slideW + 0.0025, 0.011, 0.034), brassMat);
        bronzeBarrelCut.position.set(0, 0.028, -slideLen * 0.3);
        group.add(redSkirt, bronzeBarrelCut);
      } else {
        const slideLower = new THREE.Mesh(
          createBeveledBlockGeo(slideW, 0.012, slideLen, 0.002),
          isDeagle && isDefaultSkin ? brushedSteelMat : primaryMat
        );
        slideLower.position.set(0, 0.012, -0.022);
        group.add(slideLower);
      }

      for (let s = 0; s < 5; s++) {
        const groove = new THREE.Mesh(new THREE.BoxGeometry(slideW + 0.003, 0.022, 0.003), steelMat);
        groove.position.set(0, 0.022, slideLen * 0.28 + s * 0.0075);
        groove.rotation.x = 0.18;
        group.add(groove);
      }

      const port = new THREE.Mesh(new THREE.BoxGeometry(slideW + 0.002, 0.014, 0.044), brassMat);
      port.position.set(0.002, 0.03, -0.035);
      group.add(port);

      // Polymer stippled lower frame
      const frame = new THREE.Mesh(
        createBeveledBlockGeo(slideW * 0.9, 0.022, slideLen * 0.92, 0.003),
        polymerMat
      );
      frame.position.set(0, -0.006, -0.014);
      group.add(frame);

      // Underbarrel tactical laser/light module with crimson front bezel ring on TTI Custom
      const lightBody = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.022, 0.068, 0.003), steelMat);
      lightBody.position.set(0, -0.023, -slideLen * 0.28);
      if (isTti) {
        const redBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0115, 0.01, 14), ttiAccentMat);
        redBezel.rotation.x = Math.PI / 2;
        redBezel.position.set(0, -0.023, -slideLen * 0.28 - 0.035);
        group.add(redBezel);
      }
      const lightLens = new THREE.Mesh(
        new THREE.CircleGeometry(0.009, 12),
        new THREE.MeshBasicMaterial({ color: isTti ? '#fca5a5' : '#e0f2fe' })
      );
      lightLens.rotation.y = Math.PI;
      lightLens.position.set(0, -0.023, -slideLen * 0.28 - 0.041);
      group.add(lightBody, lightLens);

      // Stippled pistol grip + Crimson-Red Flared Competition Magwell + Basepad
      const grip = new THREE.Mesh(createErgonomicGripGeo(0.03, 0.112, 0.046), polymerMat);
      grip.position.set(0, -0.064, 0.052);
      grip.rotation.x = 0.22;
      const magwell = new THREE.Mesh(
        createBeveledBlockGeo(0.036, 0.013, 0.052, 0.0025),
        isTti ? ttiAccentMat : accentMat
      );
      magwell.position.set(0, -0.112, 0.062);
      magwell.rotation.x = 0.22;
      const magBase = new THREE.Mesh(
        createBeveledBlockGeo(0.032, 0.013, 0.046, 0.002),
        isTti ? ttiAccentMat : accentMat
      );
      magBase.position.set(0, -0.124, 0.065);
      magBase.rotation.x = 0.22;
      const slideStop = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.007, 0.028), steelMat);
      slideStop.position.set(-slideW * 0.54, 0.006, 0.015);
      group.add(grip, magwell, magBase, slideStop);

      createTriggerGuardAndTrigger(group, 0, -0.022, 0.015, polymerMat, isTti ? ttiAccentMat : brushedSteelMat);

      // Outer match barrel + crown
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.009, 0.009, 0.046, 16),
        isTti ? brassMat : brushedSteelMat
      );
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.022, -slideLen * 0.5 - 0.016);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.01, 12), rubberMat);
      bore.rotation.x = Math.PI / 2;
      bore.position.set(0, 0.022, -slideLen * 0.5 - 0.037);
      group.add(barrel, bore);

      if (isDeagle) {
        addPicatinnyRail(group, 0, 0.041, 0.06, 0.18, steelMat);
      }

      // 3-dot luminous tritium iron sights
      const rearL = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.011, 0.013), steelMat);
      rearL.position.set(-0.0075, 0.045, slideLen * 0.41);
      const rearR = rearL.clone();
      rearR.position.x = 0.0075;
      const rDotMat = new THREE.MeshBasicMaterial({ color: isTti ? '#ef4444' : '#4ade80' });
      const rDotL = new THREE.Mesh(new THREE.SphereGeometry(0.0017, 8, 8), rDotMat);
      rDotL.position.set(-0.0075, 0.047, slideLen * 0.42);
      const rDotR = rDotL.clone();
      rDotR.position.x = 0.0075;

      const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.0048, 0.011, 0.011), steelMat);
      frontSight.position.set(0, 0.045, -slideLen * 0.48);
      const frontDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.0022, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#4ade80' })
      );
      frontDot.position.set(0, 0.047, -slideLen * 0.47);
      group.add(rearL, rearR, rDotL, rDotR, frontSight, frontDot);

      muzzleAnchor.position.set(0, 0.022, -slideLen * 0.5 - 0.042);
    }
  } else if (def.category === 'snipers' || def.id === 'barrett_m82') {
    const isBarrett = def.id === 'barrett_m82';
    const isAwm = def.id === 'awm_crepusculo';

    const chassis = new THREE.Mesh(
      createBeveledBlockGeo(isBarrett ? 0.072 : 0.052, isBarrett ? 0.084 : 0.066, 0.43, 0.005),
      primaryMat
    );
    chassis.position.set(0, 0.008, 0.04);
    const shroud = new THREE.Mesh(
      createBeveledBlockGeo(isBarrett ? 0.062 : 0.046, 0.054, 0.25, 0.004),
      polymerMat
    );
    shroud.position.set(0, 0.012, -0.26);
    group.add(chassis, shroud);

    for (let v = 0; v < 4; v++) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, 0.028), steelMat);
      vent.position.set(0, 0.015, -0.19 - v * 0.046);
      group.add(vent);
    }

    const stockBridge = new THREE.Mesh(createBeveledBlockGeo(0.042, 0.036, 0.28, 0.004), primaryMat);
    stockBridge.position.set(0, 0.012, 0.35);
    const stockLower = new THREE.Mesh(createBeveledBlockGeo(0.036, 0.04, 0.22, 0.003), polymerMat);
    stockLower.position.set(0, -0.035, 0.37);
    const cheek = new THREE.Mesh(createBeveledBlockGeo(0.048, 0.026, 0.135, 0.004), rubberMat);
    cheek.position.set(0, 0.042, 0.34);
    const buttpad = new THREE.Mesh(createBeveledBlockGeo(0.045, 0.106, 0.026, 0.004), rubberMat);
    buttpad.position.set(0, -0.014, 0.505);
    group.add(stockBridge, stockLower, cheek, buttpad);

    const barrelLen = isBarrett ? 0.72 : 0.6;
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(isBarrett ? 0.018 : 0.013, isBarrett ? 0.023 : 0.018, barrelLen, 18),
      steelMat
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.022, -0.17 - barrelLen / 2);
    const barrelCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(isBarrett ? 0.026 : 0.02, isBarrett ? 0.026 : 0.02, 0.04, 16),
      brushedSteelMat
    );
    barrelCollar.rotation.x = Math.PI / 2;
    barrelCollar.position.set(0, 0.022, -0.39);
    group.add(barrel, barrelCollar);

    for (let fl = 0; fl < 4; fl++) {
      const ang = (fl * Math.PI) / 2;
      const flute = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, barrelLen * 0.75), rubberMat);
      flute.position.set(
        Math.cos(ang) * (isBarrett ? 0.019 : 0.014),
        0.022 + Math.sin(ang) * (isBarrett ? 0.019 : 0.014),
        -0.19 - barrelLen * 0.45
      );
      group.add(flute);
    }

    if (isBarrett) {
      const brakeCore = new THREE.Mesh(createBeveledBlockGeo(0.072, 0.044, 0.105, 0.004), steelMat);
      brakeCore.position.set(0, 0.022, -0.17 - barrelLen - 0.04);
      const port1 = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.022, 0.024), rubberMat);
      port1.position.set(0, 0.022, -0.17 - barrelLen - 0.02);
      const port2 = port1.clone();
      port2.position.z -= 0.036;
      const carryHandle = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.034, 0.13), steelMat);
      carryHandle.position.set(0.038, 0.034, -0.22);
      group.add(brakeCore, port1, port2, carryHandle);
    } else {
      const brake = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.03, 0.068, 0.003), steelMat);
      brake.position.set(0, 0.022, -0.17 - barrelLen - 0.035);
      group.add(brake);
    }

    const bipodHub = new THREE.Mesh(createBeveledBlockGeo(0.048, 0.028, 0.048, 0.003), steelMat);
    bipodHub.position.set(0, -0.034, -0.34);
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0085, 0.2, 10), steelMat);
      leg.rotation.x = Math.PI * 0.44;
      leg.position.set(side * 0.038, -0.044, -0.42);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.024, 10), rubberMat);
      foot.rotation.x = Math.PI * 0.44;
      foot.position.set(side * 0.038, -0.056, -0.52);
      group.add(leg, foot);
    }
    group.add(bipodHub);

    const boltBody = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.09, 12), brushedSteelMat);
    boltBody.rotation.x = Math.PI / 2;
    boltBody.position.set(0.016, 0.024, 0.03);
    group.add(boltBody);
    if (!isBarrett) {
      const boltStem = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.048, 8), brushedSteelMat);
      boltStem.rotation.z = -Math.PI * 0.35;
      boltStem.position.set(0.042, 0.025, 0.07);
      const boltKnob = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 12), steelMat);
      boltKnob.position.set(0.062, 0.014, 0.07);
      group.add(boltStem, boltKnob);
    }

    const mag = new THREE.Mesh(
      createBeveledBlockGeo(0.038, isBarrett ? 0.135 : 0.088, isBarrett ? 0.135 : 0.082, 0.003),
      isAwm ? accentMat : steelMat
    );
    mag.position.set(0, -0.066, -0.04);
    const grip = new THREE.Mesh(createErgonomicGripGeo(0.034, 0.108, 0.046), polymerMat);
    grip.position.set(0, -0.062, 0.15);
    grip.rotation.x = 0.26;
    group.add(mag, grip);
    createTriggerGuardAndTrigger(group, 0, -0.034, 0.115, polymerMat, brushedSteelMat);

    addPicatinnyRail(group, 0, 0.047, 0.18, 0.34, steelMat);

    for (const mz of [-0.06, 0.08]) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.024, 18), steelMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.09, mz);
      const clamp = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.032, 0.024, 0.002), steelMat);
      clamp.position.set(0, 0.065, mz);
      group.add(ring, clamp);
    }

    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.31, 20), steelMat);
    scopeTube.rotation.x = Math.PI / 2;
    scopeTube.position.set(0, 0.09, 0.0);
    const objBell = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.02, 0.095, 20), steelMat);
    objBell.rotation.x = Math.PI / 2;
    objBell.position.set(0, 0.09, -0.18);
    const sunshade = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.055, 20, 1, true), steelMat);
    sunshade.rotation.x = Math.PI / 2;
    sunshade.position.set(0, 0.09, -0.25);
    const eyeBell = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.019, 0.065, 20), steelMat);
    eyeBell.rotation.x = Math.PI / 2;
    eyeBell.position.set(0, 0.09, 0.165);
    const throwLever = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, 0.008), accentMat);
    throwLever.position.set(0.022, 0.106, 0.135);

    const turretTop = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.026, 16), accentMat);
    turretTop.position.set(0, 0.116, 0.01);
    const turretRight = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.024, 16), accentMat);
    turretRight.rotation.z = Math.PI / 2;
    turretRight.position.set(0.027, 0.09, 0.01);
    const turretParallax = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.022, 16), steelMat);
    turretParallax.rotation.z = Math.PI / 2;
    turretParallax.position.set(-0.026, 0.09, 0.01);

    const frontLens = new THREE.Mesh(new THREE.CircleGeometry(0.028, 20), lensMat);
    frontLens.position.set(0, 0.09, -0.226);
    frontLens.rotation.y = Math.PI;
    const rearLens = new THREE.Mesh(new THREE.CircleGeometry(0.021, 18), lensMat);
    rearLens.position.set(0, 0.09, 0.198);
    group.add(
      scopeTube,
      objBell,
      sunshade,
      eyeBell,
      throwLever,
      turretTop,
      turretRight,
      turretParallax,
      frontLens,
      rearLens
    );

    muzzleAnchor.position.set(0, 0.022, -0.17 - barrelLen - 0.09);
  } else if (def.category === 'escopetas') {
    if (def.id === 'origin_12') {
      // Fostech Origin-12 Tactical (Image 2: Titanium-Tan lower + Black Upper + Tilted Scalloped Mag + Skeleton Stock)
      const lowerMat = isDefaultSkin ? titaniumTanMat : primaryMat;
      const upperMat = isDefaultSkin ? steelMat : primaryMat;

      // Two-tone Receiver: Brushed Titanium-Tan Lower + Matte Black Ribbed Upper
      const lowerRec = new THREE.Mesh(createBeveledBlockGeo(0.054, 0.04, 0.27, 0.004), lowerMat);
      lowerRec.position.set(0, -0.006, 0.045);
      const upperRec = new THREE.Mesh(createBeveledBlockGeo(0.058, 0.036, 0.275, 0.004), upperMat);
      upperRec.position.set(0, 0.029, 0.045);
      const boltCarrier = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.019, 0.068), brushedSteelMat);
      boltCarrier.position.set(0.028, 0.028, 0.015);
      group.add(lowerRec, upperRec, boltCarrier);

      // Slanted machined ribs on upper receiver & flared black magwell
      for (let r = 0; r < 6; r++) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.061, 0.009, 0.016), polymerMat);
        rib.position.set(0, 0.033, 0.13 - r * 0.034);
        rib.rotation.x = -0.35;
        group.add(rib);
      }
      const magwell = new THREE.Mesh(createBeveledBlockGeo(0.06, 0.048, 0.115, 0.004), polymerMat);
      magwell.position.set(0, -0.028, -0.052);
      magwell.rotation.x = -0.22;
      group.add(magwell);

      // Chunky Forward-Tilted 8-Round 12ga Box Magazine with Scalloped Front Grip Notches
      const boxMag = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.175, 0.095, 0.004), polymerMat);
      boxMag.position.set(0, -0.112, -0.088);
      boxMag.rotation.x = -0.24;
      const magFloor = new THREE.Mesh(createBeveledBlockGeo(0.047, 0.012, 0.1, 0.002), brushedSteelMat);
      magFloor.position.set(0, -0.194, -0.109);
      magFloor.rotation.x = -0.24;
      group.add(boxMag, magFloor);
      for (let n = 0; n < 4; n++) {
        const notch = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.015, 0.014), rubberMat);
        notch.position.set(0, -0.065 - n * 0.032, -0.123 - n * 0.008);
        notch.rotation.x = -0.24;
        group.add(notch);
      }

      // Heavy Tactical Handguard with Slanted Vents & Side Charging Knob
      const handguard = new THREE.Mesh(createBeveledBlockGeo(0.062, 0.068, 0.255, 0.005), polymerMat);
      handguard.position.set(0, 0.014, -0.225);
      group.add(handguard);
      for (let v = 0; v < 5; v++) {
        const vent = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.016, 0.014), steelMat);
        vent.position.set(0, 0.015, -0.135 - v * 0.042);
        vent.rotation.x = -0.45;
        group.add(vent);
      }
      const chargingKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.042, 12), steelMat);
      chargingKnob.rotation.z = Math.PI / 2;
      chargingKnob.position.set(-0.046, 0.018, -0.29);
      group.add(chargingKnob);

      // Heavy 12ga Barrel + Extended Cylinder Bore
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.019, 0.36, 18), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.019, -0.265);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.015, 12), rubberMat);
      bore.rotation.x = Math.PI / 2;
      bore.position.set(0, 0.019, -0.44);
      group.add(barrel, bore);

      // Collapsible Skeletonized M4 Buttstock + Finger-Grooved Grip + Flip-Up Sights
      const stockTube = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.23, 14), steelMat);
      stockTube.rotation.x = Math.PI / 2;
      stockTube.position.set(0, 0.018, 0.3);
      const stockBody = new THREE.Mesh(createBeveledBlockGeo(0.042, 0.036, 0.2, 0.004), polymerMat);
      stockBody.position.set(0, 0.016, 0.33);
      const stockRear = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.11, 0.028, 0.004), rubberMat);
      stockRear.position.set(0, -0.02, 0.435);
      const stockStrut = new THREE.Mesh(createBeveledBlockGeo(0.026, 0.016, 0.15, 0.002), polymerMat);
      stockStrut.position.set(0, -0.04, 0.36);
      stockStrut.rotation.x = -0.3;
      const grip = new THREE.Mesh(createErgonomicGripGeo(0.035, 0.108, 0.048), rubberMat);
      grip.position.set(0, -0.068, 0.125);
      grip.rotation.x = 0.26;
      group.add(stockTube, stockBody, stockRear, stockStrut, grip);
      createTriggerGuardAndTrigger(group, 0, -0.036, 0.082, steelMat, brushedSteelMat);

      addPicatinnyRail(group, 0, 0.049, 0.17, 0.52, steelMat);
      if (!attachments.optic) {
        const rearFlip = new THREE.Mesh(createBeveledBlockGeo(0.022, 0.018, 0.018, 0.002), steelMat);
        rearFlip.position.set(0, 0.062, 0.12);
        const frontFlip = new THREE.Mesh(createBeveledBlockGeo(0.018, 0.02, 0.016, 0.002), steelMat);
        frontFlip.position.set(0, 0.062, -0.31);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 8, 8), new THREE.MeshBasicMaterial({ color: '#4ade80' }));
        dot.position.set(0, 0.07, -0.31);
        group.add(rearFlip, frontFlip, dot);
      }
      muzzleAnchor.position.set(0, 0.019, -0.45);
    } else if (def.id === 'cano_duplo') {
      // Classic Side-by-Side Double-Barrel 12-Gauge Shotgun (Image 1 row 5 col 2)
      const receiverMat = isDefaultSkin ? brushedSteelMat : primaryMat;
      const stockWoodMat = isDefaultSkin ? woodMat : polymerMat;

      const receiver = new THREE.Mesh(createBeveledBlockGeo(0.056, 0.054, 0.16, 0.005), receiverMat);
      receiver.position.set(0, 0.008, 0.04);
      const topLever = new THREE.Mesh(createBeveledBlockGeo(0.012, 0.01, 0.048, 0.002), steelMat);
      topLever.position.set(0, 0.038, 0.085);
      group.add(receiver, topLever);

      // Twin side-by-side blued steel barrels + central sighting rib + brass bead
      for (const side of [-1, 1]) {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.0155, 0.56, 16), steelMat);
        b.rotation.x = Math.PI / 2;
        b.position.set(side * 0.015, 0.022, -0.31);
        const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.012, 12), rubberMat);
        bore.rotation.x = Math.PI / 2;
        bore.position.set(side * 0.015, 0.022, -0.588);
        group.add(b, bore);
      }
      const centerRib = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.009, 0.55), steelMat);
      centerRib.position.set(0, 0.034, -0.31);
      const frontBead = new THREE.Mesh(new THREE.SphereGeometry(0.003, 8, 8), brassMat);
      frontBead.position.set(0, 0.041, -0.575);
      group.add(centerRib, frontBead);

      // Sculpted Walnut Forend & Sloping Walnut Buttstock
      const forend = new THREE.Mesh(createBeveledBlockGeo(0.048, 0.03, 0.22, 0.005), stockWoodMat);
      forend.position.set(0, 0.004, -0.18);
      const wrist = new THREE.Mesh(createBeveledBlockGeo(0.042, 0.048, 0.13, 0.005), stockWoodMat);
      wrist.position.set(0, -0.018, 0.16);
      wrist.rotation.x = 0.28;
      const stock = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.088, 0.24, 0.006), stockWoodMat);
      stock.position.set(0, -0.046, 0.31);
      stock.rotation.x = 0.12;
      const buttpad = new THREE.Mesh(createBeveledBlockGeo(0.046, 0.095, 0.02, 0.003), rubberMat);
      buttpad.position.set(0, -0.058, 0.43);
      buttpad.rotation.x = 0.12;
      group.add(forend, wrist, stock, buttpad);

      createTriggerGuardAndTrigger(group, 0, -0.026, 0.068, steelMat, brushedSteelMat);
      muzzleAnchor.position.set(0, 0.022, -0.595);
    } else {
      // Remington 870 & Franchi SPAS-12
      const isSpas = def.id === 'spas12_impacto';
      const receiver = new THREE.Mesh(createBeveledBlockGeo(0.056, 0.072, 0.295, 0.005), primaryMat);
      receiver.position.set(0, 0.01, 0.05);
      const boltPort = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.022, 0.072), brushedSteelMat);
      boltPort.position.set(0.027, 0.02, 0.01);
      group.add(receiver, boltPort);

      if (isSpas) {
        const stockArm = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.028, 0.27, 0.003), steelMat);
        stockArm.position.set(0, 0.01, 0.31);
        const hook = new THREE.Mesh(createBeveledBlockGeo(0.036, 0.09, 0.028, 0.003), rubberMat);
        hook.position.set(0, -0.025, 0.44);
        group.add(stockArm, hook);
      } else {
        const stock = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.084, 0.25, 0.005), polymerMat);
        stock.position.set(0, -0.015, 0.31);
        stock.rotation.x = 0.08;
        const buttpad = new THREE.Mesh(createBeveledBlockGeo(0.045, 0.09, 0.02, 0.003), rubberMat);
        buttpad.position.set(0, -0.025, 0.435);
        group.add(stock, buttpad);
      }

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0175, 0.49, 18), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.026, -0.335);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.45, 16), steelMat);
      tube.rotation.x = Math.PI / 2;
      tube.position.set(0, -0.006, -0.31);
      const tubeClamp = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.048, 0.024, 0.002), steelMat);
      tubeClamp.position.set(0, 0.01, -0.49);
      const frontBead = new THREE.Mesh(
        new THREE.SphereGeometry(0.0032, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      frontBead.position.set(0, 0.044, -0.55);
      group.add(barrel, tube, tubeClamp, frontBead);

      if (isSpas) {
        const heatShield = new THREE.Mesh(createBeveledBlockGeo(0.048, 0.042, 0.35, 0.004), steelMat);
        heatShield.position.set(0, 0.028, -0.25);
        group.add(heatShield);
        for (let h = 0; h < 6; h++) {
          const hole = new THREE.Mesh(new THREE.BoxGeometry(0.051, 0.012, 0.02), rubberMat);
          hole.position.set(0, 0.032, -0.11 - h * 0.048);
          group.add(hole);
        }
      }

      const pump = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.165, 16), polymerMat);
      pump.rotation.x = Math.PI / 2;
      pump.position.set(0, -0.006, -0.25);
      group.add(pump);
      for (let r = 0; r < 6; r++) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(0.0265, 0.0022, 6, 16), rubberMat);
        rib.position.set(0, -0.006, -0.19 - r * 0.022);
        group.add(rib);
      }

      const shellMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.42 });
      const saddlePlate = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.038, 0.105), steelMat);
      saddlePlate.position.set(-0.031, 0.01, 0.015);
      group.add(saddlePlate);
      for (let i = 0; i < 4; i++) {
        const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.0082, 0.0082, 0.044, 10), shellMat);
        sh.position.set(-0.036, 0.012, -0.018 + i * 0.022);
        const brassCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0086, 0.0086, 0.014, 10), brassMat);
        brassCap.position.set(-0.036, -0.012, -0.018 + i * 0.022);
        group.add(sh, brassCap);
      }

      const grip = new THREE.Mesh(createErgonomicGripGeo(0.036, 0.104, 0.046), polymerMat);
      grip.position.set(0, -0.06, 0.14);
      grip.rotation.x = 0.3;
      group.add(grip);
      createTriggerGuardAndTrigger(group, 0, -0.032, 0.098, polymerMat, brushedSteelMat);

      addPicatinnyRail(group, 0, 0.048, 0.14, 0.21, steelMat);
      muzzleAnchor.position.set(0, 0.026, -0.585);
    }
  } else if (def.category === 'metralhadoras') {
    const receiver = new THREE.Mesh(createBeveledBlockGeo(0.084, 0.096, 0.43, 0.005), primaryMat);
    receiver.position.set(0, 0.01, 0.02);
    const feedTray = new THREE.Mesh(createBeveledBlockGeo(0.072, 0.018, 0.19, 0.003), steelMat);
    feedTray.position.set(0, 0.062, -0.03);
    group.add(receiver, feedTray);

    const stock = new THREE.Mesh(createBeveledBlockGeo(0.056, 0.096, 0.25, 0.005), polymerMat);
    stock.position.set(0, -0.01, 0.34);
    const butt = new THREE.Mesh(createBeveledBlockGeo(0.058, 0.105, 0.024, 0.004), rubberMat);
    butt.position.set(0, -0.012, 0.465);
    group.add(stock, butt);

    const boxMag = new THREE.Mesh(createBeveledBlockGeo(0.118, 0.136, 0.128, 0.004), accentMat);
    boxMag.position.set(0.018, -0.092, -0.03);
    group.add(boxMag);
    for (let i = 0; i < 6; i++) {
      const round = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0045, 0.038, 8), brassMat);
      round.rotation.z = Math.PI / 2;
      round.position.set(0.05, -0.02 + i * 0.0105, -0.03);
      const link = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.009, 0.012), steelMat);
      link.position.set(0.048, -0.02 + i * 0.0105, -0.03);
      group.add(round, link);
    }

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.49, 16), steelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.025, -0.415);
    const gasTube = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.32, 12), brushedSteelMat);
    gasTube.rotation.x = Math.PI / 2;
    gasTube.position.set(0, -0.006, -0.34);
    const shroud = new THREE.Mesh(createBeveledBlockGeo(0.068, 0.064, 0.28, 0.004), steelMat);
    shroud.position.set(0, 0.015, -0.29);
    for (let v = 0; v < 5; v++) {
      const hole = new THREE.Mesh(new THREE.BoxGeometry(0.071, 0.014, 0.022), rubberMat);
      hole.position.set(0, 0.024, -0.19 - v * 0.045);
      group.add(hole);
    }

    const carryHandle = new THREE.Mesh(createBeveledBlockGeo(0.018, 0.046, 0.13, 0.002), steelMat);
    carryHandle.position.set(-0.024, 0.075, -0.16);
    const grip = new THREE.Mesh(createErgonomicGripGeo(0.038, 0.104, 0.048), polymerMat);
    grip.position.set(0, -0.066, 0.16);
    grip.rotation.x = 0.25;
    group.add(barrel, gasTube, shroud, carryHandle, grip);
    createTriggerGuardAndTrigger(group, 0, -0.035, 0.12, polymerMat, brushedSteelMat);

    for (const side of [-1, 1]) {
      const bLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.22, 8), steelMat);
      bLeg.rotation.x = Math.PI * 0.46;
      bLeg.position.set(side * 0.036, -0.038, -0.46);
      group.add(bLeg);
    }

    addPicatinnyRail(group, 0, 0.071, 0.07, 0.19, steelMat);
    muzzleAnchor.position.set(0, 0.025, -0.665);
  } else if (def.id === 'm32_granadas') {
    const frame = new THREE.Mesh(createBeveledBlockGeo(0.064, 0.084, 0.37, 0.005), primaryMat);
    frame.position.set(0, 0.02, 0.04);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.073, 0.073, 0.145, 18), steelMat);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(0, -0.01, -0.04);
    group.add(frame, drum);

    const warheadMat = new THREE.MeshStandardMaterial({ color: '#ca8a04', metalness: 0.4, roughness: 0.38 });
    for (let c = 0; c < 6; c++) {
      const ang = (c * Math.PI) / 3;
      const gShell = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.15, 10), warheadMat);
      gShell.rotation.x = Math.PI / 2;
      gShell.position.set(Math.cos(ang) * 0.044, -0.01 + Math.sin(ang) * 0.044, -0.04);
      group.add(gShell);
    }

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.035, 0.29, 20), steelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.015, -0.255);
    const bufferTube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.24, 12), brushedSteelMat);
    bufferTube.rotation.x = Math.PI / 2;
    bufferTube.position.set(0, 0.01, 0.29);
    const stockHead = new THREE.Mesh(createBeveledBlockGeo(0.042, 0.085, 0.14, 0.004), polymerMat);
    stockHead.position.set(0, 0.0, 0.38);
    const grip = new THREE.Mesh(createErgonomicGripGeo(0.036, 0.104, 0.046), polymerMat);
    grip.position.set(0, -0.07, 0.12);
    grip.rotation.x = 0.25;
    const fg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.095, 10), polymerMat);
    fg.position.set(0, -0.055, -0.22);
    group.add(barrel, bufferTube, stockHead, grip, fg);
    createTriggerGuardAndTrigger(group, 0, -0.035, 0.08, polymerMat, brushedSteelMat);
    addPicatinnyRail(group, 0, 0.064, 0.12, 0.2, steelMat);
    muzzleAnchor.position.set(0, 0.015, -0.405);
  } else if (def.id === 'rpg7_foguete') {
    // RPG-7 Rocket Launcher (Image 1 row 4 col 5)
    const tubeMat = isDefaultSkin ? steelMat : primaryMat;
    const heatWoodMat = isDefaultSkin ? woodMat : polymerMat;

    const mainTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.72, 18), tubeMat);
    mainTube.rotation.x = Math.PI / 2;
    mainTube.position.set(0, 0.018, 0.06);
    const muzzleFlare = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.022, 0.055, 16), tubeMat);
    muzzleFlare.rotation.x = Math.PI / 2;
    muzzleFlare.position.set(0, 0.018, -0.305);
    const heatShield = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.26, 16), heatWoodMat);
    heatShield.rotation.x = Math.PI / 2;
    heatShield.position.set(0, 0.018, 0.09);
    const clampA = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.014, 16), steelMat);
    clampA.rotation.x = Math.PI / 2;
    clampA.position.set(0, 0.018, -0.03);
    const clampB = clampA.clone();
    clampB.position.z = 0.21;
    const rearBell = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.038, 0.11, 16), tubeMat);
    rearBell.rotation.x = Math.PI / 2;
    rearBell.position.set(0, 0.018, 0.45);
    group.add(mainTube, muzzleFlare, heatShield, clampA, clampB, rearBell);

    // Front trigger grip + Rear support grip
    const frontGrip = new THREE.Mesh(createErgonomicGripGeo(0.032, 0.096, 0.042), polymerMat);
    frontGrip.position.set(0, -0.05, -0.1);
    frontGrip.rotation.x = 0.2;
    const rearGrip = new THREE.Mesh(createErgonomicGripGeo(0.03, 0.092, 0.04), polymerMat);
    rearGrip.position.set(0, -0.05, 0.06);
    rearGrip.rotation.x = 0.15;
    group.add(frontGrip, rearGrip);
    createTriggerGuardAndTrigger(group, 0, -0.018, -0.135, steelMat, brushedSteelMat);

    // Protruding conical PG-7V HEAT warhead
    const boosterNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.07, 14), brushedSteelMat);
    boosterNeck.rotation.x = Math.PI / 2;
    boosterNeck.position.set(0, 0.018, -0.355);
    const warheadConeRear = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.019, 0.075, 18), oliveWarheadMat);
    warheadConeRear.rotation.x = Math.PI / 2;
    warheadConeRear.position.set(0, 0.018, -0.415);
    const warheadConeFront = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.042, 0.11, 18), oliveWarheadMat);
    warheadConeFront.rotation.x = Math.PI / 2;
    warheadConeFront.position.set(0, 0.018, -0.505);
    const noseFuze = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.032, 12), brushedSteelMat);
    noseFuze.rotation.x = Math.PI / 2;
    noseFuze.position.set(0, 0.018, -0.57);
    group.add(boosterNeck, warheadConeRear, warheadConeFront, noseFuze);

    // Leaf iron sights + top rail mount
    addPicatinnyRail(group, 0, 0.046, 0.02, 0.18, steelMat);
    if (!attachments.optic) {
      const fLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.022, 0.014), steelMat);
      fLeaf.position.set(0, 0.058, -0.24);
      const rLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.02, 0.012), steelMat);
      rLeaf.position.set(0, 0.058, -0.02);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 8, 8), new THREE.MeshBasicMaterial({ color: '#ef4444' }));
      dot.position.set(0, 0.068, -0.24);
      group.add(fLeaf, rLeaf, dot);
    }
    muzzleAnchor.position.set(0, 0.018, -0.59);
  } else if (def.id === 'balestra_tat') {
    // Tactical Compound Crossbow (Image 1 row 6 col 1)
    const railBody = new THREE.Mesh(createBeveledBlockGeo(0.038, 0.042, 0.44, 0.004), primaryMat);
    railBody.position.set(0, 0.014, -0.06);
    const riser = new THREE.Mesh(createBeveledBlockGeo(0.095, 0.034, 0.045, 0.004), steelMat);
    riser.position.set(0, 0.012, -0.29);
    const stirrup = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.0045, 8, 16), steelMat);
    stirrup.rotation.x = Math.PI * 0.48;
    stirrup.position.set(0, 0.008, -0.34);
    group.add(railBody, riser, stirrup);

    // Skeleton Stock + Grip + Forend Shield
    const stockTop = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.026, 0.24, 0.003), polymerMat);
    stockTop.position.set(0, 0.008, 0.26);
    const stockBot = new THREE.Mesh(createBeveledBlockGeo(0.03, 0.02, 0.2, 0.003), polymerMat);
    stockBot.position.set(0, -0.034, 0.28);
    stockBot.rotation.x = -0.22;
    const butt = new THREE.Mesh(createBeveledBlockGeo(0.036, 0.095, 0.022, 0.003), rubberMat);
    butt.position.set(0, -0.014, 0.38);
    const grip = new THREE.Mesh(createErgonomicGripGeo(0.032, 0.104, 0.044), polymerMat);
    grip.position.set(0, -0.062, 0.125);
    grip.rotation.x = 0.28;
    const foreShield = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.032, 0.17, 0.003), polymerMat);
    foreShield.position.set(0, -0.018, -0.18);
    group.add(stockTop, stockBot, butt, grip, foreShield);
    createTriggerGuardAndTrigger(group, 0, -0.03, 0.088, polymerMat, brushedSteelMat);

    // Wide Swept Compound Limbs + Dual Cam Pulleys + Braided String
    for (const side of [-1, 1]) {
      const limb = new THREE.Mesh(createBeveledBlockGeo(0.22, 0.026, 0.016, 0.003), primaryMat);
      limb.position.set(side * 0.125, 0.012, -0.25);
      limb.rotation.y = side * -0.36;
      const cam = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 16), accentMat);
      cam.position.set(side * 0.225, 0.012, -0.205);
      const stringSeg = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.255, 6), rubberMat);
      stringSeg.rotation.z = Math.PI / 2;
      stringSeg.rotation.y = side * 0.54;
      stringSeg.position.set(side * 0.112, 0.032, -0.138);
      const cableSeg = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.24, 6), steelMat);
      cableSeg.rotation.z = Math.PI / 2;
      cableSeg.rotation.y = side * 0.26;
      cableSeg.position.set(side * 0.112, 0.002, -0.175);
      group.add(limb, cam, stringSeg, cableSeg);
    }

    // Loaded Carbon-Fiber Bolt + Broadhead Tip + Crimson Fletching
    const boltShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.36, 10), rubberMat);
    boltShaft.rotation.x = Math.PI / 2;
    boltShaft.position.set(0, 0.036, -0.24);
    const broadhead = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.032, 4), brushedSteelMat);
    broadhead.rotation.x = -Math.PI / 2;
    broadhead.position.set(0, 0.036, -0.435);
    const fletchV = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.016, 0.036), crimsonMat);
    fletchV.position.set(0, 0.042, -0.09);
    group.add(boltShaft, broadhead, fletchV);

    addPicatinnyRail(group, 0, 0.048, 0.14, 0.18, steelMat);
    if (!attachments.optic) {
      const opticBase = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.016, 0.075, 0.002), steelMat);
      opticBase.position.set(0, 0.06, 0.01);
      const ringTube = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.078, 16, 1, true), steelMat);
      ringTube.rotation.x = Math.PI / 2;
      ringTube.position.set(0, 0.078, 0.01);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 8, 8), new THREE.MeshBasicMaterial({ color: '#4ade80' }));
      dot.position.set(0, 0.078, 0.01);
      group.add(opticBase, ringTube, dot);
    }
    muzzleAnchor.position.set(0, 0.036, -0.45);
  } else if (def.category === 'facas') {
    const knifePivot = new THREE.Group();
    knifePivot.name = 'knife_pivot';
    group.add(knifePivot);

    const bladeBodyMat = isDefaultSkin
      ? def.id === 'faca_m9'
        ? crimsonMat
        : def.id === 'faca_karambit'
          ? getCachedStandardMat('wpn_doppler_blade', () =>
              new THREE.MeshStandardMaterial({
                color: '#1e3a8a',
                emissive: new THREE.Color('#0f172a'),
                metalness: 0.92,
                roughness: 0.18,
              })
            )
          : def.id === 'faca_borboleta'
            ? getCachedStandardMat('wpn_fade_blade', () =>
                new THREE.MeshStandardMaterial({
                  color: '#db2777',
                  emissive: new THREE.Color('#3b0764'),
                  metalness: 0.9,
                  roughness: 0.18,
                })
              )
            : steelMat
      : primaryMat;

    const bladeEdgeMat = isDefaultSkin
      ? def.id === 'faca_borboleta'
        ? getCachedStandardMat('wpn_fade_edge', () =>
            new THREE.MeshStandardMaterial({
              color: '#f59e0b',
              metalness: 0.95,
              roughness: 0.14,
            })
          )
        : brushedSteelMat
      : accentMat;

    if (def.id === 'faca_karambit') {
      // CS2 / CS:GO Karambit Curved Claw Blade + Finger Ring (Reverse Claw Orientation)
      const bladeShape = new THREE.Shape();
      bladeShape.moveTo(0, -0.014);
      bladeShape.quadraticCurveTo(-0.028, 0.068, -0.118, 0.118);
      bladeShape.quadraticCurveTo(-0.056, 0.044, -0.024, -0.014);
      bladeShape.closePath();

      const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
        depth: 0.0055,
        bevelEnabled: true,
        bevelThickness: 0.0018,
        bevelSize: 0.0022,
        bevelSegments: 2,
      });
      bladeGeo.center();
      const blade = new THREE.Mesh(bladeGeo, bladeBodyMat);
      blade.rotation.y = Math.PI / 2;
      blade.position.set(0, 0.052, -0.052);

      // Razor inner bevel highlight along curved edge
      const edgeShape = new THREE.Shape();
      edgeShape.moveTo(-0.024, -0.014);
      edgeShape.quadraticCurveTo(-0.056, 0.044, -0.118, 0.118);
      edgeShape.quadraticCurveTo(-0.064, 0.05, -0.031, -0.012);
      edgeShape.closePath();
      const edgeGeo = new THREE.ExtrudeGeometry(edgeShape, {
        depth: 0.0025,
        bevelEnabled: false,
      });
      edgeGeo.center();
      const edgeMesh = new THREE.Mesh(edgeGeo, bladeEdgeMat);
      edgeMesh.rotation.y = Math.PI / 2;
      edgeMesh.position.set(0, 0.046, -0.049);

      // Contoured Karambit handle & index finger retention ring
      const handleShape = new THREE.Shape();
      handleShape.moveTo(-0.016, 0);
      handleShape.quadraticCurveTo(0.012, -0.058, 0.034, -0.112);
      handleShape.lineTo(0.01, -0.122);
      handleShape.quadraticCurveTo(-0.012, -0.066, -0.036, 0);
      handleShape.closePath();
      const handleGeo = new THREE.ExtrudeGeometry(handleShape, {
        depth: 0.017,
        bevelEnabled: true,
        bevelThickness: 0.003,
        bevelSize: 0.0025,
        bevelSegments: 2,
      });
      handleGeo.center();
      const handleMesh = new THREE.Mesh(handleGeo, polymerMat);
      handleMesh.rotation.y = Math.PI / 2;
      handleMesh.position.set(0, -0.045, 0.016);

      const bolster = new THREE.Mesh(createBeveledBlockGeo(0.022, 0.016, 0.032, 0.002), steelMat);
      bolster.position.set(0, 0.008, -0.004);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0052, 10, 22), bladeEdgeMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(0, -0.112, 0.032);

      knifePivot.add(blade, edgeMesh, handleMesh, bolster, ring);
      knifePivot.rotation.set(-0.34, -0.18, 0.08);
    } else if (def.id === 'faca_borboleta') {
      // CS2 / CS:GO Butterfly Balisong Knife with Twin Articulated Slotted Handles
      const bladeShape = new THREE.Shape();
      bladeShape.moveTo(-0.012, 0);
      bladeShape.lineTo(0.012, 0);
      bladeShape.lineTo(0.013, 0.125);
      bladeShape.lineTo(0.001, 0.168);
      bladeShape.lineTo(-0.011, 0.125);
      bladeShape.closePath();
      const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
        depth: 0.0048,
        bevelEnabled: true,
        bevelThickness: 0.0016,
        bevelSize: 0.0018,
        bevelSegments: 2,
      });
      const blade = new THREE.Mesh(bladeGeo, bladeBodyMat);
      blade.rotation.y = Math.PI / 2;
      blade.position.set(0.0024, 0.012, -0.002);

      const edgeStrip = new THREE.Mesh(createBeveledBlockGeo(0.0032, 0.145, 0.006, 0.001), bladeEdgeMat);
      edgeStrip.position.set(0, 0.095, -0.011);

      const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.09, 0.005), steelMat);
      fuller.position.set(0, 0.075, 0.002);

      // Twin slotted balisong handles pivoted at the tang
      const makeHandleHalf = (name: string, zOffset: number) => {
        const hGrp = new THREE.Group();
        hGrp.name = name;
        hGrp.position.set(0, 0.01, zOffset);
        const bar = new THREE.Mesh(createBeveledBlockGeo(0.017, 0.128, 0.014, 0.0025), polymerMat);
        bar.position.set(0, -0.064, 0);
        const inlay = new THREE.Mesh(createBeveledBlockGeo(0.0185, 0.088, 0.007, 0.0015), bladeBodyMat);
        inlay.position.set(0, -0.064, 0);
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.02, 10), brassMat);
        pin.rotation.z = Math.PI / 2;
        pin.position.set(0, -0.005, 0);
        hGrp.add(bar, inlay, pin);
        return hGrp;
      };

      const hLeft = makeHandleHalf('butterfly_handle_l', -0.009);
      const hRight = makeHandleHalf('butterfly_handle_r', 0.009);
      const latch = new THREE.Mesh(createBeveledBlockGeo(0.012, 0.022, 0.009, 0.0015), brushedSteelMat);
      latch.position.set(0, -0.128, 0.012);
      hRight.add(latch);

      knifePivot.add(blade, edgeStrip, fuller, hLeft, hRight);
      knifePivot.rotation.set(-0.68, -0.12, 0.08);
    } else {
      // Tactical Bowie Knife OR M9 Crimson Bayonet
      const isM9 = def.id === 'faca_m9';
      const bladeLen = isM9 ? 0.215 : 0.185;
      const bladeW = isM9 ? 0.036 : 0.031;

      const bladeShape = new THREE.Shape();
      bladeShape.moveTo(-bladeW * 0.48, 0);
      bladeShape.lineTo(bladeW * 0.48, 0);
      bladeShape.lineTo(bladeW * 0.46, bladeLen * 0.68);
      bladeShape.lineTo(bladeW * 0.12, bladeLen);
      bladeShape.lineTo(-bladeW * 0.45, bladeLen * 0.78);
      bladeShape.closePath();

      const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
        depth: 0.0052,
        bevelEnabled: true,
        bevelThickness: 0.0018,
        bevelSize: 0.002,
        bevelSegments: 2,
      });
      const blade = new THREE.Mesh(bladeGeo, bladeBodyMat);
      blade.rotation.y = Math.PI / 2;
      blade.position.set(0.0026, 0.012, 0);

      // Sharpened bright bevel along cutting edge
      const edgeMesh = new THREE.Mesh(
        createBeveledBlockGeo(0.0034, bladeLen * 0.76, 0.007, 0.001),
        bladeEdgeMat
      );
      edgeMesh.position.set(0, 0.012 + bladeLen * 0.39, -bladeW * 0.45);

      // Blood fuller groove
      const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.008, bladeLen * 0.52, 0.007), steelMat);
      fuller.position.set(0, 0.012 + bladeLen * 0.36, 0.004);

      knifePivot.add(blade, edgeMesh, fuller);

      if (isM9) {
        // Serrated spine saw teeth + bayonet lug hole
        for (let s = 0; s < 8; s++) {
          const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.007, 0.008), brushedSteelMat);
          tooth.position.set(0, 0.042 + s * 0.014, bladeW * 0.47);
          tooth.rotation.x = 0.4;
          knifePivot.add(tooth);
        }
        // Iconic M9 barrel ring on crossguard
        const guardRing = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0038, 8, 18), steelMat);
        guardRing.rotation.x = Math.PI / 2;
        guardRing.position.set(0, 0.012, bladeW * 0.65);
        knifePivot.add(guardRing);
      }

      // Crossguard + Ribbed Grip + Steel Pommel
      const guard = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.013, 0.056, 0.0025), steelMat);
      guard.position.set(0, 0.008, -0.002);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0165, 0.118, 14), polymerMat);
      handle.position.set(0, -0.055, 0);
      knifePivot.add(guard, handle);

      for (let r = 0; r < 5; r++) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(0.0162, 0.0022, 6, 14), rubberMat);
        rib.rotation.x = Math.PI / 2;
        rib.position.set(0, -0.022 - r * 0.017, 0);
        knifePivot.add(rib);
      }

      const pommel = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.018, 0.028, 0.0025), bladeEdgeMat);
      pommel.position.set(0, -0.116, 0);
      knifePivot.add(pommel);

      knifePivot.rotation.set(-0.68, -0.14, 0.1);
    }

    muzzleAnchor.position.set(0, 0.08, -0.14);
  } else {
    // Assault Rifles (AK-47, M4A1, G36C, G3/FAL, SCAR-H) & SMGs (IMI UZI, MP5A3, UMP-45, FN P90)
    const isSmg = def.category === 'submetralhadoras';
    const isAk = def.id === 'ak74_fantasma';
    const isScar = def.id === 'scar_tempestade';
    const isP90 = def.id === 'p90_espectro';
    const isG36 = def.id === 'g36c_comando';
    const isG3Fal = def.id === 'g3_fal';
    const isUzi = def.id === 'uzi_pro';
    const isUmp = def.id === 'ump45_tatica';

    if (isP90) {
      // Sculpted FN P90 thumbhole bullpup frame (Image 1 row 4 col 2)
      const p90Shape = new THREE.Shape();
      p90Shape.moveTo(-0.24, 0.04);
      p90Shape.lineTo(0.24, 0.04);
      p90Shape.lineTo(0.26, -0.095);
      p90Shape.lineTo(0.08, -0.095);
      p90Shape.lineTo(0.04, -0.035);
      p90Shape.lineTo(-0.04, -0.035);
      p90Shape.lineTo(-0.08, -0.095);
      p90Shape.lineTo(-0.19, -0.095);
      p90Shape.lineTo(-0.24, -0.02);
      p90Shape.closePath();

      const p90Geo = new THREE.ExtrudeGeometry(p90Shape, {
        depth: 0.052,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.004,
        bevelSegments: 2,
      });
      p90Geo.rotateY(Math.PI / 2);
      p90Geo.center();
      const chassis = new THREE.Mesh(p90Geo, primaryMat);
      chassis.position.set(0, -0.018, 0.04);
      group.add(chassis);

      // Translucent top 50-round horizontal magazine with visible brass 5.7mm rounds
      const p90Mag = new THREE.Mesh(
        createBeveledBlockGeo(0.044, 0.028, 0.245, 0.003),
        smokedPolyMat
      );
      p90Mag.position.set(0, 0.056, -0.02);
      group.add(p90Mag);

      for (let r = 0; r < 12; r++) {
        const round = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.003, 0.034, 6), brassMat);
        round.rotation.z = Math.PI / 2;
        round.position.set(0, 0.056, 0.08 - r * 0.0165);
        group.add(round);
      }

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.1, 14), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.02, -0.22);
      const flashHider = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.044, 12), steelMat);
      flashHider.rotation.x = Math.PI / 2;
      flashHider.position.set(0, 0.02, -0.28);
      group.add(barrel, flashHider);

      addPicatinnyRail(group, 0, 0.05, 0.2, 0.15, steelMat);
      muzzleAnchor.position.set(0, 0.02, -0.31);
    } else if (isUzi) {
      // IMI UZI Submachine Gun (Image 1 row 3 col 1: Ribbed Steel Receiver + Grip-Fed Stick Mag + Folding Stock)
      const receiver = new THREE.Mesh(createBeveledBlockGeo(0.052, 0.056, 0.25, 0.004), primaryMat);
      receiver.position.set(0, 0.018, -0.02);
      const topKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.016, 12), brushedSteelMat);
      topKnob.position.set(0, 0.052, 0.01);
      group.add(receiver, topKnob);

      for (let r = 0; r < 5; r++) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.006, 0.16), steelMat);
        rib.position.set(0, 0.004 + r * 0.008, -0.02);
        group.add(rib);
      }

      const forend = new THREE.Mesh(createBeveledBlockGeo(0.046, 0.044, 0.115, 0.004), polymerMat);
      forend.position.set(0, -0.012, -0.1);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.012, 0.145, 14), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.02, -0.195);
      const barrelNut = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.028, 12), steelMat);
      barrelNut.rotation.x = Math.PI / 2;
      barrelNut.position.set(0, 0.02, -0.155);
      group.add(forend, barrel, barrelNut);

      // Central Pistol Grip housing vertical 32-round Stick Magazine
      const grip = new THREE.Mesh(createBeveledBlockGeo(0.036, 0.11, 0.048, 0.003), polymerMat);
      grip.position.set(0, -0.062, 0.02);
      const stickMag = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.14, 0.036, 0.002), steelMat);
      stickMag.position.set(0, -0.135, 0.02);
      group.add(grip, stickMag);
      createTriggerGuardAndTrigger(group, 0, -0.028, -0.012, polymerMat, brushedSteelMat);

      // Folding Metal Buttstock
      const stockArm = new THREE.Mesh(createBeveledBlockGeo(0.028, 0.022, 0.21, 0.003), steelMat);
      stockArm.position.set(0, 0.014, 0.21);
      const stockPlate = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.095, 0.022, 0.003), steelMat);
      stockPlate.position.set(0, -0.018, 0.315);
      group.add(stockArm, stockPlate);

      if (!attachments.optic) {
        const fEar = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.014), steelMat);
        fEar.position.set(0, 0.055, -0.13);
        const rEar = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.016, 0.016), steelMat);
        rEar.position.set(0, 0.055, 0.09);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 8, 8), new THREE.MeshBasicMaterial({ color: '#4ade80' }));
        dot.position.set(0, 0.062, -0.13);
        group.add(fEar, rEar, dot);
      }
      addPicatinnyRail(group, 0, 0.048, 0.09, 0.12, steelMat);
      muzzleAnchor.position.set(0, 0.02, -0.27);
    } else if (isG36) {
      // HK G36C Comando (Image 1 row 2 col 2: Carry Handle Rail + Skeleton Stock + Smoked Translucent Mag)
      const upper = new THREE.Mesh(createBeveledBlockGeo(0.056, 0.052, 0.32, 0.004), primaryMat);
      upper.position.set(0, 0.02, 0.02);
      const lower = new THREE.Mesh(createBeveledBlockGeo(0.048, 0.034, 0.26, 0.003), polymerMat);
      lower.position.set(0, -0.016, 0.045);
      group.add(upper, lower);

      // Iconic Raised Carry-Handle Optic Bridge
      const bridgeTop = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.016, 0.28, 0.003), primaryMat);
      bridgeTop.position.set(0, 0.072, -0.01);
      const pillarF = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.03, 0.036, 0.002), primaryMat);
      pillarF.position.set(0, 0.055, -0.125);
      const pillarR = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.03, 0.04, 0.002), primaryMat);
      pillarR.position.set(0, 0.055, 0.105);
      group.add(bridgeTop, pillarF, pillarR);

      // Perforated Skeleton Folding Buttstock
      const sTop = new THREE.Mesh(createBeveledBlockGeo(0.034, 0.022, 0.21, 0.003), polymerMat);
      sTop.position.set(0, 0.012, 0.285);
      const sBot = new THREE.Mesh(createBeveledBlockGeo(0.028, 0.018, 0.195, 0.003), polymerMat);
      sBot.position.set(0, -0.032, 0.295);
      sBot.rotation.x = -0.2;
      const sMid = new THREE.Mesh(createBeveledBlockGeo(0.024, 0.046, 0.018, 0.002), polymerMat);
      sMid.position.set(0, -0.01, 0.305);
      const sButt = new THREE.Mesh(createBeveledBlockGeo(0.038, 0.092, 0.024, 0.003), rubberMat);
      sButt.position.set(0, -0.014, 0.395);
      group.add(sTop, sBot, sMid, sButt);

      // Smoked Translucent 30-rd Mag with visible Brass Rounds
      const g36Mag = new THREE.Mesh(createCurvedMagGeo(0.03, 0.175, 0.064, 0.024), smokedPolyMat);
      g36Mag.position.set(0, -0.096, -0.042);
      group.add(g36Mag);
      for (let b = 0; b < 7; b++) {
        const brassRnd = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.042, 6), brassMat);
        brassRnd.rotation.x = Math.PI / 2;
        brassRnd.position.set(0, -0.045 - b * 0.018, -0.042 + b * 0.003);
        group.add(brassRnd);
      }

      // Ventilated Polymer Handguard + Short Commando Barrel + Flash Hider
      const handguard = new THREE.Mesh(createBeveledBlockGeo(0.052, 0.058, 0.185, 0.004), polymerMat);
      handguard.position.set(0, 0.014, -0.22);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.15, 14), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.018, -0.34);
      const flash = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.013, 0.045, 10), steelMat);
      flash.rotation.x = Math.PI / 2;
      flash.position.set(0, 0.018, -0.42);
      const grip = new THREE.Mesh(createErgonomicGripGeo(0.034, 0.104, 0.046), polymerMat);
      grip.position.set(0, -0.064, 0.125);
      grip.rotation.x = 0.26;
      group.add(handguard, barrel, flash, grip);
      for (let v = 0; v < 3; v++) {
        const vent = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.014, 0.022), steelMat);
        vent.position.set(0, 0.016, -0.17 - v * 0.042);
        group.add(vent);
      }
      createTriggerGuardAndTrigger(group, 0, -0.034, 0.088, polymerMat, brushedSteelMat);
      addPicatinnyRail(group, 0, 0.082, 0.12, 0.26, steelMat);
      if (!attachments.optic) {
        const fPost = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.016, 0.012), steelMat);
        fPost.position.set(0, 0.094, -0.12);
        const rPost = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.014, 0.012), steelMat);
        rPost.position.set(0, 0.094, 0.11);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 8, 8), new THREE.MeshBasicMaterial({ color: '#4ade80' }));
        dot.position.set(0, 0.1, -0.12);
        group.add(fPost, rPost, dot);
      }
      muzzleAnchor.position.set(0, 0.018, -0.445);
    } else {
      // M4A1 Tactical, AK-47 Kalashnikov (Laminated Wood + Steel), G3A3/FAL, SCAR-H, MP5A3, UMP-45
      const bodyLen = isSmg ? 0.28 : isG3Fal ? 0.34 : 0.36;
      const barrelLen = isUmp ? 0.15 : isSmg ? 0.165 : isG3Fal ? 0.39 : 0.34;
      const akWoodMat = isAk && isDefaultSkin ? woodMat : polymerMat;

      const upper = new THREE.Mesh(
        createBeveledBlockGeo(isG3Fal ? 0.048 : 0.056, 0.044, bodyLen, 0.004),
        isAk && isDefaultSkin ? steelMat : primaryMat
      );
      upper.position.set(0, 0.024, 0.04);
      const lower = new THREE.Mesh(
        createBeveledBlockGeo(isG3Fal ? 0.044 : 0.05, 0.034, bodyLen * 0.85, 0.003),
        isAk && isDefaultSkin ? steelMat : isScar ? primaryMat : steelMat
      );
      lower.position.set(0, -0.012, 0.055);

      const boltPort = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.018, 0.068), brushedSteelMat);
      boltPort.position.set(0.027, 0.024, 0.01);
      const chargingHandle = new THREE.Mesh(createBeveledBlockGeo(0.022, 0.01, 0.022, 0.002), steelMat);
      chargingHandle.position.set(isAk ? 0.034 : -0.024, 0.026, isSmg || isG3Fal ? -0.14 : 0.18);
      const selector = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.01, 0.024), steelMat);
      selector.position.set(-0.028, -0.008, 0.12);
      group.add(upper, lower, boltPort, chargingHandle, selector);

      const hgLen = isUmp ? 0.17 : isSmg ? 0.16 : isG3Fal ? 0.28 : 0.245;
      const hgZ = -bodyLen * 0.5 - (isSmg ? 0.045 : isG3Fal ? 0.11 : 0.082);
      const handguard = new THREE.Mesh(
        createBeveledBlockGeo(isG3Fal ? 0.044 : 0.052, isG3Fal ? 0.046 : 0.056, hgLen, 0.004),
        isAk ? akWoodMat : polymerMat
      );
      handguard.position.set(0, 0.016, hgZ);
      group.add(handguard);

      if (isAk) {
        const akUpperWood = new THREE.Mesh(createBeveledBlockGeo(0.042, 0.026, 0.18, 0.003), akWoodMat);
        akUpperWood.position.set(0, 0.044, hgZ + 0.02);
        group.add(akUpperWood);
      } else {
        for (let v = 0; v < 4; v++) {
          const slot = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.012, 0.022), steelMat);
          slot.position.set(0, 0.018, hgZ + 0.055 - v * 0.04);
          group.add(slot);
        }
      }

      if (isSmg && !isUmp) {
        const cockTube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.2, 14), steelMat);
        cockTube.rotation.x = Math.PI / 2;
        cockTube.position.set(0, 0.042, -0.17);
        group.add(cockTube);
      }

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.0135, barrelLen, 16), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.02, -bodyLen * 0.5 - barrelLen * 0.5 - 0.02);
      const gasBlock = new THREE.Mesh(createBeveledBlockGeo(0.028, 0.044, 0.026, 0.002), steelMat);
      gasBlock.position.set(0, 0.028, -bodyLen * 0.5 - barrelLen * 0.56);
      const flashHider = new THREE.Mesh(
        new THREE.CylinderGeometry(0.016, 0.014, isAk ? 0.036 : 0.048, 12),
        steelMat
      );
      flashHider.rotation.x = Math.PI / 2;
      flashHider.position.set(0, 0.02, -bodyLen * 0.5 - barrelLen - 0.02);
      if (isAk) flashHider.rotation.x = Math.PI / 2 - 0.14; // classic AK slant brake
      group.add(barrel, gasBlock, flashHider);

      if (!attachments.optic) {
        const fSight = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.019, 0.016), steelMat);
        fSight.position.set(0, 0.056, -bodyLen * 0.5 - (isSmg ? 0.08 : 0.19));
        const fDot = new THREE.Mesh(
          new THREE.SphereGeometry(0.0021, 8, 8),
          new THREE.MeshBasicMaterial({ color: '#4ade80' })
        );
        fDot.position.set(0, 0.064, -bodyLen * 0.5 - (isSmg ? 0.08 : 0.19));

        const rLeft = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.017, 0.016), steelMat);
        rLeft.position.set(-0.01, 0.058, 0.14);
        const rRight = rLeft.clone();
        rRight.position.x = 0.01;
        group.add(fSight, fDot, rLeft, rRight);
      }

      const stockLen = isUmp ? 0.19 : isSmg ? 0.155 : isG3Fal ? 0.22 : 0.2;
      const stockZ = bodyLen * 0.5 + stockLen * 0.5 - 0.01;
      if (isUmp) {
        // HK UMP-45 triangular folding skeleton stock
        const uTop = new THREE.Mesh(createBeveledBlockGeo(0.032, 0.022, stockLen, 0.003), polymerMat);
        uTop.position.set(0, 0.012, stockZ);
        const uBot = new THREE.Mesh(createBeveledBlockGeo(0.028, 0.018, stockLen * 0.92, 0.003), polymerMat);
        uBot.position.set(0, -0.028, stockZ + 0.005);
        uBot.rotation.x = -0.18;
        const uButt = new THREE.Mesh(createBeveledBlockGeo(0.036, 0.088, 0.022, 0.003), rubberMat);
        uButt.position.set(0, -0.012, stockZ + stockLen * 0.5);
        group.add(uTop, uBot, uButt);
      } else if (isSmg) {
        for (const side of [-1, 1]) {
          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, stockLen, 8), steelMat);
          rod.rotation.x = Math.PI / 2;
          rod.position.set(side * 0.02, 0.008, stockZ);
          group.add(rod);
        }
        const butt = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.082, 0.026, 0.003), rubberMat);
        butt.position.set(0, -0.008, stockZ + stockLen * 0.5);
        group.add(butt);
      } else {
        const stock = new THREE.Mesh(
          createBeveledBlockGeo(0.042, 0.082, stockLen, 0.005),
          isAk ? akWoodMat : polymerMat
        );
        stock.position.set(0, -0.006, stockZ);
        if (isAk) stock.rotation.x = 0.07;
        const butt = new THREE.Mesh(createBeveledBlockGeo(0.044, 0.09, 0.02, 0.003), rubberMat);
        butt.position.set(0, -0.012, stockZ + stockLen * 0.5);
        group.add(stock, butt);
      }

      if (isAk || (isSmg && !isUmp)) {
        const mag = new THREE.Mesh(
          createCurvedMagGeo(0.027, isSmg ? 0.155 : 0.185, isSmg ? 0.036 : 0.064, isAk ? 0.058 : 0.028),
          steelMat
        );
        mag.position.set(0, -0.096, -0.035);
        group.add(mag);
      } else if (isUmp) {
        // Long straight vertical .45 ACP UMP-45 Stick Magazine
        const mag = new THREE.Mesh(createBeveledBlockGeo(0.028, 0.195, 0.044, 0.0025), polymerMat);
        mag.position.set(0, -0.108, -0.045);
        mag.rotation.x = -0.08;
        group.add(mag);
      } else {
        const mag = new THREE.Mesh(
          createBeveledBlockGeo(0.029, isG3Fal ? 0.145 : 0.165, isG3Fal ? 0.074 : 0.068, 0.003),
          isG3Fal ? steelMat : accentMat
        );
        mag.position.set(0, -0.088, -0.04);
        mag.rotation.x = isG3Fal ? -0.03 : -0.12;
        const magFloor = new THREE.Mesh(createBeveledBlockGeo(0.032, 0.012, 0.074, 0.002), rubberMat);
        magFloor.position.set(0, isG3Fal ? -0.16 : -0.172, -0.032);
        magFloor.rotation.x = isG3Fal ? -0.03 : -0.12;
        group.add(mag, magFloor);
      }

      const grip = new THREE.Mesh(
        createErgonomicGripGeo(0.034, 0.106, 0.046),
        isAk ? akWoodMat : polymerMat
      );
      grip.position.set(0, -0.066, 0.13);
      grip.rotation.x = 0.26;
      group.add(grip);
      createTriggerGuardAndTrigger(group, 0, -0.034, 0.092, polymerMat, brushedSteelMat);

      addPicatinnyRail(group, 0, 0.048, 0.18, bodyLen * 0.92, steelMat);
      muzzleAnchor.position.set(0, 0.02, -bodyLen * 0.5 - barrelLen - 0.045);
    }
  }

  // Dynamic Attachments (Open-Tube Aimpoint Red Dot, Trijicon ACOG 4x, SureFire Suppressor, BCM Grip)
  if (!def.isMelee && attachments.optic && def.category !== 'snipers' && def.id !== 'barrett_m82') {
    const opticRimMat = new THREE.MeshStandardMaterial({
      color: '#181a1f',
      metalness: 0.85,
      roughness: 0.28,
      side: THREE.DoubleSide,
    });
    const clearOpticGlass = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const isHighRail =
      def.category === 'metralhadoras' || def.id === 'm32_granadas' || def.id === 'g36c_comando';
    if (attachments.optic === 'mira_reddot') {
      const baseY = isHighRail ? 0.078 : 0.062;
      const centerY = baseY + 0.026;
      const riser = new THREE.Mesh(createBeveledBlockGeo(0.026, 0.017, 0.048, 0.002), steelMat);
      riser.position.set(0, baseY, -0.02);
      const tube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0185, 0.0185, 0.058, 22, 1, true),
        opticRimMat
      );
      tube.rotation.x = Math.PI / 2;
      tube.position.set(0, centerY, -0.02);
      const capSide = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.014, 10), accentMat);
      capSide.rotation.z = Math.PI / 2;
      capSide.position.set(0.02, centerY, -0.02);
      const glass = new THREE.Mesh(new THREE.CircleGeometry(0.017, 18), clearOpticGlass);
      glass.position.set(0, centerY, -0.02);
      const redDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.0017, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      redDot.position.set(0, centerY, -0.02);
      group.add(riser, tube, capSide, glass, redDot);
    } else if (attachments.optic === 'mira_acog') {
      const baseY = isHighRail ? 0.078 : 0.062;
      const centerY = baseY + 0.025;
      const base = new THREE.Mesh(createBeveledBlockGeo(0.028, 0.017, 0.084, 0.002), steelMat);
      base.position.set(0, baseY, -0.01);
      const scope = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0185, 0.022, 0.14, 20, 1, true),
        opticRimMat
      );
      scope.rotation.x = Math.PI / 2;
      scope.position.set(0, centerY, -0.01);
      const fiberTube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, 0.065, 8),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      fiberTube.rotation.x = Math.PI / 2;
      fiberTube.position.set(0, centerY + 0.021, -0.02);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.017, 16), clearOpticGlass);
      lens.position.set(0, centerY, -0.078);
      group.add(base, scope, fiberTube, lens);
    }
  }

  if (!def.isMelee && attachments.muzzle && !def.isRocket && def.id !== 'balestra_tat' && def.id !== 'cano_duplo') {
    if (attachments.muzzle === 'silenciador_tat') {
      const suppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.19, 18), steelMat);
      suppressor.rotation.x = Math.PI / 2;
      suppressor.position.copy(muzzleAnchor.position).add(new THREE.Vector3(0, 0, -0.078));
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.025, 16), brushedSteelMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.copy(muzzleAnchor.position).add(new THREE.Vector3(0, 0, -0.002));
      group.add(suppressor, collar);
      muzzleAnchor.position.z -= 0.175;
    } else if (attachments.muzzle === 'compensador_pro') {
      const comp = new THREE.Mesh(createBeveledBlockGeo(0.032, 0.032, 0.064, 0.003), brushedSteelMat);
      comp.position.copy(muzzleAnchor.position).add(new THREE.Vector3(0, 0, -0.025));
      group.add(comp);
      muzzleAnchor.position.z -= 0.055;
    }
  }

  if (!def.isMelee && attachments.grip && def.category !== 'pistolas' && def.id !== 'rpg7_foguete' && def.id !== 'balestra_tat') {
    const fg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.088, 12), polymerMat);
    fg.position.set(0, -0.048, -0.22);
    fg.rotation.x = -0.18;
    group.add(fg);
  }

  if (
    !def.isMelee &&
    attachments.magazine &&
    def.category !== 'pistolas' &&
    !def.isExplosive &&
    def.id !== 'balestra_tat' &&
    def.id !== 'cano_duplo'
  ) {
    const ext = new THREE.Mesh(createBeveledBlockGeo(0.031, 0.046, 0.062, 0.003), polymerMat);
    ext.position.set(0, -0.165, def.id === 'uzi_pro' ? 0.02 : -0.05);
    group.add(ext);
  }

  // First-person realistic tactical combat sleeves (urban SWAT camo) & full black tactical gloves
  if (includeHands) {
    const sleeveTex = getProceduralTexture('camo_urban_swat', maxAnisotropy, 2, 2);
    const sleeveNorm = getProceduralNormalMap('fabric_ripstop', maxAnisotropy, 2, 2, 1.8);
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sleeveTex,
      normalMap: sleeveNorm,
      roughness: 0.84,
      metalness: 0.06,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: '#16181c',
      map: gripTex,
      normalMap: gripNorm,
      roughness: 0.72,
      metalness: 0.14,
    });
    const knuckleMat = new THREE.MeshStandardMaterial({
      color: '#0f1115',
      roughness: 0.38,
      metalness: 0.5,
    });

    const addFingerCluster = (
      parent: THREE.Group,
      baseX: number,
      baseY: number,
      baseZ: number,
      curlDir: number
    ) => {
      for (let f = 0; f < 4; f++) {
        const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0062, 0.026, 4, 8), gloveMat);
        finger.position.set(baseX, baseY - f * 0.011, baseZ + 0.005);
        finger.rotation.z = curlDir * 1.1;
        finger.rotation.x = 0.25;
        parent.add(finger);
      }
    };

    if (def.category === 'facas') {
      const isKar = def.id === 'faca_karambit';
      const kHandGrp = new THREE.Group();
      kHandGrp.position.set(0.006, isKar ? -0.052 : -0.058, isKar ? 0.018 : -0.004);
      kHandGrp.rotation.set(isKar ? -0.34 : -0.68, -0.12, 0.08);

      const kPalm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.064, 0.056), gloveMat);
      const kKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.016, 0.034), knuckleMat);
      kKnuckle.position.set(0.008, 0.014, -0.016);
      const kThumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.028, 4, 8), gloveMat);
      kThumb.position.set(-0.02, 0.022, -0.006);
      kThumb.rotation.z = 0.5;
      kThumb.rotation.x = 0.5;
      kHandGrp.add(kPalm, kKnuckle, kThumb);
      addFingerCluster(kHandGrp, -0.016, 0.004, -0.018, -1);

      const kWrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.029, 0.065, 6, 12), gloveMat);
      kWrist.rotation.x = Math.PI * 0.42;
      kWrist.rotation.z = -0.22;
      kWrist.position.set(0.032, -0.095, 0.068);
      const kCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.036, 0.032, 12), sleeveMat);
      kCuff.rotation.x = Math.PI * 0.42;
      kCuff.rotation.z = -0.22;
      kCuff.position.set(0.048, -0.115, 0.102);
      const kArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.16, 6, 12), sleeveMat);
      kArm.rotation.x = Math.PI * 0.42;
      kArm.rotation.z = -0.22;
      kArm.position.set(0.072, -0.145, 0.15);
      group.add(kHandGrp, kWrist, kCuff, kArm);
    } else {
      const rHandZ = def.id === 'uzi_pro' ? 0.02 : def.id === 'rpg7_foguete' ? -0.1 : 0.125;
      const rHandY = def.id === 'rpg7_foguete' ? -0.048 : -0.058;

      // Right trigger hand (full black tactical glove + cuff + urban-camo jacket sleeve)
      const rHandGrp = new THREE.Group();
      rHandGrp.position.set(0.008, rHandY, rHandZ);
      const rPalm = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.062, 0.068), gloveMat);
      rPalm.rotation.x = 0.24;
      const rKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.014, 0.036), knuckleMat);
      rKnuckle.position.set(0.008, 0.015, -0.018);
      const rThumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.028, 4, 8), gloveMat);
      rThumb.position.set(-0.022, 0.02, -0.01);
      rThumb.rotation.z = 0.55;
      rThumb.rotation.x = 0.6;
      const rTriggerFinger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0058, 0.034, 4, 8), gloveMat);
      rTriggerFinger.position.set(0.016, 0.024, -0.048);
      rTriggerFinger.rotation.x = Math.PI * 0.48;
      rHandGrp.add(rPalm, rKnuckle, rThumb, rTriggerFinger);
      addFingerCluster(rHandGrp, -0.016, -0.002, -0.022, -1);

      const rWrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.06, 6, 12), gloveMat);
      rWrist.rotation.x = Math.PI * 0.44;
      rWrist.rotation.z = -0.18;
      rWrist.position.set(0.035, rHandY - 0.032, rHandZ + 0.055);
      const rCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.037, 0.032, 12), sleeveMat);
      rCuff.rotation.x = Math.PI * 0.44;
      rCuff.rotation.z = -0.2;
      rCuff.position.set(0.05, rHandY - 0.047, rHandZ + 0.085);
      const rArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.041, 0.16, 6, 12), sleeveMat);
      rArm.rotation.x = Math.PI * 0.44;
      rArm.rotation.z = -0.2;
      rArm.position.set(0.072, rHandY - 0.07, rHandZ + 0.13);
      group.add(rHandGrp, rWrist, rCuff, rArm);

      // Left support hand & urban-camo forearm
      if (def.category === 'pistolas') {
      const lHandGrp = new THREE.Group();
      lHandGrp.position.set(-0.018, -0.064, 0.095);
      lHandGrp.rotation.y = 0.32;
      const lPalm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.056, 0.064), gloveMat);
      const lKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.012, 0.034), knuckleMat);
      lKnuckle.position.set(-0.008, 0.014, -0.015);
      lHandGrp.add(lPalm, lKnuckle);
      addFingerCluster(lHandGrp, 0.014, -0.002, -0.022, 1);

      const lWrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.029, 0.06, 6, 12), gloveMat);
      lWrist.rotation.x = Math.PI * 0.44;
      lWrist.rotation.z = 0.36;
      lWrist.position.set(-0.065, -0.105, 0.155);
      const lArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.15, 6, 12), sleeveMat);
      lArm.rotation.x = Math.PI * 0.44;
      lArm.rotation.z = 0.38;
      lArm.position.set(-0.118, -0.142, 0.225);
      group.add(lHandGrp, lWrist, lArm);
    } else {
      const supportZ =
        def.id === 'uzi_pro'
          ? -0.11
          : def.id === 'rpg7_foguete'
            ? 0.06
            : def.id === 'balestra_tat'
              ? -0.175
              : def.category === 'snipers' || def.id === 'barrett_m82'
                ? -0.22
                : -0.19;
      const supportY = def.id === 'rpg7_foguete' ? -0.045 : def.id === 'balestra_tat' ? -0.032 : -0.018;
      const lHandGrp = new THREE.Group();
      lHandGrp.position.set(-0.014, supportY, supportZ);
      const lPalm = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.042, 0.072), gloveMat);
      const lKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.014, 0.038), knuckleMat);
      lKnuckle.position.set(-0.012, 0.01, -0.008);
      const lThumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.03, 4, 8), gloveMat);
      lThumb.position.set(-0.024, 0.026, -0.01);
      lThumb.rotation.x = Math.PI * 0.4;
      lHandGrp.add(lPalm, lKnuckle, lThumb);
      addFingerCluster(lHandGrp, 0.018, 0.008, -0.014, 1);

      const lWrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.075, 6, 12), gloveMat);
      lWrist.rotation.x = Math.PI * 0.4;
      lWrist.rotation.z = 0.55;
      lWrist.position.set(-0.072, supportY - 0.052, supportZ + 0.085);

      const lCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.037, 0.032, 12), sleeveMat);
      lCuff.rotation.x = Math.PI * 0.4;
      lCuff.rotation.z = 0.55;
      lCuff.position.set(-0.095, supportY - 0.07, supportZ + 0.115);

      const lArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.041, 0.19, 6, 12), sleeveMat);
      lArm.rotation.x = Math.PI * 0.4;
      lArm.rotation.z = 0.55;
      lArm.position.set(-0.15, supportY - 0.114, supportZ + 0.175);
      group.add(lHandGrp, lWrist, lCuff, lArm);
      }
    }
  }

  group.add(muzzleAnchor);

  if (!includeHands) {
    mergeStaticGroupByMaterial(group);
    if (!config) {
      const cachedParts: CachedWeaponPart[] = [];
      for (const child of group.children) {
        if (child instanceof THREE.Mesh) {
          const m = Array.isArray(child.material) ? child.material[0] : child.material;
          if (m) {
            cachedParts.push({ geo: child.geometry, mat: m });
          }
          child.castShadow = false;
          child.receiveShadow = false;
        }
      }
      thirdPersonWeaponCache.set(weaponId, cachedParts);
    }
  } else {
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = false;
        child.receiveShadow = true;
      }
    });
  }

  return group;
}

export interface OperatorParts {
  root: THREE.Group;
  torso: THREE.Group;
  headGroup: THREE.Group;
  rightArm: THREE.Group;
  leftArm: THREE.Group;
  rightLeg: THREE.Group;
  leftLeg: THREE.Group;
  weaponMount: THREE.Group;
}

export function buildOperatorModel(
  customization: OperatorCustomization,
  weaponId: string,
  weaponConfig?: WeaponLoadoutConfig,
  maxAnisotropy = 4,
  overridePalette?: { armorHex: string; visorHex: string }
): OperatorParts {
  const charItem = COSMETICS.find((c) => c.id === customization.characterId) ?? COSMETICS[0];
  const outfitItem = COSMETICS.find((c) => c.id === customization.outfitId) ?? COSMETICS[3];
  const helmItem = COSMETICS.find((c) => c.id === customization.helmetId) ?? COSMETICS[7];
  const gearItem = COSMETICS.find((c) => c.id === customization.gearId) ?? COSMETICS[10];
  const camoItem = COSMETICS.find((c) => c.id === customization.camoId) ?? COSMETICS[13];

  const primaryClothHex = overridePalette ? overridePalette.armorHex : outfitItem.primaryColor;
  const secondaryClothHex = overridePalette ? overridePalette.armorHex : outfitItem.secondaryColor;
  const gearHex = overridePalette ? '#16181c' : gearItem.id === 'gear_leve' ? '#17191e' : gearItem.primaryColor;
  const helmHex = overridePalette ? '#1a1d24' : helmItem.primaryColor;
  const visorHex = overridePalette ? overridePalette.visorHex : helmItem.accentColor;

  const isDefaultUrbanSwat =
    !overridePalette && camoItem.id === 'camo_padrao' && outfitItem.id === 'outfit_padrao';
  const useCustomCamo = !overridePalette && camoItem.id !== 'camo_padrao';

  const fabricTex = isDefaultUrbanSwat
    ? getProceduralTexture('camo_urban_swat', maxAnisotropy, 2, 2)
    : useCustomCamo
      ? getProceduralTexture(
          camoItem.id === 'camo_deserto'
            ? 'camo_digital'
            : camoItem.id === 'camo_floresta'
              ? 'camo_tiger'
              : 'camo_carbon',
          maxAnisotropy,
          2,
          2,
          camoItem.primaryColor,
          camoItem.secondaryColor
        )
      : overridePalette
        ? getProceduralTexture('camo_urban_swat', maxAnisotropy, 2, 2, primaryClothHex, '#11161d')
        : getProceduralTexture('fabric_ripstop', maxAnisotropy, 2, 2, primaryClothHex);

  const isLowCostBot = Boolean(overridePalette);
  const fabricNorm = isLowCostBot ? undefined : getProceduralNormalMap('fabric_ripstop', maxAnisotropy, 2, 2, 2.1);
  const kevlarTex = getProceduralTexture('kevlar_weave', maxAnisotropy, 2, 2, gearHex);
  const kevlarNorm = isLowCostBot ? undefined : getProceduralNormalMap('kevlar_weave', maxAnisotropy, 2, 2, 2.2);

  const outfitKey = isDefaultUrbanSwat
    ? 'op_outfit_swat'
    : useCustomCamo
      ? `op_outfit_camo_${camoItem.id}`
      : `op_outfit_${primaryClothHex}_${isLowCostBot ? 'bot' : 'hi'}`;
  const outfitMat = getCachedStandardMat(outfitKey, () =>
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: fabricTex,
      normalMap: fabricNorm,
      roughness: 0.84,
      metalness: 0.05,
    })
  );

  const pantsKey =
    isDefaultUrbanSwat || useCustomCamo || overridePalette
      ? outfitKey
      : `op_pants_${secondaryClothHex}`;
  const pantsMat =
    pantsKey === outfitKey
      ? outfitMat
      : getCachedStandardMat(pantsKey, () =>
          new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: getProceduralTexture('fabric_ripstop', maxAnisotropy, 2, 2, secondaryClothHex),
            normalMap: fabricNorm,
            roughness: 0.86,
            metalness: 0.04,
          })
        );

  const vestMat = getCachedStandardMat(`op_vest_${gearHex}_${isLowCostBot ? 'bot' : 'hi'}`, () =>
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: kevlarTex,
      normalMap: kevlarNorm,
      roughness: 0.62,
      metalness: 0.2,
    })
  );

  const balaclavaMat = getCachedStandardMat(`op_balaclava_${isLowCostBot ? 'bot' : 'hi'}`, () =>
    new THREE.MeshStandardMaterial({
      color: '#14171c',
      map: getProceduralTexture('fabric_ripstop', maxAnisotropy, 2, 2, '#15181e'),
      normalMap: fabricNorm,
      roughness: 0.9,
      metalness: 0.04,
    })
  );

  const helmMat = getCachedStandardMat(`op_helm_${helmHex}`, () =>
    new THREE.MeshStandardMaterial({
      color: helmHex,
      roughness: 0.42,
      metalness: 0.26,
    })
  );

  const isCyberHelm = helmItem.id === 'helm_cyber';
  const visorMat = getCachedStandardMat(`op_visor_${visorHex}_${isCyberHelm ? 1 : 0}`, () =>
    new THREE.MeshStandardMaterial({
      color: visorHex,
      emissive: new THREE.Color(visorHex),
      emissiveIntensity: isCyberHelm ? 0.65 : 0.2,
      roughness: 0.1,
      metalness: isCyberHelm ? 0.8 : 0.35,
      transparent: !isCyberHelm,
      opacity: isCyberHelm ? 1.0 : 0.68,
      side: THREE.DoubleSide,
    })
  );

  const skinTone = charItem.id === 'char_colosso' ? '#a16e52' : '#c99374';
  const skinMat = getCachedStandardMat(`op_skin_${skinTone}`, () =>
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getProceduralTexture('skin_human', maxAnisotropy, 1, 1, skinTone),
      roughness: 0.6,
      metalness: 0.03,
    })
  );

  const bootMat = getCachedStandardMat('op_boot', () =>
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: getProceduralTexture('leather_boot', maxAnisotropy, 1, 1, '#14161a'),
      roughness: 0.66,
      metalness: 0.18,
    })
  );

  const metalGearMat = getCachedStandardMat('op_metal_gear', () =>
    new THREE.MeshStandardMaterial({
      color: '#1b1f26',
      roughness: 0.32,
      metalness: 0.84,
    })
  );

  const silverMetalMat = getCachedStandardMat('op_silver', () =>
    new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.24,
      metalness: 0.92,
    })
  );

  const shellRedMat = getCachedStandardMat('op_shell_red', () =>
    new THREE.MeshStandardMaterial({
      color: '#dc2626',
      roughness: 0.38,
      metalness: 0.15,
    })
  );

  const brassMat = getCachedStandardMat('op_brass', () =>
    new THREE.MeshStandardMaterial({
      color: '#d4a024',
      roughness: 0.24,
      metalness: 0.92,
    })
  );

  const canisterMat = getCachedStandardMat('op_canister', () =>
    new THREE.MeshStandardMaterial({
      color: '#3f4d3b',
      roughness: 0.48,
      metalness: 0.55,
    })
  );

  const patchHex = charItem.id === 'char_vanguarda' ? '#eab308' : charItem.accentColor;
  const patchYellowMat = getCachedStandardMat(`op_patch_${patchHex}`, () =>
    new THREE.MeshStandardMaterial({
      color: patchHex,
      roughness: 0.5,
      metalness: 0.15,
    })
  );

  const nvgLensMat = getCachedStandardMat('op_nvg_lens', () =>
    new THREE.MeshStandardMaterial({
      color: '#0ea5e9',
      emissive: new THREE.Color('#0284c7'),
      emissiveIntensity: 0.32,
      roughness: 0.08,
      metalness: 0.45,
    })
  );

  const scleraMat = getCachedStandardMat('op_eye_sclera', () =>
    new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.25 })
  );
  const irisMat = getCachedStandardMat('op_eye_iris', () =>
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.18 })
  );
  const pupilMat = getCachedStandardMat('op_eye_pupil', () =>
    new THREE.MeshStandardMaterial({ color: '#09090b', roughness: 0.1 })
  );

  const root = new THREE.Group();

  // 1. Loose Baggy Urban-Camo Cargo Pants, Thigh Straps, Drop Holster, Knife Sheath & Laced Boots
  const makeLeg = (side: -1 | 1) => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.145, 0.9, 0);

    // Baggy BDU thigh silhouette with cloth folds
    const thighProfile = [
      new THREE.Vector2(0.082, -0.44),
      new THREE.Vector2(0.098, -0.32),
      new THREE.Vector2(0.114, -0.18),
      new THREE.Vector2(0.118, -0.04),
      new THREE.Vector2(0.114, 0.02),
    ];
    const thigh = new THREE.Mesh(new THREE.LatheGeometry(thighProfile, 14), pantsMat);
    thigh.scale.set(0.98, 1, 1.06);
    leg.add(thigh);

    // Side cargo pocket
    const cargo = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.19, 0.14), pantsMat);
    cargo.position.set(side * 0.096, -0.24, 0.0);
    leg.add(cargo);

    // Dual tactical thigh-rig straps around upper leg
    for (const sy of [-0.14, -0.28]) {
      const legStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.114, 0.112, 0.026, 14), bootMat);
      legStrap.scale.set(1.0, 1, 1.08);
      legStrap.position.set(0, sy, 0);
      const strapBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.032, 0.036), metalGearMat);
      strapBuckle.position.set(side * 0.11, sy, 0.03);
      leg.add(legStrap, strapBuckle);
    }

    if (side === -1) {
      // Right hip/thigh (-X): Molded tactical drop-leg pistol holster
      const holsterPlate = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.24, 0.14), vestMat);
      holsterPlate.position.set(-0.115, -0.19, 0.0);
      const holsterBody = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.19, 0.105), bootMat);
      holsterBody.position.set(-0.132, -0.2, 0.01);
      holsterBody.rotation.z = -0.06;
      const holsterGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.065, 0.044), metalGearMat);
      holsterGrip.position.set(-0.132, -0.095, -0.015);
      holsterGrip.rotation.x = 0.25;
      leg.add(holsterPlate, holsterBody, holsterGrip);
    } else {
      // Left outer thigh: Angled tactical combat knife sheath & hilt + utility pouch
      const sheath = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.18, 0.048), bootMat);
      sheath.position.set(0.116, -0.15, 0.025);
      sheath.rotation.z = 0.28;
      sheath.rotation.x = 0.25;
      const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.015, 0.085, 8), metalGearMat);
      hilt.position.set(0.14, -0.05, 0.048);
      hilt.rotation.z = 0.28;
      hilt.rotation.x = 0.25;
      leg.add(sheath, hilt);
    }

    // Baggy knee + shin BDU trousers billowing over boot collar
    const calfProfile = [
      new THREE.Vector2(0.086, -0.74),
      new THREE.Vector2(0.098, -0.62),
      new THREE.Vector2(0.092, -0.49),
      new THREE.Vector2(0.086, -0.43),
    ];
    const shin = new THREE.Mesh(new THREE.LatheGeometry(calfProfile, 14), pantsMat);
    shin.scale.set(0.96, 1, 1.04);
    leg.add(shin);

    // Heavy Black Laced Tactical Combat Boot
    const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.065, 0.18, 14), bootMat);
    bootShaft.position.set(0, -0.77, 0.0);
    const bootVamp = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.125, 6, 12), bootMat);
    bootVamp.rotation.x = Math.PI * 0.5;
    bootVamp.scale.set(1.06, 1, 0.72);
    bootVamp.position.set(0, -0.845, 0.068);
    const laceTongue = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.12, 0.026), metalGearMat);
    laceTongue.position.set(0, -0.77, 0.058);
    laceTongue.rotation.x = -0.15;
    const bootSole = new THREE.Mesh(new THREE.BoxGeometry(0.136, 0.036, 0.265), metalGearMat);
    bootSole.position.set(0, -0.882, 0.058);
    leg.add(bootShaft, bootVamp, laceTongue, bootSole);
    mergeStaticGroupByMaterial(leg);

    return leg;
  };

  // Character's right = -X (-1), character's left = +X (+1) when facing +Z
  const rightLeg = makeLeg(-1);
  const leftLeg = makeLeg(1);
  root.add(leftLeg, rightLeg);

  // 2. Torso: Hooded Urban-Camo Tactical Jacket + Modular SWAT Vest + Red Shotgun Shells + Grommet Belt
  const torso = new THREE.Group();
  torso.position.set(0, 0.9, 0);
  root.add(torso);

  const torsoProfile = [
    new THREE.Vector2(0.185, 0.0),
    new THREE.Vector2(0.205, 0.09),
    new THREE.Vector2(0.195, 0.23),
    new THREE.Vector2(0.23, 0.43),
    new THREE.Vector2(0.242, 0.56),
    new THREE.Vector2(0.165, 0.64),
  ];
  const jacketBody = new THREE.Mesh(new THREE.LatheGeometry(torsoProfile, 18), outfitMat);
  jacketBody.scale.set(1.12, 1, 0.76);
  torso.add(jacketBody);

  // Rolled-down tactical jacket hood/collar around neck & upper back
  const hoodCollar = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.052, 10, 20, Math.PI * 1.35), outfitMat);
  hoodCollar.rotation.x = Math.PI * 0.52;
  hoodCollar.rotation.z = -Math.PI * 0.18;
  hoodCollar.position.set(0, 0.625, -0.025);
  const hoodFold = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 10), outfitMat);
  hoodFold.scale.set(1.2, 0.52, 0.82);
  hoodFold.position.set(0, 0.585, -0.145);
  torso.add(hoodCollar, hoodFold);

  // Modular Black SWAT Tactical Vest (Front & Back Shells + Shoulder Straps)
  const vestFront = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.44, 0.14), vestMat);
  vestFront.position.set(0, 0.37, 0.105);
  const vestBack = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.44, 0.13), vestMat);
  vestBack.position.set(0, 0.37, -0.105);
  const vestSides = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.34, 0.24), vestMat);
  vestSides.position.set(0, 0.31, 0);
  torso.add(vestFront, vestBack, vestSides);

  for (const s of [-1, 1]) {
    const shoulderStrap = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.072, 0.31), vestMat);
    shoulderStrap.position.set(s * 0.128, 0.602, 0);
    torso.add(shoulderStrap);
  }

  // Signature 5 Red Brass-Rimmed Shotgun Shells on Right Upper Chest Strap
  for (let sh = 0; sh < 5; sh++) {
    const sy = 0.545 - sh * 0.027;
    const shellBody = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.048, 8), shellRedMat);
    shellBody.rotation.z = Math.PI / 2;
    shellBody.position.set(-0.128, sy, 0.178);
    const shellBrass = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.014, 8), brassMat);
    shellBrass.rotation.z = Math.PI / 2;
    shellBrass.position.set(-0.155, sy, 0.178);
    torso.add(shellBody, shellBrass);
  }

  // Modular Front Vest Pouches (upper chest utility pockets + lower quad magazine pouches)
  for (let row = 0; row < 2; row++) {
    const py = row === 0 ? 0.39 : 0.23;
    const cols = row === 0 ? [-0.11, -0.02, 0.075] : [-0.13, -0.045, 0.045, 0.13];
    for (const px of cols) {
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.115, 0.048), vestMat);
      pouch.position.set(px, py, 0.188);
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.036, 0.052), metalGearMat);
      flap.position.set(px, py + 0.035, 0.19);
      torso.add(pouch, flap);
    }
  }

  // Grommeted Black Tactical Utility Belt + Silver Eyelets + Right-Hip Smoke/Flashbang Canister
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.222, 0.228, 0.068, 18), bootMat);
  belt.scale.set(1.1, 1, 0.78);
  belt.position.set(0, 0.085, 0);
  const cobraBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.056, 0.034), metalGearMat);
  cobraBuckle.position.set(0, 0.085, 0.178);
  torso.add(belt, cobraBuckle);

  // Silver belt grommet studs around front/sides
  for (let g = -5; g <= 5; g++) {
    if (Math.abs(g) <= 1) continue;
    const ang = (g / 6) * Math.PI * 0.72;
    const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), silverMetalMat);
    stud.rotation.x = Math.PI / 2;
    stud.position.set(Math.sin(ang) * 0.24, 0.085, Math.cos(ang) * 0.172);
    torso.add(stud);
  }

  // Right-Hip Smoke / Flashbang Canister + Belt Pouch
  const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.145, 10), canisterMat);
  canister.position.set(-0.245, 0.115, -0.02);
  canister.rotation.z = -0.12;
  const canisterCap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.032, 8), silverMetalMat);
  canisterCap.position.set(-0.252, 0.195, -0.02);
  const rearPouch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.075), vestMat);
  rearPouch.position.set(0.0, 0.075, -0.178);
  torso.add(canister, canisterCap, rearPouch);
  // Merge static torso parts before attaching articulated head, arms, and weapon
  mergeStaticGroupByMaterial(torso);

  // 3. Head: Black Balaclava, Realistic Exposed Eyes, Pro-Tec Helmet, Silver Strap Buckles & Flipped-Up NVG
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.64, 0);
  torso.add(headGroup);

  // Balaclava neck + full head ski-mask shell
  const neckMask = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.086, 0.14, 14), balaclavaMat);
  neckMask.position.set(0, 0.045, 0);
  const headMask = new THREE.Mesh(new THREE.SphereGeometry(0.118, 18, 16), balaclavaMat);
  headMask.scale.set(0.89, 1.07, 0.98);
  headMask.position.set(0, 0.175, -0.005);
  const jawMask = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.074, 0.095, 14), balaclavaMat);
  jawMask.scale.set(0.92, 1, 1.02);
  jawMask.position.set(0, 0.116, 0.018);
  const noseBridgeMask = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.056, 8), balaclavaMat);
  noseBridgeMask.rotation.x = Math.PI * 0.36;
  noseBridgeMask.position.set(0, 0.154, 0.106);
  headGroup.add(neckMask, headMask, jawMask, noseBridgeMask);

  // Exposed Eye-Slit Opening (realistic skin around eyes + sclera/iris/pupil)
  const eyeOpeningSkin = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.032, 0.036), skinMat);
  eyeOpeningSkin.position.set(0, 0.184, 0.086);
  headGroup.add(eyeOpeningSkin);
  for (const s of [-1, 1]) {
    const eyeball = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), scleraMat);
    eyeball.position.set(s * 0.033, 0.184, 0.096);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 8), irisMat);
    iris.position.set(s * 0.033, 0.184, 0.105);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0038, 8, 8), pupilMat);
    pupil.position.set(s * 0.033, 0.184, 0.11);
    headGroup.add(eyeball, iris, pupil);
  }

  // Matte Charcoal Pro-Tec / SWAT Tactical Helmet Shell + Vent Rivets
  const helmetShell = new THREE.Mesh(
    new THREE.SphereGeometry(0.136, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    helmMat
  );
  helmetShell.scale.set(0.95, 1.0, 1.04);
  helmetShell.position.set(0, 0.194, -0.01);
  const helmetRim = new THREE.Mesh(new THREE.TorusGeometry(0.131, 0.009, 8, 22), bootMat);
  helmetRim.rotation.x = Math.PI / 2;
  helmetRim.scale.set(0.95, 1.04, 1);
  helmetRim.position.set(0, 0.194, -0.01);
  headGroup.add(helmetShell, helmetRim);

  // Helmet side rivets & dual cheek retention straps with brushed-silver buckles
  for (const s of [-1, 1]) {
    const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 8), silverMetalMat);
    rivet.rotation.z = Math.PI / 2;
    rivet.position.set(s * 0.128, 0.215, 0.02);

    const cheekStrapA = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.095, 0.018), bootMat);
    cheekStrapA.position.set(s * 0.096, 0.145, 0.045);
    cheekStrapA.rotation.z = s * 0.14;
    cheekStrapA.rotation.x = 0.24;

    const cheekStrapB = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.095, 0.018), bootMat);
    cheekStrapB.position.set(s * 0.098, 0.145, -0.01);
    cheekStrapB.rotation.z = s * 0.14;
    cheekStrapB.rotation.x = -0.18;

    const buckleMetal = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.024, 0.024), silverMetalMat);
    buckleMetal.position.set(s * 0.1, 0.148, 0.035);

    headGroup.add(rivet, cheekStrapA, cheekStrapB, buckleMetal);
  }

  // Flipped-Up Monocular NVG Mount & Angled Tube (Signature Silhouette!)
  const nvgMount = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.036, 0.026), metalGearMat);
  nvgMount.position.set(0, 0.258, 0.125);
  const nvgArm = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.075), metalGearMat);
  nvgArm.position.set(0, 0.282, 0.148);
  nvgArm.rotation.x = -0.62;
  const nvgTube = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.023, 0.135, 12), metalGearMat);
  nvgTube.rotation.x = Math.PI * 0.26;
  nvgTube.position.set(0, 0.312, 0.165);
  const nvgLens = new THREE.Mesh(new THREE.CircleGeometry(0.019, 12), nvgLensMat);
  nvgLens.position.set(0, 0.36, 0.214);
  nvgLens.rotation.x = -0.75;
  headGroup.add(nvgMount, nvgArm, nvgTube, nvgLens);

  // Optional specialized visor/cyber gear when selected
  if (helmItem.id === 'helm_visor') {
    const goggleFrame = new THREE.Mesh(
      new THREE.CylinderGeometry(0.112, 0.112, 0.04, 18, 1, true, -0.78, 1.56),
      bootMat
    );
    goggleFrame.position.set(0, 0.184, 0.008);
    const goggleLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.109, 0.109, 0.034, 18, 1, true, -0.72, 1.44),
      visorMat
    );
    goggleLens.position.set(0, 0.184, 0.01);
    headGroup.add(goggleFrame, goggleLens);
  } else if (helmItem.id === 'helm_cyber') {
    const mask = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.085, 0.095, 14), metalGearMat);
    mask.position.set(0, 0.118, 0.025);
    const opticBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.114, 0.114, 0.034, 18, 1, true, -0.7, 1.4),
      visorMat
    );
    opticBar.position.set(0, 0.184, 0.012);
    headGroup.add(mask, opticBar);
  }
  mergeStaticGroupByMaterial(headGroup);

  // 4. Urban-Camo Tactical Sleeves, Yellow Shoulder Insignia Patch & Full Black Gloves in Combat Stance
  const buildArm = (side: -1 | 1) => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.275, 0.53, 0);

    const deltoid = new THREE.Mesh(new THREE.SphereGeometry(0.092, 12, 10), outfitMat);
    deltoid.scale.set(0.98, 1.12, 0.98);
    arm.add(deltoid);

    // Yellow tactical unit patch on the right upper arm (-1)
    if (side === -1) {
      const patchBorder = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.068, 0.064), bootMat);
      patchBorder.position.set(-0.082, -0.065, 0.0);
      const patchCrest = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.056, 0.052), patchYellowMat);
      patchCrest.position.set(-0.084, -0.065, 0.0);
      arm.add(patchBorder, patchCrest);
    }

    const isRightArm = side === -1;
    const bicep = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.185, 6, 10), outfitMat);
    bicep.position.set(isRightArm ? 0.015 : -0.02, -0.135, isRightArm ? 0.035 : 0.055);
    bicep.rotation.x = isRightArm ? -0.28 : -0.42;
    bicep.rotation.z = side * (isRightArm ? 0.1 : 0.14);

    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.21, 6, 10), outfitMat);
    fore.position.set(isRightArm ? 0.11 : -0.125, -0.205, isRightArm ? 0.17 : 0.24);
    fore.rotation.x = isRightArm ? -1.28 : -1.38;
    fore.rotation.z = side * (isRightArm ? 0.45 : 0.52);

    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.072, 0.092), bootMat);
    glove.position.set(isRightArm ? 0.21 : -0.235, -0.205, isRightArm ? 0.27 : 0.43);
    glove.rotation.y = isRightArm ? 0.28 : -0.45;
    const knuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.02, 0.042), metalGearMat);
    knuckleGuard.position.set(isRightArm ? 0.21 : -0.235, -0.19, isRightArm ? 0.285 : 0.445);
    knuckleGuard.rotation.y = isRightArm ? 0.28 : -0.45;

    arm.add(bicep, fore, glove, knuckleGuard);
    mergeStaticGroupByMaterial(arm);
    return arm;
  };

  // Character's right = -1, character's left = +1
  const rightArm = buildArm(-1);
  const leftArm = buildArm(1);
  torso.add(leftArm, rightArm);

  const weaponMount = new THREE.Group();
  weaponMount.position.set(-0.04, 0.34, 0.31);
  torso.add(weaponMount);

  const weaponMesh = buildWeaponModel(weaponId, weaponConfig, maxAnisotropy, false);
  weaponMesh.rotation.y = -Math.PI * 0.86;
  weaponMesh.scale.setScalar(0.95);
  weaponMount.add(weaponMesh);

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (!obj.geometry.boundingSphere) {
        obj.geometry.computeBoundingSphere();
      }
      const radius = obj.geometry.boundingSphere?.radius ?? 0.2;
      const majorPart = radius >= 0.15 && obj.parent !== weaponMesh;
      obj.castShadow = majorPart;
      obj.receiveShadow = majorPart;
    }
  });

  return {
    root,
    torso,
    headGroup,
    rightArm,
    leftArm,
    rightLeg,
    leftLeg,
    weaponMount,
  };
}
