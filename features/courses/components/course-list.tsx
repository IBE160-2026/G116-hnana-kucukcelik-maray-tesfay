import Link from "next/link";
import type { Course } from "../course-input";
import { DeleteCourseDialog } from "./delete-course-dialog";
import { RenameCourseDialog } from "./rename-course-dialog";

/** The student's Courses, already sorted, each with rename and delete. */
export function CourseList({ courses }: { courses: Course[] }) {
  if (courses.length === 0) {
    return <p className="text-muted-foreground">Du har ingen kurs ennå.</p>;
  }

  return (
    <ul className="flex flex-col divide-y rounded-md border" aria-label="Kurs">
      {courses.map((course) => (
        <li
          key={course.id}
          className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <Link
            href={`/courses/${course.id}`}
            className="min-w-0 break-words font-medium underline-offset-4 hover:underline"
          >
            {course.name}
          </Link>
          <div className="flex shrink-0 gap-2">
            <RenameCourseDialog course={course} />
            <DeleteCourseDialog course={course} />
          </div>
        </li>
      ))}
    </ul>
  );
}
