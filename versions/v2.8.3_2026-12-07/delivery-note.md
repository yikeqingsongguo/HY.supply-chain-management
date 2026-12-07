# 版本 2.8.3 交付说明

- 版本号：2.8.3
- 日期：2026-12-07
- 类型：小修/微调
- 父版本：v2.8.2
- 页面数据快照（updated_at）：2026-12-07 10:01

## 本次修改内容
iframe加版本号，console加no-cache meta，确保补录清理逻辑上线即生效。

## 修改原因
用户反馈补录填写后仍不消失，线上HTML已更新但iframe缓存旧页。

## 影响范围
index.template.html、index.html、console/index.html、CHANGELOG、交付文档；不改数据口径。

## 本版本留存的完整文件
- console/index.html（采购管理台完整页面）
- console/logo-vayi.png、console/logo-mark.png（品牌图）
- index.template.html（源模板，build.py 的输入；改 index.html 无效，必须改它）

## 可恢复说明
1. **直接看当时效果**：双击本目录 `index.html`（含内联数据，零依赖）；管理台打开 `console/index.html`。
2. **回滚线上**：`git checkout v2.8.3` 后重新发布，或把本目录文件覆盖回 `supply-dashboard/`。
3. **回滚源码**：`git tag` 已打 `v2.8.3`，可 `git checkout v2.8.3` 或 `git revert` 对应提交。
4. **恢复数据**：本目录页面的内联数据即当时快照；源表历史在 `git log -- src/`。
