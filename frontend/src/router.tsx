import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
import { AppShell } from './components/layout/AppShell';
import { EmptyState } from './components/ui/States';
import { StreamsPage } from './pages/StreamsPage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rootRoute = createRootRoute({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  notFoundComponent: () => <EmptyState title="Page not found" />,
});

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => <StreamsPage /> });

const streamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/streams/$streamId',
  component: function StreamRoute() {
    const { streamId } = streamRoute.useParams();
    if (!UUID_RE.test(streamId)) return <EmptyState title="Invalid stream id">Stream ids are UUIDs.</EmptyState>;
    return <StreamsPage streamId={streamId.toLowerCase()} />;
  },
});

export const router = createRouter({ routeTree: rootRoute.addChildren([indexRoute, streamRoute]) });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
