import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import cp from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const POLICY = Object.freeze({
  repo: "CarrisHarter/twinbeach-3d-map",
  sourceBranch: "main",
  workflowName: "Twin Beach",
  workflowPath: ".github/workflows/map.yml",
  trustedCheckAppId: 15368,
  requiredChecks: Object.freeze(["Map build", "Map browser tests"]),
  cfProject: "twinbeach-sanctuary",
  wranglerVersion: "4.177.0",
  previewBranch: "dev",
  aliasOrigin: "https://dev.twinbeach-sanctuary.pages.dev",
  siteOrigin: "https://twinbeach-sanctuary.pages.dev",
  referrerPolicy: "strict-origin-when-cross-origin",
  forbiddenApprovalWords: new Set(["auto", "automatic", "merge", "merged", "default", "true", "yes", "ok", "none"]),
});

const SHA40_RE = /^[0-9a-f]{40}$/i;
const APP_RE = /^app\.([0-9a-f]{8})\.js$/i;
const DEM_RE = /^dem\.([0-9a-f]{8})\.bin$/i;
const OG_RE = /^og-image\.([0-9a-f]{8})\.jpg$/i;
const FIXED_FILES = new Set(["_headers", "_worker.js", "index.html", "favicon.svg"]);
const FORBIDDEN_PRIVACY_RE = /Rimba|Sea.?Gypsy|Junansa|Coconut Village|MYVilla|Sari Pacifica|research[/\\]private|locations\.json|Places\.csv|Footprints\.csv/i;
const FORBIDDEN_LOCAL_PATH_RE = /[A-Za-z]:\\Users\\|file:\/\//i;
const FORBIDDEN_SECRET_RE = /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{20,}|AKIA[0-9A-Z]{16}/;

const ALLOWED_VALUE_FLAGS = new Set([
  "--commit",
  "--tree",
  "--pr",
  "--run-id",
  "--repo-root",
  "--stage-dir",
  "--evidence-dir",
  "--lock-file",
  "--approval-ref",
  "--approve-commit",
  "--approve-tree",
  "--expected-prior-preview",
]);
const ALLOWED_BOOL_FLAGS = new Set([
  "--publish",
  "--confirm-dev-only",
  "--help",
  "-h",
]);

export function redactSensitive(value) {
  let s = typeof value === "string" ? value : JSON.stringify(value ?? "");
  s = s.replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]");
  s = s.replace(/((?:set-)?cookie\s*[:=]\s*)[^\r\n]+/gi, "$1[REDACTED]");
  s = s.replace(/((?:access_password|auth_cookie_secret|password|api[_-]?key|cloudflare_api_token|wrangler_api_token|gh_token|github_token|secret)["']?\s*[:=]\s*(?:\\?["'])?)[^\s"',;}\\\r\n]+/gi, "$1[REDACTED]");
  s = s.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g, "[REDACTED]");
  s = s.replace(/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, "[REDACTED]");
  s = s.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED]");
  s = s.replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]");
  s = s.replace(/\btb_auth=[^;\s"']+/gi, "tb_auth=[REDACTED]");
  return s;
}

export function redactValue(value) {
  if (typeof value === "string") return redactSensitive(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactValue(v);
    return out;
  }
  return value;
}

export class GuardError extends Error {
  constructor(code, message, details = null) {
    super(redactSensitive(message));
    this.name = "GuardError";
    this.code = code;
    this.details = details ? redactValue(details) : null;
  }
}

export function parseArgs(argv) {
  const opts = {
    publish: false,
    confirmDevOnly: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (ALLOWED_BOOL_FLAGS.has(arg)) {
      if (arg === "--publish") opts.publish = true;
      else if (arg === "--confirm-dev-only") opts.confirmDevOnly = true;
      else opts.help = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (!ALLOWED_VALUE_FLAGS.has(flag)) {
      throw new GuardError("INVALID_FLAG", `Disallowed or unknown flag: ${flag}`);
    }
    const val = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (val === undefined || val === "" || val.startsWith("--")) {
      throw new GuardError("MISSING_FLAG_VALUE", `Flag ${flag} requires a value`);
    }
    const key = flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    opts[key] = val;
  }
  if (opts.help) return opts;
  if (!SHA40_RE.test(opts.commit || "")) {
    throw new GuardError("INVALID_COMMIT", "--commit must be a full 40-character hex SHA");
  }
  if (!SHA40_RE.test(opts.tree || "")) {
    throw new GuardError("INVALID_TREE", "--tree must be a full 40-character hex SHA");
  }
  if (!/^[1-9]\d*$/.test(opts.pr || "")) {
    throw new GuardError("INVALID_PR", "--pr must be a positive integer");
  }
  if (!/^[1-9]\d*$/.test(opts.runId || "")) {
    throw new GuardError("INVALID_RUN_ID", "--run-id must be a positive integer");
  }
  opts.commit = opts.commit.toLowerCase();
  opts.tree = opts.tree.toLowerCase();
  opts.pr = Number(opts.pr);
  opts.runId = Number(opts.runId);
  if (opts.approveCommit) opts.approveCommit = opts.approveCommit.toLowerCase();
  if (opts.approveTree) opts.approveTree = opts.approveTree.toLowerCase();
  if (opts.expectedPriorPreview && !/^[0-9a-f-]{8,64}$/i.test(opts.expectedPriorPreview)) {
    throw new GuardError("INVALID_PRIOR_ID", "--expected-prior-preview must be a deployment ID");
  }
  return opts;
}

export function validatePublishApproval(opts, env = process.env) {
  if (!opts.publish) return { mode: "dry-run" };
  if (env.GITHUB_EVENT_NAME) {
    throw new GuardError("AUTO_EVENT_REFUSED", `Refusing --publish inside automated GitHub event "${env.GITHUB_EVENT_NAME}"`);
  }
  if (!opts.confirmDevOnly) {
    throw new GuardError("APPROVAL_REQUIRED", "--publish requires --confirm-dev-only");
  }
  const ref = (opts.approvalRef || "").trim();
  if (ref.length < 4 || POLICY.forbiddenApprovalWords.has(ref.toLowerCase())) {
    throw new GuardError("APPROVAL_REQUIRED", "--publish requires a specific non-generic --approval-ref (never inferred from a merge)");
  }
  if (opts.approveCommit !== opts.commit) {
    throw new GuardError("APPROVAL_MISMATCH", "--approve-commit must exactly match --commit");
  }
  if (opts.approveTree !== opts.tree) {
    throw new GuardError("APPROVAL_MISMATCH", "--approve-tree must exactly match --tree");
  }
  return { mode: "publish", approvalRef: ref };
}

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function sha256B64(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("base64");
}

function gitBlobSha1(bytes) {
  return crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function isInsideDir(candidate, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function validatePrivateDir(dirPath, repoRoot, label) {
  const resolved = path.resolve(dirPath);
  const rootResolved = path.resolve(repoRoot);
  const blocked = [
    path.join(rootResolved, "twinbeach-map", "deploy"),
    path.join(rootResolved, "twinbeach-map", "dist"),
    path.join(rootResolved, "twinbeach-map", "src"),
    path.join(rootResolved, "twinbeach-map", "scripts"),
    path.join(rootResolved, "twinbeach-map", "tests"),
    path.join(rootResolved, ".github"),
    path.join(rootResolved, ".agents"),
  ];
  for (const forbidden of blocked) {
    if (isInsideDir(resolved, forbidden) || isInsideDir(forbidden, resolved)) {
      throw new GuardError("UNSAFE_DIR", `${label} must be isolated outside tracked project directories`);
    }
  }
  if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) {
    throw new GuardError("UNSAFE_DIR", `${label} must not be a symlink`);
  }
  return resolved;
}

function acquireLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  let fd;
  try {
    fd = fs.openSync(lockPath, "wx");
  } catch (err) {
    if (err.code === "EEXIST") {
      throw new GuardError("LOCKED", `Another preview update appears to be running (lock exists: ${lockPath})`);
    }
    throw err;
  }
  const token = `${process.pid}:${Date.now()}:${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, startedAt: new Date().toISOString() }), "utf8");
  fs.closeSync(fd);
  return () => {
    try {
      const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      if (current.token === token) fs.unlinkSync(lockPath);
    } catch {
      // Never remove a lock we cannot confirm we own.
    }
  };
}

function verifyOriginMatchesRepo(repoRoot, gitExec) {
  const url = gitExec(repoRoot, ["remote", "get-url", "origin"]).trim();
  const normalized = url.replace(/\.git$/i, "");
  const ok =
    normalized === `https://github.com/${POLICY.repo}` ||
    normalized === `git@github.com:${POLICY.repo}`;
  if (!ok) {
    throw new GuardError("WRONG_REPO", `Local origin does not match ${POLICY.repo}`);
  }
}

export function verifyGitHubTrust({ opts, ghApi }) {
  const repo = ghApi(`repos/${POLICY.repo}`);
  if (repo?.full_name !== POLICY.repo) {
    throw new GuardError("WRONG_REPO", `Unexpected repository: ${repo?.full_name}`);
  }
  if (repo?.private !== true) {
    throw new GuardError("REPO_NOT_PRIVATE", `Repository ${POLICY.repo} must be private`);
  }
  if (repo?.default_branch !== POLICY.sourceBranch) {
    throw new GuardError("WRONG_DEFAULT_BRANCH", `Expected default branch ${POLICY.sourceBranch}, got ${repo?.default_branch}`);
  }

  const branch = ghApi(`repos/${POLICY.repo}/branches/${POLICY.sourceBranch}`);
  if (branch?.protected !== true) {
    throw new GuardError("MAIN_UNPROTECTED", `Branch ${POLICY.sourceBranch} is not protected`);
  }
  if (branch?.commit?.sha?.toLowerCase() !== opts.commit) {
    throw new GuardError("MAIN_MOVED", `Protected ${POLICY.sourceBranch} is ${branch?.commit?.sha}, expected ${opts.commit}`);
  }
  if (branch?.commit?.commit?.tree?.sha?.toLowerCase() !== opts.tree) {
    throw new GuardError("TREE_MISMATCH", `Protected ${POLICY.sourceBranch} tree is ${branch?.commit?.commit?.tree?.sha}, expected ${opts.tree}`);
  }

  const reqChecks = ghApi(`repos/${POLICY.repo}/branches/${POLICY.sourceBranch}/protection/required_status_checks`);
  const configured = new Set((reqChecks?.checks || []).filter(c => c.app_id === POLICY.trustedCheckAppId).map(c => c.context));
  for (const name of POLICY.requiredChecks) {
    if (!configured.has(name)) {
      throw new GuardError("REQUIRED_CHECKS_WEAKENED", `Branch protection is missing trusted required check "${name}"`);
    }
  }

  const pr = ghApi(`repos/${POLICY.repo}/pulls/${opts.pr}`);
  if (pr?.draft === true) throw new GuardError("PR_DRAFT", `PR #${opts.pr} is a draft`);
  if (pr?.state !== "closed" || pr?.merged !== true) throw new GuardError("PR_NOT_MERGED", `PR #${opts.pr} is not merged`);
  if (pr?.base?.ref !== POLICY.sourceBranch || pr?.base?.repo?.full_name !== POLICY.repo) {
    throw new GuardError("PR_BAD_BASE", `PR #${opts.pr} base does not match ${POLICY.repo}:${POLICY.sourceBranch}`);
  }
  if (pr?.head?.repo?.full_name !== POLICY.repo) {
    throw new GuardError("PR_UNTRUSTED_FORK", `PR #${opts.pr} head repository is not ${POLICY.repo}`);
  }
  if (pr?.merge_commit_sha?.toLowerCase() !== opts.commit) {
    throw new GuardError("PR_COMMIT_MISMATCH", `PR #${opts.pr} merge commit ${pr?.merge_commit_sha} does not match ${opts.commit}`);
  }

  const headSha = pr?.head?.sha?.toLowerCase();
  if (!SHA40_RE.test(headSha || "")) throw new GuardError("PR_BAD_HEAD", `PR #${opts.pr} has invalid head SHA`);
  const parentShas = (branch?.commit?.parents || []).map(p => p.sha?.toLowerCase());
  if (!parentShas.includes(headSha)) {
    throw new GuardError("MERGE_PARENT_MISMATCH", `Merge commit ${opts.commit} does not include PR #${opts.pr} head ${headSha}`);
  }

  const headCommit = ghApi(`repos/${POLICY.repo}/commits/${headSha}`);
  if (headCommit?.commit?.tree?.sha?.toLowerCase() !== opts.tree) {
    throw new GuardError("TESTED_TREE_MISMATCH", `PR #${opts.pr} head tree does not match merged tree ${opts.tree}`);
  }

  const run = ghApi(`repos/${POLICY.repo}/actions/runs/${opts.runId}`);
  if (run?.repository?.full_name !== POLICY.repo || run?.head_repository?.full_name !== POLICY.repo) {
    throw new GuardError("UNTRUSTED_RUN_REPO", `Run ${opts.runId} did not originate from ${POLICY.repo}`);
  }
  if (run?.name !== POLICY.workflowName || run?.path !== POLICY.workflowPath) {
    throw new GuardError("UNTRUSTED_WORKFLOW", `Run ${opts.runId} workflow ${run?.name} (${run?.path}) does not match ${POLICY.workflowName}`);
  }
  if (run?.event !== "pull_request") {
    throw new GuardError("UNTRUSTED_RUN_EVENT", `Run ${opts.runId} event ${run?.event} must be pull_request`);
  }
  if (run?.head_sha?.toLowerCase() !== headSha) {
    throw new GuardError("RUN_SHA_MISMATCH", `Run ${opts.runId} head_sha ${run?.head_sha} does not match PR head ${headSha}`);
  }
  if (run?.status !== "completed" || run?.conclusion !== "success") {
    throw new GuardError("RUN_NOT_SUCCESS", `Run ${opts.runId} is ${run?.status}/${run?.conclusion}, expected completed/success`);
  }

  const jobsPayload = ghApi(`repos/${POLICY.repo}/actions/runs/${opts.runId}/jobs`);
  const jobs = jobsPayload?.jobs || [];
  for (const job of jobs) {
    if (job.status !== "completed" || job.conclusion !== "success") {
      throw new GuardError("JOB_NOT_SUCCESS", `Run ${opts.runId} job "${job.name}" is ${job.status}/${job.conclusion}`);
    }
    if (job.head_sha?.toLowerCase() !== headSha) {
      throw new GuardError("JOB_SHA_MISMATCH", `Run ${opts.runId} job "${job.name}" head_sha does not match ${headSha}`);
    }
  }
  for (const req of POLICY.requiredChecks) {
    if (!jobs.some(j => j.name === req && j.status === "completed" && j.conclusion === "success")) {
      throw new GuardError("MISSING_REQUIRED_JOB", `Run ${opts.runId} is missing successful job "${req}"`);
    }
  }

  const checkRunsPayload = ghApi(`repos/${POLICY.repo}/commits/${headSha}/check-runs`);
  const checkRuns = checkRunsPayload?.check_runs || [];
  for (const req of POLICY.requiredChecks) {
    const trusted = checkRuns.some(
      c => c.name === req && c.app?.id === POLICY.trustedCheckAppId && c.status === "completed" && c.conclusion === "success"
    );
    if (!trusted) {
      throw new GuardError("UNTRUSTED_CHECK_RUN", `Check "${req}" lacks a successful GitHub Actions check-run on ${headSha}`);
    }
  }

  const ghDeployContents = ghApi(`repos/${POLICY.repo}/contents/twinbeach-map/deploy?ref=${opts.commit}`);
  if (!Array.isArray(ghDeployContents) || ghDeployContents.length !== 7) {
    throw new GuardError("BAD_REMOTE_DEPLOY_TREE", `Expected exactly 7 entries in twinbeach-map/deploy on ${opts.commit}`);
  }

  return {
    repo: repo.full_name,
    mainSha: branch.commit.sha.toLowerCase(),
    treeSha: opts.tree,
    prNumber: opts.pr,
    prHeadSha: headSha,
    runId: opts.runId,
    runAttempt: run.run_attempt,
    ghDeployContents: ghDeployContents.map(e => ({ name: e.name, sha: e.sha.toLowerCase(), size: e.size, type: e.type })),
  };
}

export function classifyCloudflareState({ projects, deployments, commit, treeSha, expectedPriorPreview, resolveCommitHistory }) {
  const project = (projects || []).find(p => p["Project Name"] === POLICY.cfProject);
  if (!project) {
    throw new GuardError("CF_PROJECT_MISSING", `Cloudflare Pages project "${POLICY.cfProject}" not found`);
  }
  if (project["Git Provider"] !== "No") {
    throw new GuardError("CF_GIT_CONNECTED", `Refusing because "${POLICY.cfProject}" has Git Provider="${project["Git Provider"]}" (must be "No")`);
  }
  if (!Array.isArray(deployments) || deployments.length === 0) {
    throw new GuardError("CF_EMPTY_DEPLOYMENTS", "No Cloudflare deployments found");
  }
  const devDeployments = deployments.filter(d => d.Branch === POLICY.previewBranch);
  for (const d of devDeployments) {
    if (d.Environment !== "Preview") {
      throw new GuardError("UNSAFE_TARGET_BRANCH", `Branch "${POLICY.previewBranch}" has Environment="${d.Environment}"; refusing to touch production`);
    }
  }
  const prodDeployments = deployments.filter(d => d.Environment === "Production");
  if (prodDeployments.length === 0 || !prodDeployments.some(d => d.Branch === POLICY.sourceBranch)) {
    throw new GuardError("PROD_BASELINE_MISSING", `Expected Production deployments on branch "${POLICY.sourceBranch}"`);
  }

  const priorPreview = devDeployments[0] || null;
  if (!priorPreview) {
    throw new GuardError("PRIOR_HISTORY_MISSING", `No prior Preview deployment found on branch "${POLICY.previewBranch}"; refusing without verified prior history`);
  }
  if (expectedPriorPreview && priorPreview.Id !== expectedPriorPreview) {
    throw new GuardError("PRIOR_PREVIEW_CHANGED", `Latest preview is ${priorPreview.Id}, expected ${expectedPriorPreview}`);
  }

  const priorSource = (priorPreview.Source || "").toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(priorSource)) {
    throw new GuardError("PRIOR_HISTORY_UNRESOLVED", `Prior preview source "${priorPreview.Source || ""}" is missing or not a valid commit ID`);
  }
  if (typeof resolveCommitHistory !== "function") {
    throw new GuardError("PRIOR_HISTORY_UNAVAILABLE", "Prior preview history checker is unavailable; refusing fail-closed");
  }

  const history = resolveCommitHistory(commit, treeSha, priorSource);
  const status = history?.status;
  if (status === "unavailable-locally") {
    throw new GuardError("PRIOR_HISTORY_UNAVAILABLE", `Prior preview commit ${priorSource} is missing locally; fetch it read-only before running`);
  }
  if (status === "ambiguous") {
    throw new GuardError("PRIOR_HISTORY_AMBIGUOUS", `Prior preview short commit ${priorSource} matches multiple commits locally; refusing fail-closed`);
  }
  if (status === "superseded") {
    throw new GuardError("SUPERSEDED_VERSION", `Existing preview source ${priorSource} (${history.fullPrior}) is newer than target ${commit.slice(0, 7)}`);
  }
  if (status === "divergent") {
    throw new GuardError("PRIOR_HISTORY_DIVERGENT", `Existing preview source ${priorSource} (${history.fullPrior}) diverges from target ${commit.slice(0, 7)}; refusing fail-closed`);
  }
  if (status !== "same-commit" && status !== "same-content" && status !== "ancestor") {
    throw new GuardError("PRIOR_HISTORY_ERROR", `Could not verify prior preview history for ${priorSource} (status=${String(status)})`);
  }
  if (!SHA40_RE.test(history.fullPrior || "")) {
    throw new GuardError("PRIOR_HISTORY_UNRESOLVED", `Prior preview source ${priorSource} did not resolve to a full 40-hex commit SHA`);
  }

  const alreadyPublished = status === "same-commit" || status === "same-content";
  const skipReason = alreadyPublished ? status : null;

  return {
    projectName: project["Project Name"],
    gitProvider: project["Git Provider"],
    totalDeployments: deployments.length,
    alreadyPublished,
    skipReason,
    priorPreview,
    priorResolvedCommit: history.fullPrior.toLowerCase(),
    priorAncestryCheck: status,
    latestProduction: prodDeployments[0],
    productionSnapshot: prodDeployments.map(d => ({ Id: d.Id, Branch: d.Branch, Source: d.Source, Deployment: d.Deployment })),
    allIds: deployments.map(d => d.Id),
  };
}

export async function stageAndVerifyPackage({ repoRoot, treeSha, ghDeployContents, stageDir, gitExec, gitExecBytes }) {
  const resolvedStage = validatePrivateDir(stageDir, repoRoot, "--stage-dir");
  if (fs.existsSync(resolvedStage) && fs.readdirSync(resolvedStage).length > 0) {
    throw new GuardError("STAGE_NOT_EMPTY", `Stage directory is not empty: ${resolvedStage}`);
  }
  fs.mkdirSync(resolvedStage, { recursive: true });

  const treeOut = gitExec(repoRoot, ["ls-tree", "-z", "-l", treeSha, "twinbeach-map/deploy/"]);
  const rawEntries = treeOut.split("\0").filter(Boolean);
  if (rawEntries.length !== 7) {
    throw new GuardError("BAD_DEPLOY_TREE", `Expected strictly 7 entries in twinbeach-map/deploy/, got ${rawEntries.length}`);
  }

  const parsed = rawEntries.map(line => {
    const match = line.match(/^(\d+)\s+(\w+)\s+([0-9a-f]{40})\s+(\d+|-)\t(.+)$/i);
    if (!match) throw new GuardError("BAD_TREE_ENTRY", `Malformed ls-tree line: ${line}`);
    const [, mode, type, sha, sizeStr, fullPath] = match;
    if (mode !== "100644" || type !== "blob") {
      throw new GuardError("UNSAFE_TREE_ENTRY", `Disallowed mode/type ${mode}/${type} on ${fullPath}`);
    }
    const name = fullPath.replace(/^twinbeach-map\/deploy\//, "");
    if (name.includes("/") || name.includes("\\")) {
      throw new GuardError("UNSAFE_TREE_ENTRY", `Unexpected nested path in deploy/: ${name}`);
    }
    return { name, sha: sha.toLowerCase(), size: Number(sizeStr) };
  });

  const apps = parsed.filter(e => APP_RE.test(e.name));
  const dems = parsed.filter(e => DEM_RE.test(e.name));
  const ogs = parsed.filter(e => OG_RE.test(e.name));
  const extras = parsed.filter(e => !FIXED_FILES.has(e.name) && !APP_RE.test(e.name) && !DEM_RE.test(e.name) && !OG_RE.test(e.name));
  if (apps.length !== 1 || dems.length !== 1 || ogs.length !== 1 || extras.length !== 0) {
    throw new GuardError("UNEXPECTED_DEPLOY_FILES", `Deploy tree failed strict allowlist (apps=${apps.length}, dems=${dems.length}, ogs=${ogs.length}, extras=${extras.map(e => e.name).join(",")})`);
  }

  const remoteByName = new Map(ghDeployContents.map(e => [e.name, e]));
  if (remoteByName.size !== parsed.length) {
    throw new GuardError("REMOTE_TREE_MISMATCH", "GitHub deploy entry count does not match local Git tree");
  }
  for (const e of parsed) {
    const r = remoteByName.get(e.name);
    if (!r || r.type !== "file" || r.sha !== e.sha || r.size !== e.size) {
      throw new GuardError("REMOTE_TREE_MISMATCH", `GitHub deploy blob mismatch on ${e.name}`);
    }
  }

  const extMap = new Map([
    ["index.html", "html"],
    ["favicon.svg", "svg"],
    [apps[0].name, "js"],
    [dems[0].name, "bin"],
    [ogs[0].name, "jpg"],
  ]);

  const files = [];
  for (const e of parsed.sort((a, b) => a.name.localeCompare(b.name))) {
    const bytes = gitExecBytes(repoRoot, ["cat-file", "blob", e.sha]);
    if (bytes.length !== e.size || gitBlobSha1(bytes) !== e.sha) {
      throw new GuardError("BLOB_CORRUPT", `Git blob verification failed for ${e.name}`);
    }
    const dest = path.join(resolvedStage, e.name);
    fs.writeFileSync(dest, bytes, { flag: "wx" });
    const stat = fs.lstatSync(dest);
    if (!stat.isFile() || stat.nlink !== 1) {
      throw new GuardError("UNSAFE_STAGED_FILE", `Staged file is not a regular single-link file: ${e.name}`);
    }
    const readBack = fs.readFileSync(dest);
    if (!readBack.equals(bytes)) {
      throw new GuardError("STAGE_READBACK_MISMATCH", `Staged file readback failed for ${e.name}`);
    }
    const ext = extMap.get(e.name) || null;
    files.push({
      name: e.name,
      size: readBack.length,
      gitSha: e.sha,
      sha256: sha256Hex(readBack),
      sha256b64: sha256B64(readBack),
      metaHash: ext ? sha256Hex(Buffer.from(readBack.toString("base64") + ext)).slice(0, 32) : null,
      b64Len: ext ? readBack.toString("base64").length : null,
    });
  }

  const appFile = files.find(f => f.name === apps[0].name);
  const demFile = files.find(f => f.name === dems[0].name);
  const ogFile = files.find(f => f.name === ogs[0].name);
  const favFile = files.find(f => f.name === "favicon.svg");

  if (!appFile.sha256.startsWith(appFile.name.match(APP_RE)[1].toLowerCase())) {
    throw new GuardError("FINGERPRINT_MISMATCH", `App fingerprint mismatch on ${appFile.name}`);
  }
  if (!demFile.sha256.startsWith(demFile.name.match(DEM_RE)[1].toLowerCase())) {
    throw new GuardError("FINGERPRINT_MISMATCH", `DEM fingerprint mismatch on ${demFile.name}`);
  }
  if (!ogFile.sha256.startsWith(ogFile.name.match(OG_RE)[1].toLowerCase())) {
    throw new GuardError("FINGERPRINT_MISMATCH", `OG image fingerprint mismatch on ${ogFile.name}`);
  }

  const html = fs.readFileSync(path.join(resolvedStage, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (scripts.length !== 1) {
    throw new GuardError("LOADER_INVALID", `Expected strictly 1 inline loader script, got ${scripts.length}`);
  }
  const loaderText = scripts[0][1];
  const loaderDigest = sha256B64(Buffer.from(loaderText, "utf8"));
  for (const needle of [`./${appFile.name}`, appFile.sha256b64, String(appFile.size), `./${demFile.name}`, String(demFile.size)]) {
    if (!loaderText.includes(needle)) {
      throw new GuardError("LOADER_PIN_MISSING", `Inline loader missing required pin: ${needle}`);
    }
  }

  const headersText = fs.readFileSync(path.join(resolvedStage, "_headers"), "utf8");
  const workerText = fs.readFileSync(path.join(resolvedStage, "_worker.js"), "utf8");
  for (const [label, src] of [["_headers", headersText], ["_worker.js", workerText]]) {
    if (!src.includes(`'sha256-${loaderDigest}'`) || !src.includes(`'sha256-${appFile.sha256b64}'`)) {
      throw new GuardError("CSP_DIGEST_MISSING", `${label} CSP is missing loader or app digest`);
    }
  }
  if (/__SITE_ORIGIN__|__OG_IMAGE_PATH__|__APP_CSP__|__REFERRER_POLICY__/.test(workerText)) {
    throw new GuardError("WORKER_PLACEHOLDER", "Unreplaced template placeholder in _worker.js");
  }
  const appCspMatch = workerText.match(/const APP_CSP = "([^"]+)";/);
  if (!appCspMatch) {
    throw new GuardError("CSP_PARSE_FAILED", "Could not parse APP_CSP from _worker.js");
  }
  const appCsp = appCspMatch[1];

  const workerTemplate = gitExec(repoRoot, ["cat-file", "blob", `${treeSha}:twinbeach-map/scripts/auth-worker.js`]);
  const expectedWorker = workerTemplate
    .replaceAll("__SITE_ORIGIN__", POLICY.siteOrigin)
    .replaceAll("__OG_IMAGE_PATH__", `/${ogFile.name}`)
    .replaceAll("__APP_CSP__", appCsp)
    .replaceAll("__REFERRER_POLICY__", POLICY.referrerPolicy);
  if (workerText !== expectedWorker) {
    throw new GuardError("WORKER_TEMPLATE_MISMATCH", "_worker.js does not match rendered scripts/auth-worker.js from the same tree");
  }

  const requiredHeaderChecks = [
    ["X-Content-Type-Options: nosniff", headersText.includes("X-Content-Type-Options: nosniff")],
    [`Referrer-Policy: ${POLICY.referrerPolicy}`, headersText.includes(`Referrer-Policy: ${POLICY.referrerPolicy}`)],
    ["APP_CSP", headersText.includes(`Content-Security-Policy: ${appCsp}`)],
    ["html no-store", /\/index\.html\r?\n  Cache-Control: private, no-cache, no-store/.test(headersText)],
    ["js private immutable", /\/\*\.js\r?\n  Cache-Control: private, max-age=31536000, immutable/.test(headersText)],
    ["bin private immutable", /\/\*\.bin\r?\n  Cache-Control: private, max-age=31536000, immutable/.test(headersText)],
  ];
  for (const [label, ok] of requiredHeaderChecks) {
    if (!ok) throw new GuardError("HEADERS_POLICY_INVALID", `_headers failed check: ${label}`);
  }

  // Privacy, secret, local-path, and stale-bundle scan.
  for (const name of ["_headers", "_worker.js", appFile.name, "favicon.svg", "index.html"]) {
    const text = fs.readFileSync(path.join(resolvedStage, name), "utf8");
    if (FORBIDDEN_PRIVACY_RE.test(text)) {
      throw new GuardError("PRIVACY_LEAK", `Disallowed private label or source reference found in ${name}`);
    }
    if (FORBIDDEN_LOCAL_PATH_RE.test(text)) {
      throw new GuardError("LOCAL_PATH_LEAK", `Local filesystem path found in ${name}`);
    }
    if (FORBIDDEN_SECRET_RE.test(text)) {
      throw new GuardError("SECRET_LEAK", `Secret-like pattern found in ${name}`);
    }
    const appRefs = [...text.matchAll(/app\.([0-9a-f]{8})\.js/gi)].map(m => m[0].toLowerCase());
    for (const ref of appRefs) {
      if (ref !== appFile.name.toLowerCase()) {
        throw new GuardError("STALE_APP_REF", `Stale bundle reference ${ref} found in ${name}`);
      }
    }
  }

  // In-memory access gate check using strictly local fixture values.
  const worker = (await import(`${pathToFileURL(path.join(resolvedStage, "_worker.js")).href}?v=${Date.now()}`)).default;
  const fixtureEnv = {
    ACCESS_PASSWORD: "local-fixture-password-only",
    AUTH_COOKIE_SECRET: "local-fixture-cookie-secret-only",
    ASSETS: { fetch: () => new Response("private-fixture-ok") },
  };
  const s503 = (await worker.fetch(new Request(`${POLICY.aliasOrigin}/`), {})).status;
  if (s503 !== 503) throw new GuardError("GATE_FAIL_OPEN", `Worker did not fail closed (expected 503, got ${s503})`);
  const loginRes = await worker.fetch(new Request(`${POLICY.aliasOrigin}/`), fixtureEnv);
  const loginHtml = await loginRes.text();
  if (loginRes.status !== 200 || !/type="password"/.test(loginHtml) || !/no-store/.test(loginRes.headers.get("cache-control") || "") || !/noindex/.test(loginRes.headers.get("x-robots-tag") || "")) {
    throw new GuardError("GATE_LOGIN_INVALID", "Worker login page failed security header or password form check");
  }
  if (loginHtml.includes(appFile.name) || loginHtml.includes(demFile.name)) {
    throw new GuardError("GATE_LOGIN_LEAK", "Worker login page leaked app or DEM filename");
  }
  for (const protectedPath of [`/${appFile.name}`, `/${demFile.name}`]) {
    const r = await worker.fetch(new Request(`${POLICY.aliasOrigin}${protectedPath}`), fixtureEnv);
    if (r.status !== 401) throw new GuardError("GATE_ASSET_EXPOSED", `Worker allowed unauthenticated ${protectedPath} (status ${r.status})`);
  }
  if ((await worker.fetch(new Request(`${POLICY.aliasOrigin}/__auth/login`), fixtureEnv)).status !== 405) {
    throw new GuardError("GATE_METHOD_INVALID", "GET /__auth/login must return 405");
  }
  const crossRes = await worker.fetch(new Request(`${POLICY.aliasOrigin}/__auth/login`, {
    method: "POST",
    headers: { Origin: "https://evil.example" },
    body: new URLSearchParams({ password: fixtureEnv.ACCESS_PASSWORD }),
  }), fixtureEnv);
  if (crossRes.status !== 403) throw new GuardError("GATE_CSRF_INVALID", "Cross-origin login POST must return 403");
  const badRes = await worker.fetch(new Request(`${POLICY.aliasOrigin}/__auth/login`, {
    method: "POST",
    body: new URLSearchParams({ password: "wrong-password" }),
  }), fixtureEnv);
  if (badRes.status !== 401) throw new GuardError("GATE_BAD_PW_INVALID", "Incorrect password login must return 401");
  const okRes = await worker.fetch(new Request(`${POLICY.aliasOrigin}/__auth/login`, {
    method: "POST",
    body: new URLSearchParams({ password: fixtureEnv.ACCESS_PASSWORD }),
  }), fixtureEnv);
  const setCookie = okRes.headers.get("set-cookie") || "";
  if (okRes.status !== 303 || !/HttpOnly/.test(setCookie) || !/Secure/.test(setCookie) || !/SameSite=Lax/.test(setCookie)) {
    throw new GuardError("GATE_COOKIE_INVALID", "Login cookie must be 303 with HttpOnly; Secure; SameSite=Lax");
  }
  const cookie = setCookie.split(";")[0];
  const authed = await worker.fetch(new Request(`${POLICY.aliasOrigin}/`, { headers: { cookie } }), fixtureEnv);
  if ((await authed.text()) !== "private-fixture-ok" || authed.headers.get("vary") !== "Cookie") {
    throw new GuardError("GATE_AUTH_SERVE_INVALID", "Authenticated fixture request failed");
  }
  const logout = await worker.fetch(new Request(`${POLICY.aliasOrigin}/__auth/logout`), fixtureEnv);
  if (logout.status !== 303) throw new GuardError("GATE_LOGOUT_INVALID", "Logout must return 303");

  return {
    stageDir: resolvedStage,
    entries: files.map(f => f.name),
    totalBytes: files.reduce((sum, f) => sum + f.size, 0),
    appFile: appFile.name,
    appSha256: appFile.sha256,
    demFile: demFile.name,
    demSha256: demFile.sha256,
    ogFile: ogFile.name,
    ogSha256: ogFile.sha256,
    faviconSha256: favFile.sha256,
    loaderDigest,
    appCsp,
    files,
  };
}

export function verifyStagedUnchanged(pkg) {
  const entries = fs.readdirSync(pkg.stageDir).sort();
  if (JSON.stringify(entries) !== JSON.stringify([...pkg.entries].sort())) {
    throw new GuardError("STAGE_CHANGED", "Staged directory file list changed before upload");
  }
  for (const f of pkg.files) {
    const dest = path.join(pkg.stageDir, f.name);
    const stat = fs.lstatSync(dest);
    if (!stat.isFile() || stat.nlink !== 1) {
      throw new GuardError("STAGE_CHANGED", `Staged file replaced or linked: ${f.name}`);
    }
    const bytes = fs.readFileSync(dest);
    if (bytes.length !== f.size || sha256Hex(bytes) !== f.sha256) {
      throw new GuardError("STAGE_CHANGED", `Staged file bytes changed before upload: ${f.name}`);
    }
  }
}

export async function verifySignedOutEndpoint({ origin, pkg, fetchFn, expectNewCsp }) {
  const checks = [];
  const checkOne = async (pathname, expectKind) => {
    const res = await fetchFn(`${origin}${pathname}`, { redirect: "manual" });
    const buf = Buffer.from(await res.arrayBuffer());
    const cc = res.headers.get("cache-control") || "";
    const robots = res.headers.get("x-robots-tag") || "";
    const csp = res.headers.get("content-security-policy") || "";
    const row = { path: pathname, status: res.status, bytes: buf.length, cacheControl: cc, robots };

    if (expectKind === "login") {
      const txt = buf.toString("utf8");
      if (res.status !== 200 || !/type="password"/.test(txt)) {
        throw new GuardError("TARGET_UNPROTECTED", `${origin}${pathname} did not return password login page (status ${res.status})`);
      }
      if (!/no-store/.test(cc) || !/noindex/.test(robots)) {
        throw new GuardError("TARGET_HEADERS_WEAK", `${origin}${pathname} missing no-store or noindex`);
      }
      if (txt.includes(pkg.appFile) || txt.includes(pkg.demFile)) {
        throw new GuardError("TARGET_LEAK", `${origin}${pathname} leaked protected asset name while signed out`);
      }
    } else if (expectKind === "deny") {
      if (res.status !== 401) {
        throw new GuardError("TARGET_ASSET_EXPOSED", `${origin}${pathname} returned ${res.status} while signed out (expected 401)`);
      }
    } else if (expectKind === "method") {
      if (res.status !== 405) {
        throw new GuardError("TARGET_METHOD_INVALID", `${origin}${pathname} returned ${res.status} (expected 405)`);
      }
    } else if (expectKind === "fav" || expectKind === "og") {
      if (res.status !== 200) {
        throw new GuardError("PUBLIC_ASSET_MISSING", `${origin}${pathname} returned ${res.status}`);
      }
      const expectedSha = expectKind === "fav" ? pkg.faviconSha256 : pkg.ogSha256;
      const actualSha = sha256Hex(buf);
      row.sha256Match = actualSha === expectedSha;
      row.cspMatchesNew = csp === pkg.appCsp;
      if (expectNewCsp && (!row.sha256Match || !row.cspMatchesNew)) {
        throw new GuardError("READBACK_IDENTITY_MISMATCH", `${origin}${pathname} failed byte SHA-256 or CSP identity match`);
      }
    }
    checks.push(row);
  };

  await checkOne("/", "login");
  await checkOne("/index.html", "login");
  await checkOne(`/${pkg.appFile}`, "deny");
  await checkOne(`/${pkg.demFile}`, "deny");
  await checkOne("/__auth/login", "method");
  if (expectNewCsp) {
    await checkOne("/favicon.svg", "fav");
    await checkOne(`/${pkg.ogFile}`, "og");
  }
  return { origin, checks };
}

export function resolvePinnedWrangler({ searchRoots = null, expectedVersion = POLICY.wranglerVersion } = {}) {
  const roots = searchRoots ?? [];
  if (!searchRoots) {
    if (process.env.LOCALAPPDATA) roots.push(path.join(process.env.LOCALAPPDATA, "npm-cache", "_npx"));
    if (process.env.HOME) roots.push(path.join(process.env.HOME, ".npm", "_npx"));
  }
  const candidates = [];
  for (const npxRoot of roots) {
    if (!fs.existsSync(npxRoot)) continue;
    for (const entry of fs.readdirSync(npxRoot)) {
      const pkgDir = path.join(npxRoot, entry, "node_modules", "wrangler");
      const pkgPath = path.join(pkgDir, "package.json");
      const bin = path.join(pkgDir, "bin", "wrangler.js");
      if (!fs.existsSync(pkgPath) || !fs.existsSync(bin)) continue;
      let pkg;
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      } catch {
        continue;
      }
      if (pkg?.name === "wrangler" && typeof pkg?.version === "string") {
        candidates.push({ bin, version: pkg.version });
      }
    }
  }
  if (candidates.length === 0) {
    throw new GuardError("WRANGLER_NOT_FOUND", `No existing cached Wrangler ${expectedVersion} found; refusing to install packages`);
  }
  const exact = candidates
    .filter(c => c.version === expectedVersion)
    .sort((a, b) => a.bin.localeCompare(b.bin));
  if (exact.length === 0) {
    const seen = [...new Set(candidates.map(c => c.version))].sort().join(", ");
    throw new GuardError("WRANGLER_VERSION_MISMATCH", `Required verified Wrangler ${expectedVersion} not found (found: ${seen}); refusing to select an unverified version or install packages`);
  }
  return exact[0];
}

export function resolveCommitHistoryInRepo(repoRoot, targetCommit, targetTree, priorSource) {
  const disambig = cp.spawnSync("git", ["-C", repoRoot, "rev-parse", `--disambiguate=${priorSource}`], { encoding: "utf8" });
  if (disambig.status !== 0) return { status: "error", fullPrior: null };
  const matches = [];
  for (const raw of disambig.stdout.split(/\r?\n/)) {
    const sha = raw.trim().toLowerCase();
    if (!SHA40_RE.test(sha)) continue;
    const typeRes = cp.spawnSync("git", ["-C", repoRoot, "cat-file", "-t", sha], { encoding: "utf8" });
    if (typeRes.status === 0 && typeRes.stdout.trim() === "commit") {
      matches.push(sha);
    }
  }
  if (matches.length === 0) return { status: "unavailable-locally", fullPrior: null };
  if (matches.length > 1) return { status: "ambiguous", fullPrior: null };
  const fullPrior = matches[0];
  if (fullPrior === targetCommit.toLowerCase()) return { status: "same-commit", fullPrior };

  const targetIsAnc = cp.spawnSync("git", ["-C", repoRoot, "merge-base", "--is-ancestor", targetCommit, fullPrior]);
  if (targetIsAnc.status === 0) return { status: "superseded", fullPrior };
  if (targetIsAnc.status !== 1) return { status: "error", fullPrior };

  const priorIsAnc = cp.spawnSync("git", ["-C", repoRoot, "merge-base", "--is-ancestor", fullPrior, targetCommit]);
  if (priorIsAnc.status === 1) return { status: "divergent", fullPrior };
  if (priorIsAnc.status !== 0) return { status: "error", fullPrior };

  const priorDeployTree = cp.spawnSync("git", ["-C", repoRoot, "rev-parse", `${fullPrior}:twinbeach-map/deploy`], { encoding: "utf8" });
  const targetDeployTree = cp.spawnSync("git", ["-C", repoRoot, "rev-parse", `${targetTree}:twinbeach-map/deploy`], { encoding: "utf8" });
  if (priorDeployTree.status === 0 && targetDeployTree.status === 0 && priorDeployTree.stdout.trim() === targetDeployTree.stdout.trim()) {
    return { status: "same-content", fullPrior };
  }
  return { status: "ancestor", fullPrior };
}

function defaultDeps() {
  const gitExec = (cwd, args) => {
    const res = cp.spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
    if (res.status !== 0) throw new GuardError("GIT_FAILED", `git ${args[0]} failed: ${res.stderr || res.stdout}`);
    return res.stdout;
  };
  const gitExecBytes = (cwd, args) => {
    const res = cp.spawnSync("git", ["-C", cwd, ...args], { maxBuffer: 50 * 1024 * 1024 });
    if (res.status !== 0) throw new GuardError("GIT_FAILED", `git ${args[0]} failed`);
    return res.stdout;
  };
  const ghApi = endpoint => {
    const res = cp.spawnSync("gh", ["api", endpoint], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
    if (res.status !== 0) throw new GuardError("GH_API_FAILED", `gh api ${endpoint} failed: ${res.stderr || res.stdout}`);
    return JSON.parse(res.stdout);
  };
  const wranglerJson = (args, cwd) => {
    const { bin } = resolvePinnedWrangler();
    if (cwd) fs.mkdirSync(cwd, { recursive: true });
    const env = { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" };
    const res = cp.spawnSync(process.execPath, [bin, ...args], { cwd: cwd || os.tmpdir(), encoding: "utf8", env, maxBuffer: 20 * 1024 * 1024 });
    if (res.status !== 0) throw new GuardError("WRANGLER_FAILED", `wrangler ${args.slice(0, 3).join(" ")} failed: ${res.stderr || res.stdout}`);
    return JSON.parse(res.stdout.replace(/^\uFEFF/, ""));
  };
  const readCloudflare = (cwd) => ({
    projects: wranglerJson(["pages", "project", "list", "--json"], cwd),
    deployments: wranglerJson(["pages", "deployment", "list", "--project-name", POLICY.cfProject, "--json"], cwd),
  });
  const uploader = ({ stageDir, commit, evidenceDir }) => {
    const { bin } = resolvePinnedWrangler();
    const env = { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false", CI: "true" };
    const args = [
      bin, "pages", "deploy", stageDir,
      "--project-name", POLICY.cfProject,
      "--branch", POLICY.previewBranch,
      "--commit-hash", commit,
      "--commit-message", `Approved protected dev preview (${commit.slice(0, 7)})`,
      "--commit-dirty=false",
    ];
    const res = cp.spawnSync(process.execPath, args, { cwd: evidenceDir, env, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
    return {
      exitCode: res.status ?? 1,
      stdout: redactSensitive(res.stdout),
      stderr: redactSensitive(res.stderr),
    };
  };
  return {
    gitExec,
    gitExecBytes,
    ghApi,
    readCloudflare,
    uploader,
    fetchFn: (...args) => fetch(...args),
    resolveCommitHistory: resolveCommitHistoryInRepo,
    env: process.env,
    aliasOrigin: POLICY.aliasOrigin,
  };
}

function finalizeReceipt(receipt, evidenceDir) {
  receipt.finishedAt = new Date().toISOString();
  try {
    receipt.evidencePath = writeEvidence(evidenceDir, receipt);
  } catch (err) {
    receipt.evidenceWriteError = redactSensitive(err.message || String(err));
  }
  return receipt;
}

function writeEvidence(evidenceDir, data) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const outPath = path.join(evidenceDir, "preview-dev-receipt.json");
  const redacted = redactValue(data);
  fs.writeFileSync(outPath, JSON.stringify(redacted, null, 2));
  return outPath;
}

export async function runPreviewDev(argv, injectedDeps = {}) {
  const opts = parseArgs(argv);
  if (opts.help) {
    return {
      status: "HELP",
      usage: "node scripts/preview-dev.mjs --commit <40-hex> --tree <40-hex> --pr <num> --run-id <num> [--stage-dir <dir>] [--evidence-dir <dir>] [--expected-prior-preview <id>] [--publish --approval-ref <ref> --approve-commit <40-hex> --approve-tree <40-hex> --confirm-dev-only]",
    };
  }
  const deps = { ...defaultDeps(), ...injectedDeps };
  const approval = validatePublishApproval(opts, deps.env);

  const repoRoot = path.resolve(opts.repoRoot || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."));
  const stamp = `${opts.commit.slice(0, 7)}-${Date.now()}`;
  const stageDir = validatePrivateDir(opts.stageDir || path.join(repoRoot, ".staging", `dev-preview-${stamp}`), repoRoot, "--stage-dir");
  const evidenceDir = validatePrivateDir(opts.evidenceDir || path.join(repoRoot, ".staging", `dev-preview-evidence-${stamp}`), repoRoot, "--evidence-dir");
  const lockPath = path.resolve(opts.lockFile || path.join(repoRoot, ".staging", ".preview-dev.lock"));
  validatePrivateDir(lockPath, repoRoot, "--lock-file");

  const releaseLock = acquireLock(lockPath);
  const receipt = {
    startedAt: new Date().toISOString(),
    mode: approval.mode,
    approvalRef: approval.approvalRef || null,
    target: { repo: POLICY.repo, cfProject: POLICY.cfProject, branch: POLICY.previewBranch, aliasOrigin: deps.aliasOrigin },
    requested: { commit: opts.commit, tree: opts.tree, pr: opts.pr, runId: opts.runId },
    tooling: { requiredWranglerVersion: POLICY.wranglerVersion },
    uploadAttempts: 0,
    unverifiedWithoutSignIn: [
      "Signed-in browser rendering of the live preview",
      "Signed-in HTTPS byte readback of protected /index.html, app bundle, and DEM terrain",
      "Physical device behavior and unaided first-time visitor recognition",
    ],
  };

  try {
    verifyOriginMatchesRepo(repoRoot, deps.gitExec);
    const gh = verifyGitHubTrust({ opts, ghApi: deps.ghApi });
    receipt.github = { ...gh, ghDeployContents: undefined };

    const cfBefore = classifyCloudflareState({
      ...deps.readCloudflare(evidenceDir),
      commit: opts.commit,
      treeSha: opts.tree,
      expectedPriorPreview: opts.expectedPriorPreview,
      resolveCommitHistory: (c, t, prior) => deps.resolveCommitHistory(repoRoot, c, t, prior),
    });
    receipt.cloudflareBefore = {
      projectName: cfBefore.projectName,
      gitProvider: cfBefore.gitProvider,
      totalDeployments: cfBefore.totalDeployments,
      alreadyPublished: cfBefore.alreadyPublished,
      skipReason: cfBefore.skipReason,
      priorResolvedCommit: cfBefore.priorResolvedCommit,
      priorAncestryCheck: cfBefore.priorAncestryCheck,
      recoveryReference: cfBefore.priorPreview,
      latestProduction: cfBefore.latestProduction,
    };

    const pkg = await stageAndVerifyPackage({
      repoRoot,
      treeSha: opts.tree,
      ghDeployContents: gh.ghDeployContents,
      stageDir,
      gitExec: deps.gitExec,
      gitExecBytes: deps.gitExecBytes,
    });
    receipt.package = { ...pkg, files: pkg.files.map(({ sha256b64, ...rest }) => rest) };

    const preLive = await verifySignedOutEndpoint({
      origin: deps.aliasOrigin,
      pkg,
      fetchFn: deps.fetchFn,
      expectNewCsp: cfBefore.alreadyPublished,
    });
    receipt.preUploadAliasCheck = preLive;

    if (cfBefore.alreadyPublished) {
      const fixedOrigin = (cfBefore.priorPreview.Deployment || "").replace(/\/+$/, "");
      const fixedCheck = await verifySignedOutEndpoint({
        origin: fixedOrigin,
        pkg,
        fetchFn: deps.fetchFn,
        expectNewCsp: true,
      });
      receipt.postCheckFixedPreview = fixedCheck;
      receipt.status = "ALREADY_PUBLISHED";
      receipt.skipReason = cfBefore.skipReason;
      return finalizeReceipt(receipt, evidenceDir);
    }

    if (!opts.publish) {
      receipt.status = "DRY_RUN_READY";
      return finalizeReceipt(receipt, evidenceDir);
    }

    // Just-before-write recheck: guard against moved main, concurrent uploads, or tampered stage.
    verifyStagedUnchanged(pkg);
    const ghRecheck = verifyGitHubTrust({ opts, ghApi: deps.ghApi });
    if (ghRecheck.mainSha !== opts.commit || ghRecheck.treeSha !== opts.tree) {
      throw new GuardError("MAIN_MOVED_PREWRITE", "Protected main moved immediately before upload");
    }
    const cfRecheck = classifyCloudflareState({
      ...deps.readCloudflare(evidenceDir),
      commit: opts.commit,
      treeSha: opts.tree,
      expectedPriorPreview: cfBefore.priorPreview.Id,
      resolveCommitHistory: (c, t, prior) => deps.resolveCommitHistory(repoRoot, c, t, prior),
    });
    if (cfRecheck.alreadyPublished) {
      const fixedOrigin = (cfRecheck.priorPreview.Deployment || "").replace(/\/+$/, "");
      receipt.postCheckAlias = await verifySignedOutEndpoint({ origin: deps.aliasOrigin, pkg, fetchFn: deps.fetchFn, expectNewCsp: true });
      receipt.postCheckFixedPreview = await verifySignedOutEndpoint({ origin: fixedOrigin, pkg, fetchFn: deps.fetchFn, expectNewCsp: true });
      receipt.status = "ALREADY_PUBLISHED";
      receipt.skipReason = cfRecheck.skipReason;
      return finalizeReceipt(receipt, evidenceDir);
    }
    if (JSON.stringify(cfRecheck.allIds) !== JSON.stringify(cfBefore.allIds)) {
      throw new GuardError("CONCURRENT_DEPLOYMENT", "Cloudflare deployments changed between preflight and upload");
    }

    fs.mkdirSync(evidenceDir, { recursive: true });
    receipt.uploadAttempts = 1;
    let uploadResult;
    const observeAfterFailure = () => {
      try {
        const obs = deps.readCloudflare(evidenceDir);
        if (!Array.isArray(obs?.deployments)) {
          return { observationError: "Cloudflare deployment list returned invalid data" };
        }
        const beforeSet = new Set(cfBefore.allIds);
        const added = obs.deployments.filter(d => !beforeSet.has(d.Id));
        return { totalDeployments: obs.deployments.length, added };
      } catch (obsErr) {
        return { observationError: redactSensitive(obsErr.message || String(obsErr)) };
      }
    };

    try {
      uploadResult = await deps.uploader({ stageDir: pkg.stageDir, commit: opts.commit, evidenceDir });
    } catch (err) {
      receipt.uploadError = redactSensitive(err.message || String(err));
      receipt.postFailureObservation = observeAfterFailure();
      receipt.status = "POSSIBLE_PARTIAL_PUBLICATION";
      receipt.note = "Upload threw after starting; do NOT retry automatically. Inspect Cloudflare deployments and recovery reference.";
      return finalizeReceipt(receipt, evidenceDir);
    }
    receipt.upload = {
      exitCode: uploadResult.exitCode,
      stdout: redactSensitive(uploadResult.stdout),
      stderr: redactSensitive(uploadResult.stderr),
    };
    if (uploadResult.exitCode !== 0) {
      receipt.postFailureObservation = observeAfterFailure();
      receipt.status = "POSSIBLE_PARTIAL_PUBLICATION";
      receipt.note = "Upload exited non-zero; do NOT retry automatically. Inspect Cloudflare deployments and recovery reference.";
      return finalizeReceipt(receipt, evidenceDir);
    }

    // Post-upload verification (read-only; never retry or roll back).
    // Once uploadAttempts > 0, any list/readback uncertainty MUST end as
    // POSSIBLE_PARTIAL_PUBLICATION or READBACK_MISMATCH (exit 2), never REFUSED.
    let cfAfterRaw;
    try {
      cfAfterRaw = deps.readCloudflare(evidenceDir);
    } catch (err) {
      receipt.status = "POSSIBLE_PARTIAL_PUBLICATION";
      receipt.readbackError = redactSensitive(err.message || String(err));
      receipt.note = "Post-upload Cloudflare deployment list failed; do NOT retry automatically. Inspect Cloudflare deployments and recovery reference.";
      return finalizeReceipt(receipt, evidenceDir);
    }
    if (!Array.isArray(cfAfterRaw?.deployments)) {
      receipt.status = "POSSIBLE_PARTIAL_PUBLICATION";
      receipt.readbackError = "Post-upload Cloudflare deployment list returned invalid data";
      receipt.note = "Post-upload Cloudflare deployment list was invalid; do NOT retry automatically. Inspect Cloudflare deployments and recovery reference.";
      return finalizeReceipt(receipt, evidenceDir);
    }

    const afterDeploys = cfAfterRaw.deployments;
    const beforeSet = new Set(cfBefore.allIds);
    const added = afterDeploys.filter(d => !beforeSet.has(d.Id));
    const removed = cfBefore.allIds.filter(id => !afterDeploys.some(d => d.Id === id));
    const prodAfter = afterDeploys
      .filter(d => d.Environment === "Production")
      .map(d => ({ Id: d.Id, Branch: d.Branch, Source: d.Source, Deployment: d.Deployment }));
    const priorStillPresent = afterDeploys.some(d => d.Id === cfBefore.priorPreview.Id);
    const productionUnchanged = JSON.stringify(prodAfter) === JSON.stringify(cfBefore.productionSnapshot);
    const newDeploy = added[0];
    const newSource = (newDeploy?.Source || "").toLowerCase();
    const newUrl = (newDeploy?.Deployment || "").replace(/\/+$/, "");
    const newValid =
      added.length === 1 &&
      removed.length === 0 &&
      newDeploy.Environment === "Preview" &&
      newDeploy.Branch === POLICY.previewBranch &&
      newSource.length >= 7 && opts.commit.startsWith(newSource) &&
      /^https:\/\/[a-z0-9-]+\.twinbeach-sanctuary\.pages\.dev$/i.test(newUrl);

    receipt.cloudflareAfter = {
      totalDeployments: afterDeploys.length,
      added,
      removed,
      priorStillPresent,
      productionUnchanged,
    };

    if (!newValid || !priorStillPresent || !productionUnchanged) {
      receipt.status = "READBACK_MISMATCH";
      receipt.note = "Post-upload deployment readback did not match expectations. Do NOT retry automatically; inspect recovery reference.";
      return finalizeReceipt(receipt, evidenceDir);
    }

    const fixedOrigin = deps.fixedOriginOverride ? deps.fixedOriginOverride(newDeploy) : newUrl;
    try {
      receipt.postCheckAlias = await verifySignedOutEndpoint({ origin: deps.aliasOrigin, pkg, fetchFn: deps.fetchFn, expectNewCsp: true });
      receipt.postCheckFixedPreview = await verifySignedOutEndpoint({ origin: fixedOrigin, pkg, fetchFn: deps.fetchFn, expectNewCsp: true });
      receipt.status = "PUBLISHED_AND_VERIFIED";
    } catch (err) {
      receipt.status = "READBACK_MISMATCH";
      receipt.readbackError = redactSensitive(err.message || String(err));
      receipt.note = "Signed-out readback mismatch after upload. Do NOT retry automatically; inspect recovery reference.";
    }
    return finalizeReceipt(receipt, evidenceDir);
  } catch (err) {
    if (receipt.uploadAttempts > 0) {
      receipt.status = "POSSIBLE_PARTIAL_PUBLICATION";
      receipt.error = { code: err.code || "ERROR", message: redactSensitive(err.message || String(err)) };
      receipt.note = "Uncertain failure after upload was attempted; do NOT retry automatically. Inspect Cloudflare deployments and recovery reference.";
      return finalizeReceipt(receipt, evidenceDir);
    }
    receipt.status = "REFUSED";
    receipt.error = { code: err.code || "ERROR", message: redactSensitive(err.message || String(err)) };
    finalizeReceipt(receipt, evidenceDir);
    throw err;
  } finally {
    releaseLock();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runPreviewDev(process.argv.slice(2))
    .then(result => {
      console.log(JSON.stringify(result, null, 2));
      if (result.status === "POSSIBLE_PARTIAL_PUBLICATION" || result.status === "READBACK_MISMATCH") {
        process.exit(2);
      }
    })
    .catch(err => {
      console.error(JSON.stringify({ status: "REFUSED", code: err.code || "ERROR", message: redactSensitive(err.message || String(err)) }, null, 2));
      process.exit(1);
    });
}
