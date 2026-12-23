# README 社交预览图

`docs/assets/readme/social-preview.png` 由本目录的 `hero.html` 渲染生成，画布 1280×640。

## 字体与许可

页面只使用 `common.css` 中 `@font-face` 引用的项目自带字体：
`Studianda Serif / Sans / Kai / Serif Latin / Sans Latin`。它们均由 SIL Open Font License 1.1 授权的开源字体
（Noto CJK、LXGW WenKai GB、Noto Latin）按 OFL 要求改名而来，允许商用；上游版本、源文件、SHA-256、
版权行和许可原文见仓库根目录的 `legal/fonts.json` 与 `legal/font-licenses/`。

不要在这个页面引入系统字体或其他来源的字体，也不要修改 `packages/ui/src/styles/assets/fonts/` 下的 woff2 文件。

## 重新生成

在仓库根目录用 Chromium 内核浏览器（Chrome / Edge）无头截图：

```powershell
$html = (Resolve-Path 'docs/assets/readme/src/hero.html').Path
$url = [System.Uri]::new($html).AbsoluteUri
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' `
  --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files `
  --force-device-scale-factor=1 --window-size=1280,640 --virtual-time-budget=4000 `
  --screenshot="$PWD\docs\assets\readme\social-preview.png" $url
```

截图应确认是 1280×640，且页面里没有任何平台仓库地址；这样同一张图可用于所有发布渠道。
