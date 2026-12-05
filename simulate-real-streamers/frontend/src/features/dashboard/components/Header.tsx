import React from 'react';
import { Radio, Plus } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { BatchControls } from '../../orchestrator/components/BatchControls';

export interface HeaderProps {
  runningCount: number;
  onStopAll: () => Promise<boolean>;
  onRefresh: () => void;
  onOpenRegisterStreamer: () => void;
  isLoading: boolean;
  isActionLoading: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  runningCount,
  onStopAll,
  onRefresh,
  onOpenRegisterStreamer,
  isLoading,
  isActionLoading,
}) => {
  return (
    <header className="admin-topbar">
      <div className="topbar-left">
        <h1 className="page-title">
          <Radio size={20} color="var(--brand-cyan)" />
          <span>Audio Streamer Simulator Console</span>
        </h1>
      </div>

      <div className="topbar-right">
        {/* Batch controls: Sync & Emergency Stop All */}
        <BatchControls
          runningCount={runningCount}
          onStopAll={onStopAll}
          onRefresh={onRefresh}
          isLoading={isLoading}
          isActionLoading={isActionLoading}
        />

        <Button
          variant="primary"
          size="sm"
          onClick={onOpenRegisterStreamer}
          leftIcon={<Plus size={14} />}
        >
          Register Audio Streamer
        </Button>
      </div>
    </header>
  );
};
