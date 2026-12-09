// Jedno miejsce z przypiętą wersją supabase-js (2.116.0, lokalnie, bez CDN: patrz vendor/README.md).
import { createClient } from './vendor/supabase-js-2.116.0.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';

export function makeClient({ persistSession }) {
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession, autoRefreshToken: persistSession, detectSessionInUrl: persistSession },
  });
}
