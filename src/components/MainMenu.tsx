import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Backpack,
  Check,
  ChevronRight,
  Crosshair,
  Flame,
  Gamepad2,
  Lock,
  Monitor,
  Play,
  Settings,
  Shield,
  ShoppingBag,
  Sliders,
  Smartphone,
  Swords,
  Target,
  Trophy,
  User,
  Users,
  LogOut,
  ArrowLeft,
} from 'lucide-react';
import {
  ACHIEVEMENTS,
  CAMPAIGN_MISSIONS,
  COSMETICS,
  DIFFICULTIES,
  getRankTitle,
  MAPS,
  SPECIAL_BUNDLES,
  SPECIAL_CHALLENGES,
} from '../data/catalog';
import {
  ATTACHMENTS,
  getWeaponById,
  WEAPON_CATEGORY_LABELS,
  WEAPON_SKINS,
  WEAPONS,
} from '../data/weapons';
import { audioEngine } from '../engine/audio';
import {
  AttachmentSlot,
  DifficultyId,
  GameModeId,
  MapId,
  MatchConfig,
  PlayerSaveData,
  ShopCategory,
} from '../types/game';
import {
  countClaimableRewards,
  getAchievementProgress,
  xpForNextLevel,
} from '../utils/storage';
import {
  detectIsMobileDevice,
  DeviceControlMode,
  resolveIsMobile,
} from '../utils/device';
import { MenuSceneCanvas } from './MenuSceneCanvas';
import { OfflineIndicator, PWAInstallButton } from './PWAControls';
import { FriendsMultiplayerPanel } from './FriendsMultiplayerPanel';

type MenuTab =
  | 'home'
  | 'jogar'
  | 'amigos'
  | 'battle_royale'
  | 'campanha'
  | 'sobrevivencia'
  | 'treinamento'
  | 'loja'
  | 'arsenal'
  | 'inventario'
  | 'personalizacao'
  | 'progresso'
  | 'configuracoes';

interface MainMenuProps {
  saveData: PlayerSaveData;
  onUpdateSave: (updater: (prev: PlayerSaveData) => PlayerSaveData) => void;
  onStartMatch: (config: MatchConfig) => void;
  onResetSave: () => void;
  onExitGame: () => void;
  initialFriendsRoomId?: string | null;
  onClearInitialFriendsRoom?: () => void;
}

export function MainMenu({
  saveData,
  onUpdateSave,
  onStartMatch,
  onResetSave,
  onExitGame,
  initialFriendsRoomId,
  onClearInitialFriendsRoom,
}: MainMenuProps) {
  const [activeTab, setActiveTab] = useState<MenuTab>(() =>
    initialFriendsRoomId ? 'amigos' : 'home'
  );
  const [selectedMap, setSelectedMap] = useState<MapId>('floresta');
  const [selectedDiff, setSelectedDiff] = useState<DifficultyId>('soldado');
  const [selectedMode, setSelectedMode] = useState<GameModeId>('battle_royale');
  const [freeRoamHostiles, setFreeRoamHostiles] = useState(true);

  useEffect(() => {
    if (initialFriendsRoomId) {
      setActiveTab('amigos');
    }
  }, [initialFriendsRoomId]);

  const [shopCat, setShopCat] = useState<ShopCategory>('armas');
  const [arsenalWeaponId, setArsenalWeaponId] = useState<string>(
    saveData.equippedSlots.primary || 'ar15_vanguarda'
  );
  const [arsenalCat, setArsenalCat] = useState<string>('todas');
  const [personalizeCat, setPersonalizeCat] = useState<
    'personagens' | 'roupas' | 'capacetes' | 'equipamentos' | 'camuflagens'
  >('personagens');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [connectedPad, setConnectedPad] = useState<string | null>(null);
  const [detectedMobile] = useState(() => detectIsMobileDevice());
  const activeControlMode: DeviceControlMode = saveData.settings.controlMode ?? 'auto';
  const isMobileMode = resolveIsMobile(activeControlMode);

  const setControlMode = (mode: DeviceControlMode) => {
    audioEngine.playUiClick();
    onUpdateSave((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        controlMode: mode,
      },
    }));
    const nextMobile = resolveIsMobile(mode);
    notify(
      mode === 'auto'
        ? `Modo Automático: ${nextMobile ? 'Celular (Toque)' : 'Computador (PC)'}`
        : mode === 'mobile'
          ? 'Modo Celular (Botões na Tela) ativado.'
          : 'Modo Computador (Mouse e Teclado) ativado.'
    );
  };

  useEffect(() => {
    const scanPad = () => {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      setConnectedPad(pads[0] ? pads[0].id : null);
    };
    scanPad();
    window.addEventListener('gamepadconnected', scanPad);
    window.addEventListener('gamepaddisconnected', scanPad);
    const id = window.setInterval(scanPad, 900);
    return () => {
      window.removeEventListener('gamepadconnected', scanPad);
      window.removeEventListener('gamepaddisconnected', scanPad);
      clearInterval(id);
    };
  }, []);

  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 2800);
  };

  const navTo = (tab: MenuTab) => {
    audioEngine.playUiClick();
    setActiveTab(tab);
  };

  const claimableCount = useMemo(() => countClaimableRewards(saveData), [saveData]);
  const nextLevelXp = xpForNextLevel(saveData.level);
  const xpPct = Math.min(100, Math.round((saveData.xp / nextLevelXp) * 100));

  // Purchase handlers
  const buyWeapon = (weaponId: string, price: number) => {
    if (saveData.ownedWeapons.includes(weaponId)) return;
    if (saveData.credits < price) {
      notify('Créditos insuficientes.');
      return;
    }
    audioEngine.playPickup();
    const w = getWeaponById(weaponId);
    onUpdateSave((prev) => ({
      ...prev,
      credits: prev.credits - price,
      ownedWeapons: [...prev.ownedWeapons, weaponId],
      weaponConfigs: {
        ...prev.weaponConfigs,
        [weaponId]: prev.weaponConfigs[weaponId] ?? { skinId: 'skin_padrao', attachments: {} },
      },
      equippedSlots: {
        ...prev.equippedSlots,
        [w.slotType]: weaponId,
      },
    }));
    notify(`${w.name} adquirida e equipada!`);
  };

  const buySkin = (skinId: string, price: number, name: string) => {
    if (saveData.ownedSkins.includes(skinId)) return;
    if (saveData.credits < price) {
      notify('Créditos insuficientes.');
      return;
    }
    audioEngine.playPickup();
    onUpdateSave((prev) => ({
      ...prev,
      credits: prev.credits - price,
      ownedSkins: [...prev.ownedSkins, skinId],
    }));
    notify(`Skin "${name}" desbloqueada!`);
  };

  const buyCosmetic = (itemId: string) => {
    const item = COSMETICS.find((c) => c.id === itemId);
    if (!item || saveData.ownedCosmetics.includes(itemId)) return;
    if (saveData.credits < item.price) {
      notify('Créditos insuficientes.');
      return;
    }
    audioEngine.playPickup();
    onUpdateSave((prev) => {
      const cust = { ...prev.customization };
      if (item.category === 'personagens') cust.characterId = item.id;
      if (item.category === 'roupas') cust.outfitId = item.id;
      if (item.category === 'capacetes') cust.helmetId = item.id;
      if (item.category === 'equipamentos') cust.gearId = item.id;
      if (item.category === 'camuflagens') cust.camoId = item.id;
      return {
        ...prev,
        credits: prev.credits - item.price,
        ownedCosmetics: [...prev.ownedCosmetics, item.id],
        customization: cust,
      };
    });
    notify(`${item.name} comprado e equipado!`);
  };

  const buyBundle = (bundleId: string) => {
    const b = SPECIAL_BUNDLES.find((x) => x.id === bundleId);
    if (!b) return;
    if (saveData.credits < b.price) {
      notify('Créditos insuficientes para o pacote.');
      return;
    }
    audioEngine.playPickup();
    onUpdateSave((prev) => {
      const weapons = Array.from(new Set([...prev.ownedWeapons, ...b.weaponIds]));
      const skins = Array.from(new Set([...prev.ownedSkins, ...b.skinIds]));
      const cosmetics = Array.from(new Set([...prev.ownedCosmetics, ...b.cosmeticIds]));
      const configs = { ...prev.weaponConfigs };
      for (const wid of b.weaponIds) {
        if (!configs[wid]) configs[wid] = { skinId: b.skinIds[0] || 'skin_padrao', attachments: {} };
      }
      return {
        ...prev,
        credits: prev.credits - b.price + (b.bonusCredits ?? 0),
        ownedWeapons: weapons,
        ownedSkins: skins,
        ownedCosmetics: cosmetics,
        weaponConfigs: configs,
      };
    });
    notify(`${b.name} adquirido com sucesso!`);
  };

  const equipWeapon = (weaponId: string) => {
    const w = getWeaponById(weaponId);
    audioEngine.playUiClick();
    onUpdateSave((prev) => ({
      ...prev,
      equippedSlots: {
        ...prev.equippedSlots,
        [w.slotType]: weaponId,
      },
    }));
    notify(
      `${w.name} equipada no slot ${
        w.slotType === 'primary'
          ? 'Primário'
          : w.slotType === 'secondary'
            ? 'Secundário'
            : w.slotType === 'knife'
              ? 'Faca'
              : 'Especial'
      }.`
    );
  };

  const equipOrBuyAttachment = (weaponId: string, slot: AttachmentSlot, attId: string, price: number) => {
    const ownedForW = saveData.ownedAttachments[weaponId] || [];
    const currentCfg = saveData.weaponConfigs[weaponId] || { skinId: 'skin_padrao', attachments: {} };
    const isEquipped = currentCfg.attachments[slot] === attId;

    if (ownedForW.includes(attId)) {
      audioEngine.playUiClick();
      onUpdateSave((prev) => {
        const cfg = prev.weaponConfigs[weaponId] || { skinId: 'skin_padrao', attachments: {} };
        return {
          ...prev,
          weaponConfigs: {
            ...prev.weaponConfigs,
            [weaponId]: {
              ...cfg,
              attachments: {
                ...cfg.attachments,
                [slot]: isEquipped ? undefined : attId,
              },
            },
          },
        };
      });
      return;
    }

    if (saveData.credits < price) {
      notify('Créditos insuficientes para o acessório.');
      return;
    }
    audioEngine.playPickup();
    onUpdateSave((prev) => {
      const cfg = prev.weaponConfigs[weaponId] || { skinId: 'skin_padrao', attachments: {} };
      const prevOwned = prev.ownedAttachments[weaponId] || [];
      return {
        ...prev,
        credits: prev.credits - price,
        ownedAttachments: {
          ...prev.ownedAttachments,
          [weaponId]: [...prevOwned, attId],
        },
        weaponConfigs: {
          ...prev.weaponConfigs,
          [weaponId]: {
            ...cfg,
            attachments: {
              ...cfg.attachments,
              [slot]: attId,
            },
          },
        },
      };
    });
    notify('Acessório adquirido e instalado!');
  };

  const applySkinToWeapon = (weaponId: string, skinId: string) => {
    if (!saveData.ownedSkins.includes(skinId)) {
      notify('Compre esta skin na Loja primeiro.');
      return;
    }
    audioEngine.playUiClick();
    onUpdateSave((prev) => {
      const cfg = prev.weaponConfigs[weaponId] || { skinId: 'skin_padrao', attachments: {} };
      return {
        ...prev,
        weaponConfigs: {
          ...prev.weaponConfigs,
          [weaponId]: { ...cfg, skinId },
        },
      };
    });
  };

  const equipCosmetic = (itemId: string) => {
    const item = COSMETICS.find((c) => c.id === itemId);
    if (!item || !saveData.ownedCosmetics.includes(itemId)) return;
    audioEngine.playUiClick();
    onUpdateSave((prev) => {
      const cust = { ...prev.customization };
      if (item.category === 'personagens') cust.characterId = item.id;
      if (item.category === 'roupas') cust.outfitId = item.id;
      if (item.category === 'capacetes') cust.helmetId = item.id;
      if (item.category === 'equipamentos') cust.gearId = item.id;
      if (item.category === 'camuflagens') cust.camoId = item.id;
      return { ...prev, customization: cust };
    });
  };

  const claimDailyMission = (id: string) => {
    const m = saveData.dailyMissions.find((x) => x.id === id);
    if (!m || m.claimed || m.progress < m.target) return;
    audioEngine.playPickup();
    onUpdateSave((prev) => ({
      ...prev,
      credits: prev.credits + m.rewardCredits,
      xp: prev.xp + m.rewardXp,
      dailyMissions: prev.dailyMissions.map((x) => (x.id === id ? { ...x, claimed: true } : x)),
    }));
    notify(`Recompensa resgatada: +CR$ ${m.rewardCredits} e +${m.rewardXp} XP`);
  };

  const claimAchievement = (id: string) => {
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (!a || saveData.claimedAchievements.includes(id)) return;
    if (getAchievementProgress(saveData, a.metric) < a.target) return;
    audioEngine.playPickup();
    onUpdateSave((prev) => ({
      ...prev,
      credits: prev.credits + a.rewardCredits,
      xp: prev.xp + a.rewardXp,
      claimedAchievements: [...prev.claimedAchievements, id],
    }));
    notify(`Conquista desbloqueada: +CR$ ${a.rewardCredits}`);
  };

  const showcaseMode = activeTab === 'arsenal' ? 'weapon' : 'operator';
  const inspectWeapon = activeTab === 'arsenal' ? arsenalWeaponId : saveData.equippedSlots.primary;
  const activeWeaponConfig = saveData.weaponConfigs[inspectWeapon];

  const mainMenuButtons: Array<{
    id: MenuTab;
    label: string;
    icon: typeof Play;
    accent?: boolean;
    onlineTag?: boolean;
  }> = [
    { id: 'jogar', label: 'Jogar', icon: Play, accent: true },
    { id: 'amigos', label: 'Jogar com Amigos', icon: Users, onlineTag: true },
    { id: 'battle_royale', label: 'Battle Royale', icon: Swords },
    { id: 'campanha', label: 'Campanha', icon: Flame },
    { id: 'sobrevivencia', label: 'Sobrevivência', icon: Shield },
    { id: 'treinamento', label: 'Treinamento', icon: Target },
    { id: 'loja', label: 'Loja', icon: ShoppingBag },
    { id: 'arsenal', label: 'Arsenal', icon: Crosshair },
    { id: 'inventario', label: 'Inventário', icon: Backpack },
    { id: 'personalizacao', label: 'Personalização', icon: User },
    { id: 'configuracoes', label: 'Configurações', icon: Settings },
  ];

  const inspectedWeapon = getWeaponById(arsenalWeaponId);
  const inspectedCfg = saveData.weaponConfigs[arsenalWeaponId] || {
    skinId: 'skin_padrao',
    attachments: {},
  };

  return (
    <div className="relative w-full h-full bg-zinc-950 overflow-hidden select-none">
      {/* Live 3D Background Scene (Animated Operator / 3D Weapon) */}
      <MenuSceneCanvas
        customization={saveData.customization}
        equippedWeaponId={saveData.equippedSlots.primary}
        weaponConfig={activeWeaponConfig}
        showcaseMode={showcaseMode}
        inspectWeaponId={inspectWeapon}
      />

      {/* Contrast Scrim on Left Side for crisp readability over 3D hangar */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            activeTab === 'home'
              ? 'linear-gradient(90deg, rgba(9,10,13,0.92) 0%, rgba(9,10,13,0.58) 42%, rgba(9,10,13,0.12) 100%)'
              : 'linear-gradient(90deg, rgba(9,10,13,0.96) 0%, rgba(9,10,13,0.82) 58%, rgba(9,10,13,0.28) 100%)',
        }}
      />

      {/* Top Bar */}
      <header className="relative z-20 flex items-center justify-between gap-3 sm:gap-8 px-4 sm:px-8 py-3 sm:py-4 border-b border-zinc-800/80 bg-zinc-950/90">
        <div className="flex items-center gap-3 sm:gap-6 min-w-0">
          <button
            onClick={() => navTo('home')}
            className="text-base sm:text-xl font-display font-bold tracking-wider text-zinc-100 whitespace-nowrap shrink-0 cursor-pointer hover:text-amber-400 transition-colors"
          >
            VANGUARDA ZERO
          </button>
          {activeTab !== 'home' && (
            <button
              onClick={() => navTo('home')}
              className="flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Menu Principal
            </button>
          )}
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <PWAInstallButton />
          <button
            onClick={() => navTo('progresso')}
            className="flex items-center gap-3 px-3.5 py-1.5 bg-zinc-900 border border-zinc-800 hover:border-amber-500/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trophy className="w-4 h-4 text-amber-400" />
            <div className="text-left">
              <div className="text-xs font-semibold text-zinc-100">
                Nível {saveData.level} · {getRankTitle(saveData.level)}
              </div>
              <div className="w-28 h-1 bg-zinc-800 mt-1">
                <div className="h-full bg-amber-400" style={{ width: `${xpPct}%` }} />
              </div>
            </div>
            {claimableCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 text-[11px] font-mono-tabular font-bold bg-amber-500 text-zinc-950">
                {claimableCount}
              </span>
            )}
          </button>

          <div className="px-4 py-2 bg-zinc-900 border border-zinc-800 font-mono-tabular text-sm font-bold text-amber-400 whitespace-nowrap shrink-0">
            CR$ {saveData.credits.toLocaleString('pt-BR')}
          </div>
        </div>
      </header>

      <OfflineIndicator />

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed top-20 right-8 z-50 bg-zinc-900 border border-amber-500 px-4 py-3 text-sm font-medium text-zinc-100 shadow-xl">
          {toastMsg}
        </div>
      )}

      {/* MAIN CONTENT WORKSPACE */}
      <main className="relative z-10 h-[calc(100%-65px)] sm:h-[calc(100%-73px)] overflow-hidden flex">
        {activeTab === 'home' && (
          <div className="w-full flex flex-col md:flex-row justify-between px-4 sm:px-8 py-4 sm:py-7 gap-5 overflow-y-auto md:overflow-hidden">
            {/* Left Vertical Tactical Menu */}
            <div className="w-full md:w-80 flex flex-col justify-between md:h-full gap-3 shrink-0">
              <div>
                <div className="text-xs text-zinc-400 mb-2.5">
                  Operação Single-Player Offline · 7 Mapas · Arsenal Completo
                </div>

                {/* Device Mode Indicator & Selector (Celular / Computador) */}
                <div className="mb-3 bg-zinc-900/95 border border-zinc-800 p-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      {isMobileMode ? (
                        <Smartphone className="w-4 h-4 text-amber-400 shrink-0" />
                      ) : (
                        <Monitor className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <span>
                        {isMobileMode ? 'Modo: Celular (Toque)' : 'Modo: Computador (PC)'}
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      {detectedMobile ? 'Android/Mobile' : 'Desktop'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-1 border border-zinc-800">
                    {(
                      [
                        { id: 'auto', label: 'Auto' },
                        { id: 'mobile', label: 'Celular' },
                        { id: 'pc', label: 'Computador' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setControlMode(opt.id)}
                        className={`py-1.5 px-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          activeControlMode === opt.id
                            ? 'bg-amber-500 text-zinc-950'
                            : 'text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <nav className="flex flex-col gap-1.5">
                  {mainMenuButtons.map((btn) => {
                    const Icon = btn.icon;
                    return (
                      <button
                        key={btn.id}
                        onClick={() => navTo(btn.id)}
                        className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors cursor-pointer border ${
                          btn.accent
                            ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950 border-amber-400 font-display font-bold text-base'
                            : 'bg-zinc-900/90 hover:bg-zinc-800 text-zinc-100 border-zinc-800 hover:border-zinc-600 font-medium text-sm'
                        }`}
                      >
                        <span className="flex items-center gap-3 whitespace-nowrap">
                          <Icon className="w-4 h-4" />
                          {btn.label}
                        </span>
                        <span className="flex items-center gap-2">
                          {btn.onlineTag && (
                            <span className="text-[10px] px-1.5 py-0.5 bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-display font-bold">
                              1X1 ONLINE
                            </span>
                          )}
                          <ChevronRight className="w-4 h-4 opacity-70" />
                        </span>
                      </button>
                    );
                  })}

                  <button
                    onClick={() => setConfirmExit(true)}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-left bg-zinc-950/90 hover:bg-red-950/60 text-zinc-400 hover:text-red-200 border border-zinc-800/80 hover:border-red-800 text-sm font-medium transition-colors cursor-pointer mt-1"
                  >
                    <span className="flex items-center gap-3 whitespace-nowrap">
                      <LogOut className="w-4 h-4" />
                      Sair
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-50" />
                  </button>
                </nav>
              </div>

              <div className="bg-zinc-900/90 border border-zinc-800 p-3.5 text-xs text-zinc-400 space-y-1">
                <div className="text-zinc-200 font-semibold">Equipamento Atual</div>
                <div>Primária: {getWeaponById(saveData.equippedSlots.primary).name}</div>
                <div>Secundária: {getWeaponById(saveData.equippedSlots.secondary).name}</div>
                {saveData.equippedSlots.special && (
                  <div>Especial: {getWeaponById(saveData.equippedSlots.special).name}</div>
                )}
                {saveData.equippedSlots.knife && (
                  <div>Faca: {getWeaponById(saveData.equippedSlots.knife).name}</div>
                )}
              </div>
            </div>

            {/* Right Corner Summary */}
            <div className="md:self-end bg-zinc-900/90 border border-zinc-800 p-5 w-full md:w-80 shrink-0">
              <div className="text-xs text-amber-400 font-display font-bold tracking-wider">
                MISSÕES DIÁRIAS
              </div>
              <div className="mt-3 space-y-2.5">
                {saveData.dailyMissions.map((dm) => (
                  <div key={dm.id} className="text-xs">
                    <div className="flex justify-between text-zinc-200">
                      <span>{dm.title}</span>
                      <span className="font-mono-tabular text-zinc-400">
                        {dm.progress}/{dm.target}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-zinc-800 mt-1">
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${Math.round((dm.progress / dm.target) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <button
                onClick={() => navTo('progresso')}
                className="mt-4 w-full py-2 text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors cursor-pointer"
              >
                Ver Conquistas e Estatísticas
              </button>
            </div>
          </div>
        )}

        {/* JOGAR COM AMIGOS (1X1 ONLINE REAL) */}
        {activeTab === 'amigos' && (
          <FriendsMultiplayerPanel
            saveData={saveData}
            initialRoomId={initialFriendsRoomId}
            onClearInitialRoom={onClearInitialFriendsRoom}
            onStartMatch={onStartMatch}
            onNotify={notify}
          />
        )}

        {/* JOGAR / BATTLE ROYALE / SOBREVIVENCIA / TREINAMENTO LAUNCHER */}
        {(activeTab === 'jogar' ||
          activeTab === 'battle_royale' ||
          activeTab === 'sobrevivencia' ||
          activeTab === 'treinamento') && (
          <div className="w-full max-w-5xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100">
              {activeTab === 'battle_royale'
                ? 'Battle Royale Offline (20 Combatentes)'
                : activeTab === 'sobrevivencia'
                  ? 'Modo Sobrevivência'
                  : activeTab === 'treinamento'
                    ? 'Treinamento de Tiro'
                    : 'Selecionar Operação'}
            </h1>
            <p className="text-sm text-zinc-400 mt-1 mb-6">
              {activeTab === 'battle_royale'
                ? 'Salte com pistola inicial contra 19 bots táticos: todas as armas (rifles, snipers, escopetas e SMGs) ficam espalhadas no chão para pegar e usar na hora enquanto a Zona Segura fecha!'
                : 'Escolha o modo de combate, o cenário 3D e o nível de dificuldade da IA.'}
            </p>

            {activeTab === 'jogar' && (
              <div className="mb-6">
                <div className="text-xs font-semibold text-zinc-400 mb-2">Modo de Jogo</div>
                <div className="grid grid-cols-5 gap-3">
                  {(
                    [
                      { id: 'battle_royale', label: 'Battle Royale', desc: '20 combatentes e Zona Segura' },
                      { id: 'sobrevivencia', label: 'Sobrevivência', desc: 'Ondas infinitas de IA' },
                      { id: 'treinamento', label: 'Treinamento', desc: 'Estande de alvos móveis' },
                      { id: 'livre', label: 'Modo Livre', desc: 'Explorar os 7 mapas' },
                      { id: 'desafios', label: 'Desafios Especiais', desc: 'Regras extremas' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setSelectedMode(m.id)}
                      className={`p-4 text-left border transition-colors cursor-pointer ${
                        selectedMode === m.id
                          ? 'bg-amber-500/15 border-amber-500 text-zinc-100'
                          : 'bg-zinc-900/90 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <div className="font-display font-bold text-sm">{m.label}</div>
                      <div className="text-xs text-zinc-400 mt-1">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'jogar' && selectedMode === 'desafios' ? (
              <div className="grid grid-cols-2 gap-4">
                {SPECIAL_CHALLENGES.map((ch) => {
                  const done = saveData.completedChallenges.includes(ch.id);
                  const mapName = MAPS.find((m) => m.id === ch.mapId)?.name;
                  return (
                    <div key={ch.id} className="bg-zinc-900/95 border border-zinc-800 p-5 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between text-xs text-amber-400">
                          <span>{ch.subtitle}</span>
                          {done && <span className="text-emerald-400 font-semibold">Concluído</span>}
                        </div>
                        <h3 className="text-lg font-display font-bold text-zinc-100 mt-1">
                          {ch.title}
                        </h3>
                        <p className="text-xs text-zinc-400 mt-2 leading-relaxed">{ch.description}</p>
                        <div className="text-xs text-zinc-500 mt-3">
                          Mapa: {mapName} · Recompensa: CR$ {ch.rewardCredits} · {ch.rewardXp} XP
                        </div>
                      </div>
                      <button
                        onClick={() =>
                          onStartMatch({
                            mode: 'desafios',
                            mapId: ch.mapId,
                            difficulty: ch.difficulty,
                            challengeId: ch.id,
                          })
                        }
                        className="mt-4 w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-sm cursor-pointer"
                      >
                        Iniciar Desafio
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="mb-6">
                  <div className="text-xs font-semibold text-zinc-400 mb-2">Selecione o Mapa 3D</div>
                  <div className="grid grid-cols-3 gap-3">
                    {MAPS.map((mp) => (
                      <button
                        key={mp.id}
                        onClick={() => setSelectedMap(mp.id)}
                        className={`p-4 text-left border transition-colors cursor-pointer ${
                          selectedMap === mp.id
                            ? 'bg-zinc-800 border-amber-500 text-zinc-100'
                            : 'bg-zinc-900/90 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-display font-bold text-sm">{mp.name}</span>
                          <span
                            className="w-2.5 h-2.5"
                            style={{ backgroundColor: mp.accentHex }}
                          />
                        </div>
                        <div className="text-xs text-zinc-400 mt-1">{mp.location}</div>
                        <div className="text-xs text-zinc-500 mt-2 line-clamp-2">{mp.description}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {(activeTab === 'sobrevivencia' ||
                  activeTab === 'battle_royale' ||
                  (activeTab === 'jogar' &&
                    (selectedMode === 'sobrevivencia' || selectedMode === 'battle_royale'))) && (
                  <div className="mb-6">
                    <div className="text-xs font-semibold text-zinc-400 mb-2">Dificuldade da IA</div>
                    <div className="grid grid-cols-4 gap-3">
                      {DIFFICULTIES.map((df) => (
                        <button
                          key={df.id}
                          onClick={() => setSelectedDiff(df.id)}
                          className={`p-3.5 text-left border transition-colors cursor-pointer ${
                            selectedDiff === df.id
                              ? 'bg-amber-500/15 border-amber-500 text-zinc-100'
                              : 'bg-zinc-900/90 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                          }`}
                        >
                          <div className="font-display font-bold text-sm">{df.name}</div>
                          <div className="text-xs text-zinc-400 mt-1">{df.description}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeTab === 'jogar' && selectedMode === 'livre' && (
                  <label className="flex items-center gap-3 mb-6 text-sm text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={freeRoamHostiles}
                      onChange={(e) => setFreeRoamHostiles(e.target.checked)}
                      className="w-4 h-4 accent-amber-500"
                    />
                    Incluir patrulhas inimigas durante a exploração
                  </label>
                )}

                <button
                  onClick={() => {
                    const modeToRun: GameModeId =
                      activeTab === 'battle_royale'
                        ? 'battle_royale'
                        : activeTab === 'sobrevivencia'
                          ? 'sobrevivencia'
                          : activeTab === 'treinamento'
                            ? 'treinamento'
                            : selectedMode;
                    onStartMatch({
                      mode: modeToRun,
                      mapId: selectedMap,
                      difficulty: selectedDiff,
                      freeRoamHostiles,
                    });
                  }}
                  className="px-8 py-3.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-base tracking-wide inline-flex items-center gap-2 cursor-pointer"
                >
                  <Play className="w-5 h-5" />
                  {activeTab === 'battle_royale' || (activeTab === 'jogar' && selectedMode === 'battle_royale')
                    ? 'Saltar no Battle Royale'
                    : 'Iniciar Missão'}
                </button>
              </>
            )}
          </div>
        )}

        {/* CAMPANHA */}
        {activeTab === 'campanha' && (
          <div className="w-full max-w-5xl p-8 overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h1 className="text-3xl font-display font-bold text-zinc-100">Campanha Tática</h1>
                <p className="text-sm text-zinc-400 mt-1">
                  7 operações conectadas para desmantelar a organização Eclipse.
                </p>
              </div>
              <div className="text-sm font-mono-tabular text-amber-400">
                {saveData.completedCampaignMissions.length} / {CAMPAIGN_MISSIONS.length} Concluídas
              </div>
            </div>

            <div className="space-y-3">
              {CAMPAIGN_MISSIONS.map((mission, idx) => {
                const completed = saveData.completedCampaignMissions.includes(mission.id);
                const prevDone =
                  idx === 0 ||
                  saveData.completedCampaignMissions.includes(CAMPAIGN_MISSIONS[idx - 1].id);
                const mapInfo = MAPS.find((m) => m.id === mission.mapId);
                return (
                  <div
                    key={mission.id}
                    className={`bg-zinc-900/95 border p-5 flex items-center justify-between gap-6 ${
                      completed ? 'border-emerald-700/60' : 'border-zinc-800'
                    }`}
                  >
                    <div className="max-w-2xl">
                      <div className="text-xs text-amber-400 font-display tracking-wider">
                        MISSÃO 0{mission.order} · {mission.codeName} · {mapInfo?.name}
                      </div>
                      <h3 className="text-xl font-display font-bold text-zinc-100 mt-1">
                        {mission.title}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">{mission.briefing}</p>
                      <div className="text-xs text-zinc-300 mt-2">
                        Objetivos: {mission.objectives.join(' · ')}
                      </div>
                      <div className="text-xs text-zinc-500 mt-1 font-mono-tabular">
                        Recompensa: CR$ {mission.rewardCredits} · {mission.rewardXp} XP
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-2">
                      {completed && (
                        <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                          <Check className="w-4 h-4" /> Concluída
                        </span>
                      )}
                      {prevDone ? (
                        <button
                          onClick={() =>
                            onStartMatch({
                              mode: 'campanha',
                              mapId: mission.mapId,
                              difficulty: mission.defaultDifficulty,
                              missionId: mission.id,
                            })
                          }
                          className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-sm cursor-pointer whitespace-nowrap"
                        >
                          {completed ? 'Jogar Novamente' : 'Iniciar Missão'}
                        </button>
                      ) : (
                        <span className="px-4 py-2 bg-zinc-950 border border-zinc-800 text-zinc-500 text-xs flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5" /> Conclua a Missão 0{mission.order - 1}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* LOJA */}
        {activeTab === 'loja' && (
          <div className="w-full max-w-5xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100">Loja Tática</h1>
            <p className="text-sm text-zinc-400 mt-1 mb-5">
              Adquira armamentos, skins, equipamentos de proteção e pacotes especiais com seus créditos.
            </p>

            <div className="flex flex-wrap gap-1.5 mb-6 bg-zinc-900 p-1.5 border border-zinc-800 w-fit">
              {(
                [
                  { id: 'armas', label: 'Armas' },
                  { id: 'skins', label: 'Skins' },
                  { id: 'personagens', label: 'Personagens' },
                  { id: 'roupas', label: 'Roupas' },
                  { id: 'capacetes', label: 'Capacetes' },
                  { id: 'equipamentos', label: 'Equipamentos' },
                  { id: 'camuflagens', label: 'Camuflagens' },
                  { id: 'pacotes', label: 'Pacotes Especiais' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  onClick={() => setShopCat(c.id)}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    shopCat === c.id
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {shopCat === 'armas' && (
              <div className="grid grid-cols-2 gap-4">
                {WEAPONS.map((w) => {
                  const owned = saveData.ownedWeapons.includes(w.id);
                  return (
                    <div key={w.id} className="bg-zinc-900/95 border border-zinc-800 p-5 flex flex-col justify-between">
                      <div>
                        <div className="flex justify-between text-xs text-zinc-400">
                          <span>{WEAPON_CATEGORY_LABELS[w.category]} · {w.caliber}</span>
                          <span className="text-emerald-400">Liberada</span>
                        </div>
                        <h3 className="text-lg font-display font-bold text-zinc-100 mt-1">{w.name}</h3>
                        <p className="text-xs text-zinc-400 mt-1.5">{w.description}</p>
                        <div className="grid grid-cols-3 gap-2 mt-3 text-xs font-mono-tabular text-zinc-300">
                          <div>Dano: {w.damage}{w.pellets ? `x${w.pellets}` : ''}</div>
                          <div>Cadência: {w.fireRate}</div>
                          <div>Pente: {w.magSize}</div>
                        </div>
                      </div>
                      <div className="mt-4 pt-3 border-t border-zinc-800 flex items-center justify-between">
                        <span className="font-mono-tabular font-bold text-amber-400">
                          {owned ? 'No Inventário' : `CR$ ${w.price}`}
                        </span>
                        {owned ? (
                          <button
                            onClick={() => equipWeapon(w.id)}
                            className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-100 cursor-pointer"
                          >
                            Equipar
                          </button>
                        ) : (
                          <button
                            onClick={() => buyWeapon(w.id, w.price)}
                            className="px-4 py-2 text-xs font-bold cursor-pointer bg-amber-500 hover:bg-amber-400 text-zinc-950"
                          >
                            Comprar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {shopCat === 'skins' && (
              <div className="grid grid-cols-3 gap-4">
                {WEAPON_SKINS.map((s) => {
                  const owned = saveData.ownedSkins.includes(s.id);
                  return (
                    <div key={s.id} className="bg-zinc-900/95 border border-zinc-800 p-5">
                      <div className="flex items-center gap-3 mb-3">
                        <div
                          className="w-10 h-10 border border-zinc-700"
                          style={{
                            background: `linear-gradient(135deg, ${s.primaryColor} 50%, ${s.secondaryColor} 50%)`,
                          }}
                        />
                        <div>
                          <div className="text-xs text-zinc-400">{s.rarity}</div>
                          <div className="font-display font-bold text-zinc-100">{s.name}</div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-3 border-t border-zinc-800">
                        <span className="text-sm font-mono-tabular text-amber-400">
                          {owned ? 'Adquirida' : `CR$ ${s.price}`}
                        </span>
                        {!owned && (
                          <button
                            onClick={() => buySkin(s.id, s.price, s.name)}
                            className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
                          >
                            Comprar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {(shopCat === 'personagens' ||
              shopCat === 'roupas' ||
              shopCat === 'capacetes' ||
              shopCat === 'equipamentos' ||
              shopCat === 'camuflagens') && (
              <div className="grid grid-cols-2 gap-4">
                {COSMETICS.filter((c) => c.category === shopCat).map((item) => {
                  const owned = saveData.ownedCosmetics.includes(item.id);
                  return (
                    <div key={item.id} className="bg-zinc-900/95 border border-zinc-800 p-5 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between text-xs text-zinc-400">
                          <span>{item.rarity}</span>
                          {item.armorBonus && <span className="text-sky-400">+{item.armorBonus} Colete</span>}
                          {item.speedBonus && <span className="text-emerald-400">+Velocidade</span>}
                        </div>
                        <h3 className="text-lg font-display font-bold text-zinc-100 mt-1">{item.name}</h3>
                        <p className="text-xs text-zinc-400 mt-1.5">{item.description}</p>
                      </div>
                      <div className="mt-4 pt-3 border-t border-zinc-800 flex items-center justify-between">
                        <span className="font-mono-tabular font-bold text-amber-400">
                          {owned ? 'No Inventário' : `CR$ ${item.price}`}
                        </span>
                        {owned ? (
                          <button
                            onClick={() => equipCosmetic(item.id)}
                            className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-100 cursor-pointer"
                          >
                            Equipar
                          </button>
                        ) : (
                          <button
                            onClick={() => buyCosmetic(item.id)}
                            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
                          >
                            Comprar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {shopCat === 'pacotes' && (
              <div className="grid grid-cols-2 gap-4">
                {SPECIAL_BUNDLES.map((b) => (
                  <div key={b.id} className="bg-zinc-900/95 border border-amber-500/40 p-6 flex flex-col justify-between">
                    <div>
                      <div className="text-xs text-amber-400 font-semibold">{b.rarity} · Economia Especial</div>
                      <h3 className="text-xl font-display font-bold text-zinc-100 mt-1">{b.name}</h3>
                      <p className="text-xs text-zinc-300 mt-2 leading-relaxed">{b.description}</p>
                    </div>
                    <div className="mt-5 pt-4 border-t border-zinc-800 flex items-center justify-between">
                      <div>
                        <span className="text-xs line-through text-zinc-500 mr-2">CR$ {b.originalPrice}</span>
                        <span className="text-lg font-mono-tabular font-bold text-amber-400">CR$ {b.price}</span>
                      </div>
                      <button
                        onClick={() => buyBundle(b.id)}
                        className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
                      >
                        Comprar Pacote
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ARSENAL (3D Weapon Showcase + Attachments + Skins) */}
        {activeTab === 'arsenal' && (
          <div className="w-full max-w-2xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100">Arsenal Tático</h1>
            <p className="text-sm text-zinc-400 mt-1 mb-5">
              Inspecione modelos 3D, equipe armas nos seus slots e instale acessórios ou skins.
            </p>

            {/* Category filter */}
            <div className="flex flex-wrap gap-1.5 mb-4">
              {Object.entries(WEAPON_CATEGORY_LABELS).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setArsenalCat(k)}
                  className={`px-2.5 py-1 text-xs font-medium border cursor-pointer ${
                    arsenalCat === k
                      ? 'bg-amber-500 text-zinc-950 border-amber-500'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Weapon Selector */}
            <div className="grid grid-cols-2 gap-2.5 mb-6">
              {WEAPONS.filter((w) => arsenalCat === 'todas' || w.category === arsenalCat).map((w) => {
                const owned = saveData.ownedWeapons.includes(w.id);
                const equipped =
                  saveData.equippedSlots[w.slotType] === w.id;
                return (
                  <button
                    key={w.id}
                    onClick={() => setArsenalWeaponId(w.id)}
                    className={`p-3 text-left border cursor-pointer transition-colors ${
                      arsenalWeaponId === w.id
                        ? 'bg-zinc-800 border-amber-500'
                        : 'bg-zinc-900/90 border-zinc-800 hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">{WEAPON_CATEGORY_LABELS[w.category]}</span>
                      {equipped ? (
                        <span className="text-amber-400 font-semibold">Equipada</span>
                      ) : !owned ? (
                        <span className="text-zinc-500">CR$ {w.price}</span>
                      ) : null}
                    </div>
                    <div className="font-display font-bold text-sm text-zinc-100 mt-0.5">{w.name}</div>
                  </button>
                );
              })}
            </div>

            {/* Selected Weapon Details & Customization */}
            <div className="bg-zinc-900/95 border border-zinc-800 p-5 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-mono-tabular text-amber-400">
                    {WEAPON_CATEGORY_LABELS[inspectedWeapon.category]} · {inspectedWeapon.caliber}
                  </div>
                  <h2 className="text-xl font-display font-bold text-zinc-100 mt-0.5">
                    {inspectedWeapon.name}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1">{inspectedWeapon.description}</p>
                </div>
                {saveData.ownedWeapons.includes(inspectedWeapon.id) ? (
                  <button
                    onClick={() => equipWeapon(inspectedWeapon.id)}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 cursor-pointer"
                  >
                    {saveData.equippedSlots[inspectedWeapon.slotType] === inspectedWeapon.id
                      ? 'Equipada'
                      : 'Equipar'}
                  </button>
                ) : (
                  <button
                    onClick={() => buyWeapon(inspectedWeapon.id, inspectedWeapon.price)}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Comprar CR$ {inspectedWeapon.price}
                  </button>
                )}
              </div>

              {/* Stats Bars */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
                {(
                  [
                    ['Dano', inspectedWeapon.stats.damage],
                    ['Cadência', inspectedWeapon.stats.fireRate],
                    ['Precisão', inspectedWeapon.stats.accuracy],
                    ['Alcance', inspectedWeapon.stats.range],
                  ] as const
                ).map(([label, val]) => (
                  <div key={label}>
                    <div className="flex justify-between text-zinc-400 mb-1">
                      <span>{label}</span>
                      <span className="font-mono-tabular text-zinc-200">{val}</span>
                    </div>
                    <div className="w-full h-1.5 bg-zinc-800">
                      <div className="h-full bg-amber-500" style={{ width: `${val}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              {/* Skins */}
              <div>
                <div className="text-xs font-semibold text-zinc-300 mb-2">Skins da Arma</div>
                <div className="flex flex-wrap gap-2">
                  {WEAPON_SKINS.map((sk) => {
                    const owned = saveData.ownedSkins.includes(sk.id);
                    const active = inspectedCfg.skinId === sk.id;
                    return (
                      <button
                        key={sk.id}
                        onClick={() => applySkinToWeapon(inspectedWeapon.id, sk.id)}
                        className={`px-3 py-1.5 text-xs border cursor-pointer flex items-center gap-2 ${
                          active
                            ? 'border-amber-500 bg-amber-500/15 text-zinc-100'
                            : owned
                              ? 'border-zinc-700 bg-zinc-950 text-zinc-300'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-500'
                        }`}
                      >
                        <span
                          className="w-3 h-3 inline-block border border-zinc-600"
                          style={{ backgroundColor: sk.primaryColor }}
                        />
                        {sk.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Attachments */}
              {!inspectedWeapon.isMelee && saveData.ownedWeapons.includes(inspectedWeapon.id) && (
                <div>
                  <div className="text-xs font-semibold text-zinc-300 mb-2">Acessórios Táticos</div>
                  <div className="grid grid-cols-2 gap-2">
                    {ATTACHMENTS.map((att) => {
                      const owned = (saveData.ownedAttachments[inspectedWeapon.id] || []).includes(att.id);
                      const equipped = inspectedCfg.attachments[att.slot] === att.id;
                      return (
                        <button
                          key={att.id}
                          onClick={() =>
                            equipOrBuyAttachment(inspectedWeapon.id, att.slot, att.id, att.price)
                          }
                          className={`p-2.5 text-left border text-xs cursor-pointer ${
                            equipped
                              ? 'border-amber-500 bg-amber-500/15 text-zinc-100'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                          }`}
                        >
                          <div className="flex justify-between font-semibold">
                            <span>{att.name}</span>
                            <span className="text-amber-400">
                              {equipped ? 'Instalado' : owned ? 'Equipar' : `CR$ ${att.price}`}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-1">{att.description}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* INVENTÁRIO */}
        {activeTab === 'inventario' && (
          <div className="w-full max-w-4xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100">Inventário</h1>
            <p className="text-sm text-zinc-400 mt-1 mb-6">
              Todos os armamentos, skins e equipamentos adquiridos pelo seu operador.
            </p>

            <h2 className="text-sm font-display font-bold text-amber-400 mb-3">ARMAS DESBLOQUEADAS</h2>
            <div className="grid grid-cols-3 gap-3 mb-7">
              {saveData.ownedWeapons.map((wid) => {
                const w = getWeaponById(wid);
                const isEquipped = saveData.equippedSlots[w.slotType] === wid;
                return (
                  <div key={wid} className="bg-zinc-900/95 border border-zinc-800 p-4 flex flex-col justify-between">
                    <div>
                      <div className="text-xs text-zinc-400">{WEAPON_CATEGORY_LABELS[w.category]}</div>
                      <div className="font-display font-bold text-zinc-100 mt-0.5">{w.name}</div>
                    </div>
                    <button
                      onClick={() => equipWeapon(wid)}
                      className={`mt-3 w-full py-1.5 text-xs font-semibold cursor-pointer ${
                        isEquipped
                          ? 'bg-emerald-600 text-white'
                          : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                      }`}
                    >
                      {isEquipped ? 'Equipada' : 'Equipar'}
                    </button>
                  </div>
                );
              })}
            </div>

            <h2 className="text-sm font-display font-bold text-amber-400 mb-3">ITENS DO OPERADOR</h2>
            <div className="grid grid-cols-3 gap-3">
              {saveData.ownedCosmetics.map((cid) => {
                const item = COSMETICS.find((c) => c.id === cid);
                if (!item) return null;
                const active = Object.values(saveData.customization).includes(cid);
                return (
                  <div key={cid} className="bg-zinc-900/95 border border-zinc-800 p-4 flex flex-col justify-between">
                    <div>
                      <div className="text-xs text-zinc-400 capitalize">{item.category}</div>
                      <div className="font-display font-bold text-zinc-100 mt-0.5">{item.name}</div>
                    </div>
                    <button
                      onClick={() => equipCosmetic(cid)}
                      className={`mt-3 w-full py-1.5 text-xs font-semibold cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                      }`}
                    >
                      {active ? 'Em Uso' : 'Equipar'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* PERSONALIZAÇÃO */}
        {activeTab === 'personalizacao' && (
          <div className="w-full max-w-2xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100">Personalização 3D</h1>
            <p className="text-sm text-zinc-400 mt-1 mb-5">
              Customize o visual e blindagem do seu personagem em tempo real.
            </p>

            <div className="flex flex-wrap gap-1.5 mb-5 bg-zinc-900 p-1.5 border border-zinc-800 w-fit">
              {(
                [
                  { id: 'personagens', label: 'Personagem' },
                  { id: 'roupas', label: 'Roupa' },
                  { id: 'capacetes', label: 'Capacete' },
                  { id: 'equipamentos', label: 'Equipamento' },
                  { id: 'camuflagens', label: 'Camuflagem' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  onClick={() => setPersonalizeCat(c.id)}
                  className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    personalizeCat === c.id
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {COSMETICS.filter((c) => c.category === personalizeCat).map((item) => {
                const owned = saveData.ownedCosmetics.includes(item.id);
                const equipped = Object.values(saveData.customization).includes(item.id);
                return (
                  <div
                    key={item.id}
                    className={`bg-zinc-900/95 border p-4 flex items-center justify-between gap-4 ${
                      equipped ? 'border-amber-500' : 'border-zinc-800'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <span>{item.rarity}</span>
                        {item.armorBonus && <span className="text-sky-400">+{item.armorBonus} Colete</span>}
                      </div>
                      <div className="font-display font-bold text-zinc-100 mt-0.5">{item.name}</div>
                      <div className="text-xs text-zinc-400 mt-1">{item.description}</div>
                    </div>
                    {owned ? (
                      <button
                        onClick={() => equipCosmetic(item.id)}
                        className={`px-4 py-2 text-xs font-bold shrink-0 cursor-pointer ${
                          equipped
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                        }`}
                      >
                        {equipped ? 'Equipado' : 'Equipar'}
                      </button>
                    ) : (
                      <button
                        onClick={() => buyCosmetic(item.id)}
                        className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold shrink-0 cursor-pointer"
                      >
                        Comprar CR$ {item.price}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* PROGRESSÃO, MISSÕES DIÁRIAS, CONQUISTAS & ESTATÍSTICAS */}
        {activeTab === 'progresso' && (
          <div className="w-full max-w-5xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100">Carreira e Progressão</h1>
            <p className="text-sm text-zinc-400 mt-1 mb-6">
              Patente: {getRankTitle(saveData.level)} · Nível {saveData.level} ({saveData.xp} / {nextLevelXp} XP)
            </p>

            {/* Lifetime Stats */}
            <div className="grid grid-cols-4 gap-3 mb-7">
              <div className="bg-zinc-900/95 border border-zinc-800 p-4">
                <div className="text-xs text-zinc-400">Eliminações Totais</div>
                <div className="text-2xl font-mono-tabular font-bold text-zinc-100 mt-1">
                  {saveData.stats.totalKills}
                </div>
              </div>
              <div className="bg-zinc-900/95 border border-zinc-800 p-4">
                <div className="text-xs text-zinc-400">Tiros na Cabeça</div>
                <div className="text-2xl font-mono-tabular font-bold text-red-400 mt-1">
                  {saveData.stats.totalHeadshots}
                </div>
              </div>
              <div className="bg-zinc-900/95 border border-zinc-800 p-4">
                <div className="text-xs text-zinc-400">Precisão Média</div>
                <div className="text-2xl font-mono-tabular font-bold text-amber-400 mt-1">
                  {saveData.stats.shotsFired > 0
                    ? `${Math.round((saveData.stats.shotsHit / saveData.stats.shotsFired) * 100)}%`
                    : '0%'}
                </div>
              </div>
              <div className="bg-zinc-900/95 border border-zinc-800 p-4">
                <div className="text-xs text-zinc-400">Vitórias Battle Royale</div>
                <div className="text-2xl font-mono-tabular font-bold text-emerald-400 mt-1">
                  {saveData.stats.brWins ?? 0} (Onda {saveData.stats.bestWave})
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
              {/* Missões Diárias */}
              <div>
                <h2 className="text-sm font-display font-bold text-amber-400 mb-3 flex items-center gap-2">
                  <Swords className="w-4 h-4" /> MISSÕES DIÁRIAS
                </h2>
                <div className="space-y-3">
                  {saveData.dailyMissions.map((m) => {
                    const ready = !m.claimed && m.progress >= m.target;
                    return (
                      <div key={m.id} className="bg-zinc-900/95 border border-zinc-800 p-4">
                        <div className="flex justify-between items-start">
                          <div>
                            <div className="font-display font-bold text-zinc-100">{m.title}</div>
                            <div className="text-xs text-zinc-400 mt-0.5">{m.description}</div>
                          </div>
                          <span className="font-mono-tabular text-xs text-amber-400">
                            {m.progress}/{m.target}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-zinc-800 my-3">
                          <div
                            className="h-full bg-amber-500"
                            style={{ width: `${Math.round((m.progress / m.target) * 100)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-zinc-400">
                            CR$ {m.rewardCredits} · {m.rewardXp} XP
                          </span>
                          {m.claimed ? (
                            <span className="text-emerald-400 font-semibold">Resgatada</span>
                          ) : ready ? (
                            <button
                              onClick={() => claimDailyMission(m.id)}
                              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold cursor-pointer"
                            >
                              Resgatar
                            </button>
                          ) : (
                            <span className="text-zinc-500">Em andamento</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Conquistas */}
              <div>
                <h2 className="text-sm font-display font-bold text-amber-400 mb-3 flex items-center gap-2">
                  <Award className="w-4 h-4" /> CONQUISTAS
                </h2>
                <div className="space-y-3">
                  {ACHIEVEMENTS.map((a) => {
                    const prog = Math.min(a.target, getAchievementProgress(saveData, a.metric));
                    const claimed = saveData.claimedAchievements.includes(a.id);
                    const ready = !claimed && prog >= a.target;
                    return (
                      <div key={a.id} className="bg-zinc-900/95 border border-zinc-800 p-4">
                        <div className="flex justify-between items-start">
                          <div>
                            <div className="font-display font-bold text-zinc-100">{a.title}</div>
                            <div className="text-xs text-zinc-400 mt-0.5">{a.description}</div>
                          </div>
                          <span className="font-mono-tabular text-xs text-zinc-300">
                            {prog}/{a.target}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs mt-3 pt-2.5 border-t border-zinc-800">
                          <span className="text-zinc-400">
                            CR$ {a.rewardCredits} · {a.rewardXp} XP
                          </span>
                          {claimed ? (
                            <span className="text-emerald-400 font-semibold">Concluída</span>
                          ) : ready ? (
                            <button
                              onClick={() => claimAchievement(a.id)}
                              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold cursor-pointer"
                            >
                              Resgatar
                            </button>
                          ) : (
                            <span className="text-zinc-500">Bloqueada</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* CONFIGURAÇÕES */}
        {activeTab === 'configuracoes' && (
          <div className="w-full max-w-2xl p-8 overflow-y-auto">
            <h1 className="text-3xl font-display font-bold text-zinc-100 flex items-center gap-3">
              <Sliders className="w-7 h-7 text-amber-400" />
              Configurações
            </h1>
            <p className="text-sm text-zinc-400 mt-1 mb-6">
              Ajuste controles, campo de visão, áudio e qualidade gráfica 3D.
            </p>

            <div className="bg-zinc-900/95 border border-zinc-800 p-6 space-y-5">
              {/* Mobile / PC Control Mode Setting */}
              <div className="pb-4 border-b border-zinc-800 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    {isMobileMode ? (
                      <Smartphone className="w-5 h-5 text-amber-400" />
                    ) : (
                      <Monitor className="w-5 h-5 text-amber-400" />
                    )}
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">
                        Modo de Dispositivo (Celular / Computador)
                      </div>
                      <div className="text-xs text-zinc-400">
                        Ativo agora: {isMobileMode ? 'Celular (Android com botões na tela)' : 'Computador (Mouse e Teclado)'} · Detectado: {detectedMobile ? 'Celular' : 'Computador'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'auto', label: 'Automático' },
                      { id: 'mobile', label: 'Celular (Toque)' },
                      { id: 'pc', label: 'Computador (PC)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setControlMode(opt.id)}
                      className={`py-2 px-3 text-xs font-semibold border transition-colors cursor-pointer ${
                        activeControlMode === opt.id
                          ? 'bg-amber-500 border-amber-400 text-zinc-950'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5 text-zinc-300">
                    <span>Sensibilidade da Mira no Toque (Celular)</span>
                    <span className="font-mono-tabular text-amber-400">
                      {(saveData.settings.touchSensitivity ?? 1.0).toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={2.5}
                    step={0.05}
                    value={saveData.settings.touchSensitivity ?? 1.0}
                    onChange={(e) =>
                      onUpdateSave((p) => ({
                        ...p,
                        settings: { ...p.settings, touchSensitivity: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-sm mb-1.5">
                  <span>Sensibilidade do Mouse</span>
                  <span className="font-mono-tabular text-amber-400">
                    {saveData.settings.mouseSensitivity.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={2.5}
                  step={0.05}
                  value={saveData.settings.mouseSensitivity}
                  onChange={(e) =>
                    onUpdateSave((p) => ({
                      ...p,
                      settings: { ...p.settings, mouseSensitivity: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-amber-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-sm mb-1.5">
                  <span>Campo de Visão (FOV)</span>
                  <span className="font-mono-tabular text-amber-400">{saveData.settings.fov}°</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={105}
                  step={1}
                  value={saveData.settings.fov}
                  onChange={(e) =>
                    onUpdateSave((p) => ({
                      ...p,
                      settings: { ...p.settings, fov: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-amber-500"
                />
              </div>

              <div>
                <div className="flex justify-between text-sm mb-1.5">
                  <span>Volume Geral</span>
                  <span className="font-mono-tabular text-amber-400">
                    {Math.round(saveData.settings.masterVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={saveData.settings.masterVolume}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    audioEngine.setVolumes(val, saveData.settings.sfxVolume);
                    onUpdateSave((p) => ({
                      ...p,
                      settings: { ...p.settings, masterVolume: val },
                    }));
                  }}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">Qualidade Gráfica</label>
                  <select
                    value={saveData.settings.graphicsQuality}
                    onChange={(e) =>
                      onUpdateSave((p) => ({
                        ...p,
                        settings: {
                          ...p.settings,
                          graphicsQuality: e.target.value as 'alta' | 'media' | 'desempenho',
                        },
                      }))
                    }
                    className="w-full bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100"
                  >
                    <option value="alta">Alta (PBR + Antialiasing)</option>
                    <option value="media">Média</option>
                    <option value="desempenho">Desempenho Máximo</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">Estilo da Mira</label>
                  <select
                    value={saveData.settings.crosshairStyle}
                    onChange={(e) =>
                      onUpdateSave((p) => ({
                        ...p,
                        settings: {
                          ...p.settings,
                          crosshairStyle: e.target.value as 'tatica' | 'ponto' | 'aberta',
                        },
                      }))
                    }
                    className="w-full bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm text-zinc-100"
                  >
                    <option value="tatica">Tática Completa</option>
                    <option value="ponto">Ponto Central</option>
                    <option value="aberta">Cruz Aberta</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveData.settings.shadowsEnabled}
                    onChange={(e) =>
                      onUpdateSave((p) => ({
                        ...p,
                        settings: { ...p.settings, shadowsEnabled: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-amber-500"
                  />
                  Sombras Dinâmicas 3D
                </label>

                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveData.settings.showFps !== false}
                    onChange={(e) =>
                      onUpdateSave((p) => ({
                        ...p,
                        settings: { ...p.settings, showFps: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-amber-500"
                  />
                  Mostrar FPS nas Partidas
                </label>

                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveData.settings.invertY}
                    onChange={(e) =>
                      onUpdateSave((p) => ({
                        ...p,
                        settings: { ...p.settings, invertY: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-amber-500"
                  />
                  Inverter Eixo Y
                </label>
              </div>

              {/* Gamepad / Controle Configuration */}
              <div className="pt-5 border-t border-zinc-800 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <Gamepad2 className="w-5 h-5 text-amber-400" />
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">
                        Suporte a Controle (Gamepad)
                      </div>
                      <div className="text-xs text-zinc-400">
                        {connectedPad
                          ? `Conectado: ${connectedPad}`
                          : 'Conecte um controle Xbox, PlayStation ou USB/Bluetooth e aperte um botão'}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 text-[11px] font-semibold border ${
                      connectedPad
                        ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-500'
                    }`}
                  >
                    {connectedPad ? 'Conectado' : 'Aguardando'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="flex justify-between text-xs mb-1.5 text-zinc-300">
                      <span>Sensibilidade do Controle</span>
                      <span className="font-mono-tabular text-amber-400">
                        {saveData.settings.gamepadSensitivity.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={2.5}
                      step={0.05}
                      value={saveData.settings.gamepadSensitivity}
                      onChange={(e) =>
                        onUpdateSave((p) => ({
                          ...p,
                          settings: { ...p.settings, gamepadSensitivity: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1.5 text-zinc-300">
                      <span>Zona Morta (Deadzone)</span>
                      <span className="font-mono-tabular text-amber-400">
                        {Math.round(saveData.settings.gamepadDeadzone * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.35}
                      step={0.01}
                      value={saveData.settings.gamepadDeadzone}
                      onChange={(e) =>
                        onUpdateSave((p) => ({
                          ...p,
                          settings: { ...p.settings, gamepadDeadzone: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      checked={saveData.settings.gamepadEnabled}
                      onChange={(e) =>
                        onUpdateSave((p) => ({
                          ...p,
                          settings: { ...p.settings, gamepadEnabled: e.target.checked },
                        }))
                      }
                      className="w-4 h-4 accent-amber-500"
                    />
                    Ativar Controle
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      checked={saveData.settings.gamepadAimAssist}
                      onChange={(e) =>
                        onUpdateSave((p) => ({
                          ...p,
                          settings: { ...p.settings, gamepadAimAssist: e.target.checked },
                        }))
                      }
                      className="w-4 h-4 accent-amber-500"
                    />
                    Assistência de Mira (Aim Assist)
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      checked={saveData.settings.gamepadVibration}
                      onChange={(e) =>
                        onUpdateSave((p) => ({
                          ...p,
                          settings: { ...p.settings, gamepadVibration: e.target.checked },
                        }))
                      }
                      className="w-4 h-4 accent-amber-500"
                    />
                    Vibração / Impacto (Rumble)
                  </label>
                </div>

                <div className="bg-zinc-950 border border-zinc-800/90 p-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-zinc-400">
                  <div className="flex justify-between">
                    <span>Mover / Olhar</span>
                    <span className="font-mono-tabular text-zinc-200">Analógico Esq. / Dir.</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Atirar / Mirar (ADS)</span>
                    <span className="font-mono-tabular text-zinc-200">RT (R2) / LT (L2)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Recarregar / Pegar Loot</span>
                    <span className="font-mono-tabular text-zinc-200">X (□)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Trocar Arma / Zoom</span>
                    <span className="font-mono-tabular text-zinc-200">Y (△) / RB (R1)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Pular / Agachar-Deslizar</span>
                    <span className="font-mono-tabular text-zinc-200">A (✕) / B (○)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Correr / Kit Médico</span>
                    <span className="font-mono-tabular text-zinc-200">L3 / LB (L1) · D-Pad ↓</span>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-zinc-800 flex justify-between items-center">
                <span className="text-xs text-zinc-500">
                  Progresso salvo localmente no navegador (Single-Player)
                </span>
                <button
                  onClick={() => {
                    onResetSave();
                    notify('Progresso reiniciado.');
                  }}
                  className="px-4 py-2 bg-red-950/70 hover:bg-red-900 border border-red-800 text-red-200 text-xs font-semibold cursor-pointer"
                >
                  Resetar Save
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Exit Confirmation Modal */}
      {confirmExit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/85">
          <div className="bg-zinc-900 border border-zinc-700 p-6 w-full max-w-sm">
            <h3 className="text-xl font-display font-bold text-zinc-100">Sair do Jogo</h3>
            <p className="text-sm text-zinc-400 mt-2 mb-6">
              Seu progresso single-player está salvo. Deseja encerrar a sessão e ir para a tela de espera?
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConfirmExit(false)}
                className="flex-1 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  setConfirmExit(false);
                  onExitGame();
                }}
                className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-bold cursor-pointer"
              >
                Confirmar Saída
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
