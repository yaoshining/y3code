# Y3 Code 正式发布

普通 PR 和 main push 跑基于变更的检查；只有源仓库的正式 Git tag（vMAJOR.MINOR.PATCH）在 main 的提交上才跑全量质量门禁、六桌面打包、Android 与发布。无 nightly、定时全平台构建，也不从 main 自动发版。手动运行 Y3 formal release 只验 tag 形状、版本日志和目标矩阵，不签名、打包、发版或同步。签名资源只在正式构建使用。

## 发布前

- 提交并审核 docs/operations/y3-release-notes.md 中的版本条目；从 main 的该提交创建 tag。不要复用或改动已有 tag，不能用低于已发布正式版本的 tag。
- 现有预览包与正式包不是同一版本序列；预览版 0.1.16 不会自动降到首个正式版 0.1.0。用户可以继续使用现有预览版。若要切换，先退出、备份 Y3 应用配置与本地数据，另行验收同一份数据能否兼容正式版后才手工迁移；不删除原应用数据，也不打开 updater 的降级开关。
- 延用现有桌面打包工具与签名键名： macOS 的 Developer ID / App Store Connect 公证 / 现有 Y3 provisioning profile、APPLE_TEAM_ID（仓库 Variable）、CLERK_PASSKEY_RP_DOMAINS（对应 Y3 实际认证域名）以及 Windows Azure Trusted Signing 需要已配置。缺项阻断正式发布，不退回未签名包。不新增订阅、自托管 runner 或付费 EAS 构建。
- 若 Y3 使用自有云登录或中继服务，配置现有公共客户端参数 CLERK_PUBLISHABLE_KEY、CLERK_JWT_TEMPLATE、CLERK_CLI_OAUTH_CLIENT_ID 和 Y3_RELAY_URL / Y3_HOSTED_APP_URL（可选仓库 Variables），不回退至上游账号、中继或域名。
- Android 采用 apps/mobile（不是上游 Nitro trial），实际旧 APK 证实 application ID 为 io.github.yaoshining.y3code、versionName 2.4.0、versionCode 1，签名证书为 Android Debug。这个样本不证明所有安装的最高版本码，也不是正式签名。正式发版首要确认已有设备版本码上限，并经授权配置生产签名；不能拿 debug key 作为正式发布密钥。
- 首次 Android 迁移：旧 debug APK 不能原地升级至不同证书签名的同 ID 正式 APK。由用户先备份/导出能保存的配置、确认服务器侧会话与配对恢复途径，在验收后自主卸载旧 APK、安装正式 APK 并重新配对。未验收的客户端数据不会承诺保留；不自动卸载或清空数据。之后始终使用同一生产签名。
- 配置 Variables：Y3_ANDROID_CERT_SHA256（生产签名证书 SHA-256，大写或小写 64 位、不带冒号）、Y3_ANDROID_VERSION_CODE_BASE（固定且高于所有旧 APK）；然后版本号单调递增，严禁重置 baseline。Secrets：Y3_ANDROID_KEYSTORE_BASE64、Y3_ANDROID_KEYSTORE_PASSWORD、Y3_ANDROID_KEY_ALIAS、Y3_ANDROID_KEY_PASSWORD。未配置或签名不匹配即阻断正式发布。
- iOS 现有配置指向上游 App Store Connect，未验收 Y3 Apple Team、正式应用标识和可用签名／分发；HarmonyOS Mate TV 只有 DevEco 模拟器／设备调试构建，无正式 CI 签名／分发。因此两项不纳入此正式公开矩阵，不上传 IPA 或未签名 HAP。Windows 继续使用当前仓库原生 Windows 安装配方，不声明已打包单独的 Linux WSL runtime。

## 发布和官网

每个打包产物附同一 tag 的 commit、版本和目标校验。任一平台、签名、updater manifest 或 checksum 不对，不公开。只有所有产物先上传至同一 GitHub draft 并校验后才转公开。首次发布的稳定入口：

- GitHub 下载目录：https://github.com/yaoshining/y3code/releases/latest
- SHA-256：https://github.com/yaoshining/y3code/releases/latest/download/SHA256SUMS
- 版本/下载 JSON：https://github.com/yaoshining/y3code/releases/latest/download/version.json
- 官网：https://y3code.softeehub.com/

公开成功后用 Y3_WEBSITE_SYNC_TOKEN（仅目标官网仓库的 repository_dispatch 所需权限）通知 yaoshining/y3code-website。官网接收流程重新验证发布后提交静态元数据，由官网现有部署渠道上线。通知失败可重跑失败的同步 job，不重发安装包或覆盖公开 release。如果公开已成功但最终状态读取失败，重跑失败的 publish job 会只读核对同一 latest tag、全部资产摘要和实际元数据，不覆盖任何公开资产，然后继续网站同步。首次需配置官网写入权限、部署触发并验收线上版本与日志。
