import { describe, expect, test } from "bun:test";

import { channelOf, isProviderName } from "./carrier.vo";

describe("carrier", () => {
  test("names each provider's channel", () => {
    expect(channelOf("resend")).toBe("email");
    expect(channelOf("twilio")).toBe("sms");
    expect(channelOf("meta")).toBe("whatsapp");
  });

  test("knows only the providers it carries", () => {
    for (const provider of ["resend", "twilio", "meta"]) {
      expect(isProviderName(provider)).toBe(true);
    }
    // A webhook path segment is untrusted: channel names, credential names and
    // inherited object keys are not providers.
    for (const value of ["whatsapp", "email", "", "constructor", "__proto__"]) {
      expect(isProviderName(value)).toBe(false);
    }
  });
});
