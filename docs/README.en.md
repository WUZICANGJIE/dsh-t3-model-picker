# T3 Model Picker

[简体中文](../README.md) · **English**

Search, star and switch models in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) composer. When you return to a model on the same provider, the picker restores your last reasoning effort.

![Open model picker with favorites, providers and reasoning effort in a sample setup](images/overview.png)

## Install

If you installed the upstream picker or an earlier build named `dsh-t3-model-picker`, run `dsh plugin --profile web remove dsh-t3-model-picker` first to avoid running two pickers.

```sh
dsh plugin --profile web add @wuzicangjie/dsh-t3-model-picker
```

Restart DSH and reload the page.

## Get started

1. Click the model name below the composer. Type to search or star a model to keep it handy.
2. Choose a model and a reasoning effort. Select **Default** to clear the saved level. The picker also falls back to the default if that level is no longer available.
3. To customize a provider, open its tab and click **Change icon**. Choose a PNG, JPEG or WebP file up to 2 MiB. Click **Reset** to restore the automatic icon.

## Where are preferences saved?

Reasoning preferences and custom icons stay in this browser. Images are never uploaded. DSH matches provider addresses locally and sends only icon identifiers to the picker.

---

[npm](https://www.npmjs.com/package/@wuzicangjie/dsh-t3-model-picker) · [MIT](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/LICENSE) · [Upstream project and shortcuts](https://github.com/yusufameri/dsh-t3-model-picker#readme) · [Artwork sources](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/assets/provider-icons/SOURCES.md)

Based on yusufameri’s port of the T3 Code picker. MIT covers the code only. Trademarks belong to their owners and identify providers. This project is not affiliated with, sponsored by or endorsed by those companies.
