import React, { useRef, useState } from 'react';
import {
  ArrowUp,
  Crosshair,
  Eye,
  HeartPulse,
  PackageOpen,
  Pause,
  RefreshCw,
  RotateCw,
  Shield,
  Swords,
  ZoomIn,
} from 'lucide-react';
import { HudSnapshot } from '../types/game';

interface MobileTouchControlsProps {
  hud: HudSnapshot;
  onMove: (strafe: number, forward: number, sprint: boolean) => void;
  onLook: (dx: number, dy: number) => void;
  onFire: (firing: boolean) => void;
  onToggleAds: () => void;
  onJump: () => void;
  onCrouch: () => void;
  onReload: () => void;
  onInteract: () => void;
  onMedkit: () => void;
  onInspect: () => void;
  onCycleZoom: () => void;
  onCycleWeapon: () => void;
  onPause: () => void;
}

const STICK_MAX_RADIUS = 52;

export const MobileTouchControls: React.FC<MobileTouchControlsProps> = ({
  hud,
  onMove,
  onLook,
  onFire,
  onToggleAds,
  onJump,
  onCrouch,
  onReload,
  onInteract,
  onMedkit,
  onInspect,
  onCycleZoom,
  onCycleWeapon,
  onPause,
}) => {
  // Left Joystick tracking
  const movePointerIdRef = useRef<number | null>(null);
  const moveOriginRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stickOrigin, setStickOrigin] = useState<{ x: number; y: number } | null>(null);
  const [stickOffset, setStickOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stickSprinting, setStickSprinting] = useState(false);

  // Right Look Pad tracking
  const lookPointerIdRef = useRef<number | null>(null);
  const lookLastRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Fire pointer tracking
  const firePointerIdRef = useRef<number | null>(null);
  const [firingActive, setFiringActive] = useState(false);

  const handleMoveDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (movePointerIdRef.current !== null) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    movePointerIdRef.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    const ox = e.clientX - rect.left;
    const oy = e.clientY - rect.top;
    moveOriginRef.current = { x: e.clientX, y: e.clientY };
    setStickOrigin({ x: ox, y: oy });
    setStickOffset({ x: 0, y: 0 });
    setStickSprinting(false);
    onMove(0, 0, false);
  };

  const handleMoveMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (movePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    let dx = e.clientX - moveOriginRef.current.x;
    let dy = e.clientY - moveOriginRef.current.y;
    const dist = Math.hypot(dx, dy);
    if (dist > STICK_MAX_RADIUS) {
      dx = (dx / dist) * STICK_MAX_RADIUS;
      dy = (dy / dist) * STICK_MAX_RADIUS;
    }
    const strafe = dx / STICK_MAX_RADIUS;
    const forward = -dy / STICK_MAX_RADIUS;
    const sprint = forward > 0.78 && Math.hypot(strafe, forward) > 0.82;
    setStickOffset({ x: dx, y: dy });
    setStickSprinting(sprint);
    onMove(strafe, forward, sprint);
  };

  const handleMoveUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (movePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    movePointerIdRef.current = null;
    setStickOrigin(null);
    setStickOffset({ x: 0, y: 0 });
    setStickSprinting(false);
    onMove(0, 0, false);
  };

  const handleLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerIdRef.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    lookPointerIdRef.current = e.pointerId;
    lookLastRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerIdRef.current !== e.pointerId) return;
    const dx = e.clientX - lookLastRef.current.x;
    const dy = e.clientY - lookLastRef.current.y;
    lookLastRef.current = { x: e.clientX, y: e.clientY };
    onLook(dx, dy);
  };

  const handleLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerIdRef.current !== e.pointerId) return;
    lookPointerIdRef.current = null;
  };

  const handleFireDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (firePointerIdRef.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    firePointerIdRef.current = e.pointerId;
    setFiringActive(true);
    onFire(true);
  };

  const handleFireUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (firePointerIdRef.current !== e.pointerId) return;
    firePointerIdRef.current = null;
    setFiringActive(false);
    onFire(false);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 select-none touch-none overflow-hidden">
      {/* Top-Right Pause Button */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          onPause();
        }}
        className="pointer-events-auto touch-none fixed top-4 right-24 z-40 min-w-[44px] min-h-[44px] px-3 flex items-center gap-1.5 bg-zinc-950/85 border border-zinc-700/90 text-zinc-100 active:bg-amber-500 active:text-zinc-950 shadow-lg"
        aria-label="Pausar Jogo"
      >
        <Pause className="w-4 h-4" />
        <span className="text-[11px] font-display font-bold tracking-wider">PAUSA</span>
      </button>

      {/* Left Thumb Movement Joystick Capture Zone */}
      <div
        onPointerDown={handleMoveDown}
        onPointerMove={handleMoveMove}
        onPointerUp={handleMoveUp}
        onPointerCancel={handleMoveUp}
        className="pointer-events-auto touch-none absolute left-0 bottom-0 w-[44%] h-[62%]"
      >
        {/* Static Anchor Ring when idle or Dynamic Floating Ring when pressed */}
        <div
          className={`absolute w-32 h-32 rounded-full border-2 flex items-center justify-center transition-colors ${
            stickSprinting
              ? 'border-amber-400 bg-amber-500/15'
              : stickOrigin
                ? 'border-zinc-300/75 bg-zinc-950/45'
                : 'border-zinc-500/45 bg-zinc-950/30 left-7 bottom-7'
          }`}
          style={
            stickOrigin
              ? {
                  left: `${stickOrigin.x - 64}px`,
                  top: `${stickOrigin.y - 64}px`,
                }
              : undefined
          }
        >
          {stickSprinting && (
            <span className="absolute -top-6 text-[10px] font-display font-bold tracking-widest text-amber-300 bg-zinc-950/80 px-2 py-0.5 border border-amber-500/50">
              CORRENDO
            </span>
          )}
          <div
            className={`w-12 h-12 rounded-full border-2 shadow-lg ${
              stickSprinting
                ? 'bg-amber-400/90 border-amber-200'
                : 'bg-zinc-100/80 border-white/60'
            }`}
            style={{
              transform: `translate(${stickOffset.x}px, ${stickOffset.y}px)`,
            }}
          />
        </div>
      </div>

      {/* Right Side Camera Look Touch Zone */}
      <div
        onPointerDown={handleLookDown}
        onPointerMove={handleLookMove}
        onPointerUp={handleLookUp}
        onPointerCancel={handleLookUp}
        className="pointer-events-auto touch-none absolute right-0 top-16 bottom-0 w-[56%]"
      />

      {/* Quick Left-Side Utility Buttons (Medkit & Swap Weapon) */}
      <div className="pointer-events-none absolute left-5 bottom-44 flex items-center gap-2.5">
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onMedkit();
          }}
          className="pointer-events-auto touch-none min-h-[46px] px-3 flex items-center gap-1.5 rounded-xl bg-zinc-950/85 border border-emerald-500/55 text-emerald-300 active:bg-emerald-500 active:text-zinc-950 shadow-lg"
        >
          <HeartPulse className="w-4 h-4" />
          <span className="text-xs font-mono-tabular font-bold">{hud.medkits}</span>
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onCycleWeapon();
          }}
          className="pointer-events-auto touch-none min-h-[46px] px-3 flex items-center gap-1.5 rounded-xl bg-zinc-950/85 border border-zinc-700 text-zinc-200 active:bg-amber-500 active:text-zinc-950 shadow-lg"
        >
          <RefreshCw className="w-4 h-4" />
          <span className="text-[11px] font-display font-bold">ARMA</span>
        </button>
      </div>

      {/* Contextual Loot Pickup Button in Battle Royale */}
      {hud.interactPrompt && (
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onInteract();
          }}
          className="pointer-events-auto touch-none absolute left-1/2 bottom-28 -translate-x-1/2 min-h-[46px] px-5 py-2.5 flex items-center gap-2 rounded-xl bg-amber-500 active:bg-amber-400 text-zinc-950 font-display font-bold text-xs tracking-wide shadow-2xl border border-amber-300"
        >
          <PackageOpen className="w-4 h-4" />
          {hud.interactPrompt}
        </button>
      )}

      {/* Right Thumb Action Cluster */}
      <div className="pointer-events-none absolute right-5 bottom-6 flex items-end gap-3">
        {/* Inner Column: Inspect & Reload */}
        <div className="flex flex-col items-center gap-3 mb-1">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onInspect();
            }}
            className="pointer-events-auto touch-none w-12 h-12 rounded-full bg-zinc-950/80 border border-zinc-600/80 text-zinc-200 active:bg-amber-500 active:text-zinc-950 flex flex-col items-center justify-center shadow-lg"
            aria-label="Inspecionar"
          >
            <Eye className="w-4 h-4" />
            <span className="text-[9px] font-bold">INSP</span>
          </button>

          {!hud.isMelee && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onReload();
              }}
              className="pointer-events-auto touch-none w-13 h-13 rounded-full bg-zinc-950/85 border border-zinc-600 text-zinc-100 active:bg-amber-500 active:text-zinc-950 flex flex-col items-center justify-center shadow-lg"
              aria-label="Recarregar"
            >
              <RotateCw className="w-4 h-4" />
              <span className="text-[9px] font-bold">REC</span>
            </button>
          )}
        </div>

        {/* Middle Column: Crouch/Slide & Jump */}
        <div className="flex flex-col items-center gap-3 mb-2">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onCrouch();
            }}
            className={`pointer-events-auto touch-none w-13 h-13 rounded-full border flex flex-col items-center justify-center shadow-lg transition-colors ${
              hud.isCrouching || hud.isSliding
                ? 'bg-sky-500/90 border-sky-200 text-zinc-950'
                : 'bg-zinc-950/85 border-zinc-600 text-zinc-100 active:bg-sky-500 active:text-zinc-950'
            }`}
            aria-label="Agachar"
          >
            <Shield className="w-4 h-4" />
            <span className="text-[9px] font-bold">AGAC</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onJump();
            }}
            className="pointer-events-auto touch-none w-14 h-14 rounded-full bg-zinc-950/85 border border-zinc-600 text-zinc-100 active:bg-amber-500 active:text-zinc-950 flex flex-col items-center justify-center shadow-lg"
            aria-label="Pular"
          >
            <ArrowUp className="w-5 h-5" />
            <span className="text-[9px] font-bold">PULAR</span>
          </button>
        </div>

        {/* Outer Primary Column: Scope Zoom, ADS/Heavy Stab, Big Fire Trigger */}
        <div className="flex flex-col items-center gap-3">
          {hud.hasScopeOverlay && hud.scopeZoomLevels.length > 1 && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onCycleZoom();
              }}
              className="pointer-events-auto touch-none min-h-[44px] px-3 rounded-full bg-emerald-950/90 border border-emerald-400 text-emerald-200 active:bg-emerald-400 active:text-zinc-950 flex items-center gap-1 shadow-lg"
            >
              <ZoomIn className="w-4 h-4" />
              <span className="text-xs font-mono-tabular font-bold">{hud.scopeZoom}x</span>
            </button>
          )}

          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleAds();
            }}
            className={`pointer-events-auto touch-none w-14 h-14 rounded-full border-2 flex flex-col items-center justify-center shadow-lg transition-colors ${
              hud.isAds
                ? 'bg-amber-500 border-amber-200 text-zinc-950'
                : 'bg-zinc-950/85 border-amber-500/70 text-amber-300 active:bg-amber-500 active:text-zinc-950'
            }`}
            aria-label={hud.isMelee ? 'Estocada Pesada' : 'Mirar'}
          >
            {hud.isMelee ? <Swords className="w-5 h-5" /> : <Crosshair className="w-5 h-5" />}
            <span className="text-[9px] font-bold">{hud.isMelee ? 'PESADA' : 'MIRA'}</span>
          </button>

          <button
            type="button"
            onPointerDown={handleFireDown}
            onPointerUp={handleFireUp}
            onPointerCancel={handleFireUp}
            className={`pointer-events-auto touch-none w-20 h-20 rounded-full border-2 flex flex-col items-center justify-center shadow-2xl transition-transform ${
              firingActive
                ? 'scale-95 bg-red-600 border-amber-300 text-white'
                : 'bg-red-700/90 border-red-400 text-white'
            }`}
            aria-label={hud.isMelee ? 'Cortar' : 'Atirar'}
          >
            {hud.isMelee ? <Swords className="w-7 h-7" /> : <Crosshair className="w-7 h-7" />}
            <span className="text-[10px] font-display font-bold tracking-wider mt-0.5">
              {hud.isMelee ? 'CORTAR' : 'ATIRAR'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
