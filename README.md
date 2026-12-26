# T3 Model Picker

**简体中文** · [English](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/docs/README.en.md)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 输入框里搜索、收藏和切换模型。切回同一提供方的同一模型时，选择器会记住上次用的推理强度。

![展开的模型选择器，显示收藏、提供方和推理强度（示例配置）](https://raw.githubusercontent.com/WUZICANGJIE/dsh-t3-model-picker/main/docs/images/overview.png)

## 安装

如果装过包名为 `dsh-t3-model-picker` 的上游版或旧版，请先运行 `dsh plugin --profile web remove dsh-t3-model-picker`，避免两个选择器同时生效。

```sh
dsh plugin --profile web add @wuzicangjie/dsh-t3-model-picker
```

重启 DSH，刷新网页。

## 开始使用

1. 点输入框下方的模型名称。输入关键词搜索，点星标收藏常用模型。
2. 选择模型和推理强度。选「默认」可以清除已保存的档位。如果原档位不再可用，选择器也会跟随默认值。
3. 要自定义图标，选中提供方后点「更换图标」。支持不超过 2 MiB 的 PNG、JPEG 和 WebP 图片，点「恢复默认」即可撤销。

## 偏好保存在哪里？

推理强度和自定义图标保存在当前浏览器。图片不会上传。DSH 在本机匹配提供方地址，只把对应的图标标识发给选择器。

---

[npm](https://www.npmjs.com/package/@wuzicangjie/dsh-t3-model-picker) · [MIT](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/LICENSE) · [上游项目与快捷键](https://github.com/yusufameri/dsh-t3-model-picker#readme) · [图标来源](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/assets/provider-icons/SOURCES.md)

本项目基于 yusufameri 的 T3 Code 选择器移植版。MIT 许可仅适用于代码。商标归各自所有者，用于区分提供方；本项目与这些公司无隶属、赞助或背书关系。
