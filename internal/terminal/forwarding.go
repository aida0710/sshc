package terminal

import "context"

// 転送は、サーバーの返事を待つことがある。その待ちはセッションのロックの外に置く。process を閉じれば待ちを
// 取り消せ、セッションの View も使い続けられる。
func (s *Session) StartForward(ctx context.Context, request ForwardRequest) (Forward, error) {
	return s.openForward(func(controller ForwardController) (Forward, error) {
		return controller.StartForward(ctx, request)
	})
}

// RetryForward は、開けなかった転送を1つ開き直す。
func (s *Session) RetryForward(id string) (Forward, error) {
	return s.openForward(func(controller ForwardController) (Forward, error) {
		return controller.RetryForward(id)
	})
}

// openForward は、今の接続で転送を開く。待っているあいだに接続が替わったら、開いた転送を閉じて断る。
func (s *Session) openForward(open func(ForwardController) (Forward, error)) (Forward, error) {
	controller, generation, err := s.forwardController()
	if err != nil {
		return Forward{}, err
	}
	forward, err := open(controller)
	if !s.isForwardGenerationConnected(generation) {
		if err == nil && forward.ID != "" {
			_ = controller.StopForward(forward.ID)
		}
		return Forward{}, ErrNotConnected
	}
	return forward, err
}

func (s *Session) StopForward(id string) error {
	controller, generation, err := s.forwardController()
	if err != nil {
		return err
	}
	err = controller.StopForward(id)
	if !s.isForwardGenerationConnected(generation) {
		return ErrNotConnected
	}
	return err
}

func (s *Session) forwardController() (ForwardController, uint64, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.stoppedLocked() || s.exited != nil || s.process == nil || s.state != StateConnected {
		return nil, 0, ErrNotConnected
	}
	controller, ok := s.process.(ForwardController)
	if !ok {
		return nil, 0, ErrForwardUnavailable
	}
	return controller, s.generation, nil
}

func (s *Session) isForwardGenerationConnected(generation uint64) bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.generation == generation && !s.stoppedLocked() && s.exited == nil && s.state == StateConnected
}
