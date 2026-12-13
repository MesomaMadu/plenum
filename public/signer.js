// One short-lived, non-exportable private key per role per run.
const algorithm = { name: "ECDSA", hash: "SHA-256" };
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const raw = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const encode = (s) => new TextEncoder().encode(s);
const roles = ["buyer", "trust_check", "policy_guard"];
let keys,
  role,
  used = false;
self.onmessage = async ({ data }) => {
  try {
    if (!keys) {
      role = data.role;
      keys = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign", "verify"],
      );
      self.postMessage(
        b64(await crypto.subtle.exportKey("raw", keys.publicKey)),
      );
      return;
    }
    if (used) throw Error("Repeated handoff");
    used = true;
    const { roster, proofs, text, policy } = data;
    const envelope = JSON.parse(text);
    const [
      protocol,
      to,
      ,
      version,
      ,
      ,
      supplier,
      cents,
      allowed,
      status,
      tier,
      history,
      prior = 0,
    ] = envelope;
    if (
      protocol !== "plenum/3/" + policy.network ||
      !Number.isSafeInteger(prior) ||
      prior < 0 ||
      to !== role ||
      version !== policy.version ||
      roles.indexOf(role) !== proofs.length ||
      JSON.stringify(history) !==
        JSON.stringify(proofs.map((x) => [x.key, x.signature]))
    )
      throw Error("Invalid routing");
    for (let i = 0; i < proofs.length; i++) {
      const prior = envelope.slice();
      prior[1] = roles[i];
      prior[11] = history.slice(0, i);
      if (roster[i] !== proofs[i].key) throw Error("Unrecognized peer");
      const key = await crypto.subtle.importKey(
        "raw",
        raw(roster[i]),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      if (
        !(await crypto.subtle.verify(
          algorithm,
          key,
          raw(proofs[i].signature),
          encode(JSON.stringify(prior)),
        ))
      )
        throw Error("Signature mismatch");
    }
    if (!Number.isSafeInteger(cents) || cents <= 0)
      throw Error("Invalid amount");
    if (role !== "buyer" && allowed !== policy.trusted.includes(supplier))
      throw Error("Supplier mismatch");
    if (role === "policy_guard") {
      const total = cents + prior;
      const level = total <= policy.auto ? 0 : total <= policy.manager ? 1 : 2;
      const outcome =
        !policy.enabled || !allowed || total > policy.limit
          ? "Blocked"
          : level
            ? "Pending"
            : "Auto-approved";
      if (level !== tier || outcome !== status)
        throw Error("Incorrect routing");
    }
    self.postMessage(
      b64(await crypto.subtle.sign(algorithm, keys.privateKey, encode(text))),
    );
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
