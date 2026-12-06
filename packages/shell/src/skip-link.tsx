/**
 * The first tab stop of every shell: past the chrome, straight to the page.
 * Hidden above the viewport until focused. The target needs `tabIndex={-1}`
 * so focus lands in it rather than staying on the link.
 */
export function SkipLink({ target }: { target: string }) {
  return (
    <a
      className="left-3 top-3 -translate-y-20 px-3 py-2 text-sm font-medium focus:translate-y-0 fixed z-50 rounded-md border border-border bg-background shadow-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={`#${target}`}
    >
      Skip to content
    </a>
  );
}
