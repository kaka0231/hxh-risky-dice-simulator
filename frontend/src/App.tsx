import { GoogleLogin } from "@react-oauth/google";
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Download,
  Flame,
  History,
  KeyRound,
  Loader2,
  LogOut,
  Pencil,
  RotateCcw,
  Share2,
  Shield,
  Skull,
  Sparkles,
  Trophy,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { diceAudio } from "./audio/diceSound";
import { AdminPanel } from "./components/AdminPanel";
import { LeaderboardPanel } from "./components/LeaderboardPanel";
import { RiskyDiceViewport, type RiskyDiceViewportHandle } from "./components/RiskyDiceViewport";
import {
  API_BASE,
  api,
  getStoredToken,
  setStoredToken,
  type AuthProvidersResponse,
  type GameHistoryResponse,
  type LeaderboardPeriod,
  type LeaderboardResponse,
  type RollOutcome,
  type RollResponse,
  type UserPublic,
} from "./lib/api";
import { generateRiskyDiceCardDataUrl } from "./lib/shareCard";
import {
  CAMERA_PRESETS,
  DICE_FINISHES,
  OUTCOME_META,
  formatPrizeMoney,
  formatPrizeMoneyCompact,
  type CameraPreset,
  type DiceFinish,
  type RollPhase,
} from "./types/dice";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";
const OAUTH_MERGE_KEY = "risky_dice_oauth_merge_guest_token";
const OAUTH_STATE_KEY = "risky_dice_oauth_csrf_state";
const PREFS_KEY = "risky_dice_prefs_v1";

interface SavedPrefs {
  diceFinish?: DiceFinish;
  cameraPreset?: CameraPreset;
  muted?: boolean;
}

function loadSavedPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as SavedPrefs;
  } catch {
    return {};
  }
}

const OUTCOME_LABEL: Record<RollOutcome, string> = {
  daji: "大吉",
  daxiong: "大凶・死亡",
};

function createOAuthNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function formatTaipeiTime(iso: string, withSeconds = false): string {
  try {
    return new Date(iso).toLocaleString("zh-TW", {
      timeZone: "Asia/Taipei",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      ...(withSeconds ? { second: "2-digit" } : {}),
      hour12: false,
    });
  } catch {
    return "";
  }
}

function triggerHaptic(outcome: RollOutcome): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    if (outcome === "daji") {
      navigator.vibrate([30, 40, 30]);
    } else {
      navigator.vibrate([120, 60, 180]);
    }
  } catch {
    // Ignore blocked vibration
  }
}

function computeNextPrize(currentPrizeRaw: string): string {
  try {
    return (BigInt(currentPrizeRaw) * 2n).toString();
  } catch {
    return "2";
  }
}

export default function App() {
  const viewportRef = useRef<RiskyDiceViewportHandle | null>(null);

  // Auth state (shared `users` table with Moon Blocks)
  const [user, setUser] = useState<UserPublic | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [accountInput, setAccountInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [nicknameInput, setNicknameInput] = useState("");
  const [mergeGuestChecked, setMergeGuestChecked] = useState(true);
  const [providers, setProviders] = useState<AuthProvidersResponse>({
    google_enabled: Boolean(GOOGLE_CLIENT_ID),
    github_client_id: null,
    discord_client_id: null,
  });
  const [editingName, setEditingName] = useState(false);
  const [newNameInput, setNewNameInput] = useState("");

  // 3D scene & roll state (persisted in localStorage)
  const [diceFinish, setDiceFinish] = useState<DiceFinish>(() => {
    const saved = loadSavedPrefs().diceFinish;
    return saved && DICE_FINISHES.some((f) => f.id === saved) ? saved : "ichiban";
  });
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>(() => {
    const saved = loadSavedPrefs().cameraPreset;
    return saved && CAMERA_PRESETS.some((c) => c.id === saved) ? saved : "angled";
  });
  const [phase, setPhase] = useState<RollPhase>("idle_held");
  const [muted, setMuted] = useState<boolean>(() => Boolean(loadSavedPrefs().muted));
  const [dockCollapsed, setDockCollapsed] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );

  // Game & backend sync state
  const [wishText, setWishText] = useState("");
  const [pendingServerRes, setPendingServerRes] = useState<RollResponse | null>(null);
  const [settledRes, setSettledRes] = useState<RollResponse | null>(null);
  const [isRequesting, setIsRequesting] = useState(false);
  const [rollError, setRollError] = useState<string | null>(null);

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState<"leaderboard" | "history" | "admin" | null>(null);
  const [serverWaking, setServerWaking] = useState(false);

  // SSE marquee banner
  const [marqueeBanner, setMarqueeBanner] = useState<{
    display_name: string;
    streak: number;
    prize_money: string;
  } | null>(null);

  // Canvas share card modal
  const [shareCardUrl, setShareCardUrl] = useState<string | null>(null);
  const [shareCardStreak, setShareCardStreak] = useState<number>(0);

  // Change password modal
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [currentPwInput, setCurrentPwInput] = useState("");
  const [newPwInput, setNewPwInput] = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  // Leaderboard & History
  const [period, setPeriod] = useState<LeaderboardPeriod>("daily");
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [lbLoading, setLbLoading] = useState(false);
  const [history, setHistory] = useState<GameHistoryResponse | null>(null);

  const pendingResRef = useRef<RollResponse | null>(null);
  pendingResRef.current = pendingServerRes;

  const isBusy = isRequesting || phase === "lifting" || phase === "tossing" || phase === "settling";

  const fetchLeaderboard = useCallback(async (targetPeriod: LeaderboardPeriod) => {
    setLbLoading(true);
    try {
      const res = await api.getLeaderboard(targetPeriod);
      setLeaderboard(res);
    } catch {
      // Keep previous leaderboard visible
    } finally {
      setLbLoading(false);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    if (!getStoredToken()) return;
    try {
      const res = await api.getHistory();
      setHistory(res);
    } catch {
      // Ignore transient error
    }
  }, []);

  // Sync audio mute & persist user preferences to localStorage
  useEffect(() => {
    diceAudio.setMuted(muted);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ diceFinish, cameraPreset, muted }));
    } catch {
      // Ignore storage quota errors
    }
  }, [diceFinish, cameraPreset, muted]);

  // Pre-warm backend on mount
  useEffect(() => {
    let settled = false;
    const slowTimer = window.setTimeout(() => {
      if (!settled) setServerWaking(true);
    }, 1500);

    api
      .healthCheck()
      .then(() => {
        settled = true;
        window.clearTimeout(slowTimer);
        setServerWaking(false);
        void api
          .getAuthProviders()
          .then((res) => setProviders(res))
          .catch(() => {});
      })
      .catch(() => {
        settled = true;
        window.clearTimeout(slowTimer);
        setServerWaking(false);
      });

    return () => {
      settled = true;
      window.clearTimeout(slowTimer);
    };
  }, []);

  // Refresh OAuth providers when login modal opens
  useEffect(() => {
    if (!loginModalOpen) return;
    api
      .getAuthProviders()
      .then((res) => setProviders(res))
      .catch(() => {});
  }, [loginModalOpen]);

  // Global SSE high-streak marquee (pause when tab is hidden)
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let hideTimer: number | null = null;
    let es: EventSource | null = null;

    const handleHighStreak = (ev: MessageEvent<string>) => {
      try {
        const data = JSON.parse(ev.data) as { display_name: string; streak: number; prize_money: string };
        setMarqueeBanner(data);
        if (hideTimer) window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => setMarqueeBanner(null), 7000);
      } catch {
        // Ignore malformed SSE payload
      }
    };

    const connect = () => {
      if (es || document.visibilityState === "hidden") return;
      es = new EventSource(`${API_BASE}/api/events/stream`);
      es.addEventListener("high_streak", handleHighStreak);
    };

    const disconnect = () => {
      if (!es) return;
      es.removeEventListener("high_streak", handleHighStreak);
      es.close();
      es = null;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") disconnect();
      else connect();
    };

    connect();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (hideTimer) window.clearTimeout(hideTimer);
      disconnect();
    };
  }, []);

  // Handle GitHub / Discord OAuth redirect callback
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (code && state && (state.startsWith("github:") || state.startsWith("discord:"))) {
      const redirectUri = `${window.location.origin}${window.location.pathname}`;
      const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
      sessionStorage.removeItem(OAUTH_STATE_KEY);
      const mergeToken = sessionStorage.getItem(OAUTH_MERGE_KEY);
      sessionStorage.removeItem(OAUTH_MERGE_KEY);
      window.history.replaceState({}, document.title, redirectUri);

      if (!expectedState || state !== expectedState) {
        setAuthError("登入驗證狀態已過期或不相符，請重新點擊登入");
        setLoginModalOpen(true);
        return;
      }

      const provider = state.startsWith("github:") ? "github" : "discord";
      setAuthLoading(true);
      const req =
        provider === "github"
          ? api.githubLogin(code, redirectUri, mergeToken)
          : api.discordLogin(code, redirectUri, mergeToken);
      req
        .then((res) => {
          setStoredToken(res.access_token);
          setUser(res.user);
          setLoginModalOpen(false);
          if (res.merged_guest_records && res.merged_guest_records > 0) {
            setAuthNotice("已將您先前的訪客戰績無縫轉正合併至帳號！");
          }
          void fetchLeaderboard(period);
        })
        .catch((err) => {
          setAuthError(err instanceof Error ? err.message : "第三方登入失敗");
          setLoginModalOpen(true);
        })
        .finally(() => setAuthLoading(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!getStoredToken()) return;
    api
      .getMe()
      .then((me) => setUser(me))
      .catch(() => setStoredToken(null));
  }, []);

  // Lazy-load leaderboard only when leaderboard drawer is open
  useEffect(() => {
    if (drawerOpen === "leaderboard") {
      void fetchLeaderboard(period);
    }
  }, [drawerOpen, period, fetchLeaderboard]);

  // Lazy-load history only when history drawer is open
  useEffect(() => {
    if (drawerOpen === "history") {
      void fetchHistory();
    }
  }, [drawerOpen, user?.id, fetchHistory]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      diceAudio.setMuted(next);
      return next;
    });
  }, []);

  const getMergeTokenIfEnabled = (): string | null => {
    if (!mergeGuestChecked || !user?.is_guest) return null;
    return getStoredToken();
  };

  const applyAuthSuccess = (res: { access_token: string; user: UserPublic; merged_guest_records?: number }) => {
    setStoredToken(res.access_token);
    setUser(res.user);
    setLoginModalOpen(false);
    setAccountInput("");
    setPasswordInput("");
    setNicknameInput("");
    if (res.merged_guest_records && res.merged_guest_records > 0) {
      setAuthNotice("已將您先前的訪客戰績無縫轉正合併至帳號！");
      window.setTimeout(() => setAuthNotice(null), 5000);
    }
    void fetchLeaderboard(period);
  };

  const handlePasswordAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const mergeToken = getMergeTokenIfEnabled();
      const res =
        authMode === "register"
          ? await api.registerWithPassword(accountInput, passwordInput, nicknameInput, mergeToken)
          : await api.loginWithPassword(accountInput, passwordInput, mergeToken);
      applyAuthSuccess(res);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : authMode === "register" ? "註冊失敗" : "登入失敗");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleSuccess = async (credential?: string) => {
    if (!credential) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await api.googleLogin(credential, getMergeTokenIfEnabled());
      applyAuthSuccess(res);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Google 登入失敗");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleStartOAuthRedirect = (provider: "github" | "discord") => {
    const mergeToken = getMergeTokenIfEnabled();
    if (mergeToken) sessionStorage.setItem(OAUTH_MERGE_KEY, mergeToken);
    else sessionStorage.removeItem(OAUTH_MERGE_KEY);

    const csrfState = `${provider}:${createOAuthNonce()}`;
    sessionStorage.setItem(OAUTH_STATE_KEY, csrfState);
    const redirectUri = `${window.location.origin}${window.location.pathname}`;

    if (provider === "github" && providers.github_client_id) {
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", providers.github_client_id);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", "read:user user:email");
      url.searchParams.set("state", csrfState);
      window.location.href = url.toString();
    } else if (provider === "discord" && providers.discord_client_id) {
      const url = new URL("https://discord.com/api/oauth2/authorize");
      url.searchParams.set("client_id", providers.discord_client_id);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", "identify email");
      url.searchParams.set("state", csrfState);
      window.location.href = url.toString();
    }
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setSettledRes(null);
    setHistory(null);
    void fetchLeaderboard(period);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newNameInput.trim();
    if (!trimmed) {
      setEditingName(false);
      return;
    }
    try {
      if (!user) {
        const res = await api.guestLogin(trimmed);
        setStoredToken(res.access_token);
        setUser(res.user);
      } else {
        const updated = await api.updateMyName(trimmed);
        setUser(updated);
      }
      setEditingName(false);
    } catch {
      setEditingName(false);
    }
  };

  const handleOpenShareCard = (streak: number, prizeMoney: string, wish?: string | null, timestampIso?: string) => {
    const url = generateRiskyDiceCardDataUrl({
      displayName: user?.display_name || "G.I. 玩家",
      streak,
      prizeMoney,
      wishText: wish,
      timestampIso,
      siteUrl: window.location.host || "hxh-risky-dice-simulator.vercel.app",
    });
    setShareCardStreak(streak);
    setShareCardUrl(url);
  };

  const handleDownloadShareCard = () => {
    if (!shareCardUrl) return;
    const a = document.createElement("a");
    a.href = shareCardUrl;
    a.download = `risky-dice-no025-${shareCardStreak}-streak.png`;
    a.click();
  };

  const handleNativeShareCard = async () => {
    if (!shareCardUrl) return;
    try {
      const res = await fetch(shareCardUrl);
      const blob = await res.blob();
      const file = new File([blob], `risky-dice-no025-${shareCardStreak}-streak.png`, { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `我在 No.025 風險骰子連擲 ${shareCardStreak} 個大吉！`,
          text: `從 $1 起手翻倍挑戰 GREED ISLAND 風險骰子，快來挑戰我的生存紀錄！`,
          files: [file],
        });
        return;
      }
    } catch {
      // Fallback to download
    }
    handleDownloadShareCard();
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwLoading(true);
    try {
      await api.changePassword(currentPwInput, newPwInput);
      setPwModalOpen(false);
      setCurrentPwInput("");
      setNewPwInput("");
      setAuthNotice("密碼已成功更新！");
      window.setTimeout(() => setAuthNotice(null), 4000);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : "修改密碼失敗");
    } finally {
      setPwLoading(false);
    }
  };

  const handleRoll = useCallback(async () => {
    if (isBusy) return;
    setRollError(null);
    setSettledRes(null);
    setIsRequesting(true);
    viewportRef.current?.beginLift();

    try {
      if (!user) {
        const guestRes = await api.guestLogin("");
        setStoredToken(guestRes.access_token);
        setUser(guestRes.user);
      }
      const serverRes = await api.rollDice(wishText);
      setPendingServerRes(serverRes);
      pendingResRef.current = serverRes;
      viewportRef.current?.rollDice(serverRes.result);
    } catch (err) {
      viewportRef.current?.prepareDice();
      setRollError(err instanceof Error ? err.message : "擲骰連線失敗，請稍後再試");
    } finally {
      setIsRequesting(false);
    }
  }, [isBusy, user, wishText]);

  const handleSettled = useCallback(() => {
    const res = pendingResRef.current;
    if (!res) return;

    triggerHaptic(res.result);
    setSettledRes(res);
    setUser((prev) =>
      prev
        ? {
            ...prev,
            current_streak: res.current_streak,
            best_streak: res.best_streak,
            current_prize_money: res.prize_money,
            best_prize_money: res.best_prize_money,
          }
        : prev
    );
    if (res.result === "daxiong") {
      diceAudio.playDaxiongDeath();
    } else {
      diceAudio.playDajiChime(res.current_streak);
    }
    if (drawerOpen === "leaderboard") {
      void fetchLeaderboard(period);
    }
    if (drawerOpen === "history") {
      void fetchHistory();
    }
  }, [drawerOpen, fetchHistory, fetchLeaderboard, period]);

  const handlePrepare = useCallback(() => {
    if (isBusy) return;
    setSettledRes(null);
    viewportRef.current?.prepareDice();
  }, [isBusy]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
      if (isTyping || drawerOpen || loginModalOpen || pwModalOpen || shareCardUrl) return;

      if (e.code === "Space") {
        e.preventDefault();
        void handleRoll();
      } else if (e.key === "h" || e.key === "H") {
        setDockCollapsed((c) => !c);
      } else if (e.key === "r" || e.key === "R") {
        handlePrepare();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, loginModalOpen, pwModalOpen, shareCardUrl, handlePrepare, handleRoll]);

  const currentPrize = user?.current_prize_money ?? "1";
  const nextPrize = computeNextPrize(currentPrize);
  const outcomeMeta = settledRes ? OUTCOME_META[settledRes.result] : null;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0D0B14] select-none">
      {/* Full-viewport 3D Risky Dice Stage (click tray to roll) */}
      <RiskyDiceViewport
        ref={viewportRef}
        finish={diceFinish}
        cameraPreset={cameraPreset}
        disabled={isBusy || Boolean(drawerOpen || loginModalOpen || pwModalOpen || shareCardUrl)}
        onPhaseChange={setPhase}
        onSettled={handleSettled}
        onStageClick={() => void handleRoll()}
      />

      {/* Crimson Death Vignette when Daxiong hits */}
      {settledRes?.is_dead && (
        <div className="pointer-events-none fixed inset-0 z-10 border-4 border-red-600/70 bg-[radial-gradient(circle,transparent_45%,rgba(180,15,25,0.45)_100%)] animate-pulse" />
      )}

      {/* Top Navigation Bar */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-3 border-b border-[#E8C36A]/15 bg-[#0E0B18]/90 px-4 py-3 backdrop-blur sm:px-7">
        <div className="pointer-events-auto flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="rounded border border-[#E8C36A]/50 bg-[#231A38] px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[#E8C36A]">
              No.025
            </span>
            <h1 className="font-display text-base font-bold tracking-wider text-[#F4EFE6] whitespace-nowrap sm:text-xl">
              風險骰子
            </h1>
          </div>
          <div className="hidden md:flex items-center gap-2.5 rounded-full border border-[#E8C36A]/25 bg-[#19132A] px-3.5 py-1 text-xs tabular-nums">
            <Flame
              className={`h-3.5 w-3.5 ${(user?.current_streak ?? 0) > 0 ? "text-[#E8C36A] animate-pulse" : "text-[#6D6085]"}`}
            />
            <span className="text-[#DFD5EE]">
              連大吉 <strong className="text-[#E8C36A]">{user?.current_streak ?? 0}</strong>
            </span>
            <span className="text-[#554970]">|</span>
            <span className="inline-flex items-center gap-1 text-[#34D399] font-bold">
              <Coins className="h-3.5 w-3.5" />
              {formatPrizeMoneyCompact(currentPrize)}
            </span>
            <span className="text-[#554970]">|</span>
            <span className="text-[#B8A9D1]">
              最佳 <strong className="text-[#F4EFE6]">{user?.best_streak ?? 0}</strong>
            </span>
          </div>
        </div>

        <nav className="pointer-events-auto flex items-center gap-2.5 sm:gap-4 text-xs sm:text-sm font-medium">
          <button
            type="button"
            onClick={() => setDrawerOpen("leaderboard")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8C36A]/25 bg-[#19132A] px-3 py-1.5 text-[#E8C36A] transition hover:border-[#E8C36A]/60"
          >
            <Trophy className="h-4 w-4" />
            <span>排行榜</span>
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen("history")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8C36A]/20 bg-[#151024] px-3 py-1.5 text-[#DFD5EE] transition hover:border-[#E8C36A]/50"
          >
            <History className="h-4 w-4" />
            <span className="hidden sm:inline">紀錄</span>
          </button>

          {user?.is_admin && (
            <button
              type="button"
              onClick={() => setDrawerOpen("admin")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8C36A]/45 bg-[#2A1E3D] px-3 py-1.5 text-[#E8C36A] transition hover:border-[#E8C36A]"
            >
              <Shield className="h-4 w-4" />
              <span className="hidden sm:inline">管理後台</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={muted ? "開啟音效" : "關閉音效"}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E8C36A]/20 bg-[#151024] px-2.5 text-xs text-[#DFD5EE] transition hover:border-[#E8C36A]/50"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {user && !user.is_guest ? (
            <div className="flex items-center gap-2 rounded-lg border border-[#E8C36A]/25 bg-[#151024] px-2.5 py-1 text-xs text-[#DFD5EE]">
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.display_name}
                  className="h-5 w-5 rounded-full border border-[#E8C36A]/40 object-cover"
                />
              ) : (
                <UserCheck className="h-3.5 w-3.5 text-[#E8C36A]" />
              )}
              {editingName ? (
                <form onSubmit={(e) => void handleRenameSubmit(e)}>
                  <input
                    type="text"
                    value={newNameInput}
                    onChange={(e) => setNewNameInput(e.target.value)}
                    maxLength={32}
                    autoFocus
                    onBlur={() => setEditingName(false)}
                    className="w-24 rounded border border-[#E8C36A] bg-[#0D0B14] px-1.5 py-0.5 text-xs text-[#F4EFE6] focus:outline-none"
                  />
                </form>
              ) : (
                <>
                  <span className="max-w-[92px] truncate">{user.display_name}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setNewNameInput(user.display_name);
                      setEditingName(true);
                    }}
                    title="修改暱稱"
                    className="text-[#9587B0] hover:text-[#E8C36A]"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                </>
              )}
              {user.has_password && (
                <button
                  type="button"
                  onClick={() => {
                    setPwError(null);
                    setPwModalOpen(true);
                  }}
                  title="修改密碼"
                  className="text-[#9587B0] hover:text-[#E8C36A]"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                </button>
              )}
              <button type="button" onClick={handleLogout} title="登出" className="text-[#9587B0] hover:text-white">
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="hidden sm:flex items-center gap-1.5 rounded-lg border border-[#E8C36A]/20 bg-[#151024] px-2.5 py-1 text-xs text-[#DFD5EE]">
                {editingName ? (
                  <form onSubmit={(e) => void handleRenameSubmit(e)}>
                    <input
                      type="text"
                      value={newNameInput}
                      onChange={(e) => setNewNameInput(e.target.value)}
                      placeholder="輸入暱稱"
                      maxLength={32}
                      autoFocus
                      onBlur={() => setEditingName(false)}
                      className="w-24 rounded border border-[#E8C36A] bg-[#0D0B14] px-1.5 py-0.5 text-xs text-[#F4EFE6] focus:outline-none"
                    />
                  </form>
                ) : (
                  <>
                    <span className="max-w-[88px] truncate">{user?.display_name ?? "訪客"}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNewNameInput(user?.display_name ?? "");
                        setEditingName(true);
                      }}
                      title="修改訪客暱稱"
                      className="text-[#9587B0] hover:text-[#E8C36A]"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLoginModalOpen(true)}
                className="rounded-lg bg-[#7C3AED] px-3.5 py-1.5 text-xs font-bold text-white shadow transition hover:bg-[#6D28D9]"
              >
                登入
              </button>
            </div>
          )}
        </nav>
      </header>

      {/* Top-Center Floating Result & Banners */}
      <div className="pointer-events-none fixed inset-x-0 top-16 z-20 flex flex-col items-center px-4 pt-3">
        {marqueeBanner && (
          <div className="pointer-events-auto mb-2 flex items-center gap-2 rounded-full border border-[#E8C36A]/70 bg-gradient-to-r from-[#2E1065]/95 via-[#5B21B6]/95 to-[#2E1065]/95 px-5 py-2 text-xs font-bold text-[#FEF3C7] shadow-2xl backdrop-blur animate-pulse">
            <Sparkles className="h-4 w-4 text-[#E8C36A]" />
            <span>
              全服快報：「{marqueeBanner.display_name}」達成 {marqueeBanner.streak} 連大吉（
              {formatPrizeMoneyCompact(marqueeBanner.prize_money)}）！
            </span>
          </div>
        )}

        {serverWaking && (
          <div className="pointer-events-auto mb-2 flex items-center gap-2 rounded-xl border border-[#E8C36A]/45 bg-[#19132A]/95 px-4 py-2 text-xs text-[#DFD5EE] shadow-xl">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E8C36A]" />
            <span>正在喚醒 G.I. 雲端伺服器（首次開啟約需 20–40 秒）…</span>
          </div>
        )}

        {authNotice && (
          <div className="pointer-events-auto mb-2 rounded-xl border border-emerald-400/40 bg-emerald-950/90 px-4 py-2 text-xs font-medium text-emerald-100 shadow-xl">
            {authNotice}
          </div>
        )}

        {settledRes && outcomeMeta && (
          <div
            className={`pointer-events-auto relative max-w-lg rounded-xl border px-5 py-2.5 text-center shadow-2xl backdrop-blur ${
              settledRes.is_dead
                ? "border-red-500/70 bg-[#26090D]/92"
                : "border-[#E8C36A]/35 bg-[#171224]/88"
            }`}
            role="status"
            aria-live="polite"
          >
            <button
              type="button"
              onClick={() => setSettledRes(null)}
              aria-label="關閉結果提示"
              className="absolute right-2.5 top-2.5 text-[#9587B0] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 pr-4">
              {settledRes.is_dead && <Skull className="h-6 w-6 text-red-500 animate-bounce" />}
              <span
                className="font-display text-2xl font-black tracking-widest sm:text-3xl"
                style={{ color: outcomeMeta.accentHex }}
              >
                {settledRes.result_label}
              </span>
              {settledRes.current_streak > 0 && (
                <span
                  className="text-xs font-semibold tabular-nums text-[#34D399]"
                  title={formatPrizeMoney(settledRes.prize_money)}
                >
                  · {settledRes.current_streak} 連大吉（{formatPrizeMoneyCompact(settledRes.prize_money)}）
                </span>
              )}
              {settledRes.is_new_personal_best && (
                <span className="rounded-full bg-[#7C3AED] px-2 py-0.5 text-[11px] font-bold text-white">
                  破個人紀錄！
                </span>
              )}
              {settledRes.ended_streak !== null && settledRes.ended_prize_money && (
                <span
                  className="text-xs text-red-200"
                  title={formatPrizeMoney(settledRes.ended_prize_money)}
                >
                  · 死亡結算：{settledRes.ended_streak} 連大吉（最高 {formatPrizeMoneyCompact(settledRes.ended_prize_money)}）
                </span>
              )}
            </div>

            {(settledRes.current_streak >= 5 || (settledRes.ended_streak ?? 0) >= 5) && (
              <button
                type="button"
                onClick={() =>
                  handleOpenShareCard(
                    Math.max(settledRes.current_streak, settledRes.ended_streak ?? 0),
                    settledRes.current_streak >= (settledRes.ended_streak ?? 0)
                      ? settledRes.prize_money
                      : settledRes.ended_prize_money || "1",
                    settledRes.wish_text,
                    settledRes.created_at
                  )
                }
                className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#E8C36A]/60 bg-[#2A1E47] px-3.5 py-1 text-xs font-bold text-[#FCE9B5] shadow transition hover:bg-[#3A2861]"
              >
                <Share2 className="h-3.5 w-3.5" />
                生成 No.025 認證卡
              </button>
            )}
          </div>
        )}

        {rollError && (
          <div className="pointer-events-auto mt-2 rounded-lg border border-red-400/40 bg-red-950/90 px-4 py-2 text-xs text-red-100">
            {rollError}
          </div>
        )}
      </div>

      {/* Bottom Floating Control Dock */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center px-3 pb-4 sm:px-6 sm:pb-6">
        <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-[#E8C36A]/30 bg-[#140F22]/92 p-3.5 shadow-2xl backdrop-blur-md">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#B8A9D1] tabular-nums">
              <span title={formatPrizeMoney(currentPrize)}>
                目前金額 <strong className="text-[#34D399] text-sm">{formatPrizeMoneyCompact(currentPrize)}</strong>
              </span>
              <span className="text-[#554970]">→</span>
              <span title={formatPrizeMoney(nextPrize)}>
                下一擲 <strong className="text-[#E8C36A]">{formatPrizeMoneyCompact(nextPrize)}</strong>
              </span>
              <span className="text-[#554970]">·</span>
              <span>
                連勝 <strong className="text-[#F4EFE6]">{user?.current_streak ?? 0}</strong> / 最佳{" "}
                <strong className="text-[#F4EFE6]">{user?.best_streak ?? 0}</strong>
              </span>
              {(!user || user.is_guest) && (
                <span className="text-[#E8C36A]/90">（訪客模式・不列入排行榜）</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDockCollapsed((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-[#9587B0] hover:text-[#F4EFE6]"
            >
              {dockCollapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              {dockCollapsed ? "展開設定" : "收合"}
            </button>
          </div>

          {!dockCollapsed && (
            <div className="mb-3 space-y-2.5">
              <input
                type="text"
                value={wishText}
                onChange={(e) => setWishText(e.target.value)}
                placeholder="賭注宣言 / 目標金額（選填，例如：拼到 20 連大吉拿一百萬！）"
                maxLength={200}
                className="w-full rounded-xl border border-[#E8C36A]/25 bg-[#0D0B14] px-3.5 py-2 text-xs text-[#F4EFE6] placeholder-[#6E6089] focus:border-[#E8C36A] focus:outline-none sm:text-sm"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#9587B0]">骰體：</span>
                  {DICE_FINISHES.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDiceFinish(f.id)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 transition ${
                        diceFinish === f.id
                          ? "border-[#E8C36A] bg-[#261D3D] text-[#F4EFE6]"
                          : "border-[#E8C36A]/15 bg-[#151024] text-[#B8A9D1] hover:text-[#F4EFE6]"
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: f.swatch }} />
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <Camera className="h-3.5 w-3.5 text-[#9587B0]" />
                  {CAMERA_PRESETS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setCameraPreset(c.id);
                        viewportRef.current?.setCameraPreset(c.id);
                      }}
                      className={`rounded-lg border px-2 py-1 transition ${
                        cameraPreset === c.id
                          ? "border-[#E8C36A] bg-[#261D3D] text-[#F4EFE6]"
                          : "border-[#E8C36A]/15 bg-[#151024] text-[#B8A9D1] hover:text-[#F4EFE6]"
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Primary Actions */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrepare}
              disabled={isBusy}
              title="重新舉起風險骰子 (R)"
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#E8C36A]/30 bg-[#1D1630] px-3.5 text-xs font-semibold text-[#DFD5EE] transition hover:border-[#E8C36A]/60 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="hidden sm:inline">重舉</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRoll()}
              disabled={isBusy}
              className="flex-1 h-11 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#7C3AED] to-[#5B21B6] text-sm font-extrabold tracking-widest text-[#F4EFE6] shadow-lg border border-[#E8C36A]/45 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60 sm:text-base"
            >
              {isBusy ? "擲出風險骰子中..." : "擲出風險骰子"}
            </button>
          </div>
        </div>
      </div>

      {/* Login Modal */}
      {loginModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-md rounded-2xl border border-[#E8C36A]/40 bg-[#171224] p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => setLoginModalOpen(false)}
              className="absolute right-4 top-4 text-[#9587B0] hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="font-display text-xl font-bold text-[#F4EFE6]">
              {authMode === "login" ? "登入 G.I. 帳號" : "註冊新帳號"}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#B8A9D1]">
              與「臺灣擲筊模擬器」共用同一個帳號資料庫！直接用原本的帳號登入即可上榜與保存戰績。
            </p>

            {user?.is_guest && (user.current_streak > 0 || user.best_streak > 0) && (
              <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-xl border border-[#E8C36A]/40 bg-[#231B38] px-3.5 py-2.5 text-xs text-[#FCE9B5]">
                <input
                  type="checkbox"
                  checked={mergeGuestChecked}
                  onChange={(e) => setMergeGuestChecked(e.target.checked)}
                  className="h-4 w-4 accent-[#E8C36A]"
                />
                <span>
                  無縫轉正：合併訪客戰績（目前 {user.current_streak} 連 / 最佳 {user.best_streak} 連）
                </span>
              </label>
            )}

            <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-[#E8C36A]/20 bg-[#100C1A] p-1">
              {(["login", "register"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setAuthMode(m);
                    setAuthError(null);
                  }}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                    authMode === m ? "bg-[#7C3AED] text-white" : "text-[#B8A9D1] hover:text-white"
                  }`}
                >
                  {m === "login" ? "帳號登入" : "註冊帳號"}
                </button>
              ))}
            </div>

            <form onSubmit={(e) => void handlePasswordAuthSubmit(e)} className="mt-3.5 flex flex-col gap-2.5">
              <input
                type="text"
                required
                minLength={3}
                maxLength={64}
                value={accountInput}
                onChange={(e) => setAccountInput(e.target.value)}
                placeholder="帳號或 Email（至少 3 字元）"
                className="rounded-xl border border-[#E8C36A]/30 bg-[#0D0B14] px-3.5 py-2.5 text-sm text-[#F4EFE6] placeholder-[#6E6089] focus:border-[#E8C36A] focus:outline-none"
              />
              {authMode === "register" && (
                <input
                  type="text"
                  maxLength={32}
                  value={nicknameInput}
                  onChange={(e) => setNicknameInput(e.target.value)}
                  placeholder="排行榜顯示暱稱（選填）"
                  className="rounded-xl border border-[#E8C36A]/30 bg-[#0D0B14] px-3.5 py-2.5 text-sm text-[#F4EFE6] placeholder-[#6E6089] focus:border-[#E8C36A] focus:outline-none"
                />
              )}
              <input
                type="password"
                required
                minLength={authMode === "register" ? 6 : 1}
                maxLength={128}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder={authMode === "register" ? "設定密碼（至少 6 字元）" : "密碼"}
                className="rounded-xl border border-[#E8C36A]/30 bg-[#0D0B14] px-3.5 py-2.5 text-sm text-[#F4EFE6] placeholder-[#6E6089] focus:border-[#E8C36A] focus:outline-none"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="mt-1 rounded-xl bg-[#7C3AED] py-2.5 text-sm font-bold text-white transition hover:bg-[#6D28D9] disabled:opacity-50"
              >
                {authLoading ? "處理中..." : authMode === "login" ? "登入" : "立即註冊並登入"}
              </button>
            </form>

            {(GOOGLE_CLIENT_ID || providers.github_client_id || providers.discord_client_id) && (
              <>
                <div className="my-4 flex items-center gap-3 text-[11px] text-[#9587B0]">
                  <div className="h-px flex-1 bg-[#E8C36A]/20" />
                  <span>或使用第三方快速登入</span>
                  <div className="h-px flex-1 bg-[#E8C36A]/20" />
                </div>

                <div className="mx-auto flex w-full max-w-[320px] flex-col items-center gap-2.5">
                  {GOOGLE_CLIENT_ID && (
                    <div className="flex w-full justify-center overflow-hidden rounded-full">
                      <GoogleLogin
                        theme="filled_black"
                        shape="pill"
                        size="large"
                        width="320"
                        text="signin_with"
                        onSuccess={(cred) => void handleGoogleSuccess(cred.credential)}
                        onError={() => setAuthError("Google 登入視窗取消或發生錯誤")}
                      />
                    </div>
                  )}
                  {providers.github_client_id && (
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => handleStartOAuthRedirect("github")}
                      className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-[#202124] px-4 text-sm font-medium text-[#F4EFE6] hover:border-[#E8C36A]/50"
                    >
                      使用 GitHub 登入
                    </button>
                  )}
                  {providers.discord_client_id && (
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => handleStartOAuthRedirect("discord")}
                      className="flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#5865F2] px-4 text-sm font-medium text-white hover:bg-[#4752C4]"
                    >
                      使用 Discord 登入
                    </button>
                  )}
                </div>
              </>
            )}

            {authError && <p className="mt-3 text-center text-xs text-red-400">{authError}</p>}
          </div>
        </div>
      )}

      {/* Drawer Modal: Leaderboard / History / Admin */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm">
          <div
            className={`relative flex w-full flex-col rounded-2xl border border-[#E8C36A]/40 bg-[#140F22] p-5 shadow-2xl ${
              drawerOpen === "admin" ? "max-w-5xl h-[86vh]" : "max-w-lg max-h-[86vh]"
            }`}
          >
            <div className="mb-4 flex shrink-0 items-center justify-between border-b border-[#E8C36A]/20 pb-3">
              <div className="flex items-center gap-4">
                {(["leaderboard", "history"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setDrawerOpen(t)}
                    className={`text-sm font-bold pb-1 transition ${
                      drawerOpen === t
                        ? "border-b-2 border-[#E8C36A] text-[#F4EFE6]"
                        : "text-[#9587B0] hover:text-[#F4EFE6]"
                    }`}
                  >
                    {t === "leaderboard" ? "生存排行榜" : "個人戰績"}
                  </button>
                ))}
                {user?.is_admin && (
                  <button
                    type="button"
                    onClick={() => setDrawerOpen("admin")}
                    className={`text-sm font-bold pb-1 transition ${
                      drawerOpen === "admin"
                        ? "border-b-2 border-[#E8C36A] text-[#E8C36A]"
                        : "text-[#9587B0] hover:text-[#E8C36A]"
                    }`}
                  >
                    管理後台
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(null)}
                className="text-[#9587B0] hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {drawerOpen === "leaderboard" ? (
              <LeaderboardPanel
                period={period}
                onChangePeriod={setPeriod}
                data={leaderboard}
                loading={lbLoading}
                currentUserId={user?.id ?? null}
                onRefresh={() => void fetchLeaderboard(period)}
              />
            ) : drawerOpen === "admin" && user?.is_admin ? (
              <AdminPanel currentUserId={user.id} onMutated={() => void fetchLeaderboard(period)} />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1 gi-scroll text-xs">
                {history ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
                      <div className="rounded-xl border border-[#E8C36A]/20 bg-[#1B142E] p-2.5">
                        <div className="text-[11px] text-[#9587B0]">總擲骰次數</div>
                        <div className="mt-1 text-lg font-bold text-[#F4EFE6]">{history.stats.total_rolls}</div>
                      </div>
                      <div className="rounded-xl border border-[#E8C36A]/20 bg-[#1B142E] p-2.5">
                        <div className="text-[11px] text-[#E8C36A]">大吉（存活）</div>
                        <div className="mt-1 text-lg font-bold text-[#E8C36A]">{history.stats.daji_count}</div>
                      </div>
                      <div className="rounded-xl border border-red-500/25 bg-[#231018] p-2.5">
                        <div className="text-[11px] text-red-300">大凶（死亡）</div>
                        <div className="mt-1 text-lg font-bold text-red-400">{history.stats.daxiong_count}</div>
                      </div>
                    </div>

                    <div>
                      <h3 className="mb-2 font-semibold text-[#E8C36A]">個人歷史最高連勝（已結算）</h3>
                      {history.top_streaks.length > 0 ? (
                        <div className="space-y-1.5">
                          {history.top_streaks.map((rec) => (
                            <div
                              key={rec.id}
                              className="flex items-center justify-between rounded-xl border border-[#E8C36A]/15 bg-[#171224] px-3 py-2"
                            >
                              <div>
                                <span className="font-bold text-[#E8C36A]">{rec.streak_count} 連大吉</span>
                                <span className="ml-2 text-[#34D399] font-semibold">
                                  {formatPrizeMoneyCompact(rec.prize_money)}
                                </span>
                                <div className="text-[11px] text-[#9587B0] mt-0.5 flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {formatTaipeiTime(rec.achieved_at)}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenShareCard(rec.streak_count, rec.prize_money, rec.wish_text, rec.achieved_at)
                                }
                                className="rounded-lg border border-[#E8C36A]/35 px-2.5 py-1 text-[11px] text-[#FCE9B5] hover:bg-[#2A1E47]"
                              >
                                認證卡
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[#9587B0]">尚無死亡結算紀錄。</p>
                      )}
                    </div>

                    <div>
                      <h3 className="mb-2 font-semibold text-[#DFD5EE]">最近 20 次擲骰紀錄</h3>
                      <div className="space-y-1">
                        {history.recent_rolls.map((log) => (
                          <div
                            key={log.id}
                            className="flex items-center justify-between rounded-lg bg-[#171224] px-3 py-1.5 tabular-nums"
                          >
                            <span className={log.result === "daji" ? "text-[#E8C36A] font-semibold" : "text-red-400 font-bold"}>
                              {OUTCOME_LABEL[log.result]}
                            </span>
                            <span className="text-[#34D399]">
                              {log.streak_after > 0 ? `${log.streak_after}連 (${formatPrizeMoneyCompact(log.prize_money_after)})` : "歸零"}
                            </span>
                            <span className="text-[11px] text-[#9587B0]">{formatTaipeiTime(log.created_at, true)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="py-10 text-center text-[#9587B0]">開始擲骰後即可查看個人戰績！</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Share Card Modal */}
      {shareCardUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="relative flex w-full max-w-sm flex-col items-center rounded-2xl border border-[#E8C36A]/50 bg-[#171224] p-5 shadow-2xl">
            <button
              type="button"
              onClick={() => setShareCardUrl(null)}
              className="absolute right-3.5 top-3.5 text-[#9587B0] hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <img src={shareCardUrl} alt="No.025 風險骰子認證卡" className="w-full rounded-xl border border-[#E8C36A]/40 shadow-lg" />
            <div className="mt-4 flex w-full gap-2">
              <button
                type="button"
                onClick={handleDownloadShareCard}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8C36A]/40 bg-[#231B38] py-2.5 text-xs font-bold text-[#FCE9B5]"
              >
                <Download className="h-4 w-4" />
                下載圖片
              </button>
              <button
                type="button"
                onClick={() => void handleNativeShareCard()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#7C3AED] py-2.5 text-xs font-bold text-white"
              >
                <Share2 className="h-4 w-4" />
                分享戰績
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {pwModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-sm rounded-2xl border border-[#E8C36A]/40 bg-[#171224] p-6 shadow-2xl">
            <button
              type="button"
              onClick={() => setPwModalOpen(false)}
              className="absolute right-4 top-4 text-[#9587B0] hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="font-display text-lg font-bold text-[#F4EFE6]">修改密碼</h2>
            <form onSubmit={(e) => void handleChangePasswordSubmit(e)} className="mt-4 flex flex-col gap-3">
              <input
                type="password"
                required
                value={currentPwInput}
                onChange={(e) => setCurrentPwInput(e.target.value)}
                placeholder="目前密碼"
                className="rounded-xl border border-[#E8C36A]/30 bg-[#0D0B14] px-3.5 py-2 text-sm text-[#F4EFE6]"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newPwInput}
                onChange={(e) => setNewPwInput(e.target.value)}
                placeholder="新密碼（至少 6 字元）"
                className="rounded-xl border border-[#E8C36A]/30 bg-[#0D0B14] px-3.5 py-2 text-sm text-[#F4EFE6]"
              />
              {pwError && <p className="text-xs text-red-400">{pwError}</p>}
              <button
                type="submit"
                disabled={pwLoading}
                className="rounded-xl bg-[#7C3AED] py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {pwLoading ? "更新中..." : "確認修改"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
