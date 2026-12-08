/** The accepted card marks (Visa, Mastercard), as card schemes ask merchants to show them where they take payment. */
export function CardLogos({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} aria-label="Visa, Mastercard">
      <svg width="46" height="30" viewBox="0 0 46 30" role="img" aria-label="Visa">
        <rect width="46" height="30" rx="5" fill="#fff" stroke="#d9d9d9" />
        <text x="23" y="20" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="14" fontWeight="900" fontStyle="italic" fill="#1A1F71" letterSpacing="0.5">
          VISA
        </text>
      </svg>
      <svg width="46" height="30" viewBox="0 0 46 30" role="img" aria-label="Mastercard">
        <rect width="46" height="30" rx="5" fill="#fff" stroke="#d9d9d9" />
        <circle cx="18.5" cy="15" r="8.5" fill="#EB001B" />
        <circle cx="27.5" cy="15" r="8.5" fill="#F79E1B" />
        <path d="M23 7.8a8.5 8.5 0 0 1 0 14.4 8.5 8.5 0 0 1 0-14.4z" fill="#FF5F00" />
      </svg>
    </span>
  );
}
