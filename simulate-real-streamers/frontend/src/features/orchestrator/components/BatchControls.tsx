import React from 'react';
import { Square, RefreshCw } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { useModals } from '../../../context/ModalContext';

export interface BatchControlsProps {
  runningCount: number;
  onStopAll: () => Promise<boolean>;
  onRefresh: () => void;
  isLoading: boolean;
  isActionLoading: boolean;
}

export const BatchControls: React.FC<BatchControlsProps> = ({
  runningCount,
  onStopAll,
  onRefresh,
  isLoading,
  isActionLoading,
}) => {
  const { showConfirm } = useModals();

  const handleStopAllClick = () => {
    showConfirm({
      title: 'Emergency Stop All Streamers',
      message: `Are you sure you want to stop all ${runningCount} active Docker audio streamer services? All audio streaming will cease immediately.`,
      confirmLabel: 'Stop All Streamers',
      isDanger: true,
      onConfirm: async () => {
        await onStopAll();
      },
    });
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <Button
        variant="secondary"
        size="sm"
        onClick={onRefresh}
        isLoading={isLoading}
        leftIcon={<RefreshCw size={13} />}
        title="Sync status with both APIs"
      >
        Sync
      </Button>

      <Button
        variant="danger"
        size="sm"
        onClick={handleStopAllClick}
        disabled={runningCount === 0 || isActionLoading}
        leftIcon={<Square size={13} fill="currentColor" />}
        title="Stop all running streamer services across the cluster"
      >
        Emergency Stop All ({runningCount})
      </Button>
    </div>
  );
};

