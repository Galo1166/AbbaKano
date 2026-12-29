# AbbaKano Admin Guide

The AbbaKano admin portal is the operations console for monitoring customer
wallets, deposits, telecom purchases, provider liquidity, support cases, and
application settings. It is available at `/admin` in the web application.

## Access and security

Admin access requires signing in at `/admin/login` with a Supabase account whose
trusted **app metadata** contains:

```json
{ "admin_role": "super_admin" }
```

To provision a support-only administrator, set trusted app metadata to:

```json
{ "admin_role": "support_admin" }
```

A `support_admin` can access only Deposits, Transactions, VTU Services, and
Support Cases. They cannot open overview, users, provider balances, audit logs,
notifications, or settings. VTU plan changes remain restricted to
`super_admin`; support admins can list/catalog VTU services but cannot modify
plans.

The portal checks the session and role before showing admin pages. Admin
operations are handled by authenticated Supabase Edge Functions; privileged
service credentials must remain server-side and must never be added to browser
environment variables or source code. Admin page visits and administrator
actions are recorded for auditing.

## Admin sections

| Section | Purpose |
| --- | --- |
| **Overview** | Review daily sales, orders, success rate, net wholesale spread, combined customer wallet balance, new users, and provider information. |
| **Users** | Find reseller accounts, inspect account and wallet information, change account status, and make wallet adjustments. Status changes and wallet adjustments require a reason. |
| **Deposits** | Review bank inflows, including customer, DVA account number, destination bank, reference, amount, and settlement status. Search and filter records; pending deposits can be marked failed with a recorded reason. |
| **Transactions** | Search and filter the transaction ledger to investigate airtime, data, and utility purchase activity and its delivery status. |
| **VTU Services** | Review and manage available service plans, provider-specific data-plan prices and display capacities, and cable-plan price overrides. Provider-specific overrides keep catalogs separate. |
| **Provider Balances** | Check live VTUGATE and ALRAHUZDATA balances, connection status, configured low-balance thresholds, and available funding details. A provider balance can be unavailable if its API check fails or the provider does not return a valid balance. |
| **Support Cases** | Review customer inquiries and disputes, track case status, and record customer-resolution actions such as wallet compensation where available. |
| **Notifications** | Review administrator actions and security or system events surfaced by the console. |
| **Audit Logs** | Search and filter administrator activity, customer deposit and VTU status events, and related system events. Use the event details to investigate who acted and when. |
| **Settings** | Configure pricing margins and application settings. Changes require an explanation and are recorded in the audit history. |

## Operating guidance

1. Use **Overview** and **Provider Balances** to check platform activity and
   provider health before investigating a failed or delayed purchase.
2. Use **Transactions**, **Deposits**, and **Audit Logs** to trace the relevant
   customer, reference, status changes, and administrator actions.
3. Use **Users** or **Support Cases** for customer account and resolution work.
   Enter clear reasons for consequential changes; reasons are required for
   supported account, wallet, and deposit actions.
4. Before changing plan prices or routing-related settings, verify the selected
   provider and service. Provider-specific price overrides apply to their own
   catalog and do not imply that customer purchases are routed through that
   provider.
5. Treat live provider balances and statuses as external API results. An
   unavailable value is not a zero balance; check the provider connection and
   server-side configuration before taking action.

The available actions and data depend on the administrator's access, configured
Supabase functions and secrets, and each provider's API response.

## Billstack virtual accounts

Billstack can be enabled alongside Monnify by adding the Billstack **secret**
key as the server-side Supabase Edge Function secret `BILLSTACK_SECRET_KEY`.
Never put this key in browser or mobile application configuration. The optional
`BILLSTACK_BASE_URL` defaults to `https://api.billstack.co/v2`.

Deploy the updated `virtual-accounts` function and the `billstack-webhook`
function, then apply the Billstack virtual-account migration and register
`https://<project-ref>.supabase.co/functions/v1/billstack-webhook` in the
Billstack dashboard under **Developer → Webhooks**. Accounts are created for
9PSB, Safehaven, and Providus; PalmPay accounts are also requested when the
customer supplies a valid BVN or NIN. Existing Monnify accounts are retained.

To provision Billstack accounts for existing customers, apply the
`20261115080000_billstack_backfill.sql` migration and deploy the
`billstack-backfill` Edge Function. A super-admin can then open
**Settings → Billstack Accounts** to start or resume the audited backfill.
It processes customers in small batches, preserves existing accounts, and
reports failed users. It provisions 9PSB, Safehaven, and Providus only; PalmPay
requires each customer to provide a BVN or NIN.

## Education PIN backend

The education PIN Edge Functions use the existing server-side
`ALRAHUZDATA_API_TOKEN` secret (or the legacy `ALRAHUZ_API_TOKEN` fallback).
The web customer-facing purchase screen uses the deployed
`education-services` and `education-purchase` Edge Functions and the migration
`web/supabase/migrations/20261115170000_alrahuz_education_pins.sql`.

`education-services` accepts authenticated POST requests with `action:
"catalog"` to return the education catalog and signed product selections, or
`action: "validate_jamb"` with `profileId` and `variationCode` to validate a
JAMB profile. Signed selections expire after 15 minutes. `education-purchase`
accepts `selectionToken`, a unique `idempotencyKey`, `quantity`, and the
customer's transaction `pin`; JAMB purchases also include `profileId` and
`variationCode`. It reserves wallet funds before contacting ALRAHUZDATA and
settles or releases those funds according to the provider result.

**Confirm product selection with ALRAHUZDATA before deploying purchases.**
The catalog returns product IDs and prices, but the documented classic
`POST /api/epin/` request lists `exam_name` and `quantity` (plus JAMB fields),
not a product ID. The current backend sends those documented fields only. Do
not enable paid purchases until ALRAHUZDATA confirms that `exam_name` selects
the exact catalog product and its price, or provides the required supported
purchase route and credentials for selecting a product by ID.

## Monnify Bills routing (in progress)

The admin settings include provider routing for airtime, data, electricity,
cable TV, and education PINs. The current Edge Function integration supports
Monnify catalog discovery and purchases for **data** and **airtime** only.
Electricity, cable TV, and education PIN purchases still use their existing
providers; do not select Monnify for those services. BilalSadaSub airtime and
data checkout are also not implemented by these purchase functions.

Before enabling Monnify routing, set these Supabase Edge Function secrets:
`MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, and `MONNIFY_CONTRACT_CODE`. The
optional `MONNIFY_BASE_URL` defaults to `https://api.monnify.com`. Apply
`web/supabase/migrations/20261205110000_monnify_bills_routing.sql`, deploy the
shared Monnify helper plus `data-services`, `data-purchase`, and
`purchase-airtime`, then select Monnify only for airtime or data in Admin
Settings. Customer checkout screens remain unchanged.

For Monnify data plans to appear in customer checkout, use **Admin → VTU
Services → Mobile Data Plans & Pricing Control**, choose **MONNIFY**, select
the network, and save/enable each plan with its customer price. Monnify plans
without an enabled price override are intentionally not offered to customers.

The integration validates customers before vending and keeps uncertain vend
outcomes pending to avoid charging a customer twice. Automated Monnify requery
and reconciliation are not yet implemented; operations must verify pending
transactions with Monnify before resolving them. Confirm the vend reference
field requirements against the merchant account/test environment before
production, because the API reference and workflow describe that field
differently.
