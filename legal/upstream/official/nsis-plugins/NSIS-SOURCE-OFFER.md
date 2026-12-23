# NSIS 安装器插件 LGPL 2.1 源码书面要约

本安装包（`Studianda-Setup-<版本号>.exe`）的安装器包含 `nsis7z.dll`（基于 7-Zip 19.00）与
`StdUtils.dll`（1.1.4.0）。二者适用 GNU LGPL 2.1-or-later。库本身的完整对应源码、许可与来源
已随包保存在 `legal/upstream/official/nsis7z/` 与 `legal/upstream/official/nsis-plugins/stdutils/`。

为明确 LGPL 2.1 §6(a) 中“work that uses the Library”的可修改、可重新链接材料，依据 §6(c)，
**Studianda contributors** 向收到本安装包的任何人作出如下书面要约：

> 自包含本文件的安装包发布之日起 **三年内**，任何收到该安装包的第三方均可通过
> <https://github.com/SNLCC/studianda/issues> 提出书面请求，我们将提供以下完整、机器可读的
> 材料（除执行提供所需的成本外，不收取额外费用）：
> 1. `nsis7z.dll`、`StdUtils.dll` 的完整对应源码（含许可与来源记录，已在安装包内，但可按请求再次提供）；
> 2. 生成该安装器的构建材料：`apps/desktop/electron-builder.yml`、`apps/desktop/package.json`、
>    `scripts/package.mjs`、`scripts/patch-nsis-templates.mjs`、`apps/desktop/build/nsis/aumid.nsh`、
>    `scripts/build-*.mjs` 等打包脚本，以及所用 electron-builder / app-builder-lib **26.18.0** 的
>    NSIS 模板（MIT，官方 npm 发布物）与从源码生成安装器的构建步骤。

本要约不要求接收方在收到安装包时预先回应；接收方可在三年有效期内随时提出书面请求。
本项目未修改随包的 `nsis7z.dll` / `StdUtils.dll`；DLL 的版本、字节数与 SHA-256 见同目录各
`README.md`。安装器的构建脚本与模板补丁也公开在对应发布 tag 的仓库中，本要约提供的是与
具体安装包版本对应的打包材料。

本文件是工程合规说明，不构成法律意见；正式商业发布前建议由执业律师复核要约措辞、交付范围与保存期限。
