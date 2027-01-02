package application

import (
	"errors"
	"testing"
)

const forwardConfig = `Host bastion
	LocalForward 8080 127.0.0.1:80
	RemoteForward 9080 127.0.0.1:3000
	LocalForward 5432 db.example:5432
	LocalForward 127.0.0.1:5432 replica.example:5432
`

func TestAForwardThatListensOnAPortOfAnotherForwardIsRefused(t *testing.T) {
	for name, test := range map[string]struct {
		edits       []FieldEdit
		wantKeyword string
		wantLine    int
	}{
		"local":  {[]FieldEdit{{Action: ActionAdd, Keyword: "LocalForward", Values: []string{"8080", "127.0.0.1:8081"}}}, "LocalForward", 2},
		"SOCKS":  {[]FieldEdit{{Action: ActionAdd, Keyword: "dynamicforward", Values: []string{"8080"}}}, "LocalForward", 2},
		"remote": {[]FieldEdit{{Action: ActionAdd, Keyword: "RemoteForward", Values: []string{"9080", "127.0.0.1:3001"}}}, "RemoteForward", 3},
		"changed line": {
			[]FieldEdit{{Action: ActionSet, Line: 4, Values: []string{"8080", "db.example:5432"}}}, "LocalForward", 2,
		},
		"two added at once": {
			[]FieldEdit{
				{Action: ActionAdd, Keyword: "DynamicForward", Values: []string{"1080"}},
				{Action: ActionAdd, Keyword: "LocalForward", Values: []string{"1080", "127.0.0.1:80"}},
			}, "LocalForward", 0,
		},
	} {
		t.Run(name, func(t *testing.T) {
			file, block := parseEditFixture(t, forwardConfig)
			var repeated *RepeatedForwardPortError
			if err := refuseRepeatedForwardPort(file, block, test.edits); !errors.As(err, &repeated) {
				t.Fatalf("refuseRepeatedForwardPort = %v, want the other forward", err)
			}
			if repeated.Keyword != test.wantKeyword || repeated.Line != test.wantLine {
				t.Fatalf("the other forward is %#v, want %s on line %d", repeated, test.wantKeyword, test.wantLine)
			}
		})
	}
}

func TestAnEditThatAddsNoRepeatedPortIsNotRefused(t *testing.T) {
	for name, edits := range map[string][]FieldEdit{
		// 5432 は前から重なっているが、この編集はその転送に触れない。
		"another directive":           {{Action: ActionAdd, Keyword: "User", Values: []string{"ops"}}},
		"the same port on the server": {{Action: ActionAdd, Keyword: "RemoteForward", Values: []string{"8080", "127.0.0.1:3000"}}},
		"a replaced forward": {
			{Action: ActionRemove, Line: 2},
			{Action: ActionAdd, Keyword: "LocalForward", Values: []string{"8080", "127.0.0.1:8081"}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			file, block := parseEditFixture(t, forwardConfig)
			if err := refuseRepeatedForwardPort(file, block, edits); err != nil {
				t.Fatalf("refuseRepeatedForwardPort = %v", err)
			}
		})
	}
}
