import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {resolve} from 'node:path';
// UT 빌드 버전: Vercel 이 넣는 커밋 SHA(앞 7자리). 로컬은 'local'.
process.env.VITE_BUILD_VERSION ||= (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || 'local';
export default defineConfig({plugins:[react(),tailwindcss()],build:{rollupOptions:{input:{main:resolve(import.meta.dirname,'index.html'),mobile:resolve(import.meta.dirname,'mobile.html'),admin:resolve(import.meta.dirname,'admin/index.html')}}}});
