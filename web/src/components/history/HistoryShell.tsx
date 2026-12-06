"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { WebBottomNav } from "@/components/navigation/WebBottomNav";
import { WebDesktopSidebar } from "@/components/navigation/WebDesktopSidebar";
import { useThemeMode } from "@/lib/theme";
import { getCachedPlans, preloadAllDataPlans } from "@/components/data/DataPurchaseShell";
import {
  downloadDataReceiptImage,
  formatExactReceiptTimestamp,
  resolveDataBundleDetails,
  shareDataReceiptImage,
} from "@/lib/dataReceiptImage";

type Transaction = {
  id?: string | number;
  reference?: string;
  type?: string;
  label?: string;
  amount?: number;
  status?: string;
  date?: string;
  currency?: string;
  metadata?: Record<string, unknown>;
  phoneNumber?: string;
  network?: string;
  accountNumber?: string;
  planCode?: string;
  providerResponse?: Record<string, unknown>;
  token?: string;
  units?: string;
  customerName?: string;
  billerName?: string;
};

function downloadElectricityReceipt(tx: Transaction) {
  const meterNumber = tx.accountNumber || recipientPhone(tx) || "N/A";
  const provider = tx.network || (tx.metadata?.disco as string) || (tx.metadata?.biller_name as string) || tx.billerName || "Prepaid Electricity";
  const token = tx.token || "N/A";
  const units = tx.units || "";
  const customerName = tx.customerName || (tx.metadata?.customer_name as string) || "";
  const amount = Number(tx.amount || 0);
  const ref = String(tx.id || "");
  const dateStr = displayDate(tx.date);

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    window.print();
    return;
  }
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Electricity Receipt - ${meterNumber}</title>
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
          <div class="sub">Prepaid Electricity Token Receipt</div>
          <div class="badge">PAYMENT SUCCESSFUL</div>
        </div>
        <div class="token-box">
          <div class="token-title">PREPAID METER TOKEN</div>
          <div class="token-code">${token}</div>
          ${units ? `<div class="token-units">Purchased Energy: ${units}</div>` : ""}
        </div>
        <table>
          <tr><td>DisCo Provider</td><td>${provider}</td></tr>
          <tr><td>Meter Number</td><td>${meterNumber}</td></tr>
          ${customerName ? `<tr><td>Customer Name</td><td>${customerName}</td></tr>` : ""}
          <tr><td>Amount Paid</td><td>₦${amount.toLocaleString()}</td></tr>
          ${ref ? `<tr><td>Reference ID</td><td>${ref}</td></tr>` : ""}
          <tr><td>Payment Method</td><td>AbbaKano Wallet</td></tr>
          <tr><td>Date & Time</td><td>${dateStr}</td></tr>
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

type Status = "success" | "pending" | "failed";

const filters = ["All", "Data Bundles", "Airtime", "Electricity", "Cable TV", "Education PINs", "Wallet Deposits"];

function formatNaira(amount: number) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
  }).format(amount || 0);
}

function normalizedStatus(value?: string): Status {
  const status = value?.toLowerCase().trim();
  if (["success", "successful", "completed", "delivered"].includes(status || "")) {
    return "success";
  }
  if (["failed", "rejected", "reversed", "cancelled"].includes(status || "")) {
    return "failed";
  }
  return "pending";
}

function transactionCategory(transaction: Transaction) {
  const type = transaction.type?.toLowerCase() || "";
  const label = transaction.label?.toLowerCase() || "";

  if (type === "deposit" || type === "commission" || label.includes("funding")) return "Wallet Deposits";
  if (type === "data" || label.includes("data")) return "Data Bundles";
  if (type === "airtime" || label.includes("airtime")) return "Airtime";
  if (type === "electricity" || label.includes("electric")) return "Electricity";
  if (type === "cable_tv" || label.includes("cable") || label.includes("dstv") || label.includes("gotv")) return "Cable TV";
  if (type === "education_pin" || label.includes("education") || label.includes("exam pin")) return "Education PINs";

  return "Other";
}

function isCreditTransaction(transaction: Transaction) {
  const type = transaction.type?.toLowerCase();
  return transactionCategory(transaction) === "Wallet Deposits" ||
    (type === "adjustment" && transaction.metadata?.direction === "credit");
}

function getDataDetailsForTx(transaction: Transaction) {
  const netUpper = String(transaction.network || "").toUpperCase();
  const validNet =
    netUpper === "MTN" || netUpper === "AIRTEL" || netUpper === "GLO" || netUpper === "9MOBILE"
      ? netUpper
      : null;
  const cachedPlans = validNet ? getCachedPlans(validNet) : null;

  return resolveDataBundleDetails({
    rawLabel:
      (typeof transaction.metadata?.plan_label === "string" && transaction.metadata.plan_label) ||
      transaction.label ||
      null,
    network: transaction.network || (transaction.metadata?.network as string | undefined) || null,
    planCode: transaction.planCode || (transaction.metadata?.plan_code as string | undefined) || null,
    providerResponse: transaction.providerResponse || null,
    cachedPlans,
  });
}

function displayTitle(transaction: Transaction) {
  if (transactionCategory(transaction) === "Data Bundles" || transaction.type === "data") {
    const details = getDataDetailsForTx(transaction);
    return `${details.network} ${details.headline}`.trim();
  }
  return transaction.label || (transaction.type || "Wallet Transaction").replaceAll("_", " ");
}

function recipientPhone(transaction: Transaction) {
  const metadataPhone = transaction.metadata?.phone_number;
  if (typeof metadataPhone === "string" && metadataPhone.trim()) {
    return metadataPhone;
  }
  return transaction.phoneNumber;
}

function displayDate(value?: string) {
  if (!value) return "Recent activity";
  return formatExactReceiptTimestamp(value);
}

function getIconTheme(category: string, network?: string) {
  if (category === "Wallet Deposits") return { color: "#10B981", bg: "rgba(16, 185, 129, 0.12)" };
  if (network === "MTN") return { color: "#FFCC00", bg: "rgba(255, 204, 0, 0.12)" };
  if (network === "AIRTEL") return { color: "#E60000", bg: "rgba(230, 0, 0, 0.12)" };
  if (network === "GLO") return { color: "#00843D", bg: "rgba(0, 132, 61, 0.12)" };
  if (network === "9MOBILE") return { color: "#84BD00", bg: "rgba(132, 189, 0, 0.12)" };
  if (category === "Electricity") return { color: "#F59E0B", bg: "rgba(245, 158, 11, 0.12)" };
  if (category === "Cable TV") return { color: "#C084FC", bg: "rgba(192, 132, 252, 0.12)" };
  if (category === "Education PINs") return { color: "#34D399", bg: "rgba(52, 211, 153, 0.12)" };
  return { color: "#60A5FA", bg: "rgba(96, 165, 250, 0.12)" };
}

function CategoryIcon({ category }: { category: string }) {
  if (category === "Data Bundles") {
    return (
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
      </svg>
    );
  }
  if (category === "Airtime") {
    return (
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
      </svg>
    );
  }
  if (category === "Wallet Deposits") {
    return (
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
      </svg>
    );
  }
  if (category === "Electricity") {
    return (
      <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
        <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
      </svg>
    );
  }
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  );
}

export function HistoryShell({ initialTransactions }: { initialTransactions?: Transaction[] }) {
  const router = useRouter();
  const { theme } = useThemeMode();
  const isDark = theme === "dark";
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [filter, setFilter] = useState("All");
  const [status, setStatus] = useState("All Status");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Transaction | null>(null);
  const [loading, setLoading] = useState(!initialTransactions);
  const [errorMessage, setErrorMessage] = useState("");
  const [copied, setCopied] = useState("");
  const [receiptBusy, setReceiptBusy] = useState<"share" | "download" | null>(null);
  const [receiptNotice, setReceiptNotice] = useState("");

  function goHome() {
    if (window.location.pathname === "/app") window.dispatchEvent(new CustomEvent("app-tab-change", { detail: "home" }));
    else router.push("/app");
  }

  useEffect(() => {
    void preloadAllDataPlans();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadTransactions() {
      setLoading(true);
      setErrorMessage("");

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError || !user) {
          throw new Error("Your session has expired. Please log in again.");
        }

        // These collections are independent. Fetching them together avoids
        // adding a full network round trip for each section of the history.
        const [depositsResult, ledgerResult, purchasesResult] = await Promise.all([
          supabase
            .from("deposits")
            .select("id, reference, amount_kobo, provider, status, provider_reference, created_at, metadata")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("wallet_ledger")
            .select("id, transaction_id, deposit_id, entry_type, amount_kobo, balance_before_kobo, balance_after_kobo, description, metadata, created_at")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("vtu_transactions")
            .select("id, transaction_type, status, amount_kobo, phone_number, account_number, network, provider_reference, metadata, provider_response, created_at")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false }),
        ]);

        if (depositsResult.error) throw depositsResult.error;
        if (ledgerResult.error) throw ledgerResult.error;
        if (purchasesResult.error) throw purchasesResult.error;

        const deposits = depositsResult.data;
        const ledger = ledgerResult.data;
        const purchases = purchasesResult.data;

        const transactionIds = new Set(
          (ledger || [])
            .map((entry) => entry.transaction_id)
            .filter((id): id is number => id !== null)
            .map(Number),
        );

        const transactionsById = new Map<
          number,
          {
            transaction_type: string;
            status: string;
            phone_number: string | null;
            account_number: string | null;
            network: string | null;
            provider_reference: string | null;
            provider_response: Record<string, unknown>;
            plan_code: string | null;
            plan_label: string | null;
            token?: string;
            units?: string;
            customerName?: string;
            billerName?: string;
          }
        >();

        for (const transaction of purchases || []) {
          const pr = (transaction.provider_response || {}) as Record<string, unknown>;
          const prData = (pr.data || {}) as Record<string, unknown>;
          const meta = (transaction.metadata || {}) as Record<string, unknown>;

          const token = (
            meta.token ||
            meta.meter_token ||
            meta.electricity_token ||
            meta.pin ||
            pr.token ||
            prData.token ||
            pr.token_code ||
            prData.token_code ||
            pr.pin ||
            prData.pin ||
            ""
          ).toString().trim();

          const rawUnits = (
            meta.units ||
            meta.token_units ||
            meta.purchased_units ||
            meta.kwh ||
            pr.units ||
            prData.units ||
            pr.unit ||
            prData.unit ||
            pr.token_units ||
            prData.token_units ||
            pr.purchased_units ||
            prData.purchased_units ||
            pr.kwh ||
            prData.kwh ||
            ""
          ).toString().trim();
          const units = rawUnits ? (rawUnits.toLowerCase().includes("kwh") ? rawUnits : `${rawUnits} kWh`) : undefined;

          const customerName = (
            meta.customer_name ||
            meta.customerName ||
            pr.customer_name ||
            prData.customer_name ||
            pr.customerName ||
            prData.customerName ||
            pr.name ||
            prData.name ||
            ""
          ).toString().trim();

          const billerName = (
            transaction.network ||
            meta.disco ||
            meta.discoName ||
            meta.biller_name ||
            meta.billerName ||
            pr.disco ||
            prData.disco ||
            pr.operator ||
            prData.operator ||
            ""
          ).toString().trim();

          transactionsById.set(Number(transaction.id), {
            transaction_type: transaction.transaction_type,
            status: transaction.status,
            phone_number: transaction.phone_number,
            account_number: transaction.account_number,
            network: transaction.network,
            provider_reference: transaction.provider_reference || null,
            provider_response: pr,
            plan_code: (transaction.metadata?.plan_code as string) || null,
            plan_label: (transaction.metadata?.plan_label as string) || null,
            token: token || undefined,
            units,
            customerName: customerName || undefined,
            billerName: billerName || undefined,
          });
        }

        const ONE_HOUR_MS = 60 * 60 * 1000;
        const now = Date.now();

        // Expired pending deposits (> 1 hr) automatically disappear from UI
        const activeDeposits = (deposits || []).filter((deposit) => {
          const isPending = String(deposit.status || '').toLowerCase() === 'pending';
          if (isPending && deposit.created_at) {
            const time = new Date(deposit.created_at).getTime();
            if (!isNaN(time) && now - time > ONE_HOUR_MS) {
              return false;
            }
          }
          return true;
        });

        // Mark expired pending deposits as cancelled in DB
        const expiredDepositIds = (deposits || [])
          .filter((d) => String(d.status || '').toLowerCase() === 'pending' && d.created_at && (now - new Date(d.created_at).getTime() > ONE_HOUR_MS))
          .map((d) => d.id);
        if (expiredDepositIds.length > 0) {
          supabase.from('deposits').update({ status: 'cancelled' }).in('id', expiredDepositIds).then(undefined, () => {});
        }

        const depositTransactions: Transaction[] = activeDeposits.map((deposit) => ({
          id: deposit.reference,
          type: "deposit",
          label: "Wallet Deposit",
          amount: Number(deposit.amount_kobo || 0) / 100,
          status: deposit.status,
          date: deposit.created_at,
          currency: "NGN",
        }));

        const depositIds = new Set((deposits || []).map((deposit) => deposit.id));

        const ledgerTransactions: Transaction[] = (ledger || [])
          .filter((entry) => !entry.deposit_id || !depositIds.has(entry.deposit_id))
          .map((entry) => {
            const purchaseTransaction = entry.transaction_id ? transactionsById.get(entry.transaction_id) : undefined;
            const planLabel = typeof entry.metadata?.plan_label === "string" ? entry.metadata.plan_label : purchaseTransaction?.plan_label || null;
            const token = typeof entry.metadata?.token === "string" ? entry.metadata.token : purchaseTransaction?.token || undefined;
            const units = typeof entry.metadata?.units === "string" ? entry.metadata.units : purchaseTransaction?.units || undefined;
            const customerName = typeof entry.metadata?.customer_name === "string" ? entry.metadata.customer_name : purchaseTransaction?.customerName || undefined;
            const billerName = typeof entry.metadata?.disco === "string" ? entry.metadata.disco : purchaseTransaction?.billerName || undefined;

            const planCode =
              typeof entry.metadata?.plan_code === "string"
                ? entry.metadata.plan_code
                : purchaseTransaction?.plan_code || undefined;
            const reference =
              purchaseTransaction?.provider_reference ||
              (typeof entry.metadata?.provider_reference === "string" ? entry.metadata.provider_reference : "") ||
              String(entry.id);

            return {
              id: entry.id,
              reference,
              type: purchaseTransaction?.transaction_type || (planLabel ? "data" : entry.entry_type),
              label: planLabel || entry.description || entry.entry_type,
              amount: Math.abs(Number(entry.amount_kobo || 0)) / 100,
              status: purchaseTransaction?.status || "success",
              date: entry.created_at,
              currency: "NGN",
              metadata: entry.metadata || {},
              phoneNumber: purchaseTransaction?.phone_number || undefined,
              network: purchaseTransaction?.network || (entry.metadata?.network as string | undefined) || undefined,
              accountNumber: purchaseTransaction?.account_number || undefined,
              planCode,
              providerResponse: purchaseTransaction?.provider_response,
              token,
              units,
              customerName,
              billerName,
            };
          });

        // Pending and failed purchases have no wallet-ledger entry. Include
        // them explicitly so the web and mobile histories agree while a
        // reservation is awaiting reconciliation.
        const unledgeredPurchaseTransactions: Transaction[] = (purchases || [])
          .filter((transaction) => !transactionIds.has(Number(transaction.id)))
          .map((transaction) => {
            const parsed = transactionsById.get(Number(transaction.id));
            const ref = transaction.provider_reference || `ABBA-${transaction.id}`;
            return {
              id: ref,
              reference: ref,
              type: transaction.transaction_type || "purchase",
              label: typeof transaction.metadata?.plan_label === "string"
                ? transaction.metadata.plan_label
                : `${String(transaction.transaction_type || "Purchase").replaceAll("_", " ")} purchase`,
              amount: Math.abs(Number(transaction.amount_kobo || 0)) / 100,
              status: transaction.status,
              date: transaction.created_at,
              currency: "NGN",
              metadata: transaction.metadata || {},
              phoneNumber: transaction.phone_number || undefined,
              accountNumber: transaction.account_number || undefined,
              network: transaction.network || undefined,
              planCode: parsed?.plan_code || undefined,
              providerResponse: parsed?.provider_response,
              token: parsed?.token,
              units: parsed?.units,
              customerName: parsed?.customerName,
              billerName: parsed?.billerName,
            };
          });

        const combined = [
          ...depositTransactions,
          ...ledgerTransactions,
          ...unledgeredPurchaseTransactions,
        ].sort((a, b) => {
          const aTime = a.date ? new Date(a.date).getTime() : 0;
          const bTime = b.date ? new Date(b.date).getTime() : 0;
          return bTime - aTime;
        });

        if (!cancelled) setTransactions(combined);
      } catch (error) {
        if (!cancelled) setErrorMessage(error instanceof Error ? error.message : "Could not load transaction history.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadTransactions();
    return () => { cancelled = true; };
  }, []);

  const filtered = transactions.filter((transaction) => {
    const matchesFilter = filter === "All" || transactionCategory(transaction) === filter;
    const matchesStatus = status === "All Status" || normalizedStatus(transaction.status) === status;
    const haystack = `${transaction.label || ""} ${transaction.id} ${transaction.type || ""}`.toLowerCase();
    return matchesFilter && matchesStatus && haystack.includes(search.toLowerCase());
  });

  const successfulCredits = transactions.filter(
    (transaction) => isCreditTransaction(transaction) && normalizedStatus(transaction.status) === "success",
  );
  const inflow = successfulCredits.reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
  const successfulDebits = transactions.filter(
    (transaction) => !isCreditTransaction(transaction) && normalizedStatus(transaction.status) === "success",
  );
  const outflow = successfulDebits.reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);

  async function copyText(value: string, key: string) {
    await navigator.clipboard?.writeText(value);
    setCopied(key);
    window.setTimeout(() => setCopied(""), 1800);
  }

  return (
    <main className={`min-h-screen transition-colors duration-200 antialiased pb-32 ${isDark ? "bg-[#0b0e14] text-white" : "bg-[#f8fafc] text-slate-900"}`}>
      <WebDesktopSidebar active="history" />

      <div className="mx-auto w-full max-w-md px-4 pt-3 space-y-4">
        {/* Header - Pixel-Matched to Mobile App */}
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={goHome}
            aria-label="Back to dashboard"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-all active:scale-95 cursor-pointer ${isDark ? "bg-[#141721] border-[#222634] text-slate-300 hover:text-white" : "bg-white border-slate-200 text-slate-700 hover:text-slate-900 shadow-2xs"}`}
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <div>
            <h1 className={`text-xl font-extrabold tracking-tight truncate ${isDark ? "text-white" : "text-slate-900"}`}>
              History
            </h1>
            <p className={`text-xs font-semibold truncate ${isDark ? "text-slate-400" : "text-slate-500"}`}>
              Transaction Ledger & Records
            </p>
          </div>
        </header>

        {/* Verified Ledger Card */}
        <section className={`rounded-2xl border p-4 shadow-xs transition-colors ${isDark ? "bg-[#141721] border-[#222634]" : "bg-white border-slate-200"}`}>
          <div className="flex items-center gap-1.5 mb-3">
            <svg className="h-4 w-4 text-emerald-500" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z" />
            </svg>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-500">
              Verified Ledger
            </span>
          </div>

          <div className={`grid grid-cols-2 gap-3 divide-x ${isDark ? "divide-[#1e2330]" : "divide-slate-100"}`}>
            <div>
              <span className="text-[11px] font-bold text-rose-500 flex items-center gap-1">
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M17 7l-10 10M17 7H7M17 7v10" /></svg>
                Total Outflow
              </span>
              <p className={`mt-0.5 font-mono text-lg font-black ${isDark ? "text-white" : "text-slate-900"}`}>
                {formatNaira(outflow)}
              </p>
              <p className={`text-[10px] ${isDark ? "text-slate-400" : "text-slate-500"}`}>{successfulDebits.length} debits</p>
            </div>

            <div className="pl-3">
              <span className="text-[11px] font-bold text-emerald-500 flex items-center gap-1">
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M7 17L17 7M7 17h10M7 17V7" /></svg>
                Total Inflow
              </span>
              <p className={`mt-0.5 font-mono text-lg font-black ${isDark ? "text-white" : "text-slate-900"}`}>
                {formatNaira(inflow)}
              </p>
              <p className={`text-[10px] ${isDark ? "text-slate-400" : "text-slate-500"}`}>{successfulCredits.length} credits</p>
            </div>
          </div>
        </section>

        {/* Toolbar & Filter Chips */}
        <div className="space-y-2.5">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search transactions..."
                className={`w-full h-11 rounded-xl border px-3.5 py-2 text-base sm:text-xs font-semibold focus:outline-none transition-colors ${
                  isDark
                    ? "bg-[#181B25] border-[#222634] text-white placeholder-slate-500"
                    : "bg-white border-slate-200 text-slate-900 placeholder-slate-400 shadow-2xs"
                }`}
              />
            </div>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={`h-11 rounded-xl border px-3 py-2 text-base sm:text-xs font-semibold focus:outline-none transition-colors cursor-pointer ${
                isDark
                  ? "bg-[#181B25] border-[#222634] text-slate-200"
                  : "bg-white border-slate-200 text-slate-700 shadow-2xs"
              }`}
            >
              <option value="All Status">All Status</option>
              <option value="success">Completed</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
            </select>
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {filters.map((item) => {
              const isSelected = filter === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setFilter(item)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? "bg-blue-600 border border-blue-600 text-white shadow-xs"
                      : isDark
                      ? "border border-[#222634] bg-[#141721] text-slate-400 hover:border-slate-700"
                      : "border border-slate-200 bg-white text-slate-700 hover:border-slate-300 shadow-2xs"
                  }`}
                >
                  {item}
                </button>
              );
            })}
          </div>
        </div>

        {/* Transaction List */}
        <section className="space-y-2">
          {loading && (
            <div className="py-12 text-center text-xs text-slate-400">Loading ledger...</div>
          )}

          {!loading && filtered.length === 0 && (
            <div className={`rounded-2xl border border-dashed py-10 text-center text-xs font-medium transition-colors ${
              isDark ? "border-[#222634] text-slate-400 bg-transparent" : "border-slate-300 text-slate-500 bg-white shadow-2xs"
            }`}>
              No transactions found.
            </div>
          )}

          {!loading && filtered.map((tx) => {
            const category = transactionCategory(tx);
            const txStatus = normalizedStatus(tx.status);
            const isCredit = isCreditTransaction(tx);
            const iconTheme = getIconTheme(category, tx.network);

            return (
              <button
                key={tx.id || `${tx.date}-${tx.label}`}
                type="button"
                onClick={() => setSelected(tx)}
                className={`w-full flex items-center justify-between rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                  isDark
                    ? "border-[#222634] bg-[#141721] hover:border-slate-700 text-white"
                    : "border-slate-200 bg-white hover:border-slate-300 text-slate-900 shadow-2xs"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 pr-2">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                    style={{ backgroundColor: iconTheme.bg, color: iconTheme.color }}
                  >
                    <CategoryIcon category={category} />
                  </div>
                  <div className="min-w-0">
                    <p className={`truncate text-xs font-bold ${isDark ? "text-white" : "text-slate-900"}`}>
                      {displayTitle(tx)}
                    </p>
                    <p className={`truncate text-[10px] ${isDark ? "text-slate-400" : "text-slate-500"}`}>
                      {recipientPhone(tx) ? `${recipientPhone(tx)} • ` : ""}{displayDate(tx.date)}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  {category !== "Data Bundles" && tx.type !== "data" && (
                    <p className={`font-mono text-xs font-bold ${isCredit ? "text-emerald-500" : isDark ? "text-white" : "text-slate-900"}`}>
                      {isCredit ? "+" : "-"}{formatNaira(Number(tx.amount || 0))}
                    </p>
                  )}
                  <span className={`inline-block mt-0.5 rounded px-1.5 py-0.2 text-[8px] font-bold uppercase ${
                    txStatus === "success"
                      ? "bg-emerald-500/10 text-emerald-500"
                      : txStatus === "pending"
                      ? "bg-amber-500/10 text-amber-500"
                      : "bg-rose-500/10 text-rose-500"
                  }`}>
                    {txStatus === "success" ? "Completed" : txStatus === "failed" ? "Failed" : "Pending"}
                  </span>
                </div>
              </button>
            );
          })}
        </section>
      </div>

      {/* Transaction Detail Bottom Sheet */}
      {selected && (() => {
        const isDataSelected = transactionCategory(selected) === "Data Bundles" || selected.type === "data";
        const selectedDataDetails = isDataSelected ? getDataDetailsForTx(selected) : null;
        const selectedStatus = normalizedStatus(selected.status);
        const selectedRef = String(selected.reference || selected.id || "N/A");
        const selectedTimestamp = displayDate(selected.date);

        return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-t-[28px] border-t p-5 shadow-xl transition-colors ${
            isDark ? "bg-[#1C1F29] border-[#222634] text-white" : "bg-white border-slate-200 text-slate-900"
          }`}>
            <div className={`h-1.5 w-12 rounded-full mx-auto mb-3 ${isDark ? "bg-[#31353F]" : "bg-slate-200"}`} />
            <div className="flex items-center justify-between pb-3">
              <h2 className={`text-base font-bold ${isDark ? "text-white" : "text-slate-900"}`}>
                Transaction Details
              </h2>
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setReceiptNotice("");
                }}
                aria-label="Close modal"
                className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  isDark ? "bg-[#262A34] text-slate-400 hover:text-white" : "bg-slate-100 text-slate-500 hover:text-slate-800"
                }`}
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {isDataSelected && selectedDataDetails ? (
              <div className={`my-3 rounded-2xl border p-4 text-center ${
                isDark ? "bg-[#181B25] border-[#222634]" : "bg-slate-50 border-slate-200"
              }`}>
                <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? "text-slate-400" : "text-slate-500"}`}>
                  {selectedDataDetails.network} DATA BUNDLE
                </span>
                <p className={`mt-1 text-xl font-extrabold ${isDark ? "text-white" : "text-slate-900"}`}>
                  {selectedDataDetails.headline}
                </p>
                <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
                  <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    selectedStatus === "success"
                      ? "bg-emerald-500/15 text-emerald-500"
                      : selectedStatus === "pending"
                        ? "bg-amber-500/15 text-amber-500"
                        : "bg-rose-500/15 text-rose-500"
                  }`}>
                    {selectedStatus === "success" ? "Bundle Delivered" : selectedStatus === "pending" ? "Delivery In Progress" : "Delivery Failed"}
                  </span>
                </div>
              </div>
            ) : (
              <div className={`my-3 rounded-2xl border p-4 text-center ${
                isDark ? "bg-[#181B25] border-[#222634]" : "bg-slate-50 border-slate-200"
              }`}>
                <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? "text-slate-400" : "text-slate-500"}`}>Total Amount</span>
                <p className={`mt-0.5 font-mono text-2xl font-black ${
                  isCreditTransaction(selected) ? "text-emerald-500" : isDark ? "text-white" : "text-slate-900"
                }`}>
                  {isCreditTransaction(selected) ? "+" : "-"}{formatNaira(Number(selected.amount || 0))}
                </p>
              </div>
            )}

            <div className={`space-y-2.5 rounded-2xl border p-3.5 text-xs ${
              isDark ? "bg-[#181B25] border-[#222634]" : "bg-slate-50 border-slate-200"
            }`}>
              <div className="flex justify-between items-center gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Reference</span>
                <button
                  type="button"
                  onClick={() => void copyText(selectedRef, "ref")}
                  className={`font-mono font-bold text-right break-all cursor-pointer ${isDark ? "text-white hover:text-blue-400" : "text-slate-900 hover:text-blue-600"}`}
                >
                  {selectedRef} {copied === "ref" ? "✓" : ""}
                </button>
              </div>

              {isDataSelected && selectedDataDetails ? (
                <>
                  <div className="flex justify-between gap-3">
                    <span className={isDark ? "text-slate-400" : "text-slate-500"}>Data Plan</span>
                    <span className={`font-bold text-right ${isDark ? "text-white" : "text-slate-900"}`}>
                      {selectedDataDetails.planDisplay}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isDark ? "text-slate-400" : "text-slate-500"}>Bundle Type</span>
                    <span className={`font-bold text-right ${isDark ? "text-white" : "text-slate-900"}`}>
                      {selectedDataDetails.bundleType}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isDark ? "text-slate-400" : "text-slate-500"}>Duration</span>
                    <span className={`font-bold text-right ${isDark ? "text-emerald-400" : "text-emerald-600"}`}>
                      {selectedDataDetails.duration}
                    </span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between gap-3">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Service</span>
                  <span className={`font-bold text-right ${isDark ? "text-white" : "text-slate-900"}`}>{displayTitle(selected)}</span>
                </div>
              )}

              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Status</span>
                <span className={`font-bold uppercase ${
                  selectedStatus === "success" ? "text-emerald-500" : selectedStatus === "pending" ? "text-amber-500" : "text-rose-500"
                }`}>
                  {selectedStatus === "success" ? "SUCCESSFUL" : selectedStatus.toUpperCase()}
                </span>
              </div>

              {recipientPhone(selected) && (
                <div className="flex justify-between gap-3">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Recipient</span>
                  <span className="font-mono font-bold text-blue-500">{recipientPhone(selected)}</span>
                </div>
              )}
              {selected.token && (
                <div className="flex justify-between items-center rounded-xl bg-blue-500/10 p-2.5 text-blue-500">
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Prepaid Meter Token</span>
                    <span className="font-mono text-sm font-black tracking-wide">{selected.token}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (selected.token) {
                        void navigator.clipboard.writeText(selected.token.replace(/\s+/g, ""));
                      }
                    }}
                    className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Copy
                  </button>
                </div>
              )}
              {selected.units && (
                <div className="flex justify-between">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Energy Units</span>
                  <span className={`font-bold ${isDark ? "text-white" : "text-slate-900"}`}>{selected.units}</span>
                </div>
              )}
              {selected.customerName && (
                <div className="flex justify-between">
                  <span className={isDark ? "text-slate-400" : "text-slate-500"}>Customer</span>
                  <span className={`font-bold ${isDark ? "text-white" : "text-slate-900"}`}>{selected.customerName}</span>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className={isDark ? "text-slate-400" : "text-slate-500"}>Date &amp; Time</span>
                <span className={`font-semibold text-right ${isDark ? "text-slate-300" : "text-slate-700"}`}>{selectedTimestamp}</span>
              </div>
            </div>

            {receiptNotice && (
              <p className="mt-2.5 text-center text-[11px] font-semibold text-emerald-500">{receiptNotice}</p>
            )}

            {isDataSelected && selectedDataDetails && (
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={receiptBusy !== null}
                  onClick={async () => {
                    try {
                      setReceiptBusy("share");
                      setReceiptNotice("");
                      const mode = await shareDataReceiptImage({
                        network: selectedDataDetails.network,
                        headline: selectedDataDetails.headline,
                        planDisplay: selectedDataDetails.planDisplay,
                        bundleType: selectedDataDetails.bundleType,
                        duration: selectedDataDetails.duration,
                        recipient: recipientPhone(selected) || "N/A",
                        reference: selectedRef,
                        timestamp: selectedTimestamp,
                        status: selectedStatus,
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
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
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
                        network: selectedDataDetails.network,
                        headline: selectedDataDetails.headline,
                        planDisplay: selectedDataDetails.planDisplay,
                        bundleType: selectedDataDetails.bundleType,
                        duration: selectedDataDetails.duration,
                        recipient: recipientPhone(selected) || "N/A",
                        reference: selectedRef,
                        timestamp: selectedTimestamp,
                        status: selectedStatus,
                      });
                      setReceiptNotice("Receipt image downloaded!");
                    } catch {
                      setReceiptNotice("Could not download receipt image.");
                    } finally {
                      setReceiptBusy(null);
                    }
                  }}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  <span>{receiptBusy === "download" ? "Saving..." : "Download Image"}</span>
                </button>
              </div>
            )}

            {(selected.token || transactionCategory(selected) === "Electricity" || selected.type === "electricity") && (
              <button
                type="button"
                onClick={() => downloadElectricityReceipt(selected)}
                className="mt-3 w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-xs"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download Receipt (PDF)
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setReceiptNotice("");
              }}
              className="mt-2 w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
        );
      })()}

      <WebBottomNav active="history" />
    </main>
  );
}
