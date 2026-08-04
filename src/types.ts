export interface BotFile {
  name: string;
  uri: string; // Gemini File API URI (e.g. "https://generativelanguage.googleapis.com/v1beta/files/...")
  mimeType: string;
  gcsPath?: string; // Google Cloud Storage object path (if stored in GCS)
  localPath?: string; // local file path (if stored locally as fallback)
  firestoreFileId?: string; // ID for firestore chunks
  chunks?: number; // Number of base64 chunks stored in Firestore
  uploadedAt: string;
  size?: number; // size in bytes
  contentBase64?: string; // Base64 representation of raw file content to survive server restarts and enable auto-healing
  isAvailable?: boolean; // Checks if physical representation is on server
  isIrrecoverable?: boolean; // Set when server fails to auto-heal/re-upload an expired file
  error?: string; // Detailed error message
}

export interface BotSubject {
  name: string; // e.g. "RH", "FESC"
  files: BotFile[];
  createdAt: string;
}

export interface DatabaseState {
  subjects: BotSubject[];
  auditLogs?: AuditLog[];
}

export interface AuditLog {
  id: string;
  timestamp: string;
  user: string;
  action: string;
  target: string;
  details: string;
}

export interface QueryRequest {
  sujet: string;
  question: string;
  temperature?: number;
  systemInstruction?: string;
}

export interface QueryResponse {
  answer: string;
  sources: {
    name: string;
    mimeType: string;
  }[];
}
