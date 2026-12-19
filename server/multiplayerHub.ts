import crypto from 'node:crypto';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Express, NextFunction, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

export interface ServerRoom {
  id: string;
  code: string;
  host_id: string;
  map_id: string;
  score_limit: number;
  max_players: number;
  status: 'waiting' | 'playing' | 'finished';
  winner_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServerRoomPlayer {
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
  loadout: Record<string, unknown>;
  last_seen_at: string;
  joined_at: string;
}

export interface ServerMatch {
  id: string;
  room_id: string;
  map_id: string;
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

interface RoomAggregate {
  room: ServerRoom;
  players: Map<string, ServerRoomPlayer>;
  match: ServerMatch | null;
  sockets: Map<string, Set<WebSocket>>;
}

interface AuthedRequest extends Request {
  mpUserId?: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createTokenSigner(secret: string) {
  const sign = (userId: string): string => {
    const payload = Buffer.from(JSON.stringify({ uid: userId, iat: Date.now() }), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  };

  const verify = (token: string | undefined | null): string | null => {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid?: string };
      return typeof parsed.uid === 'string' && parsed.uid.length > 0 ? parsed.uid : null;
    } catch {
      return null;
    }
  };

  return { sign, verify };
}

export function attachMultiplayerHub(app: Express, httpServer: HttpServer) {
  const secret = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
  const { sign, verify } = createTokenSigner(secret);

  const roomsById = new Map<string, RoomAggregate>();
  const roomIdByCode = new Map<string, string>();

  const generateCode = (): string => {
    for (let attempt = 0; attempt < 500; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
      }
      if (!roomIdByCode.has(code)) return code;
    }
    throw new Error('Não foi possível gerar código de sala.');
  };

  const serializeSnapshot = (agg: RoomAggregate) => ({
    room: agg.room,
    players: Array.from(agg.players.values()).sort((a, b) => a.slot - b.slot),
    match: agg.match,
  });

  const getOnlineIds = (agg: RoomAggregate): string[] => {
    const ids: string[] = [];
    for (const [uid, set] of agg.sockets.entries()) {
      if (set.size > 0) ids.push(uid);
    }
    return ids;
  };

  const sendJson = (ws: WebSocket, msg: unknown) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };

  const broadcastAll = (agg: RoomAggregate, msg: unknown, excludeUserId?: string) => {
    const raw = JSON.stringify(msg);
    for (const [uid, set] of agg.sockets.entries()) {
      if (excludeUserId && uid === excludeUserId) continue;
      for (const ws of set) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(raw);
        }
      }
    }
  };

  const broadcastLobbyUpdate = (agg: RoomAggregate) => {
    broadcastAll(agg, {
      type: 'lobby_update',
      snapshot: serializeSnapshot(agg),
      onlineUserIds: getOnlineIds(agg),
    });
  };

  const deleteRoom = (agg: RoomAggregate) => {
    broadcastAll(agg, { type: 'room_closed', roomId: agg.room.id });
    for (const set of agg.sockets.values()) {
      for (const ws of set) {
        try {
          ws.close(1000, 'room_closed');
        } catch {
          // ignore
        }
      }
    }
    agg.sockets.clear();
    roomIdByCode.delete(agg.room.code);
    roomsById.delete(agg.room.id);
  };

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
    const uid = verify(token);
    if (!uid) {
      res.status(401).json({ error: 'Jogador não autenticado.' });
      return;
    }
    req.mpUserId = uid;
    next();
  };

  // Limpeza periódica de salas expiradas (> 2 horas sem atualização)
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const agg of Array.from(roomsById.values())) {
      const updatedMs = Date.parse(agg.room.updated_at);
      if (Number.isFinite(updatedMs) && updatedMs < cutoff && getOnlineIds(agg).length === 0) {
        deleteRoom(agg);
      }
    }
  }, 5 * 60 * 1000);
  cleanupTimer.unref?.();

  // 1. Autenticação do jogador (emite/valida JWT HMAC)
  app.post('/api/mp/auth', (req: Request, res: Response) => {
    const header = req.headers.authorization;
    const existingToken = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
    const existingUid = verify(existingToken);
    if (existingUid && existingToken) {
      res.json({ userId: existingUid, token: existingToken });
      return;
    }
    const userId = crypto.randomUUID();
    const token = sign(userId);
    res.json({ userId, token });
  });

  // 2. Criar sala online (código único 6 caracteres)
  app.post('/api/mp/rooms', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const body = (req.body ?? {}) as {
      nickname?: string;
      mapId?: string;
      scoreLimit?: number;
      loadout?: Record<string, unknown>;
    };

    const nickname = String(body.nickname || 'Operador').trim().slice(0, 24) || 'Operador';
    const mapId = String(body.mapId || 'floresta').trim() || 'floresta';
    const scoreLimit = Math.max(1, Math.min(20, Math.round(Number(body.scoreLimit) || 5)));
    const loadout = body.loadout && typeof body.loadout === 'object' ? body.loadout : {};

    // Remove sala anterior em espera criada por este usuário
    for (const existing of Array.from(roomsById.values())) {
      if (existing.room.host_id === uid && existing.room.status === 'waiting') {
        deleteRoom(existing);
      }
    }

    const now = new Date().toISOString();
    const roomId = crypto.randomUUID();
    const code = generateCode();

    const room: ServerRoom = {
      id: roomId,
      code,
      host_id: uid,
      map_id: mapId,
      score_limit: scoreLimit,
      max_players: 2,
      status: 'waiting',
      winner_id: null,
      created_at: now,
      updated_at: now,
    };

    const hostPlayer: ServerRoomPlayer = {
      id: crypto.randomUUID(),
      room_id: roomId,
      user_id: uid,
      nickname,
      slot: 1,
      is_host: true,
      is_ready: true,
      connected: true,
      kills: 0,
      deaths: 0,
      loadout,
      last_seen_at: now,
      joined_at: now,
    };

    const agg: RoomAggregate = {
      room,
      players: new Map([[uid, hostPlayer]]),
      match: null,
      sockets: new Map(),
    };

    roomsById.set(roomId, agg);
    roomIdByCode.set(code, roomId);

    res.json({ userId: uid, snapshot: serializeSnapshot(agg) });
  });

  // 3. Entrar em sala pelo código de 6 caracteres
  app.post('/api/mp/rooms/join', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const body = (req.body ?? {}) as {
      code?: string;
      nickname?: string;
      loadout?: Record<string, unknown>;
    };

    const cleanCode = String(body.code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
    if (cleanCode.length !== 6) {
      res.status(404).json({ error: 'Sala não encontrada' });
      return;
    }

    const roomId = roomIdByCode.get(cleanCode);
    const agg = roomId ? roomsById.get(roomId) : undefined;
    if (!agg) {
      res.status(404).json({ error: 'Sala não encontrada' });
      return;
    }

    const nickname = String(body.nickname || 'Operador').trim().slice(0, 24) || 'Operador';
    const loadout = body.loadout && typeof body.loadout === 'object' ? body.loadout : {};
    const now = new Date().toISOString();

    const existing = agg.players.get(uid);
    if (existing) {
      existing.nickname = nickname;
      existing.loadout = loadout;
      existing.connected = true;
      existing.last_seen_at = now;
      agg.room.updated_at = now;
      broadcastLobbyUpdate(agg);
      res.json({ userId: uid, snapshot: serializeSnapshot(agg) });
      return;
    }

    if (agg.room.status === 'finished') {
      res.status(400).json({ error: 'Partida já encerrada' });
      return;
    }

    if (agg.players.size >= agg.room.max_players || agg.room.status !== 'waiting') {
      res.status(409).json({ error: 'Sala cheia' });
      return;
    }

    const hasSlot1 = Array.from(agg.players.values()).some((p) => p.slot === 1);
    const guestPlayer: ServerRoomPlayer = {
      id: crypto.randomUUID(),
      room_id: agg.room.id,
      user_id: uid,
      nickname,
      slot: hasSlot1 ? 2 : 1,
      is_host: false,
      is_ready: true,
      connected: true,
      kills: 0,
      deaths: 0,
      loadout,
      last_seen_at: now,
      joined_at: now,
    };

    agg.players.set(uid, guestPlayer);
    agg.room.updated_at = now;
    broadcastLobbyUpdate(agg);

    res.json({ userId: uid, snapshot: serializeSnapshot(agg) });
  });

  // 4. Obter estado atual da sala (apenas membros autorizados)
  app.get('/api/mp/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const agg = roomsById.get(String(req.params.roomId));
    if (!agg) {
      res.status(404).json({ error: 'Sala não encontrada' });
      return;
    }
    if (!agg.players.has(uid)) {
      res.status(403).json({ error: 'Acesso negado à sala.' });
      return;
    }
    res.json(serializeSnapshot(agg));
  });

  // 5. Anfitrião inicia a partida 1x1
  app.post('/api/mp/rooms/:roomId/start', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const agg = roomsById.get(String(req.params.roomId));
    if (!agg) {
      res.status(404).json({ error: 'Sala não encontrada' });
      return;
    }
    if (agg.room.host_id !== uid) {
      res.status(403).json({ error: 'Apenas o anfitrião pode iniciar a partida' });
      return;
    }
    if (agg.players.size < 2) {
      res.status(400).json({ error: 'Aguardando segundo jogador entrar na sala' });
      return;
    }

    const playersList = Array.from(agg.players.values()).sort((a, b) => a.slot - b.slot);
    const guest = playersList.find((p) => p.user_id !== agg.room.host_id);
    if (!guest) {
      res.status(400).json({ error: 'Aguardando segundo jogador entrar na sala' });
      return;
    }

    const now = new Date().toISOString();
    for (const p of playersList) {
      p.kills = 0;
      p.deaths = 0;
      p.connected = true;
      p.last_seen_at = now;
    }

    agg.room.status = 'playing';
    agg.room.winner_id = null;
    agg.room.updated_at = now;

    agg.match = {
      id: crypto.randomUUID(),
      room_id: agg.room.id,
      map_id: agg.room.map_id,
      host_id: agg.room.host_id,
      guest_id: guest.user_id,
      host_kills: 0,
      guest_kills: 0,
      score_limit: agg.room.score_limit,
      status: 'playing',
      winner_id: null,
      started_at: now,
      ended_at: null,
    };

    broadcastLobbyUpdate(agg);
    broadcastAll(agg, { type: 'match_update', match: agg.match });
    res.json({ match: agg.match });
  });

  // 6. Registrar abate validado pela vítima
  app.post('/api/mp/rooms/:roomId/kill', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const agg = roomsById.get(String(req.params.roomId));
    if (!agg || !agg.match) {
      res.status(404).json({ error: 'Partida não encontrada' });
      return;
    }
    if (!agg.players.has(uid)) {
      res.status(403).json({ error: 'Acesso negado à partida' });
      return;
    }

    const { killerId, victimId } = (req.body ?? {}) as { killerId?: string; victimId?: string };
    if (agg.match.status === 'finished') {
      res.json({ match: agg.match });
      return;
    }
    if (victimId !== uid || !killerId || killerId === victimId) {
      res.status(400).json({ error: 'Registro de eliminação inválido' });
      return;
    }
    if (killerId !== agg.match.host_id && killerId !== agg.match.guest_id) {
      res.status(400).json({ error: 'Abatedor inválido' });
      return;
    }

    if (killerId === agg.match.host_id) {
      agg.match.host_kills += 1;
    } else {
      agg.match.guest_kills += 1;
    }

    const killer = agg.players.get(killerId);
    const victim = agg.players.get(victimId);
    if (killer) killer.kills += 1;
    if (victim) victim.deaths += 1;

    if (agg.match.host_kills >= agg.match.score_limit) {
      agg.match.winner_id = agg.match.host_id;
    } else if (agg.match.guest_kills >= agg.match.score_limit) {
      agg.match.winner_id = agg.match.guest_id;
    }

    const now = new Date().toISOString();
    if (agg.match.winner_id) {
      agg.match.status = 'finished';
      agg.match.ended_at = now;
      agg.room.status = 'finished';
      agg.room.winner_id = agg.match.winner_id;
    }
    agg.room.updated_at = now;

    broadcastAll(agg, { type: 'match_update', match: agg.match });
    broadcastLobbyUpdate(agg);
    res.json({ match: agg.match });
  });

  // 7. Revanche na mesma sala (apenas anfitrião)
  app.post('/api/mp/rooms/:roomId/rematch', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const agg = roomsById.get(String(req.params.roomId));
    if (!agg) {
      res.status(404).json({ error: 'Sala não encontrada' });
      return;
    }
    if (agg.room.host_id !== uid) {
      res.status(403).json({ error: 'Apenas o anfitrião pode preparar a revanche' });
      return;
    }
    const body = (req.body ?? {}) as { mapId?: string };
    const now = new Date().toISOString();
    for (const p of agg.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.is_ready = true;
      p.last_seen_at = now;
    }
    agg.room.status = 'waiting';
    agg.room.winner_id = null;
    if (body.mapId && typeof body.mapId === 'string') {
      agg.room.map_id = body.mapId.trim() || agg.room.map_id;
    }
    agg.room.updated_at = now;
    agg.match = null;

    broadcastLobbyUpdate(agg);
    res.json({ room: agg.room });
  });

  // 8. Sair da sala (com W.O. caso saia durante partida ativa)
  app.post('/api/mp/rooms/:roomId/leave', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.mpUserId!;
    const agg = roomsById.get(String(req.params.roomId));
    if (!agg || !agg.players.has(uid)) {
      res.json({ ok: true });
      return;
    }

    const other = Array.from(agg.players.values()).find((p) => p.user_id !== uid);
    const now = new Date().toISOString();

    if (agg.room.status === 'playing' && agg.match && other) {
      agg.match.status = 'finished';
      agg.match.winner_id = other.user_id;
      agg.match.ended_at = now;
      agg.room.status = 'finished';
      agg.room.winner_id = other.user_id;
      agg.room.updated_at = now;
      broadcastAll(agg, { type: 'match_update', match: agg.match }, uid);
    }

    agg.players.delete(uid);
    const userSockets = agg.sockets.get(uid);
    if (userSockets) {
      for (const ws of userSockets) {
        try {
          ws.close(1000, 'left_room');
        } catch {
          // ignore
        }
      }
      agg.sockets.delete(uid);
    }

    if ((agg.room.host_id === uid && agg.room.status === 'waiting') || agg.players.size === 0) {
      deleteRoom(agg);
    } else {
      agg.room.updated_at = now;
      broadcastLobbyUpdate(agg);
    }

    res.json({ ok: true });
  });

  // 9. WebSocket Server (/ws-mp) para comunicação instantânea entre dispositivos
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/ws-mp') return;

      const token = reqUrl.searchParams.get('token');
      const roomId = reqUrl.searchParams.get('roomId') || '';
      const uid = verify(token);
      const agg = roomsById.get(roomId);

      if (!uid || !agg || !agg.players.has(uid)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, { uid, agg });
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on(
    'connection',
    (ws: WebSocket, _req: IncomingMessage, ctx: { uid: string; agg: RoomAggregate }) => {
      const { uid, agg } = ctx;
      const player = agg.players.get(uid);
      if (!player) {
        ws.close(1008, 'not_a_member');
        return;
      }

      let set = agg.sockets.get(uid);
      if (!set) {
        set = new Set();
        agg.sockets.set(uid, set);
      }
      set.add(ws);
      player.connected = true;
      player.last_seen_at = new Date().toISOString();

      sendJson(ws, {
        type: 'lobby_update',
        snapshot: serializeSnapshot(agg),
        onlineUserIds: getOnlineIds(agg),
      });
      if (agg.match) {
        sendJson(ws, { type: 'match_update', match: agg.match });
      }
      broadcastLobbyUpdate(agg);

      ws.on('message', (rawData) => {
        try {
          const msg = JSON.parse(rawData.toString()) as { type?: string; payload?: Record<string, unknown> };
          if (!msg || typeof msg.type !== 'string') return;

          if (msg.type === 'ping') {
            player.last_seen_at = new Date().toISOString();
            sendJson(ws, { type: 'pong', ts: Date.now() });
            return;
          }

          if (
            msg.type === 'player_state' ||
            msg.type === 'player_fire' ||
            msg.type === 'player_hit' ||
            msg.type === 'player_eliminated' ||
            msg.type === 'player_respawn'
          ) {
            const payload = msg.payload && typeof msg.payload === 'object' ? { ...msg.payload } : {};
            if (msg.type === 'player_state' || msg.type === 'player_fire' || msg.type === 'player_respawn') {
              payload.userId = uid;
            }
            if (msg.type === 'player_hit') {
              payload.attackerId = uid;
            }
            broadcastAll(agg, { type: msg.type, payload }, uid);
          }
        } catch {
          // ignora payload inválido
        }
      });

      ws.on('close', () => {
        const userSet = agg.sockets.get(uid);
        if (userSet) {
          userSet.delete(ws);
          if (userSet.size === 0) {
            agg.sockets.delete(uid);
            const p = agg.players.get(uid);
            if (p) {
              p.connected = false;
              p.last_seen_at = new Date().toISOString();
            }
            broadcastLobbyUpdate(agg);
          }
        }
      });
    }
  );

  return {
    close: () => {
      clearInterval(cleanupTimer);
      wss.close();
    },
  };
}
