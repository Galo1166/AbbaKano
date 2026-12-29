export const SMSHIKASUB_BASE_URL = "https://smshikasub.com.ng/api";
export const SMSHIKASUB_AIRTIME_NETWORK_NAMES: Record<string, string> = {
  MTN: "MTN",
  AIRTEL: "Airtel",
  GLO: "Glo",
  "9MOBILE": "9mobile",
};
export const SMSHIKASUB_ELECTRICITY_PROVIDER_CODES: Record<string, string> = {
  AEDC: "AEDC",
  IKEDC: "IKEDC",
  KEDCO: "KEDCO",
  PHED: "PHED",
  JED: "JEDC",
};

export type SmsHikasubPurchaseStatus = "success" | "failed" | "pending";

export interface SmsHikasubResponse extends Record<string, unknown> {
  Status?: string;
  status?: string;
  success?: boolean;
  message?: string;
}

export interface SmsHikasubDataPlan {
  id: number;
  network: string;
  category: string;
  label: string;
  price: number;
}

export interface SmsHikasubCablePlan {
  id: number;
  provider: string;
  label: string;
  description: string;
  price: number;
}

const DATA_PLANS: SmsHikasubDataPlan[] = [
  { id: 1, network: "MTN", category: "SME", label: "1GB weekly", price: 366 },
  { id: 3, network: "MTN", category: "SME", label: "5GB monthly", price: 1500 },
  { id: 29, network: "MTN", category: "SME", label: "500MB Weekly", price: 290 },
  { id: 30, network: "MTN", category: "SME", label: "3.0GB monthly", price: 1500 },
  { id: 118, network: "MTN", category: "SME", label: "10GB + 10mins Monthly", price: 1300 },
  { id: 119, network: "MTN", category: "SME", label: "1GB 30 days", price: 430 },
  { id: 5, network: "MTN", category: "GIFTING", label: "1GB MTN Gift", price: 480 },
  { id: 6, network: "MTN", category: "GIFTING", label: "2GB", price: 800 },
  { id: 7, network: "MTN", category: "GIFTING", label: "3GB", price: 1100 },
  { id: 75, network: "MTN", category: "GIFTING", label: "500MB", price: 270 },
  { id: 31, network: "MTN", category: "CORPORATE", label: "1.0GB monthly", price: 500 },
  { id: 32, network: "MTN", category: "CORPORATE", label: "500MB monthly", price: 300 },
  { id: 34, network: "MTN", category: "CORPORATE", label: "3.0GB monthly", price: 1100 },
  { id: 35, network: "MTN", category: "CORPORATE", label: "5.0GB monthly", price: 1000 },
  { id: 82, network: "MTN", category: "MTN SME 2", label: "1.5GB daily", price: 510 },
  { id: 96, network: "MTN", category: "MTN SME 2", label: "110.MB daily", price: 110 },
  { id: 97, network: "MTN", category: "MTN SME 2", label: "75.0MB daily", price: 80 },
  { id: 101, network: "MTN", category: "MTN SME 2", label: "2GB", price: 750 },
  { id: 102, network: "MTN", category: "MTN SME 2", label: "2.5GB", price: 900 },
  { id: 103, network: "MTN", category: "MTN SME 2", label: "1.5GB", price: 600 },
  { id: 104, network: "MTN", category: "MTN SME 2", label: "500.MB", price: 500 },
  { id: 105, network: "MTN", category: "MTN SME 2", label: "1GB", price: 800 },
  { id: 106, network: "MTN", category: "MTN SME 2", label: "1.5GB", price: 1000 },
  { id: 107, network: "MTN", category: "MTN SME 2", label: "3.5", price: 1500 },
  { id: 108, network: "MTN", category: "MTN SME 2", label: "6GB", price: 2500 },
  { id: 109, network: "MTN", category: "MTN SME 2", label: "7GB Monthly", price: 3500 },
  { id: 110, network: "MTN", category: "MTN SME 2", label: "10GB monthly", price: 4500 },
  { id: 111, network: "MTN", category: "MTN SME 2", label: "11GB wekkely", price: 4500 },
  { id: 8, network: "AIRTEL", category: "SME", label: "1GB 3-days", price: 330 },
  { id: 9, network: "AIRTEL", category: "SME", label: "1.5GB", price: 510 },
  { id: 10, network: "AIRTEL", category: "SME", label: "4GB", price: 1600 },
  { id: 11, network: "AIRTEL", category: "SME", label: "8GB", price: 3200 },
  { id: 60, network: "AIRTEL", category: "SME", label: "500MB 2 days", price: 300 },
  { id: 62, network: "AIRTEL", category: "SME", label: "300MB SME", price: 155 },
  { id: 64, network: "AIRTEL", category: "SME", label: "150.0 MB", price: 110 },
  { id: 66, network: "AIRTEL", category: "SME", label: "300.0 MB", price: 165 },
  { id: 67, network: "AIRTEL", category: "SME", label: "75.0 MB", price: 100 },
  { id: 113, network: "AIRTEL", category: "SME", label: "2.0GG", price: 620 },
  { id: 116, network: "AIRTEL", category: "SME", label: "10GB monthly", price: 4500 },
  { id: 12, network: "AIRTEL", category: "GIFTING", label: "150MB", price: 80 },
  { id: 13, network: "AIRTEL", category: "GIFTING", label: "300MB", price: 150 },
  { id: 14, network: "AIRTEL", category: "GIFTING", label: "600MB", price: 300 },
  { id: 68, network: "AIRTEL", category: "GIFTING", label: "1.5GB Airtel Gifting", price: 500 },
  { id: 73, network: "AIRTEL", category: "GIFTING", label: "10GB monthly", price: 3200 },
  { id: 74, network: "AIRTEL", category: "GIFTING", label: "13GB", price: 5100 },
  { id: 36, network: "AIRTEL", category: "CORPORATE", label: "1Gb wekkely", price: 430 },
  { id: 38, network: "AIRTEL", category: "CORPORATE", label: "2.0GB monthly", price: 870 },
  { id: 40, network: "AIRTEL", category: "CORPORATE", label: "2GB monthly", price: 1500 },
  { id: 43, network: "AIRTEL", category: "CORPORATE", label: "6GB cooperative", price: 2500 },
  { id: 45, network: "AIRTEL", category: "CORPORATE", label: "8GB monthly", price: 3000 },
  { id: 47, network: "AIRTEL", category: "CORPORATE", label: "4.0GB monthly", price: 2500 },
  { id: 52, network: "AIRTEL", category: "CORPORATE", label: "10GB monthly", price: 4000 },
  { id: 70, network: "AIRTEL", category: "CORPORATE", label: "3.0GB airtel", price: 1260 },
  { id: 125, network: "AIRTEL", category: "CORPORATE", label: "300.0 Mb monthly", price: 112 },
  { id: 126, network: "AIRTEL", category: "CORPORATE", label: "500mb airtel cooperative", price: 220 },
  { id: 127, network: "AIRTEL", category: "CORPORATE", label: "5.0GB monthly airtel", price: 2200 },
  { id: 128, network: "AIRTEL", category: "CORPORATE", label: "10GB monthly", price: 4200 },
  { id: 129, network: "AIRTEL", category: "CORPORATE", label: "15GB monthly", price: 6500 },
  { id: 130, network: "AIRTEL", category: "CORPORATE", label: "20Gb airtel CG", price: 7800 },
  { id: 131, network: "AIRTEL", category: "CORPORATE", label: "100.MB", price: 40 },
  { id: 22, network: "9MOBILE", category: "SME", label: "1GB", price: 550 },
  { id: 23, network: "9MOBILE", category: "SME", label: "2GB", price: 1100 },
  { id: 24, network: "9MOBILE", category: "SME", label: "5GB", price: 2600 },
  { id: 25, network: "9MOBILE", category: "SME", label: "10GB", price: 5300 },
  { id: 87, network: "9MOBILE", category: "SME", label: "500MB monthly", price: 300 },
  { id: 88, network: "9MOBILE", category: "SME", label: "3.0GB monthly", price: 1600 },
  { id: 89, network: "9MOBILE", category: "SME", label: "4GB monthly", price: 2200 },
  { id: 26, network: "9MOBILE", category: "GIFTING", label: "1GB", price: 285 },
  { id: 27, network: "9MOBILE", category: "GIFTING", label: "2GB", price: 570 },
  { id: 28, network: "9MOBILE", category: "GIFTING", label: "5GB", price: 1425 },
  { id: 46, network: "GLO", category: "CORPORATE", label: "1.0 GB glo", price: 415 },
  { id: 48, network: "GLO", category: "CORPORATE", label: "2.0 GB", price: 810 },
  { id: 49, network: "GLO", category: "CORPORATE", label: "3.0 GB", price: 1185 },
  { id: 50, network: "GLO", category: "CORPORATE", label: "5.0 GB", price: 2125 },
  { id: 51, network: "GLO", category: "CORPORATE", label: "10.0 GB", price: 4000 },
  { id: 53, network: "GLO", category: "CORPORATE", label: "500.0 MB", price: 235 },
  { id: 54, network: "GLO", category: "CORPORATE", label: "200.0 MB", price: 135 },
  { id: 55, network: "GLO", category: "GIFTING", label: "1.5Gb weekend", price: 480 },
  { id: 56, network: "GLO", category: "GIFTING", label: "8.5GGB wekkely", price: 2000 },
  { id: 57, network: "GLO", category: "GIFTING", label: "1.0Gb (Glo GIFTING )", price: 355 },
  { id: 59, network: "GLO", category: "GIFTING", label: "1.0GB Gifting", price: 350 },
  { id: 117, network: "GLO", category: "SME", label: "500MB", price: 105 },
  { id: 120, network: "GLO", category: "SME", label: "1GB 3-days", price: 320 },
];

const CABLE_PLANS: SmsHikasubCablePlan[] = [
  { id: 1, provider: "DSTV", label: "DSTV Compact", description: "DSTV Compact package with 100+ channels", price: 8500 },
  { id: 2, provider: "DSTV", label: "DSTV Compact Plus", description: "DSTV Compact Plus package with 150+ channels", price: 13500 },
  { id: 3, provider: "DSTV", label: "DSTV Premium", description: "DSTV Premium package with 200+ channels including sports", price: 26500 },
  { id: 4, provider: "DSTV", label: "DSTV Confam", description: "DSTV Confam package with family entertainment", price: 6500 },
  { id: 5, provider: "GOTV", label: "GOTV Smallie", description: "GOTV Smallie package with basic channels", price: 1500 },
  { id: 6, provider: "GOTV", label: "GOTV Jinja", description: "GOTV Jinja package with more channels", price: 2900 },
  { id: 7, provider: "GOTV", label: "GOTV Jolli", description: "GOTV Jolli package with premium channels", price: 4200 },
  { id: 8, provider: "GOTV", label: "GOTV Max", description: "GOTV Max package with all channels", price: 5500 },
  { id: 9, provider: "STARTIMES", label: "Startimes Nova", description: "Startimes Nova package with basic channels", price: 1500 },
  { id: 10, provider: "STARTIMES", label: "Startimes Basic", description: "Startimes Basic package with more channels", price: 2900 },
  { id: 11, provider: "STARTIMES", label: "Startimes Smart", description: "Startimes Smart package with premium channels", price: 4200 },
  { id: 12, provider: "STARTIMES", label: "Startimes Classic", description: "Startimes Classic package with all channels", price: 5500 },
];

export function getSmsHikasubApiKey(): string {
  return Deno.env.get("SMSHIKASUB_API_KEY")?.trim() || "";
}

export async function callSmsHikasub<T extends SmsHikasubResponse>(
  endpoint: string,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<{ response: Response; data: T | null }> {
  const response = await fetch(`${SMSHIKASUB_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  const data = await response.json().catch(() => null) as T | null;
  return { response, data };
}

export function getSmsHikasubPurchaseStatus(
  data: SmsHikasubResponse | null,
): SmsHikasubPurchaseStatus {
  const status = String(data?.Status || data?.status || "").trim().toLowerCase();
  if (status === "successful" || status === "success") return "success";
  if (["fail", "failed", "failure", "rejected", "error"].includes(status)) {
    return "failed";
  }
  return "pending";
}

export function getSmsHikasubError(data: SmsHikasubResponse | null): string {
  return String(data?.message || "SMSHikasub did not accept the request.");
}

export function getSmsHikasubDataPlans(network: string): SmsHikasubDataPlan[] {
  return DATA_PLANS.filter((plan) => plan.network === network);
}

export function getSmsHikasubCablePlans(provider: string): SmsHikasubCablePlan[] {
  return CABLE_PLANS.filter((plan) => plan.provider === provider);
}
