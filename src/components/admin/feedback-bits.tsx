import type { FeedbackArea } from "@/lib/feedback";

/** One colour per area, so a glance tells the bar from the service. */
export const AREA_TONE: Record<FeedbackArea, string> = {
  bar: "border-[#e0803a]/50 bg-[#e0803a]/12 text-[#f0a86e] light:text-[#c2621d]",
  service: "border-info/50 bg-info-soft text-info-ink",
  place: "border-[#8b6fd6]/50 bg-[#8b6fd6]/12 text-[#b7a3f0] light:text-[#6a4fc0]",
  value: "border-line-strong bg-control text-ink-2",
};

export function StarRow({ n, size = 16 }: { n: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" dir="ltr" aria-label={`${n}/5`} role="img">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden>
          <path d="M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17l-5.6 3 1.1-6.2L2.9 9.4l6.3-.9z" className={i <= n ? "fill-[#f5b301]" : "fill-line-strong"} />
        </svg>
      ))}
    </span>
  );
}
