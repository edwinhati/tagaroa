import { describe, expect, test } from "bun:test";

import { parseUserAgent } from "./session-device";

describe("parseUserAgent", () => {
  test("returns unknown for empty", () => {
    expect(parseUserAgent(null)).toEqual({
      browser: null,
      platform: null,
      label: "Unknown device",
    });
  });

  test("Chrome on macOS", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    expect(parseUserAgent(ua)).toEqual({
      browser: "chrome",
      platform: "apple",
      label: "Chrome on macOS",
    });
  });

  test("Safari on iPhone", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(parseUserAgent(ua)).toEqual({
      browser: "safari",
      platform: "apple",
      label: "Safari on iPhone",
    });
  });

  test("Chrome on Windows", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    expect(parseUserAgent(ua)).toEqual({
      browser: "chrome",
      platform: "windows",
      label: "Chrome on Windows",
    });
  });

  test("Edge on Windows", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0";
    expect(parseUserAgent(ua)).toEqual({
      browser: "edge",
      platform: "windows",
      label: "Edge on Windows",
    });
  });

  test("Firefox on Android", () => {
    const ua =
      "Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0";
    expect(parseUserAgent(ua)).toEqual({
      browser: "firefox",
      platform: "android",
      label: "Firefox on Android",
    });
  });

  test("Edge on Android, which also says Chrome", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.0.0";
    expect(parseUserAgent(ua).label).toBe("Edge on Android");
  });

  test("Edge on iPhone, which also says Safari", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/120.0.0.0 Mobile/15E148 Safari/604.1";
    expect(parseUserAgent(ua).label).toBe("Edge on iPhone");
  });

  test("Chrome on iPhone, which names itself CriOS", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1";
    expect(parseUserAgent(ua)).toEqual({
      browser: "chrome",
      platform: "apple",
      label: "Chrome on iPhone",
    });
  });

  test("Firefox on iPad, which names itself FxiOS", () => {
    const ua =
      "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/121.0 Mobile/15E148 Safari/605.1.15";
    expect(parseUserAgent(ua)).toEqual({
      browser: "firefox",
      platform: "apple",
      label: "Firefox on iPad",
    });
  });

  test("a known browser on an unknown platform is named alone", () => {
    const ua =
      "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0";
    expect(parseUserAgent(ua)).toEqual({
      browser: "firefox",
      platform: null,
      label: "Firefox",
    });
  });

  test("an unrecognised agent shows itself trimmed; past 48 characters it is cut to 45 and …", () => {
    expect(parseUserAgent("  curl/8.4.0  ")).toEqual({
      browser: null,
      platform: null,
      label: "curl/8.4.0",
    });
    const long = `bot/${"x".repeat(60)}`;
    const { label } = parseUserAgent(long);
    expect(label).toBe(`${long.slice(0, 45)}…`);
    expect(parseUserAgent("x".repeat(48)).label).toBe("x".repeat(48));
    expect(parseUserAgent("x".repeat(49)).label).toBe(`${"x".repeat(45)}…`);
  });

  test("whitespace alone is an unknown device", () => {
    expect(parseUserAgent("   ").label).toBe("Unknown device");
  });
});
