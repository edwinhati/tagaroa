import {
  SettingsGroup,
  SettingsLoading,
  SettingsRetry,
} from "@repo/shell/account-security";
import { authCall, isStaleSignIn } from "@repo/shell/attempt-auth";
import { authClient } from "@repo/shell/auth-client";
import { parseUserAgent } from "@repo/shell/session-device";
import { SessionDeviceMarks } from "@repo/shell/session-device-mark";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { relativeTime } from "@repo/ui/lib/relative-time";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

export async function readSessions() {
  const [listed, current] = await Promise.all([
    authCall(
      () => authClient.listSessions(),
      "Could not read your active sessions.",
    ),
    // A failed read must fail the list: taken as "no current session", it
    // offered "End" on this device and counted it among the others.
    authCall(
      () => authClient.getSession(),
      "Could not read your active sessions.",
    ),
  ]);
  return {
    currentToken: current?.session.token ?? null,
    sessions: listed ?? [],
  };
}

const SESSIONS_QUERY_KEY = ["account", "sessions"];

export function SessionsSection() {
  const queryClient = useQueryClient();
  const rowId = useId();
  const [message, setMessage] = useState("");
  const sessions = useQuery({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: readSessions,
    // Core lists sessions only to a recent sign-in; waiting cannot make it one.
    retry: (failures, error) => !isStaleSignIn(error) && failures < 3,
  });

  /** Ending sessions reports in one line under the list, either way. */
  const report = (done: string) => ({
    onMutate: () => setMessage(""),
    onError: (error: Error) => setMessage(error.message),
    onSuccess: () => {
      setMessage(done);
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });
  const revokeOne = useMutation({
    mutationFn: (token: string) =>
      authCall(
        () => authClient.revokeSession({ token }),
        "That session was not ended.",
      ),
    ...report("Session ended."),
  });
  const revokeOthers = useMutation({
    mutationFn: () =>
      authCall(
        () => authClient.revokeOtherSessions(),
        "Other sessions were not ended.",
      ),
    ...report("Other sessions ended."),
  });

  if (sessions.isPending) {
    return (
      <div className="gap-3 flex flex-col">
        <SettingsLoading label="Loading sessions…">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </SettingsLoading>
      </div>
    );
  }
  if (sessions.isError) {
    return (
      <div className="gap-3 flex flex-col">
        <SettingsRetry
          error={sessions.error}
          onRetry={() => void sessions.refetch()}
        />
      </div>
    );
  }

  const { currentToken } = sessions.data;
  const otherSessions = sessions.data.sessions.filter(
    (session) => session.token !== currentToken,
  ).length;

  return (
    <div className="gap-3 flex flex-col">
      {sessions.data.sessions.length === 0 ? (
        <SettingsGroup>
          <div className="gap-3 p-3.5 flex flex-col">
            <p className="text-[0.8125rem] text-muted-foreground" role="status">
              No sessions to show.
            </p>
            <Button
              className="self-start"
              onClick={() => void sessions.refetch()}
              size="sm"
              type="button"
              variant="outline"
            >
              Reload
            </Button>
          </div>
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup>
            <ul>
              {sessions.data.sessions.map((session) => (
                <SessionRow
                  busy={revokeOne.isPending}
                  current={session.token === currentToken}
                  ending={
                    revokeOne.isPending && revokeOne.variables === session.token
                  }
                  id={`${rowId}-${session.id}`}
                  key={session.id}
                  onEnd={() => revokeOne.mutate(session.token)}
                  session={session}
                />
              ))}
            </ul>
          </SettingsGroup>

          {message ? (
            <p
              aria-live="polite"
              className="px-0.5 text-[0.8125rem] text-muted-foreground"
              role="status"
            >
              {message}
            </p>
          ) : null}

          {otherSessions > 0 ? (
            <Button
              className="self-start"
              disabled={revokeOthers.isPending}
              onClick={() => revokeOthers.mutate()}
              size="sm"
              type="button"
              variant="outline"
            >
              {revokeOthers.isPending ? "Ending…" : "End other sessions"}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

type ListedSession = Awaited<
  ReturnType<typeof readSessions>
>["sessions"][number];

/**
 * One signed-in device. Its End button is named by the row it sits in, so a
 * list of them reads "End Chrome on macOS …" rather than "End, End, End".
 */
export function SessionRow({
  busy,
  current,
  ending,
  id,
  onEnd,
  session,
}: {
  /** A session is being ended; one at a time. */
  busy: boolean;
  current: boolean;
  /** This is the session being ended. */
  ending: boolean;
  id: string;
  onEnd: () => void;
  session: ListedSession;
}) {
  const parsed = parseUserAgent(session.userAgent);
  const ip = session.ipAddress?.trim();

  return (
    <li className="gap-3 px-3.5 py-3 flex items-center justify-between border-b border-border/70 last:border-b-0">
      <div className="min-w-0 gap-2.5 flex items-start">
        <SessionDeviceMarks
          browser={parsed.browser}
          platform={parsed.platform}
        />
        <div className="min-w-0">
          <p className="text-sm font-medium leading-snug" id={`${id}-device`}>
            {parsed.label}
            {current ? (
              <span className="font-normal text-muted-foreground">
                {" "}
                · this device
              </span>
            ) : null}
          </p>
          <p
            className="mt-0.5 text-[0.8125rem] text-muted-foreground tabular-nums"
            id={`${id}-seen`}
          >
            {ip ? `${ip} · ` : ""}
            {relativeTime(session.updatedAt)}
          </p>
        </div>
      </div>
      {current ? null : (
        <Button
          aria-labelledby={`${id}-end ${id}-device ${id}-seen`}
          className="shrink-0"
          disabled={busy}
          id={`${id}-end`}
          onClick={onEnd}
          size="sm"
          type="button"
          variant="ghost"
        >
          {ending ? "Ending…" : "End"}
        </Button>
      )}
    </li>
  );
}
