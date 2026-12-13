import React, { useState } from 'react';
import { MaterialIcon } from './BrandAndAvatars';

interface JoinRoomScreenProps {
  initialCode?: string;
  onBack: () => void;
  onGoCreate: () => void;
  onJoinRoom: (code: string) => void;
  serverError: string | null;
  onClearError: () => void;
}

export const JoinRoomScreen: React.FC<JoinRoomScreenProps> = ({
  initialCode = '',
  onBack,
  onGoCreate,
  onJoinRoom,
  serverError,
  onClearError,
}) => {
  const [code, setCode] = useState(initialCode);
  const [localError, setLocalError] = useState<string | null>(null);

  const errorMessage = localError || serverError;

  const submitCode = (targetCode: string) => {
    const cleaned = targetCode.trim().toUpperCase();
    if (!cleaned) {
      setLocalError('Unesi kod sobe da bi ušao.');
      return;
    }
    setLocalError(null);
    onJoinRoom(cleaned);
  };

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-6">
      <header className="flex items-center gap-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Nazad na početnu stranicu"
          className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-pastel-lemon border border-outline-variant text-on-pastel-lemon transition-opacity duration-100 ease-out hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0 cursor-pointer"
        >
          <MaterialIcon name="arrow_back" className="text-title-lg" />
        </button>
        <div className="flex flex-col">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
            Pridruživanje sobi
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            Unesi kratak kod koji ti je poslao domaćin
          </p>
        </div>
      </header>

      <main className="w-full max-w-lg mx-auto flex flex-col gap-6 flex-1 justify-center">
        <article className="bg-transparent p-4 flex flex-col gap-4">
          <label className="w-full flex flex-col gap-1">
            <span className="font-label text-label-lg text-on-surface">Kod sobe</span>
            <div className="relative flex items-center">
              <MaterialIcon
                name="tag"
                className="absolute left-4 text-on-surface-variant text-title-lg"
              />
              <input
                type="text"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (localError) setLocalError(null);
                  if (serverError) onClearError();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submitCode(code);
                  }
                }}
                placeholder="npr. BEO742"
                aria-invalid={errorMessage ? 'true' : undefined}
                className="w-full rounded-md bg-surface-container-lowest border border-outline-variant pl-11 pr-4 py-3.5 font-mono text-mono-lg uppercase text-on-surface placeholder:normal-case placeholder:font-body placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </div>
            <span className="font-body text-body-md text-on-surface-variant">
              Kod prihvata i velika i mala slova (npr. beo742 ili BEO742).
            </span>
          </label>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-md bg-error-container text-on-error-container p-4 flex items-start gap-2"
            >
              <MaterialIcon name="error" className="text-title-lg shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-lg">Ulazak nije uspeo</span>
                <p className="font-body text-body-md">{errorMessage}</p>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => submitCode(code)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-pastel-sky text-on-pastel-sky border border-outline-variant px-6 py-3.5 font-label text-label-lg transition-opacity duration-100 ease-out hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 cursor-pointer"
          >
            <span>Uđi u sobu</span>
            <MaterialIcon name="arrow_forward" className="text-title-lg" />
          </button>
        </article>

      </main>

      <footer className="pt-2 border-t border-outline-variant flex items-center justify-between gap-2">
        <span className="font-body text-body-md text-on-surface-variant">Nemaš kod?</span>
        <button
          type="button"
          onClick={onGoCreate}
          className="font-label text-label-lg text-primary underline underline-offset-4 cursor-pointer"
        >
          Napravi novu sobu
        </button>
      </footer>
    </div>
  );
};
