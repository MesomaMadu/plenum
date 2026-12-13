export type LoginStep = "google" | "callback" | "send" | "verify";

type PrivyLogin = Pick<
  import("@privy-io/js-sdk-core").default,
  "auth" | "getAccessToken"
>;

export async function requestEmailCode(sdk: PrivyLogin, email: string) {
  const result = await sdk.auth.email.sendCode(email);
  if (!result.success) throw Error("Code request failed");
}

export async function finishLogin(
  sdk: PrivyLogin,
  credentials:
    | { method: "google"; code: string; state: string }
    | { method: "email"; email: string; code: string },
) {
  if (credentials.method === "google") {
    // The SDK checks the state and uses the verifier saved in this tab.
    await sdk.auth.oauth.loginWithCode(
      credentials.code,
      credentials.state,
      "google",
    );
  } else {
    await sdk.auth.email.loginWithCode(credentials.email, credentials.code);
  }
  if (!(await sdk.getAccessToken()))
    throw Object.assign(Error("No session"), { code: "missing_session" });
}

// Use a bounded set of messages. Provider errors can contain identifiers or codes.
export function signInError(step: LoginStep, error: unknown) {
  const e = (error || {}) as { code?: string; name?: string; status?: number };
  const code = typeof e.code === "string" ? e.code.toLowerCase() : "";
  if (
    code === "storage_error" ||
    e.name === "SecurityError" ||
    e.name === "QuotaExceededError"
  )
    return "This browser couldn’t save your sign-in. Allow site data for Plenum and try again.";
  if (code === "pkce_state_code_mismatch")
    return "Google returned to a different or expired sign-in session. Start again in this tab or use email.";
  if (code === "missing_session")
    return "Privy didn’t return an active session. Allow site data and start again.";
  if (e.status === 429 || code.includes("rate_limit"))
    return "Too many attempts. Wait a minute before trying again.";
  if (
    code === "request_timeout" ||
    code === "client_request_timeout" ||
    code === "oauth_session_timeout" ||
    e.name === "TimeoutError" ||
    e.name === "AbortError"
  )
    return "Privy took too long to respond. Check your connection and try again.";
  if (
    code === "connection_failed" ||
    e.name === "TypeError" ||
    (e.status && e.status >= 500)
  )
    return "Plenum couldn’t reach Privy. Check your connection and reload this page.";
  if (
    code.includes("domain") ||
    code.includes("redirect") ||
    code === "invalid_origin"
  )
    return "Privy didn’t accept this site address. Check Plenum’s allowed domains in Privy.";
  if (
    step === "verify" &&
    (e.status === 400 ||
      e.status === 401 ||
      code.includes("invalid_code") ||
      code.includes("expired"))
  )
    return "That code was incorrect or expired. Use the newest email or request another code.";
  if (e.status === 403 || code.includes("allowlist"))
    return "Privy denied this request. Check the app’s access settings before trying again.";
  switch (step) {
    case "google":
      return "Google sign-in couldn’t start. Try again or continue with email.";
    case "callback":
      return "Privy couldn’t complete Google sign-in. Start again in this tab or use email.";
    case "send":
      return "Privy couldn’t send a code. Check the email address and try again.";
    case "verify":
      return "Privy couldn’t verify this code. Check your latest email and try again.";
  }
}
