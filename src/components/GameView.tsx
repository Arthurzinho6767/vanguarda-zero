import { useEffect, useRef, useState } from 'react';
import { Award, Crosshair, Gamepad2, Pause, Play, RotateCcw, ShieldAlert, Smartphone } from 'lucide-react';
import { MAPS } from '../data/catalog';
import { FPSEngine } from '../engine/FPSEngine';
import {
  HudSnapshot,
  MatchConfig,
  MatchResultSummary,
  PlayerSaveData,
} from '../types/game';
import { resolveIsMobile } from '../utils/device';
import { leaveOnlineRoom } from '../services/multiplayerService';
import { MobileTouchControls } from './MobileTouchControls';
import { TacticalHUD } from './TacticalHUD';

interface GameViewProps {
  matchConfig: MatchConfig;
  saveData: PlayerSaveData;
  onCompleteMatch: (summary: MatchResultSummary) => void;
  onExitToMenu: () => void;
  onRestartMatch: () => void;
  onReturnToFriendsRoom?: (roomId: string) => void;
}

export function GameView({
  matchConfig,
  saveData,
  onCompleteMatch,
  onExitToMenu,
  onRestartMatch,
  onReturnToFriendsRoom,
}: GameViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<FPSEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [summary, setSummary] = useState<MatchResultSummary | null>(null);

  const onCompleteRef = useRef(onCompleteMatch);
  onCompleteRef.current = onCompleteMatch;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const engine = new FPSEngine(el, matchConfig, saveData, {
      onHudUpdate: (snap) => setHud(snap),
      onMatchEnd: (res) => {
        setSummary(res);
        onCompleteRef.current(res);
      },
      onPointerLockChange: (locked) => setIsLocked(locked),
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [matchConfig, saveData]);

  const mapMeta = MAPS.find((m) => m.id === matchConfig.mapId);
  const isMobilePreferred = resolveIsMobile(saveData.settings.controlMode);
  const overlayVisible = !summary && !isLocked && !hud?.gamepadActive && !hud?.touchActive;

  return (
    <div className="relative w-full h-full bg-zinc-950 overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />

      {hud && !summary && (
        <TacticalHUD
          hud={hud}
          settings={saveData.settings}
          isMobileUI={isMobilePreferred}
          onSelectSlot={(slot) => engineRef.current?.equipTouchSlot(slot)}
        />
      )}

      {hud && !summary && hud.touchActive && !overlayVisible && (
        <MobileTouchControls
          hud={hud}
          onMove={(strafe, forward, sprint) => engineRef.current?.setTouchMove(strafe, forward, sprint)}
          onLook={(dx, dy) => engineRef.current?.addTouchLook(dx, dy)}
          onFire={(firing) => engineRef.current?.setTouchFire(firing)}
          onToggleAds={() => engineRef.current?.toggleTouchAds()}
          onJump={() => engineRef.current?.triggerTouchJump()}
          onCrouch={() => engineRef.current?.toggleTouchCrouch()}
          onReload={() => engineRef.current?.triggerTouchReload()}
          onInteract={() => engineRef.current?.triggerTouchInteract()}
          onMedkit={() => engineRef.current?.triggerTouchMedkit()}
          onInspect={() => engineRef.current?.triggerTouchInspect()}
          onCycleZoom={() => engineRef.current?.cycleTouchScopeZoom()}
          onCycleWeapon={() => engineRef.current?.cycleTouchWeapon()}
          onPause={() => engineRef.current?.pauseGame()}
        />
      )}

      {/* Pointer Lock / Gamepad / Touch Pause Overlay */}
      {overlayVisible && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-zinc-950/75 p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-zinc-900 border border-zinc-700 p-5 sm:p-7 shadow-2xl my-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-xs font-display tracking-wider text-amber-400">
                  {mapMeta?.name.toUpperCase()}
                </div>
                <h2 className="text-2xl font-display font-bold text-zinc-100 mt-0.5">
                  {hud?.matchStatus === 'paused' ? 'Jogo Pausado' : 'Pronto para o Combate'}
                </h2>
              </div>
              <Pause className="w-6 h-6 text-zinc-400" />
            </div>

            {hud?.gamepadConnected && (
              <div className="mb-4 px-3.5 py-2.5 bg-emerald-950/60 border border-emerald-600/50 flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-emerald-300 font-semibold">
                  <Gamepad2 className="w-4 h-4 shrink-0" />
                  Controle detectado: <span className="text-zinc-200 truncate max-w-[230px]">{hud.gamepadName}</span>
                </span>
                <span className="text-emerald-400 font-mono-tabular">Pressione A / Start</span>
              </div>
            )}

            <div className="bg-zinc-950 border border-zinc-800 p-4 text-xs text-zinc-300 space-y-1.5 mb-5">
              <div className="flex justify-between">
                <span className="text-zinc-500">Movimentação</span>
                <span className="font-mono-tabular">WASD · Shift (Correr) · Shift+C (Deslizar) · Espaço</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Postura & Mira</span>
                <span className="font-mono-tabular">C / Ctrl (Agachar) · Botão Direito / V (Mirar)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Luneta Telescópica</span>
                <span className="font-mono-tabular">Roda / T (Zoom) · Shift (Prender Respiração)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Armamento & Loot</span>
                <span className="font-mono-tabular">Clique Esq. · R (Recarregar) · E (Pegar Loot) · 1/2/3</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Suporte & Pausa</span>
                <span className="font-mono-tabular">F (Kit Médico) · P / ESC (Pausar)</span>
              </div>
              <div className="pt-2 mt-2 border-t border-zinc-800/80 text-[11px] text-zinc-400 flex justify-between">
                <span className="text-amber-400 font-semibold">Controle (Xbox / PS)</span>
                <span className="font-mono-tabular text-right">
                  RT Atirar · LT Mirar · X Recarregar/Loot · Y Trocar · A Pular · B Agachar · L3 Correr
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              {isMobilePreferred ? (
                <>
                  <button
                    onClick={() => engineRef.current?.startWithTouch()}
                    className="w-full py-3 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Smartphone className="w-4 h-4" />
                    {hud?.elapsedTime && hud.elapsedTime > 1
                      ? 'Continuar (Controles na Tela)'
                      : 'Entrar no Combate (Controles na Tela)'}
                  </button>
                  <button
                    onClick={() => engineRef.current?.requestPointerLock()}
                    className="w-full py-2.5 px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    Mouse & Teclado (PC)
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => engineRef.current?.requestPointerLock()}
                    className="w-full py-3 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    {hud?.elapsedTime && hud.elapsedTime > 1
                      ? 'Continuar (Mouse & Teclado)'
                      : 'Entrar no Combate (Mouse & Teclado)'}
                  </button>
                  <button
                    onClick={() => engineRef.current?.startWithTouch()}
                    className="w-full py-2.5 px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Smartphone className="w-4 h-4" />
                    Jogar com Botões na Tela (Celular)
                  </button>
                </>
              )}

              {hud?.gamepadConnected && (
                <button
                  onClick={() => engineRef.current?.startWithGamepad()}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-display font-bold tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Gamepad2 className="w-4 h-4" />
                  Jogar com Controle (Gamepad)
                </button>
              )}

              {(matchConfig.mode === 'treinamento' || matchConfig.mode === 'livre') && (
                <button
                  onClick={() => engineRef.current?.finishTrainingEarly()}
                  className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Crosshair className="w-4 h-4" />
                  Concluir e Salvar Progresso
                </button>
              )}

              {matchConfig.mode !== 'multiplayer_1v1' && (
                <button
                  onClick={onRestartMatch}
                  className="w-full py-2.5 px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Reiniciar Mapa
                </button>
              )}

              <button
                onClick={async () => {
                  if (matchConfig.mode === 'multiplayer_1v1') {
                    await engineRef.current?.forfeitMultiplayerMatch();
                  }
                  onExitToMenu();
                }}
                className="w-full py-2.5 px-4 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-200 font-medium text-sm transition-colors cursor-pointer"
              >
                {matchConfig.mode === 'multiplayer_1v1'
                  ? 'Abandonar Partida e Sair da Sala'
                  : 'Voltar ao Menu Principal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Victory / Defeat Debrief Screen */}
      {summary && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-zinc-950/88">
          <div className="w-full max-w-lg bg-zinc-900 border border-zinc-700 p-8 shadow-2xl">
            <div className="flex items-center gap-3 mb-2">
              {summary.victory ? (
                <Award className="w-8 h-8 text-amber-400" />
              ) : (
                <ShieldAlert className="w-8 h-8 text-red-500" />
              )}
              <div>
                <div
                  className={`text-xs font-display tracking-wider ${
                    summary.victory ? 'text-amber-400' : 'text-red-400'
                  }`}
                >
                  {summary.victory
                    ? summary.mode === 'battle_royale'
                      ? 'BOOYAH! ÚLTIMO SOBREVIVENTE'
                      : summary.mode === 'multiplayer_1v1'
                        ? 'VITÓRIA NO DUELO 1X1 ONLINE'
                        : 'OPERAÇÃO CONCLUÍDA'
                    : summary.mode === 'multiplayer_1v1'
                      ? 'DERROTA NO DUELO 1X1 ONLINE'
                      : 'OPERADOR ABATIDO'}
                </div>
                <h2 className="text-3xl font-display font-bold text-zinc-100">
                  {summary.multiplayerResult
                    ? `Vencedor: ${summary.multiplayerResult.winnerNickname}`
                    : summary.victory
                      ? summary.mode === 'battle_royale'
                        ? 'Vitória Royale'
                        : 'Vitória Tática'
                      : 'Missão Fracassada'}
                </h2>
              </div>
            </div>

            {summary.multiplayerResult && (
              <div className="bg-zinc-950 border border-amber-500/40 p-4 mt-4 flex items-center justify-between">
                <div>
                  <div className="text-xs text-zinc-400">
                    Placar Final 1x1 {summary.multiplayerResult.endedByForfeit ? '(Adversário saiu)' : ''}
                  </div>
                  <div className="text-2xl font-mono-tabular font-bold text-amber-400 mt-0.5">
                    Você {summary.multiplayerResult.localKills} × {summary.multiplayerResult.opponentKills}{' '}
                    {summary.multiplayerResult.opponentNickname}
                  </div>
                </div>
                <div className="text-xs font-mono-tabular text-zinc-400">
                  Meta: {summary.multiplayerResult.scoreLimit}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 my-6">
              <div className="bg-zinc-950 border border-zinc-800 p-3.5">
                <div className="text-xs text-zinc-400">Pontuação Final</div>
                <div className="text-2xl font-mono-tabular font-bold text-amber-400 mt-0.5">
                  {summary.score}
                </div>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 p-3.5">
                <div className="text-xs text-zinc-400">Eliminações / Cabeça</div>
                <div className="text-2xl font-mono-tabular font-bold text-zinc-100 mt-0.5">
                  {summary.kills} <span className="text-sm text-red-400">({summary.headshots} HS)</span>
                </div>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 p-3.5">
                <div className="text-xs text-zinc-400">Precisão</div>
                <div className="text-xl font-mono-tabular font-bold text-zinc-100 mt-0.5">
                  {summary.shotsFired > 0
                    ? `${Math.round((summary.shotsHit / summary.shotsFired) * 100)}%`
                    : '0%'}
                </div>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 p-3.5">
                <div className="text-xs text-zinc-400">Duração</div>
                <div className="text-xl font-mono-tabular font-bold text-zinc-100 mt-0.5">
                  {Math.floor(summary.durationSec / 60)}m {Math.round(summary.durationSec % 60)}s
                </div>
              </div>
            </div>

            <div className="bg-zinc-950 border border-amber-500/30 p-4 mb-6 flex items-center justify-between">
              <div>
                <div className="text-xs text-zinc-400">Recompensas Recebidas</div>
                <div className="text-lg font-mono-tabular font-bold text-amber-400 mt-0.5">
                  +CR$ {summary.creditsEarned} · +{summary.xpEarned} XP
                </div>
              </div>
            </div>

            <div className="flex gap-3">
              {summary.multiplayerResult && onReturnToFriendsRoom ? (
                <button
                  onClick={() => onReturnToFriendsRoom(summary.multiplayerResult!.roomId)}
                  className="flex-1 py-3 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold transition-colors cursor-pointer"
                >
                  Voltar para a Sala (Revanche)
                </button>
              ) : (
                <button
                  onClick={onRestartMatch}
                  className="flex-1 py-3 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold transition-colors cursor-pointer"
                >
                  Jogar Novamente
                </button>
              )}
              <button
                onClick={async () => {
                  if (summary.multiplayerResult) {
                    await leaveOnlineRoom(summary.multiplayerResult.roomId);
                  }
                  onExitToMenu();
                }}
                className="flex-1 py-3 px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-semibold transition-colors cursor-pointer"
              >
                Menu Principal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
