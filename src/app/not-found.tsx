import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-2xl font-bold">404</h1>
      <p className="text-ink-2">الصفحة غير موجودة · Page not found</p>
      <Link href="/" className="text-season-ink underline">
        CafeFlow
      </Link>
    </main>
  );
}
