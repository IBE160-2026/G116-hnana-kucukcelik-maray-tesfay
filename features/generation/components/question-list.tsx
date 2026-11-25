import {
  DeleteItemButton,
  EditQuestionButton,
  EditedByYou,
  ItemFooter,
  VerificationBadge,
  itemCardClass,
} from "@/features/material";
import type { QuestionListView } from "../queries";

// The Document's Questions (on /documents/[id]/sporsmal, Story 4.1 + 4.2),
// in stored order, both types. Spec-4 decision 9: only the Question text,
// the verification badge (never the unverified reason) and "Redigert av
// deg"; no options, answer key or source pages (listQuestions never reads
// them; the edit dialog loads its own values). Each card has "Rediger"
// (aria-disabled with "Besvart — kan ikke redigeres" once the Question has an
// answer, decision 12) and "Slett" (always active). The Question text
// carries the `lang` of the job that wrote it; the rest is UI text (nb).

export const EMPTY_QUESTIONS = "Ingen spørsmål ennå.";

export function QuestionList({ questions }: { questions: QuestionListView[] }) {
  if (questions.length === 0) {
    return <p className="text-muted-foreground">{EMPTY_QUESTIONS}</p>;
  }
  return (
    <ol className="flex flex-col gap-3">
      {questions.map((question, index) => (
        <li
          key={question.id}
          className={itemCardClass(question.verificationStatus === "unverified", "flex flex-col gap-2")}
        >
          <article className="flex flex-col gap-2" aria-label={`Spørsmål ${index + 1}`}>
            <div className="flex items-start justify-between gap-3">
              <p lang={question.lang} className="min-w-0 break-words">
                {question.question}
              </p>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <VerificationBadge
                  status={question.verificationStatus}
                  jobEnded={question.jobEnded}
                  editedByUser={question.editedByUser}
                />
                <EditedByYou status={question.verificationStatus} jobEnded={question.jobEnded} editedByUser={question.editedByUser} />
              </div>
            </div>
            <ItemFooter
              actions={
                <>
                  <EditQuestionButton
                    id={question.id}
                    lang={question.lang}
                    answered={question.hasAnswers}
                  />
                  <DeleteItemButton kind="question" id={question.id} />
                </>
              }
            />
          </article>
        </li>
      ))}
    </ol>
  );
}
