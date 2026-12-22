import { z } from "zod";

// These schemas define the entire client write surface. Neither outcomes nor
// reviewer identities, server timestamps or persisted proofs are assignable.
const integer = z.number().int().nonnegative().safe();
const amount = integer.max(9999999999);
const text = z
  .string()
  .refine(
    (s) =>
      !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(
        s,
      ),
  );
const draft = z
  .object({
    item: z
      .string()
      .min(1)
      .max(90)
      .pipe(text)
      .refine((s) => s.trim() === s && !/[\n\t]/.test(s)),
    project: z.string().min(1).max(60),
    vendor: z.string().min(1).max(60),
    cents: amount.positive(),
  })
  .strict();
const key = z
  .string()
  .length(88)
  .regex(/^B[A-Za-z0-9+/]{86}=$/);
const proof = z
  .object({
    key,
    signature: z
      .string()
      .length(88)
      .regex(/^[A-Za-z0-9+/]{86}==$/),
  })
  .strict();
const prepare = z
  .object({
    kind: z.literal("prepare"),
    version: integer,
    draft,
    roster: z.array(key).length(3),
  })
  .strict();
const create = z
  .object({
    kind: z.literal("create"),
    version: integer,
    draft,
    nonce: z.string().uuid(),
    proofs: z.array(proof).length(3),
  })
  .strict();
const decide = z
  .object({
    kind: z.literal("decide"),
    id: integer,
    approve: z.boolean(),
    note: z.string().max(300).pipe(text),
  })
  .strict();
const policy = z
  .object({
    kind: z.literal("policy"),
    policy: z
      .object({
        network: z.enum(["base", "ethereum", "solana"]),
        auto: amount,
        manager: amount,
        limit: amount,
        enabled: z.boolean(),
        reviewer: z.string().regex(/^[0-9a-f]{64}$/).optional(),
        trusted: z.array(z.string().max(60)).max(20),
        version: integer,
        time: integer,
      })
      .strict(),
  })
  .strict();
const grant = z
  .object({
    kind: z.literal("grant"),
    name: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .pipe(text)
      .refine((s) => !/[\n\t]/.test(s)),
    project: z.string().min(1).max(60),
    cap: amount.positive(),
  })
  .strict();
const emergency = z
  .object({ kind: z.literal("emergency"), stop: z.boolean() })
  .strict();
const revoke = z
  .object({ kind: z.literal("revoke"), id: z.string().uuid() })
  .strict();
export const permissionRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), draft }).strict(),
  z
    .object({
      action: z.literal("verify"),
      passport: z
        .object({
          issuer: key,
          subject: z.string().max(110),
          role: z.enum(["buyer", "trust_check", "policy_guard"]),
          scope: z.string().max(30),
          key,
          proof: proof.shape.signature,
          signature: proof.shape.signature,
          request: integer,
          nonce: z.string().uuid(),
          project: z.string().max(60),
          policy: integer,
          epoch: integer,
          issued: integer,
          expires: integer,
        })
        .strict(),
    })
    .strict(),
]);
const intent = { id: integer, mode: z.enum(["anchor", "payment"]) };
const tx = z.string().min(60).max(90);
export const settlementCommands = [
  z
    .object({
      kind: z.literal("reserve"),
      ...intent,
      sender: z.string().max(60),
      automatic: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal("submitted"), ...intent, tx }).strict(),
  z.object({ kind: z.literal("confirm"), ...intent, tx }).strict(),
  z.object({ kind: z.literal("cancel"), ...intent }).strict(),
  z
    .object({
      kind: z.literal("stopWatch"),
      id: integer,
      mode: z.literal("payment"),
    })
    .strict(),
  z
    .object({
      kind: z.literal("reviewPayment"),
      id: integer,
      mode: z.literal("payment"),
      note: z.string().trim().min(1).max(300),
    })
    .strict(),
] as const;
export const envelope = z
  .object({
    revision: integer,
    command: z.discriminatedUnion("kind", [
      ...settlementCommands,
      prepare,
      create,
      decide,
      policy,
      grant,
      emergency,
      revoke,
    ]),
  })
  .strict();

export function issueChallenge(
  input: z.infer<typeof prepare>,
  revision: number,
  now: number,
) {
  if (new Set(input.roster).size !== 3) throw Error("Invalid signer roster");
  const nonce = crypto.randomUUID();
  return {
    nonce,
    record: JSON.stringify({
      nonce,
      revision,
      expires: now + 90000,
      version: input.version,
      draft: input.draft,
      roster: input.roster,
    }),
  };
}
export function matchesChallenge(
  record: string | null,
  command: z.infer<typeof create>,
  revision: number,
  now: number,
) {
  if (!record) return false;
  const expected = JSON.parse(record);
  return (
    expected.nonce === command.nonce &&
    expected.revision === revision &&
    expected.version === command.version &&
    expected.expires > now &&
    JSON.stringify(expected.draft) === JSON.stringify(command.draft) &&
    JSON.stringify(expected.roster) ===
      JSON.stringify(command.proofs.map((p) => p.key))
  );
}

export function sameOriginWrite(req: Request) {
  const site = req.headers.get("sec-fetch-site"),
    origin = req.headers.get("origin");
  // The private preview is forwarded from its public loopback port.
  const expected = new URL(req.url);
  const local =
    (process.env.NODE_ENV !== "production" ||
      process.env.PLENUM_LOOPBACK_PREVIEW === "1") &&
    ["localhost", "127.0.0.1"].includes(expected.hostname) &&
    (origin === "http://127.0.0.1:4173" ||
      origin === "http://localhost:3000" ||
      origin === "http://127.0.0.1:3000");
  return (
    (!site || site === "same-origin") &&
    (!origin || origin === expected.origin || local) &&
    req.headers.get("x-plenum") === "workspace" &&
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ===
      "application/json"
  );
}
export async function boundedBody(req: Request, limit = 8192) {
  if (!req.body || Number(req.headers.get("content-length")) > limit)
    return null;
  const reader = req.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0,
    raw = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return raw + decoder.decode();
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      return null;
    }
    raw += decoder.decode(value, { stream: true });
  }
}
