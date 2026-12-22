import Link from "next/link";
import styles from "./legal.module.css";

export default function Legal({ title, summary, sections }: {
  title: string;
  summary: string;
  sections: [string, string][];
}) {
  return (
    <div className={styles.page}>
      <nav aria-label="Plenum legal">
        <Link href="/" className={styles.brand}>Plenum</Link>
        <Link href="/privacy" aria-current={title === "Privacy Policy" ? "page" : undefined}>Privacy</Link>
        <Link href="/terms" aria-current={title === "Terms of Service" ? "page" : undefined}>Terms</Link>
      </nav>
      <main>
        <small>Updated 22 December 2026</small>
        <h1>{title}</h1>
        <p className={styles.lead}>{summary}</p>
        {sections.map(([heading, text]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            <p>{text}</p>
          </section>
        ))}
        <section>
          <h2>Contact Plenum</h2>
          <p>For support or a privacy request, use the customer support contact on the Plenum for Jira installation screen. Your Jira site administrator can help you locate it. Include the product and the type of request. Never send a password, access token, private key or recovery phrase.</p>
        </section>
        <Link href={title === "Privacy Policy" ? "/terms" : "/privacy"}>
          {title === "Privacy Policy" ? "Read the Terms of Service" : "Read the Privacy Policy"} →
        </Link>
      </main>
    </div>
  );
}
