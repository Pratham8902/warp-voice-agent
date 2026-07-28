import { z } from "zod";

const trackingSuccessSchema = z.object({
  trackingNumber: z.string(),
  orderId: z.string(),
  orderNumber: z.string(),
  shipmentId: z.string(),
  shipmentNumber: z.string(),
  statusInfo: z.object({
    status: z.string(),
    lastUpdated: z.string(),
  }),
  location: z
    .object({
      city: z.string(),
      state: z.string(),
      lat: z.number(),
      lng: z.number(),
    })
    .nullable(),
});

const trackingNotFoundSchema = z.object({
  trackingNumber: z.string(),
  error: z.literal("not_found"),
});

const trackingResponseSchema = z.array(
  z.union([trackingSuccessSchema, trackingNotFoundSchema]),
);

const eventSchema = z.object({
  message: z.string(),
  when: z.string(),
  eventName: z.string(),
});

const eventsResponseSchema = z.object({
  data: z.array(eventSchema),
});

const shipmentSchema = z.object({
  shipmentId: z.string(),
  shipmentNumber: z.string(),
  orderId: z.string(),
  orderNumber: z.string(),
  createDate: z.string(),
  shipmentType: z.string(),
  trackingNumber: z.string(),
  status: z.string(),
  pickup: z.object({
    city: z.string(),
    state: z.string(),
    zipcode: z.string(),
  }),
  delivery: z.object({
    city: z.string(),
    state: z.string(),
    zipcode: z.string(),
  }),
});

const shipmentsResponseSchema = z.object({
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
  data: z.array(shipmentSchema),
});

const invoiceSchema = z.object({
  orderId: z.string(),
  orderNumber: z.string(),
  status: z.string(),
  transitCost: z.number(),
  volumeDiscount: z.number(),
  fuelCost: z.number(),
  serviceOptions: z.array(
    z.object({
      name: z.string(),
      amount: z.number(),
    }),
  ),
  grandTotal: z.number(),
});

const documentsSchema = z.object({
  orderId: z.string(),
  orderNumber: z.string(),
  data: z.array(
    z.object({
      type: z.string(),
      shipmentId: z.string(),
      shipmentNumber: z.string(),
      url: z.string().url(),
    }),
  ),
});

const freightQuoteSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  options: z.array(
    z.object({
      id: z.string(),
      carrierCode: z.string(),
      carrierName: z.string(),
      transitTime: z.number(),
      rate: z.number(),
      serviceLevel: z.string().optional(),
      shipmentType: z.string(),
    }),
  ),
});

const errorEnvelopeSchema = z.object({
  code: z.string(),
  message: z.string(),
});

const quoteInputSchema = z.object({
  pickupZip: z.string().regex(/^\d{5}$/),
  deliveryZip: z.string().regex(/^\d{5}$/),
  palletCount: z.number().int().min(1).max(100),
  totalWeightLbs: z.number().positive().max(100_000),
  pickupDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export class WarpApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "WarpApiError";
  }
}

export type ShipmentEvent = z.infer<typeof eventSchema>;

export type TrackingResult =
  | {
      found: false;
      trackingNumber: string;
    }
  | {
      found: true;
      trackingNumber: string;
      shipmentId: string;
      orderId: string;
      orderNumber: string;
      status: string;
      lastUpdated: string;
      location: {
        city: string;
        state: string;
        lat: number;
        lng: number;
      } | null;
      latestEvent: ShipmentEvent | null;
      recentEvents: ShipmentEvent[];
    };

export type QuoteInput = z.infer<typeof quoteInputSchema>;

type QuoteOption = {
  id: string;
  carrierCode: string;
  carrierName: string;
  rateUsd: number;
  transitDays: number | null;
  serviceLevel: string | null;
};

export type QuoteResult =
  | {
      found: false;
      pickupZip: string;
      deliveryZip: string;
      pickupDate: string;
    }
  | {
      found: true;
      requestId: string;
      pickupZip: string;
      deliveryZip: string;
      pickupDate: string;
      palletCount: number;
      totalWeightLbs: number;
      assumptions: {
        palletDimensionsInches: {
          length: number;
          width: number;
          height: number;
        };
      };
      cheapestOption: QuoteOption;
      fastestOption: QuoteOption | null;
      options: QuoteOption[];
    };

export type InvoiceResult =
  | {
      found: false;
      orderReference: string;
    }
  | {
      found: true;
      orderId: string;
      orderNumber: string;
      status: string;
      transitCost: number;
      volumeDiscount: number;
      fuelCost: number;
      serviceOptions: Array<{
        name: string;
        amount: number;
      }>;
      grandTotal: number;
    };

export type DocumentsResult =
  | {
      found: false;
      orderReference: string;
    }
  | {
      found: true;
      orderId: string;
      orderNumber: string;
      documents: Array<{
        type: string;
        shipmentId: string;
        shipmentNumber: string;
        url: string;
      }>;
    };

type RequestOptions = {
  timeoutMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
};

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function getConfig() {
  const baseUrl = process.env.WARP_API_BASE_URL;

  if (!baseUrl) {
    throw new WarpApiError(
      500,
      "missing_configuration",
      "WARP_API_BASE_URL is not configured.",
    );
  }

  return {
    baseUrl: baseUrl.replace(/\/$/, ""),
    apiKey: process.env.WARP_API_KEY ?? "mock",
  };
}

function retryDelay(response: Response): number {
  const retryAfter = response.headers.get("Retry-After");
  const seconds = Number(retryAfter);

  return Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : 500;
}

function requestSignal(
  timeoutMs: number,
  suppliedSignal?: AbortSignal,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);

  return suppliedSignal
    ? AbortSignal.any([suppliedSignal, timeoutSignal])
    : timeoutSignal;
}

async function warpRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
  options: RequestOptions = {},
): Promise<T> {
  const { baseUrl, apiKey } = getConfig();
  const {
    timeoutMs = 5_000,
    maxAttempts = 2,
    signal: suppliedSignal,
  } = options;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
          ...init.headers,
        },
        signal: requestSignal(timeoutMs, suppliedSignal),
      });

      if (!response.ok) {
        const payload = errorEnvelopeSchema.safeParse(
          await response.json().catch(() => null),
        );

        if (
          attempt + 1 < maxAttempts &&
          (response.status === 429 || response.status === 503)
        ) {
          await wait(retryDelay(response));
          continue;
        }

        throw new WarpApiError(
          response.status,
          payload.success ? payload.data.code : "warp_api_error",
          payload.success
            ? payload.data.message
            : `Warp returned HTTP ${response.status}.`,
        );
      }

      const payload: unknown = await response.json();
      const parsed = schema.safeParse(payload);

      if (!parsed.success) {
        throw new WarpApiError(
          502,
          "invalid_upstream_response",
          "Warp returned an unexpected response.",
        );
      }

      return parsed.data;
    } catch (error) {
      if (error instanceof WarpApiError) {
        throw error;
      }

      if (suppliedSignal?.aborted) {
        throw new WarpApiError(
          499,
          "request_canceled",
          "The request was canceled.",
        );
      }

      if (attempt + 1 < maxAttempts) {
        await wait(500);
        continue;
      }

      const timedOut =
        error instanceof DOMException && error.name === "TimeoutError";

      throw new WarpApiError(
        503,
        timedOut ? "warp_timeout" : "warp_unavailable",
        timedOut
          ? "Warp took too long to respond."
          : "Warp is temporarily unavailable.",
      );
    }
  }

  throw new WarpApiError(
    503,
    "warp_unavailable",
    "Warp is temporarily unavailable.",
  );
}

function normalizeReference(value: string) {
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  const orderWithoutDash = normalized.match(/^([OP])(\d+)$/);
  if (orderWithoutDash) {
    return `${orderWithoutDash[1]}-${orderWithoutDash[2]}`;
  }

  const trackingWithoutDashes = normalized.match(
    /^S(\d+)([A-Z]+)?$/,
  );
  if (trackingWithoutDashes) {
    return `S-${trackingWithoutDashes[1]}${
      trackingWithoutDashes[2]
        ? `-${trackingWithoutDashes[2]}`
        : ""
    }`;
  }

  const trackingMissingSuffixDash = normalized.match(
    /^S-(\d+)([A-Z]+)$/,
  );
  if (trackingMissingSuffixDash) {
    return `S-${trackingMissingSuffixDash[1]}-${trackingMissingSuffixDash[2]}`;
  }

  return normalized;
}

function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function nextBusinessDay(now = new Date()) {
  const date = new Date(now);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + 1);

  while (date.getDay() === 0 || date.getDay() === 6) {
    date.setDate(date.getDate() + 1);
  }

  return date.toISOString().slice(0, 10);
}

async function resolveOrderReference(
  suppliedOrderReference: string,
  signal?: AbortSignal,
) {
  const orderReference = normalizeReference(suppliedOrderReference);

  if (!/^[OP]-[A-Z0-9-]+$/.test(orderReference)) {
    throw new WarpApiError(
      400,
      "invalid_order_reference",
      "Please provide an order reference beginning with P- or O-.",
    );
  }

  if (orderReference.startsWith("O-")) {
    return orderReference;
  }

  const shipments = await warpRequest(
    "/freights/shipments?page=1&pageSize=100",
    shipmentsResponseSchema,
    {},
    { signal },
  );

  return (
    shipments.data.find(
      (shipment) =>
        shipment.orderNumber.toUpperCase() === orderReference,
    )?.orderId ?? null
  );
}

export async function trackShipment(
  suppliedTrackingNumber: string,
  signal?: AbortSignal,
): Promise<TrackingResult> {
  const trackingNumber = normalizeReference(suppliedTrackingNumber);

  if (!/^S-[A-Z0-9-]+$/.test(trackingNumber)) {
    throw new WarpApiError(
      400,
      "invalid_tracking_number",
      "Please provide a tracking number beginning with S-.",
    );
  }

  const trackingEntries = await warpRequest(
    "/freights/tracking",
    trackingResponseSchema,
    {
      method: "POST",
      body: JSON.stringify({ trackingNumbers: [trackingNumber] }),
    },
    { signal },
  );

  const tracking = trackingEntries[0];

  if (!tracking || "error" in tracking) {
    return {
      found: false,
      trackingNumber,
    };
  }

  const events = await warpRequest(
    `/freights/events/${encodeURIComponent(tracking.shipmentId)}`,
    eventsResponseSchema,
    {},
    { signal },
  );

  const sortedEvents = [...events.data].sort(
    (left, right) =>
      Date.parse(right.when) - Date.parse(left.when),
  );

  return {
    found: true,
    trackingNumber: tracking.trackingNumber,
    shipmentId: tracking.shipmentId,
    orderId: tracking.orderId,
    orderNumber: tracking.orderNumber,
    status: tracking.statusInfo.status,
    lastUpdated: tracking.statusInfo.lastUpdated,
    location: tracking.location,
    latestEvent: sortedEvents[0] ?? null,
    recentEvents: sortedEvents.slice(0, 3),
  };
}

export async function getFreightQuote(
  suppliedInput: QuoteInput,
  signal?: AbortSignal,
): Promise<QuoteResult> {
  const input = quoteInputSchema.parse(suppliedInput);
  const pickupDate = input.pickupDate ?? nextBusinessDay();

  const quote = await warpRequest(
    "/freights/freight-quote",
    freightQuoteSchema,
    {
      method: "POST",
      body: JSON.stringify({
        pickupDate,
        pickupInfo: {
          zipcode: input.pickupZip,
        },
        deliveryInfo: {
          zipcode: input.deliveryZip,
        },
        listItems: [
          {
            name: "Standard palletized freight",
            height: 48,
            length: 48,
            width: 40,
            sizeUnit: "IN",
            totalWeight: input.totalWeightLbs,
            weightUnit: "lbs",
            quantity: input.palletCount,
            stackable: false,
          },
        ],
        shipmentType: "LTL",
      }),
    },
    {
      timeoutMs: 20_000,
      // A failed quote has already taken 4-16 seconds. Return a spoken
      // recovery instead of silently making the caller wait for a second try.
      maxAttempts: 1,
      signal,
    },
  );

  const options = quote.options
    .filter((option) => Number.isFinite(option.rate) && option.rate > 0)
    .map((option) => ({
      id: option.id,
      carrierCode: option.carrierCode,
      carrierName: option.carrierName,
      rateUsd: roundCurrency(option.rate),
      transitDays:
        option.transitTime > 0
          ? Math.round((option.transitTime / 86_400) * 10) / 10
          : null,
      serviceLevel: option.serviceLevel ?? null,
    }))
    .sort((left, right) => left.rateUsd - right.rateUsd);

  if (options.length === 0) {
    return {
      found: false,
      pickupZip: input.pickupZip,
      deliveryZip: input.deliveryZip,
      pickupDate,
    };
  }

  const cheapestOption = options[0];
  const fastestOption =
    [...options]
      .filter(
        (
          option,
        ): option is QuoteOption & { transitDays: number } =>
          option.transitDays !== null,
      )
      .sort(
        (left, right) =>
          left.transitDays - right.transitDays ||
          left.rateUsd - right.rateUsd,
      )[0] ?? null;

  return {
    found: true,
    requestId: quote.requestId,
    pickupZip: input.pickupZip,
    deliveryZip: input.deliveryZip,
    pickupDate,
    palletCount: input.palletCount,
    totalWeightLbs: input.totalWeightLbs,
    assumptions: {
      palletDimensionsInches: {
        length: 48,
        width: 40,
        height: 48,
      },
    },
    cheapestOption,
    fastestOption,
    options,
  };
}

export async function getInvoice(
  suppliedOrderReference: string,
  signal?: AbortSignal,
): Promise<InvoiceResult> {
  const orderReference = normalizeReference(suppliedOrderReference);
  const orderId = await resolveOrderReference(orderReference, signal);

  if (!orderId) {
    return {
      found: false,
      orderReference,
    };
  }

  try {
    const invoice = await warpRequest(
      `/freights/invoices/${encodeURIComponent(orderId)}`,
      invoiceSchema,
      {},
      { signal },
    );

    return {
      found: true,
      ...invoice,
      transitCost: roundCurrency(invoice.transitCost),
      volumeDiscount: roundCurrency(invoice.volumeDiscount),
      fuelCost: roundCurrency(invoice.fuelCost),
      serviceOptions: invoice.serviceOptions.map((option) => ({
        ...option,
        amount: roundCurrency(option.amount),
      })),
      grandTotal: roundCurrency(invoice.grandTotal),
    };
  } catch (error) {
    if (error instanceof WarpApiError && error.status === 404) {
      return {
        found: false,
        orderReference,
      };
    }

    throw error;
  }
}

export async function getDocuments(
  suppliedOrderReference: string,
  signal?: AbortSignal,
): Promise<DocumentsResult> {
  const orderReference = normalizeReference(suppliedOrderReference);
  const orderId = await resolveOrderReference(orderReference, signal);

  if (!orderId) {
    return {
      found: false,
      orderReference,
    };
  }

  try {
    const result = await warpRequest(
      `/freights/documents/${encodeURIComponent(orderId)}`,
      documentsSchema,
      {},
      { signal },
    );

    return {
      found: true,
      orderId: result.orderId,
      orderNumber: result.orderNumber,
      documents: result.data,
    };
  } catch (error) {
    if (error instanceof WarpApiError && error.status === 404) {
      return {
        found: false,
        orderReference,
      };
    }

    throw error;
  }
}