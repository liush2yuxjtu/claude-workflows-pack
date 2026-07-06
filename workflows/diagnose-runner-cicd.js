// diagnose-runner-cicd.js
// Runner + CI/CD 健康诊断 workflow for win_brain @ gitlab008.its.winchannel.net
// 覆盖: 公司内网代理探针 → runner 健康 → 流水线失败分析 → job 日志分析 →
//       macmini SSH 探针 → .gitlab-ci.yml 静态分析 → 结构化诊断报告
//
// 使用方式:
//   claude code workflow ~/.claude/workflows/diagnose-runner-cicd.js
//   args 可选: { projectId: 1574, pipelineLimit: 5, runnerTag: "auto_test_cicd" }

export const meta = {
  name: "diagnose-runner-cicd",
  description: "Diagnose win_brain GitLab runner health and CI/CD pipeline failures end-to-end",
  phases: [
    { title: "Probe",    detail: "Check SOCKS5 proxy and GitLab API connectivity" },
    { title: "Runner",   detail: "Query runner status, tags, architecture, last contact" },
    { title: "Pipeline", detail: "Fetch recent failed pipelines and job-level breakdown" },
    { title: "Logs",     detail: "Parallel fetch of failed job traces (backend + frontend)" },
    { title: "SSH",      detail: "SSH to macmini: runner process, config.toml, disk, docker" },
    { title: "Static",   detail: "Analyze .gitlab-ci.yml for structural and lint issues" },
    { title: "Report",   detail: "Synthesize all findings into a structured diagnostic report" },
  ],
};

// ── Config (override via args) ───────────────────────────────────────────────
const cfg = {
  gitlabHost:   (args && args.gitlabHost)    || "gitlab008.its.winchannel.net",
  projectId:    (args && args.projectId)     || 1574,
  pipelineLimit:(args && args.pipelineLimit) || 5,
  runnerTag:    (args && args.runnerTag)     || "auto_test_cicd",
  socksProxy:   (args && args.socksProxy)    || "127.0.0.1:1080",
  relayHost:    (args && args.relayHost)     || "macmini",
  ciFile:       (args && args.ciFile)        || ".gitlab-ci.yml",
};

// Helper: curl snippet that strips all proxy env vars and forces SOCKS5
function curlCmd(path, extraFlags = "") {
  return (
    `env -u ALL_PROXY -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy ` +
    `-u https_proxy -u no_proxy -u NO_PROXY ` +
    `curl -s --max-time 20 --socks5-hostname ${cfg.socksProxy} ` +
    `${extraFlags} ` +
    `"http://${cfg.gitlabHost}/api/v4${path}"`
  );
}

// ── Phase 1: Probe ────────────────────────────────────────────────────────────
phase("Probe");

const probeResult = await agent(
  `Check whether the company SOCKS5 proxy at ${cfg.socksProxy} is alive and whether the
  GitLab API at ${cfg.gitlabHost} is reachable.

  Run the following commands in sequence and return a JSON object with these keys:
    proxy_status: "alive" | "dead"
    gitlab_http_code: the HTTP status code (string, e.g. "401") or "unreachable"
    gitlab_version: the GitLab version string if accessible, else null
    proxy_error: any error message if proxy is down, else null

  Commands:
  1. Check proxy via connect-company skill status:
     bash /Users/liushiyuwin/.claude/skills/connect-company/scripts/connect.sh status

  2. Check GitLab API version endpoint (strips no_proxy so SOCKS5 is forced):
     ${curlCmd("/version")} -o /tmp/gl_version.json -w "%{http_code}"

  3. If step 2 returned 200, read /tmp/gl_version.json for the version string.

  If the proxy is dead, set proxy_status="dead" and stop — do not attempt GitLab calls.
  Return raw JSON only, no prose.`,
  { phase: "Probe", label: "proxy + gitlab connectivity", schema: {
    type: "object",
    properties: {
      proxy_status:     { type: "string" },
      gitlab_http_code: { type: "string" },
      gitlab_version:   { type: ["string", "null"] },
      proxy_error:      { type: ["string", "null"] },
    },
    required: ["proxy_status", "gitlab_http_code"],
  }},
);

log(`Probe: proxy=${probeResult.proxy_status} | gitlab=${probeResult.gitlab_http_code} | version=${probeResult.gitlab_version}`);

if (probeResult.proxy_status === "dead") {
  log("BLOCKED: proxy is down. Run: bash ~/.claude/skills/connect-company/scripts/connect.sh up");
  // Still continue with local-only checks (static analysis, SSH)
}

// ── Phase 2: Runner Health ────────────────────────────────────────────────────
phase("Runner");

// Read the token from git remote URL so it's not hardcoded here
const [runnerHealth, gitlabToken] = await parallel([
  () => agent(
    `Diagnose runner health for GitLab project ${cfg.projectId} at ${cfg.gitlabHost}.

    Step 1 – Read the GitLab personal access token from the git remote URL:
      git -C $(git rev-parse --show-toplevel 2>/dev/null || echo .) remote get-url gitlab 2>/dev/null \
        | sed 's|http://oauth2:\\([^@]*\\)@.*|\\1|'
    Store it as GITLAB_TOKEN.

    Step 2 – List project runners:
      ${curlCmd(`/projects/${cfg.projectId}/runners?per_page=30`, `-H "PRIVATE-TOKEN: $GITLAB_TOKEN"`)}

    Step 3 – For each runner returned, query detail:
      ${curlCmd(`/runners/RUNNER_ID`, `-H "PRIVATE-TOKEN: $GITLAB_TOKEN"`)}
    (substitute actual runner IDs from Step 2)

    Step 4 – Check overall runner count and which are online vs offline.

    Return a JSON object:
    {
      token_found: boolean,
      runners: [
        {
          id: number,
          description: string,
          status: "online" | "offline" | "paused",
          online: boolean,
          tags: string[],
          platform: string,
          architecture: string,
          version: string,
          revision: string,
          contacted_at: string | null,
          job_execution_status: string,
          active: boolean,
          runner_type: string,
          ip_address: string | null
        }
      ],
      online_count: number,
      offline_count: number,
      has_required_tag: boolean,
      required_tag: "${cfg.runnerTag}"
    }`,
    { phase: "Runner", label: "runner health query", schema: {
      type: "object",
      properties: {
        token_found:      { type: "boolean" },
        runners:          { type: "array" },
        online_count:     { type: "number" },
        offline_count:    { type: "number" },
        has_required_tag: { type: "boolean" },
        required_tag:     { type: "string" },
      },
      required: ["runners", "online_count", "offline_count"],
    }},
  ),
  () => agent(
    `Extract the GitLab personal access token from the git remote URL in this repo.
    Run: git -C $(git rev-parse --show-toplevel 2>/dev/null || echo .) remote get-url gitlab 2>/dev/null | sed 's|http://oauth2:\\([^@]*\\)@.*|\\1|'
    Return only the token string, nothing else. If not found, return the string "NOT_FOUND".`,
    { phase: "Runner", label: "extract gitlab token" },
  ),
]);

log(`Runner health: online=${runnerHealth.online_count} offline=${runnerHealth.offline_count} has_tag[${cfg.runnerTag}]=${runnerHealth.has_required_tag}`);
const GITLAB_TOKEN = gitlabToken.trim();

// ── Phase 3: Pipeline Analysis ────────────────────────────────────────────────
phase("Pipeline");

const pipelineAnalysis = await agent(
  `Analyze recent CI/CD pipeline failures for win_brain (project ${cfg.projectId}) at ${cfg.gitlabHost}.

  GitLab token: ${GITLAB_TOKEN}

  Step 1 – Fetch last ${cfg.pipelineLimit} pipelines (all sources):
    ${curlCmd(`/projects/${cfg.projectId}/pipelines?per_page=${cfg.pipelineLimit}&order_by=id&sort=desc`, `-H "PRIVATE-TOKEN: ${GITLAB_TOKEN}"`)}

  Step 2 – For each pipeline, fetch its jobs:
    ${curlCmd(`/projects/${cfg.projectId}/pipelines/PIPELINE_ID/jobs?per_page=20`, `-H "PRIVATE-TOKEN: ${GITLAB_TOKEN}"`)}
  (substitute actual pipeline IDs)

  Step 3 – For each failed job, record:
    - job name, stage, runner id, duration, failure reason
    - the last 10 lines of the trace:
      ${curlCmd(`/projects/${cfg.projectId}/jobs/JOB_ID/trace`, `-H "PRIVATE-TOKEN: ${GITLAB_TOKEN}"`)}

  Return a JSON object:
  {
    pipelines: [
      {
        id: number,
        iid: number,
        status: string,
        source: string,
        ref: string,
        sha: string,
        created_at: string,
        web_url: string,
        jobs: [
          {
            id: number,
            name: string,
            stage: string,
            status: string,
            runner_id: number | null,
            duration: number | null,
            failure_reason: string | null,
            log_tail: string
          }
        ]
      }
    ],
    failure_summary: {
      most_failing_jobs: string[],
      most_failing_stages: string[],
      runner_involved_in_failures: number[],
      flaky_jobs: string[],
      consistent_failures: string[]
    }
  }`,
  { phase: "Pipeline", label: "pipeline + job analysis", schema: {
    type: "object",
    properties: {
      pipelines:       { type: "array" },
      failure_summary: { type: "object" },
    },
    required: ["pipelines", "failure_summary"],
  }},
);

log(`Pipeline analysis: ${pipelineAnalysis.pipelines.length} pipelines, failing jobs: ${pipelineAnalysis.failure_summary.most_failing_jobs?.join(", ")}`);

// ── Phase 4: Job Log Deep-Dive (parallel) ─────────────────────────────────────
phase("Logs");

// Collect unique failed job IDs across pipelines
const failedJobs = [];
for (const p of (pipelineAnalysis.pipelines || [])) {
  for (const j of (p.jobs || [])) {
    if (j.status === "failed" && !failedJobs.find(f => f.name === j.name)) {
      failedJobs.push({ id: j.id, name: j.name, stage: j.stage, pipeline_id: p.id });
    }
  }
}
log(`Fetching logs for ${failedJobs.length} distinct failed jobs in parallel…`);

const jobLogResults = await pipeline(
  failedJobs.slice(0, 8), // cap at 8 to avoid token bloat
  async (job) => agent(
    `Fetch and analyze the full CI job log for job ID ${job.id} (name: "${job.name}", stage: "${job.stage}") in project ${cfg.projectId} at ${cfg.gitlabHost}.

    GitLab token: ${GITLAB_TOKEN}

    Step 1 – Fetch log:
      ${curlCmd(`/projects/${cfg.projectId}/jobs/${job.id}/trace`, `-H "PRIVATE-TOKEN: ${GITLAB_TOKEN}"`)}

    Step 2 – Analyze the log and identify:
      - Root cause of the failure (one sentence)
      - Error type: "test_failure" | "lint_error" | "build_error" | "timeout" | "runner_error" | "missing_dependency" | "config_error" | "network_error" | "other"
      - Specific error messages (up to 5 key lines)
      - Affected files or modules
      - Whether this is a pre-existing issue or introduced by recent commits
      - Suggested fix (one actionable sentence)

    Return JSON:
    {
      job_id: ${job.id},
      job_name: "${job.name}",
      stage: "${job.stage}",
      root_cause: string,
      error_type: string,
      key_error_lines: string[],
      affected_files: string[],
      is_new_failure: boolean | null,
      suggested_fix: string,
      full_log_size_lines: number
    }`,
    { phase: "Logs", label: `log: ${job.name}`, schema: {
      type: "object",
      properties: {
        job_id:            { type: "number" },
        job_name:          { type: "string" },
        stage:             { type: "string" },
        root_cause:        { type: "string" },
        error_type:        { type: "string" },
        key_error_lines:   { type: "array", items: { type: "string" } },
        affected_files:    { type: "array", items: { type: "string" } },
        is_new_failure:    { type: ["boolean", "null"] },
        suggested_fix:     { type: "string" },
        full_log_size_lines: { type: "number" },
      },
      required: ["job_id", "job_name", "root_cause", "error_type", "suggested_fix"],
    }},
  ),
);

const successfulLogs = jobLogResults.filter(Boolean);
log(`Log analysis complete: ${successfulLogs.length}/${failedJobs.length} jobs analyzed`);

// ── Phase 5: SSH Runner Diagnostics ───────────────────────────────────────────
phase("SSH");

const sshDiag = await agent(
  `SSH into the macmini relay (${cfg.relayHost}) and diagnose the GitLab runner process and environment.
  Run each command via: ssh ${cfg.relayHost} '<command>'

  Collect all of the following:

  1. Runner process status:
     ssh ${cfg.relayHost} 'pgrep -a gitlab-runner || echo NOT_RUNNING'

  2. Runner version:
     ssh ${cfg.relayHost} 'gitlab-runner --version 2>/dev/null | head -5 || echo NOT_INSTALLED'

  3. Runner config (scrub tokens, only show [runners] section structure):
     ssh ${cfg.relayHost} 'grep -v "token" ~/.gitlab-runner/config.toml 2>/dev/null | head -60 || echo NOT_FOUND'

  4. Runner status command:
     ssh ${cfg.relayHost} 'gitlab-runner status 2>&1 || echo STATUS_FAILED'

  5. Runner registered tags:
     ssh ${cfg.relayHost} 'grep -A5 "tag_list" ~/.gitlab-runner/config.toml 2>/dev/null || echo NO_TAGS_FOUND'

  6. Disk usage (CI work dir):
     ssh ${cfg.relayHost} 'df -h / ~/.gitlab-runner/builds 2>/dev/null | tail -5'

  7. System load and memory:
     ssh ${cfg.relayHost} 'vm_stat 2>/dev/null | head -10; sysctl hw.memsize hw.ncpu 2>/dev/null; uptime'

  8. Docker availability:
     ssh ${cfg.relayHost} 'docker info --format "version={{.ServerVersion}} containers={{.Containers}}" 2>/dev/null || echo DOCKER_NOT_RUNNING'

  9. Network reach to GitLab from macmini:
     ssh ${cfg.relayHost} 'curl -s --max-time 5 -o /dev/null -w "%{http_code}" http://${cfg.gitlabHost}/api/v4/version'

  10. Recent runner log (last 30 lines):
      ssh ${cfg.relayHost} 'journalctl -u gitlab-runner --no-pager -n 30 2>/dev/null || tail -30 ~/.gitlab-runner/runner.log 2>/dev/null || launchctl list com.gitlab.runner 2>/dev/null || echo NO_LOG_FOUND'

  Return JSON:
  {
    ssh_reachable: boolean,
    runner_process_running: boolean,
    runner_version: string | null,
    runner_registered_tags: string[],
    config_executor: string | null,
    config_concurrent: number | null,
    disk_free_gb: number | null,
    load_average: string | null,
    memory_pressure: string | null,
    docker_running: boolean,
    docker_version: string | null,
    gitlab_reachable_from_macmini: boolean,
    gitlab_http_code_from_macmini: string,
    runner_log_errors: string[],
    runner_status_output: string
  }`,
  { phase: "SSH", label: "macmini runner SSH diagnostics", schema: {
    type: "object",
    properties: {
      ssh_reachable:                  { type: "boolean" },
      runner_process_running:         { type: "boolean" },
      runner_version:                 { type: ["string", "null"] },
      runner_registered_tags:         { type: "array" },
      config_executor:                { type: ["string", "null"] },
      config_concurrent:              { type: ["number", "null"] },
      disk_free_gb:                   { type: ["number", "null"] },
      load_average:                   { type: ["string", "null"] },
      memory_pressure:                { type: ["string", "null"] },
      docker_running:                 { type: "boolean" },
      docker_version:                 { type: ["string", "null"] },
      gitlab_reachable_from_macmini:  { type: "boolean" },
      gitlab_http_code_from_macmini:  { type: "string" },
      runner_log_errors:              { type: "array" },
      runner_status_output:           { type: "string" },
    },
    required: ["ssh_reachable", "runner_process_running"],
  }},
);

log(`SSH diag: reachable=${sshDiag.ssh_reachable} runner_running=${sshDiag.runner_process_running} docker=${sshDiag.docker_running} gitlab_from_mac=${sshDiag.gitlab_http_code_from_macmini}`);

// ── Phase 6: Static Analysis of .gitlab-ci.yml ────────────────────────────────
phase("Static");

const staticAnalysis = await agent(
  `Perform static analysis of the win_brain .gitlab-ci.yml CI configuration.
  The file is at: ${cfg.ciFile} (relative to the current git worktree root)

  Read it with: cat $(git rev-parse --show-toplevel)/${cfg.ciFile}

  Also check for any scripts referenced in the CI file:
    ls $(git rev-parse --show-toplevel)/scripts/ci/ 2>/dev/null

  Analyze and return:
  {
    stages: string[],
    job_count: number,
    jobs: [
      {
        name: string,
        stage: string,
        image: string | null,
        tags: string[],
        rules: string,
        timeout: string | null,
        resource_group: string | null,
        allow_failure: boolean,
        has_needs: boolean
      }
    ],
    issues: [
      {
        severity: "error" | "warning" | "info",
        location: string,
        message: string,
        suggestion: string
      }
    ],
    cache_config: {
      strategy: string,
      key_files: string[],
      cached_paths: string[]
    },
    runner_tags_required: string[],
    missing_workflow_rules: boolean,
    duplicate_pipeline_risk: boolean,
    serial_stages_no_dag: boolean,
    image_pinning: "exact" | "tag" | "latest" | "mixed"
  }

  For issues, look for:
  - Jobs using 'only:'/'except:' instead of 'rules:' (deprecated)
  - Missing 'needs: []' on jobs that could start in parallel
  - Unpinned images (using :latest or no tag)
  - No 'workflow:rules:' causing duplicate branch+MR pipelines
  - Timeouts that are too short for their job type
  - resource_group usage that could cause queue starvation
  - Artifacts not expiring (missing expire_in)
  - Cache key not using lockfile (may cause stale caches)
  - Jobs referencing scripts/ci/ files that don't exist
  - 'needs: []' missing on backend-lint (it's in lint stage but has no needs, correct; confirm)
  `,
  { phase: "Static", label: ".gitlab-ci.yml static analysis", schema: {
    type: "object",
    properties: {
      stages:                    { type: "array" },
      job_count:                 { type: "number" },
      jobs:                      { type: "array" },
      issues:                    { type: "array" },
      cache_config:              { type: "object" },
      runner_tags_required:      { type: "array" },
      missing_workflow_rules:    { type: "boolean" },
      duplicate_pipeline_risk:   { type: "boolean" },
      serial_stages_no_dag:      { type: "boolean" },
      image_pinning:             { type: "string" },
    },
    required: ["stages", "job_count", "issues"],
  }},
);

log(`Static analysis: ${staticAnalysis.job_count} jobs, ${staticAnalysis.issues?.length || 0} issues found`);

// ── Phase 7: Report ────────────────────────────────────────────────────────────
phase("Report");

const report = await agent(
  `You are writing a structured CI/CD diagnostic report for the win_brain project.
  Synthesize all diagnostic data gathered and produce a comprehensive report.

  ## Data available

  ### Probe result
  ${JSON.stringify(probeResult, null, 2)}

  ### Runner health
  ${JSON.stringify(runnerHealth, null, 2)}

  ### Pipeline analysis (summary)
  ${JSON.stringify(pipelineAnalysis.failure_summary, null, 2)}
  Pipelines checked: ${pipelineAnalysis.pipelines.length}

  ### Job log analysis
  ${JSON.stringify(successfulLogs, null, 2)}

  ### SSH macmini runner diagnostics
  ${JSON.stringify(sshDiag, null, 2)}

  ### .gitlab-ci.yml static analysis
  ${JSON.stringify(staticAnalysis, null, 2)}

  ## Report format

  Write a markdown report with the following sections:

  # CI/CD Diagnostic Report — win_brain

  ## Executive Summary
  One paragraph: overall health verdict, number of issues found, immediate actions needed.

  ## Runner Status
  Table of all runners with: ID, description, status (🟢/🔴/⏸), tags, platform, version, last contact.
  Call out any runner that is offline or missing the required tag "${cfg.runnerTag}".

  ## Recent Pipeline Failures
  Table of last ${cfg.pipelineLimit} pipelines: id, ref, status, failed jobs count.
  Identify whether failures are consistent (same jobs always fail) or flaky.

  ## Root Cause Analysis per Failed Job
  For each failed job: job name, error type, root cause (one sentence), key error lines, suggested fix.
  Group by error type.

  ## macmini Runner Health
  Bullet list: process status, version, executor type, concurrent limit, disk free, load, docker status, GitLab reachability.
  Highlight any anomaly.

  ## .gitlab-ci.yml Issues
  Table: severity, location, issue, suggestion. Sort by severity (error first).

  ## Action Items
  Numbered list sorted by priority (P0 = blocking, P1 = should fix, P2 = nice to have).
  Each item: [ Pn ] <action> — <owner> — <estimated effort>.

  ## Appendix: Environment
  - GitLab: ${cfg.gitlabHost} (project ID ${cfg.projectId})
  - Runner tag: ${cfg.runnerTag}
  - Relay: ${cfg.relayHost}
  - Report generated: ${new Date().toISOString()}

  Return the full markdown report as a single string (no JSON wrapper).`,
  { phase: "Report", label: "synthesize diagnostic report" },
);

log("Diagnostic report synthesized.");

// Save report to disk
await agent(
  `Save the following CI/CD diagnostic report to disk:

  Path: ${process.env.HOME || "~"}/.claude/artifacts/diagnose-runner-cicd-${new Date().toISOString().slice(0,10)}.md

  Content:
  ${report}

  Steps:
  1. mkdir -p ~/.claude/artifacts
  2. Write the content to the file using the Write tool or: printf '%s' "$CONTENT" > path
  3. Confirm the file was written: ls -lh ~/.claude/artifacts/diagnose-runner-cicd-*.md

  Return the absolute path where the file was saved.`,
  { phase: "Report", label: "save report to disk" },
);

// Final return value — the report text is the workflow output
return report;
