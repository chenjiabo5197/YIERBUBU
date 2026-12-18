<div align="center">
  <img src="src-tauri/icons/icon.png" alt="YIERBUBU 一二和布布" width="88" height="88" />
  <h1>YIERBUBU · 一二和布布</h1>
  <p>
    <strong>轻量透明置顶的「一二和布布」桌面敲键盘宠物</strong><br />
    <sub>Rust + Tauri v2 + TypeScript Canvas 2D 打造 · 双角色交接换班 · 3D 透视按键投影 · 揉头捏脸互动 · 丰富生态摸鱼彩蛋</sub>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Version-v0.2.0-f28ba6?style=flat-square" alt="Version v0.2.0" />
    <img src="https://img.shields.io/badge/Tauri-v2%20%2B%20Rust-c98660?style=flat-square&logo=tauri&logoColor=fff" alt="Tauri v2 + Rust" />
    <img src="https://img.shields.io/badge/Frontend-TypeScript%20%2B%20Canvas%202D-583a2e?style=flat-square&logo=typescript&logoColor=fff" alt="TypeScript + Canvas 2D" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%2010%2F11%20%7C%20Ubuntu%20Xorg%20%7C%20Web%20%E9%A2%84%E8%A7%88-818cf8?style=flat-square" alt="Platform macOS, Windows, Ubuntu Xorg & Web" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#demos"><strong>🎬 实机动态演示</strong></a> &nbsp;·&nbsp;
    <a href="#features"><strong>✨ 核心特性与彩蛋</strong></a> &nbsp;·&nbsp;
    <a href="#interactions"><strong>🎮 交互与待机机制</strong></a> &nbsp;·&nbsp;
    <a href="#settings"><strong>⚙️ 设置与系统托盘</strong></a> &nbsp;·&nbsp;
    <a href="#character-packs"><strong>🎨 外置角色包</strong></a> &nbsp;·&nbsp;
    <a href="#quickstart"><strong>🛠️ 运行与打包安装</strong></a>
  </p>
</div>

<br />

<a id="demos"></a>

## 🎬 实机动态演示

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/hero-yier-typing.webp" alt="一二实时敲键、粉光透视按键投影、连击爆汗、鼠标三键、揉头与捏脸互动演示" width="100%" />
      <br />
      <strong>🐼 一二 · 实时敲键 × 爆汗 × 揉头 &amp; 捏脸</strong>
      <br />
      <sub>全局键鼠与三键实时同步 · 连续速打 3 秒触发爆汗 · 拖头揉头 / 拖脸颊捏脸</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/hero-character-switch.webp" alt="一二与布布双角色 4.7 秒专属交接换班及布布白光按键投影演示" width="100%" />
      <br />
      <strong>🔄 一二 ↔ 布布 · 4.7s 专属交接换班动画</strong>
      <br />
      <sub>跳下转椅跑动击掌交接 · 一二粉白键帽粉光 / 布布经典灰键帽白光</sub>
    </td>
  </tr>
</table>

---

<a id="features"></a>

## ✨ 核心特性与动态彩蛋

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-entrance-exit.webp" alt="开机从键盘后粗现出场与托盘退出一脚蹬桌下班动画演示" width="100%" />
      <br />
      <strong>✨ 开机「粗现」出场 × 🚪 托盘「蹬桌下班」退场</strong>
      <br />
      <sub>启动时从键盘后探头粗现就座 · 托盘退出时皱眉一脚蹬飞键盘，手写「下班」潇洒离场</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-idle-fishing-phone.webp" alt="长待机自动轮换：一二转椅摸鱼与布布左右放风偷偷玩手机演示" width="100%" />
      <br />
      <strong>🐟 长待机轮换：转椅摸鱼 × 📱 偷偷玩手机</strong>
      <br />
      <sub>无操作满 2 分钟自动轮换：滑离工位翘脚拍大鱼「摸鱼中…」，或左右放风偷偷低头刷手机</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-idle-drinks.webp" alt="短待机随机小憩：喝热茶、吸珍珠奶茶、伸懒腰、揉脸、吹口哨及角色专属补妆和抠鼻屎演示" width="100%" />
      <br />
      <strong>🎲 短待机随机小憩：饮品 × 趣味小动作</strong>
      <br />
      <sub>闲置 25–45 秒后有机会触发喝热茶、吸珍珠奶茶、叠叠乐、伸懒腰、揉脸、吹口哨，以及一二补妆 / 布布抠鼻屎</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-eat-snacks.webp" alt="右键点播干饭：一二端杯吃泡面与布布抱啃鸡腿演示" width="100%" />
      <br />
      <strong>🍜 右键点播干饭：吃泡面 × 🍗 吃鸡腿</strong>
      <br />
      <sub>右键「互动 → 吃点啥」随时投喂：一二端杯挑面嗦泡面，布布举起大鸡腿鼓脸咀嚼</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-sleep-settings.webp" alt="深夜或深度挂机趴桌打瞌睡惊醒以及独立设置窗与系统托盘预览" width="100%" />
      <br />
      <strong>💤 深夜趴睡惊醒 × ⚙️ 独立设置窗 &amp; 托盘控制</strong>
      <br />
      <sub>深夜或久坐不动自动趴桌飘 Zzz，键鼠一动立即惊醒回工位；从桌宠右键菜单进入设置</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-rest-mouse.webp" alt="久坐休息提醒揉脸弹出点我伸懒腰气泡与键鼠正反方向及鼠标三键动效演示" width="100%" />
      <br />
      <strong>⏰ 久坐休息提醒 × 🖱️ 键鼠方向 &amp; 三键同步</strong>
      <br />
      <sub>到点揉脸提示并点击气泡一起伸懒腰 · 支持键鼠正/反向摆放与鼠标左/右/滚轮三键动效</sub>
    </td>
  </tr>
</table>

- **🐼🐻 一二 & 布布双角色 + 交接换班**：依据标准三视图精细绘制，两只角色拥有专属配色键帽、小鼠与办公转椅；切换角色时完整播放 4.7 秒跳椅击掌换班动画，并支持导入 `.ybpack` 外置双人角色包。
- **⌨️ 全局键鼠同步 + 视线追踪 + 疾速爆汗**：即使焦点在其他应用，桌宠依然实时跟敲按键、响应鼠标左右/滚轮按键、滑动鼠标并随键位方向转动视线；连续快速敲击超过 3 秒还会努力冒汗。
- **✨ 3D 透视按键投影 & 自定义外设**：支持 `87 / 98 / 104 / 108` 键布局与键鼠正反方向切换；开启按键投影（默认关闭）后，敲击键帽会沿原透视向上浮起并伴随立体光柱淡出——**一二**为粉光，**布布**为清爽白光。
- **🫶 揉头捏脸互动 + 右键点播动作**　左键拖头软弹揉头、拖左侧脸颊拉扯捏脸、拖身体或键盘自由挪位。右键菜单可随时投喂吃泡面/吃鸡腿、喝热茶/珍珠奶茶，或点播叠叠乐、揉脸、伸懒腰、吹口哨及角色专属动作。
- **🎲 11 种生态待机彩蛋 + 久坐休息提醒**　随闲置时间自然触发小憩、转椅摸鱼、放风玩手机、深夜趴桌打盹，以及开机「粗现」与退出「蹬桌下班」。支持自定义休息提醒，到点揉脸提示并一键陪你伸懒腰。
- **🪶 轻量原生跨平台体验**：基于 Rust + Tauri v2 打造，支持 **Windows 10/11、macOS 与 Ubuntu（Xorg）**；透明无边框、不占任务栏、多屏位置记忆、防越界缩放、透明度调节、鼠标穿透悬停淡化、开机自启动与应用内更新一应俱全。

---

<a id="interactions"></a>

## 🎮 交互操作与生态待机机制

### 桌面交互一览

| 操作方式 | 触发效果 |
| --- | --- |
| **左键按住头顶拖动** | 揉一二 / 布布的头，脑袋随拖动方向软弹摇摆 |
| **左键按住左侧脸颊拖动** | 捏一二 / 布布的脸，脸颊随拖动方向与距离拉扯，松手后软弹回正 |
| **左键拖动身体或键盘** | 自由移动透明桌宠窗口，自动记住跨屏位置 |
| **轻点桌宠键帽** | 直接触发对应键帽敲击与按键投影 |
| **全局敲键盘 / 移鼠标 / 按鼠标三键 / 滚轮** | 前台应用照常接收输入，桌宠实时同步敲键、按键动效、握鼠与唤醒待机 |
| **右键点击角色（Windows / macOS / Linux）** | 打开快捷菜单：设置、让另一位角色交班、点播互动、隐藏、暂停键鼠响应、开启鼠标穿透或退出 |
| **点击托盘 / 菜单栏图标** | 呼出系统快捷菜单（Windows 右键托盘，macOS 点击菜单栏，Linux 点击托盘） |
| **点击或右键 macOS 程序坞图标** | 快速重新显示桌宠、关闭鼠标穿透、打开设置或重置位置 |

> macOS 开启「在全屏应用上方显示」后，程序坞图标会隐藏，请改用菜单栏图标操作。

### 右键点播互动

| 互动分类 | 可点播动作 |
| --- | --- |
| **吃点啥** | 吃泡面、吃鸡腿 |
| **喝点啥** | 喝热茶、喝珍珠奶茶 |
| **做点啥** | 叠叠乐（另一只趴到当前角色头上）、揉脸、伸懒腰、吹口哨、角色专属动作（一二补妆 / 布布抠鼻屎） |

点播动作播放期间，前台应用照常接收键鼠输入。无论是点播还是随机触发，「叠叠乐」都会完整播到同伴退场。期间点播的动作只保留最后一次，退场后再播放。选择交班时，退场后优先交班。

### 生态待机时间轴

| 待机阶段 | 触发条件 | 演出动作 |
| --- | --- | --- |
| **短待机小憩** | 闲置 25–45 秒（总触发概率 50%，3 分钟冷却） | 随机播放 **☕ 喝热茶**、**🧋 喝珍珠奶茶**、**💕 叠叠乐**、**🥰 揉脸**、**🙌 伸懒腰**、**🎵 吹口哨**（权重减半）或角色专属动作（**🎀 一二补妆** / **布布抠鼻屎**） |
| **长待机摸鱼** | 常规时段连续无操作满 2 分钟 | 自动轮换 **🐟 转椅摸鱼** 与 **📱 偷偷玩手机** |
| **深夜 / 深度打盹** | 深夜 `23:00–05:00` 满 2 分钟，或任意时段满 8 分钟 | 进入 **💤 趴桌打瞌睡**（飘 Zzz），任意键鼠输入即刻惊醒回工位 |

> 暂停键鼠响应后，桌宠仍会按时间轴正常播放待机动画；系统关闭动画效果时，桌宠动作同样不受影响。

### 久坐休息提醒

在「设置 → 休息提醒」中开启，默认间隔 30 分钟，支持「未触发摸鱼动作（摸鱼/玩手机自动重置计时）」和「到时间就提醒」两种策略。到点后桌宠会揉脸提示「休息时间到」，3 秒后弹出「点我伸懒腰」气泡，60 秒内点击即可一起伸懒腰，超时自动收起。

---

<a id="settings"></a>

## ⚙️ 独立设置与系统托盘

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🎛️ 独立设置窗口（右键角色 →「设置…」）</strong>
      <ul>
        <li><strong>角色与外观</strong>：实时交接切换「一二 / 布布」或外置角色包；支持 <code>25%–150%</code> 无级缩放与 <code>10%–100%</code> 透明度调节（鼠标穿透时悬停自动淡化至最高 <code>50%</code>）</li>
        <li><strong>窗口与启动</strong>：一键开关始终置顶、开机自启动；macOS 支持「在全屏应用上方显示」，Windows 支持以管理员身份运行与自启的<strong>游戏模式</strong></li>
        <li><strong>键鼠与交互</strong>：开关 3D 按键投影（默认关闭），自定义 <code>87 / 98 / 104 / 108</code> 键布局与键鼠正反方向</li>
        <li><strong>休息提醒</strong>：自定义提醒间隔与触发条件</li>
        <li><strong>版本与更新</strong>：支持手动或启动自动检查更新（优先 GitCode，回退 GitHub），确认后安装；自建发布见 <a href="docs/release-guide.md">三平台发版指南</a></li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <strong>📌 系统托盘 / 菜单栏菜单（一二头像）</strong>
      <ul>
        <li><strong>设置</strong>：快速唤起独立设置窗口</li>
        <li><strong>隐藏 / 显示桌宠</strong>：随时收起或恢复桌宠画面</li>
        <li><strong>暂停 / 恢复键鼠响应</strong>：临时停止监听键鼠动作</li>
        <li><strong>开启 / 关闭鼠标穿透</strong>：穿透点击下方窗口（记住开关状态），办公游戏零遮挡</li>
        <li><strong>重置位置 / 退出</strong>：一键归位主屏右下角，或播放「蹬桌下班」动画后退出</li>
      </ul>
    </td>
  </tr>
</table>

> [!NOTE]
> **本地隐私与配置持久化**：其他窗口获得焦点时，所有键盘与鼠标输入仍由前台应用正常接收，桌宠仅在本机内存中使用动作事件驱动画面动画，不记录也不上传任何输入内容。所有偏好设置与窗口坐标自动保存在：
> - Windows：`%APPDATA%\local.yierbubu.app\desktop.json`
> - macOS：`~/Library/Application Support/local.yierbubu.desktop/desktop.json`
> - Linux：`~/.config/local.yierbubu.app/desktop.json`（支持 `XDG_CONFIG_HOME`）

---

<a id="character-packs"></a>

## 🎨 外置角色包（`.ybpack`）

桌面版支持离线导入符合 v1 矢量格式的双人外置角色包（`.ybpack`），可在设置页随时导入、切换成员、切回内置的一二 / 布布或卸载，不影响原有内置动画与配置：

- **用户导入与作者制作教程**：[外置角色包用户与作者指南](docs/character-pack-guide.md)
- **v1 数据格式与错误码规范**：[外置角色包格式规范](docs/character-pack-format.md)
- **可复制样包目录**：[examples/character-packs/sprouts-starter/](examples/character-packs/sprouts-starter/)
- **离线校验与打包命令**：`node scripts/ybpack.mjs validate <目录或.ybpack>` / `node scripts/ybpack.mjs pack <目录> -o <输出.ybpack>`

---

<a id="quickstart"></a>

## 🛠️ 本地运行与打包安装

前置环境：**Node.js 18+**（Linux 推荐 Node.js 22）、**Rust (`cargo`)**（仅桌面端构建需要；纯浏览器预览只需 Node.js）。

```bash
# 1. 安装依赖
npm install

# 2. 启动桌面透明桌宠（Tauri v2 开发模式，默认占用 1420 端口）
npm run tauri:dev

# 或：仅在浏览器中快速预览（与桌面开发模式共用 1420 端口）
npm run dev

# 3. 打包当前平台桌面安装程序（单独校验前端可执行 npm run build）
npm run tauri:build
```

<details>
<summary>🪟 <b>Windows 打包、安装与覆盖升级说明（NSIS 安装包）</b></summary>

<br />

执行 `npm run tauri:build` 后，将在以下路径生成标准 **NSIS 安装包**：

```text
src-tauri/target/release/bundle/nsis/YIERBUBU_<版本>_x64-setup.exe
```

- 安装包会将程序安装至独立目录，自动创建快捷方式，并在 Windows「已安装的应用」中注册标准卸载项。
- 后续版本升级直接运行新版安装程序即可**覆盖升级并完整保留用户配置**（`%APPDATA%\local.yierbubu.app\desktop.json`）。
- 若需在使用管理员权限运行的游戏或应用时同步键鼠，可在设置中开启「游戏模式」。

</details>

<details>
<summary>🍎 <b>macOS 打包、DMG 安装镜像与「输入监控」授权说明</b></summary>

<br />

在 macOS 上执行 `npm run tauri:build` 后，将在以下路径生成应用包与 DMG 安装镜像（`<架构>` 为 Apple Silicon `aarch64` 或 Intel `x64`，CI 发版产物为通用 `_universal.dmg`）：

```text
src-tauri/target/release/bundle/macos/YIERBUBU.app
src-tauri/target/release/bundle/dmg/YIERBUBU_<版本>_<架构>.dmg
```

- 将 `YIERBUBU.app` 拖入「应用程序」文件夹即可使用。
- 首次开启后台全局键鼠同步时，请打开「设置… → 全局键鼠同步」点击「请求授权」，并在系统设置的 **隐私与安全性 → 输入监控** 中允许 `YIERBUBU`（如系统提示请重新打开应用）。
- 本地构建使用临时（ad-hoc）签名且未经 Apple 公证，适合本机使用；临时签名下每次重新构建或升级后「输入监控」授权会失效，需在系统设置中移除旧条目后重新授权，或执行 `tccutil reset ListenEvent local.yierbubu.desktop`。

</details>

<a id="ubuntu"></a>

<details>
<summary>🐧 <b>Ubuntu 22.04 / 24.04 运行与 .deb 打包说明（Xorg）</b></summary>

<br />

- 全局键鼠同步需登录 **Ubuntu on Xorg（X11）**；Wayland 下仅响应桌宠窗口内的键鼠输入，置顶与位置恢复可能受桌面环境限制。
- 运行或构建桌面版前，请启用 Universe 软件源并安装 WebKitGTK 4.1 等系统依赖；需同时兼容 22.04 与 24.04 时，请在 **Ubuntu 22.04 amd64** 上构建。详见 [Ubuntu 22.04 兼容说明](docs/ubuntu-22.04.md) · [依赖安装、构建和验收步骤](docs/ubuntu-24.04.md)。

```bash
npm ci
npm run tauri:build -- --bundles deb -- --locked
sudo apt install ./src-tauri/target/release/bundle/deb/*.deb
```

安装后可从应用列表启动 **YIERBUBU**，或在终端执行 `yierbubu`。

</details>

---

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

---

## ☕ 赞赏作者

<p align="center">
  <a href="docs/wechat-appreciation.jpg">
    <img src="docs/wechat-appreciation.jpg" alt="微信赞赏码" width="360" />
  </a>
</p>
