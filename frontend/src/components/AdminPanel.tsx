import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type AdminStats, type AdminStreakItem, type AdminUserItem } from "../lib/api";
import { formatPrizeMoneyCompact } from "../types/dice";

interface AdminPanelProps {
  currentUserId: number;
  onMutated: () => void;
}

const PAGE_SIZE = 20;

function formatTaipeiTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-TW", {
      timeZone: "Asia/Taipei",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function AdminPanel({ currentUserId, onMutated }: AdminPanelProps) {
  const [userType, setUserType] = useState<"registered" | "guest">("registered");
  const [tab, setTab] = useState<"streaks" | "users">("streaks");
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [visibility, setVisibility] = useState<"all" | "visible" | "hidden">("all");
  const [sort, setSort] = useState<"streak_desc" | "newest">("streak_desc");
  const [page, setPage] = useState(1);

  const [streaks, setStreaks] = useState<AdminStreakItem[]>([]);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedQuery(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === "streaks") {
        const res = await api.getAdminStreaks({
          user_type: userType,
          q: appliedQuery,
          visibility: userType === "registered" ? visibility : "all",
          sort,
          page,
          page_size: PAGE_SIZE,
        });
        setStreaks(res.items);
        setTotal(res.total);
        setTotalPages(res.total_pages);
        setStats(res.stats);
      } else {
        const res = await api.getAdminUsers({
          user_type: userType,
          q: appliedQuery,
          visibility: userType === "registered" ? visibility : "all",
          sort,
          page,
          page_size: PAGE_SIZE,
        });
        setUsers(res.items);
        setTotal(res.total);
        setTotalPages(res.total_pages);
        setStats(res.stats);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "載入管理資料失敗");
    } finally {
      setLoading(false);
    }
  }, [userType, tab, appliedQuery, visibility, sort, page]);

  useEffect(() => {
    setSelectedIds([]);
    void loadData();
  }, [loadData]);

  const runAction = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await loadData();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失敗");
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#DFD5EE]">
          <Shield className="h-4 w-4 text-[#E8C36A]" />
          <span className="font-bold">風險骰子管理後台</span>
          {stats && (
            <span className="text-[#9587B0]">
              正式玩家 {stats.registered_users} · 結算紀錄 {stats.registered_streaks} · 訪客 {stats.guest_users}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E8C36A]/25 bg-[#201833] px-2.5 py-1 text-xs text-[#DFD5EE] hover:border-[#E8C36A]/60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          重整
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex rounded-lg border border-[#E8C36A]/20 bg-[#100C1A] p-0.5">
          {(["streaks", "users"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 font-semibold ${
                tab === t ? "bg-[#7C3AED] text-white" : "text-[#9587B0]"
              }`}
            >
              {t === "streaks" ? "連勝紀錄" : "玩家帳號"}
            </button>
          ))}
        </div>

        <div className="flex rounded-lg border border-[#E8C36A]/20 bg-[#100C1A] p-0.5">
          {(["registered", "guest"] as const).map((ut) => (
            <button
              key={ut}
              type="button"
              onClick={() => {
                setUserType(ut);
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 font-semibold ${
                userType === ut ? "bg-[#2A2042] text-[#E8C36A]" : "text-[#9587B0]"
              }`}
            >
              {ut === "registered" ? "正式帳號" : "訪客"}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[160px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#9587B0]" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜尋暱稱或 Email..."
            className="w-full rounded-lg border border-[#E8C36A]/20 bg-[#100C1A] py-1.5 pl-8 pr-3 text-xs text-[#F4EFE6] focus:border-[#E8C36A] focus:outline-none"
          />
        </div>

        <select
          value={visibility}
          onChange={(e) => setVisibility(e.target.value as "all" | "visible" | "hidden")}
          className="rounded-lg border border-[#E8C36A]/20 bg-[#100C1A] px-2 py-1.5 text-xs text-[#DFD5EE]"
        >
          <option value="all">全部狀態</option>
          <option value="visible">公開上榜</option>
          <option value="hidden">已隱藏</option>
        </select>

        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as "streak_desc" | "newest")}
          className="rounded-lg border border-[#E8C36A]/20 bg-[#100C1A] px-2 py-1.5 text-xs text-[#DFD5EE]"
        >
          <option value="streak_desc">連勝最高</option>
          <option value="newest">最新建立</option>
        </select>
      </div>

      {selectedIds.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-[#E8C36A]/35 bg-[#241B38] px-3 py-1.5 text-xs">
          <span className="text-[#E8C36A]">已選取 {selectedIds.length} 筆</span>
          <button
            type="button"
            onClick={() =>
              void runAction(() =>
                tab === "streaks"
                  ? api.adminBatchHideStreaks(selectedIds, true)
                  : api.adminBatchHideUsers(selectedIds, true)
              )
            }
            className="rounded bg-[#7C3AED] px-2 py-0.5 text-white"
          >
            批次隱藏
          </button>
          <button
            type="button"
            onClick={() =>
              void runAction(() =>
                tab === "streaks"
                  ? api.adminBatchHideStreaks(selectedIds, false)
                  : api.adminBatchHideUsers(selectedIds, false)
              )
            }
            className="rounded bg-[#10B981] px-2 py-0.5 text-[#081A13] font-semibold"
          >
            批次恢復
          </button>
        </div>
      )}

      {error && <div className="rounded-lg bg-red-950/80 px-3 py-2 text-xs text-red-200">{error}</div>}

      <div className="min-h-0 flex-1 overflow-y-auto gi-scroll space-y-1.5 pr-1">
        {tab === "streaks"
          ? streaks.map((rec) => (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#E8C36A]/15 bg-[#171224] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(rec.id)}
                    onChange={() => toggleSelect(rec.id)}
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#F4EFE6] truncate">
                      {rec.display_name}{" "}
                      <span className="text-[#E8C36A]">{rec.streak_count} 連大吉</span>{" "}
                      <span className="text-[#34D399]">({formatPrizeMoneyCompact(rec.prize_money)})</span>
                    </div>
                    <div className="text-[11px] text-[#9587B0]">
                      {formatTaipeiTime(rec.achieved_at)} · {rec.ended_by}
                      {rec.is_hidden && " · [已隱藏]"}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void runAction(() => api.adminToggleHideStreak(rec.id))}
                    className="rounded border border-[#E8C36A]/25 p-1 text-[#DFD5EE] hover:border-[#E8C36A]"
                    title="切換隱藏"
                  >
                    {rec.is_hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAction(() => api.adminDeleteStreak(rec.id))}
                    className="rounded border border-red-500/35 p-1 text-red-300 hover:bg-red-950"
                    title="刪除紀錄"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          : users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#E8C36A]/15 bg-[#171224] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(u.id)}
                    onChange={() => toggleSelect(u.id)}
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#F4EFE6] truncate">
                      {u.display_name} {u.is_hidden && <span className="text-red-400">[已隱藏]</span>}
                    </div>
                    <div className="text-[11px] text-[#9587B0]">
                      進行中 {u.current_streak} · 最佳 {u.best_streak} ({formatPrizeMoneyCompact(u.best_prize_money)})
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void runAction(() => api.adminResetStreak(u.id))}
                    className="rounded border border-[#E8C36A]/25 p-1 text-[#DFD5EE] hover:border-[#E8C36A]"
                    title="歸零風險骰子目前連勝"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAction(() => api.adminToggleHideUser(u.id))}
                    className="rounded border border-[#E8C36A]/25 p-1 text-[#DFD5EE] hover:border-[#E8C36A]"
                    title="切換隱藏"
                  >
                    {u.is_hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                  {u.id !== currentUserId && (
                    <button
                      type="button"
                      onClick={() => void runAction(() => api.adminDeleteUser(u.id))}
                      className="rounded border border-red-500/35 p-1 text-red-300 hover:bg-red-950"
                      title="刪除共用帳號"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
      </div>

      <div className="flex items-center justify-between border-t border-[#E8C36A]/15 pt-2 text-xs text-[#9587B0]">
        <span>
          共 {total} 筆 · 第 {page}/{totalPages} 頁
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-[#E8C36A]/20 p-1 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded border border-[#E8C36A]/20 p-1 disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
