# Releasing

Maintainers can run **Actions → Release → Run workflow** on `main` and select
**patch**, **minor**, or **major**. The workflow runs checks, bumps the manifest and
package versions together, pushes the version commit and tag, and publishes the
three plugin files. For a beta, run **Actions → Pre-release (BRAT beta) → Run
workflow** on `main` and select **patch-beta**, **minor-beta**, or **major-beta**.

Both **Release** and **Pre-release (BRAT beta)** use GitHub's automatic
`GITHUB_TOKEN` by default. If branch or tag rules require a different authorized
identity for the push, maintainers can set the optional `PAT_TOKEN` repository
secret to a personal access token with permission to push the version commit
and tag under those rules. Both workflows use that token for checkout and the
push when it is set to a non-placeholder value. Publishing the GitHub release
uses `GITHUB_TOKEN` in either case.

The pre-release workflow builds from `main` and ships the beta manifest as
`manifest.json` in the release assets for BRAT. `versions.json` tracks stable
releases, so the beta workflow leaves it unchanged.

For a manual install, copy the three assets into
`<vault>/.obsidian/plugins/github-copilot-vault/`.

The chat view keeps the `github-copilot-vault-agent-chat` type so saved chat
leaves from 0.1.1 still open. The command IDs stay `open-chat`, `new-chat`, and
`ask-about-selection`. Obsidian prefixes them with the restored plugin ID
`github-copilot-vault`.

Both workflows create the version commit and tag locally, then rebuild from a
clean archive of that tag. They compare `main.js`, `manifest.json`, and
`styles.css` byte-for-byte against the staged release assets. The beta rebuild
copies `manifest-beta.json` to `manifest.json`, matching the BRAT asset.
Each workflow generates attestations for the staged files and verifies all
three with `gh attestation verify`, scoped to the repository and signing workflow,
before pushing the commit and tag and publishing the release.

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
