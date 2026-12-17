export type DiceFinish = "ichiban" | "greed" | "phantom";
export type CameraPreset = "angled" | "top" | "close";
export type RollPhase = "idle_held" | "lifting" | "tossing" | "settling" | "settled";
export type DiceOutcomeType = "daji" | "daxiong";

export interface DiceFinishOption {
  id: DiceFinish;
  label: string;
  swatch: string;
  bodyHex: string;
  edgeHex: string;
  textHex: string;
}

export const DICE_FINISHES: DiceFinishOption[] = [
  {
    id: "ichiban",
    label: "一番賞原版黑",
    swatch: "#1F2126",
    bodyHex: "#1F2126",
    edgeHex: "#2F323A",
    textHex: "#F4F4F0",
  },
  {
    id: "greed",
    label: "G.I. 翡翠金",
    swatch: "#145342",
    bodyHex: "#145342",
    edgeHex: "#E8C36A",
    textHex: "#FCE9B5",
  },
  {
    id: "phantom",
    label: "象牙典藏版",
    swatch: "#EAE0C8",
    bodyHex: "#EDE4CF",
    edgeHex: "#C9A14A",
    textHex: "#1B1528",
  },
];

export const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: "angled", label: "經典斜視" },
  { id: "top", label: "俯視檢視" },
  { id: "close", label: "特寫近景" },
];

export const OUTCOME_META: Record<
  DiceOutcomeType,
  { title: string; alias: string; accentHex: string }
> = {
  daji: {
    title: "大吉",
    alias: "19/20 存活・獎金 ×2",
    accentHex: "#E8C36A",
  },
  daxiong: {
    title: "大凶",
    alias: "1/20 死亡・本輪終結",
    accentHex: "#EF4444",
  },
};

/** Format arbitrary-precision prize money string ($1, $2, $4, ... $2^n) with commas. */
export function formatPrizeMoney(raw: string | number | bigint): string {
  try {
    const val = typeof raw === "bigint" ? raw : BigInt(raw);
    const str = val.toString();
    return `$${str.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  } catch {
    return "$1";
  }
}

/** Compact prize money formatter for tight UI slots ($1,024 / $1.05M / $1.07B / $2^64). */
export function formatPrizeMoneyCompact(raw: string | number | bigint): string {
  try {
    const val = typeof raw === "bigint" ? raw : BigInt(raw);
    if (val < 1_000_000n) {
      return formatPrizeMoney(val);
    }
    const units: [bigint, string][] = [
      [1_000_000_000_000_000n, "Q"],
      [1_000_000_000_000n, "T"],
      [1_000_000_000n, "B"],
      [1_000_000n, "M"],
    ];
    for (const [div, suffix] of units) {
      if (val >= div) {
        const whole = val / div;
        if (whole >= 10000n) {
          return `$${whole.toString().slice(0, 4)}...${suffix}`;
        }
        const tenths = ((val % div) * 100n) / div;
        return `$${whole.toString()}.${tenths.toString().padStart(2, "0")}${suffix}`;
      }
    }
    return formatPrizeMoney(val);
  } catch {
    return "$1";
  }
}
