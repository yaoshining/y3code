import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { AdapterError, requireThat } from "./protocol.js";

const ownerOnly = (stat) => (stat.mode & 0o077) === 0 && stat.uid === process.getuid();

export function openState(directory) {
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
    return {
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
