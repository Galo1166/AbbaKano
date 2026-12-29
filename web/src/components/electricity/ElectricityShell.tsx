"use client";

import { useRouter } from "next/navigation";
import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { FormEvent, useEffect, useState } from "react";
import { getWalletBalance, invokeSupabaseFunction, supabase } from "@/lib/supabase";
import { safeErrorMessage, sanitizeServiceMessage } from "@/lib/userFeedback";
import { WebBottomNav } from "@/components/navigation/WebBottomNav";
import { WebDesktopSidebar } from "@/components/navigation/WebDesktopSidebar";
import { useThemeMode } from "@/lib/theme";

type ElectricityProvider = "AEDC" | "IKEDC" | "JED" | "KEDCO" | "PHED";

const providers: Array<{ id: ElectricityProvider; label: string; name: string }> = [
  { id: "AEDC", label: "AEDC", name: "Abuja Electric" },
  { id: "IKEDC", label: "EKEDC", name: "Ikeja Electric" },
  { id: "JED", label: "JED", name: "Jos Electric" },
  { id: "KEDCO", label: "KEDCO", name: "Kano Electric" },
  { id: "PHED", label: "PHED", name: "Port Harcourt Electric" },
];

type ElectricityPurchaseResponse = {
  status?: string;
  message?: string;
  reference?: string;
  token?: string;
  units?: string;
};

type ElectricityReceipt = {
  message: string;
  reference?: string;
  provider: ElectricityProvider;
  meterNumber: string;
  amount: number;
  customerName?: string;
  token?: string;
  units?: string;
};

const presets = [1000, 2000, 3000, 5000, 10000];

function formatNaira(amount: number) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);
}

export function ElectricityShell() {
  const router = useRouter();
  const { theme } = useThemeMode();
  const isDark = theme === "dark";

  const [provider, setProvider] = useState<ElectricityProvider>("AEDC");
  const [meterType, setMeterType] = useState<"PREPAID" | "POSTPAID">("PREPAID");
  const [meterNumber, setMeterNumber] = useState("");
  const [amount, setAmount] = useState("2000");
  const [accountPhone, setAccountPhone] = useState("");
  const [customerName, setCustomerName] = useState<string | null>(null);
  const [meterVerification, setMeterVerification] = useState<"idle" | "checking" | "verified" | "error">("idle");
  const [verifiedSelectionToken, setVerifiedSelectionToken] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [balance, setBalance] = useState<number | null>(null);
  const [purchasing, setPurchasing] = useState(false);
  const [message, setMessage] = useState("");
  const [showCheckout, setShowCheckout] = useState(false);
  const [receipt, setReceipt] = useState<ElectricityReceipt | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState("");

  function goHome() {
    if (typeof window !== "undefined" && window.location.pathname === "/app") {
      window.dispatchEvent(new CustomEvent("app-tab-change", { detail: "home" }));
    } else {
      router.push("/app");
    }
  }

  function downloadReceiptPdf() {
    if (!receipt) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      window.print();
      return;
    }
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Electricity Receipt - ${receipt.meterNumber}</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 30px; color: #1E293B; background: #F8FAFC; }
          .receipt { max-width: 440px; margin: 0 auto; background: #FFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 24px; box-shadow: 0 4px 12px rgba(0,0,0,0.06); }
          .brand { text-align: center; border-bottom: 2px dashed #E2E8F0; padding-bottom: 16px; margin-bottom: 20px; }
          .title { font-size: 20px; font-weight: 800; color: #2563EB; }
          .sub { font-size: 13px; color: #64748B; margin-top: 4px; }
          .badge { display: inline-block; background: #DCFCE7; color: #15803D; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; margin-top: 8px; }
          .token-box { background: #0F172A; color: #FFF; border-radius: 12px; padding: 16px; margin: 16px 0; text-align: center; }
          .token-title { font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 1px; }
          .token-code { font-family: monospace; font-size: 22px; font-weight: 900; color: #38BDF8; letter-spacing: 2px; margin: 8px 0; }
          .token-units { font-size: 13px; font-weight: 600; color: #F8FAFC; }
          table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
          td { padding: 8px 0; border-bottom: 1px solid #F1F5F9; }
          td:first-child { color: #64748B; }
          td:last-child { text-align: right; font-weight: 600; color: #0F172A; }
          .footer { text-align: center; border-top: 2px dashed #E2E8F0; padding-top: 16px; margin-top: 20px; font-size: 11px; color: #94A3B8; }
        </style>
      </head>
      <body>
        <div class="receipt">
          <div class="brand">
            <div class="title">ABBA KANO INVESTMENTS</div>
            <div class="sub">Prepaid Electricity Token Voucher</div>
            <div class="badge">PAYMENT SUCCESSFUL</div>
          </div>
          <div class="token-box">
            <div class="token-title">PREPAID METER TOKEN</div>
            <div class="token-code">${receipt.token || "N/A"}</div>
            ${receipt.units ? `<div class="token-units">Purchased Energy: ${receipt.units}</div>` : ""}
          </div>
          <table>
            <tr><td>DisCo Provider</td><td>${receipt.provider}</td></tr>
            <tr><td>Meter Number</td><td>${receipt.meterNumber}</td></tr>
            ${receipt.customerName ? `<tr><td>Customer Name</td><td>${receipt.customerName}</td></tr>` : ""}
            <tr><td>Amount Paid</td><td>₦${receipt.amount.toLocaleString()}</td></tr>
            ${receipt.reference ? `<tr><td>Reference ID</td><td>${receipt.reference}</td></tr>` : ""}
            <tr><td>Payment Method</td><td>AbbaKano Wallet</td></tr>
            <tr><td>Date & Time</td><td>${new Date().toLocaleString()}</td></tr>
          </table>
          <div class="footer">
            Enter the 20-digit token into your Customer Interface Unit (CIU) keypad.<br/>
            Thank you for choosing AbbaKano Data Sub!
          </div>
        </div>
        <script>
          window.onload = function() { window.print(); };
        </script>
      </body>
      </html>
    `;
    printWindow.document.write(html);
    printWindow.document.close();
  }

  useEffect(() => {
    let cancelled = false;
    async function loadBalance() {
      try {
        const bal = await getWalletBalance();
        if (!cancelled) setBalance(bal);

        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (user) {
          const { data: profile, error: profileError } = await supabase
            .from("profiles")
            .select("phone")
            .eq("id", user.id)
            .maybeSingle();
          if (profileError) throw profileError;
          if (!cancelled) setAccountPhone(profile?.phone || user.phone || "");
        }
      } catch (err) {
        console.error("Wallet balance fetch error:", err);
      }
    }
    void loadBalance();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const rawMeter = meterNumber.replace(/\D/g, "");
    if (rawMeter.length < 10) return;

    let active = true;
    invokeSupabaseFunction<{ customerName: string; selectionToken: string }>("electricity-services", {
      action: "verify-meter",
      provider,
      meterNumber: rawMeter,
      meterType,
    })
      .then((res) => {
        if (!active) return;
        setCustomerName(res.customerName);
        setVerifiedSelectionToken(res.selectionToken);
        setMeterVerification("verified");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setCustomerName(null);
        setVerifiedSelectionToken(null);
        setMeterVerification("error");
        setMessage(safeErrorMessage(error, "Could not verify electricity meter."));
      });

    return () => { active = false; };
  }, [provider, meterNumber, meterType]);

  function updateMeterNumber(value: string) {
    const cleaned = value.replace(/\D/g, "").slice(0, 14);
    setMeterNumber(cleaned);
    setIdempotencyKey("");
    setCustomerName(null);
    setVerifiedSelectionToken(null);
    setMessage("");
    setMeterVerification(cleaned.length >= 10 ? "checking" : "idle");
  }

  function chooseProvider(nextProvider: ElectricityProvider) {
    setProvider(nextProvider);
    setIdempotencyKey("");
    setCustomerName(null);
    setVerifiedSelectionToken(null);
    setMessage("");
    setMeterVerification(meterNumber.replace(/\D/g, "").length >= 10 ? "checking" : "idle");
  }

  const numericAmount = Number(amount || 0);
  const canReview = meterNumber.replace(/\D/g, "").length >= 10 &&
    numericAmount >= 500 &&
    meterVerification === "verified" &&
    Boolean(verifiedSelectionToken);
  const isInsufficient = balance !== null && numericAmount > balance;

  function completePurchase(purchaseRes: ElectricityPurchaseResponse): boolean {
    if (purchaseRes.status !== "success") {
      const statusMessage = sanitizeServiceMessage(
        purchaseRes.message || "Your electricity purchase is still being processed.",
      );
      setMessage(
        `${statusMessage || "Your electricity purchase is still being processed."}${
          purchaseRes.reference ? ` Reference: ${purchaseRes.reference}.` : ""
        } Do not submit the purchase again yet.`,
      );
      return false;
    }

    setReceipt({
      message: sanitizeServiceMessage(purchaseRes.message || "") ||
        "Electricity purchase successful.",
      reference: purchaseRes.reference,
      provider,
      meterNumber,
      amount: numericAmount,
      customerName: customerName || undefined,
      token: purchaseRes.token,
      units: purchaseRes.units,
    });
    setShowCheckout(false);
    setPin("");
    setIdempotencyKey("");
    return true;
  }

  async function handlePasskeyPurchase() {
    if (!canReview) return;
    setPurchasing(true);
    setMessage("");

    try {
      const options = await invokeSupabaseFunction<PublicKeyCredentialRequestOptionsJSON>("passkey-auth", {
        action: "transaction-options",
        purchase: {
          network: provider,
          phone: accountPhone,
          selectionToken: verifiedSelectionToken,
          amount: numericAmount,
        },
      });
      const authResponse = await startAuthentication({ optionsJSON: options });
      const { transactionAuthorization } = await invokeSupabaseFunction<{
        transactionAuthorization: string;
      }>("passkey-auth", {
        action: "transaction-verify",
        response: authResponse,
      });

      const purchaseRes = await invokeSupabaseFunction<ElectricityPurchaseResponse>("electricity-purchase", {
        provider,
        meterNumber: meterNumber.replace(/\D/g, ""),
        meterType,
        amount: numericAmount,
        phone: accountPhone,
        selectionToken: verifiedSelectionToken,
        idempotencyKey,
        transactionAuthorization,
      });

      if (!completePurchase(purchaseRes)) return;
      const updatedBal = await getWalletBalance();
      setBalance(updatedBal);
    } catch (err: unknown) {
      setMessage(safeErrorMessage(err, "An error occurred.") || "Biometric authentication failed.");
    } finally {
      setPurchasing(false);
    }
  }

  async function handlePinPurchase(e: FormEvent) {
    e.preventDefault();
    if (!canReview) return;
    if (pin.length !== 4) {
      setMessage("Enter your 4-digit transaction PIN.");
      return;
    }

    setPurchasing(true);
    setMessage("");

    try {
      const purchaseRes = await invokeSupabaseFunction<ElectricityPurchaseResponse>("electricity-purchase", {
        provider,
        meterNumber: meterNumber.replace(/\D/g, ""),
        meterType,
        amount: numericAmount,
        phone: accountPhone,
        selectionToken: verifiedSelectionToken,
        pin,
        idempotencyKey,
      });

      if (!completePurchase(purchaseRes)) return;
      const updatedBal = await getWalletBalance();
      setBalance(updatedBal);
    } catch (err: unknown) {
      setMessage(safeErrorMessage(err, "An error occurred.") || "Purchase could not be completed.");
    } finally {
      setPurchasing(false);
    }
  }

  return (
    <main className={`min-h-screen transition-colors duration-200 antialiased pb-32 ${
      isDark ? "bg-[#0b0e14] text-white" : "bg-[#f8fafc] text-slate-900"
    }`}>
      <WebDesktopSidebar active="home" />

      <div className="mx-auto w-full max-w-md px-4 pt-3 space-y-4">
        {/* Header matching mobile ScreenHeader */}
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
              Electricity Bills
            </h1>
            <p className={`text-xs font-semibold truncate ${
              isDark ? "text-slate-400" : "text-slate-500"
            }`}>
              Instant Token Generation for All DisCos
            </p>
          </div>
        </header>

        {/* SELECT ELECTRICITY DISTRIBUTION COMPANY (DISCO) */}
        <section>
          <span className={`block text-[11px] font-bold uppercase tracking-wider mb-2 ${
            isDark ? "text-slate-400" : "text-slate-600"
          }`}>
            SELECT ELECTRICITY DISTRIBUTION COMPANY (DISCO)
          </span>
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
            {providers.map((item) => {
              const isSelected = provider === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => chooseProvider(item.id)}
                  className={`shrink-0 flex items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 transition-all cursor-pointer ${
                    isSelected
                      ? "border-blue-600 bg-blue-600 text-white font-extrabold shadow-xs"
                      : isDark
                      ? "bg-[#141721] border-[#222634] text-slate-300 hover:border-slate-700"
                      : "bg-white border-slate-200 text-slate-700 hover:border-slate-300 shadow-2xs"
                  }`}
                >
                  <svg className={`h-3.5 w-3.5 fill-current ${isSelected ? "text-white" : "text-amber-500"}`} viewBox="0 0 24 24">
                    <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
                  </svg>
                  <span className="text-xs font-bold">{item.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Prepaid vs Postpaid Segmented Toggle */}
        <div className={`grid grid-cols-2 gap-1 p-1 rounded-xl border transition-colors ${
          isDark
            ? "bg-[#181B25] border-[rgba(255,255,255,0.08)]"
            : "bg-slate-100 border-slate-200"
        }`}>
          {(["PREPAID", "POSTPAID"] as const).map((type) => {
            const isActive = meterType === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => {
                  if (meterType === type) return;
                  setMeterType(type);
                  setCustomerName(null);
                  setVerifiedSelectionToken(null);
                  setMeterVerification(
                    meterNumber.replace(/\D/g, "").length >= 10 ? "checking" : "idle",
                  );
                  setMessage("");
                }}
                className={`py-2.5 px-2 text-center text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap truncate ${
                  isActive
                    ? isDark
                      ? "bg-[#1C1F29] text-blue-400 shadow-xs border border-[rgba(255,255,255,0.06)] font-extrabold"
                      : "bg-white text-blue-600 shadow-xs border border-slate-200/80 font-extrabold"
                    : isDark
                    ? "text-slate-400 hover:text-slate-200"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span className="font-extrabold">{type === "PREPAID" ? "Prepaid" : "Postpaid"}</span>
                <span className="text-[10px] font-medium opacity-70">({type === "PREPAID" ? "Token" : "Bill"})</span>
              </button>
            );
          })}
        </div>

        {/* Meter / Account Number */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className={`text-xs font-bold ${isDark ? "text-slate-300" : "text-slate-700"}`}>
              Meter / Account Number
            </label>
            {meterVerification === "checking" && (
              <span className="text-[10px] font-bold text-blue-500">Verifying...</span>
            )}
            {customerName && (
              <span className="text-[10px] font-bold text-emerald-500">{customerName}</span>
            )}
          </div>
          <div className={`relative flex items-center rounded-2xl border transition-all ${
            isDark
              ? "bg-[#181B25] border-[rgba(255,255,255,0.12)] text-white"
              : "bg-white border-slate-200 text-slate-900 shadow-2xs"
          }`}>
            <div className="pl-3.5 pr-2 text-slate-400">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h10M7 11h10M7 15h4M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z" />
              </svg>
            </div>
            <input
              type="text"
              inputMode="numeric"
              maxLength={14}
              value={meterNumber}
              onChange={(e) => updateMeterNumber(e.target.value)}
              placeholder="Enter meter or account number"
              className={`w-full bg-transparent py-3 pr-4 font-mono text-base font-bold outline-none ${
                isDark ? "text-white placeholder-slate-500" : "text-slate-900 placeholder-slate-400"
              }`}
            />
          </div>
        </div>

        {/* Purchase Amount */}
        <div>
          <label className={`block mb-1.5 text-xs font-bold ${isDark ? "text-slate-300" : "text-slate-700"}`}>
            Recharge Amount (₦)
          </label>
          <div className={`relative flex items-center rounded-2xl border transition-all ${
            isDark
              ? "bg-[#181B25] border-[rgba(255,255,255,0.12)] text-white"
              : "bg-white border-slate-200 text-slate-900 shadow-2xs"
          }`}>
            <span className="pl-4 font-mono text-base font-bold text-slate-400">₦</span>
            <input
              type="text"
              inputMode="numeric"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value.replace(/\D/g, ""));
                setIdempotencyKey("");
              }}
              placeholder="Enter amount (min ₦500)"
              className={`w-full bg-transparent py-3 pl-2 pr-9 font-mono text-base font-bold outline-none ${
                isDark ? "text-white placeholder-slate-500" : "text-slate-900 placeholder-slate-400"
              }`}
            />
          </div>
          <p className={`mt-1 text-[11px] font-medium ${isDark ? "text-slate-400" : "text-slate-500"}`}>
            Amount: {formatNaira(numericAmount || 0)}
          </p>
        </div>

        {/* Amount Presets */}
        <section>
          <span className={`block text-[11px] font-bold uppercase tracking-wider mb-2 ${
            isDark ? "text-slate-400" : "text-slate-600"
          }`}>
            SELECT PRESET AMOUNT
          </span>
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
            {presets.map((preset) => {
              const isSelected = numericAmount === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmount(String(preset));
                    setIdempotencyKey("");
                  }}
                  className={`shrink-0 rounded-2xl border px-4 py-2.5 font-mono text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? "bg-blue-600 text-white border-blue-600 shadow-xs"
                      : isDark
                      ? "bg-[#141721] border-[#222634] text-slate-300 hover:border-slate-700"
                      : "bg-white border-slate-200 text-slate-700 hover:border-slate-300 shadow-2xs"
                  }`}
                >
                  {formatNaira(preset)}
                </button>
              );
            })}
          </div>
        </section>

        {/* Action Button: Mobile proportional 48-52px */}
        <div className="pt-2">
          <button
            type="button"
            disabled={!canReview || purchasing}
            onClick={() => {
              setIdempotencyKey((current) => current || crypto.randomUUID());
              setShowCheckout(true);
            }}
            className="w-full h-12 rounded-xl flex items-center justify-center text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-md active:scale-98 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {purchasing
              ? "Processing..."
              : canReview
              ? `Purchase ${formatNaira(numericAmount)} Token`
              : "Enter Meter & Amount"}
          </button>
        </div>
      </div>

      {/* Review & Confirm Bottom Sheet */}
      {showCheckout && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-t-3xl border-t p-5 shadow-2xl transition-colors ${
            isDark ? "bg-[#141721] border-[#222634] text-white" : "bg-white border-slate-200 text-slate-900"
          }`}>
            <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-slate-300 dark:bg-slate-700" />

            <div className="flex items-center justify-between pb-3">
              <div className="flex items-center gap-2">
                <span className="rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase bg-blue-600 text-white">
                  {provider}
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

            {/* Summary Box */}
            <div className={`rounded-2xl border p-4 mb-4 space-y-2.5 ${
              isDark ? "bg-[#0b0e14] border-[#1e2330]" : "bg-slate-50 border-slate-200"
            }`}>
              <div className="flex justify-between items-center text-xs">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>DisCo Provider</span>
                <span className={`font-extrabold ${isDark ? "text-white" : "text-slate-900"}`}>{provider}</span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Meter Number</span>
                <span className={`font-mono font-bold ${isDark ? "text-white" : "text-slate-900"}`}>{meterNumber}</span>
              </div>
              {customerName && (
                <div className="flex justify-between items-center text-xs">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Customer</span>
                  <span className="font-bold text-emerald-500">{customerName}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-xs pt-2 border-t ">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Recharge Amount</span>
                <span className="font-mono text-base font-black text-blue-500">{formatNaira(numericAmount)}</span>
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
                    Your wallet balance of <span className="font-mono font-black">{formatNaira(balance || 0)}</span> is not enough to complete this electricity payment.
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

              {message && (
                <p className="text-center text-xs font-semibold text-rose-500">{message}</p>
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

      {/* Electricity Purchase Receipt */}
      {receipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className={`w-full max-w-sm rounded-3xl border p-6 text-center shadow-2xl transition-colors ${
            isDark ? "bg-[#141721] border-[#222634] text-white" : "bg-white border-slate-200 text-slate-900"
          }`}>
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
              <svg className="h-8 w-8 stroke-[3]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>

            <h3 className={`text-lg font-extrabold ${isDark ? "text-white" : "text-slate-900"}`}>
              {receipt.token ? "Token Generated!" : "Purchase Successful"}
            </h3>
            <p className={`mt-1 text-xs ${isDark ? "text-slate-400" : "text-slate-500"}`}>
              {receipt.token
                ? receipt.message
                : "The provider confirmed your purchase but did not return a token. Contact support with your reference."}
            </p>

            {receipt.token && (
              <div className="my-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-500">
                  TOKEN CODE
                </span>
                <span className="font-mono text-xl font-black text-emerald-400 tracking-wider">
                  {receipt.token}
                </span>
              </div>
            )}

            <div className={`rounded-2xl border p-3.5 text-left space-y-2 text-xs ${
              isDark ? "bg-[#0b0e14] border-[#1e2330]" : "bg-slate-50 border-slate-200"
            }`}>
              <div className="flex justify-between">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Provider</span>
                <span className="font-bold">{receipt.provider}</span>
              </div>
              <div className="flex justify-between">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Meter Number</span>
                <span className="font-mono font-bold">{receipt.meterNumber}</span>
              </div>
              {receipt.customerName && (
                <div className="flex justify-between">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Customer</span>
                  <span className="font-bold text-emerald-500">{receipt.customerName}</span>
                </div>
              )}
              {receipt.units && (
                <div className="flex justify-between">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Units</span>
                  <span className="font-bold">{receipt.units}</span>
                </div>
              )}
              {receipt.reference && (
                <div className="flex justify-between">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Reference</span>
                  <span className="font-mono font-bold">{receipt.reference}</span>
                </div>
              )}
              <div className="flex justify-between pt-1.5 border-t ">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Amount</span>
                <span className="font-mono font-bold">{formatNaira(receipt.amount)}</span>
              </div>
            </div>

            <div className="flex flex-col gap-2 mt-5">
              <button
                type="button"
                onClick={downloadReceiptPdf}
                className="w-full h-11 rounded-xl border border-blue-600 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30 font-bold text-xs flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                <span>Download Receipt (PDF)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setReceipt(null);
                  goHome();
                }}
                className="w-full h-11 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md transition active:scale-95 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Persistent Bottom Nav */}
      <WebBottomNav active="home" />
    </main>
  );
}
