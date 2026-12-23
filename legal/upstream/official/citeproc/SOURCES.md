# citeproc-js：双许可声明与完整条款

核对基准：2026-12-22；随安装包分发的版本：`citeproc@2.5.0`。
官方仓库 GitHub tag `2.5.0` 指向 commit `9be4dd7884f41c60c08ead06ea01b0c2dcbea404`，本目录两份完整条款与其 SHA-256 逐字节一致。

## 官方发布物与许可声明

- 官方 npm 发布物：<https://registry.npmjs.org/citeproc/-/citeproc-2.5.0.tgz>。包内只有
  `LICENSE`、`citeproc_commonjs.js`、`package.json` 和 `README.rst`；**npm 包没有 CPAL/AGPL 全文**。
- 官方源码仓库：<https://github.com/zotero/citeproc-js>（npm metadata 中的旧地址
  `juris-m/citeproc-js` 当前由 GitHub 重定向到同一仓库），固定 tag `2.5.0`：
  <https://github.com/zotero/citeproc-js/tree/2.5.0>。
  本目录的两份全文取自官方 tag 归档
  <https://codeload.github.com/zotero/citeproc-js/tar.gz/refs/tags/2.5.0>
  （1,445,014 B，SHA-256 `959df5e72fd8d3978ea95e79ab6e4011414d94dea04eb1702886c30b7499e2c2`），
  不是按记忆重写、也不是只附 npm 包的简讯。
- npm `package.json` 与 registry 把许可简写为 `CPAL-1.0 OR AGPL-1.0`；实际包内 `LICENSE`
  （22 行、1,017 B，SHA-256 `b96ca8e1716f93449b480083c7510c18d129fa9afa4644d62c6347c06177ce30`）写的是：
  `Copyright (c) 2009-2019 Frank Bennett`；可选择 **CPAL（1.0 或更高版本）**，或
  **AGPL（版本 3 或更高版本）**。包元数据的 SPDX 简写与正文版本号不完全一致，本项目按
  原文如实解释，不把 cp 代码声称为 Apache-2.0。
- 官方 tarball 与安装包中的 `citeproc_commonjs.js`（971,459 B，SHA-256
  `5c35342927798f82c8e080aab28432005bf7c146317355e180e43266f222a1ef`）逐字节一致；本项目未修改
  该源代码。npm 包复制进 asar 时 `package.json` 被构建工具裁剪了 contributors 元数据，不影响代码或许可。

## npm 发布物、源码仓库与许可证的关系

- **npm registry** 是软件包分发渠道：维护者在 npm 发布 `citeproc@2.5.0` 的构建产物
  （tarball），本项目运行时采用这一官方发布物，并按 lockfile/integrity 与逐字节哈希核验。
- **GitHub 仓库** 是源码与版本历史的所在：当前规范地址为 `zotero/citeproc-js`。npm
  `package.json` 的旧 `repository` 地址 `juris-m/citeproc-js` 由 GitHub 重定向到同一仓库
  （仓库 ID `53135940`），不是另一个上游。本目录的完整 CPAL/AGPL 原文按该仓库 tag `2.5.0`
  取得并核对。
- **许可证** 是 `LICENSE` 文件正文所授予的权利，不由 npm 或 GitHub 托管平台产生。npm
  元数据写作 `CPAL-1.0 OR AGPL-1.0` 是简写，实际正文为该许可的 CPAL 1.0+ 或 AGPL 3.0+；
  本项目按 CPAL 1.0 分发，并保留完整正文及另一选项的权利。
- 因此，“从官方 npm 取得运行文件”与“在 GitHub tag 核对源码/许可”是同一上游发布链的两个
  证据来源；无需仅为统一域名而改用 GitHub 构建，除非将来要重新构建并验证产物一致。

## 官方许可全文（本目录逐字节复制，不改写）

| 本目录文件 | 上游官方路径 | 字节数 | SHA-256 |
|---|---|---:|---|
| `CPAL-1.0.txt` | `CPAL` | 28,740 | `a953615139d8c767eb5e95f14215bf5c356ea23397a15137f6e119babf3fe69b` |
| `AGPL-3.0.txt` | `AGPLv3` | 34,520 | `57c8ff33c9c0cfc3ef00e650a1cc910d7ee479a8bc509f6c9209a7c2a11399d6` |
| `LICENSE`（随包亦在 `legal/licenses/citeproc@2.5.0-LICENSE`） | `LICENSE` | 1,017 | `b96ca8e1716f93449b480083c7510c18d129fa9afa4644d62c6347c06177ce30` |

CPAL 1.0 的官方页面另见 Open Source Initiative <https://opensource.org/license/CPAL-1.0>；AGPL 官方
说明见 Free Software Foundation <https://www.gnu.org/licenses/agpl-3.0.html>。本目录采用上游 tag
内的原文，以便与 2.5.0 发布物直接对账。

## 本项目如何履行

- 本项目选择按 **CPAL 1.0** 选项分发随包 `citeproc@2.5.0`，同时原样保留上游两选项、作者和版权声明；
  接收者从上游获知的 AGPL 选项权利不因本项目的选择而消失。本项目没有按 AGPL 选项主张分发。
- **CPAL 1.0 §3.1/§3.6 的许可与源码通知**：完整 CPAL 1.0（及上游另一选项 AGPL 3.0）全文随
  `legal/upstream/official/citeproc/` 分发并收录进 `legal/NOTICE.html`。随包 JS 是上述官方 2.5.0
  未修改文件，对应源码可从官方仓库 tag <https://github.com/zotero/citeproc-js/tree/2.5.0> 或官方 npm
  发布物 <https://registry.npmjs.org/citeproc/-/citeproc-2.5.0.tgz> 免费获取；获取、版本与核对见本文件。
- **署名与界面（CPAL 1.0 §14）**：本项目随包的完整 CPAL 1.0 原文（官方 tag 2.5.0 的 `CPAL`，28,740 B，
  SHA-256 `a953615139d8c767eb5e95f14215bf5c356ea23397a15137f6e119babf3fe69b`）Exhibit B 已填写：
  `(c) Frank Bennett`、`citeproc-js implements the Citation Style Language`、`https://citationstyles.org/`，
  并明确要求在 Larger Works 中展示。§14(c) 的例外不适用；本项目在桌面主窗口每次启动时以全屏启动署名页
  （splash，§14(a) 明确允许的形式）显示该署名约 3 秒后淡出；独立文献/翻译/Word 选择窗口
  与 Word VBA 加载项不重复显示（加载项只是调用运行中主应用的本地 HTTP 渲染接口，不内嵌 citeproc-js）。
  另外，写作「插入」页签的引文区域与 Word 加载项窗口底部以小字号常驻显示同一引用样式引擎署名（补充提示）；
  应用还在「设置 → 第三方许可与声明」中保留署名，随包文档也保留
  Frank Bennett 的版权、原作者署名、未修改事实及完整许可。npm 包内的短 `LICENSE` 没有 Exhibit B
  表格，不影响官方完整 CPAL 原文中 Exhibit B 已填写这一事实。若未来选择 AGPL 或修改代码，须重新逐条评估。
- 本文是工程许可履行记录，不是法律意见；商业发布前建议由律师复核 CPAL、MPL、LGPL 与项目整体分发。
