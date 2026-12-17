# Releasing

For a stable release, run **Actions → Release → Run workflow** on `main` with
phase **prepare** and the desired **patch**, **minor**, or **major** increment.
For a beta, use **Pre-release (BRAT beta)** with **prepare** and the desired
beta increment. The workflow creates a fresh `release/<version>` branch and
opens a version-bump PR; it never pushes to `main`.

The workflow opens the PR with `GITHUB_TOKEN`, which requires the repository
setting **Allow GitHub Actions to create and approve pull requests**. Because
`GITHUB_TOKEN` pull requests do not start `pull_request` workflows, the workflow
also dispatches CI on the release branch so its checks report on the PR's head
commit. CI's `gate` job is the only required check. For a version-only diff it
validates the version files and skips the full test jobs; any other change must
pass all of them. If PR creation fails, open the PR
from the already-created version branch with an authorized account; do not
rerun **prepare** or push the branch to `main`.

Wait for the `gate` check to pass, then merge normally without bypassing protection. Verify all
checks on the resulting `main` commit pass. Finally run the same workflow on
`main` with phase **publish**. It verifies the merged version PR and main checks,
then tags that exact main commit and publishes the three plugin files.

The pre-release workflow builds from `main` and ships the beta manifest as
`manifest.json` in the release assets for BRAT. `versions.json` tracks stable
releases, so the beta workflow leaves it unchanged.

For a manual install, copy the three assets into
`<vault>/.obsidian/plugins/github-copilot-vault/`.

The chat view keeps the `github-copilot-vault-agent-chat` type so saved chat
leaves from 0.1.1 still open. The command IDs stay `open-chat`, `new-chat`, and
`ask-about-selection`. Obsidian prefixes them with the restored plugin ID
`github-copilot-vault`.

Both workflows rebuild from a clean archive of the merged main commit. They
compare `main.js`, `manifest.json`, and
`styles.css` byte-for-byte against the staged release assets. The beta rebuild
copies `manifest-beta.json` to `manifest.json`, matching the BRAT asset.
Each workflow generates attestations for the staged files and verifies all
three with `gh attestation verify`, scoped to the repository and signing workflow,
before pushing the tag and publishing the release. They never push a commit to
`main`.

Release builds do not embed a commit, so rebuilds stay byte-for-byte identical;
the sidebar version and tag identify them. For a local test build, set
`GCV_BUILD_COMMIT=$(git rev-parse --short=12 HEAD)` before `npm run build` so
Copy diagnostics also reports `build-commit`.

To verify downloaded assets against the repository:

```bash
for asset in main.js manifest.json styles.css; do
  gh attestation verify "$asset" --repo JeffSteinbok/obsidian-github-copilot
done
```
