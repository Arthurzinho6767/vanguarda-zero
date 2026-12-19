import { useEffect, useRef } from 'react';
import { GameSettings, HudSnapshot } from '../types/game';

interface TacticalHUDProps {
  hud: HudSnapshot;
  settings: GameSettings;
  isMobileUI?: boolean;
  onSelectSlot?: (slot: 'primary' | 'secondary' | 'special' | 'knife') => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function TacticalHUD({ hud, settings, isMobileUI, onSelectSlot }: TacticalHUDProps) {
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const mobileLayout = Boolean(isMobileUI || hud.touchActive);

  useEffect(() => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const half = size / 2;
    const scale = (size * 0.44) / Math.max(10, hud.minimapBounds);

    ctx.clearRect(0, 0, size, size);

    // Radar background
    ctx.fillStyle = 'rgba(10, 12, 16, 0.86)';
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 3, 0, Math.PI * 2);
    ctx.clip();

    // Grid rings
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (const r of [24, 48]) {
      ctx.beginPath();
      ctx.arc(half, half, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Rotate map relative to player yaw so player always faces UP
    ctx.translate(half, half);
    ctx.rotate(hud.playerPos.yaw);
    ctx.translate(-hud.playerPos.x * scale, -hud.playerPos.z * scale);

    // Map obstacles
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    for (const b of hud.minimapBoxes) {
      ctx.fillRect((b.x - b.w / 2) * scale, (b.z - b.d / 2) * scale, b.w * scale, b.d * scale);
    }

    // Battle Royale Safe Zone & Next Zone rings on minimap
    if (hud.battleRoyale) {
      const sz = hud.battleRoyale.safeZone;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(sz.nextX * scale, sz.nextZ * scale, Math.max(2, sz.nextRadius * scale), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = hud.battleRoyale.zoneShrinking ? '#ef4444' : '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sz.x * scale, sz.z * scale, Math.max(2, sz.radius * scale), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Enemy blips
    for (const en of hud.minimapEnemies) {
      ctx.fillStyle = en.isBoss ? '#facc15' : en.alerted ? '#ef4444' : '#f97316';
      ctx.beginPath();
      ctx.arc(en.x * scale, en.z * scale, en.isBoss ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Player FOV cone & triangle at center
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, 42, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(half, half - 6);
    ctx.lineTo(half - 4.5, half + 5);
    ctx.lineTo(half + 4.5, half + 5);
    ctx.closePath();
    ctx.fill();

    // Border ring
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.stroke();
  }, [hud]);

  const timerDisplay = hud.timeLimit
    ? formatTime(Math.max(0, hud.timeLimit - hud.elapsedTime))
    : formatTime(hud.elapsedTime);

  const spreadPx = Math.min(34, Math.max(4, Math.round(hud.crosshairSpread)));
  const crossColor = settings.crosshairColor || '#22d3ee';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none overflow-hidden">
      {/* Damage Vignette */}
      {hud.damageFlash > 0.02 && (
        <div
          className="absolute inset-0 transition-opacity duration-75"
          style={{
            background: `radial-gradient(circle, transparent 48%, rgba(220,38,38,${Math.min(0.6, hud.damageFlash)}) 100%)`,
          }}
        />
      )}

      {/* Realistic Optical Scope Housing with Top Turret & Peripheral Vegetation View */}
      {hud.hasScopeOverlay && (
        <div className="absolute inset-0 flex items-center justify-center">
          {/* Gentle peripheral shading outside scope tube so surrounding 3D vegetation remains visible */}
          <div
            className="w-full h-full"
            style={{
              background:
                'radial-gradient(circle at center, rgba(16, 40, 24, 0.04) 24%, rgba(6, 10, 8, 0.22) 34%, rgba(4, 6, 8, 0.56) 72%)',
            }}
          />

          {/* Physical Black Optical Scope Body, Top Ridged Turret, and Red Tapered Crosshair */}
          <svg
            viewBox="-260 -285 520 520"
            className="absolute w-[78vh] h-[78vh] pointer-events-none drop-shadow-[0_12px_36px_rgba(0,0,0,0.9)]"
          >
            <defs>
              <mask id="scope-aperture-mask">
                <rect x="-260" y="-285" width="520" height="520" fill="white" />
                <circle cx="0" cy="0" r="144" fill="black" />
              </mask>
              <linearGradient id="turret-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0e1014" />
                <stop offset="30%" stopColor="#262a32" />
                <stop offset="65%" stopColor="#14171c" />
                <stop offset="100%" stopColor="#090a0d" />
              </linearGradient>
              <radialGradient id="scope-housing-grad" cx="50%" cy="50%" r="50%">
                <stop offset="70%" stopColor="#090b0e" />
                <stop offset="92%" stopColor="#12151a" />
                <stop offset="100%" stopColor="#050608" />
              </radialGradient>
            </defs>

            {/* Top Elevation Adjustment Turret with knurled vertical ribs */}
            <g>
              <rect x="-64" y="-232" width="128" height="44" rx="10" fill="url(#turret-grad)" stroke="#272b33" strokeWidth="1.5" />
              {[-48, -32, -16, 0, 16, 32, 48].map((tx) => (
                <line
                  key={`rib-${tx}`}
                  x1={tx}
                  y1="-229"
                  x2={tx}
                  y2="-192"
                  stroke="rgba(255,255,255,0.09)"
                  strokeWidth="3"
                />
              ))}
              <rect x="-66" y="-235" width="132" height="9" rx="4" fill="#181b21" />
            </g>

            {/* Thick Matte-Black Circular Scope Tube Housing */}
            <circle
              cx="0"
              cy="0"
              r="204"
              fill="url(#scope-housing-grad)"
              mask="url(#scope-aperture-mask)"
            />

            {/* Subtle metallic inner rim sheen around the optical aperture */}
            <circle cx="0" cy="0" r="144.5" fill="none" stroke="rgba(16, 185, 129, 0.22)" strokeWidth="2.5" />
            <circle cx="0" cy="0" r="143" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

            {/* Authentic Illuminated Red Tapered Crosshair + Ultra-Fine Central Crosshair */}
            <g>
              {/* Left, Right, Top, Bottom illuminated red outer crosshair arms */}
              <line x1="-142" y1="0" x2="-22" y2="0" stroke="#ef4444" strokeWidth="2.3" />
              <line x1="22" y1="0" x2="142" y2="0" stroke="#ef4444" strokeWidth="2.3" />
              <line x1="0" y1="-142" x2="0" y2="-22" stroke="#ef4444" strokeWidth="2.3" />
              <line x1="0" y1="22" x2="0" y2="142" stroke="#ef4444" strokeWidth="2.3" />

              {/* Subtle Mil-Dot tick marks on the red arms */}
              {[-90, -60, -35, 35, 60, 90].map((d) => (
                <g key={`rdot-${d}`}>
                  <line x1={d} y1="-3" x2={d} y2="3" stroke="#fca5a5" strokeWidth="0.9" />
                  <line x1="-3" y1={d} x2="3" y2={d} stroke="#fca5a5" strokeWidth="0.9" />
                </g>
              ))}

              {/* Razor-fine dark/metallic central precision crosshair lines */}
              <line x1="-22" y1="0" x2="22" y2="0" stroke="#111317" strokeWidth="0.95" />
              <line x1="0" y1="-22" x2="0" y2="22" stroke="#111317" strokeWidth="0.95" />
              <circle cx="0" cy="0" r="1.5" fill="#ef4444" />
            </g>
          </svg>

          {/* Optical Scope Telemetry Readouts */}
          <div className="absolute flex flex-col items-center justify-between h-[48vh] w-[42vh] py-3 pointer-events-none">
            <div className="flex items-center justify-between w-full px-4 text-[11px] font-mono-tabular text-emerald-300/95">
              <span className="bg-zinc-950/75 px-2 py-0.5 border border-emerald-500/35">
                ZOOM {hud.scopeZoom}x
              </span>
              <span className="bg-zinc-950/75 px-2 py-0.5 border border-emerald-500/35">
                {hud.rangefinderMeters !== null ? `${hud.rangefinderMeters} m` : '--- m'}
              </span>
            </div>

            <div className="flex flex-col items-center gap-1">
              <div className="flex items-center gap-2 bg-zinc-950/80 border border-zinc-800 px-3 py-1 text-[11px]">
                <span className={hud.isHoldingBreath ? 'text-emerald-400 font-semibold' : 'text-zinc-300'}>
                  {hud.isHoldingBreath ? 'ESTABILIZADO' : '[Shift] Prender Respiração'}
                </span>
                <div className="w-16 h-1.5 bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${
                      hud.breathStamina < 25 ? 'bg-red-500' : hud.isHoldingBreath ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                    style={{ width: `${hud.breathStamina}%` }}
                  />
                </div>
              </div>
              {hud.scopeZoomLevels.length > 1 && (
                <div className="text-[10px] font-mono-tabular text-zinc-300/90 bg-zinc-950/75 px-2 py-0.5 border border-zinc-800">
                  [Roda / T] Lente ({hud.scopeZoomLevels.map((z) => `${z}x`).join(' · ')})
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Crosshair */}
      {!hud.hasScopeOverlay && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative flex items-center justify-center">
            {settings.crosshairStyle !== 'aberta' && (
              <div
                className="w-1 h-1 rounded-full"
                style={{ backgroundColor: crossColor }}
              />
            )}
            {settings.crosshairStyle !== 'ponto' && (
              <>
                <div
                  className="absolute w-2.5 h-0.5"
                  style={{
                    backgroundColor: crossColor,
                    transform: `translateX(-${spreadPx}px)`,
                  }}
                />
                <div
                  className="absolute w-2.5 h-0.5"
                  style={{
                    backgroundColor: crossColor,
                    transform: `translateX(${spreadPx}px)`,
                  }}
                />
                <div
                  className="absolute w-0.5 h-2.5"
                  style={{
                    backgroundColor: crossColor,
                    transform: `translateY(-${spreadPx}px)`,
                  }}
                />
                <div
                  className="absolute w-0.5 h-2.5"
                  style={{
                    backgroundColor: crossColor,
                    transform: `translateY(${spreadPx}px)`,
                  }}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Hitmarker X + Blood Strike Floating Damage Number */}
      {hud.hitmarkerType !== 'none' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative w-6 h-6">
            <span
              className={`absolute left-1/2 top-1/2 w-5 h-0.5 -translate-x-1/2 -translate-y-1/2 rotate-45 ${
                hud.hitmarkerType === 'head' ? 'bg-red-500' : 'bg-white'
              }`}
            />
            <span
              className={`absolute left-1/2 top-1/2 w-5 h-0.5 -translate-x-1/2 -translate-y-1/2 -rotate-45 ${
                hud.hitmarkerType === 'head' ? 'bg-red-500' : 'bg-white'
              }`}
            />
          </div>
        </div>
      )}

      {hud.damagePopup && (
        <div
          key={hud.damagePopup.id}
          className={`absolute left-[54%] top-[44%] font-display font-bold pointer-events-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] ${
            hud.damagePopup.isHead ? 'text-xl text-red-400' : 'text-base text-amber-300'
          }`}
        >
          {hud.damagePopup.isHead ? `CABEÇA -${hud.damagePopup.amount}` : `-${hud.damagePopup.amount}`}
        </div>
      )}

      {/* Interact Prompt for Battle Royale Loot */}
      {hud.interactPrompt && (
        <div className="absolute left-1/2 bottom-[22%] -translate-x-1/2 bg-zinc-950/90 border border-amber-500/80 px-4 py-2 text-xs font-semibold text-amber-300 shadow-lg">
          {hud.interactPrompt}
        </div>
      )}

      {/* Battle Royale Outside Safe Zone Warning */}
      {hud.battleRoyale?.outsideZone && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 bg-red-950/90 border border-red-500 px-5 py-2 text-xs font-display font-bold tracking-wider text-red-200">
          FORA DA ZONA SEGURA — MOVA-SE PARA O CÍRCULO NO RADAR!
        </div>
      )}

      {/* Reload progress indicator */}
      {hud.isReloading && (
        <div className="absolute left-1/2 top-[58%] -translate-x-1/2 flex flex-col items-center gap-1.5">
          <span className="text-xs font-semibold tracking-wider text-amber-400">
            RECARREGANDO
          </span>
          <div className="w-32 h-1.5 bg-zinc-900/90 border border-zinc-700 overflow-hidden">
            <div
              className="h-full bg-amber-400"
              style={{ width: `${Math.min(100, Math.round(hud.reloadProgress * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* 1v1 Respawn Overlay */}
      {hud.multiplayer1v1 && hud.multiplayer1v1.respawnTimer > 0 && (
        <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/55">
          <div className="bg-zinc-900/95 border border-red-500/70 px-7 py-5 text-center shadow-2xl">
            <div className="text-xs font-display tracking-widest text-red-400">
              ELIMINADO NO DUELO 1X1
            </div>
            <div className="text-3xl font-mono-tabular font-bold text-zinc-100 mt-1">
              Retornando em {hud.multiplayer1v1.respawnTimer.toFixed(1)}s
            </div>
          </div>
        </div>
      )}

      {/* TOP LEFT: Minimap + Objectives */}
      <div className={`absolute flex items-start gap-3 ${mobileLayout ? 'top-3 left-3' : 'top-5 left-5 gap-4'}`}>
        <canvas
          ref={minimapRef}
          width={144}
          height={144}
          className={`shrink-0 ${mobileLayout ? 'w-24 h-24' : 'w-36 h-36'}`}
        />
        <div
          className={`bg-zinc-950/85 border border-zinc-800 ${
            mobileLayout ? 'px-2.5 py-1.5 max-w-[165px]' : 'px-4 py-3 max-w-xs'
          }`}
        >
          <div className="text-[11px] font-display font-bold tracking-wider text-amber-400 truncate">
            {hud.objectiveTitle}
          </div>
          {!mobileLayout && <div className="text-sm text-zinc-200 mt-1">{hud.objectiveDetail}</div>}
          <div className="text-[11px] text-zinc-400 mt-0.5 font-mono-tabular">
            {hud.multiplayer1v1
              ? `Meta: ${hud.multiplayer1v1.scoreLimit} abates`
              : `Hostis: ${hud.enemiesRemaining} · Abates: ${hud.kills}`}
          </div>
        </div>
      </div>

      {/* TOP CENTER: Timer, Battle Royale / 1v1 Scoreboard */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 flex items-center bg-zinc-950/85 border border-zinc-800 ${
          mobileLayout ? 'top-3 gap-3 px-3 py-1.5' : 'top-5 gap-6 px-6 py-2.5'
        }`}
      >
        {hud.multiplayer1v1 && (
          <>
            <div className="text-center">
              <div className="text-[10px] text-zinc-400">VOCÊ × {hud.multiplayer1v1.opponentNickname}</div>
              <div className="text-lg font-mono-tabular font-bold text-amber-400">
                {hud.multiplayer1v1.localKills} × {hud.multiplayer1v1.opponentKills}
              </div>
            </div>
            <div className="w-px h-7 bg-zinc-800" />
            <div className="text-center">
              <div className="text-[10px] text-zinc-400">STATUS</div>
              <div
                className={`text-xs font-display font-bold ${
                  hud.multiplayer1v1.connectionStatus === 'online'
                    ? 'text-emerald-400'
                    : hud.multiplayer1v1.connectionStatus === 'reconnecting'
                      ? 'text-amber-400'
                      : 'text-red-400'
                }`}
              >
                {hud.multiplayer1v1.connectionStatus === 'online'
                  ? 'ONLINE'
                  : hud.multiplayer1v1.connectionStatus === 'reconnecting'
                    ? 'RECONECTANDO'
                    : 'ADV. OFFLINE'}
              </div>
            </div>
            <div className="w-px h-7 bg-zinc-800" />
          </>
        )}
        {hud.battleRoyale && (
          <>
            <div className="text-center">
              <div className="text-[11px] text-zinc-400">VIVOS</div>
              <div className="text-lg font-mono-tabular font-bold text-emerald-400">
                {hud.battleRoyale.aliveCount} / {hud.battleRoyale.totalPlayers}
              </div>
            </div>
            <div className="w-px h-7 bg-zinc-800" />
            <div className="text-center">
              <div className="text-[11px] text-zinc-400">
                {hud.battleRoyale.zoneShrinking ? 'ZONA FECHANDO' : `ZONA ${hud.battleRoyale.zonePhase}`}
              </div>
              <div
                className={`text-lg font-mono-tabular font-bold ${
                  hud.battleRoyale.zoneShrinking ? 'text-red-400' : 'text-sky-400'
                }`}
              >
                {hud.battleRoyale.zoneTimer}s
              </div>
            </div>
            <div className="w-px h-7 bg-zinc-800" />
          </>
        )}
        <div className="text-center">
          <div className="text-[11px] text-zinc-400">
            {hud.timeLimit ? 'RESTANTE' : 'TEMPO'}
          </div>
          <div
            className={`text-lg font-mono-tabular font-bold ${
              hud.timeLimit && hud.timeLimit - hud.elapsedTime < 30
                ? 'text-red-400'
                : 'text-zinc-100'
            }`}
          >
            {timerDisplay}
          </div>
        </div>
        <div className="w-px h-7 bg-zinc-800" />
        <div className="text-center">
          <div className="text-[11px] text-zinc-400">PONTUAÇÃO</div>
          <div className="text-lg font-mono-tabular font-bold text-amber-400">
            {hud.score}
          </div>
        </div>
      </div>

      {/* TOP RIGHT: Live FPS Counter + Kill Feed */}
      <div className="absolute top-5 right-5 flex flex-col items-end gap-1.5">
        {settings.showFps !== false && (
          <div className="bg-zinc-950/85 border border-zinc-800 px-3 py-1.5 flex items-center gap-2 text-xs font-mono-tabular">
            <span className="text-zinc-400">FPS</span>
            <span
              className={`font-bold ${
                hud.fps >= 50
                  ? 'text-emerald-400'
                  : hud.fps >= 30
                    ? 'text-amber-400'
                    : 'text-red-400'
              }`}
            >
              {hud.fps}
            </span>
            {hud.frameTimeMs !== undefined && (
              <span className="text-[11px] text-zinc-500 border-l border-zinc-800 pl-2">
                {hud.frameTimeMs.toFixed(1)} ms
              </span>
            )}
          </div>
        )}
        {hud.killFeed.map((item) => (
          <div
            key={item.id}
            className={`px-3 py-1.5 text-xs font-medium border ${
              item.isHeadshot
                ? 'bg-red-950/85 border-red-700/60 text-red-200'
                : 'bg-zinc-950/80 border-zinc-800 text-zinc-200'
            }`}
          >
            {item.text}
          </div>
        ))}
      </div>

      {/* DESKTOP BOTTOM LEFT: Health, Armor & Stance */}
      {!mobileLayout && (
        <div className="absolute bottom-6 left-6 bg-zinc-950/85 border border-zinc-800 px-5 py-4 min-w-[270px]">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
            <span>VIDA</span>
            <span className="font-mono-tabular text-sm font-bold text-zinc-100">
              {hud.health} / {hud.maxHealth}
            </span>
          </div>
          <div className="w-full h-2.5 bg-zinc-900 overflow-hidden mb-3">
            <div
              className={`h-full transition-all duration-100 ${
                hud.health <= 30 ? 'bg-red-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.max(0, (hud.health / hud.maxHealth) * 100)}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
            <span>COLETE</span>
            <span className="font-mono-tabular text-sm font-bold text-sky-400">
              {hud.armor} / {hud.maxArmor}
            </span>
          </div>
          <div className="w-full h-2 bg-zinc-900 overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-all duration-100"
              style={{
                width:
                  hud.maxArmor > 0
                    ? `${Math.max(0, (hud.armor / hud.maxArmor) * 100)}%`
                    : '0%',
              }}
            />
          </div>

          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-zinc-800/80 text-xs text-zinc-400">
            <span>
              Postura: {hud.isSliding ? 'Deslizando' : hud.isCrouching ? 'Agachado' : hud.isSprinting ? 'Correndo' : 'Em pé'}
              {hud.gamepadActive && (
                <span className="ml-2 text-emerald-400 font-semibold">· Controle</span>
              )}
            </span>
            <span className="text-amber-400 font-medium">
              {hud.gamepadActive ? '[LB / ↓]' : '[F]'} Kit Médico ({hud.medkits})
            </span>
          </div>
        </div>
      )}

      {/* DESKTOP BOTTOM RIGHT: Weapon & Ammo */}
      {!mobileLayout && (
        <div className="absolute bottom-6 right-6 bg-zinc-950/85 border border-zinc-800 px-5 py-4 min-w-[270px] text-right">
          <div className="text-xs font-display tracking-wider text-amber-400">
            {hud.weaponName}
          </div>
          {hud.weaponCaliber && (
            <div className="text-[11px] font-mono-tabular text-zinc-400">
              {hud.weaponCaliber}
            </div>
          )}
          <div className="flex items-baseline justify-end gap-2 mt-1">
            {hud.isMelee ? (
              <span className="text-xl font-display font-bold tracking-wider text-emerald-400">
                CORPO A CORPO
              </span>
            ) : (
              <>
                <span
                  className={`text-4xl font-mono-tabular font-bold ${
                    hud.ammoInMag <= Math.ceil(hud.magSize * 0.25)
                      ? 'text-red-400'
                      : 'text-zinc-100'
                  }`}
                >
                  {hud.ammoInMag}
                </span>
                <span className="text-lg font-mono-tabular text-zinc-500">
                  / {hud.reserveAmmo}
                </span>
              </>
            )}
          </div>

          {hud.isMelee ? (
            <div className="text-[11px] text-zinc-400 mt-1">
              LMB Corte · RMB Estocada · [G] Inspecionar
            </div>
          ) : hud.ammoInMag === 0 && !hud.isReloading ? (
            <div className="text-xs text-red-400 font-semibold mt-1">
              Pressione {hud.gamepadActive ? '[X / □]' : '[R]'} para recarregar
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500 mt-1">[G] Inspecionar arma</div>
          )}

          <div className="flex items-center justify-end gap-1.5 mt-3 pt-2.5 border-t border-zinc-800/80 text-xs">
            <span
              className={`px-2 py-0.5 border ${
                hud.activeSlot === 'primary'
                  ? 'border-amber-500 text-amber-400 bg-amber-500/10'
                  : 'border-zinc-800 text-zinc-500'
              }`}
            >
              1 Primária
            </span>
            <span
              className={`px-2 py-0.5 border ${
                hud.activeSlot === 'secondary'
                  ? 'border-amber-500 text-amber-400 bg-amber-500/10'
                  : 'border-zinc-800 text-zinc-500'
              }`}
            >
              2 Secundária
            </span>
            <span
              className={`px-2 py-0.5 border ${
                hud.activeSlot === 'special'
                  ? 'border-amber-500 text-amber-400 bg-amber-500/10'
                  : 'border-zinc-800 text-zinc-500'
              }`}
            >
              3 Especial
            </span>
            <span
              className={`px-2 py-0.5 border ${
                hud.activeSlot === 'knife'
                  ? 'border-amber-500 text-amber-400 bg-amber-500/10'
                  : 'border-zinc-800 text-zinc-500'
              }`}
            >
              4 Faca
            </span>
          </div>
        </div>
      )}

      {/* MOBILE BOTTOM-CENTER COMPACT STATUS & TAPPABLE WEAPON SLOTS */}
      {mobileLayout && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 z-40">
          <div className="bg-zinc-950/88 border border-zinc-800 px-3.5 py-2 flex items-center gap-4 min-w-[260px]">
            <div className="flex-1 min-w-[105px]">
              <div className="flex justify-between text-[10px] text-zinc-300 font-mono-tabular mb-0.5">
                <span>HP {hud.health}</span>
                <span className="text-sky-400">COLETE {hud.armor}</span>
              </div>
              <div className="w-full h-1.5 bg-zinc-900 overflow-hidden mb-1">
                <div
                  className={`h-full ${hud.health <= 30 ? 'bg-red-500' : 'bg-emerald-500'}`}
                  style={{ width: `${Math.max(0, (hud.health / hud.maxHealth) * 100)}%` }}
                />
              </div>
              <div className="w-full h-1 bg-zinc-900 overflow-hidden">
                <div
                  className="h-full bg-sky-500"
                  style={{
                    width: hud.maxArmor > 0 ? `${Math.max(0, (hud.armor / hud.maxArmor) * 100)}%` : '0%',
                  }}
                />
              </div>
            </div>

            <div className="text-right">
              <div className="text-[10px] font-display font-bold text-amber-400 truncate max-w-[115px]">
                {hud.weaponName}
              </div>
              {hud.isMelee ? (
                <div className="text-xs font-display font-bold text-emerald-400">FACA</div>
              ) : (
                <div className="text-base font-mono-tabular font-bold text-zinc-100 leading-tight">
                  {hud.ammoInMag} <span className="text-xs text-zinc-500">/ {hud.reserveAmmo}</span>
                </div>
              )}
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1">
            {(
              [
                { id: 'primary', label: '1 Prim' },
                { id: 'secondary', label: '2 Sec' },
                { id: 'special', label: '3 Esp' },
                { id: 'knife', label: '4 Faca' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectSlot?.(s.id);
                }}
                className={`touch-none px-2.5 py-1.5 text-[11px] font-semibold border cursor-pointer ${
                  hud.activeSlot === s.id
                    ? 'border-amber-500 text-amber-300 bg-amber-500/20'
                    : 'border-zinc-800 bg-zinc-950/85 text-zinc-400'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Training accuracy mini-panel */}
      {hud.trainingStats && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 bg-zinc-950/85 border border-zinc-800 px-4 py-1.5 flex items-center gap-5 text-xs ${
            mobileLayout ? 'top-20' : 'bottom-6'
          }`}
        >
          <div>
            <span className="text-zinc-400">Acertos: </span>
            <span className="font-mono-tabular font-bold text-zinc-100">
              {hud.trainingStats.hits}
            </span>
          </div>
          <div>
            <span className="text-zinc-400">Precisão: </span>
            <span className="font-mono-tabular font-bold text-amber-400">
              {hud.trainingStats.shots > 0
                ? `${Math.round((hud.trainingStats.hits / hud.trainingStats.shots) * 100)}%`
                : '0%'}
            </span>
          </div>
          <div>
            <span className="text-zinc-400">Sequência: </span>
            <span className="font-mono-tabular font-bold text-emerald-400">
              {hud.trainingStats.streak}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
