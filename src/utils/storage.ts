import { ACHIEVEMENTS, createDailyMissions } from '../data/catalog';
import { MatchResultSummary, PlayerSaveData } from '../types/game';

const STORAGE_KEY = 'vanguarda_zero_save_v1';

export function xpForNextLevel(level: number): number {
  return 500 + (level - 1) * 350;
}

export function getDefaultSaveData(): PlayerSaveData {
  const today = new Date().toISOString().slice(0, 10);
  return {
    credits: 2500,
    xp: 0,
    level: 1,
    ownedWeapons: ['ar15_vanguarda', 'p9_tatica', 'faca_tatica'],
    ownedSkins: ['skin_padrao'],
    ownedAttachments: {},
    ownedCosmetics: [
      'char_vanguarda',
      'outfit_padrao',
      'helm_padrao',
      'gear_leve',
      'camo_padrao',
    ],
    equippedSlots: {
      primary: 'ar15_vanguarda',
      secondary: 'p9_tatica',
      special: '',
      knife: 'faca_tatica',
    },
    weaponConfigs: {
      ar15_vanguarda: { skinId: 'skin_padrao', attachments: {} },
      p9_tatica: { skinId: 'skin_padrao', attachments: {} },
      faca_tatica: { skinId: 'skin_padrao', attachments: {} },
    },
    customization: {
      characterId: 'char_vanguarda',
      outfitId: 'outfit_padrao',
      helmetId: 'helm_padrao',
      gearId: 'gear_leve',
      camoId: 'camo_padrao',
    },
    completedCampaignMissions: [],
    completedChallenges: [],
    claimedAchievements: [],
    dailyMissions: createDailyMissions(),
    dailyResetDate: today,
    stats: {
      totalKills: 0,
      totalHeadshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      missionsCompleted: 0,
      bestWave: 0,
      trainingBestScore: 0,
      playtimeSeconds: 0,
      totalDamageDealt: 0,
      brWins: 0,
    },
    settings: {
      mouseSensitivity: 1.0,
      fov: 75,
      masterVolume: 0.75,
      sfxVolume: 0.85,
      shadowsEnabled: true,
      graphicsQuality: 'alta',
      showFps: true,
      crosshairColor: '#22d3ee',
      crosshairStyle: 'tatica',
      invertY: false,
      gamepadEnabled: true,
      gamepadSensitivity: 1.0,
      gamepadDeadzone: 0.14,
      gamepadAimAssist: true,
      gamepadVibration: true,
      controlMode: 'auto',
      touchSensitivity: 1.0,
    },
  };
}

export function loadSaveData(): PlayerSaveData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultSaveData();
    const parsed = JSON.parse(raw) as Partial<PlayerSaveData>;
    const def = getDefaultSaveData();
    const today = new Date().toISOString().slice(0, 10);
    const merged: PlayerSaveData = {
      ...def,
      ...parsed,
      equippedSlots: { ...def.equippedSlots, ...(parsed.equippedSlots || {}) },
      customization: { ...def.customization, ...(parsed.customization || {}) },
      stats: { ...def.stats, ...(parsed.stats || {}) },
      settings: { ...def.settings, ...(parsed.settings || {}) },
    };
    if (merged.dailyResetDate !== today) {
      merged.dailyMissions = createDailyMissions();
      merged.dailyResetDate = today;
    }
    if (merged.ownedWeapons.includes('plasma_x01')) {
      merged.ownedWeapons = merged.ownedWeapons.map((w) =>
        w === 'plasma_x01' ? 'barrett_m82' : w
      );
    }
    if (merged.equippedSlots.special === 'plasma_x01') {
      merged.equippedSlots.special = 'barrett_m82';
    }
    if (!merged.ownedWeapons.includes('faca_tatica')) {
      merged.ownedWeapons = [...merged.ownedWeapons, 'faca_tatica'];
    }
    if (!merged.equippedSlots.knife) {
      merged.equippedSlots.knife = 'faca_tatica';
    }
    return merged;
  } catch {
    return getDefaultSaveData();
  }
}

export function saveGameData(data: PlayerSaveData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function addXpAndCredits(
  data: PlayerSaveData,
  xpAdd: number,
  creditsAdd: number
): PlayerSaveData {
  let xp = data.xp + xpAdd;
  let level = data.level;
  let bonusCredits = 0;

  while (xp >= xpForNextLevel(level)) {
    xp -= xpForNextLevel(level);
    level += 1;
    bonusCredits += 400; // level-up bonus
  }

  return {
    ...data,
    xp,
    level,
    credits: data.credits + creditsAdd + bonusCredits,
  };
}

export function applyMatchResult(
  prev: PlayerSaveData,
  summary: MatchResultSummary
): PlayerSaveData {
  let next = addXpAndCredits(prev, summary.xpEarned, summary.creditsEarned);

  const completedMissions = [...next.completedCampaignMissions];
  if (
    summary.victory &&
    summary.mode === 'campanha' &&
    summary.missionId &&
    !completedMissions.includes(summary.missionId)
  ) {
    completedMissions.push(summary.missionId);
  }

  const completedChallenges = [...next.completedChallenges];
  if (
    summary.victory &&
    summary.mode === 'desafios' &&
    summary.challengeId &&
    !completedChallenges.includes(summary.challengeId)
  ) {
    completedChallenges.push(summary.challengeId);
  }

  const stats = {
    ...next.stats,
    totalKills: next.stats.totalKills + summary.kills,
    totalHeadshots: next.stats.totalHeadshots + summary.headshots,
    shotsFired: next.stats.shotsFired + summary.shotsFired,
    shotsHit: next.stats.shotsHit + summary.shotsHit,
    missionsCompleted: completedMissions.length,
    bestWave: Math.max(next.stats.bestWave, summary.waveReached),
    trainingBestScore:
      summary.mode === 'treinamento'
        ? Math.max(next.stats.trainingBestScore, summary.score)
        : next.stats.trainingBestScore,
    playtimeSeconds: next.stats.playtimeSeconds + Math.round(summary.durationSec),
    brWins:
      (next.stats.brWins ?? 0) +
      (summary.victory && summary.mode === 'battle_royale' ? 1 : 0),
  };

  const dailyMissions = next.dailyMissions.map((m) => {
    if (m.claimed) return m;
    let inc = 0;
    if (m.metric === 'kills') inc = summary.kills;
    if (m.metric === 'headshots') inc = summary.headshots;
    if (m.metric === 'missions' && summary.victory && summary.mode === 'campanha') inc = 1;
    if (m.metric === 'waves') inc = summary.waveReached;
    if (m.metric === 'training_hits' && summary.mode === 'treinamento') {
      inc = summary.trainingHits ?? 0;
    }
    return {
      ...m,
      progress: Math.min(m.target, m.progress + inc),
    };
  });

  next = {
    ...next,
    completedCampaignMissions: completedMissions,
    completedChallenges,
    stats,
    dailyMissions,
  };

  saveGameData(next);
  return next;
}

export function getAchievementProgress(data: PlayerSaveData, metric: string): number {
  switch (metric) {
    case 'totalKills':
      return data.stats.totalKills;
    case 'totalHeadshots':
      return data.stats.totalHeadshots;
    case 'missionsCompleted':
      return data.completedCampaignMissions.length;
    case 'bestWave':
      return data.stats.bestWave;
    case 'weaponsOwned':
      return data.ownedWeapons.length;
    case 'level':
      return data.level;
    default:
      return 0;
  }
}

export function countClaimableRewards(data: PlayerSaveData): number {
  const dailyReady = data.dailyMissions.filter((m) => !m.claimed && m.progress >= m.target).length;
  const achReady = ACHIEVEMENTS.filter(
    (a) =>
      !data.claimedAchievements.includes(a.id) &&
      getAchievementProgress(data, a.metric) >= a.target
  ).length;
  return dailyReady + achReady;
}
