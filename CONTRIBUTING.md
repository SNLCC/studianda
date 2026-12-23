# 开发与反馈

本项目由作者独立维护，暂不接受 Pull Request。欢迎通过 issue 反馈问题与建议。

## 反馈问题与建议

- 提 issue、报 bug、提功能建议：请不要粘贴他人代码、真实文献全文、未脱敏数据或密钥。
- 先搜索已有 issue，避免重复；较大的功能或重构建议先开 issue 讨论方向与边界。
- 不要公开提交安全漏洞细节或真实密钥；如误提交，立即通知维护者并轮换密钥。安全漏洞请按[安全策略](.github/SECURITY.md)私下报告。

## 产品边界

请勿建议改变产品定位的改动（包括但不限于）：内置生成式 AI 模型或代持 Key、提供中转/代理服务、公开 API/SDK、账号与云同步、遥测/统计上报、训练/微调/数据标注功能、去标识能力、图片/音频/视频生成与公开分发。这些边界见 [docs/USAGE-NOTICE.md](docs/USAGE-NOTICE.md)。

## 本地运行与验证

环境要求：Windows x64、Node.js 24、pnpm 10；运行 `pnpm verify` / `check:legal` 或重建字体时还需要 Python 3（含 `fonttools` 与 `brotli`）。

```powershell
pnpm install --frozen-lockfile
python -m pip install fonttools brotli   # 仅 check:legal 的字体二进制校验需要
pnpm dev      # 构建 Core 并启动桌面端
pnpm verify   # 类型检查、测试、契约检查与完整构建
```

打包入口见 [scripts/package.mjs](scripts/package.mjs)，发布流水线见 [.github/workflows/release.yml](.github/workflows/release.yml)。

## 相关文件

- [第三方组件与许可证声明](legal/THIRD-PARTY.md)
- [使用须知与数据流向](docs/USAGE-NOTICE.md)
- [安全策略](.github/SECURITY.md)
