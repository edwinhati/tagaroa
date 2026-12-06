import { expect, test } from "bun:test";

import { ThemeProvider } from "@repo/ui/blocks/theme";
import { renderToStaticMarkup } from "react-dom/server";

import { WorkspaceShell } from "./shell";
import { WORKSPACE_URL } from "./urls";

test("the domain chrome's first tab stop skips to the page it wraps", () => {
  const html = renderToStaticMarkup(
    <ThemeProvider>
      <WorkspaceShell
        current="engineering"
        domains={[{ slug: "engineering", label: "Engineering", live: true }]}
        operator="ada@example.com"
      >
        <p>Page</p>
      </WorkspaceShell>
    </ThemeProvider>,
  );

  const skip = html.match(/<a[^>]*href="#([^"]+)"[^>]*>Skip to content<\/a>/);
  expect(skip).not.toBeNull();
  expect(html.indexOf("Skip to content")).toBeLessThan(html.indexOf("<header"));
  const main = html.match(/<main[^>]*>/)?.[0];
  expect(main).toContain(`id="${skip?.[1]}"`);
  expect(main).toContain('tabindex="-1"');
});

test("the domain chrome's mark leads back to the workspace home", () => {
  const html = renderToStaticMarkup(
    <ThemeProvider>
      <WorkspaceShell
        current="engineering"
        domains={[{ slug: "engineering", label: "Engineering", live: true }]}
        operator="ada@example.com"
      >
        <p>Page</p>
      </WorkspaceShell>
    </ThemeProvider>,
  );

  const header = html.slice(html.indexOf("<header"));
  const mark = header.match(/<a[^>]*aria-label="Tagaroa workspace"[^>]*>/)?.[0];
  expect(mark).toContain(`href="${WORKSPACE_URL}"`);
  expect(header.indexOf(mark ?? "")).toBeLessThan(header.indexOf("<svg"));
});
