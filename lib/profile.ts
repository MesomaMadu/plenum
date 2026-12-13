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
