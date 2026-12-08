import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {resolve} from 'node:path';
// UT 빌드 버전: Vercel 이 넣는 커밋 SHA(앞 7자리). 로컬은 'local'.
process.env.VITE_BUILD_VERSION ||= (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || 'local';
// UT 백오피스(/admin)는 UT 빌드(VITE_UT_MODE=1)에만 넣는다. 일반 Plotto 배포에는 관리자 화면 파일이 생기지 않는다.
export default defineConfig({plugins:[react(),tailwindcss()],build:{rollupOptions:{input:{main:resolve(import.meta.dirname,'index.html'),mobile:resolve(import.meta.dirname,'mobile.html'),...(process.env.VITE_UT_MODE==='1'?{admin:resolve(import.meta.dirname,'admin/index.html')}:{})}}}});
