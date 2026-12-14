import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://ynuifprcmhakgfiqlzme.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_rxyl3r6bqLS0IFgDWfg1zA_f3lcD7ct';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
