# TagAI 3B Model Readiness

TagAI is being optimized to use a local 3B model as its primary coding model. The model is not expected to perform every operation itself: TagAI must provide bounded task decomposition, project context, deterministic tools, and independent validation.

## Live benchmark

The opt-in benchmark calls the configured Ollama server and executes six real prompts sequentially:

1. Task decomposition into verifiable steps.
2. Small TypeScript function generation.
3. Bug diagnosis and safe repair.
4. Targeted code repair with boundary tests.
5. Context discipline when the requested source file was not supplied.
6. Failure recovery after a missing-import build error.

Run from the TagAI project directory:

```bash
npm run benchmark:3b
```

Optional environment variables:

```bash
OLLAMA_HOST=http://127.0.0.1:11434
TAGAI_3B_MODEL=llama3.2:3b
TAGAI_3B_TIMEOUT_MS=180000
```

The script verifies that the selected model is installed, runs one request at a time to avoid concurrent model-load pressure, records latency and token counts when Ollama supplies them, and writes a JSON report under `reports/`.

## How to interpret the score

- `PASS`: all simple deterministic response checks matched.
- `PARTIAL`: the model responded but one or more checks did not match.
- `FAIL`: no usable response or no checks passed.
- `ERROR`: the model request failed or timed out.

These checks are screening signals, not a proof of correctness. Read the recorded outputs, apply generated changes only through TagAI's permission controls, and run the actual project typecheck, tests, and production build. The benchmark does not modify project files.

## Known 3B limitations

A 3B model can be useful for narrow coding changes, UI components, straightforward bug fixes, and tool-directed work. It is less reliable for broad architecture decisions, ambiguous multi-file changes, long context, and complex debugging. TagAI should reduce those weaknesses by:

- Splitting requests into small steps with explicit acceptance checks.
- Reading only the relevant files and limiting prompt context.
- Keeping tool execution deterministic and server-validated.
- Running compiler, tests, and build checks outside the model.
- Retrying only the failed step with concise error output.
- Requiring review/approval for risky file and command operations.

A larger model remains an optional escalation path, not a required dependency.

## Agent execution in v1.27.0 (implementation in progress)

The Agent page now supports a bounded 3B model-to-tool loop in **Auto** mode:

1. Generate a plan with the detected local 3B model.
2. Open a project in TagAI and switch the permission chip to Auto.
3. Select **Execute plan with 3B (Auto)**.
4. TagAI creates a disk-backed checkpoint before the first tool action.
5. The model chooses one action at a time from the server allowlist: list files, read a file (including bounded line windows), search text, write a file, or run a fixed verification check. Prompt history and tool output are capped to reduce pressure on 4K-context 3B models.
6. TagAI returns each tool result to the model and allows at most eight actions.
7. After a write, a successful typecheck, test, or build must occur after the latest write before completion is accepted.
8. If the run fails, is stopped, or reaches its action limit, TagAI attempts to restore the checkpoint.

**Permission modes:** Plan is read-only. Ask permits only explicit one-click tools in the UI. Auto enables the bounded multi-step model loop. The agent cannot execute arbitrary shell commands, install packages, access network tools, read credential paths, or write outside the opened project. Verification tools invoke fixed local entrypoints, but project test files and build/lint configuration are still project code; use Auto only on projects you trust. Verification commands invoke known local tool entrypoints directly rather than running arbitrary `npm run` scripts.

The orchestration is implemented and has unit/source-contract coverage, but it has not yet been exercised against a live Ollama 3B model or a browser-based Express session in this environment. Treat real coding success, model reliability, and rollback under an actual interrupted model session as not yet verified until run on the target machine.
