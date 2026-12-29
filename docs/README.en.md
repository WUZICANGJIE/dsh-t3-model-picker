# T3 Model Picker

[简体中文](../README.md) · **English**

Search, star and switch models in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) composer. When you return to a model on the same provider, the picker restores your last reasoning effort.

![Open model picker with favorites, providers and reasoning effort in a sample setup](images/overview.png)

## Install (DSH Web 0.4)

If you installed the upstream picker or an earlier build named `dsh-t3-model-picker`, run `dsh plugin --profile web remove dsh-t3-model-picker` first to avoid running two pickers.

```sh
dsh plugin --profile web add @wuzicangjie/dsh-t3-model-picker
```

Reload DSH Web.

## Get started

1. Click the model name below the composer. Type to search or star a model to keep it handy.
2. Selecting a model applies it immediately. Choose a reasoning effort or press `Esc` to close the picker. Select **Default** to clear the saved level. The picker also falls back to the default if that level is no longer available.
3. Open **Plugins → T3 Model Picker → Settings**. Expand a provider or search for a model to manage favorites and clear saved reasoning levels. Click **Change icon** next to a provider to choose a local PNG, JPEG or WebP image up to 2 MiB.

The picker caches the model list for 5 minutes by default. When the cache expires, the list refreshes in the background if the picker is open, or the next time you open it. You can change the interval or refresh the list immediately in the plugin settings.

## Where are preferences saved?

Reasoning preferences, custom icons and the cache interval stay in this browser. Images are never uploaded. DSH matches provider addresses locally and sends only icon identifiers to the picker.

---

[npm](https://www.npmjs.com/package/@wuzicangjie/dsh-t3-model-picker) · [MIT](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/LICENSE) · [Upstream project and shortcuts](https://github.com/yusufameri/dsh-t3-model-picker#readme) · [Artwork sources](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/assets/provider-icons/SOURCES.md)

Based on yusufameri’s port of the T3 Code picker. MIT covers the code only. Trademarks belong to their owners and identify providers. This project is not affiliated with, sponsored by or endorsed by those companies.
