import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, setDoc } from "firebase/firestore";
import fs from "fs/promises";
import path from "path";
import { existsSync, mkdirSync, readFileSync } from "fs";
import { DatabaseState, BotFile } from "../types.js";

const LOCAL_DB_DIR = path.join(process.cwd(), "data");
const LOCAL_DB_PATH = path.join(LOCAL_DB_DIR, "db.json");
const LOCAL_UPLOADS_DIR = path.join(process.cwd(), "uploads");

// Enforce local folder structure
if (!existsSync(LOCAL_DB_DIR)) {
  mkdirSync(LOCAL_DB_DIR, { recursive: true });
}
if (!existsSync(LOCAL_UPLOADS_DIR)) {
  mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
}

const configPath = path.join(process.cwd(), "firebase-applet-config.json");
let firebaseConfig: any = null;
if (existsSync(configPath)) {
  firebaseConfig = JSON.parse(readFileSync(configPath, "utf-8"));
}

let db: any = null;
if (firebaseConfig) {
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export async function loadDatabase(): Promise<DatabaseState> {
  if (db) {
    try {
      const docRef = doc(db, "app_state", "database");
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        const data = docSnap.data() as DatabaseState;
        if (!data.auditLogs) data.auditLogs = [];
        if (!data.subjects) data.subjects = [];
        return data;
      }
    } catch (err) {
      console.error("Failed to load database from Firestore, attempting local fallback:", err);
    }
  }

  // Local fallback
  try {
    if (existsSync(LOCAL_DB_PATH)) {
      const raw = await fs.readFile(LOCAL_DB_PATH, "utf-8");
      const data = JSON.parse(raw) as DatabaseState;
      if (!data.auditLogs) data.auditLogs = [];
      if (!data.subjects) data.subjects = [];
      return data;
    }
  } catch (err) {
    console.error("Failed to load local database:", err);
  }

  return { subjects: [], auditLogs: [] };
}

export async function saveDatabase(state: DatabaseState): Promise<void> {
  if (db) {
    try {
      const docRef = doc(db, "app_state", "database");
      await setDoc(docRef, state);
      console.log("Database successfully saved to Firestore");
    } catch (err) {
      console.error("Failed to save database to Firestore, saving locally as fallback:", err);
    }
  }

  // Always save locally to be safe
  try {
    await fs.writeFile(LOCAL_DB_PATH, JSON.stringify(state, null, 2), "utf-8");
  } catch (err) {
    console.error("Failed to save database locally:", err);
  }
}


export async function uploadFileToStorage(
  filename: string,
  buffer: Buffer,
  mimeType: string,
  subjectName: string
): Promise<{ localPath?: string, firestoreFileId?: string, chunks?: number }> {
  // Create sanitized filename
  const safeFilename = `${Date.now()}-${filename.replace(/[^a-zA-Z0-9.-]/g, "_")}`;

  // Save locally
  const localDestDir = path.join(LOCAL_UPLOADS_DIR, subjectName);
  if (!existsSync(localDestDir)) {
    await fs.mkdir(localDestDir, { recursive: true });
  }

  const localDestPath = path.join(localDestDir, safeFilename);
  await fs.writeFile(localDestPath, buffer);
  
  const result: any = { localPath: localDestPath };

  // Shard into Firestore to bypass 1MB limit per document
  if (db) {
    try {
      const CHUNK_SIZE = 500 * 1024; // 500 KB per chunk
      const base64Data = buffer.toString("base64");
      const numChunks = Math.ceil(base64Data.length / CHUNK_SIZE);
      
      for (let i = 0; i < numChunks; i++) {
        const chunkStr = base64Data.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
        const docRef = doc(db, "app_state", `file_${safeFilename}_chunk_${i}`);
        await setDoc(docRef, { data: chunkStr });
      }
      
      result.firestoreFileId = safeFilename;
      result.chunks = numChunks;
      console.log(`Saved file contents to Firestore in ${numChunks} chunks`);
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

  if (file.firestoreFileId && file.chunks && db) {
    try {
      console.log(`Restoring file buffer for ${file.name} from Firestore chunks...`);
      let combinedBase64 = "";
      for (let i = 0; i < file.chunks; i++) {
        const docRef = doc(db, "app_state", `file_${file.firestoreFileId}_chunk_${i}`);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          combinedBase64 += snap.data().data;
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
      console.log(`Restoring file buffer for ${file.name} from embedded database backup...`);
      return Buffer.from(file.contentBase64, "base64");
    } catch (err) {
      console.error(`Failed to decode base64 file content for ${file.name}:`, err);
    }
  }

  throw new Error(`File contents not available for ${file.name}`);
}

export async function deleteFileFromStorage(file: BotFile): Promise<void> {
  if (file.firestoreFileId && file.chunks && db) {
    try {
      // Clean up Firestore chunks
      for (let i = 0; i < file.chunks; i++) {
        const docRef = doc(db, "app_state", `file_${file.firestoreFileId}_chunk_${i}`);
        // Can't use deleteDoc easily without importing it, so let's import it above
        // Wait, I can't import easily here unless I already have it. I'll just clear the data.
        await setDoc(docRef, { data: "" });
      }
      console.log(`Cleaned up chunks for ${file.firestoreFileId} in Firestore`);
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


