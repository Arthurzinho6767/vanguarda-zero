import { useState } from 'react';
import { Power } from 'lucide-react';
import { GameView } from './components/GameView';
import { MainMenu } from './components/MainMenu';
import { audioEngine } from './engine/audio';
import { MatchConfig, MatchResultSummary, PlayerSaveData } from './types/game';
import {
  applyMatchResult,
  getDefaultSaveData,
  loadSaveData,
  saveGameData,
} from './utils/storage';

export default function App() {
  const [saveData, setSaveData] = useState<PlayerSaveData>(() => loadSaveData());
  const [screen, setScreen] = useState<'menu' | 'playing' | 'exited'>('menu');
  const [activeMatch, setActiveMatch] = useState<MatchConfig | null>(null);
  const [matchKey, setMatchKey] = useState(1);
  const [friendsRoomId, setFriendsRoomId] = useState<string | null>(null);

  const handleUpdateSave = (updater: (prev: PlayerSaveData) => PlayerSaveData) => {
    setSaveData((prev) => {
      const next = updater(prev);
      saveGameData(next);
      return next;
    });
  };

  const handleStartMatch = (config: MatchConfig) => {
    audioEngine.unlock();
    audioEngine.setVolumes(saveData.settings.masterVolume, saveData.settings.sfxVolume);
    setActiveMatch(config);
    setMatchKey((k) => k + 1);
    setScreen('playing');
  };

  const handleCompleteMatch = (summary: MatchResultSummary) => {
    setSaveData((prev) => applyMatchResult(prev, summary));
  };

  const handleResetSave = () => {
    const fresh = getDefaultSaveData();
    saveGameData(fresh);
    setSaveData(fresh);
  };

  if (screen === 'playing' && activeMatch) {
    return (
      <GameView
        key={matchKey}
        matchConfig={activeMatch}
        saveData={saveData}
        onCompleteMatch={handleCompleteMatch}
        onExitToMenu={() => setScreen('menu')}
        onRestartMatch={() => setMatchKey((k) => k + 1)}
        onReturnToFriendsRoom={(roomId) => {
          setFriendsRoomId(roomId);
          setScreen('menu');
        }}
      />
    );
  }

  if (screen === 'exited') {
    return (
      <div className="w-full h-full bg-zinc-950 flex flex-col items-center justify-center p-8 text-center">
        <Power className="w-12 h-12 text-amber-400 mb-4" />
        <h1 className="text-3xl font-display font-bold text-zinc-100">
          Sessão Encerrada — Vanguarda Zero
        </h1>
        <p className="text-sm text-zinc-400 mt-2 max-w-md">
          Todo o seu progresso single-player, arsenal, créditos e conquistas foram preservados localmente.
        </p>
        <button
          onClick={() => setScreen('menu')}
          className="mt-6 px-6 py-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-display font-bold cursor-pointer"
        >
          Retornar ao Menu Principal
        </button>
      </div>
    );
  }

  return (
    <MainMenu
      saveData={saveData}
      onUpdateSave={handleUpdateSave}
      onStartMatch={handleStartMatch}
      onResetSave={handleResetSave}
      onExitGame={() => setScreen('exited')}
      initialFriendsRoomId={friendsRoomId}
      onClearInitialFriendsRoom={() => setFriendsRoomId(null)}
    />
  );
}
