# T3 Model Picker

**简体中文** · [English](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/docs/README.en.md)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 输入框里搜索、收藏和切换模型。切回同一提供方的同一模型时，选择器会记住上次用的推理强度。

![展开的模型选择器，显示收藏、提供方和推理强度（示例配置）](https://raw.githubusercontent.com/WUZICANGJIE/dsh-t3-model-picker/main/docs/images/overview.png)

## 安装（DSH Web 0.4）

如果装过包名为 `dsh-t3-model-picker` 的上游版或旧版，请先运行 `dsh plugin --profile web remove dsh-t3-model-picker`，避免两个选择器同时生效。

```sh
dsh plugin --profile web add @wuzicangjie/dsh-t3-model-picker
```

刷新 DSH 网页。

## 开始使用

1. 点输入框下方的模型名称。输入关键词搜索，点星标收藏常用模型。
2. 点选模型立即生效。选好推理强度或按 `Esc` 关闭菜单。选「默认」可以清除已保存的档位。如果原档位不再可用，选择器也会跟随默认值。
3. 打开 **插件 → T3 模型选择器 → 设置**，展开提供方或搜索模型，就能管理收藏、清除已保存的推理强度。点提供方旁的「更换图标」可选用本地图片（PNG、JPEG 或 WebP，最大 2 MiB）。

模型列表默认缓存 5 分钟。到期时，如果菜单开着，列表会在后台刷新；如果菜单已关闭，下次打开时再刷新。你也可以在插件设置里调整缓存时间或立即刷新。

## 偏好保存在哪里？

推理强度、自定义图标和缓存时间保存在当前浏览器。图片不会上传。DSH 在本机匹配提供方地址，只把对应的图标标识发给选择器。

---

[npm](https://www.npmjs.com/package/@wuzicangjie/dsh-t3-model-picker) · [MIT](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/LICENSE) · [上游项目与快捷键](https://github.com/yusufameri/dsh-t3-model-picker#readme) · [图标来源](https://github.com/WUZICANGJIE/dsh-t3-model-picker/blob/main/assets/provider-icons/SOURCES.md)

本项目基于 yusufameri 的 T3 Code 选择器移植版。MIT 许可仅适用于代码。商标归各自所有者，用于区分提供方；本项目与这些公司无隶属、赞助或背书关系。
