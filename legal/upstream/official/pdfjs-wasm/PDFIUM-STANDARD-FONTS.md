# PDF.js 标准字体与 PDFium 来源核对（2026-12-22）

`pdfjs-dist@6.4.299` 的 `standard_fonts/` 带有 10 个文件名以 `Foxit` 开头的 `.pfb` 资源。
它们不是传统 Printer Font Binary，内部字体名为 `ChromSerifOTF`、`ChromFixedOTF`、
`ChromDingbatsOTF`、`ChromSymbolOTF` 及变体。本记录说明这些名称与许可的官方来源。

## 官方来源

- PDFium 仓库：<https://github.com/chromium/pdfium>
- 字体数据目录：<https://github.com/chromium/pdfium/tree/main/core/fxge/fontdata/chromefontdata>
- 本次读取的 `main` commit：`a84323421e94f484faca52dd9d027934eba42ab8`
- PDF.js 上游说明：<https://github.com/mozilla/pdf.js/blob/v6.4.299/external/standard_fonts/README.md>
- PDF.js npm 发布物：<https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.4.299.tgz>

PDFium 的 `chromefontdata/Foxit*.cpp` 把字体程序保存为 `uint8_t` 数组。对每个官方文件按
十六进制还原字节后，与随包 PDF.js 字体逐字节比较，10/10 完全相同：

| 字体文件 | 字节 | SHA-256 | PDFium 官方数组 |
|---|---:|---|---|
| `FoxitDingbats.pfb` | 29513 | `845c752392b6c914fb989c75a08b7792b88f542d2499042ef2889f8c814a16ed` | [FoxitDingbats.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitDingbats.cpp) |
| `FoxitFixed.pfb` | 17597 | `b6c8fe53f134b8b6d4578cd2d544df4cee9624c4efa8d51a560fb40ea296101b` | [FoxitFixed.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitFixed.cpp) |
| `FoxitFixedBold.pfb` | 18055 | `f1b7159702973f54fc86254ea38bcf3712b2a736eb3a0995751e9f4bb45ad603` | [FoxitFixedBold.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitFixedBold.cpp) |
| `FoxitFixedBoldItalic.pfb` | 19151 | `8a000945843bd31add06aee63bf9fd41b7578b4f3242a4b7cd46349ad9d24d4d` | [FoxitFixedBoldItalic.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitFixedBoldItalic.cpp) |
| `FoxitFixedItalic.pfb` | 18746 | `5007faf8320fa1fcc08b8894b356ad976f60b992ba29ee5272578bbdebaf3876` | [FoxitFixedItalic.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitFixedItalic.cpp) |
| `FoxitSerif.pfb` | 19469 | `4f57d2b9d884af8f907bf22df6019b52d86cbf6214fdbd02b1ae05472a543f35` | [FoxitSerif.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitSerif.cpp) |
| `FoxitSerifBold.pfb` | 19395 | `0bdf4b04e964139818d51eda03d566ba999fc3ba2421b1c6c51f9dc969022e80` | [FoxitSerifBold.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitSerifBold.cpp) |
| `FoxitSerifBoldItalic.pfb` | 20733 | `a406cac82583bf98175cb62c87ed5e95c45fbb34eece63a10b0a13e793cb2e10` | [FoxitSerifBoldItalic.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitSerifBoldItalic.cpp) |
| `FoxitSerifItalic.pfb` | 21227 | `610ae0687198045c4db5d1a6650fd5e92536631706382eb8b72e38df578d0ae9` | [FoxitSerifItalic.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitSerifItalic.cpp) |
| `FoxitSymbol.pfb` | 16729 | `47967d055530e7357088a08403115425643ec2cdfd6201ba8af0fbd7116c1539` | [FoxitSymbol.cpp](https://github.com/chromium/pdfium/blob/main/core/fxge/fontdata/chromefontdata/FoxitSymbol.cpp) |

机器可读结果见同目录 `pdfium-font-provenance.json`（10/10 `byteEqual: true`）。

## 许可结论

PDFium 每个 `Foxit*.cpp` 文件头部写明：

```text
// Copyright 2014 The PDFium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.
// Original code copyright 2014 Foxit Software Inc. http://www.foxitsoftware.com
```

PDFium 的 `LICENSE` 首段是 BSD 三条款许可；PDF.js 随 `standard_fonts/` 分发的
`LICENSE_FOXIT` 正是该段 BSD 许可的提取本（行文/包装略有排版差异，权利与免责条款一致）。
PDFium 的 `LICENSE` 后半还有 Apache-2.0 等仓库整体许可；本项目随包保留 PDF.js 的
`LICENSE_FOXIT`，已满足该字体数据 BSD 许可关于保留版权、条件与免责声明的要求。该许可允许
商业使用、修改和再分发，不属于 OFL，也不属于本项目 Apache-2.0 授权。

PDF.js 自身在后续未发布的 `master`（PR #22419）改为使用 Hellbox 生成非嵌入字体；当前使用的
npm `6.4.299` 仍带上述经 PDFium 源码核实的标准字体。未来升级 `pdfjs-dist` 时需重新核对新
资源及其许可，不得直接套用本记录。
