# Native Slack Code selector readiness (display-only preview)

References [Y3 #89](https://github.com/yaoshining/y3code/issues/89) and [draft #92](https://github.com/yaoshining/y3code/pull/92). This independent review note contains **no integration runtime**. It must not be interpreted as enabling Slack-to-Y3 task execution.

## Verified baseline

- At the reviewed #92 head `46a960d7564181037d3a75b3ff18fb9f07202fb8`, the isolated adapter workflow and applicable general CI checks completed successfully.
- #92 documents one private native Code channel smoke with fixed synthetic content, one isolated tool-free test run and a closed status. The test channels and temporary app/grants were manually removed/revoked. It was not a production installation and did not test the New Code Channel selector.
- The existing smoke starts from a particular top-level mention in a configured origin; it is not evidence that a user can select Y3 in Slack's own New Code Channel dialog. [Slack's lifecycle guide](https://docs.slack.dev/ai/slack-code/lifecycle/) distinguishes a mention received in a native Code channel that the app did not create. Do not create a second channel in that scenario.
- The Slack workspace app installation and selector eligibility are independent of a GitHub merge or an installed Y3 desktop build. The available connected chat tooling cannot inspect the workspace's installed-app manifest or prove eligibility. Use an owner-approved UI verification, not assumptions based on the successful prior smoke.

## Phase A — proposed manifest review (not installation)

App name: **Y3 Code Preview (display only)**. The description must make clear that this preview displays an inert demo and cannot start, modify or approve development tasks.

These are the minimal proposed manifest fields for owner review, not a registered app, token, or runnable configuration. Slack's actual validation and the workspace's approval policy remain authoritative.

| Area | Proposed declaration |
| --- | --- |
| Identity | Distinct preview app and bot display name |
| Native channel feature | `features.code_channels.enabled` true |
| Agent messaging presentation | Optional new `features.agent_view` with an explicitly display-only description; do not migrate an existing agent's view |
| Bot scope | `code_channels:manage` and `chat:write` only for the proposed native-channel/status surfaces, subject to workspace approval |
| Delivery | No event receiver, socket connection, public callback, command registration, or executable integration in this discovery phase |
| Distribution | Workspace-local test only; organization-wide distribution disabled |
| Y3 | No connector, provider, environment target, project, tool, credential, grant or remote execution |

Sources: [Code Channels](https://docs.slack.dev/ai/slack-code/), [manifest fields](https://docs.slack.dev/reference/app-manifest/), [Slack installation and selector UI](https://slack.com/help/articles/33076000248851-Work-with-AI-agents-in-Slack). The official manifest reference labels agent-view configuration optional; adding it is not proof that it controls selector eligibility. If Slack requires more than the proposed capability for discovery, stop for fresh review rather than request broad scopes.

## Phase B — owner-approved native UI demonstration

Run only in a dedicated test workspace or specifically approved private test context. No access to real project data, source code, credentials, artifacts, accounts or user prompts. A human operator checks the expected workspace/app identity and that the channel remains private and internal. Private membership snapshots cannot establish permanent control over retained history; therefore all displayed content must remain synthetic.

| Gate | Acceptance evidence |
| --- | --- |
| A1 | Approved preview app identity, scope review, and separate workspace-owner installation consent; no live Y3 connectivity |
| A2 | Desktop Home / Agent sessions / New opens the actual Slack agent selector and shows the exact preview identity; screenshot contains only synthetic labels |
| A3 | Owner selects it and creates exactly one private **native** Code channel (not a normal channel), then records the native-channel indicator and identifier privately |
| B1 | Optional, separately approved fixed display-only demonstration: human-operated status preview moves from processing to closed with one fixed synthetic completion notice; no task is launched |
| B2 | Repeating a fixture, stale context, unexpected member, wrong workspace, stop or revocation cannot cause further output; only the approved private destination is used |
| B3 | Human operator closes/archives the disposable test channel as agreed, withdraws the preview app grant if temporary, and records the result |
| B4 | The result explicitly distinguishes picker visibility from task execution. It does not claim production readiness, live stop handling or remote control |

An observed failure at A2 (not in picker) is an eligibility/discovery gap, not authorization to impersonate a listed app or change permissions. Do not try fallback routes into other workspaces. An observed failure at A3 is a native-channel integration gap. A previous #92 smoke is not a substitute for fresh UI evidence. 

## Offline review fixtures

[selector-display-only-fixtures.json](selector-display-only-fixtures.json) contains fictional event sequences and expected **display** outcomes only. A local abstract display-state model was used to compare all 11 expected sequences. This checks fixture consistency, not Slack, the current #92 implementation or any deployed service. The file has no executable logic and cannot call Slack or Y3. Its invariants prohibit channel creation and all task execution, approvals, remote tools, artifact disclosures and external calls.

Do not connect those fixtures to an execution transport. If a later demo needs status delivery, separate workspace-owner consent for just the isolated human-operated demo is required. There must be no persistent service, internet-facing endpoint or autonomous execution bridge. Production remote orchestration is not included in this review and remains out of scope.

## Decision packet before a real preview

The owner needs to confirm the exact disposable workspace or private test context, the distinct display-only preview identity, the narrow capabilities above, and whether the temporary app should be revoked after verification. Any additional capability requires a new scope review. No workspace/app change was performed by preparing this note.
