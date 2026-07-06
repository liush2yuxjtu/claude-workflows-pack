// Workflow: fmcg-diagnostic-deliverable-ultracode
// Drives fmcg-diagnostic from "wired + 5 slices + mock backend" to a
// shipping-ready deliverable with half-automation + full-automation chat.

export const meta = {
  name: 'fmcg-diagnostic-deliverable-ultracode',
  description:
    'Wire + Half-automation + Full-automation Chat Box (server + UI parallel) + E2E + WALKTHROUGH',
  phases: [
    { title: 'Phase 1: Wire 全栈' },
    { title: 'Phase 2: Half-automation' },
    { title: 'Phase 3: Chat Server (agent orchestrator)' },
    { title: 'Phase 4: Chat UI (chatgpt.com 风)' },
    { title: 'Phase 5: E2E + WALKTHROUGH + 收口' },
  ],
};

// ──────────────────────────────────────────────────────────────────────
// Phase 1 · Wire 全栈 (1 agent)
// ──────────────────────────────────────────────────────────────────────
phase('Phase 1: Wire 全栈');
await agent(
  `Wire fmcg-diagnostic frontend to services/mock-backend so all 5 slices (L1 screening / L2 drilldown / L4 store / board / e2e) hit real HTTP instead of importing mockExt.ts.

Working directory: /Users/liushiyuwin/Documents/aliwm

What exists already (don't redo):
- services/mock-backend — Fastify on :8081, 75/75 tests pass, 8 routes (healthz, screening, topn, rdcat, attribution, stores, board, e2e)
- fmcg-diagnostic — Vite on :5174, all 5 feature slices built, uses src/data/mock.ts and src/data/mockExt.ts as static imports
- .agent/prd/0001-mock-backend.md — original PRD
- .agent/issues/0001-{A..K}.md — 11 spec'd issues (mostly done at code level, just not wired)

Concrete deliverables:
1. vite.config.ts: add server.proxy { '/api': 'http://localhost:8081' }
2. fmcg-diagnostic/src/lib/client.ts: tiny fetch wrapper with JSON + error envelope, uses relative '/api/v1/...'
3. fmcg-diagnostic/src/lib/hooks.ts (new): useScreening / useDrilldown / useStores / useBoard / useE2E / useTopN — each polls the corresponding mock-backend endpoint. Keep loading + error states.
4. Migrate features/screening / features/l2 / features/l4 / features/board / features/e2e to use the hooks. Keep mock.ts / mockExt.ts ONLY for the shared Cell / Severity / classify TYPE exports (not data). Remove the data-side imports.
5. Update services/mock-backend CORS: only allow http://localhost:5174 (currently wildcard, change to allowlist).
6. Verify: start mock-backend in background, run vite dev, curl http://localhost:5174/api/v1/healthz through proxy returns 200, all 5 features render with real fetch (not import).
7. Commit a summary at .agent/issues/0002-A-wire.md (id 0002, follow the same frontmatter shape as 0001-A.md but title 'Wire fmcg-diagnostic frontend to mock-backend').
8. Run services/mock-backend/test and fmcg-diagnostic tsc -b --noEmit; both must pass.

Hard rules:
- DO NOT change mock-backend route signatures.
- DO NOT introduce a new build tool.
- DO NOT add new dependencies to fmcg-diagnostic beyond what package.json already has. If you need something, write it inline.
- Keep existing FT-style design tokens and CSS untouched. Only touch .tsx to swap imports for hooks.
- mock.ts / mockExt.ts stay as TYPE-ONLY modules (verbatimModuleSyntax or \`import type\`).
- After finishing, run \`npm test\` in services/mock-backend and \`cd fmcg-diagnostic && npx tsc -b --noEmit\`. Report test counts and any warnings.

Return: a 10-line summary listing the files touched, the test/TSC results, and any caveats.`,
  { label: 'wire', phase: 'Phase 1: Wire 全栈' }
);

// ──────────────────────────────────────────────────────────────────────
// Phase 2 · Half-automation (1 agent)
// ──────────────────────────────────────────────────────────────────────
phase('Phase 2: Half-automation');
await agent(
  `Add a half-automation layer to fmcg-diagnostic. Half-automation = one-click actions on existing UI elements (cell / Top N item / drilldown page) that fire a real backend call and show a toast — but the user still drives each step. Full-automation (chat box) is Phase 3-4, NOT here.

Working directory: /Users/liushiyuwin/Documents/aliwm

What exists:
- After Phase 1, the 5 slices are wired to mock-backend via /api proxy.
- fmcg-diagnostic uses FT-editorial design tokens. Keep that aesthetic for action palette too — but action palette lives in a small overlay panel, slightly more utilitarian.
- mock-backend already has the read endpoints we need; Phase 2 adds 4 WRITE-shape POST endpoints (results stay in-memory, no DB).

Concrete deliverables:

A. New backend endpoints (services/mock-backend/src/routes/actions.ts, register in src/app.ts):
   - POST /api/v1/workspaces/:ws/actions/export  body: { scope: 'topn'|'rdcat'|'stores', ids: string[] }  -> 202 { job_id: string, status: 'queued', csv_url: string } (csv_url is a stub that returns a fake CSV blob)
   - POST /api/v1/workspaces/:ws/actions/notify  body: { channel: 'dingtalk'|'email', rd: string, category: string, message: string }  -> 202 { ticket_id: string, status: 'sent' }
   - POST /api/v1/workspaces/:ws/actions/route   body: { rd: string, category: string, target: 'D'|'R'|'N' } -> 202 { ticket_id: string, status: 'routed' }
   - GET  /api/v1/workspaces/:ws/actions/:job_id -> 200 { job_id, status, progress, result? }
   Each endpoint validates input with a typed schema, returns 4xx envelope on bad input. Add 6-8 vitest cases in test/actions.test.ts.

B. New client helpers (extend fmcg-diagnostic/src/lib/client.ts):
   - exportAction, notifyExpert, routeAnalysis, getJobStatus

C. New frontend component (fmcg-diagnostic/src/components/ActionPalette.tsx + .css):
   - Props: target (rd, category, severity), context (which page triggered it)
   - 4 buttons: 一键归因 (calls /rd/:rd/category/:category/attribution if not already loaded, jumps to L2), 导出 CSV (calls /actions/export, shows toast on 202), 推送钉钉 (calls /actions/notify, shows toast with ticket_id), 收藏 (calls /actions/route or local state — your call)
   - Visually: small floating panel anchored to the right of the selected cell / Top N row. NOT a modal.
   - Click outside closes. ESC closes. Toast appears bottom-right for 4s.

D. Wire ActionPalette into:
   - features/screening/Screening.tsx (anchor on selected cell)
   - features/screening TopNList (anchor on hovered Top N row)
   - features/l2/Drilldown.tsx (top-right corner button group)
   - features/l4/StoreDiagnose.tsx (table row hover)

E. NotificationCenter (fmcg-diagnostic/src/components/NotificationCenter.tsx + .css):
   - Bottom-right toast stack. Each toast: icon + message + auto-dismiss 4s + click to dismiss.
   - Max 3 stacked; older ones slide up.

F. Commit .agent/issues/0002-B-half-automation.md with title 'Half-automation — ActionPalette + actions endpoint + NotificationCenter'.

Hard rules:
- DO NOT redesign any existing component. The 5 slices keep their FT look. ActionPalette is a SMALL overlay.
- DO NOT introduce a state library. Local useState only.
- DO NOT add a 5th design language; reuse existing tokens.css variables.
- Half-automation MUST be triggered by human click — no auto-run.
- Each action MUST show a toast saying "已发起 X" or "失败:reason". Never silent.
- Action endpoints MUST be idempotent or return clear error envelopes.

Return: 12-line summary listing files touched, vitest count (≥ 6 new test cases), and the smoke-test output (curl each new endpoint with curl example showing the JSON envelope).`,
  { label: 'half-automation', phase: 'Phase 2: Half-automation' }
);

// ──────────────────────────────────────────────────────────────────────
// Phase 3+4 · Chat server + Chat UI (parallel)
// ──────────────────────────────────────────────────────────────────────
phase('Phase 3: Chat Server (agent orchestrator)');
phase('Phase 4: Chat UI (chatgpt.com 风)');
const [chatServerR, chatUiR] = await parallel([
  () => agent(
    `Build the full-automation chat server: an agent orchestrator that turns a Chinese user query into a multi-step tool call sequence and streams back a narrative.

Working directory: /Users/liushiyuwin/Documents/aliwm

Use the /agent-sdk-dev:new-sdk-app skill principles (typed tools, plan/execute/synthesize loop, safe fallback) — but build directly into the existing services/mock-backend Fastify project, do NOT scaffold a new app dir.

Existing endpoints (read-only, all return JSON):
- GET /api/v1/workspaces/:ws/l1/screening?threshold=N
- GET /api/v1/workspaces/:ws/l1/topn?threshold=N&limit=M
- GET /api/v1/workspaces/:ws/rd/:rd/category/:category
- GET /api/v1/workspaces/:ws/rd/:rd/category/:category/attribution?threshold=N
- GET /api/v1/workspaces/:ws/rd/:rd/category/:category/stores?threshold=N
- GET /api/v1/workspaces/:ws/board?threshold=N
- GET /api/v1/workspaces/:ws/e2e?threshold=N

Concrete deliverables:

A. New file services/mock-backend/src/agent/tools.ts:
   Wrap every existing read endpoint as a typed tool with name / description / args schema / handler. The handler accepts a baseUrl (default http://localhost:8081) and fetches the endpoint.

B. New file services/mock-backend/src/agent/intent.ts:
   Deterministic Chinese NL → tool-plan parser (NO LLM call; this is a mock so it's keyword/regex driven but must look smart).
   - Recognize intents: 筛查 / top / 下钻 / 归因 / 单店 / 看板 / 综合 / 解释 (last one asks the synthesizer to narrate)
   - Recognize entities: RD names (8), category names (6), thresholds (95 etc.)
   - Output: a Plan { intent, entities, steps: ToolCall[] }.
   - Include 5 hard-coded demo plans for common phrasings ('为什么 RD-东北 跌了', '给我看下 top 10', '口腔护理全范围怎么样', '华东 洗护发 是不是经销商问题', '做一个综合诊断报告')

C. New file services/mock-backend/src/agent/orchestrator.ts:
   ReAct-style loop (max 4 steps): execute step → observe response → decide next step → terminate. Stops early when plan is satisfied or when a tool returns empty/error.

D. New file services/mock-backend/src/agent/narrator.ts:
   Given tool outputs and the original query, synthesize a Chinese answer (2-4 short paragraphs). Use templates keyed by intent + a few hand-written example narratives (lives in narrator.ts). NOT an LLM call.

E. New file services/mock-backend/src/routes/chat.ts:
   - POST /api/v1/workspaces/:ws/chat  body: { message: string, history?: ChatTurn[] } -> 200 { reply: string, steps: ToolCall[], citations: { endpoint: string, summary: string }[] }
   - GET  /api/v1/workspaces/:ws/chat/stream?message=...  -> SSE: 'event: step\\ndata: {...}' x N, then 'event: reply\\ndata: {...}', then 'event: end\\ndata: {}\\n\\n'
   Register in src/app.ts.

F. Tests (services/mock-backend/test/chat.test.ts):
   - 5 demo query → response shape sanity (reply is non-empty Chinese; steps[] length > 0; citations[] has at least one entry).
   - SSE endpoint streams at least 2 events.
   - Unknown intent returns a graceful fallback reply ('暂不支持的查询，请试试 top 10 / 华东口腔护理 / 综合诊断').
   - Bad input returns 400 envelope.

G. Commit .agent/issues/0002-C-chat-server.md with the same frontmatter shape.

Hard rules:
- The chat server MUST work without any external LLM. Fully deterministic from seed input.
- Tool handlers MUST tolerate tool-call failure (return { error: 'tool_failed', reason } instead of crashing the orchestrator).
- Plan limit: max 4 steps. After 4, return whatever we have + a note '已尽力分析'.
- Chat history (if provided) MUST be respected: if the user says '然后呢' after a top-10 query, the next step should drill into the top item, not re-screening.
- The narrative MUST cite the underlying endpoint in 'citations' (e.g. /l1/screening — 找到 12 个危险区).
- Reply language MUST match input language (Chinese query → Chinese reply).

Return: 12-line summary listing files, vitest count (≥ 8 new tests), and 2-3 example curl invocations with their full responses.`,
    { label: 'chat-server', phase: 'Phase 3: Chat Server (agent orchestrator)' }
  ),
  () => agent(
    `Build the full-automation chat UI: a chatgpt.com-style chat panel anchored bottom-right of fmcg-diagnostic, sending queries to the Phase 3 chat server, rendering responses with embedded mini-views.

Working directory: /Users/liushiyuwin/Documents/aliwm

The Phase 3 chat server is being built in parallel — design the UI against the contract:
- POST /api/v1/workspaces/demo/chat  body { message, history } -> { reply, steps[], citations[] }
- GET  /api/v1/workspaces/demo/chat/stream?message=...  -> SSE

Use /frontend-design:frontend-design skill principles. CRITICAL: the chat panel's visual language MUST deliberately differ from the FT-editorial main canvas — chat is utilitarian, low density, generous whitespace, big input box, soft shadows, no serif. The point is: in the same browser window, two products co-exist. The main canvas = "magazine", the chat = "console".

Concrete deliverables:

A. fmcg-diagnostic/src/components/chat/ChatLauncher.tsx + .css:
   - Bottom-right 56x56 floating button (chat bubble icon). Always visible on every route.
   - Hover: subtle lift + tooltip 'AI 诊断助手 · 全自动模式'.
   - Click: expands panel.

B. fmcg-diagnostic/src/components/chat/ChatPanel.tsx + .css:
   - Right-side drawer, 420px wide, full viewport height, slide in from right with 200ms ease.
   - Header: 'AI 诊断助手 · 全自动' + close button.
   - Body: scrollable message list.
   - Footer: multiline input (auto-grow up to 4 lines), send button, '停止' button when streaming.
   - Below input: 5 suggested prompts as chips (one click fills input): '为什么 RD-东北 跌了' / '给我看下 top 10' / '口腔护理全范围怎么样' / '华东洗护发是经销商问题吗' / '出一份综合诊断报告'

C. fmcg-diagnostic/src/components/chat/ChatMessage.tsx:
   - User bubble: right-aligned, neutral grey background, monospace timestamp.
   - Assistant bubble: left-aligned, white background with soft border. Reply text in body. Below reply, a '步骤' expandable showing the steps[] (each step: '调用 /l1/screening → 48 cells'). Below that, '引用' expandable showing citations[].
   - When a citation references a specific RD×Cat combo or top-N, embed a '在主画布打开' link that navigates to the matching slice (use the same navigate() App.tsx already exposes).

D. fmcg-diagnostic/src/components/chat/useChatStream.ts:
   - send(message) → fetch SSE → accumulate steps + reply + citations as they arrive.
   - Returns { messages, send, isStreaming, abort }.
   - On error, show '暂时连不上诊断后台，请稍后再试' inline.

E. Wire ChatLauncher into App.tsx so it renders on every route.

F. Visual reference: think chatgpt.com's clean light mode — generous line-height (1.6), 14px body, 13px chips, 28px input padding, #f7f7f8 chip background, #10a37f accent (the same ChatGPT green — INTENTIONALLY mimic to make the 'full-automation mode' legible as 'this is the chatgpt part'). Do not use any Tailwind / shadcn. Hand-written CSS using the existing tokens.css variables where they fit, but add new chat-specific vars in tokens.css under a [data-chat-scope] block.

G. Commit .agent/issues/0002-D-chat-ui.md with the same frontmatter shape.

Hard rules:
- DO NOT use react-router. The existing app uses useState<Route>; reuse the same pattern for cross-canvas navigation.
- DO NOT add new dependencies. Hand-roll the SSE parsing (use fetch + ReadableStream + TextDecoder).
- Chat panel MUST persist across route changes (lives in App.tsx, not inside any feature).
- Message history MUST survive panel close/reopen within a session (local useState in App.tsx).
- Streaming MUST show a typing indicator (3 animated dots) until first token arrives.
- The '在主画布打开' link MUST close the chat panel so the user can see the main canvas change.

Return: 12-line summary listing files, the exact CSS variable names you added, and a 6-step manual smoke test (click chat → type → see steps → open in main canvas → close → reopen sees history).`,
    { label: 'chat-ui', phase: 'Phase 4: Chat UI (chatgpt.com 风)' }
  ),
]);

// ──────────────────────────────────────────────────────────────────────
// Phase 5 · E2E + WALKTHROUGH + 收口 (1 agent)
// ──────────────────────────────────────────────────────────────────────
phase('Phase 5: E2E + WALKTHROUGH + 收口');
await agent(
  `End-to-end verify the full deliverable and ship-ready WALKTHROUGH.

Working directory: /Users/liushiyuwin/Documents/aliwm

Use the /webapp-testing skill (Playwright) for E2E. Use pair-chrome (via /pair-chrome skill) for the pop-open step — DO NOT use 'open -na Google Chrome' directly, the pair-chrome rule is mandatory.

Concrete deliverables:

A. Smoke:
   - cd services/mock-backend && npm test — must be green
   - cd fmcg-diagnostic && npx tsc -b --noEmit — must be green
   - Start both servers in background, curl /healthz and /api/v1/healthz through proxy, both 200.

B. E2E (Playwright via /webapp-testing):
   - Open http://localhost:5174 (use pair-chrome pop-open at the end so the user can poke).
   - Scenario 1: Scene select → 常规诊断 → Screening. Confirm heatmap renders 48 cells.
   - Scenario 2: Click a danger cell (RD-东北 × 洗护发). Confirm drilldown (L2) loads.
   - Scenario 3: From L2, click '进单店' → L4 loads with 6 stores. Confirm D-S-P-M verdicts.
   - Scenario 4: Back to scenes → 综合看板 → Board renders RD×Category Top indicators.
   - Scenario 5: Open chat panel (bottom-right). Type '为什么 RD-东北 跌了'. Wait for streaming. Confirm reply contains at least one citation. Click '在主画布打开' on the first citation. Confirm main canvas navigates.
   - Scenario 6: Half-automation — click a Top N item, click '导出 CSV' from ActionPalette. Confirm toast appears.
   - Take 6 screenshots, save at .agent/e2e/screenshots/scenario-{1..6}.png.

C. Update fmcg-diagnostic/WALKTHROUGH.md to v0.5.0:
   - Add 走查路径 for L2 / L4 / Board / E2E (each ~30s demo).
   - Add 半自动演示 (ActionPalette): '在 Top N 上点导出 → 后端收到 → toast 弹出'.
   - Add 全自动演示 (chat panel): '点右下气泡 → 打字 → 看步骤流出 → 在主画布打开'.
   - Add the new 想问业务专家 5 个问题 for the half/full layers.
   - Add 文件树更新 (chat/, ActionPalette, NotificationCenter, useChatStream, etc.)

D. Run the audit greps from .agent/issues/0001-K against the now-larger codebase (extended to include half-automation + chat server + chat UI). Note any drift.

E. Final summary at .agent/issues/0002-E-e2e.md (id 0002, follow 0001 frontmatter shape):
   - test count (vitest + tsc)
   - E2E scenario pass/fail
   - files added/modified since Phase 0
   - one-line "ready for business expert review" status

F. Pop-open: use the pair-chrome skill to open http://localhost:5174 in the paired Chrome so the user can click around. The user must run \`! pair-chrome pop-open http://localhost:5174\` themselves OR you suggest it in the final message — do NOT spawn another Chrome.

Hard rules:
- DO NOT skip the E2E. Each scenario must have a screenshot committed to .agent/e2e/screenshots/.
- DO NOT auto-clean git worktrees.
- DO NOT use 'open -na Google Chrome' — use pair-chrome.
- The final assistant message MUST include: (a) the WALKTHROUGH.md diff summary, (b) the E2E pass count, (c) the suggested pair-chrome command, (d) the URL the user should open.

Return: 15-line final report covering smoke / E2E / WALKTHROUGH / audit / pop-open readiness. Include a one-paragraph "business expert review kickoff" script the user can paste to the customer.`,
  { label: 'e2e-walkthrough', phase: 'Phase 5: E2E + WALKTHROUGH + 收口' }
);

return {
  ok: true,
  phases: [
    'Phase 1: Wire 全栈',
    'Phase 2: Half-automation',
    'Phase 3: Chat Server',
    'Phase 4: Chat UI',
    'Phase 5: E2E + WALKTHROUGH + 收口',
  ],
  chatServerR,
  chatUiR,
};