import express from "express";
import { createServer as createViteServer } from "vite";
import fs from "fs/promises";
import pathNode from "path";
import os from "os";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";
import {
  loadLegacyDatabase,
  uploadFileToStorage,
  getFileBuffer,
  deleteFileFromStorage,
  isFileAvailable,
} from "./src/server/storage.js";
import {
  AuthenticatedUser,
  requireFirebaseAuth,
  requireSuperAdmin,
} from "./src/server/auth.js";
import {
  addWorkspaceAuditLog,
  bootstrapLegacyWorkspace,
  checkSlugAvailability,
  createWorkspaceForUser,
  deletePublicSubject,
  ensureUserDocuments,
  findUserWorkspace,
  generateRawApiKey,
  getWorkspaceBySlugForAuth,
  hashApiKey,
  listWorkspaceAuditLogs,
  listWorkspaceSubjects,
  renameWorkspaceSlug,
  resolvePublicWorkspaceAndSubject,
  syncPublicSubject,
  syncPublicWorkspaceRoute,
  updateWorkspaceCounts,
} from "./src/server/workspaceService.js";
import { fsDeleteDoc, fsGetDoc, fsListCollection, fsSetDoc } from "./src/server/firestoreRest.js";
import { BotFile, BotSubject, Workspace } from "./src/types.js";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const upload = multer({ storage: multer.memoryStorage() });

interface AuthedRequest extends express.Request {
  authUser?: AuthenticatedUser;
}

// Lazy initialized Gemini Client
let genaiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!genaiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error(
        "GEMINI_API_KEY environment variable is required. Please set it in Settings > Secrets."
      );
    }
    genaiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return genaiClient;
}

async function checkIsGeminiFileExpired(ai: GoogleGenAI, fileUri: string): Promise<boolean> {
  if (!fileUri) return true;
  try {
    const fileId = fileUri.split("/files/").pop();
    if (!fileId) return true;
    await ai.files.get({ name: fileId });
    return false;
  } catch {
    return true;
  }
}

function getMimeType(filename: string, defaultMime: string): string {
  const ext = pathNode.extname(filename).toLowerCase();

  if (
    !defaultMime ||
    defaultMime === "application/octet-stream" ||
    defaultMime === "binary/octet-stream"
  ) {
    switch (ext) {
      case ".md":
      case ".markdown":
        return "text/markdown";
      case ".txt":
        return "text/plain";
      case ".html":
      case ".htm":
        return "text/html";
      case ".pdf":
        return "application/pdf";
      case ".csv":
        return "text/csv";
      case ".xml":
        return "text/xml";
      case ".json":
        return "application/json";
      case ".png":
        return "image/png";
      case ".jpg":
      case ".jpeg":
        return "image/jpeg";
      case ".gif":
        return "image/gif";
      case ".webp":
        return "image/webp";
      case ".mp3":
        return "audio/mp3";
      case ".wav":
        return "audio/wav";
      case ".mp4":
        return "video/mp4";
    }
  }

  if (ext === ".md" || ext === ".markdown") {
    return "text/markdown";
  }

  return defaultMime || "text/plain";
}

async function getSynchronizedFiles(
  ai: GoogleGenAI,
  subject: BotSubject
): Promise<{ filesToUse: BotFile[]; dbChanged: boolean }> {
  let dbChanged = false;
  const validFiles: BotFile[] = [];

  for (const file of subject.files || []) {
    const correctMime = getMimeType(file.name, file.mimeType || "");
    let forceReupload = false;
    if (file.mimeType !== correctMime) {
      file.mimeType = correctMime;
      dbChanged = true;
      forceReupload = true;
    }

    const expired = forceReupload || (await checkIsGeminiFileExpired(ai, file.uri));
    if (expired) {
      try {
        if (forceReupload && file.uri) {
          try {
            const fileId = file.uri.split("/files/").pop();
            if (fileId) {
              await ai.files.delete({ name: fileId });
            }
          } catch {
            // Safe to ignore
          }
        }

        const fileContent = await getFileBuffer(file);
        const tempPath = pathNode.join(
          os.tmpdir(),
          `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`
        );
        await fs.writeFile(tempPath, fileContent);

        const uploadRes = await ai.files.upload({
          file: tempPath,
          config: { mimeType: file.mimeType },
        });

        await fs.unlink(tempPath).catch(() => {});

        file.uri = uploadRes.uri || "";
        file.uploadedAt = new Date().toISOString();
        file.isIrrecoverable = false;
        file.error = undefined;

        dbChanged = true;
        validFiles.push(file);
      } catch (err: any) {
        console.error(`Failed to re-upload expired file [${file.name}]:`, err?.message || err);
        if (!file.isIrrecoverable) {
          file.isIrrecoverable = true;
          file.error = err?.message || "Fichier introuvable";
          dbChanged = true;
        }
      }
    } else {
      validFiles.push(file);
    }
  }

  return { filesToUse: validFiles, dbChanged };
}

function sanitizeSubjectsForClient(subjects: BotSubject[]): BotSubject[] {
  return subjects.map((sub) => ({
    ...sub,
    files: (sub.files || []).map((file) => {
      const { contentBase64: _c, ...rest } = file;
      return {
        ...rest,
        isAvailable: isFileAvailable(file),
      };
    }),
  }));
}

async function authorizeWorkspaceAccess(
  workspaceId: string,
  authUser: AuthenticatedUser
): Promise<Workspace> {
  const ws = await fsGetDoc<Workspace>(`workspaces/${workspaceId}`, authUser.idToken);
  if (!ws) {
    const err: any = new Error("Espace de connaissances introuvable.");
    err.status = 404;
    throw err;
  }
  if (ws.ownerUid !== authUser.uid && !authUser.isSuperAdmin) {
    const err: any = new Error("Accès refusé à cet espace de connaissances.");
    err.status = 403;
    throw err;
  }
  return ws;
}

// ==========================================
// 1. AUTHENTICATION & WORKSPACE RESOLUTION
// ==========================================

app.get("/api/auth/session", requireFirebaseAuth, async (req: AuthedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const knownWsId = await ensureUserDocuments(authUser);
    const workspace = await findUserWorkspace(authUser, knownWsId);

    let legacyWorkspace: Workspace | null = null;
    if (authUser.isSuperAdmin) {
      legacyWorkspace = await bootstrapLegacyWorkspace(authUser);
    }

    res.json({
      user: {
        uid: authUser.uid,
        email: authUser.email,
        displayName: authUser.displayName,
        photoURL: authUser.photoURL,
        workspaceId: workspace?.id,
        isSuperAdmin: authUser.isSuperAdmin,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      workspace,
      needsOnboarding: !workspace,
      legacyWorkspace,
    });
  } catch (err: any) {
    console.error("Session endpoint error:", err);
    res.status(500).json({ error: err.message || "Erreur de session Firebase." });
  }
});

app.get("/api/workspaces/check-slug", requireFirebaseAuth, async (req: AuthedRequest, res) => {
  try {
    const rawSlug = String(req.query.slug || "");
    const result = await checkSlugAvailability(rawSlug, req.authUser!.idToken);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/workspaces", requireFirebaseAuth, async (req: AuthedRequest, res) => {
  try {
    const { slug, displayName } = req.body;
    const workspace = await createWorkspaceForUser(
      req.authUser!,
      String(slug || ""),
      String(displayName || req.authUser!.displayName || "Mon Espace")
    );
    res.status(201).json(workspace);
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Impossible de créer l'espace." });
  }
});

app.get("/api/workspaces/by-slug/:slug", requireFirebaseAuth, async (req: AuthedRequest, res) => {
  try {
    const ws = await getWorkspaceBySlugForAuth(req.params.slug, req.authUser!);
    if (!ws) {
      return res.status(404).json({ error: "Espace de connaissances introuvable." });
    }
    const [subjects, auditLogs] = await Promise.all([
      listWorkspaceSubjects(ws.id, req.authUser!.idToken, ws.ownerUid, req.authUser!.uid),
      listWorkspaceAuditLogs(ws.id, req.authUser!.idToken, ws.ownerUid, req.authUser!.uid),
    ]);
    res.json({
      workspace: ws,
      subjects: sanitizeSubjectsForClient(subjects),
      auditLogs,
    });
  } catch (err: any) {
    if (err.message === "FORBIDDEN") {
      return res.status(403).json({
        error: "Vous n'avez pas l'autorisation d'accéder à cet espace.",
      });
    }
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/workspaces/:workspaceId", requireFirebaseAuth, async (req: AuthedRequest, res) => {
  try {
    const authUser = req.authUser!;
    let ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);

    if (ws.status === "suspended" && !authUser.isSuperAdmin) {
      return res.status(403).json({ error: "Cet espace est suspendu par un administrateur." });
    }

    const { displayName, publicQueryEnabled, slug } = req.body;

    if (typeof slug === "string" && slug.trim() && slug.trim() !== ws.slug) {
      ws = await renameWorkspaceSlug(ws, slug, authUser);
    }

    const nextDisplayName =
      typeof displayName === "string" && displayName.trim()
        ? displayName.trim().slice(0, 80)
        : ws.displayName;
    const nextPublicEnabled =
      typeof publicQueryEnabled === "boolean" ? publicQueryEnabled : ws.publicQueryEnabled;

    const updated: Workspace = {
      ...ws,
      displayName: nextDisplayName,
      publicQueryEnabled: nextPublicEnabled,
      updatedAt: new Date().toISOString(),
    };

    await fsSetDoc(`workspaces/${updated.id}`, updated, authUser.idToken);
    const subjects = await listWorkspaceSubjects(
      updated.id,
      authUser.idToken,
      updated.ownerUid,
      authUser.uid
    );
    await syncPublicWorkspaceRoute(updated, subjects, authUser.idToken);

    await addWorkspaceAuditLog(
      updated,
      authUser,
      "UPDATE_WORKSPACE",
      updated.slug,
      `Mise à jour des paramètres (${updated.displayName}, endpoint public: ${
        updated.publicQueryEnabled ? "activé" : "désactivé"
      })`
    );

    res.json(updated);
  } catch (err: any) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

app.post(
  "/api/workspaces/:workspaceId/api-key",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);
      const { action } = req.body;

      if (action === "generate") {
        const { rawKey, hash, hint } = generateRawApiKey();
        const updated: Workspace = {
          ...ws,
          apiKeyRequired: true,
          apiKeyHash: hash,
          apiKeyHint: hint,
          updatedAt: new Date().toISOString(),
        };
        await fsSetDoc(`workspaces/${updated.id}`, updated, authUser.idToken);
        const subjects = await listWorkspaceSubjects(
          updated.id,
          authUser.idToken,
          updated.ownerUid,
          authUser.uid
        );
        await syncPublicWorkspaceRoute(updated, subjects, authUser.idToken);

        await addWorkspaceAuditLog(
          updated,
          authUser,
          "GENERATE_API_KEY",
          updated.slug,
          `Génération d'une clé d'accès webhook TypeBot (terminaison ...${hint})`
        );

        return res.json({ workspace: updated, plainApiKey: rawKey });
      }

      if (action === "disable") {
        const updated: Workspace = {
          ...ws,
          apiKeyRequired: false,
          apiKeyHash: "",
          apiKeyHint: "",
          updatedAt: new Date().toISOString(),
        };
        await fsSetDoc(`workspaces/${updated.id}`, updated, authUser.idToken);
        const subjects = await listWorkspaceSubjects(
          updated.id,
          authUser.idToken,
          updated.ownerUid,
          authUser.uid
        );
        await syncPublicWorkspaceRoute(updated, subjects, authUser.idToken);

        await addWorkspaceAuditLog(
          updated,
          authUser,
          "DISABLE_API_KEY",
          updated.slug,
          "Désactivation de la protection par clé d'accès webhook TypeBot"
        );

        return res.json({ workspace: updated });
      }

      res.status(400).json({ error: "Action invalide ('generate' ou 'disable')." });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

// ==========================================
// 2. WORKSPACE SUBJECTS, FILES & SANDBOX
// ==========================================

app.get(
  "/api/workspaces/:workspaceId/subjects",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, req.authUser!);
      const subjects = await listWorkspaceSubjects(
        ws.id,
        req.authUser!.idToken,
        ws.ownerUid,
        req.authUser!.uid
      );
      res.json(sanitizeSubjectsForClient(subjects));
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

app.post(
  "/api/workspaces/:workspaceId/subjects",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);
      if (ws.status === "suspended" && !authUser.isSuperAdmin) {
        return res.status(403).json({ error: "Espace suspendu." });
      }

      const { name } = req.body;
      if (!name || typeof name !== "string") {
        return res.status(400).json({ error: "Nom de sujet requis." });
      }

      const trimmedName = name.trim().replace(/[^a-zA-Z0-9_-]/g, "");
      if (!trimmedName || trimmedName.length > 64) {
        return res.status(400).json({
          error: "Nom de sujet invalide (lettres, chiffres, tirets et underscores uniquement).",
        });
      }

      const subjectKey = trimmedName.toLowerCase();
      const existing = await fsGetDoc<BotSubject>(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        authUser.idToken
      );
      if (existing) {
        return res.status(400).json({ error: `Le sujet '${trimmedName}' existe déjà.` });
      }

      const now = new Date().toISOString();
      const newSubject: BotSubject = {
        name: trimmedName,
        workspaceId: ws.id,
        ownerUid: ws.ownerUid,
        files: [],
        createdAt: now,
        updatedAt: now,
      };

      await fsSetDoc(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        newSubject,
        authUser.idToken
      );
      await syncPublicSubject(ws, newSubject, authUser.idToken);

      const allSubjects = await listWorkspaceSubjects(
        ws.id,
        authUser.idToken,
        ws.ownerUid,
        authUser.uid
      );
      await updateWorkspaceCounts(ws, allSubjects, authUser.idToken);

      await addWorkspaceAuditLog(
        ws,
        authUser,
        "CREATE_SUBJECT",
        trimmedName,
        `Création du sujet de connaissances "${trimmedName}"`
      );

      res.status(201).json(newSubject);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

app.delete(
  "/api/workspaces/:workspaceId/subjects/:name",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);
      const subjectName = req.params.name;
      const subjectKey = subjectName.toLowerCase();

      const subject = await fsGetDoc<BotSubject>(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        authUser.idToken
      );
      if (!subject) {
        return res.status(404).json({ error: "Sujet non trouvé." });
      }

      for (const file of subject.files || []) {
        await deleteFileFromStorage(file, authUser.idToken);
        try {
          const ai = getGeminiClient();
          const fileId = file.uri?.split("/files/").pop();
          if (fileId) {
            await ai.files.delete({ name: fileId });
          }
        } catch {
          // Ignore Gemini delete errors
        }
      }

      await fsDeleteDoc(`workspaces/${ws.id}/subjects/${subjectKey}`, authUser.idToken);
      await deletePublicSubject(ws.slug, subject.name, authUser.idToken);

      const allSubjects = await listWorkspaceSubjects(
        ws.id,
        authUser.idToken,
        ws.ownerUid,
        authUser.uid
      );
      await updateWorkspaceCounts(ws, allSubjects, authUser.idToken);

      await addWorkspaceAuditLog(
        ws,
        authUser,
        "DELETE_SUBJECT",
        subject.name,
        `Suppression complète du sujet "${subject.name}" et de ses documents`
      );

      res.json({ message: `Sujet '${subject.name}' supprimé avec succès.` });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

app.post(
  "/api/workspaces/:workspaceId/subjects/:name/upload",
  requireFirebaseAuth,
  upload.any(),
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);
      if (ws.status === "suspended" && !authUser.isSuperAdmin) {
        return res.status(403).json({ error: "Espace suspendu." });
      }

      const file = (req.files as any)?.[0];
      if (!file) {
        return res.status(400).json({ error: "Aucun fichier n'a été fourni." });
      }

      const subjectName = req.params.name;
      const subjectKey = subjectName.toLowerCase();
      const subject = await fsGetDoc<BotSubject>(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        authUser.idToken
      );
      if (!subject) {
        return res.status(404).json({ error: "Sujet non trouvé." });
      }

      const mimeType = getMimeType(file.originalname, file.mimetype || "");

      const { localPath, firestoreFileId, chunks } = await uploadFileToStorage(
        file.originalname,
        file.buffer,
        mimeType,
        subject.name,
        ws.id,
        authUser.idToken
      );

      let geminiUri = "";
      try {
        const ai = getGeminiClient();
        const tempPath = pathNode.join(
          os.tmpdir(),
          `${Date.now()}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_")}`
        );
        await fs.writeFile(tempPath, file.buffer);

        const uploadRes = await ai.files.upload({
          file: tempPath,
          config: { mimeType },
        });

        await fs.unlink(tempPath).catch(() => {});
        geminiUri = uploadRes.uri || "";
      } catch (gErr: any) {
        console.error("Failed to upload/index to Gemini:", gErr);
        return res.status(500).json({
          error: "Impossible d'indexer le document chez Gemini. Vérifiez votre GEMINI_API_KEY.",
          details: gErr.message,
        });
      }

      const now = new Date().toISOString();
      const newFile: BotFile = {
        name: file.originalname,
        uri: geminiUri,
        mimeType,
        localPath,
        firestoreFileId,
        chunks,
        size: file.size,
        uploadedAt: now,
      };

      const updatedSubject: BotSubject = {
        ...subject,
        files: [...(subject.files || []), newFile],
        updatedAt: now,
      };

      await fsSetDoc(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        updatedSubject,
        authUser.idToken
      );
      await syncPublicSubject(ws, updatedSubject, authUser.idToken);

      const allSubjects = await listWorkspaceSubjects(
        ws.id,
        authUser.idToken,
        ws.ownerUid,
        authUser.uid
      );
      await updateWorkspaceCounts(ws, allSubjects, authUser.idToken);

      await addWorkspaceAuditLog(
        ws,
        authUser,
        "UPLOAD_FILE",
        file.originalname,
        `Ajout du document "${file.originalname}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) dans "${subject.name}"`
      );

      res.json({ success: true, file: newFile });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || "Échec de l'upload." });
    }
  }
);

app.delete(
  "/api/workspaces/:workspaceId/subjects/:name/files/:filename",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);
      const subjectKey = req.params.name.toLowerCase();
      const filename = req.params.filename;

      const subject = await fsGetDoc<BotSubject>(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        authUser.idToken
      );
      if (!subject) {
        return res.status(404).json({ error: "Sujet non trouvé." });
      }

      const fileIndex = (subject.files || []).findIndex((f) => f.name === filename);
      if (fileIndex === -1) {
        return res.status(404).json({ error: "Fichier non trouvé dans ce sujet." });
      }

      const fileToDelete = subject.files[fileIndex];
      await deleteFileFromStorage(fileToDelete, authUser.idToken);

      try {
        const ai = getGeminiClient();
        const fileId = fileToDelete.uri?.split("/files/").pop();
        if (fileId) {
          await ai.files.delete({ name: fileId });
        }
      } catch {
        // Safe to ignore
      }

      const nextFiles = [...subject.files];
      nextFiles.splice(fileIndex, 1);

      const updatedSubject: BotSubject = {
        ...subject,
        files: nextFiles,
        updatedAt: new Date().toISOString(),
      };

      await fsSetDoc(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        updatedSubject,
        authUser.idToken
      );
      await syncPublicSubject(ws, updatedSubject, authUser.idToken);

      const allSubjects = await listWorkspaceSubjects(
        ws.id,
        authUser.idToken,
        ws.ownerUid,
        authUser.uid
      );
      await updateWorkspaceCounts(ws, allSubjects, authUser.idToken);

      await addWorkspaceAuditLog(
        ws,
        authUser,
        "DELETE_FILE",
        filename,
        `Suppression du document "${filename}" du sujet "${subject.name}"`
      );

      res.json({ message: `Fichier '${filename}' supprimé avec succès.` });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

app.get(
  "/api/workspaces/:workspaceId/audit-logs",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, req.authUser!);
      const logs = await listWorkspaceAuditLogs(
        ws.id,
        req.authUser!.idToken,
        ws.ownerUid,
        req.authUser!.uid
      );
      res.json(logs);
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

app.post(
  "/api/workspaces/:workspaceId/sandbox",
  requireFirebaseAuth,
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await authorizeWorkspaceAccess(req.params.workspaceId, authUser);
      const { sujet, question, systemInstruction } = req.body;

      if (!sujet || !question || !String(question).trim()) {
        return res.status(400).json({ error: "Les paramètres 'sujet' et 'question' sont requis." });
      }

      const subjectKey = String(sujet).trim().toLowerCase();
      const subject = await fsGetDoc<BotSubject>(
        `workspaces/${ws.id}/subjects/${subjectKey}`,
        authUser.idToken
      );
      if (!subject) {
        return res.status(404).json({ error: `Sujet '${sujet}' introuvable.` });
      }

      const ai = getGeminiClient();
      const { filesToUse, dbChanged } = await getSynchronizedFiles(ai, subject);

      if (dbChanged) {
        const updatedSubj: BotSubject = {
          ...subject,
          updatedAt: new Date().toISOString(),
        };
        await fsSetDoc(
          `workspaces/${ws.id}/subjects/${subjectKey}`,
          updatedSubj,
          authUser.idToken
        );
        await syncPublicSubject(ws, updatedSubj, authUser.idToken);
      }

      const parts: any[] = [];
      if (filesToUse.length > 0) {
        for (const f of filesToUse) {
          parts.push({
            fileData: {
              fileUri: f.uri,
              mimeType: f.mimeType,
            },
          });
        }
      } else {
        parts.push({
          text: `[Note à l'assistant: Aucun document n'est enregistré pour le sujet '${subject.name}' actuellement. Répondez poliment que la base de connaissances est vide.]`,
        });
      }
      parts.push({ text: String(question) });

      const instruction =
        systemInstruction ||
        "Tu es un assistant virtuel. Utilise les documents fournis en contexte pour répondre à la question de l'utilisateur de manière précise. Si la réponse n'est pas disponible dans les documents, indique fermement que l'information n'est pas mentionnée dans la base de connaissances plutôt que d'inventer la réponse.";

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: parts,
        config: {
          systemInstruction: instruction,
        },
      });

      res.json({
        answer: response.text || "Désolé, aucune réponse n'a pu être formulée.",
        sources: filesToUse.map((f) => ({ name: f.name, mimeType: f.mimeType })),
        sujet: subject.name,
        workspace: ws.slug,
      });
    } catch (err: any) {
      console.error("Sandbox query failed:", err);
      res.status(500).json({ error: err.message || "Erreur lors de la requête Gemini." });
    }
  }
);

// ==========================================
// 3. SUPER ADMIN ENDPOINTS
// ==========================================

app.get("/api/admin/overview", requireSuperAdmin, async (req: AuthedRequest, res) => {
  try {
    const idToken = req.authUser!.idToken;
    const [workspaces, userPublics, admins, legacyDb] = await Promise.all([
      fsListCollection<Workspace>("workspaces", idToken),
      fsListCollection<{
        uid: string;
        displayName: string;
        photoURL?: string;
        workspaceId?: string;
        createdAt: string;
      }>("users", idToken),
      fsListCollection<{ uid: string; email?: string; createdAt: string }>("admins", idToken),
      loadLegacyDatabase(idToken),
    ]);

    const adminUidSet = new Set(admins.map((a) => a.uid));
    const usersWithEmail = await Promise.all(
      userPublics.map(async (u) => {
        let email = "";
        try {
          const priv = await fsGetDoc<{ email?: string }>(`users/${u.uid}/private/info`, idToken);
          email = priv?.email || "";
        } catch {
          // ignore
        }
        return {
          uid: u.uid,
          displayName: u.displayName,
          email,
          photoURL: u.photoURL,
          workspaceId: u.workspaceId,
          isSuperAdmin:
            email.toLowerCase() === "christof.thomas@gmail.com" || adminUidSet.has(u.uid),
          createdAt: u.createdAt,
        };
      })
    );

    res.json({
      workspaces: workspaces.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      users: usersWithEmail.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      admins,
      legacyStats: {
        subjectCount: legacyDb.subjects?.length || 0,
        fileCount: (legacyDb.subjects || []).reduce(
          (sum, s) => sum + (s.files?.length || 0),
          0
        ),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch(
  "/api/admin/workspaces/:workspaceId",
  requireSuperAdmin,
  async (req: AuthedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const ws = await fsGetDoc<Workspace>(
        `workspaces/${req.params.workspaceId}`,
        authUser.idToken
      );
      if (!ws) {
        return res.status(404).json({ error: "Espace introuvable." });
      }

      const { status, publicQueryEnabled } = req.body;
      const updated: Workspace = {
        ...ws,
        status: status === "active" || status === "suspended" ? status : ws.status,
        publicQueryEnabled:
          typeof publicQueryEnabled === "boolean" ? publicQueryEnabled : ws.publicQueryEnabled,
        updatedAt: new Date().toISOString(),
      };

      await fsSetDoc(`workspaces/${updated.id}`, updated, authUser.idToken);
      const subjects = await listWorkspaceSubjects(
        updated.id,
        authUser.idToken,
        updated.ownerUid,
        authUser.uid
      );
      await syncPublicWorkspaceRoute(updated, subjects, authUser.idToken);

      await addWorkspaceAuditLog(
        updated,
        authUser,
        "ADMIN_UPDATE_WORKSPACE",
        updated.slug,
        `Super Admin: statut=${updated.status}, endpoint=${updated.publicQueryEnabled}`
      );

      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.post("/api/admin/admins", requireSuperAdmin, async (req: AuthedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const { uid, email, grant } = req.body;
    if (!uid || typeof uid !== "string") {
      return res.status(400).json({ error: "UID utilisateur requis." });
    }
    if (email && String(email).toLowerCase() === "christof.thomas@gmail.com" && !grant) {
      return res.status(400).json({
        error: "Le Super Admin principal ne peut pas être révoqué.",
      });
    }

    if (grant) {
      await fsSetDoc(
        `admins/${uid}`,
        {
          uid,
          ...(email ? { email: String(email).toLowerCase() } : {}),
          grantedBy: authUser.uid,
          createdAt: new Date().toISOString(),
        },
        authUser.idToken
      );
    } else {
      await fsDeleteDoc(`admins/${uid}`, authUser.idToken);
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 4. PUBLIC TYPEBOT QUERY ENDPOINTS
// ==========================================

async function parseQueryPayload(req: express.Request): Promise<Record<string, any>> {
  let queryData: Record<string, any> = { ...req.query, ...req.body };

  if (req.method === "POST" && (!req.body || Object.keys(req.body).length === 0)) {
    try {
      const rawBody = await new Promise<string>((resolve, reject) => {
        let data = "";
        req.on("data", (chunk) => {
          data += chunk;
        });
        req.on("end", () => resolve(data));
        req.on("error", (err) => reject(err));
      });

      if (rawBody && rawBody.trim()) {
        try {
          queryData = { ...queryData, ...JSON.parse(rawBody) };
        } catch {
          const params = new URLSearchParams(rawBody);
          params.forEach((value, key) => {
            queryData[key] = value;
          });
        }
      }
    } catch {
      // ignore raw body parse errors
    }
  }
  return queryData;
}

function extractApiKeyFromRequest(
  req: express.Request,
  queryData: Record<string, any>
): string | null {
  const headerKey = req.headers["x-api-key"];
  if (typeof headerKey === "string" && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.substring(7).trim();
    if (token) return token;
  }
  const paramKey = queryData.apiKey || queryData.api_key;
  if (typeof paramKey === "string" && paramKey.trim()) {
    return paramKey.trim();
  }
  return null;
}

app.all("/api/u/:slug/query", async (req, res) => {
  try {
    const slug = req.params.slug;
    const queryData = await parseQueryPayload(req);
    const sujet = queryData.sujet || queryData.subject;
    const question =
      queryData.question ||
      queryData.q ||
      queryData.message ||
      queryData.query ||
      queryData.prompt ||
      queryData.text ||
      queryData.content;
    const systemInstruction =
      queryData.systemInstruction ||
      queryData.instruction ||
      "Tu es un assistant virtuel. Utilise les documents fournis en contexte pour répondre à la question de l'utilisateur de manière précise. Si la réponse n'est pas disponible dans les documents, indique fermement que l'information n'est pas mentionnée dans la base de connaissances plutôt que d'inventer la réponse.";

    if (!sujet || (typeof sujet === "string" && !sujet.trim())) {
      return res.status(400).json({
        error: "Le paramètre 'sujet' est manquant dans la requête.",
        help: "Spécifiez le sujet dans votre corps JSON ou vos paramètres de requête.",
      });
    }

    if (!question || (typeof question === "string" && !question.trim())) {
      return res.status(400).json({
        error: "Le paramètre 'question' ou 'message' est vide ou manquant.",
      });
    }

    const { route, subject } = await resolvePublicWorkspaceAndSubject(slug, String(sujet));
    if (!route) {
      return res.status(404).json({ error: `Espace '${slug}' introuvable.` });
    }
    if (route.status !== "active") {
      return res.status(403).json({ error: `L'espace '${slug}' est actuellement suspendu.` });
    }
    if (!route.publicQueryEnabled) {
      return res.status(403).json({
        error: `L'endpoint public de l'espace '${slug}' est désactivé par son propriétaire.`,
      });
    }

    if (route.apiKeyRequired) {
      const providedKey = extractApiKeyFromRequest(req, queryData);
      if (!providedKey || !route.apiKeyHash || hashApiKey(providedKey) !== route.apiKeyHash) {
        return res.status(401).json({
          error: "Clé API invalide ou manquante pour cet espace.",
          help: "Fournissez la clé dans l'en-tête 'x-api-key' ou 'Authorization: Bearer <cle>'.",
        });
      }
    }

    if (!subject) {
      return res.status(404).json({
        error: `Sujet '${sujet}' introuvable dans l'espace '${slug}'.`,
        availableSubjects: route.subjectNames || [],
      });
    }

    const ai = getGeminiClient();
    const { filesToUse } = await getSynchronizedFiles(ai, subject);

    const parts: any[] = [];
    if (filesToUse.length > 0) {
      for (const f of filesToUse) {
        parts.push({
          fileData: {
            fileUri: f.uri,
            mimeType: f.mimeType,
          },
        });
      }
    } else {
      parts.push({
        text: `[Note à l'assistant: Aucun document n'est enregistré pour le sujet '${subject.name}' actuellement. Répondez poliment que la base de connaissances est vide.]`,
      });
    }
    parts.push({ text: String(question) });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: parts,
      config: {
        systemInstruction,
      },
    });

    res.json({
      answer: response.text || "Désolé, aucune réponse n'a pu être formulée.",
      sources: filesToUse.map((f) => ({ name: f.name, mimeType: f.mimeType })),
      sujet: subject.name,
      workspace: route.slug,
    });
  } catch (err: any) {
    console.error("Workspace query API failed:", err);
    res.status(500).json({
      error: "Une erreur est survenue lors du traitement de la requête.",
      details: err.message || err,
    });
  }
});

// Backward-compatible legacy endpoint (/api/query)
app.all("/api/query", async (req, res) => {
  try {
    const queryData = await parseQueryPayload(req);
    const sujet = queryData.sujet || queryData.subject;
    const question =
      queryData.question ||
      queryData.q ||
      queryData.message ||
      queryData.query ||
      queryData.prompt ||
      queryData.text ||
      queryData.content;
    const systemInstruction =
      queryData.systemInstruction ||
      queryData.instruction ||
      "Tu es un assistant virtuel. Utilise les documents fournis en contexte pour répondre à la question de l'utilisateur de manière précise. Si la réponse n'est pas disponible dans les documents, indique fermement que l'information n'est pas mentionnée dans la base de connaissances plutôt que d'inventer la réponse.";

    if (!sujet || (typeof sujet === "string" && !sujet.trim())) {
      return res.status(400).json({
        error: "Le paramètre 'sujet' est manquant dans la requête.",
      });
    }
    if (!question || (typeof question === "string" && !question.trim())) {
      return res.status(400).json({
        error: "Le paramètre 'question' ou 'message' est vide ou manquant dans la requête.",
      });
    }

    // Prefer migrated legacy workspace if it exists, otherwise fallback to legacy app_state/database
    const { route, subject: migratedSubject } = await resolvePublicWorkspaceAndSubject(
      "legacy",
      String(sujet)
    );

    let subject: BotSubject | undefined = migratedSubject || undefined;
    let availableSubjects: string[] = route?.subjectNames || [];

    if (route) {
      if (route.status !== "active" || !route.publicQueryEnabled) {
        return res.status(403).json({ error: "L'endpoint historique est actuellement désactivé." });
      }
      if (route.apiKeyRequired) {
        const providedKey = extractApiKeyFromRequest(req, queryData);
        if (!providedKey || !route.apiKeyHash || hashApiKey(providedKey) !== route.apiKeyHash) {
          return res.status(401).json({ error: "Clé API invalide ou manquante." });
        }
      }
    }

    if (!subject && !route) {
      const legacyDb = await loadLegacyDatabase();
      availableSubjects = (legacyDb.subjects || []).map((s) => s.name);
      subject = legacyDb.subjects.find(
        (s) => s.name.toLowerCase() === String(sujet).trim().toLowerCase()
      );
    }

    if (!subject) {
      return res.status(404).json({
        error: `Sujet '${sujet}' introuvable.`,
        availableSubjects,
      });
    }

    const ai = getGeminiClient();
    const { filesToUse } = await getSynchronizedFiles(ai, subject);

    const parts: any[] = [];
    if (filesToUse.length > 0) {
      for (const f of filesToUse) {
        parts.push({
          fileData: { fileUri: f.uri, mimeType: f.mimeType },
        });
      }
    } else {
      parts.push({
        text: `[Note à l'assistant: Aucun document n'est enregistré pour le sujet '${subject.name}' actuellement.]`,
      });
    }
    parts.push({ text: String(question) });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: parts,
      config: { systemInstruction },
    });

    res.json({
      answer: response.text || "Désolé, aucune réponse n'a pu être formulée.",
      sources: filesToUse.map((f) => ({ name: f.name, mimeType: f.mimeType })),
      sujet: subject.name,
    });
  } catch (err: any) {
    console.error("Legacy query API failed:", err);
    res.status(500).json({
      error: "Une erreur est survenue lors du traitement de la requête.",
      details: err.message || err,
    });
  }
});

// ==========================================
// 5. VITE MIDDLEWARE & SPA STATIC SERVING
// ==========================================

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = pathNode.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(pathNode.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
