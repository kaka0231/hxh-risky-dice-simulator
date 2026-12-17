import { Clock, Crown, Flame, RefreshCw, Trophy } from "lucide-react";
import type { LeaderboardEntry, LeaderboardPeriod, LeaderboardResponse } from "../lib/api";
import { formatPrizeMoneyCompact } from "../types/dice";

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
    return "";
  }
}

interface LeaderboardPanelProps {
  period: LeaderboardPeriod;
  onChangePeriod: (period: LeaderboardPeriod) => void;
  data: LeaderboardResponse | null;
  loading: boolean;
  currentUserId: number | null;
  onRefresh: () => void;
}

const TABS: { id: LeaderboardPeriod; label: string }[] = [
  { id: "daily", label: "每日榜" },
  { id: "weekly", label: "週榜" },
  { id: "all_time", label: "累積榜" },
];

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#E8C36A] text-[#140E21] shadow">
        <Crown className="h-4 w-4" />
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#B8A9D1]/30 text-[#F4EFE6] font-bold text-xs">
        2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#A86B38]/50 text-[#F4EFE6] font-bold text-xs">
        3
      </span>
    );
  }
  return <span className="inline-flex h-7 w-7 items-center justify-center text-sm font-semibold text-[#8C7FA6]">{rank}</span>;
}

function EntryRow({ entry, isMe }: { entry: LeaderboardEntry; isMe: boolean }) {
  return (
    <div
      className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 transition ${
        isMe
          ? "border border-[#E8C36A]/70 bg-[#2A2042] shadow-sm"
          : "border border-[#E8C36A]/15 bg-[#171224] hover:bg-[#201833]"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <RankBadge rank={entry.rank} />
        {entry.avatar_url ? (
          <img src={entry.avatar_url} alt={entry.display_name} className="h-8 w-8 rounded-full border border-[#E8C36A]/40 object-cover" />
        ) : (
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#6D28D9]/45 text-xs font-bold text-[#F4EFE6] border border-[#E8C36A]/25">
            {entry.display_name.slice(0, 1)}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-[#F4EFE6]">{entry.display_name}</span>
            {isMe && <span className="rounded bg-[#10B981] px-1.5 py-0.5 text-[10px] font-bold text-[#091812]">你</span>}
            {entry.is_guest && <span className="rounded bg-[#261D38] px-1.5 py-0.5 text-[10px] text-[#B8A9D1]">訪客</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
            {entry.is_active_streak && (
              <span className="inline-flex items-center gap-1 font-medium text-[#E8C36A]">
                <Flame className="h-3 w-3 animate-pulse" /> 生存挑戰中
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-[#9587B0] tabular-nums">
              <Clock className="h-3 w-3" />
              {formatTaipeiTime(entry.achieved_at)}
            </span>
          </div>
        </div>
      </div>

      <div className="text-right shrink-0 pl-2 tabular-nums">
        <div>
          <span className="text-base font-extrabold text-[#E8C36A]">{entry.best_streak}</span>
          <span className="ml-1 text-xs font-medium text-[#B8A9D1]">連大吉</span>
        </div>
        <div className="text-[11px] font-semibold text-[#34D399]">
          {formatPrizeMoneyCompact(entry.best_prize_money)}
        </div>
      </div>
    </div>
  );
}

export function LeaderboardPanel({
  period,
  onChangePeriod,
  data,
  loading,
  currentUserId,
  onRefresh,
}: LeaderboardPanelProps) {
  return (
    <div className="flex flex-col">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-[#E8C36A]" />
          <span className="text-sm font-semibold text-[#F4EFE6]">{data?.period_label ?? "生存排行榜"}</span>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E8C36A]/25 bg-[#201833] px-2.5 py-1 text-xs font-medium text-[#DFD5EE] hover:border-[#E8C36A]/55 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          更新
        </button>
      </div>

      <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-xl bg-[#100C1A] p-1 border border-[#E8C36A]/15">
        {TABS.map((tab) => {
          const active = period === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangePeriod(tab.id)}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                active ? "bg-[#7C3AED] text-[#F4EFE6] shadow" : "text-[#B8A9D1] hover:text-[#F4EFE6]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <p className="mb-3 text-[11px] text-[#9587B0]">
        統計時區：{data?.timezone ?? "Asia/Taipei (UTC+8)"}（同帳號與擲筊模擬器互通）
      </p>

      <div className="flex flex-col gap-2 max-h-[50vh] overflow-y-auto pr-1 gi-scroll">
        {loading && !data ? (
          <div className="py-10 text-center text-sm text-[#9587B0]">排行榜載入中...</div>
        ) : data && data.entries.length > 0 ? (
          data.entries.map((entry) => (
            <EntryRow key={`${entry.user_id}-${entry.rank}`} entry={entry} isMe={entry.user_id === currentUserId} />
          ))
        ) : (
          <div className="rounded-xl border border-dashed border-[#E8C36A]/25 py-10 text-center text-sm text-[#9587B0]">
            目前還沒有上榜紀錄，快來挑戰 No.025 風險骰子！
          </div>
        )}
      </div>

      {data?.my_rank && !data.entries.some((e) => e.user_id === data.my_rank?.user_id) && (
        <div className="mt-3 border-t border-[#E8C36A]/20 pt-3">
          <p className="mb-1.5 text-xs font-semibold text-[#B8A9D1]">你的目前名次</p>
          <EntryRow entry={data.my_rank} isMe />
        </div>
      )}
    </div>
  );
}
