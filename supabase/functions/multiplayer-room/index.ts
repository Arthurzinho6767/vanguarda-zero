// Supabase Edge Function: multiplayer-room
// Valida autenticação JWT e executa operações de sala e partida 1x1 com segurança no servidor.
// Deploy: supabase functions deploy multiplayer-room

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type ActionBody =
  | { action: 'create'; nickname: string; mapId: string; scoreLimit?: number; loadout?: Record<string, unknown> }
  | { action: 'join'; code: string; nickname: string; loadout?: Record<string, unknown> }
  | { action: 'start'; roomId: string }
  | { action: 'record_kill'; roomId: string; killerId: string; victimId: string }
  | { action: 'leave'; roomId: string }
  | { action: 'rematch'; roomId: string; mapId?: string };

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const authHeader = req.headers.get('Authorization');

    if (!supabaseUrl || !supabaseAnonKey) {
      return new Response(JSON.stringify({ error: 'Servidor Supabase não configurado.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Token de autenticação ausente.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const client = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await client.auth.getUser();
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: 'Jogador não autenticado.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = (await req.json()) as ActionBody;

    if (body.action === 'create') {
      const { data, error } = await client.rpc('create_multiplayer_room', {
        p_nickname: body.nickname,
        p_map_id: body.mapId,
        p_score_limit: body.scoreLimit ?? 5,
        p_loadout: body.loadout ?? {},
      });
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ room: data }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (body.action === 'join') {
      const cleanCode = (body.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(cleanCode)) {
        return new Response(JSON.stringify({ error: 'Sala não encontrada' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data, error } = await client.rpc('join_multiplayer_room', {
        p_code: cleanCode,
        p_nickname: body.nickname,
        p_loadout: body.loadout ?? {},
      });
      if (error) {
        const status = error.message.includes('cheia') ? 409 : error.message.includes('encontrada') ? 404 : 400;
        return new Response(JSON.stringify({ error: error.message }), {
          status,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ room: data }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (body.action === 'start') {
      const { data, error } = await client.rpc('start_multiplayer_match', {
        p_room_id: body.roomId,
      });
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ match: data }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (body.action === 'record_kill') {
      const { data, error } = await client.rpc('record_multiplayer_kill', {
        p_room_id: body.roomId,
        p_killer_id: body.killerId,
        p_victim_id: body.victimId,
      });
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ match: data }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (body.action === 'leave') {
      const { error } = await client.rpc('leave_multiplayer_room', {
        p_room_id: body.roomId,
      });
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (body.action === 'rematch') {
      const { data, error } = await client.rpc('rematch_multiplayer_room', {
        p_room_id: body.roomId,
        p_map_id: body.mapId ?? null,
      });
      if (error) throw new Error(error.message);
      return new Response(JSON.stringify({ room: data }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Operação inválida.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno no servidor';
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
