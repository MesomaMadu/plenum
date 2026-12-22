import Legal from "../legal";

export const metadata = {
  title: "Terms of Service · Plenum",
  description: "Conditions for using the Plenum testnet workspace and Plenum for Jira.",
};

export default function Terms() {
  return <Legal title="Terms of Service"
    summary="These terms cover the Plenum web workspace and Plenum for Jira. By using either service, you agree to these terms. If you act for an organization, you must be authorized to do so."
    sections={[
      ["Testnet use only", "Plenum is an experimental tool for testing spending policies, reviewing requests and checking payment evidence. Use sample data and test tokens only. Never send real funds or rely on a practice result to settle a real invoice."],
      ["Access and permissions", "Use only accounts, Jira sites, wallets and records you are authorized to manage. Protect your credentials, review agent permissions and revoke access you no longer need. Do not bypass controls, interfere with other users or submit misleading evidence."],
      ["Payment decisions", "Check the network, asset, amount, sender and recipient before signing. You are responsible for transactions you authorize. A signed transfer may be irreversible. A Jira review records a decision. It does not send funds, issue a refund or prove that a supplier is legitimate."],
      ["Verification limits", "Plenum compares submitted details with available network records. Incomplete data, incorrect invoice details or network delays can affect results. Check pending and disputed transfers independently before retrying. Plenum does not provide financial, legal or accounting advice."],
      ["Your information", "Only submit information you have permission to share. You authorize Plenum to process it to operate the service as described in the Privacy Policy. Jira issue readers may see review notes and evidence. Do not enter secrets into the app’s forms."],
      ["Availability and changes", "Plenum relies on third-party services, including Atlassian, Privy and test networks. Their terms may also apply. Features may change or become unavailable. We may restrict access to prevent abuse or protect users. You can stop using the service or ask your Jira administrator to uninstall the app."],
      ["Responsibility", "The test service is provided as available, without a guarantee of uninterrupted access or error-free results. Nothing in these terms limits rights or remedies that cannot be excluded under applicable law. Changes to these terms will be posted here with a revised date."],
    ]} />;
}
