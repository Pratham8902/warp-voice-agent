import { z } from "zod";

import {
  getDocuments,
  getFreightQuote,
  getInvoice,
  trackShipment,
} from "@/lib/warp";

export { freightToolDeclarations } from "@/lib/freight-tool-declarations";

export const freightToolNameSchema = z.enum([
  "track_shipment",
  "get_freight_quote",
  "get_invoice",
  "get_documents",
]);

const trackShipmentInputSchema = z.object({
  trackingNumber: z.string().trim().min(1).max(50),
});

const quoteInputSchema = z.object({
  pickupZip: z.string().trim().regex(/^\d{5}$/),
  deliveryZip: z.string().trim().regex(/^\d{5}$/),
  palletCount: z.coerce.number().int().min(1).max(100),
  totalWeightLbs: z.coerce.number().positive().max(100_000),
  pickupDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const orderInputSchema = z.object({
  orderReference: z.string().trim().min(1).max(50),
});

export type FreightToolName = z.infer<
  typeof freightToolNameSchema
>;

export type FreightToolExecution = {
  tool: FreightToolName;
  input: Record<string, unknown>;
  output: unknown;
  latencyMs: number;
};

function asRecord(input: unknown) {
  return input &&
    typeof input === "object" &&
    !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function acceptArgumentAliases(
  tool: FreightToolName,
  untrustedInput: unknown,
) {
  const input = asRecord(untrustedInput);

  switch (tool) {
    case "track_shipment":
      return {
        trackingNumber:
          input.trackingNumber ?? input.tracking_number,
      };

    case "get_freight_quote":
      return {
        pickupZip:
          input.pickupZip ??
          input.pickup_zip ??
          input.originZip ??
          input.origin_zip,
        deliveryZip:
          input.deliveryZip ??
          input.delivery_zip ??
          input.destinationZip ??
          input.destination_zip,
        palletCount:
          input.palletCount ??
          input.pallet_count ??
          input.quantity,
        totalWeightLbs:
          input.totalWeightLbs ??
          input.total_weight_lbs ??
          input.totalWeight ??
          input.total_weight,
        pickupDate:
          input.pickupDate ?? input.pickup_date,
      };

    case "get_invoice":
    case "get_documents":
      return {
        orderReference:
          input.orderReference ??
          input.order_reference ??
          input.orderNumber ??
          input.order_number ??
          input.orderId ??
          input.order_id,
      };
  }
}

export async function executeFreightTool(
  tool: FreightToolName,
  untrustedInput: unknown,
  signal?: AbortSignal,
): Promise<FreightToolExecution> {
  const startedAt = performance.now();
  let input: Record<string, unknown>;
  let output: unknown;

  const normalizedInput = acceptArgumentAliases(
    tool,
    untrustedInput,
  );

  switch (tool) {
    case "track_shipment": {
      const parsed =
        trackShipmentInputSchema.parse(normalizedInput);

      input = parsed;
      output = await trackShipment(
        parsed.trackingNumber,
        signal,
      );
      break;
    }

    case "get_freight_quote": {
      const parsed = quoteInputSchema.parse(normalizedInput);

      input = parsed;
      output = await getFreightQuote(parsed, signal);
      break;
    }

    case "get_invoice": {
      const parsed = orderInputSchema.parse(normalizedInput);

      input = parsed;
      output = await getInvoice(
        parsed.orderReference,
        signal,
      );
      break;
    }

    case "get_documents": {
      const parsed = orderInputSchema.parse(normalizedInput);

      input = parsed;
      output = await getDocuments(
        parsed.orderReference,
        signal,
      );
      break;
    }
  }

  return {
    tool,
    input,
    output,
    latencyMs: Math.round(
      performance.now() - startedAt,
    ),
  };
}