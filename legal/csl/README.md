# CSL locale 的来源、署名与许可

本软件**不内置引用样式（CSL 样式）**。用户如需引用样式，需自行导入 `.csl` 文件；样式文件不随安装包分发。

本目录只涉及随包的 CSL locale：

- 项目：[Citation Style Language（CSL）项目](https://citationstyles.org/)
- 来源仓库：[citation-style-language/locales](https://github.com/citation-style-language/locales)，固定提交 `1d8cae8dcf374f0afc637d4b2085ccba99efde97`
- 许可：[CC-BY-SA 3.0](CC-BY-SA-3.0.txt)
- 随包文件：`locales-zh-CN.xml`、`locales-en-US.xml`，均与所钉提交逐字节一致、未修改。

逐文件哈希、来源 URL 与译者名单见 `packages/core/src/citation/assets/MANIFEST.json`；`packages/core/src/citation/assets.generated.ts` 由 `node scripts/build-csl-assets.mjs` 生成并校验哈希。分发时须保留本说明、许可全文与原作者/译者署名。

## 署名

- `locales-zh-CN.xml` 译者：rongls、sati-bodhi、Heromyth、Zeping Lee、韩小土、韩敏义
- `locales-en-US.xml` 译者：Andrew Dunning、Sebastian Karcher、Rintze M. Zelle、Denis Meier、Brenton M. Wiernik

CSL、CitationStyles.org 等名称属于各自权利人；本项目仅作来源归属与指称性使用，与 CSL 项目无隶属、授权或背书关系。
