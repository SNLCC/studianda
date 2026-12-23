# Pi coding agent（路径 1 托管运行时）

- 包名：`@earendil-works/pi-coding-agent`
- 版本：安装时从官方 npm `dist-tags.latest` 解析，只接受稳定版 semver；官方元数据不可达时改用应用内置的固定版本 1.10.0（内置 sha512 见下）
- 官方 registry：https://registry.npmjs.org/@earendil-works%2fpi-coding-agent
- 回退镜像（仅官方源网络不可用时）：https://registry.npmmirror.com/@earendil-works%2fpi-coding-agent（npmmirror 第三方镜像，与官方同步的同一份 tarball，仍按官方元数据的 sha512 校验）
- 官方仓库：https://github.com/earendil-works/pi
- 许可：MIT（Copyright (c) Mario Zechner / Earendil Works；原文见同目录 `LICENSE-MIT.txt`）
- npm tarball integrity（安装时校验；官方元数据不可达时用作内置固定版本的校验值）：
  `sha512-9300XHCA+1ZeRH8QeDhA2JVKhDhRAtyUZ5/goIzDMy0dfmNH+K4/wtLZczrSy10KyULW3c2a6E8XLmHqr6rArg==`

## 分发边界

Pi **不随本应用安装包分发**，也不进入 `app.asar`。  
用户明确选择安装后，应用才从 npm 官方 registry 下载 tarball；版本与 sha512 只取官方元数据。官方 tarball 网络不可用（连接失败/超时/停滞/5xx）时回退 npmmirror 镜像，但镜像只作传输通道，镜像提供的元数据一律不采用；官方元数据也不可达时，改用应用内置的固定版本数据与内置 sha512 校验（不采用镜像版本信息，也不降级已安装版本）。解压到应用自己的：

`%APPDATA%\Studianda\agent-runtime\agents\pi\versions\<version>\`

应用不修改 Pi 源码，不打包其许可文本以外的第三方内容。卸载应用时可按用户选择删除该目录。  
如果未来改为随包分发，必须重新走 legal inventory、NOTICE 和许可证随包流程，不能沿用本文件的“运行时下载”口径。
