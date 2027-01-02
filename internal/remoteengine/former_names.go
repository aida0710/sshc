package remoteengine

import "slices"

// formerNames は、実行先の変わった接続名を、変えた順に持つ。同じ名前を別の接続先があとから使っても、前の接続先のものと
// して残す。まだ変わったことを知らない画面が、前から出していたほうを見分けるためである。
type formerNames []formerName

// formerName は、前の接続名と、その接続先の今の接続名である。
type formerName struct{ former, current string }

// note は、from の接続先が to になったことを覚える。to の名前だった接続先は設定から消えている。from の名前だった
// 接続先が前にもあれば、from はもうそちらを指さない。
func (names *formerNames) note(from, to string) {
	*names = slices.DeleteFunc(*names, func(name formerName) bool { return name.current == to || name.former == from })
	for index, name := range *names {
		if name.current == from {
			(*names)[index].current = to
		}
	}
	// 前の名前に戻したときは、それはもう前の名前ではない。
	*names = slices.DeleteFunc(*names, func(name formerName) bool { return name.former == to && name.current == to })
	*names = append(*names, formerName{former: from, current: to})
}

// forget は、実行先から外した alias の前の接続名と、alias を前の接続名として使っていた覚えを消す。覚えを残すと、外した
// 実行先への要求が、前に同じ名前だった別の接続先へ届く。
func (names *formerNames) forget(alias string) {
	*names = slices.DeleteFunc(*names, func(name formerName) bool { return name.current == alias || name.former == alias })
}

func (names formerNames) of(alias string) []string {
	var former []string
	for _, name := range names {
		if name.current == alias {
			former = append(former, name.former)
		}
	}
	return former
}

// resolve は、alias が指す実行先の今の接続名を返す。listed は、実行先の一覧である。前の接続名を、今は別の実行先が
// 使っていれば、その実行先を指す。
func (names formerNames) resolve(alias string, listed []string) string {
	if slices.Contains(listed, alias) {
		return alias
	}
	index := slices.IndexFunc(names, func(name formerName) bool { return name.former == alias && slices.Contains(listed, name.current) })
	if index < 0 {
		return alias
	}
	return names[index].current
}
