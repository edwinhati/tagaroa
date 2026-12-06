import { expect, test } from "bun:test";

import { ThemeProvider } from "@repo/ui/blocks/theme";
import { renderToStaticMarkup } from "react-dom/server";

import { WorkspaceShell } from "./shell";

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
