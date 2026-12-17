import { createClient } from "@supabase/supabase-js";

// The project address and publishable key are public by design.
// The database shows data only to a signed-in user listed in the admins table (row-level security).
const SUPABASE_URL = "https://yfzcndcptxksshgmadcy.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_MMw6-QssJuBZ02NzhCDxKw_b77-mr82";

export const supabase = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});
