import { attemptAuth } from "@repo/shell/attempt-auth";
import { ImpersonationNotice } from "@repo/shell/impersonation-notice";
import { isImpersonating, operatorOf } from "@repo/shell/session-state";
import { Spinner } from "@repo/ui/components/spinner";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";

import { AuthShell, Panel, ScreenHeading } from "../components/auth-shell";
import { ChoosePasswordStep } from "../components/choose-password-step";
import { HandBackStep } from "../components/hand-back-step";
import { SignInStep } from "../components/sign-in-step";
import { TwoFactorStep } from "../components/two-factor-step";
import { authClient, postSignInTarget } from "../lib/auth-client";
import { signedOAuthQuery } from "../lib/oauth";
import { sessionQueryOptions, signInDestination } from "../lib/session";

const SecureAccountStep = lazy(async () => {
  const module = await import("../components/secure-account-step");
  return { default: module.SecureAccountStep };
});

function SecureAccountFallback() {
  return (
    <AuthShell>
      <ScreenHeading title="Secure your account">
        Preparing authenticator setup.
      </ScreenHeading>
      <Panel>
        <div
          className="gap-2 py-4 text-sm flex items-center text-muted-foreground"
          role="status"
        >
          <Spinner aria-hidden="true" data-icon="inline-start" />
          Loading security setup…
        </div>
      </Panel>
    </AuthShell>
  );
}

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "Sign in · Tagaroa" }] }),
  validateSearch: (search: Record<string, unknown>) => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    const session =
      await context.queryClient.ensureQueryData(sessionQueryOptions);
    const destination = signInDestination(session);
    // Another app (NetBird) sent the person here to sign in; they go back there.
    const oauthQuery = signedOAuthQuery();

    if (destination.to === "workspace" && !oauthQuery) {
      const target = postSignInTarget(search.redirect);
      // Without VITE_POST_SIGNIN_URL the target falls back to "/", which is this
      // page: bouncing there would loop, so the form renders instead.
      if (new URL(target, window.location.href).href !== window.location.href) {
        throw redirect({ href: target });
      }
    }

    // Someone who signed in earlier and left before choosing a password comes
    // back to the second step, with no memory of what they typed.
    return {
      // The steps below are the person's to finish, so an operator acting as
      // them is refused each one and needs the way back instead.
      impersonated: isImpersonating(session) ? operatorOf(session) : undefined,
      initialDestination: destination.to,
      oauthQuery,
    };
  },
  component: SignInPage,
});

function SignInPage() {
  const { impersonated } = Route.useRouteContext();
  return (
    <>
      <SignIn />
      {impersonated ? <ImpersonationNotice operator={impersonated} /> : null}
    </>
  );
}

/**
 * One page, two steps. An admin-issued password is replaced before the
 * workspace is reachable, and since that password was just typed into the form
 * below, the second step does not ask for it again.
 */
function SignIn() {
  const { redirect } = Route.useSearch();
  const { initialDestination, oauthQuery } = Route.useRouteContext();

  // null while the credentials step is showing. Otherwise the temporary password
  // to change away from, empty when we did not see it being typed.
  const [step, setStep] = useState<
    | "sign-in"
    | "choose-password"
    | "two-factor"
    | "secure-account"
    | "hand-back"
  >(
    initialDestination === "choose-password"
      ? "choose-password"
      : initialDestination === "secure-account"
        ? "secure-account"
        : initialDestination === "workspace" && oauthQuery
          ? "hand-back"
          : "sign-in",
  );
  const [temporaryPassword, setTemporaryPassword] = useState("");
  // The password typed on this page (sign-in or the one just chosen), so
  // authenticator setup does not ask for it again. Memory only.
  const [password, setPassword] = useState("");
  // Signed session token from sign-in's `set-auth-token` header. Used when the
  // browser dropped the cross-origin Set-Cookie and change-password has no
  // cookie session yet.
  const [sessionToken, setSessionToken] = useState("");

  function leaveForWorkspace() {
    if (oauthQuery) setStep("hand-back");
    else window.location.assign(postSignInTarget(redirect));
  }

  if (step === "hand-back" && oauthQuery) {
    return <HandBackStep query={oauthQuery} />;
  }
  if (step === "two-factor") {
    return <TwoFactorStep onDone={leaveForWorkspace} />;
  }
  if (step === "secure-account") {
    return (
      <Suspense fallback={<SecureAccountFallback />}>
        <SecureAccountStep
          onDone={leaveForWorkspace}
          password={password || undefined}
        />
      </Suspense>
    );
  }
  if (step === "choose-password") {
    return (
      <ChoosePasswordStep
        sessionToken={sessionToken}
        temporaryPassword={temporaryPassword}
        onDone={async (chosenPassword, renewedToken) => {
          setPassword(chosenPassword);
          setSessionToken(renewedToken);
          // The password is changed whatever this read says. One that fails
          // leaves for the workspace, which sends them back here if it must:
          // this form would only refuse the old password.
          const { data } = await attemptAuth(
            () =>
              authClient.getSession(
                renewedToken
                  ? {
                      fetchOptions: {
                        headers: { Authorization: `Bearer ${renewedToken}` },
                      },
                    }
                  : undefined,
              ),
            "",
          );
          if (signInDestination(data).to === "secure-account") {
            setStep("secure-account");
          } else {
            leaveForWorkspace();
          }
        }}
      />
    );
  }
  return (
    <SignInStep
      onTemporaryPassword={(password, token) => {
        setTemporaryPassword(password);
        setSessionToken(token);
        setStep("choose-password");
      }}
      onTwoFactor={() => setStep("two-factor")}
      onDone={(session, typedPassword) => {
        if (typedPassword) setPassword(typedPassword);
        // The session the step just read from the cookie: reading it again here
        // could fail, and leave a signed-in person on this form with nothing said.
        if (signInDestination(session).to === "secure-account") {
          setStep("secure-account");
        } else {
          leaveForWorkspace();
        }
      }}
    />
  );
}
