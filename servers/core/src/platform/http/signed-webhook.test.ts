import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";

import { hmacMatches } from "./signed-webhook";

const payload = '{"name":"HR-EMP-00001"}';
const sign = (
  key: string | Buffer,
  encoding: "base64" | "hex" = "base64",
  algorithm: "sha1" | "sha256" = "sha256",
) => createHmac(algorithm, key).update(payload, "utf8").digest(encoding);

const check = (overrides: Partial<Parameters<typeof hmacMatches>[0]>) =>
  hmacMatches({
    algorithm: "sha256",
    encoding: "base64",
    key: "secret",
    payload,
    signature: sign("secret"),
    ...overrides,
  });

test("accepts the HMAC of the exact payload under the key", () => {
  expect(check({})).toBe(true);
  expect(
    check({
      algorithm: "sha1",
      encoding: "hex",
      signature: sign("secret", "hex", "sha1"),
    }),
  ).toBe(true);
});

test("refuses another key, another payload, or another encoding", () => {
  expect(check({ signature: sign("other") })).toBe(false);
  expect(check({ payload: `${payload} ` })).toBe(false);
  expect(check({ encoding: "hex" })).toBe(false);
});

test("a signature of the wrong length is refused, not thrown on", () => {
  // `timingSafeEqual` throws on unequal lengths; the check must answer false.
  expect(check({ signature: "" })).toBe(false);
  expect(check({ signature: sign("secret").slice(0, -1) })).toBe(false);
  expect(check({ signature: `${sign("secret")}=` })).toBe(false);
});

test("the prefix is part of what must match", () => {
  const hex = sign("secret", "hex");
  const prefixed = { encoding: "hex" as const, prefix: "sha256=" };
  expect(check({ ...prefixed, signature: `sha256=${hex}` })).toBe(true);
  expect(check({ ...prefixed, signature: hex })).toBe(false);
  expect(check({ ...prefixed, signature: `sha1=${hex}` })).toBe(false);
});

test("an empty key never matches, as a string or as bytes", () => {
  expect(check({ key: "", signature: sign("") })).toBe(false);
  expect(
    check({ key: Buffer.alloc(0), signature: sign(Buffer.alloc(0)) }),
  ).toBe(false);
  expect(check({ key: Buffer.from("secret"), signature: sign("secret") })).toBe(
    true,
  );
});
