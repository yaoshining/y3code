import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { AdapterError, requireThat } from "./protocol.js";

const ownerOnly = (stat) => (stat.mode & 0o077) === 0 && stat.uid === process.getuid();

function smokeLedger(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS smoke_admission (slot INTEGER PRIMARY KEY, event_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS smoke_notices (marker TEXT PRIMARY KEY, intent TEXT NOT NULL, ts TEXT);
  `);
  const claimed = db.prepare("SELECT event_id FROM smoke_admission WHERE slot = 1");
  const claim = db.prepare("INSERT OR IGNORE INTO smoke_admission VALUES (1, ?)");
  const notice = db.prepare("SELECT intent, ts FROM smoke_notices WHERE marker = ?");
  const reserve = db.prepare("INSERT INTO smoke_notices VALUES (?, ?, NULL)");
  const confirm = db.prepare("UPDATE smoke_notices SET ts = ? WHERE marker = ? AND ts IS NULL");
  return Object.freeze({
    used: () => claimed.get() !== undefined,
    claim: (id) => claim.run(id).changes === 1,
    notice: (marker) => notice.get(marker),
    reserve: (marker, intent) => reserve.run(marker, intent),
    confirm: (marker, ts) =>
      requireThat(confirm.run(ts, marker).changes === 1, "state-write-failed"),
  });
}

export function openState(directory, { smoke = false } = {}) {
  let db;
  try {
    const dir = NodeFS.lstatSync(directory);
    requireThat(dir.isDirectory() && ownerOnly(dir), "unsafe-state-directory");
    const path = NodePath.join(directory, "adapter.sqlite");
    NodeFS.closeSync(
      NodeFS.openSync(
        path,
        NodeFS.constants.O_CREAT | NodeFS.constants.O_RDWR | NodeFS.constants.O_NOFOLLOW,
        0o600,
      ),
    );
    const file = NodeFS.lstatSync(path);
    requireThat(file.isFile() && file.nlink === 1 && ownerOnly(file), "unsafe-state-file");
    db = new NodeSqlite.DatabaseSync(path);
    db.exec(`
      PRAGMA locking_mode = EXCLUSIVE;
      PRAGMA journal_mode = DELETE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS mappings (
        key TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL,
        channel TEXT,
        record TEXT NOT NULL,
        UNIQUE (scope, channel)
      );
      COMMIT;
    `);
    const get = db.prepare("SELECT record FROM mappings WHERE key = ?");
    const byChannel = db.prepare("SELECT record FROM mappings WHERE scope = ? AND channel = ?");
    const put = db.prepare(`INSERT INTO mappings (key, scope, channel, record) VALUES (?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET channel = excluded.channel, record = excluded.record`);
    const ledger = smoke ? smokeLedger(db) : undefined;
    return {
      ...(ledger ? { ledger } : {}),
      get: (key) => JSON.parse(get.get(key)?.record ?? "null"),
      byChannel: (scope, channel) => JSON.parse(byChannel.get(scope, channel)?.record ?? "null"),
      put: (row) => {
        try {
          put.run(row.key, row.scope, row.channelId ?? null, JSON.stringify(row));
        } catch {
          throw new AdapterError("state-write-failed");
        }
      },
      close: () => db.close(),
    };
  } catch (error) {
    db?.close();
    if (error instanceof AdapterError) throw error;
    throw new AdapterError("state-unavailable");
  }
}
