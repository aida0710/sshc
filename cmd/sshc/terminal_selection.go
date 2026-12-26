package main

import (
	"strings"

	"sshc/internal/api"
)

// pointsAtSelf は、self を書いた引数があるかを返す。
func (called terminalInvocation) pointsAtSelf() bool {
	return called.Selector == terminalSelfSelector || called.Before == terminalSelfSelector
}

// findSession は、sessions のうち selector が指すセッションを返す。
func (called terminalInvocation) findSession(sessions []api.TerminalSession, selector string) (api.TerminalSession, error) {
	ids := make([]string, len(sessions))
	for index, session := range sessions {
		ids[index] = session.Id
	}
	id, err := called.findSessionID(ids, selector)
	if err != nil {
		return api.TerminalSession{}, err
	}
	for _, session := range sessions {
		if session.Id == id {
			return session, nil
		}
	}
	return api.TerminalSession{}, errTerminalSessionNotFound
}

// findSessionID は、ids のうち selector が指すものを返す。self は、自分のセッションと完全に同じ ID だけを指す。
func (called terminalInvocation) findSessionID(ids []string, selector string) (string, error) {
	if selector != terminalSelfSelector {
		return resolveTerminalSessionID(ids, selector)
	}
	for _, id := range ids {
		if id == called.ownSessionID {
			return id, nil
		}
	}
	return "", errTerminalSelfUnknown
}

// resolveTerminalSessionID は、selector と同じ ID か、selector で始まるただ 1 つの ID を返す。
func resolveTerminalSessionID(ids []string, selector string) (string, error) {
	found := ""
	for _, id := range ids {
		if id == selector {
			return id, nil
		}
		if !strings.HasPrefix(id, selector) {
			continue
		}
		if found != "" {
			return "", errTerminalSelectorAmbiguous
		}
		found = id
	}
	if found == "" {
		return "", errTerminalSessionNotFound
	}
	return found, nil
}
