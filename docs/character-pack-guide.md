# YIERBUBU 外置角色包用户与作者指南（`.ybpack`）

> 格式字段与全部错误码规范见 [外置角色包格式规范](character-pack-format.md)；发版前请同时核对 [发布指南](release-guide.md)。

---

## 一、用户篇：导入、切换、升级与卸载

### 1. 导入与启用角色包

1. 右键点击桌宠（或从系统托盘 / 菜单栏）打开 **设置…**。
2. 在设置页最底部的 **外置角色包** 区域中，点击 **导入 .ybpack**，在系统文件选择器中选中本地 `.ybpack` 文件。
3. 导入成功后，列表会展示角色包名称、版本、作者、两位成员按钮及支持的动作能力标签。
4. 点击任一成员按钮即可切换：主窗口会先离线编译并试绘，确认无误后再保存并更新右键菜单；如果桌宠当前处于隐藏状态，设置页会提示「显示桌宠后生效」，等恢复显示桌宠后自动完成切换。

> **安全说明**：应用会把通过校验的副本托管到独立的应用数据目录（`character-packs/`），**不会修改或删除你原本存放的 `.ybpack` 文件**。角色包仅包含纯矢量与动作数据，不执行任何脚本、网页或插件代码。

### 2. 同包换人与切回内置

- **同包换人**：右键点击桌宠，选择顶部的换人项（例如「叫小芽来顶班」）即可在当前角色包的搭档之间切换；如果作者未声明交班动画，会直接完成切换而不额外等待。
- **随时切回内置**：在设置页点击 **切回内置**，或直接选择顶部的「一二 / 布布」单选按钮。
- **浏览器预览模式**：不启动 Tauri 桌面端、直接运行 `npm run dev` 预览网页时，只演示内置角色，不显示不可用的导入按钮。

### 3. 卸载与覆盖更新

- **保护机制**：无法卸载内置包，也无法直接卸载**当前正在使用**的外置包（按钮显示为「使用中」）。请先切回内置角色或其他角色包，再点击 **卸载**。
- **安装同名新版本**：首版默认拒绝覆盖已安装的同 ID 角色包，请先切出并卸载旧版后再导入新版。

### 4. 旧版配置升级与异常回退

- 从旧版本（仅记录「一二 / 布布」）升级后，应用会自动沿用原有内置角色及所有窗口位置、透明度、键盘布局、休息提醒等设置。
- 如果重启时发现上次启用的外置角色包被移除或磁盘文件损坏，应用会自动回退到上次使用的内置角色并在设置页给出提示，**不会清空你的其他偏好设置或窗口位置**，其他正常安装的包也不受影响。

---

## 二、作者篇：从零制作并验证一个 `.ybpack`

仓库已提供可直接复制修改的原创样包目录：[examples/character-packs/sprouts-starter/](../examples/character-packs/sprouts-starter/)。

### 1. 目录结构

每个角色包包含**一对（2 名）角色**，仅允许以下白名单文件：

```text
my-pack/
├── manifest.json         # 必需：包元数据、两位成员、可选动作与交班
├── characters/
│   ├── a.json            # 必需：第 1 位成员的矢量模型（文件名可自定，需在 manifest.members 中声明）
│   └── b.json            # 必需：第 2 位成员的矢量模型（文件名可自定，需在 manifest.members 中声明）
└── LICENSE.txt           # 可选：纯文本开源/授权协议
```

> 仅支持**打字、鼠标反馈、静坐、眨眼**四项基础行为即可合法运行；其余手势、菜单、待机、随机、入场、退场与交班全部按需注册，也可完全省略（零注册包同样可用）。

### 2. 坐标系与前后遮挡关系图示

作者只需在自己的本地 `viewBox` 坐标系内作画，宿主会根据 `seat` 与 `scale` 自动把坐姿基点对齐到桌面场景 `(300, 318)`，确保在 87/98/104/108 键布局与正反朝向下都不漂移：

```text
本地坐标 (例: viewBox = [0, 0, 240, 200], scale = 2)
  (0, 0) ─────────────────────────► +X
    │        ┌───────────────┐
    │        │  head / ear   │   z: "front"    (身体主体、头部、五官)
    │        │ (leftEye/right│
    │        │  Eye 眨眼注视) │
    │    leftShoulder   rightShoulder  ──► 自动连线手臂到键帽/鼠标 (受 maxReach 约束不断臂)
    │        │   seat (x,y)  │   ──► 映射到标准 600×500 场景 (300, 318)
    ▼ +Y     └───────────────┘

实际绘制遮挡顺序（从后到前）：
  1. 转椅椅背与坐垫
  2. 模型中 z: "behindDesk" 的图层（尾巴、下半身等）
  3. 桌面、键盘、鼠标与按键透视投影（配色遵循 deviceTheme: "warm" | "cool"）
  4. 模型中 z: "front" 的图层（头部、耳朵、表情、装饰）
  5. 实时手臂与手掌（leftPawShapes / rightPawShapes）
  6. 模型中 z: "overlay" 的图层（前景特效/装饰）
```

### 3. 快速演练：改名、改轮廓、校验与打包

在仓库根目录执行（需 Node.js ≥ 22，首次使用先执行 `npm install`）：

```bash
# 1. 复制官方样包到任意工作目录
cp -r examples/character-packs/sprouts-starter ./my-clover-pack

# 2. 编辑 ./my-clover-pack/manifest.json：
#    - 修改 id（短小写 ASCII，不可用 builtin. 开头，如 "author.clover"）
#    - 修改 name / author / members[].id / members[].name
#    编辑 ./my-clover-pack/characters/a.json 与 b.json：
#    - 调整 palette 颜色、layers[].shapes[].commands 轮廓路径（绝对命令 M/L/Q/C/Z）

# 3. 离线校验目录（使用与客户端完全一致的 v1 校验规则与预算上限）
node scripts/ybpack.mjs validate ./my-clover-pack

# 4. 校验并打包成 .ybpack 文件
node scripts/ybpack.mjs pack ./my-clover-pack -o ./author.clover-1.0.0.ybpack

# 5. 对生成的 .ybpack 归档再做一次完整离线校验（含 ZIP 白名单与字节上限）
node scripts/ybpack.mjs validate ./author.clover-1.0.0.ybpack
```

也可以使用 `npm run ybpack:validate -- <路径>` 与 `npm run ybpack:pack -- <目录> -o <输出.ybpack>`。

打包通过后，打开 YIERBUBU 桌面端 → **设置… → 导入 .ybpack** 即可完成导入、切换、重启恢复与卸载全流程。

---

## 三、自定义互动、待机与随机行为教程

所有动作 ID、热区 ID、图层 ID 均由作者自由命名，宿主不会按名字写死分支。图层变换属性统一为 `"<layerId>.<property>"`，支持 `x`、`y`、`rotationDeg`、`scaleX`、`scaleY`、`opacity`。

### 1. 自定义指针拖动互动（示例：揪耳朵）

第一步：在模型文件（如 `characters/a.json`）的 `hitAreas` 声明可点击/拖动热区，并绑定 `layerId` 让热区跟随图层变换：

```json
"hitAreas": [
  {
    "id": "tip",
    "layerId": "ear",
    "commands": [
      ["M", 156, 66],
      ["Q", 184, 18, 204, 34],
      ["Q", 198, 66, 168, 76],
      ["Z"]
    ]
  }
]
```

第二步：在 `manifest.json` 对应成员的 `actions` 中注册 `pointer` 触发器和参数映射：

```json
{
  "id": "tug",
  "label": "揪耳朵",
  "triggers": [{ "type": "pointer", "area": "tip", "gesture": "drag" }],
  "behavior": {
    "bindings": [
      { "input": "drag.dy", "range": [-40, 0], "target": "ear.scaleY", "values": [1.35, 1] },
      { "input": "drag.dx", "range": [-30, 30], "target": "ear.rotationDeg", "values": [-18, 18] }
    ],
    "release": { "durationMs": 240, "easing": "spring" }
  }
}
```

- `input` 支持 `drag.dx`、`drag.dy`、`drag.distance`（单位为模型本地坐标），超出 `range` 自动钳位到端点。
- 松手、窗口失焦或切人时按 `release`（`spring` / `easeOut` / `linear`）回弹并清理状态。

### 2. 自定义待机动作（示例：静置 60 秒后晃尾巴）

```json
{
  "id": "sway",
  "label": "晃尾巴",
  "triggers": [{ "type": "idle", "afterMs": 60000, "priority": 1, "loop": true }],
  "behavior": {
    "target": "tail.rotationDeg",
    "keyframes": [[0, 0], [600, 15], [1200, 0]],
    "loop": true
  }
}
```

- 玩家敲键或移动鼠标时自动打断待机循环；不需要待机动作时直接省略即可。

### 3. 自定义随机动作（示例：定时小概率抖耳朵）

```json
{
  "id": "flick",
  "label": "抖耳朵",
  "triggers": [
    {
      "type": "random",
      "intervalMs": 15000,
      "chance": 0.2,
      "weight": 1,
      "cooldownMs": 45000
    }
  ],
  "behavior": {
    "target": "ear.rotationDeg",
    "keyframes": [[0, 0], [80, -12], [160, 0]]
  }
}
```

- 待机与随机完全独立，可只注册其中之一或同时注册多项（多轨道动作可用 `behavior.tracks` 数组）。

### 4. 自定义右键菜单动作与可选交班

- **右键菜单动作**：在 `triggers` 中声明 `{ "type": "menu", "label": "点点头" }`。若某成员没有任何 `menu` 触发器，右键菜单会自动隐藏「互动」子菜单并收缩窗口宽度。
- **有向交班动画**：在 `manifest.json` 顶层 `handoffs` 添加 `{ "from": "leaf", "to": "bud", "behavior": { ... } }`。未声明的方向（如 `bud -> leaf`）会瞬间完成切换。

---

## 四、常见校验错误排查

| 错误码 | 常见原因 | 修正办法 |
| --- | --- | --- |
| `ERR_RESERVED_PACK_ID` | 包 ID 以 `builtin.` 开头 | 改为作者自定义前缀，如 `yourname.pack` |
| `ERR_ARCHIVE_ENTRY` | 包含白名单外文件（如 `.DS_Store`、PNG、子目录、符号链接） | 仅保留 `manifest.json`、`characters/*.json` 与可选 `LICENSE.txt` |
| `ERR_INVALID_PATH_COMMAND` | 使用了 `H`/`V`/`A` 或相对命令 `m`/`l` | 首版仅支持绝对坐标命令 `M`、`L`、`Q`、`C`、`Z` |
| `ERR_EMPTY_CONTOUR` | 路径只有 `M` / `Z` 没有实际绘制段 | 至少包含一条 `L`/`Q`/`C` 指令 |
| `ERR_UNKNOWN_PALETTE_COLOR` | 图层引用了未在 `palette` 中定义的颜色名 | 在 `palette` 补齐 `#RGB`/`#RRGGBB`/`#RRGGBBAA` 定义 |
| `ERR_UNKNOWN_LAYER` / `ERR_UNKNOWN_HIT_AREA` | 动作绑定了不存在的图层或热区 ID | 核对 `layers[].id` 与 `hitAreas[].id` 拼写 |
| `ERR_UNSORTED_KEYFRAMES` | 关键帧时间戳出现负数或倒退 | 按时间从 `0` 开始单调非递减排列 |
| `ERR_LIMIT_EXCEEDED` | 超出 4 MiB 归档 / 16 MiB 解压 / 64 KiB 清单 / 128 图层 / 20,000 路径命令上限 | 合并冗余路径段或删减多余图层 |
