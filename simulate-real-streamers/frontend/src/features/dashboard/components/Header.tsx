import React from 'react';
import { Radio, UserPlus, Plus } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { BatchControls } from '../../orchestrator/components/BatchControls';

export interface HeaderProps {
  runningCount: number;
  onStopAll: () => Promise<boolean>;
  onRefresh: () => void;
  onOpenCreateUser: () => void;
  onOpenRegisterDevice: () => void;
  isLoading: boolean;
  isActionLoading: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  runningCount,
  onStopAll,
  onRefresh,
  onOpenCreateUser,
  onOpenRegisterDevice,
  isLoading,
  isActionLoading,
}) => {
  return (
    <header className="admin-topbar">
      <div className="topbar-left">
        <h1 className="page-title">
          <Radio size={20} color="var(--brand-cyan)" />
          <span>Audio IoT Streamer Simulator Console</span>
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
          variant="secondary"
          size="sm"
          onClick={onOpenCreateUser}
          leftIcon={<UserPlus size={14} />}
        >
          Create User
        </Button>

        <Button
          variant="primary"
          size="sm"
          onClick={onOpenRegisterDevice}
          leftIcon={<Plus size={14} />}
        >
          Register Device
        </Button>
      </div>
    </header>
  );
};

