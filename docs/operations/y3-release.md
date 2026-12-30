# Y3 Code 正式发布

普通 PR 和 main push 跑基于变更的检查；只有源仓库的正式 Git tag（vMAJOR.MINOR.PATCH）在 main 的提交上才跑全量质量门禁、六桌面打包、Android 与发布。无 nightly、定时全平台构建，也不从 main 自动发版。手动运行 Y3 formal release 只验 tag 形状、版本日志和目标矩阵，不签名、打包、发版或同步。签名资源只在正式构建使用。

## 发布前

- 提交并审核 docs/operations/y3-release-notes.md 中的版本条目；从 main 的该提交创建 tag。不要复用或改动已有 tag，不能用低于已发布正式版本的 tag。
- 现有预览包与正式包不是同一版本序列；预览版 0.1.16 不会自动降到首个正式版 0.1.0。用户可以继续使用现有预览版。若要切换，先退出、备份 Y3 应用配置与本地数据，另行验收同一份数据能否兼容正式版后才手工迁移；不删除原应用数据，也不打开 updater 的降级开关。
- 每个正式版本必须在 `docs/operations/y3-release-signing.json` 固定签名模式，不能依靠凭据缺失自动降级。0.1.0 采用 `oss`：macOS 现有 ad-hoc 签名（非 Developer ID，未经 Apple 公证），Windows 以项目专用长期自签 Authenticode 证书签名（固定发布者 CN=Y3 Code Open Source，非系统受信任发布者），Linux 使用 AppImage 和 SHA-256，Android 仍必须用专用长期 release keystore 签名。在同一正式 release 中两种 Windows 架构的证书 SHA-256 必须一致。
- OSS Windows 仓库 Secrets 为 Y3_WINDOWS_SIGNING_PFX_BASE64、Y3_WINDOWS_SIGNING_PFX_PASSWORD；Variable 为 Y3_WINDOWS_CERT_SHA256。密钥只能在已授权的安全凭据库留存加密备份、正式 runner 临时持有。CI 只在 GitHub-hosted Windows 临时 runner 导入项目签名私钥到 My 证书库；使用无UI WinVerifyTrust 校验实际PE签名和指纹，只接受正确签名的预期自签链不受信任错误，拒绝篡改及其他错误。测试/签名完毕删除证书和私钥，runner 和用户都不添加根信任证书。
- 后续可显式选 `trusted`：macOS 的 Developer ID / App Store Connect 公证 / 现有 Y3 provisioning profile、APPLE_TEAM_ID（仓库 Variable，或 Secret fallback）、CLERK_PASSKEY_RP_DOMAINS（对应 Y3 实际认证域名），Windows Azure Trusted Signing。缺项阻断该模式的正式发布，不回退 OSS。不新增订阅、自托管 runner 或付费 EAS 构建。正式包的 manifest 只记录实测签名类型、证书公开指纹、是否 OS 信任及 macOS 公证结果，不记录私钥。
- 若 Y3 使用自有云登录或中继服务，配置现有公共客户端参数 CLERK_PUBLISHABLE_KEY、CLERK_JWT_TEMPLATE、CLERK_CLI_OAUTH_CLIENT_ID 和 Y3_RELAY_URL / Y3_HOSTED_APP_URL（可选仓库 Variables），不回退至上游账号、中继或域名。
- Android 采用 apps/mobile（不是上游 Nitro trial），实际旧 APK 证实 application ID 为 io.github.yaoshining.y3code、versionName 2.4.0、versionCode 1，签名证书为 Android Debug。这个样本不证明所有安装的最高版本码，也不是正式签名。正式发版首要确认已有设备版本码上限，并经授权配置生产签名；不能拿 debug key 作为正式发布密钥。
- 首次 Android 迁移：旧 debug APK 不能原地升级至不同证书签名的同 ID 正式 APK。由用户先备份/导出能保存的配置、确认服务器侧会话与配对恢复途径，在验收后自主卸载旧 APK、安装正式 APK 并重新配对。未验收的客户端数据不会承诺保留；不自动卸载或清空数据。之后始终使用同一生产签名。
- 配置 Variables：Y3_ANDROID_CERT_SHA256（生产签名证书 SHA-256，大写或小写 64 位、不带冒号）、Y3_ANDROID_VERSION_CODE_BASE（固定为 1000000000；已知旧 debug APK 的 code 为 1，未联网设备上的全部历史安装码仍不能断言）。0.1.0 的 versionCode 为 1000001000；后续版本由 base + major×1000000 + minor×1000 + patch 单调递增，严禁重置 baseline。异签名旧 debug APK 无法覆盖，不因版本码较大而改变。Secrets：Y3_ANDROID_KEYSTORE_BASE64、Y3_ANDROID_KEYSTORE_PASSWORD、Y3_ANDROID_KEY_ALIAS、Y3_ANDROID_KEY_PASSWORD。未配置或签名不匹配即阻断正式发布。
- iOS 自签开发者源码构建与 HarmonyOS MateTV 未签名开发者 HAP 独立于七平台正式矩阵。不要使用上游 Apple Team/ASC 身份或其他应用的华为证书，不把未经设备匹配签名的 HAP/IPA 宣称为可直接安装，不在已经公开的正式 Release 后补写其 manifest 或修改资产。独立开发者制品须记录实际 source commit、包 ID、编译目标、版本、SHA-256 和是否签名/实机验证；官网只链接实际已验证的独立开发者制品及自签说明。Windows 继续使用当前仓库原生 Windows 安装配方，不声明已打包单独的 Linux WSL runtime。

## 发布和官网

每个打包产物附同一 tag 的 commit、版本、目标和验签状态。macOS 实际 DMG 内 app 与更新 ZIP 都验证签名，Windows 安装 EXE 验证 Authenticode 证书，Android APK 验证非 debug 签名、证书 SHA-256、包 ID 与安装码。任一平台、签名、updater manifest 或 checksum 不对，不公开。只有所有产物先上传至同一 GitHub draft 并校验后才转公开。首次发布的稳定入口：

- GitHub 下载目录：https://github.com/yaoshining/y3code/releases/latest
- SHA-256：https://github.com/yaoshining/y3code/releases/latest/download/SHA256SUMS
- 版本/下载 JSON：https://github.com/yaoshining/y3code/releases/latest/download/version.json
- 官网：https://y3code.softeehub.com/

公开成功后用 Y3_WEBSITE_SYNC_TOKEN（仅目标官网仓库的 repository_dispatch 所需权限）通知 yaoshining/y3code-website。官网接收流程重新验证发布后提交静态元数据，由官网现有部署渠道上线。通知失败可重跑失败的同步 job，不重发安装包或覆盖公开 release。如果公开已成功但最终状态读取失败，重跑失败的 publish job 会只读核对同一 latest tag、全部资产摘要和实际元数据，不覆盖任何公开资产，然后继续网站同步。首次需配置官网写入权限、部署触发并验收线上版本与日志。

## 安装与签名迁移

OSS 首发保留正常开源安装包下载。macOS 首次打开可能出现 Gatekeeper 提示，Windows 可能出现 SmartScreen/Smart App Control 或组织安全策略限制。仅使用官方发布页并核对 SHA-256，不建议关闭系统级安全防护或导入自签根证书；受管设备由管理员决定是否允许安装。Windows 更新保留 Authenticode 验签和固定发布者检查，不绕过系统信任；自签包在未信任的客户端可能无法通过自动更新验签。未公证的 macOS 或 Windows 自签包如自动更新拒绝，应从正式 Release 手工安装并保留应用数据。由 OSS 转向 Developer ID/Azure 亦须先验证升级与数据迁移，不伪称原签名有公开信任，不打开自动降级开关。Android 始终保留同一个专用 release keystore 和安全备份；丢失后同包名原地升级将受影响。
