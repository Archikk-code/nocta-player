export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path fill="currentColor" d="M20.6 3.4a13.2 13.2 0 1 0 8 19.4 11 11 0 0 1-8-19.4Z" />
      <circle cx="23.5" cy="9.5" r="3.1" fill="var(--accent)" />
    </svg>
  )
}
