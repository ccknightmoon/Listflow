import { OPENAI_BILLING_URL } from "@/lib/ai-credit";

/** AI credit ran out: what to do, and that the waiting items finish by themselves. */
export function CreditNote({ waiting }: { waiting: number }) {
  const some = waiting > 0;
  return (
    <div data-testid="credit-note" role="status">
      <p>
        The AI account (OpenAI) is out of credit{some ? `, so ${waiting} item${waiting === 1 ? " is" : "s are"} waiting to be read` : ""}. Your photos are saved.
        {some ? ` Add credit, then come back here: ${waiting === 1 ? "it finishes" : "they finish"} without another tap.` : " Add credit, then try again."}
      </p>
      <a href={OPENAI_BILLING_URL} target="_blank" rel="noopener noreferrer" className="underline font-medium inline-flex items-center min-h-[44px]" style={{ color: "var(--accent-text)" }}>
        Add credit at OpenAI
      </a>
    </div>
  );
}
