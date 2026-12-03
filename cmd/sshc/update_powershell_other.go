//go:build !windows

package main

// installerPowerShellPath は、install.ps1 を動かす PowerShell を返す。
//
// install.ps1 で入れた sshc は Windows にしか無い（detectInstallation が managerPowerShell を
// 返すのは Windows だけ）。ほかの OS でここを通るのは、更新の流れを通して試すテストだけなので、
// 名前だけを返す。
func installerPowerShellPath() (string, error) {
	return "powershell.exe", nil
}
