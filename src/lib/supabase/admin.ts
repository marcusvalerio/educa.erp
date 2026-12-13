import "server-only";

import { createClient as createSupabaseJsClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceRoleKey, getSupabaseUrl } from "./env";
import { dataBackend } from "@/lib/database/backend";
import { createPgDataClient, mirrorAuthUser } from "@/lib/database/pg/client";
import { authProvider } from "@/lib/auth/provider";

let cached: SupabaseClient | null = null;

/** Há acesso administrativo (service_role) configurado neste ambiente? */
export function adminAccessConfigured(): boolean {
  return dataBackend() === "postgres" ? !!process.env.DATABASE_URL : !!process.env.SUPABASE_SERVICE_ROLE_KEY;
}

/**
 * Cliente administrativo (service role key) — acesso total, ignora Row
 * Level Security. Uso exclusivo em código server-only (rotas de API),
 * nunca em um componente "use client" ou em qualquer módulo importado
 * pelo bundle do navegador (o `import "server-only"` acima garante um
 * erro de build caso isso aconteça).
 *
 * Enquanto a Fase 3 (Supabase Auth) não existir, as rotas de API usam
 * este cliente para todas as operações de cadastro — não há usuário
 * autenticado ainda para respeitar RLS por linha. Ver docs/SUPABASE.md
 * para as políticas de RLS aplicadas nesta fase.
 */
export function createAdminClient(): SupabaseClient {
  if (cached) return cached;
  if (dataBackend() === "postgres") {
    // PostgreSQL direto: papel service_role (BYPASSRLS), como a service key.
    const data = createPgDataClient({ role: "service_role" });
    if (authProvider() === "supabase") {
      // Modo híbrido: logins e senhas no Supabase Auth, dados no Neon. Toda conta
      // criada no Supabase é espelhada em auth.users do Neon (mesmo id), que é o
      // alvo das FKs (users.auth_user_id, platform_members…).
      // A service key só é exigida quando uma operação de Auth admin é de fato usada
      // (criar ou convidar conta): carregar sessões e dados não depende dela.
      type Created = { data: { user: { id: string; email?: string | null; email_confirmed_at?: string | null; app_metadata?: unknown; user_metadata?: unknown } | null }; error: unknown };
      const mirrored = (name: "createUser" | "inviteUserByEmail") => async (...args: unknown[]) => {
        const authAdmin = supabaseServiceClient().auth.admin as unknown as Record<string, (...a: unknown[]) => Promise<Created>>;
        const result = await authAdmin[name](...args);
        if (!result.error && result.data.user) await mirrorAuthUser(result.data.user);
        return result;
      };
      const lazy = <T extends object>(get: () => T, extra: Record<string, unknown> = {}): T =>
        new Proxy(extra as T, {
          get: (t, k) => {
            if (k in t) return (t as Record<PropertyKey, unknown>)[k];
            const target = get();
            const v = Reflect.get(target, k);
            return typeof v === "function" ? v.bind(target) : v;
          },
        });
      const admin = lazy(() => supabaseServiceClient().auth.admin, {
        createUser: mirrored("createUser"),
        inviteUserByEmail: mirrored("inviteUserByEmail"),
      });
      const auth = lazy(() => supabaseServiceClient().auth, { admin });
      cached = { ...data, auth } as unknown as SupabaseClient;
      return cached;
    }
    cached = data as unknown as SupabaseClient;
    return cached;
  }
  cached = supabaseServiceClient();
  return cached;
}

let service: SupabaseClient | null = null;
function supabaseServiceClient(): SupabaseClient {
  service ??= createSupabaseJsClient(getSupabaseUrl(), getSupabaseServiceRoleKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return service;
}
