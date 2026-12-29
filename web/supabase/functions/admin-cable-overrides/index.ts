import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { recordAdminAuditEvent as recordAuditEvent } from "../_shared/admin-audit.ts";
import { ALRAHUZ_NETWORK_IDS, callAlrahuzApi } from "../_shared/alrahuzdata.ts";
import {
  BILALSADASUB_NETWORK_IDS,
  callBilalSadaSub,
  type BilalSadaSubResponse,
} from "../_shared/bilalsadasub.ts";
import { formatDataCapacity } from "../_shared/data-capacity.ts";
import { getAdminRole } from "../_shared/admin-roles.ts";
import {
  getMonnifyBillsConfig,
  getMonnifyDataCatalog,
} from "../_shared/monnify-bills.ts";
import { getSmsHikasubDataPlans } from "../_shared/smshikasub.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeNetwork(value: unknown): string {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const supportedProviders = ["DSTV", "GOTV", "STARTIMES", "MTN", "AIRTEL", "GLO", "9MOBILE"];
const dataPlanSources = ["VTUGATE", "ALRAHUZDATA", "BILALSADASUB", "MONNIFY", "SMSHIKASUB"];

async function fetchVtuGate(
  baseUrl: string,
  apiKey: string,
  endpoint: string,
  params: Record<string, string> = {},
) {
  const response = await fetch(`${baseUrl}${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.status !== true) {
    throw new Error(
      payload?.message || `VTU Gate request failed with HTTP ${response.status}`,
    );
  }
  return payload;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ message: "Method not allowed." }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return jsonResponse({ message: "Missing authorization." }, 401);
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const apiKey = Deno.env.get("VTUGATE_API_KEY") || Deno.env.get("VTU_GATE_API_KEY");
    const alrahuzToken = Deno.env.get("ALRAHUZDATA_API_TOKEN") || Deno.env.get("ALRAHUZ_API_TOKEN");
    const bilalToken = Deno.env.get("BILALSADASUB_API_TOKEN");
    const baseUrl = (Deno.env.get("VTUGATE_BASE_URL") ||
      Deno.env.get("VTU_GATE_BASE_URL") ||
      "https://api.vtugate.com/api/v1").replace(/\/$/, "");
    const rawSecretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");

    if (!supabaseUrl || !anonKey || !rawSecretKeys) {
      console.error("Admin price overrides function configuration is incomplete.");
      return jsonResponse({ message: "Price overrides are unavailable." }, 500);
    }
    const secretKeys: unknown = JSON.parse(rawSecretKeys);
    const serviceKey = secretKeys && typeof secretKeys === "object" && "default" in secretKeys
      ? secretKeys.default
      : null;
    if (typeof serviceKey !== "string" || !serviceKey) {
      console.error("Supabase service key is not configured.");
      return jsonResponse({ message: "Price overrides are unavailable." }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return jsonResponse({ message: "Unauthorized." }, 401);
    const role = getAdminRole(user.app_metadata.admin_role);
    if (!role) return jsonResponse({ message: "Administrator access is required." }, 403);

    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ message: "Invalid request body." }, 400);
    }
    const body = parsed as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";
    if (
      role !== "super_admin" &&
      !(role === "support_admin" && ["list", "fetch_provider_plans"].includes(action))
    ) {
      return jsonResponse({ message: "Super-admin access is required to change VTU prices." }, 403);
    }
    const admin = createClient(supabaseUrl, serviceKey);

    // ── 1. LIST OVERRIDES ──────────────────────────────────────
    if (action === "list") {
      let query = admin
        .from("price_overrides")
        .select("id, provider, source_provider, plan_code, price, enabled, label, display_capacity, created_at, updated_at")
        .order("provider")
        .order("plan_code");

      if (typeof body.provider === "string" && body.provider.trim()) {
        query = query.eq("provider", body.provider.trim().toUpperCase());
      }
      const { data, error } = await query;
      if (error) throw error;
      return jsonResponse({ overrides: data || [] });
    }

    // ── 2. FETCH PROVIDER LIVE DATA PLANS WITH OVERRIDES ──────
    if (action === "fetch_provider_plans") {
      const provider = typeof body.provider === "string" ? body.provider.trim().toUpperCase() : "";
      if (!supportedProviders.includes(provider)) {
        return jsonResponse({ message: "Choose a valid provider." }, 400);
      }
      const sourceProvider = typeof body.source_provider === "string"
        ? body.source_provider.trim().toUpperCase()
        : "";
      if (!dataPlanSources.includes(sourceProvider)) {
        return jsonResponse({ message: "Choose a valid data-plan provider." }, 400);
      }

      let rawPlans: Array<{
        plan_code: string;
        service_id: string;
        name: string;
        category: string;
        cost_price: number;
        source_provider: string;
      }> = [];

      const isMobile = ["MTN", "AIRTEL", "GLO", "9MOBILE"].includes(provider);
      if (!isMobile) {
        return jsonResponse({ message: "Live data plans require a supported mobile network." }, 400);
      }

      if (sourceProvider === "ALRAHUZDATA") {
        if (!alrahuzToken) {
          return jsonResponse({ message: "ALRAHUZDATA API token is not configured." }, 503);
        }
        const alrahuzUserRes = await callAlrahuzApi<Record<string, unknown>>("/user/", {
          method: "GET",
          token: alrahuzToken,
          timeoutMs: 15000,
        });
        if (!alrahuzUserRes.ok || !alrahuzUserRes.data) {
          return jsonResponse({
            message: alrahuzUserRes.error || "Could not load ALRAHUZDATA plans.",
          }, 502);
        }
        const dataplans = alrahuzUserRes.data.Dataplans as Record<string, unknown> | undefined;
        const networkKey = `${provider}_PLAN`;
        const networkPlansGroup = dataplans?.[networkKey] as Record<string, unknown> | undefined;
        const plansList = (Array.isArray(networkPlansGroup?.ALL)
          ? networkPlansGroup.ALL
          : []) as Record<string, unknown>[];

        rawPlans = plansList
          .map((p) => {
            const planId = String(p.id || p.dataplan_id || "");
            const planType = String(p.plan_type || "GENERAL");
            const sizeLabel = String(p.plan || "");
            const validity = String(p.month_validate || "");
            const displayName = `${sizeLabel} ${planType}${validity ? ` (${validity})` : ""}`;
            return {
              plan_code: planId,
              service_id: String(p.network || ALRAHUZ_NETWORK_IDS[provider] || "1"),
              name: displayName,
              category: planType.toUpperCase(),
              cost_price: Number(p.plan_amount || 0),
              source_provider: sourceProvider,
            };
          })
          .filter((p) => p.plan_code && p.cost_price > 0);
      } else if (sourceProvider === "BILALSADASUB") {
        if (!bilalToken?.trim()) {
          return jsonResponse({ message: "BILALSADASUB_API_TOKEN is not configured." }, 503);
        }
        const bilalResponse = await callBilalSadaSub<BilalSadaSubResponse>(
          `/api/v1/plans/data?network=${provider}`,
          { token: bilalToken, timeoutMs: 15000 },
        );
        if (
          !bilalResponse.ok ||
          !bilalResponse.data ||
          bilalResponse.data.status !== "success" ||
          !Array.isArray(bilalResponse.data.data)
        ) {
          return jsonResponse({
            message: bilalResponse.error || "Could not load BilalSadaSub plans.",
          }, 502);
        }
        const networkId = BILALSADASUB_NETWORK_IDS[provider];
        rawPlans = (bilalResponse.data.data as Record<string, unknown>[])
          .map((plan) => {
            const planType = String(plan.plan_type || "GENERAL");
            const planName = String(plan.plan_name || "").trim();
            const validity = String(plan.plan_day || "").trim();
            return {
              plan_code: String(plan.plan_id || ""),
              service_id: String(networkId),
              name: `${planName}${planType.toLowerCase() === "general" ? "" : ` ${planType}`}${validity ? ` (${validity})` : ""}`,
              category: planType.toUpperCase(),
              cost_price: Number(plan.amount || 0),
              source_provider: sourceProvider,
            };
          })
          .filter((plan) => plan.plan_code && plan.name && plan.cost_price > 0);
      } else if (sourceProvider === "MONNIFY") {
        const monnifyConfig = await getMonnifyBillsConfig(admin);
        if (!monnifyConfig) {
          return jsonResponse({ message: "Monnify Bills is not configured." }, 503);
        }
        const catalog = await getMonnifyDataCatalog(monnifyConfig, provider);
        if (!catalog.billerCode) {
          const billerSummary = catalog.availableBillers
            .slice(0, 8)
            .map((biller) => `${biller.name || "Unnamed"} (${biller.code || "no code"})`)
            .join(", ") || "none";
          const networkSummary = catalog.availableNetworks.slice(0, 12).join(", ") || "none";
          const productSummary = catalog.availableProducts
            .slice(0, 8)
            .map((product) =>
              `${product.billerCode}/${product.code} ${product.name} ₦${product.price ?? "open"} [${product.categories.join("|")}; ${product.billers.join("|")}]`
            )
            .join("; ") || "none";
          const matchingBillerSummary = catalog.matchingBillers
            .slice(0, 8)
            .map((biller) => `${biller.name} (${biller.code}; ${biller.categories.join("|")})`)
            .join(", ") || "none";
          console.warn("Monnify data biller did not match network:", {
            network: provider,
            availableBillers: catalog.availableBillers,
            availableNetworks: catalog.availableNetworks,
            availableCategories: catalog.availableCategories,
            matchingBillers: catalog.matchingBillers,
            availableProducts: catalog.availableProducts,
          });
          return jsonResponse({
            message: `No Monnify data product matched ${provider}. Categories: ${catalog.availableCategories.join(", ") || "none"}. Matching billers: ${matchingBillerSummary}. Data billers: ${billerSummary}. Product network codes: ${networkSummary}. Products: ${productSummary}.`,
            availableBillers: catalog.availableBillers,
            availableNetworks: catalog.availableNetworks,
            availableCategories: catalog.availableCategories,
            matchingBillers: catalog.matchingBillers,
            availableProducts: catalog.availableProducts,
          }, 404);
        }
        rawPlans = catalog.products
          .filter((product) => {
            const categories = (product.categories || []).map((category) =>
              normalizeNetwork(category.code || category.name)
            );
            const metadataProductType = product.metadata?.productType;
            const productTypeName = metadataProductType &&
                typeof metadataProductType === "object" &&
                "name" in metadataProductType
              ? normalizeNetwork(metadataProductType.name)
              : "";
            return categories.some((value) => value.startsWith("DATA")) ||
              productTypeName === "DATA";
          })
          .map((product) => {
            const categories = (product.categories || []).map((category) =>
              normalizeNetwork(category.code || category.name)
            );
            const category = categories.find((value) =>
              ["SME", "GIFTING", "DIRECT", "GENERAL"].includes(value)
            ) || "GENERAL";
            return {
              plan_code: String(product.code || "").trim(),
              service_id: "0",
              name: String(product.name || "").trim(),
              category,
              cost_price: Number(product.price || 0),
              source_provider: sourceProvider,
            };
          })
          .filter((plan) =>
            plan.plan_code && plan.name &&
            Number.isFinite(plan.cost_price) && plan.cost_price > 0
          );
      } else if (sourceProvider === "SMSHIKASUB") {
        const networkId = String(ALRAHUZ_NETWORK_IDS[provider] || "1");
        rawPlans = getSmsHikasubDataPlans(provider).map((plan) => ({
            plan_code: String(plan.id),
            service_id: networkId,
            name: plan.label,
            category: plan.category,
            cost_price: plan.price,
            source_provider: sourceProvider,
        }));
      } else {
        if (!apiKey) {
          return jsonResponse({ message: "VTUGATE API key is not configured." }, 503);
        }
        const servicesResponse = await fetchVtuGate(baseUrl, apiKey, "/fetchallservices");
        const services = (servicesResponse.data || []).filter(
          (service: Record<string, unknown>) =>
            service.service_type === "data" &&
            normalizeNetwork(service.network_name) === provider,
        );

        const batches = await Promise.allSettled(
          services.map(async (service: Record<string, unknown>) => {
            const serviceId = String(service.service_id || "");
            if (!/^\d+$/.test(serviceId)) return [];

            const plansResponse = await fetchVtuGate(
              baseUrl,
              apiKey,
              "/fetchdataplans",
              { service_id: serviceId },
            );

            return (plansResponse.data?.data_plans || []).map((p: Record<string, unknown>) => ({
                plan_code: String(p.code || "").trim(),
                service_id: serviceId,
                name: String(p.name || "").trim(),
                category: String(service.data_type || "GENERAL").toUpperCase(),
                cost_price: Number(p.price || 0),
                source_provider: sourceProvider,
            })).filter((p: { plan_code: string; cost_price: number }) => p.plan_code && p.cost_price > 0);
          }),
        );
        const rejectedBatches = batches.filter((batch) => batch.status === "rejected");
        rawPlans = batches.flatMap((batch) => batch.status === "fulfilled" ? batch.value : []);
        if (rawPlans.length === 0 && rejectedBatches.length > 0) {
          throw new Error("Could not load VTUGATE plans for this network.");
        }
      }

      // Fetch DB overrides for this provider
      const { data: dbOverrides, error: dbError } = await admin
        .from("price_overrides")
        .select("id, provider, source_provider, plan_code, price, enabled, label, display_capacity, updated_at")
        .eq("provider", provider)
        .eq("source_provider", sourceProvider);
      if (dbError) throw dbError;

      const overrideMap = new Map(
        (dbOverrides || []).map((row: {
          plan_code: string;
          source_provider: string;
          price: number;
          enabled?: boolean;
          id: string;
          label?: string;
          display_capacity?: string | null;
        }) => [
          row.plan_code,
          row,
        ]),
      );

      const combinedPlans = rawPlans.map((p) => {
        const override = overrideMap.get(p.plan_code) || overrideMap.get(`${p.service_id}:${p.plan_code}`);
        const sellingPrice = override && Number.isFinite(override.price) ? Number(override.price) : p.cost_price;
        const enabled = override ? override.enabled === true : false;
        const margin = sellingPrice - p.cost_price;

        return {
          plan_code: p.plan_code,
          service_id: p.service_id,
          source_provider: p.source_provider,
          name: override?.label || p.name,
          display_capacity: override?.display_capacity || formatDataCapacity(p.name),
          default_display_capacity: formatDataCapacity(p.name),
          has_custom_display_capacity: Boolean(override?.display_capacity),
          category: p.category,
          cost_price: p.cost_price,
          selling_price: sellingPrice,
          enabled,
          has_override: Boolean(override),
          override_id: override?.id ?? null,
          margin,
        };
      });

      return jsonResponse({ plans: combinedPlans });
    }

    // ── Validate common fields for upsert / delete ───────────
    const provider = typeof body.provider === "string" ? body.provider.trim().toUpperCase() : "";
    const planCode = typeof body.plan_code === "string" ? body.plan_code.trim() : "";
    if (!supportedProviders.includes(provider)) {
      return jsonResponse({ message: `Choose a supported provider (${supportedProviders.join(", ")}).` }, 400);
    }
    const isMobile = ["MTN", "AIRTEL", "GLO", "9MOBILE"].includes(provider);
    const sourceProvider = typeof body.source_provider === "string"
      ? body.source_provider.trim().toUpperCase()
      : isMobile
      ? ""
      : "VTUGATE";
    if (isMobile && !dataPlanSources.includes(sourceProvider)) {
      return jsonResponse({ message: "Choose a valid data-plan provider." }, 400);
    }
    if (!planCode) {
      return jsonResponse({ message: "A plan code is required." }, 400);
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (["delete", "upsert"].includes(action) && (reason.length < 5 || reason.length > 500)) {
      return jsonResponse({ message: "Enter a reason of 5 to 500 characters for this price change." }, 400);
    }
    if (
      body.display_capacity !== undefined &&
      body.display_capacity !== null &&
      (typeof body.display_capacity !== "string" ||
        body.display_capacity.trim().length > 40 ||
        !/^\d+(?:\.\d+)?\s*(?:KB|MB|GB|TB)$/i.test(body.display_capacity.trim()))
    ) {
      return jsonResponse({ message: "Enter a data size such as 500 MB or 2.0 GB." }, 400);
    }

    // ── 3. DELETE OVERRIDE ────────────────────────────────────
    if (action === "delete") {
      const { data: existing, error: lookupError } = await admin
        .from("price_overrides")
        .select("id, provider, source_provider, plan_code, price, display_capacity")
        .eq("provider", provider)
        .eq("source_provider", sourceProvider)
        .eq("plan_code", planCode)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (!existing) return jsonResponse({ message: "Override not found." }, 404);
      const { error } = await admin.from("price_overrides").delete().eq("id", existing.id);
      if (error) throw error;
      await recordAuditEvent(admin, user.id, "admin.price_override_deleted", {
        provider: existing.provider,
        sourceProvider: existing.source_provider,
        planCode: existing.plan_code,
        price: existing.price,
        displayCapacity: existing.display_capacity,
        reason,
      }, req);
      return jsonResponse({ deleted: true });
    }

    // ── 4. UPSERT OVERRIDE ────────────────────────────────────
    if (action === "upsert") {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price <= 0 || price > 1000000) {
        return jsonResponse({ message: "Price must be greater than zero and no more than ₦1,000,000." }, 400);
      }
      const { data: previous, error: previousError } = await admin
        .from("price_overrides")
        .select("provider, source_provider, plan_code, price, enabled, label, display_capacity")
        .eq("provider", provider)
        .eq("source_provider", sourceProvider)
        .eq("plan_code", planCode)
        .maybeSingle();
      if (previousError) throw previousError;
      const displayCapacity = body.display_capacity === undefined
        ? previous?.display_capacity ?? null
        : typeof body.display_capacity === "string" && body.display_capacity.trim()
        ? body.display_capacity.trim()
        : null;
      const values = {
        provider,
        source_provider: sourceProvider,
        plan_code: planCode,
        price,
        enabled: typeof body.enabled === "boolean" ? body.enabled : true,
        label: typeof body.label === "string" && body.label.trim() ? body.label.trim() : null,
        display_capacity: displayCapacity,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await admin
        .from("price_overrides")
        .upsert(values, { onConflict: "provider,source_provider,plan_code" })
        .select("id, provider, source_provider, plan_code, price, enabled, label, display_capacity, created_at, updated_at")
        .single();
      if (error) throw error;
      await recordAuditEvent(admin, user.id, "admin.price_override_upserted", {
        provider: data.provider,
        sourceProvider: data.source_provider,
        planCode: data.plan_code,
        before: previous,
        after: data,
        price: data.price,
        enabled: data.enabled,
        displayCapacity: data.display_capacity,
        reason,
      }, req);
      return jsonResponse({ override: data });
    }

    return jsonResponse({ message: "Invalid action." }, 400);
  } catch (error) {
    console.error("admin-cable-overrides error:", error);
    return jsonResponse({ message: error instanceof Error ? error.message : "Could not manage price overrides." }, 500);
  }
});
