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

const eventsResponseSchema = z.object({
  data: z.array(
    z.object({
      message: z.string(),
      when: z.string(),
      eventName: z.string(),
    }),
  ),
});

const errorEnvelopeSchema = z.object({
  code: z.string(),
  message: z.string(),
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
      latestEvent: {
        message: string;
        when: string;
        eventName: string;
      } | null;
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

  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 500;
}

async function warpRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
): Promise<T> {
  const { baseUrl, apiKey } = getConfig();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          apikey: apiKey,
        },
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        const payload = errorEnvelopeSchema.safeParse(
          await response.json().catch(() => null),
        );

        if (
          attempt === 0 &&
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

      if (attempt === 0) {
        await wait(500);
        continue;
      }

      throw new WarpApiError(
        503,
        "warp_unavailable",
        "Warp is temporarily unavailable.",
      );
    }
  }

  throw new WarpApiError(
    503,
    "warp_unavailable",
    "Warp is temporarily unavailable.",
  );
}

export async function trackShipment(
  suppliedTrackingNumber: string,
): Promise<TrackingResult> {
  const trackingNumber = suppliedTrackingNumber.trim().toUpperCase();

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
  );

  const latestEvent =
    [...events.data].sort(
      (left, right) =>
        Date.parse(right.when) - Date.parse(left.when),
    )[0] ?? null;

  return {
    found: true,
    trackingNumber: tracking.trackingNumber,
    shipmentId: tracking.shipmentId,
    orderId: tracking.orderId,
    orderNumber: tracking.orderNumber,
    status: tracking.statusInfo.status,
    lastUpdated: tracking.statusInfo.lastUpdated,
    location: tracking.location,
    latestEvent,
  };
}