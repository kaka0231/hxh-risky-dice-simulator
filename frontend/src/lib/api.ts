export type RollOutcome = "daji" | "daxiong";
export type LeaderboardPeriod = "daily" | "weekly" | "all_time";

export interface UserPublic {
  id: number;
  display_name: string;
  is_guest: boolean;
  is_admin?: boolean;
  has_password?: boolean;
  avatar_url: string | null;
  current_streak: number;
  best_streak: number;
  current_prize_money: string;
  best_prize_money: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: UserPublic;
  merged_guest_records?: number;
}

export interface AuthProvidersResponse {
  google_enabled: boolean;
  github_client_id: string | null;
  discord_client_id: string | null;
}

export interface RollResponse {
  result: RollOutcome;
  result_label: string;
  meaning: string;
  is_dead: boolean;
  current_streak: number;
  prize_money: string;
  ended_streak: number | null;
  ended_prize_money: string | null;
  is_new_personal_best: boolean;
  best_streak: number;
  best_prize_money: string;
  wish_text: string | null;
  created_at: string;
}

export interface RollLogItem {
  id: number;
  result: RollOutcome;
  streak_after: number;
  prize_money_after: string;
  wish_text: string | null;
  created_at: string;
}

export interface StreakRecordItem {
  id: number;
  streak_count: number;
  prize_money: string;
  wish_text: string | null;
  ended_by: string;
  achieved_at: string;
}

export interface PersonalRollStats {
  total_rolls: number;
  daji_count: number;
  daxiong_count: number;
}

export interface GameHistoryResponse {
  recent_rolls: RollLogItem[];
  top_streaks: StreakRecordItem[];
  stats: PersonalRollStats;
}

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  display_name: string;
  avatar_url: string | null;
  is_guest: boolean;
  best_streak: number;
  best_prize_money: string;
  is_active_streak: boolean;
  achieved_at: string;
}

export interface LeaderboardResponse {
  period: LeaderboardPeriod;
  period_label: string;
  timezone: string;
  entries: LeaderboardEntry[];
  my_rank: LeaderboardEntry | null;
}

export interface AdminUserItem {
  id: number;
  display_name: string;
  email: string | null;
  is_hidden: boolean;
  current_streak: number;
  best_streak: number;
  best_prize_money: string;
  created_at: string;
}

export interface AdminStreakItem {
  id: number;
  user_id: number;
  display_name: string;
  email: string | null;
  user_hidden: boolean;
  is_hidden: boolean;
  streak_count: number;
  prize_money: string;
  wish_text: string | null;
  ended_by: string;
  achieved_at: string;
}

export interface AdminStats {
  registered_users: number;
  registered_streaks: number;
  guest_users: number;
  guest_streaks: number;
  hidden_users: number;
  hidden_streaks: number;
}

export interface AdminStreaksPageResponse {
  items: AdminStreakItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  stats: AdminStats;
}

export interface AdminUsersPageResponse {
  items: AdminUserItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  stats: AdminStats;
}

const RAW_API_URL = (import.meta.env.VITE_API_URL as string | undefined) || "http://localhost:8000";
export const API_BASE = RAW_API_URL.replace(/\/+$/, "");
const TOKEN_KEY = "risky_dice_access_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 45000);

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = `請求失敗 (${res.status})`;
      try {
        const errData = (await res.json()) as { detail?: string };
        if (errData.detail) detail = errData.detail;
      } catch {
        // Ignore JSON parse error
      }
      if (res.status === 401) {
        setStoredToken(null);
      }
      throw new Error(detail);
    }

    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("伺服器喚醒逾時（Render 免費版冷啟動中），請再試一次。");
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export const api = {
  healthCheck: () => request<{ status: string }>("/api/health"),

  getAuthProviders: () => request<AuthProvidersResponse>("/api/auth/providers"),

  guestLogin: (displayName: string) =>
    request<AuthResponse>("/api/auth/guest", {
      method: "POST",
      body: JSON.stringify({ display_name: displayName }),
    }),

  registerWithPassword: (account: string, password: string, displayName: string, mergeGuestToken?: string | null) =>
    request<AuthResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        account,
        password,
        display_name: displayName,
        merge_guest_token: mergeGuestToken || null,
      }),
    }),

  loginWithPassword: (account: string, password: string, mergeGuestToken?: string | null) =>
    request<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        account,
        password,
        merge_guest_token: mergeGuestToken || null,
      }),
    }),

  googleLogin: (credential: string, mergeGuestToken?: string | null) =>
    request<AuthResponse>("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({
        credential,
        merge_guest_token: mergeGuestToken || null,
      }),
    }),

  githubLogin: (code: string, redirectUri: string, mergeGuestToken?: string | null) =>
    request<AuthResponse>("/api/auth/github", {
      method: "POST",
      body: JSON.stringify({
        code,
        redirect_uri: redirectUri,
        merge_guest_token: mergeGuestToken || null,
      }),
    }),

  discordLogin: (code: string, redirectUri: string, mergeGuestToken?: string | null) =>
    request<AuthResponse>("/api/auth/discord", {
      method: "POST",
      body: JSON.stringify({
        code,
        redirect_uri: redirectUri,
        merge_guest_token: mergeGuestToken || null,
      }),
    }),

  getMe: () => request<UserPublic>("/api/auth/me"),

  updateMyName: (displayName: string) =>
    request<UserPublic>("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ display_name: displayName }),
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ status: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    }),

  rollDice: (wishText?: string) =>
    request<RollResponse>("/api/game/roll", {
      method: "POST",
      body: JSON.stringify({ wish_text: wishText || null }),
    }),

  getHistory: () => request<GameHistoryResponse>("/api/game/history"),

  getLeaderboard: (period: LeaderboardPeriod) =>
    request<LeaderboardResponse>(`/api/leaderboard?period=${period}&limit=20`),

  getAdminStreaks: (params: {
    user_type?: "registered" | "guest";
    q?: string;
    visibility?: "all" | "visible" | "hidden";
    min_streak?: number;
    sort?: "streak_desc" | "newest";
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.user_type) qs.set("user_type", params.user_type);
    if (params.q) qs.set("q", params.q);
    if (params.visibility) qs.set("visibility", params.visibility);
    if (params.min_streak) qs.set("min_streak", String(params.min_streak));
    if (params.sort) qs.set("sort", params.sort);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    return request<AdminStreaksPageResponse>(`/api/admin/streaks?${qs.toString()}`);
  },

  getAdminUsers: (params: {
    user_type?: "registered" | "guest";
    q?: string;
    visibility?: "all" | "visible" | "hidden";
    sort?: "streak_desc" | "newest";
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.user_type) qs.set("user_type", params.user_type);
    if (params.q) qs.set("q", params.q);
    if (params.visibility) qs.set("visibility", params.visibility);
    if (params.sort) qs.set("sort", params.sort);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    return request<AdminUsersPageResponse>(`/api/admin/users?${qs.toString()}`);
  },

  adminToggleHideUser: (userId: number) =>
    request<{ is_hidden: boolean }>(`/api/admin/users/${userId}/toggle-hide`, { method: "POST" }),

  adminBatchHideUsers: (ids: number[], hidden: boolean) =>
    request<{ updated: number; is_hidden: boolean }>("/api/admin/users/batch-hide", {
      method: "POST",
      body: JSON.stringify({ ids, hidden }),
    }),

  adminToggleHideStreak: (recordId: number) =>
    request<{ is_hidden: boolean }>(`/api/admin/streaks/${recordId}/toggle-hide`, { method: "POST" }),

  adminBatchHideStreaks: (ids: number[], hidden: boolean) =>
    request<{ updated: number; is_hidden: boolean }>("/api/admin/streaks/batch-hide", {
      method: "POST",
      body: JSON.stringify({ ids, hidden }),
    }),

  adminResetStreak: (userId: number) =>
    request<{ status: string }>(`/api/admin/users/${userId}/reset-streak`, { method: "POST" }),

  adminDeleteStreak: (recordId: number) =>
    request<{ status: string }>(`/api/admin/streaks/${recordId}`, { method: "DELETE" }),

  adminDeleteUser: (userId: number) =>
    request<{ status: string }>(`/api/admin/users/${userId}`, { method: "DELETE" }),

  adminPurgeLegacyGuests: () =>
    request<{ deleted_guests: number }>("/api/admin/guests", { method: "DELETE" }),
};
