状态: active
创建: 2026-11-14
最后更新: 2026-11-30
关联: ../../README.md, ../layouts/agents-order.md

# 安装与恢复

安装前运行 `herdr-app status`，记下原布局名。如果已有自定义配置，在终端执行以下命令，并保留输出的备份目录路径。

```bash
backup_dir=$(mktemp -d ~/.config/herdr-app-backup.XXXXXX)
cp -Rp ~/.config/herdr-app/. "$backup_dir/"
echo "$backup_dir"
```

随后按[快速开始](../../README.md#快速开始)安装。若切换后出现错误，运行 `herdr-app status` 查看 `errors`，确认布局 JSON 与 mod 均已复制到 `~/.config/herdr-app/` 的对应子目录。

要恢复安装前已有的布局和组件，在同一终端执行以下命令。重新打开终端时，先把 `backup_dir` 设为上面保存的路径。

```bash
rsync -a "$backup_dir/mods/" ~/.config/herdr-app/mods/
rsync -a "$backup_dir/layouts/" ~/.config/herdr-app/layouts/
```

然后用 `herdr-app do layout.switch --name 原布局名` 切回记录的布局，并运行 `herdr-app status` 确认。恢复命令会覆盖同名文件，安装时新增的文件会保留。
