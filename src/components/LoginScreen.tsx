import React, { useState } from "react";
import { signInWithPopup } from "firebase/auth";
import { AlertCircle, Database, Globe, KeyRound, ShieldCheck } from "lucide-react";
import { auth, googleProvider } from "../lib/firebase.js";

interface LoginScreenProps {
  externalError?: string | null;
}

export function LoginScreen({ externalError }: LoginScreenProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGoogleLogin() {
    try {
      setIsLoading(true);
      setError(null);
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      if (err?.code === "auth/popup-closed-by-user") {
        setError("La fenêtre de connexion a été fermée avant la fin de l'authentification.");
      } else if (err?.code === "auth/popup-blocked") {
        setError("Votre navigateur a bloqué la fenêtre de connexion. Autorisez les popups pour ce site.");
      } else {
        setError(err?.message || "Impossible de finaliser la connexion Google.");
      }
    } finally {
      setIsLoading(false);
    }
  }

  const displayedError = error || externalError;

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Left: Product value summary */}
        <div className="md:col-span-7 bg-slate-900 text-slate-100 p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-sm font-semibold text-blue-400 mb-6">
              <Database className="w-4 h-4" />
              <span>Admin des Connaissances</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-4" style={{ textWrap: "balance" }}>
              Votre base documentaire Gemini avec votre propre URL
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed mb-8">
              Centralisez vos documents PDF, Markdown et Office, indexez-les automatiquement et connectez vos assistants TypeBot en quelques secondes.
            </p>

            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <Globe className="w-4 h-4 text-blue-400 mt-1 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-white">URL personnalisée par compte</div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Choisissez votre identifiant unique (/u/votre-espace) et son connecteur API dédié.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <KeyRound className="w-4 h-4 text-blue-400 mt-1 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-white">Protection TypeBot à la carte</div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Laissez votre webhook accessible ou activez une clé d'accès dédiée en un clic.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-blue-400 mt-1 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-white">Isolation stricte des données</div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Chaque compte dispose de ses propres sujets, fichiers indexés et journaux d'audit.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-10 pt-5 border-t border-slate-800 text-xs text-slate-400">
            Authentification sécurisée via Google Firebase Auth
          </div>
        </div>

        {/* Right: Google Sign-In action */}
        <div className="md:col-span-5 p-8 sm:p-10 flex flex-col justify-center">
          <h2 className="text-xl font-bold text-slate-900 mb-2">Connexion à votre espace</h2>
          <p className="text-xs text-slate-500 leading-relaxed mb-6">
            Connectez-vous avec votre compte Google pour accéder à votre console ou créer votre espace personnalisé.
          </p>

          {displayedError && (
            <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{displayedError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isLoading}
            className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60"
          >
            {isLoading ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Connexion en cours...</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
                  />
                </svg>
                <span>Continuer avec Google</span>
              </>
            )}
          </button>

          <p className="mt-6 text-[11px] text-slate-400 leading-relaxed">
            Lors de votre première connexion, vous pourrez choisir l'URL personnalisée de votre base de connaissances.
          </p>
        </div>
      </div>
    </div>
  );
}
