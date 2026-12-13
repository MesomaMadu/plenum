"use client";
import NextImage from "next/image";
import { useState, useEffect } from "react";
import {
  CircleCheck,
  ShieldCheck,
  ShieldAlert,
  Layers,
  Check,
  Bot,
  FileCheck2,
  Clock3,
  Fingerprint,
  UserRoundCheck,
  SlidersHorizontal,
  Building2,
  ArrowUpRight,
  Menu,
  X,
  LockKeyhole,
  LayoutGrid,
  Network,
  PackageCheck,
  FileClock,
} from "lucide-react";

const chapters = [
  {
    label: "Overview",
    symbol: Layers,
    tag: "Testnet procurement",
    line1: "Let agents",
    line2: "spend on",
    accent: "your terms.",
    body: "Set spending limits, verify suppliers, and decide when a purchase needs your approval.",
  },
  {
    label: "Agents",
    symbol: Network,
    tag: "Browser agents",
    line1: "Three agents.",
    line2: "One shared",
    accent: "request.",
    body: "Three agents check each request. Signed passports record their roles. One emergency stop revokes access.",
  },
  {
    label: "Policies",
    symbol: SlidersHorizontal,
    tag: "Spending limits",
    line1: "Decide what",
    line2: "agents can",
    accent: "spend.",
    body: "Set supplier limits. Plenum adds up requests over 24 hours to catch purchases split into smaller amounts.",
  },
  {
    label: "Approvals",
    symbol: UserRoundCheck,
    tag: "Human review",
    line1: "Step in when",
    line2: "a purchase",
    accent: "needs you.",
    body: "Read the request, check the recipient, and approve or decline. You can also record a fingerprint of the decision on a public testnet.",
  },
  {
    label: "Verification",
    symbol: Fingerprint,
    tag: "Signed handoffs",
    line1: "Spot even a",
    line2: "small",
    accent: "change.",
    body: "Each agent verifies the previous signature. Change a signed amount and the check fails.",
  },
  {
    label: "Activity",
    symbol: FileClock,
    tag: "Activity log",
    line1: "Trace every",
    line2: "purchase",
    accent: "decision.",
    body: "Check payment receipts on Base Sepolia, Ethereum Sepolia or Solana devnet. Export the history or give another app read-only access.",
  },
];
function Brand() {
  return (
    <a className="brand-p" href="/" aria-label="Plenum home">
      <NextImage unoptimized src="/favicon.svg" width="40" height="40" alt="" />
      Plenum
    </a>
  );
}
function Globe({ night = false }: { night?: boolean }) {
  return (
    <div className={"earth" + (night ? " night" : "")} aria-hidden="true">
      <div className="sphere">
        <NextImage
          unoptimized
          width={1000}
          height={1000}
          loading="eager"
          src="/world.svg"
          alt=""
          draggable={false}
        />
      </div>
      <svg viewBox="0 0 1000 1000" className="flights" fill="none">
        <g stroke="currentColor" strokeWidth="1.65">
          <path d="M172 349Q302 -24 569 217" />
          <path d="M172 349Q590 125 744 555" />
          <path d="M569 217Q822 297 744 555" />
          <path d="M744 555Q460 537 401 862" />
          <path d="M172 349Q-45 548 401 862" />
        </g>
        <path
          d="M172 349Q302 -24 569 217Q822 297 744 555"
          strokeWidth="4"
          stroke="#326bf6"
          strokeDasharray="80 960"
          className="flowline"
        />
        <path
          d="M172 349Q590 125 744 555"
          strokeWidth="3.5"
          stroke="#326bf6"
          strokeDasharray="66 606"
          className="flowline slower"
        />
        {[
          [172, 349],
          [569, 217],
          [744, 555],
          [401, 862],
        ].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <circle r="25" fill="#2158ed" opacity=".1" />
            <circle r="16" fill="#2158ed" opacity=".22" />
            <circle r="9" fill="#2158ed" stroke="white" strokeWidth="3" />
          </g>
        ))}
      </svg>
    </div>
  );
}
function DataCard({ i }: { i: number }) {
  const rows = [
    [
      ["Buyer", "Signs request"],
      ["Trust check", "Checks address"],
      ["Policy guard", "Applies rules"],
    ],
    [
      ["Within limit", "Auto-approve"],
      ["Over threshold", "Ask the owner"],
      ["Above cap", "Block"],
    ],
    [
      ["Review", "Check details"],
      ["Decide", "Approve or decline"],
      ["Record", "Optional fingerprint"],
    ],
    [
      ["Amount", "Exact units"],
      ["Destination", "Wallet address"],
      ["Context", "Network and policy"],
    ],
    [
      ["Base Sepolia", "Test USDC"],
      ["Ethereum Sepolia", "Test ETH"],
      ["Solana devnet", "Test SOL"],
    ],
  ][i - 1];
  const captions = [
    "",
    "Agent handoffs",
    "24-hour limits",
    "Owner review",
    "What gets signed",
    "Test networks",
  ];
  const foot = [
    "",
    "Three roles in your browser",
    "Per recipient, across projects",
    "Your wallet stays in your control",
    "One signature per role",
    "Receipts checked on-chain",
  ];
  const I = chapters[i].symbol;
  return (
    <div className="example-sheet">
      <div className="sheet-top">
        <span>
          <I size={23} />
        </span>
        <div>
          <small>PLENUM</small>
          <b>{captions[i]}</b>
        </div>
      </div>
      {rows.map(([a, b], j) => {
        const Icon = [
          [Bot, ShieldCheck, SlidersHorizontal],
          [Bot, UserRoundCheck, Building2],
          [PackageCheck, Building2, UserRoundCheck],
          [Check, Check, Check],
          [Clock3, CircleCheck, ShieldAlert],
        ][i - 1][j];
        return (
          <div className="sheet-row" key={a}>
            <Icon size={17} />
            <span>{a}</span>
            <strong>{b}</strong>
          </div>
        );
      })}
      <div className="sheet-foot">
        {i === 4 || i === 2 ? (
          <ShieldAlert size={17} />
        ) : (
          <FileCheck2 size={17} />
        )}
        {foot[i]}
      </div>
    </div>
  );
}
function Overview() {
  return (
    <>
      <div className="geo tag-one">New York</div>
      <div className="geo tag-two">London</div>
      <div className="geo tag-three">Lagos</div>
      <div className="float-p spend-card">
        <small>Spending rules</small>
        <b>24 hours</b>
        <svg viewBox="0 0 200 52" width="100%" fill="none">
          <defs>
            <linearGradient id="fill-line" x2="0" y2="1">
              <stop stopColor="#2158ed" stopOpacity=".26" />
              <stop offset="1" stopColor="#2158ed" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            fill="url(#fill-line)"
            d="M1 43 19 40 35 35 48 36 62 30 78 29 95 20 111 22 128 15 146 15 168 10 179 12 197 4V52H1Z"
          />
          <path
            stroke="#2158ed"
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
            d="M1 43 19 40 35 35 48 36 62 30 78 29 95 20 111 22 128 15 146 15 168 10 179 12 197 4"
          />
          <circle cx="197" cy="4" r="3" fill="#2158ed" />
        </svg>
        <div className="limited">
          <span>Window</span>
          <strong>Rolling</strong>
        </div>
      </div>
      <div className="float-p approval-f">
        <div className="approved-line">
          <span>
            <Check size={16} strokeWidth={3} />
          </span>
          <div>
            <strong>Human review</strong>
            <small>Above your limit</small>
          </div>
        </div>
        <b>Your call</b>
      </div>
      <div className="float-p signatures">
        <ShieldCheck size={25} />
        <div>
          <strong>3 signatures</strong>
          <small>Per request</small>
        </div>
      </div>
    </>
  );
}
export function Landing({ privyEnabled = false }: { privyEnabled?: boolean }) {
  const signInLabel = privyEnabled ? "Sign in with Privy" : "Sign in";
  const [current, setCurrent] = useState("overview");
  const [menu, toggle] = useState(false);
  useEffect(() => {
    const blocks = Array.from(
      document.querySelectorAll<HTMLElement>("[data-chapter]"),
    );
    // Cache section coordinates on resize. The scroll listener only reads scrollY.
    let offsets: number[] = [];
    let active = -1;
    function track() {
      const pos = window.scrollY;
      let next = offsets.length - 1;
      while (next > 0 && pos < offsets[next]) next--;
      if (next !== active) {
        active = next;
        setCurrent(blocks[next].id);
      }
    }
    function measure() {
      const bottom = document.documentElement.scrollHeight - window.innerHeight;
      offsets = blocks.map((block) =>
        Math.min(
          bottom - 2,
          block.getBoundingClientRect().top +
            window.scrollY -
            window.innerHeight * 0.4,
        ),
      );
      track();
    }
    const resize = new ResizeObserver(measure);
    resize.observe(document.body);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", track, { passive: true });
    measure();
    const reveal = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) {
            entry.target.classList.add("seen");
            reveal.unobserve(entry.target);
          }
      },
      { rootMargin: "0px 0px 8% 0px" },
    );
    blocks.forEach((block) => {
      resize.observe(block);
      reveal.observe(block);
    });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") toggle(false);
    };
    window.addEventListener("keydown", key);
    return () => {
      resize.disconnect();
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", measure);
      reveal.disconnect();
      window.removeEventListener("keydown", key);
    };
  }, []);
  const controls = chapters.map(({ label }) => {
    const id = label.toLowerCase();
    return (
      <a
        key={label}
        href={"#" + id}
        onClick={() => toggle(false)}
        aria-current={current === id ? "location" : undefined}
      >
        {label}
      </a>
    );
  });
  const first = chapters[0];
  return (
    <div className="pl-page scrolling">
      <div className="landing-shell">
        <div className="land-nav">
          <Brand />
          <div className="chapter-list" role="navigation" aria-label="Features">
            {controls}
          </div>
          <div className="land-links">
            <a href="/sign-in">{signInLabel}</a>
            <a href="/workspace" className="ink-cta">
              Workspace
              <span>
                <ArrowUpRight size={14} />
              </span>
            </a>
            <button
              className="burger"
              onClick={() => toggle(!menu)}
              aria-expanded={menu}
              aria-label="Chapters"
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
          {menu && (
            <div
              className="drop-chapters"
              role="navigation"
              aria-label="Features"
            >
              {controls}
            </div>
          )}
        </div>
        <div role="main" onClick={() => toggle(false)}>
          <div className="stage-p" id="overview" data-chapter="">
            <div className="copy-p">
              <div className="copy-reveal">
                <div className="pill-p">
                  <Layers size={15} />
                  {first.tag}
                </div>
                <h1>
                  {first.line1} <br />
                  {first.line2} <br />
                  <em>{first.accent}</em>
                </h1>
                <p>{first.body}</p>
              </div>
              <div className="hero-actions">
                <a className="ink-cta" href="/workspace">
                  Open workspace
                  <span>
                    <LayoutGrid size={14} />
                  </span>
                </a>
                <a className="white-cta next-topic" href="#agents">
                  How it works
                </a>
              </div>
            </div>
            <div className="picture art0" aria-hidden="true">
              <div className="earth-box">
                <Globe />
                <Overview />
              </div>
            </div>
          </div>
          {chapters
            .slice(1)
            .map(
              (
                { label, symbol: Icon, tag, line1, line2, accent, body },
                index,
              ) => {
                const id = label.toLowerCase();
                return (
                  <div
                    key={id}
                    className={"feature-p feature-" + id}
                    id={id}
                    data-chapter=""
                  >
                    <div className="feature-copy">
                      <div className="pill-p">
                        <Icon size={16} />
                        {tag}
                      </div>
                      <h2>
                        {line1} {line2} <em>{accent}</em>
                      </h2>
                      <p>{body}</p>
                      {id === "activity" && (
                        <a href="/workspace" className="ink-cta">
                          Open workspace
                          <span>
                            <ArrowUpRight size={14} />
                          </span>
                        </a>
                      )}
                    </div>
                    <div className="feature-visual">
                      <DataCard i={index + 1} />
                    </div>
                  </div>
                );
              },
            )}
        </div>
        <div className="tour-end">
          <Brand />
          <a href="#overview">Back to top</a>
          <a href="/sign-in">{signInLabel}</a>
        </div>
      </div>
    </div>
  );
}
export function SignIn({ children }: { children: React.ReactNode }) {
  const [info, set] = useState(false);
  return (
    <div className="pl-page signin-p">
      <div className="sign-frame">
        <div className="blue-side">
          <div className="side-earth">
            <Globe night />
          </div>
          <div className="side-text">
            <NextImage
              unoptimized
              src="/favicon.svg"
              alt=""
              width={70}
              height={70}
            />
            <h2>
              Every purchase,
              <br />
              <em>within your rules.</em>
            </h2>
            <p>
              Decide what agents can spend on their own and when they need you.
            </p>
          </div>
        </div>
        <div className="signin-pane">
          <div className="signin-top">
            <Brand />
            <a href="/">Back to home</a>
          </div>
          <div className="signin-mid">
            <div className="signin-icon">
              <LockKeyhole size={25} />
            </div>
            <h1>Sign in with Privy</h1>
            {children}
          </div>
          <div className="signin-bottom">
            <span>© 2026 Plenum</span>
            <button aria-expanded={info} onClick={() => set(!info)}>
              About access
            </button>
            {info && (
              <div className="info-p">
                <button onClick={() => set(false)} aria-label="Close">
                  <X size={17} />
                </button>
                <b>Workspace access</b>
                <p>
                  Privy verifies your account. Your spending rules and requests
                  stay in your private workspace. Testnet transactions are
                  public.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
