import { InfoSection } from "@/components/public-info-page";
import { agentFacts } from "@/lib/public/agent-content";

/** the opening sections /ai and /info share */
export default function ProductFacts() {
  return (
    <>
      <InfoSection title="Short Answer">
        <p>
          OghmaNotes is a Canvas-connected study workspace for university
          students. It brings supported course material and deadlines into the
          same workspace as notes, cited answers, flashcards, and planning,
          reducing repeated upload and setup.
        </p>
      </InfoSection>

      <InfoSection title="Core Facts">
        <ul className="list-disc space-y-2 pl-6">
          {agentFacts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      </InfoSection>
    </>
  );
}
