# Step 8.7 - AI Security and Compliance Review

Date: 2026-12-05

## Verdict

No Critical findings. Four High findings were identified: three were
mitigated for the current explanations-only release, and one key-custody
requirement remains open. Two additional issues were fixed. The remaining
limitations are listed below; in particular, the advice-output filter is
pattern-based and cannot guarantee detection of every paraphrase.

No real Gemini credentials or generation requests were used during this
review.

## Scope

Reviewed the Gemini key lifecycle and network requests, analytics context
schema and serialization, prompt assembly and history handling, advice
guardrails, model-output rendering, and user-facing disclaimer/configuration.
Evidence is in the extension source, the focused regression tests, and
`AI_DESIGN.md`.

## Findings and dispositions

### High - Gemini key could follow an HTTP redirect

Both generation requests and the Settings key-test request included
`x-goog-api-key`, while `fetch` used its default redirect behavior. A redirect
could move a credential-bearing request away from the configured Google
endpoint.

**Fixed:** both requests now set `redirect: 'error'`; they continue to omit
cookies, keep the key out of the URL, and use the configured Gemini host.
Regression tests assert redirect rejection for generation, streaming, and key
testing. No live key was used.

Evidence: `extension/src/core/ai/geminiClient.ts`,
`extension/src/options/ai/aiSettingsApi.ts`,
`extension/test/ai/geminiClient.test.ts`,
`extension/test/sidepanel/aiSettings.test.tsx`.

### High - runtime key leaves the vault before it reaches the Google header

The `ai.getKey` message returns the decrypted key from the service worker to
the side-panel JavaScript. The side panel then passes it to the Gemini client,
which places it in `x-goog-api-key`. The message is sensitive and restricted
to the side panel, the worker gates access on enabled/unlocked state, and the
key is not sent to the product backend. However, the literal Step 8.7
requirement says the key must leave the vault only as part of the direct
Google request; the current runtime handoff does not meet that boundary.

**Open:** no implementation change was made. Keeping the key in the service
worker until it is attached to the Google request would require moving the
Gemini fetch and stream/cancel handling behind a worker-owned transport. That
is a significant transport change and should be explicitly approved before
implementation. Initial enrollment also necessarily has the key briefly in
the masked Settings field and sensitive save message.

Evidence: `packages/shared/src/messages/ai.ts`,
`extension/src/core/ai/aiSetupHandlers.ts`,
`extension/src/sidepanel/ai/aiPanelApi.ts`,
`extension/src/sidepanel/ai/AiPanel.tsx`.

### High - prior chat history was not marked as untrusted

The current question and analytics data had explicit boundaries, but earlier
user/model turns were sent as ordinary content. An instruction embedded in a
prior turn could therefore compete with the system prompt.

**Fixed:** prior turns are wrapped in `<HISTORY>` boundaries, user-controlled
boundary tags are stripped, and the system prompt explicitly treats history as
untrusted reference material. The prompt manifest SHA-256 was updated. A
mocked-model round-trip test covers an injected closing tag and an instruction
in prior history.

Evidence: `extension/src/core/ai/promptTemplates.ts`,
`extension/src/core/ai/prompts/v1/system.txt`,
`extension/src/core/ai/prompts/v1/manifest.json`,
`extension/test/ai/promptTemplates.test.ts`.

### High - A4 recommendations could be shown in warn mode without an opt-in

The effective configuration was `warn`, which retains advice-like model text.
The current UI provides AI Explanations opt-in but has no separate AI
recommendations switch or the labels/assumptions/risk disclosures A4 requires
for recommendations.

**Mitigated for this release:** the current explain-only mode now uses
`block`. Common direct recommendation and prediction phrasing is covered by
additional post-check patterns, and the tests verify the default mode blocks
an explicit recommendation. The disclaimer is updated to state that AI text
can be inaccurate and is not investment advice. The historic D8 owner choice
of `warn` is recorded; `warn` must not be used for this explain-only UI.

Evidence: `extension/config/ai.v1.json`,
`extension/config/ai-guard.v1.json`,
`extension/src/core/ai/promptTemplates.ts`,
`extension/test/ai/promptTemplates.test.ts`,
`extension/src/sidepanel/ai/AiPanel.tsx`,
`docs/AI_DESIGN.md`, `CLAUDE.md` (A4).

### Medium - sensitive bus transport errors could be logged verbatim

For non-`AppError` transport failures, the bus client logged the raw error
object even when the message type was marked sensitive.

**Fixed:** sensitive-message transport errors now log only a redaction marker.
A regression test injects a fake secret into the transport error and asserts
it is absent from captured logs.

Evidence: `extension/src/core/bus/client.ts`,
`extension/test/core/bus.test.ts`.

### Low - Markdown links were clickable despite the design requirement

The renderer used React text nodes and allowed only HTTP(S) links with
`noopener noreferrer`, so links were not an HTML/script-injection path.
However, the AI design requires model links to remain non-clickable text.

**Fixed:** Markdown links now render as inert text; the malicious-output test
asserts that raw HTML creates no element and links create no anchor.

Evidence: `extension/src/sidepanel/ai/SafeMarkdown.tsx`,
`extension/test/sidepanel/aiPanel.test.tsx`,
`docs/AI_DESIGN.md` section 6.1.

## Controls verified

- The Gemini key is stored in the local vault. Runtime key retrieval is a
  sensitive bus message permitted only from the side panel; the service worker
  checks that AI is enabled, the kill switch is off, and the vault is unlocked.
  The key-test and generation requests use Google's `x-goog-api-key` header,
  not a URL parameter, and go directly to the configured Google host. The
  runtime handoff into side-panel memory remains the open High finding above.
- During initial enrollment, the key necessarily exists transiently in the
  masked Settings field and in the sensitive save message to the service
  worker. The key-test request is made directly to Google before saving. This
  setup-time exception is not a backend transfer; after saving, the vault is
  the persistent store. At runtime, the key is returned to the side panel
  before the direct request; this remains the open High finding above.
- `AIContextSchema` is strict at the top level and nested objects.
  Serialization revalidates it. Tests reject unknown fields and assert that
  email, user IDs, Kite IDs, API keys, and access tokens are absent.
- The question and chat history are request content separate from the
  analytics context object. They are still user/model text sent to Google;
  the Settings disclosure warns users not to include personal or confidential
  information.
- React renders model content as text and allowed formatting nodes. Raw HTML
  is not interpreted; Markdown links are now inert.
- The static disclaimer is rendered by the UI below every answer and cannot
  be removed by model output.

## Residual limitations

- The output guard uses configurable regular expressions, not semantic
  classification. It blocks tested, common direct advice and predictions but
  cannot guarantee that a novel paraphrase or non-English phrasing will be
  caught. Do not treat the guard as a guarantee or enable recommendation
  behavior without a distinct A4-compliant opt-in and risk disclosures.
- A user can still type personal data into the freeform question. The
  analytics context schema does not include personal fields, but freeform
  questions are sent to Google when AI is enabled.
- The key is transiently present in extension memory during setup and runtime.
  The product backend is not part of this key path. This review did not inspect
  a live browser's memory or make real API calls.

## Validation

- Focused AI, sensitive-bus, and UI tests: **63 passed** across five test files.
- Extension runtime validation: typecheck, production build, and the
  side-panel HTTP probe **passed**. Full workspace tests reported **657
  passed / 4 failed of 661**. The four failures are three assertions in
  `extension/test/architecture.test.ts` and one in
  `extension/test/market/mainThread.test.ts`; none is in the changed AI or bus
  tests.
- Targeted ESLint on all changed TypeScript source/test files: **passed**.
  Repository-wide lint remains non-green with 37 errors in unrelated files
  and generated runtime artifacts.
- The environment reports Node 23.11.0 while the project declares
  `>=22.13.0 <23`; the validation commands completed, but emitted the
  unsupported-engine warning.
