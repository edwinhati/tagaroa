import { Logo } from "@repo/ui/blocks/logo";
import { ThemeToggle } from "@repo/ui/blocks/theme";
import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";
import { type ReactNode } from "react";

import type { Domain } from "./domains";
import { ImpersonationNotice } from "./impersonation-notice";
import { signOutTarget } from "./session";
import { SkipLink } from "./skip-link";
import { ADMIN_URL, WORKSPACE_URL } from "./urls";

const CONTENT_ID = "domain-content";

/**
 * The chrome every workspace surface wears: who you are, where you can go, and
 * one rule dividing that from the domain's own page. The mark leads home to the
 * workspace, as it does in `AppShell`. The domains are separate
 * apps behind Turborepo's proxy, so their links are plain anchors — a router
 * navigation would look for a route this app does not have.
 */
export function WorkspaceShell({
  admin = false,
  impersonating = false,
  operator,
  domains,
  current,
  children,
}: {
  /** Whether to offer the admin surface. Hiding it is courtesy, not a gate. */
  admin?: boolean;
  /** Whether the operator is temporarily acting as this person. */
  impersonating?: boolean;
  operator: string;
  /** The domains this person works in — never the whole registry. */
  domains: Domain[];
  /** The slug of the domain being shown, when a domain is showing. */
  current?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-svh grid-rows-[auto_auto_1fr]">
      <SkipLink target={CONTENT_ID} />
      {impersonating ? <ImpersonationNotice operator={operator} /> : null}
      <header className="gap-4 px-5 py-3.5 lg:px-7 flex items-center justify-between border-b border-border">
        <a
          aria-label="Tagaroa workspace"
          className="-m-3 p-3 inline-flex rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href={WORKSPACE_URL}
        >
          <Logo size={18} />
        </a>
        <div className="gap-1 min-w-0 flex items-center">
          <span className="px-2 text-xs truncate text-muted-foreground">
            {operator}
          </span>
          {admin ? (
            <Button
              data-tone="muted"
              nativeButton={false}
              render={<a href={ADMIN_URL} />}
              size="sm"
              variant="ghost"
            >
              Admin
            </Button>
          ) : null}
          <SignOut />
          <ThemeToggle />
        </div>
      </header>

      {domains.length > 0 ? (
        <DomainBar current={current} domains={domains} />
      ) : (
        <div className="border-b border-border" />
      )}

      <main
        className="px-5 py-8 lg:px-7 lg:py-10"
        id={CONTENT_ID}
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  );
}

/** Unavailable domains remain visible to their members, without a dead link. */
function DomainBar({
  current,
  domains,
}: {
  current?: string;
  domains: Domain[];
}) {
  return (
    <nav aria-label="Domains" className="border-b border-border">
      <ul className="gap-1 px-2 lg:px-4 flex flex-wrap items-stretch">
        {domains.map((domain) => {
          const active = domain.slug === current;
          return (
            <li key={domain.slug} className="flex">
              {domain.live ? (
                <a
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "min-h-11 px-3 py-2.5 text-xs ease-out -mb-px flex items-center border-b border-transparent transition-colors duration-150 outline-none",
                    // A 1px underline tint is not a focus ring; on the current
                    // domain it is barely a change at all.
                    "focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    active
                      ? "border-foreground text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  href={`/${domain.slug}`}
                >
                  {domain.label}
                </a>
              ) : (
                <span className="min-h-11 gap-1 px-3 py-2.5 text-xs flex flex-wrap items-center text-muted-foreground">
                  {domain.label}
                  <span>(Coming soon)</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SignOut() {
  return (
    <Button
      data-tone="muted"
      onClick={() => {
        void signOutTarget().then((target) => window.location.assign(target));
      }}
      size="sm"
      variant="ghost"
    >
      Sign out
    </Button>
  );
}
