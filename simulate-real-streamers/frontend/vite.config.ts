import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const relayTarget = env.STREAM_RELAY_URL || 'http://127.0.0.1:3030';
  const orchestratorTarget = env.ORCHESTRATOR_URL || 'http://127.0.0.1:8000';

  return {
    plugins: [react()],
    server: {
      port: 3000,
      host: '0.0.0.0',
      proxy: {
        '/api/relay': {
          target: relayTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/relay/, ''),
        },
        '/api/orchestrator': {
          target: orchestratorTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/orchestrator/, ''),
        },
      },
    },
  };
});

