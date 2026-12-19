import React, { useState } from 'react';
import { Download, Monitor, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        onClick={handleClick}
        className="flex items-center gap-2 px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-xs tracking-wider uppercase transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        {isIOS ? <Smartphone className="w-4 h-4" /> : <Download className="w-4 h-4" />}
        {isIOS ? 'Instalar iOS' : 'Instalar App'}
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-zinc-800 pb-3">
              <div className="flex items-center gap-2.5">
                <Monitor className="w-5 h-5 text-amber-400" />
                <h3 className="text-lg font-display font-bold text-zinc-100">
                  Instalar Vanguarda Zero
                </h3>
              </div>
              <button
                onClick={() => setShowGuide(false)}
                className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <p className="mt-4 text-sm text-zinc-300 leading-relaxed">
                1. Toque no botão <strong className="text-amber-400">Compartilhar</strong> na barra do Safari.
                <br />
                2. Role para baixo e toque em{' '}
                <strong className="text-amber-400">Adicionar à Tela de Início</strong>.
              </p>
            ) : (
              <div className="mt-4 space-y-3 text-sm text-zinc-300 leading-relaxed">
                <p>
                  Este projeto roda como aplicativo web (PWA) e não gera um arquivo <strong className="text-zinc-100">.exe</strong> nativo diretamente pelo navegador.
                </p>
                <div className="bg-zinc-950/80 border border-zinc-800 p-3 space-y-1.5 text-xs text-zinc-300">
                  <div className="font-semibold text-amber-400">Windows (Chrome ou Edge):</div>
                  <p>
                    1. Abra a URL publicada do jogo fora do painel de preview.
                  </p>
                  <p>
                    2. Clique no ícone de <strong className="text-zinc-100">Instalar</strong> na barra de endereço (ou Menu &gt; Aplicativos &gt; Instalar Vanguarda Zero).
                  </p>
                </div>
                <div className="bg-zinc-950/80 border border-zinc-800 p-3 space-y-1.5 text-xs text-zinc-300">
                  <div className="font-semibold text-amber-400">Android (Chrome):</div>
                  <p>
                    Abra o menu do navegador (&vellip;) e toque em <strong className="text-zinc-100">Instalar aplicativo</strong> ou <strong className="text-zinc-100">Adicionar à tela inicial</strong>.
                  </p>
                </div>
              </div>
            )}

            <button
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold text-sm cursor-pointer"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 bg-amber-500/95 px-3 py-1.5 text-xs font-semibold text-zinc-950 shadow-lg border border-amber-300/40">
      <WifiOff className="w-3.5 h-3.5" />
      Modo Offline — Cache local ativo
    </div>
  );
};
