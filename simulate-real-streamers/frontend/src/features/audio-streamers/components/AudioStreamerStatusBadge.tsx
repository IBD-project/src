import React from 'react';
import { Activity, Clock, PowerOff, ShieldAlert } from 'lucide-react';
import { AudioStreamerStatus } from '../types';

export interface AudioStreamerStatusBadgeProps {
  status?: AudioStreamerStatus | string;
}

export const AudioStreamerStatusBadge: React.FC<AudioStreamerStatusBadgeProps> = ({
  status = 'pending',
}) => {
  const norm = status.toLowerCase();

  switch (norm) {
    case 'active':
      return (
        <span className="badge badge-active" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <Activity size={11} />
          <span>Active</span>
        </span>
      );
    case 'pending':
      return (
        <span className="badge badge-pending" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <Clock size={11} />
          <span>Pending</span>
        </span>
      );
    case 'revoked':
      return (
        <span className="badge badge-revoked" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <ShieldAlert size={11} />
          <span>Revoked</span>
        </span>
      );
    case 'offline':
    default:
      return (
        <span className="badge badge-offline" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <PowerOff size={11} />
          <span>{status || 'Offline'}</span>
        </span>
      );
  }
};
