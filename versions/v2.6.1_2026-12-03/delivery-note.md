# 版本 2.6.1 交付说明

- 版本号：2.6.1
- 日期：2026-12-03
- 类型：小修/微调
- 父版本：v2.6.0
- 页面数据快照（updated_at）：2026-12-03 16:16

## 本次修改内容
云端任意失败均回退发布映射；删除历史DEMO缓存；供应商/采购员SPU下钻列序改为SPU、物料名称、待下单量；SPU改21px细框纯文字，全站同步。

## 修改原因
刷新后出现1246条误判未匹配，根因是非origin云端错误只落5条DEMO；灰底标签挤占列宽导致数字显小。

## 影响范围
console/index.html、headless_test.js、CHANGELOG.md、docs/交付文档.md；未改数据口径；本地发布包已同步。

## 本版本留存的完整文件
- console/index.html（采购管理台完整页面）
- console/logo-vayi.png、console/logo-mark.png（品牌图）
- index.template.html（源模板，build.py 的输入；改 index.html 无效，必须改它）

## 可恢复说明
1. **直接看当时效果**：双击本目录 `index.html`（含内联数据，零依赖）；管理台打开 `console/index.html`。
2. **回滚线上**：`git checkout v2.6.1` 后重新发布，或把本目录文件覆盖回 `supply-dashboard/`。
3. **回滚源码**：`git tag` 已打 `v2.6.1`，可 `git checkout v2.6.1` 或 `git revert` 对应提交。
4. **恢复数据**：本目录页面的内联数据即当时快照；源表历史在 `git log -- src/`。
