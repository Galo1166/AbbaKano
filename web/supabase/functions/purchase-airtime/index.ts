import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifyTransactionAuthorization } from "../_shared/transaction-authorization.ts";
import {
  ALRAHUZ_NETWORK_IDS,
  callAlrahuzApi,
  isAlrahuzSuccess,
  isAlrahuzPending,
} from "../_shared/alrahuzdata.ts";
import {
  getMonnifyBillsConfig,
  getMonnifyBillers,
  getMonnifyBillerProducts,
  MonnifyBillsError,
  validateMonnifyBillCustomer,
  vendMonnifyBill,
  type MonnifyBillProduct,
} from "../_shared/monnify-bills.ts";
import {
  SMSHIKASUB_AIRTIME_NETWORK_NAMES,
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

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseSecretKeys = JSON.parse(
  Deno.env.get("SUPABASE_SECRET_KEYS")!,
);
const supabaseSecretKey = supabaseSecretKeys.default;

const alrahuzToken = Deno.env.get("ALRAHUZDATA_API_TOKEN") || Deno.env.get("ALRAHUZ_API_TOKEN") || "";

const supabaseAdmin = createClient(
  supabaseUrl,
  supabaseSecretKey,
);

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: corsHeaders,
    });
  }

  if (req.method !== "POST") {
    return jsonResponse(
      { message: "Method not allowed" },
      405,
    );
  }

  try {
    /*
     * ----------------------------------------------------
     * 1. Authenticate the user
     * ----------------------------------------------------
     */

    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return jsonResponse(
        { message: "Missing authorization" },
        401,
      );
    }

    const userClient = createClient(
      supabaseUrl,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      {
        global: {
          headers: {
            Authorization: authHeader,
          },
        },
      },
    );

    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return jsonResponse(
        { message: "Unauthorized" },
        401,
      );
    }

    const { data: systemSettings, error: settingsError } = await supabaseAdmin
      .from("admin_system_settings")
      .select("settings")
      .eq("id", true)
      .maybeSingle();
    if (settingsError) throw settingsError;
    const primaryProvider = String(
      systemSettings?.settings?.airtimeProviderPrimary || "ALRAHUZDATA",
    ).toUpperCase();
    if (primaryProvider === "ALRAHUZDATA" && !alrahuzToken) {
      return jsonResponse({ message: "ALRAHUZDATA API token is not configured." }, 503);
    }
    if (primaryProvider === "BILALSADASUB") {
      return jsonResponse({
        message: "BilalSadaSub airtime purchases are not supported yet. Choose another provider.",
      }, 503);
    }
    if (primaryProvider === "SMSHIKASUB" && !getSmsHikasubApiKey()) {
      return jsonResponse({ message: "SMSHIKASUB_API_KEY is not configured." }, 503);
    }
    if (!["ALRAHUZDATA", "MONNIFY", "SMSHIKASUB"].includes(primaryProvider)) {
      return jsonResponse({ message: "The configured airtime provider is not supported." }, 503);
    }

    /*
     * ----------------------------------------------------
     * 2. Read request
     * ----------------------------------------------------
     */

    const body = await req.json();

    const pin = typeof body.pin === "string" ? body.pin : "";
    const transactionAuthorization =
      typeof body.transactionAuthorization === "string"
        ? body.transactionAuthorization
        : "";

    if (!transactionAuthorization && !/^\d{4}$/.test(pin)) {
      return jsonResponse(
        {
          message: "Enter a valid 4-digit transaction PIN",
        },
        400,
      );
    }

    const network = String(body.network || "")
      .trim()
      .toUpperCase();

    const phone = String(body.phone || "")
      .replace(/\D/g, "");

    const amount = Number(body.amount);

    const idempotencyKey = String(
      body.idempotencyKey || "",
    ).trim();

    if (!idempotencyKey) {
      return jsonResponse(
        { message: "Missing idempotency key" },
        400,
      );
    }

    /*
     * ----------------------------------------------------
     * 3. Validate network
     * ----------------------------------------------------
     */

    const allowedNetworks = [
      "MTN",
      "AIRTEL",
      "GLO",
      "9MOBILE",
    ];

    if (!allowedNetworks.includes(network)) {
      return jsonResponse(
        { message: "Unsupported network" },
        400,
      );
    }

    /*
     * ----------------------------------------------------
     * 4. Validate phone
     * ----------------------------------------------------
     */

    if (!/^0\d{10}$/.test(phone)) {
      return jsonResponse(
        {
          message:
            "Enter a valid 11-digit Nigerian phone number.",
        },
        400,
      );
    }

    /*
     * ----------------------------------------------------
     * 5. Validate amount
     * ----------------------------------------------------
     */

    if (
      !Number.isInteger(amount) ||
      amount < 50 ||
      amount > 100000
    ) {
      return jsonResponse(
        {
          message:
            "Airtime amount must be between ₦50 and ₦100,000.",
        },
        400,
      );
    }

    if (!transactionAuthorization) {
      const { data: profile, error: profileError } =
        await supabaseAdmin
          .from("profiles")
          .select("transaction_pin_hash, transaction_pin_salt")
          .eq("id", user.id)
          .maybeSingle();

      if (profileError) {
        console.error("PIN lookup failed:", profileError);
        return jsonResponse({ message: "Could not verify transaction PIN." }, 500);
      }

      if (!profile?.transaction_pin_hash || !profile?.transaction_pin_salt) {
        return jsonResponse({ message: "Set a 4-digit transaction PIN first before buying airtime." }, 400);
      }

      if (!(await verifyPinHash(pin, profile.transaction_pin_salt, profile.transaction_pin_hash))) {
        return jsonResponse({ message: "Incorrect transaction PIN" }, 401);
      }
    } else {
      const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
      const authorization = await verifyTransactionAuthorization(
        transactionAuthorization,
        user.id,
        secretKeys.default,
        { network, phone, selectionToken: "", purchaseType: "AIRTIME", amount },
      );
      if (!authorization) {
        return jsonResponse({ message: "Biometric authorization failed. Please try again." }, 401);
      }

      // A biometric authorization is single-use.  Without consuming its
      // challenge here, the signed authorization could be replayed until it
      // expires with fresh idempotency keys.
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
        if (consumeError) {
          console.error("Passkey authorization consume failed:", consumeError);
        }
        return jsonResponse(
          { message: "Biometric authorization has expired or was already used." },
          403,
        );
      }
    }

    /*
     * ----------------------------------------------------
     * 6. Check for duplicate request
     * ----------------------------------------------------
     */

    const { data: existingTransaction } =
      await supabaseAdmin
        .from("vtu_transactions")
        .select(
          `
            id,
            status,
            provider_reference,
            phone_number,
            network,
            amount_kobo
          `,
        )
        .eq("user_id", user.id)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

    if (existingTransaction) {
      return jsonResponse({
        status:
          existingTransaction.status === "success"
            ? "success"
            : existingTransaction.status,
        message:
          existingTransaction.status === "success"
            ? "Airtime purchase already completed."
            : "This airtime request is already being processed.",
        reference:
          existingTransaction.provider_reference ||
          `ABBA-${existingTransaction.id}`,
      });
    }

    let monnifyConfig: Awaited<ReturnType<typeof getMonnifyBillsConfig>> = null;
    let monnifyProduct: MonnifyBillProduct | null = null;
    let monnifyValidation: Awaited<ReturnType<typeof validateMonnifyBillCustomer>> | null = null;
    if (primaryProvider === "MONNIFY") {
      monnifyConfig = await getMonnifyBillsConfig(supabaseAdmin);
      if (!monnifyConfig) {
        return jsonResponse({ message: "Monnify Bills is not configured." }, 503);
      }
      const billers = await getMonnifyBillers(monnifyConfig, "AIRTIME");
      const networkBiller = billers.find((biller) => {
        const name = String(biller.name || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const code = String(biller.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        return name.includes(network) || code.includes(network);
      });
      const monnifyBillerCode = String(networkBiller?.code || "");
      if (!monnifyBillerCode) {
        return jsonResponse({ message: `Monnify has no airtime biller for ${network}.` }, 503);
      }
      const products = await getMonnifyBillerProducts(monnifyConfig, monnifyBillerCode);
      monnifyProduct = products.find((product) =>
        (
          String(product.priceType || "").toUpperCase() === "OPEN" ||
          product.price == null
        ) &&
        (product.minAmount == null || amount >= product.minAmount) &&
        (product.maxAmount == null || amount <= product.maxAmount)
      ) || null;
      if (!monnifyProduct?.code) {
        return jsonResponse({ message: `Monnify has no open-amount airtime product for ${network}.` }, 503);
      }
      try {
        monnifyValidation = await validateMonnifyBillCustomer(
          monnifyConfig,
          monnifyProduct.code,
          phone,
        );
      } catch (error) {
        console.error("Monnify airtime customer validation failed:", error);
        return jsonResponse({
          message: error instanceof Error ? error.message : "Could not verify the airtime recipient.",
        }, error instanceof MonnifyBillsError && error.httpStatus >= 500 ? 502 : 400);
      }
      if (
        monnifyValidation.vendInstruction?.requireValidationRef === true &&
        !monnifyValidation.vendInstruction.validationReference &&
        !monnifyValidation.validationReference
      ) {
        return jsonResponse({ message: "Monnify did not return the required validation reference." }, 502);
      }
    }

const { data: reservationResult, error: reservationError } =
  await supabaseAdmin.rpc("create_airtime_reservation", {
    p_user_id: user.id,
    p_network: network,
    p_phone_number: phone,
    p_amount_kobo: amount * 100,
    p_idempotency_key: idempotencyKey,
  });

if (reservationError) {
  console.error(
    "Airtime reservation error:",
    reservationError,
  );

  const message = reservationError.message || "";

  if (message.toLowerCase().includes("insufficient")) {
    return jsonResponse(
      {
        message: "Insufficient wallet balance.",
      },
      400,
    );
  }

  return jsonResponse(
    {
      message: "Could not reserve wallet balance.",
    },
    500,
  );
}

const transactionId =
  Number(reservationResult?.transaction_id);

if (!transactionId) {
  console.error(
    "Invalid reservation result:",
    reservationResult,
  );

  return jsonResponse(
    {
      message: "Could not create Airtime transaction.",
    },
    500,
  );
}
    /*
     * ----------------------------------------------------
    * 12. Send through ALRAHUZDATA
     * ----------------------------------------------------
     */

    const chosenProvider = primaryProvider;
    let providerData: Record<string, unknown> | null = null;
    let providerReference = `ABBA-${transactionId}`;
    let isSuccess = false;
    let isPending = false;
    let providerNeedsReconciliation = false;
    let failureMessage = "Provider rejected the airtime request.";

    if (primaryProvider === "MONNIFY") {
      try {
        const validationReference =
          monnifyValidation?.vendInstruction?.validationReference ||
          monnifyValidation?.validationReference;
        const vendResponse = await vendMonnifyBill(monnifyConfig!, {
          amount,
          customerId: phone,
          productCode: monnifyProduct!.code,
          reference: `ABBA-${transactionId}`,
          vendReference: `ABBA-${transactionId}`,
          emailAddress: user.email || undefined,
          phoneNumber: phone,
          ...(monnifyValidation?.vendInstruction?.requireValidationRef === true &&
            validationReference
            ? { validationReference }
            : {}),
        });
        providerData = vendResponse;
        providerReference = String(
          vendResponse.transactionReference ||
            vendResponse.vendReference ||
            `ABBA-${transactionId}`,
        );
        const vendStatus = String(
          vendResponse.vendStatus || vendResponse.status || "",
        ).toUpperCase();
        isSuccess = vendStatus === "SUCCESS";
        isPending = !isSuccess &&
          !["FAILED", "FAILURE", "REJECTED"].includes(vendStatus);
      } catch (providerError) {
        if (
          providerError instanceof MonnifyBillsError &&
          providerError.httpStatus < 500
        ) {
          const { error: releaseError } = await supabaseAdmin.rpc(
            "release_airtime_reservation",
            {
              p_transaction_id: transactionId,
              p_provider_response: { message: providerError.message },
            },
          );
          if (releaseError) {
            console.error("Could not release rejected Monnify airtime reservation:", releaseError);
            return jsonResponse({
              message: "Monnify rejected the purchase, but wallet release needs support review.",
              reference: `ABBA-${transactionId}`,
            }, 500);
          }
          return jsonResponse({ message: providerError.message }, 400);
        }
        console.error("Monnify airtime vend outcome is unknown:", providerError);
        const { error: pendingUpdateError } = await supabaseAdmin
          .from("vtu_transactions")
          .update({
            provider: "monnify",
            service_provider: "monnify",
            provider_reference: `ABBA-${transactionId}`,
            provider_response: providerError instanceof Error
              ? { message: providerError.message }
              : { message: "Monnify outcome is unknown." },
            updated_at: new Date().toISOString(),
          })
          .eq("id", transactionId)
          .eq("status", "processing");
        if (pendingUpdateError) {
          console.error("Could not save pending Monnify airtime response:", pendingUpdateError);
        }
        return jsonResponse({
          status: "pending",
          message: "Your airtime purchase is being checked. Do not submit it again yet.",
          reference: `ABBA-${transactionId}`,
        }, 202);
      }
      if (isPending) {
        const { error: pendingUpdateError } = await supabaseAdmin
          .from("vtu_transactions")
          .update({
            provider_reference: providerReference,
            provider_response: providerData,
            service_provider: "monnify",
            provider: "monnify",
            updated_at: new Date().toISOString(),
          })
          .eq("id", transactionId)
          .eq("status", "processing");
        if (pendingUpdateError) {
          console.error("Could not save pending Monnify airtime response:", pendingUpdateError);
        }
        return jsonResponse({
          status: "pending",
          message: "Your airtime purchase is being checked. Do not submit it again yet.",
          reference: providerReference,
        }, 202);
      }
      if (!isSuccess && !isPending) {
        const { error: releaseError } = await supabaseAdmin.rpc(
          "release_airtime_reservation",
          {
            p_transaction_id: transactionId,
            p_provider_response: providerData,
          },
        );
        if (releaseError) {
          console.error("Could not release failed Monnify airtime reservation:", releaseError);
          return jsonResponse({
            message: "Monnify rejected the purchase, but wallet release needs support review.",
            reference: providerReference,
          }, 500);
        }
        return jsonResponse({
          message: String(providerData?.description || "Monnify rejected the airtime purchase."),
        }, 400);
      }
    }

    const alrahuzNetworkId = ALRAHUZ_NETWORK_IDS[network];
    if (primaryProvider === "ALRAHUZDATA" && !alrahuzNetworkId) {
      await supabaseAdmin.rpc("release_airtime_reservation", {
        p_transaction_id: transactionId,
        p_provider_response: {
          message: `ALRAHUZDATA network ID for ${network} is not configured.`,
        },
      });
      return jsonResponse(
        { message: `ALRAHUZDATA does not support network: ${network}` },
        400,
      );
    }

    if (primaryProvider === "ALRAHUZDATA") {
      console.log(`Dispatching airtime to ALRAHUZDATA: network=${alrahuzNetworkId}, amount=${amount}, phone=${phone}`);
      const alrahuzResult = await callAlrahuzApi<Record<string, unknown>>("/topup/", {
        method: "POST",
        token: alrahuzToken,
        body: {
          network: alrahuzNetworkId,
          amount,
          mobile_number: phone,
          Ported_number: true,
          airtime_type: "VTU",
        },
        timeoutMs: 45000,
      });

      providerData = alrahuzResult.data || { error: alrahuzResult.error };
      isSuccess = alrahuzResult.ok && isAlrahuzSuccess(alrahuzResult.data);
      isPending = isAlrahuzPending(alrahuzResult.data);
      providerNeedsReconciliation =
        (!alrahuzResult.ok && alrahuzResult.status >= 500) ||
        (!isSuccess && isPending);
      failureMessage =
        alrahuzResult.error ||
        String(alrahuzResult.data?.message || alrahuzResult.data?.msg || alrahuzResult.data?.detail || "ALRAHUZDATA rejected the airtime request.");

      if (alrahuzResult.data?.id) {
        providerReference = String(alrahuzResult.data.id);
      }
    }
    if (primaryProvider === "SMSHIKASUB") {
      try {
        const result = await callSmsHikasub(
          "/topup",
          getSmsHikasubApiKey(),
          {
            amount,
            network: SMSHIKASUB_AIRTIME_NETWORK_NAMES[network],
            mobile_number: phone,
            Ported_number: false,
            airtime_type: "VTU",
          },
        );
        providerData = result.data || {
          message: `SMSHikasub returned an unreadable response (HTTP ${result.response.status}).`,
        };
        const providerStatus = getSmsHikasubPurchaseStatus(result.data);
        isSuccess = result.response.ok && providerStatus === "success";
        isPending = providerStatus === "pending" ||
          (!result.response.ok && providerStatus !== "failed");
        providerNeedsReconciliation = isPending;
        failureMessage = getSmsHikasubError(result.data);
      } catch (providerError) {
        console.error("SMSHikasub airtime purchase outcome is unknown:", providerError);
        providerData = {
          message: providerError instanceof Error
            ? providerError.message
            : "SMSHikasub airtime purchase outcome is unknown.",
        };
        providerNeedsReconciliation = true;
        isPending = true;
      }
    }

    if (primaryProvider === "SMSHIKASUB") {
      console.log("SMSHikasub airtime response received.", { isSuccess, isPending });
    } else {
      console.log(`${chosenProvider} response:`, JSON.stringify(providerData));
    }

    if (providerNeedsReconciliation) {
      const { error: pendingUpdateError } = await supabaseAdmin
        .from("vtu_transactions")
        .update({
          provider_reference: providerReference,
          provider_response: providerData,
          service_provider: chosenProvider.toLowerCase(),
          provider: chosenProvider.toLowerCase(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", transactionId)
        .eq("status", "processing");
      if (pendingUpdateError) {
        console.error(`Could not save pending ${chosenProvider} airtime response:`, pendingUpdateError);
      }
      return jsonResponse({
        status: "pending",
        message: "Your airtime purchase is being checked. Do not submit it again yet.",
        reference: providerReference,
      }, 202);
    }

    /*
     * ----------------------------------------------------
     * 13. Handle Provider Failure
     * ----------------------------------------------------
     */

    if (!isSuccess && !isPending) {
      const { error: releaseError } = await supabaseAdmin.rpc(
        "release_airtime_reservation",
        {
          p_transaction_id: transactionId,
          p_provider_response: providerData,
        },
      );
      if (releaseError) {
        console.error("Airtime reservation release failed:", releaseError);
        return jsonResponse({ message: "The provider rejected this request, but the reserved balance could not be released. Please contact support." }, 500);
      }

      return jsonResponse(
        {
          message: failureMessage,
        },
        400,
      );
    }

    /*
     * ----------------------------------------------------
     * 14. Save provider acceptance
     * ----------------------------------------------------
     */

    const { data: updatedTransaction, error: transactionUpdateError } =
      await supabaseAdmin
        .from("vtu_transactions")
        .update({
          provider_reference: providerReference,
          provider_response: providerData,
          service_provider: chosenProvider.toLowerCase(),
          provider: chosenProvider.toLowerCase(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", transactionId)
        .eq("status", "processing")
        .select("id")
        .maybeSingle();

    if (transactionUpdateError || !updatedTransaction) {
      console.error(
        "Transaction update failed:",
        transactionUpdateError || "Transaction is no longer processing.",
      );

      return jsonResponse(
        {
          message:
            "Airtime was accepted and is being finalized. Do not submit it again yet.",
          reference:
            providerReference ||
            `ABBA-${transactionId}`,
        },
        202,
      );
    }

    /*
     * ----------------------------------------------------
     * 16. Settle reservation
     *
     * Wallet, ledger, reservation, and transaction status
     * are updated atomically by the database function.
     * ----------------------------------------------------
     */

    const { data: settlement, error: settlementError } =
      await supabaseAdmin.rpc("settle_airtime_purchase", {
        p_transaction_id: transactionId,
        p_provider_reference: providerReference,
        p_provider_response: providerData,
      });

    if (settlementError) {
      console.error(
        "Airtime settlement failed:",
        settlementError,
      );

      return jsonResponse(
        {
          message:
            "Airtime was accepted and is being finalized. Do not submit it again yet.",
          reference:
            providerReference ||
            `ABBA-${transactionId}`,
        },
        202,
      );
    }

    return jsonResponse({
      status: "success",
      message: "Airtime recharge completed successfully.",
      reference: providerReference || `ABBA-${transactionId}`,
      balance_kobo: settlement?.balance_after_kobo,
    });
  } catch (error) {
    console.error("purchase-airtime error:", error);

    return jsonResponse(
      {
        message:
          error instanceof Error
            ? error.message
            : "Could not complete airtime purchase.",
      },
      500,
    );
  }
});

async function scryptHash(
  pin: string,
  salt: string,
  saltIsHexBytes = false,
): Promise<string> {
  const { scrypt } = await import(
    "npm:@noble/hashes@2.4.0/scrypt.js"
  );

  const passwordBytes = new TextEncoder().encode(pin);
  const saltBytes = saltIsHexBytes
    ? hexToBytes(salt)
    : saltToBytes(salt);

  const digest = scrypt(passwordBytes, saltBytes, {
    N: 16384,
    r: 8,
    p: 1,
    dkLen: 64,
  });

  return bytesToHex(digest);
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
    const digestInput = new Uint8Array(
      passwordBytes.length + saltBytes.length,
    );

    digestInput.set(passwordBytes, 0);
    digestInput.set(saltBytes, passwordBytes.length);

    const digest = await crypto.subtle.digest(
      "SHA-256",
      digestInput,
    );

    return timingSafeEqualHex(
      bytesToHex(new Uint8Array(digest)),
      expectedHash,
    );
  }

  if (expectedHash.length !== 128) return false;

  const legacyHash = await scryptHash(pin, salt);
  if (timingSafeEqualHex(legacyHash, expectedHash)) return true;

  const byteSaltHash = await scryptHash(pin, salt, true);
  return timingSafeEqualHex(byteSaltHash, expectedHash);
}

function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(value)) {
    throw new Error("Invalid hex salt value");
  }

  const bytes = new Uint8Array(value.length / 2);

  for (let i = 0; i < value.length; i += 2) {
    bytes[i / 2] = Number.parseInt(value.slice(i, i + 2), 16);
  }

  return bytes;
}

function saltToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(value)) {
    throw new Error("Invalid hex salt value");
  }

  return new TextEncoder().encode(value);
}

function bytesToHex(value: Uint8Array): string {
  return Array.from(value)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(
  actualHex: string,
  expectedHex: string,
): boolean {
  if (
    typeof actualHex !== "string" ||
    typeof expectedHex !== "string"
  ) {
    return false;
  }

  if (actualHex.length !== expectedHex.length) {
    return false;
  }

  let result = 0;

  for (let i = 0; i < actualHex.length; i++) {
    result |=
      actualHex.charCodeAt(i) ^
      expectedHex.charCodeAt(i);
  }

  return result === 0;
}
