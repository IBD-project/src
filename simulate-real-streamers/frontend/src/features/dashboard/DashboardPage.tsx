import React, { useState } from 'react';
import { useAudioStreamers } from '../audio-streamers/useAudioStreamers';
import { useOrchestrator } from '../orchestrator/useOrchestrator';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { MetricsGrid } from './components/MetricsGrid';
import { AudioStreamerTable } from '../audio-streamers/components/AudioStreamerTable';
import { CreateAudioStreamerModal } from '../audio-streamers/components/CreateAudioStreamerModal';
import { TerminalDrawer } from '../orchestrator/components/TerminalDrawer';
import { AudioStreamer } from '../audio-streamers/types';
import { AudioStorageView } from '../audio/components/AudioStorageView';

export const DashboardPage: React.FC = () => {
  // Navigation State
  const [activeNavTab, setActiveNavTab] = useState<'streamers' | 'audio'>('streamers');
  const [audioFilesCount, setAudioFilesCount] = useState<number | undefined>(undefined);

  // Modal Open States
  const [isCreateStreamerOpen, setIsCreateStreamerOpen] = useState(false);

  // Active Audio Streamer for Terminal Drawer SSE Logs
  const [logStreamer, setLogStreamer] = useState<AudioStreamer | null>(null);

  // Domain Hooks
  const {
    audioStreamers,
    filteredAudioStreamers,
    isLoading: isStreamersLoading,
    isSubmitting: isStreamerSubmitting,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    createAudioStreamer,
    fetchAudioStreamers,
  } = useAudioStreamers();

  const {
    runningStreamerIds,
    settings,
    isLoading: isOrchestratorLoading,
    isActionLoading,
    isHealthy,
    startStreamer,
    stopStreamer,
    stopAllStreamers,
    refreshRunning,
  } = useOrchestrator();

  const handleGlobalRefresh = () => {
    fetchAudioStreamers();
    refreshRunning();
  };

  const handleSelectLogsStreamer = (audioStreamer: AudioStreamer) => {
    setLogStreamer((prev) => (prev?.id === audioStreamer.id ? prev : audioStreamer));
  };

  return (
    <div className="admin-shell">
      <Sidebar
        runningCount={runningStreamerIds.size}
        totalStreamers={audioStreamers.length}
        activeTab={activeNavTab}
        onTabChange={setActiveNavTab}
        audioCount={audioFilesCount}
      />

      <main className="admin-main">
        <Header
          runningCount={runningStreamerIds.size}
          onStopAll={stopAllStreamers}
          onRefresh={handleGlobalRefresh}
          onOpenRegisterStreamer={() => setIsCreateStreamerOpen(true)}
          isLoading={isStreamersLoading || isOrchestratorLoading}
          isActionLoading={isActionLoading}
        />

        <div className="dashboard-content">
          {activeNavTab === 'audio' ? (
            <AudioStorageView onCountChange={setAudioFilesCount} />
          ) : (
            <>
              <MetricsGrid
                totalStreamers={audioStreamers.length}
                runningContainers={runningStreamerIds.size}
                isOrchestratorOnline={isHealthy}
              />

              <AudioStreamerTable
                audioStreamers={filteredAudioStreamers}
                runningStreamerIds={runningStreamerIds}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                onStartStreamer={startStreamer}
                onStopStreamer={stopStreamer}
                onSelectLogsStreamer={handleSelectLogsStreamer}
                activeLogStreamerId={logStreamer?.id}
                isLoading={isStreamersLoading}
                isActionLoading={isActionLoading}
                orchestratorSettings={settings}
              />
            </>
          )}
        </div>
      </main>

      {/* Slide-out Container Log Terminal Drawer */}
      <TerminalDrawer
        audioStreamer={logStreamer}
        isRunning={logStreamer ? runningStreamerIds.has(logStreamer.id) : false}
        onClose={() => setLogStreamer(null)}
      />

      {/* Domain Modals */}
      <CreateAudioStreamerModal
        isOpen={isCreateStreamerOpen}
        onClose={() => setIsCreateStreamerOpen(false)}
        onSubmit={createAudioStreamer}
        isSubmitting={isStreamerSubmitting}
      />
    </div>
  );
};
