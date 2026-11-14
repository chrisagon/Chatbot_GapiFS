import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { existsSync } from "fs";
import {
  AuditLog,
  BotFile,
  BotSubject,
  Workspace,
} from "../types.js";
import {
  fsCreateDoc,
  fsDeleteDoc,
  fsGetDoc,
  fsListCollection,
  fsQueryByField,
  fsSetDoc,
} from "./firestoreRest.js";
import { AuthenticatedUser } from "./auth.js";
import { loadLegacyDatabase, saveLegacyDatabase } from "./storage.js";

const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "login",
  "logout",
  "auth",
  "u",
  "default",
  "legacy",
  "settings",
  "onboarding",
  "app",
  "public",
  "static",
  "assets",
  "sandbox",
  "health",
]);

const LOCAL_CACHE_PATH = path.join(process.cwd(), "data", "workspaces-cache.json");

interface PublicWorkspaceRoute {
  workspaceId: string;
  ownerUid: string;
  slug: string;
  status: "active" | "suspended";
  publicQueryEnabled: boolean;
  apiKeyRequired: boolean;
  apiKeyHash?: string;
  subjectNames?: string[];
  updatedAt: string;
}

interface PublicSubjectIndex {
  name: string;
  workspaceId: string;
  ownerUid: string;
  files: BotFile[];
  updatedAt: string;
}

interface LocalWorkspaceCache {
  routes: Record<string, PublicWorkspaceRoute>;
  subjects: Record<string, Record<string, PublicSubjectIndex>>;
}

async function readLocalCache(): Promise<LocalWorkspaceCache> {
  try {
    if (existsSync(LOCAL_CACHE_PATH)) {
      const raw = await fs.readFile(LOCAL_CACHE_PATH, "utf-8");
      return JSON.parse(raw) as LocalWorkspaceCache;
    }
  } catch {
    // ignore cache errors
  }
  return { routes: {}, subjects: {} };
}

async function writeLocalCache(cache: LocalWorkspaceCache): Promise<void> {
  try {
    await fs.writeFile(LOCAL_CACHE_PATH, JSON.stringify(cache, null, 2), "utf-8");
  } catch {
    // ignore cache write errors
  }
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function validateSlugFormat(
  slug: string,
  allowLegacy = false
): { valid: boolean; reason?: string } {
  if (!slug || slug.length < 3 || slug.length > 40) {
    return { valid: false, reason: "Le slug doit contenir entre 3 et 40 caractères." };
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return {
      valid: false,
      reason: "Utilisez uniquement des lettres minuscules, chiffres et tirets (sans tiret au début ou à la fin).",
    };
  }
  if (RESERVED_SLUGS.has(slug) && !(allowLegacy && slug === "legacy")) {
    return { valid: false, reason: `Le mot "${slug}" est réservé par le système.` };
  }
  return { valid: true };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export function generateRawApiKey(): { rawKey: string; hash: string; hint: string } {
  const rawKey = `gfs_live_${crypto.randomBytes(20).toString("hex")}`;
  return {
    rawKey,
    hash: hashApiKey(rawKey),
    hint: rawKey.slice(-4),
  };
}

export async function ensureUserDocuments(authUser: AuthenticatedUser): Promise<string | undefined> {
  const now = new Date().toISOString();
  const existingPublic = await fsGetDoc<{
    uid: string;
    displayName: string;
    photoURL?: string;
    workspaceId?: string;
    createdAt: string;
  }>(`users/${authUser.uid}`, authUser.idToken);

  const userPublic: Record<string, any> = {
    uid: authUser.uid,
    displayName: authUser.displayName || authUser.email.split("@")[0],
    createdAt: existingPublic?.createdAt || now,
    updatedAt: now,
  };
  if (authUser.photoURL) {
    userPublic.photoURL = authUser.photoURL;
  } else if (existingPublic?.photoURL) {
    userPublic.photoURL = existingPublic.photoURL;
  }
  if (existingPublic?.workspaceId) {
    userPublic.workspaceId = existingPublic.workspaceId;
  }

  await fsSetDoc(`users/${authUser.uid}`, userPublic, authUser.idToken);
  await fsSetDoc(
    `users/${authUser.uid}/private/info`,
    {
      uid: authUser.uid,
      email: authUser.email,
      lastLoginAt: now,
    },
    authUser.idToken
  );

  return existingPublic?.workspaceId;
}

export async function findUserWorkspace(
  authUser: AuthenticatedUser,
  knownWorkspaceId?: string
): Promise<Workspace | null> {
  if (knownWorkspaceId) {
    const ws = await fsGetDoc<Workspace>(`workspaces/${knownWorkspaceId}`, authUser.idToken);
    if (ws && !ws.isLegacy) return ws;
  }

  const owned = await fsQueryByField<Workspace>(
    "workspaces",
    "ownerUid",
    authUser.uid,
    authUser.idToken
  );
  const nonLegacy = owned.find((w) => !w.isLegacy);
  if (nonLegacy) {
    return nonLegacy;
  }
  return owned[0] || null;
}

export async function checkSlugAvailability(
  rawSlug: string,
  idToken: string
): Promise<{ available: boolean; normalized: string; reason?: string }> {
  const normalized = normalizeSlug(rawSlug);
  const format = validateSlugFormat(normalized, false);
  if (!format.valid) {
    return { available: false, normalized, reason: format.reason };
  }

  const existing = await fsGetDoc(`slugs/${normalized}`, idToken);
  if (existing) {
    return {
      available: false,
      normalized,
      reason: "Cette URL personnalisée est déjà utilisée par un autre espace.",
    };
  }
  return { available: true, normalized };
}

function stripBase64FromFile(file: BotFile): BotFile {
  const { contentBase64, ...rest } = file;
  return rest;
}

export async function syncPublicWorkspaceRoute(
  workspace: Workspace,
  subjects: BotSubject[],
  idToken: string
): Promise<void> {
  const routeDoc: PublicWorkspaceRoute = {
    workspaceId: workspace.id,
    ownerUid: workspace.ownerUid,
    slug: workspace.slug,
    status: workspace.status,
    publicQueryEnabled: workspace.publicQueryEnabled,
    apiKeyRequired: workspace.apiKeyRequired,
    subjectNames: subjects.map((s) => s.name),
    updatedAt: new Date().toISOString(),
  };
  if (workspace.apiKeyHash) {
    routeDoc.apiKeyHash = workspace.apiKeyHash;
  }

  await fsSetDoc(`public_workspaces/${workspace.slug}`, routeDoc, idToken);

  const cache = await readLocalCache();
  cache.routes[workspace.slug] = routeDoc;
  if (!cache.subjects[workspace.slug]) cache.subjects[workspace.slug] = {};
  for (const subj of subjects) {
    const key = subj.name.toLowerCase();
    cache.subjects[workspace.slug][key] = {
      name: subj.name,
      workspaceId: workspace.id,
      ownerUid: workspace.ownerUid,
      files: subj.files.map(stripBase64FromFile),
      updatedAt: routeDoc.updatedAt,
    };
  }
  await writeLocalCache(cache);
}

export async function syncPublicSubject(
  workspace: Workspace,
  subject: BotSubject,
  idToken: string
): Promise<void> {
  const key = subject.name.toLowerCase();
  const payload: PublicSubjectIndex = {
    name: subject.name,
    workspaceId: workspace.id,
    ownerUid: workspace.ownerUid,
    files: subject.files.map(stripBase64FromFile),
    updatedAt: new Date().toISOString(),
  };
  await fsSetDoc(`public_workspaces/${workspace.slug}/subjects/${key}`, payload, idToken);

  const cache = await readLocalCache();
  if (!cache.subjects[workspace.slug]) cache.subjects[workspace.slug] = {};
  cache.subjects[workspace.slug][key] = payload;
  await writeLocalCache(cache);
}

export async function deletePublicSubject(
  slug: string,
  subjectName: string,
  idToken: string
): Promise<void> {
  const key = subjectName.toLowerCase();
  await fsDeleteDoc(`public_workspaces/${slug}/subjects/${key}`, idToken);

  const cache = await readLocalCache();
  if (cache.subjects[slug]) {
    delete cache.subjects[slug][key];
    await writeLocalCache(cache);
  }
}

export async function createWorkspaceForUser(
  authUser: AuthenticatedUser,
  rawSlug: string,
  displayName: string
): Promise<Workspace> {
  const slug = normalizeSlug(rawSlug);
  const check = validateSlugFormat(slug, false);
  if (!check.valid) {
    throw new Error(check.reason || "Slug invalide.");
  }

  const cleanDisplayName = displayName.trim().slice(0, 80);
  if (!cleanDisplayName) {
    throw new Error("Nom de l'espace requis.");
  }

  const existingWs = await findUserWorkspace(authUser);
  if (existingWs && !existingWs.isLegacy) {
    throw new Error("Vous disposez déjà d'un espace de connaissances.");
  }

  const now = new Date().toISOString();
  const workspaceId = `ws_${authUser.uid.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24)}_${Date.now().toString(36)}`;

  const slugCreated = await fsCreateDoc(
    `slugs/${slug}`,
    {
      slug,
      workspaceId,
      ownerUid: authUser.uid,
      createdAt: now,
    },
    authUser.idToken
  );
  if (!slugCreated.created) {
    throw new Error("Ce slug vient d'être réservé. Choisissez-en un autre.");
  }

  const workspace: Workspace = {
    id: workspaceId,
    ownerUid: authUser.uid,
    ownerEmail: authUser.email,
    slug,
    displayName: cleanDisplayName,
    status: "active",
    publicQueryEnabled: true,
    apiKeyRequired: false,
    isLegacy: false,
    subjectCount: 0,
    fileCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await fsSetDoc(`workspaces/${workspaceId}`, workspace, authUser.idToken);
    await syncPublicWorkspaceRoute(workspace, [], authUser.idToken);

    const existingUser = await fsGetDoc<Record<string, any>>(
      `users/${authUser.uid}`,
      authUser.idToken
    );
    await fsSetDoc(
      `users/${authUser.uid}`,
      {
        uid: authUser.uid,
        displayName: existingUser?.displayName || authUser.displayName,
        ...(existingUser?.photoURL ? { photoURL: existingUser.photoURL } : {}),
        workspaceId,
        createdAt: existingUser?.createdAt || now,
        updatedAt: now,
      },
      authUser.idToken
    );

    await addWorkspaceAuditLog(
      workspace,
      authUser,
      "CREATE_WORKSPACE",
      slug,
      `Création de l'espace "${cleanDisplayName}" (/u/${slug})`
    );
  } catch (err) {
    await fsDeleteDoc(`slugs/${slug}`, authUser.idToken).catch(() => {});
    throw err;
  }

  return workspace;
}

export async function getWorkspaceBySlugForAuth(
  slug: string,
  authUser: AuthenticatedUser
): Promise<Workspace | null> {
  const normalized = normalizeSlug(slug);
  const slugIdx = await fsGetDoc<{ workspaceId: string }>(`slugs/${normalized}`, authUser.idToken);
  if (!slugIdx?.workspaceId) {
    if (normalized === "legacy" && authUser.isSuperAdmin) {
      return await bootstrapLegacyWorkspace(authUser);
    }
    return null;
  }
  const ws = await fsGetDoc<Workspace>(`workspaces/${slugIdx.workspaceId}`, authUser.idToken);
  if (!ws) return null;
  if (ws.ownerUid !== authUser.uid && !authUser.isSuperAdmin) {
    throw new Error("FORBIDDEN");
  }
  return ws;
}

export async function listWorkspaceSubjects(
  workspaceId: string,
  idToken: string,
  ownerUid?: string,
  callerUid?: string
): Promise<BotSubject[]> {
  let subjects: BotSubject[];
  if (ownerUid && callerUid && ownerUid === callerUid) {
    subjects = await fsQueryByField<BotSubject>(
      "subjects",
      "ownerUid",
      ownerUid,
      idToken,
      `workspaces/${workspaceId}`
    );
  } else {
    try {
      subjects = await fsListCollection<BotSubject>(
        `workspaces/${workspaceId}/subjects`,
        idToken
      );
    } catch {
      const ws = await fsGetDoc<Workspace>(`workspaces/${workspaceId}`, idToken);
      if (!ws) return [];
      const route = await fsGetDoc<PublicWorkspaceRoute>(`public_workspaces/${ws.slug}`, idToken);
      const names = route?.subjectNames || [];
      const loaded = await Promise.all(
        names.map((name) =>
          fsGetDoc<BotSubject>(
            `workspaces/${workspaceId}/subjects/${name.toLowerCase()}`,
            idToken
          )
        )
      );
      subjects = loaded.filter((s): s is BotSubject => Boolean(s));
    }
  }
  return subjects.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listWorkspaceAuditLogs(
  workspaceId: string,
  idToken: string,
  ownerUid?: string,
  callerUid?: string
): Promise<AuditLog[]> {
  let logs: AuditLog[];
  if (ownerUid && callerUid && ownerUid === callerUid) {
    logs = await fsQueryByField<AuditLog>(
      "auditLogs",
      "ownerUid",
      ownerUid,
      idToken,
      `workspaces/${workspaceId}`
    );
  } else {
    logs = await fsListCollection<AuditLog>(
      `workspaces/${workspaceId}/auditLogs`,
      idToken
    );
  }
  return logs.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 200);
}

export async function addWorkspaceAuditLog(
  workspace: Workspace,
  authUser: AuthenticatedUser,
  action: string,
  target: string,
  details: string
): Promise<void> {
  try {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 7)}`;
    const entry: AuditLog = {
      id,
      workspaceId: workspace.id,
      ownerUid: workspace.ownerUid,
      actorUid: authUser.uid,
      user: authUser.email,
      action: action.slice(0, 64),
      target: target.slice(0, 200),
      details: details.slice(0, 500),
      timestamp: new Date().toISOString(),
    };
    await fsSetDoc(
      `workspaces/${workspace.id}/auditLogs/${id}`,
      entry,
      authUser.idToken
    );

    if (workspace.isLegacy) {
      const legacy = await loadLegacyDatabase(authUser.idToken);
      if (!legacy.auditLogs) legacy.auditLogs = [];
      legacy.auditLogs.unshift(entry);
      if (legacy.auditLogs.length > 200) legacy.auditLogs = legacy.auditLogs.slice(0, 200);
      await saveLegacyDatabase(legacy, authUser.idToken);
    }
  } catch (err) {
    console.error("Failed to record workspace audit log:", err);
  }
}

export async function updateWorkspaceCounts(
  workspace: Workspace,
  subjects: BotSubject[],
  idToken: string
): Promise<Workspace> {
  const updated: Workspace = {
    ...workspace,
    subjectCount: subjects.length,
    fileCount: subjects.reduce((sum, s) => sum + (s.files?.length || 0), 0),
    updatedAt: new Date().toISOString(),
  };
  await fsSetDoc(`workspaces/${workspace.id}`, updated, idToken);
  await syncPublicWorkspaceRoute(updated, subjects, idToken);

  if (workspace.isLegacy) {
    const legacy = await loadLegacyDatabase(idToken);
    legacy.subjects = subjects;
    await saveLegacyDatabase(legacy, idToken);
  }

  return updated;
}

export async function bootstrapLegacyWorkspace(
  adminUser: AuthenticatedUser
): Promise<Workspace> {
  const existing = await fsGetDoc<Workspace>("workspaces/legacy", adminUser.idToken);
  if (existing) {
    return existing;
  }

  const legacyDb = await loadLegacyDatabase(adminUser.idToken);
  const subjects = legacyDb.subjects || [];
  const now = new Date().toISOString();

  await fsCreateDoc(
    "slugs/legacy",
    {
      slug: "legacy",
      workspaceId: "legacy",
      ownerUid: adminUser.uid,
      createdAt: now,
    },
    adminUser.idToken
  );

  const legacyWorkspace: Workspace = {
    id: "legacy",
    ownerUid: adminUser.uid,
    ownerEmail: adminUser.email,
    slug: "legacy",
    displayName: "Base Historique (Legacy)",
    status: "active",
    publicQueryEnabled: true,
    apiKeyRequired: false,
    isLegacy: true,
    subjectCount: subjects.length,
    fileCount: subjects.reduce((sum, s) => sum + (s.files?.length || 0), 0),
    createdAt: now,
    updatedAt: now,
  };

  await fsSetDoc("workspaces/legacy", legacyWorkspace, adminUser.idToken);

  for (const subj of subjects) {
    const key = subj.name.toLowerCase();
    const subjDoc: BotSubject = {
      name: subj.name,
      workspaceId: "legacy",
      ownerUid: adminUser.uid,
      files: (subj.files || []).map(stripBase64FromFile),
      createdAt: subj.createdAt || now,
      updatedAt: now,
    };
    await fsSetDoc(`workspaces/legacy/subjects/${key}`, subjDoc, adminUser.idToken);
    await syncPublicSubject(legacyWorkspace, subjDoc, adminUser.idToken);
  }

  for (const log of (legacyDb.auditLogs || []).slice(0, 50)) {
    const logId = (log.id || Math.random().toString(36).substring(2, 9)).replace(
      /[^a-zA-Z0-9_-]/g,
      ""
    );
    await fsSetDoc(
      `workspaces/legacy/auditLogs/${logId}`,
      {
        id: logId,
        workspaceId: "legacy",
        ownerUid: adminUser.uid,
        actorUid: adminUser.uid,
        user: (log.user || adminUser.email).slice(0, 254),
        action: (log.action || "LEGACY_LOG").slice(0, 64),
        target: (log.target || "legacy").slice(0, 200),
        details: (log.details || "Entrée historique").slice(0, 500),
        timestamp: log.timestamp || now,
      },
      adminUser.idToken
    );
  }

  await syncPublicWorkspaceRoute(legacyWorkspace, subjects, adminUser.idToken);
  return legacyWorkspace;
}

export async function renameWorkspaceSlug(
  workspace: Workspace,
  newRawSlug: string,
  authUser: AuthenticatedUser
): Promise<Workspace> {
  if (workspace.isLegacy) {
    throw new Error("Le slug de la base historique (legacy) ne peut pas être renommé.");
  }

  const newSlug = normalizeSlug(newRawSlug);
  if (newSlug === workspace.slug) return workspace;

  const check = validateSlugFormat(newSlug, false);
  if (!check.valid) {
    throw new Error(check.reason || "Slug invalide.");
  }

  const now = new Date().toISOString();
  const slugCreated = await fsCreateDoc(
    `slugs/${newSlug}`,
    {
      slug: newSlug,
      workspaceId: workspace.id,
      ownerUid: workspace.ownerUid,
      createdAt: now,
    },
    authUser.idToken
  );
  if (!slugCreated.created) {
    throw new Error("Ce slug est déjà utilisé par un autre espace.");
  }

  const oldSlug = workspace.slug;
  const subjects = await listWorkspaceSubjects(
    workspace.id,
    authUser.idToken,
    workspace.ownerUid,
    authUser.uid
  );

  const updatedWorkspace: Workspace = {
    ...workspace,
    slug: newSlug,
    updatedAt: now,
  };

  await fsSetDoc(`workspaces/${workspace.id}`, updatedWorkspace, authUser.idToken);
  await syncPublicWorkspaceRoute(updatedWorkspace, subjects, authUser.idToken);
  for (const subj of subjects) {
    await syncPublicSubject(updatedWorkspace, subj, authUser.idToken);
    await fsDeleteDoc(`public_workspaces/${oldSlug}/subjects/${subj.name.toLowerCase()}`, authUser.idToken).catch(() => {});
  }

  await fsDeleteDoc(`public_workspaces/${oldSlug}`, authUser.idToken).catch(() => {});
  await fsDeleteDoc(`slugs/${oldSlug}`, authUser.idToken).catch(() => {});

  const cache = await readLocalCache();
  delete cache.routes[oldSlug];
  delete cache.subjects[oldSlug];
  await writeLocalCache(cache);

  await addWorkspaceAuditLog(
    updatedWorkspace,
    authUser,
    "RENAME_SLUG",
    newSlug,
    `Changement d'URL personnalisée : /u/${oldSlug} -> /u/${newSlug}`
  );

  return updatedWorkspace;
}

export async function resolvePublicWorkspaceAndSubject(
  slug: string,
  subjectName: string
): Promise<{
  route: PublicWorkspaceRoute | null;
  subject: BotSubject | null;
}> {
  const normalizedSlug = normalizeSlug(slug);
  const subjectKey = subjectName.trim().toLowerCase();

  try {
    const route = await fsGetDoc<PublicWorkspaceRoute>(
      `public_workspaces/${normalizedSlug}`
    );
    if (route) {
      const subj = await fsGetDoc<PublicSubjectIndex>(
        `public_workspaces/${normalizedSlug}/subjects/${subjectKey}`
      );
      return {
        route,
        subject: subj
          ? {
              name: subj.name,
              workspaceId: subj.workspaceId,
              ownerUid: subj.ownerUid,
              files: subj.files || [],
              createdAt: subj.updatedAt,
              updatedAt: subj.updatedAt,
            }
          : null,
      };
    }
  } catch (err) {
    console.warn(`Firestore public lookup failed for ${normalizedSlug}, checking cache:`, err);
  }

  const cache = await readLocalCache();
  const cachedRoute = cache.routes[normalizedSlug] || null;
  const cachedSubj = cache.subjects[normalizedSlug]?.[subjectKey] || null;
  return {
    route: cachedRoute,
    subject: cachedSubj
      ? {
          name: cachedSubj.name,
          workspaceId: cachedSubj.workspaceId,
          ownerUid: cachedSubj.ownerUid,
          files: cachedSubj.files || [],
          createdAt: cachedSubj.updatedAt,
          updatedAt: cachedSubj.updatedAt,
        }
      : null,
  };
}
