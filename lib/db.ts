import postgres from "postgres";

const g = globalThis as unknown as { __sql?: ReturnType<typeof postgres> };
// prepare:false is required for Supabase's transaction pooler (port 6543)
export const sql = g.__sql ?? (g.__sql = postgres(process.env.DATABASE_URL ?? "", {
  ssl: process.env.DATABASE_SSL === "disable" ? false : "require", prepare: false, max: 1,
}));

export type UserRow = {
  id: string; username: string; password_hash: string; display_name: string; whatsapp: string | null; notes: string | null;
  package_id: string | null; credits_balance: number; daily_limit: number; daily_used: number; used_today: number;
  max_devices: number; is_trial: boolean; status: "active" | "suspended"; starts_at: Date; expires_at: Date; must_change_password: boolean; last_login_at: Date | null;
};

/** Columns every user query needs. used_today applies the midnight-PKT reset when reading. */
export const USER_COLS = sql`id, username, password_hash, display_name, whatsapp, notes, package_id, credits_balance, daily_limit,
  daily_used, max_devices, is_trial, case when usage_date = pk_today() then daily_used else 0 end as used_today, status, starts_at, expires_at,
  must_change_password, last_login_at`;

export const publicState = (u: UserRow) => ({
  id: u.id, name: u.display_name, username: u.username, balance: u.credits_balance, daily_limit: u.daily_limit,
  daily_used: u.used_today, daily_left: Math.max(0, Math.min(u.daily_limit - u.used_today, u.credits_balance)),
  expires_at: u.expires_at, must_change_password: u.must_change_password, is_trial: u.is_trial,
});
