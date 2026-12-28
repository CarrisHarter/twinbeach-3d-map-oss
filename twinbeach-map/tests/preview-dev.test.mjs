import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import cp from "node:child_process";
import test from "node:test";
import {
  GuardError,
  POLICY,
  parseArgs,
  redactSensitive,
  resolveCommitHistoryInRepo,
  resolvePinnedWrangler,
  runPreviewDev,
  validatePublishApproval,
} from "../scripts/preview-dev.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const AUTH_WORKER_TEMPLATE = fs.readFileSync(path.join(REPO_ROOT, "twinbeach-map", "scripts", "auth-worker.js"), "utf8");

const sha256Hex = buf => crypto.createHash("sha256").update(buf).digest("hex");
const sha256B64 = buf => crypto.createHash("sha256").update(buf).digest("base64");

function makeDeployFixture({ privacyText = "", tamperWorker = false, extraFiles = {}, symlinkName = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tb-preview-fixture-"));
  const git = args => {
    const res = cp.spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
    return res.stdout.trim();
  };
  git(["init", "-b", "main"]);
  git(["config", "user.email", "fixture@example.test"]);
  git(["config", "user.name", "Fixture"]);
  git(["remote", "add", "origin", `https://github.com/${POLICY.repo}.git`]);

  const demBytes = Buffer.from("twinbeach-dem-fixture-bytes");
  const demFile = `dem.${sha256Hex(demBytes).slice(0, 8)}.bin`;
  const appBytes = Buffer.from(`console.log("kambau-besar-beach");${privacyText}`);
  const appFile = `app.${sha256Hex(appBytes).slice(0, 8)}.js`;
  const ogBytes = Buffer.from("jpeg-fixture-bytes");
  const ogFile = `og-image.${sha256Hex(ogBytes).slice(0, 8)}.jpg`;
  const favBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

  const loaderText = `// ${"./" + appFile} ${sha256B64(appBytes)} ${appBytes.length} ${"./" + demFile} ${demBytes.length}`;
  const loaderDigest = sha256B64(Buffer.from(loaderText, "utf8"));
  const appDigest = sha256B64(appBytes);
  const appCsp = `default-src 'self'; script-src 'self' 'sha256-${loaderDigest}' 'sha256-${appDigest}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors *`;
  const htmlBytes = Buffer.from(`<!doctype html><html><head><title>Fixture</title></head><body><script>${loaderText}</script></body></html>`);
  const headersBytes = Buffer.from([
    "/*",
    "  X-Content-Type-Options: nosniff",
    `  Referrer-Policy: ${POLICY.referrerPolicy}`,
    `  Content-Security-Policy: ${appCsp}`,
    "",
    "/index.html",
    "  Cache-Control: private, no-cache, no-store",
    "",
    "/*.js",
    "  Cache-Control: private, max-age=31536000, immutable",
    "",
    "/*.bin",
    "  Cache-Control: private, max-age=31536000, immutable",
    "",
  ].join("\n"));
  let workerText = AUTH_WORKER_TEMPLATE
    .replaceAll("__SITE_ORIGIN__", POLICY.siteOrigin)
    .replaceAll("__OG_IMAGE_PATH__", `/${ogFile}`)
    .replaceAll("__APP_CSP__", appCsp)
    .replaceAll("__REFERRER_POLICY__", POLICY.referrerPolicy);
  if (tamperWorker) {
    workerText = workerText.replace("Authentication required", "Tampered");
  }
  const workerBytes = Buffer.from(workerText);

  const mapDir = path.join(dir, "twinbeach-map");
  fs.mkdirSync(path.join(mapDir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(mapDir, "deploy"), { recursive: true });
  fs.writeFileSync(path.join(mapDir, "scripts", "auth-worker.js"), AUTH_WORKER_TEMPLATE);
  fs.writeFileSync(path.join(mapDir, "deploy", "_headers"), headersBytes);
  fs.writeFileSync(path.join(mapDir, "deploy", "_worker.js"), workerBytes);
  fs.writeFileSync(path.join(mapDir, "deploy", appFile), appBytes);
  fs.writeFileSync(path.join(mapDir, "deploy", demFile), demBytes);
  fs.writeFileSync(path.join(mapDir, "deploy", ogFile), ogBytes);
  fs.writeFileSync(path.join(mapDir, "deploy", "favicon.svg"), favBytes);
  fs.writeFileSync(path.join(mapDir, "deploy", "index.html"), htmlBytes);
  for (const [name, content] of Object.entries(extraFiles)) {
    fs.writeFileSync(path.join(mapDir, "deploy", name), content);
  }
  if (symlinkName) {
    fs.symlinkSync(path.join(mapDir, "deploy", "favicon.svg"), path.join(mapDir, "deploy", symlinkName));
  }

  // Earlier base commit with different deploy content (normal next-version upgrade path).
  fs.writeFileSync(path.join(mapDir, "deploy", "favicon.svg"), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><!--v1--></svg>'));
  git(["add", "."]);
  git(["commit", "-m", "v1 base"]);
  const baseSha = git(["rev-parse", "HEAD"]);

  // Divergent branch off v1 base (neither ancestor nor descendant of mergeSha).
  git(["checkout", "-b", "divergent"]);
  fs.writeFileSync(path.join(dir, "DIVERGENT.txt"), "divergent");
  git(["add", "DIVERGENT.txt"]);
  git(["commit", "-m", "divergent"]);
  const divergentSha = git(["rev-parse", "HEAD"]);

  // Return to main and commit final v2 deploy content (ancestor with same deploy tree as mergeSha).
  git(["checkout", "main"]);
  fs.writeFileSync(path.join(mapDir, "deploy", "favicon.svg"), favBytes);
  git(["add", "twinbeach-map/deploy/favicon.svg"]);
  git(["commit", "-m", "v2 deploy"]);
  const sameContentSha = git(["rev-parse", "HEAD"]);

  // Feature branch commit representing tested PR head (same tree as merge commit).
  git(["checkout", "-b", "feature"]);
  fs.writeFileSync(path.join(dir, "README.txt"), "pr-change");
  git(["add", "README.txt"]);
  git(["commit", "-m", "feature"]);
  const headSha = git(["rev-parse", "HEAD"]);
  const headTree = git(["rev-parse", "HEAD^{tree}"]);

  git(["checkout", "main"]);
  git(["merge", "--no-ff", "feature", "-m", "merge pr 72"]);
  const mergeSha = git(["rev-parse", "HEAD"]);
  const mergeTree = git(["rev-parse", "HEAD^{tree}"]);
  assert.equal(mergeTree, headTree);

  const ghDeployContents = git(["ls-tree", "-l", mergeTree, "twinbeach-map/deploy/"])
    .split("\n")
    .filter(Boolean)
    .map(line => {
      const m = line.match(/^\d+\s+\w+\s+([0-9a-f]{40})\s+(\d+)\ttwinbeach-map\/deploy\/(.+)$/);
      return { name: m[3], sha: m[1], size: Number(m[2]), type: "file" };
    });

  // Also create a descendant commit to test superseded preview detection.
  git(["checkout", "-b", "newer"]);
  fs.writeFileSync(path.join(dir, "NEWER.txt"), "newer");
  git(["add", "NEWER.txt"]);
  git(["commit", "-m", "newer"]);
  const newerSha = git(["rev-parse", "HEAD"]);
  git(["checkout", "main"]);

  const stageDir = path.join(dir, ".staging", "stage");
  const evidenceDir = path.join(dir, ".staging", "evidence");
  const lockFile = path.join(dir, ".staging", ".lock");

  return {
    dir,
    baseSha,
    sameContentSha,
    divergentSha,
    headSha,
    mergeSha,
    mergeTree,
    newerSha,
    stageDir,
    evidenceDir,
    lockFile,
    appFile,
    demFile,
    ogFile,
    favBytes,
    ogBytes,
    appCsp,
    ghDeployContents,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeMockGh(fx, overrides = {}) {
  const map = {
    [`repos/${POLICY.repo}`]: { full_name: POLICY.repo, private: true, default_branch: "main", ...overrides.repo },
    [`repos/${POLICY.repo}/branches/main`]: {
      protected: true,
      commit: {
        sha: fx.mergeSha,
        commit: { tree: { sha: fx.mergeTree } },
        parents: [{ sha: fx.baseSha }, { sha: fx.headSha }],
      },
      ...overrides.branch,
    },
    [`repos/${POLICY.repo}/branches/main/protection/required_status_checks`]: {
      checks: [
        { app_id: 15368, context: "Map build" },
        { app_id: 15368, context: "Map browser tests" },
      ],
      ...overrides.reqChecks,
    },
    [`repos/${POLICY.repo}/pulls/72`]: {
      state: "closed",
      merged: true,
      draft: false,
      base: { ref: "main", repo: { full_name: POLICY.repo } },
      head: { sha: fx.headSha, repo: { full_name: POLICY.repo } },
      merge_commit_sha: fx.mergeSha,
      ...overrides.pr,
    },
    [`repos/${POLICY.repo}/commits/${fx.headSha}`]: {
      commit: { tree: { sha: fx.mergeTree } },
      ...overrides.headCommit,
    },
    [`repos/${POLICY.repo}/actions/runs/1001`]: {
      repository: { full_name: POLICY.repo },
      head_repository: { full_name: POLICY.repo },
      name: POLICY.workflowName,
      path: POLICY.workflowPath,
      event: "pull_request",
      head_sha: fx.headSha,
      run_attempt: 1,
      status: "completed",
      conclusion: "success",
      ...overrides.run,
    },
    [`repos/${POLICY.repo}/actions/runs/1001/jobs`]: {
      jobs: [
        { name: "Map build", status: "completed", conclusion: "success", head_sha: fx.headSha },
        { name: "Map browser tests", status: "completed", conclusion: "success", head_sha: fx.headSha },
      ],
      ...overrides.jobs,
    },
    [`repos/${POLICY.repo}/commits/${fx.headSha}/check-runs`]: {
      check_runs: [
        { name: "Map build", app: { id: 15368 }, status: "completed", conclusion: "success" },
        { name: "Map browser tests", app: { id: 15368 }, status: "completed", conclusion: "success" },
      ],
      ...overrides.checkRuns,
    },
    [`repos/${POLICY.repo}/contents/twinbeach-map/deploy?ref=${fx.mergeSha}`]: overrides.contents ?? fx.ghDeployContents,
  };
  return endpoint => {
    if (typeof overrides.onCall === "function") overrides.onCall(endpoint, map);
    if (!(endpoint in map)) throw new Error(`Unexpected gh endpoint: ${endpoint}`);
    return map[endpoint];
  };
}

function makeCfState(priorSource = "1111111", extra = {}) {
  const prior = {
    Id: "acb6acc5-d1fe-4458-aacc-2c6fb0b94a07",
    Environment: "Preview",
    Branch: "dev",
    Source: priorSource,
    Deployment: "https://acb6acc5.twinbeach-sanctuary.pages.dev",
  };
  const prod = {
    Id: "065ddbbd-d02d-4df6-af6e-ab00ef41e87a",
    Environment: "Production",
    Branch: "main",
    Source: "5363cd8",
    Deployment: "https://065ddbbd.twinbeach-sanctuary.pages.dev",
  };
  return {
    projects: extra.projects ?? [{ "Project Name": POLICY.cfProject, "Git Provider": "No" }],
    deployments: extra.deployments ?? [prior, prod],
  };
}

async function startMockSite(fx, stateRef) {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    if (stateRef.missingSecrets) {
      res.writeHead(503, { "Content-Type": "text/plain", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
      res.end("missing secrets");
      return;
    }
    if (pathname === "/" || pathname === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
      res.end('<form><input type="password" name="password"></form>');
      return;
    }
    if (pathname === `/${fx.appFile}` || pathname === `/${fx.demFile}`) {
      if (stateRef.exposeAssets) {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end("LEAKED");
        return;
      }
      res.writeHead(401, { "Content-Type": "text/plain", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
      res.end("Authentication required");
      return;
    }
    if (pathname === "/__auth/login") {
      res.writeHead(405, { "Content-Type": "text/plain", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
      res.end("Method Not Allowed");
      return;
    }
    if (pathname === "/favicon.svg") {
      res.writeHead(200, { "Content-Type": "image/svg+xml", "Content-Security-Policy": stateRef.csp });
      res.end(fx.favBytes);
      return;
    }
    if (pathname === `/${fx.ogFile}`) {
      res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Security-Policy": stateRef.csp });
      res.end(fx.ogBytes);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

function baseArgs(fx, extra = []) {
  return [
    "--commit", fx.mergeSha,
    "--tree", fx.mergeTree,
    "--pr", "72",
    "--run-id", "1001",
    "--repo-root", fx.dir,
    "--stage-dir", fx.stageDir,
    "--evidence-dir", fx.evidenceDir,
    "--lock-file", fx.lockFile,
    ...extra,
  ];
}

function publishArgs(fx, extra = []) {
  return baseArgs(fx, [
    "--publish",
    "--approval-ref", "CEO-160-e1675",
    "--approve-commit", fx.mergeSha,
    "--approve-tree", fx.mergeTree,
    "--confirm-dev-only",
    ...extra,
  ]);
}

test("parseArgs and validatePublishApproval reject unsafe flags and implicit approvals", () => {
  for (const bad of [["--branch", "main"], ["--production"], ["--project", "x"], ["--delete"], ["--rollback"], ["--retry"], ["--unknown"]]) {
    assert.throws(() => parseArgs(["--commit", "a".repeat(40), "--tree", "b".repeat(40), "--pr", "1", "--run-id", "2", ...bad]), /INVALID_FLAG|Disallowed/);
  }
  const base = parseArgs(["--commit", "a".repeat(40), "--tree", "b".repeat(40), "--pr", "1", "--run-id", "2", "--publish"]);
  assert.throws(() => validatePublishApproval(base, {}), /confirm-dev-only/);
  assert.throws(() => validatePublishApproval({ ...base, confirmDevOnly: true, approvalRef: "merge", approveCommit: "a".repeat(40), approveTree: "b".repeat(40) }, {}), /non-generic/);
  assert.throws(() => validatePublishApproval({ ...base, confirmDevOnly: true, approvalRef: "CEO-160", approveCommit: "c".repeat(40), approveTree: "b".repeat(40) }, {}), /approve-commit/);
  assert.throws(() => validatePublishApproval({ ...base, confirmDevOnly: true, approvalRef: "CEO-160", approveCommit: "a".repeat(40), approveTree: "b".repeat(40) }, { GITHUB_EVENT_NAME: "push" }), /automated GitHub event/);
});

test("dry-run good path performs zero uploads and preserves recovery reference", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: "default-src 'self'; script-src 'self'" };
  const site = await startMockSite(fx, stateRef);
  let uploads = 0;
  try {
    const res = await runPreviewDev(baseArgs(fx), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)),
      uploader: () => { uploads++; return { exitCode: 0, stdout: "", stderr: "" }; },
      aliasOrigin: site.origin,
      env: {},
    });
    assert.equal(res.status, "DRY_RUN_READY");
    assert.equal(res.mode, "dry-run");
    assert.equal(uploads, 0);
    assert.equal(res.uploadAttempts, 0);
    assert.equal(res.cloudflareBefore.recoveryReference.Id, "acb6acc5-d1fe-4458-aacc-2c6fb0b94a07");
    assert.ok(res.unverifiedWithoutSignIn.length >= 2);
    assert.ok(fs.existsSync(res.evidencePath));
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("authorized publish uploads once and verifies alias, fixed preview, and unchanged production", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: "default-src 'self'; script-src 'self'" };
  const site = await startMockSite(fx, stateRef);
  let cf = makeCfState(fx.baseSha.slice(0, 7));
  let uploads = 0;
  try {
    const res = await runPreviewDev(publishArgs(fx), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => cf,
      uploader: ({ stageDir, commit }) => {
        uploads++;
        assert.equal(stageDir, fx.stageDir);
        assert.equal(commit, fx.mergeSha);
        stateRef.csp = fx.appCsp;
        cf = {
          projects: cf.projects,
          deployments: [
            {
              Id: "b3176ba6-649f-41bd-a6fc-e5afa9684f5b",
              Environment: "Preview",
              Branch: "dev",
              Source: fx.mergeSha.slice(0, 7),
              Deployment: "https://b3176ba6.twinbeach-sanctuary.pages.dev",
            },
            ...cf.deployments,
          ],
        };
        return { exitCode: 0, stdout: "Deployment complete", stderr: "" };
      },
      aliasOrigin: site.origin,
      fixedOriginOverride: () => site.origin,
      env: {},
    });
    assert.equal(res.status, "PUBLISHED_AND_VERIFIED");
    assert.equal(uploads, 1);
    assert.equal(res.cloudflareAfter.priorStillPresent, true);
    assert.equal(res.cloudflareAfter.productionUnchanged, true);
    assert.equal(res.postCheckAlias.checks.find(c => c.path === "/favicon.svg").cspMatchesNew, true);
    assert.equal(res.postCheckFixedPreview.checks.find(c => c.path === `/${fx.ogFile}`).sha256Match, true);
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("already-published commit skips upload and verifies readback", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: fx.appCsp };
  const site = await startMockSite(fx, stateRef);
  let uploads = 0;
  try {
    const cf = makeCfState(fx.mergeSha.slice(0, 7));
    cf.deployments[0].Deployment = site.origin;
    const res = await runPreviewDev(publishArgs(fx), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => cf,
      uploader: () => { uploads++; return { exitCode: 0, stdout: "", stderr: "" }; },
      aliasOrigin: site.origin,
      env: {},
    });
    assert.equal(res.status, "ALREADY_PUBLISHED");
    assert.equal(uploads, 0);
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("refuses unsafe GitHub trust states (draft, fork, unprotected main, moved main, bad tree, untrusted/failed checks)", async () => {
  const fx = makeDeployFixture();
  const site = await startMockSite(fx, { csp: fx.appCsp });
  const cases = [
    ["draft PR", { pr: { draft: true } }, "PR_DRAFT"],
    ["unmerged PR", { pr: { state: "open", merged: false } }, "PR_NOT_MERGED"],
    ["fork PR", { pr: { head: { sha: fx.headSha, repo: { full_name: "evil/fork" } } } }, "PR_UNTRUSTED_FORK"],
    ["unprotected main", { branch: { protected: false } }, "MAIN_UNPROTECTED"],
    ["repo public", { repo: { private: false } }, "REPO_NOT_PRIVATE"],
    ["moved main", { branch: { commit: { sha: fx.newerSha, commit: { tree: { sha: fx.mergeTree } }, parents: [{ sha: fx.headSha }] } } }, "MAIN_MOVED"],
    ["head tree mismatch", { headCommit: { commit: { tree: { sha: "0".repeat(40) } } } }, "TESTED_TREE_MISMATCH"],
    ["failed run", { run: { conclusion: "failure" } }, "RUN_NOT_SUCCESS"],
    ["wrong workflow", { run: { path: ".github/workflows/other.yml" } }, "UNTRUSTED_WORKFLOW"],
    ["missing browser job", { jobs: { jobs: [{ name: "Map build", status: "completed", conclusion: "success", head_sha: fx.headSha }] } }, "MISSING_REQUIRED_JOB"],
    ["untrusted check app", { checkRuns: { check_runs: [{ name: "Map build", app: { id: 99999 }, status: "completed", conclusion: "success" }, { name: "Map browser tests", app: { id: 15368 }, status: "completed", conclusion: "success" }] } }, "UNTRUSTED_CHECK_RUN"],
  ];
  try {
    for (const [label, override, expectedCode] of cases) {
      const evDir = path.join(fx.dir, ".staging", `ev-${expectedCode}`);
      const stDir = path.join(fx.dir, ".staging", `st-${expectedCode}`);
      await assert.rejects(
        () => runPreviewDev(baseArgs(fx, ["--stage-dir", stDir, "--evidence-dir", evDir]), {
          ghApi: makeMockGh(fx, override),
          readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)),
          aliasOrigin: site.origin,
          env: {},
        }),
        err => err instanceof GuardError && err.code === expectedCode,
        label
      );
    }
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("refuses stale extra bundle, privacy leak, tampered worker, and unsafe staging path", async () => {
  const siteFx = makeDeployFixture();
  const site = await startMockSite(siteFx, { csp: "" });
  try {
    const staleFx = makeDeployFixture({ extraFiles: { "app.deadbeef.js": "old" } });
    await assert.rejects(
      () => runPreviewDev(baseArgs(staleFx), { ghApi: makeMockGh(staleFx), readCloudflare: () => makeCfState(), aliasOrigin: site.origin, env: {} }),
      err => err.code === "BAD_REMOTE_DEPLOY_TREE" || err.code === "BAD_DEPLOY_TREE"
    );
    staleFx.cleanup();

    const leakFx = makeDeployFixture({ privacyText: " /* Rimba */" });
    await assert.rejects(
      () => runPreviewDev(baseArgs(leakFx), { ghApi: makeMockGh(leakFx), readCloudflare: () => makeCfState(leakFx.baseSha.slice(0, 7)), aliasOrigin: site.origin, env: {} }),
      err => err.code === "PRIVACY_LEAK"
    );
    leakFx.cleanup();

    const tamperFx = makeDeployFixture({ tamperWorker: true });
    await assert.rejects(
      () => runPreviewDev(baseArgs(tamperFx), { ghApi: makeMockGh(tamperFx), readCloudflare: () => makeCfState(tamperFx.baseSha.slice(0, 7)), aliasOrigin: site.origin, env: {} }),
      err => err.code === "WORKER_TEMPLATE_MISMATCH"
    );
    tamperFx.cleanup();

    const pathFx = makeDeployFixture();
    await assert.rejects(
      () => runPreviewDev(baseArgs(pathFx, ["--stage-dir", path.join(pathFx.dir, "twinbeach-map", "deploy")]), {
        ghApi: makeMockGh(pathFx), readCloudflare: () => makeCfState(pathFx.baseSha.slice(0, 7)), aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "UNSAFE_DIR"
    );
    pathFx.cleanup();
  } finally {
    await site.close();
    siteFx.cleanup();
  }
});

test("refuses symlink entry in deploy tree when host allows symlinks", async () => {
  const fx = makeDeployFixture();
  try {
    let created = false;
    try {
      fs.symlinkSync(path.join(fx.dir, "twinbeach-map", "deploy", "favicon.svg"), path.join(fx.dir, "twinbeach-map", "deploy", "link.svg"));
      created = true;
    } catch {
      return; // Standard Windows account without symlink privilege cannot create fixture symlink.
    }
    if (!created) return;
    cp.execFileSync("git", ["-C", fx.dir, "add", "twinbeach-map/deploy/link.svg"]);
    cp.execFileSync("git", ["-C", fx.dir, "commit", "-m", "add symlink"]);
    const newSha = cp.execFileSync("git", ["-C", fx.dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const newTree = cp.execFileSync("git", ["-C", fx.dir, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
    const { stageAndVerifyPackage } = await import("../scripts/preview-dev.mjs");
    const ghContents = Array.from({ length: 7 }, (_, i) => ({ name: `f${i}`, sha: "a".repeat(40), size: 1, type: "file" }));
    await assert.rejects(
      () => stageAndVerifyPackage({
        repoRoot: fx.dir,
        treeSha: newTree,
        ghDeployContents: ghContents,
        stageDir: path.join(fx.dir, ".staging", "sym"),
        gitExec: (cwd, args) => cp.execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }),
        gitExecBytes: (cwd, args) => cp.execFileSync("git", ["-C", cwd, ...args]),
      }),
      err => err.code === "BAD_DEPLOY_TREE" || err.code === "UNSAFE_TREE_ENTRY"
    );
    assert.ok(newSha);
  } finally {
    fx.cleanup();
  }
});

test("refuses unsafe Cloudflare target, superseded preview, exposed live target, lock, and prewrite drift", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: "default-src 'self'", exposeAssets: false, missingSecrets: false };
  const site = await startMockSite(fx, stateRef);
  try {
    await assert.rejects(
      () => runPreviewDev(baseArgs(fx), {
        ghApi: makeMockGh(fx),
        readCloudflare: () => makeCfState("1111111", { projects: [{ "Project Name": POLICY.cfProject, "Git Provider": "GitHub" }] }),
        aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "CF_GIT_CONNECTED"
    );
    await assert.rejects(
      () => runPreviewDev(baseArgs(fx), {
        ghApi: makeMockGh(fx),
        readCloudflare: () => makeCfState("1111111", {
          deployments: [
            { Id: "d1", Environment: "Production", Branch: "dev", Source: "1111111", Deployment: "https://dev.twinbeach-sanctuary.pages.dev" },
            { Id: "p1", Environment: "Production", Branch: "main", Source: "5363cd8", Deployment: "https://twinbeach-sanctuary.pages.dev" },
          ],
        }),
        aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "UNSAFE_TARGET_BRANCH"
    );
    await assert.rejects(
      () => runPreviewDev(baseArgs(fx), {
        ghApi: makeMockGh(fx),
        readCloudflare: () => makeCfState(fx.newerSha.slice(0, 7)),
        aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "SUPERSEDED_VERSION"
    );

    stateRef.exposeAssets = true;
    await assert.rejects(
      () => runPreviewDev(baseArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-exp"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-exp")]), {
        ghApi: makeMockGh(fx), readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)), aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "TARGET_ASSET_EXPOSED"
    );
    stateRef.exposeAssets = false;

    stateRef.missingSecrets = true;
    await assert.rejects(
      () => runPreviewDev(baseArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-503"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-503")]), {
        ghApi: makeMockGh(fx), readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)), aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "TARGET_UNPROTECTED"
    );
    stateRef.missingSecrets = false;

    // Foreign lock refusal (must preserve foreign lock).
    fs.mkdirSync(path.dirname(fx.lockFile), { recursive: true });
    fs.writeFileSync(fx.lockFile, JSON.stringify({ pid: 999999, token: "foreign" }));
    await assert.rejects(
      () => runPreviewDev(baseArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-lck"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-lck")]), {
        ghApi: makeMockGh(fx), readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)), aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "LOCKED"
    );
    assert.equal(JSON.parse(fs.readFileSync(fx.lockFile, "utf8")).token, "foreign");
    fs.unlinkSync(fx.lockFile);

    // Concurrent Cloudflare deployment between preflight and write.
    let cfCalls = 0;
    let uploads = 0;
    await assert.rejects(
      () => runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-con"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-con")]), {
        ghApi: makeMockGh(fx),
        readCloudflare: () => {
          cfCalls++;
          const st = makeCfState(fx.baseSha.slice(0, 7));
          if (cfCalls > 1) st.deployments.unshift({ Id: "new-other", Environment: "Preview", Branch: "dev", Source: "9999999", Deployment: "https://new-other.twinbeach-sanctuary.pages.dev" });
          return st;
        },
        uploader: () => { uploads++; return { exitCode: 0, stdout: "", stderr: "" }; },
        aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "PRIOR_PREVIEW_CHANGED" || err.code === "CONCURRENT_DEPLOYMENT"
    );
    assert.equal(uploads, 0);

    // Pre-write staged file tamper detection (0 uploads).
    let tamperUploads = 0;
    const tamperStage = path.join(fx.dir, ".staging", "st-toctou");
    const tamperEv = path.join(fx.dir, ".staging", "ev-toctou");
    await assert.rejects(
      () => runPreviewDev(publishArgs(fx, ["--stage-dir", tamperStage, "--evidence-dir", tamperEv]), {
        ghApi: makeMockGh(fx),
        readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)),
        fetchFn: (url, opts) => {
          if (String(url).endsWith("/__auth/login")) {
            fs.appendFileSync(path.join(tamperStage, fx.appFile), "//tampered");
          }
          return fetch(url, opts);
        },
        uploader: () => { tamperUploads++; return { exitCode: 0, stdout: "", stderr: "" }; },
        aliasOrigin: site.origin, env: {},
      }),
      err => err.code === "STAGE_CHANGED"
    );
    assert.equal(tamperUploads, 0);
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("reports partial publication and readback mismatch with zero retries and redacts secrets", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: "default-src 'self'" };
  const site = await startMockSite(fx, stateRef);
  try {
    let uploads1 = 0;
    const partial = await runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-p1"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-p1")]), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)),
      uploader: () => {
        uploads1++;
        return {
          exitCode: 1,
          stdout: "Bearer superSecretTokenValue1234567890",
          stderr: "Cookie: tb_auth=123.abc\nACCESS_PASSWORD=\"mySecretPw\"\nghp_1234567890abcdef1234567890",
        };
      },
      aliasOrigin: site.origin,
      env: {},
    });
    assert.equal(partial.status, "POSSIBLE_PARTIAL_PUBLICATION");
    assert.equal(uploads1, 1);
    const saved = fs.readFileSync(partial.evidencePath, "utf8");
    assert.ok(!saved.includes("superSecretTokenValue"));
    assert.ok(!saved.includes("123.abc"));
    assert.ok(!saved.includes("mySecretPw"));
    assert.ok(!saved.includes("ghp_1234567890"));
    assert.ok(saved.includes("[REDACTED]"));

    // Readback mismatch (CSP stays stale) still calls uploader strictly once.
    let uploads2 = 0;
    let cf2 = makeCfState(fx.baseSha.slice(0, 7));
    const mismatch = await runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-p2"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-p2")]), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => cf2,
      uploader: () => {
        uploads2++;
        cf2 = {
          projects: cf2.projects,
          deployments: [
            { Id: "c1111111-649f-41bd-a6fc-e5afa9684f5b", Environment: "Preview", Branch: "dev", Source: fx.mergeSha.slice(0, 7), Deployment: "https://c1111111.twinbeach-sanctuary.pages.dev" },
            ...cf2.deployments,
          ],
        };
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
      aliasOrigin: site.origin,
      fixedOriginOverride: () => site.origin,
      env: {},
    });
    assert.equal(mismatch.status, "READBACK_MISMATCH");
    assert.equal(uploads2, 1);
    assert.equal(mismatch.cloudflareAfter.priorStillPresent, true);
    assert.equal(mismatch.cloudflareAfter.productionUnchanged, true);

    // Direct redaction sanity check.
    const clean = redactSensitive('Set-Cookie: tb_auth=999.deadbeef; HttpOnly\n"AUTH_COOKIE_SECRET": "topsecret123"');
    assert.ok(!clean.includes("deadbeef"));
    assert.ok(!clean.includes("topsecret123"));
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("fails closed on unavailable, ambiguous, divergent, unresolved, or missing prior preview history (including final recheck) and skips same-content", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: fx.appCsp };
  const site = await startMockSite(fx, stateRef);
  try {
    // Same-content ancestor skip (0 uploads, skipReason === same-content).
    let sameContentUploads = 0;
    const cfSame = makeCfState(fx.sameContentSha.slice(0, 7));
    cfSame.deployments[0].Deployment = site.origin;
    const sameRes = await runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-sc"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-sc")]), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => cfSame,
      uploader: () => { sameContentUploads++; return { exitCode: 0, stdout: "", stderr: "" }; },
      aliasOrigin: site.origin,
      env: {},
    });
    assert.equal(sameRes.status, "ALREADY_PUBLISHED");
    assert.equal(sameRes.skipReason, "same-content");
    assert.equal(sameContentUploads, 0);

    // Unavailable short SHA, divergent commit, empty source, missing dev deployment.
    const refusals = [
      ["missing local commit", makeCfState("deadbee"), undefined, "PRIOR_HISTORY_UNAVAILABLE"],
      ["divergent commit", makeCfState(fx.divergentSha.slice(0, 7)), undefined, "PRIOR_HISTORY_DIVERGENT"],
      ["empty source", makeCfState(""), undefined, "PRIOR_HISTORY_UNRESOLVED"],
      ["non-hex source", makeCfState("not-a-sha"), undefined, "PRIOR_HISTORY_UNRESOLVED"],
      ["no dev deployment", makeCfState("1111111", { deployments: [{ Id: "p1", Environment: "Production", Branch: "main", Source: "5363cd8", Deployment: "https://065ddbbd.twinbeach-sanctuary.pages.dev" }] }), undefined, "PRIOR_HISTORY_MISSING"],
      ["ambiguous short SHA", makeCfState(fx.baseSha.slice(0, 7)), () => ({ status: "ambiguous", fullPrior: null }), "PRIOR_HISTORY_AMBIGUOUS"],
    ];
    for (const [label, cfState, resolver, code] of refusals) {
      const deps = {
        ghApi: makeMockGh(fx),
        readCloudflare: () => cfState,
        aliasOrigin: site.origin,
        env: {},
      };
      if (resolver) deps.resolveCommitHistory = resolver;
      await assert.rejects(
        () => runPreviewDev(baseArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", `st-${code}-${label.replace(/\s+/g, "")}`), "--evidence-dir", path.join(fx.dir, ".staging", `ev-${code}-${label.replace(/\s+/g, "")}`)]), deps),
        err => err instanceof GuardError && err.code === code,
        label
      );
    }

    // Ambiguous history in final pre-write recheck blocks upload (0 uploads).
    let calls = 0;
    let recheckUploads = 0;
    await assert.rejects(
      () => runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-ramb"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-ramb")]), {
        ghApi: makeMockGh(fx),
        readCloudflare: () => makeCfState(fx.baseSha.slice(0, 7)),
        resolveCommitHistory: (repoRoot, c, t, prior) => {
          calls++;
          if (calls > 1) return { status: "ambiguous", fullPrior: null };
          return resolveCommitHistoryInRepo(repoRoot, c, t, prior);
        },
        uploader: () => { recheckUploads++; return { exitCode: 0, stdout: "", stderr: "" }; },
        aliasOrigin: site.origin,
        env: {},
      }),
      err => err instanceof GuardError && err.code === "PRIOR_HISTORY_AMBIGUOUS"
    );
    assert.equal(recheckUploads, 0);

    // Direct check: normal next-version short ID resolves unambiguously as ancestor.
    const hist = resolveCommitHistoryInRepo(fx.dir, fx.mergeSha, fx.mergeTree, fx.baseSha.slice(0, 7));
    assert.equal(hist.status, "ancestor");
    assert.equal(hist.fullPrior, fx.baseSha);
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("post-upload Cloudflare list failure or invalid list yields POSSIBLE_PARTIAL_PUBLICATION with recovery ref and zero retries", async () => {
  const fx = makeDeployFixture();
  const stateRef = { csp: "default-src 'self'" };
  const site = await startMockSite(fx, stateRef);
  try {
    // Post-upload readCloudflare throws after uploader returns exit 0.
    let cfCalls1 = 0;
    let uploads1 = 0;
    const res1 = await runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-pf1"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-pf1")]), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => {
        cfCalls1++;
        if (cfCalls1 >= 3) throw new Error("CF API timeout Bearer secretToken1234567890");
        return makeCfState(fx.baseSha.slice(0, 7));
      },
      uploader: () => { uploads1++; return { exitCode: 0, stdout: "uploaded", stderr: "" }; },
      aliasOrigin: site.origin,
      env: {},
    });
    assert.equal(res1.status, "POSSIBLE_PARTIAL_PUBLICATION");
    assert.equal(res1.uploadAttempts, 1);
    assert.equal(uploads1, 1);
    assert.equal(res1.cloudflareBefore.recoveryReference.Id, "acb6acc5-d1fe-4458-aacc-2c6fb0b94a07");
    assert.ok(res1.readbackError.includes("[REDACTED]"));
    assert.ok(!res1.readbackError.includes("secretToken1234567890"));
    const disk1 = JSON.parse(fs.readFileSync(res1.evidencePath, "utf8"));
    assert.equal(disk1.status, "POSSIBLE_PARTIAL_PUBLICATION");
    assert.equal(disk1.uploadAttempts, 1);
    assert.ok(!JSON.stringify(disk1).includes("secretToken1234567890"));

    // Post-upload readCloudflare returns malformed payload (deployments: null).
    let cfCalls2 = 0;
    let uploads2 = 0;
    const res2 = await runPreviewDev(publishArgs(fx, ["--stage-dir", path.join(fx.dir, ".staging", "st-pf2"), "--evidence-dir", path.join(fx.dir, ".staging", "ev-pf2")]), {
      ghApi: makeMockGh(fx),
      readCloudflare: () => {
        cfCalls2++;
        if (cfCalls2 >= 3) return { projects: [], deployments: null };
        return makeCfState(fx.baseSha.slice(0, 7));
      },
      uploader: () => { uploads2++; return { exitCode: 0, stdout: "uploaded", stderr: "" }; },
      aliasOrigin: site.origin,
      env: {},
    });
    assert.equal(res2.status, "POSSIBLE_PARTIAL_PUBLICATION");
    assert.equal(res2.uploadAttempts, 1);
    assert.equal(uploads2, 1);
  } finally {
    await site.close();
    fx.cleanup();
  }
});

test("resolvePinnedWrangler selects exact verified 4.177.0 deterministically and fails closed when missing or mismatched", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tb-wrangler-pin-"));
  const addPkg = (sub, version) => {
    const dir = path.join(root, sub, "node_modules", "wrangler");
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "wrangler", version }));
    fs.writeFileSync(path.join(dir, "bin", "wrangler.js"), "// stub");
    return path.join(dir, "bin", "wrangler.js");
  };
  try {
    assert.throws(() => resolvePinnedWrangler({ searchRoots: [root] }), err => err instanceof GuardError && err.code === "WRANGLER_NOT_FOUND");
    const bad = addPkg("zzz-newer", "4.999.0");
    assert.throws(() => resolvePinnedWrangler({ searchRoots: [root] }), err => err instanceof GuardError && err.code === "WRANGLER_VERSION_MISMATCH");
    const goodB = addPkg("bbb-pin", "4.177.0");
    const goodA = addPkg("aaa-pin", "4.177.0");
    // Even though zzz-newer is unverified and newer, pick deterministic pinned 4.177.0 (aaa-pin).
    const chosen = resolvePinnedWrangler({ searchRoots: [root] });
    assert.equal(chosen.version, "4.177.0");
    assert.equal(chosen.bin, goodA);
    assert.notEqual(chosen.bin, bad);
    assert.notEqual(chosen.bin, goodB);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
