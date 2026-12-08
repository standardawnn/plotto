# Plotto UT 작업 규칙

Plotto UT(`feature/ut`) 수정·배포 요청은 아래 절차를 **끝까지 직접** 수행한다. 수정이나 배포를 요청받으면 이 절차 전체를 요청한 것으로 본다. 번들(bundle) 파일을 만들어 전달하지 않는다.

## 절차
1. `git fetch origin` 후 `origin/feature/ut` 최신 코드를 기준으로 삼는다. 이전 커밋·오래된 로컬 파일을 기준으로 수정하지 않는다.
2. 팀원 변경 사항(`git log`, 최근 병합·PR)과 로컬 변경 사항(`git status`)을 확인한다. 팀원 수정은 유지한다.
3. `feature/ut` 위에서 요청한 기능만 수정한다.
4. `npx tsc --noEmit -p .`, `VITE_UT_MODE=1 npm run build`, `npm run check:ut` 와 관련 테스트를 실행한다.
5. 변경 사항을 커밋한다(커밋 메시지는 무엇을·왜 중심).
6. `git push origin feature/ut` 를 실행한다. (일반 push. 거절되면 `git fetch` 후 원격 변경을 병합해 충돌을 해결한다.)
7. Vercel 배포 상태를 확인한다(접근 권한이 있을 때만. 없으면 확인하지 못했다고 보고).
8. 최종 커밋 해시와 배포 결과를 보고한다. 실기기·배포 환경에서 확인하지 못한 항목은 구분해 적는다.

## 금지
- `main` 브랜치 수정(커밋·병합·push) 금지.
- 강제 push(`--force`, `--force-with-lease`, `+ref`) 금지.
- 기존 팀원 코드 삭제 금지(필요하면 충돌 해결로만 다룬다).
- 환경변수 변경 금지(Vercel·Supabase·PostHog 설정 포함). 필요하면 담당자에게 요청할 내용만 알려 준다.

## 실패 시
- Git 충돌, 타입 검사·빌드·테스트 실패가 있으면 **push·배포하지 않는다.** 원인을 먼저 찾아 해결한 뒤 다시 4단계부터 진행한다.
- 해결할 수 없으면 원인과 현재 상태를 보고하고 멈춘다.

## 프로젝트 메모
- UT 배포는 `VITE_UT_MODE=1` 빌드(`plotto-ut`, `feature/ut`)이며 일반 배포(`main`)에는 UT 코드가 들어가지 않는다.
- 참여 유형(development / pilot / research)은 서버가 링크 키(`UT_LINK_KEYS`)로 정한다. 연구·파일럿 참여자에게 진단·개발용 화면을 노출하지 않는다.
- UT 문항, 판정(`judge.ts`), 화면 녹화, 데이터 수집은 요청이 없으면 바꾸지 않는다.
- 로컬 확인: `VITE_UT_MODE=1 npm run build && npm run ut:dev` (참여 `/?k=local-key`, 관리자 `/admin`).
