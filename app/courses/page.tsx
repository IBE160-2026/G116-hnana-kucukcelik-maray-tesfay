import { AppHeader } from "@/components/app-header";
import { CourseList, CreateCourseForm, listCourses } from "@/features/courses";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

// proxy.ts already redirects logged-out visitors; check again on the server
// before rendering anything that belongs to the user.
async function CoursesContent() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  const courses = await listCourses(supabase);

  return (
    <div className="flex flex-col gap-6">
      <CreateCourseForm />
      <CourseList courses={courses} />
    </div>
  );
}

export default function CoursesPage() {
  return (
    <main className="min-h-svh flex flex-col">
      <AppHeader />
      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-10">
        <h1 className="text-2xl font-bold">Kursene dine</h1>
        <Suspense
          fallback={<p className="text-muted-foreground">Laster …</p>}
        >
          <CoursesContent />
        </Suspense>
      </section>
    </main>
  );
}
