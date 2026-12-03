# 内置中文资料来源与许可

本插件内置 10,314 条中文参考资料；它们是用途说明，不代表插件通过安全审核或功能实测。

## 覆盖范围与新增译文

- 筛选规则：2026-11-13 官方目录快照内，累计下载量严格大于 10 次。共 10,253 个插件，全部有中文别名和用途说明。
- 保留此前 9,754 条参考资料，其中 9,693 条属于本次筛选集合；另外 61 条历史参考保留，不因本次筛选而删除。
- 上一轮新增 3,425 条由 AI 助手依据官方名称和介绍译写、统一术语并复核，未使用外部机器翻译服务。2026-11-13 本轮新增 560 条依据官方名称和介绍生成的机器翻译初稿，经过中文字段、长度、禁用词及部分高下载量条目复核；仍可能存在语义误译，欢迎反馈具体插件 ID。未增加插件运行依赖。
- 本轮官方目录与统计固定提交：`189a4cd82dbda0f4fe452cf9b4d9771180643494`。此前快照提交为 `806f7b71448896a276ed3b3b518a0c1c5c99bc7c`。
- 目录：[community-plugins.json](https://github.com/obsidianmd/obsidian-releases/blob/189a4cd82dbda0f4fe452cf9b4d9771180643494/community-plugins.json)，SHA-256：`3684c73b7e68513188d1734f07315e09d04096d4532f01c52fba4fa2f83ff5be`。
- 统计：[community-plugin-stats.json](https://github.com/obsidianmd/obsidian-releases/blob/189a4cd82dbda0f4fe452cf9b4d9771180643494/community-plugin-stats.json)，SHA-256：`5d7e8bf659e036fd0bebd228460e964b5b8e161b2d63a76ffe3e3aad11490d9e`。
- 后续下载量与目录会变化；以上数量仅对应该快照，不表示实时同步。个人备注和已有生成缓存仍优先于内置参考。

## 既有社区资料来源


- 社区中文资料：miaoziguan/obsidian-chinese-plugin-market，`seeded-translator-cache.json`。
- 固定提交：`c14006e74c678cf63174ae4de72a2a8e9832e253`。
- 来源：https://github.com/miaoziguan/obsidian-chinese-plugin-market/blob/c14006e74c678cf63174ae4de72a2a8e9832e253/seeded-translator-cache.json
- 许可：MIT，完整许可与版权声明保留如下。
- 本地改动：对照官方目录更新说明、修订别名、按源文统一术语、过滤无效及含义不明条目；保留原有 23 条精修资料优先级。
- 质量边界：全部资料执行中文、长度、术语和覆盖检查；新增条目逐条依据源文译写并重点复核。原有资料中未经逐条重新校对的部分仍沿用经清理的社区译文，不声称全部资料均由人工精译，也未逐一安装测试这些插件。

## 上游 MIT 许可证

MIT License

Copyright (c) 2024 羽鳞君 (miaoziguan)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 界面汉化模块来源（Chinese UI Translator）

本插件的插件界面扫描与本地应用、Style Settings 主题汉化、断点续翻以及统一服务配置界面迁自 `Tangerine-Cat888/chinese-ui-translator`（MIT 许可证）。

```text
MIT License

Copyright (c) 2026 Tangerine.Cat

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 打包运行时依赖（Acorn）

本插件使用 [acorn](https://github.com/acornjs/acorn)（MIT 许可证）在本地以词法与 AST 方式安全扫描插件代码中的界面词条，不执行第三方插件代码，完整许可证内嵌于 `main.js`。
