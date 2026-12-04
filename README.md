# dsh-t3-model-picker

A model picker for DeepSeek Harness, forked from [yusufameri’s port of the T3 Code picker](https://github.com/yusufameri/dsh-t3-model-picker#readme). See the upstream guide for search, favorites, and keyboard shortcuts.

## What this fork adds

- **Remember reasoning effort.** Choose a level in the picker. When you switch back to that model with the same provider, the picker restores your choice. Choose **Follow model default** to clear that preference. The picker also follows the default if the saved level is no longer available.
- **Custom provider icons.** Select a provider in the left rail and click **Change icon** to pick a local PNG, JPEG, or WebP (up to 2 MiB). [Optional matching icons](assets/provider-icons/) are available for five providers. Click **Reset** to restore a provider’s initials.

Both preferences stay in your browser. No images are uploaded.

## Install

```sh
dsh plugin --profile web add github:WUZICANGJIE/dsh-t3-model-picker#main
```

This replaces the upstream plugin. License: [MIT](LICENSE).
