import { expect, test } from "bun:test";

import { ChannelError } from "../../domain/errors/channel.error";
import { failed } from "./http-failure";

const refusal = async (status: number, body = "no") => {
  try {
    await failed("Resend", new Response(body, { status }));
  } catch (error) {
    return error as ChannelError;
  }
  throw new Error("failed() returned");
};

// A permanent refusal is never retried, so it is never billed twice; a
// transient one must be, or a message is lost to a blip.
test.each([
  [400, true],
  [401, true],
  [404, true],
  [422, true],
  [499, true],
  [408, false],
  [429, false],
  [500, false],
  [503, false],
])("HTTP %i is permanent: %p", async (status, permanent) => {
  const error = await refusal(status);
  expect(error).toBeInstanceOf(ChannelError);
  expect(error.permanent).toBe(permanent);
});

test("the provider's answer is kept, cut to 500 characters", async () => {
  const error = await refusal(400, "x".repeat(800));
  expect(error.message).toBe(
    `Resend refused the message (400): ${"x".repeat(500)}`,
  );
});
