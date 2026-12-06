import { WORKSPACE_URL } from "@repo/shell/urls";
import { Button } from "@repo/ui/components/button";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_shell/")({
  component: EngineeringHome,
});

/**
 * The domain is open; the work inside it is not built yet. The page says so, so
 * nobody reads an empty page as a broken one, and points to the workspace home,
 * which lists the domains this person works in. The workspace is another app
 * behind the proxy, so a plain anchor.
 */
function EngineeringHome() {
  return (
    <div className="max-w-[36rem]">
      <h1 className="text-lg font-semibold leading-[1.2] tracking-[-0.02em] text-pretty">
        Engineering
      </h1>
      <div className="mt-6 p-5 gap-4 flex flex-col items-start overflow-hidden rounded-[var(--panel-radius)] border border-border bg-card shadow-[var(--panel-shadow)]">
        <p className="text-sm leading-relaxed text-pretty text-muted-foreground">
          Nothing in Engineering is ready to use yet. Its tools will appear here
          as they are built.
        </p>
        <Button
          nativeButton={false}
          render={<a href={WORKSPACE_URL} />}
          size="sm"
          variant="outline"
        >
          Go to workspace home
        </Button>
      </div>
    </div>
  );
}
