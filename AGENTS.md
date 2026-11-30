# AI 部署入口

本仓库是原生 DeepSeek Harness 的本地美化插件和独立桌宠，不是另一套聊天客户端。

1. 先读 `README.md`、`docs/AI部署提示词.md` 与 `docs/自动检查与恢复.md`，检查实际系统、CPU、Node 和官方 Harness 版本。当前 v1.2.0（2026-11-30）的已验证精确版本是 macOS Apple Silicon 上的 Harness `0.2.0-rc.2`、`0.2.1-rc.2`、`0.2.2-rc.5`。其他 `0.2` 系列必须由本机兼容检查器确认关键接入代码及前端资源指纹与基线完全一致，并通过官方检查；变化、缺文件、未知系列均停止自动恢复。不得手改基线以消除拒绝，也不扩大 canonical peer 范围或授予兼容豁免。未来版本的模拟验证不能表述为实际新版全功能验收。
2. 首次部署依次执行 `./run.sh setup`、`./run.sh install`、`./run.sh start`。安装前原生 Harness 必须已打开过一次并正常完全退出；遇到正在运行的任务，请先让用户保存，不能强制终止。安装成功默认开启自动检查；不需要时使用 `./run.sh install --no-auto`，或安装后 `./run.sh auto disable`。自动恢复也必须等待正常退出；不能为了恢复皮肤强行杀进程。
3. 当前源码预装的 8 个启动画面、6 套皮肤、4 个桌宠及音轨均在项目内，不需要额外申请美化 API Key。v1.1.1 包含莱茵风格与 550C 两个新启动预设，以及内置长视频完整播放修复。可用 `shasum -a 256 -c assets/SHA256SUMS` 校验素材；不要遗漏 MP4、PNG、SVG 或将其变成外链占位。
4. 工具箱入口为原生账号菜单 → 设置 → 美化工具箱。独立桌宠运行 `./run.sh pet`，不会启动 Harness 后端。首次安装准备仍按 README 完成。
5. 用户设置、导入的自定义素材、安装备份、账号与会话不属于公开源码。不要提交 `.local/`、`.runtime/`、`.upstream/`、`node_modules/`、密钥或私人截图。不要修改签名应用。
6. v1.1.0 的「添加启动画面」支持本地 MP4（最多 50 MiB、120 秒，要求普通非碎片化 H.264 MP4，推荐 AAC 音轨），同时保留单张 5 MiB 的图片导入。视频使用本地副本、生成海报并完整播放；不要把用户导入的私有视频提交到仓库。详见 `docs/自定义内容.md`。更新前正常退出 Harness 与旧桌宠；自定义素材库从格式 1 自动迁移为格式 2，禁止手改版本号降级或让旧程序覆盖新配置。
7. 改代码后执行 `./run.sh build` 与合适的测试；说明实际执行结果和未验证范围，不将预览或模拟页面当作真实 Harness 验收。
8. 自动检查命令为 `./run.sh auto enable|disable|status|check|repair`。后台每 30 秒检查变化；启用后 `./run.sh start` 会在打开应用前检查。Dock 直开不能保证当次立即恢复。工具箱底部展示开关与最近状态。用户在官方插件管理器主动停用或卸载后，不自动重新启用或安装；卸载命令先停服务。
9. `.local/managed-plugin/package.json` 只为通过检查的本机精确版本生成受管声明，代码与素材 symlink 回原项目。保留整个 `.local/` 与源码目录，不删除受管包当作清缓存。此机制不改签名应用、不重写仓库 peer 声明、不自动下载执行远端代码；仍经官方安装器、文件锁、备份和失败回滚。

v1.2.0 保留 v1.1.3 的 `0.2.2-rc.5` 适配及新版主区域 `centerCol` 壁纸修复。背景选择器适配嵌套主面板，保留主题及框架直接子层范围限定；必须检查真实主区域，不能仅以入口恢复或预览正常作为验收。官方 pnpm 继续使用 `Contents/Resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs`，旧版路径作为回退。本次不改变自定义素材库格式。更新前正常退出 Harness 和桌宠，在原项目目录执行 `git pull --ff-only`、`./run.sh setup`、`./run.sh install`、`./run.sh start`，保留全部 `.local/` 数据。当前 `0.2.2-rc.5` 实机只读探测已通过，其他本轮结果以 `docs/验证报告.md` 的对应记录为准。

发布地址：https://github.com/cyberdaddyleo/deepseek-meihuaqi
详细来源及素材许可范围见 `THIRD_PARTY_NOTICES.md`。
