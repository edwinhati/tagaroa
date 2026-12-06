import { AppTrail, Page } from "@repo/shell/app-shell";
import { Badge } from "@repo/ui/components/badge";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";

export const Route = createFileRoute("/_shell/")({
  component: Home,
});

/**
 * Home opens the person's domains itself: below `md` the sidebar sits behind
 * a menu, so a page that only points at it leaves a phone one tap short.
 */
function Home() {
  const { domains } = Route.useRouteContext();

  return (
    <Page
      breadcrumb={<AppTrail items={[{ label: "Workspace" }]} />}
      description={
        domains.length > 0 ? "The domains your teams work in." : undefined
      }
      title="Home"
    >
      <div className="max-w-[36rem] overflow-hidden rounded-[var(--panel-radius)] border border-border bg-card shadow-[var(--panel-shadow)]">
        {domains.length === 0 ? (
          <p className="p-5 text-sm leading-relaxed text-pretty text-muted-foreground">
            No domains are open to you yet. Ask your administrator to add you to
            a team that works in one.
          </p>
        ) : (
          <ul aria-label="Your domains" className="divide-y divide-border">
            {domains.map((domain) => (
              <li key={domain.slug}>
                {domain.live ? (
                  // Each domain is its own app behind the proxy, so a full
                  // page load, as in the sidebar.
                  <a
                    className="min-h-11 gap-3 px-5 py-2.5 text-sm font-medium ease-out flex items-center justify-between transition-colors duration-150 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                    href={`/${domain.slug}`}
                  >
                    <span className="min-w-0 truncate">{domain.label}</span>
                    <ArrowRightIcon
                      aria-hidden
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  </a>
                ) : (
                  <div className="min-h-11 gap-3 px-5 py-2.5 text-sm flex items-center justify-between text-muted-foreground">
                    <span className="min-w-0 truncate">{domain.label}</span>
                    <Badge data-status="neutral" variant="outline">
                      Coming soon
                    </Badge>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
