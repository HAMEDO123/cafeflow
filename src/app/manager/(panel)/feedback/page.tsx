import { FeedbackPage } from "@/panel/feedback";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof FeedbackPage>[0]["searchParams"] }) {
  return <FeedbackPage panel="manager" searchParams={searchParams} />;
}
