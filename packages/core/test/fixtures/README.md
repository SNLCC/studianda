# 测试 PDF 样张

`packages/core` 每次运行测试前，由 `test/global-setup.ts` 调用同目录的生成脚本，临时生成 `sample-paper.pdf` 与 `two-column-paper.pdf`（已加入 `.gitignore`，不会进入 Git）。

两份样张全部是合成内容：虚构的标题、作者、机构、期刊与数据，不含任何真实论文文本。

| 文件 | 来源 | 被谁用 |
| --- | --- | --- |
| `sample-paper.pdf` | `generate-sample-pdf.mjs` 用 `pdf-lib` 生成（2 页，英文）；仅引用 PDF 标准 14 字体名 Helvetica，不嵌入字体文件 | backup、budget、ocr、server、toc-page-suppression、heading-merge 等 |
| `two-column-paper.pdf` | `generate-two-column-paper.mjs` 用 `pdf-lib` 生成的 2 页合成英文样张：占位标题/作者/正文，仅引用 PDF 标准 14 字体名 Helvetica / Helvetica-Bold（不嵌入字体文件） | `heading-merge.test.ts`（双栏版式） |

## 注意

- 别把生成出来的 PDF 提交进仓库：它们只是测试运行时产物。
- 需要手工生成时，在仓库根目录运行对应 `.mjs` 脚本即可。
