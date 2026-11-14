import React, { useEffect, useState } from "react";
import { AlertCircle, Check, Globe, LogOut, Sparkles } from "lucide-react";
import { UserProfile, Workspace } from "../types.js";

interface SlugOnboardingProps {
  user: UserProfile;
  idToken: string;
  onWorkspaceCreated: (ws: Workspace) => void;
  onLogout: () => void;
  onOpenLegacy?: () => void;
}

function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
}

export function SlugOnboarding({
  user,
  idToken,
  onWorkspaceCreated,
  onLogout,
  onOpenLegacy,
}: SlugOnboardingProps) {
  const [displayName, setDisplayName] = useState(
    user.displayName ? `Espace ${user.displayName}` : "Mon Espace"
  );
  const [slug, setSlug] = useState(() => {
    const base = suggestSlug(user.displayName || user.email.split("@")[0] || "mon-espace");
    return base.length >= 3 ? base : `espace-${base || "kb"}`;
  });
  const [checking, setChecking] = useState(false);
  const [availability, setAvailability] = useState<{
    available: boolean;
    normalized: string;
    reason?: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = slug.trim();
    if (!trimmed) {
      setAvailability(null);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        setChecking(true);
        const res = await fetch(
          `/api/workspaces/check-slug?slug=${encodeURIComponent(trimmed)}`,
          { headers: { Authorization: `Bearer ${idToken}` } }
        );
        if (res.ok) {
          const data = await res.json();
          setAvailability(data);
        }
      } catch {
        // ignore check transient failure
      } finally {
        setChecking(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [slug, idToken]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!availability?.available || !displayName.trim()) return;

    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          slug: availability.normalized,
          displayName: displayName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de la création de l'espace.");
      }
      onWorkspaceCreated(data);
    } catch (err: any) {
      setSubmitError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  const previewSlug = availability?.normalized || suggestSlug(slug) || "mon-espace";

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl p-8">
        <div className="flex items-center justify-between pb-5 mb-6 border-b border-slate-100">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Configurez votre URL dédiée</h1>
            <p className="text-xs text-slate-500 mt-1">
              Connecté en tant que <span className="font-medium text-slate-700">{user.email}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" /> Déconnexion
          </button>
        </div>

        {submitError && (
          <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Nom de votre espace de connaissances
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ex: Support Client ACME"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Identifiant URL personnalisé (slug)
            </label>
            <div className="flex items-center border border-slate-200 rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-600 bg-white">
              <span className="px-3.5 py-2.5 bg-slate-50 border-r border-slate-200 text-xs font-mono text-slate-500 shrink-0">
                /u/
              </span>
              <input
                type="text"
                required
                maxLength={40}
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                placeholder="mon-entreprise"
                className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:outline-none"
              />
            </div>

            <div className="mt-2 min-h-[18px] text-xs">
              {checking ? (
                <span className="text-slate-500">Vérification de disponibilité...</span>
              ) : availability ? (
                availability.available ? (
                  <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" /> L'identifiant "{availability.normalized}" est disponible
                  </span>
                ) : (
                  <span className="text-red-600 font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" /> {availability.reason}
                  </span>
                )
              ) : null}
            </div>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
            <div className="font-semibold text-slate-700 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-blue-600" />
              Aperçu de vos URLs dédiées
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between gap-2 text-slate-600">
                <span className="text-slate-400 shrink-0">Console :</span>
                <span className="truncate text-slate-900">{window.location.origin}/u/{previewSlug}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-slate-600">
                <span className="text-slate-400 shrink-0">API TypeBot :</span>
                <span className="truncate text-blue-700 font-medium">
                  {window.location.origin}/api/u/{previewSlug}/query
                </span>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || !availability?.available || !displayName.trim()}
            className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Création de votre espace...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Créer mon espace de connaissances</span>
              </>
            )}
          </button>

          {onOpenLegacy && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={onOpenLegacy}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 underline cursor-pointer"
              >
                Super Admin : accéder directement à la base historique (/u/legacy)
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
