"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState, useRef } from "react";
import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { getWalletBalance, invokeSupabaseFunction } from "@/lib/supabase";
import { safeErrorMessage, sanitizeServiceMessage } from "@/lib/userFeedback";
import { WebBottomNav } from "@/components/navigation/WebBottomNav";
import { WebDesktopSidebar } from "@/components/navigation/WebDesktopSidebar";
import { useThemeMode } from "@/lib/theme";
import {
  downloadDataReceiptImage,
  extractPlanDuration,
  formatExactReceiptTimestamp,
  resolveDataBundleDetails,
  shareDataReceiptImage,
} from "@/lib/dataReceiptImage";

type Network = "MTN" | "AIRTEL" | "GLO" | "9MOBILE";
type Category = "GENERAL" | "SME" | "GIFTING" | "DIRECT";

type Plan = {
  label: string;
  price: number;
  code: string;
  category?: string;
  selectionToken?: string;
  provider?: string;
  validityPeriod?: "daily" | "weekly" | "monthly";
  purchaseAvailable?: boolean;
};

type PurchaseResponse = {
  status?: string;
  message?: string;
  reference?: string;
};

type PurchaseStatus = "success" | "pending" | "failed";

type Receipt = {
  status: PurchaseStatus;
  message: string;
  reference: string;
  label: string;
  headline: string;
  bundleType: string;
  duration: string;
  network: Network;
  phone: string;
  timestamp: string;
};

function normalizePurchaseStatus(status?: string): PurchaseStatus {
  const normalized = status?.toLowerCase();
  if (normalized === "success" || normalized === "completed") return "success";
  if (normalized === "failed") return "failed";
  return "pending";
}

interface ParsedPlanInfo {
  capacity: string;
  validity: string;
  tag: string | null;
  rawLabel: string;
}

function parsePlanInfo(rawLabel: string, fallbackValidity?: string): ParsedPlanInfo {
  const label = (rawLabel || "").trim();

  const speedMatch = label.match(/(\d+(?:\.\d+)?)\s*(MBPS|GBPS|KBPS)/i);
  const sizeMatch = label.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|KB)/i);

  let capacity = "";
  if (speedMatch) {
    capacity = `${speedMatch[1].replace(/\.0+$/, "")} ${speedMatch[2].toUpperCase()}`;
  } else if (sizeMatch) {
    capacity = `${sizeMatch[1].replace(/\.0+$/, "")}${sizeMatch[2].toUpperCase()}`;
  } else {
    const underscoreMatch = label.match(/(\d+)\s*(mb|gb)/i);
    if (underscoreMatch) {
      capacity = `${underscoreMatch[1]}${underscoreMatch[2].toUpperCase()}`;
    } else {
      capacity = label.replace(/[_-]/g, " ").split(/\s+/).slice(0, 2).join(" ") || "Data";
    }
  }

  const extractedDuration = extractPlanDuration(label, fallbackValidity);
  const validity = extractedDuration || "30 Days";

  let tag: string | null = null;
  if (/awoof/i.test(label)) tag = "AWOOF";
  else if (/odu/i.test(label)) tag = "ODU";
  else if (/share/i.test(label)) tag = "SHARE";
  else if (/broad\s*band/i.test(label)) tag = "BROADBAND";

  return { capacity, validity, tag, rawLabel: label };
}

const networks: Array<{ id: Network; label: string; color: string; logo: string }> = [
  { id: "MTN", label: "MTN", color: "#FFCC00", logo: "/providers/mtn-logo.png" },
  { id: "AIRTEL", label: "Airtel", color: "#E60000", logo: "/providers/airtel-logo.png" },
  { id: "GLO", label: "Glo", color: "#00843D", logo: "/providers/glo-logo.png" },
  { id: "9MOBILE", label: "9mobile", color: "#84BD00", logo: "/providers/9mobile-logo.png" },
];

const categories: Array<{ id: Category; label: string }> = [
  { id: "GENERAL", label: "General" },
  { id: "SME", label: "SME Data" },
  { id: "GIFTING", label: "Corp Gifting" },
  { id: "DIRECT", label: "Direct" },
];

const PLAN_CACHE_TTL_MS = 5 * 60 * 1000;
const planCache = new Map<Network, { plans: Plan[]; expiresAt: number }>();
const planRequests = new Map<Network, Promise<Plan[]>>();

export function invalidateDataPlanCache(network?: Network) {
  if (network) planCache.delete(network);
  else planCache.clear();
}

export function getCachedPlans(network: Network): Plan[] | null {
  const cached = planCache.get(network);
  if (cached && cached.expiresAt > Date.now()) return cached.plans;
  if (cached) planCache.delete(network);
  return null;
}

export function preloadAllDataPlans() {
  const networks: Network[] = ["MTN", "AIRTEL", "GLO", "9MOBILE"];
  return Promise.allSettled(networks.map((n) => loadCachedPlans(n)));
}

function loadCachedPlans(network: Network, forceReload = false) {
  if (forceReload) planCache.delete(network);
  const cachedPlans = planCache.get(network);
  if (cachedPlans && cachedPlans.expiresAt > Date.now()) return Promise.resolve(cachedPlans.plans);
  if (cachedPlans) planCache.delete(network);
  const pendingRequest = planRequests.get(network);
  if (pendingRequest) return pendingRequest;
  const request = invokeSupabaseFunction<{ plans: Plan[] }>("data-services", { network })
    .then((response) => {
      const nextPlans = response.plans;
      planCache.set(network, { plans: nextPlans, expiresAt: Date.now() + PLAN_CACHE_TTL_MS });
      return nextPlans;
    })
    .finally(() => planRequests.delete(network));
  planRequests.set(network, request);
  return request;
}

export function preloadDataPlans(network: Network = "MTN") {
  return loadCachedPlans(network);
}

function formatNaira(amount: number) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);
}

function planCapacity(label: string) {
  const match = label.match(/(\d+(?:\.\d+)?)\s*(KB|MB|GB|TB)/i);
  if (!match) return Number.POSITIVE_INFINITY;
  const amount = Number(match[1]);
  const unit = match[2].toUpperCase();
  return amount * (unit === "KB" ? 1 / 1024 : unit === "GB" ? 1024 : unit === "TB" ? 1024 * 1024 : 1);
}

function detectCarrierFromPhone(input: string): Network | null {
  const digits = input.replace(/\D/g, "");
  if (digits.length < 4) return null;
  const prefix = digits.startsWith("234") ? `0${digits.slice(3, 6)}` : digits.slice(0, 4);

  if (/^(0803|0806|0703|0706|0813|0816|0810|0814|0903|0906|0913|0916)/.test(prefix)) return "MTN";
  if (/^(0802|0808|0708|0812|0701|0902|0901|0907|0912)/.test(prefix)) return "AIRTEL";
  if (/^(0805|0807|0705|0815|0811|0905|0915)/.test(prefix)) return "GLO";
  if (/^(0809|0818|0817|0909|0908)/.test(prefix)) return "9MOBILE";
  return null;
}

async function submitDataPurchase(request: Record<string, unknown>): Promise<PurchaseResponse> {
  let response = await invokeSupabaseFunction<PurchaseResponse>("data-purchase", request);
  for (let attempt = 0; response.status === "pending" && attempt < 2; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    response = await invokeSupabaseFunction<PurchaseResponse>("data-purchase", request);
  }
  return response;
}

export function DataPurchaseShell() {
  const router = useRouter();
  const { theme } = useThemeMode();
  const isDark = theme === "dark";

  const [network, setNetwork] = useState<Network>("MTN");
  const [category, setCategory] = useState<Category>("GENERAL");
  const initialCachedPlans = getCachedPlans(network) || [];
  const [plans, setPlans] = useState<Plan[]>(initialCachedPlans);
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(initialCachedPlans.length === 0);
  const [purchasing, setPurchasing] = useState(false);
  const isExecutingRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [receiptBusy, setReceiptBusy] = useState<"share" | "download" | null>(null);
  const [receiptNotice, setReceiptNotice] = useState("");
  const [showCheckout, setShowCheckout] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  function goHome() {
    if (typeof window !== "undefined" && window.location.pathname === "/app") {
      window.dispatchEvent(new CustomEvent("app-tab-change", { detail: "home" }));
    } else {
      router.push("/app");
    }
  }

  function chooseNetwork(net: Network) {
    setNetwork(net);
    setSelectedPlan(null);
    setLoading(true);
    setErrorMessage("");
  }

  function choosePhone(val: string) {
    setPhone(val);
    const autoDetected = detectCarrierFromPhone(val);
    if (autoDetected && autoDetected !== network) {
      setNetwork(autoDetected);
      setSelectedPlan(null);
      setLoading(true);
      setErrorMessage("");
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function fetchBalance() {
      try {
        const bal = await getWalletBalance();
        if (!cancelled) setBalance(bal);
      } catch (err) {
        console.error("Wallet balance fetch error:", err);
      }
    }
    void fetchBalance();
    return () => { cancelled = true; };
  }, [reloadKey]);

  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === "visible" && !getCachedPlans(network)) {
        setReloadKey((k) => k + 1);
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [network]);

  useEffect(() => {
    let cancelled = false;
    loadCachedPlans(network)
      .then((loaded) => {
        if (cancelled) return;
        const sorted = [...loaded].sort((a, b) => {
          const capA = planCapacity(a.label);
          const capB = planCapacity(b.label);
          if (capA !== capB) return capA - capB;
          return a.price - b.price;
        });
        setPlans(sorted);
        setLoading(false);

        const inCurrentCat = sorted.filter((p) => (p.category || "GENERAL").toUpperCase() === category);
        setSelectedPlan((prev) => {
          if (prev) {
            const refreshedSame =
              inCurrentCat.find((p) => p.code === prev.code) ||
              sorted.find((p) => p.code === prev.code);
            if (refreshedSame) return refreshedSame;
          }
          if (inCurrentCat.length > 0) return inCurrentCat[0];
          if (sorted.length > 0) return sorted[0];
          return null;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(safeErrorMessage(err, "An error occurred."));
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [network, category, reloadKey]);

  const availablePlans = plans.filter((p) => {
    const planCat = (p.category || "GENERAL").toUpperCase();
    return planCat === category;
  });

  const currentNetworkObj = networks.find((n) => n.id === network) || networks[0];
  const detectedNetwork = detectCarrierFromPhone(phone);
  const validPhone = phone.replace(/\D/g, "").length === 11;
  const isPurchaseUnavailable = Boolean(selectedPlan && selectedPlan.purchaseAvailable === false);
  const isReadyToBuy = Boolean(selectedPlan && validPhone && !loading && !isPurchaseUnavailable);

  function openCheckout() {
    if (!validPhone) {
      setErrorMessage("Enter an 11-digit phone number first.");
      return;
    }
    if (!selectedPlan) {
      setErrorMessage("Please select a data plan.");
      return;
    }
    setErrorMessage("");
    setIdempotencyKey(crypto.randomUUID());
    setShowCheckout(true);
  }

  async function handlePasskeyPurchase() {
    if (!selectedPlan || !validPhone || isExecutingRef.current || purchasing) return;
    isExecutingRef.current = true;
    setPurchasing(true);
    setErrorMessage("");

    try {
      const options = await invokeSupabaseFunction<PublicKeyCredentialRequestOptionsJSON>("passkey-auth", {
        action: "transaction-options",
        purchase: {
          network,
          phone,
          selectionToken: selectedPlan.selectionToken,
        },
      });
      const authResponse = await startAuthentication({ optionsJSON: options });
      const { transactionAuthorization } = await invokeSupabaseFunction<{
        transactionAuthorization: string;
      }>("passkey-auth", {
        action: "transaction-verify",
        response: authResponse,
      });

      const purchaseRes = await submitDataPurchase({
        network,
        planCode: selectedPlan.code,
        selectionToken: selectedPlan.selectionToken,
        phone,
        idempotencyKey,
        transactionAuthorization,
      });

      const status = normalizePurchaseStatus(purchaseRes.status);
      if (status === "failed") {
        throw new Error(sanitizeServiceMessage(purchaseRes.message || "Data purchase failed.") || "Data purchase failed.");
      }
      const bundleDetails = resolveDataBundleDetails({
        rawLabel: selectedPlan.label,
        category: selectedPlan.category || category,
        fallbackDuration: selectedPlan.validityPeriod,
        network,
      });
      setReceiptNotice("");
      setReceipt({
        status,
        message: sanitizeServiceMessage(purchaseRes.message || (
          status === "pending"
            ? "Your data purchase is being checked. Do not submit it again yet."
            : "Data purchase successful!"
        )) || "Data purchase status is being checked.",
        reference: purchaseRes.reference || `DATA-${Date.now()}`,
        label: bundleDetails.planDisplay,
        headline: bundleDetails.headline,
        bundleType: bundleDetails.bundleType,
        duration: bundleDetails.duration,
        network,
        phone,
        timestamp: formatExactReceiptTimestamp(new Date()),
      });
      setShowCheckout(false);
      setPin("");
      setReloadKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = safeErrorMessage(err, "An error occurred.") || "Biometric authentication failed.";
      setErrorMessage(msg);
      const lowerMsg = msg.toLowerCase();
      if (!lowerMsg.includes("being checked") && !lowerMsg.includes("already being processed")) {
        setIdempotencyKey(crypto.randomUUID());
      }
      invalidateDataPlanCache(network);
      setReloadKey((k) => k + 1);
    } finally {
      isExecutingRef.current = false;
      setPurchasing(false);
    }
  }

  async function handlePinPurchase(e: FormEvent) {
    e.preventDefault();
    if (!selectedPlan || !validPhone || isExecutingRef.current || purchasing) return;
    if (pin.length !== 4) {
      setErrorMessage("Enter your 4-digit transaction PIN.");
      return;
    }
    isExecutingRef.current = true;
    setPurchasing(true);
    setErrorMessage("");

    try {
      const purchaseRes = await submitDataPurchase({
        network,
        planCode: selectedPlan.code,
        selectionToken: selectedPlan.selectionToken,
        phone,
        pin,
        idempotencyKey,
      });

      const status = normalizePurchaseStatus(purchaseRes.status);
      if (status === "failed") {
        throw new Error(sanitizeServiceMessage(purchaseRes.message || "Data purchase failed.") || "Data purchase failed.");
      }
      const bundleDetails = resolveDataBundleDetails({
        rawLabel: selectedPlan.label,
        category: selectedPlan.category || category,
        fallbackDuration: selectedPlan.validityPeriod,
        network,
      });
      setReceiptNotice("");
      setReceipt({
        status,
        message: sanitizeServiceMessage(purchaseRes.message || (
          status === "pending"
            ? "Your data purchase is being checked. Do not submit it again yet."
            : "Data purchase successful!"
        )) || "Data purchase status is being checked.",
        reference: purchaseRes.reference || `DATA-${Date.now()}`,
        label: bundleDetails.planDisplay,
        headline: bundleDetails.headline,
        bundleType: bundleDetails.bundleType,
        duration: bundleDetails.duration,
        network,
        phone,
        timestamp: formatExactReceiptTimestamp(new Date()),
      });
      setShowCheckout(false);
      setPin("");
      setReloadKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = safeErrorMessage(err, "An error occurred.") || "Purchase could not be completed.";
      setErrorMessage(msg);
      const lowerMsg = msg.toLowerCase();
      if (!lowerMsg.includes("being checked") && !lowerMsg.includes("already being processed")) {
        setIdempotencyKey(crypto.randomUUID());
      }
      invalidateDataPlanCache(network);
      setReloadKey((k) => k + 1);
    } finally {
      isExecutingRef.current = false;
      setPurchasing(false);
    }
  }

  const parsedActivePlan = selectedPlan ? parsePlanInfo(selectedPlan.label, selectedPlan.validityPeriod) : null;
  const isInsufficient = balance !== null && selectedPlan !== null && balance < selectedPlan.price;

  return (
    <main className={`min-h-screen transition-colors duration-200 antialiased pb-32 ${
      isDark ? "bg-[#0b0e14] text-white" : "bg-[#f8fafc] text-slate-900"
    }`}>
      <WebDesktopSidebar active="data" />

      <div className="mx-auto w-full max-w-md px-4 pt-3 space-y-4">
        {/* Header Bar matching mobile ScreenHeader */}
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={goHome}
            aria-label="Back to dashboard"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-all active:scale-95 cursor-pointer ${
              isDark
                ? "bg-[#141721] border-[#222634] text-slate-300 hover:text-white"
                : "bg-white border-slate-200 text-slate-700 hover:text-slate-900 shadow-2xs"
            }`}
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="min-w-0">
            <h1 className={`text-xl font-extrabold tracking-tight truncate ${
              isDark ? "text-white" : "text-slate-900"
            }`}>
              Buy Data Bundle
            </h1>
            <p className={`text-xs font-semibold truncate ${
              isDark ? "text-slate-400" : "text-slate-500"
            }`}>
              Instant SME, Gifting &amp; Corporate Data
            </p>
          </div>
        </header>

        {/* Section 1: Carrier Selector */}
        <section>
          <span className={`block text-[11px] font-bold uppercase tracking-wider mb-2 ${
            isDark ? "text-slate-400" : "text-slate-600"
          }`}>
            SELECT NETWORK OPERATOR
          </span>
          <div className="grid grid-cols-4 gap-2">
            {networks.map((item) => {
              const isSelected = network === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => chooseNetwork(item.id)}
                  style={{
                    borderColor: isSelected ? item.color : undefined,
                    boxShadow: isSelected ? `0 0 12px ${item.color}35` : undefined,
                  }}
                  className={`relative flex flex-col items-center justify-center gap-1.5 rounded-2xl border p-2.5 transition-all cursor-pointer ${
                    isSelected
                      ? isDark
                        ? "bg-[#181B25] border-2"
                        : "bg-white border-2 shadow-xs"
                      : isDark
                      ? "bg-[#141721] border-[#222634] text-slate-400 hover:border-slate-700"
                      : "bg-white border-slate-200 text-slate-700 hover:border-slate-300 shadow-2xs"
                  }`}
                >
                  <div
                    className="flex h-11 w-11 items-center justify-center rounded-full p-1.5 shadow-sm"
                    style={{ backgroundColor: item.color }}
                  >
                    <Image src={item.logo} alt={item.label} width={30} height={30} className="h-full w-full object-contain" />
                  </div>
                  <span
                    className="text-xs font-bold"
                    style={{
                      color: isSelected ? item.color : isDark ? "#94A3B8" : "#475569",
                    }}
                  >
                    {item.label}
                  </span>
                  {isSelected && (
                    <span
                      className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2"
                      style={{
                        backgroundColor: item.color,
                        boxShadow: `0 0 6px ${item.color}`,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Section 2: Segmented Category Tabs - Grid 4 Columns (No Wrap) */}
        <div className={`grid grid-cols-4 gap-1 p-1 rounded-xl border transition-colors ${
          isDark
            ? "bg-[#181B25] border-[rgba(255,255,255,0.08)]"
            : "bg-slate-100 border-slate-200"
        }`}>
          {categories.map((item) => {
            const isActive = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setCategory(item.id);
                  const inCat = plans.filter((p) => (p.category || "GENERAL").toUpperCase() === item.id);
                  if (inCat.length > 0) setSelectedPlan(inCat[0]);
                  else setSelectedPlan(null);
                }}
                className={`py-2 px-1 text-center text-[11px] sm:text-xs font-bold rounded-lg transition-all truncate whitespace-nowrap cursor-pointer ${
                  isActive
                    ? isDark
                      ? "bg-[#1C1F29] text-blue-400 shadow-xs border border-[rgba(255,255,255,0.06)] font-extrabold"
                      : "bg-white text-blue-600 shadow-xs border border-slate-200/80 font-extrabold"
                    : isDark
                    ? "text-slate-400 hover:text-slate-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Section 3: Beneficiary Phone Number */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className={`text-xs font-bold ${isDark ? "text-slate-300" : "text-slate-700"}`}>
              Beneficiary Phone Number
            </label>
            {detectedNetwork && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-bold border"
                style={{
                  backgroundColor: `${currentNetworkObj.color}15`,
                  borderColor: `${currentNetworkObj.color}40`,
                  color: currentNetworkObj.color,
                }}
              >
                {detectedNetwork}
              </span>
            )}
          </div>
          <div
            className={`relative flex items-center rounded-2xl border transition-all ${
              isDark
                ? "bg-[#181B25] border-[rgba(255,255,255,0.12)] text-white"
                : "bg-white border-slate-200 text-slate-900 shadow-2xs"
            }`}
            style={{
              borderColor: detectedNetwork ? currentNetworkObj.color : undefined,
              boxShadow: detectedNetwork ? `0 0 10px ${currentNetworkObj.color}25` : undefined,
            }}
          >
            <div className="pl-3.5 pr-2" style={{ color: currentNetworkObj.color }}>
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
              </svg>
            </div>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={11}
              value={phone}
              onChange={(e) => choosePhone(e.target.value)}
              placeholder="Enter 11-digit phone number"
              className={`w-full bg-transparent py-3 pr-9 font-mono text-base font-bold outline-none ${
                isDark ? "text-white placeholder-slate-500" : "text-slate-900 placeholder-slate-400"
              }`}
            />
            {phone && (
              <button
                type="button"
                onClick={() => setPhone("")}
                className="absolute right-3 text-slate-400 hover:text-slate-600 dark:hover:text-white"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Section 4: Available Plans Grid */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className={`text-[11px] font-bold uppercase tracking-wider ${
              isDark ? "text-slate-400" : "text-slate-600"
            }`}>
              {loading
                ? "LOADING PLANS..."
                : `AVAILABLE ${network} ${category} PLANS (${availablePlans.length})`}
            </span>
          </div>

          {errorMessage && (
            <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs text-rose-500">
              <span>{errorMessage}</span>
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="font-bold underline cursor-pointer">
                Retry
              </button>
            </div>
          )}

          {!loading && !errorMessage && availablePlans.length === 0 && (
            <div className={`rounded-2xl border border-dashed py-10 text-center ${
              isDark ? "border-[#222634] bg-[#141721] text-slate-400" : "border-slate-300 bg-white text-slate-500"
            }`}>
              <p className="text-xs font-semibold">No {category.toLowerCase()} plans currently available for {network}.</p>
            </div>
          )}

          {/* 3-Column Grid of Plan Cards matching mobile layout */}
          <div className="grid grid-cols-3 gap-2">
            {availablePlans.map((plan) => {
              const isSelected = selectedPlan?.code === plan.code;
              const parsed = parsePlanInfo(plan.label, plan.validityPeriod);

              return (
                <button
                  key={plan.code}
                  type="button"
                  onClick={() => setSelectedPlan(plan)}
                  style={{
                    borderColor: isSelected ? currentNetworkObj.color : undefined,
                  }}
                  className={`relative flex flex-col items-center justify-between rounded-xl p-2.5 min-h-[105px] border transition-all cursor-pointer ${
                    isSelected
                      ? isDark
                        ? "bg-[#181B25] border-2 shadow-sm"
                        : "bg-white border-2 shadow-xs"
                      : isDark
                      ? "bg-[#141721] border-[#222634] hover:border-slate-700"
                      : "bg-white border-slate-200 hover:border-slate-300 shadow-2xs"
                  }`}
                >
                  {/* Selected Indicator Checkmark */}
                  {isSelected && (
                    <div
                      className="absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full text-slate-950 font-black shadow-xs"
                      style={{ backgroundColor: currentNetworkObj.color }}
                    >
                      <svg className="h-2.5 w-2.5 stroke-slate-950 stroke-[3]" fill="none" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                  )}

                  {/* Top Tag Badge */}
                  {parsed.tag ? (
                    <span className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide truncate max-w-[90%] ${
                      isSelected
                        ? "bg-blue-500/15 text-blue-500"
                        : isDark
                        ? "bg-[#1e2330] text-slate-400"
                        : "bg-slate-100 text-slate-600"
                    }`}>
                      {parsed.tag}
                    </span>
                  ) : (
                    <div className="h-4" />
                  )}

                  {/* Middle: Plan Capacity + Validity */}
                  <div className="text-center w-full my-1">
                    <span
                      className="block text-xs sm:text-sm font-extrabold truncate"
                      style={{ color: isSelected ? currentNetworkObj.color : isDark ? "#FFFFFF" : "#0F172A" }}
                    >
                      {parsed.capacity}
                    </span>
                    <span className={`block text-[10px] font-medium mt-0.5 truncate ${
                      isDark ? "text-slate-400" : "text-slate-500"
                    }`}>
                      {parsed.validity}
                    </span>
                  </div>

                  {/* Bottom: Price Box */}
                  <div className={`w-full rounded-lg py-1 px-1.5 text-center transition-colors ${
                    isDark ? "bg-[#0b0e14]" : "bg-slate-100"
                  }`}>
                    <span className={`text-[11px] sm:text-xs font-black font-mono block truncate ${
                      isDark ? "text-white" : "text-slate-900"
                    }`}>
                      {formatNaira(plan.price)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Floating Buy Bar above bottom nav */}
      {selectedPlan && parsedActivePlan && (
        <div className={`fixed bottom-20 left-4 right-4 max-w-md mx-auto z-20 flex items-center justify-between gap-3 rounded-2xl border p-3.5 shadow-xl transition-all ${
          isDark
            ? "bg-[#141721]/95 border-[#222634] text-white backdrop-blur-md"
            : "bg-white/95 border-slate-200 text-slate-900 shadow-[0_8px_30px_rgba(0,0,0,0.12)] backdrop-blur-md"
        }`}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-slate-950"
                style={{ backgroundColor: currentNetworkObj.color }}
              >
                {network}
              </span>
              <span className={`text-xs font-extrabold truncate ${isDark ? "text-white" : "text-slate-900"}`}>
                {parsedActivePlan.capacity} ({parsedActivePlan.validity})
              </span>
            </div>
            <p className="mt-0.5 font-mono text-xs font-black" style={{ color: currentNetworkObj.color }}>
              {formatNaira(selectedPlan.price)} <span className={`font-normal ${isDark ? "text-slate-400" : "text-slate-500"}`}>→ {phone || "Phone"}</span>
            </p>
          </div>

          <button
            type="button"
            disabled={Boolean(purchasing || isPurchaseUnavailable || !validPhone)}
            onClick={openCheckout}
            style={{ backgroundColor: currentNetworkObj.color }}
            className="shrink-0 flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-black text-slate-950 uppercase tracking-wider shadow-md transition-transform hover:brightness-105 active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <span>Buy Data</span>
            <svg className="h-3.5 w-3.5 fill-current" viewBox="0 0 24 24">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
            </svg>
          </button>
        </div>
      )}

      {/* Bottom Sheet Review & Confirm Modal */}
      {showCheckout && selectedPlan && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-t-3xl border-t p-5 shadow-2xl transition-colors ${
            isDark ? "bg-[#141721] border-[#222634] text-white" : "bg-white border-slate-200 text-slate-900"
          }`}>
            {/* Modal Pill Handle */}
            <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-slate-300 dark:bg-slate-700" />

            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <span
                  className="rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase text-slate-950"
                  style={{ backgroundColor: currentNetworkObj.color }}
                >
                  {network}
                </span>
                <h3 className={`text-base font-extrabold ${isDark ? "text-white" : "text-slate-900"}`}>
                  Review &amp; Confirm
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckout(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Summary Card */}
            <div className={`rounded-2xl border p-4 mb-4 space-y-2.5 ${
              isDark ? "bg-[#0b0e14] border-[#1e2330]" : "bg-slate-50 border-slate-200"
            }`}>
              <div className="flex justify-between items-center text-xs">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Selected Plan</span>
                <span className={`font-extrabold ${isDark ? "text-white" : "text-slate-900"}`}>
                  {selectedPlan.label}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Recipient Phone</span>
                <span className={`font-mono font-bold ${isDark ? "text-white" : "text-slate-900"}`}>
                  {phone}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs pt-2 border-t ">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Debit Amount</span>
                <span className="font-mono text-base font-black text-blue-500">
                  {formatNaira(selectedPlan.price)}
                </span>
              </div>
            </div>

            {isInsufficient ? (
              <div className="space-y-4 py-2">
                <div className={`rounded-2xl border p-4 text-center ${
                  isDark ? "bg-rose-500/10 border-rose-500/25 text-rose-400" : "bg-rose-50 border-rose-200 text-rose-700"
                }`}>
                  <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/20 text-rose-500">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                  </div>
                  <h4 className="text-sm font-extrabold tracking-tight">Insufficient Wallet Balance</h4>
                  <p className="mt-1 text-xs opacity-90 leading-relaxed">
                    Your wallet balance of <span className="font-mono font-black">{formatNaira(balance || 0)}</span> is not enough to complete this data purchase.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCheckout(false)}
                    className={`flex h-11 items-center justify-center rounded-xl border text-xs font-bold transition active:scale-95 cursor-pointer ${
                      isDark
                        ? "bg-[#181B25] border-[#222634] text-slate-300 hover:bg-[#1e2330]"
                        : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCheckout(false);
                      window.dispatchEvent(new CustomEvent("app-tab-change", { detail: "funding" }));
                    }}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md transition active:scale-95 cursor-pointer"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                    </svg>
                    <span>Fund Wallet</span>
                  </button>
                </div>
              </div>
            ) : (
            <form onSubmit={handlePinPurchase} className="space-y-4">
              {purchasing && (
                <div className="flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-blue-500/10 text-blue-500 text-xs font-bold animate-pulse">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
                  <span>Securing & Processing Transaction...</span>
                </div>
              )}
              <div>
                <label className={`block text-[11px] font-bold uppercase tracking-wider mb-2 text-center ${
                  isDark ? "text-slate-300" : "text-slate-700"
                }`}>
                  Enter 4-Digit Security PIN
                </label>
                <div className="flex justify-center">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                    placeholder="••••"
                    autoFocus
                    className={`w-36 text-center tracking-[12px] font-mono text-2xl font-black py-2.5 rounded-xl border outline-none ${
                      isDark
                        ? "bg-[#0b0e14] border-[#222634] text-white focus:border-blue-500"
                        : "bg-slate-50 border-slate-300 text-slate-900 focus:border-blue-600"
                    }`}
                  />
                </div>
              </div>

              {errorMessage && (
                <p className="text-center text-xs font-semibold text-rose-500">
                  {errorMessage}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handlePasskeyPurchase()}
                  disabled={purchasing}
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition active:scale-95 cursor-pointer ${
                    isDark
                      ? "bg-[#181B25] border-[#222634] text-slate-200 hover:bg-[#1e2330]"
                      : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 11c0 3.517-1.009 6.799-2.753 9.571m-3.44-2.04l.054-.09A13.916 13.916 0 008 11a4 4 0 118 0c0 1.017-.07 2.019-.203 3m-2.118 6.844A21.88 21.88 0 0015.171 17m3.839 1.132c.645-2.266.99-4.659.99-7.132A8 8 0 004 11m0 0a8 8 0 008 8m0 0v1" />
                  </svg>
                  <span>Passkey</span>
                </button>

                <button
                  type="submit"
                  disabled={purchasing || pin.length !== 4}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md transition active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  {purchasing ? (
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  ) : (
                    <span>Authorize</span>
                  )}
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      {/* Transaction Receipt Modal (Price Hidden — Shows Bundle Type, Duration & Exact Timestamp) */}
      {receipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-sm rounded-3xl border p-5 sm:p-6 text-center shadow-2xl transition-colors ${
            isDark ? "bg-[#141721] border-[#222634] text-white" : "bg-white border-slate-200 text-slate-900"
          }`}>
            <div className={`mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full ${
              receipt.status === "pending"
                ? "bg-amber-500/15 text-amber-500"
                : receipt.status === "failed"
                  ? "bg-rose-500/15 text-rose-500"
                  : "bg-emerald-500/15 text-emerald-500"
            }`}>
              <svg className="h-8 w-8 stroke-[3]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                {receipt.status === "pending" ? (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v5l3 2" />
                  </>
                ) : receipt.status === "failed" ? (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                )}
              </svg>
            </div>

            <h3 className={`text-lg font-extrabold ${isDark ? "text-white" : "text-slate-900"}`}>
              {receipt.network} {receipt.headline}
            </h3>
            <span className={`mt-1.5 inline-block rounded-full px-3 py-0.5 text-[11px] font-bold ${
              receipt.status === "pending"
                ? "bg-amber-500/15 text-amber-500"
                : receipt.status === "failed"
                  ? "bg-rose-500/15 text-rose-500"
                  : "bg-emerald-500/15 text-emerald-500"
            }`}>
              {receipt.status === "pending" ? "Delivery In Progress" : receipt.status === "failed" ? "Delivery Failed" : "Bundle Delivered"}
            </span>

            <div className={`mt-4 rounded-2xl border p-3.5 text-left space-y-2.5 text-xs ${
              isDark ? "bg-[#0b0e14] border-[#1e2330]" : "bg-slate-50 border-slate-200"
            }`}>
              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Data Plan</span>
                <span className={`font-bold text-right ${isDark ? "text-white" : "text-slate-900"}`}>{receipt.label}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Bundle Type</span>
                <span className={`font-bold text-right ${isDark ? "text-white" : "text-slate-900"}`}>{receipt.bundleType}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Duration</span>
                <span className={`font-bold text-right ${isDark ? "text-emerald-400" : "text-emerald-600"}`}>{receipt.duration}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Recipient</span>
                <span className="font-mono font-bold text-blue-500">{receipt.phone}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Date &amp; Time</span>
                <span className={`font-semibold text-right ${isDark ? "text-slate-200" : "text-slate-800"}`}>{receipt.timestamp}</span>
              </div>
              {receipt.reference && (
                <div className={`flex justify-between gap-3 pt-2 border-t ${isDark ? "border-[#1e2330]" : "border-slate-200"}`}>
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Reference</span>
                  <span className="font-mono text-[11px] font-bold text-blue-500 break-all text-right">{receipt.reference}</span>
                </div>
              )}
            </div>

            {receiptNotice && (
              <p className="mt-2.5 text-[11px] font-semibold text-emerald-500">{receiptNotice}</p>
            )}

            {/* Share as Image & Download Image Buttons (Strictly No Price) */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={receiptBusy !== null}
                onClick={async () => {
                  try {
                    setReceiptBusy("share");
                    setReceiptNotice("");
                    const mode = await shareDataReceiptImage({
                      network: receipt.network,
                      headline: receipt.headline,
                      planDisplay: receipt.label,
                      bundleType: receipt.bundleType,
                      duration: receipt.duration,
                      recipient: receipt.phone,
                      reference: receipt.reference,
                      timestamp: receipt.timestamp,
                      status: receipt.status,
                    });
                    setReceiptNotice(mode === "shared" ? "Receipt image shared!" : "Receipt image downloaded!");
                  } catch (err) {
                    if (!(err instanceof Error && err.name === "AbortError")) {
                      setReceiptNotice("Could not share receipt image.");
                    }
                  } finally {
                    setReceiptBusy(null);
                  }
                }}
                className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                  isDark
                    ? "bg-[#181B25] border-[#222634] text-slate-200 hover:bg-[#1e2330]"
                    : "bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200"
                }`}
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                </svg>
                <span>{receiptBusy === "share" ? "Preparing..." : "Share Image"}</span>
              </button>

              <button
                type="button"
                disabled={receiptBusy !== null}
                onClick={async () => {
                  try {
                    setReceiptBusy("download");
                    setReceiptNotice("");
                    await downloadDataReceiptImage({
                      network: receipt.network,
                      headline: receipt.headline,
                      planDisplay: receipt.label,
                      bundleType: receipt.bundleType,
                      duration: receipt.duration,
                      recipient: receipt.phone,
                      reference: receipt.reference,
                      timestamp: receipt.timestamp,
                      status: receipt.status,
                    });
                    setReceiptNotice("Receipt image downloaded!");
                  } catch {
                    setReceiptNotice("Could not download receipt image.");
                  } finally {
                    setReceiptBusy(null);
                  }
                }}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                <span>{receiptBusy === "download" ? "Saving..." : "Download Image"}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setReceipt(null);
                setReceiptNotice("");
                goHome();
              }}
              className="mt-2.5 w-full h-11 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md transition active:scale-95 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Persistent Bottom Navigation */}
      <WebBottomNav active="data" />
    </main>
  );
}
