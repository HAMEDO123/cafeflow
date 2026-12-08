import Link from "next/link";
import type { ReactNode } from "react";

/** Temporary page body for routes that another agent will build. Delete when replacing. */
export function Placeholder({ title, owner, children }: { title: string; owner: string; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-4 py-10">
      <p className="text-xs font-bold tracking-[.12em] text-ink-3 uppercase">{owner}</p>
      <h1 className="text-3xl font-bold">{title}</h1>
      <div className="text-ink-2">{children}</div>
      <Link href="/" className="text-sm text-season-ink underline">
        ← /
      </Link>
    </main>
  );
}
