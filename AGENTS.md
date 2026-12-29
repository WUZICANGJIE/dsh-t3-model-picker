# T3 Model Picker

This fork replaces the DSH Web composer’s model picker. Preserve its package identity, provider icons and per-model reasoning preferences across upstream syncs.

## Source and behavior

- `client.js` is editable source, not generated output. `index.js` matches providers on the host. Send only icon keys, never configured endpoint URLs or credentials.
- Use the public catalog on the current host. A failed catalog request is not an authoritative empty list.
- On reconnect or wake, refresh both availability and the active session catalog. Ignore stale responses. Do not show unrelated signed-out providers as failures for a working selection.
- Scope effort to the provider/model pair. Default clears the override. An unavailable level falls back to the default. Preferences and uploaded images stay in the browser.
- Follow the [provider artwork and sizing rules](assets/provider-icons/SOURCES.md). Update hashed URLs in `client.js` and exports in `package.json` together whenever SVG bytes change.

## Changes and documentation

- Target only the latest DSH Web release (currently 0.4). Use its public APIs. Remove old host shims, not saved settings, permission checks or recovery from service failures.
- Reproduce bugs first. For performance changes, compare the published and packed builds on the same workload. Prefer clear, maintainable code over smaller diffs or faster benchmarks. Skip optimizations that require new cache invalidation, private host APIs or extra lifecycle state.
- Use DSH controls and theme tokens. Update Chinese and English UI copy together wherever both are supported. Verify changed controls in a browser in light and dark themes, not just in DOM mocks.
- Keep [Chinese](README.md) and [English](docs/README.en.md) aligned and linked. Write for first use; keep license, attribution and data-sharing notices. Keep the English file under `docs/` to avoid npm auto-packing a second root README. Refresh `docs/images/overview.png` from the real UI with sample data after material visual changes.
- Use synthetic credentials and local fixtures. No real accounts, billed calls or telemetry by default. Only log sanitized failure categories, never content, IDs, raw errors or credentials.

## Verification

- Install with `npm ci --ignore-scripts`. Run `npm test` and inspect `npm pack --dry-run`. Check the actual archive against the file list in `.github/workflows/release.yml`.
- Test the packed `.tgz` on the latest running DSH Web in disposable profiles. Check fresh install, hot update from npm’s previous release, saved settings and a cold restart. Exercise the changed action, not just activation.
- Check shortcuts, favorites, effort reset, cross-provider selection and recovery after a delayed catalog refresh. Inspect every built-in icon in both themes at actual size.

## Releases

- Preparing a runtime change for `main`? Bump `package.json` and `package-lock.json` together with `npm version patch --no-git-tag-version` for fixes, compatibility, tuning and small features. Do not follow DSH version numbers.
- Discuss larger features, major refactors or breaking changes before choosing a larger version bump. No separate release for documentation, tests alone or compatibility checks that change no runtime behavior.
- Never push, tag, publish or change a live installation without explicit approval. A stable `vX.Y.Z` tag on an approved `main` commit triggers npm Trusted Publishing.
- Follow [RELEASING.md](RELEASING.md) for validation and publishing. Verify `@wuzicangjie/dsh-t3-model-picker` at the exact version and `latest` against the approved tarball. Retry registry reads, not publication.
