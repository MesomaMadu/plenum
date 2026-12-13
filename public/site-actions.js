export function registerActions(actions) {
  for (const [name, description] of [
    [
      "preview_policy",
      "Read the active testnet rules and evaluate the requested amount. Never submits.",
    ],
    [
      "check_supplier",
      "Look up a recipient address in the current trusted directory. Unknown suppliers are unverified.",
    ],
  ])
    actions.register({
      name,
      description,
      effect: "read",
      inputSchema: {
        type: "object",
        required: ["request"],
        properties: { request: { type: "string", maxLength: 1500 } },
        additionalProperties: false,
      },
      execute({ request }) {
        if (
          !globalThis.plenumRead ||
          typeof request !== "string" ||
          request.length > 1500
        )
          return {
            ok: false,
            reason: "Open the Plenum workspace to use this capability.",
          };
        return globalThis.plenumRead(name, request);
      },
    });
}
