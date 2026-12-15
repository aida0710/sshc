package httpserver

import (
	"sshc/internal/api"
	"sshc/internal/application"
)

// routeDigestLength は、行き先の一覧の Digest（SHA-256）の 16 進数の長さである。
const routeDigestLength = 64

// validateRouteConfirmation は、行き先が変わる割り当ての確認の答えの形を確かめる。一覧と合うかは application が見る。
func validateRouteConfirmation(confirmation *application.AuthenticationRouteConfirmation) error {
	if confirmation == nil {
		return nil
	}
	if confirmation.Answer != application.RouteAnswerKeep && confirmation.Answer != application.RouteAnswerStop {
		return errInvalidEdit
	}
	if len(confirmation.Digest) != routeDigestLength {
		return errInvalidEdit
	}
	return nil
}

func routeConfirmationFromAPI(wire *api.AuthenticationRouteConfirmation) (*application.AuthenticationRouteConfirmation, error) {
	if wire == nil {
		return nil, nil
	}
	confirmation := &application.AuthenticationRouteConfirmation{
		Answer: application.AuthenticationRouteAnswer(wire.Answer), Digest: wire.Digest,
	}
	return confirmation, validateRouteConfirmation(confirmation)
}
