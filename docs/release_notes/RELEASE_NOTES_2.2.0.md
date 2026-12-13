# Dragger 2.2.0 Release Notes

2026-12-13

## 中文

最低 Obsidian 版本保持为 **1.13.0**，支持桌面和移动端。

### 新增

- **拖到其他笔记**：可将一个或多个块拖到编辑器中的内部链接、侧边栏与文件浏览器里的笔记上。链接按源笔记位置解析，支持 Wikilink 与 Markdown 链接；打开的笔记通过实时编辑器写入，关闭的笔记先保存目标再删除源块。外部目标在拖拽时高亮，部分失败会给出警告。[#74](https://github.com/Ariestar/obsidian-dragger/pull/74)
- **原生多选拖拽**：直接拖拽编辑器原生选区可移动多个块。[#74](https://github.com/Ariestar/obsidian-dragger/pull/74)
- **修饰键拖拽**：按住 `Ctrl` / `Command` 拖动列表项时只移动当前行，不带子项；按住 `Alt` / `Option` 时复制块而不是移动；两者可组合。[#121](https://github.com/Ariestar/obsidian-dragger/pull/121)
- **块类型胶囊手柄**：手柄显示块类型徽标，并与折叠指示对齐；块菜单动作可排序、可开关，新增复制块 ID 与复制块链接命令。[#120](https://github.com/Ariestar/obsidian-dragger/pull/120)
- **更多块类型**：支持全部 13 种官方 Callout（含对应 Lucide 图标）、Mermaid 图表和 Obsidian 注释块（`%%`）。注释块作为原子多行块处理，不会逐行拆分，也不允许拖入其中。[#122](https://github.com/Ariestar/obsidian-dragger/pull/122)

### 改进

- **Drop gaps 放置模型**：块落在块与块之间的空隙，空行由引擎写入，指示线出现在块实际写入的位置。[#132](https://github.com/Ariestar/obsidian-dragger/pull/132)
- **输入性能**：列表缩进步长改在 CodeMirror 的 measure 阶段读取，避免每次输入触发同步样式重算。[#131](https://github.com/Ariestar/obsidian-dragger/pull/131)

### 依赖

- 更新至 `md-dragger 3.0.0`，发布构建使用 lockfile 固定的 npm 包。

## English

Requires **Obsidian 1.13.0 or later**, with desktop and mobile support.

### Added

- **Drop onto other notes**: Drag one or more blocks onto internal links in the editor, sidebar favorites, or notes in the File Explorer. Links resolve relative to the source note and support both wikilinks and Markdown links; open notes receive edits through their live editor, while closed notes are saved before the source block is removed. External targets are highlighted during the drag, with a warning when a move is only partially completed. [#74](https://github.com/Ariestar/obsidian-dragger/pull/74)
- **Native multi-select drag**: Drag a native editor selection to move several blocks at once. [#74](https://github.com/Ariestar/obsidian-dragger/pull/74)
- **Modifier keys**: Hold `Ctrl` / `Command` while dragging a list item to move only that line without its children; hold `Alt` / `Option` to copy blocks instead of moving; combine both for single-line copies. [#121](https://github.com/Ariestar/obsidian-dragger/pull/121)
- **Block type capsule handle**: The handle renders a block type badge aligned with fold indicators; block menu actions are reorderable and toggleable, with new copy-block-ID and copy-block-link commands. [#120](https://github.com/Ariestar/obsidian-dragger/pull/120)
- **More block types**: All 13 official Obsidian callouts (with matching Lucide icons), Mermaid diagrams, and Obsidian comment blocks (`%%`). Comment blocks are treated as atomic multi-line blocks, preventing line-by-line splits and drops inside them. [#122](https://github.com/Ariestar/obsidian-dragger/pull/122)

### Improved

- **Drop gaps**: Blocks land in the gaps between blocks, blank lines are written by the engine, and the drop indicator sits where the block is written. [#132](https://github.com/Ariestar/obsidian-dragger/pull/132)
- **Typing performance**: The list indent step is read during CodeMirror's measure phase, avoiding a synchronous style recalculation on every input. [#131](https://github.com/Ariestar/obsidian-dragger/pull/131)

### Dependencies

- Upgrade to `md-dragger 3.0.0`; release builds consume the lockfile-pinned npm package.
