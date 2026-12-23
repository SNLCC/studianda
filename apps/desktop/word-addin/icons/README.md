# Word 加载项 Ribbon 图标

本目录 8 张 32×32 RGBA PNG 均为本项目脚本用几何图元绘制，不读取第三方图标、图片或字体资源，
绘制时不渲染任何文字；无随机数，重复运行的输出逐字节一致。色板：米色纸张 `#F4EEDF`、深墨描边
`#3A342E`、朱红点缀 `#B5442F`、青灰 `#6F8F7A`。

| 文件 | 绘制方式与可复现脚本 |
|---|---|
| `citestyle.png` | 折角纸张、三条文字行与三色样式块；`make_icons.py` |
| `journalabbr.png` | 书脊、文字行与朱红左向箭头；`make_icons.py` |
| `insert.png` | 折角纸张、文字行与带加号的朱红圆徽；`make_ribbon_icons.py` |
| `update.png` | 双弧箭头与朱红箭头头部；`make_ribbon_icons.py` |
| `unlink.png` | 分离链环与朱红斜杠；`make_ribbon_icons.py` |
| `test.png` | 几何插头、线缆与朱红对勾徽章；`make_ribbon_icons.py` |
| `bibliography.png` | 三本叠书与朱红索引徽章；`make_ribbon_icons.py` |
| `authornote.png` | 折角纸张、文字行与朱红圆徽；徽内是三条圆头线画出的六辐几何星号，**不使用字体或文字栅格化**；`make_ribbon_icons.py` |

## 重新生成

在仓库根目录执行（使用带 Pillow 与 numpy 的 Python；本次重建使用工作区自带 Python，Pillow 12.3.0、
numpy 2.3.5）：

```powershell
python apps/desktop/word-addin/icons/make_icons.py
python apps/desktop/word-addin/icons/make_ribbon_icons.py
```

`make_icons.py` 输出 `citestyle.png`、`journalabbr.png`；`make_ribbon_icons.py` 输出其余 6 张。
两个脚本都只用 Pillow/numpy 或标准库/Pillow 的几何图元，路径相对脚本自身，不含本机绝对路径。
`make_icons.py --preview DIR` 可额外输出前两张的 4x / 16x 自查图到指定临时目录（不入库）。

