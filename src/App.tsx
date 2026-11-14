import React, { useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signOut, User as FirebaseUser } from "firebase/auth";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Database,
  FileText,
  FolderPlus,
  Globe,
  History,
  KeyRound,
  LogOut,
  Play,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Zap,
} from "lucide-react";
import { auth } from "./lib/firebase.js";
import {
  AuditLog,
  BotSubject,
  SessionResponse,
  Workspace,
} from "./types.js";
import { LoginScreen } from "./components/LoginScreen.js";
import { SlugOnboarding } from "./components/SlugOnboarding.js";
import { WorkspaceSettings } from "./components/WorkspaceSettings.js";
import { SuperAdminView } from "./components/SuperAdminView.js";

type ActiveTab = "dashboard" | "audit" | "settings" | "admin";

function extractSlugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/u\/([a-z0-9-]+)(?:\/.*)?$/i);
  return match ? match[1].toLowerCase() : null;
}

export default function App() {
  // Firebase Auth & Session state
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isLoadingSession, setIsLoadingSession] = useState(false);

  // Active workspace & routing state
  const [urlSlug, setUrlSlug] = useState<string | null>(() =>
    extractSlugFromPath(window.location.pathname)
  );
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");

  // Subjects & Documents state
  const [subjects, setSubjects] = useState<BotSubject[]>([]);
  const [selectedSubjectName, setSelectedSubjectName] = useState<string>("");
  const [newSubjectName, setNewSubjectName] = useState<string>("");
  const [isCreatingSubject, setIsCreatingSubject] = useState<boolean>(false);
  const [fileSearch, setFileSearch] = useState<string>("");
  const [apiError, setApiError] = useState<string | null>(null);

  // Audit Logs state
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Upload state
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<string>("");

  // Sandbox Playground state
  const [testQuestion, setTestQuestion] = useState<string>("");
  const [responseStyle, setResponseStyle] = useState<"strict" | "balanced">("strict");
  const [isQuerying, setIsQuerying] = useState<boolean>(false);
  const [testResponse, setTestResponse] = useState<any | null>(null);

  // Copy helper
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);

  // Custom confirmation modal
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    isProcessing?: boolean;
    onConfirm: () => Promise<void> | void;
  }>({
    isOpen: false,
    title: "",
    message: "",
    isProcessing: false,
    onConfirm: () => {},
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync browser navigation (back/forward)
  useEffect(() => {
    const onPopState = () => {
      setUrlSlug(extractSlugFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  function navigateToSlug(slug: string, replace = false) {
    const targetPath = `/u/${slug}`;
    if (window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState({}, "", targetPath);
      } else {
        window.history.pushState({}, "", targetPath);
      }
    }
    setUrlSlug(slug);
  }

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setIdToken(null);
        setSession(null);
        setActiveWorkspace(null);
        setSubjects([]);
        setAuditLogs([]);
        setAuthReady(true);
        return;
      }

      try {
        setIsLoadingSession(true);
        setAuthError(null);
        const token = await user.getIdToken();
        setIdToken(token);

        const res = await fetch("/api/auth/session", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Impossible d'ouvrir la session.");
        }
        setSession(data);
      } catch (err: any) {
        setAuthError(err.message);
      } finally {
        setIsLoadingSession(false);
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  // Load workspace matching URL slug (or user's own workspace)
  useEffect(() => {
    if (!session || !idToken) return;

    if (session.needsOnboarding && !(session.user.isSuperAdmin && urlSlug === "legacy")) {
      return;
    }

    const targetSlug =
      urlSlug ||
      session.workspace?.slug ||
      (session.user.isSuperAdmin ? session.legacyWorkspace?.slug : null);

    if (!targetSlug) return;

    if (!urlSlug) {
      navigateToSlug(targetSlug, true);
      return;
    }

    loadWorkspaceBySlug(targetSlug, idToken);
  }, [session, idToken, urlSlug]);

  async function getFreshToken(): Promise<string> {
    if (firebaseUser) {
      const fresh = await firebaseUser.getIdToken();
      if (fresh !== idToken) setIdToken(fresh);
      return fresh;
    }
    return idToken || "";
  }

  async function loadWorkspaceBySlug(slug: string, tokenOverride?: string) {
    try {
      setIsLoadingWorkspace(true);
      setApiError(null);
      const token = tokenOverride || (await getFreshToken());
      const res = await fetch(`/api/workspaces/by-slug/${encodeURIComponent(slug)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 403 || res.status === 404) {
        const errData = await res.json().catch(() => ({}));
        if (session?.workspace && session.workspace.slug !== slug) {
          setApiError(errData.error || `Espace "/u/${slug}" inaccessible.`);
          navigateToSlug(session.workspace.slug, true);
          return;
        }
        throw new Error(errData.error || "Espace introuvable.");
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Impossible de charger l'espace.");
      }

      const data = await res.json();
      setActiveWorkspace(data.workspace);
      setSubjects(data.subjects || []);
      setAuditLogs(data.auditLogs || []);
      setSelectedSubjectName((prev) => {
        const exists = (data.subjects || []).some((s: BotSubject) => s.name === prev);
        if (exists) return prev;
        return data.subjects?.[0]?.name || "";
      });
      setTestResponse(null);
    } catch (err: any) {
      setApiError(err.message);
    } finally {
      setIsLoadingWorkspace(false);
    }
  }

  async function refreshSubjectsAndLogs() {
    if (!activeWorkspace) return;
    try {
      const token = await getFreshToken();
      const [subRes, logRes] = await Promise.all([
        fetch(`/api/workspaces/${activeWorkspace.id}/subjects`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/workspaces/${activeWorkspace.id}/audit-logs`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (subRes.ok) {
        const subData: BotSubject[] = await subRes.json();
        setSubjects(subData);
        if (subData.length > 0 && !subData.some((s) => s.name === selectedSubjectName)) {
          setSelectedSubjectName(subData[0].name);
        } else if (subData.length === 0) {
          setSelectedSubjectName("");
        }
      }
      if (logRes.ok) {
        setAuditLogs(await logRes.json());
      }
    } catch (err: any) {
      setApiError(err.message);
    }
  }

  async function handleLogout() {
    await signOut(auth);
    window.history.replaceState({}, "", "/");
    setUrlSlug(null);
    setActiveTab("dashboard");
  }

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!newSubjectName.trim() || !activeWorkspace) return;

    try {
      setApiError(null);
      const token = await getFreshToken();
      const res = await fetch(`/api/workspaces/${activeWorkspace.id}/subjects`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: newSubjectName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur lors de la création du sujet.");

      setNewSubjectName("");
      setIsCreatingSubject(false);
      await refreshSubjectsAndLogs();
      setSelectedSubjectName(data.name);
      setActiveTab("dashboard");
    } catch (err: any) {
      setApiError(err.message);
    }
  }

  function handleDeleteSubject(subjectName: string) {
    if (!activeWorkspace) return;
    setConfirmState({
      isOpen: true,
      title: "Supprimer la base de connaissances",
      message: `Supprimer le sujet "${subjectName}" et tous ses documents associés ? Cette action est irréversible.`,
      onConfirm: async () => {
        const token = await getFreshToken();
        const res = await fetch(
          `/api/workspaces/${activeWorkspace.id}/subjects/${encodeURIComponent(subjectName)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || "Erreur lors de la suppression.");
        }
        await refreshSubjectsAndLogs();
      },
    });
  }

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0 || !selectedSubjectName || !activeWorkspace) return;

    setIsUploading(true);
    setApiError(null);

    try {
      const token = await getFreshToken();
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadProgress(`Indexation de ${file.name} (${i + 1}/${files.length})...`);

        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(
          `/api/workspaces/${activeWorkspace.id}/subjects/${encodeURIComponent(
            selectedSubjectName
          )}/upload`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          }
        );

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `Erreur lors de l'upload de ${file.name}`);
        }
      }
      await refreshSubjectsAndLogs();
    } catch (err: any) {
      setApiError(err.message);
    } finally {
      setIsUploading(false);
      setUploadProgress("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleDeleteFile(filename: string) {
    if (!selectedSubjectName || !activeWorkspace) return;
    setConfirmState({
      isOpen: true,
      title: "Supprimer le document",
      message: `Supprimer le document "${filename}" de la base "${selectedSubjectName}" ?`,
      onConfirm: async () => {
        const token = await getFreshToken();
        const res = await fetch(
          `/api/workspaces/${activeWorkspace.id}/subjects/${encodeURIComponent(
            selectedSubjectName
          )}/files/${encodeURIComponent(filename)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || "Erreur lors de la suppression du fichier.");
        }
        await refreshSubjectsAndLogs();
      },
    });
  }

  async function handleRunPlaygroundQuery() {
    if (!selectedSubjectName || !testQuestion.trim() || !activeWorkspace) return;

    try {
      setIsQuerying(true);
      setTestResponse(null);
      setApiError(null);

      const token = await getFreshToken();
      const instruction =
        responseStyle === "strict"
          ? "Tu es un assistant factuel rigoureux. Utilise uniquement les documents fournis pour répondre de façon concise et précise. Si l'information est absente, dis-le clairement sans inventer."
          : "Tu es un assistant pédagogique. Synthétise clairement les informations pertinentes des documents fournis pour aider l'utilisateur, tout en restant fidèle aux sources.";

      const res = await fetch(`/api/workspaces/${activeWorkspace.id}/sandbox`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sujet: selectedSubjectName,
          question: testQuestion.trim(),
          systemInstruction: instruction,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur lors du test Gemini.");
      setTestResponse(data);
    } catch (err: any) {
      setTestResponse({ error: err.message });
    } finally {
      setIsQuerying(false);
    }
  }

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  }

  // Loading auth gate
  if (!authReady || isLoadingSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-slate-600 font-medium">
          <span className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <span>Chargement de votre session...</span>
        </div>
      </div>
    );
  }

  // Unauthenticated gate
  if (!firebaseUser || !idToken || !session) {
    return <LoginScreen externalError={authError} />;
  }

  // First-time user onboarding gate (unless Super Admin explicitly opening /u/legacy)
  if (session.needsOnboarding && !(session.user.isSuperAdmin && urlSlug === "legacy")) {
    return (
      <SlugOnboarding
        user={session.user}
        idToken={idToken}
        onLogout={handleLogout}
        onOpenLegacy={
          session.user.isSuperAdmin
            ? () => navigateToSlug("legacy")
            : undefined
        }
        onWorkspaceCreated={(ws) => {
          setSession({ ...session, workspace: ws, needsOnboarding: false });
          navigateToSlug(ws.slug);
        }}
      />
    );
  }

  const selectedSubject = subjects.find((s) => s.name === selectedSubjectName) || null;
  const filteredFiles = (selectedSubject?.files || []).filter((f) =>
    f.name.toLowerCase().includes(fileSearch.trim().toLowerCase())
  );
  const totalFilesCount = subjects.reduce((acc, s) => acc + (s.files?.length || 0), 0);
  const queryApiUrl = activeWorkspace
    ? `${window.location.origin}/api/u/${activeWorkspace.slug}/query`
    : "";
  const isInspectingOtherSpace =
    Boolean(session.workspace) &&
    Boolean(activeWorkspace) &&
    activeWorkspace!.id !== session.workspace!.id;

  const tabTitles: Record<ActiveTab, string> = {
    dashboard: "Tableau de bord",
    audit: "Logs & Traçabilité",
    settings: "Paramètres & Clé API",
    admin: "Super Admin",
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      {/* LEFT SIDEBAR (260px) */}
      <aside className="w-full md:w-[260px] shrink-0 bg-slate-900 text-slate-100 flex flex-col p-4 border-b md:border-b-0 md:border-r border-slate-800">
        <div className="px-2 py-2 mb-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5 text-sm font-bold text-white">
            <Database className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">Admin Connaissances</span>
          </div>
          {activeWorkspace && (
            <div className="mt-1.5 text-[11px] font-mono text-slate-400 truncate">
              /u/{activeWorkspace.slug}
            </div>
          )}
        </div>

        {isInspectingOtherSpace && session.workspace && (
          <div className="mb-4 p-3 bg-slate-800 rounded-xl border border-slate-700 space-y-2">
            <div className="text-[11px] text-amber-300 font-medium">
              Consultation : {activeWorkspace?.displayName}
            </div>
            <button
              type="button"
              onClick={() => {
                navigateToSlug(session.workspace!.slug);
                setActiveTab("dashboard");
              }}
              className="w-full py-1.5 px-2.5 bg-slate-700 hover:bg-slate-600 text-white text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Mon espace
            </button>
          </div>
        )}

        <nav className="space-y-1">
          <button
            type="button"
            onClick={() => setActiveTab("dashboard")}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "dashboard"
                ? "bg-slate-800 text-white"
                : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
            }`}
          >
            <Database className="w-4 h-4 shrink-0" />
            <span>Tableau de bord</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "audit"
                ? "bg-slate-800 text-white"
                : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>Logs & Traçabilité</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "settings"
                ? "bg-slate-800 text-white"
                : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            <span>Paramètres & Clé API</span>
          </button>

          {session.user.isSuperAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab("admin")}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === "admin"
                  ? "bg-blue-600 text-white"
                  : "text-blue-300 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" />
              <span>Super Admin</span>
            </button>
          )}
        </nav>

        {/* Subjects list */}
        <div className="mt-6 pt-4 border-t border-slate-800 flex-1 min-h-0 flex flex-col">
          <div className="px-2 mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-400">
              Sujets ({subjects.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTab("dashboard");
                setIsCreatingSubject(true);
              }}
              className="p-1 text-blue-400 hover:text-white hover:bg-slate-800 rounded transition-colors cursor-pointer"
              title="Ajouter un sujet"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1 overflow-y-auto pr-1">
            {subjects.length === 0 ? (
              <div className="px-2 py-2 text-xs text-slate-500">Aucun sujet créé</div>
            ) : (
              subjects.map((subj) => {
                const isSelected = selectedSubjectName === subj.name && activeTab === "dashboard";
                return (
                  <button
                    key={subj.name}
                    type="button"
                    onClick={() => {
                      setSelectedSubjectName(subj.name);
                      setActiveTab("dashboard");
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-slate-800 text-white font-semibold"
                        : "text-slate-300 hover:bg-slate-800/50 hover:text-white"
                    }`}
                  >
                    <span className="truncate">{subj.name}</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 ml-2 shrink-0">
                      {subj.files.length}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* User session card */}
        <div className="mt-4 pt-4 border-t border-slate-800">
          <div className="p-3 bg-slate-800 rounded-xl flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {session.user.photoURL ? (
                <img
                  src={session.user.photoURL}
                  alt={session.user.displayName}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
                  {session.user.displayName.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {session.user.displayName}
                </div>
                <div className="text-[11px] text-slate-400 truncate">{session.user.email}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="p-1.5 text-slate-400 hover:text-red-400 rounded-lg hover:bg-slate-700/60 transition-colors cursor-pointer shrink-0"
              title="Déconnexion"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* MAIN VIEWPORT */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, status + primary CTA on right */}
        <header className="bg-white border-b border-slate-200 px-6 sm:px-8 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Espace</span>
              <span aria-hidden="true">/</span>
              <span className="font-mono text-slate-700 truncate">
                {activeWorkspace?.slug || "..."}
              </span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-900 font-medium">{tabTitles[activeTab]}</span>
            </div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5 truncate">
              {activeTab === "admin"
                ? "Administration Globale & Comptes"
                : activeWorkspace?.displayName || "Console de Connaissances"}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {activeWorkspace && activeTab !== "admin" && (
              <div className="text-xs font-medium flex items-center gap-1.5 whitespace-nowrap">
                {activeWorkspace.status === "suspended" ? (
                  <span className="text-red-700 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5" /> Espace suspendu
                  </span>
                ) : activeWorkspace.apiKeyRequired ? (
                  <span className="text-emerald-700 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" /> Webhook protégé par clé
                  </span>
                ) : (
                  <span className="text-slate-600 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-blue-600" /> Webhook public actif
                  </span>
                )}
              </div>
            )}

            {activeTab === "dashboard" && (
              <button
                type="button"
                onClick={() => setIsCreatingSubject(true)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Nouveau sujet</span>
              </button>
            )}
          </div>
        </header>

        <div className="p-6 sm:p-8 flex-1 space-y-6">
          {apiError && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{apiError}</span>
              </div>
              <button
                type="button"
                onClick={() => setApiError(null)}
                className="text-xs font-semibold text-red-700 hover:underline cursor-pointer shrink-0"
              >
                Fermer
              </button>
            </div>
          )}

          {isLoadingWorkspace && !activeWorkspace ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-4">
              <div className="h-5 w-56 bg-slate-100 rounded animate-pulse" />
              <div className="h-24 w-full bg-slate-100 rounded animate-pulse" />
            </div>
          ) : activeTab === "admin" && session.user.isSuperAdmin ? (
            <SuperAdminView
              idToken={idToken}
              currentUserUid={session.user.uid}
              onOpenWorkspace={(slug) => {
                navigateToSlug(slug);
                setActiveTab("dashboard");
              }}
              onRequestConfirm={(opts) => setConfirmState({ ...opts, isOpen: true })}
            />
          ) : !activeWorkspace ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              Aucun espace sélectionné.
            </div>
          ) : activeTab === "settings" ? (
            <WorkspaceSettings
              workspace={activeWorkspace}
              idToken={idToken}
              onWorkspaceUpdated={(updated) => {
                setActiveWorkspace(updated);
                if (session.workspace && session.workspace.id === updated.id) {
                  setSession({ ...session, workspace: updated });
                }
                if (updated.slug !== urlSlug) {
                  navigateToSlug(updated.slug, true);
                }
              }}
              onRequestConfirm={(opts) => setConfirmState({ ...opts, isOpen: true })}
            />
          ) : activeTab === "audit" ? (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Journal d'activité de l'espace
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Traçabilité des créations, suppressions et indexations sur /u/{activeWorkspace.slug}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={refreshSubjectsAndLogs}
                  className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Actualiser
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                      <th className="py-2.5 px-4">Horodatage</th>
                      <th className="py-2.5 px-4">Auteur</th>
                      <th className="py-2.5 px-4">Action</th>
                      <th className="py-2.5 px-4">Cible</th>
                      <th className="py-2.5 px-4">Détails</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-400">
                          Aucune activité enregistrée pour cet espace.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {new Date(log.timestamp).toLocaleString("fr-FR")}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-800">{log.user}</td>
                          <td className="py-3 px-4 font-mono text-slate-700">{log.action}</td>
                          <td className="py-3 px-4 font-mono text-slate-900">{log.target}</td>
                          <td className="py-3 px-4 text-slate-600">{log.details}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          ) : (
            /* DASHBOARD TAB */
            <>
              {/* Create subject drawer */}
              {isCreatingSubject && (
                <section className="bg-white border border-slate-200 rounded-2xl p-6">
                  <h2 className="text-sm font-semibold text-slate-900 mb-1">
                    Créer un nouveau sujet de connaissances
                  </h2>
                  <p className="text-xs text-slate-500 mb-4">
                    Ce nom correspond au paramètre <span className="font-mono text-slate-700">sujet</span> envoyé par TypeBot (ex: RH, Support, FAQ).
                  </p>
                  <form onSubmit={handleCreateSubject} className="flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      required
                      maxLength={64}
                      value={newSubjectName}
                      onChange={(e) => setNewSubjectName(e.target.value)}
                      placeholder="Ex: Support ou Tarifs"
                      className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsCreatingSubject(false);
                          setNewSubjectName("");
                        }}
                        className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                      >
                        Annuler
                      </button>
                      <button
                        type="submit"
                        className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Créer le sujet
                      </button>
                    </div>
                  </form>
                </section>
              )}

              {/* 3 KPI cards */}
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <div className="text-xs font-medium text-slate-500">Sujets dans cet espace</div>
                  <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
                    {subjects.length}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <div className="text-xs font-medium text-slate-500">Documents indexés</div>
                  <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
                    {totalFilesCount}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <div className="text-xs font-medium text-slate-500">Actions journalisées</div>
                  <div className="text-2xl font-bold text-blue-600 tabular-nums mt-1.5">
                    {auditLogs.length}
                  </div>
                </div>
              </section>

              {/* Dedicated TypeBot URL Banner */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Zap className="w-4 h-4 text-blue-600" />
                      URL publique dédiée pour TypeBot
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {activeWorkspace.apiKeyRequired
                        ? `Protégée par votre clé d'accès (···${activeWorkspace.apiKeyHint}). Ajoutez l'en-tête x-api-key dans TypeBot.`
                        : "Accès ouvert pour les requêtes GET/POST. Vous pouvez activer une clé d'accès dans Paramètres."}
                      {activeWorkspace.isLegacy && (
                        <span> · L'alias historique /api/query reste également actif.</span>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("settings")}
                    className="text-xs font-semibold text-blue-600 hover:underline flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Gérer la clé et l'URL</span>
                  </button>
                </div>

                <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <code className="font-mono text-xs text-slate-900 break-all select-all">
                    {queryApiUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(queryApiUrl)}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUrl ? "URL copiée" : "Copier l'URL"}</span>
                  </button>
                </div>
              </section>

              {/* Main 2-column workspace: Documents (7) + Sandbox (5) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Documents Panel */}
                <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        {selectedSubject
                          ? `Documents · ${selectedSubject.name}`
                          : "Documents de la base"}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Archivés et indexés automatiquement sur Gemini File API
                      </p>
                    </div>
                    {selectedSubject && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start"
                      >
                        <UploadCloud className="w-3.5 h-3.5" />
                        <span>Charger un fichier</span>
                      </button>
                    )}
                  </div>

                  {selectedSubject ? (
                    <div className="p-6 space-y-5">
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDragging(false);
                          handleFileUpload(e.dataTransfer.files);
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                          isDragging
                            ? "border-blue-600 bg-blue-50/40"
                            : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          accept=".pdf,.docx,.doc,.txt,.md,.csv,.json,.xml,.html,.pptx,.xlsx"
                          onChange={(e) => handleFileUpload(e.target.files)}
                        />
                        {isUploading ? (
                          <div className="flex flex-col items-center gap-2">
                            <span className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                            <span className="text-xs font-semibold text-slate-700">
                              {uploadProgress}
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center gap-1.5">
                            <UploadCloud className="w-7 h-7 text-slate-400" />
                            <div className="text-xs font-semibold text-slate-700">
                              Glissez-déposez ou cliquez pour ajouter des documents à{" "}
                              <span className="text-blue-600">{selectedSubject.name}</span>
                            </div>
                            <div className="text-[11px] text-slate-400">
                              PDF, Markdown, TXT, CSV, DOCX, XLSX (max 10 MB)
                            </div>
                          </div>
                        )}
                      </div>

                      {selectedSubject.files.length > 0 && (
                        <div className="flex items-center justify-between gap-3">
                          <input
                            type="text"
                            value={fileSearch}
                            onChange={(e) => setFileSearch(e.target.value)}
                            placeholder="Filtrer les documents..."
                            className="w-full max-w-xs px-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                          />
                          <span className="text-xs text-slate-500 tabular-nums shrink-0">
                            {filteredFiles.length} / {selectedSubject.files.length}
                          </span>
                        </div>
                      )}

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                              <th className="py-2.5 px-3">Nom du document</th>
                              <th className="py-2.5 px-3 text-right">Taille</th>
                              <th className="py-2.5 px-3">Statut</th>
                              <th className="py-2.5 px-3 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredFiles.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="py-8 text-center text-slate-400">
                                  {selectedSubject.files.length === 0
                                    ? `Aucun document dans "${selectedSubject.name}". Ajoutez votre premier fichier ci-dessus.`
                                    : "Aucun fichier ne correspond à ce filtre."}
                                </td>
                              </tr>
                            ) : (
                              filteredFiles.map((file, idx) => (
                                <tr key={`${file.name}-${idx}`} className="hover:bg-slate-50 transition-colors">
                                  <td className="py-3 px-3">
                                    <div className="flex items-center gap-2.5">
                                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                                      <div className="min-w-0">
                                        <div className="font-semibold text-slate-900 truncate max-w-[220px]" title={file.name}>
                                          {file.name}
                                        </div>
                                        <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                          {new Date(file.uploadedAt).toLocaleDateString("fr-FR")}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {file.size ? `${(file.size / (1024 * 1024)).toFixed(2)} MB` : "—"}
                                  </td>
                                  <td className="py-3 px-3 whitespace-nowrap">
                                    {file.isIrrecoverable || !file.isAvailable ? (
                                      <span className="text-red-700 font-semibold">
                                        Rechargement requis
                                      </span>
                                    ) : (
                                      <span className="text-emerald-700 font-semibold">
                                        Indexé
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-3 px-3 text-right">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteFile(file.name)}
                                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                      title="Supprimer le document"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>

                      <div className="pt-4 border-t border-slate-100 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleDeleteSubject(selectedSubject.name)}
                          className="text-xs font-semibold text-red-600 hover:bg-red-50 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Supprimer le sujet "{selectedSubject.name}"</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-12 text-center space-y-3">
                      <Database className="w-9 h-9 text-slate-300 mx-auto" />
                      <div className="text-sm font-semibold text-slate-700">
                        Aucun sujet sélectionné
                      </div>
                      <p className="text-xs text-slate-500 max-w-sm mx-auto">
                        Créez votre premier sujet pour organiser vos documents et les interroger depuis TypeBot.
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsCreatingSubject(true)}
                        className="mt-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                      >
                        Créer mon premier sujet
                      </button>
                    </div>
                  )}
                </section>

                {/* Sandbox Playground Panel */}
                <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6">
                  <div className="pb-4 mb-5 border-b border-slate-100">
                    <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                      <Play className="w-4 h-4 text-blue-600" />
                      Bac à sable de requête
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Testez les réponses Gemini sur vos documents avant intégration
                    </p>
                  </div>

                  {selectedSubject ? (
                    <div className="space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Sujet ciblé
                        </label>
                        <input
                          type="text"
                          disabled
                          value={selectedSubject.name}
                          className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Mode de réponse
                        </label>
                        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setResponseStyle("strict")}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                              responseStyle === "strict"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Factuel strict
                          </button>
                          <button
                            type="button"
                            onClick={() => setResponseStyle("balanced")}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                              responseStyle === "balanced"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Synthèse guidée
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Question de test
                        </label>
                        <textarea
                          rows={3}
                          value={testQuestion}
                          onChange={(e) => setTestQuestion(e.target.value)}
                          placeholder="Ex: Quelle est la procédure de remboursement ?"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={isQuerying || !testQuestion.trim()}
                        onClick={handleRunPlaygroundQuery}
                        className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {isQuerying ? (
                          <>
                            <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Interrogation Gemini...</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>Exécuter la requête</span>
                          </>
                        )}
                      </button>

                      {testResponse && (
                        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                          <div className="font-semibold text-slate-500">Réponse générée</div>
                          {testResponse.error ? (
                            <div className="text-red-700">{testResponse.error}</div>
                          ) : (
                            <>
                              <div className="p-3 bg-white border border-slate-200 rounded-lg text-slate-800 leading-relaxed whitespace-pre-wrap">
                                {testResponse.answer}
                              </div>
                              {testResponse.sources && testResponse.sources.length > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  Sources :{" "}
                                  {testResponse.sources.map((s: any) => s.name).join(" · ")}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="py-8 text-center text-xs text-slate-400">
                      Sélectionnez ou créez un sujet pour utiliser le bac à sable.
                    </div>
                  )}
                </section>
              </div>

              {/* TypeBot integration snippet */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6">
                <h3 className="text-sm font-semibold text-slate-900 mb-1">
                  Configuration du bloc HTTP Request dans TypeBot
                </h3>
                <p className="text-xs text-slate-500 mb-4">
                  Utilisez ces paramètres pour connecter votre flux TypeBot directement à cet espace.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
                  <div className="bg-slate-900 text-slate-200 rounded-xl p-4 space-y-1.5">
                    <div className="text-blue-400 font-semibold font-sans">Requête HTTP</div>
                    <div>
                      <span className="text-slate-400">Méthode :</span> POST
                    </div>
                    <div className="break-all">
                      <span className="text-slate-400">URL :</span>{" "}
                      <span className="text-emerald-400">{queryApiUrl}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Content-Type :</span> application/json
                    </div>
                    {activeWorkspace.apiKeyRequired && (
                      <div>
                        <span className="text-slate-400">x-api-key :</span>{" "}
                        <span className="text-amber-300">{`gfs_live_...${activeWorkspace.apiKeyHint}`}</span>
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-900 text-slate-200 rounded-xl p-4">
                    <div className="text-blue-400 font-semibold font-sans mb-1.5">
                      Corps JSON envoyé par TypeBot
                    </div>
                    <pre className="text-[11px] text-slate-100 overflow-x-auto">
{`{
  "sujet": "${selectedSubject?.name || "Support"}",
  "question": "{{Question_utilisateur}}"
}`}
                    </pre>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </main>

      {/* Custom Confirmation Modal */}
      {confirmState.isOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 overflow-hidden">
            <div className="p-6">
              <div className="flex items-center gap-3 mb-3 text-amber-600">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">{confirmState.title}</h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">{confirmState.message}</p>
            </div>
            <div className="bg-slate-50 px-6 py-4 flex justify-end gap-3 border-t border-slate-100">
              <button
                type="button"
                disabled={confirmState.isProcessing}
                onClick={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={confirmState.isProcessing}
                onClick={async () => {
                  try {
                    setConfirmState((prev) => ({ ...prev, isProcessing: true }));
                    await confirmState.onConfirm();
                  } catch (err: any) {
                    setApiError(err.message);
                  } finally {
                    setConfirmState((prev) => ({
                      ...prev,
                      isOpen: false,
                      isProcessing: false,
                    }));
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                {confirmState.isProcessing ? "Traitement..." : "Confirmer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
