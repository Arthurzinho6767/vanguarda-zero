# Configuração do Multiplayer Online Real (Supabase) — Vanguarda Zero

## 1. Onde configurar a URL e a Chave do Supabase

Configure as duas variáveis de ambiente abaixo no painel **Secrets / Environment Variables** do AI Studio (ou no arquivo `.env` na raiz do projeto, caso rode localmente):

```env
VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=SUA_CHAVE_ANON_PUBLICA
```

Você encontra esses dois valores no painel do Supabase em:
**Project Settings → API → Project URL** e **anon public key**.

## 2. Criar as tabelas, políticas RLS e Realtime no Banco de Dados

1. Abra o painel do seu projeto no Supabase.
2. Vá em **SQL Editor → New query**.
3. Copie todo o conteúdo de `supabase/migrations/001_multiplayer_1v1.sql` e clique em **Run**.

Isso cria automaticamente:
- Tabelas `rooms`, `room_players` e `matches`
- Políticas **Row-Level Security (RLS)** que impedem acessos não autorizados
- Funções RPC validadas no servidor para criar sala, entrar por código de 6 caracteres, iniciar partida 1x1, registrar abates, revanche e saída
- Publicação do **Supabase Realtime** nas tabelas

## 3. Ativar a Autenticação no Supabase

1. No painel do Supabase, vá em **Authentication → Providers → Anonymous Sign-Ins** e ative **Allow anonymous sign-ins** (recomendado para entrar direto no combate com `auth.uid()` real sem formulário obrigatório).
2. Opcionalmente, mantenha o provedor **Email** ativo — o jogo também oferece login/cadastro por e-mail caso o acesso anônimo esteja desativado.

## 4. (Opcional) Deploy da Edge Function de Validação

Se quiser executar as operações de sala também pela Edge Function:

```bash
supabase functions deploy multiplayer-room
```

A função está pronta em `supabase/functions/multiplayer-room/index.ts`. Caso ainda não tenha sido publicada, o jogo utiliza automaticamente as funções RPC autenticadas com RLS no banco Supabase.
