import { store, hexDigest, mongoStorageEnabled } from "./db";
import { z } from "zod";
import {
  biographyLength,
  emptyProfile,
  photoLimit,
  usernameFormat,
  type Profile,
} from "./profile";

// Only accept fixed-size JPEG thumbnails produced by the photo editor.
// Check frame dimensions before letting a browser decode a stored image.
function thumbnail(value: string) {
  if (
    value.length > photoLimit ||
    !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]*={0,2}$/.test(value)
  )
    return false;
  let bytes: string;
  try {
    bytes = atob(value.slice(value.indexOf(",") + 1));
  } catch {
    return false;
  }
  if (!bytes.endsWith("\xff\xd9")) return false;
  const word = (i: number) =>
    bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1);
  let frame = false;
  for (let i = 2; i + 4 < bytes.length; ) {
    if (bytes.charCodeAt(i) !== 255) return false;
    const code = bytes.charCodeAt(i + 1),
      length = word(i + 2);
    if (length < 2 || i + 2 + length > bytes.length) return false;
    if (code === 0xda) return frame;
    if (code === 0xc0 || code === 0xc2) {
      if (frame || length < 11 || word(i + 5) !== 256 || word(i + 7) !== 256)
        return false;
      frame = true;
    }
    i += length + 2;
  }
  return false;
}
export const profileInput = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .refine((s) => !s || usernameFormat.test(s)),
    biography: z
      .string()
      .max(biographyLength)
      .refine(
        (s) =>
          !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(
            s,
          ),
      )
      .transform((s) => s.trim()),
    photo: z.string().refine(thumbnail).nullable(),
  })
  .strict();

export class UsernameTaken extends Error {}

// The Privy bearer token and linked accounts never leave the app for Supabase.
export async function profileStore(
  identity: string,
  profile?: Profile,
): Promise<Profile> {
  const owner = await hexDigest(identity);
  if (mongoStorageEnabled()) {
    const { getMongoStorage } = await import("./mongo-store");
    const mongo = await getMongoStorage();
    try {
      const result = profile ? await mongo.writeProfile(owner, profile) : await mongo.readProfile(owner);
      return result ? profileInput.parse(result) : emptyProfile;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000)
        throw new UsernameTaken();
      throw error;
    }
  }
  const response = await store(
    owner,
    "plenum_profiles?select=username,biography,photo" +
      (profile ? "&on_conflict=owner" : "&owner=eq." + owner),
    profile ? "POST" : "GET",
    profile
      ? { ...profile, username: profile.username || null, owner }
      : undefined,
    profile
      ? "resolution=merge-duplicates,return=representation"
      : "return=representation",
  );
  const data = (await response.json()) as { code?: string } | Profile[];
  if (!response.ok || !Array.isArray(data)) {
    if (
      response.status === 409 &&
      !Array.isArray(data) &&
      data.code === "23505"
    )
      throw new UsernameTaken();
    throw Error("Could not access profiles");
  }
  if (!profile && !data.length) return emptyProfile;
  if (data.length !== 1) throw Error("Unexpected profile count");
  return profileInput.parse({ ...data[0], username: data[0].username ?? "" });
}
