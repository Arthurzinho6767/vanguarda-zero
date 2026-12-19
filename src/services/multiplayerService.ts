import { RealtimeChannel } from '@supabase/supabase-js';
import { ensureSupabaseAuth, getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';
import { MapId, MultiplayerLoadoutSnapshot } from '../types/game';

export interface MultiplayerRoom {
  id: string;
  code: string;
  host_id: string;
  map_id: MapId;
  score_limit: number;
  max_players: number;
  status: 'waiting' | 'playing' | 'finished';
  winner_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MultiplayerRoomPlayer {
  id: string;
  room_id: string;
  user_id: string;
  nickname: string;
  slot: 1 | 2;
  is_host: boolean;
  is_ready: boolean;
  connected: boolean;
  kills: number;
  deaths: number;
  loadout: MultiplayerLoadoutSnapshot;
  last_seen_at: string;
  joined_at: string;
}

export interface MultiplayerMatchRecord {
  id: string;
  room_id: string;
  map_id: MapId;
  host_id: string;
  guest_id: string;
  host_kills: number;
  guest_kills: number;
  score_limit: number;
  status: 'playing' | 'finished';
  winner_id: string | null;
  started_at: string;
  ended_at: string | null;
}

export interface RemoteStatePacket {
  userId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: boolean;
  sprint: boolean;
  ads: boolean;
  firing: boolean;
  weaponId: string;
  skinId: string;
  hp: number;
  armor: number;
  alive: boolean;
  seq: number;
  ts: number;
}

export interface RemoteFirePacket {
  userId: string;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
  weaponId: string;
  silenced: boolean;
  isMelee: boolean;
  isHeavy: boolean;
  isExplosive?: boolean;
  isRocket?: boolean;
  seq: number;
}

export interface RemoteHitPacket {
  attackerId: string;
  targetId: string;
  damage: number;
  isHead: boolean;
  weaponId: string;
  hitSeq: number;
}

export interface RemoteEliminatedPacket {
  killerId: string;
  victimId: string;
  isHead: boolean;
  weaponName: string;
  hostKills: number;
  guestKills: number;
  matchFinished: boolean;
  winnerId: string | null;
}

export interface RoomSnapshot {
  room: MultiplayerRoom | null;
  players: MultiplayerRoomPlayer[];
  match: MultiplayerMatchRecord | null;
}

export interface LobbySubscriptionCallbacks {
  onSnapshot: (snapshot: RoomSnapshot) => void;
  onOnlineUserIds: (userIds: string[]) => void;
  onRoomClosed: () => void;
  onConnectionChange: (status: 'online' | 'reconnecting') => void;
}

export interface MatchRealtimeCallbacks {
  onRemoteState: (pkt: RemoteStatePacket) => void;
  onRemoteFire: (pkt: RemoteFirePacket) => void;
  onRemoteHit: (pkt: RemoteHitPacket) => void;
  onRemoteEliminated: (pkt: RemoteEliminatedPacket) => void;
  onRemoteRespawn: (userId: string) => void;
  onMatchDbUpdate: (match: MultiplayerMatchRecord) => void;
  onOpponentPresence: (online: boolean) => void;
  onConnectionStatus: (status: 'online' | 'reconnecting') => void;
}

export interface MatchRealtimeSession {
  sendState: (pkt: RemoteStatePacket) => void;
  sendFire: (pkt: RemoteFirePacket) => void;
  sendHit: (pkt: RemoteHitPacket) => void;
  sendEliminated: (pkt: RemoteEliminatedPacket) => void;
  sendRespawn: (userId: string) => void;
  dispose: () => void;
}

export function getMultiplayerBackendMode(): 'supabase' | 'built_in_ws' {
  return isSupabaseConfigured ? 'supabase' : 'built_in_ws';
}

export function formatRoomCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function normalizeMultiplayerError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Erro desconhecido');
  if (/Sala não encontrada/i.test(raw)) return 'Sala não encontrada';
  if (/Sala cheia/i.test(raw)) return 'Sala cheia';
  if (/Partida já encerrada/i.test(raw)) return 'Partida já encerrada';
  if (/Aguardando segundo jogador/i.test(raw)) return 'Aguardando o segundo jogador entrar na sala.';
  if (/Apenas o anfitrião/i.test(raw)) return 'Apenas o anfitrião pode iniciar a partida.';
  if (/não autenticado/i.test(raw)) return 'Autenticação necessária para acessar salas online.';
  return raw;
}

// ---------------------------------------------------------------------------
// Estado em memória para o backend integrado Express + WebSocket (nunca persistir token em storage)
// ---------------------------------------------------------------------------
let memToken: string | null = null;
let memUserId: string | null = null;
let authInFlight: Promise<{ userId: string; token: string }> | null = null;

export async function ensureBuiltInAuth(): Promise<{ userId: string; token: string }> {
  if (memToken && memUserId) {
    return { userId: memUserId, token: memToken };
  }
  if (authInFlight) {
    return authInFlight;
  }

  authInFlight = (async () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (memToken) {
      headers.Authorization = `Bearer ${memToken}`;
    }
    const res = await fetch('/api/mp/auth', {
      method: 'POST',
      headers,
    });
    const data = (await res.json().catch(() => ({}))) as { userId?: string; token?: string; error?: string };
    if (!res.ok || !data.userId || !data.token) {
      throw new Error(data.error || 'Falha ao autenticar no servidor multiplayer.');
    }
    memUserId = data.userId;
    memToken = data.token;
    return { userId: memUserId, token: memToken };
  })();

  try {
    return await authInFlight;
  } finally {
    authInFlight = null;
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const { token } = await ensureBuiltInAuth();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 401) {
      memToken = null;
      memUserId = null;
    }
    throw new Error(normalizeMultiplayerError(data?.error || `Erro HTTP ${res.status}`));
  }
  return data;
}

function buildWsUrl(roomId: string, token: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws-mp?roomId=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`;
}

// ---------------------------------------------------------------------------
// Supabase helper (usado automaticamente quando VITE_SUPABASE_URL + ANON_KEY estão configurados)
// ---------------------------------------------------------------------------
async function invokeRoomEdgeOrRpc<T>(
  edgeBody: Record<string, unknown>,
  rpcName: string,
  rpcParams: Record<string, unknown>
): Promise<T> {
  const supabase = getSupabaseClient();

  try {
    const { data, error } = await supabase.functions.invoke('multiplayer-room', {
      body: edgeBody,
    });
    if (!error && data) {
      if (data.error) throw new Error(String(data.error));
      return (data.room ?? data.match ?? data) as T;
    }
    if (
      error &&
      error.message &&
      /Sala não encontrada|Sala cheia|Partida já encerrada|Apenas o anfitrião|Aguardando/i.test(error.message)
    ) {
      throw new Error(error.message);
    }
  } catch (edgeErr) {
    const msg = edgeErr instanceof Error ? edgeErr.message : '';
    if (/Sala não encontrada|Sala cheia|Partida já encerrada|Apenas o anfitrião|Aguardando/i.test(msg)) {
      throw edgeErr;
    }
  }

  const { data, error } = await supabase.rpc(rpcName, rpcParams);
  if (error) {
    throw new Error(normalizeMultiplayerError(error));
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// API Unificada (Built-in Express/WS ou Supabase)
// ---------------------------------------------------------------------------
export async function fetchRoomSnapshot(roomId: string): Promise<RoomSnapshot> {
  if (!isSupabaseConfigured) {
    return apiFetch<RoomSnapshot>(`/api/mp/rooms/${encodeURIComponent(roomId)}`);
  }

  const supabase = getSupabaseClient();
  const [roomRes, playersRes, matchRes] = await Promise.all([
    supabase.from('rooms').select('*').eq('id', roomId).maybeSingle(),
    supabase.from('room_players').select('*').eq('room_id', roomId).order('slot', { ascending: true }),
    supabase.from('matches').select('*').eq('room_id', roomId).maybeSingle(),
  ]);

  if (roomRes.error) throw new Error(normalizeMultiplayerError(roomRes.error));
  if (playersRes.error) throw new Error(normalizeMultiplayerError(playersRes.error));

  return {
    room: (roomRes.data as MultiplayerRoom | null) ?? null,
    players: ((playersRes.data as MultiplayerRoomPlayer[] | null) ?? []).sort((a, b) => a.slot - b.slot),
    match: (matchRes.data as MultiplayerMatchRecord | null) ?? null,
  };
}

export async function createOnlineRoom(
  nickname: string,
  mapId: MapId,
  scoreLimit: number,
  loadout: MultiplayerLoadoutSnapshot
): Promise<{ userId: string; snapshot: RoomSnapshot }> {
  const cleanNick = nickname.trim().slice(0, 24) || 'Operador';

  if (!isSupabaseConfigured) {
    return apiFetch<{ userId: string; snapshot: RoomSnapshot }>('/api/mp/rooms', {
      method: 'POST',
      body: JSON.stringify({ nickname: cleanNick, mapId, scoreLimit, loadout }),
    });
  }

  const user = await ensureSupabaseAuth();
  const room = await invokeRoomEdgeOrRpc<MultiplayerRoom>(
    { action: 'create', nickname: cleanNick, mapId, scoreLimit, loadout },
    'create_multiplayer_room',
    { p_nickname: cleanNick, p_map_id: mapId, p_score_limit: scoreLimit, p_loadout: loadout }
  );

  const snapshot = await fetchRoomSnapshot(room.id);
  return { userId: user.id, snapshot };
}

export async function joinOnlineRoom(
  code: string,
  nickname: string,
  loadout: MultiplayerLoadoutSnapshot
): Promise<{ userId: string; snapshot: RoomSnapshot }> {
  const cleanCode = formatRoomCodeInput(code);
  if (cleanCode.length !== 6) {
    throw new Error('Sala não encontrada');
  }
  const cleanNick = nickname.trim().slice(0, 24) || 'Operador';

  if (!isSupabaseConfigured) {
    return apiFetch<{ userId: string; snapshot: RoomSnapshot }>('/api/mp/rooms/join', {
      method: 'POST',
      body: JSON.stringify({ code: cleanCode, nickname: cleanNick, loadout }),
    });
  }

  const user = await ensureSupabaseAuth();
  const room = await invokeRoomEdgeOrRpc<MultiplayerRoom>(
    { action: 'join', code: cleanCode, nickname: cleanNick, loadout },
    'join_multiplayer_room',
    { p_code: cleanCode, p_nickname: cleanNick, p_loadout: loadout }
  );

  const snapshot = await fetchRoomSnapshot(room.id);
  return { userId: user.id, snapshot };
}

export async function startOnlineMatch(roomId: string): Promise<MultiplayerMatchRecord> {
  if (!isSupabaseConfigured) {
    const res = await apiFetch<{ match: MultiplayerMatchRecord }>(
      `/api/mp/rooms/${encodeURIComponent(roomId)}/start`,
      { method: 'POST' }
    );
    return res.match;
  }

  await ensureSupabaseAuth();
  return invokeRoomEdgeOrRpc<MultiplayerMatchRecord>(
    { action: 'start', roomId },
    'start_multiplayer_match',
    { p_room_id: roomId }
  );
}

export async function recordOnlineKill(
  roomId: string,
  killerId: string,
  victimId: string
): Promise<MultiplayerMatchRecord> {
  if (!isSupabaseConfigured) {
    const res = await apiFetch<{ match: MultiplayerMatchRecord }>(
      `/api/mp/rooms/${encodeURIComponent(roomId)}/kill`,
      {
        method: 'POST',
        body: JSON.stringify({ killerId, victimId }),
      }
    );
    return res.match;
  }

  await ensureSupabaseAuth();
  return invokeRoomEdgeOrRpc<MultiplayerMatchRecord>(
    { action: 'record_kill', roomId, killerId, victimId },
    'record_multiplayer_kill',
    { p_room_id: roomId, p_killer_id: killerId, p_victim_id: victimId }
  );
}

export async function leaveOnlineRoom(roomId: string): Promise<void> {
  if (!isSupabaseConfigured) {
    try {
      await apiFetch<{ ok: boolean }>(`/api/mp/rooms/${encodeURIComponent(roomId)}/leave`, {
        method: 'POST',
      });
    } catch {
      // Silencioso caso sala já tenha sido encerrada
    }
    return;
  }

  try {
    await ensureSupabaseAuth();
    await invokeRoomEdgeOrRpc<unknown>(
      { action: 'leave', roomId },
      'leave_multiplayer_room',
      { p_room_id: roomId }
    );
  } catch {
    // Silencioso ao sair caso sala já tenha sido fechada
  }
}

export async function rematchOnlineRoom(roomId: string, mapId?: MapId): Promise<MultiplayerRoom> {
  if (!isSupabaseConfigured) {
    const res = await apiFetch<{ room: MultiplayerRoom }>(
      `/api/mp/rooms/${encodeURIComponent(roomId)}/rematch`,
      {
        method: 'POST',
        body: JSON.stringify({ mapId }),
      }
    );
    return res.room;
  }

  await ensureSupabaseAuth();
  return invokeRoomEdgeOrRpc<MultiplayerRoom>(
    { action: 'rematch', roomId, mapId },
    'rematch_multiplayer_room',
    { p_room_id: roomId, p_map_id: mapId ?? null }
  );
}

export function subscribeToLobby(
  roomId: string,
  localUserId: string,
  callbacks: LobbySubscriptionCallbacks
): () => void {
  if (!isSupabaseConfigured) {
    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let reconnectAttempt = 0;

    const cleanupTimers = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = async () => {
      if (disposed) return;
      try {
        const { token } = await ensureBuiltInAuth();
        if (disposed) return;

        const socket = new WebSocket(buildWsUrl(roomId, token));
        ws = socket;

        socket.addEventListener('open', () => {
          if (disposed) {
            socket.close(1000, 'disposed');
            return;
          }
          reconnectAttempt = 0;
          callbacks.onConnectionChange('online');

          void fetchRoomSnapshot(roomId)
            .then((snap) => {
              if (!disposed && snap.room) callbacks.onSnapshot(snap);
            })
            .catch(() => {
              // fallback silencioso; lobby_update via WS já entrega estado inicial
            });

          if (pingTimer !== null) window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'ping' }));
            }
          }, 10000);
        });

        socket.addEventListener('message', (event) => {
          if (disposed) return;
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              snapshot?: RoomSnapshot;
              onlineUserIds?: string[];
            };
            if (msg.type === 'lobby_update' && msg.snapshot) {
              callbacks.onSnapshot(msg.snapshot);
              if (Array.isArray(msg.onlineUserIds)) {
                callbacks.onOnlineUserIds(msg.onlineUserIds);
              }
            } else if (msg.type === 'room_closed') {
              disposed = true;
              cleanupTimers();
              callbacks.onRoomClosed();
            }
          } catch {
            // ignora mensagem malformada
          }
        });

        socket.addEventListener('close', (ev) => {
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (disposed) return;
          if (ev.code === 1000 && (ev.reason === 'room_closed' || ev.reason === 'left_room')) {
            disposed = true;
            callbacks.onRoomClosed();
            return;
          }
          callbacks.onConnectionChange('reconnecting');
          const delay = Math.min(5000, 500 * Math.pow(2, reconnectAttempt));
          reconnectAttempt += 1;
          retryTimer = window.setTimeout(() => {
            void connect();
          }, delay);
        });
      } catch {
        if (disposed) return;
        callbacks.onConnectionChange('reconnecting');
        const delay = Math.min(5000, 500 * Math.pow(2, reconnectAttempt));
        reconnectAttempt += 1;
        retryTimer = window.setTimeout(() => {
          void connect();
        }, delay);
      }
    };

    void connect();

    return () => {
      disposed = true;
      cleanupTimers();
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close(1000, 'unsubscribed');
        } catch {
          // ignore
        }
      }
      ws = null;
    };
  }

  const supabase = getSupabaseClient();
  let disposed = false;

  const refresh = async () => {
    if (disposed) return;
    try {
      const snap = await fetchRoomSnapshot(roomId);
      if (disposed) return;
      if (!snap.room) {
        callbacks.onRoomClosed();
        return;
      }
      callbacks.onSnapshot(snap);
    } catch {
      // Mantém última lista conhecida e tenta no próximo evento/poll
    }
  };

  const channel: RealtimeChannel = supabase
    .channel(`room-lobby:${roomId}`, {
      config: { presence: { key: localUserId } },
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          callbacks.onRoomClosed();
          return;
        }
        void refresh();
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_players', filter: `room_id=eq.${roomId}` },
      () => {
        void refresh();
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'matches', filter: `room_id=eq.${roomId}` },
      () => {
        void refresh();
      }
    )
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState();
      callbacks.onOnlineUserIds(Object.keys(state));
    })
    .on('presence', { event: 'join' }, () => {
      const state = channel.presenceState();
      callbacks.onOnlineUserIds(Object.keys(state));
    })
    .on('presence', { event: 'leave' }, () => {
      const state = channel.presenceState();
      callbacks.onOnlineUserIds(Object.keys(state));
    })
    .subscribe(async (status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        callbacks.onConnectionChange('online');
        await channel.track({ userId: localUserId, onlineAt: Date.now() });
        void refresh();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        callbacks.onConnectionChange('reconnecting');
      }
    });

  const pollId = window.setInterval(() => {
    void refresh();
  }, 4000);

  return () => {
    disposed = true;
    clearInterval(pollId);
    void channel.untrack();
    void supabase.removeChannel(channel);
  };
}

export function createMatchRealtimeSession(
  roomId: string,
  localUserId: string,
  opponentUserId: string,
  callbacks: MatchRealtimeCallbacks
): MatchRealtimeSession {
  if (!isSupabaseConfigured) {
    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let reconnectAttempt = 0;

    const cleanupTimers = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const sendWs = (type: string, payload: unknown) => {
      if (disposed || !ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type, payload }));
    };

    const connect = async () => {
      if (disposed) return;
      try {
        const { token } = await ensureBuiltInAuth();
        if (disposed) return;

        const socket = new WebSocket(buildWsUrl(roomId, token));
        ws = socket;

        socket.addEventListener('open', () => {
          if (disposed) {
            socket.close(1000, 'disposed');
            return;
          }
          reconnectAttempt = 0;
          callbacks.onConnectionStatus('online');

          void fetchRoomSnapshot(roomId)
            .then((snap) => {
              if (!disposed && snap.match) {
                callbacks.onMatchDbUpdate(snap.match);
              }
            })
            .catch(() => {
              // ignore transient sync error
            });

          if (pingTimer !== null) window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'ping' }));
            }
          }, 10000);
        });

        socket.addEventListener('message', (event) => {
          if (disposed) return;
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              payload?: Record<string, unknown>;
              match?: MultiplayerMatchRecord;
              onlineUserIds?: string[];
            };

            switch (msg.type) {
              case 'player_state':
                if (msg.payload && msg.payload.userId !== localUserId) {
                  callbacks.onRemoteState(msg.payload as unknown as RemoteStatePacket);
                }
                break;
              case 'player_fire':
                if (msg.payload && msg.payload.userId !== localUserId) {
                  callbacks.onRemoteFire(msg.payload as unknown as RemoteFirePacket);
                }
                break;
              case 'player_hit':
                if (msg.payload && msg.payload.targetId === localUserId) {
                  callbacks.onRemoteHit(msg.payload as unknown as RemoteHitPacket);
                }
                break;
              case 'player_eliminated':
                if (msg.payload) {
                  callbacks.onRemoteEliminated(msg.payload as unknown as RemoteEliminatedPacket);
                }
                break;
              case 'player_respawn':
                if (msg.payload && msg.payload.userId !== localUserId) {
                  callbacks.onRemoteRespawn(String(msg.payload.userId));
                }
                break;
              case 'match_update':
                if (msg.match) {
                  callbacks.onMatchDbUpdate(msg.match);
                }
                break;
              case 'lobby_update':
                if (Array.isArray(msg.onlineUserIds)) {
                  callbacks.onOpponentPresence(msg.onlineUserIds.includes(opponentUserId));
                }
                break;
              default:
                break;
            }
          } catch {
            // ignore malformed packet
          }
        });

        socket.addEventListener('close', (ev) => {
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (disposed) return;
          if (ev.code === 1000 && (ev.reason === 'room_closed' || ev.reason === 'left_room')) {
            return;
          }
          callbacks.onConnectionStatus('reconnecting');
          const delay = Math.min(5000, 400 * Math.pow(2, reconnectAttempt));
          reconnectAttempt += 1;
          retryTimer = window.setTimeout(() => {
            void connect();
          }, delay);
        });
      } catch {
        if (disposed) return;
        callbacks.onConnectionStatus('reconnecting');
        const delay = Math.min(5000, 400 * Math.pow(2, reconnectAttempt));
        reconnectAttempt += 1;
        retryTimer = window.setTimeout(() => {
          void connect();
        }, delay);
      }
    };

    void connect();

    const syncPollId = window.setInterval(async () => {
      if (disposed) return;
      try {
        const snap = await fetchRoomSnapshot(roomId);
        if (snap.match && !disposed) {
          callbacks.onMatchDbUpdate(snap.match);
        }
      } catch {
        // ignore transient network glitches
      }
    }, 5000);

    return {
      sendState(pkt) {
        sendWs('player_state', pkt);
      },
      sendFire(pkt) {
        sendWs('player_fire', pkt);
      },
      sendHit(pkt) {
        sendWs('player_hit', pkt);
      },
      sendEliminated(pkt) {
        sendWs('player_eliminated', pkt);
      },
      sendRespawn(userId) {
        sendWs('player_respawn', { userId });
      },
      dispose() {
        disposed = true;
        cleanupTimers();
        clearInterval(syncPollId);
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          try {
            ws.close(1000, 'match_disposed');
          } catch {
            // ignore
          }
        }
        ws = null;
      },
    };
  }

  const supabase = getSupabaseClient();
  let disposed = false;

  const channel = supabase
    .channel(`match-sync:${roomId}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: localUserId },
      },
    })
    .on('broadcast', { event: 'player_state' }, ({ payload }) => {
      if (payload && payload.userId !== localUserId) {
        callbacks.onRemoteState(payload as RemoteStatePacket);
      }
    })
    .on('broadcast', { event: 'player_fire' }, ({ payload }) => {
      if (payload && payload.userId !== localUserId) {
        callbacks.onRemoteFire(payload as RemoteFirePacket);
      }
    })
    .on('broadcast', { event: 'player_hit' }, ({ payload }) => {
      if (payload && payload.targetId === localUserId) {
        callbacks.onRemoteHit(payload as RemoteHitPacket);
      }
    })
    .on('broadcast', { event: 'player_eliminated' }, ({ payload }) => {
      if (payload) {
        callbacks.onRemoteEliminated(payload as RemoteEliminatedPacket);
      }
    })
    .on('broadcast', { event: 'player_respawn' }, ({ payload }) => {
      if (payload && payload.userId !== localUserId) {
        callbacks.onRemoteRespawn(String(payload.userId));
      }
    })
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'matches', filter: `room_id=eq.${roomId}` },
      (payload) => {
        if (payload.new) {
          callbacks.onMatchDbUpdate(payload.new as MultiplayerMatchRecord);
        }
      }
    )
    .on('presence', { event: 'sync' }, () => {
      const keys = Object.keys(channel.presenceState());
      callbacks.onOpponentPresence(keys.includes(opponentUserId));
    })
    .on('presence', { event: 'join' }, ({ key }) => {
      if (key === opponentUserId) callbacks.onOpponentPresence(true);
    })
    .on('presence', { event: 'leave' }, ({ key }) => {
      if (key === opponentUserId) callbacks.onOpponentPresence(false);
    })
    .subscribe(async (status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        callbacks.onConnectionStatus('online');
        await channel.track({ userId: localUserId, inMatch: true, ts: Date.now() });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        callbacks.onConnectionStatus('reconnecting');
      }
    });

  const syncPollId = window.setInterval(async () => {
    if (disposed) return;
    try {
      const { data } = await supabase
        .from('matches')
        .select('*')
        .eq('room_id', roomId)
        .maybeSingle();
      if (data && !disposed) {
        callbacks.onMatchDbUpdate(data as MultiplayerMatchRecord);
      }
    } catch {
      // ignore transient network glitches
    }
  }, 5000);

  return {
    sendState(pkt) {
      if (disposed) return;
      void channel.send({ type: 'broadcast', event: 'player_state', payload: pkt });
    },
    sendFire(pkt) {
      if (disposed) return;
      void channel.send({ type: 'broadcast', event: 'player_fire', payload: pkt });
    },
    sendHit(pkt) {
      if (disposed) return;
      void channel.send({ type: 'broadcast', event: 'player_hit', payload: pkt });
    },
    sendEliminated(pkt) {
      if (disposed) return;
      void channel.send({ type: 'broadcast', event: 'player_eliminated', payload: pkt });
    },
    sendRespawn(userId) {
      if (disposed) return;
      void channel.send({ type: 'broadcast', event: 'player_respawn', payload: { userId } });
    },
    dispose() {
      disposed = true;
      clearInterval(syncPollId);
      void channel.untrack();
      void supabase.removeChannel(channel);
    },
  };
}
