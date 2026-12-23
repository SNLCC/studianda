# Microsoft Windows SDK Distributable Code（d3dcompiler_47.dll）

核查日期：2026-12-21（Asia/Shanghai）。本目录保存核验所用官方原文与官方页面快照。

## 官方来源

- Microsoft Windows SDK 10.0.26100.0 的许可条款（本机安装的官方 SDK 文件）：`sdk_license.rtf`
  - 来源路径：`C:\Program Files (x86)\Windows Kits\10\Licenses\10.0.26100.0\sdk_license.rtf`
  - SHA-256：`0f4a26ac9dc50066f8a1bfeaaf3f092d1b9e4791df5487b9f3c31e7c3dc4d7f5`
- Microsoft Learn《Windows SDK redist lists》：<https://learn.microsoft.com/en-us/legal/windows-sdk/redist>
  - 该 URL 是 `sdk_license.rtf` 中 REDIST.TXT 列表链接 `http://go.microsoft.com/fwlink/?LinkId=524842` 解析后的官方页面。
  - 页面快照：`redist.html`（SHA-256：`e9d3a66bc19518f43c0312716440b05212f1c0a5732cdc25f634efe2d5a92377`）。
  - 页面明确列出：`Program Files\Windows Kits\10\Redist\D3D\x64\d3dcompiler_47.dll`（以及 x86 同名文件），并写明：
    > These files may only be redistributed with your Classic Windows applications. They may not be redistributed with any Universal Windows apps.

## 许可条款要点（`sdk_license.rtf` 原文）

- 第 2.a 节 *Distributable Code*：Microsoft 允许将 SDK 中列明的 Distributable Code 随你开发的应用分发；
- *REDIST.TXT Files*：可复制、分发 REDIST.TXT 列出的目标代码，以及 <http://go.microsoft.com/fwlink/?LinkId=524842> 所列文件；
- *Distribution Requirements* 包括：为程序增加显著的主要功能；不得改动版权/商标/专利声明；不得用 Microsoft 商标暗示背书；分发时须要求分发者与最终用户同意至少同等保护 Microsoft 的条款；并展示有效的版权声明等。

## 本项目如何使用本依据

- `d3dcompiler_47.dll` 由 Electron 44.5.1 官方发行物原样提供，本项目未修改、未重编译；
- Electron 不单独公布该 DLL 的 SDK 版本来源，因此本目录不声称 Electron 内 DLL 与本机 SDK 的 DLL 逐字节相同；
- 本目录记录的是 Microsoft 官方将 `d3dcompiler_47.dll` 列为 Classic Windows 应用可再分发 Distributable Code 的当前依据，以及官方许可条款全文；
- 本文件不是法律意见。最终合规判断（尤其“显著主要功能”“要求最终用户同意至少同等保护条款”等条件如何落实到本项目）仍需执业律师复核。
