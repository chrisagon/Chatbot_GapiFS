import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Archive,
  ExternalLink,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  Users,
} from "lucide-react";
import { AdminOverviewResponse, Workspace } from "../types.js";

interface SuperAdminViewProps {
  idToken: string;
  currentUserUid: string;
  onOpenWorkspace: (slug: string) => void;
  onRequestConfirm: (opts: { title: string; message: string; onConfirm: () => Promise<void> }) => void;
}

export function SuperAdminView({
  idToken,
  currentUserUid,
  onOpenWorkspace,
  onRequestConfirm,
}: SuperAdminViewProps) {
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  async function fetchOverview() {
    try {
      setIsLoading(true);
      setError(null);
      const res = await fetch("/api/admin/overview", {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Impossible de charger la vue Super Admin.");
      setData(json);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    fetchOverview();
  }, [idToken]);

  async function toggleWorkspaceStatus(ws: Workspace) {
    const nextStatus = ws.status === "active" ? "suspended" : "active";
    onRequestConfirm({
      title: nextStatus === "suspended" ? "Suspendre l'espace" : "Réactiver l'espace",
      message:
        nextStatus === "suspended"
          ? `L'espace "${ws.displayName}" (/u/${ws.slug}) ne répondra plus aux requêtes TypeBot et ses modifications seront bloquées.`
          : `Réactiver l'espace "${ws.displayName}" (/u/${ws.slug}) ?`,
      onConfirm: async () => {
        try {
          setBusyId(ws.id);
          const res = await fetch(`/api/admin/workspaces/${ws.id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ status: nextStatus }),
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Erreur lors de la mise à jour.");
          await fetchOverview();
        } catch (err: any) {
          setError(err.message);
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  async function toggleAdminRole(uid: string, email: string | undefined, currentlyAdmin: boolean) {
    try {
      setBusyId(uid);
      const res = await fetch("/api/admin/admins", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ uid, email, grant: !currentlyAdmin }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erreur lors de la modification du rôle.");
      await fetchOverview();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  if (isLoading && !data) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-4">
        <div className="h-5 w-48 bg-slate-100 rounded animate-pulse" />
        <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
        <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
      </div>
    );
  }

  const filteredWorkspaces = (data?.workspaces || []).filter((w) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      w.slug.toLowerCase().includes(q) ||
      w.displayName.toLowerCase().includes(q) ||
      (w.ownerEmail || "").toLowerCase().includes(q)
    );
  });

  const filteredUsers = (data?.users || []).filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.displayName.toLowerCase().includes(q) ||
      (u.email || "").toLowerCase().includes(q) ||
      u.uid.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Top stats + legacy shortcut */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Espaces actifs</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {(data?.workspaces || []).filter((w) => w.status === "active").length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Comptes enregistrés</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {data?.users.length || 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Base historique (Legacy)</div>
          <div className="text-sm font-semibold text-slate-900 tabular-nums mt-1">
            {data?.legacyStats.subjectCount || 0} sujets · {data?.legacyStats.fileCount || 0} fichiers
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between">
          <div className="text-xs font-medium text-slate-500">Accès direct historique</div>
          <button
            type="button"
            onClick={() => onOpenWorkspace("legacy")}
            className="mt-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Ouvrir /u/legacy</span>
          </button>
        </div>
      </div>

      {/* Search & Refresh bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrer par slug, nom ou e-mail..."
            className="w-full pl-10 pr-4 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
          />
        </div>
        <button
          type="button"
          onClick={fetchOverview}
          className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {/* Workspaces Table */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-600" />
            Tous les espaces de connaissances
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{filteredWorkspaces.length} espaces</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <th className="py-2.5 px-4">Espace & URL</th>
                <th className="py-2.5 px-4">Propriétaire</th>
                <th className="py-2.5 px-4 text-right">Sujets</th>
                <th className="py-2.5 px-4 text-right">Fichiers</th>
                <th className="py-2.5 px-4">Sécurité API</th>
                <th className="py-2.5 px-4">Statut</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredWorkspaces.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Aucun espace ne correspond à votre filtre.
                  </td>
                </tr>
              ) : (
                filteredWorkspaces.map((ws) => (
                  <tr key={ws.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{ws.displayName}</div>
                      <div className="font-mono text-[11px] text-blue-700">/u/{ws.slug}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{ws.ownerEmail || ws.ownerUid}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {ws.subjectCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {ws.fileCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {ws.apiKeyRequired ? `Clé ···${ws.apiKeyHint}` : "Public"}
                    </td>
                    <td className="py-3 px-4">
                      {ws.status === "active" ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <ShieldCheck className="w-3.5 h-3.5" /> Actif
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                          <ShieldOff className="w-3.5 h-3.5" /> Suspendu
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenWorkspace(ws.slug)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Ouvrir
                        </button>
                        {!ws.isLegacy && (
                          <button
                            type="button"
                            disabled={busyId === ws.id}
                            onClick={() => toggleWorkspaceStatus(ws)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {ws.status === "active" ? "Suspendre" : "Réactiver"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Users & Admin Roles Table */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-600" />
            Comptes utilisateurs et droits Super Admin
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{filteredUsers.length} comptes</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <th className="py-2.5 px-4">Utilisateur</th>
                <th className="py-2.5 px-4">E-mail</th>
                <th className="py-2.5 px-4">Créé le</th>
                <th className="py-2.5 px-4">Rôle</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.map((u) => {
                const isPrimaryAdmin = u.email?.toLowerCase() === "christof.thomas@gmail.com";
                return (
                  <tr key={u.uid} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900">{u.displayName}</td>
                    <td className="py-3 px-4 text-slate-600">{u.email || u.uid}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                      {new Date(u.createdAt).toLocaleDateString("fr-FR")}
                    </td>
                    <td className="py-3 px-4">
                      {u.isSuperAdmin ? (
                        <span className="font-semibold text-blue-700">Super Admin</span>
                      ) : (
                        <span className="text-slate-500">Utilisateur</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {isPrimaryAdmin || u.uid === currentUserUid ? (
                        <span className="text-[11px] text-slate-400">Protégé</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === u.uid}
                          onClick={() => toggleAdminRole(u.uid, u.email, u.isSuperAdmin)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {u.isSuperAdmin ? "Retirer Super Admin" : "Nommer Super Admin"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
