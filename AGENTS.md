# AI 部署入口

本仓库是原生 DeepSeek Harness 的本地美化插件和独立桌宠，不是另一套聊天客户端。

1. 先读 `README.md` 与 `docs/AI部署提示词.md`，检查实际系统、CPU、Node 和官方 Harness 版本。已验证范围是 macOS Apple Silicon、Harness 0.2.0-rc.2；不要宣称其他版本兼容，也不要绕过安装器检查。
2. 首次部署依次执行 `./run.sh setup`、`./run.sh install`、`./run.sh start`。安装前原生 Harness 必须已打开过一次并正常完全退出；遇到正在运行的任务，请先让用户保存，不能强制终止。
3. 当前源码预装的 8 个启动画面、6 套皮肤、4 个桌宠及音轨均在项目内，不需要额外申请美化 API Key。v1.1.1 包含莱茵风格与 550C 两个新启动预设，以及内置长视频完整播放修复。可用 `shasum -a 256 -c assets/SHA256SUMS` 校验素材；不要遗漏 MP4、PNG、SVG 或将其变成外链占位。
4. 工具箱入口为原生账号菜单 → 设置 → 美化工具箱。独立桌宠运行 `./run.sh pet`，不会启动 Harness 后端。首次安装准备仍按 README 完成。
5. 用户设置、导入的自定义素材、安装备份、账号与会话不属于公开源码。不要提交 `.local/`、`.runtime/`、`.upstream/`、`node_modules/`、密钥或私人截图。不要修改签名应用。
6. v1.1.0 的「添加启动画面」支持本地 MP4（最多 50 MiB、120 秒，要求普通非碎片化 H.264 MP4，推荐 AAC 音轨），同时保留单张 5 MiB 的图片导入。视频使用本地副本、生成海报并完整播放；不要把用户导入的私有视频提交到仓库。详见 `docs/自定义内容.md`。更新前正常退出 Harness 与旧桌宠；自定义素材库从格式 1 自动迁移为格式 2，禁止手改版本号降级或让旧程序覆盖新配置。
7. 改代码后执行 `./run.sh build` 与合适的测试；说明实际执行结果和未验证范围，不将预览或模拟页面当作真实 Harness 验收。

发布地址：https://github.com/cyberdaddyleo/deepseek-meihuaqi
详细来源及素材许可范围见 `THIRD_PARTY_NOTICES.md`。
