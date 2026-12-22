# Dragger 2.3.0 Release Notes

2026-12-22

## 中文

最低 Obsidian 版本保持为 **1.13.0**，支持桌面和移动端。

### 新增

- **简化手柄外观**：设置 → 外观新增“显示胶囊手柄”开关（默认开启）。关闭后移除胶囊背景、边框与块类型徽标，只保留简洁的手柄图标。[#148](https://github.com/Ariestar/obsidian-dragger/pull/148)

### 修复

- **表格单元格编辑**：嵌套表格单元格编辑器（`.cm-table-widget` / `.table-cell-wrapper`）内不再绘制拖拽手柄或占用 gutter，避免干扰单元格内编辑。[#142](https://github.com/Ariestar/obsidian-dragger/pull/142)
- **RTL 笔记手柄位置**：修复从右到左布局下拖拽手柄遮挡文本的问题。[#143](https://github.com/Ariestar/obsidian-dragger/pull/143)
- **移动端 gutter 间距**：恢复移动端拖拽手柄所需的 gutter 空间与内边距。[#145](https://github.com/Ariestar/obsidian-dragger/pull/145)
- **折叠状态保持**：移动列表项时保留折叠状态。[#144](https://github.com/Ariestar/obsidian-dragger/pull/144)
- **移动端选择锁定**：关闭移动端长按拖拽时正确移除选择锁定。

### 依赖与维护

- 更新至 `md-dragger 3.2.0`。
- 依赖安装改用官方 npm registry，修复社区插件源码审核的依赖安装失败。
- 清理冗余的宿主层与重复规则，明确 platform / plugin 分层边界。[#149](https://github.com/Ariestar/obsidian-dragger/pull/149)

## English

Requires **Obsidian 1.13.0 or later**, with desktop and mobile support.

### Added

- **Simple handle appearance**: Settings → Appearance adds a “Show capsule handle” toggle (on by default). Turning it off removes the capsule background, border, and block type badge, leaving the plain handle icon. [#148](https://github.com/Ariestar/obsidian-dragger/pull/148)

### Fixed

- **Table-cell editing**: Nested table-cell editors (`.cm-table-widget` / `.table-cell-wrapper`) no longer render drag handles or reserve gutter space, avoiding interference with editing inside table cells. [#142](https://github.com/Ariestar/obsidian-dragger/pull/142)
- **RTL handle position**: Fixed drag handles covering text in right-to-left notes. [#143](https://github.com/Ariestar/obsidian-dragger/pull/143)
- **Mobile gutter spacing**: Restored the gutter room and padding needed by drag handles on mobile. [#145](https://github.com/Ariestar/obsidian-dragger/pull/145)
- **Preserve collapsed state**: Moving list items now preserves their collapsed state. [#144](https://github.com/Ariestar/obsidian-dragger/pull/144)
- **Mobile selection lock**: Removing the selection lock when long-press drag is disabled.

### Dependencies & Maintenance

- Upgrade to `md-dragger 3.2.0`.
- Switched dependency installation to the official npm registry, fixing dependency installation during community plugin source review.
- Removed redundant host layers and duplicated rules, and enforced the platform / plugin boundary. [#149](https://github.com/Ariestar/obsidian-dragger/pull/149)
