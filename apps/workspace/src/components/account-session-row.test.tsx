import { expect, test } from "bun:test";

import { ThemeProvider } from "@repo/ui/blocks/theme";
import { renderToStaticMarkup } from "react-dom/server";

import { SessionRow } from "./account-sessions";

type Props = Parameters<typeof SessionRow>[0];

const session = {
  id: "b",
  token: "other",
  ipAddress: "10.0.0.7",
  updatedAt: new Date(),
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
} as Props["session"];

const row = (props: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <ThemeProvider>
      <SessionRow
        busy={false}
        current={false}
        ending={false}
        id="s"
        onEnd={() => {}}
        session={session}
        {...props}
      />
    </ThemeProvider>,
  );

const button = (html: string) => /<button[^>]*>[^<]*<\/button>/.exec(html)?.[0];

test("the End button is named by the session it ends", () => {
  const html = row();
  // The button's own word first, so voice control still finds it.
  expect(button(html)).toContain('aria-labelledby="s-end s-device s-seen"');
  expect(button(html)).toContain('id="s-end"');
  expect(html).toMatch(/id="s-device">[^<]+<\/p>/);
  expect(html).toContain('id="s-seen">10.0.0.7 · ');
});

test("the session being ended says so; the others wait", () => {
  expect(button(row({ busy: true, ending: true }))).toContain(">Ending…<");
  const other = button(row({ busy: true }));
  expect(other).toContain(">End<");
  // The attribute, not the `disabled:` classes every Button carries.
  expect(other).toContain(' disabled=""');
  expect(button(row())).not.toContain(' disabled=""');
});

test("this device offers no End button", () => {
  expect(button(row({ current: true }))).toBeUndefined();
});
