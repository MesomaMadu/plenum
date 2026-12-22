# Plenum payments for Jira Cloud

The Jira panel builds independently of the website. Its testnet verification and reconciliation code lives in src/settlement.js and src/networks.js. Review these copies when changing Plenum's payment logic. The panel needs no website credentials.

## Build and install

Use Node 22 and npm. From the repository root run the following commands. In PowerShell use npm.cmd and forge.cmd if script execution is restricted. Skip CLI installation and login if already authenticated.

```sh
cd forge
npm ci
npm test
npm install -g @forge/cli@16.2.0
forge login
forge register "Plenum for Jira"
forge lint
forge deploy -e development
forge install -e development -p Jira -s YOUR-SITE.atlassian.net
```

Replace the site placeholder with a Jira Cloud site where you can install apps. Enter credentials only into the official CLI on a trusted device. Register once and keep the generated app ID in manifest.yml for future deployments. If the app already exists, use its registered ID instead. No registration or deployment is included in the archive. Run npm test after changes to regenerate the UI and resolver bundles.

## Test the panel

1. Open a fresh Jira issue, select Plenum payments under Apps and authorize access if prompted. Choose Practice. Practice data is saved separately per issue.
2. Check 80 USDC against the example 100 USDC invoice. Confirm the 20 USDC shortfall. As a project administrator, reject with a reason. Add a 20 USDC receipt. Confirm the review reopens with the full amount received, then approve with a reason. Refresh and inspect history.
3. On separate issues check 120 USDC for an overpayment and Wrong recipient for an excluded payment. Add a second payment after settlement to test duplicate warnings.
4. Return to testnet mode. Enter a reference, network, amount, sender, recipient and transaction ID, or select a payment from a Plenum Activity JSON export. The browser parses the file locally. Compare the selected fields with the original invoice before checking. The first saved receipt locks the invoice for that issue.
5. Test a recent direct USDC transfer on Base Sepolia, ETH on Ethereum Sepolia or SOL on Solana devnet. The resolver queries public RPC endpoints, checks the transaction outcome, time, sender and asset, and compares the actual recipient and cumulative credited amount with the invoice. Each check uses a rolling 24-hour window. Retry pending receipts manually. Try crediting the same transaction on another issue in the installation to check reuse protection.

## Access and limits

Issue readers can see review data, including addresses, account IDs, timestamps and reasons. Issue editors can submit receipts. Project administrators can record decisions, including on their own submissions if they also have edit access. Check both authorized and restricted accounts before sharing. Keep secrets out of notes. Forge storage retains up to 24 receipts and 120 history entries per review.

For manual reviews the reviewer supplies the invoice. The app does not authenticate an export. For linked issues, signed Plenum evidence is the source of truth and the web workspace can pull the decision. Neither path signs transfers, issues refunds or transitions Jira workflows. See [wallet and Jira setup](../WALLET-SETUP.md) for the optional connection and added Jira write permission.

## Share with judges

After development checks pass, run `forge deploy -e production`. In the [Atlassian developer console](https://developer.atlassian.com/console/myapps/), select the app, open Distribution, choose Edit under Distribution controls, and select **Sharing with anyone** for external judges. **Sharing within organization** limits installations to your own organization. Select Jira and save changes. Copy the installation link and verify it with a Jira site administrator on a separate test site before sending it to judges. See [Forge distribution](https://developer.atlassian.com/platform/forge/distribute-your-apps/).
