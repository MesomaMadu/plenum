# Testnet wallet and Jira rollout

Use a development deployment first. Run npm ci, npm test, npm run typecheck, npm run lint and npm run build from the repository root. Run npm ci and npm test separately under forge. Use Node 22.13 or newer. Existing users may need to sign in again when switching login modes. Keep the same Privy app ID so the workspace owner remains the same.

## Storage first

Use the existing configured storage backend. Do not switch databases to enable wallets.

- For Supabase apply [the reconciliation migration](supabase/migrations/20261213013136_reconcile_payments.sql) once, after the workspace migration. Run [the SQL test](supabase/tests/reconciliation.sql) on an isolated copy. The server refuses payment operations without receipt_version 2.
- For MongoDB use a transaction-capable replica set. No indexes need to be dropped. The first receipt keeps its numeric request_id. Additional receipts use a string with the request number and position, plus numeric original_request_id. Use this branch's snapshot reader for multi-receipt exports. Verify with npm run test:mongo in a disposable test environment.

## Privy

1. Configure the existing Privy app for Google and email, allow the exact development site origin and OAuth callback, and enable Ethereum and Solana embedded wallets with recovery. Keep NEXT_PUBLIC_PRIVY_APP_ID and any existing NEXT_PUBLIC_PRIVY_CLIENT_ID. Never publish a Privy app secret.
2. Enable [Privy smart wallets](https://docs.privy.io/wallets/using-wallets/evm-smart-wallets/overview) on Base Sepolia, configure the bundler and paymaster there and restrict sponsorship to the test network and intended USDC calls. Set provider spending limits. Use a single-operation bundle for the demo. The provider decides sponsorship. Do not assume a transfer is free or accept any unexpected fee.
3. Set PLENUM_PRIVY_WALLETS=1 on the web preview, disable PLENUM_LOOPBACK_PREVIEW and redeploy. Without the wallet flag the original login stays active. Sign in with both a new test identity and a returning one. Verify the same addresses and profile return after logout and recovery on another browser. Use the wallet panel to finish incomplete provisioning or set recovery where supported.
4. Test Base Sepolia USDC with the smart wallet, Sepolia ETH with the embedded signer, and Solana devnet SOL with the embedded Solana wallet. Only Base uses the smart account paymaster. Balances use public testnet RPCs and disclose the queried address. History lists Plenum-verified outgoing transfers. Keep test funds only. An ambiguous multi-operation bundle is left uncredited. Check the explorer before any retry. External wallets and the capped 15-minute agent remain separate. Agent sessions never receive access to the persistent account.

## Jira

Preserve your existing registered app ID under app.id in forge/manifest.yml. When switching branches keep a private copy of your registered manifest and carry over only the ID. Do not register the same app twice.

1. Choose a private Jira Cloud project. In Forge development set PLENUM_PROJECT_ID and PLENUM_ISSUE_TYPE_ID to the numeric IDs for a project and issue type that can be created with a summary. Set PLENUM_SYNC_SECRET as an encrypted variable using a random value of at least 32 bytes. Use a distinct secret per environment.
2. Under forge run forge.cmd lint and forge.cmd deploy -e development. Install with forge.cmd install -e development on your Jira Cloud domain. Use --upgrade for an existing installation and review the added write:jira-work scope for creating issues.
3. Obtain the payment-sync web trigger URL for that installation with the Forge CLI. Set PLENUM_JIRA_URL to this HTTPS endpoint on the web server. Set PLENUM_SYNC_SECRET to the matching server-only value and PLENUM_JIRA_PRIVY_DID to one consenting test user's Privy DID. Do not prefix these settings with NEXT_PUBLIC or share their values in chat. Redeploy the preview.
4. With that user's workspace open, verify an 80 USDC receipt for a 100 USDC invoice. Confirm one issue appears. Reject it as a Jira project administrator. The decision should appear on the web review. Add a verified 20 USDC receipt and confirm the same ticket reopens. Try an unrelated account and confirm nothing is shared.

The visible workspace checks one outstanding review every 30 seconds per network after an initial check. Closing it pauses syncing. Jira receives the request number, a pseudonymous link, network, expected amount, addresses and receipt evidence. Decision reasons stay in Jira. Jira cannot move funds or change the underlying payment facts. A creation attempt whose result is uncertain leaves a pending mapping to prevent duplicate tickets. An administrator must check Jira and repair that mapping before retrying. Up to 24 receipts can sync per issue. Manual imports and Practice remain independent.

Disable PLENUM_PRIVY_WALLETS and unset PLENUM_JIRA_URL to turn off the integrations. Preserve the database, registered app ID and recovery configuration.
