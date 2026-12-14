# @koinos/ui

React 19 + Vite 6 single page app. The standalone build is `dist/standalone`; the Forge build is `dist-forge`.

Imports `@koinos/contracts` only among workspace packages (02); `@forge/bridge` only in Forge code. Every response is parsed with the contract schema.

## Screens (S0)

`/login`, `/invite#<token>`, `/home` (the Home room chat), `/rooms/:roomId`, and a not-found page. `src/routes.tsx` is an append-only registry.

## Places and people (S2c)

`/reset#<token>`, `/inbox`, `/houses/:houseId`, `/admin?tab=people|houses`. Home shows the inbox top 5, tasks, handoffs and places beside the chat; the nav lists each House with its rooms (ask-only rooms marked) and the header bell shows unread and P0 counts. Room side panels register in `src/room/panels/index.ts` (`members`, `audit`, `tasks`). `src/api/places.ts` holds the query hooks over `ApiClient.call`; one-time links (`src/admin/once-link.ts`) live in component state only (DN-1). `e2e/places.spec.ts` is local only; its header lists the environment.

## Room chat (S1d)

`src/chat/`: the composer's agent picker (`@name` or up to 3 toggles; Home adds "about room"), reply chips per addressed agent (`reply-state.ts`), agent answers attached under their question (`attach.ts`), and "Why?" (`WhyPanel.tsx`, provenance with the hidden-source count). `src/api/chat-queries.ts` rebuilds chips from the room feed's `reply_request.<state>` events and refreshes open "Why?" panels on `run.*` events. `e2e/agent-turn.spec.ts` waits for S1c (compose with the fake provider).

Message layout (#106, Slack style): every message is left-aligned and full width (no bubbles) in a row with a 36 px avatar gutter, then bold name, labels and time on one line, then the text. `group.ts` (`continuesGroup`) groups the same author within 5 minutes on the same day with nothing between (chips, answers, labels): later rows drop the avatar and header, keep the name as `sr-only` text and show the time in the gutter on hover or focus. `MESSAGE_ACTIONS` entries with `placement: 'toolbar'` (Record decision) render in a toolbar at the row's top right, shown on hover, on focus within and always on touch (`hover: none`); it stays in the tab order (opacity, not `display`). Advisory notes and "Record?" stay in the flow. Answers sit in an indented thread with a left line and "Answer to <requester>"; reply chips align with the text. Only the body is a `<p>` inside `data-testid="message"` (`e2e/skeleton.spec.ts` reads those). Composer: `composer-keys.ts` (`decideKey`) is the pure key rule: Enter sends and never inserts a newline, Shift+Enter adds one, nothing during IME composition; with the @ list open Up and Down move, Enter or Tab picks, Escape closes, and a fully typed name sends (`listbox` with `aria-activedescendant`). Scrolling: `scroll.ts`; the list follows a new message only when the viewer was within 80 px of the bottom or sent it, else it shows "Jump to latest". The Playwright check is step 3b of `e2e/journey.spec.ts`.

## Behaviour

- `src/api/client.ts`: one `ApiClient` interface and its `fetch` implementation (cookie credentials, `X-Koinos-Csrf: 1` on mutations, error envelope to a typed `ApiError`).
- `src/lib/poll.ts`: room feed every 2 s visible, 15 s hidden; back off 2, 4, 8, 16, 30 s; "Reconnecting..." after two failures; a 404 stops polling (10 §5).
- `src/lib/merge-feed.ts`: merges by `seq`, ignores redelivery. Messages render in server order.
- `src/lib/command-key.ts`: one uuid v7 `commandKey` per user action, reused when the same click is retried (INV-24). Mutations are not optimistic.

## Forge build (S3b)

`vite build --mode forge` builds `dist-forge` with entry `src/forge/main.tsx`; `scripts/check-forge-dist.mjs` (run by `build`) checks relative assets and no remote script.

- `src/api/forge-client.ts`: the same `ApiClient` over `invokeRemote` (`/api/v1` paths, no CSRF header, no `fetch`); the route table is shared with the fetch client through `createClient` in `client.ts`.
- `src/forge/history.ts`: syncs the memory router with `view.createHistory()` (deep links, no echo loop).
- `src/routes.tsx`: `standaloneOnly` routes (login, invite; later reset and link) are left out of `appRoutes('forge')`.
- `src/lib/open-external.ts`: `<a target=_blank>` standalone, `router.open()` in Forge. The Shell hides sign-out in Forge and never redirects to `/login`.
- `src/sends/`: the Send card (`SendCard.tsx`, pure `card-state.ts`), the P0 bar for unknown outcomes (`P0Bar.tsx`, pure `p0.ts`; no dismiss, mounted in the Shell) and the Send again dialog. Buttons come only from `ActionDto.viewer`; nothing resends on its own (D19).
- `src/screens/Draft.tsx` (`/rooms/:roomId/artifacts/:artifactId`) and `ActionRedirect.tsx` (`/actions/:actionId`); the Room `drafts` panel; `src/room/event-renderers/index.ts`, an append-only registry of inline event lines by kind.

## Dev

`pnpm dev` serves on `http://localhost:5173` and proxies `/api` to web on `http://localhost:3000`. Set `KOINOS_PUBLIC_URL=http://localhost:5173` so the CSRF `Origin` check passes and invite links point at Vite.

The browser test lives in `/e2e` (`pnpm test:e2e`); see `e2e/skeleton.spec.ts` for its environment.

Tasks (S5c): the `tasks` room panel is the board (`tasks/task-view.ts` groups by status and words the banners and "Queued for <lead>: ..."), `/tasks/:taskId` is the Task page with `JiraIssueCard` mounted, and Home "My tasks" links to it (`/home#my-tasks`). Buttons come only from `TaskDto.viewerCan` and `TaskListDto.canCreate`; the client never derives authority. The `task.reported` result card is an entry in the append-only event-renderer registry (`src/room/event-renderers/index.ts`), shown under the messages by `TimelineEvents`. `e2e/tasks.spec.ts` is local only; its header lists the environment (the agent path needs a `docker exec psql` target to insert disposable agents).

## Judgments (S12b)

`src/judgments/`: `feed.ts` folds the room feed's `judgment.decided` and `judgment.dismissed` events into the active advisories by subject (decided minus dismissed; a redelivered event changes nothing; anything below P 0.95 or without a warning to show is ignored). `api/judgments.ts` fills that fold from the same room feed poll (no new GET) and holds the dismiss mutation (`POST /judgments/:id/dismiss`, room-wide). `AdvisoryNote` ("Advisory · May conflict with <key> vN", yellow, never styled as a state) mounts on agent messages (`chat/message-actions`), the Draft head revision and the Task page. `RecordChip` ("Record?") mounts on people's messages for the author and for members whose `myRoles` include `decision_authority` (server fields); it opens `RecordDecisionDialog` prefilled and never records by itself. With the provider down no event exists, so nothing shows. `e2e/judgments.spec.ts` is local only and drives the real engine path (worker `judgment.evaluate`, the gateway route, the fake providers started by `packages/testkit/src/fake-systemone-bin.ts`); its header lists the environment. "Record?" reads `MessageDto.viewerCan.recordDecision` from the server; the UI derives no authority.

Settings (S11a): `settings/PatSection.tsx` creates, lists and revokes personal access tokens and shows the `claude mcp add` line and `.mcp.json` block (`settings/mcp-config.ts`). The secret is component state only, shown once; a replay says to create a new token. Revoke appears only for a token the server lists as neither revoked nor expired (`settings/pat-rows.ts`).

## Demo mode (S13c)

`src/lib/persona.ts` holds the pure rules: switcher labels ("You (<real name>, as Asha)", "<name> · Simulated"), the amber bar text of 10 §7 (shown whenever the session's actor is not the real principal, so it follows the server on every screen), and which parts show. `shell/PersonaSwitcher.tsx` and the Admin `demo` tab follow `SessionDto.personaSwitchAvailable` (the tab also `demoSetupAvailable`); `shell/DemoBadge.tsx` follows `workspace.demoMode` for everyone. Switching refetches every query (`api/demo.ts`): standalone calls `POST /demo/act-as`; the Forge build keeps the persona in memory (`api/persona-store.ts`), sends it as `X-Koinos-Act-As` and drops it on a 404. Whether `invokeRemote` forwards that custom header has not been verified live. Send buttons stay driven by `ActionDto.viewer`, which the server sets false for a persona; the UI derives no authority. The Admin demo tab explains that setup cannot be undone and labels "Drop the next Jira reply" as an injected demo fault; its "Armed" state is component state only. `e2e/demo.spec.ts` is local only; its header lists the environment.

## Control UI (S8c)

`src/control/`: `control-bar.ts` words the 10 §4.5 bar from server fields only (`RoomDto`/`TaskDto` `controller` and `viewerCan.offerControl`, `HandoffDto.viewerCan`); `ControlBar.tsx` mounts in the room header and on the Task page; `OfferDialog.tsx` offers a lease or transfer with the generation the page shows; `TransferBanner.tsx` lists what a `pending_checkpoint` transfer waits for and stops live attempts through `POST /tasks/:id/stop`. `stale-generation.ts` turns a `409 stale_generation` into "Control changed" (nothing typed is lost; queries reload). `/handoffs/:handoffId` is the Handoff offer screen; accept sends the offer's own `expectedGeneration`. The composer shows "Agents answer you read-only" from `RoomDto.viewerCan.control`, and agent messages from a read-only run carry the `Read-only` label. A send card says "Approval retired · transfer · needs fresh approval" and offers Approve only when the server allows it (D15). `e2e/handoffs.spec.ts` is local only; its header lists the environment. Not built: the "<person> now leads this room" feed line (the event carries ids only).

## Design system (UI redesign, #86)

Light and dark; tokens are CSS variables in `src/styles.css` (`@theme static` for light, `:root[data-theme='dark']` redefines the same names). Never edit `styles.css` outside a design-system slice, and never hand-roll a second button, card or badge: import from `src/ui` (`index.ts`).

**Tokens (Tailwind utilities).** Surfaces `bg-app` (page background of full pages), `bg-surface` (cards), `bg-sunken` (insets and chips), `border-line` (dividers), `border-field-line` (inputs, 3:1). Region tokens, each with a `border-line` to its neighbour: `bg-header` (app header, room header and tabs), `bg-sidebar`, `bg-chat` (message area), `bg-composer`, `bg-panel` and `bg-panel-head` (room side panel), `bg-rail` (Home's right column). Text `text-ink-strong`, `text-ink`, `text-ink-muted`. One accent hue: `accent`, `accent-strong`, `accent-soft`, `accent-ink`. Tones `info`, `success`, `warning`, `danger`, each `-soft` background and `-ink` text (danger also solid `danger`). Text on a solid fill is `text-on-accent`, `text-on-danger`, `text-on-p0`, `text-on-agent`. Fixed-meaning tokens: `agent` (avatar), `advisory-*` (yellow), `amber-*` (the persona bar), `p0` and `p0-ok` (P0 bar red and its resolved green), `scrim` (behind the drawer). Never use `text-white`, palette classes or hex in a component. Radii `rounded-control` 8, `rounded-card` 12, `rounded-container` 16 (outer = inner + padding). Elevation `shadow-border`, `shadow-border-hover`, `shadow-raised` (popovers, dialogs); a shadow ring keeps `border border-transparent`. Easing `ease-out`, `ease-in-out`, `ease-drawer` (the animate skill's curves). Font is the system UI stack.

**Primitives.** `Button` (`primary|secondary|ghost|danger`, `sm|md`, `static`, `loading` keeps the label), `IconButton` (`label` becomes `aria-label`), `Card`/`Panel`, `Badge` (`tone`), `Avatar` (`person|agent|system`; decorative, the name and label are text beside it), `EmptyState`, `Spinner`, `SectionHeader`, `tabListClass`/`tabClass` for link tabs, `Field`/`Input`/`Textarea`/`Select` (native select; borders stay on inputs), `cx`. All take `className` and any native props; `ref` is a normal prop in React 19. Modal dialogs: native `<dialog className="koinos-dialog">` (fade and scale 0.96 to 1 in 200 ms, exit 150 ms, opacity only under reduced motion).

**Icons.** `lucide-react` only, `size={16}`, `absoluteStrokeWidth`, `strokeWidth` 1.5 beside regular text and 2 beside medium or semibold, `aria-hidden` when a text name sits beside it.

**Motion rules.** Press scale 0.96 over 150 ms, only on `enabled:` buttons and behind `motion-safe:`. Hover transitions name `background-color`, `color` or `box-shadow` only, 150 ms at most. No animation on nav, tab switches or keystrokes. Any movement, scale or blur is `motion-safe:`; reduced motion is opacity only. Never `transition-all`. Scrollable panels, menus and dialogs get `overscroll-contain`.

**Keep when restyling.** Every `data-testid`, accessible name and spec wording; a new accessible name must avoid the reserved words listed in issue #86.

**Theme (#105).** `src/theme/`: `theme.ts` (pure preference rules), `store.ts` (`initTheme()` runs before the first render in `main.tsx` and `forge/main.tsx`, storage through `help/storage.ts`, live OS follow, transitions suppressed for the switch), `ThemeToggle` (header), `AppearanceSection` (Settings), `contrast.test.ts` (computes WCAG ratios from the token values in both themes: body text 4.5:1 on every region, input borders 3:1). Changing a token value means the test re-checks it.

**Small screens (#105).** Below `lg` (1024 px) the sidebar is a drawer (`shell/Nav.tsx` with `Shell.tsx`: `--ease-drawer`, `inert` while closed, focus in and back); the room side panel covers the chat (`room/RoomSide.tsx`); Home's panels toggle (`screens/Home.tsx`). Logo: `ui/Logo.tsx` and `public/favicon.svg`.

**Identity colours (#119).** `src/identity/`: `assign.ts` is the pure rule. A principal's base slot is a hash of its id (ten hues; agents also one of four patterns). `resolveRoom` walks the room's members (and master) in id order, people and agents separately, and moves a taken slot three on, so no two people share a colour until ten are used and no two agents share hue and pattern until forty; a later (larger) id never moves an earlier member. `RoomIdentity` (mounted in `RoomFrame` and Home's chat) provides the result by context; `Avatar id=...`, `IdName` and `useIdentity` read it and fall back to the base slot outside a room or for someone who left. Tokens `--color-id-1` ... `-10` (`-soft`, `-pattern`) live in both themes in `styles.css`, with the `.id-tex-0..3` gradient classes (stripes, dots, grid, crosshatch); `theme/contrast.test.ts` checks every name colour on the chat, sunken, surface, panel, soft and pattern colours. People are solid (round, soft fill, coloured initials and name); agents are textured (rounded square, name label, 4 px strip left of the text). Labels, shapes and the sparkle mark stay, so colour is never the only cue. Keep names one plain text node.

## Help (UI redesign, #90)

`src/help/`: the Help center (`Help.tsx`, routes `/help` and `/help/:topic` in both builds), static content from docs/spec (`content.ts`; `glossary.ts` is the 01 table verbatim), the client search (`search.ts`), the tour (`tour-steps.ts` holds the 8 steps and the pure reducer and route resolver; `TourProvider.tsx` is mounted in the Shell and draws the floating card), `WelcomeCard`, `InfoTip` and `storage.ts` (a `localStorage` wrapper that falls back to memory). Import from `help/index.ts`.

- Tour targets are `data-tour` attributes: `nav-home`, `nav-houses`, `inbox`, `help` (Nav), `composer` (the composer input row in `chat/Composer.tsx`), `room-tabs` (the tab row in `room/RoomSide.tsx`), `task-board` (the tasks panel root) and `send-card` (`sends/SendCard.tsx`). A missing target still shows the step text. The tour marks its target with `data-tour-active` (outline in `help/help.css`); it never covers or blocks the page. `tour-placement.ts` (`cardPosition`) anchors the card to its target (below it in the upper half of the viewport, above it otherwise, clamped with a 16 px margin) and, with no target, keeps it bottom-right above a visible composer.
- Plain words: every topic and guide in `content.ts` opens with one "In short: ..." sentence (checked by `help.test.ts`), then the detail from the spec. `agent-roles` covers agent roles, helpers and tools (D24).
- Mounted: `<WelcomeCard />` at the top of Home's chat column (inline, above the chat). `InfoTip` sits beside the title of Room (`RoomFrame` header), Task, Draft, House, Inbox, Settings and Admin, and beside the title of each room panel (set per panel in `room/panels/index.ts` via `info`). `screen` becomes `aria-label="About <screen>"`, `topic` is a slug in `content.ts`. Keep the `screen` name free of the reserved words in the Design system section (Playwright substring match, case-insensitive, so also avoid words like "operate" or "address"), for example "About this page" rather than "About Task".
- Full-page screens (Inbox, House, Settings, Admin, Task, Draft) share one container: `mx-auto w-full max-w-4xl p-6`.
- Nothing opens by itself.

Agents (S15): `src/agents/` mounts the Agents list in the room members panel (`AgentsList`), the House roster (`HouseRoster`), the agent card and the Add agent and Edit form, all on the design system (#107). The form shows template, name and duty first and keeps tools, accepts, model route and team under "Advanced" (same defaults). `agents/labels.ts` gives each tool, task kind and route a plain label and one line from docs/spec 07 and 08, with the identifier shown beside it; an unknown identifier falls back to itself. The Members panel lists people once and agents only in the Agents section (`AgentsList` takes a `membership` render prop for their access and roles); roles are badges worded by `room/panels/role-labels.ts` (01) and edited behind "Edit roles" (`MemberRoles.tsx`). Tasks and Drafts show the list first; "New task" and "New draft" open the form, which closes after success, and an empty list carries the button when the server allows it. Panel tabs follow 10 section 2: tasks, drafts, decisions, releases, members, audit. e2e specs click the New task or New draft button before filling the form.

Answers (#108): `chat/attach.ts` also builds `arrivals` (a line where an answer arrived when top-level messages came in after its question) and `quoteOf` (one-line quote, about 80 characters). The arrival line is `data-testid="answer-arrival"`, never `message` or `answer`.
