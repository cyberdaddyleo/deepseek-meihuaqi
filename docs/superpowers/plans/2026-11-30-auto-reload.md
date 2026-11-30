# 自动检查与恢复 Implementation Plan

> **For agentic workers:** Use test-driven development, implement the bounded tasks below, and obtain a fresh final review. User has requested autonomous implementation; routine choices do not require another approval round.

**Goal:** 在接入代码未变化的 Harness 更新后自动检查并恢复原生插件。
**Architecture:** 本地指纹探测 + 受管 manifest + 官方安装器，启动前检查和可关闭的 macOS LaunchAgent 共用一条恢复流程。
**Tech Stack:** Node.js 24、现有 Electron/Playwright、proper-lockfile、macOS launchd。
**Spec:** `docs/superpowers/specs/2026-11-30-auto-reload-design.md`

## Global Constraints

- 不修改签名应用、不授予兼容豁免、不扩展源 manifest 为任意版本。
- 已运行 Harness 不强制退出、不自动重载正在执行的任务；只读检查并等待退出。
- 本地 appearance/custom-presets 与会话模型数据保持原样；新状态在 `.local/`。
- 不自动下载或执行远端新代码；使用仓库内明确基线。

## Review Focus

- 用户停用/卸载后检查器不得自动重新启用。
- 修复失败、探测超时、签名包临时缺失不得写半成品或反复重装。
- 并发启动、检查器与用户原生启动竞态应保守延迟，并有互斥及官方锁。
- 受管包链接不得把本地设置搬到另一目录。
- 指纹变化必须暂停，不用版本号相近或文件关键字存在替代比较。

## Tasks

- [x] 1. 写兼容探测失败测试；实现只读 official Electron worker、关键文件指纹基线与精确版本判定，真实 app 探测通过。
- [x] 2. 写恢复状态机失败测试；实现受管包生成/回滚、profile归属与停用检查、应用进程检查、互斥/幂等，调用官方安装器。
- [x] 3. 写 LaunchAgent/命令失败测试；实现 auto 命令、启动前检查、安装默认启用与卸载关闭；用隔离路径验证 XML/命令参数。
- [x] 4. 在原生工具箱增加状态与开关，测试开关失败恢复及无 API 时旧界面兼容。
- [x] 5. 运行全套回归、真实官方 probe、隔离 profile 安装和用户本机正常启动；补中文说明、基线边界与验证截图。
- [x] 6. 新上下文审查与具体问题修复完成；按既有授权执行原仓库 v1.2.0 发布，发布结果以远端 tag / Release 为准。

接口约定：`inspectCompatibility({app}) -> {compatible,version,mode,fingerprint,reason,changedFiles}`；模式 `verified-version` / `matching-fingerprint` / `blocked`。`getAutoStatus(root) -> {enabled,status,message,checkedAt,version}`；`runAutoCommand(action,{root,app,profile,node})` 提供 check/repair/enable/disable/status。原生 API 的 `auto-status` 返回 status 对象；`auto-enable` / `auto-disable` 返回最新 status。读取 status 不输出本地路径或原生私有配置。
