# 针织文字 MVP · 来源与适配

- 上游：[CJT-Jackton/URP-Knitwear-Shader-Example](https://github.com/CJT-Jackton/URP-Knitwear-Shader-Example)
- 固定提交：`efa6f0d91be64ca0decb1500e1855dcab19b1bbc`，核查日期 2026-10-21。
- 原项目：Unity 2019.3.2f1 / URP 7.4.1 的材质示例，没有网页文字编辑或 PNG 导出界面。
- 上游 README 明确标注代码与作者自身贴图为 CC0-1.0；完整原文保留在 `LICENSE-CC0.txt` 与 `UPSTREAM-README.md`。

| 本地文件 | 原始路径 |
| --- | --- |
| `textures/Knitwear_Diffuse.png` | `Assets/Knitwear Shader/Textures/Knitwear_Diffuse.png` |
| `textures/Knitwear_Normal.png` | `Assets/Knitwear Shader/Textures/Knitwear_Normal.png` |
| `textures/Knitwear_Occulsion.png` | `Assets/Knitwear Shader/Textures/Knitwear_Occulsion.png` |

三张贴图未修改。未复制示例模型、名画、HDRI、字体、Unity 引擎或示例截图。
上游说明针织贴图来自受 Simon Thommes 程序化材质启发的工作，此处保留该来源声明。

2026-10-21 用户在本聊天授权直接验证并落地针织文字 MVP（DSH 由用户另行处理）。
本项目复用贴图中的纤维、法线和遮蔽信息，浏览器 Canvas 2D 做固定光向着色；V 形针脚轮廓、
文字遮罩、逐格配色、装饰曲线和导出是本轮最小网页实现。未移植完整 Unity Shader，
不宣称有真实三维毛线、纤维散射、织字或删除拆线模拟。

字体使用访问者本机字体，不打包字体文件。视频只作本机参考，不作为工具资产分发。
封面由此工具默认状态实际导出 PNG 产生，不是视频截图或 AI 生图。
