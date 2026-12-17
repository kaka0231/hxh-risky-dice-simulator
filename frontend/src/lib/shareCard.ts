import { formatPrizeMoney } from "../types/dice";

export interface RiskyDiceCardInput {
  displayName: string;
  streak: number;
  prizeMoney: string;
  wishText?: string | null;
  timestampIso?: string;
  siteUrl?: string;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function formatCardTime(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  return date.toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Generate a 1080x1350 Greed Island Specified Slot Card No.025 Risky Dice certificate PNG. */
export function generateRiskyDiceCardDataUrl(input: RiskyDiceCardInput): string {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  // Background Greed Island violet-obsidian radial gradient
  const bg = ctx.createRadialGradient(W / 2, H * 0.32, 90, W / 2, H / 2, H * 0.8);
  bg.addColorStop(0, "#2B1E4A");
  bg.addColorStop(0.55, "#150F24");
  bg.addColorStop(1, "#0B0812");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Outer GI card gold border
  drawRoundedRect(ctx, 42, 42, W - 84, H - 84, 32);
  ctx.strokeStyle = "#E8C36A";
  ctx.lineWidth = 6;
  ctx.stroke();

  drawRoundedRect(ctx, 62, 62, W - 124, H - 124, 24);
  ctx.strokeStyle = "rgba(232, 195, 106, 0.35)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Header card number & rank
  ctx.fillStyle = "#E8C36A";
  ctx.font = '700 32px "Noto Serif TC", serif';
  ctx.textAlign = "left";
  ctx.fillText("No.025", 104, 138);

  ctx.textAlign = "center";
  ctx.font = '900 48px "Noto Serif TC", serif';
  ctx.fillStyle = "#FCE9B5";
  ctx.fillText("風險骰子", W / 2, 142);

  ctx.textAlign = "right";
  ctx.font = '700 32px "Noto Serif TC", serif';
  ctx.fillStyle = "#10B981";
  ctx.fillText("B-30", W - 104, 138);

  // Subtitle
  ctx.textAlign = "center";
  ctx.font = '600 24px "Noto Sans TC", sans-serif';
  ctx.fillStyle = "#B8A9D1";
  ctx.fillText("GREED ISLAND SPECIFIED SLOT CARD · RISKY DICE", W / 2, 196);

  // D20 emblem
  ctx.save();
  ctx.translate(W / 2, 370);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const px = Math.cos(angle) * 112;
    const py = Math.sin(angle) * 112;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const diceGrad = ctx.createLinearGradient(-90, -90, 90, 90);
  diceGrad.addColorStop(0, "#EDE4CF");
  diceGrad.addColorStop(1, "#B89B5E");
  ctx.fillStyle = diceGrad;
  ctx.fill();
  ctx.strokeStyle = "#FCE9B5";
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.fillStyle = "#1B132B";
  ctx.font = '900 66px "Noto Serif TC", serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("大吉", 0, 4);
  ctx.restore();

  // Streak & Prize Money showcase
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#D8CBEB";
  ctx.font = '600 34px "Noto Serif TC", serif';
  ctx.fillText(`玩家「${input.displayName}」達成連續生存`, W / 2, 560);

  ctx.fillStyle = "#E8C36A";
  ctx.font = '900 132px "Noto Serif TC", serif';
  ctx.fillText(`${input.streak} 連大吉`, W / 2, 710);

  // Prize box
  drawRoundedRect(ctx, 110, 760, W - 220, 150, 22);
  ctx.fillStyle = "rgba(16, 185, 129, 0.14)";
  ctx.fill();
  ctx.strokeStyle = "rgba(16, 185, 129, 0.5)";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = "#6EE7B7";
  ctx.font = '700 28px "Noto Sans TC", sans-serif';
  ctx.fillText("累積翻倍獎金（起手 $1・每擲大吉 ×2）", W / 2, 814);

  const moneyText = formatPrizeMoney(input.prizeMoney);
  const moneyFontSize = moneyText.length > 18 ? 40 : moneyText.length > 13 ? 52 : 64;
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `900 ${moneyFontSize}px "Noto Serif TC", serif`;
  ctx.fillText(moneyText, W / 2, 882);

  // Optional declaration / wish
  if (input.wishText) {
    ctx.fillStyle = "#C9BEDB";
    ctx.font = '600 28px "Noto Serif TC", serif';
    ctx.fillText(`「${input.wishText.slice(0, 28)}」`, W / 2, 990);
  }

  // Footer
  ctx.fillStyle = "#8C7FA6";
  ctx.font = '500 24px "Noto Sans TC", sans-serif';
  ctx.fillText(`認證時間：${formatCardTime(input.timestampIso)} (UTC+8)`, W / 2, 1175);
  ctx.fillText(input.siteUrl || "hxh-risky-dice-simulator.vercel.app", W / 2, 1220);

  return canvas.toDataURL("image/png");
}
