# Windows Sandbox integration

TagAI can dispatch and monitor the reusable EXE/MSI regression workflow in
[FritzGilo69/Emulator_Windows](https://github.com/FritzGilo69/Emulator_Windows).
The workflow launches the selected application in a real Windows Sandbox guest
on an interactive self-hosted runner labeled `sandbox`.

## Configure the TagAI server

Set `TAGAI_WINDOWS_EMULATOR_TOKEN` on the TagAI server to a GitHub token with
Actions read/write permission on `FritzGilo69/Emulator_Windows`. Keep the token
in the server's environment or deployment secret manager; never put it in a
project, browser setting, model prompt, or workflow input.

For private application repositories, also configure the `source_repo_token` secret in the `Emulator_Windows` repository with read access to the source repository; the TagAI dispatch token is used only for workflow control.

The Windows emulator repository must have an online, unlocked, interactive
Windows runner with the `self-hosted`, `windows`, `x64`, and `sandbox`
labels, Windows Sandbox enabled, and firmware virtualization available. A
GitHub-hosted runner is not a substitute for the visible guest desktop.

## Run an application

1. Push the application repository and its built EXE/MSI artifact to GitHub.
2. Open the project in TagAI and ask the agent to run the exact repository,
   ref, and artifact path in Windows Sandbox.
3. The agent dispatches the fixed Windows emulator workflow with networking
   disabled by default and sibling files included.
4. The workflow verifies the host, stages only manifest-approved application
   files, launches/installs the artifact in the guest, and uploads screenshots,
   UI Automation output, process results, and session logs.
5. The agent can poll the returned GitHub Actions run ID. A guest run is
   successful only when GitHub reports `status=completed` and
   `conclusion=success`.

The workflow dispatch tool accepts only an owner/repository, branch/tag/commit,
and project-relative `.exe` or `.msi` path. It never accepts a caller-supplied
GitHub API URL or arbitrary workflow name. The token remains server-side.

## Current boundaries

- The source artifact must already exist in a GitHub repository; this path does
  not upload an uncommitted local EXE.
- The interactive runner is required. Without it, the run remains queued and
  no guest execution is claimed.
- Guest screenshots and UI Automation evidence are retained as GitHub Actions
  artifacts. They are not yet downloaded and fed into TagAI's vision repair
  loop automatically.
- Networking stays disabled by default. Only enable it for trusted test apps.
