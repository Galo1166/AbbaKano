import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { canAccess, getAdminRole } from "../_shared/admin-roles.ts";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ message: "Method not allowed." }, 405);
  }

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return jsonResponse({ message: "Missing authorization." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const rawSecretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!supabaseUrl || !anonKey || !rawSecretKeys) {
      console.error("Admin transactions function configuration is incomplete.");
      return jsonResponse({ message: "Admin transactions are unavailable." }, 500);
    }

    const secretKeys: unknown = JSON.parse(rawSecretKeys);
    const serviceKey = secretKeys && typeof secretKeys === "object" && "default" in secretKeys
      ? secretKeys.default
      : null;
    if (typeof serviceKey !== "string" || !serviceKey) {
      console.error("Supabase service key is not configured.");
      return jsonResponse({ message: "Admin transactions are unavailable." }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return jsonResponse({ message: "Unauthorized." }, 401);
    const role = getAdminRole(user.app_metadata.admin_role);
    if (!role || !canAccess(role, "transactions")) {
      return jsonResponse({ message: "Transactions access is required." }, 403);
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse({ message: "Invalid request body." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse({ message: "Invalid JSON request body." }, 400);
    }

    const page = Number.isInteger(body.page) ? Number(body.page) : 1;
    const pageSize = Number.isInteger(body.pageSize) ? Number(body.pageSize) : 15;
    if (page < 1 || pageSize < 1 || pageSize > 100) {
      return jsonResponse({ message: "Invalid page or page size." }, 400);
    }

    const allowedStatuses = new Set(["SUCCESS", "PENDING", "FAILED", "REFUNDED"]);
    const status = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";
    if (status && !allowedStatuses.has(status)) {
      return jsonResponse({ message: "Invalid transaction status filter." }, 400);
    }
    const carrier = typeof body.carrier === "string" ? body.carrier.trim().toUpperCase() : "";
    if (carrier && !/^[A-Z0-9_-]{1,32}$/.test(carrier)) {
      return jsonResponse({ message: "Invalid carrier filter." }, 400);
    }
    const search = typeof body.search === "string" ? body.search.trim() : "";
    if (search.length > 120) {
      return jsonResponse({ message: "Search term is too long." }, 400);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey);
    const { data, error } = await supabaseAdmin.rpc("get_admin_transactions", {
      p_page: page,
      p_page_size: pageSize,
      p_status: status || null,
      p_carrier: carrier || null,
      p_search: search || null,
    });
    if (error) throw error;
    if (!data || typeof data !== "object" || !Array.isArray(data.transactions)) {
      throw new Error("Admin transactions query returned an invalid result.");
    }
    return jsonResponse(data);
  } catch (error) {
    console.error("admin-transactions error:", error);
    return jsonResponse(
      { message: error instanceof Error ? error.message : "Could not load admin transactions." },
      500,
    );
  }
});
