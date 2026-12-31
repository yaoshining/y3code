import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  filterWorktreeAudit,
  groupWorktreeAudit,
  isWorktreeConfirmationCurrent,
  mergeWorktreeAudits,
  planWorktreeRemoval,
  reconcileWorktreeRemoval,
  summarizeWorktreeAudit,
  summarizeWorktreeRemoval,
  worktreeRemoval,
} from "./worktreeAudit.logic";
import { auditFixture, auditFixtureTime } from "./worktreeAudit.testFixtures";

const first = EnvironmentId.make("first");
const second = EnvironmentId.make("second");

it("keeps identical Git identities on separate machines and does not turn unknown sizes into known totals", () => {
  const repeated = auditFixture(1);
  const dirty = auditFixture(2, {
    state: "blocked",
    blockers: ["ignored_files"],
    confirmationToken: null,
    sizeBytes: null,
    lastUsedAt: auditFixtureTime,
  });
  const rows = mergeWorktreeAudits([
    {
      environmentId: first,
      environmentLabel: "Local",
      audit: { scannedAt: auditFixtureTime, rows: [dirty, repeated], complete: false },
    },
    {
      environmentId: second,
      environmentLabel: "Remote",
      audit: { scannedAt: auditFixtureTime, rows: [repeated], complete: true },
    },
  ]);
  expect(new Set(rows.map(({ key }) => key)).size).toBe(3);
  expect(summarizeWorktreeAudit(rows, false)).toMatchObject({
    complete: false,
    totals: {
      all: { bytes: 2048, count: 3, unknown: 1 },
      blocked: { bytes: 0, count: 1, unknown: 1 },
    },
  });
  expect(
    filterWorktreeAudit(rows, {
      environmentId: second,
      state: "eligible",
      search: "fix/1 code",
    }).map(({ environmentId }) => environmentId),
  ).toEqual([second]);
  expect(groupWorktreeAudit(rows, "size")[0]?.rows.map(({ row }) => row.name)).toEqual([
    "fix-1",
    "fix-2",
  ]);
  expect(groupWorktreeAudit(rows, "idle")[0]?.rows.map(({ row }) => row.name)).toEqual([
    "fix-2",
    "fix-1",
  ]);
});

it("keeps confirmation and partial results scoped to the originally selected environment", () => {
  const rows = Array.from({ length: 21 }, (_unused, index) => auditFixture(index + 1));
  const entries = mergeWorktreeAudits([
    {
      environmentId: first,
      environmentLabel: "Local",
      audit: { scannedAt: auditFixtureTime, rows, complete: true },
    },
    {
      environmentId: second,
      environmentLabel: "Remote",
      audit: { scannedAt: auditFixtureTime, rows: rows.slice(0, 1), complete: true },
    },
  ]).flatMap((entry) => worktreeRemoval(entry) ?? []);
  const [entry] = entries;
  if (!entry) throw new Error("Expected fixture");
  const groups = planWorktreeRemoval([...entries, entry]);
  expect(
    groups.map(({ environmentId, batches }) => [
      environmentId,
      batches.map((batch) => batch.length),
    ]),
  ).toEqual([
    [first, [20, 1]],
    [second, [1]],
  ]);
  const [local, remote] = groups;
  const [firstBatch, nextBatch] = local?.batches ?? [];
  const [remoteBatch] = remote?.batches ?? [];
  if (!firstBatch || !nextBatch || !remoteBatch) throw new Error("Expected batches");
  expect(
    isWorktreeConfirmationCurrent([entry], new Map(remoteBatch.map((item) => [item.key, item]))),
  ).toBe(false);
  expect(
    isWorktreeConfirmationCurrent(
      [entry],
      new Map([
        [
          entry.key,
          {
            ...entry,
            target: { ...entry.target, confirmationToken: `2.${entry.target.worktreeId}` },
          },
        ],
      ]),
    ),
  ).toBe(false);
  const results = [
    ...reconcileWorktreeRemoval(firstBatch, {
      results: [
        {
          worktreeId: entry.target.worktreeId,
          outcome: "removed",
          blockers: [],
          estimatedReclaimedBytes: 1024,
        },
      ],
    }),
    ...reconcileWorktreeRemoval(nextBatch, "not_attempted"),
    ...reconcileWorktreeRemoval(remoteBatch, {
      results: [
        {
          worktreeId: entry.target.worktreeId,
          outcome: "blocked",
          blockers: ["open_terminal"],
          estimatedReclaimedBytes: null,
        },
      ],
    }),
  ];
  expect(results.map(({ outcome }) => outcome)).toEqual([
    "removed",
    ...Array<string>(19).fill("unconfirmed"),
    "not_attempted",
    "blocked",
  ]);
  expect(summarizeWorktreeRemoval(results)).toEqual({
    removed: 1,
    remaining: 21,
    reclaimed: 1024,
    unknown: false,
  });
});
