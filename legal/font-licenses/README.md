# 字体许可文本（legal/font-licenses）

本目录存放随包字体的**上游许可原文**，以及与之配套的版权声明说明。

## 1. 这里的 `.txt` 是上游原文，禁止编辑

本目录下的四个 `.txt` 文件是上游发布的 **SIL Open Font License 1.1 原文**，逐字节照抄，**不得修改**。它们不是本项目的文档，而是许可条款本身；任何修订（包括换行、空格、版本号）都会破坏"逐字复制"这一 OFL §2 的要求。若上游发布新版本，应当整体替换文件，而不是局部编辑。

| 文件 | 对应字体 | 上游 |
| --- | --- | --- |
| `NotoSerifCJK-OFL-1.1.txt` | Noto Serif CJK SC | notofonts/noto-cjk |
| `NotoSansCJK-OFL-1.1.txt` | Noto Sans CJK SC | notofonts/noto-cjk |
| `LXGWWenKaiGB-OFL-1.1.txt` | LXGW WenKai GB | lxgw/LxgwWenKaiGB |
| `NotoLatin-OFL-1.1.txt` | Noto Serif / Noto Sans（latin-greek-cyrillic） | notofonts/latin-greek-cyrillic |

（路径均相对于仓库根目录；机器可读的完整清单见 `legal/fonts.json`。）

## 1.1 另有 PDF.js 标准字体随 pdfjs-dist 分发（不属于五个 Studianda 字体族）

为避免把“本项目定制的五个字体族”误读为“安装包内全部字体程序”，这里单列 PDF.js 自带的
**10 个标准字体**（上游文件名以 `Foxit` 开头、扩展名 `.pfb`）。它们由 `pdfjs-dist@6.4.299`
的 `standard_fonts/` 提供，用于 PDF 渲染时替代文档未嵌入的 standard-14 字体；原样随安装包
分发，**没有改名、没有修改，也不属于本项目 Apache-2.0 或 Studianda 字体构建产物**：

`FoxitDingbats.pfb`、`FoxitFixed.pfb`、`FoxitFixedBold.pfb`、`FoxitFixedBoldItalic.pfb`、
`FoxitFixedItalic.pfb`、`FoxitSerif.pfb`、`FoxitSerifBold.pfb`、`FoxitSerifBoldItalic.pfb`、
`FoxitSerifItalic.pfb`、`FoxitSymbol.pfb`。

其上游 `standard_fonts/LICENSE_FOXIT`（1553 字节，Copyright 2014 PDFium Authors，BSD 风格
三条款）由 `scripts/audit-packaged-legal.mjs` 从实际安装包提取到
`legal/licenses/pdfjs-dist@6.4.299-standard_fonts_LICENSE_FOXIT`，并随
`legal/THIRD-PARTY.md`、`legal/NOTICE.html` 的 `pdfjs-dist` 行及全文分发；来源哈希见
`legal/SOURCES.md` 与 `legal/upstream/official/pdfjs-wasm/SOURCES.json`。它们不适用 OFL，
因为本项目未修改它们、也不以 OFL 名义分发。

npm 包中另带的 `LiberationSans-*.ttf` 被 `apps/desktop/electron-builder.yml` 排除，经 asar
实测未随包分发。PDF.js 代码适用 Apache-2.0，没有要求再分发时必须把全部可选字体一并附上；
被排除的 Liberation 1.07.4 本身是 GPLv2＋字体嵌入例外，只有实际再分发该字体副本时才需履行
相应许可义务。排除这些可选字体不违反 PDF.js 或 Liberation 的许可。功能上的影响仅是
PDF.js 从 Helvetica/Arial 到 LiberationSans 的替代映射在包内没有目标文件，渲染可能改用
系统字体；这属于显示回退，不是许可缺失。若未来要把 LiberationSans 纳入随包字体，须同时
加入其 `LICENSE_LIBERATION` 全文并重新评估 GPLv2＋字体例外的分发义务。

**内部字体名与许可归属（2026-12-22 已向上游源码验证）**：上述 10 个文件虽名为 `Foxit*.pfb`，
但实际首部不是传统 `%!PS-AdobeFont`，其内部字体名是 `ChromSerifOTF`、`ChromFixedOTF`、
`ChromDingbatsOTF`、`ChromSymbolOTF` 及其粗体/斜体变体；MuPDF 将其识别为 `Chrom * OTF`。
这些名称并不是来历不明的第三方名：PDFium 官方仓库 `chromium/pdfium` 的
`core/fxge/fontdata/chromefontdata/` 目录本身就保存着对应的 `Foxit*.cpp` 字节数组。
2026-12-22 对 PDFium `main`（commit `a84323421e94…`）的这 10 个数组解码后，与随包的 10 个
PDF.js 字体文件**逐个字节完全一致**。每个 PDFium 源文件头部写明：
`Copyright 2014 The PDFium Authors`、`Use of this source code is governed by a BSD-style license`，
并保留 `Original code copyright 2014 Foxit Software Inc.`。PDFium 的 `LICENSE` 首段正是
BSD 三条款文本，与 PDF.js 提取到 `LICENSE_FOXIT` 的条款内容相同。

因此可以确认：这些字体是 PDFium 的 `chromefontdata` 标准字体数据，由 PDF.js 原样提取；其
BSD 风格三条款许可允许商业使用、复制和再分发（须保留版权、免责声明与许可），`LICENSE_FOXIT`
已作为适用许可随包。此前的“内部名未获上游解释”疑点已经通过 PDFium 官方源码消除，不再是
许可归属缺口。官方依据：
<https://github.com/chromium/pdfium/tree/main/core/fxge/fontdata/chromefontdata>、
<https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitSerif.cpp>、
<https://github.com/chromium/pdfium/blob/main/LICENSE>、
<https://github.com/mozilla/pdf.js/blob/v6.4.299/external/standard_fonts/README.md>。
逐文件哈希与完整核对记录见
`legal/upstream/official/pdfjs-wasm/PDFIUM-STANDARD-FONTS.md`、同目录 `pdfium-font-provenance.json`。

## 2. 版权行（name ID 0）：五个字体

**为什么需要专门列出：** Noto CJK 上游发布的许可文本（`NotoSansCJK-OFL-1.1.txt`、`NotoSerifCJK-OFL-1.1.txt`）**本身不含任何版权行**，只有 OFL 条款正文。而 OFL §2 要求"每份副本都包含上述版权声明与本许可"。因此本项目把版权声明承载在**字体二进制 `name` 表的 nameID 0** 中（这是上游 TTF 自带的、面向用户的机器可读字段），并在三处重现它：本文件、`legal/fonts.json` 的 `copyright` 字段、`legal/THIRD-PARTY.md`。其中本文件与 `legal/fonts.json` 呈现原始换行，与二进制 nameID 0 **逐字等价**；`legal/THIRD-PARTY.md` 是生成器把版权行中的换行折叠为单行空格的呈现（Kai 的两行版权行因此合并为一行），内容逐字完整，但不是逐字节相同。`scripts/audit-fonts.py` 验证 nameID 0 与 `fonts.json` 完全一致，并验证本文件含原文、`THIRD-PARTY.md` 含折叠空白后的等价文本。

以下版权行均为对应 woff2 文件 `name` 表 **nameID 0** 的逐字内容；同一字体的多个字重共享同一字符串。`legal/fonts.json` 的 JSON 用 `\n` 转义，运行时呈现同样保留换行。

### 内部标识保留情况（nameID 3、7–12、25 等）

**OFL §3 限制的是呈现给用户的主字体名（primary font name as presented to users）**。
本项目 9 个随包字体文件中，用户可见的族名、子族名、完整名、PostScript 名、Typographic 名均已改为
`Studianda *`；但 8 个非 Kai 文件仍保留上游内部标识，属于“改名只覆盖主名字段”的实现事实，
不能误写成所有 name 表字段均已更改：

- Noto Serif CJK SC、Noto Sans CJK SC：nameID 3（Legacy Unique ID）仍为上游生成器值，
  如 `2.003;GOOG;NotoSerifCJKsc-ExtraLight;ADOBE`、`2.004;ADBO;NotoSansCJKsc-Thin;ADOBE`；
- Noto Serif / Noto Sans（Latin）：nameID 3 仍为 `2.015;GOOG;NotoSerif-Regular` /
  `2.015;GOOG;NotoSans-Regular`，nameID 25（Variations PostScript Name Prefix）仍为
  `NotoSerif` / `NotoSans`；
- Noto 系（含 CJK 与 Latin）还保留上游的商标/设计者/厂商/URL 记录：nameID 7 含 Noto 或
  Source 商标声明，ID8 为 Adobe/Monotype，ID9/10 为设计者署名，ID11/12 为 `fonts.google.com/noto`、
  `adobe.com/type`、`google.com/get/noto`、`monotype.com/studio` 等官方网址；这些是署名、商标与
  溯源信息，不是面向用户的替代字体名；
- LXGW WenKai GB：nameID 1/3/4/6 均已改为 `Studianda Kai` / `StudiandaKaiSC-Regular`，
  不含任何保留名称；ID8/9/11/12 仍保留作者、Fontworks 署名与 LXGW 官方网址，ID0 保留版权行。
  `scripts/build-fonts.py` 对 ID3 只在旧族名逐字出现时替换，
  这正是 Kai 被替换、Noto 系保留上游内部 ID 的原因。

上述上游内部标识不是展示给用户的字体名、也没有作为本项目的产品名或保留名使用，
不改变 OFL §3 的合规结论；保留它们还有助于受众追溯上游版本。若未来把这些字段也改为
自有值，必须实际重建所有字体二进制并同步全部哈希/清单，不能只修改文档或脚本注释。

### 1. Noto Serif CJK SC — `StudiandaSerifSC-Regular.woff2`、`StudiandaSerifSC-SemiBold.woff2`

```
© 2017-2024 Adobe (http://www.adobe.com/).
```

许可文本：`NotoSerifCJK-OFL-1.1.txt`（原文无版权行，见上）。本项目从官方 VF 生成实例/子集，属于 OFL Modified Version；`name` 表 nameID 1/4/6 已改为 `Studianda Serif` / `StudiandaSerifSC-*`，不再使用上游主字体名。

### 2. Noto Sans CJK SC — `StudiandaSansSC-Regular.woff2`、`StudiandaSansSC-Medium.woff2`

```
© 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.
```

许可文本：`NotoSansCJK-OFL-1.1.txt`（原文无版权行，见上）。保留字体名称为 `Source`；本项目从未使用该名称作为主字体名。官方 VF 生成实例/子集后，`name` 表 nameID 1/4/6 已改为 `Studianda Sans` / `StudiandaSansSC-*`，属于 OFL Modified Version。旧版曾生成一个无运行时使用方的 `StudiandaWatermark.ttf`（同源自 Noto Sans CJK SC），现已从构建流程、清单与随包资源中移除；再分发时不应恢复该无用途二进制。

### 3. LXGW WenKai GB（霞鹜文楷 GB）— `StudiandaKaiSC-Regular.woff2`

```
Copyright 2022-2026 LXGW (https://github.com/lxgw/LxgwWenKaiGB), with Reserved Font Name '霞鹜', '霞鶩', '落霞孤鹜', '落霞孤鶩' and 'LXGW'.
Copyright 2020 The Klee Project Authors (https://github.com/fontworks-fonts/Klee)
```

（nameID 0 为两行，换行符为 `\n`；JSON 中写作 `\n` 转义。）

许可文本：`LXGWWenKaiGB-OFL-1.1.txt`。该字体的 `name` 表**没有 nameID 7（商标）**，因此无商标声明可引；保留名称只出现在 nameID 0 的版权行中。随包 woff2 的 nameID 1/3/4/6 均已按 OFL §3 改为 `Studianda Kai` / `StudiandaKaiSC-Regular`，不再包含任何保留名称。

### 4. Noto Serif（latin-greek-cyrillic）— `StudiandaSerifLatin-Regular.woff2`、`StudiandaSerifLatin-SemiBold.woff2`

```
Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)
```

许可文本：`NotoLatin-OFL-1.1.txt`。本项目从官方 VF 生成完整 cmap 的实例并改名，属于 OFL Modified Version；`name` 表 nameID 1/4/6 已改为 `Studianda Serif Latin` / `StudiandaSerifLatin-*`。

### 5. Noto Sans（latin-greek-cyrillic）— `StudiandaSansLatin-Regular.woff2`、`StudiandaSansLatin-Medium.woff2`

```
Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)
```

许可文本：`NotoLatin-OFL-1.1.txt`。本项目从官方 VF 生成完整 cmap 的实例并改名，属于 OFL Modified Version；`name` 表 nameID 1/4/6 已改为 `Studianda Sans Latin` / `StudiandaSansLatin-*`。

## 3. LXGW 的 `[ADDITIONAL PERMISSION]`（逐字）

`LXGWWenKaiGB-OFL-1.1.txt` 第 1 行的版权声明之后，紧跟一段由作者附加的许可。原文逐字如下（紧接在 `[ADDITIONAL PERMISSION]` 标记之后）：

```
The Reserved Font Names '霞鹜', '霞鶩', '落霞孤鹜', '落霞孤鶩' and 'LXGW' may continue to be used in Modified Versions recompiled from the Original Version, without modifications to the font source code; or in Modified Versions subsetted or converted to other formats (e.g., WOFF/WOFF2) solely for web font delivery, provided such Modified Versions are not made available as installable desktop fonts (e.g., on mainstream platforms like Google Fonts, or third-party non-commercial platforms recognized by the author @lxgw; other web font platforms please contact the author @lxgw for confirmation).
```

### 它放宽了什么

OFL §3 默认禁止修改版使用保留名称。这段附加许可给"两类修改版"开了口子：

1. **从原始版本重新编译、且未改动字体源码**的修改版；或
2. **子集化 / 转成其他格式（如 WOFF/WOFF2）、仅用于 Web 字体交付**的修改版。

**条件（"not made available as installable desktop fonts"）**：这两类修改版**不得作为可安装的桌面字体对外提供**——原文举例为主流平台（Google Fonts）或作者认可的非商业第三方平台；其他 Web 字体平台需先联系作者确认。换言之：**允许"网页内加载"，不允许"下载后装进系统字体目录"**。这个条件针对的是分发形态，不是技术处理本身。

### 本项目的分发为什么满足该条件

- Kai 的 woff2 唯一存在位置是 `packages/ui/src/styles/assets/fonts/`，构建后打入 `app.asar`，由 CSS `@font-face` 在应用界面内加载；
- 应用**不提供**字体安装、导出、另存或"安装到系统"功能，也不把字体作为独立下载项提供给用户；
- 因此不存在"把 woff2 变成可安装桌面字体对外提供"的分发形态。子集化 + 转 WOFF2 本身属于上述第 2 类修改版。

### 为什么本项目其实**不依赖**这项附加许可

本项目按 OFL §3 的要求，直接把 Kai 的字体主名改掉了：`name` 表的 nameID 1/3/4/6 均为 `Studianda Kai` / `StudiandaKaiSC-Regular`，**不包含 `霞鹜`、`霞鶩`、`落霞孤鹜`、`落霞孤鶩`、`LXGW` 中任何一个保留名称**。既然修改版没有使用保留名称，OFL §3 的限制根本不触发，也就无需援引这段附加许可。附加许可在此仅作为"上游确实给出过额外授权"的事实记录，属于**冗余的、非必需的**合规余量：即使该许可不存在，本项目的做法依然合规；反过来，即使某天分发形态改变，只要保持改名，也依然合规。

## 4. 再分发者注意

若你要再分发本项目（或其修改版），请遵守以下各点：

- **保留许可原文**：不要删除或修改 `legal/font-licenses/` 下的四个 `.txt`。
- **保留版权行**：不要删除 `legal/fonts.json` 的 `copyright` 字段，也不要删除 `legal/THIRD-PARTY.md` / `legal/NOTICE.html` 中的字体版权声明。
- **不得单独售卖字体**：OFL §1 禁止把字体软件本身（原始或修改版）作为商品单独出售；随应用一起分发可以。
- **不得作为可安装桌面字体分发**：不要把 woff2 解出、转回 TTF/OTF 后作为桌面字体提供下载或上传字体平台。这既是 OFL 下游义务的稳妥做法，也是 LXGW 附加许可明确排除的形态。
- **不得用保留名称命名修改版**：修改版（含子集、转格式）的主字体名不得使用 `霞鹜`、`霞鶩`、`落霞孤鹜`、`落霞孤鶩`、`LXGW`、`Source`。若你继续修改字体并对外分发，请像本项目一样改用自有名称。
- **字体必须继续以 OFL 1.1 分发**：OFL §5 要求字体（含修改版）整体继续置于 OFL 之下，不能改为其他许可。

## 5. 字体不受本项目代码许可约束

本项目自身的源代码与文档采用 **Apache License 2.0**（见 `legal/PROJECT-LICENSE.txt`）。**随包的五个字体族不属于该许可的授权范围**，它们各自继续由 **SIL Open Font License 1.1** 授权（Kai 另附上述 `[ADDITIONAL PERMISSION]` 记录）。OFL 允许商业使用、修改与再分发（须遵守其条件），其授权不因本项目代码许可的变化而收紧或改变。引用字体时请依据 `legal/fonts.json` 的 `license` / `licenseFile` 字段，而不是项目根目录的 `LICENSE`。
