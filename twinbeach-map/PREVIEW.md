# Protected Dev Preview Update Procedure

Repeatable, operator-invoked path for updating the existing password-protected Twin Beach `dev` preview (`https://dev.twinbeach-sanctuary.pages.dev`) from an approved, tested, merged commit on protected `main`.

- **No auto-deploy on merge.** Nothing runs from GitHub webhooks, pull requests, schedules, listeners, or bots.
- **Dev preview only.** Production (`https://twinbeach-sanctuary.pages.dev`, branch `main`) is never targeted and always requires a separate approval outside this tool.
- **No secrets or new services.** Uses existing signed-in `gh`, `git`, and the verified cached Wrangler `4.177.0` on the operator's machine (fails closed if missing or mismatched; never installs packages). Never stores passwords, cookies, repository secrets, or Cloudflare tokens.

> **Instruction note:** Older project notes (`AGENTS.md` and `.agents/rules/git-finish-flow.md`) still mention automatic updates to `twinbeach-sanctuary.pages.dev` after merge. Under issue `#17`, those notes do **not** authorize a release. Do **not** update production automatically; use this manual `dev`-only procedure after explicit release approval.

> **Private folders warning:** Neither `.staging/` nor `twinbeach-map/.wrangler/` is currently in `.gitignore` on this branch. Keep staging and evidence private outside tracked files and upload folders. **Never** run `git add .`, `git add -A`, or `git add .staging`. Always inspect `git status` and stage only explicit task paths.

## 1. Dry-run preflight (default, zero writes)

First fetch both the approved merge commit and the current `dev` preview commit read-only without switching branches or moving local `main`:

```powershell
git fetch --no-tags origin <MERGE_COMMIT_SHA> <PRIOR_PREVIEW_COMMIT_SHA>
```

Then run the default no-write dry run from `twinbeach-map/`:

```powershell
npm.cmd run preview:dev -- `
  --commit <40-hex-merge-commit> `
  --tree <40-hex-git-tree> `
  --pr <merged-pr-number> `
  --run-id <github-actions-run-id>
```

What this checks before anything can upload:
- Private repo `CarrisHarter/twinbeach-3d-map`, protected `main`, matching commit and tree, and required GitHub Actions checks (`app_id: 15368`) for `Map build` and `Map browser tests`.
- Merged non-draft same-repo PR whose head commit is a parent of the merge commit with the exact same tree, and a completed successful `pull_request` run from `.github/workflows/map.yml`.
- Clean isolated staging directly from Git blobs (`twinbeach-map/deploy/` only, strictly 7 regular files: `_headers`, `_worker.js`, `index.html`, `favicon.svg`, one `app.<8-hex>.js`, one `dem.<8-hex>.bin`, one `og-image.<8-hex>.jpg`), matching GitHub contents SHA/size, fingerprints, inline loader pins, CSP hashes in both `_headers` and `_worker.js`, `scripts/auth-worker.js` template match, privacy/secret/local-path scan, and in-memory auth gate checks (`503` fail-closed, `401` on app/DEM, `403` CSRF, `HttpOnly; Secure; SameSite=Lax`).
- Cloudflare project `twinbeach-sanctuary` has `Git Provider: No`, branch `dev` is `Preview` only (never `Production`), existing `Production`/`main` baseline is present, prior `dev` preview history resolves unambiguously in local Git (fails closed on missing, unavailable, ambiguous short IDs, superseded, or divergent history — both at preflight and in the final pre-write recheck), and `dev.twinbeach-sanctuary.pages.dev` is currently password-protected.
- If `dev` already serves the same commit (`same-commit`) or an ancestor commit with the exact same `twinbeach-map/deploy/` tree (`same-content`), returns `ALREADY_PUBLISHED` and verifies signed-out readback with **0 uploads**.

## 2. Publish one approved dev preview

Only after an explicit, release-specific owner decision for that exact commit and tree (never inferred from a merge):

```powershell
npm.cmd run preview:dev -- `
  --commit <40-hex-merge-commit> `
  --tree <40-hex-git-tree> `
  --pr <merged-pr-number> `
  --run-id <github-actions-run-id> `
  --expected-prior-preview <previous-preview-deployment-id> `
  --publish `
  --approval-ref <decision-ref> `
  --approve-commit <40-hex-merge-commit> `
  --approve-tree <40-hex-git-tree> `
  --confirm-dev-only
```

- Refuses automated GitHub events (`GITHUB_EVENT_NAME`), generic approval labels (`merge`, `auto`, `yes`), mismatched approval SHAs, forbidden flags (`--branch`, `--production`, `--delete`, `--rollback`, `--retry`), and concurrent lock files.
- Rechecks live GitHub `main`, Cloudflare deployments, and staged file SHA-256 hashes immediately before invoking `wrangler pages deploy` once to `--branch dev`.
- Writes a redacted JSON receipt under `.staging/dev-preview-evidence-<sha7>-<ts>/preview-dev-receipt.json` (private, **not** ignored by `.gitignore` — never stage or commit it). Wrangler's cache is directed inside `--evidence-dir` so `twinbeach-map/.wrangler/` is not created on new runs. If run inside a repo checkout with unrelated untracked folders, Wrangler may print a harmless git-dirty stderr warning even though the staged upload folder holds strictly the 7 unmodified Git blobs.

## 3. Post-upload verification and limits

After upload, the tool verifies read-only:
- Exactly `+1` new `Preview`/`dev` deployment matching the target commit prefix, `0` removed deployments, prior recovery deployment still present, and all `Production` deployments identical.
- Both `https://dev.twinbeach-sanctuary.pages.dev` and the new fixed preview URL (`https://<id8>.twinbeach-sanctuary.pages.dev`) return the password gate (`200`, `private, no-store`, `noindex, nofollow`, zero asset leak) on `/` and `/index.html`, `401` on `app.*.js` and `dem.*.bin`, and `405` on `GET /__auth/login`.
- Intentionally public social-preview assets (`/favicon.svg` and `/og-image.<hash>.jpg`) match staged SHA-256 bytes and serve the exact new `Content-Security-Policy` hashes for the inline loader and `app.<hash>.js`.

**Cannot be verified without signing in:** signed-in browser rendering, signed-in HTTPS byte readback of protected `/index.html`, `app.*.js`, and `dem.*.bin`, physical-device behavior, and unaided first-time visitor recognition. Verify signed-in behavior manually with your preview password in your own browser.

## 4. Partial publication & recovery

- If an upload is attempted and **any** subsequent step fails or becomes uncertain (non-zero exit, thrown uploader error, post-upload Cloudflare deployment list failure, invalid response, or signed-out readback mismatch), the tool exits **`2`** with `POSSIBLE_PARTIAL_PUBLICATION` or `READBACK_MISMATCH` — **never** `REFUSED` and **never** an automatic retry. No retry, deletion, or rollback is built into this tool.
- Inspect the saved `preview-dev-receipt.json` for `uploadAttempts`, `cloudflareBefore.recoveryReference`, `postFailureObservation`, `readbackError`, and `cloudflareAfter`.
- The prior immutable preview deployment stays available at its fixed URL (`https://<prior-id8>.twinbeach-sanctuary.pages.dev`), and its local staged folder stays private outside tracked files.
- Restoring `dev.twinbeach-sanctuary.pages.dev` to a previous preview requires a separate explicit owner approval (either in the Cloudflare dashboard or via a separately approved single `dev` upload from the preserved prior staging folder).

## 5. Local safeguard tests

Run the automated fixture-based test suite (zero network calls, zero live uploads, zero real credentials):

```powershell
cd twinbeach-map
npm.cmd run test:preview
```
