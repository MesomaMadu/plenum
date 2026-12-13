import { privyOwner, publicConfig } from "@/lib/privy";
import { boundedBody, sameOriginWrite } from "@/lib/guard";
import { photoLimit } from "@/lib/profile";
import { profileInput, profileStore, UsernameTaken } from "@/lib/profile-store";

export const dynamic = "force-dynamic";
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });

async function profile(req: Request) {
  const { appId } = publicConfig();
  const owner = await privyOwner(req, appId);
  if (appId && owner === undefined)
    return reply(
      {
        error:
          "Privy’s verification service is taking too long. Retry in a moment.",
        code: "verification_unavailable",
      },
      503,
    );
  if (!owner) return reply({ error: "Sign in to view your profile." }, 401);
  let changes;
  if (req.method === "POST") {
    if (!sameOriginWrite(req)) return reply({ error: "Access denied." }, 403);
    try {
      const body = await boundedBody(req, photoLimit + 4096);
      if (body === null) return reply({ error: "Photo is too large." }, 413);
      changes = profileInput.parse(JSON.parse(body));
    } catch {
      return reply({ error: "Check your username, biography and photo." }, 400);
    }
  }
  try {
    const profile = await profileStore(owner, changes);
    return reply({
      profile,
    });
  } catch (err) {
    if (err instanceof UsernameTaken)
      return reply({ error: "That username is taken. Try another one." }, 409);
    return reply(
      { error: "Profiles are unavailable right now. Please try again." },
      503,
    );
  }
}
export { profile as GET, profile as POST };
