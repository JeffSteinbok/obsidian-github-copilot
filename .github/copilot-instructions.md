# Repository guardrails

- Never push, force-push, or otherwise write directly to `main`. Start a fresh branch from current `main` and use a pull request.
- Never use an admin bypass or override branch protection. Stop and ask if a step requires one.
- Before merging, wait for every check on the pull request head to finish and pass, including non-required checks such as the macOS Obsidian smoke test.
- After merging, confirm that all checks on `main` pass before reporting completion or releasing.
- Make releases through a version-bump pull request; follow `RELEASING.md`.
- Never add commits to a branch whose pull request has already merged.
