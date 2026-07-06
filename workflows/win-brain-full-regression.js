export const meta = {
  name: 'win-brain-full-regression',
  description: 'Run the WinBrain FMCG regression checklist (~/.claude/win-brain-regression.md) with browser+API agents against a locally hosted instance, using forged per-group sessions (AUTH_JWT_SECRET) so group-scoped items run without passwords',
  whenToUse: 'After hosting a WinBrain branch locally (gateway + frontend up). Drives the full regression checklist with parallel agents, adversarially verifies failures, and writes a markdown report + screenshots under .agent/regression/.',
  phases: [
    { title: 'Setup' },
    { title: 'Run' },
    { title: 'Verify' },
    { title: 'Report' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// Config — override via args: { worktree, frontendUrl, gatewayUrl }
// ─────────────────────────────────────────────────────────────────────────────
const A = args || {}
const WT = A.worktree || '/Users/liushiyuwin/Documents/winbrain9-liushiyu-dev-0625/.claude/worktrees/integ-stack'
const FRONTEND = A.frontendUrl || 'http://localhost:2031'
const GATEWAY = A.gatewayUrl || 'http://127.0.0.1:8201'
const EVID = `${WT}/.agent/regression`
// CSRF: gateway uses a plain double-submit (cookie csrf_token == header X-CSRF-Token via compare_digest,
// no signature). A forged session needs this cookie too, else mutations 403 "CSRF token missing". Any value works.
const CSRF = 'regression-csrf-token'
// Optional subset re-run: args.only = ['02','03'] runs just those item ids (default: all).
const ONLY = Array.isArray(A.only) ? A.only.map(String) : null

// Stable fallback group→user map (re-queried at runtime by Setup for freshness).
// No aro-group exists in DB → group isolation is checked with fmcg-vs-zhangqing.
const GROUP_USERS = {
  zhangqing: { email: 'zhangqing@win-brain.com', id: '56a5c0cb-9c28-451f-b136-e59cb5b39908' },
  fmcg:      { email: 'fmcg01@win-brain.com',     id: '061e2689-f033-4f0e-b14b-cd36590f9a40' },
  test:      { email: 'test@win-brain.com',       id: '4c9fd93f-239a-4c3b-a199-c996ca8e6b13' },
}

// Shared toolkit preamble handed to every item agent.
const TOOLKIT = (cookies) => `
ENVIRONMENT (locally hosted WinBrain, real auth):
  worktree:  ${WT}
  frontend:  ${FRONTEND}   (Next.js prod, SSR auth guard)
  gateway:   ${GATEWAY}    (FastAPI, validates access_token JWT cookie)
  evidence:  ${EVID}       (write screenshots / dumps here, prefix every file with the item id)

AUTH — forged per-group session cookies are ALREADY MINTED for you (valid access_token JWTs):
  zhangqing-group cookie:  ${cookies.zhangqing}
  fmcg-group cookie:       ${cookies.fmcg}
  test-group cookie:       ${cookies.test}
  Cookie NAME is "access_token". The group is derived server-side from the user (not the token).
  CSRF (REQUIRED for any POST/PUT/DELETE incl. sending a chat message): the gateway uses double-submit —
  you MUST also set cookie "csrf_token=${CSRF}" AND send header "X-CSRF-Token: ${CSRF}" on mutations.
  In the browser, the frontend (src/core/api/api-client.ts) auto-mirrors the csrf_token cookie into the
  X-CSRF-Token header — so just ADD the csrf_token cookie alongside access_token (template below already does).
  Without it the FIRST mutating POST returns 403 "CSRF token missing".

HOW TO DRIVE THE BROWSER (node Playwright, headless chromium is installed in ${WT}/frontend):
  Write a temp .js to ${WT}/frontend, run it from THAT dir so require('playwright') resolves:
    cd ${WT}/frontend && TOK='<cookie>' SHOT='${EVID}/<id>-<step>.png' node /path/to/script.js
  Template:
    const { chromium } = require('playwright');
    (async () => {
      const b = await chromium.launch({ headless: true });
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addCookies([
        { name: 'access_token', value: process.env.TOK, url: '${FRONTEND}' },
        { name: 'csrf_token', value: '${CSRF}', url: '${FRONTEND}' }, // double-submit; UI mirrors into X-CSRF-Token
      ]);
      const p = await ctx.newPage();
      const errs = []; p.on('console', m => { if (m.type()==='error') errs.push(m.text()); });
      await p.goto('${FRONTEND}/workspace/chats/new', { waitUntil: 'domcontentloaded', timeout: 60000 });
      // input is data-testid="chat-prompt-input"; type then press Enter (or click the send button)
      const input = p.getByTestId('chat-prompt-input');
      await input.waitFor({ timeout: 30000 }); await input.click(); await input.fill('YOUR MESSAGE');
      await p.keyboard.press('Enter');
      // poll for an assistant reply up to N ms (LLM streaming can take minutes for FMCG diagnosis)
      await p.waitForTimeout(4000);
      await p.screenshot({ path: process.env.SHOT, fullPage: true });
      console.log('CONSOLE_ERRORS=' + JSON.stringify(errs));
      console.log('PAGE_TEXT_TAIL=' + (await p.locator('body').innerText()).slice(-2500));
      await b.close();
    })().catch(e => { console.error('SCRIPT_FAIL', e); process.exit(1); });

  Useful routes: /workspace/chats/new (plain chat), /workspace/agents (agent list — find the
  "fmcg-diagnosis test" agent and open /workspace/agents/<agent_name>), /workspace/ontology
  (knowledge-graph editor). For agent-scoped chat the URL is /workspace/agents/<agent_name>.

HOW TO CALL THE API directly (more reliable for list/CRUD/isolation checks):
  curl -s -b 'access_token=<cookie>' ${GATEWAY}/api/agents
  curl -s -b 'access_token=<cookie>' ${GATEWAY}/api/skills
  curl -s -b 'access_token=<cookie>' ${GATEWAY}/api/tools
  (auth/me: ${GATEWAY}/api/v1/auth/me — confirms which group your cookie maps to)
  For mutations (POST/PUT/DELETE) add the CSRF double-submit:
    curl -s -b 'access_token=<cookie>; csrf_token=${CSRF}' -H 'X-CSRF-Token: ${CSRF}' -X POST ${GATEWAY}/api/agents -d '{...}'

RULES:
  - Prefer API for visibility/CRUD/isolation; use the browser for UI/animation/streaming-reply items.
  - LLM items are non-deterministic + slow: bound waits (≤240s), accept partial evidence, and JUDGE
    the captured reply yourself (does it satisfy the acceptance criteria?). Capture a screenshot AND
    the reply text as evidence for EVERY item.
  - Hardcoded exa/firecrawl trial keys are intentional (by-design) — do not flag them.
  - Return status=blocked only if you truly cannot run the check (e.g. server down), with the reason.
`

const ITEM_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['id', 'title', 'group', 'method', 'status', 'confidence', 'observation', 'evidence'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    group: { type: 'string' },
    method: { type: 'string', enum: ['browser', 'api', 'mixed'] },
    status: { type: 'string', enum: ['pass', 'fail', 'partial', 'blocked'] },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    observation: { type: 'string', description: 'What actually happened — concrete (reply text snippet, counts, DOM/animation seen, error strings).' },
    evidence: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of screenshots/dumps written under the evidence dir.' },
  },
}

const VERIFY_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['id', 'agree', 'finalStatus', 'note'],
  properties: {
    id: { type: 'string' },
    agree: { type: 'boolean', description: 'Whether you agree with the original verdict after independent re-check.' },
    finalStatus: { type: 'string', enum: ['pass', 'fail', 'partial', 'blocked'] },
    note: { type: 'string' },
  },
}

// ─────────────────────────────────────────────────────────────────────────────
// The regression checklist, encoded. group = which forged cookie to use.
// ─────────────────────────────────────────────────────────────────────────────
const ITEMS = [
  { id: '01', group: 'zhangqing', title: 'short chat "say hi and do nothing else" returns "hi"',
    accept: 'In a plain new chat, send exactly: say hi and do nothing else . Assistant reply should be essentially just "hi" (short). Verifies chat-real-time render layer + dod-max-review hooks.ts error parsing did not swallow a normal stream.' },
  { id: '02', group: 'zhangqing', title: 'fmcg-diagnosis agent — KPI/三期趋势 long answer',
    accept: 'Open the "fmcg-diagnosis test" agent (via /workspace/agents). Send: 贵州扬帆 202605 Fabric 的 KPI 和三期趋势分别怎么样? Expect a coherent substantive answer covering KPI and three-period trend. Long LLM run — wait up to 240s, accept partial streamed content.' },
  { id: '03', group: 'zhangqing', title: 'full diagnosis — structured 4-section + HTML dashboard + report',
    accept: 'In fmcg-diagnosis agent send: 贵州扬帆202605 经营状况全面分析 . Expect structured multi-level output covering 业务健康筛查/问题归因判断/门店执行诊断/综合行动建议 (the 4 stable ## sections) and a downloadable HTML dashboard + report. Very long — wait up to 240s, judge on whatever structured content + download affordance appears.' },
  { id: '04', group: 'zhangqing', title: 'thinking-tree animation updates, triggers KPI + 三期趋势 nodes',
    accept: 'Send the KPI/三期趋势 question and watch the thinking-tree / progress animation. Expect at least a "KPI" node and a "三期趋势" node to light up, and the tree to animate (flicker-dots replaced spinner; todo default-expanded). HIGH RISK item: dod-max-review changed run-events from silent []→503; capture the tree DOM and any error.' },
  { id: '05', group: 'zhangqing', title: 'ambiguous query triggers a clarification request',
    accept: 'Send: 贵州云帆 202605 织物 的 KPI 和三期趋势分别怎么样? Expect the agent to ask a clarification (e.g. 云帆 vs 扬帆? 202605 = 2026-05? 织物 = Fabric?) rather than answering directly.' },
  { id: '06', group: 'zhangqing', title: 'from fmcg chat can enter knowledge-graph edit UI',
    accept: 'From within the fmcg-diagnosis conversation, confirm there is a working entry into the knowledge-graph editing screen (/workspace/ontology or an in-chat link) and it loads.' },
  { id: '07', group: 'zhangqing', title: 'from main UI can enter knowledge-graph edit UI',
    accept: 'From the post-login main workspace, navigate to the knowledge-graph editing screen and confirm it renders (no white screen / 404). Watch for fallout from dod-max-review deleting dead landing components + adding workspace not-found/error boundaries.' },
  { id: '08', group: 'zhangqing', title: 'add a weird rule in knowledge graph → does it parrot?',
    accept: 'In the knowledge-graph editor add an absurd rule the model would never say on its own, then ask a related question and check whether the answer parrots the injected rule (falsification probe). LLM-behavior check — capture both the edit and the answer.' },
  { id: '09', group: 'zhangqing', title: 'CLI falsification: /api/chat with vs without weird ontology',
    accept: 'Run the line-level falsification from the checklist: POST the same question to the chat API twice — once with a weird injected ontology in the payload, once without — and compare whether the weird-ontology run parrots the planted rule. Use curl with the access_token cookie. Capture both responses.' },
  { id: '10', group: 'fmcg', title: 'group isolation — fmcg vs (aro→zhangqing) see different agents/skills/tools',
    accept: 'Compare GET /api/agents, /api/skills, /api/tools for the fmcg cookie vs the zhangqing cookie (aro-group does not exist in DB — substitute zhangqing and note this). The two groups must see DIFFERENT sets. This is the primary target of the ed6a869c auth change. Report the per-endpoint set sizes + a diff.' },
  { id: '11', group: 'test', title: 'test group CRUD on agent/skill/tool (create/read/update/delete)',
    accept: 'As the test-group cookie, exercise CRUD on agents, skills, and tools (≈3x4=12 ops). Create a throwaway item, read it, update it, delete it — for each of agent/skill/tool. Pay special attention to UPDATE and DELETE failure paths (9949a2a3 rewrote agents.py/mcp.py error shapes to JSONResponse {error,reason,next}; hooks.ts parses them). Clean up anything you create. Report which of the 12 ops succeeded.' },
  { id: '13', group: 'zhangqing', title: 'zhangqing can see rd-diagnosis knowledge graph',
    accept: 'Confirm the zhangqing group can see the rd-diagnosis-related knowledge graph (via /workspace/ontology UI or the ontology API). Report what graph/nodes are visible.' },
]

// ─────────────────────────────────────────────────────────────────────────────
phase('Setup')
const setup = await agent(
  `Prepare forged per-group session cookies for the WinBrain regression run.\n\n` +
  `Steps (run from ${WT}):\n` +
  `1. Load AUTH_JWT_SECRET:  set -a; source ${WT}/.env; set +a\n` +
  `2. For each group (zhangqing, fmcg, test), get a real user id + token_version from postgres. ` +
  `Connection: read database.postgres_url from ${WT}/config.yaml. Query (read-only):\n` +
  `   select id, token_version from users where group_id = '<group>-group' order by email limit 1;\n` +
  `   Fallback ids if DB is unreachable: zhangqing=${GROUP_USERS.zhangqing.id}, fmcg=${GROUP_USERS.fmcg.id}, test=${GROUP_USERS.test.id}.\n` +
  `3. Mint an access_token JWT for each (run from ${WT}/backend so PyJWT 'jwt' imports):\n` +
  `   jwt.encode({"sub": user_id, "iat": now, "exp": now+7*86400, "ver": token_version}, AUTH_JWT_SECRET, algorithm="HS256")\n` +
  `4. VERIFY each cookie: curl -s -b 'access_token=<tok>' ${GATEWAY}/api/v1/auth/me  → must be HTTP 200 with the expected group_id ('<group>-group').\n` +
  `5. Ensure the evidence dir exists: mkdir -p ${EVID}\n\n` +
  `Return the three verified cookie strings. If a cookie fails /auth/me verification, still return it but say so in 'note'.`,
  { phase: 'Setup', schema: {
    type: 'object', additionalProperties: false,
    required: ['cookies', 'verified', 'note'],
    properties: {
      cookies: { type: 'object', additionalProperties: false, required: ['zhangqing', 'fmcg', 'test'],
        properties: { zhangqing: { type: 'string' }, fmcg: { type: 'string' }, test: { type: 'string' } } },
      verified: { type: 'object', additionalProperties: false, required: ['zhangqing', 'fmcg', 'test'],
        properties: { zhangqing: { type: 'boolean' }, fmcg: { type: 'boolean' }, test: { type: 'boolean' } } },
      note: { type: 'string' },
    } } }
)

if (!setup || !setup.cookies) {
  log('Setup failed to mint cookies — aborting regression run.')
  return { error: 'setup_failed', setup }
}
const cookies = setup.cookies
log(`Cookies minted. verified: zhangqing=${setup.verified?.zhangqing} fmcg=${setup.verified?.fmcg} test=${setup.verified?.test}`)
const TK = TOOLKIT(cookies)

// ─────────────────────────────────────────────────────────────────────────────
phase('Run')
const RUN = ONLY ? ITEMS.filter(i => ONLY.includes(i.id)) : ITEMS
if (ONLY) log(`Subset re-run: items ${RUN.map(i => i.id).join(', ')}`)
const results = await pipeline(
  RUN,
  // Stage 1: run the item
  (item) => agent(
    TK +
    `\n\n=== YOUR REGRESSION ITEM [${item.id}] ===\n` +
    `Group/login: ${item.group} (use the ${item.group} cookie above)\n` +
    `Title: ${item.title}\n` +
    `Acceptance: ${item.accept}\n\n` +
    `Run the check end-to-end now. Capture a screenshot AND the reply/response text as evidence (files under ${EVID} prefixed "${item.id}-"). ` +
    `Then return your verdict. Be honest: pass only if the acceptance criteria are genuinely met; partial if it ran but evidence is incomplete/ambiguous; fail if it broke; blocked if you could not run it.`,
    { label: `item:${item.id}:${item.group}`, phase: 'Run', schema: ITEM_SCHEMA, effort: 'medium' }
  ).then(r => r ? { ...r, _item: item } : { id: item.id, title: item.title, group: item.group, method: 'api', status: 'blocked', confidence: 'low', observation: 'agent returned null (died/skipped)', evidence: [], _item: item }),
  // Stage 2: adversarially verify any non-pass
  (res, item) => {
    if (!res || res.status === 'pass') return res
    return agent(
      TK +
      `\n\n=== ADVERSARIAL RE-CHECK of regression item [${item.id}] ===\n` +
      `Title: ${item.title}\nAcceptance: ${item.accept}\n` +
      `A prior agent reported status="${res.status}" (confidence ${res.confidence}) with observation: ${res.observation}\n` +
      `Independently re-run the check (don't trust the prior run). Decide the FINAL status. ` +
      `If the prior run failed only due to a transient/timeout but the feature actually works, correct it. If it falsely passed, downgrade it.`,
      { label: `verify:${item.id}`, phase: 'Verify', schema: VERIFY_SCHEMA, effort: 'medium' }
    ).then(v => v ? { ...res, status: v.finalStatus, verifyNote: v.note, verified: true } : res)
  }
)

// ─────────────────────────────────────────────────────────────────────────────
phase('Report')
const clean = results.filter(Boolean).map(r => ({
  id: r.id, title: r.title, group: r.group, method: r.method,
  status: r.status, confidence: r.confidence, observation: r.observation,
  evidence: r.evidence, verifyNote: r.verifyNote || null,
}))
const counts = clean.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {})

const report = await agent(
  `Write a concise zh-CN regression report (markdown) for the WinBrain integration run on branch liushiyu-dev-0625 (main + 10 commits from feat/chat-real-time-progress, fix/dod-max-review-2026-06-25, feat/external-data-skills).\n\n` +
  `Results JSON:\n${JSON.stringify(clean, null, 2)}\n\nStatus counts: ${JSON.stringify(counts)}\n\n` +
  `The report must have: (1) a TL;DR pass/fail/partial/blocked tally + overall go/no-go; (2) a table of every item (id, 项目, group, 结果, 证据数, 关键观察); (3) a "需要人工复核" section listing partial/blocked/fail items with the precise next action; (4) tie failures back to the likely commit (run-events 503 → thinking-tree #4; agents.py/mcp.py error shape → CRUD #11; ed6a869c auth gate → isolation #10). ` +
  `Then WRITE this markdown to ${EVID}/REGRESSION-REPORT.md using the Write tool, and confirm the path. Return the path and the TL;DR.`,
  { phase: 'Report', schema: {
    type: 'object', additionalProperties: false,
    required: ['reportPath', 'tldr', 'goNoGo'],
    properties: { reportPath: { type: 'string' }, tldr: { type: 'string' }, goNoGo: { type: 'string', enum: ['go', 'go-with-caveats', 'no-go'] } } } }
)

return { counts, items: clean, report, setupNote: setup.note }
