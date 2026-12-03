# TagAI Windows Executable & Native Launcher Guide

TagAI is engineered to run as a native desktop application on Windows 11 targeting local Ollama models and the NVIDIA GeForce RTX 5070 Laptop GPU.

---

## 1. Quick Launch (Run Locally on Windows 11)

To run TagAI immediately on your Windows machine:

1. Clone or download your TagAI repository to your Windows PC.
2. Ensure [Node.js](https://nodejs.org) (v18+) is installed.
3. Double-click:
   ```cmd
   scripts\run-tagai-windows.bat
   ```
4. This script:
   - Verifies your local environment and dependencies.
   - Pings local Ollama (`http://127.0.0.1:11434`).
   - Launches the TagAI backend.
   - Opens a **frameless desktop app window** (1440x900) via Microsoft Edge App Mode with zero browser address bars or tabs.

---

## 2. Building a Standalone Windows EXE Package

To package TagAI into an executable package for distribution:

1. Double-click:
   ```cmd
   scripts\build-windows-exe.bat
   ```
   Or run in PowerShell / Command Prompt:
   ```cmd
   npm run build
   node scripts\package-exe.js
   ```
2. The output directory is created at `dist\TagAI-Windows\`:
   - `TagAI.bat` — Direct launcher
   - `TagAI-Silent.vbs` — Silent launcher (starts TagAI without showing a command console)
   - `windows-launcher.cjs` — Native process manager
   - `dist/` — Bundled production client and server

---

## 3. Creating a Single `.exe` File with PKG or Inno Setup

If you wish to wrap the application into a single standalone `.exe` installer or binary:

### Option A: Using `@vercel/pkg`
```cmd
npm install -g @vercel/pkg
pkg native/windows-launcher.cjs --target node18-win-x64 --output dist/TagAI.exe
```

### Option B: Using Inno Setup / Bat To Exe Converter
You can convert `dist\TagAI-Windows\TagAI.bat` into a single `TagAI.exe` file using:
- [Inno Setup](https://jrsoftware.org/isinfo.php) (generates a professional Windows installer `Setup-TagAI.exe`)
- [Bat To Exe Converter](https://github.com/99darshan/Bat-To-Exe-Converter)

---

## 4. Hardware & Local Services on Windows 11

- **Ollama**:
  Download and run Ollama for Windows from [ollama.com](https://ollama.com). Recommended models:
  ```cmd
  ollama pull llama3.2:3b
  ollama pull qwen2.5-coder:7b
  ```
- **NVIDIA GPU (RTX 5070 Laptop GPU)**:
  TagAI's backend automatically executes `nvidia-smi` to read live VRAM footprint, temperature, and compute utilization.
- **Local Security**:
  TagAI binds exclusively to loopback (`127.0.0.1`) with zero external telemetry.
