import { expect, test } from "bun:test";

import { formatSetupKey, setupKeyFromTotpUri } from "./totp";

test("reads and formats the manual key from a TOTP enrollment URI", () => {
  const uri =
    "otpauth://totp/Tagaroa:ana%40tagaroa.test?secret=JBSWY3DPEHPK3PXP&issuer=Tagaroa";

  expect(setupKeyFromTotpUri(uri)).toBe("JBSWY3DPEHPK3PXP");
  expect(formatSetupKey("JBSWY3DPEHPK3PXP")).toBe("JBSW Y3DP EHPK 3PXP");
});

test("refuses malformed or non-TOTP setup links", () => {
  expect(setupKeyFromTotpUri("https://tagaroa.test/?secret=ABCDEF")).toBeNull();
  expect(setupKeyFromTotpUri("not a url")).toBeNull();
  expect(
    setupKeyFromTotpUri("otpauth://totp/Tagaroa?secret=not-valid"),
  ).toBeNull();
  expect(
    setupKeyFromTotpUri(
      "otpauth://hotp/Tagaroa?secret=JBSWY3DPEHPK3PXP&counter=0",
    ),
  ).toBeNull();
});

test("strips padding and spaces and upper-cases the key, so it matches what an app shows", () => {
  expect(
    setupKeyFromTotpUri("otpauth://totp/Tagaroa?secret=jbsw%20y3dp%3D%3D"),
  ).toBe("JBSWY3DP");
  // A secret that is nothing but padding is no secret.
  expect(
    setupKeyFromTotpUri("otpauth://totp/Tagaroa?secret=%3D%3D"),
  ).toBeNull();
  expect(setupKeyFromTotpUri("otpauth://totp/Tagaroa")).toBeNull();
  // A short tail stays its own group rather than being dropped.
  expect(formatSetupKey("ABCDEF")).toBe("ABCD EF");
});
