//go:build lifecycle_qa

package lifecycle

// operation は、マシンで実行する sshc のコマンドひとつである。
type operation struct {
	name   string
	script string
}

// operations は、エンジンを起動・停止・起動し直すコマンドと、状態を読むコマンドである。
var operations = []operation{
	{name: "open", script: `sshc open --no-browser`},
	{name: "stop", script: `sshc stop`},
	{name: "restart", script: `sshc restart --yes`},
	{name: "serviceInstall", script: `sshc service install --yes`},
	{name: "serviceRestart", script: `sshc service restart --yes`},
	{name: "serviceDisable", script: `sshc service disable --yes`},
	// sshc update が、新しいバージョンを入れたあとで、入れたバイナリに頼む再起動である。
	{name: "updateRestart", script: `SSHC_UPDATE_SERVICE_RESTART=` + managedExecutable + ` sshc update --yes`},
	{name: "status", script: `sshc status`},
	{name: "serviceStatus", script: `sshc service status`},
}

// expectation は、操作のあとに期待する結果である。unit と definition は、どれでもよい値を | で並べる。
type expectation struct {
	code       int
	owner      string
	unit       string
	definition string
	// says は、出力に含まれるはずの文である。空なら見ない。
	says string
}

// 終了コード。updateRestart の 3 は、再起動するサービスが無かったことを表す。
const (
	ok           = 0
	failure      = 1
	notRestarted = 3
)

// runningUnderAnOlderUnit は、以前の形の定義のサービスで稼働しているマシンの期待である。どのバージョンの形でも同じになる。
var runningUnderAnOlderUnit = map[string]expectation{
	"open":           {ok, "service", "active", "old", "#bootstrap="},
	"stop":           {ok, "none", "inactive", "old", "stopped the sshc engine"},
	"restart":        {ok, "service", "active", "current", "rewrite the service definition"},
	"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
	"serviceRestart": {failure, "service", "active", "old", "older sshc"},
	"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
	"updateRestart":  {ok, "service", "active", "current", ""},
	"status":         {ok, "service", "active", "old", "running"},
	"serviceStatus":  {ok, "service", "active", "old", "older sshc"},
}

// expectations は、状態と操作の組み合わせごとの期待である。実行した結果を見る前に、文書と設計から書いた。
// 期待と違う結果は、不具合か、期待の書き間違いのどちらかである。
//
// 決まりは次のとおり。
//   - サービスを登録したマシンでは、エンジンをサービスで動かす。サービスの外には起動しない
//   - sshc update は、ユーザーが停止したサービスを起動しない
//   - 手書きの定義と、別の導入を指す定義には触らない（sshc service install は、別の導入の定義をこの導入に切り替える）
//   - 以前の形の定義は、起動し直すときに今の形に書き直す
var expectations = map[string]map[string]expectation{
	"none": {
		"open":           {ok, "outside", "inactive", "none", "started the sshc engine in the background"},
		"stop":           {ok, "none", "inactive", "none", "no sshc engine is running"},
		"restart":        {ok, "outside", "inactive", "none", "restarted the sshc engine"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "none", "inactive", "none", "service is not installed"},
		"serviceDisable": {ok, "none", "inactive", "none", "nothing changed"},
		"updateRestart":  {notRestarted, "none", "inactive", "none", ""},
		"status":         {failure, "none", "inactive", "none", "sshc is not running"},
		"serviceStatus":  {ok, "none", "inactive", "none", "service is not installed"},
	},
	"background": {
		"open":    {ok, "outside", "inactive", "none", "#bootstrap="},
		"stop":    {ok, "none", "inactive", "none", "stopped the sshc engine"},
		"restart": {ok, "outside", "inactive", "none", "restarted the sshc engine"},
		// 動いている engine を止めてから登録する。止めないと、unit の engine は起動できない。
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "outside", "inactive", "none", "service is not installed"},
		"serviceDisable": {ok, "outside", "inactive", "none", "nothing changed"},
		"updateRestart":  {notRestarted, "outside", "inactive", "none", ""},
		"status":         {ok, "outside", "inactive", "none", "running"},
		"serviceStatus":  {ok, "outside", "inactive", "none", "service is not installed"},
	},
	"foreground": {
		"open":           {ok, "outside", "inactive", "none", "#bootstrap="},
		"stop":           {ok, "none", "inactive", "none", "stopped the sshc engine"},
		"restart":        {ok, "outside", "inactive", "none", "restarted the sshc engine"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "outside", "inactive", "none", "service is not installed"},
		"serviceDisable": {ok, "outside", "inactive", "none", "nothing changed"},
		"updateRestart":  {notRestarted, "outside", "inactive", "none", ""},
		"status":         {ok, "outside", "inactive", "none", "running"},
		"serviceStatus":  {ok, "outside", "inactive", "none", "service is not installed"},
	},
	"service": {
		"open":           {ok, "service", "active", "current", "#bootstrap="},
		"stop":           {ok, "none", "inactive", "current", "stopped the sshc engine"},
		"restart":        {ok, "service", "active", "current", "restarted the sshc engine"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {ok, "service", "active", "current", "managed service restarted"},
		"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
		"updateRestart":  {ok, "service", "active", "current", ""},
		"status":         {ok, "service", "active", "current", "running"},
		"serviceStatus":  {ok, "service", "active", "current", "managed service is active"},
	},
	"serviceStopped": {
		"open":           {ok, "service", "active", "current", "started the sshc engine under its service"},
		"stop":           {ok, "none", "inactive", "current", "no sshc engine is running"},
		"restart":        {ok, "service", "active", "current", "restarted the sshc engine"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "none", "inactive", "current", "installed but inactive"},
		"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
		"updateRestart":  {notRestarted, "none", "inactive", "current", ""},
		"status":         {failure, "none", "inactive", "current", "sshc is not running"},
		"serviceStatus":  {ok, "none", "inactive", "current", "installed but inactive"},
	},
	"serviceFailed": {
		"open":           {ok, "service", "active", "current", "started the sshc engine under its service"},
		"stop":           {ok, "none", "failed", "current", "no sshc engine is running"},
		"restart":        {ok, "service", "active", "current", "restarted the sshc engine"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "none", "failed", "current", "installed but inactive"},
		"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
		// 起動のたびに落ちるバージョンから直したバージョンへ上げたときは、止まったサービスを起動し直す。
		"updateRestart": {ok, "service", "active", "current", ""},
		"status":        {failure, "none", "failed", "current", "sshc is not running"},
		"serviceStatus": {ok, "none", "failed", "current", "installed but inactive"},
	},
	"outside": {
		"open":           {ok, "outside", "failed", "current", "#bootstrap="},
		"stop":           {ok, "none", "failed", "current", "stopped the sshc engine"},
		"restart":        {ok, "service", "active", "current", "restarted the sshc engine"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "outside", "failed", "current", "sshc restart"},
		"serviceDisable": {ok, "outside", "inactive", "none", "stopped, disabled, and removed"},
		"updateRestart":  {notRestarted, "outside", "failed", "current", ""},
		"status":         {ok, "outside", "failed", "current", "outside the managed service"},
		"serviceStatus":  {ok, "outside", "failed", "current", "outside the managed service"},
	},
	"oldUnitRunning":  runningUnderAnOlderUnit,
	"v095UnitRunning": runningUnderAnOlderUnit,
	"oldUnitStopped": {
		"open":           {ok, "service", "active", "current", "started the sshc engine under its service"},
		"stop":           {ok, "none", "inactive", "old", "no sshc engine is running"},
		"restart":        {ok, "service", "active", "current", "rewrite the service definition"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "none", "inactive", "old", "installed but inactive"},
		"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
		// ユーザーが停止したサービスは、定義を書き直すだけで起動しない。
		"updateRestart": {notRestarted, "none", "inactive", "current", ""},
		"status":        {failure, "none", "inactive", "old", "sshc is not running"},
		"serviceStatus": {ok, "none", "inactive", "old", "older sshc"},
	},
	"oldUnitStopping": {
		"open":           {ok, "service", "active", "current", "started the sshc engine under its service"},
		"stop":           {ok, "none", "deactivating|inactive", "old", "no sshc engine is running"},
		"restart":        {ok, "service", "active", "current", "rewrite the service definition"},
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "none", "deactivating|inactive", "old", "installed but inactive"},
		"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
		"updateRestart":  {notRestarted, "none", "deactivating|inactive", "current", ""},
		"status":         {failure, "none", "deactivating|inactive", "old", "sshc is not running"},
		"serviceStatus":  {ok, "none", "deactivating|inactive", "old", "installed but inactive"},
	},
	"handWritten": {
		// 手書きの unit は sshc のサービスではないので、登録が無いマシンと同じに起動する。
		"open":           {ok, "outside", "inactive", "handWritten", "started the sshc engine in the background"},
		"stop":           {ok, "none", "inactive", "handWritten", "no sshc engine is running"},
		"restart":        {failure, "none", "inactive", "handWritten", "not managed by sshc"},
		"serviceInstall": {failure, "none", "inactive", "handWritten", "not managed by sshc"},
		"serviceRestart": {failure, "none", "inactive", "handWritten", "not managed by sshc"},
		"serviceDisable": {failure, "none", "inactive", "handWritten", "not managed by sshc"},
		"updateRestart":  {notRestarted, "none", "inactive", "handWritten", ""},
		"status":         {failure, "none", "inactive", "handWritten", "sshc is not running"},
		"serviceStatus":  {failure, "none", "inactive", "handWritten", "not managed by sshc"},
	},
	"otherInstallation": {
		"open":    {ok, "outside", "inactive", "other", "started the sshc engine in the background"},
		"stop":    {ok, "none", "inactive", "other", "no sshc engine is running"},
		"restart": {failure, "none", "inactive", "other", "different sshc executable"},
		// 今の導入へ切り替えるときは、sshc service install を使う。
		"serviceInstall": {ok, "service", "active", "current", "service installed and started"},
		"serviceRestart": {failure, "none", "inactive", "other", "installed but inactive"},
		"serviceDisable": {ok, "none", "inactive", "none", "stopped, disabled, and removed"},
		"updateRestart":  {notRestarted, "none", "inactive", "other", ""},
		"status":         {failure, "none", "inactive", "other", "sshc is not running"},
		"serviceStatus":  {ok, "none", "inactive", "other", "installed but inactive"},
	},
}
