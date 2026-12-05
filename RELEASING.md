# Releasing the fork

The fork has its own npm version sequence. `1.2.0` is its first scoped release, based on upstream `1.1.0` plus upstream commit [`d3a58dd`](https://github.com/yusufameri/dsh-t3-model-picker/commit/d3a58dddfb363824c7ba4b2ac0d4fb2089cadaff) and this fork's picker changes. Record the upstream tag or commit in release notes when syncing, without changing the fork's numbering policy.

GitHub Actions runs the tests and builds a verified npm tarball on pushes to `main` or when you manually run **npm release** on `main`. These runs never publish. Download the `npm-tarball` artifact and verify its SHA-256 against the run summary.

## First release

1. Use the exact tarball from the reviewed `main` run. With an authenticated npm CLI, run `npm stage publish /absolute/path/to/package.tgz --registry=https://registry.npmjs.org/ --access public --tag latest --ignore-scripts`.
2. Review the staged package and approve it on npm with 2FA. Verify its version, `latest` tag and archive integrity on the public registry. Don't push a publish tag for this already-published version.
3. In the package's npm settings, add a GitHub Actions Trusted Publisher: owner `WUZICANGJIE`, repository `dsh-t3-model-picker`, workflow `release.yml`, no environment. Allow `npm publish`. No npm token belongs in GitHub Secrets.

## Later releases

Bump the stable version in both `package.json` and `package-lock.json` (`npm version X.Y.Z --no-git-tag-version`), then push the reviewed change to `main`. Once the build passes, push a `vX.Y.Z` tag pointing to that commit. The workflow tests and repacks that exact commit, then publishes the verified tarball through OIDC and checks its registry integrity and `latest` tag.
