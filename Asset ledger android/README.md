# 投资账本 3.1.8.2 · 安卓完整工程

- 应用 ID 为 `app.assetledger.wallet`，版本号为 3.1.8.2，versionCode 为 45。
- 最低系统版本为 Android 7.0（API 24）。界面和本机 OCR 依赖较新的 Android System WebView。
- 旧版 2.4.5 的应用 ID 为 `app.assetledger.mobile`。新安装包采用独立 ID 和新签名。Java 命名空间仍为 `app.assetledger.mobile`。
- 旧原生 Java 工程未找回。本工程从原安装包的原生代码及 XML 恢复并整理 Java 源码，重建工程结构和构建配置，再将网页 2.4.13 与安卓离线接口整合。源文件中的注释及局部变量名不保证与最初版本相同。

## 安装和账本迁移

已安装同签名 2.4.6 至 3.0.0「投资账本」的用户可直接覆盖升级，无需卸载或重新导入。以下步骤仅用于从 2.4.5「资产账本」迁移。

1. 请保留旧版「资产账本」。先保存未提交的金额，再进入设置，导出 JSON 备份。
2. 安装「投资账本」。新版与旧版可同时保留。新应用不会自动读取旧应用私有数据。
3. 在新版「设置」中选择「导入备份」，选择旧版导出的 JSON。导入将替换新版当前账本，请在开始新记账之前进行。
4. 核对总额、各分类、具体资产和动账记录。联网 API 密钥由原生系统单独加密保存，请在新应用设置中重新配置。
5. 别在确认迁移完成前删除旧版和备份。

## 工程结构

- `app/src/main/java/app/assetledger/mobile/LedgerActivity.java` 管理 WebView、选图、导出、密钥设置和本地通道。
- `KeyVault.java` 使用设备 AndroidKeyStore 加密保存模型密钥。它与发布 APK 的签名密钥库相互独立。
- `ReviewTransport.java` 提供受限的模型请求、取消和并发控制。
- `app/src/main/assets/ledger/` 包含界面、识别逻辑、OCR 引擎、中文和英文语言包、模型适配模块及许可文件。
- `app/src/main/res/` 和 `AndroidManifest.xml` 包含图标、主题、名称和权限。
- 工程不含真实模型 API 密钥、用户账本、签名私钥或签名密码。请将签名资料独立保存。

## 通过 Android Studio 构建

完整解压后，使用 Android Studio 打开本文件所在目录。使用 JDK 17 或 21，安装 Android SDK Platform 35 和 Build Tools 35.0.0。首次同步 Gradle 8.9 和 Android Gradle Plugin 8.7.3 需要联网。

可通过 Build 菜单的 Generate Signed Bundle / APK 选择 APK，选择另存的密钥库和别名，按提示填写密码，选择 release。请保留该包名并沿用 2.4.6 的签名。后续发布请递增 app/build.gradle 中的 versionCode，并同步修改 versionName 和更新日志。安装包以「投资账本-版本号.apk」命名，版本号自动读取 versionName。

命令行可在本机设置 LEDGER_KEYSTORE（密钥库绝对路径）、LEDGER_STORE_PASSWORD 和可选的 LEDGER_KEY_ALIAS、LEDGER_KEY_PASSWORD。运行 `./gradlew :app:assembleRelease`，Windows 使用 `gradlew.bat :app:assembleRelease`。未配置密钥时，命令行 release 为未签名包。不要用调试签名覆盖发行版。

## 使用本次打包脚本

本次打包还提供一条独立于 Gradle 的构建路径。需要 Python 3.10 或以上、完整 JDK 17 或 21 和上述 Android SDK。确保 java 可用，在本文件所在目录执行以下命令，替换本机路径。

```sh
python3 tools/assemble.py --sdk "/path/to/Android/Sdk" --keystore "/path/to/投资账本.keystore"
```

Windows 可以用 `py` 代替 `python3`。没有设置 LEDGER_STORE_PASSWORD 时由 apksigner 在本机提示输入。脚本读取 app/build.gradle 中的版本与应用 ID，编译 Java、资源和 DEX，打包并签名，再校验签名与文件内容。默认输出 `build/投资账本-3.1.8.2.apk`。若文件已存在，请先备份或用 `--output` 另选输出路径。本脚本针对当前无第三方原生依赖的工程，添加原生依赖时请改用 Gradle。

## 版本维护

更新网页资源时保留安卓专用的 offline-runtime.mjs、review-worker.mjs、stock-style.mjs 和 index.html 末尾的离线模块加载标记。请勿直接用网页端目录覆盖安卓 assets。
