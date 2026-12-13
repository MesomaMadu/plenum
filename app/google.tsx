"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Dashboard from "./dashboard";
import { ArrowLeft, Mail } from "lucide-react";
import {
  signInError,
  finishLogin,
  requestEmailCode,
  type LoginStep,
} from "@/lib/sign-in";
import { visibleAccounts } from "@/lib/profile";
import { GoogleIcon } from "./google-icon";
type Config = { appId: string; clientId?: string };
type SDK = import("@privy-io/js-sdk-core").default;
let pending: Promise<SDK> | undefined;
function getPrivy(config: Config) {
  if (!pending)
    pending = import("@privy-io/js-sdk-core")
      .then(async ({ default: Privy }) => {
        const prefix = "plenum:" + config.appId + ":";
        const storage = {
          get(key: string) {
            return JSON.parse(sessionStorage.getItem(prefix + key) ?? "null");
          },
          put(key: string, value: unknown) {
            if (value === undefined) sessionStorage.removeItem(prefix + key);
            else sessionStorage.setItem(prefix + key, JSON.stringify(value));
          },
          del(key: string) {
            sessionStorage.removeItem(prefix + key);
          },
          getKeys() {
            return Object.keys(sessionStorage)
              .filter((k) => k.startsWith(prefix))
              .map((k) => k.slice(prefix.length));
          },
        };
        const sdk = new Privy({
          ...config,
          storage,
          sessions: { cookieWriteBehavior: "never" },
        });
        await sdk.initialize();
        return sdk;
      })
      .catch((err) => {
        pending = undefined;
        throw err;
      });
  return pending;
}
export function PrivyLogin({
  config,
  emailOnly,
}: {
  config: Config;
  emailOnly: boolean;
}) {
  const [step, setStep] = useState<LoginStep | null>(null);
  const [panel, setPanel] = useState<"methods" | "email" | "code">(
    emailOnly && config.appId ? "email" : "methods",
  );
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [sentTo, setSentTo] = useState("");
  const waiting = resendIn > 0 && sentTo === email.trim().toLowerCase();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!step) return;
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [step]);
  const started = useRef(false);
  const submitting = useRef(false);
  const busy = step !== null;
  // Warm the SDK while the visitor chooses a method. Failed initialization can be retried.
  useEffect(() => {
    if (config.appId) void getPrivy(config).catch(() => {});
  }, [config]);
  useEffect(() => {
    if (!resendIn) return;
    const timer = setTimeout(
      () => setResendIn((n) => Math.max(0, n - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [resendIn]);
  const run = useCallback(
    async (which: LoginStep, action: (sdk: SDK) => Promise<void>) => {
      if (submitting.current || !config.appId) return;
      submitting.current = true;
      setSlow(false);
      setStep(which);
      setError("");
      try {
        const sdk = await getPrivy(config);
        await action(sdk);
        if (which !== "send") return;
      } catch (err) {
        setError(signInError(which, err));
      }
      setStep(null);
      submitting.current = false;
    },
    [config],
  );
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        submitting.current = false;
        setStep(null);
      }
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  useEffect(() => {
    if (started.current || !config.appId) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    const isReturn = [...params.keys()].some((k) =>
      k.startsWith("privy_oauth_"),
    );
    if (!isReturn && params.get("reason") !== "session") return;
    history.replaceState(history.state, "", "/sign-in");
    void Promise.resolve().then(() => {
      if (!isReturn) {
        setError(
          "Your Plenum session is no longer valid. Sign in again to open your workspace.",
        );
        return;
      }
      const code = params.get("privy_oauth_code"),
        state = params.get("privy_oauth_state");
      if (!code || !state || params.has("privy_oauth_error")) {
        setError(
          "Google sign-in was cancelled or expired. Start again or use email.",
        );
        return;
      }
      void run("callback", async (sdk) => {
        await finishLogin(sdk, { method: "google", code, state });
        location.replace("/workspace");
      });
    });
  }, [config.appId, run]);
  function start() {
    void run("google", async (sdk) => {
      const { url } = await sdk.auth.oauth.generateURL(
        "google",
        location.origin + "/sign-in",
      );
      if (new URL(url).protocol !== "https:") throw Error();
      location.assign(url);
    });
  }
  function send() {
    if (waiting || !email.trim()) return;
    void run("send", async (sdk) => {
      await requestEmailCode(sdk, email.trim());
      setSentTo(email.trim().toLowerCase());
      setCode("");
      setResendIn(30);
      setPanel("code");
    });
  }
  function verify() {
    if (!/^\d{6}$/.test(code)) return;
    void run("verify", async (sdk) => {
      await finishLogin(sdk, { method: "email", email: email.trim(), code });
      location.replace("/workspace");
    });
  }
  function switchTo(next: "methods" | "email") {
    setError("");
    setCode("");
    setPanel(next);
  }
  return (
    <>
      <p role="status">
        {panel === "methods" ? (
          config.appId ? (
            "Use Google or get a code by email."
          ) : (
            "Sign-in is waiting for a Privy App ID."
          )
        ) : panel === "email" ? (
          "Enter your email to get a six-digit sign-in code."
        ) : (
          <>
            Enter the code Privy sent to <b>{email.trim()}</b>.
          </>
        )}
      </p>
      <div className="google-login" aria-busy={busy}>
        {config.appId &&
          (panel === "methods" ? (
            <>
              <button
                disabled={busy}
                className="continue-p google-primary"
                onClick={start}
              >
                <GoogleIcon />
                {step === "callback"
                  ? "Verifying Google sign-in…"
                  : step === "google"
                    ? "Connecting…"
                    : "Continue with Google"}
              </button>
              <button
                type="button"
                disabled={busy}
                className="alt-p email-switch"
                onClick={() => switchTo("email")}
              >
                <Mail size={19} />
                Continue with email
              </button>
            </>
          ) : (
            <form
              className="privy-email"
              method="post"
              onSubmit={(event) => {
                event.preventDefault();
                if (panel === "email") send();
                else verify();
              }}
            >
              {panel === "email" ? (
                <>
                  <label htmlFor="sign-in-email">Email address</label>
                  <input
                    id="sign-in-email"
                    type="email"
                    required
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={254}
                    placeholder="you@example.com"
                    disabled={busy}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setError("");
                    }}
                  />
                  <button
                    className="continue-p"
                    type="submit"
                    disabled={busy || waiting}
                  >
                    {step === "send"
                      ? "Sending…"
                      : waiting
                        ? "Send code in " + resendIn + "s"
                        : "Send sign-in code"}
                  </button>
                  {!emailOnly && (
                    <button
                      className="link login-back"
                      type="button"
                      disabled={busy}
                      onClick={() => switchTo("methods")}
                    >
                      <ArrowLeft size={15} />
                      Back to sign-in options
                    </button>
                  )}
                </>
              ) : (
                <>
                  <label htmlFor="sign-in-code">6-digit code</label>
                  <input
                    id="sign-in-code"
                    type="text"
                    required
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="000000"
                    disabled={busy}
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.replace(/\D/g, ""));
                      setError("");
                    }}
                  />
                  <button
                    type="submit"
                    className="continue-p"
                    disabled={busy || code.length !== 6}
                  >
                    {step === "verify" ? "Verifying…" : "Verify and sign in"}
                  </button>
                  <div className="row">
                    <button
                      className="link"
                      type="button"
                      disabled={busy}
                      onClick={() => switchTo("email")}
                    >
                      Change email
                    </button>
                    <button
                      className="link"
                      type="button"
                      disabled={busy || waiting}
                      onClick={send}
                    >
                      {step === "send"
                        ? "Sending…"
                        : resendIn
                          ? "Resend in " + resendIn + "s"
                          : "Resend code"}
                    </button>
                  </div>
                </>
              )}
            </form>
          ))}
        {busy && slow && (
          <p role="status">
            Still connecting. Keep this tab open while Privy responds.
          </p>
        )}
        {error && (
          <p role="alert" className="login-error">
            {error}
          </p>
        )}
      </div>
    </>
  );
}
export function AuthDashboard({ config }: { config: Config }) {
  // A history restoration can otherwise show an old profile after sign-out.
  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  const [session] = useState(() => {
    let refreshing: Promise<string> | undefined;
    async function access() {
      const token = await (await getPrivy(config)).getAccessToken();
      if (!token) {
        location.replace("/sign-in");
        throw Error("Sign in again.");
      }
      return token;
    }
    return {
      token() {
        refreshing ??= access().finally(() => {
          refreshing = undefined;
        });
        return refreshing;
      },
      async accounts() {
        const { user } = await (await getPrivy(config)).user.refreshUser();
        return visibleAccounts(user.linked_accounts);
      },
      async logout() {
        try {
          await (await getPrivy(config)).auth.logout();
        } finally {
          for (const key of Object.keys(sessionStorage))
            if (key.startsWith("plenum:" + config.appId + ":"))
              sessionStorage.removeItem(key);
          location.replace("/sign-in");
        }
      },
    };
  });
  return <Dashboard session={session} />;
}
