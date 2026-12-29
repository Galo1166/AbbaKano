import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifyDataPlanToken } from "../_shared/data-plan-token.ts";
import { verifyTransactionAuthorization } from "../_shared/transaction-authorization.ts";
import {
  SMSHIKASUB_ELECTRICITY_PROVIDER_CODES,
  callSmsHikasub,
  getSmsHikasubApiKey,
  getSmsHikasubError,
  getSmsHikasubPurchaseStatus,
} from "../_shared/smshikasub.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const providers = ["AEDC", "IKEDC", "KEDCO", "PHED", "JED"];
const providerDiscoMap: Record<string, string> = {
  AEDC: "aedc",
  IKEDC: "ikedc",
  KEDCO: "kedco",
  PHED: "portharcourt",
  JED: "jos",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizePhone(value: unknown): string {
  return String(value || "").replace(/\D/g, "").replace(/^234/, "0");
}

function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(value)) {
    throw new Error("Invalid transaction PIN salt.");
  }
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < value.length; index += 2) {
    bytes[index / 2] = Number.parseInt(value.slice(index, index + 2), 16);
  }
  return bytes;
}

function bytesToHex(value: Uint8Array): string {
  return Array.from(value)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function safeHexEqual(actual: string, expected: string): boolean {
  if (
    !/^[0-9a-fA-F]+$/.test(actual) ||
    !/^[0-9a-fA-F]+$/.test(expected) ||
    actual.length !== expected.length
  ) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < actual.length; index++) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

async function verifyPinHash(
  pin: string,
  salt: string,
  expectedHash: string,
): Promise<boolean> {
  if (!/^[0-9a-fA-F]+$/.test(expectedHash)) return false;

  if (expectedHash.length === 64) {
    const passwordBytes = new TextEncoder().encode(pin);
    const saltBytes = hexToBytes(salt);
    const input = new Uint8Array(passwordBytes.length + saltBytes.length);
    input.set(passwordBytes);
    input.set(saltBytes, passwordBytes.length);
    const digest = await crypto.subtle.digest("SHA-256", input);
    return safeHexEqual(bytesToHex(new Uint8Array(digest)), expectedHash);
  }

  if (expectedHash.length !== 128) return false;
  const { scrypt } = await import("npm:@noble/hashes@2.4.0/scrypt.js");
  const digest = scrypt(
    new TextEncoder().encode(pin),
    new TextEncoder().encode(salt),
    { N: 16384, r: 8, p: 1, dkLen: 64 },
  );
  if (safeHexEqual(bytesToHex(digest), expectedHash)) return true;

  const legacyDigest = scrypt(
    new TextEncoder().encode(pin),
    hexToBytes(salt),
    { N: 16384, r: 8, p: 1, dkLen: 64 },
  );
  return safeHexEqual(bytesToHex(legacyDigest), expectedHash);
}

async function vtuGateRequest(
  baseUrl: string,
  apiKey: string,
  params: Record<string, string>,
) {
  const response = await fetch(`${baseUrl}/buyelectricity`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(45000),
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ message: "Method not allowed." }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return jsonResponse({ message: "Missing authorization." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const rawSecretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
    const apiKey = Deno.env.get("VTUGATE_API_KEY") || "";
    if (!supabaseUrl || !anonKey || !rawSecretKeys) {
      console.error("Electricity purchase function configuration is incomplete.");
      return jsonResponse({ message: "Electricity purchases are unavailable." }, 500);
    }
    const secretKeys = JSON.parse(rawSecretKeys);
    const serviceKey = secretKeys.default;
    if (typeof serviceKey !== "string" || !serviceKey) {
      console.error("Supabase service key is not configured.");
      return jsonResponse({ message: "Electricity purchases are unavailable." }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return jsonResponse({ message: "Unauthorized." }, 401);

    const supabaseAdmin = createClient(supabaseUrl, serviceKey);
    const { data: systemSettings, error: settingsError } = await supabaseAdmin
      .from("admin_system_settings")
      .select("settings")
      .eq("id", true)
      .maybeSingle();
    if (settingsError) throw settingsError;
    const primaryProvider = String(
      systemSettings?.settings?.electricityProviderPrimary || "VTUGATE",
    ).toUpperCase();
    if (!["VTUGATE", "SMSHIKASUB"].includes(primaryProvider)) {
      return jsonResponse({ message: "The configured electricity provider is not supported." }, 503);
    }
    if (primaryProvider === "VTUGATE" && !apiKey) {
      return jsonResponse({ message: "VTUGATE_API_KEY is not configured." }, 503);
    }
    if (primaryProvider === "SMSHIKASUB" && !getSmsHikasubApiKey()) {
      return jsonResponse({ message: "SMSHIKASUB_API_KEY is not configured." }, 503);
    }

    const body = await req.json();
    const provider = String(body?.provider || "").trim().toUpperCase();
    const meterNumber = String(body?.meterNumber || "").replace(/\D/g, "");
    const meterType = String(body?.meterType || "PREPAID").trim().toLowerCase();
    const amount = Number(body?.amount);
    const idempotencyKey = String(body?.idempotencyKey || "").trim();
    const pin = typeof body?.pin === "string" ? body.pin : "";
    const transactionAuthorization =
      typeof body?.transactionAuthorization === "string"
        ? body.transactionAuthorization
        : "";
    const selectionToken =
      typeof body?.selectionToken === "string" ? body.selectionToken : "";

    if (!providers.includes(provider)) {
      return jsonResponse({ message: "Choose a supported electricity provider." }, 400);
    }
    if (!/^\d{8,14}$/.test(meterNumber)) {
      return jsonResponse({ message: "Enter a valid meter number." }, 400);
    }
    if (!Number.isInteger(amount) || amount < 50 || amount > 100000) {
      return jsonResponse({ message: "Enter an amount between N50 and N100,000." }, 400);
    }
    if (primaryProvider === "SMSHIKASUB" && amount < 100) {
      return jsonResponse({ message: "SMSHikasub electricity purchases must be at least N100." }, 400);
    }
    if (!/^[A-Za-z0-9._:-]{16,100}$/.test(idempotencyKey)) {
      return jsonResponse({ message: "A valid idempotency key is required." }, 400);
    }

    const selection = await verifyDataPlanToken(selectionToken, serviceKey, provider);
    const expectedMeterType = primaryProvider === "SMSHIKASUB"
      ? meterType
      : "prepaid";
    if (
      !selection ||
      selection.provider !== primaryProvider.toLowerCase() ||
      selection.accountNumber !== meterNumber ||
      (selection.planCode !== expectedMeterType &&
        !selection.planCode.endsWith(`:${expectedMeterType}`)) ||
      selection.price !== 0
    ) {
      return jsonResponse(
        { message: "Verify this meter before purchasing electricity." },
        400,
      );
    }

    const { data: existing, error: existingError } = await supabaseAdmin
      .from("vtu_transactions")
      .select("id, transaction_type, status, provider_reference")
      .eq("user_id", user.id)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      if (existing.transaction_type !== "electricity") {
        return jsonResponse({ message: "This idempotency key belongs to another service." }, 409);
      }
      if (existing.status === "success") {
        return jsonResponse({
          status: "success",
          message: "Electricity purchase already completed.",
          reference: existing.provider_reference || `ABBA-${existing.id}`,
        });
      }
      if (existing.status === "failed") {
        return jsonResponse({
          status: "failed",
          message: "This electricity purchase request has already failed.",
          reference: existing.provider_reference || `ABBA-${existing.id}`,
        }, 409);
      }
      return jsonResponse({
        status: "pending",
        message: "This electricity purchase is already being processed. Do not submit it again yet.",
        reference: existing.provider_reference || `ABBA-${existing.id}`,
      }, 202);
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("phone, transaction_pin_hash, transaction_pin_salt")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    const phone = normalizePhone(profile?.phone);
    if (!/^0\d{10}$/.test(phone)) {
      return jsonResponse({ message: "Add a valid phone number to your profile before purchasing." }, 400);
    }

    if (transactionAuthorization) {
      const authorization = await verifyTransactionAuthorization(
        transactionAuthorization,
        user.id,
        serviceKey,
        { network: provider, phone, selectionToken, amount },
      );
      if (!authorization) {
        return jsonResponse({ message: "Biometric authorization expired. Try again." }, 403);
      }
      const { data: consumed, error: consumeError } = await supabaseAdmin
        .from("passkey_challenges")
        .delete()
        .eq("user_id", user.id)
        .eq("challenge", authorization.challenge)
        .eq("purpose", "transaction")
        .not("verified_at", "is", null)
        .gt("expires_at", new Date().toISOString())
        .select("user_id")
        .maybeSingle();
      if (consumeError || !consumed) {
        if (consumeError) console.error("Passkey authorization consume failed:", consumeError);
        return jsonResponse({ message: "Biometric authorization expired or was already used." }, 403);
      }
    } else {
      if (!/^\d{4}$/.test(pin)) {
        return jsonResponse({ message: "Enter a valid 4-digit transaction PIN." }, 400);
      }
      if (!profile?.transaction_pin_hash || !profile.transaction_pin_salt) {
        return jsonResponse({ message: "Set a transaction PIN before purchasing electricity." }, 400);
      }
      if (!(await verifyPinHash(pin, profile.transaction_pin_salt, profile.transaction_pin_hash))) {
        return jsonResponse({ message: "Incorrect transaction PIN." }, 401);
      }
    }

    const amountKobo = Math.round(amount * 100);
    const { data: reservation, error: reservationError } =
      await supabaseAdmin.rpc("create_electricity_reservation", {
        p_user_id: user.id,
        p_provider: provider,
        p_phone_number: phone,
        p_meter_number: meterNumber,
        p_plan_code: `${selection.serviceId}:${selection.planCode}`,
        p_plan_label: selection.label,
        p_amount_kobo: amountKobo,
        p_idempotency_key: idempotencyKey,
      });
    if (reservationError) {
      console.error("Electricity reservation failed:", reservationError);
      const insufficient = reservationError.message.toLowerCase().includes("insufficient");
      return jsonResponse(
        { message: insufficient ? "Insufficient wallet balance." : "Could not reserve wallet balance." },
        insufficient ? 402 : 500,
      );
    }

    const transactionId = Number(reservation?.transaction_id);
    if (!transactionId) {
      console.error("Invalid electricity reservation result:", reservation);
      return jsonResponse({ message: "Could not create electricity purchase." }, 500);
    }
    if (reservation.status === "already_exists") {
      const successful = reservation.transaction_status === "success";
      return jsonResponse({
        status: successful ? "success" : "pending",
        message: successful
          ? "Electricity purchase already completed."
          : "This electricity purchase is already being processed.",
        reference: reservation.provider_reference || `ABBA-${transactionId}`,
      }, successful ? 200 : 202);
    }

    let providerPayload: Record<string, unknown> | null = null;
    let providerReference = `ABBA-${transactionId}`;
    if (primaryProvider === "SMSHIKASUB") {
      let result: Awaited<ReturnType<typeof callSmsHikasub>>;
      try {
        result = await callSmsHikasub(
          "/electricity/",
          getSmsHikasubApiKey(),
          {
            provider_code: SMSHIKASUB_ELECTRICITY_PROVIDER_CODES[provider],
            meter_number: meterNumber,
            meter_type: selection.planCode,
            amount,
            phone,
          },
        );
      } catch (providerError) {
        console.error("SMSHikasub electricity purchase outcome is unknown:", providerError);
        const { error } = await supabaseAdmin
          .from("vtu_transactions")
          .update({
            provider: "smshikasub",
            service_provider: "smshikasub",
            provider_reference: providerReference,
            provider_response: {
              message: providerError instanceof Error
                ? providerError.message
                : "SMSHikasub electricity purchase outcome is unknown.",
            },
            updated_at: new Date().toISOString(),
          })
          .eq("id", transactionId)
          .eq("status", "processing");
        if (error) console.error("Could not record pending SMSHikasub electricity response:", error);
        return jsonResponse({
          status: "pending",
          message: "Your electricity purchase is being checked. Do not submit it again yet.",
          reference: providerReference,
        }, 202);
      }

      providerPayload = result.data || {
        message: `SMSHikasub returned an unreadable response (HTTP ${result.response.status}).`,
      };
      const providerStatus = getSmsHikasubPurchaseStatus(result.data);
      if (providerStatus === "pending" ||
        (!result.response.ok && providerStatus !== "failed")) {
        const { error } = await supabaseAdmin
          .from("vtu_transactions")
          .update({
            provider: "smshikasub",
            service_provider: "smshikasub",
            provider_reference: providerReference,
            provider_response: providerPayload,
            updated_at: new Date().toISOString(),
          })
          .eq("id", transactionId)
          .eq("status", "processing");
        if (error) console.error("Could not record pending SMSHikasub electricity response:", error);
        return jsonResponse({
          status: "pending",
          message: "Your electricity purchase is being checked. Do not submit it again yet.",
          reference: providerReference,
        }, 202);
      }
      if (providerStatus === "failed") {
        const { error: releaseError } = await supabaseAdmin.rpc(
          "release_electricity_reservation",
          { p_transaction_id: transactionId, p_provider_response: providerPayload },
        );
        if (releaseError) {
          console.error("Could not release failed SMSHikasub electricity reservation:", releaseError);
          return jsonResponse({
            message: "SMSHikasub rejected the purchase, but wallet release needs support review.",
            reference: providerReference,
          }, 500);
        }
        return jsonResponse({ message: getSmsHikasubError(result.data) }, 400);
      }
    } else {
      const baseUrl = (Deno.env.get("VTU_GATE_BASE_URL") ||
        "https://api.vtugate.com/api/v1").replace(/\/$/, "");
      let providerResponse: Response;
      try {
        const result = await vtuGateRequest(baseUrl, apiKey, {
          service_id: selection.serviceId,
          meter_no: meterNumber,
          disco: providerDiscoMap[provider],
          amount: String(amount),
          phone_number: phone,
        });
        providerResponse = result.response;
        providerPayload = result.payload;
      } catch (providerError) {
        console.error("VTU Gate electricity purchase outcome is unknown:", providerError);
        return jsonResponse({
          status: "pending",
          message: "Your electricity purchase is being checked. Do not submit it again yet.",
          reference: providerReference,
        }, 202);
      }

      if (providerResponse.status >= 500) {
        const { error } = await supabaseAdmin
          .from("vtu_transactions")
          .update({
            provider_response: providerPayload,
            updated_at: new Date().toISOString(),
          })
          .eq("id", transactionId)
          .eq("status", "processing");
        if (error) console.error("Could not record electricity provider response:", error);
        return jsonResponse({
          status: "pending",
          message: "Your electricity purchase is being checked. Do not submit it again yet.",
          reference: providerReference,
        }, 202);
      }

      if (!providerResponse.ok || providerPayload?.status !== true) {
        const rejection = providerPayload || {
          message: `VTU Gate rejected the request with HTTP ${providerResponse.status}.`,
        };
        const { error: releaseError } = await supabaseAdmin.rpc(
          "release_electricity_reservation",
          { p_transaction_id: transactionId, p_provider_response: rejection },
        );
        if (releaseError) {
          console.error("Could not release failed electricity reservation:", releaseError);
          return jsonResponse({
            message: "Provider rejected the purchase, but wallet release needs support review.",
            reference: providerReference,
          }, 500);
        }
        return jsonResponse({
          message: String(providerPayload?.message || "VTU Gate rejected the electricity purchase."),
        }, 400);
      }

      const payloadData = providerPayload.data as Record<string, unknown> | undefined;
      providerReference = String(
        payloadData?.external_reference ||
          payloadData?.transaction_id ||
          providerPayload.reference ||
          providerReference,
      );
    }

    const providerData = providerPayload?.data as Record<string, unknown> | undefined;
    if (primaryProvider === "SMSHIKASUB") {
      const { error } = await supabaseAdmin
        .from("vtu_transactions")
        .update({
          provider: "smshikasub",
          service_provider: "smshikasub",
          provider_reference: providerReference,
          provider_response: providerPayload,
          updated_at: new Date().toISOString(),
        })
        .eq("id", transactionId)
        .eq("status", "processing");
      if (error) console.error("Could not record accepted SMSHikasub electricity response:", error);
    }
    const { data: settlement, error: settlementError } = await supabaseAdmin.rpc(
      "settle_electricity_purchase",
      {
        p_transaction_id: transactionId,
        p_provider_reference: providerReference,
        p_provider_response: providerPayload,
      },
    );
    if (settlementError) {
      console.error("Electricity settlement failed:", settlementError);
      return jsonResponse({
        status: "pending",
        message: "Provider accepted the request. Wallet settlement is being reconciled.",
        reference: providerReference,
      }, 202);
    }

    const apiResponse = providerPayload?.api_response;
    const token = String(
      providerData?.token ||
        providerPayload?.token ||
        (primaryProvider === "SMSHIKASUB" && typeof apiResponse === "string"
          ? apiResponse
          : ""),
    ).trim();
    const rawUnits = String(
      providerData?.units ||
      providerPayload?.units ||
      providerData?.unit ||
      providerPayload?.unit ||
      providerData?.token_units ||
      providerPayload?.token_units ||
      providerData?.purchased_units ||
      providerPayload?.purchased_units ||
      providerData?.kwh ||
      providerPayload?.kwh ||
      ""
    ).trim();
    const formattedUnits = rawUnits
      ? rawUnits.toLowerCase().includes("kwh")
        ? rawUnits
        : `${rawUnits} kWh`
      : undefined;

    return jsonResponse({
      status: "success",
      message: String(providerPayload?.message || "Electricity purchase successful."),
      reference: providerReference,
      balance_kobo: settlement?.balance_after_kobo,
      token: token || undefined,
      units: formattedUnits,
    });
  } catch (error) {
    console.error("electricity-purchase error:", error);
    return jsonResponse(
      { message: error instanceof Error ? error.message : "Could not complete electricity purchase." },
      500,
    );
  }
});
