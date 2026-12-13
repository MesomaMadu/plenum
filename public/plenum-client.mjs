// Server-to-server SDK. Keep the 24-hour app key on your backend.
export function plenum(origin, token) {
  const url = new URL("/api/permissions", origin);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    )
  )
    throw Error("HTTPS required");
  async function call(body) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw Error("Plenum refused permission (" + response.status + ")");
    return response.json();
  }
  return {
    preview: (draft) => call({ action: "preview", draft }),
    verify: (passport) => call({ action: "verify", passport }),
  };
}
