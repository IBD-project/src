import React, { useState, useMemo } from 'react';
import { useUsers } from '../users/useUsers';
import { useDevices } from '../devices/useDevices';
import { useOrchestrator } from '../orchestrator/useOrchestrator';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { MetricsGrid } from './components/MetricsGrid';
import { UserList } from '../users/components/UserList';
import { DeviceTable } from '../devices/components/DeviceTable';
import { CreateUserModal } from '../users/components/CreateUserModal';
import { CreateDeviceModal } from '../devices/components/CreateDeviceModal';
import { TerminalDrawer } from '../orchestrator/components/TerminalDrawer';
import { Device } from '../devices/types';
import { AudioStorageView } from '../audio/components/AudioStorageView';

export const DashboardPage: React.FC = () => {
  // Navigation / Filter State
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [activeNavTab, setActiveNavTab] = useState<'devices' | 'users' | 'audio'>('devices');
  const [audioFilesCount, setAudioFilesCount] = useState<number | undefined>(undefined);

  // Modal Open States
  const [isCreateUserOpen, setIsCreateUserOpen] = useState(false);
  const [isCreateDeviceOpen, setIsCreateDeviceOpen] = useState(false);

  // Active Device for Terminal Drawer SSE Logs
  const [logDevice, setLogDevice] = useState<Device | null>(null);

  // Domain Hooks
  const {
    users,
    isLoading: isUsersLoading,
    isSubmitting: isUserSubmitting,
    createUser,
    fetchUsers,
  } = useUsers();

  const {
    devices,
    filteredDevices,
    isLoading: isDevicesLoading,
    isSubmitting: isDeviceSubmitting,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    createDevice,
    fetchDevices,
  } = useDevices(selectedUserId);

  const {
    runningDeviceIds,
    settings,
    isLoading: isOrchestratorLoading,
    isActionLoading,
    isHealthy,
    startStreamer,
    stopStreamer,
    stopAllStreamers,
    refreshRunning,
  } = useOrchestrator();

  // Metrics correlations
  const deviceCountsByUser = useMemo(() => {
    const counts: Record<string, number> = {};
    devices.forEach((d) => {
      if (d.owner_id) {
        counts[d.owner_id] = (counts[d.owner_id] || 0) + 1;
      }
    });
    return counts;
  }, [devices]);

  const activeStreamersByUser = useMemo(() => {
    const counts: Record<string, number> = {};
    devices.forEach((d) => {
      if (d.owner_id && runningDeviceIds.has(d.id)) {
        counts[d.owner_id] = (counts[d.owner_id] || 0) + 1;
      }
    });
    return counts;
  }, [devices, runningDeviceIds]);

  const selectedUser = useMemo(() => {
    return users.find((u) => u.id === selectedUserId) || null;
  }, [users, selectedUserId]);

  const handleGlobalRefresh = () => {
    fetchUsers();
    fetchDevices();
    refreshRunning();
  };

  const handleSelectLogsDevice = (device: Device) => {
    setLogDevice((prev) => (prev?.id === device.id ? prev : device));
  };

  return (
    <div className="admin-shell">
      <Sidebar
        runningCount={runningDeviceIds.size}
        totalUsers={users.length}
        totalDevices={devices.length}
        activeTab={activeNavTab}
        onTabChange={setActiveNavTab}
        audioCount={audioFilesCount}
      />

      <main className="admin-main">
        <Header
          runningCount={runningDeviceIds.size}
          onStopAll={stopAllStreamers}
          onRefresh={handleGlobalRefresh}
          onOpenCreateUser={() => setIsCreateUserOpen(true)}
          onOpenRegisterDevice={() => setIsCreateDeviceOpen(true)}
          isLoading={isUsersLoading || isDevicesLoading || isOrchestratorLoading}
          isActionLoading={isActionLoading}
        />

        <div className="dashboard-content">
          {activeNavTab === 'audio' ? (
            <AudioStorageView onCountChange={setAudioFilesCount} />
          ) : (
            <>
              <MetricsGrid
                totalUsers={users.length}
                totalDevices={devices.length}
                runningContainers={runningDeviceIds.size}
                isOrchestratorOnline={isHealthy}
              />

              <div className="split-workspace">
                {/* Left: Users Directory */}
                <UserList
                  users={users}
                  selectedUserId={selectedUserId}
                  onSelectUser={setSelectedUserId}
                  onOpenCreateModal={() => setIsCreateUserOpen(true)}
                  isLoading={isUsersLoading}
                  deviceCountsByUser={deviceCountsByUser}
                  activeStreamersByUser={activeStreamersByUser}
                />

                {/* Right: Device Control Matrix */}
                <DeviceTable
                  devices={filteredDevices}
                  users={users}
                  selectedUser={selectedUser}
                  onClearUserFilter={() => setSelectedUserId(null)}
                  runningDeviceIds={runningDeviceIds}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  statusFilter={statusFilter}
                  onStatusFilterChange={setStatusFilter}
                  onStartStreamer={startStreamer}
                  onStopStreamer={stopStreamer}
                  onSelectLogsDevice={handleSelectLogsDevice}
                  activeLogDeviceId={logDevice?.id}
                  isLoading={isDevicesLoading}
                  isActionLoading={isActionLoading}
                  orchestratorSettings={settings}
                />
              </div>
            </>
          )}
        </div>
      </main>

      {/* Slide-out Container Log Terminal Drawer */}
      <TerminalDrawer
        device={logDevice}
        isRunning={logDevice ? runningDeviceIds.has(logDevice.id) : false}
        onClose={() => setLogDevice(null)}
      />

      {/* Domain Modals */}
      <CreateUserModal
        isOpen={isCreateUserOpen}
        onClose={() => setIsCreateUserOpen(false)}
        onSubmit={createUser}
        isSubmitting={isUserSubmitting}
      />

      <CreateDeviceModal
        isOpen={isCreateDeviceOpen}
        onClose={() => setIsCreateDeviceOpen(false)}
        onSubmit={createDevice}
        users={users}
        defaultOwnerId={selectedUserId}
        isSubmitting={isDeviceSubmitting}
      />
    </div>
  );
};
