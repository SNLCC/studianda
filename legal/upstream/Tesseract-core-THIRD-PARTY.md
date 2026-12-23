# Tesseract.js-core 内嵌组件声明

`tesseract.js-core@7.0.0` 的 npm 包只提供 Apache-2.0 `LICENSE`，但其 WASM 由以下开源组件编译而来：

- Tesseract（Apache-2.0，上游 `.gitmodules` 指向 `Balearica/tesseract`，是 `naptha/tesseract.js-core` 为 WebAssembly 适配而修改的 Tesseract 分支；本项目未修改该 WASM）
- Leptonica（BSD-2-Clause）
- giflib（MIT）
- **libjpeg（Independent JPEG Group，LuaDist/libjpeg 的 IJG libjpeg 9a；不是 libjpeg-turbo）**
- libpng（libpng license）
- libtiff（libtiff license）
- libwebp（BSD-3-Clause）
- openlibm（MIT）
- zlib（zlib license）

> 上游修改说明：`tesseract.js-core` 的 Tesseract 分支对 `CMakeLists.txt`、`ltrresultiterator`、
> `src/arch_sse`、`baseapi` 等文件做了修改，完整修改清单见本目录
> `official/tesseract-core/README.md`（来自 npm 包 README）。本项目随包分发的是
> `tesseract.js-core@7.0.0` 的**未修改 npm 发行物**，不自行修改该 WASM；对应源码可从
> <https://github.com/naptha/tesseract.js-core/tree/v7.0.0> 获取。Apache-2.0 不要求
> 二进制分发随附源码，但要求保留许可证与修改声明；此处按该口径保留证据。

## 许可证原文文件

许可证原文位于 `legal/upstream/official/tesseract-core/`：

- `tesseract-LICENSE.txt`（tesseract-ocr/tesseract）
- `DanBloomberg-leptonica.txt`（leptonica）
- `libjpeg-README-IJG.txt`（LuaDist/libjpeg 的 README 原文，含 release 9a 的 LEGAL ISSUES；19,110 B，SHA-256 `c791da525733040e622ed257c7b096b8f5191b332604ead0c6bc2b54cbd8e0d1`）
- `libjpeg-jversion.h`（同一 pin 的版本头，396 B，SHA-256 `b633de5810267f61e51879d1ee13ea5c39d405fcf49b0e2a749ec8a7fe6b9e25`）
- `libpng-LICENSE.txt`
- `libtiff-LICENSE.md`
- `libwebp-COPYING.txt`
- `openlibm-LICENSE.md`
- `zlib-LICENSE.txt`
- `giflib-COPYING.txt`（`tesseract.js-core@v7.0.0` 的 `third_party/giflib` gitlink 指向
  `mirrorer/giflib@fa37672085ce4b3d62c51627ab3c8cf2dda8009a` 的 `COPYING`，1088 B，SHA-256
  `0c9b7990ecdca88b676db232c226548ac408b279f550d424d996f0d83591dd8e`；含
  `The GIFLIB distribution is Copyright (c) 1997 Eric S. Raymond` 与 MIT 条款）
- 以上文件的 URL 与 SHA-256 见 `legal/upstream/official/tesseract-core/SOURCES.json`。
