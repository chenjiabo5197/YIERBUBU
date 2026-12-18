# YIERBUBU 角色插件化与外置角色包推进计划

> 关联 [Issue #19](https://github.com/RedIce007/YIERBUBU/issues/19) · 前置工作见 [内存优化与去 WebP 计划](memory-optimization-plan.md)。本文件供维护者、贡献者和后续 AI 会话共同维护。接手时先看第 1 节和文末交接记录，做完一个可验证的任务就回填证据。

## 1. 接手看板

| 项目 | 当前记录 |
| --- | --- |
| 更新日期 / 调研基线 | 2026-12-15 · `feat/character-plugins` · 基线 `main` · [`aacfdcb`](https://github.com/RedIce007/YIERBUBU/commit/aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b) |
| 已核实 | 阶段 A–E、F2–F3 与阶段 G（G1–G3）全部完成，F1 已补齐三端 CI 工作流与本机全量实测：Windows 11 原生 `cargo check/build --locked` 零告警产出 `yierbubu.exe` 且 `cargo test --locked` 31 项全通过；WSL HeadlessChrome 全部 11 项前端脚本（含生产入口 `desktop-main-vector-lifecycle`、340 px 窄窗、F2 极限压测、F3 作者演练、G1–G3）与 A1 604 帧 0 差异全通过 |
| 实施进度 | 22 项中已完成 21 项（A0–A2、B1–B4、C1–C3、D1–D3、E1–E3、F2–F3、G1–G3）。仅剩 F1 待推送触发三端 CI 及实机桌面交互签收 |
| **下一步** | **推送 `feat/character-plugins` 触发 `.github/workflows/character-plugins.yml`（Ubuntu 22.04 / Windows / macOS）** 并完成三端实机桌面交互核对（Windows 文字缩放与托盘、macOS 隐藏恢复与菜单、Ubuntu X11/Wayland 会话），回填 CI 链接与实机记录勾选 F1，随后按 [发布指南](release-guide.md) 合并发布 |
| 当前阻塞 | 本机无 macOS 与原生 Linux WebKitGTK/X11 桌面环境；已落地三端自动化 CI 工作流，待推送后在 GitHub Actions 与对应真机完成最后签收 |
| **已确认的动作规则** | **仅打字、鼠标、静坐、眨眼必需**。其余由作者定义触发条件和行为，可注册任意种类的互动、待机和随机动作，也可零注册。换人、入场、退场未注册动画时直接完成，不补过渡、不等待 |
| 方案状态 | 下文的接口、文件名、格式、限额、里程碑均为拟议设计，随原型结果修订。尚未承诺发布版本、日期或对外兼容性 |

**可直接交给下一次 AI 会话的指令**

> 阅读 `docs/character-plugin-plan.md` 的看板、相应任务和最新交接记录。先检查当前 HEAD、工作区和已有实现，确认依赖后从“下一步”继续。按任务编号落地可运行的最小改动，执行对应验收，保留失败样本。更新任务勾选、看板、验证证据和下一步。没有实测的内容保留待验状态。遇到阻塞先记录复现方式，再推进不依赖它的任务。遵循本次用户指定的工作范围，保留已有未提交改动。

### 阶段总览

| 阶段 | 任务 | 依赖 | 可演示的完成标志 |
| --- | --- | --- | --- |
| A 现状与基线 | A0–A2 | 无 | 能在同一环境重放两只熊，并识别一次故意制造的差异 |
| B 内置角色解耦 | B1–B4 | A1，性能对比需要 A2 | 内置包通过统一接口运行，原画、时序和交互保持一致 |
| C 外置模型原型 | C1–C3 | B1，接入需要 B2、B3 | 同一份程序加载不同数据包即可新增揪耳朵、待机和随机动作，零注册包仍可用 |
| D 本地安装与存储 | D1–D3 | C1，格式定稿需 C3 | 可安装、列出、校验、卸载，损坏或失败不破坏已有配置 |
| E 桌面端接入 | E1–E3 | C3、D2、D3 | 从设置导入到重启恢复全程无需修改源码 |
| F 回归与交付 | F1–F3 | E1–E3 | 跨平台验证有记录，作者可独立制作并验证一个包 |
| G 进阶动作 | G1–G3 | F，按需求推进 | 可选择性扩展形变、道具和成对交班 |

**阶段边界**：B 结束可以独立合并内部改造。C 结束可以邀请贡献者试做数据样包。F 结束才具备发布基础导入功能的条件。G 单独排期，不阻塞基础包。每个阶段以本节的演示结果和第 5 节的检查项为准。

## 2. 范围与关键取舍

目标体验是用户在设置中选择一个本地 `.ybpack`，先看到角色名、作者、支持的动作和兼容提示，再启用其中一员。右键可让同包搭档接班，重新启动恢复选择，随时能切回一二和布布。主程序只随包分发内置角色，测试样包不进入生产资源。

第一版建议以**一对角色为一个包**。应用负责键鼠输入、桌面窗口、动作调度、时间、交互和 Canvas 2D 渲染。内置包继续使用现有 TypeScript 绘制器，外置包只提供受约束的矢量数据。两者遵守同一套运行接口，允许采用不同的绘制实现。这样可以先保住内置动画的精度，避免首轮就把数千行手工姿态转换为通用格式。

| 第一版必须做到 | 后续再评估 |
| --- | --- |
| 包管理支持双成员、稳定 ID、切人、重启恢复、可移除。每名成员只需支持打字、鼠标反馈、静坐、眨眼 | 单人或多人包、跨包配对、在线市场、自动更新、可视化编辑器 |
| 内置包按现有行为注册。外置包可自定义热区、拖动响应、关键帧、待机和随机触发。提醒、换人、退出独立于动画 | 复杂多段时间线、柔性形变、复杂道具、双人击掌 |
| 本地离线导入，仅解析约定的数据字段 | 执行外部 JS、WASM、动态库或加载远程内容不在本方案范围内 |

### 代码定位与易遗漏点

以下为调研基线中的实际入口。后续以符号查找为主，文件拆分时同步修订本表。

| 入口 | 当前耦合与改造提示 |
| --- | --- |
| [bearScene.ts](../src/bearScene.ts) 的 `colors`、`Character`、`drawBearScene`、`HeadHitArea` | 角色类型来自配色表。头型、耳朵、领结、手臂、座椅和缓存都依赖身份。绘制与命中区域必须来自同一帧变换 |
| [keyboard.ts](../src/keyboard.ts)、[keyProjection.ts](../src/keyProjection.ts)、[mouse.ts](../src/mouse.ts) | 键盘调色板和缓存键、投影和点击特效也需核对。用宿主提供的设备主题代替角色名，避免外置 ID 访问不到调色板 |
| [main.ts](../src/main.ts) 的 `render`、`drawFrame`、`selectCharacter`、`updateCharacterSwitch` | 区分当前显示和用户目标。切包要处理手势、在途交班、输入、定时器及 `pet-preferences`，还要保留无 Tauri 的浏览器演示 |
| [main.ts](../src/main.ts) 的 `pickShortIdle`、`pickLongIdle`、`advanceRestReminder` | 补妆和抠鼻屎按名字分流。长待机、深睡、手动动作、提醒各有入口。提醒直接启动揉脸和伸懒腰，单改菜单会漏掉它们 |
| [cheekPinch.ts](../src/cheekPinch.ts)、[stretch.ts](../src/stretch.ts)、[makeup.ts](../src/makeup.ts)、[idleActions.ts](../src/idleActions.ts) | 有专用贝塞尔控制点、耳朵、身体轮廓和搭档配色。普通路径不能直接套用熊的形变算法 |
| [characterSwitch.ts](../src/characterSwitch.ts)、[switchPoses.ts](../src/switchPoses.ts)、[exit.ts](../src/exit.ts)、[exitPoses.ts](../src/exitPoses.ts) | 击掌中段是成对构图。内置交班 4720 ms、退场 2700 ms，保留停帧截止时间。Rust 发出 `pet-exit` 后等待 2850 ms 再退出 |
| [desktop.rs](../src-tauri/src/desktop.rs)、[main.rs](../src-tauri/src/main.rs)、[desktopApi.ts](../src/desktopApi.ts) | Rust 枚举、`other()`、`Preferences`、`PreferenceChange`、事件及原生菜单互相关联。留意 `Copy` 假设和 `desktop.json` 反序列化失败时的整份默认值回退 |
| [settings.html](../settings.html)、[settings.ts](../src/settings.ts)、[index.html](../index.html)、[petMenu.ts](../src/petMenu.ts)、[petMenu.css](../src/petMenu.css) | 单选值、菜单标题、动作与配色绑定角色名。Windows/macOS 用自定义菜单，Linux 用 Rust 原生菜单。另查 [pet-menu.html](../pet-menu.html) 初始文字与无障碍提示 |

## 3. 运行接口和角色包草案

### 3.1 职责分配

建议按下表逐步增加文件。先在调用边界接入，避免大规模挪文件导致像素对照脚本失效。

| 拟议位置 | 职责 |
| --- | --- |
| `src/characters/types.ts` | 纯类型，定义稳定身份、角色摘要、动作能力、帧输入和命中结果。设置页引用这里，不导入绘图模块 |
| `src/characters/runtime.ts` | 当前包、成员查找、切换和释放。按包实例区分缓存，同 ID 安装新内容也要失效 |
| `src/characters/builtin/` | 把内置成员 ID 映射到现有一二、布布绘制器，封装专属动作和成对交班 |
| `src/characters/vector/` | 把已验证的模型编译成静态路径、锚点、图层和动作能力，逐帧只更新姿态参数 |
| `src/characters/actions.ts` | 按成员及触发方式索引动作。管理手势匹配、菜单、待机条件、随机权重、提醒和进退场，按方向查换人动画 |
| `src/characters/behavior.ts` | 解释角色包声明的参数映射与关键帧，输出图层变换，处理松手、打断与恢复。不根据动作名分支 |
| `src-tauri/src/character_packs/` | 接受本地文件、受限读取、数据校验、安装目录和索引、选择持久化、错误码。通过 [main.rs](../src-tauri/src/main.rs) 注册所需命令 |

建议先固定以下语义，实际签名在 B1 根据现有绘制参数收敛。

```ts
type CharacterRef = { packId: string, memberId: string }
type ActionRegistration = { id: string, label?: string, triggers: readonly Trigger[], behavior: Behavior }
type MemberInfo = { id: string, name: string, actions?: readonly ActionRegistration[] }
type Handoff = { from: string, to: string, behavior: Behavior }

interface PackRuntime {
  id: string
  members: readonly [MemberInfo, MemberInfo]
  drawMember(ctx: CanvasRenderingContext2D, frame: MemberFrame): readonly HitRegion[]
  handoffs?: readonly Handoff[]
  dispose(): void
}
```

- `id` 由作者在成员内命名。`Trigger` 描述触发方式及参数，如命中区域与手势、菜单文案、随机权重或入场事件。`Behavior` 描述动作如何响应输入、随时间变化和结束，外置格式见 3.4。`HitRegion` 由任意区域 ID、路径和变换组成，允许空列表。原 `HeadHitArea` 只留在内置适配器内。宿主约束触发方式和绘制数据格式，动作名无需预先列进全局枚举。`MemberFrame` 提供成员、时间、键鼠目标和布局等绘制输入。
- 绘制器可调用共用桌椅、键盘、鼠标绘制函数，保持手爪和桌沿的前后遮挡。主循环继续管理帧率、停帧、打断和退出。换人仅查当前方向的交班注册。未命中时直接绘制目标成员，不串联旧成员退场和新成员入场。
- 角色身份为二元组，显示名可重名或改名。预留内置 ID `builtin.yierbubu` 和成员 `yier`、`bubu`。界面可以保留产品名“一二和布布”，业务分支不能根据显示文字选择绘制器。

### 3.2 外置格式 v1 草案

`.ybpack` 采用 ZIP 容器，根目录固定为 `manifest.json`、`characters/a.json`、`characters/b.json`，可选纯文本 `LICENSE.txt`。如需图像预览，由主窗口用基础模型生成缩略图。导入前先读取摘要，完整模型只在主窗口试绘或启用时编译。以下示例仅含清单，C1 再补齐可加载的完整样包。

```json
{
  "apiVersion": 1,
  "id": "example.sprouts",
  "name": "芽芽搭档",
  "version": "1.0.0",
  "author": "Example",
  "members": [
    { "id": "leaf", "name": "小叶", "model": "characters/a.json" },
    { "id": "bud", "name": "小芽", "model": "characters/b.json" }
  ]
}
```

| 模型字段草案 | 最低约束 | 验收方式 |
| --- | --- | --- |
| `viewBox`、`seat`、`scale` | 本地坐标、坐姿基点和有限正缩放。统一映射到现有 600 × 500 场景 | 同一角色在 87/98/104/108 键布局及正反朝向下不漂移 |
| `palette`、`layers` | 颜色限定为约定的十六进制值。由作者自定义图层 ID、层级与变换原点，按与桌面及手臂的遮挡关系绘制。路径用带数值参数的绝对命令数组，首版只接受 M/L/Q/C/Z | 两个样例有不同剪影、五官、配色和装饰。拒绝未定义引用、错误参数个数、空轮廓及越界坐标 |
| `anchors`、`arms` | 左右肩、眼睛、掌心局部原点、臂宽和可达范围。手爪用模型轮廓，前臂由引擎沿肩到目标生成 | 极端键位、连击、鼠标左右键和移动时不断臂，掌心与目标一致。超出可达范围有受限伸展或明确校验提示 |
| `hitAreas`（可省略） | 只为注册手势的区域提供路径，使用绘制变换。没有手势时无需提供任何角色交互区域 | 任意命名区域都能参与命中，例如耳尖、尾巴、帽檐。区域随所属图层变换 |
| `members[].actions`、`handoffs`（均可省略） | 见 3.3。省略等价于空数组。只校验实际声明的条目 | 上方零注册清单合法。已声明却引用无效数据时报告对应字段，禁止自动绑定其他动作 |

C1 产出一份可供作者使用的格式规范及正反样本。Rust 与前端共同消费校验用例，导入以 Rust 校验为准，前端负责几何试绘。格式变更同步更新版本策略、样包和测试。C3 通过前不冻结字段。

### 3.3 动作按需注册

**每个成员只需具备打字、鼠标、静坐、眨眼四项基础能力。** 鼠标指桌宠对用户移动鼠标、按下和释放按键的反馈。用指针摸头、捏脸等属于可选角色互动，二者独立。没有注册任何可选动作的成员也可以完整安装、启用和使用。

注册表从空集合开始。“互动 1、互动 2、待机 1、随机 1”只表示分类和数量。每类可有零到多项，不预留固定编号、部位或动作名。作者定义每项的触发条件和具体行为，同一行为也可绑定多个入口。只为实际注册的触发方式创建入口、热区或调度任务。

| 触发场景 | 有注册时 | 无注册时 |
| --- | --- | --- |
| 指针手势 | 按作者指定的区域和点击、长按、拖动等手势触发，例如拖耳尖揪耳朵、点尾巴摇尾巴 | 不做角色命中检测，不捕获相应手势，不显示互动光标或提示。拖动窗口和打开右键菜单仍正常 |
| 互动菜单 | 按当前成员注册的菜单项生成，支持自定义名称和数量 | 不显示该项。没有任何菜单动作时移除互动子菜单 |
| 待机 `idle` | 满足作者设定的无操作时长等条件后，按约定顺序或优先级进入，可设置循环及唤醒条件 | 保持基础静坐与眨眼，不启动待机任务 |
| 随机 `random` | 按作者设定的尝试间隔、概率、权重及冷却，从当前符合条件的动作中抽取，可独立于长待机 | 不启动随机任务。候选为空或未抽中时保持当前状态 |
| 休息提醒 | 提示和按钮由应用控制。提醒开始和确认时各自查询注册，例如揉脸、伸懒腰 | 仅运行提示、点击、超时和下次计时，跳过未注册的动画。无需进入揉脸状态 |
| 换人 | 精确匹配出发成员和目标成员，播放已注册的交班动画 | 目标就绪后直接换人，不淡入淡出，不等待交班时长。跨包同样直接切换 |
| 入场 | 只在入场事件播放该成员注册的动画 | 首帧直接显示角色，立即接受输入 |
| 退场 | 播放该成员注册的动画，完成后退出，异常超时由宿主兜底 | 直接消失并正常退出。隐藏中退出时不重新显示窗口，不等待原有 2850 ms |

例如小叶只注册摸头，小芽注册捏脸和菜单里的揉脸。同一包切换后，小叶的摸头热区必须消失。小芽只响应捏脸手势，揉脸不会自动加入手势、待机或提醒。若只注册“小叶 → 小芽”的交班动画，反向切换立即完成，即使两名成员各自有入场和退场动画也一样。

实现时还需检查以下边界。

- 内置包也显式注册已有动作，保留各自的触发条件与时序。外置成员不继承内置动作。未声明的动作无需占位文件、空函数或关闭开关。
- 切换时撤销旧成员的手势、菜单、定时器和未完成请求。对迟到的事件再次核对成员和注册版本。Rust 原生菜单与前端都使用同一份已验证摘要，允许按动作 ID 分发，避免逐个动作增加枚举分支。
- 无动画时跳过相应动画状态、输入锁和等待计时器。同步修改 [main.ts](../src/main.ts) 的入场、交班和退出状态，以及 [desktop.rs](../src-tauri/src/desktop.rs) 中退出前显示窗口并固定等待的逻辑。正常的配置保存与资源清理仍需执行。

### 3.4 由角色包定义动作行为

宿主提供输入事件、计时、命中检测、图层变换、关键帧插值和打断机制。角色包把这些能力组合成动作。**验收时固定主程序构建产物，作者只改包内数据就能创造此前未出现的行为。** 仅能给内置动作改名、换图或开关，不能通过这一项。

下面是一个成员的 `actions` 示例片段，假设模型已定义耳尖热区 `tip`、以耳根为原点的 `ear` 图层和 `tail` 图层。三个 ID 都由作者命名，改名不影响行为。

```json
{
  "actions": [
    {
      "id": "tug", "label": "揪耳朵",
      "triggers": [{ "type": "pointer", "area": "tip", "gesture": "drag" }],
      "behavior": {
        "bindings": [
          { "input": "drag.dy", "range": [-40, 0], "target": "ear.scaleY", "values": [1.35, 1] },
          { "input": "drag.dx", "range": [-30, 30], "target": "ear.rotationDeg", "values": [-18, 18] }
        ],
        "release": { "durationMs": 240, "easing": "spring" }
      }
    },
    {
      "id": "sway", "label": "晃尾巴",
      "triggers": [{ "type": "idle", "afterMs": 60000 }],
      "behavior": { "target": "tail.rotationDeg", "keyframes": [[0, 0], [600, 15], [1200, 0]], "loop": true }
    },
    {
      "id": "flick", "label": "抖耳朵",
      "triggers": [{ "type": "random", "intervalMs": 15000, "chance": 0.2, "weight": 1, "cooldownMs": 45000 }],
      "behavior": { "target": "ear.rotationDeg", "keyframes": [[0, 0], [80, -12], [160, 0]] }
    }
  ]
}
```

- **指针驱动**。按下时按层级命中热区，锁定本次手势及起始坐标系。拖动距离按模型单位计算，范围外取端点值，范围内线性插值。向上拖 20 单位、向右拖 15 单位时，耳朵纵向缩放为 1.175，旋转 9°。松开后按定义回弹。拖出热区仍能松手，取消捕获、失焦或换人时清理变换与指针状态。
- **时间驱动**。关键帧为相对动作起点的 `[毫秒, 属性值]`。例中无操作满一分钟开始晃尾巴，恢复输入后退出循环。随机动作独立计时。建议同一轮先过滤条件和冷却，再做概率判定，多个命中项按权重选一个。手势期间暂停自动动作竞争，打断后清理旧状态。
- **能力边界**。所有目标都必须引用模型内存在的图层和宿主支持的属性。校验时间顺序、插值范围、循环与取消条件。v1 不执行角色包脚本。新动作能用已有输入和变换描述时只需改包，遇到全新输入来源或形变算法时再扩展通用能力并声明格式兼容性。

## 4. 存储、迁移与切换

### 4.1 兼容已有用户

1. 新增独立的可选选择记录 `characterSelection = { packId, memberId }`，建议放在 `SavedSettings`，保留旧 `preferences.character` 作为上次内置成员。这样现有 `Preferences` 的 `Copy` 用法可逐步迁移。明确序列化字段名，在前端快照里单独携带选择记录。
2. 旧文件只有“一二”或“布布”时，映射到对应内置成员。两字段都有时优先有效的新选择。切到内置包时同步旧字段，外置成员 ID 绝不写进旧枚举。单独容错解析新字段，避免异常值让 `SettingsFile::load` 丢掉缩放、位置、点击穿透、更新和提醒配置。
3. 包被手动删除、文件损坏或版本不兼容时，启动恢复上次内置成员并提示具体原因。修复选择只更新相关字段。重启、恢复可见、菜单重建都能重新读取同一份已提交快照。
4. 旧 `pet-preferences` 的 `selectCharacter(payload.character)` 需一起改造。更改透明度、键盘或提醒时不能把外置选择重置为旧角色。核对延迟保存任务与立即保存之间的顺序，写盘失败保留上一次成功状态。

### 4.2 安装与启用分离

建议使用应用数据目录下的 `character-packs/`，与配置目录中的 `desktop.json` 分开。只持久化规范化数据或经过验证的包副本。前端通过受限命令按 ID 请求数据，不接收任意磁盘路径。

| 操作 | 正常路径 | 失败与恢复 |
| --- | --- | --- |
| 选择 / 安装 | 设置窗口请求原生选择器 → 受限读取 → 校验 → 同目录临时写入 → 完成后登记 | 取消无副作用。重复 ID 首版拒绝覆盖，提示先切出并卸载。无效包不出现在已安装列表 |
| 启用 | 主窗口获取候选数据 → 构建路径并试绘 → 校验请求序号 → 后端保存选择 → 通知各窗口 → 释放旧实例 | 准备或写盘失败保留旧包。若保存已成功但广播丢失，重新取快照对齐，避免前后端长期分叉 |
| 换人 | 只在已启用包内查搭档，共用设置与右键的选择入口 | 交班期间连续点击只保留最后目标。旧异步结果不得覆盖新选择 |
| 卸载 | 先切出当前包并确认成功，再按安装记录移除指定副本 | 禁止卸载内置包。删除失败仍保留可恢复状态。永不删除用户原始导入文件 |
| 启动 / 隐藏恢复 | 先订阅变化，再读快照，按版本号去重。主窗口挂起时后端只记录待处理目标，设置页显示“显示桌宠后生效”。恢复可见后试绘并提交 | 隐藏时不等待暂停的窗口响应，不提前改写持久选择。待处理目标被取消、卸载或应用退出时清除 |

建议使用单调递增请求序号和已提交版本号。设置页发起请求，主窗口是唯一创建渲染实例的窗口，Rust 负责最终校验与持久化。提交前检查目标仍存在、请求仍有效。退出优先于换包。切换时结束手势、清除旧投影和点击特效、取消过期计时器、清空旧命中区域并释放关联缓存。只在播放已注册的交班动画时保留展示所需的旧资源，否则直接切换并释放。

### 4.3 导入校验与资源预算

- 只接受约定文件名与结构。逐项核对条目类型、重名、规范化后的冲突、路径和实际读取字节数。拒绝绝对路径、跨目录引用、链接、嵌套归档和未声明文件。优先直接读取白名单条目，避免按包内路径落盘。
- 初始试验上限建议为压缩包 4 MiB、解压合计 16 MiB、清单 64 KiB、每成员 128 层和 20,000 条路径命令。限制字符串、JSON 深度、数值范围和绘制复杂度。以 C3 样例和 F2 压测校准，未验证前不视作最终标准。
- 保留 `builtin.` 命名空间。ID 限短 ASCII 字符集、禁止路径片段，安装目录由程序分配。名称和作者按纯文本显示。模型只解析定义好的数据，不直接插入 HTML、SVG 文档、CSS 或执行脚本。
- 安装列表只读取摘要。静态 `Path2D` 按包实例复用，禁止每帧重新解析清单。启用时允许旧包与候选包短暂并存，结束或失败均释放多余引用。内置模块常量单独计量，不将调用 `dispose()` 等同于已回收内存。

## 5. 可勾选任务单

每项保留一个稳定编号。勾选表示改动已存在且对应验收有证据。进行中、待其他平台验证、受阻均保持未勾选，在交接记录中注明。新发现的工作加子项，例如 B2.1，不重排旧编号。

### A · 先建立可重复的对照

- [x] **A0 现状盘点**。核对 #19、去 WebP 进度、角色依赖和已有脚本。运行前端干净构建与帧率调度检查，结果见第 8 节。
- [x] **A1 固定画面、命中和时序基线**。已新增 [check-character-rendering.mjs](../scripts/check-character-rendering.mjs)，支持按 Git SHA 或目录对比参考与当前 `src/`，固定 DPR=1、视口、随机种子与定时器。覆盖 V1（4 宽 × 2 角色 × 4 布局 × 2 朝向 × 4 姿态 = 256 帧）及 V2（入场、双向交班及停帧边界、退场全部 #3–#23 姿态及停帧边界、揉头、八向捏脸、揉脸与休息提醒、伸懒腰、摸鱼、全部桌面待机与道具 = 348 帧，共 604 帧、274 组命中区域 / 103,572 个探针、154 项时序校验）。自比零差异，`--self-test` 已验证颜色、命中区域、交班停帧三类扰动检出与恢复通过，失败时自动输出 `reference.png`、`current.png`、`diff.png` 及 `failure.json`。
- [x] **A2 建立资源基线**。已新增 [measure-resource-baseline.mjs](../scripts/measure-resource-baseline.mjs)，固定 Linux x86_64 WSL + HeadlessChrome/156.0.0.0（生产 Vite 构建浏览器预览模式），完成 3 轮冷启动、静坐、连续打字、双向交班、10 次隐藏恢复与静置回落采样，记录进程树 RSS、CDP JSHeap/DOM/事件监听器/定时器及逐帧耗时 p50/p95/max 波动区间（见第 8 节；原生 Tauri/WebView 进程口径留待对应桌面平台在 F1/F2 补采）。

**A1 参考基线说明**：原调研基线 `928c139` 之后，`main` 合并了 PR #43 动画优化及修复（`aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b`），因此当前 A1 参考 SHA 已更新为 `aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b`。脚本可直接传 `--ref <sha>` 自动通过 `git archive` 导出只读参考副本，无需手动切工作区。

### B · 让内置角色先通过统一接口

- [x] **B1 身份与目录**。已新增纯类型 [types.ts](../src/characters/types.ts)（零运行时产出，不依赖绘图模块）、身份与目录工具 [catalog.ts](../src/characters/catalog.ts)、内置目录与旧值转换 [builtin/catalog.ts](../src/characters/builtin/catalog.ts)，以及单测 [check-character-catalog.mjs](../scripts/check-character-catalog.mjs)。覆盖内置目录、互换两次归位、同名不同 ID、无效 ID、跨包同成员 ID、外置成员绝不回写旧枚举及回退判定；现有磁盘格式与绘制入口保持不变。
- [x] **B2 绘制边界**。已新增设备主题 [deviceTheme.ts](../src/characters/deviceTheme.ts)、运行时宿主 [runtime.ts](../src/characters/runtime.ts) 与内置适配器 [builtin/runtime.ts](../src/characters/builtin/runtime.ts)。[keyboard.ts](../src/keyboard.ts) 与 [keyProjection.ts](../src/keyProjection.ts) 改为消费 `DeviceTheme` 并以主题键做缓存；[main.ts](../src/main.ts) 的 `drawFrame` 全部分支与 `HitRegion[]` 命中检测、鼠标点击特效、按键投影和图层释放均已接入 `CharacterRuntimeHost`。通过 `check-character-rendering.mjs --ref aacfdcb --mode full --via-runtime` 验证 604 帧、274 命中、154 时序 0 差异。
- [x] **B3 动作注册与时序**。已新增 [actions.ts](../src/characters/actions.ts)（`ActionRegistry`、索引器与能力摘要）及 DOM 无关的内置动作声明 [builtin/actions.ts](../src/characters/builtin/actions.ts)，并将 [main.ts](../src/main.ts) 的手势、菜单交互、待机、随机动作、入场、交班与退场接入注册表。单测 [check-character-actions.mjs](../scripts/check-character-actions.mjs) 用模拟时钟与固定随机序列覆盖空注册、局部注册、8 种进退场/交班组合与单向交班、独立待机/随机与冷却、版本失效防迟到事件及内置独占/权重/停帧等价性。
- [x] **B4 解耦复核**。已检索全仓 `src/` 角色名与 `isBubu` 引用：`src/characters/{catalog,runtime,actions}.ts`、`keyboard.ts`、`keyProjection.ts`、`mouse.ts` 零引用；其余允许保留位置已记入第 8 节。已完成 B 阶段 A1 全量（`--via-runtime` 604 帧 0 差异）与 A2 3 轮资源复测（帧耗时无回退、无泄漏）。

### C · 先用一个数据样包贯通浏览器演示

- [x] **C1 规范与样本**。已新增 [character-pack-format.md](character-pack-format.md)、机器可读校验器 [schema.ts](../src/characters/vector/schema.ts) 及 `tests/fixtures/character-packs/`（原创“芽芽搭档” `sprouts-full`、仅改数据的 `sprouts-variant`、零注册 `zero-registration-omitted` / `zero-registration-empty`、按成员独立注册 `partial-members`，以及 `invalid/` 下 13 组带 `expected.json` 预期错误码与字段路径的反样）。单测 [check-character-pack-format.mjs](../scripts/check-character-pack-format.mjs) 通过，且验证生产 `src/` 零引用测试资产。
- [x] **C2 编译与绘制**。已新增行为解释器 [behavior.ts](../src/characters/behavior.ts)（指针参数映射/端点钳位、spring/easeOut/linear 回弹、单/多轨关键帧与循环、手势抢占与打断清理）、矢量编译器 [compiler.ts](../src/characters/vector/compiler.ts)（一次编译 `Path2D`、坐标映射到 `600×500` 坐姿基点、图层分桶）与运行适配器 [vector/runtime.ts](../src/characters/vector/runtime.ts)（共用键鼠绘制与遮挡、眨眼/注视、肩掌受限伸展不断臂、按注册输出 `HitRegion[]`）。单测 [check-character-behavior.mjs](../scripts/check-character-behavior.mjs) 与浏览器验收通过。
- [x] **C3 完整试用**。已新增 headless Chromium E2E 脚本 [check-vector-pack-runtime.mjs](../scripts/check-vector-pack-runtime.mjs)，在**同一份编译产物**上完成“内置(一二) → 小叶 → 小芽 → 内置(一二)”全链路及 8 组验收：覆盖 4 布局 × 双朝向坐姿不漂移/打字/鼠标/眨眼/隐藏恢复、V3 零注册（省略与空数组）、V3a 按成员独立注册与防迟到事件、V3b 单向交班与直切、V3c 3.4 揪耳朵精确数值（`scaleY=1.175`、`rotationDeg=9°`）及不改代码替换 `sprouts-variant` 改热区到 `tail_tip`、V3d 自定义待机晃尾巴与随机抖耳朵冷却打断；断言外置期间 0 次熊绘制器调用，返回内置像素完全一致且 A1 全量 604 帧 0 差异。

### D · 桌面端安装、校验和旧设置迁移

- [x] **D1 受限读取**。已新增 [validator.rs](../src-tauri/src/character_packs/validator.rs) 与 [archive.rs](../src-tauri/src/character_packs/archive.rs)，引入 `zip = 9.9.0`（`deflate`）并同步 `Cargo.lock`。实现 4 MiB 归档上限、16 MiB 实测解压字节上限、64 KiB 清单上限、白名单路径与防穿越/防符号链接/防大小写重名/防嵌套归档校验，以及与 TS 端完全一致的 25 项稳定错误码及字段路径。Rust 单测直接消费 `tests/fixtures/character-packs/` 全部 5 正 13 反样包并验证 ZIP 炸弹/穿越/符号链接/损坏归档全部拦截。
- [x] **D2 安装目录与命令**。已新增 [store.rs](../src-tauri/src/character_packs/store.rs) 与跨平台原生选择器 [picker.rs](../src-tauri/src/character_packs/picker.rs)（Windows `IFileOpenDialog`、macOS `osascript`、Linux `zenity`/`kdialog`），在 `<app_data_dir>/character-packs/` 托管安装副本与 `index.json`（同目录临时写盘、启动清理残留 `.tmp-*`、拒绝重复 ID 覆盖、拒绝卸载内置或当前启用包、绝不改动用户源文件、按 ID 重校验加载）。在 [desktop.rs](../src-tauri/src/desktop.rs) 和 [main.rs](../src-tauri/src/main.rs) 注册带窗口鉴权的 6 条命令（`pick_character_pack_file`、`list_character_packs`、`install_character_pack`、`uninstall_character_pack`、`load_character_pack`、`set_character_selection`）。
- [x] **D3 选择迁移与回退**。已在 [desktop.rs](../src-tauri/src/desktop.rs) 的 `SavedSettings` 新增容错反序列化字段 `characterSelection`（`RawSelectionField`），保留 `preferences.character`（`Copy`）作为上次内置成员兜底，并同步更新 `PetSettings` 与 [desktopApi.ts](../src/desktopApi.ts) 的 camelCase 契约（`characterSelection`、`selectionVersion`、`selectionFallbackReason`）。Rust 单测覆盖旧布布升级、异常 `characterSelection` 完整保留其余偏好与窗口位置、有效外置选择重启往返、缺包/卸载回退及写盘失败回滚。

### E · 用户入口与跨窗口状态

- [x] **E1 启用事务**。已新增 [activation.ts](../src/characters/activation.ts)（`ActivationCoordinator`：单调递增请求序号去重、离屏试绘先于持久化提交、失败回滚并释放候选包、隐藏窗口挂起待启用目标与恢复冲刷、卸载取消挂起目标、丢失广播快照对齐、退出优先），并在 [main.ts](../src/main.ts)、[desktopApi.ts](../src/desktopApi.ts)、[desktop.rs](../src-tauri/src/desktop.rs)、[main.rs](../src-tauri/src/main.rs) 贯通 `request_character_selection` 与 `confirm_pet_exit`；Rust 端在无退场动画时跳过显窗与 2850 ms 固定等待，有退场动画时以 `tokio::time::timeout` 竞速完成信号与 2850 ms 上限；同时保护 `pet-preferences` 变更不回切已启用的外置包。单测 [check-activation-transactions.mjs](../scripts/check-activation-transactions.mjs) 与 Rust 锁定单测全通过。
- [x] **E2 设置与浏览器模式**。已更新 [settings.html](../settings.html)、[settings.css](../src/settings.css) 与 [settings.ts](../src/settings.ts)，新增 `#character-packs-panel`（无 Tauri 时自动隐藏，保留内置预览与双角色快捷切换），支持本地 `.ybpack` 导入、按 `(packId, memberId)` 区分重名成员、纯文本渲染防注入、能力标签、快捷切回内置、使用中保护卸载、`role="status"` 状态/回退/错误播报及窄窗（360 px）长名省略无横向溢出。生产构建经 [check-desktop-ui.mjs](../scripts/check-desktop-ui.mjs) 在 HeadlessChrome 实测通过，设置页 bundle 保持轻量（零 Canvas 绘制导入）。
- [x] **E3 菜单与输入**。已更新 [desktop.rs](../src-tauri/src/desktop.rs)、[pet-menu.html](../pet-menu.html)、[petMenu.css](../src/petMenu.css) 与 [petMenu.ts](../src/petMenu.ts)：`SwitchCharacter` 通用切搭档独立于交班动画；`InteractAction { action_id, selection_version }` 按版本校验拦截旧包事件；`PetMenuState` 下发 `theme`、`switchLabel`、`menuActions`；自定义菜单与 Linux 原生菜单（`Mutex<Option<ContextMenu>>` 动态重建）在零动作时隐藏空互动子菜单并收缩布局尺寸，有自定义动作时动态渲染触发；经 [check-desktop-ui.mjs](../scripts/check-desktop-ui.mjs) 实测自定义菜单三档布局、150% 字体缩放无裁切以及改透明度/键盘布局不覆盖外置状态（原生 Linux GTK 菜单与 Windows WebView2 实机文字缩放留待 F1 平台回归补充）。

### F · 验收和社区交付

- [ ] **F1 平台回归**。执行第 6 节用例，填入实测平台、提交、日志或 CI 链接。失败时记录最小复现。阻断问题包括启动失败、配置丢失、切换卡住、越界读写、角色串画和持续空转。（*进行中：已在 WSL `linux-x64` HeadlessChrome/156 + Windows 11 原生 `cargo check/test --locked` 完成 V1–V5、V6 浏览器模式与 V7 自动化压测，见第 8 节；待 Windows WebView2 实机交互、macOS WKWebView 与 Ubuntu X11/Wayland CI 补验后勾选。*）
- [x] **F2 性能和异常恢复**。已完成 A2 生产构建 3 轮复测（无性能回退、静坐/静置 0 帧、Heap 稳定 `1.96 MiB`），并新增 [check-pack-stress-and-recovery.mjs](../scripts/check-pack-stress-and-recovery.mjs) 实测极限合法模型（每成员 128 图层 / 19,848 路径命令：编译 `9.5–12.4 ms`、48 帧绘制 p50 `4.9–5.4 ms` / p95 `8.0–8.3 ms`）与 50 次连续换包（`dispose` `52/52`、GC 后 Heap #10→#50 增量仅 `+0.163 MiB`、DOM `12`/监听器 `0` 恒定、切回内置 0 像素差异）；Rust 侧新增单测验证安装中断残留清理、极限合法 `.ybpack` 归档安装与当前激活包磁盘损坏重启回退（完整保留其余设置与健康包）。
- [x] **F3 作者和用户文档**。已提供可复制原始样包 [examples/character-packs/sprouts-starter/](../examples/character-packs/sprouts-starter/)（含 `LICENSE.txt`）、零新增依赖的离线校验与打包 CLI [ybpack.mjs](../scripts/ybpack.mjs)（`npm run ybpack:validate` / `npm run ybpack:pack`）、完整教程 [character-pack-guide.md](character-pack-guide.md)（用户导入/切换/升级/卸载、坐标系与遮挡图示、自定义手势/待机/随机/菜单/交班教程及错误码排查）并从 [README.md](../README.md) 与 [character-pack-format.md](character-pack-format.md) 互链；通过 [check-author-walkthrough.mjs](../scripts/check-author-walkthrough.mjs) 与 Rust `installs_starter_example_pack_with_license_and_completes_lifecycle` 完成全新目录复制 → 改名改轮廓 → 校验打包 → 负例拦截 → 浏览器渲染与存储全生命周期演练，且 `src/` 零引用 `examples/`。

### G · 可选动作扩展

- [x] **G1 高级形变**。已在 [schema.ts](../src/characters/vector/schema.ts)、[behavior.ts](../src/characters/behavior.ts)、[compiler.ts](../src/characters/vector/compiler.ts)、[runtime.ts](../src/characters/vector/runtime.ts) 与 Rust [validator.rs](../src-tauri/src/character_packs/validator.rs) 新增图层局部控制点 `deformers[]`（`<layerId>.deform.<id>.dx|dy`）和拓扑配对路径插值 `morphTargets`（`<layerId>.morph.<name>`，不配对报 `ERR_MORPH_TOPOLOGY_MISMATCH`）；未激活时零分配复用静态 `Path2D`，未注册成员零手势热区。经 [check-stage-g-extensions.mjs](../scripts/check-stage-g-extensions.mjs) 实测 8 方向拉扯（8 组互异轮廓）、插值与弹簧回弹（0 像素回位差）及 Rust 单测通过。
- [x] **G2 道具与专属动作**。已新增 `anchors.mouth` / `anchors.custom`、`props[]`（支持 `behindDesk`/`front`/`overlay` 遮挡桶与 `seat`/`mouth`/`leftHand`/`rightHand`/自定义锚点）、`prop.<id>.*` 与 `hand.<left|right>.x|y|blend` 数据驱动目标；经 [check-stage-g-extensions.mjs](../scripts/check-stage-g-extensions.mjs) 验证握杯喝茶（手部抬向嘴部、overlay 遮挡与提前打断立即隐藏归位）及零改通用调度分支新增第二项专属道具动作（戴眼镜）。
- [x] **G3 进退场与交班动画扩展**。已新增时间轴/交班可选预算字段 `durationMs`（≤10 s）、`maxFrames`（≤600 低功耗步进）、`holdIntervals`（驱动 `transitionHoldUntil` 停帧）与 `mirrorOnFlip`（反朝向镜像），并在 `handoffs[]` 支持 `partnerBehavior` 双向成对同框构图；Rust [desktop.rs](../src-tauri/src/desktop.rs) 同步按外置成员声明的 `exit` `durationMs` 动态计算退出等待超时（无退场仍立即退出）。经 [check-stage-g-extensions.mjs](../scripts/check-stage-g-extensions.mjs) 与 Rust 单测验证双向成对交班、镜像、停帧、低功耗量化、超限拒绝及全部 5 组 v1 样包完全向后兼容。

## 6. 验收矩阵与可复现命令

下表是计划测试集。每次任务记录执行过的用例编号和覆盖范围。内置画面改造采用同引擎、同尺寸、同输入前后对照，跨平台分别建立基线，避免把不同 WebView 的抗锯齿差异当作改造回归。

| 编号 | 输入或操作 | 通过条件 |
| --- | --- | --- |
| V1 基础画面 | 一二和布布，画布宽 337、600、672、1008，四种键盘布局，双朝向。静坐、边缘键、组合键、鼠标移动及左右键 | 参考帧与新帧 RGBA 一致，键帽、手掌、椅子、投影及前后遮挡正确。日常可先跑代表组合，阶段验收记完整覆盖数 |
| V2 动作与命中 | 入场、交班双向、退场、揉头、八向捏脸、揉脸、伸懒腰、摸鱼、手机、睡眠、茶、奶茶、泡面、鸡腿、口哨、补妆、抠鼻屎 | 对照进入、极值、循环、提前结束及回位帧，交班和退场另查所有姿态、边界前后 1 ms 和停帧时刻。命中区域与显示坐标同步 |
| V3 基础外置包 | 省略可选字段与空数组各测一次。打字、鼠标移动和点击、静坐、眨眼、休息提醒及深夜待机 | 四项基础行为正常，无角色互动热区、提示、菜单或可选动作定时器。提醒可点击、超时、再次触发，窗口可拖动 |
| V3a 局部注册 | 仅摸头、仅捏脸、仅菜单揉脸、组合注册和同包不同成员，尝试旧事件 | 实际可触发的集合与注册表一致。菜单揉脸不会自动触发手势。换人后没有遗留热区和旧菜单事件 |
| V3b 动画独立性 | 入场、当前方向交班、退场三项有无共 8 种组合，另测单向交班、跨包切换和隐藏时退出 | 仅播放对应事件的已注册动画。其余直接显示、切人或消失，无替代过渡、无多余等待、无闪现。重复退出只清理一次 |
| V3c 自定义互动 | 固定构建，加载 3.4 的揪耳朵示例，再把热区和变换改到尾巴。测试缩放、拖出、松手、失焦和换人 | 拖动途中数值与 3.4 一致，回弹后恢复。变体只响应新区域，动作改名不影响效果，宿主无具体动作或部位分支 |
| V3d 自定义待机与随机 | 分别注册零项、一项、多项。固定时钟和随机序列，覆盖等待阈值、循环、输入打断、概率、权重和冷却 | 待机与随机可单独启用，互不要求对方存在。只执行符合条件的动作，不会在冷却期重复触发或在切人后残留 |
| V4 安装边界 | 取消、损坏归档、重名、超限、非法路径、错误版本、无效坐标、写入失败、被移除的包 | 返回可理解的错误，旧选择仍能运行，未改动用户原始文件，合法边界值可加载 |
| V5 状态一致性 | 从旧配置升级、快速换包与换人、延迟事件、隐藏恢复、重启、缺包、卸载、菜单重建 | 画面、菜单与保存目标最终一致，未改变无关设置，无遗留手势或错误成员标题 |
| V6 平台 | Windows 小比例启动与文字缩放、macOS 隐藏恢复与菜单、Linux X11 与 Wayland 会话、浏览器演示 | 保持各平台既有输入支持范围，原生与自定义菜单行为一致，普通与低功耗模式都能唤醒 |
| V7 资源 | 建议同机同构建模式各跑 3 轮，静坐 60 秒、打字 30 秒、连续换包 50 次、隐藏恢复 10 次、静置 60 秒 | 记录进程树内存口径、峰值、稳定值、帧耗时 p50/p95、活动实例和计时器数量。返回内置后无旧包持有，后半段无持续累积。超出 A2 波动区间时附原因和复测 |

**失败留证**：保留参考 SHA、当前 SHA 或补丁标识、平台、WebView 版本、角色 ID、布局、朝向、时间点、预期与实际。画面失败输出原图、新图、差异图及首个差异坐标。大文件留在临时输出目录或 CI 工件中，本文记录可复现命令和持久链接。修复前不要用新输出覆盖参考。

### 已有命令

从仓库根目录运行。依赖未安装时按仓库说明准备。下面是 Bash 写法，各平台命令分别执行。

```bash
# 前端改动。临时目录避免覆盖本地 dist/frontend
git status --short --branch
git rev-parse HEAD
node scripts/check-cadence.mjs
node scripts/check-character-catalog.mjs
node scripts/check-character-actions.mjs
node scripts/check-character-pack-format.mjs
node scripts/check-character-behavior.mjs
node scripts/check-vector-pack-runtime.mjs
node scripts/check-activation-transactions.mjs
node scripts/check-desktop-ui.mjs
node scripts/check-pack-stress-and-recovery.mjs
node scripts/check-author-walkthrough.mjs
node scripts/check-stage-g-extensions.mjs
# 离线校验与打包外置角色包
node scripts/ybpack.mjs validate examples/character-packs/sprouts-starter
node scripts/ybpack.mjs pack examples/character-packs/sprouts-starter -o /tmp/sprouts.ybpack
out_dir=$(mktemp -d)
npm run build -- --outDir "$out_dir"
find "$out_dir" -iname '*.webp' -print
git diff --check

# A1 角色渲染、命中与停帧基线（需本机 Chromium/Chrome 或 Playwright Chromium，可用 --browser 指定）
# 全量对照预期输出：PASS character rendering (full): 604 frames (V1=256, V2=348), 274 hit areas (103572 probes), 154 timing checks, 0 RGBA/hit/timing diffs
node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full
# 通过 PackRuntime 适配层全量对照基线（验证 B2/B4）
node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --via-runtime
# 快速日常对照（444 帧，~6s）
node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode quick
# 基线自比 + 颜色/命中/停帧三类扰动检出与恢复验证
node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --self-test

# A2 / V7 浏览器模式资源与帧耗时基线（生产构建 + HeadlessChrome + Linux /proc VmRSS + CDP 指标）
node scripts/measure-resource-baseline.mjs --rounds 3 --profile a2
# 完整 V7 长时压测档（60s 静坐 / 30s 打字 / 10 次交班 / 10 次隐藏恢复 / 60s 静置）
node scripts/measure-resource-baseline.mjs --rounds 3 --profile v7
```

```bash
# Rust 改动。先按本机 Tauri 环境准备依赖
cargo test --locked --manifest-path src-tauri/Cargo.toml

# Linux X11 专项，与现有 Ubuntu CI 一致
xvfb-run -a cargo test --locked --manifest-path src-tauri/Cargo.toml receives_raw_keys_on_x11 -- --ignored

# macOS，有 Xcode 命令行工具。ref_dir 沿用 A1 建立的参考目录
bash scripts/check-rendering.sh "$ref_dir"
```

[check-rendering.sh](../scripts/check-rendering.sh) 依赖 Cocoa 和 WKWebView，默认用当前源码作为参考。它会在临时副本追加测试导出，主要检查键盘、缓存及部分停帧逻辑。重构时需维护这些导出。只跑此脚本不能证明全部角色动画无变化。[check-cadence.mjs](../scripts/check-cadence.mjs) 只验证节奏算法。A1、C1、D1 新增工具后，在此处补上真实命令、运行条件和预期输出。

## 7. AI 工作流转规则

1. **接手**。读看板、最近一条交接和目标任务，检查 HEAD、`git status`、相关差异及已有测试。看板若落后于代码，先核对并补记录。已有未跟踪文件不作为本任务产物。
2. **推进**。先复现目标场景或补一个失败用例，再做最小改动。绘制、格式、存储和 UI 尽量分开验证。发现既有缺陷时，保留改造前复现证据，区分本轮回归和原有问题。
3. **验收**。按任务跑对应矩阵。记录通过、失败、未执行及原因。构建通过只证明构建成功。测试未覆盖的动作或平台不标为完成。若某平台暂不可用，保留待验项并继续独立工作。
4. **交接**。同步更新第 1 节、任务勾选和第 8 节。在“下一步”写具体编号、入口、第一条操作及预期结果。有新设计决定时记录原因、受影响的旧包和迁移方式，防止后续会话沿用失效约定。
5. **恢复**。按阶段保留可单独验证的改动。B 出现像素回归时先切回原绘制入口对照。C 至 E 出现加载问题时保留内置路径与上次有效选择。不要通过清空用户配置或删除整个数据目录绕过故障。

### 交接模板

```md
### YYYY-MM-DD · 任务编号 · 已完成 / 进行中 / 待验证 / 受阻

- 基线与当前改动：分支、参考 SHA、当前 SHA 或未提交文件范围
- 已完成：可观察结果和关键文件 / 符号
- 验证：用例编号、命令、平台、覆盖数、实测结果和证据位置
- 未验证或失败：最小复现、原因、影响范围和恢复办法
- 设计变更：原因、兼容性影响、需同步的样包或测试
- 下一步：任务编号、先打开哪个入口、先做什么、做到什么算通过
```

## 8. 交接记录（最新在前）

### 2026-12-15 · 收敛修复与单提交整理（`feat/character-plugins`）

- 合并了评审修复并整理为基于 `main@aacfdcb` 的单一提交：
  - 存储目录隔离改为 `pack_.<pack_id>`（保留旧目录读取与共享目录卸载保护），放开并统一校验自定义命名模型 `characters/<name>.json`。
  - 启用事务收口为 `main` 唯一提交、Rust 锁内校验 `request_seq`、广播携带 `requestSeq` 防回声打断、`Quit` 与内置切人统一走事务管道。
  - 生产入口 [main.ts](../src/main.ts) 补齐外置包三态手势（点击/400 ms 长按/按 `modelScale` 换算拖动）、自动眨眼休眠、待机/随机/休息提醒、动态进退场时长与同包交班动画；修复 `tracks[].loop` 覆盖外层 `loop` 的问题；将 `finishMotion()` 中的 `activeVectorRuntime?.controller.isAnimating` 收进 `!isHidden()` 条件。
  - [ybpack.mjs](../scripts/ybpack.mjs) 改走 `esbuild` JS API（适配 Windows，零临时文件），[character-plugins.yml](../.github/workflows/character-plugins.yml) Windows `pwsh` 补齐 `$LASTEXITCODE` 检查，同步 [character-pack-guide.md](character-pack-guide.md) 命名模型说明。
- 复测结果：Windows 原生 `cargo check/test --locked` **31 passed; 0 failed; 2 ignored（0 warnings）**；WSL 全部 11 项前端脚本（含 `check-desktop-ui.mjs` 5 组套件）、`npm run ybpack:validate`、临时目录 `npm run build`（54 模块，0 `.webp`）与 A1 `--mode full --via-runtime`（604 帧 0 差异）全通过。
- 下一步：推送分支运行 GitHub Actions 三端 CI 并完成实机桌面体验核对后勾选 F1。

### 2026-12-15 · F1 跨平台 CI 接入、Windows 原生桌面构建与 macOS 导出核对

- 基线与当前改动：分支 `feat/character-plugins`，基于 `383817f`（参考基线 `main@aacfdcb`）。新增：`.github/workflows/character-plugins.yml`；修改：`scripts/check-desktop-ui.mjs`、`docs/character-plugin-plan.md`。
- 已完成：
  - 新增三端自动化回归工作流 [character-plugins.yml](../.github/workflows/character-plugins.yml)：
    - `verify-ubuntu`（`ubuntu-22.04`）：全量 11 项脚本 + `ybpack:validate` + 0 `.webp` 生产构建 + A1 `--mode full --via-runtime` + Rust `cargo check/test --locked` + `xvfb-run` X11 原始按键测试。
    - `verify-windows`（`windows-latest`）：Node 校验 + `npm run build` + Windows 原生 `cargo check/test --locked`。
    - `verify-macos`（`macos-latest`）：Node 校验 + `npm run build` + `bash scripts/check-rendering.sh`（WKWebView）+ macOS 原生 `cargo check/test --locked`。
  - 收紧 [check-desktop-ui.mjs](../scripts/check-desktop-ui.mjs) 窄窗测试宽度至 `tauri.conf.json` 精确 `minWidth: 340`（`340 × 760`），确认 0 横向溢出。
  - 验证 `scripts/check-rendering.sh` 的双版本测试导出打包流程（`reference.js` 649,372 B / `current.js` 666,916 B，0 告警），确认 B2–G3 重构未破坏 macOS WKWebView 验证入口。
  - 在 Windows 11 原生环境完成前端构建 + `cargo build --locked` 全量桌面二进制链接（`yierbubu.exe`，21,323,264 B，0 warnings，8.92 s）。
- 未验证或待补验：三端 GitHub Actions 首次实际运行记录及 Windows / macOS / Ubuntu 实机桌面窗口交互核对（待推送本分支后回填并勾选 F1）。
- **下一步**：提交本轮 CI 与 F1 准备改动 → 推送 `feat/character-plugins` 触发 GitHub Actions 三端 CI → 在 Windows / macOS / Ubuntu 实机跑一遍导入、切换、重启、卸载与菜单/文字缩放体验并勾选 F1。

### 2026-12-15 · G1、G2、G3 已完成（阶段 G 闭环） · 仅剩 F1 跨平台实机/CI 补验

- 基线与当前改动：分支 `feat/character-plugins`，基于 `b18421e`（参考基线 `main@aacfdcb`）。新增：`scripts/check-stage-g-extensions.mjs`；修改：`src/characters/{types,behavior}.ts`、`src/characters/vector/{schema,compiler,runtime}.ts`、`src/main.ts`、`src-tauri/src/character_packs/validator.rs`、`src-tauri/src/desktop.rs`、`docs/character-pack-format.md`、`docs/character-plugin-plan.md`。
- 已完成：
  - **G1**：在 TS 与 Rust 校验器同步落地 `layers[].deformers[]`（局部控制点绑定 + `maxOffset` 安全钳位）与 `layers[].shapes[].morphTargets`（严格命令序列拓扑配对，不匹配报 `ERR_MORPH_TOPOLOGY_MISMATCH`）；运行期未激活时零分配复用静态 `Path2D`，激活时支持 8 方向柔性拉扯与弹簧回弹，未注册成员不创建手势热区。
  - **G2**：落地 `anchors.mouth` / `anchors.custom`、`props[]`（`behindDesk`/`front`/`overlay` 遮挡层与 `seat`/`mouth`/`leftHand`/`rightHand`/自定义锚点）及 `prop.<id>.*` / `hand.<left|right>.x|y|blend` 目标；用握杯喝茶 + 戴眼镜双道具动作验证前后遮挡、嘴部锚点、提前打断清理，以及新增动作无需修改 `actions.ts`/`behavior.ts`/`main.ts` 调度分支。
  - **G3**：落地时间轴与交班可选预算 `durationMs`（≤10,000 ms）、`maxFrames`（≤600 低功耗步进）、`holdIntervals`（接入 `transitionHoldUntil`）、`mirrorOnFlip` 及 `handoffs[].partnerBehavior`（双人同框双向交班）；Rust 端 [desktop.rs](../src-tauri/src/desktop.rs) 新增 `exit_animation_timeout_ms` 按成员声明的退场时长动态计算退出等待上限，无退场成员仍瞬间退出；全部 5 组 v1 正样与 13 组反样保持 100% 兼容。
- 验证：
  - **Windows 11 原生 Rust**：`cargo check --locked`（0 warnings）+ `cargo test --locked` → **`30 passed; 0 failed; 2 ignored`（0 warnings，0.37 s）**，含新增 `validates_stage_g_deformers_morphs_props_and_paired_handoffs_and_enforces_budgets` 与 `exit_animation_timeout_ms` 覆盖。
  - **WSL `linux-x64`（Node `v24.18.1`，`HeadlessChrome/156.0.0.0`）**：
    - `node scripts/check-stage-g-extensions.mjs` → `PASS`（G1 8 向拉扯/插值/回弹/隔离、G2 双道具/手嘴/打断、G3 双向成对交班/镜像/停帧/低功耗帧预算、5 组 v1 向后兼容）。
    - 全量回归 11 项脚本 + 临时目录 `npm run build`（0 `.webp`）+ A1 `--mode full --via-runtime`（604 帧、274 命中、154 时序检查，0 差异）全通过。
- 未验证或待补验：同前，仅剩 F1 三端原生实机/CI 补验（Windows WebView2 实机文字缩放与托盘、macOS WKWebView `check-rendering.sh` 与菜单、Ubuntu X11/Wayland `xvfb-run` 与 GTK 原生菜单）。
- **下一步**：提交阶段 G 改动后，在对应桌面环境或 GitHub Actions CI 完成 F1 三端实机补验并勾选 F1，随后按 [发布指南](release-guide.md) 准备合并与发布。

### 2026-12-15 · F2、F3 已完成 · F1 本机自动化回归已过（待跨平台实机/CI 补验）

- 基线与当前改动：分支 `feat/character-plugins`，基于 `23715f4`（参考基线 `main@aacfdcb`）。新增：`examples/character-packs/sprouts-starter/{manifest.json,LICENSE.txt,characters/{a,b}.json}`、`scripts/ybpack.mjs`、`scripts/check-pack-stress-and-recovery.mjs`、`scripts/check-author-walkthrough.mjs`、`docs/character-pack-guide.md`；修改：`package.json`、`README.md`、`docs/character-pack-format.md`、`docs/character-plugin-plan.md`、`src-tauri/src/character_packs/{archive,store}.rs`、`src-tauri/src/desktop.rs`。
- 已完成：
  - **F2**：
    - 在 [store.rs](../src-tauri/src/character_packs/store.rs) 新增 `recovers_from_interrupted_install_and_handles_limit_sized_legal_pack`（验证中断安装遗留 `.tmp-*` 清理、极限合法 128 图层 / 19,848 命令 `.ybpack` 归档安装与卸载）；在 [desktop.rs](../src-tauri/src/desktop.rs) 新增 `falls_back_cleanly_when_active_pack_model_is_corrupted_on_disk_at_restart`（验证激活包 `characters/a.json` 盘上损坏 + 中断残留时重启回退到上次内置成员、完整保留 `opacity/scale/keyboardLayout/position/click_through/restReminder` 且不损及其他已安装包）；顺手清理了 `cargo check --locked` 下非测试目标的 2 条编译告警至全量 0 告警。
    - 新增 [check-pack-stress-and-recovery.mjs](../scripts/check-pack-stress-and-recovery.mjs)，实测极限合法模型（128 层 / 19,848 命令）与 50 次连续换包内存/句柄/像素一致性。
    - 在 `23715f4` 生产构建上完成 A2 3 轮复测（`/tmp/yierbubu-f2-a2-check.json`）。
  - **F3**：
    - 落地原始样包 [examples/character-packs/sprouts-starter/](../examples/character-packs/sprouts-starter/)（含 `LICENSE.txt`），确认 `src/` 零引用。
    - 落地零新增依赖 CLI [ybpack.mjs](../scripts/ybpack.mjs)（复用 [schema.ts](../src/characters/vector/schema.ts) 25 项错误码 + 严格受限 ZIP 读写校验 + 确定性打包，接入 `package.json` 的 `ybpack:validate` / `ybpack:pack`）。
    - 撰写 [character-pack-guide.md](character-pack-guide.md) 并从 [README.md](../README.md) 和 [character-pack-format.md](character-pack-format.md) 互链；通过 [check-author-walkthrough.mjs](../scripts/check-author-walkthrough.mjs) 与 Rust `installs_starter_example_pack_with_license_and_completes_lifecycle` 验证全新目录复制 → 改名改轮廓 → 校验打包 → 负例拦截 → 浏览器渲染与存储生命周期。
- 验证（F1 本机可执行矩阵 + F2 + F3）：
  - **Windows 11 原生 Rust**（`x86_64-pc-windows-msvc`，`cargo 1.98.1` / `rustc 1.98.1`）：
    - `cargo check --locked --manifest-path src-tauri/Cargo.toml` → `PASS`（0 warnings）
    - `cargo test --locked --manifest-path src-tauri/Cargo.toml` → **`29 passed; 0 failed; 2 ignored`（0 warnings，0.38 s）**
  - **WSL `linux-x64`（Node `v24.18.1`，`HeadlessChrome/156.0.0.0`，DPR=1）**：
    - V1 / V2：`check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --via-runtime` → `PASS`（604 帧、274 命中 / 103,572 探针、154 时序检查，0 差异，9,250 ms）。
    - V3–V3d / V4 / V5 / V6（浏览器模式）：`check-cadence`、`check-character-catalog`、`check-character-actions`、`check-character-pack-format`、`check-character-behavior`、`check-vector-pack-runtime`（8 套件，0 次熊绘制器调用）、`check-activation-transactions`、`check-desktop-ui`（4 套件）、`check-author-walkthrough`、`npm run ybpack:validate` 全部 `PASS`；临时目录 `npm run build` 54 模块、701 ms、0 `.webp`。
    - V7 / F2 极限压测：`check-pack-stress-and-recovery.mjs` → `PASS`：128 层 / 19,848 命令模型编译 `9.5–12.4 ms`、48 帧绘制 p50 `4.9–5.4 ms` / p95 `8.0–8.3 ms` / max `9.4–12.6 ms`；连续 50 次换包 `dispose` `52/52`、切换 p50 `3.2 ms` / p95 `11.4 ms`、GC 后 JSHeap #10→#50 为 `3.997 → 4.160 MiB`（`+0.163 MiB`）、DOM `12` / Listeners `0` 恒定、切回内置 0 像素差异。
    - V7 / F2 A2 3 轮生产复测（`/tmp/yierbubu-f2-a2-check.json`）：冷启动 Heap `1.38 MiB`（p50 `0.3–0.5 ms` / p95 `0.7–0.8 ms`）、静坐 `0` 帧、打字 `525–526` 帧（p50 `0.4–0.5 ms` / p95 `0.8–0.9 ms`）、双向交班 `439–441` 帧（p50 `0.3 ms` / p95 `0.8–0.9 ms`）、10 次隐藏恢复与 6 s 静置 `0` 帧（Heap 稳定 `1.96 MiB`、DOM `113`、Listeners `26`、Timers `1`）。
- 未验证或待补验（F1 保留未勾选的原因）：
  - **Windows 实机桌面 UI**：小比例启动、系统文字缩放下真实 WebView2 三级菜单与托盘交互。
  - **macOS**：`bash scripts/check-rendering.sh`（WKWebView）、隐藏恢复、原生菜单与输入监控。
  - **Ubuntu X11 / Wayland**：`xvfb-run -a cargo test --locked --manifest-path src-tauri/Cargo.toml receives_raw_keys_on_x11 -- --ignored`、原生 GTK 动态右键菜单与 Wayland 会话行为。
- **下一步**：在 Windows / macOS / Ubuntu（或 GitHub Actions CI）补跑上述三项原生桌面检查并回填 F1 证据；按 [发布指南](release-guide.md) 核对发布项；阶段 G（G1–G3）按需求单独排期。

### 2026-12-15 · E1、E2、E3 已完成（阶段 E 闭环） · F1 待开始

- 基线与当前改动：分支 `feat/character-plugins`，基于 `67e0cc1`（参考基线 `main@aacfdcb`）。新增：`src/characters/activation.ts`、`scripts/check-activation-transactions.mjs`、`scripts/check-desktop-ui.mjs`；修改：`src/desktopApi.ts`、`src/main.ts`、`settings.html`、`src/settings.css`、`src/settings.ts`、`pet-menu.html`、`src/petMenu.css`、`src/petMenu.ts`、`src-tauri/src/desktop.rs`、`src-tauri/src/main.rs`、`docs/character-plugin-plan.md`。
- 已完成：
  - **E1**：新增 `ActivationCoordinator`（[activation.ts](../src/characters/activation.ts)）串通主窗口离屏试绘 → `requestSeq` 序号校验 → `set_character_selection` 持久化与广播 → 释放旧实例；覆盖 A→B→A、先发后到乱序回包、写盘失败保旧并释放候选、隐藏窗口挂起并在恢复可见后试绘、卸载取消挂起目标、丢失广播快照对齐、退出优先；Rust 端 [desktop.rs](../src-tauri/src/desktop.rs) 新增 `request_character_selection`、`confirm_pet_exit` 与 `selection_has_exit_animation`，无退场动画时直接退出不显窗、不等待 2850 ms，有退场动画时竞速完成信号与 2850 ms 超时；[main.ts](../src/main.ts) 外置矢量手势与右键自定义动作全链路接通，且修改透明度/键盘布局等偏好时不再回切内置角色。
  - **E2**：[settings.html](../settings.html)、[settings.css](../src/settings.css)、[settings.ts](../src/settings.ts) 接入 `#character-packs-panel`，浏览器模式无 `__TAURI__` 自动隐藏导入面板；桌面模式支持本地导入、按 `(packId, memberId)` 精准区分同名成员、纯文本渲染（防 HTML/XSS 注入）、能力摘要标签、使用中卸载保护、快捷切回内置、`role="status"` 状态/回退/错误播报。实测期间 `check-desktop-ui.mjs` 在 360 px 窄视口捕获了长名导致 CSS Grid 横向溢出 577 px 的问题，已通过为 `section`、`.pack-card`、`.pack-card-title`、`.pack-card-meta` 补齐 `min-width: 0` 修复至 0 溢出。
  - **E3**：[desktop.rs](../src-tauri/src/desktop.rs) 将 `SwitchCharacter` 改为同包通用切搭档、新增带 `selectionVersion` 校验的 `InteractAction`、扩展 `PetMenuState`（`theme`/`switchLabel`/`menuActions`）并将 Linux 原生右键菜单改为 `Mutex<Option<ContextMenu>>` 动态重建（零动作省略空子菜单、编码 `act:<version>:<actionId>` 防旧包事件）；[pet-menu.html](../pet-menu.html)、[petMenu.css](../src/petMenu.css)、[petMenu.ts](../src/petMenu.ts) 适配 `data-theme="warm"|"cool"`、零动作隐藏 `#interact-trigger` 并收缩布局宽度、自定义动作渲染与 150% 字体缩放无裁切。
- 验证：
  - **Windows 原生 Rust 锁定测试**（`cargo 1.98.1` / `rustc 1.98.1`）：`cargo test --locked --manifest-path src-tauri/Cargo.toml` → **`26 passed; 0 failed; 2 ignored`（0 warnings）**（含新增 `checks_exit_animation_presence_and_dynamic_menu_action_ids`）。
  - **前端全量与 UI 实测**（WSL `linux-x64`，Node `v24.18.1`，`HeadlessChrome/156.0.0.0`）：
    - `node scripts/check-activation-transactions.mjs` → `PASS`
    - `node scripts/check-desktop-ui.mjs` → `PASS`（4 组真实 Vite 产物浏览器测试：浏览器预览、浏览器设置隐藏导入区、桌面设置窄窗/长名/重名/防注入/焦点/偏好不回切/切回卸载、桌面菜单三档动态重建与 150% 缩放）
    - `node scripts/check-character-pack-format.mjs`、`check-character-behavior.mjs`、`check-vector-pack-runtime.mjs`、`check-character-catalog.mjs`、`check-character-actions.mjs`、`check-cadence.mjs` → 全部 `PASS`
    - 临时目录 `npm run build` → `PASS`（54 模块，0 `.webp`）
    - `node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --via-runtime` → `PASS`（604 帧、274 命中 / 103,572 探针、154 时序检查，0 差异，9,368 ms）
- 未验证或受限：Windows WebView2 实机启动/文字缩放、macOS WKWebView 隐藏恢复与菜单、Linux X11/Wayland 原生 GTK 菜单留待 F1 在对应平台或 CI 补验。
- **下一步 F1 / F2 / F3**：先完成 F2 性能与异常恢复压测（在 A2 基础上加入极限合法 128 层/近 20,000 命令模型、连续 50 次换包、安装中断与当前包损坏重启回退测试）及 F1 可执行项回归记录，再推进 F3 离线打包校验脚本、示例目录与作者/用户文档并做全新目录端到端演练。

### 2026-12-15 · D1、D2、D3 已完成（阶段 D 闭环） · E1 待开始

- 基线与当前改动：分支 `feat/character-plugins`，基于 `3b4181c`（参考基线 `main@aacfdcb`）。新增：`src-tauri/src/character_packs/{mod,validator,archive,store,picker}.rs`；修改：`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/src/main.rs`、`src-tauri/src/desktop.rs`、`src/desktopApi.ts`、`docs/character-plugin-plan.md`。
- 已完成：
  - **D1**：实现 Rust 端受限 ZIP 读取器（4 MiB 归档 / 16 MiB 解压 / 64 KiB 清单 / 仅白名单条目 / 拦截穿越、绝对路径、符号链接、嵌套归档、大小写冲突）和完整模型/动作/预算校验器，与前端 [schema.ts](../src/characters/vector/schema.ts) 共享同一套 25 项稳定错误码与精确字段路径，直接消费 `tests/fixtures/character-packs/` 全部 5 正 13 反用例。
  - **D2**：实现应用数据目录 `character-packs/` 隔离托管存储（原子写盘、启动清理残留 `.tmp-*`、列表仅读 `index.json` 摘要、按 ID 重校验加载、拒绝重复 ID 覆盖、拒绝卸载内置或使用中的包、不改动用户原文件），补齐三端原生文件选择器，并在 [main.rs](../src-tauri/src/main.rs) 注册带窗口白名单鉴权的 Tauri 命令。
  - **D3**：`SavedSettings` 增加容错 `characterSelection`（`RawSelectionField`），异常值不破坏其余偏好与窗口位置；保留 `preferences.character` 兜底（绝不将外置 ID 写入旧枚举）；启动自动校验缺包/损坏包并仅修复选择字段、记录具体 `selectionFallbackReason`；`PetSettings` 与 [desktopApi.ts](../src/desktopApi.ts) camelCase 字段完全对齐。
- 验证：
  - **Windows 原生 Rust 锁定测试**（`cargo 1.98.1` / `rustc 1.98.1`，`CARGO_TARGET_DIR=D:\temp\yierbubu-cargo-target`）：`cargo test --locked --manifest-path src-tauri/Cargo.toml` → **`25 passed; 0 failed; 2 ignored`（0 warnings）**，包含全部 D1（5 正 13 反校验 + 8 类 ZIP 安全边界）、D2（安装/去重/卸载/残留清理/盘上篡改检测）、D3（旧配置升级/坏字段保底/外置往返/缺包回退）新增单测与全部既有单测。
  - **前端回归**（WSL `linux-x64`，Node `v24.18.1`）：`check-character-pack-format.mjs`、`check-character-behavior.mjs`、`check-character-catalog.mjs`、`check-character-actions.mjs`、`check-cadence.mjs` 及临时目录 `npm run build`（49 模块，0 `.webp`）全部通过。
- 未验证或受限：Linux/macOS 原生文件选择器路径及 Linux X11 CI 待在对应平台验证；Windows 任务计划程序 2 项既有 `#[ignore]` 测试保持忽略状态。
- **下一步 E1**：在 [main.ts](../src/main.ts) 与 [desktop.rs](../src-tauri/src/desktop.rs) 串起启用事务（订阅 `pet-character-selection` 与请求序号去重、主窗口 `load_character_pack` 编译试绘失败保旧、隐藏窗口挂起待启用目标、恢复可见后试绘提交，以及无退场动画时跳过 Rust 端显窗与 2850 ms 固定延时），随后推进 E2（设置页导入/管理/浏览器降级）与 E3（双端动态菜单与输入）。

### 2026-12-15 · C1、C2、C3 已完成（阶段 C 闭环） · D1 待开始

- 基线与当前改动：分支 `feat/character-plugins`，基于 `7b0ada8`（参考基线 `main@aacfdcb`）。新增：`docs/character-pack-format.md`、`src/characters/behavior.ts`、`src/characters/vector/{schema,compiler,runtime}.ts`、`tests/fixtures/character-packs/`（5 组正样 + 13 组反样与 `invalid/expected.json`）、`scripts/check-character-pack-format.mjs`、`scripts/check-character-behavior.mjs`、`scripts/check-vector-pack-runtime.mjs`。
- 已完成：
  - **C1**：定稿 v1 规范文档与前端校验器（25 项稳定错误码、路径白名单 `M/L/Q/C/Z`、颜色/图层/热区/关键帧顺序及资源预算限制），沉淀可供 Rust D1 直接复用的 5 正 13 反测试样本。
  - **C2**：实现纯数据驱动 `BehaviorController`（零动作名/部位名分支）与 `createVectorPackRuntime`（一次编译 `Path2D`，共用键鼠 `DeviceTheme`，坐姿统一映射到 `(300, 318)`，前臂按 `maxReach` 受限伸展不断臂，热区仅按注册输出并跟随图层变换）。
  - **C3**：在同一编译产物上完成“内置 → 小叶 → 小芽 → 内置”及 V3/V3a/V3b/V3c/V3d 浏览器端全量 E2E，验证不改动任何 TS/Rust 代码仅替换 JSON（`sprouts-full` → `sprouts-variant`）即可改变剪影、迁移热区并执行新动作；断言外置期间 0 次熊绘制器调用，切回内置后像素一致且 A1 全量仍 0 差异。
- 验证（WSL `linux-x64`，Node `v24.18.1`，`HeadlessChrome/156.0.0.0`，DPR=1）：
  - `node scripts/check-character-pack-format.mjs` → `PASS`（5 正样、13 反样精确匹配错误码与字段路径，生产 `src/` 0 测试资产引用）。
  - `node scripts/check-character-behavior.mjs` → `PASS`（3.4 揪耳朵 `scaleY=1.175` / `rotationDeg=9°`、端点钳位、spring 回弹、循环/单次关键帧、手势抢占与打断清理）。
  - `node scripts/check-vector-pack-runtime.mjs` → `PASS`（8 组浏览器 E2E 套件全通过，外置期间 0 次熊绘制器调用）。
  - `node scripts/check-character-catalog.mjs`、`check-character-actions.mjs`、`check-cadence.mjs` → `PASS`。
  - 临时目录 `npm run build` → `PASS`（49 模块，0 个 `.webp`）。
  - `node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --via-runtime` → `PASS`（604 帧、274 命中、154 时序检查，0 差异，8,876 ms）。
- 未验证或受限：D 阶段 Rust/ZIP 读取校验与原生桌面集成尚未开始；本机 WSL 缺 `webkit2gtk-4.1` 需在进入 D1 时核实纯 Rust 校验模块如何执行单元测试（例如拆独立验证 crate 或补系统依赖）。
- **下一步 D1**：检查 `src-tauri/Cargo.toml` 与本机 `cargo` 可用性，设计 `src-tauri/src/character_packs/`（受限 ZIP 白名单读取、清单/模型/动作/资源预算校验，复用 `tests/fixtures/character-packs/` 正反样包及 `invalid/expected.json` 对齐稳定错误码）。

### 2026-12-15 · B2、B3、B4 已完成（阶段 B 闭环） · C1 待开始

- 基线与当前改动：分支 `feat/character-plugins`，基于 `eec38a0`（参考基线 `main@aacfdcb`）。新增：`src/characters/deviceTheme.ts`、`src/characters/runtime.ts`、`src/characters/actions.ts`、`src/characters/builtin/actions.ts`、`src/characters/builtin/runtime.ts`、`scripts/check-character-actions.mjs`；修改：`src/characters/types.ts`、`src/keyboard.ts`、`src/keyProjection.ts`、`src/main.ts`、`scripts/check-character-rendering.mjs`、`docs/character-plugin-plan.md`。
- 已完成：
  - **B2**：抽离 `DeviceTheme`（`warm` / `cool`），`keyboard.ts` 缓存键与调色板、`keyProjection.ts` 投影光柱、`mouse.ts` 点击特效均改为消费设备主题；`CharacterRuntimeHost` + `createBuiltinPackRuntime()` 接管 `main.ts` 的全部 `drawFrame` 分支、`HitRegion[]` 命中、过渡停帧和图层释放。A1 新增 `--via-runtime` 模式直接驱动 `PackRuntime` 与 `aacfdcb` 原函数逐帧对照（开发期间立刻捕获并修复了一处 `facing` 写死 `'left'` 的缺陷）。
  - **B3**：建立 `ActionRegistry`（空集起步、无固定槽位，按成员与触发方式索引手势/菜单/待机/随机/提醒/入场/退场与有向交班），新增 DOM 无关的 `src/characters/builtin/actions.ts` 显式注册一二和布布的所有既有动作与权重；`main.ts` 移除对角色名的短待机/菜单分支判断，并在零注册时跳过空闲定时器、过渡状态和退出等待。
  - **B4 解耦审计**：通用模块 `src/characters/{catalog,runtime,actions}.ts`、`keyboard.ts`、`keyProjection.ts`、`mouse.ts` 均 **0 处**角色名或 `isBubu` 引用。允许保留位置：
    - 内置绘制器与动作数据：`bearScene.ts`、`chairLimbs.ts`、`characterSwitch.ts`、`cheekPinch.ts`、`cheekRub.ts`、`drumstick.ts`、`entrance.ts`、`exit.ts`、`exitPoses.ts`、`fishing.ts`、`idleActions.ts`、`makeup.ts`、`noodle.ts`、`stretch.ts`、`stretchMotion.ts`、`switchPoses.ts`、`src/characters/builtin/{catalog,runtime}.ts`。
    - 兼容/迁移类型别名：`src/characters/types.ts`（`LegacyCharacterName`）、`src/characters/deviceTheme.ts`（旧值 `'布布'` 映射）。
    - 产品文案与待 E 阶段改造的预览/桌面 UI：`src/main.ts`（仅剩 2 处：启动缺 Canvas 报错文案与预览页单选读取 `syncCharacter()`）、`src/petMenu.ts`、`src/petMenu.css`、`src/settings.ts`。
- 验证（WSL `linux-x64`，Node `v24.18.1`，`HeadlessChrome/156.0.0.0`，DPR=1）：
  - `node scripts/check-character-actions.mjs` → `PASS`（覆盖 V3a/V3b/V3d、空/局部/混合注册、8 种进退场与交班组合、单向交班、独立待机与随机模拟时钟/冷却、迟到事件版本拦截、重载同包 `cacheKey` 失效与 `dispose()` 计数）。
  - `node scripts/check-character-catalog.mjs` 与 `node scripts/check-cadence.mjs` → `PASS`。
  - 临时目录 `npm run build` → `PASS`（49 模块，0 个 `.webp`）。
  - **B 阶段门禁 A1**：`node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --via-runtime` → `PASS`（604 帧、274 命中 / 103,572 探针、154 时序检查，0 差异，9,079 ms）。
  - **B 阶段门禁 A2（3 轮复测，`/tmp/yierbubu-b4-a2-check.json`）**：冷启动 Heap `1.36 MiB`（p50 `0.4–0.5 ms` / p95 `0.8 ms`）、静坐 `0` 帧、打字 p50 `0.4 ms` / p95 `0.8–0.9 ms`、交班 `439–441` 帧（p50 `0.3 ms` / p95 `0.8–0.9 ms`）、隐藏恢复与静置 `0` 帧（Heap 稳定 `1.95 MiB`，DOM `113`，Listeners `26`，Timers `1`）。帧耗时与空闲行为与 A2 基线一致，Heap 仅增 ~0.07–0.10 MiB（动作注册表静态元数据），无持续增长。
- 未验证或受限：同前，原生桌面平台测试（Linux WebKitGTK/X11、Windows WebView2、macOS WKWebView）待对应平台执行。
- **下一步 C1**：新建 `docs/character-pack-format.md` 与 `tests/fixtures/character-packs/`（含 JSON 校验器/模式与测试脚本 `scripts/check-character-pack-format.mjs`），准备原创“芽芽搭档”、零注册包、按成员局部注册包、3.4 揪耳朵/晃尾巴/抖耳朵原创行为包及其仅改动作 ID/热区/目标图层/参数的变体，以及各类非法样本与预期错误字段。

### 2026-12-15 · A1、A2、B1 已完成 · B2 待开始

- 基线与当前改动：从 `main@aacfdcb` 迁出新分支 `feat/character-plugins`（原 `928c139` 之后 `main` 合并了 PR #43 动画优化及修复，已将参考基线更新为 `aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b`）。新增未提交文件：`scripts/check-character-rendering.mjs`、`scripts/measure-resource-baseline.mjs`、`scripts/check-character-catalog.mjs`、`src/characters/types.ts`、`src/characters/catalog.ts`、`src/characters/builtin/catalog.ts`。原有未跟踪演示视频 `docs/demos/*.mp4` 保持原状未改动。
- 已完成：
  - **A1**：[check-character-rendering.mjs](../scripts/check-character-rendering.mjs) 使用纯 Node 24（内置 `WebSocket` + `fetch`）+ 本地 `esbuild` + HeadlessChrome CDP 驱动双版本 Canvas 2D 回放，无需新增 npm 依赖。覆盖 V1 全部 256 帧（337/600/672/1008 × 双角色 × 四布局 × 双朝向 × 静坐/边缘键/组合键/鼠标移动点击）和 V2 全部 348 帧（入场、双向交班及停帧区间/边界 ±1 ms、退场 #3–#23 姿态及停帧边界、揉头、八向捏脸、揉脸与休息提醒、伸懒腰、摸鱼、手机/睡眠/茶/奶茶/泡面/鸡腿/口哨/补妆/抠鼻屎的进入/循环/退出、672 缩放抽检），并对 274 组 `HeadHitArea` 执行 378 点网格命中校验与屏幕像素坐标同步校验。失败时导出 `reference.png`、`current.png`、`diff.png` 及 `failure.json`。
  - **A2**：[measure-resource-baseline.mjs](../scripts/measure-resource-baseline.mjs) 在隔离临时目录构建生产 Vite 产物并运行 3 轮 HeadlessChrome 采样，记录 Linux 进程树 `VmRSS`、GC 后 CDP `JSHeapUsedSize` / `Nodes` / `JSEventListeners`、活跃定时器数和 RAF 回调耗时。
  - **B1**：新增纯类型 [types.ts](../src/characters/types.ts)（esbuild 打包零运行时字节，不引用绘图模块）、ID/目录/搭档查询 [catalog.ts](../src/characters/catalog.ts) 和内置目录/旧值映射/回退解析 [builtin/catalog.ts](../src/characters/builtin/catalog.ts)，配套单测 [check-character-catalog.mjs](../scripts/check-character-catalog.mjs)。
- 验证（openSUSE Tumbleweed / WSL `linux-x64`，Node `v24.18.1`，`HeadlessChrome/156.0.0.0`，DPR=1）：
  - **A1 全量自比与三类扰动（V1、V2）**：`node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full --self-test` → `PASS`：604 帧（V1=256、V2=348）、274 组命中（103,572 探针）、154 项时序检查均 0 差异（9,578 ms）；颜色扰动报 `pixel_mismatch`（`v1-sit`, 337×281, 一二）并写出差异 PNG；命中区域扰动报 `hit_mismatch`（`v1-sit`, 337×281, 一二）；交班停帧扰动报 `timing_mismatch`（`switch-hold-deadline`, `t=1655`）；撤销后恢复 0 差异。
  - **A2 资源基线（3 轮，浏览器预览生产构建，`/tmp/yierbubu-a2-baseline.json`）**：
    - 冷启动（含 3000 ms 入场）：进程树 RSS 1386.52–1392.64 MiB（均值 1389.87），JS Heap 1.29 MiB，DOM 113，Listeners 26，Timers 1，帧数 179–181，帧耗时 p50 0.4–0.5 ms / p95 0.7–0.8 ms / max 5.4–6.0 ms。
    - 静坐（6 s）：RSS 1383.14–1387.95 MiB，JS Heap 1.28 MiB，**帧数 0**（无空转），Timers 1，DOM 113，Listeners 26。
    - 连续打字（8 s，14 键 + 组合键固定序列）：RSS 1388.43–1395.38 MiB，JS Heap 1.71–1.75 MiB，帧数 525，p50 0.4 ms / p95 0.8–0.9 ms / max 2.3–2.8 ms，Timers 2。
    - 双向交班（一二 → 布布 → 一二）：RSS 1388.92–1397.75 MiB，JS Heap 1.76–1.79 MiB，帧数 439–442（停帧机制省去约 130 帧），p50 0.3 ms / p95 0.8–1.0 ms / max 4.9–6.6 ms，Timers 1。
    - 隐藏恢复（10 轮 `visibilitychange`）：RSS 1101.49–1109.38 MiB，JS Heap 1.84–1.86 MiB，帧数 0，DOM 113，Listeners 26，Timers 1。
    - 静置回落（6 s）：RSS 1101.49–1109.38 MiB，JS Heap 1.84–1.86 MiB，帧数 0，DOM 113，Listeners 26，Timers 1（无内存/节点/监听器持续累积）。
  - **B1 与回归**：`node scripts/check-character-catalog.mjs` → `PASS`；`node scripts/check-cadence.mjs` → `PASS`；临时目录 `npm run build` 通过（42 模块，0 个 `.webp`）；`node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode quick` → `PASS`（444 帧、218 命中、154 时序检查，0 差异）；`git diff --check` 无告警。
- 未验证或受限：原生 Linux WebKitGTK / X11 测试（本机缺 `webkit2gtk-4.1`）、macOS WKWebView (`scripts/check-rendering.sh`) 与 Windows WebView2 原生桌面进程内存口径暂未在对应平台运行，留待 F1/F2 补齐。
- 设计变更：A1 采样中发现对同一源码传不同 `cleanFrame`（`false` vs `true`）会在 Chromium Skia 离屏缓存与矢量直绘边界产生亚像素差；因此 A1 固定双端均传入与生产 [main.ts](../src/main.ts) 一致的 `cleanFrame = true`。另将 B1 的包/成员 ID 校验规则收敛为短小写 ASCII（`packId` 禁止 `..` 与路径分隔符，`memberId` 限 `[a-z0-9_-]`），供后续 C1/D1 复用。
- **下一步 B2**：打开 [main.ts](../src/main.ts) 的 `drawFrame` 与 [bearScene.ts](../src/bearScene.ts)、[keyboard.ts](../src/keyboard.ts)、[keyProjection.ts](../src/keyProjection.ts)、[mouse.ts](../src/mouse.ts)。先抽出设备主题（替换键盘/投影/点击特效中对 `'一二' | '布布'` 的直接判断）并建立 `src/characters/builtin/runtime.ts` 与 `src/characters/runtime.ts`，按“静坐和打字 → 鼠标与桌椅 → 手势 → 待机和道具 → 入场/交班/退场”逐段替换 `drawFrame` 分支。每改一段即运行 `node scripts/check-character-rendering.mjs --ref aacfdcbb6a1801f0bf1b1790a112e5c480f4cd0b --mode full` 验证 604 帧 0 差异。

### 2026-12-14 · 设计修订 · 作者定义行为

- 明确互动、待机和随机动作均可任意命名和组合。新增第 3.4 节及 V3c、V3d，把作者自定义的揪耳朵、晃尾巴和抖耳朵作为 C 阶段验收样例。样例数值与字段是草案。
- 本轮只更新方案。下一步仍为 A1，B3 实现通用触发调度，C2、C3 负责实现在同一程序上仅修改包数据即可改变行为。

### 2026-12-14 · 设计修订 · 动作按需注册

- 维护者确认仅打字、鼠标、静坐、眨眼必需。其余动作独立注册，允许零注册。无换人、入场或退场动画时直接完成。已同步第 3.3 节、任务单和 V3 系列用例。
- 本次只修订计划。下一步仍为 A1，先记录内置角色现有行为。B3 再验证按需注册与空注册，E1 同步验证 Rust 退出路径。

### 2026-12-14 · A0 已完成 · A1 待开始

- 调研基线为 `main@928c139`。已检查 [Issue #19](https://github.com/RedIce007/YIERBUBU/issues/19)、内存优化计划、绘制入口、设置读写、菜单分支和现有验证脚本。本轮只增加本文，未改运行时代码。
- [`5ce85a1`](https://github.com/RedIce007/YIERBUBU/commit/5ce85a12c4a2b57e0992d1b8eb629c9d60540514) 已移除最后两张运行时图集。`v0.2.0` 标签仍含交班和退场 WebP，请使用上方纯 Canvas 基线做对照。
- openSUSE Tumbleweed / WSL，Node v24.18.1、npm 11.16.0。`node scripts/check-cadence.mjs` 通过。`npm run build -- --outDir "$out_dir"` 在全新临时目录通过，Vite 处理 42 个模块，输出 WebP 文件 0 个。原有未跟踪演示视频保持原状。
- 未运行 Rust、X11、macOS WKWebView、整套角色像素及内存测试。本机 `pkg-config --exists webkit2gtk-4.1` 返回 1。外置模型、包管理和桌面切换均未实现。
- **下一步 A1**。从 [check-rendering.sh](../scripts/check-rendering.sh) 的双版本打包和 [render-pixels.js](../scripts/render-pixels.js) 的逐像素比较开始。先导出本节指定基线的 `src/`，在同一浏览器完成两只熊静坐自比和一次可检出的测试扰动，再扩展到 V1、V2。此阶段不改角色业务逻辑。
