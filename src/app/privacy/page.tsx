import TelemetryPreference from "@/components/telemetry-preference";
import PublicInfoPage, { InfoSection } from "@/components/public-info-page";

export const metadata = {
  title: "Privacy Policy",
  description: "How OghmaNotes collects, uses, and protects student data.",
};

export default function PrivacyPage() {
  return (
    <PublicInfoPage
      eyebrow="Privacy"
      title="Privacy Policy"
      description="OghmaNotes is built for students. We collect only the data needed to run your account, sync your study material, and provide the features you choose to use."
    >
      <InfoSection title="What We Collect">
        <p>
          We store account details, authentication state, notes, uploaded files,
          Canvas import metadata, study activity, settings, and support messages
          you send us. If you connect Canvas, we store the token needed to sync
          selected course material. Canvas tokens are treated as sensitive
          account data and are kept server-side.
        </p>
      </InfoSection>

      <InfoSection title="How We Use It">
        <p>
          We use your data to provide Canvas import, notes, cited answers,
          search, quiz generation, flashcards, revision workflows, exports, and
          account support. We do not sell student data.
        </p>
      </InfoSection>

      <InfoSection title="Retention and Deletion">
        <p>
          Moving a note or folder to Trash keeps it, its files, and its
          processing data available for restoration for 30 days. Emptying
          Trash or using Clear vault requests permanent deletion instead. If a
          shared imported-file cache has no remaining note or active import
          reference, its derived processing data may be retained for up to a
          further 7 days while it is safely cleaned up.
        </p>
      </InfoSection>

      <InfoSection title="Anonymous usage counts">
        <p>Optional screen and action counts and fixed technical error categories are self-hosted. Collection is off until an endpoint is explicitly configured. It uses no analytics cookies, visitor identifiers, account IDs, referrers, query strings, navigation journeys or private content. Do Not Track and Global Privacy Control disable collection.</p>
        <p>The collector stores daily totals, with counts retained for 30 days and error counts for 14 days. Raw observations are not stored by the anonymous collector. Necessary authentication and abuse-prevention records are separate.</p>
        <TelemetryPreference />
      </InfoSection>

      <InfoSection title="AI Processing">
        <p>
          When you use AI features, relevant note or file excerpts may be sent
          to configured AI providers so the feature can respond. Provider access
          is limited to the content required for the request. OghmaNotes does
          not use student notes, Canvas files, or uploaded files to train its own
          general-purpose AI model.
        </p>
        <p>
          If you use your own API key, what you ask and the content needed to
          respond go to the service you chose (OpenRouter, Anthropic or OpenAI),
          under your own account and that service&apos;s terms, including how
          long it keeps them. This can include parts of your notes and files,
          earlier chat messages, file names, deadlines, your timetable and, if
          you turn on Canvas access in chat, your Canvas data such as grades and
          feedback. Quizzes, summaries and study maps send note and file text
          too, and study maps can do this in the background.
        </p>
        <p>
          Searching your notes, reading imported PDFs and sorting files into
          study map topics still use OghmaNotes&apos; own AI providers.
        </p>
      </InfoSection>

      <InfoSection title="Your Rights">
        <p>
          You can request access, correction, export, or deletion of your data.
          Account deletion starts a 30-day grace period before permanent
          removal. Contact us at{" "}
          <a className="text-accent hover:text-accent-hover" href="mailto:contact@oghmanotes.ie">
            contact@oghmanotes.ie
          </a>
          .
        </p>
      </InfoSection>

      <InfoSection title="Last Updated">
        <p>December 30, 2026.</p>
      </InfoSection>
    </PublicInfoPage>
  );
}
