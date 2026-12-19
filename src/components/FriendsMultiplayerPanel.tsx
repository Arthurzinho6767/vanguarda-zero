import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  LogIn,
  LogOut,
  Play,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Users,
  Wifi,
} from 'lucide-react';
import { MAPS } from '../data/catalog';
import { getWeaponById } from '../data/weapons';
import { audioEngine } from '../engine/audio';
import {
  ensureSupabaseAuth,
  getCurrentSupabaseUser,
  isSupabaseConfigured,
  signInSupabaseWithEmail,
  signUpSupabaseWithEmail,
} from '../lib/supabase';
import {
  createOnlineRoom,
  ensureBuiltInAuth,
  fetchRoomSnapshot,
  formatRoomCodeInput,
  getMultiplayerBackendMode,
  joinOnlineRoom,
  leaveOnlineRoom,
  normalizeMultiplayerError,
  rematchOnlineRoom,
  RoomSnapshot,
  startOnlineMatch,
  subscribeToLobby,
} from '../services/multiplayerService';
import { MapId, MatchConfig, MultiplayerLoadoutSnapshot, PlayerSaveData } from '../types/game';

interface FriendsMultiplayerPanelProps {
  saveData: PlayerSaveData;
  initialRoomId?: string | null;
  onClearInitialRoom?: () => void;
  onStartMatch: (config: MatchConfig) => void;
  onNotify: (msg: string) => void;
}

const NICKNAME_KEY = 'vanguarda_zero_mp_nick';
const ACTIVE_ROOM_KEY = 'vanguarda_zero_mp_active_room';

export function FriendsMultiplayerPanel({
  saveData,
  initialRoomId,
  onClearInitialRoom,
  onStartMatch,
  onNotify,
}: FriendsMultiplayerPanelProps) {
  const [nickname, setNickname] = useState<string>(() => {
    try {
      return localStorage.getItem(NICKNAME_KEY) || 'Operador';
    } catch {
      return 'Operador';
    }
  });
  const [selectedMap, setSelectedMap] = useState<MapId>('floresta');
  const [scoreLimit, setScoreLimit] = useState<number>(5);
  const [joinCode, setJoinCode] = useState<string>('');
  const [modeView, setModeView] = useState<'choice' | 'create' | 'join'>('choice');

  const [userId, setUserId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [connStatus, setConnStatus] = useState<'online' | 'reconnecting'>('online');
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  // Fallback opcional de Login por E-mail caso Anonymous Sign-Ins esteja desligado no Supabase do usuário
  const [needsEmailAuth, setNeedsEmailAuth] = useState<boolean>(false);
  const [authEmail, setAuthEmail] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');
  const [authSignupMode, setAuthSignupMode] = useState<boolean>(false);

  const launchedMatchIdRef = useRef<string | null>(null);
  const onStartMatchRef = useRef(onStartMatch);
  onStartMatchRef.current = onStartMatch;

  const myLoadout: MultiplayerLoadoutSnapshot = useMemo(() => {
    const primaryId = saveData.equippedSlots.primary || 'ar15_vanguarda';
    return {
      customization: saveData.customization,
      weaponId: primaryId,
      skinId: saveData.weaponConfigs[primaryId]?.skinId || 'skin_padrao',
    };
  }, [saveData.customization, saveData.equippedSlots.primary, saveData.weaponConfigs]);

  useEffect(() => {
    try {
      localStorage.setItem(NICKNAME_KEY, nickname);
    } catch {
      // ignore
    }
  }, [nickname]);

  // Autenticação e reconexão automática em sala ativa caso o jogador volte ou recarregue
  useEffect(() => {
    let active = true;

    (async () => {
      try {
        let authedUserId: string;
        if (isSupabaseConfigured) {
          const existing = await getCurrentSupabaseUser();
          const authed = existing ?? (await ensureSupabaseAuth());
          authedUserId = authed.id;
        } else {
          const authed = await ensureBuiltInAuth();
          authedUserId = authed.userId;
        }

        if (!active) return;
        setUserId(authedUserId);

        const targetRoomId =
          initialRoomId ||
          (() => {
            try {
              return sessionStorage.getItem(ACTIVE_ROOM_KEY);
            } catch {
              return null;
            }
          })();

        if (targetRoomId) {
          const snap = await fetchRoomSnapshot(targetRoomId);
          if (!active) return;
          if (snap.room && snap.players.some((p) => p.user_id === authedUserId)) {
            setSnapshot(snap);
            if (initialRoomId && snap.room.status === 'finished' && snap.room.host_id === authedUserId) {
              // Anfitrião retornou para revanche — limpa estado automaticamente
              await rematchOnlineRoom(snap.room.id);
              const refreshed = await fetchRoomSnapshot(snap.room.id);
              if (active) setSnapshot(refreshed);
            }
          } else {
            try {
              sessionStorage.removeItem(ACTIVE_ROOM_KEY);
            } catch {
              // ignore
            }
          }
          onClearInitialRoom?.();
        }
      } catch (err) {
        if (!active) return;
        const msg = normalizeMultiplayerError(err);
        if (isSupabaseConfigured && /anônimo|Anonymous/i.test(msg)) {
          setNeedsEmailAuth(true);
        }
        setErrorMsg(msg);
      }
    })();

    return () => {
      active = false;
    };
  }, [initialRoomId, onClearInitialRoom]);

  // Inscrição Realtime na sala ativa
  const activeRoomId = snapshot?.room?.id ?? null;
  useEffect(() => {
    if (!activeRoomId || !userId) return;

    try {
      sessionStorage.setItem(ACTIVE_ROOM_KEY, activeRoomId);
    } catch {
      // ignore
    }

    const unsubscribe = subscribeToLobby(activeRoomId, userId, {
      onSnapshot: (nextSnap) => {
        setSnapshot(nextSnap);
      },
      onOnlineUserIds: (ids) => {
        setOnlineUserIds(ids);
      },
      onRoomClosed: () => {
        setSnapshot(null);
        launchedMatchIdRef.current = null;
        try {
          sessionStorage.removeItem(ACTIVE_ROOM_KEY);
        } catch {
          // ignore
        }
        onNotify('A sala foi encerrada.');
      },
      onConnectionChange: (st) => {
        setConnStatus(st);
      },
    });

    return () => {
      unsubscribe();
    };
  }, [activeRoomId, userId, onNotify]);

  // Disparo simultâneo quando o anfitrião inicia a partida no banco
  useEffect(() => {
    const room = snapshot?.room;
    const match = snapshot?.match;
    if (!room || !match || !userId) return;
    if (room.status !== 'playing' || match.status !== 'playing') return;
    if (snapshot.players.length < 2) return;
    if (launchedMatchIdRef.current === `${match.id}:${match.started_at}`) return;

    const me = snapshot.players.find((p) => p.user_id === userId);
    const opponent = snapshot.players.find((p) => p.user_id !== userId);
    if (!me || !opponent) return;

    launchedMatchIdRef.current = `${match.id}:${match.started_at}`;
    audioEngine.playUiClick();

    onStartMatchRef.current({
      mode: 'multiplayer_1v1',
      mapId: room.map_id,
      difficulty: 'soldado',
      multiplayer: {
        roomId: room.id,
        roomCode: room.code,
        matchId: match.id,
        localUserId: userId,
        localSlot: me.slot,
        localNickname: me.nickname,
        opponentUserId: opponent.user_id,
        opponentNickname: opponent.nickname,
        opponentLoadout: opponent.loadout,
        scoreLimit: match.score_limit,
        initialHostKills: match.host_kills,
        initialGuestKills: match.guest_kills,
      },
    });
  }, [snapshot, userId]);

  const handleEmailAuth = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const user = authSignupMode
        ? await signUpSupabaseWithEmail(authEmail.trim(), authPassword)
        : await signInSupabaseWithEmail(authEmail.trim(), authPassword);
      setUserId(user.id);
      setNeedsEmailAuth(false);
      onNotify('Autenticado no Supabase!');
    } catch (err) {
      setErrorMsg(normalizeMultiplayerError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRoom = async () => {
    audioEngine.playUiClick();
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await createOnlineRoom(nickname, selectedMap, scoreLimit, myLoadout);
      launchedMatchIdRef.current = null;
      setUserId(res.userId);
      setSnapshot(res.snapshot);
      onNotify(`Sala ${res.snapshot.room?.code} criada!`);
    } catch (err) {
      const msg = normalizeMultiplayerError(err);
      if (/anônimo|Anonymous/i.test(msg)) setNeedsEmailAuth(true);
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = async () => {
    audioEngine.playUiClick();
    setErrorMsg(null);
    const clean = formatRoomCodeInput(joinCode);
    if (clean.length !== 6) {
      setErrorMsg('Sala não encontrada');
      return;
    }
    setBusy(true);
    try {
      const res = await joinOnlineRoom(clean, nickname, myLoadout);
      launchedMatchIdRef.current = null;
      setUserId(res.userId);
      setSnapshot(res.snapshot);
      onNotify(`Conectado à sala ${clean}!`);
    } catch (err) {
      const msg = normalizeMultiplayerError(err);
      if (/anônimo|Anonymous/i.test(msg)) setNeedsEmailAuth(true);
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleStartMatch = async () => {
    if (!snapshot?.room) return;
    audioEngine.playUiClick();
    setErrorMsg(null);
    setBusy(true);
    try {
      await startOnlineMatch(snapshot.room.id);
      const refreshed = await fetchRoomSnapshot(snapshot.room.id);
      setSnapshot(refreshed);
    } catch (err) {
      setErrorMsg(normalizeMultiplayerError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRematch = async () => {
    if (!snapshot?.room) return;
    audioEngine.playUiClick();
    setErrorMsg(null);
    setBusy(true);
    try {
      await rematchOnlineRoom(snapshot.room.id);
      const refreshed = await fetchRoomSnapshot(snapshot.room.id);
      setSnapshot(refreshed);
    } catch (err) {
      setErrorMsg(normalizeMultiplayerError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveRoom = async () => {
    audioEngine.playUiClick();
    const roomId = snapshot?.room?.id;
    setSnapshot(null);
    launchedMatchIdRef.current = null;
    setModeView('choice');
    try {
      sessionStorage.removeItem(ACTIVE_ROOM_KEY);
    } catch {
      // ignore
    }
    if (roomId) {
      await leaveOnlineRoom(roomId);
    }
  };

  const handleCopyCode = async (code: string) => {
    audioEngine.playUiClick();
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onNotify('Código copiado!');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify(`Código da sala: ${code}`);
    }
  };

  const backendMode = getMultiplayerBackendMode();

  // SALA CONECTADA (ANFITRIÃO OU CONVIDADO)
  if (snapshot?.room) {
    const room = snapshot.room;
    const isHost = room.host_id === userId;
    const players = snapshot.players;
    const hasTwoPlayers = players.length >= 2;
    const mapMeta = MAPS.find((m) => m.id === room.map_id);

    return (
      <div className="w-full max-w-4xl p-5 sm:p-8 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <div className="text-xs font-display tracking-wider text-amber-400">
              SALA PRIVADA 1X1 ONLINE
            </div>
            <h1 className="text-2xl sm:text-3xl font-display font-bold text-zinc-100 mt-0.5">
              {mapMeta?.name ?? room.map_id} · Meta {room.score_limit} Abates
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 border text-xs font-display font-bold ${
                connStatus === 'online'
                  ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                  : 'bg-amber-950/70 border-amber-600/60 text-amber-300'
              }`}
            >
              <Wifi className="w-3.5 h-3.5" />
              {connStatus === 'online' ? 'ONLINE' : 'RECONECTANDO...'}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 border text-xs font-display font-bold ${
                hasTwoPlayers
                  ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-300'
              }`}
            >
              {hasTwoPlayers
                ? room.status === 'finished'
                  ? 'PARTIDA ENCERRADA'
                  : '2/2 JOGADORES PRONTOS'
                : 'AGUARDANDO JOGADOR'}
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="mb-4 p-3 bg-red-950/80 border border-red-600 text-sm text-red-200">
            {errorMsg}
          </div>
        )}

        {/* CÓDIGO DA SALA + BOTÃO COPIAR */}
        <div className="bg-zinc-900/95 border border-amber-500/50 p-5 sm:p-6 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-zinc-400">
              COMPARTILHE ESTE CÓDIGO COM SEU AMIGO
            </div>
            <div className="text-4xl sm:text-5xl font-mono-tabular font-bold tracking-[0.28em] text-amber-400 mt-1 select-all">
              {room.code}
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleCopyCode(room.code)}
            className="px-5 py-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'CÓDIGO COPIADO!' : 'COPIAR CÓDIGO'}
          </button>
        </div>

        {/* LISTA DE JOGADORES CONECTADOS */}
        <div className="bg-zinc-900/95 border border-zinc-800 p-5 mb-6">
          <div className="flex items-center justify-between mb-3">
            <div className="text-xs font-display font-bold tracking-wider text-zinc-300 flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-400" />
              JOGADORES CONECTADOS ({players.length}/2)
            </div>
            <div className="text-xs text-zinc-500">Atualização automática em tempo real</div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[1, 2].map((slotNum) => {
              const player = players.find((p) => p.slot === slotNum);
              if (!player) {
                return (
                  <div
                    key={slotNum}
                    className="bg-zinc-950/70 border border-dashed border-zinc-700 p-4 flex items-center justify-between"
                  >
                    <div>
                      <div className="text-xs text-zinc-500 font-semibold">SLOT {slotNum}</div>
                      <div className="text-sm font-medium text-zinc-400 mt-1">
                        AGUARDANDO JOGADOR...
                      </div>
                    </div>
                    <span className="w-2.5 h-2.5 rounded-full bg-zinc-700 animate-pulse" />
                  </div>
                );
              }

              const isOnlineNow =
                onlineUserIds.length === 0 ? player.connected : onlineUserIds.includes(player.user_id);
              const isMe = player.user_id === userId;
              const equippedWeaponName = player.loadout?.weaponId
                ? getWeaponById(player.loadout.weaponId).name
                : 'AR-15 Vanguarda';

              return (
                <div
                  key={player.id}
                  className={`bg-zinc-950 border p-4 flex items-center justify-between ${
                    isMe ? 'border-amber-500/60' : 'border-zinc-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-base font-display font-bold text-zinc-100">
                        {player.nickname}
                      </span>
                      {isMe && (
                        <span className="text-[10px] px-1.5 py-0.5 bg-zinc-800 text-zinc-300 font-semibold">
                          VOCÊ
                        </span>
                      )}
                      {player.is_host && (
                        <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 bg-amber-500/20 border border-amber-500/50 text-amber-300 font-bold">
                          <Crown className="w-3 h-3" />
                          ANFITRIÃO
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-400 mt-1">Arma: {equippedWeaponName}</div>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        isOnlineNow ? 'bg-emerald-400' : 'bg-amber-500'
                      }`}
                    />
                    <span className={isOnlineNow ? 'text-emerald-400' : 'text-amber-400'}>
                      {isOnlineNow ? 'ONLINE' : 'CONECTANDO'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* BOTÕES DA SALA */}
        <div className="flex flex-col sm:flex-row gap-3">
          {isHost && room.status === 'finished' ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleRematch}
              className="flex-1 py-3.5 px-6 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-display font-bold text-base inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-5 h-5" />
              PREPARAR REVANCHE
            </button>
          ) : isHost ? (
            <button
              type="button"
              disabled={busy || !hasTwoPlayers}
              onClick={handleStartMatch}
              className="flex-1 py-3.5 px-6 bg-amber-500 hover:bg-amber-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-display font-bold text-base inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-5 h-5" />
              {hasTwoPlayers ? 'INICIAR PARTIDA 1X1' : 'AGUARDANDO JOGADOR ENTRAR...'}
            </button>
          ) : (
            <div className="flex-1 py-3.5 px-6 bg-zinc-900 border border-zinc-700 text-zinc-300 font-display font-semibold text-sm flex items-center justify-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-400" />
              {room.status === 'finished'
                ? 'Aguardando o anfitrião preparar revanche...'
                : 'Aguardando o anfitrião iniciar a partida...'}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleLeaveRoom}
            className="py-3.5 px-6 bg-zinc-950 hover:bg-red-950/60 border border-zinc-700 hover:border-red-700 text-zinc-300 hover:text-red-200 font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            SAIR DA SALA
          </button>
        </div>
      </div>
    );
  }

  // TELA INICIAL: CRIAR SALA OU ENTRAR EM UMA SALA
  return (
    <div className="w-full max-w-4xl p-5 sm:p-8 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <h1 className="text-2xl sm:text-3xl font-display font-bold text-zinc-100">
          Jogar com Amigos — 1x1 Online
        </h1>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-950/70 border border-emerald-600/60 text-xs font-display font-bold text-emerald-300">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          {backendMode === 'supabase' ? 'ONLINE · SUPABASE' : 'ONLINE · TEMPO REAL'}
        </span>
      </div>
      <p className="text-sm text-zinc-400 mb-6">
        Crie uma sala exclusiva com código de 6 caracteres ou entre na sala do seu amigo pela internet — funciona em celulares Android e computadores, mesmo em redes Wi-Fi diferentes.
      </p>

      {errorMsg && (
        <div className="mb-4 p-3.5 bg-red-950/80 border border-red-600 text-sm text-red-200 font-medium">
          {errorMsg}
        </div>
      )}

      {needsEmailAuth && (
        <div className="mb-5 bg-zinc-900 border border-amber-500/60 p-5 space-y-3">
          <div className="text-sm font-display font-bold text-amber-400">
            Autenticação Supabase por E-mail
          </div>
          <p className="text-xs text-zinc-300">
            O login anônimo está desativado no seu projeto Supabase. Entre com e-mail e senha (ou ative Anonymous Sign-Ins no painel do Supabase).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="seu@email.com"
              className="px-3.5 py-2.5 bg-zinc-950 border border-zinc-700 text-sm text-zinc-100"
            />
            <input
              type="password"
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Senha (mín. 6 caracteres)"
              className="px-3.5 py-2.5 bg-zinc-950 border border-zinc-700 text-sm text-zinc-100"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleEmailAuth}
              className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-sm cursor-pointer"
            >
              {authSignupMode ? 'Criar Conta' : 'Entrar'}
            </button>
            <button
              type="button"
              onClick={() => setAuthSignupMode((v) => !v)}
              className="text-xs text-zinc-400 hover:text-zinc-200 underline cursor-pointer"
            >
              {authSignupMode ? 'Já tenho conta' : 'Criar nova conta'}
            </button>
          </div>
        </div>
      )}

      {/* APELIDO DO OPERADOR */}
      <div className="bg-zinc-900/95 border border-zinc-800 p-4 mb-5">
        <label className="block text-xs font-semibold text-zinc-400 mb-1.5">
          Seu Apelido na Sala
        </label>
        <input
          type="text"
          maxLength={24}
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          placeholder="Ex: Operador_BR"
          className="w-full sm:w-80 px-3.5 py-2.5 bg-zinc-950 border border-zinc-700 focus:border-amber-500 outline-none text-sm font-semibold text-zinc-100"
        />
      </div>

      {/* DUAS OPÇÕES PRINCIPAIS: CRIAR SALA / ENTRAR EM UMA SALA */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
        <button
          type="button"
          onClick={() => {
            audioEngine.playUiClick();
            setErrorMsg(null);
            setModeView('create');
          }}
          className={`p-5 text-left border transition-colors cursor-pointer ${
            modeView === 'create'
              ? 'bg-amber-500/15 border-amber-500'
              : 'bg-zinc-900/95 border-zinc-800 hover:border-zinc-600'
          }`}
        >
          <div className="flex items-center gap-2.5 text-amber-400 font-display font-bold text-lg">
            <PlusCircle className="w-5 h-5" />
            CRIAR SALA
          </div>
          <div className="text-xs text-zinc-400 mt-1.5">
            Gere um código exclusivo de 6 caracteres, escolha o mapa e convide seu amigo para um 1x1.
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            audioEngine.playUiClick();
            setErrorMsg(null);
            setModeView('join');
          }}
          className={`p-5 text-left border transition-colors cursor-pointer ${
            modeView === 'join'
              ? 'bg-amber-500/15 border-amber-500'
              : 'bg-zinc-900/95 border-zinc-800 hover:border-zinc-600'
          }`}
        >
          <div className="flex items-center gap-2.5 text-emerald-400 font-display font-bold text-lg">
            <LogIn className="w-5 h-5" />
            ENTRAR EM UMA SALA
          </div>
          <div className="text-xs text-zinc-400 mt-1.5">
            Digite o código de 6 caracteres enviado pelo anfitrião para conectar na sala online.
          </div>
        </button>
      </div>

      {/* PAINEL CRIAR SALA */}
      {modeView === 'create' && (
        <div className="bg-zinc-900/95 border border-zinc-800 p-5 space-y-5">
          <div>
            <div className="text-xs font-semibold text-zinc-400 mb-2">Selecione o Mapa 3D do Duelo</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {MAPS.map((mp) => (
                <button
                  key={mp.id}
                  type="button"
                  onClick={() => setSelectedMap(mp.id)}
                  className={`p-3 text-left border transition-colors cursor-pointer ${
                    selectedMap === mp.id
                      ? 'bg-zinc-800 border-amber-500 text-zinc-100'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <div className="font-display font-bold text-sm">{mp.name}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{mp.location}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold text-zinc-400 mb-2">Meta de Abates para Vencer (1x1)</div>
            <div className="grid grid-cols-3 gap-2.5 max-w-md">
              {[3, 5, 10].map((goal) => (
                <button
                  key={goal}
                  type="button"
                  onClick={() => setScoreLimit(goal)}
                  className={`py-2.5 px-3 border font-display font-bold text-sm cursor-pointer ${
                    scoreLimit === goal
                      ? 'bg-amber-500 text-zinc-950 border-amber-400'
                      : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                  }`}
                >
                  {goal} Abates
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleCreateRoom}
            className="px-7 py-3.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-display font-bold text-base inline-flex items-center gap-2 cursor-pointer"
          >
            <PlusCircle className="w-5 h-5" />
            {busy ? 'Criando Sala...' : 'CRIAR SALA ONLINE'}
          </button>
        </div>
      )}

      {/* PAINEL ENTRAR NA SALA */}
      {modeView === 'join' && (
        <div className="bg-zinc-900/95 border border-zinc-800 p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-400 mb-2">
              Código da Sala (6 caracteres)
            </label>
            <input
              type="text"
              maxLength={6}
              value={joinCode}
              onChange={(e) => setJoinCode(formatRoomCodeInput(e.target.value))}
              placeholder="EX: K7M9P2"
              className="w-full sm:w-72 px-4 py-3 bg-zinc-950 border border-zinc-700 focus:border-amber-500 outline-none font-mono-tabular text-2xl font-bold tracking-[0.25em] text-amber-400 uppercase"
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleJoinRoom}
            className="px-7 py-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-display font-bold text-base inline-flex items-center gap-2 cursor-pointer"
          >
            <LogIn className="w-5 h-5" />
            {busy ? 'Conectando...' : 'ENTRAR'}
          </button>
        </div>
      )}
    </div>
  );
}
