import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { frame } from "./source.js";
export async function native(mode, target) {
  if (mode === "sqlite") {
    const { DatabaseSync } = await import("node:sqlite");
    const connection = new DatabaseSync(target, { readOnly: true });
    try {
      const rows = connection
        .prepare(
          "SELECT type, name, sql FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all();
      return frame(
        rows.map((row) => ({
          id: row.name,
          role: row.type,
          label: row.name,
          state: row.sql,
          actions: ["query"],
        })),
        "SQLite schema",
      );
    } finally {
      connection.close();
    }
  }
  if (process.platform !== "darwin")
    throw Error(mode + " requires macOS with Swift installed");
  const script = fileURLToPath(new URL("./apple.swift", import.meta.url));
  const { stdout } = await promisify(execFile)(
    "swift",
    [script, mode, target],
    { timeout: 60000, maxBuffer: 1048576 },
  );
  return stdout;
}
