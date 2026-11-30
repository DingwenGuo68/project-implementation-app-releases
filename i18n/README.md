# 英文界面翻译

App 以中文编写；切换到 English 后，`src/i18n.mjs` 按 `src/i18n-en.json` 翻译界面上显示的文字（存储的数据、云文档和导出不翻译）。

- `todo.json` / `todo.tsv`：2026-11 提取的全部界面中文（**固定，不要重新生成**，编号与译文文件对应）
- `en/000.tsv`…`en/014.tsv`：按编号的译文（`编号<TAB>英文`；`(empty)` 表示英文里省略的量词）
- `en/extra.tsv`：之后新增的界面文字，直接写 `中文<TAB>English`；含 `{0}` 的是模式
- `en/segments.tsv`：路径片段（`A / B / C` 会逐段翻译）
- 改完运行 `node scripts/merge-translations.mjs` 生成 `src/i18n-en.json`，`npm test` 会检查所有提取的文字都有译文
- 新代码里出现的新中文：英文界面会显示中文原文，把它补进 `en/extra.tsv` 即可；`scripts/extract-ui-text.mjs` 可列出当前全部中文以便比对
