import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const analyzerTarget = env.STREAM_ANALYZER_URL || 'http://127.0.0.1:3030';
  const orchestratorTarget = env.ORCHESTRATOR_URL || 'http://127.0.0.1:8000';

  return {
    plugins: [react()],
    server: {
      port: 3000,
      host: '0.0.0.0',
      proxy: {
        '/api/analyzer': {
          target: analyzerTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/analyzer/, ''),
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

