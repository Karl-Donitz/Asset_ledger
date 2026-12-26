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
参考 iOS 26 标签栏/分段控件中“手指按住并左右滑动时浮现的放大液态玻璃气泡”交互：

- **几何与层级**：
  - 在三张卡片容器 `.bk-period-row` 上挂载一枚独立的 `.bk-period-lens` 覆盖层（`position: absolute; pointer-events: none; z-index: 6`）。
  - 尺寸**大于当前目标卡片**（四周外扩约 `5–6px`，形成包裹卡片的“外圈大液态玻璃”轮廓），圆角按同心圆规则放大（`card-radius + outset`，遵循 Apple Concentricity 原则）。
- **光学特征**：
  - 更强的边缘折光亮环（`border: 1.5px solid rgba(255,255,255,.92)` + 双层 `inset` 亮白/浅青折光边缘 + 极通透折射玻璃体 `rgba(255,255,255,.16)` 与轻微 `backdrop-filter: blur(3px) saturate(1.45) contrast(1.03) brightness(1.05)`，既呈明显玻璃罩质感，又不糊掉下方卡片金额文字！）。
  - 随手指 X/Y 实时移动的动态镜面高光斑（radial-gradient `--lens-gx` / `--lens-gy`），手指划过哪里，玻璃表面的高光与折光就流向哪里。
- **触摸与滑动交互状态机**：
  1. **手指按下（`pointerdown`）**：
     - 立即定位到被触碰的卡片并**立刻激活展开该卡**（或保持已展开态），外圈液态玻璃以轻快弹簧从卡片轮廓微微放大浮现（`opacity: 0 → 1`，微弹放大），屏蔽 Android WebView 点击蓝框与长按选中。
  2. **左右滑动（`pointermove`）**：
     - 卡片带启用 `touch-action: none` 并在 `pointerdown` 时即时捕获指针（`setPointerCapture`），避免真机拇指横滑时因轻微纵向弧度被 Android WebView 原生滚页误中断；页面其余区域（总资产、本月收支、资产分布）保持原生纵向滚动。
     - 横向在三张卡片之间移动时：
       - 外圈大液态玻璃通过 `requestAnimationFrame` 弹簧物理引擎（临界阻尼弹簧 + 速度驱动微拉伸 `scaleX / scaleY`）在三张卡片之间丝滑跟随；
       - 根据手指 X 坐标在整排 4 等分区间内的位置实时判定目标卡片（带少量滞回防边界抖动），跨越边界即切换展开卡（`2:1:1 ↔ 1:2:1 ↔ 1:1:2`），外圈透镜无缝包裹新选中的卡片。
  3. **手指离开（`pointerup` / `pointercancel`）**：
     - 外圈液态玻璃平滑回落至最终选中卡片轮廓，随后自然渐隐（`opacity → 0` 并轻柔收缩回卡片边缘），最终只保留三卡自身的液态玻璃静态美感。
  4. **性能与防回归红线**：
     - 动画循环中**严禁**修改 `left/top/width/height` 引起高频重排；优先在目标切换时读取卡片几何边界，帧循环仅更新 `transform: translate3d(...) scale(...)`、`--lens-gx/--lens-gy` 与 `opacity`（或在卡片 flex 过渡期间以低成本同步外圈目标盒）。
     - 遵循 `AGENTS.md`：全端屏蔽 `-webkit-tap-highlight-color: transparent`、`user-select: none`、`-webkit-touch-callout: none`；尊重 `prefers-reduced-motion: reduce`。

---

## 三、关联实现文件

- 样式与容器：`Asset ledger web/dist/client/index.html`（同步至 `Asset ledger android/app/src/main/assets/ledger/index.html`）
- 交互与物理透镜驱动：`Asset ledger web/dist/client/bookkeeping.js`（同步至 `Asset ledger android/app/src/main/assets/ledger/bookkeeping.js`）
- 自动化回归测试：`tests/period-cards.cjs`
