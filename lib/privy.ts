import {
  createRemoteJWKSet,
  errors,
  jwtVerify,
  type JWTVerifyGetKey,
} from "jose";

// This module is server-only. Send only the two public identifiers to the client.
export function publicConfig() {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim() || "";
  const clientId = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID?.trim() || undefined;
  if ([appId, clientId].some((id) => id && !/^[a-zA-Z0-9_-]{8,96}$/.test(id)))
    throw Error("Invalid Privy public identifier");
  return { appId, clientId };
}
const keys = new Map<string, JWTVerifyGetKey>();
function discovery(appId: string) {
  if (!keys.has(appId))
    keys.set(
      appId,
      createRemoteJWKSet(
        new URL(
          "https://api.privy.io/v1/apps/" +
            encodeURIComponent(appId) +
            "/jwks.json",
        ),
        { timeoutDuration: 60_000 },
      ),
    );
  return keys.get(appId)!;
}
export async function privyOwner(
  req: Request,
  appId: string,
  resolve?: JWTVerifyGetKey,
) {
  const header = req.headers.get("authorization") || "";
  if (!appId || header.length > 8192 || !/^Bearer [\w.-]+$/.test(header))
    return null;
  // An unavailable key server is different from an invalid user token.
  // Keep a failed lookup out of the signed-out redirect path.
  let keyServiceUnavailable = false;
  const lookup = resolve || discovery(appId);
  const verifyKey: JWTVerifyGetKey = async (header, token) => {
    try {
      return await lookup(header, token);
    } catch (error) {
      if (
        !(error instanceof errors.JWKSNoMatchingKey) &&
        !(error instanceof errors.JWKSMultipleMatchingKeys) &&
        !(error instanceof errors.JOSENotSupported)
      ) {
        keyServiceUnavailable = true;
      }
      throw error;
    }
  };
  try {
    const { payload } = await jwtVerify(header.slice(7), verifyKey, {
      typ: "JWT",
      algorithms: ["ES256"],
      issuer: "privy.io",
      audience: appId,
      requiredClaims: ["sub", "sid", "exp", "iat"],
    });
    if (
      payload.aud !== appId ||
      typeof payload.sid !== "string" ||
      !payload.sid ||
      !payload.sub?.startsWith("did:privy:") ||
      typeof payload.iat !== "number" ||
      payload.iat > Date.now() / 1000 + 30 ||
      "linked_accounts" in payload
    )
      return null;
    return "privy:" + appId + ":" + payload.sub;
  } catch {
    return keyServiceUnavailable ? undefined : null;
  }
}
