# Astralis

基于 **WebGL / Three.js + React + TypeScript** 构建的多尺度真实宇宙 3D 探索中心。

Astralis 以全程序化 GLSL 着色器与物理启发式渲染管线，在浏览器中呈现从行星地表、太阳系、星际星云、银河系银心黑洞、本星系群到 930 亿光年可观测宇宙网的跨尺度深空视界，无需外部贴图资源即可实时运行。

---

## 核心特性

- **六大天文尺度域与平滑域隔离（`ScaleLayerManager`）**
  覆盖 `solar`（太阳系）、`galactic_core`（银河中心）、`interstellar`（星际星云）、`galaxy`（星系）、`local_group`（本星系群）与 `universe`（可观测宇宙）六个尺度域；内置 **24** 个真实天文目录对象，依据相机位置与聚焦目标自动平滑淡入/淡出不同尺度层，杜绝跨尺度穿帮。
- **全程序化 GLSL 着色器与后处理管线**
  - **恒星与太阳物理表现**（`starShader.ts`）：动态对流米粒、黑子与日珥光晕。
  - **行星与地球程序化渲染**（`earthTextureGenerator.ts`、`planetShader.ts`）：程序化地球海陆地形、云层、晨昏线夜侧城市灯光与大气散射；气态巨行星湍流云带、大红斑以及土星环投影与本影切割。
  - **广义相对论风格黑洞渲染**（`blackHoleShader.ts`）：人马座 A\* 吸积盘引力弯折与光子环效果。
  - **深空星云、星系与宇宙网**（`nebulaShader.ts`）：猎户座大星云 M42、银河系、仙女座星系 M31、三角座星系 M33、室女座超星系团及 ΛCDM 宇宙网。
  - **GPU 实例化小行星带**（`CelestialFactory.ts`）：在顶点着色器中并行驱动开普勒差异公转与独立 3D 自转翻滚。
  - **后处理光学管线**（`UniverseEngine.ts`）：`EffectComposer` + `UnrealBloomPass` + 动态跃迁色散与电影感暗角着色器 `SpaceEngineOpticalShader` + `OutputPass`。
- **多模式相机与时间演化系统**
  - 支持 **轨道环绕（Orbit）**、**自由飞行（Free）** 与 **8 站式自动漫游（Auto Tour）** 三种视角模式。
  - 支持时间暂停/播放，以及 `-1000x` 至 `+1000x` 对数倍率变速（提供 `-100x / -10x / -1x / 1x / 10x / 100x / 1000x` 快速预设）与实时模拟历元显示。
- **深空 HUD 与天体遥测档案**
  - 顶部栏集成即时搜索（支持中英文名称与编号筛选）、5 级尺度快捷切换、画质档位控制与影院模式。
  - 左侧可折叠天体层级目录，右侧展示详细遥测数据（质量、直径、温度、轨道/自转周期、大气或质能组分分布以及父/子天体快速跳转）。
  - 空间 2D 投影标签、悬停测距提示、赤经/赤纬/扇区坐标及航速读数。
- **自适应画质管理（`QualityManager`）**
  支持 `AUTO / HIGH / MED / LOW` 四档切换，在自动模式下依据硬件核心数初始化并持续监测帧率，动态调节设备像素比（DPR）、Bloom 辉光与粒子密度。

---

## 内置天文目录（24 个天体与结构）

| 尺度层级 | 包含对象 |
| --- | --- |
| **宇宙与超星系团** | 可观测宇宙（Observable Universe）、室女座超星系团 M87（Virgo Supercluster / M87） |
| **本星系群与星系** | 本星系群（Local Group）、银河系（Milky Way）、仙女座星系 M31（Andromeda Galaxy）、三角座星系 M33（Triangulum Galaxy） |
| **银河中心与星际空间** | 人马座 A\*（Sagittarius A\*）、猎户座大星云 M42（Orion Nebula M42） |
| **太阳系天体** | 太阳（Sun）、水星、金星、地球、月球、火星、主小行星带、木星、木卫二（欧罗巴）、木卫三（盖尼米得）、土星、土卫六（泰坦）、天王星、海王星、海卫一（崔顿）、冥王星 |

### 自动漫游路线（8 站）

1. **地球与月球**（Earth & Moon）
2. **太阳**（Sun / NASA SDO）
3. **木星**（Jupiter）
4. **土星**（Saturn）
5. **猎户座大星云 M42**（Orion Nebula）
6. **人马座 A\***（Sagittarius A\*）
7. **仙女座星系 M31**（Andromeda Galaxy）
8. **可观测宇宙**（Observable Universe）

---

## 操作与快捷键

| 按键 / 手势 | 功能说明 |
| --- | --- |
| **左键拖拽** | 环绕旋转视角 |
| **滚轮缩放** | 跨尺度平滑推进 / 拉远 |
| **右键拖拽** | 平移相机焦点 |
| `W` `A` `S` `D` / `Q` `E` | 自由视角前后左右及上下飞行推进 |
| `/` | 快速聚焦顶部天体搜索框 |
| `Space` | 暂停 / 恢复宇宙时间演化 |
| `T` | 开启 / 停止自动漫游 |
| `1` – `5` | 切换尺度预设：宇宙 / 银河 / 太阳系 / 行星 / 地表 |
| `O` / `L` | 开关轨道线 / 空间标签 |
| `H` | 切换影院模式（隐藏 / 显示 HUD） |
| `R` / `Esc` | 重置太阳系全景视角 / 退出漫游或取消选中 |

---

## 技术栈

- **前端框架**：React 18 + TypeScript 5.7
- **3D 渲染**：Three.js 0.172（WebGL2 / GLSL 自定义着色器 + Post-processing）
- **构建工具**：Vite 6
- **图标库**：Lucide React

---

## 快速开始

### 环境要求

- Node.js 18+（建议 LTS 版本）
- 支持 WebGL 硬件加速的现代浏览器（Chrome / Edge / Firefox / Safari）

### 安装与运行

```bash
# 克隆仓库
git clone https://github.com/YChao18/Astralis.git
cd Astralis

# 安装依赖
npm install

# 启动开发服务器（默认监听 http://127.0.0.1:5173）
npm run dev
```

### 构建与预览

```bash
# TypeScript 类型检查并构建生产产物（输出至 dist/）
npm run build

# 本地预览生产构建结果
npm run preview
```

---

## 项目结构

```text
.
├── index.html                           # 页面入口与字体/图标配置
├── package.json                         # 依赖与脚本定义
├── tsconfig.json                        # TypeScript 编译配置
├── vite.config.ts                       # Vite 构建与分包配置
└── src
    ├── main.tsx                         # React 挂载入口
    ├── App.tsx                          # 顶层状态同步、全局快捷键与 HUD 编排
    ├── types/
    │   └── universe.ts                  # 天体、遥测、仿真状态与引擎接口类型定义
    ├── data/
    │   └── universeData.ts              # 24 个天体天文目录、遥测数据与 8 站漫游配置
    ├── styles/
    │   └── index.css                    # 深空 HUD 玻璃拟态样式与布局规则
    ├── components/
    │   ├── TopBar.tsx                   # 顶部搜索、尺度切换、画质与影院模式栏
    │   ├── LeftNavPanel.tsx             # 左侧天体层级导航面板
    │   ├── RightInfoPanel.tsx           # 右侧天体遥测档案与父/子天体导航
    │   ├── BottomControlDock.tsx        # 底部时间轴、视角模式、漫游与快捷键控制坞
    │   ├── SpatialOverlay.tsx           # 2D 投影标签、准星、悬停提示与坐标遥测层
    │   └── celestialMeta.tsx            # 天体类型元信息、图标与搜索匹配工具
    └── engine/
        ├── UniverseEngine.ts            # 3D 主引擎循环、WebGL 渲染器与后处理管线
        ├── QualityManager.ts            # 自适应画质与 FPS 监控管理
        ├── ScaleLayerManager.ts         # 跨尺度域透明度平滑过渡与交互过滤
        ├── objects/
        │   └── CelestialFactory.ts      # 天体实例工厂与 GPU 实例化主小行星带
        ├── shaders/
        │   ├── noiseChunks.ts           # GLSL 公共噪声函数片段
        │   ├── starShader.ts            # 恒星光球/日珥与脉冲星着色器
        │   ├── planetShader.ts          # 行星表面、大气散射、云层与星环着色器
        │   ├── earthTextureGenerator.ts # 地球海陆/云层/夜景程序化纹理生成器
        │   ├── blackHoleShader.ts       # 黑洞吸积盘与引力透镜着色器
        │   └── nebulaShader.ts          # 星云、星系、本星系群、宇宙网与星空背景
        └── systems/
            ├── OrbitalMechanics.ts      # 椭圆轨道位置解算与轨道线管理
            ├── CameraController.ts      # 环绕/自由飞行相机、平滑聚焦与跟随控制
            ├── InteractionManager.ts    # 射线拾取、悬停高亮与点击交互
            └── AutoTourController.ts    # 多站点自动巡航导览状态机
```
