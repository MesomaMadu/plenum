"use client";
import NextImage from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Camera,
  Check,
  Link2,
  LoaderCircle,
  LogOut,
  Wallet,
  Mail,
  Upload,
} from "lucide-react";
import { workspaceFetch, type Session } from "@/lib/client";
import {
  avatarInitials,
  biographyLength,
  emptyProfile,
  photoLimit,
  usernameFormat,
  type Account,
  type Profile,
} from "@/lib/profile";
import { GoogleIcon } from "./google-icon";

async function requestProfile(session: Session, changes?: Profile) {
  const response = await workspaceFetch(
    session,
    changes
      ? {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-plenum": "workspace",
          },
          body: JSON.stringify(changes),
        }
      : {},
    "/api/profile",
  );
  if (response.status === 401) location.replace("/sign-in");
  const data = (await response.json()) as {
    profile: Profile;
    accounts?: Account[];
    error?: string;
  };
  if (!response.ok)
    throw Error(data.error || "Couldn’t save your profile. Try again.");
  return data;
}

export function useProfile(ready: boolean, session: Session) {
  const [saved, setSaved] = useState<Profile>();
  const [accounts, setAccounts] = useState<Account[] | null>();
  const [failed, setFailed] = useState(false);
  const [retry, refresh] = useState(0);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    async function load() {
      const result = await requestProfile(session);
      if (!active) return;
      setSaved(result.profile);
    }
    void session.accounts().then(
      (linked) => {
        if (active) setAccounts(linked);
      },
      () => {
        if (active) setAccounts(null);
      },
    );
    load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [session, ready, retry]);
  // Refresh provider links when the profile is opened, too.
  async function loadAccounts() {
    try {
      setAccounts(await session.accounts());
    } catch {
      setAccounts(null);
    }
  }
  async function save(changes: Profile) {
    setSaved((await requestProfile(session, changes)).profile);
  }
  return {
    saved,
    accounts,
    failed,
    loadAccounts,
    save,
    reload() {
      setFailed(false);
      refresh((i) => i + 1);
    },
  };
}

export function Avatar({
  profile,
  accounts,
}: {
  profile?: Profile;
  accounts?: Account[] | null;
}) {
  if (profile?.photo)
    return (
      <NextImage
        unoptimized
        width={256}
        height={256}
        src={profile.photo}
        alt=""
      />
    );
  return <>{avatarInitials(profile?.username, accounts)}</>;
}

async function preparePhoto(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 8 * 1024 * 1024
  ) {
    throw Error("Choose a JPG, PNG or WebP image up to 8 MB.");
  }
  const image = await createImageBitmap(file).catch(() => {
    throw Error("Couldn’t read this photo. Choose another image.");
  });
  try {
    if (image.width * image.height > 48_000_000)
      throw Error("Choose a photo under 48 megapixels.");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Couldn’t prepare this photo.");
    ctx.fillStyle = "#f2f5fa";
    ctx.fillRect(0, 0, 256, 256);
    const side = Math.min(image.width, image.height);
    ctx.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256,
    );
    // Re-encode the crop so that EXIF data and the original file stay local.
    for (const quality of [0.88, 0.72, 0.56]) {
      const photo = canvas.toDataURL("image/jpeg", quality);
      if (
        photo.startsWith("data:image/jpeg;base64,") &&
        photo.length <= photoLimit
      )
        return photo;
    }
    throw Error("Couldn’t resize this photo. Choose another image.");
  } finally {
    image.close();
  }
}

type Controller = ReturnType<typeof useProfile>;
function Connections({
  accounts,
  reload,
}: {
  accounts: Controller["accounts"];
  reload: () => void;
}) {
  return (
    <div className="profile-links">
      <h3>Linked accounts</h3>
      {accounts === null ? (
        <p>
          Couldn’t load linked accounts.{" "}
          <button className="link" type="button" onClick={reload}>
            Retry
          </button>
        </p>
      ) : !accounts ? (
        <p role="status">Loading accounts…</p>
      ) : accounts.length === 0 ? (
        <p>No linked accounts.</p>
      ) : (
        accounts.map(({ provider, detail }, i) => (
          <div key={provider + i} className="account-line">
            <span className="provider-icon">
              {provider === "Google" ? (
                <GoogleIcon />
              ) : provider.includes("Wallet") ? (
                <Wallet size={19} />
              ) : provider === "Email" ? (
                <Mail size={19} />
              ) : (
                <Link2 size={19} />
              )}
            </span>
            <div>
              <strong>{provider}</strong>
              {detail && <p>{detail}</p>}
            </div>
            <span className="linked-check">
              <Check size={13} /> Linked
            </span>
          </div>
        ))
      )}
    </div>
  );
}

type Props = {
  profile: Controller;
  busy: boolean;
  work: (b: boolean) => void;
  session: Session;
  done: () => void;
  children: ReactNode;
};
export function ProfileEditor({
  profile,
  busy,
  work,
  session,
  done,
  children,
}: Props) {
  const [draft, edit] = useState<Profile>();
  const [error, showError] = useState("");
  const [confirm, ask] = useState(false);
  const [resizing, resize] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const signOutButton = useRef<HTMLButtonElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void profile.loadAccounts();
    }
  }, [profile]);
  useEffect(() => {
    if (confirm) cancelButton.current?.focus();
  }, [confirm]);
  const current = draft || profile.saved;
  const invalid = !!current?.username && !usernameFormat.test(current.username);
  function patch(changes: Partial<Profile>) {
    edit({ ...emptyProfile, ...current, ...changes });
    showError("");
  }
  async function updatePhoto(file?: File) {
    if (!file) return;
    resize(true);
    showError("");
    try {
      const photo = await preparePhoto(file);
      edit((old) => ({ ...emptyProfile, ...profile.saved, ...old, photo }));
    } catch (e) {
      showError(e instanceof Error ? e.message : "Unable to read this photo.");
    } finally {
      resize(false);
    }
  }
  async function save() {
    if (!draft || invalid || busy || resizing) return;
    work(true);
    try {
      await profile.save({ ...draft, biography: draft.biography.trim() });
      done();
    } catch (e) {
      showError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Couldn’t save your profile. Please try again.",
      );
    } finally {
      work(false);
    }
  }
  async function logout() {
    if (busy) return;
    work(true);
    await session.logout();
  }
  if (confirm)
    return (
      <div
        className="confirm-signout"
        role="group"
        aria-labelledby="signout-question"
      >
        <span>
          <LogOut size={24} />
        </span>
        <h3 id="signout-question">Are you sure you want to sign out?</h3>
        <p>You’ll need to sign in again to open your workspace.</p>
        <div className="two">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            ref={cancelButton}
            onClick={() => {
              ask(false);
              requestAnimationFrame(() => signOutButton.current?.focus());
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="primary danger-btn"
            disabled={busy}
            onClick={() => void logout()}
          >
            {busy ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>
    );
  return (
    <form
      className="profile-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {profile.failed ? (
        <p role="alert">
          Couldn’t load your profile.{" "}
          <button type="button" className="link" onClick={profile.reload}>
            Retry
          </button>
        </p>
      ) : !current ? (
        <p role="status">Loading profile…</p>
      ) : (
        <>
          <div className="photo-controls">
            <button
              type="button"
              className="profile-photo"
              disabled={busy || resizing}
              aria-label="Choose profile photo"
              onClick={() => input.current?.click()}
            >
              <Avatar profile={current} accounts={profile.accounts} />
              <span>
                {resizing ? (
                  <LoaderCircle className="spin" size={14} />
                ) : (
                  <Camera size={14} />
                )}
              </span>
            </button>
            <div>
              <div className="photo-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || resizing}
                  onClick={() => input.current?.click()}
                >
                  <Upload size={15} />
                  Update photo
                </button>
                {current.photo && (
                  <button
                    type="button"
                    className="link"
                    disabled={busy || resizing}
                    onClick={() => patch({ photo: null })}
                  >
                    Remove
                  </button>
                )}
              </div>
              <input
                hidden
                ref={input}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Upload profile photo"
                onChange={(e) => {
                  void updatePhoto(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <p>JPG, PNG or WebP up to 8 MB</p>
            </div>
          </div>
          <div>
            <label htmlFor="profile-username">Username</label>
            <div className="profile-handle">
              <span aria-hidden="true">@</span>
              <input
                id="profile-username"
                placeholder="Choose a username"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={24}
                value={current.username}
                aria-invalid={invalid}
                aria-describedby="profile-rules"
                disabled={busy}
                onChange={(e) =>
                  patch({
                    username: e.target.value.toLowerCase().replace(/^@/, ""),
                  })
                }
              />
            </div>
            <p id="profile-rules" className={invalid ? "profile-invalid" : ""}>
              3–24 letters, numbers or underscores
            </p>
          </div>
          <div>
            <div className="row">
              <label htmlFor="profile-bio">Biography</label>
              <small>
                {current.biography.length}/{biographyLength}
              </small>
            </div>
            <textarea
              id="profile-bio"
              placeholder="A little about you"
              rows={3}
              disabled={busy}
              maxLength={biographyLength}
              value={current.biography}
              onChange={(e) => patch({ biography: e.target.value })}
            />
          </div>
        </>
      )}
      <Connections
        accounts={profile.accounts}
        reload={() => void profile.loadAccounts()}
      />
      {children}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row profile-actions">
        <button
          ref={signOutButton}
          type="button"
          className="danger-link"
          disabled={busy || resizing}
          onClick={() => ask(true)}
        >
          <LogOut size={16} />
          Sign out
        </button>
        <button
          className="primary"
          type="submit"
          disabled={busy || resizing || !draft || invalid || profile.failed}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
