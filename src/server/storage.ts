import fs from "fs/promises";
import path from "path";
import { existsSync, mkdirSync } from "fs";
import { DatabaseState, BotFile } from "../types.js";
import { fsGetDoc, fsSetDoc, isFirestoreConfigured } from "./firestoreRest.js";

const LOCAL_DB_DIR = path.join(process.cwd(), "data");
const LOCAL_DB_PATH = path.join(LOCAL_DB_DIR, "db.json");
const LOCAL_UPLOADS_DIR = path.join(process.cwd(), "uploads");

if (!existsSync(LOCAL_DB_DIR)) {
  mkdirSync(LOCAL_DB_DIR, { recursive: true });
}
if (!existsSync(LOCAL_UPLOADS_DIR)) {
  mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
}

export async function loadLegacyDatabase(idToken?: string): Promise<DatabaseState> {
  if (isFirestoreConfigured()) {
    try {
      const data = await fsGetDoc<DatabaseState>("app_state/database", idToken);
      if (data) {
        if (!data.auditLogs) data.auditLogs = [];
        if (!data.subjects) data.subjects = [];
        return data;
      }
    } catch (err) {
      console.error("Failed to load legacy database from Firestore, attempting local fallback:", err);
    }
  }

  try {
    if (existsSync(LOCAL_DB_PATH)) {
      const raw = await fs.readFile(LOCAL_DB_PATH, "utf-8");
      const data = JSON.parse(raw) as DatabaseState;
      if (!data.auditLogs) data.auditLogs = [];
      if (!data.subjects) data.subjects = [];
      return data;
    }
  } catch (err) {
    console.error("Failed to load local legacy database:", err);
  }

  return { subjects: [], auditLogs: [] };
}

export async function saveLegacyDatabase(state: DatabaseState, idToken?: string): Promise<void> {
  if (isFirestoreConfigured() && idToken) {
    try {
      await fsSetDoc("app_state/database", state, idToken);
    } catch (err) {
      console.error("Failed to save legacy database to Firestore, saving locally:", err);
    }
  }

  try {
    await fs.writeFile(LOCAL_DB_PATH, JSON.stringify(state, null, 2), "utf-8");
  } catch (err) {
    console.error("Failed to save legacy database locally:", err);
  }
}

export async function uploadFileToStorage(
  filename: string,
  buffer: Buffer,
  _mimeType: string,
  subjectName: string,
  workspaceId = "legacy",
  idToken?: string
): Promise<{ localPath?: string; firestoreFileId?: string; chunks?: number }> {
  const safeFilename = `${Date.now()}-${filename.replace(/[^a-zA-Z0-9.-]/g, "_")}`;
  const safeWorkspace = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeSubject = subjectName.replace(/[^a-zA-Z0-9_-]/g, "_");

  const localDestDir = path.join(LOCAL_UPLOADS_DIR, safeWorkspace, safeSubject);
  if (!existsSync(localDestDir)) {
    await fs.mkdir(localDestDir, { recursive: true });
  }

  const localDestPath = path.join(localDestDir, safeFilename);
  await fs.writeFile(localDestPath, buffer);

  const result: { localPath?: string; firestoreFileId?: string; chunks?: number } = {
    localPath: localDestPath,
  };

  if (isFirestoreConfigured() && idToken) {
    try {
      const CHUNK_SIZE = 500 * 1024;
      const base64Data = buffer.toString("base64");
      const numChunks = Math.ceil(base64Data.length / CHUNK_SIZE);

      for (let i = 0; i < numChunks; i++) {
        const chunkStr = base64Data.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
        await fsSetDoc(`app_state/file_${safeFilename}_chunk_${i}`, { data: chunkStr }, idToken);
      }

      result.firestoreFileId = safeFilename;
      result.chunks = numChunks;
    } catch (e: any) {
      console.error("Failed to save file contents to Firestore chunks:", e.message);
    }
  }

  return result;
}

export async function getFileBuffer(file: BotFile): Promise<Buffer> {
  if (file.localPath) {
    try {
      if (existsSync(file.localPath)) {
        return await fs.readFile(file.localPath);
      }
    } catch (err) {
      console.error(`Failed to read local file ${file.name}:`, err);
    }
  }

  if (file.firestoreFileId && file.chunks && isFirestoreConfigured()) {
    try {
      let combinedBase64 = "";
      for (let i = 0; i < file.chunks; i++) {
        const chunkDoc = await fsGetDoc<{ data?: string }>(
          `app_state/file_${file.firestoreFileId}_chunk_${i}`
        );
        if (chunkDoc && typeof chunkDoc.data === "string" && chunkDoc.data.length > 0) {
          combinedBase64 += chunkDoc.data;
        } else {
          throw new Error(`Missing chunk ${i}`);
        }
      }
      return Buffer.from(combinedBase64, "base64");
    } catch (err: any) {
      console.error(`Failed to load chunks for ${file.name} from Firestore:`, err.message);
    }
  }

  if (file.contentBase64) {
    try {
      return Buffer.from(file.contentBase64, "base64");
    } catch (err) {
      console.error(`Failed to decode base64 file content for ${file.name}:`, err);
    }
  }

  throw new Error(`File contents not available for ${file.name}`);
}

export async function deleteFileFromStorage(file: BotFile, idToken?: string): Promise<void> {
  if (file.firestoreFileId && file.chunks && isFirestoreConfigured() && idToken) {
    try {
      for (let i = 0; i < file.chunks; i++) {
        await fsSetDoc(
          `app_state/file_${file.firestoreFileId}_chunk_${i}`,
          { data: "" },
          idToken
        );
      }
    } catch (err) {
      console.error("Failed to clean up firestore chunks:", err);
    }
  }

  if (file.localPath) {
    try {
      if (existsSync(file.localPath)) {
        await fs.unlink(file.localPath);
      }
    } catch (err) {
      console.error(`Failed to delete local file ${file.localPath}:`, err);
    }
  }
}

export function isFileAvailable(file: BotFile): boolean {
  if (file.localPath && existsSync(file.localPath)) {
    return true;
  }
  if (file.firestoreFileId && file.chunks) {
    return true;
  }
  if (file.contentBase64) {
    return true;
  }
  return false;
}
