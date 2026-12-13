# T3 Model Picker

A model picker for DeepSeek Harness, forked from [yusufameri’s port of the T3 Code picker](https://github.com/yusufameri/dsh-t3-model-picker#readme). See the upstream guide for search, favorites, and keyboard shortcuts.

## What this fork adds

- **Remember reasoning effort.** Choose a level in the picker. When you switch back to that model with the same provider, the picker restores your choice. Choose **Default** to clear that preference. The picker also follows the default if the saved level is no longer available.
- **Provider icons.** The picker ships [seven brand marks and a local inference chip](assets/provider-icons/) as transparent SVGs without background tiles. Several marks have separate light and dark variants, including OpenRouter’s purple and lime green. The picker recognizes supported cloud API domains and known provider IDs or names. Known local providers and loopback endpoints use the chip unless they have a brand icon. Unrecognized providers keep their initials. Click **Change icon** in a provider’s tab to override it with a PNG, JPEG, or WebP (up to 2 MiB), or **Reset** to restore the automatic icon. The DSH Host matches configured API addresses locally and sends only icon keys to the picker.

Both preferences stay in your browser. No images are uploaded.

## Install

```sh
dsh plugin --profile web add @wuzicangjie/dsh-t3-model-picker
```

If the upstream picker or the GitHub version of this fork is already installed as `dsh-t3-model-picker`, remove it first with `dsh plugin --profile web remove dsh-t3-model-picker`. Restart DSH Web after installing the npm package.

For troubleshooting, look for `[t3-model-picker]` in DSH Host stderr (provider icon lookup) or the browser console (picker actions and storage). Warnings contain only fixed `purpose`, `stage` and `code` values and stay local.

## Trademarks

The provider names and marks bundled in [assets/provider-icons](assets/provider-icons/) are trademarks of their respective owners. They appear here only to identify the provider a model or endpoint belongs to, so the picker can be scanned at a glance. This project is unofficial and is not affiliated with, endorsed by, or sponsored by any of those companies.

The [MIT license](LICENSE) covers this project's source code only. It does not apply to third-party marks, which remain subject to their owners' terms. Artwork sources are listed in [assets/provider-icons/SOURCES.md](assets/provider-icons/SOURCES.md).
