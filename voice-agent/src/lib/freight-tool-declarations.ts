export const freightToolDeclarations = [
  {
    name: "track_shipment",
    description:
      "Fetch a shipment's live status, location, and recent event timeline. Use only when a tracking number beginning with S- is available.",
    parameters: {
      type: "object",
      properties: {
        trackingNumber: {
          type: "string",
          description: "Warp tracking number beginning with S-.",
        },
      },
      required: ["trackingNumber"],
      additionalProperties: false,
    },
  },
  {
    name: "get_freight_quote",
    description:
      "MANDATORY for every freight rate or price request once all required fields are known. Rate-shop standard palletized LTL freight. Never state a price before this tool succeeds. Before calling, collect origin ZIP, destination ZIP, pallet count, and total weight in pounds. Pickup date is optional and defaults to the next business day. Use returned options for cheapest and fastest comparisons.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "object",
      properties: {
        pickupZip: {
          type: "string",
          description: "Five-digit pickup ZIP code.",
        },
        deliveryZip: {
          type: "string",
          description: "Five-digit delivery ZIP code.",
        },
        palletCount: {
          type: "integer",
          minimum: 1,
          description: "Number of standard 48 by 40 by 48 inch pallets.",
        },
        totalWeightLbs: {
          type: "number",
          exclusiveMinimum: 0,
          description: "Total shipment weight across all pallets in pounds.",
        },
        pickupDate: {
          type: "string",
          description:
            "Optional pickup date in YYYY-MM-DD format. Defaults to the next business day.",
        },
      },
      required: [
        "pickupZip",
        "deliveryZip",
        "palletCount",
        "totalWeightLbs",
      ],
      additionalProperties: false,
    },
  },
  {
    name: "get_invoice",
    description:
      "Fetch the real invoice total, payment status, and cost breakdown for a Warp order. Accepts a customer-facing P- order number or internal O- order ID.",
    parameters: {
      type: "object",
      properties: {
        orderReference: {
          type: "string",
          description: "Order reference beginning with P- or O-.",
        },
      },
      required: ["orderReference"],
      additionalProperties: false,
    },
  },
  {
    name: "get_documents",
    description:
      "Fetch BOL and POD document download links for a Warp order. Accepts a customer-facing P- order number or internal O- order ID.",
    parameters: {
      type: "object",
      properties: {
        orderReference: {
          type: "string",
          description: "Order reference beginning with P- or O-.",
        },
      },
      required: ["orderReference"],
      additionalProperties: false,
    },
  },
] as const;