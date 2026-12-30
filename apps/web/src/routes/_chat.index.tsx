import { workspaceAreaProps } from "../lib/workspaceFocus";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "../env";
import { NoProjectsHero } from "../components/NoProjectsHero";
import { sortScopedProjectsForSidebar } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import {
  readProject,
  useAllEnvironmentShellsBootstrapped,
  useVisibleThreadShells,
} from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironment,
} from "../state/environments";
import { expectsPrimaryEnvironment, useEnvironmentShellHasSnapshot } from "../state/shell";
import { useNonBotProjects, useNonBotThreads } from "../y3-bots/state";
import { isY3ConnectGatewayApp } from "../y3ConnectEntry";

const PRIMARY_STARTUP_TIMEOUT_MS = 5_000;

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();
  const { machine } = Route.useSearch();
  const focused = environments.find(({ environmentId }) => environmentId === machine);

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <IndexDraftLanding key={focused?.environmentId ?? ""} focused={focused} />;
}

function IndexDraftLanding({
  focused,
}: {
  readonly focused?: ReturnType<typeof useEnvironments>["environments"][number] | undefined;
}) {
  const projects = useNonBotProjects();
  const threads = useNonBotThreads(useVisibleThreadShells());
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const focusedReady = useEnvironmentShellHasSnapshot(focused?.environmentId ?? null);
  const primary = usePrimaryEnvironment();
  const primaryHasSnapshot = useEnvironmentShellHasSnapshot(primary?.environmentId ?? null);
  const connected = useConnectedEnvironmentIds();
  const handleNewThread = useNewThreadHandler();
  const router = useRouter();
  // Read at effect time; this page can stay mounted while the router is already navigating away.
  const isStillOnIndex = useEffectEvent(() => router.state.location.pathname === "/");
  const startedAttemptRef = useRef<number | null>(null);
  const [startState, setStartState] = useState({ failed: false, retryRequest: 0 });

  // A linked machine's cache can beat primary discovery. Bound the wait in case
  // discovery fails before the primary even has a connection state.
  const [deadline] = useState(() => deadlineAfter(PRIMARY_STARTUP_TIMEOUT_MS));
  const phase = primary?.connection.phase ?? "available";
  const starting = phase === "available" || phase === "connecting";
  const waitingForPrimary =
    focused === undefined &&
    !bootstrapped &&
    !primaryHasSnapshot &&
    (starting || phase === "connected") &&
    expectsPrimaryEnvironment();
  const timedOut = useDeadlinePassed(waitingForPrimary ? deadline : null);

  const recentProjects = sortScopedProjectsForSidebar(
    projects.filter(
      (project) =>
        project.archivedAt == null &&
        (focused === undefined || project.environmentId === focused.environmentId),
    ),
    threads,
    "updated_at",
  );
  // Keep the primary's cached projects usable while it connects. If every
  // machine is offline, preserve the existing recency order.
  const availableProject = recentProjects.find(
    (project) =>
      connected.includes(project.environmentId) ||
      (starting && project.environmentId === primary?.environmentId),
  );
  const mostRecentProject =
    waitingForPrimary && !timedOut ? null : (availableProject ?? recentProjects[0] ?? null);
  const attempt = startState.retryRequest;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a draft thread in the most recent project and navigates to it while still on the index
  useEffect(() => {
    // Starting a draft after the user has left would replace the page they picked.
    if (mostRecentProject === null || startedAttemptRef.current === attempt || !isStillOnIndex()) {
      return;
    }
    const projectRef = scopeProjectRef(mostRecentProject.environmentId, mostRecentProject.id);
    if (readProject(projectRef) === null) {
      return;
    }
    startedAttemptRef.current = attempt;
    void handleNewThread(projectRef, { replace: true })
      .then((opened) => {
        if (opened === null) {
          setStartState((state) => ({ ...state, retryRequest: state.retryRequest + 1 }));
        }
      })
      .catch(() => {
        setStartState((state) => ({ ...state, failed: true }));
      });
  }, [attempt, handleNewThread, mostRecentProject]);

  if (mostRecentProject !== null) {
    return startState.failed ? (
      <DraftStartError
        onRetry={() => {
          setStartState((state) => ({
            failed: false,
            retryRequest: state.retryRequest + 1,
          }));
        }}
      />
    ) : null;
  }
  // A pending environment cannot prove the workspace is empty.
  if (focused && !focusedReady) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden">
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>{focused.label}</EmptyTitle>
            <EmptyDescription>
              {focused.connection.phase === "offline" ? <T>Offline</T> : <T>Connecting…</T>}
            </EmptyDescription>
            <div className="mt-5">
              <Button size="sm" render={<Link to="/settings/connections" />}>
                <T>Open Environments</T>
              </Button>
            </div>
          </EmptyHeader>
        </Empty>
      </SidebarInset>
    );
  }
  return bootstrapped || focusedReady ? (
    <NoProjectsHero environmentId={focused?.environmentId} />
  ) : null;
}

function DraftStartError({ onRetry }: { readonly onRetry: () => void }) {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`);
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>Couldn’t start a new thread</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>The project is still available. Try opening the draft again.</T>
          </EmptyDescription>
          <div className="mt-5 flex justify-center">
            <Button size="sm" onClick={onRetry}>
              <RefreshIcon size="md" />
              <T>Try again</T>
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/")({
  validateSearch: (search: Record<string, unknown>) =>
    isY3ConnectGatewayApp && typeof search.machine === "string" && search.machine
      ? { machine: EnvironmentId.make(search.machine) }
      : {},
  component: ChatIndexRouteView,
});
