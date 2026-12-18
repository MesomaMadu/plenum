export type Profile = {
  username: string;
  biography: string;
  photo: string | null;
};
export const emptyProfile: Profile = {
  username: "",
  biography: "",
  photo: null,
};
export const usernameFormat = /^[a-z0-9_]{3,24}$/;
export const biographyLength = 200;
export const photoLimit = 100_000;

export type Account = {
  provider: string;
  detail: string;
};
// Never derive identity from UI labels or a shortened wallet address.
export function avatarInitials(
  username?: string,
  accounts?: Account[] | null,
): string {
  if (username) return username.slice(0, 2).toUpperCase();
  const email = accounts?.find(({ detail }) =>
    /^[^\s@]+@[^\s@]+$/.test(detail),
  )?.detail;
  if (!email) return "?";
  const local = email.split("@")[0].split("+")[0];
  const words = local.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1
    ? words.slice(0, 2).map((word) => Array.from(word)[0]).join("")
    : Array.from(words[0]).slice(0, 2).join("")
  ).toUpperCase();
}
type Link = {
  type: string;
  email?: string | null;
  username?: string | null;
  address?: string;
  number?: string;
  name?: string | null;
};
export function visibleAccounts(links: Link[]): Account[] {
  const accounts: Account[] = [];
  for (const link of links) {
    if (link.type === "authorization_key") continue;
    const provider = link.type
      .replace(/_oauth$/, "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (s) => s.toUpperCase())
      .replace("Github", "GitHub");
    const isWallet = link.type === "wallet" || link.type === "smart_wallet";
    const address = link.address || "";
    const detail =
      isWallet && address.length > 16
        ? address.slice(0, 6) + "…" + address.slice(-4)
        : link.email ||
          link.username ||
          address ||
          link.number ||
          link.name ||
          "";
    accounts.push({ provider, detail });
  }
  return accounts;
}
