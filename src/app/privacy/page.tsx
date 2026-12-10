import Link from "next/link";
import { ArrowLeft } from "lucide-react";

// Real Privacy Policy, replacing the earlier four-paragraph placeholder.
// eBay's Developer API License Agreement (section 8.2) requires apps using
// its API to publish a privacy policy consistent with eBay's own -- this
// isn't just user-facing polish, it's part of staying compliant with the
// terms Listflow's own eBay API access depends on. See the "Listflow Legal
// Ledger" reference doc for the research and sourcing behind each section.
const EFFECTIVE_DATE = "December 1, 2026";
const CONTACT_EMAIL = "funkyvaultvintage+listflow@gmail.com";

export default function PrivacyPage() {
  return (
    <main className="min-h-screen max-w-md lg:max-w-3xl mx-auto px-5 py-8 lg:py-16 text-[var(--text-primary)]">
      <Link href="/" className="inline-flex items-center gap-2 text-sm text-[var(--text-secondary)] mb-4">
        <ArrowLeft className="w-4 h-4" /> Back
      </Link>
      <h1 className="text-2xl font-semibold mb-1">Privacy Policy</h1>
      <p className="text-xs text-[var(--text-tertiary)] mb-6">Effective {EFFECTIVE_DATE}</p>

      <div className="space-y-6 text-sm text-[var(--text-secondary)] leading-6">
        <p>
          Listflow helps you organize, price, and list items for sale on eBay. This page explains what
          information we collect, how we use it, and who we share it with.
        </p>

        <Section title="1. Information we collect">
          <p>
            Account details (email, encrypted password, managed by our authentication provider), photos you
            upload of items, draft listing data (titles, prices, conditions, descriptions), and — once you
            connect your eBay account — your eBay listing and order data.
          </p>
        </Section>

        <Section title="2. How we use it">
          <p>
            To generate listing suggestions, estimate pricing, save your drafts, and publish listings to eBay on
            your behalf. We do not use your data for advertising, and we do not sell your personal information.
          </p>
          <p className="mt-2">
            Listflow remembers the edits you make to its suggestions (for example a brand spelling or how you word
            titles) to improve your own future suggestions. Your edits are used only for your account, never shared
            with other sellers. You can turn this off, or forget everything it learned, in Settings → Automation.
          </p>
        </Section>

        <Section title="3. Who we share it with">
          <p>We share information with the following service providers, each acting on our behalf:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li><b className="text-[var(--text-primary)]">Supabase</b> — account authentication, database, and photo storage.</li>
            <li><b className="text-[var(--text-primary)]">OpenAI</b> — photos you upload are sent to OpenAI’s API to generate listing suggestions. OpenAI does not use API data to train its models by default, and retains it briefly (about 30 days) for abuse-monitoring purposes.</li>
            <li><b className="text-[var(--text-primary)]">eBay</b> — once you connect your eBay account, we exchange listing and order data with eBay’s APIs on your behalf. eBay’s own Privacy Notice governs eBay’s use of that data.</li>
            <li><b className="text-[var(--text-primary)]">Vercel</b> — hosting infrastructure.</li>
            <li><b className="text-[var(--text-primary)]">Sentry</b> — error monitoring (technical details about a crash, such as the page and error message).</li>
            <li><b className="text-[var(--text-primary)]">Upstash</b> — when switched on, request counting for rate limiting (IP address, kept briefly).</li>
            <li><b className="text-[var(--text-primary)]">Resend</b> — sending you Listflow emails (for example the daily summary).</li>
            <li><b className="text-[var(--text-primary)]">OpenAI (voice notes)</b> — if you record a voice note, the audio is sent to OpenAI to be turned into text; the audio is not stored by Listflow.</li>
            <li><b className="text-[var(--text-primary)]">Your browser’s push service</b> — only if you turn on “Sold!” phone alerts: a short sale notice is delivered through your browser maker’s push service (Apple, Google or Mozilla).</li>
            <li><b className="text-[var(--text-primary)]">Stripe</b> — only if you subscribe to a paid plan: payment details go directly to Stripe; Listflow never sees your card number.</li>
          </ul>
          <p>
            Listflow does not post to Poshmark, Mercari, Depop or any other site for you. The cross-listing helper only
            prepares text for you to copy.
          </p>
        </Section>

        <Section title="3a. eBay data">
          <p>
            When you connect eBay, eBay asks you to approve the specific permissions Listflow requests. Listflow stores an
            encrypted eBay sign-in token (AES-256), your eBay user ID, the business policies you pick, and a copy of your own
            listings, sales totals and costs so the app works quickly. Buyer names and shipping addresses are shown to you
            live from eBay (to help you ship) and are not saved by Listflow. Listflow only uses eBay data to run the app for
            you, never for advertising, and never sells or shares it.
          </p>
          <p>
            You can remove Listflow’s access at any time in your eBay account (Account settings → Permissions → Third-party
            app access), and in Listflow with Settings → eBay → Disconnect eBay, which deletes Listflow’s eBay sign-in for
            your account and the eBay history it keeps (your drafts, photos and costs stay until you delete them). When eBay tells us an eBay account was closed or deleted, Listflow deletes the eBay data it holds for
            that account (connection, eBay sales and listing history, offer and price-change logs). Listflow is not affiliated
            with or endorsed by eBay.
          </p>
        </Section>

        <Section title="4. Cookies">
          <p>
            We use only necessary cookies: to keep you signed in, to complete the eBay connection step, and to remember
            your light/dark/system appearance preference. We do not use advertising or third-party tracking cookies.
          </p>
        </Section>

        <Section title="5. Data retention & deleting your account">
          <p>
            You can delete your account at any time from Settings → Account → Delete account. Doing so starts a
            30-day grace period: your data is not immediately erased. You can restore full access by logging
            back in and choosing “Reactivate” any time before the 30 days are up. After 30 days, your drafts,
            photos, eBay connection, and settings are permanently deleted from our systems.
          </p>
        </Section>

        <Section title="6. Your rights">
          <p>
            You may access, correct, or delete your personal information at any time through Settings, or by
            contacting us below. We will respond to any request within 30 days.
          </p>
        </Section>

        <Section title="7. Children's privacy">
          <p>
            Listflow is not directed to children under 13, and we do not knowingly collect personal information
            from anyone under 13. If we learn we have, we will delete it promptly.
          </p>
        </Section>

        <Section title="8. Changes to this policy">
          <p>We may update this policy over time. Continued use of the app after changes means you accept the update.</p>
        </Section>

        <Section title="9. Contact">
          <p>
            Questions about this policy or your data? Contact <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>.
          </p>
        </Section>

        <p className="text-xs text-[var(--text-tertiary)] pt-2 border-t" style={{ borderColor: "var(--border)" }}>
          This page is informational and was drafted from comparative research, not by an attorney. It is not a
          substitute for legal advice.
        </p>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-2">{title}</h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}
