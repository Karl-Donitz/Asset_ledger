# 投资账本 · Codex 开发指南

本仓库维护简体中文个人投资账本。网页端与 Android 共用记账界面和计算逻辑，Android 通过 WebView 运行本地资源。离线记账、本机识图、旧账本可用和金额准确优先于视觉改动。

## 开始任务

- 用简体中文沟通。先看 `git status --short`、相关目录说明、当前版本和受影响的调用链。保留用户未提交的改动，避免顺手重构或格式化无关文件。
- 用户要求“先定位”“先给方案”时，只做复现、分析和验证，区分已证实的原因和推测。要求实现时，修改并验证。当前明确需求可以改变下文的默认产品行为。
- 默认同步修改两端的共用功能。指定“仅网页端”或“仅安卓端”时只动指定端。代码同步、打包和线上发布分别处理，按当次授权执行。不要因一次代码修改自动发布、改版本号或更换签名。
- 以下路径以开发基线 2.4.13 的两个源码包解压后并列为准。单端仓库若直接以 `dist/` 或 `app/` 开头，省略相应的 `web/` 或 `android/`。缺少另一端时说明同步范围，不凭空重建工程。版本以当前分支为准。

## 先找到正确的文件

| 任务 | 入口与职责 |
| --- | --- |
| 网页、状态、分类、仓位、设置 | `web/dist/client/index.html` 含 HTML、CSS、内联主逻辑及更新日志。当前 `dist/` 就是维护的源码，保留脚本加载顺序和共享作用域。 |
| 金额与明细 | 同目录的 `amount-edits.js` 管撤销与重做，`asset-details.js` 管项目、自动保存与导入计划，`movement-history.js` 管动账，`position-transfer.js` 管转移，`detail-actions.js` 管批量选择、批量删除和未分配金额操作。 |
| 截图导入 | `asset-ocr.mjs`、`ocr/` 管本机识图，`screenshot-import.js` 管任务和分类回填，`import-category-picker.js` 管分类菜单。保留离线语言包和许可文件。 |
| 卡片与列表 | `import-deck.js` 管手势、切换和底部面板，`deck-canvas.js` 绘制整组卡片。样式和容器在 `index.html`。 |
| 联网接口 | `web/local.mjs` 是本地启动器。`web/dist/server/index.js` 处理 `/api/ocr-review`，`stock-style.mjs` 负责共同提示词和财报校验。 |
| Android | `android/app/src/main/assets/ledger/` 存放网页资源。原生代码在 `android/app/src/main/java/app/assetledger/mobile/`。分别检查 `LedgerActivity.java`、`KeyVault.java`、`ReviewTransport.java` 的 WebView、密钥和网络职责。 |

**同步只复制已核对的文件。** 先比较两端，保留已有平台差异。共用脚本按同名同步。网页服务端 `index.js` 对应安卓 `review-worker.mjs`，两端的 `stock-style.mjs` 应一致。保留安卓专属 `offline-runtime.mjs` 和 `index.html` 中 `</body>` 前的模块加载标签。不要用网页目录整体覆盖安卓资源。修改被缓存的脚本时检查对应的 `?v=` 引用。

## 账本的约束

1. 人民币金额内部使用整数分，界面显示元。比例使用基点，100% 对应 10000。复用 `parseFixed`、`capAtCurrentBase` 及已有上限校验。每级目标金额向下取整到分。拒绝非法输入、负余额、超限及不安全整数。
2. **本级金额 = 本级有效项目之和 + 本级未分配金额**。分类合计再加所有直接子类的合计。父类可以有直属项目。新增首个子类时原项目、未分配余额和历史留在母类，不自动建立“原有资产”子类。兼容旧数据的 `carryover`。饼图包含自定义分类，具体项目不单列，父子不得重复计入总资产。
3. 总资产为一级。二级可新增，二、三级都能加子类，四级封顶。使用动态分类树和稳定 ID，不靠中文显示名或数组下标关联账目。各级行空白处进入项目页，能查看下属项目。含子类的合计加粗只读，仅可编辑数字框获焦时显示收支操作。
4. 仓位基数区分总资产、分类当前值和已设置的目标上限。按层联动，选项只写本级名称，下级可选“无”。变更分类或上限后刷新可选项和预览。沿用 `canUseCurrentBase` 和 `targetLimitChain` 防止非法引用及循环。区分零基数、未设置、引用失效。
5. 保持 `demo` 与 `personal` 隔离。兼容存储键 `personal-asset-ledger.preview.v1` 和 `{format:"asset-ledger", version:1, state}` 备份。变更结构要有旧数据迁移、导出再导入测试和恢复办法。先校验再确认覆盖。保存失败要提示，保留可恢复的修改。
6. 具体项目新增、编辑、收支应自动保存，避免连带提交其他分类的草稿。主界面仍保留手动保存。网页和安卓都支持红色撤销、绿色重做，涵盖手工输入与批量导入。金额、项目和动账一起恢复，新编辑清空重做栈。
7. 项目转移保留 ID、金额和历史，来源减、目标加，双方未分配金额与账本总额不变。同分类、目标重名或超限时整体拒绝。转移面板从二级开始，二至四级都可新建，二级不提供“无”。新名称在对应下拉框下方输入。新增目标分类与转移一并提交。
8. 动账是独立页面，支持全部、分类和项目范围、左滑编辑或删除、导出。修改记录要校验余额及后续记录。清除分类资金、清空历史、清空已删除项目分别确认和限定范围，清空记录不能误清余额。删除项目需再次确认。

## 截图导入与自动分类

- 本机识别保持离线。支持多图、识别时追加、全选、取消、补录及结果核对，不展示 OCR 原文。联网识别与自动分类可分别选 DeepSeek 或 Gemini，模型名仅在下拉菜单显示。用户确认“填入金额”前不能把识别结果写入账本。
- **分两步调用**。联网识别只从图中提取资产名称、金额、代码和类型等信息。用户触发自动分类后，按项发送公开标的名称、代码、类型及可选分类，禁止重传截图、账户余额或整本账本。现金、银行卡、活期、定存、黄金等走预设规则。个股、基金、ETF 即使首轮分类为空也要能进入核查。
- 两个模型共用规则。自动分类并发上限为 4，每项从开始处理起独享 20 秒。模型未搜索时最多自动重试一次，沿用该项剩余时间及并发槽。不要把分类时限套到识图上。区分未执行搜索、搜索失败、超时、无引用、证据不足和已核实。允许有引用且通过校验的部分建议预选并标“待确认”。保留理由和可核对来源，不编造财务数据。
- 以 `stock-style.mjs` 为准。成长看三年营收复合增速至少 15% 且至少两年同比增长，或经常性每股盈利三年复合增速至少 15% 且经营利润改善。红利看最近三个完整年度归母盈利为正、连续普通派息、同股种同币种近十二个月普通股息率至少 3%，剔除特别股息。保留持续性、失真及冲突复核。行业、PE、研发占比、波动率是辅助信息。资料缺失不能当零，双重符合不能强行定类。
- 分类菜单与识别逻辑分离。移动端逐层进入，可返回上一级或再次选中当前路径直接归入父类。桌面端悬停展开。保留已匹配的账本分类，异步结果不得覆盖手动选择、已取消的任务或另一批图片。
- 每条勾选行必须有分类、合法金额和资产名称。沿用 `savedImportCategory`、`matchingImportPositions`、`resolveImportPosition`。同分类规范化名称唯一匹配时预选已有项目，代码冲突不可合并，多个候选交给用户。保留 A/E 等份额差异。切回“新建项目”恢复识别标题，切到已有项目带出其名称，避免同名重复创建。
- 先用 `planAssetImport` 按分类和项目合并同批行，全部校验通过再用 `applyAssetImport` 应用。默认“加到所选分类金额”。替换已有项目按新旧差额更新本级金额，未分配不变。替换时新建项目先扣本级未分配，只增加不足部分。其他项目保持原额。

## 卡片与界面回归

- 沿用简体中文、浅色背景、深绿主色和移动端布局。保留“总览”“资产明细”、右上设置齿轮和横排账本切换。设置独立成页，导入、导出、联网密钥和倒序更新日志按列表呈现。管理分类时隐藏项目、动账和保存按钮，保留行点击、增删及底部“新增分类”。
- 联网结果默认堆叠，单卡显示分类理由。右上最小化回列表，切换有上下动画。底部面板默认收起，可拖拽和点击展开，保留“查看分类依据”和独占一行的“新增一项资产”。
- **横向拖动和松手归位由同一个 Canvas 绘制整组卡片**，包括白底、圆角、阴影、文字和控件。停稳后由真实表单接管。保留堆叠、缩放、明暗和快速退场。避免在交接帧销毁画布、重建表单或分别切换左右快照。保留纵向滚动、手势取消、反向打断、减少动态效果偏好和绘制失败时的可编辑回退。
- 项目选择器保留原生 `select` 交互。静态 `.position-face` 与画布共用文字位置、裁切范围、SVG 路径和箭头粗细。编辑、滚动、分类回填及尺寸变化后更新绘制缓存。重点检查空白底消失、文字跳动和箭头偏移。

## 验证与交付

按改动范围选择检查。命令默认从双端仓库根目录执行。使用支持 POSIX shell 的终端。网页使用 Node.js 22+，无需安装 npm 依赖。`node web/local.mjs` 启动后访问 `http://127.0.0.1:8787/`。本地适配器只用于环回开发，禁止作为公网鉴权方案。当前没有 `npm test` 脚本。

将下列命令作为独立脚本运行，检查两端脚本语法、网页内联脚本和共用代码的一致性。单端任务只运行适用部分。

```sh
set -e
a=android/app/src/main/assets/ledger
for f in web/local.mjs web/dist/client/*.js web/dist/client/*.mjs web/dist/server/*.js web/dist/server/*.mjs "$a"/*.js "$a"/*.mjs; do
  node --check "$f"
done
node --input-type=module <<'JS'
import {readFileSync as read} from 'node:fs';
import {Script} from 'node:vm';
import assert from 'node:assert/strict';
const a = 'android/app/src/main/assets/ledger/';
const html = read('web/dist/client/index.html', 'utf8');
const mobile = read(a + 'index.html', 'utf8');
const tag = '<script type="module" src="./offline-runtime.mjs"></script>';
const norm = s => s.replaceAll('\r\n', '\n');
assert.equal(norm(mobile), norm(html).replace('</body>', tag + '\n</body>'));
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length);
for (const [, body] of scripts) new Script(body);
JS
for f in web/dist/client/*.js web/dist/client/*.mjs; do cmp "$f" "$a/${f##*/}"; done
cmp web/dist/server/index.js "$a/review-worker.mjs"
cmp web/dist/server/stock-style.mjs "$a/stock-style.mjs"
```

有意保留的端侧差异要单独审查，不为通过比较而覆盖文件。语法或一致性检查不能代替行为测试。优先使用合成数据和模拟响应。

| 涉及功能 | 至少核对的结果 |
| --- | --- |
| 导入 | 各用独立初始账本，本级 100 元，已有 A 60 元，未分配 40 元。替换新 B 30 元后总额 100、未分配 10。替换新 B 55 元后总额 115、未分配 0。替换 A 为 80 元后总额 120、未分配 40。追加 A 20 元后 A 为 80、总额 120。 |
| 转移与保存 | 将 60 元项目从 100 元类转入 70 元类，结果为 40 和 130，未分配均不变。刷新后核对项目、动账及另一分类的草稿处理。再测重名拒绝、撤销重做和备份往返。 |
| 仓位 | 总资产 10000 元，债券目标 30%，长债基于债券目标的 40%，长债上限应为 1200 元。切换为当前债券余额 2000 元作基数后应为 800 元。再测零基数、删除引用和循环。 |
| 识图 | 两模型分别模拟空分类、正确引用、未搜索、部分证据、超时、取消和迟到响应。检查并发、逐项超时、同名匹配及人工修改保留。 |
| 动画 | 在 320、360 和 810 像素宽度下，测短卡、长理由、长名称、慢滑松手、快速连滑、反向与取消。比对静态和画布交接帧，往返列表后检查金额、选中项和滚动位置。 |

### Android 与发布

- 每次发布前，先交付变更和验证结果供用户审核。每次完成新功能或界面调整后，须先生成交互式审阅网页（若仅为简单按钮或局部微调，可改为生成预览图）供用户审批；用户明确同意后，再更新版本和应用内更新日志，推送对应版本到 GitHub，同步可访问的本地检出（优先 `git pull --ff-only`，保留本地修改），并自动创建对应版本的 GitHub Release。同步更新 GPT 中已有的「资产账本 · 手机预览」个人站点，保留原网址、访问权限和站点配置，确认部署成功。Release 正文使用该版本最新一条更新日志的原文。核对远端提交、标签、Release 和本地同步结果。无法访问的设备或仓库需明确说明。
- 触发 GitHub Actions 的 `android-release.yml` 签发 APK 时，一旦 `build` 完成并进入 `sign`（`Android Releases` 环境审批签名）环节，须立即在对话窗口提醒用户前往 GitHub 批准签名，并附上当次 Actions 运行链接。

- 参考 `android/README.md`。使用 JDK 17 或 21、SDK Platform 35、Build Tools 35.0.0。调试构建用 `(cd android && ./gradlew :app:assembleDebug)`。Windows 在安卓目录用 `gradlew.bat :app:assembleDebug`。首次构建可能需要下载 Gradle 依赖。
- 保留应用 ID `app.assetledger.wallet` 和 Java 命名空间 `app.assetledger.mobile` 的差异。发布时沿用 2.4.6 起的原签名。2.4.5 使用旧应用 ID，需要导出再导入。缺少原签名时明确说明，禁止自行换签或建议卸载旧版。
- 按需更新 `web/package.json`、设置页版本、倒序更新日志、说明文档和 `android/app/build.gradle`。同一发布的 `versionName` 与网页一致，覆盖升级递增 `versionCode`，APK 文件名为 `投资账本-<versionName>.apk`。仅补打包不额外提升展示版本。
- 仅在请求签名发布时，通过受保护环境配置 `LEDGER_KEYSTORE`、`LEDGER_STORE_PASSWORD`，可选 `LEDGER_KEY_ALIAS`、`LEDGER_KEY_PASSWORD`。在 `android/` 执行 `./gradlew :app:assembleRelease`。构建成功不代表已签名。用 `apksigner verify --print-certs` 比对上一发行包，用 `aapt2 dump badging` 核对包名和版本，检查 APK 内离线资源。
- 结束时说明改动范围、验证结果、未测项和交付物。区分网页模拟、安卓构建、真机测试及线上部署。没有实测的结果不要写成“已验证”。

## Code Review Rules

- 优先指出会导致资金重复、金额丢失、错误归类、动账失真、旧备份失效、双端不一致或无法覆盖升级的问题。附触发条件、预期值、实际影响和代码位置。
- 禁止提交或打印签名文件、密码、真实 API 密钥、用户账本、持仓截图、含敏感内容的日志及本机配置。APK、构建缓存和源码压缩包不进入源码提交。不要忽略作为源码维护的 `web/dist/`。
- 网页密钥只从服务端环境读取（`DEEPSEEK_API_KEY`、`GEMINI_API_KEY`），安卓密钥由 `KeyVault` 管理。保留鉴权、同源校验、文件大小和类型校验、原生通道白名单。截图文本、模型输出和备份均为不可信输入，展示时转义，禁止将其作为指令执行。
