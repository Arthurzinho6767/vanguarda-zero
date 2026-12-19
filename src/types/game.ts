export type WeaponCategory =
  | 'pistolas'
  | 'rifles'
  | 'submetralhadoras'
  | 'snipers'
  | 'escopetas'
  | 'metralhadoras'
  | 'especiais'
  | 'facas';

export type AttachmentSlot = 'optic' | 'muzzle' | 'magazine' | 'grip';

export interface AttachmentDef {
  id: string;
  name: string;
  slot: AttachmentSlot;
  price: number;
  description: string;
  statsMod: {
    accuracy?: number;
    damage?: number;
    range?: number;
    recoil?: number; // negative = less recoil
    magBonus?: number;
    adsFovBonus?: number; // lower fov = more zoom
    silenced?: boolean;
  };
}

export interface WeaponSkinDef {
  id: string;
  name: string;
  price: number;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  metalness: number;
  roughness: number;
  pattern: 'solid' | 'digital' | 'tiger' | 'hex' | 'carbon' | 'gold';
  rarity: 'Comum' | 'Tático' | 'Épico' | 'Lendário';
}

export interface WeaponDef {
  id: string;
  name: string;
  caliber: string;
  category: WeaponCategory;
  slotType: 'primary' | 'secondary' | 'special' | 'knife';
  description: string;
  price: number;
  unlockLevel: number;
  damage: number;
  fireRate: number; // rounds per minute
  magSize: number;
  reserveAmmo: number;
  reloadTime: number; // seconds
  range: number; // meters
  spread: number; // base radians
  adsSpread: number;
  recoilKick: number;
  pellets?: number; // shotguns
  isExplosive?: boolean;
  isRocket?: boolean;
  isSilent?: boolean;
  isMelee?: boolean;
  noCasing?: boolean;
  isAntiMateriel?: boolean;
  isAuto: boolean;
  adsFov: number;
  scopeZoomLevels?: number[];
  stats: {
    damage: number; // 0-100 display
    fireRate: number;
    accuracy: number;
    mobility: number;
    range: number;
  };
}

export type MapId =
  | 'cidade_abandonada'
  | 'base_militar'
  | 'deserto'
  | 'floresta'
  | 'galpao_industrial'
  | 'cidade_moderna'
  | 'instalacao_secreta';

export interface MapDef {
  id: MapId;
  name: string;
  location: string;
  description: string;
  atmosphere: string;
  recommendedWeapons: string;
  accentHex: string;
  skyTop: string;
  skyHorizon: string;
}

export type GameModeId =
  | 'battle_royale'
  | 'campanha'
  | 'sobrevivencia'
  | 'treinamento'
  | 'livre'
  | 'desafios'
  | 'multiplayer_1v1';

export type DifficultyId = 'recruta' | 'soldado' | 'veterano' | 'realista';

export interface CampaignMission {
  id: string;
  order: number;
  codeName: string;
  title: string;
  mapId: MapId;
  briefing: string;
  objectives: string[];
  enemyCount: number;
  timeLimitSec?: number;
  rewardCredits: number;
  rewardXp: number;
  defaultDifficulty: DifficultyId;
}

export interface SpecialChallenge {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  mapId: MapId;
  difficulty: DifficultyId;
  enemyCount: number;
  timeLimitSec?: number;
  modifier: 'headshot_only' | 'heavy_assault' | 'speed_blitz' | 'low_armor';
  rewardCredits: number;
  rewardXp: number;
}

export type ShopCategory =
  | 'armas'
  | 'skins'
  | 'personagens'
  | 'roupas'
  | 'capacetes'
  | 'equipamentos'
  | 'camuflagens'
  | 'pacotes';

export interface CosmeticItem {
  id: string;
  name: string;
  category: Exclude<ShopCategory, 'armas' | 'skins' | 'pacotes'>;
  description: string;
  price: number;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  armorBonus?: number;
  speedBonus?: number;
  rarity: 'Comum' | 'Tático' | 'Épico' | 'Lendário';
}

export interface SpecialBundle {
  id: string;
  name: string;
  description: string;
  price: number;
  originalPrice: number;
  weaponIds: string[];
  skinIds: string[];
  cosmeticIds: string[];
  bonusCredits?: number;
  rarity: 'Épico' | 'Lendário';
}

export interface DailyMission {
  id: string;
  title: string;
  description: string;
  metric: 'kills' | 'headshots' | 'missions' | 'waves' | 'training_hits';
  target: number;
  progress: number;
  rewardCredits: number;
  rewardXp: number;
  claimed: boolean;
}

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  metric: 'totalKills' | 'totalHeadshots' | 'missionsCompleted' | 'bestWave' | 'weaponsOwned' | 'level';
  target: number;
  rewardCredits: number;
  rewardXp: number;
}

export interface WeaponLoadoutConfig {
  skinId: string;
  attachments: Partial<Record<AttachmentSlot, string>>;
}

export interface OperatorCustomization {
  characterId: string;
  outfitId: string;
  helmetId: string;
  gearId: string;
  camoId: string;
}

export interface PlayerStats {
  totalKills: number;
  totalHeadshots: number;
  shotsFired: number;
  shotsHit: number;
  missionsCompleted: number;
  bestWave: number;
  trainingBestScore: number;
  playtimeSeconds: number;
  totalDamageDealt: number;
  brWins?: number;
}

export interface GameSettings {
  mouseSensitivity: number;
  fov: number;
  masterVolume: number;
  sfxVolume: number;
  shadowsEnabled: boolean;
  graphicsQuality: 'alta' | 'media' | 'desempenho';
  showFps: boolean;
  crosshairColor: string;
  crosshairStyle: 'tatica' | 'ponto' | 'aberta';
  invertY: boolean;
  gamepadEnabled: boolean;
  gamepadSensitivity: number;
  gamepadDeadzone: number;
  gamepadAimAssist: boolean;
  gamepadVibration: boolean;
  controlMode?: 'auto' | 'pc' | 'mobile';
  touchSensitivity?: number;
}

export interface PlayerSaveData {
  credits: number;
  xp: number;
  level: number;
  ownedWeapons: string[];
  ownedSkins: string[];
  ownedAttachments: Record<string, string[]>; // weaponId -> attachmentIds
  ownedCosmetics: string[];
  equippedSlots: {
    primary: string;
    secondary: string;
    special: string;
    knife: string;
  };
  weaponConfigs: Record<string, WeaponLoadoutConfig>;
  customization: OperatorCustomization;
  completedCampaignMissions: string[];
  completedChallenges: string[];
  claimedAchievements: string[];
  dailyMissions: DailyMission[];
  dailyResetDate: string;
  stats: PlayerStats;
  settings: GameSettings;
}

export interface MultiplayerLoadoutSnapshot {
  customization?: OperatorCustomization;
  weaponId?: string;
  skinId?: string;
}

export interface MultiplayerMatchLaunch {
  roomId: string;
  roomCode: string;
  matchId: string;
  localUserId: string;
  localSlot: 1 | 2;
  localNickname: string;
  opponentUserId: string;
  opponentNickname: string;
  opponentLoadout?: MultiplayerLoadoutSnapshot;
  scoreLimit: number;
  initialHostKills?: number;
  initialGuestKills?: number;
}

export interface MatchConfig {
  mode: GameModeId;
  mapId: MapId;
  difficulty: DifficultyId;
  missionId?: string;
  challengeId?: string;
  freeRoamHostiles?: boolean;
  multiplayer?: MultiplayerMatchLaunch;
}

export interface MinimapEnemyDot {
  x: number;
  z: number;
  alerted: boolean;
  isBoss?: boolean;
}

export interface MinimapBox {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface HudSnapshot {
  health: number;
  maxHealth: number;
  armor: number;
  maxArmor: number;
  ammoInMag: number;
  reserveAmmo: number;
  magSize: number;
  weaponName: string;
  weaponCategory: WeaponCategory;
  activeSlot: 'primary' | 'secondary' | 'special' | 'knife';
  isMelee?: boolean;
  isReloading: boolean;
  reloadProgress: number;
  isAds: boolean;
  hasScopeOverlay: boolean;
  scopeZoom: number;
  scopeZoomLevels: number[];
  rangefinderMeters: number | null;
  breathStamina: number;
  isHoldingBreath: boolean;
  weaponCaliber: string;
  isCrouching: boolean;
  isSprinting: boolean;
  crosshairSpread: number;
  hitmarkerType: 'none' | 'body' | 'head';
  damageFlash: number;
  score: number;
  kills: number;
  headshots: number;
  wave: number;
  enemiesRemaining: number;
  elapsedTime: number;
  timeLimit?: number;
  objectiveTitle: string;
  objectiveDetail: string;
  killFeed: Array<{ id: number; text: string; isHeadshot: boolean }>;
  playerPos: { x: number; z: number; yaw: number };
  minimapEnemies: MinimapEnemyDot[];
  minimapBoxes: MinimapBox[];
  minimapBounds: number;
  medkits: number;
  matchStatus: 'playing' | 'paused' | 'victory' | 'defeat';
  trainingStats?: {
    hits: number;
    headshots: number;
    shots: number;
    streak: number;
  };
  battleRoyale?: {
    aliveCount: number;
    totalPlayers: number;
    zonePhase: number;
    zoneTimer: number;
    zoneShrinking: boolean;
    outsideZone: boolean;
    safeZone: {
      x: number;
      z: number;
      radius: number;
      nextX: number;
      nextZ: number;
      nextRadius: number;
    };
  };
  damagePopup?: {
    id: number;
    amount: number;
    isHead: boolean;
    shieldBreak?: boolean;
  };
  isSliding?: boolean;
  interactPrompt?: string;
  gamepadConnected?: boolean;
  gamepadName?: string;
  gamepadActive?: boolean;
  touchActive?: boolean;
  fps: number;
  frameTimeMs?: number;
  multiplayer1v1?: {
    localKills: number;
    opponentKills: number;
    scoreLimit: number;
    opponentNickname: string;
    opponentConnected: boolean;
    respawnTimer: number;
    connectionStatus: 'online' | 'reconnecting' | 'opponent_offline';
  };
}

export interface MatchResultSummary {
  victory: boolean;
  mode: GameModeId;
  mapId: MapId;
  difficulty: DifficultyId;
  missionId?: string;
  challengeId?: string;
  score: number;
  kills: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  waveReached: number;
  durationSec: number;
  creditsEarned: number;
  xpEarned: number;
  trainingHits?: number;
  multiplayerResult?: {
    roomId: string;
    localKills: number;
    opponentKills: number;
    scoreLimit: number;
    opponentNickname: string;
    winnerNickname: string;
    endedByForfeit?: boolean;
  };
}
