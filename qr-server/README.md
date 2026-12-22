# 네컷 스튜디오 — 독립 QR 다운로드 서버 (`qr-server`)

포토부스 노트북과 분리하여 **외부 인터넷에 연결된 컴퓨터(또는 VPS / 클라우드 / Cloudflare Tunnel)** 에서 실행하는 전용 QR 사진 공유 서버입니다.

## 빠른 실행 방법

```bash
cd qr-server
npm install
cp .env.example .env
# .env 파일에서 PUBLIC_BASE_URL 및 UPLOAD_API_KEY 설정
npm start
```

## 외부 공개 (Cloudflare Tunnel 예시)

공유기 포트포워딩 없이 외부 스마트폰에서 바로 다운로드하려면 Cloudflare Tunnel을 연결할 수 있습니다:

```bash
cloudflared tunnel --url http://localhost:4100
```

생성된 `https://xxxx.trycloudflare.com` 주소를:
1. `qr-server/.env`의 `PUBLIC_BASE_URL`에 입력하고
2. 포토부스 데스크톱 앱 **1단계 [장비 테스트] -> QR 공유 서버 설정**에 입력하면 즉시 외부 QR 다운로드가 활성화됩니다.

## 보안 기능

- PNG/JPEG 파일 매직바이트 및 최대 용량(20MB) 검증
- 추측 불가능한 24자리 랜덤 HEX 다운로드 ID 발급
- 선택적 `x-api-key` 헤더 인증 (`UPLOAD_API_KEY`)
- 설정된 보관 시간(`RETENTION_HOURS`, 기본 24시간) 이후 자동 파일 삭제
