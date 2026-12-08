import { cn } from "@/lib/cn";

/** Product photo on a white tile (CafeFlow style), or a dark gradient with the logo when there's no photo. */
export function ProductImage({
  src,
  className,
  imgClassName,
  eager,
}: {
  src: string | null | undefined;
  className?: string;
  imgClassName?: string;
  eager?: boolean;
}) {
  if (!src) {
    return (
      <div className={cn("grid place-items-center bg-[linear-gradient(160deg,var(--color-placeholder),var(--color-field))]", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/cafeflow-icon-512.png" alt="" className="w-1/3 max-w-16 rounded-[10px] opacity-60" />
      </div>
    );
  }
  return (
    <div className={cn("overflow-hidden bg-white", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        className={cn("size-full object-contain", imgClassName)}
      />
    </div>
  );
}
