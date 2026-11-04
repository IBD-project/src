import React from 'react';
import { Users, UserPlus, CheckCircle2, XCircle } from 'lucide-react';
import { User } from '../types';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';

export interface UserListProps {
  users: User[];
  selectedUserId: string | null;
  onSelectUser: (userId: string | null) => void;
  onOpenCreateModal: () => void;
  isLoading: boolean;
  deviceCountsByUser: Record<string, number>;
  activeStreamersByUser: Record<string, number>;
}

export const UserList: React.FC<UserListProps> = ({
  users,
  selectedUserId,
  onSelectUser,
  onOpenCreateModal,
  isLoading,
  deviceCountsByUser,
  activeStreamersByUser,
}) => {
  return (
    <div className="panel-container">
      <div className="panel-header">
        <span className="panel-title">
          <Users size={16} />
          <span>Users Directory</span>
        </span>
        <Button
          variant="secondary"
          size="sm"
          onClick={onOpenCreateModal}
          leftIcon={<UserPlus size={13} />}
        >
          New
        </Button>
      </div>

      <div className="users-list">
        {/* Global Fleet item */}
        <div
          className={`user-item-card ${selectedUserId === null ? 'selected' : ''}`}
          onClick={() => onSelectUser(null)}
          role="button"
          tabIndex={0}
        >
          <div className="user-top-row">
            <span className="user-name">Global Fleet (All Users)</span>
            <span className="badge badge-active">{users.length} Users</span>
          </div>
          <div className="user-sub">View and manage all simulated devices</div>
        </div>

        {isLoading && users.length === 0 ? (
          <div style={{ padding: '24px', display: 'flex', justifyContent: 'center' }}>
            <Spinner label="Loading users..." />
          </div>
        ) : users.length === 0 ? (
          <div className="empty-state-card">
            <p>No users found.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={onOpenCreateModal}
              leftIcon={<UserPlus size={13} />}
              style={{ marginTop: '8px' }}
            >
              Create First User
            </Button>
          </div>
        ) : (
          users.map((user) => {
            const isSelected = selectedUserId === user.id;
            const deviceCount = deviceCountsByUser[user.id] || 0;
            const runningCount = activeStreamersByUser[user.id] || 0;

            return (
              <div
                key={user.id}
                className={`user-item-card ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelectUser(user.id)}
                role="button"
                tabIndex={0}
              >
                <div className="user-top-row">
                  <span className="user-name">
                    {user.first_name} {user.last_name}
                  </span>
                  <span
                    className={`badge ${user.is_active ? 'badge-active' : 'badge-offline'}`}
                    style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    {user.is_active ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                    <span>{user.is_active ? 'Active' : 'Disabled'}</span>
                  </span>
                </div>
                <div className="user-sub">
                  @{user.username} • {user.email}
                </div>
                <div className="user-bottom-row">
                  <span style={{ color: 'var(--text-muted)' }}>
                    {deviceCount} Device{deviceCount === 1 ? '' : 's'}
                  </span>
                  <span
                    style={{
                      color: runningCount > 0 ? 'var(--status-active)' : 'var(--text-muted)',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    {runningCount} Streamer{runningCount === 1 ? '' : 's'} ON
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

