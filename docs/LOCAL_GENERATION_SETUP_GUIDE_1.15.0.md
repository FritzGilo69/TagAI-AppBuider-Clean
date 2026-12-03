# TagAI AppBuilder v1.15.0 — Setup and Verification Guide

## Upgrade

1. Back up the existing project and `.tagai_storage` data.
2. Extract v1.15.0 into a new folder.
3. From the project folder, run `npm ci`.
4. Run `npm run dev` and open the local URL printed in the terminal.

## Automated checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

The HTTP tests mount the production local-generation router and, for the authentication test, the actual `requireSession` middleware. They cover unauthorized access, authenticated access, prompt submission, upstream failures, malformed references, media byte ceilings, and upstream cancellation when the browser disconnects.

## Media transfer safety

ComfyUI and InvokeAI media proxy routes enforce a 512 MiB default transfer ceiling. Declared oversized responses are rejected before transfer; chunked responses are limited by counting bytes as they stream. InvokeAI image responses must be PNG, JPEG, WebP, or GIF.

## Live engine checks

The automated tests mock only the external engine HTTP responses. They do not establish model/workflow compatibility, GPU readiness, custom-node availability, or successful real media generation. Test each configured engine on the target computer.
