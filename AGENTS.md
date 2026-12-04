# Orca Framework

This repo is the Orca agent framework — composable tools for AI-assisted software development.

## What This Repo Contains

- `framework/` — the framework files (seed, perspectives, one-shot mode, tools), installed into projects as `.orca/`
- `docs/` — Framework design documentation
- `.claude/skills/` — Claude Code skills; `install-orca` lists the ones installed into projects
- `cli/` — the `orca` command (TypeScript, compiled with Bun) that runs on the Mac and manages project containers; `make help` lists its build and test tasks. `make check` runs every test that runs here (unit, React, browser); the end-to-end tests (`cli/test/e2e/`) run in CI, on Docker and on Podman
- Docker/bash infrastructure — `Dockerfile`, `orca-migrate.sh`, etc.
- `container-features.md` — everything orca adds to a project's container (at creation, and every time); a test checks it names every feature and mount in the code

## How `cli/` is built

Each thing is done one way, in the module that owns it; `cli/test/unit/architecture.test.ts` enforces most of this. Its principles hold as long as the design does; which module owns what is today's design. A change that merely goes around an owner should use it; when the design itself should change, change the rule on purpose and say why.

- **Layers**: `shared/` < core (`cli/*.ts`) < `ui/` < `commands/` < `server/` < the entry point (`orca.ts`); a module imports only from its own layer or below, and nothing imports back around in a cycle. `web/` runs in the browser: it takes values only from itself and `shared/`, which is why `shared/` is pure (no runtime of any kind). `shared/` holds the dashboard's contract (the shapes it sends, `views.ts`, which the server converts its model to, and the route table, `routes.ts`), the kinds of thing orca tells the user (`kinds.ts`, types only), and rules both sides apply (`project.ts`); never wording, which each side phrases its own way.
- **Owners**: the runtime is reached only through the box interface (`boxes.ts`, `ctx.boxes`): every operation orca asks of what runs its boxes, in orca's terms (make, start, stop, run a command, open a terminal, read a home, networks, images, what it has and uses). Each runtime is an adapter to it, an entry in `runtimes/index.ts`'s list (Docker Desktop, the default; Podman), and only the adapters make a runtime's commands: those that speak Docker's API share `runtimes/engine.ts`, which alone calls `docker.ts` (`docker()` for what must succeed, `probe()` for questions, `attach()` for a terminal), and each adds what's its own (where its engine is, what holds it, what it can't do, what it says when it isn't there). `RUNTIMES.md` says what each runtime provides, with sources; a test keeps its columns the same as the entries. `cli/test/unit/runtime-calls.test.ts` freezes the commands every command path makes on Docker Desktop: a change that means to make others updates its snapshot on purpose. Every path under `~/.orca` comes from `state.ts`; every Docker name, label and image name from `names.ts`; every command run inside a container from `in-container.ts`. What orca logs is an entry in `log.ts`'s typed list, written only there: what orca did and how it ended, never Docker's words (they can repeat what runs in a container), anything from inside a container, its ports or their traffic.
- **What code can reach**: the context (`context.ts`) comes in parts (Runtime, Places, Console, Mac, Web). Commands, the server and the UI take all of it; code below them takes only the parts it uses, so its signature shows what it can reach, and never Console: only commands talk to the user.
- **What commands say**: facts, not sentences. Each outcome, warning and doctor's finding is a kind with its data (`{ kind: "stopped", project }`), listed once in `shared/kinds.ts`; each side words every kind its own way, in one module with a record over the kinds, so the compiler refuses a kind left unworded on either side: the command line in `ui/words.ts` (terse, colored, for a terminal), the dashboard in `web/lib/words.tsx` (sentences that point at its own controls and link what opens). Every command the dashboard runs returns its outcome as a kind; the server sends it as it is and the entry point words it and prints it last, so the compiler makes each have one. On the way, a command `say`s context for whoever is at the terminal (the command line's own words, which the dashboard doesn't show) and `warn`s, as a kind, what someone acting from the dashboard would need to know even though it worked (the terminal marks it `!`). `shared/kinds.ts` holds only what the dashboard can receive: a warning from a command it never runs (`orca image`, `orca self`, `orca serve`) is a `CliWarning` in `context.ts`, worded only in `ui/words.ts`. Errors are the exception: an `OrcaError` is `{ message, fix? }` in the command line's words, plain text, and the dashboard shows it as it is. A new kind is an entry in `kinds.ts` and one in each side's record.
- **Cases are entries, not branches**: when code handles several cases of the same kind, each case is an entry in one typed list that the code runs over, so adding a case means adding an entry, and each entry says what the list requires of it. Today: a command's steps (`steps.ts`), older container generations (`compat.ts`), creation features (`creation.ts`), plain-container kinds (`commands/fallback.ts`), the doctor's checks (`commands/doctor.ts`, each with its cost, by which a run selects them: the dashboard's often, a project page's, every one), the runtimes (`runtimes/index.ts`), what orca tells the user (`shared/kinds.ts`).
- **Act on the state that's needed**, not on failures seen before: check what something needs and report what's missing, always with what actually went wrong. Docs describe what code holds; code never reads them, and a doc that repeats code has a test that keeps it the same.

## Framework / Installed Boundary

**Installed into target projects**: everything in `framework/` (as `.orca/`), and the skills `install-orca` lists

**Stays in the orca repo only**: `docs/`, `AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md`, Docker/bash scripts

## Essential Reading

**`docs/design-principles.md`** — 10 principles governing all framework design. Key ones:
- **P2 (Principles Over Prescriptions)** — State principles, trust the executor
- **P3 (Specification-Creativity Tradeoff)** — Over-specifying REDUCES quality
- **P7 (Lightning-Quick Descriptions)** — Every file costs tokens. Be minimal.

## Framework Design Anti-Patterns

From analysis of OMC, Superpowers, and Gas Town:

- **Prescriptiveness trap**: More rules → more corner cases → more patches → complexity explosion
- **Anti-rationalization tables**: Adversarial arms race. Trust and correct after, don't pre-empt.
- **Over-classification of roles**: 30 agent types creates a routing problem. Keep roles broad.
- **Custom vocabulary**: Invented terminology wastes tokens and confuses.
- **Mandatory activation**: Let the AI decide what applies.

## Container Trust Boundary

Agents in project containers are treated as untrusted by the tooling on the Mac. Current guards, and why: containers see only their own home under `~/.orca` (so secrets there, like the dashboard token, stay out of reach); forwards are reachable from the Mac but not from other projects' containers; the certificate authority behind HTTPS forwards, which the Mac is asked to trust, keeps its key in a Docker volume only the proxy mounts; the `orca serve` dashboard listens on loopback and requires its token, with cross-site and DNS-rebinding checks, because containers and web pages can both reach the Mac's loopback. Change these when there's reason to, keeping the boundary in mind.

## Changelog

`CHANGELOG.md` is what people using Orca should know, not the history: anything they have to do after updating (an entry starting **Action needed:**), changes they'd notice, and new things worth knowing about. Add the entry in the PR that makes the change, under that day's `## yyyy-mm-dd`; `install-orca` reads it, and `orca update` links to it. Code never reads it: what `orca` must tell people (a deprecation, say) comes from code, like `cli/compat.ts`.

## Git Rules

- NEVER push to main directly
- Always work on feature branches
- Small, logical commits with clear messages
