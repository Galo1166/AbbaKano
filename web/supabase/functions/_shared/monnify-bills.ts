import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  getMonnifyAccessToken,
  getMonnifyConfig,
  type MonnifyConfig,
} from "./monnify.ts";

type JsonRecord = Record<string, unknown>;

export type MonnifyBillProduct = {
  code: string;
  name: string;
  categories?: Array<{ code?: string; name?: string }>;
  biller?: Array<{ code?: string; name?: string }>;
  minAmount?: number | null;
  maxAmount?: number | null;
  price?: number | null;
  priceType?: string;
  metadata?: JsonRecord;
};

export type MonnifyDataCatalog = {
  billerCode: string;
  products: MonnifyBillProduct[];
  availableBillers: Array<{ code: string; name: string; categories: string[] }>;
  availableNetworks: string[];
  availableCategories: string[];
  matchingBillers: Array<{ code: string; name: string; categories: string[] }>;
  availableProducts: Array<{
    billerCode: string;
    code: string;
    name: string;
    price: number | null;
    categories: string[];
    billers: string[];
  }>;
};

export class MonnifyBillsError extends Error {
  constructor(message: string, readonly httpStatus: number) {
    super(message);
    this.name = "MonnifyBillsError";
  }
}

export type MonnifyBillValidation = {
  customerName?: string;
  vendInstruction?: {
    requireValidationRef?: boolean;
    validationReference?: string;
  };
  validationReference?: string;
};

export type MonnifyBillVend = {
  amount: number;
  customerId: string;
  productCode: string;
  reference: string;
  vendReference: string;
  emailAddress?: string;
  phoneNumber?: string;
  validationReference?: string;
};

export async function getMonnifyBillsConfig(
  supabaseAdmin?: ReturnType<typeof createClient>,
): Promise<MonnifyConfig | null> {
  const config = await getMonnifyConfig(supabaseAdmin);
  if (!config) return null;
  return config;
}

async function requestMonnifyBills<T>(
  config: MonnifyConfig,
  path: string,
  options: { method?: "GET" | "POST"; query?: Record<string, string>; body?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${config.baseUrl}${path}`);
  for (const [key, value] of Object.entries(options.query || {})) {
    url.searchParams.set(key, value);
  }

  const accessToken = await getMonnifyAccessToken(config);
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (
    !response.ok ||
    !payload ||
    typeof payload !== "object" ||
    !("requestSuccessful" in payload) ||
    payload.requestSuccessful !== true
  ) {
    const message = payload && typeof payload === "object" &&
        "responseMessage" in payload && typeof payload.responseMessage === "string"
      ? payload.responseMessage
      : `Monnify Bills request failed (HTTP ${response.status}).`;
    throw new MonnifyBillsError(message, response.ok ? 400 : response.status);
  }

  if (!("responseBody" in payload)) {
    throw new Error("Monnify Bills returned an incomplete response.");
  }
  return payload.responseBody as T;
}

async function fetchMonnifyPages<T>(
  config: MonnifyConfig,
  path: string,
  query: Record<string, string> = {},
): Promise<T[]> {
  const records: T[] = [];
  const seenRecords = new Set<string>();
  let page = 1;
  for (let requestCount = 0; requestCount < 20; requestCount += 1) {
    const body = await requestMonnifyBills<JsonRecord>(config, path, {
      query: { ...query, size: "100", page: String(page) },
    });
    const content = Array.isArray(body.content) ? body.content as T[] : [];
    const newRecords = content.filter((record) => {
      const key = record && typeof record === "object" && "code" in record
        ? String(record.code)
        : JSON.stringify(record);
      if (seenRecords.has(key)) return false;
      seenRecords.add(key);
      return true;
    });
    if (content.length > 0 && newRecords.length === 0) {
      console.warn("Monnify Bills pagination returned a duplicate page:", path);
      return records;
    }
    records.push(...newRecords);

    const totalElements = Number(body.totalElements);
    if (Number.isFinite(totalElements) && records.length >= totalElements) {
      return records;
    }
    if (body.nextPage === null || body.nextPage === undefined || content.length === 0) {
      return records;
    }

    const nextPage = Number(body.nextPage);
    page = Number.isInteger(nextPage) && nextPage > page
      ? nextPage
      : page + 1;
  }
  console.warn("Monnify Bills catalog reached the supported page limit:", path);
  return records;
}

export function getMonnifyBillCategories(config: MonnifyConfig) {
  return fetchMonnifyPages<JsonRecord>(
    config,
    "/api/v1/vas/bills-payment/biller-categories",
  );
}

export function getMonnifyBillers(
  config: MonnifyConfig,
  categoryCode?: string,
) {
  return fetchMonnifyPages<JsonRecord>(
    config,
    "/api/v1/vas/bills-payment/billers",
  ).then((billers) => {
    if (!categoryCode) return billers;
    const category = categoryCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return billers.filter((biller) => {
      const categories = Array.isArray(biller.categories)
        ? biller.categories as JsonRecord[]
        : [];
      return categories.some((item) =>
        [item.code, item.name].some((value) =>
          typeof value === "string" &&
          value.toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith(category)
        )
      );
    });
  });
}

export function getMonnifyBillerProducts(
  config: MonnifyConfig,
  billerCode: string,
) {
  return fetchMonnifyPages<MonnifyBillProduct>(
    config,
    "/api/v1/vas/bills-payment/biller-products",
    { biller_code: billerCode },
  );
}

function normalizeCatalogValue(value: unknown): string {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function isMonnifyDataProduct(product: MonnifyBillProduct): boolean {
  const isDataCategory = (product.categories || []).some((category) =>
    normalizeCatalogValue(category.code || category.name).startsWith("DATA")
  );
  const productType = product.metadata?.productType;
  const isDataProductType = Boolean(
    productType &&
      typeof productType === "object" &&
      "name" in productType &&
      normalizeCatalogValue(productType.name) === "DATA",
  );
  return isDataCategory || isDataProductType;
}

export async function getMonnifyDataCatalog(
  config: MonnifyConfig,
  network: string,
): Promise<MonnifyDataCatalog> {
  const normalizedNetwork = normalizeCatalogValue(network);
  let directProducts: MonnifyBillProduct[] = [];
  try {
    directProducts = await getMonnifyBillerProducts(config, network);
  } catch (error) {
    if (!(error instanceof MonnifyBillsError) || error.httpStatus >= 500) {
      throw error;
    }
  }
  const directDataProducts = directProducts.filter(isMonnifyDataProduct);
  if (directDataProducts.length > 0) {
    const availableNetworks = new Set<string>();
    for (const product of directDataProducts) {
      for (const biller of product.biller || []) {
        const code = normalizeCatalogValue(biller.code || biller.name);
        if (code) availableNetworks.add(code);
      }
    }
    return {
      billerCode: network,
      products: directDataProducts,
      availableBillers: [],
      availableNetworks: [...availableNetworks],
      availableCategories: [],
      matchingBillers: [],
      availableProducts: directDataProducts.slice(0, 20).map((product) => ({
        billerCode: network,
        code: String(product.code || ""),
        name: String(product.name || ""),
        price: product.price == null ? null : Number(product.price),
        categories: (product.categories || []).map((category) =>
          String(category.code || category.name || "")
        ),
        billers: (product.biller || []).map((item) =>
          String(item.code || item.name || "")
        ),
      })),
    };
  }

  const [categories, billers] = await Promise.all([
    getMonnifyBillCategories(config),
    getMonnifyBillers(config),
  ]);
  const availableCategories = categories.map((category) =>
    String(category.code || category.name || "")
  );
  const availableBillers = billers
    .filter((biller) => {
      const billerCategories = Array.isArray(biller.categories)
        ? biller.categories as JsonRecord[]
        : [];
      return billerCategories.some((category) =>
        normalizeCatalogValue(category.code || category.name).startsWith("DATA")
      );
    })
    .map((biller) => ({
    code: String(biller.code || ""),
    name: String(biller.name || ""),
    categories: (Array.isArray(biller.categories) ? biller.categories : []).map(
      (category) => String(category.code || category.name || ""),
    ),
  }));
  const matchingBillers = billers
    .filter((biller) =>
      normalizeCatalogValue(biller.name).includes(normalizedNetwork) ||
      normalizeCatalogValue(biller.code).includes(normalizedNetwork)
    )
    .map((biller) => ({
      code: String(biller.code || ""),
      name: String(biller.name || ""),
      categories: (Array.isArray(biller.categories) ? biller.categories : []).map(
        (category) => String(category.code || category.name || ""),
      ),
    }));
  const dataBillers = billers.filter((biller) =>
    (Array.isArray(biller.categories) ? biller.categories : []).some((category) =>
      normalizeCatalogValue(category.code || category.name).startsWith("DATA")
    )
  );
  const availableNetworks = new Set<string>();
  const availableProducts: MonnifyDataCatalog["availableProducts"] = [];
  const candidateMap = new Map<string, JsonRecord>();
  for (const biller of [...matchingBillers, ...dataBillers]) {
    const code = String(biller.code || "").trim();
    if (code) candidateMap.set(code, biller);
  }
  const orderedBillers = [...candidateMap.values()].sort((left, right) => {
    const leftMatches = normalizeCatalogValue(left.name).includes(normalizedNetwork) ||
      normalizeCatalogValue(left.code).includes(normalizedNetwork);
    const rightMatches = normalizeCatalogValue(right.name).includes(normalizedNetwork) ||
      normalizeCatalogValue(right.code).includes(normalizedNetwork);
    return Number(rightMatches) - Number(leftMatches);
  });

  for (const biller of orderedBillers) {
    const billerCode = String(biller.code || "").trim();
    if (!billerCode) continue;

    const products = await getMonnifyBillerProducts(config, billerCode);
    for (const product of products) {
      availableProducts.push({
        billerCode,
        code: String(product.code || ""),
        name: String(product.name || ""),
        price: product.price == null ? null : Number(product.price),
        categories: (product.categories || []).map((category) =>
          String(category.code || category.name || "")
        ),
        billers: (product.biller || []).map((item) =>
          String(item.code || item.name || "")
        ),
      });
    }
    const dataProducts = products.filter(isMonnifyDataProduct);
    const networkProducts = dataProducts.filter((product) => {
      const productBillers = (product.biller || []).map((item) =>
        normalizeCatalogValue(item.code || item.name)
      );
      for (const productBiller of productBillers) {
        if (productBiller) availableNetworks.add(productBiller);
      }
      return productBillers.some((productBiller) =>
        productBiller.includes(normalizedNetwork)
      ) || normalizeCatalogValue(product.name).includes(normalizedNetwork);
    });
    if (networkProducts.length > 0) {
      return {
        billerCode,
        products: networkProducts,
        availableBillers,
        availableNetworks: [...availableNetworks],
        availableCategories,
        matchingBillers,
        availableProducts: availableProducts.slice(0, 20),
      };
    }

    const billerMatchesNetwork =
      normalizeCatalogValue(biller.name).includes(normalizedNetwork) ||
      normalizeCatalogValue(biller.code).includes(normalizedNetwork);
    if (billerMatchesNetwork && dataProducts.length > 0) {
      return {
        billerCode,
        products: dataProducts,
        availableBillers,
        availableNetworks: [...availableNetworks],
        availableCategories,
        matchingBillers,
        availableProducts: availableProducts.slice(0, 20),
      };
    }
  }

  return {
    billerCode: "",
    products: [],
    availableBillers,
    availableNetworks: [...availableNetworks],
    availableCategories,
    matchingBillers,
    availableProducts: availableProducts.slice(0, 20),
  };
}

export function validateMonnifyBillCustomer(
  config: MonnifyConfig,
  productCode: string,
  customerId: string,
) {
  return requestMonnifyBills<MonnifyBillValidation>(
    config,
    "/api/v1/vas/bills-payment/validate-customer",
    {
      method: "POST",
      body: { productCode, customerId },
    },
  );
}

export function vendMonnifyBill(
  config: MonnifyConfig,
  request: MonnifyBillVend,
) {
  return requestMonnifyBills<JsonRecord>(
    config,
    "/api/v1/vas/bills-payment/vend",
    {
      method: "POST",
      body: {
        ...request,
        ...(request.validationReference
          ? { validationReference: request.validationReference }
          : {}),
      },
    },
  );
}
