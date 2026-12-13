# Plenum

Plenum gives an owner control over spending requests from browser agents. The owner chooses trusted recipient addresses and rolling 24-hour limits. Three browser workers sign each request in order. Plenum verifies their signatures, applies the current policy on the server and records the result. An approval and a payment are separate records.

## Local review

1. Enter your email and use the six-digit Privy code in the same tab. The managed local preview uses email because its browser blocked the Google redirect to the local address. Standard builds also offer Google. Open the avatar to edit your photo, username or biography, check linked identities, or confirm sign-out.
2. Choose a network. All three workspaces start empty. Each has separate spending limits, an independent issuer and its own emergency stop.
3. Open **Policy** and add an address you control on that testnet as a recipient. The sender must be a different address. Start with auto-approval at zero. Save increasing thresholds for auto-approval, requiring a note, and blocking spending.
4. Create a request. Review the exact asset, address and amount. Check the signed handoffs and approve or decline the request. The owner can also record an approval fingerprint without making a payment.
5. To pay, confirm in a compatible browser wallet or choose **Use another device or external wallet**. For an external payment, enter the sender first. Wait for transfer instructions, send the exact amount once and paste the transaction ID. Never repeat a send because of a timeout. Confirm the original transaction on the explorer first.
6. Open **Activity** to export the records. **Agents** manages read-only app keys and the optional temporary wallet.

| Testnet | Asset | Input precision | Wallet |
| --- | --- | --- | --- |
| Base Sepolia | Test USDC | 2 decimal places | EVM wallet with test USDC and Base Sepolia ETH for fees |
| Ethereum Sepolia | Test ETH | 6 decimal places | EVM wallet on chain 11155111 |
| Solana devnet | Test SOL | 6 decimal places | Wallet Standard wallet supporting devnet |

Use only test assets. The Base Sepolia contract is `0x036CbD53842c5426634e7929541eC2318f3dCF7e`. Plenum uses whole cents for USDC inputs and whole micro-units for ETH and SOL, then converts to native integer units. The Base contract itself has six decimals. Public transactions reveal wallet addresses and transaction data. Record approval writes a digest using a zero-value self-transaction on EVM or a memo on Solana.

**Temporary agent sessions** are disabled initially. Each session uses a separate browser-generated key, the selected network, a fixed recipient list and a 15-minute lifetime. It can pay new auto-approved requests submitted from the same tab. A separate funding transfer is required. Network fees are extra. The key is never exported. Closing or reloading the tab, signing out, ending the session, changing the policy or switching networks can strand any remaining test tokens. There is no background service that spends when the tab is closed.

## Development

Use Node 24 and npm. Install with `npm ci`. Copy the variable names from `.env.example` to a private `.env.local` in a new checkout.

- Set the public Privy app ID and optional client ID. Enable Google and email login. Allow the exact local origin and the intended deployed origin in Privy. OAuth returns to `/sign-in` in the original tab.
- Use the Supabase project URL and publishable key. Apply the SQL files under `supabase/migrations` in chronological order to a fresh database only.
- Set a random 32-byte hex `PLENUM_PROFILE_TOKEN`. Run `node scripts/profile-config.mjs` to generate it if needed and print the database enrollment statement. Enroll only that fingerprint from a trusted SQL console.
- Keep an independent random 32-byte hex `PLENUM_ISSUER_KEY` in secret storage. Use the same key on every server serving the same database. Losing or replacing it without re-encrypting issuer records will make those workspaces inaccessible.
- Server RPC overrides are optional. Use HTTPS endpoints for the designated testnets. A network ID mismatch stops verification.
- Run `npm run dev` for local development. Run `npm test`, `npm run typecheck`, `npm run lint`, `npm audit` and `npm run build` before release. Use `npm start` for a local production build.

The production target is Next.js on Vercel. Set the same environment values securely at deployment time. The active app uses Supabase.

## Integration

The browser workers use P-256 signatures. A short-lived one-use challenge binds the signing order, purchase, workspace revision, policy and network. Workspace keys attest the roles for 24 hours. An attestation identifies a role in that workflow. It does not identify the legal owner of a recipient address.

The app key from **Agents** is shown once and its digest is stored. It expires after 24 hours and can be revoked early. Use `public/plenum-client.mjs` only on the calling server. Its `preview` method evaluates current policy and its `verify` method checks a passport. Neither method can approve or transfer funds. The draft fields are `item`, `project`, `vendor` (the canonical address) and `cents` (integer input units from the table above). Filter by the network returned with the decision.

Ask Plenum reads the current policy and rolling totals locally. The optional AI path requires your own compatible HTTPS provider, model and key. Review what is shared before accepting a provider call. The AI has read-only tools. Imported runtime sources and their license remain under `public/runtime`.

See [AUDIT.md](AUDIT.md) for checks, limitations and the remaining release steps.

The Plenum entry point loads the built-in agent loop from `public/runtime/engine.js`. The optional precompiled LangChain runner is excluded from this release. Its source is included for reference.
