-- VANGUARDA ZERO — Multiplayer 1x1 Online Real (Supabase)
-- Execute este arquivo no SQL Editor do seu projeto Supabase.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. TABELAS PRINCIPAIS
CREATE TABLE IF NOT EXISTS public.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(code) = 6),
  host_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  map_id text NOT NULL DEFAULT 'floresta',
  score_limit integer NOT NULL DEFAULT 5 CHECK (score_limit BETWEEN 1 AND 20),
  max_players integer NOT NULL DEFAULT 2 CHECK (max_players = 2),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'finished')),
  winner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.room_players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL DEFAULT 'Operador' CHECK (char_length(nickname) BETWEEN 1 AND 24),
  slot integer NOT NULL CHECK (slot IN (1, 2)),
  is_host boolean NOT NULL DEFAULT false,
  is_ready boolean NOT NULL DEFAULT true,
  connected boolean NOT NULL DEFAULT true,
  kills integer NOT NULL DEFAULT 0,
  deaths integer NOT NULL DEFAULT 0,
  loadout jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (room_id, user_id),
  UNIQUE (room_id, slot)
);

CREATE TABLE IF NOT EXISTS public.matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL UNIQUE REFERENCES public.rooms(id) ON DELETE CASCADE,
  map_id text NOT NULL,
  host_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  guest_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  host_kills integer NOT NULL DEFAULT 0,
  guest_kills integer NOT NULL DEFAULT 0,
  score_limit integer NOT NULL DEFAULT 5,
  status text NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'finished')),
  winner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_rooms_code ON public.rooms (code);
CREATE INDEX IF NOT EXISTS idx_room_players_room_id ON public.room_players (room_id);
CREATE INDEX IF NOT EXISTS idx_room_players_user_id ON public.room_players (user_id);
CREATE INDEX IF NOT EXISTS idx_matches_room_id ON public.matches (room_id);

-- 2. FUNÇÃO AUXILIAR DE MEMBERSHIP (evita recursão infinita em RLS)
CREATE OR REPLACE FUNCTION public.is_room_member(p_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.room_players rp
    WHERE rp.room_id = p_room_id
      AND rp.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_room_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_room_member(uuid) TO authenticated;

-- 3. ROW LEVEL SECURITY (RLS)
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rooms_select_members" ON public.rooms;
CREATE POLICY "rooms_select_members"
ON public.rooms
FOR SELECT
TO authenticated
USING (host_id = auth.uid() OR public.is_room_member(id));

DROP POLICY IF EXISTS "room_players_select_members" ON public.room_players;
CREATE POLICY "room_players_select_members"
ON public.room_players
FOR SELECT
TO authenticated
USING (user_id = auth.uid() OR public.is_room_member(room_id));

DROP POLICY IF EXISTS "room_players_update_self" ON public.room_players;
CREATE POLICY "room_players_update_self"
ON public.room_players
FOR UPDATE
TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "matches_select_participants" ON public.matches;
CREATE POLICY "matches_select_participants"
ON public.matches
FOR SELECT
TO authenticated
USING (auth.uid() = host_id OR auth.uid() = guest_id);

-- 4. GERAÇÃO SEGURA DE CÓDIGO DE 6 CARACTERES
CREATE OR REPLACE FUNCTION public.generate_room_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_i integer;
  v_idx integer;
BEGIN
  LOOP
    v_code := '';
    FOR v_i IN 1..6 LOOP
      v_idx := 1 + floor(random() * length(v_chars))::integer;
      v_code := v_code || substr(v_chars, v_idx, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.rooms WHERE code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_room_code() FROM PUBLIC;

-- 5. RPC: CRIAR SALA ONLINE
CREATE OR REPLACE FUNCTION public.create_multiplayer_room(
  p_nickname text,
  p_map_id text DEFAULT 'floresta',
  p_score_limit integer DEFAULT 5,
  p_loadout jsonb DEFAULT '{}'::jsonb
)
RETURNS public.rooms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_nick text;
  v_code text;
  v_room public.rooms;
  v_limit integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  v_nick := coalesce(nullif(trim(left(p_nickname, 24)), ''), 'Operador');
  v_limit := greatest(1, least(20, coalesce(p_score_limit, 5)));

  -- Remove qualquer participação anterior em salas em espera que não estejam ativas
  DELETE FROM public.rooms WHERE host_id = v_uid AND status = 'waiting';
  DELETE FROM public.room_players
  WHERE user_id = v_uid
    AND room_id IN (SELECT id FROM public.rooms WHERE status IN ('waiting', 'finished'));

  v_code := public.generate_room_code();

  INSERT INTO public.rooms (code, host_id, map_id, score_limit, max_players, status)
  VALUES (v_code, v_uid, coalesce(nullif(trim(p_map_id), ''), 'floresta'), v_limit, 2, 'waiting')
  RETURNING * INTO v_room;

  INSERT INTO public.room_players (room_id, user_id, nickname, slot, is_host, is_ready, connected, loadout)
  VALUES (v_room.id, v_uid, v_nick, 1, true, true, true, coalesce(p_loadout, '{}'::jsonb));

  RETURN v_room;
END;
$$;

REVOKE ALL ON FUNCTION public.create_multiplayer_room(text, text, integer, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_multiplayer_room(text, text, integer, jsonb) TO authenticated;

-- 6. RPC: ENTRAR EM SALA PELO CÓDIGO
CREATE OR REPLACE FUNCTION public.join_multiplayer_room(
  p_code text,
  p_nickname text,
  p_loadout jsonb DEFAULT '{}'::jsonb
)
RETURNS public.rooms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_code text := upper(trim(coalesce(p_code, '')));
  v_nick text;
  v_room public.rooms;
  v_count integer;
  v_existing_slot integer;
  v_next_slot integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  IF char_length(v_clean_code) <> 6 THEN
    RAISE EXCEPTION 'Sala não encontrada';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE code = v_clean_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sala não encontrada';
  END IF;

  v_nick := coalesce(nullif(trim(left(p_nickname, 24)), ''), 'Operador');

  -- Reconexão automática caso este jogador autenticado já pertença à sala
  SELECT slot INTO v_existing_slot
  FROM public.room_players
  WHERE room_id = v_room.id AND user_id = v_uid;

  IF FOUND THEN
    UPDATE public.room_players
    SET connected = true,
        nickname = v_nick,
        loadout = coalesce(p_loadout, loadout),
        last_seen_at = now()
    WHERE room_id = v_room.id AND user_id = v_uid;

    UPDATE public.rooms SET updated_at = now() WHERE id = v_room.id RETURNING * INTO v_room;
    RETURN v_room;
  END IF;

  IF v_room.status = 'finished' THEN
    RAISE EXCEPTION 'Partida já encerrada';
  END IF;

  SELECT count(*) INTO v_count FROM public.room_players WHERE room_id = v_room.id;
  IF v_count >= v_room.max_players THEN
    RAISE EXCEPTION 'Sala cheia';
  END IF;

  IF v_room.status <> 'waiting' THEN
    RAISE EXCEPTION 'Sala cheia';
  END IF;

  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.room_players WHERE room_id = v_room.id AND slot = 1) THEN 2 ELSE 1 END
  INTO v_next_slot;

  INSERT INTO public.room_players (room_id, user_id, nickname, slot, is_host, is_ready, connected, loadout)
  VALUES (v_room.id, v_uid, v_nick, v_next_slot, false, true, true, coalesce(p_loadout, '{}'::jsonb));

  UPDATE public.rooms SET updated_at = now() WHERE id = v_room.id RETURNING * INTO v_room;
  RETURN v_room;
END;
$$;

REVOKE ALL ON FUNCTION public.join_multiplayer_room(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_multiplayer_room(text, text, jsonb) TO authenticated;

-- 7. RPC: INICIAR PARTIDA 1X1 (APENAS ANFITRIÃO)
CREATE OR REPLACE FUNCTION public.start_multiplayer_match(p_room_id uuid)
RETURNS public.matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_guest_id uuid;
  v_count integer;
  v_match public.matches;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sala não encontrada';
  END IF;

  IF v_room.host_id <> v_uid THEN
    RAISE EXCEPTION 'Apenas o anfitrião pode iniciar a partida';
  END IF;

  SELECT count(*) INTO v_count FROM public.room_players WHERE room_id = p_room_id;
  IF v_count < 2 THEN
    RAISE EXCEPTION 'Aguardando segundo jogador entrar na sala';
  END IF;

  SELECT user_id INTO v_guest_id
  FROM public.room_players
  WHERE room_id = p_room_id AND user_id <> v_room.host_id
  ORDER BY slot ASC
  LIMIT 1;

  UPDATE public.room_players
  SET kills = 0, deaths = 0, connected = true, last_seen_at = now()
  WHERE room_id = p_room_id;

  UPDATE public.rooms
  SET status = 'playing', winner_id = NULL, updated_at = now()
  WHERE id = p_room_id;

  INSERT INTO public.matches (room_id, map_id, host_id, guest_id, host_kills, guest_kills, score_limit, status, winner_id, started_at, ended_at)
  VALUES (p_room_id, v_room.map_id, v_room.host_id, v_guest_id, 0, 0, v_room.score_limit, 'playing', NULL, now(), NULL)
  ON CONFLICT (room_id) DO UPDATE
  SET map_id = EXCLUDED.map_id,
      host_id = EXCLUDED.host_id,
      guest_id = EXCLUDED.guest_id,
      host_kills = 0,
      guest_kills = 0,
      score_limit = EXCLUDED.score_limit,
      status = 'playing',
      winner_id = NULL,
      started_at = now(),
      ended_at = NULL
  RETURNING * INTO v_match;

  RETURN v_match;
END;
$$;

REVOKE ALL ON FUNCTION public.start_multiplayer_match(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_multiplayer_match(uuid) TO authenticated;

-- 8. RPC: REGISTRAR ABATE E VERIFICAR VENCEDOR 1X1
CREATE OR REPLACE FUNCTION public.record_multiplayer_kill(
  p_room_id uuid,
  p_killer_id uuid,
  p_victim_id uuid
)
RETURNS public.matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_match public.matches;
  v_host_kills integer;
  v_guest_kills integer;
  v_winner uuid := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  IF NOT public.is_room_member(p_room_id) THEN
    RAISE EXCEPTION 'Acesso negado à partida';
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE room_id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Partida não encontrada';
  END IF;

  IF v_match.status = 'finished' THEN
    RETURN v_match;
  END IF;

  -- Apenas a própria vítima autenticada pode confirmar sua eliminação contra o outro participante da partida
  IF v_uid <> v_match.host_id AND v_uid <> v_match.guest_id THEN
    RAISE EXCEPTION 'Jogador não autorizado';
  END IF;

  IF p_victim_id <> v_uid OR p_killer_id = p_victim_id THEN
    RAISE EXCEPTION 'Registro de eliminação inválido';
  END IF;

  IF p_killer_id <> v_match.host_id AND p_killer_id <> v_match.guest_id THEN
    RAISE EXCEPTION 'Abatedor inválido';
  END IF;

  v_host_kills := v_match.host_kills + CASE WHEN p_killer_id = v_match.host_id THEN 1 ELSE 0 END;
  v_guest_kills := v_match.guest_kills + CASE WHEN p_killer_id = v_match.guest_id THEN 1 ELSE 0 END;

  UPDATE public.room_players SET kills = kills + 1 WHERE room_id = p_room_id AND user_id = p_killer_id;
  UPDATE public.room_players SET deaths = deaths + 1 WHERE room_id = p_room_id AND user_id = p_victim_id;

  IF v_host_kills >= v_match.score_limit THEN
    v_winner := v_match.host_id;
  ELSIF v_guest_kills >= v_match.score_limit THEN
    v_winner := v_match.guest_id;
  END IF;

  UPDATE public.matches
  SET host_kills = v_host_kills,
      guest_kills = v_guest_kills,
      status = CASE WHEN v_winner IS NOT NULL THEN 'finished' ELSE 'playing' END,
      winner_id = v_winner,
      ended_at = CASE WHEN v_winner IS NOT NULL THEN now() ELSE NULL END
  WHERE id = v_match.id
  RETURNING * INTO v_match;

  IF v_winner IS NOT NULL THEN
    UPDATE public.rooms
    SET status = 'finished', winner_id = v_winner, updated_at = now()
    WHERE id = p_room_id;
  END IF;

  RETURN v_match;
END;
$$;

REVOKE ALL ON FUNCTION public.record_multiplayer_kill(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_multiplayer_kill(uuid, uuid, uuid) TO authenticated;

-- 9. RPC: ENCERRAR POR DESISTÊNCIA / SAÍDA NA PARTIDA OU SAIR DA SALA
CREATE OR REPLACE FUNCTION public.leave_multiplayer_room(p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_other_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT public.is_room_member(p_room_id) THEN
    RETURN;
  END IF;

  SELECT user_id INTO v_other_id
  FROM public.room_players
  WHERE room_id = p_room_id AND user_id <> v_uid
  LIMIT 1;

  IF v_room.status = 'playing' AND v_other_id IS NOT NULL THEN
    -- Adversário vence por W.O. se o jogador sair voluntariamente da partida
    UPDATE public.matches
    SET status = 'finished', winner_id = v_other_id, ended_at = now()
    WHERE room_id = p_room_id AND status = 'playing';

    UPDATE public.rooms
    SET status = 'finished', winner_id = v_other_id, updated_at = now()
    WHERE id = p_room_id;
  END IF;

  DELETE FROM public.room_players WHERE room_id = p_room_id AND user_id = v_uid;

  IF v_room.host_id = v_uid AND v_room.status = 'waiting' THEN
    DELETE FROM public.rooms WHERE id = p_room_id;
  ELSIF NOT EXISTS (SELECT 1 FROM public.room_players WHERE room_id = p_room_id) THEN
    DELETE FROM public.rooms WHERE id = p_room_id;
  ELSE
    UPDATE public.rooms SET updated_at = now() WHERE id = p_room_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.leave_multiplayer_room(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_multiplayer_room(uuid) TO authenticated;

-- 10. RPC: PREPARAR REVANCHE NA MESMA SALA
CREATE OR REPLACE FUNCTION public.rematch_multiplayer_room(p_room_id uuid, p_map_id text DEFAULT NULL)
RETURNS public.rooms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.rooms;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sala não encontrada';
  END IF;

  IF v_room.host_id <> v_uid THEN
    RAISE EXCEPTION 'Apenas o anfitrião pode preparar a revanche';
  END IF;

  UPDATE public.room_players
  SET kills = 0, deaths = 0, is_ready = true, connected = true, last_seen_at = now()
  WHERE room_id = p_room_id;

  UPDATE public.rooms
  SET status = 'waiting',
      winner_id = NULL,
      map_id = coalesce(nullif(trim(p_map_id), ''), map_id),
      updated_at = now()
  WHERE id = p_room_id
  RETURNING * INTO v_room;

  RETURN v_room;
END;
$$;

REVOKE ALL ON FUNCTION public.rematch_multiplayer_room(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rematch_multiplayer_room(uuid, text) TO authenticated;

-- 11. REALTIME: PUBLICAÇÃO E REPLICA IDENTITY
ALTER TABLE public.rooms REPLICA IDENTITY FULL;
ALTER TABLE public.room_players REPLICA IDENTITY FULL;
ALTER TABLE public.matches REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'rooms'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.rooms;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'room_players'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.room_players;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'matches'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.matches;
  END IF;
END $$;
