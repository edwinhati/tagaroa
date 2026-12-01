import { expect, test } from "bun:test";

import { copyPassword } from "./temporary-password";

test("a written password is copied", async () => {
  const written: string[] = [];
  const clipboard = {
    writeText: async (text: string) => void written.push(text),
  };

  expect(await copyPassword("s3cret-temporary", clipboard)).toBe("copied");
  expect(written).toEqual(["s3cret-temporary"]);
});

test("a browser without the Clipboard API is a refusal, not silence", async () => {
  expect(await copyPassword("s3cret-temporary", undefined)).toBe("refused");
});

test("a write the browser refuses is a refusal", async () => {
  const clipboard = {
    writeText: async () => {
      throw new DOMException("Denied", "NotAllowedError");
    },
  };

  expect(await copyPassword("s3cret-temporary", clipboard)).toBe("refused");
});
