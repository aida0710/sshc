package main

import (
	"fmt"
	"io"
	"sort"
	"strings"

	"sshc/internal/terminal"
)

// completionShell は、補完の雛形と、`sshc help <command> <Tab>` の候補を出す1行の書き方。
type completionShell struct {
	template       string
	helpActionLine func(command, actions string) string
}

var (
	bashCompletionShell = completionShell{template: bashCompletionTemplate, helpActionLine: func(command, actions string) string {
		return fmt.Sprintf("          %s) _sshc_complete_words %q ;;", command, actions)
	}}
	zshCompletionShell = completionShell{template: zshCompletionTemplate, helpActionLine: func(command, actions string) string {
		return fmt.Sprintf("          %s) _sshc_values '%s' ;;", command, actions)
	}}
	fishCompletionShell = completionShell{template: fishCompletionTemplate, helpActionLine: func(command, actions string) string {
		return fmt.Sprintf("complete -c sshc -f -n '__sshc_prefix help %s' -a '%s'", command, actions)
	}}
)

// renderCompletion は雛形の {{ACTIONS:<command>}} と {{HELP_ACTIONS}} を、clispec から
// 集めたアクション（cliActions）で埋める。アクションを持つコマンドを足せば、help の枝は
// 雛形を直さなくても増える。
func renderCompletion(shell completionShell) string {
	grammar := cliCompletionGrammar
	commands := make([]string, 0, len(cliActions))
	for command := range cliActions {
		commands = append(commands, command)
	}
	sort.Strings(commands)
	helpActionLines := make([]string, 0, len(commands))
	replacements := []string{
		"{{TOP_LEVEL}}", strings.Join(grammar.topLevel, " "),
		"{{HELP_TOPICS}}", strings.Join(grammar.helpTopics, " "),
		"{{ENCODINGS}}", strings.Join(grammar.encodings, " "),
		"{{WAIT_STATES}}", strings.Join(grammar.waitStates, " "),
		"{{TERMINAL_KEYS}}", strings.Join(terminal.KeyNames(), " "),
		"{{SERIAL_OPTIONS}}", strings.Join(grammar.serialOptions, " "),
		"{{TELNET_OPTIONS}}", strings.Join(grammar.telnetOptions, " "),
		"{{SFTP_OPTIONS}}", strings.Join(grammar.sftpOptions, " "),
		"{{SFTP_SETTINGS_OPTIONS}}", strings.Join(grammar.sftpSettingsOptions, " "),
	}
	for _, command := range commands {
		actions := strings.Join(cliActions[command], " ")
		replacements = append(replacements, "{{ACTIONS:"+command+"}}", actions)
		helpActionLines = append(helpActionLines, shell.helpActionLine(command, actions))
	}
	replacements = append(replacements, "{{HELP_ACTIONS}}", strings.Join(helpActionLines, "\n"))
	return strings.NewReplacer(replacements...).Replace(shell.template)
}

// 補完候補は生成時に設定へ焼き込まず、Tabを押した時点の `sshc ssh --list` を使う。
// Include先の追加やSync受信後にも、補完ファイルを作り直さず最新のaliasを表示するためである。
const bashCompletionTemplate = `# bash completion for sshc
_sshc_completion() {
  local current previous command candidate
  current="${COMP_WORDS[COMP_CWORD]}"
  previous=""
  if (( COMP_CWORD > 0 )); then
    previous="${COMP_WORDS[COMP_CWORD-1]}"
  fi
  command="${COMP_WORDS[1]}"

  # compgen -W expands each word of its list as the shell would, command
  # substitution included, so aliases from ssh_config must never reach it.
  # Only the fixed words go through compgen -W; aliases are read one line at
  # a time without expansion and matched by prefix.
  _sshc_complete_words() {
    COMPREPLY=( $(compgen -W "$1" -- "$current") )
  }
  _sshc_complete_aliases() {
    COMPREPLY=()
    while IFS= read -r candidate; do
      [[ -z "$candidate" || "$candidate" != "$current"* ]] && continue
      COMPREPLY+=("$candidate")
    done < <(command sshc ssh --list 2>/dev/null)
    if [[ -n "$1" ]]; then
      COMPREPLY+=( $(compgen -W "$1" -- "$current") )
    fi
  }

  if (( COMP_CWORD == 1 )); then
    _sshc_complete_words "{{TOP_LEVEL}}"
    return
  fi

  case "$previous" in
    --encoding) _sshc_complete_words "{{ENCODINGS}}"; return ;;
    --data-bits) _sshc_complete_words "5 6 7 8"; return ;;
    --parity) _sshc_complete_words "none odd even mark space"; return ;;
    --stop-bits) _sshc_complete_words "1 1.5 2"; return ;;
    --flow) _sshc_complete_words "none rtscts xonxoff"; return ;;
    --dtr|--rts) _sshc_complete_words "on off"; return ;;
    --line-ending) _sshc_complete_words "none cr lf crlf"; return ;;
    --for) _sshc_complete_words "{{WAIT_STATES}}"; return ;;
    --script)
      COMPREPLY=()
      while IFS= read -r candidate; do COMPREPLY+=("$candidate"); done < <(compgen -f -- "$current")
      return
      ;;
  esac

  case "$command" in
    engine)
      _sshc_complete_words "--port --replace --background --help"
      ;;
    completion)
      if (( COMP_CWORD == 2 )); then _sshc_complete_words "bash zsh fish --help"; fi
      ;;
    ssh)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_aliases "--list --help"
      elif (( COMP_CWORD == 3 )) && [[ "${COMP_WORDS[2]}" != -* ]]; then
        _sshc_complete_words "--non-interactive"
      elif [[ "$previous" == "--non-interactive" ]]; then
        _sshc_complete_words "--"
      fi
      ;;
    info)
      if (( COMP_CWORD == 2 )); then _sshc_complete_aliases; else _sshc_complete_words "--json"; fi
      ;;
    sync)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:sync}} --json --help"
      else
        case "${COMP_WORDS[2]}" in
          push|pull) _sshc_complete_words "--force --json --help" ;;
          now) _sshc_complete_words "--json --help" ;;
          auto)
            if (( COMP_CWORD == 3 )); then _sshc_complete_words "on off --help"; else _sshc_complete_words "--json"; fi
            ;;
        esac
      fi
      ;;
    terminal)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:terminal}} --help"
      elif [[ "${COMP_WORDS[2]}" == "create" && "$COMP_CWORD" -eq 3 ]]; then
        _sshc_complete_words "shell ssh --help"
      elif [[ "${COMP_WORDS[2]}" == "create" && "${COMP_WORDS[3]}" == "ssh" && "$COMP_CWORD" -eq 4 ]]; then
        _sshc_complete_aliases
      elif (( COMP_CWORD == 3 )); then
        case "${COMP_WORDS[2]}" in
          list|profiles|waiting|snippets) _sshc_complete_words "--json --help" ;;
          restore) _sshc_complete_words "--list --discard --start-programs --json --help" ;;
          create|undo-close) _sshc_complete_words "--help" ;;
          *) _sshc_complete_words "self --help" ;;
        esac
      elif [[ "${COMP_WORDS[2]}" == "attach-image" && "$COMP_CWORD" -eq 4 ]]; then
        local candidate
        while IFS= read -r candidate; do COMPREPLY+=("$candidate"); done < <(compgen -f -- "$current")
      elif [[ "${COMP_WORDS[2]}" == "forward" && "$COMP_CWORD" -eq 4 ]]; then
        _sshc_complete_words "local remote dynamic"
      else
        case "${COMP_WORDS[2]}" in
          list|profiles|waiting|snippets|restore) _sshc_complete_words "--json --help" ;;
          show|programs|directory|attach-image|undo-close|reconnect|stop-reconnect|forward|stop-forward|retry-forward) _sshc_complete_words "--json" ;;
          close) _sshc_complete_words "--allow-undo --json" ;;
          conversation) _sshc_complete_words "--id --before --json" ;;
          move) _sshc_complete_words "--workspace --before --json" ;;
          create) if [[ "${COMP_WORDS[3]}" == "shell" && COMP_CWORD -ge 4 || "${COMP_WORDS[3]}" == "ssh" && COMP_CWORD -ge 5 ]]; then _sshc_complete_words "--workspace --directory --profile --json"; fi ;;
          rename) if (( COMP_CWORD == 4 )); then _sshc_complete_words "--auto"; else _sshc_complete_words "--json"; fi ;;
          read) if (( COMP_CWORD >= 4 )); then _sshc_complete_words "--cursor --limit --json"; fi ;;
          press) _sshc_complete_words "{{TERMINAL_KEYS}} --json" ;;
          send) if (( COMP_CWORD >= 4 )); then _sshc_complete_words "--text --snippet --no-enter --json"; fi ;;
          wait) if (( COMP_CWORD >= 4 )); then _sshc_complete_words "--for --timeout --json"; fi ;;
        esac
      fi
      ;;
    workspace)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:workspace}} --help"
      else
        case "${COMP_WORDS[2]}" in
          list) _sshc_complete_words "--json --help" ;;
          create) _sshc_complete_words "--hidden --json --help" ;;
          rename) _sshc_complete_words "--auto --json --help" ;;
          hide|unhide) _sshc_complete_words "--json --help" ;;
          move) _sshc_complete_words "--before --json --help" ;;
          delete) _sshc_complete_words "-y --yes --help" ;;
        esac
      fi
      ;;
    sftp)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:sftp}} --help"
      elif (( COMP_CWORD == 3 )) && [[ "${COMP_WORDS[2]}" == "get" || "${COMP_WORDS[2]}" == "put" ]]; then
        _sshc_complete_aliases "--help"
	  elif [[ "${COMP_WORDS[2]}" == "put" && "$COMP_CWORD" -eq 4 || "${COMP_WORDS[2]}" == "get" && "$COMP_CWORD" -eq 5 ]]; then
		COMPREPLY=()
		while IFS= read -r candidate; do COMPREPLY+=("$candidate"); done < <(compgen -f -- "$current")
      else
        case "${COMP_WORDS[2]}" in settings) _sshc_complete_words "{{SFTP_SETTINGS_OPTIONS}}" ;; *) _sshc_complete_words "{{SFTP_OPTIONS}}" ;; esac
      fi
      ;;
    serial)
      _sshc_complete_words "{{SERIAL_OPTIONS}}"
      ;;
    telnet)
      _sshc_complete_words "{{TELNET_OPTIONS}}"
      ;;
    open)
      if (( COMP_CWORD == 2 )); then _sshc_complete_aliases "--no-browser --help"; else _sshc_complete_words "--no-browser"; fi
      ;;
    status)
      _sshc_complete_words "--json --help"
      ;;
    logs)
      _sshc_complete_words "-n --lines --help"
      ;;
    restart)
      _sshc_complete_words "-y --yes --help"
      ;;
    update)
      _sshc_complete_words "-y --yes --help"
      ;;
    service)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:service}} --help"
      elif (( COMP_CWORD == 3 )); then
        case "${COMP_WORDS[2]}" in install|restart|disable) _sshc_complete_words "-y --yes --help" ;; *) _sshc_complete_words "--help" ;; esac
      fi
      ;;
    otp)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:otp}} --help"
      elif (( COMP_CWORD >= 3 )); then
        case "${COMP_WORDS[2]}" in
          list|show) _sshc_complete_words "--json --help" ;;
          remove) _sshc_complete_words "-y --yes --help" ;;
          *) _sshc_complete_words "--json --help" ;;
        esac
      fi
      ;;
    vault)
      if (( COMP_CWORD == 2 )); then _sshc_complete_words "{{ACTIONS:vault}} --help"; elif (( COMP_CWORD == 3 )); then _sshc_complete_words "--help"; fi
      ;;
    vpn)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{ACTIONS:vpn}} --json --help"
      elif (( COMP_CWORD == 3 )); then
        case "${COMP_WORDS[2]}" in bind|unbind) _sshc_complete_aliases "--help" ;; *) _sshc_complete_words "--help" ;; esac
      else
        case "${COMP_WORDS[2]}" in
          remove) _sshc_complete_words "-y --yes" ;;
          rename|up|down|logs|bind|unbind) _sshc_complete_words "--json" ;;
        esac
      fi
      ;;
    help)
      if (( COMP_CWORD == 2 )); then
        _sshc_complete_words "{{HELP_TOPICS}}"
      elif (( COMP_CWORD == 3 )); then
        case "${COMP_WORDS[2]}" in
{{HELP_ACTIONS}}
        esac
      fi
      ;;
  esac
}
complete -F _sshc_completion sshc
`

const zshCompletionTemplate = `#compdef sshc
# zsh completion for sshc
_sshc() {
  local command previous
  local -a aliases candidates
  command="${words[2]}"
  previous="${words[CURRENT-1]}"

  _sshc_aliases() {
    aliases=("${(@f)$(command sshc ssh --list 2>/dev/null)}")
    _describe 'SSH Host alias' aliases
  }
  _sshc_values() {
    candidates=("${(@s: :)1}")
    _describe 'value' candidates
  }

  if (( CURRENT == 2 )); then
    _sshc_values '{{TOP_LEVEL}}'
    return
  fi

  case "$previous" in
    --encoding) _sshc_values '{{ENCODINGS}}'; return ;;
    --data-bits) _sshc_values '5 6 7 8'; return ;;
    --parity) _sshc_values 'none odd even mark space'; return ;;
    --stop-bits) _sshc_values '1 1.5 2'; return ;;
    --flow) _sshc_values 'none rtscts xonxoff'; return ;;
    --dtr|--rts) _sshc_values 'on off'; return ;;
    --line-ending) _sshc_values 'none cr lf crlf'; return ;;
    --for) _sshc_values '{{WAIT_STATES}}'; return ;;
    --script) _files; return ;;
  esac

  case "$command" in
    engine) _sshc_values '--port --replace --background --help' ;;
    completion) (( CURRENT == 3 )) && _sshc_values 'bash zsh fish --help' ;;
    ssh)
      if (( CURRENT == 3 )); then
        aliases=("${(@f)$(command sshc ssh --list 2>/dev/null)}" --list --help)
        _describe 'SSH Host alias or option' aliases
      elif (( CURRENT == 4 )) && [[ "${words[3]}" != -* ]]; then
        _sshc_values '--non-interactive'
      elif [[ "$previous" == '--non-interactive' ]]; then
        _sshc_values '--'
      fi
      ;;
    info)
      if (( CURRENT == 3 )); then _sshc_aliases; else _sshc_values '--json'; fi
      ;;
    sync)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:sync}} --json --help'
      else
        case "${words[3]}" in
          push|pull) _sshc_values '--force --json --help' ;;
          now) _sshc_values '--json --help' ;;
          auto) if (( CURRENT == 4 )); then _sshc_values 'on off --help'; else _sshc_values '--json'; fi ;;
        esac
      fi
      ;;
    terminal)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:terminal}} --help'
      elif [[ "${words[3]}" == 'create' && "$CURRENT" -eq 4 ]]; then
        _sshc_values 'shell ssh --help'
      elif [[ "${words[3]}" == 'create' && "${words[4]}" == 'ssh' && "$CURRENT" -eq 5 ]]; then
        _sshc_aliases
      elif (( CURRENT == 4 )); then
        case "${words[3]}" in
          list|profiles|waiting|snippets) _sshc_values '--json --help' ;;
          restore) _sshc_values '--list --discard --start-programs --json --help' ;;
          create|undo-close) _sshc_values '--help' ;;
          *) _sshc_values 'self --help' ;;
        esac
      elif [[ "${words[3]}" == 'attach-image' && "$CURRENT" -eq 5 ]]; then
        _files
      elif [[ "${words[3]}" == 'forward' && "$CURRENT" -eq 5 ]]; then
        _sshc_values 'local remote dynamic'
      else
        case "${words[3]}" in
          list|profiles|waiting|snippets|restore) _sshc_values '--json --help' ;;
          show|programs|directory|attach-image|undo-close|reconnect|stop-reconnect|forward|stop-forward|retry-forward) _sshc_values '--json' ;;
          close) _sshc_values '--allow-undo --json' ;;
          conversation) _sshc_values '--id --before --json' ;;
          move) _sshc_values '--workspace --before --json' ;;
          create) if [[ "${words[4]}" == 'shell' && CURRENT -ge 5 || "${words[4]}" == 'ssh' && CURRENT -ge 6 ]]; then _sshc_values '--workspace --directory --profile --json'; fi ;;
          rename) if (( CURRENT == 5 )); then _sshc_values '--auto'; else _sshc_values '--json'; fi ;;
          read) (( CURRENT >= 5 )) && _sshc_values '--cursor --limit --json' ;;
          press) _sshc_values '{{TERMINAL_KEYS}} --json' ;;
          send) (( CURRENT >= 5 )) && _sshc_values '--text --snippet --no-enter --json' ;;
          wait) (( CURRENT >= 5 )) && _sshc_values '--for --timeout --json' ;;
        esac
      fi
      ;;
    workspace)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:workspace}} --help'
      else
        case "${words[3]}" in
          list) _sshc_values '--json --help' ;;
          create) _sshc_values '--hidden --json --help' ;;
          rename) _sshc_values '--auto --json --help' ;;
          hide|unhide) _sshc_values '--json --help' ;;
          move) _sshc_values '--before --json --help' ;;
          delete) _sshc_values '-y --yes --help' ;;
        esac
      fi
      ;;
    sftp)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:sftp}} --help'
      elif (( CURRENT == 4 )) && [[ "${words[3]}" == 'get' || "${words[3]}" == 'put' ]]; then
        _sshc_aliases
	  elif [[ "${words[3]}" == 'put' && "$CURRENT" -eq 5 || "${words[3]}" == 'get' && "$CURRENT" -eq 6 ]]; then
		_files
      else
		case "${words[3]}" in settings) _sshc_values '{{SFTP_SETTINGS_OPTIONS}}' ;; *) _sshc_values '{{SFTP_OPTIONS}}' ;; esac
      fi
      ;;
    serial) _sshc_values '{{SERIAL_OPTIONS}}' ;;
    telnet) _sshc_values '{{TELNET_OPTIONS}}' ;;
    open)
      if (( CURRENT == 3 )); then _sshc_aliases; _sshc_values '--no-browser --help'; else _sshc_values '--no-browser'; fi
      ;;
    status) _sshc_values '--json --help' ;;
    logs) _sshc_values '-n --lines --help' ;;
    restart) _sshc_values '-y --yes --help' ;;
    update) _sshc_values '-y --yes --help' ;;
    service)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:service}} --help'
      elif (( CURRENT == 4 )); then
        case "${words[3]}" in install|restart|disable) _sshc_values '-y --yes --help' ;; *) _sshc_values '--help' ;; esac
      fi
      ;;
    otp)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:otp}} --help'
      elif (( CURRENT >= 4 )); then
        case "${words[3]}" in
          list|show) _sshc_values '--json --help' ;;
          remove) _sshc_values '-y --yes --help' ;;
          *) _sshc_values '--json --help' ;;
        esac
      fi
      ;;
    vault) if (( CURRENT == 3 )); then _sshc_values '{{ACTIONS:vault}} --help'; elif (( CURRENT == 4 )); then _sshc_values '--help'; fi ;;
    vpn)
      if (( CURRENT == 3 )); then
        _sshc_values '{{ACTIONS:vpn}} --json --help'
      elif (( CURRENT == 4 )); then
        case "${words[3]}" in bind|unbind) _sshc_aliases ;; *) _sshc_values '--help' ;; esac
      else
        case "${words[3]}" in
          remove) _sshc_values '-y --yes' ;;
          rename|up|down|logs|bind|unbind) _sshc_values '--json' ;;
        esac
      fi
      ;;
    help)
      if (( CURRENT == 3 )); then
        _sshc_values '{{HELP_TOPICS}}'
      else
        case "${words[3]}" in
{{HELP_ACTIONS}}
        esac
      fi
      ;;
  esac
}
compdef _sshc sshc
`

const fishCompletionTemplate = `# fish completion for sshc
function __sshc_prefix
    set -l words (commandline -opc)
    set -e words[1]
    if test (count $words) -ne (count $argv)
        return 1
    end
    for index in (seq (count $argv))
        if test "$words[$index]" != "$argv[$index]"
            return 1
        end
    end
    return 0
end

function __sshc_command
    set -l words (commandline -opc)
    test (count $words) -ge 2; and test "$words[2]" = "$argv[1]"
end

function __sshc_action
    set -l words (commandline -opc)
    test (count $words) -ge 3; and test "$words[2]" = "$argv[1]"; and test "$words[3]" = "$argv[2]"
end

function __sshc_previous
    set -l words (commandline -opc)
    test (count $words) -ge 2; and test "$words[-1]" = "$argv[1]"
end

function __sshc_min_words
    set -l words (commandline -opc)
    test (count $words) -ge "$argv[1]"
end

function __sshc_sync_json
    if __sshc_prefix sync
        return 0
    end
    if __sshc_action sync push; or __sshc_action sync pull; or __sshc_action sync now
        return 0
    end
    __sshc_action sync auto; and __sshc_min_words 4
end

function __sshc_vpn_json
    set -l words (commandline -opc)
    if test (count $words) -lt 4; or test "$words[2]" != vpn
        return 1
    end
    contains -- "$words[3]" rename up down logs bind unbind
end

function __sshc_sftp_local_path
	set -l words (commandline -opc)
	if test (count $words) -eq 4; and test "$words[2]" = sftp; and test "$words[3]" = put
		return 0
	end
	test (count $words) -eq 5; and test "$words[2]" = sftp; and test "$words[3]" = get
end

function __sshc_terminal_options
    set -l words (commandline -opc)
    if test (count $words) -lt 3; or test "$words[2]" != terminal
        return 1
    end
    switch "$words[3]"
        case list profiles waiting snippets restore
            return 0
        case show programs directory conversation attach-image close undo-close reconnect stop-reconnect move read send press wait
            test (count $words) -ge 4
        case forward stop-forward retry-forward
            test (count $words) -ge 5
        case create
            if test (count $words) -ge 4; and test "$words[4]" = shell
                return 0
            end
            test (count $words) -ge 5; and test "$words[4]" = ssh
        case rename
            test (count $words) -ge 5
        case '*'
            return 1
    end
end

complete -c sshc -f -n '__sshc_prefix' -a '{{TOP_LEVEL}}'
complete -c sshc -f -n '__sshc_prefix completion' -a 'bash zsh fish --help'
complete -c sshc -f -n '__sshc_prefix ssh' -a '(command sshc ssh --list 2>/dev/null)'
complete -c sshc -f -n '__sshc_prefix ssh' -l list -d 'Print every concrete Host alias'
complete -c sshc -f -n '__sshc_prefix ssh' -l help -d 'Show help for sshc ssh'
complete -c sshc -f -n '__sshc_command ssh; and __sshc_min_words 3; and not contains -- --non-interactive (commandline -opc)' -a '--non-interactive'
complete -c sshc -f -n '__sshc_previous --non-interactive' -a '--'
complete -c sshc -f -n '__sshc_prefix info' -a '(command sshc ssh --list 2>/dev/null)'
complete -c sshc -f -n '__sshc_prefix open' -a '(command sshc ssh --list 2>/dev/null)'
complete -c sshc -f -n '__sshc_prefix terminal create' -a 'shell ssh'
complete -c sshc -f -n '__sshc_prefix terminal create ssh' -a '(command sshc ssh --list 2>/dev/null)'
complete -c sshc -f -n '__sshc_prefix terminal list; or __sshc_prefix terminal profiles; or __sshc_prefix terminal waiting; or __sshc_prefix terminal snippets; or __sshc_prefix terminal undo-close; or __sshc_prefix terminal restore' -a '--help'
complete -c sshc -f -n '__sshc_prefix terminal restore' -a '--list --discard --start-programs'
complete -c sshc -f -n '__sshc_prefix terminal show; or __sshc_prefix terminal read; or __sshc_prefix terminal send; or __sshc_prefix terminal press; or __sshc_prefix terminal wait; or __sshc_prefix terminal rename; or __sshc_prefix terminal move; or __sshc_prefix terminal close' -a 'self --help'
complete -c sshc -f -n '__sshc_prefix terminal reconnect; or __sshc_prefix terminal stop-reconnect; or __sshc_prefix terminal forward; or __sshc_prefix terminal stop-forward; or __sshc_prefix terminal retry-forward' -a 'self --help'
complete -c sshc -f -n '__sshc_action terminal forward; and test (count (commandline -opc)) -eq 4' -a 'local remote dynamic'

complete -c sshc -f -n '__sshc_prefix sync' -a '{{ACTIONS:sync}}'
complete -c sshc -f -n '__sshc_prefix sync auto' -a 'on off'
complete -c sshc -f -n '__sshc_prefix sync setup; or __sshc_prefix sync push; or __sshc_prefix sync pull; or __sshc_prefix sync now; or __sshc_prefix sync auto' -a '--help'
complete -c sshc -f -n '__sshc_prefix terminal' -a '{{ACTIONS:terminal}}'
complete -c sshc -f -n '__sshc_prefix workspace' -a '{{ACTIONS:workspace}} --help'
complete -c sshc -f -n '__sshc_prefix sftp' -a '{{ACTIONS:sftp}}'
complete -c sshc -f -n '__sshc_prefix sftp get; or __sshc_prefix sftp put' -a '(command sshc ssh --list 2>/dev/null)'
complete -c sshc -F -n '__sshc_sftp_local_path'
complete -c sshc -f -n '__sshc_prefix service' -a '{{ACTIONS:service}} --help'
complete -c sshc -f -n '__sshc_prefix otp' -a '{{ACTIONS:otp}} --help'
complete -c sshc -f -n '__sshc_prefix vault' -a '{{ACTIONS:vault}} --help'
complete -c sshc -f -n '__sshc_prefix vpn' -a '{{ACTIONS:vpn}} --json --help'
complete -c sshc -f -n '__sshc_prefix vpn bind; or __sshc_prefix vpn unbind' -a '(command sshc ssh --list 2>/dev/null)'
complete -c sshc -f -n '__sshc_action vpn remove; and __sshc_min_words 4' -a '-y --yes'
complete -c sshc -f -n '__sshc_vpn_json' -a '--json'
complete -c sshc -f -n '__sshc_prefix service install; or __sshc_prefix service restart; or __sshc_prefix service disable' -a '-y --yes --help'
complete -c sshc -f -n '__sshc_prefix service status' -a '--help'
complete -c sshc -f -n '__sshc_prefix otp list; or __sshc_prefix otp show' -a '--json --help'
complete -c sshc -f -n '__sshc_prefix otp add; or __sshc_prefix otp edit' -a '--help'
complete -c sshc -f -n '__sshc_prefix otp remove' -a '-y --yes --help'
complete -c sshc -f -n '__sshc_prefix vault status; or __sshc_prefix vault create; or __sshc_prefix vault unlock; or __sshc_prefix vault lock; or __sshc_prefix vault change-password' -a '--help'
complete -c sshc -f -n '__sshc_command vpn; and test (count (commandline -opc)) -eq 3' -a '--help'
complete -c sshc -f -n '__sshc_prefix help' -a '{{HELP_TOPICS}}'
{{HELP_ACTIONS}}

complete -c sshc -f -n '__sshc_command engine' -a '--port --replace --background --help'
complete -c sshc -f -n '__sshc_command info; and __sshc_min_words 3' -a '--json'
complete -c sshc -f -n '__sshc_command open' -a '--no-browser --help'
complete -c sshc -f -n '__sshc_command status' -a '--json --help'
complete -c sshc -f -n '__sshc_command logs' -a '-n --lines --help'
complete -c sshc -f -n '__sshc_command restart' -a '-y --yes --help'
complete -c sshc -f -n '__sshc_command update' -a '-y --yes --help'
complete -c sshc -f -n '__sshc_action sftp settings' -a '{{SFTP_SETTINGS_OPTIONS}}'
complete -c sshc -f -n '__sshc_action sftp get; or __sshc_action sftp put' -a '{{SFTP_OPTIONS}}'
complete -c sshc -f -n '__sshc_action sync push; or __sshc_action sync pull' -a '--force'
complete -c sshc -f -n '__sshc_sync_json' -a '--json'
complete -c sshc -f -n '__sshc_terminal_options' -a '--json'
complete -c sshc -f -n '__sshc_terminal_options; and __sshc_action terminal create' -a '--workspace --directory --profile'
complete -c sshc -f -n '__sshc_prefix terminal programs; or __sshc_prefix terminal directory; or __sshc_prefix terminal conversation; or __sshc_prefix terminal attach-image' -a 'self --help'
complete -c sshc -f -n '__sshc_action terminal conversation; and __sshc_min_words 4' -a '--id --before'
complete -c sshc -F -n '__sshc_action terminal attach-image; and __sshc_min_words 4'
complete -c sshc -f -n '__sshc_action terminal move; and __sshc_min_words 4' -a '--workspace --before'
complete -c sshc -f -n '__sshc_action terminal close; and __sshc_min_words 4' -a '--allow-undo'
complete -c sshc -f -n '__sshc_command workspace; and __sshc_min_words 3; and not __sshc_action workspace delete' -a '--json --help'
complete -c sshc -f -n '__sshc_action workspace create' -a '--hidden'
complete -c sshc -f -n '__sshc_action workspace rename' -a '--auto'
complete -c sshc -f -n '__sshc_action workspace move' -a '--before'
complete -c sshc -f -n '__sshc_action workspace delete' -a '-y --yes --help'
complete -c sshc -f -n '__sshc_action terminal read; and __sshc_min_words 4' -a '--cursor --limit'
complete -c sshc -f -n '__sshc_action terminal send; and __sshc_min_words 4' -a '--text --snippet --no-enter'
complete -c sshc -f -n '__sshc_action terminal press; and __sshc_min_words 4' -a '{{TERMINAL_KEYS}}'
complete -c sshc -f -n '__sshc_action terminal wait; and __sshc_min_words 4' -a '--for --timeout'
complete -c sshc -f -n '__sshc_action terminal rename; and test (count (commandline -opc)) -eq 4' -a '--auto'
complete -c sshc -f -n '__sshc_previous --for' -a '{{WAIT_STATES}}'

complete -c sshc -f -n '__sshc_command serial' -a '{{SERIAL_OPTIONS}}'
complete -c sshc -f -n '__sshc_command telnet' -a '{{TELNET_OPTIONS}}'
complete -c sshc -f -n '__sshc_previous --encoding' -a '{{ENCODINGS}}'
complete -c sshc -f -n '__sshc_previous --data-bits' -a '5 6 7 8'
complete -c sshc -f -n '__sshc_previous --parity' -a 'none odd even mark space'
complete -c sshc -f -n '__sshc_previous --stop-bits' -a '1 1.5 2'
complete -c sshc -f -n '__sshc_previous --flow' -a 'none rtscts xonxoff'
complete -c sshc -f -n '__sshc_previous --dtr; or __sshc_previous --rts' -a 'on off'
complete -c sshc -f -n '__sshc_previous --line-ending' -a 'none cr lf crlf'
complete -c sshc -F -n '__sshc_previous --script'
`

var (
	bashCompletion = renderCompletion(bashCompletionShell)
	zshCompletion  = renderCompletion(zshCompletionShell)
	fishCompletion = renderCompletion(fishCompletionShell)
)

func writeCompletion(output io.Writer, shell string) error {
	var script string
	switch shell {
	case "bash":
		script = bashCompletion
	case "zsh":
		script = zshCompletion
	case "fish":
		script = fishCompletion
	default:
		return fmt.Errorf("unsupported completion shell %q", shell)
	}
	_, err := io.WriteString(output, script)
	return err
}
