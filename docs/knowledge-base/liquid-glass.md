# Apple Liquid Glass（液态玻璃）开发知识库与双端落地指南

- **官方参考**：[Liquid Glass | Apple Developer Documentation（中文）](https://developer.apple.com/cn/documentation/technologyoverviews/liquid-glass)
- **延伸参考**：Apple Human Interface Guidelines — Materials（Liquid Glass / Lensing / Specular Highlights / Morphing）、SwiftUI `Glass` / `.glassEffect(_:in:)` / `GlassEffectContainer`、UIKit `UIGlassEffect` / `UIGlassContainerEffect`
- **适用范围**：投资账本 Web 端与 Android WebView 端共用的液态玻璃卡片、交互式外圈滑动玻璃透镜及后续同材质浮层控件

---

## 一、Apple Liquid Glass 核心理念

根据 Apple 官方技术概览与 HIG，**Liquid Glass（液态玻璃）** 是跨越 iOS 26 / iPadOS 26 / macOS Tahoe 26 等平台的动态系统材质，将**物理玻璃的光学特性**与**液体的流动弹性**融为一体：

1. **清晰的层级分离（Functional Layer vs. Content Layer）**
   - 液态玻璃作为悬浮于内容之上的功能交互层（导航栏、标签栏、悬浮控件、交互切换器），让底层色彩与纹理透出，同时维持前景文字的高可读性。
   - 对于嵌入内容区域的临时交互元素（如滑块拇指、分段切换器、按压/滑动聚焦态），在用户触碰或拖动时浮现更明显的液态玻璃透镜，以强调“正在操控”的触觉反馈；手指离开后自然收回。

2. **真实光学折射与透镜感（Lensing）**
   - 区别于传统单纯高斯模糊（Frosted Glass，仅散射光线），Liquid Glass 模拟玻璃透镜对光线的汇聚与边缘折射：中心清透通亮、边缘略带折光厚度与柔和内阴影，呈现出立体透明的“玻璃体积感”。

3. **动态镜面高光（Specular Highlights）**
   - 玻璃边缘与顶角存在细腻的镜面反光（左上角亮缘高光 + 右下角柔和回光），并随手指触碰点、滑动方向或焦点移动产生光斑跟随，强化抛光玻璃的物理触感。

4. **流体形变与弹性连续性（Morphing & Fluidity）**
   - 对应 SwiftUI 的 `.glassEffect(.regular.interactive())` 与 `GlassEffectContainer`：交互响应具备凝胶般的弹性微缩、拉伸与惯性追随；多个选项之间切换时，高亮透镜沿路径顺滑滑动并随速度产生轻微形变，落定后柔和回弹。

5. **无障碍与可读性兜底（Legibility & Accessibility）**
   - 不因透明与反光牺牲核心数据可读性（尤其是金额数字与标签对比度）。
   - 必须响应 `prefers-reduced-motion: reduce`（关闭弹性形变与长过渡）与 `prefers-reduced-transparency: reduce`（提升底色不透明度，确保清晰对比）。

---

## 二、Web / Android WebView 工程落地规范

由于本应用采用纯原生 HTML/CSS/JS 并运行在 Android WebView（Chromium）中，不能依赖 iOS 原生 Metal 着色器，因此采用 **多层光学 CSS + 轻量 GPU 合成物理动画** 还原 Liquid Glass 质感与 60fps 流畅度：

### 1. 卡片本体的液态玻璃光学层次（与账本淡雅墨绿主题融合）
每张液态玻璃卡片由以下层次叠加构成（以首页「本日 / 本周 / 本年」三卡为例）：

| 层次 | 视觉职责 | 实现要点 |
| --- | --- | --- |
| **底层通透折射层** | 玻璃半透明本体，透出浅青白页面底色 | `backdrop-filter: blur(16px) saturate(1.65) brightness(1.04)` + 半透明乳青白斜向渐变底色（展开态更通透清亮，收起态略收敛） |
| **内壁厚边高光（Rim / Specular）** | 模拟玻璃切面折光与左上高光 | 多重 `inset box-shadow`（左上 `1.5px` 亮白镜面边 + 底部浅墨绿折光回影）叠加 `::after` 斜向玻璃光泽扫光层 |
| **环境悬浮投影（Ambient Depth）** | 呈现玻璃悬浮于底面之上的体积感 | 柔和低饱和墨绿环境影 + 贴地接触影，避免脏灰重影 |
| **前景文字对比保护** | 确保金额与标签在玻璃上清晰锐利 | 维持 `#113c30` / `#143627` 深墨绿高对比主色与 `tabular-nums`，展开态顶部保留柔和折光指示胶囊 |

### 2. 交互式外圈大液态玻璃透镜（Touch & Scrubbing Lens）
参考 iOS 26 日历/分段控件中“按住并左右匀速跟手滑动、边缘光学折射背景文字、点击也伴随玻璃移动”的液态玻璃胶囊交互：

- **三卡连续展开折叠模型（`u ∈ [0, 2]`）**：
  - 将「本日(`0`) / 本周(`1`) / 本年(`2`)」统一参数化为连续进度 `u ∈ [0, 2]`：每卡展开度 `e_i = max(0, 1 - |u - i|)`，三卡宽度权重 `flex_i = 1 + e_i` 恒定满足 `∑ flex_i = 4`；标题、“支出”标签、收入/结余及底部横条随 `e_i` 交叉淡入淡出。
  - **支出数字连续缩放变形**：液态玻璃移出卡片（`e_i: 1 → 0`）时，支出数字按展开/折叠字号比 `r = F_col / F_exp` 通过纯 GPU `translate3d + scale` 从展开态大号左对齐连续平滑缩小并归中至折叠态小号；移入卡片（`e_i: 0 → 1`）时逆向连续放大至展开态，中段（`e_i ∈ [0.36, 0.64]`）在同视觉字号下平滑交接完整/紧凑格式，其余渐隐渐显保持不变。
  - 外圈玻璃透镜宽度恒为 2 格卡片宽加外扩边距，横坐标线性映射 `x = u * (unit + gap) - outset`，确保从 `u = 0` 到 `u = 2` 全程匀速连续移动且始终贴合当前展开区。
- **真实斯涅尔光学透镜边缘折射（SVG `feDisplacementMap` + `objectBoundingBox` 多 DPR 一致性）**：
  - 在页面内联 `<svg id="bk-glass-defs">` 定义 `<filter id="bk-glass-refract" filterUnits="objectBoundingBox" primitiveUnits="objectBoundingBox" x="0" y="0" width="1" height="1">`，规避 Chromium 在 `2x`/`3x` 高分屏上 `userSpaceOnUse` 像素贴图坐标偏移导致的整片背景左上偏移与边线错位。
  - 由离屏 2× 超采样 Canvas 基于平滑圆角矩形有向距离场（smooth-max SDF）与斯涅尔折射定律 $\Delta(d) = H(d)\cdot\tan(\theta_i - \arcsin(\sin\theta_i / n))$（$n = 1.53$，曲边宽度 $B \approx 18.5\text{px}$）生成位移贴图：
    - **外边界严格归零（$H(0)=0 \Rightarrow \Delta(0)=0$）**：保证玻璃内外两侧的卡片上下边线在穿过玻璃边缘时呈 C1 平滑弯曲对齐，无阶跃断层；
    - **上下与左右曲边对称折光**：背景卡片上下边缘及边缘文字随透镜曲率平滑弯曲，严格单调（$1 + \Delta'(d) > 0$）避免双影折叠；
    - **中心清透零畸变（$d \ge B \Rightarrow \Delta = 0$）**：避免整体均匀放大，保持核心金额数字锐利清晰，并按透镜实际尺寸动态适配位移贴图与 `scale` 量化范围。
- **跟手滑动与点击移动状态机（无弹簧卡滞）**：
  1. **手指按下与左右滑动（1:1 严格跟手）**：
     - 三卡容器和卡片均使用 `touch-action: none`，在 `pointerdown` 捕获指针并记住起始选项。允许点按微移和先纵向微移再横滑。纯竖滑与轻点均选中按下的卡片，不限纵向位移。松手时若透镜仍在滑行，则沿原轨迹继续到达目标再渐隐，不回退、不重新起步。需要纵向滚页时从三卡外起滑。
     - 首次横移时以当前透镜位置接管拖动，避免自动滑行结束后回跳。直接按 `u = clamp(anchorU + Δx / (unit + gap), 0, 2)` 1:1 跟手匀速推进，三张卡片与外圈折射玻璃同步连续形变。
  2. **点击选项平滑移动**：
     - 点按（或键盘方向键）切换目标卡片时，外圈液态玻璃同样浮现并以无过冲平滑缓动连续滑过中间卡片抵达目标位，三卡同步连续展开折叠，落定后自然渐隐。
  3. **手指离开与异常中断**：
     - 松手后若停在中间态，以短时无回弹 ease-out 就近吸附至整数卡位并自然渐隐（`260ms`），隐藏后自动归零透镜几何尺寸防止污染 `scrollWidth`；`blur` / `visibilitychange` / `pointercancel` 立即中止并清理状态。

---

## 三、关联实现文件

- 样式与容器：`Asset ledger web/dist/client/index.html`（同步至 `Asset ledger android/app/src/main/assets/ledger/index.html`）
- 交互与物理透镜驱动：`Asset ledger web/dist/client/bookkeeping.js`（同步至 `Asset ledger android/app/src/main/assets/ledger/bookkeeping.js`）
- 自动化回归测试：`tests/period-cards.cjs`
