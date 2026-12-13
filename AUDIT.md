# Plenum local release review

**12 December 2026 · Testnets only · Local review before deployment**

Plenum exists so that an agent can request a purchase without receiving unlimited access to an owner’s wallet. The owner names recipients and spending limits. Plenum checks each signed request against those rules and either blocks it, sends it for review, or approves it within the permitted limit. A separate wallet action can pay it. A request becomes paid only after a matching transaction has been verified.

## Audit 1 — Access and spending controls

| Check | Finding and action |
| --- | --- |
| Sign-in and isolation | Removed guest data and fallback identities from active routes. Private endpoints verify the Privy access token, issuer, audience, session and expiry. Invalid credentials fail closed. A temporary key discovery failure has its own retry message. |
| Signing keys | Encrypted workspace signing keys using AES-GCM with a separate server secret and workspace-bound data. Wrong-owner decryption and altered ciphertext were rejected. Checked the source and browser build for both server secrets. Neither was present. |
| Database | Tested row-level security, cross-account reads, application-scoped read access, stale writes and receipt uniqueness. Supabase security and performance advisors returned no findings. |
| Requests and decisions | Tested amount and recipient changes, signature order, duplicate keys, stale nonces, changed rules, 24-hour totals across projects and repeated decisions. The server owns outcomes and timestamps. Only the owner can review. |
| Permissions | Checked project and amount scope, expiry, revocation, emergency stop and whether a read key could submit a write. Read-only verification stayed separate from payment actions. |
| Payments | Added chain identity checks, exact transfer validation, a reservation window and a unique receipt registry for payments. Tests rejected failed, pending, mismatched, duplicate and wrong-network evidence. Agent sessions are capped, opt-in and tied to their original recipient list. |
| Dependencies | The initial npm audit reported 38 findings, including 3 critical. Updated the Next.js and React stack and removed unused runtime dependencies. The final npm audit reported zero known advisories in the installed dependency tree. |

This was a defensive code review and automated validation. It is not an independent security certification. The vendored browser agent runtime is outside npm’s dependency scan. Its integration and manifest were checked, without a full independent review of every bundled dependency.

## Audit 2 — Functionality and reliability

| Check | Result |
| --- | --- |
| Build and tests | 46 tests passed. TypeScript, ESLint, production build and whitespace checks passed. |
| Browser | Inspected the original blue branding, globe, section navigation, policy section and sign-in screen. A signed-out workspace visit redirected to Privy. Six sections use native scrolling, slow fade and scale effects, and reduced-motion support. |
| Privy | Verified the live app configuration enables Google and email and that the public key endpoint responds. The server allows 60 seconds for key discovery and caches keys. SDK requests and email code expiry have separate provider limits. The owner reported ERR_BLOCKED_BY_CLIENT when the managed browser returned to the local address. This preview now uses in-tab email codes. Standard builds retain Google and email. The owner completed email sign-in and reached the Base Sepolia dashboard after a local server restart. The preview environment later blocked outbound requests to Privy. Google sign-in on the hosted domain still needs verification. |
| Supabase | On the connected Plenum project, wrote and reread an isolated profile and three empty workspaces. Exercised actual worker signatures, saved approvals, checked scoped keys and revoked them. Removed all of the audit’s temporary records. These were direct integration checks with isolated identities. |
| Live updates | Verified a Supabase Realtime subscription received an empty refresh event. Notifications carry no private records. The browser re-fetches authenticated data, checks revisions every 5 seconds while visible, and refreshes on focus. Network height refreshes every 15 seconds. Submitted receipts are checked while the workspace is open. |
| Testnet connections | Read network IDs and live blocks or slots from Base Sepolia, Ethereum Sepolia and Solana devnet. Read the Base Sepolia USDC symbol and decimals from the contract. Tested local transaction signing and receipt verification with controlled test inputs. |
| Money movement | No wallet was funded, no transaction was broadcast and no public fingerprint was written during this review. A confirmed transfer on each network is still required to establish end-to-end operation. |

## Limits and risks

- The browser workers sign three roles controlled by a single workspace. Independent third-party identities, legal supplier verification and multi-person approval are outside this build.
- Approval records are public fingerprints. An observer can see the submitting wallet, network fee and transaction timing. Posting a fingerprint does not transfer money or make Plenum’s rules enforceable by a smart contract.
- An external receipt proves a transfer matching the selected sender and recipient. It does not prove ownership of that sender. The app supports direct transfers. Relayed, batched and smart-account transactions may require separate support.
- EVM receipts require a successful transaction, a matching block and at least one following block. This is not irreversible finality. Solana uses finalized transaction records. Public RPC providers can throttle or delay checks. Check the explorer before retrying a wallet action.
- Temporary agent keys exist only in browser memory. Funds left when access ends may be lost. Never send real assets. Unattended spending works only for new requests made in the active tab and is off by default. A compromised tab or bad rule can spend the funded balance. Fees are additional.
- A stopped agent cannot undo a transfer already submitted. Each network has its own stop control. A changed policy can invalidate existing unpaid approvals. Workspace state has a 3 MB write limit. Larger deployments need archival storage and operational monitoring.
- The AI provider path is optional and has no configured provider credential. It was not exercised against a paid model. Local policy lookup is available without one.
- No full mobile device matrix, load test, real provider login or funded wallet run was completed. Cloud browsers may lack wallet extensions. The external payment flow supports a second device.

## Release checks

Test sign-in on the deployment domain, a profile edit, a trusted address and a small approval. Check a wallet transaction on each testnet before relying on payment automation. Keep automation disabled until a manual transfer works.
