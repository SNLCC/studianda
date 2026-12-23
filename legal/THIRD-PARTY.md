# 第三方组件与许可证声明

生成时间：2026-12-23T06:34:37.142Z

本清单从**实际安装包** `resources/app.asar` 的依赖树生成，覆盖渲染器、Core 和生产依赖；不是仅根据源码清单推测。

本项目的 Apache License 2.0 许可证仅适用于本项目原创代码；随包分发的第三方组件仍分别适用其自身许可证，本项目许可证不改变、不限制这些组件在其许可证下的权利。随包字体、PDF.js 包内的第三方资源（CMaps、标准字体、ICC、WASM 解码器）与 Electron 运行时文件（含 Chromium、FFmpeg、ICU 等）均分别按各自自身许可分发，均不属于本项目许可范围；逐项许可见 `legal/NOTICE.html`、`legal/SOURCES.md`、`legal/upstream/official/pdfjs-wasm/` 与 `legal/upstream/official/electron-runtime-dlls.md`；随包字体的逐款许可、版权与保留名见 `legal/fonts.json` 与 `legal/font-licenses/`。

## Electron 与 Chromium

- Electron：44.5.1，MIT License；
- Chromium：Electron 内置，第三方许可证全文见 `electron/LICENSES.chromium.html`；
- Electron 自身许可证：`electron/LICENSE.txt`；
- Node.js：24.21.0，MIT License，许可证见 `runtime/Node-LICENSE.txt`。

> **citeproc-js 的双许可与完整条款**：`citeproc@2.5.0`（Copyright (c) 2009-2019 Frank Bennett）的实际许可正文为 `CPAL-1.0+ OR AGPL-3.0-or-later`（CPAL 1.0 或更高版本，或 AGPL 3.0 或更高版本），不属于本项目 Apache-2.0 授权范围。上游 npm 元数据原样写作 `CPAL-1.0 OR AGPL-1.0`，与本项目按原文记录的表达式不同；本项目选择按 CPAL 1.0 分发未修改的上游文件。原包只有简短许可声明，完整 CPAL 1.0 与 AGPL 3.0 原文见 `upstream/official/citeproc/` 并收录于本文件末尾。按 CPAL 1.0 §3.6，源码可从官方仓库 tag `2.5.0`（<https://github.com/zotero/citeproc-js/tree/2.5.0>）或官方 npm 发布物获取；核对记录与哈希见 `upstream/official/citeproc/SOURCES.md` 与 `COMPATIBILITY.md`。

> **CSL 项目归属**：随包的 2 个 CSL locale 来自 **Citation Style Language（CSL）项目**（<https://citationstyles.org/>）及本文件所列官方仓库，均为未修改的 CC-BY-SA 3.0 作品。上游 README 明示使用其 locale 的软件须明确提及 CSL 项目并链接 CitationStyles.org、分发时保持译者名单；完整逐文件署名与许可见 `csl/README.md` 和 `csl/CC-BY-SA-3.0.txt`。本项目不内置引用样式；本项目与 CSL 项目无隶属、授权或背书关系。

## 随安装包分发的运行时依赖

| 组件 | 版本 | 许可证 | 许可证文件 |
|---|---|---|---|
| @napi-rs/canvas | 1.0.13 | MIT | [@napi-rs_canvas@1.0.13-LICENSE](licenses/@napi-rs_canvas@1.0.13-LICENSE) |
| @napi-rs/canvas-win32-x64-msvc | 1.0.13 | MIT | [@napi-rs_canvas@1.0.13-LICENSE](licenses/@napi-rs_canvas@1.0.13-LICENSE) |
| @tanstack/query-core | 5.105.0 | MIT | [@tanstack_query-core@5.105.0-LICENSE](licenses/@tanstack_query-core@5.105.0-LICENSE) |
| @tanstack/react-query | 5.105.0 | MIT | [@tanstack_react-query@5.105.0-LICENSE](licenses/@tanstack_react-query@5.105.0-LICENSE) |
| argparse | 2.0.1 | Python-2.0 | [argparse@2.0.1-LICENSE](licenses/argparse@2.0.1-LICENSE) |
| builder-util-runtime | 9.7.0 | MIT | [builder-util-runtime@9.7.0-LICENSE](licenses/builder-util-runtime@9.7.0-LICENSE) |
| debug | 4.4.3 | MIT | [debug@4.4.3-LICENSE](licenses/debug@4.4.3-LICENSE) |
| electron-updater | 6.8.11 | MIT | [electron-updater@6.8.11-LICENSE](licenses/electron-updater@6.8.11-LICENSE) |
| fs-extra | 10.1.0 | MIT | [fs-extra@10.1.0-LICENSE](licenses/fs-extra@10.1.0-LICENSE) |
| graceful-fs | 4.2.11 | ISC | [graceful-fs@4.2.11-LICENSE](licenses/graceful-fs@4.2.11-LICENSE) |
| jiti | 2.7.0 | MIT | [jiti@2.7.0-LICENSE](licenses/jiti@2.7.0-LICENSE) |
| js-yaml | 4.3.2 | MIT | [js-yaml@4.3.2-LICENSE](licenses/js-yaml@4.3.2-LICENSE) |
| jsonfile | 6.2.1 | MIT | [jsonfile@6.2.1-LICENSE](licenses/jsonfile@6.2.1-LICENSE) |
| lazy-val | 1.0.5 | MIT | [LazyVal-MIT.txt](upstream/LazyVal-MIT.txt) |
| lodash.escaperegexp | 4.1.2 | MIT | [lodash.escaperegexp@4.1.2-LICENSE](licenses/lodash.escaperegexp@4.1.2-LICENSE) |
| lodash.isequal | 4.5.0 | MIT | [lodash.isequal@4.5.0-LICENSE](licenses/lodash.isequal@4.5.0-LICENSE) |
| ms | 2.1.3 | MIT | [ms@2.1.3-license.md](licenses/ms@2.1.3-license.md) |
| pdfjs-dist | 6.4.299 | Apache-2.0 | [pdfjs-dist@6.4.299-cmaps_LICENSE](licenses/pdfjs-dist@6.4.299-cmaps_LICENSE)<br>[pdfjs-dist@6.4.299-iccs_LICENSE](licenses/pdfjs-dist@6.4.299-iccs_LICENSE)<br>[pdfjs-dist@6.4.299-LICENSE](licenses/pdfjs-dist@6.4.299-LICENSE)<br>[pdfjs-dist@6.4.299-standard_fonts_LICENSE_FOXIT](licenses/pdfjs-dist@6.4.299-standard_fonts_LICENSE_FOXIT)<br>[pdfjs-dist@6.4.299-wasm_LICENSE_JBIG2](licenses/pdfjs-dist@6.4.299-wasm_LICENSE_JBIG2)<br>[pdfjs-dist@6.4.299-wasm_LICENSE_OPENJPEG](licenses/pdfjs-dist@6.4.299-wasm_LICENSE_OPENJPEG)<br>[pdfjs-dist@6.4.299-wasm_LICENSE_PDFJS_JBIG2](licenses/pdfjs-dist@6.4.299-wasm_LICENSE_PDFJS_JBIG2)<br>[pdfjs-dist@6.4.299-wasm_LICENSE_PDFJS_OPENJPEG](licenses/pdfjs-dist@6.4.299-wasm_LICENSE_PDFJS_OPENJPEG)<br>[pdfjs-dist@6.4.299-wasm_LICENSE_PDFJS_QCMS](licenses/pdfjs-dist@6.4.299-wasm_LICENSE_PDFJS_QCMS)<br>[pdfjs-dist@6.4.299-wasm_LICENSE_QCMS](licenses/pdfjs-dist@6.4.299-wasm_LICENSE_QCMS) |
| react | 19.3.1 | MIT | [react@19.3.1-LICENSE](licenses/react@19.3.1-LICENSE) |
| react-dom | 19.3.1 | MIT | [react-dom@19.3.1-LICENSE](licenses/react-dom@19.3.1-LICENSE) |
| sax | 1.6.1 | BlueOak-1.0.0 | [sax@1.6.1-LICENSE.md](licenses/sax@1.6.1-LICENSE.md) |
| scheduler | 0.28.0 | MIT | [scheduler@0.28.0-LICENSE](licenses/scheduler@0.28.0-LICENSE) |
| semver | 7.7.4 | ISC | [semver@7.7.4-LICENSE](licenses/semver@7.7.4-LICENSE) |
| tiny-typed-emitter | 2.1.0 | MIT | [tiny-typed-emitter@2.1.0-LICENSE](licenses/tiny-typed-emitter@2.1.0-LICENSE) |
| universalify | 2.0.1 | MIT | [universalify@2.0.1-LICENSE](licenses/universalify@2.0.1-LICENSE) |
| zod | 4.6.7 | MIT | [zod@4.6.7-LICENSE](licenses/zod@4.6.7-LICENSE) |
| zustand | 5.0.16 | MIT | [zustand@5.0.16-LICENSE](licenses/zustand@5.0.16-LICENSE) |
| @fastify/ajv-compiler | 4.0.7 | MIT | [@fastify_ajv-compiler@4.0.7-LICENSE](licenses/@fastify_ajv-compiler@4.0.7-LICENSE) |
| @fastify/busboy | 3.2.4 | MIT | [@fastify_busboy@3.2.4-deps_dicer_LICENSE](licenses/@fastify_busboy@3.2.4-deps_dicer_LICENSE)<br>[@fastify_busboy@3.2.4-LICENSE](licenses/@fastify_busboy@3.2.4-LICENSE) |
| @fastify/deepmerge | 3.2.4 | MIT | [@fastify_deepmerge@3.2.4-LICENSE](licenses/@fastify_deepmerge@3.2.4-LICENSE) |
| @fastify/error | 4.2.1 | MIT | [@fastify_error@4.2.1-LICENSE](licenses/@fastify_error@4.2.1-LICENSE) |
| @fastify/fast-json-stringify-compiler | 5.1.1 | MIT | [@fastify_fast-json-stringify-compiler@5.1.1-LICENSE](licenses/@fastify_fast-json-stringify-compiler@5.1.1-LICENSE) |
| @fastify/forwarded | 3.1.2 | MIT | [@fastify_forwarded@3.1.2-LICENSE](licenses/@fastify_forwarded@3.1.2-LICENSE) |
| @fastify/merge-json-schemas | 0.2.2 | MIT | [@fastify_merge-json-schemas@0.2.2-LICENSE](licenses/@fastify_merge-json-schemas@0.2.2-LICENSE) |
| @fastify/multipart | 10.1.6 | MIT | [@fastify_multipart@10.1.6-LICENSE](licenses/@fastify_multipart@10.1.6-LICENSE) |
| @fastify/proxy-addr | 5.1.2 | MIT | [@fastify_proxy-addr@5.1.2-LICENSE](licenses/@fastify_proxy-addr@5.1.2-LICENSE) |
| @pdf-lib/standard-fonts | 1.0.0 | MIT | [@pdf-lib_standard-fonts@1.0.0-LICENSE.md](licenses/@pdf-lib_standard-fonts@1.0.0-LICENSE.md) |
| @pdf-lib/upng | 1.0.1 | MIT | [@pdf-lib_upng@1.0.1-LICENSE](licenses/@pdf-lib_upng@1.0.1-LICENSE) |
| @pinojs/redact | 0.4.0 | MIT | [@pinojs_redact@0.4.0-LICENSE](licenses/@pinojs_redact@0.4.0-LICENSE) |
| abstract-logging | 2.0.1 | MIT | [AbstractLogging-MIT.txt](upstream/AbstractLogging-MIT.txt) |
| fast-uri | 3.1.9 | BSD-3-Clause | [fast-uri@3.1.9-LICENSE](licenses/fast-uri@3.1.9-LICENSE) |
| ajv | 8.20.0 | MIT | [ajv@8.20.0-LICENSE](licenses/ajv@8.20.0-LICENSE) |
| ajv-formats | 3.0.1 | MIT | [ajv-formats@3.0.1-LICENSE](licenses/ajv-formats@3.0.1-LICENSE) |
| atomic-sleep | 1.0.0 | MIT | [atomic-sleep@1.0.0-LICENSE](licenses/atomic-sleep@1.0.0-LICENSE) |
| avvio | 9.3.1 | MIT | [avvio@9.3.1-LICENSE](licenses/avvio@9.3.1-LICENSE) |
| bmp-js | 0.1.0 | MIT | [bmp-js@0.1.0-LICENSE](licenses/bmp-js@0.1.0-LICENSE) |
| citeproc | 2.5.0 | CPAL-1.0+ OR AGPL-3.0-or-later | [citeproc@2.5.0-LICENSE](licenses/citeproc@2.5.0-LICENSE) |
| cookie | 2.0.1 | MIT | [cookie@2.0.1-LICENSE](licenses/cookie@2.0.1-LICENSE) |
| dequal | 2.0.3 | MIT | [dequal@2.0.3-license](licenses/dequal@2.0.3-license) |
| fast-decode-uri-component | 1.0.1 | MIT | [fast-decode-uri-component@1.0.1-LICENSE](licenses/fast-decode-uri-component@1.0.1-LICENSE) |
| fast-deep-equal | 3.1.3 | MIT | [fast-deep-equal@3.1.3-LICENSE](licenses/fast-deep-equal@3.1.3-LICENSE) |
| fast-json-stringify | 7.2.0 | MIT | [fast-json-stringify@7.2.0-LICENSE](licenses/fast-json-stringify@7.2.0-LICENSE) |
| fast-querystring | 1.1.2 | MIT | [fast-querystring@1.1.2-LICENSE](licenses/fast-querystring@1.1.2-LICENSE) |
| fast-uri | 4.2.3 | BSD-3-Clause | [fast-uri@4.2.3-LICENSE](licenses/fast-uri@4.2.3-LICENSE) |
| fastify | 5.12.7 | MIT | [fastify@5.12.7-LICENSE](licenses/fastify@5.12.7-LICENSE) |
| fastify-plugin | 6.0.1 | MIT | [fastify-plugin@6.0.1-LICENSE](licenses/fastify-plugin@6.0.1-LICENSE) |
| fastq | 1.20.3 | ISC | [fastq@1.20.3-LICENSE](licenses/fastq@1.20.3-LICENSE) |
| fflate | 0.8.3 | MIT | [fflate@0.8.3-LICENSE](licenses/fflate@0.8.3-LICENSE) |
| find-my-way | 9.10.0 | MIT | [find-my-way@9.10.0-LICENSE](licenses/find-my-way@9.10.0-LICENSE) |
| idb-keyval | 6.3.0 | Apache-2.0 | [idb-keyval@6.3.0-LICENCE](licenses/idb-keyval@6.3.0-LICENCE)<br>[idb-keyval@6.3.0-APACHE-2.0.txt](licenses/idb-keyval@6.3.0-APACHE-2.0.txt) |
| ipaddr.js | 2.5.0 | MIT | [ipaddr.js@2.5.0-LICENSE](licenses/ipaddr.js@2.5.0-LICENSE) |
| is-url | 1.2.4 | MIT | [is-url@1.2.4-LICENSE-MIT](licenses/is-url@1.2.4-LICENSE-MIT) |
| json-schema-ref-resolver | 3.0.1 | MIT | [json-schema-ref-resolver@3.0.1-LICENSE](licenses/json-schema-ref-resolver@3.0.1-LICENSE) |
| json-schema-traverse | 1.0.0 | MIT | [json-schema-traverse@1.0.0-LICENSE](licenses/json-schema-traverse@1.0.0-LICENSE) |
| light-my-request | 6.8.0 | BSD-3-Clause | [light-my-request@6.8.0-LICENSE](licenses/light-my-request@6.8.0-LICENSE) |
| node-fetch | 2.7.0 | MIT | [node-fetch@2.7.0-LICENSE.md](licenses/node-fetch@2.7.0-LICENSE.md) |
| on-exit-leak-free | 2.1.2 | MIT | [on-exit-leak-free@2.1.2-LICENSE](licenses/on-exit-leak-free@2.1.2-LICENSE) |
| opencollective-postinstall | 2.0.3 | MIT | [opencollective-postinstall@2.0.3-LICENSE](licenses/opencollective-postinstall@2.0.3-LICENSE) |
| pako | 1.0.11 | (MIT AND Zlib) | [pako@1.0.11-LICENSE](licenses/pako@1.0.11-LICENSE) |
| pdf-lib | 1.17.1 | MIT | [pdf-lib@1.17.1-LICENSE.md](licenses/pdf-lib@1.17.1-LICENSE.md) |
| pino | 10.4.0 | MIT | [pino@10.4.0-LICENSE](licenses/pino@10.4.0-LICENSE) |
| pino-abstract-transport | 3.0.0 | MIT | [pino-abstract-transport@3.0.0-LICENSE](licenses/pino-abstract-transport@3.0.0-LICENSE) |
| pino-std-serializers | 7.1.0 | MIT | [pino-std-serializers@7.1.0-LICENSE](licenses/pino-std-serializers@7.1.0-LICENSE) |
| process-warning | 5.1.1 | MIT | [process-warning@5.1.1-LICENSE](licenses/process-warning@5.1.1-LICENSE) |
| quick-format-unescaped | 4.0.4 | MIT | [quick-format-unescaped@4.0.4-LICENSE](licenses/quick-format-unescaped@4.0.4-LICENSE) |
| real-require | 1.0.0 | MIT | [real-require@1.0.0-LICENSE.md](licenses/real-require@1.0.0-LICENSE.md) |
| regenerator-runtime | 0.13.11 | MIT | [regenerator-runtime@0.13.11-LICENSE](licenses/regenerator-runtime@0.13.11-LICENSE) |
| require-from-string | 2.0.2 | MIT | [require-from-string@2.0.2-license](licenses/require-from-string@2.0.2-license) |
| ret | 0.5.1 | MIT | [ret@0.5.1-LICENSE](licenses/ret@0.5.1-LICENSE) |
| reusify | 1.1.0 | MIT | [reusify@1.1.0-LICENSE](licenses/reusify@1.1.0-LICENSE) |
| rfdc | 1.4.1 | MIT | [rfdc@1.4.1-LICENSE](licenses/rfdc@1.4.1-LICENSE) |
| safe-regex2 | 5.1.2 | MIT | [safe-regex2@5.1.2-LICENSE](licenses/safe-regex2@5.1.2-LICENSE) |
| safe-stable-stringify | 2.5.0 | MIT | [safe-stable-stringify@2.5.0-LICENSE](licenses/safe-stable-stringify@2.5.0-LICENSE) |
| secure-json-parse | 4.1.1 | BSD-3-Clause | [secure-json-parse@4.1.1-LICENSE](licenses/secure-json-parse@4.1.1-LICENSE) |
| semver | 7.8.5 | ISC | [semver@7.8.5-LICENSE](licenses/semver@7.8.5-LICENSE) |
| set-cookie-parser | 3.2.1 | MIT | [set-cookie-parser@3.2.1-LICENSE](licenses/set-cookie-parser@3.2.1-LICENSE) |
| sonic-boom | 4.2.1 | MIT | [sonic-boom@4.2.1-LICENSE](licenses/sonic-boom@4.2.1-LICENSE) |
| split2 | 4.2.0 | ISC | [split2@4.2.0-LICENSE](licenses/split2@4.2.0-LICENSE) |
| tesseract.js | 7.0.0 | Apache-2.0 | [tesseract.js@7.0.0-LICENSE.md](licenses/tesseract.js@7.0.0-LICENSE.md) |
| tesseract.js-core | 7.0.0 | Apache-2.0 | [tesseract.js-core@7.0.0-LICENSE](licenses/tesseract.js-core@7.0.0-LICENSE) |
| thread-stream | 4.2.0 | MIT | [thread-stream@4.2.0-LICENSE](licenses/thread-stream@4.2.0-LICENSE) |
| toad-cache | 3.7.4 | MIT | [toad-cache@3.7.4-LICENSE](licenses/toad-cache@3.7.4-LICENSE) |
| tr46 | 0.0.3 | MIT | [tr46-MIT.txt](upstream/tr46-MIT.txt) |
| tslib | 1.14.1 | 0BSD | [tslib@1.14.1-LICENSE.txt](licenses/tslib@1.14.1-LICENSE.txt) |
| wasm-feature-detect | 1.9.0 | Apache-2.0 | [wasm-feature-detect@1.9.0-LICENSE](licenses/wasm-feature-detect@1.9.0-LICENSE) |
| webidl-conversions | 3.0.1 | BSD-2-Clause | [webidl-conversions@3.0.1-LICENSE.md](licenses/webidl-conversions@3.0.1-LICENSE.md) |
| whatwg-url | 5.0.0 | MIT | [whatwg-url@5.0.0-LICENSE.txt](licenses/whatwg-url@5.0.0-LICENSE.txt) |
| zlibjs | 0.3.1 | MIT | [zlibjs@0.3.1-LICENSE](licenses/zlibjs@0.3.1-LICENSE) |

## 非 npm 随包组件（机器可读清单）

以下组件不经过 npm 依赖树进入安装包，却实际随包分发：安装器 stub 与插件、Electron 运行时平台文件、FFmpeg、预编译原生二进制、内嵌 WASM、随包源码归档。逐条记录（含代表性随包实物路径、字节数、SHA-256）在 `legal/inventory.json`：平台运行时条目在 `runtime[]`，其余在 `bundled[]`（本表来自同一批条目，组件名与版本即清单中的 `name`/`version`）。PDF.js 的 CMaps/标准字体/ICC 属于 pdfjs-dist 包内资源，以「PDF.js WASM 解码器」条目整组声明（其逐文件哈希以官方 pdfjs-dist@6.4.299 包核对）；字体以 `fonts[].artifacts` 逐文件登记仓库源 woff2，另在 `asarFonts` 逐路径登记 app.asar 内 9 个 woff2 与 10 个 Foxit 字体×3 路径（共 30 份）的 bytes/sha256。`source.verified` 为 `false` 的表示上游未发布可对照的官方哈希或二进制只在安装器/工具缓存中，原因写在该条目的 `source.reason`。

| 组件 | 版本 | 类别 | 许可证 | 来源核对 |
|---|---|---|---|---|
| Electron 运行时二进制（第三方 DLL / ICU / Pak / V8 快照） | 44.5.1 | Electron 运行时 | BSD-3-Clause 等（逐组件声明见 Chromium 第三方声明） | 来源哈希已核对 |
| FFmpeg（Electron 内置 ffmpeg.dll） | Electron 44.5.1 内置构建 | 运行时（FFmpeg） | LGPL-2.1-or-later | 来源哈希已核对 |
| CSL locale（zh-CN、en-US） | locales@1d8cae8d | csl-style | CC-BY-SA-3.0 | 来源哈希已核对 |
| NSIS 安装器 stub | NSIS 3.04（electron-builder-binaries 重打包包名 nsis-3.0.4.1） | 安装器 stub | zlib/libpng License | 来源哈希已核对 |
| nsis7z.dll | 19.00（Nsis7z 19.00，基于 7-Zip 19.00） | 安装器插件 | 7-Zip License（GNU LGPL-2.1+ 及 BSD 条款，含 unRAR 限制） | 来源哈希未核对（原因见 inventory.json 的 source.reason） |
| StdUtils.dll | 1.1.4.0 | 安装器插件 | GNU LGPL-2.1-or-later | 来源哈希未核对（原因见 inventory.json 的 source.reason） |
| UAC.dll | 0.2.4c | 安装器插件 | ZLIB/LIBPNG License | 来源哈希已核对 |
| elevate.exe | Elevate 1.0.0.2894（随 NSIS 3.04 / electron-builder nsis-resources 3.4.1 提供） | 安装器辅助程序 | MIT | 来源哈希未核对（原因见 inventory.json 的 source.reason） |
| @napi-rs/canvas 预编译原生二进制（Skia / ICU / SBOM 142 个组件） | 1.0.13 | 预编译原生二进制 | MIT（@napi-rs/canvas）及 SBOM 内各组件自身许可证（BSD-3-Clause、MPL-2.0、Apache-2.0 等） | 来源哈希已核对 |
| MPL-2.0 组件源码归档（cssparser / cssparser-macros / dtoa-short / selectors） | cssparser 0.38.0、cssparser-macros 0.7.0、dtoa-short 0.3.5、selectors 0.41.0 | 随包源码归档 | MPL-2.0 | 来源哈希已核对 |
| tesseract.js-core WASM（内嵌 Tesseract / Leptonica / libjpeg (IJG) / libpng / libtiff / libwebp / giflib / openlibm / zlib） | tesseract.js-core 7.0.0 | 内嵌 WASM | Apache-2.0（tesseract.js-core）及内嵌组件各自许可证 | 来源哈希已核对 |
| PDF.js WASM 解码器（JBIG2 / OpenJPEG / QCMS） | 6.4.299（pdfjs-dist） | 内嵌 WASM | Apache-2.0 / BSD-3-Clause / MIT 等（逐组件见 PDFJS-WASM-THIRD-PARTY.md） | 来源哈希已核对 |

安装器容器：`apps/desktop/release/Studianda-Setup-0.1.64.exe`（211810142 B，SHA-256 `01a3c67025a6df6d9bd080f728cb408ed2446ac723c506cbcdcfef94de5b2ea9`）；随其分发的组件：NSIS 安装器 stub、nsis7z.dll、StdUtils.dll、UAC.dll、elevate.exe。

## 随包字体

字体文件由 `scripts/build-fonts.py` 从官方发行物生成（冻结静态字重 + 子集化 + woff2），不属于 npm 依赖树，故单独列出。逐文件的字节数与 SHA-256 见 `legal/inventory.json` 的 `fonts[].artifacts`，并与 `packages/ui/src/styles/assets/fonts/fonts.manifest.json` 交叉核对。旧版无运行时使用方的水印 TTF 已从构建、清单与随包资源中移除。

| 字体 | 版本 | 部署别名 | 许可证 | 许可证文件 |
|---|---|---|---|---|
| Noto Serif CJK SC | 2.003 | `Studianda Serif` | SIL Open Font License 1.1 | [font-noto-serif-cjk-sc-NotoSerifCJK-OFL-1.1.txt](licenses/font-noto-serif-cjk-sc-NotoSerifCJK-OFL-1.1.txt) |
| Noto Sans CJK SC | 2.004 | `Studianda Sans` | SIL Open Font License 1.1 | [font-noto-sans-cjk-sc-NotoSansCJK-OFL-1.1.txt](licenses/font-noto-sans-cjk-sc-NotoSansCJK-OFL-1.1.txt) |
| LXGW WenKai GB（霞鹜文楷 GB） | 1.530 | `Studianda Kai` | SIL Open Font License 1.1 | [font-lxgw-wenkai-gb-LXGWWenKaiGB-OFL-1.1.txt](licenses/font-lxgw-wenkai-gb-LXGWWenKaiGB-OFL-1.1.txt) |
| Noto Serif | 2.015 | `Studianda Serif Latin` | SIL Open Font License 1.1 | [font-noto-serif-latin-NotoLatin-OFL-1.1.txt](licenses/font-noto-serif-latin-NotoLatin-OFL-1.1.txt) |
| Noto Sans | 2.015 | `Studianda Sans Latin` | SIL Open Font License 1.1 | [font-noto-sans-latin-NotoLatin-OFL-1.1.txt](licenses/font-noto-sans-latin-NotoLatin-OFL-1.1.txt) |

- `Studianda Serif`：字重 400 / 600；已按 OFL 第 3 条改名（原保留名：null），版权声明、作者与许可字段原样保留；版权声明：© 2017-2024 Adobe (http://www.adobe.com/).；来源 https://github.com/notofonts/noto-cjk/releases；覆盖口径见 `legal/fonts.json`。
- `Studianda Sans`：字重 400 / 500；已按 OFL 第 3 条改名（原保留名：Source），版权声明、作者与许可字段原样保留；版权声明：© 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.；来源 https://github.com/notofonts/noto-cjk/releases；覆盖口径见 `legal/fonts.json`。
- `Studianda Kai`：字重 400；已按 OFL 第 3 条改名（原保留名：霞鹜 / 霞鶩 / 落霞孤鹜 / 落霞孤鶩 / LXGW），版权声明、作者与许可字段原样保留；版权声明：Copyright 2022-2026 LXGW (https://github.com/lxgw/LxgwWenKaiGB), with Reserved Font Name '霞鹜', '霞鶩', '落霞孤鹜', '落霞孤鶩' and 'LXGW'. Copyright 2020 The Klee Project Authors (https://github.com/fontworks-fonts/Klee)；来源 https://github.com/lxgw/LxgwWenKaiGB/releases；覆盖口径见 `legal/fonts.json`。
- `Studianda Serif Latin`：字重 400 / 600；已按 OFL 第 3 条改名（原保留名：null），版权声明、作者与许可字段原样保留；版权声明：Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)；来源 https://github.com/notofonts/latin-greek-cyrillic；覆盖口径见 `legal/fonts.json`。
- `Studianda Sans Latin`：字重 400 / 500；已按 OFL 第 3 条改名（原保留名：null），版权声明、作者与许可字段原样保留；版权声明：Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)；来源 https://github.com/notofonts/latin-greek-cyrillic；覆盖口径见 `legal/fonts.json`。

## 内嵌原生二进制（native binary）/ WASM / 安装器组件

以下组件内嵌在二进制、WASM 或安装器中，不单独出现在 node_modules 依赖树；本节的许可证原文均在 `legal/upstream/` 下随包分发。这些组件已全部纳入机器可读清单：Electron 运行时平台文件（DLL/ICU/Pak/V8 快照）与 FFmpeg 在 `legal/inventory.json` 的 `runtime[]`，安装器组件、预编译原生二进制、内嵌 WASM 与随包源码归档在 `bundled[]`，随包字体在 `fonts[]`；每条都带随包实物路径、字节数与 SHA-256，来源哈希无法与官方发布物核对的条目标 `source.verified: false` 并写明原因。下表组件名与版本即 `inventory.json` 中的 `name`/`version`。

- @napi-rs/canvas 原生二进制（Node-API native addon，`bundled[]` 中 name「@napi-rs/canvas 预编译原生二进制（Skia / ICU / SBOM 142 个组件）」、version 1.0.13）：包含 Skia、ICU、libavif 0.14.0 / libavif-sys 0.17.0、libaom-sys 0.17.2（BSD-2-Clause）、libjpeg-turbo（IJG/BSD/Zlib）、libloading 0.9.0（ISC）、foldhash 0.2.0 / bytemuck 1.25.2（Zlib）、MPL-2.0 组件（cssparser、cssparser-macros、dtoa-short、selectors）等 142 个 SBOM 组件。清单与逐组件许可证类型见 `upstream/official/napi-canvas/NAPI-CANVAS-THIRD-PARTY.md` 、`COMPONENTS.md` 、`COMPONENT-LICENSES.md` 与 `sbom.cdx.json`，原文见同目录。四个 MPL-2.0 组件的**未修改上游源码归档**随包提供于 `upstream/official/napi-canvas/mpl-sources/`（含 SHA-256 清单，`bundled[]` 中 name「MPL-2.0 组件源码归档（cssparser / cssparser-macros / dtoa-short / selectors）」），同时保留官方仓库地址。
- Tesseract.js-core WASM（`bundled[]` 中 name「tesseract.js-core WASM（内嵌 Tesseract / Leptonica / libjpeg (IJG) / libpng / libtiff / libwebp / giflib / openlibm / zlib）」、version「tesseract.js-core 7.0.0」）：内嵌 Tesseract、Leptonica、giflib、**IJG libjpeg（LuaDist/libjpeg 9a，不是 libjpeg-turbo）**、libpng、libtiff、libwebp、openlibm、zlib；说明见 `upstream/Tesseract-core-THIRD-PARTY.md`，原文见 `upstream/official/tesseract-core/`（实际 IJG 条款在 `libjpeg-README-IJG.txt`）。其 Tesseract 来自 `naptha/tesseract.js-core` 为 WebAssembly 适配而修改的上游分支（官方 `.gitmodules` 指向 `Balearica/tesseract`；本项目未修改该 WASM），修改清单与源码地址见 `upstream/official/tesseract-core/README.md`。
- PDF.js WASM / 资源（`bundled[]` 中 name「PDF.js WASM 解码器（JBIG2 / OpenJPEG / QCMS）」、version 6.4.299（pdfjs-dist））：JBIG2、OpenJPEG、QCMS、CMaps、标准字体、ICC；说明见 `upstream/official/pdfjs-wasm/PDFJS-WASM-THIRD-PARTY.md`。
- tesseract.js 预构建 dist：内嵌 buffer 6.0.3（MIT）、ieee754 1.2.1（BSD-3-Clause）、regenerator-runtime（MIT）、zlib.js（MIT）；buffer/ieee754 原文见 `upstream/official/tesseract-embedded/`。
- NSIS 安装器 stub（`bundled[]` 中 name「NSIS 安装器 stub」、version NSIS 3.04）：安装器 stub 使用 NSIS **3.04**（由 electron-builder-binaries 重打包为包名 `nsis-3.0.4.1`，`makensis /VERSION` 实测 v3.04；zlib/libpng license），许可证原文见 `upstream/official/nsis-COPYING.txt`。
- nsis7z.dll（`bundled[]` 中 name「nsis7z.dll」、version「19.00（Nsis7z 19.00，基于 7-Zip 19.00）」）：NSIS 的 7z 解压插件（安装时解压 app-64.7z），基于 7-Zip 19.00 源码（Nik Medved / Igor Pavlov）；按 7-Zip License（GNU LGPL-2.1+，含 unRAR 限制）分发。许可原文、来源与完整对应源码见 `upstream/official/nsis7z/`；实际随包 DLL 的来源包与 SHA-256 见该目录 `README.md`。安装器“work that uses the Library”的构建材料与 §6(c) 书面要约见 `upstream/official/nsis-plugins/NSIS-SOURCE-OFFER.md`。
- StdUtils.dll（`bundled[]` 中 name「StdUtils.dll」、version 1.1.4.0）：NSIS 插件（electron-builder 模板使用），作者 LoRd_MuldeR；按 GNU LGPL-2.1-or-later 分发，许可、澄清说明与完整对应源码见 `upstream/official/nsis-plugins/stdutils/`；安装器构建材料与 §6(c) 书面要约见 `upstream/official/nsis-plugins/NSIS-SOURCE-OFFER.md`。
- electron-builder / app-builder-lib 26.18.0：构建期使用其 NSIS 模板生成安装器（MIT，Copyright (c) 2015 Loopline Systems）；不随包分发其源码或二进制，但安装器脚本由其模板生成，声明见 `upstream/official/electron-builder-NOTICE.md` 与 `upstream/official/repos/electron-userland_electron-builder-LICENSE.txt`。
- UAC.dll（`bundled[]` 中 name「UAC.dll」、version 0.2.4c）：NSIS 提权插件，作者 Anders；按 ZLIB/LIBPNG License 分发，许可与源码见 `upstream/official/nsis-plugins/uac/`；本安装器使用 electron-builder `nsis-resources-3.4.1` 的 `x86-unicode/UAC.dll`（14,848 字节，SHA-256 `2F7F8FC05DC4FD0D5CDA501B47E4433357E887BBFED7292C028D99C73B52DC08`），未修改。
- elevate.exe（`bundled[]` 中 name「elevate.exe」、version「Elevate 1.0.0.2894（随 NSIS 3.04 / electron-builder nsis-resources 3.4.1 提供）」）：NSIS 提权辅助程序（MIT，Copyright (c) 2007 Johannes Passing），原文见 `upstream/official/elevate-MIT.txt`。
- FFmpeg（`runtime[]` 中 name「FFmpeg（Electron 内置 ffmpeg.dll）」）：Electron 内置 `ffmpeg.dll`（LGPL-2.1-or-later，Electron 官方构建，未修改）；许可证见 `upstream/official/ffmpeg-LGPL-2.1.txt`，**LGPL 2.1 §6(c) 书面源码要约**见 `upstream/official/ffmpeg-SOURCE-OFFER.md`（三年有效，接收方无需预先回应），构建说明见 `legal/COMPATIBILITY.md`。
- Electron 运行时二进制（`runtime[]` 中 name「Electron 运行时二进制（第三方 DLL / ICU / Pak / V8 快照）」、version 44.5.1，`ffmpeg.dll`、`d3dcompiler_47.dll`、`dxcompiler.dll`、`dxil.dll`、`vulkan-1.dll`、`vk_swiftshader.dll`、`icudtl.dat` 等）：由 Electron/Chromium 发行物原样提供、本项目未修改；版权与许可声明随 `electron/LICENSE.txt` 与 `electron/LICENSES.chromium.html` 分发，补充说明见 `upstream/official/electron-runtime-dlls.md`；其中 `d3dcompiler_47.dll` 的 Microsoft Windows SDK Distributable Code 官方依据与许可原文见 `upstream/official/windows-sdk/`。
- pako 的 zlib 兼容层：zlib 许可通知见 `upstream/official/pako-zlib-README.txt`（`NOTICE.html` 也收录全文）。
- **citeproc-js（`citeproc@2.5.0`，`CPAL-1.0+ OR AGPL-3.0-or-later`）**：本项目按 **CPAL 1.0** 选项分发。上游 npm 元数据原样写作 `CPAL-1.0 OR AGPL-1.0`，但随包 `LICENSE` 原文（22 行，Copyright (c) 2009-2019 Frank Bennett）实为 CPAL 1.0 或更高版本、或 AGPL 3.0 或更高版本，本项目以原文为准。该短声明不是完整许可正文；CPAL 1.0 与 AGPL 3.0 官方全文已逐字节补入 `upstream/official/citeproc/`，并在本文件与 `NOTICE.html` 全文收录。按 CPAL 1.0 §3.6 的源码通知：随包 `citeproc_commonjs.js` 是 npm `citeproc@2.5.0` 的未修改文件，源码可从官方仓库 tag `2.5.0`（<https://github.com/zotero/citeproc-js/tree/2.5.0>，npm 元数据中的 `juris-m/citeproc-js` 重定向至此）或官方 npm 发布物 <https://registry.npmjs.org/citeproc/-/citeproc-2.5.0.tgz> 免费获取；来源、字节与哈希见 `upstream/official/citeproc/SOURCES.md`。上游短声明与两选项权利仍保留，接收者依其获得的 CPAL / AGPL 权利不因本项目许可而改变。
- **CSL locale 的归属**：本软件使用 **[Citation Style Language（CSL）项目](https://citationstyles.org/)** 的 locale（来自 citation-style-language/locales）。2 个 locale 按官方固定提交逐字节未修改分发，CC-BY-SA 3.0；译者及许可全文见 `csl/README.md` 与 `csl/CC-BY-SA-3.0.txt`。本软件不内置引用样式，用户导入的样式由用户自行提供。本软件与 CSL 项目无隶属或背书关系。

> 安装器**不随包分发、也不调用 WinShell 插件**：该插件上游只有 "Freeware" 标注、没有许可文本或源码，不构成再分发授权。本项目固定的 electron-builder / app-builder-lib 26.18.0 的 NSIS 模板中已**不存在任何 WinShell 调用**，`scripts/patch-nsis-templates.mjs` 作为幂等防回归措施仍保留：如模板再出现该调用，就改写成 `apps/desktop/build/nsis/aumid.nsh` 的宏（NSIS 自带 System 插件 + Windows 公开 API），快捷方式 AUMID 仍照常写入/清除。实测安装器内 `$PLUGINSDIR` 无 `WinShell.dll`。证据见 `upstream/official/nsis-plugins/winshell/README.md`。

## 强制署名与特别声明

- **IJG libjpeg（Tesseract WASM）与 libjpeg-turbo（`skia.node`）**：二者不是同一个库。按 2026-12-19 对 `naptha/tesseract.js-core@v7.0.0` 官方 `.gitmodules`、构建脚本的核对，Tesseract 内嵌的是 `LuaDist/libjpeg` 的 IJG libjpeg 9a（不是 libjpeg-turbo），实际条款原文为 `upstream/official/tesseract-core/libjpeg-README-IJG.txt`；`@napi-rs/canvas` 的 `skia.node` 才是 libjpeg-turbo（IJG + Modified BSD/Zlib），其原文在 `upstream/official/napi-canvas/libjpeg-turbo-LICENSE.md`。随包二进制均为未修改上游发行物；两类许可都要求在只分发二进制时在产品文档中写明：`This software is based in part on the work of the Independent JPEG Group.`
- **MPL-2.0**：cssparser、cssparser-macros、dtoa-short、selectors 四个组件按 MPL-2.0 §3.2(a) 随包提供未修改源码归档（见上文 `mpl-sources/`），并同时给出官方仓库地址。
- **随包字体**：9 个界面/导出 woff2（五族）按各自自身许可分发，不属于本项目许可范围；逐款许可、版权行、保留名与改名说明见 `legal/fonts.json`、`legal/font-licenses/README.md` 与本文件「随包字体」一节。旧版无运行时使用方的 `StudiandaWatermark.ttf` 已从构建、清单与随包资源中移除，不再分发。
- **PDF.js 标准字体（不是 Studianda 字体族）**：`pdfjs-dist@6.4.299` 的 `standard_fonts/` 另随包携带 10 个未修改、未改名的标准字体程序（文件名为 FoxitDingbats、FoxitFixed、FoxitFixedBold、FoxitFixedBoldItalic、FoxitFixedItalic、FoxitSerif、FoxitSerifBold、FoxitSerifBoldItalic、FoxitSerifItalic、FoxitSymbol，扩展名 `.pfb`），用于渲染未嵌入字体的 PDF。上游 `external/standard_fonts/README.md` 说明其从 Pdfium 提取；其内部名 `ChromSerifOTF`/`ChromFixedOTF`/`ChromDingbatsOTF`/`ChromSymbolOTF` 是 PDFium 官方 `core/fxge/fontdata/chromefontdata/` 的字体数据名称，10 个文件已与 PDFium 官方源码字节数组逐字节核对一致，源码头写明 Copyright 2014 PDFium Authors、2014 Foxit Software、BSD 风格许可。随附 `licenses/pdfjs-dist@6.4.299-standard_fonts_LICENSE_FOXIT`（Copyright 2014 PDFium Authors，BSD 风格三条款，1553 字节）已足够；不适用 OFL。PDF.js 的 Apache-2.0 与 PDFium 的 BSD 风格许可均不要求在再分发时附上全部可选字体，排除 npm 包内的 `LiberationSans-*.ttf` 不构成违约，仅使 Helvetica/Arial 等替代映射可能回退系统字体；若纳入 Liberation 需按 GPLv2＋字体例外处理。详见 `legal/font-licenses/README.md` §1.1。


## 运行时下载、不随包分发的资源

- Tesseract 语言训练数据（允许选择的目录为 eng、chi_sim、chi_tra、jpn、kor、deu、fra、rus）：**不内置、不随包分发**（源码树、依赖、app.asar 与安装包内无语言模型；WASM 只是引擎）。用户在本机 OCR 设置里主动点「下载所选语言包」后，主进程才从 Tesseract 官方 `tessdata_fast` 的 `main` 按需下载（Apache-2.0，<https://github.com/tesseract-ocr/tessdata_fast>）。每次新下载会先向 GitHub 官方 Contents API 取元数据（<https://api.github.com/repos/tesseract-ocr/tessdata_fast/contents/语言代码.traineddata?ref=main>），主下载为官方 raw（<https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/语言代码.traineddata>）；raw 不可达时才回退同一官方 API 的 raw 内容，两者均为 HTTPS、同一仓库/文件，不使用第三方镜像。官方许可原文及许可原文哈希（模型不固定版本、无静态逐语言哈希）见 `legal/upstream/Tesseract-tessdata-APACHE-2.0.txt`、`legal/upstream/official/tessdata_fast-SOURCES.json`。**隐私**：下载前必先请求 `api.github.com`，下载请求及回退连接 GitHub，会暴露 IP、请求时间、User-Agent 和所选语言代码；不上传文献、页面图像、笔记或问题。**缓存**：下载写入 `<dataDir>/ocr-tessdata/langs/<code>.traineddata`；首次成功 OCR 后 tesseract.js 还会写并优先读取 `<dataDir>/ocr-tessdata/<code>.traineddata`。删除整个资料数据目录可移除两者，仅删 `langs/` 可能遗留父目录缓存。**完整性边界**：本流程不固定版本、不维护静态逐语言 SHA-256。只对新下载字节核对：元数据可达时校验 `size` 与 git blob SHA-1；元数据不可达时仅检查解压后是否不少于 100,000 字节（十进制，约 97.7 KiB）。已存在且不少于 100,000 字节的文件直接视为已安装，不再复核或重下，因此不能声称修复已有缓存损坏。该下载是用户从上游获取数据，本项目未随包再分发训练数据；
- Tesseract.js-core WASM 实际内嵌 IJG libjpeg（LuaDist/libjpeg 9a），不是 libjpeg-turbo；完整说明、许可原文与版本证据见 `legal/upstream/Tesseract-core-THIRD-PARTY.md`、`legal/upstream/official/tesseract-core/`。
- electron-builder / app-builder-lib 26.18.0（MIT）：仅构建期使用，安装器 NSIS 脚本由其模板生成；不随包分发其源码或构建二进制。声明见 legal/upstream/official/electron-builder-NOTICE.md 与 legal/upstream/official/repos/electron-userland_electron-builder-LICENSE.txt；
- Tesseract.js-core 的 WASM 内嵌 Tesseract、Leptonica、giflib、libjpeg、libpng、libtiff、libwebp、openlibm、zlib；官方许可证已补入 legal/upstream/official/tesseract-core/，说明见 legal/upstream/Tesseract-core-THIRD-PARTY.md；其 Tesseract 为 naptha/tesseract.js-core 为 WebAssembly 适配而修改的上游分支（本项目未修改该 WASM），修改清单见 legal/upstream/official/tesseract-core/README.md；
- @napi-rs/canvas 原生二进制（Node-API native addon）包含 Skia、ICU 和 Rust 组件；SBOM 与 Skia/ICU/MPL/各 Rust 组件许可证已补入 legal/upstream/official/napi-canvas/，SBOM 142 个组件均已给出许可证认定；其中上游 SBOM 自身有 9 个组件 license 字段为空（skia 二进制、canvas、skia-fontations、clap 系列、anstyle、strsim、cxxbridge-cmd），已由本项目在 `COMPONENTS.json` 补注，依据与原文见 `NAPI-CANVAS-THIRD-PARTY.md`；具体版权行见该目录下对应组件原文；其中 MPL-2.0 组件（cssparser 0.38.0、cssparser-macros 0.7.0、dtoa-short 0.3.5、selectors 0.41.0）的源码可从 https://github.com/servo/rust-cssparser 、https://github.com/upsuper/dtoa-short 、https://github.com/servo/stylo 获取，许可证原文见 legal/upstream/official/napi-canvas/MPL-2.0.txt；
- PDF.js 的 WASM 解码组件（JBIG2、OpenJPEG、QCMS）以及 CMaps、标准字体、ICC 随应用分发；它们属于 pdfjs-dist 包内资源，不是新增 npm 依赖，许可证和版权声明见 legal/upstream/official/pdfjs-wasm/；
- Pi coding agent（MIT）：**不随包分发**；用户明确安装后从官方 npm `@earendil-works/pi-coding-agent` 下载最新稳定版。版本与 sha512 只信任官方 registry 元数据；官方 tarball 网络不可用（连接失败/超时/连接停滞/5xx）时回退第三方镜像 `registry.npmmirror.com`（npmmirror，与官方同步的同一份 tarball，仅作传输通道，镜像元数据一律不采用），两种来源都按官方 `dist.integrity` 的 sha512 校验，不匹配即中止；官方元数据也不可达时改用应用内置的固定版本与内置 sha512（不采用镜像版本信息），已安装的更高版本不会被降级；解压到 app-owned `agent-runtime/agents/pi/versions/<version>`。来源、版本与许可证见 legal/upstream/official/pi/；

## 清单范围

本清单的 npm 依赖表只列安装包 `node_modules` 中实际存在的包；字体、内嵌原生二进制/WASM 组件、安装器组件与运行时下载资源分别见上文各节。非 npm 随包组件的机器可读记录在 `legal/inventory.json`：`runtime[]`（Electron 运行时平台文件、FFmpeg）、`bundled[]`（安装器 stub/插件、预编译原生二进制、内嵌 WASM、随包源码归档）与 `fonts[]`（逐字体文件），每条都带 `artifacts[].bytes` 与 `artifacts[].sha256`。

## 说明

- 许可证文件来自安装包内的实际文件；缺失项用 `legal/upstream/` 中的上游原文补充，并在 `inventory.json` 标记来源；
- **补充文本（非上游原文）已明确标注**：`abstract-logging@2.0.1` 上游仓库与 npm 包内均无独立 LICENSE 文件、仅在 README 声明 MIT，`legal/upstream/AbstractLogging-MIT.txt` 是按该声明补充的 MIT 文本；`lazy-val@1.0.5` 同理（`legal/upstream/LazyVal-MIT.txt`）；`tr46@0.0.3` 的 MIT 原文来自其官方仓库 LICENSE.md（见 `SOURCES.md`）；
- 安装器容器与 NSIS stub/插件本体不单独存放在仓库：安装器容器的字节数与 SHA-256 由发布流程记录在 `build-manifest.json` / `SHA256SUMS.txt`；插件的随包观测哈希记录在 `inventory.json` 的 `source.observed`，并与 electron-builder 官方固定校验和的工具包交叉核对（属 B 级证据；上游未发布独立哈希的条目仍标 `verified:false` 并写明原因）；
- `legal/SOURCES.md` 与 `legal/upstream/official/repos/SOURCES.json` 记录各 npm 组件的官方仓库/精确发布物来源、许可证原文与哈希；少数上游仅发布 npm 精确版本（无对应仓库标签）的包以官方 npm 发布物为版本锚点，并在 `SOURCES.json` 的 `versionPinNote` 说明；`SOURCES.md` 另记录非 npm 组件的随包实物哈希；
- 非 npm 组件的 `bytes`/`sha256` 由 `scripts/audit-packaged-legal.mjs` 从仓库工作区内的实际文件现算，不手写、不编造；`source.verified: false` 的条目在 `source.reason` 写明无法核对的原因；
- 官方仓库许可证原文证据保存在 `legal/upstream/official/repos/`；
- 本文件是工程记录，不构成法律意见；商业发布前应做人工法律复核。

## 再分发

安装包内保留 `legal/` 目录。再分发时请保留该目录及其中的许可证原文（Apache-2.0 要求保留 LICENSE/NOTICE，各第三方许可证也要求保留其声明）。
