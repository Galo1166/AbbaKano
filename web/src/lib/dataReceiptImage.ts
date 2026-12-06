export interface DataBundleDetailsInput {
  rawLabel?: string | null;
  category?: string | null;
  fallbackDuration?: string | null;
  network?: string | null;
  planCode?: string | null;
  providerResponse?: Record<string, unknown> | null;
  cachedPlans?: Array<{
    label: string;
    code: string;
    category?: string;
    validityPeriod?: string;
  }> | null;
}

export interface ResolvedDataBundleDetails {
  network: string;
  capacity: string;
  bundleType: string;
  duration: string;
  headline: string;
  planDisplay: string;
}

const GENERIC_LABELS = new Set([
  "",
  "data",
  "data bundle",
  "data purchase",
  "purchase",
  "mtn data",
  "airtel data",
  "glo data",
  "9mobile data",
  "mtn data (bundle)",
  "airtel data (bundle)",
  "glo data (bundle)",
  "9mobile data (bundle)",
]);

export function stripPriceText(value: string): string {
  return value
    .replace(/[-–—•|]?\s*(?:₦|NGN)\s*[\d,]+(?:\.\d+)?/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function normalizeCapacity(raw: string): string {
  const speedMatch = raw.match(/(\d+(?:\.\d+)?)\s*(MBPS|GBPS|KBPS)/i);
  if (speedMatch) {
    const num = speedMatch[1].replace(/\.0+$/, "");
    return `${num} ${speedMatch[2].toUpperCase()}`;
  }
  const sizeMatch = raw.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);
  if (sizeMatch) {
    const num = sizeMatch[1].replace(/\.0+$/, "");
    return `${num}${sizeMatch[2].toUpperCase()}`;
  }
  return "";
}

function normalizeDurationToken(raw: string): string {
  const cleaned = raw.trim().replace(/^[-–—•(\s]+|[-–—•)\s]+$/g, "").trim();
  if (!cleaned) return "";

  const numUnit = cleaned.match(
    /^(\d+)\s*(hrs?|hours?|days?|wks?|weeks?|months?|yrs?|years?)$/i,
  );
  if (numUnit) {
    const count = Number(numUnit[1]);
    const unitRaw = numUnit[2].toLowerCase();
    let unit = "Days";
    if (unitRaw.startsWith("h")) unit = count === 1 ? "Hour" : "Hours";
    else if (unitRaw.startsWith("d")) unit = count === 1 ? "Day" : "Days";
    else if (unitRaw.startsWith("w")) unit = count === 1 ? "Week" : "Weeks";
    else if (unitRaw.startsWith("m")) unit = count === 1 ? "Month" : "Months";
    else if (unitRaw.startsWith("y")) unit = count === 1 ? "Year" : "Years";
    return `${count} ${unit}`;
  }

  const wordMatch = cleaned.match(
    /^(hourly|daily|weekly|bi-?weekly|monthly|quarterly|yearly|annual|weekend|night|sunday|2-?days?)$/i,
  );
  if (wordMatch) {
    const word = wordMatch[1].toLowerCase();
    if (word === "biweekly" || word === "bi-weekly") return "Bi-Weekly";
    if (word === "2days" || word === "2-days" || word === "2-day") return "2 Days";
    return word.charAt(0).toUpperCase() + word.slice(1);
  }

  return "";
}

export function extractPlanDuration(rawLabel: string, fallbackDuration?: string | null): string {
  const label = stripPriceText(rawLabel || "");

  // 1. Explicit numeric duration anywhere in label (e.g. "7 Days", "30days", "24 hrs", "1 Month")
  // Make sure we don't match capacity numbers followed by GB/MB
  const numericDuration = label.match(
    /\b(\d+\s*(?:hrs?|hours?|days?|wks?|weeks?|months?|yrs?|years?))\b/i,
  );
  if (numericDuration) {
    const normalized = normalizeDurationToken(numericDuration[1]);
    if (normalized) return normalized;
  }

  // 2. Word-based duration anywhere in label (e.g. "2GB Weekly", "1GB Daily", "Monthly", "Night")
  const wordDuration = label.match(
    /\b(hourly|daily|weekly|bi-?weekly|monthly|quarterly|yearly|annual|weekend|night|sunday)\b/i,
  );
  if (wordDuration) {
    const normalized = normalizeDurationToken(wordDuration[1]);
    if (normalized) return normalized;
  }

  // 3. Check trailing segment after " - " if present
  if (label.includes(" - ")) {
    const parts = label.split(" - ");
    const tail = parts[parts.length - 1]?.trim() || "";
    const normalizedTail = normalizeDurationToken(tail);
    if (normalizedTail) return normalizedTail;
    if (tail && tail.length <= 24 && !/\b(sme|gifting|corporate|direct|general)\b/i.test(tail)) {
      return tail;
    }
  }

  // 4. Check fallbackDuration
  if (fallbackDuration && fallbackDuration.toLowerCase() !== "available") {
    const normFallback = normalizeDurationToken(fallbackDuration);
    if (normFallback) return normFallback;
    return stripPriceText(fallbackDuration);
  }

  return "";
}

export function extractBundleType(
  rawLabel: string,
  category?: string | null,
  providerType?: string | null,
): string {
  const combined = `${rawLabel || ""} ${providerType || ""} ${category || ""}`.trim();

  if (/corporate\s*gifting|corp\s*gifting|\bcg\b/i.test(combined)) return "Corporate Gifting";
  if (/\bsme\s*2\b/i.test(combined)) return "SME 2 Data";
  if (/\bsme\b/i.test(combined)) return "SME Data";
  if (/gifting/i.test(combined)) return "Gifting Data";
  if (/direct/i.test(combined)) return "Direct Data";
  if (/awoof/i.test(combined)) return "Awoof Data";
  if (/data\s*share|\bshare\b/i.test(combined)) return "Data Share";
  if (/broad\s*band|router|mifi|\bodu\b/i.test(combined)) return "Broadband Data";
  if (/social/i.test(combined)) return "Social Bundle";
  if (/general/i.test(combined)) return "General Data";

  return "Standard Data";
}

function isMeaningfulLabel(label?: string | null): boolean {
  if (!label) return false;
  const cleaned = stripPriceText(label).toLowerCase();
  if (!cleaned || GENERIC_LABELS.has(cleaned)) return false;
  if (/^(mtn|airtel|glo|9mobile)\s+data(\s*\((bundle|general|sme|gifting|corporate|direct)\))?$/i.test(cleaned)) {
    return false;
  }
  return true;
}

export function resolveDataBundleDetails(input: DataBundleDetailsInput): ResolvedDataBundleDetails {
  const pr = (input.providerResponse || {}) as Record<string, unknown>;
  const prData = (pr.data && typeof pr.data === "object" ? pr.data : {}) as Record<string, unknown>;

  const rawNet = String(
    input.network ||
      pr.network_name ||
      prData.network_name ||
      (typeof input.rawLabel === "string" ? input.rawLabel.match(/\b(MTN|AIRTEL|GLO|9MOBILE)\b/i)?.[1] : "") ||
      "DATA",
  )
    .trim()
    .toUpperCase();

  let chosenLabel = isMeaningfulLabel(input.rawLabel) ? stripPriceText(String(input.rawLabel)) : "";
  let chosenCategory = input.category || "";
  let chosenFallbackDuration = input.fallbackDuration || "";

  // Lookup against cached plans using planCode if label is generic/missing
  if (!chosenLabel && input.planCode && Array.isArray(input.cachedPlans) && input.cachedPlans.length > 0) {
    const codeStr = String(input.planCode).trim();
    const codeSuffix = codeStr.includes(":") ? codeStr.split(":").pop()! : codeStr;
    const matched = input.cachedPlans.find(
      (p) =>
        p.code === codeStr ||
        p.code === `alrahuz:${codeSuffix}` ||
        p.code.endsWith(`:${codeSuffix}`) ||
        p.code === codeSuffix,
    );
    if (matched) {
      chosenLabel = stripPriceText(matched.label);
      chosenCategory = chosenCategory || matched.category || "";
      chosenFallbackDuration = chosenFallbackDuration || matched.validityPeriod || "";
    }
  }

  // Fallback to provider_response fields
  if (!chosenLabel) {
    const prPlanCandidate = [
      pr.plan_label,
      pr.plan_name,
      pr.dataplan,
      pr.plan,
      pr.package,
      prData.plan_label,
      prData.plan_name,
      prData.dataplan,
      prData.plan,
      prData.package,
    ].find((v) => typeof v === "string" && isMeaningfulLabel(v)) as string | undefined;

    if (prPlanCandidate) {
      chosenLabel = stripPriceText(prPlanCandidate);
    } else {
      const apiText = String(
        pr.api_response || pr.message || pr.msg || pr.response_description || prData.api_response || prData.message || "",
      );
      const capFromText = normalizeCapacity(apiText);
      const durFromText = extractPlanDuration(apiText);
      if (capFromText) {
        chosenLabel = durFromText ? `${capFromText} - ${durFromText}` : capFromText;
      }
    }
  }

  const prDurationCandidate = [
    pr.month_validate,
    pr.validity,
    pr.duration,
    prData.month_validate,
    prData.validity,
    prData.duration,
  ].find((v) => typeof v === "string" && v.trim().length > 0) as string | undefined;

  const prTypeCandidate = [
    pr.plan_type,
    pr.data_type,
    prData.plan_type,
    prData.data_type,
  ].find((v) => typeof v === "string" && v.trim().length > 0) as string | undefined;

  const capacity = normalizeCapacity(chosenLabel);
  const rawDuration = extractPlanDuration(chosenLabel, chosenFallbackDuration || prDurationCandidate);
  const duration = rawDuration || (capacity ? "30 Days" : "As per plan");
  const bundleType = extractBundleType(chosenLabel, chosenCategory, prTypeCandidate);

  let headline = "";
  if (capacity && rawDuration) {
    // If duration is a word like "Weekly" -> "2GB Weekly"; if numeric like "7 Days" -> "2GB • 7 Days"
    headline = /^\d/.test(rawDuration) ? `${capacity} • ${rawDuration}` : `${capacity} ${rawDuration}`;
  } else if (capacity) {
    headline = `${capacity} • ${duration}`;
  } else if (chosenLabel) {
    headline = chosenLabel;
  } else {
    headline = `${rawNet} Data Bundle`;
  }

  const planDisplay = chosenLabel || (capacity ? `${capacity} (${duration})` : `${rawNet} ${bundleType}`);

  return {
    network: rawNet,
    capacity,
    bundleType,
    duration,
    headline,
    planDisplay,
  };
}

export function formatExactReceiptTimestamp(value?: string | number | Date | null): string {
  const dateObj =
    value instanceof Date
      ? value
      : value != null && value !== ""
        ? new Date(value)
        : new Date();

  if (Number.isNaN(dateObj.getTime())) {
    return typeof value === "string" && value.trim() ? value : new Date().toLocaleString("en-NG");
  }

  const datePart = dateObj.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = dateObj.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  return `${datePart} • ${timePart}`;
}

export interface DataReceiptImagePayload {
  network: string;
  headline: string;
  planDisplay: string;
  bundleType: string;
  duration: string;
  recipient: string;
  reference: string;
  timestamp: string;
  status: "success" | "pending" | "failed";
}

function getCarrierBrand(network: string): { color: string; textOnBrand: string; logoPath: string } {
  const net = network.toUpperCase();
  if (net.includes("MTN")) return { color: "#FFCC00", textOnBrand: "#0F172A", logoPath: "/providers/mtn-logo.png" };
  if (net.includes("AIRTEL")) return { color: "#E60000", textOnBrand: "#FFFFFF", logoPath: "/providers/airtel-logo.png" };
  if (net.includes("GLO")) return { color: "#00843D", textOnBrand: "#FFFFFF", logoPath: "/providers/glo-logo.png" };
  if (net.includes("9MOBILE")) return { color: "#84BD00", textOnBrand: "#0F172A", logoPath: "/providers/9mobile-logo.png" };
  return { color: "#2563EB", textOnBrand: "#FFFFFF", logoPath: "/branding/logo.png" };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export async function generateDataReceiptPngBlob(payload: DataReceiptImagePayload): Promise<Blob> {
  const scale = 3;
  const width = 440;
  const height = 650;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize receipt image canvas.");
  }
  ctx.scale(scale, scale);

  const fontSans = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const fontMono = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  const carrier = getCarrierBrand(payload.network);

  const [brandLogo, carrierLogo] = await Promise.all([
    loadImage("/branding/logo.png"),
    loadImage(carrier.logoPath),
  ]);

  // 1. Outer slate canvas background
  ctx.fillStyle = "#F1F5F9";
  ctx.fillRect(0, 0, width, height);

  // 2. Main White Receipt Card
  const cardX = 20;
  const cardY = 20;
  const cardW = width - 40;
  const cardH = height - 40;

  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.08)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Top Blue Accent Bar clipped inside top of card
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.clip();
  const topGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  topGrad.addColorStop(0, "#1D4ED8");
  topGrad.addColorStop(1, "#0EA5E9");
  ctx.fillStyle = topGrad;
  ctx.fillRect(cardX, cardY, cardW, 6);
  ctx.restore();

  // 3. Brand Header Row
  let cursorY = cardY + 28;
  if (brandLogo) {
    drawRoundedRect(ctx, cardX + 24, cursorY, 38, 38, 10);
    ctx.fillStyle = "#F8FAFC";
    ctx.fill();
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.drawImage(brandLogo, cardX + 28, cursorY + 4, 30, 30);
  }

  ctx.fillStyle = "#0F172A";
  ctx.font = `800 15px ${fontSans}`;
  ctx.textAlign = "left";
  ctx.fillText("ABBAKANO DATA SUB", cardX + (brandLogo ? 72 : 24), cursorY + 17);

  ctx.fillStyle = "#64748B";
  ctx.font = `600 11px ${fontSans}`;
  ctx.fillText("Data Bundle Delivery Receipt", cardX + (brandLogo ? 72 : 24), cursorY + 33);

  // Status Pill on top right
  const statusConfig =
    payload.status === "success"
      ? { bg: "#DCFCE7", text: "#15803D", label: "DELIVERED" }
      : payload.status === "pending"
        ? { bg: "#FEF3C7", text: "#B45309", label: "PROCESSING" }
        : { bg: "#FFE4E6", text: "#BE123C", label: "FAILED" };

  ctx.font = `800 10px ${fontSans}`;
  const pillW = ctx.measureText(statusConfig.label).width + 22;
  const pillX = cardX + cardW - 24 - pillW;
  drawRoundedRect(ctx, pillX, cursorY + 6, pillW, 24, 12);
  ctx.fillStyle = statusConfig.bg;
  ctx.fill();
  ctx.fillStyle = statusConfig.text;
  ctx.textAlign = "center";
  ctx.fillText(statusConfig.label, pillX + pillW / 2, cursorY + 22);

  // 4. Hero Bundle Box (NO PRICE — Shows Carrier + Bundle Size & Duration!)
  cursorY += 58;
  const heroX = cardX + 24;
  const heroW = cardW - 48;
  const heroH = 128;

  drawRoundedRect(ctx, heroX, cursorY, heroW, heroH, 18);
  ctx.fillStyle = "#F8FAFC";
  ctx.fill();
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Carrier Circle + Badge inside Hero
  const centerX = width / 2;
  if (carrierLogo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(centerX, cursorY + 30, 18, 0, Math.PI * 2);
    ctx.fillStyle = carrier.color;
    ctx.fill();
    ctx.clip();
    ctx.drawImage(carrierLogo, centerX - 12, cursorY + 18, 24, 24);
    ctx.restore();
  } else {
    drawRoundedRect(ctx, centerX - 28, cursorY + 14, 56, 24, 12);
    ctx.fillStyle = carrier.color;
    ctx.fill();
    ctx.fillStyle = carrier.textOnBrand;
    ctx.font = `800 11px ${fontSans}`;
    ctx.textAlign = "center";
    ctx.fillText(payload.network, centerX, cursorY + 30);
  }

  ctx.fillStyle = "#64748B";
  ctx.font = `700 10px ${fontSans}`;
  ctx.textAlign = "center";
  ctx.fillText(`${payload.network} DATA BUNDLE`, centerX, cursorY + 66);

  // Headline (e.g. "2GB Weekly" or "2GB • 7 Days")
  ctx.fillStyle = "#0F172A";
  let headlineFontSize = 24;
  ctx.font = `800 ${headlineFontSize}px ${fontSans}`;
  while (ctx.measureText(payload.headline).width > heroW - 32 && headlineFontSize > 15) {
    headlineFontSize -= 1;
    ctx.font = `800 ${headlineFontSize}px ${fontSans}`;
  }
  ctx.fillText(payload.headline, centerX, cursorY + 95);

  // Sub-pill showing Bundle Type
  ctx.fillStyle = "#2563EB";
  ctx.font = `700 11px ${fontSans}`;
  ctx.fillText(`${payload.bundleType}  •  Validity: ${payload.duration}`, centerX, cursorY + 115);

  // 5. Perforated Dashed Divider with Semi-circle Cutouts
  cursorY += heroH + 24;
  ctx.save();
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cardX + 16, cursorY);
  ctx.lineTo(cardX + cardW - 16, cursorY);
  ctx.stroke();
  ctx.restore();

  // Left & right punch cutouts
  ctx.fillStyle = "#F1F5F9";
  ctx.beginPath();
  ctx.arc(cardX, cursorY, 9, -Math.PI / 2, Math.PI / 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cardX + cardW, cursorY, 9, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.fill();

  // 6. Itemized Details Rows (Strictly NO Price!)
  cursorY += 22;
  const rows: Array<{ label: string; value: string; mono?: boolean; highlight?: boolean }> = [
    { label: "Network Operator", value: payload.network },
    { label: "Data Plan", value: payload.planDisplay },
    { label: "Bundle Type", value: payload.bundleType },
    { label: "Duration / Validity", value: payload.duration },
    { label: "Recipient Number", value: payload.recipient, mono: true, highlight: true },
    { label: "Transaction Status", value: payload.status === "success" ? "SUCCESSFUL" : payload.status.toUpperCase() },
    { label: "Reference ID", value: payload.reference, mono: true },
    { label: "Date & Time", value: payload.timestamp },
  ];

  const rowX = cardX + 24;
  const rowRightX = cardX + cardW - 24;
  const rowHeight = 36;

  rows.forEach((row, idx) => {
    const y = cursorY + idx * rowHeight;

    ctx.fillStyle = "#64748B";
    ctx.font = `600 12px ${fontSans}`;
    ctx.textAlign = "left";
    ctx.fillText(row.label, rowX, y + 14);

    ctx.fillStyle = row.highlight ? "#1D4ED8" : "#0F172A";
    ctx.font = row.mono ? `700 12px ${fontMono}` : `700 12px ${fontSans}`;
    ctx.textAlign = "right";

    const maxValWidth = cardW - 48 - 135;
    let displayVal = row.value || "N/A";
    while (ctx.measureText(displayVal).width > maxValWidth && displayVal.length > 6) {
      displayVal = displayVal.slice(0, -2) + "…";
    }
    ctx.fillText(displayVal, rowRightX, y + 14);

    if (idx < rows.length - 1) {
      ctx.strokeStyle = "#F1F5F9";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rowX, y + 25);
      ctx.lineTo(rowRightX, y + 25);
      ctx.stroke();
    }
  });

  // 7. Footer Verification Note
  const footerY = cardY + cardH - 36;
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX + 24, footerY - 14);
  ctx.lineTo(cardX + cardW - 24, footerY - 14);
  ctx.stroke();

  ctx.fillStyle = "#64748B";
  ctx.font = `600 10.5px ${fontSans}`;
  ctx.textAlign = "center";
  ctx.fillText("Verified Instant Delivery  •  AbbaKano DataSub Portal", centerX, footerY + 3);
  ctx.fillStyle = "#94A3B8";
  ctx.font = `500 9.5px ${fontSans}`;
  ctx.fillText("Thank you for choosing AbbaKano Investments Limited", centerX, footerY + 18);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode receipt image."));
      },
      "image/png",
      1.0,
    );
  });
}

export async function downloadDataReceiptImage(payload: DataReceiptImagePayload): Promise<void> {
  const blob = await generateDataReceiptPngBlob(payload);
  const safeRef = (payload.reference || `${Date.now()}`).replace(/[^A-Za-z0-9_-]/g, "");
  const fileName = `AbbaKano-Data-Receipt-${safeRef}.png`;
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

export async function shareDataReceiptImage(
  payload: DataReceiptImagePayload,
): Promise<"shared" | "downloaded"> {
  const blob = await generateDataReceiptPngBlob(payload);
  const safeRef = (payload.reference || `${Date.now()}`).replace(/[^A-Za-z0-9_-]/g, "");
  const fileName = `AbbaKano-Data-Receipt-${safeRef}.png`;
  const file = new File([blob], fileName, { type: "image/png" });

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] }))
  ) {
    await navigator.share({
      title: `${payload.network} ${payload.headline} Receipt`,
      files: [file],
    });
    return "shared";
  }

  // Fallback on desktop browsers that do not support Web Share Level 2 file sharing
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return "downloaded";
}
