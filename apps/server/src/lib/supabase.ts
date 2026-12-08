import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only secret-key client (bypasses RLS — that's the point). Never
 * import from client code. Env is read per call; missing values throw
 * immediately.
 *
 * SUPABASE_SECRET_KEY holds a new-style secret API key (sb_secret_…, created
 * under Project Settings → API Keys → "Secret API keys"). The legacy
 * service_role JWT it replaces retires on 2027-02-18.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url) throw new Error("SUPABASE_URL is not set");
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set");
  return createClient(url, key, { auth: { persistSession: false } });
}
