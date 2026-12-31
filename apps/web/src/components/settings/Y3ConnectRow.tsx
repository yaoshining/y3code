import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  type AuthEnvironmentScope,
  type AuthGrantScope,
  type AuthPairingCredentialResult,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  parseY3ConnectEnrollmentLink,
  Y3_CONNECT_DEVICE_SUBJECT_PREFIX,
  Y3_CONNECT_PAIRING_SUBJECT,
  type Y3ConnectChange,
  type Y3ConnectEnrollmentTarget,
  type Y3ConnectProblem,
} from "@t3tools/contracts/y3Connect";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import { QrCodeIcon } from "lucide-react";
import { useId, useState } from "react";

import {
  pairingScopePreset,
  pairingScopeWarning,
  type AccessClientSession as ServerClientSessionRecord,
} from "@t3tools/client-runtime/environment-access";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { authEnvironment } from "~/state/auth";
import { refreshY3ConnectState, useY3ConnectState } from "~/state/desktopY3Connect";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { QRCodeSvg } from "../ui/qr-code";
import { Switch } from "../ui/switch";
import { resolveDesktopPairingUrl } from "./pairingUrls";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow } from "./settingsLayout";

const errors = {
  origin: msg("Enter an HTTPS server address without a path."),
  code: msg("Enter the one-time host binding code from your gateway."),
  gateway: msg("Could not reach a compatible Y3 Connect gateway at that address."),
  binding: msg("The gateway could not bind this host. Check the binding code and try again."),
  backend: msg("The local Y3 Code server is not ready."),
  environment: msg(
    "That address does not serve this environment. Check your gateway configuration.",
  ),
  tunnel: msg("The gateway could not reach this environment through the tunnel."),
  storage: msg("Could not save the host credential securely on this device."),
  policy: msg("Your organization's policy does not allow remote connections."),
  "disable-first": msg("Turn off Y3 Connect before changing servers."),
  "not-bound": msg("Bind this host to your Y3 Connect gateway first."),
  pending: msg("Recover or discard the saved enrollment before changing the assignment."),
  recovery: msg(
    "Could not recover the binding. If the gateway still shows it as pending, ask for a fresh link for the same assignment.",
  ),
} satisfies Record<Y3ConnectProblem, string>;

export function Y3ConnectRow({
  environmentId,
  canPair,
  scopes,
  sessions,
  lanAddress,
  managed,
}: {
  readonly environmentId: EnvironmentId;
  readonly canPair: boolean;
  readonly scopes: readonly AuthEnvironmentScope[];
  readonly sessions: readonly ServerClientSessionRecord[] | null;
  readonly lanAddress: string | null;
  readonly managed: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const result = useY3ConnectState();
  const state = result._tag === "Success" ? result.value : null;
  const [setup, setSetup] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Y3ConnectProblem | "ipc" | null>(null);
  const setting = useSearchableSetting()("y3-connect");
  const address = state?.serverOrigin ?? null;
  const publicAddress = state?.publicBaseUrl ?? address;
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const isBoundHere = state?.environmentId === environmentId;
  const enabled = state?.enabled === true && isBoundHere;
  const online = enabled && state.online;
  const pending = state?.pendingEnrollment;
  const change = async (input: Y3ConnectChange) => {
    const setY3Connect = window.desktopBridge?.setY3Connect;
    if (!setY3Connect || !readEnvironmentScope(environmentId, AuthEnvironmentMaintainScope)) return;
    setSaving(true);
    setError(null);
    try {
      const reply = await setY3Connect(input);
      if (reply.ok) {
        if (input.action !== "discard-pending") setSetup(false);
      } else {
        setError(reply.problem);
        if (reply.problem === "tunnel") setSetup(false);
      }
    } catch {
      setError("ipc");
    }
    setSaving(false);
    refreshY3ConnectState();
  };
  const openSetup = () => {
    setError(null);
    setSetup(true);
  };
  const actionProblem = error === "tunnel" && online ? null : error;
  const problem = actionProblem ?? (result._tag === "Failure" ? "ipc" : null) ?? state?.problem;
  const message =
    problem === "ipc"
      ? gt`Could not read or update Y3 Connect.`
      : problem === "tunnel" && enabled
        ? gt`The tunnel is offline. Y3 Code will try to reconnect.`
        : problem
          ? m(errors[problem])
          : null;

  return (
    <SettingsRow
      id={setting.id}
      title={setting.title}
      description={gt`Reach this environment through a Y3 Connect gateway you host.`}
      managed={state?.enabled ? undefined : managed}
      control={
        <Switch
          checked={enabled}
          disabled={saving || state === null || (!state.enabled && state.problem === "policy")}
          onCheckedChange={(checked) => {
            if (!checked) void change({ action: "disable" });
            else if (pending || address === null || !isBoundHere) openSetup();
            else void change({ action: "enable" });
          }}
          aria-label={gt`Enable Y3 Connect`}
        />
      }
    >
      {address !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all text-xs text-muted-foreground">
            {publicAddress !== address ? (
              <>
                <T>Gateway address</T>:{" "}
              </>
            ) : null}
            {address}
          </span>
          {!pending && !state?.enabled && state?.problem !== "policy" ? (
            <Button size="xs" variant="outline" disabled={saving} onClick={openSetup}>
              <T>Change server</T>
            </Button>
          ) : null}
        </div>
      )}
      {publicAddress !== null && publicAddress !== address && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all text-xs text-muted-foreground">
            <T>Public URL</T>: {publicAddress}
          </span>
          <Button size="xs" variant="outline" onClick={() => copyToClipboard(publicAddress)}>
            {isCopied ? gt`Copied` : gt`Copy address`}
          </Button>
        </div>
      )}
      {pending && state?.problem !== "policy" && (
        <Button size="xs" variant="outline" disabled={saving} onClick={openSetup}>
          <T>Resume host enrollment</T>
        </Button>
      )}
      {isBoundHere && sessions !== null ? <DeviceSummary sessions={sessions} /> : null}
      {online && publicAddress && canPair && pairingScopePreset("standard", scopes).length > 0 ? (
        <PairingQr
          key={JSON.stringify([publicAddress, lanAddress])}
          environmentId={environmentId}
          address={publicAddress}
          lanAddress={lanAddress}
          scopes={scopes}
        />
      ) : null}
      {message && !setup ? (
        <p role="status" className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
      {setup && (
        <HostEnrollmentDialog
          environmentId={environmentId}
          address={address}
          pending={pending}
          saving={saving}
          message={message}
          change={change}
          close={() => setSetup(false)}
        />
      )}
    </SettingsRow>
  );
}

function HostEnrollmentDialog({
  environmentId,
  address,
  pending,
  saving,
  message,
  change,
  close,
}: {
  readonly environmentId: EnvironmentId;
  readonly address: string | null;
  readonly pending: Y3ConnectEnrollmentTarget | undefined;
  readonly saving: boolean;
  readonly message: string | null;
  readonly change: (input: Y3ConnectChange) => Promise<void>;
  readonly close: () => void;
}) {
  const gt = useGT();
  const formId = useId();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [manual, setManual] = useState(false);
  const [serverOrigin, setServerOrigin] = useState(pending?.serverOrigin ?? address ?? "");
  const [entry, setEntry] = useState("");
  const [review, setReview] = useState<ReturnType<typeof parseY3ConnectEnrollmentLink>>(null);
  const [invalid, setInvalid] = useState<"link" | "environment" | null>(null);
  const [discard, setDiscard] = useState(false);
  const clear = () => {
    setEntry("");
    setReview(null);
    setInvalid(null);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Set up Y3 Connect</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Enroll this computer with a gateway you trust. Pairing a phone or browser is a
              separate step.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>
                <T>This host's environment ID</T>
              </span>
              <code className="break-all">{environmentId}</code>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => copyToClipboard(environmentId)}
              >
                {isCopied ? gt`Copied` : gt`Copy environment ID`}
              </Button>
            </div>
            {pending && (
              <section className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
                <p className="font-medium">
                  <T>Saved enrollment</T>
                </p>
                <EnrollmentTarget target={pending} />
                <p className="text-xs text-muted-foreground">
                  <T>
                    If the gateway accepted the request but its reply was lost, recover with the
                    saved credential. No link or code is needed.
                  </T>
                </p>
                {discard ? (
                  <>
                    <p className="text-xs text-warning">
                      <T>
                        Discarding removes the saved credential from this device only. If the
                        gateway already accepted it, you may lose access to that host assignment.
                      </T>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={saving}
                        onClick={() => setDiscard(false)}
                      >
                        <T>Keep enrollment</T>
                      </Button>
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={saving}
                        onClick={() => {
                          setDiscard(false);
                          void change({ action: "discard-pending" });
                        }}
                      >
                        <T>Discard saved credential</T>
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={saving || pending.environmentId !== environmentId}
                      onClick={() => void change({ action: "recover" })}
                    >
                      <T>Recover enrollment</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => setDiscard(true)}
                    >
                      <T>Discard…</T>
                    </Button>
                  </div>
                )}
              </section>
            )}
            <form
              id={formId}
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (saving) return;
                if (review) {
                  const { serverOrigin, bindingCode, environmentId, publicBaseUrl } = review;
                  void change({
                    action: "bind",
                    serverOrigin,
                    bindingCode,
                    assignment: { environmentId, publicBaseUrl },
                  });
                } else if (manual) {
                  void change({ action: "bind", serverOrigin, bindingCode: entry });
                } else {
                  const assignment = parseY3ConnectEnrollmentLink(entry);
                  if (!assignment) setInvalid("link");
                  else if (assignment.environmentId !== environmentId) setInvalid("environment");
                  else {
                    setInvalid(null);
                    setReview(assignment);
                    setEntry("");
                  }
                }
              }}
            >
              {review ? (
                <section className="space-y-2 rounded-lg border border-border p-3 text-sm">
                  <p className="font-medium">
                    <T>Confirm the assignment</T>
                  </p>
                  <EnrollmentTarget target={review} />
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Confirm only if you recognize this HTTPS gateway and the assigned URL. The
                      one-time code expires after ten minutes.
                    </T>
                  </p>
                </section>
              ) : (
                <>
                  {manual ? (
                    <label className="block space-y-1.5 text-sm">
                      <span>
                        <T>Server address</T>
                      </span>
                      <Input
                        type="url"
                        required
                        autoComplete="url"
                        placeholder="https://connect.example.com"
                        value={serverOrigin}
                        onChange={(event) => setServerOrigin(event.target.value)}
                        disabled={saving}
                      />
                    </label>
                  ) : null}
                  <label className="block space-y-1.5 text-sm">
                    <span>{manual ? gt`Host binding code` : gt`Host enrollment link`}</span>
                    <Input
                      type="password"
                      required
                      autoComplete="off"
                      value={entry}
                      onChange={(event) => {
                        setEntry(event.target.value);
                        setInvalid(null);
                      }}
                      disabled={saving}
                    />
                  </label>
                  {!manual ? (
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Ask the gateway operator for an enrollment link for this environment ID.
                        Paste the link here instead of opening it in a browser.
                      </T>
                    </p>
                  ) : null}
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      clear();
                      setManual(!manual);
                    }}
                  >
                    {manual ? gt`Use an enrollment link` : gt`Enter a code manually`}
                  </Button>
                </>
              )}
              {invalid ? (
                <p role="alert" className="text-sm text-destructive">
                  {invalid === "link"
                    ? gt`Paste a valid Y3 Connect host enrollment link.`
                    : gt`This enrollment link names a different environment.`}
                </p>
              ) : null}
              {message ? (
                <p role="alert" className="text-sm text-destructive">
                  {message}
                </p>
              ) : null}
            </form>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={review ? clear : close}
          >
            {review ? gt`Back` : gt`Cancel`}
          </Button>
          <Button type="submit" form={formId} disabled={saving}>
            {saving
              ? gt`Connecting…`
              : review || manual
                ? gt`Bind and enable`
                : gt`Review enrollment`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function EnrollmentTarget({ target }: { readonly target: Y3ConnectEnrollmentTarget }) {
  return (
    <dl className="space-y-1 text-xs">
      <div>
        <dt className="text-muted-foreground">
          <T>Gateway address</T>
        </dt>
        <dd dir="ltr" className="break-all font-mono">
          {target.serverOrigin}
        </dd>
      </div>
      {target.publicBaseUrl ? (
        <div>
          <dt className="text-muted-foreground">
            <T>Assigned public URL</T>
          </dt>
          <dd dir="ltr" className="break-all font-mono">
            {target.publicBaseUrl}
          </dd>
        </div>
      ) : null}
      <div>
        <dt className="text-muted-foreground">
          <T>Environment ID</T>
        </dt>
        <dd dir="ltr" className="break-all font-mono">
          {target.environmentId}
        </dd>
      </div>
    </dl>
  );
}

function DeviceSummary({ sessions }: { readonly sessions: readonly ServerClientSessionRecord[] }) {
  const gt = useGT();
  const devices = new Map<string, boolean>();
  for (const session of sessions) {
    const key = session.subject.startsWith(Y3_CONNECT_DEVICE_SUBJECT_PREFIX)
      ? session.subject
      : session.subject === Y3_CONNECT_PAIRING_SUBJECT && session.method === "bearer-access-token"
        ? session.sessionId
        : null;
    if (key !== null) devices.set(key, devices.get(key) === true || session.connected);
  }
  const paired = devices.size;
  const online = [...devices.values()].filter(Boolean).length;
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">
        {gt`Paired: ${{ paired }} · Online: ${{ online }}`}
      </p>
      {paired > 0 ? (
        <div aria-hidden className="flex max-w-56 flex-wrap gap-0.5">
          {Array.from({ length: paired }, (_, index) => (
            <span
              key={index}
              data-online={index < online ? "true" : undefined}
              className="h-1.5 min-w-1.5 flex-1 rounded-xs bg-muted data-[online=true]:bg-success"
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PairingQr({
  environmentId,
  address,
  lanAddress,
  scopes,
}: {
  readonly environmentId: EnvironmentId;
  readonly address: string;
  readonly lanAddress: string | null;
  readonly scopes: readonly AuthEnvironmentScope[];
}) {
  const gt = useGT();
  const m = useMessages();
  const mint = useAtomCommand(authEnvironment.createPairingCredential, { reportFailure: false });
  const [pairing, setPairing] = useState<{
    readonly credential: AuthPairingCredentialResult;
    readonly address: string;
    readonly lan: boolean;
    readonly scopes: readonly AuthGrantScope[];
  } | null>(null);
  const [target, setTarget] = useState<{ readonly endpoint: string; readonly lan: boolean } | null>(
    null,
  );
  const [preset, setPreset] = useState<"read-only" | "standard" | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const selected = preset ? pairingScopePreset(preset, scopes) : [];
  const choose = (endpoint: string, lan: boolean) => {
    setTarget({ endpoint, lan });
    setPreset(null);
    setPairing(null);
    setFailed(false);
  };
  const showQr = async () => {
    if (
      !target ||
      selected.length === 0 ||
      !readEnvironmentScope(environmentId, AuthAccessWriteScope) ||
      !selected.every((scope) => readEnvironmentScope(environmentId, scope))
    )
      return;
    setPending(true);
    setFailed(false);
    const result = await mint({
      environmentId,
      input: { scopes: selected, purpose: "y3-connect" },
    });
    setPending(false);
    if (result._tag === "Success") {
      setPairing({
        credential: result.value,
        address: target.endpoint,
        lan: target.lan,
        scopes: selected,
      });
      setTarget(null);
    } else setFailed(true);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="xs"
          variant="outline"
          disabled={pending}
          onClick={() => choose(address, false)}
        >
          <QrCodeIcon />
          <T>Show pairing QR code</T>
        </Button>
        {lanAddress !== null && (
          <Button
            size="xs"
            variant="outline"
            disabled={pending}
            onClick={() => choose(lanAddress, true)}
          >
            <QrCodeIcon />
            <T>Pair a LAN route</T>
          </Button>
        )}
      </div>
      {target ? (
        <section className="space-y-2 rounded-lg border border-border p-3 text-xs">
          <p className="font-medium">
            <T>Choose device permissions</T>
          </p>
          <p className="break-all font-mono" dir="ltr">
            {target.endpoint}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant={preset === "read-only" ? "default" : "outline"}
              aria-pressed={preset === "read-only"}
              disabled={pending || pairingScopePreset("read-only", scopes).length === 0}
              onClick={() => setPreset("read-only")}
            >
              <T>Read only</T>
            </Button>
            <Button
              size="xs"
              variant={preset === "standard" ? "default" : "outline"}
              aria-pressed={preset === "standard"}
              disabled={pending}
              onClick={() => setPreset("standard")}
            >{gt({ context: "standard permission preset" })`Standard`}</Button>
          </div>
          {selected.length > 0 ? (
            <p className="break-words font-mono">{selected.join(", ")}</p>
          ) : null}
          {selected.map((scope) => {
            const warning = pairingScopeWarning(scope, m);
            return warning ? (
              <p className="text-warning" key={scope}>
                {warning}
              </p>
            ) : null;
          })}
          <Button
            size="xs"
            disabled={pending || selected.length === 0}
            onClick={() => void showQr()}
          >
            <T>Create pairing QR code</T>
          </Button>
        </section>
      ) : null}
      {failed ? (
        <p role="alert" className="text-xs text-destructive">
          {gt`Could not create a pairing URL.`}
        </p>
      ) : null}
      {pairing && <PairingCode {...pairing} />}
    </div>
  );
}

function PairingCode({
  address,
  credential,
  lan,
  scopes,
}: {
  readonly address: string;
  readonly credential: AuthPairingCredentialResult;
  readonly lan: boolean;
  readonly scopes: readonly AuthGrantScope[];
}) {
  const gt = useGT();
  const now = useNowSecond();
  if (DateTime.toEpochMillis(credential.expiresAt) <= now)
    return (
      <p className="text-xs text-muted-foreground">
        <T>Pairing code expired.</T>
      </p>
    );
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {lan
          ? gt`On a trusted local network, open the saved environment in the mobile app, choose Add route, then scan this code.`
          : gt`Scan this one-time code in the mobile app.`}
      </p>
      <p className="break-all font-mono text-xs" dir="ltr">
        {address}
      </p>
      <p className="break-words font-mono text-xs">{scopes.join(", ")}</p>
      <QRCodeSvg
        value={resolveDesktopPairingUrl(address, credential.credential)}
        title={lan ? gt`LAN pairing QR code` : gt`Y3 Connect pairing QR code`}
        size={160}
        marginSize={4}
      />
    </div>
  );
}
