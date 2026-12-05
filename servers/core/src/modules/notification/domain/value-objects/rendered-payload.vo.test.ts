import { expect, test } from "bun:test";

import {
  renderTemplate,
  renderText,
  restoreSecrets,
} from "./rendered-payload.vo";

test("substitutes every occurrence, spaced or not", () => {
  expect(renderText("Hi {{name}}, bye {{ name }}", { name: "Ada" })).toBe(
    "Hi Ada, bye Ada",
  );
});

test("refuses to render a variable it was not given", () => {
  expect(() => renderText("Hi {{name}}", {})).toThrow(
    'Template variable "name" was not supplied',
  );
});

test("a value with $ patterns in it is substituted as written", () => {
  expect(renderText("Hi {{name}}", { name: "Ana $& $$ $1 $` $'" })).toBe(
    "Hi Ana $& $$ $1 $` $'",
  );
  expect(
    restoreSecrets("Use {{password}}", { password: "a$$b$&c" }, new Set()),
  ).toBe("Use a$$b$&c");
});

test("renders an email subject and body", () => {
  expect(
    renderTemplate(
      {
        channel: "email",
        subject: "Your {{product}} account",
        body: "Sign in with {{password}}.",
        secrets: [],
        variables: [],
      },
      { password: "hunter2", product: "Tagaroa" },
    ),
  ).toEqual({
    payload: {
      subject: "Your Tagaroa account",
      body: "Sign in with hunter2.",
      variables: [],
    },
    secrets: null,
  });
});

test("a declared secret stays a placeholder in the payload and travels apart", () => {
  const rendered = renderTemplate(
    {
      channel: "email",
      subject: "Your {{product}} account",
      body: "Address: {{email}}\nTemporary password: {{password}}",
      secrets: ["password"],
      variables: [],
    },
    {
      email: "ada@tagaroa.com",
      password: "hunter2-hunter2",
      product: "Tagaroa",
    },
  );

  // What is safe to keep: the shape of the message, with the credential's place
  // visible and its value absent.
  expect(rendered.payload).toEqual({
    subject: "Your Tagaroa account",
    body: "Address: ada@tagaroa.com\nTemporary password: {{password}}",
    variables: [],
  });
  expect(rendered.payload.body).not.toContain("hunter2-hunter2");
  expect(rendered.secrets).toEqual({ password: "hunter2-hunter2" });
});

test("a secret in the subject is withheld from it too", () => {
  expect(
    renderTemplate(
      {
        channel: "email",
        subject: "Code {{code}}",
        body: "Code {{code}}",
        secrets: ["code"],
        variables: [],
      },
      { code: "123456" },
    ).payload.subject,
  ).toBe("Code {{code}}");
});

test("a secret the caller never supplied leaves nothing to withhold", () => {
  expect(
    renderTemplate(
      {
        channel: "sms",
        subject: null,
        body: "Nothing secret here",
        secrets: ["password"],
        variables: [],
      },
      {},
    ).secrets,
  ).toBeNull();
});

test("keeps a WhatsApp template name intact and orders its parameters", () => {
  expect(
    renderTemplate(
      {
        channel: "whatsapp",
        subject: null,
        body: "account_issued",
        secrets: [],
        variables: ["name", "password"],
      },
      { name: "Ada", password: "hunter2" },
    ),
  ).toEqual({
    payload: {
      subject: null,
      body: "account_issued",
      variables: ["Ada", "hunter2"],
    },
    secrets: null,
  });
});

test("refuses a WhatsApp secret, whose parameters are positional", () => {
  expect(() =>
    renderTemplate(
      {
        channel: "whatsapp",
        subject: null,
        body: "account_issued",
        secrets: ["password"],
        variables: ["password"],
      },
      { password: "hunter2" },
    ),
  ).toThrow("A WhatsApp template cannot carry a secret variable");
});

// Positional: a gap would hand every later value to the wrong placeholder.
test("refuses a WhatsApp send missing one of its ordered values", () => {
  expect(() =>
    renderTemplate(
      {
        channel: "whatsapp",
        subject: null,
        body: "account_issued",
        secrets: [],
        variables: ["name", "email"],
      },
      { email: "ada@example.com" },
    ),
  ).toThrow('Template variable "name" was not supplied');
});

test("an SMS carries no subject even when the row has one", () => {
  expect(
    renderTemplate(
      {
        channel: "sms",
        subject: "ignored",
        body: "Code {{code}}",
        secrets: [],
        variables: [],
      },
      { code: "123456" },
    ).payload.subject,
  ).toBeNull();
});

test("a placeholder named like an Object member is a variable, not the prototype's", () => {
  expect(() => renderText("Hi {{toString}}", {})).toThrow(
    'Template variable "toString" was not supplied',
  );
  expect(renderText("Hi {{constructor}}", { constructor: "Ada" })).toBe(
    "Hi Ada",
  );
});

test("restoring secrets leaves someone's {{constructor}} as written", () => {
  expect(restoreSecrets("Hi {{constructor}}", {}, new Set(["password"]))).toBe(
    "Hi {{constructor}}",
  );
});

/** Enqueue, then send: what the recipient reads. */
const delivered = (
  body: string,
  secrets: string[],
  variables: Record<string, string>,
) => {
  const rendered = renderTemplate(
    { body, channel: "email", secrets, subject: null, variables: [] },
    variables,
  );
  return restoreSecrets(
    rendered.payload.body,
    rendered.secrets ?? {},
    new Set(["password"]),
  );
};

test("a name that reads {{password}} is a name, not the password's slot", () => {
  // Anyone may set their own display name; a reissued password then went out
  // in place of it too, since the stored text could not tell the two apart.
  expect(
    delivered("Hi {{name}}, your password: {{password}}", ["password"], {
      name: "{{password}}",
      password: "hunter2-hunter2",
    }),
  ).toBe("Hi {{password}}, your password: hunter2-hunter2");
});

test("a value that reads like a code-owned secret does not wedge the send", () => {
  // No secret is held, so the send-time pass refused the "{{password}}" it
  // found, on every attempt, until the message failed.
  expect(delivered("Hi {{name}}", [], { name: "{{ password }}" })).toBe(
    "Hi {{ password }}",
  );
});

test("values that run together into a placeholder are refused at enqueue", () => {
  // Neither half reads like a placeholder; side by side they are the
  // password's slot, and the send-time pass would fill it.
  expect(() =>
    delivered(
      "Hi {{first}}{{last}}, your password: {{password}}",
      ["password"],
      {
        first: "{{pass",
        last: "word}}",
        password: "hunter2-hunter2",
      },
    ),
  ).toThrow("run together");
});

// Positional parameters go to Meta as text: `Object.prototype`'s function
// would otherwise be sent as "function Object() { [native code] }".
test("a WhatsApp parameter is never read from Object.prototype", () => {
  const whatsapp = (variables: Record<string, string>) =>
    renderTemplate(
      {
        body: "account_issued",
        channel: "whatsapp",
        secrets: [],
        subject: null,
        variables: ["constructor"],
      },
      variables,
    );
  expect(() => whatsapp({})).toThrow(
    'Template variable "constructor" was not supplied',
  );
  expect(whatsapp({ constructor: "Ada" }).payload.variables).toEqual(["Ada"]);
});
