# 네컷 스튜디오 — Tauri v2 네이티브 데스크톱 빌드 가이드 (Windows / macOS)

이 프로젝트는 **React + Vite 프론트엔드**와 **Rust Tauri v2 백엔드(`src-tauri/`)** 로 구성되어 있어, Windows와 macOS 노트북 모두에서 네이티브 데스크톱 앱(`.exe`/`.msi`, `.app`/`.dmg`)으로 빌드할 수 있습니다.

---

## 1. 사전 설치 요구 사항

### 공통
- **Node.js 20+**
- **Rust 툴체인**: [https://rustup.rs](https://rustup.rs) 에서 `rustup` 설치 (`cargo --version` 확인)

### Windows 10 / 11 추가 요구 사항
- **Microsoft C++ Build Tools** (Visual Studio Installer에서 "C++를 사용한 데스크톱 개발" 워크로드 선택)
- **WebView2 Runtime** (Windows 11 기본 내장, Windows 10은 자동 설치)

### macOS 추가 요구 사항
- **Xcode Command Line Tools**:
  ```bash
  xcode-select --install
  ```
- macOS 카메라 권한(`NSCameraUsageDescription`)은 `src-tauri/Info.plist`에 이미 설정되어 있습니다.

---

## 2. 개발 모드로 데스크톱 앱 바로 실행

```bash
npm install
npm run tauri:dev
```

- 카메라(USB 웹캠 / HDMI 캡처보드 / 제조사 웹캠 유틸리티)와 OS 프린터가 연결된 상태에서 실시간으로 테스트할 수 있습니다.
- `F11` 키 또는 화면 상단의 **키오스크 전체화면** 버튼으로 전체화면과 창 모드를 즉시 전환할 수 있습니다.

---

## 3. 배포용 설치 파일 빌드

```bash
npm run tauri:build
```

빌드가 완료되면 아래 경로에 네이티브 설치 파일이 생성됩니다:
- **Windows**: `src-tauri/target/release/bundle/msi/` 및 `nsis/` (`.msi` / `.exe`)
- **macOS**: `src-tauri/target/release/bundle/macos/` (`.app`) 및 `dmg/` (`.dmg`)

---

## 4. OS별 프린터 & 저장 동작 방식

- **Windows**: `Get-Printer`로 설치된 프린터를 자동 조회하고, Rust 백그라운드 워커 스레드가 `.NET System.Drawing.Printing.PrintDocument`를 창 없이(Headless) 호출해 4×6 포토 용지에 맞춰 비동기 출력합니다.
- **macOS**: CUPS(`lpstat` / `lp`) 스풀러에 직접 비동기 출력 작업을 전송합니다.
- **자동 저장 경로**: 기본값은 OS의 `사진/FourCutStudio` 폴더이며, 1단계 **[장비 테스트] → 저장 폴더 변경**에서 네이티브 폴더 선택기로 원하는 폴더를 지정할 수 있습니다.
- **QR 다운로드 연동**: 외부 인터넷에 연결된 별도 PC에서 `/qr-server`를 실행한 뒤, 1단계 **[장비 테스트] → QR 다운로드 서버 연동**에 공개 HTTPS URL을 입력하면 데스크톱 앱에서도 즉시 QR 다운로드가 동작합니다.

---

## 5. GitHub Actions 자동 빌드 & 릴리즈 (Windows / macOS)

`.github/workflows/release.yml` 워크플로우가 포함되어 있어, 로컬에 Windows/macOS를 모두 갖추지 않아도 GitHub에서 자동으로 설치 파일을 빌드하고 **GitHub Releases**에 업로드할 수 있습니다.

### 생성되는 설치 파일
- **Windows (64-bit)**: `.exe` (NSIS 설치 파일), `.msi`
- **macOS (Apple Silicon — M1/M2/M3/M4)**: `*_aarch64.dmg`
- **macOS (Intel Mac)**: `*_x64.dmg`

### 실행 방법 1 — 버전 태그 푸시 (자동 릴리즈)
```bash
git tag v0.1.0
git push origin v0.1.0
```
`v*` 형식의 태그를 푸시하면 3개 타깃(Windows x64, macOS Apple Silicon, macOS Intel)이 병렬로 빌드되어 해당 태그의 GitHub Release에 자동 첨부됩니다.

### 실행 방법 2 — GitHub 웹에서 수동 실행
1. GitHub 저장소의 **Actions** 탭 → **Release Desktop App (Windows & macOS)** 선택
2. **Run workflow** 클릭 후 필요 시 태그명(`v0.1.0`)과 초안(Draft) 여부를 지정하여 실행

### (선택) macOS 공증/코드 서명 Secrets
코드 서명 없이도 정상 빌드·실행 가능하며, 추후 Apple Developer 인증서를 연동하려면 저장소 **Settings → Secrets and variables → Actions**에 `APPLE_SIGNING_IDENTITY`, `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`를 등록하면 자동 반영됩니다.

