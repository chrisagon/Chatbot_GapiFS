export interface BotFile {
  name: string;
  uri: string; // Gemini File API URI
  mimeType: string;
  gcsPath?: string;
  localPath?: string;
  firestoreFileId?: string;
  chunks?: number;
  uploadedAt: string;
  size?: number;
  contentBase64?: string;
  isAvailable?: boolean;
  isIrrecoverable?: boolean;
  error?: string;
}

export interface BotSubject {
  name: string;
  workspaceId?: string;
  ownerUid?: string;
  files: BotFile[];
  createdAt: string;
  updatedAt?: string;
}

export interface AuditLog {
  id: string;
  workspaceId?: string;
  ownerUid?: string;
  actorUid?: string;
  timestamp: string;
  user: string;
  action: string;
  target: string;
  details: string;
}

export interface DatabaseState {
  subjects: BotSubject[];
  auditLogs?: AuditLog[];
}

export type WorkspaceStatus = "active" | "suspended";

export interface Workspace {
  id: string;
  ownerUid: string;
  ownerEmail?: string;
  slug: string;
  displayName: string;
  status: WorkspaceStatus;
  publicQueryEnabled: boolean;
  apiKeyRequired: boolean;
  apiKeyHash?: string;
  apiKeyHint?: string;
  isLegacy: boolean;
  subjectCount?: number;
  fileCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  workspaceId?: string;
  isSuperAdmin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SessionResponse {
  user: UserProfile;
  workspace: Workspace | null;
  needsOnboarding: boolean;
  legacyWorkspace: Workspace | null;
}

export interface AdminUserSummary {
  uid: string;
  displayName: string;
  email?: string;
  photoURL?: string;
  workspaceId?: string;
  isSuperAdmin: boolean;
  createdAt: string;
}

export interface AdminOverviewResponse {
  workspaces: Workspace[];
  users: AdminUserSummary[];
  admins: { uid: string; email?: string; createdAt: string }[];
  legacyStats: {
    subjectCount: number;
    fileCount: number;
  };
}

export interface QueryRequest {
  sujet: string;
  question: string;
  systemInstruction?: string;
}

export interface QueryResponse {
  answer: string;
  sources: {
    name: string;
    mimeType: string;
  }[];
  sujet: string;
  workspace?: string;
}
