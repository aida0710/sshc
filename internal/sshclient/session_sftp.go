package sshclient

import (
	sshcSFTP "sshc/internal/sftp"
	"sshc/internal/terminal"
)

// remoteSFTP は、セッションの接続の上の SFTP のチャンネルを返す。最初に要ったときに1本だけ開き、使い回し、
// セッションと一緒に閉じる。開いているあいだ、接続先の MaxSessions（既定 10）の1つを使う。
//
// チャンネルが閉じられていたら（接続先の sftp-server が終わった、ChannelTimeout で閉じられた）、開き直す。
func (s *Session) remoteSFTP() (*sshcSFTP.Client, error) {
	// 開くあいだ（接続先との往復のあいだ）も持つので、s.mutex とは分ける。
	s.sftpMutex.Lock()
	defer s.sftpMutex.Unlock()
	if s.sftp != nil {
		return s.sftp, nil
	}
	s.mutex.Lock()
	client, closed := s.client, s.closed
	s.mutex.Unlock()
	if client == nil || closed {
		return nil, terminal.ErrNotConnected
	}
	opened, err := sshcSFTP.NewSSHClient(client)
	if err != nil {
		return nil, err
	}
	// 閉じるのは、接続を閉じるときと同じ所（closers）に任せる。開いているあいだに閉じられていたら、ここで閉じる。
	s.mutex.Lock()
	if s.closed {
		s.mutex.Unlock()
		_ = opened.Close()
		return nil, terminal.ErrNotConnected
	}
	s.closers = append(s.closers, opened)
	s.mutex.Unlock()
	s.sftp = opened
	go s.forgetSFTPWhenClosed(opened)
	return opened, nil
}

// forgetSFTPWhenClosed は、SFTP のチャンネル opened が閉じるのを待ち、次に要るときに開き直すようにする。
func (s *Session) forgetSFTPWhenClosed(opened *sshcSFTP.Client) {
	_ = opened.Wait()
	s.sftpMutex.Lock()
	defer s.sftpMutex.Unlock()
	if s.sftp == opened {
		s.sftp = nil
	}
}
