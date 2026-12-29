# 强化学习实验台 · RL Playground

五个能在浏览器里直接拖、直接看的强化学习实验。零依赖、纯本地、不联网、不上传。

**在线地址**：https://rl.kernellens.dev/（占位，上线前换成实际域名）

**源码仓库**：https://github.com/McKayDai-MKD/rl-playground

## 这是什么

强化学习最常见的卡点是：公式看得懂，代码跑不通，跑出来也看不出学没学会。
这个站把五个最基础的概念做成可交互的实验：

| # | 实验 | 类型 | 它回答的问题 |
|---|---|---|---|
| 01 | Q-learning 网格世界 | 基础 | 一张表怎么从 0 长成"该往哪走" |
| 02 | 多臂老虎机 | 基础 | 为什么"一直挑最好的"反而学不会 |
| 03 | 动态定价 | 应用 | 奖励写错，算法会立刻给你一个"正确的错误答案" |
| 04 | ESP32 风扇 | 应用 | 学出来的策略 vs 人写的阈值规则，差在哪 |
| 05 | 空调温控 | 概念 | 状态一连续，表格就崩——为什么需要神经网络 |

## 目录结构

```
rl-playground/
├── src/
│   ├── index.html          首页（五个实验）
│   ├── wiki.html           知识库（12 个概念）
│   ├── path.html           学习路径（四阶段 + 过关标准）
│   ├── about.html          关于本站
│   └── js/
│       ├── sims.js         模拟引擎（Q-learning、老虎机、定价、风扇、空调）
│       └── rl.js           页面接线：canvas 绘制 + 控件
├── build.mjs               零依赖构建，产物到 dist/
└── dist/                   可直接部署的静态站（构建生成）
```

## 构建

```bash
node build.mjs
```

没有依赖、没有打包器、没有 CDN。`build.mjs` 只做文件拷贝 + 生成 sitemap / robots / headers / 404。

## 技术说明

- 所有计算都在浏览器本地完成（`canvas` + 纯 JS），页面不发起任何网络请求。
- 页面带 CSP：`connect-src 'none'`，代码里没有 `fetch`。
- 引用外部资源一律用 GitHub 上的开源仓库（见首页「延伸阅读」与 `about` 页）：
  - 本站源码：McKayDai-MKD/rl-playground
  - Gymnasium / CleanRL / Stable-Baselines3 / SpinningUp / HF deep-rl-class / TRL / MuJoCo

## 许可

MIT
