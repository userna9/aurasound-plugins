# AuraSound 独立音源插件仓库 (`aurasound-plugins`)

这是属于你自己的 **AuraSound / QPlayer ABI 1.0** 独立插件目录与自动签名发布仓库，彻底摆脱对第三方仓库生存状态的依赖。

## 目录结构
- `catalog.json`：插件目录清单（供 `AuraSound` App 的「官方目录 → 自有目录 URL」读取）
- `keys/publisher-p256.pub.b64`：你的 **ECDSA P-256 公钥**（私钥严格本地离线保存，严禁提交）
- `plugins/subsonic-navidrome/`：开箱即用的自托管 **Navidrome / Subsonic / Airsonic / Gonic** 无损音乐服务器插件（MIT）
- `plugins/plugin-template/`：自定义 ABI 1.0 插件开发模板
- `dist/`：已通过 SHA-256 清单与 P-256 ECDSA 签名的 `.qplug` 发行包
- `scripts/pack-and-sign.mjs`：零依赖打包 + SHA-256 + P-256 DER 签名脚本
- `scripts/health-check.mjs`：零依赖目录与签名完整性巡检脚本
- `.github/workflows/build-and-release.yml`：打 tag 自动打包签名发布 Release
- `.github/workflows/daily-health-check.yml`：每日凌晨自动巡检目录链接与签名有效性

## 3 步上线到你的 GitHub 仓库
1. 在 GitHub 新建一个公开仓库 `aurasound-plugins`，把 `catalog.json` 中的 `YOUR_GITHUB_USERNAME` 替换成你的 GitHub 用户名。
2. 推送本仓库：
   ```bash
   git init
   git add .
   git commit -m "chore: init independent aurasound-plugins catalog"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/aurasound-plugins.git
   git push -u origin main
   ```
3. （可选）在 GitHub 仓库 **Settings → Secrets and variables → Actions** 添加名为 `AURASOUND_SIGNING_PRIVATE_KEY` 的 Secret，粘贴本机私钥内容（`C:\Users\23254\.aurasound-signing\aurasound-publisher-p256-private.pem`），之后打 `v1.0.1` 等 tag 即可自动构建签名并发布 Release。

## 在 AuraSound App 中接入
打开 **设置 → 外部音源插件 → 导入 / 管理 → 官方目录**，在顶部「自有目录 URL」填入：
```text
https://raw.githubusercontent.com/<你的用户名>/aurasound-plugins/main/catalog.json
```
点击 **保存并刷新**，即可从你自己的 GitHub 仓库拉取并验签安装（你的公钥 `aurasound-owner` 已内置进 App）。

## 本地打包与巡检
```bash
node scripts/pack-and-sign.mjs plugins/subsonic-navidrome --key "C:\Users\23254\.aurasound-signing\aurasound-publisher-p256-private.pem"
node scripts/health-check.mjs
```

> 合规声明：本仓库仅托管原创、MIT 授权或用户自有服务器协议的合法插件；请勿将私钥或任何绕过 DRM / 破解付费权限的工具提交至公开仓库。
