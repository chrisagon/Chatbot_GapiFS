import express from "express";
import path from "express"; // for types if needed
import { createServer as createViteServer } from "vite";
import fs from "fs/promises";
import pathNode from "path";
import os from "os";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";
import {
  loadDatabase,
  saveDatabase,
  uploadFileToStorage,
  getFileBuffer,
  deleteFileFromStorage,
  isFileAvailable,
} from "./src/server/storage.js";
import { BotSubject, DatabaseState } from "./src/types.js";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const upload = multer({ storage: multer.memoryStorage() });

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

// Utility to verify Gemini File API file status; reloads if expired/missing
async function checkIsGeminiFileExpired(ai: GoogleGenAI, fileUri: string): Promise<boolean> {
  if (!fileUri) return true;
  try {
    const fileId = fileUri.split("/files/").pop();
    if (!fileId) return true;
    await ai.files.get({ name: fileId });
    return false; // Valid
  } catch (err) {
    console.log(`Gemini File get failed for ID ${fileUri.split("/files/").pop()}: file expired or deleted.`);
    return true; // Expired / Not found
  }
}

function getMimeType(filename: string, defaultMime: string): string {
  const ext = pathNode.extname(filename).toLowerCase();
  
  if (!defaultMime || defaultMime === "application/octet-stream" || defaultMime === "binary/octet-stream") {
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

// Ensure database and files are fully synchronised if files expire
async function getSynchronizedFiles(
  ai: GoogleGenAI,
  subject: BotSubject,
  dbState: DatabaseState
): Promise<{ filesToUse: typeof subject.files; dbChanged: boolean }> {
  let dbChanged = false;
  const validFiles: typeof subject.files = [];

  for (let i = 0; i < subject.files.length; i++) {
    const file = subject.files[i];
    
    // Check and fix mimeType if it is incorrect or application/octet-stream
    const correctMime = getMimeType(file.name, file.mimeType || "");
    let forceReupload = false;
    if (file.mimeType !== correctMime) {
      console.log(`Fixing mimeType for file [${file.name}]: ${file.mimeType} -> ${correctMime}`);
      file.mimeType = correctMime;
      dbChanged = true;
      forceReupload = true;
    }

    const expired = forceReupload || (await checkIsGeminiFileExpired(ai, file.uri));
    if (expired) {
      console.log(`File [${file.name}] is expired or has wrong MIME on Gemini. Re-uploading...`);
      try {
        if (forceReupload && file.uri) {
          try {
            const fileId = file.uri.split("/files/").pop();
            if (fileId) {
              await ai.files.delete({ name: fileId });
            }
          } catch (gDelErr) {
            // Safe to ignore if already deleted or expired
          }
        }

        const fileContent = await getFileBuffer(file);
        const tempPath = pathNode.join(os.tmpdir(), `${Date.now()}-${file.name}`);
        await fs.writeFile(tempPath, fileContent);

        const uploadRes = await ai.files.upload({
          file: tempPath,
          config: {
            mimeType: file.mimeType,
          }
        });

        // Clean up temp file
        await fs.unlink(tempPath);

        // Update database item matching this URI
        console.log(`Successfully re-uploaded file [${file.name}] to Gemini. New URI: ${uploadRes.uri}`);
        file.uri = uploadRes.uri;
        file.uploadedAt = new Date().toISOString();
        
        // Clear any previous error flags
        if (file.isIrrecoverable || file.error) {
          file.isIrrecoverable = false;
          file.error = undefined;
        }
        
        dbChanged = true;
        validFiles.push(file);
      } catch (err: any) {
        console.error(`Failed to automatically re-upload expired file [${file.name}]:`, err.message || err);
        // Mark file as irrecoverable in DB state for transparency
        if (!file.isIrrecoverable) {
          file.isIrrecoverable = true;
          file.error = err.message || "Fichier introuvable";
          dbChanged = true;
        }
      }
    } else {
      // File has not expired on Gemini temporal network
      validFiles.push(file);
    }
  }

  return { filesToUse: validFiles, dbChanged };
}

// --- API ROUTES & AUTHENTICATION ---

const sessions = new Map<string, string>(); // token -> username

// Helper to record audit log
async function addAuditLog(username: string, action: string, target: string, details: string) {
  try {
    const db = await loadDatabase();
    if (!db.auditLogs) db.auditLogs = [];
    db.auditLogs.unshift({
      id: Math.random().toString(36).substring(2, 9),
      timestamp: new Date().toISOString(),
      user: username || "System",
      action,
      target,
      details,
    });
    if (db.auditLogs.length > 200) {
      db.auditLogs = db.auditLogs.slice(0, 200);
    }
    await saveDatabase(db);
  } catch (err) {
    console.error("Failed to add audit log:", err);
  }
}

// Extract admin user from session token
function getAdminUser(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.substring(7);
  let user = sessions.get(token) || null;
  
  // Auto-heal session if server restarted but client has valid format token
  if (!user && token.startsWith("gfs-token-")) {
    const parts = token.split("-");
    if (parts.length >= 4) {
      const potentialUser = parts[2];
      if (potentialUser) {
        sessions.set(token, potentialUser);
        user = potentialUser;
        console.log(`Auto-healed and restored session for [${potentialUser}] from client token.`);
      }
    }
  }
  return user;
}

// Middleware to enforce admin auth
const requireAdminAuth = (req: any, res: express.Response, next: express.NextFunction) => {
  const user = getAdminUser(req);
  if (!user) {
    return res.status(401).json({ error: "Session non autorisée ou expirée. Veuillez vous connecter." });
  }
  req.user = user;
  next();
};

// 1. Authentication Endpoints
app.post("/api/auth/login", (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Identifiant et mot de passe requis." });
    }

    const expectedPassword = process.env.ADMIN_PASSWORD || "gfs2026";
    if (password !== expectedPassword) {
      return res.status(401).json({ error: "Mot de passe incorrect." });
    }

    const trimmedUser = username.trim();
    const token = `gfs-token-${trimmedUser.toLowerCase().replace(/[^a-z0-9]/g, "")}-${Date.now().toString(36)}`;
    sessions.set(token, trimmedUser);

    console.log(`User [${trimmedUser}] logged in successfully.`);
    res.json({ token, username: trimmedUser });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/auth/me", (req, res) => {
  const user = getAdminUser(req);
  if (!user) {
    return res.status(401).json({ error: "Session expirée ou non valide." });
  }
  res.json({ username: user });
});

app.post("/api/auth/logout", (req, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.substring(7);
    sessions.delete(token);
  }
  res.json({ success: true });
});

// Fetch Audit Logs (History of action builders)
app.get("/api/audit-logs", requireAdminAuth, async (req, res) => {
  try {
    const db = await loadDatabase();
    res.json(db.auditLogs || []);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Get List of Subjects & Files (Requires Auth)
app.get("/api/subjects", requireAdminAuth, async (req: any, res) => {
  try {
    const db = await loadDatabase();
    // Exclude contentBase64 to keep payload transmission light and fast for list views
    const sanitizedSubjects = db.subjects.map((sub) => ({
      ...sub,
      files: sub.files.map((file) => {
        const { contentBase64, ...rest } = file;
        return {
          ...rest,
          isAvailable: isFileAvailable(file),
        };
      }),
    }));
    res.json(sanitizedSubjects);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to load subjects" });
  }
});

// 3. Create a Subject (Requires Auth)
app.post("/api/subjects", requireAdminAuth, async (req: any, res) => {
  try {
    const { name } = req.body;
    if (!name || typeof name !== "string") {
      return res.status(400).json({ error: "Nom de sujet requis." });
    }

    const trimmedName = name.trim().replace(/[^a-zA-Z0-9_\-]/g, "");
    if (!trimmedName) {
      return res.status(400).json({ error: "Nom de sujet invalide." });
    }

    const db = await loadDatabase();
    if (db.subjects.some((s) => s.name.toLowerCase() === trimmedName.toLowerCase())) {
      return res.status(400).json({ error: `Le sujet '${trimmedName}' existe déjà.` });
    }

    const newSubject: BotSubject = {
      name: trimmedName,
      files: [],
      createdAt: new Date().toISOString(),
    };

    db.subjects.push(newSubject);
    await saveDatabase(db);

    // Audit Log Entry
    await addAuditLog(
      req.user,
      "CREATE_SUBJECT",
      trimmedName,
      `Création du sujet de connaissances "${trimmedName}"`
    );

    res.status(201).json(newSubject);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Delete a Subject (Requires Auth)
app.delete("/api/subjects/:name", requireAdminAuth, async (req: any, res) => {
  try {
    const { name } = req.params;
    const db = await loadDatabase();
    const subjectIndex = db.subjects.findIndex((s) => s.name === name);

    if (subjectIndex === -1) {
      return res.status(404).json({ error: "Sujet non trouvé." });
    }

    const subject = db.subjects[subjectIndex];

    // Delete all linked files
    for (const file of subject.files) {
      await deleteFileFromStorage(file);

      try {
        const ai = getGeminiClient();
        const fileId = file.uri.split("/files/").pop();
        if (fileId) {
          await ai.files.delete({ name: fileId });
        }
      } catch (geminiErr) {
        console.warn(`Could not delete file ${file.uri} on Gemini:`, geminiErr);
      }
    }

    // Remove from index
    db.subjects.splice(subjectIndex, 1);
    await saveDatabase(db);

    // Audit Log Entry
    await addAuditLog(
      req.user,
      "DELETE_SUBJECT",
      name,
      `Suppression complète du sujet "${name}" et de ses documents`
    );

    res.json({ message: `Sujet '${name}' et ses documents supprimés avec succès.` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Upload File to Subject (Requires Auth)
app.post("/api/subjects/:name/upload", requireAdminAuth, upload.any(), async (req: any, res) => {
  try {
    const { name } = req.params;
    const file = (req.files as any)?.[0];

    if (!file) {
      return res.status(400).json({ error: "Aucun fichier n'a été fourni." });
    }

    const db = await loadDatabase();
    const subject = db.subjects.find((s) => s.name === name);
    if (!subject) {
      return res.status(404).json({ error: "Sujet non trouvé." });
    }

    const mimeType = getMimeType(file.originalname, file.mimetype || "");

    // 1. Upload to storage (local + chunked firestore)
    const { localPath, firestoreFileId, chunks } = await uploadFileToStorage(
      file.originalname,
      file.buffer,
      mimeType,
      subject.name
    );

    // 2. Upload to Gemini File API for indexing
    let geminiUri = "";
    try {
      const ai = getGeminiClient();

      // Write to temp file because Gemini SDK expects a filepath
      const tempPath = pathNode.join(os.tmpdir(), `${Date.now()}-${file.originalname}`);
      await fs.writeFile(tempPath, file.buffer);

      const uploadRes = await ai.files.upload({
        file: tempPath,
        config: {
          mimeType: mimeType,
        }
      });

      await fs.unlink(tempPath);
      geminiUri = uploadRes.uri;
    } catch (gErr: any) {
      console.error("Failed to upload/index to Gemini:", gErr);
      return res.status(500).json({
        error: "Impossible d'indexer le document chez Gemini. Vérifiez votre GEMINI_API_KEY dans vos secrets.",
        details: gErr.message,
      });
    }

    // 3. Register in Database with full resilience
    const newFile = {
      name: file.originalname,
      uri: geminiUri,
      mimeType: mimeType,
      localPath,
      firestoreFileId,
      chunks,
      size: file.size,
      uploadedAt: new Date().toISOString()
    };

    subject.files.push(newFile);
    await saveDatabase(db);

    // Audit Log Entry
    await addAuditLog(
      req.user,
      "UPLOAD_FILE",
      file.originalname,
      `Ajout du document "${file.originalname}" (${(file.size / (1024 * 1024)).toFixed(2)} MB) dans le sujet "${name}"`
    );

    res.json({ success: true, file: newFile });
  } catch (err: any) {
    console.error("Upload handler failed:", err);
    res.status(500).json({ error: err.message || "Failed to upload file" });
  }
});

// 6. Delete specific file (Requires Auth)
app.delete("/api/subjects/:name/files/:filename", requireAdminAuth, async (req: any, res) => {
  try {
    const { name, filename } = req.params;
    console.log(`DELETE request received: Subject="${name}", Filename="${filename}"`);
    
    const db = await loadDatabase();
    const subject = db.subjects.find((s) => s.name === name);

    if (!subject) {
      console.log(`Delete fail: Subject "${name}" not found`);
      return res.status(404).json({ error: "Sujet non trouvé." });
    }

    console.log("Current files in subject:", subject.files.map(f => f.name));
    const fileIndex = subject.files.findIndex((f) => f.name === filename);
    if (fileIndex === -1) {
      console.log(`Delete fail: File "${filename}" not found in subject files`);
      return res.status(404).json({ error: "Fichier non trouvé dans ce sujet." });
    }

    const fileToDelete = subject.files[fileIndex];
    console.log(`Deleting file found: localPath=${fileToDelete.localPath}, uri=${fileToDelete.uri}`);

    // Delete in storage
    await deleteFileFromStorage(fileToDelete);

    try {
      const ai = getGeminiClient();
      if (fileToDelete.uri) {
        const fileId = fileToDelete.uri.split("/files/").pop();
        if (fileId) {
          console.log(`Deleting file from Gemini: ${fileId}`);
          await ai.files.delete({ name: fileId });
        }
      }
    } catch (gErr: any) {
      console.warn("Could not delete file from Gemini index:", gErr.message || gErr);
    }

    // Delete DB entry
    subject.files.splice(fileIndex, 1);
    await saveDatabase(db);
    console.log(`File "${filename}" successfully deleted from subject "${name}" in Firestore/local db`);

    // Audit Log Entry
    await addAuditLog(
      req.user,
      "DELETE_FILE",
      filename,
      `Suppression du document "${filename}" du sujet "${name}"`
    );

    res.json({ message: `Fichier '${filename}' supprimé avec succès.` });
  } catch (err: any) {
    console.error("Error inside DELETE file endpoint:", err);
    res.status(500).json({ error: err.message });
  }
});

// 6. Direct HTTP Request Query Endpoint for TypeBot (Supports GET & POST)
app.all("/api/query", async (req, res) => {
  try {
    // Collect parameters initially
    let queryData = { ...req.query, ...req.body };

    // Robust parsing fallback: If POST request and body was not parsed (e.g., missing application/json content-type in webhooks)
    if (req.method === "POST" && (!req.body || Object.keys(req.body).length === 0)) {
      try {
        const rawBody = await new Promise<string>((resolve, reject) => {
          let data = "";
          req.on("data", (chunk) => {
            data += chunk;
          });
          req.on("end", () => {
            resolve(data);
          });
          req.on("error", (err) => {
            reject(err);
          });
        });

        if (rawBody && rawBody.trim()) {
          try {
            const parsed = JSON.parse(rawBody);
            queryData = { ...queryData, ...parsed };
          } catch (jsonErr) {
            // Check if URL encoded
            try {
              const params = new URLSearchParams(rawBody);
              const parsed: any = {};
              params.forEach((value, key) => {
                parsed[key] = value;
              });
              if (Object.keys(parsed).length > 0) {
                queryData = { ...queryData, ...parsed };
              }
            } catch (urlErr) {
              console.warn("Failed to parse raw body payload inside webhooks handler");
            }
          }
        }
      } catch (err) {
        console.warn("Could not read raw body from request:", err);
      }
    }

    const sujet = queryData.sujet || queryData.subject;
    const question = (
      queryData.question ||
      queryData.q ||
      queryData.message ||
      queryData.query ||
      queryData.prompt ||
      queryData.text ||
      queryData.content
    );
    const temperatureStr = queryData.temperature || queryData.temp;
    const temperature = temperatureStr ? parseFloat(temperatureStr) : 0.2;
    const systemInstruction =
      queryData.systemInstruction ||
      queryData.instruction ||
      "Tu es un assistant virtuel. Utilise les documents fournis en contexte pour répondre à la question de l'utilisateur de manière précise. Si la réponse n'est pas disponible dans les documents, indique fermement que l'information n'est pas mentionnée dans la base de connaissances plutôt que d'inventer la réponse.";

    if (!sujet || (typeof sujet === "string" && !sujet.trim())) {
      return res.status(400).json({
        error: "Le paramètre 'sujet' est manquant dans la requête.",
        help: "Spécifiez le sujet (ex: 'RH', 'FESC') dans votre corps JSON ou vos paramètres de requête.",
        diagnostics: {
          receivedMethod: req.method,
          receivedContentType: req.headers["content-type"],
          receivedData: queryData,
          tip: "Vérifiez que votre corps de requête contient bien le champ 'sujet' (ex: { \"sujet\": \"FESC\" })"
        }
      });
    }

    if (!question || (typeof question === "string" && !question.trim())) {
      return res.status(400).json({
        error: "Le paramètre 'question' ou 'message' est vide ou manquant dans la requête.",
        help: "Envoyez l'entrée utilisateur à interroger. Si vous utilisez Typebot, assurez-vous que la variable envoyée n'est pas vide.",
        diagnostics: {
          receivedMethod: req.method,
          receivedContentType: req.headers["content-type"],
          receivedData: queryData,
          tip: "Si 'question' apparaît comme une chaîne de caractères vide \"\" ou null, cela signifie que votre variable de chatbot (ex: {{Question_assistant}}) n'a pas été affectée. Assurez-vous d'avoir placé un bloc 'Saisie utilisateur' (Input) et d'avoir mappé la réponse du visiteur à cette variable dans Typebot avant de déclencher l'appel API HTTP !"
        }
      });
    }

    const db = await loadDatabase();
    const subject = db.subjects.find(
      (s) => s.name.toLowerCase() === (sujet as string).trim().toLowerCase()
    );

    if (!subject) {
      return res.status(404).json({
        error: `Sujet '${sujet}' introuvable.`,
        availableSubjects: db.subjects.map((s) => s.name),
      });
    }

    const ai = getGeminiClient();

    // Re-verify and auto-heal existing documents in case they expired from Gemini temporal space
    const { filesToUse, dbChanged } = await getSynchronizedFiles(ai, subject, db);
    if (dbChanged) {
      await saveDatabase(db);
    }

    // Build the parts structure.
    const parts: any[] = [];

    // Push file context if they exist
    if (filesToUse.length > 0) {
      for (const file of filesToUse) {
        parts.push({
          fileData: {
            fileUri: file.uri,
            mimeType: file.mimeType,
          },
        });
      }
    } else {
      // Inline visual prompt indicator
      parts.push({
        text: `[Note à l'assistant: Aucun document n'est enregistré pour le sujet '${sujet}' actuellement. Répondez de manière polie que la base de connaissance est vide pour le moment.]`,
      });
    }

    // Push the user context question
    parts.push({
      text: question,
    });

    // Run the generation
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: parts,
      config: {
        systemInstruction,
        temperature,
      },
    });

    const answer = response.text || "Désolé, aucune réponse n'a pu être formulée.";

    // Send back formatted response
    res.json({
      answer: answer,
      sources: filesToUse.map((f) => ({
        name: f.name,
        mimeType: f.mimeType,
      })),
      sujet: subject.name,
    });
  } catch (err: any) {
    console.error("Query API failed:", err);
    res.status(500).json({
      error: "Une erreur est survenue lors du traitement de la requête.",
      details: err.message || err,
    });
  }
});

// --- VITE MIDDLEWARE & STATIC SERVING ---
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
    app.get("*", (req, res) => {
      res.sendFile(pathNode.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
