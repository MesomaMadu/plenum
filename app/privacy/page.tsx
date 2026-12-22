import Legal from "../legal";

export const metadata = {
  title: "Privacy Policy · Plenum",
  description: "How Plenum handles workspace information, Jira reviews and testnet transaction data.",
};

export default function Privacy() {
  return <Legal title="Privacy Policy"
    summary="This policy explains how Plenum uses information in the web workspace and in Plenum for Jira. You can use Jira Practice with sample receipts without connecting a wallet."
    sections={[
      ["Account and workspace", "Privy handles web sign-in and may process your email address, linked accounts, device information and wallet addresses. Plenum uses an account identifier to load your workspace. We store the profile details you provide, spending policies, supplier addresses, requests, approvals, agent permissions and payment evidence to operate the service and keep a review history."],
      ["Independent review", "If you assign a second reviewer, that account can see proposed wallet addresses, high-value requests awaiting their review, the supplier address, project, amount, earlier spending total and your approval note. We record review IDs, timestamps and decisions. Confirm your teammate’s ID privately before assigning access."],
      ["Jira reviews", "The Forge app uses your Atlassian account and issue identifiers to check permissions and record actions. It stores invoice details, wallet addresses, transaction IDs, amounts, timestamps, decisions and reasons in Atlassian Forge storage. People with access to the issue can see the review. Practice records are kept separately. Avoid personal information in notes and use sample data for testing."],
      ["How payment checks work", "The Jira panel reads an imported Activity file in your browser. Selected details are sent for review when you submit them. To verify a transfer, Plenum queries public network providers using transaction identifiers or addresses. These providers can see the query. Testnet transactions are public and may remain visible indefinitely."],
      ["Service providers", "Vercel hosts the website. When MongoDB is connected through Render, Render processes workspace and profile requests between the website and the database. Workspace records use the configured database service, MongoDB Atlas or Supabase. Atlassian hosts the Forge panel. Hosting and authentication services may process IP addresses, device details and logs for access, security and troubleshooting. Providers may process information outside your country. Browser storage supports sign-in and local settings."],
      ["Retention and deletion", "Workspace records are kept to support ongoing access and payment history. Jira reviews retain up to 24 receipts and 120 history entries per review. Uninstalling the app does not immediately erase hosted data. Atlassian’s Forge retention rules apply. Removing a local record cannot erase a public blockchain transaction or copies others have exported."],
      ["Your choices", "You can edit your profile and ask for access, correction or deletion of your personal information. For Jira records, contact your site administrator or Plenum. We may need to verify your identity and your authority over a shared record. If this policy changes, we will update the date above."],
    ]} />;
}
