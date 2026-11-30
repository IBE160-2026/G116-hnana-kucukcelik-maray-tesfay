import { AppHeader } from "@/components/app-header";
import { Suspense } from "react";
import {
  CourseReviewContent,
  SECTION_CLASS,
  type CourseReviewParams,
} from "./review-content";

// The review of a whole Course (Story 5.4, FR20, FR21, spec decision 1),
// started from "Start repetisjon" on the Course page. The same shell as the
// Course quiz (/courses/[courseId]/quiz/[attemptId]) and the Document
// review: AppHeader, with everything per request inside <Suspense>:
// CourseReviewContent calls loadCourseReview, which does the session check
// (→ /auth/login) and the Course check (unknown, foreign and malformed ids
// → notFound(), decision 21). The session draws the h1 "Repetisjon" with
// the Course name and the source view of the shown card's Document itself
// (ReviewSession in Course mode).

export default function CourseReviewPage({ params }: { params: CourseReviewParams }) {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <Suspense
        fallback={
          <section className={SECTION_CLASS}>
            <p className="text-muted-foreground">Laster …</p>
          </section>
        }
      >
        <CourseReviewContent params={params} />
      </Suspense>
    </main>
  );
}
