# 在 Herdr 本机交互终端中按模板启动 harness。
if [[ -n ${HC_TERMINAL_ID:-} ]]; then
  typeset -gU path
  path=("${${(%):-%N}:A:h}/bin" $path)
fi
