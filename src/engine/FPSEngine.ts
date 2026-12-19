import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CAMPAIGN_MISSIONS, DIFFICULTIES, SPECIAL_CHALLENGES } from '../data/catalog';
import { ATTACHMENTS, getWeaponById, WEAPONS } from '../data/weapons';
import {
  HudSnapshot,
  MatchConfig,
  MatchResultSummary,
  PlayerSaveData,
  WeaponDef,
  WeaponLoadoutConfig,
} from '../types/game';
import { audioEngine } from './audio';
import { resolveIsMobile } from '../utils/device';
import { BoxCollider, buildMap, BuiltMap } from './maps';
import { buildOperatorModel, buildWeaponModel } from './models';
import {
  createMatchRealtimeSession,
  leaveOnlineRoom,
  MatchRealtimeSession,
  MultiplayerMatchRecord,
  recordOnlineKill,
  RemoteEliminatedPacket,
  RemoteFirePacket,
  RemoteHitPacket,
  RemoteStatePacket,
} from '../services/multiplayerService';

export function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface WeaponRuntimeState {
  def: WeaponDef;
  magSize: number;
  ammoInMag: number;
  reserveAmmo: number;
  silenced: boolean;
  recoilMult: number;
  spreadMult: number;
  damageBonus: number;
  adsFov: number;
  hasScopeOverlay: boolean;
  scopeZoomLevels: number[];
  scopeZoomIndex: number;
  visualConfig?: WeaponLoadoutConfig;
}

interface EnemyActor {
  id: number;
  type: 'patrulheiro' | 'assaltante' | 'pesado' | 'sniper' | 'comandante';
  label: string;
  group: THREE.Group;
  hitMeshes: THREE.Mesh[];
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  accuracy: number;
  fireCooldown: number;
  state: 'patrol' | 'chase' | 'cover' | 'attack';
  patrolIndex: number;
  alertTimer: number;
  reactionDelay: number;
  targetCover: THREE.Vector3 | null;
  coverTimer: number;
  walkPhase: number;
  hitFlashTimer: number;
  legs: [THREE.Group, THREE.Group];
  torso: THREE.Group;
  aiScanTimer: number;
  cachedCanSeePlayer: boolean;
  cachedTargetBot: EnemyActor | null;
  cachedTargetBotDist: number;
  shadowActive: boolean;
}

interface ActiveTracer {
  mesh: THREE.Mesh;
  ttl: number;
}

interface ActiveCasing {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  ttl: number;
  clinked?: boolean;
}

interface ActiveSpark {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  ttl: number;
}

interface ActiveExplosion {
  mesh: THREE.Mesh;
  ttl: number;
  maxTtl: number;
}

interface ActiveProjectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  damage: number;
  ttl: number;
  isRocket?: boolean;
}

interface MapPickup {
  mesh: THREE.Group;
  position: THREE.Vector3;
  type: 'health' | 'armor' | 'ammo';
  respawnTimer: number;
}

interface TrainingTarget {
  id: number;
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  headMesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  moveAmp: number;
  moveSpeed: number;
  downTimer: number;
}

interface BrLootItem {
  id: number;
  kind: 'weapon' | 'armor' | 'medkit' | 'ammo';
  weaponId?: string;
  label: string;
  position: THREE.Vector3;
  mesh: THREE.Group;
  isAirdrop?: boolean;
}

interface RemotePlayerActor {
  userId: string;
  nickname: string;
  group: THREE.Group;
  weaponMount: THREE.Group;
  legs: [THREE.Group, THREE.Group];
  torso: THREE.Group;
  hitMeshes: THREE.Mesh[];
  position: THREE.Vector3;
  targetPos: THREE.Vector3;
  yaw: number;
  targetYaw: number;
  pitch: number;
  targetPitch: number;
  crouch: boolean;
  sprint: boolean;
  ads: boolean;
  hp: number;
  armor: number;
  alive: boolean;
  walkPhase: number;
  hitFlashTimer: number;
  currentWeaponId: string;
  currentSkinId: string;
  lastSeq: number;
  markerMesh: THREE.Mesh;
}

// Pre-allocated math objects to avoid per-frame GC allocations
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _vecD = new THREE.Vector3();
const _vecE = new THREE.Vector3();
const _vecF = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

export class FPSEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private maxAniso = 2;
  private builtMap!: BuiltMap;
  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;

  // Live FPS tracking
  private fpsFrames = 0;
  private fpsWindowStart = performance.now();
  private currentFps = 60;
  private frameTimeMs = 16.7;

  // Shared VFX, hitbox & loot assets to avoid per-frame allocations & shader churn
  private sharedTracerGeo: THREE.CylinderGeometry;
  private sharedTracerLightMat: THREE.MeshBasicMaterial;
  private sharedTracerHeavyMat: THREE.MeshBasicMaterial;
  private sharedCasingGeo: THREE.CylinderGeometry;
  private sharedCasingMat: THREE.MeshStandardMaterial;
  private sharedSparkGeo: THREE.BoxGeometry;
  private sharedSparkMatA: THREE.MeshBasicMaterial;
  private sharedSparkMatB: THREE.MeshBasicMaterial;
  private sharedBloodMat: THREE.MeshBasicMaterial;
  private sharedSmokeGeo: THREE.SphereGeometry;
  private sharedSmokeMat: THREE.MeshBasicMaterial;
  private sharedDecalGeo: THREE.CircleGeometry;
  private sharedDecalMat: THREE.MeshBasicMaterial;
  private sharedGrenadeGeo: THREE.SphereGeometry;
  private sharedGrenadeMat: THREE.MeshStandardMaterial;
  private sharedExplosionGeo: THREE.SphereGeometry;
  private sharedHitMat: THREE.MeshBasicMaterial;
  private sharedBodyHitGeo: THREE.BoxGeometry;
  private sharedHeadHitGeo: THREE.BoxGeometry;
  private sharedLootRingGeo: THREE.RingGeometry;
  private sharedLootShimmerGeo: THREE.CylinderGeometry;
  private sharedLootShimmerAirGeo: THREE.CylinderGeometry;
  private sharedLootMatCache = new Map<string, THREE.MeshBasicMaterial>();

  private matchConfig: MatchConfig;
  private saveData: PlayerSaveData;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onMatchEnd: (summary: MatchResultSummary) => void;
  private onPointerLockChange: (locked: boolean) => void;

  // Player state
  private playerPos = new THREE.Vector3(0, 0, 34);
  private playerVel = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private isGrounded = true;
  private eyeHeight = 1.65;
  private health = 100;
  private maxHealth = 100;
  private armor = 50;
  private maxArmor = 50;
  private medkits = 2;

  // Input state
  private keys: Record<string, boolean> = {};
  private isMouseDown = false;
  private isAds = false;
  private isLocked = false;
  private matchStatus: 'playing' | 'paused' | 'victory' | 'defeat' = 'playing';

  // Gamepad Controller State
  private gamepadConnected = false;
  private gamepadName = '';
  private gamepadPlayActive = false;
  private gamepadLastUsed = false;
  private gpForward = 0;
  private gpStrafe = 0;
  private gpFiring = false;
  private gpAds = false;
  private gpCrouch = false;
  private gpSprint = false;
  private gpHoldBreath = false;
  private gpJumpQueued = false;
  private gpPrevButtons: boolean[] = [];
  private gpDryFireCooldown = 0;
  private gpTriggerLocked = false;

  // Mobile Touch Controls State
  private touchPlayActive = false;
  private touchForward = 0;
  private touchStrafe = 0;
  private touchSprint = false;
  private touchFiring = false;
  private touchCrouch = false;
  private touchJumpQueued = false;
  private touchHoldBreath = false;

  // Weapons
  private slots: Partial<Record<'primary' | 'secondary' | 'special' | 'knife', WeaponRuntimeState>> = {};
  private activeSlot: 'primary' | 'secondary' | 'special' | 'knife' = 'primary';
  private weaponRig = new THREE.Group();
  private currentWeaponGroup: THREE.Group | null = null;
  private muzzleFlashMesh: THREE.Group;
  private muzzleLight: THREE.PointLight;
  private muzzleTimer = 0;
  private fireTimer = 0;
  private isReloading = false;
  private reloadTimer = 0;
  private switchDip = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private recoilRoll = 0;
  private recoilKickZ = 0;
  private cameraShake = 0;
  private inspectTimer = 0;
  private knifeDrawTimer = 0;
  private knifeSwingTimer = 0;
  private knifeSwingDuration = 0.28;
  private knifeSwingHeavy = false;
  private walkBobPhase = 0;
  private footstepTimer = 0;
  private semiAutoReleased = true;
  private breathStamina = 100;
  private isHoldingBreath = false;
  private swayPhase = 0;
  private rangefinderMeters: number | null = null;

  // Combat & AI
  private enemies: EnemyActor[] = [];
  private nextEnemyId = 1;
  private tracers: ActiveTracer[] = [];
  private casings: ActiveCasing[] = [];
  private sparks: ActiveSpark[] = [];
  private smokePuffs: ActiveExplosion[] = [];
  private bulletDecals: THREE.Mesh[] = [];
  private bulletDecalCursor = 0;
  private explosions: ActiveExplosion[] = [];
  private projectiles: ActiveProjectile[] = [];
  private pickups: MapPickup[] = [];
  private trainingTargets: TrainingTarget[] = [];
  private worldRaycastTargets: THREE.Object3D[] = [];
  private rayTargetsScratch: THREE.Object3D[] = [];
  private rangefinderTimer = 0;
  private renderFrameIndex = 0;

  // Match progression
  private score = 0;
  private kills = 0;
  private headshots = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private wave = 1;
  private totalSpawnedThisMode = 0;
  private targetKillGoal = 12;
  private elapsedTime = 0;
  private timeLimit?: number;
  private hitmarkerType: 'none' | 'body' | 'head' = 'none';
  private hitmarkerTimer = 0;
  private damageFlash = 0;
  private killFeed: Array<{ id: number; text: string; isHeadshot: boolean }> = [];
  private killFeedSeq = 1;
  private trainingHits = 0;
  private trainingHeadshots = 0;
  private trainingStreak = 0;
  private hudThrottle = 0;

  // Blood Strike Slide & Damage Popup
  private slideTimer = 0;
  private slideCooldown = 0;
  private slideDirX = 0;
  private slideDirZ = 0;
  private damagePopupSeq = 1;
  private damagePopup: { id: number; amount: number; isHead: boolean; shieldBreak?: boolean } | null = null;
  private damagePopupTimer = 0;

  // Battle Royale State
  private brTotalPlayers = 20;
  private brLoot: BrLootItem[] = [];
  private brLootSeq = 1;
  private brNearbyLoot: BrLootItem | null = null;
  private brZonePhase = 1;
  private brZoneTimer = 18;
  private brZoneShrinking = false;
  private brSafeX = 0;
  private brSafeZ = 0;
  private brSafeRadius = 68;
  private brPrevX = 0;
  private brPrevZ = 0;
  private brPrevRadius = 68;
  private brNextX = 0;
  private brNextZ = 0;
  private brNextRadius = 44;
  private brZoneMesh: THREE.Mesh | null = null;
  private brStormTick = 0;
  private brAirdropPhaseSpawned = 0;

  // Online 1v1 Multiplayer State
  private mpSession: MatchRealtimeSession | null = null;
  private remotePlayer: RemotePlayerActor | null = null;
  private mpHostKills = 0;
  private mpGuestKills = 0;
  private mpRespawnTimer = 0;
  private mpStateSyncTimer = 0;
  private mpStateSeq = 1;
  private mpFireSeq = 1;
  private mpHitSeq = 1;
  private mpProcessedHitSeqs = new Set<number>();
  private mpConnectionStatus: 'online' | 'reconnecting' = 'online';
  private mpOpponentOnline = true;
  private mpDeathLock = false;
  private mpEnded = false;

  // Bound handlers
  private handleResizeBound: () => void;
  private handleKeyDownBound: (e: KeyboardEvent) => void;
  private handleKeyUpBound: (e: KeyboardEvent) => void;
  private handleMouseMoveBound: (e: MouseEvent) => void;
  private handleMouseDownBound: (e: MouseEvent) => void;
  private handleMouseUpBound: (e: MouseEvent) => void;
  private handleWheelBound: (e: WheelEvent) => void;
  private handleLockChangeBound: () => void;
  private handleContextMenuBound: (e: MouseEvent) => void;
  private handleGamepadConnectedBound: (e: GamepadEvent) => void;
  private handleGamepadDisconnectedBound: (e: GamepadEvent) => void;

  constructor(
    container: HTMLElement,
    matchConfig: MatchConfig,
    saveData: PlayerSaveData,
    callbacks: {
      onHudUpdate: (hud: HudSnapshot) => void;
      onMatchEnd: (summary: MatchResultSummary) => void;
      onPointerLockChange: (locked: boolean) => void;
    }
  ) {
    this.container = container;
    this.matchConfig = matchConfig;
    this.saveData = saveData;
    this.onHudUpdate = callbacks.onHudUpdate;
    this.onMatchEnd = callbacks.onMatchEnd;
    this.onPointerLockChange = callbacks.onPointerLockChange;

    this.isSoftwareGl = detectSoftwareWebGL();
    const quality = saveData.settings.graphicsQuality;
    const shadowsEnabled = saveData.settings.shadowsEnabled && !this.isSoftwareGl;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && quality !== 'desempenho',
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setPixelRatio(
      this.isSoftwareGl
        ? 1
        : quality === 'alta'
          ? Math.min(window.devicePixelRatio, 1.5)
          : 1
    );
    this.renderer.shadowMap.enabled = shadowsEnabled;
    this.renderer.shadowMap.type =
      quality === 'alta' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    if (shadowsEnabled && matchConfig.mode === 'battle_royale') {
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    const capAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.maxAniso = quality === 'alta' ? Math.min(4, capAniso) : quality === 'media' ? Math.min(2, capAniso) : 1;
    const isBrMode = matchConfig.mode === 'battle_royale';
    const shadowMapSize = isBrMode
      ? quality === 'alta'
        ? 1024
        : 512
      : quality === 'alta'
        ? 2048
        : quality === 'media'
          ? 1024
          : 512;

    this.sharedTracerGeo = new THREE.CylinderGeometry(1, 1, 1, 5);
    this.sharedTracerGeo.rotateX(Math.PI / 2);
    this.sharedTracerLightMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.55,
    });
    this.sharedTracerHeavyMat = new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0.8,
    });
    this.sharedCasingGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.032, 6);
    this.sharedCasingMat = new THREE.MeshStandardMaterial({
      color: '#d4a024',
      metalness: 0.9,
      roughness: 0.2,
    });
    this.sharedSparkGeo = new THREE.BoxGeometry(0.036, 0.036, 0.036);
    this.sharedSparkMatA = new THREE.MeshBasicMaterial({ color: '#fef08a' });
    this.sharedSparkMatB = new THREE.MeshBasicMaterial({ color: '#fb923c' });
    this.sharedBloodMat = new THREE.MeshBasicMaterial({ color: '#b91c1c' });
    this.sharedSmokeGeo = new THREE.SphereGeometry(0.042, 6, 6);
    this.sharedSmokeMat = new THREE.MeshBasicMaterial({
      color: '#cbd5e1',
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    this.sharedDecalGeo = new THREE.CircleGeometry(0.058, 8);
    this.sharedDecalMat = new THREE.MeshBasicMaterial({
      color: '#0f1014',
      transparent: true,
      opacity: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      depthWrite: false,
    });
    this.sharedGrenadeGeo = new THREE.SphereGeometry(0.12, 8, 8);
    this.sharedGrenadeMat = new THREE.MeshStandardMaterial({
      color: '#f97316',
      emissive: new THREE.Color('#ea580c'),
      emissiveIntensity: 1.5,
    });
    this.sharedExplosionGeo = new THREE.SphereGeometry(1, 12, 12);
    this.sharedHitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.sharedBodyHitGeo = new THREE.BoxGeometry(0.68, 1.15, 0.48);
    this.sharedHeadHitGeo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
    this.sharedLootRingGeo = new THREE.RingGeometry(0.42, 0.56, 20);
    this.sharedLootShimmerGeo = new THREE.CylinderGeometry(0.14, 0.34, 1.35, 10, 1, true);
    this.sharedLootShimmerAirGeo = new THREE.CylinderGeometry(0.14, 0.34, 28, 10, 1, true);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(saveData.settings.fov, aspect, 0.025, 360);
    this.scene.add(this.camera);

    // Studio IBL reflections for realistic metallic firearms & armor
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // First-person weapon rig attached to camera
    this.camera.add(this.weaponRig);
    this.muzzleFlashMesh = new THREE.Group();
    const flashCoreMat = new THREE.MeshBasicMaterial({
      color: '#fef9c3',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const flashSpikeMat = new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const flashCore = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), flashCoreMat);
    const flashCone = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.14, 6), flashSpikeMat);
    flashCone.rotation.x = -Math.PI / 2;
    flashCone.position.z = -0.065;
    this.muzzleFlashMesh.add(flashCore, flashCone);
    for (let f = 0; f < 3; f++) {
      const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.048), flashSpikeMat);
      fin.rotation.z = (f * Math.PI) / 3;
      this.muzzleFlashMesh.add(fin);
    }
    this.muzzleFlashMesh.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData.noBulletBlock = true;
        obj.raycast = () => {};
      }
    });
    this.muzzleFlashMesh.visible = false;
    this.weaponRig.add(this.muzzleFlashMesh);

    this.muzzleLight = new THREE.PointLight('#fbbf24', 0, 14);
    this.weaponRig.add(this.muzzleLight);

    // Build selected 3D map (expanded bounds in Battle Royale)
    const isBrIndoor =
      matchConfig.mapId === 'galpao_industrial' || matchConfig.mapId === 'instalacao_secreta';
    const boundsOverride =
      matchConfig.mode === 'battle_royale' && !isBrIndoor ? 64 : undefined;
    this.builtMap = buildMap(
      matchConfig.mapId,
      this.scene,
      this.maxAniso,
      shadowsEnabled,
      matchConfig.mode === 'treinamento',
      boundsOverride,
      shadowMapSize
    );

    // Collect solid static meshes for bullet blocking (skip grass/foliage, sky, camera/weapon rig & training targets)
    const isExcludedFromWorldRaycast = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur === this.camera || cur === this.weaponRig || cur === this.muzzleFlashMesh) {
          return true;
        }
        if (cur.name === 'training_targets') {
          return true;
        }
        cur = cur.parent;
      }
      return false;
    };
    this.scene.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !obj.userData.noBulletBlock &&
        !isExcludedFromWorldRaycast(obj)
      ) {
        this.worldRaycastTargets.push(obj);
      }
    });

    // Apply operator armor bonuses
    this.computePlayerStats();
    if (matchConfig.mode === 'multiplayer_1v1') {
      this.maxHealth = 100;
      this.health = 100;
      this.maxArmor = 50;
      this.armor = 50;
      this.medkits = 1;
    }

    // Position player
    if (matchConfig.mode === 'multiplayer_1v1' && matchConfig.multiplayer) {
      const spawn = this.getMultiplayerSpawn(matchConfig.multiplayer.localSlot);
      const oppSpawn = this.getMultiplayerSpawn(matchConfig.multiplayer.localSlot === 1 ? 2 : 1);
      this.playerPos.copy(spawn);
      this.yaw = Math.atan2(-(oppSpawn.x - spawn.x), -(oppSpawn.z - spawn.z));
    } else {
      this.playerPos.copy(this.builtMap.playerSpawn);
    }
    this.camera.position.set(this.playerPos.x, this.eyeHeight, this.playerPos.z);

    // Initialize equipped weapons (Battle Royale starts with light sidearm; all primary/special guns are on the ground!)
    this.initWeapons();
    this.equipSlot(matchConfig.mode === 'battle_royale' ? 'secondary' : 'primary');

    // Initialize mode entities
    this.initMode();
    this.spawnPickups();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.handleResizeBound = this.onResize.bind(this);
    this.handleKeyDownBound = this.onKeyDown.bind(this);
    this.handleKeyUpBound = this.onKeyUp.bind(this);
    this.handleMouseMoveBound = this.onMouseMove.bind(this);
    this.handleMouseDownBound = this.onMouseDown.bind(this);
    this.handleMouseUpBound = this.onMouseUp.bind(this);
    this.handleWheelBound = this.onWheel.bind(this);
    this.handleLockChangeBound = this.onLockChange.bind(this);
    this.handleContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.handleGamepadConnectedBound = () => this.refreshGamepadConnection();
    this.handleGamepadDisconnectedBound = () => this.refreshGamepadConnection();

    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    window.addEventListener('mousemove', this.handleMouseMoveBound);
    this.renderer.domElement.addEventListener('mousedown', this.handleMouseDownBound);
    window.addEventListener('mouseup', this.handleMouseUpBound);
    window.addEventListener('wheel', this.handleWheelBound);
    document.addEventListener('pointerlockchange', this.handleLockChangeBound);
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenuBound);
    window.addEventListener('gamepadconnected', this.handleGamepadConnectedBound);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnectedBound);
    this.refreshGamepadConnection();
    if (resolveIsMobile(saveData.settings.controlMode)) {
      this.touchPlayActive = true;
    }

    audioEngine.setVolumes(saveData.settings.masterVolume, saveData.settings.sfxVolume);

    this.clock.start();
    this.pushHud();
    this.startLoop();
  }

  private computePlayerStats(): void {
    let armorBonus = 0;
    const ids = [
      this.saveData.customization.characterId,
      this.saveData.customization.outfitId,
      this.saveData.customization.helmetId,
      this.saveData.customization.gearId,
    ];
    for (const id of ids) {
      if (id === 'char_colosso') armorBonus += 15;
      if (id === 'outfit_omega') armorBonus += 10;
      if (id === 'helm_visor') armorBonus += 10;
      if (id === 'helm_cyber') armorBonus += 20;
      if (id === 'gear_assalto') armorBonus += 25;
      if (id === 'gear_titanio') armorBonus += 40;
    }

    const challenge = SPECIAL_CHALLENGES.find((c) => c.id === this.matchConfig.challengeId);
    if (challenge?.modifier === 'low_armor') {
      this.maxArmor = 0;
      this.armor = 0;
    } else {
      this.maxArmor = 50 + armorBonus;
      this.armor = this.maxArmor;
    }
  }

  private buildRuntimeWeapon(
    weaponId: string,
    overrideConfig?: WeaponLoadoutConfig
  ): WeaponRuntimeState {
    const def = getWeaponById(weaponId);
    const cfg = overrideConfig ?? this.saveData.weaponConfigs[weaponId];
    const attIds = Object.values(cfg?.attachments || {}).filter(Boolean) as string[];
    let silenced = Boolean(def.isSilent);
    let recoilMult = 1;
    let spreadMult = 1;
    let damageBonus = 0;
    let magBonus = 0;
    let adsFov = def.adsFov;
    let hasScopeOverlay = def.category === 'snipers' || Boolean(def.isAntiMateriel);
    let scopeZoomLevels = def.scopeZoomLevels ? [...def.scopeZoomLevels] : [4];

    for (const aid of attIds) {
      const att = ATTACHMENTS.find((a) => a.id === aid);
      if (!att) continue;
      if (att.statsMod.silenced) silenced = true;
      if (att.statsMod.recoil) recoilMult += att.statsMod.recoil;
      if (att.statsMod.accuracy) spreadMult *= Math.max(0.55, 1 - att.statsMod.accuracy * 0.012);
      if (att.statsMod.damage) damageBonus += att.statsMod.damage;
      if (att.statsMod.magBonus) magBonus += att.statsMod.magBonus;
      if (att.statsMod.adsFovBonus) adsFov = Math.max(14, adsFov + att.statsMod.adsFovBonus);
      if (att.id === 'mira_acog') {
        hasScopeOverlay = true;
        if (!def.scopeZoomLevels) {
          scopeZoomLevels = [4];
        } else if (!scopeZoomLevels.includes(12)) {
          scopeZoomLevels.push(12);
        }
      }
    }

    const magSize = Math.round(def.magSize * (1 + magBonus));
    return {
      def,
      magSize,
      ammoInMag: magSize,
      reserveAmmo: def.reserveAmmo,
      silenced,
      recoilMult: Math.max(0.4, recoilMult),
      spreadMult,
      damageBonus,
      adsFov,
      hasScopeOverlay,
      scopeZoomLevels,
      scopeZoomIndex: 0,
      visualConfig: cfg,
    };
  }

  private initWeapons(): void {
    const knifeId = this.saveData.equippedSlots.knife || 'faca_tatica';
    this.slots.knife = this.buildRuntimeWeapon(knifeId);

    if (this.matchConfig.mode === 'battle_royale') {
      // Drop into Battle Royale like Free Fire: light starter pistol + knife; primary/special guns are on the ground!
      this.slots.primary = undefined;
      this.slots.special = undefined;
      const starter = this.buildRuntimeWeapon('p9_tatica');
      starter.reserveAmmo = 45;
      this.slots.secondary = starter;
      this.armor = 25;
      this.maxArmor = 120;
      this.medkits = 1;
      return;
    }
    const eq = this.saveData.equippedSlots;
    this.slots.primary = this.buildRuntimeWeapon(eq.primary || 'ar15_vanguarda');
    this.slots.secondary = this.buildRuntimeWeapon(eq.secondary || 'p9_tatica');
    if (eq.special) {
      this.slots.special = this.buildRuntimeWeapon(eq.special);
    }
  }

  private equipSlot(slot: 'primary' | 'secondary' | 'special' | 'knife'): void {
    const w = this.slots[slot];
    if (!w) return;
    this.activeSlot = slot;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.isAds = false;
    this.inspectTimer = 0;
    this.knifeSwingTimer = 0;
    this.switchDip = w.def.isMelee ? 0.18 : 0.26;
    if (w.def.isMelee) {
      this.knifeDrawTimer = w.def.id === 'faca_borboleta' || w.def.id === 'faca_karambit' ? 0.48 : 0.26;
      audioEngine.playKnifeDraw(w.def.id);
    } else {
      this.knifeDrawTimer = 0;
      audioEngine.playWeaponDraw();
    }

    if (this.currentWeaponGroup) {
      this.weaponRig.remove(this.currentWeaponGroup);
    }
    const cfg = w.visualConfig ?? this.saveData.weaponConfigs[w.def.id];
    this.currentWeaponGroup = buildWeaponModel(w.def.id, cfg, this.maxAniso, true);
    // Prevent weapon shadows from flickering on player camera
    this.currentWeaponGroup.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        c.castShadow = false;
      }
    });
    this.weaponRig.add(this.currentWeaponGroup);
  }

  private initMode(): void {
    const mode = this.matchConfig.mode;
    if (mode === 'battle_royale') {
      this.initBattleRoyale();
    } else if (mode === 'campanha') {
      const mission =
        CAMPAIGN_MISSIONS.find((m) => m.id === this.matchConfig.missionId) ?? CAMPAIGN_MISSIONS[0];
      this.targetKillGoal = mission.enemyCount;
      this.timeLimit = mission.timeLimitSec;
      this.spawnWaveEnemies(Math.min(6, this.targetKillGoal));
    } else if (mode === 'desafios') {
      const ch =
        SPECIAL_CHALLENGES.find((c) => c.id === this.matchConfig.challengeId) ??
        SPECIAL_CHALLENGES[0];
      this.targetKillGoal = ch.enemyCount;
      this.timeLimit = ch.timeLimitSec;
      this.spawnWaveEnemies(Math.min(6, this.targetKillGoal));
    } else if (mode === 'sobrevivencia') {
      this.wave = 1;
      this.targetKillGoal = 5;
      this.spawnWaveEnemies(5);
    } else if (mode === 'treinamento') {
      this.spawnTrainingTargets();
    } else if (mode === 'livre') {
      if (this.matchConfig.freeRoamHostiles) {
        this.spawnWaveEnemies(5);
      }
    } else if (mode === 'multiplayer_1v1') {
      this.initMultiplayer1v1();
    }
  }

  private getMultiplayerSpawn(slot: 1 | 2): THREE.Vector3 {
    if (slot === 1) {
      const s = this.builtMap.playerSpawn.clone();
      this.resolveCircleAABB(s, 0.55, 1.8);
      return s;
    }
    const candidates = this.builtMap.enemySpawns;
    let best = new THREE.Vector3(0, 0, -28);
    let maxDist = -1;
    for (const c of candidates) {
      const d = c.distanceTo(this.builtMap.playerSpawn);
      if (d > maxDist) {
        maxDist = d;
        best = c.clone();
      }
    }
    this.resolveCircleAABB(best, 0.55, 1.8);
    return best;
  }

  private initMultiplayer1v1(): void {
    const mp = this.matchConfig.multiplayer;
    if (!mp) return;

    this.mpHostKills = mp.initialHostKills ?? 0;
    this.mpGuestKills = mp.initialGuestKills ?? 0;
    this.kills = mp.localSlot === 1 ? this.mpHostKills : this.mpGuestKills;

    const oppSlot: 1 | 2 = mp.localSlot === 1 ? 2 : 1;
    const oppSpawn = this.getMultiplayerSpawn(oppSlot);
    const oppWeaponId = mp.opponentLoadout?.weaponId || 'ar15_vanguarda';
    const oppSkinId = mp.opponentLoadout?.skinId || 'skin_padrao';
    const oppCust = mp.opponentLoadout?.customization ?? {
      characterId: 'char_vanguarda',
      outfitId: 'outfit_padrao',
      helmetId: 'helm_visor',
      gearId: 'gear_assalto',
      camoId: 'camo_padrao',
    };

    const parts = buildOperatorModel(
      oppCust,
      oppWeaponId,
      { skinId: oppSkinId, attachments: {} },
      this.maxAniso,
      { armorHex: '#334155', visorHex: '#ef4444' }
    );
    parts.root.position.copy(oppSpawn);

    const hitMeshes: THREE.Mesh[] = [];
    const bodyHit = new THREE.Mesh(this.sharedBodyHitGeo, this.sharedHitMat);
    bodyHit.position.set(0, 0.95, 0);
    bodyHit.userData = { remotePlayer: true, isHead: false };
    parts.root.add(bodyHit);
    hitMeshes.push(bodyHit);

    const headHit = new THREE.Mesh(this.sharedHeadHitGeo, this.sharedHitMat);
    headHit.position.set(0, 1.72, 0);
    headHit.userData = { remotePlayer: true, isHead: true };
    parts.root.add(headHit);
    hitMeshes.push(headHit);

    const markerMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: '#ef4444' })
    );
    markerMesh.position.set(0, 2.22, 0);
    parts.root.add(markerMesh);

    const oppYaw = Math.atan2(-(this.playerPos.x - oppSpawn.x), -(this.playerPos.z - oppSpawn.z));
    parts.root.rotation.y = oppYaw + Math.PI;
    this.scene.add(parts.root);

    this.remotePlayer = {
      userId: mp.opponentUserId,
      nickname: mp.opponentNickname,
      group: parts.root,
      weaponMount: parts.weaponMount,
      legs: [parts.leftLeg, parts.rightLeg],
      torso: parts.torso,
      hitMeshes,
      position: oppSpawn.clone(),
      targetPos: oppSpawn.clone(),
      yaw: oppYaw,
      targetYaw: oppYaw,
      pitch: 0,
      targetPitch: 0,
      crouch: false,
      sprint: false,
      ads: false,
      hp: 100,
      armor: 50,
      alive: true,
      walkPhase: 0,
      hitFlashTimer: 0,
      currentWeaponId: oppWeaponId,
      currentSkinId: oppSkinId,
      lastSeq: 0,
      markerMesh,
    };

    this.mpSession = createMatchRealtimeSession(mp.roomId, mp.localUserId, mp.opponentUserId, {
      onRemoteState: (pkt) => this.handleRemoteState(pkt),
      onRemoteFire: (pkt) => this.handleRemoteFire(pkt),
      onRemoteHit: (pkt) => this.handleRemoteHit(pkt),
      onRemoteEliminated: (pkt) => this.handleRemoteEliminated(pkt),
      onRemoteRespawn: () => this.handleRemoteRespawn(),
      onMatchDbUpdate: (match) => this.handleMatchDbUpdate(match),
      onOpponentPresence: (online) => {
        this.mpOpponentOnline = online;
      },
      onConnectionStatus: (status) => {
        this.mpConnectionStatus = status;
      },
    });
  }

  private initBattleRoyale(): void {
    const b = this.builtMap.bounds;
    this.brTotalPlayers = 20;
    this.brZonePhase = 1;
    this.brZoneTimer = 18;
    this.brZoneShrinking = false;
    this.brSafeX = 0;
    this.brSafeZ = 0;
    this.brSafeRadius = b + 6;
    this.brPrevX = 0;
    this.brPrevZ = 0;
    this.brPrevRadius = b + 6;
    this.brNextX = (Math.random() - 0.5) * 18;
    this.brNextZ = (Math.random() - 0.5) * 18;
    this.brNextRadius = Math.round(b * 0.66);

    // Visible 3D Storm / Gas Barrier Cylinder
    const stormGeo = new THREE.CylinderGeometry(1, 1, 34, 48, 1, true);
    const stormMat = new THREE.MeshBasicMaterial({
      color: '#0ea5e9',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.brZoneMesh = new THREE.Mesh(stormGeo, stormMat);
    this.brZoneMesh.position.set(this.brSafeX, 17, this.brSafeZ);
    this.brZoneMesh.scale.set(this.brSafeRadius, 1, this.brSafeRadius);
    this.scene.add(this.brZoneMesh);

    // Spawn 19 AI Battle Royale competitors around the arena
    this.spawnBattleRoyaleBots(19);

    // Free Fire style ground weapons right near player drop (6m-14m) + 34 more across the arena (zero level locks!)
    const floorWeapons = WEAPONS.filter((w) => w.id !== 'p9_tatica' && w.slotType !== 'knife');
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + 0.35;
      const dist = 5.5 + (i % 2) * 3.5;
      const nearPos = new THREE.Vector3(
        this.playerPos.x + Math.cos(ang) * dist,
        0,
        this.playerPos.z + Math.sin(ang) * dist
      );
      this.resolveCircleAABB(nearPos, 0.7, 1.0);
      const starterChoices = ['ar15_vanguarda', 'mp9_relampago', 'm870_trovao', 'ak74_fantasma'];
      this.spawnBrLoot(nearPos, 'weapon', starterChoices[i]);
    }

    for (let i = 0; i < 34; i++) {
      const ang = (i / 34) * Math.PI * 2 + Math.random() * 0.2;
      const dist = 10 + Math.random() * (b - 15);
      const pos = new THREE.Vector3(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
      this.resolveCircleAABB(pos, 0.7, 1.0);
      const roll = Math.random();
      if (roll < 0.62) {
        const w = floorWeapons[i % floorWeapons.length];
        this.spawnBrLoot(pos, 'weapon', w.id);
      } else if (roll < 0.78) {
        this.spawnBrLoot(pos, 'armor');
      } else if (roll < 0.9) {
        this.spawnBrLoot(pos, 'medkit');
      } else {
        this.spawnBrLoot(pos, 'ammo');
      }
    }
  }

  private spawnBrLoot(
    pos: THREE.Vector3,
    kind: BrLootItem['kind'],
    weaponId?: string,
    isAirdrop = false
  ): void {
    const grp = new THREE.Group();
    grp.position.set(pos.x, 0, pos.z);

    let label = 'Caixa de Munição';
    let color = '#f59e0b';
    if (kind === 'weapon' && weaponId) {
      const wDef = getWeaponById(weaponId);
      label = `${wDef.name} (${wDef.caliber})`;
      color = isAirdrop
        ? '#facc15'
        : wDef.category === 'snipers' || wDef.slotType === 'special'
          ? '#a855f7'
          : wDef.category === 'rifles' || wDef.category === 'metralhadoras'
            ? '#38bdf8'
            : '#10b981';
    } else if (kind === 'armor') {
      label = isAirdrop ? 'Colete Blindado Nv. 3 (+70)' : 'Colete Tático (+40)';
      color = '#38bdf8';
    } else if (kind === 'medkit') {
      label = 'Kit Médico (+1)';
      color = '#ef4444';
    }

    const getLootMat = (hex: string, opacity: number) => {
      const key = `${hex}_${opacity}`;
      let mat = this.sharedLootMatCache.get(key);
      if (!mat) {
        mat = new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        this.sharedLootMatCache.set(key, mat);
      }
      return mat;
    };

    // Glowing Free Fire style ground loot aura ring + faint pillar shimmer
    const ringMesh = new THREE.Mesh(this.sharedLootRingGeo, getLootMat(color, 0.78));
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.03;
    grp.add(ringMesh);

    const shimmer = new THREE.Mesh(
      isAirdrop ? this.sharedLootShimmerAirGeo : this.sharedLootShimmerGeo,
      getLootMat(color, isAirdrop ? 0.28 : 0.14)
    );
    shimmer.position.y = isAirdrop ? 14 : 0.7;
    grp.add(shimmer);

    if (isAirdrop) {
      const crate = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 0.85, 1.15),
        new THREE.MeshStandardMaterial({
          color: '#ca8a04',
          roughness: 0.38,
          metalness: 0.52,
          emissive: new THREE.Color('#facc15'),
          emissiveIntensity: 0.25,
        })
      );
      crate.position.y = 0.44;
      grp.add(crate);
    } else if (kind === 'weapon' && weaponId) {
      // Real 3D weapon model physically lying on the ground!
      const gunMesh = buildWeaponModel(weaponId, undefined, this.maxAniso, false);
      gunMesh.scale.setScalar(1.38);
      gunMesh.position.set(0, 0.28, 0);
      gunMesh.rotation.set(0.16, 0, Math.PI * 0.42);
      grp.add(gunMesh);
    } else if (kind === 'armor') {
      const vestMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.44, 0.46, 0.24),
        new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.45, metalness: 0.35 })
      );
      vestMesh.position.y = 0.28;
      vestMesh.rotation.x = 0.35;
      grp.add(vestMesh);
    } else if (kind === 'medkit') {
      const kitBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.18, 0.32),
        new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.35 })
      );
      kitBox.position.y = 0.22;
      const crossA = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.04, 0.07),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      crossA.position.y = 0.32;
      const crossB = new THREE.Mesh(
        new THREE.BoxGeometry(0.07, 0.04, 0.22),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      crossB.position.y = 0.32;
      grp.add(kitBox, crossA, crossB);
    } else {
      const ammoBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.24, 0.26),
        new THREE.MeshStandardMaterial({ color: '#3f4d36', roughness: 0.55, metalness: 0.25 })
      );
      ammoBox.position.y = 0.22;
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(0.41, 0.05, 0.27),
        new THREE.MeshBasicMaterial({ color: '#facc15' })
      );
      band.position.y = 0.25;
      grp.add(ammoBox, band);
    }

    this.scene.add(grp);
    this.brLoot.push({
      id: this.brLootSeq++,
      kind,
      weaponId,
      label,
      position: new THREE.Vector3(pos.x, 0, pos.z),
      mesh: grp,
      isAirdrop,
    });
  }

  private spawnBattleRoyaleBots(count: number): void {
    const diff = DIFFICULTIES.find((d) => d.id === this.matchConfig.difficulty) ?? DIFFICULTIES[1];
    const callsigns = [
      'Viper', 'Sombra', 'Falcão', 'Titã', 'Alfa', 'Bravo', 'Cobra', 'Lobo', 'Raptor', 'Nômade',
      'Fúria', 'Espectro', 'Kodiak', 'Valkiria', 'Delta', 'Onyx', 'Mantis', 'Jaguar', 'Sentinel',
    ];
    const b = this.builtMap.bounds - 5;

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.2;
      const dist = 22 + Math.random() * Math.max(16, b - 24);
      const spawnPos = new THREE.Vector3(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);
      // Avoid spawning right beside player
      if (spawnPos.distanceTo(this.playerPos) < 18) {
        spawnPos.set(-spawnPos.x, 0, -spawnPos.z);
      }
      this.resolveCircleAABB(spawnPos, 0.55, 1.8);

      const roll = Math.random();
      const type: EnemyActor['type'] =
        roll > 0.85 ? 'pesado' : roll > 0.65 ? 'sniper' : roll > 0.3 ? 'assaltante' : 'patrulheiro';
      const maxHp = Math.round((type === 'pesado' ? 145 : 105) * diff.enemyHealthMult);
      const speed = type === 'pesado' ? 3.8 : 4.7;
      const damage = (type === 'sniper' ? 18 : type === 'pesado' ? 13 : 10) * diff.enemyDamageMult;

      const palette = ['#334155', '#3f3f46', '#365314', '#451a03', '#1e293b'][i % 5];
      const parts = buildOperatorModel(
        {
          characterId: i % 3 === 0 ? 'char_colosso' : i % 2 === 0 ? 'char_espectro' : 'char_vanguarda',
          outfitId: 'outfit_padrao',
          helmetId: type === 'pesado' ? 'helm_cyber' : 'helm_visor',
          gearId: type === 'pesado' ? 'gear_titanio' : 'gear_assalto',
          camoId: 'camo_padrao',
        },
        type === 'sniper' ? 'm24_sentinela' : type === 'pesado' ? 'scar_tempestade' : 'ak74_fantasma',
        undefined,
        this.maxAniso,
        { armorHex: palette, visorHex: '#f97316' }
      );

      const id = this.nextEnemyId++;
      parts.root.position.copy(spawnPos);
      const hitMeshes: THREE.Mesh[] = [];
      const bodyHit = new THREE.Mesh(this.sharedBodyHitGeo, this.sharedHitMat);
      bodyHit.position.set(0, 0.95, 0);
      bodyHit.userData = { enemyId: id, isHead: false };
      parts.root.add(bodyHit);
      hitMeshes.push(bodyHit);

      const headHit = new THREE.Mesh(this.sharedHeadHitGeo, this.sharedHitMat);
      headHit.position.set(0, 1.72, 0);
      headHit.userData = { enemyId: id, isHead: true };
      parts.root.add(headHit);
      hitMeshes.push(headHit);

      this.scene.add(parts.root);
      this.enemies.push({
        id,
        type,
        label: `${callsigns[i % callsigns.length]}-${String(i + 1).padStart(2, '0')}`,
        group: parts.root,
        hitMeshes,
        position: spawnPos.clone(),
        velocity: new THREE.Vector3(),
        yaw: Math.random() * Math.PI * 2,
        hp: maxHp,
        maxHp,
        speed,
        damage,
        accuracy: diff.enemyAccuracy * 0.92,
        fireCooldown: 0.6 + Math.random() * 0.9,
        state: 'patrol',
        patrolIndex: i % this.builtMap.patrolPoints.length,
        alertTimer: 0,
        reactionDelay: diff.reactionTime,
        targetCover: null,
        coverTimer: 0,
        walkPhase: Math.random() * Math.PI * 2,
        hitFlashTimer: 0,
        legs: [parts.leftLeg, parts.rightLeg],
        torso: parts.torso,
        aiScanTimer: Math.random() * 0.25,
        cachedCanSeePlayer: false,
        cachedTargetBot: null,
        cachedTargetBotDist: Infinity,
        shadowActive: true,
      });
    }
  }

  private spawnPickups(): void {
    for (const spot of this.builtMap.pickupSpots) {
      const grp = new THREE.Group();
      grp.position.copy(spot.position);
      const color =
        spot.type === 'health' ? '#ef4444' : spot.type === 'armor' ? '#3b82f6' : '#f59e0b';
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.38, 0.55),
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.35,
          metalness: 0.4,
          emissive: new THREE.Color(color),
          emissiveIntensity: 0.35,
        })
      );
      const cross = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.42, 0.28),
        new THREE.MeshBasicMaterial({ color: '#ffffff' })
      );
      grp.add(box, cross);
      this.scene.add(grp);
      this.pickups.push({
        mesh: grp,
        position: spot.position.clone(),
        type: spot.type,
        respawnTimer: 0,
      });
    }
  }

  private spawnTrainingTargets(): void {
    if (!this.builtMap.trainingTargetsRoot) return;
    const root = this.builtMap.trainingTargetsRoot;
    const positions: Array<{ x: number; z: number; moveAmp: number; moveSpeed: number }> = [
      { x: -12, z: 16, moveAmp: 0, moveSpeed: 0 },
      { x: 0, z: 14, moveAmp: 0, moveSpeed: 0 },
      { x: 12, z: 16, moveAmp: 0, moveSpeed: 0 },
      { x: -16, z: 2, moveAmp: 3.5, moveSpeed: 1.4 },
      { x: 16, z: 2, moveAmp: 3.5, moveSpeed: 1.8 },
      { x: -8, z: -12, moveAmp: 4.5, moveSpeed: 2.1 },
      { x: 8, z: -12, moveAmp: 4.5, moveSpeed: 2.4 },
      { x: 0, z: -24, moveAmp: 6.0, moveSpeed: 2.6 },
    ];

    positions.forEach((cfg, idx) => {
      const grp = new THREE.Group();
      grp.position.set(cfg.x, 0, cfg.z);

      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.08, 1.0, 8),
        new THREE.MeshStandardMaterial({ color: '#3f3f46', metalness: 0.7, roughness: 0.4 })
      );
      post.position.y = 0.5;
      grp.add(post);

      const bodyMat = new THREE.MeshStandardMaterial({ color: '#e4e4e7', roughness: 0.5 });
      const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.88, 0.12), bodyMat);
      bodyMesh.position.y = 1.25;
      bodyMesh.userData = { trainingTargetId: idx + 1, isHead: false };
      grp.add(bodyMesh);

      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.14, 16),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 1.32, 0);
      grp.add(ring);

      const headMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.14, 16),
        new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.4 })
      );
      headMesh.rotation.x = Math.PI / 2;
      headMesh.position.y = 1.88;
      headMesh.userData = { trainingTargetId: idx + 1, isHead: true };
      grp.add(headMesh);

      root.add(grp);
      this.trainingTargets.push({
        id: idx + 1,
        group: grp,
        bodyMesh,
        headMesh,
        baseX: cfg.x,
        baseZ: cfg.z,
        moveAmp: cfg.moveAmp,
        moveSpeed: cfg.moveSpeed,
        downTimer: 0,
      });
    });
  }

  private spawnWaveEnemies(count: number): void {
    const diff = DIFFICULTIES.find((d) => d.id === this.matchConfig.difficulty) ?? DIFFICULTIES[1];
    const ch = SPECIAL_CHALLENGES.find((c) => c.id === this.matchConfig.challengeId);

    for (let i = 0; i < count; i++) {
      const spawnBase =
        this.builtMap.enemySpawns[(this.totalSpawnedThisMode + i) % this.builtMap.enemySpawns.length];
      const spawnPos = spawnBase.clone();
      spawnPos.x += (Math.random() - 0.5) * 4;
      spawnPos.z += (Math.random() - 0.5) * 4;

      let type: EnemyActor['type'] = 'patrulheiro';
      if (ch?.modifier === 'heavy_assault') {
        type = 'pesado';
      } else if (
        this.matchConfig.missionId === 'op_07' &&
        this.totalSpawnedThisMode + i === this.targetKillGoal - 1
      ) {
        type = 'comandante';
      } else {
        const roll = Math.random();
        if (roll > 0.85) type = 'pesado';
        else if (roll > 0.65) type = 'sniper';
        else if (roll > 0.35) type = 'assaltante';
      }

      const hpBase =
        type === 'comandante'
          ? 280
          : type === 'pesado'
            ? 175
            : type === 'sniper'
              ? 85
              : type === 'assaltante'
                ? 110
                : 90;
      const maxHp = Math.round(hpBase * diff.enemyHealthMult * (1 + (this.wave - 1) * 0.1));
      const speed = type === 'pesado' || type === 'comandante' ? 3.2 : type === 'sniper' ? 3.6 : 4.5;
      const damage =
        (type === 'sniper' ? 22 : type === 'comandante' ? 18 : type === 'pesado' ? 14 : 10) *
        diff.enemyDamageMult;

      const enemyColor =
        type === 'comandante'
          ? '#7f1d1d'
          : type === 'pesado'
            ? '#3f3f46'
            : type === 'sniper'
              ? '#1e293b'
              : '#44403c';
      const visorHex =
        type === 'comandante'
          ? '#facc15'
          : type === 'pesado'
            ? '#f97316'
            : type === 'sniper'
              ? '#38bdf8'
              : '#ef4444';

      const parts = buildOperatorModel(
        {
          characterId: type === 'pesado' ? 'char_colosso' : 'char_vanguarda',
          outfitId: 'outfit_padrao',
          helmetId: type === 'pesado' || type === 'comandante' ? 'helm_cyber' : 'helm_visor',
          gearId: type === 'pesado' ? 'gear_titanio' : 'gear_assalto',
          camoId: 'camo_padrao',
        },
        type === 'sniper' ? 'm24_sentinela' : type === 'pesado' ? 'm249_tita' : 'ak74_fantasma',
        undefined,
        this.maxAniso,
        { armorHex: enemyColor, visorHex }
      );

      const id = this.nextEnemyId++;
      parts.root.position.copy(spawnPos);
      if (type === 'pesado' || type === 'comandante') {
        parts.root.scale.setScalar(1.16);
      }

      // Dedicated invisible accurate hitboxes for body and head
      const hitMeshes: THREE.Mesh[] = [];
      const bodyHit = new THREE.Mesh(this.sharedBodyHitGeo, this.sharedHitMat);
      bodyHit.position.set(0, 0.95, 0);
      bodyHit.userData = { enemyId: id, isHead: false };
      parts.root.add(bodyHit);
      hitMeshes.push(bodyHit);

      const headHit = new THREE.Mesh(this.sharedHeadHitGeo, this.sharedHitMat);
      headHit.position.set(0, 1.72, 0);
      headHit.userData = { enemyId: id, isHead: true };
      parts.root.add(headHit);
      hitMeshes.push(headHit);

      this.scene.add(parts.root);

      const labelMap = {
        patrulheiro: 'Patrulheiro',
        assaltante: 'Assaltante',
        pesado: 'Blindado Pesado',
        sniper: 'Atirador de Elite',
        comandante: 'Comandante Eclipse',
      };

      this.enemies.push({
        id,
        type,
        label: labelMap[type],
        group: parts.root,
        hitMeshes,
        position: spawnPos.clone(),
        velocity: new THREE.Vector3(),
        yaw: Math.random() * Math.PI * 2,
        hp: maxHp,
        maxHp,
        speed,
        damage,
        accuracy: diff.enemyAccuracy,
        fireCooldown: 0.6 + Math.random() * 0.8,
        state: 'patrol',
        patrolIndex: i % this.builtMap.patrolPoints.length,
        alertTimer: 0,
        reactionDelay: diff.reactionTime,
        targetCover: null,
        coverTimer: 0,
        walkPhase: Math.random() * Math.PI * 2,
        hitFlashTimer: 0,
        legs: [parts.leftLeg, parts.rightLeg],
        torso: parts.torso,
        aiScanTimer: Math.random() * 0.12,
        cachedCanSeePlayer: false,
        cachedTargetBot: null,
        cachedTargetBotDist: Infinity,
        shadowActive: true,
      });
    }
    this.totalSpawnedThisMode += count;
  }

  public requestPointerLock(): void {
    audioEngine.unlock();
    this.gamepadPlayActive = false;
    this.touchPlayActive = false;
    if (this.matchStatus === 'paused') {
      this.matchStatus = 'playing';
    }
    this.renderer.domElement.requestPointerLock?.();
  }

  public startWithGamepad(): void {
    audioEngine.unlock();
    this.gamepadPlayActive = true;
    this.gamepadLastUsed = true;
    this.touchPlayActive = false;
    this.matchStatus = 'playing';
    this.pushHud();
  }

  public startWithTouch(): void {
    audioEngine.unlock();
    this.touchPlayActive = true;
    this.gamepadPlayActive = false;
    this.matchStatus = 'playing';
    this.pushHud();
  }

  public setTouchMove(strafe: number, forward: number, sprint: boolean): void {
    this.touchStrafe = THREE.MathUtils.clamp(strafe, -1, 1);
    this.touchForward = THREE.MathUtils.clamp(forward, -1, 1);
    this.touchSprint = sprint;
  }

  public addTouchLook(dx: number, dy: number): void {
    if (this.matchStatus !== 'playing') return;
    const w = this.slots[this.activeSlot];
    const zoomFactor =
      this.isAds && w?.hasScopeOverlay
        ? 1 / Math.max(1, w.scopeZoomLevels[w.scopeZoomIndex] * 0.55)
        : this.isAds
          ? 0.55
          : 1;
    const sens = 0.0038 * (this.saveData.settings.touchSensitivity ?? 1.0) * zoomFactor;
    const inv = this.saveData.settings.invertY ? -1 : 1;
    this.yaw -= dx * sens;
    this.pitch -= dy * sens * inv;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI * 0.47, Math.PI * 0.47);
  }

  public setTouchFire(firing: boolean): void {
    if (this.touchFiring && !firing) {
      this.semiAutoReleased = true;
    }
    this.touchFiring = firing;
  }

  public toggleTouchAds(): void {
    if (this.matchStatus !== 'playing') return;
    const w = this.slots[this.activeSlot];
    if (w?.def.isMelee) {
      this.tryKnifeAttack(true);
      return;
    }
    this.isAds = !this.isAds;
    if (this.isAds) this.inspectTimer = 0;
  }

  public triggerTouchJump(): void {
    this.touchJumpQueued = true;
  }

  public toggleTouchCrouch(): void {
    if (
      this.touchSprint &&
      this.touchForward > 0.4 &&
      this.isGrounded &&
      this.slideTimer <= 0 &&
      this.slideCooldown <= 0 &&
      !this.isAds
    ) {
      this.slideTimer = 0.42;
      this.slideCooldown = 1.1;
      this.slideDirX = -Math.sin(this.yaw);
      this.slideDirZ = -Math.cos(this.yaw);
      this.touchCrouch = false;
    } else {
      this.touchCrouch = !this.touchCrouch;
    }
  }

  public triggerTouchReload(): void {
    this.startReload();
  }

  public triggerTouchInteract(): void {
    this.pickupBrLoot();
  }

  public triggerTouchMedkit(): void {
    this.useMedkit();
  }

  public triggerTouchInspect(): void {
    this.triggerInspect();
  }

  public cycleTouchScopeZoom(): void {
    const w = this.slots[this.activeSlot];
    if (this.isAds && w?.hasScopeOverlay && w.scopeZoomLevels.length > 1) {
      w.scopeZoomIndex = (w.scopeZoomIndex + 1) % w.scopeZoomLevels.length;
      audioEngine.playUiClick();
    }
  }

  public equipTouchSlot(slot: 'primary' | 'secondary' | 'special' | 'knife'): void {
    this.equipSlot(slot);
  }

  public cycleTouchWeapon(): void {
    this.cycleWeaponSlot(1);
  }

  public pauseGame(): void {
    if (this.matchStatus === 'playing') {
      this.matchStatus = 'paused';
      this.gamepadPlayActive = false;
      this.touchPlayActive = false;
      this.touchFiring = false;
      this.touchStrafe = 0;
      this.touchForward = 0;
      this.touchSprint = false;
      this.gpFiring = false;
      this.gpAds = false;
      this.isMouseDown = false;
      this.isAds = false;
      document.exitPointerLock?.();
      this.pushHud();
    }
  }

  public resumeGame(): void {
    if (this.matchStatus === 'paused') {
      this.matchStatus = 'playing';
      if (resolveIsMobile(this.saveData.settings.controlMode)) {
        this.touchPlayActive = true;
      } else if (this.gamepadLastUsed && this.gamepadConnected) {
        this.gamepadPlayActive = true;
      } else {
        this.requestPointerLock();
      }
      this.pushHud();
    }
  }

  public finishTrainingEarly(): void {
    this.endMatch(true);
  }

  public abortMatch(): void {
    this.endMatch(false);
  }

  private onResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private onLockChange(): void {
    const locked = document.pointerLockElement === this.renderer.domElement;
    this.isLocked = locked;
    this.onPointerLockChange(locked);
    if (!locked && this.matchStatus === 'playing') {
      this.isMouseDown = false;
      this.isAds = false;
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.keys[e.code] = true;
    if (this.matchStatus !== 'playing') return;

    if (e.code === 'KeyR') this.startReload();
    if (e.code === 'Digit1') this.equipSlot('primary');
    if (e.code === 'Digit2') this.equipSlot('secondary');
    if (e.code === 'Digit3') this.equipSlot('special');
    if (e.code === 'Digit4') this.equipSlot('knife');
    if (e.code === 'KeyG') this.triggerInspect();
    if (e.code === 'KeyQ') {
      const order = (['primary', 'secondary', 'special', 'knife'] as const).filter((s) =>
        Boolean(this.slots[s])
      );
      if (order.length > 1) {
        const idx = order.indexOf(this.activeSlot);
        const next = order[(idx + 1) % order.length];
        this.equipSlot(next);
      }
    }
    if (e.code === 'KeyV') this.isAds = !this.isAds;
    if (e.code === 'KeyT') {
      const w = this.slots[this.activeSlot];
      if (this.isAds && w?.hasScopeOverlay && w.scopeZoomLevels.length > 1) {
        w.scopeZoomIndex = (w.scopeZoomIndex + 1) % w.scopeZoomLevels.length;
        audioEngine.playUiClick();
      }
    }
    if (e.code === 'KeyF') this.useMedkit();
    if (e.code === 'KeyE') this.pickupBrLoot();
    if (e.code === 'KeyP') this.pauseGame();
  }

  private pickupBrLoot(explicitItem?: BrLootItem): void {
    const item = explicitItem ?? this.brNearbyLoot;
    if (!item) return;

    if (item.kind === 'weapon' && item.weaponId) {
      const newState = this.buildRuntimeWeapon(item.weaponId);
      const targetSlot: 'primary' | 'secondary' | 'special' =
        newState.def.slotType === 'special'
          ? 'special'
          : newState.def.slotType === 'secondary'
            ? 'secondary'
            : 'primary';

      // Drop previous weapon in that slot onto the ground (Free Fire style weapon swap)
      const prevWeapon = this.slots[targetSlot];
      if (prevWeapon && prevWeapon.def.id !== newState.def.id) {
        this.spawnBrLoot(
          new THREE.Vector3(this.playerPos.x + 0.65, 0, this.playerPos.z + 0.4),
          'weapon',
          prevWeapon.def.id
        );
      }
      this.slots[targetSlot] = newState;
      this.equipSlot(targetSlot);
    } else if (item.kind === 'armor') {
      const cap = item.isAirdrop ? 120 : Math.max(this.maxArmor, 100);
      this.maxArmor = Math.max(this.maxArmor, cap);
      this.armor = Math.min(this.maxArmor, this.armor + (item.isAirdrop ? 70 : 40));
    } else if (item.kind === 'medkit') {
      this.medkits = Math.min(5, this.medkits + 1);
    } else if (item.kind === 'ammo') {
      const w = this.slots[this.activeSlot] ?? this.slots.primary ?? this.slots.secondary;
      if (w) w.reserveAmmo = Math.min(w.def.reserveAmmo * 2, w.reserveAmmo + w.magSize * 3);
    }

    audioEngine.playPickup();
    this.scene.remove(item.mesh);
    const idx = this.brLoot.indexOf(item);
    if (idx !== -1) this.brLoot.splice(idx, 1);
    if (this.brNearbyLoot === item) this.brNearbyLoot = null;
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys[e.code] = false;
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.isLocked || this.matchStatus !== 'playing') return;
    const w = this.slots[this.activeSlot];
    const zoomFactor =
      this.isAds && w?.hasScopeOverlay
        ? 1 / Math.max(1, w.scopeZoomLevels[w.scopeZoomIndex] * 0.55)
        : this.isAds
          ? 0.58
          : 1;
    const sens = 0.0021 * this.saveData.settings.mouseSensitivity * zoomFactor;
    const inv = this.saveData.settings.invertY ? -1 : 1;
    this.yaw -= e.movementX * sens;
    this.pitch -= e.movementY * sens * inv;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI * 0.47, Math.PI * 0.47);
  }

  private onMouseDown(e: MouseEvent): void {
    if (this.matchStatus !== 'playing') return;
    if (this.touchPlayActive || resolveIsMobile(this.saveData.settings.controlMode)) return;
    if (!this.isLocked) {
      this.requestPointerLock();
      return;
    }
    if (e.button === 0) {
      this.isMouseDown = true;
    } else if (e.button === 2) {
      const w = this.slots[this.activeSlot];
      if (w?.def.isMelee) {
        this.tryKnifeAttack(true);
      } else {
        this.isAds = true;
        this.inspectTimer = 0;
      }
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.isMouseDown = false;
      this.semiAutoReleased = true;
    } else if (e.button === 2) {
      this.isAds = false;
    }
  }

  private onWheel(e: WheelEvent): void {
    if (!this.isLocked || this.matchStatus !== 'playing') return;
    const w = this.slots[this.activeSlot];
    if (this.isAds && w?.hasScopeOverlay && w.scopeZoomLevels.length > 1) {
      const len = w.scopeZoomLevels.length;
      w.scopeZoomIndex = (w.scopeZoomIndex + (e.deltaY < 0 ? 1 : len - 1)) % len;
      audioEngine.playUiClick();
      return;
    }
    const order = (['primary', 'secondary', 'special', 'knife'] as const).filter((s) =>
      Boolean(this.slots[s])
    );
    if (order.length > 1) {
      const idx = order.indexOf(this.activeSlot);
      const nextIdx = (idx + (e.deltaY > 0 ? 1 : order.length - 1)) % order.length;
      this.equipSlot(order[nextIdx]);
    }
  }

  private useMedkit(): void {
    if (this.medkits <= 0 || this.health >= this.maxHealth) return;
    this.medkits -= 1;
    this.health = Math.min(this.maxHealth, this.health + 45);
    audioEngine.playPickup();
  }

  private triggerInspect(): void {
    const w = this.slots[this.activeSlot];
    if (!w || this.isReloading || this.isAds || this.knifeSwingTimer > 0) return;
    this.inspectTimer = w.def.isMelee ? 1.55 : 1.7;
    if (w.def.isMelee) {
      audioEngine.playKnifeDraw(w.def.id);
    } else {
      audioEngine.playWeaponDraw();
    }
  }

  private startReload(): void {
    const w = this.slots[this.activeSlot];
    if (!w || w.def.isMelee || this.isReloading) return;
    if (w.ammoInMag >= w.magSize || w.reserveAmmo <= 0) return;
    this.isReloading = true;
    this.isAds = false;
    this.inspectTimer = 0;
    this.reloadTimer = w.def.reloadTime;
    audioEngine.playReload();
  }

  private finishReload(): void {
    const w = this.slots[this.activeSlot];
    if (!w) return;
    const needed = w.magSize - w.ammoInMag;
    const take = Math.min(needed, w.reserveAmmo);
    w.ammoInMag += take;
    w.reserveAmmo -= take;
    this.isReloading = false;
    this.reloadTimer = 0;
  }

  private tryKnifeAttack(heavy: boolean): void {
    const w = this.slots[this.activeSlot];
    if (!w || !w.def.isMelee || this.fireTimer > 0 || this.switchDip > 0.08) return;
    if (!heavy && !this.semiAutoReleased) return;
    if (!heavy) this.semiAutoReleased = false;

    this.inspectTimer = 0;
    this.knifeDrawTimer = 0;
    this.knifeSwingHeavy = heavy;
    this.knifeSwingDuration = heavy ? 0.42 : 0.28;
    this.knifeSwingTimer = this.knifeSwingDuration;
    this.fireTimer = heavy ? 0.64 : 60 / w.def.fireRate;
    this.recoilKickZ = heavy ? -0.095 : -0.045;
    this.recoilPitch += heavy ? -0.018 : -0.008;

    audioEngine.playKnifeSwing(heavy);

    _dir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    _ray.set(this.camera.position, _dir);
    _ray.far = w.def.range + (heavy ? 0.15 : 0);

    const worldHits = _ray.intersectObjects(this.worldRaycastTargets, false);
    const maxDist = worldHits.length > 0 ? worldHits[0].distance : _ray.far;

    if (this.matchConfig.mode === 'treinamento') {
      const targetMeshes: THREE.Object3D[] = [];
      for (const t of this.trainingTargets) {
        if (t.downTimer <= 0) targetMeshes.push(t.bodyMesh, t.headMesh);
      }
      const tHits = _ray.intersectObjects(targetMeshes, false);
      if (tHits.length > 0 && tHits[0].distance <= maxDist) {
        const hitObj = tHits[0].object;
        const tid = hitObj.userData.trainingTargetId as number;
        const isHead = Boolean(hitObj.userData.isHead);
        const tgt = this.trainingTargets.find((t) => t.id === tid);
        if (tgt) {
          tgt.downTimer = 1.6;
          this.trainingHits += 1;
          if (isHead) this.trainingHeadshots += 1;
          this.trainingStreak += 1;
          this.score += heavy ? 160 : 90;
          this.hitmarkerType = heavy ? 'head' : 'body';
          this.hitmarkerTimer = 0.18;
          audioEngine.playKnifeHit(heavy, false);
          return;
        }
      }
    }

    if (this.matchConfig.mode === 'multiplayer_1v1' && this.mpSession && this.matchConfig.multiplayer) {
      _dir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.mpSession.sendFire({
        userId: this.matchConfig.multiplayer.localUserId,
        ox: this.camera.position.x,
        oy: this.camera.position.y,
        oz: this.camera.position.z,
        dx: _dir.x,
        dy: _dir.y,
        dz: _dir.z,
        weaponId: w.def.id,
        silenced: true,
        isMelee: true,
        isHeavy: heavy,
        seq: this.mpFireSeq++,
      });

      if (this.remotePlayer && this.remotePlayer.alive && this.mpRespawnTimer <= 0) {
        const rHits = _ray.intersectObjects(this.remotePlayer.hitMeshes, false);
        if (rHits.length > 0 && rHits[0].distance <= maxDist) {
          const hit = rHits[0];
          const isHead = Boolean(hit.object.userData.isHead);
          const eFwdX = -Math.sin(this.remotePlayer.yaw);
          const eFwdZ = -Math.cos(this.remotePlayer.yaw);
          const isBackstab = eFwdX * _dir.x + eFwdZ * _dir.z > 0.25;
          let dmg = heavy ? (isBackstab ? 185 : 95) : w.def.damage;
          if (!heavy && isBackstab) dmg = Math.round(dmg * 1.6);

          this.remotePlayer.hitFlashTimer = 0.14;
          this.damagePopup = {
            id: this.damagePopupSeq++,
            amount: Math.round(dmg),
            isHead: isHead || isBackstab,
          };
          this.damagePopupTimer = 0.72;
          this.spawnBloodSparks(hit.point, isHead || isBackstab);
          this.hitmarkerType = isHead || isBackstab ? 'head' : 'body';
          this.hitmarkerTimer = 0.22;
          this.shotsHit += 1;
          this.cameraShake = Math.max(this.cameraShake, heavy ? 0.08 : 0.045);
          this.rumbleGamepad(heavy ? 120 : 65, 0.65, 0.85);
          audioEngine.playKnifeHit(heavy && isBackstab, false);

          this.mpSession.sendHit({
            attackerId: this.matchConfig.multiplayer.localUserId,
            targetId: this.remotePlayer.userId,
            damage: dmg,
            isHead: isHead || (heavy && isBackstab),
            weaponId: w.def.id,
            hitSeq: this.mpHitSeq++,
          });
          return;
        }
      }
    }

    const enemyMeshes: THREE.Object3D[] = [];
    for (const en of this.enemies) {
      enemyMeshes.push(...en.hitMeshes);
    }
    const eHits = _ray.intersectObjects(enemyMeshes, false);
    if (eHits.length > 0 && eHits[0].distance <= maxDist) {
      const hit = eHits[0];
      const enemyId = hit.object.userData.enemyId as number;
      const isHead = Boolean(hit.object.userData.isHead);
      const enemy = this.enemies.find((e) => e.id === enemyId);
      if (enemy) {
        // CS2-style backstab detection: player camera faces nearly same direction as enemy facing
        const eFwdX = Math.sin(enemy.yaw);
        const eFwdZ = Math.cos(enemy.yaw);
        const isBackstab = eFwdX * _dir.x + eFwdZ * _dir.z > 0.25;
        let dmg = heavy ? (isBackstab ? 185 : 95) : w.def.damage;
        if (!heavy && isBackstab) dmg = Math.round(dmg * 1.6);

        const willKill = enemy.hp - dmg <= 0;
        this.damageEnemy(enemy, dmg, isHead || (heavy && isBackstab));
        this.spawnBloodSparks(hit.point, isHead || isBackstab);
        this.hitmarkerType = isHead || isBackstab ? 'head' : 'body';
        this.hitmarkerTimer = 0.22;
        this.cameraShake = Math.max(this.cameraShake, heavy ? 0.08 : 0.045);
        this.rumbleGamepad(heavy ? 120 : 65, 0.65, 0.85);
        audioEngine.playKnifeHit(willKill || (heavy && isBackstab), false);
        return;
      }
    }

    if (worldHits.length > 0) {
      this.spawnImpactSparks(worldHits[0].point);
      this.spawnBulletDecal(worldHits[0]);
      audioEngine.playKnifeHit(false, true);
    }
  }

  private tryFire(): void {
    const w = this.slots[this.activeSlot];
    if (!w || this.isReloading || this.fireTimer > 0 || this.switchDip > 0.08) return;
    if (w.def.isMelee) {
      this.tryKnifeAttack(false);
      return;
    }
    if (!w.def.isAuto && !this.semiAutoReleased) return;

    if (w.ammoInMag <= 0) {
      if (w.reserveAmmo > 0) {
        this.startReload();
      } else if (this.gpDryFireCooldown <= 0) {
        audioEngine.playDryFire();
        this.gpDryFireCooldown = 0.32;
      }
      return;
    }

    if (!w.def.isAuto) this.semiAutoReleased = false;
    this.inspectTimer = 0;

    w.ammoInMag -= 1;
    this.fireTimer = 60 / w.def.fireRate;
    this.shotsFired += 1;

    audioEngine.playWeaponFire(
      w.def.isAntiMateriel ? 'snipers' : w.def.category,
      w.silenced,
      false,
      w.def.id
    );
    this.rumbleGamepad(
      w.def.category === 'snipers' || w.def.category === 'escopetas' ? 115 : 55,
      Math.min(0.85, w.def.recoilKick * 5),
      Math.min(1.0, w.def.recoilKick * 10)
    );

    // Eject brass shell casing (skip revolvers, double-barrel, crossbow, rocket & grenade launchers)
    if (!w.def.isExplosive && !w.def.noCasing) {
      this.spawnShellCasing();
    }

    // Multi-layered muzzle flash, smoke puff & spring-damped recoil kick
    const isStealth = w.silenced || Boolean(w.def.isSilent);
    if (!w.def.isSilent) {
      const flashScale =
        w.def.category === 'snipers' || w.def.category === 'escopetas'
          ? 1.38
          : w.def.category === 'pistolas' || w.def.category === 'submetralhadoras'
            ? 0.8
            : 1.05;
      const scopeHide = this.isAds && w.hasScopeOverlay;
      this.muzzleTimer = scopeHide ? 0 : 0.055;
      this.muzzleFlashMesh.visible = !scopeHide;
      this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
      const adsFlashMult = this.isAds ? 0.55 : 1;
      this.muzzleFlashMesh.scale.setScalar(
        (isStealth ? 0.45 : flashScale) * adsFlashMult * (0.88 + Math.random() * 0.28)
      );
      this.muzzleLight.intensity = scopeHide ? 0 : isStealth ? 1.6 : 5.2;
      if (!isStealth && !this.isAds) this.spawnMuzzleSmoke();
    }

    const adsFactor = this.isAds ? 0.62 : 1;
    const kick = w.def.recoilKick * w.recoilMult * adsFactor;
    this.recoilPitch += kick;
    this.recoilYaw += (Math.random() - 0.5) * kick * 0.42;
    this.recoilRoll += (Math.random() > 0.5 ? 1 : -1) * kick * 0.55;
    this.recoilKickZ = Math.min(0.095, 0.026 + kick * 0.55);
    this.cameraShake = Math.max(
      this.cameraShake,
      w.def.category === 'snipers' || w.def.category === 'escopetas' ? 0.085 : 0.025
    );

    // Alert nearby enemies to gunshot sound (smaller radius if silenced/stealth)
    const soundRadius = w.def.isSilent ? 8 : w.silenced ? 14 : 38;
    for (const enemy of this.enemies) {
      if (enemy.position.distanceTo(this.playerPos) < soundRadius && enemy.state === 'patrol') {
        enemy.state = 'chase';
        enemy.alertTimer = 8;
      }
    }

    if (w.def.isExplosive) {
      this.spawnGrenadeProjectile(w.def.damage + w.damageBonus, Boolean(w.def.isRocket));
      return;
    }

    const pellets = w.def.pellets ?? 1;
    const isMoving = Math.hypot(this.playerVel.x, this.playerVel.z) > 0.6;
    const crouchMult = this.keys['KeyC'] || this.keys['ControlLeft'] || this.gpCrouch || this.touchCrouch ? 0.65 : 1;
    const baseSpread = (this.isAds ? w.def.adsSpread : w.def.spread) * w.spreadMult * crouchMult;
    const finalSpread = baseSpread + (isMoving && !this.isAds ? 0.015 : 0);

    let hitThisShot = false;
    let headThisShot = false;

    for (let p = 0; p < pellets; p++) {
      _dir.set(0, 0, -1);
      _dir.x += (Math.random() - 0.5) * finalSpread * 2;
      _dir.y += (Math.random() - 0.5) * finalSpread * 2;
      _dir.normalize();
      _dir.applyQuaternion(this.camera.quaternion);

      _ray.set(this.camera.position, _dir);
      _ray.far = w.def.range;

      // World occlusion check
      const worldHits = _ray.intersectObjects(this.worldRaycastTargets, false);
      const maxDist = worldHits.length > 0 ? worldHits[0].distance : w.def.range;

      // Check training targets
      if (this.matchConfig.mode === 'treinamento') {
        const targetMeshes: THREE.Object3D[] = [];
        for (const t of this.trainingTargets) {
          if (t.downTimer <= 0) targetMeshes.push(t.bodyMesh, t.headMesh);
        }
        const tHits = _ray.intersectObjects(targetMeshes, false);
        if (tHits.length > 0 && tHits[0].distance <= maxDist) {
          const hitObj = tHits[0].object;
          const tid = hitObj.userData.trainingTargetId as number;
          const isHead = Boolean(hitObj.userData.isHead);
          const tgt = this.trainingTargets.find((t) => t.id === tid);
          if (tgt) {
            tgt.downTimer = 1.6;
            this.trainingHits += 1;
            if (isHead) this.trainingHeadshots += 1;
            this.trainingStreak += 1;
            this.score += isHead ? 150 : 75;
            hitThisShot = true;
            if (isHead) headThisShot = true;
            this.spawnTracer(this.camera.position, tHits[0].point, Boolean(w.def.isAntiMateriel));
            continue;
          }
        }
      }

      // Check remote 1v1 human player
      if (
        this.matchConfig.mode === 'multiplayer_1v1' &&
        this.remotePlayer &&
        this.remotePlayer.alive &&
        this.mpSession &&
        this.matchConfig.multiplayer
      ) {
        const rHits = _ray.intersectObjects(this.remotePlayer.hitMeshes, false);
        if (rHits.length > 0 && rHits[0].distance <= maxDist) {
          const hit = rHits[0];
          const isHead = Boolean(hit.object.userData.isHead);
          const baseDmg = w.def.damage + w.damageBonus;
          const dmg = Math.round(isHead ? baseDmg * 2 : baseDmg);

          this.remotePlayer.hitFlashTimer = 0.12;
          this.damagePopup = {
            id: this.damagePopupSeq++,
            amount: dmg,
            isHead,
          };
          this.damagePopupTimer = 0.72;
          this.spawnBloodSparks(hit.point, isHead);
          hitThisShot = true;
          if (isHead) headThisShot = true;
          this.spawnTracer(this.camera.position, hit.point, Boolean(w.def.isAntiMateriel));
          this.mpSession.sendHit({
            attackerId: this.matchConfig.multiplayer.localUserId,
            targetId: this.remotePlayer.userId,
            damage: dmg,
            isHead,
            weaponId: w.def.id,
            hitSeq: this.mpHitSeq++,
          });
          if (p === 0) {
            this.mpSession.sendFire({
              userId: this.matchConfig.multiplayer.localUserId,
              ox: this.camera.position.x,
              oy: this.camera.position.y,
              oz: this.camera.position.z,
              dx: _dir.x,
              dy: _dir.y,
              dz: _dir.z,
              weaponId: w.def.id,
              silenced: isStealth,
              isMelee: false,
              isHeavy: Boolean(w.def.isAntiMateriel),
              seq: this.mpFireSeq++,
            });
          }
          continue;
        }
      }

      if (p === 0 && this.matchConfig.mode === 'multiplayer_1v1' && this.mpSession && this.matchConfig.multiplayer) {
        this.mpSession.sendFire({
          userId: this.matchConfig.multiplayer.localUserId,
          ox: this.camera.position.x,
          oy: this.camera.position.y,
          oz: this.camera.position.z,
          dx: _dir.x,
          dy: _dir.y,
          dz: _dir.z,
          weaponId: w.def.id,
          silenced: isStealth,
          isMelee: false,
          isHeavy: Boolean(w.def.isAntiMateriel),
          seq: this.mpFireSeq++,
        });
      }

      // Check enemies
      const enemyMeshes: THREE.Object3D[] = [];
      for (const en of this.enemies) {
        enemyMeshes.push(...en.hitMeshes);
      }
      const eHits = _ray.intersectObjects(enemyMeshes, false);
      if (eHits.length > 0 && eHits[0].distance <= maxDist) {
        const hit = eHits[0];
        const enemyId = hit.object.userData.enemyId as number;
        const isHead = Boolean(hit.object.userData.isHead);
        const enemy = this.enemies.find((e) => e.id === enemyId);
        if (enemy) {
          let dmg = w.def.damage + w.damageBonus;
          const ch = SPECIAL_CHALLENGES.find((c) => c.id === this.matchConfig.challengeId);
          if (ch?.modifier === 'headshot_only') {
            dmg = isHead ? dmg * 4 : Math.max(2, Math.round(dmg * 0.1));
          } else {
            dmg = isHead ? dmg * 2 : dmg;
          }
          this.damageEnemy(enemy, dmg, isHead);
          this.spawnBloodSparks(hit.point, isHead);
          hitThisShot = true;
          if (isHead) headThisShot = true;
          this.spawnTracer(this.camera.position, hit.point, Boolean(w.def.isAntiMateriel));
          continue;
        }
      }

      const endPoint =
        worldHits.length > 0
          ? worldHits[0].point
          : _vecA.copy(this.camera.position).addScaledVector(_dir, Math.min(w.def.range, 90));
      if (worldHits.length > 0 && p === 0) {
        this.spawnImpactSparks(worldHits[0].point);
        this.spawnBulletDecal(worldHits[0]);
      }
      if (p === 0 || w.def.isAntiMateriel) {
        this.spawnTracer(this.camera.position, endPoint, Boolean(w.def.isAntiMateriel));
      }
    }

    if (hitThisShot) {
      this.shotsHit += 1;
      this.hitmarkerType = headThisShot ? 'head' : 'body';
      this.hitmarkerTimer = 0.16;
      audioEngine.playHitmarker(headThisShot);
    }
  }

  private spawnGrenadeProjectile(damage: number, isRocket = false): void {
    const mesh = new THREE.Mesh(
      this.sharedGrenadeGeo,
      isRocket ? this.sharedTracerHeavyMat : this.sharedGrenadeMat
    );
    _dir.set(0, isRocket ? 0.01 : 0.08, -1).normalize().applyQuaternion(this.camera.quaternion);
    mesh.position.copy(this.camera.position).addScaledVector(_dir, 0.85);
    if (isRocket) {
      mesh.scale.set(0.9, 0.9, 3.2);
      mesh.lookAt(_vecA.copy(mesh.position).add(_dir));
    }
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      velocity: _dir.clone().multiplyScalar(isRocket ? 56 : 34),
      damage,
      ttl: isRocket ? 4.2 : 3.5,
      isRocket,
    });
  }

  private detonateAt(pos: THREE.Vector3, damage: number, isRocket = false): void {
    audioEngine.playExplosion();
    this.cameraShake = Math.max(this.cameraShake, isRocket ? 0.24 : 0.18);
    this.rumbleGamepad(isRocket ? 340 : 280, isRocket ? 0.9 : 0.75, 1.0);
    const sphere = new THREE.Mesh(
      this.sharedExplosionGeo,
      new THREE.MeshBasicMaterial({
        color: isRocket ? '#f97316' : '#fb923c',
        transparent: true,
        opacity: 0.88,
      })
    );
    sphere.position.copy(pos);
    this.scene.add(sphere);
    this.explosions.push({ mesh: sphere, ttl: 0.44, maxTtl: 0.44 });

    const radius = isRocket ? 9.5 : 7.5;
    let hitAny = false;
    if (
      this.matchConfig.mode === 'multiplayer_1v1' &&
      this.remotePlayer &&
      this.remotePlayer.alive &&
      this.mpSession &&
      this.matchConfig.multiplayer
    ) {
      const dist = this.remotePlayer.position.distanceTo(pos);
      if (dist <= radius) {
        const falloff = 1 - dist / radius;
        const dmg = Math.round(damage * Math.max(0.25, falloff));
        this.remotePlayer.hitFlashTimer = 0.14;
        this.damagePopup = { id: this.damagePopupSeq++, amount: dmg, isHead: false };
        this.damagePopupTimer = 0.72;
        this.mpSession.sendHit({
          attackerId: this.matchConfig.multiplayer.localUserId,
          targetId: this.remotePlayer.userId,
          damage: dmg,
          isHead: false,
          weaponId: this.slots[this.activeSlot]?.def.id || 'm32_granadas',
          hitSeq: this.mpHitSeq++,
        });
        hitAny = true;
      }
    }
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const en = this.enemies[i];
      const dist = en.position.distanceTo(pos);
      if (dist <= radius) {
        const falloff = 1 - dist / radius;
        this.damageEnemy(en, Math.round(damage * Math.max(0.25, falloff)), false);
        hitAny = true;
      }
    }
    if (hitAny) {
      this.shotsHit += 1;
      this.hitmarkerType = 'body';
      this.hitmarkerTimer = 0.2;
      audioEngine.playHitmarker(false);
    }
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, isHeavy = false): void {
    const start = _vecB.copy(from);
    start.y -= 0.08;
    const dist = start.distanceTo(to);
    if (dist < 0.5) return;
    const radius = isHeavy ? 0.022 : 0.011;
    const mesh = new THREE.Mesh(
      this.sharedTracerGeo,
      isHeavy ? this.sharedTracerHeavyMat : this.sharedTracerLightMat
    );
    mesh.scale.set(radius, radius, dist);
    mesh.position.copy(start).lerp(to, 0.5);
    mesh.lookAt(to);
    this.scene.add(mesh);
    this.tracers.push({ mesh, ttl: isHeavy ? 0.11 : 0.055 });
  }

  private spawnShellCasing(): void {
    const mesh = new THREE.Mesh(this.sharedCasingGeo, this.sharedCasingMat);
    const right = _vecD.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = _vecE.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const fwd = _vecF.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    mesh.position
      .copy(this.camera.position)
      .addScaledVector(right, 0.16)
      .addScaledVector(up, -0.1)
      .addScaledVector(fwd, 0.28);
    this.scene.add(mesh);

    const vel = new THREE.Vector3()
      .copy(right)
      .multiplyScalar(2.4 + Math.random() * 0.9)
      .addScaledVector(up, 1.8 + Math.random() * 0.6)
      .addScaledVector(fwd, (Math.random() - 0.5) * 0.6);

    this.casings.push({
      mesh,
      velocity: vel,
      spin: new THREE.Vector3(12 + Math.random() * 10, 16, 14),
      ttl: 1.25,
    });
  }

  private spawnImpactSparks(point: THREE.Vector3): void {
    audioEngine.playBulletImpact();
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(
        this.sharedSparkGeo,
        i % 2 === 0 ? this.sharedSparkMatA : this.sharedSparkMatB
      );
      mesh.position.copy(point);
      this.scene.add(mesh);
      this.sparks.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 6.5,
          1.6 + Math.random() * 4.2,
          (Math.random() - 0.5) * 6.5
        ),
        ttl: 0.26,
      });
    }
  }

  private spawnBloodSparks(point: THREE.Vector3, isHead: boolean): void {
    const count = isHead ? 7 : 5;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sharedSparkGeo, this.sharedBloodMat);
      mesh.position.copy(point);
      mesh.scale.setScalar(isHead ? 1.3 : 1.0);
      this.scene.add(mesh);
      this.sparks.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 4.8,
          0.8 + Math.random() * 3.0,
          (Math.random() - 0.5) * 4.8
        ),
        ttl: 0.24,
      });
    }
  }

  private spawnMuzzleSmoke(): void {
    if (this.isAds) return;
    const anchor = this.currentWeaponGroup?.getObjectByName('muzzle_anchor');
    if (!anchor) return;
    anchor.getWorldPosition(_vecB);
    const puff = new THREE.Mesh(this.sharedSmokeGeo, this.sharedSmokeMat);
    puff.userData.noBulletBlock = true;
    puff.raycast = () => {};
    puff.position.copy(_vecB);
    this.scene.add(puff);
    this.smokePuffs.push({ mesh: puff, ttl: 0.2, maxTtl: 0.2 });
  }

  private spawnBulletDecal(hit: THREE.Intersection): void {
    const MAX_DECALS = 24;
    let decal: THREE.Mesh;
    if (this.bulletDecals.length < MAX_DECALS) {
      decal = new THREE.Mesh(this.sharedDecalGeo, this.sharedDecalMat);
      this.scene.add(decal);
      this.bulletDecals.push(decal);
    } else {
      decal = this.bulletDecals[this.bulletDecalCursor];
      this.bulletDecalCursor = (this.bulletDecalCursor + 1) % MAX_DECALS;
    }

    if (hit.face) {
      _vecB.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    } else {
      _vecB.set(0, 1, 0);
    }
    decal.position.copy(hit.point).addScaledVector(_vecB, 0.01);
    _vecC.copy(decal.position).add(_vecB);
    decal.lookAt(_vecC);
    decal.rotation.z = Math.random() * Math.PI * 2;
    decal.scale.setScalar(0.75 + Math.random() * 0.55);
  }

  private damageEnemy(enemy: EnemyActor, amount: number, isHead: boolean): void {
    enemy.hp -= amount;
    enemy.hitFlashTimer = 0.12;
    this.damagePopup = {
      id: this.damagePopupSeq++,
      amount: Math.round(amount),
      isHead,
    };
    this.damagePopupTimer = 0.72;

    // Alert enemy & nearby squadmates when shot
    enemy.alertTimer = 10;
    if (enemy.hp > 0 && enemy.hp < enemy.maxHp * 0.55 && enemy.state !== 'cover') {
      enemy.state = 'cover';
      enemy.coverTimer = 3.5;
      enemy.targetCover = this.findBestCover(enemy.position);
    } else if (enemy.state === 'patrol') {
      enemy.state = 'chase';
    }
    if (this.matchConfig.mode !== 'battle_royale') {
      this.alertSquadAround(enemy.position, 24);
    }

    if (enemy.hp <= 0) {
      this.killEnemy(enemy, isHead);
    }
  }

  private alertSquadAround(origin: THREE.Vector3, radius: number): void {
    for (const en of this.enemies) {
      if (en.position.distanceTo(origin) <= radius && en.state === 'patrol') {
        en.state = 'chase';
        en.alertTimer = 8;
      }
    }
  }

  private findBestCover(enemyPos: THREE.Vector3): THREE.Vector3 | null {
    let best: THREE.Vector3 | null = null;
    let bestScore = -Infinity;
    for (const cp of this.builtMap.coverPoints) {
      const distToEnemy = cp.distanceTo(enemyPos);
      const distToPlayer = cp.distanceTo(this.playerPos);
      if (distToEnemy > 22 || distToPlayer < 6) continue;
      const score = distToPlayer * 0.6 - distToEnemy;
      if (score > bestScore) {
        bestScore = score;
        best = cp;
      }
    }
    return best;
  }

  private killEnemy(enemy: EnemyActor, isHead: boolean): void {
    this.scene.remove(enemy.group);
    const idx = this.enemies.indexOf(enemy);
    if (idx !== -1) this.enemies.splice(idx, 1);

    this.kills += 1;
    if (isHead) this.headshots += 1;
    const pts = (enemy.type === 'comandante' ? 500 : enemy.type === 'pesado' ? 200 : 120) + (isHead ? 75 : 0);
    this.score += pts;

    this.killFeed.unshift({
      id: this.killFeedSeq++,
      text: `${enemy.label} eliminado${isHead ? ' (CABEÇA)' : ''} +${pts}`,
      isHeadshot: isHead,
    });
    if (this.killFeed.length > 4) this.killFeed.pop();

    // Check mode progression
    if (this.matchConfig.mode === 'battle_royale') {
      // Drop victim's weapon + supply on the ground
      const dropWeaponId =
        enemy.type === 'sniper'
          ? 'm24_sentinela'
          : enemy.type === 'pesado'
            ? 'scar_tempestade'
            : 'ak74_fantasma';
      this.spawnBrLoot(enemy.position, 'weapon', dropWeaponId);
      this.spawnBrLoot(
        enemy.position.clone().add(new THREE.Vector3(0.9, 0, 0.5)),
        Math.random() > 0.45 ? 'armor' : 'medkit'
      );
      if (this.enemies.length === 0) {
        this.score += 1500;
        this.endMatch(true);
      }
      return;
    }

    if (this.matchConfig.mode === 'campanha' || this.matchConfig.mode === 'desafios') {
      if (this.kills >= this.targetKillGoal) {
        this.endMatch(true);
        return;
      }
      const remainingToSpawn = this.targetKillGoal - this.totalSpawnedThisMode;
      if (remainingToSpawn > 0 && this.enemies.length < 5) {
        this.spawnWaveEnemies(Math.min(3, remainingToSpawn));
      }
    } else if (this.matchConfig.mode === 'sobrevivencia') {
      if (this.enemies.length === 0) {
        this.wave += 1;
        this.score += 300 * this.wave;
        const nextCount = 5 + this.wave * 2;
        this.spawnWaveEnemies(nextCount);
        this.medkits = Math.min(3, this.medkits + 1);
      }
    } else if (this.matchConfig.mode === 'livre' && this.matchConfig.freeRoamHostiles) {
      if (this.enemies.length < 3) {
        this.spawnWaveEnemies(2);
      }
    }
  }

  private hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    if (dx * dx + dy * dy + dz * dz < 0.02) return true;

    const invDx = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
    const invDy = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;
    const invDz = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;

    const colliders = this.builtMap.colliders;
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i];
      const t1 = (b.minX - from.x) * invDx;
      const t2 = (b.maxX - from.x) * invDx;
      const t3 = (b.minY - from.y) * invDy;
      const t4 = (b.maxY - from.y) * invDy;
      const t5 = (b.minZ - from.z) * invDz;
      const t6 = (b.maxZ - from.z) * invDz;
      const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
      const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));
      if (tmax >= 0 && tmin <= tmax && tmin > 0.01 && tmin < 0.99) {
        return false;
      }
    }
    return true;
  }

  private resolveCircleAABB(pos: THREE.Vector3, radius: number, height: number): void {
    const bound = this.builtMap.bounds - radius;
    pos.x = THREE.MathUtils.clamp(pos.x, -bound, bound);
    pos.z = THREE.MathUtils.clamp(pos.z, -bound, bound);

    for (const box of this.builtMap.colliders) {
      if (pos.y >= box.maxY || pos.y + height <= box.minY) continue;
      const closestX = THREE.MathUtils.clamp(pos.x, box.minX, box.maxX);
      const closestZ = THREE.MathUtils.clamp(pos.z, box.minZ, box.maxZ);
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = radius - dist;
          pos.x += (dx / dist) * push;
          pos.z += (dz / dist) * push;
        } else {
          pos.z += radius;
        }
      }
    }
  }

  private checkGroundedOnBoxes(pos: THREE.Vector3, radius: number): number {
    let floorY = 0;
    for (const box of this.builtMap.colliders) {
      if (
        pos.x + radius > box.minX &&
        pos.x - radius < box.maxX &&
        pos.z + radius > box.minZ &&
        pos.z - radius < box.maxZ
      ) {
        if (box.maxY <= pos.y + 0.35 && box.maxY <= 2.2) {
          floorY = Math.max(floorY, box.maxY);
        }
      }
    }
    return floorY;
  }

  private refreshGamepadConnection(): void {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
    const active = pads[0] ?? null;
    const prev = this.gamepadConnected;
    this.gamepadConnected = Boolean(active);
    this.gamepadName = active ? active.id : '';
    if (!active) {
      this.gamepadPlayActive = false;
      this.gpForward = 0;
      this.gpStrafe = 0;
      this.gpFiring = false;
      this.gpAds = false;
      this.gpSprint = false;
      this.gpHoldBreath = false;
    }
    if (prev !== this.gamepadConnected) {
      this.pushHud();
    }
  }

  private getActiveGamepad(): Gamepad | null {
    if (!this.saveData.settings.gamepadEnabled || !navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected) return gp;
    }
    return null;
  }

  private applyStickDeadzone(val: number, deadzone: number): number {
    const abs = Math.abs(val);
    if (abs < deadzone) return 0;
    const norm = (abs - deadzone) / (1 - deadzone);
    // Smooth quadratic response curve for crisp micro-aiming + fast turns
    return Math.sign(val) * (norm * 0.45 + norm * norm * 0.55);
  }

  private rumbleGamepad(durationMs: number, weak: number, strong: number): void {
    if (!this.saveData.settings.gamepadVibration || !this.gamepadLastUsed) return;
    const gp = this.getActiveGamepad();
    const act = gp?.vibrationActuator as
      | { playEffect?: (type: string, opts: Record<string, number>) => Promise<void> }
      | undefined;
    if (act?.playEffect) {
      act
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude: THREE.MathUtils.clamp(weak, 0, 1),
          strongMagnitude: THREE.MathUtils.clamp(strong, 0, 1),
        })
        .catch(() => {});
    }
  }

  private cycleWeaponSlot(dir: 1 | -1): void {
    const order = (['primary', 'secondary', 'special', 'knife'] as const).filter((s) =>
      Boolean(this.slots[s])
    );
    if (order.length <= 1) return;
    const idx = order.indexOf(this.activeSlot);
    const nextIdx = (idx + (dir > 0 ? 1 : order.length - 1)) % order.length;
    this.equipSlot(order[nextIdx]);
  }

  private updateGamepad(dt: number, overlayVisible: boolean): void {
    const gp = this.getActiveGamepad();
    if (!gp) {
      if (this.gamepadConnected) {
        this.gamepadConnected = false;
        this.gamepadName = '';
        this.pushHud();
      }
      return;
    }

    if (!this.gamepadConnected || this.gamepadName !== gp.id) {
      this.gamepadConnected = true;
      this.gamepadName = gp.id;
      this.pushHud();
    }

    const justPressed = (idx: number): boolean => {
      const pressed = Boolean(gp.buttons[idx]?.pressed);
      const prev = Boolean(this.gpPrevButtons[idx]);
      return pressed && !prev;
    };

    const syncButtons = () => {
      for (let i = 0; i < gp.buttons.length; i++) {
        this.gpPrevButtons[i] = Boolean(gp.buttons[i]?.pressed);
      }
    };

    // Start / Options (9) pauses or resumes; A (0) enters combat if overlay is showing
    if (justPressed(9)) {
      if (overlayVisible || this.matchStatus === 'paused') {
        this.startWithGamepad();
      } else {
        this.pauseGame();
      }
      syncButtons();
      return;
    }

    if (overlayVisible || this.matchStatus !== 'playing') {
      if (justPressed(0)) {
        this.startWithGamepad();
      }
      syncButtons();
      return;
    }

    // Track if controller sticks/buttons are actively used
    const dz = THREE.MathUtils.clamp(this.saveData.settings.gamepadDeadzone ?? 0.14, 0.05, 0.4);
    const lx = this.applyStickDeadzone(gp.axes[0] ?? 0, dz);
    const ly = this.applyStickDeadzone(gp.axes[1] ?? 0, dz);
    const rx = this.applyStickDeadzone(gp.axes[2] ?? 0, dz);
    const ry = this.applyStickDeadzone(gp.axes[3] ?? 0, dz);

    const anyInput =
      Math.abs(lx) > 0.01 ||
      Math.abs(ly) > 0.01 ||
      Math.abs(rx) > 0.01 ||
      Math.abs(ry) > 0.01 ||
      gp.buttons.some((b) => b.pressed || b.value > 0.2);
    if (anyInput) {
      this.gamepadLastUsed = true;
      if (!this.isLocked) this.gamepadPlayActive = true;
    }

    // Left stick movement
    this.gpStrafe = lx;
    this.gpForward = -ly;

    // L3 (10) toggles Sprint (auto-resets if player stops pushing forward)
    if (justPressed(10)) {
      this.gpSprint = !this.gpSprint;
    }
    if (this.gpForward < 0.35) {
      this.gpSprint = false;
    }

    // LT / L2 (6) -> ADS or Heavy Knife Stab
    const ltVal = gp.buttons[6]?.value ?? 0;
    const prevAds = this.gpAds;
    this.gpAds = ltVal > 0.25 || Boolean(gp.buttons[6]?.pressed);
    const activeWpn = this.slots[this.activeSlot];
    if (activeWpn?.def.isMelee) {
      if (this.gpAds && !prevAds) {
        this.tryKnifeAttack(true);
      }
      this.isAds = false;
    } else if (this.gpAds) {
      this.isAds = true;
      this.inspectTimer = 0;
    } else if (prevAds && !this.gpAds) {
      this.isAds = false;
    }

    // RT / R2 (7) -> Fire
    const rtVal = gp.buttons[7]?.value ?? 0;
    const firingNow = rtVal > 0.25 || Boolean(gp.buttons[7]?.pressed);
    if (this.gpFiring && !firingNow) {
      this.semiAutoReleased = true;
    }
    this.gpFiring = firingNow;

    // Right Stick Camera Look + Subtle Aim Assist
    const w = this.slots[this.activeSlot];
    const zoomScale =
      this.isAds && w?.hasScopeOverlay
        ? 1 / Math.max(1, (w.scopeZoomLevels[w.scopeZoomIndex] || 4) * 0.55)
        : this.isAds
          ? 0.55
          : 1.0;

    let aimAssistSlowdown = 1.0;
    if (this.saveData.settings.gamepadAimAssist && (this.isAds || Math.abs(rx) > 0.02 || Math.abs(ry) > 0.02)) {
      _dir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      let bestDot = 0.992; // ~7.2 degree cone
      let bestDirX = 0;
      let bestDirY = 0;
      let bestDirZ = 0;
      let foundTarget = false;

      for (const en of this.enemies) {
        const dx = en.position.x - this.camera.position.x;
        const dy = en.position.y + 1.32 - this.camera.position.y;
        const dzEnemy = en.position.z - this.camera.position.z;
        const dist = Math.hypot(dx, dy, dzEnemy);
        if (dist < 1.2 || dist > 45) continue;
        const dot = (dx * _dir.x + dy * _dir.y + dzEnemy * _dir.z) / dist;
        if (dot > bestDot) {
          bestDot = dot;
          bestDirX = dx / dist;
          bestDirY = dy / dist;
          bestDirZ = dzEnemy / dist;
          foundTarget = true;
        }
      }

      if (foundTarget) {
        aimAssistSlowdown = bestDot > 0.997 ? 0.48 : 0.68;
        const desiredYaw = Math.atan2(-bestDirX, -bestDirZ);
        let diffYaw = desiredYaw - this.yaw;
        while (diffYaw > Math.PI) diffYaw -= Math.PI * 2;
        while (diffYaw < -Math.PI) diffYaw += Math.PI * 2;
        const desiredPitch = Math.asin(THREE.MathUtils.clamp(bestDirY, -0.98, 0.98));
        const pull = (this.isAds ? 4.2 : 1.9) * dt;
        this.yaw += diffYaw * Math.min(1, pull);
        this.pitch += (desiredPitch - this.pitch) * Math.min(1, pull);
      }
    }

    const gpSens = (this.saveData.settings.gamepadSensitivity ?? 1.0) * 2.45 * zoomScale * aimAssistSlowdown;
    const inv = this.saveData.settings.invertY ? -1 : 1;
    this.yaw -= rx * gpSens * dt;
    this.pitch -= ry * gpSens * 0.78 * dt * inv;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI * 0.47, Math.PI * 0.47);

    // A / Cross (0) -> Jump
    if (justPressed(0)) {
      this.gpJumpQueued = true;
    }

    // B / Circle (1) -> Crouch toggle / Slide while sprinting forward
    if (justPressed(1)) {
      if (this.gpSprint && this.gpForward > 0.4 && this.isGrounded && this.slideTimer <= 0 && this.slideCooldown <= 0 && !this.isAds) {
        this.slideTimer = 0.42;
        this.slideCooldown = 1.1;
        this.slideDirX = -Math.sin(this.yaw);
        this.slideDirZ = -Math.cos(this.yaw);
        this.gpCrouch = false;
      } else {
        this.gpCrouch = !this.gpCrouch;
      }
    }

    // X / Square (2) -> Contextual: Pickup nearby BR loot if present, else Reload
    if (justPressed(2)) {
      if (this.brNearbyLoot) {
        this.pickupBrLoot();
      } else {
        this.startReload();
      }
    }

    // Y / Triangle (3) -> Switch weapon
    if (justPressed(3)) {
      this.cycleWeaponSlot(1);
    }

    // RB / R1 (5) -> Cycle Scope Zoom when ADS, otherwise Next Weapon
    if (justPressed(5)) {
      if (this.isAds && w?.hasScopeOverlay && w.scopeZoomLevels.length > 1) {
        w.scopeZoomIndex = (w.scopeZoomIndex + 1) % w.scopeZoomLevels.length;
        audioEngine.playUiClick();
      } else {
        this.cycleWeaponSlot(1);
      }
    }

    // LB / L1 (4) -> Hold Breath while Scoped, otherwise Use Medkit
    this.gpHoldBreath = Boolean(gp.buttons[4]?.pressed && this.isAds && w?.hasScopeOverlay);
    if (justPressed(4) && !(this.isAds && w?.hasScopeOverlay)) {
      this.useMedkit();
    }

    // R3 (11) -> Cycle Scope Zoom when Scoped, otherwise toggle crouch
    if (justPressed(11)) {
      if (this.isAds && w?.hasScopeOverlay && w.scopeZoomLevels.length > 1) {
        w.scopeZoomIndex = (w.scopeZoomIndex + 1) % w.scopeZoomLevels.length;
        audioEngine.playUiClick();
      } else {
        this.gpCrouch = !this.gpCrouch;
      }
    }

    // D-Pad: Up(12)=Primary, Right(15)=Secondary, Left(14)=Special, Down(13)=Medkit
    if (justPressed(12)) this.equipSlot('primary');
    if (justPressed(15)) this.equipSlot('secondary');
    if (justPressed(14)) this.equipSlot('special');
    if (justPressed(13)) this.useMedkit();

    syncButtons();
  }

  private updatePlayer(dt: number): void {
    if (this.gpDryFireCooldown > 0) this.gpDryFireCooldown -= dt;
    if (this.damagePopupTimer > 0) {
      this.damagePopupTimer -= dt;
      if (this.damagePopupTimer <= 0) this.damagePopup = null;
    }

    if (this.matchConfig.mode === 'multiplayer_1v1') {
      this.syncLocalMultiplayerState(dt);
      this.updateRemotePlayer(dt);

      if (this.mpRespawnTimer > 0) {
        this.mpRespawnTimer = Math.max(0, this.mpRespawnTimer - dt);
        this.camera.position.set(this.playerPos.x, 0.55, this.playerPos.z);
        _euler.set(-0.28, this.yaw, 0.25, 'YXZ');
        this.camera.quaternion.setFromEuler(_euler);
        if (this.mpRespawnTimer <= 0 && !this.mpEnded) {
          this.respawnInMultiplayer();
        }
        return;
      }
    }

    const crouch = Boolean(this.keys['KeyC'] || this.keys['ControlLeft'] || this.gpCrouch || this.touchCrouch);
    const wantsForward = Boolean(this.keys['KeyW']) || this.gpForward > 0.35 || this.touchForward > 0.35;
    const sprintKey = Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight']) || this.gpSprint || this.touchSprint;
    const sprint = sprintKey && !crouch && !this.isAds && wantsForward;

    if (this.slideCooldown > 0) this.slideCooldown -= dt;
    if (
      crouch &&
      sprintKey &&
      wantsForward &&
      this.isGrounded &&
      this.slideTimer <= 0 &&
      this.slideCooldown <= 0 &&
      !this.isAds
    ) {
      this.slideTimer = 0.42;
      this.slideCooldown = 1.1;
      this.slideDirX = -Math.sin(this.yaw);
      this.slideDirZ = -Math.cos(this.yaw);
    }

    const isSliding = this.slideTimer > 0;
    if (isSliding) this.slideTimer = Math.max(0, this.slideTimer - dt);

    const targetEye = isSliding ? 0.88 : crouch ? 1.05 : 1.65;
    this.eyeHeight = THREE.MathUtils.damp(this.eyeHeight, targetEye, 14, dt);

    const wActive = this.slots[this.activeSlot];
    const knifeSpeedMult = wActive?.def.isMelee ? 1.18 : 1.0;
    const speedBonus = (this.saveData.customization.characterId === 'char_espectro' ? 1.08 : 1.0) * knifeSpeedMult;
    const baseSpeed = crouch ? 3.8 : sprint ? 9.4 : 6.4;
    const moveSpeed = baseSpeed * speedBonus * (this.isAds ? 0.68 : 1);

    const kbForward = (this.keys['KeyW'] ? 1 : 0) - (this.keys['KeyS'] ? 1 : 0);
    const kbStrafe = (this.keys['KeyD'] ? 1 : 0) - (this.keys['KeyA'] ? 1 : 0);
    const forward = THREE.MathUtils.clamp(kbForward + this.gpForward + this.touchForward, -1, 1);
    const strafe = THREE.MathUtils.clamp(kbStrafe + this.gpStrafe + this.touchStrafe, -1, 1);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    // Camera forward in Three.js (-Z rotated by yaw around Y)
    const fx = -sinY;
    const fz = -cosY;
    const rx = cosY;
    const rz = -sinY;

    let moveX = fx * forward + rx * strafe;
    let moveZ = fz * forward + rz * strafe;
    const mag = Math.hypot(moveX, moveZ);
    if (mag > 1) {
      moveX /= mag;
      moveZ /= mag;
    }

    if (isSliding) {
      this.playerVel.x = this.slideDirX * 13.2;
      this.playerVel.z = this.slideDirZ * 13.2;
    } else {
      this.playerVel.x = THREE.MathUtils.damp(this.playerVel.x, moveX * moveSpeed, 14, dt);
      this.playerVel.z = THREE.MathUtils.damp(this.playerVel.z, moveZ * moveSpeed, 14, dt);
    }

    if ((this.keys['Space'] || this.gpJumpQueued || this.touchJumpQueued) && this.isGrounded) {
      this.playerVel.y = 6.6;
      this.isGrounded = false;
      this.slideTimer = 0;
    }
    this.gpJumpQueued = false;
    this.touchJumpQueued = false;

    this.playerVel.y -= 18.5 * dt;
    this.playerPos.x += this.playerVel.x * dt;
    this.playerPos.z += this.playerVel.z * dt;
    this.playerPos.y += this.playerVel.y * dt;

    this.resolveCircleAABB(this.playerPos, 0.42, this.eyeHeight + 0.15);
    const floorY = this.checkGroundedOnBoxes(this.playerPos, 0.42);
    if (this.playerPos.y <= floorY) {
      this.playerPos.y = floorY;
      this.playerVel.y = 0;
      this.isGrounded = true;
    }

    // Footstep audio & weapon bobbing
    const horizSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (this.isGrounded && horizSpeed > 1.2 && !isSliding) {
      this.walkBobPhase += dt * (sprint ? 12 : 8.5);
      this.footstepTimer -= dt;
      if (this.footstepTimer <= 0) {
        audioEngine.playFootstep(sprint);
        this.footstepTimer = sprint ? 0.32 : 0.48;
      }
    }

    // Breath hold & Telescopic scope breathing sway
    const w = this.slots[this.activeSlot];
    const isScoped = Boolean(this.isAds && w?.hasScopeOverlay);
    const wantsHold =
      isScoped && Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight'] || this.gpHoldBreath || this.touchHoldBreath);
    if (wantsHold && this.breathStamina > 2) {
      this.isHoldingBreath = true;
      this.breathStamina = Math.max(0, this.breathStamina - dt * 26);
    } else {
      this.isHoldingBreath = false;
      this.breathStamina = Math.min(100, this.breathStamina + dt * 18);
    }

    this.swayPhase += dt * (crouch ? 1.5 : 2.1);
    const swayAmp = isScoped ? (this.isHoldingBreath ? 0.0004 : crouch ? 0.0022 : 0.0042) : 0;
    const swayYaw = Math.sin(this.swayPhase) * swayAmp;
    const swayPitch = Math.sin(this.swayPhase * 2) * swayAmp * 0.65;

    // Recoil recovery, camera shake & camera transform
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 11, dt);
    this.recoilYaw = THREE.MathUtils.damp(this.recoilYaw, 0, 13, dt);
    this.recoilRoll = THREE.MathUtils.damp(this.recoilRoll, 0, 15, dt);
    this.recoilKickZ = THREE.MathUtils.damp(this.recoilKickZ, 0, 16, dt);
    this.cameraShake = THREE.MathUtils.damp(this.cameraShake, 0, 18, dt);

    const shakeX = this.cameraShake > 0.002 ? (Math.random() - 0.5) * this.cameraShake : 0;
    const shakeY = this.cameraShake > 0.002 ? (Math.random() - 0.5) * this.cameraShake : 0;

    _euler.set(
      THREE.MathUtils.clamp(this.pitch + this.recoilPitch + swayPitch + shakeX, -Math.PI * 0.48, Math.PI * 0.48),
      this.yaw + this.recoilYaw + swayYaw + shakeY,
      (isSliding ? -0.07 : 0) + this.recoilRoll * 0.45,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(_euler);
    this.camera.position.set(this.playerPos.x, this.playerPos.y + this.eyeHeight, this.playerPos.z);

    // Smooth FOV transition for Telescopic Scope Zoom, Iron-Sight ADS, & Sprint
    let targetFov = sprint || isSliding ? this.saveData.settings.fov + 6 : this.saveData.settings.fov;
    if (this.isAds && w) {
      if (w.hasScopeOverlay) {
        const zoom = w.scopeZoomLevels[w.scopeZoomIndex] || 4;
        targetFov = THREE.MathUtils.clamp(76 / zoom, 6, 42);
      } else {
        targetFov = w.adsFov;
      }
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 15, dt);
      this.camera.updateProjectionMatrix();
    }

    // Live Laser Rangefinder calculation when aiming through telescopic scope (throttled to 10 Hz)
    if (isScoped) {
      this.rangefinderTimer -= dt;
      if (this.rangefinderTimer <= 0) {
        this.rangefinderTimer = 0.1;
        _dir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        _ray.set(this.camera.position, _dir);
        _ray.far = 360;
        const targets = this.rayTargetsScratch;
        targets.length = 0;
        for (let i = 0; i < this.worldRaycastTargets.length; i++) {
          targets.push(this.worldRaycastTargets[i]);
        }
        for (let i = 0; i < this.enemies.length; i++) {
          const hm = this.enemies[i].hitMeshes;
          for (let j = 0; j < hm.length; j++) targets.push(hm[j]);
        }
        const rHits = _ray.intersectObjects(targets, false);
        this.rangefinderMeters = rHits.length > 0 ? Math.round(rHits[0].distance) : null;
      }
    } else {
      this.rangefinderTimer = 0;
      this.rangefinderMeters = null;
    }

    // Weapon Rig transform (Calibrated sight alignment, recoil kickback, 2-stage reload, CS2 inspect & knife combat)
    const bobX = Math.cos(this.walkBobPhase) * 0.011 * (this.isAds ? 0.1 : 1);
    const bobY = Math.abs(Math.sin(this.walkBobPhase)) * 0.013 * (this.isAds ? 0.1 : 1);
    const opticId = this.saveData.weaponConfigs[w?.def.id || '']?.attachments?.optic;
    const isHeavy =
      w?.def.category === 'metralhadoras' ||
      w?.def.id === 'm32_granadas' ||
      w?.def.id === 'g36c_comando';
    const isPistol = w?.def.category === 'pistolas';
    const isCrossbow = w?.def.id === 'balestra_tat';
    const isDoubleBarrel = w?.def.id === 'cano_duplo';
    const isMelee = Boolean(w?.def.isMelee);
    const adsHeightOffset =
      opticId === 'mira_reddot'
        ? isHeavy
          ? -0.104
          : -0.088
        : isPistol
          ? -0.047
          : isCrossbow
            ? -0.078
            : isDoubleBarrel
              ? -0.042
              : isHeavy
                ? -0.082
                : -0.064;

    // 2-Stage Reload curve
    let reloadDipY = 0;
    let reloadRotX = 0;
    let reloadRotZ = 0;
    if (this.isReloading && w) {
      const rp = THREE.MathUtils.clamp(1 - this.reloadTimer / w.def.reloadTime, 0, 1);
      const dipCurve = Math.sin(rp * Math.PI);
      const boltRack = rp > 0.72 ? Math.sin(((rp - 0.72) / 0.28) * Math.PI) * 0.06 : 0;
      reloadDipY = dipCurve * 0.14 - boltRack;
      reloadRotX = -0.45 * dipCurve;
      reloadRotZ = 0.36 * dipCurve;
    }

    // CS2 Inspect curve ([G])
    let inspectX = 0;
    let inspectY = 0;
    let inspectZ = 0;
    let inspectRotX = 0;
    let inspectRotY = 0;
    let inspectRotZ = 0;
    if (this.inspectTimer > 0) {
      this.inspectTimer = Math.max(0, this.inspectTimer - dt);
      const maxInspect = isMelee ? 1.55 : 1.7;
      const ip = 1 - this.inspectTimer / maxInspect;
      const env = Math.sin(ip * Math.PI);
      if (isMelee) {
        inspectX = -0.08 * env;
        inspectY = 0.05 * env;
        inspectZ = 0.07 * env;
        inspectRotX = 0.25 * env;
        inspectRotY = 0.55 * env;
        inspectRotZ = 0.42 * env;
      } else {
        inspectX = -0.11 * env;
        inspectY = 0.04 * env;
        inspectZ = 0.06 * env;
        inspectRotX = 0.22 * env;
        inspectRotY = 0.85 * env;
        inspectRotZ = -0.48 * env;
      }
    }

    // Knife Slash / Heavy Backstab Lunge curve
    let swingX = 0;
    let swingY = 0;
    let swingZ = 0;
    let swingRotX = 0;
    let swingRotY = 0;
    let swingRotZ = 0;
    if (this.knifeSwingTimer > 0) {
      this.knifeSwingTimer = Math.max(0, this.knifeSwingTimer - dt);
      const sp = 1 - this.knifeSwingTimer / Math.max(0.01, this.knifeSwingDuration);
      const swingEnv = Math.sin(sp * Math.PI);
      if (this.knifeSwingHeavy) {
        swingX = -0.14 * swingEnv;
        swingY = 0.05 * swingEnv;
        swingZ = -0.22 * swingEnv;
        swingRotX = -0.78 * swingEnv;
        swingRotY = 0.25 * swingEnv;
      } else {
        const swipe = Math.cos(sp * Math.PI);
        swingX = -0.26 * (1 - swipe) * 0.5;
        swingY = -0.05 * swingEnv;
        swingZ = -0.13 * swingEnv;
        swingRotX = -0.35 * swingEnv;
        swingRotY = 0.92 * swingEnv;
        swingRotZ = 0.72 * swingEnv;
      }
    }

    const baseRestX = isMelee ? 0.24 : 0.22;
    const baseRestY = isMelee ? -0.18 : -0.21;
    const baseRestZ = isMelee ? -0.42 : -0.48;

    const targetX = (this.isAds ? 0 : baseRestX + bobX) + inspectX + swingX;
    const targetY = (this.isAds ? adsHeightOffset : baseRestY - bobY - this.switchDip) - reloadDipY + inspectY + swingY;
    const targetZ = (this.isAds ? (isPistol ? -0.39 : -0.44) : baseRestZ) + this.recoilKickZ + inspectZ + swingZ;

    this.weaponRig.position.x = THREE.MathUtils.damp(this.weaponRig.position.x, targetX, 20, dt);
    this.weaponRig.position.y = THREE.MathUtils.damp(this.weaponRig.position.y, targetY, 20, dt);
    this.weaponRig.position.z = THREE.MathUtils.damp(this.weaponRig.position.z, targetZ, 20, dt);

    const sprintRot = sprint && !this.isReloading ? -0.28 : 0;
    const sprintRoll = sprint && !this.isReloading ? 0.22 : 0;
    this.weaponRig.rotation.x = THREE.MathUtils.damp(
      this.weaponRig.rotation.x,
      reloadRotX + this.recoilPitch * 0.85 + inspectRotX + swingRotX,
      16,
      dt
    );
    this.weaponRig.rotation.y = THREE.MathUtils.damp(
      this.weaponRig.rotation.y,
      sprintRot + inspectRotY + swingRotY + this.recoilYaw * 0.5,
      14,
      dt
    );
    this.weaponRig.rotation.z = THREE.MathUtils.damp(
      this.weaponRig.rotation.z,
      reloadRotZ + sprintRoll + this.recoilRoll * 0.75 + inspectRotZ + swingRotZ,
      15,
      dt
    );

    // CS2 Knife Pivot & Butterfly Balisong Handle Animations
    if (this.knifeDrawTimer > 0) this.knifeDrawTimer = Math.max(0, this.knifeDrawTimer - dt);
    if (isMelee && this.currentWeaponGroup) {
      const kPivot = this.currentWeaponGroup.getObjectByName('knife_pivot');
      if (kPivot) {
        const baseRotX = w?.def.id === 'faca_karambit' ? -0.34 : -0.68;
        let spinY = 0;
        let spinZ = 0;
        if (this.knifeDrawTimer > 0) {
          const dp = this.knifeDrawTimer / 0.48;
          spinZ = dp * Math.PI * 2;
          spinY = dp * Math.PI;
        } else if (this.inspectTimer > 0) {
          const ip = 1 - this.inspectTimer / 1.55;
          spinZ = Math.sin(ip * Math.PI * 2) * (w?.def.id === 'faca_karambit' ? 2.4 : 0.9);
          spinY = ip * Math.PI * 2;
        }
        kPivot.rotation.x = baseRotX;
        kPivot.rotation.y = -0.14 + spinY;
        kPivot.rotation.z = 0.08 + spinZ;

        // Twin Balisong Handle Twirl for Butterfly Knife
        if (w?.def.id === 'faca_borboleta') {
          const hl = kPivot.getObjectByName('butterfly_handle_l');
          const hr = kPivot.getObjectByName('butterfly_handle_r');
          const flare =
            this.knifeDrawTimer > 0
              ? Math.sin((this.knifeDrawTimer / 0.48) * Math.PI) * 1.65
              : this.inspectTimer > 0
                ? Math.sin((1 - this.inspectTimer / 1.55) * Math.PI * 3) * 1.4
                : 0;
          if (hl) hl.rotation.x = -flare;
          if (hr) hr.rotation.x = flare;
        }
      }
    }

    if (this.currentWeaponGroup) {
      const scopeHide = Boolean(this.isAds && w?.hasScopeOverlay);
      this.currentWeaponGroup.visible = !scopeHide;
      if (scopeHide) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    // Position muzzle flash at muzzle_anchor
    const anchor = this.currentWeaponGroup?.getObjectByName('muzzle_anchor');
    if (anchor) {
      this.muzzleFlashMesh.position.copy(anchor.position);
      this.muzzleLight.position.copy(anchor.position);
    }

    // Weapon timers
    if (this.fireTimer > 0) this.fireTimer -= dt;
    if (this.switchDip > 0) this.switchDip = Math.max(0, this.switchDip - dt * 1.4);
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }
    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) this.finishReload();
    }
    if (this.isMouseDown || this.gpFiring || this.touchFiring) {
      this.tryFire();
    }
  }

  private updateEnemies(dt: number): void {
    const isBr = this.matchConfig.mode === 'battle_royale';
    const playerEye = _vecA.set(this.playerPos.x, this.playerPos.y + 1.4, this.playerPos.z);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (!enemy) continue;
      const enemyEye = _vecB.set(enemy.position.x, enemy.position.y + 1.5, enemy.position.z);

      const distPlayer = enemy.position.distanceTo(this.playerPos);

      // Distance-cull shadow casting on distant BR bots (>34m) to cut shadow pass draw calls
      if (isBr && this.renderer.shadowMap.enabled) {
        const wantShadow = distPlayer < 34;
        if (wantShadow !== enemy.shadowActive) {
          enemy.shadowActive = wantShadow;
          enemy.group.traverse((obj) => {
            if (obj instanceof THREE.Mesh && obj.geometry.boundingSphere && obj.geometry.boundingSphere.radius >= 0.15) {
              obj.castShadow = wantShadow;
            }
          });
        }
      }

      // Staggered line-of-sight & bot-vs-bot checks (fast analytic AABB, ~4-5 Hz in BR)
      enemy.aiScanTimer -= dt;
      if (enemy.aiScanTimer <= 0) {
        enemy.aiScanTimer = isBr ? 0.22 + Math.random() * 0.1 : 0.1 + Math.random() * 0.04;
        enemy.cachedCanSeePlayer = distPlayer < 46 && this.hasLineOfSight(enemyEye, playerEye);

        let bestBot: EnemyActor | null = null;
        let bestBotDist = Infinity;
        if (isBr) {
          for (let j = 0; j < this.enemies.length; j++) {
            const other = this.enemies[j];
            if (other.id === enemy.id || other.hp <= 0) continue;
            const d = enemy.position.distanceTo(other.position);
            if (d < 36 && d < bestBotDist) {
              const otherEye = _vecD.set(other.position.x, other.position.y + 1.45, other.position.z);
              if (this.hasLineOfSight(enemyEye, otherEye)) {
                bestBotDist = d;
                bestBot = other;
              }
            }
          }
        }
        enemy.cachedTargetBot = bestBot;
        enemy.cachedTargetBotDist = bestBotDist;
      }

      if (enemy.cachedTargetBot && enemy.cachedTargetBot.hp <= 0) {
        enemy.cachedTargetBot = null;
        enemy.cachedTargetBotDist = Infinity;
      }

      const canSeePlayer = enemy.cachedCanSeePlayer && distPlayer < 46;
      const targetBot = enemy.cachedTargetBot;
      const targetBotDist = targetBot ? enemy.position.distanceTo(targetBot.position) : Infinity;

      const engageBot = Boolean(targetBot && (!canSeePlayer || targetBotDist < distPlayer * 0.9));
      const canSee = engageBot || canSeePlayer;
      const dist = engageBot ? targetBotDist : distPlayer;
      const targetPos = engageBot && targetBot ? targetBot.position : this.playerPos;

      if (canSee) {
        enemy.alertTimer = 8;
        if (!isBr) this.alertSquadAround(enemy.position, 22);
      } else if (enemy.alertTimer > 0) {
        enemy.alertTimer -= dt;
      }

      const outsideZone =
        isBr &&
        Math.hypot(enemy.position.x - this.brSafeX, enemy.position.z - this.brSafeZ) >
          this.brSafeRadius - 2.5;

      // State transitions
      if (enemy.state === 'cover') {
        enemy.coverTimer -= dt;
        if (enemy.coverTimer <= 0) {
          enemy.state = canSee ? 'attack' : 'chase';
        }
      } else if (canSee && dist < (enemy.type === 'sniper' ? 38 : 28)) {
        enemy.state = 'attack';
      } else if (enemy.alertTimer > 0) {
        enemy.state = 'chase';
      } else {
        enemy.state = 'patrol';
      }

      let moveTarget: THREE.Vector3 | null = null;
      let moveSpeed = enemy.speed;

      if (outsideZone) {
        moveTarget = _vecC.set(this.brSafeX, 0, this.brSafeZ);
        moveSpeed *= 1.18;
      } else if (enemy.state === 'patrol') {
        moveTarget = this.builtMap.patrolPoints[enemy.patrolIndex];
        moveSpeed *= 0.55;
        if (enemy.position.distanceTo(moveTarget) < 1.5) {
          enemy.patrolIndex = (enemy.patrolIndex + 1) % this.builtMap.patrolPoints.length;
        }
      } else if (enemy.state === 'cover' && enemy.targetCover) {
        moveTarget = enemy.targetCover;
        moveSpeed *= 1.15;
      } else if (enemy.state === 'chase') {
        moveTarget = targetPos;
      } else if (enemy.state === 'attack') {
        if (dist > 18 && enemy.type !== 'sniper') {
          moveTarget = targetPos;
          moveSpeed *= 0.6;
        }
      }

      if (moveTarget && enemy.position.distanceTo(moveTarget) > 1.2) {
        const dx = moveTarget.x - enemy.position.x;
        const dz = moveTarget.z - enemy.position.z;
        const len = Math.hypot(dx, dz) || 1;
        enemy.position.x += (dx / len) * moveSpeed * dt;
        enemy.position.z += (dz / len) * moveSpeed * dt;
        this.resolveCircleAABB(enemy.position, 0.48, 1.8);
        enemy.walkPhase += dt * 9;
        enemy.legs[0].rotation.x = Math.sin(enemy.walkPhase) * 0.45;
        enemy.legs[1].rotation.x = -Math.sin(enemy.walkPhase) * 0.45;

        if (enemy.state !== 'attack') {
          enemy.yaw = Math.atan2(dx, dz);
        }
      } else {
        enemy.legs[0].rotation.x = THREE.MathUtils.damp(enemy.legs[0].rotation.x, 0, 10, dt);
        enemy.legs[1].rotation.x = THREE.MathUtils.damp(enemy.legs[1].rotation.x, 0, 10, dt);
      }

      if (enemy.state === 'attack' || canSee) {
        enemy.yaw = Math.atan2(targetPos.x - enemy.position.x, targetPos.z - enemy.position.z);
        enemy.fireCooldown -= dt;
        if (enemy.fireCooldown <= 0 && canSee) {
          enemy.fireCooldown =
            enemy.type === 'sniper' ? 1.8 : enemy.type === 'pesado' ? 0.28 : 0.55 + enemy.reactionDelay;
          if (engageBot && targetBot) {
            this.enemyFireAtBot(enemy, targetBot);
          } else {
            this.enemyFireAtPlayer(enemy);
          }
        }
      }

      enemy.group.position.copy(enemy.position);
      enemy.group.rotation.y = enemy.yaw;

      if (enemy.hitFlashTimer > 0) {
        enemy.hitFlashTimer -= dt;
        enemy.torso.scale.setScalar(1.04);
      } else {
        enemy.torso.scale.setScalar(1.0);
      }
    }
  }

  private enemyFireAtBot(shooter: EnemyActor, victim: EnemyActor): void {
    const start = _vecD.set(shooter.position.x, shooter.position.y + 1.45, shooter.position.z);
    const target = _vecE.set(
      victim.position.x + (Math.random() - 0.5) * 0.7,
      victim.position.y + 1.25 + (Math.random() - 0.5) * 0.4,
      victim.position.z + (Math.random() - 0.5) * 0.7
    );
    this.spawnTracer(start, target, false);

    if (Math.random() < shooter.accuracy * 0.72) {
      victim.hp -= shooter.damage * 1.15;
      victim.hitFlashTimer = 0.12;
      victim.alertTimer = 8;
      if (victim.hp <= 0) {
        this.scene.remove(victim.group);
        const idx = this.enemies.indexOf(victim);
        if (idx !== -1) this.enemies.splice(idx, 1);
        const dropWeaponId =
          victim.type === 'sniper'
            ? 'm24_sentinela'
            : victim.type === 'pesado'
              ? 'scar_tempestade'
              : 'ak74_fantasma';
        this.spawnBrLoot(victim.position, 'weapon', dropWeaponId);
        this.spawnBrLoot(
          _vecF.copy(victim.position).add(_vecD.set(0.9, 0, 0.5)),
          Math.random() > 0.5 ? 'armor' : 'medkit'
        );
        this.killFeed.unshift({
          id: this.killFeedSeq++,
          text: `${shooter.label} eliminou ${victim.label}`,
          isHeadshot: false,
        });
        if (this.killFeed.length > 4) this.killFeed.pop();
        if (this.enemies.length === 0 && this.matchConfig.mode === 'battle_royale') {
          this.score += 1500;
          this.endMatch(true);
        }
      }
    }
  }

  private enemyFireAtPlayer(enemy: EnemyActor): void {
    const start = _vecD.set(enemy.position.x, enemy.position.y + 1.45, enemy.position.z);
    const target = _vecE.set(
      this.playerPos.x + (Math.random() - 0.5) * (1.2 - enemy.accuracy),
      this.playerPos.y + this.eyeHeight * 0.8 + (Math.random() - 0.5) * 0.4,
      this.playerPos.z + (Math.random() - 0.5) * (1.2 - enemy.accuracy)
    );
    this.spawnTracer(start, target, false);

    const isPlayerCrouched = Boolean(this.keys['KeyC'] || this.gpCrouch || this.touchCrouch);
    const hitChance = enemy.accuracy * (isPlayerCrouched ? 0.72 : 1) * Math.max(0.25, 1 - enemy.position.distanceTo(this.playerPos) / 70);
    if (Math.random() < hitChance) {
      this.applyDamageToPlayer(enemy.damage);
    }
  }

  private applyDamageToPlayer(amount: number): void {
    if (this.matchConfig.mode === 'treinamento' || this.matchConfig.mode === 'livre') return;
    audioEngine.playDamage();
    this.cameraShake = Math.max(this.cameraShake, 0.14);
    this.rumbleGamepad(160, 0.55, 0.8);
    this.damageFlash = 0.65;

    let remaining = amount;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.65);
      this.armor = Math.max(0, this.armor - absorbed);
      remaining -= absorbed;
    }
    this.health = Math.max(0, this.health - remaining);

    if (this.health <= 0) {
      this.endMatch(false);
    }
  }

  private updateEntities(dt: number): void {
    // Tracers (shared geometry & material)
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.ttl -= dt;
      if (t.ttl <= 0) {
        this.scene.remove(t.mesh);
        this.tracers.splice(i, 1);
      }
    }

    // Brass Shell Casings (shared geometry & material)
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i];
      c.ttl -= dt;
      c.velocity.y -= 12 * dt;
      c.mesh.position.addScaledVector(c.velocity, dt);
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.y += c.spin.y * dt;
      if (c.mesh.position.y <= 0.04) {
        c.mesh.position.y = 0.04;
        if (!c.clinked) {
          c.clinked = true;
          audioEngine.playShellCasing();
        }
        c.velocity.y = Math.abs(c.velocity.y) * 0.38;
        c.velocity.x *= 0.6;
        c.velocity.z *= 0.6;
      }
      if (c.ttl <= 0) {
        this.scene.remove(c.mesh);
        this.casings.splice(i, 1);
      }
    }

    // Impact Sparks (shared geometry & material)
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.ttl -= dt;
      s.velocity.y -= 14 * dt;
      s.mesh.position.addScaledVector(s.velocity, dt);
      if (s.ttl <= 0) {
        this.scene.remove(s.mesh);
        this.sparks.splice(i, 1);
      }
    }

    // Muzzle Smoke Puffs (hidden while aiming so sight stays clear)
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const sm = this.smokePuffs[i];
      sm.ttl -= dt;
      const p = 1 - sm.ttl / sm.maxTtl;
      sm.mesh.visible = !this.isAds;
      sm.mesh.position.y += dt * 0.45;
      sm.mesh.scale.setScalar(1 + p * 1.1);
      if (sm.ttl <= 0) {
        this.scene.remove(sm.mesh);
        this.smokePuffs.splice(i, 1);
      }
    }

    // Projectiles (Grenade launcher & RPG-7 rocket)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.ttl -= dt;
      p.velocity.y -= (p.isRocket ? 1.8 : 14) * dt;
      const nextPos = _vecA.copy(p.mesh.position).addScaledVector(p.velocity, dt);

      let exploded = p.ttl <= 0 || nextPos.y <= 0.15;
      if (!exploded) {
        for (const en of this.enemies) {
          if (en.position.distanceTo(nextPos) < 1.35) {
            exploded = true;
            break;
          }
        }
      }
      if (!exploded) {
        for (const box of this.builtMap.colliders) {
          if (
            nextPos.x >= box.minX &&
            nextPos.x <= box.maxX &&
            nextPos.y >= box.minY &&
            nextPos.y <= box.maxY &&
            nextPos.z >= box.minZ &&
            nextPos.z <= box.maxZ
          ) {
            exploded = true;
            break;
          }
        }
      }

      if (exploded) {
        this.detonateAt(nextPos, p.damage, Boolean(p.isRocket));
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      } else {
        p.mesh.position.copy(nextPos);
      }
    }

    // Explosions (uses shared geometry, disposes per-instance fade material)
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.ttl -= dt;
      const progress = 1 - ex.ttl / ex.maxTtl;
      ex.mesh.scale.setScalar(1 + progress * 6.5);
      (ex.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - progress));
      if (ex.ttl <= 0) {
        this.scene.remove(ex.mesh);
        (ex.mesh.material as THREE.Material).dispose();
        this.explosions.splice(i, 1);
      }
    }

    // Pickups
    for (const pk of this.pickups) {
      if (pk.respawnTimer > 0) {
        pk.respawnTimer -= dt;
        pk.mesh.visible = pk.respawnTimer <= 0;
        continue;
      }
      pk.mesh.rotation.y += dt * 1.8;
      if (pk.position.distanceTo(this.playerPos) < 1.8) {
        let collected = false;
        if (pk.type === 'health' && this.health < this.maxHealth) {
          this.health = Math.min(this.maxHealth, this.health + 40);
          collected = true;
        } else if (pk.type === 'armor' && this.armor < this.maxArmor) {
          this.armor = Math.min(this.maxArmor, this.armor + 35);
          collected = true;
        } else if (pk.type === 'ammo') {
          const w = this.slots[this.activeSlot];
          if (w && w.reserveAmmo < w.def.reserveAmmo) {
            w.reserveAmmo = Math.min(w.def.reserveAmmo, w.reserveAmmo + w.magSize * 2);
            collected = true;
          }
        }
        if (collected) {
          audioEngine.playPickup();
          pk.respawnTimer = 18;
          pk.mesh.visible = false;
        }
      }
    }

    // Training targets animation
    if (this.matchConfig.mode === 'treinamento') {
      const t = this.elapsedTime;
      for (const tgt of this.trainingTargets) {
        if (tgt.downTimer > 0) {
          tgt.downTimer -= dt;
          tgt.group.rotation.x = THREE.MathUtils.damp(tgt.group.rotation.x, -Math.PI * 0.48, 16, dt);
        } else {
          tgt.group.rotation.x = THREE.MathUtils.damp(tgt.group.rotation.x, 0, 12, dt);
          if (tgt.moveAmp > 0) {
            tgt.group.position.x = tgt.baseX + Math.sin(t * tgt.moveSpeed + tgt.id) * tgt.moveAmp;
          }
        }
      }
    }

    // Battle Royale shrinking safe zone, supply drops & ground loot
    if (this.matchConfig.mode === 'battle_royale') {
      this.updateBattleRoyale(dt);
    }
  }

  private updateBattleRoyale(dt: number): void {
    const phaseDurations = [18, 16, 14, 10];
    const shrinkDurations = [16, 14, 12, 10];
    const phaseRadii = [
      Math.round(this.builtMap.bounds * 0.66),
      Math.round(this.builtMap.bounds * 0.42),
      Math.round(this.builtMap.bounds * 0.22),
      6,
    ];

    if (this.brZonePhase <= 4) {
      this.brZoneTimer -= dt;
      if (!this.brZoneShrinking) {
        if (this.brZoneTimer <= 0) {
          this.brZoneShrinking = true;
          this.brZoneTimer = shrinkDurations[this.brZonePhase - 1] ?? 12;
          this.brPrevX = this.brSafeX;
          this.brPrevZ = this.brSafeZ;
          this.brPrevRadius = this.brSafeRadius;

          if (this.brZonePhase >= 2 && this.brAirdropPhaseSpawned < this.brZonePhase) {
            this.brAirdropPhaseSpawned = this.brZonePhase;
            const dropWeapon = this.brZonePhase === 2 ? 'awm_crepusculo' : 'barrett_m82';
            const dropPos = new THREE.Vector3(
              this.brNextX + (Math.random() - 0.5) * 8,
              0,
              this.brNextZ + (Math.random() - 0.5) * 8
            );
            this.resolveCircleAABB(dropPos, 0.8, 1.2);
            this.spawnBrLoot(dropPos, 'weapon', dropWeapon, true);
            this.spawnBrLoot(dropPos.clone().add(new THREE.Vector3(1.5, 0, 0)), 'armor', undefined, true);
          }
        }
      } else {
        const totalShrink = shrinkDurations[this.brZonePhase - 1] ?? 12;
        const progress = THREE.MathUtils.clamp(1 - this.brZoneTimer / totalShrink, 0, 1);
        this.brSafeX = THREE.MathUtils.lerp(this.brPrevX, this.brNextX, progress);
        this.brSafeZ = THREE.MathUtils.lerp(this.brPrevZ, this.brNextZ, progress);
        this.brSafeRadius = THREE.MathUtils.lerp(this.brPrevRadius, this.brNextRadius, progress);

        if (this.brZoneTimer <= 0) {
          this.brZoneShrinking = false;
          this.brZonePhase += 1;
          if (this.brZonePhase <= 4) {
            this.brZoneTimer = phaseDurations[this.brZonePhase - 1] ?? 12;
            const shift = this.brSafeRadius * 0.35;
            this.brNextX = this.brSafeX + (Math.random() - 0.5) * shift;
            this.brNextZ = this.brSafeZ + (Math.random() - 0.5) * shift;
            this.brNextRadius = phaseRadii[this.brZonePhase - 1] ?? 6;
          }
        }
      }
    }

    if (this.brZoneMesh) {
      this.brZoneMesh.position.set(this.brSafeX, 17, this.brSafeZ);
      this.brZoneMesh.scale.set(Math.max(1, this.brSafeRadius), 1, Math.max(1, this.brSafeRadius));
      const mat = this.brZoneMesh.material as THREE.MeshBasicMaterial;
      mat.color.set(this.brZoneShrinking ? '#ef4444' : '#0ea5e9');
    }

    // Storm damage outside safe zone every 1s
    this.brStormTick += dt;
    if (this.brStormTick >= 1.0) {
      this.brStormTick = 0;
      const pDist = Math.hypot(this.playerPos.x - this.brSafeX, this.playerPos.z - this.brSafeZ);
      if (pDist > this.brSafeRadius) {
        const stormDmg = 3 + this.brZonePhase * 2.5;
        this.damageFlash = 0.45;
        this.health = Math.max(0, this.health - stormDmg);
        if (this.health <= 0) {
          this.endMatch(false);
          return;
        }
      }
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const en = this.enemies[i];
        const eDist = Math.hypot(en.position.x - this.brSafeX, en.position.z - this.brSafeZ);
        if (eDist > this.brSafeRadius) {
          en.hp -= 5 + this.brZonePhase * 3;
          if (en.hp <= 0) {
            this.scene.remove(en.group);
            this.enemies.splice(i, 1);
            this.killFeed.unshift({
              id: this.killFeedSeq++,
              text: `${en.label} caiu fora da Zona Segura`,
              isHeadshot: false,
            });
            if (this.killFeed.length > 4) this.killFeed.pop();
            if (this.enemies.length === 0) {
              this.score += 1500;
              this.endMatch(true);
              return;
            }
          }
        }
      }
    }

    // Loot rotation, distance culling (>48m hidden except airdrops), Free Fire auto-pickup & [E] swap prompt
    let nearest: BrLootItem | null = null;
    let nearestDistSq = 2.6 * 2.6;
    for (let i = this.brLoot.length - 1; i >= 0; i--) {
      const item = this.brLoot[i];
      const dx = item.position.x - this.playerPos.x;
      const dz = item.position.z - this.playerPos.z;
      const dSq = dx * dx + dz * dz;

      const maxVisSq = item.isAirdrop ? 135 * 135 : 48 * 48;
      if (dSq > maxVisSq) {
        if (item.mesh.visible) item.mesh.visible = false;
        continue;
      }
      if (!item.mesh.visible) item.mesh.visible = true;
      item.mesh.rotation.y += dt * 1.4;

      // Auto-loot supplies or weapons for empty primary/special slots when walking close
      if (dSq < 1.45 * 1.45) {
        let shouldAuto = false;
        if (item.kind === 'ammo') {
          const w = this.slots[this.activeSlot];
          if (w && w.reserveAmmo < w.def.reserveAmmo * 1.5) shouldAuto = true;
        } else if (item.kind === 'medkit' && this.medkits < 5) {
          shouldAuto = true;
        } else if (item.kind === 'armor' && this.armor < this.maxArmor) {
          shouldAuto = true;
        } else if (item.kind === 'weapon' && item.weaponId) {
          const def = getWeaponById(item.weaponId);
          const slotKey = def.slotType === 'special' ? 'special' : def.slotType === 'secondary' ? 'secondary' : 'primary';
          if (!this.slots[slotKey]) shouldAuto = true;
        }
        if (shouldAuto) {
          this.pickupBrLoot(item);
          continue;
        }
      }

      if (dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = item;
      }
    }
    this.brNearbyLoot = nearest;
  }

  private endMatch(victory: boolean): void {
    if (this.matchStatus === 'victory' || this.matchStatus === 'defeat') return;
    this.matchStatus = victory ? 'victory' : 'defeat';
    document.exitPointerLock?.();

    const diff = DIFFICULTIES.find((d) => d.id === this.matchConfig.difficulty) ?? DIFFICULTIES[1];
    const mission = CAMPAIGN_MISSIONS.find((m) => m.id === this.matchConfig.missionId);
    const challenge = SPECIAL_CHALLENGES.find((c) => c.id === this.matchConfig.challengeId);

    let creditsEarned = Math.round((this.kills * 25 + this.headshots * 15 + this.score * 0.1) * diff.rewardMult);
    let xpEarned = Math.round((this.kills * 18 + this.headshots * 10 + 60) * diff.rewardMult);

    if (this.matchConfig.mode === 'battle_royale' && victory) {
      creditsEarned += 1200;
      xpEarned += 650;
    } else if (victory && mission) {
      creditsEarned += mission.rewardCredits;
      xpEarned += mission.rewardXp;
    } else if (victory && challenge) {
      creditsEarned += challenge.rewardCredits;
      xpEarned += challenge.rewardXp;
    } else if (this.matchConfig.mode === 'treinamento') {
      creditsEarned = Math.round(this.trainingHits * 12 + this.trainingHeadshots * 10);
      xpEarned = Math.round(this.trainingHits * 10 + 40);
    }

    this.pushHud();
    this.onMatchEnd({
      victory,
      mode: this.matchConfig.mode,
      mapId: this.matchConfig.mapId,
      difficulty: this.matchConfig.difficulty,
      missionId: this.matchConfig.missionId,
      challengeId: this.matchConfig.challengeId,
      score: Math.round(this.score),
      kills: this.kills,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      waveReached: this.wave,
      durationSec: this.elapsedTime,
      creditsEarned,
      xpEarned,
      trainingHits: this.trainingHits,
    });
  }

  private getObjectiveText(): { title: string; detail: string } {
    const mode = this.matchConfig.mode;
    if (mode === 'battle_royale') {
      return {
        title: `BATTLE ROYALE · ZONA ${Math.min(4, this.brZonePhase)}`,
        detail: `Sobreviventes: ${this.enemies.length + 1} / ${this.brTotalPlayers}`,
      };
    }
    if (mode === 'campanha') {
      const m = CAMPAIGN_MISSIONS.find((x) => x.id === this.matchConfig.missionId);
      return {
        title: m ? m.codeName : 'MISSÃO DE CAMPANHA',
        detail: `Inimigos eliminados: ${this.kills} / ${this.targetKillGoal}`,
      };
    }
    if (mode === 'sobrevivencia') {
      return {
        title: `SOBREVIVÊNCIA · ONDA ${this.wave}`,
        detail: `Hostis restantes na onda: ${this.enemies.length}`,
      };
    }
    if (mode === 'treinamento') {
      return {
        title: 'ESTANDE DE TREINAMENTO TÁTICO',
        detail: `Acertos: ${this.trainingHits} · Na cabeça: ${this.trainingHeadshots}`,
      };
    }
    if (mode === 'desafios') {
      const c = SPECIAL_CHALLENGES.find((x) => x.id === this.matchConfig.challengeId);
      return {
        title: c ? c.title.toUpperCase() : 'DESAFIO ESPECIAL',
        detail: `Progresso: ${this.kills} / ${this.targetKillGoal} hostis`,
      };
    }
    if (mode === 'multiplayer_1v1' && this.matchConfig.multiplayer) {
      const mp = this.matchConfig.multiplayer;
      const myKills = mp.localSlot === 1 ? this.mpHostKills : this.mpGuestKills;
      const oppKills = mp.localSlot === 1 ? this.mpGuestKills : this.mpHostKills;
      return {
        title: `DUELO 1X1 ONLINE · SALA ${mp.roomCode}`,
        detail: `${mp.localNickname} ${myKills} × ${oppKills} ${mp.opponentNickname} (Meta: ${mp.scoreLimit})`,
      };
    }
    return {
      title: 'MODO LIVRE — RECONHECIMENTO',
      detail: this.matchConfig.freeRoamHostiles
        ? `Patrulhas ativas: ${this.enemies.length} · Eliminações: ${this.kills}`
        : 'Exploração livre do terreno tático',
    };
  }

  private pushHud(): void {
    const w = this.slots[this.activeSlot];
    const obj = this.getObjectiveText();
    const horizSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const isBr = this.matchConfig.mode === 'battle_royale';
    const outsideZone =
      isBr &&
      Math.hypot(this.playerPos.x - this.brSafeX, this.playerPos.z - this.brSafeZ) >
        this.brSafeRadius;

    this.onHudUpdate({
      health: Math.ceil(this.health),
      maxHealth: this.maxHealth,
      armor: Math.ceil(this.armor),
      maxArmor: this.maxArmor,
      ammoInMag: w?.ammoInMag ?? 0,
      reserveAmmo: w?.reserveAmmo ?? 0,
      magSize: w?.magSize ?? 1,
      weaponName: w?.def.name ?? 'Desarmado',
      weaponCategory: w?.def.category ?? 'rifles',
      activeSlot: this.activeSlot,
      isMelee: Boolean(w?.def.isMelee),
      isReloading: this.isReloading,
      reloadProgress:
        this.isReloading && w ? 1 - this.reloadTimer / w.def.reloadTime : 0,
      isAds: this.isAds,
      hasScopeOverlay: Boolean(this.isAds && w?.hasScopeOverlay),
      scopeZoom: w ? w.scopeZoomLevels[w.scopeZoomIndex] || 4 : 1,
      scopeZoomLevels: w ? w.scopeZoomLevels : [1],
      rangefinderMeters: this.rangefinderMeters,
      breathStamina: Math.round(this.breathStamina),
      isHoldingBreath: this.isHoldingBreath,
      weaponCaliber: w?.def.caliber ?? '',
      isCrouching: Boolean(this.keys['KeyC'] || this.keys['ControlLeft'] || this.gpCrouch || this.touchCrouch),
      isSprinting: Boolean(
        (this.keys['ShiftLeft'] || this.gpSprint || this.touchSprint) &&
          (this.keys['KeyW'] || this.gpForward > 0.35 || this.touchForward > 0.35) &&
          !this.isAds
      ),
      isSliding: this.slideTimer > 0,
      crosshairSpread:
        (this.isAds ? 4 : 10) + horizSpeed * 1.4 + this.recoilPitch * 140,
      hitmarkerType: this.hitmarkerTimer > 0 ? this.hitmarkerType : 'none',
      damageFlash: this.damageFlash,
      damagePopup: this.damagePopup ?? undefined,
      score: Math.round(this.score),
      kills: this.kills,
      headshots: this.headshots,
      wave: this.wave,
      enemiesRemaining:
        this.matchConfig.mode === 'campanha' || this.matchConfig.mode === 'desafios'
          ? Math.max(0, this.targetKillGoal - this.kills)
          : this.enemies.length,
      elapsedTime: this.elapsedTime,
      timeLimit: this.timeLimit,
      objectiveTitle: obj.title,
      objectiveDetail: obj.detail,
      killFeed: [...this.killFeed],
      playerPos: { x: this.playerPos.x, z: this.playerPos.z, yaw: this.yaw },
      minimapEnemies: this.enemies.map((e) => ({
        x: e.position.x,
        z: e.position.z,
        alerted: e.alertTimer > 0,
        isBoss: e.type === 'comandante',
      })),
      minimapBoxes: this.builtMap.minimapBoxes,
      minimapBounds: this.builtMap.bounds,
      medkits: this.medkits,
      matchStatus: this.matchStatus,
      gamepadConnected: this.gamepadConnected,
      gamepadName: this.gamepadName,
      gamepadActive: this.gamepadPlayActive,
      touchActive: this.touchPlayActive,
      fps: this.currentFps,
      frameTimeMs: this.frameTimeMs,
      multiplayer1v1:
        this.matchConfig.mode === 'multiplayer_1v1' && this.matchConfig.multiplayer
          ? {
              localKills:
                this.matchConfig.multiplayer.localSlot === 1 ? this.mpHostKills : this.mpGuestKills,
              opponentKills:
                this.matchConfig.multiplayer.localSlot === 1 ? this.mpGuestKills : this.mpHostKills,
              scoreLimit: this.matchConfig.multiplayer.scoreLimit,
              opponentNickname: this.matchConfig.multiplayer.opponentNickname,
              opponentConnected: this.mpOpponentOnline,
              respawnTimer: this.mpRespawnTimer,
              connectionStatus:
                this.mpConnectionStatus === 'reconnecting'
                  ? 'reconnecting'
                  : this.mpOpponentOnline
                    ? 'online'
                    : 'opponent_offline',
            }
          : undefined,
      interactPrompt: this.brNearbyLoot
        ? this.brNearbyLoot.kind === 'weapon' &&
          this.brNearbyLoot.weaponId &&
          this.slots[
            getWeaponById(this.brNearbyLoot.weaponId).slotType === 'special'
              ? 'special'
              : getWeaponById(this.brNearbyLoot.weaponId).slotType === 'secondary'
                ? 'secondary'
                : 'primary'
          ]
          ? `${this.touchPlayActive ? 'Toque para trocar por' : this.gamepadLastUsed ? '[X] Trocar por' : '[E] Trocar por'} ${this.brNearbyLoot.label}`
          : `${this.touchPlayActive ? 'Toque para pegar' : this.gamepadLastUsed ? '[X] Pegar' : '[E] Pegar'} ${this.brNearbyLoot.label}`
        : undefined,
      battleRoyale: isBr
        ? {
            aliveCount: this.enemies.length + 1,
            totalPlayers: this.brTotalPlayers,
            zonePhase: Math.min(4, this.brZonePhase),
            zoneTimer: Math.max(0, Math.ceil(this.brZoneTimer)),
            zoneShrinking: this.brZoneShrinking,
            outsideZone,
            safeZone: {
              x: this.brSafeX,
              z: this.brSafeZ,
              radius: this.brSafeRadius,
              nextX: this.brNextX,
              nextZ: this.brNextZ,
              nextRadius: this.brNextRadius,
            },
          }
        : undefined,
      trainingStats:
        this.matchConfig.mode === 'treinamento'
          ? {
              hits: this.trainingHits,
              headshots: this.trainingHeadshots,
              shots: this.shotsFired,
              streak: this.trainingStreak,
            }
          : undefined,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    this.fpsFrames = 0;
    this.fpsWindowStart = performance.now();

    const tick = () => {
      if (this.disposed) return;
      const dt = Math.min(this.clock.getDelta(), 0.08);

      // Live smoothed FPS calculation using real wall-clock window
      this.fpsFrames += 1;
      const now = performance.now();
      const spanSec = (now - this.fpsWindowStart) / 1000;
      if (spanSec >= 0.35) {
        this.currentFps = Math.max(1, Math.round(this.fpsFrames / spanSec));
        this.frameTimeMs = Math.round(((spanSec * 1000) / this.fpsFrames) * 10) / 10;
        this.fpsFrames = 0;
        this.fpsWindowStart = now;
      }

      const overlayVisible =
        this.matchStatus !== 'playing' || (!this.isLocked && !this.gamepadPlayActive && !this.touchPlayActive);
      this.updateGamepad(dt, overlayVisible);

      if (this.matchStatus === 'playing') {
        this.elapsedTime += dt;
        if (this.timeLimit && this.elapsedTime >= this.timeLimit) {
          this.endMatch(false);
          return;
        }
        if (this.hitmarkerTimer > 0) this.hitmarkerTimer -= dt;
        if (this.damageFlash > 0) this.damageFlash = Math.max(0, this.damageFlash - dt * 1.8);

        this.updatePlayer(dt);
        this.updateEnemies(dt);
        this.updateEntities(dt);

        this.hudThrottle += dt;
        const hudInterval = this.matchConfig.mode === 'battle_royale' ? 0.075 : 0.05;
        if (this.hudThrottle >= hudInterval) {
          this.hudThrottle = 0;
          this.pushHud();
        }
      }

      this.renderFrameIndex += 1;
      if (this.renderer.shadowMap.enabled && this.matchConfig.mode === 'battle_royale') {
        if (this.builtMap.keyLight && this.builtMap.sunOffset && this.renderFrameIndex % 2 === 0) {
          const sx = Math.round(this.playerPos.x * 0.25) * 4;
          const sz = Math.round(this.playerPos.z * 0.25) * 4;
          this.builtMap.keyLight.target.position.set(sx, 0, sz);
          this.builtMap.keyLight.position.set(
            sx + this.builtMap.sunOffset.x,
            this.builtMap.sunOffset.y,
            sz + this.builtMap.sunOffset.z
          );
          this.renderer.shadowMap.needsUpdate = true;
        }
      }

      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.renderer.render(this.scene, this.camera);
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    document.exitPointerLock?.();

    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    window.removeEventListener('mousemove', this.handleMouseMoveBound);
    this.renderer.domElement.removeEventListener('mousedown', this.handleMouseDownBound);
    window.removeEventListener('mouseup', this.handleMouseUpBound);
    window.removeEventListener('wheel', this.handleWheelBound);
    document.removeEventListener('pointerlockchange', this.handleLockChangeBound);
    this.renderer.domElement.removeEventListener('contextmenu', this.handleContextMenuBound);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnectedBound);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnectedBound);

    this.sharedTracerGeo.dispose();
    this.sharedTracerLightMat.dispose();
    this.sharedTracerHeavyMat.dispose();
    this.sharedCasingGeo.dispose();
    this.sharedCasingMat.dispose();
    this.sharedSparkGeo.dispose();
    this.sharedSparkMatA.dispose();
    this.sharedSparkMatB.dispose();
    this.sharedBloodMat.dispose();
    this.sharedSmokeGeo.dispose();
    this.sharedSmokeMat.dispose();
    this.sharedDecalGeo.dispose();
    this.sharedDecalMat.dispose();
    this.sharedGrenadeGeo.dispose();
    this.sharedGrenadeMat.dispose();
    this.sharedExplosionGeo.dispose();
    this.sharedHitMat.dispose();
    this.sharedBodyHitGeo.dispose();
    this.sharedHeadHitGeo.dispose();
    this.sharedLootRingGeo.dispose();
    this.sharedLootShimmerGeo.dispose();
    this.sharedLootShimmerAirGeo.dispose();
    this.sharedLootMatCache.forEach((m) => m.dispose());
    this.sharedLootMatCache.clear();

    this.mpSession?.dispose();
    this.mpSession = null;
    this.builtMap.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  public async forfeitMultiplayerMatch(): Promise<void> {
    if (this.matchConfig.mode === 'multiplayer_1v1' && this.matchConfig.multiplayer) {
      await leaveOnlineRoom(this.matchConfig.multiplayer.roomId);
    }
  }

  private syncLocalMultiplayerState(dt: number): void {
    if (!this.mpSession || !this.matchConfig.multiplayer) return;
    this.mpStateSyncTimer -= dt;
    if (this.mpStateSyncTimer > 0) return;
    this.mpStateSyncTimer = 0.04; // 25 Hz em tempo real

    const w = this.slots[this.activeSlot];
    const weaponId = w?.def.id || 'ar15_vanguarda';
    const skinId = this.saveData.weaponConfigs[weaponId]?.skinId || 'skin_padrao';

    this.mpSession.sendState({
      userId: this.matchConfig.multiplayer.localUserId,
      x: this.playerPos.x,
      y: this.playerPos.y,
      z: this.playerPos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      crouch: Boolean(this.keys['KeyC'] || this.keys['ControlLeft'] || this.gpCrouch || this.touchCrouch),
      sprint: Boolean(
        (this.keys['ShiftLeft'] || this.gpSprint || this.touchSprint) &&
          (this.keys['KeyW'] || this.gpForward > 0.35 || this.touchForward > 0.35) &&
          !this.isAds
      ),
      ads: this.isAds,
      firing: this.isMouseDown || this.gpFiring || this.touchFiring,
      weaponId,
      skinId,
      hp: Math.ceil(this.health),
      armor: Math.ceil(this.armor),
      alive: this.mpRespawnTimer <= 0 && this.matchStatus === 'playing',
      seq: this.mpStateSeq++,
      ts: Date.now(),
    });
  }

  private handleRemoteState(pkt: RemoteStatePacket): void {
    const rp = this.remotePlayer;
    if (!rp || pkt.seq <= rp.lastSeq) return;
    rp.lastSeq = pkt.seq;
    rp.targetPos.set(pkt.x, pkt.y, pkt.z);
    rp.targetYaw = pkt.yaw;
    rp.targetPitch = pkt.pitch;
    rp.crouch = pkt.crouch;
    rp.sprint = pkt.sprint;
    rp.ads = pkt.ads;
    rp.hp = pkt.hp;
    rp.armor = pkt.armor;
    rp.alive = pkt.alive;
    this.mpOpponentOnline = true;

    if (pkt.weaponId && (pkt.weaponId !== rp.currentWeaponId || pkt.skinId !== rp.currentSkinId)) {
      rp.currentWeaponId = pkt.weaponId;
      rp.currentSkinId = pkt.skinId || 'skin_padrao';
      while (rp.weaponMount.children.length > 0) {
        rp.weaponMount.remove(rp.weaponMount.children[0]);
      }
      const newMesh = buildWeaponModel(
        rp.currentWeaponId,
        { skinId: rp.currentSkinId, attachments: {} },
        this.maxAniso,
        false
      );
      newMesh.rotation.y = -Math.PI * 0.86;
      newMesh.scale.setScalar(0.95);
      rp.weaponMount.add(newMesh);
    }
  }

  private handleRemoteFire(pkt: RemoteFirePacket): void {
    const wDef = getWeaponById(pkt.weaponId);
    const dist = this.playerPos.distanceTo(_vecA.set(pkt.ox, pkt.oy, pkt.oz));
    if (dist < 85) {
      if (pkt.isMelee) {
        audioEngine.playKnifeSwing(pkt.isHeavy);
      } else {
        audioEngine.playWeaponFire(
          wDef.isAntiMateriel ? 'snipers' : wDef.category,
          pkt.silenced,
          true,
          wDef.id
        );
      }
    }

    if (pkt.isMelee) return;

    const origin = new THREE.Vector3(pkt.ox, pkt.oy - 0.12, pkt.oz);
    const dir = new THREE.Vector3(pkt.dx, pkt.dy, pkt.dz).normalize();
    _ray.set(origin, dir);
    _ray.far = Math.min(wDef.range, 110);
    const hits = _ray.intersectObjects(this.worldRaycastTargets, false);
    const endPoint =
      hits.length > 0
        ? hits[0].point
        : origin.clone().addScaledVector(dir, Math.min(wDef.range, 90));
    this.spawnTracer(origin, endPoint, pkt.isHeavy);
    if (hits.length > 0) {
      this.spawnImpactSparks(hits[0].point);
    }
  }

  private handleRemoteHit(pkt: RemoteHitPacket): void {
    if (this.matchStatus !== 'playing' || this.mpRespawnTimer > 0 || this.mpDeathLock || this.mpEnded) {
      return;
    }
    if (this.mpProcessedHitSeqs.has(pkt.hitSeq)) return;
    this.mpProcessedHitSeqs.add(pkt.hitSeq);
    if (this.mpProcessedHitSeqs.size > 200) {
      const oldest = this.mpProcessedHitSeqs.values().next().value;
      if (oldest !== undefined) this.mpProcessedHitSeqs.delete(oldest);
    }

    audioEngine.playDamage();
    this.cameraShake = Math.max(this.cameraShake, 0.15);
    this.rumbleGamepad(160, 0.55, 0.8);
    this.damageFlash = 0.65;

    let remaining = Math.max(1, pkt.damage);
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.65);
      this.armor = Math.max(0, this.armor - absorbed);
      remaining -= absorbed;
    }
    this.health = Math.max(0, this.health - remaining);

    if (this.health <= 0) {
      this.onLocalPlayerEliminatedIn1v1(pkt);
    }
  }

  private async onLocalPlayerEliminatedIn1v1(pkt: RemoteHitPacket): Promise<void> {
    if (this.mpDeathLock || this.mpEnded || !this.matchConfig.multiplayer || !this.mpSession) return;
    this.mpDeathLock = true;
    this.mpRespawnTimer = 2.5;
    this.isAds = false;
    this.isMouseDown = false;
    this.touchFiring = false;
    this.gpFiring = false;

    const mp = this.matchConfig.multiplayer;
    const weaponName = getWeaponById(pkt.weaponId).name;
    this.killFeed.unshift({
      id: this.killFeedSeq++,
      text: `${mp.opponentNickname} eliminou Você (${weaponName})`,
      isHeadshot: pkt.isHead,
    });
    if (this.killFeed.length > 4) this.killFeed.pop();

    // Atualização otimista imediata + persistência validada no banco Supabase
    if (mp.localSlot === 1) {
      this.mpGuestKills += 1;
    } else {
      this.mpHostKills += 1;
    }

    try {
      const updated = await recordOnlineKill(mp.roomId, mp.opponentUserId, mp.localUserId);
      this.mpHostKills = updated.host_kills;
      this.mpGuestKills = updated.guest_kills;
      const finished = updated.status === 'finished';

      this.mpSession.sendEliminated({
        killerId: mp.opponentUserId,
        victimId: mp.localUserId,
        isHead: pkt.isHead,
        weaponName,
        hostKills: updated.host_kills,
        guestKills: updated.guest_kills,
        matchFinished: finished,
        winnerId: updated.winner_id,
      });

      if (finished) {
        this.finishMultiplayerMatch(updated.winner_id === mp.localUserId, false);
      }
    } catch {
      const finished =
        this.mpHostKills >= mp.scoreLimit || this.mpGuestKills >= mp.scoreLimit;
      const winnerId =
        this.mpHostKills >= mp.scoreLimit
          ? mp.localSlot === 1
            ? mp.localUserId
            : mp.opponentUserId
          : this.mpGuestKills >= mp.scoreLimit
            ? mp.localSlot === 2
              ? mp.localUserId
              : mp.opponentUserId
            : null;
      this.mpSession.sendEliminated({
        killerId: mp.opponentUserId,
        victimId: mp.localUserId,
        isHead: pkt.isHead,
        weaponName,
        hostKills: this.mpHostKills,
        guestKills: this.mpGuestKills,
        matchFinished: finished,
        winnerId,
      });
      if (finished) {
        this.finishMultiplayerMatch(winnerId === mp.localUserId, false);
      }
    }
  }

  private handleRemoteEliminated(pkt: RemoteEliminatedPacket): void {
    const mp = this.matchConfig.multiplayer;
    if (!mp || this.mpEnded) return;

    this.mpHostKills = Math.max(this.mpHostKills, pkt.hostKills);
    this.mpGuestKills = Math.max(this.mpGuestKills, pkt.guestKills);

    if (pkt.killerId === mp.localUserId) {
      this.kills = mp.localSlot === 1 ? this.mpHostKills : this.mpGuestKills;
      if (pkt.isHead) this.headshots += 1;
      this.score += pkt.isHead ? 200 : 120;
      if (this.remotePlayer) this.remotePlayer.alive = false;
      this.killFeed.unshift({
        id: this.killFeedSeq++,
        text: `Você eliminou ${mp.opponentNickname} (${pkt.weaponName})`,
        isHeadshot: pkt.isHead,
      });
      if (this.killFeed.length > 4) this.killFeed.pop();
    }

    if (pkt.matchFinished) {
      this.finishMultiplayerMatch(pkt.winnerId === mp.localUserId, false);
    }
  }

  private handleRemoteRespawn(): void {
    if (this.remotePlayer) {
      this.remotePlayer.alive = true;
      this.remotePlayer.hp = 100;
      this.remotePlayer.armor = 50;
    }
  }

  private handleMatchDbUpdate(match: MultiplayerMatchRecord): void {
    const mp = this.matchConfig.multiplayer;
    if (!mp || this.mpEnded) return;
    this.mpHostKills = Math.max(this.mpHostKills, match.host_kills);
    this.mpGuestKills = Math.max(this.mpGuestKills, match.guest_kills);
    this.kills = mp.localSlot === 1 ? this.mpHostKills : this.mpGuestKills;

    if (match.status === 'finished') {
      const won = match.winner_id === mp.localUserId;
      const byForfeit = won && (mp.localSlot === 1 ? this.mpHostKills : this.mpGuestKills) < mp.scoreLimit;
      this.finishMultiplayerMatch(won, byForfeit);
    }
  }

  private respawnInMultiplayer(): void {
    const mp = this.matchConfig.multiplayer;
    if (!mp || this.mpEnded) return;
    this.mpDeathLock = false;
    this.health = this.maxHealth;
    this.armor = this.maxArmor;
    this.damageFlash = 0;

    // Spawn no lado oposto mais distante do adversário
    const spawn1 = this.getMultiplayerSpawn(1);
    const spawn2 = this.getMultiplayerSpawn(2);
    const chosen =
      this.remotePlayer &&
      this.remotePlayer.position.distanceTo(spawn1) > this.remotePlayer.position.distanceTo(spawn2)
        ? spawn1
        : spawn2;
    this.playerPos.copy(chosen);
    this.playerVel.set(0, 0, 0);
    if (this.remotePlayer) {
      this.yaw = Math.atan2(
        -(this.remotePlayer.position.x - chosen.x),
        -(this.remotePlayer.position.z - chosen.z)
      );
    }
    this.pitch = 0;

    for (const slotKey of ['primary', 'secondary', 'special'] as const) {
      const st = this.slots[slotKey];
      if (st) {
        st.ammoInMag = st.magSize;
        st.reserveAmmo = st.def.reserveAmmo;
      }
    }
    this.mpSession?.sendRespawn(mp.localUserId);
  }

  private updateRemotePlayer(dt: number): void {
    const rp = this.remotePlayer;
    if (!rp) return;
    rp.group.visible = rp.alive;
    if (!rp.alive) return;

    const prevX = rp.position.x;
    const prevZ = rp.position.z;
    rp.position.x = THREE.MathUtils.damp(rp.position.x, rp.targetPos.x, 18, dt);
    rp.position.y = THREE.MathUtils.damp(rp.position.y, rp.targetPos.y, 18, dt);
    rp.position.z = THREE.MathUtils.damp(rp.position.z, rp.targetPos.z, 18, dt);

    // Menor diferença angular para yaw suave
    let diffYaw = rp.targetYaw - rp.yaw;
    while (diffYaw > Math.PI) diffYaw -= Math.PI * 2;
    while (diffYaw < -Math.PI) diffYaw += Math.PI * 2;
    rp.yaw += diffYaw * Math.min(1, dt * 16);

    const moved = Math.hypot(rp.position.x - prevX, rp.position.z - prevZ) / Math.max(0.001, dt);
    if (moved > 0.35) {
      rp.walkPhase += dt * (rp.sprint ? 12 : 8.5);
      rp.legs[0].rotation.x = Math.sin(rp.walkPhase) * 0.48;
      rp.legs[1].rotation.x = -Math.sin(rp.walkPhase) * 0.48;
    } else {
      rp.legs[0].rotation.x = THREE.MathUtils.damp(rp.legs[0].rotation.x, 0, 12, dt);
      rp.legs[1].rotation.x = THREE.MathUtils.damp(rp.legs[1].rotation.x, 0, 12, dt);
    }

    rp.group.position.copy(rp.position);
    rp.group.rotation.y = rp.yaw + Math.PI;
    rp.group.scale.y = rp.crouch ? 0.72 : 1.0;

    if (rp.hitFlashTimer > 0) {
      rp.hitFlashTimer -= dt;
      rp.torso.scale.setScalar(1.06);
    } else {
      rp.torso.scale.setScalar(1.0);
    }
    rp.markerMesh.rotation.y += dt * 2.4;
  }

  private finishMultiplayerMatch(victory: boolean, endedByForfeit: boolean): void {
    if (this.mpEnded || !this.matchConfig.multiplayer) return;
    this.mpEnded = true;
    this.matchStatus = victory ? 'victory' : 'defeat';
    document.exitPointerLock?.();

    const mp = this.matchConfig.multiplayer;
    const localKills = mp.localSlot === 1 ? this.mpHostKills : this.mpGuestKills;
    const opponentKills = mp.localSlot === 1 ? this.mpGuestKills : this.mpHostKills;
    const winnerNickname = victory ? mp.localNickname : mp.opponentNickname;
    const creditsEarned = victory ? 450 + localKills * 40 : 120 + localKills * 25;
    const xpEarned = victory ? 320 + localKills * 30 : 110 + localKills * 20;

    this.pushHud();
    this.onMatchEnd({
      victory,
      mode: 'multiplayer_1v1',
      mapId: this.matchConfig.mapId,
      difficulty: this.matchConfig.difficulty,
      score: Math.round(this.score + localKills * 150),
      kills: localKills,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      waveReached: 1,
      durationSec: this.elapsedTime,
      creditsEarned,
      xpEarned,
      multiplayerResult: {
        roomId: mp.roomId,
        localKills,
        opponentKills,
        scoreLimit: mp.scoreLimit,
        opponentNickname: mp.opponentNickname,
        winnerNickname,
        endedByForfeit,
      },
    });
  }
}
