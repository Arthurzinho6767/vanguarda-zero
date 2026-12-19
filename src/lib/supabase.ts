import { createClient, SupabaseClient, User } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    /^https?:\/\/.+/.test(supabaseUrl)
);

let clientInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY nas variáveis de ambiente.'
    );
  }
  if (!clientInstance) {
    clientInstance = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 30,
        },
      },
    });
  }
  return clientInstance;
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = getSupabaseClient();
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

export async function ensureSupabaseAuth(): Promise<User> {
  const supabase = getSupabaseClient();
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user) {
    return sessionData.session.user;
  }

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) {
    const msg = error?.message || 'Falha ao autenticar no Supabase.';
    if (/anonymous/i.test(msg)) {
      throw new Error(
        'Login anônimo desativado no Supabase. Ative "Anonymous Sign-Ins" em Authentication > Providers ou entre com seu e-mail.'
      );
    }
    throw new Error(msg);
  }
  return data.user;
}

export async function signInSupabaseWithEmail(email: string, password: string): Promise<User> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    throw new Error(error?.message || 'Não foi possível entrar com e-mail e senha.');
  }
  return data.user;
}

export async function signUpSupabaseWithEmail(email: string, password: string): Promise<User> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) {
    throw new Error(error.message);
  }
  if (!data.user) {
    throw new Error('Verifique seu e-mail para confirmar a conta ou faça login.');
  }
  return data.user;
}
