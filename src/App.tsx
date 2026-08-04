import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  FolderPlus,
  Trash2,
  UploadCloud,
  FileText,
  File,
  Code,
  Copy,
  Check,
  Play,
  Info,
  ExternalLink,
  ChevronRight,
  Database,
  HelpCircle,
  AlertCircle,
  Clock,
  Settings,
  Server,
  Layers,
  FileCheck,
  Zap,
  Shield,
  History,
  Activity,
  LogOut,
  User,
  FileType,
} from "lucide-react";
import { BotSubject, BotFile } from "./types.js";

export default function App() {
  // Session Authentication State
  const [token, setToken] = useState<string | null>(localStorage.getItem("gfs_admin_token"));
  const [currentUser, setCurrentUser] = useState<string | null>(localStorage.getItem("gfs_admin_user"));
  const [loginUsername, setLoginUsername] = useState<string>("");
  const [loginPassword, setLoginPassword] = useState<string>("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);

  // Core Database Stats
  const [subjects, setSubjects] = useState<BotSubject[]>([]);
  const [selectedSubjectName, setSelectedSubjectName] = useState<string>("");
  const [newSubjectName, setNewSubjectName] = useState<string>("");
  const [isCreatingSubject, setIsCreatingSubject] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Audit Logs State
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Upload state
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<string>("");

  // Testing Playground
  const [testQuestion, setTestQuestion] = useState<string>("");
  const [testTemperature, setTestTemperature] = useState<number>(0.2);
  const [testInstruction, setTestInstruction] = useState<string>("");
  const [isQuerying, setIsQuerying] = useState<boolean>(false);
  const [testResponse, setTestResponse] = useState<any | null>(null);

  // Copy helpers
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [copiedToken, setCopiedToken] = useState<boolean>(false);

  // Active view tabs
  const [activeTab, setActiveTab] = useState<"dashboard" | "audit">("dashboard");

  // Custom Confirmation Modal state to bypass iframe confirm() blocking
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: "",
    message: "",
    onConfirm: () => {},
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Live URL
  const queryApiUrl = `${window.location.origin}/api/query`;

  useEffect(() => {
    if (token) {
      fetchSubjects();
      fetchLogs();
    }
  }, [token]);

  async function fetchSubjects() {
    if (!token) return;
    try {
      const res = await fetch("/api/subjects", {
        headers: { "Authorization": `Bearer ${token}` },
      });
      if (res.status === 401) {
        handleLogout();
        return;
      }
      if (!res.ok) throw new Error("Impossible de charger les sujets.");
      const data = await res.json();
      setSubjects(data);
      if (data.length > 0 && !selectedSubjectName) {
        setSelectedSubjectName(data[0].name);
      }
    } catch (err: any) {
      setApiError(err.message || "Erreur de connexion avec le serveur.");
    }
  }

  async function fetchLogs() {
    if (!token) return;
    try {
      const res = await fetch("/api/audit-logs", {
        headers: { "Authorization": `Bearer ${token}` },
      });
      if (res.status === 401) {
        handleLogout();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data);
      }
    } catch (err) {
      console.error("Failed to fetch logs:", err);
    }
  }

  const selectedSubject = subjects.find((s) => s.name === selectedSubjectName);

  // Aggregate stats
  const totalSubjectsCount = subjects.length;
  const totalFilesCount = subjects.reduce((acc, curr) => acc + curr.files.length, 0);

  // Login handler
  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!loginUsername.trim() || !loginPassword) return;

    try {
      setIsLoggingIn(true);
      setLoginError(null);
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Identifiants invalides.");
      }

      localStorage.setItem("gfs_admin_token", data.token);
      localStorage.setItem("gfs_admin_user", data.username);
      setToken(data.token);
      setCurrentUser(data.username);
    } catch (err: any) {
      setLoginError(err.message || "Erreur de authentification.");
    } finally {
      setIsLoggingIn(false);
    }
  }

  // Logout handler
  function handleLogout() {
    if (token) {
      fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Authorization": `Bearer ${token}` },
      });
    }
    localStorage.removeItem("gfs_admin_token");
    localStorage.removeItem("gfs_admin_user");
    setToken(null);
    setCurrentUser(null);
    setSubjects([]);
    setAuditLogs([]);
  }

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!newSubjectName.trim() || !token) return;

    try {
      setApiError(null);
      const res = await fetch("/api/subjects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify({ name: newSubjectName }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur lors de la création.");

      setSubjects((prev) => [...prev, data]);
      setSelectedSubjectName(data.name);
      setNewSubjectName("");
      setIsCreatingSubject(false);
      fetchLogs(); // Refresh activity log
    } catch (err: any) {
      setApiError(err.message);
    }
  }

  async function handleDeleteSubject(name: string) {
    if (!token) return;
    setConfirmState({
      isOpen: true,
      title: "Supprimer la base de connaissances",
      message: `Êtes-vous sûr de vouloir supprimer la base de connaissances "${name}" ? Tous les documents associés seront supprimés définitivement.`,
      onConfirm: async () => {
        try {
          setApiError(null);
          const res = await fetch(`/api/subjects/${name}`, {
            method: "DELETE",
            headers: { "Authorization": `Bearer ${token}` },
          });

          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || "Erreur de suppression.");
          }

          setSubjects((prev) => prev.filter((s) => s.name !== name));
          if (selectedSubjectName === name) {
            const remaining = subjects.filter((s) => s.name !== name);
            setSelectedSubjectName(remaining.length > 0 ? remaining[0].name : "");
          }
          fetchLogs(); // Refresh activity log
        } catch (err: any) {
          setApiError(err.message);
        } finally {
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        }
      }
    });
  }

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0 || !selectedSubjectName || !token) return;

    try {
      setApiError(null);
      setIsUploading(true);
      
      const fileCount = files.length;
      for (let i = 0; i < fileCount; i++) {
        const file = files[i];
        setUploadProgress(`Téléversement et indexation (${i + 1}/${fileCount}) : "${file.name}"...`);

        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(`/api/subjects/${selectedSubjectName}/upload`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}` },
          body: formData,
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            `Erreur lors du transfert de "${file.name}" : ${data.error || "Erreur"}`
          );
        }
      }

      await fetchSubjects();
      await fetchLogs(); // Refresh activity log
      setUploadProgress("");
    } catch (err: any) {
      setApiError(err.message || "Erreur lors de l'envoi.");
    } finally {
      setIsUploading(false);
      // Reset input value to allow selecting the same files again if needed
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleDeleteFile(filename: string) {
    if (!selectedSubjectName || !token) return;
    setConfirmState({
      isOpen: true,
      title: "Supprimer le document",
      message: `Supprimer le document "${filename}" de la base de connaissances ?`,
      onConfirm: async () => {
        try {
          setApiError(null);
          const res = await fetch(`/api/subjects/${selectedSubjectName}/files/${encodeURIComponent(filename)}`, {
            method: "DELETE",
            headers: { "Authorization": `Bearer ${token}` },
          });

          if (!res.ok) {
            const data = await res.json();
            throw new Error(data.error || "Erreur lors de la suppression du fichier.");
          }

          await fetchSubjects();
          await fetchLogs(); // Refresh activity log
        } catch (err: any) {
          setApiError(err.message);
        } finally {
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        }
      }
    });
  }

  // Live Query Testing Sandbox (Public endpoint sandbox test)
  async function handleRunPlaygroundQuery() {
    if (!selectedSubjectName || !testQuestion.trim()) return;

    try {
      setIsQuerying(true);
      setTestResponse(null);

      const payload: any = {
        sujet: selectedSubjectName,
        question: testQuestion,
        temperature: testTemperature,
      };
      if (testInstruction.trim()) {
        payload.systemInstruction = testInstruction;
      }

      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      setTestResponse(data);
    } catch (err: any) {
      setTestResponse({ error: err.message || "Impossible d'interroger le webhook." });
    } finally {
      setIsQuerying(false);
    }
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave() {
    setIsDragging(false);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      handleFileUpload(e.dataTransfer.files);
    }
  }

  const copyToClipboard = (text: string, setCopied: (v: boolean) => void) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const jsonExample = `{
  "sujet": "${selectedSubjectName || "RH"}",
  "question": "Quelle est la procédure ?"
}`;

  // RENDER OPTION A: LOGIN PAGE OVERLAY (If not logged in)
  if (!token) {
    return (
      <div id="login-screen" className="min-h-screen w-full flex items-center justify-center bg-slate-900 bg-cover bg-center p-4" style={{ backgroundImage: "linear-gradient(135deg, #0F172A 0%, #1E293B 100%)" }}>
        <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden">
          
          {/* Header */}
          <div className="p-8 text-center bg-slate-50 border-b border-slate-100">
            <div className="w-12 h-12 mx-auto rounded-xl bg-gradient-to-br from-blue-600 to-indigo-500 flex items-center justify-center text-white font-bold text-xl shadow-md mb-4">
              CF
            </div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">Console CloudSync GFS</h2>
            <p className="text-xs text-slate-500 mt-1.5 font-medium leading-relaxed">
              Veuillez vous connecter pour gérer et synchroniser la base de connaissances des chatbots.
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleLogin} className="p-8 space-y-5">
            {loginError && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-600 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-1.5">
                Utilisateur
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400">
                  <User className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  required
                  placeholder="ex: christof.thomas@gmail.com"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  className="w-full text-xs pl-10 pr-3 py-3 border border-slate-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-blue-600 bg-slate-50/50 font-semibold text-slate-800 placeholder-slate-400"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-1.5">
                Mot de Passe
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-slate-400">
                  <Shield className="w-4 h-4" />
                </span>
                <input
                  type="password"
                  required
                  placeholder="••••••••••••"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full text-xs pl-10 pr-3 py-3 border border-slate-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-blue-600 bg-slate-50/50 font-semibold text-slate-800"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-3.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-lg transition-colors cursor-pointer flex items-center justify-center gap-2"
            >
              {isLoggingIn ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  Connexion en cours...
                </>
              ) : (
                "S'authentifier"
              )}
            </button>
          </form>

          {/* Prompt tips */}
          <div className="px-8 pb-8 text-center">
            <div className="inline-flex items-center gap-1.5 text-[10px] text-slate-400 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-100">
              <Zap className="w-3 h-3 text-amber-500 animate-pulse" />
              <span>Défaut : <strong>gfs2026</strong></span>
            </div>
          </div>

        </div>
      </div>
    );
  }

  // RENDER OPTION B: MAIN PRIVATE ADMIN CONSOLE
  return (
    <div id="app-container" className="flex flex-col md:flex-row min-h-screen w-full bg-[#F8FAFC] text-[#1E293B] font-sans selection:bg-blue-100 selection:text-blue-900">
      
      {/* 1. SIDEBAR (Left panel styled in #0F172A visual) */}
      <aside className="w-full md:w-72 bg-[#0F172A] text-[#F8FAFC] flex flex-col p-6 shrink-0 border-b md:border-b-0 md:border-r border-slate-800">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#3B82F6] to-[#60A5FA]" />
            <span className="font-bold text-lg tracking-tight">CloudSync GFS</span>
          </div>

          <button
            onClick={handleLogout}
            title="Se déconnecter"
            className="md:hidden p-1.5 bg-slate-800 text-slate-300 rounded hover:text-white transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {/* Sidebar Nav Items */}
        <nav className="flex-grow space-y-1.5 mb-6">
          <div className="text-slate-500 text-[10px] font-bold uppercase tracking-widest pl-3 mb-2">
            Gestion du Savoir
          </div>

          <button
            onClick={() => setActiveTab("dashboard")}
            className={`w-full flex items-center justify-between p-3 rounded-lg transition-colors text-xs font-semibold ${
              activeTab === "dashboard" ? "bg-[#1E293B] text-white" : "text-slate-300 hover:bg-[#1E293B]"
            }`}
          >
            <div className="flex items-center gap-3">
              <span className="text-xl">📊</span> Tableau de bord
            </div>
          </button>

          <button
            onClick={() => setActiveTab("audit")}
            className={`w-full flex items-center justify-between p-3 rounded-lg transition-colors text-xs font-semibold ${
              activeTab === "audit" ? "bg-[#1E293B] text-white" : "text-slate-300 hover:bg-[#1E293B]"
            }`}
          >
            <div className="flex items-center gap-3">
              <span className="text-xl">📜</span> Logs & Traçabilité
            </div>
          </button>

          {/* Dynamic Subject Quick Navigator */}
          <div className="pt-4">
            <div className="text-slate-500 text-[10px] font-bold uppercase tracking-widest pl-3 mb-2 flex items-center justify-between pr-3">
              <span>Bases de connaissances</span>
              <button
                onClick={() => setIsCreatingSubject(true)}
                className="text-[#60A5FA] hover:text-white transition-colors"
                title="Ajouter un sujet"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1 max-h-[220px] overflow-y-auto pr-1">
              {subjects.length === 0 ? (
                <div className="text-xs text-slate-500 italic pl-3 pt-1">Aucune base créée</div>
              ) : (
                subjects.map((subj) => (
                  <button
                    key={subj.name}
                    onClick={() => {
                      setSelectedSubjectName(subj.name);
                      setActiveTab("dashboard");
                    }}
                    className={`w-full flex items-center justify-between p-2.5 rounded-lg text-xs font-medium transition-all ${
                      selectedSubjectName === subj.name && activeTab === "dashboard"
                        ? "bg-[#1E293B] text-[#F8FAFC] font-semibold border-l-4 border-blue-500"
                        : "text-slate-400 hover:bg-[#1e293b]/50 hover:text-slate-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 overflow-hidden truncate">
                      <span className="shrink-0 text-slate-500">📁</span>
                      <span className="truncate">{subj.name}</span>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 bg-slate-800 text-slate-300 rounded-md shrink-0">
                      {subj.files.length}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </nav>

        {/* User Session card bottom Widget */}
        <div className="mt-auto pt-4 border-t border-slate-800 space-y-3">
          <div className="p-3 bg-[#1E293B] rounded-xl text-xs space-y-2 border border-slate-800/60">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 text-[90%] uppercase tracking-wider font-semibold">Session active</span>
              <button
                onClick={handleLogout}
                className="text-slate-400 hover:text-red-400 transition-colors"
                title="Déconnexion"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-hidden">
              <div className="w-5 h-5 rounded-full bg-blue-500 flex items-center justify-center text-[10px] text-white font-bold shrink-0">
                {currentUser ? currentUser.charAt(0).toUpperCase() : "A"}
              </div>
              <div className="font-semibold text-[#F8FAFC] truncate" title={currentUser || "Administrateur"}>
                {currentUser || "Administrateur"}
              </div>
            </div>
          </div>

          <div className="p-3 bg-slate-900/50 rounded-xl text-[10px] space-y-1 text-slate-500 text-center">
            <div>Projet Actif : <strong>gfs-typebot-42</strong></div>
          </div>
        </div>
      </aside>

      {/* 2. MAIN CONTENT PANE */}
      <div className="flex-grow flex flex-col p-6 sm:p-8 min-w-0">
        
        {/* Header toolbar */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between mb-8 pb-4 border-b border-slate-200 gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
              {activeTab === "dashboard" ? "Console d'Intégration" : "Journal d'Audit & Sécurité"}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {activeTab === "dashboard" 
                ? "Interfaçage webhook et indexation de vos documents pour Typebot" 
                : "Traçabilité complète des modifications de la base de connaissances"}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-center">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 text-xs font-semibold rounded-full border border-emerald-200">
              <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></span>
              Cloud Run: Opérationnel
            </span>
          </div>
        </header>

        {/* Global Stats Grid from Sleek Design */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-8">
          <div className="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-sm hover:border-[#BFDBFE] transition-colors">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2">
              Bases de connaissances
            </div>
            <div className="text-3xl font-bold text-[#0F172A]">
              {totalSubjectsCount}
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-sm hover:border-[#BFDBFE] transition-colors">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2">
              Documents Certifiés (GCS)
            </div>
            <div className="text-3xl font-bold text-[#0F172A]">
              {totalFilesCount}
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-[#E2E8F0] shadow-sm hover:border-[#BFDBFE] transition-colors">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2">
              Actions d'Editions Loggées
            </div>
            <div className="text-3xl font-bold text-indigo-600">
              {auditLogs.length}
            </div>
          </div>
        </section>

        {/* Global API Error Banner */}
        <AnimatePresence>
          {apiError && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mb-8 p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex items-start gap-2.5 shadow-sm"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="flex-1">
                <p className="font-semibold">Erreur système détectée</p>
                <p className="opacity-90 text-xs">{apiError}</p>
              </div>
              <button
                onClick={() => setApiError(null)}
                className="text-xs text-red-500 hover:text-red-700 font-bold px-2 py-1"
              >
                Ignorer
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Creating subject inline overlay */}
        <AnimatePresence>
          {isCreatingSubject && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="mb-8 p-6 bg-white border border-[#E2E8F0] shadow-md rounded-2xl animate-fade-in"
            >
              <h3 className="text-[#0F172A] font-bold text-sm mb-2 flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-blue-600" /> Créer une nouvelle base pour vos Bots
              </h3>
              <p className="text-xs text-slate-500 mb-4">
                Entrez le nom de la base (ex: <strong>RH</strong>, <strong>FESC</strong>, <strong>Contrats</strong>). Ce nom sera le paramètre <code>sujet</code> envoyé par votre webhook.
              </p>
              <form onSubmit={handleCreateSubject} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  required
                  placeholder="EX: RH ou Support"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  className="flex-grow text-xs border border-slate-200 rounded-xl px-4 py-3 bg-slate-50 focus:outline-none focus:ring-1 focus:ring-blue-500 placeholder-slate-400 font-semibold"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingSubject(false);
                      setNewSubjectName("");
                    }}
                    className="text-xs text-slate-500 hover:text-slate-700 px-4 py-3"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    className="bg-[#0F172A] text-white font-bold text-xs hover:bg-[#1E293B] px-5 py-3 rounded-xl transition-colors"
                  >
                    Valider la base
                  </button>
                </div>
              </form>
            </motion.div>
          )}
        </AnimatePresence>

        {/* TAB SWITCHED CONTENT */}
        {activeTab === "dashboard" ? (
          <>
            {/* Endpoint Section: Webhook integration help */}
            <section className="bg-gradient-to-r from-[#EFF6FF] to-[#DBEAFE] border border-[#BFDBFE] p-6 rounded-2xl mb-8 relative overflow-hidden">
              <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-[#1E40AF] flex items-center gap-2">
                    <span className="p-1.5 bg-blue-100 rounded-lg text-blue-700">
                      <Zap className="w-4 h-4" />
                    </span>
                    Webhook HTTP pour TypeBot (URL Publique)
                  </div>
                  <p className="text-xs text-blue-800/85 mt-2 leading-relaxed max-w-2xl">
                    Ceci est l'URL de votre connecteur. Configurez-la dans vos requêtes HTTP TypeBot.
                    <span className="block mt-1 font-semibold text-rose-700">⚠️ Note: En aperçu AI Studio, les requêtes anonymes externes reçoivent un portail de vérification de cookies Google. L'intégration directe Typebot fonctionnera pleinement une fois l'application déployée sur votre Cloud Run propre.</span>
                  </p>
                </div>
                <div className="text-xs text-[#1E40AF] font-semibold shrink-0">
                  Hébergé sur Cloud Run
                </div>
              </div>

              <div className="mt-5 bg-white p-4 rounded-xl flex flex-col sm:flex-row items-stretch sm:items-center justify-between border border-[#BFDBFE] gap-3">
                <span className="text-xs font-mono text-[#1E3A8A] break-all select-all font-semibold self-center">
                  {queryApiUrl}
                </span>
                <button
                  onClick={() => copyToClipboard(queryApiUrl, setCopiedUrl)}
                  className="bg-[#2563EB] hover:bg-blue-700 text-white px-5 py-2.5 rounded-lg text-xs font-bold shrink-0 transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> COPIÉ !
                    </>
                  ) : (
                    "COPIER L'URL"
                  )}
                </button>
              </div>
            </section>

            {/* Dashboard Body Grid split: left (files table) / right (Typebot sandbox) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              
              {/* FILES MANAGER PANEL (7 cols) */}
              <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E2E8F0] shadow-sm overflow-hidden flex flex-col">
                <div className="p-5 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/45">
                  <div>
                    <h2 className="text-base font-semibold text-[#0F172A]">
                      Documents joints à l'administration
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Les documents sont archivés sur GCS et indexés chez Gemini
                    </p>
                  </div>

                  {selectedSubject && (
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="bg-[#0F172A] hover:bg-slate-800 text-white px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors flex items-center gap-2 shrink-0 self-start"
                    >
                      <UploadCloud className="w-3.5 h-3.5" /> Charger un document
                    </button>
                  )}
                </div>

                {selectedSubject ? (
                  <div className="p-6">
                    
                    {/* Drag / Drop Area */}
                    <div
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      onClick={() => fileInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer mb-6 transition-all ${
                        isDragging
                          ? "border-blue-500 bg-blue-50/40"
                          : "border-slate-200 hover:border-slate-300 hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <input
                        type="file"
                        multiple
                        ref={fileInputRef}
                        onChange={(e) => handleFileUpload(e.target.files)}
                        className="hidden"
                        accept=".pdf,.docx,.doc,.txt,.md,.pptx,.xlsx"
                      />
                      {isUploading ? (
                        <div className="flex flex-col items-center">
                          <div className="w-7 h-7 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mb-2"></div>
                          <p className="text-xs font-semibold text-slate-600">{uploadProgress}</p>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center">
                          <UploadCloud className="w-8 h-8 text-slate-400 mb-2" />
                          <p className="text-xs font-semibold text-slate-700">
                            Glissez-déposez ou cliquez ici pour charger un ou plusieurs fichiers pour <strong className="text-blue-600">{selectedSubject.name}</strong>
                          </p>
                          <p className="text-[10px] text-slate-400 mt-1">
                            PDF, DOCX, TXT, MD, PPTX, XLSX (max 10MB)
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Table structure as defined by Sleek Interface */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs text-slate-600">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-400 font-bold uppercase tracking-wider text-[10px] bg-[#F8FAFC]">
                            <th className="py-2.5 px-3">Nom du document</th>
                            <th className="py-2.5 px-3">Taille</th>
                            <th className="py-2.5 px-3">Statut index</th>
                            <th className="py-2.5 px-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-medium">
                          {selectedSubject.files.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-8 text-center text-slate-400 italic">
                                Aucun document associé à "{selectedSubject.name}".
                              </td>
                            </tr>
                          ) : (
                            selectedSubject.files.map((file, idx) => (
                              <tr key={`${file.name}-${idx}`} className="hover:bg-slate-50/55 transition-colors group">
                                <td className="py-3 px-3">
                                  <div className="flex items-center gap-2.5 min-w-[190px]">
                                    <span className="text-base text-slate-500">📄</span>
                                    <div className="truncate shrink-0 max-w-[170px] sm:max-w-[240px]">
                                      <p className="font-semibold text-slate-800 text-xs truncate" title={file.name}>
                                        {file.name}
                                      </p>
                                      <p className="text-[9px] text-slate-400 leading-none mt-0.5">
                                        Importé le {new Date(file.uploadedAt).toLocaleString()}
                                      </p>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-slate-500">
                                  {file.size ? `${(file.size / (1024 * 1024)).toFixed(2)} MB` : "Non spécifié"}
                                </td>
                                <td className="py-3 px-3">
                                  {file.isIrrecoverable || !file.isAvailable ? (
                                    <span className="inline-flex items-center gap-1 text-red-700 font-bold text-[10px] bg-red-50 px-2.5 py-1 rounded-md border border-red-200" title={file.error || "Ce document date d'une ancienne session du serveur et ses données physiques ne sont plus présentes. Supprimez et ré-uploadez ce document pour rétablir son indexation saine."}>
                                      ⚠️ Perdu / Recharger requis
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-emerald-600 font-bold text-[10px] bg-emerald-50 px-2 py-0.5 rounded">
                                      ● Indexé (Gemini)
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right">
                                  <button
                                    onClick={() => handleDeleteFile(file.name)}
                                    className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-md transition-all border border-transparent group-hover:border-slate-200"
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

                    {/* Delete subject trigger */}
                    <div className="mt-8 pt-4 border-t border-slate-100 flex justify-end">
                      <button
                        onClick={() => handleDeleteSubject(selectedSubject.name)}
                        className="text-xs text-red-600 hover:text-red-700 font-bold flex items-center gap-2 px-3 py-1.5 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Supprimer toute la base "{selectedSubject.name}"
                      </button>
                    </div>

                  </div>
                ) : (
                  <div className="p-12 text-center text-slate-400 italic flex flex-col items-center justify-center">
                    <Database className="w-10 h-10 text-slate-300 mb-2" />
                    <p className="text-xs font-semibold">
                      Sélectionnez une base de connaissances à gauche ou créez-en une nouvelle.
                    </p>
                  </div>
                )}
              </section>

              {/* PLAYGROUND SANDBOX PANEL (5 cols) */}
              <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E2E8F0] shadow-sm p-6">
                <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-5">
                  <div>
                    <h2 className="text-base font-semibold text-[#0F172A] flex items-center gap-2">
                      <Play className="w-4 h-4 text-indigo-500" /> Bac à sable & Test d'API
                    </h2>
                    <p className="text-xs text-slate-500">
                      Simulez l'appel HTTP natif de TypeBot
                    </p>
                  </div>
                </div>

                {selectedSubject ? (
                  <div className="space-y-4">
                    
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        Sujet Actif
                      </label>
                      <input
                        type="text"
                        disabled
                        value={selectedSubjectName}
                        className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 cursor-not-allowed text-indigo-700 font-semibold"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                        Question de test pour TypeBot
                      </label>
                      <textarea
                        rows={2.5}
                        placeholder="Ex: Quelle est la procédure de remboursement ?"
                        value={testQuestion}
                        onChange={(e) => setTestQuestion(e.target.value)}
                        className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-700 font-medium"
                      />
                    </div>

                    <div className="flex gap-4 items-center">
                      <div className="flex-1">
                        <div className="flex justify-between text-[10px] uppercase font-bold tracking-wider text-slate-500 mb-1">
                          <span>Température</span>
                          <span>{testTemperature}</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.1"
                          value={testTemperature}
                          onChange={(e) => setTestTemperature(parseFloat(e.target.value))}
                          className="w-full h-1 bg-[#E2E8F0] rounded-lg appearance-none cursor-pointer accent-[#2563EB]"
                        />
                      </div>
                    </div>

                    <button
                      onClick={handleRunPlaygroundQuery}
                      disabled={isQuerying || !testQuestion.trim()}
                      className="w-full py-2.5 bg-[#0F172A] hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-all disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                    >
                      {isQuerying ? (
                        <>
                          <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                          Recherche sémantique...
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" /> Lancer la requête HTTP
                        </>
                      )}
                    </button>

                    {/* Playground Output */}
                    {testResponse && (
                      <div className="mt-4 p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                        <p className="text-[10px] font-bold uppercase text-slate-400 tracking-wider mb-2">Answer (TypeBot Output)</p>
                        
                        {testResponse.error ? (
                          <p className="text-red-600 bg-red-50 p-2.5 rounded border border-red-200 break-all truncate">{testResponse.error}</p>
                        ) : (
                          <div className="space-y-3">
                            <div className="p-3 bg-white border border-slate-200/80 rounded-lg font-sans text-slate-800 text-xs leading-relaxed">
                              {testResponse.answer}
                            </div>
                            {testResponse.sources && testResponse.sources.length > 0 && (
                              <div>
                                <p className="text-[9px] font-bold uppercase text-[#64748B] tracking-wider mb-1">Sources utilisées :</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {testResponse.sources.map((s: any, idx: number) => (
                                    <span key={idx} className="bg-slate-200/60 text-slate-700 px-2 py-0.5 rounded text-[10px] font-semibold border border-slate-300/40">
                                      📄 {s.name}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                  </div>
                ) : (
                  <div className="py-6 text-center text-slate-400 text-xs italic">
                    Sélectionnez une base pour configurer le simulateur.
                  </div>
                )}
              </section>

            </div>

            {/* Integration guides */}
            <section className="bg-white rounded-2xl border border-slate-200 p-6 mt-8">
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 mb-3">
                 Configuration requise de l'intégration dans TypeBot
              </h3>
              <p className="text-xs text-slate-500 mb-4 leading-relaxed">
                Dans l'éditeur de flux Typebot, ajoutez un bloc d'action <strong>HTTP Request</strong> configurez-le ainsi :
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono text-slate-300">
                <div className="bg-slate-900 rounded-xl p-4 border border-slate-800">
                  <span className="text-blue-400 font-bold">// Block: HTTP REST Trigger</span>
                  <p className="text-purple-400 mt-2">Method: <span className="text-white">POST</span></p>
                  <p className="text-purple-400">URL: <span className="text-emerald-400 bg-slate-950/40 px-1 rounded select-all break-all">{queryApiUrl}</span></p>
                  <p className="text-purple-400 mt-2">Headers:</p>
                  <div className="pl-4 text-white">
                    Content-Type: application/json
                  </div>
                </div>
                
                <div className="bg-slate-900 rounded-xl p-4 border border-slate-800 relative">
                  <span className="text-blue-400 font-bold">// Response Layout Structure ({`"JSON"`})</span>
                  <pre className="text-white/90 text-[11px] whitespace-pre p-2 overflow-auto bg-slate-950/40 rounded-lg mt-2 font-mono">
{`{
  "answer": "La réponse de l'AI...",
  "sources": [
    { "name": "document.pdf", "mimeType": "application/pdf" }
  ],
  "sujet": "RH"
}`}
                  </pre>
                  <div className="mt-2 text-[10px] text-slate-400 font-sans italic">
                    La réponse synthétisée est stockée dans la variable <strong>answer</strong> de votre webhook TypeBot.
                  </div>
                </div>
              </div>
            </section>
          </>
        ) : (
          /* TRACEABILITE / AUDIT LOGS TAB VIEW */
          <section className="bg-white rounded-2xl border border-[#E2E8F0] shadow-sm p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-6">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A] flex items-center gap-2">
                  <History className="w-4 h-4 text-indigo-500" /> Journal d'Activité GFS & Traçabilité
                </h2>
                <p className="text-xs text-slate-500">
                  Historique d'audit listant chronologiquement qui a actualisé la base de connaissances du chatbot.
                </p>
              </div>
              <button
                onClick={fetchLogs}
                className="text-xs font-bold text-blue-600 hover:text-blue-700 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer"
              >
                Actualiser les rails
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-400 font-bold uppercase tracking-wider text-[10px] bg-[#F8FAFC]">
                    <th className="py-3 px-4">Horodatage</th>
                    <th className="py-3 px-4">Auteur / Courriel</th>
                    <th className="py-3 px-4">Opération</th>
                    <th className="py-3 px-4">Cible</th>
                    <th className="py-3 px-4">Détail des actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400 italic">
                        Aucun journal d'activité enregistré pour le moment.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-[10.5px] text-slate-500 whitespace-nowrap">
                          {new Date(log.timestamp).toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0"></span>
                            <span className="font-semibold text-slate-800">{log.user}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className={`inline-flex items-center gap-1 font-bold text-[9px] uppercase px-2 py-0.5 rounded ${
                            log.action === "UPLOAD_FILE" ? "bg-emerald-50 text-emerald-700" :
                            log.action === "CREATE_SUBJECT" ? "bg-blue-50 text-blue-700" :
                            "bg-rose-50 text-rose-700"
                          }`}>
                            {log.action === "UPLOAD_FILE" ? "[+] Import" :
                             log.action === "CREATE_SUBJECT" ? "[*] Base" : "[-] Delete"}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono font-bold text-slate-700 break-all max-w-[140px] truncate" title={log.target}>
                          {log.target}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 font-medium">
                          {log.details}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-6 p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-indigo-500 mt-0.5 shrink-0" />
              <p className="text-xs text-slate-500 leading-relaxed">
                Ce journal d'audit est persistant, sécurisé et sauvegardé sur votre base de stockage synchronisée. Il garantit la traçabilité complète des modifications de documents (fichiers uploadés et sujets créés/effacés) apportées à la base de connaissances.
              </p>
            </div>
          </section>
        )}

      </div>

      {/* Custom Confirmation Modal to bypass sandboxed iframe confirm() blocking */}
      {confirmState.isOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-6">
              <div className="flex items-center gap-3 mb-4 text-amber-600">
                <AlertCircle className="w-6 h-6 shrink-0" />
                <h3 className="text-lg font-bold text-slate-900">{confirmState.title}</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                {confirmState.message}
              </p>
            </div>
            <div className="bg-slate-50 px-6 py-4 flex justify-end gap-3 border-t border-slate-100">
              <button
                type="button"
                className="px-4 py-2 text-sm font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                onClick={() => setConfirmState(prev => ({ ...prev, isOpen: false }))}
              >
                Annuler
              </button>
              <button
                type="button"
                className="px-4 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 active:bg-red-800 rounded-xl shadow-sm transition-all cursor-pointer"
                onClick={() => {
                  confirmState.onConfirm();
                }}
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
