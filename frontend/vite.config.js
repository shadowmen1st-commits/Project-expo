import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const localDevProxyToken = env.LOCAL_DEV_PROXY_TOKEN || '';

  return {
    plugins: [
      react(),
      tailwindcss(),
    ],
    server: {
      host: 'localhost',
      port: 3000,
      strictPort: true,
      proxy: {
        '/api': {
          target: 'https://project-expo-md7o.onrender.com',
          changeOrigin: true,
          secure: true,
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              if (localDevProxyToken) {
                proxyReq.setHeader('X-Local-Dev-Proxy-Token', localDevProxyToken);
              }
            });
          },
        },
      },
    },
  };
});
