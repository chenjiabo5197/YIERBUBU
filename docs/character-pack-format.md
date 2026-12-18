# YIERBUBU 外置角色包格式规范（v1）

> 状态：v1 规范（前端校验见 [schema.ts](../src/characters/vector/schema.ts)，Rust 端校验见 [validator.rs](../src-tauri/src/character_packs/validator.rs)，用户与作者实操教程见 [外置角色包用户与作者指南](character-pack-guide.md)，可复制样包见 [examples/character-packs/sprouts-starter/](../examples/character-packs/sprouts-starter/)，离线校验与打包命令为 `node scripts/ybpack.mjs`）。

## 1. 容器与目录结构

`.ybpack` 为标准 ZIP 归档，本地离线读取，**不包含也不执行任何 JS、WASM、CSS、HTML 或动态库**。

根目录仅允许白名单条目：

```text
<pack>.ybpack
├── manifest.json         # 必需，包清单与成员动作/交班声明
├── characters/
│   ├── a.json            # 第一位成员的矢量模型，文件名可自定
│   └── b.json            # 第二位成员的矢量模型，文件名可自定
└── LICENSE.txt           # 可选，纯文本许可证
```

- 拒绝绝对路径、父目录穿越（`..`）、符号链接、嵌套压缩包、重复条目与未声明文件。
- 仅支持一对（2 名）成员。每位成员**仅需支持打字、鼠标反馈、静坐与眨眼**；所有可选动作、热区与交班均可省略（等价于空数组）。

## 2. 资源上限（初始试验预算）

| 限制项 | 上限 | 对应错误码 |
| --- | --- | --- |
| 压缩包体积 | 4 MiB | `ERR_LIMIT_EXCEEDED` |
| 解压总字节 | 16 MiB | `ERR_LIMIT_EXCEEDED` |
| `manifest.json` 体积 | 64 KiB | `ERR_LIMIT_EXCEEDED` |
| JSON 嵌套深度 | 16 层 | `ERR_MAX_DEPTH_EXCEEDED` |
| 每成员图层数 | 128 | `ERR_LIMIT_EXCEEDED` |
| 每图层形状数 | 128 | `ERR_LIMIT_EXCEEDED` |
| 每成员路径命令总数 | 20,000 | `ERR_LIMIT_EXCEEDED` |
| 每成员热区 / 动作数 | 32 / 64 | `ERR_LIMIT_EXCEEDED` |
| 每动作绑定 / 轨道 / 关键帧 | 32 / 32 / 256 | `ERR_LIMIT_EXCEEDED` |
| 坐标绝对值上限 | 10,000 | `ERR_OUT_OF_RANGE` |

## 3. `manifest.json` 字段说明

```json
{
  "apiVersion": 1,
  "id": "example.sprouts",
  "name": "芽芽搭档",
  "version": "1.0.0",
  "author": "YIERBUBU Examples",
  "members": [
    {
      "id": "leaf",
      "name": "小叶",
      "model": "characters/a.json",
      "actions": []
    },
    {
      "id": "bud",
      "name": "小芽",
      "model": "characters/b.json"
    }
  ],
  "handoffs": []
}
```

- `apiVersion`：必须为整数 `1`。
- `id`：短小写 ASCII（`^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$`，禁止 `..` 与路径分隔符），**禁止以 `builtin.` 开头**（保留给内置包）。
- `members`：长度为 2 的数组。每个成员包含：
  - `id`：短小写 ASCII（`^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$`），包内唯一。
  - `name`：非空纯文本显示名（允许重名，不作为业务分支依据）。
  - `model`：相对路径，必须匹配 `characters/<name>.json`。文件名主体只允许小写 ASCII 字母、数字、下划线和连字符。归档内每个模型文件都需要在成员中声明。
  - `actions`（可选，省略等价 `[]`）：动作注册列表，见第 5 节。
- `handoffs`（可选，省略等价 `[]`）：有向交班列表 `{ from, to, behavior }`。未声明方向时直接换人，不等待、不补过渡。

## 4. 矢量模型 `characters/a.json`、`characters/b.json`

模型定义在作者自定义本地坐标系内，由宿主按 `viewBox`、`seat` 与 `scale` 统一映射到标准 `600 × 500` 桌宠场景，保证在 87/98/104/108 键布局与正反朝向下坐姿锚点不漂移。

| 字段 | 类型与约束 | 说明 |
| --- | --- | --- |
| `viewBox` | `[minX, minY, width, height]` | 本地包围盒，`width > 0`、`height > 0` |
| `seat` | `{ x, y }` | 本地坐标系下的坐姿锚点，映射到桌后固定坐姿基点 `(300, 318)` |
| `scale` | `number ∈ (0, 20]` | 本地单位到场景像素的统一缩放 |
| `deviceTheme` | `'warm' \| 'cool'`（可选） | 可选键鼠配色主题，省略时第 1 成员默认 `warm`，第 2 成员默认 `cool` |
| `palette` | `Record<string, HexColor>` | 颜色表，仅接受 `#RGB` / `#RRGGBB` / `#RRGGBBAA` |
| `layers` | `VectorLayer[]` | 绘制图层。每层含唯一 `id`、层级 `z`（`behindDesk` / `front` / `overlay`）、可选变换原点 `pivot: [x, y]` 与 `shapes[]` |
| `anchors` | `{ leftShoulder, rightShoulder, leftEye, rightEye, leftPalmOrigin, rightPalmOrigin }` | 左右肩、双眼与掌心锚点（本地坐标） |
| `arms` | `{ width, maxReach, fill, stroke?, strokeWidth?, pawRadius?, leftPawShapes?, rightPawShapes? }` | 前臂由引擎沿肩部到键鼠目标实时生成，超出 `maxReach` 时受限伸展不脱节；手掌使用 `leftPawShapes`/`rightPawShapes` 或默认圆掌 |
| `eyes` | `{ radiusX, radiusY, color, highlightColor?, gazeRange?, blinkIntervalMs?, blinkDurationMs? }`（可选） | 眼睛形状、注视微动与自动眨眼节奏 |
| `hitAreas` | `{ id, layerId?, commands }[]`（可选） | 仅为已注册手势区域提供命中路径。若指定 `layerId`，热区随对应图层实时变换 |

### 路径命令数组（v1 白名单）

每条路径必须以 `["M", x, y]` 开头，且至少包含一条绘制段（`L`/`Q`/`C`）。首版仅支持绝对坐标命令：

- `["M", x, y]`
- `["L", x, y]`
- `["Q", cx, cy, x, y]`
- `["C", c1x, c1y, c2x, c2y, x, y]`
- `["Z"]`

## 5. 动作与数据驱动行为

所有动作 ID、热区 ID、图层 ID 均由作者自由命名，宿主不按名字分支。

在动作对象上设置 `"interruptible": false`（与 `triggers`、`behavior` 同级），可以让点播或随机触发的动作完整播完。省略或设为 `true` 时沿用原有的打断规则。

播放期间，键鼠操作不会打断动作，新的点播只保留最后一次。同包交班优先于排队的点播。退出应用或切换角色包仍会立即生效。外部角色包只有时长不超过 10 秒的非循环时间轴支持此设置，任一轨道循环时仍可打断。

### 触发器 `triggers[]`

- **指针手势**：`{ "type": "pointer", "area": "<hitAreaId>", "gesture": "click" | "hold" | "drag" }`（`area` 必须在模型 `hitAreas` 中存在）。同一热区注册多种手势时，按住 400 毫秒触发长按，此前移动至少 4 个 CSS 像素触发拖动，短按后松开触发点击。
- **右键菜单**：`{ "type": "menu", "label"?: "显示名" }`
- **待机**：`{ "type": "idle", "afterMs": 60000, "priority"?: 1, "loop"?: true }`
- **随机**：`{ "type": "random", "intervalMs": 15000, "chance": 0.2, "weight"?: 1, "cooldownMs"?: 45000 }`
- **休息提醒**：`{ "type": "restReminder", "phase": "start" | "acknowledge" }`
- **进/退场**：`{ "type": "entrance" }` / `{ "type": "exit" }`

### 行为 `behavior`

目标格式统一为 `"<layerId>.<property>"`，`layerId` 必须存在于模型 `layers`，`property` 支持：
`x`、`y`、`rotationDeg`、`scaleX`、`scaleY`、`opacity`。

1. **指针驱动**（仅配 `pointer` 触发器）：
   ```json
   {
     "bindings": [
       { "input": "drag.dy", "range": [-40, 0], "target": "ear.scaleY", "values": [1.35, 1] },
       { "input": "drag.dx", "range": [-30, 30], "target": "ear.rotationDeg", "values": [-18, 18] }
     ],
     "release": { "durationMs": 240, "easing": "spring" }
   }
   ```
   - `input` 支持 `drag.dx`、`drag.dy`、`drag.distance`（单位为模型本地坐标）。范围外钳位到端点，范围内线性插值。
   - `release.easing` 支持 `linear`、`easeOut`、`spring`。

2. **时间关键帧驱动**：
   ```json
   {
     "target": "tail.rotationDeg",
     "keyframes": [[0, 0], [600, 15], [1200, 0]],
     "loop": true
   }
   ```
   或使用多轨道 `{ "tracks": [{ "target": "...", "keyframes": [...] }], "loop": false }`。关键帧时间戳必须非负且单调非递减。

## 6. 可选进阶扩展字段（阶段 G，向后兼容 v1）

所有以下字段均为可选扩展；未声明时现有 v1 包行为与校验结果保持 100% 不变：

- **G1 局部控制点形变与拓扑配对插值**：
  - `layers[].deformers[]`：`{ id, shapeIndex, maxOffset?(<=200), points: [{ commandIndex, coordIndex, weightX?, weightY? }] }`，支持目标 `"<layerId>.deform.<deformerId>.dx"` / `".dy"`，实现任意部位八方向柔性拉扯与弹簧回弹。
  - `layers[].shapes[].morphTargets`：`Record<name, PathCommand[]>`，要求与基础 `commands` 长度及命令序列完全配对（否则报 `ERR_MORPH_TOPOLOGY_MISMATCH`），支持目标 `"<layerId>.morph.<name>"`（`0..1`）。
- **G2 道具与手部覆盖**：
  - `anchors.mouth`、`anchors.custom`（最多 16 个自定义锚点）及 `props[]`（最多 16 个道具，含 `id`、`z`、`anchor`、`pivot`、`defaultVisible`、`shapes`，计入 20,000 命令上限）。
  - 支持目标 `"prop.<propId>.<x|y|rotationDeg|scaleX|scaleY|opacity|visible>"` 与 `"hand.<left|right>.<x|y|blend>"`，动作结束或被键鼠提前打断时自动隐藏道具并归还手掌控制。
- **G3 进退场与成对交班扩展**：
  - 时间轴动作与 `handoffs[]` 可选声明 `durationMs`（`<= 10000`）、`maxFrames`（`<= 600`，低功耗/帧率步进预算）、`holdIntervals`（最多 16 段有序停帧区间 `[startMs, endMs]`）与 `mirrorOnFlip`（反朝向镜像，默认 `true`）。
  - `handoffs[]` 可选声明 `partnerBehavior`（针对目标成员 `to` 的同步时间轴），支持双向差异化双人同框构图；Rust 退出路径同步按成员声明的 `exit` `durationMs` 计算超时预算。

## 7. 稳定错误码

Rust（D1/G）与前端校验器共用以下稳定错误码及精确 `field` 路径：

`ERR_INVALID_TYPE`、`ERR_UNSUPPORTED_API_VERSION`、`ERR_INVALID_PACK_ID`、`ERR_RESERVED_PACK_ID`、`ERR_INVALID_MEMBER_ID`、`ERR_DUPLICATE_MEMBER_ID`、`ERR_INVALID_MEMBER_COUNT`、`ERR_INVALID_MODEL_PATH`、`ERR_MISSING_MODEL`、`ERR_INVALID_NUMBER`、`ERR_OUT_OF_RANGE`、`ERR_INVALID_COLOR`、`ERR_UNKNOWN_PALETTE_COLOR`、`ERR_DUPLICATE_ID`、`ERR_INVALID_PATH_COMMAND`、`ERR_EMPTY_CONTOUR`、`ERR_LIMIT_EXCEEDED`、`ERR_UNKNOWN_LAYER`、`ERR_UNKNOWN_HIT_AREA`、`ERR_UNSUPPORTED_PROPERTY`、`ERR_INVALID_TRIGGER`、`ERR_INVALID_BEHAVIOR`、`ERR_UNSORTED_KEYFRAMES`、`ERR_INVALID_HANDOFF`、`ERR_MAX_DEPTH_EXCEEDED`、`ERR_MORPH_TOPOLOGY_MISMATCH`。
