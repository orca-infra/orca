# Changelog

What people using Orca should know, newest first: anything they have to do (marked **Action needed**), changes they'd notice, and new things worth knowing about. Everything else is in the git history. `orca update` links here; updating Orca in a project (`/install-orca`) shows the entries since that project's last update.

## 2026-12-04

- Podman (5.0 or later) can run your projects instead of Docker Desktop: set `"runtime": "podman"` in `~/.orca/config.json` (or `ORCA_RUNTIME=podman` for one command); Docker Desktop stays the default. orca talks to Podman through the `docker` command (`brew install docker`, the command alone), pointed at the Podman machine's own socket, never your default Docker context; `orca doctor` checks it's installed. [RUNTIMES.md](RUNTIMES.md) says what each runtime provides (isolation, live memory and CPU changes, ports below 1024, file sharing's open files, licence), with sources. What Podman can't do here, orca says when it matters: a forward URL on a port below 1024 (rootless), a project folder the Podman machine doesn't share, and before Podman 5.1, changing an existing container's memory and CPUs. From Podman 6, a project's network is walled off from Podman's own default network too (`isolate=strict`); before 6, only from other projects'. `orca doctor` warns when the runtime's version doesn't give something orca relies on, naming it and the version that does (Docker Desktop 4.37 or later, Podman 5.0 or later, 6.0 for the full network wall). Under either runtime, a box can reach what listens on the Mac (RUNTIMES.md), so don't serve anything sensitive there while boxes run.
- `orca status` names the runtime and its version.

## 2026-12-03

- `orca doctor`'s fix for file sharing's open files runs as root (`--user root`): it failed with "Permission denied" before.
- The dashboard shows what's wrong where you're looking: at the top of every page, only what's down under every project (Docker, Docker Desktop, the forwards proxy); a project's own problems (its container not ready, a process killed for lack of memory) on its page with their fixes, and as a mark on its row in the list. It checks only what Docker and orca already know as it refreshes, and asks a project's container only while its page is open; **Run checks** in the header runs every check `orca doctor` makes. In `orca doctor --json`, a process killed for lack of memory is under its own check, `memory:oom-killed`.
- The dashboard says what an action did, and anything to know about it, in its own words: sentences that point at its own controls, with a new forward's addresses as links. The command line keeps its terse lines.
- On a terminal, the command line's output is in color: ✓ green, ! yellow, ✗ red, what wasn't checked dimmed, fixes in cyan, running projects green. It's plain with `--no-color`, `NO_COLOR` or `TERM=dumb`, when piped, and for `--json`. Status lines are terser too ("4 GB / 15.6 GB"), and lists are tables with a header row: `orca list`, `orca status`, `orca image ls` (which image each project is on, older ones marked) and `orca self ls`.

## 2026-12-02

- `orca doctor` checks orca and what it depends on, lowest layer first: Docker Desktop, Docker, the Mac's file sharing (how many files Docker's file-sharing process has open, of the most macOS allows a process, and whether running containers have their folders), each running project's container, memory (any process killed for lack of it), and the forwards proxy. One line per check, marked ✓, ! (to look at) or ✗ (down), with how to fix anything not passing; what stands on something down is marked not checked. When file sharing is what's down, it first says how to free its open files without restarting Docker Desktop: Apple's virtualization framework keeps a file open for every file the VM has cached, and dropping that cache closes them. `orca doctor --json` gives the same in the format of the IETF draft for health checks (`application/health+json`). The dashboard shows what isn't passing at the top. It exits 1 when something is down, so scripts can act on it.
- `orca status` is new: what orca has running, each project's state (kept up, terminals open, memory used), the forwards and whether the proxy runs, and how much memory orca's containers use of Docker's. `orca list` stays the plain list, for scripts.
- When `orca start` finds a container isn't ready (its folders from the Mac missing, or Docker unable to run a command in it), and whenever orca's own machinery fails, the error comes with what `orca doctor`'s checks find under it (and in that project's container), on the command line and the dashboard.
- When orca's own machinery fails (Docker, a container), rather than the request, the error comes with what to try next, in order: restart what's down, refresh (`orca update`, `orca start --fresh`), then go back or around (`orca image use previous`, `orca self use previous`, `orca fallback`). `orca --help` starts with the same.
- orca keeps a log of what it did: each project's in `~/.orca/projects/<project>/orca.log`, and the rest in `~/.orca/logs/orca.log`. It records orca's commands by name, and the Docker calls that changed something or failed (by name, with the exit code and time); never Docker's words, nor anything from inside a container, its ports or their traffic.

## 2026-11-24

- Before opening a terminal, `orca start` checks the container has what it needs: Docker can run a command in it, and the folders orca mounts from the Mac are there. If not, it says what's missing and what to try, instead of listing Docker's error as a terminal. A failing `docker` command now always shows what Docker said.
- When a step `orca start` can do without fails (the forwards proxy, the project's own network, applying box settings), it says what failed and what going on without it means, and asks whether to start anyway, instead of failing.
- The workspace file now says which repos it includes and what its search skips (hidden folders, `node_modules`). If it's yours (orca's first line removed), `orca start` says once when it doesn't list a repo, or lists a folder that isn't there.
- Going back when an image is broken: `orca image ls` shows the current image, the previous one and the published ones (now tagged by date and commit too), and `orca image use previous` (or a published one) switches, offering to remake stopped projects' containers on it. `orca start --fresh --image <name>` does it for one project.
- Going back when `orca` is broken: `orca self ls` and `orca self use previous` (or a published build). `orca update` and `orca self use` keep the one they replace beside it, as `orca.previous`, which runs on its own; `install.sh` installs a given build: `… | bash -s -- <commit>`.
- `orca fallback`: work in a plain container, without orca's terminals, proxy or networks, when orca's usual one doesn't work.
- FALLBACKS.md: how to work in a project with plain `docker` commands when orca doesn't work.
- `orca start --fresh` and `orca delete` no longer remove the `node_modules` volume that containers made before 2026-10-22 had. Once those containers are recreated, remove any such volumes yourself: `docker volume ls`, then `docker volume rm <name>`.

## 2026-11-04

- In the `orca` project list, `u` switches the selected project to the newest image (shown when it has an image update), and `d` asks whether to delete its home too.
- Deleting a project's home now lists what's in it first, with sizes.

## 2026-11-03

- Orca moved to github.com/orca-infra/orca, and its image to ghcr.io/orca-infra/orca. Old links redirect and `orca update` switches over by itself, so there's nothing to do.
- `orca update` now shows what's new here when it updates itself.
