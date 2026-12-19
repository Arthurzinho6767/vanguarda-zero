import * as THREE from 'three';
import { MAPS } from '../data/catalog';
import { MapId, MinimapBox } from '../types/game';
import { mergeStaticGroupByMaterial } from './models';
import { getProceduralNormalMap, getProceduralTexture } from './textures';

export interface BoxCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface BuiltMap {
  bounds: number;
  colliders: BoxCollider[];
  minimapBoxes: MinimapBox[];
  playerSpawn: THREE.Vector3;
  enemySpawns: THREE.Vector3[];
  patrolPoints: THREE.Vector3[];
  coverPoints: THREE.Vector3[];
  pickupSpots: Array<{ position: THREE.Vector3; type: 'health' | 'armor' | 'ammo' }>;
  trainingTargetsRoot?: THREE.Group;
  keyLight?: THREE.DirectionalLight;
  sunOffset?: THREE.Vector3;
  dispose: () => void;
}

export function buildMap(
  mapId: MapId,
  scene: THREE.Scene,
  maxAnisotropy: number,
  shadowsEnabled: boolean,
  isTrainingMode = false,
  boundsOverride?: number,
  shadowMapSize = 2048
): BuiltMap {
  const mapGroup = new THREE.Group();
  mapGroup.name = `map_${mapId}`;
  scene.add(mapGroup);

  const staticSceneryGroup = new THREE.Group();
  staticSceneryGroup.name = 'static_scenery_merged';
  mapGroup.add(staticSceneryGroup);

  const mapMeta = MAPS.find((m) => m.id === mapId) ?? MAPS[0];
  const colliders: BoxCollider[] = [];
  const minimapBoxes: MinimapBox[] = [];
  const bounds = boundsOverride ?? 46;

  // Lighting & Atmosphere per map
  const skyColor = new THREE.Color(mapMeta.skyHorizon);
  const topColor = new THREE.Color(mapMeta.skyTop);
  scene.background = skyColor;

  let fogDensity = 0.014;
  let sunColor = 0xfff1d6;
  let sunIntensity = 1.65;
  let sunPos = new THREE.Vector3(35, 55, 25);
  let hemiSky = 0x9ec5e8;
  let hemiGround = 0x4b433a;
  let hemiIntensity = 0.72;

  switch (mapId) {
    case 'cidade_abandonada':
      fogDensity = 0.017;
      sunColor = 0xffd2a6;
      sunIntensity = 1.45;
      sunPos.set(-30, 38, 35);
      hemiSky = 0x8ea1b2;
      hemiGround = 0x3b3a38;
      break;
    case 'base_militar':
      fogDensity = 0.01;
      sunColor = 0xfff8e7;
      sunIntensity = 1.85;
      sunPos.set(40, 62, 30);
      hemiSky = 0x87ceeb;
      hemiGround = 0x4e5245;
      break;
    case 'deserto':
      fogDensity = 0.014;
      sunColor = 0xffdf9e;
      sunIntensity = 2.05;
      sunPos.set(45, 52, -25);
      hemiSky = 0x7ec8e3;
      hemiGround = 0x966e43;
      break;
    case 'floresta':
      fogDensity = 0.018;
      sunColor = 0xdff5d5;
      sunIntensity = 1.45;
      sunPos.set(28, 48, 32);
      hemiSky = 0x6ea88c;
      hemiGround = 0x263822;
      break;
    case 'galpao_industrial':
      fogDensity = 0.016;
      sunColor = 0xffb36b;
      sunIntensity = 1.1;
      sunPos.set(0, 35, 0);
      hemiSky = 0x525866;
      hemiGround = 0x222226;
      hemiIntensity = 0.65;
      break;
    case 'cidade_moderna':
      fogDensity = 0.013;
      sunColor = 0x93c5fd;
      sunIntensity = 1.25;
      sunPos.set(-35, 48, -30);
      hemiSky = 0x3b82f6;
      hemiGround = 0x1e293b;
      hemiIntensity = 0.78;
      break;
    case 'instalacao_secreta':
      fogDensity = 0.019;
      sunColor = 0x67e8f9;
      sunIntensity = 1.15;
      sunPos.set(0, 30, 10);
      hemiSky = 0x155e75;
      hemiGround = 0x0f172a;
      hemiIntensity = 0.85;
      break;
  }

  scene.fog = new THREE.FogExp2(skyColor.getHex(), fogDensity);

  const isIndoor = mapId === 'galpao_industrial' || mapId === 'instalacao_secreta';

  // Realistic Sky Dome with zenith-horizon gradient and sun disc glow for outdoor maps
  if (!isIndoor) {
    const skyGeo = new THREE.SphereGeometry(210, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: topColor },
        bottomColor: { value: skyColor },
        sunDir: { value: sunPos.clone().normalize() },
        sunCol: { value: new THREE.Color(sunColor) },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform vec3 sunDir;
        uniform vec3 sunCol;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 col = mix(bottomColor, topColor, pow(h, 0.55));
          float sunAmt = max(dot(normalize(vWorldDir), sunDir), 0.0);
          col += sunCol * pow(sunAmt, 48.0) * 0.55;
          col += sunCol * pow(sunAmt, 420.0) * 1.4;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.userData.noBulletBlock = true;
    mapGroup.add(skyDome);
  }

  const hemiLight = new THREE.HemisphereLight(hemiSky, hemiGround, hemiIntensity);
  mapGroup.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(sunColor, sunIntensity);
  keyLight.position.copy(sunPos);
  keyLight.castShadow = shadowsEnabled;
  if (shadowsEnabled) {
    keyLight.shadow.mapSize.width = shadowMapSize;
    keyLight.shadow.mapSize.height = shadowMapSize;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 150;
    const d = bounds > 50 ? 36 : 48;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
  }
  mapGroup.add(keyLight);
  mapGroup.add(keyLight.target);

  const rimLight = new THREE.DirectionalLight(hemiSky, 0.45);
  rimLight.position.set(-sunPos.x, 25, -sunPos.z);
  mapGroup.add(rimLight);

  // Helper to add collider + optional minimap entry
  const addCollider = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    showOnMinimap = true
  ) => {
    colliders.push({
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minY: cy - h / 2,
      maxY: cy + h / 2,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
    });
    if (showOnMinimap) {
      minimapBoxes.push({ x: cx, z: cz, w, d });
    }
  };

  // Helper materials with procedural normal maps
  const concreteTex = getProceduralTexture('concrete', maxAnisotropy, 2, 2);
  const concreteNorm = getProceduralNormalMap('concrete', maxAnisotropy, 2, 2, 1.8);
  const woodTex = getProceduralTexture('wood_crate', maxAnisotropy, 1, 1);
  const woodNorm = getProceduralNormalMap('wood_crate', maxAnisotropy, 1, 1, 2.2);
  const metalTex = getProceduralTexture('metal_industrial', maxAnisotropy, 2, 2);
  const metalNorm = getProceduralNormalMap('metal_industrial', maxAnisotropy, 2, 2, 2.0);
  const brickTex = getProceduralTexture('brick_ruin', maxAnisotropy, 2, 2);
  const brickNorm = getProceduralNormalMap('brick_ruin', maxAnisotropy, 2, 2, 2.5);
  const techTex = getProceduralTexture('tech_panel', maxAnisotropy, 2, 2);

  const concreteMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    normalMap: concreteNorm,
    roughness: 0.85,
    metalness: 0.08,
  });
  const darkConcreteMat = new THREE.MeshStandardMaterial({
    color: '#3f444c',
    map: concreteTex,
    normalMap: concreteNorm,
    roughness: 0.82,
    metalness: 0.12,
  });
  const crateMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    normalMap: woodNorm,
    roughness: 0.78,
    metalness: 0.05,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    map: metalTex,
    normalMap: metalNorm,
    roughness: 0.4,
    metalness: 0.76,
  });

  // Ground surface (extended far beyond playable bounds for outdoor maps)
  const groundSize = isIndoor ? 104 : 280;
  let groundType: 'concrete' | 'asphalt' | 'sand' | 'grass' | 'metal_industrial' | 'tech_panel' =
    'concrete';
  if (mapId === 'cidade_abandonada' || mapId === 'cidade_moderna') groundType = 'asphalt';
  if (mapId === 'deserto') groundType = 'sand';
  if (mapId === 'floresta') groundType = 'grass';
  if (mapId === 'galpao_industrial') groundType = 'metal_industrial';
  if (mapId === 'instalacao_secreta') groundType = 'tech_panel';

  const groundRepeat = isIndoor ? 16 : 42;
  const groundTex = getProceduralTexture(
    groundType,
    maxAnisotropy,
    groundRepeat,
    groundRepeat
  );
  const groundNorm =
    groundType !== 'tech_panel'
      ? getProceduralNormalMap(groundType, maxAnisotropy, groundRepeat, groundRepeat, 1.6)
      : undefined;

  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTex,
    normalMap: groundNorm,
    roughness: mapId === 'cidade_moderna' || mapId === 'instalacao_secreta' ? 0.48 : 0.88,
    metalness: mapId === 'galpao_industrial' || mapId === 'instalacao_secreta' ? 0.35 : 0.05,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, groundSize), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = shadowsEnabled;
  mapGroup.add(ground);

  // Shared prop geometries & materials to minimize draw calls, state changes & memory
  const crateBaseGeo = new THREE.BoxGeometry(1.8, 1.5, 1.8);
  const crateTrimGeo = new THREE.BoxGeometry(1.86, 0.14, 1.86);
  const crateTopGeo = new THREE.BoxGeometry(1.3, 1.2, 1.3);
  const yellowStripeMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.6 });
  const containerMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const ruinedWallMat = new THREE.MeshStandardMaterial({
    map: brickTex,
    normalMap: brickNorm,
    color: '#7c706a',
    roughness: 0.86,
    metalness: 0.08,
  });
  const urbanWallMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    normalMap: concreteNorm,
    color: '#4a5568',
    roughness: 0.86,
    metalness: 0.08,
  });
  const modernGlassMat = new THREE.MeshStandardMaterial({
    color: '#1e3a5f',
    roughness: 0.12,
    metalness: 0.85,
    emissive: new THREE.Color('#0ea5e9'),
    emissiveIntensity: 0.16,
  });
  const pineTrunkMat = new THREE.MeshStandardMaterial({ color: '#4a3525', roughness: 0.92 });
  const pineLeafMat = new THREE.MeshStandardMaterial({ color: '#244729', roughness: 0.85 });
  const pineTrunkGeo = new THREE.CylinderGeometry(0.28, 0.4, 3.2, 7);
  const pineConeGeos = [
    new THREE.ConeGeometry(2.1, 2.8, 8),
    new THREE.ConeGeometry(1.65, 2.5, 8),
    new THREE.ConeGeometry(1.2, 2.2, 8),
  ];
  const rockMatDesert = new THREE.MeshStandardMaterial({
    color: '#a87d51',
    roughness: 0.94,
    metalness: 0.04,
    flatShading: true,
  });
  const rockMatDark = new THREE.MeshStandardMaterial({
    color: '#575d66',
    roughness: 0.94,
    metalness: 0.04,
    flatShading: true,
  });
  const rockGeoMain = new THREE.DodecahedronGeometry(1, 0);
  const rockGeoSub = new THREE.DodecahedronGeometry(0.75, 0);
  const tireGeoMain = new THREE.TorusGeometry(0.48, 0.22, 8, 14);
  const tireGeoSide = new THREE.TorusGeometry(0.45, 0.2, 8, 14);
  const bushGeo1 = new THREE.DodecahedronGeometry(0.95, 1);
  const bushGeo2 = new THREE.DodecahedronGeometry(0.75, 1);
  const bushGeo3 = new THREE.DodecahedronGeometry(0.68, 1);
  const broadleafGeo = new THREE.PlaneGeometry(0.46, 1.45);

  const isInsidePlayable = (x: number, z: number) =>
    Math.abs(x) <= bounds + 0.5 && Math.abs(z) <= bounds + 0.5;

  // Prop Builders (multi-part 3D groups with shared geometries/materials)
  const spawnCrateStack = (x: number, z: number, count = 2, rotY = 0) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.rotation.y = rotY;
    const base = new THREE.Mesh(crateBaseGeo, crateMat);
    base.position.y = 0.75;
    base.castShadow = shadowsEnabled;
    base.receiveShadow = shadowsEnabled;
    grp.add(base);

    const trim = new THREE.Mesh(crateTrimGeo, steelMat);
    trim.position.y = 1.44;
    trim.userData.noBulletBlock = true;
    grp.add(trim);
    addCollider(x, 0.75, z, 1.85, 1.5, 1.85);

    if (count > 1) {
      const top = new THREE.Mesh(crateTopGeo, crateMat);
      top.position.set(0.1, 2.1, 0);
      top.rotation.y = 0.25;
      top.castShadow = shadowsEnabled;
      top.receiveShadow = shadowsEnabled;
      grp.add(top);
    }
    mergeStaticGroupByMaterial(grp);
    mapGroup.add(grp);
  };

  const spawnContainer = (x: number, z: number, colorHex: string, horizontal = true) => {
    const w = horizontal ? 6.2 : 2.6;
    const d = horizontal ? 2.6 : 6.2;
    const h = 2.8;
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);

    let cMat = containerMatCache.get(colorHex);
    if (!cMat) {
      cMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        map: metalTex,
        normalMap: metalNorm,
        roughness: 0.52,
        metalness: 0.62,
      });
      containerMatCache.set(colorHex, cMat);
    }
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), cMat);
    body.position.y = h / 2;
    body.castShadow = shadowsEnabled;
    body.receiveShadow = shadowsEnabled;
    grp.add(body);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.18, d + 0.1), steelMat);
    frame.position.y = h - 0.08;
    frame.userData.noBulletBlock = true;
    grp.add(frame);

    const baseFrame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.14, d + 0.1), steelMat);
    baseFrame.position.y = 0.07;
    baseFrame.userData.noBulletBlock = true;
    grp.add(baseFrame);

    mergeStaticGroupByMaterial(grp);
    mapGroup.add(grp);
    addCollider(x, h / 2, z, w, h, d);
  };

  const spawnBarrier = (x: number, z: number, horizontal = true, len = 4.2) => {
    const w = horizontal ? len : 0.9;
    const d = horizontal ? 0.9 : len;
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.55, d), concreteMat);
    base.position.y = 0.275;
    base.castShadow = shadowsEnabled;
    base.receiveShadow = shadowsEnabled;
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(horizontal ? len : 0.45, 0.65, horizontal ? 0.45 : len),
      darkConcreteMat
    );
    top.position.y = 0.85;
    top.castShadow = shadowsEnabled;
    top.receiveShadow = shadowsEnabled;
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(horizontal ? len * 0.85 : 0.48, 0.12, horizontal ? 0.48 : len * 0.85),
      yellowStripeMat
    );
    stripe.position.y = 0.95;
    stripe.userData.noBulletBlock = true;
    grp.add(base, top, stripe);
    mergeStaticGroupByMaterial(grp);
    mapGroup.add(grp);
    addCollider(x, 0.6, z, w, 1.25, d);
  };

  const spawnBuilding = (x: number, z: number, w: number, h: number, d: number, ruined = false) => {
    const inPlay = isInsidePlayable(x, z);
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ruined ? ruinedWallMat : urbanWallMat);
    body.position.y = h / 2;
    body.castShadow = shadowsEnabled && inPlay;
    body.receiveShadow = shadowsEnabled && inPlay;
    body.userData.noBulletBlock = !inPlay;
    grp.add(body);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.45, d + 0.35), darkConcreteMat);
    roof.position.y = h + 0.2;
    roof.castShadow = shadowsEnabled && inPlay;
    roof.userData.noBulletBlock = !inPlay;
    grp.add(roof);

    if (mapId === 'cidade_moderna') {
      const glassBand = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.06, h * 0.65, d + 0.06),
        modernGlassMat
      );
      glassBand.position.y = h * 0.52;
      glassBand.userData.noBulletBlock = true;
      grp.add(glassBand);
    }

    if (inPlay) {
      mapGroup.add(grp);
      addCollider(x, h / 2, z, w, h, d);
    } else {
      staticSceneryGroup.add(grp);
    }
  };

  const spawnPineTree = (x: number, z: number, scale = 1) => {
    const inPlay = isInsidePlayable(x, z);
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.scale.setScalar(scale);

    const trunk = new THREE.Mesh(pineTrunkGeo, pineTrunkMat);
    trunk.position.y = 1.6;
    trunk.castShadow = shadowsEnabled && inPlay;
    trunk.userData.noBulletBlock = !inPlay;
    grp.add(trunk);

    for (let i = 0; i < 3; i++) {
      const cone = new THREE.Mesh(pineConeGeos[i], pineLeafMat);
      cone.position.y = 3.1 + i * 1.55;
      cone.castShadow = shadowsEnabled && inPlay;
      cone.receiveShadow = shadowsEnabled && inPlay;
      cone.userData.noBulletBlock = !inPlay;
      grp.add(cone);
    }
    if (inPlay) {
      mergeStaticGroupByMaterial(grp);
      mapGroup.add(grp);
      addCollider(x, 2, z, 0.95 * scale, 4.5, 0.95 * scale, false);
    } else {
      staticSceneryGroup.add(grp);
    }
  };

  const grassBladeMat = new THREE.MeshStandardMaterial({
    color: '#4d7c2b',
    roughness: 0.82,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const bushMatDark = new THREE.MeshStandardMaterial({
    color: '#284d22',
    roughness: 0.88,
    metalness: 0.02,
    flatShading: true,
  });
  const bushMatLight = new THREE.MeshStandardMaterial({
    color: '#3f6d29',
    roughness: 0.84,
    metalness: 0.02,
    flatShading: true,
  });
  const grassBladeLightMat = new THREE.MeshStandardMaterial({
    color: '#3f6d29',
    roughness: 0.84,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const broadleafMat = new THREE.MeshStandardMaterial({
    color: '#53822c',
    roughness: 0.72,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#1f2226',
    roughness: 0.9,
    metalness: 0.08,
  });

  // Collect tall grass blade transforms to render in just 2 batched InstancedMesh draw calls
  const grassMatricesDark: THREE.Matrix4[] = [];
  const grassMatricesLight: THREE.Matrix4[] = [];
  const _grassDummy = new THREE.Object3D();

  const spawnTallGrassPatch = (x: number, z: number, count = 7, spread = 1.6) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (x + z) * 0.3;
      const r = ((i * 0.37) % 1) * spread;
      const gx = x + Math.cos(a) * r;
      const gz = z + Math.sin(a) * r;
      const hScale = 0.75 + ((i * 29) % 10) * 0.06;
      const targetList = i % 2 === 0 ? grassMatricesDark : grassMatricesLight;

      _grassDummy.position.set(gx, 0.36 * hScale, gz);
      _grassDummy.scale.set(1, hScale, 1);
      _grassDummy.rotation.set(0.14, a, 0);
      _grassDummy.updateMatrix();
      targetList.push(_grassDummy.matrix.clone());

      _grassDummy.rotation.set(-0.12, a + Math.PI * 0.52, 0);
      _grassDummy.updateMatrix();
      targetList.push(_grassDummy.matrix.clone());
    }
  };

  const spawnBushCluster = (x: number, z: number, scale = 1) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.scale.setScalar(scale);
    const l1 = new THREE.Mesh(bushGeo1, bushMatDark);
    l1.position.set(0, 0.62, 0);
    l1.scale.set(1.2, 0.85, 1.15);
    l1.receiveShadow = shadowsEnabled;
    l1.userData.noBulletBlock = true;

    const l2 = new THREE.Mesh(bushGeo2, bushMatLight);
    l2.position.set(0.55, 0.52, 0.35);
    l2.userData.noBulletBlock = true;

    const l3 = new THREE.Mesh(bushGeo3, bushMatLight);
    l3.position.set(-0.5, 0.48, -0.3);
    l3.userData.noBulletBlock = true;
    grp.add(l1, l2, l3);
    staticSceneryGroup.add(grp);
  };

  const spawnBroadleafPlant = (x: number, z: number, scale = 1) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.scale.setScalar(scale);
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + x * 0.15;
      const pivot = new THREE.Group();
      pivot.rotation.y = angle;
      const leaf = new THREE.Mesh(broadleafGeo, broadleafMat);
      leaf.position.set(0, 0.72, 0.32);
      leaf.rotation.x = 0.58;
      leaf.userData.noBulletBlock = true;
      pivot.add(leaf);
      grp.add(pivot);
    }
    staticSceneryGroup.add(grp);
  };

  const spawnTireBarricade = (x: number, z: number, rotY = 0) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.rotation.y = rotY;
    for (let i = 0; i < 2; i++) {
      const tire = new THREE.Mesh(tireGeoMain, tireMat);
      tire.rotation.x = Math.PI / 2;
      tire.position.set(0, 0.22 + i * 0.42, 0);
      tire.castShadow = shadowsEnabled;
      tire.receiveShadow = shadowsEnabled;
      grp.add(tire);
    }
    const sideTire = new THREE.Mesh(tireGeoSide, tireMat);
    sideTire.rotation.x = Math.PI / 2;
    sideTire.position.set(1.05, 0.2, 0.15);
    sideTire.castShadow = shadowsEnabled;
    grp.add(sideTire);
    mergeStaticGroupByMaterial(grp);
    mapGroup.add(grp);
    addCollider(x + 0.35, 0.55, z, 2.2, 1.1, 1.3);
  };

  const spawnRockOutcrop = (x: number, z: number, rx = 2.6, ry = 2.2, rz = 2.4, desertTint = false) => {
    const inPlay = isInsidePlayable(x, z);
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    const rMat = desertTint ? rockMatDesert : rockMatDark;
    const main = new THREE.Mesh(rockGeoMain, rMat);
    main.scale.set(rx, ry, rz);
    main.position.y = ry * 0.45;
    main.castShadow = shadowsEnabled && inPlay;
    main.receiveShadow = shadowsEnabled && inPlay;
    main.userData.noBulletBlock = !inPlay;
    const sub = new THREE.Mesh(rockGeoSub, rMat);
    sub.scale.set(rx * 0.7, ry * 0.6, rz * 0.7);
    sub.position.set(rx * 0.55, ry * 0.25, rz * 0.35);
    sub.castShadow = shadowsEnabled && inPlay;
    sub.userData.noBulletBlock = !inPlay;
    grp.add(main, sub);
    if (inPlay) {
      mergeStaticGroupByMaterial(grp);
      mapGroup.add(grp);
      addCollider(x, ry * 0.5, z, rx * 1.6, ry * 1.2, rz * 1.6);
    } else {
      staticSceneryGroup.add(grp);
    }
  };

  // Perimeter Boundary Handling
  if (isIndoor) {
    // Indoor full perimeter walls + roof trusses + ceiling lights
    const wallH = 10;
    const wallThick = 2;
    const wallMat = mapId === 'instalacao_secreta'
      ? new THREE.MeshStandardMaterial({ map: techTex, roughness: 0.45, metalness: 0.55 })
      : new THREE.MeshStandardMaterial({ map: metalTex, roughness: 0.6, metalness: 0.5 });

    const walls: Array<[number, number, number, number]> = [
      [0, -bounds, bounds * 2 + 2, wallThick],
      [0, bounds, bounds * 2 + 2, wallThick],
      [-bounds, 0, wallThick, bounds * 2 + 2],
      [bounds, 0, wallThick, bounds * 2 + 2],
    ];
    walls.forEach(([wx, wz, ww, wd]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(ww, wallH, wd), wallMat);
      m.position.set(wx, wallH / 2, wz);
      m.receiveShadow = shadowsEnabled;
      mapGroup.add(m);
      addCollider(wx, wallH / 2, wz, ww, wallH, wd, false);
    });

    // Ceiling & Steel Trusses
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(bounds * 2, bounds * 2),
      new THREE.MeshStandardMaterial({ color: '#14171d', roughness: 0.85, metalness: 0.3 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = wallH;
    mapGroup.add(ceiling);

    for (let z = -30; z <= 30; z += 20) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(bounds * 2, 0.7, 0.8), steelMat);
      beam.position.set(0, wallH - 0.5, z);
      mapGroup.add(beam);

      const lampColor = mapId === 'instalacao_secreta' ? '#22d3ee' : '#fb923c';
      const pLight = new THREE.PointLight(lampColor, 18, 42, 1.5);
      pLight.position.set(0, wallH - 1.5, z);
      mapGroup.add(pLight);

      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(6, 0.16, 0.5),
        new THREE.MeshBasicMaterial({ color: lampColor })
      );
      strip.position.set(0, wallH - 0.9, z);
      mapGroup.add(strip);
    }
  } else {
    // Natural outdoor perimeter barriers + invisible boundary colliders so terrain extends smoothly to fog
    const edge = bounds + 1;
    addCollider(0, 4, -edge, bounds * 2 + 4, 8, 2, false);
    addCollider(0, 4, edge, bounds * 2 + 4, 8, 2, false);
    addCollider(-edge, 4, 0, 2, 8, bounds * 2 + 4, false);
    addCollider(edge, 4, 0, 2, 8, bounds * 2 + 4, false);

    for (let i = -bounds; i <= bounds; i += 10) {
      if (mapId === 'deserto') {
        spawnRockOutcrop(i, -bounds - 3, 4.5, 5.5, 3.5, true);
        spawnRockOutcrop(i, bounds + 3, 4.5, 5.5, 3.5, true);
        spawnRockOutcrop(-bounds - 3, i, 3.5, 5.5, 4.5, true);
        spawnRockOutcrop(bounds + 3, i, 3.5, 5.5, 4.5, true);
      } else if (mapId === 'floresta') {
        spawnPineTree(i, -bounds - 2, 1.4);
        spawnPineTree(i, bounds + 2, 1.4);
        spawnPineTree(-bounds - 2, i, 1.35);
        spawnPineTree(bounds + 2, i, 1.35);
      } else if (mapId === 'base_militar') {
        // Chain-link / concrete base perimeter (merged into staticSceneryGroup, boundary colliders handle collision)
        const wall = new THREE.Mesh(new THREE.BoxGeometry(9.6, 3.6, 1.2), concreteMat);
        wall.position.set(i, 1.8, -bounds);
        wall.userData.noBulletBlock = true;
        const wall2 = wall.clone();
        wall2.position.set(i, 1.8, bounds);
        wall2.userData.noBulletBlock = true;
        const wall3 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 3.6, 9.6), concreteMat);
        wall3.position.set(-bounds, 1.8, i);
        wall3.userData.noBulletBlock = true;
        const wall4 = wall3.clone();
        wall4.position.set(bounds, 1.8, i);
        wall4.userData.noBulletBlock = true;
        staticSceneryGroup.add(wall, wall2, wall3, wall4);
      } else {
        // Urban outer skyline silhouettes outside playable perimeter
        spawnBuilding(i, -bounds - 6, 8, 12 + Math.abs(i % 9), 7, mapId === 'cidade_abandonada');
        spawnBuilding(i, bounds + 6, 8, 11 + Math.abs((i + 3) % 8), 7, mapId === 'cidade_abandonada');
        spawnBuilding(-bounds - 6, i, 7, 13 + Math.abs((i + 5) % 9), 8, mapId === 'cidade_abandonada');
        spawnBuilding(bounds + 6, i, 7, 10 + Math.abs((i + 2) % 8), 8, mapId === 'cidade_abandonada');
      }
    }
  }

  // Map-specific interior tactical layouts
  const coverPoints: THREE.Vector3[] = [];

  if (mapId === 'cidade_abandonada') {
    spawnBuilding(-18, -16, 10, 9, 10, true);
    spawnBuilding(18, -16, 10, 11, 9, true);
    spawnBuilding(-20, 16, 11, 8, 10, true);
    spawnBuilding(20, 16, 10, 10, 11, true);
    spawnBarrier(-6, -10, true, 5);
    spawnBarrier(6, 10, true, 5);
    spawnBarrier(0, 0, false, 6);
    spawnCrateStack(-9, 2, 2, 0.3);
    spawnCrateStack(9, -3, 2, -0.4);
    spawnContainer(0, -24, '#6b3e2e', true);
    spawnContainer(0, 24, '#475569', true);
    spawnTireBarricade(-13, 4, 0.4);
    spawnTireBarricade(13, -6, -0.3);
    // Overgrown weeds, tall grass & wild shrubs
    for (const [vx, vz] of [[-12, -22], [12, 22], [-28, -4], [28, 4], [-5, 16], [5, -16], [-32, 24], [32, -24]]) {
      spawnTallGrassPatch(vx, vz, 8, 2.2);
      spawnBushCluster(vx + 1.5, vz - 1.2, 0.9);
    }
    coverPoints.push(
      new THREE.Vector3(-6, 0, -12),
      new THREE.Vector3(6, 0, 12),
      new THREE.Vector3(-12, 0, -16),
      new THREE.Vector3(12, 0, 16),
      new THREE.Vector3(2, 0, 0),
      new THREE.Vector3(-9, 0, 4)
    );
  } else if (mapId === 'base_militar') {
    spawnContainer(-14, -12, '#4d613c', true);
    spawnContainer(14, -12, '#4d613c', true);
    spawnContainer(-14, 12, '#3b4a2e', true);
    spawnContainer(14, 12, '#3b4a2e', true);
    // Central Helipad pad
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 8.8, 0.25, 24),
      darkConcreteMat
    );
    pad.position.set(0, 0.125, 0);
    pad.receiveShadow = shadowsEnabled;
    mapGroup.add(pad);
    spawnBarrier(-6, 0, false, 4.5);
    spawnBarrier(6, 0, false, 4.5);
    spawnBarrier(0, -16, true, 6);
    spawnBarrier(0, 16, true, 6);
    spawnCrateStack(-24, 0, 2, 0);
    spawnCrateStack(24, 0, 2, 0.6);
    spawnTireBarricade(-9, -20, 0.2);
    spawnTireBarricade(9, 20, -0.2);
    // Base perimeter tall grass & broadleaf scrub
    for (const [vx, vz] of [[-28, -18], [28, -18], [-28, 18], [28, 18], [-34, 6], [34, -6]]) {
      spawnTallGrassPatch(vx, vz, 8, 2.0);
      spawnBushCluster(vx, vz, 1.0);
    }
    // Watchtowers
    spawnBuilding(-28, -26, 5, 8, 5, false);
    spawnBuilding(28, 26, 5, 8, 5, false);
    coverPoints.push(
      new THREE.Vector3(-8, 0, 0),
      new THREE.Vector3(8, 0, 0),
      new THREE.Vector3(-14, 0, -9),
      new THREE.Vector3(14, 0, 9),
      new THREE.Vector3(0, 0, -18)
    );
  } else if (mapId === 'deserto') {
    spawnRockOutcrop(-14, -12, 3.2, 3.5, 2.8, true);
    spawnRockOutcrop(16, -10, 3.5, 4.0, 3.2, true);
    spawnRockOutcrop(-16, 14, 3.0, 3.2, 3.0, true);
    spawnRockOutcrop(15, 16, 3.6, 3.6, 2.8, true);
    spawnRockOutcrop(0, 0, 2.4, 2.6, 2.4, true);
    spawnContainer(-6, -22, '#b45309', true);
    spawnContainer(8, 22, '#92400e', true);
    spawnCrateStack(8, -2, 2, 0.4);
    spawnCrateStack(-8, 4, 2, -0.3);
    spawnBarrier(0, -11, true, 4.5);
    spawnBarrier(0, 11, true, 4.5);
    spawnTireBarricade(-19, -2, 0.5);
    coverPoints.push(
      new THREE.Vector3(-11, 0, -12),
      new THREE.Vector3(12, 0, -10),
      new THREE.Vector3(-12, 0, 14),
      new THREE.Vector3(3, 0, 0),
      new THREE.Vector3(0, 0, -13)
    );
  } else if (mapId === 'floresta') {
    const treeCoords: Array<[number, number, number]> = [
      [-14, -16, 1.15],
      [14, -16, 1.2],
      [-22, 4, 1.1],
      [22, -4, 1.25],
      [-16, 18, 1.2],
      [16, 18, 1.15],
      [-6, -6, 1.0],
      [7, 7, 1.05],
      [0, -24, 1.3],
      [0, 24, 1.25],
      [-28, -24, 1.2],
      [28, 24, 1.2],
      [-34, 12, 1.25],
      [34, -12, 1.15],
    ];
    treeCoords.forEach(([tx, tz, s]) => {
      spawnPineTree(tx, tz, s);
      spawnBushCluster(tx + 2.2, tz + 1.4, 0.95);
      spawnTallGrassPatch(tx - 1.8, tz - 1.5, 9, 2.4);
    });
    // Dense meadow tall grass, tropical broadleaf plants & tire shooting range cover
    for (const [gx, gz] of [
      [-8, 14], [10, 14], [-10, -12], [10, -12], [0, 10], [0, -10],
      [-22, -14], [22, 14], [-26, 24], [26, -24], [-4, 22], [6, -22],
    ]) {
      spawnTallGrassPatch(gx, gz, 10, 2.6);
      spawnBroadleafPlant(gx + 1.6, gz - 0.8, 1.05);
    }
    spawnTireBarricade(-4, 4, 0.25);
    spawnTireBarricade(6, -4, -0.35);
    spawnRockOutcrop(-10, 10, 2.6, 2.0, 2.2, false);
    spawnRockOutcrop(12, -10, 2.8, 2.3, 2.4, false);
    spawnCrateStack(0, 0, 2, 0.2);
    spawnCrateStack(-18, -4, 2, 0.8);
    spawnCrateStack(18, 6, 2, -0.5);
    coverPoints.push(
      new THREE.Vector3(-8, 0, 10),
      new THREE.Vector3(10, 0, -10),
      new THREE.Vector3(2, 0, 0),
      new THREE.Vector3(-14, 0, -14),
      new THREE.Vector3(14, 0, 16)
    );
  } else if (mapId === 'galpao_industrial') {
    spawnContainer(-16, -16, '#c2410c', false);
    spawnContainer(16, -16, '#0369a1', false);
    spawnContainer(-16, 16, '#0369a1', false);
    spawnContainer(16, 16, '#c2410c', false);
    spawnContainer(0, -4, '#3f3f46', true);
    spawnContainer(0, 8, '#52525b', true);
    spawnCrateStack(-8, 2, 2, 0);
    spawnCrateStack(8, -2, 2, 0.4);
    spawnCrateStack(-24, 0, 2, 0.2);
    spawnCrateStack(24, 0, 2, -0.2);
    spawnBarrier(-10, -24, true, 5);
    spawnBarrier(10, 24, true, 5);
    coverPoints.push(
      new THREE.Vector3(-13, 0, -16),
      new THREE.Vector3(13, 0, 16),
      new THREE.Vector3(0, 0, -7),
      new THREE.Vector3(0, 0, 11),
      new THREE.Vector3(-8, 0, 4),
      new THREE.Vector3(8, 0, -4)
    );
  } else if (mapId === 'cidade_moderna') {
    spawnBuilding(-18, -18, 12, 16, 12, false);
    spawnBuilding(18, -18, 12, 18, 12, false);
    spawnBuilding(-18, 18, 12, 14, 12, false);
    spawnBuilding(18, 18, 12, 20, 12, false);
    spawnBarrier(-5, -8, true, 4.5);
    spawnBarrier(5, 8, true, 4.5);
    spawnBarrier(-12, 0, false, 4.5);
    spawnBarrier(12, 0, false, 4.5);
    spawnContainer(0, 0, '#1e293b', true);
    spawnCrateStack(0, -20, 2, 0);
    spawnCrateStack(0, 20, 2, 0.5);
    coverPoints.push(
      new THREE.Vector3(-5, 0, -10),
      new THREE.Vector3(5, 0, 10),
      new THREE.Vector3(-10, 0, 0),
      new THREE.Vector3(10, 0, 0),
      new THREE.Vector3(0, 0, 3)
    );
  } else if (mapId === 'instalacao_secreta') {
    // High-tech server banks & containment cores
    const serverMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      map: techTex,
      roughness: 0.35,
      metalness: 0.75,
    });
    const cyanGlow = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: new THREE.Color('#06b6d4'),
      emissiveIntensity: 1.3,
    });
    const spawnServerBank = (x: number, z: number) => {
      const grp = new THREE.Group();
      grp.position.set(x, 0, z);
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.6, 6.4), serverMat);
      body.position.y = 1.8;
      body.castShadow = shadowsEnabled;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.68, 0.14, 5.8), cyanGlow);
      strip.position.y = 3.1;
      grp.add(body, strip);
      mapGroup.add(grp);
      addCollider(x, 1.8, z, 2.6, 3.6, 6.4);
    };
    spawnServerBank(-14, -14);
    spawnServerBank(14, -14);
    spawnServerBank(-14, 14);
    spawnServerBank(14, 14);

    // Central Containment Core
    const coreBase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 4.8, 16), serverMat);
    coreBase.position.set(0, 2.4, 0);
    coreBase.castShadow = shadowsEnabled;
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(3.3, 0.15, 10, 24), cyanGlow);
    coreRing.rotation.x = Math.PI / 2;
    coreRing.position.set(0, 3.5, 0);
    mapGroup.add(coreBase, coreRing);
    addCollider(0, 2.4, 0, 6.4, 4.8, 6.4);

    spawnBarrier(-8, 0, false, 4.5);
    spawnBarrier(8, 0, false, 4.5);
    spawnBarrier(0, -18, true, 5);
    spawnBarrier(0, 18, true, 5);
    coverPoints.push(
      new THREE.Vector3(-10, 0, 0),
      new THREE.Vector3(10, 0, 0),
      new THREE.Vector3(-11, 0, -14),
      new THREE.Vector3(11, 0, 14),
      new THREE.Vector3(0, 0, -20)
    );
  }

  // Extra outer-sector cover & foliage when playing expanded Battle Royale bounds
  if (bounds > 50 && !isIndoor) {
    const outerSectors: Array<[number, number]> = [
      [-42, -42],
      [42, -42],
      [-42, 42],
      [42, 42],
      [0, -48],
      [-48, 0],
      [48, 0],
    ];
    outerSectors.forEach(([ox, oz], idx) => {
      if (idx % 2 === 0) {
        spawnContainer(ox, oz, mapId === 'deserto' ? '#b45309' : '#334155', idx % 4 === 0);
      } else {
        spawnCrateStack(ox, oz, 2, idx * 0.4);
      }
      if (mapId !== 'deserto') {
        spawnTallGrassPatch(ox + 4, oz - 4, 8, 2.2);
        spawnBushCluster(ox - 4, oz + 3, 1.0);
      } else {
        spawnRockOutcrop(ox + 5, oz - 4, 2.5, 2.6, 2.2, true);
      }
      coverPoints.push(new THREE.Vector3(ox + 3, 0, oz + 3));
    });
  }

  // Flush collected tall grass blades into 2 instanced meshes
  const grassBladeGeo = new THREE.PlaneGeometry(0.28, 0.78);
  const flushGrassInstances = (matrices: THREE.Matrix4[], mat: THREE.Material) => {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(grassBladeGeo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.receiveShadow = shadowsEnabled;
    inst.userData.noBulletBlock = true;
    mapGroup.add(inst);
  };
  flushGrassInstances(grassMatricesDark, grassBladeMat);
  flushGrassInstances(grassMatricesLight, grassBladeLightMat);

  // Merge all non-blocking decorative scenery (outer skyline, forest perimeter, bushes, plants) into minimal draw calls
  mergeStaticGroupByMaterial(staticSceneryGroup);

  // Training Range interactive targets when in Treinamento mode
  let trainingTargetsRoot: THREE.Group | undefined;
  if (isTrainingMode) {
    trainingTargetsRoot = new THREE.Group();
    trainingTargetsRoot.name = 'training_targets';
    mapGroup.add(trainingTargetsRoot);
  }

  const playerSpawn = new THREE.Vector3(0, 0, Math.min(bounds - 10, 36));

  const enemySpawns = [
    new THREE.Vector3(-22, 0, -28),
    new THREE.Vector3(0, 0, -32),
    new THREE.Vector3(22, 0, -28),
    new THREE.Vector3(-30, 0, -6),
    new THREE.Vector3(30, 0, -6),
    new THREE.Vector3(-26, 0, 14),
    new THREE.Vector3(26, 0, 14),
    new THREE.Vector3(0, 0, -14),
  ];

  const patrolPoints = [
    new THREE.Vector3(-18, 0, -22),
    new THREE.Vector3(18, 0, -22),
    new THREE.Vector3(22, 0, 6),
    new THREE.Vector3(-22, 0, 6),
    new THREE.Vector3(0, 0, -16),
    new THREE.Vector3(0, 0, 16),
  ];

  const pickupSpots: Array<{ position: THREE.Vector3; type: 'health' | 'armor' | 'ammo' }> = [
    { position: new THREE.Vector3(-20, 0.5, 24), type: 'ammo' },
    { position: new THREE.Vector3(20, 0.5, 24), type: 'health' },
    { position: new THREE.Vector3(-26, 0.5, -10), type: 'armor' },
    { position: new THREE.Vector3(26, 0.5, -10), type: 'ammo' },
    { position: new THREE.Vector3(0, 0.5, -24), type: 'health' },
  ];

  const dispose = () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    mapGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
    scene.remove(mapGroup);
  };

  return {
    bounds,
    colliders,
    minimapBoxes,
    playerSpawn,
    enemySpawns,
    patrolPoints,
    coverPoints,
    pickupSpots,
    trainingTargetsRoot,
    keyLight,
    sunOffset: sunPos.clone(),
    dispose,
  };
}
