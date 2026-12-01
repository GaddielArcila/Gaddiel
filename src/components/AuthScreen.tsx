import React from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

export function AuthScreen() {
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code: string }).code) : '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg('Se cerró la ventana de acceso antes de completar el inicio de sesión.');
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg('El navegador bloqueó la ventana emergente. Permite ventanas emergentes e intenta nuevamente.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.');
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6 shadow-sm">
        <div className="space-y-1 text-center">
          <h1 className="text-lg font-bold text-slate-900 tracking-tight uppercase">
            BORGOROSSO
          </h1>
          <p className="text-xs font-semibold text-slate-600 tracking-wide uppercase">
            CONTROL DE VENTA DE PANETONES
          </p>
        </div>

        <div className="border-t border-slate-200 pt-5 space-y-4">
          <div className="flex items-start gap-2.5 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Inicia sesión con tu cuenta de Google para acceder a tu base de datos en la nube. Tu
              sesión permanecerá activa al recargar la página hasta que decidas cerrarla.
            </span>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleSignIn}
            className="w-full py-2.5 px-4 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2.5"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
              />
            </svg>
            {submitting ? 'Conectando...' : 'Continuar con Google'}
          </button>
        </div>
      </div>
    </div>
  );
}
