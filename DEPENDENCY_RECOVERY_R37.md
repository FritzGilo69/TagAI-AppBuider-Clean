# TagAI v1.27.0 — Dependency Recovery and Semantic CI r37

**Package revision:** r37 (application version remains 1.27.0)  
**Status:** recovery automation implemented; full dependency-backed verification is still pending a successful remote runner installation.

## Changes made

1. Added `scripts/ci-install-with-fallback.mjs`.
   - Tries the official npm registry, npmmirror, Huawei Cloud npm mirror, and Tencent npm mirror.
   - Uses `npm ci` against the existing `package-lock.json`; does not rewrite dependency versions or lockfile URLs.
   - Uses `--replace-registry-host=always` so lockfile tarballs hosted by npmjs can be fetched from the selected mirror.
   - Disables audit/fund network calls and allows up to five minutes per registry attempt so healthy installs of the full lockfile are not cut off prematurely.
   - Continues to the next registry after failure or timeout.
   - Removes partial `node_modules` after unsuccessful attempts and after all registries fail.
   - Writes `.tagai-ci-install.log` for diagnosis.
   - Rejects registry URLs containing credentials, query strings, fragments, or unsupported protocols.
2. Added `npm run ci:install` as a simple entry point.
3. Reworked `.github/workflows/ci.yml`:
   - Runs on push, pull request, and manual dispatch.
   - Tests on both `ubuntu-latest` and `windows-latest` with Node 22.16.0.
   - Installs through the automatic registry fallback script.
   - Runs `npm run verify:full`, which includes dependency integrity, semantic TypeScript checking, ESLint, the complete test suite, and Vite production build.
   - Uploads the dependency recovery log even when the job fails.
4. Kept the existing Windows offline dependency-cache workflow. It remains available to produce a portable npm cache artifact for machines without registry access.
5. Added regression tests for registry normalization/security, retry after registry failure, timeout fallback, partial-install cleanup, and workflow contract checks.

## Verification performed locally

- `node scripts/run-core-tests.mjs`: **363 passed, 0 failed**.
- Focused installer and GitHub workflow tests: **12 passed, 0 failed**.
- TypeScript/TSX syntax transpilation: **131 files, 0 syntax errors**. This is syntax-only and is not semantic typechecking.
- Actual local registry attempt: official npm registry did not complete during a bounded connectivity probe (25 seconds). A subsequent mirror attempt also did not complete in the constrained session. No partial `node_modules` directory was retained.
- Confirmed `node_modules` is absent after the failed attempts.

## What is not claimed

- The new GitHub workflow has not been executed on GitHub in this environment. The extracted project has no configured Git remote, so there is no repository target to push to or Actions run to inspect.
- Full `tsc --noEmit`, ESLint, full `npm test` (including Express/Vite suites), and `vite build` have **not** passed yet because dependencies could not be installed locally.
- No semantic typecheck success is claimed from syntax transpilation or the dependency-independent test suite.

## Next automatic execution

Once this source revision is pushed to the TagAI repository, the CI workflow runs automatically on push/PR. It also supports `workflow_dispatch`. A successful job will provide actual Linux and Windows logs showing the full verification result. The existing offline-cache workflow can separately produce a portable dependency cache artifact.

## Release decision

**Do not mark the full semantic typecheck or release verification complete yet.** The recovery mechanism and its local regression tests are in place; the remaining gate is successful dependency installation and the actual full CI result.
