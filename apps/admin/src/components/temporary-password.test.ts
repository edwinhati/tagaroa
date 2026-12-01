import { expect, test } from "bun:test";

import { PASSWORD_LENGTH } from "@repo/contracts/identity";

import { copyPassword, createTemporaryPassword } from "./temporary-password";

test("an issued password clears core's floor in characters a URL or email keeps intact", () => {
  const passwords = Array.from({ length: 200 }, createTemporaryPassword);

  for (const password of passwords) {
    // 16 random bytes are 22 base64url characters once the padding goes.
    expect(password).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(password.length).toBeGreaterThanOrEqual(PASSWORD_LENGTH.min);
  }
  expect(new Set(passwords).size).toBe(passwords.length);
});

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
