import { openDB, type IDBPDatabase } from "idb";
import type { WorkspaceDoc } from "../types";
import { parseWorkspace } from "./schema";

const DB_NAME = "resultant-vector-calculator";
const DB_VERSION = 1;
const STORE_NAME = "workspaces";

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      },
    });
  }
  return dbPromise;
}

/** Loads and validates workspaces. Unreadable rows are skipped, not fatal. */
export async function loadStoredWorkspaces(): Promise<WorkspaceDoc[]> {
  const db = await getDb();
  const rows = (await db.getAll(STORE_NAME)) as unknown[];
  const workspaces: WorkspaceDoc[] = [];
  for (const row of rows) {
    try {
      workspaces.push(parseWorkspace(row));
    } catch {
      // A corrupt row should not prevent the rest of the library from loading.
    }
  }
  workspaces.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return workspaces;
}

export async function saveStoredWorkspaces(workspaces: WorkspaceDoc[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  await tx.store.clear();
  for (const workspace of workspaces) {
    await tx.store.put(workspace);
  }
  await tx.done;
}
