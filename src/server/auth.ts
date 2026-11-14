import express from "express";
import { initializeApp, getApps, App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { fsGetDoc } from "./firestoreRest.js";

const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = "christof.thomas@gmail.com";

const configPath = path.join(process.cwd(), "firebase-applet-config.json");
let projectId = "";
if (existsSync(configPath)) {
  const cfg = JSON.parse(readFileSync(configPath, "utf-8"));
  projectId = cfg.projectId || "";
}

let adminApp: App | null = null;
function getAdminApp(): App {
  if (!adminApp) {
    const existing = getApps().find((a) => a.name === "gfs-auth-verifier");
    if (existing) {
      adminApp = existing;
    } else {
      adminApp = initializeApp(
        { projectId: projectId || undefined },
        "gfs-auth-verifier"
      );
    }
  }
  return adminApp;
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  emailVerified: boolean;
  isSuperAdmin: boolean;
  idToken: string;
}

export async function verifyBearerToken(
  req: express.Request
): Promise<AuthenticatedUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }

  const idToken = authHeader.substring(7).trim();
  if (!idToken) return null;

  try {
    const decoded = await getAuth(getAdminApp()).verifyIdToken(idToken);
    const email = (decoded.email || "").toLowerCase();
    const emailVerified = Boolean(decoded.email_verified);

    if (!email || !emailVerified) {
      return null;
    }

    let isSuperAdmin = email === BOOTSTRAPPED_SUPER_ADMIN_EMAIL;
    if (!isSuperAdmin) {
      try {
        const adminDoc = await fsGetDoc(`admins/${decoded.uid}`, idToken);
        if (adminDoc) {
          isSuperAdmin = true;
        }
      } catch {
        // Not an admin or missing permission -> regular user
      }
    }

    return {
      uid: decoded.uid,
      email,
      displayName: decoded.name || email.split("@")[0],
      photoURL: decoded.picture || "",
      emailVerified,
      isSuperAdmin,
      idToken,
    };
  } catch (err: any) {
    console.warn("Firebase token verification failed:", err?.message || err);
    return null;
  }
}

export async function requireFirebaseAuth(
  req: express.Request & { authUser?: AuthenticatedUser },
  res: express.Response,
  next: express.NextFunction
) {
  const user = await verifyBearerToken(req);
  if (!user) {
    return res.status(401).json({
      error: "Authentification requise ou jeton Firebase invalide/expiré.",
    });
  }
  req.authUser = user;
  next();
}

export async function requireSuperAdmin(
  req: express.Request & { authUser?: AuthenticatedUser },
  res: express.Response,
  next: express.NextFunction
) {
  const user = await verifyBearerToken(req);
  if (!user) {
    return res.status(401).json({ error: "Authentification requise." });
  }
  if (!user.isSuperAdmin) {
    return res.status(403).json({
      error: "Accès réservé aux Super Administrateurs.",
    });
  }
  req.authUser = user;
  next();
}
