import { Children, type HTMLAttributes } from "react";

// 項目の間と区切りの幅は同じにし、項目の左の外に置いた区切りが、前の項目との間にちょうど収まるようにする。
const itemGap = "gap-x-5";
const separatorWidth = "w-5";

// DotSeparatedLine は、children を「·」で区切って並べ、幅が足りなければ折り返す。区切りは項目の左の外に置くので、
// 折り返して行頭に来た項目の区切りは枠の外に出て切り取られ、行末にも行頭にも点だけが残らない。
// 左の余白は、行頭の印の影まで切り取らないためで、同じ幅だけ左へ戻して位置は変えない。
// 枠より長い項目（切れ目の無い長いホスト名など）は、切り取らずに項目の中で折り返す。
export function DotSeparatedLine({ children, className = "", ...attributes }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...attributes} className={`-ml-1 flex flex-wrap overflow-x-clip pl-1 [overflow-wrap:anywhere] ${itemGap} ${className}`}>
      {Children.toArray(children).map((item, index) => (
        <div key={index} className="relative">
          {index === 0 ? null : <span aria-hidden="true" className={`absolute right-full text-center text-ink-faint ${separatorWidth}`}>·</span>}
          {item}
        </div>
      ))}
    </div>
  );
}
