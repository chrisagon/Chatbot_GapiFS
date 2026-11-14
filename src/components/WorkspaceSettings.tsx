import React, { useEffect, useState } from "react";
import { AlertCircle, Check, Copy, Globe, KeyRound, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { Workspace } from "../types.js";

interface WorkspaceSettingsProps {
  workspace: Workspace;
  idToken: string;
  onWorkspaceUpdated: (ws: Workspace) => void;
  onRequestConfirm: (opts: { title: string; message: string; onConfirm: () => Promise<void> }) => void;
}

export function WorkspaceSettings({
  workspace,
  idToken,
  onWorkspaceUpdated,
  onRequestConfirm,
}: WorkspaceSettingsProps) {
  const [displayName, setDisplayName] = useState(workspace.displayName);
  const [slug, setSlug] = useState(workspace.slug);
  const [publicQueryEnabled, setPublicQueryEnabled] = useState(workspace.publicQueryEnabled);
  const [slugStatus, setSlugStatus] = useState<{
    available: boolean;
    normalized: string;
    reason?: string;
  } | null>(null);
  const [checkingSlug, setCheckingSlug] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [isUpdatingKey, setIsUpdatingKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedConsoleUrl, setCopiedConsoleUrl] = useState(false);

  useEffect(() => {
    setDisplayName(workspace.displayName);
    setSlug(workspace.slug);
    setPublicQueryEnabled(workspace.publicQueryEnabled);
    setSlugStatus(null);
  }, [workspace.id, workspace.displayName, workspace.slug, workspace.publicQueryEnabled]);

  useEffect(() => {
    const trimmed = slug.trim();
    if (!trimmed || trimmed === workspace.slug || workspace.isLegacy) {
      setSlugStatus(null);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        setCheckingSlug(true);
        const res = await fetch(
          `/api/workspaces/check-slug?slug=${encodeURIComponent(trimmed)}`,
          { headers: { Authorization: `Bearer ${idToken}` } }
        );
        if (res.ok) {
          setSlugStatus(await res.json());
        }
      } catch {
        // ignore transient check failure
      } finally {
        setCheckingSlug(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [slug, workspace.slug, workspace.isLegacy, idToken]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (slug !== workspace.slug && slugStatus && !slugStatus.available) return;

    try {
      setIsSaving(true);
      setError(null);
      setSaveMessage(null);

      const res = await fetch(`/api/workspaces/${workspace.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          displayName: displayName.trim(),
          publicQueryEnabled,
          slug: workspace.isLegacy ? workspace.slug : slug.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de la mise à jour.");
      }

      onWorkspaceUpdated(data);
      setSaveMessage("Paramètres de l'espace enregistrés.");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  }

  async function runApiKeyAction(action: "generate" | "disable") {
    try {
      setIsUpdatingKey(true);
      setError(null);
      const res = await fetch(`/api/workspaces/${workspace.id}/api-key`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de la mise à jour de la clé.");
      }
      if (data.plainApiKey) {
        setGeneratedKey(data.plainApiKey);
      } else {
        setGeneratedKey(null);
      }
      onWorkspaceUpdated(data.workspace);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsUpdatingKey(false);
    }
  }

  function handleGenerateKey() {
    if (workspace.apiKeyRequired) {
      onRequestConfirm({
        title: "Régénérer la clé d'accès Webhook",
        message:
          "L'ancienne clé d'accès cessera immédiatement de fonctionner. Vos requêtes TypeBot existantes devront utiliser la nouvelle clé.",
        onConfirm: async () => {
          await runApiKeyAction("generate");
        },
      });
    } else {
      runApiKeyAction("generate");
    }
  }

  function handleDisableKey() {
    onRequestConfirm({
      title: "Désactiver la clé d'accès Webhook",
      message:
        "Votre URL TypeBot restera active mais redeviendra accessible publiquement sans en-tête x-api-key.",
      onConfirm: async () => {
        await runApiKeyAction("disable");
      },
    });
  }

  function copyValue(text: string, setter: (v: boolean) => void) {
    navigator.clipboard.writeText(text);
    setter(true);
    setTimeout(() => setter(false), 2000);
  }

  const consoleUrl = `${window.location.origin}/u/${workspace.slug}`;
  const webhookUrl = `${window.location.origin}/api/u/${workspace.slug}/query`;

  return (
    <div className="space-y-6 max-w-4xl">
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {saveMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center gap-2.5">
          <Check className="w-4 h-4 shrink-0" />
          <span>{saveMessage}</span>
        </div>
      )}

      {/* Section 1: Workspace Identity & URL Slug */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="pb-4 mb-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-600" />
              Identité et URL personnalisée
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Personnalisez le nom de votre espace et le chemin d'accès dédié à votre base.
            </p>
          </div>
          <button
            type="button"
            onClick={() => copyValue(consoleUrl, setCopiedConsoleUrl)}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start"
          >
            {copiedConsoleUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedConsoleUrl ? "URL copiée" : "Copier l'URL console"}</span>
          </button>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Nom affiché de l'espace
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Slug de l'URL (/u/slug)
              </label>
              <div className="flex items-center border border-slate-200 rounded-xl overflow-hidden bg-white">
                <span className="px-3 py-2.5 bg-slate-50 border-r border-slate-200 text-xs font-mono text-slate-500 shrink-0">
                  /u/
                </span>
                <input
                  type="text"
                  required
                  disabled={workspace.isLegacy}
                  maxLength={40}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                  className="w-full px-3 py-2.5 text-sm font-mono text-slate-900 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                />
              </div>
              {workspace.isLegacy ? (
                <p className="text-[11px] text-slate-400 mt-1.5">
                  L'espace historique conserve l'identifiant fixe "legacy".
                </p>
              ) : checkingSlug ? (
                <p className="text-[11px] text-slate-500 mt-1.5">Vérification de disponibilité...</p>
              ) : slugStatus ? (
                slugStatus.available ? (
                  <p className="text-[11px] text-emerald-700 mt-1.5 font-medium">
                    Disponible · Modifier le slug changera votre URL TypeBot.
                  </p>
                ) : (
                  <p className="text-[11px] text-red-600 mt-1.5 font-medium">{slugStatus.reason}</p>
                )
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-xl gap-4">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Activer l'endpoint public TypeBot
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Autorise les appels externes sur <span className="font-mono text-slate-700">/api/u/{workspace.slug}/query</span>
              </p>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={publicQueryEnabled}
                onChange={(e) => setPublicQueryEnabled(e.target.checked)}
                className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
              />
              <span className="text-xs font-semibold text-slate-700">
                {publicQueryEnabled ? "Activé" : "Désactivé"}
              </span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving || (slug !== workspace.slug && slugStatus !== null && !slugStatus.available)}
              className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isSaving ? "Enregistrement..." : "Enregistrer les modifications"}
            </button>
          </div>
        </form>
      </section>

      {/* Section 2: Optional TypeBot Webhook Access Key */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="pb-4 mb-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600" />
              Clé d'accès Webhook TypeBot (optionnelle)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Protégez votre URL <span className="font-mono">{webhookUrl}</span> contre les appels non autorisés.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold whitespace-nowrap shrink-0">
            {workspace.apiKeyRequired ? (
              <span className="text-emerald-700 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" /> Protégé · ···{workspace.apiKeyHint}
              </span>
            ) : (
              <span className="text-amber-700 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> Accès public sans clé
              </span>
            )}
          </div>
        </div>

        {generatedKey && (
          <div className="mb-5 p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
            <div className="text-xs font-semibold text-emerald-900">
              Nouvelle clé d'accès générée (copiez-la maintenant, elle ne sera plus affichée ensuite) :
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <code className="flex-1 px-3 py-2 bg-white border border-emerald-200 rounded-lg font-mono text-xs text-slate-900 break-all select-all">
                {generatedKey}
              </code>
              <button
                type="button"
                onClick={() => copyValue(generatedKey, setCopiedKey)}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey ? "Copiée" : "Copier la clé"}</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isUpdatingKey}
            onClick={handleGenerateKey}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingKey ? "animate-spin" : ""}`} />
            <span>
              {workspace.apiKeyRequired ? "Régénérer la clé d'accès" : "Activer et générer une clé"}
            </span>
          </button>

          {workspace.apiKeyRequired && (
            <button
              type="button"
              disabled={isUpdatingKey}
              onClick={handleDisableKey}
              className="px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Désactiver la protection par clé
            </button>
          )}
        </div>

        <div className="mt-5 p-4 bg-slate-900 text-slate-200 rounded-xl font-mono text-xs space-y-1.5">
          <div className="text-slate-400">En-tête HTTP à ajouter dans TypeBot si la clé est active :</div>
          <div className="text-emerald-400">x-api-key: {generatedKey || (workspace.apiKeyRequired ? `gfs_live_...${workspace.apiKeyHint}` : "Non requis actuellement")}</div>
        </div>
      </section>
    </div>
  );
}
